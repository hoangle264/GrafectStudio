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
  /** Assistant routing result: the original request and the intent it was routed to. */
  routedText?: string;
  routedIntent?: string;
  streaming?: boolean;
  streamStatus?: string[];
  streamText?: string;
  streamDone?: boolean;
  /** Assistant answer from the `reply` tool; part of the conversation the assistant remembers. */
  chatReply?: boolean;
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
  pendingRawText: string;
  pendingRequestId: string | null;
  pendingStreamMessageId: string | null;
  pendingStreamFinalText: string;
  /** Index in `messages` where the current conversation starts (set by "New conversation"). */
  conversationStart: number;
} = {
  conversationStart: 0,
  messages: [],
  proposals: {},
  pendingRawText: '',
  pendingRequestId: null,
  pendingStreamMessageId: null,
  pendingStreamFinalText: ''
};

type AiPermissionChoice = 'once' | 'session' | 'project' | 'deny';

interface AiPermissionRequest {
  id: string;
  title: string;
  /** Exactly what will be sent if allowed (shown under "View data"). */
  preview: unknown;
  scopes: string[];
  missing: string[];
  status: 'pending' | AiPermissionChoice;
  onAllow: () => void;
  onDeny: () => void;
}

const AI_PERMISSION_STATE: {
  liveAi: boolean | null;
  sessionScopes: string[];
  projectId: string;
  projectScopes: string[];
  requests: Record<string, AiPermissionRequest>;
} = {
  liveAi: null,
  sessionScopes: [],
  projectId: '',
  projectScopes: [],
  requests: {}
};

const AI_SCOPE_LABELS: Record<string, string> = {
  variable: 'Variables',
  unit: 'Units',
  diagram: 'Diagram info',
  step: 'Steps, transitions and connections',
  io: 'IO mapping',
  structure: 'Device structures',
  robot: 'Robot flows and variables (ABB code generation)'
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
  const title = document.getElementById('rpanel-head-title');
  const propsTab = document.getElementById('right-tab-props');
  const aiTab = document.getElementById('right-tab-ai');
  if (panel) {
    panel.classList.toggle('right-panel-tab-ai', mode === 'ai');
    panel.classList.toggle('right-panel-tab-props', mode !== 'ai');
  }
  if (title) title.textContent = mode === 'ai' ? 'AI PREVIEW' : 'PROPERTIES';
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
    aiSettingsPost('get');
    aiPermissionRefreshGrants();
  }
  if (show !== false && !AI_CHAT_STATE.messages.length) {
    aiChatAddMessage('assistant', 'Create or receive an AI proposal here. Preview and validation are required before Apply is enabled.');
  }
}

function aiChatAddMessage(role: 'user' | 'assistant', text: string, options?: Partial<AiChatMessage>): AiChatMessage {
  const message: AiChatMessage = Object.assign({ id: 'ai-msg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7), role, text }, options || {});
  AI_CHAT_STATE.messages.push(message);
  aiChatRender();
  return message;
}

function aiChatFindMessage(messageId: string | null): AiChatMessage | null {
  for (let index = 0; index < AI_CHAT_STATE.messages.length; index++) {
    if (AI_CHAT_STATE.messages[index].id === messageId) return AI_CHAT_STATE.messages[index];
  }
  return null;
}

function aiChatResetPendingStream(): void {
  AI_CHAT_STATE.pendingRawText = '';
  AI_CHAT_STATE.pendingStreamFinalText = '';
  AI_CHAT_STATE.pendingStreamMessageId = null;
}

function aiChatEnsureStreamMessage(): AiChatMessage {
  let message = aiChatFindMessage(AI_CHAT_STATE.pendingStreamMessageId);
  if (!message) {
    message = aiChatAddMessage('assistant', 'AI streaming started...', { streaming: true, streamStatus: [], streamText: '', streamDone: false });
    AI_CHAT_STATE.pendingStreamMessageId = message.id;
  }
  return message;
}

function aiChatAppendStreamStatus(text: string): void {
  const message = aiChatEnsureStreamMessage();
  const value = aiChatText(text, 'Streaming update.');
  if (value) message.streamStatus!.push(value);
  message.text = message.streamStatus!.slice(-3).join('\n');
  aiChatRender();
}

function aiChatAppendStreamDelta(text: unknown): void {
  const message = aiChatEnsureStreamMessage();
  message.streamText += String(text == null ? '' : text);
  AI_CHAT_STATE.pendingRawText += String(text == null ? '' : text);
  message.text = 'Receiving proposal JSON... ' + message.streamText!.length + ' chars';
  aiChatRender();
}

function aiChatFinalizeStream(rawText: string): { ok: boolean; proposal?: AiChatProposal; rawText?: string; errors?: string[] } {
  const bridge = aiChatBridge();
  const finalText = String(rawText == null || rawText === '' ? AI_CHAT_STATE.pendingRawText : rawText);
  const message = aiChatEnsureStreamMessage();
  message.streamDone = true;
  message.text = 'Validating final AI proposal...';
  const result: GrafcetStudioAIMockService.MockAiResponse | { ok: boolean; errors: string[] } = bridge && bridge.mockService
    ? bridge.mockService.receiveHostResponse(finalText)
    : { ok: false, errors: ['AI bridge is not available.'] };
  if (result.ok && 'proposal' in result && result.proposal) {
    aiChatAddProposal(result.proposal, result.rawText);
    message.text = 'Streaming complete. Proposal is ready for preview.';
  } else {
    message.error = true;
    message.text = (result.errors || ['AI streaming response failed validation.']).join('; ');
  }
  aiChatResetPendingStream();
  aiChatRender();
  return result;
}

function aiChatFailStream(text: string): void {
  const message = aiChatEnsureStreamMessage();
  message.error = true;
  message.streamDone = true;
  message.text = aiChatText(text, 'AI streaming failed before producing a complete validated proposal.');
  aiChatResetPendingStream();
  aiChatRender();
}
function aiChatReloadActiveCanvasFromStorage(): boolean {
  if (!activeDiagramId || activeDiagramId === VARS_TAB_ID || activeDiagramId === IO_MAPPING_TAB_ID || String(activeDiagramId).indexOf("__struct__:") === 0) return false;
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
    return [(s.initial ? '>> ' : '') + 'S' + (s.number ?? '?'), s.label || '', actions || '-'];
  });
  const transitionRows = (flow.transitions || []).map(function(t) {
    return [ends(t.id, false) + ' -> ' + ends(t.id, true), t.condition || '(always)'];
  });
  return aiChatRenderRows([['Flow', flow.name || flow.id], ['Mode', flow.mode]]) +
    aiChatRenderTable(['Step', 'Label', 'Actions'], stepRows) +
    aiChatRenderTable(['Transition', 'Condition'], transitionRows);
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
  return !!record && !!record.preview && record.preview.ok && record.proposal.status === 'validated';
}

