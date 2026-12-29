// AI clients and the monitoring screens (docs/DESIGN_MCP.md, section 8). Pure logic, no DOM. First what the tools
// get_monitor_symbols and get_monitor_screens answer: that of the first comes from SPECS alone and holds nothing of the
// project; in the second every text goes through the sanitizer. Then the operations of an edit-monitor-screen proposal,
// worked out on a copy of the screens: mcp-monitor.ts shows the result and writes it when the user presses Apply.
namespace GrafcetStudioAIMonitorScreen {
  const M = GrafcetStudioMonitorScreen;
  type Item = GrafcetStudioMonitorScreen.Item;
  type Screen = GrafcetStudioMonitorScreen.Screen;
  type Json = Record<string, unknown>;

  /** Kinds an add operation cannot make, and what to do instead. */
  export const NOT_ADDED: Record<string, string> = {
    picture: 'Only the user can add a picture (it needs a file). One that is there can be moved, resized and restyled.',
    pipe: 'A pipe is made by joining two ports, not by placing it.'
  };

  const LAYOUT_RULES = [
    'Every screen is a fixed frame of 1280 x 720 units, origin top left, y downwards. Everything must lie inside it: symbol, label and the way of a cylinder rod.',
    'x and y are the origin of the symbol on the screen; "box" shows how the symbol lies around it. An angle is in degrees, clockwise, and turns the symbol about its origin. Use multiples of 5.',
    'Places are those with every axis at its start, also for an item that is carried by another one: they are never relative to the carrier.',
    'Leave room for labels (142 x 64) and for the travel of cylinders. "box" includes both.',
    'A label does not turn with its symbol. For a cylinder or servo turned by 90 or 270 degrees move labelX / labelY beside it, or the label lies on the symbol.',
    '"scale" (percent) draws a symbol larger or smaller. A length that is set (stroke, width, height) stays as it is, and so does the label: move labelX / labelY out for a larger symbol.',
    'Put an item that is carried by an axis at the "mount" of that axis, and name the axis as its carrier. Then it goes along when the axis moves.',
    'Items later in the list are drawn on top. A background block comes before the devices that stand on it. A rect with shade "0" and pipes always lie under the devices.',
    'A group is a named frame around the devices of one station; the user can fold it to one line. Name it as the carrier of what stands in it (not of what an axis carries). Lying in the frame is not enough. A group stands on its own and does not turn.',
    'hideInView hides a symbol while viewing until it has an alarm. Set it only when the user asks for it.',
    'ISA-101: red and yellow are for alarms only, so use the lamp meanings "warn" and "err" for nothing else. Group devices by station, let the flow go from left to right, and do not crowd the screen. A large machine gets one screen per station.',
    'Use only variables that exist in the project (get_monitor_screens, list_variables), by name and never by PLC address. If one is missing, ask the user.'
  ];

  const rounded = (value: number): number => Math.round(value * 100) / 100;
  const boxed = (b: GrafcetStudioMonitorScreen.Box): Json => ({ x: rounded(b.x), y: rounded(b.y), w: rounded(b.w), h: rounded(b.h) });
  /** Settings an AI client may see and set: not the id of a picture, nor what the app keeps for itself. */
  export function openFields(type: string): GrafcetStudioMonitorScreen.Field[] { return (M.specOf(type)?.fields || []).filter(f => !f.hidden && f.kind !== 'picture'); }

  // ---- get_monitor_symbols -------------------------------------------------------------------------------

  const KINDS: Record<string, string> = { flag: 'boolean', text: 'string', flow: 'diagram id from list_diagrams', signal: 'name of a signal of the device, "" = found by its name' };

  function fieldInfo(field: GrafcetStudioMonitorScreen.Field): Json {
    const info: Json = { key: field.key, label: field.label, type: KINDS[field.kind] || (field.whole ? 'integer' : field.kind), default: field.def };
    if (field.min !== undefined) info.min = field.min;
    if (field.max !== undefined) info.max = field.max;
    if (field.optional) info.nullable = true;
    if (field.choices) info.choices = field.choices.map(([value, label]) => ({ value, label }));
    return info;
  }

  function symbolInfo(type: string): Json {
    const spec = M.SPECS[type], item: Item = { id: '', type, x: 0, y: 0, angle: 0, props: {} };
    spec.fields.forEach(f => { item.props[f.key] = f.def; });
    const info: Json = { type, name: spec.name };
    if (NOT_ADDED[type]) info.cannotAdd = NOT_ADDED[type];
    if (spec.source) info.variable = spec.source;
    if (spec.source === 'device') info.deviceSymbol = M.kindOf(type);
    if (spec.sourceLabel) info.variableMeans = spec.sourceLabel;
    if (M.isPipe(item)) return info;
    info.carries = !!spec.carries;
    if (M.moves(item)) info.moves = true;
    info.box = boxed(M.extentOf(item));
    if (M.hasLabel(item)) info.symbolBox = boxed(M.bareExtentOf(item));
    const mount = M.mountOf(item), ports = M.portsOf(item);
    if (mount) info.mount = mount;
    if (ports.length) info.ports = ports.map(p => ({ name: p.name, x: rounded(p.x), y: rounded(p.y) }));
    info.props = openFields(type).map(fieldInfo);
    return info;
  }

