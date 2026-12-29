// Monitoring tab: a group of devices (fold it, errors in it, dragging devices in and out) and hidden devices.
// The PLC is played here: the page gets the messages the host would send.
const { test, expect } = require('./app');

/** The tab with a group "Kẹp" that holds CY01 and an error lamp, a hidden cylinder CY02 beside it, and CY03 on its own. */
async function openScreen(page) {
  await page.evaluate(() => {
    ['CY01', 'CY02', 'CY03'].forEach(label => project.variables.user.push({ label, format: 'Cylinder', signalAddresses: {} }));
    ['Err1', 'Err2'].forEach(label => project.variables.user.push({ label, format: 'BOOL', address: label === 'Err1' ? 'MR100' : 'MR101' }));
    monSync();
    const screen = monScreens()[0], add = (id, type, x, y, variable, props) => {
      const item = MON.addItem(screen, type, x, y, variable);
      item.id = id;
      Object.assign(item.props, props);
      return item;
    };
    add('zone', 'group', 300, 250, '', { label: 'Kẹp', width: 340, height: 220 });
    add('in', 'cylinder', 250, 230, 'CY01').parentId = 'zone';
    add('lamp', 'lamp', 400, 230, 'Err1', { label: 'Lỗi kẹp', meaning: 'err' }).parentId = 'zone';
    add('hidden', 'cylinder', 700, 230, 'CY02', { hideInView: true });
    add('free', 'cylinder', 900, 500, 'CY03');
    mon.design = false;
    saveProject();
  });
  await page.keyboard.press('Control+b'); // the project panel is closed at first
  await page.locator('.tree-leaf-name', { hasText: 'Monitoring' }).click();
}

const symbol = (page, id) => page.locator(`#ms-svg [data-id="${id}"]`);
const label = (page, id) => page.locator(`#ms-svg [data-label="${id}"]`);
/** What was saved, without the open tab. */
const saved = page => page.evaluate(() => JSON.stringify(project.monitorScreens));

/** Every tag is 0 but those of the variables named, which are 1. */
const plc = (page, ...on) => page.evaluate(names => {
  const high = new Set(names.map(name => ml.bounds.find(b => b.item.variable === name).tags['']));
  receivePlcMonitor({ kind: 'values', values: Array.from(new Set([...mlTags(), ...high])).map(tag => ({ tag, value: high.has(tag) ? '1' : '0', good: true, error: '', time: Date.now() })) });
}, on);

test('a group is folded by its line, and an error in it shows again', async ({ app }) => {
  const page = app.page;
  await openScreen(page);
  const fold = page.locator('#ms-svg [data-fold="zone"]'), zone = page.locator('#ms-svg .ms-zone'), before = await saved(page);

  // Without a PLC: the hidden device is not there, the group is open.
  await expect(symbol(page, 'in')).toBeVisible();
  await expect(symbol(page, 'hidden')).toBeHidden();
  await expect(label(page, 'hidden')).toBeHidden();
  await fold.click();
  await expect(symbol(page, 'in')).toBeHidden();
  await expect(label(page, 'in')).toBeHidden();
  await expect(symbol(page, 'lamp')).toBeHidden();
  await expect(zone).toBeHidden();
  await expect(fold).toContainText('Kẹp1 thiết bị');
  await expect(symbol(page, 'free')).toBeVisible();

  // By key, and the focus stays on it.
  await fold.focus();
  await page.keyboard.press('Enter');
  await expect(symbol(page, 'in')).toBeVisible();
  await page.keyboard.press(' ');
  await expect(symbol(page, 'in')).toBeHidden();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');

  await page.evaluate(() => {
    pmBuildPlan(); // what the Connect button does before it asks the host
    pm.active = true;
    receivePlcMonitor({ kind: 'status', state: 'connected', message: '', securityMode: 'None', certificate: null });
    monRenderAll();
  });
  await plc(page);
  await expect(fold).toContainText('không lỗi');
  await expect(fold).not.toContainText('chưa đọc được');
  await plc(page, 'Err1');
  await expect(fold).toContainText('1 lỗi');
  await expect(symbol(page, 'lamp')).toBeVisible();
  await expect(symbol(page, 'in')).toBeHidden();
  await expect(zone).toBeVisible();
  await expect(zone).toHaveCSS('stroke', 'rgb(248, 113, 113)');
  await test.info().attach('folded with an error', { body: await page.screenshot(), contentType: 'image/png' });
  await plc(page);
  await expect(symbol(page, 'lamp')).toBeHidden();

  // Nothing of this is a change of the project; "Thu gọn lúc mở" is.
  expect(await saved(page)).toBe(before);
  await page.evaluate(() => { monScreens()[0].items[0].props.folded = true; mon.folds.clear(); monRenderAll(); });
  await expect(symbol(page, 'in')).toBeHidden();
  await fold.click();
  await expect(symbol(page, 'in')).toBeVisible();
});

