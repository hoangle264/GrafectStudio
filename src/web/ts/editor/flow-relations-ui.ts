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
  /** case / orGroup / step: what the form starts with ("+ condition" in a case or wait point, "+ OR condition" of a group). */
  | { kind: 'relation'; flow: string; side: 'in' | 'out'; var: FrVar; case?: string; orGroup?: string; step?: number }
  | { kind: 'case' }
  | { kind: 'flow'; flow: string }
  | { kind: 'group'; group: string }
  | { kind: 'groups' }
  | FrHandshakeForm;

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
  /** Case the START band of a flow shows ('' = the normal case); picked with the toggle by the flow's title. */
  caseView: string;
  /** What is selected on the flow page (shown in the right panel), or null for the flow's findings. */
  pick: FrPick | null;
}

/**
 * A condition (a Relations row under one Var of the flow on screen), an OR gate (for Wait, case holds the step number),
 * a box of several flows that ask the same (key: FR.boxSets), or a handshake (key: flow-handshake.ts).
 */
type FrPick =
  | { kind: 'cond'; row: number; var: FrVar }
  | { kind: 'gate'; var: FrVar; case: string; group: string }
  | { kind: 'box'; var: FrVar; case: string; key: string }
  | { kind: 'handshake'; key: string };

let frState: FrState | null = null;

/** A page of the view; the ones seen before it are kept for the back button until the view closes. */
interface FrPlace { selected: string; group: string | null; overview: boolean; }
let frTrail: FrPlace[] = [];
const FR_TRAIL_MAX = 30;
/** What the filter box over the flow list holds. */
let frFilter = '';

/** An AI proposal's rows waiting for the view's next read: loaded as an unsaved draft when the file is still the one checked. */
interface FrPendingDraft { path: string; sheets: FrSheets; hash: string; rows: number; onResult: (error: string) => void; }
let frPendingDraft: FrPendingDraft | null = null;

/**
 * Opens Flow Relations on the linked workbook with `sheets` as the draft (nothing is written: the user reviews it and
 * presses Save to Excel). Refused when the view holds unsaved edits, or when the file changed since `hash`.
 */
function frOpenDraft(path: string, sheets: FrSheets, hash: string, rows: number, onResult: (error: string) => void): void {
  if (frState && (frState.dirty || frState.saving) && document.getElementById(FR_MODAL_ID)) {
    onResult('Flow Relations has unsaved edits. Save or discard them first, then press Apply again.');
    return;
  }
  if (frPendingDraft) frPendingDraft.onResult('Replaced by another AI proposal.');
  frPendingDraft = { path, sheets, hash, rows, onResult };
  if (frState) frState.path = path;
  showFlowRelations();
}

function frLoadPendingDraft(state: FrState): boolean {
  const draft = frPendingDraft;
  if (!draft) return false;
  frPendingDraft = null;
  if (!state.sheets || !state.hash || !draft.hash || state.hash.toLowerCase() !== draft.hash.toLowerCase()
    || String(state.path || '').toLowerCase() !== String(draft.path || '').toLowerCase()) {
    draft.onResult('The workbook changed since the AI proposal was checked. Ask the AI for a new proposal.');
    return false;
  }
  frEdit(draft.sheets);
  toast('AI proposal loaded as a draft (' + draft.rows + ' row change' + (draft.rows === 1 ? '' : 's') + '). Review it, then press Save to Excel.', { kind: 'info' });
  draft.onResult('');
  return true;
}
type FrFlowSteps = GrafcetStudioFlowRelations.FlowSteps;
/** Steps of each flow's diagram (by flow code, null without a diagram), read when the relations arrive. */
let frSteps: Record<string, FrFlowSteps | null> = {};
let frResizeObserver: ResizeObserver | null = null;
const FR_MODAL_ID = 'modal-flow-relations';
const FR = GrafcetStudioFlowRelations.api;
const FH = GrafcetStudioFlowHandshake.api;
/** The handshakes of the relations on screen (flow-handshake.ts), found when they arrive. */
let frHandshakes: GrafcetStudioFlowHandshake.Handshake[] = [];

/** How the view is laid out, kept between sessions: groups folded in the side list, panels hidden. Keys are lower case. */
interface FrViewPrefs { collapsed: string[]; hidden: string[]; /** Shown although the view would leave it out by itself. */ shown: string[]; }
const FR_PREFS_KEY = 'gf2-flow-relations-view';

function frPrefs(): FrViewPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(FR_PREFS_KEY) || '{}');
    return {
      collapsed: Array.isArray(raw.collapsed) ? raw.collapsed.map(String) : [],
      hidden: Array.isArray(raw.hidden) ? raw.hidden.map(String) : [],
      shown: Array.isArray(raw.shown) ? raw.shown.map(String) : []
    };
  } catch (e) {
    return { collapsed: [], hidden: [], shown: [] };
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
    dirty: false, saving: false, error: '', form: null,
    caseView: old ? old.caseView : '', pick: null
  };
  host.postMessage({ type: 'READ_FLOW_RELATIONS', payload: { requestId, path } });
}

/** The linked workbook was saved: refresh the view if it is open on that file (not for our own save, not over a draft). */
function frOnWorkbookChanged(path: string, hash?: string): void {
  frLoadCanvasRelations();
  if (!frState || !document.getElementById(FR_MODAL_ID) || frState.dirty || frState.saving) return;
  if (hash && frState.hash && hash.toLowerCase() === frState.hash.toLowerCase()) return;
  if (GrafcetStudioWorkbookSync.api.samePath(frState.path, path)) showFlowRelations();
}

