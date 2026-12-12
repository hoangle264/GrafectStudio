// Device Library editor model (GrafcetStudioDeviceLibrary): Devices.json as the host reads it, the form the editor
// edits (commands as a list, with an explicit kind), conversion between the two, and the editor's rules.
// The rules mirror DeviceLibraryValidator.cs: the host runs them again on Save and its answer wins.
namespace GrafcetStudioDeviceLibrary {
  type ProjectDeviceType = GrafcetStudioProject.DeviceType;

  /** Bridge names; DeviceLibraryBridge.cs uses the same. */
  export const LOAD_MESSAGE = 'LOAD_DEVICE_LIBRARY';
  export const VALIDATE_MESSAGE = 'VALIDATE_DEVICE_LIBRARY';
  export const SAVE_MESSAGE = 'SAVE_DEVICE_LIBRARY';

  export const DEFAULT_PATH = 'config/Devices.json';
  export const DEFAULT_REQUIRED_STATE = 'ON';
  export const OFF_STATE = 'OFF';
  export const DEFAULT_DATA_TYPE = 'INT';
  export const DATA_TYPES = ['INT', 'DINT', 'REAL'];

  export const Level = { Error: 'error', Warning: 'warning' } as const;
  export type Level = typeof Level[keyof typeof Level];
  export const Kind = { Bit: 'bit', Value: 'value' } as const;
  export type Kind = typeof Kind[keyof typeof Kind];

  /** Names of the edited values an issue points at; DeviceLibraryField in C#. */
  export const Field = {
    DeviceId: 'deviceId',
    Command: 'command',
    DriveSignal: 'driveSignal',
    ValueSignal: 'valueSignal',
    Interlock: 'interlock',
    Complete: 'complete',
    ErrorSignal: 'errorSignal',
    ErrorIdSignal: 'errorIdSignal',
    ErrorCodeId: 'errorCodeId',
    ErrorCode: 'errorCode'
  } as const;

  // ---- Devices.json form (as DeviceLibrary.cs reads it) ----------------------------------------------------

  export interface FileInterlock { signal?: string; label?: string; requiredState?: string; }
  export interface FileComplete { sensor?: string; sensorLabel?: string; value?: string | null; }
  export interface FileCommand {
    actionLabel?: string; driveSignal?: string; valueSignal?: string; dataType?: string;
    interlock?: FileInterlock | null; complete?: FileComplete | null;
  }
  export interface FileErrorCode { id?: string; code?: number | null; message?: string; }
  export interface FileError { errorSignal?: string; errorIdSignal?: string; codes?: FileErrorCode[] | null; }
  export interface FileDevice { deviceId?: string; name?: string; commands?: Record<string, FileCommand | null> | null; error?: FileError | null; }
  export interface FileLibrary { devices?: (FileDevice | null)[] | null; }

  // ---- Edited form -----------------------------------------------------------------------------------------

  export interface Command {
    name: string;
    kind: Kind;
    actionLabel: string;
    driveSignal: string;
    valueSignal: string;
    dataType: string;
    interlock: { signal: string; label: string; requiredState: string };
    complete: { sensor: string; sensorLabel: string; value: string | null };
  }

  /** code stays text while edited, so "abc" can be shown and reported. */
  export interface ErrorCode { id: string; code: string; message: string; }

  export interface Device {
    deviceId: string;
    name: string;
    commands: Command[];
    errorSignal: string;
    errorIdSignal: string;
    codes: ErrorCode[];
  }

  /** commandIndex / row point at the edited rows; the host's issues carry the command name only. */
  export interface Issue {
    deviceIndex: number;
    deviceId: string;
    command?: string | null;
    commandIndex?: number | null;
    field?: string | null;
    row?: number | null;
    level: Level;
    message: string;
  }

  /** Struct Data name → leaf signal paths of the open project. */
  export type StructSignals = Record<string, string[]>;

