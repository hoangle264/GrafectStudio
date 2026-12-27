// What the scenarios do in the app, the way the user does it.

/** File > item. */
async function fileMenu(page, item) {
  await page.locator('.menu-btn', { hasText: 'File' }).hover();
  await page.locator('.menu-pop button', { hasText: item }).click();
}

/** Straight flow with N steps; the app leaves the whole new flow selected. */
async function addFlow(page, steps) {
  await page.locator('#ft-linear-flow').click();
  await page.locator('#modal-flow-count').fill(String(steps));
  await page.locator('#modal-linear-flow').getByText('Create').click();
}

module.exports = { fileMenu, addFlow };
