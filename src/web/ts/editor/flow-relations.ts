// Flow relations (docs/DESIGN_FLOW_RELATIONS.md): design aid only. The C# host reads the Flows / Relations /
// Cases sheets straight from the workbook and runs the design checks; this turns one flow's relations into
// what the view draws (who it waits for, who waits for it), plain sentences and a logic line.
// Pure logic, no DOM; nothing is stored in the project and nothing here feeds code generation.
namespace GrafcetStudioFlowRelations {

  // ---- Model sent by the host (C# FlowRelations, camelCase) ----------------------------------------

  /** group: area of the machine (Flows column F), '' for none; only splits the view, checks cover the whole machine. */
  export interface FlowDefinition { code: string; name: string; task: string; diagram: string; comment: string; row: number; group?: string; }
  /**
   * orGroup (docs/DESIGN_FLOW_RELATIONS_V2.md): rows with the same target, var, case and orGroup OR together, and the
   * groups AND together; '' = the row stands alone. Compared ignoring case and surrounding spaces.
   */
  export interface FlowRelation {
    case: string; source: string; external: boolean; signal: string; on: boolean;
    targets: string[]; var: string; comment: string; row: number; orGroup: string;
    /** Var Wait: the step of each target that waits there (v2 doc, section 5); 0 on other rows. */
    step?: number;
  }
  export interface FlowCase { name: string; when: string; required: string; row: number; }
  export interface FlowSignalInfo { name: string; varType: string; comment: string; }
  export interface ExternalSignalInfo { name: string; dataType: string; address: string; comment: string; declared: boolean; }
  export interface Model {
    flows: FlowDefinition[];
    relations: FlowRelation[];
    cases: FlowCase[];
    normalCase: string;
    flowSignals: FlowSignalInfo[];
    externalSignals: ExternalSignalInfo[];
  }
  export type Severity = 'error' | 'warning' | 'note';
  export interface Issue {
    sheet: string; row: number; severity: Severity; check: number; message: string;
    flows: string[]; blocking: boolean; text: string;
  }
  /** One sheet row as text, in the column order of the sheet; orig is the row it was read from (0 = added here). */
  export interface SheetRow { row: number; orig: number; cells: string[]; }
  export interface Sheets { flows: SheetRow[]; relations: SheetRow[]; cases: SheetRow[]; }
  export interface SignalChoice { name: string; comment: string; }
  export interface Message {
    requestId: string; path: string; ok: boolean; cancelled: boolean;
    hasSheets: boolean; variablesRead: boolean; model: Model | null; issues: Issue[];
    /** "read", "check" (edits checked, nothing written) or "save" (edits written and read back). */
    mode?: 'read' | 'check' | 'save';
    /** Why a save was refused; the edits are kept. */
    error?: string;
    backupPath?: string;
    hash?: string;
    /** The rows as written (null when the sheets cannot be read, so nothing can be edited). */
    sheets?: Sheets | null;
    signals?: SignalChoice[];
  }

  // ---- View of one flow ------------------------------------------------------------------------------

  export type Var = 'Start' | 'Interlock' | 'Wait';
  export const VARS: Var[] = ['Start', 'Interlock', 'Wait'];

  /** Step n of "S<n>.Done" (the source flow has finished step n of its diagram); 0 for any other signal. */
  export function stepOfSignal(signal: string): number {
    const match = /^\s*S(\d{1,4})\.Done\s*$/i.exec(String(signal || ''));
    return match ? Number(match[1]) : 0;
  }

  export function stepDoneSignal(step: number): string {
    return 'S' + step + '.Done';
  }

  /** One condition on the flow, from one Relations row. */
  export interface Condition {
    source: string;
    external: boolean;
    signal: string;
    on: boolean;
    case: string;
    row: number;
    comment: string;
    /** OrGroup as written on the row ('' when it stands alone). */
    orGroup: string;
    /** Var Wait: the step of the flow that waits there; 0 otherwise. */
    step: number;
    /** "VC is done", "Auto_LanDau is ON"... */
    phrase: string;
    /** What the signal means: struct Flow signal comment or the external variable's comment. */
    signalComment: string;
  }

  /** Conditions that OR together (one OrGroup); group '' = a row standing alone, so a set of one. */
  export interface OrSet { group: string; conditions: Condition[]; }

  /** Conditions of one case: its sets AND together; the cases of the same Var OR together. */
  export interface CaseGroup { case: string; normal: boolean; sets: OrSet[]; }

  /** A wait point: the flow stops at this step of its diagram until every set holds (Case is ignored). */
  export interface WaitPoint { step: number; sets: OrSet[]; }

  /** A flow that waits on this one, with the signals of this flow it uses. */
  export interface Follower {
    code: string;
    name: string;
    /** step: the follower's wait point when var is Wait (0 otherwise). */
    links: Array<{ signal: string; on: boolean; var: Var; case: string; normal: boolean; row: number; phrase: string; step: number }>;
  }

  export interface FlowView {
    flow: FlowDefinition;
    start: CaseGroup[];
    /** The sets AND together, whatever case the rows name. */
    interlock: OrSet[];
    /** Wait points by step number. */
    waits: WaitPoint[];
    followers: Follower[];
    /** Signals of this flow other flows use, in struct Flow order (drawn as output pins). */
    outputs: string[];
  }

  const same = (a: string, b: string): boolean => String(a || '').toLowerCase() === String(b || '').toLowerCase();

  export function findFlow(model: Model, code: string): FlowDefinition | null {
    return model.flows.find(f => same(f.code, code)) || null;
  }

  function flowLabel(model: Model, code: string): string {
    const flow = findFlow(model, code);
    return flow && flow.name ? code + ' (' + flow.name + ')' : code;
  }

  /**
   * What is said about the flow(s) or the external signal: "is done", "is not running", "has reached M1";
   * for several flows at once "are all done", "none is running", "have all reached M1".
   */
  export function predicate(external: boolean, signal: string, on: boolean, count: number): string {
    if (external) return 'is ' + (on ? 'ON' : 'OFF');
    const many = count > 1;
    const step = stepOfSignal(signal);
    if (step) return many ? (on ? 'have all finished step ' : 'none has finished step ') + step : (on ? 'has finished step ' : 'has not finished step ') + step;
    if (same(signal, 'Done')) return many ? (on ? 'are all done' : 'none is done') : (on ? 'is done' : 'is not done');
    if (same(signal, 'Busy')) return many ? (on ? 'are all running' : 'none is running') : (on ? 'is running' : 'is not running');
    return many ? (on ? 'have all reached ' : 'none has reached ') + signal : (on ? 'has reached ' : 'has not reached ') + signal;
  }

