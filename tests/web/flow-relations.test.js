// Flow relations view model (GrafcetStudioFlowRelations): one flow's inputs / followers, sentences, logic, diagrams.
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/editor/flow-relations.js'), 'utf8') + '\nthis.F = GrafcetStudioFlowRelations;', sandbox);
const F = sandbox.F.api;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const rel = (row, kase, source, signal, on, targets, v, comment) => ({
  case: kase, source, external: source === 'External', signal, on, targets, var: v, comment: comment || '', row
});

// The 4-station example as the host sends it (C# FlowRelations, camelCase).
function model() {
  return {
    flows: [
      { code: 'VC', name: 'Transfer', task: 'Move parts', diagram: '', comment: '', row: 2 },
      { code: 'T1', name: 'Load', task: 'Load a blank', diagram: '', comment: '', row: 3 },
      { code: 'T2', name: 'Assemble', task: '', diagram: 'Station2', comment: '', row: 4 },
    ],
    relations: [
      rel(2, 'Normal', 'VC', 'Done', true, ['T1', 'T2'], 'Start', 'VC moved'),
      rel(3, 'Normal', 'T1', 'Done', true, ['VC'], 'Start'),
      rel(4, 'Normal', 'T2', 'Done', true, ['VC'], 'Start'),
      rel(5, 'Normal', 'VC', 'Busy', false, ['T1', 'T2'], 'Interlock'),
      rel(6, 'First run', 'External', 'Auto_First', true, ['T1', 'T2'], 'Start'),
      rel(7, 'First run', 'External', 'Ready', true, ['T1'], 'Start'),
      rel(8, 'Stop feeding', 'External', 'HMI_Stop', true, ['T1'], 'Skip'),
      rel(9, 'Normal', 'T1', 'M1', true, ['T2'], 'Interlock'),
    ],
    cases: [
      { name: 'Normal', when: 'Auto', required: '', row: 2 },
      { name: 'First run', when: 'Entered Auto', required: '', row: 3 },
      { name: 'Stop feeding', when: 'End of shift', required: '', row: 4 },
      { name: 'Unused', when: '', required: '', row: 5 },
    ],
    normalCase: 'Normal',
    flowSignals: ['Start', 'Interlock', 'Skip', 'Busy', 'Done', 'M1'].map(n => ({ name: n, varType: '', comment: n === 'M1' ? 'Clamp closed' : '' })),
    externalSignals: [
      { name: 'Auto_First', dataType: 'Bool', address: 'MR1', comment: 'First cycle after Auto', declared: true },
      { name: 'Ready', dataType: 'Bool', address: 'MR2', comment: '', declared: true },
      { name: 'HMI_Stop', dataType: 'Bool', address: 'MR3', comment: 'Stop feeding', declared: true },
    ],
  };
}

run('phrase: flow and external signals',
  () => [F.phrase(model(), 'VC', false, 'Done', true), F.phrase(model(), 'VC', false, 'Busy', false),
         F.phrase(model(), 'T1', false, 'M1', true), F.phrase(model(), 'External', true, 'X', false),
         F.phrase(model(), 'VC', false, 'Done', true, true)].join(' | '),
  'OK VC is done | VC is not running | T1 has reached M1 | X is OFF | VC (Transfer) is done');

run('flowView T1: Start groups OR, normal first; interlock; skip',
  () => {
    const v = F.flowView(model(), 't1');
    return [v.flow.code,
      v.start.map(g => g.case + ':' + g.conditions.map(c => c.phrase).join('&')).join(' / '),
      v.interlock.map(c => c.phrase).join('&'),
      v.skip.map(g => g.case + ':' + g.conditions[0].signalComment).join('/')].join(' | ');
  },
  'OK T1 | Normal:VC is done / First run:Auto_First is ON&Ready is ON | VC is not running | Stop feeding:Stop feeding');

run('flowView T1: followers and output pins in struct order',
  () => {
    const v = F.flowView(model(), 'T1');
    return v.followers.map(f => f.code + '[' + f.links.map(l => l.var + '<-' + l.signal).join(',') + ']').join(' ') + ' | ' + v.outputs.join(',');
  },
  'OK VC[Start<-Done] T2[Interlock<-M1] | Done,M1');

