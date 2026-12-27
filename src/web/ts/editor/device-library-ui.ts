"use strict";

// Device Library editor: a form over Devices.json (the device library code generation reads), opened with
// "Edit…" next to the Device Library path in the Generate dialog. The host reads and writes the file
// (DeviceLibraryService.cs); the rules are checked here while editing and again by the host on Save.

type DlDevice = GrafcetStudioDeviceLibrary.Device;
type DlCommand = GrafcetStudioDeviceLibrary.Command;
type DlIssue = GrafcetStudioDeviceLibrary.Issue;
type DlFileLibrary = GrafcetStudioDeviceLibrary.FileLibrary;

const DL = GrafcetStudioDeviceLibrary;
const DL_MODAL_ID = 'modal-device-library';
const DL_PATH_INPUT_ID = 'cg-device-library-path';

const enum DlTab { Commands = 'commands', Errors = 'errors', Monitor = 'monitor', Json = 'json' }

// Edited values that are not issue fields (DL.Field names those).
const DL_KIND_FIELD = 'kind';
const DL_DATA_TYPE_FIELD = 'dataType';
const DL_MESSAGE_FIELD = 'message';

interface DlLoadedMessage {
  requestId: string;
  ok: boolean;
  path: string;
  exists: boolean;
  hash: string;
  library: DlFileLibrary | null;
  unknownKeys: string[];
  error?: string;
}

interface DlIssuesMessage { requestId: string; issues: DlIssue[]; error?: string; }

interface DlSavedMessage {
  requestId: string;
  ok: boolean;
  hash: string;
  backupPath: string;
  issues: DlIssue[];
  error?: string;
}

interface DlState {
  /** Request the editor waits for; answers to older ones are ignored. */
  requestId: string;
  path: string;
  loading: boolean;
  /** Why the file could not be read; nothing can be edited then. */
  loadError: string;
  /** False when the file is not there yet: Save creates it. */
  exists: boolean;
  /** Hash of the file read: the host refuses a save over a file changed since. */
  hash: string;
  devices: DlDevice[];
  selected: number;
  tab: DlTab;
  dirty: boolean;
  saving: boolean;
  /** Shown by the Save button after a save, e.g. "Saved (backup: Devices.json.bak)". */
  savedNote: string;
  /** Why the last save was refused. */
  error: string;
  /** Keys of the file the app does not read; saving drops them (the user is told once). */
  unknownKeys: string[];
  unknownAcked: boolean;
  /** Issues the host sent with a refused save; cleared by the next edit. */
  hostIssues: DlIssue[];
  /** The "Add device type" form, while it is open. */
  addForm: { struct: string; suggest: boolean } | null;
}

let dlState: DlState | null = null;
/** Issues as listed in the footer, for "goto". */
let dlShownIssues: DlIssue[] = [];
/** data-key of the cell to focus (and flash) after the next render. */
let dlPendingFocus: string | null = null;

// data-key of the cells an issue can point at; dlCommandsHtml / dlErrorsHtml / dlEditorHtml use the same.
const DL_DEVICE_ID_KEY = 'device-id';
const DL_ERROR_SIGNAL_KEY = 'error-signal';
const DL_ERROR_ID_SIGNAL_KEY = 'error-id-signal';
const dlMonitorKey = (field: string): string => 'mon-' + field;
const DL_COMMAND_KEY_SUFFIX: Record<string, string> = {
  [GrafcetStudioDeviceLibrary.Field.Command]: 'name',
  [GrafcetStudioDeviceLibrary.Field.DriveSignal]: 'drive',
  [GrafcetStudioDeviceLibrary.Field.Interlock]: 'il',
  [GrafcetStudioDeviceLibrary.Field.Complete]: 'done',
  [GrafcetStudioDeviceLibrary.Field.ValueSignal]: 'value'
};
const dlCommandKey = (commandIndex: number, field: string): string => `c${commandIndex}-${DL_COMMAND_KEY_SUFFIX[field] || field}`;
const dlCodeKey = (row: number, field: string): string => `e${row}-${field === GrafcetStudioDeviceLibrary.Field.ErrorCode ? 'code' : field === GrafcetStudioDeviceLibrary.Field.ErrorCodeId ? 'id' : 'msg'}`;

/** "Edit…" in the Generate dialog: opens the library named in the Device Library box. */
function dlOpenFromGenerate(): void {
  const input = document.getElementById(DL_PATH_INPUT_ID) as HTMLInputElement | null;
  void dlOpen((input && input.value.trim()) || DL.DEFAULT_PATH);
}

async function dlOpen(path: string): Promise<void> {
  if (!wsHost()) {
    notifyError('The Device Library editor needs the desktop app: the file is read by the host.');
    return;
  }
  if (!(await dlConfirmDiscard())) return;
  dlState = {
    requestId: '', path, loading: true, loadError: '', exists: false, hash: '',
    devices: [], selected: 0, tab: DlTab.Commands, dirty: false, saving: false, savedNote: '', error: '',
    unknownKeys: [], unknownAcked: false, hostIssues: [], addForm: null
  };
  dlLoad();
}

function dlLoad(): void {
  const state = dlState;
  const host = wsHost();
  if (!state || !host) return;
  state.requestId = 'dl-load-' + Date.now();
  state.loading = true;
  dlRender();
  host.postMessage({ type: DL.LOAD_MESSAGE, payload: { requestId: state.requestId, path: state.path } });
}

