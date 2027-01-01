// Handshakes between two flows that pass a part (docs/DESIGN_FLOW_RELATIONS_V2.md, section 6). Pure logic, no DOM.
//
// A handshake is three Wait rows of the Relations sheet, nothing more:
//   give:  the giver waits at its step for the taker's milestone ON     (B | M1 | ON  | A | Wait | step 11)
//   take:  the taker waits at its step for the giver's milestone ON     (A | M1 | ON  | B | Wait | step 20)
//   off:   the taker waits at a later step for that milestone OFF       (A | M1 | OFF | B | Wait | step 22)
// Each flow holds its own milestone with a step action (A.M1 at step 11, B.M1 at step 22), which the diagrams draw.
// Nothing here makes code: this finds the handshakes, says where the sheet and the diagrams differ, and edits the rows.
namespace GrafcetStudioFlowHandshake {
  type Model = GrafcetStudioFlowRelations.Model;
  type FlowSteps = GrafcetStudioFlowRelations.FlowSteps;
  type StepInfo = GrafcetStudioFlowRelations.StepInfo;
  type SignalTest = GrafcetStudioFlowRelations.SignalTest;
  type Issue = GrafcetStudioFlowRelations.Issue;
  type Sheets = GrafcetStudioFlowRelations.Sheets;
  type StepsByFlow = Record<string, FlowSteps | null>;
  const FR = GrafcetStudioFlowRelations.api;

  /** One Wait row on a milestone, for one of its targets. */
  export interface WaitRow { row: number; source: string; signal: string; on: boolean; target: string; step: number; }

  /** Where in the sequence a problem sits: ready / taken = a flow turns its milestone ON; give / take / off = a row; start = neither can begin. */
  export type Place = 'ready' | 'take' | 'taken' | 'give' | 'off' | 'start';

  export interface Problem {
    check: 20 | 21 | 22 | 23 | 24;
    at: Place;
    /** Relations row it is reported on. */
    row: number;
    flows: string[];
    message: string;
    /** A few words, for the place in the sequence and for the mark on the canvas. */
    short: string;
    /** Check 20: the row to add; step 0 when the diagram does not say where. */
    missing?: WaitRow;
    /** Checks 21 to 23: the step to change (0 = no step of the diagram does it). */
    diagram?: { flow: string; step: number };
    /** Check 24: the row that makes `flow` wait for the other one before it can start. */
    remove?: { row: number; flow: string };
  }

  export interface Handshake {
    key: string;
    giver: string;
    taker: string;
    /** The giver's milestone: the part is ready. */
    ready: string;
    /** The taker's milestone: the part is taken. */
    taken: string;
    /** Steps, 0 when neither the sheet nor the diagram says. */
    giveStep: number;
    takeStep: number;
    offStep: number;
    give: WaitRow | null;
    take: WaitRow | null;
    off: WaitRow | null;
    problems: Problem[];
  }

  const same = (a: string, b: string): boolean => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

  /** M1…M5 of struct Flow: the flow's own steps turn it ON. */
  export function isMilestone(signal: string): boolean {
    return /^\s*M\d+\s*$/i.test(String(signal || ''));
  }

  // ---- What a diagram says ---------------------------------------------------------------------------------

