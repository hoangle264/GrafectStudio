"use strict";

// Tools › Flow Relations: a design view of how the flows wait for one another (docs/DESIGN_FLOW_RELATIONS.md).
// The host reads the Flows / Relations / Cases sheets of the workbook each time; nothing is stored in the project.
// One flow at a time, in three fixed columns: what it waits for | the flow | who waits on it.
// Relations can be made here too: edits stay a draft (checked by the host on every change) until Save to Excel
// writes them into the workbook (backed up first; the file must not be open in Excel).

type FrMessage = GrafcetStudioFlowRelations.Message;
type FrModel = GrafcetStudioFlowRelations.Model;
type FrIssue = GrafcetStudioFlowRelations.Issue;
type FrView = GrafcetStudioFlowRelations.FlowView;
type FrMerged = GrafcetStudioFlowRelations.MergedCondition;
type FrCaseGroup = GrafcetStudioFlowRelations.CaseGroup;
type FrSheets = GrafcetStudioFlowRelations.Sheets;
type FrVar = GrafcetStudioFlowRelations.Var;

/** A form open over the view: add flows, a condition (side in) or a flow waiting on this one (side out), a case, a flow's details. */
type FrForm =
  | { kind: 'flows' }
  | { kind: 'relation'; flow: string; side: 'in' | 'out'; var: FrVar }
  | { kind: 'case' }
  | { kind: 'flow'; flow: string }
  | { kind: 'group'; group: string }
  | { kind: 'groups' };

interface FrState {
  requestId: string;
  path: string;
  message: FrMessage | null;
  /** Flow code on screen, or '' for the list of all findings. */
  selected: string;
  /** Group on screen (its page replaces the flow); null when a flow or the findings are shown. '' = flows without a group. */
  group: string | null;
  /** The whole-machine page is on screen (it replaces the flow, the group and the findings). */
  overview: boolean;
  /** The rows being edited (null when the sheets cannot be read). */
  sheets: FrSheets | null;
  /** Hash of the file the rows were read from: a save over a file changed since is refused. */
  hash: string;
  signals: GrafcetStudioFlowRelations.SignalChoice[];
  /** Edits not saved to the workbook yet. */
  dirty: boolean;
  saving: boolean;
  /** Why the last save was refused. */
  error: string;
  form: FrForm | null;
}

let frState: FrState | null = null;
let frResizeObserver: ResizeObserver | null = null;
const FR_MODAL_ID = 'modal-flow-relations';
const FR = GrafcetStudioFlowRelations.api;

/** How the view is laid out, kept between sessions: groups folded in the side list, panels hidden. Keys are lower case. */
interface FrViewPrefs { collapsed: string[]; hidden: string[]; }
const FR_PREFS_KEY = 'gf2-flow-relations-view';

function frPrefs(): FrViewPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(FR_PREFS_KEY) || '{}');
    return {
      collapsed: Array.isArray(raw.collapsed) ? raw.collapsed.map(String) : [],
      hidden: Array.isArray(raw.hidden) ? raw.hidden.map(String) : []
    };
  } catch (e) {
    return { collapsed: [], hidden: [] };
  }
}

function frSavePrefs(prefs: FrViewPrefs): void {
  try { localStorage.setItem(FR_PREFS_KEY, JSON.stringify(prefs)); } catch (e) { /* the view still works, it just forgets */ }
}

/** Adds the key to the list when it is not there, removes it when it is. */
function frTogglePref(list: keyof FrViewPrefs, key: string): void {
  const prefs = frPrefs();
  const k = String(key || '').toLowerCase();
  prefs[list] = prefs[list].indexOf(k) >= 0 ? prefs[list].filter(x => x !== k) : prefs[list].concat([k]);
  frSavePrefs(prefs);
}

/** Expand / collapse arrow: points right when folded, down when open. */
function frChevron(open: boolean): string {
  return `<svg class="fr-chev-icon${open ? ' open' : ''}" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5"/></svg>`;
}

