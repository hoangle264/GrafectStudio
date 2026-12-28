"use strict";

// Linked variable workbook (docs/DESIGN_EXCEL_SOURCE_OF_TRUTH.md, phase 4).
// Once a project is linked, structs, global variables and physical IO are edited in Excel only:
// the app shows them read-only, watches the file, and opens the Sync diff when the file is saved.
// On load it compares the file and the project with the last sync (content hashes) and says which side moved.

interface WbFileMessage {
  action: 'status' | 'changed' | 'backup' | 'error' | 'flowStepMembers' | 'flowsAdded' | 'structSheetsAdded' | 'pointsAdded' | 'constantsAdded';
  requestId: string;
  path: string;
  exists: boolean;
  hash: string;
  modifiedAt: string;
  backupPath: string;
  /** constantsAdded: the names written to the Constants sheet. */
  names: string[];
  error: string;
}

let wbCheckRequestId = '';
let wbCheckManual = false;
/** Last known state against the last sync, for the link bar; null until checked. */
let wbDrift: GrafcetStudioWorkbookSync.Drift | null = null;

function wbLink(): GrafcetStudioProject.WorkbookLink | null {
  return typeof project !== 'undefined' && project ? GrafcetStudioWorkbookSync.getLink(project) : null;
}

function wbLinkedTo(path: string): boolean {
  const link = wbLink();
  return !!link && GrafcetStudioWorkbookSync.samePath(link.path, path);
}

function wbPost(action: string, path: string, requestId?: string): boolean {
  const host = wsHost();
  if (!host) return false;
  host.postMessage({ type: 'VARIABLE_WORKBOOK_FILE', payload: { action, requestId: requestId || '', path } });
  return true;
}

function wbProjectHash(): string {
  return GrafcetStudioWorkbookSync.fingerprint(wsSyncContext());
}

/** True (and says why) when the project is linked: the caller must not change structs, variables or physical IO. */
function wbEditLocked(what: string): boolean {
  const link = wbLink();
  if (!link) return false;
  toast('🔒 ' + what + ' come from the linked workbook ' + wsFileName(link.path) + '. Edit them in Excel and save; the app shows the changes to apply.', { kind: 'warn', duration: 5000 });
  return true;
}

/** Whether a variable row is read-only: linked project, and a variable the workbook manages. */
function wbVariableLocked(variable: GrafcetStudioProject.ProjectVariable | null | undefined): boolean {
  if (!wbLink()) return false;
  // Unit config rows have no record of their own; they are managed too.
  return !variable || GrafcetStudioWorkbookSync.api.isManagedVariable(variable);
}

/** Notes that the project and the file at <path> agree as of now (inside an undoable change when there is one). */
function wbRecordSync(path: string, fileHash: string, platform: string, projectHash?: string): void {
  const old = wbLink();
  project.workbookLink = GrafcetStudioWorkbookSync.makeLink(
    path, platform || (old && old.platform) || 'Keyence', fileHash, projectHash || wbProjectHash(), new Date());
  wbDrift = 'in-sync';
}

/** After a sync or export with a file the project is not linked to: offer to link it. */
async function wbOfferLink(path: string, fileHash: string, platform: string, projectHash?: string): Promise<void> {
  if (!path || !fileHash) return;
  const current = wbLink();
  const name = wsFileName(path);
  const intro = current
    ? 'This project is linked to ' + wsFileName(current.path) + '. Link it to ' + name + ' instead?'
    : 'Link this project to ' + name + '?';
  const ok = await confirmDialog('Link to Excel workbook', intro + '\n\n'
    + 'Once linked, the workbook is the source of truth: Struct Data, global variables and physical IO become read-only in the app. '
    + 'Edit them in Excel and save; the app notices and shows the changes to apply. Each apply keeps a backup copy of the workbook. '
    + 'IO Mapping, diagrams and everything else stay editable in the app.', 'Link', false);
  if (!ok) return;
  wbRecordSync(path, fileHash, platform, projectHash);
  saveProject();
  wbPost('watch', path);
  wbRefreshUi();
  if (typeof frLoadCanvasRelations === 'function') frLoadCanvasRelations();
  toast('📗 Linked to ' + name + '.');
}

