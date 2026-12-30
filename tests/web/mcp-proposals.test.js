// MCP proposals (docs/DESIGN_MCP.md P4): the checks of create-diagram, create-flow (existing diagram only) and the
// Flow Relations operations. Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const storage = {};
const sandbox = {
  console,
  isValidTagName: name => /^[\p{L}\p{N}_.@#]+$/u.test(String(name ?? '')),
  loadDiagramData: id => (storage[id] ? JSON.parse(storage[id]) : null),
  saveDiagramData: (id, state, nextId, nextStepNum) => { storage[id] = JSON.stringify({ state, nextId, nextStepNum }); }
};
sandbox.window = sandbox;
vm.createContext(sandbox);
['src/web/js/ai/contracts.js', 'src/web/js/ai/flow-review.js', 'src/web/js/ai/apply.js',
  'src/web/js/editor/flow-relations.js', 'src/web/js/ai/flow-relations-ops.js'].forEach(file =>
  vm.runInContext(fs.readFileSync(path.join(repo, file), 'utf8'), sandbox));
vm.runInContext('this.C = GrafcetStudioAIContracts; this.A = GrafcetStudioAIApply; this.O = GrafcetStudioAIFlowRelations;', sandbox);
const C = sandbox.C, A = sandbox.A.api, O = sandbox.O.api;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

// ---- Project fixture ----------------------------------------------------------------------------

function freshProject() {
  Object.keys(storage).forEach(k => delete storage[k]);
  storage.d1 = JSON.stringify({ state: {
    steps: [
      { id: 's1', number: 1, label: 'Init', initial: true, x: 100, y: 50, actions: [] },
      { id: 's2', number: 2, label: 'Pick', kind: 'macro', x: 100, y: 250, actions: [] },
      { id: 's3', number: 3, label: 'Bound', kind: 'macro', macroFlowId: 'd2', x: 100, y: 450, actions: [] }
    ],
    transitions: [{ id: 't1', condition: 'Start_PB', x: 100, y: 150 }],
    connections: [{ from: 's1', to: 't1' }, { from: 't1', to: 's2' }],
    parallels: [], vars: []
  }, nextId: 10, nextStepNum: 4 });
  return {
    id: 'p1', name: 'Line',
    units: [{ id: 'u1', name: 'Loader' }, { id: 'u2', name: 'Press' }],
    diagrams: [
      { id: 'd1', name: 'Main', unitId: 'u1', diagramType: 'Macro' },
      { id: 'd2', name: 'Bound', unitId: 'u1', diagramType: 'MacroStep' },
      { id: 'd3', name: 'Other', unitId: 'u2', diagramType: 'Macro' }
    ],
    variables: { imported: [{ label: 'PickSeq', format: 'MacroPort' }, { label: 'Lamp', format: 'Bool' }], user: [{ label: 'Start_PB', format: 'Bool' }, { label: 'CY1_Fwd', format: 'Bool' }] },
    devices: []
  };
}

let project = freshProject();
const context = () => ({ getProject: () => project, findNextAvailableBaseMr: () => 'MR300' });
let seq = 0;
const proposal = (intent, data) => ({ schemaVersion: C.schemaVersion, id: 'p-' + (++seq), intent, status: 'validated', data });
const dry = p => A.dryRunProposal(p, { context: context(), dryRun: true });
const errs = r => (r.ok ? 'ok' : r.errors.join(' | '));

// ---- Contracts ----------------------------------------------------------------------------------

run('contract: update needs a row', () => C.validateAiProposal(proposal('edit-flow-relations', { operations: [{ op: 'update', flow: 'F1', signal: 'S2.Done' }] })).errors.join(' | '), /row must be the Relations row number/);
run('contract: Wait add needs a step', () => C.validateAiProposal(proposal('edit-flow-relations', { operations: [{ op: 'add', flow: 'F1', var: 'Wait', source: 'F2', signal: 'S2.Done' }] })).errors.join(' | '), /step is required for Var Wait/);
run('contract: var cannot change on update', () => C.validateAiProposal(proposal('edit-flow-relations', { operations: [{ op: 'update', flow: 'F1', row: 3, var: 'Start' }] })).errors.join(' | '), /var cannot be changed/);
run('contract: create-diagram type', () => C.validateAiProposal(proposal('create-diagram', { name: 'X', unitId: 'u1', diagramType: 'Sub' })).ok, 'OK false');

// ---- create-diagram -----------------------------------------------------------------------------

run('diagram: Macro in a unit', () => errs(dry(proposal('create-diagram', { name: 'Feed', unitId: 'u1', diagramType: 'Macro' }))), 'OK ok');
run('diagram: duplicate name in the unit', () => errs(dry(proposal('create-diagram', { name: 'main', unitId: 'u1', diagramType: 'Macro' }))), /already has a diagram named/);
run('diagram: same name in another unit is fine', () => errs(dry(proposal('create-diagram', { name: 'Main', unitId: 'u2', diagramType: 'Macro' }))), 'OK ok');
run('diagram: unknown unit', () => errs(dry(proposal('create-diagram', { name: 'Feed', unitId: 'u9', diagramType: 'Macro' }))), /No unit with id "u9"/);
run('diagram: Macro with a caller', () => errs(dry(proposal('create-diagram', { name: 'Feed', unitId: 'u1', diagramType: 'Macro', caller: { diagramId: 'd1', stepNumber: 2 } }))), /Only a MacroStep diagram has a caller/);
run('diagram: MacroStep without its MacroPort', () => errs(dry(proposal('create-diagram', { name: 'Place', unitId: 'u1', diagramType: 'MacroStep', caller: { diagramId: 'd1', stepNumber: 2 } }))), /No MacroPort variable named "Place"/);
run('diagram: MacroStep port of the wrong type', () => errs(dry(proposal('create-diagram', { name: 'Lamp', unitId: 'u1', diagramType: 'MacroStep', caller: { diagramId: 'd1', stepNumber: 2 } }))), /is a Bool, not a MacroPort/);
run('diagram: MacroStep caller step not a macro step', () => errs(dry(proposal('create-diagram', { name: 'PickSeq', unitId: 'u1', diagramType: 'MacroStep', caller: { diagramId: 'd1', stepNumber: 1 } }))), /is not a macro step/);
run('diagram: MacroStep caller step already bound', () => errs(dry(proposal('create-diagram', { name: 'PickSeq', unitId: 'u1', diagramType: 'MacroStep', caller: { diagramId: 'd1', stepNumber: 3 } }))), /already calls another MacroStep/);
run('diagram: MacroStep called from another unit', () => errs(dry(proposal('create-diagram', { name: 'PickSeq', unitId: 'u2', diagramType: 'MacroStep', caller: { diagramId: 'd1', stepNumber: 2 } }))), /is in another unit/);
run('diagram: MacroStep nested in a MacroStep', () => errs(dry(proposal('create-diagram', { name: 'PickSeq', unitId: 'u1', diagramType: 'MacroStep', caller: { diagramId: 'd2', stepNumber: 1 } }))), /cannot be nested/);
run('diagram: apply MacroStep binds the caller step', () => {
  project = freshProject();
  const r = A.applyProposal(proposal('create-diagram', { name: 'PickSeq', unitId: 'u1', diagramType: 'MacroStep', caller: { diagramId: 'd1', stepNumber: 2 } }), { context: context() });
  const created = project.diagrams.find(d => d.name === 'PickSeq');
  const caller = JSON.parse(storage.d1).state.steps.find(s => s.number === 2);
  return [r.ok, created.diagramType, created.unitId, caller.macroFlowId === created.id, JSON.parse(storage[created.id]).state.steps.length].join(',');
}, 'OK true,MacroStep,u1,true,0');

// ---- create-flow: adds to an existing diagram ---------------------------------------------------

const flow = extra => proposal('create-flow', { flow: Object.assign({
  id: 'd1',
  steps: [{ id: 'n4', number: 4, label: 'Clamp', actions: [{ qualifier: 'N', variable: 'CY1_Fwd' }] }],
  transitions: [{ id: 'nt2', condition: 'Start_PB' }],
  connections: [{ from: 's2', to: 'nt2' }, { from: 'nt2', to: 'n4' }]
}, extra || {}) });

run('flow: unknown diagram is not created', () => { project = freshProject(); return errs(dry(flow({ id: 'nope' }))); }, /nope/);
run('flow: step number already used', () => errs(dry(flow({ steps: [{ id: 'n4', number: 2, actions: [] }] }))), /2/);
run('flow: node id already in the diagram', () => errs(dry(flow({ steps: [{ id: 's1', number: 4, actions: [] }] }))), /s1/);
run('flow: unknown action variable', () => errs(dry(flow({ steps: [{ id: 'n4', number: 4, actions: [{ qualifier: 'N', variable: 'Ghost' }] }] }))), /Ghost/);
const lastStep = more => flow({ steps: [{ id: 'n4', number: 4, last: true, actions: [] }].concat(more || []) });
run('flow: a last step', () => errs(dry(lastStep())), 'OK ok');
run('flow: two last steps in one proposal', () => errs(dry(lastStep([{ id: 'n5', number: 5, last: true, actions: [] }]))), /one last step; steps 4, 5/);
run('flow: the diagram already has a last step', () => {
  const before = storage.d1, stored = JSON.parse(before); stored.state.steps[2].last = true; storage.d1 = JSON.stringify(stored);
  const got = errs(dry(lastStep())); storage.d1 = before; return got;
}, /one last step; steps 3, 4/);
run('contract: last is a boolean', () => C.validateAiProposal(flow({ steps: [{ id: 'n4', last: 'yes' }] })).errors.join(' | '), /last must be a boolean/);
run('flow: good proposal', () => errs(dry(flow())), 'OK ok');
run('flow: apply keeps the existing steps', () => {
  const before = project.diagrams.length;
  const r = A.applyProposal(flow(), { context: context() });
  const state = JSON.parse(storage.d1).state;
  const added = state.steps.find(s => s.id === 'n4');
  return [r.ok, project.diagrams.length === before, state.steps.map(s => s.number).join('/'), added.x > 100, state.connections.length].join(',');
}, 'OK true,true,1/2/3/4,true,4');

// ---- Flow Relations operations ------------------------------------------------------------------

const model = {
  flows: ['F1', 'F2', 'F3'].map((code, i) => ({ code, name: code, task: '', diagram: code, comment: '', row: i + 2 })),
  relations: [], cases: [], normalCase: 'Normal', flowSignals: [], externalSignals: []
};
const sheets = () => ({
  flows: [],
  relations: [
    { row: 2, orig: 2, cells: ['', 'F2', 'S3.Done', 'ON', 'F1,F3', 'Start', '', '', ''] },
    { row: 3, orig: 3, cells: ['', 'External', 'Door_Closed', 'ON', 'F1', 'Interlock', '', '', ''] }
  ],
  cases: []
});
const ops = list => O.applyOperations(model, sheets(), list);
const kinds = r => r.ok ? r.changes.map(c => c.kind + c.row).join(' ') : r.errors.join(' | ');

run('fr: add a Wait row', () => {
  const r = ops([{ op: 'add', flow: 'F1', var: 'Wait', source: 'F2', signal: 'S5.Done', step: 4 }]);
  const row = r.sheets.relations.find(x => x.row === 4);
  return kinds(r) + ' ' + row.cells.join('|');
}, 'OK add4 |F2|S5.Done|ON|F1|Wait|||4');
run('fr: add in a new case adds the case', () => ops([{ op: 'add', flow: 'F3', var: 'Start', source: 'External', signal: 'Manual_Run', case: 'Manual' }]).addedCases.join(','), 'OK Normal,Manual'); // an empty Cases sheet gets the normal case first
run('fr: update a shared row splits it', () => {
  const r = ops([{ op: 'update', flow: 'F1', row: 2, signal: 'S4.Done' }]);
  return kinds(r) + ' ' + r.sheets.relations.find(x => x.row === 2).cells[4] + ' ' + r.sheets.relations.find(x => x.row === 4).cells.slice(1, 5).join('|');
}, 'OK update2 add4 F3 F2|S4.Done|ON|F1');
run('fr: delete takes one flow out of a shared row', () => kinds(ops([{ op: 'delete', flow: 'F3', row: 2 }])), 'OK update2');
run('fr: delete the last target removes the row', () => kinds(ops([{ op: 'delete', flow: 'F1', row: 3 }])), 'OK delete3');
run('fr: unknown flow', () => kinds(ops([{ op: 'add', flow: 'F9', var: 'Start', source: 'F2', signal: 'S1.Done' }])), /flow "F9" is not in the Flows sheet/);
run('fr: unknown source', () => kinds(ops([{ op: 'add', flow: 'F1', var: 'Start', source: 'Robot', signal: 'S1.Done' }])), /neither a flow/);
run('fr: row not of that flow', () => kinds(ops([{ op: 'update', flow: 'F2', row: 3, on: false }])), /does not apply to F2/);
run('fr: missing row', () => kinds(ops([{ op: 'delete', flow: 'F1', row: 40 }])), /row 40 does not exist/);
run('fr: duplicate add', () => kinds(ops([{ op: 'add', flow: 'F3', var: 'Start', source: 'F2', signal: 'S3.Done' }])), /already has this Start condition/);
run('fr: case cannot change on update', () => kinds(ops([{ op: 'update', flow: 'F1', row: 3, case: 'Manual' }])), /Case of a row cannot be changed/);
run('fr: step only on Wait rows', () => kinds(ops([{ op: 'update', flow: 'F1', row: 3, step: 2 }])), /step only applies to Wait rows/);
run('fr: update with nothing to change', () => kinds(ops([{ op: 'update', flow: 'F1', row: 3 }])), /nothing to change/);
run('fr: one error means no change', () => {
  const r = ops([{ op: 'delete', flow: 'F1', row: 3 }, { op: 'delete', flow: 'F1', row: 40 }]);
  return r.ok + ' ' + r.sheets.relations.length + ' ' + r.changes.length;
}, 'OK false 2 0');
run('fr: new issues only', () => {
  const issue = (severity, message) => ({ sheet: 'Relations', row: 2, severity, check: 1, message, flows: [], blocking: false, text: '' });
  return O.newIssues([issue('warning', 'old one')], [issue('warning', 'old one'), issue('error', 'new one')]).map(i => i.message).join(',');
}, 'OK new one');
