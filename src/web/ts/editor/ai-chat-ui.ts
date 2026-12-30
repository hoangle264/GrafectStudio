"use strict";

type AiChatProposal = GrafcetStudioAIContracts.AiProposal;
type AiChatApplyResult = GrafcetStudioAIContracts.ApplyResult;
type AiChatVariableProposal = GrafcetStudioAIContracts.AiVariableProposal;
type AiChatDiagramState = GrafcetStudioProject.DiagramState;

declare const VARS_TAB_ID: string;
declare function isVirtualTab(id: string): boolean;
declare function loadDiagramData(id: string): GrafcetStudioProject.StoredDiagramData | null;
declare function render(): void;
declare function applyView(): void;
declare function renderTree(): void;
declare function renderGlobalVarTable(): void;
declare function syncStructDataFromProjectData(): boolean;
declare function syncVariableSignalAddressesFromDeviceTypes(): boolean;
declare function saveProject(): void;
declare function flushState(): void;
declare function renderIOMappingTable(filter?: string): void;

interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  error?: boolean;
  proposalId?: string;
  permissionId?: string;
}

interface AiProjectSnapshot {
  project: string;
  /** Raw stored diagram data per diagram id; null when the diagram had no stored data. */
  diagrams: Record<string, string | null>;
}

interface AiChatProposalRecord {
  proposal: AiChatProposal;
  preview: AiChatApplyResult;
  sourceText: string;
  editing: boolean;
  /** Form editing is the default; JSON stays available as "Advanced". */
  editJson?: boolean;
  editError: string;
  /** Captured around a successful Apply so the change can be reverted from the bubble. */
  undo?: { before: AiProjectSnapshot; after: AiProjectSnapshot };
  undone?: boolean;
  undoError?: string;
}

const AI_CHAT_STATE: {
  messages: AiChatMessage[];
  proposals: Record<string, AiChatProposalRecord>;
} = {
  messages: [],
  proposals: {}
};

type AiPermissionChoice = 'once' | 'session' | 'project' | 'deny';

interface AiPermissionRequest {
  id: string;
  title: string;
  /** Exactly what will be sent if allowed (shown under "Xem dữ liệu"). */
  preview: unknown;
  scopes: string[];
  missing: string[];
  /** expired: the AI client stopped waiting before the user answered; nothing was sent. */
  status: 'pending' | 'expired' | AiPermissionChoice;
  onAllow: () => void;
  onDeny: () => void;
}

const AI_PERMISSION_STATE: {
  sessionScopes: string[];
  projectId: string;
  projectScopes: string[];
  requests: Record<string, AiPermissionRequest>;
} = {
  sessionScopes: [],
  projectId: '',
  projectScopes: [],
  requests: {}
};

const AI_SCOPE_LABELS: Record<string, string> = {
  project: 'Tóm tắt project và cấu hình PLC',
  variable: 'Biến',
  unit: 'Unit',
  diagram: 'Thông tin sơ đồ',
  step: 'Step, transition và đường nối',
  io: 'IO Mapping',
  structure: 'Struct thiết bị',
  code: 'Code PLC sinh ra'
};

function aiChatBridge(): GrafcetStudioAIBridge.AiBridgeApi | null {
  return window.GrafcetStudioAI || (window.GrafcetStudio && (window.GrafcetStudio as unknown as { ai?: GrafcetStudioAIBridge.AiBridgeApi }).ai) || null;
}

function aiChatEscape(value: unknown): string {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function(ch) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[ch];
  });
}

function aiChatText(value: unknown, fallback?: string): string {
  const text = String(value == null ? '' : value).trim();
  return text || fallback || '';
}

function aiChatClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function aiChatGetBody(): HTMLElement | null {
  return document.getElementById('ai-chat-body');
}

const AI_CHAT_FLOAT_KEY = 'grafcet.aiChat.float';
const AI_CHAT_DOCK_PARENT_ID = 'right-panel-content';

interface AiChatFloatRect { left: number; top: number; width: number; height: number; }

function aiChatIsFloating(): boolean {
  const panel = document.getElementById('ai-chat-panel');
  return !!panel && panel.classList.contains('ai-floating');
}

function aiChatLoadFloatRect(): AiChatFloatRect {
  const fallback: AiChatFloatRect = { left: Math.max(20, window.innerWidth - 640), top: 90, width: 360, height: 480 };
  try {
    const raw = localStorage.getItem(AI_CHAT_FLOAT_KEY);
    if (raw) return Object.assign(fallback, JSON.parse(raw));
  } catch (_) { /* storage unavailable */ }
  return fallback;
}

function aiChatSaveFloatRect(panel: HTMLElement): void {
  try {
    localStorage.setItem(AI_CHAT_FLOAT_KEY, JSON.stringify({
      left: panel.offsetLeft, top: panel.offsetTop, width: panel.offsetWidth, height: panel.offsetHeight
    }));
  } catch (_) { /* storage unavailable */ }
}

function aiChatClampFloat(panel: HTMLElement): void {
  const maxLeft = Math.max(0, window.innerWidth - Math.min(panel.offsetWidth, 120));
  const maxTop = Math.max(0, window.innerHeight - 40);
  panel.style.left = Math.min(Math.max(0, panel.offsetLeft), maxLeft) + 'px';
  panel.style.top = Math.min(Math.max(0, panel.offsetTop), maxTop) + 'px';
}

function aiChatInitFloatDrag(panel: HTMLElement): void {
  const head = panel.querySelector('.ai-chat-head') as HTMLElement | null;
  if (!head || head.dataset.dragBound) return;
  head.dataset.dragBound = '1';
  head.addEventListener('pointerdown', function(ev: PointerEvent) {
    if (!aiChatIsFloating() || (ev.target as HTMLElement).closest('button')) return;
    const startX = ev.clientX - panel.offsetLeft;
    const startY = ev.clientY - panel.offsetTop;
    head.setPointerCapture(ev.pointerId);
    const onMove = function(e: PointerEvent) {
      panel.style.left = (e.clientX - startX) + 'px';
      panel.style.top = (e.clientY - startY) + 'px';
      aiChatClampFloat(panel);
    };
    const onUp = function() {
      head.removeEventListener('pointermove', onMove);
      head.removeEventListener('pointerup', onUp);
      head.removeEventListener('pointercancel', onUp);
      aiChatSaveFloatRect(panel);
    };
    head.addEventListener('pointermove', onMove);
    head.addEventListener('pointerup', onUp);
    head.addEventListener('pointercancel', onUp);
  });
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(function() { if (aiChatIsFloating()) aiChatSaveFloatRect(panel); }).observe(panel);
  }
  window.addEventListener('resize', function() { if (aiChatIsFloating()) aiChatClampFloat(panel); });
}