function frAttr(value: unknown): string {
  return esc(value).replace(/"/g, '&quot;');
}

/** Reads the relations of the linked workbook (or one the user picks) and opens the view. */
function showFlowRelations(pick?: boolean): void {
  const host = wsHost();
  if (!host) {
    notifyError('Flow Relations needs the desktop app: the workbook is read by the host.');
    return;
  }
  const link = typeof wbLink === 'function' ? wbLink() : null;
  const path = !pick && frState && frState.path ? frState.path : (!pick && link ? link.path : '');
  const requestId = 'fr-' + Date.now();
  const old = frState;
  frState = {
    requestId, path, message: old ? old.message : null, selected: old ? old.selected : '', group: old ? old.group : null, overview: old ? old.overview : false,
    sheets: old ? old.sheets : null, hash: old ? old.hash : '', signals: old ? old.signals : [],
    dirty: false, saving: false, error: '', form: null
  };
  host.postMessage({ type: 'READ_FLOW_RELATIONS', payload: { requestId, path } });
}

/** The linked workbook was saved: refresh the view if it is open on that file (not for our own save, not over a draft). */
function frOnWorkbookChanged(path: string, hash?: string): void {
  if (!frState || !document.getElementById(FR_MODAL_ID) || frState.dirty || frState.saving) return;
  if (hash && frState.hash && hash.toLowerCase() === frState.hash.toLowerCase()) return;
  if (GrafcetStudioWorkbookSync.api.samePath(frState.path, path)) showFlowRelations();
}

function receiveFlowRelations(message: FrMessage): void {
  const state = frState;
  if (!message || !state || message.requestId !== state.requestId) return;
  if (message.cancelled) {
    if (!state.message) frState = null;
    return;
  }
  if (message.mode === 'save' && message.error) {
    state.saving = false;
    state.error = message.error;
    frRender();
    return;
  }
  state.path = message.path || state.path;
  state.message = message;
  if (message.mode !== 'check') {
    // A read, or a save read back: the file is now what is shown.
    state.sheets = message.sheets || null;
    state.hash = message.hash || '';
    state.signals = message.signals || [];
    state.dirty = false;
    state.error = '';
    if (message.mode === 'save') {
      state.saving = false;
      toast('✓ Flow relations saved to ' + wsFileName(state.path)
        + (message.backupPath ? '. The file as it was is kept in ' + wsFileName(message.backupPath.replace(/[\\/][^\\/]*$/, '')) + '.' : '.'), { kind: 'info' });
    }
  }
  const model = message.model;
  if (model && !(state.selected && FR.findFlow(model, state.selected))) {
    state.selected = model.flows.length ? model.flows[0].code : '';
  }
  if (model && state.group !== null && !FR.groupList(model).some(g => frSame(g.name, state.group || ''))) state.group = null;
  frRender();
}

function frSame(a: string, b: string): boolean {
  return String(a || '').toLowerCase() === String(b || '').toLowerCase();
}

async function frConfirmDiscard(): Promise<boolean> {
  return !frState || !frState.dirty
    || confirmDialog('Unsaved flow relations', 'The changes made here are not saved to the workbook yet. Discard them?', 'Discard', true);
}

async function frClose(force?: boolean): Promise<void> {
  if (!force && !(await frConfirmDiscard())) return;
  if (frResizeObserver) { frResizeObserver.disconnect(); frResizeObserver = null; }
  const el = document.getElementById(FR_MODAL_ID);
  if (el) el.remove();
  if (frState) { frState.dirty = false; frState.form = null; frState.error = ''; }
}

function frSelect(code: string): void {
  if (!frState) return;
  frState.selected = code;
  frState.group = null;
  frState.overview = false;
  frRender();
}

function frSelectGroup(name: string): void {
  if (!frState) return;
  frState.group = name;
  frState.overview = false;
  frRender();
}

// ---- Shell ---------------------------------------------------------------------------------------------

function frRender(): void {
  const state = frState;
  if (!state || !state.message) return;
  let el = document.getElementById(FR_MODAL_ID);
  const scroll = el ? (el.querySelector('.fr-main') as HTMLElement | null)?.scrollTop || 0 : 0;
  if (!el) {
    el = document.createElement('div');
    el.id = FR_MODAL_ID;
    el.className = 'modal-bg show modal-bg-stretch';
    el.addEventListener('click', frOnClick);
    el.addEventListener('change', frOnFormChange);
    el.addEventListener('mouseover', e => frOverviewHover(e, true));
    el.addEventListener('mouseout', e => frOverviewHover(e, false));
    el.addEventListener('keydown', function(event) { if (event.key === 'Enter' && (event.target as HTMLElement).closest('.fr-form') && (event.target as HTMLElement).tagName === 'INPUT') { event.preventDefault(); frSubmitForm(); } });
    document.body.appendChild(el);
  }
  const message = state.message;
  const linked = typeof wbLinkedTo === 'function' && wbLinkedTo(state.path);
  const editable = !!state.sheets;
  const saveBar = editable ? `
        ${state.dirty ? '<span class="fr-dirty" title="Edits made here, not in the workbook yet">● Unsaved</span>' : ''}
        ${state.dirty ? '<button class="btn" data-action="discard" title="Throw the edits away and read the workbook again">Discard</button>' : ''}
        <button class="btn${state.dirty ? ' a' : ''}" data-action="save" ${state.dirty && !state.saving ? '' : 'disabled'}
          title="Write the Flows / Relations / Cases sheets into the workbook (a backup is made first; close the file in Excel)">${state.saving ? 'Saving…' : '💾 Save to Excel'}</button>` : '';
  const body = message.ok && message.model ? frBodyHtml(message.model, message.issues || []) : frEmptyHtml(message);
  el.innerHTML = `
    <div class="modal dlg-modal fr-modal">
      <div class="dlg-head">
        <span class="dlg-head-icon">🔗</span>
        <span class="dlg-head-title">Flow Relations</span>
        <span class="fr-tag" title="Read from the workbook each time. Not stored in the project, not used to generate code.">design only</span>
        <span class="ws-file" title="${frAttr(state.path)}">${esc(wsFileName(state.path))}${linked ? '' : ' (not the linked workbook)'}</span>
        <span class="dlg-spacer"></span>
        ${saveBar}
        <button class="btn" data-action="reload" title="Read the workbook again">⟳ Reload</button>
        <button class="btn" data-action="excel" title="Open this workbook in Excel">Open in Excel</button>
        <button class="btn" data-action="pick" title="Read the relations of another workbook">Other file…</button>
        <button class="btn" data-action="close">✕</button>
      </div>
      ${state.error ? `<div class="fr-error"><span>⛔ Not saved. ${esc(state.error)}</span><button class="btn" data-action="error-ok">OK</button></div>` : ''}
      ${body}
      ${state.form && message ? frFormHtml(state, state.form) : ''}
    </div>`;
  const main = el.querySelector('.fr-main') as HTMLElement | null;
  if (main) main.scrollTop = scroll;
  frWatchChart();
  const first = el.querySelector<HTMLElement>('.fr-form [data-focus]');
  if (first) first.focus();
}

function frOnClick(event: Event): void {
  const target = event.target as HTMLElement;
  if (target.id === FR_MODAL_ID) return; // clicks on the backdrop do not close the view
  const actionEl = target.closest('[data-action]') as HTMLElement | null;
  if (actionEl) {
    const action = actionEl.dataset.action || '';
    if ((actionEl as HTMLButtonElement).disabled) return;
    if (action === 'close') void frClose();
    else if (action === 'reload' || action === 'discard') void frConfirmDiscard().then(ok => { if (ok) showFlowRelations(); });
    else if (action === 'pick') void frConfirmDiscard().then(ok => { if (ok) showFlowRelations(true); });
    else if (action === 'excel' && frState && !wbPost('open', frState.path)) notifyError('Opening Excel needs the desktop app.');
    else if (action === 'findings') frSelect('');
    else if (action === 'group') frSelectGroup(actionEl.dataset.group || '');
    else if (action === 'overview' && frState) { frState.overview = true; frState.group = null; frRender(); }
    else if (action === 'ov-toggle') { frTogglePref('hidden', 'ov-' + (actionEl.dataset.var || '')); frRender(); }
    else if (action === 'ov-group') { frTogglePref('hidden', 'ovg-' + (actionEl.dataset.group || '')); frRender(); }
    else if (action === 'toggle-group') { frTogglePref('collapsed', actionEl.dataset.group || ''); frRender(); }
    else if (action === 'toggle-panel') { frTogglePref('hidden', actionEl.dataset.panel || ''); frRender(); }
    else if (action === 'collapse-all' || action === 'expand-all') {
      const model = frModel();
      const prefs = frPrefs();
      prefs.collapsed = action === 'expand-all' || !model ? [] : FR.groupList(model).map(g => g.name.toLowerCase());
      frSavePrefs(prefs);
      frRender();
    }
    else if (action === 'diagram' && actionEl.dataset.id) {
      const id = actionEl.dataset.id;
      void frClose().then(() => { if (!document.getElementById(FR_MODAL_ID)) openTab(id); });
    }
    else frOnEditAction(action, actionEl);
    return;
  }
  if (target.closest('.fr-form')) return;
  const flowEl = target.closest('[data-flow]') as HTMLElement | null;
  if (flowEl && flowEl.dataset.flow) frSelect(flowEl.dataset.flow);
}

function frEmptyHtml(message: FrMessage): string {
  if (frState && frState.sheets) {
    return `<div class="fr-empty">
      <h3>No flows yet</h3>
      <p>A flow is one Macro diagram of the project. Pick the diagrams that run as flows, then say what each one waits for.</p>
      <p><button class="btn a" data-action="add-flows">＋ Add flows from Macro diagrams…</button></p>
      <p class="fr-muted">Nothing is written to the workbook until you press <b>Save to Excel</b>. The app then fills the
      Flows / Relations / Cases sheets and adds each flow as a variable of struct <code>Flow</code>.</p>
    </div>`;
  }
  if (!message.hasSheets) {
    return `<div class="fr-empty">
      <h3>This workbook has no flow relations yet</h3>
      <p>Flow relations live in three sheets of the variable workbook. <b>Export to Excel</b> adds them empty, with drop-downs;
      or add them by hand with these headers in row 1:</p>
      <table class="fr-headers">
        <tr><th>Flows</th><td>FlowCode</td><td>Name</td><td>Task</td><td>Comment</td><td>Diagram <i>(optional)</i></td><td>Group <i>(optional)</i></td></tr>
        <tr><th>Relations</th><td>Case</td><td>Source</td><td>Signal</td><td>OnOff</td><td>Targets</td><td>Var</td><td>Comment</td></tr>
        <tr><th>Cases</th><td>Case</td><td>When</td><td>Required</td></tr>
      </table>
      <p>Each flow is a variable of struct <code>Flow</code> (signals Start, Interlock, Skip, Busy, Done, M1…M5).
      A Relations row reads: <i>when</i> Source.Signal is ON/OFF, <i>then</i> each flow in Targets gets that Var condition
      (Start / Interlock / Skip). Source is a flow code, or <code>External</code> for a signal from outside the flows.</p>
    </div>`;
  }
  const blocking = (message.issues || []).filter(i => i.blocking);
  return `<div class="fr-empty">
    <h3>⛔ The relation sheets cannot be read</h3>
    <p>Fix these in Excel, save, then Reload.</p>
    <ul class="fr-issue-list">${blocking.map(i => '<li class="fr-issue fr-sev-error">' + esc(i.text) + '</li>').join('')}</ul>
  </div>`;
}

function frBodyHtml(model: FrModel, issues: FrIssue[]): string {
  const state = frState as FrState;
  return `<div class="fr-body">
    <aside class="fr-side">${frSideHtml(model, issues, state.selected)}</aside>
    <div class="fr-main">${state.overview ? frOverviewHtml(model, issues) : state.group !== null ? frGroupHtml(model, issues, state.group)
      : state.selected ? frFlowHtml(model, issues, state.selected) : frFindingsHtml(model, issues)}</div>
  </div>`;
}

function frBadges(counts: GrafcetStudioFlowRelations.Counts, withNotes?: boolean): string {
  return (counts.error ? `<span class="fr-badge fr-sev-error" title="errors">${counts.error}</span>` : '')
    + (counts.warning ? `<span class="fr-badge fr-sev-warning" title="warnings">${counts.warning}</span>` : '')
    + (withNotes && counts.note ? `<span class="fr-badge fr-sev-note" title="notes">${counts.note}</span>` : '');
}

function frSideHtml(model: FrModel, issues: FrIssue[], selected: string): string {
  const group = frState ? frState.group : null;
  const item = function(flow: GrafcetStudioFlowRelations.FlowDefinition, grouped: boolean) {
    const active = group === null && !(frState && frState.overview) && flow.code.toLowerCase() === selected.toLowerCase();
    return `<button class="fr-side-item${active ? ' active' : ''}${grouped ? ' in-group' : ''}" data-flow="${frAttr(flow.code)}" title="${frAttr(flow.task || flow.name)}">
      <span class="fr-code">${esc(flow.code)}</span><span class="fr-side-name">${esc(flow.name)}</span>
      ${frBadges(FR.counts(FR.issuesFor(issues, flow.code)))}</button>`;
  };
  const groups = FR.groupList(model);
  // With groups, each group is a heading (click: the group's page) with its flows under it.
  // A folded group still shows the flow on screen, so the list always says where you are.
  const collapsed = frPrefs().collapsed;
  const flows = groups.length
    ? groups.map(function(g) {
        const folded = collapsed.indexOf(g.name.toLowerCase()) >= 0;
        const shown = folded ? g.codes.filter(code => group === null && !(frState && frState.overview) && frSame(code, selected)) : g.codes;
        return `<button class="fr-side-group${group !== null && frSame(group, g.name) ? ' active' : ''}${folded ? ' folded' : ''}" data-action="group" data-group="${frAttr(g.name)}"
          title="See ${frAttr(g.name || 'the flows without a group')} and what crosses its border">
          <span class="fr-chev" data-action="toggle-group" data-group="${frAttr(g.name)}" title="${folded ? 'Expand' : 'Collapse'}">${frChevron(!folded)}</span>
          <span class="fr-side-group-name">${g.name ? esc(g.name) : '<i>No group</i>'}</span><span class="fr-side-rows">${g.codes.length}</span>
          ${frBadges(FR.counts(frGroupIssues(issues, g.codes)))}</button>`
          + shown.map(code => item(FR.findFlow(model, code) as GrafcetStudioFlowRelations.FlowDefinition, true)).join('');
      }).join('')
    : model.flows.map(flow => item(flow, false)).join('');
  const editable = !!(frState && frState.sheets);
  const cases = FR.caseUsage(model).map(function(c) {
    const normal = c.name.toLowerCase() === model.normalCase.toLowerCase();
    const remove = editable && c.declared && !c.rows && !normal
      ? `<button class="fr-x" data-action="del-case" data-case="${frAttr(c.name)}" title="Remove this case">✕</button>` : '';
    return `<div class="fr-side-case${c.rows ? '' : ' unused'}" title="${frAttr([c.when && 'When: ' + c.when, c.required && 'Required: ' + c.required].filter(Boolean).join('\n'))}">
      <span>${esc(c.name)}${normal ? ' <i>(normal)</i>' : ''}</span><span class="fr-side-rows">${c.rows}</span>${remove}</div>`;
  }).join('');
  const tools = groups.length
    ? `<span class="fr-side-tools"><button data-action="expand-all" title="Expand every group">Expand all</button><button data-action="collapse-all" title="Collapse every group">Collapse all</button></span>` : '';
  const overview = !!(frState && frState.overview);
  return `<button class="fr-side-item fr-side-overview${overview ? ' active' : ''}" data-action="overview" title="Every flow and who waits on whom, on one page">
      <span>◈ Whole machine</span></button>
    <div class="fr-side-title">FLOWS${tools}</div>${flows || '<div class="fr-muted fr-pad">No flows on the Flows sheet.</div>'}
    ${editable ? '<button class="fr-side-add" data-action="add-flows">＋ Add flows…</button>' : ''}
    ${editable && model.flows.length ? `<button class="fr-side-add" data-action="edit-groups" title="Put the flows into areas of the machine (feeding, pressing…), each with its own page">▦ ${groups.length ? 'Groups…' : 'Group flows by area…'}</button>` : ''}
    <button class="fr-side-item fr-side-findings${selected || group !== null || (frState && frState.overview) ? '' : ' active'}" data-action="findings">
      <span>All findings</span>${frBadges(FR.counts(issues), true)}</button>
    <div class="fr-side-title">CASES <span class="fr-side-hint">rows</span></div>${cases || '<div class="fr-muted fr-pad">No cases.</div>'}
    ${editable ? '<button class="fr-side-add" data-action="add-case">＋ Add case…</button>' : ''}`;
}

// ---- One flow ------------------------------------------------------------------------------------------

function frGroupIssues(issues: FrIssue[], codes: string[]): FrIssue[] {
  return issues.filter(i => (i.flows || []).some(f => codes.some(c => frSame(c, f))));
}

/** The group the screen is about (the group page, or the shown flow's group); null when the machine has no groups. */
function frContextGroup(model: FrModel): string | null {
  if (!frState || !FR.groupList(model).length) return null;
  if (frState.group !== null) return frState.group;
  return frState.selected ? FR.groupOf(model, frState.selected) : null;
}

/** A flow code to click; a flow of another group than the one on screen carries that group's name. */
function frFlowPill(model: FrModel, code: string): string {
  const flow = FR.findFlow(model, code);
  const context = frContextGroup(model);
  const group = flow ? FR.groupOf(model, code) : '';
  const other = context !== null && flow && !frSame(group, context);
  return `<button class="fr-pill${other ? ' fr-pill-other' : ''}" data-flow="${frAttr(code)}" title="${frAttr(flow ? flow.name + (flow.task ? ' — ' + flow.task : '') + (other ? '\nIn group ' + (group || '(none)') : '') : '')}">${esc(code)}${other ? `<span class="fr-pill-group">${esc(group || 'no group')}</span>` : ''}</button>`;
}

/** The worst error / warning the checks found on these Relations rows, to mark the line that causes it. */
function frRowsIssue(rows: number[]): FrIssue | null {
  const issues = frState && frState.message ? frState.message.issues || [] : [];
  const hits = issues.filter(i => i.sheet === 'Relations' && i.severity !== 'note' && rows.indexOf(i.row) >= 0);
  return hits.find(i => i.severity === 'error') || hits[0] || null;
}

function frRowsIssueMark(issue: FrIssue | null): string {
  return issue ? `<span class="fr-cond-mark" title="${frAttr(issue.message)}">${issue.severity === 'error' ? '⛔' : '⚠'}</span>` : '';
}

function frConditionHtml(model: FrModel, c: FrMerged, flow?: string): string {
  const what = c.external
    ? `<span class="fr-pill fr-ext" title="Signal from outside the flows">EXT</span><code>${esc(c.signal)}</code> is <b class="fr-onoff ${c.on ? 'on' : 'off'}">${c.on ? 'ON' : 'OFF'}</b>`
    : c.sources.map(source => frFlowPill(model, source)).join('') + ' ' + esc(c.predicate);
  const note = [c.signalComment].concat(c.comments).filter(Boolean).join(' · ');
  const rows = 'Relations row' + (c.rows.length > 1 ? 's ' : ' ') + c.rows.join(', ');
  const issue = frRowsIssue(c.rows);
  const remove = flow && frState && frState.sheets
    ? `<button class="fr-x" data-action="del-cond" data-rows="${c.rows.join(',')}" data-codes="${frAttr(flow)}" title="Remove this condition from ${frAttr(flow)}">✕</button>` : '';
  return `<div class="fr-cond${issue ? ' fr-cond-' + issue.severity : ''}" title="${frAttr(rows)}">
    <div class="fr-cond-main">${frRowsIssueMark(issue)}${what}${remove}</div>${note ? `<div class="fr-cond-note">${esc(note)}</div>` : ''}</div>`;
}

/** Conditions that must all hold; the same signal of several flows is one line. */
function frAndHtml(model: FrModel, conditions: GrafcetStudioFlowRelations.Condition[], flow: string): string {
  return FR.mergeConditions(conditions).map(c => frConditionHtml(model, c, flow)).join('<div class="fr-and">AND</div>');
}

function frGroupsHtml(model: FrModel, groups: FrCaseGroup[], flow: string): string {
  return groups.map(g => `<div class="fr-group">
      <div class="fr-case-tag${g.normal ? ' normal' : ''}">${esc(g.case)}</div>
      ${frAndHtml(model, g.conditions, flow)}
    </div>`).join('<div class="fr-or"><span>OR</span></div>');
}

/** Card title per Var: the variable's name first (as in the legend), then what it means. */
const FR_VAR_TITLE: Record<FrVar, { text: string; hint: string; none: string }> = {
  Start: { text: 'when', hint: 'any one case is enough', none: 'No Start condition: the flow starts as soon as it may run.' },
  Interlock: { text: 'may run only while', hint: 'always, in every case', none: 'No Interlock: nothing stops the flow once started.' },
  Skip: { text: 'skipped when', hint: 'reports Done at once', none: 'No Skip: the flow always runs.' }
};

function frInputsHtml(model: FrModel, view: FrView): string {
  const editable = !!(frState && frState.sheets);
  const add = (v: FrVar, label: string) => editable
    ? `<button class="fr-add fr-v-${v}" data-action="add-cond" data-var="${v}" title="Add a ${v} condition to ${frAttr(view.flow.code)}">＋ ${label}</button>` : '';
  return GrafcetStudioFlowRelations.VARS.map(function(v) {
    const t = FR_VAR_TITLE[v];
    const count = v === 'Start' ? view.start.length : v === 'Interlock' ? view.interlock.length : view.skip.length;
    if (!count) {
      return `<div class="fr-card fr-none fr-v-${v}"><span class="fr-none-var">${v.toUpperCase()}</span><span>${esc(t.none)}</span>${add(v, 'Add')}</div>`;
    }
    const body = v === 'Interlock'
      ? `<div class="fr-group">${frAndHtml(model, view.interlock, view.flow.code)}</div>`
      : frGroupsHtml(model, v === 'Start' ? view.start : view.skip, view.flow.code);
    const hint = v !== 'Start' || count > 1 ? ` <span class="fr-hint">${t.hint}</span>` : '';
    return `<div class="fr-card fr-v-${v}" data-wire-in="${v}">
      <div class="fr-card-title">${v.toUpperCase()} <span class="fr-card-sub">${t.text}</span>${hint}</div>
      ${body}${editable ? `<div class="fr-card-foot">${add(v, (v === 'Interlock' ? 'AND condition' : 'condition'))}</div>` : ''}</div>`;
  }).join('');
}

function frOutputsHtml(model: FrModel, view: FrView): string {
  const add = frState && frState.sheets
    ? `<div class="fr-adds"><button class="fr-add" data-action="add-follower" title="Make another flow wait on a signal of ${frAttr(view.flow.code)}">＋ A flow that waits on ${esc(view.flow.code)}</button></div>` : '';
  if (!view.followers.length) return `<div class="fr-card fr-none">No other flow waits on ${esc(view.flow.code)}.</div>` + add;
  const editable = !!(frState && frState.sheets);
  return FR.mergeFollowers(view.followers).map(f => `<div class="fr-card fr-follower">
      <div class="fr-card-title">${f.codes.map(code => frFlowPill(model, code)).join('')}
        ${f.codes.length === 1 ? `<span class="fr-follower-name">${esc(f.names[0])}</span>` : '<span class="fr-hint">each one, the same way</span>'}</div>
      ${f.links.map((l, i) => `<div class="fr-link fr-v-${l.var}${frRowsIssue(f.linkRows[i]) ? ' fr-cond-' + (frRowsIssue(f.linkRows[i]) as FrIssue).severity : ''}" data-wire-out="${frAttr(l.signal)}" data-var="${l.var}" title="Relations row ${f.linkRows[i].join(', ')}">
          ${frRowsIssueMark(frRowsIssue(f.linkRows[i]))}<span class="fr-link-var">${l.var}</span><span class="fr-link-needs">needs ${l.on ? '' : '<b class="fr-onoff off">NOT</b> '}<code>${esc(l.signal)}</code></span>
          ${l.normal ? '' : `<span class="fr-case-tag">${esc(l.case)}</span>`}
          ${editable ? `<button class="fr-x" data-action="del-cond" data-rows="${f.linkRows[i].join(',')}" data-codes="${frAttr(f.codes.join(','))}" title="${frAttr(f.codes.join(', '))} no longer ${f.codes.length > 1 ? 'wait' : 'waits'} on this">✕</button>` : ''}</div>`).join('')}
    </div>`).join('') + add;
}

/** Long flow codes get a smaller font so they fit the block (and still break, at worst, rather than overflow). */
function frCodeSize(code: string): string {
  const length = String(code || '').length;
  return length > 16 ? ' fr-code-xs' : length > 11 ? ' fr-code-sm' : length > 7 ? ' fr-code-md' : '';
}

function frBlockHtml(model: FrModel, view: FrView): string {
  const used = (v: string) => (v === 'Start' ? view.start.length : v === 'Interlock' ? view.interlock.length : view.skip.length) > 0;
  const inPins = GrafcetStudioFlowRelations.VARS.map(v =>
    `<div class="fr-pin fr-v-${v}${used(v) ? ' used' : ''}" data-pin-in="${v}">${v}</div>`).join('');
  const outs = view.outputs.length ? view.outputs : ['Busy', 'Done'];
  const outPins = outs.map(s => `<div class="fr-pin fr-pin-out${view.outputs.length ? ' used' : ''}" data-pin-out="${frAttr(s.toLowerCase())}">${esc(s)}</div>`).join('');
  return `<div class="fr-block">
      <div class="fr-pins">${inPins}</div>
      <div class="fr-block-core"><div class="fr-block-code${frCodeSize(view.flow.code)}" title="${frAttr(view.flow.code)}">${esc(view.flow.code)}</div><div class="fr-block-name">${esc(view.flow.name)}</div></div>
      <div class="fr-pins">${outPins}</div>
    </div>`;
}

function frIssueHtml(model: FrModel, issue: FrIssue, showFlows: boolean): string {
  const icon = issue.severity === 'error' ? '⛔' : issue.severity === 'warning' ? '⚠' : 'ℹ';
  const where = issue.row > 0 ? issue.sheet + ' row ' + issue.row : issue.sheet;
  const flows = showFlows && issue.flows.length ? ' ' + issue.flows.map(code => frFlowPill(model, code)).join('') : '';
  return `<li class="fr-issue fr-sev-${issue.severity}"><span class="fr-issue-icon">${icon}</span>
    <span class="fr-issue-where">${esc(where)}</span><span class="fr-issue-text">${esc(issue.message)}</span>${flows}</li>`;
}

function frFlowHtml(model: FrModel, issues: FrIssue[], code: string): string {
  const view = FR.flowView(model, code);
  if (!view) return '';
  const flow = view.flow;
  const diagrams = FR.matchDiagrams(model, (project && project.diagrams) || []);
  const diagram = diagrams[flow.code];
  const diagramHtml = diagram
    ? `<button class="btn" data-action="diagram" data-id="${frAttr(diagram.id)}" title="Close this view and open the diagram">Open diagram ${esc(diagram.name)} ↗</button>`
    : `<span class="fr-muted" title="Name the Macro diagram like the flow code, or write its name in the Diagram column of the Flows sheet.">No diagram named “${esc(flow.diagram || flow.code)}”</span>`;
  const total = FR.counts(issues);
  const own = FR.issuesFor(issues, flow.code);
  // Only what is wrong elsewhere goes in the banner: this flow's own findings sit right under its title.
  const ownCount = FR.counts(own);
  const otherErrors = total.error - ownCount.error;
  const banner = otherErrors > 0
    ? `<button class="fr-banner" data-action="findings">⛔ ${otherErrors} more error${otherErrors > 1 ? 's' : ''} in other flows: see all findings</button>`
    : '';
  return `${banner}
    <div class="fr-title">
      <span class="fr-title-code">${esc(flow.code)}</span><span class="fr-title-name">${esc(flow.name)}</span>
      ${FR.groupList(model).length ? `<button class="fr-group-chip" data-action="group" data-group="${frAttr(FR.groupOf(model, flow.code))}" title="See the whole group">▦ ${FR.groupOf(model, flow.code) ? esc(FR.groupOf(model, flow.code)) : '<i>no group</i>'}</button>` : ''}
      <span class="dlg-spacer"></span>${diagramHtml}
      ${frState && frState.sheets ? `<button class="btn" data-action="edit-flow" title="Name, task, comment, diagram">✎ Edit</button>
        <button class="btn" data-action="remove-flow" title="Remove ${frAttr(flow.code)} and every relation about it">Remove</button>` : ''}
    </div>
    ${flow.task ? `<div class="fr-task">${esc(flow.task)}</div>` : ''}
    ${own.length ? frOwnFindingsHtml(model, own) : ''}
    <div class="fr-legend">
      <span class="fr-key fr-v-Start">Start</span><span class="fr-key fr-v-Interlock">Interlock</span><span class="fr-key fr-v-Skip">Skip</span>
      <span class="fr-key fr-ext-key">External signal</span><span class="fr-legend-hint">Click a flow to follow it.</span>
    </div>
    <div class="fr-chart" id="fr-chart">
      <svg class="fr-wires" id="fr-wires"></svg>
      <div class="fr-col"><div class="fr-col-title">${esc(flow.code)} WAITS FOR</div>${frInputsHtml(model, view)}</div>
      <div class="fr-col fr-col-mid">${frBlockHtml(model, view)}</div>
      <div class="fr-col"><div class="fr-col-title">WAITING ON ${esc(flow.code)}</div>${frOutputsHtml(model, view)}</div>
    </div>
    <div class="fr-panels">
      ${frPanelHtml('words', 'IN WORDS', `<ul class="fr-words">${FR.describe(model, view).map(line => '<li>' + esc(line) + '</li>').join('')}</ul>`)}
      ${frPanelHtml('logic', 'LOGIC', `<pre class="fr-logic">${esc(FR.logic(view).join('\n') || '(no conditions)')}</pre>`)}
    </div>`;
}

/** A flow's own errors and warnings, at the top of its page (notes stay folded in the count). */
function frOwnFindingsHtml(model: FrModel, own: FrIssue[]): string {
  const list = own.filter(i => i.severity !== 'note');
  const notes = own.length - list.length;
  const worst = list.some(i => i.severity === 'error') ? 'error' : 'warning';
  if (!list.length) return `<button class="fr-own-notes fr-own-notes-only" data-action="findings">ℹ ${notes} note${notes > 1 ? 's' : ''} for this flow: see all findings</button>`;
  return `<section class="fr-own fr-own-${worst}">
      ${list.length ? `<ul class="fr-issue-list">${list.map(i => frIssueHtml(model, i, false)).join('')}</ul>` : ''}
      ${notes ? `<button class="fr-own-notes" data-action="findings">ℹ ${notes} note${notes > 1 ? 's' : ''}: see all findings</button>` : ''}
    </section>`;
}

/** A panel under the chart whose body can be hidden by clicking its title (remembered between sessions). */
function frPanelHtml(id: string, title: string, body: string, wide?: boolean, extra?: string): string {
  const hidden = frPrefs().hidden.indexOf(id) >= 0;
  return `<section class="fr-panel${wide ? ' fr-panel-wide' : ''}${hidden ? ' collapsed' : ''}">
      <button class="fr-panel-title fr-panel-toggle" data-action="toggle-panel" data-panel="${id}" title="${hidden ? 'Show' : 'Hide'} this panel">
        <span class="fr-chev">${frChevron(!hidden)}</span><span>${title}</span>${extra || ''}</button>
      ${hidden ? '' : `<div class="fr-panel-body">${body}</div>`}
    </section>`;
}

/** Findings of a flow or group; the counts stay in the title when the panel is hidden. */
function frFindingsPanelHtml(model: FrModel, list: FrIssue[], title: string): string {
  return frPanelHtml('findings', title,
    list.length ? `<ul class="fr-issue-list">${list.map(i => frIssueHtml(model, i, true)).join('')}</ul>` : '<div class="fr-muted">Nothing to report.</div>',
    true, frBadges(FR.counts(list), true));
}

function frFindingsHtml(model: FrModel, issues: FrIssue[]): string {
  const total = FR.counts(issues);
  const section = (severity: GrafcetStudioFlowRelations.Severity, title: string) => {
    const list = issues.filter(i => i.severity === severity);
    return list.length ? `<section class="fr-panel fr-panel-wide"><div class="fr-panel-title">${title} (${list.length})</div>
      <ul class="fr-issue-list">${list.map(i => frIssueHtml(model, i, true)).join('')}</ul></section>` : '';
  };
  const summary = total.error ? `⛔ ${total.error} error(s): the design has a mistake that would stop the machine or cannot be drawn.`
    : total.warning ? `⚠ No errors; ${total.warning} warning(s) worth a look.` : '✓ No errors or warnings.';
  return `<div class="fr-title"><span class="fr-title-text">All findings</span></div>
    <div class="fr-task">${esc(summary)} Click a flow to see it.</div>
    ${section('error', 'ERRORS')}${section('warning', 'WARNINGS')}${section('note', 'NOTES')}
    ${issues.length ? '' : '<div class="fr-muted fr-pad">Nothing to report.</div>'}`;
}

// ---- One group -----------------------------------------------------------------------------------------

/** "VC is done → Start of T1, T2", one Relations row as it crosses the group's border. */
function frGroupLinkHtml(model: FrModel, link: GrafcetStudioFlowRelations.MergedGroupLink): string {
  const when = link.external
    ? `<span class="fr-pill fr-ext" title="Signal from outside the flows">EXT</span><code>${esc(link.signal)}</code> is <b class="fr-onoff ${link.on ? 'on' : 'off'}">${link.on ? 'ON' : 'OFF'}</b>`
    : link.sources.map(s => frFlowPill(model, s)).join('') + ' ' + esc(link.predicate);
  return `<div class="fr-glink fr-v-${frAttr(link.var)}" title="Relations row${link.rows.length > 1 ? 's' : ''} ${link.rows.join(', ')}">
      <div class="fr-glink-when">${when}</div>
      <div class="fr-glink-then"><span class="fr-glink-arrow">→</span><span class="fr-link-var">${esc(link.var)}</span><span class="fr-muted">of</span>
        ${link.targets.map(t => frFlowPill(model, t)).join('')}${link.normal ? '' : `<span class="fr-case-tag">${esc(link.case)}</span>`}</div>
    </div>`;
}

function frGroupHtml(model: FrModel, issues: FrIssue[], name: string): string {
  const info = FR.groupList(model).find(g => frSame(g.name, name));
  if (!info) return '';
  const links = FR.groupLinks(model, info.name);
  const editable = !!(frState && frState.sheets);
  const title = info.name || 'Flows without a group';
  const flows = info.codes.map(function(code) {
    const flow = FR.findFlow(model, code) as GrafcetStudioFlowRelations.FlowDefinition;
    const view = FR.flowView(model, code);
    const first = view ? FR.describe(model, view)[0] : '';
    return `<button class="fr-gflow" data-flow="${frAttr(code)}" title="Open ${frAttr(code)}">
        <div class="fr-gflow-head"><span class="fr-code">${esc(code)}</span><span class="fr-side-name">${esc(flow.name)}</span>
          ${frBadges(FR.counts(FR.issuesFor(issues, code)))}</div>
        <div class="fr-gflow-text">${esc(first)}</div></button>`;
  }).join('');
  const column = (heading: string, list: GrafcetStudioFlowRelations.GroupLink[], none: string) =>
    `<div class="fr-col"><div class="fr-col-title">${heading}</div>${list.length ? FR.mergeGroupLinks(list).map(l => frGroupLinkHtml(model, l)).join('') : `<div class="fr-card fr-none">${none}</div>`}</div>`;
  const own = frGroupIssues(issues, info.codes);
  return `<div class="fr-title"><span class="fr-title-text">${info.name ? '▦ ' + esc(title) : esc(title)}</span>
      <span class="fr-title-name">${info.codes.length} flow${info.codes.length > 1 ? 's' : ''} · ${links.internal} relation${links.internal === 1 ? '' : 's'} inside</span>
      <span class="dlg-spacer"></span>
      ${editable ? `<button class="btn" data-action="add-flows" title="Add Macro diagrams as flows of this group">＋ Add flows…</button>` : ''}
      ${editable && info.name ? `<button class="btn" data-action="rename-group">✎ Rename</button>` : ''}
    </div>
    <div class="fr-task">A group is one area of the machine. This page shows what crosses its border; the checks always cover the whole machine.</div>
    <div class="fr-chart fr-group-chart">
      ${column('WAITS ON', links.incoming.concat(links.external), 'Waits on no other group and no external signal.')}
      <div class="fr-col fr-col-mid"><div class="fr-col-title">IN THIS GROUP</div>${flows}</div>
      ${column('OTHER GROUPS WAITING ON IT', links.outgoing, 'No other group waits on it.')}
    </div>
    ${frFindingsPanelHtml(model, own, 'FINDINGS FOR ' + esc(title.toUpperCase()))}`;
}

// ---- Whole machine -------------------------------------------------------------------------------------

/** Wires of the overview on screen, drawn once the boxes are laid out. */
let frOverviewEdges: GrafcetStudioFlowRelations.OverviewEdge[] = [];
let frOverviewLayers: string[][] = [];

function frOverviewHtml(model: FrModel, issues: FrIssue[]): string {
  if (!model.flows.length) return '<div class="fr-muted fr-pad">No flows yet.</div>';
  const hidden = frPrefs().hidden;
  const shown = (v: string) => hidden.indexOf('ov-' + v.toLowerCase()) < 0;
  const groups = FR.groupList(model);
  const groupShown = (name: string) => hidden.indexOf('ovg-' + name.toLowerCase()) < 0;
  // Hidden groups leave the page: their flows and wires are not drawn and the columns are worked out without them.
  const flows = model.flows.filter(f => groupShown(FR.groupOf(model, f.code)));
  const ov = FR.overview(Object.assign({}, model, { flows }));
  frOverviewEdges = ov.edges;
  frOverviewLayers = ov.layers;
  const cycles = issues.filter(i => i.check === 6 && i.sheet === 'Relations');
  const node = function(code: string): string {
    const flow = FR.findFlow(model, code) as GrafcetStudioFlowRelations.FlowDefinition;
    const inCycle = cycles.some(i => i.flows.some(f => frSame(f, code)));
    return `<button class="fr-ov-node${inCycle ? ' cycle' : ''}" data-flow="${frAttr(code)}" data-node="${frAttr(code)}" title="${frAttr((flow.task || flow.name) + '\nClick to open ' + code)}">
        <span class="fr-ov-code${frCodeSize(code)}">${esc(code)}</span>
        ${flow.name && flow.name !== code ? `<span class="fr-ov-name">${esc(flow.name)}</span>` : ''}
        <span class="fr-ov-badges">${frBadges(FR.counts(FR.issuesFor(issues, code)))}</span></button>`;
  };
  const toggles = GrafcetStudioFlowRelations.VARS.map(v =>
    `<button class="fr-key fr-ov-toggle fr-v-${v}${shown(v) ? '' : ' off'}" data-action="ov-toggle" data-var="${v}" title="${shown(v) ? 'Hide' : 'Show'} ${v} wires">${v}</button>`).join('');
  const groupToggles = groups.length
    ? `<div class="fr-legend fr-ov-groups"><span class="fr-muted">Groups</span>${groups.map(g => {
        const on = groupShown(g.name);
        return `<button class="fr-ov-gtoggle${on ? '' : ' off'}" data-action="ov-group" data-group="${frAttr(g.name)}" title="${on ? 'Hide' : 'Show'} the flows of ${frAttr(g.name || 'no group')} on this page">
          <span class="fr-ov-check">${on ? '✓' : ''}</span>${g.name ? esc(g.name) : '<i>No group</i>'}<span class="fr-side-rows">${g.codes.length}</span></button>`;
      }).join('')}${flows.length < model.flows.length ? `<span class="fr-muted">${model.flows.length - flows.length} flow(s) hidden</span>` : ''}</div>`
    : '';
  // One band per group (in the side list's order), the columns shared so wires between groups still run left to right.
  const bands = groups.length
    ? groups.filter(g => groupShown(g.name)).map(g => ({ name: g.name, layers: ov.layers.map(l => l.filter(c => frSame(FR.groupOf(model, c), g.name))) }))
    : [{ name: null as string | null, layers: ov.layers }];
  const columns = `grid-template-columns:repeat(${Math.max(1, ov.layers.length)}, minmax(110px, 190px))`;
  return `<div class="fr-title"><span class="fr-title-text">◈ Whole machine</span>
      <span class="fr-title-name">${flows.length} flow${flows.length === 1 ? '' : 's'} · ${ov.edges.length} link${ov.edges.length === 1 ? '' : 's'}</span></div>
    <div class="fr-task">Left to right in the order flows start: a flow sits right of the flows its Start waits for. One wire per pair of flows;
      point at a wire for its rows, at a flow to see only its wires, click a flow to open it.</div>
    <div class="fr-legend">${toggles}<span class="fr-key fr-ov-key-cycle">Wait cycle</span>
      <span class="fr-legend-hint">Click Start / Interlock / Skip to show or hide those wires.</span></div>
    ${groupToggles}
    <div class="fr-ov" id="fr-ov">
      <svg class="fr-wires fr-ov-wires" id="fr-ov-wires"></svg>
      ${flows.length ? `<div class="fr-ov-cols" style="${columns}">
        ${bands.map(b => `<div class="fr-ov-band${b.name === null ? ' plain' : ''}">
            ${b.name !== null ? `<button class="fr-ov-band-title" data-action="group" data-group="${frAttr(b.name)}" title="Open the group's page">▦ ${b.name ? esc(b.name) : '<i>No group</i>'}</button>` : ''}
            ${b.layers.map(codes => `<div class="fr-ov-col">${codes.map(node).join('')}</div>`).join('')}
          </div>`).join('')}
      </div>` : '<div class="fr-muted">Every group is hidden. Click a group above to show it.</div>'}
    </div>`;
}

/**
 * One wire per pair of flows, with an arrow at the end that waits (both ends when they wait on each other):
 * next column = straight right to left; further columns = an arc over the boxes; same column = a loop on the
 * right; only backwards = an arc under the boxes.
 */
interface FrBox { left: number; right: number; top: number; bottom: number; mid: number; center: number; }
/** One end of an overview wire on one side of a box: key is "<flow>|<side l/r/t/b>", other is where the far end lies along that side. */
interface FrPort { key: string; other: number; at: number; }
interface FrWire { a: FrBox; b: FrBox; span: number; from: FrPort; to: FrPort; build: (d: string) => string; }

function frDrawOverview(): void {
  const host = document.getElementById('fr-ov');
  const svg = document.getElementById('fr-ov-wires');
  const model = frModel();
  if (!host || !svg || !model) return;
  const box = host.getBoundingClientRect();
  svg.setAttribute('width', String(host.scrollWidth));
  svg.setAttribute('height', String(host.scrollHeight));
  const hidden = frPrefs().hidden;
  const issues = frState && frState.message ? frState.message.issues || [] : [];
  const cycles = issues.filter(i => i.check === 6 && i.sheet === 'Relations');
  const column = new Map<string, number>();
  frOverviewLayers.forEach((codes, i) => codes.forEach(code => column.set(code.toLowerCase(), i)));
  const rect = (code: string) => {
    const el = host.querySelector<HTMLElement>(`[data-node="${CSS.escape(code)}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left - box.left, right: r.right - box.left, top: r.top - box.top, bottom: r.bottom - box.top, mid: r.top - box.top + r.height / 2, center: r.left - box.left + r.width / 2 };
  };
  const visible = (e: GrafcetStudioFlowRelations.OverviewEdge | undefined) =>
    e ? e.vars.filter(v => hidden.indexOf('ov-' + v.toLowerCase()) < 0) : [];
  const done = new Set<string>();
  const paths: string[] = [];
  const wires: FrWire[] = [];
  frOverviewEdges.forEach(function(edge) {
    const pair = [edge.source.toLowerCase(), edge.target.toLowerCase()].sort().join('|');
    if (done.has(pair)) return;
    done.add(pair);
    const other = frOverviewEdges.find(e => frSame(e.source, edge.target) && frSame(e.target, edge.source));
    // Draw from the flow on the left (or the forward edge) so the arrow points the way the waiting goes.
    const main = !edge.back || !other ? edge : other;
    const back = main === edge ? other : edge;
    const mainVars = visible(main);
    const backVars = visible(back);
    if (!mainVars.length && !backVars.length) return;
    const a = rect(main.source);
    const b = rect(main.target);
    if (!a || !b) return;
    const vars = GrafcetStudioFlowRelations.VARS.filter(v => mainVars.indexOf(v) >= 0 || backVars.indexOf(v) >= 0);
    const cycle = cycles.some(i => i.flows.some(f => frSame(f, main.source)) && i.flows.some(f => frSame(f, main.target)));
    const span = (column.get(main.target.toLowerCase()) || 0) - (column.get(main.source.toLowerCase()) || 0);
    const sides = span === 1 ? ['r', 'l'] : span > 1 ? ['t', 't'] : span === 0 ? ['r', 'r'] : ['b', 'b'];
    const across = (r: FrBox, side: string) => side === 'l' || side === 'r' ? r.mid : r.center;
    const kind = cycle ? 'cycle' : vars[0];
    const lines = (main && mainVars.length ? [main.source + ' → ' + main.target].concat(main.lines) : [])
      .concat(back && backVars.length ? [back.source + ' → ' + back.target].concat(back.lines) : []);
    const markers = (mainVars.length ? ` marker-end="url(#fr-arrow-${kind})"` : '') + (backVars.length ? ` marker-start="url(#fr-arrow-${kind})"` : '');
    wires.push({
      a, b, span,
      from: { key: main.source.toLowerCase() + '|' + sides[0], other: across(b, sides[1]), at: 0 },
      to: { key: main.target.toLowerCase() + '|' + sides[1], other: across(a, sides[0]), at: 0 },
      build: d => `<g class="fr-ov-link" data-src="${frAttr(main.source)}" data-tgt="${frAttr(main.target)}"><title>${esc(lines.join('\n'))}</title>`
        + `<path class="fr-ov-hit" d="${d}"/><path class="fr-wire fr-ov-wire fr-v-${vars[0]}${cycle ? ' cycle' : ''}${vars.length > 1 ? ' multi' : ''}" d="${d}"${markers}/></g>`
    });
  });
  // Ends on the same side of a box spread along it, ordered by where the other end is, so arrows never pile up.
  const ports = new Map<string, { port: FrPort; box: FrBox }[]>();
  wires.forEach(w => [{ port: w.from, box: w.a }, { port: w.to, box: w.b }].forEach(p => {
    const list = ports.get(p.port.key) || [];
    list.push(p);
    ports.set(p.port.key, list);
  }));
  ports.forEach((list, key) => {
    const vertical = key.endsWith('|l') || key.endsWith('|r');
    list.sort((x, y) => x.port.other - y.port.other);
    list.forEach((p, i) => {
      const lo = vertical ? p.box.top : p.box.left;
      const size = (vertical ? p.box.bottom : p.box.right) - lo;
      p.port.at = lo + size * (i + 0.5) / list.length;
    });
  });
  wires.forEach(function(w) {
    const { a, b, span } = w;
    const p = w.from.at;
    const q = w.to.at;
    let d: string;
    if (span === 1) {
      const dx = Math.max(30, (b.left - a.right) / 2);
      d = `M${a.right},${p} C${a.right + dx},${p} ${b.left - dx},${q} ${b.left},${q}`;
    } else if (span > 1) {
      const high = Math.min(a.top, b.top) - 30 - Math.min(50, (q - p) * 0.06);
      d = `M${p},${a.top} C${p},${high} ${q},${high} ${q},${b.top}`;
    } else if (span === 0) {
      const out = Math.max(a.right, b.right) + 34;
      d = `M${a.right},${p} C${out},${p} ${out},${q} ${b.right},${q}`;
    } else {
      const low = Math.max(a.bottom, b.bottom) + 30 + Math.min(50, Math.abs(q - p) * 0.06);
      d = `M${p},${a.bottom} C${p},${low} ${q},${low} ${q},${b.bottom}`;
    }
    paths.push(w.build(d));
  });
  const arrow = (kind: string) => `<marker id="fr-arrow-${kind}" class="fr-ov-arrow fr-v-${kind}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="11" markerHeight="11"
      markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z"/></marker>`;
  svg.innerHTML = `<defs>${GrafcetStudioFlowRelations.VARS.map(arrow).join('')}${arrow('cycle')}</defs>` + paths.join('');
}

/** Pointing at a flow box dims every wire that does not touch it. */
function frOverviewHover(event: Event, on: boolean): void {
  const node = (event.target as HTMLElement).closest('[data-node]') as HTMLElement | null;
  const svg = document.getElementById('fr-ov-wires');
  if (!node || !svg) return;
  const code = node.dataset.node || '';
  svg.classList.toggle('focus', on);
  svg.querySelectorAll<SVGGElement>('.fr-ov-link').forEach(g => {
    g.classList.toggle('hot', on && (frSame(g.dataset.src || '', code) || frSame(g.dataset.tgt || '', code)));
  });
}

// ---- Wires ---------------------------------------------------------------------------------------------

function frWatchChart(): void {
  if (frResizeObserver) { frResizeObserver.disconnect(); frResizeObserver = null; }
  const overview = document.getElementById('fr-ov');
  if (overview) {
    if (typeof ResizeObserver === 'function') {
      frResizeObserver = new ResizeObserver(() => frDrawOverview());
      frResizeObserver.observe(overview);
    }
    requestAnimationFrame(frDrawOverview);
    return;
  }
  const chart = document.getElementById('fr-chart');
  if (!chart) return;
  if (typeof ResizeObserver === 'function') {
    frResizeObserver = new ResizeObserver(() => frDrawWires());
    frResizeObserver.observe(chart);
  }
  requestAnimationFrame(frDrawWires);
}

/** Curves from each condition card to its input pin, and from each output pin to the flows that wait on it. */
function frDrawWires(): void {
  const chart = document.getElementById('fr-chart');
  const svg = document.getElementById('fr-wires');
  if (!chart || !svg) return;
  const box = chart.getBoundingClientRect();
  svg.setAttribute('width', String(chart.scrollWidth));
  svg.setAttribute('height', String(chart.scrollHeight));
  const rel = (r: DOMRect) => ({ left: r.left - box.left, right: r.right - box.left, mid: r.top - box.top + Math.min(r.height / 2, 22) });
  const paths: string[] = [];
  const curve = (x1: number, y1: number, x2: number, y2: number, cls: string) => {
    const dx = Math.max(24, (x2 - x1) / 2);
    paths.push(`<path class="fr-wire ${cls}" d="M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}"/>`
      + `<circle class="fr-wire-end ${cls}" cx="${x2}" cy="${y2}" r="3"/>`);
  };
  chart.querySelectorAll<HTMLElement>('[data-wire-in]').forEach(function(card) {
    const pin = chart.querySelector<HTMLElement>(`[data-pin-in="${card.dataset.wireIn}"]`);
    if (!pin) return;
    const a = rel(card.getBoundingClientRect());
    const b = pin.getBoundingClientRect();
    curve(a.right, a.mid, b.left - box.left, b.top - box.top + b.height / 2, 'fr-v-' + card.dataset.wireIn);
  });
  chart.querySelectorAll<HTMLElement>('[data-wire-out]').forEach(function(link) {
    const pin = chart.querySelector<HTMLElement>(`[data-pin-out="${CSS.escape(String(link.dataset.wireOut || '').toLowerCase())}"]`);
    if (!pin) return;
    const a = pin.getBoundingClientRect();
    const b = link.getBoundingClientRect();
    curve(a.right - box.left, a.top - box.top + a.height / 2, b.left - box.left, b.top - box.top + b.height / 2, 'fr-v-' + link.dataset.var);
  });
  svg.innerHTML = paths.join('');
}

// ---- Editing -------------------------------------------------------------------------------------------

/** Applies an edit to the draft and asks the host to check it; the view redraws when the check comes back. */
function frEdit(next: FrSheets, select?: string): void {
  const state = frState;
  const host = wsHost();
  if (!state || !host) return;
  state.sheets = next;
  state.dirty = true;
  state.form = null;
  if (select !== undefined) state.selected = select;
  state.requestId = 'fr-' + Date.now();
  host.postMessage({ type: 'CHECK_FLOW_RELATIONS', payload: { requestId: state.requestId, path: state.path, hash: state.hash, sheets: next } });
  frRender();
}

function frSave(): void {
  const state = frState;
  const host = wsHost();
  if (!state || !host || !state.sheets || !state.dirty || state.saving) return;
  state.saving = true;
  state.error = '';
  state.requestId = 'fr-' + Date.now();
  host.postMessage({ type: 'SAVE_FLOW_RELATIONS', payload: { requestId: state.requestId, path: state.path, hash: state.hash, sheets: state.sheets } });
  frRender();
}

function frModel(): FrModel | null {
  return frState && frState.message ? frState.message.model : null;
}

function frNormalCase(): string {
  const model = frModel();
  return model ? model.normalCase : GrafcetStudioFlowRelations.DEFAULT_NORMAL_CASE;
}

function frOnEditAction(action: string, el: HTMLElement): void {
  const state = frState;
  if (!state) return;
  const sheets = state.sheets;
  const code = state.selected;
  if (action === 'save') frSave();
  else if (action === 'error-ok') { state.error = ''; frRender(); }
  else if (action === 'form-cancel') { state.form = null; frRender(); }
  else if (action === 'form-ok') frSubmitForm();
  else if (!sheets) return;
  else if (action === 'add-flows') { state.form = { kind: 'flows' }; frRender(); }
  else if (action === 'add-case') { state.form = { kind: 'case' }; frRender(); }
  else if (action === 'add-cond' && code) { state.form = { kind: 'relation', flow: code, side: 'in', var: (el.dataset.var || 'Start') as FrVar }; frRender(); }
  else if (action === 'add-follower' && code) { state.form = { kind: 'relation', flow: code, side: 'out', var: 'Start' }; frRender(); }
  else if (action === 'edit-flow' && code) { state.form = { kind: 'flow', flow: code }; frRender(); }
  else if (action === 'edit-groups') { state.form = { kind: 'groups' }; frRender(); }
  else if (action === 'rename-group' && state.group) { state.form = { kind: 'group', group: state.group }; frRender(); }
  else if (action === 'del-cond') {
    const rows = String(el.dataset.rows || '').split(',').map(Number).filter(n => n > 0);
    const codes = String(el.dataset.codes || '').split(',').filter(Boolean);
    if (rows.length && codes.length) frEdit(FR.removeTargets(sheets, rows, codes));
  }
  else if (action === 'del-case' && el.dataset.case) frEdit(FR.removeCase(sheets, el.dataset.case));
  else if (action === 'remove-flow' && code) {
    void confirmDialog('Remove flow ' + code, 'Remove ' + code + ' and every relation about it (what it waits for and who waits on it)? '
      + 'Its variable and its diagram stay. Nothing is written until Save to Excel.', 'Remove', true).then(function(ok) {
      if (!ok || !frState || !frState.sheets) return;
      const next = FR.removeFlow(frState.sheets, code);
      const first = next.flows.length ? String(next.flows[0].cells[0] || '') : '';
      frEdit(next, first);
    });
  }
}

function frField(id: string): string {
  const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
  return el ? String(el.value || '').trim() : '';
}

function frChecked(name: string): string[] {
  return Array.from(document.querySelectorAll<HTMLInputElement>(`.fr-form input[name="${name}"]:checked`)).map(i => i.value);
}

/** A Group box with the existing group names to pick from. */
function frGroupFieldHtml(model: FrModel | null, value: string, hint: string): string {
  const names = model ? FR.groupList(model).map(g => g.name).filter(Boolean) : [];
  return `<label class="fr-row"><span>Group</span><input id="fr-f-group" value="${frAttr(value)}" list="fr-group-names" placeholder="${frAttr(hint)}"></label>
    <datalist id="fr-group-names">${names.map(n => `<option value="${frAttr(n)}">`).join('')}</datalist>`;
}

function frFormHtml(state: FrState, form: FrForm): string {
  const model = state.message ? state.message.model : null;
  let title = '';
  let body = '';
  let ok = 'Add';
  if (form.kind === 'flows') {
    title = 'Add flows from Macro diagrams';
    const choices = FR.diagramsToAdd(state.sheets || FR.emptySheets(), (project && project.diagrams) || []);
    body = choices.length
      ? `<p class="fr-muted">Each diagram you tick becomes a flow; its name is the flow code (a variable of struct <code>Flow</code>).</p>
        <div class="fr-checks fr-checks-col">${choices.map((d, i) => {
          const code = FR.codeFromName(d.name);
          const desc = (d as { description?: string }).description || '';
          return `<label><input type="checkbox" name="fr-diagram" value="${frAttr(d.name)}" ${i === 0 ? 'data-focus' : ''}>
            <b>${esc(d.name)}</b>${code !== d.name ? ` <span class="fr-muted">→ ${esc(code)}</span>` : ''}${desc ? ` <span class="fr-muted">${esc(desc)}</span>` : ''}</label>`;
        }).join('')}</div>
        ${frGroupFieldHtml(model, state.group !== null ? state.group : (model && state.selected ? FR.groupOf(model, state.selected) : ''), 'area of the machine (optional)')}`
      : '<p>Every Macro diagram of the project is already a flow. Make a new Macro diagram first.</p>';
    if (!choices.length) ok = '';
  } else if (form.kind === 'case') {
    title = 'Add a case';
    body = `<label class="fr-row"><span>Name</span><input id="fr-f-case" data-focus placeholder="e.g. FirstRun, Manual"></label>
      <label class="fr-row"><span>When</span><input id="fr-f-when" placeholder="when the machine runs this way"></label>
      <label class="fr-row"><span>Required</span><input id="fr-f-required" placeholder="what must hold (optional)"></label>
      <p class="fr-muted">A blank case on a relation means <b>${esc(frNormalCase())}</b>, the normal case.</p>`;
  } else if (form.kind === 'flow') {
    const row = (state.sheets ? state.sheets.flows : []).find(r => String(r.cells[0] || '').toLowerCase() === form.flow.toLowerCase());
    const c = (i: number) => frAttr(row ? row.cells[i] || '' : '');
    title = 'Flow ' + form.flow;
    ok = 'Apply';
    const names = ((project && project.diagrams) || []).map(d => `<option value="${frAttr(d.name)}">`).join('');
    body = `<label class="fr-row"><span>Name</span><input id="fr-f-name" data-focus value="${c(1)}"></label>
      <label class="fr-row"><span>Task</span><input id="fr-f-task" value="${c(2)}" placeholder="what the flow does"></label>
      <label class="fr-row"><span>Comment</span><input id="fr-f-comment" value="${c(3)}"></label>
      <label class="fr-row"><span>Diagram</span><input id="fr-f-diagram" value="${c(4)}" list="fr-diagram-names" placeholder="blank: the diagram named ${frAttr(form.flow)}"></label>
      <datalist id="fr-diagram-names">${names}</datalist>
      ${frGroupFieldHtml(model, row ? row.cells[5] || '' : '', 'area of the machine (optional)')}`;
  } else if (form.kind === 'groups') {
    title = 'Groups: areas of the machine';
    ok = 'Apply';
    const names = model ? FR.groupList(model).map(g => g.name).filter(Boolean) : [];
    body = `<p class="fr-muted">Give each flow the area of the machine it belongs to (feeding, pressing, unloading…). Each group gets
      its own page showing what crosses its border. Leave blank for no group. The checks still cover the whole machine.</p>
      <div class="fr-groups-table">${(model ? model.flows : []).map((f, i) => `<label class="fr-row"><span class="fr-code" title="${frAttr(f.name)}">${esc(f.code)}</span>
        <input class="fr-f-groupof" data-code="${frAttr(f.code)}" value="${frAttr(f.group || '')}" list="fr-group-names" placeholder="no group"${i === 0 ? ' data-focus' : ''}></label>`).join('')}</div>
      <datalist id="fr-group-names">${names.map(n => `<option value="${frAttr(n)}">`).join('')}</datalist>`;
  } else if (form.kind === 'group') {
    title = 'Rename group ' + form.group;
    ok = 'Rename';
    body = `<label class="fr-row"><span>Name</span><input id="fr-f-name" data-focus value="${frAttr(form.group)}"></label>
      <p class="fr-muted">Every flow of the group gets the new name. An existing name merges the two groups.</p>`;
  } else if (model) {
    ({ title, body } = frRelationFormHtml(state, model, form));
  }
  return `<div class="fr-form-bg"><form class="fr-form" onsubmit="return false">
      <div class="fr-form-title">${esc(title)}</div>
      <div class="fr-form-body">${body}</div>
      <div class="fr-form-error" id="fr-f-error"></div>
      <div class="fr-form-foot"><span class="fr-muted">Nothing is written until Save to Excel.</span><span class="dlg-spacer"></span>
        <button type="button" class="btn" data-action="form-cancel">Cancel</button>
        ${ok ? `<button type="submit" class="btn a" data-action="form-ok">${ok}</button>` : ''}</div>
    </form></div>`;
}

function frRelationFormHtml(state: FrState, model: FrModel, form: Extract<FrForm, { kind: 'relation' }>): { title: string; body: string } {
  const code = form.flow;
  const others = model.flows.filter(f => f.code.toLowerCase() !== code.toLowerCase());
  const option = (value: string, label: string, selected?: boolean) => `<option value="${frAttr(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;
  const normal = model.normalCase;
  const cases = FR.caseUsage(model).filter(c => c.name.toLowerCase() !== normal.toLowerCase());
  const caseSelect = `<label class="fr-row"><span>Case</span><select id="fr-f-case">${option('', normal + ' (normal)', true)}
      ${cases.map(c => option(c.name, c.name)).join('')}${option('*new', 'New case…')}</select>
      <input id="fr-f-newcase" class="is-hidden" placeholder="case name"></label>`;
  const outputs = model.flowSignals.filter(s => s.varType.toLowerCase() !== 'input');
  const flowSignals = (outputs.length ? outputs : model.flowSignals).map(s => option(s.name, s.name + (s.comment ? ' — ' + s.comment : ''), s.name === 'Done')).join('');
  const signalFields = `<select id="fr-f-signal-flow">${flowSignals}</select>
      <input id="fr-f-signal-ext" class="is-hidden" list="fr-signal-names" placeholder="variable name, e.g. Auto_Mode">
      <datalist id="fr-signal-names">${state.signals.map(s => `<option value="${frAttr(s.name)}">${esc(s.comment)}</option>`).join('')}</datalist>`;
  const onOff = `<select id="fr-f-on">${option('ON', 'ON', true)}${option('OFF', 'OFF')}</select>`;
  const vars = `<select id="fr-f-var">${GrafcetStudioFlowRelations.VARS.map(v => option(v, v, v === form.var)).join('')}</select>`;
  const checks = (name: string, list: typeof others, checked: string[]) => list.length
    ? `<div class="fr-checks">${list.map(f => `<label title="${frAttr(f.name)}"><input type="checkbox" name="${name}" value="${frAttr(f.code)}"${checked.indexOf(f.code) >= 0 ? ' checked' : ''}>${esc(f.code)}</label>`).join('')}</div>`
    : '<span class="fr-muted">No other flow.</span>';
  const comment = `<label class="fr-row"><span>Comment</span><input id="fr-f-comment" placeholder="why (optional)"></label>`;
  const help = '<p class="fr-muted">Start: may begin. Interlock: may run only while it holds (every case). Skip: reports Done at once.</p>';
  if (form.side === 'in') {
    return {
      title: `${form.var} condition of ${code}`,
      body: `<label class="fr-row"><span>${esc(code)}</span>${vars}<span>when</span></label>
        <label class="fr-row"><span>Source</span><select id="fr-f-source" data-focus>${others.map(f => option(f.code, f.code + (f.name ? ' — ' + f.name : ''))).join('')}
          ${option(GrafcetStudioFlowRelations.EXTERNAL, 'External signal (sensor, HMI, mode…)', !others.length)}</select></label>
        <label class="fr-row"><span>Signal</span>${signalFields}<span>is</span>${onOff}</label>
        ${caseSelect}
        <div class="fr-row"><span>Also for</span>${checks('fr-target', others, [])}</div>
        ${comment}${help}`
    };
  }
  return {
    title: `A flow that waits on ${code}`,
    body: `<div class="fr-row"><span>Flows</span>${checks('fr-target', others, [])}</div>
      <label class="fr-row"><span>get</span>${vars}<span>when ${esc(code)}.</span><select id="fr-f-signal-flow" data-focus>${flowSignals}</select><span>is</span>${onOff}</label>
      ${caseSelect}${comment}${help}`
  };
}

/** Shows the field that fits: a flow signal or an external variable name; a name box for a new case. */
function frOnFormChange(event: Event): void {
  const target = event.target as HTMLElement;
  if (target.id === 'fr-f-source') {
    const external = frField('fr-f-source') === GrafcetStudioFlowRelations.EXTERNAL;
    document.getElementById('fr-f-signal-flow')?.classList.toggle('is-hidden', external);
    document.getElementById('fr-f-signal-ext')?.classList.toggle('is-hidden', !external);
  } else if (target.id === 'fr-f-case') {
    const input = document.getElementById('fr-f-newcase');
    input?.classList.toggle('is-hidden', frField('fr-f-case') !== '*new');
    if (input && frField('fr-f-case') === '*new') input.focus();
  }
}

function frFormError(text: string): void {
  const el = document.getElementById('fr-f-error');
  if (el) el.textContent = text;
}

function frSubmitForm(): void {
  const state = frState;
  if (!state || !state.form || !state.sheets) return;
  const form = state.form;
  const sheets = state.sheets;
  if (form.kind === 'flows') {
    const names = frChecked('fr-diagram');
    if (!names.length) { frFormError('Tick at least one diagram.'); return; }
    const diagrams = ((project && project.diagrams) || []).filter(d => names.indexOf(d.name) >= 0);
    const next = FR.addFlows(sheets, names.map(name => ({ name, description: (diagrams.find(d => d.name === name) as { description?: string } | undefined)?.description || '' })), frField('fr-f-group'));
    frEdit(next, state.group !== null ? state.selected : state.selected || FR.codeFromName(names[0]));
    if (state.group !== null) state.group = frField('fr-f-group');
  } else if (form.kind === 'case') {
    const name = frField('fr-f-case');
    if (!name) { frFormError('Give the case a name.'); return; }
    if (FR.caseUsage(frModel() || { cases: [], relations: [] } as unknown as FrModel).some(c => c.name.toLowerCase() === name.toLowerCase())) {
      frFormError('There is already a case named ' + name + '.');
      return;
    }
    frEdit(FR.addCase(sheets, name, frField('fr-f-when'), frField('fr-f-required'), frNormalCase()));
  } else if (form.kind === 'flow') {
    frEdit(FR.updateFlow(sheets, form.flow, { name: frField('fr-f-name'), task: frField('fr-f-task'), comment: frField('fr-f-comment'), diagram: frField('fr-f-diagram'), group: frField('fr-f-group') }));
  } else if (form.kind === 'groups') {
    const groups: Record<string, string> = {};
    document.querySelectorAll<HTMLInputElement>('.fr-form .fr-f-groupof').forEach(i => { groups[i.dataset.code || ''] = i.value.trim(); });
    frEdit(FR.setGroups(sheets, groups));
  } else if (form.kind === 'group') {
    const name = frField('fr-f-name');
    if (!name) { frFormError('Give the group a name.'); return; }
    state.group = name;
    frEdit(FR.renameGroup(sheets, form.group, name));
  } else {
    const caseChoice = frField('fr-f-case');
    const caseName = caseChoice === '*new' ? frField('fr-f-newcase') : caseChoice;
    if (caseChoice === '*new' && !caseName) { frFormError('Give the new case a name.'); return; }
    const varName = frField('fr-f-var') as FrVar;
    const fields: GrafcetStudioFlowRelations.RelationFields = {
      case: caseName, source: form.flow, signal: frField('fr-f-signal-flow'), on: frField('fr-f-on') !== 'OFF',
      targets: frChecked('fr-target'), var: varName, comment: frField('fr-f-comment')
    };
    if (form.side === 'in') {
      fields.source = frField('fr-f-source');
      fields.targets = [form.flow].concat(fields.targets);
      if (fields.source === GrafcetStudioFlowRelations.EXTERNAL) {
        fields.signal = frField('fr-f-signal-ext');
        if (!fields.signal) { frFormError('Name the external signal (a variable of the workbook).'); return; }
      }
    } else if (!fields.targets.length) {
      frFormError('Tick the flow(s) that wait on ' + form.flow + '.');
      return;
    }
    if (!fields.source || !fields.signal) { frFormError('Choose a source and a signal.'); return; }
    frEdit(FR.addRelation(sheets, fields, frNormalCase()));
  }
}