  export function symbols(): Json {
    return {
      frame: { w: M.FRAME.w, h: M.FRAME.h }, maxItems: M.MAX_ITEMS, grid: M.GRID, label: { w: M.LABEL_W, h: M.LABEL_H },
      notes: 'variable: what the symbol shows. device = a struct variable whose suggested symbol is deviceSymbol; bool / number = a variable of that type, or one signal of a device as "Name.Signal". '
        + 'box: what the symbol takes around its origin at its default size, with label and rod travel; symbolBox: the same without the label. '
        + 'mount: where to put an item it carries. ports: ends for pipes, named as they lie at angle 0. A box, mount or port changes with the settings and the angle.',
      symbols: Object.keys(M.SPECS).map(symbolInfo),
      layoutRules: LAYOUT_RULES
    };
  }

  // ---- get_monitor_screens -------------------------------------------------------------------------------

  /** Copies a text that may leave the app; one that may not is named in `withheld`, so it is not taken for an empty one. */
  function share(target: Json, key: string, value: unknown, withheld: string[], as = key): void {
    const text = String(value ?? '').trim(), safe = GrafcetStudioAISanitizer.safeText(text);
    if (safe !== undefined) target[key] = safe;
    else if (text) withheld.push(as);
  }

  /** Changes whenever anything on the screen changes. Not a secret: it only tells two states of one screen apart. */
  export function revisionOf(screen: Screen): string {
    const text = JSON.stringify(screen);
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  }

  export function findScreen(all: Screen[], idOrName: string): Screen {
    const byId = all.find(s => s.id === idOrName), byName = all.filter(s => s.name.toLowerCase() === idOrName.toLowerCase());
    if (byId) return byId;
    if (byName.length === 1) return byName[0];
    throw new Error(byName.length ? 'More than one screen is named "' + idOrName + '". Use its id from get_monitor_screens.' : 'No monitoring screen with id or name "' + idOrName + '". Call get_monitor_screens without screenId to get the ids.');
  }

  const portName = (items: Item[], end: GrafcetStudioMonitorScreen.PipeEnd): Json => {
    const item = items.find(i => i.id === end.itemId), port = item && M.portsOf(item)[end.port];
    return { item: end.itemId, port: port ? port.name : end.port };
  };

  function itemInfo(item: Item, screen: Screen, catalog: GrafcetStudioMonitorScreen.Catalog): Json {
    if (M.isPipe(item)) return { id: item.id, type: item.type, from: portName(screen.items, M.endOf(item, 'from')), to: portName(screen.items, M.endOf(item, 'to')) };
    const withheld: string[] = [], info: Json = { id: item.id };
    share(info, 'type', item.type, withheld);
    Object.assign(info, { x: item.x, y: item.y, angle: item.angle });
    share(info, 'variable', item.variable, withheld);
    if (!M.isKnown(item, catalog)) info.variableMissing = true;
    if (item.parentId) info.carrier = item.parentId;
    if (M.specOf(item.type)) {
      const props: Json = {};
      openFields(item.type).forEach(f => {
        const value = item.props[f.key];
        if (typeof value !== 'string' || value === '') props[f.key] = value; else share(props, f.key, value, withheld, 'props.' + f.key);
      });
      info.props = props;
      if (item.type === 'picture') info.hasImage = !!item.props.image;
    } else info.unknownType = true;
    info.box = boxed(M.extentOf(item));
    const mount = M.mountOf(item);
    if (mount) info.mount = mount;
    if (withheld.length) info.withheld = withheld;
    return info;
  }

