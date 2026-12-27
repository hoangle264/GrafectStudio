// Full localStorage (store-persistence.ts): a write that does not fit stays in memory and is what the app reads back,
// so switching tabs and Export Project keep the latest flow; it is written as soon as there is room.
const fs = require('fs'), vm = require('vm'), path = require('path');
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const repo = path.resolve(__dirname, '..', '..');

/** localStorage with a limit in characters, like the browser's. */
function makeStorage(limit) {
  const items = new Map();
  return {
    limit, items,
    get length() { return items.size; },
    key: i => Array.from(items.keys())[i] ?? null,
    getItem: key => items.has(key) ? items.get(key) : null,
    removeItem: key => { items.delete(key); },
    setItem(key, value) {
      let used = key.length + value.length;
      items.forEach((v, k) => { if (k !== key) used += k.length + v.length; });
      if (used > this.limit) throw new Error('QuotaExceededError');
      items.set(key, value);
    }
  };
}
function load(limit) {
  const localStorage = makeStorage(limit);
  const sandbox = { console, localStorage };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/core/store-persistence.js'), 'utf8') + '\nthis.P = GrafcetStudioStorePersistence;', sandbox);
  return { P: sandbox.P, localStorage };
}
const flow = text => ({ state: { steps: [{ label: text }] }, nextId: 1, nextStepNum: 1, viewX: 0, viewY: 0, viewScale: 1 });
const label = data => data && data.state.steps[0].label;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

run('room left: saved and read back', () => {
  const { P } = load(1000);
  return [P.saveDiagramData('a', flow('one')), label(P.loadDiagramData('a'))].join();
}, 'OK true,one');

run('full: not saved, but the latest flow is read back', () => {
  const { P, localStorage } = load(300);
  P.saveDiagramData('a', flow('old'));
  const saved = P.saveDiagramData('a', flow('new' + 'x'.repeat(400)));
  return [saved, label(P.loadDiagramData('a')).slice(0, 3), localStorage.getItem('gf2-diag-a').includes('"old"')].join();
}, 'OK false,new,true');

run('a small write that fits does not report all saved', () => {
  const { P } = load(300);
  P.saveProject({ name: 'x'.repeat(400) });
  return P.saveDiagramData('a', flow('one'));
}, 'OK false');

run('written once there is room', () => {
  const { P, localStorage } = load(300);
  P.saveDiagramData('a', flow('x'.repeat(400)));
  localStorage.limit = 2000;
  const saved = P.saveDiagramData('b', flow('two'));
  return [saved, localStorage.getItem('gf2-diag-a').length > 400].join();
}, 'OK true,true');

run('deleted flow does not come back', () => {
  const { P } = load(300);
  P.saveDiagramData('a', flow('x'.repeat(400)));
  P.deleteDiagramData('a');
  return [P.loadDiagramData('a'), P.saveDiagramData('b', flow('two')), P.loadDiagramData('a')].join();
}, 'OK ,true,');

run('text of a flow (AI undo) follows the same rule', () => {
  const { P } = load(300);
  P.saveDiagramData('a', flow('x'.repeat(400)));
  const before = P.readDiagramText('a').length > 400;
  return [before, P.writeDiagramText('a', JSON.stringify(flow('undone'))), label(P.loadDiagramData('a'))].join();
}, 'OK true,true,undone');

run('used share counts keys and values', () => {
  const { P, localStorage } = load(1e7);
  localStorage.setItem('k'.repeat(24), 'x'.repeat(5242880 / 2 - 24));
  return P.storageShare();
}, 'OK 0.5');

run('levels: remind from 60%, nearly full from 85%', () => {
  const { P } = load(1000);
  return [0, 0.59, 0.6, 0.84, 0.85, 1].map(P.storageLevel).join();
}, 'OK 0,0,1,1,2,2');
