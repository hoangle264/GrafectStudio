// Monitoring screens with live values (docs/DESIGN_MONITOR_SCREEN.md, section 4): states, times, limits, alarms, tags.
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console, Date };
vm.createContext(sandbox);
for (const [file, name] of [['device-library', 'GrafcetStudioDeviceLibrary'], ['plc-monitor', 'GrafcetStudioPlcMonitor'], ['flow-status', 'GrafcetStudioFlowStatus'], ['monitor-screen', 'GrafcetStudioMonitorScreen'], ['monitor-live', 'GrafcetStudioMonitorLive']])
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
run('roles: the complete signals of the library go before LSH and LSL', () => { const r = L.rolesOf(['LSL', 'LSH', 'Cmd.CtrlWork', 'Cmd.CtrlHome', 'CoilA', 'CoilB', 'Status.inCoilA', 'Status.inCoilB'], cylinder); return [r.work, r.home, r.toWork, r.toHome].join(); }, 'OK Status.inCoilA,Status.inCoilB,CoilA,CoilB');
run('roles: no complete in the library, or no library: LSH and LSL', () => [{ deviceId: 'cylinder', commands: { extend: { driveSignal: 'CoilA' }, retract: { driveSignal: 'CoilB', complete: { sensor: 'Nope' } } } }, null].map(d => { const r = L.rolesOf(['LSL', 'LSH', 'CoilA', 'CoilB'], d); return r.work + ' ' + r.home; }).join(), 'OK LSH LSL,LSH LSL');
run('roles: an error signal the struct lacks is not asked for, nothing without a library', () => JSON.stringify([L.rolesOf(['LSH', 'LSL'], cylinder).error, L.rolesOf(CYL).error, L.rolesOf(CYL).toWork]), 'OK ["","","Cmd.CtrlWork"]');

run('cylinder: Home, Work, under way, unread', () => [AT.home, AT.work, AT.go, AT.off].map(s => s.text).join(), 'OK HOME,WORK,ĐANG ĐI,CHƯA ĐỌC ĐƯỢC');
run('cylinder: both sensors, and no sensor without a command', () => [C({ LSH: 1, LSL: 1 }), C({ LSH: 0, LSL: 0, 'Cmd.CtrlWork': 0, 'Cmd.CtrlHome': 0 })].map(s => s.text).join(), 'OK CẢ 2 CẢM BIẾN,GIỮA HÀNH TRÌNH');
run('cylinder: one sensor on is enough, one off and one unread is not', () => [C({ LSH: 1 }), C({ LSH: 0 })].map(s => s.text).join(), 'OK WORK,CHƯA ĐỌC ĐƯỢC');
const one = (signals, values) => { const s = L.deviceState('cylinder', L.rolesOf(signals, cylinder), reader(values)); return s.text + (s.told ? '*' : ''); };
const HALF = ['LSH', 'Cmd.CtrlWork', 'Cmd.CtrlHome'];
run('cylinder in simulation: complete on, real sensors off', () => { const all = ['LSL', 'LSH', 'CoilA', 'CoilB', 'Status.inCoilA', 'Status.inCoilB']; return [[1, 0], [0, 1], [0, 0]].map(([a, b]) => one(all, { LSH: 0, LSL: 0, CoilA: 1, CoilB: 0, 'Status.inCoilA': a, 'Status.inCoilB': b })).join(); }, 'OK WORK,HOME,ĐANG ĐI');
run('cylinder with one signal: the other end by the command, marked', () => [[1, 1, 0], [0, 1, 0], [0, 0, 1], [0, 0, 0], [0, null, null], [null, 0, 1]].map(([LSH, w, h]) => one(HALF, { LSH, 'Cmd.CtrlWork': w, 'Cmd.CtrlHome': h })).join(), 'OK WORK,ĐANG ĐI,HOME*,KHÔNG Ở WORK,CHƯA ĐỌC ĐƯỢC,CHƯA ĐỌC ĐƯỢC');
run('cylinder with one signal at Home, one with a spring, one without commands', () => [one(['LSL', 'Cmd.CtrlWork', 'Cmd.CtrlHome'], { LSL: 0, 'Cmd.CtrlWork': 1, 'Cmd.CtrlHome': 0 }), one(['LSH', 'Cmd.CtrlWork'], { LSH: 0, 'Cmd.CtrlWork': 0 }), one(['LSH'], { LSH: 0 })].join(), 'OK WORK*,HOME*,KHÔNG Ở WORK');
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

