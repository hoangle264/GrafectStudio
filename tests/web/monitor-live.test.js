// Monitoring screens with live values (docs/DESIGN_MONITOR_SCREEN.md, section 4): states, times, limits, alarms, tags.
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console, Date };
vm.createContext(sandbox);
for (const [file, name] of [['plc-monitor', 'GrafcetStudioPlcMonitor'], ['flow-status', 'GrafcetStudioFlowStatus'], ['monitor-screen', 'GrafcetStudioMonitorScreen'], ['monitor-live', 'GrafcetStudioMonitorLive']])
  vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/editor/' + file + '.js'), 'utf8') + '\nthis.' + name + ' = ' + name + ';', sandbox);
const M = sandbox.GrafcetStudioMonitorScreen, L = sandbox.GrafcetStudioMonitorLive;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.stack; }
  const pass = got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const library = { devices: [
  { deviceId: 'cylinder', commands: {
    extend: { driveSignal: 'CoilA', complete: { sensor: 'Status.inCoilA' } }, retract: { driveSignal: 'CoilB', complete: { sensor: 'Status.inCoilB' } },
    'Cmd.CtrlWork': { driveSignal: 'Cmd.CtrlWork', complete: { sensor: 'LSH' } }, 'Cmd.CtrlHome': { driveSignal: 'Cmd.CtrlHome', complete: { sensor: 'LSL' } } },
    error: { errorSignal: 'Status.Error', errorIdSignal: 'Status.ErrorID', codes: [{ id: 'ExtendNG', code: 1, message: 'Cylinder extend timeout' }] } },
  { deviceId: 'servo', commands: { 'Cmd.Point': { driveSignal: 'Cmd.PointNo', valueSignal: 'Cmd.PointNo', complete: { sensor: 'Status.INP' } } } }
] };
const [cylinder, servo] = library.devices;
const CYL = ['LSH', 'LSL', 'Cmd.CtrlWork', 'Cmd.CtrlHome', 'Status.Error', 'Status.ErrorID'];
const cyl = L.rolesOf(CYL, cylinder), srv = L.rolesOf(['Cmd.PointNo', 'Status.INP'], servo);
const reader = values => name => (name in values ? values[name] : null);
const C = values => L.deviceState('cylinder', cyl, reader(values));
const S = (point, inp) => L.deviceState('servo', srv, reader({ 'Cmd.PointNo': point, 'Status.INP': inp }));
const AT = { home: C({ LSH: 0, LSL: 1 }), go: C({ LSH: 0, LSL: 0 }), work: C({ LSH: 1, LSL: 0 }), off: C({}) };
const T0 = new Date(2026, 11, 26, 8, 0, 0).getTime();

run('roles: from the names, and the library', () => [cyl.work, cyl.home, cyl.toWork, cyl.toHome, cyl.error, cyl.errorId, srv.point, srv.inPosition].join(), 'OK LSH,LSL,Cmd.CtrlWork,Cmd.CtrlHome,Status.Error,Status.ErrorID,Cmd.PointNo,Status.INP');
run('roles: a struct with other sensor names is read by the library', () => { const r = L.rolesOf(['CoilA', 'CoilB', 'Status.inCoilA', 'Status.inCoilB'], cylinder); return [r.work, r.home, r.toWork, r.toHome].join(); }, 'OK Status.inCoilA,Status.inCoilB,CoilA,CoilB');
run('roles: an error signal the struct lacks is not asked for, nothing without a library', () => JSON.stringify([L.rolesOf(['LSH', 'LSL'], cylinder).error, L.rolesOf(CYL).error, L.rolesOf(CYL).toWork]), 'OK ["","","Cmd.CtrlWork"]');

run('cylinder: Home, Work, under way, unread', () => [AT.home, AT.work, AT.go, AT.off].map(s => s.text).join(), 'OK HOME,WORK,ĐANG ĐI,CHƯA ĐỌC ĐƯỢC');
run('cylinder: both sensors, and no sensor without a command', () => [C({ LSH: 1, LSL: 1 }), C({ LSH: 0, LSL: 0, 'Cmd.CtrlWork': 0, 'Cmd.CtrlHome': 0 })].map(s => s.text).join(), 'OK CẢ 2 CẢM BIẾN,GIỮA HÀNH TRÌNH');
run('cylinder: one sensor on is enough, one off and one unread is not', () => [C({ LSH: 1 }), C({ LSH: 0 })].map(s => s.text).join(), 'OK WORK,CHƯA ĐỌC ĐƯỢC');
run('servo: point, under way, point unread, no INP in the struct', () => [S(2, 1), S(2, 0), S(null, 1), L.deviceState('servo', L.rolesOf(['Pos']), reader({}))].map(s => s.text).join(), 'OK ĐIỂM 2,ĐANG ĐI,ĐÃ TỚI,THIẾU INP');