function receiveFlowRelations(message: FrMessage): void {
  if (typeof mcpOnFlowRelations === 'function' && mcpOnFlowRelations(message)) return;
  if (message && frCanvasRequestId && message.requestId === frCanvasRequestId) {
    frCanvasRequestId = '';
    frSetCanvasModel(message.path, message.model || null);
    return;
  }
  const state = frState;
  if (!message || !state || message.requestId !== state.requestId) return;
  if (message.cancelled) {
    if (frPendingDraft) { frPendingDraft.onResult('Flow Relations was not opened.'); frPendingDraft = null; }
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
  if (message.model) {
    // Checks 17, 18 and 20 to 24 need the diagrams, which only the app has: they join the host's findings here.
    frSteps = frCollectSteps(message.model);
    frHandshakes = FH.find(message.model, frSteps);
    const order = ['error', 'warning', 'note'];
    message.issues = (message.issues || []).concat(frDiagramFindings(message.model, frSteps))
      .map((issue, i) => ({ issue, i }))
      .sort((a, b) => order.indexOf(a.issue.severity) - order.indexOf(b.issue.severity) || a.i - b.i)
      .map(x => x.issue);
  }
  if (message.mode !== 'check') {
    // A read, or a save read back: the file is now what is shown.
    state.sheets = message.sheets || null;
    state.hash = message.hash || '';
    state.signals = message.signals || [];
    state.dirty = false;
    state.error = '';
    // The canvas marks follow the file, not a draft that is never saved.
    if (message.model) frSetCanvasModel(state.path, message.model);
    if (message.mode === 'save') {
      state.saving = false;
      toast('✓ Flow relations saved to ' + wsFileName(state.path)
        + (message.backupPath ? '. The file as it was is kept in ' + wsFileName(message.backupPath.replace(/[\\/][^\\/]*$/, '')) + '.' : '.'), { kind: 'info' });
    }
  }
  const model = message.model;
  if (model && !(state.selected && FR.findFlow(model, state.selected))) {
    state.selected = model.flows.length ? model.flows[0].code : '';
    // A workbook opened for the first time: the whole machine first, when there is more than one flow to see.
    if (message.mode !== 'check' && message.mode !== 'save' && state.group === null && model.flows.length > 1) state.overview = true;
  }
  if (model && state.group !== null && !FR.groupList(model).some(g => frSame(g.name, state.group || ''))) state.group = null;
  if (message.mode !== 'check' && message.mode !== 'save' && frPendingDraft && frLoadPendingDraft(state)) return;
  frRender();
}

function frSame(a: string, b: string): boolean {
  return String(a || '').toLowerCase() === String(b || '').toLowerCase();
}

interface FrDiagramState { steps?: GrafcetStudioProject.Step[]; transitions?: GrafcetStudioProject.Transition[]; connections?: GrafcetStudioProject.Connection[]; parallels?: GraphUtilsParallelBar[]; }

/**
 * The steps of the given flows' diagrams: number, label, Numeric register value, the address that means "has finished
 * this step" (worked out as code generation does; see docs/DESIGN_FLOW_STRUCT.md), the signals its actions hold and what
 * the transitions after it test. The open diagram is read as it is on screen, the others as last saved.
 * named: the flows whose signals the diagrams may write as an address.
 */
function frCollectSteps(model: FrModel, codes: string[] = model.flows.map(f => f.code), named: string[] = codes): Record<string, FrFlowSteps | null> {
  const result: Record<string, FrFlowSteps | null> = {};
  const all = (project && project.diagrams) || [];
  const matched = FR.matchDiagrams(model, all);
  const payload = GrafcetStudioCodegenPayload.api;
  const withVariable = (code: string) => {
    const ref = matched[code];
    const diagram = ref ? all.find(d => d.id === ref.id) : undefined;
    return { code, diagram, variable: diagram ? payload.flowVariable(project, diagram) : null };
  };
  const flows = codes.map(withVariable);
  // An action or a condition may use the address a flow signal is mapped to (MR500 for A.M1).
  const names = new Map<string, string>();
  flows.concat(named.filter(c => codes.indexOf(c) < 0).map(withVariable)).forEach(f => Object.entries(f.variable ? f.variable.members : {}).forEach(([member, address]) => names.set(address.toLowerCase(), f.code + '.' + member)));
  const resolve = (name: string): string => names.get(name.toLowerCase()) || name;
  flows.forEach(function({ code, diagram, variable }) {
    if (!diagram) { result[code] = null; return; }
    const data = (diagram.id === activeDiagramId ? state : (loadDiagramData(diagram.id) || {}).state) as unknown as FrDiagramState | undefined;
    const steps = ((data && data.steps) || []).filter(step => Number(step.number) > 0);
    const connections = (data && data.connections) || [], bars = (data && data.parallels) || [];
    const ways = new Map<string, Array<{ id: string; tests: GrafcetStudioFlowRelations.SignalTest[] | null }>>();
    ((data && data.transitions) || []).forEach(function(t) {
      const tests = FH.testsOf(t.condition || '', resolve);
      resolveStepsThrough(t.id, 'upstream', connections, steps, bars).forEach(s => ways.set(s.id, (ways.get(s.id) || []).concat([{ id: t.id, tests }])));
    });
    const mode = String(diagram.addressMode || 'bool').toLowerCase();
    result[code] = {
      diagram: diagram.name,
      mode,
      register: mode === 'numeric' ? payload.flowMemberTag(variable || code, 'StepNo') : '',
      steps: steps.map(function(step) {
        let done = '';
        const out = ways.get(step.id) || [];
        try { done = payload.resolveStepAddress(step, diagram, undefined, variable || code).doneAddress; } catch (e) { done = ''; }
        return {
          number: Number(step.number), label: String(step.label || ''), value: payload.resolveStepValue(step), done,
          holds: FH.holdsOf(step.actions, resolve), ways: out.map(w => w.tests), wayIds: out.map(w => w.id)
        };
      }).sort((a, b) => a.number - b.number)
    };
  });
  return result;
}

/** Check 22 of the wait points outside the handshakes. */
function frWaitFindings(model: FrModel, steps: Record<string, FrFlowSteps | null>, handshakes: GrafcetStudioFlowHandshake.Handshake[]): FrIssue[] {
  return GrafcetStudioFlowWaits.api.findings(model, steps, (row, flow) => FH.hasRow(handshakes, row, flow));
}

/** The findings that need the diagrams: checks 17, 18 and 20 to 24. */
function frDiagramFindings(model: FrModel, steps: Record<string, FrFlowSteps | null>): FrIssue[] {
  const handshakes = FH.find(model, steps);
  return FR.stepFindings(model, steps).concat(FH.findings(handshakes), frWaitFindings(model, steps, handshakes));
}

// ---- Wait marks on the GRAFCET canvas (docs/DESIGN_FLOW_RELATIONS_V2.md, section 5) --------------------

/** Relations last read from the linked workbook, for the marks the canvas draws by the steps; null until read. */
let frCanvas: { path: string; model: FrModel } | null = null;
let frCanvasRequestId = '';

/** Reads the linked workbook's relations in the background, so the canvas can mark wait points. Never asks for a file. */
function frLoadCanvasRelations(): void {
  const host = wsHost();
  const link = typeof wbLink === 'function' ? wbLink() : null;
  if (!host || !link || !link.path) return;
  frCanvasRequestId = 'frc-' + Date.now();
  host.postMessage({ type: 'READ_FLOW_RELATIONS', payload: { requestId: frCanvasRequestId, path: link.path } });
}

function frSetCanvasModel(path: string, model: FrModel | null): void {
  frCanvas = model ? { path, model } : null;
  if (typeof render === 'function') render();
}

/** Wait marks for a diagram: those of the flow drawn in it, or null when it draws none of the workbook's flows. */
function frCanvasMarks(diagramId: string): GrafcetStudioFlowRelations.DiagramMarks | null {
  const link = typeof wbLink === 'function' ? wbLink() : null;
  if (!frCanvas || !link || !GrafcetStudioWorkbookSync.api.samePath(frCanvas.path, link.path)) return null;
  const model = frCanvas.model;
  const matched = FR.matchDiagrams(model, (project && project.diagrams) || []);
  const code = Object.keys(matched).find(k => { const d = matched[k]; return !!d && d.id === diagramId; });
  return code ? Object.assign(FR.diagramMarks(model, code), frCanvasChecks(model, code)) : null;
}

function frStepsOf(code: string): FrFlowSteps | null {
  const key = Object.keys(frSteps).find(k => frSame(k, code));
  return key === undefined ? null : frSteps[key];
}

/** Label of step n in the flow's diagram ('' when unknown). */
function frStepLabel(code: string, n: number): string {
  const info = frStepsOf(code);
  const step = info ? info.steps.find(s => s.number === n) : undefined;
  return step ? step.label : '';
}

/** "S2.Done" options for the steps of a flow's diagram. */
function frStepSignalOptions(code: string, selected: string): string {
  const info = frStepsOf(code);
  return (info ? info.steps : []).map(function(step) {
    const signal = GrafcetStudioFlowRelations.stepDoneSignal(step.number);
    return `<option value="${frAttr(signal)}"${frSame(signal, selected) ? ' selected' : ''}>${esc(signal + ' — has finished ' + (step.label || 'step ' + step.number))}</option>`;
  }).join('');
}

/** Var named by an element's data-var. */
function frVarOf(el: HTMLElement): FrVar {
  const v = el.dataset.var || '';
  return (v === 'Interlock' || v === 'Wait' ? v : 'Start') as FrVar;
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
  frTrail = [];
  frFilter = '';
  if (frState) { frState.dirty = false; frState.form = null; frState.error = ''; }
}

/** Opens a page of the view: a flow, a group, the whole machine or (no flow, no group) all findings. */
function frGo(to: { selected?: string; group?: string | null; overview?: boolean }, pick?: FrPick): void {
  const state = frState;
  if (!state) return;
  const from: FrPlace = { selected: state.selected, group: state.group, overview: state.overview };
  const place: FrPlace = { selected: to.selected === undefined ? state.selected : to.selected, group: to.group === undefined ? null : to.group, overview: !!to.overview };
  if (!frSamePlace(from, place)) frTrail = frTrail.concat([from]).slice(-FR_TRAIL_MAX);
  frShowPlace(state, place, pick);
}

function frSamePlace(a: FrPlace, b: FrPlace): boolean {
  if (a.overview || b.overview) return a.overview === b.overview;
  if (a.group !== null || b.group !== null) return a.group !== null && b.group !== null && frSame(a.group, b.group);
  return frSame(a.selected, b.selected);
}

function frShowPlace(state: FrState, place: FrPlace, pick?: FrPick): void {
  if (!frSame(state.selected, place.selected)) { state.pick = null; state.caseView = ''; }
  Object.assign(state, place);
  if (pick) state.pick = pick;
  frRender();
}

function frSelect(code: string): void {
  frGo({ selected: code });
}

/** The page before this one; pages of flows and groups that are gone by now are skipped. */
function frBackPlace(model: FrModel): FrPlace | null {
  const exists = (p: FrPlace) => p.overview || (p.group !== null ? FR.groupList(model).some(g => frSame(g.name, p.group || '')) : !p.selected || !!FR.findFlow(model, p.selected));
  const now: FrPlace | null = frState && { selected: frState.selected, group: frState.group, overview: frState.overview };
  while (frTrail.length) {
    const last = frTrail[frTrail.length - 1];
    if (exists(last) && !(now && frSamePlace(last, now))) return last;
    frTrail = frTrail.slice(0, -1);
  }
  return null;
}

function frBackHtml(model: FrModel): string {
  const place = frBackPlace(model);
  if (!place) return '';
  const name = place.overview ? 'Whole machine' : place.group !== null ? place.group || 'No group' : place.selected || 'All findings';
  return `<button class="btn fr-back" data-action="back" title="${frAttr('Back to ' + name)}">‹ ${esc(name)}</button>`;
}

// ---- Shell ---------------------------------------------------------------------------------------------

function frRender(): void {
  const state = frState;
  if (!state || !state.message) return;
  let el = document.getElementById(FR_MODAL_ID);
  const kept = el ? frKeepPlace(el) : null;
  if (!el) {
    el = document.createElement('div');
    el.id = FR_MODAL_ID;
    el.className = 'modal-bg show modal-bg-stretch';
    el.addEventListener('click', frOnClick);
    el.addEventListener('change', frOnFormChange);
    el.addEventListener('input', frOnFilterInput);
    el.addEventListener('mouseover', e => frOverviewHover(e, true));
    el.addEventListener('mouseout', e => frOverviewHover(e, false));
    el.addEventListener('keydown', function(event) {
      const target = event.target as HTMLElement;
      if (event.key === 'Enter' && target.closest('.fr-form') && target.tagName === 'INPUT') { event.preventDefault(); frSubmitForm(); }
      else if (event.key === 'Enter' && target.closest('.fr-pform') && target.tagName === 'INPUT') { event.preventDefault(); frApplyCondition(); }
      else if (target.id === 'fr-filter' && (event.key === 'Enter' || event.key === 'Escape')) { event.preventDefault(); frOnFilterKey(event.key); }
      else if (event.key === 'Escape' && frState && !frState.form && frState.pick) { event.preventDefault(); frState.pick = null; frRender(); }
    });
    document.body.appendChild(el);
  }
  const message = state.message;
  const linked = typeof wbLinkedTo === 'function' && wbLinkedTo(state.path);
  const editable = !!state.sheets;
  const saveBar = editable ? `
        ${state.dirty ? '<span class="fr-dirty" title="Edits made here, not in the workbook yet">● Unsaved changes</span>' : ''}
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
        <span class="fr-help-btn" tabindex="0" title="${frAttr(FR_HELP)}">?</span>
        <button class="btn" data-action="close" title="Close" aria-label="Close">✕</button>
      </div>
      ${state.error ? `<div class="fr-error" role="alert"><span>⛔ Not saved. ${esc(state.error)}</span><button class="btn" data-action="error-ok">OK</button></div>` : ''}
      ${body}
      ${state.form && message ? frFormHtml(state, state.form) : ''}
    </div>`;
  const focused = kept ? kept(el) : false;
  el.dataset.page = frPageKey();
  frWatchChart();
  const first = focused ? null : el.querySelector<HTMLElement>('.fr-form [data-focus]');
  if (first) first.focus();
}

/** The page on screen, so a redraw knows whether scroll positions still mean the same. */
function frPageKey(): string {
  const s = frState;
  return !s ? '' : s.overview ? '*' : s.group !== null ? 'g:' + s.group : 'f:' + s.selected;
}

/**
 * The view is drawn again as a whole: this remembers the scroll positions and the focused control, and returns what
 * puts them back (true when the focus was). Inside a form only a control of that form keeps the focus.
 */
function frKeepPlace(el: HTMLElement): (el: HTMLElement) => boolean {
  const page = el.dataset.page || '';
  const scrolls = ['.fr-side', '.fr-main', '.fr-canvas', '.fr-detail', '.fr-form-body'].map(selector => {
    const box = el.querySelector(selector);
    return { selector, top: box ? box.scrollTop : 0, left: box ? box.scrollLeft : 0 };
  });
  const active = document.activeElement as HTMLElement | null;
  const data = active && el.contains(active) ? Array.from(active.attributes).filter(a => a.name.startsWith('data-')) : [];
  const focus = !active || !el.contains(active) ? '' : active.id ? '#' + CSS.escape(active.id)
    : data.length ? active.tagName + data.map(a => `[${a.name}="${CSS.escape(a.value)}"]`).join('') : '';
  const inForm = !!active && !!active.closest('.fr-form');
  return function(next) {
    const same = page === frPageKey();
    scrolls.filter(s => same || s.selector === '.fr-side').forEach(s => {
      const box = next.querySelector(s.selector);
      if (box) { box.scrollTop = s.top; box.scrollLeft = s.left; }
    });
    const target = focus && (inForm || !next.querySelector('.fr-form')) ? next.querySelector<HTMLElement>(focus) : null;
    if (target) target.focus({ preventScroll: true });
    return !!target;
  };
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
    else if (action === 'group') frGo({ group: actionEl.dataset.group || '' });
    else if (action === 'overview') frGo({ overview: true });
    else if (action === 'back' && frState) {
      const model = frModel();
      const place = model ? frBackPlace(model) : null;
      if (place) { frTrail = frTrail.slice(0, -1); frShowPlace(frState, place); }
    }
    else if (action === 'filter-clear') frOnFilterKey('Escape');
    else if (action === 'ov-external') { frSetOverviewExternal(actionEl.getAttribute('aria-pressed') !== 'true'); frRender(); }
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
    else if (action === 'pick-cond' || action === 'pick-gate' || action === 'pick-box' || action === 'unpick' || action === 'show-case') frOnPick(action, actionEl);
    else if (!frOnHandshakeAction(action, actionEl)) frOnEditAction(action, actionEl);
    return;
  }
  if (target.closest('.fr-form')) return;
  const flowEl = target.closest('[data-flow]') as HTMLElement | null;
  if (flowEl && flowEl.dataset.flow) frSelect(flowEl.dataset.flow);
  // A click on the background of the canvas clears the selection.
  else if (frState && frState.pick && target.closest('.fr-canvas')) { frState.pick = null; frRender(); }
}

