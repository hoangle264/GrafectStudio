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

const rel = (row, kase, source, signal, on, targets, v, comment, orGroup) => ({
  case: kase, source, external: source === 'External', signal, on, targets, var: v, comment: comment || '', row, orGroup: orGroup || ''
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
      rel(8, 'Stop feeding', 'External', 'HMI_Stop', false, ['T1'], 'Interlock'), // Interlock ignores the case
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

run('flowView T1: Start groups OR, normal first; interlock sets; no skip',
  () => {
    const v = F.flowView(model(), 't1');
    return [v.flow.code,
      v.start.map(g => g.case + ':' + g.sets.map(s => s.conditions.map(c => c.phrase).join('|')).join('&')).join(' / '),
      v.interlock.map(s => s.conditions.map(c => c.phrase + ' (' + c.signalComment + ')').join('|')).join('&'),
      String(v.skip)].join(' | ');
  },
  'OK T1 | Normal:VC is done / First run:Auto_First is ON&Ready is ON | VC is not running ()&HMI_Stop is OFF (Stop feeding) | undefined');

// T3.Start = (VC.Done OR HMI_Bypass_VC) AND (T1.Done OR T2.Done) AND X_CoSP_T3, or in case First run Auto_First
// (docs/DESIGN_FLOW_RELATIONS_V2.md 2.1); its Interlock ORs two rows too.
function orModel() {
  const m = model();
  m.flows.push({ code: 'T3', name: 'Camera', task: '', diagram: '', comment: '', row: 5 });
  m.externalSignals.push({ name: 'HMI_Bypass_VC', dataType: 'Bool', address: '', comment: '', declared: true },
    { name: 'X_CoSP_T3', dataType: 'Bool', address: '', comment: '', declared: true });
  m.relations.push(
    rel(20, 'Normal', 'VC', 'Done', true, ['T3'], 'Start', '', 'G1'),
    rel(21, 'Normal', 'External', 'HMI_Bypass_VC', true, ['T3'], 'Start', '', 'G1'),
    rel(22, 'Normal', 'T1', 'Done', true, ['T3'], 'Start', '', 'g2 '),
    rel(23, 'Normal', 'T2', 'Done', true, ['T3'], 'Start', '', 'G2'),
    rel(24, 'Normal', 'External', 'X_CoSP_T3', true, ['T3'], 'Start'),
    rel(25, 'First run', 'External', 'Auto_First', true, ['T3'], 'Start'),
    rel(26, 'Normal', 'VC', 'Busy', false, ['T3'], 'Interlock', '', 'G1'),
    rel(27, 'Normal', 'T2', 'M1', true, ['T3'], 'Interlock', '', 'G1'),
    rel(28, 'Normal', 'T1', 'Busy', false, ['T3'], 'Interlock'));
  return m;
}

run('flowView: rows with the same OrGroup form one set (case and spaces ignored), a blank one stands alone',
  () => {
    const v = F.flowView(orModel(), 'T3');
    const sets = list => list.map(s => (s.group || '-') + '[' + s.conditions.map(c => c.row).join(',') + ']').join(' ');
    return v.start.map(g => g.case + ': ' + sets(g.sets)).join(' / ') + ' | ' + sets(v.interlock);
  },
  'OK Normal: G1[20,21] g2[22,23] -[24] / First run: -[25] | G1[26,27] -[28]');

run('logic: an OR group of several rows goes in brackets',
  () => F.logic(F.flowView(orModel(), 'T3')).join(' | '),
  'OK T3.Start = ((VC.Done OR HMI_Bypass_VC) AND (T1.Done OR T2.Done) AND X_CoSP_T3) OR Auto_First'
  + ' | T3.Interlock = (NOT VC.Busy OR T2.M1) AND NOT T1.Busy');

run('logic: a lone OR group needs no brackets',
  () => {
    const m = model();
    m.relations = [rel(2, 'Normal', 'T1', 'Done', true, ['VC'], 'Start', '', 'G1'), rel(3, 'Normal', 'T2', 'Done', true, ['VC'], 'Start', '', 'G1')];
    return F.logic(F.flowView(m, 'VC')).join(' | ');
  },
  'OK VC.Start = T1.Done OR T2.Done');

run('describe: OR groups read "(… or …)"',
  () => F.describe(orModel(), F.flowView(orModel(), 'T3')).slice(0, 2).join('\n'),
  'OK T3 starts when (VC (Transfer) is done or HMI_Bypass_VC is ON), (T1 (Load) is done or T2 (Assemble) is done) and X_CoSP_T3 is ON;'
  + ' or in case First run: Auto_First is ON.\nIt may only run while (VC (Transfer) is not running or T2 (Assemble) has reached M1) and T1 (Load) is not running.');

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
  + 'It may only run while VC (Transfer) is not running and HMI_Stop is OFF.\n'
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
  'OK T1.Start = VC.Done OR (Auto_First AND Ready) | T1.Interlock = NOT VC.Busy AND NOT HMI_Stop');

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
  () => F.mergeConditions(F.flowView(model(), 'VC').start[0].sets.map(s => s.conditions[0])).map(m => m.sources.join('+') + ' ' + m.predicate + ' @' + m.rows.join(',')).join(' | '),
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
  'OK 5:0:|VC|Busy|OFF|T1|Interlock|x|| # 5:0:Manual|External|HMI_Go|ON|VC|Start||| # 2:0:Normal|| / 3:0:Manual||');

