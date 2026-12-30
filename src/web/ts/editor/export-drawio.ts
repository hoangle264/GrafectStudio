// ═══════════════════════════════════════════════════════════
//  export-drawio.ts — Grafcet Studio
//  File › Export draw.io: the open diagram, its unit or the whole project as an uncompressed draw.io file
//  (mxGraph XML), one page per diagram, one way only. A macro step links to the page of the flow it calls.
//  buildDrawioPagesXml / buildDrawioXml / drawioScopeDiagrams are pure (no DOM) so tests can run them;
//  exportDrawio asks the scope and does the download.
//
//  Geometry follows the canvas (editor/canvas.js), not the HTML export:
//   - ports: getPortXY (parallel branch ports from getParallelPortMetrics);
//   - bends: buildConnEl (Z at mid height, loops LOOP_OFFSET to the side, U-shapes 20 past the ports);
//   - the parallel bar's two lines are PH*1.25 apart (buildParEl).
//  Edges are pinned to the element bodies (exit/entry), so the canvas's 10px legs under and over a
//  transition (and under a parallel bar) become the first/last segment of the edge: the waypoints keep
//  the canvas path, the line still touches the bar.
// ═══════════════════════════════════════════════════════════

type DrawioStep = GrafcetStudioProject.Step;
type DrawioTransition = GrafcetStudioProject.Transition;
type DrawioStepAction = GrafcetStudioProject.StepAction;

interface DrawioParallelBar {
  id: string;
  type?: string;
  ports?: number;
  width: number;
  x: number;
  y: number;
  [key: string]: unknown;
}

type DrawioState = GrafcetStudioProject.DiagramState & { parallels?: DrawioParallelBar[] };

interface DrawioPoint { x: number; y: number }

interface DrawioOptions {
  /** id of the <diagram> page; default 'grafcet-1' */
  diagramId?: string;
  /** text of the step number; default the number on two digits (canvas: getStepValue in Numeric flows) */
  stepNumberText?: (s: DrawioStep) => string;
  /** ids of the pages in the same file: a macro step whose macroFlowId is one of them links to that page */
  linkPageIds?: ReadonlySet<string>;
  /** a MacroStep flow returns to its caller: no line from the last step back to the initial step */
  macroStep?: boolean;
}

interface DrawioPage {
  /** the diagram id; becomes the page id that macro step links point to */
  id: string;
  name: string;
  state: DrawioState;
  stepNumberText?: (s: DrawioStep) => string;
  macroStep?: boolean;
}

type DrawioScope = 'diagram' | 'unit' | 'project';
type DrawioDiagramMeta = GrafcetStudioProject.DiagramMeta;
type DrawioUnit = GrafcetStudioProject.Unit;

declare function getStepValue(s: DrawioStep): number;

// ── draw.io styles and names ──
const DRAWIO_HOST = 'GrafcetStudio';
const DRAWIO_EXT = '.drawio';
const DRAWIO_MIME = 'application/xml';
const DRAWIO_DEFAULT_DIAGRAM_ID = 'grafcet-1';
const DRAWIO_MODEL_ATTRS = 'grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="827" pageHeight="1169" math="0" shadow="0"';
const DRAWIO_STYLE_STEP = 'rounded=0;whiteSpace=wrap;html=1;recursiveResize=0;';
const DRAWIO_STYLE_STEP_INITIAL = 'shape=ext;double=1;';
const DRAWIO_STYLE_STEP_MACRO = 'shape=process;direction=south;';
const DRAWIO_STYLE_LAST_BAR = 'shape=line;strokeWidth=2.5;connectable=0;';
const DRAWIO_LAST_BAR_H = 4, DRAWIO_LAST_BAR_UP = 5, DRAWIO_LAST_BAR_PAD = 5;   // canvas.js buildStepEl
const DRAWIO_STYLE_TRANSITION = 'fillColor=#000000;labelPosition=right;align=left;verticalLabelPosition=middle;verticalAlign=middle;spacingLeft=8;';
const DRAWIO_STYLE_ACTION = 'align=left;whiteSpace=wrap;html=1;spacingLeft=4;';
const DRAWIO_STYLE_PARALLEL = 'shape=partialRectangle;top=1;bottom=1;left=0;right=0;fillColor=none;strokeWidth=2;' +
  'labelPosition=center;verticalLabelPosition=top;align=left;verticalAlign=bottom;fontSize=9;spacingBottom=2;';
