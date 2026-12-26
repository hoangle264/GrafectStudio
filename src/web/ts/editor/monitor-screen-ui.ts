"use strict";

// "Giám sát" tab (docs/DESIGN_MONITOR_SCREEN.md): shows the monitoring screens of the project. This file has the panel,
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
    : '') + ['ms-frame', mon.design ? 'ms-dots' : ''].filter(Boolean).map(cls => `<rect class="${cls}" width="${MON.FRAME.w}" height="${MON.FRAME.h}"/>`).join('')
    + screen.items.filter(isFrame).map(monNodeHtml).join('') + screen.items.filter(i => !isFrame(i)).map(monNodeHtml).join('')
    + screen.items.filter(MON.hasLabel).map(monLabelHtml).join('') + '<g id="ms-badges"></g><g id="ms-over"></g>';
  mon.nodes = new Map(Array.from(svg.querySelectorAll<SVGGElement>('[data-id]')).map(e => [e.dataset.id || '', e] as [string, SVGGElement]));
  mon.labels = new Map(Array.from(svg.querySelectorAll<SVGGElement>('[data-label]')).map(e => [e.dataset.label || '', e] as [string, SVGGElement]));
  if (mon.viewOf !== screen.id) { mon.viewOf = screen.id; monSetView(MON_FULL.x, MON_FULL.y, MON_FULL.w); }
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