function receiveDeviceLibrary(message: DlLoadedMessage): void {
  if (typeof flowStatusReceiveLibrary === 'function' && flowStatusReceiveLibrary(message)) return;
  const state = dlState;
  if (!message || !state || message.requestId !== state.requestId) return;
  state.loading = false;
  state.path = message.path || state.path;
  state.loadError = message.ok ? '' : (message.error || 'The device library could not be read.');
  state.exists = !!message.exists;
  state.hash = message.hash || '';
  state.devices = message.ok ? DL.fromFile(message.library) : [];
  state.selected = Math.min(state.selected, Math.max(0, state.devices.length - 1));
  state.unknownKeys = message.unknownKeys || [];
  state.unknownAcked = false;
  state.dirty = false;
  state.error = '';
  state.hostIssues = [];
  dlRender();
}

/** Answer to VALIDATE_DEVICE_LIBRARY: the host's issues for the library as edited. */
function receiveDeviceLibraryIssues(message: DlIssuesMessage): void {
  const state = dlState;
  if (!message || !state || message.requestId !== state.requestId) return;
  state.hostIssues = message.issues || [];
  if (message.error) state.error = message.error;
  dlRender();
}

function receiveDeviceLibrarySaved(message: DlSavedMessage): void {
  const state = dlState;
  if (!message || !state || message.requestId !== state.requestId) return;
  state.saving = false;
  if (message.ok) {
    state.hash = message.hash || '';
    state.exists = true;
    state.dirty = false;
    state.error = '';
    state.hostIssues = [];
    state.unknownKeys = [];
    state.savedNote = message.backupPath ? `Saved (backup: ${wsFileName(message.backupPath)})` : 'Saved';
    if (typeof cgUpdateAssetPathStatus === 'function') cgUpdateAssetPathStatus();
    // The "Monitoring" tab goes by this file too.
    if (typeof flowStatusLoadLibrary === 'function') flowStatusLoadLibrary();
  } else {
    state.error = message.error || 'The device library was not saved.';
    state.hostIssues = message.issues || [];
  }
  dlRender();
}

// ---- Issues ----------------------------------------------------------------------------------------------

function dlStructSignals(): GrafcetStudioDeviceLibrary.StructSignals {
  return DL.structSignals((project && project.devices) || []);
}

/** Struct Data offered for a device type (Add, the deviceId list). */
function dlDeviceStructNames(): string[] {
  return DL.deviceStructNames((project && project.devices) || []);
}

/** Issues of the library as edited: the rules run here, plus what the host found on a refused save. */
function dlIssues(state: DlState): DlIssue[] {
  const own = DL.validate(state.devices, dlStructSignals());
  const extra = state.hostIssues.filter(hostIssue => !own.some(issue =>
    issue.deviceIndex === hostIssue.deviceIndex && issue.message === hostIssue.message));
  return own.concat(extra);
}

// ---- Editing ---------------------------------------------------------------------------------------------

function dlCurrent(): DlDevice | null {
  return dlState ? dlState.devices[dlState.selected] || null : null;
}

function dlChanged(): void {
  if (!dlState) return;
  dlState.dirty = true;
  dlState.savedNote = '';
  dlState.hostIssues = [];
  dlRender();
}

/** Opens the "Add device type" form on the first Struct Data that has no entry yet. */
function dlOpenAddForm(): void {
  const state = dlState;
  if (!state) return;
  const free = DL.freeStructs(state.devices, dlDeviceStructNames());
  state.addForm = { struct: free[0] || '', suggest: true };
  dlRender();
}

/** Signals of the project's Struct Data with that name, for suggestions. */
function dlSuggestion(struct: string): GrafcetStudioDeviceLibrary.Suggestion | null {
  return struct ? DL.suggest(DL.signalInfo((project && project.devices) || [], struct)) : null;
}

function dlAddDevice(): void {
  const state = dlState;
  const form = state && state.addForm;
  if (!state || !form) return;
  const device = DL.newDevice(form.struct);
  const suggestion = form.suggest ? dlSuggestion(form.struct) : null;
  if (suggestion) {
    device.commands = suggestion.commands;
    device.errorSignal = suggestion.errorSignal;
    device.errorIdSignal = suggestion.errorIdSignal;
  }
  state.devices.push(device);
  state.selected = state.devices.length - 1;
  state.tab = DlTab.Commands;
  state.addForm = null;
  if (!form.struct) dlPendingFocus = DL_DEVICE_ID_KEY;
  dlChanged();
}

/** Copies the selected device type; the copy has no deviceId yet, so it is picked first. */
function dlCloneDevice(): void {
  const state = dlState;
  const device = dlCurrent();
  if (!state || !device) return;
  state.devices.splice(state.selected + 1, 0, DL.cloneDevice(device));
  state.selected += 1;
  state.tab = DlTab.Commands;
  dlPendingFocus = DL_DEVICE_ID_KEY;
  dlChanged();
}