const signals = names => names.map(name => ({ name }));
const use = value => ({ value }), axis = { type: 'servo', props: {} }, table = (stations, way) => ({ type: 'table', props: { stations, way } });
const point = (pointNo, position, name = '', unit = 'mm') => ({ variable: 'SV01', pointNo, name, position, unit }), plain = stops => stops.map(s => s.point + '@' + Number(s.at.toFixed(3))).join(' ');
run('servo points: those of the flows, else 1 to 3', () => [L.stopsOf(axis, [use('30'), use('10'), use('10'), use('D5')]), L.stopsOf(axis, [use('2')])].map(plain).join(' / '), 'OK 10@0 30@1 / 1@0 2@0.5 3@1');
run('servo points: a constant stands for its number and names the point', () => {
  const values = new Map([['p_gap', 4], ['r_x', 1.5]]);
  return L.stopsOf(axis, [use('1'), use('P_GAP'), use('P_NONE'), use('R_X')], [], values).map(s => s.point + s.name).join() + ' ' + L.stopsOf(axis, [], [{ ...point(2, 9), constant: 'P_THA' }]).map(s => s.name);
}, 'OK 1,4P_GAP P_THA');
run('points to add: those of the flows the sheet lacks, the constant kept, else those drawn', () => {
  const values = new Map([['p_gap', 4]]), sv = { ...axis, variable: 'SV01' }, line = list => list.map(p => p.variable + p.pointNo + (p.constant || '') + p.unit + p.position).join();
  return [line(L.pointsToAdd(sv, [use('P_GAP'), use('1'), use('4'), use('X')], [point(1, 5)], values)), line(L.pointsToAdd(sv, [])), line(L.pointsToAdd(sv, [], [point(1, 5)])), line(L.pointsToAdd({ ...table(2), variable: 'T' }, []))].join(' ; ');
}, 'OK SV014P_GAPmmnull ; SV011mmnull,SV012mmnull,SV013mmnull ;  ; T1degnull,T2degnull');
run('servo points: where the sheet says, 0 is on the axis too', () => [L.stopsOf(axis, [use('7')], [point(2, 300), point(1, 100), point(3, 400)]), L.stopsOf(axis, [], [point(1, -100), point(2, 100)])].map(plain).join(' / '), 'OK 1@0.25 2@0.75 3@1 / 1@0 2@1');
run('servo points: a position missing = evenly, the names stay', () => { const s = L.stopsOf(axis, [], [point(1, 0, 'Chờ'), point(2, null, 'Gắp'), point(3, 900)]); return plain(s) + ' ' + s[1].name; }, 'OK 1@0 2@0.5 3@1 Gắp');
run('table: stations by number, also when the flows use only some', () => [L.stopsOf(table(4), [use('1'), use('3')]), L.stopsOf(table(4), [use('0')]), L.stopsOf(table(4), [use('10'), use('20'), use('30'), use('40')])].map(plain).join(' / '), 'OK 1@0 2@0.25 3@0.5 4@0.75 / 0@0 1@0.25 2@0.5 3@0.75 / 10@0 20@0.25 30@0.5 40@0.75');
run('table: degrees of the sheet, millimetres are not taken for them', () => [['deg', 'deg'], ['mm', 'mm']].map(([a, b]) => plain(L.stopsOf(table(4), [], [point(1, 45, '', a), point(2, 270, '', b)]))).join(' / '), 'OK 1@0.125 2@0.75 / 1@0 2@0.25 3@0.5 4@0.75');
run('table: from the last station on to the first, never back (270 to 0 degrees)', () => { let t; return [0, 0.25, 0.5, 0.75, 0, 0, 0.75, 0.25].map(a => (t = L.turnOn(t, a)) * 360).join(); }, 'OK 0,90,180,270,360,360,630,810');
run('table: a third of a turn over and over does not gain a turn by rounding', () => { let t; for (let i = 0; i < 3000; i++) { t = L.turnOn(t, (i % 3) / 3); t = L.turnOn(t, (i % 3) / 3); } return Math.round(t * 3); }, 'OK 2999');
run('servo place: a stop, between stops, beyond them', () => [1, 3, 2, 0, 9].map(p => L.stopAt(p, L.stopsOf(axis, [use('1'), use('3'), use('5')]))).join(), 'OK 0,0.5,0.25,0,1');
run('cylinder place', () => [AT.home, AT.go, AT.work, AT.off].map(s => L.position('cylinder', s, [])).join(), 'OK 0,0.5,1,');
run('a rotary cylinder is read like a cylinder, a table like a servo', () => [L.position('rotary', AT.work, []), L.deviceState('table', srv, reader({ 'Cmd.PointNo': 2, 'Status.INP': 1 })).text, L.stateSignals('gripper', cyl).length, L.position('table', S(null, 0), [])].join(), 'OK 1,ĐIỂM 2,6,');
run('gripper: closed at Work or at Home', () => ['work', 'home'].map(closed => [AT.work, AT.home, AT.go].map(s => { const v = L.shownState({ type: 'gripper', props: { closed } }, s, []); return v.text + (v.tone && ' ' + v.tone); }).join()).join(' / '), 'OK KẸP on,MỞ,ĐANG ĐI go / MỞ,KẸP on,ĐANG ĐI go');
run('servo at a point with a name', () => ['Gắp', 'Vị trí chờ rất dài'].map(name => L.shownState(axis, S(2, 1), L.stopsOf(axis, [], [point(1, 0), point(2, 9, name)])).text).join(), 'OK ĐIỂM 2 GẮP,ĐIỂM 2 VỊ TRÍ CHỜ…');

