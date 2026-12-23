// Ladder rung <-> "->" line (docs/DESIGN_TEMPLATE_BLOCKS.md): the printer's canonical form reads back to the
// same rung; anything the printer would not write is refused. Runs against the compiled src/web/js.
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/codegen/ladder-expr.js'), 'utf8') + '\nthis.L = GrafcetStudioLadderExpr.api;', sandbox);
const L = sandbox.L;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const roundTrip = line => {
  const result = L.parseRung(line);
  if (!result.ok) throw new Error(result.error);
  const printed = L.printRung(result.rung);
  return printed === line ? 'same' : 'printed ' + printed;
};
const refuse = line => {
  const result = L.parseRung(line);
  return result.ok ? 'accepted ' + L.printRung(result.rung) : result.error;
};
/** Compact shape of a series: kinds, with guards, loops and branches spelled out. */
const shape = items => items.map(item => {
  if (item.kind === 'par') return 'par[' + item.branches.map(b => b.kind === 'orEach' ? `orEach ${b.list}${b.filter ? '?' + b.filter : ''}{${shape(b.body)}}` : shape(b.items)).join(' | ') + ']';
  if (item.kind === 'andEach') return `andEach ${item.list}${item.filter ? '?' + item.filter : ''}{${shape(item.body)}}`;
  const guard = item.guard ? `if ${item.guard}: ` : '';
  if (item.kind === 'tag') return guard + (item.nc ? 'NC ' : '') + item.ref + (item.edge ? '^' + item.edge : '');
  if (item.kind === 'cmp') return guard + `CMP ${item.a} ${item.op} ${item.b}`;
  return guard + 'expr ' + item.path;
}).join(', ');
const parsed = line => {
  const result = L.parseRung(line);
  if (!result.ok) throw new Error(result.error);
  return shape(result.rung.series) + ' -> ' + result.rung.coils.map(c => c.instr + ' ' + c.operands.join(' ')).join(', ');
};

const STEP_DONE = '{{DoneAddress}}{{#each Actions}}{{#if Complete.Address}} & {{Complete.Address}}{{/if}}{{/each}}{{#if OutTransitionCondition}} & ({{OutTransitionCondition}}){{/if}} -> OUT {{NextExecAddress}}';
const CYLINDER = '({{#each FlowGroups}} | ({{StepCondition}}){{#if flowVariable.signalAddresses.Skip}} & !{{flowVariable.signalAddresses.Skip}}{{/if}}{{/each}}{{#each FlowCommands}}{{#if IsNumericStep}} | CMP({{StepVar}}, #{{StepValue}}, =){{/if}}{{/each}}) -> SET {{PhysicalOutputRef}}, RES {{../SignalAddresses.Cmd.CtrlHome}}';

// ---- canonical lines read back unchanged ----
for (const [name, line] of [
  ['NC contact from the parent scope', '!{{../flowVariable.signalAddresses.Busy}} -> OUT {{ExecAddress}}'],
  ['series of field and address', '{{ExecAddress}} & CR2003 -> SET {{../flowVariable.signalAddresses.Skip}}'],
  ['step done: AND loop with filter, guarded expression', STEP_DONE],
  ['cylinder: two OR loops, several outputs', CYLINDER],
  ['nested parallel', 'A & (B | C & D) & !E -> OUT Y'],
  ['edges', 'X^P & !Y^F -> SET Z'],
  ['MOV', '{{ExecAddress}} -> MOV {{DelayTime}} {{../flowVariable.signalAddresses.DelayStep}}'],
  ['compare with a chip after #', 'CMP({{StepVar}}, #{{StepValue}}, =) & A -> OUT B'],
  ['branch then OR loop', '(A | B & C{{#each L}} | {{x}}{{/each}}) -> OUT Y'],
  ['OR loop then branch', '({{#each L}} | {{x}} & !{{y}}{{/each}} | A) -> RST Y'],
  ['AND loop whose body is a parallel', 'A{{#each L}} & ({{x}} | {{y}}){{/each}} -> OUT Y']
]) run('round trip: ' + name, () => roundTrip(line), 'OK same');

// ---- what the rung is ----
run('step done reads as contact, AND loop, guarded expression', () => parsed(STEP_DONE),
  'OK {{DoneAddress}}, andEach Actions?Complete.Address{{{Complete.Address}}}, if OutTransitionCondition: expr OutTransitionCondition -> OUT {{NextExecAddress}}');
