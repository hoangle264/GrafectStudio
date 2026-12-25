"use strict";

// Flow timeline (docs/DESIGN_PLC_MONITOR.md): chart under the canvas while the PLC monitor is on, one row per chosen
// flow, one bar per step over time: running or done steps, as "Hiện step" says. All flows are recorded, so a flow chosen
// later shows its past too; turned off (only its header left) nothing is recorded. It stays after a disconnect until
// closed; nothing is saved to a file. The logic is flow-timeline.ts.

interface TlRow { id: string; name: string; show: PmShow; y: number; h: number; }
interface TlBox { id: string; segment: GrafcetStudioFlowTimeline.Segment; x: number; y: number; w: number; h: number; }

const FT = GrafcetStudioFlowTimeline;
const TL_OFF_KEY = 'gf2-flow-timeline-collapsed';
const TL_HEIGHT_KEY = 'gf2-flow-timeline-height';
const TL_SPAN_KEY = 'gf2-flow-timeline-span';
const TL_SPANS: [number, string][] = [[30, '30 s'], [60, '1 phút'], [120, '2 phút'], [300, '5 phút']];
const TL_KEEP_MS = 10 * 60 * 1000;
const TL_MIN_SPAN_MS = 4000;
/** With no choice made: the flows of the open unit, at most this many. */
const TL_DEFAULT_FLOWS = 10;
const TL_AXIS = 24;
const TL_ROW_MIN = 22, TL_ROW_MAX = 40;
const TL_MIN_HEIGHT = 150, TL_MIN_CANVAS = 160;
const TL_FRAME_MS = 33;
const TL_FONT = '"JetBrains Mono",Consolas,monospace';
const TL_COLOR = {
  run: '#2b6e3a', done: '#1f6394', late: '#f5a623', thin: '#66666e', text: '#eaf8ed', axis: '#a8a8a8', head: '#252526', off: '#191919',
  gap: '#232323', grid: '#2f2f33', line: '#2c2c2c', current: 'rgba(79,163,227,.13)', picked: '#8cc8f5', live: '#39d353'
};

const tl = {
  data: FT.create(),
  /** Project the recording belongs to. */
  projectId: '',
  /** Step state recorded. */
  show: 'active' as PmShow,
  /** Right end of the view while not live. */
  end: 0,
  span: 60000,
  live: true,
  rows: [] as TlRow[],
  rowsKey: '',
  boxes: [] as TlBox[],
  hover: null as { x: number; y: number; box: TlBox | null } | null,
  drag: null as { x: number; startX: number; moved: boolean } | null,
  lanes: {} as Record<string, { builtAt: number; lanes: Record<string, GrafcetStudioFlowTimeline.Lane> }>,
  gapPattern: null as CanvasPattern | null,
  frame: 0,
  drawnAt: 0,
  paintedAt: 0,
  trimmedAt: 0
};

function tlEl(id: string): HTMLElement { return document.getElementById(id)!; }
function tlCanvas(): HTMLCanvasElement { return document.getElementById('tl-canvas') as HTMLCanvasElement; }

function tlStored(key: string): string {
  try { return localStorage.getItem(key) || ''; } catch (_) { return ''; }
}
function tlStore(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch (_) { /* storage unavailable */ }
}

// ---- Recording (called by plc-monitor-ui.ts) ---------------------------------------------------------------

/** Connected, or no longer. */
function flowTimelineConnection(): void {
  tlCheckRecording();
  tlSyncRecording();
}

/** Records while connected and turned on; the time between is a gap. */
function tlSyncRecording(): void {
  const wanted = pmIsConnected() && !tlIsOff(), now = Date.now();
  if (wanted === FT.isRecording(tl.data)) return;
  if (!wanted) { FT.lost(tl.data, now); return; }
  FT.connected(tl.data, now);
  // The PLC only sends changes: a step that stands already is known from the last values.
  fsPlan().forEach(watch => { if (!watch.reason) tlRecord(watch, now); });
}

