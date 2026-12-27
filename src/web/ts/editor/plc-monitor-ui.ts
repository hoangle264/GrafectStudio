"use strict";

// PLC Monitor (docs/DESIGN_PLC_MONITOR.md): Tools › PLC Monitor connects to a PLC over OPC UA, read-only, and
// highlights the steps that run. The host reads the tags (Services/PlcMonitor); plc-monitor.ts says which tag
// belongs to which step. Messages: PLC_MONITOR to the host, receivePlcMonitor back.

type PmPlan = GrafcetStudioPlcMonitor.WatchPlan;
type PmDiagramWatch = GrafcetStudioPlcMonitor.DiagramWatch;
type PmReading = GrafcetStudioPlcMonitor.TagReading;
type PmShow = GrafcetStudioPlcMonitor.StepShow;

interface PmCertificate { thumbprint: string; subject: string; notAfter: string; }
interface PmStatusMessage { kind: 'status'; state: string; message: string; securityMode: string; certificate: PmCertificate | null; }
interface PmValuesMessage { kind: 'values'; values: { tag: string; value: unknown; good: boolean; error: string; time?: number }[]; }
type PmMessage = PmStatusMessage | PmValuesMessage;

/** Connection settings kept with the project (no password: that one lives only in the dialog). */
interface PmSettings {
  url: string; security: string; user: string; show: PmShow;
  /** Flow status table: seconds after which a standing step is too long; per diagram id when it differs. */
  slowSec: number;
  slowByFlow: Record<string, number>;
  /** Flow timeline: diagram ids the user chose; undefined: never chosen, the flows of the open unit are shown. */
  timelineFlows?: string[];
  /** Steps drawn thin (true, waiting: never too long) or normal (false), by diagram and step id; others: thin when initial. */
  thinSteps: Record<string, Record<string, boolean>>;
}

const PM_MODAL_ID = 'modal-plc-monitor';
const PM_WATCH_DEBOUNCE_MS = 400;
const PM_SLOW_SEC = 10;
const PM_STEP_CLASSES = ['plc-on', 'plc-done', 'plc-stale', 'plc-unknown', 'plc-slow'];

const pm = {
  status: { kind: 'status', state: 'disconnected', message: '', securityMode: '', certificate: null } as PmStatusMessage,
  readings: {} as Record<string, PmReading>,
  plan: null as PmPlan | null,
  /** The same plan read by Active, whatever "Hiện step" says: the flow status table needs the running steps. */
  flowPlan: null as PmPlan | null,
  /** Tags last sent to the host. */
  watched: new Set<string>(),
  watchTimer: 0 as number,
  /** True from Connect until Disconnect: highlights are drawn only then. */
  active: false,
  /** Watch of the open diagram from its live canvas state (the plan may predate an edit). */
  openWatch: null as PmDiagramWatch | null,
  /** The same, read by Active. */
  openFlowWatch: null as PmDiagramWatch | null
};

function pmHost(): { postMessage(message: unknown): void } | null {
  const host = (window as Window & { chrome?: { webview?: { postMessage?: (message: unknown) => void } } }).chrome;
  const webview = host && host.webview;
  return webview && typeof webview.postMessage === 'function' ? { postMessage: webview.postMessage.bind(webview) } : null;
}

function pmPost(payload: Record<string, unknown>): boolean {
  const host = pmHost();
  if (!host) {
    toast('PLC Monitor needs the desktop app (no host here).', { kind: 'warn' });
    return false;
  }
  host.postMessage({ type: 'PLC_MONITOR', payload });
  return true;
}

function pmApi(): GrafcetStudioPlcMonitor.StepAddressApi | null {
  const api = window.GrafcetStudio && window.GrafcetStudio.codegenPayload;
  return api ? api as unknown as GrafcetStudioPlcMonitor.StepAddressApi : null;
}

/** Steps of a diagram: the live canvas for the open one, the stored data for the others. */
function pmStepsOf(diagramId: string): GrafcetStudioProject.Step[] {
  if (diagramId === activeDiagramId) return (state && state.steps) || [];
  const data = loadDiagramData(diagramId);
  return (data && data.state && data.state.steps) || [];
}

