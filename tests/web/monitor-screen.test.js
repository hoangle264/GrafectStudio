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
run('a kind of a later version is kept as it came', () => { const i = screenOf({ type: 'pump', x: 1, y: 2, parentId: 'p', props: { flow: 6 } }, { id: 'p', type: 'tank' }).items[0]; return JSON.stringify([i.type, i.parentId, i.props]) + /ms-unknown/.test(S.symbol(i)); }, 'OK ["pump","p",{"flow":6}]true');
run('"constructor" is not a kind', () => String(M.specOf('constructor')), 'OK undefined');
run('text from a file is escaped', () => S.symbol(screenOf({ type: 'text', props: { text: '<img src=x onerror=1>' } }).items[0]), /&lt;img src=x onerror=1&gt;/);
run('loading twice changes nothing', () => { const once = M.normalizeScreens([{ items: [{ type: 'lamp' }, { type: 'number', props: { low: '1,5' } }] }]); return JSON.stringify(once) === JSON.stringify(M.normalizeScreens(JSON.parse(JSON.stringify(once)))) && once[0].items[1].props.low; }, 'OK 1.5');

// ---- Editing
run('settings: text that is not a number is refused, empty clears only an optional one', () => { const i = screenOf({ type: 'number' }).items[0]; return [M.setField(i, 'low', '0,4'), i.props.low, M.setField(i, 'low', 'abc'), i.props.low, M.setField(i, 'low', ''), i.props.low, M.setField(i, 'width', ''), i.props.width, M.setField(i, 'width', '9999'), i.props.width].join(); }, 'OK true,0.4,false,0.4,true,,false,120,true,600');
run('angle stays in 0..359', () => { const i = screenOf({ type: 'rect', angle: 300 }).items[0]; M.rotateItem(i, 90); const a = i.angle; M.setField(i, 'angle', '-45'); return a + ' ' + i.angle; }, 'OK 30 315');
run('handle and resize agree, also when turned', () => ['cylinder', 'servo', 'number', 'rect', 'table'].map(type => {
  const i = screenOf({ type, x: 100, y: 50, angle: 90 }).items[0], before = JSON.stringify(i.props), h = M.handleOf(i);
  const p = M.toLocal(i, i.x - h.y, i.y + h.x);   // the handle on the screen for a quarter turn
  M.resizeItem(i, p.x, p.y, true);
  return JSON.stringify(i.props) === before;
}).join(), 'OK true,true,true,true,true');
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

// ---- Clusters: X axis > lift (points down) > gripper > part
const cluster = () => screenOf({ id: 'x', type: 'servo', x: 400, y: 200, props: { width: 200 } }, { id: 'z', type: 'cylinder', x: 316, y: 260, angle: 90, parentId: 'x' },
  { id: 'g', type: 'gripper', x: 316, y: 320, angle: 90, parentId: 'z' }, { id: 'w', type: 'rect', x: 316, y: 350, parentId: 'g' });