function tlRecord(watch: PmDiagramWatch, at: number): void {
  const reading = GrafcetStudioPlcMonitor.api.readDiagram(watch, pm.readings);
  FT.record(tl.data, watch.diagramId, reading.unknown.length === watch.steps.length ? null : reading.active, at);
}

/** For one batch of values: call the result after each value is put into the readings, in order. */
function flowTimelineRecorder(): (tag: string, time?: number) => void {
  tlCheckRecording();
  const byTag = new Map<string, PmDiagramWatch[]>();
  if (FT.isRecording(tl.data)) {
    fsPlan().forEach(watch => {
      if (watch.reason) return;
      new Set(watch.steps.map(s => s.tag)).forEach(tag => byTag.set(tag, (byTag.get(tag) || []).concat(watch)));
    });
  }
  return (tag, time) => (byTag.get(tag) || []).forEach(watch => tlRecord(watch, time || Date.now()));
}

/** Another project was opened, or the other step state is shown: neither can go on in what was recorded. */
function tlCheckRecording(): void {
  const show = pmSettings().show;
  if (tl.projectId === project.id && tl.show === show) return;
  tl.projectId = project.id;
  tl.show = show;
  tl.data = FT.create();
  tlSyncRecording();
}

/** What a slow step waits for is known while it stands; kept with it, to be read later. */
function tlKeepWaits(): void {
  Object.keys(fs.rows).forEach(id => {
    const row = fs.rows[id], track = tl.data.tracks[id];
    if (!track || !row.text || row.text === FS_READING) return;
    row.status.slowStepIds.forEach(stepId => { if (track.open[stepId]) track.open[stepId].wait = row.text; });
  });
}

// ---- Panel -------------------------------------------------------------------------------------------------

/** New values, a new state, or a tick of the flow status table. */
function flowTimelineUpdate(): void {
  const panel = document.getElementById('flow-timeline');
  if (!panel) return;
  tlCheckRecording();
  tlKeepWaits();
  const now = Date.now();
  if (now - tl.trimmedAt > 10000) { tl.trimmedAt = now; FT.forget(tl.data, now - TL_KEEP_MS); }
  const shown = tl.data.start > 0 || pmIsConnected();
  if (panel.classList.contains('is-hidden') === shown) {
    panel.classList.toggle('is-hidden', !shown);
    if (shown) { tl.live = true; tlApplySize(); }
    else flowTimelinePicker(false);
    tlCanvasResized();
  }
  if (shown && !tl.frame) tl.frame = requestAnimationFrame(tlFrame);
}

/** The diagram canvas got another size. */
function tlCanvasResized(): void { drawGrid(); miniMap(); }

/** Turned off: only the header is left, nothing is recorded. */
function tlIsOff(): boolean { return tlStored(TL_OFF_KEY) === '1'; }

function tlApplySize(): void {
  const panel = tlEl('flow-timeline');
  const off = tlIsOff(), button = tlEl('tl-fold');
  panel.classList.toggle('tl-collapsed', off);
  button.textContent = off ? 'Bật' : 'Tắt';
  button.title = off ? 'Bật biểu đồ và bắt đầu ghi' : 'Tắt biểu đồ, ngừng ghi';
  const room = panel.parentElement!.clientHeight;
  const wanted = Number(tlStored(TL_HEIGHT_KEY)) || room * .42;
  panel.style.height = off ? '' : Math.round(Math.max(TL_MIN_HEIGHT, Math.min(room - TL_MIN_CANVAS, wanted))) + 'px';
}

function tlSetHeight(px: number): void {
  const room = tlEl('flow-timeline').parentElement!.clientHeight;
  tlStore(TL_HEIGHT_KEY, String(Math.round(Math.max(TL_MIN_HEIGHT, Math.min(room - TL_MIN_CANVAS, px)))));
  tlApplySize();
  tlCanvasResized();
}

function flowTimelineToggle(): void {
  tlStore(TL_OFF_KEY, tlIsOff() ? '0' : '1');
  tlSyncRecording();
  tl.live = true;
  flowTimelinePicker(false);
  tlApplySize();
  tlCanvasResized();
}

