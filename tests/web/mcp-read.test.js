// MCP read tools, page data (GrafcetStudioMcpRead, docs/DESIGN_MCP.md P3): what each tool shares, and what it never does.
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console, GrafcetStudioInterop: { registerBridge() {} } };
vm.createContext(sandbox);
['src/web/js/ai/contracts.js', 'src/web/js/ai/sanitizer.js', 'src/web/js/ai/mcp-read.js'].forEach(file =>
  vm.runInContext(fs.readFileSync(path.join(repo, file), 'utf8'), sandbox));
vm.runInContext('this.M = GrafcetStudioMcpRead;', sandbox);
const M = sandbox.M.api;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const project = {
  id: 'p1', name: 'Line 3', machineName: 'Press',
  plcConfig: { type: 'KV-8000', deviceCode: 3, ip: '192.168.0.10', port: 8501 },
  workbookLink: { path: 'C:\\Plant\\vars.xlsx', platform: 'Keyence', fileHash: 'h', projectHash: 'p', syncedAt: '' },
  units: [{ id: 'u1', name: 'Loader' }, { id: 'u2', name: 'Press' }],
  diagrams: [
    { id: 'd1', name: 'Pick', mode: 'Auto', unitId: 'u1', diagramType: 'Macro', addressMode: 'bool', boolAddressMode: 'linear', baseMr: 'MR100' },
    { id: 'd2', name: 'Place', mode: 'Auto', unitId: 'u1', diagramType: 'MacroStep', addressMode: 'word', activeWord: 'DM100' },
    { id: 'd3', name: 'Pick', mode: 'Auto', unitId: 'u2', diagramType: 'Macro', category: 'orchestrator', excludeFromCodegen: true }
  ],
  devices: [{ id: 't1', name: 'Cylinder', signals: [{ id: 's1', name: 'Fwd', dataType: 'BOOL', varType: 'Output', comment: 'extend', path: 'C:\\lib\\cyl.json' }] }],
  variables: {
    imported: [{ label: 'CY1', format: 'Cylinder', address: null, comment: 'Clamp cylinder' }],
    user: [{ label: 'Start_PB', format: 'BOOL', address: 'R000', comment: 'see C:\\docs\\io.pdf' }]
  },
  excelVars: [{ label: 'cy1', format: 'Cylinder' }, { label: 'Lamp', format: 'BOOL', address: 'R500' }],
  ioMapping: { physicalIOs: [{ id: 'io1', deviceTag: 'X0', plcAddress: 'R000', direction: 'Input' }], entries: [{ physicalIOId: 'io1', appVariable: 'Start_PB', status: 'mapped', matchScore: 1 }] }
};

run('summary counts', () => {
  const s = M.projectSummary(project, 'Keyence');
  const c = s.counts;
  return [s.name, s.plc, s.platform, s.workbookLinked, c.units, c.diagrams, c.macroDiagrams, c.macroStepDiagrams, c.orchestratorDiagrams, c.excludedFromCodegen, c.variables, c.ioPoints, c.ioPointsMapped].join(',');
}, 'OK Line 3,KV-8000,Keyence,true,2,3,2,1,1,1,3,1,1');
run('summary has no workbook path', () => JSON.stringify(M.projectSummary(project, 'Keyence')).indexOf('Plant') < 0, 'OK true');

run('plc config leaves out IP and port', () => {
  const json = JSON.stringify(M.plcConfig(project, 'Keyence'));
  return [json.indexOf('192.168') < 0, json.indexOf('8501') < 0, json.indexOf('KV-8000') >= 0].join(',');
}, 'OK true,true,true');
run('plc config address modes', () => M.plcConfig(project, '').diagrams.map(d => [d.name, d.addressMode, d.baseMr || d.activeWord || ''].join(':')).join(' '),
  'OK Pick:bool:MR100 Place:word:DM100 Pick:bool:');

run('units with diagram counts', () => M.units(project).map(u => u.name + '=' + u.diagramCount).join(' '), 'OK Loader=2 Press=1');
run('diagrams of one unit, with type', () => M.diagrams(project, { unitId: 'u1' }).map(d => d.name + ':' + d.diagramType).join(' '), 'OK Pick:Macro Place:MacroStep');
run('diagram keeps exclude flag and category', () => { const d = M.diagrams(project)[2]; return d.category + ',' + d.excludeFromCodegen; }, 'OK orchestrator,true');

