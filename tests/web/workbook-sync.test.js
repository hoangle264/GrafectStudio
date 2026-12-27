// Excel workbook → project sync (GrafcetStudioWorkbookSync): diff rows, usage warnings and apply.
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/editor/workbook-sync.js'), 'utf8') + '\nthis.S = GrafcetStudioWorkbookSync;', sandbox);
const S = sandbox.S.api;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const UNIT_SIGNALS = [
  { id: 'flagAuto', name: 'flagAuto', path: 'flags.flagAuto' },
  { id: 'btnStart', name: 'btnStart', path: 'io.btnStart' },
];

// Workbook as the host sends it (C# VariableWorkbook, camelCase).
function workbook() {
  return {
    meta: { formatVersion: '2.0', projectName: 'Demo', platform: 'Keyence', updatedBy: '', updatedAt: '' },
    structs: [
      { name: 'Valve', signals: [
        { name: 'CoilA', dataType: 'Bool', varType: 'Output', comment: '' },
        { name: 'CoilB', dataType: 'Bool', varType: 'Output', comment: '' }] },
      { name: 'Cyl', signals: [
        { name: 'Valve', dataType: 'Valve', varType: 'Var', comment: '' },
        { name: 'LSH', dataType: 'Bool', varType: 'Input', comment: '' }] },
    ],
    variables: [
      { label: 'CY1', dataType: 'Cyl', isStruct: true, address: '', comment: '',
        signalAddresses: { 'Valve.CoilA': 'MR100', 'Valve.CoilB': 'MR101', LSH: 'MR102' } },
      { label: 'G_Auto', dataType: 'Bool', isStruct: false, address: 'MR2000', comment: 'auto', signalAddresses: {} },
    ],
    physicalIOs: [
      { deviceTag: 'X000', plcAddress: 'R000', direction: 'Input', description: 'cyl out' },
      { deviceTag: 'Y000', plcAddress: 'R500', direction: 'Output', description: 'valve' },
    ],
  };
}

// A project already in line with workbook(); tests change one side to provoke rows.
function project() {
  return {
    id: 'p', name: 'P', units: [], unitConfig: {}, excelVars: [],
    diagrams: [{ id: 'd1', name: 'Main' }],
    devices: [
      { id: 'dev-valve', name: 'Valve', categoryId: 'cat-cylinder', signals: [
        { id: 'CoilA', name: 'CoilA', dataType: 'Bool', varType: 'Output', comment: '' },
        { id: 'CoilB', name: 'CoilB', dataType: 'Bool', varType: 'Output', comment: '' }] },
      { id: 'dev-cyl', name: 'Cyl', signals: [
        { id: 'Valve', name: 'Valve', dataType: 'Valve', varType: 'Var', comment: '', nestedTypeId: 'dev-valve' },
        { id: 'LSH', name: 'LSH', dataType: 'Bool', varType: 'Input', comment: '' }] },
    ],
    variables: {
      imported: [
        { id: 'v1', label: 'CY1', format: 'Cyl', dataType: 'Cyl', kind: 'struct', address: '', comment: '',
          signalAddresses: { 'Valve.CoilA': 'MR100', 'Valve.CoilB': 'MR101', LSH: 'MR102' } },
        { id: 'v2', label: 'G_Auto', format: 'Bool', dataType: 'Bool', kind: 'primitive', address: 'MR2000', comment: 'auto' },
      ],
      user: [
        { id: 'b1', label: 'DB_Data', format: 'Int', declarationMode: 'SymbolicBlock' },
      ],
    },
    ioMapping: {
      physicalIOs: [
        { id: 'io1', deviceTag: 'X000', plcAddress: 'R000', direction: 'Input', description: 'cyl out' },
        { id: 'io2', deviceTag: 'Y000', plcAddress: 'R500', direction: 'Output', description: 'valve' },
      ],
      entries: [
        { physicalIOId: 'io1', appVariable: 'CY1.LSH', status: 'mapped', matchScore: 1 },
        { physicalIOId: 'io2', appVariable: 'CY1.Valve.CoilA', status: 'mapped', matchScore: 1 },
      ],
    },
  };
}