  /**
   * `raw`: the screens as the project has them; they are not changed, and no empty first screen is made. `libraryRead`
   * false: Devices.json was not there, so the symbols are guesses from the names alone.
   */
  export function screens(raw: unknown, catalog: GrafcetStudioMonitorScreen.Catalog, screenId: string, libraryRead: boolean): Json {
    const all = M.normalizeScreens(raw);
    if (screenId) {
      const screen = findScreen(all, screenId), withheld: string[] = [], out: Json = { id: screen.id };
      share(out, 'name', screen.name, withheld);
      Object.assign(out, { revision: revisionOf(screen), room: M.room(screen), items: screen.items.map(i => itemInfo(i, screen, catalog)) });
      if (withheld.length) out.withheld = withheld;
      return out;
    }
    const on = new Map<string, string[]>();
    all.forEach(s => s.items.forEach(i => {
      if (!i.variable || M.specOf(i.type)?.source !== 'device') return;
      const key = i.variable.toLowerCase(), ids = on.get(key) || [];
      if (ids.indexOf(s.id) < 0) on.set(key, ids.concat(s.id));
    }));
    const devices: Json[] = [], unrecognized: Json[] = [];
    let hidden = 0;
    catalog.devices.forEach(d => {
      const withheld: string[] = [], info: Json = {};
      share(info, 'variable', d.label, withheld);
      // Without its name it cannot be put on a screen.
      if (!info.variable) { hidden++; return; }
      share(info, 'format', d.format, withheld);
      if (d.symbol) {
        share(info, 'comment', d.comment, withheld);
        Object.assign(info, { symbol: d.symbol, onScreens: on.get(d.label.toLowerCase()) || [] });
      }
      if (withheld.length) info.withheld = withheld;
      (d.symbol ? devices : unrecognized).push(info);
    });
    const out: Json = {
      screens: all.map(s => { const withheld: string[] = [], info: Json = { id: s.id }; share(info, 'name', s.name, withheld); Object.assign(info, { items: s.items.length, room: M.room(s) }); if (withheld.length) info.withheld = withheld; return info; }),
      devices, unrecognized,
      notes: 'onScreens: ids of the screens a device is on. unrecognized: struct variables the app has no symbol for (the user can set one in Device Library, tab Monitor).'
    };
    if (hidden) out.withheldDevices = hidden;
    if (!libraryRead) out.warning = 'The device library could not be read: the symbols are suggested from struct and signal names only.';
    return out;
  }

  // ---- edit-monitor-screen: changing a screen ------------------------------------------------------------

  type Data = GrafcetStudioAIContracts.EditMonitorScreenProposalData;
  type Field = GrafcetStudioMonitorScreen.Field;

  export interface Project {
    catalog: GrafcetStudioMonitorScreen.Catalog;
    diagramIds: string[];
    /** Ids of what is new come from this and the number of the operation: preview and Apply make the same screen. */
    seed: string;
  }

  /** An operation list worked out on a copy of the screens. With errors nothing of it may be used. */
  export interface Outcome {
    errors: string[];
    /** For the AI client: items it did not touch are named by id and kind only. */
    warnings: string[];
    /** The same for the user, by name. */
    notes: string[];
    overlaps: Json[];
    /** Every screen of the project afterwards, normalized. */
    screens: Screen[];
    /** The changed one, and as it was; no `before` for a new screen. */
    screen: Screen;
    before: Screen | null;
    /** ref -> id of the items made. */
    created: Record<string, string>;
    added: string[];
    changed: string[];
    removed: Item[];
    /** Pipes that went with a removed item without being named. */
    alsoRemoved: string[];
    /** Items that were there and that the operations name: one of them changed in the meantime means a conflict. */
    used: string[];
  }

  const OP_KEYS: Record<string, string[]> = {
    add: ['ref', 'type', 'x', 'y', 'angle', 'variable', 'carrier', 'props'], update: ['id', 'x', 'y', 'angle', 'variable', 'carrier', 'props'],
    remove: ['id'], connect: ['from', 'to'], order: ['id', 'to']
  };
  const ORDERS = ['front', 'forward', 'backward', 'back'];
  /** Overlaps smaller than this are not worth a word: default labels touch their symbol by 2. */
  const TOUCH = 5;
  const MAX_OVERLAPS = 50;

  const isRecord = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
  const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
  const quote = (value: unknown): string => '"' + String(value) + '"';
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const list = (names: string[]): string => (names.length ? names.join(', ') : 'none');

  /** The name as the project writes it, or why this kind cannot show it. */
  function variableFor(type: string, name: string, catalog: GrafcetStudioMonitorScreen.Catalog): { name?: string; problem?: string } {
    const source = M.specOf(type)?.source, key = name.toLowerCase();
    const device = catalog.devices.find(d => d.label.toLowerCase() === key), tag = catalog.tags.find(t => t.name.toLowerCase() === key);
    if (!source) return { problem: 'a ' + type + ' shows no variable' };
    if (!device && !tag) return { problem: 'the project has no variable ' + quote(name) + ' (see get_monitor_screens and list_variables)' };
    if (source === 'device') {
      if (!device) return { problem: quote(name) + ' is a single value, but a ' + type + ' shows a device (a struct variable)' };
      if (device.symbol && M.kindOf(device.symbol) !== M.kindOf(type)) return { problem: quote(name) + ' is a ' + device.symbol + ', not a ' + M.kindOf(type) };
      return { name: device.label };
    }
    if (!tag) return { problem: quote(name) + ' is a device; a ' + type + ' shows one value: name a signal of it as ' + quote(name + '.Signal') };
    return tag.bool === (source === 'bool') ? { name: tag.name } : { problem: quote(name) + (tag.bool ? ' is a Bool, but a ' + type + ' shows a number' : ' is a number, but a ' + type + ' takes a Bool') };
  }