function setAiChatFloating(floating: boolean): void {
  const panel = document.getElementById('ai-chat-panel');
  const dock = document.getElementById(AI_CHAT_DOCK_PARENT_ID);
  const btn = document.getElementById('ai-chat-float-btn');
  if (!panel || !dock || aiChatIsFloating() === floating) return;
  if (floating) {
    const rect = aiChatLoadFloatRect();
    document.body.appendChild(panel);
    panel.classList.add('ai-floating', 'show');
    panel.style.left = rect.left + 'px';
    panel.style.top = rect.top + 'px';
    panel.style.width = rect.width + 'px';
    panel.style.height = rect.height + 'px';
    aiChatClampFloat(panel);
    aiChatInitFloatDrag(panel);
    setRightPanelTab('props');
  } else {
    panel.classList.remove('ai-floating');
    ['left', 'top', 'width', 'height'].forEach(function(k) { panel.style.removeProperty(k); });
    dock.appendChild(panel);
    setRightPanelTab('ai');
  }
  if (btn) {
    btn.title = floating ? 'Dock to panel' : 'Pop out';
    btn.innerHTML = floating ? '&#10514;' : '&#10138;';
  }
}

function toggleAiChatFloating(): void {
  setAiChatFloating(!aiChatIsFloating());
}

function setRightPanelTab(tab: string): void {
  if (tab === 'ai' && aiChatIsFloating()) {
    const floatPanel = document.getElementById('ai-chat-panel');
    if (floatPanel) floatPanel.classList.add('show');
    return;
  }
  const mode = tab === 'ai' ? 'ai' : 'props';
  const panel = document.getElementById('right-panel');
  const propsTab = document.getElementById('right-tab-props');
  const aiTab = document.getElementById('right-tab-ai');
  if (panel) {
    panel.classList.toggle('right-panel-tab-ai', mode === 'ai');
    panel.classList.toggle('right-panel-tab-props', mode !== 'ai');
  }
  if (propsTab) {
    propsTab.classList.toggle('active', mode !== 'ai');
    propsTab.setAttribute('aria-selected', mode !== 'ai' ? 'true' : 'false');
  }
  if (aiTab) {
    aiTab.classList.toggle('active', mode === 'ai');
    aiTab.setAttribute('aria-selected', mode === 'ai' ? 'true' : 'false');
  }
}

function toggleAiChatPanel(show?: boolean): void {
  const panel = document.getElementById('ai-chat-panel');
  if (!panel) return;
  if (show === false && aiChatIsFloating()) setAiChatFloating(false);
  panel.classList.toggle('show', show !== false);
  setRightPanelTab(show === false ? 'props' : 'ai');
  if (show !== false) {
    aiPermissionRefreshGrants();
    aiMcpRefresh();
  }
  if (show !== false && !AI_CHAT_STATE.messages.length) {
    aiChatAddMessage('assistant', 'AI proposals appear here for preview. Nothing changes in the project until you press Apply.');
  }
}

