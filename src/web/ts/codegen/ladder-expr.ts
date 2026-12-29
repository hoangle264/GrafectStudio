// Ladder rung <-> one "->" line of a Keyence template (docs/DESIGN_TEMPLATE_BLOCKS.md).
// The printer writes the canonical form; the parser reads back only that form (the block editor
// checks parse -> print == original, so anything else stays a Text-mode file). Pure logic, no DOM.
//
// Canonical form, by example:
//   {{DoneAddress}}{{#each Actions}}{{#if Complete.Address}} & {{Complete.Address}}{{/if}}{{/each}} -> OUT {{NextExecAddress}}
//   ({{#each FlowGroups}} | ({{StepCondition}}){{#if Skip}} & !{{Skip}}{{/if}}{{/each}} | MR100) -> SET {{Out}}, RES {{Home}}
//   A -> OUT X CON (C) OUT Y          outputs one after the other on a line (CON), with contacts in between
//   A -> [C -> OUT Y] [!D -> SET Z]   branches with contacts of their own (MPS / MRD / MPP), one level
//   A & (TRUE{{#each L}} & {{x}}{{/each}} | T1) -> OUT Y   an AND loop that starts a branch
// Joiners are written before each looped or guarded item; the C# side ignores one at the start of a group.
// TRUE keeps an AND loop with no item true there (as in the rest of a row): "( | T1)" would be an empty OR loop, T1 alone.
namespace GrafcetStudioLadderExpr {
  export type CmpOp = '=' | '<>' | '<' | '>' | '<=' | '>=';
  export type Instr = 'OUT' | 'SET' | 'RES' | 'RST' | 'MOV';

  /** `guard`: the contact is there only when that field is truthy ({{#if guard}} & X{{/if}}). */
  export type Contact =
    | { kind: 'tag'; ref: string; nc: boolean; edge?: 'P' | 'F'; guard?: string }
    | { kind: 'cmp'; a: string; b: string; op: CmpOp | string; guard?: string }   // op: =, <>, ... or {{{field}}}
    | { kind: 'expr'; path: string; guard?: string };
  export interface Par { kind: 'par'; branches: Branch[] }
  /** AND of `body` for each item of `list` (that passes `filter`). */
  export interface AndEach { kind: 'andEach'; list: string; filter?: string; body: Elem[] }
  export type Elem = Contact | Par | AndEach;
  /** A parallel branch: a series, or one branch per item of `list` (that passes `filter`). */
  export type Branch =
    | { kind: 'series'; items: Elem[] }
    | { kind: 'orEach'; list: string; filter?: string; body: Elem[] };
  /** `con`: comes after the output before it, on the same line, through these contacts (may be none). Once one has it, so do all after it. */
  export interface Coil { instr: Instr; operands: string[]; con?: Elem[] }
  /** Outputs with contacts of their own after the common condition; no contact = straight after the split. */
  export interface OutBranch { cond: Elem[]; coils: Coil[] }
  /**
   * `branches`: two or more, instead of outputs on the condition itself (then `coils` is empty).
   * `fb`: an FB box instead of outputs (then `coils` is empty and `series` may be empty: called always).
   * Its lines are written as typed between "-> FB" and END_FB; only plain {{field}} chips inside.
   */
  export interface Rung { series: Elem[]; coils: Coil[]; fb?: string[]; branches?: OutBranch[] }

  export type ParseResult = { ok: true; rung: Rung } | { ok: false; error: string };