  const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value)).trim();
  const lower = (value: unknown): string => text(value).toLowerCase();

  export function newCommand(name = ''): Command {
    return {
      name, kind: Kind.Bit, actionLabel: '', driveSignal: '', valueSignal: '', dataType: '',
      interlock: { signal: '', label: '', requiredState: DEFAULT_REQUIRED_STATE },
      complete: { sensor: '', sensorLabel: '', value: null }
    };
  }

  export function newDevice(deviceId = ''): Device {
    return { deviceId, name: deviceId, commands: [], errorSignal: '', errorIdSignal: '', codes: [] };
  }

  /** A value command writes a register: it has a value signal or a data type (DeviceLibraryFile.IsValueKind). */
  function kindOf(command: FileCommand): Kind {
    return text(command.valueSignal) || text(command.dataType) ? Kind.Value : Kind.Bit;
  }

  export function fromFile(library: FileLibrary | null | undefined): Device[] {
    return ((library && library.devices) || []).filter((device): device is FileDevice => !!device).map(device => {
      const commands = Object.keys(device.commands || {}).map(name => {
        const source = (device.commands || {})[name];
        if (!source) return null;
        const interlock = source.interlock || {};
        const complete = source.complete || {};
        const command: Command = {
          name,
          kind: kindOf(source),
          actionLabel: source.actionLabel || '',
          driveSignal: source.driveSignal || '',
          valueSignal: source.valueSignal || '',
          dataType: source.dataType || '',
          interlock: { signal: interlock.signal || '', label: interlock.label || '', requiredState: interlock.requiredState || DEFAULT_REQUIRED_STATE },
          complete: { sensor: complete.sensor || '', sensorLabel: complete.sensorLabel || '', value: complete.value === undefined ? null : complete.value }
        };
        return command;
      }).filter((command): command is Command => !!command);
      const error = device.error || {};
      return {
        deviceId: device.deviceId || '',
        name: device.name || '',
        commands,
        errorSignal: error.errorSignal || '',
        errorIdSignal: error.errorIdSignal || '',
        codes: (error.codes || []).filter(code => !!code).map(code => ({
          id: text(code.id),
          code: code.code === null || code.code === undefined ? '' : String(code.code),
          message: code.message || ''
        }))
      };
    });
  }

  /** Whole number of 0 or more, else null (shown as an error). */
  export function parseCode(value: string): number | null {
    const t = text(value);
    return /^\d+$/.test(t) ? Number(t) : null;
  }

  /**
   * The library to send to the host, in Devices.json form. Labels are sent as they are (the host fills empty
   * ones). A bit command sends no value signal / data type; a value command always has a data type, so the
   * host sees the same kind. The first of two commands with one name wins, as in the host's writer.
   */
  export function toFile(devices: Device[]): FileLibrary {
    return {
      devices: devices.map(device => {
        const commands: Record<string, FileCommand> = {};
        device.commands.forEach(command => {
          const name = text(command.name);
          if (Object.prototype.hasOwnProperty.call(commands, name)) return;
          const value = command.kind === Kind.Value;
          commands[name] = {
            actionLabel: command.actionLabel,
            driveSignal: text(command.driveSignal),
            valueSignal: value ? text(command.valueSignal) : '',
            dataType: value ? text(command.dataType) || DEFAULT_DATA_TYPE : '',
            interlock: text(command.interlock.signal) ? {
              signal: text(command.interlock.signal), label: command.interlock.label, requiredState: command.interlock.requiredState || DEFAULT_REQUIRED_STATE
            } : null,
            complete: text(command.complete.sensor) ? Object.assign(
              { sensor: text(command.complete.sensor), sensorLabel: command.complete.sensorLabel },
              command.complete.value === null ? {} : { value: command.complete.value }) : null
          };
        });
        const file: FileDevice = { deviceId: text(device.deviceId), name: device.name, commands };
        if (text(device.errorSignal) || text(device.errorIdSignal) || device.codes.length) {
          file.error = {
            errorSignal: text(device.errorSignal),
            errorIdSignal: text(device.errorIdSignal),
            codes: device.codes.map(code => ({ id: text(code.id), code: parseCode(code.code), message: code.message }))
          };
        }
        return file;
      })
    };
  }

  const or = (value: string | null | undefined, fallback: string): string => (value && value.trim() ? value : fallback);

  /**
   * What Save writes for one device, as DeviceLibraryFile.ToJsonNode (C#) writes it: values trimmed, empty
   * labels generated, requiredState ON by default, no empty interlock / complete, error only with codes.
   */
  export function preview(device: Device): Record<string, unknown> {
    const file = toFile([device]).devices![0]!;
    const display = or(file.name, text(file.deviceId));
    const named: Device = Object.assign({}, device, { name: display });
    const commands: Record<string, unknown> = {};
    Object.keys(file.commands || {}).forEach(name => {
      const command = (file.commands || {})[name]!;
      const label = defaultActionLabel(named, name);
      const node: Record<string, unknown> = { actionLabel: or(command.actionLabel, label) };
      if (text(command.driveSignal)) node.driveSignal = text(command.driveSignal);
      if (text(command.valueSignal) || text(command.dataType)) {
        node.valueSignal = text(command.valueSignal);
        node.dataType = text(command.dataType);
      }
      if (command.interlock && text(command.interlock.signal)) {
        node.interlock = {
          signal: text(command.interlock.signal),
          label: or(command.interlock.label, label + ' Interlock'),
          requiredState: or(command.interlock.requiredState, DEFAULT_REQUIRED_STATE)
        };
      }
      if (command.complete && text(command.complete.sensor)) {
        const complete: Record<string, unknown> = {
          sensor: text(command.complete.sensor),
          sensorLabel: or(command.complete.sensorLabel, label + ' Complete')
        };
        if (command.complete.value !== null && command.complete.value !== undefined) complete.value = command.complete.value;
        node.complete = complete;
      }
      commands[text(name)] = node;
    });
    const out: Record<string, unknown> = { deviceId: text(file.deviceId), name: display, commands };
    const error = file.error;
    if (error && error.codes && error.codes.length) {
      out.error = {
        errorSignal: text(error.errorSignal),
        errorIdSignal: text(error.errorIdSignal),
        codes: error.codes.map(code => ({ id: text(code.id), code: code.code === undefined ? null : code.code, message: code.message || '' }))
      };
    }
    return out;
  }

  /** Code for a new error row: the largest code of the device + 1 (1 for the first). */
  export function nextErrorCode(device: Device): number {
    return device.codes.reduce((max, code) => Math.max(max, parseCode(code.code) ?? 0), 0) + 1;
  }

  /** "<Name> <Command>" with the command's first letter upper-cased (DeviceLibraryFile.DefaultActionLabel). */
  export function defaultActionLabel(device: Device, commandName: string): string {
    const name = text(device.name) || text(device.deviceId);
    let command = text(commandName);
    if (command) command = command.charAt(0).toUpperCase() + command.slice(1);
    return (name + ' ' + command).trim();
  }

  /**
   * Labels the file got from the old names: cleared when a command or the device is renamed, so the host
   * makes them again from the new names. Labels typed by hand stay.
   */
  export function clearGeneratedLabels(command: Command, oldDevice: Device, oldName: string): void {
    const old = defaultActionLabel(oldDevice, oldName);
    if (command.actionLabel === old) command.actionLabel = '';
    if (command.interlock.label === old + ' Interlock') command.interlock.label = '';
    if (command.complete.sensorLabel === old + ' Complete') command.complete.sensorLabel = '';
  }

  /**
   * Leaf signal paths of every Struct Data in the project, keyed as code generation keys a device's
   * signalAddresses ("Cmd.CtrlWork"); app-only members are left out.
   */
  export function structSignals(projectDevices: ProjectDeviceType[]): StructSignals {
    const map: StructSignals = {};
    (projectDevices || []).forEach(type => {
      if (!type || !text(type.name)) return;
      if (Object.prototype.hasOwnProperty.call(map, type.name)) return;
      map[type.name] = GrafcetStudioStructNesting.flattenSignals(projectDevices, type)
        .filter(signal => !signal.appOnly)
        .map(signal => signal.path)
        .filter(path => !!path);
    });
    return map;
  }

  /** Signals of the Struct Data named like the deviceId (names ignore case), or null when there is none. */
  export function signalsFor(structs: StructSignals, deviceId: string): string[] | null {
    const id = lower(deviceId);
    if (!id) return null;
    const key = Object.keys(structs).find(name => lower(name) === id);
    return key === undefined ? null : structs[key];
  }

  function counts(values: string[]): Map<string, number> {
    const map = new Map<string, number>();
    values.filter(value => !!value).forEach(value => map.set(value, (map.get(value) || 0) + 1));
    return map;
  }

  /** The editor's rules (handoff section 5), as DeviceLibraryValidator.cs runs them. */
  export function validate(devices: Device[], structs: StructSignals): Issue[] {
    const issues: Issue[] = [];
    const idCounts = counts(devices.map(device => lower(device.deviceId)));

    devices.forEach((device, deviceIndex) => {
      const id = text(device.deviceId);
      const add = (level: Level, message: string, extra: Partial<Issue> = {}): void => {
        issues.push(Object.assign({ deviceIndex, deviceId: id, level, message }, extra));
      };

      if (!id) add(Level.Error, 'Device has no deviceId (Struct Data name).', { field: Field.DeviceId });
      else if ((idCounts.get(id.toLowerCase()) || 0) > 1) add(Level.Error, `deviceId '${id}' is used by more than one device.`, { field: Field.DeviceId });

      const signals = id ? signalsFor(structs, id) : null;
      if (id && !signals) add(Level.Warning, `The open project has no Struct Data named '${id}', so its signals are not checked.`, { field: Field.DeviceId });

      const checkSignal = (value: string, field: string, what: string, extra: Partial<Issue> = {}): void => {
        const signal = text(value);
        if (!signal || !signals || signals.indexOf(signal) >= 0) return;
        add(Level.Error, `${what} '${signal}' is not a signal of Struct Data '${id}'.`, Object.assign({ field }, extra));
      };

      if (device.commands.length === 0) add(Level.Warning, 'Device has no commands.');
      const nameCounts = counts(device.commands.map(command => lower(command.name)));
      const driveUsers = new Map<string, string[]>();
      device.commands.forEach(command => {
        const drive = lower(command.driveSignal);
        if (drive) driveUsers.set(drive, (driveUsers.get(drive) || []).concat(text(command.name)));
      });

      device.commands.forEach((command, commandIndex) => {
        const name = text(command.name);
        const at = { command: name, commandIndex };
        if (!name) add(Level.Error, 'Command has no name.', Object.assign({ field: Field.Command }, at));
        else if ((nameCounts.get(name.toLowerCase()) || 0) > 1) add(Level.Error, `Command '${name}' is defined more than once.`, Object.assign({ field: Field.Command }, at));

        const drive = text(command.driveSignal);
        if (command.kind === Kind.Value) {
          if (!text(command.valueSignal)) add(Level.Error, `Value command '${name}' has no value signal.`, Object.assign({ field: Field.ValueSignal }, at));
        } else if (!drive) {
          add(Level.Error, `Command '${name}' has no drive signal.`, Object.assign({ field: Field.DriveSignal }, at));
        }

        const users = drive ? driveUsers.get(drive.toLowerCase()) || [] : [];
        if (users.length > 1) {
          const others = users.filter(user => user.toLowerCase() !== name.toLowerCase()).map(user => `'${user}'`).join(', ');
          add(Level.Warning, `Drive signal '${drive}' is also used by ${others}.`, Object.assign({ field: Field.DriveSignal }, at));
        }

        checkSignal(command.driveSignal, Field.DriveSignal, 'Drive signal', at);
        if (command.kind === Kind.Value) checkSignal(command.valueSignal, Field.ValueSignal, 'Value signal', at);
        checkSignal(command.interlock.signal, Field.Interlock, 'Interlock signal', at);
        checkSignal(command.complete.sensor, Field.Complete, 'Complete signal', at);
      });

      checkSignal(device.errorSignal, Field.ErrorSignal, 'Error signal');
      checkSignal(device.errorIdSignal, Field.ErrorIdSignal, 'ErrorID signal');
      if (device.codes.length === 0) return;
      if (!text(device.errorSignal)) add(Level.Error, 'Error codes need an Error signal.', { field: Field.ErrorSignal });
      if (!text(device.errorIdSignal)) add(Level.Error, 'Error codes need an ErrorID signal.', { field: Field.ErrorIdSignal });

      const idUses = counts(device.codes.map(code => lower(code.id)));
      const valueUses = counts(device.codes.map(code => parseCode(code.code)).filter(value => value !== null).map(String));
      device.codes.forEach((code, row) => {
        const codeId = text(code.id);
        if (!codeId) add(Level.Error, `Error row ${row + 1} has no Id.`, { field: Field.ErrorCodeId, row });
        else if ((idUses.get(codeId.toLowerCase()) || 0) > 1) add(Level.Error, `Error Id '${codeId}' is used more than once.`, { field: Field.ErrorCodeId, row });

        const value = parseCode(code.code);
        if (value === null) add(Level.Error, `Error '${codeId}' needs a Code that is a whole number of 0 or more.`, { field: Field.ErrorCode, row });
        else if ((valueUses.get(String(value)) || 0) > 1) add(Level.Error, `Error Code ${value} is used more than once.`, { field: Field.ErrorCode, row });
      });
    });
    return issues;
  }

  export function hasErrors(issues: Issue[]): boolean {
    return issues.some(issue => issue.level === Level.Error);
  }

  /** Worst level of a device's issues: 'error', 'warning' or '' (fine). */
  export function deviceLevel(issues: Issue[], deviceIndex: number): string {
    const own = issues.filter(issue => issue.deviceIndex === deviceIndex);
    if (own.some(issue => issue.level === Level.Error)) return Level.Error;
    return own.length ? Level.Warning : '';
  }

  /** Worst level of the issues on one cell of the commands table (or device field when commandIndex is null). */
  export function fieldLevel(issues: Issue[], deviceIndex: number, commandIndex: number | null, field: string): string {
    const own = issues.filter(issue => issue.deviceIndex === deviceIndex && issue.field === field
      && (commandIndex === null ? issue.commandIndex === undefined || issue.commandIndex === null : issue.commandIndex === commandIndex));
    if (own.some(issue => issue.level === Level.Error)) return Level.Error;
    return own.length ? Level.Warning : '';
  }

  /** Worst level of the issues on one row of the error codes table. */
  export function rowLevel(issues: Issue[], deviceIndex: number, row: number, field: string): string {
    const own = issues.filter(issue => issue.deviceIndex === deviceIndex && issue.row === row && issue.field === field);
    if (own.some(issue => issue.level === Level.Error)) return Level.Error;
    return own.length ? Level.Warning : '';
  }

  /** Worst level of the issues that belong to a tab: the commands, or the error signals and codes. */
  export function tabLevel(issues: Issue[], deviceIndex: number, errorsTab: boolean): string {
    const errorFields: string[] = [Field.ErrorSignal, Field.ErrorIdSignal, Field.ErrorCodeId, Field.ErrorCode];
    const own = issues.filter(issue => issue.deviceIndex === deviceIndex && !!issue.field
      && (errorsTab ? errorFields.indexOf(issue.field) >= 0 : issue.commandIndex !== undefined && issue.commandIndex !== null));
    if (own.some(issue => issue.level === Level.Error)) return Level.Error;
    return own.length ? Level.Warning : '';
  }

  /**
   * Struct Data a device type can be made from: not a system struct, and not only a member of another struct
   * (e.g. the "CylCmd" inside "Cylinder"). Project order.
   */
  export function deviceStructNames(projectDevices: ProjectDeviceType[]): string[] {
    const list = projectDevices || [];
    return list
      .filter(type => !!type && !!text(type.name) && !GrafcetStudioStructNesting.isSystemStructName(type.name)
        && GrafcetStudioStructNesting.usagesOf(list, type.id).length === 0)
      .map(type => type.name);
  }

  // ---- Suggestions from signal names (Add from Struct Data) ---------------------------------------------

  /** A leaf signal of a Struct Data with its PLC data type ("Bool", "Int", ...). */
  export interface SignalInfo { path: string; dataType: string; }

  export interface Suggestion { commands: Command[]; errorSignal: string; errorIdSignal: string; }

  // First path segment of command outputs and of feedback inputs ("Cmd.CtrlWork", "Status.InCoilA").
  const COMMAND_GROUPS = ['cmd', 'command', 'ctrl', 'control', 'out', 'output'];
  const STATUS_GROUPS = ['status', 'sts', 'stat', 'state', 'in', 'input', 'fb', 'feedback'];
  const ERROR_NAMES = ['error', 'err', 'fault', 'alarm'];
  const ERROR_ID_NAMES = ['errorid', 'errid', 'errorcode', 'errcode', 'faultcode', 'alarmid', 'alarmcode'];
  // A bool command that starts the move of a value command (Servo: Cmd.Point := 5, then Cmd.Start).
  const START_NAMES = ['start', 'exec', 'execute', 'go', 'trigger', 'req', 'request'];
  // Word prefixes that say what a signal is, not what it is about ("CtrlWork" is about "Work").
  const ROLE_PREFIX = /^(Interlock|ILock|Control|Ctrl|Command|Cmd|Status|Sts|Is|In|Do|Req)(?=[A-Z0-9_])/;
  const INTERLOCK_NAME = /ilock|interlock/i;

  const leafOf = (path: string): string => path.split('.').pop() || path;
  const groupOf = (path: string): string => (path.indexOf('.') > 0 ? path.split('.')[0].toLowerCase() : '');
  const isBool = (dataType: string): boolean => ['', 'bool', 'bit'].indexOf(lower(dataType)) >= 0;
  /** What the signal is about, lower case: "CtrlWork" → "work", "ILockHome" → "home", "Homed" → "homed". */
  const coreOf = (path: string): string => (leafOf(path).replace(ROLE_PREFIX, '') || leafOf(path)).toLowerCase();
  const sameTopic = (a: string, b: string): boolean => a.length >= 3 && b.length >= 3 && (a.indexOf(b) === 0 || b.indexOf(a) === 0);

  /** Device library data type of a PLC data type: DINT for 32-bit integers, REAL for floats, else INT. */
  export function libraryDataType(dataType: string): string {
    const t = lower(dataType);
    if (t === 'dint' || t === 'udint' || t === 'dword') return 'DINT';
    if (t === 'real' || t === 'lreal') return 'REAL';
    return DEFAULT_DATA_TYPE;
  }

  /**
   * Pairs each owner with one candidate: first by topic ("Home" with "ILockHome" / "Homed"), then the rest
   * in order, but only when as many owners as candidates are left (Cylinder: CtrlWork / CtrlHome with
   * ILockA / ILockB). Anything else stays empty for the user to pick.
   */
  function pair(owners: string[], candidates: string[]): Map<string, string> {
    const result = new Map<string, string>();
    const free = candidates.slice();
    owners.forEach(owner => {
      const hit = free.find(candidate => sameTopic(coreOf(owner), coreOf(candidate)));
      if (hit) { result.set(owner, hit); free.splice(free.indexOf(hit), 1); }
    });
    const left = owners.filter(owner => !result.has(owner));
    if (left.length === free.length) left.forEach((owner, i) => result.set(owner, free[i]));
    return result;
  }

  /**
   * Commands a Struct Data probably has, read from its signal names: a bool under Cmd/Ctrl/... is a bit
   * command named by its path (as step actions name it, e.g. "Cmd.CtrlWork"); a number under Cmd is a value
   * command; interlocks (ILock...) and feedback bools under Status/Sts/... are paired with the commands;
   * Error / ErrorID become the error signals. Only a suggestion: the user checks it before saving.
   */
  export function suggest(signals: SignalInfo[]): Suggestion {
    const used = new Set<string>();
    const pick = (test: (signal: SignalInfo) => boolean): string => {
      const hit = signals.find(signal => !used.has(signal.path) && test(signal));
      if (hit) used.add(hit.path);
      return hit ? hit.path : '';
    };
    const errorSignal = pick(signal => isBool(signal.dataType) && ERROR_NAMES.indexOf(leafOf(signal.path).toLowerCase()) >= 0);
    const errorIdSignal = pick(signal => !isBool(signal.dataType) && ERROR_ID_NAMES.indexOf(leafOf(signal.path).toLowerCase()) >= 0);

    const rest = signals.filter(signal => !used.has(signal.path));
    const interlocks = rest.filter(signal => isBool(signal.dataType) && INTERLOCK_NAME.test(leafOf(signal.path))).map(signal => signal.path);
    const commandSide = rest.filter(signal => COMMAND_GROUPS.indexOf(groupOf(signal.path)) >= 0 && interlocks.indexOf(signal.path) < 0);
    const values = commandSide.filter(signal => !isBool(signal.dataType));
    let drives = commandSide.filter(signal => isBool(signal.dataType)).map(signal => signal.path);
    const completes = rest.filter(signal => isBool(signal.dataType) && STATUS_GROUPS.indexOf(groupOf(signal.path)) >= 0
      && interlocks.indexOf(signal.path) < 0).map(signal => signal.path);

    const start = values.length === 1 ? drives.find(drive => START_NAMES.indexOf(coreOf(drive)) >= 0) || '' : '';
    if (start) drives = drives.filter(drive => drive !== start);

    const owners = drives.concat(values.map(signal => signal.path));
    const interlockOf = pair(drives, interlocks);
    const completeOf = pair(owners, completes);
    const commands = owners.map(owner => {
      const command = newCommand(owner);
      const value = values.find(signal => signal.path === owner);
      if (value) {
        command.kind = Kind.Value;
        command.valueSignal = owner;
        command.dataType = libraryDataType(value.dataType);
        command.driveSignal = start;
      } else {
        command.driveSignal = owner;
        command.interlock.signal = interlockOf.get(owner) || '';
      }
      command.complete.sensor = completeOf.get(owner) || '';
      return command;
    });
    return { commands, errorSignal, errorIdSignal };
  }

  /** Leaf signals of the project's Struct Data with that name (names ignore case), app-only left out. */
  export function signalInfo(projectDevices: ProjectDeviceType[], name: string): SignalInfo[] {
    const list = projectDevices || [];
    const type = list.find(item => !!item && lower(item.name) === lower(name));
    return GrafcetStudioStructNesting.flattenSignals(list, type)
      .filter(signal => !signal.appOnly && !!signal.path)
      .map(signal => ({ path: signal.path, dataType: String(signal.dataType || '') }));
  }

  /** A copy of a device for Clone: no deviceId yet, and labels made from the old names are cleared. */
  export function cloneDevice(device: Device): Device {
    const copy: Device = JSON.parse(JSON.stringify(device));
    copy.commands.forEach(command => clearGeneratedLabels(command, device, command.name));
    copy.deviceId = '';
    copy.name = '';
    return copy;
  }

  /** Of the given Struct Data names, those no device of the library uses yet. */
  export function freeStructs(devices: Device[], names: string[]): string[] {
    const used = new Set(devices.map(device => lower(device.deviceId)));
    return names.filter(name => !used.has(name.toLowerCase()));
  }
}