run('error: none, by code, unknown code, unread', () => [[0, 1], [1, 1], [1, 9], [1, null], [null, 1]].map(([e, id]) => String(L.errorOf(cyl, reader({ 'Status.Error': e, 'Status.ErrorID': id })))).join('|'), 'OK |ExtendNG: Cylinder extend timeout|Lỗi mã 9|Lỗi|null');
run('error: a servo without an error signal never has one', () => JSON.stringify(L.errorOf(srv, reader({}))), 'OK ""');

const walk = steps => steps.reduce((t, [state, at]) => L.track(t, state, T0 + at), undefined);
run('times: a stroke is measured from leaving to arriving', () => { const t = walk([[AT.home, 0], [AT.go, 1000], [AT.go, 1400], [AT.work, 1700]]); return t.took.work + ' ' + L.infoText(t, cyl, T0 + 9000); }, 'OK 700 Đi hết 0,7 s');
run('times: a stroke already under way when watching began is not measured', () => { const t = walk([[AT.go, 0], [AT.work, 700]]); return t.took.work + ' ' + L.infoText(t, cyl, T0 + 3900); }, 'OK undefined Đã 3 s');
run('times: at least this long when it began before', () => L.infoText(walk([[AT.home, 0]]), cyl, T0 + 12000), 'OK Đã ≥ 12 s');
run('under way: heading from the end it left, or from the command', () => [walk([[AT.home, 0], [AT.go, 1000]]), walk([[AT.home, 0], [C({ LSH: 0, LSL: 0, 'Cmd.CtrlWork': 0, 'Cmd.CtrlHome': 1 }), 1000]])].map(t => L.infoText(t, cyl, T0 + 1400)).join(), 'OK Tới LSH · 0,4 s,Tới LSL · 0,4 s');
run('told to go but still on its sensor', () => L.infoText(walk([[AT.home, 0], [C({ LSH: 0, LSL: 1, 'Cmd.CtrlWork': 1, 'Cmd.CtrlHome': 0 }), 4000]]), cyl, T0 + 5000), 'OK Có lệnh Work · ≥ 5 s');
run('unread after good values: the last state stays, with its time', () => { const t = walk([[AT.home, 0], [AT.work, 1000], [AT.off, 5000], [AT.off, 9000]]); return t.state.text + ' ' + L.infoText(t, cyl, T0 + 9000); }, 'OK WORK Giá trị lúc 08:00:05');
run('read again: the standing time is only known from here on', () => { const t = walk([[AT.home, 0], [AT.off, 5000], [AT.home, 8000]]); return t.partial + ' ' + (t.since - T0) + ' ' + t.lost; }, 'OK true 8000 0');
run('servo: a move to a point', () => { const t = walk([[S(1, 1), 0], [S(2, 0), 1000], [S(2, 1), 2200]]); return L.infoText(walk([[S(1, 1), 0], [S(2, 0), 1000]]), srv, T0 + 1300) + ' / ' + L.infoText(t, srv, T0 + 3000); }, 'OK Tới điểm 2 · 0,3 s / Đi hết 1,2 s');

const use = value => ({ value });
run('servo points: those of the flows, else 1 to 3', () => [L.stopsOf([use('30'), use('10'), use('10'), use('D5')]), L.stopsOf([use('2')])].map(s => s.join()).join(' / '), 'OK 10,30 / 1,2,3');
run('servo place: a stop, between stops, beyond them', () => [1, 3, 2, 0, 9].map(p => L.stopAt(p, [1, 3, 5])).join(), 'OK 0,0.5,0.25,0,1');
run('cylinder place', () => [AT.home, AT.go, AT.work, AT.off].map(s => L.position('cylinder', s, [])).join(), 'OK 0,0.5,1,0');

const number = (low, high, unit = 'MPa') => ({ id: 'n', type: 'number', props: { low, high, unit } });
run('limits: outside, and back only 2% inside', () => { let s = ''; return [0.5, 0.61, 0.599, 0.59, 0.39].map(v => (s = L.limitState(s, number(0.4, 0.6), v)) || '-').join(); }, 'OK -,high,high,-,low');
run('limits: only one, in words', () => [L.limitState('', number(null, 10), 11), L.limitState('', number(5, null), 4), L.limitText(number(0.4, 0.6), 'high')].join(), 'OK high,low,Cao hơn 0,6 MPa');
run('number text', () => [1292, 0.52, 123.4567, -36, 0.1 + 0.2].map(L.numberText).join(' '), 'OK 1292 0,52 123,46 -36 0,3');
run('scale: the normal range is the middle half', () => [0.4, 0.5, 0.6, 9].map(v => L.scaleAt(number(0.4, 0.6), v)).map(v => v.toFixed(2)).join() + L.scaleAt(number(null, 1), 1), 'OK 0.25,0.50,0.75,1.00null');
run('lamp on bit 0', () => { const lamp = { props: { onWhen: '0', meaning: 'err' } }; return [0, 1, null].map(v => L.lampText(lamp, L.lampOn(lamp, v))).join(); }, 'OK LỖI,BÌNH THƯỜNG,–');

