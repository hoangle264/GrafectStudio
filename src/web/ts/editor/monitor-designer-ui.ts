"use strict";

// Designing a monitoring screen (docs/DESIGN_MONITOR_SCREEN.md, section 5): the symbol library, dragging and resizing,
// the settings in the Properties panel, undo, keys. Every change goes through monCommit(), which saves and records it.

interface MonDrag {
  kind: 'move' | 'label' | 'size' | 'pan';
  item?: MonItem;
  /** Text of all screens before the drag, for undo. */
  before: string;
  startX: number; startY: number;
  fromX: number; fromY: number;
  moved: boolean;
  frame: number;
  /** Item under the pointer when it went down, while viewing: picked when it comes up without a move. */
  over?: string;
}
interface MonNew { type: string; x: number; y: number; ghost: HTMLElement | null; }

const MON_DRAG_START = 4;
const MON_TOOLS: [action: string, text: string, title: string][] = [
  ['undo', 'Hoàn tác', 'Ctrl+Z'], ['redo', 'Làm lại', 'Ctrl+Y'], ['copy', 'Nhân đôi', 'Ctrl+D'], ['turn', 'Xoay 90°', 'R'],
  ['front', 'Lên trên', 'Vẽ đè lên các vật khác'], ['back', 'Xuống dưới', 'Nằm dưới các vật khác'], ['delete', 'Xoá', 'Delete'], ['grid', 'Bắt lưới', 'Vị trí chẵn 5 px']];

let monDrag: MonDrag | null = null;
let monNew: MonNew | null = null;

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
  monRenderSelection();
  monRenderBar();
  monRenderProps();
  revealPropsForSelection(!!id);
  if (!mon.design) monitorLivePicked();
}

/** `view` given = added by a click: the item looks for a free spot in it. A drop stays where the user put it. */
function monAdd(type: string, x: number, y: number, view?: MonBox): void {
  monCommit(() => {
    const item = MON.addItem(monScreen(), type, MON.snap(x, mon.grid), MON.snap(y, mon.grid));
    if (!item) return;
    if (view) MON.settle(monScreen(), item, view);
    mon.selected = item.id;
  });
  revealPropsForSelection(true);
}

function monAction(action: string): void {
  const item = monSelected(), screen = monScreen();
  if (action === 'undo' || action === 'redo') { monitorHistoryStep(action); return; }
  if (action === 'grid') { mon.grid = !mon.grid; monRenderBar(); return; }
  if (!item) return;
  monCommit(() => {
    if (action === 'copy') { const copy = MON.duplicateItem(screen, item.id); if (copy) mon.selected = copy.id; }
    if (action === 'turn') MON.rotateItem(item, 90);
    if (action === 'front' || action === 'back') MON.orderItem(screen, item.id, action === 'front');
    if (action === 'delete') { MON.removeItem(screen, item.id); mon.selected = ''; }
  });
}

/** Keys while the tab is open (events.js); the ones of the diagram do not apply here. */
function monitorKey(e: KeyboardEvent): void {
  if (monDrag || (e.target as HTMLElement).closest('input, textarea, select') || document.querySelector('.modal-bg.show')) return;
  const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase(), item = monSelected();
  const arrow = ({ arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] } as Record<string, [number, number]>)[key];
  const focused = (e.target as Element).closest('#ms-svg [data-id]');
  let run: (() => void) | null = null;
  if (!mon.design) {
    if (key === 'escape') run = () => monSelect('');
    else if (focused && !mod && (key === 'enter' || key === ' ')) run = () => monSelect(focused.getAttribute('data-id') || '');
  } else if (mod && key === 'z') run = () => monAction(e.shiftKey ? 'redo' : 'undo');
  else if (mod && key === 'y') run = () => monAction('redo');
  else if (mod && key === 'd') run = () => monAction('copy');
  else if (mod || e.altKey) return;
  else if (key === 'escape') run = () => monSelect('');
  else if (focused && (key === 'enter' || key === ' ')) run = () => monSelect(focused.getAttribute('data-id') || '');
  else if (item && (key === 'delete' || key === 'backspace')) run = () => monAction('delete');
  else if (item && key === 'r') run = () => monAction('turn');
  else if (item && arrow) run = () => monCommit(() => {
    const by = e.shiftKey ? 1 : MON.GRID;
    MON.setField(item, 'x', item.x + arrow[0] * by);
    MON.setField(item, 'y', item.y + arrow[1] * by);
  });
  if (run) { e.preventDefault(); run(); }
}

// ---- Bar and library ---------------------------------------------------------------------------------------

