// Output diff (docs/DESIGN_OUTPUT_DIFF.md): the generated rungs paired with the "Đánh dấu đã nạp" baseline.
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

/**
 * The unit file of one flow F (id f1), as the templates and KeyenceRungExtractor make it: "Done(A) & condition → OUT
 * Exec(B)" per step, the last one writing the bit after the steps, then the outputs.
 * steps: 'a:X0' = step id : condition; step n is bit n-1. bits: numbers when they have a gap. skip: steps with a Skip rung.
 */
function unit(steps, { outputs = {}, skip = [], numbers, name = 'F', id = 'f1' } = {}) {
  const list = steps.map((text, i) => { const [step, cond] = text.split(':'); return { id: step, cond, number: numbers ? numbers[i] : i + 1 }; });
  const bit = {};
  list.forEach(s => { bit[`step:${id}/${s.id}.exec`] = `${name}.ActiveWord.${s.number - 1}`; bit[`step:${id}/${s.id}.done`] = `${name}.CompleteWord.${s.number - 1}`; });
  bit[`step:${id}/END.exec`] = `${name}.ActiveWord.${list[list.length - 1].number}`;
  const rungs = [];
  const add = (key, symbolic, comment, flow) => {
    const code = symbolic.replace(/step:\S+/g, s => bit[s]);
    rungs.push({ key, flowId: flow ? id : null, flowName: flow ? name : null, text: (comment ? '; ' + comment + '\r\n' : '') + code.replace(/\n/g, '\r\n'), code, symbolic });
  };
  const ex = s => `step:${id}/${s}.exec`, dn = s => `step:${id}/${s}.done`;
  add(ex(list[0].id), `LDB ${name}.Busy\nOUT ${ex(list[0].id)}`, '', true);
  list.forEach((s, i) => {
    if (skip.includes(s.id)) add(`${name}.Skip` + (skip.length > 1 ? ` @ LD ${ex(s.id)}` : ''), `LD ${ex(s.id)}\nAND CR2003\nSET ${name}.Skip`, 'step ' + s.id, true);
    const to = ex(list[i + 1] ? list[i + 1].id : 'END');
    add(to, `LD ${dn(s.id)}${s.cond ? '\nAND ' + s.cond : ''}\nOUT ${to}`, 'step ' + s.id, true);
  });
  Object.entries(outputs).forEach(([coil, from]) => add(coil, from.split('+').map((s, i) => (i ? 'OR ' : 'LD ') + ex(s)).join('\n') + '\nOUT ' + coil, '', false));
  const file = { path: 'Units/Unit_A.mnm', content: '', rungs };
  D.addTitles([file], D.stepNames([{ id, steps: list.map(s => ({ id: s.id, number: s.number, label: s.id.toUpperCase() })) }]));
  return file;
}
const join = (...files) => ({ path: files[0].path, content: '', rungs: files.flatMap(f => f.rungs) });
const mark = file => D.markLoaded(null, [file], '2027-01-01T01:00:00.000Z');
const diff = (old, now) => D.diffFile(now, mark(old));
/** What the screen lists: every rung that is not "same", group by group. */
const shown = d => D.groups(d).map(g => g.rungs.filter(r => r.status !== 'same').map(r => `${r.status} ${r.title}`).join(', ')).filter(Boolean).join(' | ');
const block = d => { const b = D.groups(d)[0].block; return b ? `${b.count} for ${b.replaces} (${b.from} .. ${b.to})` : 'none'; };

const outputs = { 'Cyl.Work': 'b', 'Cyl.Home': 'd' };
const loaded = unit(['a:Start', 'b:LSH', 'c:M1', 'd:LSL'], { outputs });

// ── Insert ──
const inserted = unit(['a:Start', 'b:LSH', 'n:X5', 'c:M1', 'd:LSL'], { outputs });
run('insert a step: one new rung, the steps after it only moved, nothing to delete', () => shown(diff(loaded, inserted)),
  'OK new Step 3 N → Step 4 C, address Step 4 C → Step 5 D, address Step 5 D → hết flow | address Cyl.Home');
