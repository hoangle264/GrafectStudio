"use strict";

// Monitoring screens (docs/DESIGN_MONITOR_SCREEN.md): the model the user draws in the "Monitoring" tab, what each kind of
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
  /** Not drawn while viewing, but still read; an alarm shows it again (concealed). */
  const hideField: Field = { key: 'hideInView', label: 'Ẩn khi xem', kind: 'flag', def: false };
  /** The lamps of the two end sensors, LSL and LSH. */
  const sensorsField: Field = { key: 'showSensors', label: 'Hiện cảm biến', kind: 'flag', def: true };
  /** Size of the whole symbol. A length the kind has (stroke, width, height) stays what it is: the rest gets larger around it. */
  const scaleField: Field = { ...num('scale', 'Cỡ (%)', 100, 50, 300), whole: true };

  export const SPECS: Record<string, Spec> = {
    cylinder: { name: 'Xi lanh', source: 'device', carries: true, fields: [num('stroke', 'Hành trình', 40, 10, 300), scaleField, sensorsField, hideField, ...labelFields(-71, 26)] },
    rotary: { name: 'Xi lanh xoay', source: 'device', like: 'cylinder', carries: true, fields: [num('sweep', 'Góc xoay', 90, -360, 360), scaleField, sensorsField, hideField, ...labelFields(34, -32)] },
    gripper: { name: 'Tay kẹp', source: 'device', like: 'cylinder', carries: true, fields: [
      { key: 'closed', label: 'Kẹp khi', kind: 'choice', def: 'work', choices: [['work', 'Ở Work (LSH)'], ['home', 'Ở Home (LSL)']] }, scaleField, hideField, ...labelFields(46, -32)] },
    servo: { name: 'Trục servo', source: 'device', carries: true, fields: [num('width', 'Dài', 150, 70, 1200), scaleField,
      { key: 'rail', label: 'Thanh trục', kind: 'choice', def: 'full', choices: [['full', 'Hiện cả trục'], ['reach', 'Chỉ tới ô vuông']] }, hideField, ...labelFields(-71, 26)] },
    table: { name: 'Bàn xoay servo', source: 'device', like: 'servo', carries: true, fields: [num('width', 'Đường kính', 140, 60, 600),
      { ...num('stations', 'Số trạm', 4, 2, 24), whole: true },
      { key: 'way', label: 'Chiều quay', kind: 'choice', def: 'cw', choices: [['cw', 'Thuận kim đồng hồ'], ['ccw', 'Ngược kim đồng hồ']] }, hideField, ...labelFields(-71, 84)] },
    robot: { name: 'Robot', source: 'device', carries: true, fields: [scaleField, signal('sigProgram', 'Số CT / điểm'), signal('sigBusy', 'Đang chạy'),
      signal('sigDone', 'Xong'), signal('sigHome', 'Ở Home'), signal('sigError', 'Lỗi'), signal('sigErrorId', 'Mã lỗi'), hideField, ...labelFields(-71, 26)] },
    lamp: { name: 'Đèn', source: 'bool', fields: [text('label', 'Tên hiển thị', 'Đèn'),
      { key: 'onWhen', label: 'Sáng khi', kind: 'choice', def: '1', choices: [['1', 'Bit = 1'], ['0', 'Bit = 0']] },
      { key: 'meaning', label: 'Ý nghĩa', kind: 'choice', def: 'on', choices: [['on', 'Bình thường (trắng)'], ['warn', 'Cảnh báo (vàng)'], ['err', 'Lỗi (đỏ)']] }, scaleField] },
    number: { name: 'Ô số', source: 'number', fields: [text('label', 'Tên hiển thị', 'Giá trị'), text('unit', 'Đơn vị', ''),
      { key: 'low', label: 'Ngưỡng thấp', kind: 'number', def: null, optional: true }, { key: 'high', label: 'Ngưỡng cao', kind: 'number', def: null, optional: true },
      num('width', 'Dài', 120, 40, 600), scaleField] },
    pump: { name: 'Bơm', source: 'device', fields: [scaleField, hideField, ...labelFields(-71, 22)] },
    valve: { name: 'Van', source: 'device', fields: [scaleField, hideField, ...labelFields(-71, 14)] },
    mixer: { name: 'Cánh khuấy', source: 'device', fields: [num('height', 'Dài trục', 120, 40, 600), scaleField, hideField, ...labelFields(26, -60)] },
    tank: { name: 'Bồn', source: 'number', sourceLabel: 'Mức', carries: true, fields: [text('label', 'Tên hiển thị', 'Bồn'), text('unit', 'Đơn vị', '%'),
      num('max', 'Mức khi đầy', 100, 0.001, 1e9), { key: 'low', label: 'Ngưỡng thấp', kind: 'number', def: null, optional: true }, { key: 'high', label: 'Ngưỡng cao', kind: 'number', def: null, optional: true },
      { key: 'liquid', label: 'Màu chất lỏng', kind: 'choice', def: 'gray', choices: [['gray', 'Xám xanh'], ['water', 'Xanh nước'], ['chemical', 'Vàng hoá chất'], ['mud', 'Nâu bùn']] },
      num('width', 'Dài', 160, 40, FRAME.w), num('height', 'Cao', 180, 40, FRAME.h)] },
    pipeEnd: { name: 'Đầu ống', fields: [text('label', 'Tên hiển thị', 'Nguồn cấp'), num('width', 'Dài', 110, 40, 400), scaleField] },
    // Joins two ports: props.from and props.to name them, the way between is worked out (routeOf). Made by addPipe only.
    pipe: { name: 'Ống nối', fields: [] },
    step: { name: 'Step của flow', fields: [{ key: 'flowId', label: 'Flow', kind: 'flow', def: '' }, scaleField] },
    text: { name: 'Chữ', source: 'bool', sourceLabel: 'Chỉ hiện khi', fields: [text('text', 'Nội dung', 'Ghi chú'), num('size', 'Cỡ chữ', 15, 8, 200)] },
    rect: { name: 'Khối', source: 'bool', sourceLabel: 'Chỉ hiện khi', carries: true, fields: [num('width', 'Dài', 100, 5, FRAME.w), num('height', 'Cao', 40, 5, FRAME.h),
      { key: 'shade', label: 'Độ sáng', kind: 'choice', def: '1', choices: [['0', 'Khung nền'], ['1', 'Thân máy'], ['2', 'Phôi (sáng)']] }] },
    // A named frame around the devices of one station. It carries them, but stands still: see "Groups".
    group: { name: 'Cụm thiết bị', carries: true, fields: [text('label', 'Tên hiển thị', 'Cụm thiết bị'), num('width', 'Dài', 320, 120, FRAME.w), num('height', 'Cao', 200, 50, FRAME.h),
      { key: 'folded', label: 'Thu gọn lúc mở', kind: 'flag', def: false }] },
    // `image`: id of the picture (monitor-picture.ts), never the picture itself. The height follows from width and ratio.
    picture: { name: 'Ảnh máy', source: 'bool', sourceLabel: 'Chỉ hiện khi', carries: true, fields: [{ key: 'image', label: 'Ảnh', kind: 'picture', def: '' },
      num('width', 'Dài', 240, 1, FRAME.w), { ...num('ratio', 'Cao / dài', 0.625, 0.001, 1000), hidden: true },
      { key: 'look', label: 'Màu ảnh', kind: 'choice', def: 'gray', choices: [['orig', 'Giữ màu gốc'], ['gray', 'Xám'], ['lines', 'Nét sáng (bản vẽ nét đen)']] },
      num('opacity', 'Độ rõ (%)', 60, 10, 100)] }
  };
  /** Order in the library. A pipe is not put on the screen but drawn between two ports. */
  export const TYPES = Object.keys(SPECS).filter(type => type !== 'pipe');

  const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);
  /** Undefined for a kind this version does not know: such an item is kept and drawn as an empty frame. */
  export function specOf(type: string): Spec | undefined { return own(SPECS, type) ? SPECS[type] : undefined; }

  /** The kind whose devices this one shows: a rotary cylinder or a gripper is a cylinder device. */
  export function kindOf(type: string): string { return specOf(type)?.like || type; }
  /** An unknown kind of a later version may carry too: what it carries stays attached. */
  export function canCarry(type: string): boolean { const spec = specOf(type); return !spec || !!spec.carries; }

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

  /** Why `raw` is not a value of the field, '' = it is. For what an AI client sends: nothing is corrected here, unlike fieldValue. */
  export function valueProblem(field: Field, raw: unknown): string {
    if (field.kind === 'flag') return typeof raw === 'boolean' ? '' : 'must be true or false';
    if (field.kind === 'number') {
      if (raw === null && field.optional) return '';
      const { min, max } = field, range = min !== undefined && max !== undefined ? ` from ${min} to ${max}` : '';
      const fits = typeof raw === 'number' && Number.isFinite(raw) && raw >= (min ?? -Infinity) && raw <= (max ?? Infinity) && (!field.whole || Number.isInteger(raw));
      return fits ? '' : 'must be a ' + (field.whole ? 'whole ' : '') + 'number' + range + (field.optional ? ', or null' : '');
    }
    if (field.kind === 'choice') return (field.choices || []).some(c => c[0] === raw) ? '' : 'must be one of ' + (field.choices || []).map(c => '"' + c[0] + '"').join(', ');
    return typeof raw === 'string' ? '' : 'must be a string';
  }

  export function numberOf(item: Item, key: string): number { return Number(item.props[key]) || 0; }
  export function textOf(item: Item, key: string): string { const value = item.props[key]; return value === null || value === undefined ? '' : String(value); }
  export function hasSensors(item: Item): boolean { return item.props.showSensors !== false; }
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
        items: moveInside(checkPipes(checkParents((Array.isArray(screen.items) ? screen.items : []).filter(isRecord).filter(item => typeof item.type === 'string' && item.type !== '')
          .map(item => normalizeItem(item, uniqueId(item.id, 'mi', itemIds))))))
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
    fitLength(item);
    if (isGroup(item)) { item.angle = 0; delete item.parentId; }
    if (isPipe(item)) { item.x = item.y = item.angle = 0; delete item.parentId; props.from = endFrom(props.from); props.to = endFrom(props.to); }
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

  /** An item with the default settings of its kind, on no screen yet. */
  export function itemOf(id: string, type: string, x: number, y: number): Item {
    const item: Item = { id, type, x, y, angle: 0, props: {} };
    (specOf(type)?.fields || []).forEach(field => { item.props[field.key] = field.def; });
    return item;
  }

  /** Null when the screen is full. A spot already taken moves on a little, so items added by click do not hide each other. */
  export function addItem(screen: Screen, type: string, x: number, y: number, variable?: string): Item | null {
    const spec = specOf(type);
    if (!spec || !room(screen)) return null;
    while (screen.items.some(i => i.x === x && i.y === y)) { x += 20; y += 20; }
    const item = itemOf(newId('mi'), type, x, y);
    if (variable) item.variable = variable;
    keepInside([item]);
    screen.items.push(item);
    return item;
  }

  /** What a copy of the item takes along: everything it carries, and the pipes between those. Nothing for a pipe: its ports are joined already. */
  export function copiedWith(screen: Screen, item: Item): Item[] {
    if (isPipe(item)) return [];
    const group = clusterOf(screen.items, item), ids = new Set(group.map(i => i.id));
    return group.concat(screen.items.filter(i => isPipe(i) && ids.has(endOf(i, 'from').itemId) && ids.has(endOf(i, 'to').itemId)));
  }

  /** Copies an item with everything it carries; the copy is carried by the same item. Null when there is no room for all of it. */
  export function duplicateItem(screen: Screen, id: string): Item | null {
    const source = screen.items.find(i => i.id === id), group = source ? copiedWith(screen, source) : [];
    if (!source || !group.length || room(screen) < group.length) return null;
    const ids = new Map(group.map(i => [i.id, newId('mi')] as [string, string]));
    const copies = group.map(i => {
      const copy: Item = { ...JSON.parse(JSON.stringify(i)), id: ids.get(i.id)!, x: i.x + 20, y: i.y + 20 };
      if (isPipe(i)) {
        (['from', 'to'] as const).forEach(key => { const end = endOf(i, key); copy.props[key] = { itemId: ids.get(end.itemId)!, port: end.port }; });
        copy.x = copy.y = 0;
        return copy;
      }
      if (i !== source) copy.parentId = ids.get(i.parentId || '')!;
      return copy;
    });
    keepInside(copies.filter(i => !isPipe(i)));
    screen.items.push(...copies);
    return copies[0];
  }

  /** What the item carried goes to the item that carried it, and stays where it is. Its pipes go with it. */
  export function removeItem(screen: Screen, id: string): void {
    const above = screen.items.find(i => i.id === id)?.parentId, pipes = new Set(pipesAt(screen.items, [id]));
    screen.items = screen.items.filter(i => i.id !== id && !pipes.has(i));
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

  /** Items this one can be fixed to: not itself, nor anything it carries. A group stands on its own. */
  export function carriersFor(screen: Screen, item: Item): Item[] {
    if (isGroup(item)) return [];
    const own = new Set(clusterOf(screen.items, item));
    return screen.items.filter(i => canCarry(i.type) && !own.has(i));
  }

  /** `parentId` '' = on its own. False when that item cannot carry it. */
  export function attachItem(screen: Screen, id: string, parentId: string): boolean {
    const item = screen.items.find(i => i.id === id);
    if (!item || isPipe(item) || (parentId && !carriersFor(screen, item).some(i => i.id === parentId))) return false;
    if (parentId) item.parentId = parentId; else delete item.parentId;
    return true;
  }

  // ---- Groups ----------------------------------------------------------------------------------------------
  // A group carries what stands in its frame, so it all goes along when the frame is dragged. It never moves by itself and
  // does not turn, so for drawing what it carries counts as standing on its own: above the pipes, like any other device.

  export function isGroup(item: Item): boolean { return item.type === 'group'; }

  /** Id of the item that takes this one along while a machine runs, '' = it stands on its own or in a group. */
  function rideOf(items: Item[]): (item: Item) => string {
    const groups = new Set(items.filter(isGroup).map(i => i.id));
    return item => (item.parentId && !groups.has(item.parentId) ? item.parentId : '');
  }

  /** Middle of the symbol on the screen, without its label and the way of its rod. */
  function middleOf(item: Item): Point {
    const b = boxOf(item), a = item.angle * Math.PI / 180, x = b.x + b.w / 2, y = b.y + b.h / 2;
    return { x: item.x + x * Math.cos(a) - y * Math.sin(a), y: item.y + x * Math.sin(a) + y * Math.cos(a) };
  }

  /** The item lies in the frame of the group: its middle does, and of a background all of it. */
  function liesIn(group: Item, item: Item): boolean {
    const f = boxOf(group), left = group.x + f.x, top = group.y + f.y, m = middleOf(item);
    if (!isGround(item)) return m.x >= left && m.x <= left + f.w && m.y >= top && m.y <= top + f.h;
    const b = bareExtentOf(item);
    return b.x >= left && b.y >= top && b.x + b.w <= left + f.w && b.y + b.h <= top + f.h;
  }

  /**
   * After the item was put somewhere: into the group it lies in now, out of the one it has left. What an axis or anything
   * else carries stays with that.
   */
  export function regroup(screen: Screen, item: Item): void {
    if (isPipe(item) || isGroup(item)) return;
    const groups = screen.items.filter(isGroup), now = groups.find(g => g.id === item.parentId);
    if ((item.parentId && !now) || (now && liesIn(now, item))) return;
    // Of frames that overlap the smallest one is meant.
    const into = groups.filter(g => liesIn(g, item)).sort((a, b) => numberOf(a, 'width') * numberOf(a, 'height') - numberOf(b, 'width') * numberOf(b, 'height'))[0];
    if (into) item.parentId = into.id; else delete item.parentId;
  }

  /** What stands in the frame on its own, not in a group yet. */
  export function looseIn(screen: Screen, group: Item): Item[] { return screen.items.filter(i => !i.parentId && !isPipe(i) && !isGroup(i) && liesIn(group, i)); }

  export function takeLoose(screen: Screen, group: Item): number {
    const loose = looseIn(screen, group);
    loose.forEach(i => { i.parentId = group.id; });
    return loose.length;
  }

  /**
   * Ids of what is not drawn while viewing: items set to be hidden, everything in a folded group, and pipes to one of
   * these. What has an alarm is always drawn.
   */
  export function concealed(items: Item[], folded: (group: Item) => boolean, alarmed: (item: Item) => boolean): Set<string> {
    const out = new Set<string>();
    items.filter(i => isGroup(i) && folded(i)).forEach(g => clusterOf(items, g).slice(1).forEach(i => out.add(i.id)));
    items.forEach(i => { if (i.props.hideInView === true) out.add(i.id); });
    items.forEach(i => { if (out.has(i.id) && alarmed(i)) out.delete(i.id); });
    items.filter(isPipe).forEach(p => { if (out.has(endOf(p, 'from').itemId) || out.has(endOf(p, 'to').itemId)) out.add(p.id); });
    return out;
  }

  // ---- Pipes -----------------------------------------------------------------------------------------------
  // A pipe names the two ports it joins. Its way is worked out from where they are, so it follows whatever is moved.

  export interface PipeEnd { itemId: string; port: number; }
  export interface Point { x: number; y: number; }
  /** Place of a port and the way a pipe leaves it. */
  export interface Port extends Point { dx: number; dy: number; }

  export function isPipe(item: Item): boolean { return item.type === 'pipe'; }

  function endFrom(raw: unknown): PipeEnd { return isRecord(raw) ? { itemId: String(raw.itemId ?? ''), port: Math.max(0, Math.floor(coord(raw.port))) } : { itemId: '', port: 0 }; }
  export function endOf(pipe: Item, key: 'from' | 'to'): PipeEnd { return pipe.props[key] as PipeEnd; }
  const sameEnd = (a: PipeEnd, b: PipeEnd): boolean => a.itemId === b.itemId && a.port === b.port;

  /** The name says where the port is while the item is not turned; an AI client names ports by it. */
  export interface NamedPort extends Port { name: string; }

  /** Ports in the item's own axes; none = pipes cannot be joined to it. The order is part of the saved project. */
  export function portsOf(item: Item): NamedPort[] {
    const s = scaleOf(item);
    if (s !== 1) return portsOf(unscaled(item)).map(p => ({ ...p, x: p.x * s, y: p.y * s }));
    const w = numberOf(item, 'width'), h = heightOf(item);
    const side = (x: number): NamedPort[] => [{ name: 'left', x: -x, y: 0, dx: -1, dy: 0 }, { name: 'right', x, y: 0, dx: 1, dy: 0 }];
    switch (item.type) {
      case 'pump': return side(18);
      case 'valve': return side(17);
      case 'pipeEnd': return side(w / 2);
      // Two in the lid, one low on each side, one in the bottom.
      case 'tank': return [{ name: 'topLeft', x: -w / 3, y: -h / 2, dx: 0, dy: -1 }, { name: 'topRight', x: w / 3, y: -h / 2, dx: 0, dy: -1 },
        { name: 'left', x: -w / 2, y: h / 4, dx: -1, dy: 0 }, { name: 'right', x: w / 2, y: h / 4, dx: 1, dy: 0 }, { name: 'bottom', x: 0, y: h / 2, dx: 0, dy: 1 }];
      default: return [];
    }
  }

  /** A port as it lies on the screen. */
  export function portAt(item: Item, port: number): Port | null {
    const p = portsOf(item)[port], a = item.angle * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
    return p ? { x: hundredth(item.x + p.x * cos - p.y * sin), y: hundredth(item.y + p.x * sin + p.y * cos), dx: p.dx * cos - p.dy * sin, dy: p.dx * sin + p.dy * cos } : null;
  }

  /** Pipes that lead nowhere, to a port that is not there, or lie on another pipe are dropped. */
  function checkPipes(items: Item[]): Item[] {
    const byId = new Map(items.map(i => [i.id, i] as [string, Item])), kept: Item[] = [];
    // The ports of a kind of a later version are not known here: its pipes stay.
    const there = (end: PipeEnd): boolean => { const item = byId.get(end.itemId); return !!item && !isPipe(item) && (!specOf(item.type) || !!portsOf(item)[end.port]); };
    return items.filter(pipe => {
      if (!isPipe(pipe)) return true;
      const from = endOf(pipe, 'from'), to = endOf(pipe, 'to');
      if (from.itemId === to.itemId || !there(from) || !there(to) || joined(kept, from, to)) return false;
      kept.push(pipe);
      return true;
    });
  }

  /** One of these items is a pipe between the two ports, whichever way it flows. */
  export function joined(items: Item[], a: PipeEnd, b: PipeEnd): boolean {
    return items.some(p => isPipe(p) && (sameEnd(endOf(p, 'from'), a) && sameEnd(endOf(p, 'to'), b) || sameEnd(endOf(p, 'from'), b) && sameEnd(endOf(p, 'to'), a)));
  }

  /** Why these two ports cannot be joined; '' = they can. */
  export function joinProblem(screen: Screen, from: PipeEnd, to: PipeEnd): string {
    const ports = [from, to].map(end => { const item = screen.items.find(i => i.id === end.itemId); return item ? portsOf(item)[end.port] : undefined; });
    if (ports.some(p => !p)) return 'Đầu nối này không còn trên màn hình.';
    if (from.itemId === to.itemId) return 'Hai đầu nối phải ở hai vật khác nhau.';
    if (joined(screen.items, from, to)) return 'Hai đầu nối này đã có ống.';
    return room(screen) ? '' : 'Màn hình đã đủ ' + MAX_ITEMS + ' vật. Hãy thêm màn hình mới.';
  }

  export function pipeOf(id: string, from: PipeEnd, to: PipeEnd): Item { return { id, type: 'pipe', x: 0, y: 0, angle: 0, props: { from: { ...from }, to: { ...to } } }; }

  export function addPipe(screen: Screen, from: PipeEnd, to: PipeEnd): Item | null {
    if (joinProblem(screen, from, to)) return null;
    const pipe = pipeOf(newId('mi'), from, to);
    screen.items.push(pipe);
    return pipe;
  }

  /** The same pipe, flowing the other way. */
  export function turnPipe(pipe: Item): void { [pipe.props.from, pipe.props.to] = [pipe.props.to, pipe.props.from]; }

  /** Pipes with an end at one of these items. */
  export function pipesAt(items: Item[], ids: string[]): Item[] {
    const at = new Set(ids);
    return items.filter(i => isPipe(i) && (at.has(endOf(i, 'from').itemId) || at.has(endOf(i, 'to').itemId)));
  }

  /** How far a pipe goes straight on from a port before its first turn, and how far it keeps from what it goes around. */
  const STUB = 16, AROUND = 40;

  /** Way of a pipe in right angles, from its first port to its second; null when one of them is not known here. */
  export function routeOf(pipe: Item, byId: (id: string) => Item | undefined): Point[] | null {
    const ends = (['from', 'to'] as const).map(key => { const end = endOf(pipe, key), item = byId(end.itemId); return item ? portAt(item, end.port) : null; });
    const [A, B] = ends;
    if (!A || !B) return null;
    // Ports close together: a shorter start, or the pipe would go past the other port and back.
    const stub = Math.min(STUB, Math.max(Math.abs(A.x - B.x), Math.abs(A.y - B.y)) / 2);
    const a: Point = { x: A.x + A.dx * stub, y: A.y + A.dy * stub }, b: Point = { x: B.x + B.dx * stub, y: B.y + B.dy * stub };
    const xs = [(a.x + b.x) / 2, Math.min(a.x, b.x) - AROUND, Math.max(a.x, b.x) + AROUND], ys = [(a.y + b.y) / 2, Math.min(a.y, b.y) - AROUND, Math.max(a.y, b.y) + AROUND];
    // Of ways as good the first is taken: a turn half way looks better than one right at a port.
    const ways: Point[][] = [...xs.map(x => [{ x, y: a.y }, { x, y: b.y }]), ...ys.map(y => [{ x: a.x, y }, { x: b.x, y }]), [{ x: b.x, y: a.y }], [{ x: a.x, y: b.y }]];
    let best: Point[] = [], bestScore = Infinity;
    ways.forEach(way => {
      const points = [A, a, ...way, b, B].reduce<Point[]>((all, p) => {
        const last = all[all.length - 1];
        if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 0.5) all.push({ x: hundredth(p.x), y: hundredth(p.y) });
        return all;
      }, []);
      let score = 0;
      const straight: Point[] = [];
      points.forEach((p, i) => {
        const before = points[i - 1], next = points[i + 1];
        if (before) score += Math.hypot(p.x - before.x, p.y - before.y);
        if (p.x < FRAME.x || p.y < FRAME.y || p.x > FRAME.x + FRAME.w || p.y > FRAME.y + FRAME.h) score += 5000;
        if (!before || !next) { straight.push(p); return; }
        const ux = p.x - before.x, uy = p.y - before.y, vx = next.x - p.x, vy = next.y - p.y;
        if (Math.abs(ux * vy - uy * vx) > 0.01 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) { score += 60; straight.push(p); }
        // Straight back over itself.
        else if (ux * vx + uy * vy < 0) { score += 5000; straight.push(p); }
      });
      // A way that is only as good does not replace the one before: no jumping to and fro while something is dragged.
      if (score < bestScore - 0.5) { best = straight; bestScore = score; }
    });
    return best;
  }

  /** Kinds that let something through only while they run or are open. */
  export function gates(type: string): boolean { return type === 'pump' || type === 'valve'; }

  /**
   * Pipes something flows in: from both ends the way goes on, through pumps that run and valves that are open (`open`),
   * to a tank, to an open end, or around to the pipe itself.
   */
  export function flowing(items: Item[], open: (item: Item) => boolean): Set<string> {
    const pipes = items.filter(isPipe), byId = new Map(items.map(i => [i.id, i] as [string, Item])), at = new Map<string, Item[]>();
    pipes.forEach(p => (['from', 'to'] as const).forEach(key => { const id = endOf(p, key).itemId; at.set(id, (at.get(id) || []).concat(p)); }));
    const goesOn = (pipe: Item, first: 'from' | 'to'): boolean => {
      const todo: [Item, 'from' | 'to'][] = [[pipe, first]], seen = new Set<string>();
      for (let next = todo.pop(); next; next = todo.pop()) {
        const end = endOf(next[0], next[1]), item = byId.get(end.itemId);
        if (!item || item.type === 'tank') return true;
        if (gates(item.type) && !open(item)) continue;
        const on: [Item, 'from' | 'to'][] = [];
        (at.get(item.id) || []).forEach(p => (['from', 'to'] as const).forEach(key => {
          const here = endOf(p, key);
          if (here.itemId === item.id && here.port !== end.port) on.push([p, key === 'from' ? 'to' : 'from']);
        }));
        if (!on.length || on.some(([p]) => p === pipe)) return true;
        on.forEach(way => { const key = way[0].id + ' ' + way[1]; if (!seen.has(key)) { seen.add(key); todo.push(way); } });
      }
      return false;
    };
    return new Set(pipes.filter(p => goesOn(p, 'from') && goesOn(p, 'to')).map(p => p.id));
  }

  // ---- Changing an item ------------------------------------------------------------------------------------

  /** A group or an empty frame, when it stands on its own: always drawn under the devices, whatever its place in the list. */
  const isFrame = (item: Item): boolean => isGroup(item) || (item.type === 'rect' && numberOf(item, 'shade') === 0);

  /** What goes along with each item while it moves, in drawing order; not what is in a group, that stands on its own. */
  export function carriedBy(items: Item[]): Map<string, Item[]> {
    const below = new Map<string, Item[]>(), ride = rideOf(items);
    items.forEach(i => { const by = ride(i); if (by) { const list = below.get(by); if (list) list.push(i); else below.set(by, [i]); } });
    return below;
  }

  /**
   * Items that stand on their own in the order they are drawn, lowest first; the pipes are between `under` and `above`.
   * Frames lie under everything. Pictures below every device lie under the frames as well, or they would hide them.
   */
  export function layersOf(items: Item[]): { under: Item[]; pipes: Item[]; above: Item[] } {
    const ride = rideOf(items), roots = items.filter(i => !ride(i) && !isPipe(i)), firstUp = roots.findIndex(i => i.type !== 'picture' && !isFrame(i));
    const isUnder = (item: Item, at: number): boolean => item.type === 'picture' && (firstUp < 0 || at < firstUp);
    return { under: [...roots.filter(isUnder), ...roots.filter(isFrame)], pipes: items.filter(isPipe), above: roots.filter((i, at) => !isFrame(i) && !isUnder(i, at)) };
  }

  export type Order = 'front' | 'forward' | 'backward' | 'back';

  /**
   * Where an item goes in the list without it, null = it is there already. Drawing order is the order in the list, among
   * the items that go along with the same one. One step passes the next item that overlaps: passing any other would show nothing.
   */
  function orderTarget(items: Item[], item: Item, order: Order): number | null {
    const at = items.indexOf(item), rest = items.filter(i => i !== item);
    const ride = rideOf(items), by = ride(item), framed = (i: Item): boolean => !ride(i) && isFrame(i);
    const inLayer = (i: Item): boolean => !isPipe(i) && ride(i) === by && framed(i) === framed(item);
    if (at < 0 || isPipe(item)) return null;
    if (order === 'front') return rest.some((i, n) => n >= at && inLayer(i)) ? rest.length : null;
    if (order === 'back') return rest.some((i, n) => n < at && inLayer(i)) ? 0 : null;
    // What overlaps counts for the item in the same layer that carries it.
    const byId = new Map(items.map(i => [i.id, i] as [string, Item])), group = clusterOf(items, item), boxes = group.map(bareExtentOf), covers = new Set<Item>();
    rest.forEach(i => {
      if (isPipe(i) || group.indexOf(i) >= 0) return;
      const b = bareExtentOf(i);
      if (!boxes.some(a => overlap(a, b))) return;
      let top: Item | undefined = i;
      while (top && ride(top) !== by) top = byId.get(ride(top));
      if (top && inLayer(top)) covers.add(top);
    });
    if (order === 'forward') {
      const next = rest.findIndex((i, n) => n >= at && covers.has(i));
      return next < 0 ? null : next + 1;
    }
    const under = rest.map((i, n) => (n < at && covers.has(i) ? n : -1)).filter(n => n >= 0), passed = under.pop();
    if (item.type !== 'picture' || by) return passed === undefined ? null : passed;
    // A picture below every device also lies under pipes and frames, so it goes as far down as it can.
    const to = passed === undefined ? 0 : under.length ? under[under.length - 1] + 1 : 0;
    return passed !== undefined || rest.some((i, n) => n < at && inLayer(i) && i.type !== 'picture') ? to : null;
  }

  export function canOrder(screen: Screen, item: Item, order: Order): boolean { return orderTarget(screen.items, item, order) !== null; }

  export function orderItem(screen: Screen, id: string, order: Order): void {
    const item = screen.items.find(i => i.id === id), to = item ? orderTarget(screen.items, item, order) : null;
    if (!item || to === null) return;
    screen.items.splice(screen.items.indexOf(item), 1);
    screen.items.splice(to, 0, item);
  }

  const hundredth = (value: number): number => Math.round(value * 100) / 100;

  function moveBy(group: Item[], dx: number, dy: number): void { group.forEach(i => { i.x = hundredth(i.x + dx); i.y = hundredth(i.y + dy); }); }

  function turnBy(item: Item, degrees: number, group: Item[]): void {
    const a = degrees * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a), { x, y } = item;
    if (isGroup(item)) return;
    group.forEach(i => {
      const dx = i.x - x, dy = i.y - y;
      if (i !== item) { i.x = hundredth(x + dx * cos - dy * sin); i.y = hundredth(y + dx * sin + dy * cos); }
      i.angle = turn(i.angle + degrees);
    });
  }

  /** Turns an item about its own middle, and what it carries along with it. A group does not turn. */
  export function rotateItem(item: Item, degrees: number, group: Item[] = [item]): void {
    turnBy(item, degrees, group);
    keepInside(group);
  }

  /**
   * False when the text is not a value of the field (nothing changes). `group`: the item and what it carries
   * (clusterOf), which goes along. All of it stays in the frame.
   */
  export function setField(item: Item, key: string, raw: unknown, group: Item[] = [item]): boolean {
    const before = key === 'scale' ? bareExtentOf(item) : null;
    if (!changeField(item, key, raw, group)) return false;
    if (before) keepLabelBeside(item, before);
    if (key === 'labelX' || key === 'labelY') keepLabelInside(item); else if (key !== 'variable') keepInside(group);
    return true;
  }

  /** setField without the push back into the frame: where things end up is exactly what was asked for. */
  export function changeField(item: Item, key: string, raw: unknown, group: Item[] = [item]): boolean {
    if (key === 'variable') {
      const name = String(raw ?? '').trim();
      if (name) item.variable = name; else delete item.variable;
      return true;
    }
    if (key === 'x' || key === 'y' || key === 'angle') {
      const value = fieldValue({ key, label: '', kind: 'number', def: 0 }, raw);
      if (typeof value !== 'number') return false;
      if (key === 'angle') { turnBy(item, value - item.angle, group); return true; }
      moveBy(group.slice(1), key === 'x' ? value - item.x : 0, key === 'y' ? value - item.y : 0);
      item[key] = value;
      return true;
    }
    // A picture keeps its proportion: the height sets the width.
    if (item.type === 'picture' && key === 'height') {
      const height = fieldValue({ key, label: '', kind: 'number', def: 0 }, raw);
      return typeof height === 'number' && changeField(item, 'width', height / numberOf(item, 'ratio'), group);
    }
    const field = (specOf(item.type)?.fields || []).find(f => f.key === key);
    const value = field ? fieldValue(field, raw) : undefined;
    if (value === undefined) return false;
    const from = carrySpot(item);
    item.props[key] = value;
    if (item.type === 'picture') fitPicture(item);
    fitLength(item);
    // A longer stroke or axis, or another size, moves the spot things are fixed to: they keep their place on it.
    const by = carrySpot(item) - from, a = item.angle * Math.PI / 180;
    if (by) moveBy(group.slice(1), by * Math.cos(a), by * Math.sin(a));
    return true;
  }

  // ---- Size and place --------------------------------------------------------------------------------------

  export interface Box { x: number; y: number; w: number; h: number; }

  /** 1 = as drawn by monitor-symbols.ts. */
  export function scaleOf(item: Item): number { return hasScale(item.type) ? (numberOf(item, 'scale') || 100) / 100 : 1; }
  function hasScale(type: string): boolean { return !!specOf(type)?.fields.some(f => f.key === 'scale'); }

  /** The item in the units its symbol is drawn in: drawn larger by scaleOf, it has the length that was set. */
  export function unscaled(item: Item): Item {
    const s = scaleOf(item), key = item.type === 'cylinder' ? 'stroke' : lengthKey(item.type);
    return s === 1 ? item : { ...item, props: { ...item.props, scale: 100, ...(key ? { [key]: numberOf(item, key) / s } : {}) } };
  }

  /** The length a symbol of any size needs, '' = none: a slide of 300 % does not fit on the shortest axis. */
  export function lengthKey(type: string): string { return type === 'mixer' ? 'height' : ['servo', 'number', 'pipeEnd'].indexOf(type) >= 0 ? 'width' : ''; }
  export function leastLength(type: string, percent: number): number {
    return (specOf(type)?.fields.find(f => f.key === lengthKey(type))?.min || 0) * Math.max(1, percent / 100);
  }
  function fitLength(item: Item): void {
    const key = lengthKey(item.type);
    if (key) item.props[key] = Math.max(numberOf(item, key), leastLength(item.type, scaleOf(item) * 100));
  }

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
  export function travelOf(item: Item): number {
    const s = scaleOf(item);
    return s !== 1 ? travelOf(unscaled(item)) * s : item.type === 'cylinder' ? numberOf(item, 'stroke') : item.type === 'servo' ? Math.max(0, numberOf(item, 'width') - 32) : 0;
  }

  /** From the start of a servo axis to the middle of its slide, when that stands at the start. */
  export const SLIDE_AT = 16;
  /** How many times longer a rail that ends at the slide gets when the slide has gone `dx`, in the units of the symbol. */
  export function railReach(dx: number): number { return 1 + dx / SLIDE_AT; }

  /** Where things are fixed to an item, along its own axis: the end of a rod, the slide of a servo. */
  function carrySpot(item: Item): number {
    const s = scaleOf(item);
    return s !== 1 ? carrySpot(unscaled(item)) * s : item.type === 'cylinder' ? cylinderHalf(item) + 18 : item.type === 'servo' ? SLIDE_AT - numberOf(item, 'width') / 2 : 0;
  }

  /** Where on the screen to put what the item is to carry: the end of a rod or arm, the slide of a servo, between the jaws. Null = no spot of its own. */
  export function mountOf(item: Item): Point | null {
    const at = item.type === 'cylinder' || item.type === 'servo' ? carrySpot(item) : item.type === 'rotary' || item.type === 'gripper' ? 28 * scaleOf(item) : null;
    if (at === null) return null;
    const a = item.angle * Math.PI / 180;
    return { x: hundredth(item.x + at * Math.cos(a)), y: hundredth(item.y + at * Math.sin(a)) };
  }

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

  /** Length of the small scale under a number, in the units of the symbol: give it the unscaled item. */
  export function scaleWidth(item: Item): number { return Math.min(80, numberOf(item, 'width') - 10); }

  /** The symbol without its label, in the item's own axes. */
  export function boxOf(item: Item): Box {
    const s = scaleOf(item);
    if (s !== 1) { const b = boxOf(unscaled(item)); return { x: b.x * s, y: b.y * s, w: b.w * s, h: b.h * s }; }
    const w = numberOf(item, 'width'), h = heightOf(item);
    switch (item.type) {
      case 'cylinder': return { x: -cylinderHalf(item) - 5, y: -17, w: numberOf(item, 'stroke') + 48, h: hasSensors(item) ? 45 : 34 };
      case 'servo': return { x: -w / 2 - 24, y: -19, w: w + 30, h: 38 };
      case 'rotary': return { x: -30, y: -30, w: 60, h: 60 };
      case 'gripper': return { x: -4, y: -22, w: 48, h: 44 };
      case 'table': return { x: -w / 2 - 12, y: -w / 2 - 12, w: w + 24, h: w + 24 };
      case 'robot': return { x: -26, y: -40, w: 64, h: 64 };
      case 'lamp': return { x: -50, y: -20, w: 100, h: 58 };
      case 'number': return { x: -w / 2, y: -24, w, h: 48 };
      case 'step': return { x: -4, y: -16, w: 350, h: 42 };
      case 'pump': return { x: -22, y: -22, w: 44, h: 44 };
      case 'valve': return { x: -22, y: -32, w: 44, h: 46 };
      case 'mixer': return { x: -30, y: -16, w: 60, h: h + 27 };
      case 'pipeEnd': return { x: -w / 2, y: -16, w, h: 32 };
      case 'pipe': return { x: 0, y: 0, w: 0, h: 0 };
      case 'text': {
        const size = numberOf(item, 'size');
        return { x: -4, y: -size, w: Math.max(20, textOf(item, 'text').length * size * 0.6) + 8, h: size * 1.5 };
      }
      case 'rect': case 'picture': case 'tank': case 'group': return { x: -w / 2, y: -h / 2, w, h };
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
    const placed = items.filter(i => !isPipe(i));
    if (!placed.length) return items;
    shift(placed, around(placed));
    placed.filter(i => !i.parentId).forEach(item => keepInside(clusterOf(placed, item)));
    return items;
  }

  function keepLabelInside(item: Item): void {
    if (!hasLabel(item)) return;
    // Only a label that is outside is set: adding and subtracting x would change the last digits of any other.
    const x = item.x + numberOf(item, 'labelX'), y = item.y + numberOf(item, 'labelY'), toX = clamp(x, 0, FRAME.w - LABEL_W), toY = clamp(y, 0, FRAME.h - LABEL_H);
    if (Math.abs(toX - x) > 0.001) item.props.labelX = hundredth(toX - item.x);
    if (Math.abs(toY - y) > 0.001) item.props.labelY = hundredth(toY - item.y);
  }

  /** The size of the symbol was changed from `before`: a label beside it keeps its distance to that side. */
  function keepLabelBeside(item: Item, before: Box): void {
    if (!hasLabel(item)) return;
    // A label set to its default lies a little over the box of its symbol.
    const now = bareExtentOf(item), x = item.x + numberOf(item, 'labelX'), y = item.y + numberOf(item, 'labelY'), near = 6;
    const move = (key: 'labelX' | 'labelY', by: number): void => { item.props[key] = hundredth(numberOf(item, key) + by); };
    if (y >= before.y + before.h - near) move('labelY', now.y + now.h - before.y - before.h);
    else if (y + LABEL_H <= before.y + near) move('labelY', now.y - before.y);
    else if (x >= before.x + before.w - near) move('labelX', now.x + now.w - before.x - before.w);
    else if (x + LABEL_W <= before.x + near) move('labelX', now.x - before.x);
  }

  function overlap(a: Box, b: Box): boolean { return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h; }

  const isGround = (item: Item): boolean => item.type === 'rect' || item.type === 'picture' || isGroup(item);
  /** Places taken by items. Blocks, pictures and groups do not count: they are backgrounds, things stand on them. */
  function takenBy(items: Item[]): Box[] { return items.filter(i => !isGround(i) && !isPipe(i)).map(extentOf); }
  function isFree(box: Box, taken: Box[]): boolean {
    return box.x >= 0 && box.y >= 0 && box.x + box.w <= FRAME.w && box.y + box.h <= FRAME.h
      && !taken.some(b => overlap(box, b));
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
    if (item.type === 'cylinder') return { x: carrySpot(item), y: 0 };
    if (['servo', 'table', 'number', 'pipeEnd'].indexOf(item.type) >= 0) return { x: numberOf(item, 'width') / 2, y: 0 };
    if (item.type === 'mixer') return { x: 0, y: heightOf(item) };
    return isGround(item) || item.type === 'tank' ? { x: numberOf(item, 'width') / 2, y: heightOf(item) / 2 } : null;
  }

  /** The handle dragged to x, y (the item's own axes); the middle of the item stays where it is. */
  export function resizeItem(item: Item, x: number, y: number, grid: boolean, group: Item[] = [item]): void {
    if (item.type === 'cylinder') { setField(item, 'stroke', snap((Math.abs(x) - 18 * scaleOf(item)) * 2 - 20 * scaleOf(item), grid), group); return; }
    if (!handleOf(item)) return;
    if (item.type === 'mixer') { setField(item, 'height', snap(Math.max(0, y), grid), group); return; }
    // Whichever side the pointer pulls further out decides.
    if (item.type === 'picture') { setField(item, 'width', snap(Math.max(Math.abs(x), Math.abs(y) / numberOf(item, 'ratio')) * 2, grid), group); return; }
    setField(item, 'width', snap(Math.abs(x) * 2, grid), group);
    if (item.type === 'rect' || item.type === 'tank' || isGroup(item)) setField(item, 'height', snap(Math.abs(y) * 2, grid), group);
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

  /** Symbol for a struct: a robot by its name, else by its signals (LSH + LSL, ZSO or ZSC, INP or PointNo), else by its name. */
  export function symbolFor(format: string, signals: string[]): string {
    const last = new Set(signals.map(s => s.slice(s.lastIndexOf('.') + 1).toUpperCase()));
    if (/robot/i.test(format)) return 'robot';
    if (last.has('LSH') && last.has('LSL')) return 'cylinder';
    if (last.has('ZSO') || last.has('ZSC')) return 'valve';
    if (last.has('INP') || last.has('POINTNO')) return 'servo';
    if (/pump|bơm|(^|_)bom(_|\d|$)/i.test(format)) return 'pump';
    if (/mixer|agitat|stirr|khuấy/i.test(format)) return 'mixer';
    if (/valve|(^|_)van(_|\d|$)/i.test(format)) return 'valve';
    if (/servo|robo/i.test(format)) return 'servo';
    return /cyl/i.test(format) ? 'cylinder' : '';
  }

  const isBool = (type: string | undefined): boolean => /^bool$/i.test(String(type || 'Bool').trim());
  const isNumber = (type: string | undefined): boolean => /^(u?(s|d|l)?int|word|dword|real|lreal|float|byte)\b/i.test(String(type || '').trim());

  /**
   * What the items can be bound to: struct variables as devices, and every Bool / number as "Name" or "Name.Signal".
   * `chosen`: the symbol the device library names for a struct; one that is not known here counts as none.
   */
  export function catalog(entries: CatalogEntry[], chosen: (format: string) => string = () => ''): Catalog {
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
      const symbol = chosen(entry.format);
      out.devices.push({ label, format: entry.format, comment: entry.comment || '', symbol: specOf(symbol)?.source === 'device' ? symbol : symbolFor(entry.format, signals.map(s => s.name)),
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

  /** False when the item names a variable the project does not have. */
  export function isKnown(item: Item, known: Catalog): boolean {
    const source = specOf(item.type)?.source;
    return !item.variable || !source || (source === 'device' ? !!deviceOf(item, known) : known.tags.some(t => sameName(item.variable, t.name)));
  }

  /** Devices with a known symbol that are not on the screen yet. */
  export function missingDevices(screen: Screen, known: Catalog): Device[] {
    return known.devices.filter(d => d.symbol && !screen.items.some(i => specOf(i.type)?.source === 'device' && sameName(i.variable, d.label)));
  }

  /** Puts the missing devices in the free places of the frame, row by row; stops when it is full. Returns how many were added. */
  export function addMissing(screen: Screen, known: Catalog): number {
    const columns = 6, stepX = 200, stepY = 120, places = columns * 6, list = missingDevices(screen, known);
    // Not into a group: the user says what belongs to it.
    const taken = takenBy(screen.items).concat(screen.items.filter(isGroup).map(extentOf));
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
