"use strict";

// Monitoring screens with live values (docs/DESIGN_MONITOR_SCREEN.md, section 4): which signals of a device tell its
// state, that state in words, how long it lasts, limits, alarms, and the tags to read. Pure logic, no DOM;
// monitor-live-ui.ts feeds it with the PLC monitor's readings and draws the result.
namespace GrafcetStudioMonitorLive {
  type Item = GrafcetStudioProject.MonitorItem;
  type FileDevice = GrafcetStudioDeviceLibrary.FileDevice;
  type FileErrorCode = GrafcetStudioDeviceLibrary.FileErrorCode;
  type Read = GrafcetStudioFlowStatus.ReadValue;
  const M = GrafcetStudioMonitorScreen;
  const FS = GrafcetStudioFlowStatus;

  // ---- Which signal means what -----------------------------------------------------------------------------

  /** Signal names of a device by what they tell; '' = the struct has no such signal. */
  export interface Roles {
    work: string; home: string;
    /** Commands to go there: tell the direction while neither end is reached. */
    toWork: string; toHome: string;
    point: string; inPosition: string;
    error: string; errorId: string;
    codes: FileErrorCode[];
    /** Robots only. */
    program?: string; busy?: string; done?: string; atHome?: string;
    /** Pumps, mixers, valves: `work` = running / open, `home` = closed, `toWork` = told to run / open. */
    process?: 'motor' | 'valve';
  }

  const same = (a: string | null | undefined, b: string | null | undefined): boolean => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const lastPart = (name: string): string => name.slice(name.lastIndexOf('.') + 1);

  /**
   * `signals`: names in the struct of the variable; `device`: its entry in Devices.json. A signal the library names
   * but the struct does not have is not asked for: the PLC would only answer "not found".
   */
  export function rolesOf(signals: string[], device?: FileDevice | null): Roles {
    const known = (name: string | null | undefined): string => (String(name || '').trim() ? signals.find(s => same(s, name)) || '' : '');
    const ending = (...ends: string[]): string => {
      for (const end of ends) { const hit = signals.find(s => same(lastPart(s), end)); if (hit) return hit; }
      return '';
    };
    const commands = Object.entries((device && device.commands) || {}).map(([name, command]) => ({ name, command }));
    // Several commands can mean the same (extend, Cmd.CtrlWork): the one whose signals the struct has is taken.
    const pick = (way: RegExp, of: (command: GrafcetStudioDeviceLibrary.FileCommand) => string | undefined): string => {
      for (const { name, command } of commands) { const hit = command && way.test(lastPart(name)) ? known(of(command)) : ''; if (hit) return hit; }
      return '';
    };
    const WORK = /work|extend/i, HOME = /home|retract/i;
    const values = commands.map(c => known(c.command && c.command.valueSignal)).filter(Boolean);
    const error = (device && device.error) || {};
    return {
      // What the library calls complete comes first: it can be a bit of the cylinder's FB that also works without the real sensors (simulation).
      work: pick(WORK, c => c.complete?.sensor) || ending('LSH'), home: pick(HOME, c => c.complete?.sensor) || ending('LSL'),
      toWork: pick(WORK, c => c.driveSignal) || ending('CtrlWork'), toHome: pick(HOME, c => c.driveSignal) || ending('CtrlHome'),
      point: values[0] || ending('PointNo', 'Point'), inPosition: ending('INP'),
      error: known(error.errorSignal), errorId: known(error.errorIdSignal), codes: (error.codes || []).filter(c => !!c)
    };
  }

  /** Names the signals of pumps, mixers and valves go by, best first; `told` = commands. */
  const PROCESS_NAMES = {
    motor: { work: ['Running', 'Run', 'IsRunning', 'RunFB', 'FbRun', 'FB_Run'], home: [], toWork: ['Run', 'Start', 'On'], toHome: [] },
    valve: { work: ['ZSO', 'Opened', 'IsOpen', 'OpenFB', 'FbOpen', 'Open'], home: ['ZSC', 'Closed', 'IsClosed', 'CloseFB', 'FbClose', 'Close'], toWork: ['Open'], toHome: ['Close'] }
  };
  const COMMAND_GROUP = /^(cmd|command|ctrl|control|out|output)\./i;