const DRAWIO_LABEL_SPLIT = 'AND-SPLIT';
const DRAWIO_LABEL_JOIN = 'AND-JOIN';
const DRAWIO_PAGE_LINK = 'data:page/id,';
/** page names in a whole-project file: "<unit> / <diagram>" */
const DRAWIO_PAGE_NAME_SEP = ' / ';
const DRAWIO_STYLE_EDGE = 'edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;';
const DRAWIO_ARROW_NONE = 'endArrow=none;';
const DRAWIO_ARROW_LOOP = 'endArrow=classic;';
const DRAWIO_STYLE_RETURN = 'dashed=1;';
// Same as canvas.js buildConnEl / buildParEl
const DRAWIO_LOOP_OFFSET = 70;
const DRAWIO_UTURN = 20;
const DRAWIO_PAR_BAR_FACTOR = 1.25;
const DRAWIO_PAR_PORT_DEPTH_FACTOR = 2;  // getPortXY: barH = PH*2+4
const DRAWIO_PAR_PORT_DEPTH_EXTRA = 4;
const DRAWIO_TRANS_LEG = 10;
// Same as export.ts action box
const DRAWIO_ACT_LINE_H = 15;
const DRAWIO_ACT_PAD = 6;
/** whitespace around the diagram: everything is moved so it starts here on the page */
const DRAWIO_MARGIN = 40;
/** characters kept in file names; same set as exportHTML */
const DRAWIO_FILE_NAME_DROP = /[^a-zA-Z0-9_\-À-ɏḀ-ỿ ]/g;

// ───────────────────────────────────────────────────────────
//  DOWNLOAD
// ───────────────────────────────────────────────────────────
async function exportDrawio(): Promise<void> {
  flushState();
  const active = activeDiagramId ? project.diagrams.find(d => d.id === activeDiagramId) : undefined;
  const unit = active && active.unitId ? (project.units || []).find(u => u.id === active.unitId) : undefined;
  const choices: DialogChoice<DrawioScope>[] = [];
  if (active) choices.push({ label: 'This diagram', value: 'diagram', style: 'primary' });
  if (unit) choices.push({ label: 'Unit "' + unit.name + '"', value: 'unit' });
  choices.push({ label: 'Whole project', value: 'project', style: active ? undefined : 'primary' });
  const scope = await choiceDialog<DrawioScope | null>({
    title: 'Export draw.io',
    message: 'One page per diagram. A macro step links to the page of the flow it calls when that page is in the file.',
    choices,
    cancelValue: null
  });
  if (!scope) return;

  const metas = drawioScopeDiagrams(project.diagrams || [], project.units || [], scope, active?.id, unit?.id);
  const unitName = (d: DrawioDiagramMeta): string => (project.units || []).find(u => u.id === d.unitId)?.name || '';
  const pages: DrawioPage[] = [];
  metas.forEach(d => {
    const data = loadDiagramData(d.id);
    if (!data) return;
    const numeric = String(d.addressMode || '').toLowerCase() === 'numeric';   // as canvas.js isNumericFlow
    pages.push({
      id: d.id,
      name: scope === 'project' && unitName(d) ? unitName(d) + DRAWIO_PAGE_NAME_SEP + d.name : d.name,
      state: data.state as DrawioState,
      stepNumberText: numeric && typeof getStepValue === 'function' ? s => String(getStepValue(s)) : undefined,
      macroStep: d.diagramType === 'MacroStep'
    });
  });
  if (!pages.length) { toast('Nothing to export'); return; }

  const xml = buildDrawioPagesXml(pages);
  const safeProj = drawioSafeName(project.name);
  const what = scope === 'diagram' ? drawioSafeName(active?.name || 'Diagram') : scope === 'unit' ? drawioSafeName(unit?.name || 'Unit') : '';
  const blob = new Blob([xml], { type: DRAWIO_MIME });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = ([safeProj, what].filter(Boolean).join('_') || 'grafcet') + DRAWIO_EXT; a.click();
  toast('draw.io exported (' + pages.length + ' page' + (pages.length === 1 ? '' : 's') + ')');
}