run('editCondition: a row of one flow changes in place, keeping cells whose meaning is the same',
  () => {
    const s = { flows: [], cases: [], relations: [
      { row: 2, orig: 2, cells: ['', 'Ngoài', 'Auto', '', 'VC', 'Start', 'c'] }] };
    const same = F.editCondition(s, 2, 'vc', { source: 'External', signal: 'Auto', on: true, orGroup: '', comment: 'c' });
    const changed = F.editCondition(s, 2, 'VC', { on: false, orGroup: ' G1 ' });
    return rowsText(same.relations) + ' # ' + rowsText(changed.relations);
  },
  'OK 2:2:|Ngoài|Auto||VC|Start|c|| # 2:2:|Ngoài|Auto|OFF|VC|Start|c|G1|');

run('editCondition: a row shared with other flows is split, they keep it as it was',
  () => rowsText(F.editCondition(sheets(), 4, 'T1', { signal: 'Auto2', orGroup: 'G2' }).relations.slice(2)),
  'OK 4:4:|External|Auto|ON|VC|Interlock| / 5:0:|External|Auto2|ON|T1|Interlock||G2|');

run('setOrGroup: every row of the group, then Split into AND clears it',
  () => {
    const grouped = F.setOrGroup(sheets(), [2, 4], 'T1', 'G1');
    const split = F.setOrGroup(grouped, [2, 5], 'T1', '');
    return rowsText(grouped.relations) + ' # ' + rowsText(split.relations.filter(r => r.row === 2 || r.row === 5));
  },
  'OK 2:2:|VC|Done|ON|T1|Start||G1| / 3:3:|T1|Done|ON|VC|Start| / 4:4:|External|Auto|ON|VC|Interlock| / 5:0:|External|Auto|ON|T1|Interlock||G1|'
  + ' # 2:2:|VC|Done|ON|T1|Start||| / 5:0:|External|Auto|ON|T1|Interlock|||');

run('addRelation writes OrGroup in column H',
  () => rowsText(F.addRelation(sheets(), { case: '', source: 'T1', signal: 'Done', on: true, targets: ['VC'], var: 'Start', comment: '', orGroup: ' G1 ' }, 'Normal').relations.slice(3)),
  'OK 5:0:|T1|Done|ON|VC|Start||G1|');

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
  'OK in VC.Done>Start:T1 VC.Busy/off>Interlock:T1 | out T1.Done>Start:VC T1.M1>Interlock:T2 | ext External.Auto_First>Start:T1 External.Ready>Start:T1 External.HMI_Stop/off>Interlock:T1 | inside 0');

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

