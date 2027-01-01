// Output diff (docs/DESIGN_OUTPUT_DIFF.md): compares the generated rungs with the output last loaded into the
// PLC ("Đánh dấu đã nạp"), so only the rungs that changed need to be pasted. The C# host splits each Keyence
// .mnm file into rungs and names their operands; this pairs them with the loaded ones. Pure logic, no DOM.
namespace GrafcetStudioOutputDiff {
  type Rung = GrafcetStudioProject.GeneratedRung;
  type CodegenFile = GrafcetStudioProject.CodegenFile;
  type Baseline = GrafcetStudioProject.LoadedBaseline;
  type BaselineFile = GrafcetStudioProject.LoadedBaselineFile;

  /** new: not in the loaded output. logic: conditions changed. address: same logic, bits moved. deleted: gone. */
  export type Status = 'new' | 'logic' | 'address' | 'deleted' | 'same';

  export interface RungChange {
    status: Status;
    key: string;
    /** What the rung does, for the user: "Step 3 NEW → Step 4 Wait FlowB", "CylA.Cmd.CtrlHome". */
    title: string;
    flowId: string | null;
    flowName: string | null;
    /** Current text (for deleted rungs: the loaded text, so it can be found in the PLC). */
    text: string;
    /** Loaded text, '' for new rungs. */
    oldText: string;
    /** Title the rung was loaded with, '' for new rungs. */
    oldTitle: string;
    /** New rungs: the rung it is pasted after, '' at the start of the file. */
    after: string;
    /** Place in the current file, -1 for deleted rungs. */
    index: number;
    /** Place in the loaded file, -1 for new rungs. */
    oldIndex: number;
  }

  /** "Copy đoạn thay đổi": the rungs of a flow from the first change to the last one, pasted over the loaded ones in one go. */
  export interface ChangedBlock {
    text: string;
    /** Rungs to paste. */
    count: number;
    /** Loaded rungs it replaces, 0 when it only adds rungs (after). */
    replaces: number;
    /** Deleted rungs among those: pasting the block removes them too. */
    deletes: number;
    from: string;
    to: string;
    after: string;
  }

  export interface FlowGroup {
    flowId: string | null;
    flowName: string;
    /** Rungs of the group in file order, unchanged ones included; a deleted rung stands where it was. */
    rungs: RungChange[];
    counts: Record<Status, number>;
    changed: number;
    /** Null when it would be the whole flow, a single rung, or not one piece in the PLC. */
    block: ChangedBlock | null;
  }

  export interface FileDiff {
    path: string;
    /** When this file was marked loaded; null when it never was (every rung is then new). */
    markedAt: string | null;
    /** Current rungs in file order. */
    rungs: RungChange[];
    /** Loaded rungs that are gone, in their loaded order. They must be deleted in the PLC by hand. */
    deleted: RungChange[];
    counts: Record<Status, number>;
    changed: number;
  }

  const EOL = '\r\n';
  const END_STEP = 'END';
  /** Names of the C# RungSymbolTable: a step's Exec bit, and the step register of a numeric flow. */
  const EXEC_COIL = /^step:.+\/[^/]+\.exec$/;
  const STEP_REGISTER = /^flow:.+\.stepNo$/;

