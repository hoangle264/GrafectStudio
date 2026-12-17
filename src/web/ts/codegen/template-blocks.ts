// Block form of a Keyence .hbs template (docs/DESIGN_TEMPLATE_BLOCKS.md): the file as nested blocks
// (IF / FOR EACH / rung / comment ...). Only the canonical form is read: every block tag on a line of its
// own, no indentation, no "~". check() parses, prints back and compares, so a file opens as blocks only
// when nothing in it would change; any other file stays a Text-mode file. Pure logic, no DOM.
namespace GrafcetStudioTemplateBlocks {
  type Rung = GrafcetStudioLadderExpr.Rung;

  export type CondOp = 'truthy' | 'falsy' | 'eq' | 'ne';
  /** One test of an IF. `value` is the literal as written: "text", 10 or true. */
  export interface Cond { field: string; op: CondOp; value?: string }

  export type Block =
    | { kind: 'comment'; text: string }                  // ;text  (may hold {{field}} chips)
    | { kind: 'note'; lines: string[] }                  // {{!-- ... --}}: not written to the output
    | { kind: 'blank' }
    | { kind: 'if'; join: 'and' | 'or'; conds: Cond[]; then: Block[]; else: Block[] | null }
    | { kind: 'each'; list: string; body: Block[] }
    | { kind: 'rung'; rung: Rung }
    | { kind: 'output'; helper: '' | 'renderDevice'; path: string };   // {{field}} or {{renderDevice field}}

  export type CheckResult = { ok: true; blocks: Block[] } | { ok: false; line: number; message: string };

  class BlockError extends Error {
    constructor(readonly line: number, message: string) { super(message); }
  }

  const ladder = (): GrafcetStudioLadderExpr.LadderExprApi => GrafcetStudioLadderExpr.api;

  /** Lines without line-end differences, trailing spaces or trailing empty lines. */
  export function normalizeLines(text: string): string[] {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').map(line => line.replace(/\s+$/, ''));
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    return lines;
  }

  // ---------- conditions ----------

