// A click on a step in the flow timeline shows it in the drawing and leaves a hidden Properties panel hidden.
// The PLC is played here: the page gets the messages the host would send.
const { test, expect } = require('./app');
const { addFlow } = require('./ui');

/** Connected, with the second step of the open flow running long enough to have a bar; returns its id. */
async function runSecondStep(page) {
  const id = await page.evaluate(() => {
    pmBuildPlan(); // what the Connect button does before it asks the host
    pm.active = true;
    receivePlcMonitor({ kind: 'status', state: 'connected', message: '', securityMode: 'None', certificate: null });
    const watch = fsPlan().find(d => d.diagramId === activeDiagramId);
    if (watch.reason) throw new Error('The flow cannot be watched: ' + watch.reason);
    const step = state.steps[1], own = watch.steps.find(s => s.stepId === step.id), at = Date.now();
    const value = watch.mode === 'numeric' ? own.value : own.bit === null || own.bit === undefined ? 1 : 2 ** own.bit;
    const tags = [...new Set(watch.steps.map(s => s.tag))];
    receivePlcMonitor({ kind: 'values', values: tags.map(tag => ({ tag, value: String(tag === own.tag ? value : 0), good: true, error: '', time: at })) });
    return step.id;
  });
  await page.waitForFunction(stepId => tl.boxes.some(b => b.segment.stepId === stepId && b.w > 8), id);
  return id;
}

/** Clicks the bar of a step in the timeline, once the panels stopped sliding and the bars are drawn at that width. */
async function clickBar(page, stepId) {
  await page.waitForFunction(() => {
    const width = tlCanvas().clientWidth, last = window.lastWidth || {};
    if (last.width !== width) window.lastWidth = { width, since: performance.now() };
    return last.width === width && performance.now() - last.since > 300;
  });
  const at = await page.evaluate(id => {
    const box = tl.boxes.find(b => b.segment.stepId === id);
    return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  }, stepId);
  await page.locator('#tl-canvas').click({ position: at });
}

const selected = page => page.evaluate(() => [...selIds]);
const setPanel = (page, open) => page.evaluate(o => setPanelOpen('rpanel', o), open);

test('a hidden Properties panel stays hidden, and shows the step once it is opened', async ({ app }) => {
  const page = app.page, panel = page.locator('#right-panel');
  await addFlow(page, 4);
  const id = await runSecondStep(page);
  await page.locator('#svg-canvas').click({ position: { x: 60, y: 60 } });
  await setPanel(page, false);
  await expect(panel).toHaveClass(/panel-closed/);

  await clickBar(page, id);
  expect(await selected(page)).toEqual([id]);
  await expect(page.locator('.gf-step .s-body.sel')).toHaveCount(1);
  await expect(panel).toHaveClass(/panel-closed/);

  // The step is brought to the middle of the canvas.
  await page.waitForFunction(() => !fs.animation);
  const step = await page.locator(`.gf-step[data-id="${id}"] .s-body`).boundingBox();
  const wrap = await page.locator('#canvas-wrap').boundingBox();
  expect(step.x).toBeGreaterThan(wrap.x);
  expect(step.x + step.width).toBeLessThan(wrap.x + wrap.width);
  expect(step.y).toBeGreaterThan(wrap.y);
  expect(step.y + step.height).toBeLessThan(wrap.y + wrap.height);

  // Whoever wants the properties opens the panel: the step is already selected.
  await page.keyboard.press('Control+Alt+b');
  await expect(panel).not.toHaveClass(/panel-closed/);
  await expect(page.locator('#px-num')).toHaveValue('2');
});

test('an open Properties panel stays open and shows the step', async ({ app }) => {
  const page = app.page;
  await addFlow(page, 4);
  const id = await runSecondStep(page);
  await setPanel(page, true);
  await clickBar(page, id);
  await expect(page.locator('#right-panel')).not.toHaveClass(/panel-closed/);
  await expect(page.locator('#px-num')).toHaveValue('2');
});
