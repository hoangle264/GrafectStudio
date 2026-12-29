// Template Editor, Blocks mode: outputs in a row (CON) and branches (MPS / MRD / MPP), saved to the .hbs file.
const fs = require('fs'), path = require('path');
const { test, expect } = require('./app');

/** Starts the app again with a template folder that has one project file, and opens that file as blocks. */
async function openBlocks(app, text) {
  const root = path.join(app.profile, 'templates'), file = path.join(root, 'files', 'project', 'Manual.hbs');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  const config = path.join(app.profile, 'AppData', 'Roaming', 'GrafcetStudio', 'config.json');
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, JSON.stringify({ TemplatePath: root }));
  const page = await app.restart();
  await expect.poll(() => page.evaluate(() => (typeof cgSavedPaths === 'undefined' ? '' : JSON.stringify(cgSavedPaths)))).toContain('templates');
  await page.locator('.menu-btn', { hasText: 'Tools' }).hover();
  await page.locator('.menu-pop button', { hasText: 'Template Editor' }).click();
  const select = page.locator('#template-editor-select');
  await expect(select.locator('option', { hasText: 'Manual' })).toHaveCount(1);
  await select.selectOption(await select.locator('option', { hasText: 'Manual' }).getAttribute('value'));
  await expect(page.locator('#template-editor-textarea')).toHaveValue(/MR100/);
  if (await page.locator('#template-editor-blocks').isHidden()) await page.locator('#template-editor-blocks-toggle').click();
  await expect(page.locator('.tb-grid')).toHaveCount(1);
  return { page, file };
}

const cell = (page, el) => page.locator(`#template-editor-blocks .tb-cell[data-el="${el}"]`);
const act = (page, name) => page.locator(`#template-props [data-ract="${name}"]`).first().click();
const save = async (page, file, expected) => {
  await page.keyboard.press('Control+s');
  await expect.poll(() => fs.readFileSync(file, 'utf8').trim()).toBe(expected);
};

test('CON and a branch are added with the buttons and saved', async ({ app }) => {
  const { page, file } = await openBlocks(app, 'MR100 -> SET MR200\n');
  await cell(page, 'c:0').click();
  await act(page, 'conAdd');
  await save(page, file, 'MR100 -> SET MR200 CON RES {{Target}}');

  await cell(page, 'c:0').click();
  await act(page, 'outAdd');
  await test.info().attach('branches', { body: await page.screenshot(), contentType: 'image/png' });
  await expect.poll(() => page.evaluate(() => document.getElementById('template-editor-textarea').value)).toMatch(/^MR100 -> \[-> SET MR200 CON RES \{\{Target\}\}\] \[.*-> .*\]\s*$/);
  await page.keyboard.press('Control+z');
  await save(page, file, 'MR100 -> SET MR200 CON RES {{Target}}');
});

test('a file with branches opens as blocks and is saved as it was', async ({ app }) => {
  const text = 'MR100 & MR101 -> [MR102 -> OUT MR200] [(MR103 | !MR104) -> OUT MR201 CON (MR105) OUT MR202] [-> SET MR203]';
  const { page, file } = await openBlocks(app, text + '\n');
  await expect(page.locator('#template-editor-blocks .tb-cell-coil')).toHaveCount(4);
  await test.info().attach('three branches', { body: await page.screenshot(), contentType: 'image/png' });
  await cell(page, 'c:o/2/0').click();
  await expect(page.locator('#template-props')).toContainText('Branch 3 of 3');
  await act(page, 'outUp');
  await save(page, file, 'MR100 & MR101 -> [MR102 -> OUT MR200] [-> SET MR203] [(MR103 | !MR104) -> OUT MR201 CON (MR105) OUT MR202]');
});
