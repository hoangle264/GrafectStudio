// File › Export draw.io (src/web/ts/editor/export-drawio.ts): buildDrawioXml / buildDrawioPagesXml / drawioScopeDiagrams, no DOM.
// Runs the built js with the real getParallelPortMetrics (graph-utils.js) and getStepActionsStatic (export.js).
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const load = rel => fs.readFileSync(path.join(repo, 'src/web/js', rel), 'utf8');

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const sb = { console, window: {} };
vm.createContext(sb);
vm.runInContext(`
  var SW = 160, SH = 48, TW = 70, TH = 8, PH = 8, ACT_W = 160;
  var PAR_PORT_INSET = 50, PAR_PORT_MIN_INSET = 8, PAR_PORT_MIN_USABLE = 16;
  var ACT_QUALIFIERS = ['N','S','R','P','P0','L','D','SD','DS','SL'];
`, sb);
['core/graph-utils.js', 'editor/export.js', 'editor/export-drawio.js'].forEach(f => vm.runInContext(load(f), sb, { filename: f }));

// ── tiny XML reading: well-formedness, cells, attributes, points ──
const ENTITY = /&(amp|lt|gt|quot|apos|#x[0-9a-fA-F]+|#[0-9]+);/g;
function wellFormed(xml) {
  const stack = [];
  let pos = 0;
  const tagRe = /<[^<>]*>/g;
  let m;
  const textOk = t => !/[<>]/.test(t) && !/&/.test(t.replace(ENTITY, ''));
  while ((m = tagRe.exec(xml))) {
    if (!textOk(xml.slice(pos, m.index))) throw new Error('bad text before ' + m[0].slice(0, 40));
    pos = m.index + m[0].length;
    const tag = /^<(\/?)([A-Za-z][\w]*)((?:\s+[A-Za-z][\w]*="[^"]*")*)\s*(\/?)>$/.exec(m[0]);
    if (!tag) throw new Error('bad tag ' + m[0].slice(0, 60));
    const [, close, name, attrs, self] = tag;
    const names = [...attrs.matchAll(/([A-Za-z][\w]*)="([^"]*)"/g)];
    names.forEach(([, , v]) => { if (!textOk(v)) throw new Error('bad attribute value ' + v); });
    if (new Set(names.map(n => n[1])).size !== names.length) throw new Error('duplicate attribute in ' + name);
    if (close) { if (stack.pop() !== name) throw new Error('mismatched </' + name + '>'); }
    else if (!self) stack.push(name);
  }
  if (xml.slice(pos).trim()) throw new Error('text after root');
  if (stack.length) throw new Error('unclosed ' + stack.join(','));
  return true;
}
const unesc = v => v.replace(ENTITY, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e] || (e[1] === 'x' ? String.fromCodePoint(parseInt(e.slice(2), 16)) : String.fromCodePoint(+e.slice(1)))));
// A cell with a link sits in <UserObject label link id>; its attributes are merged in (label → value, wrapped: true).
function cells(xml) {
  return [...xml.matchAll(/(?:<UserObject ([^>]*)>)?<mxCell ([^>]*?)\s*(?:\/>|>([\s\S]*?)<\/mxCell>)/g)].map(([, wrap, attrs, body]) => {
    const c = {};
    for (const [, k, v] of attrs.matchAll(/([\w]+)="([^"]*)"/g)) c[k] = unesc(v);
    if (wrap) {
      for (const [, k, v] of wrap.matchAll(/([\w]+)="([^"]*)"/g)) c[k === 'label' ? 'value' : k] = unesc(v);
      c.wrapped = true;
    }
    const geo = /<mxGeometry ([^>]*?)\s*\/?>/.exec(body || '');
    c.geo = {};
    if (geo) for (const [, k, v] of geo[1].matchAll(/([\w]+)="([^"]*)"/g)) c.geo[k] = isNaN(+v) ? v : +v;
    c.points = [...(body || '').matchAll(/<mxPoint x="([^"]*)" y="([^"]*)"/g)].map(([, x, y]) => ({ x: +x, y: +y }));
    return c;
  });
}
const byId = (cs, id) => cs.find(c => c.id === id);
const pts = c => c.points.map(p => p.x + ',' + p.y).join(' ');