/** After a disconnect: the recording is dropped and the panel goes. */
function flowTimelineClose(): void {
  if (FT.isRecording(tl.data) || pm.active) return;
  tl.data = FT.create();
  flowTimelineUpdate();
}

// ---- Which flows, which steps are thin ---------------------------------------------------------------------

function tlSave(change: Partial<PmSettings>): void {
  (project as { plcMonitor?: PmSettings }).plcMonitor = { ...pmSettings(), ...change };
  saveProject();
}

function tlFlows(): PmDiagramWatch[] {
  const flows = fsSortedPlan().filter(d => !d.reason);
  const chosen = pmSettings().timelineFlows;
  if (chosen) return flows.filter(d => chosen.indexOf(d.diagramId) >= 0);
  const unit = activeDiagramId ? fsUnitOf(activeDiagramId) : undefined;
  const ofUnit = unit ? flows.filter(d => { const own = fsUnitOf(d.diagramId); return !!own && own.id === unit.id; }) : [];
  return (ofUnit.length ? ofUnit : flows).slice(0, TL_DEFAULT_FLOWS);
}

function flowTimelinePicker(open?: boolean): void {
  const pop = tlEl('tl-pop');
  const show = open === undefined ? pop.classList.contains('is-hidden') : open;
  pop.classList.toggle('is-hidden', !show);
  tlEl('tl-pick').setAttribute('aria-expanded', String(show));
  if (!show) return;
  const panel = tlEl('flow-timeline');
  pop.style.maxHeight = Math.max(TL_MIN_CANVAS, panel.getBoundingClientRect().top - panel.parentElement!.getBoundingClientRect().top - 12) + 'px';
  const chosen = new Set(tlFlows().map(d => d.diagramId));
  const units: { name: string; flows: PmDiagramWatch[] }[] = [];
  fsSortedPlan().filter(d => !d.reason).forEach(d => {
    const unit = fsUnitOf(d.diagramId), name = unit ? unit.name : 'Không thuộc unit';
    const last = units[units.length - 1];
    if (last && last.name === name) last.flows.push(d);
    else units.push({ name, flows: [d] });
  });
  tlEl('tl-units').innerHTML = units.map(u => '<fieldset><legend>' + esc(u.name) + '</legend>' + u.flows.map(d =>
    '<label title="' + esc2(d.name) + '"><input type="checkbox" data-id="' + esc2(d.diagramId) + '"' + (chosen.has(d.diagramId) ? ' checked' : '') + '><span>'
    + esc(d.name) + '</span></label>').join('') + '</fieldset>').join('') || '<div class="fs-empty">Project chưa có flow nào theo dõi được.</div>';
}

function tlPickerChanged(): void {
  tlSave({ timelineFlows: Array.from(document.querySelectorAll<HTMLInputElement>('#tl-units input:checked')).map(i => i.dataset.id || '') });
}

function flowTimelineClearFlows(): void {
  document.querySelectorAll<HTMLInputElement>('#tl-units input').forEach(i => { i.checked = false; });
  tlSave({ timelineFlows: [] });
}

/** The one step selected in the open diagram. */
function tlPickedStep(): FsStep | null {
  if (!activeDiagramId || selIds.size !== 1) return null;
  const id = Array.from(selIds)[0];
  return fsStepsOf(activeDiagramId).find(s => s.id === id) || null;
}

function flowTimelineSetThin(thin: boolean): void {
  const step = tlPickedStep(), flowId = activeDiagramId;
  if (!step || !flowId) return;
  const thinSteps = { ...pmSettings().thinSteps };
  const own = { ...(thinSteps[flowId] || {}) };
  if (thin === !!step.initial) delete own[step.id];   // the default
  else own[step.id] = thin;
  if (Object.keys(own).length) thinSteps[flowId] = own;
  else delete thinSteps[flowId];
  tlSave({ thinSteps });
  pmRefresh();
}

// ---- Time axis ---------------------------------------------------------------------------------------------

