// Flow status table (docs/DESIGN_PLC_MONITOR.md): standing time, too long or idle, and the signals a flow waits for.
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/editor/plc-monitor.js'), 'utf8') + '\nthis.M = GrafcetStudioPlcMonitor;', sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/editor/flow-status.js'), 'utf8') + '\nthis.S = GrafcetStudioFlowStatus;', sandbox);
const S = sandbox.S;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};
const reader = values => name => (name in values ? values[name] : null);
const show = m => m.waiting.join(',') + ' / ' + m.unread.join(',');
const missing = (text, values) => show(S.missingOf(S.parseCondition(text), reader(values)));

run('conditions: same grammar as the generator (precedence, groups, edges, CMP, quoted and indexed tags)',
  () => ['a | b & c', '(a | b) & !c', '!(a|b)', 'CY1.LS^P & x', 'CMP(D.No, 10, >=)', '"Root DB".N[0].F', 'a.%X3']
    .map(t => S.exprText(S.parseCondition(t))).join(' ; '),
  'OK a | b & c ; (a | b) & !c ; !(a | b) ; CY1.LS & x ; D.No >= 10 ; "Root DB".N[0].F ; a.%X3');
run('conditions the generator would refuse are not guessed at',
  () => ['', 'a &', '(a', 'a b', '& a', 'CMP(a, b)', '^P'].map(t => String(S.parseCondition(t))).join(','),
  'OK null,null,null,null,null,null,null');

run('missing: only the signal that is off', () => missing('VAC.OK & CY02.LS_Up', { 'VAC.OK': 1, 'CY02.LS_Up': 0 }), 'OK CY02.LS_Up / ');
run('missing: nothing when the condition holds, also with an unread branch of an OR', () => missing('a | b', { a: 1 }), 'OK  / ');
run('missing: an OR names its choices, a NOT says off, a compare is written out',
  () => missing('(a | b) & !c & CMP(n, 3, =)', { a: 0, b: 0, c: 1, n: 2 }), 'OK a hoặc b,c tắt,n = 3 / ');
run('missing: an unreadable signal is told apart from one that is off', () => missing('a & b', { a: 0 }), 'OK a / b');
run('missing: an OR that cannot be decided is shown whole', () => missing('a | b', { a: 0 }), 'OK  / a | b');

const vars = [
  { label: 'CY02', format: 'cylinder', signalAddresses: { LSH: 'MR500', LSL: '' } },
  { label: 'PT1', format: 'servo', signalAddresses: {} },
  { label: 'Start', address: 'MR10' }, { label: 'Free' }
];
run('names become the tags of the generated program: address, else label',
  () => ['CY02.LSH', 'cy02.LSL', 'Start', 'Free', 'DM100.5', 'Other.X'].map(n => S.resolveTag(n, vars)).join(' '),
  'OK MR500 CY02.LSL MR10 Free DM100.5 Other.X');

const library = { devices: [
  { deviceId: 'Cylinder', commands: { 'Cmd.Work': { driveSignal: 'CoilA', complete: { sensor: 'LSH' } }, Off: { driveSignal: 'CoilB' } } },
  { deviceId: 'servo', commands: { 'Cmd.Point': { driveSignal: 'Go', valueSignal: 'No', complete: { sensor: 'INP' } } } }
] };
run('done signal of an action: by command name or drive signal; a value command only with a value',
  () => [{ variable: 'CY02.Cmd.Work' }, { variable: 'CY02.CoilA' }, { variable: 'CY02.Off' }, { variable: 'PT1.Cmd.Point', value: '3' },
    { variable: 'PT1.Cmd.Point' }, { variable: 'Lamp' }].map(a => S.completeSignal(a, vars, library) || '-').join(' '),
  'OK CY02.LSH CY02.LSH - PT1.INP - -');
run('done signal: unknown without Devices.json', () => S.completeSignal({ variable: 'CY02.Cmd.Work' }, vars, null) === '', 'OK true');

const way = (condition, from = ['s1']) => ({ transitionId: 't', fromStepIds: from, condition });
const wait = (w, active, values) => S.missingText(S.missingFor(w, active, reader(values), id => id.toUpperCase()));
run('a step waits for the done signal of its action as well as for its transition',
  () => wait({ done: ['CY02.LSH'], ways: [way('ok')] }, ['s1'], { 'CY02.LSH': 0, ok: 1 }), 'OK Chờ CY02.LSH');
run('AND-join: the branch that has not arrived', () => wait({ done: [], ways: [way('ok', ['s1', 's2'])] }, ['s1'], { ok: 1 }), 'OK Chờ nhánh tới S2');
run('several ways out: one is enough',
  () => [wait({ done: [], ways: [way('a'), way('b')] }, ['s1'], { a: 0, b: 0 }), wait({ done: [], ways: [way('a'), way('b')] }, ['s1'], { a: 0, b: 1 })].join(' ; '),
  'OK Chờ a hoặc b ; Điều kiện đã đủ, step chưa chuyển');
