"use strict";

// The "Monitoring" tab while the PLC monitor runs (docs/DESIGN_MONITOR_SCREEN.md, section 4): takes the readings of
// plc-monitor-ui.ts (`pm`), draws them on the screen shown, lists alarms, and fills the detail panel on the right.
// monitor-live.ts has the logic. Rules against lag (section 6): the DOM is written only where a value changed, and
// nothing is drawn while the tab is hidden.

type MlBound = GrafcetStudioMonitorLive.Bound;
type MlTrack = GrafcetStudioMonitorLive.Track;
interface MlFlow { watch: PmDiagramWatch; steps: FsStep[]; waits: FsWaits | null; }
type MlCell = () => [text: string, cls?: string, title?: string];

const LIVE = GrafcetStudioMonitorLive;
/** More items than this: parts jump to their place instead of gliding. */
const ML_CALM = 100;
const ML_TONES = ['ms-on', 'ms-go', 'ms-off', 'ms-err', 'ms-warn', 'ms-hide'];

const ml = {
  bounds: [] as MlBound[],
  byId: new Map<string, MlBound>(),
  /** Flows of the step items shown, and those that drive the picked device; running or done steps, as "Hiện step" says. */
  flows: new Map<string, MlFlow>(),
  clocks: {} as Record<string, GrafcetStudioFlowStatus.FlowClock>,
  tracks: new Map<string, MlTrack>(),
  limits: new Map<string, GrafcetStudioMonitorLive.Limit>(),
  /** Turns of each table since Connect, by item id: it only ever turns one way. */
  turns: new Map<string, number>(),
  alarms: [] as GrafcetStudioMonitorLive.Alarm[],
  /** Alarm sources read at least once since the connection. */
  known: new Set<string>(),
  /** What each item shows now, as text: the same text again = nothing to write. */
  drawn: new Map<string, string>(),
  cells: [] as { el: HTMLElement; base: string; get: MlCell }[],
  alarmsShown: null as unknown,
  /** Values were received since Connect; when they stopped coming (0 = they come). */
  live: false,
  lostAt: 0
};

function mlShows(): boolean { return pm.active && ml.live; }

/** Screen whose values are read: also with another tab in front, so its times go on. */
function mlShownScreen(): string | null { return openTabs.some(t => t.id === MONITOR_TAB_ID) ? mon.screenId : null; }

/** Which signals a robot uses is set per item, so each has times of its own. */
const mlTrackKey = (b: MlBound): string => b.item.type + ' ' + (b.item.type === 'robot' ? b.item.id : b.device!.label);
const mlAlarmKey = (b: MlBound): string => (b.device ? 'device ' + b.device.label : 'item ' + b.item.id);

function mlRead(tag: string | undefined): number | null { return tag ? FS.readTag(tag, pm.readings) : null; }

// ---- What to read ------------------------------------------------------------------------------------------

/** The tag for a name, from the variables exactly as code generation sends them. */
function mlResolver(): (name: string) => string {
  const byLabel = new Map<string, GrafcetStudioFlowStatus.Variable>();
  const api = cgGetPayloadApi();
  try {
    const context = Object.assign(cgBuildPayloadContext(), { ensureFlowAddressConfig: undefined, loadDiagramData: () => null });
    if (api) (api.buildCSharpFlow(context, MONITOR_TAB_ID).variables as unknown as GrafcetStudioFlowStatus.Variable[]).forEach(v => {
      if (!byLabel.has(v.label.toLowerCase())) byLabel.set(v.label.toLowerCase(), v);
    });
  } catch (err) {
    console.warn('[monitor] variables: ' + (err instanceof Error ? err.message : String(err)));
  }
  // Only the variables the name can mean are handed over: resolveTag looks through its list for each name.
  return name => FS.resolveTag(name, [byLabel.get(name.split('.')[0].toLowerCase()), byLabel.get(name.toLowerCase())]
    .filter((v): v is GrafcetStudioFlowStatus.Variable => !!v));
}

function mlBind(): void {
  ml.bounds = (project.monitorScreens || []).length ? LIVE.bind(monScreens(), mon.catalog, fs.library, mlResolver()) : [];
  ml.byId = new Map(ml.bounds.map(b => [b.item.id, b] as [string, MlBound]));
  // Times of devices no longer read would go on although their state may have changed meanwhile.
  const shown = mlShownScreen(), kept = new Set(ml.bounds.filter(b => b.screenId === shown && b.roles).map(mlTrackKey));
  Array.from(ml.tracks.keys()).forEach(key => { if (!kept.has(key)) ml.tracks.delete(key); });
}