test('a hidden device shows while it has an error', async ({ app }) => {
  const page = app.page;
  await openScreen(page);
  // The struct has no error bit without Devices.json: one of its signals plays it.
  await page.evaluate(() => {
    fs.libraryRequest = ''; // the host's own answer, still on its way, must not replace it
    fs.library = { devices: [{ deviceId: 'Cylinder', error: { errorSignal: mon.catalog.devices.find(d => d.label === 'CY02').signals.slice(-1)[0].name } }] };
    pmBuildPlan();
    pm.active = true;
    receivePlcMonitor({ kind: 'status', state: 'connected', message: '', securityMode: 'None', certificate: null });
    monRenderAll();
  });
  const error = on => page.evaluate(value => {
    const b = ml.byId.get('hidden'), tag = GrafcetStudioPlcMonitor.api.parseStepAddress(b.tags[b.roles.error]).tag;
    if (!b.roles.error) throw new Error('no error signal');
    receivePlcMonitor({ kind: 'values', values: mlTags().map(t => ({ tag: t, value: t === tag && value ? '1' : '0', good: true, error: '', time: Date.now() })) });
  }, on);
  await error(false);
  await expect(symbol(page, 'hidden')).toBeHidden();
  await error(true);
  await expect(symbol(page, 'hidden')).toBeVisible();
  await expect(label(page, 'hidden')).toContainText('LỖI');
  await error(false);
  await expect(symbol(page, 'hidden')).toBeHidden();
});

test('designing: devices are dragged in and out, the frame takes them along', async ({ app }) => {
  const page = app.page;
  await openScreen(page);
  await page.locator('#ms-mode').click();
  await expect(symbol(page, 'hidden')).toBeVisible();
  await test.info().attach('design', { body: await page.screenshot(), contentType: 'image/png' });
  const item = id => page.evaluate(i => { const { x, y, parentId } = monItem(i); return { x, y, parentId }; }, id);
  /** Drags from one place of the screen to another, in its own units. */
  const drag = async (from, to) => {
    // Picking opens the Properties panel, which makes the drawing smaller: pick first, drag when it has its place.
    const place = () => page.evaluate(() => { const m = document.getElementById('ms-svg').getScreenCTM(); return [m.a, m.e, m.f].join(); });
    const settled = async () => {
      await page.waitForFunction(() => !document.getAnimations().some(x => x instanceof CSSTransition && x.playState === 'running'));
      for (let before = ''; before !== await place(); await page.waitForTimeout(200)) before = await place();
    };
    const at = ([x, y]) => page.evaluate(([px, py]) => { const p = new DOMPoint(px, py).matrixTransform(document.getElementById('ms-svg').getScreenCTM()); return [p.x, p.y]; }, [x, y]);
    await settled();
    await page.mouse.click(...await at(from));
    await settled();
    const [a, b] = [await at(from), await at(to)];
    await page.mouse.move(...a);
    await page.mouse.down();
    await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    await page.mouse.move(...b);
    await page.mouse.up();
  };

  await drag([900, 500], [300, 310]);
  expect(await item('free')).toEqual({ x: 300, y: 310, parentId: 'zone' });
  // The frame by its line: everything in it goes along, also on the drawing.
  await drag([200, 151], [250, 201]);
  expect(await item('zone')).toMatchObject({ x: 350, y: 300 });
  expect(await item('in')).toMatchObject({ x: 300, y: 280, parentId: 'zone' });
  await expect(page.locator('#ms-svg [data-at="in"]')).toHaveAttribute('transform', /translate\(300 280\)/);
  // By its right end: the label of CY01 lies on the middle of it.
  await drag([375, 360], [925, 600]);
  expect((await item('free')).parentId).toBeUndefined();
  await page.keyboard.press('Control+z');
  expect((await item('free')).parentId).toBe('zone');

  // What stood there before the frame: the button in Properties.
  await page.evaluate(() => { monCommit(() => { delete monItem('in').parentId; }); monSelect('zone'); });
  await page.locator('#monitor-props [data-do="take"]').click();
  expect((await item('in')).parentId).toBe('zone');
});

test('more than 100 items: the tab still answers to clicks', async ({ app }) => {
  const page = app.page;
  await openScreen(page);
  await page.evaluate(() => { for (let i = 0; i < 100; i++) MON.addItem(monScreen(), 'rect', 1000 + (i % 10) * 20, 40 + Math.floor(i / 10) * 20); monRenderAll(); });
  await page.locator('#ms-svg [data-fold="zone"]').click();
  await expect(symbol(page, 'in')).toBeHidden();
  await page.locator('#ms-mode').click();
  await expect(page.locator('#ms-mode')).toHaveText('Xong');
});
