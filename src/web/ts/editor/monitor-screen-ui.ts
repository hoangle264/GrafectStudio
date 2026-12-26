"use strict";

// "Giám sát" tab (docs/DESIGN_MONITOR_SCREEN.md): shows the monitoring screens of the project. This file has the panel,
// drawing, zoom and pan; monitor-designer-ui.ts edits a screen, monitor-live-ui.ts shows the PLC's values on it,
// monitor-screen.ts is the model. Symbols are drawn at their start position.

type MonScreen = GrafcetStudioProject.MonitorScreen;
type MonItem = GrafcetStudioProject.MonitorItem;
type MonBox = GrafcetStudioMonitorScreen.Box;

declare const MONITOR_TAB_ID: string;

const MON = GrafcetStudioMonitorScreen;
const MON_EMPTY_VIEW: MonBox = { x: 0, y: 0, w: 1000, h: 560 };
const MON_MIN_W = 150;
const MON_MAX_W = 12000;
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
  views: {} as Record<string, MonBox>,
  history: MON.newHistory(),
  catalog: { devices: [], tags: [] } as GrafcetStudioMonitorScreen.Catalog,
  /** What the flows do with each device. */
  uses: new Map<string, GrafcetStudioMonitorScreen.Use[]>(),
  /** Items out of view while the screen is shown: not drawn, not updated. */
  hidden: new Set<string>(),
  /** Drawn groups by item id. */
  nodes: new Map<string, SVGGElement>(),
  labels: new Map<string, SVGGElement>()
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
  monRenderAll();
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
  mon.views = {};
  mon.screenId = project.monitorScreens[0].id;
  // Nothing drawn yet: start with the library open.
  mon.design = project.monitorScreens.every(s => !s.items.length);
}

function monReadCatalog(): void {
  const cache = new Map<string, GrafcetStudioProject.DeviceSignal[]>();
  mon.catalog = MON.catalog(gvtGetEntries().map(entry => ({
    label: entry.label, format: entry.format, comment: String((entry.data as { comment?: string }).comment || ''),
    signals: entry.source === 'unit' ? gvtGetUnitSigList() : varsGetApi().gvtGetSigList(varsGetContext(), entry.data as GrafcetStudioProject.ProjectVariable, cache)
  })));
  mon.uses = MON.usesByDevice((project.diagrams || []).map(d => ({ id: d.id, steps: pmStepsOf(d.id) })));
}

// ---- Drawing -----------------------------------------------------------------------------------------------

function monRenderAll(props = true): void {
  if (!monScreens().some(s => s.id === mon.screenId)) mon.screenId = monScreens()[0].id;
  if (!monSelected()) mon.selected = '';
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
    + '<p class="ms-hint" id="ms-hint"></p>'
    + '<div class="ms-group ms-zoom"><button type="button" class="ms-btn" data-zoom="1.25" aria-label="Thu nhỏ">−</button><button type="button" class="ms-btn" data-zoom="0.8" aria-label="Phóng to">+</button>'
    + '<button type="button" class="ms-btn" data-zoom="0">Vừa khung</button></div></div></div>'
    + '<section class="ms-alarms" id="ms-alarms" aria-label="Cảnh báo" hidden></section>'
    + '<div class="ms-foot" id="ms-foot" role="status"></div>';
  panel.querySelector('.ms-zoom')?.addEventListener('click', e => {
    const button = (e.target as HTMLElement).closest<HTMLElement>('[data-zoom]');
    if (button) monZoom(Number(button.dataset.zoom));
  });
  const svg = monEl<SVGSVGElement>('ms-svg');
  svg?.addEventListener('wheel', e => { e.preventDefault(); const p = monPoint(e); monZoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, p); }, { passive: false });
  monEl('ms-alarms')?.addEventListener('click', mlAlarmsClicked);
  monEl('ms-foot')?.addEventListener('click', e => { if ((e.target as HTMLElement).closest('[data-connect]')) showPlcMonitor(); });
  // Another size of the tab shows other items (the detail panel, the flow table).
  if (svg) new ResizeObserver(() => { if (monitorTabOpen()) monCull(); }).observe(svg);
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

