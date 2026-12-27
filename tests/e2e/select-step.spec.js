// Clicking, dragging and Shift on elements of a selected group.
const { test, expect } = require('./app');
const { addFlow } = require('./ui');

const selected = page => page.evaluate(() => [...selIds].sort());
const places = page => page.evaluate(() => [...state.steps, ...state.transitions].map(e => [e.id, e.x, e.y]));

/** Middle of a step on the screen. */
async function middle(page, index) {
  const box = await page.locator('.gf-step .s-body').nth(index).boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test('a click on one step of a selected group selects only that step, then N adds after it', async ({ app }) => {
  const page = app.page;
  await addFlow(page, 5);
  expect(await selected(page)).toHaveLength(9);
  const before = await places(page);

  await page.locator('.gf-step').last().click();
  const last = await page.locator('.gf-step').last().getAttribute('data-id');
  expect(await selected(page)).toEqual([last]);
  await expect(page.locator('.gf-step .s-body.sel')).toHaveCount(1);
  await expect(page.locator('#px-num')).toHaveValue('5');
  expect(await places(page)).toEqual(before);

  await page.keyboard.press('n');
  await expect(page.locator('.gf-step')).toHaveCount(6);
});

test('Delete after such a click deletes that step only', async ({ app }) => {
  const page = app.page;
  await addFlow(page, 4);
  await page.locator('.gf-step').nth(1).click();
  await page.keyboard.press('Delete');
  await expect(page.locator('.gf-step')).toHaveCount(3);
});

test('dragging a step of the group still moves the whole group, and Shift keeps the group', async ({ app }) => {
  const page = app.page;
  await addFlow(page, 3);
  const group = await selected(page), before = await places(page);

  await page.locator('.gf-step').nth(1).click({ modifiers: ['Shift'] });
  expect(await selected(page)).toEqual(group);

  const from = await middle(page, 1);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 100, from.y + 60, { steps: 8 });
  await page.mouse.up();
  expect(await selected(page)).toEqual(group);
  const after = await places(page);
  after.forEach(([, x, y], i) => {
    expect(x, 'x of ' + after[i][0]).not.toBe(before[i][1]);
    expect(y, 'y of ' + after[i][0]).not.toBe(before[i][2]);
  });
});

test('a shaky click (2 pixels) moves nothing', async ({ app }) => {
  const page = app.page;
  await addFlow(page, 3);
  const before = await places(page);
  const at = await middle(page, 1);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 2, at.y + 1);
  await page.mouse.up();
  expect(await places(page)).toEqual(before);
  expect(await selected(page)).toHaveLength(1);
});