/**
 * The diagrams of a scope, in tree order: units in order, each unit's folders first then its root diagrams,
 * then diagrams with no (known) unit in project order.
 */
function drawioScopeDiagrams(diagrams: DrawioDiagramMeta[], units: DrawioUnit[], scope: DrawioScope, activeId?: string, unitId?: string): DrawioDiagramMeta[] {
  if (scope === 'diagram') return diagrams.filter(d => d.id === activeId);
  const out: DrawioDiagramMeta[] = [];
  const seen = new Set<string>();
  const push = (d: DrawioDiagramMeta): void => { if (!seen.has(d.id)) { seen.add(d.id); out.push(d); } };
  units.filter(u => scope === 'project' || u.id === unitId).forEach(u => {
    const inUnit = diagrams.filter(d => d.unitId === u.id);
    const folders = u.folders || [];
    const folderIds = new Set(folders.map(f => f.id));
    folders.forEach(f => inUnit.filter(d => d.folderId === f.id).forEach(push));
    inUnit.filter(d => !d.folderId || !folderIds.has(d.folderId)).forEach(push);
  });
  if (scope === 'project') diagrams.forEach(push);
  return out;
}

function drawioSafeName(name: string | undefined): string {
  return String(name || '').replace(DRAWIO_FILE_NAME_DROP, '').trim().replace(/\s+/g, '_');
}

// ───────────────────────────────────────────────────────────
//  XML
// ───────────────────────────────────────────────────────────
/** The whole .drawio file for one diagram state. Pure: reads only its arguments and the size constants. */
function buildDrawioXml(state: DrawioState, diagramName: string, opts: DrawioOptions = {}): string {
  return drawioFileXml([drawioDiagramXml(state, diagramName, opts)]);
}

/** One .drawio file, one page per diagram; macro steps link to pages in the same file. Pure. */
function buildDrawioPagesXml(pages: DrawioPage[]): string {
  const linkPageIds = new Set(pages.map(p => p.id));
  return drawioFileXml(pages.map(p => drawioDiagramXml(p.state, p.name, {
    diagramId: p.id, stepNumberText: p.stepNumberText, linkPageIds, macroStep: p.macroStep
  })));
}

function drawioFileXml(diagrams: string[]): string {
  return '<mxfile host="' + DRAWIO_HOST + '" pages="' + diagrams.length + '">\n' + diagrams.join('') + '</mxfile>\n';
}