function monLabelText(item: MonItem): GrafcetStudioMonitorSymbols.LabelText {
  const device = MON.deviceOf(item, mon.catalog);
  return { tag: item.variable || '?', name: device ? device.comment : '', state: device ? '–' : MON_UNASSIGNED };
}

function monItemName(item: MonItem): string {
  const kind = MON.specOf(item.type)?.name || 'Ký hiệu của bản mới hơn';
  return [kind, item.variable || MON.textOf(item, item.type === 'text' ? 'text' : 'label')].filter(Boolean).join(' ');
}

/** Kinds that show something of their own when picked while viewing. */
const monOpens = (item: MonItem): boolean => ['device', 'bool', 'number'].indexOf(MON.specOf(item.type)?.source || '') >= 0 && item.type !== 'text' && item.type !== 'rect' || item.type === 'step';
const monPlace = (item: MonItem): string => `translate(${item.x} ${item.y}) rotate(${item.angle})`;
const monLabelPlace = (item: MonItem): string => `translate(${item.x + MON.numberOf(item, 'labelX')} ${item.y + MON.numberOf(item, 'labelY')})`;

function monNodeHtml(item: MonItem): string {
  const b = MON.boxOf(item);
  const act = mon.design || monOpens(item), stops = item.type === 'servo' ? GrafcetStudioMonitorLive.stopsOf(mon.uses.get((item.variable || '').toLowerCase()) || []) : [];
  return `<g class="ms-item${act ? ' ms-act' : ''}" data-id="${esc2(item.id)}" transform="${monPlace(item)}"${act ? ` tabindex="0" role="button" aria-label="${esc2(monItemName(item))}"` : ''}>`
    + `<rect class="ms-hit" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="4"/>${GrafcetStudioMonitorSymbols.symbol(item, item.type === 'step' ? monFlowText(item) : undefined, stops)}</g>`;
}

function monLabelHtml(item: MonItem): string {
  return `<g class="ms-item ms-label ms-act" data-label="${esc2(item.id)}" transform="${monLabelPlace(item)}">${GrafcetStudioMonitorSymbols.deviceLabel(item, monLabelText(item))}</g>`;
}

function monRenderScreen(): void {
  const svg = monEl<SVGSVGElement>('ms-svg');
  if (!svg) return;
  const screen = monScreen();
  // Frames lie under everything, labels above: neither hides a device.
  const isFrame = (item: MonItem): boolean => item.type === 'rect' && MON.numberOf(item, 'shade') === 0;
  svg.innerHTML = (mon.design ? '<defs><pattern id="ms-dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1"/></pattern></defs>'
    + '<rect class="ms-dots" x="-20000" y="-20000" width="40000" height="40000" fill="url(#ms-dots)"/>' : '')
    + screen.items.filter(isFrame).map(monNodeHtml).join('') + screen.items.filter(i => !isFrame(i)).map(monNodeHtml).join('')
    + screen.items.filter(MON.hasLabel).map(monLabelHtml).join('') + '<g id="ms-badges"></g><g id="ms-over"></g>';
  mon.hidden.clear();
  mon.nodes = new Map(Array.from(svg.querySelectorAll<SVGGElement>('[data-id]')).map(e => [e.dataset.id || '', e] as [string, SVGGElement]));
  mon.labels = new Map(Array.from(svg.querySelectorAll<SVGGElement>('[data-label]')).map(e => [e.dataset.label || '', e] as [string, SVGGElement]));
  monApplyView();
  monRenderSelection();
  const hint = monEl('ms-hint');
  if (hint) {
    hint.hidden = screen.items.length > 0;
    hint.textContent = mon.design ? 'Kéo ký hiệu từ bên trái vào đây.' : 'Màn hình này chưa có gì. Bấm Thiết kế để vẽ.';
  }
  const foot = monEl('ms-foot');
  if (!foot || !mon.design) return;
  foot.dataset.html = '';   // no longer the line monitor-live-ui.ts wrote
  foot.textContent = screen.items.length + '/' + MON.MAX_ITEMS + ' vật' + (MON.room(screen) ? '' : '. Đã đủ, hãy thêm màn hình mới để vẽ tiếp');
}

