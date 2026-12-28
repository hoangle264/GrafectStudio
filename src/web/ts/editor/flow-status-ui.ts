"use strict";

// Flow status table (docs/DESIGN_PLC_MONITOR.md): right of the canvas while the PLC monitor is on, one row per flow:
// running steps (or the done ones, by "Hiện step"), how long they stand, what they wait for. A click opens the diagram,
// which then follows those steps. Reads the state of plc-monitor-ui.ts (`pm`); the logic is flow-status.ts.

type FsStep = GrafcetStudioProject.Step;
type FsConnection = GrafcetStudioProject.Connection;
type FsDiagramData = { steps?: FsStep[]; transitions?: GrafcetStudioProject.Transition[]; connections?: FsConnection[]; parallels?: GraphUtilsParallelBar[] };
type FsPart = 'origin' | 'auto';
interface FsRow { status: GrafcetStudioFlowStatus.FlowStatus; text: string; missing: GrafcetStudioFlowStatus.Missing | null; }
/** `constants`: values of the project's constants, less the names that are variables of the flow. */
interface FsWaits { builtAt: number; constants: Map<string, number>; variables: GrafcetStudioFlowStatus.Variable[]; byStep: Record<string, GrafcetStudioFlowStatus.StepWait>; }

declare let dragging: boolean;
declare let panning: boolean;
declare let connecting: boolean;
declare let resizingBar: unknown;
declare function selectEl(id: string | null, type: string | null, e?: MouseEvent, keepPanel?: boolean): void;

const FS = GrafcetStudioFlowStatus;
const FS_COLLAPSED_KEY = 'gf2-flow-status-collapsed';
/** Parts of the table the user closed: "origin", "auto" or both. */
const FS_CLOSED_KEY = 'gf2-flow-status-closed-parts';
const FS_PARTS: [FsPart, string][] = [['origin', 'Origin'], ['auto', 'Auto']];
const FS_TICK_MS = 200;
const FS_READING = 'Đang đọc điều kiện…';
/** Conditions are read from the diagram again after this long, so an edit shows without a reconnect. */
const FS_WAITS_MS = 3000;
const FS_LIBRARY_REQUEST = 'plc-monitor-library-';
/** Following: below this zoom a step is hard to read, so opening a flow from the table zooms in to FS_OPEN_SCALE. */
const FS_READABLE_SCALE = 1.2;
const FS_OPEN_SCALE = 1.4;
const FS_FOLLOW_MS = 250;
const FS_ACTION_W = 140;

const fs = {
  clocks: {} as Record<string, GrafcetStudioFlowStatus.FlowClock>,
  rows: {} as Record<string, FsRow>,
  steps: {} as Record<string, FsStep[]>,
  waits: {} as Record<string, FsWaits>,
  /** Tags of the conditions of flows that stood too long; kept until disconnect, so the watch list settles. */
  tags: new Set<string>(),
  library: null as GrafcetStudioDeviceLibrary.FileLibrary | null,
  libraryRequest: '',
  /** Callers of flowStatusFreshLibrary still waiting. */
  libraryWaiters: [] as (() => void)[],
  /** Time shown while the connection is lost. */
  frozenAt: 0,
  timer: 0,
  layout: '',
  slowKey: '',
  follow: true,
  followKey: '',
  /** Zoom the user wants while following; a wide AND-split may need less. */
  wantedScale: 0,
  setScale: 0,
  animation: 0
};

/** The flows as "Hiện step" reads them: running or done steps (Numeric has no Done, so always its running step). */
function fsPlan(): GrafcetStudioPlcMonitor.DiagramWatch[] {
  const known = new Set((project.diagrams || []).map(d => d.id));
  return (pm.plan ? pm.plan.diagrams : [])
    .map(d => (pm.openWatch && pm.openWatch.diagramId === d.diagramId ? pm.openWatch : d))
    .filter(d => known.has(d.diagramId) && (d.steps.length > 0 || !!d.reason) && !fsExcluded(d.diagramId));
}

