// Tag-name rule (isValidTagName) and the Keyence IO Mapping name check in the codegen payload.
// A mapped name with a space ("bPower OnLamp") used to fail deep in the C# generator.
const fs = require('fs'), vm = require('vm'), path = require('path');
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console, GrafcetStudioInterop: { registerBridge() {} }, GrafcetStudioStructNesting: { flattenSignals: () => [] } };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/core/utils.js'), 'utf8') + '\nthis.isValidTagName = isValidTagName;', sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/codegen/payload.js'), 'utf8') + '\nthis.P = GrafcetStudioCodegenPayload;', sandbox);
const P = sandbox.P.api;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const valid = n => String(sandbox.isValidTagName(n));
run('plain name', () => valid('bPowerOnLamp'), 'OK true');
run('struct path and KV codes', () => ['Cyl1.LSL', 'MR100', 'DM0.1', 'R2611', 'T@1#2'].map(valid).join(','), 'OK true,true,true,true,true');
run('unicode letters', () => valid('ĐènNguồn'), 'OK true');
run('space', () => valid('bPower OnLamp'), 'OK false');
run('dash / empty', () => [valid('CY1-LSL'), valid(''), valid(null)].join(','), 'OK false,false,false');

function project(rows) {
  return {
    project: {
      id: 'p', name: 'P', units: [{ id: 'u1', name: 'Unit1' }], devices: [], variables: { imported: [], user: [] },
      diagrams: [{ id: 'main', name: 'Main', mode: 'Auto', unitId: 'u1', diagramType: 'Macro', addressMode: 'bool', baseMr: 'MR100' }],
      ioMapping: {
        physicalIOs: rows.map((r, i) => ({ id: 'io' + i, deviceTag: r[0], plcAddress: r[1], direction: 'output' })),
        entries: rows.map((r, i) => ({ physicalIOId: 'io' + i, appVariable: r[2], status: 'mapped', matchScore: 1 })),
      },
    },
    loadDiagramData: () => ({ state: { steps: [{ id: 's1', number: 1, label: 'S1', initial: true, actions: [] }], transitions: [], connections: [] } }),
    getAssets: () => ({ deviceLibraryPath: '', templateRootPath: '', outputPath: '' }),
  };
}
const build = (rows, platform = 'Keyence') => P.buildCSharpUnitPayload(project(rows), platform, 'u1').ioMapping.entries.length;

run('valid rows pass', () => build([['Lamp', 'R2611', 'bPowerOnLamp'], ['Cyl', 'R500', 'Cyl1.CoilA']]), 'OK 2');
run('expression values pass', () => build([['A', '!X000', 'MyVarOne'], ['B', 'Y000', 'MyVarOne & !MyVarTwo']]), 'OK 2');
run('unmapped row ignored', () => build([['Lamp', 'R 2611', '']]), 'OK 1');
run('space in variable -> error naming the row', () => build([['Lamp', 'R2611', 'bPower OnLamp']]),
  /^ERR IO Mapping has names the Keyence generator cannot use .*Lamp \(R2611\): variable "bPower OnLamp"/);
run('every bad row listed', () => build([['Lamp', 'R2611', 'bPower OnLamp'], ['Cyl', 'R 500', 'Cyl1.CoilA']]),
  /variable "bPower OnLamp"; Cyl \(R 500\): PLC address "R 500"\.$/);
const mapped = (status) => {
  const context = project([['Door', 'R5', 'bStart']]);
  context.project.ioMapping.entries[0].status = status;
  const entry = P.buildCSharpUnitPayload(context, 'Keyence', 'u1').ioMapping.entries[0];
  return entry.appVariable + '|' + context.project.ioMapping.entries[0].appVariable;
};
run('unmatched row: its leftover variable is not generated, project untouched', () => mapped('unmatched'), 'OK |bStart');
run('matched and mapped rows are generated', () => mapped('matched') + ' ' + mapped('mapped'), 'OK bStart|bStart bStart|bStart');
run('Siemens not checked', () => build([['Lamp', 'R2611', 'bPower OnLamp']], 'Siemens'), 'OK 1');