async function wbUnlink(): Promise<void> {
  const link = wbLink();
  if (!link) return;
  const ok = await confirmDialog('Unlink Excel workbook',
    'Stop using ' + wsFileName(link.path) + ' as the source of truth? Structs, variables and physical IO become editable in the app again. The file is not changed.',
    'Unlink', true);
  if (!ok) return;
  delete project.workbookLink;
  wbDrift = null;
  saveProject();
  wbPost('watch', '');
  wbRefreshUi();
  if (typeof frSetCanvasModel === 'function') frSetCanvasModel('', null);
  if (typeof renderGlobalVarTable === 'function') renderGlobalVarTable();
  toast('Unlinked from ' + wsFileName(link.path) + '.');
}

function wbOpenExcel(): void {
  const link = wbLink();
  if (!link) return;
  if (!wbPost('open', link.path)) notifyError('Opening Excel needs the desktop app.');
}

/** Asks the host how the linked file stands; the answer arrives in receiveVariableWorkbookFile. */
function wbCheck(manual: boolean): void {
  const link = wbLink();
  if (!link) return;
  wbCheckRequestId = 'wbc-' + Date.now();
  wbCheckManual = manual;
  wbPost('check', link.path, wbCheckRequestId);
}

/** Called once the project is loaded at startup. */
function wbOnProjectLoaded(): void {
  wbRefreshUi();
  if (wbLink()) wbCheck(false);
  if (typeof frLoadCanvasRelations === 'function') frLoadCanvasRelations();
}

function receiveVariableWorkbookFile(message: WbFileMessage): void {
  if (!message) return;
  switch (message.action) {
    case 'status':
      if (message.requestId !== wbCheckRequestId) return;
      wbCheckRequestId = '';
      void wbHandleStatus(message);
      return;
    case 'changed':
      wbHandleChanged(message);
      return;
    case 'backup':
      return;
    case 'flowStepMembers':
      wsOnFlowStepMembersAdded(message);
      return;
    case 'flowsAdded':
      wsOnFlowsAdded(message);
      return;
    case 'structSheetsAdded':
      wsOnStructSheetsAdded(message);
      return;
    case 'pointsAdded':
      monitorPointsAdded(message, true);
      return;
    case 'constantsAdded':
      cgConstantsAdded(message, true);
      return;
    case 'error':
      monitorPointsAdded(message, false);
      cgConstantsAdded(message, false);
      if (wsState && wsState.adding && message.requestId === wsState.adding) {
        // A Sync "Add to Excel" was refused (file open in Excel, changed since read): let it be tried again.
        wsState.adding = undefined;
        wsRenderDiff();
      }
      notifyError('Excel workbook: ' + (message.error || 'unknown error') + (message.path ? ' (' + wsFileName(message.path) + ')' : ''));
      return;
  }
}

async function wbHandleStatus(message: WbFileMessage): Promise<void> {
  const link = wbLink();
  if (!link || !GrafcetStudioWorkbookSync.samePath(link.path, message.path)) return;
  if (message.exists) wbPost('watch', link.path);
  const state = GrafcetStudioWorkbookSync.drift(link, message, wbProjectHash());
  wbDrift = state;
  wbRefreshUi();
  const name = wsFileName(link.path);

  switch (state) {
    case 'in-sync':
      if (wbCheckManual) toast('✓ The project and ' + name + ' match their last sync.');
      return;
    case 'unreadable':
      notifyError('Cannot read the linked workbook ' + name + ': ' + (message.error || 'unknown error'));
      return;
    case 'file-changed':
      toast('📗 ' + name + ' changed since the last sync: showing the changes.', { kind: 'info' });
      showWorkbookSync(link.path, true);
      return;
    case 'missing': {
      const choice = await choiceDialog<'export' | 'other' | 'unlink' | ''>({
        title: 'Linked workbook not found',
        message: 'The linked workbook was not found:\n' + link.path + '\n\n'
          + 'Export again: write the project to that path (the file comes back as the project has it).\n'
          + 'Use another file: pick a workbook and sync from it.\n'
          + 'Unlink: edit structs, variables and physical IO in the app again.',
        choices: [
          { label: 'Export again', value: 'export', style: 'primary' },
          { label: 'Use another file', value: 'other' },
          { label: 'Unlink', value: 'unlink', style: 'danger' }
        ],
        cancelValue: ''
      });
      if (choice === 'export') void showWorkbookExport();
      else if (choice === 'other') showWorkbookSync('', false, true);
      else if (choice === 'unlink') void wbUnlink();
      return;
    }
    case 'project-changed': {
      const choice = await choiceDialog<'export' | 'sync' | ''>({
        title: 'Project changed, workbook did not',
        message: 'Structs, variables or physical IO in this project changed since the last sync with ' + name + ', but the workbook did not.\n\n'
          + 'Write to workbook: export the project over the file (a backup of the file is kept).\n'
          + 'Take the workbook: review the differences and bring the project back in line with the file.',
        choices: [
          { label: 'Write to workbook', value: 'export', style: 'primary' },
          { label: 'Take the workbook', value: 'sync' }
        ],
        cancelValue: ''
      });
      if (choice === 'export') void showWorkbookExport();
      else if (choice === 'sync') showWorkbookSync(link.path);
      return;
    }
    case 'both-changed': {
      const choice = await choiceDialog<'sync' | 'export' | ''>({
        title: 'Workbook and project both changed',
        message: 'Both ' + name + ' and the project changed since the last sync.\n\n'
          + 'Review workbook changes: the workbook wins for every row you apply.\n'
          + 'Overwrite the workbook: export the project over the file (a backup of the file is kept); edits made in Excel are lost from it.',
        choices: [
          { label: 'Review workbook changes', value: 'sync', style: 'primary' },
          { label: 'Overwrite the workbook', value: 'export', style: 'danger' }
        ],
        cancelValue: ''
      });
      if (choice === 'sync') showWorkbookSync(link.path);
      else if (choice === 'export') void showWorkbookExport();
      return;
    }
  }
}