/** No step of the flow has a value: not received yet, or why it cannot be read. */
function fsUnreadText(watch: PmDiagramWatch): string {
  const bad = pm.readings[watch.steps[0].tag];
  return bad ? 'Chưa đọc được ' + watch.steps[0].tag + (bad.error ? ': ' + bad.error : '') : 'Chờ giá trị…';
}

/** Excluded from code generation = not in the PLC: no row. */
function fsExcluded(id: string): boolean {
  const api = pmApi();
  return !!api && api.isExcludedFromCodegen((project.diagrams || []).find(d => d.id === id) as GrafcetStudioProject.DiagramMeta | undefined);
}

function fsStepsOf(id: string): FsStep[] {
  if (id === activeDiagramId) return pmStepsOf(id);
  return fs.steps[id] || (fs.steps[id] = pmStepsOf(id));
}

function fsNow(): number { return pmIsConnected() ? Date.now() : fs.frozenAt || Date.now(); }

function fsLimitMs(id: string): number {
  const settings = pmSettings();
  const own = Number(settings.slowByFlow[id]);
  return (own > 0 ? own : settings.slowSec) * 1000;
}

/** Steps the user set to "Mảnh" (waiting) in the flow timeline, and the initial steps unless set otherwise. */
function fsIsWaiting(id: string, step: FsStep): boolean {
  const own = (pmSettings().thinSteps[id] || {})[step.id];
  return own === undefined ? !!step.initial : own;
}

function fsWaitingIds(id: string): string[] { return fsStepsOf(id).filter(s => fsIsWaiting(id, s)).map(s => s.id); }

function fsUnitOf(id: string): GrafcetStudioProject.Unit | undefined {
  const diagram = (project.diagrams || []).find(d => d.id === id);
  return diagram ? (project.units || []).find(u => u.id === diagram.unitId) : undefined;
}

/** Part of the table a flow belongs to; as in code generation, every mode but Origin counts as Auto. */
function fsPartOf(id: string): FsPart {
  const diagram = (project.diagrams || []).find(d => d.id === id);
  return String((diagram && diagram.mode) || '').trim().toLowerCase() === 'origin' ? 'origin' : 'auto';
}

/** The flows in the order of the project: by unit, project order inside a unit. */
function fsSortedPlan(): PmDiagramWatch[] {
  const order = (project.units || []).map(u => u.id as string | undefined);
  const rank = new Map(fsPlan().map(d => {
    const unit = fsUnitOf(d.diagramId);
    return [d, unit ? order.indexOf(unit.id) : order.length] as [PmDiagramWatch, number];
  }));
  return Array.from(rank.keys()).sort((a, b) => rank.get(a)! - rank.get(b)!);
}

function fsStepName(id: string, stepId: string): string {
  const step = fsStepsOf(id).find(s => s.id === stepId);
  return 'S' + (step ? step.number : '?');
}

// ---- Called by plc-monitor-ui.ts ---------------------------------------------------------------------------

function flowStatusPlanChanged(): void { fs.steps = {}; fs.waits = {}; }

function flowStatusTags(): string[] { return Array.from(fs.tags); }

/** Connect pressed: a new watch, and Devices.json for the done signals of the actions. */
function flowStatusReset(): void {
  fs.clocks = {};
  fs.rows = {};
  fs.tags.clear();
  fs.library = null;
  fs.follow = true;
  fs.followKey = '';
  flowStatusLoadLibrary();
}

/** Asks the host for Devices.json; the answer comes to flowStatusReceiveLibrary. */
function flowStatusLoadLibrary(): void {
  const host = pmHost();
  if (!host || typeof cgGetCodegenAssets !== 'function') return;
  fs.libraryRequest = FS_LIBRARY_REQUEST + Date.now();
  host.postMessage({ type: GrafcetStudioDeviceLibrary.LOAD_MESSAGE, payload: { requestId: fs.libraryRequest, path: cgGetCodegenAssets().deviceLibraryPath } });
}

