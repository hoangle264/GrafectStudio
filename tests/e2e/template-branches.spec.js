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
const textOf = page => page.evaluate(() => document.getElementById('template-editor-textarea').value.trim());
const unsaved = page => page.locator('.tab.active.modified');
/** The file is away for a moment while the app replaces it. */
const read = file => { try { return fs.readFileSync(file, 'utf8').trim(); } catch (e) { return ''; } };
/** The editor is looked at first: the file may still hold `expected` from the save before. */
const save = async (page, file, expected) => {
  await expect.poll(() => textOf(page)).toBe(expected);
  await page.keyboard.press('Control+s');
  await expect(unsaved(page)).toHaveCount(0);
  await expect.poll(() => read(file)).toBe(expected);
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

test('undo and redo work wherever the focus is', async ({ app }) => {
  const { page, file } = await openBlocks(app, 'MR100 -> SET MR200\n');
  const texts = ['MR100 -> SET MR200', 'MR100 -> SET MR200 CON RES {{Target}}', 'MR100 -> SET MR200 CON RES {{Target}} CON RES {{Target}}'];
  await cell(page, 'c:0').click();
  await act(page, 'conAdd');
  await cell(page, 'c:0').click();
  await act(page, 'conAdd');
  await expect.poll(() => textOf(page)).toBe(texts[2]);

  // Right after a button of Properties, and again and again.
  for (const text of [texts[1], texts[0]]) { await page.keyboard.press('Control+z'); expect(await textOf(page)).toBe(text); }
  for (const text of [texts[1], texts[2]]) { await page.keyboard.press('Control+y'); expect(await textOf(page)).toBe(text); }
  // With the focus in the blocks a key is one step too, not two.
  await cell(page, 'c:0').click();
  await page.keyboard.press('Control+z');
  expect(await textOf(page)).toBe(texts[1]);
  await page.keyboard.press('Control+Shift+z');
  expect(await textOf(page)).toBe(texts[2]);
  await page.keyboard.press('Control+z');
  await save(page, file, texts[1]);
});

test('Ctrl+S saves what is being typed; an edit made during a save stays unsaved', async ({ app }) => {
  const { page, file } = await openBlocks(app, 'MR100 -> SET MR200\n');
  await cell(page, 'c:0').click();
  const box = page.locator('#template-props input[data-pk="op"]').first();
  await box.fill('MR300');
  await page.keyboard.press('Control+z'); // the box's own undo: the template is not touched
  expect(await textOf(page)).toBe('MR100 -> SET MR200');
  await box.fill('MR300');
  await page.keyboard.press('Control+s');
  await expect.poll(() => read(file)).toBe('MR100 -> SET MR300');
  await expect(unsaved(page)).toHaveCount(0);

  const type = text => `(() => { document.getElementById('template-editor-textarea').value = '${text}'; onTemplateEditorInput(); })();`;
  await page.evaluate(type('MR1 -> SET MR2') + 'saveTemplateEditor();' + type('MR1 -> SET MR3'));
  await expect.poll(() => read(file)).toBe('MR1 -> SET MR2');
  await expect(page.locator('#template-editor-status')).toContainText('Saved');
  await expect(unsaved(page)).toHaveCount(1);

  // Saves that follow each other at once: the last one wins.
  await page.evaluate(type('MR1 -> SET MR4') + 'saveTemplateEditor();' + type('MR1 -> SET MR5') + 'saveTemplateEditor();');
  await expect.poll(() => read(file)).toBe('MR1 -> SET MR5');
  await expect(unsaved(page)).toHaveCount(0);
});

test('fields that arrive from the host while a box is typed in leave the typed text', async ({ app }) => {
  const { page, file } = await openBlocks(app, 'MR100 -> SET MR200\n');
  await page.evaluate(() => {
    const receive = window.receiveTemplateFile;
    window.receiveTemplateFile = payload => { receive(payload); if (payload.variables) setTimeout(() => { window.__got = true; }, 50); };
  });
  const fieldsAgain = async () => {
    await page.evaluate(() => { window.__got = false; refreshTemplateEditorPreviewData(); });
    await expect.poll(() => page.evaluate(() => window.__got)).toBe(true);
  };
  await cell(page, 'c:0').click();
  const box = page.locator('#template-props input[data-pk="op"]').first();
  await box.fill('MR300');
  await fieldsAgain();
  await expect(box).toHaveValue('MR300');
  await expect(box).toBeFocused();
  await page.keyboard.press('Control+s');
  await expect.poll(() => read(file)).toBe('MR100 -> SET MR300');

  // The same in a box opened in the ladder by a double-click.
  await page.locator('#template-editor-blocks [data-edit="op"]').last().dblclick();
  const inline = page.locator('#template-editor-blocks .tb-edit');
  await inline.fill('MR400');
  await fieldsAgain();
  await expect(inline).toHaveValue('MR400');
  await page.keyboard.press('Control+s');
  await expect.poll(() => read(file)).toBe('MR100 -> SET MR400');
});