/** The newest moment there is data for: now, or the end of the recording after a disconnect. */
function tlNow(): number {
  const gap = tl.data.gaps[tl.data.gaps.length - 1];
  return gap && gap.to === null && !pm.active ? gap.from : Date.now();
}
function tlRight(): number { return tl.live ? tlNow() + tl.span * .04 : tl.end; }
function tlWidth(): number { return tlCanvas().clientWidth; }
function tlTimeAt(x: number): number { return tlRight() - tl.span + x / tlWidth() * tl.span; }
function tlXAt(time: number): number { return (time - tlRight() + tl.span) / tl.span * tlWidth(); }

/** `x`: the point that stays where it is; while live the present does. */
function tlZoom(span: number, x?: number): void {
  const next = Math.min(TL_KEEP_MS, Math.max(TL_MIN_SPAN_MS, span));
  if (!tl.live && x !== undefined) tl.end = tlTimeAt(x) + (1 - x / tlWidth()) * next;
  tl.span = next;
  tlStore(TL_SPAN_KEY, String(next));
  tlLimitEnd();
}

function tlPan(ms: number): void {
  tl.end = tlRight() + ms;
  tl.live = false;
  tlLimitEnd();
}

function tlLimitEnd(): void {
  tl.end = Math.max(tl.data.start + tl.span * .3, Math.min(tlNow() + tl.span * .5, tl.end));
}

function flowTimelineToggleLive(): void {
  if (tl.live) tl.end = tlRight();
  tl.live = !tl.live;
}

