// Flow timeline (docs/DESIGN_PLC_MONITOR.md): what is recorded, lost connections, too long, lanes of AND branches.
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/editor/flow-timeline.js'), 'utf8') + '\nthis.T = GrafcetStudioFlowTimeline;', sandbox);
const T = sandbox.T;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};
const text = (t, id = 'f') => (t.tracks[id] ? t.tracks[id].segments : [])
  .map(s => s.stepId + ':' + s.from + '-' + (s.to === null ? '' : s.to) + (s.cut ? '*' : '')).join(' ');
const started = (at = 1000) => { const t = T.create(); T.connected(t, at); return t; };

run('steps follow each other; the first one may have run before the connection',
  () => { const t = started(); T.record(t, 'f', ['s1'], 1100); T.record(t, 'f', ['s2'], 1500); T.record(t, 'f', ['s2'], 1600); T.record(t, 'f', ['s3'], 1700); return text(t); },
  'OK s1:1100-1500* s2:1500-1700 s3:1700-');
run('AND branches run side by side, each with its own end',
  () => { const t = started(); T.record(t, 'f', [], 1000); T.record(t, 'f', ['a', 'b'], 1100); T.record(t, 'f', ['b', 'c'], 1300); T.record(t, 'f', ['d'], 1500); return text(t); },
  'OK a:1100-1300 b:1100-1500 c:1300-1500 d:1500-');
run('nothing is recorded before connecting; a value sampled before the last one or before connecting does not go back',
  () => { const t = T.create(); T.record(t, 'f', ['x'], 500); T.connected(t, 1000); T.record(t, 'f', ['a'], 900); T.record(t, 'f', ['b'], 1400); T.record(t, 'f', ['c'], 1300); return text(t); },
  'OK a:1000-1400* b:1400-1400 c:1400-');
run('lost connection: running steps are cut, values meanwhile ignored, the gap ends at the reconnect',
  () => { const t = started(); T.record(t, 'f', [], 1000); T.record(t, 'f', ['a'], 1200); T.lost(t, 2000); T.lost(t, 2100); T.record(t, 'f', ['b'], 2500); T.connected(t, 3000); T.record(t, 'f', ['a'], 2900);
    return text(t) + ' | ' + JSON.stringify(t.gaps); },
  'OK a:1200-2000* a:3000-* | [{"from":2000,"to":3000}]');
run('a flow that cannot be read has no segment meanwhile',
  () => { const t = started(); T.record(t, 'f', ['a'], 1000); T.record(t, 'f', null, 1500); T.record(t, 'f', ['a'], 1800); return text(t); },
  'OK a:1000-1500* a:1800-*');
run('forget: what ended before goes, what still runs or reaches over stays',
  () => { const t = started(); T.record(t, 'f', ['a'], 1000); T.record(t, 'f', ['b'], 2000); T.record(t, 'f', ['c'], 5000); T.forget(t, 3000); return t.start + ' ' + text(t); },
  'OK 3000 b:2000-5000 c:5000-');
run('segments in view, and too long only past the limit',
  () => { const t = started(); T.record(t, 'f', ['a'], 1000); T.record(t, 'f', ['b'], 2000); T.record(t, 'f', ['c'], 5000);
    const track = t.tracks.f, late = (i, now) => String(T.lateFrom(track.segments[i], 2000, now));
    return T.segmentsIn(track, 2500, 4000, 9000).map(s => s.stepId).join() + ' ' + [late(0, 9000), late(1, 9000), late(2, 7000), late(2, 7001)].join(); },
  'OK b null,4000,null,7000');

const steps = list => list.map(([id, x]) => ({ id, x }));
const links = list => list.map(pair => { const [from, to] = pair.split('>'); return { from, to }; });
const lanes = l => Object.keys(l).sort().map(id => id + '=' + l[id].top + '+' + l[id].height).join(' ');
run('lanes: branches of an AND-split from left to right, steps outside take the whole row',
  () => lanes(T.stepLanes(steps([['s1', 0], ['a', 300], ['a2', 300], ['b', 0], ['e', 0]]),
    links(['s1>t', 't>P', 'P>a', 'P>b', 'a>ta', 'ta>a2', 'a2>J', 'b>J', 'J>t2', 't2>e', 'e>t3', 't3>s1']),
    [{ id: 'P', type: 'split', x: 0 }, { id: 'J', type: 'join', x: 0 }])),
  'OK a=0.5+0.5 a2=0.5+0.5 b=0+0.5');
