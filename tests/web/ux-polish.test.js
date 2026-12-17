// A long step address cut to the step box (fitDottedText, utils.ts) and diagram names kept unique
// (uniqueDiagramName / isDiagramNameTaken, tree.ts): the Flows sheet links flows by diagram name.
const fs = require('fs'), vm = require('vm'), path = require('path');
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console, GrafcetStudioInterop: { registerBridge() {} } };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/core/utils.js'), 'utf8') + '\nthis.fitDottedText = fitDottedText;', sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/editor/tree.js'), 'utf8') + '\nthis.T = GrafcetStudioTree;', sandbox);
const T = sandbox.T;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

// One unit per character, so widths read as lengths.
const fit = (text, max) => sandbox.fitDottedText(text, max, s => s.length);
const A = 'sequence.datastepint.instep.0';

run('fits: unchanged', () => fit(A, 40), 'OK ' + A);
run('no dots, too narrow: end characters', () => fit('MR100', 3), 'OK …00');
run('drops the middle part', () => fit(A, 24), 'OK sequence…instep.0');
run('keeps more of the end when it fits', () => fit('a.b.c.d.e', 8), 'OK a…c.d.e');
run('bit number stays with its part', () => fit(A, 17), 'OK sequence…instep.0');
run('head dropped when head + end do not fit', () => fit(A, 12), 'OK …instep.0');
run('characters from the end last', () => fit(A, 6), 'OK …tep.0');
run('no dots: characters from the end', () => fit('VeryLongVariableName', 8), 'OK …bleName');
run('non-numeric last part alone is enough', () => fit('st.alpha.beta.gamma', 9), 'OK st…gamma');
run('empty stays empty', () => fit('', 2), 'OK ');
run('nothing fits: the mark alone', () => fit('abc.def', 0), 'OK …');

const project = (...names) => ({ diagrams: names.map((name, i) => ({ id: 'd' + i, name })) });

run('free name kept', () => T.uniqueDiagramName(project('GRAFCET_Auto'), 'GRAFCET_Main'), 'OK GRAFCET_Main');
run('taken name gets _2', () => T.uniqueDiagramName(project('GRAFCET_Main'), 'GRAFCET_Main'), 'OK GRAFCET_Main_2');
run('first free number', () => T.uniqueDiagramName(project('GRAFCET_Auto', 'GRAFCET_Auto_2', 'grafcet_auto_3'), 'GRAFCET_Auto'), 'OK GRAFCET_Auto_4');
run('case ignored', () => T.isDiagramNameTaken(project('GRAFCET_Main'), 'grafcet_main'), 'OK true');
run('own name is not taken (rename to itself)', () => T.isDiagramNameTaken(project('GRAFCET_Main'), 'GRAFCET_Main', 'd0'), 'OK false');
run('other diagram with the name is taken', () => T.isDiagramNameTaken(project('X', 'GRAFCET_Main'), ' GRAFCET_Main ', 'd0'), 'OK true');

const ctx = { project: { units: [{ id: 'u1', name: 'U1' }], diagrams: [{ id: 'a', name: 'GRAFCET_Auto', unitId: 'u1' }] }, now: () => 1 };
run('add in another unit: unique name', () => T.addDiagramInUnit(ctx, 'u1', 'Auto').diagram.name, 'OK GRAFCET_Auto_2');