  /** '' = the client has read the screen as it is now. Checked when a proposal comes in; Apply compares the items (conflicts). */
  export function revisionProblem(raw: unknown, data: Data): string {
    if (data.newScreen) return '';
    try {
      const screen = findScreen(M.normalizeScreens(raw), String(data.screenId));
      return revisionOf(screen) === data.revision ? '' : 'The screen is not at revision ' + quote(data.revision) + ' (any more). Call get_monitor_screens with this screenId, then propose the change again with the revision it returns.';
    } catch (error) { return (error as Error).message; }
  }

  /** Runs the operations one after the other on a copy; every problem is told at once. */
  export function applyOperations(raw: unknown, data: Data, project: Project): Outcome {
    const screens = copy(M.normalizeScreens(raw)), errors: string[] = [];
    const out: Outcome = { errors, warnings: [], notes: [], overlaps: [], screens, screen: { id: 'ms-' + project.seed, name: '', items: [] }, before: null, created: {}, added: [], changed: [], removed: [], alsoRemoved: [], used: [] };
    if (data.newScreen) {
      out.screen.name = data.newScreen.name.trim();
      if (screens.some(s => s.name.toLowerCase() === out.screen.name.toLowerCase())) errors.push('There is a screen named ' + quote(out.screen.name) + ' already. Give another name, or change that one with screenId and revision.');
      screens.push(out.screen);
    } else {
      try { out.screen = findScreen(screens, String(data.screenId)); } catch (error) { errors.push((error as Error).message); return out; }
      out.before = copy(out.screen);
    }
    const screen = out.screen, before = new Map((out.before?.items || []).map(i => [i.id, i] as [string, Item]));
    /** Refs whose add was refused: what names them is not told again. */
    const failed = new Set<string>(), refs = new Map<string, string>(), refOf = new Map<string, string>();
    /** Last operation that moved an item, for the message when it lies outside. */
    const movedBy = new Map<string, string>();
    const isRef = (name: string): boolean => refs.has(name) || failed.has(name);

    data.operations.forEach((op, index) => {
      const kind = String(op.op), problems: string[] = [];
      const naming = op.ref ?? op.id, title = `operations[${index}] (${kind}${typeof naming === 'string' ? ' ' + quote(naming) : ''})`;
      const problem = (text: string): void => { problems.push(text); errors.push(title + ': ' + text + '.'); };
      if (!Object.prototype.hasOwnProperty.call(OP_KEYS, kind)) { errors.push(`operations[${index}]: op must be one of ${Object.keys(OP_KEYS).join(', ')}.`); return; }
      const extra = Object.keys(op).filter(key => key !== 'op' && OP_KEYS[kind].indexOf(key) < 0);
      if (extra.length) problem('unknown field ' + extra.map(quote).join(', ') + '; ' + kind + ' takes ' + OP_KEYS[kind].join(', '));
      let skip = false;
      /** An item by id or ref. Undefined = told already, or its add was refused. */
      const find = (value: unknown, where: string): Item | undefined => {
        if (!isText(value)) { problem(where + ' must be an id or a ref'); return undefined; }
        if (failed.has(value)) { skip = true; return undefined; }
        const id = refs.get(value) || value, item = screen.items.find(i => i.id === id);
        if (!item) { problem(where + ' ' + quote(value) + (before.has(id) || refs.has(value) ? ' was removed by an operation before' : ' is not on this screen (a ref counts from the operation after its add)')); return undefined; }
        if (before.has(id) && out.used.indexOf(id) < 0) out.used.push(id);
        return item;
      };
      const number = (key: 'x' | 'y' | 'angle', required: boolean): void => {
        if (op[key] === undefined && !required) return;
        if (typeof op[key] !== 'number' || !Number.isFinite(op[key])) problem(key + ' must be a number');
      };
      /** Checks angle, place, settings and variable for an item of this kind; the name of the variable as the project writes it. */
      const settings = (type: string, item?: Item): string | undefined => {
        number('x', !item); number('y', !item); number('angle', false);
        if (type === 'group' && op.angle) problem('a group does not turn');
        let name: string | undefined;
        if (op.variable !== undefined) {
          if (typeof op.variable !== 'string') problem('variable must be a string');
          else if (!op.variable.trim()) name = '';
          else {
            const found = variableFor(type, op.variable.trim(), project.catalog);
            if (found.problem) problem(found.problem); else name = found.name;
          }
        }
        const fields = new Map(openFields(type).map(f => [f.key, f] as [string, Field]));
        const shown = name !== undefined ? name : item?.variable || '', device = project.catalog.devices.find(d => d.label.toLowerCase() === shown.toLowerCase());
        if (op.props !== undefined && !isRecord(op.props)) problem('props must be an object');
        const props = isRecord(op.props) ? op.props : {};
        Object.keys(props).forEach(key => {
          const field = fields.get(key), value = props[key];
          if (!field) { problem(`props.${key} is not a setting of ${type}; it has ${list(Array.from(fields.keys()))}`); return; }
          const wrong = M.valueProblem(field, value);
          if (wrong) problem(`props.${key} ${wrong}`);
          else if (field.kind === 'flow' && value !== '' && project.diagramIds.indexOf(String(value)) < 0) problem(`props.${key}: no diagram with id ${quote(value)} (see list_diagrams)`);
        });
        // Signals belong to the device: a new device can leave the ones chosen before without a meaning.
        fields.forEach(field => {
          const value = props[field.key] !== undefined ? props[field.key] : item?.props[field.key];
          if (field.kind !== 'signal' || typeof value !== 'string' || !value || (props[field.key] === undefined && name === undefined)) return;
          if (!device) { if (props[field.key] !== undefined) problem(`props.${field.key}: give the variable of the device first`); return; }
          if (!device.signals.some(s => s.name === value)) problem(`props.${field.key}: ${quote(shown)} has no signal ${props[field.key] === undefined ? 'with the name set before; set it again or to ""' : quote(value)}`);
        });
        const length = M.lengthKey(type);
        if (fields.has('scale') && length && (typeof props.scale === 'number' || typeof props[length] === 'number')) {
          const valueOf = (key: string): number => Number(props[key] ?? item?.props[key] ?? fields.get(key)?.def), least = M.leastLength(type, valueOf('scale'));
          if (valueOf(length) < least) problem(`props.${length} must be at least ${rounded(least)} at scale ${valueOf('scale')}`);
        }
        if (item && type === 'picture' && typeof props.width === 'number') {
          const trial = copy(item);
          M.changeField(trial, 'width', props.width);
          if (Math.abs(M.numberOf(trial, 'width') - props.width) > 0.01) problem('props.width: this picture can only be ' + (M.numberOf(trial, 'width') < props.width ? 'up to ' : 'from ') + M.numberOf(trial, 'width') + ' wide');
        }
        return name;
      };
      const carrierFor = (item: Item): Item | null | undefined => {
        if (op.carrier === undefined) return undefined;
        if (op.carrier === '') return null;
        const carrier = find(op.carrier, 'carrier');
        if (!carrier) return undefined;
        if (M.isGroup(item)) problem('a group stands on its own, nothing carries it');
        else if (!M.canCarry(carrier.type)) problem('a ' + carrier.type + ' cannot carry anything');
        else if (M.clusterOf(screen.items, item).indexOf(carrier) >= 0) problem(quote(op.carrier) + ' is carried by this item itself');
        else return carrier;
        return undefined;
      };
      /** Everything was checked: changes the item, and moves what it carries along. */
      const change = (item: Item, name: string | undefined, carrier: Item | null | undefined): void => {
        const group = M.clusterOf(screen.items, item), props = isRecord(op.props) ? op.props : {};
        if (name !== undefined) M.changeField(item, 'variable', name, group);
        Object.keys(props).forEach(key => M.changeField(item, key, props[key], group));
        (['angle', 'x', 'y'] as const).forEach(key => { if (op[key] !== undefined) M.changeField(item, key, op[key], group); });
        if (carrier) item.parentId = carrier.id; else if (carrier === null) delete item.parentId;
        group.forEach(i => movedBy.set(i.id, title));
      };

      if (kind === 'add') {
        const ref = op.ref, type = String(op.type);
        const refuse = (): void => { if (isText(ref) && !refs.has(ref)) failed.add(ref); };
        if (!isText(ref)) problem('ref must be a name of your own for the item, such as "cyl1"');
        else if (isRef(ref)) problem('the ref ' + quote(ref) + ' is used twice');
        else if (before.has(ref)) problem('the ref ' + quote(ref) + ' is the id of an item that is there already');
        if (typeof op.type !== 'string' || !M.specOf(type)) { problem('type ' + (op.type === undefined ? 'is missing' : quote(op.type) + ' does not exist') + '; use one of ' + M.TYPES.filter(t => !NOT_ADDED[t]).join(', ')); refuse(); return; }
        if (NOT_ADDED[type]) { problem(NOT_ADDED[type].replace(/\.$/, '') + (type === 'pipe' ? ': use op "connect"' : '')); refuse(); return; }
        const name = settings(type), item = M.itemOf(project.seed + '-' + index, type, Number(op.x), Number(op.y)), carrier = carrierFor(item);
        if (problems.length || skip) { refuse(); return; }
        screen.items.push(item);
        change(item, name, carrier);
        refs.set(String(ref), item.id);
        refOf.set(item.id, String(ref));
        out.created[String(ref)] = item.id;
        return;
      }
      if (kind === 'connect') {
        const end = (key: 'from' | 'to'): GrafcetStudioMonitorScreen.PipeEnd | undefined => {
          const value = op[key];
          if (!isRecord(value)) { problem(key + ' must be { item, port }'); return undefined; }
          const item = find(value.item, key + '.item');
          if (!item) return undefined;
          const ports = M.portsOf(item), port = ports.findIndex(p => p.name === value.port);
          if (!ports.length) problem(`${key}: a ${item.type} has no ports`);
          else if (port < 0) problem(`${key}.port must be one of ${ports.map(p => quote(p.name)).join(', ')}`);
          return port < 0 ? undefined : { itemId: item.id, port };
        };
        const from = end('from'), to = end('to');
        if (!from || !to || problems.length || skip) return;
        if (from.itemId === to.itemId) problem('from and to must be two different items');
        else if (M.joined(screen.items, from, to)) problem('these two ports are joined already');
        else screen.items.push(M.pipeOf(project.seed + '-' + index, from, to));
        return;
      }
      const item = find(op.id, 'id');
      if (!item) return;
      if (kind === 'update') {
        const given = OP_KEYS.update.filter(key => key !== 'id' && op[key] !== undefined && !(key === 'props' && isRecord(op.props) && !Object.keys(op.props).length));
        if (M.isPipe(item)) { problem('a pipe has nothing to update; remove it and connect the ports again'); return; }
        if (!given.length) { problem('give at least one of ' + OP_KEYS.update.slice(1).join(', ')); return; }
        const name = settings(item.type, item), carrier = carrierFor(item);
        if (!problems.length && !skip) change(item, name, carrier);
      } else if (kind === 'remove') {
        if (problems.length) return;
        const pipes = M.pipesAt(screen.items, [item.id]);
        M.removeItem(screen, item.id);
        [item, ...pipes].forEach((gone, at) => { if (before.has(gone.id)) { out.removed.push(gone); if (at) out.alsoRemoved.push(gone.id); } });
        const ref = refOf.get(item.id);
        if (ref) delete out.created[ref];
      } else if (kind === 'order') {
        if (typeof op.to !== 'string' || ORDERS.indexOf(op.to) < 0) problem('to must be one of ' + ORDERS.map(quote).join(', '));
        else if (M.isPipe(item)) problem('pipes have no place in the drawing order');
        else if (!problems.length) M.orderItem(screen, item.id, op.to as GrafcetStudioMonitorScreen.Order);
      }
    });

    const limit = Math.max(M.MAX_ITEMS, before.size);
    if (screen.items.length > limit) errors.push(`The screen would have ${screen.items.length} items; it can have ${M.MAX_ITEMS}, pipes included. Use another screen for the rest.`);
    screen.items.filter(i => !M.isPipe(i)).forEach(item => {
      const old = before.get(item.id);
      if (old && same(M.extentOf(old), M.extentOf(item))) return;
      const text = outside(item);
      if (text) errors.push((movedBy.get(item.id) || 'The screen') + ': ' + (refOf.has(item.id) || out.used.indexOf(item.id) >= 0 ? '' : 'the item ' + quote(item.id) + ' it carries: ') + text + '.');
    });
    if (errors.length) return out;

    if (out.before && same(out.before, screen)) { errors.push('These operations change nothing on the screen.'); return out; }
    const clean = M.normalizeScreens(screens), at = screens.indexOf(screen), cleaned = clean[at];
    const touched = (i: Item): boolean => !before.has(i.id) || out.used.indexOf(i.id) >= 0;
    const altered = screen.items.filter(i => { const now = cleaned.items.find(j => j.id === i.id); return touched(i) && (!now || !close(i, now)); });
    if (altered.length) { altered.forEach(i => errors.push(`${movedBy.get(i.id) || quote(i.id)}: GrafcetStudio cannot keep this item as it was given. Read the screen again, or change its place or size.`)); return out; }
    out.screens = clean;
    out.screen = cleaned;
    out.added = cleaned.items.filter(i => !before.has(i.id)).map(i => i.id);
    out.changed = cleaned.items.filter(i => before.has(i.id) && !same(before.get(i.id), i)).map(i => i.id);
    data.operations.forEach(op => {
      const id = refs.get(String(op.id)) || String(op.id);
      if (op.op === 'order' && before.has(id) && cleaned.items.some(i => i.id === id) && out.changed.indexOf(id) < 0) out.changed.push(id);
    });
    warn(out, refOf, project.catalog);
    return out;
  }