function aiChatRenderProposal(record: AiChatProposalRecord): string {
  const proposal = record.proposal;
  const preview = record.preview || { ok: false, errors: ['Preview was not run.'], warnings: [] };
  const appliedOrDiscarded = proposal.status === 'applied' || proposal.status === 'discarded';
  const canApply = aiChatCanApply(record) && !appliedOrDiscarded;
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
    (record.undone ? '<div class="ai-proposal-summary">Undone. The project was restored to its state before Apply.</div>' : '') +
    '<div class="ai-proposal-actions">' +
      '<button class="btn a" onclick="aiChatApplyProposal(\'' + aiChatEscape(proposal.id) + '\')" ' + (canApply ? '' : 'disabled') + '>Apply</button>' +
      '<button class="btn r" onclick="aiChatDiscardProposal(\'' + aiChatEscape(proposal.id) + '\')" ' + (appliedOrDiscarded ? 'disabled' : '') + '>Discard</button>' +
      '<button class="btn" onclick="aiChatEditProposal(\'' + aiChatEscape(proposal.id) + '\')" ' + (appliedOrDiscarded ? 'disabled' : '') + '>Edit</button>' +
      (record.undo && !record.undone ? '<button class="btn" onclick="aiChatUndoProposal(\'' + aiChatEscape(proposal.id) + '\')">Undo</button>' : '') +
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
      (record ? aiChatRenderProposal(record) : message.permissionId && AI_PERMISSION_STATE.requests[message.permissionId] ? aiPermissionRenderCard(AI_PERMISSION_STATE.requests[message.permissionId]) : aiChatEscape(message.text) + (message.routedText ? aiChatRenderRouteActions(message) : '')) +
    '</div>';
  }).join('');
  body.scrollTop = body.scrollHeight;
}

function aiChatDiagramKey(id: string): string {
  return 'gf2-diag-' + id;
}

function aiChatReadStorage(key: string): string | null {
  try { return localStorage.getItem(key); } catch (_) { return null; }
}