run('nothing readable: the whole condition is shown', () => wait({ done: [], ways: [way('a & b')] }, ['s1'], {}), 'OK Điều kiện (không đọc được): a, b');

run('clock: at least since connecting, exact for a step seen starting, kept while it stands',
  () => {
    const first = S.trackActive(undefined, ['a'], 1000);
    const same = S.trackActive(first, ['a'], 5000);
    const next = S.trackActive(same, ['b'], 6000);
    const again = S.trackActive(S.trackActive(next, [], 7000), ['b'], 8000);
    return JSON.stringify([same.a, next, again.b]);
  },
  'OK [{"since":1000,"partial":true},{"b":{"since":6000,"partial":false}},{"since":8000,"partial":false}]');

const at = since => ({ since, partial: false });
const status = (clock, now) => { const s = S.flowStatus(clock, ['s1'], 10000, now); return s.state + ':' + s.slowStepIds.join(); };
run('state: initial step only = idle however long; too long only past the limit, per step',
  () => [status({}, 99999), status({ s1: at(0) }, 99999), status({ s2: at(0) }, 10000), status({ s2: at(0) }, 10001), status({ s2: at(0), s3: at(9000) }, 12000)].join(' '),
  'OK idle: idle: run: slow:s2 slow:s2');

run('state: a waiting step beside a working one is never too long, and does not count as the standing time',
  () => { const s = S.flowStatus({ s1: at(0), s2: at(9000) }, ['s1'], 5000, 12000); return s.state + ':' + s.slowStepIds.join() + ':' + s.longest.since; },
  'OK run::9000');
run('time text', () => [0, 4260, 9999, 35400, 67000, 3725000].map(S.durationText).join(' | '), 'OK 0,0 s | 4,2 s | 9,9 s | 35 s | 1:07 | 1:02:05');
run('tag values: bool, number, bit of a word; bad or missing is null',
  () => { const r = { A: { value: true, good: true }, W: { value: 8, good: true }, B: { value: 1, good: false } };
    return ['A', 'W', 'W.3', 'W.2', 'B', 'C'].map(t => S.readTag(t, r)).join(','); },
  'OK 1,8,1,0,,');

// ---- Table with "Hiện step" = Done (flow-status-ui.ts) ----
const bits = (diagramId, show, tag, numbers) => ({ diagramId, name: diagramId, mode: 'word', show, signature: '', reason: '',
  steps: numbers.map(n => ({ stepId: 's' + n, number: n, kind: 'bit', tag, bit: n - 1 })) });
function table(diagrams, openWatch, readings) {
  const ui = { console, document: { getElementById: () => null }, pm: { plan: { diagrams, tags: [] }, openWatch: openWatch || null, readings: readings || {} } };
  vm.createContext(ui);
  for (const file of ['plc-monitor', 'flow-status', 'flow-status-ui']) {
    vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/editor/' + file + '.js'), 'utf8'), ui);
  }
  return id => String(ui.fsDoneText(id));
}
const good = value => ({ value, good: true });
run('Done shown: the row lists the done steps, or says none is done',
  () => { const plan = [bits('d', 'done', 'F.CompleteWord', [3, 1, 2])];
    return [5, 0].map(v => table(plan, null, { 'F.CompleteWord': good(v) })('d')).join(' | '); },
  'OK Xong: S1 · S3 | Chưa có step nào xong');
run('Done shown: a done tag not received or not readable is not "none done"',
  () => { const plan = [bits('d', 'done', 'F.CompleteWord', [1])];
    return [table(plan)('d'), table(plan, null, { 'F.CompleteWord': { value: null, good: false, error: 'not found' } })('d')].join(' | '); },
  'OK Chờ giá trị… | Chưa đọc được F.CompleteWord: not found');
run('Active shown, or a Numeric flow while Done is chosen: the row keeps its running steps',
  () => table([bits('d', 'active', 'F.StepNo', [1])], null, { 'F.StepNo': good(1) })('d'), 'OK null');
run('Done shown: the open diagram counts as edited, but not its watch from before the change to Done',
  () => { const plan = [bits('d', 'done', 'F.CompleteWord', [1])], values = { 'F.CompleteWord': good(3), 'F.ActiveWord': good(4) };
    return [bits('d', 'done', 'F.CompleteWord', [1, 2]), bits('d', 'active', 'F.ActiveWord', [3])].map(w => table(plan, w, values)('d')).join(' | '); },
  'OK Xong: S1 · S2 | Xong: S1');