function monRenderBar(): void {
  const screens = monEl('ms-screens'), tools = monEl('ms-tools'), mode = monEl('ms-mode');
  if (!screens || !tools || !mode) return;
  screens.innerHTML = monScreens().map(s => `<button type="button" class="ms-btn" data-screen="${esc2(s.id)}" aria-pressed="${s.id === mon.screenId}">${esc2(s.name)}</button>`).join('')
    + (mon.design ? '<button type="button" class="ms-btn" data-screen="">+ Màn hình</button>' : '');
  const item = monSelected(), full = !MON.room(monScreen());
  const off = (action: string): boolean => (action === 'undo' || action === 'redo' ? !monitorHistoryCan(action) : action !== 'grid' && (!item || (action === 'copy' && full)));
  tools.innerHTML = mon.design ? MON_TOOLS.map(([action, text, title]) => `<button type="button" class="ms-btn" data-tool="${action}" title="${title}"${off(action) ? ' disabled' : ''}`
    + `${action === 'grid' ? ` aria-pressed="${mon.grid}"` : ''}>${text}</button>`).join('') : '';
  mode.textContent = mon.design ? 'Xong' : 'Thiết kế';
  monEl('ms-lib')?.querySelectorAll('button').forEach(b => { b.disabled = full; });
}

function monInitDesigner(panel: HTMLElement): void {
  const lib = monEl('ms-lib'), svg = monEl<SVGSVGElement>('ms-svg');
  if (!lib || !svg) return;
  lib.innerHTML = '<h3>Kéo vào màn hình</h3><div class="ms-lib-grid">' + MON.TYPES.map(type =>
    `<button type="button" data-new="${type}">${GrafcetStudioMonitorSymbols.icon(type)}<span>${esc2(MON.SPECS[type].name)}</span></button>`).join('') + '</div>';
  panel.querySelector('.ms-bar')?.addEventListener('click', e => {
    const button = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!button) return;
    if (button.id === 'ms-mode') { mon.design = !mon.design; mon.selected = ''; monRenderAll(); }
    else if (button.dataset.tool) monAction(button.dataset.tool);
    else if (button.dataset.screen) { mon.screenId = button.dataset.screen; mon.selected = ''; monRenderAll(); }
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
    const v = monView();
    monAdd(button.dataset.new || '', v.x + v.w / 2, v.y + v.h / 2, v);
  });
  svg.addEventListener('pointerdown', monPointerDown);
  svg.addEventListener('pointermove', monPointerMove);
  svg.addEventListener('pointerup', monPointerUp);
  svg.addEventListener('pointercancel', monPointerUp);
  const props = monEl('monitor-props');
  props?.addEventListener('change', monPropChanged);
  props?.addEventListener('click', monPropClicked);
}

// ---- Dragging ----------------------------------------------------------------------------------------------

