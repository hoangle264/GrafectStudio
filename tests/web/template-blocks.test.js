// Block form of a template (docs/DESIGN_TEMPLATE_BLOCKS.md): a canonical file reads into blocks and prints
// back unchanged; any other file is refused with the line that is not block form. Runs against src/web/js.
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(['ladder-expr.js', 'template-blocks.js']
  .map(file => fs.readFileSync(path.join(repo, 'src/web/js/codegen', file), 'utf8')).join('\n')
  + '\nthis.B = GrafcetStudioTemplateBlocks.api;', sandbox);
const B = sandbox.B;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

/** Outline of blocks: one entry per block, children in brackets. */
const outline = blocks => blocks.map(block => {
  switch (block.kind) {
    case 'if': return `if ${B.printCondition(block.join, block.conds)}[${outline(block.then)}]` + (block.else ? `else[${outline(block.else)}]` : '');
    case 'each': return `each ${block.list}[${outline(block.body)}]`;
    case 'rung': return 'rung';
    case 'output': return 'output ' + (block.helper ? block.helper + ' ' : '') + block.path;
    case 'note': return 'note' + block.lines.length;
    default: return block.kind;
  }
}).join(', ');
const checkOk = text => {
  const result = B.check(text);
  if (!result.ok) throw new Error(`line ${result.line}: ${result.message}`);
  return outline(result.blocks);
};
const refused = text => {
  const result = B.check(text);
  return result.ok ? 'accepted' : `line ${result.line}: ${result.message}`;
};

const CYL_COND = '({{#each FlowGroups}} | ({{StepCondition}}){{#if flowVariable.signalAddresses.Skip}} & !{{flowVariable.signalAddresses.Skip}}{{/if}}{{/each}}{{#each FlowCommands}}{{#if IsNumericStep}} | CMP({{StepVar}}, #{{StepValue}}, =){{/if}}{{/each}})';
// devices/cylinder.hbs written in block form (the plan's acceptance case).
const CYLINDER = [
  '{{!-- Cylinder output, block form --}}',
  ';{{DeviceLabel}}',
  '{{#each Commands}}',
  '{{#if FlowCommands}}',
  '{{#if (eq CommandId "Cmd.CtrlWork")}}',
  ';{{CommandId}} - work',
  CYL_COND + ' -> SET {{PhysicalOutputRef}}, RES {{../SignalAddresses.Cmd.CtrlHome}}',
  '{{else}}',
  ';{{CommandId}} - home',
  CYL_COND + ' -> SET {{PhysicalOutputRef}}, RES {{../SignalAddresses.Cmd.CtrlWork}}',
  '{{/if}}',
  '{{/if}}',
  '{{/each}}'
].join('\n') + '\n';

const DONE = '{{DoneAddress}}{{#each Actions}}{{#if Complete.Address}} & {{Complete.Address}}{{/if}}{{/each}}{{#if OutTransitionCondition}} & ({{OutTransitionCondition}}){{/if}}';
// The Auto section of unit.hbs written in block form.
const UNIT_AUTO = [
  '{{!-- Auto section',
  '  Skip: SET the flow\'s Skip bit (CR2003 is a stub).',
  '  D actions: MOV the delay into DelayStep.',
  '--}}',
  ';<h1/>Auto',
  '{{#each autoFlows}}',
  ';{{name}}',
  '{{#each steps}}',
  '{{#if IsFirst}}',
  '!{{../flowVariable.signalAddresses.Busy}} -> OUT {{ExecAddress}}',
  '{{/if}}',
  '; {{StepLabel}}',
  '{{#if (and IsSkip ../flowVariable.signalAddresses.Skip)}}',
  '{{ExecAddress}} & CR2003 -> SET {{../flowVariable.signalAddresses.Skip}}',
  '{{/if}}',
  '{{#if (and HasDelay ../flowVariable.signalAddresses.DelayStep)}}',
  '{{ExecAddress}} -> MOV {{DelayTime}} {{../flowVariable.signalAddresses.DelayStep}}',
  '{{/if}}',
  '{{#if IsLast}}',
  DONE + ' -> OUT {{NextExecAddress}}',
  '{{else}}',
  DONE + ' -> OUT {{NextStep.execAddress}}',
  '{{/if}}',
  '{{/each}}',
  '{{/each}}',
  '',
  ';<h1/>OUTPUT',
  '{{#each deviceOutputGroups}}',
  '{{renderDevice this}}',
  '{{/each}}'
].join('\n');

