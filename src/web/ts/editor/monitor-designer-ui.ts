"use strict";

// Designing a monitoring screen (docs/DESIGN_MONITOR_SCREEN.md, section 5): the symbol library, dragging and resizing,
// the settings in the Properties panel, undo, keys. Every change goes through monCommit(), which saves and records it.

interface MonDrag {
  kind: 'move' | 'label' | 'size' | 'pan';
  item?: MonItem;
  /** The item and what it carries: they go along. */
  group: MonItem[];
  /** Text of all screens before the drag, for undo. */
  before: string;
  startX: number; startY: number;
  fromX: number; fromY: number;
  moved: boolean;
  frame: number;
  /** Item under the pointer when it went down, while viewing: picked when it comes up without a move. */
  over: string;
  /** Group whose line was under it then: folded or unfolded instead. */
  fold: string;
}
interface MonNew { type: string; x: number; y: number; ghost: HTMLElement | null; }

const MON_DRAG_START = 4;
const MON_TOOLS: [action: string, text: string, title: string][] = [
  ['undo', 'Hoàn tác', 'Ctrl+Z'], ['redo', 'Làm lại', 'Ctrl+Y'], ['copy', 'Nhân đôi', 'Ctrl+D'], ['turn', 'Xoay 90°', 'R'],
  ['forward', 'Ra trước', 'Ra trước vật đang đè lên nó, từng vật một (Ctrl+])'], ['backward', 'Ra sau', 'Ra sau vật nằm ngay dưới nó, từng vật một (Ctrl+[)'],
  ['front', 'Trước nhất', 'Đè lên mọi vật khác (Ctrl+Shift+])'], ['back', 'Sau cùng', 'Nằm dưới mọi vật khác (Ctrl+Shift+[)'], ['delete', 'Xoá', 'Delete'], ['grid', 'Bắt lưới', 'Vị trí chẵn 5 px']];

const monOrder = (action: string): GrafcetStudioMonitorScreen.Order | null => (action === 'front' || action === 'forward' || action === 'backward' || action === 'back' ? action : null);

let monDrag: MonDrag | null = null;
let monNew: MonNew | null = null;
/** What the picture being chosen is for: an item that is there, or a new one at x, y. */
let monPicking: { screenId: string; itemId: string; x: number; y: number } | null = null;

// ---- Changes and undo --------------------------------------------------------------------------------------

/** Runs a change of the screens, then saves and draws it. Nothing is recorded when nothing changed. */
function monCommit(change: () => void, before = JSON.stringify(monScreens()), props = true): void {
  const at = mon.screenId;
  change();
  const after = JSON.stringify(monScreens());
  if (after !== before) {
    MON.record(mon.history, before, at);
    mon.known = after;
    saveProject();
  }
  monRenderAll(props);
}

/**
 * Screens changed from outside the tab (an AI proposal applied or undone), `at` = the one to show, '' = any. They must
 * be normalized. It is one step of Ctrl+Z, and what was done before can still be undone. The caller opens the tab.
 */
function monitorTakeScreens(screens: MonScreen[], at: string): void {
  if ((project.monitorScreens || []).length && screens.length) {
    // Another project or an import since the tab was last drawn: that starts the history afresh.
    monSync();
    const there = monScreens().some(s => s.id === at);
    MON.record(mon.history, JSON.stringify(monScreens()), there ? at : mon.screenId);
    project.monitorScreens = screens;
    mon.known = JSON.stringify(screens);
  } else {
    // No screens before, or none left: written first, so that monSync does not add an empty one beside them.
    project.monitorScreens = screens;
    if (screens.length || monitorTabOpen()) monSync();
  }
  if (screens.length) mon.screenId = screens.some(s => s.id === at) ? at : screens[0].id;
  mon.selected = '';
  saveProject();
  if (monitorTabOpen()) renderMonitorTab();
  // The new devices have tags and alarm bits of their own, wanted also while the tab is closed or in design mode.
  if (pm.active) pmScheduleWatch();
}

function monitorHistoryCan(direction: 'undo' | 'redo'): boolean { return mon.design && mon.history[direction].length > 0; }

/** Edit > Undo / Redo and Ctrl+Z / Ctrl+Y while the tab is open (history.ts). */
function monitorHistoryStep(direction: 'undo' | 'redo'): boolean {
  if (!mon.design || monDrag) return false;
  const entry = MON.step(mon.history, direction, JSON.stringify(monScreens()));
  if (!entry) { toast(direction === 'undo' ? 'Không còn gì để hoàn tác' : 'Không còn gì để làm lại', { kind: 'info', duration: 1200 }); return false; }
  project.monitorScreens = JSON.parse(entry.screens) as MonScreen[];
  mon.known = entry.screens;
  // Back to the screen the change was made on, so it is seen.
  if (monScreens().some(s => s.id === entry.at)) mon.screenId = entry.at;
  saveProject();
  monRenderAll();
  return true;
}

function monSelect(id: string): void {
  if (id === mon.selected) return;
  mon.selected = id;
  mon.attaching = false;
  monRenderHint();
  monRenderSelection();
  monRenderBar();
  monRenderProps();
  revealPropsForSelection(!!id);
  if (!mon.design) monitorLivePicked();
}

