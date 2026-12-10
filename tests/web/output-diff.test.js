// Output diff (docs/DESIGN_OUTPUT_DIFF.md): rungs matched by key against the "Đánh dấu đã nạp" baseline.
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/codegen/output-diff.js'), 'utf8') + '\nthis.D = GrafcetStudioOutputDiff;', sandbox);
const D = sandbox.D.api;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const rung = (key, code, symbolic, flowId) => ({ key, flowId: flowId || null, flowName: flowId ? 'Flow ' + flowId : null, text: '; ' + key + '\r\n' + code, code, symbolic });
const file = (path, rungs) => ({ path, content: rungs.map(r => r.text).join('\r\n'), rungs });

// Loaded: steps a, c in flow f1 (bits 0, 1), one output rung, one rung that will be removed.
const loaded = file('Units/Unit_A.mnm', [
  rung('step:f1/a.exec', 'SET F1.ActiveWord.0', 'SET step:f1/a.exec', 'f1'),
  rung('step:f1/c.exec', 'LD F1.CompleteWord.0\nSET F1.ActiveWord.1', 'LD step:f1/a.done\nSET step:f1/c.exec', 'f1'),
  rung('step:f1/c.done', 'LD F1.ActiveWord.1\nSET F1.CompleteWord.1', 'LD step:f1/c.exec\nSET step:f1/c.done', 'f1'),
  rung('Cyl1.Cmd.Work', 'LD F1.ActiveWord.0\nOUT R500', 'LD step:f1/a.exec\nOUT Cyl1.Cmd.Work'),
  rung('Lamp.Out', 'LD X0\nOUT R600', 'LD X0\nOUT Lamp.Out')
]);
// Now: step b inserted between a and c (c moves to bit 2), the lamp rung is gone.
const current = file('Units/Unit_A.mnm', [
  rung('step:f1/a.exec', 'SET F1.ActiveWord.0', 'SET step:f1/a.exec', 'f1'),
  rung('step:f1/b.exec', 'LD F1.CompleteWord.0\nSET F1.ActiveWord.1', 'LD step:f1/a.done\nSET step:f1/b.exec', 'f1'),
  rung('step:f1/c.exec', 'LD F1.CompleteWord.1\nSET F1.ActiveWord.2', 'LD step:f1/b.done\nSET step:f1/c.exec', 'f1'),
  rung('step:f1/c.done', 'LD F1.ActiveWord.2\nSET F1.CompleteWord.2', 'LD step:f1/c.exec\nSET step:f1/c.done', 'f1'),
  rung('Cyl1.Cmd.Work', 'LD F1.ActiveWord.0\nOUT R500', 'LD step:f1/a.exec\nOUT Cyl1.Cmd.Work')
]);
const baseline = D.markLoaded(null, [loaded], '2026-12-05T07:30:00.000Z');
const diff = D.diffFile(current, baseline);

run('statuses per rung: same / new / logic / address / same',
  () => diff.rungs.map(r => r.key.split('/').pop() + '=' + r.status).join(' '),
  'OK a.exec=same b.exec=new c.exec=logic c.done=address Cyl1.Cmd.Work=same');

run('a rung that is gone is listed as deleted, with its loaded text',
  () => diff.deleted.map(r => r.key + '=' + r.status + ':' + r.text.split('\r\n')[1]).join(' '),
  'OK Lamp.Out=deleted:LD X0\nOUT R600');

run('counts and total changed',
  () => JSON.stringify(diff.counts) + ' ' + diff.changed,
  'OK {"new":1,"logic":1,"address":1,"deleted":1,"same":2} 4');

run('changed rungs keep the loaded text for comparison',
  () => diff.rungs.find(r => r.status === 'logic').oldText.split('\r\n')[1],
  'OK LD F1.CompleteWord.0\nSET F1.ActiveWord.1');

run('groups: flow f1 first, then the rungs of no flow',
  () => D.groups(diff).map(g => (g.flowId || '-') + ':' + g.rungs.length + '/' + g.changed).join(' '),
  'OK f1:4/3 -:1/0');

run('copy whole flow: every current rung of the flow in order, unchanged ones included',
  () => D.flowText(diff, 'f1').split('\r\n').filter(line => line.startsWith(';')).join(' '),
  'OK ; step:f1/a.exec ; step:f1/b.exec ; step:f1/c.exec ; step:f1/c.done');

run('a file never marked: every rung is new, nothing deleted',
  () => { const d = D.diffFile(file('Units/Unit_B.mnm', current.rungs), baseline); return d.markedAt + ' ' + d.counts.new + ' ' + d.deleted.length; },
  'OK null 5 0');

run('a file without rungs (not Keyence .mnm) has no diff',
  () => D.diffFile({ path: 'KV/Declarations.txt', content: 'x' }, baseline),
  'OK null');

run('no baseline at all: diff still works, everything is new',
  () => D.diffFile(current, undefined).counts.new,
  'OK 5');

run('mark loaded again: same output now has no changes',
  () => D.diffFile(current, D.markLoaded(baseline, [current], '2026-12-06T01:00:00.000Z')).changed,
  'OK 0');

run('marking one unit keeps the mark of other units',
  () => {
    const other = file('Units/Unit_B.mnm', [rung('x', 'LD X1\nOUT Y1', 'LD X1\nOUT Y1')]);
    const both = D.markLoaded(null, [loaded, other], '2026-12-01T00:00:00.000Z');
    const next = D.markLoaded(both, [current], '2026-12-06T01:00:00.000Z');
    return next.files.map(f => f.path + '@' + f.markedAt.slice(0, 10)).join(' ') + ' last=' + next.markedAt.slice(0, 10);
  },
  'OK Units/Unit_B.mnm@2026-12-01 Units/Unit_A.mnm@2026-12-06 last=2026-12-06');

run('files without rungs are not stored in the baseline',
  () => D.markLoaded(null, [current, { path: 'KV/Declarations.txt', content: 'x' }], 'now').files.length,
  'OK 1');