/** One <diagram> page. */
function drawioDiagramXml(state: DrawioState, diagramName: string, opts: DrawioOptions): string {
  const steps = state.steps || [];
  const transitions = state.transitions || [];
  const parallels = state.parallels || [];
  const connections = state.connections || [];

  const ids = drawioIdMap(state);
  const verts: DrawioVertex[] = [];
  steps.forEach(s => {
    verts.push(drawioStepCell(s, ids, opts));
    const act = drawioActionCell(s, ids);
    if (act) verts.push(act);
    if (s.last) verts.push({
      id: ids.lastBar(s.id), value: '', style: DRAWIO_STYLE_LAST_BAR, parent: ids.cell(s.id),
      x: DRAWIO_LAST_BAR_PAD, y: SH - DRAWIO_LAST_BAR_UP - DRAWIO_LAST_BAR_H / 2, w: SW - DRAWIO_LAST_BAR_PAD * 2, h: DRAWIO_LAST_BAR_H
    });
  });
  transitions.forEach(t => verts.push(drawioTransitionCell(t, ids)));
  parallels.forEach(p => verts.push(drawioParallelCell(p, ids)));
  const edges = connections
    .map(c => drawioEdgeCell(c as DrawioConnection, state, ids))
    .filter((e): e is DrawioEdge => !!e);
  if (!opts.macroStep) lastStepReturns(state).forEach(r => {
    const from = drawioPort(r.from, 'bottom', state), to = drawioPort(r.to, 'top', state);
    if (from && to) edges.push({
      id: ids.lastReturn(r.from), source: ids.cell(r.from), target: ids.cell(r.to), from, to,
      points: drawioCleanPath([from.anchor, ...r.points, to.anchor]).slice(1, -1), backward: true, dashed: true
    });
  });

  // Move everything so the top-left of the diagram sits at the margin (absolute geometry only).
  const xs: number[] = [], ys: number[] = [];
  verts.forEach(v => { if (!v.parent) { xs.push(v.x, v.x + v.w); ys.push(v.y, v.y + v.h); } });
  edges.forEach(e => e.points.forEach(p => { xs.push(p.x); ys.push(p.y); }));
  const dx = xs.length ? DRAWIO_MARGIN - Math.min(...xs) : 0;
  const dy = ys.length ? DRAWIO_MARGIN - Math.min(...ys) : 0;

  const cells: string[] = ['<mxCell id="0" />', '<mxCell id="1" parent="0" />'];
  // Edges first: draw.io paints in document order, so lines go under the boxes.
  edges.forEach(e => cells.push(drawioEdgeXml(e, dx, dy)));
  verts.forEach(v => cells.push(drawioVertexXml(v, v.parent ? 0 : dx, v.parent ? 0 : dy)));

  return '  <diagram id="' + xmlEsc(opts.diagramId || DRAWIO_DEFAULT_DIAGRAM_ID) + '" name="' + xmlEsc(diagramName || 'Diagram') + '">\n' +
    '    <mxGraphModel ' + DRAWIO_MODEL_ATTRS + '>\n' +
    '      <root>\n' +
    cells.map(c => '        ' + c).join('\n') + '\n' +
    '      </root>\n' +
    '    </mxGraphModel>\n' +
    '  </diagram>\n';
}

