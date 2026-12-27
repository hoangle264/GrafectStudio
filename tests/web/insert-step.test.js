// Insert Step (src/web/js/editor/elements.js): a step put in the middle of a flow, what follows pushed down
// and renumbered. elements.js is hand-written JS; it runs here against stub editor globals.
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const code = fs.readFileSync(path.join(repo, 'src/web/js/editor/elements.js'), 'utf8');

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

/** A fresh editor: steps [id, number, y, stepValue?], transitions [id, y], parallels [id, y], connections "A>B". */
function editor(opts) {
  const sb = { console, toasts: [], numeric: !!opts.numeric, marks: opts.marks || null };
  vm.createContext(sb);
  vm.runInContext(`
    var SW = 160, SH = 48, TW = 70, TH = 8, PH = 8, GRID = 20;
    var nextId = 100, nextStepNum = ${opts.nextStepNum || 50}, activeDiagramId = 'd1';
    var selIds = new Set();
    var state = { steps: [], transitions: [], parallels: [], connections: [] };
    function snap(v) { return Math.round(v / GRID) * GRID; }
    function toast(msg, o) { toasts.push(msg + (o && o.kind ? ' [' + o.kind + ']' : '')); }
    function afterChange() {}
    function flowEditBlocked() { return false; }
    function isNumericFlow() { return numeric; }
    function getStepValue(s) { return Number.isInteger(s.stepValue) && s.stepValue > 0 ? s.stepValue : Math.max(1, s.number || 1) * 10; }
    function frCanvasMarks() { return marks; }
  ` + code + '\nupdateProps = function () {};', sb);
  const st = sb.state;
  (opts.steps || []).forEach(([id, number, y, stepValue]) => st.steps.push({ id, number, x: 100, y, stepValue, label: '', actions: [], initial: false, kind: 'normal', macroFlowId: null }));
  (opts.transitions || []).forEach(([id, y]) => st.transitions.push({ id, x: 145, y, condition: id + '.cond', label: '' }));
  (opts.parallels || []).forEach(([id, y]) => st.parallels.push({ id, x: 0, y, type: 'split', width: 400, ports: 2 }));
  (opts.connections || []).forEach((s, i) => { const [from, to] = s.split('>'); st.connections.push({ id: 'C' + i, from, fromPort: 'bottom', to, toPort: 'top' }); });
  return sb;
}

// Chain of ids from `from`, following the single way out of each element.
function chain(sb, from) {
  const out = [from];
  let id = from;
  for (let i = 0; i < 20; i++) {
    const next = sb.state.connections.filter(c => c.from === id);
    if (next.length !== 1) break;
    id = next[0].to;
    if (out.includes(id)) { out.push(id + '(loop)'); break; }
    out.push(id);
  }
  return out.join('>');
}
const nums = sb => sb.state.steps.map(s => s.id + '=' + s.number).join(' ');
const ys = (sb, ids) => ids.map(id => { const e = sb.state.steps.find(x => x.id === id) || sb.state.transitions.find(x => x.id === id) || sb.state.parallels.find(x => x.id === id); return id + '@' + e.y; }).join(' ');

// S1 → T1 → S2 → T2 → S3 → T3 → back to S1
const linear = o => editor(Object.assign({
  steps: [['S1', 1, 0], ['S2', 2, 140], ['S3', 3, 280]],
  transitions: [['T1', 80], ['T2', 220], ['T3', 360]],
  connections: ['S1>T1', 'T1>S2', 'S2>T2', 'T2>S3', 'S3>T3', 'T3>S1']
}, o || {}));

run('after a step: goes after its transition, S1 keeps its exit condition', () => {
  const sb = linear(); const id = sb.insertStepAfter('S1');
  return chain(sb, 'S1') + ' | ' + nums(sb) + ' | ' + id;
}, 'OK S1>T1>S100>T101>S2>T2>S3>T3>S1(loop) | S1=1 S2=3 S3=4 S100=2 | S100');

run('after a step: what follows moves down by the new pair, the jump back up does not move S1', () => {
  const sb = linear(); sb.insertStepAfter('S1');
  return ys(sb, ['S1', 'T1', 'S100', 'T101', 'S2', 'T2', 'S3', 'T3']);
}, 'OK S1@0 T1@80 S100@120 T101@200 S2@260 T2@340 S3@400 T3@480');