function tlClock(ms: number): string {
  const d = new Date(ms), pad = (n: number) => String(n).padStart(2, '0');
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

// ---- Drawing -----------------------------------------------------------------------------------------------

function tlFrame(at: number): void {
  tl.frame = 0;
  const panel = tlEl('flow-timeline');
  if (panel.classList.contains('is-hidden')) return;
  tl.frame = requestAnimationFrame(tlFrame);
  if (at - tl.drawnAt < TL_FRAME_MS || !panel.clientHeight) return;   // no height: another tab than a diagram is open
  tl.drawnAt = at;
  const off = tlIsOff();
  if (!off) {
    tlLayout();
    tlDraw();
    if (tl.hover && !tl.drag) { tl.hover.box = tlHit(tl.hover.x, tl.hover.y); tlTip(); }
  }
  if (at - tl.paintedAt > 100) { tl.paintedAt = at; tlPaintHead(); if (!off) tlPaintNames(); }
}

/** Lanes of the AND branches; read from the diagram again now and then, so an edit shows. */
function tlLanes(id: string): Record<string, GrafcetStudioFlowTimeline.Lane> {
  const cached = tl.lanes[id];
  if (cached && Date.now() - cached.builtAt < FS_WAITS_MS) return cached.lanes;
  const data = (id === activeDiagramId ? state : (loadDiagramData(id) || {}).state) as unknown as FsDiagramData | undefined;
  const lanes = data ? FT.stepLanes(data.steps || [], data.connections || [], data.parallels || []) : {};
  tl.lanes[id] = { builtAt: Date.now(), lanes };
  return lanes;
}

function tlLayout(): void {
  const flows = tlFlows();
  // A flow with AND branches is as much higher as it needs for its thinnest lane, up to three times.
  const weight = flows.map(d => { const l = tlLanes(d.diagramId); return Math.min(3, 1 + (1 / Math.min(1, ...Object.keys(l).map(k => l[k].height)) - 1) * .5); });
  const unit = Math.max(TL_ROW_MIN, Math.min(TL_ROW_MAX, Math.floor((tlEl('tl-body').clientHeight - TL_AXIS - 2) / (weight.reduce((a, b) => a + b, 0) || 1))));
  let y = TL_AXIS;
  tl.rows = flows.map((d, i) => { const h = Math.round(unit * weight[i]), row = { id: d.diagramId, name: d.name, show: d.show, y, h }; y += h; return row; });
  const key = JSON.stringify(tl.rows);
  if (key === tl.rowsKey) return;
  tl.rowsKey = key;
  tlEl('tl-names').innerHTML = '<p></p>' + (tl.rows.map(r => '<button type="button" data-id="' + esc2(r.id) + '" style="height:' + r.h + 'px" title="' + esc2(r.name)
    + '"><span class="fs-dot"></span><b>' + esc(r.name) + '</b><i></i></button>').join('') || '<div class="fs-empty">Bấm “Chọn flow” để thêm flow.</div>');
}

function tlGapPattern(g: CanvasRenderingContext2D): CanvasPattern | null {
  if (tl.gapPattern) return tl.gapPattern;
  const tile = document.createElement('canvas');
  tile.width = tile.height = 8;
  const c = tile.getContext('2d')!;
  c.strokeStyle = '#666';
  c.beginPath();
  [[-2, 10, 10, -2], [-2, 2, 2, -2], [6, 10, 10, 6]].forEach(l => { c.moveTo(l[0], l[1]); c.lineTo(l[2], l[3]); });
  c.stroke();
  return tl.gapPattern = g.createPattern(tile, 'repeat');
}

function tlDraw(): void {
  const canvas = tlCanvas(), g = canvas.getContext('2d')!;
  const w = canvas.parentElement!.clientWidth, h = tlEl('tl-body').clientHeight, ratio = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    canvas.style.height = h + 'px';
  }
  const scroll = tlEl('tl-body').scrollTop, now = tlNow(), to = tlRight(), from = to - tl.span;
  const last = tl.rows[tl.rows.length - 1], bottom = last ? Math.min(h, last.y + last.h - scroll) : TL_AXIS;
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, h);
  g.textBaseline = 'middle';
  const line = (x1: number, y1: number, x2: number, y2: number) => { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };

  // Ticks on round times of the day.
  const tick = FT.tickStepMs(tl.span, w, 100), zone = new Date(now).getTimezoneOffset() * 60000, ticks: number[] = [];
  for (let t = Math.ceil((from - zone) / tick) * tick + zone; t <= to; t += tick) if (t >= tl.data.start) ticks.push(t);

  g.save();
  g.beginPath(); g.rect(0, TL_AXIS, w, Math.max(0, bottom - TL_AXIS)); g.clip();
  g.strokeStyle = TL_COLOR.grid;
  ticks.forEach(t => { const x = Math.round(tlXAt(t)) + .5; line(x, TL_AXIS, x, h); });
  tl.boxes = [];
  const picked = tlPickedStep();
  tl.rows.forEach(row => {
    const y = row.y - scroll;
    if (y + row.h < TL_AXIS || y > h) return;
    if (row.id === activeDiagramId) { g.fillStyle = TL_COLOR.current; g.fillRect(0, y, w, row.h); }
    g.strokeStyle = TL_COLOR.line;
    line(0, y + row.h - .5, w, y + row.h - .5);
    tlDrawRow(g, row, y, w, from, to, now, picked && row.id === activeDiagramId ? picked.id : '');
  });
  tl.data.gaps.forEach(gap => {
    const a = Math.max(0, tlXAt(gap.from)), b = Math.min(w, tlXAt(gap.to === null ? now : gap.to));
    if (b <= a) return;
    g.fillStyle = TL_COLOR.gap; g.fillRect(a, TL_AXIS, b - a, h);
    const pattern = tlGapPattern(g);
    if (pattern) { g.fillStyle = pattern; g.fillRect(a, TL_AXIS, b - a, h); }
  });
  g.fillStyle = TL_COLOR.off;
  const startX = tlXAt(tl.data.start), nowX = tlXAt(now);
  if (startX > 0) g.fillRect(0, TL_AXIS, startX, h);
  if (nowX < w) {
    g.fillRect(nowX, TL_AXIS, w - nowX, h);
    g.strokeStyle = FT.isRecording(tl.data) ? TL_COLOR.live : '#8b8b8b';
    line(nowX, TL_AXIS, nowX, h);
  }
  const hoverX = tl.hover && !tl.drag ? tl.hover.x : null;
  if (hoverX !== null) { g.strokeStyle = 'rgba(255,255,255,.55)'; line(hoverX, TL_AXIS, hoverX, h); }
  g.restore();

  g.fillStyle = TL_COLOR.head; g.fillRect(0, 0, w, TL_AXIS);
  g.font = '12px ' + TL_FONT; g.textAlign = 'center'; g.fillStyle = TL_COLOR.axis;
  ticks.forEach(t => {
    const x = tlXAt(t);
    if (x > 32 && x < w - 32 && (hoverX === null || Math.abs(x - hoverX) >= 72)) g.fillText(tlClock(t), x, TL_AXIS / 2 + 1);
  });
  if (hoverX !== null) {
    const x = Math.max(37, Math.min(w - 37, hoverX));
    g.fillStyle = '#d4d4d4'; g.fillRect(x - 37, 3, 74, TL_AXIS - 6);
    g.fillStyle = '#111'; g.fillText(tlClock(tlTimeAt(hoverX)), x, TL_AXIS / 2 + 1);
  }
  g.textAlign = 'left';
}

