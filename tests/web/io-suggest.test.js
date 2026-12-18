// Variable suggestions for mapping an IO by hand (ioBuildSearchIndex / ioSearchCandidates, io-mapping.ts).
const fs = require('fs'), vm = require('vm'), path = require('path');
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console, GrafcetStudioInterop: { registerBridge() {} } };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/editor/io-mapping.js'), 'utf8') + '\nthis.IO = GrafcetStudioIOMapping;', sandbox);
const IO = sandbox.IO;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const cyl = [
  { id: 'a', name: 'LSH', varType: 'Input', comment: 'Extended' },
  { id: 'b', name: 'LSL', varType: 'Input', comment: 'Retracted' },
  { id: 'c', name: 'CoilA', varType: 'Output' },
  { id: 'd', name: 'Device', varType: 'Input', appOnly: true },
  { id: 'e', name: 'State', varType: 'Var' }
];
const variables = [
  { label: 'bPowerOnLamp', format: 'BOOL', comment: 'Đèn báo nguồn' },
  { label: 'bStartButton', format: 'BOOL' },
  { label: 'Cyl1', format: 'Cylinder', comment: 'Xy lanh kẹp' },
  { label: 'Cyl2', format: 'Cylinder' },
  { label: 'Cyl11', format: 'Cylinder' },
  { label: 'Cyl1', format: 'Cylinder' }
];
const context = {
  project: { ioMapping: { physicalIOs: [], entries: [] } },
  varsContext: {},
  varsApi: {
    gvtGetEntries: () => variables.map((data, key) => ({ source: 'imported', bucket: 'imported', key, label: data.label, data })),
    gvtGetSigList: (_, v) => v.format === 'Cylinder' ? cyl : [],
    gvtGetUnitSigList: () => []
  }
};
const index = IO.ioBuildSearchIndex(IO.ioCollectCandidateVariables(context));
const search = (query, extra) => IO.ioSearchCandidates(index, Object.assign({ direction: 'Input', query, deviceTag: '', limit: 50 }, extra));
const names = (query, extra) => search(query, extra).items.map(item => item.appVariable).join(',');

run('only the IO direction, no app-only or plain members, duplicates once', () => names(''),
  'OK bPowerOnLamp,bStartButton,Cyl1.LSH,Cyl1.LSL,Cyl2.LSH,Cyl2.LSL,Cyl11.LSH,Cyl11.LSL');
run('output direction', () => names('cyl', { direction: 'Output' }), 'OK Cyl1.CoilA,Cyl2.CoilA,Cyl11.CoilA');
run('words in any order, any case', () => names('lsl cyl2'), 'OK Cyl2.LSL');
run('separators do not matter', () => [names('CYL2-LSL'), names('cyl2.lsl'), names('cyl2lsl')].join('|'), 'OK Cyl2.LSL|Cyl2.LSL|Cyl2.LSL');
run('exact name before longer ones', () => names('cyl1 ls').split(',').slice(0, 2).join(), 'OK Cyl1.LSH,Cyl1.LSL');
run('start of a word before the middle of one', () => {
  const idx = IO.ioBuildSearchIndex(['xStamper', 'bAmpOk'].map(appVariable => ({ appVariable, direction: '', norm: '', comment: '' })));
  return IO.ioSearchCandidates(idx, { direction: 'Input', query: 'amp', deviceTag: '', limit: 5 }).items.map(i => i.appVariable).join();
}, 'OK bAmpOk,xStamper');
run('comment, accents ignored', () => [names('den bao'), names('xy lanh lsl'), names('đèn')].join('|'), 'OK bPowerOnLamp|Cyl1.LSL|bPowerOnLamp');
run('signal comment', () => names('retracted cyl2'), 'OK Cyl2.LSL');
run('no match', () => names('servo') + '/' + search('servo').total, 'OK /0');
run('punctuation only is an empty query', () => search('. _').total, 'OK 8');
run('limit keeps the total', () => { const r = search('', { limit: 3 }); return r.items.length + '/' + r.total; }, 'OK 3/8');