  function processRoles(process: 'motor' | 'valve', signals: string[], roles: Roles): Roles {
    const names = PROCESS_NAMES[process], find = (list: string[], wanted: string[]): string => {
      for (const name of wanted) { const hit = list.find(s => same(lastPart(s), name)); if (hit) return hit; }
      return '';
    };
    const told = signals.filter(s => COMMAND_GROUP.test(s)), seen = signals.filter(s => !COMMAND_GROUP.test(s));
    // "Cmd.Open" in a group of commands, else "CmdOpen", "OpenCmd" in a flat struct.
    const command = (wanted: string[]): string => find(told, wanted.concat(wanted.map(n => 'Ctrl' + n)))
      || find(signals, wanted.reduce<string[]>((all, n) => all.concat('Cmd' + n, n + 'Cmd', 'Ctrl' + n), []));
    return { ...roles, process, work: find(seen, names.work), home: find(seen, names.home), toWork: command(names.toWork), toHome: command(names.toHome),
      error: roles.error || find(seen, ['Error', 'Alarm', 'Fault']), errorId: roles.errorId || find(seen, ['ErrorID', 'ErrorCode', 'AlarmCode']) };
  }

  /**
   * Roles of the signals for one item: by their names, over that the monitor section of Devices.json when it is for
   * this kind of symbol, over that what is set on the item (robots).
   */
  export function rolesFor(item: Item, signals: string[], device?: FileDevice | null): Roles {
    const kind = M.kindOf(item.type), base = rolesOf(signals, device), section = GrafcetStudioDeviceLibrary.monitorRoles(device);
    const roles = kind === 'robot' ? robotRoles(item, signals, base) : kind === 'valve' ? processRoles('valve', signals, base)
      : kind === 'pump' || kind === 'mixer' ? processRoles('motor', signals, base) : base;
    if (!section || section.symbol !== kind) return roles;
    const named: Record<string, string> = {}, setOn: Record<string, string> = { program: 'sigProgram', busy: 'sigBusy', done: 'sigDone', atHome: 'sigHome' };
    Object.keys(section.roles).forEach(role => {
      const hit = signals.find(s => same(s, section.roles[role]));
      if (hit && !(kind === 'robot' && M.textOf(item, setOn[role]))) named[role] = hit;
    });
    return { ...roles, ...named };
  }

  /** Names a robot's signals go by, best first, per setting of the item. No standard exists, so each can be picked by hand instead. */
  const ROBOT_NAMES: Record<string, string[]> = {
    sigProgram: ['ProgramNo', 'ProgNo', 'PrgNo', 'Program', 'JobNo', 'Job', 'PointNo', 'Point'],
    sigBusy: ['Busy', 'Running', 'Run', 'Moving'], sigDone: ['Done', 'Complete', 'Completed', 'Finished', 'Finish', 'INP'],
    sigHome: ['AtHome', 'InHome', 'HomePos', 'Home', 'Origin'], sigError: ['Error', 'Alarm', 'Fault', 'Err'], sigErrorId: ['ErrorID', 'ErrorCode', 'AlarmCode', 'AlarmNo']
  };

  /** The signal found by its name for a setting of a robot; '' = none. */
  export function robotSignal(key: string, signals: string[]): string {
    // A command says what is asked of the robot, not what it does: only the program number may be read from one.
    const told = signals.filter(s => !/^cmd\./i.test(s));
    for (const list of key === 'sigProgram' ? [told, signals] : [told])
      for (const name of ROBOT_NAMES[key] || []) { const hit = list.find(s => same(lastPart(s), name)); if (hit) return hit; }
    return '';
  }

  export function robotRoles(item: Item, signals: string[], roles: Roles): Roles {
    const pick = (key: string): string => { const chosen = M.textOf(item, key); return chosen ? signals.find(s => same(s, chosen)) || '' : robotSignal(key, signals); };
    return { ...roles, program: pick('sigProgram'), busy: pick('sigBusy'), done: pick('sigDone'), atHome: pick('sigHome'),
      error: pick('sigError') || roles.error, errorId: pick('sigErrorId') || roles.errorId };
  }

  /** The signals a symbol needs to show its state. */
  export function stateSignals(type: string, roles: Roles): string[] {
    const kind = M.kindOf(type);
    const own = kind === 'cylinder' || roles.process ? [roles.work, roles.home, roles.toWork, roles.toHome] : kind === 'servo' ? [roles.point, roles.inPosition]
      : kind === 'robot' ? [roles.program || '', roles.busy || '', roles.done || '', roles.atHome || ''] : [];
    return own.concat(alarmSignals(roles)).filter(Boolean);
  }