/** `settle`: added by a click, so the item looks for a free spot. A drop stays where the user put it. */
function monAdd(type: string, x: number, y: number, settle = false): void {
  if (type === 'pipe') { monPiping(true); return; }
  mon.piping = false;
  // The file first: without one there is nothing to put on the screen.
  if (type === 'picture') { monPickPicture('', x, y); return; }
  monCommit(() => {
    const item = MON.addItem(monScreen(), type, MON.snap(x, mon.grid), MON.snap(y, mon.grid));
    if (!item) return;
    if (settle) MON.settle(monScreen(), item);
    MON.regroup(monScreen(), item);
    mon.selected = item.id;
  });
  revealPropsForSelection(true);
}

// ---- Pictures ----------------------------------------------------------------------------------------------

/** Opens the file dialog, for the picture of an item or ('') for a new one at x, y. */
function monPickPicture(itemId: string, x = 0, y = 0): void {
  const input = monEl<HTMLInputElement>('ms-file');
  if (!input) return;
  monPicking = { screenId: mon.screenId, itemId, x, y };
  input.value = '';   // the same file again counts as well
  input.click();
}

async function monPictureChosen(input: HTMLInputElement): Promise<void> {
  const file = input.files && input.files[0], to = monPicking, from = project;
  monPicking = null;
  if (!file || !to) return;
  // Only a file that takes a while: a box that flashes up is in the way.
  const wait = setTimeout(() => showBusy('Đang đọc ảnh…'), 300);
  try {
    const { picture, dark, note } = await GrafcetStudioMonitorPictures.take(file);
    const screen = project === from ? monScreens().find(s => s.id === to.screenId) : undefined;
    if (!screen || (to.itemId && !screen.items.some(i => i.id === to.itemId))) { toast('Màn hình đã đổi trong lúc đọc ảnh. Hãy chọn lại.', { kind: 'warn' }); return; }
    if (!to.itemId && !MON.room(screen)) { toast('Màn hình đã đủ ' + MON.MAX_ITEMS + ' vật. Hãy thêm màn hình mới.', { kind: 'warn' }); return; }
    monCommit(() => {
      const item = to.itemId ? screen.items.find(i => i.id === to.itemId)! : MON.addItem(screen, 'picture', MON.snap(to.x, mon.grid), MON.snap(to.y, mon.grid))!;
      MON.setPicture(item, picture.id, picture.width, picture.height, dark ? 'lines' : 'gray', MON.clusterOf(screen.items, item));
      // A background: under what is drawn already.
      if (!to.itemId) MON.orderItem(screen, item.id, 'back');
      if (mon.screenId === screen.id) mon.selected = item.id;
    });
    revealPropsForSelection(true);
    if (note) toast(note, { kind: 'info', duration: 5000 });
  } catch (err) {
    notifyError(err instanceof Error ? err.message : 'Không đọc được file này.');
  } finally { clearTimeout(wait); hideBusy(); }
}

function monAction(action: string): void {
  const item = monSelected(), screen = monScreen();
  if (action === 'undo' || action === 'redo') { monitorHistoryStep(action); return; }
  if (action === 'grid') { mon.grid = !mon.grid; monRenderBar(); return; }
  if (!item || (action !== 'delete' && MON.isPipe(item))) return;
  const order = monOrder(action);
  monCommit(() => {
    if (action === 'copy') { const copy = MON.duplicateItem(screen, item.id); if (copy) { MON.regroup(screen, copy); mon.selected = copy.id; } }
    if (action === 'turn') MON.rotateItem(item, 90, MON.clusterOf(screen.items, item));
    if (order) MON.orderItem(screen, item.id, order);
    if (action === 'delete') { MON.removeItem(screen, item.id); mon.selected = ''; }
  });
}

/** Keys while the tab is open (events.js); the ones of the diagram do not apply here. */
function monitorKey(e: KeyboardEvent): void {
  if (monDrag || (e.target as HTMLElement).closest('input, textarea, select') || document.querySelector('.modal-bg.show')) return;
  const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase(), item = monSelected();
  const arrow = ({ arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] } as Record<string, [number, number]>)[key];
  const focused = (e.target as Element).closest('#ms-svg [data-id]'), fold = (e.target as Element).closest<SVGGElement>('#ms-svg [data-fold]'), port = (e.target as Element).closest<SVGGElement>('#ms-svg [data-port]');
  let run: (() => void) | null = null;
  if (!mon.design) {
    if (key === 'escape') run = () => monSelect('');
    else if (fold && !mod && (key === 'enter' || key === ' ')) run = () => mlFold(fold.dataset.fold || '');
    else if (focused && !mod && (key === 'enter' || key === ' ')) run = () => monSelect(focused.getAttribute('data-id') || '');
  } else if (mod && key === 'z') run = () => monAction(e.shiftKey ? 'redo' : 'undo');
  else if (mod && key === 'y') run = () => monAction('redo');
  else if (mod && key === 'd') run = () => monAction('copy');
  // The key by its place: with Shift, or on another layout, it types something else.
  else if (mod && !e.altKey && item && (e.code === 'BracketRight' || e.code === 'BracketLeft')) run = () => monAction(e.code === 'BracketRight' ? (e.shiftKey ? 'front' : 'forward') : e.shiftKey ? 'back' : 'backward');
  else if (mod || e.altKey) return;
  else if (key === 'escape' && mon.piping) run = () => { if (mon.pipeFrom) { mon.pipeFrom = null; monRenderHint(); monRenderSelection(); } else monPiping(false); };
  else if (port && (key === 'enter' || key === ' ')) run = () => monPortPicked(port);
  else if (key === 'escape') run = () => { if (mon.attaching) { mon.attaching = false; monRenderHint(); } else monSelect(''); };
  else if (focused && mon.attaching && (key === 'enter' || key === ' ')) run = () => monAttachTo(focused.getAttribute('data-id') || '');
  else if (focused && (key === 'enter' || key === ' ')) run = () => monSelect(focused.getAttribute('data-id') || '');
  else if (item && (key === 'delete' || key === 'backspace')) run = () => monAction('delete');
  else if (item && key === 'r') run = () => monAction('turn');
  else if (item && arrow && !MON.isPipe(item)) run = () => monCommit(() => {
    const by = e.shiftKey ? 1 : MON.GRID, group = MON.clusterOf(monScreen().items, item);
    MON.setField(item, 'x', item.x + arrow[0] * by, group);
    MON.setField(item, 'y', item.y + arrow[1] * by, group);
    MON.regroup(monScreen(), item);
  });
  if (run) { e.preventDefault(); run(); }
}

