// Output diff (docs/DESIGN_OUTPUT_DIFF.md): compares the generated rungs with the output last loaded into the
// PLC ("Đánh dấu đã nạp"), so only the rungs that changed need to be pasted. The C# host splits each Keyence
// .mnm file into rungs with stable keys; this matches them by key. Pure logic, no DOM.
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
    flowId: string | null;
    flowName: string | null;
    /** Current text (for deleted rungs: the loaded text, so it can be found in the PLC). */
    text: string;
    /** Loaded text, '' for new rungs. */
    oldText: string;
  }

  export interface FlowGroup {
    flowId: string | null;
    flowName: string;
    /** Current rungs of the group, in file order, unchanged ones included. */
    rungs: RungChange[];
    changed: number;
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

  /** Null when the file has no rungs (not a Keyence .mnm file). */
  function diffFile(file: CodegenFile, baseline: Baseline | null | undefined): FileDiff | null {
    if (!file || !Array.isArray(file.rungs)) return null;
    const loaded = findFile(baseline, file.path);
    const oldByKey = new Map<string, Rung>();
    (loaded ? loaded.rungs : []).forEach(rung => oldByKey.set(rung.key, rung));
    const currentKeys = new Set(file.rungs.map(rung => rung.key));

    const rungs = file.rungs.map(rung => {
      const old = oldByKey.get(rung.key);
      const status: Status = !old ? 'new'
        : old.symbolic !== rung.symbolic ? 'logic'
        : old.code !== rung.code ? 'address'
        : 'same';
      return change(status, rung, old ? old.text : '');
    });
    const deleted = (loaded ? loaded.rungs : [])
      .filter(rung => !currentKeys.has(rung.key))
      .map(rung => change('deleted', rung, rung.text));

    const counts: Record<Status, number> = { new: 0, logic: 0, address: 0, deleted: deleted.length, same: 0 };
    rungs.forEach(rung => { counts[rung.status]++; });
    return {
      path: file.path,
      markedAt: loaded ? loaded.markedAt : null,
      rungs,
      deleted,
      counts,
      changed: counts.new + counts.logic + counts.address + counts.deleted
    };
  }

  function change(status: Status, rung: Rung, oldText: string): RungChange {
    return { status, key: rung.key, flowId: rung.flowId || null, flowName: rung.flowName || null, text: rung.text, oldText };
  }

  /** Flows in order of first appearance, then the rungs that belong to no flow (output section) as one group. */
  function groups(diff: FileDiff): FlowGroup[] {
    const byFlow = new Map<string, FlowGroup>();
    const other: FlowGroup = { flowId: null, flowName: '', rungs: [], changed: 0 };
    diff.rungs.forEach(rung => {
      let group = other;
      if (rung.flowId) {
        group = byFlow.get(rung.flowId) || { flowId: rung.flowId, flowName: rung.flowName || rung.flowId, rungs: [], changed: 0 };
        byFlow.set(rung.flowId, group);
      }
      group.rungs.push(rung);
      if (rung.status !== 'same') group.changed++;
    });
    const list = Array.from(byFlow.values());
    if (other.rungs.length) list.push(other);
    return list;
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
          key: rung.key, flowId: rung.flowId || null, flowName: rung.flowName || null,
          text: rung.text, code: rung.code, symbolic: rung.symbolic
        }))
      })))
    };
  }

  export interface OutputDiffApi {
    diffFile(file: CodegenFile, baseline: Baseline | null | undefined): FileDiff | null;
    groups(diff: FileDiff): FlowGroup[];
    flowText(diff: FileDiff, flowId: string): string;
    joinTexts(rungs: Array<{ text: string }>): string;
    findFile(baseline: Baseline | null | undefined, path: string): BaselineFile | null;
    markLoaded(previous: Baseline | null | undefined, files: CodegenFile[], now: string): Baseline;
  }

  export const api: OutputDiffApi = { diffFile, groups, flowText, joinTexts, findFile, markLoaded };
}
