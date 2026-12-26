// Monitoring screens (docs/DESIGN_MONITOR_SCREEN.md, phase 1): model, limit, loading what a file holds, undo, and
// that Export / Import (Replace and Merge) keep the screens.
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(repo, 'src/web/js', file), 'utf8');
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(read('core/utils.js') + '\n' + read('editor/monitor-screen.js') + '\n' + read('editor/monitor-symbols.js')
  + '\nthis.M = GrafcetStudioMonitorScreen; this.S = GrafcetStudioMonitorSymbols;', sandbox);
const M = sandbox.M, S = sandbox.S;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};
const screenOf = (...items) => M.normalizeScreens([{ id: 's', name: 'A', items }])[0];
const filled = count => { const s = screenOf(); for (let i = 0; i < count; i++) M.addItem(s, 'rect', i * 10, 0); return s; };

// ---- Limit
run('300 items fit, the next one does not', () => { const s = filled(300); return s.items.length + ' ' + M.addItem(s, 'rect', 0, 500) + ' ' + M.duplicateItem(s, s.items[0].id) + ' ' + s.items.length; }, 'OK 300 null null 300');
run('a loaded screen over the limit keeps all its items', () => { const s = screenOf(...Array.from({ length: 320 }, () => ({ type: 'rect' }))); return s.items.length + ' room ' + M.room(s); }, 'OK 320 room 0');
const catalog = M.catalog([
  { label: 'CY01', format: 'Cylinder', comment: 'Chặn phôi', signals: [{ name: 'LSH', dataType: 'Bool' }, { name: 'LSL', dataType: 'Bool' }] },
  { label: 'SV01', format: 'Servo', signals: [{ name: 'Cmd.PointNo', dataType: 'INT' }, { name: 'Status.INP', dataType: 'BOOL' }] },
  { label: 'F01', format: 'Flow', signals: [{ name: 'Step', dataType: 'DWord' }, { name: 'Note', dataType: 'STRING' }, { name: 'Dev', dataType: 'Bool', appOnly: true }] },
  { label: 'Auto', format: 'BOOL', signals: [] }, { label: 'Count', format: 'UINT', signals: [] }]);
run('symbols from the struct', () => catalog.devices.map(d => d.label + ':' + d.symbol).join(' '), 'OK CY01:cylinder SV01:servo F01:');
run('a struct without known signals goes by its name', () => [M.symbolFor('ST_RoboCylinder', []), M.symbolFor('MyCyl', ['LS_Up']), M.symbolFor('Alarm', ['Code'])].join(), 'OK servo,cylinder,');
run('tags: Bool or number, no text, no app-only member', () => catalog.tags.map(t => t.name + (t.bool ? '' : '#')).join(' '), 'OK CY01.LSH CY01.LSL SV01.Cmd.PointNo# SV01.Status.INP F01.Step# Auto Count#');
run('missing devices: only the ones not drawn yet, case ignored', () => { const s = screenOf({ type: 'cylinder', variable: 'cy01' }); return M.addMissing(s, catalog) + ' ' + s.items.map(i => i.variable).join() + ' then ' + M.addMissing(s, catalog); }, 'OK 1 cy01,SV01 then 0');
run('missing devices stop at the limit', () => { const s = filled(299); return M.addMissing(s, catalog) + ' ' + s.items.length + ' left ' + M.missingDevices(s, catalog).length; }, 'OK 1 300 left 1');
run('a variable that is gone leaves the item, unassigned', () => { const s = screenOf({ type: 'cylinder', variable: 'CY99' }); return s.items[0].variable + ' ' + M.deviceOf(s.items[0], catalog); }, 'OK CY99 undefined');

// ---- Loading
run('wrong values get the default, sizes stay in range', () => { const i = screenOf({ type: 'cylinder', x: 'abc', y: 1e9, angle: -90, props: { stroke: 'x"><script>', labelX: 5 } }).items[0]; return [i.x, i.y, i.angle, i.props.stroke, i.props.labelX, i.props.showLabel].join(); }, 'OK 17,630,270,40,5,true');
run('not screens at all', () => [M.normalizeScreens(null), M.normalizeScreens({}), M.normalizeScreens([null, 5, []])].map(l => l.length).join(), 'OK 0,0,0');
run('same id twice: each item gets its own', () => { const s = screenOf({ id: 'a', type: 'rect' }, { id: 'a', type: 'rect' }); return s.items[0].id === 'a' && s.items[1].id !== 'a'; }, 'OK true');
run('a kind of a later version is kept as it came', () => { const i = screenOf({ type: 'robot', x: 1, y: 2, parentId: 'p', props: { joints: 6 } }).items[0]; return JSON.stringify([i.type, i.parentId, i.props]) + /ms-unknown/.test(S.symbol(i)); }, 'OK ["robot","p",{"joints":6}]true');
run('"constructor" is not a kind', () => String(M.specOf('constructor')), 'OK undefined');
run('text from a file is escaped', () => S.symbol(screenOf({ type: 'text', props: { text: '<img src=x onerror=1>' } }).items[0]), /&lt;img src=x onerror=1&gt;/);
run('loading twice changes nothing', () => { const once = M.normalizeScreens([{ items: [{ type: 'lamp' }, { type: 'number', props: { low: '1,5' } }] }]); return JSON.stringify(once) === JSON.stringify(M.normalizeScreens(JSON.parse(JSON.stringify(once)))) && once[0].items[1].props.low; }, 'OK 1.5');