run('find diagram by id', () => M.findDiagram(project, 'd2').name, 'OK Place');
run('find diagram by unique name', () => M.findDiagram(project, 'place').id, 'OK d2');
run('ambiguous name asks for the id', () => M.findDiagram(project, 'Pick').id, /ERR More than one diagram is named "Pick"/);
run('missing diagram points to list_diagrams', () => M.findDiagram(project, 'nope').id, /ERR No diagram .* list_diagrams/);
run('empty diagram id', () => M.findDiagram(project, ' ').id, /ERR diagramId is required/);

run('variables merge buckets and excel, once per name', () => M.variables(project).map(v => v.label).join(','), 'OK CY1,Start_PB,Lamp');
run('variable comment shared, path-like comment dropped', () => M.variables(project).map(v => v.comment || '-').join('|'), 'OK Clamp cylinder|-|-');
run('variable search by name or comment', () => M.variables(project, { search: 'clamp' }).map(v => v.label).join(','), 'OK CY1');

run('device types with members, no member path', () => {
  const t = M.deviceTypes(project);
  return JSON.stringify(t);
}, 'OK [{"name":"Cylinder","signals":[{"name":"Fwd","dataType":"BOOL","varType":"Output","comment":"extend"}]}]');

run('io mapping', () => { const io = M.ioMapping(project); return io.physicalIOs.length + ',' + io.entries[0].appVariable; }, 'OK 1,Start_PB');

const model = {
  flows: [{ code: 'F1', name: 'Pick', task: '', diagram: 'Pick', comment: '', row: 2 }, { code: 'F2', name: 'Place', task: '', diagram: 'Place', comment: '', row: 3 }, { code: 'F3', name: 'Other', task: '', diagram: '', comment: '', row: 4 }],
  relations: [
    { case: '', source: 'F1', external: false, signal: 'S3.Done', on: true, targets: ['F2'], var: 'Start', comment: 'from C:\\x\\notes.txt', row: 2, orGroup: '' },
    { case: '', source: 'External', external: true, signal: 'Door', on: true, targets: ['F3'], var: 'Interlock', comment: '', row: 3, orGroup: '' }
  ],
  cases: [], normalCase: 'Normal', flowSignals: [], externalSignals: [{ name: 'Door', dataType: 'BOOL', address: 'R100', comment: '', declared: true }]
};
const issues = [
  { sheet: 'Relations', row: 3, severity: 'warning', check: 5, message: 'Door is never set', flows: ['F3'], blocking: false, text: 'x' },
  { sheet: 'Flows', row: 2, severity: 'error', check: 1, message: 'F1 has no diagram step 3', flows: ['F1'], blocking: true, text: 'y' }
];
run('flow relations of one flow', () => { const r = M.flowRelations(model, issues, { flow: 'f2' }); return r.relations.length + ',' + r.issues.length + ',' + r.flows.length; }, 'OK 1,0,3');
run('flow relations, all', () => { const r = M.flowRelations(model, issues, {}); return r.relations.length + ',' + r.issues.map(i => i.severity).join('/'); }, 'OK 2,warning/error');
run('flow relations scrub paths', () => JSON.stringify(M.flowRelations(model, issues, {})).indexOf('notes.txt') < 0, 'OK true');
run('unknown flow lists the codes', () => M.flowRelations(model, issues, { flow: 'F9' }), /ERR No flow with code "F9".*F1, F2, F3/);

run('every tool has scopes the app knows', () => Object.keys(M.TOOLS).every(t => M.TOOLS[t].scopes.every(s => M.KNOWN_SCOPES.indexOf(s) >= 0)), 'OK true');
run('codegen tools need every kind of data', () => M.TOOLS.generate_preview.scopes.length + ',' + M.TOOLS.validate_project.scopes.length, 'OK 8,7');
run('only generate_preview reads the generated code', () => Object.keys(M.TOOLS).filter(t => M.TOOLS[t].scopes.indexOf(M.CODE_SCOPE) >= 0).join(','), 'OK generate_preview');