  const INSTRS: Instr[] = ['OUT', 'SET', 'RES', 'RST', 'MOV'];
  const CMP_OPS: CmpOp[] = ['<=', '>=', '<>', '=', '<', '>'];
  /** A Handlebars path: this, name.sub, ../name, @root.name, @key, list.[0].name, signalAddresses.[Cmd.Lock]. */
  const PATH = /^(?:\.\.\/)*(?:this|(?:@?[A-Za-z_][\w@]*|\[[^\]{}]+\])(?:\.(?:[\w@]+|\[[^\]{}]+\]))*)$/;
  /** An operand: address characters and {{path}} chips, e.g. MR100, T#2S, #{{StepValue}}, {{Cyl.Out}}. */
  const OPERAND = /^(?:[A-Za-z0-9_.@#$]|\{\{(?![\s#/!>~])[^{}]+\}\})+/;

  export function isPath(text: string): boolean {
    return PATH.test(text.trim());
  }

  /** The shape of a template variable node the path helpers walk. */
  export interface FieldNode<T> { name: string; children: T[] }

  /** A field name as one path segment: a name with a dot ("Cmd.Lock") needs brackets, else Handlebars splits it. */
  export function pathSegment(name: string): string {
    return /^[\w@$]+$/.test(name) || /[\]{}]/.test(name) ? name : `[${name}]`;
  }

  /** The segments of a path (without ../); dots inside [ ] do not split, brackets are kept. */
  export function pathSegments(path: string): string[] {
    return path.match(/\[[^\]]*\]|[^.]+/g) || [];
  }

  /** The node one segment leads to. A list node holds its items' fields, so [0] stays on it. */
  export function fieldStep<T extends FieldNode<T>>(node: T, segment: string): T | null {
    if (segment === 'this') return node;
    const bracket = segment.match(/^\[(.*)\]$/);
    const name = (bracket ? bracket[1] : segment).toLowerCase();
    return node.children.find(child => child.name.toLowerCase() === name)
      || (bracket && /^\d+$/.test(name) ? node : null);
  }

  /**
   * Where a path being typed (without ../) can be cut into a parent and the name typed so far, longest parent
   * first: "a.Cmd.Lo" -> a.Cmd + Lo, a + Cmd.Lo, (none) + a.Cmd.Lo. Dots inside [ ] do not cut.
   */
  export function typedSplits(typed: string): { parent: string; prefix: string }[] {
    const out = [{ parent: '', prefix: typed }];
    let inside = false;
    for (let i = 0; i < typed.length; i++) {
      if (typed[i] === '[') inside = true;
      else if (typed[i] === ']') inside = false;
      else if (typed[i] === '.' && !inside) out.unshift({ parent: typed.slice(0, i), prefix: typed.slice(i + 1) });
    }
    return out;
  }

  /** True when every {{...}} inside the operand is a plain path. */
  function operandOk(text: string): boolean {
    const chips = text.match(/\{\{([^{}]*)\}\}/g) || [];
    return chips.every(chip => isPath(chip.slice(2, -2)));
  }

  // ---------- printer ----------

  function printContact(contact: Contact): string {
    if (contact.kind === 'tag') return (contact.nc ? '!' : '') + contact.ref + (contact.edge ? '^' + contact.edge : '');
    if (contact.kind === 'cmp') return `CMP(${contact.a}, ${contact.b}, ${contact.op})`;
    return `({{${contact.path}}})`;
  }

  function loopOpen(list: string, filter?: string): string {
    return `{{#each ${list}}}` + (filter ? `{{#if ${filter}}}` : '');
  }

  function loopClose(filter?: string): string {
    return (filter ? '{{/if}}' : '') + '{{/each}}';
  }

  /** Where a row starts: `branch` of a parallel group, or `open` = the contacts of an output branch or a CON line, which may be none. */
  type RowStart = 'row' | 'branch' | 'open';
  const TRUE = 'TRUE';

  function printSeries(items: Elem[], start: RowStart = 'row'): string {
    let out = start === 'branch' && items.length && items[0].kind === 'andEach' ? TRUE : '';
    for (const item of items) {
      if (item.kind === 'andEach') {
        out += loopOpen(item.list, item.filter) + ' & ' + printSeries(item.body) + loopClose(item.filter);
      } else if (item.kind !== 'par' && item.guard) {
        out += `{{#if ${item.guard}}} & ` + printContact(item) + '{{/if}}';
      } else {
        out += (out ? ' & ' : '') + (item.kind === 'par' ? printPar(item) : printContact(item));
      }
    }
    return out;
  }

  function printPar(par: Par): string {
    let out = '';
    par.branches.forEach((branch, index) => {
      if (branch.kind === 'orEach') {
        out += loopOpen(branch.list, branch.filter) + ' | ' + printSeries(branch.body, 'branch') + loopClose(branch.filter);
      } else {
        out += (index ? ' | ' : '') + printSeries(branch.items, 'branch');
      }
    });
    return '(' + out + ')';
  }

  export function printCondition(series: Elem[]): string {
    return printSeries(series);
  }

  export const FB_END = 'END_FB';

  function printCoils(coils: Coil[]): string {
    return coils.map((coil, index) => (!coil.con ? (index ? ', ' : '') : ' CON ' + (coil.con.length ? `(${printSeries(coil.con, 'open')}) ` : ''))
      + [coil.instr, ...coil.operands].join(' ')).join('');
  }

  /** One "->" line; an FB box is several lines: "cond -> FB", the box lines, END_FB. */
  export function printRung(rung: Rung): string {
    if (rung.fb) return (rung.series.length ? printSeries(rung.series) + ' ' : '') + '-> FB\n' + [...rung.fb, FB_END].join('\n');
    return printSeries(rung.series) + ' -> ' + (rung.branches
      ? rung.branches.map(b => `[${b.cond.length ? printSeries(b.cond, 'open') + ' ' : ''}-> ${printCoils(b.coils)}]`).join(' ')
      : printCoils(rung.coils));
  }

  // ---------- parser ----------

  type Token =
    | { t: 'op'; v: string }                         // & | ! ( ) , and compare operators
    | { t: 'operand'; v: string }
    | { t: 'opfield'; v: string }                    // {{{field}}}: a compare operator taken from data
    | { t: 'edge'; v: 'P' | 'F' }
    | { t: 'if'; v: string } | { t: 'endif'; v: '' }
    | { t: 'each'; v: string } | { t: 'endeach'; v: '' };

  class ParseError extends Error {}

  function tokenize(text: string): Token[] {
    const tokens: Token[] = [];
    let i = 0;
    while (i < text.length) {
      const rest = text.slice(i);
      const space = rest.match(/^\s+/);
      if (space) { i += space[0].length; continue; }
      const tag = rest.match(/^\{\{(#if|#each|\/if|\/each)\s*([^{}]*?)\s*\}\}/);
      if (tag) {
        const arg = tag[2];
        if (tag[1] === '#if' || tag[1] === '#each') {
          if (!isPath(arg)) throw new ParseError(`{{${tag[1]} ${arg}}}: only a field name is allowed here`);
          tokens.push({ t: tag[1] === '#if' ? 'if' : 'each', v: arg });
        } else {
          if (arg) throw new ParseError(`{{${tag[1]} ${arg}}} is not valid`);
          tokens.push(tag[1] === '/if' ? { t: 'endif', v: '' } : { t: 'endeach', v: '' });
        }
        i += tag[0].length;
        continue;
      }
      const triple = rest.match(/^\{\{\{([^{}]*)\}\}\}/);
      if (triple) {
        if (!isPath(triple[1]) || triple[1] !== triple[1].trim()) throw new ParseError(`"${triple[0]}": only a field name is allowed in {{{ }}}`);
        tokens.push({ t: 'opfield', v: triple[0] });
        i += triple[0].length;
        continue;
      }
      const operand = rest.match(OPERAND);
      if (!operand && rest.startsWith('{{')) {
        const end = rest.indexOf('}}');
        throw new ParseError(`"${rest.slice(0, end >= 0 ? end + 2 : 12)}" cannot be drawn as ladder`);
      }
      if (operand) {
        if (!operandOk(operand[0])) throw new ParseError(`"${operand[0]}" is not an address or a field`);
        tokens.push({ t: 'operand', v: operand[0] });
        i += operand[0].length;
        const edge = text.slice(i).match(/^\^([PF])/);
        if (edge) { tokens.push({ t: 'edge', v: edge[1] as 'P' | 'F' }); i += 2; }
        continue;
      }
      const cmp = CMP_OPS.find(op => rest.startsWith(op));
      if (cmp) { tokens.push({ t: 'op', v: cmp }); i += cmp.length; continue; }
      if ('&|!(),'.includes(rest[0])) { tokens.push({ t: 'op', v: rest[0] }); i++; continue; }
      throw new ParseError(`unexpected "${rest[0]}"`);
    }
    return tokens;
  }

  class Parser {
    private pos = 0;
    constructor(private readonly tokens: Token[]) {}

    private peek(offset = 0): Token | undefined { return this.tokens[this.pos + offset]; }
    private isOp(v: string, offset = 0): boolean { const tk = this.peek(offset); return !!tk && tk.t === 'op' && tk.v === v; }
    private take(): Token {
      const tk = this.tokens[this.pos++];
      if (!tk) throw new ParseError('the condition ends too early');
      return tk;
    }
    private expectOp(v: string): void {
      const tk = this.take();
      if (tk.t !== 'op' || tk.v !== v) throw new ParseError(`expected "${v}"`);
    }
    private expect<T extends Token['t']>(t: T, what: string): Extract<Token, { t: T }> {
      const tk = this.take();
      if (tk.t !== t) throw new ParseError(`expected ${what}`);
      return tk as Extract<Token, { t: T }>;
    }
    get done(): boolean { return this.pos >= this.tokens.length; }

    /** {{#each L}}[{{#if f}}] <joiner> ... : the operator after the opening tags tells AND (&) from OR (|) loops. */
    private loopJoiner(): string | null {
      let offset = 1;
      if (this.peek(offset)?.t === 'if') offset++;
      const tk = this.peek(offset);
      return tk && tk.t === 'op' ? tk.v : null;
    }

    private loop(joiner: '&' | '|'): { list: string; filter?: string; body: Elem[] } {
      const list = this.expect('each', '{{#each}}').v;
      const filter = this.peek()?.t === 'if' ? this.take().v : undefined;
      this.expectOp(joiner);
      const body = this.series(joiner === '|' ? 'branch' : 'row');
      if (filter !== undefined) this.expect('endif', '{{/if}}');
      this.expect('endeach', '{{/each}}');
      return filter !== undefined ? { list, filter, body } : { list, body };
    }

    series(start: RowStart = 'row'): Elem[] {
      const items: Elem[] = [];
      const first = this.peek();
      let loopFirst = start === 'open';
      if (first && first.t === 'operand' && first.v === TRUE) {
        if (start !== 'branch' || this.peek(1)?.t !== 'each') throw new ParseError('TRUE is only written before an AND loop that starts a branch');
        this.take();
        if (this.loopJoiner() !== '&') throw new ParseError('TRUE is only written before an AND loop that starts a branch');
        loopFirst = true;
      }
      for (;;) {
        const tk = this.peek();
        if (!tk || tk.t === 'endif' || tk.t === 'endeach' || this.isOp('|') || this.isOp(')')) break;
        if (tk.t === 'each') {
          if (this.loopJoiner() !== '&') break;               // an OR loop: a branch of the enclosing group
          if (!items.length && !loopFirst) throw new ParseError('a loop cannot be the first contact of a row' + (start === 'branch' ? ': write TRUE before it' : ''));
          items.push({ kind: 'andEach', ...this.loop('&') });
        } else if (tk.t === 'if') {
          if (!items.length && start !== 'open') throw new ParseError('a contact with a condition cannot be the first of a row');
          const guard = this.take().v;
          this.expectOp('&');
          const contact = this.contact();
          this.expect('endif', '{{/if}}');
          items.push({ ...contact, guard });
        } else {
          if (items.length) this.expectOp('&');
          items.push(this.element());
        }
      }
      if (!items.length) throw new ParseError('a row has no contact');
      return items;
    }

    private element(): Elem {
      if (!this.isOp('(')) return this.contact();
      this.take();
      const branches: Branch[] = [];
      while (!this.isOp(')')) {
        if (this.peek()?.t === 'each' && this.loopJoiner() === '|') {
          branches.push({ kind: 'orEach', ...this.loop('|') });
        } else {
          if (branches.length) this.expectOp('|');
          branches.push({ kind: 'series', items: this.series('branch') });
        }
        if (this.done) throw new ParseError('missing ")"');
      }
      this.take();
      const only = branches.length === 1 ? branches[0] : null;
      if (only && only.kind === 'series' && only.items.length === 1) {
        const item = only.items[0];
        const chip = item.kind === 'tag' && !item.nc && !item.edge && !item.guard ? item.ref.match(/^\{\{([^{}]+)\}\}$/) : null;
        if (chip) return { kind: 'expr', path: chip[1] };
      }
      if (only && only.kind === 'series') throw new ParseError('brackets around a single row are not needed');
      return { kind: 'par', branches };
    }

    private contact(): Contact {
      if (this.isOp('(')) {
        const elem = this.element();
        if (elem.kind !== 'expr') throw new ParseError('only a single contact can have a condition');
        return elem;
      }
      const nc = this.isOp('!');
      if (nc) {
        this.take();
        if (this.isOp('(')) throw new ParseError('"!( ... )" cannot be drawn as ladder');
      }
      if (this.peek()?.t === 'opfield') throw new ParseError(`"${this.peek()!.v}": {{{ }}} is only for the compare of CMP(a, b, {{{field}}})`);
      const operand = this.expect('operand', 'a contact');
      if (operand.v === 'CMP' && this.isOp('(')) {
        if (nc) throw new ParseError('"!CMP(...)" cannot be drawn as ladder');
        this.take();
        const a = this.expect('operand', 'a CMP operand').v;
        this.expectOp(',');
        const b = this.expect('operand', 'a CMP operand').v;
        this.expectOp(',');
        const op = this.take();
        if (op.t !== 'opfield' && (op.t !== 'op' || !CMP_OPS.includes(op.v as CmpOp))) {
          throw new ParseError('expected a compare operator (=, <>, <, >, <=, >=) or a field in {{{ }}}');
        }
        this.expectOp(')');
        return { kind: 'cmp', a, b, op: op.v };
      }
      if (operand.v === TRUE) throw new ParseError('TRUE is only written before an AND loop that starts a branch');
      const edge = this.peek()?.t === 'edge' ? (this.take().v as 'P' | 'F') : undefined;
      return edge ? { kind: 'tag', ref: operand.v, nc, edge } : { kind: 'tag', ref: operand.v, nc };
    }
  }

  /** The index of the first match outside {{ }}, ( ) and [ ], from `from` on; -1 when there is none. */
  function findOutside(text: string, match: (at: number) => boolean, from = 0): number {
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
      if (text.startsWith('{{', i)) {
        const end = text.indexOf('}}', i);
        if (end < 0) return -1;
        i = end + 1;
        continue;
      }
      if (!depth && i >= from && match(i)) return i;
      if ('(['.includes(text[i])) depth++;
      else if (')]'.includes(text[i])) depth--;
    }
    return -1;
  }

  function splitOutside(text: string, match: (at: number) => boolean, length: number): string[] {
    const parts: string[] = [];
    let start = 0;
    for (let at = findOutside(text, match); at >= 0; at = findOutside(text, match, start)) {
      parts.push(text.slice(start, at));
      start = at + length;
    }
    return [...parts, text.slice(start)];
  }

  /** The text inside the bracket `text` starts with, and what follows it. */
  function bracketed(text: string, close: string, what: string): [inside: string, rest: string] {
    const end = findOutside(text.slice(1), at => text[at + 1] === close);
    if (end < 0) throw new ParseError(`${what} is not closed with "${close}"`);
    return [text.slice(1, end + 1), text.slice(end + 2)];
  }

  function parseRow(text: string, start: RowStart): Elem[] {
    const parser = new Parser(tokenize(text));
    const series = parser.series(start);
    if (!parser.done) throw new ParseError('unexpected text after the condition');
    return series;
  }

  /** Contacts that may be none: before the outputs of a branch, or in the ( ) after CON. */
  function parseOpenRow(text: string): Elem[] {
    return text.trim() ? parseRow(text, 'open') : [];
  }

  /** "SET a, OUT b CON (C) RES d" */
  function parseCoils(text: string): Coil[] {
    const coils: Coil[] = [];
    for (const part of splitOutside(text, at => text[at] === ',', 1)) {
      if (coils.length && coils[coils.length - 1].con) throw new ParseError('only the last output of a condition can go on with CON');
      splitOutside(part, at => /\s/.test(part[at - 1] || '') && /^CON[\s(]/.test(part.slice(at)), 3).forEach((link, index) => {
        if (!index) { coils.push(parseCoil(link)); return; }
        const [contacts, output] = link.trim().startsWith('(') ? bracketed(link.trim(), ')', 'the contacts after CON') : ['', link];
        coils.push({ ...parseCoil(output), con: parseOpenRow(contacts) });
      });
    }
    return coils;
  }

  /** "[C -> OUT Y] [!D -> SET Z]" */
  function parseBranches(text: string): OutBranch[] {
    const branches: OutBranch[] = [];
    let rest = text.trim();
    while (rest) {
      if (rest[0] !== '[') throw new ParseError(`"${rest}": every output of a rung with branches is inside [ ... ]`);
      const [inside, after] = bracketed(rest, ']', 'a branch');
      const arrow = inside.indexOf('->');
      if (arrow < 0) throw new ParseError(`the branch [${inside}] has no "->"`);
      const outputs = inside.slice(arrow + 2).trim();
      if (outputs.startsWith('[')) throw new ParseError('a branch inside a branch is not supported (one level only)');
      branches.push({ cond: parseOpenRow(inside.slice(0, arrow)), coils: parseCoils(outputs) });
      rest = after.trim();
    }
    if (branches.length < 2) throw new ParseError('one branch alone is not a branch: write its contacts in the condition');
    return branches;
  }

  function parseCoil(part: string): Coil {
    const words = part.trim().split(/\s+/).filter(Boolean);
    const instr = (words[0] || '') as Instr;
    if (!INSTRS.includes(instr)) throw new ParseError(`"${part.trim()}" is not an output (${INSTRS.join(', ')})`);
    const operands = words.slice(1);
    const wanted = instr === 'MOV' ? 2 : 1;
    if (operands.length !== wanted) throw new ParseError(instr === 'MOV' ? 'MOV needs a source and a destination' : `${instr} needs one target`);
    for (const operand of operands) {
      const match = operand.match(OPERAND);
      if (!match || match[0] !== operand || !operandOk(operand)) throw new ParseError(`"${operand}" is not an address or a field`);
    }
    return { instr, operands };
  }

  /** Checks the lines of an FB box: not empty, no END_FB inside, only plain {{field}} chips. */
  function checkBoxLines(lines: string[]): void {
    if (!lines.length || lines.every(line => !line.trim())) throw new ParseError('the FB box is empty: write the call between "-> FB" and END_FB');
    lines.forEach((line, index) => {
      if (!line.trim()) throw new ParseError(`FB box line ${index + 1} is empty`);
      if (line.trim() === FB_END) throw new ParseError(`${FB_END} must be the last line of the box`);
      if (/\{\{(?![^{}]*\}\})/.test(line)) throw new ParseError(`FB box line ${index + 1}: unclosed "{{"`);
      for (const chip of line.match(/\{\{([^{}]*)\}\}/g) || []) {
        if (!isPath(chip.slice(2, -2))) throw new ParseError(`FB box line ${index + 1}: only a field is allowed inside {{ }}, not ${chip}`);
      }
    });
  }

  /** Reads one "->" line (or an FB box: "cond -> FB", its lines, END_FB). Returns an error for anything the printer would not write. */
  export function parseRung(line: string): ParseResult {
    try {
      const all = line.replace(/\r/g, '').split('\n');
      const first = all[0];
      const arrow = first.indexOf('->');
      if (arrow < 0) throw new ParseError('no "->"');
      const condition = first.slice(0, arrow);
      if (first.slice(arrow + 2).trim() === 'FB') {
        if (all.length < 2 || all[all.length - 1].trim() !== FB_END) throw new ParseError(`an FB box ends with an ${FB_END} line`);
        const fb = all.slice(1, -1).map(text => text.replace(/\s+$/, ''));
        checkBoxLines(fb);
        let series: Elem[] = [];
        if (condition.trim()) series = parseRow(condition, 'row');
        return { ok: true, rung: { series, coils: [], fb } };
      }
      if (all.length > 1) throw new ParseError('a rung is one line (only an FB box has more)');
      if (!condition.trim()) throw new ParseError('the condition before "->" is empty');
      const series = parseRow(condition, 'row'), outputs = line.slice(arrow + 2).trim();
      return { ok: true, rung: outputs.startsWith('[') ? { series, coils: [], branches: parseBranches(outputs) } : { series, coils: parseCoils(outputs) } };
    } catch (error) {
      if (error instanceof ParseError) return { ok: false, error: error.message };
      throw error;
    }
  }

  // ---------- editing (P3) ----------
  // An element path walks from rung.series: [2] is item 2; [2, 'b', 1, 0] is item 0 of branch 1 of the
  // parallel at 2; [3, 'body', 0] is item 0 inside the AND loop at 3. A list path is an element path
  // without its last index; [2, 'b', 1] is also how an OR-loop branch itself is selected.
  // Contacts after the common condition start elsewhere: ['o', 1, ...] in output branch 1, ['k', 1, ...] before
  // output 1 (its CON line), ['o', 1, 'k', 2, ...] before output 2 of branch 1. A coil path is [1] or ['o', 1, 2].

  export type ElStep = number | 'b' | 'body' | 'o' | 'k';
  export type ElPath = ElStep[];

  export function cloneRung(rung: Rung): Rung {
    return JSON.parse(JSON.stringify(rung));
  }

  export function pathKey(path: ElPath): string {
    return path.join('/');
  }

  export function parsePath(key: string): ElPath {
    return key ? key.split('/').map(step => /^\d+$/.test(step) ? Number(step) : step as ElStep) : [];
  }

  /** The row a path starts in, and how many of its steps say so. */
  function rootOf(rung: Rung, path: ElPath): { list: Elem[]; steps: number } | null {
    const branch = path[0] === 'o' ? rung.branches?.[path[1] as number] : undefined;
    if (path[0] === 'o' && !branch) return null;
    const at = branch ? 2 : 0;
    if (path[at] !== 'k') return { list: branch ? branch.cond : rung.series, steps: at };
    const con = (branch || rung).coils[path[at + 1] as number]?.con;
    return con ? { list: con, steps: at + 2 } : null;
  }

  /** The list is the contacts of an output branch or of a CON line: it may be empty, and start with a loop or a contact with a condition. */
  export function isOpenList(listPath: ElPath): boolean {
    return listPath[0] === 'o' ? listPath.length === 2 || (listPath[2] === 'k' && listPath.length === 4) : listPath[0] === 'k' && listPath.length === 2;
  }

  /** The outputs a coil path is in, and its place there. */
  export function coilsAt(rung: Rung, path: ElPath): { coils: Coil[]; index: number; out?: number } | null {
    if (path[0] !== 'o') return typeof path[0] === 'number' ? { coils: rung.coils, index: path[0] } : null;
    const branch = rung.branches?.[path[1] as number];
    return branch ? { coils: branch.coils, index: path[2] as number, out: path[1] as number } : null;
  }

  export function coilAt(rung: Rung, path: ElPath): Coil | null {
    const at = coilsAt(rung, path);
    return at ? at.coils[at.index] || null : null;
  }

  /** Where an output on the condition itself goes when asked for at `index`: before the output a CON line starts from. */
  export function plainIndex(coils: Coil[], index: number): number {
    const plain = coils.filter(coil => !coil.con).length;
    return Math.min(index, plain < coils.length ? plain - 1 : plain);
  }

  /** The list of elements at a list path ([] = the rung's main row). */
  export function listAt(rung: Rung, listPath: ElPath): Elem[] | null {
    const root = rootOf(rung, listPath);
    if (!root) return null;
    let list = root.list;
    let i = root.steps;
    while (i < listPath.length) {
      const elem = list[listPath[i] as number];
      if (!elem) return null;
      if (listPath[i + 1] === 'b' && elem.kind === 'par') {
        const branch = elem.branches[listPath[i + 2] as number];
        if (!branch) return null;
        list = branch.kind === 'orEach' ? branch.body : branch.items;
        i += 3;
      } else if (listPath[i + 1] === 'body' && elem.kind === 'andEach') {
        list = elem.body;
        i += 2;
      } else {
        return null;
      }
    }
    return list;
  }

  export function elemAt(rung: Rung, path: ElPath): Elem | null {
    if (!path.length || typeof path[path.length - 1] !== 'number') return null;
    const list = listAt(rung, path.slice(0, -1));
    return list ? list[path[path.length - 1] as number] || null : null;
  }

  /** The OR-loop branch selected by [..., parIndex, 'b', j]. */
  export function branchAt(rung: Rung, path: ElPath): Branch | null {
    if (path.length < 3 || path[path.length - 2] !== 'b') return null;
    const par = elemAt(rung, path.slice(0, -2));
    return par && par.kind === 'par' ? par.branches[path[path.length - 1] as number] || null : null;
  }

  /** FOR EACH lists of the loops around a path, outermost first (the scopes its fields are read in). */
  export function loopLists(rung: Rung, path: ElPath): string[] {
    const lists: string[] = [];
    const root = rootOf(rung, path);
    if (!root) return lists;
    let list = root.list;
    let i = root.steps;
    while (i < path.length - 1) {
      const elem = list[path[i] as number];
      if (!elem) break;
      if (path[i + 1] === 'b' && elem.kind === 'par') {
        const branch = elem.branches[path[i + 2] as number];
        if (!branch) break;
        if (i + 3 > path.length - 1 && branch.kind === 'orEach') break;    // the branch itself: its list is read outside
        if (branch.kind === 'orEach') lists.push(branch.list);
        list = branch.kind === 'orEach' ? branch.body : branch.items;
        i += 3;
      } else if (path[i + 1] === 'body' && elem.kind === 'andEach') {
        lists.push(elem.list);
        list = elem.body;
        i += 2;
      } else {
        break;
      }
    }
    return lists;
  }

  /** Removes empty loops, branches and groups; a group or a set of output branches left with one plain branch melts into its row. */
  export function normalize(rung: Rung): Rung {
    const fix = (items: Elem[]): Elem[] => {
      const out: Elem[] = [];
      for (const item of items) {
        if (item.kind === 'andEach') {
          item.body = fix(item.body);
          if (item.body.length) out.push(item);
        } else if (item.kind === 'par') {
          item.branches = item.branches
            .map(branch => branch.kind === 'orEach' ? { ...branch, body: fix(branch.body) } : { ...branch, items: fix(branch.items) })
            .filter(branch => (branch.kind === 'orEach' ? branch.body : branch.items).length > 0) as Branch[];
          const only = item.branches.length === 1 ? item.branches[0] : null;
          if (only && only.kind === 'series') out.push(...only.items);
          else if (item.branches.length) out.push(item);
        } else {
          out.push(item);
        }
      }
      return out;
    };
    const fixCoils = (coils: Coil[]): void => coils.forEach(coil => { if (coil.con) coil.con = fix(coil.con); });
    rung.series = fix(rung.series);
    fixCoils(rung.coils);
    if (rung.branches) {
      rung.branches = rung.branches.filter(branch => branch.coils.length);
      rung.branches.forEach(branch => { branch.cond = fix(branch.cond); fixCoils(branch.coils); });
      if (rung.branches.length < 2) {
        // one branch left is no branch: its contacts go on in the row
        rung.branches.forEach(branch => { rung.series.push(...branch.cond); rung.coils = branch.coils; });
        delete rung.branches;
      }
    }
    return rung;
  }

  export function newContact(kind: 'tag' | 'cmp' | 'expr' = 'tag'): Contact {
    if (kind === 'cmp') return { kind: 'cmp', a: '{{Field}}', b: '#0', op: '=' };
    if (kind === 'expr') return { kind: 'expr', path: 'Field' };
    return { kind: 'tag', ref: '{{Field}}', nc: false };
  }

  export type RungEdit =
    | { op: 'insert'; listPath: ElPath; index: number; elem: Elem }
    | { op: 'remove'; path: ElPath }
    | { op: 'replace'; path: ElPath; elem: Elem }
    /** "+ OR": a new branch beside the element (added to its group when it is alone in a branch). */
    | { op: 'parallel'; path: ElPath; branch: Branch }
    | { op: 'removeBranch'; path: ElPath }
    /** `out`: the output branch the output is in. A coil with `con` is added on the same line, after the output before it. */
    | { op: 'coil'; out?: number; index: number; coil: Coil | null; insert?: boolean }
    /** An output branch at `index`; in a rung without branches its outputs become the first one. */
    | { op: 'addOut'; index: number; branch: OutBranch }
    | { op: 'removeOut'; index: number }
    | { op: 'moveOut'; index: number; to: number };

  /** A copy of the rung with one edit applied and normalized; throws with a message when it cannot apply. */
  export function editRung(rung: Rung, edit: RungEdit): Rung {
    const next = cloneRung(rung);
    const listOf = (listPath: ElPath): Elem[] => {
      const list = listAt(next, listPath);
      if (!list) throw new Error('no row at ' + pathKey(listPath));
      return list;
    };
    switch (edit.op) {
      case 'insert':
        listOf(edit.listPath).splice(edit.index, 0, JSON.parse(JSON.stringify(edit.elem)));
        break;
      case 'remove':
      case 'replace': {
        const list = listOf(edit.path.slice(0, -1));
        const index = edit.path[edit.path.length - 1] as number;
        if (!list[index]) throw new Error('no element at ' + pathKey(edit.path));
        if (edit.op === 'remove') list.splice(index, 1);
        else list[index] = JSON.parse(JSON.stringify(edit.elem));
        break;
      }
      case 'parallel': {
        const listPath = edit.path.slice(0, -1);
        const list = listOf(listPath);
        const index = edit.path[edit.path.length - 1] as number;
        const elem = list[index];
        if (!elem) throw new Error('no element at ' + pathKey(edit.path));
        const branch = JSON.parse(JSON.stringify(edit.branch)) as Branch;
        const inBranch = listPath.length >= 3 && listPath[listPath.length - 2] === 'b' ? elemAt(next, listPath.slice(0, -2)) : null;
        if (elem.kind === 'par') elem.branches.push(branch);
        else if (inBranch && inBranch.kind === 'par' && list.length === 1) inBranch.branches.splice((listPath[listPath.length - 1] as number) + 1, 0, branch);
        else list[index] = { kind: 'par', branches: [{ kind: 'series', items: [elem] }, branch] };
        break;
      }
      case 'removeBranch': {
        const par = elemAt(next, edit.path.slice(0, -2));
        if (!par || par.kind !== 'par') throw new Error('no branch at ' + pathKey(edit.path));
        par.branches.splice(edit.path[edit.path.length - 1] as number, 1);
        break;
      }
      case 'coil': {
        if (next.fb) throw new Error('an FB box stands alone: no other output on its rung');
        const branch = edit.out === undefined ? next : next.branches?.[edit.out];
        if (!branch) throw new Error('no branch ' + edit.out);
        const coils = branch.coils, coil: Coil | null = edit.coil && JSON.parse(JSON.stringify(edit.coil));
        if (coil && edit.insert) {
          if (!coil.con) coils.splice(plainIndex(coils, edit.index), 0, coil);
          else if (edit.index && (coils[edit.index]?.con || edit.index === coils.length)) coils.splice(edit.index, 0, coil);
          else throw new Error('CON goes on from the last output of a condition: pick that one, or give this output a branch of its own');
        } else if (coil) {
          const con = coil.con || coils[edit.index]?.con;
          coils[edit.index] = con ? { ...coil, con } : coil;
        } else {
          if (coils.length < 2 && !next.branches) throw new Error('a rung needs at least one output');
          // the contacts before a removed output still lead to the ones after it on the line
          const after = coils[edit.index + 1], [gone] = coils.splice(edit.index, 1);
          if (after?.con && !edit.index) {
            (branch === next ? next.series : (branch as OutBranch).cond).push(...after.con);
            delete after.con;
          } else if (after?.con && gone.con) after.con.unshift(...gone.con);
        }
        break;
      }
      case 'addOut':
        if (next.fb) throw new Error('an FB box stands alone: no other output on its rung');
        if (!next.branches) { next.branches = [{ cond: [], coils: next.coils }]; next.coils = []; }
        next.branches.splice(edit.index, 0, JSON.parse(JSON.stringify(edit.branch)));
        break;
      case 'removeOut':
      case 'moveOut': {
        const out = next.branches?.splice(edit.index, 1)[0];
        if (!out) throw new Error('no branch ' + edit.index);
        if (edit.op === 'moveOut') next.branches!.splice(edit.to, 0, out);
        break;
      }
    }
    normalize(next);
    if (!next.series.length && !next.fb) throw new Error('a rung needs at least one contact');
    return next;
  }

  /** An operand as typed: address characters and {{field}} chips (MR100, T#2S, #{{StepValue}}). */
  /** A compare taken from a field: {{{compare}}} -> "compare"; null for a fixed operator. */
  export function cmpField(op: string): string | null {
    const match = op.match(/^\{\{\{([^{}]+)\}\}\}$/);
    return match ? match[1] : null;
  }

  export function isOperand(text: string): boolean {
    const match = text.match(OPERAND);
    return !!match && match[0] === text && operandOk(text);
  }

  export interface LadderExprApi {
    FB_END: string;
    parseRung(line: string): ParseResult;
    printRung(rung: Rung): string;
    printCondition(series: Elem[]): string;
    isPath(text: string): boolean;
    pathSegment(name: string): string;
    pathSegments(path: string): string[];
    fieldStep<T extends FieldNode<T>>(node: T, segment: string): T | null;
    typedSplits(typed: string): { parent: string; prefix: string }[];
    isOperand(text: string): boolean;
    cmpField(op: string): string | null;
    pathKey(path: ElPath): string;
    parsePath(key: string): ElPath;
    listAt(rung: Rung, listPath: ElPath): Elem[] | null;
    elemAt(rung: Rung, path: ElPath): Elem | null;
    branchAt(rung: Rung, path: ElPath): Branch | null;
    loopLists(rung: Rung, path: ElPath): string[];
    isOpenList(listPath: ElPath): boolean;
    coilsAt(rung: Rung, path: ElPath): { coils: Coil[]; index: number; out?: number } | null;
    coilAt(rung: Rung, path: ElPath): Coil | null;
    plainIndex(coils: Coil[], index: number): number;
    editRung(rung: Rung, edit: RungEdit): Rung;
    newContact(kind?: 'tag' | 'cmp' | 'expr'): Contact;
    cloneRung(rung: Rung): Rung;
  }

  export const api: LadderExprApi = {
    FB_END, parseRung, printRung, printCondition, isPath, pathSegment, pathSegments, fieldStep, typedSplits, isOperand, cmpField, pathKey, parsePath, listAt, elemAt, branchAt,
    loopLists, isOpenList, coilsAt, coilAt, plainIndex, editRung, newContact, cloneRung
  };
}