run('flowView: unknown flow is null', () => String(F.flowView(model(), 'T9')), 'OK null');

run('describe T1 reads the relations out loud',
  () => F.describe(model(), F.flowView(model(), 'T1')).join('\n'),
  'OK T1 starts when VC (Transfer) is done; or in case First run: Auto_First is ON and Ready is ON.\n'
  + 'It may only run while VC (Transfer) is not running.\n'
  + 'It is skipped (reports Done at once) in case Stop feeding, when HMI_Stop is ON.\n'
  + 'VC (Transfer) depends on it. Start: T1 is done.\n'
  + 'T2 (Assemble) depends on it. Interlock: T1 has reached M1.');

run('describe: no Start condition, nobody waiting',
  () => {
    const m = model();
    m.flows.push({ code: 'T3', name: '', task: '', diagram: '', comment: '', row: 5 });
    return F.describe(m, F.flowView(m, 'T3')).join(' / ');
  },
  'OK T3 has no Start condition: it starts as soon as it may run. / No other flow waits on T3.');

run('logic: AND inside a case, OR between cases, NOT for OFF',
  () => F.logic(F.flowView(model(), 'T1')).join(' | '),
  'OK T1.Start = VC.Done OR (Auto_First AND Ready) | T1.Interlock = NOT VC.Busy | T1.Skip = HMI_Stop');

run('logic: VC waits for both stations in one case',
  () => F.logic(F.flowView(model(), 'VC')).join(' | '),
  'OK VC.Start = T1.Done AND T2.Done');

run('matchDiagrams: Diagram column, else flow code; Macro wins; missing is null',
  () => {
    const d = F.matchDiagrams(model(), [
      { id: 'd1', name: 'vc', diagramType: 'Grafcet' }, { id: 'd2', name: 'VC', diagramType: 'Macro' },
      { id: 'd3', name: 'Station2', diagramType: 'Macro' }, { id: 'd4', name: 'T2', diagramType: 'Macro' }]);
    return ['VC', 'T1', 'T2'].map(c => c + '=' + (d[c] ? d[c].id : '-')).join(' ');
  },
  'OK VC=d2 T1=- T2=d3');

run('issuesFor / counts',
  () => {
    const issues = [
      { severity: 'error', flows: ['VC', 'T1'] }, { severity: 'warning', flows: ['t1'] },
      { severity: 'note', flows: ['T2'] }, { severity: 'note', flows: [] }];
    const c = F.counts(F.issuesFor(issues, 'T1'));
    const all = F.counts(issues);
    return [c.error, c.warning, c.note, all.note].join(',');
  },
  'OK 1,1,0,2');

run('caseUsage: rows per case, unused and undeclared cases',
  () => {
    const m = model();
    m.relations.push(rel(10, 'Typo case', 'VC', 'Done', true, ['T1'], 'Start'));
    return F.caseUsage(m).map(c => c.name + ':' + c.rows + (c.declared ? '' : '!')).join(' ');
  },
  'OK Normal:5 First run:2 Stop feeding:1 Unused:0 Typo case:1!');

run('mergeConditions: same signal of several flows is one line',
  () => F.mergeConditions(F.flowView(model(), 'VC').start[0].conditions).map(m => m.sources.join('+') + ' ' + m.predicate + ' @' + m.rows.join(',')).join(' | '),
  'OK T1+T2 are all done @3,4');

run('clause: plural ON / OFF and single with names',
  () => {
    const m = model();
    const off = F.mergeConditions([
      { source: 'T1', external: false, signal: 'Busy', on: false, case: 'Normal', row: 1, comment: '', phrase: '', signalComment: '' },
      { source: 'T2', external: false, signal: 'Busy', on: false, case: 'Normal', row: 2, comment: '', phrase: '', signalComment: '' }])[0];
    const one = F.mergeConditions([{ source: 'T1', external: false, signal: 'M1', on: true, case: 'Normal', row: 1, comment: '', phrase: '', signalComment: '' }])[0];
    return [F.clause(m, off), F.clause(m, one)].join(' | ');
  },
  'OK none of T1 or T2 is running | T1 (Load) has reached M1');