function mlBindFlows(): void {
  const before = new Map(Array.from(ml.flows, ([id, f]) => [id, f.watch.show] as [string, PmShow]));
  ml.flows.clear();
  const api = pmApi(), shown = mlShownScreen();
  if (!api || shown === null) return;
  const items = new Set(monScreen().items.filter(i => i.type === 'step').map(i => MON.textOf(i, 'flowId')));
  const picked = ml.byId.get(mon.selected);
  const driving = new Set(picked && picked.device ? mlUses(picked).map(u => u.flowId) : []);
  const diagrams = (project.diagrams || []).filter(d => items.has(d.id) || driving.has(d.id));
  if (!diagrams.length) return;
  GrafcetStudioPlcMonitor.api.buildWatchPlan({ ...(project as GrafcetStudioProject.Project), diagrams }, api, pmStepsOf, pmSettings().show).diagrams
    .forEach(watch => ml.flows.set(watch.diagramId, { watch, steps: fsStepsOf(watch.diagramId), waits: items.has(watch.diagramId) ? fsWaitsOf(watch.diagramId) : null }));
  // Running steps and done steps are different clocks: after a change of "Hiện step" the times start again.
  Object.keys(ml.clocks).forEach(id => { const flow = ml.flows.get(id); if (!flow || flow.watch.show !== before.get(id)) delete ml.clocks[id]; });
}

function mlTags(): string[] {
  mlBindFlows();
  const tags = new Set(LIVE.tagsToRead(ml.bounds, mlShownScreen()));
  ml.flows.forEach(({ watch, waits }) => {
    if (watch.reason) return;
    watch.steps.forEach(s => tags.add(s.tag));
    // Conditions of every step, not only of the running one: the watch list then stays the same while the flow runs.
    if (waits) Object.keys(waits.byStep).forEach(id => fsOperandsOf(waits, id)
      .forEach(name => tags.add(GrafcetStudioPlcMonitor.api.parseStepAddress(FS.resolveTag(name, waits.variables)).tag)));
  });
  return Array.from(tags);
}

/** Called by plc-monitor-ui.ts whenever it sends the watch list. */
function monitorScreenTags(): string[] {
  if (!(project.monitorScreens || []).length) { ml.bounds = []; ml.byId.clear(); ml.flows.clear(); return []; }
  monSync();
  monReadCatalog();
  mlBind();
  return mlTags();
}

/** Devices.json arrived: only now it is known which signals mean an error or "done". */
function monitorLibraryChanged(): void { monLibraryArrived(); if (pm.active) pmScheduleWatch(); }

/** Another screen, item or drawing: asks for the tags that are not read yet. */
function mlEnsureWatched(): void { if (pm.active && !mon.design && mlTags().some(tag => !pm.watched.has(tag))) pmScheduleWatch(); }

// ---- Values ------------------------------------------------------------------------------------------------

/** Connect pressed: nothing of the last connection is true any more. */
function monitorLiveReset(): void {
  ml.tracks.clear(); ml.limits.clear(); ml.turns.clear(); ml.known.clear(); ml.clocks = {}; ml.alarms = [];
  ml.live = false; ml.lostAt = 0;
}

/** New values, a new state, or a tick (plc-monitor-ui.ts, flow-status-ui.ts). */
function monitorLiveUpdate(): void {
  const now = Date.now();
  if (!pm.active) {
    if (!ml.live && !ml.alarms.length) { mlDrawFrame(); return; }
    monitorLiveReset();
    mlBadge();
    if (monitorTabOpen()) monRenderAll();
    return;
  }
  if (pmIsConnected()) { ml.live = true; ml.lostAt = 0; mlEvaluate(now); }
  else if (ml.live && !ml.lostAt) {
    ml.lostAt = now;
    ml.tracks.forEach((t, key) => { if (!t.lost) ml.tracks.set(key, { ...t, lost: now }); });
  }
  mlBadge();
  mlDraw(now);
}

function mlEvaluate(now: number): void {
  const shown = mlShownScreen(), sources: GrafcetStudioMonitorLive.AlarmSource[] = [], done = new Set<string>();
  ml.bounds.forEach(b => {
    const { item, roles, tags } = b;
    if (roles) {
      const read = (name: string): number | null => mlRead(tags[name]);
      const key = mlTrackKey(b);
      if (b.screenId === shown && !done.has(key)) { done.add(key); ml.tracks.set(key, LIVE.track(ml.tracks.get(key), LIVE.deviceState(item.type, roles, read), now)); }
      if (LIVE.canAlarm(b)) { const error = LIVE.errorOf(roles, read); sources.push({ key: mlAlarmKey(b), level: 1, on: error === null ? null : !!error, name: b.device!.label, text: error || '' }); }
      return;
    }
    if (!LIVE.canAlarm(b)) return;
    const value = mlRead(tags['']), name = MON.textOf(item, 'label') || item.variable || '';
    if (item.type === 'lamp') {
      const warn = MON.textOf(item, 'meaning') === 'warn';
      sources.push({ key: mlAlarmKey(b), level: warn ? 2 : 1, on: LIVE.lampOn(item, value), name, text: warn ? 'Cảnh báo' : 'Lỗi' });
    } else {
      if (value !== null) ml.limits.set(item.id, LIVE.limitState(ml.limits.get(item.id) || '', item, value));
      const limit = ml.limits.get(item.id) || '';
      sources.push({ key: mlAlarmKey(b), level: 2, on: value === null ? null : !!limit, name, text: LIVE.limitText(item, limit) });
    }
  });
  ml.alarms = LIVE.updateAlarms(ml.alarms, sources, now, key => !ml.known.has(key));
  sources.forEach(s => { if (s.on !== null) ml.known.add(s.key); });
  ml.flows.forEach(({ watch }, id) => {
    const reading = GrafcetStudioPlcMonitor.api.readDiagram(watch, pm.readings);
    if (reading.unknown.length === watch.steps.length) delete ml.clocks[id];
    else ml.clocks[id] = FS.trackActive(ml.clocks[id], reading.active, now);
  });
}