run('cylinder reads as one parallel of two OR loops and two outputs', () => parsed(CYLINDER),
  'OK par[orEach FlowGroups{expr StepCondition, if flowVariable.signalAddresses.Skip: NC {{flowVariable.signalAddresses.Skip}}} | orEach FlowCommands?IsNumericStep{CMP {{StepVar}} = #{{StepValue}}}] -> SET {{PhysicalOutputRef}}, RES {{../SignalAddresses.Cmd.CtrlHome}}');
run('& binds tighter than | inside a group', () => parsed('(A & B | C) -> OUT Y'), 'OK par[A, B | C] -> OUT Y');

// ---- printer from a model ----
run('printer: guard and loops write their joiner first', () => L.printRung({
  series: [
    { kind: 'tag', ref: '{{A}}', nc: false },
    { kind: 'andEach', list: 'L', body: [{ kind: 'tag', ref: '{{x}}', nc: true }] },
    { kind: 'tag', ref: 'MR1', nc: false, guard: 'G' },
    { kind: 'par', branches: [{ kind: 'orEach', list: 'M', filter: 'F', body: [{ kind: 'expr', path: 'E' }] }, { kind: 'series', items: [{ kind: 'tag', ref: 'B', nc: false }] }] }
  ],
  coils: [{ instr: 'SET', operands: ['{{Out}}'] }, { instr: 'MOV', operands: ['#1', 'DM0'] }]
}), 'OK {{A}}{{#each L}} & !{{x}}{{/each}}{{#if G}} & MR1{{/if}} & ({{#each M}}{{#if F}} | ({{E}}){{/if}}{{/each}} | B) -> SET {{Out}}, MOV #1 DM0');

// ---- refused: not drawable or not canonical ----
for (const [name, line, expect] of [
  ['NOT of a group', '!(A | B) -> OUT Y', /cannot be drawn/],
  ['brackets around one row', '(A & B) -> OUT Y', /not needed/],
  ['empty condition', ' -> OUT Y', /empty/],
  ['MOV with one operand', 'A -> MOV X', /source and a destination/],
  ['unknown output', 'A -> FOO X', /not an output/],
  ['guarded contact first', '{{#if G}} & A{{/if}} -> OUT Y', /cannot be the first/],
  ['loop first', '{{#each L}} & {{x}}{{/each}} -> OUT Y', /cannot be the first/],
  ['hand-written join with #unless', '{{#each L}}{{x}}{{#unless @last}} & {{/unless}}{{/each}} -> OUT Y', /cannot be drawn/],
  ['helper in a guard', '{{DoneAddress}}{{#if (eq a "b")}} & A{{/if}} -> OUT Y', /only a field name/],
  ['double operator', 'A & & B -> OUT Y', /expected a contact/],
  ['no arrow', 'A & B', /no "->"/],
  ['negated compare', '!CMP(A, B, =) -> OUT Y', /cannot be drawn/]
]) run('refused: ' + name, () => refuse(line), new RegExp('^OK .*' + expect.source));

// ---- editing (P3): element paths, insert / remove / parallel / coils, normalizing ----
const rungOf = line => { const r = L.parseRung(line); if (!r.ok) throw new Error(r.error); return r.rung; };
const edited = (line, edit) => L.printRung(L.editRung(rungOf(line), edit));
const T = (ref, nc) => ({ kind: 'tag', ref, nc: !!nc });

