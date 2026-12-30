namespace GrafcetStudioAIApply {
  type AiProposal = GrafcetStudioAIContracts.AiProposal;
  type ApplyResult = GrafcetStudioAIContracts.ApplyResult;
  type Project = GrafcetStudioProject.Project;
  type ProjectVariable = GrafcetStudioProject.ProjectVariable;
  type AiVariableProposal = GrafcetStudioAIContracts.AiVariableProposal;
  type CreateStructureProposalData = GrafcetStudioAIContracts.CreateStructureProposalData;
  type DiagramMeta = GrafcetStudioProject.DiagramMeta;
  type DiagramState = GrafcetStudioProject.DiagramState;
  type Step = GrafcetStudioProject.Step;
  type Transition = GrafcetStudioProject.Transition;
  type Connection = GrafcetStudioProject.Connection;

  export interface ApplyContext {
    getProject(): Project;
    saveProject?: () => void;
    renderTree?: () => void;
    renderGlobalVarTable?: () => void;
    refresh?: () => void;
    syncVariableSignalAddressesFromDeviceTypes?: () => boolean;
    /** Free step base address for a new diagram of this unit (the tree's own rule); 100 when absent. */
    findNextAvailableBaseMr?: (unitId: string | null, diagramId: string) => string | number;
  }

  export interface ApplyOptions { dryRun?: boolean; context?: ApplyContext; }
  export interface ApplyLayerApi {
    dryRunProposal(proposal: unknown, options?: ApplyOptions): ApplyResult;
    applyProposal(proposal: unknown, options?: ApplyOptions): ApplyResult;
    hasAppliedProposal(proposalId: string): boolean;
    resetAppliedProposalTracking(): void;
  }

  declare const project: Project | undefined;
  declare function saveProject(): void;
  declare function renderTree(): void;
  declare function renderGlobalVarTable(): void;
  declare function saveDiagramData(id: string, state?: DiagramState, nextId?: number, nextStepNum?: number, viewX?: number, viewY?: number, viewScale?: number): void;
  declare function loadDiagramData(id: string): { state?: DiagramState; nextId?: number; nextStepNum?: number; viewX?: number; viewY?: number; viewScale?: number } | null;
  declare function syncVariableSignalAddressesFromDeviceTypes(): boolean;

  const appliedProposalIds: Record<string, true> = Object.create(null);

  function fail(proposalId: string, dryRun: boolean, errors: string[], warnings?: string[], affectedIds?: string[]): ApplyResult {
    return { ok: false, proposalId, dryRun, affectedIds: affectedIds || [], warnings: warnings || [], errors, changed: false };
  }
  function success(proposalId: string, dryRun: boolean, affectedIds: string[], warnings?: string[], changed?: boolean): ApplyResult {
    return { ok: true, proposalId, dryRun, affectedIds, warnings: warnings || [], errors: [], changed: changed === undefined ? !dryRun : changed };
  }
  function getDefaultContext(): ApplyContext | null {
    if (typeof project === 'undefined' || !project) return null;
    return {
      getProject: function() { return project; },
      saveProject: typeof saveProject === 'function' ? saveProject : undefined,
      renderTree: typeof renderTree === 'function' ? renderTree : undefined,
      renderGlobalVarTable: typeof renderGlobalVarTable === 'function' ? renderGlobalVarTable : undefined,
      syncVariableSignalAddressesFromDeviceTypes: typeof syncVariableSignalAddressesFromDeviceTypes === 'function' ? syncVariableSignalAddressesFromDeviceTypes : undefined
    };
  }
  function resolveContext(options?: ApplyOptions): ApplyContext | null { return options && options.context ? options.context : getDefaultContext(); }
  function trimString(value: unknown): string { return String(value == null ? '' : value).trim(); }
  function normalizeBucket(bucket: unknown): 'user' | 'imported' { return trimString(bucket).toLowerCase() === 'imported' ? 'imported' : 'user'; }
  function sanitizeIdPart(value: string): string { return value.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'proposal'; }
  function makeVariableId(proposalId: string, label: string): string { return 'ai-var-' + sanitizeIdPart(proposalId) + '-' + sanitizeIdPart(label); }
  function cloneSignalAddresses(source: Record<string, string> | undefined): Record<string, string> | undefined {
    if (!source) return undefined;
    const out: Record<string, string> = {};
    Object.keys(source).sort().forEach(function(key) { out[key] = source[key]; });
    return out;
  }
  function unique(values: string[]): string[] {
    const seen: Record<string, true> = Object.create(null);
    const out: string[] = [];
    values.forEach(function(value) { if (!seen[value]) { seen[value] = true; out.push(value); } });
    return out;
  }
  function toProjectVariable(proposalId: string, variable: AiVariableProposal): ProjectVariable {
    const out: ProjectVariable = {
      id: makeVariableId(proposalId, variable.label),
      label: trimString(variable.label),
      format: trimString(variable.format),
      dataType: variable.dataType ? trimString(variable.dataType) : trimString(variable.format),
      kind: variable.kind || (variable.signalAddresses ? 'struct' : 'primitive'),
      source: variable.source || 'manual'
    };
    if (variable.address != null) out.address = trimString(variable.address);
    if (variable.comment != null) out.comment = String(variable.comment);
    const signalAddresses = cloneSignalAddresses(variable.signalAddresses);
    if (signalAddresses) out.signalAddresses = signalAddresses;
    return out;
  }
  function getVariableBuckets(project: Project): ProjectVariable[][] {
    const variables = project.variables || { imported: [], user: [] };
    return [variables.imported || [], variables.user || [], project.excelVars || []];
  }
  function forEachVariable(project: Project, cb: (variable: ProjectVariable) => void): void {
    getVariableBuckets(project).forEach(function(list) { (list || []).forEach(function(v) { if (v) cb(v); }); });
  }
  function flattenAddresses(variable: AiVariableProposal | ProjectVariable): string[] {
    const addresses: string[] = [];
    const primary = trimString(variable.address);
    if (primary) addresses.push(primary.toLowerCase());
    const signalAddresses = variable.signalAddresses || {};
    Object.keys(signalAddresses).forEach(function(key) { const address = trimString(signalAddresses[key]); if (address) addresses.push(address.toLowerCase()); });
    return addresses;
  }
  function validateCreateVariablePreconditions(proposal: AiProposal, context: ApplyContext): ApplyResult {
    const projectState = context.getProject();
    const data = proposal.data as GrafcetStudioAIContracts.CreateVariableProposalData;
    const variable = data.variable;
    const candidateLabel = trimString(variable.label).toLowerCase();
    const candidateId = makeVariableId(proposal.id, variable.label);
    const candidateAddresses = flattenAddresses(variable);
    const warnings: string[] = [];
    const errors: string[] = [];
    if (!projectState || typeof projectState !== 'object') errors.push('Project state is not available.');
    if (!candidateLabel) errors.push('Variable label is required.');
    else if (!isValidTagName(trimString(variable.label))) errors.push('Invalid variable label "' + trimString(variable.label) + '": use only ' + TAG_NAME_RULE + '.');
    const seenProposedAddresses: Record<string, true> = Object.create(null);
    candidateAddresses.forEach(function(address) {
      if (seenProposedAddresses[address]) errors.push('Proposed variable contains duplicate address "' + address + '".');
      seenProposedAddresses[address] = true;
    });
    if (projectState) {
      forEachVariable(projectState, function(existing) {
        if (existing.id && existing.id === candidateId) errors.push('Variable id already exists: ' + candidateId + '.');
        if (trimString(existing.label).toLowerCase() === candidateLabel) errors.push('Variable label already exists: ' + variable.label + '.');
        const existingAddresses = flattenAddresses(existing);
        candidateAddresses.forEach(function(address) { if (existingAddresses.indexOf(address) >= 0) errors.push('Variable address already exists: ' + address + '.'); });
      });
    }
    if (trimString(variable.source) && trimString(variable.source).toLowerCase() !== 'manual') warnings.push('create-variable source is preserved, but no source file import is performed.');
    return errors.length ? fail(proposal.id, true, unique(errors), warnings, [candidateId]) : success(proposal.id, true, [candidateId], warnings, false);
  }
  interface CloneCandidateAnalysis { affectedIds: string[]; warnings: string[]; acceptedVariables: AiVariableProposal[]; }

  function hasCloneSource(projectState: Project, data: GrafcetStudioAIContracts.CloneVariableProposalData): boolean {
    const sourceId = trimString(data.source && data.source.id);
    const sourceLabel = trimString(data.source && data.source.label).toLowerCase();
    let found = false;
    forEachVariable(projectState, function(existing) {
      if ((sourceId && existing.id === sourceId) || (sourceLabel && trimString(existing.label).toLowerCase() === sourceLabel)) found = true;
    });
    return found;
  }

  function collectExistingAddressMap(projectState: Project): Record<string, true> {
    const addresses: Record<string, true> = Object.create(null);
    forEachVariable(projectState, function(existing) { flattenAddresses(existing).forEach(function(address) { addresses[address] = true; }); });
    return addresses;
  }

  function collectExistingLabelMap(projectState: Project): Record<string, true> {
    const labels: Record<string, true> = Object.create(null);
    forEachVariable(projectState, function(existing) { const label = trimString(existing.label).toLowerCase(); if (label) labels[label] = true; });
    return labels;
  }

  function analyzeCloneVariables(proposal: AiProposal, projectState: Project): CloneCandidateAnalysis {
    const data = proposal.data as GrafcetStudioAIContracts.CloneVariableProposalData;
    const warnings: string[] = [];
    const affectedIds: string[] = [];
    const acceptedVariables: AiVariableProposal[] = [];
    const labels = collectExistingLabelMap(projectState);
    const addresses = collectExistingAddressMap(projectState);
    data.variables.forEach(function(variable, index) {
      const label = trimString(variable.label);
      const labelKey = label.toLowerCase();
      const displayName = label || 'variable #' + (index + 1);
      const candidateAddresses = flattenAddresses(variable);
      const localAddressSeen: Record<string, true> = Object.create(null);
      const conflicts: string[] = [];
      if (!labelKey) conflicts.push('empty label');
      else if (labels[labelKey]) conflicts.push('duplicate label');
      candidateAddresses.forEach(function(address) {
        if (localAddressSeen[address]) conflicts.push('duplicate address inside proposed variable: ' + address);
        if (addresses[address]) conflicts.push('duplicate address: ' + address);
        localAddressSeen[address] = true;
      });
      if (conflicts.length) {
        warnings.push('Skipped clone variable "' + displayName + '" because of ' + unique(conflicts).join(', ') + '.');
        return;
      }
      if (labelKey) labels[labelKey] = true;
      candidateAddresses.forEach(function(address) { addresses[address] = true; });
      acceptedVariables.push(variable);
      affectedIds.push(makeVariableId(proposal.id, variable.label));
    });
    return { affectedIds, warnings, acceptedVariables };
  }

  function validateCloneVariablePreconditions(proposal: AiProposal, context: ApplyContext): ApplyResult {
    const projectState = context.getProject();
    const data = proposal.data as GrafcetStudioAIContracts.CloneVariableProposalData;
    const errors: string[] = [];
    if (!projectState || typeof projectState !== 'object') errors.push('Project state is not available.');
    if (!Array.isArray(data.variables) || data.variables.length === 0) errors.push('Clone-variable proposal requires at least one variable.');
    if (!errors.length && !hasCloneSource(projectState, data)) errors.push('Source variable for clone-variable proposal was not found.');
    if (errors.length) return fail(proposal.id, true, unique(errors));
    const analysis = analyzeCloneVariables(proposal, projectState);
    return analysis.affectedIds.length
      ? success(proposal.id, true, analysis.affectedIds, analysis.warnings, false)
      : fail(proposal.id, true, ['No clone variables can be applied.'], analysis.warnings);
  }
  function validateMapIOPreconditions(proposal: AiProposal, context: ApplyContext): ApplyResult {
    const projectState = context.getProject();
    const data = proposal.data as GrafcetStudioAIContracts.MapIOProposalData;
    const physicalIds: Record<string, true> = Object.create(null);
    const variableLabels: Record<string, true> = Object.create(null);
    const errors: string[] = [];
    ((projectState.ioMapping && projectState.ioMapping.physicalIOs) || []).forEach(function(io) { if (io && io.id) physicalIds[io.id] = true; });
    forEachVariable(projectState, function(variable) { if (variable.label) variableLabels[trimString(variable.label).toLowerCase()] = true; });
    const warnings: string[] = [];
    const seenPhysical: Record<string, true> = Object.create(null);
    const existingByPhysical: Record<string, string> = Object.create(null);
    ((projectState.ioMapping && projectState.ioMapping.entries) || []).forEach(function(e) { if (e && e.physicalIOId && e.appVariable) existingByPhysical[e.physicalIOId] = e.appVariable; });
    if (!data.entries.length) errors.push('IO mapping proposal contains no entries.');
    data.entries.forEach(function(entry, index) {
      // appVariable is "Label" or "Label.Signal" (device signal); the variable must exist by its base label.
      const baseLabel = trimString(entry.appVariable).split('.')[0].toLowerCase();
      if (!physicalIds[entry.physicalIOId]) errors.push('IO mapping entry ' + index + ' references missing physicalIOId: ' + entry.physicalIOId + '.');
      if (!baseLabel || !variableLabels[baseLabel]) errors.push('IO mapping entry ' + index + ' references missing appVariable: ' + entry.appVariable + '.');
      if (seenPhysical[entry.physicalIOId]) errors.push('IO mapping proposal maps physicalIOId ' + entry.physicalIOId + ' more than once.');
      seenPhysical[entry.physicalIOId] = true;
      const previous = existingByPhysical[entry.physicalIOId];
      if (previous && previous !== trimString(entry.appVariable)) warnings.push(entry.physicalIOId + ' is currently mapped to ' + previous + ' and will be remapped to ' + entry.appVariable + '.');
    });
    return errors.length ? fail(proposal.id, true, unique(errors), warnings) : success(proposal.id, true, data.entries.map(function(e) { return e.physicalIOId; }), warnings, false);
  }
  function connectionEndpoint(connection: GrafcetStudioProject.Connection, key: 'from' | 'to'): string { return trimString(key === 'from' ? (connection.from || connection.fromId) : (connection.to || connection.toId)); }
  function ensureProjectDiagrams(projectState: Project): DiagramMeta[] {
    if (!Array.isArray(projectState.diagrams)) projectState.diagrams = [];
    return projectState.diagrams;
  }
  function syncDiagramStorage(diagramId: string, state: DiagramState): void {
    if (typeof saveDiagramData !== 'function') return;
    const existing = typeof loadDiagramData === 'function' ? loadDiagramData(diagramId) : null;
    saveDiagramData(
      diagramId,
      state,
      existing && typeof existing.nextId === 'number' ? existing.nextId : 1,
      Math.max(existing && typeof existing.nextStepNum === 'number' ? existing.nextStepNum : 1,
        (state.steps || []).reduce(function(max, step) { return Math.max(max, Number(step.number) || 0); }, 0) + 1),
      existing && typeof existing.viewX === 'number' ? existing.viewX : 60,
      existing && typeof existing.viewY === 'number' ? existing.viewY : 40,
      existing && typeof existing.viewScale === 'number' ? existing.viewScale : 1
    );
  }
  /** The diagram a proposal names: by id, else by a name no other diagram has. Never creates one. */
  function findDiagram(projectState: Project, id: unknown, name?: unknown): DiagramMeta | null {
    const diagrams = Array.isArray(projectState.diagrams) ? projectState.diagrams : [];
    const wantedId = trimString(id);
    if (wantedId) {
      const byId = diagrams.find(function(d) { return !!d && d.id === wantedId; });
      if (byId) return byId;
    }
    const wantedName = trimString(name) || wantedId;
    if (!wantedName) return null;
    const byName = diagrams.filter(function(d) { return !!d && trimString(d.name).toLowerCase() === wantedName.toLowerCase(); });
    return byName.length === 1 ? byName[0] : null;
  }
  /** A copy of the diagram as stored (the canvas writes there), with every list present. */
  function storedDiagramState(diagramId: string): DiagramState & { parallels: Array<{ id: string }>; vars: Array<{ label?: string }> } {
    const data = typeof loadDiagramData === 'function' ? loadDiagramData(diagramId) : null;
    const state = (data && data.state ? JSON.parse(JSON.stringify(data.state)) : {}) as DiagramState & { parallels?: Array<{ id: string }>; vars?: Array<{ label?: string }> };
    if (!Array.isArray(state.steps)) state.steps = [];
    if (!Array.isArray(state.transitions)) state.transitions = [];
    if (!Array.isArray(state.connections)) state.connections = [];
    if (!Array.isArray(state.parallels)) state.parallels = [];
    if (!Array.isArray(state.vars)) state.vars = [];
    return state as DiagramState & { parallels: Array<{ id: string }>; vars: Array<{ label?: string }> };
  }
  /** Every label an action or condition may reference in a diagram: project variables, constants, unit configs, the diagram's own vars. */
  export function knownVariableLabels(projectState: Project, diagramState: { vars?: Array<{ label?: string }> } | null): string[] {
    const labels: string[] = [];
    const add = function(label: unknown) { const text = trimString(label); if (text) labels.push(text); };
    forEachVariable(projectState, function(v) { add(v.label); });
    (projectState.constants || []).forEach(function(c) { add(c.name); });
    const unitConfig = (projectState.unitConfig || {}) as Record<string, { label?: string }>;
    Object.keys(unitConfig).forEach(function(key) { add((unitConfig[key] && unitConfig[key].label) || key); });
    ((diagramState && diagramState.vars) || []).forEach(function(v) { add(v && v.label); });
    return labels;
  }
  function cloneStep(step: Step): Step { return JSON.parse(JSON.stringify(step)) as Step; }
  function cloneTransition(transition: Transition): Transition { return JSON.parse(JSON.stringify(transition)) as Transition; }
  function cloneConnection(connection: Connection): Connection { return JSON.parse(JSON.stringify(connection)) as Connection; }

  const allowedStructureDataTypes: readonly string[] = ['Bool', 'Int', 'DInt', 'UInt', 'UDInt', 'Real', 'LReal', 'Word', 'DWord', 'Byte', 'String', 'Time'];
  const allowedStructureVarTypes: readonly string[] = ['Input', 'Output', 'Var'];
  function normalizeStructureName(name: unknown): string { return typeof name === 'string' ? name.trim() : ''; }
  function makeSignalIdFromName(name: string): string {
    if (typeof GrafcetStudioTree !== 'undefined' && GrafcetStudioTree.makeSignalIdFromName) return GrafcetStudioTree.makeSignalIdFromName(name);
    return name.trim().replace(/[^a-zA-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  }
  function ensureProjectDevices(projectState: Project): GrafcetStudioProject.DeviceType[] {
    if (!Array.isArray(projectState.devices)) projectState.devices = [];
    return projectState.devices;
  }
  function hasStructureWithName(projectState: Project, name: string): boolean {
    const normalized = name.trim().toLowerCase();
    return Array.isArray(projectState.devices) && projectState.devices.some(function(device) {
      return !!device && typeof device.name === 'string' && device.name.trim().toLowerCase() === normalized;
    });
  }
  function resolveStructureSignals(data: CreateStructureProposalData, warnings: string[], errors?: string[]): GrafcetStudioProject.DeviceSignal[] {
    const used: Record<string, true> = Object.create(null);
    const signals: GrafcetStudioProject.DeviceSignal[] = [];
    (Array.isArray(data.signals) ? data.signals : []).forEach(function(signal, index) {
      const name = normalizeStructureName(signal && signal.name);
      if (!name) { warnings.push('Signal ' + index + ' was skipped because name is empty.'); return; }
      if (allowedStructureDataTypes.indexOf(signal.dataType) < 0) { if (errors) errors.push('Signal ' + index + ' has invalid dataType: ' + signal.dataType + '.'); return; }
      if (allowedStructureVarTypes.indexOf(signal.varType) < 0) { if (errors) errors.push('Signal ' + index + ' has invalid varType: ' + signal.varType + '.'); return; }
      const id = makeSignalIdFromName(name);
      if (!id) { warnings.push('Signal "' + name + '" was skipped because it cannot create a valid id.'); return; }
      const key = id.toLowerCase();
      if (used[key]) { warnings.push('Signal "' + name + '" was skipped because id "' + id + '" is duplicated.'); return; }
      used[key] = true;
      const out: GrafcetStudioProject.DeviceSignal = { id, name, dataType: signal.dataType, varType: signal.varType, address: '' };
      const comment = normalizeStructureName(signal.comment);
      if (comment) out.comment = comment;
      else out.comment = '';
      signals.push(out);
    });
    return signals;
  }

  function getFlowNodeY(index: number): number { return 120 + (index * 140); }

  function normalizeFlowAction(action: unknown): GrafcetStudioProject.StepAction | null {
    const raw = (action || {}) as Record<string, unknown>;
    let variable = trimString(raw.variable);
    if (!variable && typeof raw.expression === 'string') variable = raw.expression.split('=')[0].trim();
    if (!variable) return null;
    const qualifier = trimString(raw.qualifier) as GrafcetStudioProject.ActionQualifier;
    const result: GrafcetStudioProject.StepAction = {
      qualifier: qualifier || 'N',
      variable,
      address: raw.address == null ? '' : trimString(raw.address),
      timeMs: Number(raw.timeMs || raw.time || 0)
    };
    if (raw.value != null && trimString(raw.value) !== '') result.value = trimString(raw.value);
    return result;
  }

  type FlowLayoutNode = { kind: "step" | "transition"; node: GrafcetStudioProject.Step | GrafcetStudioProject.Transition; id: string };

  function compareFlowLayoutNodes(a: FlowLayoutNode, b: FlowLayoutNode): number {
    if (a.kind !== b.kind) return a.kind === "step" ? -1 : 1;
    return a.id.localeCompare(b.id);
  }

  function orderFlowLayoutNodes(flow: GrafcetStudioAIContracts.AiFlowProposal): FlowLayoutNode[] {
    const fallbackNodes: FlowLayoutNode[] = [];
    const nodeById: Record<string, FlowLayoutNode> = Object.create(null);
    (Array.isArray(flow.steps) ? flow.steps : []).forEach(function(step) {
      const id = trimString(step.id);
      if (!id) return;
      const item: FlowLayoutNode = { kind: "step", node: step, id };
      fallbackNodes.push(item);
      nodeById[id] = item;
    });
    (Array.isArray(flow.transitions) ? flow.transitions : []).forEach(function(transition) {
      const id = trimString(transition.id);
      if (!id) return;
      const item: FlowLayoutNode = { kind: "transition", node: transition, id };
      fallbackNodes.push(item);
      nodeById[id] = item;
    });
    fallbackNodes.sort(compareFlowLayoutNodes);
    const fallbackIndex: Record<string, number> = Object.create(null);
    fallbackNodes.forEach(function(item, index) { fallbackIndex[item.id] = index; });

    const outgoing: Record<string, string[]> = Object.create(null);
    const incoming: Record<string, true> = Object.create(null);
    (Array.isArray(flow.connections) ? flow.connections : []).forEach(function(connection) {
      const from = connectionEndpoint(connection, 'from');
      const to = connectionEndpoint(connection, 'to');
      if (!from || !to || !nodeById[from] || !nodeById[to]) return;
      if (!outgoing[from]) outgoing[from] = [];
      outgoing[from].push(to);
      incoming[to] = true;
    });
    Object.keys(outgoing).forEach(function(id) {
      outgoing[id].sort(function(a, b) { return (fallbackIndex[a] || 0) - (fallbackIndex[b] || 0); });
    });

    const initialStep = (Array.isArray(flow.steps) ? flow.steps : []).find(function(step) { return step.initial === true && !!nodeById[trimString(step.id)]; });
    const firstRootStep = (Array.isArray(flow.steps) ? flow.steps : []).find(function(step) { const id = trimString(step.id); return !!id && !!nodeById[id] && !incoming[id]; });
    const firstStep = (Array.isArray(flow.steps) ? flow.steps : []).find(function(step) { return !!nodeById[trimString(step.id)]; });
    const startId = trimString(initialStep && initialStep.id) || trimString(firstRootStep && firstRootStep.id) || trimString(firstStep && firstStep.id);
    if (!startId || !nodeById[startId]) return fallbackNodes;

    const orderedNodes: FlowLayoutNode[] = [];
    const visited: Record<string, true> = Object.create(null);
    function visit(id: string): void {
      if (visited[id] || !nodeById[id]) return;
      visited[id] = true;
      orderedNodes.push(nodeById[id]);
      (outgoing[id] || []).forEach(visit);
    }
    visit(startId);
    fallbackNodes.forEach(function(item) { if (!visited[item.id]) orderedNodes.push(item); });
    return orderedNodes.length ? orderedNodes : fallbackNodes;
  }

  function materializeFlowLayout(state: DiagramState, flow: GrafcetStudioAIContracts.AiFlowProposal): void {
    const orderedNodes = orderFlowLayoutNodes(flow);
    const existingX = (state.steps as Array<{ x?: number }>).concat(state.transitions as Array<{ x?: number }>)
      .map(function(node) { return Number(node.x); }).filter(function(x) { return Number.isFinite(x); });
    const column = existingX.length ? Math.max.apply(null, existingX) + 260 : 160;
    let nextStepNumber = state.steps.reduce(function(max, step) { return Math.max(max, Number(step.number) || 0); }, 0);
    let stepIndex = 0;
    orderedNodes.forEach(function(item, index) {
      const node = item.node as { x?: number; y?: number };
      if (typeof node.x !== 'number' || !Number.isFinite(node.x)) node.x = column;
      if (typeof node.y !== 'number' || !Number.isFinite(node.y)) node.y = getFlowNodeY(index);
      if (item.kind === 'step') {
        const step = item.node as GrafcetStudioProject.Step;
        if (!Number.isFinite(Number(step.number)) || Number(step.number) < 1) step.number = ++nextStepNumber;
        if (state.steps.length === 0 && stepIndex === 0 && typeof step.initial !== 'boolean') step.initial = true;
        step.actions = Array.isArray(step.actions) ? step.actions.map(normalizeFlowAction).filter(function(action): action is GrafcetStudioProject.StepAction { return action !== null; }) : [];
        stepIndex += 1;
      }
    });
    const baseState = state as DiagramState & { parallels?: unknown[]; vars?: unknown[] };
    if (!Array.isArray(baseState.parallels)) baseState.parallels = [];
    if (!Array.isArray(baseState.vars)) baseState.vars = [];
  }

  /** Findings of the review that the proposal adds; a finding the diagram already had is not the proposal's. */
  function reviewAddedFindings(before: DiagramState & { parallels: Array<{ id: string }> }, after: DiagramState & { parallels: Array<{ id: string }> }, known: string[]): GrafcetStudioFlowReview.Finding[] {
    if (typeof GrafcetStudioFlowReview === 'undefined') return [];
    const run = function(state: DiagramState & { parallels: Array<{ id: string }> }) {
      return GrafcetStudioFlowReview.reviewDiagram({ steps: state.steps, transitions: state.transitions, connections: state.connections, parallels: state.parallels, knownVariables: known });
    };
    const had: Record<string, number> = Object.create(null);
    run(before).forEach(function(f) { had[f.message] = (had[f.message] || 0) + 1; });
    return run(after).filter(function(f) {
      if (had[f.message]) { had[f.message] -= 1; return false; }
      return true;
    });
  }

  /** The target diagram's stored state with the proposal's nodes added (positions, numbers and actions filled in). */
  function mergeFlowIntoDiagram(target: DiagramMeta, flow: GrafcetStudioAIContracts.AiFlowProposal): { before: ReturnType<typeof storedDiagramState>; after: ReturnType<typeof storedDiagramState> } {
    const before = storedDiagramState(target.id);
    const after = storedDiagramState(target.id);
    const added = JSON.parse(JSON.stringify(flow)) as GrafcetStudioAIContracts.AiFlowProposal;
    materializeFlowLayout(after, added);
    after.steps = after.steps.concat((added.steps || []).map(cloneStep));
    after.transitions = after.transitions.concat((added.transitions || []).map(cloneTransition));
    after.connections = after.connections.concat(((added.connections || []) as Connection[]).map(cloneConnection));
    return { before, after };
  }

  function validateCreateFlowPreconditions(proposal: AiProposal, context: ApplyContext): ApplyResult {
    const data = proposal.data as GrafcetStudioAIContracts.CreateFlowProposalData;
    const flow = data.flow;
    const errors: string[] = [];
    const warnings: string[] = [];
    const projectState = context.getProject();
    const target = findDiagram(projectState, flow.id, flow.name);
    if (!target) {
      return fail(proposal.id, true, ['Diagram "' + (trimString(flow.id) || trimString(flow.name)) + '" does not exist. create-flow only adds to an existing diagram: '
        + 'set flow.id to an id from list_diagrams, or create the diagram first with create-diagram.']);
    }
    const existing = storedDiagramState(target.id);
    const existingIds: Record<string, true> = Object.create(null);
    existing.steps.forEach(function(s) { existingIds[trimString(s.id)] = true; });
    existing.transitions.forEach(function(t) { existingIds[trimString(t.id)] = true; });
    existing.parallels.forEach(function(p) { existingIds[trimString(p.id)] = true; });
    const usedNumbers: Record<string, string> = Object.create(null);
    existing.steps.forEach(function(s) { if (Number(s.number) > 0) usedNumbers[String(Number(s.number))] = 'already used in "' + (target.name || target.id) + '"'; });

    const ids: Record<string, true> = Object.create(null);
    (flow.steps || []).forEach(function(step, index) {
      const stepId = trimString(step.id);
      if (!stepId) errors.push('Flow step ' + index + ' requires a non-empty id.');
      if (stepId && ids[stepId]) errors.push('Flow proposal contains duplicate node id: ' + stepId + '.');
      if (stepId && existingIds[stepId]) errors.push('Step id ' + stepId + ' is already used in the diagram; give new nodes new ids.');
      if (stepId) ids[stepId] = true;
      if (step.number != null) {
        const n = Number(step.number);
        if (!Number.isInteger(n) || n < 1) errors.push('Step ' + (stepId || index) + ' has number ' + step.number + '; a step number is a whole number >= 1.');
        else if (usedNumbers[String(n)]) errors.push('Step number ' + n + ' is ' + usedNumbers[String(n)] + '.');
        else usedNumbers[String(n)] = 'given twice in this proposal';
      }
    });
    const markedLast = existing.steps.concat(flow.steps || []).filter(function(s) { return s.last === true; });
    if (markedLast.length > 1) {
      errors.push('A flow has one last step; steps ' + markedLast.map(function(s) { return s.number ?? s.id; }).join(', ') + ' would all be marked last.');
    }
    (flow.transitions || []).forEach(function(transition, index) {
      const transitionId = trimString(transition.id);
      if (!transitionId) errors.push('Flow transition ' + index + ' requires a non-empty id.');
      if (transitionId && ids[transitionId]) errors.push('Flow proposal contains duplicate node id: ' + transitionId + '.');
      if (transitionId && existingIds[transitionId]) errors.push('Transition id ' + transitionId + ' is already used in the diagram; give new nodes new ids.');
      if (transitionId) ids[transitionId] = true;
    });
    ((flow.connections || []) as GrafcetStudioProject.Connection[]).forEach(function(connection, index) {
      const from = connectionEndpoint(connection, 'from');
      const to = connectionEndpoint(connection, 'to');
      if (!from || !to) errors.push('Flow connection ' + index + ' requires non-empty from/to endpoints.');
      if (from && !ids[from] && !existingIds[from]) errors.push('Flow connection ' + index + ' references missing from id: ' + from + '.');
      if (to && !ids[to] && !existingIds[to]) errors.push('Flow connection ' + index + ' references missing to id: ' + to + '.');
    });
    if (errors.length) return fail(proposal.id, true, unique(errors), warnings);

    // The built-in review of the diagram as it would be: a new unknown variable is an error, anything else new is a warning.
    const merged = mergeFlowIntoDiagram(target, flow);
    reviewAddedFindings(merged.before, merged.after, knownVariableLabels(projectState, merged.after)).forEach(function(finding) {
      if (finding.code === 'unknown-action-variable' || finding.code === 'unknown-condition-variable') errors.push(finding.message);
      else warnings.push('Review: ' + finding.message);
    });
    return errors.length ? fail(proposal.id, true, unique(errors), warnings) : success(proposal.id, true, Object.keys(ids), warnings, false);
  }

  function applyCreateFlow(proposal: AiProposal, context: ApplyContext, preflight: ApplyResult): ApplyResult {
    const projectState = context.getProject();
    const data = proposal.data as GrafcetStudioAIContracts.CreateFlowProposalData;
    const target = findDiagram(projectState, data.flow.id, data.flow.name);
    if (!target) return fail(proposal.id, false, ['The target diagram no longer exists.']);
    const merged = mergeFlowIntoDiagram(target, data.flow);
    syncDiagramStorage(target.id, merged.after);
    proposal.status = 'applied';
    appliedProposalIds[proposal.id] = true;
    if (context.saveProject) context.saveProject();
    if (context.renderTree) context.renderTree();
    if (context.refresh) context.refresh();
    return success(proposal.id, false, preflight.affectedIds, preflight.warnings.slice(), true);
  }

  // ---- create-diagram (docs/DESIGN_MCP.md 4.1) ----

  function findStep(state: DiagramState, ref: { stepId?: string; stepNumber?: number }): Step | null {
    const byId = ref.stepId ? state.steps.find(function(s) { return trimString(s.id) === trimString(ref.stepId); }) : undefined;
    if (byId) return byId;
    if (ref.stepNumber != null) {
      const matches = state.steps.filter(function(s) { return Number(s.number) === Number(ref.stepNumber); });
      if (matches.length === 1) return matches[0];
    }
    return null;
  }

  function validateCreateDiagramPreconditions(proposal: AiProposal, context: ApplyContext): ApplyResult {
    const projectState = context.getProject();
    const data = proposal.data as GrafcetStudioAIContracts.CreateDiagramProposalData;
    const name = trimString(data.name);
    const unitId = trimString(data.unitId);
    const errors: string[] = [];
    const warnings: string[] = [];
    const unit = (projectState.units || []).find(function(u) { return u && u.id === unitId; });
    if (!unit) errors.push('No unit with id "' + unitId + '". Use an id from list_units.');
    if (!isValidTagName(name)) errors.push('Invalid diagram name "' + name + '": use only ' + TAG_NAME_RULE + '.');
    const sameUnit = (projectState.diagrams || []).filter(function(d) { return !!d && (d.unitId || '') === unitId; });
    if (sameUnit.some(function(d) { return trimString(d.name).toLowerCase() === name.toLowerCase(); })) errors.push('Unit "' + (unit ? unit.name || unit.id : unitId) + '" already has a diagram named "' + name + '".');

    if (data.diagramType === 'Macro') {
      if (data.caller) errors.push('Only a MacroStep diagram has a caller; leave caller out for a Macro.');
    } else if (!data.caller) {
      errors.push('A MacroStep diagram needs caller: the macro step (in a Macro diagram of the same unit) that will call it.');
    } else {
      const callerDiagram = findDiagram(projectState, data.caller.diagramId);
      if (!callerDiagram) errors.push('Caller diagram "' + data.caller.diagramId + '" does not exist.');
      else {
        if ((callerDiagram.unitId || '') !== unitId) errors.push('The caller diagram "' + callerDiagram.name + '" is in another unit; a MacroStep is called from its own unit.');
        if ((callerDiagram.diagramType || 'Macro') === 'MacroStep') errors.push('The caller diagram "' + callerDiagram.name + '" is itself a MacroStep; MacroSteps cannot be nested.');
        const callerState = storedDiagramState(callerDiagram.id);
        const step = findStep(callerState, data.caller);
        if (!step) errors.push('No step ' + (data.caller.stepId || data.caller.stepNumber) + ' in "' + callerDiagram.name + '" (give stepId, or a step number used once).');
        else if (step.kind !== 'macro') errors.push('Step ' + step.number + ' of "' + callerDiagram.name + '" is not a macro step. Ask the user to make it a macro step, or pick one.');
        else if (step.macroFlowId && findDiagram(projectState, step.macroFlowId)) errors.push('Step ' + step.number + ' of "' + callerDiagram.name + '" already calls another MacroStep; one macro step calls one MacroStep.');
      }
      const ports: ProjectVariable[] = [];
      forEachVariable(projectState, function(v) { if (trimString(v.label).toLowerCase() === name.toLowerCase()) ports.push(v); });
      if (!ports.length) errors.push('No MacroPort variable named "' + name + '". A MacroStep needs one with the same name: create it first (create-variable with format "MacroPort", or in the linked workbook).');
      else if (ports.length > 1) errors.push('More than one variable is named "' + name + '"; the MacroPort variable must be unique.');
      else if (trimString(ports[0].format || ports[0].dataType) !== 'MacroPort') errors.push('Variable "' + name + '" is a ' + (ports[0].format || ports[0].dataType) + ', not a MacroPort.');
    }
    return errors.length ? fail(proposal.id, true, unique(errors), warnings) : success(proposal.id, true, [name], warnings, false);
  }

  function applyCreateDiagram(proposal: AiProposal, context: ApplyContext, preflight: ApplyResult): ApplyResult {
    const projectState = context.getProject();
    const data = proposal.data as GrafcetStudioAIContracts.CreateDiagramProposalData;
    const diagrams = ensureProjectDiagrams(projectState);
    let id = 'diag-' + Date.now();
    while (diagrams.some(function(d) { return d.id === id; })) id = 'diag-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    const unitId = trimString(data.unitId);
    const unit = (projectState.units || []).find(function(u) { return u && u.id === unitId; });
    const mode = trimString(data.mode) || 'Auto';
    const diagram: DiagramMeta = {
      id,
      name: trimString(data.name),
      unitId,
      mode,
      diagramType: data.diagramType,
      machine: projectState.machineName || projectState.name || 'Machine',
      unit: unit ? unit.name || '' : '',
      description: '',
      addressMode: 'bool',
      boolAddressMode: 'linear',
      baseMr: context.findNextAvailableBaseMr ? context.findNextAvailableBaseMr(unitId, id) : 100
    };
    diagrams.push(diagram);
    if (typeof saveDiagramData === 'function') {
      saveDiagramData(id, { steps: [], transitions: [], connections: [], parallels: [], vars: [] } as unknown as DiagramState, 1, 1, 100, 80, 1);
    }
    if (data.diagramType === 'MacroStep' && data.caller) {
      const callerDiagram = findDiagram(projectState, data.caller.diagramId);
      if (callerDiagram) {
        const callerState = storedDiagramState(callerDiagram.id);
        const step = findStep(callerState, data.caller);
        if (step) {
          step.macroFlowId = id;
          syncDiagramStorage(callerDiagram.id, callerState);
        }
      }
    }
    proposal.status = 'applied';
    appliedProposalIds[proposal.id] = true;
    if (context.saveProject) context.saveProject();
    if (context.renderTree) context.renderTree();
    if (context.refresh) context.refresh();
    return success(proposal.id, false, [id].concat(preflight.affectedIds), preflight.warnings.slice(), true);
  }

  // ---- edit-flow-relations (docs/DESIGN_MCP.md 4.3) ----
  // The relations live in the workbook, not in the project: the page reads the sheets, applies the operations and runs
  // the host's checks, then Apply opens Flow Relations with the result as an unsaved draft. Here only the shape is checked.

  function validateEditFlowRelationsPreconditions(proposal: AiProposal, context: ApplyContext): ApplyResult {
    const projectState = context.getProject();
    const data = proposal.data as GrafcetStudioAIContracts.EditFlowRelationsProposalData;
    if (!projectState.workbookLink || !projectState.workbookLink.path) {
      return fail(proposal.id, true, ['The project is not linked to an Excel workbook, so it has no Flow Relations to edit.']);
    }
    const errors: string[] = [];
    const seen: Record<string, true> = Object.create(null);
    data.operations.forEach(function(op, index) {
      if (op.op === 'add') return;
      const key = String(op.row) + '|' + trimString(op.flow).toLowerCase();
      if (seen[key]) errors.push('Operation ' + index + ' changes row ' + op.row + ' of ' + op.flow + ' again; give one operation per row and flow.');
      seen[key] = true;
    });
    return errors.length ? fail(proposal.id, true, errors) : success(proposal.id, true, data.operations.map(function(op) { return op.op + ':' + (op.row || 'new') + ':' + op.flow; }), [], false);
  }

  function validateCreateStructurePreconditions(proposal: AiProposal, context: ApplyContext): ApplyResult {
    const projectState = context.getProject();
    const data = proposal.data as CreateStructureProposalData;
    const name = normalizeStructureName(data.name);
    const warnings: string[] = [];
    const errors: string[] = [];
    if (!projectState || typeof projectState !== 'object') errors.push('Project state is not available.');
    else if (!Array.isArray(projectState.devices)) errors.push('Project devices collection is not available.');
    if (!name) errors.push('Structure name is required.');
    if (projectState && name && hasStructureWithName(projectState, name)) errors.push('Structure name already exists');
    const signals = resolveStructureSignals(data, warnings, errors);
    if (!signals.length) errors.push('At least one valid signal is required.');
    return errors.length ? fail(proposal.id, true, unique(errors), warnings) : success(proposal.id, true, [name], warnings, false);
  }

  function validateProposalForApply(proposal: unknown, dryRun: boolean, context: ApplyContext | null): { proposal?: AiProposal; result?: ApplyResult } {
    const validation = GrafcetStudioAIContracts.validateAiProposal(proposal);
    const proposalId = validation.value ? validation.value.id : (proposal && typeof proposal === 'object' && 'id' in proposal ? String((proposal as { id?: unknown }).id || '') : 'unknown');
    if (!validation.ok || !validation.value) return { result: fail(proposalId || 'unknown', dryRun, validation.errors) };
    const validProposal = validation.value;
    if (!context) return { result: fail(validProposal.id, dryRun, ['Apply context is not available.']) };
    if (validProposal.status !== 'validated') return { result: fail(validProposal.id, dryRun, ['Proposal status must be validated before apply; current status is ' + validProposal.status + '.']) };
    if (appliedProposalIds[validProposal.id]) return { result: fail(validProposal.id, dryRun, ['Proposal has already been applied: ' + validProposal.id + '.']) };
    const linked = context.getProject().workbookLink;
    if (linked && linked.path && ['create-variable', 'clone-variable', 'create-structure'].indexOf(validProposal.intent) >= 0) {
      return { result: fail(validProposal.id, dryRun, ['The project is linked to the Excel workbook ' + linked.path + ': add variables and structs there, then use Sync from Excel.']) };
    }
    return { proposal: validProposal };
  }
  export function dryRunProposal(proposal: unknown, options?: ApplyOptions): ApplyResult {
    const context = resolveContext(options);
    const base = validateProposalForApply(proposal, true, context);
    if (base.result || !base.proposal || !context) return base.result || fail('unknown', true, ['Unknown dry-run failure.']);
    switch (base.proposal.intent) {
      case 'create-variable': return validateCreateVariablePreconditions(base.proposal, context);
      case 'clone-variable': return validateCloneVariablePreconditions(base.proposal, context);
      case 'map-io': return validateMapIOPreconditions(base.proposal, context);
      case 'create-flow': return validateCreateFlowPreconditions(base.proposal, context);
      case 'create-structure': return validateCreateStructurePreconditions(base.proposal, context);
      case 'create-diagram': return validateCreateDiagramPreconditions(base.proposal, context);
      case 'edit-flow-relations': return validateEditFlowRelationsPreconditions(base.proposal, context);
      // The page checks and applies these (mcp-monitor.ts): it knows the variables, the drawing and the undo of the tab.
      case 'edit-monitor-screen': return success(base.proposal.id, true, [], [], false);
      default: return fail(base.proposal.id, true, ['Unsupported proposal intent.']);
    }
  }
  function ensureProjectVariables(projectState: Project): GrafcetStudioProject.ProjectVariables {
    if (!projectState.variables || Array.isArray(projectState.variables)) projectState.variables = { imported: [], user: [] };
    if (!Array.isArray(projectState.variables.imported)) projectState.variables.imported = [];
    if (!Array.isArray(projectState.variables.user)) projectState.variables.user = [];
    return projectState.variables;
  }
  function applyCreateVariable(proposal: AiProposal, context: ApplyContext, preflight: ApplyResult): ApplyResult {
    const projectState = context.getProject();
    const data = proposal.data as GrafcetStudioAIContracts.CreateVariableProposalData;
    const bucket = normalizeBucket(data.bucket);
    const variable = toProjectVariable(proposal.id, data.variable);
    ensureProjectVariables(projectState)[bucket].push(variable);
    proposal.status = 'applied';
    appliedProposalIds[proposal.id] = true;
    if (context.saveProject) context.saveProject();
    if (context.renderTree) context.renderTree();
    if (context.renderGlobalVarTable) context.renderGlobalVarTable();
    if (context.refresh) context.refresh();
    return success(proposal.id, false, preflight.affectedIds.length ? preflight.affectedIds : [variable.id || variable.label], preflight.warnings, true);
  }

  function applyCloneVariable(proposal: AiProposal, context: ApplyContext, _preflight: ApplyResult): ApplyResult {
    const projectState = context.getProject();
    const data = proposal.data as GrafcetStudioAIContracts.CloneVariableProposalData;
    if (!hasCloneSource(projectState, data)) return fail(proposal.id, false, ['Source variable for clone-variable proposal was not found.']);
    const analysis = analyzeCloneVariables(proposal, projectState);
    if (!analysis.acceptedVariables.length) return fail(proposal.id, false, ['No clone variables were applied.'], analysis.warnings);
    const userVariables = ensureProjectVariables(projectState).user;
    const affectedIds: string[] = [];
    analysis.acceptedVariables.forEach(function(variable) {
      const projectVariable = toProjectVariable(proposal.id, variable);
      userVariables.push(projectVariable);
      affectedIds.push(projectVariable.id || projectVariable.label);
    });
    proposal.status = 'applied';
    appliedProposalIds[proposal.id] = true;
    if (context.saveProject) context.saveProject();
    if (context.renderTree) context.renderTree();
    if (context.renderGlobalVarTable) context.renderGlobalVarTable();
    if (context.refresh) context.refresh();
    return success(proposal.id, false, affectedIds, analysis.warnings, true);
  }

  function applyMapIO(proposal: AiProposal, context: ApplyContext, preflight: ApplyResult): ApplyResult {
    const projectState = context.getProject();
    const data = proposal.data as GrafcetStudioAIContracts.MapIOProposalData;
    if (!projectState.ioMapping) projectState.ioMapping = { physicalIOs: [], entries: [] };
    if (!Array.isArray(projectState.ioMapping.entries)) projectState.ioMapping.entries = [];
    const entries = projectState.ioMapping.entries;
    // Same semantics as a manual mapping in the IO mapping table (GrafcetStudioIOMapping.ioSetEntryMapped).
    data.entries.forEach(function(proposed) {
      const appVariable = trimString(proposed.appVariable);
      let entry = entries.find(function(item) { return item.physicalIOId === proposed.physicalIOId; });
      if (!entry) {
        entry = { physicalIOId: proposed.physicalIOId, appVariable: '', status: 'unmatched', matchScore: 0 };
        entries.push(entry);
      }
      entry.appVariable = appVariable;
      entry.status = 'mapped';
      entry.matchScore = 1;
    });
    proposal.status = 'applied';
    appliedProposalIds[proposal.id] = true;
    if (context.saveProject) context.saveProject();
    if (context.renderTree) context.renderTree();
    if (context.refresh) context.refresh();
    return success(proposal.id, false, preflight.affectedIds, preflight.warnings, true);
  }

  function applyCreateStructure(proposal: AiProposal, context: ApplyContext, preflight: ApplyResult): ApplyResult {
    const projectState = context.getProject();
    const data = proposal.data as CreateStructureProposalData;
    const name = normalizeStructureName(data.name);
    const warnings = preflight.warnings.slice();
    if (hasStructureWithName(projectState, name)) return fail(proposal.id, false, ['Structure name already exists'], warnings);
    const signals = resolveStructureSignals(data, warnings);
    if (!signals.length) return fail(proposal.id, false, ['At least one valid signal is required.'], warnings);
    const device: GrafcetStudioProject.DeviceType = { id: 'dev-ai-' + Date.now(), name, categoryId: 'cat-other', open: true, signals };
    ensureProjectDevices(projectState).push(device);
    if (context.syncVariableSignalAddressesFromDeviceTypes) context.syncVariableSignalAddressesFromDeviceTypes();
    proposal.status = 'applied';
    appliedProposalIds[proposal.id] = true;
    if (context.saveProject) context.saveProject();
    if (context.renderTree) context.renderTree();
    if (context.refresh) context.refresh();
    return success(proposal.id, false, [device.id], warnings, true);
  }

  export function applyProposal(proposal: unknown, options?: ApplyOptions): ApplyResult {
    if (options && options.dryRun) return dryRunProposal(proposal, options);
    const context = resolveContext(options);
    const base = validateProposalForApply(proposal, false, context);
    if (base.result || !base.proposal || !context) return base.result || fail('unknown', false, ['Unknown apply failure.']);
    const preflight = dryRunProposal(base.proposal, { context: context, dryRun: true });
    if (!preflight.ok) return { ok: false, proposalId: base.proposal.id, dryRun: false, affectedIds: preflight.affectedIds, warnings: preflight.warnings, errors: preflight.errors, changed: false };
    switch (base.proposal.intent) {
      case 'create-variable': return applyCreateVariable(base.proposal, context, preflight);
      case 'clone-variable': return applyCloneVariable(base.proposal, context, preflight);
      case 'map-io': return applyMapIO(base.proposal, context, preflight);
      case 'create-flow': return applyCreateFlow(base.proposal, context, preflight);
      case 'create-structure': return applyCreateStructure(base.proposal, context, preflight);
      case 'create-diagram': return applyCreateDiagram(base.proposal, context, preflight);
      case 'edit-flow-relations': return fail(base.proposal.id, false, ['Flow Relations proposals are applied from the AI Preview panel, which opens Flow Relations with the change as a draft.']);
      case 'edit-monitor-screen': return fail(base.proposal.id, false, ['Monitoring screen proposals are applied from the AI Preview panel.']);
      default: return fail(base.proposal.id, false, ['Unsupported proposal intent.']);
    }
  }
  export function hasAppliedProposal(proposalId: string): boolean { return !!appliedProposalIds[proposalId]; }
  export function resetAppliedProposalTracking(): void { Object.keys(appliedProposalIds).forEach(function(id) { delete appliedProposalIds[id]; }); }
  export const api: ApplyLayerApi = { dryRunProposal, applyProposal, hasAppliedProposal, resetAppliedProposalTracking };
}