// ---- Robot
const ROBOT = ['Cmd.Start', 'Cmd.Home', 'Cmd.ProgramNo', 'Status.ProgramNo', 'Status.Busy', 'Status.Done', 'Status.AtHome', 'Status.Alarm', 'Status.AlarmCode'];
const robotItem = props => ({ id: 'r', type: 'robot', variable: 'RB01', props: props || {} });
const rb = (signals, props) => L.robotRoles(robotItem(props), signals, L.rolesOf(signals));
const show = r => [r.program, r.busy, r.done, r.atHome, r.error, r.errorId].join();
run('robot: signals by name, a command never tells its state', () => [rb(ROBOT), rb(['Cmd.Run', 'Cmd.Home', 'Cmd.PointNo'])].map(show).join(' / '), 'OK Status.ProgramNo,Status.Busy,Status.Done,Status.AtHome,Status.Alarm,Status.AlarmCode / Cmd.PointNo,,,,,');
run('robot: a signal picked by hand wins, one that is gone is not read', () => show(rb(ROBOT, { sigBusy: 'cmd.start', sigDone: 'Status.Gone' })), 'OK Status.ProgramNo,Cmd.Start,,Status.AtHome,Status.Alarm,Status.AlarmCode');
const R = (p, busy, done, home) => L.deviceState('robot', rb(ROBOT), reader({ 'Status.ProgramNo': p, 'Status.Busy': busy, 'Status.Done': done, 'Status.AtHome': home }));
run('robot: running, done, at home, standing, unread', () => [R(3, 1, 0, 0), R(3, 0, 1, 0), R(3, 0, 1, 1), R(3, 0, 0, 1), R(3, 0, 0, 0), R(3, null, 1, 1)].map(s => s.text).join(), 'OK ĐANG CHẠY,XONG,XONG · HOME,HOME,DỪNG,CHƯA ĐỌC ĐƯỢC');
run('robot: without a busy bit it says only what is known', () => [[['Status.Done'], { 'Status.Done': 0 }], [['Status.AtHome'], { 'Status.AtHome': 0 }], [['Pos'], {}]].map(([s, v]) => L.deviceState('robot', rb(s), reader(v)).text).join(), 'OK CHƯA XONG,RỜI HOME,THIẾU TÍN HIỆU');
run('robot: program and how long it ran', () => { const t = walk([[R(1, 0, 1, 1), 0], [R(3, 1, 0, 0), 1000], [R(3, 0, 1, 0), 5200]]); return L.infoText(walk([[R(1, 0, 1, 1), 0], [R(3, 1, 0, 0), 1000]]), rb(ROBOT), T0 + 2300) + ' / ' + L.infoText(t, rb(ROBOT), T0 + 9000); }, 'OK CT 3 · 1,3 s / CT 3 · hết 4,2 s');
run('robot: stopped half way is not a finished run', () => { const t = walk([[R(1, 0, 1, 1), 0], [R(3, 1, 0, 0), 1000], [R(3, 0, 0, 0), 5200]]); return t.took.at + ' ' + L.infoText(t, rb(ROBOT), T0 + 9200); }, 'OK undefined CT 3 · đã 4 s');
run('robot: another program while running starts a new time', () => L.infoText(walk([[R(1, 0, 1, 1), 0], [R(3, 1, 0, 0), 1000], [R(4, 1, 0, 0), 3000]]), rb(ROBOT), T0 + 3500), 'OK CT 4 · 0,5 s');
run('robot: error by its own signals', () => L.errorOf(rb(ROBOT), reader({ 'Status.Alarm': 1, 'Status.AlarmCode': 12 })), 'OK Lỗi mã 12');
run('robot: tags to read', () => { const k = M.catalog([{ label: 'RB01', format: 'Robot', signals: signals(ROBOT) }]), b = L.bind([{ id: 's', name: 's', items: [robotItem()] }], k, null, n => n); return L.tagsToRead(b, 's').join() + ' / ' + L.tagsToRead(b, null).join(); }, 'OK RB01.Status.ProgramNo,RB01.Status.Busy,RB01.Status.Done,RB01.Status.AtHome,RB01.Status.Alarm,RB01.Status.AlarmCode / RB01.Status.Alarm,RB01.Status.AlarmCode');

