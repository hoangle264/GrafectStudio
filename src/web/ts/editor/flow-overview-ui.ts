"use strict";

// Flow Relations › Whole machine (docs/DESIGN_FLOW_RELATIONS_V2.md, section 7): every flow on one page. Each group is a
// band with columns of its own, so the page is as wide as the longest group, not as the whole machine in a row. One wire
// per pair of flows; a handshake has a wire of its own with a ⇄ button that opens it.

/**
 * One band: a group (name null when the machine has no groups) and its flows in columns, left to right in start order.
 * The external signals its flows read, when shown, are a column of their own before them (keys of frOverviewSignals).
 */
interface FrBand { name: string | null; count: number; layers: string[][]; }
let frBands: FrBand[] = [];
/** External signals on the page: each band that reads one has its own box for it, so no wire leaves the band. */
interface FrSignalBox { key: string; signal: string; band: number; edges: GrafcetStudioFlowRelations.ExternalEdge[]; }
let frOverviewSignals: FrSignalBox[] = [];
/** More wires than this from external signals hide the flows: they are then left out until asked for. */
const FR_OV_EXTERNAL_MAX = 12;
/** Wires of the page, drawn once the boxes are laid out. */
let frOverviewEdges: GrafcetStudioFlowRelations.OverviewEdge[] = [];

function frOverviewShown(key: string): boolean {
  return frPrefs().hidden.indexOf(key.toLowerCase()) < 0;
}

function frSetOverviewExternal(on: boolean): void {
  const prefs = frPrefs(), key = 'ov-external';
  prefs.hidden = prefs.hidden.filter(k => k !== key).concat(on ? [] : [key]);
  prefs.shown = prefs.shown.filter(k => k !== key).concat(on ? [key] : []);
  frSavePrefs(prefs);
}

/** "S2, S4"; '' while no step is known. */
function frStepList(steps: number[]): string {
  return steps.filter((n, i, all) => n > 0 && all.indexOf(n) === i).map(n => 'S' + n).join(', ');
}

/** The steps of a handshake where each of its flows waits, the giver's first. */
function frHandshakeSteps(h: FrHandshake): [string, string] {
  return [frStepList([h.giveStep]), frStepList([h.takeStep, h.offStep])];
}

