"use strict";

// "Monitoring" tab (docs/DESIGN_MONITOR_SCREEN.md): shows the monitoring screens of the project. This file has the panel,
// the drawing and the zoom; monitor-designer-ui.ts edits a screen, monitor-live-ui.ts shows the PLC's values on it,
// monitor-screen.ts is the model. Symbols are drawn at their start position.

type MonScreen = GrafcetStudioProject.MonitorScreen;
type MonItem = GrafcetStudioProject.MonitorItem;

declare const MONITOR_TAB_ID: string;

const MON = GrafcetStudioMonitorScreen;
/** Room around the frame, so its line and an alarm mark at the edge are seen whole. */
const MON_MARGIN = 12;
/** All that can be seen: zoomed out no further than this, and never moved out of it. */
const MON_FULL: GrafcetStudioMonitorScreen.Box = { x: -MON_MARGIN, y: -MON_MARGIN, w: MON.FRAME.w + 2 * MON_MARGIN, h: MON.FRAME.h + 2 * MON_MARGIN };
const MON_ZOOM_MAX = 6;
const MON_UNIT_COLORS = ['#2dd4bf', '#818cf8', '#c084fc', '#fb923c'];
const MON_UNASSIGNED = 'CHƯA GÁN';

const mon = {
  /** The project the state below belongs to: another one (new, imported, restored) starts afresh. */
  project: null as GrafcetStudioProject.Project | null,
  /** Text of project.monitorScreens after the last change made here; a difference means it changed elsewhere. */
  known: '',
  screenId: '',
  selected: '',
  design: false,
  grid: true,
  /** Part of the frame seen, and the screen it belongs to: another screen starts with the whole frame. */
  view: { ...MON_FULL },
  viewOf: '',
  history: MON.newHistory(),
  catalog: { devices: [], tags: [] } as GrafcetStudioMonitorScreen.Catalog,
  /** What the flows do with each device. */
  uses: new Map<string, GrafcetStudioMonitorScreen.Use[]>(),
  constants: new Map<string, number>(),
  /** Request that is writing points to the workbook, and the points. */
  adding: '',
  addingPoints: [] as GrafcetStudioProject.ServoPoint[],
  /** Points sheet by servo variable, the name in lower case. */
  points: new Map<string, GrafcetStudioProject.ServoPoint[]>(),
  /** Points shown on each servo axis or table, by item id; found again after every drawing. */
  stops: new Map<string, GrafcetStudioMonitorLive.Stop[]>(),
  /** How far each moving part is drawn from its start, by item id; absent = at the start. */
  motion: new Map<string, GrafcetStudioMonitorScreen.Motion>(),
  /** "Thử chuyển động": how far along its way each axis was put by hand, 0 to 1. */
  tries: new Map<string, number>(),
  /** Groups folded or unfolded by hand while viewing, by item id; absent = as designed. Never saved. */
  folds: new Map<string, boolean>(),
  /** The next item clicked is to carry the picked one. */
  attaching: false,
  /** "Ống nối" is on: ports are shown and clicked, two make a pipe. `pipeFrom`: the first one, once clicked. */
  piping: false,
  pipeFrom: null as GrafcetStudioMonitorScreen.PipeEnd | null,
  /** Drawn symbols by item id, and the groups that put them in place (with what they carry inside). */
  nodes: new Map<string, SVGGElement>(),
  places: new Map<string, SVGGElement>(),
  labels: new Map<string, SVGGElement>(),
  /** Pictures drawn, by item id: a new element would be empty for a moment. */
  images: new Map<string, SVGImageElement>()
};

const monEl = <T extends Element = HTMLElement>(id: string): T | null => document.getElementById(id) as unknown as T | null;

function monitorTabOpen(): boolean { return activeDiagramId === MONITOR_TAB_ID; }

function monScreens(): MonScreen[] { return project.monitorScreens || (project.monitorScreens = []); }
function monScreen(): MonScreen { return monScreens().find(s => s.id === mon.screenId) || monScreens()[0]; }
function monSelected(): MonItem | undefined { return monScreen().items.find(i => i.id === mon.selected); }

