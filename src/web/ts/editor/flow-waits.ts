// Wait points of the Relations sheet against the transitions that carry them out (docs/DESIGN_FLOW_RELATIONS_V2.md,
// section 5). The sheet says "at step 2 B waits for A.M1"; only the transition after step 2 makes the flow wait. This
// says, for each way out of the step, whether they agree. Pure logic, no DOM; the diagram never changes.
namespace GrafcetStudioFlowWaits {
  type Model = GrafcetStudioFlowRelations.Model;
  type FlowSteps = GrafcetStudioFlowRelations.FlowSteps;
  type Condition = GrafcetStudioFlowRelations.Condition;
  type OrSet = GrafcetStudioFlowRelations.OrSet;
  type SignalTest = GrafcetStudioFlowRelations.SignalTest;
  type StepMark = GrafcetStudioFlowRelations.StepMark;
  type Issue = GrafcetStudioFlowRelations.Issue;
  type StepsByFlow = Record<string, FlowSteps | null>;
  const FR = GrafcetStudioFlowRelations.api;

  /**
   * ok: the transition tests it. other: this way out does not, another one of the same step does (a way out on a
   * timeout). missing: no way out does. unread: a condition or an address that cannot be read, so nobody can say.
   */
  export type State = 'ok' | 'other' | 'missing' | 'unread';

  /** What the canvas writes after the condition of one transition. '' = nothing of that kind. */
  export interface TransitionMark {
    id: string;
    /** '⇄' when every wait it tests belongs to a handshake, '←' otherwise. */
    sign: string;
    /** Violet: "no wait A.M1" (other) or "wait A.M1" (unread). */
    note: string;
    /** Amber: "⚠ Excel: wait A.M1". */
    missing: string;
    title: string;
  }

  const same = (a: string, b: string): boolean => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

  function stepsOf(steps: StepsByFlow, code: string): FlowSteps | null {
    const key = Object.keys(steps || {}).find(k => same(k, code));
    return key === undefined ? null : steps[key];
  }

  /** Every name a condition may use for this signal; null when it is not known (no diagram to read the step from). */
  function namesOf(model: Model, steps: StepsByFlow, c: Condition): string[] | null {
    if (c.external) {
      const info = model.externalSignals.find(s => same(s.name, c.signal));
      return [c.signal, (info && info.address) || ''].filter(Boolean);
    }
    const n = FR.stepOfSignal(c.signal);
    if (!n) return [c.source + '.' + c.signal];
    const info = stepsOf(steps, c.source);
    const step = info && info.steps.find(s => s.number === n);
    if (!info || !step) return null;
    const names = String(info.mode).toLowerCase() === 'numeric' ? [info.register]
      : [step.done, String(info.mode).toLowerCase() === 'word' ? c.source + '.CompleteWord.' + (n - 1) : ''];
    return names.some(Boolean) ? names.filter(Boolean) : null;
  }

  /** The signal with the sign a condition of a diagram has: !A.M1. A finished step keeps the name of the sheet: A.S3.Done. */
  const written = (c: Condition): string => (c.on ? '' : '!') + (c.external ? c.signal : c.source + '.' + c.signal);

  /** What to type in the transition: as `written`, with the address of a finished step (A.CompleteWord.2). */
  function typed(steps: StepsByFlow, c: Condition): string {
    const n = c.external ? 0 : FR.stepOfSignal(c.signal);
    const address = n ? FR.stepDoneAddress(stepsOf(steps, c.source), n) : '';
    const compare = / > /.test(address) ? 'CMP(' + address.replace(' > ', ', ') + ', >)' : address;
    return compare ? (c.on ? '' : '!') + compare : written(c);
  }

  function writtenSets(sets: OrSet[], write: (c: Condition) => string = written): string {
    return sets.map(s => {
      const text = s.conditions.map(write).join(' | ');
      return sets.length > 1 && s.conditions.length > 1 ? '(' + text + ')' : text;
    }).join(' & ');
  }

  interface Checked {
    step: number;
    sets: OrSet[];
    ids: string[];
    /** Per way out, per set. */
    states: State[][];
    /** Conditions no way out tests, when every way out can be read. */
    missing: Condition[];
  }