  /** The same but for the last digits. */
  function close(a: Item, b: Item): boolean {
    const text = (item: Item): string => JSON.stringify(item, (_, value) => (typeof value === 'number' ? rounded(value) : value));
    return text(a) === text(b);
  }

  /** How far the item lies outside the frame, '' = it is inside. */
  function outside(item: Item): string {
    const past = (b: GrafcetStudioMonitorScreen.Box): string[] => ([[-b.x, 'left'], [-b.y, 'top'], [b.x + b.w - M.FRAME.w, 'right'], [b.y + b.h - M.FRAME.h, 'bottom']] as [number, string][])
      .filter(([by]) => by > 0.01).map(([by, edge]) => Math.ceil(by) + ' past the ' + edge + ' edge');
    const all = M.extentOf(item), edges = past(all), b = boxed(all);
    if (!edges.length) return '';
    return (past(M.bareExtentOf(item)).length ? 'it lies' : 'its label lies') + ' outside the frame, ' + edges.join(' and ') + ` (box x ${b.x}, y ${b.y}, w ${b.w}, h ${b.h}; the frame is ${M.FRAME.w} x ${M.FRAME.h})`;
  }

  // ---- Overlaps ------------------------------------------------------------------------------------------

  type Corners = GrafcetStudioMonitorScreen.Point[];
  interface Part { item: Item; part: 'symbol' | 'label'; corners: Corners; }