/** Called when the tab opens (project.js). */
function renderMonitorTab(): void {
  monSync();
  monReadCatalog();
  mon.piping = false;
  monRenderAll();
  // It can name the symbol of a device; while the PLC is read it was asked for already.
  if (!pm.active) flowStatusLoadLibrary();
}

/** Entry of a struct in Devices.json, once that was read. */
function monLibraryDevice(format: string): GrafcetStudioDeviceLibrary.FileDevice | undefined {
  return ((fs.library && fs.library.devices) || []).find((d): d is GrafcetStudioDeviceLibrary.FileDevice => !!d && String(d.deviceId || '').trim().toLowerCase() === format.trim().toLowerCase());
}

/** Devices.json arrived: shows the devices anew where it names another symbol for them. */
function monLibraryArrived(): void {
  if (!monitorTabOpen() || mon.project !== project) return;
  const symbols = (): string => mon.catalog.devices.map(d => d.symbol).join(), before = symbols();
  monReadCatalog();
  if (mon.design && symbols() !== before) monRenderProps();
}

/** Takes over what changed outside the tab: another project, or screens added by an import. Undo cannot reach across that. */
function monSync(): void {
  if (mon.project === project && JSON.stringify(monScreens()) === mon.known) return;
  const sameProject = mon.project === project;
  mon.project = project;
  project.monitorScreens = MON.normalizeScreens(project.monitorScreens);
  if (!project.monitorScreens.length) project.monitorScreens.push(MON.newScreen([]));
  mon.known = JSON.stringify(project.monitorScreens);
  mon.history = MON.newHistory();
  mon.selected = '';
  if (sameProject) return;
  mon.folds.clear();
  mon.screenId = project.monitorScreens[0].id;
  // Nothing drawn yet: start with the library open.
  mon.design = project.monitorScreens.every(s => !s.items.length);
}

/** What the project has to bind items to, as it is now. Also for the MCP tools, with the tab closed. */
function monProjectCatalog(): GrafcetStudioMonitorScreen.Catalog {
  const cache = new Map<string, GrafcetStudioProject.DeviceSignal[]>();
  return MON.catalog(gvtGetEntries().map(entry => ({
    label: entry.label, format: entry.format, comment: String((entry.data as { comment?: string }).comment || ''),
    signals: entry.source === 'unit' ? gvtGetUnitSigList() : varsGetApi().gvtGetSigList(varsGetContext(), entry.data as GrafcetStudioProject.ProjectVariable, cache)
  })), format => GrafcetStudioDeviceLibrary.monitorRoles(monLibraryDevice(format))?.symbol || '');
}

function monReadCatalog(): void {
  mon.catalog = monProjectCatalog();
  mon.points.clear();
  (project.servoPoints || []).forEach(p => { const key = String(p.variable).toLowerCase(); mon.points.set(key, (mon.points.get(key) || []).concat(p)); });
  mon.constants = GrafcetStudioConstants.numbers(project.constants);
  mon.stops.clear();
  mon.uses = MON.usesByDevice((project.diagrams || []).map(d => ({ id: d.id, steps: pmStepsOf(d.id) })));
}

// ---- Drawing -----------------------------------------------------------------------------------------------

function monRenderAll(props = true): void {
  if (!monScreens().some(s => s.id === mon.screenId)) mon.screenId = monScreens()[0].id;
  if (!monSelected()) mon.selected = '';
  mon.attaching = false;
  if (!mon.design || !MON.room(monScreen())) mon.piping = false;
  if (!mon.piping || !monItem(mon.pipeFrom?.itemId)) mon.pipeFrom = null;
  monBuildPanel();
  monEl('monitor-main-panel')?.classList.toggle('ms-design', mon.design);
  monRenderBar();
  monRenderScreen();
  monitorLiveRendered();
  if (props) monRenderProps();
  historyUpdateUi();
}