/** The watcher saw the linked file saved. */
function wbHandleChanged(message: WbFileMessage): void {
  const link = wbLink();
  if (!link || !GrafcetStudioWorkbookSync.samePath(link.path, message.path)) return;
  // The flow relations view reads the file itself, so it refreshes on any save.
  if (message.exists && typeof frOnWorkbookChanged === 'function') frOnWorkbookChanged(message.path, message.hash);
  if (!message.exists || !message.hash || message.hash === link.fileHash) return;
  wbDrift = 'file-changed';
  wbRefreshUi();
  toast('📗 ' + wsFileName(link.path) + ' was saved: showing the changes.', { kind: 'info' });
  showWorkbookSync(link.path, true);
}

const WB_DRIFT_LABEL: Record<GrafcetStudioWorkbookSync.Drift, string> = {
  'in-sync': '',
  'missing': '⚠ file not found',
  'unreadable': '⚠ file unreadable',
  'file-changed': '⚠ workbook changed, not applied yet',
  'project-changed': '⚠ project changed since last sync',
  'both-changed': '⚠ both changed since last sync'
};

/** Link bar in the Variables / IO Mapping panels, and the body class the read-only styles hang on. */
function wbRefreshUi(): void {
  const link = wbLink();
  document.body.classList.toggle('wb-linked', !!link);
  document.querySelectorAll<HTMLElement>('.wb-link-bar').forEach(function(bar) {
    if (!link) {
      bar.classList.add('is-hidden');
      bar.innerHTML = '';
      return;
    }
    const synced = link.syncedAt ? new Date(link.syncedAt) : null;
    const when = synced && !isNaN(synced.getTime()) ? synced.toLocaleString() : '';
    const state = wbDrift ? WB_DRIFT_LABEL[wbDrift] : '';
    bar.classList.remove('is-hidden');
    bar.innerHTML = '<span class="wb-link-icon">🔒📗</span>'
      + '<span class="wb-link-text">Linked to <b title="' + esc(link.path) + '">' + esc(wsFileName(link.path)) + '</b>'
      + ' (' + esc(link.platform) + ')' + (when ? ' · last sync ' + esc(when) : '')
      + ' · edit structs, variables and physical IO in Excel</span>'
      + (state ? '<span class="wb-link-state">' + esc(state) + '</span>' : '')
      + '<span class="dlg-spacer"></span>'
      + '<button class="panel-head-btn btn-cyan" onclick="wbOpenExcel()" title="' + esc(link.path) + '">Open in Excel</button>'
      + '<button class="panel-head-btn" onclick="showWorkbookSync()" title="Read the workbook and review the changes">Sync now</button>'
      + '<button class="panel-head-btn" onclick="wbCheck(true)" title="Compare the file and the project with the last sync">Check</button>'
      + '<button class="panel-head-btn" onclick="wbUnlink()" title="Make structs, variables and physical IO editable in the app again">Unlink</button>';
  });
}
