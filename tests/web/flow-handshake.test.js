// Handshakes of Flow Relations (GrafcetStudioFlowHandshake): which Wait rows form one, and checks 20 to 24.
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console };
vm.createContext(sandbox);
['editor/plc-monitor.js', 'editor/flow-status.js', 'editor/flow-relations.js', 'editor/flow-handshake.js'].forEach(file =>
  vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js', file), 'utf8'), sandbox));
vm.runInContext('this.F = GrafcetStudioFlowRelations.api; this.H = GrafcetStudioFlowHandshake.api;', sandbox);
const { F, H } = sandbox;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const wait = (row, source, signal, on, target, step, orGroup) => ({ case: 'Normal', source, external: source === 'External', signal, on, targets: target.split(','), var: 'Wait', comment: '', row, orGroup: orGroup || '', step });
const cond = (row, source, signal, on, target, v, kase, orGroup) => ({ case: kase || 'Normal', source, external: source === 'External', signal, on, targets: target.split(','), var: v, comment: '', row, orGroup: orGroup || '', step: 0 });
const GIVE = wait(4, 'B', 'M1', true, 'A', 11), TAKE = wait(5, 'A', 'M1', true, 'B', 20), OFF = wait(6, 'A', 'M1', false, 'B', 22);
const model = (relations, codes) => ({
  flows: (codes || ['A', 'B', 'C']).map((code, i) => ({ code, name: '', task: '', diagram: '', comment: '', row: i + 2 })),
  relations: [cond(2, 'External', 'HMI_Auto', true, 'A,B,C', 'Start'), cond(3, 'External', 'Safety_OK', true, 'A,B,C', 'Interlock')].concat(relations),
  cases: [], normalCase: 'Normal', externalSignals: [],
  flowSignals: ['Start', 'Done', 'Busy', 'M1', 'M2', 'M3', 'M4', 'M5'].map(name => ({ name, varType: '', comment: '' }))
});
// "11: A.M1 > B.M1" = step 11 holds A.M1, its transition is B.M1 ("|" between two ways out).
const diagram = (name, ...lines) => ({
  diagram: name, mode: 'word', register: '', steps: lines.map(line => {
    const [, n, acts, ways] = /^(\d+):\s*(.*?)\s*>\s*(.*)$/.exec(line);
    return {
      number: Number(n), label: '', value: 0, done: '', holds: H.holdsOf(acts.split(',').filter(Boolean).map(a => ({ variable: a.trim(), qualifier: 'N' }))),
      ways: ways.split('||').map(w => H.testsOf(w))
    };
  })
});
const good = () => ({
  A: diagram('A', '10: CylA.Work > CylA.LSH', '11: A.M1 > B.M1', '12: CylA.Home > CylA.LSL'),
  B: diagram('B', '20: > A.M1', '21: Grip.Close > Grip.Closed', '22: B.M1 > !A.M1', '23: > B.Start'),
  C: null
});
const text = h => `${h.giver}.${h.ready}@${h.giveStep} > ${h.taker}.${h.taken}@${h.takeStep}/${h.offStep} [${h.problems.map(p => p.check + ' ' + p.at).join(', ')}]`;
const found = (relations, steps) => H.find(model(relations), steps || good()).map(text).join(' ; ');
const messages = (relations, steps) => H.findings(H.find(model(relations), steps || good())).map(i => i.check + ' row ' + i.row + ': ' + i.message).join(' ; ');

// ---- Finding them ------------------------------------------------------------------------------------------
run('the three rows are one handshake', () => found([GIVE, TAKE, OFF]), 'OK A.M1@11 > B.M1@20/22 []');
run('row order does not matter', () => found([OFF, TAKE, GIVE]), 'OK A.M1@11 > B.M1@20/22 []');
run('found without any diagram, and nothing is said about the diagrams', () => found([GIVE, TAKE, OFF], {}), 'OK A.M1@11 > B.M1@20/22 []');
run('codes and signals in another letter case', () => found([wait(4, 'b', 'm1 ', true, 'a', 11), TAKE, OFF]), 'OK A.M1@11 > B.M1@20/22 []');
run('one row for two takers: one handshake each',
  () => H.find(model([GIVE, wait(7, 'C', 'M1', true, 'A', 11), wait(5, 'A', 'M1', true, 'B,C', 20), wait(6, 'A', 'M1', false, 'B,C', 22)]), {}).map(text).join(' ; '),
  'OK A.M1@11 > B.M1@20/22 [] ; A.M1@11 > C.M1@20/22 []');
run('asked for one flow: the same handshakes as among all of them', () => {
  const rows = [GIVE, TAKE, OFF, wait(7, 'C', 'M1', true, 'A', 12), wait(8, 'A', 'M2', true, 'C', 20), wait(9, 'A', 'M2', false, 'C', 22), wait(10, 'C', 'M2', true, 'B', 23), wait(11, 'B', 'M2', true, 'C', 24)];
  const all = H.find(model(rows), good());
  return ['A', 'b', 'C'].map(code => JSON.stringify(H.ofFlow(all, code)) === JSON.stringify(H.find(model(rows), good(), code)) ? H.ofFlow(all, code).length : 'differs').join();
}, 'OK 2,2,2');
run('asked for one flow: a third flow that waits for the taker still counts', () => {
  const rows = [TAKE, OFF], third = rows.concat(wait(12, 'B', 'M1', true, 'C', 5));
  return [rows, third].map(r => H.find(model(r), good(), 'A').length).join();
}, 'OK 1,0');
run('a finished step is not a handshake', () => found([wait(4, 'B', 'S2.Done', true, 'A', 11), TAKE]), 'OK ');
run('a milestone one way only is not a handshake', () => found([TAKE]), 'OK ');
run('the part goes there and comes back: two handshakes, each with its own rows',
  () => H.find(model([wait(4, 'B', 'M1', true, 'A', 11), wait(5, 'A', 'M2', true, 'B', 20), wait(6, 'A', 'M2', false, 'B', 22),
    wait(7, 'A', 'M3', true, 'B', 30), wait(8, 'B', 'M4', true, 'A', 15), wait(9, 'B', 'M4', false, 'A', 16)]), {}).map(text).join(' ; '),
  'OK A.M2@11 > B.M1@20/22 [] ; B.M4@30 > A.M3@15/16 []');
run('without the OFF row the diagrams say who gives',
  () => found([TAKE, GIVE]), 'OK A.M1@11 > B.M1@20/22 [20 off]');
run('the give row missing: the milestones in the diagrams still show the handshake',
  () => found([TAKE, OFF]), 'OK A.M1@11 > B.M1@20/22 [20 give]');
run('the take and off rows alone, no diagram: not called a handshake', () => found([TAKE, OFF], {}), 'OK ');
run('the milestone the taker holds is for another flow: not called a handshake', () => found([TAKE, OFF, wait(7, 'B', 'M1', true, 'C', 5)]), 'OK ');
run('hasRow: per target', () => { const l = H.find(model([GIVE, TAKE, OFF]), {}); return [H.hasRow(l, 5, 'B'), H.hasRow(l, 5, 'A'), H.hasRow(l, 2, 'B')].join(); }, 'OK true,false,false');

// ---- Checks ------------------------------------------------------------------------------------------------
run('20: the OFF row is missing', () => messages([GIVE, TAKE]),
  'OK 20 row 4: Handshake A ⇄ B has no row where B waits for A.M1 OFF: B may go on before A has seen B.M1.');
run('21: the giver does not turn its milestone ON',
  () => messages([GIVE, TAKE, OFF], Object.assign(good(), { A: diagram('A', '10: > X', '11: > B.M1', '12: > X') })),
  'OK 21 row 4: Diagram A: step 11 has no action A.M1, so B would wait for it forever.');
run('21: another step holds it',
  () => messages([GIVE, TAKE, OFF], Object.assign(good(), { A: diagram('A', '10: A.M1 > X', '11: > B.M1', '12: > X') })),
  'OK 21 row 4: Diagram A: step 11 has no action A.M1, only step 10 has: A.M1 is OFF while A waits at step 11.');
run('21: not said when the step is not in the diagram (check 17 says so)',
  () => found([wait(4, 'B', 'M1', true, 'A', 99), TAKE, OFF]), 'OK A.M1@99 > B.M1@20/22 []');
run('22: the transition does not test the signal',
  () => messages([GIVE, TAKE, OFF], Object.assign(good(), { A: diagram('A', '11: A.M1 > CylA.LSH') })),
  'OK 22 row 4: Diagram A: the transition after step 11 does not test B.M1, which this row asks for.');
run('22: testing the wrong level counts as not testing it',
  () => found([GIVE, TAKE, OFF], Object.assign(good(), { B: diagram('B', '20: > A.M1', '22: B.M1 > A.M1') })), 'OK A.M1@11 > B.M1@20/22 [22 off]');
run('22: one of the ways out is enough; a NOT over brackets is followed',
  () => found([GIVE, TAKE, OFF], Object.assign(good(), { A: diagram('A', '11: A.M1 > Timeout || B.M1 & X'), B: diagram('B', '20: > A.M1', '22: B.M1 > !(A.M1 | Y)') })), 'OK A.M1@11 > B.M1@20/22 []');
run('22: nothing is said about a condition that cannot be read',
  () => found([GIVE, TAKE, OFF], Object.assign(good(), { A: diagram('A', '11: A.M1 > B.M1 &') })), 'OK A.M1@11 > B.M1@20/22 []');
run('23: the milestone is held while the flow waits for Start',
  () => messages([GIVE, TAKE, OFF], Object.assign(good(), { B: diagram('B', '20: > A.M1', '22: B.M1 > !A.M1 & B.Start') })),
  'OK 23 row 6: Diagram B: step 22 holds B.M1 while it waits for B.Start. Wait for Start at the first step instead.');

const noAuto = relations => { const m = model(relations); m.relations[0].targets = ['A', 'C']; return m; };
const hang = m => H.find(m, good())[0].problems.map(p => p.check + ' row ' + p.row + ': ' + p.message).join(' ; ');
run('24: the taker starts only once the giver is done',
  () => hang(noAuto([GIVE, TAKE, OFF, cond(7, 'A', 'Done', true, 'B', 'Start')])),
  'OK 24 row 7: B starts only after A.Done, but A waits for B at step 11: neither can go on.');
run('24: another case lets it start', () => hang(noAuto([GIVE, TAKE, OFF, cond(7, 'A', 'Done', true, 'B', 'Start'), cond(8, 'External', 'First', true, 'B', 'Start', 'First run')])), 'OK ');
run('24: another row of the OR group lets it start',
  () => hang(noAuto([GIVE, TAKE, OFF, cond(7, 'A', 'Done', true, 'B', 'Start', '', 'G1'), cond(8, 'External', 'First', true, 'B', 'Start', '', 'G1')])), 'OK ');
run('24: the interlock forbids running together',
  () => hang(model([GIVE, TAKE, OFF, cond(7, 'B', 'Busy', false, 'A', 'Interlock')])),
  'OK 24 row 7: A may run only while B is not running, but B waits for A at step 20: neither can go on.');
run('24: Start while the other one is not running is fine (it may start first)', () => hang(model([GIVE, TAKE, OFF, cond(7, 'A', 'Busy', false, 'B', 'Start')])), 'OK ');

// ---- Diagram facts -----------------------------------------------------------------------------------------
run('holdsOf: resets, end pulses and assignments do not hold',
  () => H.holdsOf([{ variable: 'A.M1', qualifier: 'N' }, { variable: 'A.M2', qualifier: 'R' }, { variable: 'A.M3', qualifier: 'P0' }, { variable: 'A.M4', qualifier: 'N', value: '1' }, { variable: '"A".M5' }]).join(),
  'OK A.M1,A.M5');
run('an address given to the signal is read back as the signal',
  () => { const r = n => n === 'MR500' ? 'A.M1' : n; return H.holdsOf([{ variable: 'MR500' }], r).join() + ' ' + JSON.stringify(H.testsOf('!MR500 & X^P', r)); },
  'OK A.M1 [{"name":"A.M1","on":false},{"name":"X","on":true}]');
run('a compare counts for both levels', () => H.testsOf('CMP(A.M1, 1, =)').filter(t => t.name === 'A.M1').map(t => t.on).join(), 'OK true,false');
run('stepMarks: one mark per step of that flow; a transition has its own (flow-waits)',
  () => { const s = Object.assign(good(), { A: diagram('A', '11: > X') }); const l = H.find(model([GIVE, TAKE, OFF]), s); return H.stepMarks(l, 'a').map(m => m.step + ' ' + m.text).join(' ; ') + ' / ' + H.stepMarks(l, 'B').length; },
  'OK 11 ⚠ No action A.M1 / 0');
run('summary: silent when all agrees', () => JSON.stringify(H.summary(H.find(model([GIVE, TAKE, OFF]), good()))), 'OK ""');
run('summary: one line', () => H.summary(H.find(model([GIVE, TAKE]), good())),
  'OK Flow Relations: 1 thing to fix in the handshakes of A, B. Open Tools › Flow Relations to see it.');

// ---- Editing -----------------------------------------------------------------------------------------------
const rows = sheets => sheets.relations.map(r => r.cells.filter((c, i) => i !== 6).join('|')).join(' ; ');
const sheet = (...lines) => Object.assign(F.emptySheets(), { relations: lines.map((l, i) => ({ row: i + 4, orig: i + 4, cells: l.split('|') })) });
run('freeMilestone: not in a row, not held by a step', () => [H.freeMilestone(model([GIVE, TAKE, OFF]), good(), 'A'), H.freeMilestone(model([]), good(), 'B'), H.freeMilestone(model([]), good(), 'C')].join(), 'OK M2,M2,M1');
run('freeMilestone: all in use', () => '[' + H.freeMilestone(model(['M1', 'M2', 'M3', 'M4', 'M5'].map((m, i) => wait(i + 4, 'A', m, true, 'B', 1))), {}, 'A') + ']', 'OK []');
run('add: the three rows', () => rows(H.add(F.emptySheets(), { giver: 'A', giveStep: 11, taker: 'B', takeStep: 20, offStep: 22, ready: 'M1', taken: 'M2' }, 'Normal')),
  'OK |B|M2|ON|A|Wait||11 ; |A|M1|ON|B|Wait||20 ; |A|M1|OFF|B|Wait||22');
run('addMissing: only the row that is not there', () => rows(H.addMissing(sheet('|B|M1|ON|A|Wait|||11', '|A|M1|ON|B|Wait|||20'), H.find(model([GIVE, TAKE]), good())[0], 'Normal')),
  'OK |B|M1|ON|A|Wait||11 ; |A|M1|ON|B|Wait||20 ; |A|M1|OFF|B|Wait||22');
run('addable: nothing when the diagram does not say the step', () => H.addable(H.find(model([GIVE, TAKE]), {})[0]).length, 'OK 0');
run('remove: the rows go, other targets keep theirs',
  () => rows(H.remove(sheet('|B|M1|ON|A|Wait|||11', '|A|M1|ON|B,C|Wait|||20', '|A|M1|OFF|B|Wait|||22'), H.find(model([GIVE, wait(5, 'A', 'M1', true, 'B,C', 20), OFF]), {})[0])),
  'OK |A|M1|ON|C|Wait||20');
