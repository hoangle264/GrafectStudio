// Constants named in the flows (flow-constants.ts): suggestions, values, and names nobody declares.
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console };
vm.createContext(sandbox);
for (const [file, name] of [['flow-status', 'GrafcetStudioFlowStatus'], ['flow-constants', 'GrafcetStudioConstants']])
  vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/editor/' + file + '.js'), 'utf8') + '\nthis.' + name + ' = ' + name + ';', sandbox);
const C = sandbox.GrafcetStudioConstants;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const constants = [{ name: 'P_GAP', value: '2', comment: 'Điểm gắp' }, { name: 'R_X', value: '1.5', comment: '' }, { name: 'T_WAIT', value: 'T#2s', comment: '' }, { name: 'EMPTY', value: '', comment: '' }];

run('values: numbers only, and not a name that is a variable', () => JSON.stringify([...C.numbers(constants, ['r_x'])]) + C.numbers(undefined).size, 'OK [["p_gap",2]]0');

const options = typed => { const list = C.assignOptions(typed, constants); return list && list[0].value + '|' + list[0].label; };
run('suggestions: none before :=', () => [options('SV01.Cmd'), options('')].join(), 'OK ,');
run('suggestions: the whole text, spaces as typed', () => ['A.No :=', 'A.No := ', 'A.No:=P_', 'A.No :=  P'].map(options).join(' ; '),
  'OK A.No := P_GAP|2 | Điểm gắp ; A.No := P_GAP|2 | Điểm gắp ; A.No:=P_GAP|2 | Điểm gắp ; A.No :=  P_GAP|2 | Điểm gắp');

const flow = (values, conditions = [], known = ['SV01', 'Count', 'P_GAP', 'Trạng_thái']) => ({ flow: 'Auto', known,
  steps: [{ number: 3, actions: values.map(value => ({ variable: 'SV01.Cmd.PointNo', value })) }], transitions: conditions.map(condition => ({ condition })) });
const names = (...args) => C.undeclared([flow(...args)]).map(u => u.name).join();
run('undeclared: a mistyped constant, and where', () => JSON.stringify(C.undeclared([flow(['P_GAPP'], ['CMP(Count, p_gapp, >=)'])])), 'OK [{"name":"P_GAPP","where":["Auto › step 3","Auto › CMP(Count, p_gapp, >=)"]}]');
run('undeclared: not variables, members, constants of any case', () => names(['P_GAP', 'p_gap', 'count', 'SV01.Status.No', 'Trạng_thái', 'Count + P_GAP', null, '']), 'OK ');
run('undeclared: not numbers, addresses, times, texts, functions', () => names(['5', '-3', '1.5E-3', '#10', 'K5', '$FF', '16#FF', 'T#2s', 'DM100', 'DM100.D', 'DM100:Z1', '@MR000', 'TRUE', "'abc def'", 'ABS(Count)', '(Count-1)*2']), 'OK ');
run('undeclared: inside a sum', () => names(['Count + STEP_X']), 'OK STEP_X');
run('undeclared: in conditions only the compares are looked at', () => names([], ['LS_X & !(CMP(Count, C_MAX, >=) | CMP(X9_, 5, =))', 'CMP(', '']), 'OK C_MAX,X9_');
run('names the Constants sheet can hold: not members, not numbers', () => ['P_GAP', 'Điểm_1', '@A#1', 'X9_.No', 'A B', '12', ''].filter(C.canDeclare).join(), 'OK P_GAP,Điểm_1,@A#1');