function pmBuildPlan(): PmPlan | null {
  const api = pmApi();
  if (!api) return null;
  const build = (show: PmShow) => GrafcetStudioPlcMonitor.api.buildWatchPlan(project as GrafcetStudioProject.Project, api, pmStepsOf, show);
  const show = pmSettings().show;
  pm.plan = build(show);
  pm.flowPlan = show === 'active' ? pm.plan : build('active');
  flowStatusPlanChanged();
  return pm.plan;
}

function pmSettings(): PmSettings {
  const stored = (project as { plcMonitor?: Partial<PmSettings> }).plcMonitor || {};
  return {
    url: stored.url || 'opc.tcp://192.168.0.10:4840', security: stored.security || 'auto', user: stored.user || '', show: stored.show === 'done' ? 'done' : 'active',
    slowSec: Number(stored.slowSec) > 0 ? Number(stored.slowSec) : PM_SLOW_SEC, slowByFlow: stored.slowByFlow || {},
    timelineFlows: Array.isArray(stored.timelineFlows) ? stored.timelineFlows : undefined, thinSteps: stored.thinSteps || {}
  };
}

function pmIsConnected(): boolean { return pm.status.state === 'connected'; }

// ---- Dialog ------------------------------------------------------------------------------------------------

function showPlcMonitor(): void {
  const settings = pmSettings();
  (document.getElementById('pm-url') as HTMLInputElement).value = settings.url;
  (document.getElementById('pm-security') as HTMLSelectElement).value = settings.security;
  (document.getElementById('pm-user') as HTMLInputElement).value = settings.user;
  (document.getElementById('pm-show') as HTMLSelectElement).value = settings.show;
  pmBuildPlan();
  // Shown first: pmRenderDialog skips a hidden dialog, so the table would keep the values of the last time it was open.
  document.getElementById(PM_MODAL_ID)!.classList.add('show');
  pmRenderDialog();
}

/** Steps shown by Active or by Done. Applies at once, also while connected: the other tags are then watched. */
function pmSetShow(value: string): void {
  (project as { plcMonitor?: PmSettings }).plcMonitor = { ...pmSettings(), show: value === 'done' ? 'done' : 'active' };
  saveProject();
  const plan = pmBuildPlan();
  if (pm.active && plan) pmWatch(plan);
  pmRefresh();
}

/** Sends the plan's tags to the host; values of tags no longer watched are dropped, they would go stale unnoticed. */
function pmWatch(plan: PmPlan): boolean {
  pm.watched = new Set([...plan.tags, ...(pm.flowPlan ? pm.flowPlan.tags : []), ...flowStatusTags(), ...(typeof monitorScreenTags === 'function' ? monitorScreenTags() : [])]);
  Object.keys(pm.readings).forEach(tag => { if (!pm.watched.has(tag)) delete pm.readings[tag]; });
  return pmPost({ action: 'watch', tags: Array.from(pm.watched).sort() });
}

function pmConnect(): void {
  const url = (document.getElementById('pm-url') as HTMLInputElement).value.trim();
  const security = (document.getElementById('pm-security') as HTMLSelectElement).value;
  const user = (document.getElementById('pm-user') as HTMLInputElement).value.trim();
  const password = (document.getElementById('pm-password') as HTMLInputElement).value;
  if (!/^opc\.tcp:\/\//i.test(url)) {
    toast('The address must start with opc.tcp:// (for example opc.tcp://192.168.0.10:4840).', { kind: 'warn' });
    return;
  }
  (project as { plcMonitor?: PmSettings }).plcMonitor = { ...pmSettings(), url, security, user };
  saveProject();
  flowStatusReset();
  if (typeof monitorLiveReset === 'function') monitorLiveReset();
  const plan = pmBuildPlan();
  pm.readings = {};
  pm.active = true;
  if (!pmWatch(plan || { diagrams: [], tags: [] })) { pm.active = false; return; }
  pmPost({ action: 'connect', url, security, user, password });
  pmRefresh();
}

function pmDisconnect(): void {
  pm.active = false;
  pm.readings = {};
  pmPost({ action: 'disconnect' });
  pmRefresh();
}

function pmTrustCertificate(): void {
  const certificate = pm.status.certificate;
  if (!certificate) return;
  pmPost({ action: 'trust', thumbprint: certificate.thumbprint });
}

const PM_STATE_TEXT: Record<string, string> = {
  disconnected: 'Chưa kết nối',
  connecting: 'Đang kết nối…',
  connected: 'Đã kết nối',
  reconnecting: 'Mất kết nối, đang thử lại…',
  untrusted: 'Chưa tin chứng chỉ của PLC',
  error: 'Lỗi'
};