  /** Splits "a (eq b \"x y\") c" at top-level spaces, keeping brackets and quotes together. */
  function splitArgs(text: string): string[] {
    const parts: string[] = [];
    let depth = 0, quoted = false, current = '';
    for (const ch of text.trim()) {
      if (ch === '"') quoted = !quoted;
      else if (!quoted && ch === '(') depth++;
      else if (!quoted && ch === ')') depth--;
      if (!quoted && depth === 0 && /\s/.test(ch)) {
        if (current) parts.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    if (current) parts.push(current);
    return parts;
  }

  const LITERAL = /^(?:"[^"]*"|-?\d+(?:\.\d+)?|true|false)$/;

  function parseAtom(text: string): Cond | null {
    if (ladder().isPath(text)) return { field: text, op: 'truthy' };
    const m = text.match(/^\((not|eq|ne)\s+(.*)\)$/);
    if (!m) return null;
    const args = splitArgs(m[2]);
    if (m[1] === 'not') return args.length === 1 && ladder().isPath(args[0]) ? { field: args[0], op: 'falsy' } : null;
    if (args.length !== 2 || !ladder().isPath(args[0]) || !LITERAL.test(args[1])) return null;
    return { field: args[0], op: m[1] as CondOp, value: args[1] };
  }

  function parseCondition(text: string): { join: 'and' | 'or'; conds: Cond[] } | null {
    const group = text.match(/^\((and|or)\s+(.*)\)$/);
    if (group) {
      const conds = splitArgs(group[2]).map(parseAtom);
      if (conds.length < 2 || conds.some(cond => !cond)) return null;
      return { join: group[1] as 'and' | 'or', conds: conds as Cond[] };
    }
    const atom = parseAtom(text);
    return atom ? { join: 'and', conds: [atom] } : null;
  }

  function printAtom(cond: Cond): string {
    if (cond.op === 'truthy') return cond.field;
    if (cond.op === 'falsy') return `(not ${cond.field})`;
    return `(${cond.op} ${cond.field} ${cond.value ?? '""'})`;
  }

  export function printCondition(join: 'and' | 'or', conds: Cond[]): string {
    return conds.length === 1 ? printAtom(conds[0]) : `(${join} ${conds.map(printAtom).join(' ')})`;
  }

  // ---------- parser ----------

  type Frame =
    | { kind: 'if'; block: Extract<Block, { kind: 'if' }>; line: number }
    | { kind: 'each'; block: Extract<Block, { kind: 'each' }>; line: number };

  function chipsArePaths(text: string, line: number): void {
    if (text.includes('{{{')) throw new BlockError(line, '"{{{field}}}" is not used in block form: write {{field}}');
    for (const chip of text.match(/\{\{[^{}]*\}\}/g) || []) {
      if (!ladder().isPath(chip.slice(2, -2))) throw new BlockError(line, `"${chip}": only {{field}} is allowed in a comment`);
    }
    if (/\{\{(?![^{}]*\}\})/.test(text)) throw new BlockError(line, 'unclosed "{{"');
  }

  export function parse(text: string): Block[] {
    const lines = normalizeLines(text);
    const root: Block[] = [];
    const stack: Frame[] = [];
    const target = (): Block[] => {
      const top = stack[stack.length - 1];
      if (!top) return root;
      if (top.kind === 'each') return top.block.body;
      return top.block.else || top.block.then;
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const n = i + 1;
      if (line === '') { target().push({ kind: 'blank' }); continue; }

      if (line.startsWith('{{!--')) {
        if (line.endsWith('--}}') && line.length >= 9) {
          target().push({ kind: 'note', lines: [line.slice(5, -4).trim()] });
          continue;
        }
        const noteLines = [line.slice(5).trim()];
        let j = i + 1;
        while (j < lines.length && lines[j] !== '--}}') {
          if (lines[j].includes('--}}')) throw new BlockError(j + 1, 'a multi-line {{!-- note must end with "--}}" on a line of its own');
          noteLines.push(lines[j]);
          j++;
        }
        if (j >= lines.length) throw new BlockError(n, 'the {{!-- note is not closed with "--}}"');
        target().push({ kind: 'note', lines: noteLines });
        i = j;
        continue;
      }

      if (/^\s/.test(line)) throw new BlockError(n, 'indented line (block form has no indentation)');

      if (line.startsWith(';')) {
        chipsArePaths(line, n);
        target().push({ kind: 'comment', text: line.slice(1) });
        continue;
      }

      const tag = line.match(/^\{\{([^{}]*)\}\}$/);
      if (tag) {
        const inner = tag[1];
        if (/^~|~$/.test(inner)) throw new BlockError(n, '"~" is not used in block form');
        const open = inner.match(/^#(if|each|unless|with)\s+(.+)$/);
        if (open && open[1] === 'if') {
          const condition = parseCondition(open[2].trim());
          if (!condition) throw new BlockError(n, `IF condition "${open[2].trim()}" is not one of: field, (not field), (eq field value), (ne field value), (and ...), (or ...)`);
          const block: Extract<Block, { kind: 'if' }> = { kind: 'if', join: condition.join, conds: condition.conds, then: [], else: null };
          target().push(block);
          stack.push({ kind: 'if', block, line: n });
        } else if (open && open[1] === 'each') {
          if (!ladder().isPath(open[2].trim())) throw new BlockError(n, `FOR EACH needs a list field, not "${open[2].trim()}"`);
          const block: Extract<Block, { kind: 'each' }> = { kind: 'each', list: open[2].trim(), body: [] };
          target().push(block);
          stack.push({ kind: 'each', block, line: n });
        } else if (open) {
          throw new BlockError(n, open[1] === 'unless' ? '{{#unless}} is not used in block form: write {{#if (not field)}}' : `{{#${open[1]}}} is not a block`);
        } else if (inner === 'else') {
          const top = stack[stack.length - 1];
          if (!top || top.kind !== 'if' || top.block.else) throw new BlockError(n, '{{else}} without an open IF');
          top.block.else = [];
        } else if (inner === '/if' || inner === '/each') {
          const top = stack.pop();
          if (!top || '/' + top.kind !== inner) throw new BlockError(n, `{{${inner}}} does not close the open block`);
        } else if (ladder().isPath(inner)) {
          target().push({ kind: 'output', helper: '', path: inner });
        } else if (/^renderDevice\s+\S+$/.test(inner) && ladder().isPath(inner.split(/\s+/)[1])) {
          target().push({ kind: 'output', helper: 'renderDevice', path: inner.split(/\s+/)[1] });
        } else {
          throw new BlockError(n, `"{{${inner}}}" is not a block`);
        }
        continue;
      }

      if (line.includes('->')) {
        // an FB box: "cond -> FB", its lines as typed, END_FB
        let text = line;
        if (/->\s*FB$/.test(line)) {
          const end = lines.indexOf(ladder().FB_END, i + 1);
          if (end < 0) throw new BlockError(n, `the FB box is not closed with ${ladder().FB_END}`);
          text = lines.slice(i, end + 1).join('\n');
          i = end;
        }
        const result = ladder().parseRung(text);
        if (!result.ok) throw new BlockError(n, 'rung: ' + result.error);
        target().push({ kind: 'rung', rung: result.rung });
        continue;
      }

      throw new BlockError(n, 'not a block (comment ";", IF, FOR EACH, rung "->", note or {{field}})');
    }

    const open = stack.pop();
    if (open) throw new BlockError(open.line, `{{#${open.kind}}} is not closed`);
    return root;
  }

  // ---------- printer ----------

  function printInto(blocks: Block[], out: string[]): void {
    for (const block of blocks) {
      switch (block.kind) {
        case 'comment': out.push(';' + block.text); break;
        case 'note':
          if (block.lines.length === 1) out.push(`{{!-- ${block.lines[0]} --}}`);
          else out.push('{{!--' + (block.lines[0] ? ' ' + block.lines[0] : ''), ...block.lines.slice(1), '--}}');
          break;
        case 'blank': out.push(''); break;
        case 'if':
          out.push(`{{#if ${printCondition(block.join, block.conds)}}}`);
          printInto(block.then, out);
          if (block.else) {
            out.push('{{else}}');
            printInto(block.else, out);
          }
          out.push('{{/if}}');
          break;
        case 'each':
          out.push(`{{#each ${block.list}}}`);
          printInto(block.body, out);
          out.push('{{/each}}');
          break;
        case 'rung': out.push(...ladder().printRung(block.rung).split('\n')); break;
        case 'output': out.push(block.helper ? `{{${block.helper} ${block.path}}}` : `{{${block.path}}}`); break;
      }
    }
  }

  export function printLines(blocks: Block[]): string[] {
    const out: string[] = [];
    printInto(blocks, out);
    return out;
  }

  export function print(blocks: Block[]): string {
    return printLines(blocks).join('\n') + '\n';
  }

  /** Blocks of `text` when it is in block form and prints back unchanged; else the first line that is not. */
  export function check(text: string): CheckResult {
    let blocks: Block[];
    try {
      blocks = parse(text);
    } catch (error) {
      if (error instanceof BlockError) return { ok: false, line: error.line, message: error.message };
      throw error;
    }
    const original = normalizeLines(text);
    const printed = printLines(blocks).map(line => line.replace(/\s+$/, ''));
    const count = Math.max(original.length, printed.length);
    for (let i = 0; i < count; i++) {
      if (original[i] !== printed[i]) {
        return { ok: false, line: i + 1, message: printed[i] === undefined ? 'unexpected line' : `not in block form; block form writes it as: ${printed[i]}` };
      }
    }
    return { ok: true, blocks };
  }

  // ---------- editing (P2) ----------
  // An address walks from the top list down: [2, 'then', 0] is block 0 of the THEN branch of block 2.
  // A list address ends with a branch key ([] is the top list, [2, 'then'] the THEN branch of block 2).

  export type Step = number | 'then' | 'else' | 'body';
  export type Addr = Step[];
  export type NewKind = 'if' | 'each' | 'rung' | 'fb' | 'comment' | 'note' | 'output' | 'blank';

  export function addrKey(addr: Addr): string {
    return addr.join('/');
  }

  export function parseAddr(key: string): Addr {
    return key ? key.split('/').map(step => /^\d+$/.test(step) ? Number(step) : step as Step) : [];
  }

  export function clone(blocks: Block[]): Block[] {
    return JSON.parse(JSON.stringify(blocks));
  }

  export function listAt(blocks: Block[], listAddr: Addr): Block[] | null {
    let list: Block[] = blocks;
    for (let i = 0; i < listAddr.length; i += 2) {
      const block = list[listAddr[i] as number];
      const key = listAddr[i + 1];
      if (!block) return null;
      if (key === 'body' && block.kind === 'each') list = block.body;
      else if (key === 'then' && block.kind === 'if') list = block.then;
      else if (key === 'else' && block.kind === 'if' && block.else) list = block.else;
      else return null;
    }
    return list;
  }

  export function blockAt(blocks: Block[], addr: Addr): Block | null {
    if (!addr.length) return null;
    const list = listAt(blocks, addr.slice(0, -1));
    return list ? list[addr[addr.length - 1] as number] || null : null;
  }

  /** FOR EACH lists around a list, outermost first: the scopes its fields are read in. */
  export function eachChain(blocks: Block[], listAddr: Addr): string[] {
    const chain: string[] = [];
    let list: Block[] = blocks;
    for (let i = 0; i < listAddr.length; i += 2) {
      const block = list[listAddr[i] as number];
      if (!block) break;
      if (block.kind === 'each' && listAddr[i + 1] === 'body') { chain.push(block.list); list = block.body; }
      else if (block.kind === 'if') list = (listAddr[i + 1] === 'else' ? block.else : block.then) || [];
      else break;
    }
    return chain;
  }

  /** A copy of `blocks` with `block` inserted at `index` of the list at `listAddr`. */
  export function insertAt(blocks: Block[], listAddr: Addr, index: number, block: Block): Block[] {
    const next = clone(blocks);
    const list = listAt(next, listAddr);
    if (!list) throw new Error('no list at ' + addrKey(listAddr));
    list.splice(Math.max(0, Math.min(index, list.length)), 0, clone([block])[0]);
    return next;
  }

  export function removeAt(blocks: Block[], addr: Addr): Block[] {
    const next = clone(blocks);
    const list = listAt(next, addr.slice(0, -1));
    if (!list || !list[addr[addr.length - 1] as number]) throw new Error('no block at ' + addrKey(addr));
    list.splice(addr[addr.length - 1] as number, 1);
    return next;
  }

  /** Moves a block; null when the target is inside the block itself. */
  export function moveTo(blocks: Block[], from: Addr, toList: Addr, toIndex: number): Block[] | null {
    const block = blockAt(blocks, from);
    if (!block) return null;
    const isPrefix = (a: Addr, b: Addr): boolean => a.length <= b.length && a.every((step, i) => step === b[i]);
    if (isPrefix(from, toList)) return null;
    const fromList = from.slice(0, -1);
    const fromIndex = from[from.length - 1] as number;
    const target = toList.slice();
    let index = toIndex;
    if (target.length > fromList.length && isPrefix(fromList, target) && (target[fromList.length] as number) > fromIndex) {
      target[fromList.length] = (target[fromList.length] as number) - 1;
    }
    if (addrKey(target) === addrKey(fromList) && index > fromIndex) index--;
    return insertAt(removeAt(blocks, from), target, index, block);
  }

  /** A new block from the palette; placeholder names (Field, List, Target) show as "not found" until replaced. */
  export function newBlock(kind: NewKind): Block {
    switch (kind) {
      case 'if': return { kind: 'if', join: 'and', conds: [{ field: 'Field', op: 'truthy' }], then: [], else: null };
      case 'each': return { kind: 'each', list: 'List', body: [] };
      case 'rung': return { kind: 'rung', rung: { series: [{ kind: 'tag', ref: '{{Field}}', nc: false }], coils: [{ instr: 'OUT', operands: ['{{Target}}'] }] } };
      case 'fb': return { kind: 'rung', rung: { series: [{ kind: 'tag', ref: '{{Field}}', nc: false }], coils: [], fb: ['FBCALL {{Field}}'] } };
      case 'comment': return { kind: 'comment', text: 'comment' };
      case 'note': return { kind: 'note', lines: ['note'] };
      case 'output': return { kind: 'output', helper: '', path: 'Field' };
      case 'blank': return { kind: 'blank' };
    }
  }

  /** IF value as typed -> literal: numbers and true/false stay bare, anything else is quoted. */
  export function valueLiteral(typed: string): string {
    const text = typed.trim();
    return /^(?:-?\d+(?:\.\d+)?|true|false)$/.test(text) ? text : '"' + text.replace(/"/g, '') + '"';
  }

  export function valueText(literal: string | undefined): string {
    return (literal || '').replace(/^"(.*)"$/, '$1');
  }

  export interface TemplateBlocksApi {
    check(text: string): CheckResult;
    parse(text: string): Block[];
    print(blocks: Block[]): string;
    printCondition(join: 'and' | 'or', conds: Cond[]): string;
    addrKey(addr: Addr): string;
    parseAddr(key: string): Addr;
    clone(blocks: Block[]): Block[];
    listAt(blocks: Block[], listAddr: Addr): Block[] | null;
    blockAt(blocks: Block[], addr: Addr): Block | null;
    eachChain(blocks: Block[], listAddr: Addr): string[];
    insertAt(blocks: Block[], listAddr: Addr, index: number, block: Block): Block[];
    removeAt(blocks: Block[], addr: Addr): Block[];
    moveTo(blocks: Block[], from: Addr, toList: Addr, toIndex: number): Block[] | null;
    newBlock(kind: NewKind): Block;
    valueLiteral(typed: string): string;
    valueText(literal: string | undefined): string;
  }

  export const api: TemplateBlocksApi = {
    check, parse, print, printCondition, addrKey, parseAddr, clone, listAt, blockAt, eachChain,
    insertAt, removeAt, moveTo, newBlock, valueLiteral, valueText
  };
}