const diagram = {
  state: {
    steps: [{ id: 's1', number: 1, actions: [{ variable: 'CY1.Valve.CoilA', qualifier: 'N' }, { variable: 'G_Auto', qualifier: 'S' }] }],
    transitions: [{ id: 't1', label: 'T1', condition: 'CY1.LSH & !G_Auto' }],
    connections: [],
    variables: [{ label: 'localCyl', format: 'Cyl' }],
  },
};

const ctx = (p, d = diagram) => ({ project: p, loadDiagram: () => d, unitSignals: UNIT_SIGNALS });
const rows = (p, wb, d) => S.computeDiff(ctx(p, d), wb);
const brief = list => list.map(r => r.kind + ' ' + r.id).join(', ');

// ---- diff -------------------------------------------------------------------------------------------

run('matching project has no rows', () => brief(rows(project(), workbook())), 'OK ');

run('SymbolicBlock variables are never touched', () => {
  const r = rows(project(), workbook());
  return r.some(x => x.name === 'DB_Data');
}, 'OK false');

run('empty project: everything is added', () => {
  const p = { diagrams: [], devices: [], variables: { imported: [], user: [] }, ioMapping: { physicalIOs: [], entries: [] } };
  return brief(rows(p, workbook()));
}, 'OK add struct:valve, add struct:cyl, add variable:cy1, add variable:g_auto, add io:x000, add io:y000');

run('basic types compare without case, struct names exactly', () => {
  const p = project();
  p.variables.imported[1].format = 'BOOL';
  const a = brief(rows(p, workbook()));
  p.variables.imported[0].format = 'cyl';
  return a + ' | ' + rows(p, workbook()).map(r => r.details.join(';')).join('');
}, 'OK  | type: cyl → Cyl');

run('removed variable still used: diagram and IO Mapping places are listed', () => {
  const wb = workbook();
  wb.variables = wb.variables.filter(v => v.label !== 'G_Auto');
  const r = rows(project(), wb).find(x => x.id === 'variable:g_auto');
  return r.kind + ' | ' + r.usages.join('; ');
}, 'OK remove | Main › step 1; Main › transition T1');

run('changed struct variable: removed signal still used is warned', () => {
  const wb = workbook();
  delete wb.variables[0].signalAddresses.LSH;
  wb.variables[0].signalAddresses['Valve.CoilA'] = 'MR110';
  const r = rows(project(), wb).find(x => x.id === 'variable:cy1');
  return r.details.join('; ') + ' | ' + r.usages.join('; ');
}, 'OK Valve.CoilA: MR100 → MR110; − LSH (MR102) | Main › transition T1; IO Mapping › X000');

run('struct change lists signal differences', () => {
  const wb = workbook();
  wb.structs[1].signals.push({ name: 'LSL', dataType: 'Bool', varType: 'Input', comment: '' });
  wb.structs[1].signals[1].varType = 'Var';
  return rows(project(), wb).find(x => x.id === 'struct:cyl').details.join('; ');
}, 'OK LSH: Input → Var; + LSL (Bool, Input)');

run('removed struct used by a diagram-local variable is warned', () => {
  const p = project();
  p.devices.push({ id: 'dev-old', name: 'Old', signals: [] });
  diagram.state.variables.push({ label: 'o1', format: 'Old' });
  const r = rows(p, workbook()).find(x => x.id === 'struct:old');
  diagram.state.variables.pop();
  return r.kind + ' | ' + r.usages.join('; ');
}, 'OK remove | Main › local variable o1');

run('removed IO with a mapping is warned', () => {
  const wb = workbook();
  wb.physicalIOs = wb.physicalIOs.filter(x => x.deviceTag !== 'Y000');
  return rows(project(), wb).find(x => x.id === 'io:y000').usages.join('; ');
}, 'OK IO Mapping › mapped to CY1.Valve.CoilA');

