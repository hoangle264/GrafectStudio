"use strict";

// Flow status table (docs/DESIGN_PLC_MONITOR.md, "Bảng trạng thái flow"): how long each flow has stood at its
// steps, whether that is too long, and which signals it still waits for. Pure logic, no DOM; flow-status-ui.ts draws it.
namespace GrafcetStudioFlowStatus {
  type FileLibrary = GrafcetStudioDeviceLibrary.FileLibrary;
  type FileCommand = GrafcetStudioDeviceLibrary.FileCommand;
  type TagReading = GrafcetStudioPlcMonitor.TagReading;

  // ---- Conditions ------------------------------------------------------------------------------------------

  /** A transition condition, same grammar as LogicExpressionParser.cs: & | ! ( ) tag^P CMP(a, b, op). */
  export type Expr =
    | { kind: 'tag'; name: string }
    | { kind: 'cmp'; a: string; b: string; op: string }
    | { kind: 'not'; node: Expr }
    | { kind: 'and' | 'or'; nodes: Expr[] };

  const TOKEN = /\s*(<=|>=|<>|[&|!(),<>=]|\^[PF]|(?:"[^"]*"|[^\s&|!(),<>=^"])+)/y;

  /** Null when the text is empty or is not a condition the code generator could read. */
  export function parseCondition(text: string): Expr | null {
    const source = String(text || '').trim();
    const tokens: string[] = [];
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < source.length) {
      const match = TOKEN.exec(source);
      if (!match) return null;
      tokens.push(match[1]);
    }
    let at = 0;
    const fail = (): never => { throw new Error('bad condition'); };
    const expect = (token: string): void => { if (tokens[at++] !== token) fail(); };
    const operand = (): string => {
      const token = tokens[at++];
      return token === undefined || /^([&|!(),<>=]|<=|>=|<>|\^[PF])$/.test(token) ? fail() : token;
    };
    const chain = (sign: string, kind: 'and' | 'or', next: () => Expr): Expr => {
      const nodes = [next()];
      while (tokens[at] === sign) { at++; nodes.push(next()); }
      return nodes.length === 1 ? nodes[0] : { kind, nodes };
    };
    const or = (): Expr => chain('|', 'or', and);
    const and = (): Expr => chain('&', 'and', unary);
    const unary = (): Expr => {
      if (tokens[at] === '!') { at++; return { kind: 'not', node: unary() }; }
      if (tokens[at] === '(') { at++; const inner = or(); expect(')'); return inner; }
      if (tokens[at] === 'CMP' && tokens[at + 1] === '(') {
        at += 2;
        const a = operand(); expect(',');
        const b = operand(); expect(',');
        const op = tokens[at++];
        if (['=', '<>', '<', '>', '<=', '>='].indexOf(op) < 0) fail();
        expect(')');
        return { kind: 'cmp', a, b, op };
      }
      const name = operand();
      if (tokens[at] === '^P' || tokens[at] === '^F') at++;   // an edge is over too fast to be seen: read as the level
      return { kind: 'tag', name };
    };
    try {
      const expr = or();
      return at === tokens.length ? expr : null;
    } catch (_) {
      return null;
    }
  }

  /** Names read from the PLC (constants of a CMP left out). */
  export function operandsOf(expr: Expr): string[] {
    const names = expr.kind === 'tag' ? [expr.name]
      : expr.kind === 'cmp' ? [expr.a, expr.b].filter(name => constantOf(name) === null)
      : expr.kind === 'not' ? operandsOf(expr.node)
      : expr.nodes.reduce<string[]>((all, node) => all.concat(operandsOf(node)), []);
    return Array.from(new Set(names));
  }

  /** Both sides of every compare, as written. */
  export function comparedIn(expr: Expr): string[] {
    if (expr.kind === 'tag') return [];
    if (expr.kind === 'cmp') return [expr.a, expr.b];
    return (expr.kind === 'not' ? [expr.node] : expr.nodes).reduce<string[]>((all, node) => all.concat(comparedIn(node)), []);
  }

  function constantOf(text: string): number | null {
    const match = /^[#K]?([+-]?\d+(?:\.\d+)?)$/i.exec(text);
    return match ? Number(match[1]) : null;
  }

  /** Value of a name now: a number (Bool as 0 / 1), or null when it could not be read. */
  export type ReadValue = (name: string) => number | null;

  function evaluate(expr: Expr, read: ReadValue): boolean | null {
    if (expr.kind === 'tag') {
      const value = read(expr.name);
      return value === null ? null : value !== 0;
    }
    if (expr.kind === 'cmp') {
      const [a, b] = [expr.a, expr.b].map(name => { const constant = constantOf(name); return constant === null ? read(name) : constant; });
      if (a === null || b === null) return null;
      switch (expr.op) {
        case '=': return a === b;
        case '<>': return a !== b;
        case '<': return a < b;
        case '>': return a > b;
        case '<=': return a <= b;
        default: return a >= b;
      }
    }
    if (expr.kind === 'not') {
      const value = evaluate(expr.node, read);
      return value === null ? null : !value;
    }
    const values = expr.nodes.map(node => evaluate(node, read));
    const decisive = expr.kind === 'or';
    if (values.indexOf(decisive) >= 0) return decisive;
    return values.indexOf(null) >= 0 ? null : !decisive;
  }

  /** What still blocks a condition. */
  export interface Missing {
    /** Parts read as not met, as text: "CY02.LS_Up", "A hoặc B", "X tắt". */
    waiting: string[];
    /** Names of the plain signals in `waiting`, to mark them in the diagram. */
    signals: string[];
    /** Parts that could not be read. */
    unread: string[];
  }

  const none = (): Missing => ({ waiting: [], signals: [], unread: [] });

  function merge(parts: Missing[]): Missing {
    const all = (pick: (m: Missing) => string[]) => Array.from(new Set(parts.reduce<string[]>((list, m) => list.concat(pick(m)), [])));
    return { waiting: all(m => m.waiting), signals: all(m => m.signals), unread: all(m => m.unread) };
  }

  export function exprText(expr: Expr): string {
    if (expr.kind === 'tag') return expr.name;
    if (expr.kind === 'cmp') return expr.a + ' ' + expr.op + ' ' + expr.b;
    if (expr.kind === 'not') return expr.node.kind === 'tag' ? '!' + expr.node.name : '!(' + exprText(expr.node) + ')';
    return expr.nodes.map(node => (node.kind === 'or' && expr.kind === 'and' ? '(' + exprText(node) + ')' : exprText(node)))
      .join(expr.kind === 'and' ? ' & ' : ' | ');
  }

  export function missingOf(expr: Expr, read: ReadValue): Missing {
    const value = evaluate(expr, read);
    if (value === true) return none();
    if (expr.kind === 'and') return merge(expr.nodes.map(node => missingOf(node, read)));
    if (value === null) return { waiting: [], signals: [], unread: [exprText(expr)] };
    if (expr.kind === 'or') {
      const parts = expr.nodes.map(node => missingOf(node, read));
      return { waiting: [parts.map(p => p.waiting.join(' và ')).join(' hoặc ')], signals: merge(parts).signals, unread: [] };
    }
    if (expr.kind === 'not') {
      return expr.node.kind === 'tag'
        ? { waiting: [expr.node.name + ' tắt'], signals: [expr.node.name], unread: [] }
        : { waiting: [exprText(expr)], signals: operandsOf(expr), unread: [] };
    }
    return { waiting: [exprText(expr)], signals: operandsOf(expr), unread: [] };
  }

  // ---- From names to PLC tags ------------------------------------------------------------------------------

  export interface Variable { label: string; format?: string; address?: string | null; signalAddresses?: Record<string, string>; }

  const DEVICE_ADDRESS = /^@?(?:CTH|CTC|MR|LR|CR|VB|DM|EM|FM|ZF|TM|CM|VM|R|B|W|Z|T|C)\d+(?:\.[0-9A-F]{1,2})?$/i;

  export const isDeviceAddress = (name: string): boolean => DEVICE_ADDRESS.test(name);

  const sameName = (a: string | undefined, b: string): boolean => String(a || '').toLowerCase() === b.toLowerCase();

  function signalAddress(variable: Variable, signal: string): string {
    return String((variable.signalAddresses || {})[signal] || '').trim() || variable.label + '.' + signal;
  }

  /** The tag the generated program uses for a name (SignalResolver.cs): its address, else its label. */
  export function resolveTag(name: string, variables: Variable[]): string {
    if (DEVICE_ADDRESS.test(name)) return name;
    const dot = name.indexOf('.');
    if (dot > 0 && dot < name.length - 1) {
      const owner = variables.find(v => sameName(v.label, name.slice(0, dot)));
      if (owner) return signalAddress(owner, name.slice(dot + 1));
    }
    const variable = variables.find(v => sameName(v.label, name));
    return variable ? String(variable.address || '').trim() || variable.label : name;
  }

  /**
   * The "done" signal of a device action (DeviceCommandResolver.cs): the generated rung needs it as well as the
   * transition condition, so a cylinder that never reaches its sensor stops the flow here. '' when it has none.
   */
  export function completeSignal(action: { variable?: string; value?: string | null }, variables: Variable[], library: FileLibrary | null): string {
    const name = String(action.variable || '');
    const dot = name.indexOf('.');
    if (!library || dot <= 0 || dot === name.length - 1) return '';
    const owner = variables.find(v => sameName(v.label, name.slice(0, dot)));
    const device = owner && (library.devices || []).find(d => !!d && sameName(d.deviceId, String(owner.format || '')));
    if (!owner || !device) return '';
    const commands = device.commands || {};
    const id = name.slice(dot + 1);
    const key = Object.keys(commands).find(k => sameName(k, id))
      || Object.keys(commands).find(k => { const c = commands[k]; return !!c && sameName(c.driveSignal, id); });
    const command: FileCommand | null | undefined = key ? commands[key] : null;
    if (!command) return '';
    const takesValue = !!String(command.valueSignal || '').trim();
    const hasValue = action.value != null && String(action.value).trim() !== '';
    const sensor = String((command.complete && command.complete.sensor) || '').trim();
    return sensor && takesValue === hasValue ? owner.label + '.' + sensor : '';
  }

  // ---- What a step waits for -------------------------------------------------------------------------------

  export interface StepWay {
    transitionId: string;
    /** Steps that must all be active before the transition can fire (AND-join). */
    fromStepIds: string[];
    condition: string;
  }

  /** All that must hold before a step hands over: done signals of its actions, then one of its ways out. */
  export interface StepWait { done: string[]; ways: StepWay[]; }

  export function waitOperands(wait: StepWait): string[] {
    const names = wait.done.slice();
    wait.ways.forEach(way => { const expr = parseCondition(way.condition); if (expr) names.push(...operandsOf(expr)); });
    return Array.from(new Set(names));
  }

  /** `stepNumber` names the other branches of a join that have not arrived. */
  export function missingFor(wait: StepWait, active: string[], read: ReadValue, stepNumber: (id: string) => string): Missing {
    const done = merge(wait.done.map(name => missingOf({ kind: 'tag', name }, read)));
    const ways = wait.ways.map(way => {
      const late = way.fromStepIds.filter(id => active.indexOf(id) < 0);
      const expr = parseCondition(way.condition);
      const own = expr ? missingOf(expr, read)
        : String(way.condition || '').trim() ? { waiting: [], signals: [], unread: [way.condition.trim()] } : none();
      return merge([{ waiting: late.map(id => 'nhánh tới ' + stepNumber(id)), signals: [], unread: [] }, own]);
    });
    if (ways.length <= 1) return merge([done].concat(ways));
    // One way out is enough: nothing is missing as soon as one of them is free.
    if (ways.some(w => !w.waiting.length && !w.unread.length)) return done;
    const join = (list: string[][]) => list.filter(l => l.length).map(l => l.join(' và ')).join(' hoặc ');
    const waiting = join(ways.map(w => w.waiting)), unread = join(ways.map(w => w.unread));
    return merge([done, { waiting: waiting ? [waiting] : [], signals: merge(ways).signals, unread: unread ? [unread] : [] }]);
  }

  /** "Chờ …" text; `libraryRead` false: the done signals of the actions are not known. */
  export function missingText(missing: Missing, libraryRead = true): string {
    const parts: string[] = [];
    if (missing.waiting.length) parts.push('Chờ ' + missing.waiting.join(', '));
    if (missing.unread.length) parts.push((missing.waiting.length ? 'không đọc được ' : 'Điều kiện (không đọc được): ') + missing.unread.join(', '));
    if (!parts.length) parts.push(libraryRead ? 'Điều kiện đã đủ, step chưa chuyển' : 'Chưa rõ: không đọc được Devices.json');
    return parts.join(' · ');
  }

  // ---- Standing time ---------------------------------------------------------------------------------------

  /** `partial`: the step was already active when watching began, so it stands at least this long. */
  export interface Standing { since: number; partial: boolean; }
  export type FlowClock = Record<string, Standing>;

  /** Clock of a flow after a reading; `before` undefined: first reading since the connection. */
  export function trackActive(before: FlowClock | undefined, active: string[], now: number): FlowClock {
    const next: FlowClock = {};
    active.forEach(id => { next[id] = (before && before[id]) || { since: now, partial: !before }; });
    return next;
  }

  export type FlowState = 'run' | 'slow' | 'idle' | 'unread';

  export interface FlowStatus {
    state: FlowState;
    /** The active step that stands longest; null when idle. */
    longest: Standing | null;
    slowStepIds: string[];
  }

  /** Only waiting steps active (or none) = idle: a flow waiting for its Start is not late. Waiting steps are never slow. */
  export function flowStatus(clock: FlowClock, waitingIds: string[], limitMs: number, now: number): FlowStatus {
    const ids = Object.keys(clock).filter(id => waitingIds.indexOf(id) < 0);
    if (!ids.length) return { state: 'idle', longest: null, slowStepIds: [] };
    const longest = ids.map(id => clock[id]).reduce((a, b) => (b.since < a.since ? b : a));
    const slowStepIds = ids.filter(id => now - clock[id].since > limitMs);
    return { state: slowStepIds.length ? 'slow' : 'run', longest, slowStepIds };
  }

  /** "4,2 s", "35 s", "1:07", "1:02:05". */
  export function durationText(ms: number): string {
    const total = Math.max(0, ms) / 1000;
    if (total < 10) return (Math.floor(total * 10) / 10).toFixed(1).replace('.', ',') + ' s';
    const seconds = Math.floor(total);
    if (seconds < 60) return seconds + ' s';
    const pad = (n: number) => String(n).padStart(2, '0');
    const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60;
    return (hours ? hours + ':' + pad(minutes) : String(minutes)) + ':' + pad(seconds % 60);
  }

  /** Reads one tag ("Flags.3" = bit 3 of Flags) out of the values received. */
  export function readTag(tag: string, readings: Record<string, TagReading | undefined>): number | null {
    const parsed = GrafcetStudioPlcMonitor.parseStepAddress(tag);
    const reading = readings[parsed.tag];
    if (!reading || !reading.good) return null;
    const value = typeof reading.value === 'boolean' ? (reading.value ? 1 : 0)
      : typeof reading.value === 'number' ? reading.value
      : typeof reading.value === 'string' && reading.value.trim() !== '' ? Number(reading.value) : NaN;
    if (!Number.isFinite(value)) return null;
    return parsed.bit === undefined ? value : (value >>> parsed.bit) & 1;
  }
}
