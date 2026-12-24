// PLC Monitor (docs/DESIGN_PLC_MONITOR.md): which tag says a step runs (from the same step-address logic codegen
// uses) and which steps run for a set of tag values.
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console, GrafcetStudioInterop: { registerBridge() {} }, GrafcetStudioStructNesting: { flattenSignals: () => [] } };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/core/utils.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/codegen/payload.js'), 'utf8') + '\nthis.P = GrafcetStudioCodegenPayload;', sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/codegen/output-diff.js'), 'utf8') + '\nthis.D = GrafcetStudioOutputDiff;', sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/editor/plc-monitor.js'), 'utf8') + '\nthis.M = GrafcetStudioPlcMonitor;', sandbox);
const P = sandbox.P.api, M = sandbox.M.api, D = sandbox.D.api;

const step = (id, number, extra) => Object.assign({ id, number, label: 'S' + number, actions: [] }, extra || {});
function project(diagrams, members) {
  return {
    id: 'p', name: 'P', units: [{ id: 'u1', name: 'Unit1' }], devices: [], diagrams,
    variables: { imported: [
      { id: 'v1', label: 'TransferShaft', format: 'Flow', dataType: 'Flow', kind: 'struct', signalAddresses: members || {} },
      { id: 'v2', label: 'Cell', format: 'Flow', dataType: 'Flow', kind: 'struct', signalAddresses: {} }
    ], user: [] },
    flowLinks: [{ code: 'TransferShaft', diagram: 'transfer shaft' }, { code: 'Cell', diagram: 'cell' }]
  };
}
const diagram = (id, name, addressMode, extra) => Object.assign({ id, name, unitId: 'u1', mode: 'Auto', diagramType: 'Macro', addressMode, baseMr: 'MR100' }, extra || {});
const plan = (proj, stepsById) => M.buildWatchPlan(proj, P, id => stepsById[id] || []);
const good = value => ({ value, good: true });
const describe = w => w.reason ? 'REASON ' + w.reason : w.steps.map(s => s.number + ':' + s.kind + ':' + s.tag + (s.kind === 'bit' ? '.' + s.bit : s.kind === 'value' ? '=' + s.value : '')).join(' ');

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const wordSteps = [step('a', 1), step('b', 17), step('c', 32)];

run('word mode: every step is a bit of the flow variable ActiveWord, read as one tag',
  () => {
    const p = plan(project([diagram('d1', 'Transfer Shaft', 'word')]), { d1: wordSteps });
    return describe(p.diagrams[0]) + ' | tags=' + p.tags.join(',');
  },
  'OK 1:bit:TransferShaft.ActiveWord.0 17:bit:TransferShaft.ActiveWord.16 32:bit:TransferShaft.ActiveWord.31 | tags=TransferShaft.ActiveWord');

run('word mode: bits of the DWord value say which steps run, bit 31 also from a negative DInt',
  () => {
    const w = plan(project([diagram('d1', 'Transfer Shaft', 'word')]), { d1: wordSteps }).diagrams[0];
    const one = M.readDiagram(w, { 'TransferShaft.ActiveWord': good(0x10001) }).active.join(',');
    const top = M.readDiagram(w, { 'TransferShaft.ActiveWord': good(-2147483648) }).active.join(',');
    const unsigned = M.readDiagram(w, { 'TransferShaft.ActiveWord': good(2147483648) }).active.join(',');
    return [one, top, unsigned].join(' | ');
  },
  'OK a,b | c | c');

run('word mode: an ActiveWord mapped on the Flow sheet is the tag read',
  () => describe(plan(project([diagram('d1', 'Transfer Shaft', 'word')], { ActiveWord: 'stSequence.indata.stepin' }), { d1: [step('a', 1), step('b', 3)] }).diagrams[0]),
  'OK 1:bit:stSequence.indata.stepin.0 3:bit:stSequence.indata.stepin.2');

run('word mode on a raw DM word: steps 17-32 are bits of the next word, as the generated code writes them',
  () => describe(plan(project([diagram('d1', 'Transfer Shaft', 'word')], { ActiveWord: 'DM100' }), { d1: wordSteps }).diagrams[0]),
  'OK 1:bit:DM100.0 17:bit:DM101.0 32:bit:DM101.15');

run('a step with a manual address is read from that address',
  () => describe(plan(project([diagram('d1', 'Transfer Shaft', 'word')]), { d1: [step('a', 1, { addressManual: true, execAddress: 'Cell.Run', doneAddress: 'Cell.Done' })] }).diagrams[0]),
  'OK 1:bool:Cell.Run');

run('numeric mode: StepNo equals the step value (10, 20, or the value set on the step)',
  () => {
    const w = plan(project([diagram('d2', 'Cell', 'numeric')]), { d2: [step('x', 1), step('y', 2, { stepValue: 25 })] }).diagrams[0];
    return describe(w) + ' | ' + M.readDiagram(w, { 'Cell.StepNo': good(25) }).active.join(',') + ' | ' + M.readDiagram(w, { 'Cell.StepNo': good(99) }).active.length;
  },
  'OK 1:value:Cell.StepNo=10 2:value:Cell.StepNo=25 | y | 0');

