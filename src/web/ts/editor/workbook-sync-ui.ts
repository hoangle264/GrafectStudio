"use strict";

// "Sync from Excel": the host reads the variable workbook, this modal shows what would change
// (structs / variables / physical IO; add / change / remove) and applies the rows the user keeps ticked.

type WsMessage = GrafcetStudioWorkbookSync.WorkbookMessage;
type WsDiffRow = GrafcetStudioWorkbookSync.DiffRow;

interface WsState {
  requestId: string;
  path: string;
  workbook: GrafcetStudioWorkbookSync.Workbook | null;
  rows: WsDiffRow[];
  /** Rules the workbook breaks that did not stop it from being read; each says how the row was taken. */
  warnings: GrafcetStudioWorkbookSync.WorkbookIssue[];
  /** SHA-256 of the file as read: stored on the link once this read is applied (or found to match). */
  hash: string;
  /** Opened by the app itself (file saved, startup check): no dialog when there is nothing to apply. */
  quiet: boolean;
  /** Request id of a pending "Add to Excel" (struct Flow step members, flows, struct sheets, constants); one write at a time. */
  adding?: string;
  /** Structs the user unticked in "Struct sheets" (kept across re-renders of the dialog). */
  structSheetsSkipped?: string[];
  /** Names the flows use that neither the project nor the workbook declares, and that can be constants. */
  constantNames?: GrafcetStudioConstants.Undeclared[];
}

/** Names (lower case) the user unticked in "Constants": likely mistyped, so they stay unticked when the file is read again. */
const wsConstantsSkipped = new Set<string>();

let wsState: WsState | null = null;

const WS_SECTIONS: Array<[GrafcetStudioWorkbookSync.Section, string]> = [
  ['struct', 'STRUCT DATA'],
  ['variable', 'VARIABLES'],
  ['io', 'PHYSICAL IO'],
  ['flow', 'FLOWS (Flows sheet: which diagram each flow variable drives)'],
  ['constant', 'CONSTANTS (Constants sheet: names used in the flows instead of numbers)'],
  ['point', 'SERVO POINTS (Points sheet: names and positions shown on the Monitoring tab)']
];

function wsSyncContext(): GrafcetStudioWorkbookSync.SyncContext {
  return {
    project,
    loadDiagram: function(id: string) { return loadDiagramData(id); },
    unitSignals: GrafcetStudioVars.UNIT_SIGNALS,
    cylinderSignals: GrafcetStudioVars.CYL_SIGNALS
  };
}

function wsHost(): { postMessage(message: unknown): void } | null {
  const host = (window as Window & { chrome?: { webview?: { postMessage?: (message: unknown) => void } } }).chrome;
  const webview = host && host.webview;
  return webview && typeof webview.postMessage === 'function' ? { postMessage: webview.postMessage.bind(webview) } : null;
}

/**
 * Asks the host to read a workbook; the answer arrives in receiveVariableWorkbook. Without a path it reads the
 * linked workbook, or lets the user pick one (always, with <paramref name="pick"/>).
 */
function showWorkbookSync(path?: string, quiet?: boolean, pick?: boolean): void {
  const host = wsHost();
  if (!host) {
    notifyError('Sync from Excel needs the desktop app: the workbook is read by the host.');
    return;
  }
  const link = typeof wbLink === 'function' ? wbLink() : null;
  const target = path || (!pick && link ? link.path : '');
  const requestId = 'wb-' + Date.now();
  wsState = { requestId, path: target, workbook: null, rows: [], warnings: [], hash: '', quiet: !!quiet };
  host.postMessage({ type: 'READ_VARIABLE_WORKBOOK', payload: { requestId, path: target } });
}