run('insert: counts', () => JSON.stringify(diff(loaded, inserted).counts), 'OK {"new":1,"logic":0,"address":3,"deleted":0,"same":4}');
run('insert: the new rung says which rung it goes after', () => diff(loaded, inserted).rungs.find(r => r.status === 'new').after, 'OK Step 2 B → Step 3 N');
run('insert: the changed block replaces the two rungs that moved', () => block(diff(loaded, inserted)), 'OK 3 for 2 (Step 3 C → Step 4 D .. Step 4 D → hết flow)');
run('insert: the block text is those rungs in order', () => D.groups(diff(loaded, inserted))[0].block.text.split('\r\n').filter(l => l.startsWith(';')).join(' '), 'OK ; step n ; step c ; step d');
run('insert after the last step', () => { const d = diff(loaded, unit(['a:Start', 'b:LSH', 'c:M1', 'd:LSL', 'n:X5'], { outputs })); return shown(d) + ' / ' + block(d); },
  'OK new Step 5 N → hết flow / none');
run('insert before the first step: the start rung stays, every step moves', () => shown(diff(loaded, unit(['n:X5', 'a:Start', 'b:LSH', 'c:M1', 'd:LSL']))),
  /^OK new Step 1 N → Step 2 A, address Step 2 A → Step 3 B, address Step 3 B → Step 4 C, address Step 4 C → Step 5 D, address Step 5 D → hết flow \| deleted Cyl.Work, deleted Cyl.Home$/);

// ── Delete ──
const removed = unit(['a:Start', 'c:M1', 'd:LSL'], { outputs: { 'Cyl.Home': 'd' } });
run('delete a step and renumber: its own rung is the one deleted, in its place', () => shown(diff(loaded, removed)),
  'OK deleted Step 2 B → Step 3 C, address Step 2 C → Step 3 D, address Step 3 D → hết flow | deleted Cyl.Work, address Cyl.Home');
run('delete: the block covers the deleted rung too', () => { const d = diff(loaded, removed); return block(d) + ' deletes ' + D.groups(d)[0].block.deletes; }, 'OK 2 for 3 (Step 2 B → Step 3 C .. Step 4 D → hết flow) deletes 1');
run('delete without renumbering: the step before it goes somewhere else, the rest is the same', () => shown(diff(loaded, unit(['a:Start', 'c:M1', 'd:LSL'], { numbers: [1, 3, 4], outputs: { 'Cyl.Home': 'd' } }))),
  'OK logic Step 1 A → Step 3 C, deleted Step 2 B → Step 3 C | deleted Cyl.Work');
run('a deleted rung keeps its loaded text', () => diff(loaded, removed).deleted[0].text, 'OK ; step b\r\nLD F.CompleteWord.1\r\nAND LSH\r\nOUT F.ActiveWord.2');
run('the last step deleted', () => shown(diff(loaded, unit(['a:Start', 'b:LSH', 'c:M1'], { outputs: { 'Cyl.Work': 'b' } }))), 'OK deleted Step 4 D → hết flow | deleted Cyl.Home');

// ── Change ──
run('a condition changed: one rung, with the loaded text to compare', () => { const d = diff(loaded, unit(['a:Start', 'b:LSH', 'c:M2', 'd:LSL'], { outputs })); return shown(d) + ' was ' + d.rungs.find(r => r.status === 'logic').oldText.split('\r\n')[2]; },
  'OK logic Step 3 C → Step 4 D was AND M1');
run('an output used by one more step', () => shown(diff(loaded, unit(['a:Start', 'b:LSH', 'c:M1', 'd:LSL'], { outputs: { 'Cyl.Work': 'b+c', 'Cyl.Home': 'd' } }))), 'OK logic Cyl.Work');
run('a step replaced by one that gives the same code: nothing to paste', () => diff(loaded, unit(['a:Start', 'z:LSH', 'c:M1', 'd:LSL'], { outputs: { 'Cyl.Work': 'z', 'Cyl.Home': 'd' } })).changed, 'OK 0');
run('only the names changed: nothing to paste', () => { const now = unit(['a:Start', 'b:LSH', 'c:M1', 'd:LSL'], { outputs }); now.rungs.forEach(r => { r.text = r.text.replace('step c', 'renamed'); }); return diff(loaded, now).changed; }, 'OK 0');
run('same output: no change', () => { const d = diff(loaded, loaded); return d.changed + ' ' + D.groups(d).map(g => g.changed + '/' + g.block).join(' '); }, 'OK 0 0/null 0/null');

