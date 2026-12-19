// kvladder (src/web/vendor/kvladder/kvladder.js) loads as a classic script with no Node globals, as in WebView2,
// and reads the Keyence golden output: rungs split at the step comments, ladder drawn, two versions compared.
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { TextDecoder };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/vendor/kvladder/kvladder.js'), 'utf8'), sandbox, { filename: 'kvladder.js' });
const K = sandbox.kvladder;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const golden = fs.readFileSync(path.join(repo, 'src/GrafcetStudio.App.Tests/KeyenceGoldenOutput.mnm'));
const program = K.readMnemonic(new Uint8Array(golden));
const rungs = program.modules.flatMap(m => m.rungs);

run('global kvladder exposes the API', () => ['readMnemonic', 'diffRungs', 'renderRungSvg', 'renderDiffHtml'].map(n => typeof K[n]).join(' '),
  'OK function function function function');
// Only notes are allowed: the golden output has two unconditional SETs, which kvladder reports as info.
const problems = [...program.diagnostics, ...rungs.flatMap(r => r.diagnostics)].filter(d => d.severity !== 'info');
run('golden output reads without warnings or errors', () => problems.map(d => d.line + ': ' + d.message).join('; ') || 'none', 'OK none');
run('golden output splits into 10 rungs', () => rungs.length, 'OK 10');
// KeyenceRungExtractorTests.GoldenOutput_SplitMatchesKvladder checks the C# splitter against the same file.
const sameSplit = JSON.parse(fs.readFileSync(path.join(repo, 'src/GrafcetStudio.App.Tests/KeyenceGoldenRungs.json'), 'utf8'));
const code = rung => rung.instructions.map(i => {
  const tokens = i.text.split(';')[0].trim().split(/\s+/);
  return [tokens[0].toUpperCase(), ...tokens.slice(1)].join(' ');
}).join('\n');
run('golden output splits like KeyenceGoldenRungs.json', () => JSON.stringify(rungs.map(code)) === JSON.stringify(sameSplit), 'OK true');
run('every rung draws as SVG', () => rungs.every(r => /^<svg[\s\S]*<\/svg>$/.test(K.renderRungSvg(r))), 'OK true');

const changed = K.parseProgram(K.decodeMnemonic(new Uint8Array(golden)).text.trimEnd() + '\r\nLD R0\r\nOUT R1\r\n');
run('an added rung shows up in the diff', () => {
  const kinds = K.diffRungs(rungs, changed.modules.flatMap(m => m.rungs)).map(c => c.kind);
  return kinds.filter(k => k === 'equal').length + ' equal, ' + kinds.filter(k => k !== 'equal').join(' ');
}, 'OK 10 equal, added');
