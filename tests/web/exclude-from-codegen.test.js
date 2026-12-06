// Exclude from codegen: payload filtering and the errors for calls into excluded flows,
// reserved step addresses and units left with nothing to generate.
const fs = require('fs'), vm = require('vm'), path = require('path');
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console, GrafcetStudioInterop: { registerBridge() {} }, GrafcetStudioStructNesting: { flattenSignals: () => [] } };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/core/utils.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/codegen/payload.js'), 'utf8') + '\nthis.P = GrafcetStudioCodegenPayload;', sandbox);
const P = sandbox.P.api;

const step = (id, number, extra = {}) => ({ id, number, label: 'S' + number, initial: number === 1, actions: [], ...extra });
function project(opts = {}) {
  const diagrams = [
    { id: 'main', name: 'Main', mode: 'Auto', unitId: 'u1', diagramType: 'Macro', addressMode: 'bool', baseMr: 'MR100' },
    { id: 'sub', name: 'SubMove', mode: 'Auto', unitId: 'u1', diagramType: 'MacroStep', addressMode: 'bool', baseMr: 'MR200' },
    { id: 'wip', name: 'WipFlow', mode: 'Auto', unitId: 'u1', diagramType: 'Macro', addressMode: 'bool', baseMr: 'MR300' },
    { id: 'orch', name: 'Orch', mode: 'Auto', unitId: 'u2', diagramType: 'Macro', category: 'orchestrator', addressMode: 'bool', baseMr: 'MR100' },
    { id: 'u2flow', name: 'U2Flow', mode: 'Auto', unitId: 'u2', diagramType: 'MacroStep', addressMode: 'bool', baseMr: 'MR500' },
  ];
  (opts.exclude || []).forEach(id => { diagrams.find(d => d.id === id).excludeFromCodegen = true; });
  (opts.patch || []).forEach(([id, p]) => Object.assign(diagrams.find(d => d.id === id), p));
  const data = {
    main: [step('m0', 1), ...(opts.mainCallsSub === false ? [] : [step('m1', 2, { kind: 'macro', macroFlowId: 'sub' })])],
    sub: [step('s0', 1), step('s1', 2)],
    wip: [step('w0', 1), step('w0b', 1)],   // duplicate step number: invalid content (WIP)
    orch: [step('o0', 1), step('o1', 2, { kind: 'macro', macroFlowId: 'u2flow' })],
    u2flow: [step('x0', 1)],
  };
  return {
    project: { id: 'p', name: 'P', units: [{ id: 'u1', name: 'Unit1' }, { id: 'u2', name: 'Unit2' }], diagrams, devices: [], variables: { imported: [], user: [] }, flowLinks: opts.flowLinks || [] },
    loadDiagramData: id => ({ state: { steps: data[id], transitions: [], connections: [] } }),
    getAssets: () => ({ deviceLibraryPath: '', templateRootPath: '', outputPath: '' }),
  };
}
const flowIds = payload => payload.flows.map(f => f.id).join(',');
const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

run('baseline: WIP flow with bad steps fails today', () => flowIds(P.buildCSharpUnitPayload(project(), 'Keyence', 'u1')), /^ERR .*WipFlow/);
run('excluded WIP flow is left out, content not validated', () => flowIds(P.buildCSharpUnitPayload(project({ exclude: ['wip'] }), 'Keyence', 'u1')), 'OK main,sub');
run('(a) excluded MacroStep still called -> error', () => flowIds(P.buildCSharpUnitPayload(project({ exclude: ['wip', 'sub'] }), 'Keyence', 'u1')), /^ERR Flow "Main" \(S2\) calls flow "SubMove", which is excluded/);
run('(a) excluded MacroStep not called -> fine', () => flowIds(P.buildCSharpUnitPayload(project({ exclude: ['wip', 'sub'], mainCallsSub: false }), 'Keyence', 'u1')), 'OK main');
run('(b) excluded flow keeps its MR range', () => flowIds(P.buildCSharpUnitPayload(project({ exclude: ['wip'], patch: [['main', { baseMr: 'MR300' }]] }), 'Keyence', 'u1')), /^ERR MR range overlap .*WipFlow \(excluded from codegen\)/);
// The step register is the flow variable's StepNo, so an excluded flow still holds its flow variable.
const sharedFlowVar = [{ code: 'FL_Main', diagram: 'Main' }, { code: 'FL_Main', diagram: 'WipFlow' }];
run('(b) numeric register reserved', () => flowIds(P.buildCSharpUnitPayload(project({ exclude: ['wip'], flowLinks: sharedFlowVar, patch: [['wip', { addressMode: 'numeric' }], ['main', { addressMode: 'numeric' }]], mainCallsSub: false }), 'Keyence', 'u1')), /^ERR Flow variable FL_Main is linked to both "Main" and "WipFlow \(excluded from codegen\)"/);
run('(c) orchestrator calls excluded flow -> error', () => flowIds(P.buildCSharpUnitPayload(project({ exclude: ['u2flow'] }), 'Keyence', 'u2')), /^ERR Orchestrator flow "Orch" \(S2\) calls flow "U2Flow"/);
run('(d) unit with every flow excluded -> error', () => flowIds(P.buildCSharpUnitPayload(project({ exclude: ['orch', 'u2flow'] }), 'Keyence', 'u2')), 'ERR Unit "Unit2" has no flow to generate: every flow is excluded from codegen.');
run('(d) also before "No diagram selected"', () => flowIds(P.buildCSharpUnitPayload(project({ exclude: ['orch', 'u2flow'] }), 'Keyence', 'u2', [])), /^ERR Unit "Unit2" has no flow/);
run('picked ids: excluded id is ignored', () => flowIds(P.buildCSharpUnitPayload(project({ exclude: ['wip'] }), 'Keyence', 'u1', ['main', 'wip'])), 'OK main,sub');
run('project payload filters excluded', () => flowIds(P.buildCSharpProjectPayload(project({ exclude: ['wip'] }), 'Keyence')), 'OK main,sub,orch,u2flow');
run('project payload (d)', () => flowIds(P.buildCSharpProjectPayload(project({ exclude: ['wip', 'orch', 'u2flow'] }), 'Keyence')), /^ERR Unit "Unit2" has no flow/);
run('project payload (c)', () => flowIds(P.buildCSharpProjectPayload(project({ exclude: ['wip', 'u2flow'] }), 'Keyence')), /^ERR Orchestrator flow "Orch"/);