function receiveVariableWorkbook(message: WsMessage): void {
  if (!message || !wsState || message.requestId !== wsState.requestId) return;
  if (message.cancelled) { wsState = null; return; }
  wsState.path = message.path || wsState.path;
  const issues = message.issues || [];
  if (!message.ok || !message.workbook) {
    wsRenderModal(wsBlockedHtml(issues), '', false);
    return;
  }
  // Persist the open canvas first so the usage scan sees what is on screen.
  if (typeof saveAutoDiagram === 'function') saveAutoDiagram();
  wsState.workbook = message.workbook;
  wsState.hash = message.hash || '';
  wsState.warnings = issues.filter(issue => !issue.blocking);
  wsState.rows = GrafcetStudioWorkbookSync.computeDiff(wsSyncContext(), message.workbook);
  wsState.constantNames = cgUndeclaredNames(message.workbook.variables.map(v => v.label).concat((message.workbook.constants || []).map(c => c.name)))
    .filter(n => GrafcetStudioConstants.canDeclare(n.name));
  if (!wsState.rows.length) {
    // Nothing to apply: the file as read is what the project already has.
    const { path, hash, quiet, warnings } = wsState;
    const platform = message.workbook.meta.platform;
    // Still a sync: IO rows without a variable get one by the same name, as after an apply.
    const { result: ioMatch, undo: ioUndo } = ioMatchUnmatchedUndoable();
    if (ioMatch.matched) wsRefreshIOMapping();
    if (wbLinkedTo(path)) {
      wbRecordSync(path, hash, platform);
      saveProject();
      wbRefreshUi();
      if (quiet && !warnings.length && !wsMissingStepMembers().length) {
        const flows = wsFlowsToAdd().length;
        const structSheets = wsStructSheetGaps().length;
        wsState = null;
        toast('✓ ' + wsFileName(path) + ' matches the project.'
          + (ioMatch.matched ? ' ' + ioAutoMatchSummary(ioMatch) + '.' : '')
          + (flows ? ' ' + flows + ' Macro diagram(s) have no row on the Flows sheet: open Sync from Excel to add them.' : '')
          + (structSheets ? ' ' + structSheets + ' struct(s) have no sheet or lack signal columns: open Sync from Excel to add them.' : ''),
          { action: ioUndo });
        return;
      }
    } else {
      if (ioMatch.matched) saveProject();
      void wbOfferLink(path, hash, platform);
    }
    if (ioUndo) toast(ioAutoMatchSummary(ioMatch), { action: ioUndo });
  }
  wsRenderDiff();
}

function wsRefreshIOMapping(): void {
  if (typeof renderIOMappingTable === 'function') {
    renderIOMappingTable((document.getElementById('iomap-filter') as HTMLSelectElement | null)?.value || 'All');
  }
}

function wsFileName(path: string): string {
  return String(path || '').split(/[\\/]/).pop() || '';
}

function wsIssueItems(issues: GrafcetStudioWorkbookSync.WorkbookIssue[]): string {
  return issues.map(issue => '<li>' + esc(issue.text || issue.message) + '</li>').join('');
}

/** The file could not be read at all (missing sheet or column, unsupported format, struct loop). */
function wsBlockedHtml(issues: GrafcetStudioWorkbookSync.WorkbookIssue[]): string {
  const blocking = issues.filter(issue => issue.blocking !== false);
  const warnings = issues.filter(issue => issue.blocking === false);
  return '<div class="ws-issues">'
    + '<div class="ws-issues-title">⛔ The workbook cannot be read: fix these in Excel, save, then sync again. Nothing was changed.</div>'
    + '<ul>' + (wsIssueItems(blocking) || '<li>Unknown error.</li>') + '</ul></div>'
    + (warnings.length ? wsWarningsHtml(warnings, false) : '');
}

function wsMissingStepMembers(): string[] {
  return (wsState && wsState.workbook && wsState.workbook.missingFlowStepMembers) || [];
}

/**
 * Struct Flow keeps the step state of Word / Numeric diagrams (docs/DESIGN_FLOW_STRUCT.md). When the workbook's
 * struct Flow lacks those members, offer to write them into the file; Sync then reads it again.
 */
function wsStepMembersHtml(): string {
  const missing = wsMissingStepMembers();
  if (!missing.length) return '';
  return '<div class="ws-flow-members">'
    + '<div>⚠ Struct <b>Flow</b> in the workbook has no <b>' + missing.map(esc).join(', ') + '</b>. '
    + 'Diagrams in Word or Numeric step mode keep their step state there (Word: ActiveWord / CompleteWord, DWord; Numeric: StepNo, DInt).</div>'
    + wsAddButtonHtml('wsAddFlowStepMembers()')
    + '<span class="ws-flow-members-note">Writes ' + missing.length + ' row(s) at the end of StructData (backup first). Close the file in Excel before.</span>'
    + '</div>';
}