// ── Several rungs on one coil ──
const skip1 = unit(['a:Start', 'b:LSH', 'c:M1', 'd:LSL'], { skip: ['b'] });
run('a second Skip does not touch the first one, and both are told apart', () => shown(diff(skip1, unit(['a:Start', 'b:LSH', 'c:M1', 'd:LSL'], { skip: ['b', 'd'] }))), 'OK new F.Skip · Step 4 D');
run('the second Skip gone: only that one', () => shown(diff(unit(['a:Start', 'b:LSH', 'c:M1', 'd:LSL'], { skip: ['b', 'd'] }), skip1)), 'OK deleted F.Skip · Step 4 D');
run('a Skip moves with its step', () => shown(diff(skip1, unit(['a:Start', 'n:X5', 'b:LSH', 'c:M1', 'd:LSL'], { skip: ['b'] }))), /address F\.Skip · Step 3 B, address Step 3 B → Step 4 C/);

// ── Branches: two rungs leave one step ──
const branch = (c1, c2) => {
  const file = unit(['a:Start', 'b:LSH', 'c:M1', 'd:LSL']);
  const way = (to, cond) => ({ key: `step:f1/${to}.exec`, flowId: 'f1', flowName: 'F', text: 'way ' + to, code: `LD B\nAND ${cond}\nOUT ${to}`, symbolic: `LD step:f1/b.done\nAND ${cond}\nOUT step:f1/${to}.exec` });
  file.rungs.splice(2, 1, way('c', c1), way('d', c2));
  return file;
};
run('two ways out of a step: each keeps its own partner', () => diff(branch('X1', 'X2'), branch('X1', 'X3')).rungs.filter(r => r.status !== 'same').map(r => r.status + ' ' + r.key).join(' '), 'OK logic step:f1/d.exec');
run('two ways out of a step: one gone', () => { const now = branch('X1', 'X2'); now.rungs.splice(2, 1); const d = diff(branch('X1', 'X2'), now); return d.changed + ' ' + d.deleted.map(r => r.key); }, 'OK 1 step:f1/c.exec');

// ── Numeric step mode: the register is written by every rung ──
const numeric = values => {
  const ids = Object.keys(values), file = { path: 'Units/Unit_A.mnm', content: '', rungs: [] };
  ids.forEach((id, i) => {
    const next = ids[i + 1] || 'END', to = values[next] || values[id] + 10, first = `LD= flow:f1.stepNo step:f1/${id}`;
    file.rungs.push({ key: `flow:f1.stepNo @ ${first}`, flowId: 'f1', flowName: 'F', text: id, code: `LD= F.StepNo #${values[id]}\nAND X\nMOV #${to} F.StepNo`, symbolic: `${first}\nAND X\nMOV step:f1/${next} flow:f1.stepNo` });
  });
  D.addTitles([file], D.stepNames([{ id: 'f1', steps: ids.map((id, i) => ({ id, number: i + 1, label: id.toUpperCase() })) }]));
  return file;
};
run('numeric: insert a step', () => shown(diff(numeric({ a: 10, b: 20, c: 30 }), numeric({ a: 10, n: 20, b: 30, c: 40 }))), 'OK new Step 2 N → Step 3 B, address Step 3 B → Step 4 C, address Step 4 C → hết flow');

