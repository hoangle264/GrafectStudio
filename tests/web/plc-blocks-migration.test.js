// PLC Blocks were removed: a project saved with blocks loads without them, and the variables that were
// assigned to a block go back to AddressMapped. ST_<Flow> variables keep SymbolicBlock.
const fs = require('fs'), vm = require('vm'), path = require('path');
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console, GrafcetStudioInterop: { registerBridge() {} } };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/core/store.js'), 'utf8') + '\nthis.S = GrafcetStudioStoreHelpers;', sandbox);
const S = sandbox.S;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

function legacyProject() {
  return {
    blocks: [{ id: 'plc-block-db-motor', name: 'DB_Motor', kind: 'DB', memberVarIds: ['v1'] }],
    variables: {
      imported: [{ id: 'v1', label: 'Speed', format: 'INT', declarationMode: 'SymbolicBlock', blockId: 'plc-block-db-motor' }],
      user: [
        { id: 'v2', label: 'Lamp', format: 'BOOL', declarationMode: 'AddressMapped', blockId: '' },
        { id: 'v3', label: 'ST_Main', format: 'UDT_FlowData', declarationMode: 'SymbolicBlock', source: 'flowStruct' },
      ],
    },
    excelVars: [{ id: 'v4', label: 'Torque', format: 'REAL', declarationMode: 'SymbolicBlock', blockId: 'plc-block-db-motor' }],
  };
}
const mode = v => v.label + ':' + v.declarationMode + ('blockId' in v ? '+blockId' : '');

run('legacy project is cleaned', () => {
  const p = legacyProject();
  const changed = S.migrateRemovedPlcBlocks({ getProject: () => p });
  const all = p.variables.imported.concat(p.variables.user, p.excelVars);
  return [changed, 'blocks' in p].concat(all.map(mode)).join(' ');
}, 'OK true false Speed:AddressMapped Lamp:AddressMapped ST_Main:SymbolicBlock Torque:AddressMapped');

run('second run changes nothing', () => {
  const p = legacyProject();
  S.migrateRemovedPlcBlocks({ getProject: () => p });
  return S.migrateRemovedPlcBlocks({ getProject: () => p });
}, 'OK false');