// ---- Wait points (docs/DESIGN_FLOW_RELATIONS_V2.md, section 5) -------------------------------------------

function waitModel() {
  const m = model();
  m.flows.push({ code: 'T3', name: 'Place', task: '', diagram: '', comment: '', row: 5 });
  m.relations.push(
    Object.assign(rel(10, 'Normal', 'T2', 'S2.Done', true, ['T3'], 'Wait', 'part put down'), { step: 2 }),
    Object.assign(rel(11, 'Normal', 'External', 'Ready', true, ['T3'], 'Wait', '', 'G1'), { step: 2 }),
    Object.assign(rel(12, 'Normal', 'T1', 'S1.Done', true, ['T3'], 'Wait', '', 'G1'), { step: 2 }),
    Object.assign(rel(13, 'Normal', 'T1', 'S4.Done', true, ['T3'], 'Wait'), { step: 1 }));
  return m;
}

run('wait points: one per step, OR groups inside, logic and words',
  () => {
    const v = F.flowView(waitModel(), 'T3');
    return v.waits.map(w => w.step + ':' + w.sets.map(s => s.conditions.map(c => c.row).join('+')).join(',')).join(' ')
      + ' # ' + F.logic(v).join(' / ') + ' # ' + F.describe(waitModel(), v).slice(1, 3).join(' ');
  },
  'OK 1:13 2:10,11+12 # T3.Wait[S1] = T1.S4.Done / T3.Wait[S2] = T2.S2.Done AND (Ready OR T1.S1.Done)'
  + ' # At step 1 it waits until T1 (Load) has finished step 4. At step 2 it waits until T2 (Assemble) has finished step 2 and (Ready is ON or T1 (Load) has finished step 1).');

run('wait points: the source shows its step signal as an output, the follower waits at its step',
  () => {
    const v = F.flowView(waitModel(), 'T2');
    return v.outputs.join(',') + ' # ' + F.describe(waitModel(), v).slice(-1)[0] + ' # ' + F.stepOfSignal(' s12.done ') + F.stepOfSignal('Done');
  },
  'OK Done,S2.Done # T3 (Place) depends on it. Wait at step 2: T2 has finished step 2. # 120');

const waitSteps = () => ({
  T1: { diagram: 'T1', mode: 'numeric', register: 'T1.StepNo', steps: [{ number: 1, label: 'Pick', value: 10, done: '' }] },
  T2: { diagram: 'Station2', mode: 'word', register: '', steps: [1, 2].map(n => ({ number: n, label: '', value: n * 10, done: 'T2.CompleteWord.' + (n - 1) })) },
  T3: { diagram: 'T3', mode: 'word', register: '', steps: [{ number: 2, label: 'Wait for the part', value: 20, done: 'T3.CompleteWord.1' }] },
});

run('stepFindings: a step missing from the diagram (17), S<n>.Done of a Numeric flow (18)',
  () => F.stepFindings(waitModel(), waitSteps()).map(i => i.severity[0] + i.check + '@' + i.sheet + i.row + ' ' + i.message).join(' | '),
  'OK w18@Relations12 T1 runs in Numeric step mode: "has finished step 1" is read as T1.StepNo > 10, which is wrong once T1 goes back to an earlier step.'
  + ' | e17@Relations13 Wait of T3 at step 1: diagram "T3" has no step 1. | e17@Relations13 T1.S4.Done: diagram "T1" has no step 4.');

run('stepFindings: a flow without a diagram is reported once, on the Flows sheet',
  () => F.stepFindings(waitModel(), {}).map(i => i.severity[0] + i.check + '@' + i.sheet + i.row + ':' + i.flows.join(',')).join(' | '),
  'OK w17@Flows5:T3 | w17@Flows4:T2 | w17@Flows3:T1');

run('stepDoneAddress: the done bit, or the Numeric register past the step value',
  () => [F.stepDoneAddress(waitSteps().T2, 2), F.stepDoneAddress(waitSteps().T1, 1), F.stepDoneAddress(waitSteps().T1, 3), F.stepDoneAddress(null, 1)].join(' | '),
  'OK T2.CompleteWord.1 | T1.StepNo > 10 |  | ');

