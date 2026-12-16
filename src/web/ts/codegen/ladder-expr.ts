// Ladder rung <-> one "->" line of a Keyence template (docs/DESIGN_TEMPLATE_BLOCKS.md).
// The printer writes the canonical form; the parser reads back only that form (the block editor
// checks parse -> print == original, so anything else stays a Text-mode file). Pure logic, no DOM.
//
// Canonical form, by example:
//   {{DoneAddress}}{{#each Actions}}{{#if Complete.Address}} & {{Complete.Address}}{{/if}}{{/each}} -> OUT {{NextExecAddress}}
//   ({{#each FlowGroups}} | ({{StepCondition}}){{#if Skip}} & !{{Skip}}{{/if}}{{/each}} | MR100) -> SET {{Out}}, RES {{Home}}
// Joiners are written before each looped or guarded item; the C# side ignores one at the start of a group.
namespace GrafcetStudioLadderExpr {
  export type CmpOp = '=' | '<>' | '<' | '>' | '<=' | '>=';
  export type Instr = 'OUT' | 'SET' | 'RES' | 'RST' | 'MOV';

  /** `guard`: the contact is there only when that field is truthy ({{#if guard}} & X{{/if}}). */
  export type Contact =
    | { kind: 'tag'; ref: string; nc: boolean; edge?: 'P' | 'F'; guard?: string }
    | { kind: 'cmp'; a: string; b: string; op: CmpOp; guard?: string }
    | { kind: 'expr'; path: string; guard?: string };
  export interface Par { kind: 'par'; branches: Branch[] }
  /** AND of `body` for each item of `list` (that passes `filter`). */
  export interface AndEach { kind: 'andEach'; list: string; filter?: string; body: Elem[] }
  export type Elem = Contact | Par | AndEach;
  /** A parallel branch: a series, or one branch per item of `list` (that passes `filter`). */
  export type Branch =
    | { kind: 'series'; items: Elem[] }
    | { kind: 'orEach'; list: string; filter?: string; body: Elem[] };
  export interface Coil { instr: Instr; operands: string[] }
  export interface Rung { series: Elem[]; coils: Coil[] }

  export type ParseResult = { ok: true; rung: Rung } | { ok: false; error: string };

  const INSTRS: Instr[] = ['OUT', 'SET', 'RES', 'RST', 'MOV'];
  const CMP_OPS: CmpOp[] = ['<=', '>=', '<>', '=', '<', '>'];
  /** A Handlebars path: this, name.sub, ../name, @root.name, @key, list.[0].name. */
  const PATH = /^(?:\.\.\/)*(?:this|@?[A-Za-z_][\w@]*(?:\.(?:[\w@]+|\[[^\]{}]+\]))*)$/;
  /** An operand: address characters and {{path}} chips, e.g. MR100, T#2S, #{{StepValue}}, {{Cyl.Out}}. */
  const OPERAND = /^(?:[A-Za-z0-9_.@#$]|\{\{(?![\s#/!>~])[^{}]+\}\})+/;

  export function isPath(text: string): boolean {
    return PATH.test(text.trim());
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

  function printSeries(items: Elem[]): string {
    let out = '';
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
        out += loopOpen(branch.list, branch.filter) + ' | ' + printSeries(branch.body) + loopClose(branch.filter);
      } else {
        out += (index ? ' | ' : '') + printSeries(branch.items);
      }
    });
    return '(' + out + ')';
  }

  export function printCondition(series: Elem[]): string {
    return printSeries(series);
  }

  export function printRung(rung: Rung): string {
    return printSeries(rung.series) + ' -> ' + rung.coils.map(coil => [coil.instr, ...coil.operands].join(' ')).join(', ');
  }

  // ---------- parser ----------

  type Token =
    | { t: 'op'; v: string }                         // & | ! ( ) , and compare operators
    | { t: 'operand'; v: string }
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
      const body = this.series();
      if (filter !== undefined) this.expect('endif', '{{/if}}');
      this.expect('endeach', '{{/each}}');
      return filter !== undefined ? { list, filter, body } : { list, body };
    }

    series(): Elem[] {
      const items: Elem[] = [];
      for (;;) {
        const tk = this.peek();
        if (!tk || tk.t === 'endif' || tk.t === 'endeach' || this.isOp('|') || this.isOp(')')) break;
        if (tk.t === 'each') {
          if (this.loopJoiner() !== '&') break;               // an OR loop: a branch of the enclosing group
          if (!items.length) throw new ParseError('a loop cannot be the first contact of a row');
          items.push({ kind: 'andEach', ...this.loop('&') });
        } else if (tk.t === 'if') {
          if (!items.length) throw new ParseError('a contact with a condition cannot be the first of a row');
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
          branches.push({ kind: 'series', items: this.series() });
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
      const operand = this.expect('operand', 'a contact');
      if (operand.v === 'CMP' && this.isOp('(')) {
        if (nc) throw new ParseError('"!CMP(...)" cannot be drawn as ladder');
        this.take();
        const a = this.expect('operand', 'a CMP operand').v;
        this.expectOp(',');
        const b = this.expect('operand', 'a CMP operand').v;
        this.expectOp(',');
        const op = this.take();
        if (op.t !== 'op' || !CMP_OPS.includes(op.v as CmpOp)) throw new ParseError('expected a compare operator (=, <>, <, >, <=, >=)');
        this.expectOp(')');
        return { kind: 'cmp', a, b, op: op.v as CmpOp };
      }
      const edge = this.peek()?.t === 'edge' ? (this.take().v as 'P' | 'F') : undefined;
      return edge ? { kind: 'tag', ref: operand.v, nc, edge } : { kind: 'tag', ref: operand.v, nc };
    }
  }

  function parseCoils(text: string): Coil[] {
    return text.split(',').map(part => {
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
    });
  }

  /** Reads one "->" line. Returns an error for anything the printer would not write. */
  export function parseRung(line: string): ParseResult {
    try {
      const arrow = line.indexOf('->');
      if (arrow < 0) throw new ParseError('no "->"');
      const condition = line.slice(0, arrow);
      if (!condition.trim()) throw new ParseError('the condition before "->" is empty');
      const parser = new Parser(tokenize(condition));
      const series = parser.series();
      if (!parser.done) throw new ParseError('unexpected text after the condition');
      return { ok: true, rung: { series, coils: parseCoils(line.slice(arrow + 2)) } };
    } catch (error) {
      if (error instanceof ParseError) return { ok: false, error: error.message };
      throw error;
    }
  }

  export interface LadderExprApi {
    parseRung(line: string): ParseResult;
    printRung(rung: Rung): string;
    printCondition(series: Elem[]): string;
    isPath(text: string): boolean;
  }

  export const api: LadderExprApi = { parseRung, printRung, printCondition, isPath };
}
