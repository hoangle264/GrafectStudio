"use strict";

// Flow timeline (docs/DESIGN_PLC_MONITOR.md): which steps of each flow ran, and when, recorded while the PLC monitor
// is connected. Pure logic, no DOM; flow-timeline-ui.ts draws it. Times are milliseconds of Date.now().
namespace GrafcetStudioFlowTimeline {
  type Step = GrafcetStudioProject.Step;
  type Connection = GrafcetStudioProject.Connection;

  /** One stay in a step. */
  export interface Segment {
    stepId: string;
    from: number;
    /** Null while the step still runs. */
    to: number | null;
    /** It ran before recording (re)started, or still ran when the connection was lost: it lasted at least this long. */
    cut?: boolean;
    /** What the step waited for when it stood too long ("Chờ CY02.LS_Up"). */
    wait?: string;
  }

  export interface Track {
    segments: Segment[];
    /** The segments still running, by step id. */
    open: Record<string, Segment>;
    /** Nothing read since recording (re)started: the steps seen first may have run for a while. */
    fresh: boolean;
    /** Time of the last reading; later ones never go back before it. */
    last: number;
  }

  export interface Gap { from: number; to: number | null; }

  export interface Timeline {
    /** When recording began; 0 = nothing recorded. */
    start: number;
    tracks: Record<string, Track>;
    /** Times without a connection. */
    gaps: Gap[];
  }

  export function create(): Timeline { return { start: 0, tracks: {}, gaps: [] }; }

  function openGap(timeline: Timeline): Gap | null {
    const last = timeline.gaps[timeline.gaps.length - 1];
    return last && last.to === null ? last : null;
  }

  export function isRecording(timeline: Timeline): boolean { return timeline.start > 0 && !openGap(timeline); }

  export function connected(timeline: Timeline, now: number): void {
    if (!timeline.start) timeline.start = now;
    const gap = openGap(timeline);
    if (gap) gap.to = Math.max(gap.from, now);
    Object.keys(timeline.tracks).forEach(id => {
      const track = timeline.tracks[id];
      closeAll(track, now, true);
      track.fresh = true;
      track.last = now;
    });
  }

  export function lost(timeline: Timeline, now: number): void {
    if (!isRecording(timeline)) return;
    Object.keys(timeline.tracks).forEach(id => closeAll(timeline.tracks[id], now, true));
    timeline.gaps.push({ from: now, to: null });
  }

  function closeAll(track: Track, at: number, cut: boolean): void {
    Object.keys(track.open).forEach(stepId => close(track, stepId, at, cut));
  }

  function close(track: Track, stepId: string, at: number, cut: boolean): void {
    const segment = track.open[stepId];
    segment.to = Math.max(segment.from, at);
    if (cut) segment.cut = true;
    delete track.open[stepId];
  }

  /** The steps of a flow that ran at `at`; null: they could not be read. */
  export function record(timeline: Timeline, flowId: string, active: string[] | null, at: number): void {
    if (!isRecording(timeline)) return;
    const lastGap = timeline.gaps[timeline.gaps.length - 1];
    const track = timeline.tracks[flowId] || (timeline.tracks[flowId] =
      { segments: [], open: {}, fresh: true, last: lastGap && lastGap.to !== null ? lastGap.to : timeline.start });
    const time = Math.max(at, track.last);
    track.last = time;
    if (!active) {
      closeAll(track, time, true);
      track.fresh = true;
      return;
    }
    Object.keys(track.open).forEach(stepId => { if (active.indexOf(stepId) < 0) close(track, stepId, time, false); });
    active.forEach(stepId => {
      if (track.open[stepId]) return;
      const segment: Segment = { stepId, from: time, to: null };
      if (track.fresh) segment.cut = true;
      track.open[stepId] = segment;
      track.segments.push(segment);
    });
    track.fresh = false;
  }

  /** Drops what ended before `before`. */
  export function forget(timeline: Timeline, before: number): void {
    if (!timeline.start || timeline.start >= before) return;
    timeline.start = before;
    timeline.gaps = timeline.gaps.filter(g => g.to === null || g.to > before);
    Object.keys(timeline.tracks).forEach(id => {
      const track = timeline.tracks[id];
      track.segments = track.segments.filter(s => s.to === null || s.to > before);
    });
  }