function monBuildPanel(): void {
  const panel = monEl('monitor-main-panel');
  if (!panel || panel.firstElementChild) return;
  panel.innerHTML = '<div class="ms-bar"><div class="ms-group" id="ms-screens" role="group" aria-label="Màn hình"></div><span class="ms-fill"></span>'
    + '<div class="ms-group" id="ms-tools" role="group" aria-label="Công cụ thiết kế"></div><button type="button" class="ms-btn ms-main" id="ms-mode"></button></div>'
    + '<div class="ms-work"><aside class="ms-lib" id="ms-lib" aria-label="Thư viện ký hiệu"></aside>'
    + '<div class="ms-canvas"><svg id="ms-svg" role="group" aria-label="Màn hình giám sát"></svg>'
    + '<p class="ms-hint" id="ms-hint"></p><div class="ms-group ms-zoom">'
    + '<button type="button" class="ms-btn" data-zoom="0.8" aria-label="Thu nhỏ">−</button><button type="button" class="ms-btn" data-zoom="1.25" aria-label="Phóng to">+</button>'
    + '<button type="button" class="ms-btn" data-zoom="0">Vừa khung</button></div></div></div>'
    + '<section class="ms-alarms" id="ms-alarms" aria-label="Cảnh báo" hidden></section>'
    + '<div class="ms-foot" id="ms-foot" role="status"></div>';
  panel.querySelector('.ms-zoom')?.addEventListener('click', e => {
    const button = (e.target as HTMLElement).closest<HTMLElement>('[data-zoom]');
    if (button) monZoom(Number(button.dataset.zoom));
  });
  monEl<SVGSVGElement>('ms-svg')?.addEventListener('wheel', e => { e.preventDefault(); monZoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, monPoint(e)); }, { passive: false });
  monEl('ms-alarms')?.addEventListener('click', mlAlarmsClicked);
  monEl('ms-foot')?.addEventListener('click', e => { if ((e.target as HTMLElement).closest('[data-connect]')) showPlcMonitor(); });
  monInitDesigner(panel);
}

function monFlowText(item: MonItem): GrafcetStudioMonitorSymbols.FlowText {
  const flow = (project.diagrams || []).find(d => d.id === MON.textOf(item, 'flowId'));
  const unitAt = flow ? (project.units || []).findIndex(u => u.id === flow.unitId) : -1;
  return {
    title: flow ? (unitAt >= 0 ? project.units[unitAt].name + ' · ' : '') + flow.name : 'Chưa chọn flow',
    step: flow ? 'S–' : '', waiting: '–', color: unitAt >= 0 ? MON_UNIT_COLORS[unitAt % MON_UNIT_COLORS.length] : '#8d95a1'
  };
}

/**
 * What is needed to draw a screen. The functions that make its SVG take this and nothing of `mon`: the tab and the
 * preview of an AI proposal (mcp-monitor.ts) are drawn by the same ones.
 */
interface MonView {
  items: MonItem[];
  below: Map<string, MonItem[]>;
  find: (id: string | undefined) => MonItem | undefined;
  catalog: GrafcetStudioMonitorScreen.Catalog;
  stops: (item: MonItem) => GrafcetStudioMonitorLive.Stop[];
  /** The item can be picked: with the mouse and with Tab. */
  acts: (item: MonItem) => boolean;
  /** Called when a picture that was not read yet is there. */
  arrived: (id: string) => void;
}

/** The screen of the tab. */
function monTabView(): MonView {
  const items = monScreen().items;
  return { items, below: MON.carriedBy(items), find: monItem, catalog: mon.catalog, stops: monStops, acts: item => mon.design || monOpens(item), arrived: monPictureArrived };
}

function monLabelText(item: MonItem, catalog: GrafcetStudioMonitorScreen.Catalog): GrafcetStudioMonitorSymbols.LabelText {
  const device = MON.deviceOf(item, catalog);
  return { tag: item.variable || '?', name: device ? device.comment : '', state: device ? '–' : MON_UNASSIGNED };
}