// ---- Bar and library ---------------------------------------------------------------------------------------

function monRenderBar(): void {
  const screens = monEl('ms-screens'), tools = monEl('ms-tools'), mode = monEl('ms-mode');
  if (!screens || !tools || !mode) return;
  screens.innerHTML = monScreens().map(s => `<button type="button" class="ms-btn" data-screen="${esc2(s.id)}" aria-pressed="${s.id === mon.screenId}">${esc2(s.name)}</button>`).join('')
    + (mon.design ? '<button type="button" class="ms-btn" data-screen="">+ Màn hình</button>'
      + '<button type="button" class="ms-btn" data-file="import" title="Thêm màn hình từ file màn hình hoặc file project khác">Import</button>'
      + '<button type="button" class="ms-btn" data-file="export" title="Lưu màn hình ra file, kèm ảnh máy, để dùng cho project khác">Export</button>' : '');
  const item = monSelected(), full = !MON.room(monScreen()), noCopy = !!item && MON.room(monScreen()) < MON.copiedWith(monScreen(), item).length;
  const stuck = (action: string): boolean => { const order = monOrder(action); return !!order && !!item && !MON.canOrder(monScreen(), item, order); };
  const off = (action: string): boolean => (action === 'undo' || action === 'redo' ? !monitorHistoryCan(action) : action !== 'grid' && (!item || stuck(action) || (action === 'copy' && noCopy) || (action === 'turn' && MON.isGroup(item)) || (action !== 'delete' && MON.isPipe(item))));
  tools.innerHTML = mon.design ? MON_TOOLS.map(([action, text, title]) => `<button type="button" class="ms-btn" data-tool="${action}" title="${title}"${off(action) ? ' disabled' : ''}`
    + `${action === 'grid' ? ` aria-pressed="${mon.grid}"` : ''}>${text}</button>`).join('') : '';
  mode.textContent = mon.design ? 'Xong' : 'Thiết kế';
  monEl('ms-lib')?.querySelectorAll('button').forEach(b => { b.disabled = full; if (b.dataset.new === 'pipe') b.setAttribute('aria-pressed', String(mon.piping)); });
}

function monInitDesigner(panel: HTMLElement): void {
  const lib = monEl('ms-lib'), svg = monEl<SVGSVGElement>('ms-svg');
  if (!lib || !svg) return;
  lib.innerHTML = '<h3>Kéo vào màn hình</h3><div class="ms-lib-grid">' + MON.TYPES.reduce<string[]>((all, type) => all.concat(type === 'pipeEnd' ? [type, 'pipe'] : type), []).map(type =>
    `<button type="button" data-new="${type}">${GrafcetStudioMonitorSymbols.icon(type)}<span>${esc2(MON.SPECS[type].name)}</span></button>`).join('') + '</div>';
  panel.querySelector('.ms-bar')?.addEventListener('click', e => {
    const button = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!button) return;
    if (button.id === 'ms-mode') { mon.design = !mon.design; mon.selected = ''; mon.folds.clear(); monRenderAll(); }
    else if (button.dataset.tool) monAction(button.dataset.tool);
    else if (button.dataset.screen) { mon.screenId = button.dataset.screen; mon.selected = ''; monRenderAll(); }
    else if (button.dataset.file === 'export') void monExportScreens();
    else if (button.dataset.file === 'import') monImportScreens();
    else if (button.dataset.screen === '') {
      monCommit(() => { const screen = MON.newScreen(monScreens()); monScreens().push(screen); mon.screenId = screen.id; mon.selected = ''; });
    }
  });
  // Library: dropped on the screen, or added in the middle by a click / Enter.
  lib.addEventListener('pointerdown', e => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-new]');
    if (!button || button.disabled || e.button !== 0) return;
    monNew = { type: button.dataset.new || '', x: e.clientX, y: e.clientY, ghost: null };
    button.setPointerCapture(e.pointerId);
  });
  lib.addEventListener('pointermove', e => {
    if (!monNew) return;
    if (!monNew.ghost && Math.hypot(e.clientX - monNew.x, e.clientY - monNew.y) > MON_DRAG_START) {
      monNew.ghost = document.createElement('div');
      monNew.ghost.className = 'ms-ghost';
      monNew.ghost.innerHTML = GrafcetStudioMonitorSymbols.icon(monNew.type);
      document.body.appendChild(monNew.ghost);
    }
    if (monNew.ghost) { monNew.ghost.style.left = e.clientX + 'px'; monNew.ghost.style.top = e.clientY + 'px'; }
  });
  const dropped = (e: PointerEvent, keep: boolean): void => {
    const added = monNew;
    monNew = null;
    if (!added || !added.ghost) return;
    added.ghost.remove();
    const area = svg.getBoundingClientRect();
    if (!keep || e.clientX < area.left || e.clientX > area.right || e.clientY < area.top || e.clientY > area.bottom) return;
    const p = monPoint(e);
    monAdd(added.type, p.x, p.y);
  };
  let dragged = false;
  lib.addEventListener('pointerup', e => { dragged = !!(monNew && monNew.ghost); dropped(e, true); });
  lib.addEventListener('pointercancel', e => dropped(e, false));
  lib.addEventListener('click', e => {
    const button = (e.target as HTMLElement).closest<HTMLElement>('[data-new]');
    if (dragged) { dragged = false; return; }
    if (!button) return;
    if (button.dataset.new === 'pipe') { monPiping(!mon.piping); return; }
    monAdd(button.dataset.new || '', mon.view.x + mon.view.w / 2, mon.view.y + mon.view.h / 2, true);
  });
  const file = document.createElement('input');
  file.type = 'file'; file.id = 'ms-file'; file.hidden = true;
  // DWG and DXF can be picked too: the app then says what to do, instead of an empty folder.
  file.accept = '.svg,.png,.jpg,.jpeg,.webp,.dwg,.dxf';
  file.addEventListener('change', () => { void monPictureChosen(file); });
  panel.appendChild(file);
  svg.addEventListener('pointerdown', monPointerDown);
  svg.addEventListener('pointermove', monPointerMove);
  svg.addEventListener('pointerup', monPointerUp);
  svg.addEventListener('pointercancel', monPointerUp);
  const props = monEl('monitor-props');
  props?.addEventListener('change', monPropChanged);
  props?.addEventListener('input', e => { const input = e.target as HTMLInputElement; if (input.dataset.try !== undefined) monTry(Number(input.value) / 100); });
  props?.addEventListener('click', monPropClicked);
}

