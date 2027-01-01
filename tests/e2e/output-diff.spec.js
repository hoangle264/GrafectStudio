// "Thay đổi" in the Result step with code from the real generator: what is listed after a step is inserted or deleted.
const path = require('path');
const { test, expect } = require('./app');

const samples = path.resolve(__dirname, '..', '..', 'docs', 'samples', 'flow-handshake');

async function openDemo(page) {
  await page.locator('#file-input').setInputFiles(path.join(samples, 'Handshake_Demo.grafcet2'));
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.locator('.gf-step').first()).toBeVisible();
}

/** Generate Code for the whole project with the templates of the tests (tests/e2e/hbs). */
async function generate(page) {
  await page.locator('.topbar, header, body').getByRole('button', { name: 'Generate Code' }).first().click();
  await page.evaluate(root => {
    document.getElementById('cg-device-library-path').value = '';
    document.getElementById('cg-template-root-path').value = root;
  }, path.join(__dirname, 'hbs'));
  await page.evaluate(() => cgGoStep(2));
  await page.getByRole('button', { name: 'Generate all units' }).click();
  await expect(page.locator('#cg-stat')).toHaveText(/Generated \d+ file/);
}

async function markLoaded(page) {
  await page.locator('#cg-mark-loaded').click();
  await page.getByRole('button', { name: 'Đánh dấu', exact: true }).click();
  await expect(page.locator('#cg-diff-view')).toContainText('Không có thay đổi');
}

const toFlowA = page => page.evaluate(() => openTab(project.diagrams.find(d => d.name === 'FlowA').id));
const group = (page, name) => page.locator('.od-group', { has: page.locator('.od-group-title', { hasText: name }) });
const names = rungs => rungs.evaluateAll(list => list.map(r => r.querySelector('.od-badge').textContent + ': ' + r.querySelector('.od-name').textContent));
const outs = text => text.split('\r\n').filter(line => line.startsWith('OUT')).map(line => line.split('.').pop()).join(' ');

test('insert a step: one new rung, the moved ones folded, three ways to copy', async ({ app }) => {
  const page = app.page;
  await openDemo(page);
  await toFlowA(page);
  await generate(page);
  await markLoaded(page);
  // The clipboard belongs to the user of this computer.
  await page.evaluate(() => { window.cgCopyText = text => { window.copied = text; }; });
  const copied = () => page.evaluate(() => window.copied);

  await toFlowA(page);
  await page.locator('.gf-step').nth(1).click();
  await page.keyboard.press('Shift+N');
  await page.evaluate(() => { const s = state.steps.find(x => x.number === 3); s.label = 'NEW'; afterChange(); });
  await generate(page);

  const flow = group(page, 'Flow FlowA');
  await expect(flow.locator('.od-group-count')).toHaveText('1 mới · 2 chỉ đổi địa chỉ · 3 không đổi');
  expect(await names(flow.locator('> .od-rung'))).toEqual(['Mới: Step 3 NEW → Step 4 Wait FlowB']);
  await expect(flow.locator('.od-where')).toHaveText('chèn sau rung: Step 2 Push part out → Step 3 NEW');
  await expect(page.locator('.od-todelete')).toHaveCount(0);

  // The moved ones are behind one line; each has its own Copy button.
  const moved = flow.locator('.od-moved');
  await expect(moved.locator('summary').first()).toContainText('2 rung chỉ đổi địa chỉ vẫn phải dán');
  await expect(moved.locator('.od-rung').first()).toBeHidden();
  await moved.locator('summary').first().click();
  expect(await names(moved.locator('.od-rung'))).toEqual(['Chỉ đổi địa chỉ: Step 4 Wait FlowB → Step 5 Pusher back', 'Chỉ đổi địa chỉ: Step 5 Pusher back → hết flow']);
  await moved.getByRole('button', { name: 'Copy' }).nth(1).click();
  expect(outs(await copied())).toBe('5');

  await expect(flow.locator('.od-block-note')).toHaveText('Đoạn thay đổi: 3 rung, dán thay 2 rung trong PLC: từ Step 3 Wait FlowB → Step 4 Pusher back đến Step 4 Pusher back → hết flow');
  await flow.getByRole('button', { name: 'Copy đoạn thay đổi' }).click();
  expect(outs(await copied())).toBe('3 4 5');
  // The last rung of the flow is in it.
  await flow.getByRole('button', { name: 'Copy cả flow' }).click();
  expect(outs(await copied())).toBe('0 1 2 3 4 5');
});

test('delete a step: its own rung is the one to delete, in its flow', async ({ app }) => {
  const page = app.page;
  await openDemo(page);
  await toFlowA(page);
  await generate(page);
  await markLoaded(page);

  await toFlowA(page);
  await page.evaluate(() => {
    // Step 2 and the transition after it go, step 1 leads to step 3, the numbers close up.
    const s = state.steps.find(x => x.number === 2), t = state.connections.find(c => c.from === s.id).to;
    const into = state.connections.find(c => c.to === s.id).from, next = state.connections.find(c => c.from === t).to;
    [s.id, t].forEach(id => selIds.add(id));
    delSelected();
    if (!state.connections.some(c => c.from === into)) addConn(into, 'bottom', next, 'top');
    state.steps.sort((a, b) => a.number - b.number).forEach((x, i) => { x.number = i + 1; });
    afterChange();
  });
  await generate(page);

  const flow = group(page, 'Flow FlowA');
  expect(await names(flow.locator('> .od-rung'))).toEqual(['Xoá: Step 2 Push part out → Step 3 Wait FlowB']);
  await expect(page.locator('.od-todelete')).toHaveText('phải tự xoá trong PLC');
  await expect(flow.locator('.od-block-note')).toContainText('2 rung, dán thay 3 rung trong PLC (gồm cả rung đỏ)');
  await expect(page.locator('#cg-diff-view .od-badge.od-new')).toHaveCount(0);
});

test('a flow with a branch: Generate Code says not to load it', async ({ app }) => {
  const page = app.page;
  await openDemo(page);
  await toFlowA(page);
  await generate(page);
  await expect(page.locator('#cg-checks')).not.toContainText('DO NOT LOAD');

  await toFlowA(page);
  await page.evaluate(() => {
    const s = n => state.steps.find(x => x.number === n);
    const t = addTransition(s(2).x + 200, s(2).y + 100);
    addConn(s(2).id, 'bottom', t, 'top');
    addConn(t, 'bottom', s(4).id, 'top');
  });
  await generate(page);
  await expect(page.locator('#cg-checks li').first()).toContainText('Branches at: FlowA/S2 (Push part out).');
});