run('describe VC: merged conditions and merged followers',
  () => F.describe(model(), F.flowView(model(), 'VC')).join('\n'),
  'OK VC starts when T1 and T2 are all done.\nT1 and T2 depend on it. Start: VC is done; Interlock: VC is not running.');

run('mergeFollowers keeps flows that wait differently apart',
  () => F.mergeFollowers(F.flowView(model(), 'T1').followers).map(g => g.codes.join('+')).join(' | '),
  'OK VC | T2');

// ---- Editing the sheets ------------------------------------------------------------------------------

const rowsText = rows => rows.map(r => r.row + ':' + r.orig + ':' + r.cells.join('|')).join(' / ');
const sheets = () => ({
  flows: [{ row: 2, orig: 2, cells: ['VC', 'Transfer', '', '', ''] }, { row: 3, orig: 3, cells: ['T1', 'Load', '', '', ''] }],
  relations: [
    { row: 2, orig: 2, cells: ['', 'VC', 'Done', 'ON', 'T1', 'Start', ''] },
    { row: 3, orig: 3, cells: ['', 'T1', 'Done', 'ON', 'VC', 'Start', ''] },
    { row: 4, orig: 4, cells: ['', 'External', 'Auto', 'ON', 'VC,T1', 'Interlock', ''] }],
  cases: []
});

run('codeFromName makes a variable name',
  () => ['Station 1', 'T-2', '3Axis', 'VC'].map(F.codeFromName).join(' '),
  'OK Station_1 T_2 F_3Axis VC');

run('addFlows appends new rows, fills Diagram only when the code differs, skips existing codes',
  () => rowsText(F.addFlows(sheets(), [{ name: 'VC' }, { name: 'Station 2', description: 'Unload' }, { name: 'T3' }]).flows.slice(2)),
  'OK 4:0:Station_2|Unload|||Station 2| / 5:0:T3|T3||||');

run('diagramsToAdd lists Macro diagrams not yet flows',
  () => F.diagramsToAdd(sheets(), [
    { id: '1', name: 'VC', diagramType: 'Macro' }, { id: '2', name: 'T2' }, { id: '3', name: 'Alarm', diagramType: 'Sub' }, { id: '4', name: 'Main', diagramType: 'Main' }
  ]).map(d => d.name).join(' '),
  'OK T2 Main');

run('removeFlow drops its rows and takes it out of targets',
  () => rowsText(F.removeFlow(sheets(), 'T1').relations) + ' # ' + F.removeFlow(sheets(), 'T1').flows.length,
  'OK 4:4:|External|Auto|ON|VC|Interlock| # 1');

run('removeTargets: a row left without targets goes',
  () => rowsText(F.removeTargets(sheets(), [2, 4], ['T1']).relations),
  'OK 3:3:|T1|Done|ON|VC|Start| / 4:4:|External|Auto|ON|VC|Interlock|');

run('addRelation: normal case is blank; a new case is added to Cases after the normal one',
  () => {
    const one = F.addRelation(sheets(), { case: 'Normal', source: 'VC', signal: 'Busy', on: false, targets: ['T1', 'T1'], var: 'Interlock', comment: ' x ' }, 'Normal');
    const two = F.addRelation(sheets(), { case: 'Manual', source: 'External', signal: 'HMI_Go', on: true, targets: ['VC'], var: 'Start', comment: '' }, 'Normal');
    return rowsText(one.relations.slice(3)) + ' # ' + rowsText(two.relations.slice(3)) + ' # ' + rowsText(two.cases);
  },
  'OK 5:0:|VC|Busy|OFF|T1|Interlock|x # 5:0:Manual|External|HMI_Go|ON|VC|Start| # 2:0:Normal|| / 3:0:Manual||');