/** Reads Devices.json again; false when it did not come in time or could not be read. */
function flowStatusFreshLibrary(waitMs: number): Promise<boolean> {
  if (!pmHost()) return Promise.resolve(false);
  return new Promise(resolve => {
    const done = (arrived: boolean): void => {
      window.clearTimeout(timer);
      fs.libraryWaiters = fs.libraryWaiters.filter(w => w !== waiter);
      resolve(arrived && !!fs.library);
    };
    const waiter = (): void => done(true), timer = window.setTimeout(() => done(false), waitMs);
    fs.libraryWaiters.push(waiter);
    flowStatusLoadLibrary();
  });
}

/** True when the answer was for the flow status table (device-library-ui.ts asks first). */
function flowStatusReceiveLibrary(message: { requestId?: string; ok?: boolean; library?: GrafcetStudioDeviceLibrary.FileLibrary | null }): boolean {
  if (!message || !String(message.requestId || '').startsWith(FS_LIBRARY_REQUEST)) return false;
  if (message.requestId === fs.libraryRequest) {
    fs.library = message.ok ? message.library || null : null;
    fs.waits = {};
    if (typeof monitorLibraryChanged === 'function') monitorLibraryChanged();
    fs.libraryWaiters.slice().forEach(waiter => waiter());
  }
  return true;
}

/**
 * Connected (again), or the other step state is shown: how long a step stood while nobody watched is not known, so
 * every clock starts new.
 */
function flowStatusRestart(): void { fs.clocks = {}; fs.frozenAt = 0; }

/** New values, a new state, or a tick: clocks, rows, then the panel. */
function flowStatusUpdate(): void {
  const shown = pm.active && (pmIsConnected() || pm.status.state === 'reconnecting');
  if (shown && !fs.timer) fs.timer = window.setInterval(fsTick, FS_TICK_MS);
  if (!shown && fs.timer) { window.clearInterval(fs.timer); fs.timer = 0; }
  if (!shown) { fs.rows = {}; fs.clocks = {}; fs.frozenAt = 0; }
  else {
    if (!pmIsConnected() && !fs.frozenAt) fs.frozenAt = Date.now();
    const now = fsNow();
    const rows: Record<string, FsRow> = {};
    fsPlan().forEach(watch => { rows[watch.diagramId] = fsRow(watch, now); });
    fs.rows = rows;
  }
  fsRender(shown);
}

/** A step passes the limit without any new value, so the marks on the canvas may change on a tick too. */
function fsTick(): void {
  flowStatusUpdate();
  flowTimelineUpdate();
  if (typeof monitorLiveUpdate === 'function') monitorLiveUpdate();
  const slow = activeDiagramId && fs.rows[activeDiagramId] ? fs.rows[activeDiagramId] : null;
  const key = slow ? slow.status.slowStepIds.join() + '|' + slow.text : '';
  if (key !== fs.slowKey) { fs.slowKey = key; plcMonitorApplyMarks(); }
}

function fsRow(watch: PmDiagramWatch, now: number): FsRow {
  const id = watch.diagramId;
  const unread = (text: string): FsRow => ({ status: { state: 'unread', longest: null, slowStepIds: [] }, text, missing: null });
  if (watch.reason) return unread(watch.reason);
  const reading = GrafcetStudioPlcMonitor.api.readDiagram(watch, pm.readings);
  if (pmIsConnected()) {
    if (reading.unknown.length === watch.steps.length) {
      delete fs.clocks[id];
      return unread(fsUnreadText(watch));
    }
    fs.clocks[id] = FS.trackActive(fs.clocks[id], reading.active, now);
  }
  const clock = fs.clocks[id] || {};
  const status = FS.flowStatus(clock, fsWaitingIds(id), fsLimitMs(id), now);
  if (status.state !== 'slow' || !pmIsConnected()) return { status, text: '', missing: null };
  return Object.assign({ status }, fsMissing(id, status.slowStepIds, Object.keys(clock)));
}

