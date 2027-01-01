// Step addresses from the flow variable (docs/DESIGN_FLOW_STRUCT.md): Word mode uses bit n-1 of
// <FlowVar>.ActiveWord / .CompleteWord (DWord, at most 32 steps), Numeric mode uses <FlowVar>.StepNo.
// The Flows sheet (project.flowLinks) says which flow variable drives which diagram.
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console, GrafcetStudioInterop: { registerBridge() {} }, GrafcetStudioStructNesting: { flattenSignals: () => [] } };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/core/utils.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/codegen/payload.js'), 'utf8') + '\nthis.P = GrafcetStudioCodegenPayload;', sandbox);
const P = sandbox.P.api;

const step = (id, number) => ({ id, number, label: 'S' + number, initial: number === 1, actions: [] });
function context(mode, links, steps, members) {
  const diagrams = [{ id: 'd1', name: 'Transfer Shaft', mode: 'Auto', unitId: 'u1', diagramType: 'Macro', addressMode: mode, baseMr: 'MR100', activeWord: 'DM0', completeWord: 'DM100' }];
  const variables = [{ id: 'v1', label: 'TransferShaft', format: 'Flow', dataType: 'Flow', kind: 'struct', signalAddresses: members || {} }];
  const project = { id: 'p', name: 'P', units: [{ id: 'u1', name: 'Unit1' }], diagrams, devices: [], variables: { imported: variables, user: [] }, flowLinks: links };
  return {
    project,
    ensureProjectVariables: () => project.variables,
    loadDiagramData: () => ({ state: { steps: steps || [step('a', 1), step('b', 17), step('c', 32)], transitions: [], connections: [] } }),
    getAssets: () => ({ deviceLibraryPath: '', templateRootPath: '', outputPath: '' }),
  };
}
const linked = [{ code: 'TransferShaft', diagram: 'transfer shaft' }];
const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};
const addresses = payload => payload.flows[0].steps.map(s => s.execAddress + '/' + s.doneAddress).join(' ');

run('Keyence word mode: bit n-1 of one DWord member, step 17 stays in the same member',
  () => addresses(P.buildCSharpUnitPayload(context('word', linked), 'Keyence', 'u1')),
  'OK TransferShaft.ActiveWord.0/TransferShaft.CompleteWord.0 TransferShaft.ActiveWord.16/TransferShaft.CompleteWord.16 TransferShaft.ActiveWord.31/TransferShaft.CompleteWord.31');

run('Siemens word mode: symbolic bit slices',
  () => P.buildCSharpUnitPayload(context('word', linked), 'siemens-lad', 'u1').flows[0].steps[1].execAddress,
  'OK "TransferShaft".ActiveWord.%X16');

run('payload carries the flow variable and the step tags for the C# side', () => {
  const flow = P.buildCSharpUnitPayload(context('word', linked), 'Keyence', 'u1').flows[0];
  return [flow.flowVariable && flow.flowVariable.label, flow.diagram.activeWordTag, flow.diagram.completeWordTag, flow.diagram.activeWord].join('|');
}, 'OK TransferShaft|TransferShaft.ActiveWord|TransferShaft.CompleteWord|');

run('payload carries the last step mark', () =>
  P.buildCSharpUnitPayload(context('word', linked, [step('a', 1), Object.assign(step('b', 2), { last: true })]), 'Keyence', 'u1').flows[0].steps.map(s => s.last).join(' '),
  'OK false true');

run('numeric mode: the step register is StepNo',
  () => P.buildCSharpUnitPayload(context('numeric', linked, [step('a', 1), step('b', 2)]), 'Keyence', 'u1').flows[0].diagram.activeWordTag,
  'OK TransferShaft.StepNo');

run('word mode without a flow variable is an error',
  () => addresses(P.buildCSharpUnitPayload(context('word', []), 'Keyence', 'u1')),
  /^ERR Diagram "Transfer Shaft" uses Word step mode but has no flow variable/);

run('numeric mode without a flow variable is an error',
  () => addresses(P.buildCSharpUnitPayload(context('numeric', [], [step('a', 1)]), 'Keyence', 'u1')),
  /^ERR Diagram "Transfer Shaft" uses Numeric step mode but has no flow variable/);

run('word mode: more than 32 steps is an error',
  () => addresses(P.buildCSharpUnitPayload(context('word', linked, [step('a', 1), step('b', 33)]), 'Keyence', 'u1')),
  /^ERR .*step.number > 32/);

run('bool mode needs no flow variable and keeps the base address',
  () => addresses(P.buildCSharpUnitPayload(context('bool', [], [step('a', 1)]), 'Keyence', 'u1')),
  'OK MR100/MR101');