run('addCase / removeCase / updateFlow',
  () => {
    let s = F.addCase(sheets(), 'Normal', 'auto', '', 'Normal');
    s = F.addCase(s, 'normal', '', '', 'Normal');
    s = F.addCase(s, 'FirstRun', 'after power on', 'homed', 'Normal');
    s = F.removeCase(s, 'Normal');
    s = F.updateFlow(s, 'vc', { name: 'Transfer car', task: 'moves', comment: '', diagram: 'VC_Main' });
    return rowsText(s.cases) + ' # ' + rowsText(s.flows.slice(0, 1));
  },
  'OK 3:0:FirstRun|after power on|homed # 2:2:VC|Transfer car|moves||VC_Main|');

run('mergeFollowers keeps the rows of every flow of a group',
  () => F.mergeFollowers(F.flowView(model(), 'VC').followers).map(g => g.linkRows.map(r => r.join(',')).join(';')).join(' | '),
  'OK 2;5');

// ---- Groups ------------------------------------------------------------------------------------------

function grouped() {
  const m = model();
  const groupOf = { VC: 'Transfer', T1: 'Stations' };
  m.flows.forEach(f => { f.group = groupOf[f.code] || ''; });
  return m;
}

run('groupList: groups in sheet order, flows without a group last; none when nobody has a group',
  () => F.groupList(grouped()).map(g => (g.name || '-') + ':' + g.codes.join(',')).join(' ') + ' # ' + F.groupList(model()).length,
  'OK Transfer:VC Stations:T1 -:T2 # 0');

run('groupLinks: what crosses the border of a group',
  () => {
    const links = F.groupLinks(grouped(), 'Stations');
    const show = l => l.source + '.' + l.signal + (l.on ? '' : '/off') + '>' + l.var + ':' + l.targets.join(',');
    return ['in ' + links.incoming.map(show).join(' '), 'out ' + links.outgoing.map(show).join(' '),
      'ext ' + links.external.map(show).join(' '), 'inside ' + links.internal].join(' | ');
  },
  'OK in VC.Done>Start:T1 VC.Busy/off>Interlock:T1 | out T1.Done>Start:VC T1.M1>Interlock:T2 | ext External.Auto_First>Start:T1 External.Ready>Start:T1 External.HMI_Stop>Skip:T1 | inside 0');

run('renameGroup / addFlows with a group / updateFlow keeps the group column',
  () => {
    let s = F.addFlows(sheets(), [{ name: 'T3' }], 'Stations');
    s = F.renameGroup(s, 'stations', 'Unload area');
    s = F.updateFlow(s, 'VC', { name: 'Transfer', task: '', comment: '', diagram: '', group: 'Transfer' });
    return rowsText(s.flows);
  },
  'OK 2:2:VC|Transfer||||Transfer / 3:3:T1|Load||| / 4:0:T3|T3||||Unload area');

run('mergeGroupLinks: same signal to the same flows from several sources is one line',
  () => {
    const m = grouped();
    m.flows.find(f => f.code === 'T2').group = 'Stations';
    return F.mergeGroupLinks(F.groupLinks(m, 'Stations').outgoing).map(l => l.sources.join('+') + ' ' + l.predicate + ' > ' + l.var + ':' + l.targets.join(',') + ' @' + l.rows.join(',')).join(' | ');
  },
  'OK T1+T2 are all done > Start:VC @3,4');

run('setGroups sets the named flows only',
  () => rowsText(F.setGroups(sheets(), { vc: 'Transfer', T1: '' }).flows),
  'OK 2:2:VC|Transfer||||Transfer / 3:3:T1|Load|||');

// ---- Whole machine -----------------------------------------------------------------------------------