function pmRenderDialog(): void {
  const modal = document.getElementById(PM_MODAL_ID);
  if (!modal || !modal.classList.contains('show')) return;
  const status = pm.status;
  const statusEl = document.getElementById('pm-status')!;
  statusEl.className = 'pm-status pm-' + status.state;
  statusEl.innerHTML = '<span class="pm-dot"></span><b>' + esc(PM_STATE_TEXT[status.state] || status.state) + '</b>'
    + (status.securityMode && pmIsConnected() ? ' <span class="pm-muted">· security ' + esc(status.securityMode) + '</span>' : '')
    + (status.message && !pmIsConnected() ? '<div class="pm-msg">' + esc(status.message) + '</div>' : '');

  const certEl = document.getElementById('pm-cert')!;
  const cert = status.state === 'untrusted' ? status.certificate : null;
  certEl.classList.toggle('is-hidden', !cert);
  if (cert) {
    certEl.innerHTML = '<div>PLC gửi chứng chỉ chưa được tin. Kiểm tra đúng PLC của bạn rồi bấm <b>Tin PLC này</b>. App sẽ nhớ chứng chỉ này.</div>'
      + '<div class="pm-muted">' + esc(cert.subject) + ' · hết hạn ' + esc(cert.notAfter) + '</div>'
      + '<div class="pm-mono">' + esc(cert.thumbprint.replace(/(..)(?=.)/g, '$1:')) + '</div>'
      + '<button class="btn a" onclick="pmTrustCertificate()">Tin PLC này</button>';
  }

  const busy = status.state === 'connecting' || status.state === 'reconnecting';
  (document.getElementById('pm-connect') as HTMLButtonElement).disabled = busy;
  (document.getElementById('pm-disconnect') as HTMLButtonElement).disabled = !pm.active;
  document.getElementById('pm-warn')!.innerHTML = pmWarningsHtml();
  document.getElementById('pm-table')!.innerHTML = pmTableHtml();
}

const PM_MODE_TEXT: Record<string, string> = { word: 'Word', numeric: 'Numeric', bool: 'Bool' };
const PM_SHOW_TEXT: Record<PmShow, string> = { active: 'đang chạy', done: 'đã xong' };
const PM_DASH = '<span class="pm-muted">—</span>';

function pmMarks(): ReturnType<typeof GrafcetStudioPlcMonitor.api.changedSinceMarked> | null {
  if (!pm.plan) return null;
  const baseline = project.loadedBaseline;
  return GrafcetStudioPlcMonitor.api.changedSinceMarked(pm.plan, baseline ? baseline.stepSignatures : null);
}

/** One line: how many diagrams, how many cannot be watched, how many changed / never marked (names in the tooltip). */
function pmWarningsHtml(): string {
  const plan = pm.plan;
  if (!plan || !plan.diagrams.length) return '';
  const marks = pmMarks()!;
  const names = (list: PmDiagramWatch[]) => esc2(list.map(d => d.name).join(', '));
  const blocked = plan.diagrams.filter(d => d.reason);
  const parts = [plan.diagrams.length + ' sơ đồ'];
  if (blocked.length) parts.push('<span title="' + names(blocked) + '">' + blocked.length + ' không theo dõi được</span>');
  if (marks.changed.length) {
    parts.push('<span class="pm-warn-text" title="Đã đổi step sau lần Đánh dấu đã nạp, có thể khác chương trình trong PLC: '
      + names(marks.changed) + '">⚠ ' + marks.changed.length + ' đã đổi sau lần nạp</span>');
  }
  if (marks.unmarked.length) {
    parts.push('<span title="Chưa Đánh dấu đã nạp, không kiểm tra được sơ đồ có khớp PLC không: ' + names(marks.unmarked) + '">'
      + marks.unmarked.length + ' chưa đánh dấu đã nạp</span>');
  }
  return parts.join('<span class="pm-sep">·</span>');
}

