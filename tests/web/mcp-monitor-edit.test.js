// edit-monitor-screen proposals (docs/DESIGN_MCP.md, 8.3 and 8.4): the operations, what is refused and warned about,
// then submit_proposal, Apply, Undo and get_proposal_status with the page's own code and no DOM.
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(repo, 'src/web/js', file), 'utf8');
const load = (sandbox, files, exported) => { sandbox.window = sandbox; vm.createContext(sandbox); vm.runInContext(files.map(read).join('\n') + '\n' + exported, sandbox); return sandbox; };

const run = async (name, fn, expect) => {
  let got;
  try { got = 'OK ' + await fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const LOGIC = ['core/utils.js', 'core/interop.js', 'ai/contracts.js', 'ai/sanitizer.js', 'ai/parser.js', 'ai/apply.js', 'ai/bridge.js', 'ai/mcp-read.js', 'editor/monitor-screen.js', 'ai/monitor-screen-ops.js'];
const { M, O, C } = load({ console, setTimeout, clearTimeout }, LOGIC, 'this.M = GrafcetStudioMonitorScreen; this.O = GrafcetStudioAIMonitorScreen; this.C = GrafcetStudioAIContracts;');

const entries = [
  { label: 'CY01', format: 'Cylinder', comment: 'Đẩy phôi', signals: [{ name: 'LSH' }, { name: 'LSL' }] },
  { label: 'CY02', format: 'Cylinder', comment: 'Nâng hạ', signals: [{ name: 'LSH' }, { name: 'LSL' }] },
  { label: 'SV01', format: 'Servo', signals: [{ name: 'PointNo', dataType: 'INT' }, { name: 'INP' }] },
  { label: 'RB01', format: 'Robot', signals: [{ name: 'Busy' }, { name: 'ProgNo', dataType: 'INT' }] },
  { label: 'X01', format: 'Mystery', signals: [{ name: 'Foo' }] },
  { label: 'Part_Ready', format: 'BOOL', signals: [] }, { label: 'Level', format: 'REAL', signals: [] }];
const catalog = M.catalog(entries);
const saved = () => [{ id: 'ms-1', name: 'Trạm 1', items: [
  { id: 'axis', type: 'servo', x: 600, y: 120, variable: 'SV01', props: { width: 420, labelX: 60, labelY: 26 } },
  { id: 'lift', type: 'cylinder', x: 406, y: 185, angle: 90, variable: 'CY02', parentId: 'axis', props: { stroke: 60, labelX: 30, labelY: -30 } },
  { id: 'pump', type: 'pump', x: 200, y: 450 }, { id: 'tank', type: 'tank', x: 500, y: 520 },
  { id: 'pipe', type: 'pipe', props: { from: { itemId: 'pump', port: 1 }, to: { itemId: 'tank', port: 0 } } },
  { id: 'pic', type: 'picture', x: 1000, y: 400, props: { image: 'a'.repeat(64), width: 200 } },
  { id: 'lamp', type: 'lamp', x: 900, y: 600, variable: 'Part_Ready', props: { label: 'Đủ phôi' } }] }];
const go = (operations, raw = saved(), more = {}) => O.applyOperations(raw, { screenId: 'ms-1', operations }, Object.assign({ catalog, diagramIds: ['d1'], seed: 'new' }, more));
const fresh = (operations, name = 'Mới') => O.applyOperations(saved(), { newScreen: { name }, operations }, { catalog, diagramIds: ['d1'], seed: 'new' });
const errs = out => (out.errors.length ? out.errors.join(' | ') : 'none');
const item = (out, id) => out.screen.items.find(i => i.id === id || i.id === out.created[id]);
const at = (out, id) => { const i = item(out, id); return i ? [i.x, i.y, i.angle].join('/') : 'gone'; };
const add = (type, extra) => Object.assign({ op: 'add', ref: 'a', type, x: 200, y: 250 }, extra);

/** The example of the design document, read from there: what is shown to the user must stay true. */
const example = () => {
  const doc = fs.readFileSync(path.join(repo, 'docs/DESIGN_MCP.md'), 'utf8').replace(/\r\n/g, '\n');
  return JSON.parse(doc.slice(doc.indexOf('### 8.5')).match(/```json\n([\s\S]*?)\n```/)[1]);
};

async function operations() {
  await run('example of the design: no error, no warning, stays as it is when the tab opens', () => {
    const out = O.applyOperations([], example().data, { catalog, diagramIds: [], seed: 'new' });
    return [errs(out), out.warnings.length, out.overlaps.length, out.screen.items.length, JSON.stringify(M.normalizeScreens(out.screens)) === JSON.stringify(out.screens)].join();
  }, 'OK none,0,0,6,true');

  // ---- add
  await run('add: defaults, the variable as the project writes it, the project untouched', () => {
    const raw = saved(), before = JSON.stringify(raw), out = go([add('cylinder', { variable: ' cy01 ', props: { stroke: 100 } })], raw), i = item(out, 'a');
    return [errs(out), i.variable, i.props.stroke, i.props.showLabel, i.angle, out.added.length, JSON.stringify(raw) === before].join();
  }, 'OK none,CY01,100,true,0,1,true');
  await run('add: carried by a ref of the same proposal', () => {
    const out = fresh([add('servo', { ref: 'x', x: 600, variable: 'SV01' }), add('gripper', { ref: 'g', x: 541, y: 300, carrier: 'x' })]);
    return errs(out) + ' ' + (item(out, 'g').parentId === out.created.x);
  }, 'OK none true');
  await run('add: a step with its flow', () => errs(go([add('step', { x: 700, y: 300, props: { flowId: 'd1' } })])), 'OK none');
  await run('add: a signal of a device as a value', () => item(go([add('lamp', { variable: 'cy01.lsh' })]), 'a').variable, 'OK CY01.LSH');
  await run('group: made with what stands in it, then the group is moved', () => {
    const out = fresh([add('group', { ref: 'z', x: 300, y: 300, props: { label: 'Kẹp', folded: true } }), add('cylinder', { ref: 'c', x: 300, y: 300, carrier: 'z', props: { hideInView: true } }), { op: 'update', id: 'z', x: 400 }]);
    return [errs(out), at(out, 'c'), item(out, 'c').parentId === out.created.z, item(out, 'c').props.hideInView, out.warnings.length].join();
  }, 'OK none,400/300/0,true,true,0');
  await run('group: things on each other in it are told', () => fresh([add('group', { ref: 'z' }), add('lamp', { ref: 'a', carrier: 'z' }), add('lamp', { ref: 'b', x: 260, carrier: 'z' })]).warnings.join(' '), 'OK The symbol of "a" overlaps the symbol of "b" by 40.');
  await run('group: nothing carries it, and it does not turn', () => { const out = fresh([add('servo', { ref: 's' }), add('group', { ref: 'z', carrier: 's' }), add('group', { ref: 'y', angle: 90 })]); return out.errors.length + ' ' + /stands on its own/.test(out.errors[0]) + ' ' + /does not turn/.test(out.errors[1]); }, 'OK 2 true true');
  await run('ids are the same each time', () => JSON.stringify(go([add('text')]).screen) === JSON.stringify(go([add('text')]).screen), 'OK true');

  // ---- update
  await run('update: a move takes along what is carried', () => { const out = go([{ op: 'update', id: 'axis', x: 650, y: 140 }]); return [errs(out), at(out, 'axis'), at(out, 'lift'), out.changed.join('+')].join(); }, 'OK none,650/140/0,456/205/90,axis+lift');
  await run('update: a longer axis takes its slide along', () => { const out = go([{ op: 'update', id: 'axis', props: { width: 480 } }]), m = M.mountOf(item(out, 'axis')); return errs(out) + ' ' + at(out, 'lift') + ' ' + (item(out, 'lift').x === m.x); }, 'OK none 376/185/90 true');
  await run('update: turning takes along; the child after its carrier is put where it is asked for', () => at(go([{ op: 'update', id: 'axis', y: 300, angle: 90, props: { width: 200 } }, { op: 'update', id: 'lift', x: 640, y: 216, angle: 0 }]), 'lift'), 'OK 640/216/0');
  await run('update: "" takes the variable and the carrier away', () => { const i = item(go([{ op: 'update', id: 'lift', variable: '', carrier: '' }]), 'lift'); return [i.variable, i.parentId, i.x].join(); }, 'OK ,,406');
  await run('update: carrier by id', () => item(go([{ op: 'update', id: 'lamp', carrier: 'tank' }]), 'lamp').parentId, 'OK tank');
  await run('update: only what is given changes', () => { const a = saved()[0].items[6], i = item(go([{ op: 'update', id: 'lamp', props: { meaning: 'warn' } }]), 'lamp'); return [i.props.label, i.props.meaning, i.variable, i.x === a.x].join(); }, 'OK Đủ phôi,warn,Part_Ready,true');
  await run('update: a picture can be moved and resized', () => { const out = go([{ op: 'update', id: 'pic', x: 950, props: { width: 300, look: 'orig' } }]); return [errs(out), item(out, 'pic').props.width, item(out, 'pic').props.image.length].join(); }, 'OK none,300,64');

  // ---- remove, connect, order
  await run('remove: its pipes go, what it carries stays', () => { const out = go([{ op: 'remove', id: 'axis' }, { op: 'remove', id: 'pump' }]); return [errs(out), out.removed.map(i => i.id).join('+'), out.alsoRemoved.join('+'), item(out, 'lift').parentId, at(out, 'lift')].join(); }, 'OK none,axis+pump+pipe,pipe,,406/185/90');
  await run('remove: what it carried goes to the carrier above', () => { const raw = saved(); raw[0].items.push({ id: 'g', type: 'gripper', x: 406, y: 243, angle: 90, parentId: 'lift', props: { showLabel: false } }); return item(go([{ op: 'remove', id: 'lift' }], raw), 'g').parentId; }, 'OK axis');
  await run('connect: by port name, with a ref and an id', () => {
    const out = go([add('valve', { ref: 'v', x: 700, y: 540, props: { showLabel: false } }), { op: 'connect', from: { item: 'tank', port: 'right' }, to: { item: 'v', port: 'left' } }]), p = out.screen.items.find(i => i.type === 'pipe' && i.id !== 'pipe');
    return [errs(out), p.props.from.itemId, p.props.from.port, p.props.to.itemId === out.created.v, p.props.to.port, JSON.stringify(O.answer(out).items[1])].join();
  }, 'OK none,tank,3,true,0,{"type":"pipe","from":{"item":"tank","port":"right"},"to":{"item":"v","port":"left"}}');
  await run('order: back, by ref, and by id', () => {
    const out = go([add('rect', { ref: 'r', x: 200, y: 450, props: { width: 200, height: 100 } }), { op: 'order', id: 'r', to: 'back' }, { op: 'order', id: 'lamp', to: 'back' }]);
    return errs(out) + ' ' + out.screen.items.slice(0, 2).map(i => i.type).join() + ' ' + out.changed.join() + ' ' + out.warnings.length;
  }, 'OK none lamp,rect lamp 0');

  // ---- What is refused
  const refused = (name, ops, expect, raw) => run('refused: ' + name, () => { const out = go([].concat(ops), raw); return errs(out); }, expect);
  await refused('unknown op', { op: 'paint' }, /operations\[0\]: op must be one of add, update, remove, connect, order/);
  await refused('unknown field', add('text', { colour: 'red' }), /operations\[0\] \(add "a"\): unknown field "colour"/);
  await refused('unknown kind', add('motor'), /type "motor" does not exist; use one of cylinder/);
  await refused('a picture', add('picture'), /Only the user can add a picture/);
  await refused('a pipe placed', add('pipe'), /two ports.*"connect"/);
  await refused('unknown setting', add('cylinder', { props: { length: 5 } }), /props\.length is not a setting of cylinder; it has stroke/);
  await refused('a hidden setting', { op: 'update', id: 'pic', props: { image: 'x' } }, /props\.image is not a setting/);
  await refused('too large, too small', [add('cylinder', { props: { stroke: 500 } }), add('cylinder', { ref: 'b', props: { stroke: 5 } })], /\[0\].*stroke must be a number from 10 to 300.*\[1\].*from 10 to 300/);
  await refused('a number as text', add('cylinder', { props: { stroke: '50' } }), /stroke must be a number/);
  await refused('half a station', add('table', { x: 300, props: { stations: 2.5 } }), /stations must be a whole number from 2 to 24/);
  await refused('unknown choice', add('lamp', { props: { meaning: 'green' } }), /meaning must be one of "on", "warn", "err"/);
  await refused('flag as text', add('cylinder', { props: { showLabel: 'no' } }), /showLabel must be true or false/);
  await refused('place missing or not a number', add('text', { x: '5', y: undefined }), /x must be a number.*y must be a number/);
  await refused('variable that is not there', add('cylinder', { variable: 'CY99' }), /the project has no variable "CY99"/);
  await refused('an axis too short for its size', add('servo', { props: { width: 100, scale: 200 } }), /props.width must be at least 140 at scale 200/);
  await refused('another kind of device', add('cylinder', { variable: 'SV01' }), /"SV01" is a servo, not a cylinder/);
  await refused('a signal where a device is wanted', add('cylinder', { variable: 'CY01.LSH' }), /is a single value/);
  await refused('a device where a value is wanted', add('lamp', { variable: 'CY01' }), /is a device.*"CY01\.Signal"/);
  await refused('number for a lamp, Bool for a number', [add('lamp', { variable: 'Level' }), add('number', { ref: 'b', variable: 'Part_Ready' })], /is a number, but a lamp takes a Bool.*is a Bool, but a number shows a number/);
  await refused('variable on a kind without one', add('pipeEnd', { variable: 'Level' }), /shows no variable/);
  await refused('flow that is not there', add('step', { x: 700, y: 300, props: { flowId: 'd9' } }), /flowId: no diagram with id "d9"/);
  await refused('robot signal that is not there', add('robot', { variable: 'RB01', props: { sigBusy: 'Run' } }), /sigBusy: "RB01" has no signal "Run"/);
  await run('robot signal that is there', () => errs(go([add('robot', { variable: 'RB01', props: { sigBusy: 'Busy' } })])), 'OK none');
  await refused('id that is not there', { op: 'update', id: 'nope', x: 5 }, /\(update "nope"\): id "nope" is not on this screen/);
  await refused('id removed before', [{ op: 'remove', id: 'lamp' }, { op: 'update', id: 'lamp', x: 5 }], /\[1\].*was removed by an operation before/);
  await refused('ref twice, ref that is an id, no ref', [add('text'), add('text', { y: 300 }), add('text', { ref: 'lamp' }), add('text', { ref: '' })], /\[1\].*"a" is used twice.*\[2\].*is the id of an item.*\[3\].*ref must be a name/);
  await refused('carrier that carries nothing', { op: 'update', id: 'lift', carrier: 'lamp' }, /a lamp cannot carry anything/);
  await refused('carried in a circle', { op: 'update', id: 'axis', carrier: 'lift' }, /is carried by this item itself/);
  await refused('port that is not there', { op: 'connect', from: { item: 'pump', port: 'top' }, to: { item: 'tank', port: 'left' } }, /from\.port must be one of "left", "right"/);
  await refused('item without ports', { op: 'connect', from: { item: 'lamp', port: 'left' }, to: { item: 'tank', port: 'left' } }, /from: a lamp has no ports/);
  await refused('joined already, the other way round', { op: 'connect', from: { item: 'tank', port: 'topLeft' }, to: { item: 'pump', port: 'right' } }, /joined already/);
  await refused('both ends at one item', { op: 'connect', from: { item: 'tank', port: 'left' }, to: { item: 'tank', port: 'right' } }, /two different items/);
  await refused('unknown place in the order', { op: 'order', id: 'lamp', to: 'top' }, /to must be one of "front"/);
  await refused('a pipe updated or ordered', [{ op: 'update', id: 'pipe', x: 5 }, { op: 'order', id: 'pipe', to: 'back' }], /\[0\].*nothing to update.*\[1\].*no place in the drawing order/);
  await refused('an update with nothing', { op: 'update', id: 'lamp', props: {} }, /give at least one of/);
  await refused('a picture larger than the frame', { op: 'update', id: 'pic', props: { width: 1200 } }, /this picture can only be up to 1152 wide/);
  await refused('outside the frame', add('cylinder', { x: 1230, y: 20 }), /\(add "a"\): it lies outside the frame, \d+ past the right edge \(box x/);
  await refused('only the label outside', add('cylinder', { x: 600, y: 680 }), /its label lies outside the frame, \d+ past the bottom edge/);
  await refused('what is carried ends up outside', { op: 'update', id: 'axis', y: 640 }, /\(update "axis"\).*the item "lift" it carries: it lies outside/);
  await refused('nothing changes', { op: 'update', id: 'lamp', x: 900 }, /change nothing/);
  await refused('what names a refused ref is not told twice', [add('motor'), { op: 'update', id: 'a', x: 5 }, add('text', { ref: 'b', carrier: 'a' }), { op: 'order', id: 'b', to: 'back' }], /^OK operations\[0\][^|]*$/);
  await run('refused: more than 300 items; a screen that has more can still be changed', () => {
    const many = n => [{ id: 'ms-1', name: 'A', items: Array.from({ length: n }, (_, i) => ({ id: 'i' + i, type: 'text', x: 20 + (i % 40) * 30, y: 40 + Math.floor(i / 40) * 40, props: { text: '.' } })) }];
    return [errs(go([add('text', { x: 640, y: 600 })], many(299))), errs(go([add('text', { x: 640, y: 600 })], many(300))), errs(go([{ op: 'update', id: 'i1', x: 55 }], many(305)))].join(' / ');
  }, /^OK none \/ The screen would have 301 items.* \/ none$/);
  await run('refused: name of a new screen that is taken', () => errs(fresh([add('text')], 'trạm 1')), /There is a screen named "trạm 1" already/);
  await run('refused: screen that is not there', () => errs(O.applyOperations([], { screenId: 'ms-9', operations: [add('text')] }, { catalog, diagramIds: [], seed: 'n' })), /No monitoring screen/);
  await run('a variable that is gone does not stop changes elsewhere', () => { const raw = saved(); raw[0].items[6].variable = 'Gone'; return errs(go([{ op: 'update', id: 'pump', x: 250 }, { op: 'update', id: 'lamp', x: 850 }], raw)); }, 'OK none');

  // ---- Shape
  const shape = data => { const r = C.validateAiProposal({ schemaVersion: C.schemaVersion, id: 'p', intent: 'edit-monitor-screen', status: 'draft', data }); return r.ok ? 'ok' : r.errors.join(' | '); };
  await run('shape: revision is needed, one of screenId and newScreen, operations', () => [shape({ screenId: 'a', operations: [{}] }), shape({ operations: [{}] }), shape({ screenId: 'a', revision: 'r', newScreen: { name: 'B' }, operations: [{}] }), shape({ newScreen: { name: ' ' }, operations: [] }), shape({ newScreen: { name: 'B' }, operations: [{}] })].join(' / '),
    /revision is missing.* \/ .*needs screenId.* \/ .*not both.* \/ .*must be \{ name \}.*non-empty array.* \/ ok$/);
  await run('revision: only the one of now', () => [O.revisionProblem(saved(), { screenId: 'ms-1', revision: O.revisionOf(M.normalizeScreens(saved())[0]) }), O.revisionProblem(saved(), { screenId: 'ms-1', revision: 'x' })].join(' / '), /^OK  \/ The screen is not at revision "x"/);

  // ---- Warnings
  const warned = (name, ops, expect) => run('warning: ' + name, () => { const out = fresh(ops); return errs(out) + ': ' + out.warnings.join(' | '); }, expect);
  await warned('symbols on each other', [add('lamp'), add('lamp', { ref: 'b', x: 260 })], /^OK none: The symbol of "a" overlaps the symbol of "b" by 40\.$/);
  await warned('label on a symbol', [add('cylinder'), add('lamp', { ref: 'b', y: 330 })], /The label of "a" overlaps the symbol of "b"/);
  await warned('a turned cylinder under its own label', [add('cylinder', { angle: 90 })], /The label of "a" lies on its own symbol/);
  await warned('turned items are measured as they lie', [add('servo', { x: 300, y: 300, angle: 45, props: { width: 400, showLabel: false } }), add('lamp', { ref: 'b', x: 380, y: 210 })], 'OK none: ');
  await warned('blocks behind, touching by less than 5', [add('rect', { props: { width: 300, height: 200 } }), add('lamp', { ref: 'b' }), add('lamp', { ref: 'c', x: 297 })], 'OK none: ');
  await warned('things of one cluster may touch, their labels not', [add('servo', { ref: 'x', x: 400 }), add('gripper', { ref: 'g', x: 341, carrier: 'x', props: { labelX: -20, labelY: 5 } })], /^OK none: (?!.*symbol of "x" overlaps the symbol).*label of "x" overlaps the label of "g"/);
  await warned('a block drawn on top of a device', [add('lamp'), add('rect', { ref: 'r', props: { width: 200, height: 100 } })], /"r" is drawn on top of "a" and hides it/);
  await warned('a part carried by the gripper hides nothing', [add('gripper', { props: { showLabel: false } }), add('rect', { ref: 'r', x: 228, carrier: 'a', props: { width: 20, height: 20 } })], 'OK none: ');
  await warned('an empty frame hides nothing', [add('lamp'), add('rect', { ref: 'r', props: { width: 200, height: 100, shade: '0' } })], 'OK none: ');
  await warned('a device twice', [add('cylinder', { variable: 'CY01' }), add('cylinder', { ref: 'b', x: 600, variable: 'cy01' })], /same device is on this screen 2 times: "a", "b"/);
  await warned('a device without a known symbol', [add('cylinder', { variable: 'X01' })], /does not know what kind of device "a" shows/);
  await run('warning: the AI gets no name of items it did not touch, the user does', () => { const out = go([add('lamp', { x: 930, y: 600 })]); return out.warnings.join() + ' / ' + out.notes.join(); }, 'OK The symbol of "lamp" (lamp) overlaps the symbol of "a" by 58. / The symbol of Đèn Đủ phôi overlaps the symbol of Đèn Đèn by 58.'.replace('Đèn Đủ phôi', 'Đèn Part_Ready'));
  await run('warning: what was there before is not told', () => { const raw = saved(); raw[0].items.push({ id: 'l2', type: 'lamp', x: 910, y: 600 }); return go([{ op: 'update', id: 'pump', x: 250 }], raw).warnings.length; }, 'OK 0');
  await run('answer: boxes and mount of what was touched, by ref or id', () => JSON.stringify(O.answer(go([add('text', { props: { text: 'AB' } }), { op: 'update', id: 'lift', x: 410 }]))),
    'OK {"items":[{"id":"lift","type":"cylinder","box":{"x":382,"y":140,"w":200,"h":168},"mount":{"x":410,"y":243}},{"ref":"a","type":"text","box":{"x":196,"y":235,"w":28,"h":22.5}}],"overlaps":[]}');
}

// ---- The page: submit, Apply, Undo -----------------------------------------------------------------------

const PAGE = ['core/utils.js', 'core/interop.js', 'ai/contracts.js', 'ai/sanitizer.js', 'ai/parser.js', 'ai/apply.js', 'ai/bridge.js', 'ai/mcp-read.js', 'editor/ai-chat-ui.js', 'editor/mcp-tools.js', 'editor/mcp-proposals.js',
  'editor/plc-monitor.js', 'editor/flow-status.js', 'editor/monitor-screen.js', 'ai/monitor-screen-ops.js', 'editor/monitor-picture.js', 'editor/monitor-live.js', 'editor/monitor-symbols.js', 'editor/monitor-screen-ui.js', 'editor/monitor-designer-ui.js', 'editor/mcp-monitor.js'];

/** The page with the real proposal and monitor code; the panel is a plain object, everything around it is a stub that is counted. */
function page(monitorScreens) {
  const calls = { save: 0, watch: 0, open: 0 }, body = { innerHTML: '', scrollTop: 0, scrollHeight: 0 };
  const p = {
    // No store for pictures here: each would be reported as unreadable.
    console: { ...console, warn() {} }, setTimeout, clearTimeout, URL, calls, body, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { getElementById: id => (id === 'ai-chat-body' ? body : null), querySelector: () => null, querySelectorAll: () => [], addEventListener() {} },
    addEventListener() {}, MONITOR_TAB_ID: '__monitor__', activeDiagramId: '', openTabs: [], pm: { active: true, watched: new Set() }, fs: { library: null },
    project: { id: 'p1', name: 'P', units: [], diagrams: [{ id: 'd1', name: 'F' }], monitorScreens },
    saveProject: () => { calls.save++; }, pmScheduleWatch: () => { calls.watch++; }, flushState() {}, renderTree() {}, historyUpdateUi() {}, revealPropsForSelection() {}, monitorLiveRendered() {}, monitorLivePicked() {}, mlAlarmsClicked() {}, flowStatusLoadLibrary() {},
    flowStatusFreshLibrary: async () => true, pmStepsOf: () => [], isVirtualTab: () => true,
    GrafcetStudioConstants: { numbers: () => new Map() }, GrafcetStudioDeviceLibrary: { monitorRoles: () => null },
    gvtGetEntries: () => entries.map(e => ({ label: e.label, format: e.format, data: e, source: 'user' })), gvtGetUnitSigList: () => [],
    varsGetApi: () => ({ gvtGetSigList: (_, data) => data.signals }), varsGetContext: () => ({})
  };
  p.openMonitorTab = () => { calls.open++; p.activeDiagramId = p.MONITOR_TAB_ID; p.renderMonitorTab(); };
  load(p, PAGE, 'this.mon = mon; this.M = GrafcetStudioMonitorScreen; this.O = GrafcetStudioAIMonitorScreen; this.CHAT = AI_CHAT_STATE; toggleAiChatPanel = function () {}; toast = function () {};');
  p.submit = data => p.mcpSubmitProposal({ proposal: { intent: 'edit-monitor-screen', summary: 'S', data } });
  p.revision = () => p.O.revisionOf(p.M.normalizeScreens(p.project.monitorScreens)[0]);
  p.edit = operations => p.submit({ screenId: 'ms-1', revision: p.revision(), operations });
  p.status = id => p.mcpProposalStatus({ proposalId: id });
  p.card = id => p.CHAT.proposals[id];
  p.screens = () => p.project.monitorScreens.map(s => s.name + ':' + s.items.length).join('+');
  p.lampX = () => p.project.monitorScreens[0].items.find(i => i.id === 'lamp').x;
  return p;
}
const moveLamp = [{ op: 'update', id: 'lamp', x: 850 }];

async function pages() {
  await run('submit: accepted with boxes, nothing changed yet', async () => { const p = page(saved()), before = JSON.stringify(p.project), r = await p.edit(moveLamp); return [r.accepted, r.status, r.items[0].id, r.items[0].box.x, JSON.stringify(p.project) === before, p.calls.save].join(); }, 'OK true,pending,lamp,800,true,0');
  await run('submit: refused with every error, no card', async () => { const p = page(saved()), r = await p.edit([add('motor'), { op: 'remove', id: 'x' }]); return [r.accepted, r.errors.length, p.CHAT.messages.length].join(); }, 'OK false,2,0');
  await run('submit: an old revision is refused', async () => { const p = page(saved()), revision = p.revision(); p.project.monitorScreens[0].items[6].x = 910; return (await p.submit({ screenId: 'ms-1', revision, operations: moveLamp })).errors.join(); }, /not at revision/);
  await run('preview: the screen as SVG, new solid and changed dashed, what goes by name', async () => {
    const p = page(saved()); await p.edit([...moveLamp, add('cylinder', { variable: 'CY01' }), { op: 'remove', id: 'pump' }]);
    const h = p.body.innerHTML;
    return [/<svg class="ms-still"/.test(h), (h.match(/class="ms-mark"/g) || []).length, (h.match(/ms-mark-changed"/g) || []).length, h.includes('CY01') && h.includes('ĐẨY PHÔI'), /Removed:.*Bơm.*Ống nối Bơm → Bồn/.test(h), h.includes('"operations"'), /Edit<\/button>/.test(h) && /disabled>Edit/.test(h)].join();
  }, 'OK true,1,1,true,true,false,true');
  await run('preview: text from the AI is escaped', async () => { const p = page(saved()); await p.edit([add('text', { props: { text: '<img src=x onerror=alert(1)>' } })]); return p.body.innerHTML.includes('<img'); }, 'OK false');
  await run('apply: writes, opens the tab on that screen, reads the new tags, tells ids and revision', async () => {
    const p = page(saved().concat({ id: 'ms-2', name: 'B', items: [] })), r = await p.submit({ newScreen: { name: 'Mới' }, operations: [add('cylinder', { variable: 'CY01' })] });
    p.aiChatApplyProposal(r.proposalId);
    const s = p.status(r.proposalId), screen = p.project.monitorScreens[2];
    return [p.screens(), p.mon.screenId === screen.id, s.screenId === screen.id, s.created.a === screen.items[0].id, s.revision === p.O.revisionOf(screen), s.status, p.calls.open, p.calls.watch > 0, p.calls.save, screen.items[0].variable, /MR|address/i.test(JSON.stringify(screen))].join();
  }, 'OK Trạm 1:7+B:0+Mới:1,true,true,true,true,applied,1,true,1,CY01,false');
  await run('apply: the AI can go on with the revision it was told', async () => { const p = page(saved()), r = await p.edit(moveLamp); p.aiChatApplyProposal(r.proposalId); return (await p.submit({ screenId: 'ms-1', revision: p.status(r.proposalId).revision, operations: [{ op: 'update', id: 'lamp', x: 800 }] })).accepted; }, 'OK true');
  await run('apply: project without screens gets no empty one beside it', async () => { const p = page(undefined), r = await p.submit({ newScreen: { name: 'Mới' }, operations: [add('text')] }); p.aiChatApplyProposal(r.proposalId); p.openMonitorTab(); return p.screens(); }, 'OK Mới:1');
  await run('apply: opening the tab again changes nothing', async () => { const p = page(saved()), r = await p.submit(example().data); p.aiChatApplyProposal(r.proposalId); const now = JSON.stringify(p.project); p.activeDiagramId = ''; p.mon.project = null; p.openMonitorTab(); return JSON.stringify(p.project) === now; }, 'OK true');
  await run('apply: twice does nothing more', async () => { const p = page(saved()), r = await p.edit([add('text')]); p.aiChatApplyProposal(r.proposalId); p.aiChatApplyProposal(r.proposalId); return p.screens() + ' ' + p.calls.save; }, 'OK Trạm 1:8 1');
  await run('undo: after the tab was opened, and with a variable changed elsewhere', async () => {
    const p = page(saved()), before = JSON.stringify(p.M.normalizeScreens(saved())), r = await p.edit([...moveLamp, add('text')]);
    p.aiChatApplyProposal(r.proposalId); p.openMonitorTab(); p.project.name = 'renamed';
    p.aiChatUndoProposal(r.proposalId);
    return [JSON.stringify(p.project.monitorScreens) === before, p.project.name, p.status(r.proposalId).status, p.card(r.proposalId).undone].join();
  }, 'OK true,renamed,undone,true');
  await run('undo: a new screen goes away, also the only one', async () => { const p = page(undefined), r = await p.submit({ newScreen: { name: 'Mới' }, operations: [add('text')] }); p.aiChatApplyProposal(r.proposalId); p.aiChatUndoProposal(r.proposalId); return p.screens() + ' ' + p.status(r.proposalId).status; }, 'OK Màn hình 1:0 undone');
  await run('undo: refused when the screen was changed since', async () => { const p = page(saved()), r = await p.edit(moveLamp); p.aiChatApplyProposal(r.proposalId); p.monCommit(() => { p.project.monitorScreens[0].items[2].x = 210; }); p.aiChatUndoProposal(r.proposalId); return [p.lampX(), p.card(r.proposalId).undone, p.card(r.proposalId).undoError.slice(0, 40)].join(); }, /^OK 850,false,The screen "Trạm 1" was changed/);
  await run('Ctrl+Z: one step, the steps before it stay; the AI is told "undone"', async () => {
    const p = page(saved()); p.openMonitorTab(); p.mon.design = true;
    p.monCommit(() => { p.project.monitorScreens[0].items[2].x = 210; });
    const r = await p.edit(moveLamp); p.aiChatApplyProposal(r.proposalId);
    const steps = [p.lampX()];
    p.monitorHistoryStep('undo'); steps.push(p.lampX(), p.project.monitorScreens[0].items[2].x, p.status(r.proposalId).status);
    p.monitorHistoryStep('undo'); steps.push(p.project.monitorScreens[0].items[2].x);
    p.monitorHistoryStep('redo'); p.monitorHistoryStep('redo'); steps.push(p.lampX(), p.status(r.proposalId).status);
    return steps.join();
  }, 'OK 850,900,210,undone,200,850,applied');
  await run('Undo on the card is a step of Ctrl+Z too', async () => { const p = page(saved()), r = await p.edit(moveLamp); p.aiChatApplyProposal(r.proposalId); p.mon.design = true; p.aiChatUndoProposal(r.proposalId); const a = p.lampX(); p.monitorHistoryStep('undo'); return a + ' ' + p.lampX(); }, 'OK 900 850');
  await run('design mode stays as it was', async () => { const out = []; for (const design of [true, false]) { const p = page(saved()); p.openMonitorTab(); p.mon.design = design; const r = await p.edit(moveLamp); p.aiChatApplyProposal(r.proposalId); out.push(p.mon.design); } return out.join(); }, 'OK true,false');
  await run('changed meanwhile, elsewhere on the screen: shown again first, both changes stay', async () => {
    const p = page(saved()), r = await p.edit(moveLamp); p.project.monitorScreens[0].items[2].x = 210;
    p.aiChatApplyProposal(r.proposalId); const first = [p.lampX(), p.status(r.proposalId).status, /press Apply again/.test(p.body.innerHTML)];
    p.aiChatApplyProposal(r.proposalId); return first.concat(p.lampX(), p.project.monitorScreens[0].items[2].x).join();
  }, 'OK 900,pending,true,850,210');
  await run('changed meanwhile, the same item: refused by name, the change of the user stays; works once taken back', async () => {
    const p = page(saved()), r = await p.edit(moveLamp); p.project.monitorScreens[0].items[6].x = 910;
    p.aiChatApplyProposal(r.proposalId); const s = p.status(r.proposalId), out = [p.lampX(), s.status, /Đèn Part_Ready/.test(s.errors.join())];
    p.project.monitorScreens[0].items[6].x = 900; p.aiChatApplyProposal(r.proposalId); return out.concat(p.lampX()).join();
  }, 'OK 910,pending,true,850');
  await run('changed meanwhile: an item it joins or fixes to counts too', async () => {
    const p = page(saved()), r = await p.edit([{ op: 'update', id: 'lamp', carrier: 'tank' }]); p.project.monitorScreens[0].items[3].x = 520;
    p.aiChatApplyProposal(r.proposalId); return p.status(r.proposalId).errors.join();
  }, /changed after the AI sent it: Bồn/);
  await run('the screen, a variable or the project is gone: refused', async () => {
    const out = [];
    for (const change of [p => { p.project.monitorScreens = []; }, p => { p.gvtGetEntries = () => []; }, p => { p.project.id = 'p2'; }]) {
      const p = page(saved()), r = await p.edit([add('cylinder', { variable: 'CY01' })]); change(p); p.aiChatApplyProposal(r.proposalId); out.push(p.status(r.proposalId).errors.join() + ' ' + p.calls.save);
    }
    return out.join(' / ');
  }, /no longer there.* 0 \/ .*no variable "CY01".* 0 \/ .*another project.* 0$/);
  await run('discarded: no picture is kept in the panel', async () => { const p = page(saved()), r = await p.edit(moveLamp); p.aiChatDiscardProposal(r.proposalId); return p.body.innerHTML.includes('<svg') + ' ' + p.status(r.proposalId).status; }, 'OK false discarded');
  await run('undo of another kind of proposal is not touched', () => { const p = page(saved()); p.CHAT.proposals.x = { proposal: { id: 'x', intent: 'create-diagram', status: 'applied', data: {} }, preview: { ok: true }, editing: false }; p.aiChatUndoProposal('x'); return p.CHAT.proposals.x.undone; }, 'OK undefined');
}

operations().then(pages);