run('lanes: a split inside a branch divides that branch only',
  () => lanes(T.stepLanes(steps([['a', 0], ['b', 100], ['c', 200], ['d', 300], ['z', 0]]),
    links(['P>a', 'P>b', 'b>t', 't>Q', 'Q>c', 'Q>d', 'c>K', 'd>K', 'K>J', 'a>J', 'J>z']),
    [{ id: 'P', type: 'split', x: 0 }, { id: 'Q', type: 'split', x: 0 }, { id: 'K', type: 'join', x: 0 }, { id: 'J', type: 'join', x: 0 }])),
  'OK a=0+0.5 b=0.5+0.5 c=0.5+0.25 d=0.75+0.25');
run('lanes: a split without its join does not put the steps after it beside each other',
  () => lanes(T.stepLanes(steps([['a', 0], ['b', 100], ['z', 0]]), links(['P>a', 'P>b', 'a>z', 'b>z', 'z>P']), [{ id: 'P', type: 'split', x: 0 }])),
  'OK a=0+0.5 b=0.5+0.5');
run('time axis: labels stay apart', () => [30000, 60000, 300000, 3600000].map(s => T.tickStepMs(s, 1100, 100) / 1000).join(), 'OK 5,10,30,600');

// ---- Recording from the host's messages (plc-monitor-ui.ts, flow-timeline-ui.ts) ----
function page(settings) {
  const ui = { console, Date: { now: () => ui.clock }, clock: 1000, document: { readyState: 'complete', getElementById: () => null, querySelectorAll: () => [] },
    window: { setTimeout }, activeDiagramId: null, state: { steps: [] }, esc: String, esc2: String, saveProject() {}, selIds: new Set(),
    project: { id: 'p1', units: [{ id: 'u1', name: 'U1' }, { id: 'u2', name: 'U2' }], plcMonitor: settings,
      diagrams: [{ id: 'd2', name: 'B', unitId: 'u2' }, { id: 'd1', name: 'A', unitId: 'u1' }] } };
  ui.loadDiagramData = id => ({ state: { steps: [1, 2, 3].map(n => ({ id: id + 's' + n, number: n, initial: n === 1 })) } });
  vm.createContext(ui);
  for (const file of ['plc-monitor', 'flow-status', 'flow-timeline', 'plc-monitor-ui', 'flow-status-ui', 'flow-timeline-ui']) {
    vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/editor/' + file + '.js'), 'utf8'), ui);
  }
  ui.window.GrafcetStudio = { codegenPayload: { isExcludedFromCodegen: () => false } };
  ui.watches = ['d1', 'd2'].map(id => ({ diagramId: id, name: id, mode: 'word', show: 'active', signature: '', reason: '',
    steps: [1, 2, 3].map(n => ({ stepId: id + 's' + n, number: n, kind: 'bit', tag: id + '.ActiveWord', bit: n - 1 })) }));
  vm.runInContext("pm.active = true; pm.plan = { diagrams: watches, tags: [] }; pmRefresh = () => {};", ui);
  return { ui, get: text => vm.runInContext(text, ui), data: () => vm.runInContext('tl.data', ui) };
}
const status = state => ({ kind: 'status', state, message: '', securityMode: 'None', certificate: null });
const values = list => ({ kind: 'values', values: list.map(([tag, value, time]) => ({ tag, value, good: value !== null, error: value === null ? 'bad' : '', time })) });
run('every change in one message is recorded at its own time, and the reading ends at the last one',
  () => { const p = page();
    p.ui.receivePlcMonitor(status('connected'));
    p.ui.receivePlcMonitor(values([['d1.ActiveWord', 1, 1100], ['d2.ActiveWord', 6, 1150], ['d1.ActiveWord', 2, 1200], ['d1.ActiveWord', 4, 1300]]));
    return [text(p.data(), 'd1'), text(p.data(), 'd2'), p.get("pm.readings['d1.ActiveWord'].value")].join(' | '); },
  'OK d1s1:1100-1200* d1s2:1200-1300 d1s3:1300- | d2s2:1150-* d2s3:1150-* | 4');