  export function alarmSignals(roles: Roles): string[] { return [roles.error, roles.errorId].filter(Boolean); }

  // ---- State of a device -----------------------------------------------------------------------------------

  /** '' at rest, on = at work, go = under way, off = not known. */
  export type Tone = '' | 'on' | 'go' | 'off';

  export interface DeviceState {
    /**
     * Changes exactly when the device gets into another state; the standing time starts again then. Its first word is
     * the kind of state: go = under way, work / home / at = arrived, off = not read, none = signals missing.
     */
    key: string;
    text: string;
    tone: Tone;
    /** The signals of the two ends as read, for the lamps on a cylinder. */
    work: boolean; home: boolean;
    /** End a cylinder is told to go to. */
    toward: '' | 'work' | 'home';
    /** Target of a servo, program of a robot; null when it could not be read. */
    point: number | null;
    /** No sensor says so, only the command. */
    told?: boolean;
  }

  const UNREAD = 'CHƯA ĐỌC ĐƯỢC';
  const stateKind = (state: DeviceState): string => state.key.split(' ')[0];

  export function deviceState(type: string, roles: Roles, read: Read): DeviceState {
    const value = (name: string): number | null => (name ? read(name) : null);
    const state = (key: string, text: string, tone: Tone, more: Partial<DeviceState> = {}): DeviceState =>
      ({ key, text, tone, work: false, home: false, toward: '', point: null, ...more });
    const kind = M.kindOf(type);
    if (kind === 'robot') {
      const { busy, done, atHome } = roles, point = value(roles.program || '');
      const main = busy || done || atHome;
      if (!main) return state('none', 'THIẾU TÍN HIỆU', 'off');
      const now = value(main);
      if (now === null) return state('off', UNREAD, 'off');
      // Without a busy bit the others can only say "not there yet", so that is what is shown.
      if (busy ? now : !now) return state('go ' + point, busy ? 'ĐANG CHẠY' : done ? 'CHƯA XONG' : 'RỜI HOME', 'go', { point });
      const parts = [value(done || '') ? 'XONG' : '', value(atHome || '') ? 'HOME' : ''].filter(Boolean);
      return state((parts.length ? 'at ' : 'stop ') + point + ' ' + parts.join(), parts.join(' · ') || 'DỪNG', '', { point });
    }
    if (kind === 'servo') {
      if (!roles.inPosition) return state('none', 'THIẾU INP', 'off');
      const inPosition = value(roles.inPosition), point = value(roles.point);
      if (inPosition === null) return state('off', UNREAD, 'off');
      return inPosition ? state('at ' + point, point === null ? 'ĐÃ TỚI' : 'ĐIỂM ' + point, '', { point }) : state('go', 'ĐANG ĐI', 'go', { point });
    }
    if (roles.process === 'motor') {
      const run = value(roles.work), command = value(roles.toWork);
      if (!roles.work && !roles.toWork) return state('none', 'THIẾU TÍN HIỆU', 'off');
      if (roles.work ? run === null : command === null) return state('off', UNREAD, 'off');
      if (roles.work ? run : command) return state('work', 'RUN', 'on', { told: !roles.work });
      return command ? state('go', 'START', 'go') : state('home', 'STOP', '', { told: !roles.work });
    }
    if (roles.process === 'valve') return valveState(roles, value, state);
    if (!roles.work && !roles.home) return state('none', 'THIẾU LSH, LSL', 'off');
    const work = value(roles.work), home = value(roles.home);
    const toWork = value(roles.toWork), toHome = value(roles.toHome);
    const more: Partial<DeviceState> = { work: !!work, home: !!home, toward: toWork && !toHome ? 'work' : toHome && !toWork ? 'home' : '' };
    if (work && home) return state('both', 'CẢ 2 CẢM BIẾN', 'go', more);
    if (work) return state('work', 'WORK', 'on', more);
    if (home) return state('home', 'HOME', '', more);
    if ((roles.work && work === null) || (roles.home && home === null)) return state('off', UNREAD, 'off', more);
    if (!roles.work || !roles.home) return oneEndState(roles, toWork, toHome, more, state);
    // No sensor and no command: it stands somewhere between, which is not "going".
    return toWork === 0 && toHome === 0 ? state('between', 'GIỮA HÀNH TRÌNH', 'go', more) : state('go', 'ĐANG ĐI', 'go', more);
  }