// ---- Waiting conditions ------------------------------------------------------------------------------------

function fsMissing(id: string, slow: string[], active: string[]): { text: string; missing: GrafcetStudioFlowStatus.Missing | null } {
  const waits = fsWaitsOf(id);
  if (!waits) return { text: '', missing: null };
  const read = fsReader(waits);
  const texts: string[] = [];
  const missing: GrafcetStudioFlowStatus.Missing = { waiting: [], signals: [], unread: [] };
  let pending = false;
  slow.forEach(stepId => {
    const wait = waits.byStep[stepId];
    if (!wait) return;
    fsOperandsOf(waits, stepId).forEach(name => {
      const tag = GrafcetStudioPlcMonitor.api.parseStepAddress(FS.resolveTag(name, waits.variables)).tag;
      if (!pm.watched.has(tag)) { fs.tags.add(tag); pmScheduleWatch(); }
      if (!pm.readings[tag]) pending = true;
    });
    const one = FS.missingFor(wait, active, read, other => fsStepName(id, other));
    missing.waiting.push(...one.waiting);
    missing.signals.push(...one.signals);
    missing.unread.push(...one.unread);
    texts.push((slow.length > 1 ? fsStepName(id, stepId) + ': ' : '') + FS.missingText(one, !!fs.library));
  });
  // Tags just asked for: say so instead of calling them unreadable.
  return pending ? { text: FS_READING, missing: null } : { text: texts.join(' · '), missing };
}

/** Names a step waits for that are read from the PLC: constants are known here. */
function fsOperandsOf(waits: FsWaits, stepId: string): string[] {
  return FS.waitOperands(waits.byStep[stepId]).filter(name => !waits.constants.has(name.toLowerCase()));
}

/** Value of a name in a condition: a constant of the project, else what the PLC says. */
function fsReader(waits: FsWaits): (name: string) => number | null {
  return name => waits.constants.get(name.toLowerCase()) ?? FS.readTag(FS.resolveTag(name, waits.variables), pm.readings);
}

/** Conditions and variables exactly as code generation sends them, for one diagram. */
function fsWaitsOf(id: string): FsWaits | null {
  const cached = fs.waits[id];
  if (cached && Date.now() - cached.builtAt < FS_WAITS_MS) return cached;
  const data = (id === activeDiagramId ? state : (loadDiagramData(id) || {}).state) as unknown as FsDiagramData | undefined;
  const api = cgGetPayloadApi();
  if (!data || !api) return null;
  const waits: FsWaits = { builtAt: Date.now(), constants: new Map(), variables: [], byStep: {} };
  try {
    const context = Object.assign(cgBuildPayloadContext(), {
      ensureFlowAddressConfig: undefined,   // reading must not assign addresses
      loadDiagramData: (other: string) => (other === id ? { state: data } : loadDiagramData(other)) as GrafcetStudioProject.StoredDiagramData | null
    });
    waits.variables = api.buildCSharpFlow(context, id).variables as unknown as GrafcetStudioFlowStatus.Variable[];
  } catch (err) {
    console.warn('[flow-status] variables of ' + id + ': ' + (err instanceof Error ? err.message : String(err)));
  }
  waits.constants = GrafcetStudioConstants.numbers(project.constants, waits.variables.map(v => v.label));
  const steps = data.steps || [], connections = data.connections || [], bars = data.parallels || [];
  steps.forEach(step => {
    waits.byStep[step.id] = {
      done: Array.from(new Set((step.actions || []).map(a => FS.completeSignal(a, waits.variables, fs.library)).filter(Boolean))),
      ways: []
    };
  });
  (data.transitions || []).forEach(t => {
    const from = resolveStepsThrough(t.id, 'upstream', connections, steps, bars).map(s => s.id);
    from.forEach(stepId => waits.byStep[stepId].ways.push({ transitionId: t.id, fromStepIds: from, condition: t.condition || '' }));
  });
  fs.waits[id] = waits;
  return waits;
}