function monPointerDown(e: PointerEvent): void {
  if (e.button > 1 || monDrag) return;
  const target = e.target as Element, node = target.closest<SVGGElement>('[data-id], [data-label]'), p = monPoint(e);
  const start = (kind: MonDrag['kind'], fromX: number, fromY: number, item?: MonItem, over?: string): void => {
    monDrag = { kind, item, over, before: JSON.stringify(monScreens()), startX: p.x, startY: p.y, fromX, fromY, moved: false, frame: 0 };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  // A field of the Properties panel being typed in is taken over first (its change event).
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  if (mon.design && e.button === 0) {
    const picked = monSelected();
    if (picked && target.closest('[data-handle]')) { start('size', 0, 0, picked); return; }
    if (node) {
      monSelect(node.dataset.id || node.dataset.label || '');
      const item = monSelected();
      if (!item) return;
      if (node.dataset.label) start('label', MON.numberOf(item, 'labelX'), MON.numberOf(item, 'labelY'), item);
      else start('move', item.x, item.y, item);
      return;
    }
    monSelect('');
  }
  start('pan', 0, 0, undefined, !mon.design && e.button === 0 ? (node && (node.dataset.id || node.dataset.label)) || '' : undefined);
}

function monPointerMove(e: PointerEvent): void {
  const drag = monDrag;
  if (!drag) return;
  const p = monPoint(e), dx = p.x - drag.startX, dy = p.y - drag.startY, item = drag.item;
  if (!drag.moved && Math.hypot(dx, dy) * monScale() < MON_DRAG_START) return;
  drag.moved = true;
  if (drag.kind === 'pan') {
    // startX / startY stay under the pointer: the view moves, not the point.
    const v = monView();
    v.x -= dx; v.y -= dy;
    monApplyView();
    return;
  }
  if (!item) return;
  if (drag.kind === 'move') {
    MON.setField(item, 'x', MON.snap(drag.fromX + dx, mon.grid));
    MON.setField(item, 'y', MON.snap(drag.fromY + dy, mon.grid));
  } else if (drag.kind === 'label') {
    MON.setField(item, 'labelX', Math.round(drag.fromX + dx));
    MON.setField(item, 'labelY', Math.round(drag.fromY + dy));
  } else {
    const local = MON.toLocal(item, p.x, p.y);
    MON.resizeItem(item, local.x, local.y, mon.grid);
  }
  if (!drag.frame) drag.frame = requestAnimationFrame(() => { drag.frame = 0; if (monDrag === drag) monRedraw(item, drag.kind === 'size'); });
}

/** Pixels per unit of the screen being drawn. */
function monScale(): number { return monEl<SVGSVGElement>('ms-svg')?.getScreenCTM()?.a || 1; }

/** While dragging only the dragged item and its label change, not the whole screen. */
function monRedraw(item: MonItem, resized: boolean): void {
  const node = mon.nodes.get(item.id), label = mon.labels.get(item.id);
  if (node && resized) {
    const holder = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    holder.innerHTML = monNodeHtml(item);
    const fresh = holder.firstElementChild as SVGGElement;
    node.replaceWith(fresh);
    mon.nodes.set(item.id, fresh);
  } else node?.setAttribute('transform', monPlace(item));
  label?.setAttribute('transform', monLabelPlace(item));
  monRenderSelection();
}

function monPointerUp(e: PointerEvent): void {
  const drag = monDrag;
  if (!drag) return;
  if (drag.frame) cancelAnimationFrame(drag.frame);
  monDrag = null;
  if (e.type === 'pointercancel') drag.over = undefined;
  if (!drag.moved && drag.over !== undefined) monSelect(drag.over);
  if (drag.kind !== 'pan' && drag.moved) monCommit(() => { /* already moved while dragging */ }, drag.before);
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

function monFieldRow(item: MonItem, field: GrafcetStudioMonitorScreen.Field): string {
  const value = MON.textOf(item, field.key);
  if (field.kind === 'flag') return monRow(field.key, field.label, `<input type="checkbox" class="pg-check" id="ms-f-${field.key}" data-field="${field.key}"${item.props[field.key] ? ' checked' : ''}>`);
  if (field.kind === 'choice') return monChoice(field.key, field.label, (field.choices || []).map(c => monOption(c[0], c[1], value)).join(''));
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
  const list = (match: boolean): string => mon.catalog.devices.filter(d => (d.symbol === item.type) === match)
    .map(d => monOption(d.label, d.comment ? d.label + ' ' + d.comment : d.label, value)).join('');
  const others = list(false);
  return monChoice('variable', 'Thiết bị', monOption('', '(chưa gán)', value) + (current && !device ? monOption(current, current + ' (không còn trong project)', value) : '')
    + list(true) + (others ? `<optgroup label="Loại khác">${others}</optgroup>` : ''));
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
  const spec = MON.specOf(item.type);
  const fields = (spec ? spec.fields : []).filter(f => !/^label[XY]$/.test(f.key));
  box.innerHTML = monGroup('ms-item', spec ? spec.name : 'Ký hiệu của bản mới hơn', (spec && spec.source ? monVariableRow(item, spec.source) : '')
    + fields.map(f => monFieldRow(item, f)).join('')
    + (spec ? '' : '<div class="pg-hint">Bản app này chưa vẽ được ký hiệu này. Dữ liệu của nó vẫn được giữ.</div>'))
    + monGroup('ms-place', 'Vị trí', monInput('x', 'X', String(Math.round(item.x))) + monInput('y', 'Y', String(Math.round(item.y))) + monInput('angle', 'Góc', String(item.angle)));
}

function monPropChanged(e: Event): void {
  const input = e.target as HTMLInputElement | HTMLSelectElement, key = input.dataset.field;
  if (!key || !mon.design) return;
  const value = input instanceof HTMLInputElement && input.type === 'checkbox' ? input.checked : input.value;
  const item = monSelected();
  if (!item && key !== 'screenName') return;
  monCommit(() => {
    // A value that is not one is not taken; drawing the panel again puts the old one back.
    if (item) MON.setField(item, key, value);
    else if (String(value).trim()) monScreen().name = MON.uniqueName(monScreens(), String(value).trim(), mon.screenId);
  }, undefined, false);
  // After the browser has moved the focus: Tab goes on to the next field instead of losing its place.
  setTimeout(monRenderProps, 0);
}

function monPropClicked(e: Event): void {
  if (!mon.design) { mlPaneClicked(e); return; }
  const action = (e.target as HTMLElement).closest<HTMLElement>('[data-do]')?.dataset.do;
  if (!action) return;
  if (action === 'drop' && monScreens().length > 1) {
    monCommit(() => { project.monitorScreens = monScreens().filter(s => s.id !== mon.screenId); });
    toast('Đã xoá màn hình', { action: { label: 'Hoàn tác', run: () => { if (monitorTabOpen()) monitorHistoryStep('undo'); } } });
  }
  if (action === 'missing') {
    let added = 0;
    monCommit(() => { added = MON.addMissing(monScreen(), mon.catalog); });
    monZoom(0);
    const left = MON.missingDevices(monScreen(), mon.catalog).length;
    toast('Đã thêm ' + added + ' thiết bị' + (left ? ', còn ' + left + ' không đủ chỗ (tối đa ' + MON.MAX_ITEMS + ' vật)' : ''));
  }
}