/** Selecting on the flow page: a condition, an OR gate, nothing; or the case the START band shows. */
function frOnPick(action: string, el: HTMLElement): void {
  const state = frState;
  const model = frModel();
  if (!state || !model) return;
  const v = frVarOf(el);
  if (action === 'unpick') state.pick = null;
  else if (action === 'show-case') { state.caseView = el.dataset.case || ''; state.pick = null; }
  else if (action === 'pick-gate') state.pick = { kind: 'gate', var: v, case: el.dataset.case || '', group: el.dataset.group || '' };
  else if (action === 'pick-box') state.pick = { kind: 'box', var: v, case: el.dataset.case || '', key: el.dataset.key || '' };
  else {
    const row = Number(el.dataset.row) || 0;
    state.pick = { kind: 'cond', row, var: v };
    // A Start condition of another case: show that case, so the condition is on screen.
    const view = FR.flowView(model, state.selected);
    const found = view ? frFindCond(view, row, v) : null;
    if (found && found.var === 'Start') state.caseView = found.case;
  }
  if (state.pick && (state.pick.kind === 'gate' || state.pick.kind === 'box') && state.pick.var === 'Start') state.caseView = state.pick.case;
  frRender();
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
        <tr><th>Relations</th><td>Case</td><td>Source</td><td>Signal</td><td>OnOff</td><td>Targets</td><td>Var</td><td>Comment</td><td>OrGroup <i>(optional)</i></td><td>Step <i>(optional)</i></td></tr>
        <tr><th>Cases</th><td>Case</td><td>When</td><td>Required</td></tr>
      </table>
      <p>Each flow is a variable of struct <code>Flow</code> (signals Start, Interlock, Busy, Done, M1…M5).
      A Relations row reads: <i>when</i> Source.Signal is ON/OFF, <i>then</i> each flow in Targets gets that Var condition
      (Start / Interlock / Wait). Source is a flow code, or <code>External</code> for a signal from outside the flows.
      Rows with the same OrGroup (same target, Var and case) OR together; the rest AND together.
      Var <code>Wait</code> stops each target at its step written in Step until the condition holds, for example
      until another flow has finished a step (<code>S2.Done</code>).</p>
    </div>`;
  }
  const blocking = (message.issues || []).filter(i => i.blocking);
  return `<div class="fr-empty">
    <h3>⛔ The relation sheets cannot be read</h3>
    <p>Fix these in Excel, save, then Reload.</p>
    <ul class="fr-issue-list">${blocking.map(i => '<li class="fr-issue fr-sev-error">' + esc(i.text) + '</li>').join('')}</ul>
  </div>`;
}

const FR_HELP = 'Design only: read from the workbook, not used to generate code.\n'
  + 'Pick a flow on the left. Left: what it needs (START: any case is enough, the toggle by the title picks the case shown; '
  + 'INTERLOCK: every case; WAIT: the flow stops at that step of its diagram until it holds, S2.Done = has finished step 2). '
  + 'Rows of one OR group meet at an OR gate; everything else is ANDed at the flow\'s pin. '
  + 'The same signal of several flows is one box. Right: the flows that need it (click one to follow it).\n'
  + 'HANDSHAKE: two flows pass a part, each holding a milestone (M1…M5) until the other has answered; click its title for the sequence and what is still missing.\n'
  + 'Click a condition or an OR gate to see and edit it in the right panel; Esc or a click on the background clears it. '
  + 'LOGIC there shows every case.\nGreen = Start, orange = Interlock, violet = Wait, blue = selected.';

function frBodyHtml(model: FrModel, issues: FrIssue[]): string {
  const state = frState as FrState;
  const view = !state.overview && state.group === null && state.selected ? FR.flowView(model, state.selected) : null;
  return `<div class="fr-body">
    <aside class="fr-side">${frSideHtml(model, issues, state.selected)}</aside>
    <div class="fr-main${view ? ' fr-main-flow' : ''}">${state.overview ? frOverviewHtml(model, issues) : state.group !== null ? frGroupHtml(model, issues, state.group)
      : view ? frFlowHtml(model, state.selected) : frFindingsHtml(model, issues)}</div>
    ${view ? `<aside class="fr-detail">${frDetailHtml(model, view, issues)}${frTextsHtml(model, view)}</aside>` : ''}
  </div>`;
}

function frBadges(counts: GrafcetStudioFlowRelations.Counts, withNotes?: boolean): string {
  return (counts.error ? `<span class="fr-badge fr-sev-error" title="errors">${counts.error}</span>` : '')
    + (counts.warning ? `<span class="fr-badge fr-sev-warning" title="warnings">${counts.warning}</span>` : '')
    + (withNotes && counts.note ? `<span class="fr-badge fr-sev-note" title="notes">${counts.note}</span>` : '');
}

/** The flows of the side list, by group; with text in the filter only those that match, in no folded group. */
function frSideListHtml(all: FrModel, issues: FrIssue[], selected: string): string {
  const filtering = !!frFilter.trim();
  const model: FrModel = filtering ? Object.assign({}, all, { flows: FR.filterFlows(all, frFilter) }) : all;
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
  const collapsed = filtering ? [] : frPrefs().collapsed;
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
  return flows || `<div class="fr-muted fr-pad">${filtering ? 'No flow matches.' : 'No flows on the Flows sheet.'}</div>`;
}

/** Only the list is drawn again while typing, so the box keeps its text, caret and the input method's state. */
function frOnFilterInput(event: Event): void {
  const input = event.target as HTMLInputElement;
  if (input.id === 'fr-filter') frSetFilter(input.value);
}

function frSetFilter(text: string): void {
  const model = frModel();
  const list = document.getElementById('fr-side-list');
  frFilter = text;
  if (model && list && frState && frState.message) list.innerHTML = frSideListHtml(model, frState.message.issues || [], frState.selected);
}

/** Enter opens the first flow that matches, Escape empties the box. */
function frOnFilterKey(key: string): void {
  const model = frModel();
  const input = document.getElementById('fr-filter') as HTMLInputElement | null;
  if (!model || !input) return;
  if (key === 'Enter') {
    const first = frFilter.trim() ? FR.filterFlows(model, frFilter)[0] : null;
    if (first) frSelect(first.code);
    return;
  }
  input.value = '';
  frSetFilter('');
  input.focus();
}

function frSideHtml(model: FrModel, issues: FrIssue[], selected: string): string {
  const group = frState ? frState.group : null;
  const groups = FR.groupList(model);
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
    <div class="fr-filter"><input id="fr-filter" type="text" value="${frAttr(frFilter)}" placeholder="Filter flows…" aria-label="Filter flows by code, name or group" autocomplete="off" spellcheck="false">
      <button data-action="filter-clear" title="Clear the filter (Esc)" aria-label="Clear the filter">✕</button></div>
    <div class="fr-side-title">FLOWS${tools}</div><div id="fr-side-list">${frSideListHtml(model, issues, selected)}</div>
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

// ---- One flow: node view (docs/DESIGN_FLOW_RELATIONS_V2.md, section 4) ------------------------------------
// Left to right: what the flow needs (a band per Var, one low node per condition, an OR gate per OR group),
// the flow block (Var pins in, used signals out), the flows that need it; the three columns share one middle line.
// The panel on the right holds the findings or what is selected, then IN WORDS and LOGIC. Blue only marks what is selected.

type FrOrSet = GrafcetStudioFlowRelations.OrSet;
type FrCondition = GrafcetStudioFlowRelations.Condition;
type FrSetBox = GrafcetStudioFlowRelations.SetBox;

/** Key of an OR gate on screen: Var, case ('' for Interlock, which ignores cases) and OrGroup. */
function frGateKey(v: string, kase: string, group: string): string {
  return [v, v === 'Interlock' ? '' : kase, group].map(s => String(s || '').trim().toLowerCase()).join('|');
}

function frPickIsGate(v: string, kase: string, group: string): boolean {
  const pick = frState ? frState.pick : null;
  return !!pick && pick.kind === 'gate' && frGateKey(pick.var, pick.case, pick.group) === frGateKey(v, kase, group);
}

function frPickIsCond(row: number, v: string): boolean {
  const pick = frState ? frState.pick : null;
  return !!pick && pick.kind === 'cond' && pick.row === row && pick.var === v;
}

/** Cases the title toggle offers for this flow: the normal case, then every case its Start uses. */
function frFlowCases(model: FrModel, view: FrView): string[] {
  const list = [model.normalCase];
  view.start.forEach(g => { if (!list.some(c => frSame(c, g.case))) list.push(g.case); });
  return list;
}

/** The case shown in the START band: the one picked in the title when this flow has it, else the normal case. */
function frShownCase(model: FrModel, view: FrView): string {
  const want = frState ? frState.caseView : '';
  return frFlowCases(model, view).find(c => frSame(c, want)) || model.normalCase;
}

/** Where a Relations row sits in this flow's view: its condition, its OR set and the case it is drawn under. */
function frFindCond(view: FrView, row: number, v?: FrVar): { cond: FrCondition; set: FrOrSet; var: FrVar; case: string } | null {
  if (!v || v === 'Start') {
    for (const g of view.start) for (const set of g.sets) {
      const cond = set.conditions.find(c => c.row === row);
      if (cond) return { cond, set, var: 'Start', case: g.case };
    }
  }
  if (!v || v === 'Interlock') {
    for (const set of view.interlock) {
      const cond = set.conditions.find(c => c.row === row);
      if (cond) return { cond, set, var: 'Interlock', case: '' };
    }
  }
  if (!v || v === 'Wait') {
    for (const w of view.waits) for (const set of w.sets) {
      const cond = set.conditions.find(c => c.row === row);
      if (cond) return { cond, set, var: 'Wait', case: String(w.step) };
    }
  }
  return null;
}

/** The sets of one Var: the Start case, every Interlock, or the wait point (kase = its step). */
function frSetsOf(view: FrView, v: FrVar, kase: string): FrOrSet[] {
  if (v === 'Start') return (view.start.find(g => frSame(g.case, kase)) || { sets: [] as FrOrSet[] }).sets;
  if (v === 'Wait') return (view.waits.find(w => String(w.step) === String(kase)) || { sets: [] as FrOrSet[] }).sets;
  return view.interlock;
}

function frFindGate(view: FrView, v: FrVar, kase: string, group: string): FrOrSet | null {
  const sets = frSetsOf(view, v, kase);
  return sets.find(s => s.conditions.length > 1 && frSame(s.group, group)) || null;
}

function frCondName(c: FrCondition): string {
  return (c.on ? '' : 'NOT ') + (c.external ? c.signal : c.source + '.' + c.signal);
}

/** One condition: a low node (source chip + signal); the dot on its right is where its wire starts. */
function frNodeHtml(c: FrCondition, v: FrVar): string {
  const issue = frRowsIssue([c.row]);
  const chip = c.external ? '<span class="fr-chip fr-chip-ext">EXT</span>' : `<span class="fr-chip">${esc(c.source)}</span>`;
  const n = c.external ? 0 : FR.stepOfSignal(c.signal);
  const stepLabel = n ? frStepLabel(c.source, n) : '';
  const address = n ? FR.stepDoneAddress(frStepsOf(c.source), n) : '';
  const tip = [c.phrase + (stepLabel ? ' (' + stepLabel + ')' : ''), address && 'Address: ' + address, c.signalComment, c.comment, (c.orGroup ? 'OrGroup ' + c.orGroup + ' · ' : '') + 'Relations row ' + c.row, issue ? issue.message : '']
    .filter(Boolean).join('\n');
  return `<button class="fr-node${frPickIsCond(c.row, v) ? ' sel' : ''}${issue ? ' fr-node-' + issue.severity : ''}" data-action="pick-cond" data-row="${c.row}" data-var="${v}" title="${frAttr(tip)}">
      ${chip}${c.on ? '' : '<span class="fr-not">NOT</span>'}<span class="fr-node-sig">${esc(c.signal)}${stepLabel ? ` <span class="fr-node-step">${esc(stepLabel)}</span>` : ''}</span>${issue ? `<span class="fr-node-mark">${issue.severity === 'error' ? '⛔' : '⚠'}</span>` : ''}
      <i class="fr-port"></i></button>`;
}

/** An OR set: a row standing alone, or the rows of one OR group with their gate. pin: the block pin its wire goes to. */
function frSetHtml(set: FrOrSet, v: FrVar, kase: string, pin?: string): string {
  const nodes = `<div class="fr-nset-nodes">${set.conditions.map(c => frNodeHtml(c, v)).join('')}</div>`;
  const where = `data-var="${v}" data-pin="${frAttr(pin || v)}"`;
  if (set.conditions.length < 2) return `<div class="fr-nset" ${where}>${nodes}</div>`;
  return `<div class="fr-nset fr-nset-or" ${where}>${nodes}
      <button class="fr-gate${frPickIsGate(v, kase, set.group) ? ' sel' : ''}" data-action="pick-gate" data-var="${v}" data-case="${frAttr(kase)}" data-group="${frAttr(set.group)}"
        title="${frAttr('OR group ' + set.group + ': any one of these is enough')}">OR</button></div>`;
}

/** "T1, T2 and T3 are all done". */
function frBoxText(box: FrSetBox): string {
  const conditions = box.sets.map(s => s.conditions[0]);
  const names = conditions.map(c => c.source);
  return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] + ' ' + FR.predicate(false, conditions[0].signal, conditions[0].on, names.length);
}

function frPickIsBox(box: FrSetBox, v: FrVar): boolean {
  const pick = frState ? frState.pick : null;
  return !!pick && ((pick.kind === 'box' && pick.var === v && pick.key === box.key)
    || (pick.kind === 'cond' && pick.var === v && box.sets.some(s => s.conditions[0].row === pick.row)));
}

/** A box of the needs column: one OR set, or the same signal of several flows ("T1 T2 T3 Done"), which the panel lists. */
function frBoxHtml(box: FrSetBox, v: FrVar, kase: string): string {
  if (box.sets.length < 2) return frSetHtml(box.sets[0], v, kase);
  const conditions = box.sets.map(s => s.conditions[0]);
  const rows = conditions.map(c => c.row);
  const issue = frRowsIssue(rows);
  const tip = [frBoxText(box), 'Relations rows ' + rows.join(', '), issue ? issue.message : ''].filter(Boolean).join('\n');
  return `<div class="fr-nset" data-var="${v}" data-pin="${v}"><div class="fr-nset-nodes">
      <button class="fr-node fr-node-box${frPickIsBox(box, v) ? ' sel' : ''}${issue ? ' fr-node-' + issue.severity : ''}" data-action="pick-box" data-var="${v}" data-case="${frAttr(kase)}" data-key="${frAttr(box.key)}" title="${frAttr(tip)}">
        <span class="fr-node-srcs">${conditions.map(c => `<span class="fr-chip">${esc(c.source)}</span>`).join('')}</span>${conditions[0].on ? '' : '<span class="fr-not">NOT</span>'}<span class="fr-node-sig">${esc(conditions[0].signal)}</span>${issue ? `<span class="fr-node-mark">${issue.severity === 'error' ? '⛔' : '⚠'}</span>` : ''}
        <i class="fr-port"></i></button></div></div>`;
}

/** One band of the "needs" column: START (the case shown) or INTERLOCK (every case). */
function frBandHtml(model: FrModel, view: FrView, v: FrVar, kase: string): string {
  const editable = !!(frState && frState.sheets);
  const normal = frSame(kase, model.normalCase);
  const sets = v === 'Start' ? (view.start.find(g => frSame(g.case, kase)) || { sets: [] as FrOrSet[] }).sets : view.interlock;
  const none = sets.length ? ''
    : `<div class="fr-band-none">${v === 'Interlock' ? 'No Interlock: nothing stops the flow once started.'
      : !view.start.length ? 'No Start condition: the flow starts as soon as it may run.'
      : `No Start condition in case ${esc(kase)}: only the other cases start it.`}</div>`;
  const note = v === 'Start' && !normal && sets.length
    ? `<div class="fr-band-note">In case <b>${esc(kase)}</b> ${sets.length > 1 ? 'these conditions are' : 'this condition is'} enough. Case ${esc(model.normalCase)} still applies too (see LOGIC).</div>`
    : '';
  const add = editable
    ? `<button class="fr-add" data-action="add-cond" data-var="${v}" data-case="${frAttr(v === 'Start' && !normal ? kase : '')}"
        title="${frAttr('Add a ' + v + ' condition to ' + view.flow.code + (v === 'Start' ? ' (case ' + kase + ')' : ''))}">+ condition</button>` : '';
  return `<section class="fr-band fr-v-${v}">
      <div class="fr-band-title">${v.toUpperCase()} <span>${v === 'Start' ? 'any case is enough' : 'every case'}</span></div>
      ${FR.boxSets(sets).map(b => frBoxHtml(b, v, v === 'Start' ? kase : '')).join('')}${none}${note}${add}
    </section>`;
}

/** One WAIT band per wait point (the flow stops at that step of its diagram) and one band per handshake, in step order like the pins. */
function frWaitBandsHtml(view: FrView): string {
  const editable = !!(frState && frState.sheets);
  const code = view.flow.code;
  const waits = view.waits.map(w => ({ step: w.step, sets: w.sets.filter(s => !s.conditions.some(c => FH.hasRow(frHandshakes, c.row, code))) })).filter(w => w.sets.length);
  const bands = waits.map(function(w) {
    const label = frStepLabel(code, w.step);
    const add = editable
      ? `<button class="fr-add" data-action="add-cond" data-var="Wait" data-step="${w.step}" title="${frAttr('Add a condition ' + code + ' waits for at step ' + w.step)}">+ condition</button>` : '';
    const html = `<section class="fr-band fr-v-Wait">
        <div class="fr-band-title">WAIT · S${w.step}${label ? ' ' + esc(label) : ''} <span>stops at step ${w.step} until</span></div>
        ${w.sets.map(set => frSetHtml(set, 'Wait', String(w.step), 'Wait-' + w.step)).join('')}${add}
      </section>`;
    return { step: w.step, html };
  });
  return bands.concat(frHandshakeBands(view)).sort((a, b) => a.step - b.step).map(b => b.html).join('');
}

/** What can be added to the needs column besides a condition of a band. */
function frNeedsFootHtml(view: FrView): string {
  if (!frState || !frState.sheets) return '';
  const code = view.flow.code;
  return `<button class="fr-add fr-v-Wait" data-action="add-cond" data-var="Wait"
      title="${frAttr('Make ' + code + ' wait at one of its steps, e.g. until another flow has finished a step')}">+ wait point</button>
    <button class="fr-add fr-v-Wait" data-action="add-handshake"
      title="${frAttr(code + ' and another flow pass a part: adds the three Wait rows at once')}">+ handshake</button>`;
}

/** Long flow codes get a smaller font so they fit the block (and still break, at worst, rather than overflow). */
function frCodeSize(code: string): string {
  const length = String(code || '').length;
  return length > 16 ? ' fr-code-xs' : length > 11 ? ' fr-code-sm' : length > 7 ? ' fr-code-md' : '';
}

/** The flow: only as tall as its pins. Start / Interlock in on the left, the signals other flows use out on the right. */
function frBlockHtml(view: FrView): string {
  const code = view.flow.code;
  // Pins in: Start, Interlock, then one per wait point ("S2 Wait for the part") under a WAIT POINTS heading.
  interface FrPinIn { pin: string; v: FrVar; html: string; used: boolean; }
  const ins: FrPinIn[] = [
    { pin: 'Start', v: 'Start', html: 'Start', used: view.start.length > 0 },
    { pin: 'Interlock', v: 'Interlock', html: 'Interlock', used: view.interlock.length > 0 }
  ];
  view.waits.forEach(function(w) {
    const label = frStepLabel(code, w.step);
    ins.push({ pin: 'Wait-' + w.step, v: 'Wait', used: true, html: 'S' + w.step + (label ? ` <span class="fr-bpin-label">${esc(label)}</span>` : '') });
  });
  // The pins out follow the column beside them, handshakes last, so no wire crosses another.
  const passed = (signal: string) => frHandshakes.some(h => frSame(h.giver, code) && frSame(h.ready, signal) || frSame(h.taker, code) && frSame(h.taken, signal));
  const outs = view.outputs.filter(o => !passed(o)).concat(view.outputs.filter(passed));
  const rows: string[] = [];
  for (let i = 0; i < Math.max(ins.length, outs.length); i++) {
    const pin = ins[i];
    const out = outs[i];
    if (i === 2 && view.waits.length) rows.push('<div class="fr-bhead">WAIT POINTS</div>');
    rows.push(`<div class="fr-brow">
        ${pin ? `<span class="fr-bpin fr-v-${pin.v}${pin.used ? '' : ' unused'}"><i class="fr-bdot" data-pin-in="${frAttr(pin.pin)}"></i>${pin.html}</span>` : '<span></span>'}
        ${out ? `<span class="fr-bpin-out">${esc(out)}<i class="fr-bdot fr-bdot-out" data-pin-out="${frAttr(out.toLowerCase())}"></i></span>` : ''}
      </div>`);
  }
  return `<div class="fr-nblock">
      <div class="fr-nblock-head" title="${frAttr(view.flow.task || view.flow.name)}"><b class="fr-nblock-code${frCodeSize(view.flow.code)}">${esc(view.flow.code)}</b>
        ${view.flow.name ? `<span>${esc(view.flow.name)}</span>` : ''}</div>
      ${rows.join('')}
    </div>`;
}

/** "VC Start needs Done": the flows that need this one, one line per signal they use; then one card per handshake. */
function frNeedsHtml(model: FrModel, view: FrView): string {
  const editable = !!(frState && frState.sheets);
  const code = view.flow.code;
  const context = frContextGroup(model);
  const chip = (c: string) => {
    const group = FR.groupOf(model, c);
    const other = context !== null && !frSame(group, context);
    return `<button class="fr-chip fr-chip-link${other ? ' other' : ''}" data-flow="${frAttr(c)}" title="${frAttr('Open ' + c + (other ? '\nIn group ' + (group || '(none)') : ''))}">${esc(c)}</button>`;
  };
  const followers = view.followers
    .map(f => Object.assign({}, f, { links: f.links.filter(l => !FH.hasRow(frHandshakes, l.row, f.code)) }))
    .filter(f => f.links.length);
  const lines = FR.mergeFollowers(followers).map(f => f.links.map(function(l, i) {
    const issue = frRowsIssue(f.linkRows[i]);
    return `<div class="fr-need fr-v-${l.var}${issue ? ' fr-node-' + issue.severity : ''}" data-wire-out="${frAttr(l.signal)}" data-var="${l.var}"
        title="${frAttr('Relations row ' + f.linkRows[i].join(', ') + (issue ? '\n' + issue.message : ''))}">
        ${f.codes.map(chip).join('')}<span class="fr-need-var">${l.var === 'Wait' ? 'Wait S' + l.step : l.var}</span><span class="fr-muted">needs</span>
        ${l.on ? '' : '<span class="fr-not">NOT</span>'}<code>${esc(l.signal)}</code>
        ${l.normal ? '' : `<span class="fr-case-tag">${esc(l.case)}</span>`}
        ${issue ? `<span class="fr-node-mark">${issue.severity === 'error' ? '⛔' : '⚠'}</span>` : ''}
        ${editable ? `<button class="fr-x" data-action="del-cond" data-rows="${f.linkRows[i].join(',')}" data-codes="${frAttr(f.codes.join(','))}"
          title="${frAttr(f.codes.join(', ') + ' no longer ' + (f.codes.length > 1 ? 'need ' : 'needs ') + code + '.' + l.signal)}" aria-label="Remove">✕</button>` : ''}
      </div>`;
  }).join('')).join('');
  return (lines + frHandshakeCardsHtml(view)) || `<div class="fr-band-none">No other flow needs ${esc(code)}.</div>`;
}

/** LOGIC · ALL CASES as HTML, one AND per line: every case, the selected condition or OR group marked. */
function frLogicHtml(view: FrView): string {
  const op = (word: string) => `<b class="fr-lop">${word}</b> `;
  const pick = frState ? frState.pick : null;
  const sets = (list: FrOrSet[], v: FrVar, kase: string, pad: string) => list.map(function(s) {
    const marked = (c: FrCondition) => frPickIsCond(c.row, v) || (!!pick && pick.kind === 'box' && pick.var === v
      && FR.boxSets(list).some(b => b.key === pick.key && b.sets.some(o => o.conditions[0].row === c.row)));
    const inner = s.conditions.map(c => `<span class="fr-lt${marked(c) ? ' hl' : ''}">${esc(frCondName(c))}</span>`).join(' ' + op('OR'));
    if (s.conditions.length < 2) return inner;
    return `<span class="fr-lg${frPickIsGate(v, kase, s.group) ? ' hl' : ''}">${list.length > 1 ? '(' + inner + ')' : inner}</span>`;
  }).join('\n' + pad + op('AND'));
  const code = view.flow.code;
  const head = (v: FrVar, name: string) => `<span class="fr-lvar fr-v-${v}">${esc(code)}.${esc(name)}</span> =\n  `;
  const lines: string[] = [];
  if (view.start.length) {
    const many = view.start.length > 1;
    lines.push(head('Start', 'Start') + view.start.map(g =>
      (many ? `<span class="fr-lcase">[${esc(g.case)}]</span> ` : '') + sets(g.sets, 'Start', g.case, many ? '    ' : '  ')).join('\n  ' + op('OR')));
  }
  if (view.interlock.length) lines.push(head('Interlock', 'Interlock') + sets(view.interlock, 'Interlock', '', '  '));
  view.waits.forEach(w => lines.push(head('Wait', FR.waitName(w.step)) + sets(w.sets, 'Wait', String(w.step), '  ')));
  return lines.join('\n') || '<span class="fr-muted">(no conditions)</span>';
}

/** IN WORDS and LOGIC, under what the right panel shows. */
function frTextsHtml(model: FrModel, view: FrView): string {
  return `<section class="fr-texts"><div class="fr-detail-title">IN WORDS</div>
      <div class="fr-words">${FR.describe(model, view).map(esc).join(' ')}</div>
      <div class="fr-detail-title">LOGIC · ALL CASES</div>
      <pre class="fr-logic">${frLogicHtml(view)}</pre></section>`;
}

function frIssueHtml(model: FrModel, issue: FrIssue, showFlows: boolean): string {
  const icon = issue.severity === 'error' ? '⛔' : issue.severity === 'warning' ? '⚠' : 'ℹ';
  const where = issue.row > 0 ? issue.sheet + ' row ' + issue.row : issue.sheet;
  const flows = showFlows && issue.flows.length ? ' ' + issue.flows.map(code => frFlowPill(model, code)).join('') : '';
  return `<li class="fr-issue fr-sev-${issue.severity}"><span class="fr-issue-icon">${icon}</span>
    <span class="fr-issue-where">${esc(where)}</span><span class="fr-issue-text">${esc(issue.message)}</span>${flows}</li>`;
}

/** A finding in the side panel; one about a condition on screen selects it when clicked. */
function frFindingCardHtml(view: FrView, issue: FrIssue): string {
  const label = issue.severity === 'error' ? 'ERROR' : issue.severity === 'warning' ? 'WARN' : 'NOTE';
  const text = (issue.row > 0 ? issue.sheet + ' row ' + issue.row + ': ' : '') + issue.message;
  const found = issue.sheet === 'Relations' && issue.row > 0 ? frFindCond(view, issue.row) : null;
  const body = `<span class="fr-sev fr-sev-${issue.severity}">${label}</span><span>${esc(text)}</span>`;
  return found
    ? `<button class="fr-finding" data-action="pick-cond" data-row="${issue.row}" data-var="${found.var}" title="Show this condition">${body}</button>`
    : `<div class="fr-finding">${body}</div>`;
}

/** The Relations rows behind the selection, as they are written in the workbook. */
function frExcelRowsHtml(rows: number[]): string {
  const sheet = frState && frState.sheets ? frState.sheets.relations : [];
  const lines = rows.map(function(row) {
    const r = sheet.find(x => x.row === row);
    return r ? `<div>row ${r.row}: ${esc((r.cells || []).map(c => String(c || '').trim()).filter(Boolean).join(' | '))}</div>` : '';
  }).join('');
  return lines ? `<div class="fr-detail-title">IN EXCEL · SHEET RELATIONS</div><div class="fr-excel">${lines}</div>` : '';
}

function frDetailHead(): string {
  return `<div class="fr-detail-head"><span class="fr-detail-title">SELECTED</span><span class="dlg-spacer"></span>
      <button class="fr-x fr-x-on" data-action="unpick" title="Back to the findings (Esc)" aria-label="Back to the findings">✕</button></div>`;
}

/** The selected condition: its fields (editable), its row, Move out of group / Delete. */
function frCondDetailHtml(model: FrModel, view: FrView, row: number, v: FrVar): string {
  const found = frFindCond(view, row, v);
  if (!found) return '';
  const c = found.cond;
  const code = view.flow.code;
  const editable = !!(frState && frState.sheets);
  const inGroup = found.set.conditions.length > 1;
  const option = (value: string, label: string, selected: boolean) => `<option value="${frAttr(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;
  const relation = model.relations.find(r => r.row === row);
  const shared = relation ? relation.targets.filter(t => !frSame(t, code)) : [];
  const step = v === 'Wait' ? Number(found.case) || 0 : 0;
  const waitLabel = step ? frStepLabel(code, step) : '';
  const where = (v === 'Wait'
    ? `Into <span class="fr-v-Wait fr-vtext">${esc(code)}.${esc(FR.waitName(step))}</span>${waitLabel ? ' · ' + esc(waitLabel) : ''}`
    : `Into <span class="fr-v-${v} fr-vtext">${esc(code)}.${v}</span>${v === 'Start' ? ' · case ' + esc(found.case) : ''}`)
    + (inGroup ? ` · <button class="fr-linkbtn" data-action="pick-gate" data-var="${v}" data-case="${frAttr(found.case)}" data-group="${frAttr(found.set.group)}">OR group ${esc(found.set.group)}</button>` : '');
  const n = c.external ? 0 : FR.stepOfSignal(c.signal);
  const address = n ? FR.stepDoneAddress(frStepsOf(c.source), n) : '';
  const meaning = [n ? c.source + ' has finished step ' + n + (frStepLabel(c.source, n) ? ' (' + frStepLabel(c.source, n) + ')' : '') : '', c.signalComment, c.comment]
    .filter(Boolean).map(t => `<div class="fr-muted">${esc(t)}</div>`).join('')
    + (n ? `<div class="fr-muted">Address: <code>${esc(address || 'unknown (step not in the diagram)')}</code></div>` : '');
  let fields = '';
  if (editable) {
    const outputs = model.flowSignals.filter(s => s.varType.toLowerCase() !== 'input');
    const signals = (outputs.length ? outputs : model.flowSignals);
    const stepSignals = v === 'Wait' && !c.external ? frStepSignalOptions(c.source, c.signal) : '';
    const known = signals.some(s => frSame(s.name, c.signal)) || / selected>/.test(stepSignals);
    const groups = frSetsOf(view, v, found.case)
      .map(s => s.group).filter((g, i, all) => g && all.findIndex(o => frSame(o, g)) === i);
    const info = frStepsOf(code);
    const stepField = v !== 'Wait' ? ''
      : info && info.steps.length
        ? `<label><span>Step</span><select id="fr-p-step">${info.steps.map(s => option(String(s.number), 'S' + s.number + (s.label ? ' — ' + s.label : ''), s.number === step)).join('')}
            ${info.steps.some(s => s.number === step) ? '' : option(String(step), 'S' + step + ' (not in the diagram)', true)}</select></label>`
        : `<label><span>Step</span><input id="fr-p-step" type="number" min="1" value="${step}"></label>`;
    fields = `<div class="fr-pform">
        <label><span>Source</span><select id="fr-p-source">${model.flows.filter(f => !frSame(f.code, code)).map(f => option(f.code, f.code + (f.name ? ' — ' + f.name : ''), !c.external && frSame(f.code, c.source))).join('')}
          ${option(GrafcetStudioFlowRelations.EXTERNAL, 'External signal', c.external)}</select></label>
        <label><span>Signal</span><select id="fr-p-signal-flow"${c.external ? ' class="is-hidden"' : ''}>${signals.map(s => option(s.name, s.name + (s.comment ? ' — ' + s.comment : ''), frSame(s.name, c.signal))).join('')}
            ${v === 'Wait' ? `<optgroup id="fr-p-signal-steps" label="Steps it has finished">${stepSignals}</optgroup>` : ''}
            ${!c.external && !known ? option(c.signal, c.signal, true) : ''}</select>
          <input id="fr-p-signal-ext"${c.external ? '' : ' class="is-hidden"'} list="fr-p-signal-names" value="${frAttr(c.external ? c.signal : '')}" placeholder="variable name">
          <datalist id="fr-p-signal-names">${(frState ? frState.signals : []).map(s => `<option value="${frAttr(s.name)}">${esc(s.comment)}</option>`).join('')}</datalist></label>
        ${stepField}
        <label><span>On / Off</span><select id="fr-p-on">${option('ON', 'ON', c.on)}${option('OFF', 'OFF (NOT)', !c.on)}</select></label>
        <label><span>OrGroup</span><input id="fr-p-orgroup" value="${frAttr(c.orGroup)}" list="fr-p-groups" placeholder="blank: AND with the rest">
          <datalist id="fr-p-groups">${groups.map(g => `<option value="${frAttr(g)}">`).join('')}</datalist></label>
        <label><span>Comment</span><input id="fr-p-comment" value="${frAttr(c.comment)}" placeholder="why (optional)"></label>
        ${shared.length ? `<div class="fr-muted">Row ${row} also applies to ${esc(shared.join(', '))}: a change here gives ${esc(code)} a row of its own.</div>` : ''}
        <div class="fr-detail-error" id="fr-p-error" role="alert"></div>
        <button class="btn a" data-action="cond-apply" data-row="${row}">Apply</button>
      </div>`;
  }
  // Part of a box of several flows, or of a handshake: the way back to the whole.
  const box = v === 'Wait' ? undefined : FR.boxSets(frSetsOf(view, v, found.case)).find(b => b.key && b.sets.some(s => s.conditions[0].row === row));
  const shake = frHandshakes.find(h => FH.hasRow([h], row, code));
  const up = box ? `<button class="fr-linkbtn" data-action="pick-box" data-var="${v}" data-case="${frAttr(found.case)}" data-key="${frAttr(box.key)}">‹ All ${box.sets.length} conditions</button>`
    : shake ? `<button class="fr-linkbtn" data-action="pick-handshake" data-key="${frAttr(shake.key)}">‹ Handshake ${esc(shake.giver)} ⇄ ${esc(shake.taker)}</button>` : '';
  return `${frDetailHead()}${up}
    <div class="fr-detail-name">${esc(frCondName(c))}</div>
    <div class="fr-detail-sub">${where}</div>${meaning}
    ${fields}
    ${frExcelRowsHtml([row])}
    ${editable ? `<div class="fr-detail-actions">
      ${c.orGroup ? `<button class="btn" data-action="cond-ungroup" data-row="${row}" title="Clear its OrGroup: it must then hold on its own (AND)">Move out of group</button>` : ''}
      <button class="btn fr-danger" data-action="del-cond" data-rows="${row}" data-codes="${frAttr(code)}" title="${frAttr('Remove this condition from ' + code)}">Delete</button></div>` : ''}`;
}