function mlAlarmOf(b: MlBound | undefined): GrafcetStudioMonitorLive.Alarm | undefined {
  const key = b ? mlAlarmKey(b) : '';
  return key ? ml.alarms.find(a => !a.end && a.key === key) : undefined;
}

function mlSeen(match: (alarm: GrafcetStudioMonitorLive.Alarm) => boolean): void {
  if (ml.alarms.some(a => !a.seen && match(a))) ml.alarms = ml.alarms.map(a => (!a.seen && match(a) ? { ...a, seen: true } : a));
}

// ---- Drawing -----------------------------------------------------------------------------------------------

/** The screen was drawn anew (monitor-screen-ui.ts), every symbol at its start position. */
function monitorLiveRendered(): void {
  ml.drawn.clear();
  ml.alarmsShown = null;
  if (pm.active) { mlBind(); mlEnsureWatched(); }
  mlDraw(Date.now());
}

function monitorLivePicked(): void {
  const alarm = mlAlarmOf(ml.byId.get(mon.selected));
  if (alarm) mlSeen(a => a === alarm);
  mlEnsureWatched();
  mlDraw(Date.now());
}

function mlDraw(now: number): void {
  mlDrawFrame();
  if (!monitorTabOpen() || mon.design) return;
  if (mlShows()) {
    monScreen().items.forEach(item => mlDrawItem(item, now));
    mlDrawPipes();
    mlDrawBadges();
  }
  mlDrawGroups();
  mlFillPane();
}

function mlUnread(b: MlBound): boolean {
  const t = b.roles && ml.tracks.get(mlTrackKey(b));
  return b.roles ? !t || t.lost > 0 || t.state.tone === 'off' : mlRead(b.tags['']) === null;
}

/** The parts around the drawing: line below it, alarms, grey while the connection is lost. */
function mlDrawFrame(): void {
  if (!monitorTabOpen()) return;
  const panel = monEl('monitor-main-panel'), foot = monEl('ms-foot'), items = monScreen().items;
  if (!panel || !foot) return;
  panel.classList.toggle('ms-stale', !mon.design && mlShows() && !pmIsConnected());
  panel.classList.toggle('ms-still', items.length > ML_CALM);
  mlDrawAlarms();
  if (mon.design) return;
  const unread = items.filter(i => { const b = ml.byId.get(i.id); return !!b && mlUnread(b); }).length;
  const html = !pm.active ? 'Chưa kết nối PLC, màn hình chỉ hiện hình vẽ. <button type="button" class="ms-btn" data-connect>Kết nối PLC</button>'
    : !pmIsConnected() ? esc2(PM_STATE_TEXT[pm.status.state] || pm.status.state) + (ml.lostAt ? ' · Giá trị lúc ' + LIVE.clockText(ml.lostAt) : '')
    : 'Đang đọc PLC, chỉ xem' + (unread ? ' · ' + unread + ' vật chưa đọc được' : '');
  if (foot.dataset.html !== html) { foot.dataset.html = html; foot.innerHTML = html; }
}

