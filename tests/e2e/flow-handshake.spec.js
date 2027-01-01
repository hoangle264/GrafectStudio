// Flow Relations with the real host and workbook: a handshake is added with the form, checked against the diagrams and saved.
const path = require('path');
const { test, expect } = require('./app');
const { toolsMenu, linkWorkbook, addMacroDiagrams } = require('./ui');

const A = ['10 Push out: CylA.Work > CylA.LSH', '11 Wait for B: A.M1 > B.M1', '12 Go back: CylA.Home > CylA.LSL'];
const B = ['20 Wait for the part: > A.M1', '21 Grip: Grip.Close > Grip.Closed', '22 Taken: B.M1 > !A.M1', '23 Put down: Grip.Open > Grip.Opened'];

/** Opens the view and makes the diagrams flows. */
async function openWithFlows(page, names) {
  await toolsMenu(page, 'Flow Relations');
  await page.getByRole('button', { name: 'Add flows from Macro diagrams' }).click();
  for (const name of names) await page.locator(`.fr-form input[value="${name}"]`).check();
  await page.locator('.fr-form').getByRole('button', { name: 'Add' }).click();
  await expect(page.locator('.fr-nblock')).toBeVisible();
}

const findings = page => page.evaluate(() => frState.message.issues.filter(i => i.severity !== 'note' && i.check >= 17).map(i => i.check + ': ' + i.message));

test('a handshake: form, checks against the diagrams, missing row, save to Excel, marks on the canvas', async ({ app }) => {
  const page = app.page;
  await linkWorkbook(app, page);
  await addMacroDiagrams(page, { A, B });
  await openWithFlows(page, ['A', 'B']);

  // The form offers the steps of each diagram.
  await page.getByRole('button', { name: '+ handshake' }).click();
  await page.locator('#fr-h-giver').selectOption('A');
  await page.locator('#fr-h-giveStep').selectOption('11');
  await expect(page.locator('#fr-h-taker')).toHaveValue('B');
  await page.locator('#fr-h-takeStep').selectOption('20');
  await page.locator('#fr-h-offStep').selectOption('20');
  await page.locator('.fr-form').getByRole('button', { name: 'Add' }).click();
  await expect(page.locator('#fr-f-error')).toContainText('at the same step');
  await page.locator('#fr-h-offStep').selectOption('22');
  // M1 is held by a step of each diagram already, so the first free one is M2.
  await expect(page.locator('.fr-form')).toContainText('A.M2');
  await page.locator('.fr-form').getByRole('button', { name: 'Cancel' }).click();

  // The rows the diagrams were drawn for.
  await page.evaluate(() => frEdit(GrafcetStudioFlowHandshake.api.add(frState.sheets, { giver: 'A', giveStep: 11, taker: 'B', takeStep: 20, offStep: 22, ready: 'M1', taken: 'M1' }, 'Normal'), 'A'));
  const band = page.locator('.fr-hs-band');
  await expect(band).toContainText('HANDSHAKE ⇄ B');
  await expect(band).toContainText('✓ complete');
  expect(await findings(page)).toEqual([]);
  await band.locator('.fr-hs-title').click();
  await expect(page.locator('.fr-hs-steps li')).toHaveCount(5);

  // From the other side; the OFF row goes, the view names it and puts it back.
  await page.locator('.fr-hs-card .fr-chip').click();
  await expect(page.locator('.fr-title-code')).toHaveText('B');
  await page.locator('.fr-node', { hasText: 'NOT' }).click();
  await page.locator('.fr-detail').getByRole('button', { name: 'Delete' }).click();
  await expect.poll(() => findings(page)).toEqual(['20: Handshake A ⇄ B has no row where B waits for A.M1 OFF: B may go on before A has seen B.M1.']);
  await page.locator('.fr-hs-title').click();
  await page.getByRole('button', { name: 'Add the missing row' }).click();
  await expect.poll(() => findings(page)).toEqual([]);

  // B only starts after A is done: both would wait for ever. The row that does it can be removed from the panel.
  await page.evaluate(() => frEdit(FR.addRelation(frState.sheets, { case: '', source: 'A', signal: 'Done', on: true, targets: ['B'], var: 'Start' }, 'Normal')));
  await expect(page.locator('.fr-hs-hang')).toContainText('neither can go on');
  await page.locator('.fr-hs-hang button').click();
  await expect(page.locator('.fr-hs-hang')).toHaveCount(0);

  await page.getByRole('button', { name: 'Save to Excel' }).click();
  await expect(page.locator('.toast')).toContainText('Flow relations saved');
  expect(await page.evaluate(() => frState.sheets.relations.map(r => r.cells.filter((c, i) => i !== 6).join('|')))).toEqual(
    ['|B|M1|ON|A|Wait||11', '|A|M1|ON|B|Wait||20', '|A|M1|OFF|B|Wait||22']);
  await page.locator('.fr-modal [data-action="close"]').click();

  // On the canvas: ⇄ by the transition while the diagram agrees, amber as soon as the action or the condition goes.
  // Generate Code says it in one line.
  await page.evaluate(() => openTab('d-A'));
  const marks = page.locator('.rel-marks tspan');
  await expect(marks).toHaveText(['⇄']);
  await page.evaluate(() => { state.steps[1].actions = []; afterChange(); });
  await expect(marks).toHaveText(['⇄', '⚠ No action A.M1']);
  expect(await page.evaluate(() => frGenerateNotes())).toEqual(['Flow Relations: 1 thing to fix in the handshakes of A. Open Tools › Flow Relations to see it.']);
  await page.evaluate(() => { state.transitions[1].condition = 'CylA.LSH'; afterChange(); });
  await expect(marks).toHaveText(['⚠ Excel: wait B.M1', '⚠ No action A.M1']);
  // Right of the condition, not on it.
  const gap = await page.evaluate(() => {
    const condition = [...document.querySelectorAll('.t-cond')].find(t => t.textContent === 'CylA.LSH').getBoundingClientRect();
    return document.querySelector('.rel-marks text').getBoundingClientRect().left - condition.right;
  });
  expect(gap).toBeGreaterThan(2);
  expect(gap).toBeLessThan(20);
});