function flowStatusWaitText(id: string): string {
  return fs.rows[id] && pmIsConnected() ? fs.rows[id].text : '';
}

// ---- Panel -------------------------------------------------------------------------------------------------

function fsRender(shown: boolean): void {
  const panel = document.getElementById('flow-status');
  if (!panel) return;
  if (panel.classList.contains('is-hidden') === shown) {
    panel.classList.toggle('is-hidden', !shown);
    if (shown) fsApplyCollapsed();
    else {
      fs.layout = '';
      document.getElementById('fs-follow')?.classList.add('is-hidden');
    }
    drawGrid();
  }
  if (!shown) return;
  const flows = fsSortedPlan();

  // The rows are built again only when the list changes: a limit being typed keeps its focus.
  const layout = JSON.stringify(flows.map(d => { const unit = fsUnitOf(d.diagramId); return [d.diagramId, d.name, unit ? unit.id : '', unit ? unit.name : '', fsPartOf(d.diagramId)]; }));
  if (layout !== fs.layout) {
    fs.layout = layout;
    fsBuildRows(flows);
  }
  const done = new Set(flows.filter(d => d.show === 'done').map(d => d.diagramId));
  const live = pmIsConnected();
  const now = fsNow();
  const count = { run: 0, slow: 0, idle: 0, unread: 0 };
  const parts = { origin: { run: 0, slow: 0 }, auto: { run: 0, slow: 0 } };
  document.querySelectorAll<HTMLElement>('#fs-rows .fs-row').forEach(el => {
    const id = el.dataset.id || '';
    const row = fs.rows[id];
    if (!row) return;
    const { status } = row;
    count[status.state]++;
    if (status.state === 'run' || status.state === 'slow') parts[fsPartOf(id)][status.state]++;
    const showsDone = done.has(id);
    el.className = 'fs-row fs-' + status.state + (showsDone ? ' fs-show-done' : '') + (id === activeDiagramId ? ' fs-current' : '') + (live ? '' : ' fs-old');
    const steps = fsStepsOf(id).filter(s => fs.clocks[id] && fs.clocks[id][s.id]);
    const cell = (name: string, text: string) => {
      const target = el.querySelector<HTMLElement>('.fs-' + name);
      if (target && target.textContent !== text) { target.textContent = text; target.title = text; }
    };
    const names = steps.map(s => 'S' + s.number + (s.label ? ' ' + s.label : '')).join(' · ');
    cell('steps', names || (showsDone || status.state === 'unread' ? '' : 'Không có step nào chạy'));
    cell('time', status.longest ? (status.longest.partial ? '≥ ' : '') + FS.durationText(now - status.longest.since) : '–');
    cell('wait', row.text);
  });
  // In the heading of each part, so a closed one still tells that a flow in it stands too long.
  document.querySelectorAll<HTMLElement>('#fs-rows .fs-part').forEach(el => {
    const own = parts[el.dataset.part as FsPart], cell = el.querySelector<HTMLElement>('.fs-part-sum')!;
    const part = live ? [own.run ? own.run + ' đang chạy' : '', own.slow ? own.slow + ' đứng quá lâu' : ''].filter(Boolean).join(' · ') : '';
    if (cell.textContent !== part) cell.textContent = part;
    el.classList.toggle('fs-has-slow', live && own.slow > 0);
  });
  const sum = document.getElementById('fs-sum')!;
  const text = live
    ? count.run + ' đang chạy · ' + count.slow + ' đứng quá lâu · ' + count.idle + ' chờ / chưa chạy' + (count.unread ? ' · ' + count.unread + ' chưa đọc được' : '')
    : 'Mất kết nối, đang thử lại. Giá trị cũ';
  if (sum.textContent !== text) sum.textContent = text;
  const open = document.getElementById('fs-open')!;
  open.classList.toggle('fs-has-slow', live && count.slow > 0);
}