run('findUsages matches whole names only', () => {
  const index = { sources: [
    { where: 'a', text: 'GRP_Pick2 & X.GRP_Pick' },
    { where: 'b', text: '!grp_pick.VacOk' },
  ], localVariables: [] };
  return S.findUsages(index, 'GRP_Pick').join(',') + ' | ' + S.findUsages(index, 'GRP_Pick.VacOk').join(',') + ' | ' + S.findUsages(index, 'GRP_Pick.Vac').join(',');
}, 'OK b | b | ');

// ---- apply ------------------------------------------------------------------------------------------

const applyAll = (p, wb, d) => S.apply(ctx(p, d), wb, rows(p, wb, d).map(r => r.id));

run('apply all makes the diff empty', () => {
  const p = { diagrams: [], devices: [], variables: { imported: [], user: [] }, ioMapping: { physicalIOs: [], entries: [] } };
  const res = applyAll(p, workbook());
  return res.ok + ' ' + brief(rows(p, workbook())) + '| added IO ' + res.addedPhysicalIOIds.length;
}, 'OK true | added IO 2');

run('new nested struct member is pinned by id', () => {
  const p = { diagrams: [], devices: [], variables: { imported: [], user: [] }, ioMapping: { physicalIOs: [], entries: [] } };
  applyAll(p, workbook());
  const valve = p.devices.find(d => d.name === 'Valve');
  return p.devices.find(d => d.name === 'Cyl').signals[0].nestedTypeId === valve.id;
}, 'OK true');

run('changed IO keeps its id and its mapping', () => {
  const p = project(), wb = workbook();
  wb.physicalIOs[0].plcAddress = 'R010';
  applyAll(p, wb);
  const io = p.ioMapping.physicalIOs[0];
  return io.id + ' ' + io.plcAddress + ' ' + p.ioMapping.entries.find(e => e.physicalIOId === 'io1').appVariable;
}, 'OK io1 R010 CY1.LSH');

run('removed IO drops its mapping entry', () => {
  const p = project(), wb = workbook();
  wb.physicalIOs = wb.physicalIOs.filter(x => x.deviceTag !== 'Y000');
  applyAll(p, wb);
  return p.ioMapping.physicalIOs.map(x => x.id).join(',') + ' | ' + p.ioMapping.entries.map(e => e.physicalIOId).join(',');
}, 'OK io1 | io1');

run('removed variable: kept variables and ids stay, its mappings are cleared', () => {
  const p = project(), wb = workbook();
  wb.variables = wb.variables.filter(v => v.label !== 'CY1');
  applyAll(p, wb);
  return p.variables.imported.map(v => v.id).join(',') + ' | ' + p.variables.user.length + ' | '
    + p.ioMapping.entries.map(e => e.status + ':' + e.appVariable).join(',');
}, 'OK v2 | 1 | unmatched:,unmatched:');

run('removed signal path clears only that mapping', () => {
  const p = project(), wb = workbook();
  delete wb.variables[0].signalAddresses.LSH;
  wb.structs[1].signals.pop();
  applyAll(p, wb);
  return p.ioMapping.entries.map(e => e.appVariable || '-').join(',') + ' | ' + Object.keys(p.variables.imported[0].signalAddresses).join(',');
}, 'OK -,CY1.Valve.CoilA | Valve.CoilA,Valve.CoilB');

run('changed variable keeps its id and bucket', () => {
  const p = project(), wb = workbook();
  wb.variables[1].address = 'MR2001';
  applyAll(p, wb);
  const v = p.variables.imported.find(x => x.label === 'G_Auto');
  return v.id + ' ' + v.address + ' ' + v.source;
}, 'OK v2 MR2001 excel');

run('legacy excelVars entry moves into imported', () => {
  const p = project();
  const cy = p.variables.imported.shift();
  p.excelVars.push(Object.assign({}, cy, { signalAddresses: { 'Valve.CoilA': 'R500' } }));
  applyAll(p, workbook());
  return p.excelVars.length + ' ' + p.variables.imported.map(v => v.label).join(',');
}, 'OK 0 G_Auto,CY1');