const at = (s, id) => s.items.find(i => i.id === id), where = s => s.items.map(i => i.id + ':' + i.x + ',' + i.y + ',' + i.angle).join(' ');
const group = (s, id) => M.clusterOf(s.items, at(s, id));
run('attach and detach: nothing moves (rule 1)', () => { const s = cluster(), before = where(s); const a = [M.attachItem(s, 'z', ''), M.attachItem(s, 'z', 'x'), M.attachItem(s, 'w', 'x')]; return a.join() + ' ' + (where(s) === before) + ' ' + at(s, 'w').parentId; }, 'OK true,true,true true x');
run('no loops: not to itself, nor to what it carries (rule 2)', () => { const s = cluster(); return [M.attachItem(s, 'x', 'x'), M.attachItem(s, 'x', 'g'), M.attachItem(s, 'z', 'w'), at(s, 'x').parentId, M.carriersFor(s, at(s, 'z')).map(i => i.id)].join(); }, 'OK false,false,false,,x');
run('a lamp carries nothing', () => { const s = screenOf({ id: 'l', type: 'lamp', x: 100, y: 100 }, { id: 'c', type: 'cylinder', x: 300, y: 300 }); return M.attachItem(s, 'c', 'l'); }, 'OK false');
run('one in the middle deleted: what it carried goes up and stays (rule 3)', () => { const s = cluster(), place = where(s).split(' ').filter(p => p[0] !== 'z').join(' '); M.removeItem(s, 'z'); const up = at(s, 'g').parentId; const same = where(s) === place; M.removeItem(s, 'x'); return up + ' ' + same + ' ' + ('parentId' in at(s, 'g')); }, 'OK x true false');
run('loaded: loops, missing carriers and lamps as carriers are detached', () => screenOf({ id: 'a', type: 'rect', parentId: 'b' }, { id: 'b', type: 'rect', parentId: 'a' }, { id: 'c', type: 'rect', parentId: 'c' }, { id: 'd', type: 'rect', parentId: 'zz' }, { id: 'l', type: 'lamp' }, { id: 'e', type: 'rect', parentId: 'l' }, { id: 'f', type: 'rect', parentId: 5 }).items.map(i => i.parentId || '-').join(''), 'OK -a-----');
run('a cluster moves as one, and stops as one at the edge', () => { const s = cluster(); M.setField(at(s, 'x'), 'x', 450, group(s, 'x')); const a = where(s); M.setField(at(s, 'x'), 'y', 9999, group(s, 'x')); const d = at(s, 'w').y - at(s, 'x').y; return a + ' / ' + d + ' ' + s.items.some(outside); }, 'OK x:450,200,0 z:366,260,90 g:366,320,90 w:366,350,0 / 150 false');
run('dragging the lift takes the gripper, not the axis', () => { const s = cluster(); M.setField(at(s, 'z'), 'x', 330, group(s, 'z')); return where(s); }, 'OK x:400,200,0 z:330,260,90 g:330,320,90 w:330,350,0');
run('a hundred small moves and back: no drift', () => { const s = cluster(), x = at(s, 'x'); M.rotateItem(x, 33, group(s, 'x')); const before = where(s); for (let i = 1; i <= 100; i++) M.setField(x, 'x', x.x + (i % 2 ? 1.37 : -1.37), group(s, 'x')); return where(s) === before; }, 'OK true');
run('turned: what it carries turns about it', () => { const s = cluster(); M.rotateItem(at(s, 'x'), 90, group(s, 'x')); return where(s); }, 'OK x:400,200,90 z:340,116,180 g:280,116,180 w:250,116,90');
run('longer: things stay on the slide and on the end of the rod', () => { const s = cluster(); M.setField(at(s, 'x'), 'width', 220, group(s, 'x')); const a = where(s); M.setField(at(s, 'z'), 'stroke', 60, group(s, 'z')); return a + ' / ' + at(s, 'g').y; }, 'OK x:400,200,0 z:306,260,90 g:306,320,90 w:306,350,0 / 330');
run('copied with all it carries, to the same carrier', () => { const s = cluster(), c = M.duplicateItem(s, 'z'), g = M.clusterOf(s.items, c); return s.items.length + ' ' + c.parentId + ' ' + g.map(i => i.type).join() + ' ' + (g[1].parentId === c.id && g[2].parentId === g[1].id) + ' ' + (g[1].x - at(s, 'g').x); }, 'OK 7 x cylinder,gripper,rect true 20');
run('no room for all of it: no copy', () => { const s = cluster(); while (s.items.length < 298) M.addItem(s, 'rect', 600, 600); return M.duplicateItem(s, 'z') + ' ' + s.items.length + ' ' + !!M.duplicateItem(s, 'w'); }, 'OK null 298 true');
run('a cluster is kept by saving and loading', () => { const s = cluster(); return where(s) + s.items.map(i => i.parentId).join() === where(M.normalizeScreens(JSON.parse(JSON.stringify([s])))[0]) + s.items.map(i => i.parentId).join(); }, 'OK true');
const now = (s, id, ats) => { const p = M.placeNow(at(s, id), k => at(s, k), c => M.motionOf(c, ats[c.id] || 0)); return Math.round(p.x) + ',' + Math.round(p.y); };
run('axes add up: X out 168, lift down 40', () => { const s = cluster(); return [now(s, 'w', {}), now(s, 'w', { x: 1 }), now(s, 'w', { x: 1, z: 1 }), now(s, 'z', { z: 1 })].join(' '); }, 'OK 316,350 484,350 484,390 316,260');
run('a rotary cylinder on an axis: turned about itself, then taken along', () => { const s = screenOf({ id: 'x', type: 'servo', x: 400, y: 300, props: { width: 132 } }, { id: 'r', type: 'rotary', x: 350, y: 300, parentId: 'x' }, { id: 'w', type: 'rect', x: 390, y: 300, parentId: 'r', props: { width: 10, height: 10 } }); return [now(s, 'w', { r: 1 }), now(s, 'w', { r: 1, x: 1 }), now(s, 'w', { r: 0.5, x: 0 })].join(' '); }, 'OK 350,340 450,340 378,328');
run('a table turns the other way when told so', () => [undefined, 'ccw'].map(way => M.motionOf(screenOf({ type: 'table', props: { way } }).items[0], 0.25).deg).join(), 'OK 90,-90');
run('stations: whole, 2 to 24', () => { const i = screenOf({ type: 'table' }).items[0]; return [i.props.stations].concat(['6,4', '99', 'x'].map(v => { M.setField(i, 'stations', v); return i.props.stations; })).join(); }, 'OK 4,6,24,24');
run('kinds that show the same devices', () => ['rotary', 'gripper', 'table', 'robot', 'lamp'].map(M.kindOf).join() + ' ' + M.symbolFor('ST_Robot', ['Status.INP']), 'OK cylinder,cylinder,servo,robot,lamp robot');
run('every kind has a symbol and a picture', () => M.TYPES.filter(type => /ms-unknown|NaN|undefined/.test(S.symbol(screenOf({ type }).items[0]) + S.icon(type))).join(), 'OK ');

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
const base = (id, screens) => ({ id, name: id, machineName: 'M', units: [], devices: [], variables: { imported: [], user: [] }, diagrams: [{ id: 'd1', name: 'Auto_' + id }], monitorScreens: screens,
  servoPoints: [{ variable: 'SV_' + id, pointNo: 1, name: 'Chờ', position: 0, unit: 'mm' }, { variable: 'SV_All', pointNo: 1, name: id, position: null, unit: '' }] });