// ── a diagram with an initial step, an OR divergence, a macro step, two loops back and an AND split ──
const conn = (id, from, to, fromPort = 'bottom', toPort = 'top') => ({ id, from, fromPort, to, toPort });
const state = () => ({
  steps: [
    { id: 'S1', number: 1, x: 100, y: 0, label: 'Init', initial: true, kind: 'normal', actions: [] },
    { id: 'S2', number: 2, x: 100, y: 140, label: 'Clamp <A>', kind: 'normal', actions: [
      { qualifier: 'N', variable: 'Y1', timeMs: 0 },
      { qualifier: 'P', variable: 'Cnt', value: 'Cnt + 1', timeMs: 0 },
      { qualifier: 'D', variable: 'Y2', time: 'T#2S', timeMs: 2000 }] },
    { id: 'S3', number: 3, x: 0, y: 300, label: 'Macro Step', kind: 'macro', macroFlowId: 'd2', actions: [] },
    { id: 'S4', number: 4, x: 200, y: 300, label: '', kind: 'normal', actions: [] },
    { id: 'S5', number: 5, x: -30, y: 560, label: '', kind: 'normal', actions: [] },
    { id: 'S6', number: 6, x: 270, y: 560, label: '', kind: 'normal', actions: [] }
  ],
  transitions: [
    { id: 'T1', x: 145, y: 80, condition: 'Start' },
    { id: 'T2', x: 45, y: 240, condition: 'A & B < C' },
    { id: 'T3', x: 245, y: 240, condition: 'NOT A' },
    { id: 'T4', x: 45, y: 400, condition: 'Done' },
    { id: 'T5', x: 245, y: 400, condition: 'Abort' },
    { id: 'T7', x: 165, y: 440, condition: 'Go' }
  ],
  parallels: [{ id: 'P1', type: 'split', x: 0, y: 500, width: 400, ports: 2 }],
  connections: [
    conn('C1', 'S1', 'T1'), conn('C2', 'T1', 'S2'), conn('C3', 'S2', 'T2'), conn('C4', 'S2', 'T3'),
    conn('C5', 'T2', 'S3'), conn('C6', 'T3', 'S4'), conn('C7', 'S3', 'T4'), conn('C8', 'S4', 'T5'),
    conn('C9', 'T4', 'S1'), conn('C10', 'T5', 'S1'),
    conn('C11', 'T7', 'P1'), conn('C12', 'P1', 'S5', 'bottom-0'), conn('C13', 'P1', 'S6', 'bottom-1'),
    conn('C14', 'S6', 'GONE')
  ]
});
const xml = sb.buildDrawioXml(state(), 'Flow "A" & <B>', { diagramId: 'diag-1' });
const cs = cells(xml);
// Everything is moved so the diagram starts at the margin; read the shift back from S1 (canvas 100,0).
const DX = byId(cs, 'S1').geo.x - 100, DY = byId(cs, 'S1').geo.y - 0;
const at = list => list.map(([x, y]) => (x + DX) + ',' + (y + DY)).join(' ');

run('well-formed XML with the two root cells, the page named after the diagram', () => {
  wellFormed(xml);
  const d = /<diagram id="([^"]*)" name="([^"]*)"/.exec(xml);
  return [byId(cs, '0') ? 'cell0' : '-', byId(cs, '1').parent, d[1], unesc(d[2])].join(' | ');
}, 'OK cell0 | 0 | diag-1 | Flow "A" & <B>');

run('cells: steps + transitions + parallels + action boxes + connections (dangling C14 left out) + 2', () => {
  const s = state();
  const expected = s.steps.length + s.transitions.length + s.parallels.length + 1 + (s.connections.length - 1) + 2;
  return cs.length + ' of ' + expected + ', ids unique=' + (new Set(cs.map(c => c.id)).size === cs.length) + ', C14=' + !!byId(cs, 'C14');
}, 'OK 29 of 29, ids unique=true, C14=false');

run('initial step is double, macro step is shape=process, plain step neither', () => {
  const st = id => byId(cs, id).style;
  return [/double=1/.test(st('S1')), /shape=process/.test(st('S3')), /double=1|shape=/.test(st('S4'))].join(' ');
}, 'OK true true false');

run('step value: number on two digits, label HTML-escaped inside the html label', () => {
  return byId(cs, 'S2').value + ' | ' + byId(cs, 'S4').value;
}, 'OK <b>02</b>&nbsp;&nbsp;Clamp &lt;A&gt; | <b>04</b>');

run('transition condition with & and < is escaped in the file and reads back as typed', () => {
  return /value="A &amp; B &lt; C"/.test(xml) + ' | ' + byId(cs, 'T2').value + ' | ' + /html=1/.test(byId(cs, 'T2').style);
}, 'OK true | A & B < C | false');