  function partsOf(item: Item): Part[] {
    const b = M.boxOf(item), a = item.angle * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
    if (item.type === 'cylinder') b.w += M.travelOf(item);
    const at = (x: number, y: number): GrafcetStudioMonitorScreen.Point => ({ x: item.x + x * cos - y * sin, y: item.y + x * sin + y * cos });
    const parts: Part[] = [{ item, part: 'symbol', corners: [at(b.x, b.y), at(b.x + b.w, b.y), at(b.x + b.w, b.y + b.h), at(b.x, b.y + b.h)] }];
    if (M.hasLabel(item)) {
      const x = item.x + M.numberOf(item, 'labelX'), y = item.y + M.numberOf(item, 'labelY');
      parts.push({ item, part: 'label', corners: [{ x, y }, { x: x + M.LABEL_W, y }, { x: x + M.LABEL_W, y: y + M.LABEL_H }, { x, y: y + M.LABEL_H }] });
    }
    return parts;
  }

  /** How far one box would have to move to be clear of the other, 0 = they do not touch. Boxes may be turned. */
  function depth(a: Corners, b: Corners): number {
    let least = Infinity;
    [a, b].forEach(box => [0, 1].forEach(side => {
      const dx = box[side + 1].x - box[side].x, dy = box[side + 1].y - box[side].y, length = Math.hypot(dx, dy) || 1;
      const along = (corners: Corners): number[] => corners.map(p => (p.x * dx + p.y * dy) / length), [p, q] = [along(a), along(b)];
      least = Math.min(least, Math.max(...p) - Math.min(...q), Math.max(...q) - Math.min(...p));
    }));
    return Math.max(0, least);
  }

