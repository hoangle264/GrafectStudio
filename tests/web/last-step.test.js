// "Last step" tick (one per flow): elements.js marks / unmarks / moves it, clipboard keeps one, the structural review and
// the proposals know it, the exports and the canvas draw the line back to the initial step. Stub editor globals, real code.
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const load = rel => fs.readFileSync(path.join(repo, 'src/web/js', rel), 'utf8');

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const files = ['core/graph-utils.js', 'editor/elements.js', 'editor/clipboard.js', 'ai/flow-review.js', 'editor/export.js', 'editor/export-drawio.js'];

/** A straight flow S1 > T1 > S2 > T2 > S3; `tail` = the transition T3 after S3: undefined none, else its condition. */
function editor(tail, back) {
  const sb = { console, toasts: [], locked: false };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(`
    var SW = 160, SH = 48, TW = 70, TH = 8, PH = 8, GRID = 20, ACT_W = 160;
    var PAR_PORT_INSET = 50, PAR_PORT_MIN_INSET = 8, PAR_PORT_MIN_USABLE = 16;
    var ACT_QUALIFIERS = ['N','S','R','P','P0','L','D','SD','DS','SL'], ACT_QUAL_COLORS = {};
    var nextId = 100, nextStepNum = 4, activeDiagramId = 'd1', selIds = new Set(), changes = 0;
    var state = { steps: [], transitions: [], parallels: [], connections: [] };
    function snap(v) { return Math.round(v / GRID) * GRID; }
    function toast(msg) { toasts.push(msg); }
    function esc(t) { return String(t); }
    function render() {}
    function afterChange() { changes++; }
    function flowEditBlocked() { return locked; }
    function isNumericFlow() { return false; }
    function getStepValue(s) { return s.number * 10; }
  ` + files.map(load).join('\n;\n').replace(/^"use strict";/gm, '') + '\nupdateProps = function () {};', sb);
  const st = sb.state;
  [1, 2, 3].forEach(n => st.steps.push({ id: 'S' + n, number: n, x: 100, y: (n - 1) * 140, label: '', actions: [], initial: n === 1, kind: 'normal', macroFlowId: null }));
  [1, 2].forEach(n => st.transitions.push({ id: 'T' + n, x: 145, y: n * 140 - 60, condition: 'X' + n, label: '' }));
  const link = (from, to) => st.connections.push({ id: 'C' + st.connections.length, from, fromPort: 'bottom', to, toPort: 'top' });
  link('S1', 'T1'); link('T1', 'S2'); link('S2', 'T2'); link('T2', 'S3');
  if (tail !== undefined) { st.transitions.push({ id: 'T3', x: 145, y: 360, condition: tail, label: '' }); link('S3', 'T3'); if (back) link('T3', back); }
  return sb;
}
const marks = sb => sb.state.steps.filter(s => s.last).map(s => s.id).join(',') || '-';
const trans = sb => sb.state.transitions.map(t => t.id + '(' + t.condition + ')').join(' ');
const out = (sb, id) => sb.state.connections.filter(c => c.from === id).map(c => c.to).join(',') || '-';
const review = sb => sb.GrafcetStudioFlowReview.reviewDiagram(sb.state).map(f => f.severity + ':' + f.code).join(' ') || 'none';

