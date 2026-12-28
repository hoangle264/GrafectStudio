// Generate Code lists names nothing declares; one button writes them to the Constants sheet of the linked workbook.
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const { test, expect } = require('./app');
const { addFlow } = require('./ui');

const sample = path.resolve(__dirname, '..', '..', 'docs', 'samples', 'excel', 'GrafcetStudio_Variables_Template.xlsx');
const hashOf = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test('names used as constants are added to the linked workbook, the unticked one is not', async ({ app }) => {
  const page = app.page, file = path.join(app.profile, 'Line_Variables.xlsx');
  fs.copyFileSync(sample, file);
  const before = hashOf(file);
  await addFlow(page, 3);
  await page.evaluate(() => {
    ['P_GAP', 'P_GAPP', 'SVX.No'].forEach((value, i) => { state.steps[i].actions = [{ variable: 'A', value, qualifier: 'N' }]; });
    flushState();
  });

  // Not linked: the list says how to get the button.
  await page.getByRole('button', { name: 'Generate Code' }).first().click();
  await page.getByRole('button', { name: 'Next: Scope' }).click();
  const box = page.locator('#cg-names'), add = page.locator('#cg-add-constants');
  await expect(box).toContainText('3 tên không phải biến');
  await expect(box).toContainText('Liên kết project với file Excel');
  await expect(add).toHaveCount(0);

  // The file dialog is Windows' own, so the link is set here. A wrong hash = the file was changed in Excel since.
  await page.evaluate(([path, fileHash]) => { project.workbookLink = GrafcetStudioWorkbookSync.makeLink(path, 'Keyence', fileHash, wbProjectHash(), new Date()); cgGoStep(2); }, [file, 'deadbeef']);
  await expect(add).toHaveText('Thêm vào sheet Constants (2)');
  await expect(box.locator('input')).toHaveCount(2);
  await box.locator('[data-constant="P_GAPP"]').uncheck();
  await add.click();
  await expect(page.locator('.toast')).toContainText('changed after the last sync');
  expect(hashOf(file)).toBe(before);
  await expect(add).toBeEnabled();

  await page.evaluate(hash => { project.workbookLink.fileHash = hash; }, before);
  await expect(add).toHaveText('Thêm vào sheet Constants (1)');
  await add.click();
  await expect(page.locator('.toast')).toContainText('Đã thêm 1 tên vào sheet Constants');
  await expect(box).toContainText('2 tên không phải biến');
  expect(await page.evaluate(() => project.constants)).toEqual([{ name: 'P_GAP', value: '', comment: '' }]);
  expect(hashOf(file)).not.toBe(before);
  expect(await page.evaluate(() => project.workbookLink.fileHash.toLowerCase())).toBe(hashOf(file));
  const backups = path.join(app.profile, 'Line_Variables_backup');
  expect(fs.readdirSync(backups).map(name => hashOf(path.join(backups, name)))).toEqual([before]);

  // The sheet and the project agree: Sync lists no constant to add or remove.
  await page.evaluate(() => showWorkbookSync());
  await expect(page.locator('.ws-modal')).toContainText('STRUCT DATA');
  await expect(page.locator('.ws-modal')).not.toContainText('CONSTANTS (');
});