  /** Turns an address a flow signal is mapped to (MR500) back into its name (A.M1); any other name is returned as it is. */
  export type ResolveName = (name: string) => string;
  const plainName = (name: string): string => String(name || '').replace(/"/g, '').trim();

  /** Names the step's actions keep ON while it is the current step: resets, pulses at the end and assignments do not. */
  export function holdsOf(actions: Array<{ variable: string; qualifier?: string; value?: string | null }> | undefined, resolve: ResolveName = plainName): string[] {
    return (actions || [])
      .filter(a => a && a.variable && a.qualifier !== 'R' && a.qualifier !== 'P0' && String(a.value == null ? '' : a.value).trim() === '')
      .map(a => resolve(plainName(a.variable)));
  }

  /** Every signal a condition reads and the level it asks for; null when the condition cannot be read. */
  export function testsOf(condition: string, resolve: ResolveName = plainName): SignalTest[] | null {
    if (!String(condition || '').trim()) return [];
    const expr = GrafcetStudioFlowStatus.parseCondition(condition);
    if (!expr) return null;
    const result: SignalTest[] = [];
    const walk = function(node: GrafcetStudioFlowStatus.Expr, on: boolean): void {
      if (node.kind === 'not') walk(node.node, !on);
      else if (node.kind === 'tag') result.push({ name: resolve(plainName(node.name)), on });
      // A compare of a signal can ask for either level: it counts as both, so it is never called missing.
      else if (node.kind === 'cmp') [node.a, node.b].forEach(n => result.push({ name: resolve(plainName(n)), on: true }, { name: resolve(plainName(n)), on: false }));
      else node.nodes.forEach(n => walk(n, on));
    };
    walk(expr, true);
    return result;
  }

  function stepsOf(steps: StepsByFlow, code: string): FlowSteps | null {
    const key = Object.keys(steps || {}).find(k => same(k, code));
    return key === undefined ? null : steps[key];
  }

  function stepAt(steps: StepsByFlow, code: string, n: number): StepInfo | null {
    const info = stepsOf(steps, code);
    return (info && info.steps.find(s => s.number === n)) || null;
  }

  const holds = (step: StepInfo | null, name: string): boolean => !!step && !!step.holds && step.holds.some(h => same(h, name));

  /** First step whose actions hold the signal; 0 when none does or the diagram is unknown. */
  function holdingStep(steps: StepsByFlow, code: string, signal: string): number {
    const info = stepsOf(steps, code);
    const step = info ? info.steps.find(s => holds(s, code + '.' + signal)) : undefined;
    return step ? step.number : 0;
  }

  const asks = (way: SignalTest[] | null, name: string, on: boolean): boolean => !!way && way.some(t => t.on === on && same(t.name, name));

  /** First step that is left on `name` being ON / OFF; 0 when none is. */
  function testingStep(steps: StepsByFlow, code: string, name: string, on: boolean): number {
    const info = stepsOf(steps, code);
    const step = info ? info.steps.find(s => (s.ways || []).some(way => asks(way, name, on))) : undefined;
    return step ? step.number : 0;
  }

  // ---- Finding them ----------------------------------------------------------------------------------------

  /** Every Wait row on a milestone of another flow, one entry per target, with the codes as the Flows sheet writes them. */
  export function waitRows(model: Model): WaitRow[] {
    const result: WaitRow[] = [];
    model.relations.filter(r => r.var === 'Wait' && !r.external && isMilestone(r.signal)).forEach(function(r) {
      const source = FR.findFlow(model, r.source);
      if (!source) return;
      r.targets.forEach(function(t) {
        const target = FR.findFlow(model, t);
        if (target && target.code !== source.code) {
          result.push({ row: r.row, source: source.code, signal: r.signal.trim().toUpperCase(), on: r.on, target: target.code, step: Number(r.step) || 0 });
        }
      });
    });
    return result;
  }

  const rowKey = (r: WaitRow): string => r.row + '>' + r.target.toLowerCase();
  const rowsOf = (h: { give: WaitRow | null; take: WaitRow | null; off: WaitRow | null }): WaitRow[] =>
    [h.give, h.take, h.off].filter((r): r is WaitRow => !!r);

  interface Candidate { giver: string; taker: string; ready: string; taken: string; give: WaitRow | null; take: WaitRow | null; off: WaitRow | null; score: number; spread: number; }

  /**
   * A row can belong to several possible handshakes (two flows that both wait for a milestone of each other look the
   * same from both sides). The best candidate wins: all three rows, then what the diagrams hold at those steps, then
   * the signal nobody waits to see OFF (only "part ready" is waited for OFF), then the rows closest together.
   */
  function candidates(rows: WaitRow[], steps: StepsByFlow): Candidate[] {
    const result: Candidate[] = [];
    const orNone = (list: WaitRow[]): Array<WaitRow | null> => list.length ? list : [null];
    rows.filter(r => r.on).forEach(function(give) {
      const giver = give.target, taker = give.source;
      const back = rows.filter(r => r.source === giver && r.target === taker);
      back.map(r => r.signal).filter((s, i, all) => all.indexOf(s) === i).forEach(function(ready) {
        const own = back.filter(r => r.signal === ready);
        orNone(own.filter(r => r.on)).forEach(take => orNone(own.filter(r => !r.on)).forEach(function(off) {
          const numbers = rowsOf({ give, take, off }).map(r => r.row);
          result.push({
            giver, taker, ready, taken: give.signal, give, take, off,
            score: (take && off ? 8 : 0)
              + (holds(stepAt(steps, giver, give.step), giver + '.' + ready) ? 4 : 0)
              + (off && holds(stepAt(steps, taker, off.step), taker + '.' + give.signal) ? 2 : 0)
              + (rows.some(r => !r.on && r.source === taker && r.target === giver && r.signal === give.signal) ? 0 : 1),
            spread: Math.max(...numbers) - Math.min(...numbers)
          });
        }));
      });
    });
    return result.sort((a, b) => b.score - a.score || a.spread - b.spread);
  }

  /**
   * The taker waits for the giver's milestone ON and then OFF, but the giver waits for nothing: a handshake without its
   * "give" row when the diagrams show both flows holding a milestone and no other flow waits for the taker's.
   */
  function withoutGive(rows: WaitRow[], free: WaitRow[], steps: StepsByFlow): Candidate[] {
    const result: Candidate[] = [];
    free.filter(r => !r.on).forEach(function(off) {
      const take = free.find(r => r.on && r.source === off.source && r.signal === off.signal && r.target === off.target);
      const step = stepAt(steps, off.target, off.step);
      const taken = ((step && step.holds) || []).map(h => h.split('.')).find(p => p.length === 2 && same(p[0], off.target) && isMilestone(p[1]));
      if (!take || !taken || !holdingStep(steps, off.source, off.signal)) return;
      const signal = taken[1].trim().toUpperCase();
      if (rows.some(r => r.source === off.target && r.signal === signal)) return;
      result.push({ giver: off.source, taker: off.target, ready: off.signal, taken: signal, give: null, take, off, score: 0, spread: 0 });
    });
    return result;
  }

  /**
   * The handshakes of the Relations sheet, with what is wrong in each. steps: by flow code, null without a diagram.
   * only: just those of this flow. A row names both its flows, so the rows of other pairs cannot change the answer.
   */
  export function find(model: Model, steps: StepsByFlow, only?: string): Handshake[] {
    const all = waitRows(model);
    const rows = only === undefined ? all : all.filter(r => same(r.source, only) || same(r.target, only));
    const used = new Set<string>();
    const result: Handshake[] = [];
    const take = function(c: Candidate): void {
      const own = rowsOf(c);
      if (own.some(r => used.has(rowKey(r)))) return;
      own.forEach(r => used.add(rowKey(r)));
      const h: Handshake = {
        key: [c.giver, c.ready, c.taker].join('|').toLowerCase(), giver: c.giver, taker: c.taker, ready: c.ready, taken: c.taken,
        give: c.give, take: c.take, off: c.off,
        giveStep: c.give ? c.give.step : holdingStep(steps, c.giver, c.ready),
        takeStep: c.take ? c.take.step : testingStep(steps, c.taker, c.giver + '.' + c.ready, true),
        offStep: c.off ? c.off.step : holdingStep(steps, c.taker, c.taken) || testingStep(steps, c.taker, c.giver + '.' + c.ready, false),
        problems: []
      };
      h.problems = problemsOf(model, steps, h);
      result.push(h);
    };
    candidates(rows, steps).forEach(take);
    withoutGive(all, rows.filter(r => !used.has(rowKey(r))), steps).forEach(take);
    const order = (h: Handshake) => Math.min(...rowsOf(h).map(r => r.row));
    return result.sort((a, b) => order(a) - order(b));
  }

  export const ofFlow = (list: Handshake[], code: string): Handshake[] => list.filter(h => same(h.giver, code) || same(h.taker, code));

  /** Is this row of this target part of one of the handshakes? */
  export function hasRow(list: Handshake[], row: number, target: string): boolean {
    return list.some(h => rowsOf(h).some(r => r.row === row && same(r.target, target)));
  }

  // ---- What is wrong ---------------------------------------------------------------------------------------

  const level = (on: boolean): string => on ? 'ON' : 'OFF';
  const testText = (r: WaitRow): string => (r.on ? '' : '!') + r.source + '.' + r.signal;

  function problemsOf(model: Model, steps: StepsByFlow, h: Handshake): Problem[] {
    const result: Problem[] = [];
    const { giver, taker, ready, taken } = h;
    const first = rowsOf(h)[0].row;

    // 20: one of the three rows is not in the sheet.
    const missing = function(at: 'give' | 'take' | 'off', source: string, signal: string, on: boolean, target: string, step: number, why: string): void {
      if (h[at]) return;
      result.push({
        check: 20, at, row: first, flows: [giver, taker], short: 'Row missing in Excel', missing: { row: 0, source, signal, on, target, step },
        message: `Handshake ${giver} ⇄ ${taker} has no row where ${target} waits for ${source}.${signal} ${level(on)}: ${why}.`
      });
    };
    missing('give', taker, taken, true, giver, h.giveStep, `${giver} may leave before ${taker} has taken the part`);
    missing('take', giver, ready, true, taker, h.takeStep, `${taker} may go for the part before it is there`);
    missing('off', giver, ready, false, taker, h.offStep, `${taker} may go on before ${giver} has seen ${taker}.${taken}`);

    // 21: the step that waits must hold the flow's own milestone, or the other flow never sees it.
    const turnsOn = function(at: 'ready' | 'taken', code: string, other: string, signal: string, n: number, row: number): void {
      const info = stepsOf(steps, code);
      if (!info || !info.steps.every(s => !!s.holds)) return;
      const step = n ? stepAt(steps, code, n) : null;
      if (n && !step) return;                        // check 17 says the step is not in the diagram
      const name = code + '.' + signal;
      if (holds(step, name)) return;
      const elsewhere = holdingStep(steps, code, signal);
      result.push({
        check: 21, at, row, flows: [code], diagram: { flow: code, step: n }, short: `No action ${name}`,
        message: n
          ? `Diagram ${info.diagram}: step ${n} has no action ${name}` + (elsewhere
            ? `, only step ${elsewhere} has: ${name} is OFF while ${code} waits at step ${n}.`
            : `, so ${other} would wait for it forever.`)
          : `Diagram ${info.diagram}: no step has an action ${name}, so ${other} would wait for it forever.`
      });
    };
    turnsOn('ready', giver, taker, ready, h.giveStep, (h.give || h.take || h.off as WaitRow).row);
    turnsOn('taken', taker, giver, taken, h.offStep, (h.off || h.take || h.give as WaitRow).row);

    // 22: a row says the step waits for the signal, but no way out of the step tests it.
    (['give', 'take', 'off'] as const).forEach(function(at) {
      const r = h[at];
      const step = r ? stepAt(steps, r.target, r.step) : null;
      const ways = step ? step.ways : undefined;
      if (!r || !ways || ways.some(w => w === null) || ways.some(w => asks(w, r.source + '.' + r.signal, r.on))) return;
      result.push({
        check: 22, at, row: r.row, flows: [r.target], diagram: { flow: r.target, step: r.step }, short: `${testText(r)} not in the transition`,
        message: `Diagram ${(stepsOf(steps, r.target) as FlowSteps).diagram}: the transition after step ${r.step} does not test ${testText(r)}, which this row asks for.`
      });
    });

    // 23: waiting for the next Start while still holding the milestone tells the other flow something that is over.
    ([[giver, ready, h.giveStep, 'give', h.give || h.take], [taker, taken, h.offStep, 'off', h.off || h.take]] as Array<[string, string, number, Place, WaitRow | null]>).forEach(function([code, signal, n, at, r]) {
      const step = stepAt(steps, code, n);
      if (!step || !holds(step, code + '.' + signal) || !(step.ways || []).some(w => asks(w, code + '.Start', true))) return;
      result.push({
        check: 23, at, row: r ? r.row : first, flows: [code], diagram: { flow: code, step: n }, short: `Also waits for ${code}.Start here`,
        message: `Diagram ${(stepsOf(steps, code) as FlowSteps).diagram}: step ${n} holds ${code}.${signal} while it waits for ${code}.Start. Wait for Start at the first step instead.`
      });
    });

    // 24: one of the two can only start once the other is done, and the other waits for it half way.
    const stuck = function(late: string, other: string, at: number): void {
      const view = FR.flowView(model, late);
      if (!view) return;
      type Condition = GrafcetStudioFlowRelations.Condition;
      const isOther = (c: Condition) => !c.external && same(c.source, other);
      const done = (c: Condition) => isOther(c) && c.on && same(c.signal, 'Done');
      const idle = (c: Condition) => isOther(c) && !c.on && same(c.signal, 'Busy');
      // Every row of an OR group must be such a row; one that can hold by itself is a way out.
      const blockedBy = (sets: GrafcetStudioFlowRelations.OrSet[], test: (c: Condition) => boolean): Condition | null => {
        const set = sets.find(s => s.conditions.length > 0 && s.conditions.every(test));
        return set ? set.conditions[0] : null;
      };
      const starts = view.start.map(g => blockedBy(g.sets, done));
      const start = starts.length && starts.every(c => !!c) ? starts[0] : null;
      const interlock = blockedBy(view.interlock, c => done(c) || idle(c));
      const hit = start || interlock;
      if (!hit) return;
      const rule = start ? `starts only after ${other}.Done` : hit.on ? `may run only once ${other} is done` : `may run only while ${other} is not running`;
      result.push({
        check: 24, at: 'start', row: hit.row, flows: [late, other], remove: { row: hit.row, flow: late }, short: `${late} ${rule}`,
        message: `${late} ${rule}, but ${other} waits for ${late}${at ? ' at step ' + at : ''}: neither can go on.`
      });
    };
    stuck(taker, giver, h.giveStep);
    stuck(giver, taker, h.takeStep);
    return result;
  }

  /** Checks 20 to 24 as findings of the Flow Relations view. */
  export function findings(list: Handshake[]): Issue[] {
    return list.reduce<Issue[]>((all, h) => all.concat(h.problems.map(p => FR.issue('Relations', p.row, 'warning', p.check, p.message, p.flows))), []);
  }

  /**
   * What the steps of this flow's diagram still lack, one mark per step for the canvas. Check 22 is about a transition
   * and is marked there (flow-waits.ts).
   */
  export function stepMarks(list: Handshake[], code: string): GrafcetStudioFlowRelations.StepMark[] {
    const marks: GrafcetStudioFlowRelations.StepMark[] = [];
    list.forEach(h => h.problems.forEach(function(p) {
      if (p.check === 22 || !p.diagram || !p.diagram.step || !same(p.diagram.flow, code)) return;
      const step = p.diagram.step;
      const mark = marks.find(m => m.step === step);
      if (mark) { mark.text += ', ' + p.short.replace(/^(No|Also) /, word => word.toLowerCase()); mark.title += '\n' + p.message; }
      else marks.push({ step, text: '⚠ ' + p.short, title: p.message });
    }));
    return marks;
  }

  /**
   * One line for Generate Code, '' when the sheet and the diagrams agree. Code is made from the diagrams either way.
   * waits: the findings of the wait points outside the handshakes (flow-waits.ts).
   */
  export function summary(list: Handshake[], waits: Issue[] = []): string {
    const problems = list.reduce<Array<{ flows: string[] }>>((all, h) => all.concat(h.problems), []).concat(waits);
    if (!problems.length) return '';
    const flows = problems.reduce<string[]>((all, p) => all.concat(p.flows.filter(f => all.indexOf(f) < 0)), []);
    return `Flow Relations: ${problems.length} thing${problems.length > 1 ? 's' : ''} to fix in the ${waits.length ? 'wait points' : 'handshakes'} of ${flows.join(', ')}. Open Tools › Flow Relations to see ${problems.length > 1 ? 'them' : 'it'}.`;
  }

  // ---- Editing the sheet -----------------------------------------------------------------------------------

  export interface NewHandshake { giver: string; giveStep: number; taker: string; takeStep: number; offStep: number; ready: string; taken: string; }

  /** First milestone of the flow that no row uses and no step holds; '' when all are in use. */
  export function freeMilestone(model: Model, steps: StepsByFlow, code: string): string {
    const known = model.flowSignals.map(s => s.name).filter(isMilestone);
    const held = (stepsOf(steps, code) || { steps: [] as StepInfo[] }).steps.reduce<string[]>((all, s) => all.concat(s.holds || []), []);
    return (known.length ? known : ['M1', 'M2', 'M3', 'M4', 'M5']).find(m =>
      !model.relations.some(r => !r.external && same(r.source, code) && same(r.signal, m)) && !held.some(h => same(h, code + '.' + m))) || '';
  }

  const COMMENTS = {
    give: (giver: string, taker: string) => `${giver} waits until ${taker} has taken the part`,
    take: (giver: string, taker: string) => `${taker} waits until ${giver} has a part`,
    off: (giver: string, taker: string) => `${taker} holds its signal until ${giver} has left`
  };

  function addRow(sheets: Sheets, r: WaitRow, comment: string, normalCase: string): Sheets {
    return FR.addRelation(sheets, { case: '', source: r.source, signal: r.signal, on: r.on, targets: [r.target], var: 'Wait', comment, step: r.step }, normalCase);
  }

  export function add(sheets: Sheets, n: NewHandshake, normalCase: string): Sheets {
    let next = addRow(sheets, { row: 0, source: n.taker, signal: n.taken, on: true, target: n.giver, step: n.giveStep }, COMMENTS.give(n.giver, n.taker), normalCase);
    next = addRow(next, { row: 0, source: n.giver, signal: n.ready, on: true, target: n.taker, step: n.takeStep }, COMMENTS.take(n.giver, n.taker), normalCase);
    return addRow(next, { row: 0, source: n.giver, signal: n.ready, on: false, target: n.taker, step: n.offStep }, COMMENTS.off(n.giver, n.taker), normalCase);
  }

  /** The missing rows that can be written: those whose step is known. */
  export const addable = (h: Handshake): Problem[] => h.problems.filter(p => !!p.missing && p.missing.step > 0);

  export function addMissing(sheets: Sheets, h: Handshake, normalCase: string): Sheets {
    return addable(h).reduce((next, p) => addRow(next, p.missing as WaitRow, COMMENTS[p.at as 'give' | 'take' | 'off'](h.giver, h.taker), normalCase), sheets);
  }

  /** Takes the handshake's rows away; a row that also applies to other flows keeps them. */
  export function remove(sheets: Sheets, h: Handshake): Sheets {
    return rowsOf(h).reduce((next, r) => FR.removeTargets(next, [r.row], [r.target]), sheets);
  }

  export const api = { isMilestone, holdsOf, testsOf, waitRows, find, ofFlow, hasRow, rowsOf, findings, stepMarks, summary, freeMilestone, add, addable, addMissing, remove };
}
