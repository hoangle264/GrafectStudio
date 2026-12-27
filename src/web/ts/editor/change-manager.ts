declare function historyCommit(): void;
declare function render(): void;
declare function historyDiscard(): void;

const saveAutoDiagram = (): void => {
  if (activeDiagramId) saveDiagramData(activeDiagramId);
};

const afterChange = (): void => {
  // Connected to a PLC (flow-lock.ts): the edit is taken back.
  if (flowEditBlocked()) { historyDiscard(); return; }
  historyCommit();
  render();
  // Changes are auto-saved; the status bar shows save state, so tabs no longer get a "modified" dot.
  saveAutoDiagram();
};

Object.assign(window, {
  afterChange,
  saveAutoDiagram,
});
