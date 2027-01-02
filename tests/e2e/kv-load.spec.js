// "Nạp vào KV STUDIO" in the Result step, with code from the real generator. KV STUDIO itself is played by the test:
// the KV_STUDIO messages are caught in the page, so the KV STUDIO of this computer is never touched.
const path = require('path');
const { test, expect } = require('./app');

const samples = path.resolve(__dirname, '..', '..', 'docs', 'samples', 'flow-handshake');

async function generateDemo(page) {
  await page.locator('#file-input').setInputFiles(path.join(samples, 'Handshake_Demo.grafcet2'));
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.locator('.gf-step').first()).toBeVisible();
  await page.locator('.topbar, header, body').getByRole('button', { name: 'Generate Code' }).first().click();
  await page.evaluate(root => {
    document.getElementById('cg-device-library-path').value = '';
    document.getElementById('cg-template-root-path').value = root;
  }, path.join(__dirname, 'hbs'));
  await page.evaluate(() => cgGoStep(2));
  await page.getByRole('button', { name: 'Generate all units' }).click();
  await expect(page.locator('#cg-stat')).toHaveText(/Generated \d+ file/);
  await page.evaluate(() => {
    window.kvSent = [];
    const host = chrome.webview, post = host.postMessage.bind(host);
    host.postMessage = m => { if (m && m.type === 'KV_STUDIO') window.kvSent.push(m.payload); else post(m); };
  });
}

const sent = page => page.evaluate(() => window.kvSent[window.kvSent.length - 1]);
const answer = (page, message) => page.evaluate(m => receiveKvStudio(m), message);
const dialog = page => page.locator('.ui-dialog');

test('check, plan, write: asks twice, marks only what was read back', async ({ app }) => {
  const page = app.page;
  await generateDemo(page);
  await page.locator('#cg-kv-load').click();
  expect(await sent(page)).toEqual({ action: 'check' });
  await expect(page.locator('#ui-busy')).toBeVisible();

  await answer(page, { kind: 'projects', projects: [{ project: 'Line1', model: 'KV-8000', mode: 'Editor', dirty: true }] });
  await expect(page.locator('#ui-busy')).toHaveCount(0);
  await expect(dialog(page)).toContainText('"Line1" (KV-8000)');
  await expect(page.locator('#kv-load-backup')).toBeChecked();
  expect(await page.locator('.kv-load-option').evaluate(o => o.querySelector('input').offsetWidth < 30 && o.querySelector('span').offsetWidth > 250)).toBe(true);
  if (process.env.KV_SHOT) await page.screenshot({ path: process.env.KV_SHOT.replace('.png', '-ask.png') });
  await page.getByRole('button', { name: 'Lưu và kiểm tra' }).click();
  const prepare = await sent(page);
  expect(`${prepare.action} ${prepare.project} ${prepare.backup}`).toBe('prepare Line1 true');
  expect(prepare.files.length).toBeGreaterThan(0);
  expect(prepare.files.every(f => /;MODULE:/.test(f.content) && f.loaded === null)).toBe(true);

  // The same file three times over: what matters here is how each state is offered.
  const file = prepare.files[0].path;
  const item = (module, state, differences = []) => ({ module, path: file, state, differences });
  await answer(page, { kind: 'plan', plan: { id: 'p1', project: 'Line1', backup: 'C:\\Line1_backup\\Line1_1', exportError: null,
    modules: [item('New', 'new'), item('Hand', 'edited', [{ line: 2, wanted: 'OUT MR5', actual: 'AND MR9' }]), item('Same', 'same')] } });
  // The folder opens while the dialog stays; a folder that is gone is said without closing it.
  await dialog(page).getByRole('button', { name: 'Mở thư mục sao lưu' }).click();
  expect(await sent(page)).toEqual({ action: 'openBackup' });
  await expect(page.locator('#ui-busy')).toHaveCount(0);
  await answer(page, { kind: 'notice', message: 'Không còn bản sao lưu: C:\\Line1_backup' });
  await expect(page.locator('.toast').last()).toContainText('Không còn bản sao lưu');
  await expect(dialog(page)).toHaveCount(1);
  const boxes = dialog(page).locator('input[type=checkbox]');
  expect(await boxes.evaluateAll(list => list.map(b => [b.checked, b.disabled]))).toEqual([[true, false], [false, false], [false, true]]);
  await expect(dialog(page)).toContainText('Dòng 2: lúc nạp OUT MR5 → bây giờ AND MR9');
  // The note beside each module is readable: .modal once stretched the tick boxes over the whole row.
  expect(await dialog(page).locator('.kv-load-row').evaluateAll(rows => rows.every(r => r.querySelector('.kv-load-note').offsetWidth > 200 && r.querySelector('input').offsetWidth < 30))).toBe(true);
  if (process.env.KV_SHOT) await page.screenshot({ path: process.env.KV_SHOT });
  await boxes.nth(0).uncheck();
  await expect(dialog(page).locator('.btn.a')).toBeDisabled();
  await boxes.nth(1).check();
  await dialog(page).getByRole('button', { name: 'Ghi 1 module' }).click();
  expect(await sent(page)).toEqual({ action: 'write', id: 'p1', modules: ['Hand'] });

  await answer(page, { kind: 'progress', text: 'Đang nạp Hand (1/1)…' });
  await expect(page.locator('#ui-busy')).toContainText('Đang nạp Hand');
  await answer(page, { kind: 'result', result: { project: 'Line1', backup: 'C:\\Line1_backup\\Line1_1', exportError: null, othersChanged: [],
    modules: [{ module: 'Hand', path: file, action: 'replaced', verified: true, differences: [], error: null }] } });
  await expect(dialog(page)).toContainText('đọc lại từ KV STUDIO khớp hết');
  await expect(dialog(page)).toContainText('Chưa Transfer xuống PLC');
  await expect(dialog(page).getByRole('button', { name: 'Mở thư mục sao lưu' })).toBeVisible();
  await page.getByRole('button', { name: 'Đóng' }).click();
  expect(await page.evaluate(() => [project.kvStudioProject, project.loadedBaseline.files.map(f => f.path)])).toEqual(['Line1', [file]]);

  // Another project open the next time: said before anything is saved.
  await page.locator('#cg-kv-load').click();
  await answer(page, { kind: 'projects', projects: [{ project: 'Line2', model: 'KV-8000', mode: 'Editor', dirty: false }] });
  await expect(dialog(page)).toContainText('Lần trước code này nạp vào "Line1", giờ KV STUDIO đang mở "Line2"');
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect((await sent(page)).action).toBe('check');
});