  /** What the user should know about a result that can be applied. Only what the operations touched is looked at. */
  function warn(out: Outcome, refOf: Map<string, string>, catalog: GrafcetStudioMonitorScreen.Catalog): void {
    const items = out.screen.items.filter(i => !M.isPipe(i)), byId = new Map(items.map(i => [i.id, i] as [string, Item]));
    const touched = new Set(out.added.concat(out.changed)), ground = (i: Item): boolean => i.type === 'rect' || i.type === 'picture' || M.isGroup(i);
    // Not the group: what stands side by side in it can be in the way of each other.
    const above = (item: Item): Item[] => { const all: Item[] = []; for (let up = byId.get(item.parentId || ''); up && !M.isGroup(up) && all.indexOf(up) < 0; up = byId.get(up.parentId || '')) all.push(up); return all; };
    const root = (item: Item): Item => above(item).pop() || item;
    const nameForAi = (i: Item): string => (refOf.has(i.id) ? quote(refOf.get(i.id)) : quote(i.id) + ' (' + (M.specOf(i.type) ? i.type : 'unknown kind') + ')');
    const nameForUser = (i: Item): string => [M.specOf(i.type)?.name || i.type, i.variable || M.textOf(i, i.type === 'text' ? 'text' : 'label')].filter(Boolean).join(' ');
    const tell = (text: (name: (i: Item) => string) => string): void => { out.warnings.push(text(nameForAi)); out.notes.push(text(nameForUser)); };

    const parts = items.filter(i => !ground(i)).flatMap(partsOf);
    let more = 0;
    parts.forEach((a, n) => parts.slice(n + 1).forEach(b => {
      if (!touched.has(a.item.id) && !touched.has(b.item.id)) return;
      if (a.part === 'symbol' && b.part === 'symbol' && root(a.item) === root(b.item)) return;
      const by = depth(a.corners, b.corners);
      if (by < TOUCH) return;
      if (out.overlaps.length >= MAX_OVERLAPS) { more++; return; }
      const key = (p: Part): Json => ({ ...(refOf.has(p.item.id) ? { ref: refOf.get(p.item.id) } : { id: p.item.id }), part: p.part });
      out.overlaps.push({ a: key(a), b: key(b), by: rounded(by) });
      tell(name => (a.item === b.item ? `The label of ${name(a.item)} lies on its own symbol` : `The ${a.part} of ${name(a.item)} overlaps the ${b.part} of ${name(b.item)}`) + ` by ${Math.ceil(by)}.`);
    }));
    if (more) tell(() => `${more} more overlaps are not listed.`);

    // Blocks and pictures are backgrounds, but one drawn later hides what it lies on.
    const layers = M.layersOf(out.screen.items), below = M.carriedBy(out.screen.items), drawn: Item[] = [];
    const draw = (item: Item): void => { drawn.push(item); (below.get(item.id) || []).forEach(draw); };
    layers.under.concat(layers.above).forEach(draw);
    drawn.forEach((cover, n) => {
      if (!ground(cover) || M.isGroup(cover) || (cover.type === 'rect' && M.textOf(cover, 'shade') === '0')) return;
      drawn.slice(0, n).forEach(item => {
        if (ground(item) || (!touched.has(cover.id) && !touched.has(item.id)) || above(cover).indexOf(item) >= 0) return;
        if (depth(partsOf(cover)[0].corners, partsOf(item)[0].corners) >= TOUCH) tell(name => `${name(cover)} is drawn on top of ${name(item)} and hides it. Use order "back" for it.`);
      });
    });

    const shown = new Map<string, Item[]>(), told = new Set<string>();
    items.forEach(i => { if (i.variable && M.specOf(i.type)?.source === 'device') { const key = i.variable.toLowerCase(); shown.set(key, (shown.get(key) || []).concat(i)); } });
    shown.forEach(all => { if (all.length > 1 && all.some(i => touched.has(i.id))) tell(name => `The same device is on this screen ${all.length} times: ${all.map(name).join(', ')}.`); });
    items.forEach(i => {
      const device = touched.has(i.id) && M.specOf(i.type)?.source === 'device' ? M.deviceOf(i, catalog) : undefined;
      if (!device || device.symbol || told.has(device.label)) return;
      told.add(device.label);
      tell(name => `The app does not know what kind of device ${name(i)} shows. The user can set it in Device Library, tab Monitor.`);
    });
  }

