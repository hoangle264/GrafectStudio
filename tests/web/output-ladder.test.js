// Output diff drawn as ladder (src/web/ts/codegen/output-ladder.ts): kvladder draws each rung's text, shading
// what changed against the loaded version; text it cannot draw falls back to null (the modal shows the text).
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const kvladderJs = fs.readFileSync(path.join(repo, 'src/web/vendor/kvladder/kvladder.js'), 'utf8');
const ladderJs = fs.readFileSync(path.join(repo, 'src/web/js/codegen/output-ladder.js'), 'utf8') + '\nthis.L = GrafcetStudioOutputLadder.api;';

const load = withKvladder => {
  const sandbox = { TextDecoder };
  vm.createContext(sandbox);
  if (withKvladder) vm.runInContext(kvladderJs, sandbox);
  vm.runInContext(ladderJs, sandbox);
  return sandbox.L;
};
const L = load(true);

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const shades = svg => svg === null ? 'null' : ['kvl-added', 'kvl-removed', 'kvl-changed'].filter(c => svg.includes(`class="${c}"`)).join(',') || 'plain';
const draw = (status, text, oldText) => {
  const drawing = L.draw({ status, text, oldText: oldText || '' });
  return shades(drawing.current) + ' / ' + shades(drawing.old);
};

run('new rung is shaded as added', () => draw('new', 'LD MR1\r\nOUT R500'), 'OK kvl-added / null');
run('deleted rung is shaded as removed', () => draw('deleted', 'LD MR1\r\nOUT R500', 'LD MR1\r\nOUT R500'), 'OK kvl-removed / null');
run('unchanged rung is drawn plain', () => draw('same', 'LD MR1\r\nOUT R500'), 'OK plain / null');
run('logic change: the added contact is shaded, the loaded rung is drawn too',
  () => draw('logic', 'LD MR1\r\nAND MR2\r\nOUT R500', 'LD MR1\r\nOUT R500'), 'OK kvl-added / plain');
run('logic change: a contact turned NC is shaded on both sides',
  () => draw('logic', 'LD MR1\r\nANB MR2\r\nOUT R500', 'LD MR1\r\nAND MR2\r\nOUT R500'), 'OK kvl-changed / kvl-changed');
run('address change: the moved bit is shaded on both sides',
  () => draw('address', 'LD F1.ActiveWord.1\r\nSET F1.CompleteWord.1', 'LD F1.ActiveWord.0\r\nSET F1.CompleteWord.0'), 'OK kvl-changed / kvl-changed');
run('a loaded text that cannot be drawn leaves only the current rung',
  () => draw('logic', 'LD MR1\r\nOUT R500', 'LD MR1\r\nOUT R500\r\nLD MR2\r\nOUT R501'), 'OK plain / null');

run('two rungs in one text fall back to the text', () => draw('new', 'LD MR1\r\nOUT R500\r\nLD MR2\r\nOUT R501'), 'OK null / null');
run('a rung with a warning falls back to the text', () => draw('new', 'LD MR1\r\nAND MR2'), 'OK null / null');
run('without kvladder every rung falls back to the text', () => {
  const bare = load(false);
  return (bare.draw({ status: 'new', text: 'LD MR1\r\nOUT R500', oldText: '' }).current === null) + ' ' + JSON.stringify(bare.style());
}, 'OK true ""');

run('step comments show above the rung, template section headers do not', () => {
  const svg = L.draw({ status: 'new', text: ';<h1/>STEP LOGIC\r\n; Step 2 (Step2)\r\nLD MR1001\r\nAND MR102\r\nSET MR1002', oldText: '' }).current;
  return svg.includes('Step 2 (Step2)') + ' ' + svg.includes('h1');
}, 'OK true false');
run('device comments at the end of a line show under the contact', () => {
  const svg = L.draw({ status: 'new', text: 'LD MR102                 ; Cyl1 work end\r\nOUT R500', oldText: '' }).current;
  return svg.includes('Cyl1 work end');
}, 'OK true');
run('drawings do not carry their own stylesheet; style() gives it once', () => {
  const svg = L.draw({ status: 'new', text: 'LD MR1\r\nOUT R500', oldText: '' }).current;
  return svg.includes('<style') + ' ' + L.style().includes('.kvl-wire');
}, 'OK false true');