function aiChatAddMessage(role: 'user' | 'assistant', text: string, options?: Partial<AiChatMessage>): AiChatMessage {
  const message: AiChatMessage = Object.assign({ id: 'ai-msg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7), role, text }, options || {});
  AI_CHAT_STATE.messages.push(message);
  aiChatRender();
  return message;
}

function aiChatReloadActiveCanvasFromStorage(): boolean {
  if (!activeDiagramId || isVirtualTab(activeDiagramId)) return false;
  if (typeof loadDiagramData !== "function") return false;
  const data = loadDiagramData(activeDiagramId);
  if (!data) return false;
  state = data.state || { steps: [], transitions: [], connections: [] } as AiChatDiagramState;
  if (!Array.isArray(state.steps)) state.steps = [];
  if (!Array.isArray(state.transitions)) state.transitions = [];
  if (!Array.isArray((state as unknown as { parallels?: unknown[] }).parallels)) (state as unknown as { parallels?: unknown[] }).parallels = [];
  if (!Array.isArray(state.connections)) state.connections = [];
  if (!Array.isArray((state as unknown as { vars?: unknown[] }).vars)) (state as unknown as { vars?: unknown[] }).vars = [];
  nextId = data.nextId || 1;
  nextStepNum = Math.max(1, data.nextStepNum || 1);
  viewX = data.viewX ?? 60;
  viewY = data.viewY ?? 40;
  viewScale = data.viewScale ?? 1;
  if (typeof render === "function") render();
  if (typeof applyView === "function") applyView();
  if (typeof historyCommit === "function") historyCommit();
  return true;
}

function aiChatMakeApplyContext(): GrafcetStudioAIApply.ApplyContext {
  return {
    getProject: function() { return project; },
    saveProject: typeof saveProject === "function" ? saveProject : undefined,
    renderTree: typeof renderTree === "function" ? renderTree : undefined,
    renderGlobalVarTable: typeof renderGlobalVarTable === "function" ? renderGlobalVarTable : undefined,
    findNextAvailableBaseMr: typeof findNextAvailableBaseMr === 'function' ? findNextAvailableBaseMr : undefined,
    refresh: function() {
      if (typeof syncStructDataFromProjectData === 'function') syncStructDataFromProjectData();
      if (typeof syncVariableSignalAddressesFromDeviceTypes === 'function') syncVariableSignalAddressesFromDeviceTypes();
      if (activeDiagramId === VARS_TAB_ID && typeof renderGlobalVarTable === 'function') renderGlobalVarTable();
      if (activeDiagramId === IO_MAPPING_TAB_ID && typeof renderIOMappingTable === 'function') renderIOMappingTable((document.getElementById('iomap-filter') as HTMLSelectElement | null)?.value || 'All');
      aiChatReloadActiveCanvasFromStorage();
    }
  };
}

function aiChatValidatePreview(proposal: AiChatProposal): AiChatApplyResult {
  const bridge = aiChatBridge();
  if (!bridge || !bridge.contracts || !bridge.applyLayer) {
    return { ok: false, proposalId: proposal.id, dryRun: true, errors: ['AI bridge is not available.'], warnings: [], affectedIds: [] };
  }
  const validation = bridge.contracts.validateAiProposal(proposal);
  if (!validation.ok) return { ok: false, proposalId: proposal.id, dryRun: true, errors: validation.errors, warnings: [], affectedIds: [] };
  if (validation.value && validation.value.status !== 'validated') {
    return { ok: false, proposalId: proposal.id, dryRun: true, errors: ['Proposal must be validated before preview/apply; current status is ' + validation.value.status + '.'], warnings: [], affectedIds: [] };
  }
  return bridge.applyLayer.dryRunProposal(validation.value || proposal, { context: aiChatMakeApplyContext(), dryRun: true });
}

function aiChatAddProposal(proposal: AiChatProposal, sourceText?: string): AiChatProposalRecord {
  const bridge = aiChatBridge();
  const safeProposal = bridge && bridge.proposalParser
    ? bridge.proposalParser.normalizeAiProposal(aiChatClone(proposal))
    : aiChatClone(proposal);
  const preview = aiChatValidatePreview(safeProposal);
  const record: AiChatProposalRecord = {
    proposal: safeProposal,
    preview,
    sourceText: sourceText || '',
    editing: false,
    editError: ''
  };
  AI_CHAT_STATE.proposals[safeProposal.id] = record;
  aiChatAddMessage('assistant', safeProposal.summary || 'AI proposal preview.', { proposalId: safeProposal.id });
  return record;
}

function aiChatVariableRows(variable: Partial<AiChatVariableProposal>, extraRows?: Array<[string, unknown]>): Array<[string, unknown]> {
  const signalAddresses = variable.signalAddresses ? Object.keys(variable.signalAddresses).map(function(key) {
    return key + ': ' + variable.signalAddresses![key];
  }).join(', ') : '';
  return (extraRows || []).concat([
    ['Label', variable.label],
    ['Format', variable.format || variable.dataType],
    ['Kind', variable.kind],
    ['Address', variable.address],
    ['Source', variable.source],
    ['Signals', signalAddresses],
    ['Comment', variable.comment]
  ]);
}

function aiChatRenderRows(rows: Array<[string, unknown]>): string {
  return '<table class="ai-preview-table"><tbody>' + rows.filter(function(row) { return aiChatText(row[1], ''); }).map(function(row) {
    return '<tr><td>' + aiChatEscape(row[0]) + '</td><td>' + aiChatEscape(row[1]) + '</td></tr>';
  }).join('') + '</tbody></table>';
}

function aiChatRenderPreview(proposal: AiChatProposal): string {
  const data = (proposal && proposal.data ? proposal.data : {}) as Record<string, unknown>;
  if (proposal.intent === 'create-variable') {
    const createData = data as unknown as GrafcetStudioAIContracts.CreateVariableProposalData;
    return aiChatRenderRows(aiChatVariableRows(createData.variable || {}, [['Bucket', createData.bucket || 'user']]));
  }
  if (proposal.intent === 'clone-variable') {
    const cloneData = data as unknown as GrafcetStudioAIContracts.CloneVariableProposalData;
    const source = cloneData.source || {};
    const variables = Array.isArray(cloneData.variables) ? cloneData.variables : [];
    const sourceRows = aiChatRenderRows([
      ['Source Label', source.label],
      ['Source Id', source.id],
      ['Target Count', variables.length]
    ]);
    const variableTables = variables.map(function(variable, index) {
      return '<div class="ai-proposal-summary">Clone #' + aiChatEscape(index + 1) + '</div>' + aiChatRenderRows(aiChatVariableRows(variable || {}, []));
    }).join('');
    return sourceRows + variableTables;
  }
  if (proposal.intent === 'map-io') return aiChatRenderMapIOPreview(data as unknown as GrafcetStudioAIContracts.MapIOProposalData);
  if (proposal.intent === 'create-structure') return aiChatRenderStructurePreview(data as unknown as GrafcetStudioAIContracts.CreateStructureProposalData);
  if (proposal.intent === 'create-flow') return aiChatRenderFlowPreview(data as unknown as GrafcetStudioAIContracts.CreateFlowProposalData);
  if (proposal.intent === 'create-diagram') return aiChatRenderDiagramPreview(data as unknown as GrafcetStudioAIContracts.CreateDiagramProposalData);
  if (proposal.intent === 'edit-flow-relations') return aiFlowRelationsPreviewHtml(proposal);
  if (proposal.intent === 'edit-monitor-screen') return aiMonitorPreviewHtml(proposal);
  return '<pre class="ai-preview-json">' + aiChatEscape(JSON.stringify(data, null, 2)) + '</pre>';
}

function aiChatRenderTable(headers: string[], rows: unknown[][]): string {
  return '<table class="ai-preview-table ai-preview-grid"><thead><tr>' + headers.map(function(h) { return '<th>' + aiChatEscape(h) + '</th>'; }).join('') + '</tr></thead><tbody>' +
    rows.map(function(row) { return '<tr>' + row.map(function(cell) { return '<td>' + aiChatEscape(cell) + '</td>'; }).join('') + '</tr>'; }).join('') +
    '</tbody></table>';
}

function aiChatRenderMapIOPreview(data: GrafcetStudioAIContracts.MapIOProposalData): string {
  const io = project.ioMapping || { physicalIOs: [], entries: [] };
  const rows = (Array.isArray(data.entries) ? data.entries : []).map(function(entry) {
    const physical = (io.physicalIOs || []).find(function(p) { return p.id === entry.physicalIOId; });
    const current = (io.entries || []).find(function(e) { return e.physicalIOId === entry.physicalIOId; });
    const before = current && current.appVariable ? current.appVariable : '-';
    return [
      physical ? physical.deviceTag : entry.physicalIOId,
      physical ? physical.plcAddress : '?',
      physical ? physical.direction : '?',
      before === entry.appVariable ? before + ' (unchanged)' : before + ' -> ' + entry.appVariable
    ];
  });
  return aiChatRenderTable(['IO', 'PLC address', 'Dir', 'Mapping'], rows);
}

function aiChatRenderStructurePreview(data: GrafcetStudioAIContracts.CreateStructureProposalData): string {
  const signals = Array.isArray(data.signals) ? data.signals : [];
  return aiChatRenderRows([['Name', data.name], ['Signals', signals.length]]) +
    aiChatRenderTable(['Signal', 'Type', 'Var type', 'Comment'], signals.map(function(s) { return [s.name, s.dataType, s.varType, s.comment || '']; }));
}

function aiChatRenderFlowPreview(data: GrafcetStudioAIContracts.CreateFlowProposalData): string {
  const flow = data.flow || ({ steps: [], transitions: [] } as unknown as GrafcetStudioAIContracts.AiFlowProposal);
  const steps = (flow.steps || []).slice().sort(function(a, b) { return (a.number || 0) - (b.number || 0); });
  const stepName = function(id: string): string {
    const step = steps.find(function(s) { return s.id === id; });
    return step ? 'S' + (step.number ?? '?') : id;
  };
  const connections = flow.connections || [];
  const ends = function(transitionId: string, downstream: boolean): string {
    const ids = connections.filter(function(c) { return (downstream ? (c.from || c.fromId) : (c.to || c.toId)) === transitionId; })
      .map(function(c) { return String(downstream ? (c.to || c.toId) : (c.from || c.fromId)); });
    return ids.length ? ids.map(stepName).join(', ') : '?';
  };
  const stepRows = steps.map(function(s) {
    const actions = (s.actions || []).map(function(a) { return (a.qualifier || 'N') + ' ' + a.variable + (a.value != null && String(a.value).trim() !== '' ? ' := ' + String(a.value).trim() : ''); }).join('; ');
    return [(s.initial ? '>> ' : '') + 'S' + (s.number ?? '?') + (s.last ? ' (last)' : ''), s.label || '', actions || '-'];
  });
  const transitionRows = (flow.transitions || []).map(function(t) {
    return [ends(t.id, false) + ' -> ' + ends(t.id, true), t.condition || '(always)'];
  });
  const target = (project.diagrams || []).find(function(d) { return d.id === flow.id; })
    || (project.diagrams || []).find(function(d) { return !!flow.name && String(d.name || '').toLowerCase() === String(flow.name).toLowerCase(); });
  return aiChatRenderRows([['Adds to diagram', target ? target.name : (flow.name || flow.id) + ' (not found)']]) +
    aiChatRenderTable(['Step', 'Label', 'Actions'], stepRows) +
    aiChatRenderTable(['Transition', 'Condition'], transitionRows);
}

function aiChatRenderDiagramPreview(data: GrafcetStudioAIContracts.CreateDiagramProposalData): string {
  const unit = (project.units || []).find(function(u) { return u.id === data.unitId; });
  const rows: Array<[string, unknown]> = [
    ['Name', data.name],
    ['Unit', unit ? unit.name : data.unitId],
    ['Type', data.diagramType],
    ['Mode', data.mode || 'Auto']
  ];
  if (data.caller) {
    const caller = (project.diagrams || []).find(function(d) { return d.id === data.caller!.diagramId; });
    rows.push(['Called by', (caller ? caller.name : data.caller.diagramId) + ', step ' + (data.caller.stepNumber != null ? data.caller.stepNumber : data.caller.stepId)]);
  }
  return aiChatRenderRows(rows) + '<div class="ai-proposal-summary">An empty diagram is created; steps are added by a create-flow proposal.</div>';
}

// ---------- Form editing ----------
const AI_EDIT_DATA_TYPES = ['Bool', 'Int', 'Real', 'Word', 'DWord', 'Time'];
const AI_EDIT_VAR_TYPES = ['Input', 'Output', 'Var'];

function aiChatEditInput(proposalId: string, path: string, value: unknown, placeholder: string): string {
  return '<input class="ai-chat-input ai-edit-field" data-ai-edit="' + aiChatEscape(proposalId) + '" data-path="' + aiChatEscape(path) + '" value="' + aiChatEscape(value == null ? '' : value) + '" placeholder="' + aiChatEscape(placeholder) + '">';
}

function aiChatEditSelect(proposalId: string, path: string, value: unknown, options: string[]): string {
  const current = String(value == null ? '' : value);
  const all = options.indexOf(current) >= 0 || !current ? options : [current].concat(options);
  return '<select class="ai-chat-intent ai-edit-field" data-ai-edit="' + aiChatEscape(proposalId) + '" data-path="' + aiChatEscape(path) + '">' +
    all.map(function(o) { return '<option value="' + aiChatEscape(o) + '"' + (o === current ? ' selected' : '') + '>' + aiChatEscape(o) + '</option>'; }).join('') + '</select>';
}

function aiChatEditRow(label: string, fields: string): string {
  return '<div class="ai-edit-row"><span class="ai-edit-label">' + aiChatEscape(label) + '</span>' + fields + '</div>';
}

/** Returns form HTML, or '' when the intent is only editable as JSON. */
function aiChatRenderEditForm(proposal: AiChatProposal): string {
  const id = proposal.id;
  const data = proposal.data as unknown as Record<string, unknown>;
  const variableFields = function(prefix: string, v: Partial<GrafcetStudioAIContracts.AiVariableProposal>): string {
    return aiChatEditInput(id, prefix + '.label', v.label, 'Label') + aiChatEditInput(id, prefix + '.address', v.address, 'Address') + aiChatEditInput(id, prefix + '.comment', v.comment, 'Comment');
  };
  switch (proposal.intent) {
    case 'create-variable': {
      const v = ((data.variable || {}) as Partial<GrafcetStudioAIContracts.AiVariableProposal>);
      return aiChatEditRow('Variable', variableFields('variable', v)) + aiChatEditRow('Format', aiChatEditInput(id, 'variable.format', v.format, 'Format'));
    }
    case 'clone-variable':
      return ((data.variables || []) as GrafcetStudioAIContracts.AiVariableProposal[]).map(function(v, i) {
        return aiChatEditRow('Clone #' + (i + 1), variableFields('variables.' + i, v));
      }).join('');
    case 'map-io': {
      const physicals = (project.ioMapping && project.ioMapping.physicalIOs) || [];
      return ((data.entries || []) as GrafcetStudioProject.IOMappingEntry[]).map(function(e, i) {
        const physical = physicals.find(function(p) { return p.id === e.physicalIOId; });
        return aiChatEditRow(physical ? physical.deviceTag + ' (' + physical.plcAddress + ')' : e.physicalIOId, aiChatEditInput(id, 'entries.' + i + '.appVariable', e.appVariable, 'Variable or Variable.Signal'));
      }).join('');
    }
    case 'create-structure':
      return aiChatEditRow('Name', aiChatEditInput(id, 'name', data.name, 'Structure name')) +
        ((data.signals || []) as GrafcetStudioAIContracts.AiSignalProposal[]).map(function(s, i) {
          const p = 'signals.' + i;
          return aiChatEditRow('Signal #' + (i + 1), aiChatEditInput(id, p + '.name', s.name, 'Name') + aiChatEditSelect(id, p + '.dataType', s.dataType, AI_EDIT_DATA_TYPES) +
            aiChatEditSelect(id, p + '.varType', s.varType, AI_EDIT_VAR_TYPES) + aiChatEditInput(id, p + '.comment', s.comment, 'Comment'));
        }).join('');
  }
  return '';
}

function aiChatSetPath(target: Record<string, unknown>, path: string, value: string): void {
  const keys = path.split('.');
  let node: Record<string, unknown> = target;
  for (let i = 0; i < keys.length - 1; i++) {
    const next = node[keys[i]];
    if (!next || typeof next !== 'object') return;
    node = next as Record<string, unknown>;
  }
  node[keys[keys.length - 1]] = value;
}

function aiChatEditJson(proposalId: string): void {
  const record = AI_CHAT_STATE.proposals[proposalId];
  if (!record) return;
  record.editJson = true;
  aiChatRender();
}

function aiChatRenderList(items: unknown[] | undefined, className: string): string {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (!list.length) return '';
  return '<ul class="ai-message-list ' + className + '">' + list.map(function(item) { return '<li>' + aiChatEscape(item) + '</li>'; }).join('') + '</ul>';
}

function aiChatCanApply(record: AiChatProposalRecord | null): boolean {
  if (!record || !record.preview || record.proposal.status !== 'validated') return false;
  // Refused because the user changed the same item: Apply can work again once that is taken back.
  if (record.proposal.intent === 'edit-monitor-screen') return aiMonitorReady(record.proposal.id);
  if (!record.preview.ok) return false;
  return record.proposal.intent !== 'edit-flow-relations' || aiFlowRelationsReady(record.proposal.id);
}

function aiChatRenderProposal(record: AiChatProposalRecord): string {
  const proposal = record.proposal;
  const preview = record.preview || { ok: false, errors: ['Preview was not run.'], warnings: [] };
  const appliedOrDiscarded = proposal.status === 'applied' || proposal.status === 'discarded';
  const canApply = aiChatCanApply(record) && !appliedOrDiscarded;
  // Flow Relations edits were checked against the workbook as read when they arrived: ask the AI for a new one instead.
  // A monitoring screen is easier to correct with the mouse, after Apply.
  const canEdit = !appliedOrDiscarded && proposal.intent !== 'edit-flow-relations' && proposal.intent !== 'edit-monitor-screen';
  const form = record.editing && !record.editJson ? aiChatRenderEditForm(proposal) : '';
  const editBox = record.editing
    ? (form
        ? '<div class="ai-edit-form">' + form + '</div>'
        : '<textarea class="ai-chat-input" id="ai-edit-' + aiChatEscape(proposal.id) + '" rows="8">' + aiChatEscape(JSON.stringify(proposal, null, 2)) + '</textarea>') +
      '<div class="ai-proposal-actions"><button class="btn a" onclick="aiChatSaveEdit(\'' + aiChatEscape(proposal.id) + '\')">Save Edit</button><button class="btn" onclick="aiChatCancelEdit(\'' + aiChatEscape(proposal.id) + '\')">Cancel</button>' +
      (form ? '<button class="btn" onclick="aiChatEditJson(\'' + aiChatEscape(proposal.id) + '\')">Advanced (JSON)</button>' : '') + '</div>'
    : '';
  return '<div class="ai-proposal-head"><span class="ai-proposal-title">' + aiChatEscape(proposal.intent) + '</span><span class="ai-proposal-status">' + aiChatEscape(proposal.status) + '</span></div>' +
    '<div class="ai-proposal-summary">' + aiChatEscape(proposal.summary || 'Review this proposal before applying.') + '</div>' +
    aiChatRenderPreview(proposal) +
    aiChatRenderList(proposal.warnings, 'ai-warnings') +
    aiChatRenderList(preview.warnings, 'ai-warnings') +
    aiChatRenderList(proposal.errors, 'ai-errors') +
    aiChatRenderList(preview.errors, 'ai-errors') +
    (record.editError ? aiChatRenderList([record.editError], 'ai-errors') : '') +
    (record.undoError ? aiChatRenderList([record.undoError], 'ai-errors') : '') +
    (record.undone ? '<div class="ai-proposal-summary">Undone. The ' + (aiMonitorCanUndo(proposal.id) ? 'screen' : 'project') + ' was restored to its state before Apply.</div>' : '') +
    '<div class="ai-proposal-actions">' +
      '<button class="btn a" onclick="aiChatApplyProposal(\'' + aiChatEscape(proposal.id) + '\')" ' + (canApply ? '' : 'disabled') + '>Apply</button>' +
      '<button class="btn r" onclick="aiChatDiscardProposal(\'' + aiChatEscape(proposal.id) + '\')" ' + (appliedOrDiscarded ? 'disabled' : '') + '>Discard</button>' +
      '<button class="btn" onclick="aiChatEditProposal(\'' + aiChatEscape(proposal.id) + '\')" ' + (canEdit ? '' : 'disabled') + '>Edit</button>' +
      ((record.undo || aiMonitorCanUndo(proposal.id)) && !record.undone ? '<button class="btn" onclick="aiChatUndoProposal(\'' + aiChatEscape(proposal.id) + '\')">Undo</button>' : '') +
    '</div>' + editBox;
}

function aiChatRender(): void {
  const body = aiChatGetBody();
  if (!body) return;
  body.innerHTML = AI_CHAT_STATE.messages.map(function(message) {
    const record = message.proposalId ? AI_CHAT_STATE.proposals[message.proposalId] : null;
    const classes = ['ai-bubble', message.role === 'user' ? 'ai-bubble-user' : 'ai-bubble-assistant'];
    if (message.error) classes.push('ai-bubble-error');
    return '<div class="' + classes.join(' ') + '">' +
      (record ? aiChatRenderProposal(record) : message.permissionId && AI_PERMISSION_STATE.requests[message.permissionId] ? aiPermissionRenderCard(AI_PERMISSION_STATE.requests[message.permissionId]) : aiChatEscape(message.text)) +
    '</div>';
  }).join('');
  body.scrollTop = body.scrollHeight;
}

function aiChatTakeSnapshot(extraDiagramIds?: string[]): AiProjectSnapshot {
  if (typeof flushState === 'function' && activeDiagramId && !isVirtualTab(activeDiagramId)) flushState();
  const ids = (project.diagrams || []).map(function(d) { return d.id; }).concat(extraDiagramIds || []);
  const diagrams: Record<string, string | null> = {};
  ids.forEach(function(id) { if (id) diagrams[id] = GrafcetStudioStorePersistence.readDiagramText(id); });
  return { project: JSON.stringify(project), diagrams };
}

/** Diagram content only; view position/zoom may change without counting as an edit. */
function aiChatDiagramContent(raw: string | null): string {
  if (!raw) return '';
  try {
    const data = JSON.parse(raw);
    return JSON.stringify({ state: data.state, nextId: data.nextId, nextStepNum: data.nextStepNum });
  } catch (_) {
    return raw;
  }
}

function aiChatSnapshotMatches(snapshot: AiProjectSnapshot): boolean {
  const now = aiChatTakeSnapshot(Object.keys(snapshot.diagrams));
  if (now.project !== snapshot.project) return false;
  return Object.keys(snapshot.diagrams).every(function(id) {
    return aiChatDiagramContent(now.diagrams[id]) === aiChatDiagramContent(snapshot.diagrams[id]);
  });
}

/** Proposals that draw or add flows: not while connected to a PLC (flow-lock.ts). */
const AI_FLOW_INTENTS: string[] = ['create-flow', 'create-diagram'];

function aiChatUndoProposal(proposalId: string): void {
  const record = AI_CHAT_STATE.proposals[proposalId];
  if (record && !record.undone && aiMonitorCanUndo(proposalId)) {
    record.undoError = aiMonitorUndo(proposalId);
    record.undone = !record.undoError;
    aiChatRender();
    return;
  }
  if (!record || !record.undo || record.undone) return;
  if (AI_FLOW_INTENTS.indexOf(record.proposal.intent) >= 0 && flowEditBlocked()) return;
  if (!aiChatSnapshotMatches(record.undo.after)) {
    record.undoError = 'The project changed after this proposal was applied; undoing now would discard those edits. Revert them first, or undo manually.';
    aiChatRender();
    return;
  }
  const before = record.undo.before;
  const touched = Object.keys(before.diagrams).concat(Object.keys(record.undo.after.diagrams));
  touched.forEach(function(id) {
    const raw = Object.prototype.hasOwnProperty.call(before.diagrams, id) ? before.diagrams[id] : null;
    if (raw === null) GrafcetStudioStorePersistence.deleteDiagramData(id);
    else GrafcetStudioStorePersistence.writeDiagramText(id, raw);
  });
  project = JSON.parse(before.project);
  const context = aiChatMakeApplyContext();
  if (context.saveProject) context.saveProject();
  if (context.renderTree) context.renderTree();
  if (context.renderGlobalVarTable) context.renderGlobalVarTable();
  if (context.refresh) context.refresh();
  record.undone = true;
  record.undoError = '';
  aiChatRender();
}

function aiChatApplyProposal(proposalId: string): void {
  const record = AI_CHAT_STATE.proposals[proposalId];
  if (!record || record.proposal.status === 'applied' || record.proposal.status === 'discarded') return;
  if (AI_FLOW_INTENTS.indexOf(record.proposal.intent) >= 0 && flowEditBlocked()) return;
  record.preview = aiChatValidatePreview(record.proposal);
  if (!aiChatCanApply(record)) {
    aiChatRender();
    return;
  }
  if (record.proposal.intent === 'edit-flow-relations') {
    record.preview = aiFlowRelationsApply(record.proposal);
    aiChatRender();
    return;
  }
  if (record.proposal.intent === 'edit-monitor-screen') {
    record.preview = aiMonitorApply(record.proposal);
    aiChatRender();
    return;
  }
  try {
    const before = aiChatTakeSnapshot();
    const result = aiChatBridge()!.applyLayer.applyProposal(record.proposal, { context: aiChatMakeApplyContext() });
    if (!result.ok) record.preview = result;
    else {
      record.preview = Object.assign({}, result, { warnings: result.warnings || [], errors: [] });
      record.undo = { before, after: aiChatTakeSnapshot(Object.keys(before.diagrams)) };
    }
  } catch (error) {
    record.preview = { ok: false, proposalId, dryRun: false, affectedIds: [], warnings: [], errors: [error instanceof Error ? error.message : String(error)], changed: false };
  }
  aiChatRender();
}

function aiChatDiscardProposal(proposalId: string): void {
  const record = AI_CHAT_STATE.proposals[proposalId];
  if (!record || record.proposal.status === 'applied' || record.proposal.status === 'discarded') return;
  record.proposal.status = 'discarded';
  record.preview = { ok: false, proposalId, dryRun: true, affectedIds: [], warnings: [], errors: ['Proposal was discarded.'], changed: false };
  aiChatRender();
}

function aiChatEditProposal(proposalId: string): void {
  const record = AI_CHAT_STATE.proposals[proposalId];
  if (!record || record.proposal.status === 'applied' || record.proposal.status === 'discarded') return;
  record.editing = true;
  record.editError = '';
  aiChatRender();
}

function aiChatCancelEdit(proposalId: string): void {
  const record = AI_CHAT_STATE.proposals[proposalId];
  if (!record) return;
  record.editing = false;
  record.editJson = false;
  record.editError = '';
  aiChatRender();
}

/** Form fields write into a copy of the proposal; the JSON textarea replaces it wholesale. */
function aiChatReadEditedProposal(record: AiChatProposalRecord, proposalId: string): unknown {
  const input = document.getElementById('ai-edit-' + proposalId) as HTMLTextAreaElement | null;
  if (input) return JSON.parse(input.value);
  const edited = aiChatClone(record.proposal) as unknown as Record<string, unknown>;
  const fields = Array.prototype.slice.call(document.querySelectorAll('[data-ai-edit="' + proposalId + '"]')) as Array<HTMLInputElement | HTMLSelectElement>;
  fields.forEach(function(field) {
    const path = field.getAttribute('data-path');
    if (path) aiChatSetPath(edited.data as Record<string, unknown>, path, field.value.trim());
  });
  return edited;
}

function aiChatSaveEdit(proposalId: string): void {
  const record = AI_CHAT_STATE.proposals[proposalId];
  if (!record) return;
  try {
    const edited = aiChatReadEditedProposal(record, proposalId);
    const bridge = aiChatBridge()!;
    const normalized = bridge.proposalParser.normalizeAiProposal(edited as AiChatProposal);
    const validation = bridge.contracts.validateAiProposal(normalized);
    if (!validation.ok || !validation.value) {
      record.editError = validation.errors.join('; ');
      aiChatRender();
      return;
    }
    record.proposal = validation.value;
    record.preview = aiChatValidatePreview(record.proposal);
    record.editing = false;
    record.editJson = false;
    record.editError = '';
    if (record.proposal.id !== proposalId) {
      delete AI_CHAT_STATE.proposals[proposalId];
      AI_CHAT_STATE.proposals[record.proposal.id] = record;
      AI_CHAT_STATE.messages.forEach(function(message) { if (message.proposalId === proposalId) message.proposalId = record.proposal.id; });
    }
  } catch (error) {
    record.editError = 'Edited proposal JSON is invalid: ' + (error instanceof Error ? error.message : String(error));
  }
  aiChatRender();
}

/** Every label an action or condition may legitimately reference in this diagram. */
function aiFlowReviewKnownVariables(diagramState: { vars?: Array<{ label?: string }> } | null): string[] {
  return GrafcetStudioAIApply.knownVariableLabels(project, diagramState);
}

function aiFlowReviewRun(diagramId: string): { name: string; findings: GrafcetStudioFlowReview.Finding[] } {
  const meta = (project.diagrams || []).find(function(d) { return d.id === diagramId; });
  if (activeDiagramId === diagramId && typeof flushState === 'function') flushState();
  const stored = typeof loadDiagramData === 'function' ? loadDiagramData(diagramId) : null;
  const diagramState = (stored && stored.state) || { steps: [], transitions: [], connections: [] };
  const extra = diagramState as unknown as { parallels?: Array<{ id: string }>; vars?: Array<{ label?: string }> };
  return {
    name: (meta && meta.name) || diagramId,
    findings: GrafcetStudioFlowReview.reviewDiagram({
      steps: diagramState.steps || [],
      transitions: diagramState.transitions || [],
      connections: diagramState.connections || [],
      parallels: extra.parallels || [],
      knownVariables: aiFlowReviewKnownVariables(extra)
    })
  };
}

/** Review button: structural findings of the open diagram, checked offline. */
function aiChatReviewActiveFlow(): void {
  toggleAiChatPanel(true);
  if (!activeDiagramId || isVirtualTab(activeDiagramId)) {
    aiChatAddMessage('assistant', 'Open a Grafcet diagram first, then press Review flow.', { error: true });
    return;
  }
  const review = aiFlowReviewRun(activeDiagramId);
  aiChatAddMessage('user', 'Review flow "' + review.name + '"');
  aiChatAddMessage('assistant', 'Structural check of "' + review.name + '":\n' + GrafcetStudioFlowReview.formatFindings(review.findings), { error: review.findings.some(function(f) { return f.severity === 'error'; }) });
}

function aiPermissionCurrentProjectId(): string {
  return project && typeof project.id === 'string' ? project.id : '';
}

function aiPermissionMissingScopes(scopes: string[]): string[] {
  const projectScopes = AI_PERMISSION_STATE.projectId === aiPermissionCurrentProjectId() ? AI_PERMISSION_STATE.projectScopes : [];
  return scopes.filter(function(scope) {
    return AI_PERMISSION_STATE.sessionScopes.indexOf(scope) < 0 && projectScopes.indexOf(scope) < 0;
  });
}

/** Shows a permission card in the AI panel; returns its id. */
function aiPermissionAsk(title: string, preview: unknown, scopes: string[], missing: string[], onAllow: () => void, onDeny: () => void): string {
  const id = 'ai-perm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  AI_PERMISSION_STATE.requests[id] = { id, title, preview, scopes, missing, status: 'pending', onAllow, onDeny };
  aiChatAddMessage('assistant', 'Cần bạn cho phép.', { permissionId: id });
  return id;
}

/** The AI client stopped waiting: the card can no longer be answered and nothing is sent. */
function aiPermissionExpire(id: string): void {
  const item = AI_PERMISSION_STATE.requests[id];
  if (!item || item.status !== 'pending') return;
  item.status = 'expired';
  aiChatRender();
}

function aiPermissionRenderCard(item: AiPermissionRequest): string {
  const json = JSON.stringify(item.preview, null, 2);
  const size = json.length >= 1024 ? (json.length / 1024).toFixed(1) + ' KB' : json.length + ' ký tự';
  const scopeList = item.scopes.map(function(scope) {
    const label = AI_SCOPE_LABELS[scope] || scope;
    return '<li>' + aiChatEscape(label) + (item.missing.indexOf(scope) >= 0 ? '' : ' <span class="ai-perm-granted">(đã cho phép)</span>') + '</li>';
  }).join('');
  const pending = item.status === 'pending';
  const disabled = pending ? '' : ' disabled';
  const canProject = !!aiPermissionCurrentProjectId();
  const statusText: Record<string, string> = {
    once: 'Đã cho phép một lần. Đã gửi cho AI.',
    session: 'Đã cho phép đến khi tắt app. Đã gửi cho AI.',
    project: 'Đã cho phép với project này. Đã gửi cho AI.',
    deny: 'Đã từ chối. Không gửi gì cho AI.',
    expired: 'AI đã ngừng chờ. Chưa gửi gì; AI có thể hỏi lại.'
  };
  return '<div class="ai-proposal-head"><span class="ai-proposal-title">' + aiChatEscape(item.title) + '</span></div>' +
    '<div class="ai-proposal-summary">Nếu cho phép, app sẽ gửi các dữ liệu sau cho AI (' + aiChatEscape(size) + '):</div>' +
    '<ul class="ai-message-list">' + scopeList + '</ul>' +
    '<details class="ai-perm-details"><summary>Xem dữ liệu</summary><pre class="ai-preview-json">' + aiChatEscape(json) + '</pre></details>' +
    (pending
      ? '<div class="ai-proposal-actions">' +
          '<button class="btn a" onclick="aiPermissionDecide(\'' + item.id + '\', \'once\')"' + disabled + '>Cho phép một lần</button>' +
          '<button class="btn" onclick="aiPermissionDecide(\'' + item.id + '\', \'session\')"' + disabled + '>Cho phép đến khi tắt app</button>' +
          (canProject ? '<button class="btn" onclick="aiPermissionDecide(\'' + item.id + '\', \'project\')"' + disabled + '>Luôn cho phép với project này</button>' : '') +
          '<button class="btn r" onclick="aiPermissionDecide(\'' + item.id + '\', \'deny\')"' + disabled + '>Từ chối</button>' +
        '</div>'
      : '<div class="ai-proposal-summary">' + aiChatEscape(statusText[item.status] || '') + '</div>');
}

function aiPermissionDecide(id: string, choice: AiPermissionChoice): void {
  const item = AI_PERMISSION_STATE.requests[id];
  if (!item || item.status !== 'pending') return;
  item.status = choice;
  if (choice === 'deny') {
    aiChatRender();
    item.onDeny();
    return;
  }
  if (choice === 'session') {
    item.missing.forEach(function(scope) { if (AI_PERMISSION_STATE.sessionScopes.indexOf(scope) < 0) AI_PERMISSION_STATE.sessionScopes.push(scope); });
  }
  if (choice === 'project') {
    const projectId = aiPermissionCurrentProjectId();
    if (AI_PERMISSION_STATE.projectId !== projectId) {
      AI_PERMISSION_STATE.projectId = projectId;
      AI_PERMISSION_STATE.projectScopes = [];
    }
    item.missing.forEach(function(scope) { if (AI_PERMISSION_STATE.projectScopes.indexOf(scope) < 0) AI_PERMISSION_STATE.projectScopes.push(scope); });
    aiPermissionsPost('grant', { projectId, scopes: item.missing.join(',') });
  }
  aiChatRender();
  item.onAllow();
}

function aiPermissionRefreshGrants(): void {
  const projectId = aiPermissionCurrentProjectId();
  if (projectId) aiPermissionsPost('get', { projectId });
  else aiPermissionRenderGrants();
}

function aiPermissionRevoke(): void {
  AI_PERMISSION_STATE.sessionScopes = [];
  const projectId = aiPermissionCurrentProjectId();
  if (projectId) aiPermissionsPost('revoke', { projectId });
  AI_PERMISSION_STATE.projectScopes = [];
  aiPermissionRenderGrants();
}

function receiveAiGrants(payload: { projectId: string; scopes: string[]; error?: string }): void {
  if (payload.projectId !== aiPermissionCurrentProjectId()) return;
  AI_PERMISSION_STATE.projectId = payload.projectId;
  AI_PERMISSION_STATE.projectScopes = Array.isArray(payload.scopes) ? payload.scopes.slice() : [];
  aiPermissionRenderGrants(payload.error);
  if (typeof mcpGrantsArrived === 'function') mcpGrantsArrived();
}

function aiPermissionRenderGrants(error?: string): void {
  const line = document.getElementById('ai-settings-grants');
  if (!line) return;
  const all = AI_PERMISSION_STATE.projectScopes.concat(AI_PERMISSION_STATE.sessionScopes.filter(function(s) { return AI_PERMISSION_STATE.projectScopes.indexOf(s) < 0; }));
  const labels = all.map(function(scope) { return AI_SCOPE_LABELS[scope] || scope; });
  line.textContent = (error ? error + ' | ' : '') + (labels.length ? 'AI được xem: ' + labels.join(', ') : 'Chưa cho AI xem dữ liệu nào. App sẽ hỏi bạn trước.');
}

function aiPermissionsPost(action: 'get' | 'grant' | 'revoke', extra?: Record<string, string>): boolean {
  const host = (window as Window & { chrome?: { webview?: { postMessage?: (message: unknown) => void } } }).chrome;
  if (!host || !host.webview || typeof host.webview.postMessage !== 'function') return false;
  host.webview.postMessage({ type: 'AI_PERMISSIONS', payload: Object.assign({ action }, extra || {}) });
  return true;
}

// ---------- MCP server switch (docs/DESIGN_MCP.md) ----------
interface AiMcpStatus { enabled: boolean; error?: string; exePath?: string; }

const AI_MCP_STATE: { status: AiMcpStatus | null; busy: boolean } = { status: null, busy: false };

function aiMcpPost(action: 'get' | 'enable' | 'disable'): boolean {
  const host = (window as Window & { chrome?: { webview?: { postMessage?: (message: unknown) => void } } }).chrome;
  if (!host || !host.webview || typeof host.webview.postMessage !== 'function') return false;
  host.webview.postMessage({ type: 'MCP_SETTINGS', payload: { action } });
  return true;
}

function aiMcpRefresh(): void {
  if (!aiMcpPost('get')) aiMcpRender(false);
}

function aiMcpToggle(): void {
  if (AI_MCP_STATE.busy) return;
  const enabled = !!(AI_MCP_STATE.status && AI_MCP_STATE.status.enabled);
  if (!aiMcpPost(enabled ? 'disable' : 'enable')) return;
  AI_MCP_STATE.busy = true;
  aiMcpRender(true);
}

function aiMcpCopyPath(): void {
  const path = AI_MCP_STATE.status && AI_MCP_STATE.status.exePath;
  if (!path) return;
  navigator.clipboard.writeText(path).then(function() { toast('MCP server path copied'); });
}

function receiveMcpStatus(status: AiMcpStatus): void {
  AI_MCP_STATE.status = status;
  AI_MCP_STATE.busy = false;
  aiMcpRender(true);
}

function aiMcpRender(inHost: boolean): void {
  const line = document.getElementById('ai-mcp-status');
  const toggle = document.getElementById('ai-mcp-toggle') as HTMLButtonElement | null;
  const copy = document.getElementById('ai-mcp-copy') as HTMLButtonElement | null;
  const status = AI_MCP_STATE.status;
  const enabled = !!(status && status.enabled);
  if (line) {
    let text = !inHost ? 'MCP: only available in the desktop app.'
      : !status ? 'MCP: checking...'
      : enabled ? 'MCP: On. AI clients can connect.'
      : 'MCP: Off.';
    if (status && status.error) text += ' ' + status.error;
    line.textContent = text;
    line.classList.toggle('warn', !!(status && status.error));
  }
  if (toggle) {
    toggle.textContent = enabled ? 'Turn off' : 'Turn on';
    toggle.disabled = !inHost || !status || AI_MCP_STATE.busy;
  }
  if (copy) {
    copy.disabled = !(status && status.exePath);
    copy.title = status && status.exePath ? status.exePath : 'MCP server exe not found next to the app';
  }
}

(window as unknown as { setRightPanelTab: typeof setRightPanelTab }).setRightPanelTab = setRightPanelTab;
(window as unknown as { toggleAiChatPanel: typeof toggleAiChatPanel }).toggleAiChatPanel = toggleAiChatPanel;
(window as unknown as { aiChatReviewActiveFlow: typeof aiChatReviewActiveFlow }).aiChatReviewActiveFlow = aiChatReviewActiveFlow;
(window as unknown as { aiChatApplyProposal: typeof aiChatApplyProposal }).aiChatApplyProposal = aiChatApplyProposal;
(window as unknown as { aiChatUndoProposal: typeof aiChatUndoProposal }).aiChatUndoProposal = aiChatUndoProposal;
(window as unknown as { aiChatDiscardProposal: typeof aiChatDiscardProposal }).aiChatDiscardProposal = aiChatDiscardProposal;
(window as unknown as { aiChatEditProposal: typeof aiChatEditProposal }).aiChatEditProposal = aiChatEditProposal;
(window as unknown as { aiChatCancelEdit: typeof aiChatCancelEdit }).aiChatCancelEdit = aiChatCancelEdit;
(window as unknown as { aiChatSaveEdit: typeof aiChatSaveEdit }).aiChatSaveEdit = aiChatSaveEdit;
(window as unknown as { aiChatEditJson: typeof aiChatEditJson }).aiChatEditJson = aiChatEditJson;
(window as unknown as { aiPermissionDecide: typeof aiPermissionDecide }).aiPermissionDecide = aiPermissionDecide;
(window as unknown as { aiPermissionRevoke: typeof aiPermissionRevoke }).aiPermissionRevoke = aiPermissionRevoke;
(window as unknown as { aiPermissionRefreshGrants: typeof aiPermissionRefreshGrants }).aiPermissionRefreshGrants = aiPermissionRefreshGrants;
(window as unknown as { receiveAiGrants: typeof receiveAiGrants }).receiveAiGrants = receiveAiGrants;
(window as unknown as { aiMcpToggle: typeof aiMcpToggle }).aiMcpToggle = aiMcpToggle;
(window as unknown as { aiMcpCopyPath: typeof aiMcpCopyPath }).aiMcpCopyPath = aiMcpCopyPath;
(window as unknown as { receiveMcpStatus: typeof receiveMcpStatus }).receiveMcpStatus = receiveMcpStatus;
