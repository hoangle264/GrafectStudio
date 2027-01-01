// Monitoring screens (docs/DESIGN_MONITOR_SCREEN.md, phase 1): model, limit, loading what a file holds, undo, and
// that Export / Import (Replace and Merge) keep the screens and their pictures.
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(repo, 'src/web/js', file), 'utf8');
const sandbox = { console, TextDecoder, TextEncoder };
vm.createContext(sandbox);
vm.runInContext(read('core/utils.js') + '\n' + read('editor/monitor-screen.js') + '\n' + read('editor/monitor-symbols.js') + '\n' + read('editor/monitor-picture.js')
  + '\nthis.M = GrafcetStudioMonitorScreen; this.S = GrafcetStudioMonitorSymbols; this.P = GrafcetStudioMonitorPictures;', sandbox);
const M = sandbox.M, S = sandbox.S, P = sandbox.P;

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

// ---- Groups and hidden devices
const zone = more => Object.assign({ id: 'z', type: 'group', x: 300, y: 300, props: { width: 300, height: 200, label: 'Kẹp' } }, more);
const parents = s => s.items.map(i => i.id + ':' + (i.parentId || '-')).join(' ');
const dropAt = (s, id, x, y) => { const i = s.items.find(j => j.id === id), g = M.clusterOf(s.items, i); M.setField(i, 'x', x, g); M.setField(i, 'y', y, g); M.regroup(s, i); return i.parentId || '-'; };
run('group: dropped in it goes in, dragged out it leaves', () => { const s = screenOf(zone(), { id: 'c', type: 'cylinder', x: 800, y: 300 }); return [dropAt(s, 'c', 310, 290), dropAt(s, 'c', 380, 320), dropAt(s, 'c', 800, 300)].join(); }, 'OK z,z,-');
run('group: what an axis carries stays with the axis, the axis itself goes in', () => { const s = screenOf(zone(), { id: 'ax', type: 'servo', x: 800, y: 300 }, { id: 'c', type: 'cylinder', x: 800, y: 340, parentId: 'ax' }); M.regroup(s, s.items[2]); return dropAt(s, 'c', 800, 330) + ' ' + dropAt(s, 'ax', 300, 300) + ' ' + parents(s); }, 'OK ax z z:- ax:z c:ax');
run('group: of frames that overlap the smaller one, and it is kept while the item is in it', () => { const s = screenOf(zone(), zone({ id: 'big', props: { width: 900, height: 500 } }), { id: 'c', type: 'lamp', x: 1200, y: 60 }, { id: 'd', type: 'lamp', x: 600, y: 300, parentId: 'big' }); return dropAt(s, 'c', 300, 300) + ' ' + dropAt(s, 'd', 300, 300); }, 'OK z big');
run('group: a background goes in only as a whole', () => { const s = screenOf(zone(), { id: 'r', type: 'rect', x: 900, y: 300, props: { width: 500, height: 100 } }, { id: 'q', type: 'rect', x: 900, y: 300, props: { width: 100, height: 100 } }); return dropAt(s, 'r', 300, 300) + dropAt(s, 'q', 300, 300); }, 'OK -z');
run('group: takes what stands in the frame, not what is carried or lies outside', () => { const s = screenOf({ id: 'c', type: 'cylinder', x: 300, y: 300 }, { id: 'g', type: 'gripper', x: 340, y: 300, parentId: 'c' }, { id: 'far', type: 'lamp', x: 900, y: 300 }, zone(), zone({ id: 'z2' })); const n = M.takeLoose(s, s.items[3]); return n + ' ' + M.looseIn(s, s.items[3]).length + ' ' + parents(s); }, 'OK 1 0 c:z g:c far:- z:- z2:-');
run('group: never in a group or on an axis, and it does not turn', () => { const s = screenOf(zone({ parentId: 'z2', angle: 90 }), zone({ id: 'z2' }), { id: 'ax', type: 'servo', x: 900, y: 600 }), z = s.items[0]; const before = parents(s) + ' ' + z.angle; M.rotateItem(z, 90, M.clusterOf(s.items, z)); M.setField(z, 'angle', 45); M.regroup(s, z); return [before, z.angle, M.attachItem(s, 'z', 'z2'), M.attachItem(s, 'z', 'ax'), M.carriersFor(s, z).length, z.parentId].join(); }, 'OK z:- z2:- ax:- 0,0,false,false,0,');
run('group: moving it takes all along, deleting it leaves all where it is', () => { const s = screenOf(zone(), { id: 'c', type: 'cylinder', x: 300, y: 300, parentId: 'z' }, { id: 'g', type: 'gripper', x: 340, y: 300, parentId: 'c' }), z = s.items[0]; M.setField(z, 'x', 500, M.clusterOf(s.items, z)); M.removeItem(s, 'z'); return s.items.map(i => i.x).join() + ' ' + parents(s); }, 'OK 500,540 c:- g:c');
run('group: a copy has copies of what is in it, or there is no copy', () => { const s = screenOf(zone(), { id: 'c', type: 'pump', x: 250, y: 300, parentId: 'z' }, { id: 'd', type: 'pump', x: 350, y: 300, parentId: 'z' }, { id: 'p', type: 'pipe', props: { from: { itemId: 'c', port: 1 }, to: { itemId: 'd', port: 0 } } }); const copy = M.duplicateItem(s, 'z'), n = s.items.length; while (M.room(s) > 3) M.addItem(s, 'rect', 0, 0); return n + ' ' + M.clusterOf(s.items, copy).length + ' ' + M.duplicateItem(s, 'z') + ' ' + s.items.length; }, 'OK 8 3 null 297');
run('group: drawn under pipes and devices, what is in it on its own', () => { const s = screenOf({ id: 'c', type: 'pump', x: 250, y: 300, parentId: 'z' }, { id: 'e', type: 'rect', x: 300, y: 300, parentId: 'z', props: { shade: '0' } }, zone(), { id: 'd', type: 'lamp', x: 900, y: 300 }), l = M.layersOf(s.items); return [l.under, l.above].map(a => a.map(i => i.id).join('')).join(' ') + ' ' + M.carriedBy(s.items).size; }, 'OK ez cd 0');
run('group: things in it change places with things beside it', () => { const s = screenOf({ id: 'a', type: 'rect', x: 300, y: 300, parentId: 'z' }, { id: 'b', type: 'rect', x: 320, y: 300 }, zone()); M.orderItem(s, 'a', 'forward'); return s.items.map(i => i.id).join('') + ' ' + M.canOrder(s, s.items.find(i => i.id === 'z'), 'front'); }, 'OK baz false');
run('group: handle and resize agree', () => { const i = screenOf(zone()).items[0], h = M.handleOf(i), before = JSON.stringify(i.props); M.resizeItem(i, h.x, h.y, true); const same = JSON.stringify(i.props) === before; M.resizeItem(i, 200, 120, true); return same + ' ' + i.props.width + 'x' + i.props.height; }, 'OK true 400x240');
run('group: missing devices are not put into it', () => { const s = screenOf(zone({ x: 200, y: 200, props: { width: 400, height: 380 } })); const n = M.addMissing(s, catalog); return n + ' ' + M.looseIn(s, s.items[0]).length; }, 'OK 2 0');
run('hidden: only the symbol that says so, a folded group with all in it, and pipes to them', () => {
  const s = screenOf(zone(), { id: 'ax', type: 'servo', x: 300, y: 300, parentId: 'z' }, { id: 'c', type: 'cylinder', x: 300, y: 320, parentId: 'ax' }, { id: 'h', type: 'pump', x: 700, y: 300, props: { hideInView: true } },
    { id: 'k', type: 'valve', x: 800, y: 300, parentId: 'h' }, { id: 't', type: 'valve', x: 900, y: 300 }, { id: 'p', type: 'pipe', props: { from: { itemId: 'h', port: 1 }, to: { itemId: 't', port: 0 } } });
  const gone = (folded, ...alarms) => Array.from(M.concealed(s.items, () => folded, i => alarms.includes(i.id))).sort().join('') || '-';
  return [gone(false), gone(true), gone(true, 'c'), gone(false, 'h')].join(' ');
}, 'OK hp axchp axhp -');
run('hidden: a device setting, off in screens made before', () => Object.keys(M.SPECS).filter(t => (M.SPECS[t].source === 'device') !== M.SPECS[t].fields.some(f => f.key === 'hideInView')).join() + screenOf({ type: 'cylinder', props: { stroke: 50 } }).items[0].props.hideInView, 'OK false');
run('group: its name from a file is escaped and cut to the frame', () => { const t = S.symbol(screenOf(zone({ props: { width: 120, label: '<b>' + 'x'.repeat(40) } })).items[0]); return /&lt;b&gt;x+…</.test(t) + ' ' + /<b>/.test(t); }, 'OK true false');