run('Unit config with the same label becomes a Unit Station variable', () => {
  const p = project(), wb = workbook();
  p.unitConfig = { U1: { label: 'U1', unitIndex: 0, flags: { flagAuto: 'MR3001' }, io: { btnStart: 'MR3004' } } };
  wb.structs.push({ name: 'Unit Station', signals: [
    { name: 'flagAuto', dataType: 'Bool', varType: 'Var', comment: '' },
    { name: 'btnStart', dataType: 'Bool', varType: 'Input', comment: '' }] });
  wb.variables.push({ label: 'U1', dataType: 'Unit Station', isStruct: true, address: '', comment: '', signalAddresses: { flagAuto: 'MR3001', btnStart: 'MR3005' } });
  const r = rows(p, wb).find(x => x.id === 'variable:u1');
  const details = r.details.join('; ');
  applyAll(p, wb);
  const u = p.variables.imported.find(v => v.label === 'U1');
  return details + ' | ' + Object.keys(p.unitConfig).length + ' ' + u.format + ' ' + u.signalAddresses.btnStart;
}, 'OK moves from Unit config to a Unit Station variable; btnStart: MR3004 → MR3005 | 0 Unit Station MR3005');

run('partial selection that would leave a dangling struct changes nothing', () => {
  const p = project(), wb = workbook();
  wb.structs = wb.structs.filter(s => s.name !== 'Valve');
  wb.structs[0].signals = wb.structs[0].signals.filter(s => s.name !== 'Valve');
  wb.variables[0].signalAddresses = { LSH: 'MR102' };
  const before = JSON.stringify(p);
  const res = S.apply(ctx(p), wb, ['struct:valve']);
  return res.ok + ' ' + (JSON.stringify(p) === before) + ' | ' + res.errors[0];
}, 'OK false true | Struct "Cyl": member "Valve" uses struct "Valve", which would no longer exist.');

run('the same change applied whole goes through', () => {
  const p = project(), wb = workbook();
  wb.structs = wb.structs.filter(s => s.name !== 'Valve');
  wb.structs[0].signals = wb.structs[0].signals.filter(s => s.name !== 'Valve');
  wb.variables[0].signalAddresses = { LSH: 'MR102' };
  const d = { state: { steps: [], transitions: [], connections: [], variables: [] } };
  const res = applyAll(p, wb, d);
  return res.ok + ' ' + p.devices.map(x => x.name).join(',') + ' ' + JSON.stringify(p.devices[0].signals.map(s => s.nestedTypeId || null));
}, 'OK true Cyl [null]');

run('removing a struct a diagram-local variable uses is refused', () => {
  const p = project(), wb = workbook();
  wb.structs = wb.structs.filter(s => s.name !== 'Cyl');
  wb.variables = wb.variables.filter(v => v.label !== 'CY1');
  const res = applyAll(p, wb);
  return res.ok + ' | ' + res.errors.join(' ');
}, 'OK false | Main › local variable localCyl has type "Cyl", which would no longer exist.');

// ---- export (project → workbook model) --------------------------------------------------------------

const strip = wb => JSON.stringify({
  structs: wb.structs.map(s => ({ name: s.name, signals: s.signals.map(({ row, ...x }) => x) })),
  variables: wb.variables.map(({ row, ...x }) => x),
  physicalIOs: wb.physicalIOs.map(({ row, ...x }) => x),
});

run('export of a project matches the workbook it was synced from', () => strip(S.buildWorkbook(ctx(project()), 'Keyence')) === strip(workbook()), 'OK true');

run('export then diff finds nothing to change', () => {
  const p = project();
  return brief(rows(p, S.buildWorkbook(ctx(p), 'Keyence')));
}, 'OK ');

// ---- VarType App (app-only members) ------------------------------------------------------------------

const withAlarm = wb => {
  wb.structs.push({ name: 'Alarm', signals: [
    { name: 'Active', dataType: 'Bool', varType: 'Var', comment: '' },
    { name: 'Device', dataType: 'String', varType: 'App', comment: '' }] });
  return wb;
};