  export function endOf(segment: Segment, now: number): number { return segment.to === null ? now : segment.to; }

  /** Segments that touch [from, to], oldest first. */
  export function segmentsIn(track: Track | undefined, from: number, to: number, now: number): Segment[] {
    return track ? track.segments.filter(s => s.from <= to && endOf(s, now) >= from) : [];
  }

  /** From when on a segment stood too long; null when it did not. */
  export function lateFrom(segment: Segment, limitMs: number, now: number): number | null {
    return endOf(segment, now) - segment.from > limitMs ? segment.from + limitMs : null;
  }

  // ---- Where the steps go in a row -------------------------------------------------------------------------

  export interface Bar { id: string; type?: string; x: number; }
  /** Part of the row height a step takes: 0..1. Steps of AND branches share the row, one lane per branch. */
  export interface Lane { top: number; height: number; }

  /**
   * Lanes of the steps inside AND-splits; a step not listed takes the whole row. A nested split divides the lane of
   * its branch again.
   */
  export function stepLanes(steps: Step[], connections: Connection[], bars: Bar[]): Record<string, Lane> {
    const stepX = new Map(steps.map(s => [s.id, Number(s.x) || 0] as [string, number]));
    const barById = new Map(bars.map(b => [b.id, b] as [string, Bar]));
    const next = new Map<string, string[]>();
    connections.forEach(c => { if (c.from && c.to) next.set(c.from, (next.get(c.from) || []).concat(c.to)); });
    const isJoin = (id: string): boolean => { const bar = barById.get(id); return !!bar && bar.type !== 'split'; };
    const isSplit = (id: string): boolean => barById.has(id) && !isJoin(id);

    /** Steps from one way out of `split` up to the join that ends it (or back at the split, round the loop of the flow). */
    const branch = (split: string, start: string): string[] => {
      const found: string[] = [], seen = new Set<string>([split]);
      const stack: { id: string; depth: number }[] = [{ id: start, depth: 0 }];
      while (stack.length) {
        const { id, depth } = stack.pop()!;
        if (seen.has(id)) continue;
        seen.add(id);
        if (isJoin(id) && depth === 0) continue;
        if (stepX.has(id)) found.push(id);
        const inner = isJoin(id) ? depth - 1 : isSplit(id) ? depth + 1 : depth;
        (next.get(id) || []).forEach(to => stack.push({ id: to, depth: inner }));
      }
      return found;
    };

    const splits = bars.filter(b => isSplit(b.id)).map(b => {
      const branches = (next.get(b.id) || []).map(start => branch(b.id, start));
      const count = new Map<string, number>();
      branches.forEach(list => list.forEach(id => count.set(id, (count.get(id) || 0) + 1)));
      // Reached from several branches = after them (a flow without its join), not beside them.
      const own = branches.map(list => list.filter(id => count.get(id) === 1)).filter(list => list.length);
      const left = (list: string[]) => Math.min(...list.map(id => stepX.get(id) || 0));
      own.sort((a, b2) => left(a) - left(b2));
      return { own, size: own.reduce((n, list) => n + list.length, 0) };
    }).filter(s => s.own.length > 1).sort((a, b) => b.size - a.size);   // outer splits first

    const lanes: Record<string, Lane> = {};
    splits.forEach(split => split.own.forEach((list, index) => list.forEach(id => {
      const lane = lanes[id] || { top: 0, height: 1 };
      const height = lane.height / split.own.length;
      lanes[id] = { top: lane.top + index * height, height };
    })));
    return lanes;
  }

  /** Step of the time axis so that labels stand at least `minPx` apart. */
  export function tickStepMs(spanMs: number, widthPx: number, minPx: number): number {
    const seconds = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800];
    const fits = seconds.find(s => s * 1000 / spanMs * widthPx >= minPx);
    return (fits || 3600) * 1000;
  }
}