/** The selected OR gate: its rows, + OR condition, Split into AND / Delete group. */
function frGateDetailHtml(view: FrView, v: FrVar, kase: string, group: string): string {
  const set = frFindGate(view, v, kase, group);
  if (!set) return '';
  const code = view.flow.code;
  const editable = !!(frState && frState.sheets);
  const rows = set.conditions.map(c => c.row);
  return `${frDetailHead()}
    <div class="fr-detail-name">OR group ${esc(set.group)}</div>
    <div class="fr-detail-sub">Into <span class="fr-v-${v} fr-vtext">${esc(code)}.${v === 'Wait' ? esc(FR.waitName(Number(kase) || 0)) : v}</span>${v === 'Start' ? ' · case ' + esc(kase) : ''}</div>
    <div class="fr-muted">One of these is enough:</div>
    <div class="fr-members">${set.conditions.map(c => `<button class="fr-member" data-action="pick-cond" data-row="${c.row}" data-var="${v}">
        <code>${esc(frCondName(c))}</code><span class="fr-muted">${esc(c.signalComment || c.comment)}</span></button>`).join('')}</div>
    ${editable ? `<button class="fr-add fr-v-${v} fr-add-wide" data-action="add-or" data-var="${v}" data-case="${frAttr(v === 'Start' ? kase : '')}" data-step="${v === 'Wait' ? frAttr(kase) : ''}" data-group="${frAttr(set.group)}">+ OR condition</button>` : ''}
    ${frExcelRowsHtml(rows)}
    ${editable ? `<div class="fr-detail-actions">
      <button class="btn" data-action="gate-split" data-var="${v}" data-case="${frAttr(kase)}" data-group="${frAttr(set.group)}" title="Clear the OrGroup of these rows: each must then hold (AND)">Split into AND</button>
      <button class="btn fr-danger" data-action="gate-delete" data-var="${v}" data-case="${frAttr(kase)}" data-group="${frAttr(set.group)}">Delete group</button></div>` : ''}`;
}