function wsAddButtonHtml(onclick: string): string {
  const busy = !!(wsState && wsState.adding);
  return '<button class="btn a" onclick="' + onclick + '"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Adding…' : 'Add to Excel') + '</button>';
}

/** Posts one "Add to Excel" write; the host answers with flowStepMembers / flowsAdded / structSheetsAdded / constantsAdded (or error). */
function wsPostAdd(action: string, extra?: Record<string, unknown>): void {
  const host = wsHost();
  if (!host || !wsState || !wsState.path || wsState.adding) return;
  wsState.adding = 'wbm-' + Date.now();
  host.postMessage({ type: 'VARIABLE_WORKBOOK_FILE', payload: Object.assign({ action, requestId: wsState.adding, path: wsState.path, hash: wsState.hash }, extra || {}) });
  wsRenderDiff();
}

function wsAddFlowStepMembers(): void {
  wsPostAdd('addFlowStepMembers');
}

/** Host answer to wsAddFlowStepMembers: read the file again so the new members show up as struct changes. */
function wsOnFlowStepMembersAdded(message: { requestId: string; path: string; backupPath: string }): void {
  if (!wsState || message.requestId !== wsState.adding) return;
  toast('✓ Struct Flow members added to ' + wsFileName(message.path) + (message.backupPath ? ' (backup: ' + wsFileName(message.backupPath) + ')' : '') + '.');
  showWorkbookSync(message.path);
}

/**
 * Flows rows for the Macro diagrams the Flows sheet does not name yet (every Macro diagram is a flow, so each needs
 * a row: its FlowCode is the struct Flow variable that Word / Numeric step modes use). Same rows as Flow Relations
 * "Add flows from Macro diagrams" would add.
 */
function wsFlowsToAdd(): GrafcetStudioFlowRelations.SheetRow[] {
  const workbook = wsState && wsState.workbook;
  if (!workbook || typeof GrafcetStudioFlowRelations === 'undefined') return [];
  const api = GrafcetStudioFlowRelations.api;
  const sheets = api.emptySheets();
  sheets.flows = (workbook.flowLinks || []).map((link, i) => ({ row: i + 2, orig: i + 2, cells: [link.code, '', '', '', link.diagram, ''] }));
  const diagrams = ((project && project.diagrams) || []) as Array<GrafcetStudioFlowRelations.DiagramRef & { description?: string }>;
  const picks = api.diagramsToAdd(sheets, diagrams).map(d => ({ name: d.name, description: (d as { description?: string }).description || '' }));
  return api.addFlows(sheets, picks).flows.filter(r => r.orig === 0);
}

function wsFlowsHtml(): string {
  const rows = wsFlowsToAdd();
  if (!rows.length) return '';
  const names = rows.map(r => r.cells[4] || r.cells[0]);
  return '<div class="ws-flow-members">'
    + '<div>⚠ ' + rows.length + ' Macro diagram(s) have no row on the <b>Flows</b> sheet: <b>' + names.slice(0, 12).map(esc).join(', ') + '</b>'
    + (names.length > 12 ? ' and ' + (names.length - 12) + ' more' : '') + '. '
    + 'Every Macro diagram is a flow: its FlowCode is its variable of struct Flow (Word / Numeric step modes need it).</div>'
    + wsAddButtonHtml('wsAddFlows()')
    + '<span class="ws-flow-members-note">Adds ' + rows.length + ' row(s) to Flows and their variables to the Flow sheet (backup first). Close the file in Excel before.</span>'
    + '</div>';
}

function wsAddFlows(): void {
  const rows = wsFlowsToAdd();
  if (rows.length) wsPostAdd('addFlows', { flows: rows });
}