run('action box: child of its step at (SW, 0), height max(SH, n*15+12), qualifier as on the canvas', () => {
  const a = byId(cs, 'A_S2');
  return [a.parent, a.geo.x, a.geo.y, a.geo.width, a.geo.height, a.value].join(' | ');
}, 'OK S2 | 160 | 0 | 160 | 57 | N Y1<br>↑ Cnt := Cnt + 1<br>D Y2 T#2S');

run('straight link: no waypoints, pinned bottom → top', () => {
  const c = byId(cs, 'C1');
  return [pts(c) || 'none', /exitX=0.5;exitY=1;/.test(c.style), /entryX=0.5;entryY=0;/.test(c.style), /endArrow=none/.test(c.style), c.source + '>' + c.target].join(' | ');
}, 'OK none | true | true | true | S1>T1');

run('OR divergence: two bends at mid height, as buildConnEl (S2 bottom y188, T2 top leg y230 → my 209)', () => {
  return pts(byId(cs, 'C3')) === at([[180, 209], [80, 209]]) && pts(byId(cs, 'C4')) === at([[180, 209], [280, 209]]);
}, 'OK true');

run('loop back up, target to the right: side line at min - 70, arrow at the end', () => {
  const c = byId(cs, 'C9');   // T4 cx 80 → S1 cx 180: ox = 80 - 70 = 10; T4 leg ends at y 418
  return (pts(c) === at([[80, 418], [10, 418], [10, 0]])) + ' | ' + /endArrow=classic/.test(c.style);
}, 'OK true | true');

run('loop back up, target to the left: side line at max + 70', () => {
  return pts(byId(cs, 'C10')) === at([[280, 418], [350, 418], [350, 0]]);
}, 'OK true');

run('parallel bar: kept, two lines PH*1.25 apart, branch ports where the canvas puts them', () => {
  const p = byId(cs, 'P1');
  const exit = id => /exitX=([\d.]+);exitY=([\d.]+);/.exec(byId(cs, id).style).slice(1).join(',');
  return [/partialRectangle/.test(p.style), p.geo.width, p.geo.height, exit('C12'), exit('C13'), pts(byId(cs, 'C12')) || 'none'].join(' | ');
}, 'OK true | 400 | 10 | 0.125,1 | 0.875,1 | none');

run('edges come before the boxes (drawn under them)', () => {
  const firstVertex = cs.findIndex(c => c.vertex === '1'), lastEdge = cs.map(c => c.edge).lastIndexOf('1');
  return lastEdge < firstVertex;
}, 'OK true');

run('Numeric flow: the step number text comes from the option', () => {
  const x = sb.buildDrawioXml(state(), 'F', { stepNumberText: s => String(s.number * 10) });
  return byId(cells(x), 'S3').value;
}, 'OK <b>30</b>&nbsp;&nbsp;Macro Step');

run('app ids "0"/"1" do not collide with the root cells; edges follow the renamed ids', () => {
  const x = sb.buildDrawioXml({
    steps: [{ id: '1', number: 1, x: 0, y: 0, actions: [] }, { id: '0', number: 2, x: 0, y: 140, actions: [] }],
    transitions: [{ id: 'T1', x: 45, y: 80, condition: 'c' }],
    connections: [conn('C1', '1', 'T1'), conn('C2', 'T1', '0')]
  }, 'F');
  wellFormed(x);
  const c = cells(x);
  return c.map(k => k.id).join(',') + ' | ' + byId(c, 'C1').source + ' ' + byId(c, 'C2').target;
}, 'OK 0,1,C1,C2,1_2,0_2,T1 | 1_2 0_2');

run('empty diagram: valid file with only the root cells', () => {
  const x = sb.buildDrawioXml({ steps: [], transitions: [], connections: [] }, 'Empty');
  wellFormed(x);
  return cells(x).length;
}, 'OK 2');

run('newlines and control characters in text stay valid XML', () => {
  const x = sb.buildDrawioXml({ steps: [], transitions: [{ id: 'T1', x: 0, y: 0, condition: 'A\nB\u0001' }], connections: [] }, 'F');
  wellFormed(x);
  return JSON.stringify(byId(cells(x), 'T1').value);
}, 'OK "A\\nB"');

