"use strict";

// The handshakes of Flow Relations on screen (docs/DESIGN_FLOW_RELATIONS_V2.md, section 6): one band in the needs column,
// one card beside the block, the sequence in the right panel, the "+ handshake" form, the marks on the canvas and the
// line for Generate Code. What a handshake is and what is wrong with it: flow-handshake.ts. Like the rest of the view this
// only edits the workbook's rows; the actions and transitions are drawn by the user.

type FrHandshake = GrafcetStudioFlowHandshake.Handshake;
type FrHandshakePlace = GrafcetStudioFlowHandshake.Place;
/** The "+ handshake" form: its values live here because changing a flow redraws the lists of steps. */
interface FrHandshakeForm { kind: 'handshake'; giver: string; giveStep: number; taker: string; takeStep: number; offStep: number; }

function frHandshakeStateHtml(h: FrHandshake): string {
  return h.problems.length ? `<span class="fr-hs-state">⚠ ${h.problems.length} to fix</span>` : '<span class="fr-hs-state ok">✓ complete</span>';
}

/** "S11 Wait for B". */
function frStepHtml(code: string, n: number): string {
  const label = n ? frStepLabel(code, n) : '';
  return `<b>S${n || '?'}</b>${label ? ' ' + esc(label) : ''}`;
}

// ---- Flow page ---------------------------------------------------------------------------------------------

/** The handshake rows this flow waits on, under one title; step: where the band goes among the wait points. */
function frHandshakeBands(view: FrView): Array<{ step: number; html: string }> {
  const code = view.flow.code;
  const pick = frState ? frState.pick : null;
  return FH.ofFlow(frHandshakes, code).map(function(h) {
    const gives = frSame(h.giver, code);
    const row = function(step: number, text: string, r: GrafcetStudioFlowHandshake.WaitRow | null): string {
      const wait = r ? view.waits.find(w => w.step === r.step) : undefined;
      const set = wait && r ? wait.sets.find(s => s.conditions.some(c => c.row === r.row)) : undefined;
      return `<div class="fr-hs-at">${frStepHtml(code, step)} ${text}</div>`
        + (set && wait ? frSetHtml(set, 'Wait', String(wait.step), 'Wait-' + wait.step) : '<div class="fr-band-none">⚠ Row missing in Excel</div>');
    };
    const body = gives ? row(h.giveStep, `holds ${esc(h.ready)} ON until`, h.give)
      : row(h.takeStep, 'waits until', h.take) + row(h.offStep, `holds ${esc(h.taken)} ON until`, h.off);
    return {
      step: gives ? h.giveStep : h.takeStep || h.offStep,
      html: `<section class="fr-band fr-v-Wait fr-hs-band${pick && pick.kind === 'handshake' && pick.key === h.key ? ' sel' : ''}">
        <button class="fr-band-title fr-hs-title" data-action="pick-handshake" data-key="${frAttr(h.key)}" title="Show the handshake step by step">HANDSHAKE ⇄ ${esc(gives ? h.taker : h.giver)}
          <span>${gives ? 'gives the part' : 'takes the part'}</span>${frHandshakeStateHtml(h)}</button>${body}
      </section>`
    };
  });
}

/** What the other flow of each handshake waits for from this one: one card, one wire. */
function frHandshakeCardsHtml(view: FrView): string {
  const code = view.flow.code;
  return FH.ofFlow(frHandshakes, code).map(function(h) {
    const gives = frSame(h.giver, code);
    const other = gives ? h.taker : h.giver;
    const rows = (gives ? [h.take, h.off] : [h.give]).filter((r): r is GrafcetStudioFlowHandshake.WaitRow => !!r);
    return `<div class="fr-hs-card fr-v-Wait"${rows.length ? ` data-wire-out="${frAttr(rows[0].signal)}" data-var="Wait"` : ''}>
        <div class="fr-hs-card-head"><button class="fr-hs-open" data-action="pick-handshake" data-key="${frAttr(h.key)}" title="Show the handshake step by step" aria-label="${frAttr('Handshake with ' + other)}">⇄</button>
          <button class="fr-chip fr-chip-link" data-flow="${frAttr(other)}" title="${frAttr('Open ' + other)}">${esc(other)}</button> ${gives ? 'takes the part' : 'gives the part'}</div>
        ${rows.map(r => `<div class="fr-hs-line" title="Relations row ${r.row}">${frStepHtml(other, r.step)} <span>waits for</span> <code>${esc(r.signal)} ${r.on ? 'ON' : 'OFF'}</code></div>`).join('')
          || '<div class="fr-hs-line">⚠ Row missing in Excel</div>'}
      </div>`;
  }).join('');
}