/** The selected box of several flows: one line per row. */
function frBoxDetailHtml(view: FrView, v: FrVar, kase: string, key: string): string {
  const box = FR.boxSets(frSetsOf(view, v, kase)).find(b => b.key === key);
  if (!key || !box) return '';
  const code = view.flow.code;
  const editable = !!(frState && frState.sheets);
  const conditions = box.sets.map(s => s.conditions[0]);
  return `${frDetailHead()}
    <div class="fr-detail-name">${esc(frBoxText(box))}</div>
    <div class="fr-detail-sub">Into <span class="fr-v-${v} fr-vtext">${esc(code)}.${v}</span>${v === 'Start' ? ' · case ' + esc(kase) : ''} · all ${conditions.length} must hold (AND)</div>
    <div class="fr-box-rows">${conditions.map(c => `<div class="fr-box-row"><button class="fr-chip fr-chip-link" data-flow="${frAttr(c.source)}" title="Open ${frAttr(c.source)}">${esc(c.source)}</button>
        <code>${c.on ? '' : 'NOT '}${esc(c.signal)}</code><span class="fr-muted">row ${c.row}</span><span class="dlg-spacer"></span>
        <button class="btn" data-action="pick-cond" data-row="${c.row}" data-var="${v}">${editable ? 'Edit' : 'See'}</button>
        ${editable ? `<button class="fr-x fr-x-on" data-action="del-cond" data-rows="${c.row}" data-codes="${frAttr(code)}" title="${frAttr(code + ' no longer needs ' + frCondName(c))}" aria-label="${frAttr('Remove ' + frCondName(c))}">✕</button>` : ''}</div>`).join('')}</div>
    ${frExcelRowsHtml(conditions.map(c => c.row))}`;
}