// ---- canonical files ----
run('cylinder in block form', () => checkOk(CYLINDER),
  'OK note1, comment, each Commands[if FlowCommands[if (eq CommandId "Cmd.CtrlWork")[comment, rung]else[comment, rung]]]');
run('unit Auto section in block form', () => checkOk(UNIT_AUTO),
  'OK note3, comment, each autoFlows[comment, each steps[if IsFirst[rung], comment, if (and IsSkip ../flowVariable.signalAddresses.Skip)[rung], if (and HasDelay ../flowVariable.signalAddresses.DelayStep)[rung], if IsLast[rung]else[rung]]], blank, comment, each deviceOutputGroups[output renderDevice this]');
run('print(parse(text)) gives the text back', () => [CYLINDER, UNIT_AUTO + '\n'].map(text => B.print(B.parse(text)) === text).join(','), 'OK true,true');
run('CRLF and trailing spaces do not matter', () => checkOk('{{#if A}}  \r\n;x\r\n{{/if}}\r\n\r\n'), 'OK if A[comment]');
run('IF conditions: not / eq / ne / numbers / and / or', () => checkOk([
  '{{#if (not Off)}}', '{{/if}}',
  '{{#if (ne Kind "Alarm")}}', '{{/if}}',
  '{{#if (eq StepValue 10)}}', '{{/if}}',
  '{{#if (or A (eq B "x y") (not C))}}', '{{/if}}'
].join('\n')), 'OK if (not Off)[], if (ne Kind "Alarm")[], if (eq StepValue 10)[], if (or A (eq B "x y") (not C))[]');
run('index segments in a path', () => checkOk(';{{units.[0].name}}\n{{#each units.[0].devices}}\n{{/each}}'), 'OK comment, each units.[0].devices[]');
run('{{field}} on its own line is an output', () => checkOk('{{#each items}}\n{{this}}\n{{../name}}\n{{/each}}'), 'OK each items[output this, output ../name]');

