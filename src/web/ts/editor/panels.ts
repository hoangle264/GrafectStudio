"use strict";

// ═══════════════════════════════════════════════════════════
//  PANEL TOGGLE
// ═══════════════════════════════════════════════════════════

declare function drawGrid(): void;
declare function loadProject(): void;
declare function checkStorageSoon(): void;
declare function renderTabs(): void;
declare function renderTree(): void;
declare function applyView(): void;
declare function onKey(e: KeyboardEvent): void;
declare function hideCtx(): void;
declare function onWheel(e: WheelEvent): void;
declare function miniMap(): void;
declare function flowBox(ids?: Set<string>): { left: number; right: number } | null;
declare function setRightPanelTab(tab: string): void;

interface PanelState {
  sidebar: boolean;
  rpanel: boolean;
  proj: boolean;
  tools: boolean;
  sbWidth: number;
  rpWidth: number;
  [key: string]: boolean | number;
}

const PANEL_KEY = 'gf2-panels';
const PIN_ICON_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.8a2 2 0 0 0-1.1-1.8l-1.8-.9A2 2 0 0 1 15 10.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
const PANEL_MIN_W = 200;
const PANEL_MAX_W = 480;
const PANEL_DEFAULT_W = 256;
const PANEL_NARROW_BP = 1280;

// Persisted preferences (what the user chose on a wide screen)
const panelState: PanelState = { sidebar: true, rpanel: true, proj: true, tools: true, sbWidth: PANEL_DEFAULT_W, rpWidth: PANEL_DEFAULT_W };
// Effective open/closed state — the single source applied to the DOM
const panelView = { sidebar: true, rpanel: true };
let panelNarrow = false;

function clampPanelWidth(w: number): number {
  return Math.max(PANEL_MIN_W, Math.min(PANEL_MAX_W, Math.round(w) || PANEL_DEFAULT_W));
}

function loadPanelState(): void {
  try {
    const s = JSON.parse(localStorage.getItem(PANEL_KEY) || '{}');
    Object.assign(panelState, s);
  } catch (e) { /* ignore */ }
  panelState.sbWidth = clampPanelWidth(panelState.sbWidth);
  panelState.rpWidth = clampPanelWidth(panelState.rpWidth);
  panelNarrow = window.innerWidth < PANEL_NARROW_BP;
  panelView.sidebar = panelState.sidebar && !panelNarrow;
  panelView.rpanel = panelState.rpanel && !panelNarrow;
}
function savePanelState(): void {
  try { localStorage.setItem(PANEL_KEY, JSON.stringify(panelState)); } catch (e) { /* ignore */ }
}

function applyPanelState(): void {
  const app = document.querySelector('.app') as HTMLElement | null;
  app?.style.setProperty('--sb-w', panelState.sbWidth + 'px');
  app?.style.setProperty('--rp-w', panelState.rpWidth + 'px');

  document.getElementById('sidebar')?.classList.toggle('panel-closed', !panelView.sidebar);
  document.getElementById('right-panel')?.classList.toggle('panel-closed', !panelView.rpanel);
  document.getElementById('menu-toggle-sidebar')?.classList.toggle('checked', panelView.sidebar);
  document.getElementById('menu-toggle-rpanel')?.classList.toggle('checked', panelView.rpanel);

  // Sub panels
  ['proj'].forEach(id => {
    const open = !!panelState[id];
    const sp = document.getElementById('sub-' + id);
    const pb = document.getElementById('pin-' + id);
    if (sp) sp.classList.toggle('sub-closed', !open);
    if (pb) {
      pb.classList.toggle('pinned', open);
      pb.innerHTML = PIN_ICON_SVG;
      pb.title = open ? 'Collapse section' : 'Expand section';
    }
  });

  const rpb = document.getElementById('pin-rpanel');
  if (rpb) {
    rpb.innerHTML = PIN_ICON_SVG;
    rpb.title = 'Hide panel (Ctrl+Alt+B)';
  }
  drawGrid();
}

function setPanelOpen(which: 'sidebar' | 'rpanel', open: boolean, persist = true): void {
  panelView[which] = open;
  // On narrow screens toggles are temporary; wide-screen choices are remembered
  if (persist && !panelNarrow) { panelState[which] = open; savePanelState(); }
  applyPanelState();
}

function toggleSidebar(): void { setPanelOpen('sidebar', !panelView.sidebar); }
function toggleRPanel(): void { setPanelOpen('rpanel', !panelView.rpanel); }

// Called on selection change: reveal Properties when something gets selected
function revealPropsForSelection(hasSelection: boolean): void {
  if (!hasSelection || panelView.rpanel) return;
  setPanelOpen('rpanel', true, false);
  setRightPanelTab('props');
}

// ── Keep the flow in view when the canvas gets narrower ──
// Opening a side panel cut off the right part of the flow. The view then moves left, just enough, and back when the
// panel closes. Never zooms; does nothing once the user moved the view.
const KEEP_MARGIN = 20;
const KEEP_SETTLE_MS = 80;
/** A click on a step may open the panel: the step stays under the mouse until a double click can no longer come. */
const KEEP_AFTER_CLICK_MS = 500;
const KEEP_MOVE_MS = 150;
const keep = { width: 0, baseWidth: 0, baseX: 0, setX: NaN, scale: 0, diagram: '' as string | null, timer: 0, frame: 0, pressedAt: -KEEP_AFTER_CLICK_MS };