// ---- Loading
run('wrong values get the default, sizes stay in range', () => { const i = screenOf({ type: 'cylinder', x: 'abc', y: 1e9, angle: -90, props: { stroke: 'x"><script>', labelX: 5 } }).items[0]; return [i.x, i.y, i.angle, i.props.stroke, i.props.labelX, i.props.showLabel].join(); }, 'OK 17,630,270,40,5,true');
run('not screens at all', () => [M.normalizeScreens(null), M.normalizeScreens({}), M.normalizeScreens([null, 5, []])].map(l => l.length).join(), 'OK 0,0,0');
run('same id twice: each item gets its own', () => { const s = screenOf({ id: 'a', type: 'rect' }, { id: 'a', type: 'rect' }); return s.items[0].id === 'a' && s.items[1].id !== 'a'; }, 'OK true');
run('a kind of a later version is kept as it came', () => { const i = screenOf({ type: 'laser', x: 1, y: 2, parentId: 'p', props: { flow: 6 } }, { id: 'p', type: 'stand' }).items[0]; return JSON.stringify([i.type, i.parentId, i.props]) + /ms-unknown/.test(S.symbol(i)); }, 'OK ["laser","p",{"flow":6}]true');
run('"constructor" is not a kind', () => String(M.specOf('constructor')), 'OK undefined');
run('text from a file is escaped', () => S.symbol(screenOf({ type: 'text', props: { text: '<img src=x onerror=1>' } }).items[0]), /&lt;img src=x onerror=1&gt;/);
run('loading twice changes nothing', () => { const once = M.normalizeScreens([{ items: [{ type: 'lamp' }, { type: 'number', props: { low: '1,5' } }] }]); return JSON.stringify(once) === JSON.stringify(M.normalizeScreens(JSON.parse(JSON.stringify(once)))) && once[0].items[1].props.low; }, 'OK 1.5');