/** Host answer to wsAddFlows: read the file again so the new flows and variables show up as changes. */
function wsOnFlowsAdded(message: { requestId: string; path: string; backupPath: string }): void {
  if (!wsState || message.requestId !== wsState.adding) return;
  toast('✓ Flows added to ' + wsFileName(message.path) + (message.backupPath ? ' (backup: ' + wsFileName(message.backupPath) + ')' : '') + '.');
  showWorkbookSync(message.path);
}

/** What a struct lacks in the file: its own sheet, or some signal columns on the sheet it has. */
interface WsStructSheetGap { struct: string; sheet: string; missingColumns: string[]; }

/**
 * Structs to offer in "Struct sheets": every struct that can be a variable type and has no sheet yet (a new device
 * struct declared in StructData), then every struct sheet that lacks columns for some of its signals (signals added
 * to StructData after the sheet was made). Each is ticked unless the user unticked it.
 */
function wsStructSheetGaps(): WsStructSheetGap[] {
  const workbook = wsState && wsState.workbook;
  if (!workbook) return [];
  const missing = (workbook.structsWithoutSheet || []).map(name => ({ struct: name, sheet: '', missingColumns: [] as string[] }));
  const columns = (workbook.structSheets || []).filter(sheet => sheet.missingColumns && sheet.missingColumns.length);
  return missing.concat(columns);
}

function wsStructSheetPicked(name: string): boolean {
  return !(wsState && wsState.structSheetsSkipped && wsState.structSheetsSkipped.indexOf(name) >= 0);
}

function wsStructSheetsHtml(): string {
  const gaps = wsStructSheetGaps();
  if (!gaps.length) return '';
  const items = gaps.map(function(gap) {
    const what = gap.sheet
      ? 'sheet <b>' + esc(gap.sheet) + '</b> lacks ' + gap.missingColumns.length + ' column(s): <b>' + gap.missingColumns.slice(0, 8).map(esc).join(', ') + '</b>'
        + (gap.missingColumns.length > 8 ? ' and ' + (gap.missingColumns.length - 8) + ' more' : '')
      : 'has no sheet';
    return '<label class="ws-struct-sheet"><input type="checkbox" data-struct="' + esc(gap.struct) + '"'
      + (wsStructSheetPicked(gap.struct) ? ' checked' : '') + ' onchange="wsToggleStructSheet(this)"> Struct <b>' + esc(gap.struct) + '</b> ' + what + '</label>';
  }).join('');
  const picked = gaps.filter(gap => wsStructSheetPicked(gap.struct)).length;
  const busy = !!(wsState && wsState.adding);
  return '<div class="ws-flow-members">'
    + '<div>⚠ Struct sheets: struct variables are declared on the sheet named after their struct, one column per signal. '
    + 'Add to Excel writes the sheets and columns ticked below, so you only fill in the variables.</div>'
    + items
    + '<button class="btn a" onclick="wsAddStructSheets()"' + (busy || !picked ? ' disabled' : '') + '>' + (busy ? 'Adding…' : 'Add to Excel') + '</button>'
    + '<span class="ws-flow-members-note">New sheets go before IOMapping; missing columns go after the last column (backup first). Close the file in Excel before.</span>'
    + '</div>';
}

function wsToggleStructSheet(box: HTMLInputElement): void {
  if (!wsState) return;
  const name = box.dataset.struct || '';
  const skipped = (wsState.structSheetsSkipped || []).filter(item => item !== name);
  if (!box.checked) skipped.push(name);
  wsState.structSheetsSkipped = skipped;
  wsRenderDiff();
}

function wsAddStructSheets(): void {
  const structs = wsStructSheetGaps().map(gap => gap.struct).filter(wsStructSheetPicked);
  if (structs.length) wsPostAdd('addStructSheets', { structs });
}

/** Host answer to wsAddStructSheets: read the file again (the new sheets have no variables, so nothing else changes). */
function wsOnStructSheetsAdded(message: { requestId: string; path: string; backupPath: string }): void {
  if (!wsState || message.requestId !== wsState.adding) return;
  toast('✓ Struct sheets added to ' + wsFileName(message.path) + (message.backupPath ? ' (backup: ' + wsFileName(message.backupPath) + ')' : '')
    + '. Open the file in Excel to fill in the variables.');
  showWorkbookSync(message.path);
}