function frPickedHtml(model: FrModel, view: FrView, pick: FrPick): string {
  switch (pick.kind) {
    case 'cond': return frCondDetailHtml(model, view, pick.row, pick.var);
    case 'gate': return frGateDetailHtml(view, pick.var, pick.case, pick.group);
    case 'box': return frBoxDetailHtml(view, pick.var, pick.case, pick.key);
    case 'handshake': return frHandshakeDetailHtml(view, pick.key);
  }
}

/** The panel on the right: the selection, or this flow's findings when nothing is selected. */
function frDetailHtml(model: FrModel, view: FrView, issues: FrIssue[]): string {
  const pick = frState ? frState.pick : null;
  const picked = pick ? frPickedHtml(model, view, pick) : '';
  if (picked) return picked;
  const own = FR.issuesFor(issues, view.flow.code);
  const others = FR.counts(issues).error - FR.counts(own).error;
  return `<div class="fr-detail-title">FINDINGS · ${esc(view.flow.code)}</div>
    ${own.length ? own.map(i => frFindingCardHtml(view, i)).join('') : '<div class="fr-muted">Nothing to report for this flow.</div>'}
    <div class="fr-muted">Click a condition or an OR gate to ${frState && frState.sheets ? 'edit it' : 'see it'} here.</div>
    ${others > 0 ? `<button class="fr-linkbtn" data-action="findings">⛔ ${others} error${others > 1 ? 's' : ''} in other flows: all findings</button>` : ''}`;
}