run('lost and connected again, then another project: what was recorded is cut, then gone',
  () => { const p = page();
    p.ui.receivePlcMonitor(status('connected'));
    p.ui.receivePlcMonitor(values([['d1.ActiveWord', 1, 1100]]));
    p.ui.clock = 2000; p.ui.receivePlcMonitor(status('reconnecting'));
    p.ui.clock = 3000; p.ui.receivePlcMonitor(status('connected'));
    p.ui.receivePlcMonitor(values([['d1.ActiveWord', 1, 3100], ['d1.ActiveWord', null, 3200]]));
    const before = text(p.data(), 'd1');
    p.ui.project = Object.assign({}, p.ui.project, { id: 'p2' });
    p.get('flowTimelineRecorder()');
    return before + ' | ' + text(p.data(), 'd1') + ' ' + p.data().start; },
  'OK d1s1:1100-2000* d1s1:3100-3200* |  3000');
run('turned off: nothing is recorded; turned on again: a gap, then the steps that stand, without waiting for a change',
  () => { const p = page(), stored = {};
    p.ui.localStorage = { getItem: k => stored[k] || null, setItem: (k, v) => { stored[k] = v; } };
    const turn = off => { stored['gf2-flow-timeline-collapsed'] = off ? '1' : '0'; p.get('tlSyncRecording()'); };
    p.ui.receivePlcMonitor(status('connected'));
    p.ui.receivePlcMonitor(values([['d1.ActiveWord', 1, 1100]]));
    p.ui.clock = 2000; turn(true);
    p.ui.receivePlcMonitor(values([['d1.ActiveWord', 2, 2100], ['d1.ActiveWord', 4, 2200]]));
    p.ui.clock = 3000; turn(false);
    return text(p.data(), 'd1') + ' | ' + JSON.stringify(p.data().gaps); },
  'OK d1s1:1100-2000* d1s3:3000-* | [{"from":2000,"to":3000}]');
run('off when connecting: nothing is recorded until it is turned on',
  () => { const p = page(), stored = { 'gf2-flow-timeline-collapsed': '1' };
    p.ui.localStorage = { getItem: k => stored[k] || null, setItem() {} };
    p.ui.receivePlcMonitor(status('connected'));
    p.ui.receivePlcMonitor(values([['d1.ActiveWord', 1, 1100]]));
    return p.data().start + ' ' + Object.keys(p.data().tracks).length; }, 'OK 0 0');
run('Done chosen: the recording starts again with the done bits; the active ones no longer count',
  () => { const p = page();
    p.ui.toast = () => {};
    p.ui.project.diagrams.forEach(d => { d.addressMode = 'word'; });
    Object.assign(p.ui.window.GrafcetStudio.codegenPayload, { flowVariable: (_, d) => d.id,
      resolveStepAddress: (step, d) => ({ execAddress: d.id + '.ActiveWord.' + (step.number - 1), doneAddress: d.id + '.CompleteWord.' + (step.number - 1) }) });
    p.ui.receivePlcMonitor(status('connected'));
    p.ui.receivePlcMonitor(values([['d1.ActiveWord', 2, 1100]]));
    const before = text(p.data(), 'd1');
    // The open diagram still has its watch of the active bits.
    p.get("pm.openWatch = watches[0]");
    p.ui.clock = 2000; p.ui.pmSetShow('done');
    p.ui.receivePlcMonitor(values([['d1.CompleteWord', 1, 2100], ['d1.ActiveWord', 4, 2150], ['d1.CompleteWord', 2, 2200], ['d1.CompleteWord', 4, 2300]]));
    return before + ' | ' + text(p.data(), 'd1') + ' | ' + p.get('tlFlows().map(d => d.show).join()'); },
  'OK d1s2:1100-* | d1s1:2100-2200* d1s2:2200-2300 d1s3:2300- | done,done');
run('flows shown: the chosen ones in project order; never chosen: those of the open unit',
  () => { const ids = p => p.get('tlFlows().map(d => d.diagramId).join()');
    const open = page(); open.ui.activeDiagramId = 'd1'; open.ui.state = open.ui.loadDiagramData('d1').state;
    return [ids(page()), ids(open), ids(page({ timelineFlows: ['d2', 'gone'] })), ids(page({ timelineFlows: [] }))].join(' | '); },
  'OK d1,d2 | d1 | d2 | ');
run('waiting steps: the initial one unless set to normal, others when set to thin',
  () => [page(), page({ thinSteps: { d1: { d1s1: false, d1s3: true } } })].map(p => p.get("fsWaitingIds('d1').join()")).join(' | '), 'OK d1s1 | d1s3');