function monItemName(item: MonItem, find = monItem): string {
  const kind = MON.specOf(item.type)?.name || 'Ký hiệu của bản mới hơn';
  if (MON.isPipe(item)) return kind + ' ' + (['from', 'to'] as const).map(key => { const end = find(MON.endOf(item, key).itemId); return end ? monItemName(end, find) : '?'; }).join(' → ');
  return [kind, item.variable || MON.textOf(item, item.type === 'text' ? 'text' : 'label')].filter(Boolean).join(' ');
}

/** Kinds that show something of their own when picked while viewing. */
const monOpens = (item: MonItem): boolean => ['device', 'bool', 'number'].indexOf(MON.specOf(item.type)?.source || '') >= 0 && ['text', 'rect', 'picture'].indexOf(item.type) < 0 || item.type === 'step';
const monPlace = (item: MonItem): string => `translate(${item.x} ${item.y}) rotate(${item.angle})`;
/** The same place, seen from the item that carries it. */
function monPlaceIn(item: MonItem, carrier?: MonItem): string {
  if (!carrier) return monPlace(item);
  const p = MON.toLocal(carrier, item.x, item.y);
  return monPlace({ ...item, x: p.x, y: p.y, angle: item.angle - carrier.angle });
}
function monItem(id: string | undefined): MonItem | undefined { return id ? monScreen().items.find(i => i.id === id) : undefined; }
/** The item this one goes along with; none in a group, which only frames it. */
function monCarrier(item: MonItem): MonItem | undefined { const carrier = monItem(item.parentId); return carrier && !MON.isGroup(carrier) ? carrier : undefined; }
const monLabelPlace = (item: MonItem): string => `translate(${item.x + MON.numberOf(item, 'labelX')} ${item.y + MON.numberOf(item, 'labelY')})`;

/** Points of a servo item, by what monReadCatalog read last. */
function monStopsNow(item: MonItem): GrafcetStudioMonitorLive.Stop[] {
  const key = (item.variable || '').toLowerCase();
  return MON.kindOf(item.type) === 'servo' ? GrafcetStudioMonitorLive.stopsOf(item, mon.uses.get(key) || [], mon.points.get(key), mon.constants) : [];
}

function monStops(item: MonItem): GrafcetStudioMonitorLive.Stop[] {
  if (MON.kindOf(item.type) !== 'servo') return [];
  let stops = mon.stops.get(item.id);
  if (!stops) mon.stops.set(item.id, stops = monStopsNow(item));
  return stops;
}

function monPictureText(item: MonItem, arrived: (id: string) => void): GrafcetStudioMonitorSymbols.PictureText {
  const id = MON.textOf(item, 'image');
  if (!id) return { href: '', note: 'Chưa chọn ảnh' };
  const view = GrafcetStudioMonitorPictures.view(id, arrived);
  return { href: view.url, note: view.state === 'missing' ? 'Không tìm thấy ảnh' : '' };
}

/** A picture was read from the store: draws the items that show it. */
function monPictureArrived(id: string): void {
  if (!monitorTabOpen() || mon.project !== project) return;
  const shows = (item: MonItem | undefined): boolean => !!item && item.type === 'picture' && item.props.image === id;
  monScreen().items.filter(shows).forEach(item => {
    const node = mon.nodes.get(item.id), b = MON.boxOf(item);
    if (node) node.innerHTML = `<rect class="ms-hit" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="4"/>` + GrafcetStudioMonitorSymbols.symbol(item, undefined, [], monPictureText(item, monPictureArrived));
    if (node) monKeepPictures(node);
  });
  if (mon.design && shows(monSelected())) monRenderProps();
}

/** Puts the picture elements drawn before in the place of the new ones, so they do not blink while something is changed. */
function monKeepPictures(root: Element): void {
  root.querySelectorAll<SVGImageElement>('.ms-picture').forEach(fresh => {
    const id = fresh.closest<SVGGElement>('[data-id]')?.dataset.id || '', old = mon.images.get(id);
    if (!old || old.getAttribute('href') !== fresh.getAttribute('href')) { mon.images.set(id, fresh); return; }
    Array.from(fresh.attributes).forEach(a => { if (old.getAttribute(a.name) !== a.value) old.setAttribute(a.name, a.value); });
    fresh.replaceWith(old);
  });
}