/** Issue → the tab and cell it is about: selects the device, shows the tab, focuses the cell. */
function dlGoto(issue: DlIssue): void {
  const state = dlState;
  if (!state || !state.devices[issue.deviceIndex]) return;
  const device = state.devices[issue.deviceIndex];
  state.selected = issue.deviceIndex;
  const field = issue.field || '';
  let commandIndex = issue.commandIndex === undefined || issue.commandIndex === null ? -1 : issue.commandIndex;
  if (commandIndex < 0 && issue.command !== undefined && issue.command !== null) {
    const name = String(issue.command).trim().toLowerCase();
    commandIndex = device.commands.findIndex(command => command.name.trim().toLowerCase() === name);
  }
  if (field === DL.Field.DeviceId) dlPendingFocus = DL_DEVICE_ID_KEY;
  else if (field === DL.Field.ErrorSignal || field === DL.Field.ErrorIdSignal) {
    state.tab = DlTab.Errors;
    dlPendingFocus = field === DL.Field.ErrorSignal ? DL_ERROR_SIGNAL_KEY : DL_ERROR_ID_SIGNAL_KEY;
  } else if (field === DL.Field.ErrorCodeId || field === DL.Field.ErrorCode) {
    state.tab = DlTab.Errors;
    dlPendingFocus = issue.row === undefined || issue.row === null ? null : dlCodeKey(issue.row, field);
  } else if (field === DL.Field.MonitorSymbol || field.startsWith(DL.MONITOR_FIELD)) {
    state.tab = DlTab.Monitor;
    dlPendingFocus = dlMonitorKey(field);
  } else if (commandIndex >= 0) {
    state.tab = DlTab.Commands;
    dlPendingFocus = field ? dlCommandKey(commandIndex, field) : dlCommandKey(commandIndex, DL.Field.Command);
  } else {
    state.tab = DlTab.Commands;
  }
  dlRender();
}

async function dlDeleteDevice(): Promise<void> {
  const state = dlState;
  const device = dlCurrent();
  if (!state || !device) return;
  const name = device.deviceId || '(no deviceId)';
  if (!(await confirmDialog('Delete device type', `Delete '${name}' and its ${device.commands.length} command(s) from the library? Nothing is written until Save.`, 'Delete', true))) return;
  state.devices.splice(state.selected, 1);
  state.selected = Math.max(0, Math.min(state.selected, state.devices.length - 1));
  dlChanged();
}

function dlSetDeviceId(device: DlDevice, value: string): void {
  const old: DlDevice = Object.assign({}, device);
  // A display name that only repeated the deviceId follows it.
  if (!device.name.trim() || device.name === device.deviceId) device.name = value;
  device.deviceId = value;
  device.commands.forEach(command => DL.clearGeneratedLabels(command, old, command.name));
}

function dlSetDeviceName(device: DlDevice, value: string): void {
  const old: DlDevice = Object.assign({}, device);
  device.name = value;
  device.commands.forEach(command => DL.clearGeneratedLabels(command, old, command.name));
}

function dlSetCommandName(device: DlDevice, command: DlCommand, value: string): void {
  DL.clearGeneratedLabels(command, device, command.name);
  command.name = value;
}

function dlSetSignal(command: DlCommand, field: string, value: string): void {
  if (field === DL.Field.DriveSignal) command.driveSignal = value;
  else if (field === DL.Field.Interlock) command.interlock.signal = value;
  else if (field === DL.Field.Complete) command.complete.sensor = value;
  else if (field === DL.Field.ValueSignal) command.valueSignal = value;
}

/** Bit / Value. A value command starts as INT; its value signal and type stay in the form while it is a bit command. */
function dlSetKind(command: DlCommand, value: string): void {
  command.kind = value === DL.Kind.Value ? DL.Kind.Value : DL.Kind.Bit;
  if (command.kind === DL.Kind.Value && !command.dataType.trim()) command.dataType = DL.DEFAULT_DATA_TYPE;
}

function dlAddErrorCode(device: DlDevice): void {
  device.codes.push({ id: '', code: String(DL.nextErrorCode(device)), message: '' });
}

async function dlConfirmDiscard(): Promise<boolean> {
  return !dlState || !dlState.dirty || !document.getElementById(DL_MODAL_ID)
    || confirmDialog('Unsaved device library', 'The changes made here are not saved to the device library yet. Discard them?', 'Discard', true);
}

async function dlClose(): Promise<void> {
  if (!(await dlConfirmDiscard())) return;
  const el = document.getElementById(DL_MODAL_ID);
  if (el) el.remove();
  dlState = null;
}

async function dlReload(): Promise<void> {
  if (!(await dlConfirmDiscard())) return;
  dlLoad();
}

async function dlSave(): Promise<void> {
  const state = dlState;
  const host = wsHost();
  if (!state || !host || state.saving || state.loading || state.loadError) return;
  if (DL.hasErrors(dlIssues(state))) return;
  if (state.unknownKeys.length && !state.unknownAcked) {
    const keys = state.unknownKeys.slice(0, 12).join(', ') + (state.unknownKeys.length > 12 ? ` and ${state.unknownKeys.length - 12} more` : '');
    const ok = await confirmDialog('Keys will be dropped',
      `This file has keys the app does not read: ${keys}. Saving writes only the keys the app reads, so these are dropped (the old file is kept as .bak).`,
      'Save anyway');
    if (!ok) return;
    state.unknownAcked = true;
  }
  state.requestId = 'dl-save-' + Date.now();
  state.saving = true;
  state.error = '';
  dlRender();
  host.postMessage({
    type: DL.SAVE_MESSAGE,
    payload: { requestId: state.requestId, path: state.path, hash: state.hash, library: DL.toFile(state.devices), structSignals: dlStructSignals() }
  });
}