run('VarType App is read as an app-only Var', () => {
  const p = { diagrams: [], devices: [], variables: { imported: [], user: [] }, ioMapping: { physicalIOs: [], entries: [] } };
  applyAll(p, withAlarm(workbook()));
  const sigs = p.devices.find(d => d.name === 'Alarm').signals;
  return sigs.map(s => s.name + ':' + s.varType + ':' + !!s.appOnly).join(' ');
}, 'OK Active:Var:false Device:Var:true');

run('app-only member exports as App and diffs clean', () => {
  const p = { diagrams: [], devices: [], variables: { imported: [], user: [] }, ioMapping: { physicalIOs: [], entries: [] } };
  applyAll(p, withAlarm(workbook()));
  const wb = S.buildWorkbook(ctx(p), 'Keyence');
  return wb.structs.find(s => s.name === 'Alarm').signals[1].varType + ' |' + brief(rows(p, wb));
}, 'OK App |');

run('App → Var in the file clears the app-only flag', () => {
  const p = { diagrams: [], devices: [], variables: { imported: [], user: [] }, ioMapping: { physicalIOs: [], entries: [] } };
  applyAll(p, withAlarm(workbook()));
  const wb = withAlarm(workbook());
  wb.structs[2].signals[1].varType = 'Var';
  const diff = rows(p, wb).find(r => r.id === 'struct:alarm');
  applyAll(p, wb);
  return diff.details.join(';') + ' | ' + !!p.devices.find(d => d.name === 'Alarm').signals[1].appOnly;
}, 'OK Device: App → Var | false');

run('export meta carries project name and platform', () => {
  const m = S.buildWorkbook(ctx(project()), 'Siemens').meta;
  return m.projectName + ' ' + m.platform + ' ' + m.formatVersion;
}, 'OK P Siemens 2.0');

run('export normalizes basic type and direction spelling', () => {
  const p = project();
  p.variables.imported[1].format = 'BOOL';
  p.ioMapping.physicalIOs[0].direction = 'in';
  const wb = S.buildWorkbook(ctx(p), 'Keyence');
  return wb.variables[1].dataType + ' ' + wb.physicalIOs[0].direction;
}, 'OK Bool Input');

run('export writes Unit config as a Unit Station variable and supplies the struct', () => {
  const p = project();
  p.unitConfig = { U1: { label: 'U1', unitIndex: 0, flags: { flagAuto: 'MR3001' }, io: { btnStart: 'MR3004' } } };
  const wb = S.buildWorkbook(ctx(p), 'Keyence');
  const u = wb.variables.find(v => v.label === 'U1');
  const st = wb.structs.find(s => s.name === 'Unit Station');
  return u.dataType + ' ' + u.isStruct + ' ' + JSON.stringify(u.signalAddresses) + ' | ' + st.signals.map(s => s.name).join(',');
}, 'OK Unit Station true {"flagAuto":"MR3001","btnStart":"MR3004"} | flagAuto,btnStart');

run('export supplies the Cylinder struct the app falls back to', () => {
  const p = project();
  p.variables.imported.push({ label: 'CYL9', format: 'Cylinder', kind: 'struct', signalAddresses: { CoilA: 'MR900' } });
  const c = Object.assign(ctx(p), { cylinderSignals: [{ id: 'cyl_coilA', name: 'CoilA', dataType: 'BOOL', varType: 'Output', comment: 'coil' }] });
  const wb = S.buildWorkbook(c, 'Keyence');
  return JSON.stringify(wb.structs.find(s => s.name === 'Cylinder').signals.map(({ row, ...x }) => x));
}, 'OK [{"name":"CoilA","dataType":"Bool","varType":"Output","comment":"coil"}]');

run('export keeps the first copy of a duplicated label', () => {
  const p = project();
  p.excelVars.push({ label: 'g_auto', format: 'Int', address: 'DM1' });
  return S.buildWorkbook(ctx(p), 'Keyence').variables.map(v => v.label + ':' + v.dataType).join(',');
}, 'OK CY1:Cyl,G_Auto:Bool');

// ---- Linked workbook (phase 4) ------------------------------------------------------------------------