/** How far to move the view (0 or negative) so that `right` is inside `width`, without pushing `left` out. */
function keepInViewShift(left: number, right: number, width: number): number {
  return Math.min(0, Math.max(width - KEEP_MARGIN - right, Math.min(0, KEEP_MARGIN - left)));
}

function keepFlowInView(): void {
  keep.timer = 0;
  const width = document.getElementById('canvas-wrap')?.clientWidth || 0;
  if (!width) return; // another tab is shown
  const wait = keep.pressedAt + KEEP_AFTER_CLICK_MS - performance.now();
  if (wait > 0 || dragging || panning || connecting || resizingBar) { keepSoon(Math.max(wait, KEEP_SETTLE_MS)); return; }
  if (viewX !== keep.setX || viewScale !== keep.scale || activeDiagramId !== keep.diagram) {
    keep.baseX = viewX;
    keep.baseWidth = keep.width;
    keep.scale = viewScale;
    keep.diagram = activeDiagramId;
  }
  keep.width = width;
  let shift = 0;
  const at = (x: number): number => x * viewScale + keep.baseX;
  const flow = flowBox(), picked = selIds.size ? flowBox(selIds) : null;
  // A flow that was already cut off is left alone, the picked step is not.
  if (flow && at(flow.right) <= keep.baseWidth) shift = keepInViewShift(at(flow.left), at(flow.right), width);
  if (picked && at(picked.right) <= keep.baseWidth) shift += keepInViewShift(at(picked.left) + shift, at(picked.right) + shift, width);
  // "Follow the running step" (PLC) moves the view by itself.
  if (pm.active && fs.follow) shift = viewX - keep.baseX;
  keepMoveTo(keep.baseX + shift);
}

function keepMoveTo(x: number): void {
  cancelAnimationFrame(keep.frame);
  const from = viewX, started = performance.now();
  const instant = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  keep.setX = from;
  const frame = (): void => {
    if (viewX !== keep.setX) return; // moved by something else
    const t = instant ? 1 : Math.min(1, (performance.now() - started) / KEEP_MOVE_MS);
    viewX = keep.setX = t === 1 ? x : from + (x - from) * t;
    applyView();
    if (t < 1) keep.frame = requestAnimationFrame(frame);
  };
  if (x !== from) frame();
}

function keepSoon(ms = KEEP_SETTLE_MS): void {
  clearTimeout(keep.timer);
  keep.timer = window.setTimeout(keepFlowInView, ms);
}

function initKeepFlowInView(): void {
  const wrap = document.getElementById('canvas-wrap');
  if (!wrap || typeof ResizeObserver !== 'function') return;
  keep.width = wrap.clientWidth;
  wrap.addEventListener('pointerdown', () => { keep.pressedAt = performance.now(); }, true);
  new ResizeObserver(() => { if (wrap.clientWidth && wrap.clientWidth !== keep.width) keepSoon(); }).observe(wrap);
}

function onPanelResize(): void {
  const narrow = window.innerWidth < PANEL_NARROW_BP;
  if (narrow === panelNarrow) return;
  panelNarrow = narrow;
  panelView.sidebar = panelState.sidebar && !narrow;
  panelView.rpanel = panelState.rpanel && !narrow;
  applyPanelState();
}

function onPanelKey(e: KeyboardEvent): void {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'b') return;
  e.preventDefault();
  if (e.altKey) toggleRPanel(); else toggleSidebar();
}

function initPanelResizers(): void {
  const defs: Array<[string, 'sbWidth' | 'rpWidth', number]> = [
    ['sidebar-resizer', 'sbWidth', 1],
    ['rpanel-resizer', 'rpWidth', -1],
  ];
  defs.forEach(([id, key, dir]) => {
    const handle = document.getElementById(id);
    if (!handle) return;
    handle.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = panelState[key] as number;
      handle.setPointerCapture(e.pointerId);
      document.body.classList.add('panel-resizing');
      const move = (ev: PointerEvent) => {
        panelState[key] = clampPanelWidth(startW + (ev.clientX - startX) * dir);
        applyPanelState();
      };
      const up = () => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        document.body.classList.remove('panel-resizing');
        savePanelState(); miniMap();
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
    });
    handle.addEventListener('dblclick', () => { panelState[key] = PANEL_DEFAULT_W; savePanelState(); applyPanelState(); });
  });
}

function init(): void {
  loadPanelState();
  loadProject();
  checkStorageSoon();
  drawGrid();
  renderTabs();
  renderTree();
  applyPanelState();
  initPanelResizers();
  initKeepFlowInView();
  window.addEventListener('resize', () => { onPanelResize(); drawGrid(); miniMap(); });
  document.addEventListener('keydown', onPanelKey);
  document.addEventListener('keydown', onKey);
  ['sidebar', 'right-panel'].forEach(id => document.getElementById(id)?.addEventListener('transitionend', e => {
    if ((e as TransitionEvent).propertyName === 'width') { drawGrid(); miniMap(); }
  }));
  document.addEventListener('click', e => { if (!(e.target as HTMLElement).closest('#ctx')) hideCtx(); });
  const cw = document.getElementById('canvas-wrap');
  cw?.addEventListener('wheel', onWheel as EventListener, { passive: false });
  applyView();
}

// esc2() and esc() → moved to src/js/modules/utils.js
