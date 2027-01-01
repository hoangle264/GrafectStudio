// What the scenarios do in the app, the way the user does it.
const crypto = require('crypto'), fs = require('fs'), path = require('path');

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

/** Tools > item. */
async function toolsMenu(page, item) {
  await page.locator('.menu-btn', { hasText: 'Tools' }).hover();
  await page.locator('.menu-pop button', { hasText: item }).click();
}

const workbook = path.resolve(__dirname, '..', '..', 'docs', 'samples', 'excel', 'GrafcetStudio_Variables_Template.xlsx');

/** Links the project to a copy of the sample workbook (the Windows file dialog cannot be driven); returns its path. */
async function linkWorkbook(app, page) {
  const file = path.join(app.profile, 'Line_Variables.xlsx');
  fs.copyFileSync(workbook, file);
  const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  await page.evaluate(([path, hash]) => { project.workbookLink = GrafcetStudioWorkbookSync.makeLink(path, 'Keyence', hash, wbProjectHash(), new Date()); }, [file, hash]);
  return file;
}

/**
 * Macro diagrams put straight into the project, as drawing each by hand would take the test too long.
 * flows: { A: ['10 Push out: CylA.Work > CylA.LSH', '11 Wait for B: A.M1 > B.M1'] } = step number, label, actions > the transition after it.
 */
async function addMacroDiagrams(page, flows) {
  await page.evaluate(flows => {
    Object.entries(flows).forEach(([name, lines]) => {
      const steps = [], transitions = [], connections = [];
      lines.forEach((line, i) => {
        const [, number, label, actions, condition] = /^(\d+)\s*([^:]*):\s*(.*?)\s*>\s*(.*)$/.exec(line);
        const step = {
          id: name + 's' + i, number: Number(number), label: label.trim(), initial: i === 0, x: 120, y: 60 + i * 130,
          actions: actions.split(',').filter(Boolean).map(a => ({ variable: a.trim(), qualifier: 'N', address: '', time: '' }))
        };
        const t = { id: name + 't' + i, label: 'T' + i, condition, x: 160, y: 140 + i * 130 };
        if (i) connections.push({ id: name + 'c' + i, from: name + 't' + (i - 1), to: step.id });
        connections.push({ id: name + 'd' + i, from: step.id, to: t.id });
        steps.push(step); transitions.push(t);
      });
      const id = 'd-' + name;
      project.diagrams.push({ id, name, mode: 'auto', diagramType: 'Macro', addressMode: 'word', unitId: null });
      saveDiagramData(id, { steps, transitions, parallels: [], connections, vars: [] }, 100, 100, 0, 0, 1);
    });
    saveProject();
    renderTree();
  }, flows);
}

module.exports = { fileMenu, toolsMenu, addFlow, linkWorkbook, addMacroDiagrams };