function frFlowHtml(model: FrModel, code: string): string {
  const view = FR.flowView(model, code);
  if (!view) return '';
  const flow = view.flow;
  const diagrams = FR.matchDiagrams(model, (project && project.diagrams) || []);
  const diagram = diagrams[flow.code];
  const diagramHtml = diagram
    ? `<button class="btn" data-action="diagram" data-id="${frAttr(diagram.id)}" title="Close this view and open the diagram">Open diagram ${esc(diagram.name)} ↗</button>`
    : `<span class="fr-muted" title="Name the Macro diagram like the flow code, or write its name in the Diagram column of the Flows sheet.">No diagram named “${esc(flow.diagram || flow.code)}”</span>`;
  const kase = frShownCase(model, view);
  const cases = frFlowCases(model, view);
  const toggle = cases.length > 1
    ? `<span class="fr-cases" title="The case the START band shows (LOGIC shows them all)">${cases.map(c =>
        `<button class="fr-case-btn${frSame(c, kase) ? ' on' : ''}" data-action="show-case" data-case="${frAttr(c)}">${esc(c)}</button>`).join('')}</span>` : '';
  const group = FR.groupList(model).length
    ? `<button class="fr-group-chip" data-action="group" data-group="${frAttr(FR.groupOf(model, flow.code))}" title="See the whole group">▦ ${FR.groupOf(model, flow.code) ? esc(FR.groupOf(model, flow.code)) : '<i>no group</i>'}</button>` : '';
  return `<div class="fr-title">${frBackHtml(model)}
      <span class="fr-title-code">${esc(flow.code)}</span><span class="fr-title-name">${esc(flow.name)}</span>${toggle}${group}
      <span class="dlg-spacer"></span>${diagramHtml}
      ${frState && frState.sheets ? `<button class="btn" data-action="edit-flow" title="Name, task, comment, diagram">✎ Edit</button>
        <button class="btn" data-action="remove-flow" title="Remove ${frAttr(flow.code)} and every relation about it">Remove</button>` : ''}
    </div>
    ${flow.task ? `<div class="fr-task">${esc(flow.task)}</div>` : ''}
    <div class="fr-canvas" id="fr-canvas">
      <div class="fr-nchart" id="fr-chart">
        <svg class="fr-wires" id="fr-wires"></svg>
        <div class="fr-ncol fr-ncol-in"><div class="fr-col-title">${esc(flow.code)} NEEDS</div>
          <div class="fr-col-body">${frBandHtml(model, view, 'Start', kase)}${frBandHtml(model, view, 'Interlock', kase)}${frWaitBandsHtml(view)}</div>
          <div class="fr-col-foot">${frNeedsFootHtml(view)}</div></div>
        <div class="fr-ncol fr-ncol-mid">${frBlockHtml(view)}</div>
        <div class="fr-ncol fr-ncol-out"><div class="fr-col-title">NEEDS ${esc(flow.code)}</div>
          <div class="fr-col-body">${frNeedsHtml(model, view)}</div>
          <div class="fr-col-foot">${frState && frState.sheets ? `<button class="fr-add" data-action="add-follower" title="${frAttr('Make another flow wait on a signal of ' + flow.code)}">+ a flow that needs ${esc(flow.code)}</button>` : ''}</div></div>
      </div>
    </div>`;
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
  return `<div class="fr-title">${model ? frBackHtml(model) : ''}<span class="fr-title-text">All findings</span></div>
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
  return `<div class="fr-title">${frBackHtml(model)}<span class="fr-title-text">${info.name ? '▦ ' + esc(title) : esc(title)}</span>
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

/**
 * Node view wires: each condition's dot to its OR gate (rows of one group) or straight to the flow's Var pin (a
 * row standing alone), each gate to the pin, and each used output pin to the flows that need it. Positions are
 * taken inside #fr-chart, which scrolls with the canvas, so scrolling needs no redraw.
 */
function frDrawWires(): void {
  const chart = document.getElementById('fr-chart');
  const svg = document.getElementById('fr-wires');
  if (!chart || !svg) return;
  const box = chart.getBoundingClientRect();
  svg.setAttribute('width', String(chart.scrollWidth));
  svg.setAttribute('height', String(chart.scrollHeight));
  const left = (el: Element) => { const r = el.getBoundingClientRect(); return { x: r.left - box.left, y: r.top - box.top + r.height / 2 }; };
  const right = (el: Element) => { const r = el.getBoundingClientRect(); return { x: r.right - box.left, y: r.top - box.top + r.height / 2 }; };
  const center = (el: Element) => { const r = el.getBoundingClientRect(); return { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2 }; };
  const paths: string[] = [];
  const curve = (a: { x: number; y: number }, b: { x: number; y: number }, cls: string, end: boolean) => {
    const dx = Math.max(12, (b.x - a.x) / 2);
    paths.push(`<path class="fr-wire ${cls}" d="M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}"/>`
      + (end ? `<circle class="fr-wire-end ${cls}" cx="${b.x}" cy="${b.y}" r="3"/>` : ''));
  };
  chart.querySelectorAll<HTMLElement>('.fr-nset').forEach(function(set) {
    const v = set.dataset.var || '';
    const pin = chart.querySelector(`[data-pin-in="${CSS.escape(set.dataset.pin || v)}"]`);
    if (!pin) return;
    const cls = 'fr-v-' + v;
    const gate = set.querySelector('.fr-gate');
    set.querySelectorAll('.fr-port').forEach(port => curve(center(port), gate ? left(gate) : center(pin), cls, !gate));
    if (gate) curve(right(gate), center(pin), cls + (gate.classList.contains('sel') ? ' sel' : ''), true);
  });
  chart.querySelectorAll<HTMLElement>('[data-wire-out]').forEach(function(link) {
    const pin = chart.querySelector(`[data-pin-out="${CSS.escape(String(link.dataset.wireOut || '').toLowerCase())}"]`);
    if (pin) curve(center(pin), left(link), 'fr-v-' + link.dataset.var, true);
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
  else if (action === 'add-cond' && code) {
    state.form = { kind: 'relation', flow: code, side: 'in', var: frVarOf(el), case: el.dataset.case || '', step: Number(el.dataset.step) || undefined };
    frRender();
  }
  else if (action === 'add-or' && code) {
    state.form = { kind: 'relation', flow: code, side: 'in', var: frVarOf(el), case: el.dataset.case || '', orGroup: el.dataset.group || '', step: Number(el.dataset.step) || undefined };
    frRender();
  }
  else if (action === 'cond-apply') frApplyCondition();
  else if (action === 'cond-ungroup' && code) frEditPicked(FR.setOrGroup(sheets, [Number(el.dataset.row) || 0], code, ''), Number(el.dataset.row) || 0);
  else if ((action === 'gate-split' || action === 'gate-delete') && code) {
    const model = frModel();
    const view = model ? FR.flowView(model, code) : null;
    const set = view ? frFindGate(view, frVarOf(el), el.dataset.case || '', el.dataset.group || '') : null;
    if (!set) return;
    const rows = set.conditions.map(c => c.row);
    if (action === 'gate-split') { state.pick = null; frEdit(FR.setOrGroup(sheets, rows, code, '')); }
    else {
      void confirmDialog('Delete OR group ' + set.group, 'Remove these ' + rows.length + ' conditions from ' + code + '? '
        + 'Rows that also apply to other flows keep them. Nothing is written until Save to Excel.', 'Delete', true).then(function(ok) {
        if (!ok || !frState || !frState.sheets) return;
        frState.pick = null;
        frEdit(FR.removeTargets(frState.sheets, rows, [code]));
      });
    }
  }
  else if (action === 'add-follower' && code) { state.form = { kind: 'relation', flow: code, side: 'out', var: 'Start' }; frRender(); }
  else if (action === 'edit-flow' && code) { state.form = { kind: 'flow', flow: code }; frRender(); }
  else if (action === 'edit-groups') { state.form = { kind: 'groups' }; frRender(); }
  else if (action === 'rename-group' && state.group) { state.form = { kind: 'group', group: state.group }; frRender(); }
  else if (action === 'del-cond') {
    const rows = String(el.dataset.rows || '').split(',').map(Number).filter(n => n > 0);
    const codes = String(el.dataset.codes || '').split(',').filter(Boolean);
    if (rows.length && codes.length) {
      if (state.pick && state.pick.kind === 'cond' && rows.indexOf(state.pick.row) >= 0) state.pick = null;
      frEdit(FR.removeTargets(sheets, rows, codes));
    }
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

/**
 * An edit of the selected condition: a row shared with other flows is split (editCondition), and the condition then
 * lives on the new row (the last one), so the selection follows it.
 */
function frEditPicked(next: FrSheets, row: number): void {
  const state = frState;
  if (!state || !state.sheets) return;
  const added = next.relations.length > state.sheets.relations.length ? next.relations[next.relations.length - 1].row : 0;
  if (added && state.pick && state.pick.kind === 'cond' && state.pick.row === row) state.pick = { kind: 'cond', row: added, var: state.pick.var };
  frEdit(next);
}

/** Apply in the right panel: writes the fields of the selected condition into the draft. */
function frApplyCondition(): void {
  const state = frState;
  const pick = state ? state.pick : null;
  if (!state || !state.sheets || !pick || pick.kind !== 'cond' || !state.selected) return;
  const source = frField('fr-p-source');
  const external = source === GrafcetStudioFlowRelations.EXTERNAL;
  const signal = frField(external ? 'fr-p-signal-ext' : 'fr-p-signal-flow');
  if (!source || !signal) {
    const error = document.getElementById('fr-p-error');
    if (error) error.textContent = external ? 'Name the external signal (a variable of the workbook).' : 'Choose a source and a signal.';
    return;
  }
  const step = pick.var === 'Wait' ? Number(frField('fr-p-step')) : undefined;
  if (step !== undefined && !(Number.isInteger(step) && step > 0)) {
    const error = document.getElementById('fr-p-error');
    if (error) error.textContent = 'Give the step that waits (a step number such as 2).';
    return;
  }
  frEditPicked(FR.editCondition(state.sheets, pick.row, state.selected, {
    source, signal, on: frField('fr-p-on') !== 'OFF', orGroup: frField('fr-p-orgroup'), comment: frField('fr-p-comment'), step
  }), pick.row);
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
  } else if (form.kind === 'handshake') {
    ({ title, body } = frHandshakeFormHtml(model, form));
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
      <div class="fr-form-error" id="fr-f-error" role="alert"></div>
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
  const preset = String(form.case || '');
  const caseSelect = `<label class="fr-row${form.var === 'Wait' ? ' is-hidden' : ''}" id="fr-f-caserow"><span>Case</span><select id="fr-f-case">${option('', normal + ' (normal)', !cases.some(c => frSame(c.name, preset)))}
      ${cases.map(c => option(c.name, c.name, frSame(c.name, preset))).join('')}${option('*new', 'New case…')}</select>
      <input id="fr-f-newcase" class="is-hidden" placeholder="case name"></label>`;
  const outputs = model.flowSignals.filter(s => s.varType.toLowerCase() !== 'input');
  const flowSignals = (outputs.length ? outputs : model.flowSignals).map(s => option(s.name, s.name + (s.comment ? ' — ' + s.comment : ''), s.name === 'Done')).join('');
  // Steps a flow has finished (S2.Done) are offered for Wait: of the source picked (side in) or of this flow (side out).
  const stepSource = form.side === 'out' ? code : (others.length ? others[0].code : '');
  const stepSignals = `<optgroup id="fr-f-signal-steps" label="Steps it has finished">${form.var === 'Wait' && stepSource ? frStepSignalOptions(stepSource, '') : ''}</optgroup>`;
  const signalFields = `<select id="fr-f-signal-flow">${flowSignals}${stepSignals}</select>
      <input id="fr-f-signal-ext" class="is-hidden" list="fr-signal-names" placeholder="variable name, e.g. Auto_Mode">
      <datalist id="fr-signal-names">${state.signals.map(s => `<option value="${frAttr(s.name)}">${esc(s.comment)}</option>`).join('')}</datalist>`;
  const onOff = `<select id="fr-f-on">${option('ON', 'ON', true)}${option('OFF', 'OFF')}</select>`;
  const ownSteps = form.side === 'in' ? frStepsOf(code) : null;
  const stepRow = `<label class="fr-row${form.var === 'Wait' ? '' : ' is-hidden'}" id="fr-f-steprow"><span>Step</span>
      <input id="fr-f-step" type="number" min="1" value="${form.step || ''}" list="fr-f-step-list"
        placeholder="${frAttr(form.side === 'in' ? 'step of ' + code + ' that waits' : 'step of the waiting flow(s)')}">
      <datalist id="fr-f-step-list">${(ownSteps ? ownSteps.steps : []).map(s => `<option value="${s.number}">${esc('S' + s.number + (s.label ? ' — ' + s.label : ''))}</option>`).join('')}</datalist>
      <span class="fr-muted">${form.side === 'in' ? 'waits here' : 'they wait here'}</span></label>`;
  const vars = `<select id="fr-f-var">${GrafcetStudioFlowRelations.VARS.map(v => option(v, v, v === form.var)).join('')}</select>`;
  const checks = (name: string, list: typeof others, checked: string[]) => list.length
    ? `<div class="fr-checks">${list.map(f => `<label title="${frAttr(f.name)}"><input type="checkbox" name="${name}" value="${frAttr(f.code)}"${checked.indexOf(f.code) >= 0 ? ' checked' : ''}>${esc(f.code)}</label>`).join('')}</div>`
    : '<span class="fr-muted">No other flow.</span>';
  const comment = `<label class="fr-row"><span>Comment</span><input id="fr-f-comment" placeholder="why (optional)"></label>`
    + `<label class="fr-row"><span>OrGroup</span><input id="fr-f-orgroup" value="${frAttr(form.orGroup || '')}" placeholder="blank: AND with the rest; e.g. G1: OR with the other G1 rows"></label>`;
  const help = '<p class="fr-muted">Start: may begin (any one case is enough). Interlock: may run only while it holds (every case). '
    + 'Wait: stops at the step until it holds, e.g. another flow has finished a step (S2.Done). '
    + 'Rows with the same OrGroup, for the same flow, Var and case (or step), OR together.</p>';
  if (form.side === 'in') {
    return {
      title: `${form.var} condition of ${code}`,
      body: `<label class="fr-row"><span>${esc(code)}</span>${vars}<span>when</span></label>
        <label class="fr-row"><span>Source</span><select id="fr-f-source" data-focus>${others.map(f => option(f.code, f.code + (f.name ? ' — ' + f.name : ''))).join('')}
          ${option(GrafcetStudioFlowRelations.EXTERNAL, 'External signal (sensor, HMI, mode…)', !others.length)}</select></label>
        <label class="fr-row"><span>Signal</span>${signalFields}<span>is</span>${onOff}</label>
        ${stepRow}${caseSelect}
        <div class="fr-row"><span>Also for</span>${checks('fr-target', others, [])}</div>
        ${comment}${help}`
    };
  }
  return {
    title: `A flow that waits on ${code}`,
    body: `<div class="fr-row"><span>Flows</span>${checks('fr-target', others, [])}</div>
      <label class="fr-row"><span>get</span>${vars}<span>when ${esc(code)}.</span><select id="fr-f-signal-flow" data-focus>${flowSignals}${stepSignals}</select><span>is</span>${onOff}</label>
      ${stepRow}${caseSelect}${comment}${help}`
  };
}

/** Shows the field that fits: a flow signal or an external variable name; a name box for a new case. */
function frOnFormChange(event: Event): void {
  const target = event.target as HTMLElement;
  if (frState && frState.form && frState.form.kind === 'handshake') { frOnHandshakeFormChange(frState.form, target as HTMLInputElement); return; }
  if (target.id === 'fr-f-source' || target.id === 'fr-p-source') {
    const prefix = target.id === 'fr-p-source' ? 'fr-p-' : 'fr-f-';
    const external = frField(prefix + 'source') === GrafcetStudioFlowRelations.EXTERNAL;
    document.getElementById(prefix + 'signal-flow')?.classList.toggle('is-hidden', external);
    document.getElementById(prefix + 'signal-ext')?.classList.toggle('is-hidden', !external);
    frRefreshStepFields(prefix);
  } else if (target.id === 'fr-f-var') {
    frRefreshStepFields('fr-f-');
  } else if (target.id === 'fr-f-case') {
    const input = document.getElementById('fr-f-newcase');
    input?.classList.toggle('is-hidden', frField('fr-f-case') !== '*new');
    if (input && frField('fr-f-case') === '*new') input.focus();
  }
}

/** Wait shows Step and the S<n>.Done signals of the source, and hides Case (a wait point ignores cases). */
function frRefreshStepFields(prefix: string): void {
  const form = frState ? frState.form : null;
  const panel = prefix === 'fr-p-';
  const isWait = panel || frField('fr-f-var') === 'Wait';
  const source = panel || (form && form.kind === 'relation' && form.side === 'in') ? frField(prefix + 'source')
    : form && form.kind === 'relation' ? form.flow : '';
  const group = document.getElementById(prefix + 'signal-steps');
  if (group) group.innerHTML = isWait && source && source !== GrafcetStudioFlowRelations.EXTERNAL ? frStepSignalOptions(source, '') : '';
  if (panel) return;
  document.getElementById('fr-f-steprow')?.classList.toggle('is-hidden', !isWait);
  document.getElementById('fr-f-caserow')?.classList.toggle('is-hidden', isWait);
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
  } else if (form.kind === 'handshake') {
    frSubmitHandshake(state, sheets, form);
  } else {
    const caseChoice = frField('fr-f-case');
    const caseName = caseChoice === '*new' ? frField('fr-f-newcase') : caseChoice;
    if (caseChoice === '*new' && !caseName) { frFormError('Give the new case a name.'); return; }
    const varName = frField('fr-f-var') as FrVar;
    const step = Number(frField('fr-f-step'));
    if (varName === 'Wait' && !(Number.isInteger(step) && step > 0)) {
      frFormError('Give the step that waits (a step number such as 2).');
      return;
    }
    const fields: GrafcetStudioFlowRelations.RelationFields = {
      case: caseName, source: form.flow, signal: frField('fr-f-signal-flow'), on: frField('fr-f-on') !== 'OFF',
      targets: frChecked('fr-target'), var: varName, comment: frField('fr-f-comment'), orGroup: frField('fr-f-orgroup'),
      step: varName === 'Wait' ? step : undefined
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