/** An item with everything it carries: that lies in a group of its own, which goes with the moving part. */
function monNodeHtml(view: MonView, item: MonItem, carrier?: MonItem): string {
  const drawn = MON.unscaled(item), scale = MON.scaleOf(item), b = MON.boxOf(drawn), carried = (view.below.get(item.id) || []).map(i => monNodeHtml(view, i, item)).join('');
  const act = view.acts(item), stops = view.stops(item).map(s => s.at);
  return `<g data-at="${esc2(item.id)}" transform="${monPlaceIn(item, carrier)}"><g class="ms-item${act ? ' ms-act' : ''}${item.props.hideInView === true ? ' ms-faint' : ''}" data-id="${esc2(item.id)}"${scale === 1 ? '' : ` transform="scale(${scale})"`}${act ? ` tabindex="0" role="button" aria-label="${esc2(monItemName(item, view.find))}"` : ''}>`
    + `<rect class="ms-hit" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="4"/>${GrafcetStudioMonitorSymbols.symbol(drawn, item.type === 'step' ? monFlowText(item) : undefined, stops, item.type === 'picture' ? monPictureText(item, view.arrived) : undefined)}</g>${carried ? `<g class="ms-moves">${carried}</g>` : ''}</g>`;
}

function monIndexNodes(root: Element): void {
  monKeepPictures(root);
  root.querySelectorAll<SVGGElement>('[data-id]').forEach(e => mon.nodes.set(e.dataset.id || '', e));
  root.querySelectorAll<SVGGElement>('[data-at]').forEach(e => mon.places.set(e.dataset.at || '', e));
}

/** Puts the moving part of an item, and what it carries, `at` that part of its way. */
function monMove(item: MonItem, at: number): void {
  const node = mon.nodes.get(item.id), place = mon.places.get(item.id);
  if (!node || !place) return;
  if (item.type === 'gripper') {
    const closed = (MON.textOf(item, 'closed') === 'home' ? 1 - at : at) * 4;
    node.querySelectorAll<SVGElement>('.ms-jaw').forEach((jaw, i) => { jaw.style.transform = `translate(0,${i ? -closed : closed}px)`; });
    return;
  }
  if (!MON.moves(item)) return;
  const motion = MON.motionOf(item, at);
  mon.motion.set(item.id, motion);
  const turns = motion.deg || item.type === 'rotary' || item.type === 'table', own = motion.dx / MON.scaleOf(item);
  // The symbol is drawn larger or smaller as a whole, its way with it; what it carries is not.
  ([[node, own], [place, motion.dx]] as [SVGGElement, number][]).forEach(([e, dx]) => e.querySelectorAll<SVGElement>(':scope > .ms-moves')
    .forEach(part => { part.style.transform = turns ? `rotate(${motion.deg}deg)` : `translate(${dx}px,0)`; }));
  const rail = item.type === 'servo' ? node.querySelector<SVGElement>('.ms-reach') : null;
  if (rail) rail.style.transform = `scaleX(${MON.railReach(own)})`;
}

function monLabelHtml(view: MonView, item: MonItem): string {
  return `<g class="ms-item ms-label ms-act${item.type === 'pump' || item.type === 'mixer' ? ' ms-motor' : ''}${item.props.hideInView === true ? ' ms-faint' : ''}" data-label="${esc2(item.id)}" transform="${monLabelPlace(item)}">${GrafcetStudioMonitorSymbols.deviceLabel(item, monLabelText(item, view.catalog))}</g>`;
}

function monPipeHtml(view: MonView, pipe: MonItem): string {
  const route = MON.routeOf(pipe, view.find);
  return route ? `<g class="ms-item ms-pipe" data-id="${esc2(pipe.id)}"${view.acts(pipe) ? ` tabindex="0" role="button" aria-label="${esc2(monItemName(pipe, view.find))}"` : ''}>${GrafcetStudioMonitorSymbols.pipe(route)}</g>` : '';
}