// ── GĐ2: bar labels, several pages, macro step links, scope ──
run('parallel bars carry AND-SPLIT / AND-JOIN, above the bar on the left like the canvas', () => {
  const x = sb.buildDrawioXml({ steps: [], transitions: [], connections: [],
    parallels: [{ id: 'P1', type: 'split', x: 0, y: 0, width: 200, ports: 2 }, { id: 'P2', type: 'join', x: 0, y: 100, width: 200, ports: 2 }] }, 'F');
  const c = cells(x);
  return byId(c, 'P1').value + ' ' + byId(c, 'P2').value + ' | ' + /verticalLabelPosition=top;align=left;/.test(byId(c, 'P1').style);
}, 'OK AND-SPLIT AND-JOIN | true');

// Main calls SubA (in the file) and SubX (not in the file); SubA is numeric.
const pageState = (macro) => ({
  steps: [
    { id: 'S1', number: 1, x: 0, y: 0, initial: true, actions: [] },
    ...macro.map(([id, target], i) => ({ id, number: 2 + i, x: 0, y: 140 * (i + 1), label: 'Call', kind: 'macro', macroFlowId: target, actions: [] }))
  ],
  transitions: [], connections: []
});
const pagesXml = sb.buildDrawioPagesXml([
  { id: 'd-main', name: 'Unit1 / Main', state: pageState([['S2', 'd-sub-a'], ['S3', 'd-sub-x'], ['S4', null]]) },
  { id: 'd-sub-a', name: 'Unit1 / SubA', state: pageState([]), stepNumberText: s => String(s.number * 10) }
]);
const pageCells = xml => [...xml.matchAll(/<diagram id="([^"]*)" name="([^"]*)">([\s\S]*?)<\/diagram>/g)].map(([, id, name, body]) => ({ id, name: unesc(name), cells: cells(body) }));

run('several diagrams: one well-formed file, one <diagram> page each, in the given order', () => {
  wellFormed(pagesXml);
  const pg = pageCells(pagesXml);
  return pg.map(p => p.id + '=' + p.name + '(' + p.cells.length + ')').join(' ') + ' | pages=' + /<mxfile [^>]*pages="(\d+)"/.exec(pagesXml)[1];
}, 'OK d-main=Unit1 / Main(6) d-sub-a=Unit1 / SubA(3) | pages=2');

run('macro step links to the page of its flow when that page is in the file, else no link', () => {
  const main = pageCells(pagesXml)[0].cells;
  const s = id => byId(main, id);
  return [s('S2').wrapped + ' ' + s('S2').link, s('S2').value, !!s('S3').wrapped, !!s('S4').wrapped, /shape=process/.test(s('S2').style)].join(' | ');
}, 'OK true data:page/id,d-sub-a | <b>02</b>&nbsp;&nbsp;Call | false | false | true');

run('step numbers per page: numeric page uses its own numbering, the other keeps two digits', () => {
  const pg = pageCells(pagesXml);
  return byId(pg[0].cells, 'S1').value + ' ' + byId(pg[1].cells, 'S1').value;
}, 'OK <b>01</b> <b>10</b>');

run('single-diagram export: a macro step has no link (its flow is not in the file)', () => {
  return /UserObject|link=/.test(sb.buildDrawioXml(pageState([['S2', 'd-sub-a']]), 'Main', { diagramId: 'd-main' }));
}, 'OK false');

// Tree: U1 (folder F1 holds b; a at the root, c in a folder that no longer exists → root), U2 (d), unassigned e.
const diags = [
  { id: 'e', name: 'E' }, { id: 'a', name: 'A', unitId: 'U1' }, { id: 'd', name: 'D', unitId: 'U2' },
  { id: 'b', name: 'B', unitId: 'U1', folderId: 'F1' }, { id: 'c', name: 'C', unitId: 'U1', folderId: 'gone' },
  { id: 'f', name: 'F', unitId: 'U-missing' }
];
const units = [{ id: 'U1', name: 'Unit1', folders: [{ id: 'F1', name: 'Folder' }] }, { id: 'U2', name: 'Unit2' }];
const scope = (...a) => sb.drawioScopeDiagrams(diags, units, ...a).map(d => d.id).join(',');

run('scope: diagram / unit / project, in tree order (folders first, then unit root, then the rest)', () => {
  return [scope('diagram', 'd'), scope('unit', 'a', 'U1'), scope('unit', 'd', 'U2'), scope('project', 'a')].join(' | ');
}, 'OK d | b,a,c | d | b,a,c,d,e,f');