run('element path into a parallel branch', () => JSON.stringify(L.elemAt(rungOf('A & (B | C & D) -> OUT Y'), L.parsePath('1/b/1/1'))), 'OK {"kind":"tag","ref":"D","nc":false}');
run('loop lists around a path', () => L.loopLists(rungOf(CYLINDER), L.parsePath('0/b/0/1')).join(','), 'OK FlowGroups');
run('an OR-loop branch reads its own list outside', () => L.loopLists(rungOf(CYLINDER), L.parsePath('0/b/1')).length, 'OK 0');
run('insert a contact in series', () => edited('A & B -> OUT Y', { op: 'insert', listPath: [], index: 1, elem: T('X') }), 'OK A & X & B -> OUT Y');
run('+ OR on a contact wraps it in a group', () => edited('A & B -> OUT Y', { op: 'parallel', path: [1], branch: { kind: 'series', items: [T('C')] } }), 'OK A & (B | C) -> OUT Y');
run('+ OR on a contact alone in a branch adds to that group', () => edited('A & (B | C) -> OUT Y', { op: 'parallel', path: [1, 'b', 0, 0], branch: { kind: 'series', items: [T('D')] } }), 'OK A & (B | D | C) -> OUT Y');
run('+ OR in a longer branch nests a group', () => edited('(A & B | C) -> OUT Y', { op: 'parallel', path: [0, 'b', 0, 1], branch: { kind: 'series', items: [T('D')] } }), 'OK (A & (B | D) | C) -> OUT Y');
run('+ OR loop branch', () => edited('A -> OUT Y', { op: 'parallel', path: [0], branch: { kind: 'orEach', list: 'L', body: [T('{{x}}')] } }), 'OK (A{{#each L}} | {{x}}{{/each}}) -> OUT Y');
run('removing a branch melts a two-branch group', () => edited('A & (B | C) -> OUT Y', { op: 'remove', path: [1, 'b', 1, 0] }), 'OK A & B -> OUT Y');
run('removing the last contact of a loop removes the loop', () => edited('A{{#each L}} & {{x}}{{/each}} -> OUT Y', { op: 'remove', path: [1, 'body', 0] }), 'OK A -> OUT Y');
run('remove an OR-loop branch', () => edited(CYLINDER, { op: 'removeBranch', path: [0, 'b', 1] }),
  'OK ({{#each FlowGroups}} | ({{StepCondition}}){{#if flowVariable.signalAddresses.Skip}} & !{{flowVariable.signalAddresses.Skip}}{{/if}}{{/each}}) -> SET {{PhysicalOutputRef}}, RES {{../SignalAddresses.Cmd.CtrlHome}}');
run('replace: NO -> NC', () => edited('A & B -> OUT Y', { op: 'replace', path: [1], elem: T('B', true) }), 'OK A & !B -> OUT Y');
run('add, change and remove outputs', () => {
  let r = L.editRung(rungOf('A -> OUT Y'), { op: 'coil', index: 1, coil: { instr: 'MOV', operands: ['#1', 'DM0'] }, insert: true });
  r = L.editRung(r, { op: 'coil', index: 0, coil: { instr: 'SET', operands: ['Y'] } });
  const both = L.printRung(r);
  r = L.editRung(r, { op: 'coil', index: 0, coil: null });
  return both + ' / ' + L.printRung(r);
}, 'OK A -> SET Y, MOV #1 DM0 / A -> MOV #1 DM0');
run('the last output cannot be removed', () => edited('A -> OUT Y', { op: 'coil', index: 0, coil: null }), /^ERR a rung needs at least one output/);
run('the last contact cannot be removed', () => edited('A -> OUT Y', { op: 'remove', path: [0] }), /^ERR a rung needs at least one contact/);
run('operands: address, chip, mixed; not a helper', () => ['MR100', '{{a.b}}', '#{{v}}', 'T#2S', '{{#if x}}', 'A B'].map(L.isOperand).join(','), 'OK true,true,true,true,false,false');

// ---- FB box: "cond -> FB", its lines as typed, END_FB ----
const FB = '{{ExecAddress}} & !{{../Skip}} -> FB\nFBCALL {{input1}} ??? true {{input2}}\n  second  line\nEND_FB';
run('FB box: round trip', () => L.printRung(rungOf(FB)) === FB ? 'same' : L.printRung(rungOf(FB)), 'OK same');
run('FB box: lines kept as typed, no outputs', () => { const r = rungOf(FB); return r.fb.join('|') + ' coils=' + r.coils.length + ' contacts=' + r.series.length; },
  'OK FBCALL {{input1}} ??? true {{input2}}|  second  line coils=0 contacts=2');
run('FB box without a condition: called always', () => { const r = rungOf('-> FB\nFBCALL X\nEND_FB'); return r.series.length + ' ' + L.printRung(r).split('\n').join(' | '); },
  'OK 0 -> FB | FBCALL X | END_FB');
run('FB box: last contact can be deleted (the box is then called always)', () => L.printRung(L.editRung(rungOf('A -> FB\nFBCALL X\nEND_FB'), { op: 'remove', path: [0] })).split('\n')[0], 'OK -> FB');
run('FB box: no other output can be added', () => L.editRung(rungOf('A -> FB\nFBCALL X\nEND_FB'), { op: 'coil', index: 0, coil: { instr: 'OUT', operands: ['Y'] }, insert: true }), /^ERR an FB box stands alone/);
for (const [name, text, expect] of [
  ['no END_FB', 'A -> FB\nFBCALL X', /ends with an END_FB/],
  ['empty box', 'A -> FB\nEND_FB', /the FB box is empty/],
  ['empty line inside', 'A -> FB\nFBCALL X\n\nEND_FB', /line 2 is empty/],
  ['IF inside the box', 'A -> FB\nFBCALL {{#if x}}X{{/if}}\nEND_FB', /only a field is allowed/],
  ['helper inside the box', 'A -> FB\nFBCALL {{eq a b}}\nEND_FB', /only a field is allowed/],
  ['two lines without FB', 'A -> OUT Y\nB', /one line/]
]) run('FB box refused: ' + name, () => refuse(text), new RegExp('^OK .*' + expect.source));