function frOverviewHtml(model: FrModel, issues: FrIssue[]): string {
  if (!model.flows.length) return '<div class="fr-muted fr-pad">No flows yet.</div>';
  const groups = FR.groupList(model);
  const groupShown = (name: string) => frOverviewShown('ovg-' + name);
  // Hidden groups leave the page: their flows and wires are not drawn and the columns are worked out without them.
  const flows = model.flows.filter(f => groupShown(FR.groupOf(model, f.code)));
  const visible = (code: string) => flows.some(f => f.code === code);
  const plain = FR.withoutTargets(Object.assign({}, model, { flows }), (row, target) => FH.hasRow(frHandshakes, row, target));
  frOverviewEdges = FR.overview(plain).edges;
  // A handshake orders the columns too: the flow that gives the part sits left of the one that takes it.
  const order = frHandshakes.map(h => ({ case: model.normalCase, source: h.giver, external: false, signal: 'Done', on: true, targets: [h.taker], var: 'Start', comment: '', row: 0, orGroup: '' }));
  const ordered: FrModel = Object.assign({}, plain, { relations: plain.relations.concat(order) });
  frBands = (groups.length ? groups.filter(g => groupShown(g.name)).map(g => ({ name: g.name as string | null, codes: g.codes })) : [{ name: null, codes: flows.map(f => f.code) }])
    .map(b => ({ name: b.name, count: b.codes.length, layers: FR.overview(Object.assign({}, ordered, { flows: flows.filter(f => b.codes.indexOf(f.code) >= 0) })).layers }));
  const external = FR.externalEdges(Object.assign({}, model, { flows }));
  const externalOn = frPrefs().shown.indexOf('ov-external') >= 0 || (frOverviewShown('ov-external') && external.length <= FR_OV_EXTERNAL_MAX);
  frOverviewSignals = [];
  if (externalOn) frBands.forEach(function(b, band) {
    const boxes: FrSignalBox[] = [];
    external.filter(e => frColumnOf(b, e.target) >= 0 && e.vars.some(v => frOverviewShown('ov-' + v))).forEach(function(e) {
      const box = boxes.find(x => x.signal === e.signal);
      if (box) box.edges.push(e);
      else boxes.push({ key: 'ext:' + band + ':' + e.signal, signal: e.signal, band, edges: [e] });
    });
    if (boxes.length) b.layers.unshift(boxes.map(x => x.key));
    frOverviewSignals = frOverviewSignals.concat(boxes);
  });
  const cycles = issues.filter(i => i.check === 6 && i.sheet === 'Relations');
  const node = function(code: string): string {
    const box = frOverviewSignals.find(s => s.key === code);
    if (box) {
      const info = model.externalSignals.find(s => frSame(s.name, box.signal));
      return `<div class="fr-ov-ext" data-node="${frAttr(code)}" title="${frAttr([box.signal + (info && info.address ? ' · ' + info.address : ''), (info && info.comment) || '', 'External signal, read by ' + box.edges.map(e => e.target).join(', ')].filter(Boolean).join('\n'))}">${esc(box.signal)}</div>`;
    }
    const flow = FR.findFlow(model, code) as GrafcetStudioFlowRelations.FlowDefinition;
    const inCycle = cycles.some(i => i.flows.some(f => frSame(f, code)));
    return `<button class="fr-ov-node${inCycle ? ' cycle' : ''}" data-flow="${frAttr(code)}" data-node="${frAttr(code)}" title="${frAttr(code + (flow.name ? ' ' + flow.name : '') + (flow.task ? '\n' + flow.task : '') + '\nClick to open ' + code)}">
        <span class="fr-ov-code${frCodeSize(code)}">${esc(code)}</span>
        ${flow.name && flow.name !== code ? `<span class="fr-ov-name">${esc(flow.name)}</span>` : ''}
        <span class="fr-ov-badges">${frBadges(FR.counts(FR.issuesFor(issues, code)))}</span></button>`;
  };
  const toggle = (key: string, v: FrVar, label: string, what: string) => {
    const on = frOverviewShown('ov-' + key);
    return `<button class="fr-key fr-ov-toggle fr-v-${v}${on ? '' : ' off'}" data-action="ov-toggle" data-var="${key}" aria-pressed="${on}" title="${on ? 'Hide' : 'Show'} ${what}">${label}</button>`;
  };
  const groupToggles = groups.map(function(g) {
    const on = groupShown(g.name);
    return `<button class="fr-ov-gtoggle${on ? '' : ' off'}" data-action="ov-group" data-group="${frAttr(g.name)}" aria-pressed="${on}" title="${on ? 'Hide' : 'Show'} the flows of ${frAttr(g.name || 'no group')} on this page">
        <span class="fr-ov-check">${on ? '✓' : ''}</span>${g.name ? esc(g.name) : '<i>No group</i>'}</button>`;
  }).join('');
  const shakes = frHandshakes.filter(h => visible(h.giver) && visible(h.taker)).length;
  const bands = frBands.map(function(b, i) {
    const shape = frBandArcs(b);
    return `<section class="fr-ov-band${b.name === null ? ' plain' : ''}${shape.over ? ' arcs-over' : ''}${shape.under ? ' arcs-under' : ''}" data-band="${i}">
        ${b.name === null ? '' : `<button class="fr-ov-band-name" data-action="group" data-group="${frAttr(b.name)}" title="Open the group's page">▦ ${b.name ? esc(b.name) : '<i>No group</i>'}<small>${b.count} flow${b.count === 1 ? '' : 's'}</small></button>`}
        <div class="fr-ov-cols">${b.layers.map((codes, c) => `<div class="fr-ov-col${frIsSignal(codes[0]) ? ' ext' : ''}"${c ? ` style="margin-left:${frColumnGap(b, c)}px"` : ''}>${codes.map(node).join('')}</div>`).join('')}</div>
      </section>`;
  }).join('');
  return `<div class="fr-title">${frBackHtml(model)}<span class="fr-title-text">◈ Whole machine</span>
      <span class="fr-title-name">${flows.length} flow${flows.length === 1 ? '' : 's'}${shakes ? ` · ${shakes} handshake${shakes === 1 ? '' : 's'}` : ''}${flows.length < model.flows.length ? ` · ${model.flows.length - flows.length} hidden` : ''}</span></div>
    <div class="fr-task">${groups.length ? 'Each group reads' : 'Read it'} left to right in the order flows start. ⇄ marks two flows that pass a part, with the steps where each waits.
      Point at a wire for its rows, at a flow to see only its wires; click a flow or ⇄ to open it.</div>
    <div class="fr-legend">${toggle('Start', 'Start', 'Start', 'Start wires')}${toggle('Interlock', 'Interlock', 'Interlock', 'Interlock wires')}${toggle('Wait', 'Wait', 'Wait', 'the other Wait wires')}${toggle('Handshake', 'Wait', '⇄ Handshake', 'handshakes')}${external.length ? `<button class="fr-key fr-ov-toggle fr-ov-key-ext${externalOn ? '' : ' off'}" data-action="ov-external" aria-pressed="${externalOn}" title="${externalOn ? 'Hide' : 'Show'} the signals from outside the flows (${external.length} wire${external.length === 1 ? '' : 's'})">External</button>` : ''}
      ${cycles.length ? '<span class="fr-key fr-ov-key-cycle">Wait cycle</span>' : ''}${groupToggles ? `<span class="fr-ov-sep"></span>${groupToggles}` : ''}</div>
    <div class="fr-ov" id="fr-ov">
      <svg class="fr-wires fr-ov-wires" id="fr-ov-wires" aria-hidden="true"></svg>
      ${bands ? `<div class="fr-ov-bands">${bands}</div>` : '<div class="fr-muted">Every group is hidden. Click a group above to show it.</div>'}
      <div id="fr-ov-marks"></div>
    </div>`;
}