function fsBuildRows(flows: PmDiagramWatch[]): void {
  const settings = pmSettings();
  (document.getElementById('fs-limit') as HTMLInputElement).value = String(settings.slowSec);
  const grouped = new Set(flows.map(d => { const unit = fsUnitOf(d.diagramId); return unit ? unit.id : ''; })).size > 1;
  let last: string | null = null;
  const rowHtml = (d: PmDiagramWatch): string => {
    const unit = fsUnitOf(d.diagramId);
    const unitId = unit ? String(unit.id) : '';
    const head = grouped && unitId !== last ? '<div class="fs-unit">' + esc(unit ? unit.name : 'Không thuộc unit') + '</div>' : '';
    last = unitId;
    return head + '<div class="fs-row" data-id="' + esc2(d.diagramId) + '" tabindex="0" role="button" aria-label="Mở sơ đồ ' + esc2(d.name) + '">'
      + '<span class="fs-dot"></span><span class="fs-name" title="' + esc2(d.name) + '">' + esc(d.name) + '</span><span class="fs-time"></span>'
      + '<input class="fs-own" type="number" min="1" max="99999" value="' + esc2(String(settings.slowByFlow[d.diagramId] || '')) + '" placeholder="' + settings.slowSec
      + '" title="Quá lâu sau (giây), riêng flow này. Để trống: dùng giá trị chung" aria-label="Giới hạn của ' + esc2(d.name) + ' (giây)">'
      + '<span class="fs-steps"></span><span class="fs-wait"></span></div>';
  };
  const closed = fsClosedParts();
  document.getElementById('fs-rows')!.innerHTML = FS_PARTS.map(([part, title]) => {
    const own = flows.filter(d => fsPartOf(d.diagramId) === part);
    last = null;
    return own.length ? '<details class="fs-part fs-part-' + part + '" data-part="' + part + '"' + (closed.indexOf(part) < 0 ? ' open' : '') + '><summary><b>' + title
      + '</b> <span>' + own.length + ' flow</span><span class="fs-part-sum"></span></summary>' + own.map(rowHtml).join('') + '</details>' : '';
  }).join('') || '<div class="fs-empty">Project chưa có flow nào theo dõi được.</div>';
}

function fsClosedParts(): string[] {
  try { return (localStorage.getItem(FS_CLOSED_KEY) || '').split(',').filter(Boolean); } catch (_) { return []; }
}

function fsRememberPart(part: string, open: boolean): void {
  const closed = fsClosedParts().filter(p => p !== part).concat(open ? [] : [part]);
  try { localStorage.setItem(FS_CLOSED_KEY, closed.join(',')); } catch (_) { /* storage unavailable */ }
}

function fsSaveSettings(change: Partial<PmSettings>): void {
  (project as { plcMonitor?: PmSettings }).plcMonitor = { ...pmSettings(), ...change };
  saveProject();
  flowStatusUpdate();
  plcMonitorApplyMarks();
}

function flowStatusSetLimit(value: string): void {
  const seconds = Number(value);
  const input = document.getElementById('fs-limit') as HTMLInputElement;
  if (!(seconds > 0)) { input.value = String(pmSettings().slowSec); return; }
  document.querySelectorAll<HTMLInputElement>('#fs-rows .fs-own').forEach(own => { own.placeholder = String(seconds); });
  fsSaveSettings({ slowSec: seconds });
}

function fsSetOwnLimit(id: string, input: HTMLInputElement): void {
  const slowByFlow = { ...pmSettings().slowByFlow };
  const seconds = Number(input.value);
  if (seconds > 0) slowByFlow[id] = seconds;
  else { delete slowByFlow[id]; input.value = ''; }
  fsSaveSettings({ slowByFlow });
}

function fsApplyCollapsed(): void {
  const panel = document.getElementById('flow-status');
  if (!panel) return;
  let collapsed = false;
  try { collapsed = localStorage.getItem(FS_COLLAPSED_KEY) === '1'; } catch (_) { /* storage unavailable */ }
  panel.classList.toggle('fs-collapsed', collapsed);
}