// ── Groups and copying ──
const flowB = unit(['p:X1', 'q:X2'], { name: 'G', id: 'f2' });
run('two flows: a change stays in its own flow, and a new first rung names the flow before it', () => {
  const now = join(unit(['a:Start', 'b:LSH', 'c:M1', 'd:LSL']), flowB), old = join(unit(['a:Start', 'b:LSH', 'c:M1', 'd:LSL']));
  const d = diff(old, now);
  return D.groups(d).map(g => g.flowName + ':' + g.changed).join(' ') + ' after ' + d.rungs.find(r => r.status === 'new').after;
}, 'OK F:0 G:3 after F: Step 4 D → hết flow');
run('a whole flow gone: its rungs are listed under its name, there is nothing to copy', () => D.groups(diff(join(unit(['a:Start', 'b:LSH']), flowB), unit(['a:Start', 'b:LSH']))).map(g => `${g.flowName}:${g.counts.deleted}/${g.block}`).join(' '), 'OK F:0/null G:3/null');
run('copy whole flow: every current rung in order, the last one included, deleted ones not', () => D.flowText(diff(loaded, removed), 'f1').split('\r\n').filter(l => l.startsWith('OUT')).join(' '),
  'OK OUT F.ActiveWord.0 OUT F.ActiveWord.1 OUT F.ActiveWord.2 OUT F.ActiveWord.3');
run('no block when another rung lies between the changed ones in the PLC', () => {
  const old = unit(['a:Start', 'b:LSH', 'c:M1', 'd:LSL']);
  const foreign = { key: 'Lamp', flowId: null, flowName: null, text: 'lamp', code: 'LD X\nOUT Lamp', symbolic: 'LD X\nOUT Lamp' };
  old.rungs.splice(4, 0, foreign);
  return block(diff(old, unit(['a:Start', 'b:LSH', 'n:X5', 'c:M1', 'd:LSL'])));
}, 'OK none');
run('one changed rung has no block: its own Copy button does it', () => block(diff(loaded, unit(['a:Start', 'b:LSH', 'c:M2', 'd:LSL'], { outputs }))), 'OK none');

// ── Baselines marked before the end bit had a name and rungs had titles ──
const legacy = file => ({ ...file, rungs: file.rungs.map(({ title, ...r }) => r.key === 'step:f1/END.exec'
  ? { ...r, key: 'F.ActiveWord.4', flowId: null, flowName: null, symbolic: r.symbolic.replace('step:f1/END.exec', 'F.ActiveWord.4') } : r) });
run('old baseline: the same output is no change', () => diff(legacy(loaded), loaded).changed, 'OK 0');
run('old baseline: insert gives the same result', () => shown(diff(legacy(loaded), inserted)) === shown(diff(loaded, inserted)), 'OK true');
run('old baseline: a rung is called by its comment', () => { const d = diff(legacy(loaded), removed); return d.deleted[0].title + ' / ' + block(d); }, 'OK step b / 2 for 3 (step b .. step d)');

// ── Files and marks ──
run('a file never marked: every rung is new, nothing deleted', () => { const d = D.diffFile({ ...inserted, path: 'Units/Unit_B.mnm' }, mark(loaded)); return d.markedAt + ' ' + d.counts.new + ' ' + d.deleted.length; }, 'OK null 8 0');
run('a file without rungs (not Keyence .mnm) has no diff', () => D.diffFile({ path: 'KV/Declarations.txt', content: 'x' }, mark(loaded)), 'OK null');
run('no baseline at all: diff still works, everything is new', () => D.diffFile(inserted, undefined).counts.new, 'OK 8');
run('mark loaded again: same output now has no changes', () => D.diffFile(inserted, D.markLoaded(mark(loaded), [inserted], '2027-01-02T01:00:00.000Z')).changed, 'OK 0');
run('marking one unit keeps the mark of other units', () => {
  const other = { ...flowB, path: 'Units/Unit_B.mnm' };
  const next = D.markLoaded(D.markLoaded(null, [loaded, other], '2026-12-01T00:00:00.000Z'), [inserted], '2026-12-06T01:00:00.000Z');
  return next.files.map(f => f.path + '@' + f.markedAt.slice(0, 10)).join(' ') + ' last=' + next.markedAt.slice(0, 10);
}, 'OK Units/Unit_B.mnm@2026-12-01 Units/Unit_A.mnm@2026-12-06 last=2026-12-06');
run('the mark keeps the titles, so a rung of a step that is gone can be named', () => mark(loaded).files[0].rungs[2].title, 'OK Step 2 B → Step 3 C');
run('files without rungs are not stored in the baseline', () => D.markLoaded(null, [inserted, { path: 'KV/Declarations.txt', content: 'x' }], 'now').files.length, 'OK 1');
