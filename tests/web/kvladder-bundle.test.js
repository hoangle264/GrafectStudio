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

// CON lines and branches as the generator writes them: the same rungs as SampleMnemonic in KeyenceRungOutputsTests.cs.
const branches = K.parseProgram(`
LD MR2000 / SET MR3000 / CON / RES MR3001
LD MR2001 / OUT MR3002 / CON / AND MR2002 / OUT MR3003
LD MR2003 / OUT MR3004 / CON / LD MR2004 / ORB MR2005 / ANL / AND MR2006 / OUT MR3005
LD MR2007 / AND MR2008 / MPS / AND MR2009 / OUT MR3006 / MPP / ANB MR2010 / SET MR3007
LD MR2011 / MPS / AND MR2012 / OUT MR3008 / MRD / AND MR2013 / OUT MR3009 / MPP / AND MR2014 / OUT MR3010
LD MR2015 / OR MR2100 / MPS / LD MR2101 / OR MR2102 / ANL / AND MR2103 / OUT MR3011 / MPP / LD MR2104 / LD MR2105 / AND MR2106 / ORL / ANL / OUT MR3012 / SET MR3013
LD MR2107 / MPS / AND MR2108 / OUT MR3014 / CON / AND MR2109 / OUT MR3015 / MPP / AND MR2110 / SET MR3100 / CON / RES MR3101
LD MR2111 / MPS / OUT MR3102 / MRD / AND MR2112 / OUT MR3103 / MRD / OUT MR3104 / MPP / AND MR2113 / OUT MR3105
LD CR2002 / OUT MR3106
`.trim().split(/\n| \/ /).join('\r\n') + '\r\n');
const branchRungs = branches.modules.flatMap(m => m.rungs);
run('CON and MPS / MRD / MPP read without any message', () => [...branches.diagnostics, ...branchRungs.flatMap(r => r.diagnostics)].map(d => d.line + ': ' + d.message).join('; ') || 'none', 'OK none');
const drawn = (n, inner) => n.kind === 'series' ? n.items.map(i => drawn(i, true)).join(' & ')
  : n.kind === 'parallel' ? (inner ? '(' : '') + n.branches.map(b => drawn(b)).join(' | ') + (inner ? ')' : '')
  : n.kind === 'contact' ? (n.variant === 'NC' ? 'NC ' : '') + n.instr.operands.join(' ') : n.instr.text;
run('CON and branches read as the lines they were written from', () => branchRungs.map(r => drawn(r.body)).join('\n'), `OK MR2000 & SET MR3000 & RES MR3001
MR2001 & OUT MR3002 & MR2002 & OUT MR3003
MR2003 & OUT MR3004 & (MR2004 | NC MR2005) & MR2006 & OUT MR3005
MR2007 & MR2008 & (MR2009 & OUT MR3006 | NC MR2010 & SET MR3007)
MR2011 & (MR2012 & OUT MR3008 | MR2013 & OUT MR3009 | MR2014 & OUT MR3010)
(MR2015 | MR2100) & ((MR2101 | MR2102) & MR2103 & OUT MR3011 | (MR2104 | MR2105 & MR2106) & (OUT MR3012 | SET MR3013))
MR2107 & (MR2108 & OUT MR3014 & MR2109 & OUT MR3015 | MR2110 & SET MR3100 & RES MR3101)
MR2111 & (OUT MR3102 | MR2112 & OUT MR3103 | OUT MR3104 | MR2113 & OUT MR3105)
CR2002 & OUT MR3106`);
run('branches draw as SVG', () => branchRungs.every(r => /^<svg[\s\S]*<\/svg>$/.test(K.renderRungSvg(r))), 'OK true');