test('Flow Relations: one middle line, one box for the same signal, filter, back, whole machine', async ({ app }) => {
  const page = app.page;
  await linkWorkbook(app, page);
  const names = { VC: 'Chuyển', T1: 'Kẹp phôi', T2: 'Ép', T3: 'Đo lực', T4: 'Trả hàng' };
  await addMacroDiagrams(page, Object.fromEntries(Object.keys(names).map(code => [code, ['1 Chờ: > X1', '2 Làm: > X2', '3 Xong: > X3']])));
  await openWithFlows(page, Object.keys(names));
  await page.evaluate(names => {
    let s = frState.sheets;
    Object.entries(names).forEach(([code, name]) => { s = FR.updateFlow(s, code, { name, group: code === 'VC' ? 'Băng tải' : 'Trạm' }); });
    const row = (source, signal, on, targets, v, step) => { s = FR.addRelation(s, { case: '', source, signal, on, targets, var: v, step }, 'Normal'); };
    ['T1', 'T2', 'T3', 'T4'].forEach(t => row(t, 'Done', true, ['VC'], 'Start'));
    row('VC', 'Done', true, ['T1', 'T2', 'T3', 'T4'], 'Start');
    row('VC', 'Busy', false, ['T1', 'T2', 'T3', 'T4'], 'Interlock');
    row('External', 'HMI_Auto', true, ['T1', 'T3'], 'Start');
    s = FH.add(s, { giver: 'T1', giveStep: 3, taker: 'T2', takeStep: 1, offStep: 3, ready: 'M1', taken: 'M1' }, 'Normal');
    frEdit(s, 'VC');
  }, names);

  // Four conditions, one box; the panel lists the rows.
  const box = page.locator('.fr-node-box');
  await expect(box).toHaveCount(1);
  await box.click();
  await expect(page.locator('.fr-box-row')).toHaveCount(4);
  await page.locator('.fr-box-row').nth(1).getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('#fr-p-source')).toHaveValue('T2');
  await page.getByRole('button', { name: 'All 4 conditions' }).click();
  await expect(page.locator('.fr-box-row')).toHaveCount(4);

  // The three columns are centred on the block.
  const middles = () => page.evaluate(() => ['.fr-ncol-in .fr-col-body', '.fr-nblock', '.fr-ncol-out .fr-col-body']
    .map(s => { const r = document.querySelector(s).getBoundingClientRect(); return r.top + r.height / 2; }));
  for (const code of ['VC', 'T1', 'T2']) {
    await page.locator(`.fr-side-item[data-flow="${code}"]`).click();
    const [left, block, right] = await middles();
    expect(Math.abs(left - block)).toBeLessThan(1);
    expect(Math.abs(right - block)).toBeLessThan(1);
  }

  // Typed without accents, Enter opens it, and back goes to the page before.
  const filter = page.getByLabel('Filter flows by code, name or group');
  await filter.fill('do luc');
  await expect(page.locator('#fr-side-list .fr-side-item')).toHaveText(/T3/);
  await filter.press('Enter');
  await expect(page.locator('.fr-title-code')).toHaveText('T3');
  await expect(filter).toBeFocused();
  await filter.press('Escape');
  await expect(page.locator('#fr-side-list .fr-side-item')).toHaveCount(5);
  await page.locator('.fr-back').click();
  await expect(page.locator('.fr-title-code')).toHaveText('T2');

  // Whole machine: a band per group, external signals that can be hidden, and the ⇄ button opens the handshake.
  await page.getByRole('button', { name: 'Whole machine' }).click();
  await expect(page.locator('.fr-ov-band')).toHaveCount(2);
  await expect(page.locator('.fr-ov-ext')).toHaveText(['HMI_Auto']);
  await expect(page.locator('.fr-ov-link[data-src^="ext:"]')).toHaveCount(2);
  await page.locator('[data-action="ov-external"]').click();
  await expect(page.locator('.fr-ov-ext')).toHaveCount(0);
  await page.locator('[data-action="ov-external"]').click();
  await expect(page.locator('.fr-ov-ext')).toHaveCount(1);
  await expect(page.locator('.fr-ov-mark')).toHaveText(['S3⇄S1, S3']);
  await page.locator('.fr-ov-mark').click();
  await expect(page.locator('.fr-title-code')).toHaveText('T1');
  await expect(page.locator('.fr-hs-steps li')).toHaveCount(5);
  await page.locator('.fr-back').click();
  await expect(page.locator('.fr-ov')).toBeVisible();

  // A workbook opened for the first time starts there; opened again, the view is where it was left.
  await page.getByRole('button', { name: 'Save to Excel' }).click();
  await expect(page.locator('.toast')).toContainText('Flow relations saved');
  await page.locator('.fr-modal [data-action="close"]').click();
  await page.evaluate(() => { frState = null; });
  await toolsMenu(page, 'Flow Relations');
  await expect(page.locator('.fr-ov-node')).toHaveCount(5);
  await page.locator('.fr-ov-node[data-flow="T3"]').click();
  await page.locator('.fr-modal [data-action="close"]').click();
  await toolsMenu(page, 'Flow Relations');
  await expect(page.locator('.fr-title-code')).toHaveText('T3');
});

test('the demo project brings its flow variables along: step addresses work before any Sync from Excel', async ({ app }) => {
  const page = app.page;
  await page.locator('#file-input').setInputFiles(path.resolve(__dirname, '..', '..', 'docs', 'samples', 'flow-handshake', 'Handshake_Demo.grafcet2'));
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.locator('.gf-step .s-addr').first()).toHaveText('FlowA.ActiveWord.0');
});