function aiChatTakeSnapshot(extraDiagramIds?: string[]): AiProjectSnapshot {
  if (typeof flushState === 'function' && activeDiagramId && !isVirtualTab(activeDiagramId)) flushState();
  const ids = (project.diagrams || []).map(function(d) { return d.id; }).concat(extraDiagramIds || []);
  const diagrams: Record<string, string | null> = {};
  ids.forEach(function(id) { if (id) diagrams[id] = aiChatReadStorage(aiChatDiagramKey(id)); });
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

function aiChatUndoProposal(proposalId: string): void {
  const record = AI_CHAT_STATE.proposals[proposalId];
  if (!record || !record.undo || record.undone) return;
  if (!aiChatSnapshotMatches(record.undo.after)) {
    record.undoError = 'The project changed after this proposal was applied; undoing now would discard those edits. Revert them first, or undo manually.';
    aiChatRender();
    return;
  }
  const before = record.undo.before;
  const touched = Object.keys(before.diagrams).concat(Object.keys(record.undo.after.diagrams));
  touched.forEach(function(id) {
    const raw = Object.prototype.hasOwnProperty.call(before.diagrams, id) ? before.diagrams[id] : null;
    try {
      if (raw === null) localStorage.removeItem(aiChatDiagramKey(id));
      else localStorage.setItem(aiChatDiagramKey(id), raw);
    } catch (_) { /* storage unavailable */ }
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
  record.preview = aiChatValidatePreview(record.proposal);
  if (!aiChatCanApply(record)) {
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

function aiChatBuildRequest(message: string, intent: string): GrafcetStudioAIContextBuilder.BuildAiRequestResult {
  const bridge = aiChatBridge()!;
  return bridge.contextBuilder.buildAiRequest({
    message,
    selectedIntent: intent,
    rawProject: project,
    selection: { diagramId: activeDiagramId && !isVirtualTab(activeDiagramId) ? activeDiagramId : undefined }
  });
}

const AI_AGENT_HISTORY_MESSAGES = 8;
const AI_AGENT_HISTORY_CHARS = 1500;

function aiChatProposalHistoryLine(record: AiChatProposalRecord): string {
  const proposal = record.proposal;
  const state = record.undone ? 'applied, then undone' : proposal.status === 'applied' ? 'applied' : proposal.status === 'discarded' ? 'discarded' : 'not applied yet';
  return '[Proposal ' + proposal.intent + ': ' + aiChatText(proposal.summary, '(no summary)') + ' - ' + state + ']';
}

/**
 * The last few conversation entries for the assistant: user messages, its replies and one line per proposal.
 * Status lines, permission cards and tool data are never included; data must be read again through the tools.
 * The newest user message is the current request and is sent separately.
 */
function aiChatConversationHistory(): Array<{ role: 'user' | 'assistant'; text: string }> {
  const entries: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  AI_CHAT_STATE.messages.slice(AI_CHAT_STATE.conversationStart).forEach(function(message) {
    const record = message.proposalId ? AI_CHAT_STATE.proposals[message.proposalId] : null;
    const text = record ? aiChatProposalHistoryLine(record) : message.role === 'user' || message.chatReply ? message.text : '';
    if (text) entries.push({ role: message.role, text: text.slice(0, AI_AGENT_HISTORY_CHARS) });
  });
  if (entries.length && entries[entries.length - 1].role === 'user') entries.pop();
  return entries.slice(-AI_AGENT_HISTORY_MESSAGES);
}

function aiChatNewConversation(): void {
  toggleAiChatPanel(true);
  AI_CHAT_STATE.conversationStart = AI_CHAT_STATE.messages.length;
  aiChatAddMessage('assistant', 'New conversation. The assistant no longer remembers the messages above.');
}

const AI_ASSISTANT_INTENT = 'assistant';
const AI_ROUTABLE_INTENTS = ['create-variable', 'clone-variable', 'map-io', 'create-flow', 'create-structure'];

function aiChatSend(): void {
  toggleAiChatPanel(true);
  const input = document.getElementById('ai-chat-input') as HTMLInputElement | HTMLTextAreaElement | null;
  const intentInput = document.getElementById('ai-chat-intent') as HTMLInputElement | HTMLSelectElement | null;
  const message = aiChatText(input && input.value, '');
  if (!message) return;
  const intent = aiChatText(intentInput && intentInput.value, AI_ASSISTANT_INTENT);
  aiChatAddMessage('user', message);
  if (input) input.value = '';
  if (intent === AI_ASSISTANT_INTENT) aiChatRoute(message);
  else aiChatRunIntent(message, intent);
}

/**
 * Assistant mode: the host runs a tool-use loop with the AI. Each tool runs here, reads only what it names,
 * and asks for permission before any project data is returned. Without a live AI, keyword routing is used.
 */
function aiChatRoute(message: string): void {
  const host = aiAgentHost();
  if (host && AI_PERMISSION_STATE.liveAi !== false) {
    const sessionId = 'agt-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
    const history = aiChatConversationHistory();
    const status = aiChatAddMessage('assistant', 'Assistant is working (only your message' + (history.length ? ' and the recent chat are' : ' is') + ' sent until you allow more)...');
    AI_AGENT_SESSIONS[sessionId] = { message, statusMessageId: status.id, startedAt: Date.now() };
    host({ type: 'AI_AGENT_START', payload: { sessionId, message, history } });
    return;
  }
  aiChatRouteLocally(message, null, '');
}

const AI_AGENT_SESSIONS: Record<string, { message: string; statusMessageId: string; timer?: number; startedAt: number }> = {};

function aiAgentTotalSeconds(session: { startedAt: number }): string {
  return Math.floor((Date.now() - session.startedAt) / 1000) + 's';
}

function aiAgentStopTimer(session: { timer?: number }): void {
  if (session.timer !== undefined) {
    window.clearInterval(session.timer);
    session.timer = undefined;
  }
}

/** Shows how long the host has been waiting for the model, so a slow answer is not mistaken for a hang. */
function aiAgentStartTimer(session: { statusMessageId: string; timer?: number }, baseText: string): void {
  aiAgentStopTimer(session);
  const startedAt = Date.now();
  const tick = function() {
    const status = aiChatFindMessage(session.statusMessageId);
    if (!status) return;
    status.text = baseText + ' (' + Math.floor((Date.now() - startedAt) / 1000) + 's)';
    aiChatRender();
  };
  tick();
  session.timer = window.setInterval(tick, 1000);
}

function aiAgentHost(): ((message: unknown) => void) | null {
  const host = (window as Window & { chrome?: { webview?: { postMessage?: (message: unknown) => void } } }).chrome;
  return host && host.webview && typeof host.webview.postMessage === 'function' ? host.webview.postMessage.bind(host.webview) : null;
}

function receiveAiAgentEvent(event: { sessionId: string; kind: string; data?: { text?: string; callId?: string; name?: string; args?: Record<string, unknown> } | null }): void {
  const session = AI_AGENT_SESSIONS[event.sessionId];
  if (!session) return;
  const status = aiChatFindMessage(session.statusMessageId);
  const data = event.data || {};
  switch (event.kind) {
    case 'unavailable':
      aiAgentStopTimer(session);
      delete AI_AGENT_SESSIONS[event.sessionId];
      aiChatRouteLocally(session.message, status, 'AI is not configured.');
      return;
    case 'status':
      aiAgentStartTimer(session, data.text || 'Assistant is working...');
      return;
    case 'tool_call':
      aiAgentStopTimer(session);
      aiAgentRunTool(event.sessionId, String(data.callId || ''), String(data.name || ''), data.args || {}, status);
      return;
    case 'error':
      aiAgentStopTimer(session);
      delete AI_AGENT_SESSIONS[event.sessionId];
      if (status) { status.text = (data.text || 'Assistant failed.') + ' (total ' + aiAgentTotalSeconds(session) + ')'; status.error = true; aiChatRender(); }
      return;
    case 'end':
      aiAgentStopTimer(session);
      delete AI_AGENT_SESSIONS[event.sessionId];
      if (status) { status.text = 'Assistant finished (total ' + aiAgentTotalSeconds(session) + ').'; aiChatRender(); }
      return;
  }
}

function aiAgentSendResult(sessionId: string, callId: string, result: Record<string, unknown>): void {
  const host = aiAgentHost();
  if (host) host({ type: 'AI_AGENT_TOOL_RESULT', payload: { sessionId, callId, result } });
}

const AI_AGENT_READ_TOOLS: Record<string, { scope: string; label: string }> = {
  list_diagrams: { scope: 'diagram', label: 'list diagrams' },
  get_diagram: { scope: 'step', label: 'read a diagram' },
  list_variables: { scope: 'variable', label: 'read variables' },
  get_io_mapping: { scope: 'io', label: 'read the IO mapping' },
  list_device_types: { scope: 'structure', label: 'list device types' },
  list_units: { scope: 'unit', label: 'list units' }
};

function aiAgentRunTool(sessionId: string, callId: string, name: string, args: Record<string, unknown>, status: AiChatMessage | null): void {
  try {
    if (name === 'reply') {
      aiChatAddMessage('assistant', aiChatText(args.text, '(empty reply)'), { chatReply: true });
      aiAgentSendResult(sessionId, callId, { done: true });
      return;
    }
    if (name === 'submit_proposal') {
      aiAgentSendResult(sessionId, callId, aiAgentSubmitProposal(String(args.proposal_json || '')));
      return;
    }
    const tool = AI_AGENT_READ_TOOLS[name];
    if (!tool) {
      aiAgentSendResult(sessionId, callId, { error: 'Unknown tool: ' + name });
      return;
    }
    const data = aiAgentReadData(name, args);
    if (status) { status.text = 'Assistant wants to ' + tool.label + ' (waiting for you, ' + aiAgentTotalSeconds(AI_AGENT_SESSIONS[sessionId] || { startedAt: Date.now() }) + ' so far).'; aiChatRender(); }
    if (!aiPermissionNeeded() || !aiPermissionMissingScopes([tool.scope]).length) {
      aiAgentSendResult(sessionId, callId, { data });
      return;
    }
    aiPermissionAsk('Assistant wants to ' + tool.label, data, [tool.scope], [tool.scope],
      function() { aiAgentSendResult(sessionId, callId, { data }); },
      function() { aiAgentSendResult(sessionId, callId, { denied: true, message: 'The user did not allow sharing this data.' }); });
  } catch (error) {
    aiAgentSendResult(sessionId, callId, { error: error instanceof Error ? error.message : String(error) });
  }
}

/** Sanitized, read-only view of the project for one tool; never returns raw project objects. */
function aiAgentReadData(name: string, args: Record<string, unknown>): unknown {
  const sanitizer = GrafcetStudioAISanitizer.api;
  const read = function(raw: unknown, scope: GrafcetStudioAISanitizer.AiContextScope, maxItems: number) {
    return sanitizer.sanitizeAiContext(raw, { scopes: [scope], maxItems });
  };
  switch (name) {
    case 'list_diagrams': return read(project, 'diagram', 500).diagrams || [];
    case 'list_variables': return read(project, 'variable', 1000).variables || [];
    case 'get_io_mapping': return read(project, 'io', 2000).ioMapping || { physicalIOs: [], entries: [] };
    case 'list_device_types': return read(project, 'structure', 500).existingStructures || [];
    case 'list_units': return read(project, 'unit', 500).units || [];
    case 'get_diagram': {
      const diagramId = aiChatText(args.diagramId, '');
      const meta = (project.diagrams || []).find(function(d) { return d.id === diagramId; });
      if (!meta) return { error: 'No diagram with id ' + diagramId + '. Call list_diagrams first.' };
      if (activeDiagramId === diagramId && typeof flushState === 'function') flushState();
      const stored = typeof loadDiagramData === 'function' ? loadDiagramData(diagramId) : null;
      const content = read(stored || {}, 'step', 2000);
      return {
        diagram: sanitizer.sanitizeDiagram(meta),
        steps: content.steps || [],
        transitions: content.transitions || [],
        connections: content.connections || [],
        structuralFindings: aiFlowReviewRun(diagramId).findings,
        conventions: 'Empty transition condition is valid (true, or wait for the previous step to complete). The last step implicitly loops back to the initial step. An empty structuralFindings list means the app found no structural problem.'
      };
    }
  }
  return null;
}

/** Every label an action or condition may legitimately reference in this diagram. */
function aiFlowReviewKnownVariables(diagramState: { vars?: Array<{ label?: string }> } | null): string[] {
  const labels: string[] = [];
  const add = function(label: unknown) { const text = aiChatText(label, ''); if (text) labels.push(text); };
  const buckets = project.variables || { imported: [], user: [] };
  ([] as Array<{ label?: string }>).concat(buckets.imported || [], buckets.user || [], (project.excelVars || []) as Array<{ label?: string }>)
    .forEach(function(v) { add(v && v.label); });
  Object.keys(project.unitConfig || {}).forEach(function(key) { const cfg = (project.unitConfig as Record<string, { label?: string }>)[key]; add((cfg && cfg.label) || key); });
  ((diagramState && diagramState.vars) || []).forEach(function(v) { add(v && v.label); });
  return labels;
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

/** Review button: structural findings immediately (offline), then a deeper AI review when a key is configured. */
function aiChatReviewActiveFlow(): void {
  toggleAiChatPanel(true);
  if (!activeDiagramId || isVirtualTab(activeDiagramId)) {
    aiChatAddMessage('assistant', 'Open a Grafcet diagram first, then press Review flow.', { error: true });
    return;
  }
  const review = aiFlowReviewRun(activeDiagramId);
  aiChatAddMessage('user', 'Review flow "' + review.name + '"');
  aiChatAddMessage('assistant', 'Structural check of "' + review.name + '":\n' + GrafcetStudioFlowReview.formatFindings(review.findings), { error: review.findings.some(function(f) { return f.severity === 'error'; }) });
  if (aiAgentHost() && AI_PERMISSION_STATE.liveAi !== false) {
    aiChatRoute('Review flow Grafcet "' + review.name + '" (diagramId: ' + activeDiagramId + '). Gọi get_diagram rồi trả lời bằng reply.\n' +
      'QUY ƯỚC (không được nêu các mục này như lỗi):\n' +
      '- Điều kiện transition rỗng là hợp lệ: nghĩa là true hoặc chờ step trước hoàn thành.\n' +
      '- Step cuối ngầm quay về step đầu.\n' +
      'YÊU CẦU: chỉ báo vấn đề thật sự, mỗi ý nêu step và tên action. Gồm (a) các mục trong structuralFindings nếu có; (b) action không có `complete` sensor và không có TimeMs mà transition kế tiếp rỗng. ' +
      'Chỉ dùng tên có trong dữ liệu; điều gì không thấy trong dữ liệu thì không khẳng định. Nếu không có vấn đề, trả lời đúng một câu: "Không thấy vấn đề." Không đề xuất thay đổi.');
  }
}

/** Runs the same parser, validator and dry-run as any proposal; errors go back to the AI so it can fix them. */
function aiAgentSubmitProposal(proposalJson: string): Record<string, unknown> {
  const bridge = aiChatBridge();
  if (!bridge) return { accepted: false, errors: ['AI bridge is not available.'] };
  const parsed = bridge.mockService.receiveHostResponse(proposalJson);
  if (!parsed.ok || !('proposal' in parsed) || !parsed.proposal) return { accepted: false, errors: parsed.errors || ['Proposal JSON is invalid.'] };
  const normalized = bridge.proposalParser.normalizeAiProposal(aiChatClone(parsed.proposal));
  const preview = aiChatValidatePreview(normalized);
  if (!preview.ok) return { accepted: false, errors: preview.errors };
  aiChatAddProposal(normalized, proposalJson);
  return { accepted: true, done: true, warnings: preview.warnings };
}

function aiChatRouteLocally(message: string, statusMessage: AiChatMessage | null, note: string): void {
  const bridge = aiChatBridge();
  const detected = bridge ? bridge.contextBuilder.detectIntent(message) : null;
  if (!detected) {
    aiChatShowRouteResult(statusMessage, message, null, (note ? note + ' ' : '') + 'Could not tell which action you want. Rephrase, or pick an action from the list.');
    return;
  }
  aiChatShowRouteResult(statusMessage, message, detected, (note ? note + ' ' : '') + 'Matched by keywords.');
  aiChatRunIntent(message, detected);
}

function aiChatShowRouteResult(statusMessage: AiChatMessage | null, message: string, intent: string | null, text: string): void {
  const body = intent ? 'Assistant chose ' + intent + '. ' + text : text;
  if (statusMessage) {
    statusMessage.text = body;
    statusMessage.routedText = message;
    statusMessage.routedIntent = intent || '';
    aiChatRender();
  } else {
    aiChatAddMessage('assistant', body, { routedText: message, routedIntent: intent || '' });
  }
}

/** Re-run the original request with an intent the user picked instead of the assistant's choice. */
function aiChatReroute(messageId: string, intent: string): void {
  const message = aiChatFindMessage(messageId);
  if (!message || !message.routedText || AI_ROUTABLE_INTENTS.indexOf(intent) < 0) return;
  message.routedIntent = intent;
  message.text = 'Switched to ' + intent + '.';
  aiChatRender();
  aiChatRunIntent(message.routedText, intent);
}

function aiChatRenderRouteActions(message: AiChatMessage): string {
  const others = AI_ROUTABLE_INTENTS.filter(function(intent) { return intent !== message.routedIntent; });
  return '<div class="ai-proposal-actions"><span class="ai-route-label">' + (message.routedIntent ? 'Use instead:' : 'Run as:') + '</span>' +
    others.map(function(intent) {
      return '<button class="btn" onclick="aiChatReroute(\'' + aiChatEscape(message.id) + '\', \'' + intent + '\')">' + aiChatEscape(intent) + '</button>';
    }).join('') + '</div>';
}

function aiChatRunIntent(message: string, intent: string): void {
  const bridge = aiChatBridge();
  if (!bridge) {
    aiChatAddMessage('assistant', 'AI bridge is not available.', { error: true });
    return;
  }
  const requestResult = aiChatBuildRequest(message, intent);
  if (!requestResult.ok || !requestResult.request) {
    aiChatAddMessage('assistant', requestResult.errors.join('; '), { error: true });
    return;
  }
  const scopes = (requestResult.appliedScopes || []).slice();
  const missing = aiPermissionMissingScopes(scopes);
  if (aiPermissionNeeded() && missing.length) {
    const request = requestResult.request;
    aiPermissionAsk('Send project data to AI?', request.context, scopes, missing,
      function() { aiChatDispatch(request, intent, message); },
      function() { /* nothing sent */ });
    return;
  }
  aiChatDispatch(requestResult.request, intent, message);
}

function aiChatDispatch(request: GrafcetStudioAIContracts.AiRequest, intent: string, message: string): void {
  const bridge = aiChatBridge();
  if (!bridge) return;
  aiChatResetPendingStream();
  AI_CHAT_STATE.pendingRequestId = request.id;
  const chromeHost = (window as Window & { chrome?: { webview?: { postMessage?: (message: unknown) => void } } }).chrome;
  if (chromeHost && chromeHost.webview && typeof chromeHost.webview.postMessage === 'function') {
    chromeHost.webview.postMessage({ type: 'AI_REQUEST', payload: Object.assign({}, request, { prompt: message, mockFixture: intent, stream: true }) });
  } else {
    const result = bridge.mockService.generateMockResponse(request);
    if (result.ok && result.proposal) aiChatAddProposal(result.proposal, result.rawText);
    else aiChatAddMessage('assistant', (result.errors || ['Mock AI response failed.']).join('; '), { error: true });
  }
}

function aiPermissionCurrentProjectId(): string {
  return project && typeof project.id === 'string' ? project.id : '';
}

/** Data leaves the machine only through the desktop host with a Gemini key; unknown counts as live. */
function aiPermissionNeeded(): boolean {
  const host = (window as Window & { chrome?: { webview?: unknown } }).chrome;
  return !!(host && host.webview) && AI_PERMISSION_STATE.liveAi !== false;
}

function aiPermissionMissingScopes(scopes: string[]): string[] {
  const projectScopes = AI_PERMISSION_STATE.projectId === aiPermissionCurrentProjectId() ? AI_PERMISSION_STATE.projectScopes : [];
  return scopes.filter(function(scope) {
    return AI_PERMISSION_STATE.sessionScopes.indexOf(scope) < 0 && projectScopes.indexOf(scope) < 0;
  });
}

function aiPermissionAsk(title: string, preview: unknown, scopes: string[], missing: string[], onAllow: () => void, onDeny: () => void): void {
  const id = 'ai-perm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  AI_PERMISSION_STATE.requests[id] = { id, title, preview, scopes, missing, status: 'pending', onAllow, onDeny };
  aiChatAddMessage('assistant', 'Permission required.', { permissionId: id });
}

function aiPermissionRenderCard(item: AiPermissionRequest): string {
  const json = JSON.stringify(item.preview, null, 2);
  const size = json.length >= 1024 ? (json.length / 1024).toFixed(1) + ' KB' : json.length + ' chars';
  const scopeList = item.scopes.map(function(scope) {
    const label = AI_SCOPE_LABELS[scope] || scope;
    return '<li>' + aiChatEscape(label) + (item.missing.indexOf(scope) >= 0 ? '' : ' <span class="ai-perm-granted">(already allowed)</span>') + '</li>';
  }).join('');
  const pending = item.status === 'pending';
  const disabled = pending ? '' : ' disabled';
  const canProject = !!aiPermissionCurrentProjectId();
  const statusText: Record<string, string> = {
    once: 'Allowed once. Sent to AI.',
    session: 'Allowed for this session. Sent to AI.',
    project: 'Allowed for this project. Sent to AI.',
    deny: 'Denied. Nothing was sent.'
  };
  return '<div class="ai-proposal-head"><span class="ai-proposal-title">' + aiChatEscape(item.title) + '</span></div>' +
    '<div class="ai-proposal-summary">This request will send the following to Gemini (' + aiChatEscape(size) + '):</div>' +
    '<ul class="ai-message-list">' + scopeList + '</ul>' +
    '<details class="ai-perm-details"><summary>View data</summary><pre class="ai-preview-json">' + aiChatEscape(json) + '</pre></details>' +
    (pending
      ? '<div class="ai-proposal-actions">' +
          '<button class="btn a" onclick="aiPermissionDecide(\'' + item.id + '\', \'once\')"' + disabled + '>Allow once</button>' +
          '<button class="btn" onclick="aiPermissionDecide(\'' + item.id + '\', \'session\')"' + disabled + '>Allow this session</button>' +
          (canProject ? '<button class="btn" onclick="aiPermissionDecide(\'' + item.id + '\', \'project\')"' + disabled + '>Allow for this project</button>' : '') +
          '<button class="btn r" onclick="aiPermissionDecide(\'' + item.id + '\', \'deny\')"' + disabled + '>Deny</button>' +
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
    aiSettingsPost('grant', { projectId, scopes: item.missing.join(',') });
  }
  aiChatRender();
  item.onAllow();
}

let aiPermissionRobotPending: { send: () => void; containerId: string; json: string } | null = null;

/**
 * Gate for ABB robot code generation: the host builds the prompt from the codegen payload and sends it to the AI,
 * so the same permission rules apply. Calls send() immediately when allowed, otherwise renders a card in containerId.
 */
function aiPermissionRequestRobotCodegen(payload: unknown, send: () => void, containerId: string): void {
  if (!aiPermissionNeeded() || !aiPermissionMissingScopes(['robot']).length) {
    send();
    return;
  }
  const json = JSON.stringify(payload, null, 2);
  aiPermissionRobotPending = { send, containerId, json };
  const container = document.getElementById(containerId);
  if (!container) return;
  const size = json.length >= 1024 ? (json.length / 1024).toFixed(1) + ' KB' : json.length + ' chars';
  const canProject = !!aiPermissionCurrentProjectId();
  container.innerHTML = '<div class="ai-bubble ai-bubble-assistant">' +
    '<div class="ai-proposal-head"><span class="ai-proposal-title">Send robot flows to AI?</span></div>' +
    '<div class="ai-proposal-summary">ABB code is written by Gemini. The prompt is built from this data (' + aiChatEscape(size) + '): flows, steps, transitions and the variables they use.</div>' +
    '<details class="ai-perm-details"><summary>View data</summary><pre class="ai-preview-json">' + aiChatEscape(json) + '</pre></details>' +
    '<div class="ai-proposal-actions">' +
      '<button class="btn a" onclick="aiPermissionDecideRobot(\'once\')">Allow once</button>' +
      '<button class="btn" onclick="aiPermissionDecideRobot(\'session\')">Allow this session</button>' +
      (canProject ? '<button class="btn" onclick="aiPermissionDecideRobot(\'project\')">Allow for this project</button>' : '') +
      '<button class="btn r" onclick="aiPermissionDecideRobot(\'deny\')">Deny</button>' +
    '</div></div>';
}

function aiPermissionDecideRobot(choice: AiPermissionChoice): void {
  const pending = aiPermissionRobotPending;
  if (!pending) return;
  aiPermissionRobotPending = null;
  const container = document.getElementById(pending.containerId);
  if (choice === 'deny') {
    if (container) container.textContent = 'Robot code generation cancelled. Nothing was sent to the AI.';
    return;
  }
  if (choice === 'session' && AI_PERMISSION_STATE.sessionScopes.indexOf('robot') < 0) AI_PERMISSION_STATE.sessionScopes.push('robot');
  if (choice === 'project') {
    const projectId = aiPermissionCurrentProjectId();
    if (AI_PERMISSION_STATE.projectId !== projectId) {
      AI_PERMISSION_STATE.projectId = projectId;
      AI_PERMISSION_STATE.projectScopes = [];
    }
    if (AI_PERMISSION_STATE.projectScopes.indexOf('robot') < 0) AI_PERMISSION_STATE.projectScopes.push('robot');
    aiSettingsPost('grant', { projectId, scopes: 'robot' });
  }
  if (container) container.textContent = 'Generating ABB RAPID with AI...';
  pending.send();
}

function aiPermissionRefreshGrants(): void {
  const projectId = aiPermissionCurrentProjectId();
  if (projectId) aiSettingsPost('grants-get', { projectId });
  else aiPermissionRenderGrants();
}

function aiPermissionRevoke(): void {
  AI_PERMISSION_STATE.sessionScopes = [];
  const projectId = aiPermissionCurrentProjectId();
  if (projectId) aiSettingsPost('revoke', { projectId });
  AI_PERMISSION_STATE.projectScopes = [];
  aiPermissionRenderGrants();
}

function receiveAiGrants(payload: { projectId: string; scopes: string[]; error?: string }): void {
  if (payload.projectId !== aiPermissionCurrentProjectId()) return;
  AI_PERMISSION_STATE.projectId = payload.projectId;
  AI_PERMISSION_STATE.projectScopes = Array.isArray(payload.scopes) ? payload.scopes.slice() : [];
  aiPermissionRenderGrants(payload.error);
}

function aiPermissionRenderGrants(error?: string): void {
  const line = document.getElementById('ai-settings-grants');
  if (!line) return;
  const all = AI_PERMISSION_STATE.projectScopes.concat(AI_PERMISSION_STATE.sessionScopes.filter(function(s) { return AI_PERMISSION_STATE.projectScopes.indexOf(s) < 0; }));
  const labels = all.map(function(scope) { return AI_SCOPE_LABELS[scope] || scope; });
  line.textContent = (error ? error + ' | ' : '') + (labels.length ? 'Shared with AI: ' + labels.join(', ') : 'No data shared with AI yet. You will be asked first.');
}

function aiChatInsertMockProposal(): void {
  toggleAiChatPanel(true);
  const bridge = aiChatBridge();
  const intentInput = document.getElementById('ai-chat-intent') as HTMLInputElement | HTMLSelectElement | null;
  const selected = aiChatText(intentInput && intentInput.value, 'create-variable');
  const intent = (selected === AI_ASSISTANT_INTENT ? 'create-variable' : selected) as GrafcetStudioAIContracts.AiIntent;
  if (!bridge) {
    aiChatAddMessage('assistant', 'AI bridge is not available.', { error: true });
    return;
  }
  const proposal = bridge.mockService.getFixtureProposal(intent, 'ai-req-ui-preview');
  aiChatAddProposal(proposal, JSON.stringify(proposal));
}

function receiveAiChunk(chunk: string): void {
  toggleAiChatPanel(true);
  if (chunk === '__STREAM_END__') {
    aiChatFinalizeStream(AI_CHAT_STATE.pendingRawText);
    return;
  }
  aiChatAppendStreamDelta(chunk);
}

function receiveAiStreamEvent(event: { kind?: string; text?: unknown } | null): void {
  toggleAiChatPanel(true);
  const payload = event || {};
  const kind = String(payload.kind || 'delta');
  const text = String(payload.text == null ? '' : payload.text);
  if (kind === 'start') {
    aiChatResetPendingStream();
    aiChatAppendStreamStatus(text || 'AI streaming started.');
    return;
  }
  if (kind === 'status') {
    aiChatAppendStreamStatus(text);
    return;
  }
  if (kind === 'delta') {
    aiChatAppendStreamDelta(text);
    return;
  }
  if (kind === 'final') {
    AI_CHAT_STATE.pendingStreamFinalText = text;
    aiChatFinalizeStream(text);
    return;
  }
  if (kind === 'error') {
    aiChatFailStream(text);
    return;
  }
  if (kind === 'end') {
    if (AI_CHAT_STATE.pendingStreamMessageId && AI_CHAT_STATE.pendingRawText) aiChatFinalizeStream(AI_CHAT_STATE.pendingStreamFinalText || AI_CHAT_STATE.pendingRawText);
    return;
  }
  aiChatAppendStreamDelta(text);
}
interface AiSettingsState { configured: boolean; source: string; model: string; error?: string; }

function aiSettingsPost(action: string, extra?: Record<string, string>): boolean {
  const host = (window as Window & { chrome?: { webview?: { postMessage?: (message: unknown) => void } } }).chrome;
  if (!host || !host.webview || typeof host.webview.postMessage !== 'function') return false;
  host.webview.postMessage({ type: 'AI_SETTINGS', payload: Object.assign({ action }, extra || {}) });
  return true;
}

function aiSettingsToggle(): void {
  const form = document.getElementById('ai-settings-form');
  if (!form) return;
  form.hidden = !form.hidden;
  if (!form.hidden) aiSettingsPost('get');
}

function aiSettingsSave(): void {
  const key = document.getElementById('ai-settings-key') as HTMLInputElement | null;
  const model = document.getElementById('ai-settings-model') as HTMLSelectElement | null;
  const posted = aiSettingsPost('save', { apiKey: key ? key.value.trim() : '', model: model ? model.value.trim() : '' });
  if (!posted) receiveAiSettings({ configured: false, source: 'none', model: '', error: 'API key can only be saved inside the desktop app.' });
  if (key) key.value = '';
}

function aiSettingsLoadModels(): void {
  const key = document.getElementById('ai-settings-key') as HTMLInputElement | null;
  const status = document.getElementById('ai-settings-status');
  if (status) status.textContent = 'Loading models from Gemini...';
  if (!aiSettingsPost('list', { apiKey: key ? key.value.trim() : '' })) receiveAiModels({ ok: false, models: [], suggested: '', error: 'Model list is only available inside the desktop app.' });
}

function aiSettingsFillModels(models: string[], selected: string): void {
  const select = document.getElementById('ai-settings-model') as HTMLSelectElement | null;
  if (!select) return;
  const names = models.slice();
  if (selected && names.indexOf(selected) < 0) names.unshift(selected);
  select.innerHTML = names.map(function(name) {
    return '<option value="' + aiChatEscape(name) + '">' + aiChatEscape(name) + '</option>';
  }).join('');
  if (selected) select.value = selected;
}

function receiveAiModels(result: { ok: boolean; models: string[]; suggested: string; error?: string }): void {
  const status = document.getElementById('ai-settings-status');
  const select = document.getElementById('ai-settings-model') as HTMLSelectElement | null;
  if (!result.ok) {
    if (status) {
      status.textContent = result.error || 'Could not load models.';
      status.classList.add('warn');
    }
    return;
  }
  const current = select ? select.value : '';
  const keep = current && result.models.indexOf(current) >= 0 ? current : result.suggested;
  aiSettingsFillModels(result.models, keep);
  if (status) {
    status.textContent = result.models.length + ' models available. Pick one and Save.';
    status.classList.remove('warn');
  }
}

function aiSettingsClear(): void {
  aiSettingsPost('clear');
}

function receiveAiSettings(settings: AiSettingsState): void {
  const status = document.getElementById('ai-settings-status');
  const model = document.getElementById('ai-settings-model') as HTMLSelectElement | null;
  if (model && settings.model && document.activeElement !== model) aiSettingsFillModels(Array.from(model.options).map(function(o) { return o.value; }), settings.model);
  AI_PERMISSION_STATE.liveAi = !!settings.configured;
  if (!status) return;
  let text: string;
  if (settings.configured) text = 'Gemini connected (' + (settings.source === 'env' ? 'environment key' : 'saved key') + ') - ' + settings.model;
  else text = 'No API key - using offline mock responses. Click the gear to add a key.';
  if (settings.error) text = settings.error + ' | ' + text;
  status.textContent = text;
  status.classList.toggle('warn', !settings.configured || !!settings.error);
  if (settings.configured && model && model.options.length <= 1 && !settings.error) aiSettingsLoadModels();
}
function runAiChatUiValidation(): { ok: boolean; errors: string[] } {
  const bridge = aiChatBridge();
  if (!bridge) return { ok: false, errors: ['AI bridge is not available.'] };
  const errors: string[] = [];
  const originalProject = project;
  const originalMessages = AI_CHAT_STATE.messages;
  const originalProposals = AI_CHAT_STATE.proposals;
  project = { id: 'proj-ai-ui-test', name: 'AI UI Test', machineName: 'Machine', diagrams: [], units: [], devices: [], variables: { imported: [], user: [] }, excelVars: [], unitConfig: {}, ioMapping: { physicalIOs: [], entries: [] } };
  AI_CHAT_STATE.messages = [];
  AI_CHAT_STATE.proposals = {};
  try {
    const proposal = bridge.mockService.getFixtureProposal('create-variable', 'ai-req-ui-test', 'ai-prop-ui-test');
    const record = aiChatAddProposal(proposal, JSON.stringify(proposal));
    if (!record.preview.ok) errors.push('render proposal preview should dry-run successfully.');
    aiChatApplyProposal(proposal.id);
    const userVars = (project.variables.user as unknown[]);
    if (record.proposal.status !== 'applied' || userVars.length !== 1) errors.push('apply should mark proposal applied and add one user variable.');
    aiChatApplyProposal(proposal.id);
    if (userVars.length !== 1) errors.push('double apply guard should prevent another variable.');
    const discardProposal = bridge.mockService.getFixtureProposal('create-variable', 'ai-req-ui-test', 'ai-prop-ui-discard');
    const discardData = discardProposal.data as unknown as GrafcetStudioAIContracts.CreateVariableProposalData;
    discardData.variable.label = 'AiUiDiscard';
    discardData.variable.address = 'MR901';
    const discardRecord = aiChatAddProposal(discardProposal, JSON.stringify(discardProposal));
    aiChatDiscardProposal(discardProposal.id);
    if (discardRecord.proposal.status !== 'discarded' || userVars.length !== 1) errors.push('discard should update status without mutation.');
    const editProposal = bridge.mockService.getFixtureProposal('create-variable', 'ai-req-ui-test', 'ai-prop-ui-edit');
    const editData = editProposal.data as unknown as GrafcetStudioAIContracts.CreateVariableProposalData;
    editData.variable.label = 'AiUiEdit';
    editData.variable.address = 'MR902';
    const editRecord = aiChatAddProposal(editProposal, JSON.stringify(editProposal));
    (editRecord.proposal.data as unknown as GrafcetStudioAIContracts.CreateVariableProposalData).variable.label = 'AiUiEdited';
    editRecord.preview = aiChatValidatePreview(editRecord.proposal);
    if (!editRecord.preview.ok || (editRecord.proposal.data as unknown as GrafcetStudioAIContracts.CreateVariableProposalData).variable.label !== 'AiUiEdited') errors.push('edit path should revalidate edited proposal data.');
    const errorProposal = bridge.mockService.getFixtureProposal('create-variable', 'ai-req-ui-test', 'ai-prop-ui-error');
    (errorProposal.data as unknown as GrafcetStudioAIContracts.CreateVariableProposalData).variable.label = 'AiUiEdited';
    const errorRecord = aiChatAddProposal(errorProposal, JSON.stringify(errorProposal));
    if (errorRecord.preview.ok) errors.push('error state should be captured for duplicate variable preview.');
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  } finally {
    project = originalProject;
    AI_CHAT_STATE.messages = originalMessages;
    AI_CHAT_STATE.proposals = originalProposals;
    aiChatRender();
  }
  return { ok: errors.length === 0, errors };
}

function runAiChatStreamingValidation(): { ok: boolean; errors: string[] } {
  const bridge = aiChatBridge();
  if (!bridge) return { ok: false, errors: ['AI bridge is not available.'] };
  const errors: string[] = [];
  const originalProject = project;
  const originalMessages = AI_CHAT_STATE.messages;
  const originalProposals = AI_CHAT_STATE.proposals;
  const originalRawText = AI_CHAT_STATE.pendingRawText;
  const originalRequestId = AI_CHAT_STATE.pendingRequestId;
  const originalStreamMessageId = AI_CHAT_STATE.pendingStreamMessageId;
  const originalFinalText = AI_CHAT_STATE.pendingStreamFinalText;
  project = { id: 'proj-ai-stream-test', name: 'AI Stream Test', machineName: 'Machine', diagrams: [], units: [], devices: [], variables: { imported: [], user: [] }, excelVars: [], unitConfig: {}, ioMapping: { physicalIOs: [], entries: [] } };
  AI_CHAT_STATE.messages = [];
  AI_CHAT_STATE.proposals = {};
  aiChatResetPendingStream();
  try {
    const raw = bridge.mockService.getFixtureRawText('create-variable');
    receiveAiStreamEvent({ kind: 'start', text: 'test start' });
    receiveAiStreamEvent({ kind: 'status', text: 'status update' });
    receiveAiStreamEvent({ kind: 'delta', text: raw.slice(0, 13) });
    if (Object.keys(AI_CHAT_STATE.proposals).length !== 0) errors.push('partial streaming JSON must not create a proposal before final.');
    receiveAiStreamEvent({ kind: 'delta', text: raw.slice(13) });
    receiveAiStreamEvent({ kind: 'final', text: raw });
    if (Object.keys(AI_CHAT_STATE.proposals).length !== 1) errors.push('final streaming JSON should create exactly one validated preview proposal.');

    receiveAiStreamEvent({ kind: 'start', text: 'malformed start' });
    receiveAiStreamEvent({ kind: 'delta', text: bridge.mockService.getFixtureRawText('malformed-json') });
    const malformedResult = aiChatFinalizeStream('');
    if (malformedResult.ok) errors.push('malformed final JSON must fail parser validation.');

    receiveAiStreamEvent({ kind: 'start', text: 'error start' });
    receiveAiStreamEvent({ kind: 'error', text: 'mock error' });
    const lastMessage = AI_CHAT_STATE.messages[AI_CHAT_STATE.messages.length - 1];
    if (!lastMessage || !lastMessage.error) errors.push('streaming error should render an error message and no proposal.');
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  } finally {
    project = originalProject;
    AI_CHAT_STATE.messages = originalMessages;
    AI_CHAT_STATE.proposals = originalProposals;
    AI_CHAT_STATE.pendingRawText = originalRawText;
    AI_CHAT_STATE.pendingRequestId = originalRequestId;
    AI_CHAT_STATE.pendingStreamMessageId = originalStreamMessageId;
    AI_CHAT_STATE.pendingStreamFinalText = originalFinalText;
    aiChatRender();
  }
  return { ok: errors.length === 0, errors };
}
(window as unknown as { setRightPanelTab: typeof setRightPanelTab }).setRightPanelTab = setRightPanelTab;
(window as unknown as { toggleAiChatPanel: typeof toggleAiChatPanel }).toggleAiChatPanel = toggleAiChatPanel;
(window as unknown as { aiChatSend: typeof aiChatSend }).aiChatSend = aiChatSend;
(window as unknown as { aiChatReroute: typeof aiChatReroute }).aiChatReroute = aiChatReroute;
(window as unknown as { receiveAiAgentEvent: typeof receiveAiAgentEvent }).receiveAiAgentEvent = receiveAiAgentEvent;
(window as unknown as { aiChatReviewActiveFlow: typeof aiChatReviewActiveFlow }).aiChatReviewActiveFlow = aiChatReviewActiveFlow;
(window as unknown as { aiChatInsertMockProposal: typeof aiChatInsertMockProposal }).aiChatInsertMockProposal = aiChatInsertMockProposal;
(window as unknown as { aiChatApplyProposal: typeof aiChatApplyProposal }).aiChatApplyProposal = aiChatApplyProposal;
(window as unknown as { aiChatUndoProposal: typeof aiChatUndoProposal }).aiChatUndoProposal = aiChatUndoProposal;
(window as unknown as { aiChatDiscardProposal: typeof aiChatDiscardProposal }).aiChatDiscardProposal = aiChatDiscardProposal;
(window as unknown as { aiChatEditProposal: typeof aiChatEditProposal }).aiChatEditProposal = aiChatEditProposal;
(window as unknown as { aiChatCancelEdit: typeof aiChatCancelEdit }).aiChatCancelEdit = aiChatCancelEdit;
(window as unknown as { aiChatSaveEdit: typeof aiChatSaveEdit }).aiChatSaveEdit = aiChatSaveEdit;
(window as unknown as { aiChatEditJson: typeof aiChatEditJson }).aiChatEditJson = aiChatEditJson;
(window as unknown as { aiSettingsToggle: typeof aiSettingsToggle }).aiSettingsToggle = aiSettingsToggle;
(window as unknown as { aiSettingsSave: typeof aiSettingsSave }).aiSettingsSave = aiSettingsSave;
(window as unknown as { aiSettingsClear: typeof aiSettingsClear }).aiSettingsClear = aiSettingsClear;
(window as unknown as { aiSettingsLoadModels: typeof aiSettingsLoadModels }).aiSettingsLoadModels = aiSettingsLoadModels;
(window as unknown as { receiveAiModels: typeof receiveAiModels }).receiveAiModels = receiveAiModels;
(window as unknown as { aiPermissionDecide: typeof aiPermissionDecide }).aiPermissionDecide = aiPermissionDecide;
(window as unknown as { aiPermissionRevoke: typeof aiPermissionRevoke }).aiPermissionRevoke = aiPermissionRevoke;
(window as unknown as { aiPermissionRequestRobotCodegen: typeof aiPermissionRequestRobotCodegen }).aiPermissionRequestRobotCodegen = aiPermissionRequestRobotCodegen;
(window as unknown as { aiPermissionDecideRobot: typeof aiPermissionDecideRobot }).aiPermissionDecideRobot = aiPermissionDecideRobot;
(window as unknown as { aiPermissionRefreshGrants: typeof aiPermissionRefreshGrants }).aiPermissionRefreshGrants = aiPermissionRefreshGrants;
(window as unknown as { receiveAiGrants: typeof receiveAiGrants }).receiveAiGrants = receiveAiGrants;
(window as unknown as { receiveAiSettings: typeof receiveAiSettings }).receiveAiSettings = receiveAiSettings;
(window as unknown as { receiveAiChunk: typeof receiveAiChunk }).receiveAiChunk = receiveAiChunk;
(window as unknown as { runAiChatUiValidation: typeof runAiChatUiValidation }).runAiChatUiValidation = runAiChatUiValidation;
(window as unknown as { runAiChatStreamingValidation: typeof runAiChatStreamingValidation }).runAiChatStreamingValidation = runAiChatStreamingValidation;
