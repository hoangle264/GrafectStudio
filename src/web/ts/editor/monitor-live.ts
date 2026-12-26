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
    /** Commands to go there: tell the direction while neither sensor is on. */
    toWork: string; toHome: string;
    point: string; inPosition: string;
    error: string; errorId: string;
    codes: FileErrorCode[];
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
      work: ending('LSH') || pick(WORK, c => c.complete?.sensor), home: ending('LSL') || pick(HOME, c => c.complete?.sensor),
      toWork: pick(WORK, c => c.driveSignal) || ending('CtrlWork'), toHome: pick(HOME, c => c.driveSignal) || ending('CtrlHome'),
      point: values[0] || ending('PointNo', 'Point'), inPosition: ending('INP'),
      error: known(error.errorSignal), errorId: known(error.errorIdSignal), codes: (error.codes || []).filter(c => !!c)
    };
  }

  /** The signals a symbol needs to show its state. */
  export function stateSignals(type: string, roles: Roles): string[] {
    const own = type === 'cylinder' ? [roles.work, roles.home, roles.toWork, roles.toHome] : type === 'servo' ? [roles.point, roles.inPosition] : [];
    return own.concat(alarmSignals(roles)).filter(Boolean);
  }

  export function alarmSignals(roles: Roles): string[] { return [roles.error, roles.errorId].filter(Boolean); }

  // ---- State of a device -----------------------------------------------------------------------------------

  /** '' at rest, on = at work, go = under way, off = not known. */
  export type Tone = '' | 'on' | 'go' | 'off';

  export interface DeviceState {
    /** Changes exactly when the device gets into another state; the standing time starts again then. */
    key: string;
    text: string;
    tone: Tone;
    /** Sensors as read, for the lamps on a cylinder. */
    work: boolean; home: boolean;
    /** End a cylinder is told to go to. */
    toward: '' | 'work' | 'home';
    /** Target of a servo; null when it could not be read. */
    point: number | null;
  }

  const UNREAD = 'CHƯA ĐỌC ĐƯỢC';

  export function deviceState(type: string, roles: Roles, read: Read): DeviceState {
    const value = (name: string): number | null => (name ? read(name) : null);
    const state = (key: string, text: string, tone: Tone, more: Partial<DeviceState> = {}): DeviceState =>
      ({ key, text, tone, work: false, home: false, toward: '', point: null, ...more });
    if (type === 'servo') {
      if (!roles.inPosition) return state('none', 'THIẾU INP', 'off');
      const inPosition = value(roles.inPosition), point = value(roles.point);
      if (inPosition === null) return state('off', UNREAD, 'off');
      return inPosition ? state('at ' + point, point === null ? 'ĐÃ TỚI' : 'ĐIỂM ' + point, '', { point }) : state('go', 'ĐANG ĐI', 'go', { point });
    }
    if (!roles.work && !roles.home) return state('none', 'THIẾU LSH, LSL', 'off');
    const work = value(roles.work), home = value(roles.home);
    const toWork = value(roles.toWork), toHome = value(roles.toHome);
    const more: Partial<DeviceState> = { work: !!work, home: !!home, toward: toWork && !toHome ? 'work' : toHome && !toWork ? 'home' : '' };
    if (work && home) return state('both', 'CẢ 2 CẢM BIẾN', 'go', more);
    if (work) return state('work', 'WORK', 'on', more);
    if (home) return state('home', 'HOME', '', more);
    if (work === null || home === null) return state('off', UNREAD, 'off', more);
    // No sensor and no command: it stands somewhere between, which is not "going".
    return toWork === 0 && toHome === 0 ? state('between', 'GIỮA HÀNH TRÌNH', 'go', more) : state('go', 'ĐANG ĐI', 'go', more);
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
    const kind = state.key.split(' ')[0];
    const end = kind === 'work' || kind === 'home' ? kind : before ? before.end : '';
    if (!before) return { state, since: now, partial: true, end, took: {}, lost: 0 };
    if (kind === 'off' && before.state.key !== 'off') return before.lost ? before : { ...before, lost: now };
    // What happened while nothing could be read is not known.
    if (before.lost) return { state, since: now, partial: true, end, took: before.took, lost: 0 };
    if (before.state.key === state.key) return { ...before, state };
    const took = { ...before.took };
    if (before.state.key === 'go' && !before.partial && (kind === 'work' || kind === 'home' || kind === 'at')) took[kind] = now - before.since;
    return { state, since: now, partial: before.state.key === 'off', end, took, lost: 0 };
  }

  /** Whole seconds while nothing moves, so a quiet screen is not redrawn ten times a second. */
  export function wholeText(ms: number): string { return ms < 10000 ? Math.floor(Math.max(0, ms) / 1000) + ' s' : FS.durationText(ms); }

  export function lastingText(t: Track, now: number): string {
    return (t.partial ? '≥ ' : '') + (t.state.key === 'go' ? FS.durationText(now - t.since) : wholeText(now - t.since));
  }

  export function clockText(at: number): string {
    const d = new Date(at), two = (n: number): string => String(n).padStart(2, '0');
    return two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds());
  }

  /** Fourth line of a label. */
  export function infoText(t: Track, roles: Roles, now: number): string {
    if (t.lost) return 'Giá trị lúc ' + clockText(t.lost);
    const { key, tone, toward, point } = t.state;
    if (key === 'off' || key === 'none') return '';
    if (key === 'go') {
      const goal = roles.inPosition && point !== null ? 'Tới điểm ' + point : headingFor(t, roles);
      return (goal ? goal + ' · ' : '') + lastingText(t, now);
    }
    // Sent the other way but still on its sensor: that is what one looks for when a cylinder does not start.
    if ((key === 'work' && toward === 'home') || (key === 'home' && toward === 'work')) return 'Có lệnh ' + (toward === 'work' ? 'Work' : 'Home') + ' · ' + lastingText(t, now);
    const took = t.took[key.split(' ')[0] as 'work' | 'home' | 'at'];
    return tone !== 'go' && took !== undefined ? 'Đi hết ' + FS.durationText(took) : 'Đã ' + lastingText(t, now);
  }

  /** "Tới LSH": by the command, else away from the end it came from. */
  function headingFor(t: Track, roles: Roles): string {
    const to = t.state.toward || (t.end === 'home' ? 'work' : t.end === 'work' ? 'home' : '');
    const sensor = to === 'work' ? roles.work : to === 'home' ? roles.home : '';
    return sensor ? 'Tới ' + lastPart(sensor) : '';
  }

  /** Where the moving part stands: 0 = start, 1 = end of the stroke. A cylinder between its sensors is drawn half way. */
  export function position(type: string, state: DeviceState, stops: number[]): number {
    if (type === 'servo') return state.point === null ? 0 : stopAt(state.point, stops);
    return state.key === 'work' ? 1 : state.key === 'home' || state.tone === 'off' ? 0 : 0.5;
  }

  /** Points of a servo axis, spread evenly: the ones the flows use, else 1 to 3 (no positions known before the Points sheet). */
  export function stopsOf(uses: GrafcetStudioMonitorScreen.Use[]): number[] {
    const used = Array.from(new Set(uses.map(u => u.value.trim()).filter(v => /^\d+$/.test(v)).map(Number))).sort((a, b) => a - b);
    return used.length > 1 ? used : [1, 2, 3];
  }

  /** A point that is not among the stops stands between its neighbours. */
  export function stopAt(point: number, stops: number[]): number {
    const at = stops.indexOf(point), below = stops.filter(s => s < point).length;
    return Math.max(0, Math.min(1, (at >= 0 ? at : below - 0.5) / Math.max(1, stops.length - 1)));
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
    const cache = new Map<string, { roles: Roles; tags: Record<string, string> }>();
    const out: Bound[] = [];
    screens.forEach(screen => screen.items.forEach(item => {
      const source = M.specOf(item.type)?.source;
      if (!source || !item.variable) return;
      if (source !== 'device') { out.push({ item, screenId: screen.id, tags: { '': resolve(item.variable) } }); return; }
      const device = devices.get(item.variable.toLowerCase());
      if (!device) return;
      let read = cache.get(device.label);
      if (!read) {
        const entry = ((library && library.devices) || []).find(d => !!d && same(d.deviceId, device.format));
        const tags: Record<string, string> = {};
        device.signals.forEach(s => { tags[s.name] = resolve(device.label + '.' + s.name); });
        cache.set(device.label, read = { roles: rolesOf(device.signals.map(s => s.name), entry), tags });
      }
      out.push({ item, screenId: screen.id, device, ...read });
    }));
    return out;
  }

  export function canAlarm(bound: Bound): boolean {
    const { item, roles } = bound;
    return roles ? alarmSignals(roles).length > 0 : item.type === 'number' ? hasLimit(item) : item.type === 'lamp' && M.textOf(item, 'meaning') !== 'on';
  }

  /** Tags of the screen shown (null = none), what can raise an alarm on every screen, and all signals of the picked device. */
  export function tagsToRead(bounds: Bound[], screenId: string | null, pickedId: string): string[] {
    const tags = new Set<string>();
    const add = (tag: string | undefined): void => { if (tag) tags.add(GrafcetStudioPlcMonitor.parseStepAddress(tag).tag); };
    bounds.forEach(b => {
      const shown = b.screenId === screenId;
      if (!b.roles) { if (shown || canAlarm(b)) add(b.tags['']); return; }
      if (shown && b.item.id === pickedId) Object.keys(b.tags).forEach(name => add(b.tags[name]));
      else (shown ? stateSignals(b.item.type, b.roles) : alarmSignals(b.roles)).forEach(name => add(b.tags[name]));
    });
    return Array.from(tags);
  }
}
