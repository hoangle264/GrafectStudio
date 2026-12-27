// While connected to a PLC no flow can be edited. The PLC is played here: the page gets the messages the host would send.
const { test, expect } = require('./app');
const { fileMenu, addFlow } = require('./ui');

const plc = (page, state) => page.evaluate(s => {
  pm.active = s !== 'disconnected';
  receivePlcMonitor({ kind: 'status', state: s, message: '', securityMode: 'None', certificate: null });
}, state);

/** Every flow as stored, without the view position, and the list of flows. */
const flows = page => page.evaluate(() => {
  flushState();
  return JSON.stringify(project.diagrams.map(d => [d, loadDiagramData(d.id).state]));
});

const lockToast = page => page.locator('.toast', { hasText: 'không sửa được flow' });

async function clearToast(page) {
  await page.evaluate(() => document.querySelectorAll('.toast').forEach(t => t.remove()));
}

test('connected: every way to edit a flow is refused and says why; free again after disconnecting', async ({ app }) => {
  const page = app.page;
  await addFlow(page, 4);
  await page.locator('.gf-step').nth(1).click();
  await plc(page, 'connected');
  const before = await flows(page);
  await expect(page.locator('#pm-banner')).toContainText('đang khóa sửa flow');

  const refused = async (name, act) => {
    await clearToast(page);
    await act();
    await expect(lockToast(page), name + ': says why').toBeVisible();
    expect(await flows(page), name + ': nothing changed').toBe(before);
  };
  const step = page.locator('.gf-step').nth(1);
  const pick = () => step.click();

  await pick();
  await refused('quick add (N)', () => page.keyboard.press('n'));
  await refused('insert step (Shift+N)', () => page.keyboard.press('Shift+N'));
  await refused('Delete', () => page.keyboard.press('Delete'));
  await refused('undo (Ctrl+Z)', () => page.keyboard.press('Control+z'));
  await refused('Step tool (S)', () => page.keyboard.press('s'));
  await refused('delete tool (D)', () => page.keyboard.press('d'));
  await refused('Transition button', () => page.locator('.ft-btn[data-tool="transition"]').click());
  await refused('straight flow button', () => page.locator('#ft-linear-flow').click());
  await refused('double-click on the canvas', () => page.locator('#svg-canvas').dblclick({ position: { x: 80, y: 200 } }));
  await pick();
  await refused('paste', async () => { await page.keyboard.press('Control+c'); await clearToast(page); await page.keyboard.press('Control+v'); });
  await refused('drag', async () => {
    const box = await step.locator('.s-body').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 200, box.y + 100, { steps: 6 });
    await page.mouse.up();
  });
  await refused('new diagram', () => page.locator('.tab-new').click());
  await refused('new project', () => fileMenu(page, 'New Project'));
  await refused('import', () => fileMenu(page, 'Import Project'));
  await refused('delete diagram', () => page.evaluate(() => { project.diagrams.length && removeDiagram(project.diagrams[0].id); }));
  await refused('rename diagram', () => page.evaluate(() => renameCurrentDiagram(activeDiagramId)));
  // The last net: an edit that asks nobody is taken back.
  await refused('edit past the checks', () => page.evaluate(() => { state.steps[0].label = 'changed'; afterChange(); }));

  // Looking still works: selecting shows the properties, but they cannot be typed in.
  await pick();
  await expect(page.locator('#px-num')).toHaveValue('2');
  await expect(page.locator('#px-lbl')).toBeDisabled();
  await expect(page.locator('#act-editor .act-add-btn')).toBeDisabled();

  // A short loss of the connection keeps the lock.
  await plc(page, 'reconnecting');
  await refused('quick add while reconnecting', () => page.keyboard.press('n'));

  // The button on the message ends the connection and the lock with it.
  await lockToast(page).getByRole('button', { name: 'Ngắt kết nối' }).click();
  await expect(page.locator('body')).not.toHaveClass(/flow-locked/);
  await page.locator('#tl-close').click(); // the timeline stays after the connection and covers the last steps
  await page.locator('.gf-step').last().click();
  await expect(page.locator('#px-lbl')).toBeEnabled();
  await page.locator('#px-lbl').fill('Done');
  await page.keyboard.press('Escape');
  await page.locator('#svg-canvas').click({ position: { x: 60, y: 200 } });
  await page.locator('.gf-step').last().click();
  await page.keyboard.press('n');
  await expect(page.locator('.gf-step')).toHaveCount(5);
});

test('a connection that never comes up does not lock', async ({ app }) => {
  const page = app.page;
  await plc(page, 'connecting');
  await addFlow(page, 2);
  await expect(page.locator('.gf-step')).toHaveCount(2);
  await plc(page, 'error');
  await addFlow(page, 2);
  await expect(page.locator('.gf-step')).toHaveCount(4);
});

test('connecting while a tool is armed or a question is open: nothing gets through', async ({ app }) => {
  const page = app.page;
  await addFlow(page, 3);
  await page.keyboard.press('s');
  await fileMenu(page, 'New Project');
  await plc(page, 'connected');
  const before = await flows(page);
  await page.getByRole('button', { name: 'Create', exact: true }).last().click();
  await expect(lockToast(page)).toBeVisible();
  await page.locator('#svg-canvas').click({ position: { x: 80, y: 200 } });
  expect(await flows(page)).toBe(before);
});