run('after a transition: T2 → new step → new transition → S3', () => {
  const sb = linear(); sb.insertStepAfter('T2');
  return chain(sb, 'S2') + ' | ' + nums(sb) + ' | ' + sb.toasts.join(';');
}, 'OK S2>T2>S100>T101>S3>T3>S1>T1>S2(loop) | S1=1 S2=2 S3=4 S100=3 | ✓ Inserted step 3, renumbered 1 step after it');

run('the new step is selected and the next new number stays free', () => {
  const sb = linear({ nextStepNum: 4 }); sb.insertStepAfter('S2');
  return [...sb.selIds].join(',') + ' next=' + sb.nextStepNum;
}, 'OK S100 next=5');

run('Shift+N with the selection: nothing after the element yet → quick append', () => {
  const sb = editor({ steps: [['S1', 1, 0]] }); sb.selIds.add('S1');
  sb.insertStepAfter();
  return chain(sb, 'S1') + ' | ' + nums(sb);
}, 'OK S1>T100>S101 | S1=1 S101=50');

run('no step or transition selected → warning, nothing added', () => {
  const sb = linear(); const r = sb.insertStepAfter();
  return r + ' ' + sb.state.steps.length + ' ' + sb.toasts.join(';');
}, 'OK null 3 ⚠ Select one step or transition to insert after');

run('Numeric, unset values: they follow the numbers (10 20 30 → 10 20 30 40), nothing written', () => {
  const sb = linear({ numeric: true }); sb.insertStepAfter('S1');
  return sb.state.steps.map(s => s.id + '=' + s.number + '/' + sb.getStepValue(s) + (s.stepValue ? '!' : '')).join(' ');
}, 'OK S1=1/10 S2=3/30 S3=4/40 S100=2/20');

run('Numeric, set values 100 200 300: those after move by 10, the new step takes 110', () => {
  const sb = linear({ numeric: true, steps: [['S1', 1, 0, 100], ['S2', 2, 140, 200], ['S3', 3, 280, 300]] });
  sb.insertStepAfter('S1');
  return sb.state.steps.map(s => s.id + '=' + s.number + '/' + sb.getStepValue(s)).join(' ');
}, 'OK S1=1/100 S2=3/210 S3=4/310 S100=2/110');

run('Numeric, values stay unique after the insert', () => {
  const sb = linear({ numeric: true, steps: [['S1', 1, 0, 10], ['S2', 2, 140, 15], ['S3', 3, 280, 20]] });
  sb.insertStepAfter('S1');
  const v = sb.state.steps.map(s => sb.getStepValue(s));
  return v.join(',') + ' unique=' + (new Set(v).size === v.length);
}, 'OK 10,25,30,20 unique=true');

run('step that branches (AND split): the new pair goes right under it and takes the split', () => {
  const sb = editor({
    steps: [['S1', 1, 0], ['S2', 2, 140], ['S3', 3, 140], ['S4', 4, 300]],
    transitions: [['T1', 260]],
    parallels: [['B1', 80]],
    connections: ['S1>B1', 'B1>S2', 'B1>S3', 'S2>T1', 'T1>S4']
  });
  sb.insertStepAfter('S1');
  const outOfNew = sb.state.connections.filter(c => c.from === 'S101').map(c => c.to).join(',');
  return chain(sb, 'S1') + ' | S101→' + outOfNew + ' | ' + nums(sb) + ' | ' + ys(sb, ['B1', 'S2', 'S3', 'T1', 'S4']);
}, 'OK S1>T100>S101>B1 | S101→B1 | S1=1 S2=3 S3=4 S4=5 S101=2 | B1@200 S2@260 S3@260 T1@380 S4@420');

run('Flow Relations wait points on moved steps → warning names old and new numbers', () => {
  const sb = linear({ marks: { waits: [{ step: 3 }], waitedOn: [{ step: 1 }] } });
  sb.insertStepAfter('S1');
  return sb.toasts.join(';');
}, 'OK ✓ Inserted step 2, renumbered 2 steps after it. Flow Relations use step 3 of this flow: they are now 4, update the Relations sheet [warn]');

run('transition with no step before it: numbered just under the step that follows', () => {
  const sb = editor({
    steps: [['S5', 5, 140], ['S6', 6, 280]],
    transitions: [['T1', 80], ['T2', 220]],
    connections: ['T1>S5', 'S5>T2', 'T2>S6']
  });
  sb.insertStepAfter('T1');
  return nums(sb);
}, 'OK S5=6 S6=7 S100=5');