function mlDrawItem(item: MonItem, now: number): void {
  const node = mon.nodes.get(item.id), b = ml.byId.get(item.id);
  if (!node) return;
  const write = (view: (string | number)[], draw: () => void): void => {
    const key = view.join('|');
    if (ml.drawn.get(item.id) === key) return;
    ml.drawn.set(item.id, key);
    draw();
  };
  const tone = (cls: string): void => [node, mon.labels.get(item.id)].forEach(e => { if (e) { e.classList.remove(...ML_TONES); if (cls) e.classList.add(cls); } });
  const text = (root: Element | undefined, cls: string, value: string): void => { const e = root && root.querySelector('.' + cls); if (e && e.textContent !== value) e.textContent = value; };

  if (item.type === 'step') {
    const flow = mlFlowText(MON.textOf(item, 'flowId'), now);
    write([flow.step, flow.waiting], () => { text(node, 'ms-now', flow.step); text(node, 'ms-wait', flow.waiting); });
    return;
  }
  if (!b) return;
  const value = b.roles ? null : mlRead(b.tags['']);
  if (item.type === 'text' || item.type === 'rect' || item.type === 'picture') {
    write([String(value)], () => tone(value === null ? 'ms-off' : value ? '' : 'ms-hide'));
  } else if (item.type === 'lamp') {
    const on = LIVE.lampOn(item, value), meaning = MON.textOf(item, 'meaning');
    write([String(on)], () => { tone(on === null ? 'ms-off' : !on ? '' : meaning === 'on' ? 'ms-on' : 'ms-' + meaning); text(node, 'ms-state', LIVE.lampText(item, on)); });
  } else if (LIVE.isMeter(item.type)) {
    const limit = ml.limits.get(item.id) || '', shown = value === null ? '–' : LIVE.numberText(value);
    write([shown, limit], () => {
      tone(value === null ? 'ms-off' : limit ? 'ms-warn' : '');
      text(node, 'ms-num', shown);
      const level = node.querySelector<SVGElement>('.ms-level');
      if (level) {
        const y = GrafcetStudioMonitorSymbols.levelY(item, value === null ? 0 : LIVE.levelAt(item, value));
        level.style.display = value === null ? 'none' : 'inline';
        level.setAttribute('y', String(y));
        level.setAttribute('height', String(MON.heightOf(item) / 2 - 2 - y));
      }
      const mark = node.querySelector<SVGElement>('.ms-mark'), at = value === null ? null : LIVE.scaleAt(item, value);
      if (mark) { mark.style.display = at === null ? 'none' : ''; mark.style.transform = `translate(${(at || 0) * MON.scaleWidth(MON.unscaled(item))}px,0)`; }
    });
  } else if (b.roles) {
    const t = ml.tracks.get(mlTrackKey(b));
    if (!t) return;
    const { state } = t, alarm = mlAlarmOf(b), [shown, info] = mlStateText(b, t, now), light = LIVE.shownState(item, state, monStops(item)).tone;
    let at = LIVE.position(item.type, state, monStops(item));
    if (item.type === 'table') {
      if (at !== null) ml.turns.set(item.id, LIVE.turnOn(ml.turns.get(item.id), at));
      at = ml.turns.get(item.id) ?? null;
    }
    const cls = alarm ? 'ms-err' : t.lost || light === 'off' ? 'ms-off' : light ? 'ms-' + light : '';
    write([shown, info, at === null ? '' : at.toFixed(4), cls, Number(state.work), Number(state.home)], () => {
      tone(cls);
      if (at !== null) monMove(item, at);
      node.querySelector('.ms-lsh')?.classList.toggle('ms-lit', state.work);
      node.querySelector('.ms-lsl')?.classList.toggle('ms-lit', state.home);
      text(mon.labels.get(item.id), 'ms-state', shown);
      text(mon.labels.get(item.id), 'ms-info', info);
    });
  }
}

const mlFolded = (group: MonItem): boolean => mon.folds.get(group.id) ?? group.props.folded === true;

/** The line of a group was clicked: folds or unfolds it, on this screen only and until the tab is designed again. */
function mlFold(id: string): void {
  const group = monItem(id);
  if (!group || mon.design) return;
  mon.folds.set(id, !mlFolded(group));
  mlDraw(Date.now());
}