function flowStatusCollapse(collapsed: boolean): void {
  try { localStorage.setItem(FS_COLLAPSED_KEY, collapsed ? '1' : '0'); } catch (_) { /* storage unavailable */ }
  document.getElementById('flow-status')?.classList.toggle('fs-collapsed', collapsed);
  drawGrid();
}

// ---- Canvas: too long, what is missing, follow -------------------------------------------------------------

function flowStatusApplyToCanvas(): void {
  const button = document.getElementById('fs-follow');
  const id = activeDiagramId || '';
  const row = fs.rows[id];
  const live = pmIsConnected();
  document.querySelectorAll<SVGTextElement>('#el-layer .t-cond.fs-marked').forEach(el => {
    el.textContent = el.textContent;   // drops the marked parts
    el.classList.remove('fs-marked');
  });
  if (button) {
    button.classList.toggle('is-hidden', !live || !row || row.status.state === 'unread');
    button.classList.toggle('fs-on', fs.follow);
    button.setAttribute('aria-pressed', String(fs.follow));
    button.textContent = 'Tự chạy theo step: ' + (fs.follow ? 'bật' : 'tắt');
  }
  if (!live || !row) return;
  row.status.slowStepIds.forEach(stepId => document.getElementById('el-' + stepId)?.classList.add('plc-slow'));
  const waits = row.missing && row.missing.signals.length ? fs.waits[id] : null;
  if (waits) {
    const ways = new Set<string>();
    row.status.slowStepIds.forEach(stepId => (waits.byStep[stepId] ? waits.byStep[stepId].ways : []).forEach(way => ways.add(way.transitionId)));
    ways.forEach(tid => fsMarkCondition(document.querySelector<SVGTextElement>('#el-' + CSS.escape(tid) + ' .t-cond'), row.missing!.signals));
  }
  fsFollow(false);
}

/** Colours the missing signals inside the condition text of a transition. */
function fsMarkCondition(el: SVGTextElement | null, signals: string[]): void {
  if (!el) return;
  const parts = (el.textContent || '').split(/([&|!(),\s^]+)/);
  if (!parts.some(part => signals.indexOf(part) >= 0)) return;
  el.textContent = '';
  el.classList.add('fs-marked');
  parts.forEach(part => {
    if (signals.indexOf(part) < 0) { el.append(part); return; }
    const mark = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
    mark.setAttribute('class', 'fs-miss');
    mark.textContent = part;
    el.append(mark);
  });
}

function flowStatusToggleFollow(): void {
  fs.follow = !fs.follow;
  fsStopAnimation();
  flowStatusApplyToCanvas();
  if (fs.follow) fsFollow(true);
}

/** Table row: opens the diagram at a readable zoom, on its running step. */
function flowStatusOpen(id: string): void {
  if (activeDiagramId !== id) openTab(id);
  fs.follow = true;
  fs.wantedScale = viewScale < FS_READABLE_SCALE ? FS_OPEN_SCALE : viewScale;
  fs.setScale = viewScale;
  flowStatusUpdate();
  flowStatusApplyToCanvas();
  fsFollow(true);
}

/**
 * Flow timeline and Monitoring detail: opens the diagram, selects one step and brings it to the middle; following stops, or
 * the view would leave it. A hidden Properties panel stays hidden: here the drawing is what one wants to see.
 */
function flowStatusShowStep(id: string, stepId: string): void {
  fs.follow = false;
  if (activeDiagramId !== id) openTab(id);
  const step = state.steps.find(s => s.id === stepId);
  if (step) {
    selectEl(stepId, 'step', undefined, true);
    fs.wantedScale = viewScale < FS_READABLE_SCALE ? FS_OPEN_SCALE : viewScale;
    fsCenterOn([step as FsStep]);
  }
  flowStatusApplyToCanvas();
}