/** Draws the way of the pipes at these items again, after the items were moved. */
function monMovePipes(items: MonItem[]): void {
  const byId = new Map(monScreen().items.map(i => [i.id, i] as [string, MonItem]));
  MON.pipesAt(monScreen().items, items.map(i => i.id)).forEach(pipe => {
    const node = mon.nodes.get(pipe.id), route = MON.routeOf(pipe, id => byId.get(id));
    if (!node || !route) return;
    const { line, arrow } = GrafcetStudioMonitorSymbols.pipePath(route);
    node.querySelectorAll('path:not(.ms-pipe-arrow)').forEach(path => path.setAttribute('d', line));
    node.querySelector('.ms-pipe-arrow')?.setAttribute('transform', arrow);
  });
}

/** Everything on a screen, lowest first. Labels lie above it all: nothing hides the name of a device. */
function monScreenHtml(view: MonView): string {
  const { under, pipes, above } = MON.layersOf(view.items), draw = (item: MonItem): string => monNodeHtml(view, item);
  return under.map(draw).join('') + pipes.map(p => monPipeHtml(view, p)).join('') + above.map(draw).join('')
    + view.items.filter(MON.hasLabel).map(i => monLabelHtml(view, i)).join('');
}

function monRenderScreen(): void {
  const svg = monEl<SVGSVGElement>('ms-svg');
  if (!svg) return;
  const screen = monScreen();
  // Everything is drawn at its start again.
  mon.motion.clear(); mon.tries.clear(); mon.stops.clear(); mon.nodes.clear(); mon.places.clear();
  svg.innerHTML = (mon.design ? '<defs><pattern id="ms-dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1"/></pattern></defs>' : '') + ['ms-frame', mon.design ? 'ms-dots' : ''].filter(Boolean).map(cls => `<rect class="${cls}" width="${MON.FRAME.w}" height="${MON.FRAME.h}"/>`).join('')
    + monScreenHtml(monTabView()) + '<g id="ms-badges"></g><g id="ms-over"></g>';
  monIndexNodes(svg);
  mon.images.forEach((image, id) => { if (!image.isConnected) mon.images.delete(id); });
  mon.labels = new Map(Array.from(svg.querySelectorAll<SVGGElement>('[data-label]')).map(e => [e.dataset.label || '', e] as [string, SVGGElement]));
  if (mon.viewOf !== screen.id) { mon.viewOf = screen.id; monSetView(MON_FULL.x, MON_FULL.y, MON_FULL.w); }
  monRenderSelection();
  monRenderHint();
  const foot = monEl('ms-foot');
  if (!foot || !mon.design) return;
  foot.dataset.html = '';   // no longer the line monitor-live-ui.ts wrote
  foot.textContent = screen.items.length + '/' + MON.MAX_ITEMS + ' vật' + (MON.room(screen) ? '' : '. Đã đủ, hãy thêm màn hình mới để vẽ tiếp');
}

function monRenderHint(): void {
  const hint = monEl('ms-hint'), item = monSelected(), attaching = mon.attaching && !!item;
  if (!hint) return;
  hint.hidden = !attaching && !mon.piping && monScreen().items.length > 0;
  hint.classList.toggle('ms-hint-top', attaching || mon.piping);
  monEl('monitor-main-panel')?.classList.toggle('ms-attaching', attaching);
  hint.textContent = attaching ? 'Bấm vào vật sẽ mang ' + monItemName(item!) + ' theo. Esc để thôi.'
    : mon.piping ? (!monScreen().items.some(i => MON.portsOf(i).length) ? 'Chưa có gì để nối: đặt bơm, van, bồn hoặc đầu ống trước. Esc để thôi.'
      : mon.pipeFrom ? 'Bấm đầu nối ống đi tới. Esc để chọn lại.' : 'Bấm đầu nối ống đi ra. Esc để thôi.')
    : mon.design ? 'Kéo ký hiệu từ bên trái vào đây.' : 'Màn hình này chưa có gì. Bấm Thiết kế để vẽ.';
}