/** The Constants sheet: offered when the file has none, and for the names the flows use that nothing declares. */
function wsConstantsHtml(): string {
  const names = (wsState && wsState.constantNames) || [];
  const noSheet = !!(wsState && wsState.workbook && wsState.workbook.noConstantsSheet);
  if (!names.length && !noSheet) return '';
  const picked = wsConstantsPicked().length;
  const busy = !!(wsState && wsState.adding);
  const items = names.map(n => '<label class="ws-struct-sheet"><input type="checkbox" data-constant="' + esc(n.name) + '"'
    + (wsConstantsSkipped.has(n.name.toLowerCase()) ? '' : ' checked') + ' onchange="wsToggleConstant(this)"> <b>' + esc(n.name) + '</b> '
    + esc(n.where.slice(0, 3).join('; ')) + (n.where.length > 3 ? ' and ' + (n.where.length - 3) + ' more' : '') + '</label>').join('');
  return '<div class="ws-flow-members" id="ws-constants">'
    + '<div>⚠ Constants: ' + (noSheet ? 'the workbook has no <b>Constants</b> sheet (names used in the flows instead of numbers). ' : '')
    + (names.length ? names.length + ' name(s) in the flows are neither a variable nor a constant. Untick the mistyped ones.' : '') + '</div>'
    + items
    + '<button class="btn a" onclick="wsAddConstants()"' + (busy || (!picked && !noSheet) ? ' disabled' : '') + '>' + (busy ? 'Adding…' : 'Add to Excel') + '</button>'
    + '<span class="ws-flow-members-note">' + (noSheet ? 'Makes the sheet' + (picked ? ' with ' + picked + ' name(s)' : '') : 'Adds ' + picked + ' name(s) after the last row')
    + ', Value left empty for you (backup first). Close the file in Excel before. Constants must still be declared in the PLC program.</span>'
    + '</div>';
}

function wsConstantsPicked(): string[] {
  return ((wsState && wsState.constantNames) || []).map(n => n.name).filter(name => !wsConstantsSkipped.has(name.toLowerCase()));
}

function wsToggleConstant(box: HTMLInputElement): void {
  const key = (box.dataset.constant || '').toLowerCase();
  if (box.checked) wsConstantsSkipped.delete(key); else wsConstantsSkipped.add(key);
  wsRenderDiff();
}

function wsAddConstants(): void {
  wsPostAdd('addConstants', { constants: wsConstantsPicked() });
}

/** Host answer to wsAddConstants: read the file again so the new names show up as changes. */
function wsOnConstantsAdded(message: { requestId: string; path: string; backupPath: string }): void {
  if (!wsState || message.requestId !== wsState.adding) return;
  toast('✓ Constants added to ' + wsFileName(message.path) + (message.backupPath ? ' (backup: ' + wsFileName(message.backupPath) + ')' : '')
    + '. Open the file in Excel to fill in the values.');
  showWorkbookSync(message.path);
}

/** Broken rules the sync works around; listed so they can be fixed in Excel, but they do not stop Apply. */
function wsWarningsHtml(warnings: GrafcetStudioWorkbookSync.WorkbookIssue[], open: boolean): string {
  return '<details class="ws-warnings"' + (open ? ' open' : '') + '>'
    + '<summary>⚠ ' + warnings.length + ' warning(s) in the workbook. They do not stop the sync; each says how that row was read.</summary>'
    + '<ul>' + wsIssueItems(warnings) + '</ul></details>';
}

