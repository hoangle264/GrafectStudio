// Device Library editor model (GrafcetStudioDeviceLibrary): file <-> form, and the rules DeviceLibraryValidator.cs runs.
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console };
vm.createContext(sandbox);
const load = file => vm.runInContext(fs.readFileSync(path.join(repo, file), 'utf8'), sandbox);
load('src/web/js/core/struct-nesting.js');
load('src/web/js/editor/device-library.js');
vm.runInContext('this.D = GrafcetStudioDeviceLibrary;', sandbox);
const D = sandbox.D;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

// Devices.sample.json of the handoff.
const sample = () => ({
  devices: [
    {
      deviceId: 'Cylinder', name: 'Cylinder',
      commands: {
        extend: { actionLabel: 'Cylinder Extend', driveSignal: 'Cmd.CtrlWork',
          interlock: { signal: 'Cmd.ILockA', label: 'Cylinder Extend Interlock', requiredState: 'ON' },
          complete: { sensor: 'Status.InCoilA', sensorLabel: 'Cylinder Extend Complete' } },
        retract: { actionLabel: 'Cylinder Retract', driveSignal: 'Cmd.CtrlHome',
          interlock: { signal: 'Cmd.ILockB', label: 'Cylinder Retract Interlock', requiredState: 'ON' },
          complete: { sensor: 'Status.InCoilB', sensorLabel: 'Cylinder Retract Complete' } }
      },
      error: { errorSignal: 'Status.Error', errorIdSignal: 'Status.ErrorID', codes: [
        { id: 'ExtendNG', code: 1, message: 'Cylinder extend NG' },
        { id: 'RetractNG', code: 2, message: 'Cylinder retract NG' },
        { id: 'BothSensor', code: 3, message: 'High and low limit both ON' }] }
    },
    {
      deviceId: 'Servo', name: 'Servo',
      commands: {
        home: { actionLabel: 'Servo Home', driveSignal: 'Cmd.Home',
          interlock: { signal: 'Cmd.ILockHome', label: 'Servo Home Interlock', requiredState: 'ON' },
          complete: { sensor: 'Status.Homed', sensorLabel: 'Servo Home Complete' } },
        move: { actionLabel: 'Servo Move', valueSignal: 'Cmd.PointNo', dataType: 'INT', driveSignal: 'Cmd.MoveAbs',
          complete: { sensor: 'Status.INP', sensorLabel: 'Servo Move Complete' } }
      },
      error: { errorSignal: 'Status.Error', errorIdSignal: 'Status.ErrorID', codes: [
        { id: 'HomeNG', code: 1, message: 'Servo home NG' }, { id: 'MoveNG', code: 2, message: 'Servo move NG' }] }
    }
  ]
});

const structs = {
  Cylinder: ['Cmd.CtrlWork', 'Cmd.CtrlHome', 'Cmd.ILockA', 'Cmd.ILockB', 'Status.InCoilA', 'Status.InCoilB', 'Status.Error', 'Status.ErrorID'],
  Servo: ['Cmd.Home', 'Cmd.ILockHome', 'Cmd.PointNo', 'Cmd.MoveAbs', 'Status.Homed', 'Status.INP', 'Status.Error', 'Status.ErrorID']
};

// Drops empty keys / nulls, as the host's writer does, so the two forms can be compared.
const compact = value => {
  if (Array.isArray(value)) return value.map(compact);
  if (value && typeof value === 'object') {
    const out = {};
    Object.keys(value).sort().forEach(key => {
      const v = compact(value[key]);
      if (v === null || v === '' || v === undefined) return;
      out[key] = v;
    });
    return out;
  }
  return value;
};

const issuesOf = (devices, s = structs) => D.validate(devices, s).map(i => `${i.level}:${i.field || '-'}${i.row !== undefined ? '#' + i.row : ''}`).join(' ');
const cylinder = (commands, extra) => [Object.assign(D.newDevice('Cylinder'), { commands }, extra || {})];
const cmd = (name, fields) => Object.assign(D.newCommand(name), fields || {});

run('sample round-trips through the form unchanged',
  () => JSON.stringify(compact(D.toFile(D.fromFile(sample())))) === JSON.stringify(compact(sample())), 'OK true');
run('value command keeps its kind', () => D.fromFile(sample())[1].commands[1].kind, 'OK value');
run('sample has no issues', () => D.validate(D.fromFile(sample()), structs).length, 'OK 0');

run('empty deviceId is an error', () => issuesOf([D.newDevice('')]), 'OK error:deviceId warning:-');
run('deviceId repeated ignoring case', () => issuesOf([D.newDevice('Cylinder'), D.newDevice('cylinder')]).split(' ').filter(x => x === 'error:deviceId').length, 'OK 2');
run('command without name, repeated name', () => issuesOf(cylinder([cmd('', { driveSignal: 'Cmd.CtrlWork' }), cmd('a', { driveSignal: 'Cmd.CtrlHome' }), cmd('A', { driveSignal: 'Cmd.ILockA' })])),
  'OK error:command error:command error:command');