// ---- Editing
run('settings: text that is not a number is refused, empty clears only an optional one', () => { const i = screenOf({ type: 'number' }).items[0]; return [M.setField(i, 'low', '0,4'), i.props.low, M.setField(i, 'low', 'abc'), i.props.low, M.setField(i, 'low', ''), i.props.low, M.setField(i, 'width', ''), i.props.width, M.setField(i, 'width', '9999'), i.props.width].join(); }, 'OK true,0.4,false,0.4,true,,false,120,true,600');
run('angle stays in 0..359', () => { const i = screenOf({ type: 'rect', angle: 300 }).items[0]; M.rotateItem(i, 90); const a = i.angle; M.setField(i, 'angle', '-45'); return a + ' ' + i.angle; }, 'OK 30 315');
run('handle and resize agree, also when turned', () => ['cylinder', 'servo', 'number', 'rect', 'table', 'picture', 'tank', 'mixer', 'pipeEnd'].map(type => {
  const i = screenOf({ type, x: 100, y: 50, angle: 90 }).items[0], before = JSON.stringify(i.props), h = M.handleOf(i);
  const p = M.toLocal(i, i.x - h.y, i.y + h.x);   // the handle on the screen for a quarter turn
  M.resizeItem(i, p.x, p.y, true);
  return JSON.stringify(i.props) === before;
}).join(), 'OK ' + Array(9).fill(true).join());
run('added on a taken spot: moves on', () => { const s = screenOf(); M.addItem(s, 'lamp', 100, 100); const i = M.addItem(s, 'lamp', 100, 100); return i.x + ',' + i.y; }, 'OK 120,120');
run('added by click: a free spot in the frame, blocks do not count', () => { const s = screenOf(); M.addItem(s, 'rect', 400, 300); M.addItem(s, 'cylinder', 400, 300); const i = M.addItem(s, 'step', 400, 300); M.settle(s, i); const lamp = M.addItem(screenOf(), 'lamp', 400, 300); M.settle(screenOf(), lamp); return (Math.abs(i.y - 300) >= 40 || Math.abs(i.x - 400) >= 40) + ' ' + (i.x >= 0 && i.x + 346 <= 1280 && i.y >= 0 && i.y <= 720) + ' ' + lamp.x + ',' + lamp.y; }, 'OK true true 400,300');
run('added by click, no free spot: stays', () => { const s = screenOf(); for (let x = 50; x <= 1230; x += 98) for (let y = 20; y <= 690; y += 55) M.addItem(s, 'lamp', x, y); const i = M.addItem(s, 'lamp', 405, 305); M.settle(s, i); return i.x + ',' + i.y; }, 'OK 405,305');
run('a copy does not share settings', () => { const s = screenOf({ type: 'rect' }); const c = M.duplicateItem(s, s.items[0].id); c.props.width = 7; return s.items[0].props.width + ' ' + (c.id !== s.items[0].id); }, 'OK 100 true');
run('order', () => { const s = screenOf({ id: 'a', type: 'rect' }, { id: 'b', type: 'rect' }, { id: 'c', type: 'rect' }); M.orderItem(s, 'a', 'front'); M.orderItem(s, 'c', 'back'); return s.items.map(i => i.id).join(''); }, 'OK cba');
const ids = s => s.items.map(i => i.id).join('');
const can = (s, id) => ['front', 'forward', 'backward', 'back'].map(o => (M.canOrder(s, s.items.find(i => i.id === id), o) ? 1 : 0)).join('');
const block = (id, x, more) => ({ id, type: 'rect', x, y: 200, ...more, props: { width: 100, height: 40, shade: 1, ...(more && more.props) } });
run('one step passes the next item that overlaps, not the ones elsewhere', () => { const s = screenOf(block('a', 200), block('x', 800), block('b', 220), block('c', 240)); const out = []; ['forward', 'forward', 'forward', 'backward', 'backward', 'backward'].forEach(o => { M.orderItem(s, 'a', o); out.push(ids(s)); }); return out.join(); }, 'OK xbac,xbca,xbca,xbac,xabc,xabc');
run('order buttons: only what would change something', () => { const s = screenOf(block('a', 200), block('b', 220), block('x', 800)); return [can(s, 'a'), can(s, 'b'), can(s, 'x')].join(); }, 'OK 1100,1011,0001');
run('empty frames and pipes keep their layer', () => { const s = screenOf(block('f', 200, { props: { shade: 0 } }), block('a', 200), { id: 'p', type: 'pump', x: 600, y: 200 }, { id: 'q', type: 'pump', x: 800, y: 200 }); M.addPipe(s, { itemId: 'p', port: 0 }, { itemId: 'q', port: 0 }); return can(s, 'f') + ' ' + can(s, s.items[4].id); }, 'OK 0000 0000');
run('in a cluster: order among what the same item carries', () => { const s = screenOf({ id: 't', type: 'table', x: 300, y: 200 }, block('a', 300, { parentId: 't' }), block('z', 300), block('b', 320, { parentId: 't' })); const before = can(s, 'a') + can(s, 'b'); M.orderItem(s, 'a', 'forward'); return before + ' ' + ids(s); }, 'OK 11000011 tzba');
run('an item passes a cluster that overlaps only by what it carries', () => { const s = screenOf(block('a', 600), { id: 't', type: 'table', x: 300, y: 200 }, block('b', 620, { parentId: 't' })); M.orderItem(s, 'a', 'forward'); return ids(s); }, 'OK tab');
run('a picture sent backward goes under everything it does not cover', () => { const s = screenOf(block('x', 800), block('a', 200), { id: 'i', type: 'picture', x: 200, y: 200 }); M.orderItem(s, 'i', 'backward'); const down = ids(s); M.orderItem(s, 'i', 'forward'); return down + ' ' + ids(s) + ' ' + can(s, 'i'); }, 'OK ixa xai 0011');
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
run('servo rail: whole by default, or only up to the slide', () => [{}, { rail: 'reach' }, { rail: 'x' }].map(props => { const i = screenOf({ type: 'servo', props: { width: 200, ...props } }).items[0], svg = S.symbol(i, undefined, [0, 0.5, 1]); return [i.props.rail, (svg.match(/ms-rail/g) || []).length, (svg.match(/ms-stop/g) || []).length, /ms-reach/.test(svg)].join(); }).join(' '), 'OK full,2,3,false reach,1,0,true full,2,3,false');
run('a rail up to the slide ends at its middle all the way', () => { const i = screenOf({ type: 'servo', x: 500, y: 300, props: { width: 200, rail: 'reach' } }).items[0]; return [0, 0.5, 1].every(at => { const { dx } = M.motionOf(i, at); return Math.abs(i.x - 100 + M.SLIDE_AT * M.railReach(dx) - (M.mountOf(i).x + dx)) < 1e-9; }); }, 'OK true');
run('end sensors: shown by default, hidden without the tick', () => ['cylinder', 'rotary'].map(type => [{}, { showSensors: false }].map(props => { const i = screenOf({ type, x: 300, y: 300, props }).items[0]; return (S.symbol(i).match(/ms-sensor/g) || []).length + ':' + M.boxOf(i).h; }).join()).join(' '), 'OK 2:45,0:34 2:60,0:60');
run('end sensors shown again at the lower edge: still inside', () => { const i = screenOf({ type: 'cylinder', x: 300, y: 703, props: { showSensors: false, showLabel: false } }).items[0], before = i.y; M.setField(i, 'showSensors', true); return [before, i.y, outside(i)].join(); }, 'OK 703,692,false');
// ---- Size of a symbol
const sized = (type, scale, props = {}) => screenOf({ id: 'i', type, x: 600, y: 350, props: { showLabel: false, ...props, scale } }).items[0];
const box = b => [b.x, b.y, b.w, b.h].map(v => Math.round(v * 100) / 100).join();
run('size: kinds that have it', () => M.TYPES.filter(t => M.SPECS[t].fields.some(f => f.key === 'scale')).join(), 'OK cylinder,rotary,gripper,servo,robot,lamp,number,pump,valve,mixer,pipeEnd,step');
run('size: 50 to 300, whole, 100 for what was saved before', () => [10, 900, 150.4, undefined, 'x'].map(v => sized('pump', v).props.scale).join(), 'OK 50,300,150,100,100');
run('size: a set length stays, the rest gets larger', () => [['cylinder', { stroke: 40 }], ['servo', { width: 200 }], ['mixer', { height: 120 }], ['pump', {}]].map(([t, p]) => [100, 200].map(s => { const i = sized(t, s, p); return box(M.boxOf(i)) + '>' + Math.round(M.travelOf(i)); }).join(' ')).join(' | '),
  'OK -35,-17,88,45>40 -50,-34,136,90>40 | -124,-19,230,38>168 -148,-38,260,76>136 | -30,-16,60,147>0 -60,-32,120,174>0 | -22,-22,44,44>0 -44,-44,88,88>0');
