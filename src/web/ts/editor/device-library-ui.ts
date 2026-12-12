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

const enum DlTab { Commands = 'commands' }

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
}

let dlState: DlState | null = null;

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
    unknownKeys: [], unknownAcked: false, hostIssues: []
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

function dlAddDevice(): void {
  const state = dlState;
  if (!state) return;
  const free = DL.freeStructs(state.devices, dlDeviceStructNames());
  state.devices.push(DL.newDevice(free[0] || ''));
  state.selected = state.devices.length - 1;
  dlChanged();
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
function dlSignalCell(signals: string[] | null, value: string, key: string, data: string, level: string, label: string): string {
  const cls = dlLevelClass(level);
  if (!signals) {
    return `<input class="dl-inp${cls}" data-key="${key}" ${data} value="${dlAttr(value)}" placeholder="signal path" aria-label="${dlAttr(label)}">`;
  }
  const current = value.trim();
  const missing = current && signals.indexOf(current) < 0
    ? `<option value="${dlAttr(current)}" selected>${esc(current)} (not found)</option>` : '';
  const options = signals.map(signal => `<option value="${dlAttr(signal)}"${signal === current ? ' selected' : ''}>${esc(signal)}</option>`).join('');
  return `<select class="dl-sel${cls}" data-key="${key}" ${data} aria-label="${dlAttr(label)}"><option value=""${current ? '' : ' selected'}>—</option>${missing}${options}</select>`;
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
    const state = command.interlock.requiredState.trim().toUpperCase() === DL.OFF_STATE ? DL.OFF_STATE : DL.DEFAULT_REQUIRED_STATE;
    return `<tr>
        <td><input class="dl-inp${dlLevelClass(level(DL.Field.Command))}" data-key="c${ci}-name" ${data(DL.Field.Command)} value="${dlAttr(command.name)}" aria-label="Command name"></td>
        <td class="dl-kind" title="${isValue ? 'Value command: edited in the next version of this editor' : 'Bit command'}">${isValue ? 'Value' : 'Bit'}</td>
        <td>${dlSignalCell(signals, command.driveSignal, `c${ci}-drive`, data(DL.Field.DriveSignal), level(DL.Field.DriveSignal), 'Drive signal')}</td>
        <td>${dlSignalCell(signals, command.interlock.signal, `c${ci}-il`, data(DL.Field.Interlock), level(DL.Field.Interlock), 'Interlock signal')}</td>
        <td><button class="dl-state${state === DL.OFF_STATE ? ' off' : ''}" data-action="toggle-state" data-cmd="${ci}"
          title="Interlock required state" ${command.interlock.signal.trim() ? '' : 'disabled'}>${state}</button></td>
        <td>${dlSignalCell(signals, command.complete.sensor, `c${ci}-done`, data(DL.Field.Complete), level(DL.Field.Complete), 'Complete signal')}</td>
        <td><button class="btn dl-icon" data-action="delete-command" data-cmd="${ci}" title="Delete command" aria-label="Delete command">✕</button></td>
      </tr>`;
  }).join('');
  const example = DL.defaultActionLabel(device, device.commands.length ? device.commands[0].name : 'extend');
  return `
    <table class="dl-table">
      <thead><tr>
        <th style="width:14%">Command</th><th style="width:7%">Kind</th><th style="width:22%">Drive</th>
        <th style="width:22%">Interlock</th><th style="width:7%">State</th><th style="width:22%">Complete</th><th style="width:6%"></th>
      </tr></thead>
      <tbody>${rows || '<tr><td colspan="7" class="dl-muted">No commands yet.</td></tr>'}</tbody>
    </table>
    <div class="dl-under">
      <button class="btn" data-action="add-command">+ Add command</button>
      <span class="dl-muted">${signals ? 'Signals come from the Struct Data.' : 'No Struct Data of this name in the project: type the signal paths.'}
        Empty labels are generated on Save: “${esc(example)}”.</span>
    </div>`;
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
          <input class="dl-inp${dlLevelClass(DL.fieldLevel(issues, index, null, DL.Field.DeviceId))}" list="dl-structs" data-key="device-id"
            data-device-field="deviceId" value="${dlAttr(device.deviceId)}">
          <datalist id="dl-structs">${structNames.map(name => `<option value="${dlAttr(name)}"></option>`).join('')}</datalist>
        </label>
        <label class="dl-field">Display name
          <input class="dl-inp" data-key="device-name" data-device-field="name" value="${dlAttr(device.name)}" placeholder="${dlAttr(device.deviceId)}">
        </label>
        <span class="dlg-spacer"></span>
        <span class="dl-muted">${signals ? `${signals.length} signals in Struct Data` : 'No Struct Data with this name in the project'}</span>
      </div>
      <div class="dl-tabs" role="tablist"><button class="dl-tab on" role="tab">Commands</button></div>
      <div class="dl-body">${dlCommandsHtml(device, index, issues, signals)}</div>
    </div>`;
}

function dlFooterHtml(state: DlState, issues: DlIssue[]): string {
  const list = issues.map(issue => {
    const device = state.devices[issue.deviceIndex];
    const name = (device && device.deviceId.trim()) || issue.deviceId || '(no deviceId)';
    return `<button class="dl-issue${dlLevelClass(issue.level)}" data-action="pick" data-index="${issue.deviceIndex}">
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
    case 'add-device': dlAddDevice(); break;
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
  if (target.tagName !== 'INPUT') return;
  dlApply(target);
}

/** Lists: applied when a signal is picked. */
function dlOnChange(event: Event): void {
  const target = event.target as HTMLSelectElement;
  if (target.tagName !== 'SELECT') return;
  dlApply(target);
}

function dlApply(target: HTMLInputElement | HTMLSelectElement): void {
  const device = dlCurrent();
  if (!device) return;
  const deviceField = target.getAttribute('data-device-field');
  if (deviceField === 'deviceId') dlSetDeviceId(device, target.value);
  else if (deviceField === 'name') dlSetDeviceName(device, target.value);
  else {
    const command = device.commands[Number(target.getAttribute('data-cmd'))];
    const field = target.getAttribute('data-field') || '';
    if (!command || !field) return;
    if (field === DL.Field.Command) dlSetCommandName(device, command, target.value);
    else dlSetSignal(command, field, target.value);
  }
  dlChanged();
}
