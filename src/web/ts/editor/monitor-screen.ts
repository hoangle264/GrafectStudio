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
    /** signal: a signal of the item's device, '' = found by its name (monitor-live.ts). */
    kind: 'text' | 'number' | 'choice' | 'flag' | 'flow' | 'signal' | 'picture';
    def: Value;
    min?: number;
    max?: number;
    /** An empty number means "not set" instead of the default. */
    optional?: boolean;
    whole?: boolean;
    /** Kept with the item, not shown among its settings. */
    hidden?: boolean;
    choices?: [string, string][];
  }

  export interface Spec {
    name: string;
    /** What `variable` names: a device (struct variable), a Bool or a number; absent = the item has no variable. */
    source?: 'device' | 'bool' | 'number';
    /** Name of the variable's row in the Properties panel, when it is not simply the variable shown. */
    sourceLabel?: string;
    /** Shows the same devices as this kind: only the picture differs. */
    like?: string;
    /** Other items can be fixed to it and go along with it. */
    carries?: boolean;
    fields: Field[];
  }

  const num = (key: string, label: string, def: number, min: number, max: number): Field => ({ key, label, kind: 'number', def, min, max });
  const text = (key: string, label: string, def: string): Field => ({ key, label, kind: 'text', def });
  const signal = (key: string, label: string): Field => ({ key, label, kind: 'signal', def: '' });
  const labelFields = (x: number, y: number): Field[] => [
    { key: 'showLabel', label: 'Hiện nhãn', kind: 'flag', def: true },
    num('labelX', 'Nhãn X', x, -2000, 2000), num('labelY', 'Nhãn Y', y, -2000, 2000)];

  export const SPECS: Record<string, Spec> = {
    cylinder: { name: 'Xi lanh', source: 'device', carries: true, fields: [num('stroke', 'Hành trình', 40, 10, 300), ...labelFields(-71, 26)] },
    rotary: { name: 'Xi lanh xoay', source: 'device', like: 'cylinder', carries: true, fields: [num('sweep', 'Góc xoay', 90, -360, 360), ...labelFields(34, -32)] },
    gripper: { name: 'Tay kẹp', source: 'device', like: 'cylinder', carries: true, fields: [
      { key: 'closed', label: 'Kẹp khi', kind: 'choice', def: 'work', choices: [['work', 'Ở Work (LSH)'], ['home', 'Ở Home (LSL)']] }, ...labelFields(46, -32)] },
    servo: { name: 'Trục servo', source: 'device', carries: true, fields: [num('width', 'Dài', 150, 70, 1200), ...labelFields(-71, 26)] },
    table: { name: 'Bàn xoay servo', source: 'device', like: 'servo', carries: true, fields: [num('width', 'Đường kính', 140, 60, 600),
      { ...num('stations', 'Số trạm', 4, 2, 24), whole: true },
      { key: 'way', label: 'Chiều quay', kind: 'choice', def: 'cw', choices: [['cw', 'Thuận kim đồng hồ'], ['ccw', 'Ngược kim đồng hồ']] }, ...labelFields(-71, 84)] },
    robot: { name: 'Robot', source: 'device', carries: true, fields: [signal('sigProgram', 'Số CT / điểm'), signal('sigBusy', 'Đang chạy'),
      signal('sigDone', 'Xong'), signal('sigHome', 'Ở Home'), signal('sigError', 'Lỗi'), signal('sigErrorId', 'Mã lỗi'), ...labelFields(-71, 26)] },
    lamp: { name: 'Đèn', source: 'bool', fields: [text('label', 'Tên hiển thị', 'Đèn'),
      { key: 'onWhen', label: 'Sáng khi', kind: 'choice', def: '1', choices: [['1', 'Bit = 1'], ['0', 'Bit = 0']] },
      { key: 'meaning', label: 'Ý nghĩa', kind: 'choice', def: 'on', choices: [['on', 'Bình thường (trắng)'], ['warn', 'Cảnh báo (vàng)'], ['err', 'Lỗi (đỏ)']] }] },
    number: { name: 'Ô số', source: 'number', fields: [text('label', 'Tên hiển thị', 'Giá trị'), text('unit', 'Đơn vị', ''),
      { key: 'low', label: 'Ngưỡng thấp', kind: 'number', def: null, optional: true }, { key: 'high', label: 'Ngưỡng cao', kind: 'number', def: null, optional: true },
      num('width', 'Dài', 120, 40, 600)] },
    step: { name: 'Step của flow', fields: [{ key: 'flowId', label: 'Flow', kind: 'flow', def: '' }] },
    text: { name: 'Chữ', source: 'bool', sourceLabel: 'Chỉ hiện khi', fields: [text('text', 'Nội dung', 'Ghi chú'), num('size', 'Cỡ chữ', 15, 8, 200)] },
    rect: { name: 'Khối', source: 'bool', sourceLabel: 'Chỉ hiện khi', carries: true, fields: [num('width', 'Dài', 100, 5, FRAME.w), num('height', 'Cao', 40, 5, FRAME.h),
      { key: 'shade', label: 'Độ sáng', kind: 'choice', def: '1', choices: [['0', 'Khung nền'], ['1', 'Thân máy'], ['2', 'Phôi (sáng)']] }] },
    // `image`: id of the picture (monitor-picture.ts), never the picture itself. The height follows from width and ratio.
    picture: { name: 'Ảnh máy', source: 'bool', sourceLabel: 'Chỉ hiện khi', carries: true, fields: [{ key: 'image', label: 'Ảnh', kind: 'picture', def: '' },
      num('width', 'Dài', 240, 1, FRAME.w), { ...num('ratio', 'Cao / dài', 0.625, 0.001, 1000), hidden: true },
      { key: 'look', label: 'Màu ảnh', kind: 'choice', def: 'gray', choices: [['orig', 'Giữ màu gốc'], ['gray', 'Xám'], ['lines', 'Nét sáng (bản vẽ nét đen)']] },
      num('opacity', 'Độ rõ (%)', 60, 10, 100)] }
  };
  /** Order in the library. */
  export const TYPES = Object.keys(SPECS);

  const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);
  /** Undefined for a kind this version does not know: such an item is kept and drawn as an empty frame. */
  export function specOf(type: string): Spec | undefined { return own(SPECS, type) ? SPECS[type] : undefined; }

  /** The kind whose devices this one shows: a rotary cylinder or a gripper is a cylinder device. */
  export function kindOf(type: string): string { return specOf(type)?.like || type; }
  /** An unknown kind of a later version may carry too: what it carries stays attached. */
  function canCarry(type: string): boolean { const spec = specOf(type); return !spec || !!spec.carries; }

  /** The value a field takes for what was typed or loaded; undefined when it is not one. */
  export function fieldValue(field: Field, raw: unknown): Value | undefined {
    if (field.kind === 'flag') return typeof raw === 'boolean' ? raw : undefined;
    if (field.kind === 'number') {
      const typed = typeof raw === 'number' ? raw : typeof raw === 'string' ? raw.trim().replace(',', '.') : null;
      if (typed === null || typed === '') return field.optional ? null : undefined;
      const value = Number(typed);
      return Number.isFinite(value) ? Math.max(field.min ?? -Infinity, Math.min(field.max ?? Infinity, field.whole ? Math.round(value) : value)) : undefined;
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
        items: moveInside(checkParents((Array.isArray(screen.items) ? screen.items : []).filter(isRecord).filter(item => typeof item.type === 'string' && item.type !== '')
          .map(item => normalizeItem(item, uniqueId(item.id, 'mi', itemIds)))))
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
    if (type === 'picture') fitPicture(item);
    if (typeof raw.variable !== 'string' || !raw.variable.trim()) delete item.variable;
    else item.variable = raw.variable.trim();
    return item;
  }

  /** Detaches items from a carrier that is not there, cannot carry, or is carried by the item itself. */
  function checkParents(items: Item[]): Item[] {
    const byId = new Map(items.map(i => [i.id, i] as [string, Item]));
    items.forEach(item => {
      const parent = byId.get(item.parentId || '');
      const seen = new Set<Item>();
      let above = parent;
      while (above && above !== item && !seen.has(above)) { seen.add(above); above = byId.get(above.parentId || ''); }
      if (!parent || !canCarry(parent.type) || above === item) delete item.parentId;
    });
    return items;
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
    keepInside([item]);
    screen.items.push(item);
    return item;
  }

  /** Copies an item with everything it carries; the copy is carried by the same item. Null when there is no room for all of it. */
  export function duplicateItem(screen: Screen, id: string): Item | null {
    const source = screen.items.find(i => i.id === id), group = source ? clusterOf(screen.items, source) : [];
    if (!source || room(screen) < group.length) return null;
    const ids = new Map(group.map(i => [i.id, newId('mi')] as [string, string]));
    const copies = group.map(i => {
      const copy: Item = { ...JSON.parse(JSON.stringify(i)), id: ids.get(i.id)!, x: i.x + 20, y: i.y + 20 };
      if (i !== source) copy.parentId = ids.get(i.parentId || '')!;
      return copy;
    });
    keepInside(copies);
    screen.items.push(...copies);
    return copies[0];
  }

  /** What the item carried goes to the item that carried it, and stays where it is. */
  export function removeItem(screen: Screen, id: string): void {
    const above = screen.items.find(i => i.id === id)?.parentId;
    screen.items = screen.items.filter(i => i.id !== id);
    screen.items.forEach(i => { if (i.parentId === id) { if (above) i.parentId = above; else delete i.parentId; } });
  }

  // ---- Clusters --------------------------------------------------------------------------------------------
  // An item names the one that carries it. Places are kept as they are on the screen, not relative to the carrier,
  // so attaching, detaching and deleting never move anything; moving a carrier moves its whole cluster.

  /** The item, then everything it carries, at any depth. */
  export function clusterOf(items: Item[], item: Item): Item[] {
    const out = [item], below = new Map<string, Item[]>();
    items.forEach(i => { if (i.parentId) below.set(i.parentId, (below.get(i.parentId) || []).concat(i)); });
    for (let at = 0; at < out.length; at++) (below.get(out[at].id) || []).forEach(i => { if (out.indexOf(i) < 0) out.push(i); });
    return out;
  }

  /** Items this one can be fixed to: not itself, nor anything it carries. */
  export function carriersFor(screen: Screen, item: Item): Item[] {
    const own = new Set(clusterOf(screen.items, item));
    return screen.items.filter(i => canCarry(i.type) && !own.has(i));
  }

  /** `parentId` '' = on its own. False when that item cannot carry it. */
  export function attachItem(screen: Screen, id: string, parentId: string): boolean {
    const item = screen.items.find(i => i.id === id);
    if (!item || (parentId && !carriersFor(screen, item).some(i => i.id === parentId))) return false;
    if (parentId) item.parentId = parentId; else delete item.parentId;
    return true;
  }

  // ---- Changing an item ------------------------------------------------------------------------------------

  /** Drawing order is the order in the list. */
  export function orderItem(screen: Screen, id: string, front: boolean): void {
    const at = screen.items.findIndex(i => i.id === id);
    if (at < 0) return;
    const [item] = screen.items.splice(at, 1);
    if (front) screen.items.push(item); else screen.items.unshift(item);
  }

  const hundredth = (value: number): number => Math.round(value * 100) / 100;

  function moveBy(group: Item[], dx: number, dy: number): void { group.forEach(i => { i.x = hundredth(i.x + dx); i.y = hundredth(i.y + dy); }); }

  /** Turns an item about its own middle, and what it carries along with it. */
  export function rotateItem(item: Item, degrees: number, group: Item[] = [item]): void {
    const a = degrees * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a), { x, y } = item;
    group.forEach(i => {
      const dx = i.x - x, dy = i.y - y;
      if (i !== item) { i.x = hundredth(x + dx * cos - dy * sin); i.y = hundredth(y + dx * sin + dy * cos); }
      i.angle = turn(i.angle + degrees);
    });
    keepInside(group);
  }

  /**
   * False when the text is not a value of the field (nothing changes). `group`: the item and what it carries
   * (clusterOf), which goes along.
   */
  export function setField(item: Item, key: string, raw: unknown, group: Item[] = [item]): boolean {
    if (key === 'variable') {
      const name = String(raw ?? '').trim();
      if (name) item.variable = name; else delete item.variable;
      return true;
    }
    if (key === 'x' || key === 'y' || key === 'angle') {
      const value = fieldValue({ key, label: '', kind: 'number', def: 0 }, raw);
      if (typeof value !== 'number') return false;
      if (key === 'angle') { rotateItem(item, value - item.angle, group); return true; }
      moveBy(group.slice(1), key === 'x' ? value - item.x : 0, key === 'y' ? value - item.y : 0);
      item[key] = value;
      keepInside(group);
      return true;
    }
    // A picture keeps its proportion: the height sets the width.
    if (item.type === 'picture' && key === 'height') {
      const height = fieldValue({ key, label: '', kind: 'number', def: 0 }, raw);
      return typeof height === 'number' && setField(item, 'width', height / numberOf(item, 'ratio'), group);
    }
    const field = (specOf(item.type)?.fields || []).find(f => f.key === key);
    const value = field ? fieldValue(field, raw) : undefined;
    if (value === undefined) return false;
    const from = carrySpot(item);
    item.props[key] = value;
    if (item.type === 'picture') fitPicture(item);
    // A longer stroke or axis moves the spot things are fixed to: they keep their place on it.
    const by = carrySpot(item) - from, a = item.angle * Math.PI / 180;
    if (by) moveBy(group.slice(1), by * Math.cos(a), by * Math.sin(a));
    if (key === 'labelX' || key === 'labelY') keepLabelInside(item); else keepInside(group);
    return true;
  }

  // ---- Size and place --------------------------------------------------------------------------------------

  export interface Box { x: number; y: number; w: number; h: number; }

  /** Half the length of a cylinder body. */
  export function cylinderHalf(item: Item): number { return (numberOf(item, 'stroke') + 20) / 2; }

  export function heightOf(item: Item): number { return item.type === 'picture' ? numberOf(item, 'width') * numberOf(item, 'ratio') : numberOf(item, 'height'); }

  /** As large as the frame at most, and never too small to be seen. */
  function fitPicture(item: Item): void {
    const ratio = numberOf(item, 'ratio');
    item.props.width = hundredth(Math.min(FRAME.w, FRAME.h / ratio, Math.max(numberOf(item, 'width'), 10 / Math.max(1, ratio))));
  }

  /** Another picture for the item, `width` x `height` in any unit. The first one gets a good part of the frame, a later one the width of the last. */
  export function setPicture(item: Item, image: string, width: number, height: number, look: string, group: Item[] = [item]): void {
    const first = !item.props.image, ratio = clamp(height / width || 1, 0.001, 1000);
    item.props.image = image;
    item.props.ratio = ratio;
    item.props.look = look;
    if (first) item.props.width = Math.min(FRAME.w, FRAME.h / ratio) * 0.6;
    fitPicture(item);
    keepInside(group);
  }

  /** How far the moving part of a symbol goes. */
  export function travelOf(item: Item): number { return item.type === 'cylinder' ? numberOf(item, 'stroke') : item.type === 'servo' ? Math.max(0, numberOf(item, 'width') - 32) : 0; }

  /** Where things are fixed to an item, along its own axis: the end of a rod, the slide of a servo. */
  function carrySpot(item: Item): number { return item.type === 'cylinder' ? cylinderHalf(item) + 18 : item.type === 'servo' ? 16 - numberOf(item, 'width') / 2 : 0; }

  /** How far the moving part has gone from its start: along the item's axis, or turned about its middle. */
  export interface Motion { dx: number; deg: number; }

  /** `at`: 0 = start, 1 = end of the way; for a table 1 = once around, and it can be more than 1. */
  export function motionOf(item: Item, at: number): Motion {
    if (item.type === 'rotary') return { dx: 0, deg: at * numberOf(item, 'sweep') };
    if (item.type === 'table') return { dx: 0, deg: at * (textOf(item, 'way') === 'ccw' ? -360 : 360) };
    return { dx: at * travelOf(item), deg: 0 };
  }

  export function moves(item: Item): boolean { return ['cylinder', 'rotary', 'gripper', 'servo', 'table'].indexOf(item.type) >= 0; }

  /** Middle of an item now, carried along by everything above it. */
  export function placeNow(item: Item, byId: (id: string) => Item | undefined, motion: (carrier: Item) => Motion): { x: number; y: number } {
    let { x, y } = item, above = byId(item.parentId || '');
    // Each place is the one with every axis at its start, so the nearest carrier moves it first, then the next one up.
    for (let depth = 0; above && depth < MAX_ITEMS; depth++) {
      const { dx, deg } = motion(above), a = above.angle * Math.PI / 180, r = deg * Math.PI / 180, fromX = x - above.x, fromY = y - above.y;
      x = above.x + fromX * Math.cos(r) - fromY * Math.sin(r) + dx * Math.cos(a);
      y = above.y + fromX * Math.sin(r) + fromY * Math.cos(r) + dx * Math.sin(a);
      above = byId(above.parentId || '');
    }
    return { x, y };
  }

  /** Length of the small scale under a number. */
  export function scaleWidth(item: Item): number { return Math.min(80, numberOf(item, 'width') - 10); }

  /** The symbol without its label, in the item's own axes. */
  export function boxOf(item: Item): Box {
    const w = numberOf(item, 'width'), h = heightOf(item);
    switch (item.type) {
      case 'cylinder': return { x: -cylinderHalf(item) - 5, y: -17, w: numberOf(item, 'stroke') + 48, h: 45 };
      case 'servo': return { x: -w / 2 - 24, y: -19, w: w + 30, h: 38 };
      case 'rotary': return { x: -30, y: -30, w: 60, h: 60 };
      case 'gripper': return { x: -4, y: -22, w: 48, h: 44 };
      case 'table': return { x: -w / 2 - 12, y: -w / 2 - 12, w: w + 24, h: w + 24 };
      case 'robot': return { x: -26, y: -40, w: 64, h: 64 };
      case 'lamp': return { x: -50, y: -20, w: 100, h: 58 };
      case 'number': return { x: -w / 2, y: -24, w, h: 48 };
      case 'step': return { x: -4, y: -16, w: 350, h: 42 };
      case 'text': {
        const size = numberOf(item, 'size');
        return { x: -4, y: -size, w: Math.max(20, textOf(item, 'text').length * size * 0.6) + 8, h: size * 1.5 };
      }
      case 'rect': case 'picture': return { x: -w / 2, y: -h / 2, w, h };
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

  /** Box around all of them. */
  function around(items: Item[], extent: (item: Item) => Box = extentOf): Box {
    const all = items.map(extent), x = Math.min(...all.map(b => b.x)), y = Math.min(...all.map(b => b.y));
    return { x, y, w: Math.max(...all.map(b => b.x + b.w)) - x, h: Math.max(...all.map(b => b.y + b.h)) - y };
  }

  const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

  /** The symbol and the way of its rod, without the label. */
  export function bareExtentOf(item: Item): Box { return extentOf({ ...item, props: { ...item.props, showLabel: false } }); }

  /** Moves a cluster back into the frame as a whole, with its labels and the way of its rods; axes count at their start. */
  function keepInside(group: Item[]): void {
    let box = around(group);
    // Labels set far away can make it larger than the frame: then the symbols count, and the labels follow.
    if (box.w > FRAME.w || box.h > FRAME.h) box = around(group, bareExtentOf);
    shift(group, box);
    // A cluster larger than the frame (a long one turned upright): what is left outside goes to the edge.
    group.forEach(item => { shift([item], bareExtentOf(item)); keepLabelInside(item); });
  }

  /** Moves items as far as `box` must move to lie in the frame; what is larger than the frame starts at its left / top. */
  function shift(items: Item[], box: Box): void {
    const dx = clamp(box.x, 0, Math.max(0, FRAME.w - box.w)) - box.x, dy = clamp(box.y, 0, Math.max(0, FRAME.h - box.h)) - box.y;
    // Less than that is rounding of a turned item.
    items.forEach(item => {
      if (Math.abs(dx) > 0.01) item.x = hundredth(item.x + dx);
      if (Math.abs(dy) > 0.01) item.y = hundredth(item.y + dy);
    });
  }

  /** A drawing made before there was a frame: moved as a whole so it keeps its layout; what is still outside goes to the edge. */
  function moveInside(items: Item[]): Item[] {
    if (!items.length) return items;
    shift(items, around(items));
    items.filter(i => !i.parentId).forEach(item => keepInside(clusterOf(items, item)));
    return items;
  }

  function keepLabelInside(item: Item): void {
    if (!hasLabel(item)) return;
    item.props.labelX = clamp(item.x + numberOf(item, 'labelX'), 0, FRAME.w - LABEL_W) - item.x;
    item.props.labelY = clamp(item.y + numberOf(item, 'labelY'), 0, FRAME.h - LABEL_H) - item.y;
  }

  const isGround = (item: Item): boolean => item.type === 'rect' || item.type === 'picture';
  /** Places taken by items. Blocks and pictures do not count: they are backgrounds, things stand on them. */
  function takenBy(items: Item[]): Box[] { return items.filter(i => !isGround(i)).map(extentOf); }
  function isFree(box: Box, taken: Box[]): boolean {
    return box.x >= 0 && box.y >= 0 && box.x + box.w <= FRAME.w && box.y + box.h <= FRAME.h
      && !taken.some(b => box.x < b.x + b.w && b.x < box.x + box.w && box.y < b.y + b.h && b.y < box.y + box.h);
  }

  /** Moves an item just added by a click to the free spot nearest to where it is. No free spot = it stays. */
  export function settle(screen: Screen, item: Item): void {
    if (isGround(item)) return;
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
    if (['servo', 'table', 'number'].indexOf(item.type) >= 0) return { x: numberOf(item, 'width') / 2, y: 0 };
    return isGround(item) ? { x: numberOf(item, 'width') / 2, y: heightOf(item) / 2 } : null;
  }

  /** The handle dragged to x, y (the item's own axes); the middle of the item stays where it is. */
  export function resizeItem(item: Item, x: number, y: number, grid: boolean, group: Item[] = [item]): void {
    if (item.type === 'cylinder') { setField(item, 'stroke', snap((Math.abs(x) - 18) * 2 - 20, grid), group); return; }
    if (!handleOf(item)) return;
    // Whichever side the pointer pulls further out decides.
    if (item.type === 'picture') { setField(item, 'width', snap(Math.max(Math.abs(x), Math.abs(y) / numberOf(item, 'ratio')) * 2, grid), group); return; }
    setField(item, 'width', snap(Math.abs(x) * 2, grid), group);
    if (item.type === 'rect') setField(item, 'height', snap(Math.abs(y) * 2, grid), group);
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

  /** Symbol for a struct: a robot by its name, else by its signals (LSH + LSL, INP or PointNo), else by its name. */
  export function symbolFor(format: string, signals: string[]): string {
    const last = new Set(signals.map(s => s.slice(s.lastIndexOf('.') + 1).toUpperCase()));
    if (/robot/i.test(format)) return 'robot';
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
