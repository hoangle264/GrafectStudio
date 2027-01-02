// "Nạp vào KV STUDIO": what is sent to the host, and its plan and result in words (codegen/kv-load.ts).
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/codegen/kv-load.js'), 'utf8') + '\nthis.K = GrafcetStudioKvLoad;', sandbox);
const K = sandbox.K.api;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const mnm = (p, name) => ({ path: p, content: `DEVICE:57\r\n;MODULE:${name}\r\nLD MR0\r\n`, rungs: [] });
const files = [mnm('Units/A.mnm', 'A'), { path: 'KV_Declarations.txt', content: 'x' }, { path: 'Main.xml', content: ';MODULE:X', rungs: [] }, { path: 'B.mnm', content: 'LD MR0', rungs: [] }];

run('only Keyence modules can be loaded', () => K.loadable(files).map(f => f.path).join(), 'OK Units/A.mnm');
run('a flow with branches blocks the load', () => K.blockedBy(['x', 'DO NOT LOAD the step code...']), 'OK DO NOT LOAD the step code...');
run('other warnings do not', () => K.blockedBy(['1 name is not declared']) === '', 'OK true');
run('each file goes with its loaded text', () => JSON.stringify(K.requestFiles([files[0], mnm('C.mnm', 'C')],
  { markedAt: '', files: [{ path: 'Units/A.mnm', rungs: [{ text: 'LD MR1' }, { text: 'OUT MR2' }] }] }).map(f => f.loaded)), 'OK ["LD MR1\\r\\nOUT MR2",null]');
run('no loaded mark at all', () => K.requestFiles([files[0]], null)[0].loaded, 'OK null');
run('ticked only when nothing of the user can be lost', () => ['new', 'same', 'unchanged', 'edited', 'noBaseline', 'unknown'].filter(s => K.stateText(s).ticked).join(), 'OK new,unchanged');
run('a difference in words', () => K.differenceText({ line: 3, wanted: null, actual: 'AND MR9' }, 'lúc nạp', 'bây giờ'), 'OK Dòng 3: lúc nạp không có → bây giờ AND MR9');

const mod = (module, action, verified, error = null) => ({ module, path: module + '.mnm', action, verified, differences: [], error });
const result = (modules, more = {}) => ({ project: 'P', backup: 'B', modules, exportError: null, othersChanged: [], ...more });
const text = r => { const t = K.resultText(r); return t.ok + ' ' + t.message.split('\n')[0]; };
run('all read back equal', () => text(result([mod('A', 'replaced', true), mod('B', 'skipped', false)])), 'OK true Đã ghi 1 module, đọc lại từ KV STUDIO khớp hết.');
run('one reads back different', () => text(result([mod('A', 'replaced', true), mod('B', 'added', false)])), 'OK false Đã ghi 2 module, nhưng 1 module đọc lại không khớp.');
run('not converted: never called loaded', () => text(result([mod('A', 'replaced', false)], { exportError: 'Error 214' })), /^OK false Đã ghi 1 module nhưng chưa kiểm được/);
run('stopped half way', () => text(result([mod('A', 'replaced', true), mod('B', 'failed', false, 'x'), mod('C', 'notReached', false)])), 'OK false Dừng giữa chừng: đã ghi 1 module, 1 module lỗi, 1 module chưa làm.');
run('a module left half replaced: not saved, no advice about variables', () => { const t = K.resultText(result([mod('A', 'replaced', false), mod('B', 'failed', false, 'x')], { unsaved: true })); return [t.ok, /chưa lưu project/.test(t.message), /khai báo|Kiểm các dòng/.test(t.message)].join(); }, 'OK false,true,false');
run('another module changed', () => { const t = K.resultText(result([mod('A', 'replaced', true)], { othersChanged: ['Main'] })); return t.ok + ' ' + /ngoài ý muốn: Main/.test(t.message); }, 'OK false true');
run('what to go back to, with and without a backup', () => ['B', null].map(backup => /mở bản sao lưu/.test(K.resultText(result([mod('A', 'replaced', true)], { othersChanged: ['Main'], backup })).message)).join(), 'OK true,false');
run('only verified modules are marked loaded', () => K.verifiedPaths(result([mod('A', 'replaced', true), mod('B', 'added', false), mod('C', 'skipped', true), mod('D', 'skipped', false)])).join(), 'OK A.mnm,C.mnm');