/** Frame and resize handle of the picked item. */
function monRenderSelection(): void {
  const item = monSelected();
  mon.nodes.forEach((node, id) => node.classList.toggle('ms-picked', !!item && id === item.id));
  mon.labels.forEach((node, id) => node.classList.toggle('ms-picked', !!item && id === item.id));
  const over = monEl<SVGGElement>('ms-over'), handle = mon.design && item && MON.handleOf(item);
  if (over) over.innerHTML = item && handle ? `<g transform="${monPlace(item)}"><circle class="ms-handle" data-handle cx="${handle.x}" cy="${handle.y}" r="6"/></g>` : '';
}

// ---- View --------------------------------------------------------------------------------------------------

function monFitBox(): MonBox {
  const b = MON.boundsOf(monScreen());
  if (!b) return { ...MON_EMPTY_VIEW };
  // A few small items are not blown up to fill the tab.
  const w = Math.max(b.w + 60, 600), h = Math.max(b.h + 60, 340);
  return { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h };
}

/** The view is kept once shown, so it does not jump while items are added or moved. */
function monView(): MonBox { return mon.views[mon.screenId] || (mon.views[mon.screenId] = monFitBox()); }

function monApplyView(): void {
  const v = monView();
  monEl<SVGSVGElement>('ms-svg')?.setAttribute('viewBox', [v.x, v.y, v.w, v.h].join(' '));
  monCull();
}

/** While viewing, items out of view are taken out of the drawing. Coming back they show the values of now. */
function monCull(): void {
  const svg = monEl<SVGSVGElement>('ms-svg');
  if (mon.design || !svg || !svg.clientWidth || !svg.clientHeight) return;
  // The view is centred in the tab: with another shape than the tab's, more than the view is seen.
  const v = monView(), scale = Math.min(svg.clientWidth / v.w, svg.clientHeight / v.h), w = svg.clientWidth / scale, h = svg.clientHeight / scale;
  const x = v.x + (v.w - w) / 2, y = v.y + (v.h - h) / 2;
  let back = false;
  monScreen().items.forEach(item => {
    const b = MON.extentOf(item), hide = b.x > x + w || b.x + b.w < x || b.y > y + h || b.y + b.h < y;
    if (hide === mon.hidden.has(item.id)) return;
    if (hide) mon.hidden.add(item.id); else { mon.hidden.delete(item.id); back = true; }
    [mon.nodes.get(item.id), mon.labels.get(item.id)].forEach(node => { if (node) node.style.display = hide ? 'none' : ''; });
  });
  if (back) mlDraw(Date.now());
}

/** factor > 1 shows more; 0 fits the screen in the tab. `at` stays under the pointer. */
function monZoom(factor: number, at?: { x: number; y: number }): void {
  if (!factor) mon.views[mon.screenId] = monFitBox();
  else {
    const v = monView(), w = Math.max(MON_MIN_W, Math.min(MON_MAX_W, v.w * factor)), k = w / v.w;
    const p = at || { x: v.x + v.w / 2, y: v.y + v.h / 2 };
    mon.views[mon.screenId] = { x: p.x - (p.x - v.x) * k, y: p.y - (p.y - v.y) * k, w, h: v.h * k };
  }
  monApplyView();
}

/** Pointer position on the screen being drawn. */
function monPoint(e: MouseEvent): { x: number; y: number } {
  const matrix = monEl<SVGSVGElement>('ms-svg')?.getScreenCTM();
  const p = new DOMPoint(e.clientX, e.clientY);
  return matrix ? p.matrixTransform(matrix.inverse()) : p;
}
