"use strict";

// PLC Monitor (docs/DESIGN_PLC_MONITOR.md): which PLC tag says a step is running, and which steps run for a set of
// tag values. Pure logic, no DOM. The step -> tag mapping comes from the same functions code generation uses
// (codegen/payload.ts), so the monitor reads exactly what the generated program writes.
namespace GrafcetStudioPlcMonitor {
  type Project = GrafcetStudioProject.Project;
  type DiagramMeta = GrafcetStudioProject.DiagramMeta;
  type Step = GrafcetStudioProject.Step;

  /** The parts of the codegen payload API the monitor uses. */
  export interface StepAddressApi {
    isExcludedFromCodegen(diagram: DiagramMeta | null | undefined): boolean;
    resolveStepAddress(step: Step, flow: DiagramMeta, platform?: string, flowVariable?: unknown): { execAddress: string; doneAddress: string };
    flowVariable(project: Project | null | undefined, diagram: DiagramMeta | null | undefined): unknown;
    flowMemberTag(flowVariable: unknown, member: string): string;
    resolveStepValue(step: Step): number;
  }

  /**
   * How one step is read:
   *  - bit: bit `bit` of the integer in `tag` (Word mode: bit n-1 of ActiveWord; any "<tag>.<n>" address);
   *  - bool: `tag` itself is the step bit (Bool mode, or a manual address without a bit number);
   *  - value: `tag` equals `value` (Numeric mode: StepNo = 10, 20, ...).
   */
  export interface StepWatch {
    stepId: string;
    number: number;
    kind: 'bit' | 'bool' | 'value';
    tag: string;
    bit?: number;
    value?: number;
  }

  /** Which step state is shown: active (ActiveWord / exec bit / StepNo) or done (CompleteWord / done bit). */
  export type StepShow = 'active' | 'done';

  export interface DiagramWatch {
    diagramId: string;
    name: string;
    mode: string;
    /** State the steps are read for. Numeric mode has no Done state, so it stays 'active' whatever was asked. */
    show: StepShow;
    /** See stepSignature: always from the active addresses, so the choice of `show` never looks like an edit. */
    signature: string;
    /** Empty when the diagram can be watched; else why not (shown instead of highlights). */
    reason: string;
    steps: StepWatch[];
  }

  export interface WatchPlan {
    diagrams: DiagramWatch[];
    /** Every tag to subscribe to, once each, sorted. */
    tags: string[];
  }

  export interface TagReading { value: unknown; good: boolean; error?: string; }

  export interface DiagramReading {
    /** Steps whose tag says they are in the state shown (running, or done). */
    active: string[];
    /** Steps whose tag has no good value yet (not found, bad quality, not received). */
    unknown: string[];
  }

  export const WORD_MAX_BIT = 31;

  /** "Tag.5" → bit 5 of Tag; anything else is a bit tag on its own. */
  export function parseStepAddress(address: string): { tag: string; bit?: number } {
    const text = String(address || '').trim();
    const match = /^(.+)\.(\d{1,2})$/.exec(text);
    if (match) {
      const bit = Number(match[2]);
      if (bit <= WORD_MAX_BIT) return { tag: match[1], bit };
    }
    return { tag: text };
  }

  /**
   * The watch plan of every diagram of the project. stepsOf gives a diagram's steps (the live canvas state for the
   * open diagram, the stored data for the others).
   */
  export function buildWatchPlan(project: Project, api: StepAddressApi, stepsOf: (diagramId: string) => Step[], show: StepShow = 'active'): WatchPlan {
    const diagrams = (project && Array.isArray(project.diagrams) ? project.diagrams : [])
      .map(diagram => buildDiagramWatch(project, api, diagram, stepsOf(diagram.id) || [], show));
    const tags = new Set<string>();
    diagrams.forEach(d => { if (!d.reason) d.steps.forEach(s => tags.add(s.tag)); });
    return { diagrams, tags: Array.from(tags).sort() };
  }

  export function buildDiagramWatch(project: Project, api: StepAddressApi, diagram: DiagramMeta, steps: Step[], show: StepShow = 'active'): DiagramWatch {
    const mode = String(diagram.addressMode || 'bool').toLowerCase();
    const watch: DiagramWatch = {
      diagramId: diagram.id, name: diagram.name || diagram.id, mode,
      show: mode === 'numeric' ? 'active' : show, signature: '', reason: '', steps: []
    };
    if (api.isExcludedFromCodegen(diagram)) {
      watch.reason = 'Excluded from code generation, so not in the PLC.';
      return watch;
    }
    const flowVariable = api.flowVariable(project, diagram);
    try {
      if (mode === 'numeric') {
        const tag = flowVariable ? api.flowMemberTag(flowVariable, 'StepNo') : '';
        if (!tag) throw new Error('No flow variable: add this diagram to the Flows sheet of the workbook, then Sync.');
        watch.steps = steps.map(step => ({ stepId: step.id, number: Number(step.number), kind: 'value' as const, tag, value: api.resolveStepValue(step) }));
        watch.signature = stepSignature(mode, watch.steps);
        return watch;
      }
      const active: StepWatch[] = [];
      const done: StepWatch[] = [];
      steps.forEach(step => {
        const address = api.resolveStepAddress(step, diagram, undefined, flowVariable);
        if (address.execAddress) active.push(bitWatch(step, address.execAddress));
        if (address.doneAddress) done.push(bitWatch(step, address.doneAddress));
      });
      watch.steps = watch.show === 'done' ? done : active;
      watch.signature = stepSignature(mode, active);
    } catch (err) {
      watch.steps = [];
      watch.reason = err instanceof Error ? err.message : String(err);
    }
    return watch;
  }