const frColumnOf = (band: FrBand, code: string): number => band.layers.findIndex(l => l.indexOf(code) >= 0);
const frIsSignal = (key: string): boolean => frOverviewSignals.some(s => s.key === key);

/** Room before column c of a band: more where the steps of a handshake are written on the wire. */
function frColumnGap(band: FrBand, c: number): number {
  const between = !frOverviewShown('ov-handshake') ? [] : frHandshakes.filter(h => {
    const columns = [frColumnOf(band, h.giver), frColumnOf(band, h.taker)].sort((a, b) => a - b);
    return columns[0] === c - 1 && columns[1] === c;
  });
  const letters = Math.max(0, ...between.map(h => frHandshakeSteps(h).join('').length));
  return Math.max(58, letters ? 70 + Math.ceil(letters * 6.7) : 0);
}

/** Does a wire of this band pass over its boxes, or come back under them? The band then leaves room for it. */
function frBandArcs(band: FrBand): { over: boolean; under: boolean } {
  const spans = frOverviewEdges.filter(e => frColumnOf(band, e.source) >= 0 && frColumnOf(band, e.target) >= 0).map(e => frColumnOf(band, e.target) - frColumnOf(band, e.source))
    .concat(frOverviewSignals.reduce<number[]>((all, s) => all.concat(frColumnOf(band, s.key) < 0 ? [] : s.edges.map(e => frColumnOf(band, e.target))), []));
  return { over: spans.some(s => s > 1), under: spans.some(s => s < 0) };
}

interface FrBox { left: number; right: number; top: number; bottom: number; mid: number; center: number; }
type FrSide = 'l' | 'r' | 't' | 'b';
type FrPoint = [number, number];
interface FrNodeBox extends FrBox { band: number; column: number; first: boolean; last: boolean; }
/** One end of a wire on one side of a box; toward is where the far end lies along that side, at the place found for it. */
interface FrPort { side: FrSide; toward: number; at: number; }
interface FrWire {
  source: string; target: string;
  /** Colour: a Var, or 'cycle' for two flows of a wait cycle. */
  kind: string; multi: boolean;
  /** An arrow at each end: they wait on each other. */
  both: boolean;
  text: string[];
  handshake: FrHandshake | null;
}
interface FrRoutedWire extends FrWire { from: FrPort; to: FrPort; a: FrNodeBox; b: FrNodeBox; }