run('empty query: closest to the tag first', () => names('', { deviceTag: 'X_CYL02_LSL' }).split(',')[0], 'OK Cyl2.LSL');
run('a number goes with the word before it', () => {
  const idx = IO.ioBuildSearchIndex(['Cyl1.Cmd2', 'Cyl2.Cmd1'].map(appVariable => ({ appVariable, direction: 'Output', norm: '', comment: '' })));
  return IO.ioSearchCandidates(idx, { direction: 'Output', query: '', deviceTag: 'X_CY2_SOL', limit: 5 }).items.map(i => i.appVariable).join();
}, 'OK Cyl2.Cmd1,Cyl1.Cmd2');
run('camelCase against separated tag', () => names('', { deviceTag: 'POWER_ON_LAMP' }).split(',')[0], 'OK bPowerOnLamp');
run('description helps when the tag does not', () => names('', { deviceTag: 'B7', description: 'Đèn nguồn' }).split(',')[0], 'OK bPowerOnLamp');
run('tag breaks ties while typing', () => names('lsl', { deviceTag: 'CY2-SEN' }).split(',')[0], 'OK Cyl2.LSL');
run('mapped variables go after the free ones', () => names('lsl', { used: new Set(['Cyl1.LSL']) }), 'OK Cyl2.LSL,Cyl11.LSL,Cyl1.LSL');

// ---- Auto-match: only the same name is stored, never a guess (it would be wired in the PLC code) ----
const match = (...physicalIOs) => {
  context.project.ioMapping = { physicalIOs: physicalIOs.map((p, i) => ({ id: 'p' + i, deviceTag: p[0], direction: p[1], plcAddress: 'R' + i })), entries: [] };
  return IO.ioAutoMatchEntries(context).map(e => (e.appVariable || '-') + ':' + e.status + ':' + e.matchScore).join(' ');
};
run('auto: same name, separators and case ignored', () => match(['CYL1-LSL', 'Input'], ['cyl2_coila', 'Output'], ['bStartButton', 'Input']),
  'OK Cyl1.LSL:matched:1 Cyl2.CoilA:matched:1 bStartButton:matched:1');
run('auto: no such name stores no variable', () => match(['DOOR_SENSOR', 'Input']), 'OK -:unmatched:0');
run('auto: ending of a name is not enough', () => match(['LSL', 'Input'], ['X.Cyl1.LSL', 'Input']), 'OK -:unmatched:0 -:unmatched:0');

// ---- Auto-match again (Sync, Auto match button): only rows without a variable change ----
run('auto again: an unmatched row gets its variable once the name exists', () => {
  context.project.ioMapping = {
    physicalIOs: [
      { id: 'p0', deviceTag: 'bStartButton', direction: 'Input', plcAddress: 'R0' },
      { id: 'p1', deviceTag: 'CYL2-LSL', direction: 'Input', plcAddress: 'R1' },
      { id: 'p2', deviceTag: 'DOOR', direction: 'Input', plcAddress: 'R2' },
      { id: 'p3', deviceTag: 'Cyl1.LSH', direction: 'Input', plcAddress: 'R3' }
    ],
    entries: [
      { physicalIOId: 'p0', appVariable: '', status: 'unmatched', matchScore: 0 },
      { physicalIOId: 'p1', appVariable: 'Cyl11.LSL', status: 'mapped', matchScore: 1 },
      { physicalIOId: 'p2', appVariable: '', status: 'unmatched', matchScore: 0 },
      { physicalIOId: 'gone', appVariable: 'X', status: 'mapped', matchScore: 1 }
    ]
  };
  const r = IO.ioAutoMatch(context);
  return r.matched + '/' + r.unmatched + ' ' + r.entries.map(e => e.physicalIOId + '=' + (e.appVariable || '-') + ':' + e.status).join(' ');
}, 'OK 2/1 p0=bStartButton:matched p1=Cyl11.LSL:mapped p2=-:unmatched p3=Cyl1.LSH:matched');
run('auto again: a row mapped by hand is kept even when another name would match', () => {
  context.project.ioMapping = {
    physicalIOs: [{ id: 'p0', deviceTag: 'Cyl2.LSL', direction: 'Input', plcAddress: 'R0' }],
    entries: [{ physicalIOId: 'p0', appVariable: 'Cyl1.LSL', status: 'mapped', matchScore: 1 }]
  };
  const r = IO.ioAutoMatch(context);
  return r.matched + ' ' + r.entries[0].appVariable;
}, 'OK 0 Cyl1.LSL');