const flowScreen = id => M.normalizeScreens([{ id, name: 'Toàn máy', items: [{ id: 'i1', type: 'step', x: 5, y: 6, props: { flowId: 'd1' } }, { id: 'i2', type: 'pump', props: { flow: 6 } }] }]);

(async () => {
  const from = app(base('P1', flowScreen('s1')));
  from.save();
  const file = () => JSON.parse(from.saved);
  run('export holds the screens', () => JSON.stringify(file().monitorScreens) === JSON.stringify(from.project.monitorScreens), 'OK true');

  const replaced = app(base('P2', []));
  await replaced.load(file());
  run('import, Replace: the same screens', () => JSON.stringify(replaced.project.monitorScreens) === JSON.stringify(from.project.monitorScreens), 'OK true');

  run('import, Replace: the servo points too', () => JSON.stringify(replaced.project.servoPoints) === JSON.stringify(from.project.servoPoints), 'OK true');

  const merged = app(base('P3', flowScreen('s1')));
  merged.choice = 'merge';
  await merged.load(file());
  run('import, Merge: added beside the old ones, the step follows the new id of its flow', () => {
    const [old, added] = merged.project.monitorScreens, diagram = merged.project.diagrams[1];
    return [merged.project.monitorScreens.length, old.items[0].props.flowId, added.id !== old.id, added.name, added.items[0].props.flowId === diagram.id && diagram.id !== 'd1'].join();
  }, 'OK 2,d1,true,Toàn máy (2),true');

  run('import, Merge: points of servos that had none', () => merged.project.servoPoints.map(p => p.variable + ' ' + p.name).join(), 'OK SV_P3 Chờ,SV_All P3,SV_P1 Chờ');

  const old = file();
  delete old.monitorScreens;
  const before = app(base('P4', flowScreen('s1')));
  before.choice = 'merge';
  await before.load(old);
  run('a file from before the feature merges without touching the screens', () => before.project.monitorScreens.length, 'OK 1');
  await (before.choice = 'replace', before.load(old));
  run('and replaces them by none', () => before.project.monitorScreens.length, 'OK 0');
})();