/** One wire per pair of flows for the ordinary rows, and one for each handshake. */
function frOverviewWires(issues: FrIssue[], drawn: (code: string) => boolean): FrWire[] {
  const cycles = issues.filter(i => i.check === 6 && i.sheet === 'Relations');
  const wires: FrWire[] = [];
  const pairs = new Map<string, FrWire>();
  frOverviewEdges.forEach(function(edge) {
    const vars = edge.vars.filter(v => frOverviewShown('ov-' + v));
    if (!vars.length || !drawn(edge.source) || !drawn(edge.target)) return;
    const text = [edge.source + ' → ' + edge.target].concat(edge.lines);
    const opposite = pairs.get(edge.target + '|' + edge.source);
    if (opposite) {
      opposite.both = true;
      opposite.multi = true;
      opposite.text = opposite.text.concat(text);
      if (opposite.kind !== 'cycle' && vars[0] === 'Start') opposite.kind = 'Start';
      return;
    }
    const cycle = cycles.some(i => i.flows.some(f => frSame(f, edge.source)) && i.flows.some(f => frSame(f, edge.target)));
    const wire: FrWire = { source: edge.source, target: edge.target, kind: cycle ? 'cycle' : vars[0], multi: vars.length > 1, both: false, text, handshake: null };
    pairs.set(edge.source + '|' + edge.target, wire);
    wires.push(wire);
  });
  frOverviewSignals.forEach(s => s.edges.forEach(function(e) {
    const vars = e.vars.filter(v => frOverviewShown('ov-' + v));
    if (vars.length) wires.push({ source: s.key, target: e.target, kind: vars[0], multi: vars.length > 1, both: false, text: [s.signal + ' → ' + e.target].concat(e.lines), handshake: null });
  }));
  if (frOverviewShown('ov-handshake')) frHandshakes.filter(h => drawn(h.giver) && drawn(h.taker)).forEach(function(h) {
    wires.push({
      source: h.giver, target: h.taker, kind: 'Wait', multi: false, both: true, handshake: h,
      text: [`Handshake ${h.giver} ⇄ ${h.taker}: ${h.giver}.${h.ready} = part ready, ${h.taker}.${h.taken} = part taken`, h.problems.length ? h.problems.length + ' to fix' : 'complete']
    });
  });
  return wires;
}

/** A line through the points with rounded corners. */
function frRoundedPath(points: FrPoint[]): string {
  const length = (a: FrPoint, b: FrPoint) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const towards = (a: FrPoint, b: FrPoint, r: number): FrPoint => { const l = length(a, b) || 1; return [a[0] + (b[0] - a[0]) * r / l, a[1] + (b[1] - a[1]) * r / l]; };
  let d = `M${points[0].join(',')}`;
  for (let i = 1; i < points.length - 1; i++) {
    const r = Math.min(8, length(points[i - 1], points[i]) / 2, length(points[i], points[i + 1]) / 2);
    d += ` L${towards(points[i], points[i - 1], r).join(',')} Q${points[i].join(',')} ${towards(points[i], points[i + 1], r).join(',')}`;
  }
  return d + ` L${points[points.length - 1].join(',')}`;
}

/**
 * Inside a band: an external signal = along the top of the band; next column = straight right to left; further columns = an arc over the boxes; same column = a loop on
 * the right; backwards = an arc under the boxes. Between bands: down (or up) into the lane between them, along it, and
 * in from the other side; past other bands the wire runs along the left edge.
 */