// ---- Rendering -------------------------------------------------------------------------------------------

function dlAttr(value: unknown): string {
  return esc(value === null || value === undefined ? '' : value).replace(/"/g, '&quot;');
}

function dlLevelClass(level: string): string {
  return level === DL.Level.Error ? ' bad' : level === DL.Level.Warning ? ' warn' : '';
}

/**
 * A signal cell: a list of the Struct Data's leaf signals (plus empty), or a text box when the project has no
 * Struct Data of that name. A value missing from the list is still shown, marked "(not found)".
 */
function dlSignalCell(signals: string[] | null, value: string, key: string, data: string, level: string, label: string, none = ''): string {
  const cls = dlLevelClass(level);
  if (!signals) {
    return `<input class="dl-inp${cls}" data-key="${key}" ${data} value="${dlAttr(value)}" placeholder="${none || 'signal path'}" aria-label="${dlAttr(label)}">`;
  }
  const current = value.trim();
  const missing = current && signals.indexOf(current) < 0
    ? `<option value="${dlAttr(current)}" selected>${esc(current)} (not found)</option>` : '';
  const options = signals.map(signal => `<option value="${dlAttr(signal)}"${signal === current ? ' selected' : ''}>${esc(signal)}</option>`).join('');
  return `<select class="dl-sel${cls}" data-key="${key}" ${data} aria-label="${dlAttr(label)}"><option value=""${current ? '' : ' selected'}>${esc(none || '—')}</option>${missing}${options}</select>`;
}

function dlDeviceListHtml(state: DlState, issues: DlIssue[]): string {
  const rows = state.devices.map((device, index) => {
    const level = DL.deviceLevel(issues, index);
    return `<button class="dl-dev${index === state.selected ? ' on' : ''}" data-action="pick" data-index="${index}">
        <span class="dl-dot${dlLevelClass(level)}"></span>
        <span class="dl-dev-name">${esc(device.deviceId.trim() || '(no deviceId)')}</span>
        <span class="dl-dev-count" title="Commands">${device.commands.length}</span>
      </button>`;
  }).join('');
  const free = DL.freeStructs(state.devices, dlDeviceStructNames());
  return `
    <div class="dl-side">
      <div class="dl-caption">Device types</div>
      ${rows || '<div class="dl-muted">No device types yet.</div>'}
      <div class="dl-side-actions">
        <button class="btn" data-action="add-device" title="New device type, from a Struct Data that has no entry yet">+ Add</button>
        <button class="btn" data-action="clone-device" ${state.devices.length ? '' : 'disabled'} title="Copy the selected device type, then pick its Struct Data">Clone</button>
        <button class="btn r" data-action="delete-device" ${state.devices.length ? '' : 'disabled'}>Delete</button>
      </div>
      ${free.length ? `<p class="dl-muted">Struct Data without an entry: ${esc(free.join(', '))}.</p>` : ''}
    </div>`;
}

function dlCommandsHtml(device: DlDevice, deviceIndex: number, issues: DlIssue[], signals: string[] | null): string {
  const rows = device.commands.map((command, ci) => {
    const level = (field: string): string => DL.fieldLevel(issues, deviceIndex, ci, field);
    const data = (field: string): string => `data-cmd="${ci}" data-field="${field}"`;
    const isValue = command.kind === DL.Kind.Value;
    const dataType = command.dataType.trim() || DL.DEFAULT_DATA_TYPE;
    const types = DL.DATA_TYPES.indexOf(dataType) >= 0 ? DL.DATA_TYPES : [dataType].concat(DL.DATA_TYPES);
    const state = command.interlock.requiredState.trim().toUpperCase() === DL.OFF_STATE ? DL.OFF_STATE : DL.DEFAULT_REQUIRED_STATE;
    return `<tr>
        <td><input class="dl-inp${dlLevelClass(level(DL.Field.Command))}" data-key="${dlCommandKey(ci, DL.Field.Command)}" ${data(DL.Field.Command)} value="${dlAttr(command.name)}" aria-label="Command name"></td>
        <td><select class="dl-sel" data-key="c${ci}-kind" ${data(DL_KIND_FIELD)} aria-label="Kind"
          title="Bit: a step action drives the Drive signal. Value: 'Dev.Cmd := value' writes the Value signal.">
          <option value="${DL.Kind.Bit}"${isValue ? '' : ' selected'}>Bit</option><option value="${DL.Kind.Value}"${isValue ? ' selected' : ''}>Value</option></select></td>
        <td>${dlSignalCell(signals, command.driveSignal, dlCommandKey(ci, DL.Field.DriveSignal), data(DL.Field.DriveSignal), level(DL.Field.DriveSignal), 'Drive signal')}</td>
        <td>${dlSignalCell(signals, command.interlock.signal, dlCommandKey(ci, DL.Field.Interlock), data(DL.Field.Interlock), level(DL.Field.Interlock), 'Interlock signal')}</td>
        <td><button class="dl-state${state === DL.OFF_STATE ? ' off' : ''}" data-action="toggle-state" data-cmd="${ci}"
          title="Interlock required state" ${command.interlock.signal.trim() ? '' : 'disabled'}>${state}</button></td>
        <td>${dlSignalCell(signals, command.complete.sensor, dlCommandKey(ci, DL.Field.Complete), data(DL.Field.Complete), level(DL.Field.Complete), 'Complete signal')}</td>
        <td>${isValue ? dlSignalCell(signals, command.valueSignal, dlCommandKey(ci, DL.Field.ValueSignal), data(DL.Field.ValueSignal), level(DL.Field.ValueSignal), 'Value signal') : '<span class="dl-none">—</span>'}</td>
        <td>${isValue ? `<select class="dl-sel" data-key="c${ci}-type" ${data(DL_DATA_TYPE_FIELD)} aria-label="Data type">${types.map(type =>
          `<option value="${dlAttr(type)}"${type === dataType ? ' selected' : ''}>${esc(type)}</option>`).join('')}</select>` : '<span class="dl-none">—</span>'}</td>
        <td><button class="btn dl-icon" data-action="delete-command" data-cmd="${ci}" title="Delete command" aria-label="Delete command">✕</button></td>
      </tr>`;
  }).join('');
  const example = DL.defaultActionLabel(device, device.commands.length ? device.commands[0].name : 'extend');
  return `
    <table class="dl-table">
      <thead><tr>
        <th style="width:11%">Command</th><th style="width:8%">Kind</th><th style="width:17%">Drive</th>
        <th style="width:17%">Interlock</th><th style="width:6%">State</th><th style="width:17%">Complete</th>
        <th style="width:13%">Value signal</th><th style="width:7%">Type</th><th style="width:4%"></th>
      </tr></thead>
      <tbody>${rows || '<tr><td colspan="9" class="dl-muted">No commands yet.</td></tr>'}</tbody>
    </table>
    <div class="dl-under">
      <button class="btn" data-action="add-command">+ Add command</button>
      <span class="dl-muted">${signals ? 'Signals come from the Struct Data.' : 'No Struct Data of this name in the project: type the signal paths.'}
        Empty labels are generated on Save: “${esc(example)}”.</span>
    </div>`;
}

function dlErrorsHtml(device: DlDevice, deviceIndex: number, issues: DlIssue[], signals: string[] | null): string {
  const deviceLevel = (field: string): string => DL.fieldLevel(issues, deviceIndex, null, field);
  const rows = device.codes.map((code, row) => {
    const level = (field: string): string => DL.rowLevel(issues, deviceIndex, row, field);
    const data = (field: string): string => `data-code-row="${row}" data-field="${field}"`;
    return `<tr>
        <td><input class="dl-inp${dlLevelClass(level(DL.Field.ErrorCodeId))}" data-key="${dlCodeKey(row, DL.Field.ErrorCodeId)}" ${data(DL.Field.ErrorCodeId)} value="${dlAttr(code.id)}" placeholder="e.g. ExtendNG" aria-label="Error id"></td>
        <td><input class="dl-inp${dlLevelClass(level(DL.Field.ErrorCode))}" data-key="${dlCodeKey(row, DL.Field.ErrorCode)}" ${data(DL.Field.ErrorCode)} value="${dlAttr(code.code)}" inputmode="numeric" aria-label="Error code"></td>
        <td><input class="dl-inp dl-text" data-key="${dlCodeKey(row, DL_MESSAGE_FIELD)}" ${data(DL_MESSAGE_FIELD)} value="${dlAttr(code.message)}" aria-label="Message"></td>
        <td><button class="btn dl-icon" data-action="delete-code" data-code-row="${row}" title="Delete error" aria-label="Delete error">✕</button></td>
      </tr>`;
  }).join('');
  return `
    <div class="dl-top dl-top-flat">
      <label class="dl-field">Error signal (BOOL)
        ${dlSignalCell(signals, device.errorSignal, DL_ERROR_SIGNAL_KEY, `data-device-field="${DL.Field.ErrorSignal}"`, deviceLevel(DL.Field.ErrorSignal), 'Error signal')}</label>
      <label class="dl-field">ErrorID signal
        ${dlSignalCell(signals, device.errorIdSignal, DL_ERROR_ID_SIGNAL_KEY, `data-device-field="${DL.Field.ErrorIdSignal}"`, deviceLevel(DL.Field.ErrorIdSignal), 'ErrorID signal')}</label>
    </div>
    <table class="dl-table dl-table-codes">
      <thead><tr><th style="width:26%">Id</th><th style="width:12%">Code</th><th style="width:56%">Message</th><th style="width:6%"></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="4" class="dl-muted">No errors. An Alarm row with Error empty still watches the Error signal alone; ErrorID is only for named errors.</td></tr>'}</tbody>
    </table>
    <div class="dl-under">
      <button class="btn" data-action="add-code">+ Add error</button>
      <span class="dl-muted">Code is the ErrorID value; a new row takes the largest code + 1. An Alarm row picks one by Id, or leaves Error empty to watch the Error signal alone (no ErrorID needed).</span>
    </div>`;
}

/** How the monitoring screens show the device type: only needed where the signal names do not tell. */
function dlMonitorHtml(device: DlDevice, deviceIndex: number, issues: DlIssue[], signals: string[] | null): string {
  const symbol = device.monitor.symbol.trim(), known = Object.keys(DL.MONITOR_SYMBOLS), field = DL.Field.MonitorSymbol;
  const option = (value: string, label: string): string => `<option value="${dlAttr(value)}"${value === symbol ? ' selected' : ''}>${esc(label)}</option>`;
  return `
    <div class="dl-top dl-top-flat">
      <label class="dl-field">Symbol on the monitoring screens
        <select class="dl-sel${dlLevelClass(DL.fieldLevel(issues, deviceIndex, null, field))}" data-key="${dlMonitorKey(field)}" data-device-field="${field}">
          ${option('', 'Automatic, from the signal names')}${known.map(key => option(key, DL.MONITOR_SYMBOLS[key].label)).join('')}${symbol && known.indexOf(symbol) < 0 ? option(symbol, symbol + ' (not known)') : ''}
        </select></label>
      ${DL.monitorSignalsOf(symbol).map(signal => {
        const name = DL.MONITOR_FIELD + signal.key;
        return `<label class="dl-field">${esc(signal.label)}
        ${dlSignalCell(signals, device.monitor.signals[signal.key] || '', dlMonitorKey(name), `data-device-field="${name}"`, DL.fieldLevel(issues, deviceIndex, null, name), signal.label, 'found by its name')}</label>`;
      }).join('')}
    </div>
    <div class="dl-under"><span class="dl-muted">Optional. Used by the “Monitoring” tab only, not by code generation. Pick a symbol when the tab does not know the device,
      and a signal when the tab takes the wrong one.</span></div>`;
}

function dlJsonHtml(device: DlDevice): string {
  return `
    <p class="dl-muted dl-json-note">What Save writes for this device (read-only).</p>
    <pre class="dl-json">${esc(JSON.stringify(DL.preview(device), null, 2))}</pre>`;
}

function dlTabButton(state: DlState, tab: DlTab, label: string, level: string, count: number | null): string {
  return `<button class="dl-tab${state.tab === tab ? ' on' : ''}" role="tab" data-action="tab" data-tab="${tab}">
      ${level ? `<span class="dl-dot${dlLevelClass(level)}"></span>` : ''}${esc(label)}${count === null ? '' : ` <span class="dl-tab-count">${count}</span>`}</button>`;
}

function dlEditorHtml(state: DlState, issues: DlIssue[], structs: GrafcetStudioDeviceLibrary.StructSignals): string {
  const device = dlCurrent();
  if (!device) return '<div class="dl-main"><div class="dl-empty">Add a device type to start.</div></div>';
  const index = state.selected;
  const signals = DL.signalsFor(structs, device.deviceId);
  const structNames = dlDeviceStructNames();
  return `
    <div class="dl-main">
      <div class="dl-top">
        <label class="dl-field">Struct Data (deviceId)
          <input class="dl-inp${dlLevelClass(DL.fieldLevel(issues, index, null, DL.Field.DeviceId))}" list="dl-structs" data-key="${DL_DEVICE_ID_KEY}"
            data-device-field="deviceId" value="${dlAttr(device.deviceId)}">
          <datalist id="dl-structs">${structNames.map(name => `<option value="${dlAttr(name)}"></option>`).join('')}</datalist>
        </label>
        <label class="dl-field">Display name
          <input class="dl-inp" data-key="device-name" data-device-field="name" value="${dlAttr(device.name)}" placeholder="${dlAttr(device.deviceId)}">
        </label>
        <span class="dlg-spacer"></span>
        <span class="dl-muted">${signals ? `${signals.length} signals in Struct Data` : 'No Struct Data with this name in the project'}</span>
      </div>
      <div class="dl-tabs" role="tablist">
        ${dlTabButton(state, DlTab.Commands, 'Commands', DL.tabLevel(issues, index, false), device.commands.length)}
        ${dlTabButton(state, DlTab.Errors, 'Errors', DL.tabLevel(issues, index, true), device.codes.length)}
        ${dlTabButton(state, DlTab.Monitor, 'Monitor', DL.monitorLevel(issues, index), null)}
        ${dlTabButton(state, DlTab.Json, 'JSON preview', '', null)}
      </div>
      <div class="dl-body">${state.tab === DlTab.Errors ? dlErrorsHtml(device, index, issues, signals)
        : state.tab === DlTab.Monitor ? dlMonitorHtml(device, index, issues, signals)
        : state.tab === DlTab.Json ? dlJsonHtml(device) : dlCommandsHtml(device, index, issues, signals)}</div>
    </div>`;
}

function dlAddFormHtml(state: DlState): string {
  const form = state.addForm;
  if (!form) return '';
  const free = DL.freeStructs(state.devices, dlDeviceStructNames());
  const suggestion = form.suggest ? dlSuggestion(form.struct) : null;
  let note = 'An empty device type; pick its Struct Data and add commands.';
  if (form.struct && !form.suggest) note = 'An empty device type for this Struct Data.';
  if (suggestion) {
    const names = suggestion.commands.map(command => command.name);
    const errors = suggestion.errorSignal || suggestion.errorIdSignal
      ? ` Error signals: ${suggestion.errorSignal || '—'} / ${suggestion.errorIdSignal || '—'}.` : '';
    note = names.length
      ? `Suggests ${names.length} command(s) from the signal names: ${names.join(', ')}.${errors} Check them before saving.`
      : `No commands could be read from the signal names.${errors}`;
  }
  return `
    <div class="dl-form-bg">
      <div class="dl-form" role="dialog" aria-label="Add device type">
        <div class="dl-form-title">Add device type</div>
        <label class="dl-field dl-field-wide">Struct Data
          <select class="dl-sel" data-form-field="struct">
            ${free.map(name => `<option value="${dlAttr(name)}"${name === form.struct ? ' selected' : ''}>${esc(name)}</option>`).join('')}
            <option value=""${form.struct ? '' : ' selected'}>(none, pick later)</option>
          </select></label>
        <label class="dl-check"><input type="checkbox" data-form-field="suggest"${form.suggest ? ' checked' : ''}${form.struct ? '' : ' disabled'}>
          Suggest commands from the signal names (Cmd… drives, ILock… interlocks, Status… feedback, Error / ErrorID)</label>
        <p class="dl-muted">${esc(note)}</p>
        <div class="dl-form-actions">
          <button class="btn" data-action="add-cancel">Cancel</button>
          <button class="btn g" data-action="add-confirm">Add</button>
        </div>
      </div>
    </div>`;
}

function dlFooterHtml(state: DlState, issues: DlIssue[]): string {
  dlShownIssues = issues;
  const list = issues.map((issue, i) => {
    const device = state.devices[issue.deviceIndex];
    const name = (device && device.deviceId.trim()) || issue.deviceId || '(no deviceId)';
    return `<button class="dl-issue${dlLevelClass(issue.level)}" data-action="goto" data-issue="${i}" title="Show this">
        <span class="dl-dot${dlLevelClass(issue.level)}"></span><b>${esc(name)}</b><span>${esc(issue.message)}</span></button>`;
  }).join('');
  const blocked = DL.hasErrors(issues);
  return `
    <div class="dl-foot">
      <div class="dl-issues">${list || '<span class="dl-ok">No problems. Ready to save.</span>'}</div>
      ${state.dirty ? '<span class="dl-dirty">● Unsaved changes</span>' : `<span class="dl-muted">${esc(state.savedNote)}</span>`}
      <button class="btn" data-action="reload" title="Read the file again">⟳ Reload</button>
      <button class="btn g" data-action="save" ${blocked || state.saving ? 'disabled' : ''}
        title="${blocked ? 'Fix the errors (red) first' : 'Write the device library (the old file is kept as .bak)'}">${state.saving ? 'Saving…' : '💾 Save'}</button>
    </div>`;
}

function dlRender(): void {
  const state = dlState;
  if (!state) return;
  let el = document.getElementById(DL_MODAL_ID);
  const active = document.activeElement as HTMLInputElement | null;
  const focusKey = active && el && el.contains(active) ? active.getAttribute('data-key') : null;
  const caret = focusKey && active && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null;
  const scroll = el ? (el.querySelector('.dl-body') as HTMLElement | null)?.scrollTop || 0 : 0;
  if (!el) {
    el = document.createElement('div');
    el.id = DL_MODAL_ID;
    el.className = 'modal-bg show modal-bg-stretch';
    el.addEventListener('click', dlOnClick);
    el.addEventListener('input', dlOnInput);
    el.addEventListener('change', dlOnChange);
    document.body.appendChild(el);
  }

  const structs = dlStructSignals();
  const issues = state.loading || state.loadError ? [] : dlIssues(state);
  let body: string;
  if (state.loading) body = '<div class="dl-empty">Reading the device library…</div>';
  else if (state.loadError) body = `<div class="dl-empty dl-bad">⛔ ${esc(state.loadError)}</div>`;
  else body = `<div class="dl-columns">${dlDeviceListHtml(state, issues)}${dlEditorHtml(state, issues, structs)}</div>${dlFooterHtml(state, issues)}`;

  el.innerHTML = `
    <div class="modal dlg-modal dl-modal">
      <div class="dlg-head">
        <span class="dlg-head-icon">🧰</span>
        <span class="dlg-head-title">Device Library</span>
        <span class="ws-file" title="${dlAttr(state.path)}">${esc(state.path)}${!state.loading && !state.loadError && !state.exists ? ' (new file)' : ''}</span>
        <span class="dlg-spacer"></span>
        <button class="btn" data-action="close" aria-label="Close">✕</button>
      </div>
      ${state.error ? `<div class="fr-error"><span>⛔ Not saved. ${esc(state.error)}</span><button class="btn" data-action="error-ok">OK</button></div>` : ''}
      ${body}
      ${!state.loading && !state.loadError ? dlAddFormHtml(state) : ''}
    </div>`;

  const bodyEl = el.querySelector('.dl-body') as HTMLElement | null;
  if (bodyEl) bodyEl.scrollTop = scroll;
  if (focusKey) {
    const again = el.querySelector(`[data-key="${focusKey}"]`) as HTMLInputElement | null;
    if (again) {
      again.focus();
      if (caret && typeof again.setSelectionRange === 'function' && again.tagName === 'INPUT') {
        try { again.setSelectionRange(caret[0], caret[1]); } catch (e) { /* not a text box */ }
      }
    }
  }
  if (dlPendingFocus) {
    const cell = el.querySelector(`[data-key="${dlPendingFocus}"]`) as HTMLElement | null;
    dlPendingFocus = null;
    if (cell) {
      cell.focus();
      cell.classList.add('dl-flash');
      if (typeof cell.scrollIntoView === 'function') cell.scrollIntoView({ block: 'nearest' });
    }
  }
}

// ---- Events ----------------------------------------------------------------------------------------------

function dlOnClick(event: Event): void {
  const state = dlState;
  const target = (event.target as HTMLElement).closest('[data-action]') as HTMLElement | null;
  if (!state || !target || (target as HTMLButtonElement).disabled) return;
  const device = dlCurrent();
  const ci = Number(target.getAttribute('data-cmd'));
  const command = device && !isNaN(ci) ? device.commands[ci] : undefined;
  switch (target.getAttribute('data-action')) {
    case 'close': void dlClose(); break;
    case 'reload': void dlReload(); break;
    case 'save': void dlSave(); break;
    case 'error-ok': state.error = ''; dlRender(); break;
    case 'pick': state.selected = Number(target.getAttribute('data-index')) || 0; dlRender(); break;
    case 'add-device': dlOpenAddForm(); break;
    case 'add-confirm': dlAddDevice(); break;
    case 'add-cancel': state.addForm = null; dlRender(); break;
    case 'clone-device': dlCloneDevice(); break;
    case 'goto': {
      const issue = dlShownIssues[Number(target.getAttribute('data-issue'))];
      if (issue) dlGoto(issue);
      break;
    }
    case 'tab': state.tab = (target.getAttribute('data-tab') as DlTab) || DlTab.Commands; dlRender(); break;
    case 'add-code':
      if (device) { dlAddErrorCode(device); dlChanged(); }
      break;
    case 'delete-code': {
      const row = Number(target.getAttribute('data-code-row'));
      if (device && !isNaN(row) && device.codes[row]) { device.codes.splice(row, 1); dlChanged(); }
      break;
    }
    case 'delete-device': void dlDeleteDevice(); break;
    case 'add-command':
      if (device) { device.commands.push(DL.newCommand()); dlChanged(); }
      break;
    case 'delete-command':
      if (device && command) { device.commands.splice(ci, 1); dlChanged(); }
      break;
    case 'toggle-state':
      if (command) {
        const off = command.interlock.requiredState.trim().toUpperCase() === DL.OFF_STATE;
        command.interlock.requiredState = off ? DL.DEFAULT_REQUIRED_STATE : DL.OFF_STATE;
        dlChanged();
      }
      break;
  }
}

/** Text boxes: the model follows every keystroke so the checks stay live; the box keeps its focus. */
function dlOnInput(event: Event): void {
  const target = event.target as HTMLInputElement;
  if (target.tagName !== 'INPUT' || target.hasAttribute('data-form-field')) return;
  dlApply(target);
}

/** Lists: applied when a signal is picked. */
function dlOnChange(event: Event): void {
  const target = event.target as HTMLSelectElement;
  const formField = target.getAttribute('data-form-field');
  if (formField && dlState && dlState.addForm) {
    if (formField === 'struct') dlState.addForm.struct = target.value;
    else if (formField === 'suggest') dlState.addForm.suggest = (target as unknown as HTMLInputElement).checked;
    dlRender();
    return;
  }
  if (target.tagName !== 'SELECT') return;
  dlApply(target);
}

function dlApply(target: HTMLInputElement | HTMLSelectElement): void {
  const device = dlCurrent();
  if (!device) return;
  const deviceField = target.getAttribute('data-device-field');
  const codeRow = target.getAttribute('data-code-row');
  if (deviceField === 'deviceId') dlSetDeviceId(device, target.value);
  else if (deviceField === 'name') dlSetDeviceName(device, target.value);
  else if (deviceField === DL.Field.ErrorSignal) device.errorSignal = target.value;
  else if (deviceField === DL.Field.ErrorIdSignal) device.errorIdSignal = target.value;
  // Other symbols read other signals.
  else if (deviceField === DL.Field.MonitorSymbol) device.monitor = { symbol: target.value, signals: {} };
  else if (deviceField && deviceField.startsWith(DL.MONITOR_FIELD)) device.monitor.signals[deviceField.slice(DL.MONITOR_FIELD.length)] = target.value;
  else if (codeRow !== null) {
    const code = device.codes[Number(codeRow)];
    const field = target.getAttribute('data-field');
    if (!code) return;
    if (field === DL.Field.ErrorCodeId) code.id = target.value;
    else if (field === DL.Field.ErrorCode) code.code = target.value;
    else if (field === DL_MESSAGE_FIELD) code.message = target.value;
    else return;
  } else {
    const command = device.commands[Number(target.getAttribute('data-cmd'))];
    const field = target.getAttribute('data-field') || '';
    if (!command || !field) return;
    if (field === DL.Field.Command) dlSetCommandName(device, command, target.value);
    else if (field === DL_KIND_FIELD) dlSetKind(command, target.value);
    else if (field === DL_DATA_TYPE_FIELD) command.dataType = target.value;
    else dlSetSignal(command, field, target.value);
  }
  dlChanged();
}