// ---- tick / untick ------------------------------------------------------------------------------------------
run('tick: marked, a blank transition is added below in the same undo step', () => {
  const sb = editor(); sb.setLastStep('S3', true);
  const t = sb.state.transitions[2];
  return [marks(sb), trans(sb), out(sb, 'S3') === t.id, out(sb, t.id), t.x, t.y, sb.changes].join(' | ');
}, 'OK S3 | T1(X1) T2(X2) T100() | true | - | 145 | 360 | 1');
run('tick a step that already has a transition: nothing is added', () => { const sb = editor('ServerOK'); sb.setLastStep('S3', true); return marks(sb) + ' ' + trans(sb); }, 'OK S3 T1(X1) T2(X2) T3(ServerOK)');
run('untick: the blank transition goes with it, the diagram is as before', () => {
  const sb = editor(), before = JSON.stringify(sb.state); sb.setLastStep('S3', true); sb.setLastStep('S3', false);
  return JSON.stringify(sb.state) === before;
}, 'OK true');
run('untick: a condition the user typed stays', () => { const sb = editor('ServerOK'); sb.setLastStep('S3', true); sb.setLastStep('S3', false); return marks(sb) + ' ' + trans(sb); }, 'OK - T1(X1) T2(X2) T3(ServerOK)');
run('untick: a blank transition that leads somewhere stays', () => { const sb = editor('', 'S1'); sb.setLastStep('S3', true); sb.setLastStep('S3', false); return trans(sb) + ' ' + out(sb, 'T3'); }, 'OK T1(X1) T2(X2) T3() S1');
run('one per flow: ticking another step moves the mark and says so', () => {
  const sb = editor(); sb.setLastStep('S3', true); sb.setLastStep('S2', true);
  return marks(sb) + ' | ' + trans(sb) + ' | ' + sb.toasts.join(';');
}, 'OK S2 | T1(X1) T2(X2) | Last step is now step 2 (was 3)');
run('locked while connected to the PLC', () => { const sb = editor(); sb.locked = true; sb.setLastStep('S3', true); return marks(sb) + ' ' + sb.changes; }, 'OK - 0');

// ---- steps added after the last one -------------------------------------------------------------------------
['insertStepAfter', 'quickAppend'].forEach(fn => ['S3', 'T3'].forEach(from =>
  run(fn + ' after the last step (from ' + from + '): the new step is the last one, the old condition stays', () => {
    const sb = editor('ServerOK'); sb.setLastStep('S3', true);
    const id = sb[fn](from), own = out(sb, id);
    return [marks(sb) === id, out(sb, 'T3') === id, sb.state.transitions.find(t => t.id === own).condition === '', out(sb, own), sb.state.steps.length].join(' ');
  }, 'OK true true true - 4')));
run('insert after the last step joined back to step 1: the mark moves, the jump back is kept', () => {
  const sb = editor('ServerOK', 'S1'); sb.setLastStep('S3', true);
  const id = sb.insertStepAfter('S3'), own = out(sb, id);
  return [marks(sb) === id, out(sb, 'T3') === id, out(sb, own), sb.state.transitions.length].join(' ');
}, 'OK true true S1 4');
run('insert before the last step: the mark stays', () => { const sb = editor(); sb.setLastStep('S3', true); sb.insertStepAfter('S1'); return marks(sb); }, 'OK S3');
run('quick add several times in a row after the last step', () => {
  const sb = editor(); sb.setLastStep('S3', true); sb.selIds.add('S3'); sb.quickAppend(); sb.quickAppend();
  return [sb.state.steps.length, sb.state.transitions.length, sb.state.steps.filter(s => s.last).length, sb.state.steps[4].last, review(sb)].join(' ');
}, 'OK 5 5 1 true none');

// ---- copy / paste -------------------------------------------------------------------------------------------
const all = sb => { [...sb.state.steps, ...sb.state.transitions].forEach(e => sb.selIds.add(e.id)); };
run('paste into the same flow: no second last step', () => { const sb = editor('ServerOK'); sb.setLastStep('S3', true); all(sb); sb.clipboardCopy(); sb.clipboardPaste(); return sb.state.steps.length + ' ' + marks(sb); }, 'OK 6 S3');
run('paste a whole flow into an empty one: the mark comes along', () => {
  const sb = editor('ServerOK'); sb.setLastStep('S3', true); all(sb); sb.clipboardCopy();
  vm.runInContext("activeDiagramId = 'd2'; state = { steps: [], transitions: [], parallels: [], connections: [], vars: [] };", sb);
  sb.clipboardPaste();
  return sb.state.steps.map(s => s.number + (s.last ? '!' : '')).join(' ');
}, /^OK \d+ \d+ \d+!$/);