function tlDrawRow(g: CanvasRenderingContext2D, row: TlRow, y: number, w: number, from: number, to: number, now: number, pickedId: string): void {
  const steps = new Map(fsStepsOf(row.id).map(s => [s.id, s] as [string, FsStep])), lanes = tlLanes(row.id), limit = fsLimitMs(row.id);
  const inner = row.h - 7;
  g.font = '600 11px ' + TL_FONT;
  FT.segmentsIn(tl.data.tracks[row.id], from, to, now).forEach(segment => {
    const step = steps.get(segment.stepId), lane = lanes[segment.stepId] || { top: 0, height: 1 };
    const end = FT.endOf(segment, now);
    const x = Math.max(-4, tlXAt(segment.from)), full = Math.min(w + 4, tlXAt(end)) - x;
    // Bars too narrow for a label join up: less to look at when zoomed out.
    const width = Math.max(1, full < 16 ? full + .5 : full - 1.2);
    const top = y + 3 + inner * lane.top, height = inner * lane.height - (lane.height < 1 ? 1 : 0), middle = top + height / 2 + .5;
    const thin = !!step && fsIsWaiting(row.id, step);
    const box: TlBox = { id: row.id, segment, x, y: top, w: width, h: height };
    tl.boxes.push(box);
    if (thin) { g.fillStyle = TL_COLOR.thin; g.fillRect(x, middle - 2, width, 3); }
    else {
      const late = FT.lateFrom(segment, limit, now);
      g.fillStyle = row.show === 'done' ? TL_COLOR.done : TL_COLOR.run; g.fillRect(x, top, width, height);
      const lateX = late === null ? x + width : Math.max(x, Math.min(x + width, tlXAt(late)));
      if (late !== null) { g.fillStyle = TL_COLOR.late; g.fillRect(lateX, top, x + width - lateX, height); }
      const left = Math.max(0, x), room = lateX - left - 6;
      if (step && height >= 11 && room > 8) {
        const text = ['S' + step.number + (step.label ? ' ' + step.label : ''), 'S' + step.number].find(t => g.measureText(t).width <= room);
        if (text) { g.fillStyle = TL_COLOR.text; g.fillText(text, left + 5, middle); }
      }
    }
    const isPicked = segment.stepId === pickedId;
    if (isPicked || (tl.hover && tl.hover.box && tl.hover.box.segment === segment)) {
      g.strokeStyle = isPicked ? TL_COLOR.picked : '#fff';
      g.lineWidth = isPicked ? 1 : 2;
      if (thin) g.strokeRect(x, middle - 5, width, 9); else g.strokeRect(x, top, width, height);
      g.lineWidth = 1;
    }
  });
}