// ---- Editing
run('settings: text that is not a number is refused, empty clears only an optional one', () => { const i = screenOf({ type: 'number' }).items[0]; return [M.setField(i, 'low', '0,4'), i.props.low, M.setField(i, 'low', 'abc'), i.props.low, M.setField(i, 'low', ''), i.props.low, M.setField(i, 'width', ''), i.props.width, M.setField(i, 'width', '9999'), i.props.width].join(); }, 'OK true,0.4,false,0.4,true,,false,120,true,600');
run('angle stays in 0..359', () => { const i = screenOf({ type: 'rect', angle: 300 }).items[0]; M.rotateItem(i, 90); const a = i.angle; M.setField(i, 'angle', '-45'); return a + ' ' + i.angle; }, 'OK 30 315');
run('handle and resize agree, also when turned', () => ['cylinder', 'servo', 'number', 'rect'].map(type => {
  const i = screenOf({ type, x: 100, y: 50, angle: 90 }).items[0], before = JSON.stringify(i.props), h = M.handleOf(i);
  const p = M.toLocal(i, i.x - h.y, i.y + h.x);   // the handle on the screen for a quarter turn
  M.resizeItem(i, p.x, p.y, true);
  return JSON.stringify(i.props) === before;
}).join(), 'OK true,true,true,true');
run('added on a taken spot: moves on', () => { const s = screenOf(); M.addItem(s, 'lamp', 100, 100); const i = M.addItem(s, 'lamp', 100, 100); return i.x + ',' + i.y; }, 'OK 120,120');
run('added by click: a free spot in the frame, blocks do not count', () => { const s = screenOf(); M.addItem(s, 'rect', 400, 300); M.addItem(s, 'cylinder', 400, 300); const i = M.addItem(s, 'step', 400, 300); M.settle(s, i); const lamp = M.addItem(screenOf(), 'lamp', 400, 300); M.settle(screenOf(), lamp); return (Math.abs(i.y - 300) >= 40 || Math.abs(i.x - 400) >= 40) + ' ' + (i.x >= 0 && i.x + 346 <= 1280 && i.y >= 0 && i.y <= 720) + ' ' + lamp.x + ',' + lamp.y; }, 'OK true true 400,300');
run('added by click, no free spot: stays', () => { const s = screenOf(); for (let x = 50; x <= 1230; x += 98) for (let y = 20; y <= 690; y += 55) M.addItem(s, 'lamp', x, y); const i = M.addItem(s, 'lamp', 405, 305); M.settle(s, i); return i.x + ',' + i.y; }, 'OK 405,305');
run('a copy does not share settings', () => { const s = screenOf({ type: 'rect' }); const c = M.duplicateItem(s, s.items[0].id); c.props.width = 7; return s.items[0].props.width + ' ' + (c.id !== s.items[0].id); }, 'OK 100 true');
run('order', () => { const s = screenOf({ id: 'a', type: 'rect' }, { id: 'b', type: 'rect' }, { id: 'c', type: 'rect' }); M.orderItem(s, 'a', true); M.orderItem(s, 'c', false); return s.items.map(i => i.id).join(''); }, 'OK cba');
run('extent of a turned item', () => { const b = M.extentOf(screenOf({ type: 'rect', x: 200, y: 200, angle: 90, props: { width: 100, height: 40 } }).items[0]); return [b.x, b.y, b.w, b.h].map(Math.round).join(); }, 'OK 180,150,40,100');

