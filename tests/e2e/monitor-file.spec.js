// Monitoring tab: a screen exported from one project and imported into another, with the real buttons and dialogs.
const fs = require('fs'), path = require('path');
const { test, expect } = require('./app');
const { fileMenu } = require('./ui');

const screenNames = page => page.locator('#ms-screens [data-screen]:not([data-screen=""])').allTextContents();
const openMonitoring = page => page.locator('.tree-leaf-name', { hasText: 'Monitoring' }).click();

async function chooseFile(page, file) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('[data-file="import"]').click();
  await (await chooser).setFiles(file);
}

test('export one screen, import it into a new project, Undo', async ({ app }) => {
  const page = app.page;
  await page.keyboard.press('Control+b'); // the project panel is closed at first
  await openMonitoring(page);
  await page.locator('#ms-lib [data-new="rect"]').click();
  await page.locator('#ms-lib [data-new="lamp"]').click();
  await page.locator('#ms-screens [data-screen=""]').click();
  expect(await screenNames(page)).toEqual(['Màn hình 1', 'Màn hình 2']);

  // The dialog has the screen shown ticked; with none ticked there is nothing to export.
  await page.locator('[data-file="export"]').click();
  const dialog = page.locator('.ui-dialog'), ok = dialog.getByRole('button', { name: 'Export' });
  await expect(dialog.locator('[data-at="1"]')).toBeChecked();
  await dialog.locator('[data-at="1"]').uncheck();
  await expect(ok).toBeDisabled();
  await dialog.locator('[data-at="0"]').check();
  const download = page.waitForEvent('download');
  await ok.click();
  const file = path.join(app.profile, 'screen.gfscreens'), saved = await download;
  expect(saved.suggestedFilename()).toMatch(/Màn_hình_1\.gfscreens$/);
  await saved.saveAs(file);
  expect(JSON.parse(fs.readFileSync(file, 'utf8')).monitorScreens.map(s => s.items.length)).toEqual([2]);

  await fileMenu(page, 'New Project');
  await page.getByRole('button', { name: 'Create', exact: true }).last().click();
  await page.locator('#modal-input').press('Enter');
  await openMonitoring(page);
  await expect(page.locator('#ms-svg .ms-item')).toHaveCount(0);

  // A new project has one empty screen: it makes room.
  await chooseFile(page, file);
  await expect(page.locator('.toast')).toContainText('Đã thêm 1 màn hình');
  expect(await screenNames(page)).toEqual(['Màn hình 1']);
  await expect(page.locator('#ms-svg .ms-item')).toHaveCount(2);

  // The same file again: a second screen, and Undo takes it away.
  await chooseFile(page, file);
  await expect.poll(() => screenNames(page)).toEqual(['Màn hình 1', 'Màn hình 1 (2)']);
  await page.locator('.toast-action').click();
  await expect.poll(() => screenNames(page)).toEqual(['Màn hình 1']);
  await expect(page.locator('#ms-svg .ms-item')).toHaveCount(2);
});