// ---- Pumps, mixers, valves
const kind = (type, signals, entry) => L.rolesFor({ id: 'i', type, props: {} }, signals, entry), named = r => [r.work, r.home, r.toWork, r.toHome].join();
const VALVE = ['Cmd.Open', 'ZSO', 'ZSC', 'Status.Error'], vlv = kind('valve', VALVE), spring = kind('valve', ['Cmd.Open']), half = kind('valve', ['Cmd.Open', 'Cmd.Close', 'ZSO']);
const pmp = kind('pump', ['Cmd.Run', 'Status.Run']), blind = kind('pump', ['Cmd.Run']);
const V = (roles, values) => L.deviceState('valve', roles, reader(values)), P = (roles, run, cmd) => L.deviceState('pump', roles, reader({ 'Status.Run': run, 'Cmd.Run': cmd }));
run('process roles: the command and what comes back are told apart', () => [named(pmp), named(vlv), vlv.error, named(kind('mixer', ['Running', 'CmdRun'])), named(kind('valve', ['Status.Opened', 'Status.Closed', 'Cmd.Open', 'Cmd.Close']))].join(' '), 'OK Status.Run,,Cmd.Run, ZSO,ZSC,Cmd.Open, Status.Error Running,,CmdRun, Status.Opened,Status.Closed,Cmd.Open,Cmd.Close');
run('process roles: the monitor section wins, for its own symbol only, with signals the struct has', () => {
  const entry = { deviceId: 'P', monitor: { symbol: 'pump', run: 'di_kontakt', toRun: 'nope' } }, s = ['Cmd.Run', 'Status.Run', 'DI_Kontakt'];
  return [named(kind('pump', s, entry)), named(kind('mixer', s, entry)), named(L.rolesFor({ id: 'c', type: 'gripper', props: {} }, ['A', 'B'], { monitor: { symbol: 'cylinder', work: 'A', home: 'B' } }))].join(' ');
}, 'OK DI_Kontakt,,Cmd.Run, Status.Run,,Cmd.Run, A,B,,');
run('robot roles: item, then library, then name', () => { const entry = { monitor: { symbol: 'robot', busy: 'Status.X', done: 'Status.Y' } }, s = ROBOT.concat('Status.X', 'Status.Y'), r = L.rolesFor(robotItem({ sigBusy: 'Status.Done' }), s, entry); return [r.busy, r.done, r.atHome].join(); }, 'OK Status.Done,Status.Y,Status.AtHome');
run('pump: RUN, START, STOP, unread', () => [P(pmp, 1, 1), P(pmp, 0, 1), P(pmp, 0, 0), P(pmp, null, 1), P(pmp, 1, null)].map(s => s.text + ':' + s.tone).join(' '), 'OK RUN:on START:go STOP: CHƯA ĐỌC ĐƯỢC:off RUN:on');
run('pump without feedback: by the command, and it says so', () => [P(blind, null, 1), P(blind, null, 0)].map(s => s.text + ' ' + L.infoText(walk([[s, 0]]), blind, T0 + 3000)).join(' / '), 'OK RUN Theo lệnh · ≥ 3 s / STOP Theo lệnh · ≥ 3 s');
run('pump: how long it runs, and how long it waits', () => { const t = [[P(pmp, 0, 0), 0], [P(pmp, 0, 1), 1000], [P(pmp, 1, 1), 1800]]; return L.infoText(walk(t.slice(0, 2)), pmp, T0 + 1500) + ' / ' + L.infoText(walk(t), pmp, T0 + 6800) + ' / ' + walk(t).took.work; }, 'OK Chờ chạy · 0,5 s / Đã 5 s / 800');
run('valve: open, closed, under way, both, unread', () => [[1, 0], [0, 1], [0, 0], [1, 1], [0, null]].map(([ZSO, ZSC]) => V(vlv, { ZSO, ZSC, 'Cmd.Open': 1 }).text).join(), 'OK MỞ,ĐÓNG,ĐANG ĐI,CẢ 2 CẢM BIẾN,CHƯA ĐỌC ĐƯỢC');
run('valve: where it goes, and told but not moving', () => { const shut = V(vlv, { ZSO: 0, ZSC: 1, 'Cmd.Open': 0 }), told = V(vlv, { ZSO: 0, ZSC: 1, 'Cmd.Open': 1 }), go = V(vlv, { ZSO: 0, ZSC: 0, 'Cmd.Open': 1 }); return L.infoText(walk([[shut, 0], [told, 1000]]), vlv, T0 + 3000) + ' / ' + L.infoText(walk([[shut, 0], [go, 1000]]), vlv, T0 + 1400); }, 'OK Có lệnh mở · ≥ 3 s / Tới ZSO · 0,4 s');
run('valve without limit switches: by the command, marked', () => [1, 0, null].map(c => { const s = V(spring, { 'Cmd.Open': c }); return s.text + (s.told ? '*' : ''); }).join(), 'OK MỞ*,ĐÓNG*,CHƯA ĐỌC ĐƯỢC');
run('valve with one switch: the other end by the command', () => [[1, 1, 0], [0, 1, 0], [0, 0, 1], [0, 0, 0]].map(([ZSO, open, close]) => { const s = V(half, { ZSO, 'Cmd.Open': open, 'Cmd.Close': close }); return s.text + (s.told ? '*' : ''); }).join(), 'OK MỞ,ĐANG ĐI,ĐÓNG*,CHƯA MỞ');
run('nothing to go by', () => [L.deviceState('valve', kind('valve', ['X']), reader({})).text, L.deviceState('mixer', kind('mixer', ['X']), reader({})).text].join(), 'OK THIẾU ZSO, ZSC,THIẾU TÍN HIỆU');
run('process tags, and one device drawn as two kinds', () => { const k = M.catalog([{ label: 'VL', format: 'Valve', signals: signals(VALVE) }]), one = (id, type) => ({ id, type, variable: 'VL', props: {} }), b = L.bind([{ id: 's', name: 's', items: [one('a', 'valve'), one('b', 'pump')] }], k, null, n => n); return L.tagsToRead(b, 's').join() + ' ' + b.map(x => x.roles.process).join(); }, 'OK VL.ZSO,VL.ZSC,VL.Cmd.Open,VL.Status.Error valve,motor');
run('tank: level by its full mark, alarm by its limits', () => { const tank = { id: 't', type: 'tank', props: { max: 200, high: 180, low: null, unit: 'l' } }; return [-5, 50, 200, 999].map(v => L.levelAt(tank, v)).join() + ' ' + L.canAlarm({ item: tank, tags: {} }) + ' ' + L.limitText(tank, L.limitState('', tank, 181)); }, 'OK 0,0.25,1,1 true Cao hơn 180 l');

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