// ---- Right panel -------------------------------------------------------------------------------------------

/** The handshake step by step: who does what, and at each place whether the sheet and the diagram agree. */
function frHandshakeDetailHtml(view: FrView, key: string): string {
  const h = FH.ofFlow(frHandshakes, view.flow.code).find(x => x.key === key);
  if (!h) return '';
  const editable = !!(frState && frState.sheets);
  const { giver, taker, ready, taken } = h;
  const known = (code: string) => !!frStepsOf(code);
  const line = function(at: FrHandshakePlace, code: string, step: number, text: string, r?: GrafcetStudioFlowHandshake.WaitRow | null): string {
    const bad = h.problems.filter(p => p.at === at);
    const source = r ? 'Relations row ' + r.row : '';
    const state = bad.length ? bad.map(p => `<small class="bad" title="${frAttr(p.message)}">⚠ ${esc(p.short)}</small>`).join('')
      : !known(code) ? `<small>${source ? source + '. ' : ''}No diagram to compare with</small>`
      : `<small>✓ ${source ? source + ', same in the diagram' : 'In the diagram'}</small>`;
    return `<li><span class="fr-hs-who">${esc(code)}<br>S${step || '?'}</span><span>${text}${bad.length && source ? `<small>${source}</small>` : ''}${state}</span></li>`;
  };
  const chip = (code: string) => `<button class="fr-chip fr-chip-link" data-flow="${frAttr(code)}" title="${frAttr('Open ' + code)}">${esc(code)}</button>`;
  const name = (code: string, signal: string) => `<code>${esc(code)}.${esc(signal)}</code>`;
  const addable = FH.addable(h).length;
  const unknown = h.problems.some(p => !!p.missing && !p.missing.step);
  return `${frDetailHead()}
    <div class="fr-detail-title">HANDSHAKE</div>
    <div class="fr-hs-who-line">${chip(giver)} gives · ${chip(taker)} takes ${frHandshakeStateHtml(h)}</div>
    ${h.problems.filter(p => p.at === 'start').map(p => `<div class="fr-hs-hang"><span>⚠ ${esc(p.message)}</span>${editable && p.remove
      ? `<button class="btn" data-action="del-cond" data-rows="${p.remove.row}" data-codes="${frAttr(p.remove.flow)}">Remove that row (${p.remove.row})</button>` : ''}</div>`).join('')}
    <ol class="fr-hs-steps">
      ${line('ready', giver, h.giveStep, `Part ready: turns ${name(giver, ready)} ON and waits.`)}
      ${line('take', taker, h.takeStep, `Sees ${name(giver, ready)} ON, goes to take the part.`, h.take)}
      ${line('taken', taker, h.offStep, `Part taken: turns ${name(taker, taken)} ON and waits.`)}
      ${line('give', giver, h.giveStep, `Sees ${name(taker, taken)} ON, leaves the step: ${name(giver, ready)} goes OFF.`, h.give)}
      ${line('off', taker, h.offStep, `Sees ${name(giver, ready)} OFF, goes on: ${name(taker, taken)} goes OFF.`, h.off)}
    </ol>
    ${unknown ? '<div class="fr-muted">The diagram does not show at which step the missing row belongs: draw its action or transition first, or add the row with “+ wait point”.</div>' : ''}
    ${editable ? `<div class="fr-detail-actions">
      ${addable ? `<button class="btn a" data-action="handshake-fix" data-key="${frAttr(h.key)}">Add the missing row${addable > 1 ? 's' : ''}</button>` : ''}
      <button class="btn fr-danger" data-action="handshake-delete" data-key="${frAttr(h.key)}">Delete handshake</button></div>` : ''}
    ${frExcelRowsHtml(FH.rowsOf(h).map(r => r.row))}`;
}

// ---- Actions and form --------------------------------------------------------------------------------------