run('size: an axis is never shorter than its slide needs', () => { const i = sized('servo', 100, { width: 70 }); M.setField(i, 'scale', 300); const a = i.props.width; M.setField(i, 'width', 90); return [a, i.props.width, M.travelOf(i) > 0, sized('servo', 300, { width: 70 }).props.width].join(); }, 'OK 210,210,true,210');
run('size: handle and resize agree', () => ['cylinder', 'servo', 'number', 'mixer', 'pipeEnd'].map(t => { const i = sized(t, 150), before = JSON.stringify(i.props), h = M.handleOf(i); M.resizeItem(i, h.x, h.y, false); return JSON.stringify(i.props) === before; }).join(), 'OK true,true,true,true,true');
run('size: what an item carries stays on its spot', () => { const s = screenOf({ id: 'x', type: 'servo', x: 600, y: 300, angle: 90, props: { width: 300 } }, { id: 'w', type: 'rect', x: 600, y: 166, parentId: 'x' }), [x, w] = s.items, off = () => [w.x - M.mountOf(x).x, w.y - M.mountOf(x).y].map(Math.round).join(':'), a = off(); M.setField(x, 'scale', 250, M.clusterOf(s.items, x)); return a + ' ' + off() + ' ' + w.y; }, 'OK 0:0 0:0 190');
run('size: ports go out with the symbol', () => [100, 200].map(s => JSON.stringify(M.portsOf(sized('pump', s)).map(p => p.x))).join(' '), 'OK [-18,18] [-36,36]');
run('size: the label keeps its distance, and comes back', () => ['cylinder', 'rotary', 'gripper', 'servo', 'robot', 'pump', 'valve', 'mixer'].map(t => { const i = sized(t, 100, { showLabel: true }), first = [i.props.labelX, i.props.labelY].join(); M.setField(i, 'scale', 200); const big = [i.props.labelX, i.props.labelY].join(); M.setField(i, 'scale', 100); return big + ([i.props.labelX, i.props.labelY].join() === first ? '' : ' LOST ' + first); }).join(' '),
  'OK -71,54 64,-32 90,-32 -71,45 -71,50 -71,44 -71,28 56,-60');
run('size: larger at the edge, still inside', () => { const i = screenOf({ type: 'robot', x: 1200, y: 690 }).items[0]; M.setField(i, 'scale', 300); return outside(i); }, 'OK false');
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

