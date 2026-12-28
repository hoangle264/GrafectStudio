// Step items of the Monitoring tab (monitor-live-ui.ts): they follow "Hiện step" (Active / Done) like the diagram, and
// "Đang chờ" knows the constants of the project. Real UI code; only the page around it is played here.
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console, window: {}, document: { getElementById: () => null } };
vm.createContext(sandbox);
const load = file => vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/editor', file + '.js'), 'utf8'), sandbox);
['plc-monitor', 'flow-status', 'flow-status-ui', 'monitor-screen', 'monitor-live'].forEach(load);
vm.runInContext(`
  const MONITOR_TAB_ID = 'monitor', openTabs = [{ id: MONITOR_TAB_ID }], activeDiagramId = 'f';
  const steps = [{ id: 'a', number: 1, label: 'Home' }, { id: 'b', number: 2, label: 'Kẹp' }];
  const project = { diagrams: [{ id: 'f', name: 'Auto', addressMode: 'word' }], monitorScreens: [{}] };
  const pm = { active: true, readings: {}, watched: new Set() }, mon = { screenId: 's', selected: '' };
  const MON = { textOf: (item, key) => item[key] };
  const monScreen = () => ({ items: [{ id: 'i', type: 'step', flowId: 'f' }] });
  const settings = { show: 'active' }, pmSettings = () => settings, pmStepsOf = () => steps;
  const pmApi = () => ({
    isExcludedFromCodegen: () => false, flowVariable: () => ({}), flowMemberTag: (flow, member) => 'F.' + member, resolveStepValue: s => s.number * 10,
    resolveStepAddress: s => ({ execAddress: 'F.ActiveWord.' + (s.number - 1), doneAddress: 'F.CompleteWord.' + (s.number - 1) })
  });
`, sandbox);
load('monitor-live-ui');
vm.runInContext(`
  fs.library = {};
  fs.waits.f = {
    builtAt: Infinity, constants: new Map([['c_max', 5]]), variables: [{ label: 'Count', address: 'DM1' }],
    byStep: { a: { done: [], ways: [] }, b: { done: [], ways: [{ transitionId: 't', fromStepIds: ['b'], condition: 'CMP(Count, C_MAX, >=)' }] } }
  };
  this.show = value => { settings.show = value; };
  this.mode = value => { project.diagrams[0].addressMode = value; };
  this.reset = () => { ml.flows.clear(); ml.clocks = {}; };
  this.tags = () => mlTags().sort().join();
  this.read = (values, now) => {
    pm.readings = {};
    Object.keys(values).forEach(tag => { pm.readings[tag] = { value: values[tag], good: true }; });
    mlBindFlows();
    mlEvaluate(now);
    const { step, waiting } = mlFlowText('f', now);
    return step + ' / ' + waiting;
  };
`, sandbox);
const { show, mode, reset, tags, read } = sandbox;

const run = (name, fn, expect) => {
  let got;
  reset();
  show('active');
  mode('word');
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};
const both = (active, done, count = 3) => ({ 'F.ActiveWord': active, 'F.CompleteWord': done, DM1: count });

run('Active: the running step, not the done one', () => read(both(2, 1), 0), 'OK S2 Kẹp · ≥ 0,0 s / Count >= C_MAX');
run('Done: the done step, its time and what it waits for', () => { show('done'); read(both(0, 0), 0); read(both(0, 2), 1000); return read(both(0, 2), 3000); }, 'OK S2 Kẹp · 2,0 s / Count >= C_MAX');
run('no step: said for the state shown', () => { const a = read(both(0, 2), 0); show('done'); return a + ' ; ' + read(both(2, 0), 0); },
  'OK không có step nào chạy / – ; chưa có step nào xong / –');
run('a change of "Hiện step" starts the time again', () => { read(both(2, 2), 0); show('done'); return read(both(2, 2), 9000); }, 'OK S2 Kẹp · ≥ 0,0 s / Count >= C_MAX');
run('the same "Hiện step" keeps the time when the watch list is sent again', () => { read(both(2, 0), 0); tags(); return read(both(2, 0), 9000); }, 'OK S2 Kẹp · ≥ 9,0 s / Count >= C_MAX');
run('Numeric has no Done: the running step', () => { show('done'); mode('numeric'); return read({ 'F.StepNo': 20, DM1: 3 }, 0) + ' ; ' + read({ 'F.StepNo': 0, DM1: 3 }, 0); },
  'OK S2 Kẹp · ≥ 0,0 s / Count >= C_MAX ; không có step nào chạy / –');
run('constant: known, so the condition can be met', () => read(both(2, 0, 5), 0), 'OK S2 Kẹp · ≥ 0,0 s / đủ điều kiện, step chưa chuyển');
run('tags: those of the state shown, never the name of a constant', () => { const a = tags(); show('done'); return a + ' ; ' + tags(); }, 'OK DM1,F.ActiveWord ; DM1,F.CompleteWord');