run('flowVariableName matches the diagram name without case', () =>
  [P.flowVariableName({ flowLinks: linked }, { name: 'TRANSFER SHAFT' }), P.flowVariableName({ flowLinks: linked }, { name: 'Other' }), P.flowVariableName(null, { name: 'x' })].join(','),
  'OK TransferShaft,,');

// A member given an address or label on the Flow sheet is used as it is (Aligment.ActiveWord = st_alg.SqIn.StepIN).
const mapped = { ActiveWord: 'st_alg.SqIn.StepIN', CompleteWord: 'st_alg.SqOut.StepOut' };

run('Keyence word mode: a member mapped to a label uses that label',
  () => addresses(P.buildCSharpUnitPayload(context('word', linked, null, mapped), 'Keyence', 'u1')),
  'OK st_alg.SqIn.StepIN.0/st_alg.SqOut.StepOut.0 st_alg.SqIn.StepIN.16/st_alg.SqOut.StepOut.16 st_alg.SqIn.StepIN.31/st_alg.SqOut.StepOut.31');

run('the step tags for the C# side follow the mapping too', () => {
  const flow = P.buildCSharpUnitPayload(context('word', linked, null, mapped), 'Keyence', 'u1').flows[0];
  return [flow.diagram.activeWordTag, flow.diagram.completeWordTag].join('|');
}, 'OK st_alg.SqIn.StepIN|st_alg.SqOut.StepOut');

run('Siemens word mode: a mapped label becomes a symbolic bit slice',
  () => P.buildCSharpUnitPayload(context('word', linked, null, mapped), 'siemens-lad', 'u1').flows[0].steps[1].execAddress,
  'OK "st_alg".SqIn.StepIN.%X16');

run('only the mapped member changes; an empty member stays Variable.Member',
  () => addresses(P.buildCSharpUnitPayload(context('word', linked, [step('a', 1)], { ActiveWord: 'st_alg.SqIn.StepIN', CompleteWord: '' }), 'Keyence', 'u1')),
  'OK st_alg.SqIn.StepIN.0/TransferShaft.CompleteWord.0');

run('Keyence word mode: a raw 16-bit device carries bits 16-31 into the next word',
  () => addresses(P.buildCSharpUnitPayload(context('word', linked, null, { ActiveWord: 'DM100', CompleteWord: 'DM200' }), 'Keyence', 'u1')),
  'OK DM100.0/DM200.0 DM101.0/DM201.0 DM101.15/DM201.15');

run('numeric mode: a mapped StepNo is the step register',
  () => P.buildCSharpUnitPayload(context('numeric', linked, [step('a', 1), step('b', 2)], { StepNo: 'st_alg.StepNo' }), 'Keyence', 'u1').flows[0].diagram.activeWordTag,
  'OK st_alg.StepNo');

run('flowVariable finds the variable without case and reads its mapping', () => {
  const ref = P.flowVariable(context('word', linked, null, mapped).project, { name: 'TRANSFER SHAFT' });
  return [ref.name, P.flowMemberTag(ref, 'ActiveWord'), P.flowMemberTag(ref, 'StepNo'), P.flowVariable({ flowLinks: [] }, { name: 'x' })].join('|');
}, 'OK TransferShaft|st_alg.SqIn.StepIN|TransferShaft.StepNo|');

// Steps where the diagram branches (the Keyence step code cannot follow them yet, FlowBranchChecker warns).
const branches = (links, bars) => {
  const ids = [...new Set(links.flatMap(l => l.split('>')))];
  const c = context('word', linked);
  c.loadDiagramData = () => ({ state: {
    steps: ids.filter(id => id[0] === 'S').map((id, i) => step(id, i + 1)), transitions: ids.filter(id => id[0] === 'T').map(id => ({ id, condition: '' })),
    parallels: (bars || []).map(id => ({ id })), connections: links.map(l => ({ from: l.split('>')[0], to: l.split('>')[1] })) } });
  return P.buildCSharpUnitPayload(c, 'Keyence', 'u1').flows[0].branchStepIds.join(' ');
};
run('a straight flow with a loop back has no branch', () => branches(['S1>T1', 'T1>S2', 'S2>T2', 'T2>S1']), 'OK ');
run('OR: the step with two ways out', () => branches(['S1>T1', 'T1>S2', 'S2>T2', 'S2>T3', 'T2>S3', 'T3>S4', 'S3>T4', 'S4>T5', 'T4>S5', 'T5>S5']), 'OK S2');
run('AND: the steps before the split and before the join', () => branches(['S1>T1', 'T1>B1', 'B1>S2', 'B1>S3', 'S2>B2', 'S3>B2', 'B2>T2', 'T2>S4'], ['B1', 'B2']), 'OK S1 S2 S3');
run('AND drawn without bars', () => branches(['S1>T1', 'T1>S2', 'T1>S3', 'S2>T2', 'S3>T2', 'T2>S4']), 'OK S1 S2 S3');
