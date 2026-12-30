// ═══════════════════════════════════════════════════════════
//  graph-utils.ts — Grafcet Studio
//  Pure graph traversal helpers for Grafcet sequence resolution.
//  Must be loaded BEFORE grafcet-studio-v2.js and grafcet-codegen.js.
// ═══════════════════════════════════════════════════════════

type GraphUtilsStep = GrafcetStudioProject.Step;
type GraphUtilsConnection = GrafcetStudioProject.Connection;

interface GraphUtilsParallelBar {
  id: string;
  type?: string;
  ports?: number;
  width?: number;
  x: number;
  [key: string]: unknown;
}

interface ParallelPortMetricsOptions {
  portInset?: number;
  minUsable?: number;
  minInset?: number;
}

interface ParallelPortMetrics {
  ports: number;
  inset: number;
  gap: number;
  startX: number;
  usableWidth: number;
}

/**
 * Resolve all STEPS reachable from an element in one direction,
 * traversing through parallel bars.
 */
function resolveStepsThrough(
  startId: string,
  direction: string,
  connections: GraphUtilsConnection[],
  steps: GraphUtilsStep[],
  parallels: GraphUtilsParallelBar[],
  visited: Set<string> = new Set()
): GraphUtilsStep[] {
  if(visited.has(startId)) return [];
  visited.add(startId);

  const result: GraphUtilsStep[] = [];
  // Get direct neighbours in the given direction
  const neighbours = (direction === 'downstream'
    ? connections.filter(c=>c.from===startId).map(c=>c.to)
    : connections.filter(c=>c.to===startId).map(c=>c.from)
  ).filter((id): id is string => !!id);

  for(const nId of neighbours){
    const step = steps.find(x=>x.id===nId);
    if(step){ result.push(step); continue; }
    // It's a parallel bar — traverse through it
    const bar = parallels.find(x=>x.id===nId);
    if(bar){
      // From the bar, continue in same direction
      const barNeighbours = (direction === 'downstream'
        ? connections.filter(c=>c.from===nId).map(c=>c.to)
        : connections.filter(c=>c.to===nId).map(c=>c.from)
      ).filter((id): id is string => !!id);
      for(const bnId of barNeighbours){
        const bStep = steps.find(x=>x.id===bnId);
        if(bStep) result.push(bStep);
        // Could be another bar — recurse
        else if(parallels.find(x=>x.id===bnId)){
          result.push(...resolveStepsThrough(bnId, direction, connections, steps, parallels, visited));
        }
      }
    }
  }
  return result;
}

/**
 * Resolve normalized branch-port spacing for a parallel bar.
 * Uses optional constants when they are available in the host page.
 */
function getParallelPortMetrics(parallelBar: GraphUtilsParallelBar, options: ParallelPortMetricsOptions = {}): ParallelPortMetrics {
  const ports = Math.max(2, parallelBar.ports || 3);
  const minInset = options.portInset ?? (typeof PAR_PORT_INSET !== 'undefined' ? PAR_PORT_INSET : 50);
  const minUsable = options.minUsable ?? (typeof PAR_PORT_MIN_USABLE !== 'undefined' ? PAR_PORT_MIN_USABLE : 16);
  const minAllowedInset = options.minInset ?? (typeof PAR_PORT_MIN_INSET !== 'undefined' ? PAR_PORT_MIN_INSET : 8);
  const maxInset = ((parallelBar.width ?? 0) - minUsable) / 2;
  const inset = Math.min(minInset, Math.max(minAllowedInset, maxInset));
  const usableWidth = Math.max(1, (parallelBar.width ?? 0) - inset * 2);
  const gap = ports === 1 ? 0 : usableWidth / (ports - 1);
  return { ports, inset, gap, startX: parallelBar.x + inset, usableWidth };
}

interface LastStepReturn {
  /** the transition after the last step */
  from: string;
  /** the initial step */
  to: string;
  points: Array<{ x: number; y: number }>;
}

const RETURN_SIDE = 30;   // left of everything the line passes
const RETURN_LEG = 20;    // below the transition, above the initial step
const RETURN_TRANS_LEG = 10;   // getPortXY: a transition's port is 10 past its bar

/**
 * The line from the transition after the step ticked "Last step" back up to the initial step, round the left side.
 * Drawn only, never stored as a connection and never generated. Nothing for a transition the user connected on their
 * own. A MacroStep flow returns to the flow that calls it, so callers do not ask for one there.
 */
function lastStepReturns(diagram: GrafcetStudioProject.DiagramState & { parallels?: GraphUtilsParallelBar[] }): LastStepReturn[] {
  const steps = diagram.steps || [], transitions = diagram.transitions || [], connections = diagram.connections || [];
  const parallels = diagram.parallels || [];
  const last = steps.find(s => s.last), initial = steps.find(s => s.initial);
  if (!last || !initial) return [];
  const to = { x: (initial.x ?? 0) + SW / 2, y: initial.y ?? 0 };
  const boxes = steps.map(s => ({ x: s.x ?? 0, y: s.y ?? 0, h: SH }))
    .concat(transitions.map(t => ({ x: t.x ?? 0, y: t.y ?? 0, h: TH })))
    .concat(parallels.map(p => ({ x: p.x, y: Number(p.y) || 0, h: PH * 2 + 4 })));
  return transitions
    .filter(t => !connections.some(c => c.from === t.id)
      && resolveStepsThrough(t.id, 'upstream', connections, steps, parallels).indexOf(last) >= 0)
    .map(t => {
      const from = { x: (t.x ?? 0) + TW / 2, y: (t.y ?? 0) + TH + RETURN_TRANS_LEG };
      const bottom = from.y + RETURN_LEG, top = to.y - RETURN_LEG;
      const passed = boxes.filter(b => b.y <= Math.max(top, bottom) && b.y + b.h >= Math.min(top, bottom));
      const side = Math.min(from.x, to.x, ...passed.map(b => b.x)) - RETURN_SIDE;
      return { from: t.id, to: initial.id, points: [from, { x: from.x, y: bottom }, { x: side, y: bottom }, { x: side, y: top }, { x: to.x, y: top }, to] };
    });
}

window.getParallelPortMetrics = getParallelPortMetrics;
