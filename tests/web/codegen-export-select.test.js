// Result step: which generated files Copy all / Download ZIP / "Đánh dấu đã nạp" use (codegen/export-select.ts).
// Runs against the compiled src/web/js (npm run build:ts first; npm run test:web does both).
const fs = require('fs'), vm = require('vm'), path = require('path');
const repo = path.resolve(__dirname, '..', '..');
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(repo, 'src/web/js/codegen/export-select.js'), 'utf8') + '\nthis.S = GrafcetStudioExportSelect;', sandbox);
const S = sandbox.S.api;

const run = (name, fn, expect) => {
  let got;
  try { got = 'OK ' + fn(); } catch (e) { got = 'ERR ' + e.message; }
  const pass = expect instanceof RegExp ? expect.test(got) : got === expect;
  console.log(pass ? 'PASS' : 'FAIL', name, '=>', got);
  if (!pass) process.exitCode = 1;
};

const f = (p, kind) => ({ path: p, content: '; ' + p, kind });
const files = [
  f('Units/Unit_Loader.mnm', 'unit'),
  f('Units/Unit_Press.mnm', 'unit'),
  f('Error.mnm', 'error'),
  f('System.mnm', 'system'),
  f('Init.mnm', 'custom'),
  f('Devices/DeviceManager.mnm', 'deviceManager'),
  f('Devices/IOMapping.mnm', 'ioMapping'),
  f('Declarations/KV_Declarations.txt', 'declarations')
];
const paths = list => list.map(x => x.path).join(',');

run('no settings: every file is selected', () => S.selectedFiles(files, undefined).length, 'OK 8');

run('keys: path for unit and custom files, kind for the others, path when there is no kind',
  () => [files[0], files[4], files[2], files[7], { path: 'Main.xml' }].map(S.keyOf).join(','),
  'OK Units/Unit_Loader.mnm,Init.mnm,error,declarations,Main.xml');

run('excluded files are left out, order kept',
  () => paths(S.selectedFiles(files, { excluded: ['declarations', 'Units/Unit_Press.mnm'] })),
  'OK Units/Unit_Loader.mnm,Error.mnm,System.mnm,Init.mnm,Devices/DeviceManager.mnm,Devices/IOMapping.mnm');

run('a file added later (new custom file) starts selected',
  () => {
    const settings = { excluded: ['declarations'] };
    const later = files.concat([f('Interlock.mnm', 'custom')]);
    return S.isSelected(later[8], settings) + ' ' + S.selectedFiles(later, settings).length;
  },
  'OK true 8');

run('unticking then ticking a file round-trips',
  () => {
    let settings = S.setSelected(undefined, [files[4]], false);
    const off = JSON.stringify(settings.excluded);
    settings = S.setSelected(settings, [files[4]], true);
    return off + ' ' + JSON.stringify(settings.excluded);
  },
  'OK ["Init.mnm"] []');

run('"bỏ hết" then "tất cả" over this generation keeps keys of files not generated now',
  () => {
    let settings = { excluded: ['Units/Unit_Old.mnm'] };
    settings = S.setSelected(settings, files, false);
    const none = S.selectedFiles(files, settings).length;
    settings = S.setSelected(settings, files, true);
    return none + ' ' + JSON.stringify(settings.excluded);
  },
  'OK 0 ["Units/Unit_Old.mnm"]');

run('Error is keyed by kind: unticked once, it stays unticked under any path',
  () => S.isSelected(f('Error.mnm', 'error'), S.setSelected(undefined, [f('Error.mnm', 'error')], false)) + ' ' +
    S.isSelected(f('Other/Error.mnm', 'error'), { excluded: ['error'] }),
  'OK false false');

run('normalize drops junk and duplicates',
  () => JSON.stringify(S.normalize({ excluded: ['a', 'a', '', 3, null, 'b'] })) + ' ' + JSON.stringify(S.normalize('x')),
  'OK {"excluded":["a","b"]} {"excluded":[]}');

run('groups in order Units / Hệ thống / Thiết bị / Khai báo / Tự thêm, empty groups dropped',
  () => S.groupFiles(files).map(g => g.label + ':' + g.files.length).join(','),
  'OK Units:2,Hệ thống:2,Thiết bị:2,Khai báo:1,Tự thêm:1');

run('files without a kind go to Khác; only Tự thêm is marked custom',
  () => S.groupFiles([{ path: 'Main.xml' }, f('Init.mnm', 'custom')]).map(g => g.id + ':' + g.custom).join(','),
  'OK custom:true,other:false');