run('addRelation / editCondition: Wait writes its step in column I and ignores the case',
  () => {
    const added = F.addRelation(sheets(), { case: 'Manual', source: 'T1', signal: 'S2.Done', on: true, targets: ['VC'], var: 'Wait', comment: '', step: 3 }, 'Normal');
    const moved = F.editCondition(added, 5, 'VC', { step: 4 });
    return rowsText(added.relations.slice(3)) + ' # ' + added.cases.length + ' # ' + rowsText(moved.relations.slice(3));
  },
  'OK 5:0:|T1|S2.Done|ON|VC|Wait|||3 # 0 # 5:0:|T1|S2.Done|ON|VC|Wait|||4');

run('diagramMarks: the waiting flow marks its steps, the source marks the steps others wait for',
  () => {
    const m = waitModel();
    const t3 = F.diagramMarks(m, 'T3');
    const t1 = F.diagramMarks(m, 'T1');
    const t2 = F.diagramMarks(m, 'T2');
    return t3.waits.map(w => w.step + ':' + w.text).join(' | ') + ' # ' + t3.waitedOn.length
      + ' # ' + t1.waitedOn.map(w => w.step + ':' + w.text + ' / ' + w.title).join(' | ') + ' # ' + t1.waits.length
      + ' # ' + t2.waitedOn.map(w => w.step + ':' + w.text).join(' | ')
      + ' # ' + t3.waits[1].title.split('\n')[0] + ' # ' + JSON.stringify(F.diagramMarks(m, 'Nope'));
  },
  'OK 1:wait T1.S4.Done | 2:wait T2.S2.Done AND (Ready OR T1.S1.Done) # 0'
  + ' # 1:T3 waits for this step / T3 waits at its step 2 until T1 has finished step 1. | 4:T3 waits for this step / T3 waits at its step 1 until T1 has finished step 4. # 0'
  + ' # 2:T3 waits for this step # T3.Wait[S2] = T2.S2.Done AND (Ready OR T1.S1.Done) # {"waits":[],"waitedOn":[]}');

run('boxSets: lone conditions with the same signal and level share one box; OR sets, groups and external signals do not',
  () => {
    const set = (signal, on, group, external, n) => ({ group: group || '', conditions: Array.from({ length: n || 1 }, () => ({ signal, on, external: !!external })) });
    return F.boxSets([
      set('Done', true), set('Busy', false), set('done', true), set('Done', false), set('Done', true, 'G1'),
      set('Ready', true, '', true), set('Ready', true, '', true), set('Done', true, '', false, 2), set('Done', true),
    ]).map(b => (b.key || '-') + ':' + b.sets.length).join(' ');
  },
  'OK done|on:3 -:1 -:1 -:1 -:1 -:1 -:1');

run('filterFlows: code, name or group, without letter case or accents; an empty text keeps every flow',
  () => {
    const m = { flows: [{ code: 'FL1', name: 'Kẹp phôi', group: 'Trạm Đầu' }, { code: 'FL2', name: 'Drill', group: '' }, { code: 'K3', name: '' }] };
    return ['kep', 'KẸP', 'tram dau', 'fl', ' k3 ', '', 'zz'].map(t => F.filterFlows(m, t).map(f => f.code).join(',')).join(' | ');
  },
  'OK FL1 | FL1 | FL1 | FL1,FL2 | K3 | FL1,FL2,K3 | ');

run('withoutTargets: takes single targets out, drops a row left without one, leaves the model itself alone',
  () => {
    const m = model();
    const before = JSON.stringify(m);
    const left = F.withoutTargets(m, (row, target) => (row === 2 && target === 'T2') || row === 3);
    return left.relations.slice(0, 3).map(r => r.row + ':' + r.targets.join(',')).join(' ') + ' ' + left.relations.length + '/' + m.relations.length + ' ' + (JSON.stringify(m) === before);
  },
  'OK 2:T1 4:VC 5:T1,T2 7/8 true');