// ---- compare taken from a field: CMP(a, b, {{{compare}}}) ----
const CMP_FIELD = '{{active}} & CMP({{errorIdSignal}}, #{{errorCode}}, {{{compare}}}) -> OUT {{errorName}}';
run('round trip: compare from a field', () => roundTrip(CMP_FIELD), 'OK same');
run('compare from a field reads as a CMP with that op', () => { const c = rungOf(CMP_FIELD).series[1]; return c.kind + ' ' + c.op + ' ' + L.cmpField(c.op); }, 'OK cmp {{{compare}}} compare');
run('a fixed compare is not a field', () => String(L.cmpField('>=')), 'OK null');
for (const [name, line, expect] of [
  ['spaces inside {{{ }}}', 'CMP(A, B, {{{ compare }}}) -> OUT Y', /only a field name/],
  ['helper inside {{{ }}}', 'CMP(A, B, {{{eq a b}}}) -> OUT Y', /only a field name/],
  ['{{{field}}} as a contact', 'A & {{{x}}} -> OUT Y', /only for the compare of CMP/],
  ['{{field}} as the compare', 'CMP(A, B, {{compare}}) -> OUT Y', /compare operator/]
]) run('refused: ' + name, () => refuse(line), new RegExp('^OK .*' + expect.source));

// ---- field names with a dot: signalAddresses.[Cmd.Lock] ----
const node = (name, ...children) => ({ name, children });
const flat = node('', node('signalAddresses', node('Skip'), node('Cmd.Lock')), node('Steps', node('Name')));
const nested = node('', node('signalAddresses', node('Cmd.Lock'), node('Cmd', node('Lock'))));
const find = (root, text) => {
  let at = root;
  for (const part of L.pathSegments(text)) at = at && L.fieldStep(at, part);
  return at ? at.name || '(root)' : 'null';
};
run('segment: only names Handlebars would split get brackets', () => ['Skip', 'Cmd.Lock', '@key', 'my-name'].map(L.pathSegment).join(' '), 'OK Skip [Cmd.Lock] @key [my-name]');
run('segments: dots inside brackets do not split', () => L.pathSegments('a.[Cmd.Lock].b').join(' | '), 'OK a | [Cmd.Lock] | b');
run('bracketed name is found on a flat map', () => find(flat, 'signalAddresses.[Cmd.Lock]'), 'OK Cmd.Lock');
run('without brackets it is not found on a flat map', () => find(flat, 'signalAddresses.Cmd.Lock'), 'OK null');
run('both forms are found on a nested map', () => find(nested, 'signalAddresses.[cmd.lock]') + ' ' + find(nested, 'signalAddresses.Cmd.Lock'), 'OK Cmd.Lock Lock');
run('a wrong bracketed name is not found', () => find(flat, 'signalAddresses.[Cmd.Nope]'), 'OK null');
run('list index stays on the list', () => find(flat, 'Steps.[0].Name'), 'OK Name');
run('typed path: cuts, longest parent first', () => L.typedSplits('a.Cmd.Lo').map(s => s.parent + '+' + s.prefix).join(' '), 'OK a.Cmd+Lo a+Cmd.Lo +a.Cmd.Lo');
run('typed path: open bracket is not cut', () => L.typedSplits('a.[Cmd.Lo').map(s => s.parent + '+' + s.prefix).join(' '), 'OK a+[Cmd.Lo +a.[Cmd.Lo');
run('bracketed paths are fields', () => ['a.[Cmd.Lock]', '../[Cmd.Lock]', '[Cmd.Lock]'].map(L.isPath).join(), 'OK true,true,true');
run('bracketed operand round trip', () => roundTrip('{{a.[Cmd.Lock]}}{{#if [Cmd.Skip]}} & !{{[Cmd.Skip]}}{{/if}} -> OUT {{../b.[Cmd.Out]}}'), 'OK same');