run('bool mode: each step has its own bit (MR100, MR102, ...)',
  () => {
    const w = plan(project([diagram('d3', 'Old', 'bool')]), { d3: [step('m', 1), step('n', 2)] }).diagrams[0];
    return describe(w) + ' | ' + M.readDiagram(w, { MR100: good(false), MR102: good(true) }).active.join(',');
  },
  'OK 1:bool:MR100 2:bool:MR102 | n');

run('word mode without a flow variable cannot be watched, and says why',
  () => describe(plan(project([diagram('d9', 'Orphan', 'word')]), { d9: [step('a', 1)] }).diagrams[0]),
  /^OK REASON Diagram "Orphan" uses Word step mode but has no flow variable/);

run('numeric mode without a flow variable cannot be watched',
  () => describe(plan(project([diagram('d9', 'Orphan', 'numeric')]), { d9: [step('a', 1)] }).diagrams[0]),
  /^OK REASON No flow variable/);

run('a diagram excluded from codegen is not in the PLC: not watched, its tags not subscribed',
  () => {
    const p = plan(project([diagram('d1', 'Transfer Shaft', 'word', { excludeFromCodegen: true }), diagram('d2', 'Cell', 'numeric')]), { d1: wordSteps, d2: [step('x', 1)] });
    return describe(p.diagrams[0]) + ' | tags=' + p.tags.join(',');
  },
  /^OK REASON Excluded from code generation.* \| tags=Cell\.StepNo$/);

run('a tag not found, with bad quality or not received yet leaves its steps unknown, not off',
  () => {
    const w = plan(project([diagram('d3', 'Old', 'bool')]), { d3: [step('m', 1), step('n', 2), step('o', 3)] }).diagrams[0];
    const r = M.readDiagram(w, { MR100: { value: null, good: false, error: 'not found' }, MR102: good(1) });
    return 'active=' + r.active.join(',') + ' unknown=' + r.unknown.join(',');
  },
  'OK active=n unknown=m,o');

run('step addresses: a trailing number up to 31 is a bit, anything else is the tag itself',
  () => ['X.5', 'A.B', 'X.32', 'st.flags.31', 'MR100'].map(a => JSON.stringify(M.parseStepAddress(a))).join(' '),
  'OK {"tag":"X","bit":5} {"tag":"A.B"} {"tag":"X.32"} {"tag":"st.flags","bit":31} {"tag":"MR100"}');

run('signatures: never marked, then marked and unchanged, then a step changed after marking',
  () => {
    const proj = project([diagram('d2', 'Cell', 'numeric')]);
    const before = plan(proj, { d2: [step('x', 1), step('y', 2)] });
    const unmarked = M.changedSinceMarked(before, null).unmarked.map(d => d.name).join(',');
    const marked = M.stepSignatures(before);
    const same = M.changedSinceMarked(before, marked).changed.length;
    const after = plan(proj, { d2: [step('x', 1), step('y', 2, { stepValue: 30 })] });
    const changed = M.changedSinceMarked(after, marked).changed.map(d => d.name).join(',');
    return [unmarked, same, changed].join(' | ');
  },
  'OK Cell | 0 | Cell');

run('marking another file keeps the step signatures stored before (Output diff markLoaded)',
  () => {
    const previous = { markedAt: 't0', files: [], stepSignatures: { d1: 'sig' } };
    const next = D.markLoaded(previous, [{ path: 'KV/Unit1.mnm', content: '', rungs: [] }], 't1');
    return JSON.stringify(next.stepSignatures) + ' ' + (next.stepSignatures !== previous.stepSignatures);
  },
  'OK {"d1":"sig"} true');

run('running steps per diagram for the tab and tree marks: only diagrams with a running step, numbers ascending',
  () => {
    const p = plan(project([diagram('d1', 'Transfer Shaft', 'word'), diagram('d2', 'Cell', 'numeric'), diagram('d3', 'Old', 'bool')]),
      { d1: wordSteps, d2: [step('x', 1), step('y', 2)], d3: [step('m', 1)] });
    const running = M.runningSteps(p, { 'TransferShaft.ActiveWord': good(0x80010001), 'Cell.StepNo': good(99), MR100: { value: null, good: false } });
    return JSON.stringify(running);
  },
  'OK {"d1":[1,17,32]}');

run('running label stays short on a tab',
  () => [M.runningLabel([3]), M.runningLabel([3, 5]), M.runningLabel([3, 5, 8, 9])].join(' | '),
  'OK S3 | S3, S5 | S3, S5 +2');