  /** Plain words for "source.signal is ON/OFF", e.g. "VC is done", "VC is not running", "T2 has reached M1". */
  export function phrase(model: Model, source: string, external: boolean, signal: string, on: boolean, withNames?: boolean): string {
    if (external) return signal + ' ' + predicate(true, signal, on, 1);
    return (withNames ? flowLabel(model, source) : source) + ' ' + predicate(false, signal, on, 1);
  }

  /** Conditions of one group that differ only by their source flow, drawn and said once: "T1, T2 and T3 are all done". */
  export interface MergedCondition {
    sources: string[];
    external: boolean;
    signal: string;
    on: boolean;
    rows: number[];
    comments: string[];
    signalComment: string;
    /** See predicate(): the words after the flow codes (or after the external signal). */
    predicate: string;
  }

  export function mergeConditions(conditions: Condition[]): MergedCondition[] {
    const result: MergedCondition[] = [];
    conditions.forEach(function(c) {
      let merged = result.find(m => m.external === c.external && m.on === c.on && same(m.signal, c.signal));
      if (!merged) {
        merged = { sources: [], external: c.external, signal: c.signal, on: c.on, rows: [], comments: [], signalComment: c.signalComment, predicate: '' };
        result.push(merged);
      }
      if (!merged.sources.some(s => same(s, c.source))) merged.sources.push(c.source);
      merged.rows.push(c.row);
      if (c.comment && merged.comments.indexOf(c.comment) < 0) merged.comments.push(c.comment);
    });
    result.forEach(m => { m.predicate = predicate(m.external, m.signal, m.on, m.external ? 1 : m.sources.length); });
    return result;
  }

  /** What one box of the flow page shows: an OR set, or several lone conditions that ask the same of different flows. */
  export interface SetBox { /** '' for a box that shows one set. */ key: string; sets: OrSet[]; }

  /**
   * "T1.Done", "T2.Done" and "T3.Done", each standing alone (so they AND together), as one box in the place of the first
   * one. OR sets, rows that name an OrGroup and external signals keep a box of their own.
   */
  export function boxSets(sets: OrSet[]): SetBox[] {
    const result: SetBox[] = [];
    sets.forEach(function(set) {
      const c = set.conditions[0];
      const key = set.conditions.length === 1 && !c.external && !set.group ? (c.signal + '|' + (c.on ? 'on' : 'off')).toLowerCase() : '';
      const box = key ? result.find(b => b.key === key) : undefined;
      if (box) box.sets.push(set);
      else result.push({ key, sets: [set] });
    });
    result.forEach(b => { if (b.sets.length < 2) b.key = ''; });
    return result;
  }