  function check(model: Model, steps: StepsByFlow, code: string): Checked[] {
    const view = FR.flowView(model, code);
    const info = view ? stepsOf(steps, code) : null;
    if (!view || !info) return [];
    return view.waits.reduce<Checked[]>(function(all, wait) {
      const step = info.steps.find(s => s.number === wait.step);
      const ways = step && step.ways;
      if (!ways) return all;
      const names = new Map<Condition, string[] | null>();
      wait.sets.forEach(s => s.conditions.forEach(c => names.set(c, namesOf(model, steps, c))));
      const asks = (way: SignalTest[] | null, c: Condition): boolean =>
        !!way && way.some(t => t.on === c.on && (names.get(c) || []).some(n => same(n, t.name)));
      const unread = ways.some(w => w === null);
      const nowhere = (c: Condition): boolean => !ways.some(w => asks(w, c));
      const stateOf = function(way: SignalTest[] | null, set: OrSet): State {
        if (way === null || set.conditions.some(c => names.get(c) === null)) return 'unread';
        if (set.conditions.some(nowhere)) return unread ? 'unread' : 'missing';
        return set.conditions.some(c => asks(way, c)) ? 'ok' : 'other';
      };
      all.push({
        step: wait.step, sets: wait.sets, ids: (step && step.wayIds) || [],
        states: ways.map(way => wait.sets.map(set => stateOf(way, set))),
        missing: unread ? [] : wait.sets.reduce<Condition[]>((list, s) => list.concat(s.conditions.filter(c => names.get(c) !== null && nowhere(c))), [])
      });
      return all;
    }, []);
  }

  /**
   * Marks for the diagram of one flow: on each transition after a wait point, and on the step itself when it has no
   * transition yet. inHandshake: is this row of this flow part of a handshake?
   */
  export function marks(model: Model, steps: StepsByFlow, code: string, inHandshake: (row: number) => boolean): { transitions: TransitionMark[]; steps: StepMark[] } {
    const transitions: TransitionMark[] = [];
    const onSteps: StepMark[] = [];
    const titles = new Map(FR.diagramMarks(model, code).waits.map(w => [w.step, w.title] as [number, string]));
    const join = (a: string, b: string, by: string): string => a && b ? a + by + b : a || b;
    check(model, steps, code).forEach(function(w) {
      const title = titles.get(w.step) || '';
      if (!w.states.length) {
        onSteps.push({ step: w.step, text: '⚠ Excel: wait ' + writtenSets(w.sets), title: title + '\nStep ' + w.step + ' has no transition after it.' });
        return;
      }
      w.states.forEach(function(states, i) {
        const of = (state: State): OrSet[] => w.sets.filter((_, s) => states[s] === state);
        const ok = of('ok'), other = of('other'), missing = of('missing'), unread = of('unread');
        const sign = !ok.length ? '' : ok.every(s => s.conditions.every(c => inHandshake(c.row))) ? '⇄' : '←';
        const says = [
          ok.length ? 'This transition tests ' + writtenSets(ok) + '.' : '',
          other.length ? 'This way out does not test ' + writtenSets(other) + '; another one after the same step does.' : '',
          missing.length ? 'Write it in the transition: ' + writtenSets(missing, c => typed(steps, c)) + '. Without it the flow does not wait.' : '',
          unread.length ? 'The app cannot tell whether the transition tests ' + writtenSets(unread) + '.' : ''
        ].filter(Boolean).join('\n');
        const note = join(other.length ? 'no wait ' + writtenSets(other) : '', unread.length ? 'wait ' + writtenSets(unread) : '', ', ');
        const mark: TransitionMark = { id: w.ids[i] || '', sign, note, missing: missing.length ? '⚠ Excel: wait ' + writtenSets(missing) : '', title: title + '\n' + says };
        // After an AND-join one transition ends several steps, each with its own wait point.
        const before = transitions.find(t => t.id === mark.id);
        if (!before) { transitions.push(mark); return; }
        before.sign = !before.sign || !mark.sign || before.sign === mark.sign ? before.sign || mark.sign : '←';
        before.note = join(before.note, mark.note, ', ');
        before.missing = before.missing && mark.missing ? before.missing + ' & ' + mark.missing.replace('⚠ Excel: wait ', '') : before.missing || mark.missing;
        before.title += '\n' + mark.title;
      });
    });
    return { transitions, steps: onSteps };
  }

  /** Check 22 for the rows that are not part of a handshake (flow-handshake.ts says it for those that are). */
  export function findings(model: Model, steps: StepsByFlow, inHandshake: (row: number, flow: string) => boolean): Issue[] {
    return model.flows.reduce<Issue[]>(function(all, flow) {
      const info = stepsOf(steps, flow.code);
      return check(model, steps, flow.code).reduce((list, w) => list.concat(w.missing.filter(c => !inHandshake(c.row, flow.code)).map(c =>
        FR.issue('Relations', c.row, 'warning', 22,
          `Diagram ${(info as FlowSteps).diagram}: the transition after step ${w.step} does not test ${written(c)}, which this row asks for.`, [flow.code]))), all);
    }, []);
  }

  export const api = { marks, findings };
}