/** Takes away what is hidden, and shows in the line of each group what goes on in it. Also without a PLC. */
function mlDrawGroups(): void {
  const items = monScreen().items, groups = items.filter(MON.isGroup);
  if (!groups.length && !items.some(i => i.props.hideInView === true)) return;
  const alarmOf = (item: MonItem): GrafcetStudioMonitorLive.Alarm | undefined => (mlShows() ? mlAlarmOf(ml.byId.get(item.id)) : undefined);
  const gone = MON.concealed(items, mlFolded, i => !!alarmOf(i)), key = Array.from(gone).join();
  if (ml.drawn.get('gone') !== key) {
    ml.drawn.set('gone', key);
    items.forEach(i => [mon.nodes.get(i.id), mon.labels.get(i.id)].forEach(e => e?.classList.toggle('ms-gone', gone.has(i.id))));
  }
  groups.forEach(group => {
    const node = mon.nodes.get(group.id), fold = node?.querySelector<SVGGElement>('.ms-fold');
    if (!node || !fold) return;
    const inside = MON.clusterOf(items, group).slice(1), devices = inside.filter(i => MON.specOf(i.type)?.source === 'device'), folded = mlFolded(group);
    const levels = inside.map(i => alarmOf(i)?.level || 0), errors = levels.filter(l => l === 1).length, warnings = levels.filter(l => l === 2).length;
    // One without a variable tells nothing either: it must not look like a device that is all right.
    const unread = mlShows() ? devices.filter(i => { const b = ml.byId.get(i.id); return !b || mlUnread(b); }).length : 0;
    const alarm = [errors ? errors + ' lỗi' : '', warnings ? warnings + ' cảnh báo' : ''].filter(Boolean).join(' · ');
    const info = [devices.length + ' thiết bị', mlShows() && !alarm ? 'không lỗi' : '', unread ? unread + ' chưa đọc được' : ''].filter(Boolean).join(' · ');
    const text = [folded, info, alarm].join('|');
    if (ml.drawn.get(group.id) === text) return;
    ml.drawn.set(group.id, text);
    const S = GrafcetStudioMonitorSymbols, w = MON.numberOf(group, 'width'), name = MON.textOf(group, 'label'), left = -w / 2;
    const put = (cls: string, value: string): void => { const e = fold.querySelector('.' + cls); if (e) e.textContent = value; };
    node.classList.toggle('ms-folded', folded);
    node.classList.toggle('ms-err', errors > 0);
    node.classList.toggle('ms-warn', !errors && warnings > 0);
    put('ms-fold-name', folded ? name : S.shorten(name, Math.floor((w - 28) / S.CHAR)));
    put('ms-fold-info', folded ? info : '');
    put('ms-fold-alarm', folded ? alarm : '');
    // The line is as long as its text: a number of errors is never cut off. It stays in the frame of the screen.
    const long = folded ? Math.min(MON.FRAME.w, Math.max(w, 32 + (name.length + info.length + alarm.length + 2) * S.CHAR)) : w;
    fold.querySelector('.ms-fold-bar')?.setAttribute('width', String(long));
    fold.setAttribute('transform', `translate(${Math.min(0, MON.FRAME.w - (group.x + left + long))} 0)`);
    fold.querySelector('.ms-fold-mark')?.setAttribute('d', S.foldMark(folded));
    ([['tabindex', '0'], ['role', 'button'], ['aria-expanded', String(!folded)], ['aria-label', [name || 'Cụm thiết bị', info, alarm].filter(Boolean).join(', ')]] as [string, string][])
      .forEach(([attribute, value]) => fold.setAttribute(attribute, value));
  });
}

/** Lights the pipes something flows in; worked out again only when a pump or valve has changed. */
function mlDrawPipes(): void {
  const items = monScreen().items;
  if (!items.some(MON.isPipe)) return;
  const open = new Set(items.filter(i => {
    const b = MON.gates(i.type) ? ml.byId.get(i.id) : undefined, t = b && b.roles && ml.tracks.get(mlTrackKey(b));
    return !!t && t.state.tone === 'on';
  }).map(i => i.id));
  const key = Array.from(open).join();
  if (ml.drawn.get('pipes') === key) return;
  ml.drawn.set('pipes', key);
  const flows = MON.flowing(items, i => open.has(i.id));
  items.filter(MON.isPipe).forEach(i => mon.nodes.get(i.id)?.classList.toggle('ms-flows', flows.has(i.id)));
}

/** Third and fourth line of a label. */
function mlStateText(b: MlBound, t: MlTrack, now: number): [string, string] {
  const alarm = mlAlarmOf(b);
  if (!alarm || t.lost) return [alarm ? 'LỖI' : LIVE.shownState(b.item, t.state, monStops(b.item)).text, LIVE.infoText(t, b.roles!, now)];
  return ['LỖI', alarm.text.split(':')[0] + ' · ' + LIVE.wholeText(now - alarm.since)];
}

function mlFlowText(flowId: string, now: number): { step: string; waiting: string } {
  const flow = ml.flows.get(flowId), clock = ml.clocks[flowId];
  if (!flow) return { step: flowId ? 'S–' : '', waiting: '–' };
  if (flow.watch.reason) return { step: 'không đọc được', waiting: flow.watch.reason };
  if (!clock) return { step: 'S–', waiting: '–' };
  const running = flow.steps.filter(s => clock[s.id]);
  if (!running.length) return { step: flow.watch.show === 'done' ? 'chưa có step nào xong' : 'không có step nào chạy', waiting: '–' };
  const at = ml.lostAt || now;
  const longest = running.map(s => clock[s.id]).reduce((a, c) => (c.since < a.since ? c : a));
  const step = running.map(s => 'S' + s.number + (s.label ? ' ' + s.label : '')).join(', ') + ' · ' + (longest.partial ? '≥ ' : '') + FS.durationText(at - longest.since);
  const waits = flow.waits;
  if (!waits) return { step, waiting: '–' };
  const read = fsReader(waits), ids = running.map(s => s.id);
  const name = (id: string): string => 'S' + (flow.steps.find(s => s.id === id)?.number ?? '?');
  const missing = running.filter(s => waits.byStep[s.id]).map(s => FS.missingFor(waits.byStep[s.id], ids, read, name));
  const list = Array.from(new Set(missing.reduce<string[]>((all, m) => all.concat(m.waiting, m.unread.map(u => u + ' (chưa đọc được)')), [])));
  return { step, waiting: list.join(', ') || (fs.library ? 'đủ điều kiện, step chưa chuyển' : 'chưa rõ, không đọc được Devices.json') };
}