function pmTableHtml(): string {
  const plan = pm.plan;
  if (!plan || !plan.diagrams.length) return '<div class="pm-muted pm-empty">Project chưa có sơ đồ.</div>';
  const marks = pmMarks()!;
  const changed = new Set(marks.changed.map(d => d.diagramId));
  const show = pmSettings().show;
  const rows = plan.diagrams.map(d => {
    const name = esc(d.name) + (changed.has(d.diagramId) ? '<span class="pm-badge" title="Đã đổi step sau lần Đánh dấu đã nạp">đã đổi</span>' : '');
    const mode = esc(PM_MODE_TEXT[d.mode] || d.mode);
    const cls = d.diagramId === activeDiagramId ? ' class="pm-current"' : '';
    if (d.reason || !d.steps.length) {
      const reason = d.reason || 'Không có step';
      return '<tr' + cls + '><td>' + name + '</td><td>' + mode + '</td><td colspan="3" class="pm-reason' + (d.reason ? ' pm-bad' : '') + '">' + esc(reason) + '</td></tr>';
    }
    const tags = Array.from(new Set(d.steps.map(s => s.tag)));
    const reading = GrafcetStudioPlcMonitor.api.readDiagram(d, pm.readings);
    const numbers = d.steps.filter(s => reading.active.indexOf(s.stepId) >= 0).map(s => s.number);
    const running = !pmIsConnected() || reading.unknown.length === d.steps.length ? PM_DASH
      : numbers.length ? '<span class="' + (d.show === 'done' ? 'pm-done' : 'pm-running') + '">Step ' + numbers.join(', ') + '</span>'
        + (d.show !== show ? ' <span class="pm-muted" title="Chế độ Numeric không có trạng thái Done, nên hiện step đang chạy">(' + PM_SHOW_TEXT[d.show] + ')</span>' : '') : '<span class="pm-muted">Không</span>';
    return '<tr' + cls + '><td title="' + esc2(d.name) + '">' + name + '</td><td>' + mode + '</td>'
      + '<td class="pm-mono" title="' + esc2(tags.join('\n')) + '">' + tags.map(esc).join('<br>') + '</td>'
      + '<td class="pm-mono">' + tags.map(tag => pmValueHtml(tag)).join('<br>') + '</td><td>' + running + '</td></tr>';
  });
  return '<table class="pm-grid"><colgroup><col style="width:22%"><col style="width:10%"><col style="width:34%"><col style="width:18%"><col style="width:16%"></colgroup>'
    + '<thead><tr><th>Sơ đồ</th><th>Chế độ</th><th>Tag</th><th>Giá trị</th><th>' + (show === 'done' ? 'Đã xong' : 'Đang chạy') + '</th></tr></thead><tbody>'
    + rows.join('') + '</tbody></table>';
}

function pmValueHtml(tag: string): string {
  const reading = pm.readings[tag];
  if (!reading) return pmIsConnected() ? '<span class="pm-muted">chờ…</span>' : PM_DASH;
  if (!reading.good) return '<span class="pm-bad" title="' + esc2(reading.error || '') + '">✕ ' + esc(reading.error || 'bad') + '</span>';
  const value = reading.value;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
    return esc(String(value)) + ' <span class="pm-muted">16#' + value.toString(16).toUpperCase() + '</span>';
  }
  return esc(JSON.stringify(value));
}

// ---- Status bar and canvas -----------------------------------------------------------------------------------

function pmRenderStatusBar(): void {
  const el = document.getElementById('s-plc');
  if (!el) return;
  const state = pm.active ? pm.status.state : 'disconnected';
  el.className = 's-plc pm-' + state;
  el.textContent = 'PLC: ' + (PM_STATE_TEXT[state] || state);
  el.title = pm.status.message || 'PLC Monitor (Tools › PLC Monitor)';
}

/**
 * Draws the highlights of the open diagram (canvas.js calls this after every render). Steps the PLC says run are
 * green (done, when Done is shown: blue); when the connection is lost they turn grey (stale); steps whose tag cannot be read get a dashed outline.
 */
