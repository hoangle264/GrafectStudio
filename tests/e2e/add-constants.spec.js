// Sync from Excel offers the Constants sheet, with the names the flows use that nothing declares.
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const { test, expect } = require('./app');
const { addFlow } = require('./ui');

const sample = path.resolve(__dirname, '..', '..', 'docs', 'samples', 'excel', 'GrafcetStudio_Variables_Template.xlsx');
const hashOf = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function sync(page) {
  await page.locator('.menu-btn', { hasText: 'Tools' }).hover();
  await page.locator('.menu-pop button', { hasText: 'Sync from Excel' }).click();
}

/** The Windows file dialog cannot be driven, so the project is linked to the file here. */
async function link(app, page) {
  const file = path.join(app.profile, 'Line_Variables.xlsx');
  fs.copyFileSync(sample, file);
  await page.evaluate(([path, hash]) => { project.workbookLink = GrafcetStudioWorkbookSync.makeLink(path, 'Keyence', hash, wbProjectHash(), new Date()); }, [file, hashOf(file)]);
  return file;
}

test('names used as constants are added from Sync, the unticked one is not', async ({ app }) => {
  const page = app.page;
  await addFlow(page, 3);
  await page.evaluate(() => {
    ['P_GAP', 'P_GAPP', 'SVX.No'].forEach((value, i) => { state.steps[i].actions = [{ variable: 'A', value, qualifier: 'N' }]; });
    flushState();
  });
  const file = await link(app, page), before = hashOf(file), bytes = fs.readFileSync(file);

  await sync(page);
  const frame = page.locator('#ws-constants'), add = frame.getByRole('button');
  await expect(frame).toContainText('has no Constants sheet');
  await expect(frame.locator('input')).toHaveCount(2); // SVX.No is a variable's member
  await frame.locator('[data-constant="P_GAPP"]').uncheck();
  await expect(frame).toContainText('Makes the sheet with 1 name(s)');

  // Changed in Excel after it was read: refused, and it can be tried again.
  fs.appendFileSync(file, ' ');
  await add.click();
  await expect(page.locator('.toast')).toContainText('was changed');
  await expect(add).toBeEnabled();
  fs.writeFileSync(file, bytes);

  await add.click();
  await expect(page.locator('.toast')).toContainText('Constants added to Line_Variables.xlsx');
  await expect(frame).toContainText('Adds 0 name(s)'); // the mistyped one stays unticked
  await expect(add).toBeDisabled();
  await expect(page.locator('.ws-row', { has: page.locator('[data-section="constant"]') }).locator('.ws-name')).toHaveText(['P_GAP']);
  const backups = path.join(app.profile, 'Line_Variables_backup');
  expect(fs.readdirSync(backups).map(name => hashOf(path.join(backups, name)))).toEqual([before]);

  await page.locator('#ws-apply-btn').click();
  await expect.poll(() => page.evaluate(() => project.constants)).toEqual([{ name: 'P_GAP', value: '', comment: '' }]);

  // Generate Code only warns, and says where the names are added.
  await page.getByRole('button', { name: 'Generate Code' }).first().click();
  await page.getByRole('button', { name: 'Next: Scope' }).click();
  await expect(page.locator('#cg-names')).toContainText('2 tên không phải biến');
  await expect(page.locator('#cg-names')).toContainText('Tools › Sync from Excel');
  await expect(page.locator('#cg-names button:not(.cg-note-close)')).toHaveCount(0);
});

test('an empty Constants sheet can be made before any flow uses a constant', async ({ app }) => {
  const page = app.page;
  await link(app, page);
  await sync(page);
  await page.locator('#ws-constants').getByRole('button').click();
  await expect(page.locator('.toast')).toContainText('Constants added');
  await expect(page.locator('.ws-modal')).toBeVisible();
  await expect(page.locator('#ws-constants')).toHaveCount(0);
});