  /** The coil of a rung: its key without the " @ first condition" and " #n" that C# adds when several rungs write it. */
  function coilOf(rung: Rung): string {
    const key = rung.key.replace(/ #\d+$/, '');
    const suffix = ' @ ' + rung.symbolic.split('\n')[0];
    return key.endsWith(suffix) ? key.slice(0, -suffix.length) : key;
  }

  /** The step a rung starts from: the first step it names other than the one it activates. '' when there is none (the flow's start rung). */
  function sourceStep(rung: Rung, coil: string): string {
    const text = STEP_REGISTER.test(coil)
      ? rung.symbolic.split('\n').filter(line => !/^\S*MOV/.test(line)).join('\n') // the target's number is in the MOV line
      : rung.symbolic;
    const step = (text.match(/\bstep:\S+/g) || []).find(name => name !== coil);
    return step ? step.replace(/\.(exec|done)$/, '') : '';
  }

  /**
   * Rungs are paired inside one group. A rung that activates a step belongs to the step it LEAVES ("A done & condition
   * → B"): that is the step drawn next to it and named in its comment, and a step inserted after A does not touch it.
   * Every other rung belongs to its coil.
   */
  function groupOf(rung: Rung): string {
    const coil = coilOf(rung);
    if (!EXEC_COIL.test(coil) && !STEP_REGISTER.test(coil)) return 'coil ' + coil;
    const from = sourceStep(rung, coil);
    return from ? 'leave ' + from : 'start ' + (rung.flowId || '');
  }

  /**
   * Baselines marked before 2027-01 know the bit after the last step only by its address (F.ActiveWord.4), so its rung had
   * no flow. It is given the name C# uses now, or the last rung of each flow would be new and deleted once.
   */
  function nameEndRungs(loaded: Rung[], current: Rung[]): Rung[] {
    const ends = current.filter(rung => coilOf(rung).endsWith('/' + END_STEP + '.exec'));
    if (!ends.length) return loaded;
    const stem = (address: string) => address.replace(/\d+$/, '');
    return loaded.map(rung => {
      const coil = coilOf(rung);
      if (rung.flowId || !/^LD\S* step:/.test(rung.symbolic)) return rung;
      const end = ends.find(item => {
        const line = item.symbolic.split('\n').findIndex(text => text.endsWith(' ' + coilOf(item)));
        const address = (item.code.split('\n')[line] || '').split(' ').pop() || '';
        return stem(address) === stem(coil) && rung.symbolic.startsWith('LD step:' + item.flowId + '/');
      });
      if (!end) return rung;
      const name = coilOf(end);
      const symbolic = rung.symbolic.split('\n').map(text => text.endsWith(' ' + coil) ? text.slice(0, -coil.length) + name : text).join('\n');
      return Object.assign({}, rung, { key: name, symbolic, flowId: end.flowId, flowName: end.flowName });
    });
  }

  /** Index of the loaded rung each current rung stands for, -1 when it is new. */
  function pair(current: Rung[], loaded: Rung[]): number[] {
    const result = current.map(() => -1);
    const taken = new Set<number>();
    const groups = new Map<string, number[]>();
    loaded.forEach((rung, i) => { const id = groupOf(rung); groups.set(id, (groups.get(id) || []).concat(i)); });
    const firstLine = (rung: Rung) => rung.symbolic.split('\n')[0];
    const pass = (candidates: (rung: Rung) => number[], same: (a: Rung, b: Rung) => boolean) => current.forEach((rung, i) => {
      if (result[i] >= 0) return;
      const match = candidates(rung).find(j => !taken.has(j) && same(loaded[j], rung));
      if (match === undefined) return;
      result[i] = match;
      taken.add(match);
    });
    const inGroup = (rung: Rung) => groups.get(groupOf(rung)) || [];
    // The closest match first: a rung that only moved must not lose its partner to one that changed.
    pass(inGroup, (a, b) => a.symbolic === b.symbolic);
    pass(inGroup, (a, b) => a.code === b.code);
    pass(inGroup, (a, b) => coilOf(a) === coilOf(b) && firstLine(a) === firstLine(b));
    pass(inGroup, (a, b) => firstLine(a) === firstLine(b));
    pass(inGroup, () => true);
    // A step replaced by another one on the same bit: what is in the PLC already needs no paste.
    const all = loaded.map((rung, j) => j);
    pass(() => all, (a, b) => a.code === b.code);
    return result;
  }

  /** Null when the file has no rungs (not a Keyence .mnm file). */
  function diffFile(file: CodegenFile, baseline: Baseline | null | undefined): FileDiff | null {
    if (!file || !Array.isArray(file.rungs)) return null;
    const mark = findFile(baseline, file.path);
    const current = file.rungs;
    const loaded = nameEndRungs(mark ? mark.rungs : [], current);
    const partner = pair(current, loaded);

    const rungs = current.map((rung, index) => {
      const oldIndex = partner[index];
      const old = oldIndex >= 0 ? loaded[oldIndex] : null;
      const status: Status = !old ? 'new'
        : old.code === rung.code ? 'same' // what the PLC runs is the same, whatever the step behind the bit is called
        : old.symbolic === rung.symbolic ? 'address'
        : 'logic';
      const item = change(status, rung, old, index, oldIndex);
      if (!old && index > 0) {
        const before = current[index - 1];
        item.after = (before.flowName && before.flowId !== rung.flowId ? before.flowName + ': ' : '') + titleOf(before);
      }
      return item;
    });
    const kept = new Set(partner);
    const deleted = loaded
      .map((rung, oldIndex) => change('deleted', rung, rung, -1, oldIndex))
      .filter(rung => !kept.has(rung.oldIndex));

    const counts = count(rungs.concat(deleted));
    return {
      path: file.path,
      markedAt: mark ? mark.markedAt : null,
      rungs,
      deleted,
      counts,
      changed: rungs.length + deleted.length - counts.same
    };
  }

  function count(rungs: RungChange[]): Record<Status, number> {
    const counts: Record<Status, number> = { new: 0, logic: 0, address: 0, deleted: 0, same: 0 };
    rungs.forEach(rung => { counts[rung.status]++; });
    return counts;
  }

  function change(status: Status, rung: Rung, old: Rung | null, index: number, oldIndex: number): RungChange {
    return {
      status, key: rung.key, title: titleOf(rung), flowId: rung.flowId || null, flowName: rung.flowName || null, text: rung.text,
      oldText: old ? old.text : '', oldTitle: old ? titleOf(old) : '', after: '', index, oldIndex
    };
  }

  /** Rungs marked before titles were stored are called by their comment, which the templates write from the step label. */
  function titleOf(rung: Rung): string {
    if (rung.title) return rung.title;
    const comment = rung.text.split(/\r?\n/).filter(line => /^\s*;(?!<)/.test(line)).pop();
    return (comment ? comment.replace(/^\s*;\s*/, '').trim() : '') || rung.key;
  }

  /** "<flowId>/<stepId>" → "Step 3 NEW", from the payload the code was generated from. */
  function stepNames(flows: Array<{ id?: string; steps?: Array<{ id?: string; number?: number; label?: string }> }>): Record<string, string> {
    const names: Record<string, string> = {};
    (flows || []).forEach(flow => (flow.steps || []).forEach(step => {
      names[flow.id + '/' + step.id] = `Step ${step.number} ${step.label || ''}`.trim();
    }));
    return names;
  }

  /** Gives every rung its title. Kept in the baseline, so a rung of a step that is gone can still be named. */
  function addTitles(files: CodegenFile[], names: Record<string, string>): void {
    const name = (symbol: string) => {
      const id = symbol.replace(/^step:/, '').replace(/\.(exec|done)$/, '');
      return names[id] || id.split('/').pop() || id;
    };
    (files || []).forEach(file => (file && Array.isArray(file.rungs) ? file.rungs : []).forEach(rung => {
      const coil = coilOf(rung);
      const from = sourceStep(rung, coil);
      if (EXEC_COIL.test(coil) || STEP_REGISTER.test(coil)) {
        const move = rung.symbolic.split('\n').find(line => /^\S*MOV/.test(line) && line.endsWith(' ' + coil));
        const target = STEP_REGISTER.test(coil) ? (move || '').split(' ')[1] || '' : coil;
        const to = target.includes('/' + END_STEP) ? 'hết flow' : target.startsWith('step:') ? name(target) : target;
        rung.title = `${from ? name(from) : 'Bắt đầu'} → ${to}`;
      } else if (coil.startsWith('step:')) {
        rung.title = `${name(coil)}: xong`;
      } else {
        // Written by a step (Skip, DelayStep) or by several rungs: say which one.
        rung.title = coil === rung.key && !(rung.flowId && from) ? coil : `${coil} · ${from ? name(from) : rung.key.slice(coil.length).replace(/^ @ /, '')}`;
      }
    }));
  }

  /**
   * Flows in order of first appearance, then the rungs that belong to no flow (output section) as one group.
   * A deleted rung is put back after the rung that came before it in the loaded file.
   */
  function groups(diff: FileDiff): FlowGroup[] {
    const currentOf = new Map<number, RungChange>();
    diff.rungs.forEach(rung => { if (rung.oldIndex >= 0) currentOf.set(rung.oldIndex, rung); });
    const gone = new Map<number, RungChange[]>();
    diff.deleted.forEach(rung => {
      let before = rung.oldIndex - 1;
      while (before >= 0 && !currentOf.has(before)) before--;
      const place = before >= 0 ? currentOf.get(before)!.index : -1;
      gone.set(place, (gone.get(place) || []).concat(rung));
    });
    const inOrder = (gone.get(-1) || []).concat(...diff.rungs.map(rung => [rung].concat(gone.get(rung.index) || [])));

    const byFlow = new Map<string, FlowGroup>();
    const empty = (flowId: string | null, flowName: string): FlowGroup => ({ flowId, flowName, rungs: [], counts: count([]), changed: 0, block: null });
    const other = empty(null, '');
    inOrder.forEach(rung => {
      let group = other;
      if (rung.flowId) {
        group = byFlow.get(rung.flowId) || empty(rung.flowId, rung.flowName || rung.flowId);
        byFlow.set(rung.flowId, group);
      }
      group.rungs.push(rung);
    });
    const list = Array.from(byFlow.values());
    if (other.rungs.length) list.push(other);
    list.forEach(group => {
      group.counts = count(group.rungs);
      group.changed = group.rungs.length - group.counts.same;
      if (group.flowId) group.block = changedBlock(group);
    });
    return list;
  }

  function changedBlock(group: FlowGroup): ChangedBlock | null {
    const changed = group.rungs.map(rung => rung.status !== 'same');
    const piece = group.rungs.slice(changed.indexOf(true), changed.lastIndexOf(true) + 1);
    const now = piece.filter(rung => rung.status !== 'deleted');
    const old = piece.filter(rung => rung.oldIndex >= 0).sort((a, b) => a.oldIndex - b.oldIndex);
    if (!now.length || now.length === group.rungs.length - group.counts.deleted) return null;
    if (now.length === 1 && old.length <= 1) return null;
    // One piece in both files: nothing else may lie between its rungs, or pasting over them would lose it.
    const onePiece = (places: number[]) => !places.length || Math.max(...places) - Math.min(...places) + 1 === places.length;
    if (!onePiece(now.map(rung => rung.index)) || !onePiece(old.map(rung => rung.oldIndex))) return null;
    return {
      text: joinTexts(now), count: now.length, replaces: old.length, deletes: piece.length - now.length,
      from: old.length ? old[0].oldTitle : '', to: old.length ? old[old.length - 1].oldTitle : '', after: now[0].after
    };
  }

  /** "Copy cả flow": every current rung of the flow in file order, so one paste replaces the whole block. */
  function flowText(diff: FileDiff, flowId: string): string {
    return joinTexts(diff.rungs.filter(rung => rung.flowId === flowId));
  }

  function joinTexts(rungs: Array<{ text: string }>): string {
    return rungs.map(rung => rung.text).join(EOL);
  }

  function findFile(baseline: Baseline | null | undefined, path: string): BaselineFile | null {
    if (!baseline || !Array.isArray(baseline.files)) return null;
    return baseline.files.find(file => file.path === path) || null;
  }

  /**
   * "Đánh dấu đã nạp": the files just generated (those with rungs) become the reference. Files of other
   * units, not part of this generation, keep their earlier mark.
   */
  function markLoaded(previous: Baseline | null | undefined, files: CodegenFile[], now: string): Baseline {
    const marked = (files || []).filter(file => file && Array.isArray(file.rungs));
    const paths = new Set(marked.map(file => file.path));
    const kept = (previous && Array.isArray(previous.files) ? previous.files : []).filter(file => !paths.has(file.path));
    return {
      markedAt: now,
      // PLC Monitor's step signatures are updated by the caller; the ones of other diagrams stay.
      stepSignatures: previous && previous.stepSignatures ? Object.assign({}, previous.stepSignatures) : undefined,
      files: kept.concat(marked.map(file => ({
        path: file.path,
        markedAt: now,
        rungs: file.rungs!.map(rung => ({
          key: rung.key, title: rung.title, flowId: rung.flowId || null, flowName: rung.flowName || null,
          text: rung.text, code: rung.code, symbolic: rung.symbolic
        }))
      })))
    };
  }

  export interface OutputDiffApi {
    diffFile(file: CodegenFile, baseline: Baseline | null | undefined): FileDiff | null;
    groups(diff: FileDiff): FlowGroup[];
    stepNames(flows: Array<{ id?: string; steps?: Array<{ id?: string; number?: number; label?: string }> }>): Record<string, string>;
    addTitles(files: CodegenFile[], names: Record<string, string>): void;
    flowText(diff: FileDiff, flowId: string): string;
    joinTexts(rungs: Array<{ text: string }>): string;
    findFile(baseline: Baseline | null | undefined, path: string): BaselineFile | null;
    markLoaded(previous: Baseline | null | undefined, files: CodegenFile[], now: string): Baseline;
  }

  export const api: OutputDiffApi = { diffFile, groups, stepNames, addTitles, flowText, joinTexts, findFile, markLoaded };
}
