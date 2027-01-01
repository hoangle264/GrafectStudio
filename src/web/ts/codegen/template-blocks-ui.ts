// Blocks view of a template (docs/DESIGN_TEMPLATE_BLOCKS.md). Layout after TwinCAT HMI "Actions and conditions":
// a palette on the left (blocks + the fields in scope at the selected block), the template on the right as
// nested IF / FOR EACH blocks with field chips, each "->" line drawn as a ladder row.
// P2: drag and drop, double-click to edit, IF tests, delete, fold, undo.
// P3: rungs edited as ladder - pick a contact / loop / output, change it from the toolbar under the rung,
// double-click an operand to type it (fields in scope are suggested) or drop a field on it.
// Every edit prints the blocks back to text and hands it to the Template Editor (hooks.commit), which re-renders.
namespace GrafcetStudioTemplateBlocksUi {
  type Block = GrafcetStudioTemplateBlocks.Block;
  type Cond = GrafcetStudioTemplateBlocks.Cond;
  type Addr = GrafcetStudioTemplateBlocks.Addr;
  type NewKind = GrafcetStudioTemplateBlocks.NewKind;
  type Elem = GrafcetStudioLadderExpr.Elem;
  type Contact = GrafcetStudioLadderExpr.Contact;
  type Rung = GrafcetStudioLadderExpr.Rung;
  type Coil = GrafcetStudioLadderExpr.Coil;
  type ElPath = GrafcetStudioLadderExpr.ElPath;

  export type VarNode = { name: string; kind: string; sample?: string | null; children: VarNode[] };
  export interface Hooks {
    /** Fields of the template's data (null while not loaded). */
    variables(): VarNode | null;
    /** New template text after an edit. */
    commit(text: string): void;
    status(message: string): void;
  }

  type FieldDrag = { path: string; level: number; chain: string[]; kind: string };
  type Drag = { move: string } | { add: NewKind } | { field: FieldDrag };
  /** Where fields are read: the data scopes (outermost first) and how many FOR EACH levels deep. */
  type Ctx = { depth: number; scopes: VarNode[] | null };

  const T = (): GrafcetStudioTemplateBlocks.TemplateBlocksApi => GrafcetStudioTemplateBlocks.api;
  const UNKNOWN: VarNode = { name: '', kind: 'unknown', children: [] };

  const PALETTE: [NewKind, string, string][] = [
    ['if', 'IF', 'IF / ELSE on fields'],
    ['each', 'FOR EACH', 'Repeat for each item of a list'],
    ['rung', 'RUNG', 'Ladder rung (one "->" line)'],
    ['fb', 'FB BOX', 'Function block call: a box whose lines you type in Properties, after an optional condition'],
    ['comment', '; COMMENT', 'Comment line written to the output'],
    ['note', 'NOTE', 'Note for template readers, not written'],
    ['output', 'WRITE FIELD', 'Write a field value on its own line'],
    ['blank', 'BLANK LINE', 'Empty line']
  ];

  let model: Block[] = [];
  let hooks: Hooks | null = null;
  let root: HTMLElement | null = null;
  let selected = '';
  const folded = new Set<string>();
  let undoStack: string[] = [];
  let redoStack: string[] = [];
  let lastText = '';
  let editing: { key: string; what: string; ci: number; el?: string; op?: string } | null = null;
  let dragging: Drag | null = null;
  /** The picked part of a rung (contact, loop, OR branch or output) and the rung block it is in. */
  let picked: { block: string; el: string } | null = null;