function chain() {
  const flow = (code, row) => ({ code, name: code, task: '', diagram: '', comment: '', row });
  return {
    // Sheet order on purpose not the chain order.
    flows: [flow('FL3', 2), flow('FL1', 3), flow('FL4', 4), flow('FL2', 5)],
    relations: [
      rel(2, 'Normal', 'FL1', 'Done', true, ['FL2'], 'Start'),
      rel(3, 'Normal', 'FL2', 'Done', true, ['FL3'], 'Start'),
      rel(4, 'Normal', 'FL3', 'Done', true, ['FL4'], 'Start'),
      rel(5, 'Normal', 'FL3', 'Busy', false, ['FL1'], 'Interlock'),
      rel(6, 'Normal', 'FL1', 'M1', true, ['FL2'], 'Interlock'),
    ],
    cases: [], normalCase: 'Normal', flowSignals: [], externalSignals: []
  };
}

run('overview: a chain is laid out left to right; one wire per pair; Interlock pointing back is a back wire',
  () => {
    const ov = F.overview(chain());
    return ov.layers.map(l => l.join(',')).join(' > ') + ' # '
      + ov.edges.map(e => e.source + '-' + e.target + ':' + e.vars.join('+') + (e.back ? ':back' : '')).join(' ');
  },
  'OK FL1 > FL2 > FL3 > FL4 # FL1-FL2:Start+Interlock FL2-FL3:Start FL3-FL4:Start FL3-FL1:Interlock:back');

run('overview: a wait cycle is cut so the flow that gathers the others sits on their right, and still drawn',
  () => {
    const ov = F.overview(model());
    return ov.layers.map(l => l.join(',')).join(' > ') + ' # ' + ov.edges.filter(e => e.back).map(e => e.source + '-' + e.target).join(' ');
  },
  'OK T1,T2 > VC # VC-T1 VC-T2 T1-T2');

run('overview: a flow that gathers several flows sits right of all of them, even inside a wait cycle',
  () => {
    const flow = (code, group) => ({ code, name: code, task: '', diagram: '', comment: '', row: 2, group });
    const m = {
      flows: [flow('Aligment', 'Inspection'), flow('DiameterMeasure', 'Inspection'), flow('RunoutMeasure', 'Inspection'),
        flow('Weighing', 'Inspection'), flow('TransferShaft', 'Inspection'), flow('InFeed', 'InFeed'), flow('SeparateShaft', 'InFeed'), flow('RejectNG', 'InFeed')],
      relations: [
        rel(2, 'Normal', 'Aligment', 'Done', true, ['TransferShaft'], 'Start'),
        rel(3, 'Normal', 'DiameterMeasure', 'Done', true, ['TransferShaft'], 'Start'),
        rel(4, 'Normal', 'RunoutMeasure', 'Done', true, ['TransferShaft'], 'Start'),
        rel(5, 'Normal', 'Weighing', 'Done', true, ['TransferShaft'], 'Start'),
        rel(6, 'Normal', 'TransferShaft', 'Done', true, ['Aligment', 'DiameterMeasure'], 'Start'),
        rel(7, 'Normal', 'InFeed', 'Done', true, ['SeparateShaft'], 'Start'),
        rel(8, 'Normal', 'SeparateShaft', 'Done', true, ['RejectNG'], 'Start'),
      ],
      cases: [], normalCase: 'Normal', flowSignals: [], externalSignals: []
    };
    return F.overview(m).layers.map(l => l.join(',')).join(' > ');
  },
  'OK Aligment,DiameterMeasure,RunoutMeasure,Weighing,InFeed > TransferShaft,SeparateShaft > RejectNG');

run('overview: a flow that waits on nothing sits just left of the flow that waits on it',
  () => {
    const flow = code => ({ code, name: code, task: '', diagram: '', comment: '', row: 2 });
    const m = {
      flows: ['A', 'B', 'C', 'D', 'X'].map(flow),
      relations: [
        rel(2, 'Normal', 'A', 'Done', true, ['B'], 'Start'),
        rel(3, 'Normal', 'B', 'Done', true, ['C'], 'Start'),
        rel(4, 'Normal', 'C', 'Done', true, ['D'], 'Start'),
        rel(5, 'Normal', 'X', 'Done', true, ['D'], 'Start'),
      ],
      cases: [], normalCase: 'Normal', flowSignals: [], externalSignals: []
    };
    return F.overview(m).layers.map(l => l.join(',')).join(' > ');
  },
  'OK A > B > C,X > D');