function mlDrawBadges(): void {
  const layer = monEl<SVGGElement>('ms-badges');
  if (!layer) return;
  const byId = new Map(monScreen().items.map(i => [i.id, i] as [string, MonItem]));
  const html = !ml.alarms.some(a => !a.end) ? '' : monScreen().items.map(item => {
    const alarm = mlAlarmOf(ml.byId.get(item.id));
    if (!alarm) return '';
    // The mark goes along with a symbol that is carried by an axis.
    const box = MON.bareExtentOf(item), now = MON.placeNow(item, id => byId.get(id), carrier => mon.motion.get(carrier.id) || { dx: 0, deg: 0 });
    return `<g transform="translate(${Math.round(box.x + Math.min(box.w, MON.boxOf(item).w) + now.x - item.x)} ${Math.round(box.y + now.y - item.y)})" class="ms-badge ms-level${alarm.level}${alarm.seen ? '' : ' ms-blink'}">${GrafcetStudioMonitorSymbols.badge(alarm.level)}</g>`;
  }).join('');
  if (ml.drawn.get('badges') !== html) { ml.drawn.set('badges', html); layer.innerHTML = html; }
}

// ---- Alarms ------------------------------------------------------------------------------------------------

function mlDrawAlarms(): void {
  const box = monEl('ms-alarms');
  if (!box) return;
  const hidden = mon.design || !pm.active;
  if (box.hidden !== hidden) box.hidden = hidden;
  if (hidden || ml.alarmsShown === ml.alarms) return;
  ml.alarmsShown = ml.alarms;
  const open = ml.alarms.filter(a => !a.end).length, unseen = ml.alarms.filter(a => !a.seen).length;
  box.innerHTML = '<div class="ms-alarm-head"><b>Cảnh báo</b><span' + (open ? ' class="ms-has"' : '') + '>'
    + (open ? open + ' đang tác động' : 'Không có lỗi') + (unseen ? ' · ' + unseen + ' chưa xem' : '') + '</span><span class="ms-fill"></span>'
    + (unseen ? '<button type="button" class="ms-btn" data-seen>Đã xem tất cả</button>' : '') + '</div>'
    + (ml.alarms.length ? '<div class="ms-alarm-list">' + ml.alarms.map((a, i) => `<button type="button" class="ms-alarm${a.end ? ' ms-over' : ''} ms-level${a.level}${a.seen ? '' : ' ms-unseen'}" data-alarm="${i}">`
      + `<svg viewBox="-11 -11 22 22" aria-hidden="true" class="ms-badge ms-level${a.level}${a.seen || a.end ? '' : ' ms-blink'}">${GrafcetStudioMonitorSymbols.badge(a.level)}</svg>`
      + `<span>${a.partial ? 'trước ' : ''}${LIVE.clockText(a.since)}</span><b>${esc2(a.name)}</b><span class="ms-alarm-text">${esc2(a.text)}</span>`
      + `<span>${a.end ? 'Hết lúc ' + LIVE.clockText(a.end) : a.seen ? 'Đang tác động' : 'Chưa xem'}</span></button>`).join('') + '</div>' : '');
}

function mlAlarmsClicked(e: Event): void {
  const target = e.target as HTMLElement, row = target.closest<HTMLElement>('[data-alarm]');
  if (target.closest('[data-seen]')) { mlSeen(() => true); mlBadge(); mlDraw(Date.now()); return; }
  const alarm = row ? ml.alarms[Number(row.dataset.alarm)] : undefined;
  if (!alarm) return;
  mlSeen(a => a === alarm);
  // The screen in front first, else the first one that has the item.
  const places = ml.bounds.filter(b => mlAlarmKey(b) === alarm.key), place = places.find(b => b.screenId === mon.screenId) || places[0];
  if (place) { mon.screenId = place.screenId; mon.selected = place.item.id; }
  monRenderAll();
  if (place) revealPropsForSelection(true);
}

/** Number of alarms on the tab, seen from every other tab (tree-ui.ts builds the tabs anew at times). */
function mlBadge(): void {
  const name = document.querySelector<HTMLElement>(`#tabs-bar .tab[data-id="${MONITOR_TAB_ID}"] .tab-name`);
  if (!name) return;
  const open = pm.active ? ml.alarms.filter(a => !a.end) : [], old = name.parentElement?.querySelector<HTMLElement>('.ms-tab-badge');
  const text = open.length ? String(open.length) : '', cls = 'ms-tab-badge' + (open.some(a => a.level === 1) ? '' : ' ms-tab-warn');
  if (old && old.textContent === text && old.className === cls) return;
  old?.remove();
  if (!text) return;
  const badge = document.createElement('span');
  badge.className = cls;
  badge.textContent = text;
  badge.title = text + ' cảnh báo đang tác động';
  name.after(badge);
}