function wsRenderModal(bodyHtml: string, stat: string, canApply: boolean): void {
  const existing = document.getElementById('modal-workbook-sync');
  if (existing) existing.remove();
  const state = wsState;
  const meta = state && state.workbook ? state.workbook.meta : null;
  const el = document.createElement('div');
  el.id = 'modal-workbook-sync';
  el.className = 'modal-bg show';
  el.innerHTML = `
    <div class="modal dlg-modal ws-modal">
      <div class="dlg-head">
        <span class="dlg-head-icon">📗</span>
        <span class="dlg-head-title">Sync from Excel</span>
        <span class="ws-file" title="${esc(state ? state.path : '')}">${esc(wsFileName(state ? state.path : ''))}</span>
        <span class="dlg-spacer"></span>
        <button class="btn" onclick="closeModal('modal-workbook-sync')">✕</button>
      </div>
      ${meta ? `<div class="ws-meta">Platform <b>${esc(meta.platform)}</b>${meta.projectName ? ' · Project ' + esc(meta.projectName) : ''}${meta.updatedBy || meta.updatedAt ? ' · Updated ' + esc([meta.updatedBy, meta.updatedAt].filter(Boolean).join(', ')) : ''}</div>` : ''}
      <div class="ws-body">${bodyHtml}</div>
      <div class="dlg-foot">
        <span id="ws-stat" class="ws-stat">${esc(stat)}</span>
        <button class="btn" onclick="closeModal('modal-workbook-sync')">Close</button>
        ${canApply ? '<button class="btn a" id="ws-apply-btn" onclick="wsApply()">Apply</button>' : ''}
      </div>
    </div>`;
  document.body.appendChild(el);
  if (canApply) wsUpdateStat();
}

const WS_KIND_LABEL: Record<GrafcetStudioWorkbookSync.ChangeKind, string> = { add: '+ Add', change: '~ Change', remove: '− Remove' };

function wsRowHtml(row: WsDiffRow): string {
  const shown = row.details.slice(0, 8).map(d => '<div>' + esc(d) + '</div>').join('')
    + (row.details.length > 8 ? '<div class="ws-more">+' + (row.details.length - 8) + ' more</div>' : '');
  const usages = row.usages.length
    ? '<div class="ws-usage" title="' + esc(row.usages.join('\n')) + '">⚠ Used in ' + row.usages.slice(0, 3).map(esc).join('; ')
      + (row.usages.length > 3 ? ' and ' + (row.usages.length - 3) + ' more' : '') + '</div>'
    : '';
  return '<tr class="ws-row ws-' + row.kind + '">'
    + '<td class="ws-check"><input type="checkbox" class="ws-pick" data-id="' + esc(row.id) + '" data-section="' + row.section + '" checked onchange="wsUpdateStat()"></td>'
    + '<td class="ws-kind">' + WS_KIND_LABEL[row.kind] + '</td>'
    + '<td class="ws-name">' + esc(row.name) + '</td>'
    + '<td class="ws-details">' + shown + usages + '</td></tr>';
}

function wsRenderDiff(): void {
  const state = wsState;
  if (!state) return;
  const warnings = wsStepMembersHtml() + wsFlowsHtml() + wsStructSheetsHtml() + wsConstantsHtml() + (state.warnings.length ? wsWarningsHtml(state.warnings, state.warnings.length <= 10) : '');
  if (!state.rows.length) {
    wsRenderModal(warnings + '<div class="ws-empty">✓ The project already matches this workbook.</div>', '', false);
    return;
  }
  const sections = WS_SECTIONS.map(function(section) {
    const rows = state.rows.filter(row => row.section === section[0]);
    if (!rows.length) return '';
    const count = (kind: GrafcetStudioWorkbookSync.ChangeKind) => rows.filter(row => row.kind === kind).length;
    return '<div class="ws-section">'
      + '<div class="dlg-section-bar"><label class="dlg-section-title"><input type="checkbox" checked onchange="wsToggleSection(\'' + section[0] + '\', this.checked)"> '
      + section[1] + '</label><span class="ws-counts">+' + count('add') + ' · ~' + count('change') + ' · −' + count('remove') + '</span></div>'
      + '<table class="ws-table"><tbody>' + rows.map(wsRowHtml).join('') + '</tbody></table></div>';
  }).join('');
  const note = '<div class="ws-note">The workbook is the source of truth: items it does not list are removed. Untick a row to keep the project as it is for that item.</div>';
  wsRenderModal(warnings + note + sections, '', true);
}