/** Escapes text for an XML attribute; also keeps newlines and drops characters XML does not allow. */
function xmlEsc(s: unknown): string {
  return String(s ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
    .replace(/\r?\n/g, '&#xa;');
}

/** Escapes text for an html=1 label (the label is HTML, then xmlEsc'd into the attribute). */
function drawioHtml(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function drawioNum(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** exitX/entryX etc.: a fraction of the body, so more digits (0.01 of a 400px bar is 4px) */
function drawioRel(n: number): string {
  return String(Math.round(n * 10000) / 10000);
}

// ───────────────────────────────────────────────────────────
//  IDS — the app's ids, unless one is "0"/"1" (draw.io's own root cells) or taken
// ───────────────────────────────────────────────────────────
type DrawioIdMap = { cell(appId: string): string; action(stepId: string): string; lastBar(stepId: string): string; lastReturn(transitionId: string): string };

function drawioIdMap(state: DrawioState): DrawioIdMap {
  const used = new Set<string>(['0', '1']);
  const map = new Map<string, string>();
  const take = (base: string): string => {
    let id = base, n = 2;
    while (used.has(id)) id = base + '_' + n++;
    used.add(id);
    return id;
  };
  const add = (appId: string): void => { if (!map.has(appId)) map.set(appId, take(appId || 'cell')); };
  (state.steps || []).forEach(s => add(s.id));
  (state.transitions || []).forEach(t => add(t.id));
  (state.parallels || []).forEach(p => add(p.id));
  (state.connections || []).forEach((c, i) => add(String((c as DrawioConnection).id || 'C_' + i)));
  const actions = new Map<string, string>();
  (state.steps || []).forEach(s => actions.set(s.id, take('A_' + s.id)));
  return {
    lastBar: stepId => take('L_' + stepId),
    lastReturn: transitionId => take('R_' + transitionId),
    cell: appId => map.get(appId) || appId,
    action: stepId => actions.get(stepId) || 'A_' + stepId
  };
}

// ───────────────────────────────────────────────────────────
//  VERTICES
// ───────────────────────────────────────────────────────────
interface DrawioVertex {
  id: string;
  value: string;
  style: string;
  x: number; y: number; w: number; h: number;
  /** set for the action box: it is a child of its step (geometry relative to it), so it moves with the step */
  parent?: string;
  /** draw.io link (macro step → page); draw.io reads a link only on a <UserObject> around the cell */
  link?: string;
}

function drawioVertexXml(v: DrawioVertex, dx: number, dy: number): string {
  const geo = '<mxGeometry x="' + drawioNum(v.x + dx) + '" y="' + drawioNum(v.y + dy) + '" width="' + drawioNum(v.w) + '" height="' + drawioNum(v.h) + '" as="geometry" />';
  const cellAttrs = 'style="' + xmlEsc(v.style) + '" vertex="1" parent="' + xmlEsc(v.parent || '1') + '"';
  if (v.link) {
    return '<UserObject label="' + xmlEsc(v.value) + '" link="' + xmlEsc(v.link) + '" id="' + xmlEsc(v.id) + '">' +
      '<mxCell ' + cellAttrs + '>' + geo + '</mxCell></UserObject>';
  }
  return '<mxCell id="' + xmlEsc(v.id) + '" value="' + xmlEsc(v.value) + '" ' + cellAttrs + '>' + geo + '</mxCell>';
}

function drawioStepCell(s: DrawioStep, ids: DrawioIdMap, opts: DrawioOptions): DrawioVertex {
  const num = opts.stepNumberText ? opts.stepNumberText(s) : String(s.number ?? '').padStart(2, '0');
  const label = s.label ? '&nbsp;&nbsp;' + drawioHtml(s.label) : '';
  let style = DRAWIO_STYLE_STEP;
  if (s.initial) style += DRAWIO_STYLE_STEP_INITIAL;          // initial wins if a step is both
  else if (s.kind === 'macro') style += DRAWIO_STYLE_STEP_MACRO;
  const target = s.kind === 'macro' && s.macroFlowId && opts.linkPageIds && opts.linkPageIds.has(s.macroFlowId) ? s.macroFlowId : '';
  return {
    id: ids.cell(s.id), value: '<b>' + drawioHtml(num) + '</b>' + label, style, x: s.x ?? 0, y: s.y ?? 0, w: SW, h: SH,
    link: target ? DRAWIO_PAGE_LINK + target : undefined
  };
}

/** The step's action box, right against the step; null when the step has no action. */
function drawioActionCell(s: DrawioStep, ids: DrawioIdMap): DrawioVertex | null {
  const acts = getStepActionsStatic(s);
  if (!acts.length) return null;
  const h = Math.max(SH, acts.length * DRAWIO_ACT_LINE_H + DRAWIO_ACT_PAD * 2);
  return {
    id: ids.action(s.id), value: acts.map(drawioActionLine).map(drawioHtml).join('<br>'),
    style: DRAWIO_STYLE_ACTION, x: SW, y: 0, w: ACT_W, h, parent: ids.cell(s.id)
  };
}

/** "<qualifier> <variable>[ := value][ time]", qualifier as on the canvas: P / P0 with a value → ↑ / ↓. */
function drawioActionLine(act: DrawioStepAction): string {
  const hasValue = act.value != null && String(act.value).trim() !== '';
  const q = hasValue && act.qualifier === 'P' ? '↑' : hasValue && act.qualifier === 'P0' ? '↓' : (act.qualifier || 'N');
  const name = act.variable || (act.address ? '@' + act.address : '');
  const time = (act.qualifier === 'L' || act.qualifier === 'D') && act.time ? ' ' + act.time : '';
  return q + ' ' + (hasValue ? name + ' := ' + String(act.value).trim() : name) + time;
}

function drawioTransitionCell(t: DrawioTransition, ids: DrawioIdMap): DrawioVertex {
  return { id: ids.cell(t.id), value: t.condition || '', style: DRAWIO_STYLE_TRANSITION, x: t.x ?? 0, y: t.y ?? 0, w: TW, h: TH };
}

function drawioParallelCell(p: DrawioParallelBar, ids: DrawioIdMap): DrawioVertex {
  const value = p.type === 'split' ? DRAWIO_LABEL_SPLIT : DRAWIO_LABEL_JOIN;   // as canvas.js buildParEl
  return { id: ids.cell(p.id), value, style: DRAWIO_STYLE_PARALLEL, x: p.x, y: p.y, w: p.width, h: PH * DRAWIO_PAR_BAR_FACTOR };
}

// ───────────────────────────────────────────────────────────
//  EDGES
// ───────────────────────────────────────────────────────────
interface DrawioConnection {
  id?: string;
  from?: string;
  fromPort?: string;
  to?: string;
  toPort?: string;
  [key: string]: unknown;
}

interface DrawioPort {
  /** where the canvas line ends (canvas getPortXY) */
  pt: DrawioPoint;
  /** where it touches the element body in draw.io */
  anchor: DrawioPoint;
  /** anchor relative to the body, for exitX/exitY and entryX/entryY */
  rx: number; ry: number;
}

interface DrawioEdge {
  id: string;
  source: string;
  target: string;
  from: DrawioPort;
  to: DrawioPort;
  points: DrawioPoint[];
  backward: boolean;
  dashed?: boolean;
}

function drawioEdgeXml(e: DrawioEdge, dx: number, dy: number): string {
  const style = DRAWIO_STYLE_EDGE + (e.backward ? DRAWIO_ARROW_LOOP : DRAWIO_ARROW_NONE) + (e.dashed ? DRAWIO_STYLE_RETURN : '') +
    'exitX=' + drawioRel(e.from.rx) + ';exitY=' + drawioRel(e.from.ry) + ';exitDx=0;exitDy=0;' +
    'entryX=' + drawioRel(e.to.rx) + ';entryY=' + drawioRel(e.to.ry) + ';entryDx=0;entryDy=0;';
  const pts = e.points.length
    ? '<Array as="points">' + e.points.map(p => '<mxPoint x="' + drawioNum(p.x + dx) + '" y="' + drawioNum(p.y + dy) + '" />').join('') + '</Array>'
    : '';
  return '<mxCell id="' + xmlEsc(e.id) + '" style="' + xmlEsc(style) + '" edge="1" parent="1" source="' + xmlEsc(e.source) + '" target="' + xmlEsc(e.target) + '">' +
    '<mxGeometry relative="1" as="geometry">' + pts + '</mxGeometry>' +
    '</mxCell>';
}

/** One connection as an edge; null when an end is missing (the canvas does not draw it either). */
function drawioEdgeCell(c: DrawioConnection, state: DrawioState, ids: DrawioIdMap): DrawioEdge | null {
  const fromPort = c.fromPort || 'bottom', toPort = c.toPort || 'top';
  const from = drawioPort(c.from || '', fromPort, state);
  const to = drawioPort(c.to || '', toPort, state);
  if (!from || !to) return null;
  const route = drawioConnPoints(from.pt, fromPort, to.pt, toPort);
  const points = route.straight ? [] : drawioCleanPath([from.anchor, ...route.path, to.anchor]).slice(1, -1);
  const index = (state.connections || []).indexOf(c as GrafcetStudioProject.Connection);
  return {
    id: ids.cell(String(c.id || 'C_' + index)), source: ids.cell(c.from!), target: ids.cell(c.to!),
    from, to, points, backward: route.backward
  };
}

/**
 * The canvas path between two port points, as canvas.js buildConnEl draws it.
 * straight: one vertical line (no waypoints needed); backward: bottom → top going up (loop).
 */
function drawioConnPoints(fp: DrawioPoint, fromPort: string, tp: DrawioPoint, toPort: string): { path: DrawioPoint[]; straight: boolean; backward: boolean } {
  const dx = fp.x - tp.x;
  const isP1Top = fromPort.startsWith('top');
  const isP2Bottom = toPort.startsWith('bottom');
  const z = (): { path: DrawioPoint[]; straight: boolean; backward: boolean } => {
    if (Math.abs(dx) < 2) return { path: [fp, tp], straight: true, backward: false };
    const my = (fp.y + tp.y) / 2;
    return { path: [fp, { x: fp.x, y: my }, { x: tp.x, y: my }, tp], straight: false, backward: false };
  };
  const side = (backward: boolean) => {
    const ox = fp.x >= tp.x ? Math.max(fp.x, tp.x) + DRAWIO_LOOP_OFFSET : Math.min(fp.x, tp.x) - DRAWIO_LOOP_OFFSET;
    return { path: [fp, { x: ox, y: fp.y }, { x: ox, y: tp.y }, tp], straight: false, backward };
  };
  if (!isP1Top && !isP2Bottom) return fp.y <= tp.y + 4 ? z() : side(true);   // bottom → top
  if (isP1Top && isP2Bottom) return fp.y >= tp.y - 4 ? z() : side(false);    // top → bottom
  if (!isP1Top && isP2Bottom) {                                              // bottom → bottom (U)
    const maxY = Math.max(fp.y, tp.y) + DRAWIO_UTURN;
    return { path: [fp, { x: fp.x, y: maxY }, { x: tp.x, y: maxY }, tp], straight: false, backward: false };
  }
  const minY = Math.min(fp.y, tp.y) - DRAWIO_UTURN;                          // top → top (∩)
  return { path: [fp, { x: fp.x, y: minY }, { x: tp.x, y: minY }, tp], straight: false, backward: false };
}

/** Drops repeated points and points in the middle of a straight run (keeps the turns). */
function drawioCleanPath(pts: DrawioPoint[]): DrawioPoint[] {
  const out: DrawioPoint[] = [];
  pts.forEach(p => {
    const last = out[out.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) out.push(p);
  });
  for (let i = out.length - 2; i >= 1; i--) {
    const a = out[i - 1], b = out[i], c = out[i + 1];
    const onV = a.x === b.x && b.x === c.x && (b.y - a.y) * (c.y - b.y) >= 0;
    const onH = a.y === b.y && b.y === c.y && (b.x - a.x) * (c.x - b.x) >= 0;
    if (onV || onH) out.splice(i, 1);
  }
  return out;
}

/** A port of a step, transition or parallel bar: the canvas point (canvas.js getPortXY) and the body anchor. */
function drawioPort(id: string, port: string, state: DrawioState): DrawioPort | null {
  const top = port === 'top' || port.startsWith('top-');
  const bottom = port === 'bottom' || port.startsWith('bottom-');
  const ry = top ? 0 : bottom ? 1 : 0.5;

  const s = (state.steps || []).find(x => x.id === id);
  if (s) {
    const x = s.x ?? 0, y = s.y ?? 0, cx = x + SW / 2;
    const py = y + SH * ry;
    return { pt: { x: cx, y: py }, anchor: { x: cx, y: py }, rx: 0.5, ry };
  }
  const t = (state.transitions || []).find(x => x.id === id);
  if (t) {
    const x = t.x ?? 0, y = t.y ?? 0, cx = x + TW / 2;
    const leg = top ? -DRAWIO_TRANS_LEG : bottom ? DRAWIO_TRANS_LEG : 0;
    const ay = y + TH * ry;
    return { pt: { x: cx, y: ay + leg }, anchor: { x: cx, y: ay }, rx: 0.5, ry };
  }
  const p = (state.parallels || []).find(x => x.id === id);
  if (p) {
    const portDepth = PH * DRAWIO_PAR_PORT_DEPTH_FACTOR + DRAWIO_PAR_PORT_DEPTH_EXTRA;
    const barH = PH * DRAWIO_PAR_BAR_FACTOR;
    let px = p.x + p.width / 2;
    const branch = /^(top|bottom)-(\d+)$/.exec(port);
    if (branch) {
      const m = getParallelPortMetrics(p);
      px = m.startX + m.gap * +branch[2];
    }
    const pt = { x: px, y: top ? p.y : bottom ? p.y + portDepth : p.y + portDepth / 2 };
    const anchor = { x: px, y: p.y + barH * ry };
    return { pt, anchor, rx: p.width ? (px - p.x) / p.width : 0.5, ry };
  }
  return null;
}