// ---- structural review --------------------------------------------------------------------------------------
const drop = (sb, id) => { sb.state.connections = sb.state.connections.filter(c => c.from !== id); return sb; };
run('review: unmarked, one step at the end', () => review(editor()), 'OK none');
run('review: unmarked, one step at the end with a transition that leads nowhere', () => review(editor('ServerOK')), 'OK none');
run('review: unmarked, joined back to step 1', () => review(editor('ServerOK', 'S1')), 'OK none');
run('review: marked, its transition leads nowhere', () => { const sb = editor(); sb.setLastStep('S3', true); return review(sb); }, 'OK none');
run('review: marked, a missing link in the middle is an error', () => {
  const sb = editor(); sb.setLastStep('S3', true); drop(sb, 'S2'); sb.state.connections = sb.state.connections.filter(c => c.from !== 'T2'); sb.state.transitions = sb.state.transitions.filter(t => t.id !== 'T2');
  return review(sb) + ' | ' + sb.GrafcetStudioFlowReview.reviewDiagram(sb.state)[0].message;
}, 'OK error:missing-transition warning:unreachable | Step 2 has no outgoing transition and is not the last step.');
run('review: marked, a transition of another step leads nowhere', () => { const sb = editor(); sb.setLastStep('S3', true); return review(drop(sb, 'T2')); }, 'OK error:transition-no-output warning:unreachable');
run('review: unmarked with several ends keeps the warning', () => {
  const sb = editor(); sb.state.connections = sb.state.connections.filter(c => c.from !== 'S2' && c.from !== 'T2'); sb.state.transitions = sb.state.transitions.filter(t => t.id !== 'T2');
  return review(sb);
}, 'OK warning:multiple-ends warning:unreachable');
run('review: two marks (edited by hand) are an error', () => { const sb = editor(); sb.state.steps[1].last = sb.state.steps[2].last = true; return review(sb); }, 'OK error:multiple-last-steps');

// ---- the drawn line back ------------------------------------------------------------------------------------
const line = sb => sb.lastStepReturns(sb.state).map(r => r.from + '>' + r.to + ' ' + r.points.map(p => p.x + ',' + p.y).join(' ')).join(';') || '-';
run('line back: from below the transition, round the left, down into the initial step', () => { const sb = editor('ServerOK'); sb.setLastStep('S3', true); return line(sb); },
  'OK T3>S1 180,378 180,398 70,398 70,-20 180,-20 180,0');
run('line back: it passes left of a step that stands further left', () => { const sb = editor('ServerOK'); sb.setLastStep('S3', true); sb.state.steps[1].x = 20; return line(sb).split(' ')[3]; }, 'OK -10,398');
run('line back: none without the mark, none when the user joined it', () => { const sb = editor('ServerOK', 'S1'); sb.setLastStep('S3', true); return line(editor('ServerOK')) + ' ' + line(sb); }, 'OK - -');
run('the line is never a connection', () => { const sb = editor(); sb.setLastStep('S3', true); line(sb); return sb.state.connections.some(c => c.to === 'S1'); }, 'OK false');
run('HTML export: dashed line and bar; a MacroStep flow has the bar only', () => {
  const sb = editor('ServerOK'); sb.setLastStep('S3', true);
  const count = svg => (svg.match(/stroke-dasharray="5 4"/g) || []).length + '/' + (svg.match(/stroke-width="2.5"/g) || []).length;
  return count(sb.buildExportSVGContent(sb.state)) + ' ' + count(sb.buildExportSVGContent(sb.state, false)) + ' ' + count(editor('x').buildExportSVGContent(editor('x').state));
}, 'OK 1/1 0/1 0/0');
run('draw.io export: the same, and ids stay unique', () => {
  const sb = editor('ServerOK'); sb.setLastStep('S3', true);
  const count = opts => { const xml = sb.buildDrawioXml(sb.state, 'd', opts), ids = [...xml.matchAll(/<mxCell id="([^"]*)"/g)].map(m => m[1]);
    return [(xml.match(/dashed=1/g) || []).length, (xml.match(/shape=line/g) || []).length, new Set(ids).size === ids.length].join('/'); };
  return count({}) + ' ' + count({ macroStep: true });
}, 'OK 1/1/true 0/1/true');
