// Monitoring screens in a file of their own (monitor-file.ts): export the ones picked with their pictures, import them
// from such a file or from a project file, and say what the project does not have.
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(repo, 'src/web/js', file), 'utf8');

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

/** The app with one project open. `pick`: which screens the user ticks, null = Cancel. */
function app(project, devices = []) {
  const box = {
    console: { ...console, warn() {} }, project, mon: { screenId: (project.monitorScreens[0] || {}).id }, saved: null, name: '', toasts: [], errors: [], kept: new Map(),
    crypto: globalThis.crypto, TextDecoder, TextEncoder, atob, btoa, setTimeout() {},
    Blob: function(parts) { box.saved = parts[0]; }, URL: { createObjectURL: () => 'blob:x' }, window: {},
    document: { createElement: () => ({ click() { box.name = this.download; } }) },
    drawioSafeName: s => String(s || '').trim().replace(/\s+/g, '_'), notifyError: m => box.errors.push(m)
  };
  box.toast = (text, opts = {}) => { box.toasts.push(text); box.last = opts; };
  box.store = { get: async id => box.kept.get(id), add: async p => { if (!box.kept.has(p.id)) box.kept.set(p.id, p); } };
  vm.createContext(box);
  vm.runInContext(read('editor/monitor-screen.js') + '\n' + read('editor/monitor-picture.js') + '\n' + read('editor/monitor-file.js') + `
    const MON = GrafcetStudioMonitorScreen;
    function monScreens() { return project.monitorScreens; }
    function monitorTakeScreens(screens, at) { project.monitorScreens = screens; mon.screenId = at; }
    this.M = MON; this.F = GrafcetStudioMonitorFile; this.P = GrafcetStudioMonitorPictures; P.useStore(store);
    this.setPick = fn => { monPickScreens = async (t, o, screens) => fn(screens); };
    this.save = monExportScreens; this.load = monImportText;`, box);
  box.monProjectCatalog = () => box.M.catalog(devices.map(label => ({ label, format: 'Cylinder', signals: [{ name: 'LSH', dataType: 'Bool' }, { name: 'LSL', dataType: 'Bool' }] })));
  box.setPick(screens => screens);
  return box;
}
const normalize = app({ monitorScreens: [] }).M.normalizeScreens;
const project = (name, diagrams, screens, units = []) => ({ id: name, name, units, diagrams, monitorScreens: normalize(screens), ioMapping: name, constants: [name] });
const screens = () => [
  { id: 'a', name: 'Toàn máy', items: [{ id: 'c', type: 'cylinder', variable: 'CY01' }, { id: 'r', type: 'rect', parentId: 'c' }, { id: 's', type: 'step', props: { flowId: 'd1' } }, { id: 'l', type: 'lamp', variable: 'CY02.LSH' }] },
  { id: 'b', name: 'Trạm 2', items: [{ id: 's', type: 'step', props: { flowId: 'd2' } }] }];
const flows = [{ id: 'd1', name: 'Auto' }, { id: 'd2', name: 'Origin' }];
const names = box => box.project.monitorScreens.map(s => s.name).join('|');
const F = app({ monitorScreens: [] }).F;

// ---- Which file, which flow
run('not a screen file: null', () => [null, 5, [], {}, { state: {} }, { project: {} }].map(F.read).join('|'), 'OK |||||');
run('a project file from before the feature: read, no screens', () => F.read({ project: {}, diagrams: [] }).screens.length, 'OK 0');
run('flow by name, case and spaces ignored', () => JSON.stringify(F.flowIds([{ id: 'x', name: ' AUTO ', unit: '' }], [{ id: 'd1', name: 'Auto', unit: 'U1' }])), 'OK {"x":"d1"}');
run('two flows of that name: the one of the same unit, else none', () => {
  const here = [{ id: 'd1', name: 'Auto', unit: 'U1' }, { id: 'd2', name: 'Auto', unit: 'U2' }];
  return JSON.stringify(F.flowIds([{ id: 'x', name: 'Auto', unit: 'u2' }, { id: 'y', name: 'Auto', unit: 'U3' }], here));
}, 'OK {"x":"d2"}');
run('flows without a name match nothing', () => JSON.stringify(F.flowIds([{ id: 'x', name: '', unit: '' }], [{ id: 'd1', name: '', unit: '' }])), 'OK {}');
run('the note names three variables, then counts', () => F.missingText({ variables: ['A', 'B', 'C', 'D', 'E'], steps: 2 }), 'OK Biến chưa có trong project: A, B, C và 2 biến khác. 2 ô step chưa tìm được flow cùng tên.');
run('nothing missing: no note', () => F.missingText({ variables: [], steps: 0 }) === '', 'OK true');

