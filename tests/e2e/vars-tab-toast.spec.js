// The Variables tab is in the tab bar like the other tabs, and a toast stays clear of the buttons at the bottom right.
const { test, expect } = require('./app');

/** The toast of an action that can be undone, the one that stays longest (7 s). */
const undoToast = page => page.evaluate(() => toast('Replaced: 2 diagrams, 1 units', { action: { label: 'Undo', run() { window.undone = true; } } }));

/** Names of the visible buttons the toast lies over. */
const covered = (page, buttons) => page.evaluate(buttons => {
  const t = document.querySelector('.toast').getBoundingClientRect();
  return [...document.querySelectorAll(buttons)].filter(b => {
    const r = b.getBoundingClientRect();
    return r.width && r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top;
  }).map(b => b.textContent.trim());
}, buttons);

test('Variables has its tab: shown as open, back to it with a click, closed with its ×', async ({ app }) => {
  const page = app.page;
  const tab = page.locator('.tab', { hasText: 'Variables' });
  const flow = page.locator('.tab', { hasText: 'GRAFCET_Main' });
  await expect(tab).toHaveCount(0);

  await page.evaluate(() => openVarsTab());
  await expect(tab).toHaveClass(/active/);
  await expect(flow).not.toHaveClass(/active/);

  await flow.click();
  await expect(page.locator('#gvt-main-panel')).toBeHidden();
  await expect(tab).not.toHaveClass(/active/);
  await tab.click();
  await expect(page.locator('#gvt-main-panel')).toBeVisible();
  await expect(tab).toHaveCount(1);

  await tab.locator('.tab-close').click();
  await expect(tab).toHaveCount(0);
  await expect(page.locator('#gvt-main-panel')).toBeHidden();
  await expect(flow).toHaveClass(/active/);
});

test('a toast covers no button of Generate Code nor of the Properties panel, and can be clicked over a dialog', async ({ app }) => {
  const page = app.page;
  // Opened while the toast is already there, as after an import.
  await undoToast(page);
  await page.evaluate(() => showGenerateCodeModal());
  await expect(page.locator('.cg-foot.active .btn')).toBeVisible();
  expect(await covered(page, '.cg-foot.active button')).toEqual([]);
  for (const step of [1, 2, 3]) {
    await page.evaluate(step => cgGoStep(step), step);
    await undoToast(page);
    await expect(page.locator('.cg-foot.active .btn').last()).toBeVisible();
    expect(await covered(page, '.cg-foot.active button')).toEqual([]);
  }

  // Inside the workspace, so the panel on the right stays free as well.
  await page.evaluate(() => { openTab(project.diagrams[0].id); setPanelOpen('rpanel', true); });
  await page.waitForTimeout(400); // the panel slides in
  await undoToast(page);
  const [toastRight, panelLeft] = await page.evaluate(() => [
    document.querySelector('.toast').getBoundingClientRect().right, document.getElementById('right-panel').getBoundingClientRect().left]);
  expect(toastRight).toBeLessThan(panelLeft);

  // Still above a dialog that is open.
  await page.evaluate(() => showExportTablesModal());
  await undoToast(page);
  await page.locator('.toast-action').click();
  expect(await page.evaluate(() => window.undone)).toBe(true);
});