const src = (on, text = 'E', key = 'a') => [{ key, level: 1, on, name: key, text }];
const alarms = steps => steps.reduce((list, [s, at]) => L.updateAlarms(list, s, at, () => false), []);
run('alarm: comes, gets its code, ends, comes again', () => alarms([[src(true, 'Lỗi'), 1], [src(true, 'ExtendNG'), 2], [src(false), 3], [src(true), 4]]).map(a => a.text + a.since + '-' + a.end).join(), 'OK E4-0,ExtendNG1-3');
run('alarm: unread keeps it, a deleted item ends it', () => [alarms([[src(true), 1], [src(null), 2]])[0].end, alarms([[src(true), 1], [[], 2]])[0].end].join(), 'OK 0,2');
run('alarm: nothing changed = the same list', () => { const list = alarms([[src(true), 1]]); return L.updateAlarms(list, src(true), 9, () => false) === list; }, 'OK true');
run('alarm: at most 50 ended ones are kept, all open ones', () => { let list = []; for (let i = 0; i < 80; i++) { list = L.updateAlarms(list, src(true), i, () => false); list = L.updateAlarms(list, src(false), i, () => false); } list = L.updateAlarms(list, src(true), 99, () => true); return list.length + ' ' + list[0].partial; }, 'OK 51 true');

const signals = names => names.map(name => ({ name }));
const known = M.catalog([{ label: 'CY01', format: 'Cylinder', signals: signals([...CYL, 'Cmd.Lock']) }, { label: 'SV01', format: 'Servo', signals: signals(['Cmd.PointNo', 'Status.INP', 'Pos']) }]);
const item = (id, type, variable, props = {}) => ({ id, type, x: 0, y: 0, angle: 0, variable, props: { ...Object.fromEntries(M.SPECS[type].fields.map(f => [f.key, f.def])), ...props } });
const screens = [{ id: 's1', name: '1', items: [item('c', 'cylinder', 'cy01'), item('l', 'lamp', 'Auto'), item('t', 'text', 'Show'), item('x', 'cylinder', 'GONE')] },
  { id: 's2', name: '2', items: [item('v', 'servo', 'SV01'), item('p', 'number', 'Air', { low: 1 }), item('q', 'number', 'Count'), item('e', 'lamp', 'Stop', { meaning: 'err' }), item('w', 'rect', undefined)] }];
const address = { 'CY01.LSH': 'R34100', 'CY01.Status.Error': 'Flags.3' };
const bounds = L.bind(screens, known, library, name => address[name] || name);
run('bound: only items with a variable the project has', () => bounds.map(b => b.item.id).join(''), 'OK cltvpqe');
run('tags: the screen shown, and what can raise an alarm elsewhere', () => L.tagsToRead(bounds, 's1', '').join(), 'OK R34100,CY01.LSL,CY01.Cmd.CtrlWork,CY01.Cmd.CtrlHome,Flags,CY01.Status.ErrorID,Auto,Show,Air,Stop');
run('tags: tab closed = alarms only', () => L.tagsToRead(bounds, null, 'c').join(), 'OK Flags,CY01.Status.ErrorID,Air,Stop');
run('tags: all signals of the picked device', () => L.tagsToRead(bounds, 's2', 'v').join(), 'OK Flags,CY01.Status.ErrorID,SV01.Cmd.PointNo,SV01.Status.INP,SV01.Pos,Air,Count,Stop');
run('uses: actions by device', () => { const u = M.usesByDevice([{ id: 'f', steps: [{ id: 'a', number: 3, actions: [{ variable: 'CY01.Cmd.CtrlWork' }, { variable: 'Lamp' }, { variable: 'SV01.Cmd.PointNo', value: '2' }] }, { id: 'b', number: 4 }] }]); return [...u].map(([k, v]) => k + ':S' + v[0].stepNumber + v[0].signal + '=' + v[0].value).join(); }, 'OK cy01:S3Cmd.CtrlWork=,sv01:S3Cmd.PointNo=2');