  function esc(text: string): string {
    return String(text ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ---------- fields in scope ----------

  /** A Handlebars path against the scope stack; UNKNOWN inside a list that was not found (nothing to check). */
  function resolve(path: string, scopes: VarNode[]): VarNode | null {
    let rest = path.trim();
    let up = 0;
    while (rest.startsWith('../')) { up++; rest = rest.slice(3); }
    let base: VarNode | undefined = scopes[scopes.length - 1 - up];
    if (rest === '@root' || rest.startsWith('@root.')) { base = scopes[0]; rest = rest.slice(6); }
    if (!base) return null;
    let node: VarNode | null = base;
    for (const part of L().pathSegments(rest)) {
      if (node === UNKNOWN) return UNKNOWN;
      if (!node) return null;
      if (part.startsWith('@')) return UNKNOWN;
      node = L().fieldStep(node, part);
    }
    return node;
  }

  function topCtx(): Ctx {
    const data = hooks ? hooks.variables() : null;
    return { depth: 0, scopes: data ? [data] : null };
  }

  function inList(ctx: Ctx, list: string): Ctx {
    return { depth: ctx.depth + 1, scopes: ctx.scopes ? [...ctx.scopes, resolve(list, ctx.scopes) || UNKNOWN] : null };
  }

  function ctxFor(chain: string[]): Ctx {
    return chain.reduce(inList, topCtx());
  }

  // ---------- chips ----------

  /** E: field of the item being looped, ↑: outer scope (../), R: top-level data; red when not found here. */
  function chip(path: string, ctx: Ctx): string {
    const kind = path.startsWith('../') ? { letter: '↑', css: 'up', hint: 'outer scope' }
      : path.startsWith('@root') || ctx.depth === 0 ? { letter: 'R', css: 'root', hint: 'top-level data' }
      : { letter: 'E', css: 'item', hint: 'field of the current item' };
    const found = ctx.scopes ? resolve(path, ctx.scopes) : UNKNOWN;
    const missing = !found && !/^(true|false)$/.test(path);
    const sample = found && found !== UNKNOWN && found.sample ? ' = ' + found.sample : '';
    const name = path.replace(/^(\.\.\/)+/, '');
    const title = `{{${path}}} - ${missing ? 'NOT FOUND here' : kind.hint + sample}`;
    return `<span class="tb-chip tb-chip-${kind.css}${missing ? ' tb-chip-missing' : ''}" title="${esc(title)}"><i>${kind.letter}</i>${esc(name)}</span>`;
  }

  function withChips(text: string, ctx: Ctx): string {
    return text.split(/(\{\{[^{}]+\}\})/).map(part => {
      const m = part.match(/^\{\{([^{}]+)\}\}$/);
      return m ? chip(m[1].trim(), ctx) : esc(part);
    }).join('');
  }

  // ---------- ladder (pick a contact or output, toolbar below the rung) ----------
  // Element keys: "e:<path>" a contact / AND loop, "b:<path>" an OR-loop branch, "c:<coil path>" an output.

  const L = (): GrafcetStudioLadderExpr.LadderExprApi => GrafcetStudioLadderExpr.api;
  /** Operands that hold a field path (no {{ }}); the others hold an address or {{field}} chips. */
  const PATH_OPS = ['path', 'guard', 'list', 'filter'];
  /** Operands that may be left out: empty removes them ("only if" of a contact, filter of a loop). */
  const OPTIONAL_OPS = ['guard', 'filter'];

  function opSlot(el: string, op: string, inner: string): string {
    return `<span class="tb-opslot" data-edit="op" data-slot="op" data-el="${el}" data-op="${op}" title="Double-click to type, or drop a field">${inner}</span>`;
  }

  function pickedCss(blockKey: string, el: string): string {
    return picked && picked.block === blockKey && picked.el === el ? ' is-picked' : '';
  }

  // ---------- ladder grid (KV STUDIO / TIA style) ----------
  // One cell per contact / output: field name above, symbol on the wire, sample value (or "if <field>") below.
  // An SVG layer draws rails, wires and symbols; the cells are HTML on top, so picking, typing and dropping work as before.

  const CW = 112;   // cell width
  const CH = 76;    // cell (row) height: loop label on top, field name, symbol on the wire, sample below
  const WY = 48;    // wire height inside a row
  const PAD = 10;   // room left of the left rail and right of the right rail
  // A rung is drawn at least MIN_COLS cells wide (6 logic + 1 output): a short rung gets a longer wire
  // before its outputs, so the right rails line up. A longer rung keeps its own length.
  const MIN_COLS = 7;
  const DEFAULT_RAIL = PAD + MIN_COLS * CW;

  type Size = { w: number; h: number };

  function seriesSize(items: Elem[]): Size {
    let w = 0;
    let h = 1;
    items.forEach(item => { const size = elemSize(item); w += size.w; h = Math.max(h, size.h); });
    return { w, h };
  }

  function elemSize(item: Elem): Size {
    if (item.kind === 'andEach') return seriesSize(item.body);
    if (item.kind === 'par') {
      let w = 1;
      let h = 0;
      item.branches.forEach(branch => {
        const size = seriesSize(branch.kind === 'series' ? branch.items : branch.body);
        w = Math.max(w, size.w);
        h += size.h;
      });
      return { w, h: Math.max(h, 1) };
    }
    return { w: 1, h: 1 };
  }

  /** Outputs on one condition, in cells: `line` = the CON line of the last one up to its outputs at the rail, `tail` = how many those are. */
  type OutSize = { line: number; tail: number; plain: number; h: number };

  function outSize(coils: Coil[]): OutSize {
    const plain = coils.filter(coil => !coil.con).length;
    // KV STUDIO puts the last outputs with nothing between them at the rail, whatever comes before them right after the logic
    let from = coils.length - 1;
    while (from >= plain && !coils[from].con!.length) from--;
    let line = 0;
    let h = 1;
    coils.slice(plain - 1).forEach((coil, i) => {
      const size = seriesSize(coil.con || []);
      line += size.w + (plain - 1 + i < from ? 1 : 0);
      h = Math.max(h, size.h);
    });
    return { line, tail: coils.length - from, plain, h: plain - 1 + h };
  }

  type FieldInfo = { css: string; hint: string; found: VarNode | null; missing: boolean };

  /** Same reading as chip(): item (E) / outer (↑) / top level (R), red when the field is not in scope. */
  function fieldInfo(path: string, ctx: Ctx): FieldInfo {
    const kind = path.startsWith('../') ? { css: 'up', hint: 'outer scope' }
      : path.startsWith('@root') || ctx.depth === 0 ? { css: 'root', hint: 'top-level data' }
      : { css: 'item', hint: 'field of the current item' };
    const found = ctx.scopes ? resolve(path, ctx.scopes) : UNKNOWN;
    return { ...kind, found, missing: !found && !/^(true|false)$/.test(path) };
  }

  function shortName(path: string): string {
    const bare = path.replace(/^(\.\.\/)+/, '').replace(/^@root\./, '');
    return (L().pathSegments(bare).pop() || bare).replace(/^\[(.*)\]$/, '$1');
  }

  function sampleOf(info: FieldInfo): string {
    return info.found && info.found !== UNKNOWN && info.found.sample ? String(info.found.sample) : '';
  }

  /** The name shown in a cell: a field path, or an operand ("MR100", "{{X}}", "#{{StepValue}}"). */
  function cellLabel(text: string, ctx: Ctx, isPath: boolean, wrap = ''): { html: string; sample: string } {
    const paths = isPath ? [text] : Array.from(text.matchAll(/\{\{([^{}]+)\}\}/g)).map(match => match[1].trim());
    if (!paths.length) return { html: `<span class="tb-cl tb-cl-addr" title="fixed address ${esc(text)}">${esc(text)}</span>`, sample: '' };
    const infos = paths.map(path => fieldInfo(path, ctx));
    const shown = isPath ? shortName(text) : text.replace(/\{\{([^{}]+)\}\}/g, (_m, path: string) => shortName(path.trim()));
    const sample = isPath ? sampleOf(infos[0])
      : infos.every(info => sampleOf(info)) ? text.replace(/\{\{([^{}]+)\}\}/g, (_m, path: string) => sampleOf(fieldInfo(path.trim(), ctx))) : '';
    const missing = infos.some(info => info.missing);
    const title = (isPath ? `{{${text}}}` : text) + ' - ' + (missing ? 'NOT FOUND here' : infos[0].hint + (sample ? ' = ' + sample : ''));
    const label = wrap ? wrap.replace('X', shown) : shown;
    return { html: `<span class="tb-cl tb-cl-${infos[0].css}${missing ? ' tb-cl-missing' : ''}" title="${esc(title)}">${esc(label)}</span>`, sample };
  }

  /** `railAt`: where the right rail should stand in this grid (px); a rung longer than that keeps its own length. */
  function rungHtml(rung: Rung, ctx: Ctx, bk: string, railAt = DEFAULT_RAIL): string {
    const logic = seriesSize(rung.series);
    const coilCol = logic.w;
    const groups = rung.branches || (rung.fb ? [] : [{ cond: [], coils: rung.coils }]);
    const sizes = groups.map(group => {
      const cond = seriesSize(group.cond), outs = outSize(group.coils);
      return { cond, outs, w: cond.w + outs.line + outs.tail, h: Math.max(cond.h, outs.h) };
    });
    const outCols = rung.fb ? 3 : Math.max(...sizes.map(size => size.w));   // an FB box is three cells wide
    const rows = Math.max(logic.h, sizes.reduce((sum, size) => sum + size.h, 0), 1);
    const X = (col: number): number => PAD + col * CW;
    const top = (row: number): number => row * CH;
    const Y = (row: number): number => row * CH + WY;
    const rail = Math.max(X(coilCol + outCols), railAt);
    const width = rail + PAD;
    const height = rows * CH + 2;
    let svg = '';
    let cells = '';

    const wire = (x1: number, y1: number, x2: number, y2: number, css = 'tb-w'): void => {
      svg += `<line class="${css}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
    };
    const cellAt = (el: string, x: number, row: number, inner: string, css = ''): void => {
      cells += `<div class="tb-cell${css}${pickedCss(bk, el)}" data-el="${el}" style="left:${x}px;top:${top(row)}px;width:${CW}px;height:${CH}px">${inner}</div>`;
    };
    const cell = (el: string, col: number, row: number, inner: string, css = ''): void => cellAt(el, X(col), row, inner, css);
    const pill = (el: string, col: number, row: number, inner: string): void => {
      cells += `<div class="tb-pill${pickedCss(bk, el)}" data-el="${el}" style="left:${X(col) + 4}px;top:${top(row) + 1}px;max-width:${CW * 2 - 8}px">${inner}</div>`;
    };
    const slot = (el: string, op: string, label: string): string => opSlot(el, op, label);
    const guardBadge = (el: string, guard: string | undefined): string => guard
      ? `<span class="tb-badge" title="Only when ${esc(guard)} is set">${slot(el, 'guard', '?')}</span>` : '';

    function contact(item: Contact, col: number, row: number, path: GrafcetStudioLadderExpr.ElPath, c: Ctx): void {
      const el = 'e:' + L().pathKey(path);
      const x = X(col);
      const y = Y(row);
      const cx = x + CW / 2;
      let name: string;
      let sub = '';
      if (item.kind === 'cmp') {
        wire(x, y, x + 14, y);
        wire(x + CW - 14, y, x + CW, y);
        svg += `<rect class="tb-box" x="${x + 14}" y="${y - 11}" width="${CW - 28}" height="22"/>`;
        const opField = L().cmpField(item.op);
        svg += `<text class="tb-box-t" x="${cx}" y="${y + 4}">CMP ${esc(opField ? '[' + shortName(opField) + ']' : item.op)}</text>`;
        const a = cellLabel(item.a, c, false);
        const b = cellLabel(item.b, c, false);
        name = slot(el, 'a', a.html);
        sub = `<span class="tb-cell-sub">${slot(el, 'b', b.html)}</span>`;
      } else {
        wire(x, y, cx - 8, y);
        wire(cx + 8, y, x + CW, y);
        wire(cx - 8, y - 10, cx - 8, y + 10, 'tb-plate');
        wire(cx + 8, y - 10, cx + 8, y + 10, 'tb-plate');
        if (item.kind === 'tag' && item.nc) wire(cx - 6, y + 9, cx + 6, y - 9, 'tb-plate tb-thin');
        if (item.kind === 'tag' && item.edge) svg += `<text class="tb-edge-t" x="${cx}" y="${y + 4}">${item.edge === 'P' ? '↑' : '↓'}</text>`;
        const label = item.kind === 'tag' ? cellLabel(item.ref, c, false) : cellLabel(item.path, c, true, '(X)');
        name = slot(el, item.kind === 'tag' ? 'ref' : 'path', label.html);
        sub = item.guard
          ? `<span class="tb-cell-sub tb-cell-guard">if ${slot(el, 'guard', cellLabel(item.guard, c, true).html)}</span>`
          : label.sample ? `<span class="tb-cell-sub">${esc(label.sample)}</span>` : '';
      }
      const kind = item.kind === 'expr' ? ' tb-cell-expr' : item.kind === 'cmp' ? ' tb-cell-cmp' : '';
      cell(el, col, row, `<span class="tb-cell-name">${name}</span>${sub}${item.kind === 'cmp' ? guardBadge(el, item.guard) : ''}`, kind);
    }

    /** The FB box: its first line with the fields named, the other lines on hover. */
    function fbBox(lines: string[]): void {
      const w = CW * outCols;
      const x = rail - w;
      const y = Y(0);
      if (x > X(coilCol)) wire(X(coilCol), y, x, y);
      wire(x, y, x + 10, y);
      wire(x + w - 10, y, x + w, y);
      svg += `<rect class="tb-box tb-fb-box" x="${x + 10}" y="${y - 24}" width="${w - 20}" height="48"/>`;
      svg += `<text class="tb-fb-t" x="${x + 16}" y="${y - 12}">FB</text>`;
      const first = (lines[0] || '').replace(/\{\{([^{}]+)\}\}|[^{]+|\{/g, (part, path?: string) =>
        path ? cellLabel(path.trim(), ctx, true).html : esc(part));
      const more = lines.length > 1 ? `<span class="tb-fb-more">+${lines.length - 1} more line${lines.length > 2 ? 's' : ''}</span>` : '';
      cells += `<div class="tb-cell tb-cell-fb${pickedCss(bk, 'fb')}" data-el="fb" data-slot="op" data-op="fb" title="${esc(lines.join('\n'))}" `
        + `style="left:${x}px;top:${top(0)}px;width:${w}px;height:${CH}px">`
        + `<span class="tb-fb-text">${first}</span>${more}</div>`;
    }

    function series(items: Elem[], col: number, row: number, span: number, listPath: GrafcetStudioLadderExpr.ElPath, c: Ctx): void {
      let at = col;
      items.forEach((item, index) => {
        elem(item, at, row, [...listPath, index], c);
        at += elemSize(item).w;
      });
      if (at < col + span) wire(X(at), Y(row), X(col + span), Y(row));
    }

    /** Around exactly what is repeated: not a contact in parallel with it. */
    function loopBox(col: number, row: number, size: Size): void {
      svg += `<rect class="tb-loop-box" x="${X(col) + 2}" y="${top(row) + 2}" width="${size.w * CW - 4}" height="${size.h * CH - 4}"/>`;
    }

    function loopText(el: string, joiner: string, list: string, filter: string | undefined, c: Ctx): string {
      const inner = inList(c, list);
      return `↻ ${joiner} each ${slot(el, 'list', cellLabel(list, c, true).html)}`
        + (filter ? ` with ${slot(el, 'filter', cellLabel(filter, inner, true).html)}` : '');
    }

    function elem(item: Elem, col: number, row: number, path: GrafcetStudioLadderExpr.ElPath, c: Ctx): void {
      if (item.kind === 'andEach') {
        const el = 'e:' + L().pathKey(path);
        const size = elemSize(item);
        series(item.body, col, row, size.w, [...path, 'body'], inList(c, item.list));
        loopBox(col, row, size);
        pill(el, col, row, loopText(el, 'AND', item.list, item.filter, c) + ' <b>×n</b>');
        return;
      }
      if (item.kind === 'par') {
        const size = elemSize(item);
        let at = row;
        let last = row;
        item.branches.forEach((branch, index) => {
          const branchPath: GrafcetStudioLadderExpr.ElPath = [...path, 'b', index];
          const items = branch.kind === 'series' ? branch.items : branch.body;
          series(items, col, at, size.w, branchPath, branch.kind === 'series' ? c : inList(c, branch.list));
          if (branch.kind === 'orEach') {
            const el = 'b:' + L().pathKey(branchPath);
            loopBox(col, at, seriesSize(items));
            pill(el, col, at, loopText(el, 'OR', branch.list, branch.filter, c));
          }
          last = at;
          at += seriesSize(items).h;
        });
        if (last > row) {
          wire(X(col), Y(row), X(col), Y(last));
          wire(X(col + size.w), Y(row), X(col + size.w), Y(last));
        }
        return;
      }
      contact(item, col, row, path, c);
    }

    // rails, logic, outputs
    wire(X(0), 4, X(0), height - 4, 'tb-railv');
    wire(rail, 4, rail, height - 4, 'tb-railv');
    series(rung.series, 0, 0, logic.w, [], ctx);
    if (rung.fb) {
      fbBox(rung.fb);
      return `<div class="tb-grid" style="width:${width}px;height:${height}px"><svg width="${width}" height="${height}" aria-hidden="true">${svg}</svg>${cells}</div>`;
    }

    /** An output in the cell at `x`, its wires from `from` to the end of the cell. */
    function coilCell(coil: Coil, path: ElPath, x: number, row: number, from = x): void {
      const el = 'c:' + L().pathKey(path);
      const y = Y(row);
      const cx = x + CW / 2;
      wire(from, y, coil.instr === 'MOV' ? x + 14 : cx - 13, y);
      wire(coil.instr === 'MOV' ? x + CW - 14 : cx + 13, y, x + CW, y);
      let inner: string;
      if (coil.instr === 'MOV') {
        svg += `<rect class="tb-box" x="${x + 14}" y="${y - 11}" width="${CW - 28}" height="22"/><text class="tb-box-t" x="${cx}" y="${y + 4}">MOV</text>`;
        const src = cellLabel(coil.operands[0] || '', ctx, false);
        const dst = cellLabel(coil.operands[1] || '', ctx, false);
        inner = `<span class="tb-cell-name">${slot(el, 'o0', src.html)}</span><span class="tb-cell-sub">→ ${slot(el, 'o1', dst.html)}</span>`;
      } else {
        svg += `<path class="tb-coil-arc" d="M${cx - 7} ${y - 11} A13 13 0 0 0 ${cx - 7} ${y + 11} M${cx + 7} ${y - 11} A13 13 0 0 1 ${cx + 7} ${y + 11}"/>`;
        const letter = coil.instr === 'OUT' ? '' : coil.instr === 'SET' ? 'S' : coil.instr === 'RES' ? 'R' : 'RST';
        if (letter) svg += `<text class="tb-coil-t" x="${cx}" y="${y + 4}">${letter}</text>`;
        const target = cellLabel(coil.operands[0] || '', ctx, false);
        inner = `<span class="tb-cell-name">${slot(el, 'o0', target.html)}</span>${target.sample ? `<span class="tb-cell-sub">${esc(target.sample)}</span>` : ''}`;
      }
      cellAt(el, x, row, inner, ' tb-cell-coil');
    }

    /** Outputs on one condition that ends at `col`: one per row, the last row going on along its CON line. */
    function outputs(coils: Coil[], col: number, row: number, base: ElPath): void {
      const { line, tail, plain } = outSize(coils);
      const last = row + plain - 1;
      const OX = rail - tail * CW;   // left edge of the outputs at the rail: a wire fills the rest
      // the rows part right before the outputs, or where the logic ends when the line has something on it before that
      const join = line ? X(col) : OX + 8;
      if (plain > 1) wire(join, Y(row), join, Y(last));
      let at = col;
      coils.forEach((coil, index) => {
        const path = [...base, index];
        if (index < plain - 1) { coilCell(coil, path, rail - CW, row + index, index && !line ? join : X(col)); return; }
        if (coil.con?.length) {
          const w = seriesSize(coil.con).w;
          series(coil.con, at, last, w, [...base, 'k', index], ctx);
          at += w;
        }
        if (index < coils.length - tail) { coilCell(coil, path, X(at++), last); return; }
        const x = rail - (coils.length - index) * CW;
        coilCell(coil, path, x, last, index > coils.length - tail ? x : index && !line ? join : X(at));
      });
    }

    let row = 0;
    groups.forEach((group, index) => {
      const base: ElPath = rung.branches ? ['o', index] : [];
      if (index) wire(X(coilCol), Y(0), X(coilCol), Y(row));
      series(group.cond, coilCol, row, sizes[index].cond.w, base, ctx);
      outputs(group.coils, coilCol + sizes[index].cond.w, row, base);
      row += sizes[index].h;
    });

    return `<div class="tb-grid" style="width:${width}px;height:${height}px"><svg width="${width}" height="${height}" aria-hidden="true">${svg}</svg>${cells}</div>`;
  }

  // ---------- Properties panel (#template-props, in the app's right panel) ----------
  // What the picked contact / output / loop, or the selected block, is made of; edits go through the same paths
  // as the inline editors (commitEdit, rungAct, act), so a value that would not read back is refused the same way.

  const PROPS_ID = 'template-props';

  function propsButton(attr: 'act' | 'ract', name: string, label: string, title: string, css = ''): string {
    return `<button class="btn${css}" data-${attr}="${name}" title="${esc(title)}">${label}</button>`;
  }

  function propsSelect(attr: 'act' | 'ract', name: string, options: [string, string][], value: string, extra = ''): string {
    return `<select class="pg-input" data-${attr}="${name}"${extra}>${options.map(([v, label]) =>
      `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
  }

  function propsRow(label: string, control: string, title = ''): string {
    return `<div class="pg-row"${title ? ` title="${esc(title)}"` : ''}><label class="pg-name">${esc(label)}</label><div class="pg-val">${control}</div></div>`;
  }

  function propsCat(title: string, rows: string): string {
    return `<div class="pg-cat"><div class="pg-cat-head" onclick="pgToggle(this)"><span class="pg-chev">&#9662;</span>${title}</div><div class="pg-body">${rows}</div></div>`;
  }

  let propsLists = 0;

  /** A text box for one operand of the picked part (data-el / data-op), with the fields in scope to pick from. */
  function propsOperand(key: string, rung: Rung, el: string, op: string, placeholder = '', disabled = false): string {
    const raw = operandOf(rung, el, op);
    const value = op === 'op' ? L().cmpField(raw) || raw : PATH_OPS.includes(op) ? raw : operandText(raw);
    const list = `tb-props-dl-${propsLists++}`;
    const options = disabled ? '' : fieldOptions(rungChain(key, el, op)).map(path => `<option value="${esc(path)}">`).join('');
    return `<input class="pg-input mono" data-pk="op" data-slot="op" data-el="${el}" data-op="${op}" list="${list}" value="${esc(value)}"`
      + ` placeholder="${esc(placeholder)}" spellcheck="false"${disabled ? ' disabled' : ''}><datalist id="${list}">${options}</datalist>`;
  }

  /** Block texts that take a dragged field (dropOnSlot). */
  const FIELD_TEXTS = ['comment', 'output', 'each', 'cond'];

  /** A text box for a block's own text (comment, note, FOR EACH list, written field, IF test field). */
  function propsText(what: string, value: string, ci = 0, multiline = false): string {
    const slot = FIELD_TEXTS.includes(what) ? ` data-slot="${what}"` : '';
    return multiline
      ? `<textarea class="pg-input mono tb-props-area" data-pk="${what}" data-ci="${ci}" rows="${Math.max(3, value.split('\n').length)}" spellcheck="false">${esc(value)}</textarea>`
      : `<input class="pg-input mono" data-pk="${what}"${slot} data-ci="${ci}" value="${esc(value)}" spellcheck="false">`;
  }

  const CONTACT_KINDS: [string, string][] = [['tag', 'Contact'], ['cmp', 'Compare (CMP)'], ['expr', 'Condition field']];

  function contactProps(key: string, rung: Rung, el: string, elem: Contact): string {
    const path = elPath(el);
    const first = path[path.length - 1] === 0 && !L().isOpenList(path.slice(0, -1));
    let rows = propsRow('Kind', propsSelect('ract', 'type', CONTACT_KINDS, elem.kind));
    if (elem.kind === 'tag') {
      rows += propsRow('Address', propsOperand(key, rung, el, 'ref', 'field or address'), 'A field (typed bare, e.g. PhysicalOutputRef) or a fixed address (MR100)')
        + propsRow('Contact', propsSelect('ract', 'nc', [['no', 'Normally open  -| |-'], ['nc', 'Normally closed  -|/|-']], elem.nc ? 'nc' : 'no'), 'Or press "/" with the contact picked')
        + propsRow('Edge', propsSelect('ract', 'edge', [['', 'none'], ['P', 'rising ↑'], ['F', 'falling ↓']], elem.edge || ''));
    } else if (elem.kind === 'cmp') {
      rows += propsRow('Left', propsOperand(key, rung, el, 'a'))
        + propsRow('Compare', propsSelect('ract', 'cmpop', [...['=', '<>', '<', '>', '<=', '>='].map(op => [op, op] as [string, string]), ['field', 'From a field…']],
          L().cmpField(elem.op) ? 'field' : elem.op))
        + (L().cmpField(elem.op) ? propsRow('Compare field', propsOperand(key, rung, el, 'op'),
          'A field holding =, <>, <, >, <= or >= (written {{{field}}} so < and > are not escaped)') : '')
        + propsRow('Right', propsOperand(key, rung, el, 'b'), 'A number is written with #, e.g. #20 or #{{StepValue}}');
    } else {
      rows += propsRow('Field', propsOperand(key, rung, el, 'path'), 'A field whose value is a whole condition, e.g. StepCondition = (MR300 | MR304); written in brackets');
    }
    const guardHint = first && !elem.guard
      ? 'The first contact of a row is always used: add the condition to a contact after it'
      : 'Leave empty to always use this contact. With a field, the contact is there only when the field is set (e.g. a Skip bit the flow may not have)';
    rows += propsRow('Only if', propsOperand(key, rung, el, 'guard', 'always', first && !elem.guard), guardHint);
    const title = elem.kind === 'tag' ? `Contact <span class="tb-props-sym">${elem.nc ? '-|/|-' : '-| |-'}</span>` : elem.kind === 'cmp' ? 'Compare' : 'Condition field';
    return propsCat(title, rows);
  }

  function loopProps(key: string, rung: Rung, el: string, joiner: 'AND' | 'OR'): string {
    const rows = propsRow('Each item of', propsOperand(key, rung, el, 'list'), 'A list field')
      + propsRow('Only items with', propsOperand(key, rung, el, 'filter', 'all items'), 'Leave empty for every item; with a field, only the items where it is set');
    const what = joiner === 'AND' ? 'one contact in series per item' : 'one parallel branch per item';
    return propsCat(`${joiner} each`, rows + `<div class="tb-props-note">The body is repeated for each item: ${what}.</div>`);
  }

  const INSTR_OPTIONS: [string, string][] = ['OUT', 'SET', 'RES', 'RST', 'MOV'].map(i => [i, i] as [string, string]);

  function coilProps(key: string, rung: Rung, el: string, coil: Coil): string {
    const options = rung.coils.length === 1 ? [...INSTR_OPTIONS, ['FB', 'FB box'] as [string, string]] : INSTR_OPTIONS;
    let rows = propsRow('Instruction', propsSelect('ract', 'instr', options, coil.instr));
    rows += coil.instr === 'MOV'
      ? propsRow('Source', propsOperand(key, rung, el, 'o0'), 'A value (#20, T#2S, #{{Delay}}) or a field / address')
        + propsRow('Destination', propsOperand(key, rung, el, 'o1'))
      : propsRow('Address', propsOperand(key, rung, el, 'o0', 'field or address'));
    return propsCat('Output', rows + (coil.con ? '<div class="tb-props-note">On the same line after the output before it (CON).</div>' : ''));
  }

  /** The output branch the picked part is in: its place among the others. */
  function outProps(rung: Rung, el: string): string {
    const path = elPath(el);
    if (!rung.branches || path[0] !== 'o') return '';
    const index = path[1] as number, off = (yes: boolean): string => (yes ? ' disabled' : '');
    return propsCat(`Branch ${index + 1} of ${rung.branches.length}`, '<div class="tb-props-inline">'
      + `<button class="btn" data-ract="outUp" title="Move this branch up: it runs earlier"${off(!index)}>↑ Up</button>`
      + `<button class="btn" data-ract="outDown" title="Move this branch down: it runs later"${off(index === rung.branches.length - 1)}>↓ Down</button>`
      + propsButton('ract', 'outDel', 'Delete branch', 'Delete this branch, its contacts and its outputs', ' r') + '</div>'
      + '<div class="tb-props-note">Its contacts and outputs come after the common condition (MPS / MRD / MPP).</div>');
  }

  const OUT_BRANCH = propsButton('ract', 'outAdd', '+ Branch', 'Split after the condition: outputs with contacts of their own');

  /** The FB box: its lines as typed, a field picker that writes {{field}} at the cursor. */
  function fbProps(key: string, rung: Rung): string {
    const text = (rung.fb || []).join('\n');
    const fields = fieldOptions(rungChain(key, 'fb'));
    const insert = `<select class="pg-input" data-fbins="1"><option value="">Insert a field…</option>`
      + fields.map(path => `<option value="${esc(path)}">${esc(path)}</option>`).join('') + '</select>';
    const rows = propsRow('Instruction', propsSelect('ract', 'instr', [...INSTR_OPTIONS, ['FB', 'FB box']], 'FB'))
      + `<textarea class="pg-input mono tb-props-area" data-pk="op" data-slot="op" data-el="fb" data-op="fb" rows="${Math.max(3, rung.fb ? rung.fb.length + 1 : 3)}" spellcheck="false">${esc(text)}</textarea>`
      + (fields.length ? propsRow('Field', insert, 'Writes {{field}} where the cursor is in the box') : '')
      + '<div class="tb-props-note">Each line is written to the output as typed, after the condition (Ctrl+Enter applies). '
      + '<b>???</b> leaves a parameter out: the FB takes its default. Only {{field}} inside, no IF / FOR EACH.'
      + (rung.series.length ? '' : ' No contact before the box: it is called every scan.') + '</div>';
    return propsCat('FB box', rows) + propsActions(
      (rung.series.length ? '' : propsButton('ract', 'condAdd', '+ Condition', 'Add a contact before the box'))
      + propsButton('act', 'del', 'Delete', 'Delete this rung (Del)', ' r'));
  }

  function rungPartProps(key: string, rung: Rung, el: string): string {
    if (el === 'fb') return fbProps(key, rung);
    if (el.startsWith('c:')) {
      const coil = L().coilAt(rung, elPath(el));
      if (!coil) return '';
      return coilProps(key, rung, el, coil) + outProps(rung, el) + propsActions(
        propsButton('ract', 'before', '+ Contact', 'Add a contact before this output')
        + propsButton('ract', 'coilAdd', '+ Output', 'Add another output on the same condition')
        + propsButton('ract', 'conAdd', '+ CON', 'Add an output on the same line, after this one')
        + OUT_BRANCH + propsButton('ract', 'del', 'Delete', 'Delete this output (Del)', ' r'));
    }
    if (el.startsWith('b:')) {
      const branch = L().branchAt(rung, elPath(el));
      if (!branch || branch.kind !== 'orEach') return '';
      return loopProps(key, rung, el, 'OR') + propsActions(propsButton('ract', 'del', 'Delete', 'Delete this OR loop and its contacts (Del)', ' r'));
    }
    const elem = L().elemAt(rung, elPath(el));
    if (!elem || elem.kind === 'par') return '';
    const body = elem.kind === 'andEach' ? loopProps(key, rung, el, 'AND') : contactProps(key, rung, el, elem);
    return body + outProps(rung, el) + propsActions(
      propsButton('ract', 'and', '+ AND', 'Add a contact after this one (series)')
      + propsButton('ract', 'or', '+ OR', 'Add a parallel branch')
      + propsButton('ract', 'andEach', '+ AND each', 'Add an AND loop after this one: one contact per item of a list')
      + propsButton('ract', 'orEach', '+ OR each', 'Add a parallel OR loop: one branch per item of a list')
      + propsButton('ract', 'del', 'Delete', 'Delete (Del)', ' r'));
  }

  function propsActions(buttons: string): string {
    return `<div class="tb-props-acts">${buttons}</div>`;
  }

  const BLOCK_ACTIONS = propsButton('act', 'dup', 'Duplicate', 'Duplicate this block') + propsButton('act', 'del', 'Delete', 'Delete this block (Del)', ' r');

  function blockProps(key: string, block: Block): string {
    switch (block.kind) {
      case 'rung': {
        const text = GrafcetStudioLadderExpr.api.printRung(block.rung);
        if (block.rung.fb) {
          return propsCat('Rung with an FB box', propsText('rung', text, 0, true)
            + '<div class="tb-props-note">"condition -> FB", the box lines, END_FB. Click the box or a contact in the ladder to change it.</div>')
            + propsActions((block.rung.series.length ? '' : propsButton('ract', 'condAdd', '+ Condition', 'Add a contact before the box')) + BLOCK_ACTIONS);
        }
        return propsCat('Rung', propsText('rung', text, 0, true)
          + '<div class="tb-props-note">The rung as one "->" line. Click a contact or an output in the ladder to change it.</div>')
          + propsActions(propsButton('ract', 'coilAdd', '+ Output', 'Add an output on the same condition') + OUT_BRANCH + BLOCK_ACTIONS);
      }
      case 'if': {
        const ops: [string, string][] = [['truthy', 'is set'], ['falsy', 'is empty'], ['eq', '=='], ['ne', '!=']];
        let rows = block.conds.length > 1
          ? propsRow('Join', propsSelect('act', 'join', [['and', 'AND - all tests'], ['or', 'OR - any test']], block.join))
          : '';
        block.conds.forEach((cond, index) => {
          const value = cond.op === 'eq' || cond.op === 'ne'
            ? `<input class="pg-input mono" data-act="val" data-ci="${index}" value="${esc(T().valueText(cond.value))}" title="Text, or a number / true / false" spellcheck="false">`
            : '';
          const remove = block.conds.length > 1 ? `<button class="tb-x" data-act="cond-del" data-ci="${index}" title="Remove this test">×</button>` : '';
          rows += `<div class="tb-props-cond">${propsText('cond', cond.field, index)}<div class="tb-props-cond-op">`
            + `${propsSelect('act', 'op', ops, cond.op, ` data-ci="${index}"`)}${value}${remove}</div></div>`;
        });
        rows += `<div class="tb-props-inline">${propsButton('act', 'cond-add', '+ Test', 'Add a test')}`
          + (block.else ? propsButton('act', 'else-del', 'Remove ELSE', 'Remove the ELSE branch') : propsButton('act', 'else-add', '+ ELSE', 'Add an ELSE branch')) + '</div>';
        return propsCat('IF', rows) + propsActions(BLOCK_ACTIONS);
      }
      case 'each':
        return propsCat('FOR EACH', propsRow('List', propsText('each', block.list)))
          + propsActions(BLOCK_ACTIONS);
      case 'comment':
        return propsCat('Comment ;', propsText('comment', block.text)
          + '<div class="tb-props-note">Written to the output as a ";" line; {{field}} is filled in.</div>') + propsActions(BLOCK_ACTIONS);
      case 'note':
        return propsCat('Template note', propsText('note', block.lines.join('\n'), 0, true)
          + '<div class="tb-props-note">Only in the template, not written to the output.</div>') + propsActions(BLOCK_ACTIONS);
      case 'output':
        return propsCat(block.helper ? 'Device code' : 'Write field', propsText('output', block.helper ? `${block.helper} ${block.path}` : block.path))
          + propsActions(BLOCK_ACTIONS);
      case 'blank':
        return propsCat('Blank line', '<div class="tb-props-note">An empty line in the output.</div>') + propsActions(BLOCK_ACTIONS);
    }
  }

  function propsHtml(): string {
    propsLists = 0;
    const key = picked ? picked.block : selected;
    const block = key ? T().blockAt(model, T().parseAddr(key)) : null;
    if (!block) {
      return propsCat('Template', '<div class="tb-props-note">Click a block, or a contact / output in a rung, to change it here. '
        + 'Double-click a field in the template to type it in place; drag fields from the left.</div>');
    }
    const body = picked && block.kind === 'rung' ? rungPartProps(key, block.rung, picked.el) : blockProps(key, block);
    return `<div class="tb-props" data-addr="${key}">${body}</div>`;
  }

  function drawProps(): void {
    const panel = document.getElementById(PROPS_ID);
    if (!panel) return;
    bindProps(panel);
    panel.innerHTML = propsHtml();
  }

  /** Empties the Properties panel when the Blocks view goes away (CSS then shows how to get it back). */
  function clearProps(): void {
    const panel = document.getElementById(PROPS_ID);
    if (panel) panel.innerHTML = '';
  }

  function propsEdit(input: HTMLInputElement | HTMLTextAreaElement): void {
    const host = input.closest<HTMLElement>('[data-addr]');
    if (!host) return;
    const key = host.dataset.addr || '';
    const what = input.dataset.pk || '';
    const edit = what === 'op'
      ? { key, what, ci: 0, el: input.dataset.el || '', op: input.dataset.op || '' }
      : { key, what, ci: Number(input.dataset.ci || 0) };
    commitEdit(edit, input.value);
  }

  /** "Insert a field" of the FB box: {{field}} at the cursor of the box text (or at its end), then applied. */
  function insertIntoBox(select: HTMLSelectElement): void {
    const box = select.closest('.tb-props')?.querySelector<HTMLTextAreaElement>('textarea[data-el="fb"]');
    const path = select.value;
    if (!box || !path) return;
    const at = box.selectionStart ?? box.value.length;
    const end = box.selectionEnd ?? at;
    const before = box.value.slice(0, at);
    const chip = (before && !/\s$/.test(before) ? ' ' : '') + `{{${path}}}`;
    box.value = before + chip + box.value.slice(end);
    propsEdit(box);
  }

  /** Ctrl+S / Ctrl+Z / Ctrl+Y: for the whole tab (templateEditorKey), so a box lets them through. */
  function isTabKey(event: KeyboardEvent): boolean {
    return (event.ctrlKey || event.metaKey) && ['s', 'z', 'y'].includes(event.key.toLowerCase());
  }

  function bindProps(panel: HTMLElement): void {
    if (panel.dataset.tbBound) return;
    panel.dataset.tbBound = '1';
    bindPropsDrop(panel);
    panel.addEventListener('click', event => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('button[data-act], button[data-ract]');
      if (!button) return;
      if (button.dataset.ract) rungAct(button.dataset.ract, button); else act(button.dataset.act || '', button);
    });
    panel.addEventListener('change', event => {
      const target = event.target as HTMLElement;
      if (target.matches('select[data-fbins]')) { insertIntoBox(target as HTMLSelectElement); return; }
      if (target.matches('[data-pk]')) propsEdit(target as HTMLInputElement);
      else if (target.matches('select[data-ract]')) rungAct(target.dataset.ract || '', target);
      else if (target.matches('select[data-act], input[data-act]')) act(target.dataset.act || '', target);
    });
    panel.addEventListener('keydown', event => {
      const target = event.target as HTMLElement;
      // Enter applies a one-line box (Ctrl+Enter a multi-line one), Escape puts the value back
      if (event.key === 'Enter' && target.matches('input[data-pk], input[data-act]')) { event.preventDefault(); (target as HTMLInputElement).blur(); }
      else if (event.key === 'Enter' && event.ctrlKey && target.matches('textarea[data-pk]')) { event.preventDefault(); (target as HTMLTextAreaElement).blur(); }
      else if (event.key === 'Escape' && target.matches('[data-pk]')) { event.preventDefault(); drawProps(); }
      if (!isTabKey(event)) event.stopPropagation();
    });
  }

  /** A field dragged from the palette onto a box of the Properties panel: same as on that chip in the template. */
  function bindPropsDrop(panel: HTMLElement): void {
    const slotAt = (event: DragEvent): HTMLElement | null =>
      dragging && 'field' in dragging ? (event.target as HTMLElement).closest<HTMLElement>('[data-slot]') : null;
    const mark = (slot: HTMLElement | null): void => {
      panel.querySelectorAll('.is-over').forEach(node => { if (node !== slot) node.classList.remove('is-over'); });
      slot?.classList.add('is-over');
    };
    const onDrag = (event: DragEvent): void => {
      const slot = slotAt(event);
      mark(slot);
      if (slot) event.preventDefault();
    };
    panel.addEventListener('dragenter', onDrag);
    panel.addEventListener('dragover', onDrag);
    panel.addEventListener('dragleave', event => { if (!panel.contains(event.relatedTarget as Node | null)) mark(null); });
    panel.addEventListener('drop', event => {
      const slot = slotAt(event);
      const drag = dragging;
      mark(null);
      clearDrag();
      if (!slot || !drag || !('field' in drag)) return;
      event.preventDefault();
      dropOnSlot(slot, drag.field);
    });
  }

  /** The path of a picked key ("e:2/b/0/1" -> [2,'b',0,1], "c:o/1/0" -> ['o',1,0]). */
  function elPath(el: string): GrafcetStudioLadderExpr.ElPath {
    return L().parsePath(el.slice(2));
  }

  /** FOR EACH lists around a part of a rung, outermost first: the blocks around the rung, then loops in the rung. */
  function rungChain(blockKey: string, el: string, op = ''): string[] {
    const addr = T().parseAddr(blockKey);
    const chain = T().eachChain(model, addr.slice(0, -1));
    const block = T().blockAt(model, addr);
    if (!block || block.kind !== 'rung' || el.startsWith('c:') || el === 'fb') return chain;
    const path = elPath(el);
    chain.push(...L().loopLists(block.rung, path));
    // a loop's filter (and, in the fields panel, its body) is read inside its own list
    const own = el.startsWith('b:') ? L().branchAt(block.rung, path) : L().elemAt(block.rung, path);
    if (own && (own.kind === 'andEach' || own.kind === 'orEach') && op !== 'list') chain.push(own.list);
    return chain;
  }

  function operandOf(rung: Rung, el: string, op: string): string {
    if (el === 'fb') return (rung.fb || []).join('\n');
    if (el.startsWith('c:')) return L().coilAt(rung, elPath(el))?.operands[op === 'o1' ? 1 : 0] || '';
    const part = el.startsWith('b:') ? L().branchAt(rung, elPath(el)) : L().elemAt(rung, elPath(el));
    const value = part ? (part as unknown as Record<string, unknown>)[op] : '';
    return typeof value === 'string' ? value : '';
  }

  /** A copy of the rung with one operand set; null when there is no such operand. */
  function withOperand(rung: Rung, el: string, op: string, value: string): Rung | null {
    const next = L().cloneRung(rung);
    if (el === 'fb') {
      if (!next.fb) return null;
      next.fb = value.replace(/\r/g, '').split('\n').map(line => line.replace(/\s+$/, '')).filter(line => line.trim());
      return next;
    }
    if (el.startsWith('c:')) {
      const coil = L().coilAt(next, elPath(el));
      const index = op === 'o1' ? 1 : 0;
      if (!coil || index >= coil.operands.length) return null;
      coil.operands[index] = value;
      return next;
    }
    const part = el.startsWith('b:') ? L().branchAt(next, elPath(el)) : L().elemAt(next, elPath(el));
    if (!part || (!(op in part) && !OPTIONAL_OPS.includes(op))) return null;
    const fields = part as unknown as Record<string, string>;
    if (value === '' && OPTIONAL_OPS.includes(op)) delete fields[op]; else fields[op] = value;
    return next;
  }

  /** Field paths in scope for the datalist of an operand being typed (innermost scope first, outer ones with ../). */
  function fieldOptions(chain: string[]): string[] {
    const ctx = ctxFor(chain);
    if (!ctx.scopes) return [];
    const out: string[] = [];
    const walk = (nodes: VarNode[], prefix: string, depth: number): void => {
      for (const node of nodes) {
        if (out.length >= 400) return;
        const path = prefix + L().pathSegment(node.name);
        out.push(path);
        if (node.kind === 'object' && depth < 3) walk(node.children, path + '.', depth + 1);
      }
    };
    for (let level = ctx.scopes.length - 1; level >= 0; level--) {
      const scope = ctx.scopes[level];
      if (scope !== UNKNOWN) walk(scope.children, '../'.repeat(ctx.scopes.length - 1 - level), 0);
    }
    return out;
  }

  // ---------- blocks ----------

  const GRIP = (key: string): string => `<span class="tb-grip" draggable="true" data-drag="${key}" title="Drag to move">⠿</span>`;
  const DEL = '<button class="tb-x" data-act="del" title="Delete (Del)">−</button>';
  const DUP = '<button class="tb-x" data-act="dup" title="Duplicate">⧉</button>';

  function dropZone(listAddr: Addr, index: number, empty: boolean): string {
    return `<div class="tb-drop${empty ? ' tb-drop-empty' : ''}" data-list="${T().addrKey(listAddr)}" data-index="${index}">${empty ? 'drop blocks here' : ''}</div>`;
  }

  function listHtml(blocks: Block[], listAddr: Addr, ctx: Ctx): string {
    let html = '';
    blocks.forEach((block, index) => {
      html += dropZone(listAddr, index, false) + blockHtml(block, [...listAddr, index], ctx);
    });
    return html + dropZone(listAddr, blocks.length, !blocks.length);
  }

  function condHtml(cond: Cond, index: number, count: number, ctx: Ctx): string {
    const ops: [string, string][] = [['truthy', 'is set'], ['falsy', 'is empty'], ['eq', '=='], ['ne', '!=']];
    const select = `<select class="tb-sel" data-act="op" data-ci="${index}">${ops.map(([value, label]) =>
      `<option value="${value}"${cond.op === value ? ' selected' : ''}>${label}</option>`).join('')}</select>`;
    const value = cond.op === 'eq' || cond.op === 'ne'
      ? `<input class="tb-val-in" data-act="val" data-ci="${index}" value="${esc(T().valueText(cond.value))}" title="Text, or a number / true / false" spellcheck="false">`
      : '';
    const remove = count > 1 ? `<button class="tb-mini" data-act="cond-del" data-ci="${index}" title="Remove this test">×</button>` : '';
    return `<span class="tb-cond"><span class="tb-slot" data-edit="cond" data-slot="cond" data-ci="${index}" title="Double-click to type, or drop a field">${chip(cond.field, ctx)}</span>${select}${value}${remove}</span>`;
  }

  function foldButton(key: string): string {
    return `<button class="tb-x" data-act="fold" title="${folded.has(key) ? 'Expand' : 'Collapse'}">${folded.has(key) ? '▸' : '▾'}</button>`;
  }

  function countBlocks(blocks: Block[]): number {
    return blocks.reduce((sum, block) => sum + 1
      + (block.kind === 'each' ? countBlocks(block.body) : 0)
      + (block.kind === 'if' ? countBlocks(block.then) + countBlocks(block.else || []) : 0), 0);
  }

  function blockHtml(block: Block, addr: Addr, ctx: Ctx): string {
    const key = T().addrKey(addr);
    const open = (css: string, extra = ''): string => `<div class="tb-block ${css}${key === selected ? ' is-selected' : ''}" data-addr="${key}"${extra}>`;
    switch (block.kind) {
      case 'blank':
        return `${open('tb-blank-block')}${GRIP(key)}<span class="tb-faint">blank line</span>${DEL}</div>`;
      case 'comment':
        return `${open('tb-comment')}${GRIP(key)}<span class="tb-kw">;</span><span class="tb-text" data-edit="comment" data-slot="comment" title="Double-click to edit, or drop a field to add it">${withChips(block.text, ctx) || '&nbsp;'}</span>${DEL}</div>`;
      case 'note':
        return `${open('tb-note', ' title="Template note: not written to the output"')}${GRIP(key)}<span class="tb-text" data-edit="note">${block.lines.map(esc).join('<br>') || '&nbsp;'}</span>${DEL}</div>`;
      case 'output':
        return `${open('tb-output')}${GRIP(key)}<span class="tb-kw">${block.helper ? 'DEVICE CODE' : 'WRITE'}</span>`
          + `<span class="tb-slot" data-edit="output" data-slot="output" title="Double-click to type, or drop a field">${chip(block.path, ctx)}</span>${DEL}</div>`;
      case 'rung':
        rungCtx.set(key, ctx);
        return `${open('tb-rung')}<div class="tb-rung-row">${GRIP(key)}<div class="tb-ladder">${rungHtml(block.rung, ctx, key)}</div>${DUP}${DEL}</div></div>`;
      case 'each': {
        const inner = inList(ctx, block.list);
        const body = folded.has(key)
          ? `<div class="tb-folded">${countBlocks(block.body)} blocks</div>`
          : `<div class="tb-body">${listHtml(block.body, [...addr, 'body'], inner)}</div>`;
        return `${open('tb-each')}<div class="tb-head">${GRIP(key)}<span class="tb-kw">FOR EACH</span>`
          + `<span class="tb-slot" data-edit="each" data-slot="each" title="Double-click to type, or drop a list">${chip(block.list, ctx)}</span>`
          + `<span class="tb-spacer"></span>${foldButton(key)}${DUP}${DEL}</div>${body}</div>`;
      }
      case 'if': {
        const join = `<button class="tb-join" data-act="join" title="Click to switch AND / OR">${block.join.toUpperCase()}</button>`;
        const tests = block.conds.map((cond, index) => condHtml(cond, index, block.conds.length, ctx)).join(join);
        const head = `<div class="tb-head">${GRIP(key)}<span class="tb-kw">IF</span>${tests}`
          + `<button class="tb-mini" data-act="cond-add" title="Add a test">+</button><span class="tb-spacer"></span>${foldButton(key)}${DUP}${DEL}</div>`;
        if (folded.has(key)) return `${open('tb-if')}${head}<div class="tb-folded">${countBlocks(block.then) + countBlocks(block.else || [])} blocks</div></div>`;
        const elseHtml = block.else
          ? `<div class="tb-branch-box tb-else"><span class="tb-kw">ELSE<button class="tb-mini" data-act="else-del" title="Remove ELSE">×</button></span>`
            + `<div class="tb-body">${listHtml(block.else, [...addr, 'else'], ctx)}</div></div>`
          : `<button class="tb-mini tb-add-else" data-act="else-add">+ ELSE</button>`;
        return `${open('tb-if')}${head}<div class="tb-branch-box tb-then"><span class="tb-kw">THEN</span>`
          + `<div class="tb-body">${listHtml(block.then, [...addr, 'then'], ctx)}</div></div>${elseHtml}</div>`;
      }
    }
  }

  // ---------- palette ----------

  /** The list a new block would go in, for the fields panel: inside the selected IF / FOR EACH, else next to it. */
  function selectionList(): Addr {
    if (!selected) return [];
    const addr = T().parseAddr(selected);
    const block = T().blockAt(model, addr);
    if (block && block.kind === 'each') return [...addr, 'body'];
    if (block && block.kind === 'if') return [...addr, 'then'];
    return addr.slice(0, -1);
  }

  function fieldTree(nodes: VarNode[], prefix: string, level: number, chain: string[], depth: number): string {
    return nodes.slice(0, 200).map(node => {
      const path = prefix + L().pathSegment(node.name);
      const kind = node.kind === 'list' ? 'list' : node.kind === 'object' ? 'obj' : 'val';
      const data = esc(JSON.stringify({ path, level, chain, kind: node.kind } as FieldDrag));
      const title = esc(node.kind + (node.sample ? ': ' + node.sample : '') + (node.kind === 'list' ? ' - drop to make FOR EACH' : ''));
      const item = `<span class="tb-field" draggable="true" data-field="${data}" title="${title}"><i class="tb-k-${kind}">${kind === 'list' ? '[ ]' : kind === 'obj' ? '{ }' : '•'}</i>${esc(node.name)}</span>`;
      if (node.kind === 'object' && node.children.length && depth < 4) {
        return `<details><summary>${item}</summary>${fieldTree(node.children, path + '.', level, chain, depth + 1)}</details>`;
      }
      return `<div>${item}</div>`;
    }).join('');
  }

  function fieldsHtml(): string {
    const chain = picked ? rungChain(picked.block, picked.el) : T().eachChain(model, selectionList());
    const ctx = ctxFor(chain);
    if (!ctx.scopes) return '<div class="tb-faint">Fields are not loaded (they need the desktop app and an open project).</div>';
    let html = '';
    for (let level = ctx.scopes.length - 1; level >= 0; level--) {
      const scope = ctx.scopes[level];
      const title = level === 0 ? 'Top level' : level === ctx.scopes.length - 1 ? `Item of ${chain[level - 1]}` : `Outer: item of ${chain[level - 1]}`;
      const body = scope === UNKNOWN ? '<div class="tb-faint">list not found</div>' : fieldTree(scope.children, '', level, chain.slice(0, level), 0);
      html += `<details class="tb-scope"${level >= ctx.scopes.length - 2 ? ' open' : ''}><summary>${esc(title)}</summary>${body}</details>`;
    }
    return html;
  }

  function paletteHtml(): string {
    return '<div class="tb-pal-title">Blocks</div>'
      + PALETTE.map(([kind, label, hint]) => `<div class="tb-pal-item tb-pal-${kind}" draggable="true" data-new="${kind}" title="${esc(hint)}">${esc(label)}</div>`).join('')
      + '<div class="tb-pal-title">Fields <small>at the selected block</small></div>'
      + `<div class="tb-vars">${fieldsHtml()}</div>`
      + '<div class="tb-pal-help">Drag blocks and fields into the template: they go to the gap that opens nearest the pointer. Hold near the top or bottom edge to scroll. Double-click a chip or comment to edit it. Click a block, or a contact / output in a rung, to change it in Properties. "/" switches the picked contact between NO and NC. Del deletes the selected block or contact, Ctrl+Z / Ctrl+Y undo / redo.</div>';
  }

  // ---------- drawing ----------

  /** The scope each drawn rung was drawn in, so alignRails can draw it again. */
  const rungCtx = new Map<string, Ctx>();

  /**
   * Lines up the right rails of the short rungs. Rungs inside IF / FOR EACH start further right, so they are
   * measured: the deepest one gets MIN_COLS cells, the others a longer wire, all rails at the same x. The rail
   * never goes past the visible right edge of the narrowest rung, so a narrow view does not hide the outputs.
   * Hidden (another tab), nothing can be measured: the rungs keep MIN_COLS cells each.
   */
  function alignRails(): void {
    const view = root ? root.querySelector<HTMLElement>('.tb-view') : null;
    if (!view || !view.getClientRects().length) return;
    const ladders = Array.from(view.querySelectorAll<HTMLElement>('.tb-rung > .tb-rung-row > .tb-ladder'));
    if (!ladders.length) return;
    const base = view.getBoundingClientRect().left;
    const boxes = ladders.map(ladder => ladder.getBoundingClientRect());
    const lefts = boxes.map(box => box.left - base);
    const target = Math.min(Math.max(...lefts) + DEFAULT_RAIL, Math.min(...boxes.map(box => box.right - base)) - PAD);
    ladders.forEach((ladder, index) => {
      const railAt = Math.round(target - lefts[index]);
      if (railAt === Number(ladder.dataset.rail || DEFAULT_RAIL)) return;
      const key = ladder.closest<HTMLElement>('.tb-rung')?.dataset.addr || '';
      const block = T().blockAt(model, T().parseAddr(key));
      const ctx = rungCtx.get(key);
      if (!block || block.kind !== 'rung' || !ctx) return;
      ladder.innerHTML = rungHtml(block.rung, ctx, key, railAt);
      ladder.dataset.rail = String(railAt);
    });
  }

  let alignTimer = 0;
  /** A resized view (window, side panels) moves the visible right edge: line the rails up again. */
  function watchWidth(container: HTMLElement): void {
    if (typeof ResizeObserver === 'undefined') return;
    let lastWidth = -1;
    new ResizeObserver(() => {
      if (container.clientWidth === lastWidth) return;
      lastWidth = container.clientWidth;
      clearTimeout(alignTimer);
      alignTimer = window.setTimeout(alignRails, 60);
    }).observe(container);
  }

  function draw(keepProps = false): void {
    if (!root) return;
    rungCtx.clear();
    const canvas = root.querySelector<HTMLElement>('.tb-canvas');
    const scroll = canvas ? canvas.scrollTop : 0;
    const focused = !!canvas && canvas.contains(document.activeElement);
    if (selected && !T().blockAt(model, T().parseAddr(selected))) selected = '';
    if (picked && !pickedExists()) picked = null;
    root.innerHTML = `<div class="tb-shell"><aside class="tb-palette">${paletteHtml()}</aside>`
      + `<div class="tb-canvas" tabindex="0"><div class="tb-view">${listHtml(model, [], topCtx())}</div></div></div>`;
    const next = root.querySelector<HTMLElement>('.tb-canvas');
    if (next) next.scrollTop = scroll;
    // The redraw replaced the focused element: without this the next Delete or "/" goes nowhere.
    if (next && focused) next.focus({ preventScroll: true });
    alignRails();
    if (!keepProps) drawProps();
  }

  function pickedExists(): boolean {
    if (!picked) return false;
    const block = T().blockAt(model, T().parseAddr(picked.block));
    if (!block || block.kind !== 'rung') return false;
    const el = picked.el;
    if (el === 'fb') return !!block.rung.fb;
    if (el.startsWith('c:')) return !!L().coilAt(block.rung, elPath(el));
    if (el.startsWith('b:')) return !!L().branchAt(block.rung, elPath(el));
    return !!L().elemAt(block.rung, elPath(el));
  }

  /** Selection without a redraw (a redraw between the two clicks of a double-click would lose it). */
  function select(key: string, pick: string | null = null): void {
    selected = key;
    picked = key && pick ? { block: key, el: pick } : null;
    if (!root) return;
    root.querySelectorAll('.tb-block.is-selected').forEach(node => node.classList.remove('is-selected'));
    root.querySelectorAll('.is-picked').forEach(node => node.classList.remove('is-picked'));
    const host = key ? root.querySelector<HTMLElement>(`.tb-block[data-addr="${key}"]`) : null;
    if (host) {
      host.classList.add('is-selected');
      if (picked) host.querySelector(`:scope > .tb-rung-row [data-el="${picked.el}"]`)?.classList.add('is-picked');
    }
    const vars = root.querySelector('.tb-vars');
    if (vars) vars.innerHTML = fieldsHtml();
    drawProps();
    if (key) revealProps();
  }

  /** Opens the right panel on Properties when it is collapsed (as the diagram does on a selection). */
  function revealProps(): void {
    const reveal = (window as unknown as { revealPropsForSelection?: (has: boolean) => void }).revealPropsForSelection;
    if (typeof reveal === 'function') reveal(true);
  }

  // ---------- edits ----------

  function status(message: string): void {
    if (hooks) hooks.status(message);
  }

  /** True while an edit made here goes through the editor and back into render(). */
  let committing = false;

  function commitText(text: string): void {
    lastText = text;
    committing = true;
    try { if (hooks) hooks.commit(text); } finally { committing = false; }
  }

  /** Prints the edited blocks and hands the text over; refused (nothing changes) if it would not read back. */
  function apply(next: Block[], newSelection?: string): boolean {
    const text = T().print(next);
    const check = T().check(text);
    if (!check.ok) {
      status(`Not applied - line ${check.line}: ${check.message}`);
      draw();
      return false;
    }
    if (text === lastText) { draw(); return true; }
    undoStack.push(lastText);
    if (undoStack.length > 100) undoStack.shift();
    redoStack = [];
    if (newSelection !== undefined) selected = newSelection;
    commitText(text);
    return true;
  }

  function undo(): void {
    const text = undoStack.pop();
    if (text === undefined) { status('Nothing to undo'); return; }
    redoStack.push(lastText);
    commitText(text);
  }

  function redo(): void {
    const text = redoStack.pop();
    if (text === undefined) { status('Nothing to redo'); return; }
    undoStack.push(lastText);
    commitText(text);
  }

  /**
   * Ctrl+Z / Ctrl+Y anywhere in the tab: a button of the Properties panel, or Enter in one of its boxes, leaves the focus
   * outside the blocks. A box that is being typed in keeps its own undo. True when the key was used.
   */
  function undoKey(event: KeyboardEvent): boolean {
    const key = event.key.toLowerCase();
    if (!(event.ctrlKey || event.metaKey) || (key !== 'z' && key !== 'y')) return false;
    if ((event.target as HTMLElement).closest?.('textarea, input:not([type=checkbox])')) return false;
    event.preventDefault();
    if (key === 'y' || event.shiftKey) redo(); else undo();
    return true;
  }

  /** Applies what is typed in an open box (in the blocks or in Properties), as leaving the box does. */
  function applyOpenEdit(): void {
    openBox()?.blur();
  }

  /** The box being typed in: in the blocks (.tb-edit) or in Properties. */
  function openBox(): HTMLElement | null {
    const active = document.activeElement as HTMLElement | null;
    if (!active || !active.matches('.tb-edit, textarea[data-pk], input[data-pk]:not([type=checkbox])')) return null;
    return root?.contains(active) || document.getElementById(PROPS_ID)?.contains(active) ? active : null;
  }

  /** A field dragged from the palette, written for the place it is dropped (../ for outer scopes); null when out of scope. */
  function pathFor(field: FieldDrag, targetChain: string[]): string | null {
    if (targetChain.length < field.level) return null;
    for (let i = 0; i < field.level; i++) if (field.chain[i] !== targetChain[i]) return null;
    return '../'.repeat(targetChain.length - field.level) + field.path;
  }

  function editedValue(block: Block, what: string, ci: number): string {
    if (what === 'comment' && block.kind === 'comment') return block.text;
    if (what === 'note' && block.kind === 'note') return block.lines.join('\n');
    if (what === 'output' && block.kind === 'output') return block.helper ? `${block.helper} ${block.path}` : block.path;
    if (what === 'rung' && block.kind === 'rung') return GrafcetStudioLadderExpr.api.printRung(block.rung);
    if (what === 'each' && block.kind === 'each') return block.list;
    if (what === 'cond' && block.kind === 'if') return block.conds[ci]?.field || '';
    return '';
  }

  /** An operand as it is typed: a lone {{field}} shows as the field name. */
  function operandText(value: string): string {
    const lone = value.match(/^\{\{\s*([^{}\s]+)\s*\}\}$/);
    return lone ? lone[1] : value;
  }

  /** Typed text back into an operand: a field name gets {{ }}, an address stays as typed; null when invalid. */
  function typedOperand(text: string, chain: string[]): string | null {
    const isPath = L().isPath;
    if (/\{\{/.test(text)) return L().isOperand(text) ? text : null;
    const ctx = ctxFor(chain);
    const found = ctx.scopes ? resolve(text, ctx.scopes) : null;
    if (isPath(text) && (found || /[a-z.]/.test(text))) return `{{${text}}}`;
    return L().isOperand(text) ? text : null;
  }

  function startOperandEdit(target: HTMLElement, key: string, block: Block): void {
    if (block.kind !== 'rung') return;
    const el = target.dataset.el || '';
    const op = target.dataset.op || '';
    editing = { key, what: 'op', ci: 0, el, op };
    select(key, el);
    const raw = operandOf(block.rung, el, op);
    const value = PATH_OPS.includes(op) ? raw : operandText(raw);
    const options = fieldOptions(rungChain(key, el, op)).map(path => `<option value="${esc(path)}">`).join('');
    target.innerHTML = `<input class="tb-edit tb-edit-op" spellcheck="false" list="tb-fields-dl" value="${esc(value)}"><datalist id="tb-fields-dl">${options}</datalist>`;
    const input = target.querySelector<HTMLInputElement>('.tb-edit');
    if (!input) return;
    input.style.width = Math.max(8, value.length + 2) + 'ch';
    input.focus();
    input.select();
    input.addEventListener('input', () => { input.style.width = Math.max(8, input.value.length + 2) + 'ch'; });
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); finishEdit(input.value, false); }
      else if (event.key === 'Enter') { event.preventDefault(); finishEdit(input.value, true); }
      if (!isTabKey(event as KeyboardEvent)) event.stopPropagation();
    });
    input.addEventListener('blur', () => finishEdit(input.value, true));
  }

  function startEdit(target: HTMLElement): void {
    const host = target.closest<HTMLElement>('[data-addr]');
    if (editing || !host) return;
    const key = host.dataset.addr || '';
    const block = T().blockAt(model, T().parseAddr(key));
    const what = target.dataset.edit || '';
    const ci = Number(target.dataset.ci || 0);
    if (!block) return;
    if (what === 'op') { startOperandEdit(target, key, block); return; }
    editing = { key, what, ci };
    select(key);
    const value = editedValue(block, what, ci);
    target.innerHTML = what === 'note'
      ? `<textarea class="tb-edit" rows="${Math.max(2, value.split('\n').length)}" spellcheck="false">${esc(value)}</textarea>`
      : `<input class="tb-edit${what === 'rung' ? ' tb-edit-wide' : ''}" spellcheck="false" value="${esc(value)}">`;
    const input = target.querySelector<HTMLInputElement | HTMLTextAreaElement>('.tb-edit');
    if (!input) return;
    input.focus();
    input.select();
    input.addEventListener('keydown', event => {
      const key = (event as KeyboardEvent).key;
      if (key === 'Escape') { event.preventDefault(); finishEdit(input.value, false); }
      else if (key === 'Enter' && (what !== 'note' || (event as KeyboardEvent).ctrlKey)) { event.preventDefault(); finishEdit(input.value, true); }
      if (!isTabKey(event as KeyboardEvent)) event.stopPropagation();
    });
    input.addEventListener('blur', () => finishEdit(input.value, true));
  }

  function finishEdit(value: string, save: boolean): void {
    const edit = editing;
    if (!edit) return;
    editing = null;
    if (!save) { draw(); return; }
    commitEdit(edit, value);
  }

  /** Writes one typed value (from an inline editor or the Properties panel) into the template. */
  function commitEdit(edit: NonNullable<typeof editing>, value: string): void {
    const next = T().clone(model);
    const block = T().blockAt(next, T().parseAddr(edit.key));
    if (!block) { draw(); return; }
    const text = value.trim();
    const isPath = GrafcetStudioLadderExpr.api.isPath;
    if (edit.what === 'op' && block.kind === 'rung' && edit.el === 'fb') {
      const rung = withOperand(block.rung, 'fb', 'fb', value);
      if (!rung) { draw(); return; }
      block.rung = rung;
      apply(next, edit.key);
      return;
    }
    if (edit.what === 'op' && block.kind === 'rung') {
      const el = edit.el || '';
      const op = edit.op || '';
      const bare = text.replace(/^\{\{\s*|\s*\}\}$/g, '');
      const field = text.replace(/^\{\{\{?\s*|\s*\}?\}\}$/g, '');
      const typed = op === 'op' ? (isPath(field) ? `{{{${field}}}}` : null)
        : !text && OPTIONAL_OPS.includes(op) ? ''
        : PATH_OPS.includes(op) ? (isPath(bare) ? bare : null)
        : typedOperand(text, rungChain(edit.key, el, op));
      if (typed === null) { status(`"${text}" is not ${PATH_OPS.includes(op) || op === 'op' ? 'a field' : 'a field or an address'}`); draw(); return; }
      const rung = withOperand(block.rung, el, op, typed);
      if (!rung) { draw(); return; }
      block.rung = rung;
      apply(next, edit.key);
      return;
    }
    if (edit.what === 'comment' && block.kind === 'comment') {
      block.text = value.replace(/^;/, '').replace(/\s+$/, '');
    } else if (edit.what === 'note' && block.kind === 'note') {
      block.lines = value.replace(/\r/g, '').split('\n');
    } else if (edit.what === 'rung' && block.kind === 'rung') {
      const result = GrafcetStudioLadderExpr.api.parseRung(text);
      if (!result.ok) {
        status('Rung not changed: ' + result.error);
        draw();
        return;
      }
      block.rung = result.rung;
    } else if (edit.what === 'output' && block.kind === 'output') {
      const device = text.match(/^renderDevice\s+(\S+)$/);
      const path = device ? device[1] : text;
      if (!isPath(path)) { status(`"${text}" is not a field`); draw(); return; }
      block.helper = device ? 'renderDevice' : '';
      block.path = path;
    } else if (edit.what === 'each' && block.kind === 'each') {
      if (!isPath(text)) { status(`"${text}" is not a list field`); draw(); return; }
      block.list = text;
    } else if (edit.what === 'cond' && block.kind === 'if' && block.conds[edit.ci]) {
      if (!isPath(text)) { status(`"${text}" is not a field`); draw(); return; }
      block.conds[edit.ci].field = text;
    }
    apply(next);
  }

  function act(name: string, target: HTMLElement): void {
    const host = target.closest<HTMLElement>('[data-addr]');
    if (!host) return;
    const key = host.dataset.addr || '';
    const addr = T().parseAddr(key);
    if (name === 'del') { apply(T().removeAt(model, addr), ''); return; }
    if (name === 'dup') {
      const block = T().blockAt(model, addr);
      if (!block) return;
      const index = addr[addr.length - 1] as number;
      const copyKey = T().addrKey([...addr.slice(0, -1), index + 1]);
      apply(T().insertAt(model, addr.slice(0, -1), index + 1, JSON.parse(JSON.stringify(block))), copyKey);
      return;
    }
    if (name === 'fold') {
      if (folded.has(key)) folded.delete(key); else folded.add(key);
      draw();
      return;
    }
    const next = T().clone(model);
    const block = T().blockAt(next, addr);
    if (!block || block.kind !== 'if') return;
    const ci = Number(target.dataset.ci || 0);
    const cond = block.conds[ci];
    switch (name) {
      case 'op': {
        cond.op = (target as HTMLSelectElement).value as Cond['op'];
        if (cond.op === 'eq' || cond.op === 'ne') cond.value = cond.value || '""';
        else delete cond.value;
        break;
      }
      case 'val': cond.value = T().valueLiteral((target as HTMLInputElement).value); break;
      case 'join': block.join = block.join === 'and' ? 'or' : 'and'; break;
      case 'cond-add': block.conds.push({ field: 'Field', op: 'truthy' }); break;
      case 'cond-del': block.conds.splice(ci, 1); break;
      case 'else-add': block.else = []; break;
      case 'else-del':
        if (block.else && block.else.length && !window.confirm('Remove the ELSE branch and its blocks?')) return;
        block.else = null;
        break;
      default: return;
    }
    apply(next, key);
  }

  /** Writes a changed rung back into its block (refused, nothing changes, when the template would not read back). */
  function applyRung(key: string, rung: Rung, pick: string | null): void {
    const next = T().clone(model);
    const block = T().blockAt(next, T().parseAddr(key));
    if (!block || block.kind !== 'rung') return;
    block.rung = rung;
    const before = picked;
    picked = pick ? { block: key, el: pick } : null;
    if (!apply(next, key)) { picked = before; draw(); }
  }

  /** Where "+ OR" puts the new branch's first contact (mirrors editRung 'parallel'). */
  function parallelTarget(rung: Rung, path: GrafcetStudioLadderExpr.ElPath): GrafcetStudioLadderExpr.ElPath {
    const elem = L().elemAt(rung, path);
    const listPath = path.slice(0, -1);
    const list = L().listAt(rung, listPath) || [];
    const around = listPath.length >= 3 && listPath[listPath.length - 2] === 'b' ? L().elemAt(rung, listPath.slice(0, -2)) : null;
    if (elem && elem.kind === 'par') return [...path, 'b', elem.branches.length];
    if (around && around.kind === 'par' && list.length === 1) return [...listPath.slice(0, -1), (listPath[listPath.length - 1] as number) + 1];
    return [...path, 'b', 1];
  }

  function rungAct(name: string, target: HTMLElement): void {
    const host = target.closest<HTMLElement>('[data-addr]');
    if (!host) return;
    const key = host.dataset.addr || '';
    const block = T().blockAt(model, T().parseAddr(key));
    if (!block || block.kind !== 'rung') return;
    const own = target.closest<HTMLElement>('[data-el]');
    const el = own ? own.dataset.el || '' : picked && picked.block === key ? picked.el : '';
    const rung = block.rung;
    const value = (target as HTMLSelectElement).value;
    try {
      if (name === 'condAdd') {
        return applyRung(key, L().editRung(rung, { op: 'insert', listPath: [], index: 0, elem: L().newContact() }), 'e:0');
      }
      if (el === 'fb') {
        // the box stands alone: deleting it deletes the rung
        if (name === 'del') { apply(T().removeAt(model, T().parseAddr(key)), ''); return; }
        if (name === 'instr' && value !== 'FB') {
          // back to an output: the box lines are dropped, a rung needs a contact
          const instr = value as GrafcetStudioLadderExpr.Instr;
          const series = rung.series.length ? L().cloneRung(rung).series : [L().newContact()];
          return applyRung(key, { series, coils: [{ instr, operands: instr === 'MOV' ? ['#0', '{{Target}}'] : ['{{Target}}'] }] }, 'c:0');
        }
        return;
      }
      if (name === 'outAdd') {
        const from = el ? elPath(el) : [], index = !rung.branches ? 1 : from[0] === 'o' ? (from[1] as number) + 1 : rung.branches.length;
        return applyRung(key, L().editRung(rung, { op: 'addOut', index, branch: { cond: [L().newContact()], coils: [{ instr: 'OUT', operands: ['{{Target}}'] }] } }), `e:o/${index}/0`);
      }
      if (name === 'outUp' || name === 'outDown' || name === 'outDel') {
        const path = elPath(el), index = path[1] as number, to = index + (name === 'outUp' ? -1 : 1);
        if (path[0] !== 'o') return;
        if (name === 'outDel') return applyRung(key, L().editRung(rung, { op: 'removeOut', index }), null);
        return applyRung(key, L().editRung(rung, { op: 'moveOut', index, to }), el.slice(0, 2) + L().pathKey(['o', to, ...path.slice(2)]));
      }
      if (el.startsWith('c:')) {
        const at = L().coilsAt(rung, elPath(el));
        if (!at) return;
        const { coils, index, out } = at, coil = coils[index], base: ElPath = out === undefined ? [] : ['o', out];
        const coilEl = (i: number): string => 'c:' + L().pathKey([...base, i]);
        if (name === 'before') {
          const listPath: ElPath = coil.con ? [...base, 'k', index] : base, end = L().listAt(rung, listPath)!.length;
          return applyRung(key, L().editRung(rung, { op: 'insert', listPath, index: end, elem: L().newContact() }), 'e:' + L().pathKey([...listPath, end]));
        }
        if (name === 'conAdd') return applyRung(key, L().editRung(rung, { op: 'coil', out, index: index + 1, coil: { instr: 'RES', operands: ['{{Target}}'], con: [] }, insert: true }), coilEl(index + 1));
        if (name === 'instr' && value === 'FB') {
          if (rung.branches || rung.coils.length > 1) { status('An FB box stands alone: delete the other outputs of this rung first'); drawProps(); return; }
          return applyRung(key, { series: L().cloneRung(rung).series, coils: [], fb: ['FBCALL {{Field}}'] }, 'fb');
        }
        if (name === 'del') return applyRung(key, L().editRung(rung, { op: 'coil', out, index, coil: null }), null);
        if (name === 'coilAdd') return applyRung(key, L().editRung(rung, { op: 'coil', out, index: index + 1, coil: { instr: 'RES', operands: ['{{Target}}'] }, insert: true }), coilEl(L().plainIndex(coils, index + 1)));
        if (name === 'instr' && coil) {
          const instr = value as GrafcetStudioLadderExpr.Instr;
          const target = coil.operands[coil.operands.length - 1] || '{{Target}}';
          const operands = instr === 'MOV' ? (coil.instr === 'MOV' ? coil.operands : ['#0', target]) : [target];
          return applyRung(key, L().editRung(rung, { op: 'coil', out, index, coil: { instr, operands } }), el);
        }
        return;
      }
      if (name === 'coilAdd') {
        // on the common condition; beside branches that is a branch without contacts
        const coil: Coil = { instr: 'RES', operands: ['{{Target}}'] };
        if (rung.branches) return applyRung(key, L().editRung(rung, { op: 'addOut', index: rung.branches.length, branch: { cond: [], coils: [coil] } }), `c:o/${rung.branches.length}/0`);
        return applyRung(key, L().editRung(rung, { op: 'coil', index: rung.coils.length, coil, insert: true }), 'c:' + L().plainIndex(rung.coils, rung.coils.length));
      }
      if (!el) return;
      const path = elPath(el);
      if (el.startsWith('b:')) {
        if (name === 'del') return applyRung(key, L().editRung(rung, { op: 'removeBranch', path }), null);
        if (name === 'filter') {
          const next = L().cloneRung(rung);
          const branch = L().branchAt(next, path);
          if (!branch || branch.kind !== 'orEach') return;
          if (branch.filter) delete branch.filter; else branch.filter = 'Field';
          return applyRung(key, next, el);
        }
        return;
      }
      const index = path[path.length - 1] as number;
      const listPath = path.slice(0, -1);
      const after = 'e:' + L().pathKey([...listPath, index + 1]);
      switch (name) {
        case 'del': return applyRung(key, L().editRung(rung, { op: 'remove', path }), null);
        case 'and': return applyRung(key, L().editRung(rung, { op: 'insert', listPath, index: index + 1, elem: L().newContact() }), after);
        case 'andEach':
          return applyRung(key, L().editRung(rung, { op: 'insert', listPath, index: index + 1, elem: { kind: 'andEach', list: 'List', body: [L().newContact()] } }), after);
        case 'or':
          return applyRung(key, L().editRung(rung, { op: 'parallel', path, branch: { kind: 'series', items: [L().newContact()] } }), 'e:' + L().pathKey([...parallelTarget(rung, path), 0]));
        case 'orEach':
          return applyRung(key, L().editRung(rung, { op: 'parallel', path, branch: { kind: 'orEach', list: 'List', body: [L().newContact()] } }), 'b:' + L().pathKey(parallelTarget(rung, path)));
      }
      const next = L().cloneRung(rung);
      const elem = L().elemAt(next, path);
      if (!elem) return;
      if (name === 'filter' && elem.kind === 'andEach') {
        if (elem.filter) delete elem.filter; else elem.filter = 'Field';
      } else if (elem.kind === 'par' || elem.kind === 'andEach') {
        return;
      } else if (name === 'nc' && elem.kind === 'tag') {
        elem.nc = !elem.nc;
      } else if (name === 'edge' && elem.kind === 'tag') {
        if (value === 'P' || value === 'F') elem.edge = value; else delete elem.edge;
      } else if (name === 'cmpop' && elem.kind === 'cmp') {
        if (value === 'field' && L().cmpField(elem.op)) return;
        elem.op = value === 'field' ? '{{{compare}}}' : value;
      } else if (name === 'guard') {
        if (elem.guard) delete elem.guard; else elem.guard = 'Field';
      } else if (name === 'type' && value !== elem.kind) {
        // keep what was typed: the contact's field moves to the new kind
        const first = elem.kind === 'tag' ? elem.ref : elem.kind === 'cmp' ? elem.a : `{{${elem.path}}}`;
        const lone = first.match(/^\{\{\s*([^{}\s]+)\s*\}\}$/);
        const made: Contact = value === 'cmp' ? { kind: 'cmp', a: first, b: '#0', op: '=' }
          : value === 'expr' ? { kind: 'expr', path: lone ? lone[1] : 'Field' }
          : { kind: 'tag', ref: first, nc: false };
        if (elem.guard) made.guard = elem.guard;
        return applyRung(key, L().editRung(rung, { op: 'replace', path, elem: made }), el);
      } else {
        return;
      }
      return applyRung(key, next, el);
    } catch (error) {
      status('Rung not changed: ' + (error instanceof Error ? error.message : String(error)));
    }
  }

  function dropOnOperand(slot: HTMLElement, field: FieldDrag): void {
    const host = slot.closest<HTMLElement>('[data-addr]');
    if (!host) return;
    const key = host.dataset.addr || '';
    const block = T().blockAt(model, T().parseAddr(key));
    if (!block || block.kind !== 'rung') return;
    const el = slot.dataset.el || '';
    const op = slot.dataset.op || '';
    const path = pathFor(field, rungChain(key, el, op));
    if (path === null) { status(`${field.path} is not in scope here`); return; }
    if (el === 'fb') {
      const lines = [...(block.rung.fb || [])];
      lines[lines.length - 1] = (lines[lines.length - 1] || '') + ` {{${path}}}`;
      const boxed = withOperand(block.rung, 'fb', 'fb', lines.join('\n'));
      if (boxed) applyRung(key, boxed, 'fb');
      return;
    }
    const rung = withOperand(block.rung, el, op, PATH_OPS.includes(op) ? path : `{{${path}}}`);
    if (rung) applyRung(key, rung, el);
  }

  function dropOnZone(zone: HTMLElement, drag: Drag): void {
    const listAddr = T().parseAddr(zone.dataset.list || '');
    const index = Number(zone.dataset.index || 0);
    const newKey = T().addrKey([...listAddr, index]);
    if ('move' in drag) {
      const next = T().moveTo(model, T().parseAddr(drag.move), listAddr, index);
      if (!next) { status('A block cannot be moved into itself'); return; }
      apply(next, '');
    } else if ('add' in drag) {
      apply(T().insertAt(model, listAddr, index, T().newBlock(drag.add)), newKey);
    } else {
      const path = pathFor(drag.field, T().eachChain(model, listAddr));
      if (path === null) { status(`${drag.field.path} is not in scope here`); return; }
      const block: Block = drag.field.kind === 'list'
        ? { kind: 'each', list: path, body: [] }
        : { kind: 'if', join: 'and', conds: [{ field: path, op: 'truthy' }], then: [], else: null };
      apply(T().insertAt(model, listAddr, index, block), newKey);
    }
  }

  function dropOnSlot(slot: HTMLElement, field: FieldDrag): void {
    if (slot.dataset.slot === 'op') { dropOnOperand(slot, field); return; }
    const host = slot.closest<HTMLElement>('[data-addr]');
    if (!host) return;
    const key = host.dataset.addr || '';
    const addr = T().parseAddr(key);
    const path = pathFor(field, T().eachChain(model, addr.slice(0, -1)));
    if (path === null) { status(`${field.path} is not in scope here`); return; }
    const next = T().clone(model);
    const block = T().blockAt(next, addr);
    if (!block) return;
    const kind = slot.dataset.slot;
    if (kind === 'each' && block.kind === 'each') block.list = path;
    else if (kind === 'output' && block.kind === 'output') block.path = path;
    else if (kind === 'comment' && block.kind === 'comment') block.text += (/[^\s:=([/-]$/.test(block.text) ? ' ' : '') + `{{${path}}}`;
    else if (kind === 'cond' && block.kind === 'if' && block.conds[Number(slot.dataset.ci || 0)]) block.conds[Number(slot.dataset.ci || 0)].field = path;
    else return;
    apply(next, key);
  }

  // ---------- where a drag lands ----------
  // The whole canvas takes a drop: a block goes to the gap nearest the pointer, a field to the operand it is over
  // (or, away from one, to the nearest gap as a new IF / FOR EACH). The marked target is always what a drop does.

  /** This close (px) to the bottom edge of an IF / FOR EACH, a drop goes after the block, not into it. */
  const AFTER_EDGE = 8;
  /** How far (px) from a chip in a block's header a dragged field still counts as on the chip: covers the "FOR EACH" label. */
  const CHIP_REACH = 80;
  /** Auto-scroll: height of the band at the top / bottom of the canvas, and the speed at its edge (px per second). */
  const SCROLL_BAND = 110;
  const SCROLL_SPEED = 2600;
  /** No dragover for this long (ms): the pointer left the window, stop scrolling. */
  const DRAG_STALE = 400;

  let dragPoint = { x: 0, y: 0, at: 0 };
  let scrollFrame = 0;

  function clearDrag(): void {
    dragging = null;
    cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
    if (!root) return;
    root.classList.remove('tb-dragging', 'tb-dragging-field');
    root.querySelectorAll('.is-drag-source').forEach(node => node.classList.remove('is-drag-source'));
    markTarget(null);
  }

  function markTarget(target: HTMLElement | null): void {
    if (!root || target?.classList.contains('is-over')) return;
    root.querySelectorAll('.is-over').forEach(node => node.classList.remove('is-over'));
    target?.classList.add('is-over');
  }

  /** The operand / chip of `host` nearest the point; null when none is within `reach`. */
  function nearestSlot(host: HTMLElement, x: number, y: number, reach: number): HTMLElement | null {
    let best: HTMLElement | null = null;
    let bestAt = reach;
    host.querySelectorAll<HTMLElement>('[data-slot]').forEach(slot => {
      const box = slot.getBoundingClientRect();
      const at = Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
      if (at <= bestAt) { best = slot; bestAt = at; }
    });
    return best;
  }

  /** The gap nearest `y` in the innermost block list under the pointer. */
  function nearestGap(target: HTMLElement, y: number): HTMLElement | null {
    const canvas = root ? root.querySelector<HTMLElement>('.tb-canvas') : null;
    if (!canvas || !canvas.contains(target)) return null;
    let list = target.closest<HTMLElement>('.tb-body');
    // on the THEN / ELSE label or padding: into that branch
    let branch = target.closest<HTMLElement>('.tb-branch-box');
    if (target.classList.contains('tb-if')) {
      // on the strip between THEN and ELSE: still the end of THEN
      const [then, other] = Array.from(target.querySelectorAll<HTMLElement>(':scope > .tb-branch-box'));
      if (other && y >= then.getBoundingClientRect().bottom && y <= other.getBoundingClientRect().top) branch = then;
    }
    if (branch && (!list || list.contains(branch))) list = branch.querySelector<HTMLElement>(':scope > .tb-body');
    if (!list) list = canvas.querySelector<HTMLElement>('.tb-view');
    // a block cannot go into itself: over its own inside, use the gaps around it
    const moved = dragging && 'move' in dragging ? canvas.querySelector<HTMLElement>(`.tb-block[data-addr="${dragging.move}"]`) : null;
    if (moved && list && moved.contains(list)) list = moved.parentElement;
    for (let block = list?.closest<HTMLElement>('.tb-block'); block && y > block.getBoundingClientRect().bottom - AFTER_EDGE; block = list?.closest<HTMLElement>('.tb-block')) {
      list = block.parentElement;
    }
    let best: HTMLElement | null = null;
    let bestAt = Infinity;
    Array.from(list ? list.children : []).forEach(node => {
      if (!node.classList.contains('tb-drop')) return;
      const box = node.getBoundingClientRect();
      // to the edges, not the middle: the marked gap is open, and opening it must not make another one nearer
      const at = Math.max(box.top - y, 0, y - box.bottom);
      if (at < bestAt) { best = node as HTMLElement; bestAt = at; }
    });
    return best;
  }

  /** What a drop at this point lands on: an operand / chip ([data-slot]) or a gap (data-list + data-index). */
  function dropTarget(target: HTMLElement | null, x: number, y: number): HTMLElement | null {
    if (!target || !dragging) return null;
    if ('field' in dragging) {
      // a list or an object has no text of its own: over a comment it goes to the gap, like away from any chip
      const comment = target.closest<HTMLElement>('.tb-comment');
      if (comment) {
        return dragging.field.kind === 'list' || dragging.field.kind === 'object' ? nearestGap(target, y)
          : comment.querySelector<HTMLElement>('[data-slot]');
      }
      const slot = target.closest<HTMLElement>('[data-slot]');
      if (slot) return slot;
      const part = target.closest<HTMLElement>('.tb-cell, .tb-pill');
      const head = part ? null : target.closest<HTMLElement>('.tb-head, .tb-output');
      const near = part ? nearestSlot(part, x, y, Infinity) : head ? nearestSlot(head, x, y, CHIP_REACH) : null;
      if (near) return near;
    }
    return nearestGap(target, y);
  }

  /** Scrolls the canvas while a drag is held near its top or bottom edge, faster the closer to the edge. */
  function scrollWhileDragging(last: number): void {
    scrollFrame = requestAnimationFrame(now => {
      const canvas = root ? root.querySelector<HTMLElement>('.tb-canvas') : null;
      if (!dragging || !canvas) { scrollFrame = 0; return; }
      const box = canvas.getBoundingClientRect();
      const { x, y } = dragPoint;
      const inside = x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
      if (performance.now() - dragPoint.at > DRAG_STALE) markTarget(null);
      else if (inside) {
        const band = Math.min(SCROLL_BAND, box.height / 4);
        const up = Math.max(0, 1 - (y - box.top) / band);
        const down = Math.max(0, 1 - (box.bottom - y) / band);
        const before = canvas.scrollTop;
        const step = (down * down - up * up) * SCROLL_SPEED * Math.min(now - last, 50) / 1000;
        if (step) canvas.scrollTop = before + (step > 0 ? Math.ceil(step) : Math.floor(step));
        // the content moved under a still pointer: mark what is there now
        if (canvas.scrollTop !== before) markTarget(dropTarget(document.elementFromPoint(x, y) as HTMLElement | null, x, y));
      }
      scrollWhileDragging(now);
    });
  }

  function bind(container: HTMLElement): void {
    if (container.dataset.tbBound) return;
    container.dataset.tbBound = '1';
    watchWidth(container);
    container.addEventListener('click', event => {
      const target = event.target as HTMLElement;
      const button = target.closest<HTMLElement>('button[data-act]');
      if (button) { act(button.dataset.act || '', button); return; }
      if (target.closest('.tb-edit, select, input')) return;
      const rungTool = target.closest<HTMLElement>('[data-ract]');
      if (rungTool) { rungAct(rungTool.dataset.ract || '', rungTool); return; }
      const block = target.closest<HTMLElement>('.tb-canvas [data-addr]');
      if (!block) return;
      const part = target.closest<HTMLElement>('.tb-ladder [data-el]');
      const key = block.dataset.addr || '';
      const pick = part ? part.dataset.el || null : null;
      if (key !== selected || pick !== (picked ? picked.el : null)) select(key, pick);
      container.querySelector<HTMLElement>('.tb-canvas')?.focus({ preventScroll: true });
    });
    container.addEventListener('dblclick', event => {
      const target = (event.target as HTMLElement).closest<HTMLElement>('[data-edit]');
      if (target) { event.preventDefault(); startEdit(target); }
    });
    container.addEventListener('change', event => {
      const target = event.target as HTMLElement;
      if (target.matches('select[data-act], input[data-act]')) act(target.dataset.act || '', target);
      else if (target.matches('select[data-ract]')) rungAct(target.dataset.ract || '', target);
    });
    container.addEventListener('keydown', event => {
      const target = event.target as HTMLElement;
      if (target.closest('input, select, textarea')) return;
      const ctrl = event.ctrlKey || event.metaKey;
      // Undo and redo are not here but in undoKey: they also work when the focus is not in the blocks.
      if (event.key === 'Delete' && picked) {
        event.preventDefault();
        const host = root ? root.querySelector<HTMLElement>(`.tb-block[data-addr="${picked.block}"]`) : null;
        if (host) rungAct('del', host);
      }
      else if (event.key === '/' && !ctrl && picked) {
        // NO <-> NC from the keyboard only: a click on a contact picks it and never changes it
        event.preventDefault();
        const block = T().blockAt(model, T().parseAddr(picked.block));
        const elem = block && block.kind === 'rung' && picked.el.startsWith('e:') ? L().elemAt(block.rung, elPath(picked.el)) : null;
        const host = root ? root.querySelector<HTMLElement>(`.tb-block[data-addr="${picked.block}"]`) : null;
        if (elem && elem.kind === 'tag' && host) rungAct('nc', host);
        else status('"/" switches a contact between normally open and normally closed');
      }
      else if (event.key === 'Delete' && selected) { event.preventDefault(); apply(T().removeAt(model, T().parseAddr(selected)), ''); }
      else if (event.key === 'Escape' && picked) { event.preventDefault(); event.stopPropagation(); select(selected); }
      else if (event.key === 'Escape' && selected) { event.preventDefault(); event.stopPropagation(); select(''); }
    });
    container.addEventListener('dragstart', event => {
      const source = (event.target as HTMLElement).closest<HTMLElement>('[draggable="true"]');
      if (!source || !event.dataTransfer) return;
      if (source.dataset.drag !== undefined) dragging = { move: source.dataset.drag };
      else if (source.dataset.new) dragging = { add: source.dataset.new as NewKind };
      else if (source.dataset.field) dragging = { field: JSON.parse(source.dataset.field) as FieldDrag };
      else return;
      event.dataTransfer.setData('application/x-template-block', '1');
      event.dataTransfer.effectAllowed = 'copyMove';
      const block = source.dataset.drag !== undefined ? source.closest<HTMLElement>('.tb-block') : null;
      // after the event: Chromium drops the drag when something covers its source during dragstart
      window.setTimeout(() => {
        if (!dragging) return;
        container.classList.add('tb-dragging');
        container.classList.toggle('tb-dragging-field', 'field' in dragging);
        block?.classList.add('is-drag-source');
        cancelAnimationFrame(scrollFrame);
        scrollWhileDragging(performance.now());
      }, 0);
    });
    const onDrag = (event: DragEvent): void => {
      if (!dragging) return;
      dragPoint = { x: event.clientX, y: event.clientY, at: performance.now() };
      const target = dropTarget(event.target as HTMLElement, event.clientX, event.clientY);
      markTarget(target);
      if (target) event.preventDefault();
    };
    // dragenter too: when a gap opens under the pointer, Chromium asks only that event whether a drop is allowed
    container.addEventListener('dragenter', onDrag);
    container.addEventListener('dragover', onDrag);
    container.addEventListener('drop', event => {
      const target = dropTarget(event.target as HTMLElement, event.clientX, event.clientY);
      const drag = dragging;
      clearDrag();
      if (!target || !drag) return;
      event.preventDefault();
      if (target.dataset.slot !== undefined) {
        if ('field' in drag) dropOnSlot(target, drag.field);
        return;
      }
      const before = lastText;
      dropOnZone(target, drag);
      // a block added at the bottom edge makes the template longer: show all of it
      if (lastText !== before) container.querySelector('.tb-block.is-selected')?.scrollIntoView({ block: 'nearest' });
    });
    container.addEventListener('dragend', clearDrag);
  }

  /** Shows `blocks` in `container`. Text that did not come from an edit here (another file, Text mode) resets undo. */
  export function render(container: HTMLElement, blocks: Block[], h: Hooks): void {
    hooks = h;
    root = container;
    const text = T().print(blocks);
    if (text !== lastText) {
      undoStack = [];
      redoStack = [];
      selected = '';
      picked = null;
      folded.clear();
    }
    // The same text again, from outside (the fields came from the host): what is being typed must survive the redraw.
    const box = text === lastText && !committing ? openBox() : null;
    lastText = text;
    model = blocks;
    bind(container);
    if (box && container.contains(box)) return; // closing the box draws
    editing = null;
    draw(!!box);
  }

  export const api = { render, clearProps, align: alignRails, undoKey, applyOpenEdit };
}
