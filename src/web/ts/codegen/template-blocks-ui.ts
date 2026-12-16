// Blocks view of a template (docs/DESIGN_TEMPLATE_BLOCKS.md). Layout after TwinCAT HMI "Actions and conditions":
// a palette on the left (blocks + the fields in scope at the selected block), the template on the right as
// nested IF / FOR EACH blocks with field chips, each "->" line drawn as a ladder row.
// P2: drag and drop, double-click to edit, IF tests, delete, fold, undo. Rungs are edited as text until P3.
// Every edit prints the blocks back to text and hands it to the Template Editor (hooks.commit), which re-renders.
namespace GrafcetStudioTemplateBlocksUi {
  type Block = GrafcetStudioTemplateBlocks.Block;
  type Cond = GrafcetStudioTemplateBlocks.Cond;
  type Addr = GrafcetStudioTemplateBlocks.Addr;
  type NewKind = GrafcetStudioTemplateBlocks.NewKind;
  type Elem = GrafcetStudioLadderExpr.Elem;
  type Contact = GrafcetStudioLadderExpr.Contact;
  type Rung = GrafcetStudioLadderExpr.Rung;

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
  let editing: { key: string; what: string; ci: number } | null = null;
  let dragging: Drag | null = null;

  function esc(text: string): string {
    return String(text ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ---------- fields in scope ----------

  function findChild(node: VarNode, name: string): VarNode | null {
    const lower = name.toLowerCase();
    return node.children.find(child => child.name.toLowerCase() === lower) || null;
  }

  /** A Handlebars path against the scope stack; UNKNOWN inside a list that was not found (nothing to check). */
  function resolve(path: string, scopes: VarNode[]): VarNode | null {
    let rest = path.trim();
    let up = 0;
    while (rest.startsWith('../')) { up++; rest = rest.slice(3); }
    let base: VarNode | undefined = scopes[scopes.length - 1 - up];
    if (rest === '@root' || rest.startsWith('@root.')) { base = scopes[0]; rest = rest.slice(6); }
    if (!base) return null;
    let node: VarNode | null = base;
    for (const part of rest.split('.').filter(Boolean)) {
      if (node === UNKNOWN) return UNKNOWN;
      if (!node) return null;
      if (part === 'this' || /^\[.*\]$/.test(part)) continue;
      if (part.startsWith('@')) return UNKNOWN;
      node = findChild(node, part);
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

  function operand(text: string, ctx: Ctx): string {
    if (/\{\{/.test(text)) return withChips(text, ctx);
    return `<span class="tb-chip tb-chip-addr" title="fixed address"><i>A</i>${esc(text)}</span>`;
  }

  // ---------- ladder (read-only drawing; edited as text until P3) ----------

  function contactHtml(contact: Contact, ctx: Ctx): string {
    let body: string;
    if (contact.kind === 'tag') {
      const sym = contact.edge ? (contact.nc ? `┤${contact.edge}/├` : `┤${contact.edge}├`) : (contact.nc ? '┤/├' : '┤ ├');
      body = `<span class="tb-sym">${sym}</span>${operand(contact.ref, ctx)}`;
    } else if (contact.kind === 'cmp') {
      body = `<span class="tb-sym">CMP</span>${operand(contact.a, ctx)}<span class="tb-op">${esc(contact.op)}</span>${operand(contact.b, ctx)}`;
    } else {
      body = `<span class="tb-sym">( )</span>${chip(contact.path, ctx)}`;
    }
    const css = contact.kind === 'expr' ? ' tb-expr' : contact.kind === 'cmp' ? ' tb-cmp' : '';
    if (!contact.guard) return `<span class="tb-contact${css}">${body}</span>`;
    return `<span class="tb-contact tb-guarded${css}" title="only when ${esc(contact.guard)} is set"><span class="tb-guard">if ${chip(contact.guard, ctx)}</span><span class="tb-guarded-body">${body}</span></span>`;
  }

  function loopLabel(list: string, filter: string | undefined, ctx: Ctx, joiner: string): string {
    return `<span class="tb-loop-label">${joiner} each ${chip(list, ctx)}${filter ? ` with ${chip(filter, inList(ctx, list))}` : ''}</span>`;
  }

  function seriesHtml(items: Elem[], ctx: Ctx): string {
    return `<span class="tb-series">${items.map(item => elemHtml(item, ctx)).join('<span class="tb-wire"></span>')}</span>`;
  }

  function elemHtml(item: Elem, ctx: Ctx): string {
    if (item.kind === 'andEach') {
      return `<span class="tb-loop tb-loop-and">${loopLabel(item.list, item.filter, ctx, 'AND')}<span class="tb-loop-row">${seriesHtml(item.body, inList(ctx, item.list))}<span class="tb-times">×n</span></span></span>`;
    }
    if (item.kind === 'par') {
      return `<span class="tb-par">${item.branches.map(branch => branch.kind === 'orEach'
        ? `<span class="tb-branch"><span class="tb-loop tb-loop-or">${loopLabel(branch.list, branch.filter, ctx, 'OR')}<span class="tb-loop-row">${seriesHtml(branch.body, inList(ctx, branch.list))}</span></span></span>`
        : `<span class="tb-branch">${seriesHtml(branch.items, ctx)}</span>`).join('')}</span>`;
    }
    return contactHtml(item, ctx);
  }

  function rungHtml(rung: Rung, ctx: Ctx): string {
    const coils = rung.coils.map(coil => coil.instr === 'MOV'
      ? `<span class="tb-coil tb-box"><b>MOV</b>${operand(coil.operands[0], ctx)}<span class="tb-op">→</span>${operand(coil.operands[1], ctx)}</span>`
      : `<span class="tb-coil"><span class="tb-sym">(${coil.instr})</span>${operand(coil.operands[0], ctx)}</span>`).join('');
    return `<span class="tb-rail"></span>${seriesHtml(rung.series, ctx)}<span class="tb-wire tb-grow"></span><span class="tb-coils">${coils}</span><span class="tb-rail"></span>`;
  }

  // ---------- blocks ----------

  const GRIP = (key: string): string => `<span class="tb-grip" draggable="true" data-drag="${key}" title="Drag to move">⠿</span>`;
  const DEL = '<button class="tb-x" data-act="del" title="Delete (Del)">−</button>';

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
        return `${open('tb-comment')}${GRIP(key)}<span class="tb-kw">;</span><span class="tb-text" data-edit="comment" title="Double-click to edit">${withChips(block.text, ctx) || '&nbsp;'}</span>${DEL}</div>`;
      case 'note':
        return `${open('tb-note', ' title="Template note: not written to the output"')}${GRIP(key)}<span class="tb-text" data-edit="note">${block.lines.map(esc).join('<br>') || '&nbsp;'}</span>${DEL}</div>`;
      case 'output':
        return `${open('tb-output')}${GRIP(key)}<span class="tb-kw">${block.helper ? 'DEVICE CODE' : 'WRITE'}</span>`
          + `<span class="tb-slot" data-edit="output" data-slot="output" title="Double-click to type, or drop a field">${chip(block.path, ctx)}</span>${DEL}</div>`;
      case 'rung':
        return `${open('tb-rung')}${GRIP(key)}<div class="tb-ladder" data-edit="rung" title="Double-click to edit the line">${rungHtml(block.rung, ctx)}</div>${DEL}</div>`;
      case 'each': {
        const inner = inList(ctx, block.list);
        const body = folded.has(key)
          ? `<div class="tb-folded">${countBlocks(block.body)} blocks</div>`
          : `<div class="tb-body">${listHtml(block.body, [...addr, 'body'], inner)}</div>`;
        return `${open('tb-each')}<div class="tb-head">${GRIP(key)}<span class="tb-kw">FOR EACH</span>`
          + `<span class="tb-slot" data-edit="each" data-slot="each" title="Double-click to type, or drop a list">${chip(block.list, ctx)}</span>`
          + `<span class="tb-spacer"></span>${foldButton(key)}${DEL}</div>${body}</div>`;
      }
      case 'if': {
        const join = `<button class="tb-join" data-act="join" title="Click to switch AND / OR">${block.join.toUpperCase()}</button>`;
        const tests = block.conds.map((cond, index) => condHtml(cond, index, block.conds.length, ctx)).join(join);
        const head = `<div class="tb-head">${GRIP(key)}<span class="tb-kw">IF</span>${tests}`
          + `<button class="tb-mini" data-act="cond-add" title="Add a test">+</button><span class="tb-spacer"></span>${foldButton(key)}${DEL}</div>`;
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
      const path = prefix + node.name;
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
    const chain = T().eachChain(model, selectionList());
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
      + '<div class="tb-pal-help">Drag blocks and fields into the template. Double-click a chip, comment or rung to edit it. Del deletes the selected block, Ctrl+Z / Ctrl+Y undo / redo.</div>';
  }

  // ---------- drawing ----------

  function draw(): void {
    if (!root) return;
    const canvas = root.querySelector<HTMLElement>('.tb-canvas');
    const scroll = canvas ? canvas.scrollTop : 0;
    if (selected && !T().blockAt(model, T().parseAddr(selected))) selected = '';
    root.innerHTML = `<div class="tb-shell"><aside class="tb-palette">${paletteHtml()}</aside>`
      + `<div class="tb-canvas" tabindex="0"><div class="tb-view">${listHtml(model, [], topCtx())}</div></div></div>`;
    const next = root.querySelector<HTMLElement>('.tb-canvas');
    if (next) next.scrollTop = scroll;
  }

  function select(key: string): void {
    selected = key;
    if (!root) return;
    root.querySelectorAll('.tb-block.is-selected').forEach(node => node.classList.remove('is-selected'));
    if (key) root.querySelector(`.tb-block[data-addr="${key}"]`)?.classList.add('is-selected');
    const vars = root.querySelector('.tb-vars');
    if (vars) vars.innerHTML = fieldsHtml();
  }

  // ---------- edits ----------

  function status(message: string): void {
    if (hooks) hooks.status(message);
  }

  function commitText(text: string): void {
    lastText = text;
    if (hooks) hooks.commit(text);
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

  function startEdit(target: HTMLElement): void {
    const host = target.closest<HTMLElement>('[data-addr]');
    if (editing || !host) return;
    const key = host.dataset.addr || '';
    const block = T().blockAt(model, T().parseAddr(key));
    const what = target.dataset.edit || '';
    const ci = Number(target.dataset.ci || 0);
    if (!block) return;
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
      event.stopPropagation();
    });
    input.addEventListener('blur', () => finishEdit(input.value, true));
  }

  function finishEdit(value: string, save: boolean): void {
    const edit = editing;
    if (!edit) return;
    editing = null;
    if (!save) { draw(); return; }
    const next = T().clone(model);
    const block = T().blockAt(next, T().parseAddr(edit.key));
    if (!block) { draw(); return; }
    const text = value.trim();
    const isPath = GrafcetStudioLadderExpr.api.isPath;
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
    else if (kind === 'cond' && block.kind === 'if' && block.conds[Number(slot.dataset.ci || 0)]) block.conds[Number(slot.dataset.ci || 0)].field = path;
    else return;
    apply(next, key);
  }

  function clearDrag(): void {
    dragging = null;
    if (!root) return;
    root.classList.remove('tb-dragging');
    root.querySelectorAll('.is-over').forEach(node => node.classList.remove('is-over'));
  }

  function dropTarget(event: Event): HTMLElement | null {
    const target = event.target as HTMLElement | null;
    if (!target || !dragging) return null;
    const zone = target.closest<HTMLElement>('.tb-drop');
    if (zone) return zone;
    const slot = target.closest<HTMLElement>('[data-slot]');
    return slot && 'field' in dragging ? slot : null;
  }

  function bind(container: HTMLElement): void {
    if (container.dataset.tbBound) return;
    container.dataset.tbBound = '1';
    container.addEventListener('click', event => {
      const target = event.target as HTMLElement;
      const button = target.closest<HTMLElement>('button[data-act]');
      if (button) { act(button.dataset.act || '', button); return; }
      if (target.closest('.tb-edit, select, input')) return;
      const block = target.closest<HTMLElement>('.tb-canvas [data-addr]');
      if (block) { select(block.dataset.addr || ''); container.querySelector<HTMLElement>('.tb-canvas')?.focus({ preventScroll: true }); }
    });
    container.addEventListener('dblclick', event => {
      const target = (event.target as HTMLElement).closest<HTMLElement>('[data-edit]');
      if (target) { event.preventDefault(); startEdit(target); }
    });
    container.addEventListener('change', event => {
      const target = event.target as HTMLElement;
      if (target.matches('select[data-act], input[data-act]')) act(target.dataset.act || '', target);
    });
    container.addEventListener('keydown', event => {
      const target = event.target as HTMLElement;
      if (target.closest('input, select, textarea')) return;
      const ctrl = event.ctrlKey || event.metaKey;
      if (ctrl && event.key.toLowerCase() === 'z' && !event.shiftKey) { event.preventDefault(); undo(); }
      else if (ctrl && (event.key.toLowerCase() === 'y' || (event.key.toLowerCase() === 'z' && event.shiftKey))) { event.preventDefault(); redo(); }
      else if (event.key === 'Delete' && selected) { event.preventDefault(); apply(T().removeAt(model, T().parseAddr(selected)), ''); }
      else if (event.key === 'Escape' && selected) { event.preventDefault(); event.stopPropagation(); select(''); }
    });
    container.addEventListener('dragstart', event => {
      const source = (event.target as HTMLElement).closest<HTMLElement>('[draggable="true"]');
      if (!source || !event.dataTransfer) return;
      if (source.dataset.drag !== undefined) dragging = { move: source.dataset.drag };
      else if (source.dataset.new) dragging = { add: source.dataset.new as NewKind };
      else if (source.dataset.field) dragging = { field: JSON.parse(source.dataset.field) as FieldDrag };
      else return;
      event.dataTransfer.setData('text/plain', 'template-block');
      event.dataTransfer.effectAllowed = 'copyMove';
      container.classList.add('tb-dragging');
    });
    container.addEventListener('dragover', event => {
      const target = dropTarget(event);
      if (!target) return;
      event.preventDefault();
      if (!target.classList.contains('is-over')) {
        container.querySelectorAll('.is-over').forEach(node => node.classList.remove('is-over'));
        target.classList.add('is-over');
      }
    });
    container.addEventListener('drop', event => {
      const target = dropTarget(event);
      const drag = dragging;
      clearDrag();
      if (!target || !drag) return;
      event.preventDefault();
      if (target.classList.contains('tb-drop')) dropOnZone(target, drag);
      else if ('field' in drag) dropOnSlot(target, drag.field);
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
      folded.clear();
    }
    lastText = text;
    model = blocks;
    editing = null;
    bind(container);
    draw();
  }

  export const api = { render };
}
