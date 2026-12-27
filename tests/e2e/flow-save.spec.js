// A flow the user drew must survive: closing the app, export + import, and a full browser storage.
const fs = require('fs'), path = require('path');
const { test, expect } = require('./app');

/** File > item, the way the user opens it. */
async function fileMenu(page, item) {
  await page.locator('.menu-btn', { hasText: 'File' }).hover();
  await page.locator('.menu-pop button', { hasText: item }).click();
}

async function addFlow(page, steps) {
  await page.locator('#ft-linear-flow').click();
  await page.locator('#modal-flow-count').fill(String(steps));
  await page.locator('#modal-linear-flow').getByText('Create').click();
}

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
  const file = await exportProject(app, page);

  await fileMenu(page, 'New Project');
  await page.getByRole('button', { name: 'Create', exact: true }).last().click();
  await expect(page.locator('.gf-step')).toHaveCount(0);
  await page.locator('#modal-input').press('Enter');

  await page.locator('#file-input').setInputFiles(file);
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.locator('.gf-step')).toHaveCount(4);
  expect(await drawn(page)).toEqual(before);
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