// ---- Detail panel (Properties while viewing) ---------------------------------------------------------------

function mlUses(b: MlBound): GrafcetStudioMonitorScreen.Use[] { return mon.uses.get(b.device!.label.toLowerCase()) || []; }

/** The panel is built once per picked item; after that only its cells change, so a click or the scroll is not lost. */
function mlBuildPane(box: HTMLElement): void {
  const cells: MlCell[] = [];
  const cell = (cls: string, get: MlCell): string => { cells.push(get); return `<span class="${cls}" data-c></span>`; };
  const row = (label: string, get: MlCell): string => `<div class="pg-row"><div class="pg-name">${esc2(label)}</div><div class="pg-val">${cell('ms-cell', get)}</div></div>`;
  const item = monSelected();
  const back = '<button type="button" class="btn" data-back>Danh sách thiết bị</button>';
  const chip = (id: string): MlCell => () => {
    const b = ml.byId.get(id), t = b && b.roles && ml.tracks.get(mlTrackKey(b));
    // Before a connection nothing is bound: the project says whether the device is there.
    const shown = monItem(id);
    if (!b || !t || !mlShows()) return [shown && MON.deviceOf(shown, mon.catalog) ? '–' : MON_UNASSIGNED];
    const { text, tone } = LIVE.shownState(b.item, t.state, monStops(b.item));
    return mlAlarmOf(b) ? ['LỖI', 'ms-err'] : [text, t.lost || tone === 'off' ? 'ms-off' : tone ? 'ms-' + tone : ''];
  };
  let html: string;
  if (!item) {
    const devices = monScreen().items.filter(i => MON.specOf(i.type)?.source === 'device');
    html = monGroup('ms-devices', 'Thiết bị', devices.map(i => `<button type="button" class="ms-dev" data-pick="${esc2(i.id)}"><span><b>${esc2(i.variable || '?')}</b>`
      + `<small>${esc2(MON.deviceOf(i, mon.catalog)?.comment || '')}</small></span>${cell('ms-chip' + (i.type === 'pump' || i.type === 'mixer' ? ' ms-motor' : ''), chip(i.id))}</button>`).join('')
      + '<div class="pg-hint">' + (devices.length ? 'Bấm một thiết bị để xem chi tiết.' : 'Màn hình này chưa có thiết bị.') + '</div>');
  } else if (item.type === 'step') {
    const id = MON.textOf(item, 'flowId'), known = (project.diagrams || []).some(d => d.id === id);
    html = monGroup('ms-face', 'Step của flow', `<div class="ms-face"><b>${esc2(monFlowText(item).title)}</b></div>`
      + row('Step', () => [mlShows() ? mlFlowText(id, Date.now()).step : '–']) + row('Đang chờ', () => [mlShows() ? mlFlowText(id, Date.now()).waiting : '–']))
      + `<div class="ms-prop-actions">${known ? `<button type="button" class="btn a" data-flow="${esc2(id)}">Mở sơ đồ</button>` : ''}${back}</div>`;
  } else {
    const b = ml.byId.get(item.id) || mlBindOne(item), device = b && b.device;
    if (device && b.roles) {
      const roles = b.roles, state = (): MlTrack | undefined => (mlShows() ? ml.tracks.get(mlTrackKey(b)) : undefined);
      const took = (key: 'work' | 'home' | 'at'): MlCell => () => { const ms = state()?.took[key]; return [ms === undefined ? '–' : FS.durationText(ms)]; };
      const kind = MON.kindOf(item.type), points = kind === 'servo' && mon.points.has(device.label.toLowerCase()) ? monStops(item) : [];
      const uses = mlUses(b), flows = new Set(uses.map(u => u.flowId));
      const running = (u: GrafcetStudioMonitorScreen.Use): MlCell => () => [mlShows() && ml.clocks[u.flowId]?.[u.stepId] ? (ml.flows.get(u.flowId)?.watch.show === 'done' ? 'đã xong' : 'đang chạy') : ''];
      html = `<div class="ms-face"><b>${esc2(device.label)}</b><small>${esc2(device.comment)}</small>${cell('ms-big' + (roles.process === 'motor' ? ' ms-motor' : ''), () => { const [text, cls] = chip(item.id)(); return [text, cls]; })}`
        + cell('ms-why', () => { const t = state(), alarm = mlAlarmOf(b); return [alarm ? alarm.text : t ? LIVE.infoText(t, roles, Date.now()) : '']; }) + '</div>'
        + monGroup('ms-live', 'Thông tin', row('Ở trạng thái này', () => { const t = state(); return [t && !t.lost && t.state.tone !== 'off' ? LIVE.lastingText(t, Date.now()) : '–']; })
          + (kind === 'servo' ? row('Đi điểm gần nhất', took('at')) : kind === 'robot' ? row('Lần chạy gần nhất', took('at'))
            : roles.process === 'motor' ? row('Khởi động gần nhất', took('work')) : roles.process === 'valve' ? row('Mở gần nhất', took('work')) + row('Đóng gần nhất', took('home')) : row('Đi ra gần nhất', took('work')) + row('Đi về gần nhất', took('home'))))
        + (points.length ? monGroup('ms-points', 'Bảng điểm', points.map(p => row(p.point + (p.name ? ' ' + p.name : ''), () => {
          const t = state(), here = !!t && !t.lost && t.state.point === p.point;
          return [(p.position === null ? '–' : LIVE.numberText(p.position) + (p.unit ? ' ' + p.unit : '')) + (here ? (t!.state.key === 'go' ? ' ← đang tới' : ' ←') : ''), here ? 'ms-here' : ''];
        })).join('')) : '')
        + monGroup('ms-uses', 'Step điều khiển', uses.map(u => `<button type="button" class="ms-use" data-flow="${esc2(u.flowId)}" data-step="${esc2(u.stepId)}">`
          + `<span>${esc2((flows.size > 1 ? (project.diagrams || []).find(d => d.id === u.flowId)?.name + ' · ' : '') + 'S' + u.stepNumber + (u.stepLabel ? ' ' + u.stepLabel : '') + ': ' + u.signal + (u.value ? ' = ' + u.value : ''))}</span>`
          + cell('ms-chip ms-run', running(u)) + '</button>').join('') || '<div class="pg-hint">Chưa có step nào điều khiển thiết bị này.</div>');
    } else {
      const tag = b ? b.tags[''] : '';
      html = `<div class="ms-face"><b>${esc2(MON.textOf(item, 'label') || item.variable || MON_UNASSIGNED)}</b></div>`
        + (b ? monGroup('ms-signals', 'Tín hiệu', mlSignalRow(item.variable || '', tag, cell)) : '<div class="pg-hint">Vật này chưa được gán biến, hoặc biến không còn trong project.</div>')
        + (b && LIVE.isMeter(item.type) && LIVE.hasLimit(item) ? monGroup('ms-live', 'Ngưỡng', row('Trạng thái', () => {
          const limit = ml.limits.get(item.id) || '';
          return [mlShows() && mlRead(tag) !== null ? LIVE.limitText(item, limit) || 'Trong ngưỡng' : '–', limit ? 'ms-warn' : ''];
        })) : '');
    }
    html += `<div class="ms-prop-actions">${back}</div>`;
  }
  box.innerHTML = html;
  ml.cells = Array.from(box.querySelectorAll<HTMLElement>('[data-c]')).map((el, i) => ({ el, base: el.className, get: cells[i] }));
  mlFillPane();
}