  /** A cylinder with a signal at one end only, and that one is off: the other end is only known from the command, and says so (`told`). */
  function oneEndState(roles: Roles, toWork: number | null, toHome: number | null, more: Partial<DeviceState>, state: (key: string, text: string, tone: Tone, more?: Partial<DeviceState>) => DeviceState): DeviceState {
    // One command only: without it the cylinder goes back by its spring.
    const toward = more.toward || (!roles.toHome && toWork === 0 ? 'home' : '');
    if (toward && roles[toward]) return state('go', 'ĐANG ĐI', 'go', more);
    if (toward) return toward === 'work' ? state('work', 'WORK', 'on', { ...more, told: true }) : state('home', 'HOME', '', { ...more, told: true });
    if ((roles.toWork && toWork === null) || (roles.toHome && toHome === null)) return state('off', UNREAD, 'off', more);
    return state('between', roles.work ? 'KHÔNG Ở WORK' : 'KHÔNG Ở HOME', 'go', more);
  }

  /** With both limit switches they alone decide. An end without one is only known from the command, and says so (`told`). */
  function valveState(roles: Roles, value: (name: string) => number | null, state: (key: string, text: string, tone: Tone, more?: Partial<DeviceState>) => DeviceState): DeviceState {
    const open = value(roles.work), closed = value(roles.home), toOpen = value(roles.toWork), toClose = value(roles.toHome);
    // One command only: without it the valve goes back by its spring.
    const toward = roles.toHome ? (toOpen && !toClose ? 'work' : toClose && !toOpen ? 'home' : '') : toOpen === null ? '' : toOpen ? 'work' : 'home';
    const more: Partial<DeviceState> = { work: !!open, home: !!closed, toward };
    if (!roles.work && !roles.home && !roles.toWork && !roles.toHome) return state('none', 'THIẾU ZSO, ZSC', 'off');
    if (open && closed) return state('both', 'CẢ 2 CẢM BIẾN', 'go', more);
    if (open) return state('work', 'MỞ', 'on', more);
    if (closed) return state('home', 'ĐÓNG', '', more);
    if ((roles.work && open === null) || (roles.home && closed === null)) return state('off', UNREAD, 'off', more);
    if (roles.work && roles.home) return state('go', 'ĐANG ĐI', 'go', more);
    if (!toward) {
      if ((roles.toWork && toOpen === null) || (roles.toHome && toClose === null)) return state('off', UNREAD, 'off', more);
      return state('between', roles.work ? 'CHƯA MỞ' : roles.home ? 'CHƯA ĐÓNG' : 'KHÔNG CÓ LỆNH', roles.work || roles.home ? 'go' : '', more);
    }
    if (roles[toward]) return state('go', 'ĐANG ĐI', 'go', more);
    return toward === 'work' ? state('work', 'MỞ', 'on', { ...more, told: true }) : state('home', 'ĐÓNG', '', { ...more, told: true });
  }

  const upper = (text: string, max: number): string => (text.length > max ? text.slice(0, max - 1) + '…' : text).toUpperCase();

  /** The state in the words and the light of the symbol: a gripper is open or closed, a point can have a name. */
  export function shownState(item: Item, state: DeviceState, stops: Stop[]): { text: string; tone: Tone } {
    const kind = stateKind(state);
    if (item.type === 'gripper' && (kind === 'work' || kind === 'home')) return kind === M.textOf(item, 'closed') ? { text: 'KẸP', tone: 'on' } : { text: 'MỞ', tone: '' };
    const name = kind === 'at' && M.kindOf(item.type) === 'servo' ? stops.find(s => s.point === state.point)?.name : '';
    return { text: name ? 'ĐIỂM ' + state.point + ' ' + upper(name, 11) : state.text, tone: state.tone };
  }