/** Moves the view to the running steps when they change (or `force`); zoom and scroll stay the user's in between. */
function fsFollow(force: boolean): void {
  const id = activeDiagramId;
  if (!id || !fs.follow || !pmIsConnected() || dragging || panning || connecting || resizingBar) return;
  const clock = fs.clocks[id];
  const steps = clock ? fsStepsOf(id).filter(s => clock[s.id]) : [];
  const key = id + '|' + steps.map(s => s.id).join();
  if (!steps.length || (!force && key === fs.followKey)) return;
  if (!document.getElementById('canvas-wrap')?.clientWidth) return;
  fs.followKey = key;
  // Another zoom than the last one set here (and no move under way): the user or another diagram chose it.
  if (!fs.wantedScale || (!fs.animation && viewScale !== fs.setScale)) fs.wantedScale = viewScale;
  fsCenterOn(steps);
}

function fsCenterOn(steps: FsStep[]): void {
  const wrap = document.getElementById('canvas-wrap');
  if (!wrap || !wrap.clientWidth) return;
  const xs = steps.map(s => s.x || 0), ys = steps.map(s => s.y || 0);
  const left = Math.min(...xs), width = Math.max(...xs) - left + SW + FS_ACTION_W;
  const top = Math.min(...ys), height = Math.max(...ys) - top + SH;
  const scale = Math.max(.15, Math.min(fs.wantedScale, (wrap.clientWidth - 40) / width, (wrap.clientHeight - 120) / height));
  fsAnimateView(wrap.clientWidth / 2 - (left + width / 2) * scale, wrap.clientHeight * .45 - (top + height / 2) * scale, scale);
}

function fsAnimateView(x: number, y: number, scale: number): void {
  fsStopAnimation();
  const from = { x: viewX, y: viewY, scale: viewScale };
  const started = performance.now();
  const instant = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  fs.setScale = scale;
  const frame = (): void => {
    const t = instant ? 1 : Math.min(1, (performance.now() - started) / FS_FOLLOW_MS);
    const k = 1 - (1 - t) ** 3;
    viewX = from.x + (x - from.x) * k;
    viewY = from.y + (y - from.y) * k;
    viewScale = t === 1 ? scale : from.scale + (scale - from.scale) * k;
    applyView();
    fs.animation = t < 1 ? requestAnimationFrame(frame) : 0;
  };
  frame();
}

function fsStopAnimation(): void {
  if (fs.animation) cancelAnimationFrame(fs.animation);
  fs.animation = 0;
}

/** The user moved the canvas (events.js, project.js): dragging it stops following, zooming only sets the zoom. */
function flowStatusViewMoved(panned: boolean): void {
  fsStopAnimation();
  if (!panned || !fs.follow || !pm.active || !pmIsConnected()) return;
  fs.follow = false;
  flowStatusApplyToCanvas();
}

(function fsInit(): void {
  const rows = document.getElementById('fs-rows');
  if (!rows || typeof rows.addEventListener !== 'function') return;
  const rowOf = (e: Event): string => {
    const target = e.target as HTMLElement;
    const row = target.closest<HTMLElement>('.fs-row');
    return row && !target.closest('input') ? row.dataset.id || '' : '';
  };
  rows.addEventListener('click', e => { const id = rowOf(e); if (id) flowStatusOpen(id); });
  rows.addEventListener('keydown', e => {
    const id = rowOf(e);
    if (!id || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    e.stopPropagation();
    flowStatusOpen(id);
  });
  // "toggle" does not bubble.
  rows.addEventListener('toggle', e => {
    const part = e.target as HTMLDetailsElement;
    if (part.dataset.part) fsRememberPart(part.dataset.part, part.open);
  }, true);
  rows.addEventListener('change', e => {
    const input = e.target as HTMLInputElement;
    const row = input.closest<HTMLElement>('.fs-row');
    if (row && row.dataset.id) fsSetOwnLimit(row.dataset.id, input);
  });
})();