/** Before a connection nothing is bound, but the names and tags of an item can be shown already. */
function mlBindOne(item: MonItem): MlBound | undefined { return LIVE.bind([{ ...monScreen(), items: [item] }], mon.catalog, fs.library, mlResolver())[0]; }

/** The one variable of a lamp, number or tank. The signals of a device are not listed: too many to be read at a glance. */
function mlSignalRow(name: string, tag: string, cell: (cls: string, get: MlCell) => string): string {
  return `<div class="ms-sig" title="${esc2(tag)}"><span>${esc2(name)}</span><span class="ms-tagname">${tag && tag.toLowerCase() !== name.toLowerCase() ? esc2(tag) : ''}</span>`
    + cell('ms-sigval', () => {
      if (!mlShows() || !tag) return ['–'];
      const value = mlRead(tag), reading = pm.readings[GrafcetStudioPlcMonitor.api.parseStepAddress(tag).tag];
      return value !== null ? [LIVE.numberText(value), value ? 'ms-set' : ''] : reading ? ['✕', 'ms-off', reading.error || 'Không đọc được'] : ['…'];
    }) + '</div>';
}

function mlFillPane(): void {
  ml.cells.forEach(({ el, base, get }) => {
    const [text, cls, title] = get(), full = cls ? base + ' ' + cls : base;
    if (el.textContent !== text) el.textContent = text;
    if (el.className !== full) el.className = full;
    if (title !== undefined && el.title !== title) el.title = title;
  });
}

function mlPaneClicked(e: Event): void {
  const button = (e.target as HTMLElement).closest<HTMLElement>('[data-pick], [data-flow], [data-back]');
  if (!button) return;
  if (button.dataset.back !== undefined) monSelect('');
  else if (button.dataset.pick) monSelect(button.dataset.pick);
  else if (button.dataset.step) flowStatusShowStep(button.dataset.flow || '', button.dataset.step);
  else flowStatusOpen(button.dataset.flow || '');
}
