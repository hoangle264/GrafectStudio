// The flow stays in view when a side panel opens, and the minimap does not lie over a flow that is fully shown.
const { test, expect } = require('./app');
const { addFlow } = require('./ui');

/** Screen edges of what is drawn (steps with their action boxes) and of the canvas. */
const edges = page => page.evaluate(() => {
  const canvas = document.getElementById('canvas-wrap').getBoundingClientRect();
  const boxes = [...document.querySelectorAll('.gf-step .s-body, .gf-step .s-act-box')].map(e => e.getBoundingClientRect());
  return {
    canvas: [canvas.left, canvas.right],
    flow: [Math.min(...boxes.map(b => b.left)), Math.max(...boxes.map(b => b.right))],
    scale: viewScale
  };
});

async function withActions(page, steps) {
  await addFlow(page, steps);
  await page.evaluate(() => {
    state.steps.forEach((s, i) => { s.actions = [{ variable: 'CY0' + (i + 1) + '.LSH', value: '', qualifier: 'N' }]; });
    render();
    fitView();
  });
  await expect(page.locator('.gf-step .s-act-box')).toHaveCount(steps);
}

/** The flow drawn against the right edge of the canvas, where a panel would cover it. */
const toRightEdge = page => page.evaluate(() => {
  viewX = document.getElementById('canvas-wrap').clientWidth - 30 - flowBox().right * viewScale;
  applyView();
});

const closePanels = async page => {
  await page.evaluate(() => { setPanelOpen('sidebar', false); setPanelOpen('rpanel', false); });
  await expect.poll(() => page.evaluate(() => document.getElementById('right-panel').offsetWidth + document.getElementById('sidebar').offsetWidth)).toBe(0);
  await page.waitForTimeout(400); // the view settles
};

test('Fit View shows the action boxes too, and the minimap is only there when something is out of view', async ({ app }) => {
  const page = app.page;
  await withActions(page, 2);
  const { canvas, flow } = await edges(page);
  expect(flow[0]).toBeGreaterThan(canvas[0]);
  expect(flow[1]).toBeLessThan(canvas[1]);
  await expect(page.locator('.mini-map')).toBeHidden();
  await page.evaluate(() => { viewX -= 5000; applyView(); });
  await expect(page.locator('.mini-map')).toBeVisible();
  await page.locator('#ft-fit').click();
  await expect(page.locator('.mini-map')).toBeHidden();
});

for (const [name, key] of [['Properties', 'Control+Alt+b'], ['Project', 'Control+b']]) {
  test('opening the ' + name + ' panel keeps the flow in view, closing it puts the flow back', async ({ app }) => {
    const page = app.page;
    await withActions(page, 4);
    await closePanels(page);
    await toRightEdge(page);
    const before = await edges(page);

    await page.keyboard.press(key);
    await expect.poll(async () => { const e = await edges(page); return e.flow[1] <= e.canvas[1] - 15 && e.canvas[1] - e.canvas[0] < before.canvas[1] - before.canvas[0] - 150; }).toBe(true);
    expect((await edges(page)).scale).toBe(before.scale);

    await page.keyboard.press(key);
    await expect.poll(async () => Math.round((await edges(page)).flow[1])).toBe(Math.round(before.flow[1]));
  });
}

test('a view the user moved while the panel was open is left alone', async ({ app }) => {
  const page = app.page;
  await withActions(page, 4);
  await closePanels(page);
  await toRightEdge(page);
  await page.keyboard.press('Control+Alt+b');
  await expect.poll(async () => { const e = await edges(page); return e.flow[1] <= e.canvas[1] - 15; }).toBe(true);
  await page.waitForTimeout(400);
  const moved = await page.evaluate(() => { viewX -= 37; applyView(); return viewX; });
  await page.keyboard.press('Control+Alt+b');
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => viewX)).toBe(moved);
});

test('a click that opens Properties leaves the step under the mouse long enough for a double-click', async ({ app }) => {
  const page = app.page;
  await withActions(page, 4);
  await closePanels(page);
  await toRightEdge(page);
  const x = await page.evaluate(() => viewX);
  await page.evaluate(() => { selIds.clear(); render(); });
  await page.locator('.gf-step').nth(1).locator('.s-body').click();
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => viewX)).toBe(x);
  await expect.poll(async () => { const e = await edges(page); return e.flow[1] <= e.canvas[1] - 15; }).toBe(true);
});

test('an empty Variables table says how to get variables', async ({ app }) => {
  const page = app.page;
  await page.locator('.menu-btn', { hasText: 'Project' }).hover();
  await page.locator('.menu-pop button:visible', { hasText: 'Variables' }).click();
  await expect(page.locator('.vt-empty').first()).toContainText('No variables yet');
});