(async () => {
  // ---- Export
  const from = app(project('May A', flows, screens()));
  from.setPick(all => all.slice(0, 1));
  await from.save();
  const file = JSON.parse(from.saved);
  run('export: the screen picked, its flow by name, nothing else of the project', () => [file.monitorScreens.length, JSON.stringify(file.flows), Object.keys(file).join(), from.name].join(' '),
    'OK 1 [{"id":"d1","name":"Auto","unit":""}] version,exported,monitorScreens,flows,monitorPictures May_A_Toàn_máy.gfscreens');
  from.saved = null; from.setPick(() => null);
  await from.save();
  run('export cancelled: no file', () => from.saved, 'OK null');

  // ---- Import
  const to = app(project('May B', [{ id: 'z9', name: 'Auto' }], screens()), ['CY01']);
  const old = JSON.stringify(to.project.monitorScreens), rest = JSON.stringify([to.project.diagrams, to.project.units, to.project.ioMapping, to.project.constants]);
  await to.load(JSON.stringify(file));
  const first = to.project.monitorScreens[2];
  run('import: added beside the old ones under a free name, and shown', () => names(to) + ' ' + (to.mon.screenId === first.id) + ' ' + (JSON.stringify(to.project.monitorScreens.slice(0, 2)) === old), 'OK Toàn máy|Trạm 2|Toàn máy (2) true true');
  run('import: the step has the flow of that name here, the block is still carried', () => first.items[2].props.flowId + ' ' + (first.items[1].parentId === first.items[0].id), 'OK z9 true');
  run('import: the rest of the project is as it was', () => JSON.stringify([to.project.diagrams, to.project.units, to.project.ioMapping, to.project.constants]) === rest, 'OK true');
  run('import says which variable is not here', () => to.toasts.join(), 'OK Đã thêm 1 màn hình. Biến chưa có trong project: CY02.LSH.');
  to.last.action.run();
  run('Undo: the screens from before', () => (JSON.stringify(to.project.monitorScreens) === old) + ' ' + to.mon.screenId, 'OK true a');

  await to.load(JSON.stringify(file));
  to.project.monitorScreens[2].name = 'Sửa';
  to.last.action.run();
  run('Undo after an edit: refused, the edit stays', () => names(to) + ' ' + to.toasts[to.toasts.length - 1], /^OK Toàn máy\|Trạm 2\|Sửa .*Ctrl\+Z/);

  const cancelled = app(project('C', flows, screens()));
  cancelled.setPick(() => null);
  await cancelled.load(JSON.stringify(file));
  run('import cancelled: nothing changes', () => names(cancelled) + ' ' + cancelled.toasts.length, 'OK Toàn máy|Trạm 2 0');

  const whole = { project: { id: 'P', name: 'P' }, units: [{ id: 'u', name: 'U1' }], diagrams: [{ id: 'd1', name: 'Auto', unitId: 'u' }, { id: 'd2', name: 'Origin', unitId: 'u' }], ioMapping: { entries: [1] }, monitorScreens: screens() };
  const fresh = app(project('D', [{ id: 'n1', name: 'Auto' }], [{ id: 'e', name: 'Màn hình 1', items: [] }]), ['CY01', 'CY02']);
  await fresh.load(JSON.stringify(whole));
  run('from a project file into a new project: only the screens, the empty one makes room', () => [names(fresh), fresh.project.diagrams.length, fresh.project.ioMapping, fresh.project.monitorScreens.map(s => s.items.filter(i => i.type === 'step').map(i => i.props.flowId || '-').join()).join('|')].join(' '), 'OK Toàn máy|Trạm 2 1 D n1|-');
  run('and the lost flow is said', () => fresh.toasts.join(), 'OK Đã thêm 2 màn hình. 1 ô step chưa tìm được flow cùng tên.');

  const bad = app(project('E', flows, screens()));
  await bad.load('not json'); await bad.load('{"state":{}}');
  await bad.load('{"project":{},"diagrams":[]}');
  run('wrong files: said, nothing changes', () => [bad.errors.length, bad.toasts.join(), names(bad)].join(' '), 'OK 2 File này không có màn hình giám sát nào. Toàn máy|Trạm 2');

  const busy = app(project('F', flows, screens()));
  busy.setPick(all => { busy.project = project('G', [], []); return all; });
  await busy.load(JSON.stringify(file));
  run('another project opened meanwhile: left alone', () => busy.project.monitorScreens.length + ' ' + /Project đã đổi/.test(busy.toasts.join()), 'OK 0 true');

  // ---- Pictures
  const png = n => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, ...Array.from({ length: 5000 }, (_, i) => (i * n) & 255)]);
  const keep = async (box, data) => { const id = await box.P.idOf(data); box.kept.set(id, { id, name: 'may.png', type: 'image/png', width: 20, height: 10, data, used: 0 }); return id; };
  const drawn = app(project('H', [], [])), one = await keep(drawn, png(1)), two = await keep(drawn, png(9));
  drawn.project.monitorScreens = drawn.M.normalizeScreens([one, two].map((image, i) => ({ id: 's' + i, name: 'S' + i, items: [{ type: 'picture', props: { image } }] })));
  await drawn.save();
  const both = JSON.parse(drawn.saved), other = app(project('I', [], []));
  other.setPick(all => all.slice(1));
  await other.load(JSON.stringify(both));
  run('pictures travel; only those of the screens picked are kept', () => both.monitorPictures.length + ' ' + (Array.from(other.kept.keys()).join() === two) + ' ' + (other.project.monitorScreens[0].items[0].props.image === two), 'OK 2 true true');
  const broken = app(project('J', [], []));
  await broken.load(JSON.stringify({ ...both, monitorPictures: both.monitorPictures.map(p => ({ ...p, data: '%%' })) }));
  run('broken pictures: the screens come in, and it is said', () => broken.project.monitorScreens.length + ' ' + broken.toasts.join(), /^OK 2 .*2 ảnh máy không nhập được/);
  drawn.kept.delete(one);
  await drawn.save();
  run('picture gone: export says so', () => drawn.toasts.pop(), /thiếu 1 ảnh máy/);
})();