  /** The error of a device: null = could not be read, '' = none, else its text ("ExtendNG: Cylinder extend timeout"). */
  export function errorOf(roles: Roles, read: Read): string | null {
    if (!roles.error && !roles.errorId) return '';
    const on = roles.error ? read(roles.error) : null, id = roles.errorId ? read(roles.errorId) : null;
    if (roles.error ? on === null : id === null) return null;
    if (!(roles.error ? on : id)) return '';
    const code = id ? roles.codes.find(c => Number(c.code) === id) : undefined;
    if (code) return [code.id, code.message].filter(Boolean).join(': ');
    return id ? 'Lỗi mã ' + id : 'Lỗi';
  }

  // ---- How long --------------------------------------------------------------------------------------------

  export interface Track {
    state: DeviceState;
    since: number;
    /** Already in this state when watching began: it lasts at least this long. */
    partial: boolean;
    /** Last end a cylinder stood at, and how long the last move to each end (servo: to a point) took. */
    end: '' | 'work' | 'home';
    took: { work?: number; home?: number; at?: number };
    /** When the values stopped coming; the state above is then the last one known. 0 = values are good. */
    lost: number;
  }

  export function track(before: Track | undefined, state: DeviceState, now: number): Track {
    const kind = stateKind(state);
    const end = kind === 'work' || kind === 'home' ? kind : before ? before.end : '';
    if (!before) return { state, since: now, partial: true, end, took: {}, lost: 0 };
    if (kind === 'off' && before.state.key !== 'off') return before.lost ? before : { ...before, lost: now };
    // What happened while nothing could be read is not known.
    if (before.lost) return { state, since: now, partial: true, end, took: before.took, lost: 0 };
    if (before.state.key === state.key) return { ...before, state };
    const took = { ...before.took };
    if (stateKind(before.state) === 'go' && !before.partial && (kind === 'work' || kind === 'home' || kind === 'at')) took[kind] = now - before.since;
    return { state, since: now, partial: before.state.key === 'off', end, took, lost: 0 };
  }

  /** Whole seconds while nothing moves, so a quiet screen is not redrawn ten times a second. */
  export function wholeText(ms: number): string { return ms < 10000 ? Math.floor(Math.max(0, ms) / 1000) + ' s' : FS.durationText(ms); }

  export function lastingText(t: Track, now: number): string {
    return (t.partial ? '≥ ' : '') + (stateKind(t.state) === 'go' ? FS.durationText(now - t.since) : wholeText(now - t.since));
  }