// ---- Dragging ----------------------------------------------------------------------------------------------

function monPointerDown(e: PointerEvent): void {
  if (e.button > 1 || monDrag) return;
  const target = e.target as Element, node = target.closest<SVGGElement>('[data-id], [data-label]'), p = monPoint(e), id = (node && (node.dataset.id || node.dataset.label)) || '';
  const start = (kind: MonDrag['kind'], fromX: number, fromY: number, item?: MonItem): void => {
    monDrag = { kind, item, group: item ? MON.clusterOf(monScreen().items, item) : [], before: JSON.stringify(monScreens()), startX: p.x, startY: p.y, fromX, fromY, moved: false, frame: 0, over: id, fold: target.closest<SVGGElement>('[data-fold]')?.dataset.fold || '' };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  // A field of the Properties panel being typed in is taken over first (its change event).
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  if (!mon.design || e.button !== 0) { start('pan', mon.view.x, mon.view.y); return; }
  if (mon.piping) {
    const port = target.closest<SVGGElement>('[data-port]');
    if (port) { e.preventDefault(); monPortPicked(port); } else start('pan', mon.view.x, mon.view.y);
    return;
  }
  if (mon.attaching) { e.preventDefault(); if (node) monAttachTo(id); return; }
  const picked = monSelected();
  if (picked && target.closest('[data-handle]')) { start('size', 0, 0, picked); return; }
  if (node) {
    monSelect(id);
    const item = monSelected();
    if (!item) return;
    // A pipe has no place of its own: it follows what it joins.
    if (MON.isPipe(item)) { start('pan', mon.view.x, mon.view.y); return; }
    if (node.dataset.label) start('label', MON.numberOf(item, 'labelX'), MON.numberOf(item, 'labelY'), item);
    else start('move', item.x, item.y, item);
    return;
  }
  monSelect('');
  start('pan', mon.view.x, mon.view.y);
}

function monPointerMove(e: PointerEvent): void {
  const drag = monDrag;
  if (!drag) return;
  const p = monPoint(e), dx = p.x - drag.startX, dy = p.y - drag.startY, item = drag.item;
  if (!drag.moved && Math.hypot(dx, dy) * monScale() < MON_DRAG_START) return;
  // An axis tried out goes back first: things are dragged where they stand at the start.
  if (!drag.moved && drag.kind !== 'pan' && mon.tries.size) { monTryReset(); monRenderProps(); }
  drag.moved = true;
  // startX / startY stay under the pointer: the view moves, not the point.
  if (drag.kind === 'pan') { monSetView(mon.view.x - dx, mon.view.y - dy, mon.view.w); return; }
  if (!item) return;
  if (drag.kind === 'move') {
    MON.setField(item, 'x', MON.snap(drag.fromX + dx, mon.grid), drag.group);
    MON.setField(item, 'y', MON.snap(drag.fromY + dy, mon.grid), drag.group);
  } else if (drag.kind === 'label') {
    MON.setField(item, 'labelX', Math.round(drag.fromX + dx));
    MON.setField(item, 'labelY', Math.round(drag.fromY + dy));
  } else {
    const local = MON.toLocal(item, p.x, p.y);
    MON.resizeItem(item, local.x, local.y, mon.grid, drag.group);
  }
  if (!drag.frame) drag.frame = requestAnimationFrame(() => { drag.frame = 0; if (monDrag === drag) monRedraw(drag.group, drag.kind === 'size'); });
}

/** Pixels per unit of the screen being drawn. */
function monScale(): number { return monEl<SVGSVGElement>('ms-svg')?.getScreenCTM()?.a || 1; }

/** While dragging only the dragged item, what it carries and their labels change, not the whole screen. */
function monRedraw(group: MonItem[], resized: boolean): void {
  const item = group[0], place = mon.places.get(item.id), carrier = monCarrier(item);
  if (place && resized) {
    const holder = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    holder.innerHTML = monNodeHtml(monTabView(), item, carrier);
    monIndexNodes(holder);
    place.replaceWith(holder.firstElementChild!);
  } else place?.setAttribute('transform', monPlaceIn(item, carrier));
  // What is in a group is drawn on its own.
  if (MON.isGroup(item)) group.slice(1).forEach(i => { if (i.parentId === item.id) mon.places.get(i.id)?.setAttribute('transform', monPlace(i)); });
  group.forEach(i => mon.labels.get(i.id)?.setAttribute('transform', monLabelPlace(i)));
  monMovePipes(group);
  monRenderSelection();
}

// ---- Pipes -------------------------------------------------------------------------------------------------

/** "Ống nối" on or off: while it is on, a click on a port and another one joins them. */
function monPiping(on: boolean): void {
  if (on) monSelect('');
  mon.piping = on && MON.room(monScreen()) > 0;
  mon.pipeFrom = null;
  monRenderHint();
  monRenderSelection();
  monRenderBar();
}

/** The mode stays on, so several pipes can be drawn one after the other. */
function monPortPicked(node: SVGGElement): void {
  const end: GrafcetStudioMonitorScreen.PipeEnd = { itemId: node.dataset.of || '', port: Number(node.dataset.port) }, from = mon.pipeFrom;
  const again = !!from && from.itemId === end.itemId && from.port === end.port;
  if (from && !again) {
    const problem = MON.joinProblem(monScreen(), from, end);
    if (problem) { toast(problem, { kind: 'warn' }); return; }
    mon.pipeFrom = null;
    monCommit(() => { MON.addPipe(monScreen(), from, end); });
    return;
  }
  mon.pipeFrom = again ? null : end;
  monRenderHint();
  monRenderSelection();
}

function monPipeProps(pipe: MonItem): string {
  const end = (key: 'from' | 'to', label: string): string => {
    const item = monItem(MON.endOf(pipe, key).itemId);
    return `<div class="pg-row"><div class="pg-name">${label}</div><div class="pg-val"><span class="ms-filename">${esc2(item ? monItemName(item) : '?')}</span></div></div>`;
  };
  return monGroup('ms-item', 'Ống nối', end('from', 'Từ') + end('to', 'Tới')
    + '<div class="ms-prop-actions"><button type="button" class="btn" data-do="turnpipe">Đổi chiều</button><button type="button" class="btn r" data-do="droppipe">Xoá ống</button></div>')
    + '<div class="pg-hint">Ống tự đi theo khi dời thiết bị. Ống sáng khi cả hai phía thông tới bồn hoặc đầu ống, qua bơm đang chạy và van đang mở.</div>';
}

/** Which signals tell the state of a pump, mixer or valve: a wrong guess shows before the PLC is there. */
function monRolesHint(item: MonItem): string {
  const device = MON.deviceOf(item, mon.catalog), roles = device && GrafcetStudioMonitorLive.rolesFor(item, device.signals.map(s => s.name), monLibraryDevice(device.format));
  if (!roles || !roles.process) return '';
  const valve = roles.process === 'valve';
  const found = [[valve ? 'đã mở' : 'đang chạy', roles.work], ['đã đóng', roles.home], [valve ? 'lệnh mở' : 'lệnh chạy', roles.toWork], ['lệnh đóng', roles.toHome], ['lỗi', roles.error]]
    .filter(([, name]) => name).map(([what, name]) => what + ': ' + name);
  return '<div class="pg-hint">' + esc2(found.length ? 'Đọc ' + found.join(', ') + '.' : 'Không nhận ra tín hiệu nào.') + ' Chưa đúng thì chọn lại ở Device Library, tab Monitor.</div>';
}

// ---- Clusters ----------------------------------------------------------------------------------------------

/** "Chọn trên hình": the item clicked carries the picked one from now on. */
function monAttachTo(id: string): void {
  const item = monSelected();
  if (!item || id === item.id) return;
  let done = false;
  monCommit(() => { done = MON.attachItem(monScreen(), item.id, id); });
  const carrier = monItem(id);
  toast(done ? 'Đã gắn vào ' + (carrier ? monItemName(carrier) : '') : 'Không gắn được: vật đó không mang vật khác, hoặc đang được vật này mang.', { kind: done ? 'success' : 'info' });
}

/** Moves the picked axis by hand, `at` 0 to 1 of its way, to see its cluster go along without a PLC. */
function monTry(at: number): void {
  const item = monSelected();
  if (!item) return;
  mon.tries.set(item.id, at);
  monMove(item, at);
  monRenderSelection();
}

function monTryReset(): void {
  mon.tries.forEach((_, id) => { const item = monItem(id); if (item) monMove(item, 0); });
  mon.tries.clear();
  monRenderSelection();
}

/** What belongs to a group, and the way to take in what stood there before the frame. */
function monZoneHtml(group: MonItem): string {
  const inside = MON.clusterOf(monScreen().items, group).length - 1, loose = MON.looseIn(monScreen(), group).length;
  return monGroup('ms-cluster', 'Trong cụm', `<div class="ms-prop-actions"><button type="button" class="btn" data-do="take"${loose ? '' : ' disabled'}>Lấy thiết bị trong khung (${loose})</button></div>`
    + `<div class="pg-hint">Đang có ${inside} vật. Thả một thiết bị vào khung thì nó vào cụm, kéo ra ngoài thì nó rời cụm. Kéo khung thì cả cụm đi theo.</div>`);
}

function monClusterHtml(item: MonItem): string {
  if (MON.isGroup(item)) return monZoneHtml(item);
  const screen = monScreen(), carried = MON.clusterOf(screen.items, item).length - 1, tried = Math.round((mon.tries.get(item.id) || 0) * 100);
  return monGroup('ms-cluster', 'Cụm chuyển động', monChoice('parent', 'Gắn vào', monOption('', '(đứng riêng)', item.parentId || '')
      + MON.carriersFor(screen, item).map(i => monOption(i.id, monItemName(i), item.parentId || '')).join(''))
    + '<div class="ms-prop-actions">' + (MON.moves(item) ? `<label class="ms-try">Thử chuyển động<input type="range" id="ms-f-try" data-try min="0" max="100" value="${tried}"></label>` : '')
    + `<button type="button" class="btn" data-do="attach">Chọn trên hình</button>`
    + (item.parentId ? '<button type="button" class="btn" data-do="free">Tháo ra</button>' : '')
    + (MON.moves(item) ? '<button type="button" class="btn" data-do="start">Về vị trí đầu</button>' : '') + '</div>'
    + (carried ? `<div class="pg-hint">Đang mang ${carried} vật. Kéo, xoay, nhân đôi vật này thì chúng đi theo.</div>` : ''));
}

function monPointerUp(e: PointerEvent): void {
  const picks = e.type === 'pointerup' && e.button === 0;
  const drag = monDrag;
  if (!drag) return;
  if (drag.frame) cancelAnimationFrame(drag.frame);
  monDrag = null;
  if (drag.kind === 'pan') { if (!mon.design && !drag.moved && picks) { if (drag.fold) mlFold(drag.fold); else monSelect(drag.over); } return; }
  // Moved already while dragging; where it was let go says which group it is in.
  if (drag.moved) monCommit(() => { if (drag.kind === 'move' && drag.item) MON.regroup(monScreen(), drag.item); }, drag.before);
}

// ---- Settings (Properties panel) ---------------------------------------------------------------------------

function monRow(key: string, label: string, control: string): string {
  return `<div class="pg-row"><label class="pg-name" for="ms-f-${key}">${esc2(label)}</label><div class="pg-val">${control}</div></div>`;
}

function monInput(key: string, label: string, value: string, attrs = ''): string {
  return monRow(key, label, `<input class="pg-input" id="ms-f-${key}" data-field="${key}" value="${esc2(value)}" autocomplete="off" ${attrs}>`);
}

function monChoice(key: string, label: string, options: string): string {
  return monRow(key, label, `<select class="pg-input" id="ms-f-${key}" data-field="${key}">${options}</select>`);
}

const monOption = (value: string, text: string, current: string): string => `<option value="${esc2(value)}"${value === current ? ' selected' : ''}>${esc2(text)}</option>`;

function monGroup(key: string, title: string, body: string): string {
  return `<div class="pg-cat" data-pg-cat="${key}"><div class="pg-cat-head" onclick="pgToggle(this)"><span class="pg-chev">&#9662;</span>${esc2(title)}</div><div class="pg-body">${body}</div></div>`;
}

const monPointsMissing = (item: MonItem): GrafcetStudioProject.ServoPoint[] => {
  const key = (item.variable || '').toLowerCase();
  return key ? GrafcetStudioMonitorLive.pointsToAdd(item, mon.uses.get(key) || [], mon.points.get(key), mon.constants) : [];
};

/** Where the stops of a servo come from, and the way to the Points sheet of the linked workbook. */
function monPointsHtml(item: MonItem): string {
  if (MON.kindOf(item.type) !== 'servo') return '';
  const rows = mon.points.get((item.variable || '').toLowerCase()) || [], missing = monPointsMissing(item), linked = !!wbLink();
  const empty = rows.filter(p => p.position === null).length;
  const hint = !item.variable ? 'Chọn servo ở ô Thiết bị phía trên trước, rồi mới thêm điểm vào Excel được.'
    : !linked ? 'Vạch chia đều. Muốn đúng vị trí thật thì liên kết project với file Excel trước (Sync from Excel, rồi chọn Link).'
    : !rows.length ? 'Vạch chia đều. Bấm nút để app ghi các điểm vào sheet Points, rồi điền cột Position và lưu file.'
    : empty ? `Còn ${empty} điểm chưa có Position nên vạch chia đều. Điền trong sheet Points rồi lưu file.` : 'Vị trí lấy từ sheet Points.';
  return monGroup('ms-points', 'Bảng điểm', '<div class="ms-prop-actions">'
    + `<button type="button" class="btn" data-do="points"${linked && missing.length && !mon.adding ? '' : ' disabled'}>${mon.adding ? 'Đang ghi…' : `Thêm điểm vào Excel (${missing.length})`}</button>`
    + (linked ? '<button type="button" class="btn" data-do="excel">Mở Excel</button>' : '') + `</div><div class="pg-hint">${hint}</div>`);
}

function monAddPoints(item: MonItem): void {
  const link = wbLink(), host = wsHost(), points = monPointsMissing(item);
  if (!link || !points.length || mon.adding) return;
  if (!host) { notifyError('Ghi vào Excel chỉ chạy trong app trên máy tính.'); return; }
  mon.adding = 'wbp-' + Date.now();
  mon.addingPoints = points;
  host.postMessage({ type: 'VARIABLE_WORKBOOK_FILE', payload: { action: 'addPoints', requestId: mon.adding, path: link.path, hash: link.fileHash, points } });
  monRenderProps();
}

/** The host wrote the points, or could not. The project takes the same rows, so there is nothing left to Sync. */
function monitorPointsAdded(message: { requestId: string; path: string; hash: string }, ok: boolean): void {
  if (!mon.adding || message.requestId !== mon.adding) return;
  const link = wbLink(), points = mon.addingPoints;
  mon.adding = '';
  mon.addingPoints = [];
  if (ok && link && wbLinkedTo(message.path)) {
    project.servoPoints = (project.servoPoints || []).concat(points);
    if (message.hash) link.fileHash = message.hash;
    saveProject();
    toast(`Đã thêm ${points.length} điểm vào sheet Points. Điền cột Position rồi lưu file.`, { action: { label: 'Mở Excel', run: wbOpenExcel } });
  }
  if (!monitorTabOpen()) return;
  monReadCatalog();
  monRenderAll();
}

/** Name of the picture, and what to do when there is none. */
function monPictureRow(item: MonItem): string {
  const id = MON.textOf(item, 'image'), view = id ? GrafcetStudioMonitorPictures.view(id, monPictureArrived) : null, lost = !!view && view.state === 'missing';
  return `<div class="pg-row"><div class="pg-name">Ảnh</div><div class="pg-val"><span class="ms-filename${lost ? ' ms-lost' : ''}" title="${esc2(view ? view.name : '')}">${esc2(!view ? '(chưa chọn)' : lost ? 'Không tìm thấy ảnh' : view.name)}</span></div></div>`
    + `<div class="ms-prop-actions"><button type="button" class="btn" data-do="picture">${lost || !view ? 'Chọn ảnh…' : 'Đổi ảnh…'}</button></div>`
    + '<div class="pg-hint">' + (lost ? 'Ảnh không còn trong máy này. Chọn lại đúng file cũ thì mọi vật dùng ảnh đó đều hiện lại. ' : '') + 'Nhận SVG, PNG, JPG, WebP. Bản vẽ DWG/DXF phải xuất ra SVG trước.</div>';
}

function monFieldRow(item: MonItem, field: GrafcetStudioMonitorScreen.Field): string {
  if (field.kind === 'picture') return monPictureRow(item);
  const value = MON.textOf(item, field.key);
  if (field.kind === 'flag') return monRow(field.key, field.label, `<input type="checkbox" class="pg-check" id="ms-f-${field.key}" data-field="${field.key}"${item.props[field.key] ? ' checked' : ''}>`);
  if (field.kind === 'choice') return monChoice(field.key, field.label, (field.choices || []).map(c => monOption(c[0], c[1], value)).join(''));
  if (field.kind === 'signal') {
    const signals = (MON.deviceOf(item, mon.catalog)?.signals || []).map(s => s.name), found = GrafcetStudioMonitorLive.robotSignal(field.key, signals);
    return monChoice(field.key, field.label, monOption('', found ? 'Tự nhận: ' + found : '(không có)', value)
      + (value && signals.indexOf(value) < 0 ? monOption(value, value + ' (không có trong struct)', value) : '') + signals.map(s => monOption(s, s, value)).join(''));
  }
  if (field.kind === 'flow') {
    const unit = (id: string | null | undefined): string => (project.units || []).find(u => u.id === id)?.name || '';
    return monChoice(field.key, field.label, monOption('', '(chưa chọn)', value)
      + (project.diagrams || []).map(d => monOption(d.id, [unit(d.unitId), d.name].filter(Boolean).join(' · '), value)).join(''));
  }
  return monInput(field.key, field.label, value, field.kind === 'number' ? 'inputmode="decimal"' : '');
}

function monVariableRow(item: MonItem, source: 'device' | 'bool' | 'number'): string {
  const current = item.variable || '';
  if (source !== 'device') {
    const known = !current || mon.catalog.tags.some(t => t.name.toLowerCase() === current.toLowerCase());
    return monInput('variable', MON.specOf(item.type)?.sourceLabel || 'Biến', current, `list="ms-tags" placeholder="${MON.specOf(item.type)?.sourceLabel ? 'Bit = 1 (trống: luôn hiện)' : source === 'bool' ? 'Biến Bool' : 'Biến số'}"`)
      + `<datalist id="ms-tags">${mon.catalog.tags.filter(t => t.bool === (source === 'bool')).map(t => `<option value="${esc2(t.name)}">${esc2(t.comment)}</option>`).join('')}</datalist>`
      + (known ? '' : '<div class="pg-hint">Project không có biến này. Nếu đây là địa chỉ PLC thì vẫn dùng được.</div>');
  }
  const device = MON.deviceOf(item, mon.catalog), value = device ? device.label : current;
  const list = (match: boolean): string => mon.catalog.devices.filter(d => (d.symbol === MON.kindOf(item.type)) === match)
    .map(d => monOption(d.label, d.comment ? d.label + ' ' + d.comment : d.label, value)).join('');
  const others = list(false);
  return monChoice('variable', 'Thiết bị', monOption('', '(chưa gán)', value) + (current && !device ? monOption(current, current + ' (không còn trong project)', value) : '')
    + list(true) + (others ? `<optgroup label="Loại khác">${others}</optgroup>` : '')) + monRolesHint(item);
}

function monRenderProps(): void {
  const box = monEl('monitor-props');
  if (!box) return;
  const focused = document.activeElement && box.contains(document.activeElement) ? document.activeElement.id : '';
  monFillProps(box);
  if (focused) monEl(focused)?.focus();
}

function monFillProps(box: HTMLElement): void {
  const screen = monScreen(), item = monSelected();
  if (!mon.design) {
    mlBuildPane(box);
    return;
  }
  if (!item) {
    const missing = MON.missingDevices(screen, mon.catalog).length;
    box.innerHTML = monGroup('ms-screen', 'Màn hình', monInput('screenName', 'Tên', screen.name)
      + `<div class="ms-prop-actions"><button type="button" class="btn" data-do="missing"${missing && MON.room(screen) ? '' : ' disabled'}>Thêm thiết bị còn thiếu (${missing})</button>`
      + `<button type="button" class="btn r" data-do="drop"${monScreens().length > 1 ? '' : ' disabled'}>Xoá màn hình</button></div>`)
      + '<div class="pg-hint">Kéo ký hiệu từ thư viện vào, rồi chọn thiết bị ở đây. Bấm một vật để sửa.</div>';
    return;
  }
  if (MON.isPipe(item)) { box.innerHTML = monPipeProps(item); return; }
  const spec = MON.specOf(item.type);
  const fields = (spec ? spec.fields : []).filter(f => !f.hidden && !/^label[XY]$/.test(f.key));
  box.innerHTML = monGroup('ms-item', spec ? spec.name : 'Ký hiệu của bản mới hơn', (spec && spec.source ? monVariableRow(item, spec.source) : '')
    + fields.map(f => monFieldRow(item, f) + (item.type === 'picture' && f.key === 'width' ? monInput('height', 'Cao', String(Math.round(MON.heightOf(item) * 100) / 100), 'inputmode="decimal"') : '')).join('')
    + (spec ? '' : '<div class="pg-hint">Bản app này chưa vẽ được ký hiệu này. Dữ liệu của nó vẫn được giữ.</div>'))
    + monPointsHtml(item) + monClusterHtml(item) + monGroup('ms-place', 'Vị trí', monInput('x', 'X', String(Math.round(item.x))) + monInput('y', 'Y', String(Math.round(item.y))) + (MON.isGroup(item) ? '' : monInput('angle', 'Góc', String(item.angle))));
}

function monPropChanged(e: Event): void {
  const input = e.target as HTMLInputElement | HTMLSelectElement, key = input.dataset.field;
  if (!key || !mon.design) return;
  const value = input instanceof HTMLInputElement && input.type === 'checkbox' ? input.checked : input.value;
  const item = monSelected();
  if (!item && key !== 'screenName') return;
  monCommit(() => {
    // A value that is not one is not taken; drawing the panel again puts the old one back.
    if (item && key === 'parent') MON.attachItem(monScreen(), item.id, String(value));
    else if (item) {
      MON.setField(item, key, value, MON.clusterOf(monScreen().items, item));
      if (key === 'x' || key === 'y') MON.regroup(monScreen(), item);
    }
    else if (String(value).trim()) monScreen().name = MON.uniqueName(monScreens(), String(value).trim(), mon.screenId);
  }, undefined, false);
  // After the browser has moved the focus: Tab goes on to the next field instead of losing its place.
  setTimeout(monRenderProps, 0);
}

function monPropClicked(e: Event): void {
  if (!mon.design) { mlPaneClicked(e); return; }
  const action = (e.target as HTMLElement).closest<HTMLElement>('[data-do]')?.dataset.do;
  if (!action) return;
  const item = monSelected();
  if (action === 'attach') { mon.attaching = true; monRenderHint(); }
  if (action === 'free' && item) monCommit(() => { MON.attachItem(monScreen(), item.id, ''); });
  if (action === 'take' && item) {
    let taken = 0;
    monCommit(() => { taken = MON.takeLoose(monScreen(), item); });
    toast('Đã lấy ' + taken + ' vật vào ' + (MON.textOf(item, 'label') || 'cụm'), { kind: 'success' });
  }
  if (action === 'turnpipe' && item) monCommit(() => MON.turnPipe(item));
  if (action === 'droppipe') monAction('delete');
  if (action === 'points' && item) monAddPoints(item);
  if (action === 'excel') wbOpenExcel();
  if (action === 'picture' && item) monPickPicture(item.id);
  if (action === 'start') { monTryReset(); monRenderProps(); }
  if (action === 'drop' && monScreens().length > 1) {
    monCommit(() => { project.monitorScreens = monScreens().filter(s => s.id !== mon.screenId); });
    toast('Đã xoá màn hình', { action: { label: 'Hoàn tác', run: () => { if (monitorTabOpen()) monitorHistoryStep('undo'); } } });
  }
  if (action === 'missing') {
    let added = 0;
    monCommit(() => { added = MON.addMissing(monScreen(), mon.catalog); });
    const left = MON.missingDevices(monScreen(), mon.catalog).length;
    toast('Đã thêm ' + added + ' thiết bị' + (left ? ', còn ' + left + ' chưa có chỗ. Hãy thêm màn hình mới' : ''));
  }
}
