// Monitoring tab: step items and "Step điều khiển" follow "Hiện step" (Active / Done), also when it is changed while
// connected. The PLC is played here: the page gets the messages the host would send.
const { test, expect } = require('./app');
const { addFlow } = require('./ui');

/** The PLC holds step `running` and has step `done` done; every other tag is 0. */
const plc = (page, running, done) => page.evaluate(([r, d]) => {
  const all = show => GrafcetStudioPlcMonitor.api.buildWatchPlan(project, pmApi(), pmStepsOf, show).diagrams[0];
  const values = {};
  const put = (watch, number) => {
    if (watch.reason) throw new Error('The flow cannot be watched: ' + watch.reason);
    watch.steps.forEach(s => {
      if (s.kind === 'value') throw new Error('A Numeric flow has no Done');
      values[s.tag] = (values[s.tag] || 0) + (s.number === number ? (s.kind === 'bit' ? 2 ** s.bit : 1) : 0);
    });
  };
  put(all('active'), r);
  put(all('done'), d);
  receivePlcMonitor({ kind: 'values', values: Object.keys(values).map(tag => ({ tag, value: String(values[tag]), good: true, error: '', time: Date.now() })) });
}, [running, done]);

test('step item and "Step điều khiển" show the running or the done step, as "Hiện step" says', async ({ app }) => {
  const page = app.page;
  await addFlow(page, 4);
  await page.evaluate(() => {
    project.variables.user.push({ label: 'CY01', format: 'Cylinder', signalAddresses: {} });
    state.steps[1].label = 'Kẹp';
    state.steps[2].label = 'Nâng';
    [1, 2].forEach(i => { state.steps[i].actions = [{ variable: 'CY01.LSH', value: '', qualifier: 'N' }]; });
    flushState();
    monSync();
    const screen = monScreens()[0];
    MON.addItem(screen, 'step', 100, 100).props.flowId = activeDiagramId;
    MON.addItem(screen, 'cylinder', 300, 300, 'CY01').id = 'cylinder';
    mon.design = false;
  });
  await page.keyboard.press('Control+b'); // the project panel is closed at first
  await page.locator('.tree-leaf-name', { hasText: 'Monitoring' }).click();
  await page.evaluate(() => {
    pmBuildPlan(); // what the Connect button does before it asks the host
    pm.active = true;
    receivePlcMonitor({ kind: 'status', state: 'connected', message: '', securityMode: 'None', certificate: null });
    monSelect('cylinder');
  });
  const item = page.locator('#ms-svg .ms-now'), uses = page.locator('.ms-use');

  // Step 3 runs, step 2 is the done one.
  await plc(page, 3, 2);
  await expect(item).toContainText('S3 Nâng');
  await expect(uses.locator('.ms-run')).toHaveText(['', 'đang chạy']);

  // The choice in the PLC Monitor dialog, while connected.
  await page.evaluate(() => showPlcMonitor());
  await page.locator('#pm-show').selectOption('done');
  await plc(page, 3, 2);
  await expect(item).toContainText('S2 Kẹp · ≥');
  await expect(uses.locator('.ms-run')).toHaveText(['đã xong', '']);
  await plc(page, 3, 0);
  await expect(item).toHaveText('chưa có step nào xong');

  await page.locator('#pm-show').selectOption('active');
  await plc(page, 3, 0);
  await expect(item).toContainText('S3 Nâng');
  await expect(uses.locator('.ms-run')).toHaveText(['', 'đang chạy']);
});