/** Returns false for an action that is not about handshakes. */
function frOnHandshakeAction(action: string, el: HTMLElement): boolean {
  const state = frState;
  const h = el.dataset.key ? frHandshakes.find(x => x.key === el.dataset.key) : undefined;
  if (action === 'pick-handshake' && state) { state.pick = { kind: 'handshake', key: el.dataset.key || '' }; frRender(); }
  else if (action === 'open-handshake') { if (h) frGo({ selected: h.giver }, { kind: 'handshake', key: h.key }); }
  else if (action === 'add-handshake') frOpenHandshakeForm();
  else if (action === 'handshake-fix') { if (h && state && state.sheets) frEdit(FH.addMissing(state.sheets, h, frNormalCase())); }
  else if (action === 'handshake-delete') {
    if (!h) return true;
    const rows = FH.rowsOf(h).length;
    void confirmDialog('Delete handshake ' + h.giver + ' ⇄ ' + h.taker, `Remove its ${rows} Wait row${rows > 1 ? 's' : ''}? The diagrams keep their actions and transitions. `
      + 'Rows that also apply to other flows keep them. Nothing is written until Save to Excel.', 'Delete', true).then(function(ok) {
      if (!ok || !frState || !frState.sheets) return;
      frState.pick = null;
      frEdit(FH.remove(frState.sheets, h));
    });
  }
  else return false;
  return true;
}

const frStepNumbers = (code: string): number[] => { const info = frStepsOf(code); return info ? info.steps.map(s => s.number) : []; };

function frOpenHandshakeForm(): void {
  const state = frState;
  const model = frModel();
  if (!state || !model || !state.sheets) return;
  const codes = model.flows.map(f => f.code);
  if (codes.length < 2) { notifyError('A handshake needs two flows. Add another flow first.'); return; }
  const giver = state.selected || codes[0];
  const form: FrHandshakeForm = { kind: 'handshake', giver, giveStep: 0, taker: codes[(codes.indexOf(giver) + 1) % codes.length], takeStep: 0, offStep: 0 };
  frPresetSteps(form, true, true);
  state.form = form;
  frRender();
}

/** First steps to offer: the taker takes the part at least one step after it waited for it. */
function frPresetSteps(form: FrHandshakeForm, giver: boolean, taker: boolean): void {
  const give = frStepNumbers(form.giver), take = frStepNumbers(form.taker);
  if (giver) form.giveStep = give[0] || 0;
  if (taker) { form.takeStep = take[0] || 0; form.offStep = take[2] || take[1] || 0; }
}

