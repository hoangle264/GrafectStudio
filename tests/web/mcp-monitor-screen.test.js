// MCP and the monitoring screens (docs/DESIGN_MCP.md, section 8): what get_monitor_symbols and get_monitor_screens answer.
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(repo, 'src/web/js', file), 'utf8');
const sandbox = { console, setTimeout, clearTimeout };
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(['core/utils.js', 'ai/contracts.js', 'ai/sanitizer.js', 'ai/mcp-read.js', 'editor/monitor-screen.js', 'ai/monitor-screen-ops.js', 'editor/mcp-tools.js'].map(read).join('\n')
  + '\nthis.M = GrafcetStudioMonitorScreen; this.O = GrafcetStudioAIMonitorScreen; this.R = GrafcetStudioMcpRead; this.call = mcpCompute;', sandbox);
const { M, O, R } = sandbox;

const run = async (name, fn, expect) => {
  let got;
  try { got = 'OK ' + await fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const catalog = M.catalog([
  { label: 'CY01', format: 'Cylinder', comment: 'Đẩy phôi', signals: [{ name: 'LSH' }, { name: 'LSL' }] },
  { label: 'CY02', format: 'Cylinder', comment: 'xem C:\\ban-ve\\cy02.pdf', signals: [{ name: 'LSH' }, { name: 'LSL' }] },
  { label: 'SV01', format: 'Servo', signals: [{ name: 'PointNo', dataType: 'INT' }, { name: 'INP' }] },
  { label: 'F01', format: 'Flow', signals: [{ name: 'Step', dataType: 'DWord' }] },
  { label: 'Part_Ready', format: 'BOOL', signals: [] }]);
const saved = () => [
  { id: 'ms-1', name: 'Trạm cấp phôi', items: [
    { id: 'x', type: 'servo', x: 760, y: 220, variable: 'SV01', props: { width: 420, labelX: 60 } },
    { id: 'z', type: 'cylinder', x: 566, y: 285, angle: 90, variable: 'cy02', parentId: 'x', props: { stroke: 60, labelX: 30, labelY: -30 } },
    { id: 'speed', type: 'number', x: 300, y: 600, variable: 'Gone', props: { label: 'OK/NG', unit: 'mm/s' } },
    { id: 'p1', type: 'pump', x: 200, y: 300 }, { id: 't1', type: 'tank', x: 400, y: 400 },
    { id: 'pipe', type: 'pipe', props: { from: { itemId: 'p1', port: 1 }, to: { itemId: 't1', port: 0 } } },
    { id: 'pic', type: 'picture', x: 640, y: 360, props: { image: 'a'.repeat(64) } }] },
  { id: 'ms-2', name: 'Tổng quan', items: [{ id: 'c', type: 'cylinder', x: 200, y: 200, variable: 'CY02' }] }];
const list = () => O.screens(saved(), catalog, '', true);
const one = id => O.screens(saved(), catalog, id, true);
const item = id => one('ms-1').items.find(i => i.id === id);
const symbol = type => O.symbols().symbols.find(s => s.type === type);

(async () => {
  // ---- get_monitor_symbols
  await run('symbols: every kind of SPECS, each with every open setting', () => {
    const all = O.symbols().symbols;
    const missing = Object.keys(M.SPECS).filter(type => { const s = all.find(x => x.type === type); return !s || (type !== 'pipe' && M.SPECS[type].fields.some(f => !f.hidden && f.kind !== 'picture' && !s.props.some(p => p.key === f.key))); });
    return all.length === Object.keys(M.SPECS).length ? 'missing: ' + missing.join() : 'count';
  }, 'OK missing: ');
  await run('symbols: limits, choices, variable', () => {
    const s = symbol('cylinder').props.find(p => p.key === 'stroke'), t = symbol('table').props.find(p => p.key === 'stations'), l = symbol('lamp');
    return [s.type, s.default, s.min, s.max, t.type, l.variable, l.props.find(p => p.key === 'meaning').choices.map(c => c.value).join('/'), symbol('number').props.find(p => p.key === 'low').nullable].join();
  }, 'OK number,40,10,300,integer,bool,on/warn/err,true');
  await run('symbols: a gripper takes a cylinder device', () => symbol('gripper').variable + ' ' + symbol('gripper').deviceSymbol, 'OK device cylinder');
  await run('symbols: port names', () => ['pump', 'valve', 'pipeEnd', 'tank'].map(t => symbol(t).ports.map(p => p.name).join('/')).join(' '), 'OK left/right left/right left/right topLeft/topRight/left/right/bottom');
  await run('port names are unique per kind and lie where they say', () => Object.keys(M.SPECS).every(type => {
    const ports = type === 'pipe' ? [] : symbol(type).ports || [];
    return new Set(ports.map(p => p.name)).size === ports.length
      && ports.every(p => (!/left/i.test(p.name) || p.x < 0) && (!/right/i.test(p.name) || p.x > 0) && (!/^top/.test(p.name) || p.y < 0) && (p.name !== 'bottom' || p.y > 0));
  }), 'OK true');
  await run('symbols: box with label and travel, symbolBox without the label', () => JSON.stringify([symbol('cylinder').box, symbol('cylinder').symbolBox]), 'OK [{"x":-71,"y":-17,"w":164,"h":107},{"x":-35,"y":-17,"w":128,"h":45}]');
  await run('symbols: picture and pipe say why they cannot be added, no picture id', () => /user can add/.test(symbol('picture').cannotAdd) + ' ' + /two ports/.test(symbol('pipe').cannotAdd) + ' ' + symbol('picture').props.some(p => p.key === 'image' || p.key === 'ratio'), 'OK true true false');
  await run('the numbers in the layout rules are those of the app', () => {
    const rules = O.symbols().layoutRules.join(' ');
    return [M.FRAME.w + ' x ' + M.FRAME.h, M.LABEL_W + ' x ' + M.LABEL_H, 'multiples of ' + M.GRID].every(t => rules.includes(t));
  }, 'OK true');

  // ---- Where carried things are fixed
  await run('mount: rod end and slide, also turned; nothing for a block', () => {
    const at = (type, angle, props) => { const s = M.normalizeScreens([{ items: [{ type, x: 600, y: 300, angle, props }] }])[0].items[0]; return M.mountOf(s) && Object.values(M.mountOf(s)).join('/'); };
    return [at('cylinder', 0, { stroke: 60 }), at('cylinder', 90, { stroke: 60 }), at('servo', 0, { width: 420 }), at('gripper', 180), at('rect', 0)].join();
  }, 'OK 658/300,600/358,406/300,572/300,');
  await run('mount follows what setField moves along', () => {
    const s = M.normalizeScreens([{ items: [{ id: 'a', type: 'cylinder', x: 600, y: 300 }] }])[0], a = s.items[0], m = M.mountOf(a);
    const b = M.addItem(s, 'gripper', m.x, m.y); M.attachItem(s, b.id, 'a');
    M.setField(a, 'stroke', 120, [a, b]);
    return b.x === M.mountOf(a).x && b.y === M.mountOf(a).y;
  }, 'OK true');

  // ---- get_monitor_screens, the list
  await run('list: screens with room', () => list().screens.map(s => [s.id, s.name, s.items, s.room].join('/')).join(' '), 'OK ms-1/Trạm cấp phôi/7/293 ms-2/Tổng quan/1/299');
  await run('list: devices, symbol and where they are, case ignored', () => list().devices.map(d => [d.variable, d.symbol, d.onScreens.join('+')].join(':')).join(' '), 'OK CY01:cylinder: CY02:cylinder:ms-1+ms-2 SV01:servo:ms-1');
  await run('list: a struct without a symbol stands apart', () => JSON.stringify(list().unrecognized), 'OK [{"variable":"F01","format":"Flow"}]');
  await run('list: a comment with a path is withheld, and said so', () => { const d = list().devices[1]; return d.comment + ' ' + d.withheld; }, 'OK undefined comment');
  await run('list: a device whose name cannot be shared is only counted', () => { const l = O.screens([], M.catalog([{ label: 'My_Token', format: 'Cylinder', signals: [{ name: 'LSH' }, { name: 'LSL' }] }]), '', true); return l.devices.length + ' ' + l.withheldDevices + ' ' + JSON.stringify(l).includes('Token'); }, 'OK 0 1 false');
  await run('list: says when Devices.json was not read', () => !!O.screens([], catalog, '', false).warning + ' ' + list().warning, 'OK true undefined');
  await run('no screens yet: none, and the project stays as it is', () => { const raw = []; return O.screens(undefined, catalog, '', true).screens.length + ' ' + O.screens(raw, catalog, '', true).screens.length + ' ' + raw.length; }, 'OK 0 0 0');

  // ---- get_monitor_screens, one screen
  await run('screen: box, mount and carrier', () => JSON.stringify([item('x').box, item('x').mount, item('z').carrier, item('z').box, item('z').mount]),
    'OK [{"x":526,"y":201,"w":450,"h":109},{"x":566,"y":220},"x",{"x":538,"y":240,"w":200,"h":168},{"x":566,"y":343}]');
  await run('screen: a unit such as mm/s is withheld, not empty', () => JSON.stringify([item('speed').props.unit, item('speed').withheld]), 'OK [null,["props.label","props.unit"]]');
  await run('screen: a variable that is gone is marked, one spelled otherwise is not', () => [item('speed').variableMissing, item('z').variableMissing, item('p1').variableMissing].join(), 'OK true,,');
  await run('screen: pipes by port name, in the order they were drawn', () => JSON.stringify(item('pipe')), 'OK {"id":"pipe","type":"pipe","from":{"item":"p1","port":"right"},"to":{"item":"t1","port":"topLeft"}}');
  await run('screen: a picture without its id', () => { const text = JSON.stringify(item('pic')); return item('pic').hasImage + ' ' + /aaaa|ratio/.test(text); }, 'OK true false');
  await run('screen: a kind of a later version', () => { const s = O.screens([{ id: 's', name: 'A', items: [{ id: 'q', type: 'laser', x: 100, y: 100, props: { secret: 1 } }] }], catalog, 's', true).items[0]; return s.unknownType + ' ' + s.props; }, 'OK true undefined');
  await run('screen: by a unique name', () => one('tổng quan').id, 'OK ms-2');
  await run('screen: an id that is not there', () => one('nope'), /ERR No monitoring screen .*"nope".*without screenId/);
  await run('screen: a name used twice', () => O.screens([{ id: 'a', name: 'A' }, { id: 'b', name: 'a' }], catalog, 'A', true), /ERR More than one screen/);

  // ---- Revision
  await run('revision: the same again, another after any change, also of a picture or the order', () => {
    const rev = change => { const s = saved(); if (change) change(s[0]); return O.screens(s, catalog, 'ms-1', true).revision; }, now = rev();
    return [rev() === now, rev(s => { s.items[0].x += 5; }) !== now, rev(s => { s.items[6].props.image = 'b'.repeat(64); }) !== now, rev(s => { s.items.reverse(); }) !== now, rev(s => { s.name = 'B'; }) !== now].join();
  }, 'OK true,true,true,true,true');
  await run('revision: opening the tab (normalizing) does not change it', () => { const s = M.normalizeScreens(saved()); return O.screens(s, catalog, 'ms-1', true).revision === one('ms-1').revision; }, 'OK true');

  // ---- As the page answers the tools
  await run('permissions: symbols need none, screens need variables and diagrams', () => JSON.stringify([R.TOOLS.get_monitor_symbols.scopes, R.TOOLS.get_monitor_screens.scopes]), 'OK [[],["variable","diagram"]]');
  await run('tool: the library is waited for, then the catalog is read; the project is not changed', async () => {
    const order = [];
    vm.runInContext('var project;', sandbox);
    sandbox.project = { name: 'P' };
    sandbox.flowStatusFreshLibrary = async () => { order.push('library'); return true; };
    sandbox.monProjectCatalog = () => { order.push('catalog'); return catalog; };
    const none = await sandbox.call('get_monitor_screens', {}), keys = Object.keys(sandbox.project).join();
    sandbox.project = { monitorScreens: saved() };
    const before = JSON.stringify(sandbox.project), got = await sandbox.call('get_monitor_screens', { screenId: ' ms-2 ' });
    return [order.slice(0, 2).join('>'), none.result.screens.length, keys, got.result.name, JSON.stringify(sandbox.project) === before].join(' ');
  }, 'OK library>catalog 0 name Tổng quan true');
  await run('tool: symbols without a project read', async () => (await sandbox.call('get_monitor_symbols', {})).result.symbols.length > 15, 'OK true');
})();