// ---- Pictures
const picture = props => screenOf({ type: 'picture', x: 600, y: 300, props }).items[0], size = i => i.props.width + 'x' + Math.round(M.heightOf(i) * 100) / 100;
run('a picture keeps its proportion: by width, by height, by the corner', () => { const i = picture({ width: 200, ratio: 0.5 }), out = [size(i)]; M.setField(i, 'width', '300'); out.push(size(i)); M.setField(i, 'height', '80'); out.push(size(i)); M.resizeItem(i, 60, 100, true); out.push(size(i)); return out.join() + ' ' + M.setField(i, 'height', 'abc'); }, 'OK 200x100,300x150,160x80,400x200 false');
run('never larger than the frame, wide or tall, never too small', () => [[4000, 0.5], [4000, 3], [0, 0.5], [500, 0]].map(([width, ratio]) => size(picture({ width, ratio }))).join(), 'OK 1280x640,240x720,10x5,500x0.5');
run('the first picture gets a good size, another one keeps the width', () => { const i = picture(); M.setPicture(i, 'pic-1', 1600, 900, 'lines'); const a = size(i); M.setField(i, 'width', '400'); M.setPicture(i, 'pic-2', 100, 100, 'gray'); return a + ' ' + size(i) + ' ' + i.props.image + ' ' + i.props.look; }, 'OK 768x432 400x400 pic-2 gray');
run('a picture counts as one of the 300, and devices are put on top of it', () => { const s = filled(299); M.addItem(s, 'picture', 0, 0); const t = screenOf({ type: 'picture', x: 640, y: 360, props: { width: 1280 } }); return M.addItem(s, 'picture', 0, 0) + ' ' + M.addMissing(t, catalog); }, 'OK null 2');
run('drawn as <image>, without one a frame that says why', () => { const i = picture({ image: 'pic-1', look: 'lines', opacity: 40 }); return [/^<image class="ms-picture ms-look-lines" href="blob:a&quot;b"[^>]*opacity:0.4"\/>$/.test(S.symbol(i, undefined, [], { href: 'blob:a"b', note: '' })), /ms-nopicture.*Không tìm thấy ảnh/.test(S.symbol(i, undefined, [], { href: '', note: 'Không tìm thấy ảnh' }))].join(); }, 'OK true,true');
run('SVG without a viewBox: made from its size, in any unit', () => [[null, '200', '100px'], [null, '1in', '2.54cm'], ['', '100%', null], ['0 0 0 5', '10', '20'], ['5,6 70 80', '1', '1']].map(a => P.viewBoxOf(...a).map(Math.round).join(' ')).join(), 'OK 0 0 200 100,0 0 96 96,0 0 300 150,0 0 10 20,5 6 70 80');
const bytes = (...b) => Uint8Array.from(b), utf8 = t => new TextEncoder().encode(t);
run('type by the content, not the name', () => [bytes(0x89, 0x50, 0x4e, 0x47), bytes(0xff, 0xd8, 0xff), utf8('RIFF1234WEBP'), utf8('<?xml version="1.0"?><!-- x --><svg width="1"/>'), Uint8Array.from(Buffer.from('\ufeff<svg/>'.replace('/', ' /'), 'utf16le')), utf8('AC1027'), utf8('<html>svg</html>'), bytes()].map(b => P.typeOf(b) || '-').join(), 'OK image/png,image/jpeg,image/webp,image/svg+xml,image/svg+xml,-,-,-');
const chunk = (name, size) => Buffer.concat([Buffer.from([0, 0, 0, size]), Buffer.from(name), Buffer.alloc(size + 4)]);
run('a bitmap that was cut off is known', () => { const sign = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), whole = Buffer.concat([sign, chunk('IHDR', 13), chunk('IDAT', 90), chunk('IEND', 0)]), webp = Buffer.from('RIFF\x0c\0\0\0WEBPVP8 '.padEnd(20, 'x'), 'latin1');
  return [['png', whole], ['png', whole.subarray(0, 90)], ['jpeg', bytes(255, 216, 255, 218, 1, 255, 217, 255, 218, 5, 255, 217)], ['jpeg', bytes(255, 216, 255, 218, 1, 255, 217, 255, 218, 5)], ['webp', webp], ['webp', webp.subarray(0, 15)]].map(([t, d]) => P.isWhole('image/' + t, Uint8Array.from(d))).join(); }, 'OK true,false,true,false,true,false');
const pixels = (count, on, back) => Array.from({ length: 400 }, (_, i) => (i % 4 === 0 && i / 4 < count ? on : back)).reduce((all, p) => all.concat(p), []);
run('dark lines are known on nothing and on white; photos and light lines are left', () => [[10, [0, 0, 0, 255], [0, 0, 0, 0]], [10, [0, 0, 0, 255], [255, 255, 255, 255]], [50, [90, 120, 90, 255], [150, 140, 130, 255]], [10, [255, 255, 255, 255], [0, 0, 0, 0]], [10, [255, 255, 255, 255], [0, 0, 0, 255]], [0, [], [0, 0, 0, 0]]].map(a => String(P.isDarkDrawing(pixels(...a)))).join(), 'OK true,true,false,false,false,null');

// ---- Pumps, valves, tanks and pipes: A > pump > valve > tank (port 0), tank (port 3) > valve > C
const pipe = (id, from, a, to, b) => ({ id, type: 'pipe', props: { from: { itemId: from, port: a }, to: { itemId: to, port: b } } });
const plant = (...more) => screenOf({ id: 'A', type: 'pipeEnd', x: 100, y: 150 }, { id: 'P', type: 'pump', x: 250, y: 150 }, { id: 'V', type: 'valve', x: 400, y: 150 }, { id: 'T', type: 'tank', x: 640, y: 400 },
  { id: 'W', type: 'valve', x: 850, y: 445 }, { id: 'C', type: 'pipeEnd', x: 1000, y: 445 }, pipe('p1', 'A', 1, 'P', 0), pipe('p2', 'P', 1, 'V', 0), pipe('p3', 'V', 1, 'T', 0), pipe('p4', 'T', 3, 'W', 0), pipe('p5', 'W', 1, 'C', 0), ...more);
const way = (s, id) => M.routeOf(at(s, id), k => at(s, k)).map(p => p.x + ',' + p.y).join(' ');
const lit = (s, ...on) => Array.from(M.flowing(s.items, i => on.includes(i.id))).sort().join() || '-';
run('symbols of pumps, valves and mixers', () => [M.symbolFor('Pump', ['Cmd.Run']), M.symbolFor('ST_Valve', []), M.symbolFor('X', ['ZSO', 'ZSC']), M.symbolFor('Mixer', []), M.symbolFor('VAN_2', []), M.symbolFor('Advanced', []), M.symbolFor('CylValve', ['LSH', 'LSL'])].join(), 'OK pump,valve,valve,mixer,valve,,cylinder');
run('the symbol the device library names comes first, one not known here is left out', () => { const entry = [{ label: 'M1', format: 'Pump', signals: [{ name: 'Run' }] }]; return ['mixer', 'laser', 'lamp', ''].map(s => M.catalog(entry, () => s).devices[0].symbol).join(); }, 'OK mixer,pump,pump,pump');
run('pipe: straight between ports in line, right angles else', () => { const s = plant(); return [way(s, 'p1'), way(s, 'p3')].join(' / '); }, 'OK 155,150 232,150 / 417,150 586.67,150 586.67,310');
run('pipe: follows what is moved and turned', () => { const s = plant(); M.setField(at(s, 'P'), 'y', 250); const a = way(s, 'p1'); M.rotateItem(at(s, 'P'), 90); return a + ' / ' + way(s, 'p1'); }, 'OK 155,150 193.5,150 193.5,250 232,250 / 155,150 250,150 250,232');
run('pipe: to a port that looks away it goes around, never back over itself', () => {
  const s = screenOf({ id: 'a', type: 'pump', x: 600, y: 300 }, { id: 'b', type: 'pump', x: 400, y: 300 }, { id: 'c', type: 'pump', x: 640, y: 300 }, pipe('q', 'a', 1, 'b', 0), pipe('r', 'a', 1, 'c', 0));
  const back = id => { const p = M.routeOf(at(s, id), k => at(s, k)); return p.some((b, i) => { const a = p[i - 1], c = p[i + 1]; return a && c && (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < 0; }); };
  return [back('q'), back('r'), way(s, 'r')].join(' ');
}, 'OK false false 618,300 622,300');
run('pipe: every way stays in right angles and in the frame', () => { let bad = 0; for (let n = 0; n < 400; n++) {
  const s = screenOf({ id: 'a', type: 'pump', x: 30 + (n * 37) % 1220, y: 30 + (n * 53) % 660, angle: (n % 4) * 90 }, { id: 'b', type: 'tank', x: 90 + (n * 71) % 1100, y: 100 + (n * 29) % 520 }, pipe('q', 'a', n % 2, 'b', n % 5));
  const p = M.routeOf(at(s, 'q'), k => at(s, k)); if (p.some((b, i) => i && Math.abs(b.x - p[i - 1].x) > 0.51 && Math.abs(b.y - p[i - 1].y) > 0.51) || p.length < 2 || p.length > 6) bad++; } return bad; }, 'OK 0');
run('loaded: pipes to nothing, to a wrong port, to the same item or twice are dropped', () => plant(pipe('x1', 'A', 1, 'GONE', 0), pipe('x2', 'A', 7, 'T', 0), pipe('x3', 'T', 0, 'T', 1), pipe('x4', 'P', 0, 'A', 1), { id: 'x5', type: 'pipe' }, { id: 'x6', type: 'pipe', props: { from: 'A', to: null } }).items.map(i => i.id).join(), 'OK A,P,V,T,W,C,p1,p2,p3,p4,p5');
run('loaded: a pipe to a kind of a later version stays, and is not drawn', () => { const s = screenOf({ id: 'a', type: 'pump' }, { id: 'z', type: 'filter' }, pipe('q', 'a', 1, 'z', 4)); return s.items.length + ' ' + M.routeOf(at(s, 'q'), k => at(s, k)); }, 'OK 3 null');
run('pipes are kept by saving and loading, and do not move the drawing', () => { const s = plant(), again = M.normalizeScreens(JSON.parse(JSON.stringify([s])))[0]; return JSON.stringify(s) === JSON.stringify(again); }, 'OK true');
run('joining: the reason when it is refused', () => { const s = plant(), end = (itemId, port) => ({ itemId, port }); return [M.joinProblem(s, end('A', 1), end('A', 0)), M.joinProblem(s, end('P', 0), end('A', 1)), M.joinProblem(s, end('A', 1), end('T', 9)), M.joinProblem(s, end('T', 4), end('A', 0))].map(p => p ? 1 : 0).join('') + ' ' + !!M.addPipe(s, end('T', 4), end('A', 0)) + ' ' + M.addPipe(s, end('T', 4), end('A', 0)) + ' ' + s.items.length; }, 'OK 1110 true null 12');
run('pipes count among the 300', () => { const s = plant(); while (M.room(s)) M.addItem(s, 'lamp', 100, 600); return M.addPipe(s, { itemId: 'T', port: 4 }, { itemId: 'A', port: 0 }) + ' ' + s.items.length; }, 'OK null 300');
run('deleted: its pipes go with it', () => { const s = plant(); M.removeItem(s, 'V'); return s.items.map(i => i.id).join(); }, 'OK A,P,T,W,C,p1,p4,p5');
run('copied: a cluster takes the pipes between its items along, and needs room for them', () => {
  const s = screenOf({ id: 'b', type: 'rect', x: 300, y: 300 }, { id: 'P', type: 'pump', x: 280, y: 300, parentId: 'b' }, { id: 'V', type: 'valve', x: 380, y: 300, parentId: 'b' }, { id: 'A', type: 'pipeEnd', x: 100, y: 300 }, pipe('in', 'P', 1, 'V', 0), pipe('out', 'A', 1, 'P', 0));
  const c = M.duplicateItem(s, 'b'), fresh = s.items.slice(6), q = fresh.find(M.isPipe), ids = fresh.map(i => i.id);
  while (s.items.length < 297) M.addItem(s, 'lamp', 100, 600);
  return [fresh.length, ids.includes(q.props.from.itemId) && ids.includes(q.props.to.itemId), fresh.filter(i => i.parentId === c.id).length, M.duplicateItem(s, 'b'), s.items.length, M.duplicateItem(s, 'in')].join();
}, 'OK 4,true,2,,297,');
run('a pipe cannot be fixed to anything, and flows the other way when told', () => { const s = plant(), p = at(s, 'p1'); M.turnPipe(p); return M.attachItem(s, 'p1', 'T') + ' ' + p.props.from.itemId + p.props.to.itemId; }, 'OK false PA');
run('flow: all the way through, or not at all', () => { const s = plant(); return [lit(s), lit(s, 'P'), lit(s, 'V'), lit(s, 'P', 'V'), lit(s, 'W'), lit(s, 'P', 'V', 'W')].join(' '); }, 'OK - - - p1,p2,p3 p4,p5 p1,p2,p3,p4,p5');
run('flow: one open branch is enough, the shut one stays dark', () => { const s = plant({ id: 'V2', type: 'valve', x: 400, y: 250 }, { id: 'D', type: 'pipeEnd', x: 520, y: 250 }, pipe('b1', 'P', 1, 'V2', 0), pipe('b2', 'V2', 1, 'D', 0)); return [lit(s, 'P', 'V2'), lit(s, 'P', 'V')].join(' '); }, 'OK b1,b2,p1 p1,p2,p3');
run('flow: a closed circle runs, an end joined on goes on', () => { const s = screenOf({ id: 'P', type: 'pump', x: 200, y: 200 }, { id: 'V', type: 'valve', x: 400, y: 200 }, { id: 'E', type: 'pipeEnd', x: 600, y: 200 }, pipe('a', 'P', 1, 'V', 0), pipe('b', 'V', 1, 'E', 0), pipe('c', 'E', 1, 'P', 0)); return [lit(s, 'P', 'V'), lit(s, 'P')].join(' '); }, 'OK a,b,c -');
run('tank: carries its mixer; limits only where they are set', () => { const s = screenOf({ id: 't', type: 'tank', x: 400, y: 300, props: { high: 90 } }, { id: 'm', type: 'mixer', x: 400, y: 200, parentId: 't' }), svg = S.symbol(at(s, 't')); return at(s, 'm').parentId + ' ' + (svg.match(/ms-limit"/g) || []).length + ' ' + S.levelY(at(s, 't'), 0) + ' ' + S.levelY(at(s, 't'), 1) + ' ' + S.levelY(at(s, 't'), 7); }, 'OK t 1 88 -88 -88');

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
    flowEditBlocked: () => false, flushState() {}, historyReset() {}, saveProject() {}, renderTree() {}, renderTabs() {}, openTab() {}, captureProjectSnapshot() {}, restoreProjectSnapshot() {},
    choiceDialog: async () => box.choice, loadDiagramData: id => box.data[id] || null, saveDiagramData(id, state) { box.data[id] = { state }; }, deleteDiagramData(id) { delete box.data[id]; },
    Blob: function(parts) { box.saved = parts[0]; }, URL: { createObjectURL: () => 'blob:x' }, document: { createElement: () => ({ click() {} }) }, window: {},
    crypto: globalThis.crypto, TextDecoder, TextEncoder, atob, btoa, kept: new Map(), toasts: []
  };
  box.toast = text => box.toasts.push(text);
  box.store = { get: async id => box.kept.get(id), add: async p => { if (!box.kept.has(p.id)) box.kept.set(p.id, p); } };
  vm.createContext(box);
  vm.runInContext(read('editor/monitor-screen.js') + '\n' + read('editor/monitor-picture.js') + '\n' + read('editor/export.js')
    + '\nthis.load = importProjectFile; this.save = exportProject; this.P = GrafcetStudioMonitorPictures; P.useStore(store);', box);
  return box;
}
const base = (id, screens) => ({ id, name: id, machineName: 'M', units: [], devices: [], variables: { imported: [], user: [] }, diagrams: [{ id: 'd1', name: 'Auto_' + id }], monitorScreens: screens,
  servoPoints: [{ variable: 'SV_' + id, pointNo: 1, name: 'Chờ', position: 0, unit: 'mm' }, { variable: 'SV_All', pointNo: 1, name: id, position: null, unit: '' }],
  constants: [{ name: 'P_' + id, value: '2', comment: '' }, { name: 'C_MAX', value: id, comment: '' }] });
const flowScreen = id => M.normalizeScreens([{ id, name: 'Toàn máy', items: [{ id: 'i1', type: 'step', x: 5, y: 6, props: { flowId: 'd1' } }, { id: 'i2', type: 'pump', props: { flow: 6 } }] }]);

(async () => {
  const from = app(base('P1', flowScreen('s1')));
  await from.save();
  const file = () => JSON.parse(from.saved);
  run('export holds the screens', () => JSON.stringify(file().monitorScreens) === JSON.stringify(from.project.monitorScreens), 'OK true');

  const replaced = app(base('P2', []));
  await replaced.load(file());
  run('import, Replace: the same screens', () => JSON.stringify(replaced.project.monitorScreens) === JSON.stringify(from.project.monitorScreens), 'OK true');

  run('import, Replace: the servo points too', () => JSON.stringify(replaced.project.servoPoints) === JSON.stringify(from.project.servoPoints), 'OK true');

  run('import, Replace: the constants too', () => JSON.stringify(replaced.project.constants) === JSON.stringify(from.project.constants), 'OK true');

  const merged = app(base('P3', flowScreen('s1')));
  merged.choice = 'merge';
  await merged.load(file());
  run('import, Merge: added beside the old ones, the step follows the new id of its flow', () => {
    const [old, added] = merged.project.monitorScreens, diagram = merged.project.diagrams[1];
    return [merged.project.monitorScreens.length, old.items[0].props.flowId, added.id !== old.id, added.name, added.items[0].props.flowId === diagram.id && diagram.id !== 'd1'].join();
  }, 'OK 2,d1,true,Toàn máy (2),true');

  run('import, Merge: points of servos that had none', () => merged.project.servoPoints.map(p => p.variable + ' ' + p.name).join(), 'OK SV_P3 Chờ,SV_All P3,SV_P1 Chờ');

  run('import, Merge: constants not there yet, one here keeps its value', () => merged.project.constants.map(c => c.name + '=' + c.value).join(), 'OK P_P3=2,C_MAX=P3,P_P1=2');

  // Word and Numeric step addresses come from the flow variable, so the link must travel with the project.
  const linked = app(Object.assign(base('L1', []), { flowLinks: [{ code: 'FlowA', diagram: 'Auto_L1' }] }));
  await linked.save();
  const withLinks = () => JSON.parse(linked.saved);
  const links = box => box.project.flowLinks.map(l => l.code + '>' + l.diagram).join();
  const taker = app(base('L2', []));
  await taker.load(withLinks());
  run('import, Replace: each diagram keeps its flow variable', () => links(taker), 'OK FlowA>Auto_L1');
  const mergeLinks = async own => { const box = app(Object.assign(base('L3', []), { flowLinks: own })); box.choice = 'merge'; await box.load(withLinks()); return links(box); };
  const added = await mergeLinks([{ code: 'FlowX', diagram: 'Auto_L3' }]), kept = await mergeLinks([{ code: 'flowa', diagram: 'Auto_L3' }]), twice = await mergeLinks([{ code: 'FlowX', diagram: 'auto_l1' }]);
  run('import, Merge: added, unless the variable or the diagram is linked here already', () => [added, kept, twice].join(' | '), 'OK FlowX>Auto_L3,FlowA>Auto_L1 | flowa>Auto_L3 | FlowX>auto_l1');
  const unlinked = withLinks(), none = app(base('L4', []));
  delete unlinked.flowLinks;
  await none.load(unlinked);
  const broken = app(base('L5', []));
  await broken.load(Object.assign(withLinks(), { flowLinks: [null, { code: ' ' }, 7, { code: 'FlowB', diagram: ' Auto_B ' }] }));
  run('a file from before has none, and a damaged list is cleaned', () => links(none) + '|' + links(broken), 'OK |FlowB>Auto_B');

  // Every setting of a flow travels, also one this list does not know; folders and macro steps keep pointing at the right thing.
  const step = (id, macro) => ({ id, number: 1, kind: macro ? 'macro' : 'normal', macroFlowId: macro || null, actions: [] });
  const full = () => {
    const p = Object.assign(base('F1', []), {
      units: [{ id: 'u1', name: 'Unit', folders: [{ id: 'f1', name: 'Kẹp' }, { id: 'f2', name: 'Trả' }] }], structFolders: [{ id: 'sf1', name: 'Xi lanh' }],
      devices: [{ id: 'dev1', name: 'Cyl2', folderId: 'sf1', signals: [] }]
    });
    p.diagrams = [
      { id: 'd1', name: 'Chính', unitId: 'u1', folderId: 'f1', excludeFromCodegen: true, hideStepAddress: true, actionDisplay: 'chain', controlState: 'Manual', later: 5 },
      { id: 'd2', name: 'Điều phối', unitId: 'u1', folderId: 'f2', category: 'orchestrator', orchestratorConfig: { elements: [{ type: 'Start', config: {} }] } }
    ];
    return p;
  };
  const source = app(full());
  source.data = { d1: { state: { steps: [step('s1', 'd2'), step('s2', 'gone')], transitions: [], connections: [] } }, d2: { state: { steps: [step('s1')], transitions: [], connections: [] } } };
  await source.save();
  const whole = () => JSON.parse(source.saved);
  const KEYS = ['folderId', 'excludeFromCodegen', 'hideStepAddress', 'actionDisplay', 'controlState', 'category', 'orchestratorConfig', 'later'];
  const settings = d => JSON.stringify(KEYS.map(k => d[k] === undefined ? null : d[k]));
  const fresh = app(base('F2', []));
  await fresh.load(whole());
  run('import, Replace: every setting of every flow', () => fresh.project.diagrams.map((d, i) => settings(d) === settings(full().diagrams[i]) && !('data' in d)).join(), 'OK true,true');
  run('import, Replace: the struct folders, and macro steps as they were', () => JSON.stringify(fresh.project.structFolders) + ' ' + fresh.data.d1.state.steps.map(s => s.macroFlowId).join(), 'OK [{"id":"sf1","name":"Xi lanh"}] d2,gone');

  const own = Object.assign(base('F3', []), { units: [{ id: 'u1', name: 'Unit', folders: [{ id: 'mine', name: 'kẹp ' }] }], structFolders: [{ id: 'own', name: 'XI LANH' }] });
  own.diagrams.push({ id: 'd2', name: 'Của tôi' });
  const joined = app(own);
  joined.choice = 'merge';
  await joined.load(whole());
  const byName = name => joined.project.diagrams.find(d => d.name === name);
  run('import, Merge: a folder of the same name is used, a new one is added', () => [byName('Chính').folderId, byName('Điều phối').folderId, joined.project.units[0].folders.map(f => f.id).join('+'), joined.project.devices[0].folderId, joined.project.structFolders.length].join(), 'OK mine,f2,mine+f2,own,1');
  run('import, Merge: a macro step calls the flow it came with, not one here with the same id', () => {
    const steps = joined.data[byName('Chính').id].state.steps;
    return [steps[0].macroFlowId === byName('Điều phối').id, steps[0].macroFlowId !== 'd2', steps[1].macroFlowId, byName('Chính').excludeFromCodegen, byName('Điều phối').category].join();
  }, 'OK true,true,gone,true,orchestrator');
  const nothing = whole();
  delete nothing.structFolders;
  nothing.diagrams = [{ id: 'd1', name: 'Cũ' }];
  const older = app(base('F4', []));
  await older.load(nothing);
  run('a file from before: no exclusion, no folder, no empty keys', () => KEYS.filter(k => k in older.project.diagrams[0]).join() + '|' + older.project.structFolders.length, 'OK |0');

  const old = file();
  delete old.monitorScreens;
  const before = app(base('P4', flowScreen('s1')));
  before.choice = 'merge';
  await before.load(old);
  run('a file from before the feature merges without touching the screens', () => before.project.monitorScreens.length, 'OK 1');
  await (before.choice = 'replace', before.load(old));
  run('and replaces them by none', () => before.project.monitorScreens.length, 'OK 0');

  // Pictures: only their id is in the project, the file holds them.
  const quiet = (box, fn) => { box.console = { ...console, warn() {} }; return fn(); };
  const png = n => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, ...Array.from({ length: 70000 }, (_, i) => (i * n) & 255)]);
  const keep = async (box, data) => { const id = await box.P.idOf(data); box.kept.set(id, { id, name: 'may.png', type: 'image/png', width: 20, height: 10, data, used: 0 }); return id; };
  const pictureScreen = (...ids) => M.normalizeScreens([{ id: 's1', name: 'Máy', items: ids.map((image, i) => ({ id: 'p' + i, type: 'picture', x: 300, y: 300, props: { image } })) }]);
  const imagesOf = box => box.project.monitorScreens.map(s => s.items.map(i => i.props.image).join('+')).join(' | ');
  const same = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

  const drawn = app(base('Q1', [])), one = await keep(drawn, png(1));
  await keep(drawn, png(9));
  drawn.project.monitorScreens = pictureScreen(one, one);
  await drawn.save();
  const withPicture = () => JSON.parse(drawn.saved);
  run('export holds a shared picture once, and none that is not shown', () => withPicture().monitorPictures.map(p => p.id === one).join() + ' ' + (JSON.stringify(drawn.project).length < 2000), 'OK true true');

  const other = app(base('Q2', []));
  await other.load(withPicture());
  run('import on another machine: the picture is there', () => imagesOf(other) === one + '+' + one && same(other.kept.get(one).data, png(1)) && other.kept.get(one).name, 'OK may.png');

  // The file claims the id of another picture that is already here.
  const mine = app(base('Q3', [])), taken = await keep(mine, png(2)), clash = withPicture();
  mine.project.monitorScreens = pictureScreen(taken);
  clash.monitorPictures[0].id = taken;
  clash.monitorScreens[0].items.forEach(i => { i.props.image = taken; });
  mine.choice = 'merge';
  await mine.load(clash);
  run('import, Merge, same id for another picture: both stay, each screen shows its own', () => (imagesOf(mine) === taken + ' | ' + one + '+' + one) + ' ' + same(mine.kept.get(taken).data, png(2)) + ' ' + same(mine.kept.get(one).data, png(1)), 'OK true true true');
  await mine.load(withPicture());
  run('import, Merge, the same picture again: still kept once', () => mine.kept.size, 'OK 2');

  const plain = file(), noPictures = app(base('Q4', []));
  await noPictures.load(plain);
  run('a file without pictures opens, and none is written into the next one', () => noPictures.project.monitorScreens.length + ' ' + ('monitorPictures' in plain), 'OK 1 false');

  const lost = app(base('Q5', pictureScreen('pic-gone')));
  await lost.save();
  run('picture gone: export says so, the item and its place stay', () => [/thiếu 1 ảnh/.test(lost.toasts.join()), JSON.parse(lost.saved).monitorPictures.length, JSON.stringify(JSON.parse(lost.saved).monitorScreens) === JSON.stringify(lost.project.monitorScreens)].join(), 'OK true,0,true');
  let arrived = '';
  const first = lost.P.view('pic-gone', id => { arrived = id; }).state;
  await new Promise(done => setTimeout(done, 5));
  run('picture gone: found out once, then known', () => [first, arrived, lost.P.view('pic-gone', () => {}).state].join(), 'OK loading,pic-gone,missing');
  await quiet(lost, () => lost.load({ ...withPicture(), monitorPictures: [{ id: one, data: '%%' }, { id: 'x', data: btoa('hello') }, null] }));
  run('import with broken pictures: the rest comes in, and it is said', () => lost.kept.size + ' ' + (imagesOf(lost) === one + '+' + one) + ' ' + /3 ảnh máy không nhập được/.test(lost.toasts.join()), 'OK 0 true true');
})();