function tlPaintHead(): void {
  const set = (id: string, text: string) => { const el = tlEl(id); if (el.textContent !== text) el.textContent = text; };
  const live = tlEl('tl-live');
  live.setAttribute('aria-pressed', String(tl.live));
  set('tl-live', tl.live ? 'Theo hiện tại: bật' : 'Về hiện tại');
  set('tl-pick', 'Chọn flow (' + tl.rows.length + ')');
  tlEl('tl-span').querySelectorAll<HTMLElement>('button').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.ms) === tl.span)));
  tlEl('tl-key-run').classList.toggle('is-hidden', tl.rows.length > 0 && tl.rows.every(r => r.show === 'done'));
  tlEl('tl-key-done').classList.toggle('is-hidden', !tl.rows.some(r => r.show === 'done'));
  tlEl('tl-close').classList.toggle('is-hidden', pm.active);
  const step = tlPickedStep();
  tlEl('tl-step').classList.toggle('is-hidden', !step);
  if (step && activeDiagramId) {
    const thin = fsIsWaiting(activeDiagramId, step);
    set('tl-step-name', 'S' + step.number + (step.label ? ' ' + step.label : '') + ':');
    tlEl('tl-normal').setAttribute('aria-pressed', String(!thin));
    tlEl('tl-thin').setAttribute('aria-pressed', String(thin));
  }
}

/** Names: the running steps, or those at the pointer's time. */
function tlPaintNames(): void {
  const names = tlEl('tl-names'), now = tlNow(), recording = FT.isRecording(tl.data);
  const at = tl.hover && !tl.drag ? tlTimeAt(tl.hover.x) : null;
  names.classList.toggle('tl-past', at !== null);
  names.querySelectorAll<HTMLElement>('button').forEach(button => {
    const id = button.dataset.id || '', track = tl.data.tracks[id], row = fs.rows[id];
    const ids = at !== null ? FT.segmentsIn(track, at, at, now).filter(s => FT.endOf(s, now) > at).map(s => s.stepId) : track ? Object.keys(track.open) : [];
    const text = fsStepsOf(id).filter(s => ids.indexOf(s.id) >= 0).map(s => Number(s.number)).sort((a, b) => a - b).map(n => 'S' + n).join(' ') || '–';
    const cell = button.querySelector('i')!;
    if (cell.textContent !== text) cell.textContent = text;
    button.className = (recording && row ? 'fs-' + row.status.state : '') + (id === activeDiagramId ? ' tl-current' : '');
  });
}

// ---- Pointer and keys --------------------------------------------------------------------------------------

function tlHit(x: number, y: number): TlBox | null {
  if (y < TL_AXIS) return null;
  const near = tl.boxes.filter(b => y >= b.y && y <= b.y + b.h && x >= b.x - 3 && x <= b.x + b.w + 3);
  const inside = near.find(b => x >= b.x && x <= b.x + b.w);
  return inside || near[0] || null;
}

function tlTip(e?: PointerEvent): void {
  const tip = tlEl('tl-tip'), box = tl.hover && !tl.drag ? tl.hover.box : null;
  tip.classList.toggle('is-hidden', !box);
  if (!box) return;
  const { segment, id } = box, now = tlNow();
  const step = fsStepsOf(id).find(s => s.id === segment.stepId), row = tl.rows.find(r => r.id === id);
  const late = !!step && !fsIsWaiting(id, step) && FT.lateFrom(segment, fsLimitMs(id), now) !== null;
  tip.innerHTML = '<b>' + esc((row ? row.name : '') + ' · S' + (step ? step.number + (step.label ? ' ' + step.label : '') : '?')) + '</b><div>'
    + (segment.cut ? '≥ ' : '') + esc(FS.durationText(FT.endOf(segment, now) - segment.from)) + (segment.to === null ? (row && row.show === 'done' ? ' · đến hiện tại' : ' · đang chạy') : '') + '</div>'
    + (late && segment.wait ? '<div class="tl-wait">' + esc(segment.wait) + '</div>' : '');
  if (!e) return;
  tip.style.left = Math.max(6, Math.min(window.innerWidth - tip.offsetWidth - 6, e.clientX + 14)) + 'px';
  tip.style.top = (e.clientY - tip.offsetHeight - 14 < 4 ? e.clientY + 18 : e.clientY - tip.offsetHeight - 14) + 'px';
}