run('bit command needs a drive', () => issuesOf(cylinder([cmd('extend')])), 'OK error:driveSignal');
run('value command needs a value signal', () => issuesOf(cylinder([cmd('move', { kind: 'value', driveSignal: 'Cmd.CtrlWork' })])), 'OK error:valueSignal');
run('signal not in Struct Data (exact case)', () => issuesOf(cylinder([cmd('extend', { driveSignal: 'cmd.ctrlwork' })])), 'OK error:driveSignal');
run('interlock / complete not in Struct Data', () => issuesOf(cylinder([cmd('extend', {
  driveSignal: 'Cmd.CtrlWork', interlock: { signal: 'Cmd.X', label: '', requiredState: 'ON' }, complete: { sensor: 'Status.X', sensorLabel: '', value: null } })])),
  'OK error:interlock error:complete');
run('no Struct Data: warning, signals not checked', () => issuesOf([Object.assign(D.newDevice('Gripper'), { commands: [cmd('open', { driveSignal: 'Any.Thing' })] })]), 'OK warning:deviceId');
run('two commands on one drive warn', () => issuesOf(cylinder([cmd('extend', { driveSignal: 'Cmd.CtrlWork' }), cmd('push', { driveSignal: 'Cmd.CtrlWork' })])),
  'OK warning:driveSignal warning:driveSignal');
run('no commands warns', () => issuesOf(cylinder([])), 'OK warning:-');
run('codes need both error signals', () => issuesOf(cylinder([cmd('extend', { driveSignal: 'Cmd.CtrlWork' })], { codes: [{ id: 'A', code: '1', message: '' }] })),
  'OK error:errorSignal error:errorIdSignal');
run('error rows: id / code rules', () => issuesOf(cylinder([cmd('extend', { driveSignal: 'Cmd.CtrlWork' })], {
  errorSignal: 'Status.Error', errorIdSignal: 'Status.ErrorID',
  codes: [{ id: 'A', code: '1' }, { id: 'a', code: '1' }, { id: '', code: '2' }, { id: 'B', code: '-1' }, { id: 'C', code: 'x' }, { id: 'D', code: '1.5' }] })),
  'OK error:errorCodeId#0 error:errorCode#0 error:errorCodeId#1 error:errorCode#1 error:errorCodeId#2 error:errorCode#3 error:errorCode#4 error:errorCode#5');

run('bit command sends no value signal / data type', () => {
  const file = D.toFile(cylinder([cmd('extend', { driveSignal: 'Cmd.CtrlWork', valueSignal: 'Cmd.X', dataType: 'INT' })]));
  const c = file.devices[0].commands.extend;
  return `${c.valueSignal}|${c.dataType}`;
}, 'OK |');
run('value command always sends a data type', () => D.toFile(cylinder([cmd('move', { kind: 'value', valueSignal: 'Cmd.CtrlWork' })])).devices[0].commands.move.dataType, 'OK INT');
run('renaming clears generated labels only', () => {
  const device = D.fromFile(sample())[0];
  const old = Object.assign({}, device);
  const extend = device.commands[0];
  D.clearGeneratedLabels(extend, old, 'extend');
  const retract = device.commands[1];
  retract.actionLabel = 'Typed by hand';
  D.clearGeneratedLabels(retract, old, 'retract');
  return `${extend.actionLabel}|${extend.interlock.label}|${extend.complete.sensorLabel}|${retract.actionLabel}`;
}, 'OK |||Typed by hand');
run('struct signals: leaf paths, nested, app-only left out', () => {
  const devices = [
    { id: 't1', name: 'Cylinder', signals: [{ id: 's1', name: 'Cmd', dataType: 'CylCmd' }, { id: 's2', name: 'Note', dataType: 'Int', appOnly: true }] },
    { id: 't2', name: 'CylCmd', signals: [{ id: 'a', name: 'CtrlWork', dataType: 'Bool' }] }
  ];
  return JSON.stringify(D.structSignals(devices));
}, 'OK {"Cylinder":["Cmd.CtrlWork"],"CylCmd":["CtrlWork"]}');
run('signalsFor matches the name ignoring case', () => D.signalsFor(structs, 'cylinder').length, 'OK 8');
run('free structs', () => D.freeStructs([D.newDevice('servo')], Object.keys(structs)).join(','), 'OK Cylinder');
run('device struct names leave out members and system structs', () => D.deviceStructNames([
  { id: 't1', name: 'Cylinder', signals: [{ id: 's1', name: 'Cmd', dataType: 'CylCmd' }] },
  { id: 't2', name: 'CylCmd', signals: [{ id: 'a', name: 'CtrlWork', dataType: 'Bool' }] },
  { id: 't3', name: 'Unit Station', signals: [] }
]).join(','), 'OK Cylinder');

