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

// "Ladder" view of the Result step: the whole generated file.
const fileText = [
  'DEVICE:57', ';MODULE:Error', ';MODULE_TYPE:0',
  ';<h1/>Alarm', ';[0] Err1', 'LD MR1000                ; Fault', 'AND= DM2000 #1', 'OUT MR3000',
  ';<h1/> Command', 'LD MR1000', 'OUT MR3001',
  ';next', 'END', 'ENDH',
].join('\r\n');
run('drawFile: every rung drawn, section headers as headings, rung comments kept', () => {
  const f = L.drawFile(fileText);
  const sections = [...f.html.matchAll(/class="od-ladder-section">([^<]*)</g)].map(m => m[1]);
  return [f.rungs, (f.html.match(/<svg /g) || []).length, sections.join('|'), f.html.includes('[0] Err1'), f.html.includes('h1/'), f.problems.length].join(' ');
}, 'OK 2 2 Alarm|Command true false 0');
run('drawFile: rungs share one width so the right rail lines up', () => {
  const widths = [...L.drawFile(fileText).html.matchAll(/<svg [^>]*width="(\d+)"/g)].map(m => m[1]);
  return new Set(widths).size;
}, 'OK 1');
run('drawFile: device comments, rung numbers and comments after the last rung', () => {
  const html = L.drawFile(fileText).html;
  return [html.includes('Fault'), html.includes('#2 · L10'), /od-ladder-tail">; next</.test(html)].join(' ');
}, 'OK true true true');
run('drawFile: a rung kvladder warns about is still drawn, the warning listed', () => {
  const f = L.drawFile('LD MR1\r\nAND MR2\r\nLD MR3\r\nOUT R500');
  return f.rungs + ' ' + (f.problems.length > 0) + ' ' + /^L\d+: /.test(f.problems[0]);
}, /^OK \d+ true true$/);
run('drawFile: no rung or no kvladder gives null', () => [L.drawFile(''), L.drawFile(';only a comment'), load(false).drawFile(fileText)].map(String).join(' '), 'OK null null null');
run('drawFile: notes kvladder only informs about (";DEVICE:" header) are not listed', () => L.drawFile(';DEVICE:57\r\n;MODULE:A\r\nLD MR1\r\nOUT R500').problems.length, 'OK 0');

// Minimum width: 6 cells (100 px each) plus 12 px on each side.
const svgWidth = svg => Number(/<svg [^>]*width="(\d+)"/.exec(svg)[1]);
run('a short rung is drawn 6 cells wide', () => svgWidth(L.draw({ status: 'new', text: 'LD MR1\r\nOUT R500', oldText: '' }).current), 'OK 624');
run('a rung wider than 6 cells keeps its width', () => {
  const text = ['LD MR1', 'AND MR2', 'AND MR3', 'AND MR4', 'AND MR5', 'AND MR6', 'AND MR7', 'OUT R500'].join('\r\n');
  return svgWidth(L.draw({ status: 'new', text, oldText: '' }).current);
}, 'OK 824');
run('a changed rung and its loaded version are drawn the same width', () => {
  const now = ['LD MR1', 'AND MR2', 'AND MR3', 'AND MR4', 'AND MR5', 'AND MR6', 'AND MR7', 'OUT R500'].join('\r\n');
  const d = L.draw({ status: 'logic', text: now, oldText: 'LD MR1\r\nOUT R500' });
  return svgWidth(d.current) + ' ' + svgWidth(d.old);
}, 'OK 824 824');
run('drawFile: short rungs are drawn 6 cells wide', () => svgWidth(L.drawFile('LD MR1\r\nOUT R500').html), 'OK 624');