  const plain = (text: string): string => String(text || '').toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '').replace(/đ/g, 'd');

  /** Flows whose code, name or group holds the text; letter case and accents do not count ("kep" finds "Kẹp phôi"). */
  export function filterFlows(model: Model, text: string): FlowDefinition[] {
    const wanted = plain(text).trim();
    return model.flows.filter(f => [f.code, f.name, f.group || ''].some(t => plain(t).indexOf(wanted) >= 0));
  }

  function joinOr(parts: string[]): string {
    if (parts.length <= 1) return parts.join('');
    return parts.slice(0, -1).join(', ') + ' or ' + parts[parts.length - 1];
  }

  /** A merged condition as a clause: "VC (Transfer) is done", "T1, T2 and T3 are all done", "none of T1 or T2 is running". */
  export function clause(model: Model, m: MergedCondition): string {
    if (m.external) return m.signal + ' ' + m.predicate;
    if (m.sources.length === 1) return flowLabel(model, m.sources[0]) + ' ' + m.predicate;
    if (m.on) return joinAnd(m.sources) + ' ' + m.predicate;
    return 'none of ' + joinOr(m.sources) + ' ' + m.predicate.replace(/^none /, '');
  }

  /** Flows that wait on this one in exactly the same way, drawn and said once. */
  /** linkRows[i]: the Relations rows of links[i] for every flow of the group (they differ per flow). */
  export interface FollowerGroup { codes: string[]; names: string[]; links: Follower['links']; linkRows: number[][]; }

  export function mergeFollowers(followers: Follower[]): FollowerGroup[] {
    const result: Array<FollowerGroup & { key: string }> = [];
    followers.forEach(function(f) {
      const key = f.links.map(l => [l.var, l.signal.toLowerCase(), l.on, l.case.toLowerCase(), l.step].join('|')).join(';');
      const group = result.find(g => g.key === key);
      if (group) {
        group.codes.push(f.code); group.names.push(f.name);
        f.links.forEach((l, i) => { if (group.linkRows[i].indexOf(l.row) < 0) group.linkRows[i].push(l.row); });
      }
      else result.push({ key, codes: [f.code], names: [f.name], links: f.links, linkRows: f.links.map(l => [l.row]) });
    });
    return result.map(g => ({ codes: g.codes, names: g.names, links: g.links, linkRows: g.linkRows }));
  }

  function signalComment(model: Model, relation: FlowRelation): string {
    if (relation.external) {
      const info = model.externalSignals.find(s => same(s.name, relation.signal));
      return info ? info.comment : '';
    }
    const info = model.flowSignals.find(s => same(s.name, relation.signal));
    return info ? info.comment : '';
  }

  function condition(model: Model, relation: FlowRelation): Condition {
    return {
      source: relation.source,
      external: relation.external,
      signal: relation.signal,
      on: relation.on,
      case: relation.case,
      row: relation.row,
      comment: relation.comment,
      orGroup: String(relation.orGroup || '').trim(),
      step: relation.var === 'Wait' ? Number(relation.step) || 0 : 0,
      phrase: phrase(model, relation.source, relation.external, relation.signal, relation.on),
      signalComment: signalComment(model, relation)
    };
  }

  /** Splits the conditions of one (target, var, case) into OR sets, in the order the sheet first uses them. */
  export function orSets(conditions: Condition[]): OrSet[] {
    const result: OrSet[] = [];
    conditions.forEach(function(c) {
      const found = c.orGroup ? result.find(s => s.group && same(s.group, c.orGroup)) : undefined;
      if (found) found.conditions.push(c);
      else result.push({ group: c.orGroup, conditions: [c] });
    });
    return result;
  }

  function groups(model: Model, relations: FlowRelation[]): CaseGroup[] {
    const byCase: Array<{ case: string; conditions: Condition[] }> = [];
    relations.forEach(function(relation) {
      let entry = byCase.find(g => same(g.case, relation.case));
      if (!entry) { entry = { case: relation.case, conditions: [] }; byCase.push(entry); }
      entry.conditions.push(condition(model, relation));
    });
    const result: CaseGroup[] = byCase.map(g => ({ case: g.case, normal: same(g.case, model.normalCase), sets: orSets(g.conditions) }));
    // The normal case first, then the others in the order the sheet first uses them.
    return result.filter(g => g.normal).concat(result.filter(g => !g.normal));
  }

  function waitPoints(model: Model, relations: FlowRelation[]): WaitPoint[] {
    const result: Array<{ step: number; conditions: Condition[] }> = [];
    relations.forEach(function(relation) {
      const step = Number(relation.step) || 0;
      let entry = result.find(w => w.step === step);
      if (!entry) { entry = { step, conditions: [] }; result.push(entry); }
      entry.conditions.push(condition(model, relation));
    });
    return result.sort((a, b) => a.step - b.step).map(w => ({ step: w.step, sets: orSets(w.conditions) }));
  }

  export function flowView(model: Model, code: string): FlowView | null {
    const flow = findFlow(model, code);
    if (!flow) return null;
    const into = (v: Var) => model.relations.filter(r => r.var === v && r.targets.some(t => same(t, flow.code)));

    const followers: Follower[] = [];
    model.relations
      .filter(r => !r.external && same(r.source, flow.code))
      .forEach(function(relation) {
        relation.targets.forEach(function(target) {
          let follower = followers.find(f => same(f.code, target));
          if (!follower) {
            const def = findFlow(model, target);
            follower = { code: def ? def.code : target, name: def ? def.name : '', links: [] };
            followers.push(follower);
          }
          follower.links.push({
            signal: relation.signal, on: relation.on, var: relation.var as Var, case: relation.case,
            normal: same(relation.case, model.normalCase), row: relation.row,
            phrase: phrase(model, flow.code, false, relation.signal, relation.on),
            step: relation.var === 'Wait' ? Number(relation.step) || 0 : 0
          });
        });
      });
    const order = model.flows.map(f => f.code.toLowerCase());
    followers.sort((a, b) => order.indexOf(a.code.toLowerCase()) - order.indexOf(b.code.toLowerCase()));

    // Output pins in the order the followers use them, so the wires cross as little as possible.
    const outputs: string[] = [];
    followers.forEach(f => f.links.forEach(l => { if (!outputs.some(o => same(o, l.signal))) outputs.push(l.signal); }));

    return {
      flow,
      start: groups(model, into('Start')),
      interlock: orSets(into('Interlock').map(r => condition(model, r))),
      waits: waitPoints(model, into('Wait')),
      followers,
      outputs
    };
  }

  // ---- Words and logic -------------------------------------------------------------------------------

  function caseIntro(group: CaseGroup): string {
    return group.normal ? '' : 'in case ' + group.case + ': ';
  }

  function joinAnd(parts: string[]): string {
    if (parts.length <= 1) return parts.join('');
    return parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
  }

  /**
   * Sets that AND together, in words: rows standing alone are merged as before ("T1 and T2 are all done"); an OR
   * group of several rows reads "(VC is done or HMI_Bypass_VC is ON)", in brackets when there is more than it.
   */
  function setsWords(model: Model, sets: OrSet[]): string {
    const alone = mergeConditions(sets.filter(s => s.conditions.length === 1).map(s => s.conditions[0]));
    const said = new Set<MergedCondition>();
    const parts: string[] = [];
    sets.forEach(function(set) {
      if (set.conditions.length > 1) {
        const words = set.conditions.map(c => clause(model, mergeConditions([c])[0])).join(' or ');
        parts.push(sets.length > 1 ? '(' + words + ')' : words);
        return;
      }
      const merged = alone.find(m => m.rows.indexOf(set.conditions[0].row) >= 0);
      if (merged && !said.has(merged)) { said.add(merged); parts.push(clause(model, merged)); }
    });
    return joinAnd(parts);
  }

  function groupWords(model: Model, group: CaseGroup): string {
    return caseIntro(group) + setsWords(model, group.sets);
  }

  /** Sentences that read the flow's relations out loud, one per line. */
  export function describe(model: Model, view: FlowView): string[] {
    const code = view.flow.code;
    const lines: string[] = [];
    if (view.start.length) {
      lines.push(code + ' starts when ' + view.start.map(g => groupWords(model, g)).join('; or ') + '.');
    } else {
      lines.push(code + ' has no Start condition: it starts as soon as it may run.');
    }
    if (view.interlock.length) {
      lines.push('It may only run while ' + setsWords(model, view.interlock) + '.');
    }
    view.waits.forEach(function(w) {
      lines.push('At step ' + w.step + ' it waits until ' + setsWords(model, w.sets) + '.');
    });
    mergeFollowers(view.followers).forEach(function(group) {
      const needs = group.links.map(l => (l.var === 'Wait' ? 'Wait at step ' + l.step : l.var + (l.normal ? '' : ' (case ' + l.case + ')')) + ': ' + l.phrase);
      const who = group.codes.length === 1 ? flowLabel(model, group.codes[0]) + ' depends' : joinAnd(group.codes) + ' depend';
      lines.push(who + ' on it. ' + needs.join('; ') + '.');
    });
    if (!view.followers.length) lines.push('No other flow waits on ' + code + '.');
    return lines;
  }

  function term(c: Condition): string {
    return (c.on ? '' : 'NOT ') + (c.external ? c.signal : c.source + '.' + c.signal);
  }

  /** "(VC.Done OR HMI_Bypass_VC) AND X_CoSP_T3": an OR group of several rows goes in brackets when ANDed with more. */
  function andOfSets(sets: OrSet[]): string {
    return sets.map(function(set) {
      const p = set.conditions.map(term).join(' OR ');
      return sets.length > 1 && set.conditions.length > 1 ? '(' + p + ')' : p;
    }).join(' AND ');
  }

  function orOfGroups(list: CaseGroup[]): string {
    const parts = list.map(g => andOfSets(g.sets));
    return parts.map(p => (list.length > 1 && (p.includes(' AND ') || p.includes(' OR ')) ? '(' + p + ')' : p)).join(' OR ');
  }

  /** "T3.Start = ((VC.Done OR HMI_Bypass_VC) AND X_CoSP_T3) OR Auto_First", one line per Var that has conditions. */
  export function logic(view: FlowView): string[] {
    const code = view.flow.code;
    const lines: string[] = [];
    if (view.start.length) lines.push(code + '.Start = ' + orOfGroups(view.start));
    if (view.interlock.length) lines.push(code + '.Interlock = ' + andOfSets(view.interlock));
    view.waits.forEach(w => lines.push(code + '.' + waitName(w.step) + ' = ' + andOfSets(w.sets)));
    return lines;
  }

  /** A wait point as the logic line names it: Wait[S2]. */
  export function waitName(step: number): string {
    return 'Wait[S' + step + ']';
  }

  // ---- Diagrams and findings -------------------------------------------------------------------------

  export interface DiagramRef { id: string; name: string; diagramType?: string; }

  /** The diagram each flow is drawn in: the Diagram column, or a diagram named like the flow; Macro diagrams win. */
  export function matchDiagrams(model: Model, diagrams: DiagramRef[]): Record<string, DiagramRef | null> {
    const result: Record<string, DiagramRef | null> = {};
    model.flows.forEach(function(flow) {
      const wanted = flow.diagram || flow.code;
      const matches = (diagrams || []).filter(d => d && same(d.name, wanted));
      result[flow.code] = matches.find(d => same(String(d.diagramType || ''), 'Macro')) || matches[0] || null;
    });
    return result;
  }

  /** One step of a flow's diagram: its number, label, register value (Numeric) and "has finished" address. */
  export interface StepInfo {
    number: number; label: string; value: number; done: string;
    /** Names its actions keep ON while it is the current step ("A.M1"); left out when not read. */
    holds?: string[];
    /** What each way out of the step tests, null for a condition that cannot be read; left out when not read. */
    ways?: Array<SignalTest[] | null>;
    /** The transitions of `ways`, in the same order. */
    wayIds?: string[];
  }
  /** A signal read by a condition and the level it asks for. */
  export interface SignalTest { name: string; on: boolean; }

  /** The steps of the diagram a flow is drawn in. mode: 'bool' | 'word' | 'numeric'; register: the step register (Numeric). */
  export interface FlowSteps { diagram: string; mode: string; steps: StepInfo[]; register: string; }

  /** Address that means "the flow has finished step n": the done bit, or in Numeric mode the register past the step's value. */
  export function stepDoneAddress(info: FlowSteps | null | undefined, n: number): string {
    const step = info ? info.steps.find(s => s.number === n) : undefined;
    if (!info || !step) return '';
    if (String(info.mode).toLowerCase() === 'numeric') return info.register ? info.register + ' > ' + step.value : '';
    return step.done;
  }

  export function issue(sheet: string, row: number, severity: Severity, check: number, message: string, flows: string[]): Issue {
    const unique = flows.filter((f, i, all) => all.findIndex(o => same(o, f)) === i);
    return { sheet, row, severity, check, message, flows: unique, blocking: false, text: (row > 0 ? sheet + ' row ' + row + ': ' : sheet + ': ') + message };
  }

  /**
   * Checks 17 and 18 (v2 doc, section 5), which need the diagrams: the step of each wait point and of each
   * S<n>.Done must be in the flow's diagram (17, error; a flow without a diagram: 17, warning, once per flow);
   * S<n>.Done of a Numeric flow can only be read as "register past the step's value" (18, warning).
   * steps: by flow code, null when the flow has no diagram.
   */
  export function stepFindings(model: Model, steps: Record<string, FlowSteps | null>): Issue[] {
    const result: Issue[] = [];
    const lookup = (code: string): FlowSteps | null => {
      const key = Object.keys(steps || {}).find(k => same(k, code));
      return key === undefined ? null : steps[key];
    };
    const noDiagram = new Set<string>();
    const has = function(code: string, n: number, row: number, what: string, flows: string[]): FlowSteps | null {
      const info = lookup(code);
      const flow = findFlow(model, code);
      if (!info) {
        if (flow && !noDiagram.has(code.toLowerCase())) {
          noDiagram.add(code.toLowerCase());
          result.push(issue('Flows', flow.row, 'warning', 17,
            'Flow ' + code + ' has no diagram named "' + (flow.diagram || flow.code) + '", so the steps its wait points use cannot be checked.', [code]));
        }
        return null;
      }
      if (!info.steps.some(s => s.number === n)) {
        result.push(issue('Relations', row, 'error', 17, what + ': diagram "' + info.diagram + '" has no step ' + n + '.', flows));
        return null;
      }
      return info;
    };
    model.relations.filter(r => r.var === 'Wait').forEach(function(r) {
      const step = Number(r.step) || 0;
      r.targets.forEach(t => { if (step) has(t, step, r.row, 'Wait of ' + t + ' at step ' + step, [t]); });
      const n = r.external ? 0 : stepOfSignal(r.signal);
      if (!n) return;
      const info = has(r.source, n, r.row, r.source + '.' + stepDoneSignal(n), r.targets.concat([r.source]));
      if (info && String(info.mode).toLowerCase() === 'numeric') {
        const value = (info.steps.find(s => s.number === n) as StepInfo).value;
        result.push(issue('Relations', r.row, 'warning', 18,
          r.source + ' runs in Numeric step mode: "has finished step ' + n + '" is read as ' + (info.register || r.source + '.StepNo') + ' > ' + value
          + ', which is wrong once ' + r.source + ' goes back to an earlier step.', r.targets.concat([r.source])));
      }
    });
    return result;
  }

  /** A mark the GRAFCET canvas draws by a step (read only: the diagram itself never changes). */
  export interface StepMark { step: number; text: string; title: string; }
  export interface DiagramMarks {
    /** Steps this flow stops at, whatever its diagram does (flow-waits.ts compares the two). */
    waits: StepMark[];
    /** Steps of this flow that other flows wait for (S<n>.Done on their Wait rows). */
    waitedOn: StepMark[];
    /** Steps that do not do their part of a handshake, or end in no transition; added by the canvas's caller. */
    problems?: StepMark[];
    /** What the transitions after the wait points test (flow-waits.ts); added by the canvas's caller. */
    transitions?: GrafcetStudioFlowWaits.TransitionMark[];
  }

  /** The wait points of one flow as its own diagram shows them (docs/DESIGN_FLOW_RELATIONS_V2.md, section 5). */
  export function diagramMarks(model: Model, code: string): DiagramMarks {
    const view = flowView(model, code);
    if (!view) return { waits: [], waitedOn: [] };
    const own = view.flow.code;
    const waits = view.waits.map(w => ({
      step: w.step,
      text: 'wait ' + andOfSets(w.sets),
      title: own + '.' + waitName(w.step) + ' = ' + andOfSets(w.sets) + '\nAt step ' + w.step + ' ' + own + ' waits until ' + setsWords(model, w.sets) + '.'
    }));

    const by: Array<{ step: number; codes: string[]; lines: string[] }> = [];
    model.relations
      .filter(r => r.var === 'Wait' && !r.external && same(r.source, own))
      .forEach(function(r) {
        const n = stepOfSignal(r.signal);
        if (!n) return;
        let entry = by.find(e => e.step === n);
        if (!entry) { entry = { step: n, codes: [], lines: [] }; by.push(entry); }
        const e = entry;
        r.targets.forEach(function(target) {
          const def = findFlow(model, target);
          const t = def ? def.code : target;
          if (!e.codes.some(c => same(c, t))) e.codes.push(t);
          const line = t + ' waits at its step ' + (Number(r.step) || '?') + ' until ' + own + ' ' + predicate(false, r.signal, r.on, 1) + '.';
          if (e.lines.indexOf(line) < 0) e.lines.push(line);
        });
      });
    const waitedOn = by.sort((a, b) => a.step - b.step).map(e => ({
      step: e.step,
      text: joinAnd(e.codes) + (e.codes.length > 1 ? ' wait' : ' waits') + ' for this step',
      title: e.lines.join('\n')
    }));
    return { waits, waitedOn };
  }

  // ---- Whole machine ---------------------------------------------------------------------------------

  /** Every relation between one pair of flows, drawn as one wire (docs: "1 pair of flows = 1 wire"). */
  export interface OverviewEdge {
    source: string;
    target: string;
    /** Vars of the rows, in VARS order (the first one gives the wire its colour). */
    vars: Var[];
    rows: number[];
    /** "Start: VC is done", "Interlock (case Manual): VC is not running"... one per row. */
    lines: string[];
    /** The target is not to the right of the source (a wait cycle, or an Interlock pointing back). */
    back: boolean;
  }

  export interface Overview {
    /** Columns from left to right: a flow sits right of every flow its Start waits for (cycles broken in sheet order). */
    layers: string[][];
    edges: OverviewEdge[];
  }

  /** An external signal and a flow that reads it, whatever the number of rows. */
  export interface ExternalEdge { signal: string; target: string; vars: Var[]; lines: string[]; }

  export function externalEdges(model: Model): ExternalEdge[] {
    const edges: ExternalEdge[] = [];
    model.relations.filter(r => r.external && VARS.indexOf(r.var as Var) >= 0).forEach(r => r.targets.forEach(function(t) {
      const flow = findFlow(model, t);
      if (!flow) return;
      let edge = edges.find(e => same(e.signal, r.signal) && e.target === flow.code);
      // One spelling for the whole page, so a signal is one box.
      if (!edge) { edge = { signal: (edges.find(e => same(e.signal, r.signal)) || r).signal, target: flow.code, vars: [], lines: [] }; edges.push(edge); }
      const v = r.var as Var;
      if (edge.vars.indexOf(v) < 0) edge.vars.push(v);
      edge.lines.push((v === 'Wait' ? 'Wait at step ' + (Number(r.step) || 0) : v + (same(r.case, model.normalCase) ? '' : ' (case ' + r.case + ')')) + ': ' + phrase(model, r.source, true, r.signal, r.on));
    }));
    edges.forEach(e => e.vars.sort((a, b) => VARS.indexOf(a) - VARS.indexOf(b)));
    return edges;
  }

  /** The model without the targets `taken` says yes to (rows left without a target go): what is drawn another way. */
  export function withoutTargets(model: Model, taken: (row: number, target: string) => boolean): Model {
    const relations = model.relations
      .map(r => Object.assign({}, r, { targets: r.targets.filter(t => !taken(r.row, t)) }))
      .filter(r => r.targets.length > 0);
    return Object.assign({}, model, { relations });
  }

  export function overview(model: Model): Overview {
    const codes = model.flows.map(f => f.code);
    const index = (code: string) => codes.findIndex(c => same(c, code));

    const edges: OverviewEdge[] = [];
    model.relations.forEach(function(r) {
      const s = index(r.source);
      if (r.external || s < 0) return;
      r.targets.forEach(function(target) {
        const t = index(target);
        if (t < 0 || t === s) return;
        let edge = edges.find(e => e.source === codes[s] && e.target === codes[t]);
        if (!edge) { edge = { source: codes[s], target: codes[t], vars: [], rows: [], lines: [], back: false }; edges.push(edge); }
        const v = r.var as Var;
        if (edge.vars.indexOf(v) < 0) edge.vars.push(v);
        edge.rows.push(r.row);
        edge.lines.push((v === 'Wait' ? 'Wait at step ' + (Number(r.step) || 0) : v + (same(r.case, model.normalCase) ? '' : ' (case ' + r.case + ')')) + ': ' + phrase(model, codes[s], false, r.signal, r.on));
      });
    });
    edges.forEach(e => e.vars.sort((a, b) => VARS.indexOf(a) - VARS.indexOf(b)));

    // Columns follow what a flow waits for to start (Start rows on a flow signal being ON); Interlock does not
    // move flows. Wait cycles are cut where it reads best (Eades' greedy order): flows nothing waits on go
    // first, flows that wait on nothing left go last, otherwise the flow with the most outgoing waits; on a tie
    // the flow that waits on fewer flows goes first, so a flow that gathers several (a join) ends up on their right.
    const waits: number[][] = codes.map(() => []);
    model.relations.forEach(function(r) {
      const s = index(r.source);
      if (r.external || r.var !== 'Start' || !r.on || s < 0) return;
      r.targets.forEach(t => { const i = index(t); if (i >= 0 && i !== s && waits[s].indexOf(i) < 0) waits[s].push(i); });
    });
    const inCount = codes.map((_, i) => waits.filter(list => list.indexOf(i) >= 0).length);
    const left: number[] = [];
    const right: number[] = [];
    const rest = new Set(codes.map((_, i) => i));
    const outOf = (u: number) => waits[u].filter(v => rest.has(v)).length;
    const inOf = (u: number) => Array.from(rest).filter(w => waits[w].indexOf(u) >= 0).length;
    while (rest.size) {
      let moved = true;
      while (moved) {
        moved = false;
        Array.from(rest).forEach(function(u) {
          if (!rest.has(u)) return;
          if (inOf(u) === 0) { left.push(u); rest.delete(u); moved = true; }
          else if (outOf(u) === 0) { right.unshift(u); rest.delete(u); moved = true; }
        });
      }
      if (!rest.size) break;
      const pick = Array.from(rest).sort((a, b) => (outOf(b) - inOf(b)) - (outOf(a) - inOf(a)) || inCount[a] - inCount[b] || a - b)[0];
      left.push(pick);
      rest.delete(pick);
    }
    const order = left.concat(right);
    const position = codes.map((_, i) => order.indexOf(i));
    const backEdge = new Set<string>();
    waits.forEach((list, u) => list.forEach(v => { if (position[v] < position[u]) backEdge.add(u + '>' + v); }));

    const layer = codes.map(() => 0);
    for (let pass = 0; pass < codes.length; pass++) {
      let changed = false;
      waits.forEach((list, u) => list.forEach(v => {
        if (!backEdge.has(u + '>' + v) && layer[v] < layer[u] + 1) { layer[v] = layer[u] + 1; changed = true; }
      }));
      if (!changed) break;
    }
    // A flow that waits on no flow sits just left of the first flow that waits on it, not always in column one,
    // so its wire stays short instead of arcing over the flows in between.
    codes.forEach(function(_, u) {
      if (waits.some((list, w) => list.indexOf(u) >= 0 && !backEdge.has(w + '>' + u))) return;
      const next = waits[u].filter(v => !backEdge.has(u + '>' + v)).map(v => layer[v]);
      if (next.length) layer[u] = Math.max(layer[u], Math.min.apply(null, next) - 1);
    });

    const layers: string[][] = [];
    codes.forEach((code, i) => { (layers[layer[i]] = layers[layer[i]] || []).push(code); });
    // Fewer crossings: each flow moves towards the average place of the flows it is wired to on its left.
    for (let l = 1; l < layers.length; l++) {
      const place = (code: string) => {
        const prev = layers[l - 1];
        const from = edges.filter(e => same(e.target, code) && prev.some(p => same(p, e.source))).map(e => prev.findIndex(p => same(p, e.source)));
        return from.length ? from.reduce((a, b) => a + b, 0) / from.length : layers[l].indexOf(code);
      };
      const keys = new Map(layers[l].map(code => [code, place(code)] as [string, number]));
      layers[l] = layers[l].slice().sort((a, b) => (keys.get(a) as number) - (keys.get(b) as number));
    }
    edges.forEach(e => { e.back = layer[index(e.target)] <= layer[index(e.source)]; });
    return { layers: layers.filter(Boolean), edges };
  }

  // ---- Groups (areas of the machine) -----------------------------------------------------------------

  export function groupOf(model: Model, code: string): string {
    const flow = findFlow(model, code);
    return flow ? String(flow.group || '').trim() : '';
  }

  export interface GroupInfo { name: string; codes: string[]; }

  /** Groups in the order the Flows sheet first uses them, flows without a group last (name ''); [] when no flow has a group. */
  export function groupList(model: Model): GroupInfo[] {
    const result: GroupInfo[] = [];
    model.flows.forEach(function(flow) {
      const name = String(flow.group || '').trim();
      let group = result.find(g => same(g.name, name));
      if (!group) { group = { name, codes: [] }; result.push(group); }
      group.codes.push(flow.code);
    });
    if (!result.some(g => g.name)) return [];
    return result.filter(g => g.name).concat(result.filter(g => !g.name));
  }

  /** One Relations row seen from a group: only the targets on the far side of the group's border. */
  export interface GroupLink {
    row: number; source: string; external: boolean; signal: string; on: boolean;
    var: string; case: string; normal: boolean; targets: string[];
  }

  export interface GroupLinks {
    /** Flows of other groups this group waits on. */
    incoming: GroupLink[];
    /** Flows of other groups that wait on this group. */
    outgoing: GroupLink[];
    /** External signals the group's flows wait on. */
    external: GroupLink[];
    /** Rows that stay inside the group. */
    internal: number;
  }

  export function groupLinks(model: Model, group: string): GroupLinks {
    const inGroup = (code: string) => !!findFlow(model, code) && same(groupOf(model, code), group);
    const result: GroupLinks = { incoming: [], outgoing: [], external: [], internal: 0 };
    model.relations.forEach(function(r) {
      const link = (targets: string[]): GroupLink => ({
        row: r.row, source: r.source, external: r.external, signal: r.signal, on: r.on, var: r.var,
        case: r.case, normal: same(r.case, model.normalCase), targets
      });
      const inside = r.targets.filter(inGroup);
      const outside = r.targets.filter(t => !inGroup(t));
      if (r.external) { if (inside.length) result.external.push(link(inside)); return; }
      if (inGroup(r.source)) {
        if (outside.length) result.outgoing.push(link(outside));
        if (inside.length) result.internal += 1;
      } else if (inside.length) {
        result.incoming.push(link(inside));
      }
    });
    return result;
  }

  /** Border links that differ only by their source flow, said once: "T1 and T2 are all done → Start of VC". */
  export interface MergedGroupLink extends GroupLink { sources: string[]; rows: number[]; predicate: string; }

  export function mergeGroupLinks(links: GroupLink[]): MergedGroupLink[] {
    const result: Array<MergedGroupLink & { key: string }> = [];
    links.forEach(function(l) {
      const key = [l.external, l.signal.toLowerCase(), l.on, l.var, l.case.toLowerCase(),
        l.targets.map(t => t.toLowerCase()).sort().join(',')].join('|') + (l.external ? '|' + l.row : '');
      const found = result.find(m => m.key === key);
      if (found) {
        if (!found.sources.some(s => same(s, l.source))) found.sources.push(l.source);
        found.rows.push(l.row);
      } else {
        result.push(Object.assign({}, l, { key, sources: [l.source], rows: [l.row], predicate: '' }));
      }
    });
    return result.map(function(m) {
      const { key, ...rest } = m;
      void key;
      return Object.assign(rest, { predicate: predicate(m.external, m.signal, m.on, m.external ? 1 : m.sources.length) });
    });
  }

  export function issuesFor(issues: Issue[], code: string): Issue[] {
    return (issues || []).filter(i => (i.flows || []).some(f => same(f, code)));
  }

  export interface Counts { error: number; warning: number; note: number; }

  export function counts(issues: Issue[]): Counts {
    const result: Counts = { error: 0, warning: 0, note: 0 };
    (issues || []).forEach(i => { if (i.severity in result) result[i.severity] += 1; });
    return result;
  }

  /** Cases with how many relation rows use them, in Cases order (cases only used on Relations come last). */
  export function caseUsage(model: Model): Array<{ name: string; when: string; required: string; rows: number; declared: boolean }> {
    const list = model.cases.map(c => ({ name: c.name, when: c.when, required: c.required, rows: 0, declared: true }));
    model.relations.forEach(function(relation) {
      let entry = list.find(c => same(c.name, relation.case));
      if (!entry) {
        entry = { name: relation.case, when: '', required: '', rows: 0, declared: false };
        list.push(entry);
      }
      entry.rows += 1;
    });
    return list;
  }

  // ---- Editing the sheets in the app ------------------------------------------------------------------
  // Each edit returns new Sheets; the host checks them (CHECK_FLOW_RELATIONS) and writes them (SAVE_FLOW_RELATIONS).
  // Column order: Flows FlowCode, Name, Task, Comment, Diagram, Group; Relations Case, Source, Signal, OnOff, Targets,
  // Var, Comment, OrGroup, Step; Cases Case, When, Required.

  export const EXTERNAL = 'External';

  export function emptySheets(): Sheets { return { flows: [], relations: [], cases: [] }; }

  function copy(sheets: Sheets): Sheets {
    const rows = (list: SheetRow[]) => (list || []).map(r => ({ row: r.row, orig: r.orig, cells: (r.cells || []).slice() }));
    return { flows: rows(sheets.flows), relations: rows(sheets.relations), cases: rows(sheets.cases) };
  }

  function nextRow(rows: SheetRow[]): number {
    return rows.reduce((max, r) => Math.max(max, r.row), 1) + 1;
  }

  function cell(row: SheetRow, index: number): string {
    return String((row.cells || [])[index] || '').trim();
  }

  function splitTargets(text: string): string[] {
    return String(text || '').split(/[,;\s]+/).map(t => t.trim()).filter(Boolean);
  }

  /** A diagram name as a flow code (a PLC variable name): letters, digits and _; never starts with a digit. */
  export function codeFromName(name: string): string {
    const code = String(name || '').trim().replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
    return /^[0-9]/.test(code) ? 'F_' + code : code;
  }

  export interface DiagramPick { name: string; description?: string; }

  /** Adds one flow per diagram (skipping codes already there); the Diagram column is filled when the code differs from the name. */
  export function addFlows(sheets: Sheets, diagrams: DiagramPick[], group?: string): Sheets {
    const result = copy(sheets);
    diagrams.forEach(function(d) {
      const code = codeFromName(d.name);
      if (!code || result.flows.some(r => same(cell(r, 0), code))) return;
      result.flows.push({ row: nextRow(result.flows), orig: 0,
        cells: [code, String(d.description || '').trim() || d.name, '', '', code === d.name ? '' : d.name, String(group || '').trim()] });
    });
    return result;
  }

  /** Diagrams that can become flows: Macro (or Main) diagrams not yet used by a flow. */
  export function diagramsToAdd(sheets: Sheets, diagrams: DiagramRef[]): DiagramRef[] {
    const used = (sheets.flows || []).map(r => [cell(r, 0), cell(r, 4)]);
    return (diagrams || []).filter(function(d) {
      const type = String(d.diagramType || 'Macro');
      if (!same(type, 'Macro') && !same(type, 'Main')) return false;
      const code = codeFromName(d.name);
      return !used.some(([c, diagram]) => same(diagram || c, d.name) || same(c, code));
    });
  }

  export interface FlowFields { name: string; task: string; comment: string; diagram: string; group: string; }

  export function updateFlow(sheets: Sheets, code: string, fields: FlowFields): Sheets {
    const result = copy(sheets);
    result.flows.filter(r => same(cell(r, 0), code)).forEach(r => {
      r.cells = [cell(r, 0), fields.name, fields.task, fields.comment, fields.diagram, fields.group].map(v => String(v || '').trim());
    });
    return result;
  }

  /** Sets the group of each flow named in the map (flow code → group, '' for none); other flows keep theirs. */
  export function setGroups(sheets: Sheets, groups: Record<string, string>): Sheets {
    const result = copy(sheets);
    result.flows.forEach(function(r) {
      const key = Object.keys(groups).find(k => same(k, cell(r, 0)));
      if (key !== undefined && cell(r, 5) !== String(groups[key] || '').trim()) r.cells = setCell(r.cells, 5, String(groups[key] || '').trim());
    });
    return result;
  }

  /** Gives every flow of a group another group name (merging the two groups when the new name is taken). */
  export function renameGroup(sheets: Sheets, from: string, to: string): Sheets {
    const result = copy(sheets);
    result.flows.filter(r => same(cell(r, 5), from) && cell(r, 5)).forEach(r => { r.cells = setCell(r.cells, 5, String(to || '').trim()); });
    return result;
  }

  /** Removes the flow and every relation about it: rows it is the source of, and it as a target (rows left with none go). */
  export function removeFlow(sheets: Sheets, code: string): Sheets {
    const result = copy(sheets);
    result.flows = result.flows.filter(r => !same(cell(r, 0), code));
    result.relations = result.relations
      .filter(r => !same(cell(r, 1), code))
      .map(r => ({ row: r.row, orig: r.orig, cells: setCell(r.cells, 4, splitTargets(cell(r, 4)).filter(t => !same(t, code)).join(',')), had: splitTargets(cell(r, 4)).length }))
      .filter(r => !r.had || splitTargets(r.cells[4]).length > 0)
      .map(r => ({ row: r.row, orig: r.orig, cells: r.cells }));
    return result;
  }

  function setCell(cells: string[], index: number, value: string): string[] {
    const result = cells.slice();
    while (result.length <= index) result.push('');
    result[index] = value;
    return result;
  }

  /** orGroup: '' (or left out) = the row stands alone, ANDed with the rest. step: Var Wait only. */
  export interface RelationFields {
    case: string; source: string; signal: string; on: boolean; targets: string[]; var: Var; comment: string; orGroup?: string; step?: number;
  }

  /** Adds a Relations row (a blank Case for the normal case) and the case to Cases when it is new. */
  export function addRelation(sheets: Sheets, fields: RelationFields, normalCase: string): Sheets {
    const caseName = String(fields.case || '').trim();
    const result = same(caseName, normalCase) || !caseName || fields.var === 'Wait' ? copy(sheets) : addCase(sheets, caseName, '', '', normalCase);
    const targets = fields.targets.filter((t, i, all) => t && all.findIndex(o => same(o, t)) === i);
    result.relations.push({
      row: nextRow(result.relations), orig: 0,
      cells: [same(caseName, normalCase) || fields.var === 'Wait' ? '' : caseName, fields.source, fields.signal, fields.on ? 'ON' : 'OFF', targets.join(','), fields.var,
        String(fields.comment || '').trim(), String(fields.orGroup || '').trim(), fields.var === 'Wait' && fields.step ? String(fields.step) : '']
    });
    return result;
  }

  /** Source names that mean "a signal from outside the flows" (C# FlowRelationsFormat.ExternalAliases). */
  export function isExternal(source: string): boolean {
    return ['External', 'Ngoài', 'Ngoai', 'Ext'].some(a => same(a, String(source || '').trim()));
  }

  /** What can be changed on one condition; a field left out keeps its value. */
  export interface ConditionFields { source?: string; signal?: string; on?: boolean; orGroup?: string; comment?: string; step?: number; }

  /**
   * Changes one condition of one flow: Relations row `row` as seen from `target`. A row that also applies to other
   * flows is split, so they keep it as it was: `target` leaves its Targets and gets a new row with the changes.
   * Case and Var stay. Cells whose meaning does not change keep their text (blank OnOff, "Ngoài").
   */
  export function editCondition(sheets: Sheets, row: number, target: string, fields: ConditionFields): Sheets {
    const result = copy(sheets);
    const old = result.relations.find(r => r.row === row);
    if (!old) return result;
    const onNow = !same(cell(old, 3), 'OFF');
    const on = fields.on === undefined ? onNow : fields.on;
    const source = fields.source === undefined || same(fields.source, cell(old, 1))
      || (isExternal(fields.source) && isExternal(cell(old, 1))) ? cell(old, 1) : String(fields.source).trim();
    const pick = (value: string | undefined, index: number) => value === undefined ? cell(old, index) : String(value).trim();
    const cells = (targets: string) => [cell(old, 0), source, pick(fields.signal, 2), on === onNow ? cell(old, 3) : (on ? 'ON' : 'OFF'),
      targets, cell(old, 5), pick(fields.comment, 6), pick(fields.orGroup, 7), fields.step === undefined ? cell(old, 8) : String(fields.step || '')];
    const others = splitTargets(cell(old, 4)).filter(t => !same(t, target));
    if (!others.length) {
      old.cells = cells(cell(old, 4));
    } else {
      old.cells = setCell(old.cells, 4, others.join(','));
      result.relations.push({ row: nextRow(result.relations), orig: 0, cells: cells(target) });
    }
    return result;
  }

  /** Puts these rows of `target` into OR group `group` ('' = each stands alone again), splitting shared rows. */
  export function setOrGroup(sheets: Sheets, rows: number[], target: string, group: string): Sheets {
    return rows.reduce((s, row) => editCondition(s, row, target, { orGroup: group }), sheets);
  }

  /** Takes the flows out of the Targets of those rows; a row left with no target is removed. */
  export function removeTargets(sheets: Sheets, rows: number[], codes: string[]): Sheets {
    const result = copy(sheets);
    result.relations = result.relations.map(function(r) {
      if (rows.indexOf(r.row) < 0) return r;
      return { row: r.row, orig: r.orig, cells: setCell(r.cells, 4, splitTargets(cell(r, 4)).filter(t => !codes.some(c => same(c, t))).join(',')) };
    }).filter(r => rows.indexOf(r.row) < 0 || splitTargets(cell(r, 4)).length > 0);
    return result;
  }

  /**
   * Adds a case to Cases. When Cases is empty its first row is what a blank Case means, so the normal case is
   * written first (otherwise the new case would become the normal one).
   */
  export function addCase(sheets: Sheets, name: string, when: string, required: string, normalCase: string): Sheets {
    const result = copy(sheets);
    const caseName = String(name || '').trim();
    if (!caseName || result.cases.some(r => same(cell(r, 0), caseName))) return result;
    if (!result.cases.length && !same(caseName, normalCase)) {
      result.cases.push({ row: 2, orig: 0, cells: [normalCase || DEFAULT_NORMAL_CASE, '', ''] });
    }
    result.cases.push({ row: nextRow(result.cases), orig: 0, cells: [caseName, String(when || '').trim(), String(required || '').trim()] });
    return result;
  }

  export const DEFAULT_NORMAL_CASE = 'Normal';

  export function removeCase(sheets: Sheets, name: string): Sheets {
    const result = copy(sheets);
    result.cases = result.cases.filter(r => !same(cell(r, 0), name));
    return result;
  }

  export interface FlowRelationsApi {
    findFlow(model: Model, code: string): FlowDefinition | null;
    flowView(model: Model, code: string): FlowView | null;
    orSets(conditions: Condition[]): OrSet[];
    phrase(model: Model, source: string, external: boolean, signal: string, on: boolean, withNames?: boolean): string;
    predicate(external: boolean, signal: string, on: boolean, count: number): string;
    mergeConditions(conditions: Condition[]): MergedCondition[];
    clause(model: Model, m: MergedCondition): string;
    mergeFollowers(followers: Follower[]): FollowerGroup[];
    describe(model: Model, view: FlowView): string[];
    logic(view: FlowView): string[];
    waitName(step: number): string;
    stepOfSignal(signal: string): number;
    stepDoneSignal(step: number): string;
    stepDoneAddress(info: FlowSteps | null | undefined, n: number): string;
    issue(sheet: string, row: number, severity: Severity, check: number, message: string, flows: string[]): Issue;
    stepFindings(model: Model, steps: Record<string, FlowSteps | null>): Issue[];
    diagramMarks(model: Model, code: string): DiagramMarks;
    matchDiagrams(model: Model, diagrams: DiagramRef[]): Record<string, DiagramRef | null>;
    issuesFor(issues: Issue[], code: string): Issue[];
    counts(issues: Issue[]): Counts;
    caseUsage(model: Model): Array<{ name: string; when: string; required: string; rows: number; declared: boolean }>;
    emptySheets(): Sheets;
    codeFromName(name: string): string;
    addFlows(sheets: Sheets, diagrams: DiagramPick[], group?: string): Sheets;
    diagramsToAdd(sheets: Sheets, diagrams: DiagramRef[]): DiagramRef[];
    updateFlow(sheets: Sheets, code: string, fields: FlowFields): Sheets;
    removeFlow(sheets: Sheets, code: string): Sheets;
    addRelation(sheets: Sheets, fields: RelationFields, normalCase: string): Sheets;
    removeTargets(sheets: Sheets, rows: number[], codes: string[]): Sheets;
    editCondition(sheets: Sheets, row: number, target: string, fields: ConditionFields): Sheets;
    setOrGroup(sheets: Sheets, rows: number[], target: string, group: string): Sheets;
    isExternal(source: string): boolean;
    addCase(sheets: Sheets, name: string, when: string, required: string, normalCase: string): Sheets;
    removeCase(sheets: Sheets, name: string): Sheets;
    renameGroup(sheets: Sheets, from: string, to: string): Sheets;
    setGroups(sheets: Sheets, groups: Record<string, string>): Sheets;
    groupOf(model: Model, code: string): string;
    groupList(model: Model): GroupInfo[];
    groupLinks(model: Model, group: string): GroupLinks;
    mergeGroupLinks(links: GroupLink[]): MergedGroupLink[];
    overview(model: Model): Overview;
    externalEdges(model: Model): ExternalEdge[];
    withoutTargets(model: Model, taken: (row: number, target: string) => boolean): Model;
    boxSets(sets: OrSet[]): SetBox[];
    filterFlows(model: Model, text: string): FlowDefinition[];
  }

  export const api: FlowRelationsApi = {
    findFlow, flowView, orSets, phrase, predicate, mergeConditions, clause, mergeFollowers, describe, logic, waitName, stepOfSignal, stepDoneSignal,
    stepDoneAddress, issue, stepFindings, diagramMarks, matchDiagrams, issuesFor, counts, caseUsage,
    emptySheets, codeFromName, addFlows, diagramsToAdd, updateFlow, removeFlow, addRelation, removeTargets, editCondition, setOrGroup, isExternal, addCase, removeCase,
    renameGroup, setGroups, groupOf, groupList, groupLinks, mergeGroupLinks, overview, externalEdges, withoutTargets, boxSets, filterFlows
  };
}
