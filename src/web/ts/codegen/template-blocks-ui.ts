// Read-only view of a template in block form (docs/DESIGN_TEMPLATE_BLOCKS.md, P1): nested IF / FOR EACH
// blocks with coloured branches, field chips, and each "->" line drawn as a simple ladder row.
// Editing (drag and drop, palette) comes in P2/P3.
namespace GrafcetStudioTemplateBlocksUi {
  type Block = GrafcetStudioTemplateBlocks.Block;
  type Cond = GrafcetStudioTemplateBlocks.Cond;
  type Elem = GrafcetStudioLadderExpr.Elem;
  type Contact = GrafcetStudioLadderExpr.Contact;
  type Rung = GrafcetStudioLadderExpr.Rung;

  function esc(text: string): string {
    return String(text ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** E: field of the item being looped, ↑: outer scope (../), R: top-level data. */
  function chipKind(path: string, depth: number): { letter: string; css: string; hint: string } {
    if (path.startsWith('../')) return { letter: '↑', css: 'up', hint: 'outer scope' };
    if (path.startsWith('@root')) return { letter: 'R', css: 'root', hint: 'top-level data' };
    if (depth > 0) return { letter: 'E', css: 'item', hint: 'field of the current item' };
    return { letter: 'R', css: 'root', hint: 'top-level data' };
  }

  function chip(path: string, depth: number): string {
    const kind = chipKind(path, depth);
    const name = path.replace(/^(\.\.\/)+/, '');
    return `<span class="tb-chip tb-chip-${kind.css}" title="{{${esc(path)}}} - ${kind.hint}"><i>${kind.letter}</i>${esc(name)}</span>`;
  }

  /** Text with {{field}} chips (a comment, or an operand such as #{{StepValue}}). */
  function withChips(text: string, depth: number): string {
    return text.split(/(\{\{[^{}]+\}\})/).map(part => {
      const m = part.match(/^\{\{([^{}]+)\}\}$/);
      return m ? chip(m[1].trim(), depth) : esc(part);
    }).join('');
  }

  /** An operand: a field chip, or a fixed address (A). */
  function operand(text: string, depth: number): string {
    if (/\{\{/.test(text)) return withChips(text, depth);
    return `<span class="tb-chip tb-chip-addr" title="fixed address"><i>A</i>${esc(text)}</span>`;
  }

  function condHtml(cond: Cond, depth: number): string {
    const field = chip(cond.field, depth);
    switch (cond.op) {
      case 'truthy': return `${field} <span class="tb-op">is set</span>`;
      case 'falsy': return `${field} <span class="tb-op">is empty</span>`;
      case 'eq': return `${field} <span class="tb-op">==</span> <span class="tb-val">${esc(cond.value || '')}</span>`;
      case 'ne': return `${field} <span class="tb-op">!=</span> <span class="tb-val">${esc(cond.value || '')}</span>`;
    }
  }

  // ---------- ladder ----------

  function contactHtml(contact: Contact, depth: number): string {
    let body: string;
    if (contact.kind === 'tag') {
      const sym = contact.edge ? (contact.nc ? `┤${contact.edge}/├` : `┤${contact.edge}├`) : (contact.nc ? '┤/├' : '┤ ├');
      body = `<span class="tb-sym">${sym}</span>${operand(contact.ref, depth)}`;
    } else if (contact.kind === 'cmp') {
      body = `<span class="tb-sym">CMP</span>${operand(contact.a, depth)}<span class="tb-op">${esc(contact.op)}</span>${operand(contact.b, depth)}`;
    } else {
      body = `<span class="tb-sym">( )</span>${chip(contact.path, depth)}`;
    }
    const css = contact.kind === 'expr' ? ' tb-expr' : contact.kind === 'cmp' ? ' tb-cmp' : '';
    if (!contact.guard) return `<span class="tb-contact${css}">${body}</span>`;
    return `<span class="tb-contact tb-guarded${css}" title="only when ${esc(contact.guard)} is set"><span class="tb-guard">if ${withChips('{{' + contact.guard + '}}', depth)}</span><span class="tb-guarded-body">${body}</span></span>`;
  }

  function loopLabel(list: string, filter: string | undefined, depth: number, joiner: string): string {
    return `<span class="tb-loop-label">${joiner} each ${chip(list, depth)}${filter ? ` with ${chip(filter, depth + 1)}` : ''}</span>`;
  }

  function seriesHtml(items: Elem[], depth: number): string {
    return `<span class="tb-series">${items.map(item => elemHtml(item, depth)).join('<span class="tb-wire"></span>')}</span>`;
  }

  function elemHtml(item: Elem, depth: number): string {
    if (item.kind === 'andEach') {
      return `<span class="tb-loop tb-loop-and">${loopLabel(item.list, item.filter, depth, 'AND')}<span class="tb-loop-row">${seriesHtml(item.body, depth + 1)}<span class="tb-times">×n</span></span></span>`;
    }
    if (item.kind === 'par') {
      return `<span class="tb-par">${item.branches.map(branch => branch.kind === 'orEach'
        ? `<span class="tb-branch"><span class="tb-loop tb-loop-or">${loopLabel(branch.list, branch.filter, depth, 'OR')}<span class="tb-loop-row">${seriesHtml(branch.body, depth + 1)}</span></span></span>`
        : `<span class="tb-branch">${seriesHtml(branch.items, depth)}</span>`).join('')}</span>`;
    }
    return contactHtml(item, depth);
  }

  function rungHtml(rung: Rung, depth: number): string {
    const coils = rung.coils.map(coil => coil.instr === 'MOV'
      ? `<span class="tb-coil tb-box"><b>MOV</b>${operand(coil.operands[0], depth)}<span class="tb-op">→</span>${operand(coil.operands[1], depth)}</span>`
      : `<span class="tb-coil"><span class="tb-sym">(${coil.instr})</span>${operand(coil.operands[0], depth)}</span>`).join('');
    return `<div class="tb-ladder"><span class="tb-rail"></span>${seriesHtml(rung.series, depth)}<span class="tb-wire tb-grow"></span><span class="tb-coils">${coils}</span><span class="tb-rail"></span></div>`;
  }

  // ---------- blocks ----------

  function blocksHtml(blocks: Block[], depth: number): string {
    return blocks.map(block => blockHtml(block, depth)).join('');
  }

  function blockHtml(block: Block, depth: number): string {
    switch (block.kind) {
      case 'blank': return '<div class="tb-blank"></div>';
      case 'comment': return `<div class="tb-block tb-comment"><span class="tb-kw">;</span>${withChips(block.text, depth)}</div>`;
      case 'note': return `<div class="tb-block tb-note" title="Template note: not written to the output">${block.lines.map(esc).join('<br>')}</div>`;
      case 'output': return `<div class="tb-block tb-output"><span class="tb-kw">${block.helper ? 'DEVICE CODE' : 'WRITE'}</span>${chip(block.path, depth)}</div>`;
      case 'rung': return `<div class="tb-block tb-rung">${rungHtml(block.rung, depth)}</div>`;
      case 'each':
        return `<div class="tb-block tb-each"><div class="tb-head"><span class="tb-kw">FOR EACH</span>${chip(block.list, depth)}</div>`
          + `<div class="tb-body">${blocksHtml(block.body, depth + 1)}</div></div>`;
      case 'if': {
        const join = `<span class="tb-kw tb-join">${block.join.toUpperCase()}</span>`;
        const head = block.conds.map(cond => condHtml(cond, depth)).join(join);
        const elseHtml = block.else
          ? `<div class="tb-branch-box tb-else"><span class="tb-kw">ELSE</span><div class="tb-body">${blocksHtml(block.else, depth)}</div></div>`
          : '';
        return `<div class="tb-block tb-if"><div class="tb-head"><span class="tb-kw">IF</span>${head}</div>`
          + `<div class="tb-branch-box tb-then"><span class="tb-kw">THEN</span><div class="tb-body">${blocksHtml(block.then, depth)}</div></div>${elseHtml}</div>`;
      }
    }
  }

  export function render(container: HTMLElement, blocks: Block[]): void {
    container.innerHTML = `<div class="tb-view">${blocksHtml(blocks, 0) || '<div class="tb-empty">Empty template</div>'}</div>`;
  }

  export const api = { render };
}
