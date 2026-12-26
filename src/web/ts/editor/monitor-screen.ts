"use strict";

// Monitoring screens (docs/DESIGN_MONITOR_SCREEN.md): the model the user draws in the "Giám sát" tab, what each kind of
// item can be set to, adding / copying / resizing, undo, import. Pure logic, no DOM; monitor-symbols.ts draws the
// symbols, monitor-screen-ui.ts shows a screen, monitor-designer-ui.ts edits it.
namespace GrafcetStudioMonitorScreen {
  export type Screen = GrafcetStudioProject.MonitorScreen;
  export type Item = GrafcetStudioProject.MonitorItem;
  export type Value = string | number | boolean | null;

  /** Items of one screen, pipes included: more makes the view lag (section 6 of the design). */
  export const MAX_ITEMS = 300;
  /** The drawing area of every screen, in drawing units: always shown whole, nothing lies outside it. */
  export const FRAME: Box = { x: 0, y: 0, w: 1280, h: 720 };
  export const GRID = 5;
  const HISTORY_LIMIT = 100;
  export const LABEL_W = 142;
  export const LABEL_H = 64;

  // ---- Kinds of items --------------------------------------------------------------------------------------

  export interface Field {
    key: string;
    label: string;
    kind: 'text' | 'number' | 'choice' | 'flag' | 'flow';
    def: Value;
    min?: number;
    max?: number;
    /** An empty number means "not set" instead of the default. */
    optional?: boolean;
    choices?: [string, string][];
  }

  export interface Spec {
    name: string;
    /** What `variable` names: a device (struct variable), a Bool or a number; absent = the item has no variable. */
    source?: 'device' | 'bool' | 'number';
    /** Name of the variable's row in the Properties panel, when it is not simply the variable shown. */
    sourceLabel?: string;
    fields: Field[];
  }

  const num = (key: string, label: string, def: number, min: number, max: number): Field => ({ key, label, kind: 'number', def, min, max });
  const text = (key: string, label: string, def: string): Field => ({ key, label, kind: 'text', def });
  const labelFields = (x: number, y: number): Field[] => [
    { key: 'showLabel', label: 'Hiện nhãn', kind: 'flag', def: true },
    num('labelX', 'Nhãn X', x, -2000, 2000), num('labelY', 'Nhãn Y', y, -2000, 2000)];

  export const SPECS: Record<string, Spec> = {
    cylinder: { name: 'Xi lanh', source: 'device', fields: [num('stroke', 'Hành trình', 40, 10, 300), ...labelFields(-71, 26)] },
    servo: { name: 'Trục servo', source: 'device', fields: [num('width', 'Dài', 150, 70, 1200), ...labelFields(-71, 26)] },
    lamp: { name: 'Đèn', source: 'bool', fields: [text('label', 'Tên hiển thị', 'Đèn'),
      { key: 'onWhen', label: 'Sáng khi', kind: 'choice', def: '1', choices: [['1', 'Bit = 1'], ['0', 'Bit = 0']] },
      { key: 'meaning', label: 'Ý nghĩa', kind: 'choice', def: 'on', choices: [['on', 'Bình thường (trắng)'], ['warn', 'Cảnh báo (vàng)'], ['err', 'Lỗi (đỏ)']] }] },
    number: { name: 'Ô số', source: 'number', fields: [text('label', 'Tên hiển thị', 'Giá trị'), text('unit', 'Đơn vị', ''),
      { key: 'low', label: 'Ngưỡng thấp', kind: 'number', def: null, optional: true }, { key: 'high', label: 'Ngưỡng cao', kind: 'number', def: null, optional: true },
      num('width', 'Dài', 120, 40, 600)] },
    step: { name: 'Step của flow', fields: [{ key: 'flowId', label: 'Flow', kind: 'flow', def: '' }] },
    text: { name: 'Chữ', source: 'bool', sourceLabel: 'Chỉ hiện khi', fields: [text('text', 'Nội dung', 'Ghi chú'), num('size', 'Cỡ chữ', 15, 8, 200)] },
    rect: { name: 'Khối', source: 'bool', sourceLabel: 'Chỉ hiện khi', fields: [num('width', 'Dài', 100, 5, FRAME.w), num('height', 'Cao', 40, 5, FRAME.h),
      { key: 'shade', label: 'Độ sáng', kind: 'choice', def: '1', choices: [['0', 'Khung nền'], ['1', 'Thân máy'], ['2', 'Phôi (sáng)']] }] }
  };
  /** Order in the library. */
  export const TYPES = Object.keys(SPECS);

