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

// ---- Table drawn from the PLC values (flow-status-ui.ts), by "Hiện step" ----
const bits = (diagramId, show, tag, numbers) => ({ diagramId, name: diagramId, mode: 'word', show, signature: '', reason: '',
  steps: numbers.map(n => ({ stepId: 's' + n, number: n, kind: 'bit', tag, bit: n - 1 })) });
/** update(values, at): the cells "state | steps | time | wait" of the only row, after these values at this time. */
function table(watch, openWatch) {
  const cells = {}, cell = name => cells[name] || (cells[name] = { textContent: '', title: '' });
  const row = { dataset: { id: 'd' }, className: '', querySelector: name => cell(name) };
  const element = { value: '', textContent: '', innerHTML: '', classList: { contains: () => false, toggle() {} } };
  const ui = { console, clock: 0, Date: { now: () => ui.clock }, esc: String, esc2: String, drawGrid() {}, activeDiagramId: null, state: {},
    document: { readyState: 'complete', getElementById: id => (id === 'fs-rows' ? { innerHTML: '' } : element), querySelectorAll: q => (q === '#fs-rows .fs-row' ? [row] : []) },
    window: { setInterval: () => 1, setTimeout: () => 1, clearInterval() {}, GrafcetStudio: { codegenPayload: { isExcludedFromCodegen: () => false } } },
    cgGetPayloadApi: () => null,
    project: { diagrams: [{ id: 'd', name: 'd' }], units: [] },
    loadDiagramData: () => ({ state: { steps: [1, 2, 3].map(n => ({ id: 's' + n, number: n, initial: n === 1, label: n === 3 ? 'Kẹp' : '' })) } }) };
  vm.createContext(ui);
  for (const file of ['plc-monitor', 'flow-status', 'plc-monitor-ui', 'flow-status-ui']) {
    vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/editor/' + file + '.js'), 'utf8'), ui);
  }
  Object.assign(ui, { watch, openWatch: openWatch || null });
  vm.runInContext("pm.active = true; pm.status.state = 'connected'; pm.plan = { diagrams: [watch], tags: [] }; pm.openWatch = openWatch;", ui);
  return (values, at) => {
    ui.clock = at; ui.values = values;
    vm.runInContext('pm.readings = values; flowStatusUpdate();', ui);
    return [/fs-(run|slow|idle|unread)/.exec(row.className)[1] + (/fs-show-done/.test(row.className) ? '+done' : '')]
      .concat(['.fs-steps', '.fs-time', '.fs-wait'].map(name => cell(name).textContent)).join(' | ');
  };
}
const good = value => ({ value, good: true });
run('Done shown: the row counts how long the done step stands, and turns slow past the limit',
  () => { const update = table(bits('d', 'done', 'F.CompleteWord', [1, 2, 3])), word = v => ({ 'F.CompleteWord': good(v), 'F.ActiveWord': good(1) });
    return [update(word(1), 1000), update(word(4), 2000), update(word(4), 6200), update(word(4), 13000)].join(' ; '); },
  'OK idle+done | Xong: S1 | – |  ; run+done | Xong: S3 Kẹp | 0,0 s |  ; run+done | Xong: S3 Kẹp | 4,2 s |  ; slow+done | Xong: S3 Kẹp | 11 s | ');
run('Done shown: nothing done leaves the steps empty; a tag not received or not readable says so',
  () => { const update = table(bits('d', 'done', 'F.CompleteWord', [1, 2]));
    return [update({ 'F.CompleteWord': good(0) }, 1000), update({}, 1100), update({ 'F.CompleteWord': { value: null, good: false, error: 'not found' } }, 1200)].join(' ; '); },
  'OK idle+done |  | – |  ; unread+done |  | – | Chờ giá trị… ; unread+done |  | – | Chưa đọc được F.CompleteWord: not found');
run('Active shown (and a Numeric flow always): the running step',
  () => { const update = table(bits('d', 'active', 'F.ActiveWord', [1, 2]));
    return [update({ 'F.ActiveWord': good(2) }, 1000), update({ 'F.ActiveWord': good(0) }, 1100)].join(' ; '); },
  'OK run | S2 | ≥ 0,0 s |  ; idle | Không có step nào chạy | – | ');
run('the open diagram counts as edited: a step added since the plan is read too',
  () => table(bits('d', 'done', 'F.CompleteWord', [1]), bits('d', 'done', 'F.CompleteWord', [1, 2]))({ 'F.CompleteWord': good(2) }, 1000),
  'OK run+done | Xong: S2 | ≥ 0,0 s | ');

// ---- Two parts: Origin, then Auto ----
function parts(diagrams, stored) {
  const html = { innerHTML: '' }, input = {};
  const ui = { console, esc: String, esc2: String, localStorage: { getItem: () => stored || null, setItem: (_, v) => { stored = ui.saved = v; } },
    document: { readyState: 'complete', getElementById: id => (id === 'fs-rows' ? html : id === 'fs-limit' ? input : null), querySelectorAll: () => [] },
    window: { setTimeout, GrafcetStudio: { codegenPayload: { isExcludedFromCodegen: () => false } } },
    project: { units: [{ id: 'u1', name: 'U1' }, { id: 'u2', name: 'U2' }], diagrams } };
  vm.createContext(ui);
  for (const file of ['plc-monitor', 'flow-status', 'plc-monitor-ui', 'flow-status-ui']) {
    vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/editor/' + file + '.js'), 'utf8'), ui);
  }
  ui.watches = diagrams.map(d => bits(d.id, 'active', d.id + '.ActiveWord', [1]));
  vm.runInContext('pm.plan = { diagrams: watches, tags: [] }; fsBuildRows(fsSortedPlan());', ui);
  const found = html.innerHTML.match(/data-part="\w+"( open)?|class="fs-unit">\w+|data-id="\w+"/g) || [];
  return { ui, text: found.map(t => t.replace(/data-part="(\w+)"/, '[$1]').replace('class="fs-unit">', '').replace(/data-id="(\w+)"/, '$1')).join(' ') };
}
const flow = (id, unitId, mode) => ({ id, name: id, unitId, mode });
run('parts: Origin first, then Auto (also a flow without a mode), by unit inside each',
  () => parts([flow('a2', 'u2', 'Auto'), flow('a1', 'u1'), flow('o2', 'u2', 'Origin'), flow('o1', 'u1', 'origin')]).text,
  'OK [origin] open U1 o1 U2 o2 [auto] open U1 a1 U2 a2');
run('parts: one without flows is left out; a closed one stays closed',
  () => [parts([flow('a1', 'u1', 'Auto')]).text, parts([flow('a1', 'u1', 'Auto'), flow('o1', 'u1', 'Origin')], 'origin').text].join(' | '),
  'OK [auto] open a1 | [origin] o1 [auto] open a1');
run('parts: closing and opening is remembered',
  () => { const { ui } = parts([flow('a1', 'u1', 'Auto')], 'origin'); const seen = [];
    ui.fsRememberPart('auto', false); seen.push(ui.saved); ui.fsRememberPart('origin', true); seen.push(ui.saved); return seen.join(' | '); },
  'OK origin,auto | auto');
