// Wait points against the transitions of the diagrams (GrafcetStudioFlowWaits): marks of the canvas and check 22.
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console };
vm.createContext(sandbox);
['editor/plc-monitor.js', 'editor/flow-status.js', 'editor/flow-relations.js', 'editor/flow-waits.js', 'editor/flow-handshake.js'].forEach(file =>
  vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js', file), 'utf8'), sandbox));
vm.runInContext('this.H = GrafcetStudioFlowHandshake.api; this.W = GrafcetStudioFlowWaits.api; this.F = GrafcetStudioFlowRelations.api;', sandbox);
const { H, W, F } = sandbox;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const wait = (row, source, signal, on, target, step, orGroup) => ({ case: 'Normal', source, external: source === 'External', signal, on, targets: target.split(','), var: 'Wait', comment: '', row, orGroup: orGroup || '', step });
const model = relations => ({
  flows: ['A', 'B', 'C'].map((code, i) => ({ code, name: '', task: '', diagram: '', comment: '', row: i + 2 })), relations, cases: [], normalCase: 'Normal',
  externalSignals: [{ name: 'Door_OK', dataType: 'Bool', address: 'R100', comment: '', declared: true }],
  flowSignals: ['Start', 'Done', 'Busy', 'M1'].map(name => ({ name, varType: '', comment: '' }))
});
// "2: A.M1 || T_Out" = two ways out of step 2, transitions t2 and t2b; "2:" alone = no transition yet.
const diagram = (lines, mode, register) => ({
  diagram: 'D', mode: mode || 'word', register: register || '', steps: lines.map(line => {
    const [, n, ways] = /^(\d+):\s*(.*)$/.exec(line);
    const list = ways === '-' ? [] : ways.split('||').map(w => w.trim());
    return { number: Number(n), label: '', value: Number(n) * 10, done: mode === 'numeric' ? '' : 'X.CompleteWord.' + (n - 1), holds: [], ways: list.map(w => H.testsOf(w)), wayIds: list.map((_, i) => 't' + n + 'b'.repeat(i)) };
  })
});
const no = () => false;
const marks = (relations, steps, inHandshake) => {
  const m = W.marks(model(relations), steps, 'B', inHandshake || no);
  return m.transitions.map(t => `${t.id}[${[t.sign, t.note, t.missing].filter(Boolean).join(' / ')}]`).concat(m.steps.map(s => `step ${s.step}[${s.text}]`)).join(' ');
};
const check = (relations, steps, inHandshake) => W.findings(model(relations), steps, inHandshake || no).map(i => `${i.check} row ${i.row} ${i.flows}: ${i.message}`).join(' ; ');
const M1 = wait(4, 'A', 'M1', true, 'B', 2), M1_OFF = wait(5, 'A', 'M1', false, 'B', 4);

// ---- Agreement ---------------------------------------------------------------------------------------------
run('tested: a sign only', () => marks([M1], { B: diagram(['2: A.M1']) }), 'OK t2[←]');
run('rows of a handshake get its own sign', () => marks([M1, M1_OFF], { B: diagram(['2: A.M1', '4: !A.M1']) }, () => true), 'OK t2[⇄] t4[⇄]');
run('among other signals, in another letter case', () => marks([M1], { B: diagram(['2: CylB.LSL & (a.m1 | X)']) }), 'OK t2[←]');
run('the wrong level is not the same', () => marks([M1_OFF], { B: diagram(['4: A.M1']) }), 'OK t4[⚠ Excel: wait !A.M1]');
run('missing, also with an empty condition', () => marks([M1, M1_OFF], { B: diagram(['2: CylB.LSL', '4: ']) }), 'OK t2[⚠ Excel: wait A.M1] t4[⚠ Excel: wait !A.M1]');
run('a step without a transition: said at the step', () => marks([M1], { B: diagram(['2: -']) }), 'OK step 2[⚠ Excel: wait A.M1]');
run('no such step, or no diagram: nothing to mark', () => marks([M1], { B: diagram(['3: X']) }) + '|' + marks([M1], { B: null }), 'OK |');
run('a flow without wait points has no mark', () => W.marks(model([M1]), { A: diagram(['2: X']) }, 'A', no).transitions.length, 'OK 0');

// ---- Several ways out, several rows --------------------------------------------------------------------------
run('one way out waits, the timeout does not: violet, not amber', () => marks([M1], { B: diagram(['2: A.M1 || T_Out']) }), 'OK t2[←] t2b[no wait A.M1]');
run('no way out waits: each is amber', () => marks([M1], { B: diagram(['2: X || T_Out']) }), 'OK t2[⚠ Excel: wait A.M1] t2b[⚠ Excel: wait A.M1]');
run('two rows AND, one of them missing', () => marks([M1, wait(6, 'C', 'Done', true, 'B', 2)], { B: diagram(['2: A.M1']) }), 'OK t2[← / ⚠ Excel: wait C.Done]');
run('an OR group is written as a whole when one of its signals is nowhere',
  () => marks([wait(4, 'A', 'M1', true, 'B', 2, 'G'), wait(6, 'C', 'Done', true, 'B', 2, 'G')], { B: diagram(['2: A.M1']) }), 'OK t2[⚠ Excel: wait A.M1 | C.Done]');
run('an OR group shared between two ways out', () => marks([wait(4, 'A', 'M1', true, 'B', 2, 'G'), wait(6, 'C', 'Done', true, 'B', 2, 'G')], { B: diagram(['2: A.M1 || C.Done']) }), 'OK t2[←] t2b[←]');
run('after an AND-join one transition ends two steps: one mark', () => {
  const d = diagram(['2: A.M1', '4: A.M1']); d.steps[1].wayIds = ['t2'];
  return marks([M1, wait(6, 'C', 'Done', true, 'B', 4)], { B: d });
}, 'OK t2[← / ⚠ Excel: wait C.Done]');

// ---- What cannot be read -------------------------------------------------------------------------------------
run('a condition that cannot be read: what to look for, in violet, and no finding', () => marks([M1], { B: diagram(['2: X & (((']) }) + ' # ' + check([M1], { B: diagram(['2: X & (((']) }), 'OK t2[wait A.M1] # ');
run('the other way out cannot be read: it may test the signal', () => marks([M1], { B: diagram(['2: X || ((']) }), 'OK t2[wait A.M1] t2b[wait A.M1]');

// ---- Names ----------------------------------------------------------------------------------------------------
run('an external signal, by name or address', () => [marks([wait(4, 'External', 'Door_OK', true, 'B', 2)], { B: diagram(['2: Door_OK']) }), marks([wait(4, 'External', 'Door_OK', true, 'B', 2)], { B: diagram(['2: r100']) }),
  marks([wait(4, 'External', 'Door_OK', true, 'B', 2)], { B: diagram(['2: R101']) })].join(' '), 'OK t2[←] t2[←] t2[⚠ Excel: wait Door_OK]');
const S3 = wait(4, 'A', 'S3.Done', true, 'B', 2);
run('a finished step: its done address, or the bit of CompleteWord', () => ['X.CompleteWord.2', 'A.CompleteWord.2', 'A.CompleteWord.3'].map(c => marks([S3], { A: diagram(['3: X']), B: diagram(['2: ' + c]) })).join(' '),
  'OK t2[←] t2[←] t2[⚠ Excel: wait A.S3.Done]');
run('a finished step of a Numeric flow: a compare of its register', () => marks([S3], { A: diagram(['3: X'], 'numeric', 'A.StepNo'), B: diagram(['2: CMP(A.StepNo, 30, >)']) }), 'OK t2[←]');
run('tooltip for a finished step: the condition to type', () => [['word', ''], ['numeric', 'A.StepNo']].map(([mode, register]) =>
  /transition: (.*?)\. Without/.exec(W.marks(model([S3]), { A: diagram(['3: X'], mode, register), B: diagram(['2: X']) }, 'B', no).transitions[0].title)[1]).join(' '),
  'OK X.CompleteWord.2 CMP(A.StepNo, 30, >)');
run('a finished step of a flow without a diagram: cannot tell', () => marks([S3], { A: null, B: diagram(['2: X']) }) + ' # ' + check([S3], { A: null, B: diagram(['2: X']) }), 'OK t2[wait A.S3.Done] # ');

// ---- Check 22 and the line of Generate Code --------------------------------------------------------------------
run('finding on its row', () => check([M1], { B: diagram(['2: X']) }), 'OK 22 row 4 B: Diagram D: the transition after step 2 does not test A.M1, which this row asks for.');
run('one way out that waits is enough', () => check([M1], { B: diagram(['2: A.M1 || T_Out']) }), 'OK ');
run('a row of a handshake is left to the handshake', () => check([M1], { B: diagram(['2: X']) }, (row, flow) => row === 4 && flow === 'B'), 'OK ');
run('Generate Code: one line for handshakes and the other wait points', () => H.summary([], W.findings(model([M1]), { B: diagram(['2: X']) }, no)),
  'OK Flow Relations: 1 thing to fix in the wait points of B. Open Tools › Flow Relations to see it.');
run('tooltip: the meaning, then what to write', () => W.marks(model([M1]), { B: diagram(['2: X']) }, 'B', no).transitions[0].title.split('\n').slice(0, 3).join(' # '),
  /^OK B\.Wait\[S2\] = A\.M1 # At step 2 B waits until .* # Write it in the transition: A\.M1\. Without it the flow does not wait\.$/);

// ---- External signals on Whole machine ---------------------------------------------------------------------------
run('externalEdges: one per signal and flow, Vars in order, one spelling', () => F.externalEdges(model([
  { ...wait(4, 'External', 'Door_OK', true, 'A,B', 0), var: 'Interlock' }, { ...wait(5, 'External', 'door_ok', true, 'A', 0), var: 'Start' }, { ...wait(6, 'External', 'HMI', true, 'Nope', 0), var: 'Start' }, M1
])).map(e => `${e.signal}>${e.target}:${e.vars.join('+')}:${e.lines.length}`).join(' '), 'OK Door_OK>A:Start+Interlock:2 Door_OK>B:Interlock:1');