const known = M.catalog([{ label: 'CY01', format: 'Cylinder', signals: signals([...CYL, 'Cmd.Lock']) }, { label: 'SV01', format: 'Servo', signals: signals(['Cmd.PointNo', 'Status.INP', 'Pos']) }]);
const item = (id, type, variable, props = {}) => ({ id, type, x: 0, y: 0, angle: 0, variable, props: { ...Object.fromEntries(M.SPECS[type].fields.map(f => [f.key, f.def])), ...props } });
const screens = [{ id: 's1', name: '1', items: [item('c', 'cylinder', 'cy01'), item('l', 'lamp', 'Auto'), item('t', 'text', 'Show'), item('x', 'cylinder', 'GONE')] },
  { id: 's2', name: '2', items: [item('v', 'servo', 'SV01'), item('p', 'number', 'Air', { low: 1 }), item('q', 'number', 'Count'), item('e', 'lamp', 'Stop', { meaning: 'err' }), item('w', 'rect', undefined)] }];
const address = { 'CY01.LSH': 'R34100', 'CY01.Status.Error': 'Flags.3' };
const bounds = L.bind(screens, known, library, name => address[name] || name);
run('bound: only items with a variable the project has', () => bounds.map(b => b.item.id).join(''), 'OK cltvpqe');
run('tags: the screen shown, and what can raise an alarm elsewhere', () => L.tagsToRead(bounds, 's1').join(), 'OK R34100,CY01.LSL,CY01.Cmd.CtrlWork,CY01.Cmd.CtrlHome,Flags,CY01.Status.ErrorID,Auto,Show,Air,Stop');
run('tags: tab closed = alarms only', () => L.tagsToRead(bounds, null).join(), 'OK Flags,CY01.Status.ErrorID,Air,Stop');
run('tags: another screen, only what its symbols need', () => L.tagsToRead(bounds, 's2').join(), 'OK Flags,CY01.Status.ErrorID,SV01.Cmd.PointNo,SV01.Status.INP,Air,Count,Stop');
run('uses: actions by device', () => { const u = M.usesByDevice([{ id: 'f', steps: [{ id: 'a', number: 3, actions: [{ variable: 'CY01.Cmd.CtrlWork' }, { variable: 'Lamp' }, { variable: 'SV01.Cmd.PointNo', value: '2' }] }, { id: 'b', number: 4 }] }]); return [...u].map(([k, v]) => k + ':S' + v[0].stepNumber + v[0].signal + '=' + v[0].value).join(); }, 'OK cy01:S3Cmd.CtrlWork=,sv01:S3Cmd.PointNo=2');