function plcMonitorApplyMarks(): void {
  const banner = document.getElementById('pm-banner');
  const layer = document.getElementById('el-layer');
  if (!layer) return;
  layer.querySelectorAll(PM_STEP_CLASSES.map(cls => '.gf-step.' + cls).join(', '))
    .forEach(el => PM_STEP_CLASSES.forEach(cls => el.classList.remove(cls)));
  if (!pm.active || !activeDiagramId) {
    if (banner) banner.classList.add('is-hidden');
    return;
  }
  const api = pmApi();
  const diagram = (project.diagrams || []).find(d => d.id === activeDiagramId);
  if (!api || !diagram) return;
  const watch = GrafcetStudioPlcMonitor.api.buildWatchPlan(
    { ...(project as GrafcetStudioProject.Project), diagrams: [diagram] } as GrafcetStudioProject.Project, api, pmStepsOf, pmSettings().show).diagrams[0];
  pm.openWatch = watch;
  pm.openFlowWatch = watch.show === 'active' ? watch : GrafcetStudioPlcMonitor.api.buildWatchPlan(
    { ...(project as GrafcetStudioProject.Project), diagrams: [diagram] } as GrafcetStudioProject.Project, api, pmStepsOf, 'active').diagrams[0];
  pmEnsureWatched(watch);
  const reading = GrafcetStudioPlcMonitor.api.readDiagram(watch, pm.readings);
  const live = pmIsConnected();
  const onClass = watch.show === 'done' ? 'plc-done' : 'plc-on';
  reading.active.forEach(id => { const el = document.getElementById('el-' + id); if (el) el.classList.add(live ? onClass : 'plc-stale'); });
  if (live) reading.unknown.forEach(id => { const el = document.getElementById('el-' + id); if (el) el.classList.add('plc-unknown'); });
  if (banner) pmRenderBanner(banner, watch, reading);
  flowStatusApplyToCanvas();
}

function pmRenderBanner(banner: HTMLElement, watch: PmDiagramWatch, reading: GrafcetStudioPlcMonitor.DiagramReading): void {
  let text: string;
  let kind = pm.status.state;
  if (watch.reason) { text = 'PLC: không theo dõi được sơ đồ này. ' + watch.reason; kind = 'error'; }
  else if (!pmIsConnected()) text = 'PLC: ' + (PM_STATE_TEXT[pm.status.state] || pm.status.state) + (reading.active.length ? ' (step xám là giá trị cũ)' : '');
  else {
    const numbers = watch.steps.filter(s => reading.active.indexOf(s.stepId) >= 0).map(s => s.number);
    const bad = watch.steps.filter(s => reading.unknown.indexOf(s.stepId) >= 0);
    const badReading = bad.length ? pm.readings[bad[0].tag] : undefined;
    text = 'PLC: ' + (numbers.length ? PM_SHOW_TEXT[watch.show] + ' step ' + numbers.join(', ') : 'không step nào ' + PM_SHOW_TEXT[watch.show]);
    if (bad.length) text += ' · ' + bad.length + ' step chưa đọc được' + (badReading && badReading.error ? ' (' + bad[0].tag + ': ' + badReading.error + ')' : '');
    const waiting = flowStatusWaitText(watch.diagramId);
    if (waiting) text += ' · ' + waiting;
    const baseline = project.loadedBaseline;
    const marks = GrafcetStudioPlcMonitor.api.changedSinceMarked({ diagrams: [watch], tags: [] }, baseline ? baseline.stepSignatures : null);
    if (marks.changed.length) { text += ' · ⚠ sơ đồ đã đổi sau lần "Đánh dấu đã nạp"'; kind = 'warn'; }
  }
  if (typeof flowEditLocked === 'function' && flowEditLocked()) text += ' · 🔒 đang khóa sửa flow';
  banner.className = 'pm-banner pm-' + kind;
  banner.textContent = text;
  banner.onclick = showPlcMonitor;
}

/** The open diagram may have been edited while watching: its new tags are sent to the host (debounced). */
function pmEnsureWatched(watch: PmDiagramWatch): void {
  if (watch.reason || watch.steps.every(s => pm.watched.has(s.tag))) return;
  pmScheduleWatch();
}

/** Sends the watch list again, once for several changes in a row. */
function pmScheduleWatch(): void {
  if (pm.watchTimer) return;
  pm.watchTimer = window.setTimeout(() => {
    pm.watchTimer = 0;
    if (!pm.active) return;
    const plan = pmBuildPlan();
    if (!plan) return;
    pmWatch(plan);
  }, PM_WATCH_DEBOUNCE_MS);
}

/**
 * "● S3" (Done shown: "✓ S3") on the tab of every diagram with such a step. Only while connected: stale or missing
 * data shows no mark. renderTabs calls this after it rebuilds the tabs. Flows without a tab: the flow status table.
 */