function frDrawOverview(): void {
  const host = document.getElementById('fr-ov');
  const svg = document.getElementById('fr-ov-wires');
  const marks = document.getElementById('fr-ov-marks');
  if (!host || !svg || !marks) return;
  const box = host.getBoundingClientRect();
  svg.setAttribute('width', String(host.scrollWidth));
  svg.setAttribute('height', String(host.scrollHeight));
  const measure = function(el: Element): FrBox {
    const r = el.getBoundingClientRect();
    return { left: r.left - box.left, right: r.right - box.left, top: r.top - box.top, bottom: r.bottom - box.top, mid: r.top - box.top + r.height / 2, center: r.left - box.left + r.width / 2 };
  };
  const bands = Array.from(host.querySelectorAll('[data-band]')).map(measure);
  const nodes = new Map<string, FrNodeBox>();
  frBands.forEach((band, b) => band.layers.forEach((codes, c) => codes.forEach(function(code, i) {
    const el = host.querySelector(`[data-node="${CSS.escape(code)}"]`);
    if (el) nodes.set(code, Object.assign(measure(el), { band: b, column: c, first: i === 0, last: i === codes.length - 1 }));
  })));
  const issues = frState && frState.message ? frState.message.issues || [] : [];

  // Which side each end leaves from.
  const ports = new Map<string, Array<{ port: FrPort; box: FrNodeBox }>>();
  const port = function(code: string, own: FrNodeBox, side: FrSide, far: FrNodeBox): FrPort {
    const result: FrPort = { side, toward: side === 'l' || side === 'r' ? far.mid : far.center, at: 0 };
    const key = code + '|' + side;
    ports.set(key, (ports.get(key) || []).concat([{ port: result, box: own }]));
    return result;
  };
  const wires: FrRoutedWire[] = frOverviewWires(issues, code => nodes.has(code)).map(function(w) {
    let a = nodes.get(w.source) as FrNodeBox, b = nodes.get(w.target) as FrNodeBox;
    if (a.band === b.band) {
      // Waiting both ways: drawn from the left one, so it stays a short wire.
      if (w.both && b.column < a.column) { w = Object.assign({}, w, { source: w.target, target: w.source }); [a, b] = [b, a]; }
      const span = b.column - a.column;
      const sides: [FrSide, FrSide] = span === 1 || frIsSignal(w.source) ? ['r', 'l'] : span > 1 ? ['t', 't'] : span === 0 ? ['r', 'r'] : ['b', 'b'];
      return Object.assign({}, w, { a, b, from: port(w.source, a, sides[0], b), to: port(w.target, b, sides[1], a) });
    }
    const down = b.band > a.band;
    const out: FrSide = (down ? a.last : a.first) ? (down ? 'b' : 't') : 'r';
    const into: FrSide = (down ? b.first : b.last) ? (down ? 't' : 'b') : 'l';
    return Object.assign({}, w, { a, b, from: port(w.source, a, out, b), to: port(w.target, b, into, a) });
  });
  // Ends on the same side of a box spread along it, ordered by where the other end is, so arrows never pile up.
  ports.forEach(function(list) {
    list.sort((x, y) => x.port.toward - y.port.toward).forEach(function(p, i) {
      const upright = p.port.side === 'l' || p.port.side === 'r';
      const low = upright ? p.box.top : p.box.left;
      p.port.at = low + ((upright ? p.box.bottom : p.box.right) - low) * (i + 1) / (list.length + 1);
    });
  });
  // One signal leaves from one point, however many flows read it.
  wires.filter(w => frIsSignal(w.source)).forEach(w => { w.from.at = w.a.mid; });
  // Lanes: gap g lies between band g and band g + 1; each wire has its own line in every gap it uses.
  const gaps = new Map<number, FrRoutedWire[]>();
  const gapsOf = (w: FrRoutedWire): [number, number] => w.b.band > w.a.band ? [w.a.band, w.b.band - 1] : [w.a.band - 1, w.b.band];
  const far: FrRoutedWire[] = [];
  wires.filter(w => w.a.band !== w.b.band).forEach(function(w) {
    const [g1, g2] = gapsOf(w);
    gaps.set(g1, (gaps.get(g1) || []).concat([w]));
    if (g2 !== g1) { gaps.set(g2, (gaps.get(g2) || []).concat([w])); far.push(w); }
  });
  const lane = function(w: FrRoutedWire, g: number): number {
    const list = gaps.get(g) || [];
    return bands[g].bottom + (bands[g + 1].top - bands[g].bottom) * (list.indexOf(w) + 1) / (list.length + 1);
  };
  /** An arc clears every box between its ends: 3/4 of the way to its control points is as far as it gets. */
  const arc = function(w: FrRoutedWire, over: boolean): number {
    const [low, high] = [Math.min(w.a.column, w.b.column), Math.max(w.a.column, w.b.column)];
    const between = Array.from(nodes.values()).filter(n => n.band === w.a.band && n.column >= low && n.column <= high);
    const start = over ? Math.min(w.a.top, w.b.top) : Math.max(w.a.bottom, w.b.bottom);
    const peak = over ? Math.min(...between.map(n => n.top)) - 14 : Math.max(...between.map(n => n.bottom)) + 14;
    return (peak - start / 4) * 4 / 3;
  };
  const route = function(w: FrRoutedWire): string {
    const { a, b } = w;
    const p = w.from.at, q = w.to.at;
    if (a.band !== b.band) {
      const down = b.band > a.band;
      const [g1, g2] = gapsOf(w);
      const y1 = lane(w, g1), y2 = lane(w, g2);
      const points: FrPoint[] = w.from.side === 'r' ? [[a.right, p], [a.right + 16, p], [a.right + 16, y1]] : [[p, down ? a.bottom : a.top], [p, y1]];
      if (g1 !== g2) {
        const x = Math.min(...bands.map(band => band.left)) - 12 - far.indexOf(w) * 8;
        points.push([x, y1], [x, y2]);
      }
      if (w.to.side === 'l') points.push([b.left - 16, y2], [b.left - 16, q], [b.left, q]);
      else points.push([q, y2], [q, down ? b.top : b.bottom]);
      return frRoundedPath(points);
    }
    const span = b.column - a.column;
    if (span > 1 && frIsSignal(w.source)) {
      // Up beside the signals, along over the flows and down just before the one that reads it: never through a box.
      const inBand = Array.from(nodes.values()).filter(n => n.band === a.band);
      const track = frOverviewSignals.filter(x => x.band === a.band).findIndex(x => x.key === w.source) % 3;
      const x1 = a.right + 12 + track * 6, x2 = b.left - 16, y = Math.min(...inBand.map(n => n.top)) - 12 - track * 7;
      return frRoundedPath([[a.right, p], [x1, p], [x1, y], [x2, y], [x2, q], [b.left, q]]);
    }
    if (span === 1) {
      const dx = (b.left - a.right) / 2;
      return `M${a.right},${p} C${a.right + dx},${p} ${b.left - dx},${q} ${b.left},${q}`;
    }
    if (span === 0) {
      const x = Math.max(a.right, b.right) + 34;
      return `M${a.right},${p} C${x},${p} ${x},${q} ${b.right},${q}`;
    }
    const y = arc(w, span > 1);
    return span > 1 ? `M${p},${a.top} C${p},${y} ${q},${y} ${q},${b.top}` : `M${p},${a.bottom} C${p},${y} ${q},${y} ${q},${b.bottom}`;
  };
  const arrow = (kind: string) => `<marker id="fr-arrow-${kind}" class="fr-ov-arrow fr-v-${kind}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10"
      markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z"/></marker>`;
  const ends = (w: FrWire) => `data-src="${frAttr(w.source)}" data-tgt="${frAttr(w.target)}"`;
  svg.innerHTML = `<defs>${GrafcetStudioFlowRelations.VARS.map(arrow).join('')}${arrow('cycle')}</defs>` + wires.map(function(w) {
    const d = route(w);
    return `<g class="fr-ov-link" ${ends(w)}><title>${esc(w.text.join('\n'))}</title><path class="fr-ov-hit" d="${d}"/>`
      + `<path class="fr-wire fr-ov-wire fr-v-${w.kind}${w.handshake ? ' handshake' : w.multi ? ' multi' : ''}" d="${d}" marker-end="url(#fr-arrow-${w.kind})"${w.both ? ` marker-start="url(#fr-arrow-${w.kind})"` : ''}/></g>`;
  }).join('');
  const lines = svg.querySelectorAll<SVGPathElement>('.fr-ov-wire');
  marks.innerHTML = wires.map(function(w, i) {
    if (!w.handshake) return '';
    const middle = lines[i].getPointAtLength(lines[i].getTotalLength() / 2);
    // Each step stands on the side of its flow: the one drawn further left, or higher, comes first.
    const [give, take] = frHandshakeSteps(w.handshake);
    const sourceFirst = w.a.band - w.b.band || w.a.column - w.b.column || w.a.top - w.b.top;
    const [first, second] = frSame(w.source, w.handshake.giver) === (sourceFirst <= 0) ? [give, take] : [take, give];
    return `<button class="fr-ov-mark${w.handshake.problems.length ? ' bad' : ''}" ${ends(w)} data-action="open-handshake" data-key="${frAttr(w.handshake.key)}" style="left:${middle.x}px;top:${middle.y}px"
      title="${frAttr(w.text.concat(['Click to open it']).join('\n'))}" aria-label="${frAttr('Handshake ' + w.handshake.giver + ' and ' + w.handshake.taker + (w.handshake.problems.length ? ', ' + w.handshake.problems.length + ' to fix' : ''))}">${first ? `<small>${first}</small>` : ''}⇄${second ? `<small>${second}</small>` : ''}</button>`;
  }).join('');
}

/** Pointing at a flow box dims every wire that does not touch it. */
function frOverviewHover(event: Event, on: boolean): void {
  const node = (event.target as HTMLElement).closest('[data-node]') as HTMLElement | null;
  const host = document.getElementById('fr-ov');
  if (!node || !host) return;
  const code = node.dataset.node || '';
  host.classList.toggle('focus', on);
  host.querySelectorAll<HTMLElement | SVGGElement>('.fr-ov-link, .fr-ov-mark').forEach(el => {
    el.classList.toggle('hot', on && (frSame(el.dataset.src || '', code) || frSame(el.dataset.tgt || '', code)));
  });
}