  export function clockText(at: number): string {
    const d = new Date(at), two = (n: number): string => String(n).padStart(2, '0');
    return two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds());
  }

  /** Fourth line of a label. */
  export function infoText(t: Track, roles: Roles, now: number): string {
    if (t.lost) return 'Giá trị lúc ' + clockText(t.lost);
    const { key, tone, toward, point } = t.state, kind = stateKind(t.state);
    if (kind === 'off' || kind === 'none') return '';
    if (roles.program !== undefined) {
      const took = kind === 'at' ? t.took.at : undefined;
      return (point === null ? '' : (/point|pos/i.test(lastPart(roles.program)) ? 'Điểm ' : 'CT ') + point + ' · ')
        + (kind === 'go' ? lastingText(t, now) : took !== undefined ? 'hết ' + FS.durationText(took) : 'đã ' + lastingText(t, now));
    }
    if (t.state.told) return 'Theo lệnh · ' + lastingText(t, now);
    if (roles.process === 'motor') return (kind === 'go' ? 'Chờ chạy · ' : 'Đã ') + lastingText(t, now);
    if (kind === 'go') {
      const goal = roles.inPosition && point !== null ? 'Tới điểm ' + point : headingFor(t, roles);
      return (goal ? goal + ' · ' : '') + lastingText(t, now);
    }
    // Sent the other way but still on its sensor: that is what one looks for when a cylinder does not start.
    if ((key === 'work' && toward === 'home') || (key === 'home' && toward === 'work')) return 'Có lệnh ' + (roles.process ? (toward === 'work' ? 'mở' : 'đóng') : toward === 'work' ? 'Work' : 'Home') + ' · ' + lastingText(t, now);
    const took = t.took[kind as 'work' | 'home' | 'at'];
    return tone !== 'go' && took !== undefined ? 'Đi hết ' + FS.durationText(took) : 'Đã ' + lastingText(t, now);
  }

  /** "Tới LSH": by the command, else away from the end it came from. */
  function headingFor(t: Track, roles: Roles): string {
    const to = t.state.toward || (t.end === 'home' ? 'work' : t.end === 'work' ? 'home' : '');
    const sensor = to === 'work' ? roles.work : to === 'home' ? roles.home : '';
    return sensor ? 'Tới ' + lastPart(sensor) : '';
  }

  // ---- Points of a servo -----------------------------------------------------------------------------------

  export interface Stop {
    point: number;
    /** Place on the way: 0 = start of the axis, 1 = its end; on a table the part of a full turn. */
    at: number;
    /** From the Points sheet; '' / null without it. */
    name: string; position: number | null; unit: string;
  }

  /** Points the flows send a servo to, each with the constant it is named by ('' = a plain number). */
  function pointsUsed(uses: GrafcetStudioMonitorScreen.Use[], constants: Map<string, number>): Map<number, string> {
    const used = new Map<number, string>();
    uses.map(u => u.value.trim()).forEach(value => {
      const constant = constants.get(value.toLowerCase()), point = /^\d+$/.test(value) ? Number(value) : constant;
      if (point !== undefined && Number.isInteger(point) && point >= 0 && !used.get(point)) used.set(point, constant === undefined ? '' : value);
    });
    return used;
  }

  /** Rows the Points sheet lacks for a servo: the points of the flows, or those drawn when neither names any. */
  export function pointsToAdd(item: Item, uses: GrafcetStudioMonitorScreen.Use[], sheet: GrafcetStudioProject.ServoPoint[] = [], constants = new Map<string, number>()): GrafcetStudioProject.ServoPoint[] {
    const used = pointsUsed(uses, constants), unit = item.type === 'table' ? 'deg' : 'mm';
    if (!used.size && !sheet.length) stopsOf(item, uses).forEach(s => used.set(s.point, ''));
    return Array.from(used.entries()).filter(([point]) => !sheet.some(p => p.pointNo === point)).sort((a, b) => a[0] - b[0])
      .map(([pointNo, constant]) => ({ variable: item.variable || '', pointNo, ...(constant ? { constant } : {}), name: '', position: null, unit }));
  }

  /**
   * Points of a servo axis or table, by number. With a position for each in the Points sheet they stand where they
   * are; else evenly: an axis shows the points the flows use (1 to 3 when these are too few), a table its stations.
   * A flow can name a constant instead of the number: the point is then called by it, unless the sheet has a name.
   */
  export function stopsOf(item: Item, uses: GrafcetStudioMonitorScreen.Use[], sheet: GrafcetStudioProject.ServoPoint[] = [], constants = new Map<string, number>()): Stop[] {
    const table = item.type === 'table', rows = new Map(sheet.map(p => [p.pointNo, p] as [number, GrafcetStudioProject.ServoPoint]));
    const named = pointsUsed(uses, constants), used = Array.from((rows.size ? rows : named).keys());
    let points = Array.from(new Set(used)).sort((a, b) => a - b), places: number[] | null = null;
    const positions = points.map(p => rows.get(p)?.position ?? null).filter((p): p is number => p !== null);
    // Millimetres say nothing about where a table stands.
    if (points.length && positions.length === points.length && (!table || sheet.every(p => /^(|°|deg.*|độ)$/i.test(p.unit.trim())))) {
      const low = Math.min(0, ...positions), high = Math.max(0, ...positions);
      places = positions.map(p => (table ? p / 360 : high > low ? (p - low) / (high - low) : 0));
    } else if (table) {
      const stations = Math.max(2, M.numberOf(item, 'stations')), first = points[0] === 0 ? 0 : 1;
      // Numbered like the stations: the number tells the station, also when the flows use only some of them.
      const numbered = points.every(p => p >= first && p < first + stations);
      if (numbered) points = Array.from({ length: stations }, (_, i) => first + i);
      places = points.map((_, i) => i / Math.max(stations, points.length));
    } else if (points.length < 2 && !rows.size) points = [1, 2, 3];
    return points.map((point, i) => ({ point, at: places ? places[i] : i / Math.max(1, points.length - 1),
      name: rows.get(point)?.name || rows.get(point)?.constant || named.get(point) || '', position: rows.get(point)?.position ?? null, unit: rows.get(point)?.unit || '' }));
  }

  /** A point that is not among the stops stands between its neighbours. */
  export function stopAt(point: number, stops: Stop[]): number {
    const hit = stops.find(s => s.point === point), above = stops.find(s => s.point > point), below = stops.filter(s => s.point < point).pop();
    return hit ? hit.at : above && below ? (above.at + below.at) / 2 : (above || below)?.at ?? 0;
  }

  /**
   * Where the moving part stands: 0 = start, 1 = end of the way. A cylinder between its sensors is drawn half way.
   * Null = not known, it stays where it is drawn.
   */
  export function position(type: string, state: DeviceState, stops: Stop[]): number | null {
    if (M.kindOf(type) === 'servo') return state.point === null ? null : stopAt(state.point, stops);
    if (M.kindOf(type) !== 'cylinder') return 0;
    return state.key === 'work' ? 1 : state.key === 'home' ? 0 : state.tone === 'off' ? null : 0.5;
  }

  /** Turns of a table that only ever turns one way: from the last station it goes on to the first, not all the way back. */
  export function turnOn(before: number | undefined, at: number): number {
    if (before === undefined) return at;
    const on = (((at - before) % 1) + 1) % 1;
    return on > 1 - 1e-6 ? before : before + on;
  }

  // ---- Lamps and numbers -----------------------------------------------------------------------------------

  export function lampOn(item: Item, value: number | null): boolean | null { return value === null ? null : (value !== 0) === (M.textOf(item, 'onWhen') !== '0'); }

  export function lampText(item: Item, on: boolean | null): string {
    const meaning = M.textOf(item, 'meaning');
    return on === null ? '–' : meaning === 'on' ? (on ? 'BẬT' : 'TẮT') : !on ? 'BÌNH THƯỜNG' : meaning === 'warn' ? 'CẢNH BÁO' : 'LỖI';
  }

  /** Up to five digits that matter: 1292, 123,46, 0,52. */
  export function numberText(value: number): string { return (Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(5)))).replace('.', ','); }

  export type Limit = '' | 'low' | 'high';
  const limitOf = (item: Item, key: string): number | null => (typeof item.props[key] === 'number' ? item.props[key] as number : null);

  export function hasLimit(item: Item): boolean { return limitOf(item, 'low') !== null || limitOf(item, 'high') !== null; }

  /** Once outside, a value must come back 2% of the range before it counts as inside: no alarm that flickers. */
  export function limitState(before: Limit, item: Item, value: number): Limit {
    const low = limitOf(item, 'low'), high = limitOf(item, 'high');
    const band = 0.02 * Math.abs(low !== null && high !== null ? high - low : low ?? high ?? 0);
    if (low !== null && value < low + (before === 'low' ? band : 0)) return 'low';
    return high !== null && value > high - (before === 'high' ? band : 0) ? 'high' : '';
  }

  export function limitText(item: Item, limit: Limit): string {
    if (!limit) return '';
    const unit = M.textOf(item, 'unit');
    return (limit === 'low' ? 'Thấp hơn ' : 'Cao hơn ') + numberText(limitOf(item, limit) || 0) + (unit ? ' ' + unit : '');
  }

  /** Place on the small scale under a number: the normal range is its middle half. Null without both limits. */
  export function scaleAt(item: Item, value: number): number | null {
    const low = limitOf(item, 'low'), high = limitOf(item, 'high');
    return low === null || high === null || high <= low ? null : Math.max(0, Math.min(1, 0.25 + 0.5 * (value - low) / (high - low)));
  }

  /** How full a tank is, 0 to 1. */
  export function levelAt(item: Item, value: number): number { return Math.max(0, Math.min(1, value / (M.numberOf(item, 'max') || 1))); }

  /** Kinds that show a number with limits. */
  export function isMeter(type: string): boolean { return type === 'number' || type === 'tank'; }

  // ---- Alarms ----------------------------------------------------------------------------------------------

  /** Something that can raise an alarm, as read now; `on` null = not read, the alarm stays as it was. */
  export interface AlarmSource { key: string; level: 1 | 2; on: boolean | null; name: string; text: string; }

  export interface Alarm {
    key: string; level: 1 | 2; name: string; text: string;
    since: number;
    /** Already there when watching began. */
    partial: boolean;
    end: number;
    seen: boolean;
  }

  const ALARMS_KEPT = 50;

  /** Newest first. The same array comes back when nothing changed. `first`: nothing was read before this. */
  export function updateAlarms(list: Alarm[], sources: AlarmSource[], now: number, first: (key: string) => boolean): Alarm[] {
    const open = new Map(list.filter(a => !a.end).map(a => [a.key, a] as [string, Alarm]));
    const added: Alarm[] = [], changed = new Map<Alarm, Alarm>(), known = new Set<string>();
    sources.forEach(s => {
      if (known.has(s.key)) return;
      known.add(s.key);
      const alarm = open.get(s.key);
      if (s.on === null) return;
      if (s.on && !alarm) added.unshift({ key: s.key, level: s.level, name: s.name, text: s.text, since: now, partial: first(s.key), end: 0, seen: false });
      else if (s.on && alarm && alarm.text !== s.text) changed.set(alarm, { ...alarm, text: s.text });   // the code comes a moment after the bit
      else if (!s.on && alarm) changed.set(alarm, { ...alarm, end: now });
    });
    open.forEach((alarm, key) => { if (!known.has(key)) changed.set(alarm, { ...alarm, end: now }); });
    if (!added.length && !changed.size) return list;
    let ended = 0;
    return added.concat(list.map(a => changed.get(a) || a)).filter(a => !a.end || ++ended <= ALARMS_KEPT);
  }

  // ---- What to read ----------------------------------------------------------------------------------------

  /** An item with the tags it reads. */
  export interface Bound {
    item: Item;
    screenId: string;
    device?: GrafcetStudioMonitorScreen.Device;
    roles?: Roles;
    /** Tag of a signal (devices), or of the variable itself under ''. */
    tags: Record<string, string>;
  }

  /** `resolve` gives the tag the generated program uses for a name. Items without a variable read nothing. */
  export function bind(screens: GrafcetStudioMonitorScreen.Screen[], known: GrafcetStudioMonitorScreen.Catalog,
    library: GrafcetStudioDeviceLibrary.FileLibrary | null, resolve: (name: string) => string): Bound[] {
    const devices = new Map(known.devices.map(d => [d.label.toLowerCase(), d] as [string, GrafcetStudioMonitorScreen.Device]));
    const cache = new Map<string, { entry?: FileDevice; roles: Map<string, Roles>; tags: Record<string, string> }>();
    const out: Bound[] = [];
    screens.forEach(screen => screen.items.forEach(item => {
      const source = M.specOf(item.type)?.source;
      if (!source || !item.variable) return;
      if (source !== 'device') { out.push({ item, screenId: screen.id, tags: { '': resolve(item.variable) } }); return; }
      const device = devices.get(item.variable.toLowerCase());
      if (!device) return;
      let read = cache.get(device.label);
      if (!read) {
        const entry = ((library && library.devices) || []).find((d): d is FileDevice => !!d && same(d.deviceId, device.format));
        const tags: Record<string, string> = {};
        device.signals.forEach(s => { tags[s.name] = resolve(device.label + '.' + s.name); });
        cache.set(device.label, read = { entry, roles: new Map(), tags });
      }
      // The same for every item of a kind, only for a robot they are set per item.
      const kind = M.kindOf(item.type), key = kind === 'robot' ? item.id : kind;
      let roles = read.roles.get(key);
      if (!roles) read.roles.set(key, roles = rolesFor(item, device.signals.map(s => s.name), read.entry));
      out.push({ item, screenId: screen.id, device, roles, tags: read.tags });
    }));
    return out;
  }

  export function canAlarm(bound: Bound): boolean {
    const { item, roles } = bound;
    return roles ? alarmSignals(roles).length > 0 : isMeter(item.type) ? hasLimit(item) : item.type === 'lamp' && M.textOf(item, 'meaning') !== 'on';
  }

  /** Tags of the screen shown (null = none), and what can raise an alarm on every screen. */
  export function tagsToRead(bounds: Bound[], screenId: string | null): string[] {
    const tags = new Set<string>();
    const add = (tag: string | undefined): void => { if (tag) tags.add(GrafcetStudioPlcMonitor.parseStepAddress(tag).tag); };
    bounds.forEach(b => {
      const shown = b.screenId === screenId;
      if (!b.roles) { if (shown || canAlarm(b)) add(b.tags['']); return; }
      (shown ? stateSignals(b.item.type, b.roles) : alarmSignals(b.roles)).forEach(name => add(b.tags[name]));
    });
    return Array.from(tags);
  }
}
