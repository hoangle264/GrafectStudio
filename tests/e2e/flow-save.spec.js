// A flow the user drew must survive: closing the app, export + import, and a full browser storage.
const fs = require('fs'), path = require('path');
const { test, expect } = require('./app');
const { fileMenu, addFlow } = require('./ui');

/** What is drawn: step numbers, and how many transitions and connections. */
async function drawn(page) {
  return {
    steps: await page.locator('.gf-step .s-num').allTextContents(),
    transitions: await page.locator('.gf-trans').count(),
    connections: await page.locator('.gf-conn').count()
  };
}

async function exportProject(app, page) {
  const download = page.waitForEvent('download');
  await fileMenu(page, 'Export Project');
  const file = path.join(app.profile, 'exported.grafcet2');
  await (await download).saveAs(file);
  return file;
}

test('a flow is still there after closing and opening the app', async ({ app }) => {
  let page = app.page;
  await addFlow(page, 5);
  await expect(page.locator('.gf-step')).toHaveCount(5);
  // One more step by hand: select only the last one (the new flow is still selected as a whole), then the quick-add key.
  await page.locator('#svg-canvas').click({ position: { x: 60, y: 300 } });
  await page.locator('.gf-step').last().click();
  await page.keyboard.press('n');
  await expect(page.locator('.gf-step')).toHaveCount(6);
  const before = await drawn(page);
  await fileMenu(page, 'Save');
  await expect(page.locator('.toast')).toContainText('Saved');

  page = await app.restart();

  await expect(page.locator('.gf-step')).toHaveCount(6);
  expect(await drawn(page)).toEqual(before);
});

test('export, new project, import: the same flow comes back', async ({ app }) => {
  const page = app.page;
  await addFlow(page, 4);
  await expect(page.locator('.gf-step')).toHaveCount(4);
  const before = await drawn(page);
  // Settings of the flow beside the drawing: it stays out of the generated code and in its folder.
  const settings = () => page.evaluate(() => {
    const d = project.diagrams[0], unit = project.units.find(u => u.id === d.unitId);
    return { excluded: d.excludeFromCodegen, hidden: d.hideStepAddress, folder: ((unit.folders || []).find(f => f.id === d.folderId) || {}).name, structs: (project.structFolders || []).map(f => f.name) };
  });
  await page.evaluate(() => {
    const d = project.diagrams[0];
    if (!project.units.length) project.units.push({ id: 'u-e2e', name: 'Unit' });
    d.unitId = project.units[0].id;
    project.units[0].folders = [{ id: 'f-e2e', name: 'Kẹp phôi' }];
    Object.assign(d, { folderId: 'f-e2e', excludeFromCodegen: true, hideStepAddress: true });
    project.structFolders = [{ id: 'sf-e2e', name: 'Xi lanh' }];
    saveProject();
  });
  const set = await settings();
  expect(set).toEqual({ excluded: true, hidden: true, folder: 'Kẹp phôi', structs: ['Xi lanh'] });
  const file = await exportProject(app, page);

  await fileMenu(page, 'New Project');
  await page.getByRole('button', { name: 'Create', exact: true }).last().click();
  await expect(page.locator('.gf-step')).toHaveCount(0);
  await page.locator('#modal-input').press('Enter');

  await page.locator('#file-input').setInputFiles(file);
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.locator('.gf-step')).toHaveCount(4);
  expect(await drawn(page)).toEqual(before);
  expect(await settings()).toEqual(set);
});

test('full browser storage: the latest flow is kept over a tab switch and in the exported file', async ({ app }) => {
  const page = app.page;
  await addFlow(page, 2);
  await fileMenu(page, 'Save');
  // Leaves no room at all, like a project with many flows and pictures.
  await page.evaluate(() => {
    let text = 'x'.repeat(4 * 1024 * 1024), n = 0;
    while (text) {
      try { localStorage.setItem('e2e-fill-' + n++, text); } catch (e) { text = text.slice(0, Math.floor(text.length / 2)); }
    }
  });
  await addFlow(page, 3);
  await expect(page.locator('.gf-step')).toHaveCount(5);

  await page.locator('.tab-new').click();
  await expect(page.locator('.gf-step')).toHaveCount(0);
  await page.locator('.tab', { hasText: 'GRAFCET_Main' }).click();
  await expect(page.locator('.gf-step')).toHaveCount(5);

  const exported = JSON.parse(fs.readFileSync(await exportProject(app, page), 'utf8'));
  expect(exported.diagrams.find(d => d.name === 'GRAFCET_Main').data.state.steps).toHaveLength(5);
});