// Same canonical form for both sides: keys sorted, nothing dropped (the preview must equal the file exactly).
const canon = value => Array.isArray(value) ? value.map(canon)
  : value && typeof value === 'object' ? Object.keys(value).sort().reduce((o, k) => (o[k] = canon(value[k]), o), {}) : value;
run('preview of each sample device is that device exactly', () =>
  D.fromFile(sample()).every((device, i) => JSON.stringify(canon(D.preview(device))) === JSON.stringify(canon(sample().devices[i]))), 'OK true');
run('preview fills labels and state, leaves out empty parts', () => JSON.stringify(D.preview(Object.assign(D.newDevice('Cylinder'), {
  name: '', errorSignal: 'Status.Error',
  commands: [cmd(' extend ', { driveSignal: ' Cmd.CtrlWork ', interlock: { signal: 'Cmd.ILockA', label: '', requiredState: '' }, complete: { sensor: 'Status.InCoilA', sensorLabel: '', value: null } })]
}))), 'OK {"deviceId":"Cylinder","name":"Cylinder","commands":{"extend":{"actionLabel":"Cylinder Extend","driveSignal":"Cmd.CtrlWork",' +
  '"interlock":{"signal":"Cmd.ILockA","label":"Cylinder Extend Interlock","requiredState":"ON"},"complete":{"sensor":"Status.InCoilA","sensorLabel":"Cylinder Extend Complete"}}}}');
run('preview of a value command', () => JSON.stringify(D.preview(Object.assign(D.newDevice('Servo'), {
  commands: [cmd('move', { kind: 'value', valueSignal: 'Cmd.PointNo', dataType: 'DINT', actionLabel: 'Go' })] })).commands.move),
  'OK {"actionLabel":"Go","valueSignal":"Cmd.PointNo","dataType":"DINT"}');
run('preview writes codes as numbers', () => JSON.stringify(D.preview(Object.assign(D.newDevice('Cylinder'), {
  errorSignal: 'Status.Error', errorIdSignal: 'Status.ErrorID', codes: [{ id: 'A', code: '7', message: 'm' }] })).error.codes),
  'OK [{"id":"A","code":7,"message":"m"}]');
run('next error code', () => [D.nextErrorCode(D.newDevice('X')), D.nextErrorCode(D.fromFile(sample())[0]),
  D.nextErrorCode(Object.assign(D.newDevice('X'), { codes: [{ id: 'a', code: 'x', message: '' }, { id: 'b', code: '4', message: '' }] }))].join(','), 'OK 1,4,5');
run('row and tab levels', () => {
  const devices = cylinder([cmd('extend')], { codes: [{ id: '', code: '1', message: '' }] });
  const issues = D.validate(devices, structs);
  return [D.rowLevel(issues, 0, 0, 'errorCodeId'), D.rowLevel(issues, 0, 0, 'errorCode') || '-', D.tabLevel(issues, 0, false), D.tabLevel(issues, 0, true)].join(',');
}, 'OK error,-,error,error');

// ---- Phase 4: suggestions from signal names, clone ----
const sig = (path, dataType) => ({ path, dataType: dataType || 'Bool' });
const brief = s => s.commands.map(c => `${c.name}[${c.kind}] d=${c.driveSignal} il=${c.interlock.signal} done=${c.complete.sensor}` +
  (c.kind === 'value' ? ` v=${c.valueSignal}:${c.dataType}` : '')).join(' ; ') + ` | err=${s.errorSignal}/${s.errorIdSignal}`;
run('suggest: cylinder pairs in order', () => brief(D.suggest([
  sig('Cmd.CtrlWork'), sig('Cmd.CtrlHome'), sig('Cmd.ILockA'), sig('Cmd.ILockB'),
  sig('Status.InCoilA'), sig('Status.InCoilB'), sig('Status.Error'), sig('Status.ErrorID', 'Int')])),
  'OK Cmd.CtrlWork[bit] d=Cmd.CtrlWork il=Cmd.ILockA done=Status.InCoilA ; Cmd.CtrlHome[bit] d=Cmd.CtrlHome il=Cmd.ILockB done=Status.InCoilB | err=Status.Error/Status.ErrorID');