  const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);
  /** Undefined for a kind this version does not know: such an item is kept and drawn as an empty frame. */
  export function specOf(type: string): Spec | undefined { return own(SPECS, type) ? SPECS[type] : undefined; }

  /** The value a field takes for what was typed or loaded; undefined when it is not one. */
  export function fieldValue(field: Field, raw: unknown): Value | undefined {
    if (field.kind === 'flag') return typeof raw === 'boolean' ? raw : undefined;
    if (field.kind === 'number') {
      const typed = typeof raw === 'number' ? raw : typeof raw === 'string' ? raw.trim().replace(',', '.') : null;
      if (typed === null || typed === '') return field.optional ? null : undefined;
      const value = Number(typed);
      return Number.isFinite(value) ? Math.max(field.min ?? -Infinity, Math.min(field.max ?? Infinity, value)) : undefined;
    }
    if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
    const value = String(raw);
    return field.kind === 'choice' && !(field.choices || []).some(c => c[0] === value) ? undefined : value;
  }

  export function numberOf(item: Item, key: string): number { return Number(item.props[key]) || 0; }
  export function textOf(item: Item, key: string): string { const value = item.props[key]; return value === null || value === undefined ? '' : String(value); }
  /** The item has a label of its own beside the symbol, shown now. */
  export function hasLabel(item: Item): boolean { const spec = specOf(item.type); return !!spec && spec.source === 'device' && item.props.showLabel !== false; }

  // ---- Loading ---------------------------------------------------------------------------------------------

  let idCount = 0;
  export function newId(prefix: string): string {
    return prefix + '-' + Date.now().toString(36) + (++idCount).toString(36) + Math.random().toString(36).slice(2, 6);
  }

  const coord = (raw: unknown): number => {
    const value = Number(raw);
    return Number.isFinite(value) ? value : 0;
  };
  const turn = (raw: unknown): number => { const value = Number(raw); return Number.isFinite(value) ? ((value % 360) + 360) % 360 : 0; };
  const isRecord = (raw: unknown): raw is Record<string, unknown> => !!raw && typeof raw === 'object' && !Array.isArray(raw);

  /** Screens as saved or imported, made safe to draw. Unknown kinds, settings and keys of a later version stay. */
  export function normalizeScreens(raw: unknown): Screen[] {
    const screenIds = new Set<string>();
    return (Array.isArray(raw) ? raw : []).filter(isRecord).map((screen, index) => {
      const itemIds = new Set<string>();
      return {
        ...screen,
        id: uniqueId(screen.id, 'ms', screenIds),
        name: String(screen.name ?? '').trim() || 'Màn hình ' + (index + 1),
        items: moveInside((Array.isArray(screen.items) ? screen.items : []).filter(isRecord).filter(item => typeof item.type === 'string' && item.type !== '')
          .map(item => normalizeItem(item, uniqueId(item.id, 'mi', itemIds))))
      };
    });
  }

  function uniqueId(raw: unknown, prefix: string, taken: Set<string>): string {
    const id = typeof raw === 'string' && raw && !taken.has(raw) ? raw : newId(prefix);
    taken.add(id);
    return id;
  }

  function normalizeItem(raw: Record<string, unknown>, id: string): Item {
    const type = String(raw.type), spec = specOf(type);
    const props: Record<string, unknown> = isRecord(raw.props) ? { ...raw.props } : {};
    (spec ? spec.fields : []).forEach(field => {
      const value = own(props, field.key) ? fieldValue(field, props[field.key]) : undefined;
      props[field.key] = value === undefined ? field.def : value;
    });
    const item: Item = { ...raw, id, type, x: coord(raw.x), y: coord(raw.y), angle: turn(raw.angle), props };
    if (typeof raw.variable !== 'string' || !raw.variable.trim()) delete item.variable;
    else item.variable = raw.variable.trim();
    return item;
  }

  /**
   * Screens of an imported project added to the ones already here (Merge). Diagrams get new ids on a merge, so
   * step items follow them: `flowIds` maps the id in the file to the id here.
   */
  export function mergeScreens(current: Screen[], imported: unknown, flowIds: Record<string, string>): Screen[] {
    const all = current.slice();
    normalizeScreens(imported).forEach(screen => {
      all.push({
        ...screen, id: newId('ms'), name: uniqueName(all, screen.name),
        items: screen.items.map(item => (item.type === 'step'
          ? { ...item, props: { ...item.props, flowId: own(flowIds, textOf(item, 'flowId')) ? flowIds[textOf(item, 'flowId')] : '' } }
          : item))
      });
    });
    return all;
  }

  // ---- Screens and items -----------------------------------------------------------------------------------

  /** `base`, or "base (2)", "base (3)"... when a screen already has that name. */
  export function uniqueName(screens: Screen[], base: string, exceptId?: string): string {
    const taken = new Set(screens.filter(s => s.id !== exceptId).map(s => s.name.toLowerCase()));
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = base + ' (' + n + ')';
    return name;
  }

  export function newScreen(screens: Screen[]): Screen {
    const taken = new Set(screens.map(s => s.name.toLowerCase()));
    let n = screens.length + 1;
    while (taken.has('màn hình ' + n)) n++;
    return { id: newId('ms'), name: 'Màn hình ' + n, items: [] };
  }

  export function room(screen: Screen): number { return Math.max(0, MAX_ITEMS - screen.items.length); }

  export function snap(value: number, on: boolean): number { return on ? Math.round(value / GRID) * GRID : Math.round(value); }

  /** Null when the screen is full. A spot already taken moves on a little, so items added by click do not hide each other. */
  export function addItem(screen: Screen, type: string, x: number, y: number, variable?: string): Item | null {
    const spec = specOf(type);
    if (!spec || !room(screen)) return null;
    while (screen.items.some(i => i.x === x && i.y === y)) { x += 20; y += 20; }
    const item: Item = { id: newId('mi'), type, x, y, angle: 0, props: {} };
    spec.fields.forEach(field => { item.props[field.key] = field.def; });
    if (variable) item.variable = variable;
    keepInside(item);
    screen.items.push(item);
    return item;
  }

  export function duplicateItem(screen: Screen, id: string): Item | null {
    const source = screen.items.find(i => i.id === id);
    if (!source || !room(screen)) return null;
    const copy: Item = { ...JSON.parse(JSON.stringify(source)), id: newId('mi'), x: source.x + 20, y: source.y + 20 };
    keepInside(copy);
    screen.items.push(copy);
    return copy;
  }

  export function removeItem(screen: Screen, id: string): void { screen.items = screen.items.filter(i => i.id !== id); }

  /** Drawing order is the order in the list. */
  export function orderItem(screen: Screen, id: string, front: boolean): void {
    const at = screen.items.findIndex(i => i.id === id);
    if (at < 0) return;
    const [item] = screen.items.splice(at, 1);
    if (front) screen.items.push(item); else screen.items.unshift(item);
  }

  export function rotateItem(item: Item, degrees: number): void { item.angle = turn(item.angle + degrees); keepInside(item); }

  /** False when the text is not a value of the field (nothing changes). */
  export function setField(item: Item, key: string, raw: unknown): boolean {
    if (key === 'variable') {
      const name = String(raw ?? '').trim();
      if (name) item.variable = name; else delete item.variable;
      return true;
    }
    if (key === 'x' || key === 'y' || key === 'angle') {
      const value = fieldValue({ key, label: '', kind: 'number', def: 0 }, raw);
      if (typeof value !== 'number') return false;
      item[key] = key === 'angle' ? turn(value) : coord(value);
      keepInside(item);
      return true;
    }
    const field = (specOf(item.type)?.fields || []).find(f => f.key === key);
    const value = field ? fieldValue(field, raw) : undefined;
    if (value === undefined) return false;
    item.props[key] = value;
    if (key === 'labelX' || key === 'labelY') keepLabelInside(item); else keepInside(item);
    return true;
  }

  // ---- Size and place --------------------------------------------------------------------------------------

  export interface Box { x: number; y: number; w: number; h: number; }

  /** Half the length of a cylinder body. */
  export function cylinderHalf(item: Item): number { return (numberOf(item, 'stroke') + 20) / 2; }

  /** How far the moving part of a symbol goes. */
  export function travelOf(item: Item): number { return item.type === 'cylinder' ? numberOf(item, 'stroke') : item.type === 'servo' ? Math.max(0, numberOf(item, 'width') - 32) : 0; }

  /** Length of the small scale under a number. */
  export function scaleWidth(item: Item): number { return Math.min(80, numberOf(item, 'width') - 10); }

  /** The symbol without its label, in the item's own axes. */
  export function boxOf(item: Item): Box {
    const w = numberOf(item, 'width'), h = numberOf(item, 'height');
    switch (item.type) {
      case 'cylinder': return { x: -cylinderHalf(item) - 5, y: -17, w: numberOf(item, 'stroke') + 48, h: 45 };
      case 'servo': return { x: -w / 2 - 24, y: -19, w: w + 30, h: 38 };
      case 'lamp': return { x: -50, y: -20, w: 100, h: 58 };
      case 'number': return { x: -w / 2, y: -24, w, h: 48 };
      case 'step': return { x: -4, y: -16, w: 350, h: 42 };
      case 'text': {
        const size = numberOf(item, 'size');
        return { x: -4, y: -size, w: Math.max(20, textOf(item, 'text').length * size * 0.6) + 8, h: size * 1.5 };
      }
      case 'rect': return { x: -w / 2, y: -h / 2, w, h };
      default: return { x: -30, y: -20, w: 60, h: 40 };
    }
  }

  /** The item with its rotation, its label and the way its rod can go, as drawn on the screen. */
  export function extentOf(item: Item): Box {
    const b = boxOf(item);
    if (item.type === 'cylinder') b.w += travelOf(item);
    const a = item.angle * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a), xs: number[] = [], ys: number[] = [];
    const take = (x: number, y: number): void => { xs.push(x); ys.push(y); };
    [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].forEach(([x, y]) => take(item.x + x * cos - y * sin, item.y + x * sin + y * cos));
    if (hasLabel(item)) {
      const x = item.x + numberOf(item, 'labelX'), y = item.y + numberOf(item, 'labelY');
      take(x, y); take(x + LABEL_W, y + LABEL_H);
    }
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }

  const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

  /** Moves an item back into the frame, with its label and the way of its rod. */
  function keepInside(item: Item): void {
    let box = extentOf(item);
    // Only a label set far away can make it larger than the frame: then the symbol counts, and the label follows.
    if (box.w > FRAME.w || box.h > FRAME.h) box = extentOf({ ...item, props: { ...item.props, showLabel: false } });
    shift(item, box);
    keepLabelInside(item);
  }

  /** Moves an item as far as `box` must move to lie in the frame; what is larger than the frame starts at its left / top. */
  function shift(item: Item, box: Box): void {
    const dx = clamp(box.x, 0, Math.max(0, FRAME.w - box.w)) - box.x, dy = clamp(box.y, 0, Math.max(0, FRAME.h - box.h)) - box.y;
    // Less than that is rounding of a turned item.
    if (Math.abs(dx) > 0.01) item.x = Math.round((item.x + dx) * 100) / 100;
    if (Math.abs(dy) > 0.01) item.y = Math.round((item.y + dy) * 100) / 100;
  }

  /** A drawing made before there was a frame: moved as a whole so it keeps its layout; what is still outside goes to the edge. */
  function moveInside(items: Item[]): Item[] {
    if (!items.length) return items;
    const all = items.map(extentOf), x = Math.min(...all.map(b => b.x)), y = Math.min(...all.map(b => b.y));
    const box = { x, y, w: Math.max(...all.map(b => b.x + b.w)) - x, h: Math.max(...all.map(b => b.y + b.h)) - y };
    items.forEach(item => { shift(item, box); keepInside(item); });
    return items;
  }

  function keepLabelInside(item: Item): void {
    if (!hasLabel(item)) return;
    item.props.labelX = clamp(item.x + numberOf(item, 'labelX'), 0, FRAME.w - LABEL_W) - item.x;
    item.props.labelY = clamp(item.y + numberOf(item, 'labelY'), 0, FRAME.h - LABEL_H) - item.y;
  }

  /** Places taken by items. Blocks do not count: they are backgrounds, things stand on them. */
  function takenBy(items: Item[]): Box[] { return items.filter(i => i.type !== 'rect').map(extentOf); }
  function isFree(box: Box, taken: Box[]): boolean {
    return box.x >= 0 && box.y >= 0 && box.x + box.w <= FRAME.w && box.y + box.h <= FRAME.h
      && !taken.some(b => box.x < b.x + b.w && b.x < box.x + box.w && box.y < b.y + b.h && b.y < box.y + box.h);
  }

  /** Moves an item just added by a click to the free spot nearest to where it is. No free spot = it stays. */
  export function settle(screen: Screen, item: Item): void {
    if (item.type === 'rect') return;
    const own = extentOf(item), taken = takenBy(screen.items.filter(i => i !== item)), pace = GRID * 4;
    let best: { dx: number; dy: number } | null = null, bestD = Infinity;
    for (let dy = -Math.floor(own.y / pace) * pace; own.y + dy + own.h <= FRAME.h; dy += pace) {
      for (let dx = -Math.floor(own.x / pace) * pace; own.x + dx + own.w <= FRAME.w; dx += pace) {
        const d = dx * dx + dy * dy;
        if (d < bestD && isFree({ ...own, x: own.x + dx, y: own.y + dy }, taken)) { best = { dx, dy }; bestD = d; }
      }
    }
    if (best) { item.x += best.dx; item.y += best.dy; }
  }

  /** Where the resize handle sits, in the item's own axes; null = this kind has no size to drag. */
  export function handleOf(item: Item): { x: number; y: number } | null {
    if (item.type === 'cylinder') return { x: cylinderHalf(item) + 18, y: 0 };
    if (item.type === 'servo' || item.type === 'number') return { x: numberOf(item, 'width') / 2, y: 0 };
    return item.type === 'rect' ? { x: numberOf(item, 'width') / 2, y: numberOf(item, 'height') / 2 } : null;
  }

  /** The handle dragged to x, y (the item's own axes); the middle of the item stays where it is. */
  export function resizeItem(item: Item, x: number, y: number, grid: boolean): void {
    if (item.type === 'cylinder') { setField(item, 'stroke', snap((Math.abs(x) - 18) * 2 - 20, grid)); return; }
    if (!handleOf(item)) return;
    setField(item, 'width', snap(Math.abs(x) * 2, grid));
    if (item.type === 'rect') setField(item, 'height', snap(Math.abs(y) * 2, grid));
  }

  /** A point of the screen in the item's own axes. */
  export function toLocal(item: Item, x: number, y: number): { x: number; y: number } {
    const a = -item.angle * Math.PI / 180, dx = x - item.x, dy = y - item.y;
    return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
  }

  // ---- Variables of the project ----------------------------------------------------------------------------

  /** A struct variable of the project, with the symbol its struct suggests ('' = the user decides). */
  export interface Device { label: string; format: string; comment: string; symbol: string; signals: { name: string; comment: string }[]; }
  export interface Tag { name: string; bool: boolean; comment: string; }
  export interface Catalog { devices: Device[]; tags: Tag[]; }
  export interface CatalogEntry { label: string; format: string; comment?: string; signals: { name: string; dataType?: string; comment?: string; appOnly?: boolean }[]; }

  /** Symbol for a struct: by its signals (LSH + LSL, INP or PointNo), else by its name. */
  export function symbolFor(format: string, signals: string[]): string {
    const last = new Set(signals.map(s => s.slice(s.lastIndexOf('.') + 1).toUpperCase()));
    if (last.has('LSH') && last.has('LSL')) return 'cylinder';
    if (last.has('INP') || last.has('POINTNO')) return 'servo';
    if (/servo|robo/i.test(format)) return 'servo';
    return /cyl/i.test(format) ? 'cylinder' : '';
  }

  const isBool = (type: string | undefined): boolean => /^bool$/i.test(String(type || 'Bool').trim());
  const isNumber = (type: string | undefined): boolean => /^(u?(s|d|l)?int|word|dword|real|lreal|float|byte)\b/i.test(String(type || '').trim());

  /** What the items can be bound to: struct variables as devices, and every Bool / number as "Name" or "Name.Signal". */
  export function catalog(entries: CatalogEntry[]): Catalog {
    const out: Catalog = { devices: [], tags: [] };
    const seen = new Set<string>();
    const tag = (name: string, type: string | undefined, comment: string): void => {
      if ((isBool(type) || isNumber(type)) && !seen.has(name.toLowerCase())) { seen.add(name.toLowerCase()); out.tags.push({ name, bool: isBool(type), comment }); }
    };
    entries.forEach(entry => {
      const label = String(entry.label || '').trim();
      if (!label) return;
      const signals = entry.signals.filter(s => !s.appOnly && s.name);
      if (!signals.length) { tag(label, entry.format, entry.comment || ''); return; }
      out.devices.push({ label, format: entry.format, comment: entry.comment || '', symbol: symbolFor(entry.format, signals.map(s => s.name)),
        signals: signals.map(s => ({ name: s.name, comment: s.comment || '' })) });
      signals.forEach(s => tag(label + '.' + s.name, s.dataType, [entry.comment, s.comment].filter(Boolean).join(' · ')));
    });
    return out;
  }

  /** An action of a step on a device: what the flows do with it. */
  export interface Use { flowId: string; stepId: string; stepNumber: number; stepLabel: string; signal: string; value: string; }

  /** Actions of all flows by device, the name in lower case. */
  export function usesByDevice(flows: { id: string; steps: GrafcetStudioProject.Step[] }[]): Map<string, Use[]> {
    const out = new Map<string, Use[]>();
    flows.forEach(flow => flow.steps.forEach(step => (step.actions || []).forEach(action => {
      const name = String(action.variable || ''), dot = name.indexOf('.');
      if (dot <= 0) return;
      const key = name.slice(0, dot).toLowerCase();
      if (!out.has(key)) out.set(key, []);
      out.get(key)!.push({ flowId: flow.id, stepId: step.id, stepNumber: Number(step.number), stepLabel: step.label || '', signal: name.slice(dot + 1), value: String(action.value ?? '') });
    })));
    return out;
  }

  const sameName = (a: string | undefined, b: string): boolean => String(a || '').toLowerCase() === b.toLowerCase();

  /** The variable the item names; undefined when it names none or the project no longer has it. */
  export function deviceOf(item: Item, known: Catalog): Device | undefined { return item.variable ? known.devices.find(d => sameName(item.variable, d.label)) : undefined; }

  /** Devices with a known symbol that are not on the screen yet. */
  export function missingDevices(screen: Screen, known: Catalog): Device[] {
    return known.devices.filter(d => d.symbol && !screen.items.some(i => specOf(i.type)?.source === 'device' && sameName(i.variable, d.label)));
  }

  /** Puts the missing devices in the free places of the frame, row by row; stops when it is full. Returns how many were added. */
  export function addMissing(screen: Screen, known: Catalog): number {
    const columns = 6, stepX = 200, stepY = 120, places = columns * 6, list = missingDevices(screen, known), taken = takenBy(screen.items);
    let added = 0;
    for (let at = 0; at < places && added < list.length; at++) {
      const item = addItem(screen, list[added].symbol, 130 + (at % columns) * stepX, 30 + Math.floor(at / columns) * stepY, list[added].label);
      if (!item) break;
      const box = extentOf(item);
      if (isFree(box, taken)) { taken.push(box); added++; } else screen.items.pop();
    }
    return added;
  }

  // ---- Undo ------------------------------------------------------------------------------------------------

  /** `screens` is the text of all screens before (undo) or after (redo) a change made on screen `at`. */
  export interface HistoryEntry { screens: string; at: string; }
  export interface History { undo: HistoryEntry[]; redo: HistoryEntry[]; }

  export function newHistory(): History { return { undo: [], redo: [] }; }

  export function record(history: History, before: string, at: string): void {
    history.undo.push({ screens: before, at });
    if (history.undo.length > HISTORY_LIMIT) history.undo.shift();
    history.redo = [];
  }

  /** The entry to show now, or null when there is nothing to undo / redo. */
  export function step(history: History, direction: 'undo' | 'redo', now: string): HistoryEntry | null {
    const entry = history[direction].pop();
    if (!entry) return null;
    history[direction === 'undo' ? 'redo' : 'undo'].push({ screens: now, at: entry.at });
    return entry;
  }
}