(function tlInit(): void {
  const canvas = document.getElementById('tl-canvas') as HTMLCanvasElement | null;
  if (!canvas || typeof canvas.addEventListener !== 'function') return;
  tl.span = Math.min(TL_KEEP_MS, Math.max(TL_MIN_SPAN_MS, Number(tlStored(TL_SPAN_KEY)) || 60000));
  const spans = tlEl('tl-span');
  spans.innerHTML = TL_SPANS.map(s => '<button type="button" data-ms="' + s[0] * 1000 + '">' + s[1] + '</button>').join('');
  spans.addEventListener('click', e => { const ms = Number((e.target as HTMLElement).dataset.ms); if (ms) tlZoom(ms, tlWidth() / 2); });

  const point = (e: MouseEvent) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const { x } = point(e);
    tl.drag = { x, startX: x, moved: false };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    const { x, y } = point(e), drag = tl.drag;
    if (drag) {
      if (!drag.moved && Math.abs(x - drag.startX) < 4) return;
      drag.moved = true;
      tlPan((drag.x - x) / tlWidth() * tl.span);
      drag.x = x;
      tl.hover = null;
    } else tl.hover = { x, y, box: tlHit(x, y) };
    canvas.style.cursor = drag ? 'grabbing' : tl.hover && tl.hover.box ? 'pointer' : '';
    tlTip(e);
  });
  canvas.addEventListener('pointerup', e => {
    const drag = tl.drag;
    tl.drag = null;
    if (!drag || drag.moved) return;
    const { x, y } = point(e), box = tlHit(x, y);
    if (box) flowStatusShowStep(box.id, box.segment.stepId);
  });
  canvas.addEventListener('pointercancel', () => { tl.drag = null; });
  canvas.addEventListener('pointerleave', () => { tl.hover = null; tlTip(); });
  // Wheel scrolls the rows, Ctrl zooms the time, Shift (or a sideways wheel) moves along it.
  canvas.addEventListener('wheel', e => {
    if (e.ctrlKey) { e.preventDefault(); tlZoom(tl.span * (e.deltaY < 0 ? 1 / 1.18 : 1.18), point(e).x); }
    else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { e.preventDefault(); tlPan((e.deltaX || e.deltaY) / tlWidth() * tl.span); }
  }, { passive: false });
  canvas.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowLeft') tlPan(-tl.span * .1);
    else if (e.key === 'ArrowRight') tlPan(tl.span * .1);
    else if (e.key === '+' || e.key === '=') tlZoom(tl.span / 1.3, tlWidth() / 2);
    else if (e.key === '-') tlZoom(tl.span * 1.3, tlWidth() / 2);
    else if (e.key === 'End') tl.live = true;
    else return;
    e.preventDefault();
    e.stopPropagation();   // + and - would zoom the diagram too
  });

  tlEl('tl-names').addEventListener('click', e => {
    const button = (e.target as HTMLElement).closest<HTMLElement>('button[data-id]');
    if (button) flowStatusOpen(button.dataset.id || '');
  });
  tlEl('tl-units').addEventListener('change', tlPickerChanged);
  document.addEventListener('pointerdown', e => {
    if (!tlEl('tl-pop').classList.contains('is-hidden') && !(e.target as HTMLElement).closest('#tl-pop,#tl-pick')) flowTimelinePicker(false);
  });
  tlEl('flow-timeline').addEventListener('keydown', e => {
    if (e.key !== 'Escape' || tlEl('tl-pop').classList.contains('is-hidden')) return;
    e.stopPropagation();
    flowTimelinePicker(false);
    tlEl('tl-pick').focus();
  });

  const grip = tlEl('tl-grip');
  let from: { y: number; height: number } | null = null;
  grip.addEventListener('pointerdown', e => { from = { y: e.clientY, height: tlEl('flow-timeline').offsetHeight }; grip.setPointerCapture(e.pointerId); });
  grip.addEventListener('pointermove', e => { if (from) tlSetHeight(from.height + from.y - e.clientY); });
  ['pointerup', 'pointercancel'].forEach(type => grip.addEventListener(type, () => { from = null; }));
  grip.addEventListener('keydown', e => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    tlSetHeight(tlEl('flow-timeline').offsetHeight + (e.key === 'ArrowUp' ? 20 : -20));
  });
  window.addEventListener('resize', () => { if (!tlEl('flow-timeline').classList.contains('is-hidden')) { tlApplySize(); tlCanvasResized(); } });
})();