function frHandshakeFormHtml(model: FrModel | null, form: FrHandshakeForm): { title: string; body: string } {
  const title = 'Handshake: two flows pass a part';
  if (!model) return { title, body: '' };
  const option = (value: string, label: string, selected: boolean) => `<option value="${frAttr(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;
  const flow = (id: string, value: string, not: string, focus: boolean) => `<select id="${id}"${focus ? ' data-focus' : ''}>${model.flows.filter(f => !frSame(f.code, not))
    .map(f => option(f.code, f.code + (f.name ? ' — ' + f.name : ''), frSame(f.code, value))).join('')}</select>`;
  const step = function(id: string, code: string, value: number): string {
    const info = frStepsOf(code);
    return info && info.steps.length
      ? `<select id="${id}">${info.steps.map(s => option(String(s.number), 'S' + s.number + (s.label ? ' — ' + s.label : ''), s.number === value)).join('')}</select>`
      : `<input id="${id}" type="number" min="1" value="${value || ''}" placeholder="step number…" autocomplete="off">`;
  };
  const row = (label: string, control: string) => `<label class="fr-row fr-row-wide"><span>${label}</span>${control}</label>`;
  const signal = (code: string) => { const m = FH.freeMilestone(model, frSteps, code); return m ? `<code>${esc(code)}.${esc(m)}</code>` : `<b>no free M for ${esc(code)}</b>`; };
  return {
    title,
    body: `${row('Gives the part', flow('fr-h-giver', form.giver, '', true))}${row('… and waits at step', step('fr-h-giveStep', form.giver, form.giveStep))}
      ${row('Takes the part', flow('fr-h-taker', form.taker, form.giver, false))}${row('… waits for it at step', step('fr-h-takeStep', form.taker, form.takeStep))}
      ${row('… has taken it at step', step('fr-h-offStep', form.taker, form.offStep))}
      <p class="fr-muted">Signals: ${signal(form.giver)} = part ready, ${signal(form.taker)} = part taken (the first free M of each flow).
      This adds three Wait rows. The diagrams do not change: draw the actions and transitions there, and this view says what is still missing.</p>`
  };
}

function frOnHandshakeFormChange(form: FrHandshakeForm, input: HTMLInputElement): void {
  const model = frModel();
  if (!model || !input.id.startsWith('fr-h-')) return;
  const field = input.id.slice('fr-h-'.length);
  if (field === 'giver') {
    form.giver = input.value;
    const clash = frSame(form.taker, form.giver);
    if (clash) form.taker = (model.flows.find(f => !frSame(f.code, form.giver)) || { code: '' }).code;
    frPresetSteps(form, true, clash);
  } else if (field === 'taker') {
    form.taker = input.value;
    frPresetSteps(form, false, true);
  } else if (field === 'giveStep' || field === 'takeStep' || field === 'offStep') {
    form[field] = Number(input.value) || 0;
    return;                                          // nothing else on the form depends on a step
  }
  frRender();
}

function frSubmitHandshake(state: FrState, sheets: FrSheets, form: FrHandshakeForm): void {
  const model = frModel();
  if (!model) return;
  (['giveStep', 'takeStep', 'offStep'] as const).forEach(field => { form[field] = Number(frField('fr-h-' + field)) || 0; });
  const whole = (n: number) => Number.isInteger(n) && n > 0;
  if (!whole(form.giveStep) || !whole(form.takeStep) || !whole(form.offStep)) { frFormError('Give the three steps (step numbers such as 2).'); return; }
  if (form.takeStep === form.offStep) { frFormError(form.taker + ' cannot wait for the part and have taken it at the same step.'); return; }
  const ready = FH.freeMilestone(model, frSteps, form.giver), taken = FH.freeMilestone(model, frSteps, form.taker);
  if (!ready || !taken) { frFormError('Every M of ' + (ready ? form.taker : form.giver) + ' is in use already.'); return; }
  const next = FH.add(sheets, { giver: form.giver, giveStep: form.giveStep, taker: form.taker, takeStep: form.takeStep, offStep: form.offStep, ready, taken }, frNormalCase());
  state.pick = { kind: 'handshake', key: [form.giver, ready, form.taker].join('|').toLowerCase() };
  frEdit(next, frSame(state.selected, form.taker) ? state.selected : form.giver);
}

// ---- Canvas and Generate Code ------------------------------------------------------------------------------

/**
 * The open diagram against its wait points and handshakes, drawn by its steps and transitions. Runs at each redraw of
 * the canvas, so only the flows this one waits for or that wait for it are read, and a diagram that is not open only
 * when its text changed.
 */
let frCanvasCache: { model: FrModel | null; steps: Record<string, { text: string | null; info: FrFlowSteps | null }> } = { model: null, steps: {} };
function frCanvasChecks(model: FrModel, code: string): Pick<GrafcetStudioFlowRelations.DiagramMarks, 'problems' | 'transitions'> {
  const others = model.relations.filter(r => r.var === 'Wait').reduce<string[]>(function(all, r) {
    const mine = frSame(r.source, code) ? r.targets : r.targets.some(t => frSame(t, code)) ? [r.external ? '' : r.source] : [];
    return all.concat(mine.map(c => (FR.findFlow(model, c) || { code: '' }).code));
  }, []).filter((c, i, all) => c && !frSame(c, code) && all.indexOf(c) === i);
  if (!others.length && !model.relations.some(r => r.var === 'Wait' && r.targets.some(t => frSame(t, code)))) return {};
  if (frCanvasCache.model !== model) frCanvasCache = { model, steps: {} };
  const matched = FR.matchDiagrams(model, (project && project.diagrams) || []);
  const steps = frCollectSteps(model, [code], [code].concat(others));
  others.forEach(function(other) {
    const diagram = matched[other];
    const text = diagram ? GrafcetStudioStorePersistence.readDiagramText(diagram.id) : null;
    const cached = frCanvasCache.steps[other];
    if (!cached || cached.text !== text) frCanvasCache.steps[other] = { text, info: frCollectSteps(model, [other, code])[other] };
    steps[other] = frCanvasCache.steps[other].info;
  });
  const handshakes = FH.find(model, steps, code);
  const waits = GrafcetStudioFlowWaits.api.marks(model, steps, code, row => FH.hasRow(handshakes, row, code));
  const problems = FH.stepMarks(handshakes, code);
  waits.steps.forEach(function(mark) {
    const own = problems.find(p => p.step === mark.step);
    if (own) { own.text += ', ' + mark.text.replace('⚠ ', ''); own.title += '\n' + mark.title; }
    else problems.push(mark);
  });
  return { problems, transitions: waits.transitions };
}

/** One line for the checks of Generate Code when the handshakes of the linked workbook and the diagrams differ. */
function frGenerateNotes(): string[] {
  const link = typeof wbLink === 'function' ? wbLink() : null;
  if (!frCanvas || !link || !GrafcetStudioWorkbookSync.api.samePath(frCanvas.path, link.path)) return [];
  const steps = frCollectSteps(frCanvas.model);
  const handshakes = FH.find(frCanvas.model, steps);
  const text = FH.summary(handshakes, frWaitFindings(frCanvas.model, steps, handshakes));
  return text ? [text] : [];
}