/** Frame and resize handle of the picked item, a line to what carries it, and dashed boxes around what it carries. */
function monRenderSelection(): void {
  const item = monSelected();
  mon.nodes.forEach((node, id) => node.classList.toggle('ms-picked', !!item && id === item.id));
  mon.labels.forEach((node, id) => node.classList.toggle('ms-picked', !!item && id === item.id));
  const over = monEl<SVGGElement>('ms-over'), handle = mon.design && item && MON.handleOf(item);
  if (!over) return;
  if (mon.piping) { over.innerHTML = monPortsHtml(); return; }
  // Shown where things stand at the start, so not while an axis is tried out.
  if (!item || !mon.design || mon.tries.size) { over.innerHTML = ''; return; }
  const carrier = monCarrier(item);
  over.innerHTML = MON.clusterOf(monScreen().items, item).slice(1).map(i => {
    const b = MON.boxOf(i);
    return `<rect class="ms-carried" transform="${monPlace(i)}" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="4"/>`;
  }).join('') + (carrier ? `<path class="ms-link" d="M${item.x} ${item.y}L${carrier.x} ${carrier.y}"/><circle class="ms-link-end" cx="${carrier.x}" cy="${carrier.y}" r="5"/>` : '')
    + (handle ? `<g transform="${monPlace(item)}"><circle class="ms-handle" data-handle cx="${handle.x}" cy="${handle.y}" r="6"/></g>` : '');
}

/** Every port of the screen, to click on. */
function monPortsHtml(): string {
  const first = mon.pipeFrom;
  return monScreen().items.map(item => MON.portsOf(item).map((_, port) => {
    const p = MON.portAt(item, port)!, picked = !!first && first.itemId === item.id && first.port === port;
    return `<g class="ms-port${picked ? ' ms-port-on' : ''}" data-port="${port}" data-of="${esc2(item.id)}" transform="translate(${p.x} ${p.y})" tabindex="0" role="button" aria-label="Đầu nối ${port + 1} của ${esc2(monItemName(item))}"><circle class="ms-hit" r="12"/><circle class="ms-port-dot" r="5"/></g>`;
  }).join('')).join('');
}

// ---- Zoom --------------------------------------------------------------------------------------------------

function monSetView(x: number, y: number, width: number): void {
  const w = Math.max(MON_FULL.w / MON_ZOOM_MAX, Math.min(MON_FULL.w, width)), h = w * MON_FULL.h / MON_FULL.w;
  mon.view = {
    x: Math.max(MON_FULL.x, Math.min(MON_FULL.x + MON_FULL.w - w, x)),
    y: Math.max(MON_FULL.y, Math.min(MON_FULL.y + MON_FULL.h - h, y)), w, h
  };
  monEl<SVGSVGElement>('ms-svg')?.setAttribute('viewBox', [mon.view.x, mon.view.y, w, h].join(' '));
}

/** factor > 1 = larger, 0 = the whole frame. `at` stays under the pointer. */
function monZoom(factor: number, at = { x: mon.view.x + mon.view.w / 2, y: mon.view.y + mon.view.h / 2 }): void {
  const w = factor ? Math.max(MON_FULL.w / MON_ZOOM_MAX, Math.min(MON_FULL.w, mon.view.w / factor)) : MON_FULL.w, k = w / mon.view.w;
  monSetView(at.x - (at.x - mon.view.x) * k, at.y - (at.y - mon.view.y) * k, w);
}

/** Pointer position on the screen being drawn. */
function monPoint(e: MouseEvent): { x: number; y: number } {
  const matrix = monEl<SVGSVGElement>('ms-svg')?.getScreenCTM();
  const p = new DOMPoint(e.clientX, e.clientY);
  return matrix ? p.matrixTransform(matrix.inverse()) : p;
}