run('fingerprint ignores diagrams and moves with managed data', () => {
  const p = project();
  const before = S.fingerprint(ctx(p));
  const same = S.fingerprint(ctx(project(), { state: { steps: [{ id: 's9', actions: [] }], transitions: [] } }));
  p.ioMapping.physicalIOs[0].plcAddress = 'R999';
  return [before === same, before === S.fingerprint(ctx(p)), /^[0-9a-f]+$/.test(before)].join(',');
}, 'OK true,false,true');

run('fingerprint ignores IO mapping entries (app-owned)', () => {
  const p = project();
  const before = S.fingerprint(ctx(p));
  p.ioMapping.entries.push({ physicalIOId: 'x', appVariable: 'G_Auto', status: 'manual' });
  return before === S.fingerprint(ctx(p));
}, 'OK true');

run('drift tells which side moved since the last sync', () => {
  const link = S.makeLink('C:\\w\\a.xlsx', 'Keyence', 'f1', 'p1', new Date(0));
  return [
    S.drift(link, { exists: true, hash: 'f1' }, 'p1'),
    S.drift(link, { exists: true, hash: 'f2' }, 'p1'),
    S.drift(link, { exists: true, hash: 'f1' }, 'p2'),
    S.drift(link, { exists: true, hash: 'f2' }, 'p2'),
    S.drift(link, { exists: false, hash: '' }, 'p1'),
    S.drift(link, { exists: true, hash: '' }, 'p1')
  ].join(',');
}, 'OK in-sync,file-changed,project-changed,both-changed,missing,unreadable');

run('link helpers: getLink, makeLink, samePath', () => {
  const p = project();
  const none = S.getLink(p);
  p.workbookLink = S.makeLink('C:/Work/Line.xlsx', '', 'h', 'p', new Date(Date.UTC(2026, 11, 4)));
  const link = S.getLink(p);
  return [none, link.platform, link.syncedAt, S.samePath('c:\\work\\LINE.xlsx', link.path), S.samePath('', ''), S.getLink({ workbookLink: { path: '' } })].join('|');
}, 'OK |Keyence|2026-12-04T00:00:00.000Z|true|false|');

run('workbook-managed variables exclude SymbolicBlock variables', () => {
  return [
    S.isManagedVariable({ label: 'A', format: 'Bool' }),
    S.isManagedVariable({ label: 'DB1', declarationMode: 'SymbolicBlock' })
  ].join(',');
}, 'OK true,false');

run('flow links: Sync shows the Flows sheet links as one row and Apply stores them', () => {
  const p = project(), wb = workbook();
  wb.flowLinks = [{ code: 'TransferShaft', diagram: 'TransferShaft', row: 2 }, { code: 'FL2', diagram: 'Station 2', row: 3 }];
  const first = rows(p, wb).filter(r => r.section === 'flow');
  applyAll(p, wb);
  const again = rows(p, wb).filter(r => r.section === 'flow').length;
  wb.flowLinks = [{ code: 'FL2', diagram: 'Station 3', row: 2 }];
  const changed = rows(p, wb).filter(r => r.section === 'flow')[0];
  return [first.map(r => r.kind + ' ' + r.id + ' ' + r.details.join(';')).join(), JSON.stringify(p.flowLinks), again, changed.kind + ' ' + changed.details.join(';')].join(' | ');
}, 'OK add flow:links + TransferShaft;+ FL2 → Station 2 | [{"code":"TransferShaft","diagram":"TransferShaft"},{"code":"FL2","diagram":"Station 2"}] | 0 | change ~ FL2 → Station 2  ⇒  FL2 → Station 3;− TransferShaft');

