// Ticking "Last step" in Properties: the mark, the transition for its condition, the line back to the first step.
const { test, expect } = require('./app');
const { addFlow } = require('./ui');

const last = page => page.evaluate(() => state.steps.filter(s => s.last).map(s => s.number));
/** A click on a step does not open a hidden Properties panel. */
const openProps = async page => {
  await page.keyboard.press('Control+Alt+b');
  await expect(page.locator('#right-panel')).not.toHaveClass(/panel-closed/);
};
const counts = page => page.evaluate(() => [state.steps.length, state.transitions.length, state.connections.length]);

test('Last step: tick, type its condition, move, undo, untick', async ({ app }) => {
  const page = app.page;
  await addFlow(page, 3);
  await page.locator('.gf-step').last().click();
  await openProps(page);
  const box = page.getByLabel('Last step');
  await expect(box).not.toBeChecked();
  await box.click();

  expect(await last(page)).toEqual([3]);
  expect(await counts(page)).toEqual([3, 3, 5]);
  await expect(page.locator('.gf-step .s-last')).toHaveCount(1);
  await expect(page.locator('.gf-return')).toHaveCount(1);
  expect(await page.evaluate(() => aiFlowReviewRun(activeDiagramId).findings)).toEqual([]);

  // The line is a drawing only: around the left of the steps and into the top of the first one.
  const [line, first] = await Promise.all([page.locator('.gf-return').boundingBox(), page.locator('.gf-step .s-body').first().boundingBox()]);
  expect(line.x).toBeLessThan(first.x);

  // The condition goes in the transition below.
  await page.locator('.gf-trans').last().click();
  await page.locator('#tx-cond').fill('ServerOK');
  expect(await page.evaluate(() => state.transitions[2].condition)).toBe('ServerOK');

  // One per flow: ticking step 2 moves the mark.
  await page.locator('.gf-step').nth(1).click();
  await page.waitForTimeout(700); // changes closer than 600 ms are one undo step
  await box.click();
  expect(await last(page)).toEqual([2]);
  await expect(page.locator('.gf-step .s-last')).toHaveCount(1);
  // Undo right after the tick, with the focus still in the checkbox.
  await page.keyboard.press('Control+z');
  expect(await last(page)).toEqual([3]);
  expect(await page.evaluate(() => state.transitions[2].condition)).toBe('ServerOK');
  await page.keyboard.press('Control+y');
  expect(await last(page)).toEqual([2]);
  await page.keyboard.press('Control+z');
  expect(await last(page)).toEqual([3]);

  // N after the last step: the new step is the last one.
  await page.locator('.gf-step').last().click();
  await page.keyboard.press('n');
  expect(await last(page)).toEqual([4]);
  expect(await counts(page)).toEqual([4, 4, 7]);
  await expect(box).toBeChecked();

  // Untick: the blank transition goes too.
  await box.click();
  expect(await last(page)).toEqual([]);
  expect(await counts(page)).toEqual([4, 3, 6]);
  await expect(page.locator('.gf-return')).toHaveCount(0);
  expect(app.errors).toEqual([]);
});

test('Last step is saved with the project and locked while connected to a PLC', async ({ app }) => {
  let page = app.page;
  await addFlow(page, 2);
  await page.locator('.gf-step').last().click();
  await openProps(page);
  await page.getByLabel('Last step').click();
  await page.evaluate(() => { pm.active = true; receivePlcMonitor({ kind: 'status', state: 'connected', message: '', securityMode: 'None', certificate: null }); });
  await expect(page.getByLabel('Last step')).toBeDisabled();
  await page.evaluate(() => setLastStep(state.steps[0].id, true));
  expect(await last(page)).toEqual([2]);
  await page.evaluate(() => { pm.active = false; receivePlcMonitor({ kind: 'status', state: 'disconnected', message: '', securityMode: 'None', certificate: null }); });

  page = await app.restart();
  await expect(page.locator('.gf-step .s-last')).toHaveCount(1);
  expect(await last(page)).toEqual([2]);
});

test('Generate Code lists the warnings in the Result step', async ({ app }) => {
  const page = app.page;
  await addFlow(page, 2);
  await page.evaluate(() => {
    showGenerateCodeModal(); cgGoStep(3);
    receiveGeneratedCode({ files: [], warnings: ['1 step(s) ...: Infeed/S12 (Wait <server>).'] });
  });
  await expect(page.locator('#cg-checks')).toContainText('Infeed/S12 (Wait <server>)');
  await page.evaluate(() => cgGoStep(2));
  await expect(page.locator('#cg-checks')).toBeHidden();
});

test('Generate Code: closed warnings stay away until there is a new one', async ({ app }) => {
  const page = app.page;
  await addFlow(page, 2);
  const generate = warnings => page.evaluate(w => receiveGeneratedCode({ files: [], warnings: w }), warnings);
  const checks = page.locator('#cg-checks'), names = page.locator('#cg-names');
  const back = page.locator('.cg-foot.active .cg-hidden-notes');
  await page.evaluate(() => { state.steps[0].actions = [{ variable: 'A', value: 'NoSuchName', qualifier: 'N' }]; showGenerateCodeModal(); cgGoStep(3); });
  await generate(['warning A', 'warning B']);
  await expect(checks).toContainText('warning A');
  await expect(names).toContainText('NoSuchName');
  await expect(back).toBeHidden();

  // × hides one box; the footer says what is hidden.
  await checks.getByRole('button', { name: 'Ẩn cảnh báo' }).click();
  await expect(checks).toBeHidden();
  await expect(names).toBeVisible();
  await expect(back).toHaveText('⚠ 2 cảnh báo đã ẩn');
  await names.getByRole('button', { name: 'Ẩn cảnh báo' }).click();
  await expect(names).toBeHidden();
  await expect(back).toHaveText('⚠ 3 cảnh báo đã ẩn');

  // The same or fewer warnings: still closed, no toast. The other step keeps its own box closed too.
  await page.evaluate(() => document.querySelector('.toast')?.remove());
  await generate(['warning B']);
  await expect(checks).toBeHidden();
  await expect(page.locator('.toast')).toHaveCount(0);
  await page.evaluate(() => cgGoStep(2));
  await expect(names).toBeHidden();
  await expect(back).toHaveText('⚠ 1 cảnh báo đã ẩn');
  await page.evaluate(() => cgGoStep(3));

  // A new one brings the whole list back.
  await generate(['warning B', 'warning C']);
  await expect(checks).toContainText('warning B');
  await expect(checks).toContainText('warning C');
  await expect(names).toBeHidden();

  // The footer button brings back the rest.
  await back.click();
  await expect(names).toContainText('NoSuchName');
  await expect(back).toBeHidden();
  expect(app.errors).toEqual([]);
});