function wsToggleSection(section: string, checked: boolean): void {
  document.querySelectorAll<HTMLInputElement>('#modal-workbook-sync .ws-pick[data-section="' + section + '"]').forEach(function(box) { box.checked = checked; });
  wsUpdateStat();
}

function wsSelectedIds(): string[] {
  return Array.from(document.querySelectorAll<HTMLInputElement>('#modal-workbook-sync .ws-pick'))
    .filter(box => box.checked)
    .map(box => box.dataset.id || '');
}

function wsUpdateStat(): void {
  const state = wsState;
  const stat = document.getElementById('ws-stat');
  const button = document.getElementById('ws-apply-btn') as HTMLButtonElement | null;
  if (!state || !stat) return;
  const selected = new Set(wsSelectedIds());
  const picked = state.rows.filter(row => selected.has(row.id));
  const inUse = picked.filter(row => row.usages.length).length;
  stat.textContent = picked.length + ' of ' + state.rows.length + ' change(s) selected' + (inUse ? ' · ⚠ ' + inUse + ' still in use' : '');
  if (button) {
    button.disabled = !picked.length;
    button.textContent = 'Apply ' + picked.length;
  }
}

async function wsApply(): Promise<void> {
  const state = wsState;
  if (!state || !state.workbook) return;
  const ids = wsSelectedIds();
  if (!ids.length) return;
  const picked = state.rows.filter(row => ids.indexOf(row.id) >= 0);
  const inUse = picked.filter(row => row.usages.length);
  if (inUse.length) {
    const names = inUse.slice(0, 6).map(row => row.name).join(', ') + (inUse.length > 6 ? ', …' : '');
    const ok = await confirmDialog('Sync from Excel',
      inUse.length + ' selected change(s) take away something diagrams or IO Mapping still use (' + names + '). '
      + 'Those references will point to nothing until you fix them. Apply anyway?', 'Apply', true);
    if (!ok) return;
  }

  const workbook = state.workbook;
  const path = state.path;
  const hash = state.hash;
  const platform = workbook.meta.platform;
  const linkedHere = wbLinkedTo(path);
  let applied = false;
  runUndoableProjectChange('Excel sync applied', function() {
    const result = GrafcetStudioWorkbookSync.apply(wsSyncContext(), workbook, ids);
    if (!result.ok) {
      const stat = document.getElementById('ws-stat');
      if (stat) stat.textContent = '⚠ ' + result.errors[0];
      notifyError('Nothing was applied: ' + result.errors.join(' '));
      return false;
    }
    if (typeof syncVariableSignalAddressesFromDeviceTypes === 'function') syncVariableSignalAddressesFromDeviceTypes();
    // Every row still without a variable, not only the new ones: the variable it needs may have just come in.
    ioMatchUnmatched();
    // Part of the same change, so Undo also puts the link back to the previous sync.
    if (linkedHere) wbRecordSync(path, hash, platform);
    saveProject();
    if (typeof renderTree === 'function') renderTree();
    if (typeof renderGlobalVarTable === 'function') renderGlobalVarTable();
    if (typeof updateVarDatalist === 'function') updateVarDatalist();
    wsRefreshIOMapping();
    closeModal('modal-workbook-sync');
    wsState = null;
    applied = true;
    return true;
  });
  if (!applied) return;
  if (typeof cgShowUndeclaredNames === 'function') cgShowUndeclaredNames();
  if (linkedHere) {
    wbPost('backup', path);
    wbRefreshUi();
  } else {
    void wbOfferLink(path, hash, platform);
  }
}

// ── Export: project → new workbook ───────────────────────────────────────────

interface WsExportMessage {
  requestId: string; path: string; ok: boolean; cancelled: boolean; error: string;
  /** SHA-256 of the written file. */
  hash: string;
  /** Copy of the file that was overwritten; empty when there was none. */
  backupPath: string;
  issues: GrafcetStudioWorkbookSync.WorkbookIssue[];
}

/** The export in flight: what was written, to record on the link once the host confirms. */
let wsExportPending: { requestId: string; platform: string; projectHash: string } | null = null;

/**
 * Writes the project's structs, global variables and physical IO to a workbook: over the linked one
 * (after a confirmation, the old file is backed up), or to a new .xlsx the user picks.
 */