// ---- refused, with the line to fix ----
for (const [name, text, expect] of [
  ['indented tag (unit.hbs today)', '{{#each flows}}\n  {{#each x}}\n  {{/each}}\n{{/each}}', /^OK line 2: indented line/],
  ['whitespace control (the old cylinder.hbs)', '{{#each Commands~}}\n{{/each}}', /^OK line 1: "~" is not used/],
  ['#unless', '{{#unless A}}\n{{/unless}}', /^OK line 1: \{\{#unless\}\} is not used in block form/],
  ['tag in the middle of a comment', ';{{CommandId}}{{#if A}} - work{{/if}}', /^OK line 1: "\{\{#if A\}\}": only \{\{field\}\}/],
  ['hand-written rung', '{{#each L}}{{x}}{{#unless @last}} & {{/unless}}{{/each}} -> OUT Y', /^OK line 1: rung: /],
  ['triple braces', ';{{{label}}}', /^OK line 1: "\{\{\{field\}\}\}" is not used/],
  ['raw mnemonic', 'LD   {{ExecAddress}}', /^OK line 1: not a block/],
  ['IF not closed: points at the IF', ';a\n{{#if A}}\n;b', /^OK line 2: \{\{#if\}\} is not closed/],
  ['else outside an IF', '{{#each L}}\n{{else}}\n{{/each}}', /^OK line 2: \{\{else\}\} without an open IF/],
  ['wrong closing tag', '{{#if A}}\n{{/each}}', /^OK line 2: \{\{\/each\}\} does not close/],
  ['reversed eq', '{{#if (eq "x" Name)}}\n{{/if}}', /^OK line 1: IF condition/],
  ['extra spaces: tells the block form', '{{#if  A}}\n{{/if}}', /^OK line 1: not in block form; block form writes it as: \{\{#if A\}\}/],
  ['rung spacing: tells the block form', 'A&B -> OUT Y', /^OK line 1: not in block form; block form writes it as: A & B -> OUT Y/],
  ['multi-line note closed on a text line', '{{!-- a\nb --}}', /^OK line 2: a multi-line/]
]) run('refused: ' + name, () => refused(text), expect);

// ---- editing (P2): addresses, insert / remove / move, new blocks ----
const SAMPLE = [
  ';top',
  '{{#each items}}',
  ';a',
  '{{#if on}}',
  ';b',
  '{{else}}',
  ';c',
  '{{/if}}',
  '{{/each}}',
  ';end'
].join('\n');
const text = blocks => B.print(blocks).trim().split('\n').join(' | ');
const base = () => B.parse(SAMPLE);

run('address of a nested block', () => { const b = B.blockAt(base(), B.parseAddr('1/body/1/else/0')); return b.kind + ' ' + b.text; }, 'OK comment c');
run('FOR EACH chain of a nested list', () => B.eachChain(base(), B.parseAddr('1/body/1/then')).join(','), 'OK items');
run('insert into an IF branch', () => text(B.insertAt(base(), B.parseAddr('1/body/1/then'), 1, { kind: 'comment', text: 'new' })),
  'OK ;top | {{#each items}} | ;a | {{#if on}} | ;b | ;new | {{else}} | ;c | {{/if}} | {{/each}} | ;end');
run('remove a block', () => text(B.removeAt(base(), B.parseAddr('1/body/0'))),
  'OK ;top | {{#each items}} | {{#if on}} | ;b | {{else}} | ;c | {{/if}} | {{/each}} | ;end');
run('move down in the same list (drop zone 2: before ;end)', () => text(B.moveTo(base(), [0], [], 2)),
  'OK {{#each items}} | ;a | {{#if on}} | ;b | {{else}} | ;c | {{/if}} | {{/each}} | ;top | ;end');
run('move into a later block (index shifts)', () => text(B.moveTo(base(), [0], B.parseAddr('1/body/1/else'), 0)),
  'OK {{#each items}} | ;a | {{#if on}} | ;b | {{else}} | ;top | ;c | {{/if}} | {{/each}} | ;end');
run('move out of a nested list', () => text(B.moveTo(base(), B.parseAddr('1/body/1/then/0'), [], 0)),
  'OK ;b | ;top | {{#each items}} | ;a | {{#if on}} | {{else}} | ;c | {{/if}} | {{/each}} | ;end');
run('move into itself is refused', () => String(B.moveTo(base(), [1], B.parseAddr('1/body/1/then'), 0)), 'OK null');
run('the original is not changed by edits', () => { const b = base(); B.removeAt(b, [0]); B.moveTo(b, [0], [], 3); return text(b) === text(base()); }, 'OK true');
run('every new block prints in block form', () => ['if', 'each', 'rung', 'fb', 'comment', 'note', 'output', 'blank']
  .map(kind => B.check(B.print([B.newBlock(kind)])).ok ? kind : kind + ':FAIL').join(','), 'OK if,each,rung,fb,comment,note,output,blank');
run('IF values: text quoted, numbers and booleans bare', () => ['Cmd.CtrlWork', '10', '-2.5', 'true', 'say "hi"'].map(B.valueLiteral).join(' '),
  'OK "Cmd.CtrlWork" 10 -2.5 true "say hi"');

// ---- FB box in a template ----
const FB_FILE = [';call', '{{#each Devices}}', '{{ExecAddress}} -> FB', 'FBCALL {{input1}} ??? true {{../input2}}', 'END_FB', '-> FB', 'FB2 {{x}}', 'END_FB', '{{/each}}'].join('\n');
run('FB box reads as one rung block', () => checkOk(FB_FILE), 'OK comment, each Devices[rung, rung]');
run('FB box prints back unchanged', () => B.print(B.parse(FB_FILE)) === FB_FILE + '\n' ? 'same' : B.print(B.parse(FB_FILE)), 'OK same');
run('refused: FB box not closed', () => refused(';x\nA -> FB\nFBCALL X\n;y'), /^OK line 2: the FB box is not closed with END_FB/);

// ---- CON lines and branches are rungs like any other ----
const LINES = '{{#each Steps}}\n{{Exec}} -> SET {{Out}} CON RES {{Home}}\n{{Exec}} & {{../a.[Cmd.Lock]}} -> [{{C}} -> OUT {{Y}}] [!{{D}} -> SET {{Z}}]\n{{/each}}\n';
run('CON and branches open as blocks and print back', () => { const r = B.check(LINES); return outline(r.blocks || []) + ' ' + (r.ok ? B.print(r.blocks) === LINES : r.message); }, 'OK each Steps[rung, rung] true');
run('a branch in a branch is refused with its line', () => refused(';x\nA -> [B -> [C -> OUT X] [D -> OUT Y]] [E -> OUT Z]'), /^OK line 2: rung: .*one level only/);