  function bitWatch(step: Step, address: string): StepWatch {
    const parsed = parseStepAddress(address);
    return parsed.bit === undefined
      ? { stepId: step.id, number: Number(step.number), kind: 'bool', tag: parsed.tag }
      : { stepId: step.id, number: Number(step.number), kind: 'bit', tag: parsed.tag, bit: parsed.bit };
  }

  /** Which steps of a diagram are in the state shown, for the readings received so far. */
  export function readDiagram(watch: DiagramWatch, readings: Record<string, TagReading | undefined>): DiagramReading {
    const result: DiagramReading = { active: [], unknown: [] };
    if (watch.reason) return result;
    watch.steps.forEach(step => {
      const reading = readings[step.tag];
      const value = reading && reading.good ? toInteger(reading.value) : null;
      if (value === null) {
        result.unknown.push(step.stepId);
        return;
      }
      const on = step.kind === 'value' ? value === step.value
        : step.kind === 'bit' ? bitOf(value, step.bit || 0)
        : value !== 0;
      if (on) result.active.push(step.stepId);
    });
    return result;
  }

  /**
   * Numbers of the steps in the state shown, for every watchable diagram that has at least one (for the marks on tabs and the project
   * tree), keyed by diagram id, numbers ascending. A diagram whose tags are not read yet is left out.
   */
  export function runningSteps(plan: WatchPlan, readings: Record<string, TagReading | undefined>): Record<string, number[]> {
    const result: Record<string, number[]> = {};
    plan.diagrams.forEach(d => {
      const active = new Set(readDiagram(d, readings).active);
      const numbers = d.steps.filter(s => active.has(s.stepId)).map(s => s.number).sort((a, b) => a - b);
      if (numbers.length) result[d.diagramId] = numbers;
    });
    return result;
  }

  /** "S3", "S3, S5", "S3, S5 +2": short enough for a tab. */
  export function runningLabel(numbers: number[], max = 2): string {
    const shown = numbers.slice(0, max).map(n => 'S' + n).join(', ');
    return numbers.length > max ? shown + ' +' + (numbers.length - max) : shown;
  }

  /**
   * What the highlights of a diagram depend on: step ids, the tag and bit or value of each. Stored with
   * "Đánh dấu đã nạp"; a diagram whose signature differs from the stored one may not match the PLC.
   */
  function stepSignature(mode: string, steps: StepWatch[]): string {
    return mode + '|' + steps
      .map(s => s.stepId + ':' + s.kind + ':' + s.tag + (s.kind === 'bit' ? '.' + s.bit : s.kind === 'value' ? '=' + s.value : ''))
      .sort()
      .join(',');
  }

  /** Signatures of every watchable diagram, keyed by diagram id. */
  export function stepSignatures(plan: WatchPlan): Record<string, string> {
    const result: Record<string, string> = {};
    plan.diagrams.forEach(d => { if (!d.reason) result[d.diagramId] = d.signature; });
    return result;
  }

  /**
   * Compared with the signatures stored at "Đánh dấu đã nạp": diagrams whose steps changed since (they may not match
   * the PLC), and diagrams never marked. Only watchable diagrams with steps count.
   */
  export function changedSinceMarked(plan: WatchPlan, marked: Record<string, string> | null | undefined): { changed: DiagramWatch[]; unmarked: DiagramWatch[] } {
    const result = { changed: [] as DiagramWatch[], unmarked: [] as DiagramWatch[] };
    plan.diagrams.forEach(d => {
      if (d.reason || !d.steps.length) return;
      const stored = marked ? marked[d.diagramId] : undefined;
      if (stored === undefined) result.unmarked.push(d);
      else if (stored !== d.signature) result.changed.push(d);
    });
    return result;
  }

  function toInteger(value: unknown): number | null {
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
    if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value.trim());
    return null;
  }

  /** Bit of a 32-bit word; a DWord read as a negative DInt still gives its bits. */
  function bitOf(value: number, bit: number): boolean {
    return ((value >>> bit) & 1) === 1;
  }

  export interface PlcMonitorApi {
    parseStepAddress: typeof parseStepAddress;
    buildWatchPlan: typeof buildWatchPlan;
    readDiagram: typeof readDiagram;
    runningSteps: typeof runningSteps;
    runningLabel: typeof runningLabel;
    stepSignatures: typeof stepSignatures;
    changedSinceMarked: typeof changedSinceMarked;
  }

  export const api: PlcMonitorApi = { parseStepAddress, buildWatchPlan, readDiagram, runningSteps, runningLabel, stepSignatures, changedSinceMarked };
}