async function showWorkbookExport(): Promise<void> {
  const host = wsHost();
  if (!host) {
    notifyError('Export to Excel needs the desktop app: the workbook is written by the host.');
    return;
  }
  const link = wbLink();
  let platform = '';
  if (link) {
    const ok = await confirmDialog('Write to linked workbook',
      'Write the project\'s structs, variables and physical IO over ' + wsFileName(link.path) + '?\n\n'
      + 'Edits in that file that were not synced are lost from it; the current file is copied to its backup folder first. '
      + 'Close the file in Excel before writing.', 'Write', true);
    if (!ok) return;
    platform = link.platform || 'Keyence';
  } else {
    platform = await choiceDialog<string>({
      title: 'Export to Excel',
      message: 'PLC platform of this workbook (one workbook holds the addresses of one platform):',
      choices: [
        { label: 'Keyence', value: 'Keyence', style: 'primary' },
        { label: 'Siemens', value: 'Siemens' },
        { label: 'TwinCAT', value: 'TwinCAT' }
      ],
      cancelValue: ''
    });
    if (!platform) return;
  }
  if (typeof saveAutoDiagram === 'function') saveAutoDiagram();
  const ctx = wsSyncContext();
  const workbook = GrafcetStudioWorkbookSync.buildWorkbook(ctx, platform);
  wsExportPending = { requestId: 'wbx-' + Date.now(), platform, projectHash: GrafcetStudioWorkbookSync.fingerprint(ctx) };
  host.postMessage({ type: 'EXPORT_VARIABLE_WORKBOOK', payload: { requestId: wsExportPending.requestId, workbook, path: link ? link.path : '' } });
}

function receiveVariableWorkbookExport(message: WsExportMessage): void {
  const pending = wsExportPending;
  if (!message || !pending || message.requestId !== pending.requestId) return;
  wsExportPending = null;
  if (message.cancelled) return;
  if (!message.ok) {
    notifyError('Export to Excel failed: ' + (message.error || 'unknown error') + (/being used|locked/i.test(message.error || '') ? ' Close the file in Excel and try again.' : ''));
    return;
  }
  const name = wsFileName(message.path);
  const issues = message.issues || [];
  if (wbLinkedTo(message.path)) {
    wbRecordSync(message.path, message.hash, pending.platform, pending.projectHash);
    saveProject();
    wbRefreshUi();
  } else {
    void wbOfferLink(message.path, message.hash, pending.platform, pending.projectHash);
  }
  if (!issues.length) {
    toast('✓ Exported to ' + name + (message.backupPath ? ' (previous file backed up)' : '') + '. Edit it in Excel and save, then sync.');
    return;
  }
  // The file is written either way; Sync shows the same list as warnings (or refuses the file on a blocking one).
  const existing = document.getElementById('modal-workbook-export');
  if (existing) existing.remove();
  const el = document.createElement('div');
  el.id = 'modal-workbook-export';
  el.className = 'modal-bg show';
  el.innerHTML = `
    <div class="modal dlg-modal ws-modal">
      <div class="dlg-head">
        <span class="dlg-head-icon">📗</span>
        <span class="dlg-head-title">Exported to Excel</span>
        <span class="ws-file" title="${esc(message.path)}">${esc(name)}</span>
        <span class="dlg-spacer"></span>
        <button class="btn" onclick="closeModal('modal-workbook-export')">✕</button>
      </div>
      <div class="ws-body">
        <div class="ws-note">The workbook was written. The project has ${issues.length} thing(s) the workbook rules do not allow;
          they are in the file as they are in the project. Sync from Excel still works and lists them as warnings;
          fix them in Excel (or in the project and export again) when you can.</div>
        <div class="ws-issues"><ul>${issues.map(issue => '<li>' + esc(issue.text || issue.message) + '</li>').join('')}</ul></div>
      </div>
      <div class="dlg-foot">
        <span class="ws-stat"></span>
        <button class="btn a" onclick="closeModal('modal-workbook-export')">OK</button>
      </div>
    </div>`;
  document.body.appendChild(el);
}