function plcMonitorApplyListMarks(): void {
  document.querySelectorAll('.pm-run').forEach(el => el.remove());
  if (typeof mlBadge === 'function') mlBadge();
  if (!pm.active || !pmIsConnected() || !pm.plan) return;
  const plan: PmPlan = pm.openWatch
    ? { diagrams: pm.plan.diagrams.map(d => d.diagramId === pm.openWatch!.diagramId ? pm.openWatch! : d), tags: pm.plan.tags }
    : pm.plan;
  const running = GrafcetStudioPlcMonitor.api.runningSteps(plan, pm.readings);
  const shown = new Map(plan.diagrams.map(d => [d.diagramId, d.show] as [string, PmShow]));
  const mark = (id: string, numbers: number[]): HTMLElement => {
    const show = shown.get(id) || 'active';
    const el = document.createElement('span');
    el.className = show === 'done' ? 'pm-run pm-run-done' : 'pm-run';
    el.textContent = (show === 'done' ? '✓ ' : '● ') + GrafcetStudioPlcMonitor.api.runningLabel(numbers);
    el.title = 'PLC: ' + PM_SHOW_TEXT[show] + ' ' + numbers.map(n => 'step ' + n).join(', ');
    return el;
  };
  document.querySelectorAll<HTMLElement>('#tabs-bar .tab[data-id]').forEach(tab => {
    const numbers = running[tab.dataset.id || ''];
    const name = tab.querySelector('.tab-name');
    if (numbers && name) name.after(mark(tab.dataset.id || '', numbers));
  });
}

/** Flows cannot be edited from the first contact with the PLC until Disconnect or a failure: a short loss of the connection keeps the lock. */
function pmUpdateFlowLock(): void {
  if (typeof flowLockSet !== 'function') return;
  const waiting = pm.status.state === 'reconnecting' || pm.status.state === 'connecting';
  flowLockSet(pm.active && (pmIsConnected() || (waiting && flowEditLocked())));
}

function pmRefresh(): void {
  pmUpdateFlowLock();
  pmRenderStatusBar();
  flowStatusUpdate();
  flowTimelineUpdate();
  plcMonitorApplyMarks();
  plcMonitorApplyListMarks();
  if (typeof monitorLiveUpdate === 'function') monitorLiveUpdate();
  pmRenderDialog();
}

/** Host → page (WebViewBridgeService.SendPlcMonitorAsync). */
function receivePlcMonitor(message: PmMessage): void {
  if (!message) return;
  if (message.kind === 'status') {
    const wasConnected = pmIsConnected();
    // A new session sends every value again; until then the old ones would pass for running steps.
    if (message.state === 'connected' && !wasConnected) { pm.readings = {}; flowStatusConnected(); }
    pm.status = message;
    if (pmIsConnected() !== wasConnected) flowTimelineConnection();
    if (message.state === 'disconnected' && !pm.active) pm.readings = {};
  } else if (message.kind === 'values' && pm.active) {
    // Every change in order: the readings end at the last one, the flow timeline keeps them all.
    const record = flowTimelineRecorder();
    message.values.forEach(v => {
      pm.readings[v.tag] = { value: v.value, good: v.good, error: v.error || undefined };
      record(v.tag, v.time);
    });
  }
  pmRefresh();
}

/**
 * "Đánh dấu đã nạp" (codegen modal): remember the step signature of the diagrams in the marked files, so the
 * monitor can warn when a diagram changed after its program was loaded.
 */
function plcMonitorRememberLoaded(files: GrafcetStudioProject.CodegenFile[]): void {
  const baseline = project.loadedBaseline;
  if (!baseline) return;
  const ids = new Set<string>();
  (files || []).forEach(file => (file.rungs || []).forEach(rung => { if (rung.flowId) ids.add(rung.flowId); }));
  const plan = pmBuildPlan();
  if (!plan) return;
  const signatures = GrafcetStudioPlcMonitor.api.stepSignatures(plan);
  const stored = Object.assign({}, baseline.stepSignatures || {});
  Object.keys(signatures).forEach(id => { if (ids.has(id)) stored[id] = signatures[id]; });
  baseline.stepSignatures = stored;
}

(window as unknown as { receivePlcMonitor: typeof receivePlcMonitor }).receivePlcMonitor = receivePlcMonitor;

// A page reload leaves the host connected with no page state: start from a clean disconnect.
(function pmInit(): void {
  const host = pmHost();
  if (host) host.postMessage({ type: 'PLC_MONITOR', payload: { action: 'disconnect' } });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', pmRenderStatusBar);
  else pmRenderStatusBar();
})();