// Points sheet (servo points for the monitoring screens): one row per servo, applied per servo.
{
  const point = (variable, pointNo, name, position, unit = 'mm') => ({ variable, pointNo, name, position, unit, row: 2 });
  const ctx = p => ({ project: p, loadDiagram: () => null, unitSignals: UNIT_SIGNALS });
  const p = Object.assign(project(), { servoPoints: [{ variable: 'SV1', pointNo: 1, name: 'Wait', position: 0, unit: 'mm' }, { variable: 'SV9', pointNo: 1, name: '', position: null, unit: '' }] });
  const w = Object.assign(workbook(), { points: [point('sv1', 1, 'Wait', 5), point('SV1', 2, 'Pick', 120.5), point('SV2', 1, 'A', 90, 'deg')] });
  const rows = () => S.computeDiff(ctx(p), w).filter(r => r.section === 'point');
  run('points: one row per servo', () => rows().map(r => r.kind + ' ' + r.id + ' [' + r.details.join('; ') + ']').join(' | '),
    'OK change point:sv1 [~ 1 Wait 0 mm  ⇒  1 Wait 5 mm; + 2 Pick 120.5 mm] | remove point:sv9 [− 1] | add point:sv2 [+ 1 A 90 deg]');
  run('points: only the ticked servo is taken', () => { S.apply(ctx(p), w, ['point:sv1']); return p.servoPoints.map(q => q.variable + q.pointNo + '=' + q.position).join() + ' left ' + rows().map(r => r.id).join(); },
    'OK SV91=null,sv11=5,SV12=120.5 left point:sv9,point:sv2');
  run('points: the rest applied, then nothing differs; export writes them', () => { S.apply(ctx(p), w, rows().map(r => r.id)); return rows().length + ' ' + S.buildWorkbook(ctx(p), 'Keyence').points.length; }, 'OK 0 3');
  run('points: a workbook without the sheet and a project without points agree', () => S.computeDiff(ctx(project()), workbook()).filter(r => r.section === 'point').length, 'OK 0');
}

// Constants sheet: names used in the flows instead of numbers, one row each.
{
  const constant = (name, value, comment = '') => ({ name, value, comment, row: 2 });
  const flow = { state: { steps: [{ id: 's1', number: 3, actions: [{ variable: 'SV1.Cmd.PointNo', value: 'P_OLD' }] }], transitions: [{ id: 't1', condition: 'CMP(Count, C_MAX, >=)' }], connections: [] } };
  const p = Object.assign(project(), { diagrams: [{ id: 'd1', name: 'Auto' }], constants: [{ name: 'P_GAP', value: '2', comment: '' }, { name: 'P_OLD', value: '9', comment: '' }] });
  const ctx = q => ({ project: q, loadDiagram: () => flow, unitSignals: UNIT_SIGNALS });
  const w = Object.assign(workbook(), { constants: [constant('P_GAP', '3', 'Gắp'), constant('C_MAX', '50')], points: [{ variable: 'SV1', pointNo: 3, constant: 'P_GAP', name: '', position: null, unit: '', row: 2 }] });
  const rows = () => S.computeDiff(ctx(p), w).filter(r => r.section === 'constant');
  run('constants: changed, added, and gone with where it is used', () => rows().map(r => r.kind + ' ' + r.id + ' [' + r.details + '] ' + r.usages).join(' | '),
    'OK change constant:p_gap [2  ⇒  3 — Gắp]  | add constant:c_max [50]  | remove constant:p_old [9] Auto › step 3');
  run('constants: only the ticked ones are taken', () => { S.apply(ctx(p), w, ['constant:p_gap']); return p.constants.map(c => c.name + '=' + c.value).join() + ' left ' + rows().map(r => r.id).join(); },
    'OK P_OLD=9,P_GAP=3 left constant:c_max,constant:p_old');
  run('constants: all applied, then nothing differs; export writes them', () => { S.apply(ctx(p), w, S.computeDiff(ctx(p), w).map(r => r.id)); return S.computeDiff(ctx(p), w).length + ' ' + S.buildWorkbook(ctx(p), 'Keyence').constants.map(c => c.name).join(); }, 'OK 0 P_GAP,C_MAX');
  run('constants: a point given by a constant keeps its name', () => JSON.stringify(p.servoPoints) + ' ' + S.buildWorkbook(ctx(p), 'Keyence').points[0].constant, 'OK [{"variable":"SV1","pointNo":3,"constant":"P_GAP","name":"","position":null,"unit":""}] P_GAP');
  run('constants: a workbook without the sheet and a project without constants agree', () => S.computeDiff(ctx(project()), workbook()).filter(r => r.section === 'constant').length, 'OK 0');
}