run('suggest: pairs by topic, leaves the rest empty', () => brief(D.suggest([
  sig('Cmd.Home'), sig('Cmd.ILockHome'), sig('Cmd.PointNo', 'Int'), sig('Cmd.MoveAbs'), sig('Status.Homed'), sig('Status.INP')])),
  'OK Cmd.Home[bit] d=Cmd.Home il=Cmd.ILockHome done=Status.Homed ; Cmd.MoveAbs[bit] d=Cmd.MoveAbs il= done= ; Cmd.PointNo[value] d= il= done= v=Cmd.PointNo:INT | err=/');
run('suggest: value command takes the Start bit as its drive', () => brief(D.suggest([
  sig('Cmd.Point', 'DInt'), sig('Cmd.Start'), sig('Cmd.ServoOn'), sig('Sts.InPos')])),
  'OK Cmd.ServoOn[bit] d=Cmd.ServoOn il= done= ; Cmd.Point[value] d=Cmd.Start il= done= v=Cmd.Point:DINT | err=/');
run('suggested commands pass the rules', () => {
  const s = D.suggest(structs.Cylinder.map(p => sig(p, p === 'Status.ErrorID' ? 'Int' : 'Bool')));
  return D.validate([Object.assign(D.newDevice('Cylinder'), { commands: s.commands, errorSignal: s.errorSignal, errorIdSignal: s.errorIdSignal })], structs).length;
}, 'OK 0');
run('signalInfo: nested leaves with types', () => JSON.stringify(D.signalInfo([
  { id: 't1', name: 'Cyl', signals: [{ id: 's1', name: 'Cmd', dataType: 'CylCmd' }, { id: 's2', name: 'Note', dataType: 'String', appOnly: true }] },
  { id: 't2', name: 'CylCmd', signals: [{ id: 'a', name: 'CtrlWork', dataType: 'Bool' }] }], 'cyl')), 'OK [{"path":"Cmd.CtrlWork","dataType":"Bool"}]');
run('clone: no deviceId, generated labels cleared, hand labels kept, deep copy', () => {
  const device = D.fromFile(sample())[0];
  device.commands[1].actionLabel = 'Mine';
  const copy = D.cloneDevice(device);
  copy.commands[0].driveSignal = 'X';
  return [copy.deviceId || '-', copy.commands[0].actionLabel || '-', copy.commands[1].actionLabel, device.commands[0].driveSignal, copy.codes.length].join(',');
}, 'OK -,-,Mine,Cmd.CtrlWork,3');

// ---- Monitor section (symbols of the monitoring screens) ----
const mon = (monitor, id = 'Cylinder') => ({ deviceId: id, name: id, commands: { a: { driveSignal: 'Cmd.CtrlWork' } }, monitor });
const monIssues = monitor => D.validate(D.fromFile({ devices: [mon(monitor)] }), structs).map(i => i.level + ':' + i.field).join(' ') || 'none';
run('monitor: kept by the form, trimmed, empty signals left out', () => JSON.stringify(D.toFile(D.fromFile({ devices: [mon({ symbol: 'cylinder', work: ' Status.InCoilA ', home: '' })] })).devices[0].monitor), 'OK {"symbol":"cylinder","work":"Status.InCoilA"}');
run('monitor: none for a device without it, nor without a symbol', () => [undefined, {}, { work: 'x' }].map(m => 'monitor' in D.preview(D.fromFile({ devices: [mon(m)] })[0])).join(), 'OK false,false,false');
run('monitor: rules', () => [{ symbol: 'cylinder', work: 'Status.InCoilA' }, { symbol: 'cylinder', work: 'LSH' }, { symbol: 'laser' }, { work: 'Status.InCoilA' }].map(monIssues).join(' / '), 'OK none / error:monitor.work / warning:monitorSymbol / warning:monitorSymbol');
run('monitor: levels on its own tab only', () => { const i = D.validate(D.fromFile({ devices: [mon({ symbol: 'cylinder', work: 'LSH' })] }), structs); return [D.monitorLevel(i, 0), D.tabLevel(i, 0, false), D.tabLevel(i, 0, true)].join(); }, 'OK error,,');
run('monitor: roles by what they mean, none for an unknown symbol', () => JSON.stringify([D.monitorRoles(mon({ symbol: 'valve', open: 'A', toOpen: 'B', run: 'C' })), D.monitorRoles(mon({ symbol: 'laser' })), D.monitorRoles(null)]), 'OK [{"symbol":"valve","roles":{"work":"A","toWork":"B"}},null,null]');
run('monitor: the host knows the same symbols', () => { const cs = fs.readFileSync(path.join(repo, 'src/GrafcetStudio.App/DeviceLibrary/DeviceLibraryFile.cs'), 'utf8'), list = /MonitorSymbols =[^{]*\{([^}]*)\}/.exec(cs)[1]; return JSON.stringify(list.match(/\w+/g).sort()) === JSON.stringify(Object.keys(D.MONITOR_SYMBOLS).sort()); }, 'OK true');