  /** What submit_proposal answers about the items it touched. */
  export function answer(out: Outcome): Json {
    const refOf = new Map(Object.keys(out.created).map(ref => [out.created[ref], ref] as [string, string]));
    const key = (id: string): Json => (refOf.has(id) ? { ref: refOf.get(id) } : { id });
    const end = (pipe: Item, side: 'from' | 'to'): Json => { const to = M.endOf(pipe, side), item = out.screen.items.find(i => i.id === to.itemId); return { item: refOf.get(to.itemId) || to.itemId, port: item ? M.portsOf(item)[to.port]?.name : to.port }; };
    const touched = new Set(out.added.concat(out.changed));
    return {
      items: out.screen.items.filter(i => touched.has(i.id)).map(i => {
        if (M.isPipe(i)) return { type: i.type, from: end(i, 'from'), to: end(i, 'to') };
        const mount = M.mountOf(i);
        return { ...key(i.id), type: M.specOf(i.type) ? i.type : 'unknown', box: boxed(M.extentOf(i)), ...(mount ? { mount } : {}) };
      }),
      ...(out.alsoRemoved.length ? { alsoRemoved: out.alsoRemoved } : {}), overlaps: out.overlaps
    };
  }

  /** Items the proposal names that are no longer as they were when it was sent. */
  export function conflicts(sent: Screen | null, now: Screen | undefined, used: string[]): { id: string; item: Item; gone: boolean }[] {
    const out: { id: string; item: Item; gone: boolean }[] = [];
    used.forEach(id => {
      const was = sent?.items.find(i => i.id === id), is = now?.items.find(i => i.id === id);
      if (was && !same(was, is)) out.push({ id, item: was, gone: !is });
    });
    return out;
  }
}