test('without a backup: asked for, said in both dialogs, remembered', async ({ app }) => {
  const page = app.page;
  await generateDemo(page);
  const file = await page.evaluate(() => cgAllFiles().find(f => /\.mnm$/.test(f.path)).path);
  const ask = async () => {
    await page.locator('#cg-kv-load').click();
    await answer(page, { kind: 'projects', projects: [{ project: 'Line1', model: 'KV-8000', mode: 'Editor', dirty: false }] });
  };
  await ask();
  await page.locator('#kv-load-backup').uncheck();
  await expect(dialog(page)).toContainText('không có bản nào để quay lại');
  // Cancelled: the choice is not kept.
  await page.getByRole('button', { name: 'Cancel' }).click();
  await ask();
  await expect(page.locator('#kv-load-backup')).toBeChecked();
  await page.locator('#kv-load-backup').uncheck();
  await page.getByRole('button', { name: 'Lưu và kiểm tra' }).click();
  expect((await sent(page)).backup).toBe(false);

  await answer(page, { kind: 'plan', plan: { id: 'p1', project: 'Line1', backup: null, exportError: null, modules: [{ module: 'New', path: file, state: 'new', differences: [] }] } });
  await expect(dialog(page)).toContainText('Không sao lưu lần này');
  await expect(dialog(page).getByRole('button', { name: 'Mở thư mục sao lưu' })).toHaveCount(0);
  if (process.env.KV_SHOT) await page.screenshot({ path: process.env.KV_SHOT.replace('.png', '-none.png') });
  await dialog(page).getByRole('button', { name: 'Ghi 1 module' }).click();
  await answer(page, { kind: 'result', result: { project: 'Line1', backup: null, exportError: null, othersChanged: [],
    modules: [{ module: 'New', path: file, action: 'added', verified: true, differences: [], error: null }] } });
  await expect(dialog(page)).toContainText('Không sao lưu lần này');
  await page.getByRole('button', { name: 'Đóng' }).click();
  await ask();
  await expect(page.locator('#kv-load-backup')).not.toBeChecked();
});

test('a failed load marks nothing; branches and no KV STUDIO stop early', async ({ app }) => {
  const page = app.page;
  await generateDemo(page);
  const file = await page.evaluate(() => cgAllFiles().find(f => /\.mnm$/.test(f.path)).path);
  await page.locator('#cg-kv-load').click();
  await answer(page, { kind: 'result', result: { project: 'Line1', backup: 'B', exportError: 'KV STUDIO: "Error 214"', othersChanged: [],
    modules: [{ module: 'A', path: file, action: 'replaced', verified: false, differences: [], error: null }] } });
  await expect(dialog(page)).toContainText('chưa kiểm được');
  await page.getByRole('button', { name: 'Đóng' }).click();
  expect(await page.evaluate(() => !!project.loadedBaseline)).toBe(false);

  await page.locator('#cg-kv-load').click();
  await answer(page, { kind: 'projects', projects: [] });
  await expect(dialog(page)).toContainText('Chưa mở KV STUDIO');
  await page.getByRole('button', { name: 'Đóng' }).click();

  const before = await page.evaluate(() => window.kvSent.length);
  await page.evaluate(() => cgSetChecks(['DO NOT LOAD the step code of a flow with branches: FlowA']));
  await page.locator('#cg-kv-load').click();
  await expect(dialog(page)).toContainText('nhánh OR / AND');
  expect(await page.evaluate(() => window.kvSent.length)).toBe(before);
});