run('Done shown: word mode reads CompleteWord, bool mode the done bit, numeric mode stays on StepNo',
  () => {
    const proj = project([diagram('d1', 'Transfer Shaft', 'word'), diagram('d2', 'Cell', 'numeric'), diagram('d3', 'Old', 'bool')]);
    const steps = { d1: [step('a', 1), step('b', 17)], d2: [step('x', 1)], d3: [step('m', 1), step('n', 2)] };
    const p = M.buildWatchPlan(proj, P, id => steps[id] || [], 'done');
    return p.diagrams.map(d => d.show + ' ' + describe(d)).join(' | ') + ' | tags=' + p.tags.join(',');
  },
  'OK done 1:bit:TransferShaft.CompleteWord.0 17:bit:TransferShaft.CompleteWord.16 | active 1:value:Cell.StepNo=10'
    + ' | done 1:bool:MR101 2:bool:MR103 | tags=Cell.StepNo,MR101,MR103,TransferShaft.CompleteWord');

run('Done shown: a step with a manual address is read from its manual done address',
  () => describe(M.buildWatchPlan(project([diagram('d1', 'Transfer Shaft', 'word')]), P,
    () => [step('a', 1, { addressManual: true, execAddress: 'Cell.Run', doneAddress: 'Cell.Done' })], 'done').diagrams[0]),
  'OK 1:bool:Cell.Done');

run('switching between Active and Done is not a changed diagram',
  () => {
    const proj = project([diagram('d1', 'Transfer Shaft', 'word')]);
    const marked = M.stepSignatures(plan(proj, { d1: wordSteps }));
    const done = M.buildWatchPlan(proj, P, () => wordSteps, 'done');
    return M.changedSinceMarked(done, marked).changed.length + ' ' + (M.stepSignatures(done).d1 === marked.d1);
  },
  'OK 0 true');

// ---- Dialog (plc-monitor-ui.ts) on a minimal DOM ----
function dialog() {
  const elements = {}, sent = [];
  const element = () => {
    const classes = new Set();
    return {
      value: '', innerHTML: '', textContent: '', className: '',
      classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c), toggle: (c, on) => { on ? classes.add(c) : classes.delete(c); } },
      querySelectorAll: () => []
    };
  };
  const document = { readyState: 'complete', getElementById: id => elements[id] || (elements[id] = element()), querySelectorAll: () => [] };
  const window = { GrafcetStudio: { codegenPayload: P }, setTimeout, chrome: { webview: { postMessage: m => sent.push(m.payload) } } };
  const ui = {
    console, document, window, GrafcetStudioPlcMonitor: { api: M }, activeDiagramId: 'd1', state: { steps: [step('a', 1), step('b', 2)] },
    project: project([diagram('d1', 'Transfer Shaft', 'word')]), saveProject() {}, toast() {}, esc: String, esc2: String, loadDiagramData: () => null
  };
  vm.createContext(ui);
  vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/editor/plc-monitor-ui.js'), 'utf8'), ui);
  // The flow status table has its own test (flow-status.test.js).
  Object.assign(ui, { flowStatusPlanChanged() {}, flowStatusReset() {}, flowStatusConnected() {}, flowStatusUpdate() {}, flowStatusApplyToCanvas() {}, flowStatusTags: () => [], flowStatusWaitText: () => '',
    flowTimelineUpdate() {}, flowTimelineConnection() {}, flowTimelineRecorder: () => () => {} });
  ui.showPlcMonitor();
  elements['pm-url'].value = 'opc.tcp://plc:4840';
  ui.pmConnect();
  ui.receivePlcMonitor({ kind: 'status', state: 'connected', message: '', securityMode: 'None', certificate: null });
  const value = (tag, v) => ui.receivePlcMonitor({ kind: 'values', values: [{ tag, value: v, good: true, error: '' }] });
  const shown = () => (/Step [\d, ]+/.exec(elements['pm-table'].innerHTML) || ['none'])[0];
  return { ui, elements, sent, value, shown };
}

run('dialog: the table follows every value while open, and shows the current value when opened again',
  () => {
    const d = dialog(), seen = [];
    d.value('TransferShaft.ActiveWord', 1); seen.push(d.shown());
    d.value('TransferShaft.ActiveWord', 2); seen.push(d.shown());
    d.elements['modal-plc-monitor'].classList.remove('show');
    d.value('TransferShaft.ActiveWord', 1);
    d.ui.showPlcMonitor(); seen.push(d.shown());
    return seen.join(' | ');
  },
  'OK Step 1 | Step 2 | Step 1');

run('dialog: choosing Done while connected watches the done tags beside the active ones (flow status table) and is kept on reconnect',
  () => {
    const d = dialog();
    d.value('TransferShaft.ActiveWord', 1);
    d.ui.pmSetShow('done');
    const waiting = d.shown(), tags = d.sent[d.sent.length - 1].tags.join(',');
    d.value('TransferShaft.CompleteWord', 2);
    const done = d.shown();
    d.ui.pmConnect();
    return [waiting, tags, done, d.ui.project.plcMonitor.show].join(' | ');
  },
  'OK none | TransferShaft.ActiveWord,TransferShaft.CompleteWord | Step 2 | done');