// ---- Frame
const outside = i => { const b = M.extentOf(i); return b.x < -0.02 || b.y < -0.02 || b.x + b.w > 1280.02 || b.y + b.h > 720.02; };
run('no kind can leave the frame, at any side or angle', () => M.TYPES.filter(type => [0, 90, 37].some(angle => [[-9999, -9999], [9999, 9999], [9999, -9999]].some(([x, y]) => {
  const i = screenOf({ type, x: 600, y: 300, angle }).items[0]; M.setField(i, 'x', x); M.setField(i, 'y', y); return outside(i);
}))).join(), 'OK ');
run('longer, turned, copied or added at the edge: still inside', () => { const s = screenOf({ type: 'servo', x: 1100, y: 360 }), i = s.items[0]; M.setField(i, 'width', 900); const a = outside(i); M.rotateItem(i, 90); M.setField(i, 'width', 600); const c = M.duplicateItem(s, i.id); return [a, outside(i), outside(c), outside(M.addItem(s, 'cylinder', 5000, -10))].join(); }, 'OK false,false,false,false');
run('a label dragged out stops at the edge, the symbol stays', () => { const i = screenOf({ type: 'cylinder', x: 300, y: 300 }).items[0]; M.setField(i, 'labelX', -900); M.setField(i, 'labelY', 900); return [i.x, i.y, i.props.labelX, i.props.labelY].join(); }, 'OK 300,300,-300,356');
run('a drawing from before the frame keeps its layout', () => { const s = screenOf({ type: 'lamp', x: -400, y: 900 }, { type: 'lamp', x: 100, y: 1200 }); return s.items.map(outside).join() + ' ' + (s.items[1].x - s.items[0].x) + ',' + (s.items[1].y - s.items[0].y); }, 'OK false,false 500,300');
run('larger than the frame: nothing is lost', () => { const s = screenOf({ type: 'lamp', x: 0, y: 0 }, { type: 'lamp', x: 5000, y: 5000 }); return s.items.length + ' ' + s.items.map(outside).join(); }, 'OK 2 false,false');
const many = M.catalog(Array.from({ length: 50 }, (_, i) => ({ label: 'CY' + i, format: 'Cylinder', signals: [{ name: 'LSH', dataType: 'Bool' }, { name: 'LSL', dataType: 'Bool' }] })));
run('missing devices fill the frame, then stop: none outside, none on another', () => { const s = screenOf({ type: 'lamp', x: 340, y: 150 }), n = M.addMissing(s, many), b = s.items.map(M.extentOf); const hit = b.some((p, i) => b.some((q, j) => i < j && p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h)); return [n, s.items.length, s.items.some(outside), hit, M.addMissing(s, many)].join(); }, 'OK 35,36,false,false,0');
run('the cylinder has no direction arrow', () => (S.symbol(screenOf({ type: 'cylinder' }).items[0]).match(/<path/g) || []).length, 'OK 0');

// ---- Undo
run('undo, redo, and a new change drops the redo', () => {
  const h = M.newHistory(); M.record(h, 'v0', 's1'); M.record(h, 'v1', 's2');
  const a = M.step(h, 'undo', 'v2'), b = M.step(h, 'undo', 'v1'), none = M.step(h, 'undo', 'v0'), c = M.step(h, 'redo', 'v0');
  M.record(h, 'v1', 's1');
  return [a.screens, a.at, b.screens, none, c.screens, M.step(h, 'redo', 'x')].join();
}, 'OK v1,s2,v0,,v1,');

// ---- Export / Import (export.js)
function app(project) {
  const box = {
    console, project, openTabs: [], activeDiagramId: null, saved: null, choice: 'replace', toast() {}, notifyError(m) { throw new Error(m); }, data: {},
    flushState() {}, historyReset() {}, saveProject() {}, renderTree() {}, renderTabs() {}, openTab() {}, captureProjectSnapshot() {}, restoreProjectSnapshot() {},
    choiceDialog: async () => box.choice, loadDiagramData: id => box.data[id] || null, saveDiagramData(id, state) { box.data[id] = { state }; }, deleteDiagramData(id) { delete box.data[id]; },
    Blob: function(parts) { box.saved = parts[0]; }, URL: { createObjectURL: () => '' }, document: { createElement: () => ({ click() {} }) }, window: {}
  };
  vm.createContext(box);
  vm.runInContext(read('editor/monitor-screen.js') + '\n' + read('editor/export.js') + '\nthis.load = importProjectFile; this.save = exportProject;', box);
  return box;
}
const base = (id, screens) => ({ id, name: id, machineName: 'M', units: [], devices: [], variables: { imported: [], user: [] }, diagrams: [{ id: 'd1', name: 'Auto_' + id }], monitorScreens: screens });
const flowScreen = id => M.normalizeScreens([{ id, name: 'Toàn máy', items: [{ id: 'i1', type: 'step', x: 5, y: 6, props: { flowId: 'd1' } }, { id: 'i2', type: 'robot', props: { joints: 6 } }] }]);

(async () => {
  const from = app(base('P1', flowScreen('s1')));
  from.save();
  const file = () => JSON.parse(from.saved);
  run('export holds the screens', () => JSON.stringify(file().monitorScreens) === JSON.stringify(from.project.monitorScreens), 'OK true');

  const replaced = app(base('P2', []));
  await replaced.load(file());
  run('import, Replace: the same screens', () => JSON.stringify(replaced.project.monitorScreens) === JSON.stringify(from.project.monitorScreens), 'OK true');

  const merged = app(base('P3', flowScreen('s1')));
  merged.choice = 'merge';
  await merged.load(file());
  run('import, Merge: added beside the old ones, the step follows the new id of its flow', () => {
    const [old, added] = merged.project.monitorScreens, diagram = merged.project.diagrams[1];
    return [merged.project.monitorScreens.length, old.items[0].props.flowId, added.id !== old.id, added.name, added.items[0].props.flowId === diagram.id && diagram.id !== 'd1'].join();
  }, 'OK 2,d1,true,Toàn máy (2),true');

  const old = file();
  delete old.monitorScreens;
  const before = app(base('P4', flowScreen('s1')));
  before.choice = 'merge';
  await before.load(old);
  run('a file from before the feature merges without touching the screens', () => before.project.monitorScreens.length, 'OK 1');
  await (before.choice = 'replace', before.load(old));
  run('and replaces them by none', () => before.project.monitorScreens.length, 'OK 0');
})();
