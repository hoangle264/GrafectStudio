"use strict";

// MCP read tools, page side (docs/DESIGN_MCP.md, P3). The host hands each tool call to mcpHandleToolRequest and waits
// for the MCP_TOOL_RESULT message. Data is read first (a wrong id fails before anything is shown), then the user is
// asked in the AI panel unless the kind of data was already allowed, and only then does the answer leave the page.
// Nothing here changes the project: no save, no file. Proposals (mcp-proposals.ts) only reach the AI Preview panel.

interface McpToolRequest { id: string; tool: string; args?: Record<string, unknown>; }

/** What a tool computed: the answer for the AI, and what the permission card shows when that differs (codegen input). */
interface McpToolOutcome { result: unknown; preview?: unknown; }

/** The page gives up waiting for the user before the host does (55 s), so the AI gets this clear answer instead of a timeout. */
const MCP_PERMISSION_WAIT_MS = 45000;
const MCP_FLOW_RELATIONS_WAIT_MS = 20000;
const MCP_GRANTS_WAIT_MS = 3000;
const MCP_LIBRARY_WAIT_MS = 3000;

const MCP_TOOL_STATE: {
  /** Open calls: the permission card each one waits on, if any. */
  pending: Record<string, { permissionId: string; reject: ((error: Error) => void) | null }>;
  /** READ_FLOW_RELATIONS answers awaited by get_flow_relations, by request id. */
  flowRelations: Record<string, (message: GrafcetStudioFlowRelations.Message) => void>;
  /** Callers waiting for the project's saved grants (receiveAiGrants). */
  grantWaiters: Array<() => void>;
} = { pending: {}, flowRelations: {}, grantWaiters: [] };

function mcpHandleToolRequest(request: McpToolRequest): void {
  const id = request && request.id ? String(request.id) : '';
  if (!id) return;
  MCP_TOOL_STATE.pending[id] = { permissionId: '', reject: null };
  mcpRunTool(id, String(request.tool || ''), request.args || {}).then(
    function(result) { mcpReply(id, true, result, ''); },
    function(error) { mcpReply(id, false, null, error instanceof Error ? error.message : String(error)); }
  );
}

/** The host stopped waiting (timeout): close the permission card so a late Allow sends nothing. */
function mcpCancelToolRequest(id: string): void {
  const entry = MCP_TOOL_STATE.pending[id];
  if (!entry) return;
  delete MCP_TOOL_STATE.pending[id];
  if (entry.permissionId) aiPermissionExpire(entry.permissionId);
  if (entry.reject) entry.reject(new Error('Cancelled.'));
}

function mcpReply(id: string, ok: boolean, result: unknown, error: string): void {
  if (!MCP_TOOL_STATE.pending[id]) return;
  delete MCP_TOOL_STATE.pending[id];
  const host = wsHost();
  if (host) host.postMessage({ type: 'MCP_TOOL_RESULT', payload: { id, ok, result: ok ? result : null, error } });
}

async function mcpRunTool(id: string, tool: string, args: Record<string, unknown>): Promise<unknown> {
  const spec = GrafcetStudioMcpRead.TOOLS[tool];
  if (!spec) throw new Error('GrafcetStudio does not know the tool "' + tool + '". The MCP server and the app may be different versions.');
  if (typeof project === 'undefined' || !project) throw new Error('No project is open in GrafcetStudio.');
  const outcome = await mcpCompute(tool, args);
  await mcpEnsurePermission(id, spec, outcome.preview !== undefined ? outcome.preview : outcome.result);
  return outcome.result;
}

async function mcpCompute(tool: string, args: Record<string, unknown>): Promise<McpToolOutcome> {
  const read = GrafcetStudioMcpRead.api;
  switch (tool) {
    case 'get_project_summary': return { result: read.projectSummary(project, mcpPlatform()) };
    case 'list_units': return { result: read.units(project) };
    case 'list_diagrams': return { result: read.diagrams(project, args) };
    case 'list_variables': return { result: read.variables(project, args) };
    case 'get_io_mapping': return { result: read.ioMapping(project) };
    case 'list_device_types': return { result: read.deviceTypes(project) };
    case 'get_plc_config': return { result: read.plcConfig(project, mcpPlatform()) };
    case 'get_diagram': return { result: mcpDiagram(read.findDiagram(project, read.argString(args, 'diagramId'))) };
    case 'review_diagram': {
      const diagram = read.findDiagram(project, read.argString(args, 'diagramId'));
      const review = aiFlowReviewRun(diagram.id);
      return { result: { diagramId: diagram.id, name: review.name, ok: !review.findings.some(function(f) { return f.severity === 'error'; }), findings: review.findings } };
    }
    case 'get_flow_relations': return { result: await mcpFlowRelations(args) };
    case 'generate_preview': return mcpCodegenInput(args);
    case 'validate_project': return mcpValidateInput(args);
    case 'get_monitor_symbols': return { result: GrafcetStudioAIMonitorScreen.symbols() };
    case 'get_monitor_screens': return { result: await mcpMonitorScreens(args) };
    case 'submit_proposal': return { result: await mcpSubmitProposal(args) };
    case 'get_proposal_status': return { result: mcpProposalStatus(args) };
  }
  throw new Error('Tool "' + tool + '" is not handled by the page.');
}

/** Target of the Generate dialog when it was opened, else the platform of the linked workbook. */
function mcpPlatform(): string {
  const select = document.getElementById('cg-target') as HTMLSelectElement | null;
  if (select && select.value) return select.value;
  return (project.workbookLink && project.workbookLink.platform) || '';
}

function mcpDiagram(meta: GrafcetStudioProject.DiagramMeta): unknown {
  const sanitizer = GrafcetStudioAISanitizer.api;
  if (activeDiagramId === meta.id && typeof flushState === 'function') flushState();
  const stored = typeof loadDiagramData === 'function' ? loadDiagramData(meta.id) : null;
  const content = sanitizer.sanitizeAiContext(stored || {}, { scopes: ['step'], maxItems: 2000 });
  return {
    diagram: sanitizer.sanitizeDiagram(meta),
    steps: content.steps || [],
    transitions: content.transitions || [],
    connections: content.connections || [],
    structuralFindings: aiFlowReviewRun(meta.id).findings,
    conventions: 'Empty transition condition is valid (true, or wait for the previous step to complete). The last step (last: true, at most one; else the only step nothing follows) loops back to the initial step without a drawn connection, so the transition after it has no target step. An empty structuralFindings list means the app found no structural problem.'
  };
}

/** Devices.json is read first: it can name another symbol for a device, and the AI must see the one the tab uses. */
async function mcpMonitorScreens(args: Record<string, unknown>): Promise<unknown> {
  const read = await flowStatusFreshLibrary(MCP_LIBRARY_WAIT_MS);
  return GrafcetStudioAIMonitorScreen.screens(project.monitorScreens, monProjectCatalog(), GrafcetStudioMcpRead.api.argString(args, 'screenId'), read);
}

/** One READ_FLOW_RELATIONS or CHECK_FLOW_RELATIONS round trip, answered through mcpOnFlowRelations. */
function mcpFlowRelationsCall(type: string, payload: Record<string, unknown>): Promise<GrafcetStudioFlowRelations.Message> {
  const host = wsHost();
  if (!host) return Promise.reject(new Error('Flow Relations are read by the desktop app; the editor is not running inside it.'));
  const requestId = 'mcp-fr-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  return new Promise(function(resolve, reject) {
    const timer = window.setTimeout(function() {
      delete MCP_TOOL_STATE.flowRelations[requestId];
      reject(new Error('Reading the Flow Relations took too long. Try again.'));
    }, MCP_FLOW_RELATIONS_WAIT_MS);
    MCP_TOOL_STATE.flowRelations[requestId] = function(message) {
      window.clearTimeout(timer);
      resolve(message);
    };
    host.postMessage({ type, payload: Object.assign({ requestId }, payload) });
  });
}

/** The checks' issues plus the step findings, as the Flow Relations view shows them. */
function mcpFlowRelationsIssues(message: GrafcetStudioFlowRelations.Message): GrafcetStudioFlowRelations.Issue[] {
  const issues = message.issues || [];
  return message.model ? issues.concat(GrafcetStudioFlowRelations.api.stepFindings(message.model, frCollectSteps(message.model))) : issues;
}

/** Reads the linked workbook's Flows / Relations / Cases sheets through the host, as the Flow Relations view does. */
async function mcpFlowRelations(args: Record<string, unknown>): Promise<unknown> {
  const link = typeof wbLink === 'function' ? wbLink() : null;
  if (!wsHost()) throw new Error('Flow Relations are read by the desktop app; the editor is not running inside it.');
  if (!link || !link.path) throw new Error('The project is not linked to an Excel workbook, so it has no Flow Relations.');
  const message = await mcpFlowRelationsCall('READ_FLOW_RELATIONS', { path: link.path });
  if (!message.ok || !message.model) {
    const firstError = (message.issues || []).find(function(i) { return i.severity === 'error'; });
    const reason = message.error || (firstError ? firstError.message : '');
    throw new Error(message.hasSheets === false && !reason
      ? 'The linked workbook has no Flows / Relations sheets.'
      : 'The Flow Relations of the linked workbook could not be read' + (reason ? ': ' + reason : '.'));
  }
  return GrafcetStudioMcpRead.api.flowRelations(message.model, mcpFlowRelationsIssues(message), args);
}

/** Called by receiveFlowRelations first; true when the answer was for an MCP call. */
function mcpOnFlowRelations(message: GrafcetStudioFlowRelations.Message): boolean {
  const waiter = message && message.requestId ? MCP_TOOL_STATE.flowRelations[message.requestId] : undefined;
  if (!waiter) return false;
  delete MCP_TOOL_STATE.flowRelations[message.requestId];
  waiter(message);
  return true;
}

/** The Generate button's context, minus anything that persists: the preview must not save the project. */
function mcpCodegenContext(): GrafcetStudioCodegenPayload.PayloadContext {
  if (typeof gvtFlushFocusedAddressInput === 'function') gvtFlushFocusedAddressInput();
  if (activeDiagramId && typeof flushState === 'function') flushState();
  return Object.assign({}, cgBuildPayloadContext(), { saveProject: undefined, onCodegenWarnings: undefined });
}

function mcpBuildPayload(context: GrafcetStudioCodegenPayload.PayloadContext, platform: string, unitId: string): GrafcetStudioProject.CodegenPayload {
  const payload = GrafcetStudioCodegenPayload.api.buildCSharpPayload(context, platform, unitId);
  if (platform === 'siemens-lad' && typeof cgGetSiemensTiaConfig === 'function') {
    try {
      payload.tiaVersion = Number(cgGetSiemensTiaConfig().tiaVersion.replace(/^V/i, '')) || undefined;
    } catch (_) { /* Generate dialog never opened: the generator's default TIA version */ }
  }
  return payload;
}

function mcpUnitName(unitId: string): string {
  if (unitId === '__none__') return 'No unit';
  const unit = (project.units || []).find(function(u) { return u.id === unitId; });
  return unit ? (unit.name || unit.id) : unitId;
}

function mcpCodegenSummary(platform: string, units: string[]): unknown {
  return {
    willSend: 'The generated ' + platform + ' code (and its warnings) of: ' + units.join(', ') + '. It contains step logic, variable names and addresses.',
    diagrams: (project.diagrams || []).length,
    variables: GrafcetStudioMcpRead.api.variables(project).length
  };
}

function mcpCodegenInput(args: Record<string, unknown>): McpToolOutcome {
  const platform = GrafcetStudioMcpRead.api.argString(args, 'platform') || 'Keyence';
  const requested = GrafcetStudioMcpRead.api.argString(args, 'unitId');
  const unitId = requested || (typeof cgGetDefaultUnitId === 'function' ? cgGetDefaultUnitId() : '');
  if (!unitId) throw new Error('The project has no unit with diagrams to generate.');
  if (requested && requested !== '__none__' && !(project.units || []).some(function(u) { return u.id === requested; })) {
    throw new Error('No unit with id "' + requested + '". Call list_units to get the ids.');
  }
  const payload = mcpBuildPayload(mcpCodegenContext(), platform, unitId);
  return {
    result: { unit: { id: unitId, name: mcpUnitName(unitId) }, payload },
    preview: mcpCodegenSummary(platform, [mcpUnitName(unitId)])
  };
}

function mcpValidateInput(args: Record<string, unknown>): McpToolOutcome {
  const platform = GrafcetStudioMcpRead.api.argString(args, 'platform') || 'Keyence';
  const context = mcpCodegenContext();
  const diagrams = project.diagrams || [];
  const unitIds = (project.units || []).map(function(u) { return u.id; }).filter(function(id) { return !!id; });
  if (diagrams.some(function(d) { return !d.unitId; })) unitIds.push('__none__');
  const units = unitIds
    .filter(function(unitId) { return diagrams.some(function(d) { return unitId === '__none__' ? !d.unitId : d.unitId === unitId; }); })
    .map(function(unitId) {
      const entry: Record<string, unknown> = { unitId, unitName: mcpUnitName(unitId) };
      try {
        entry.payload = mcpBuildPayload(context, platform, unitId);
      } catch (error) {
        entry.error = error instanceof Error ? error.message : String(error);
      }
      return entry;
    });
  const reviews = diagrams.map(function(d) {
    const review = aiFlowReviewRun(d.id);
    return { id: d.id, name: review.name, findings: review.findings };
  }).filter(function(r) { return r.findings.length > 0; });
  return {
    result: { units, diagrams: reviews },
    preview: {
      willSend: 'For each unit: the errors and warnings Generate would report. For each diagram: its structural findings. Names of flows, steps and variables appear in these messages.',
      units: units.map(function(u) { return u.unitName; }),
      diagramsWithFindings: reviews.length
    }
  };
}

/** Saved "Luôn cho phép với project này" grants are read from the host the first time a tool runs for this project. */
function mcpLoadGrants(): Promise<void> {
  const projectId = aiPermissionCurrentProjectId();
  if (!projectId || AI_PERMISSION_STATE.projectId === projectId) return Promise.resolve();
  return new Promise(function(resolve) {
    const timer = window.setTimeout(done, MCP_GRANTS_WAIT_MS);
    function done(): void {
      window.clearTimeout(timer);
      const index = MCP_TOOL_STATE.grantWaiters.indexOf(done);
      if (index >= 0) MCP_TOOL_STATE.grantWaiters.splice(index, 1);
      resolve();
    }
    MCP_TOOL_STATE.grantWaiters.push(done);
    if (!aiPermissionsPost('get', { projectId })) done();
  });
}

/** receiveAiGrants calls this once the grants are in. */
function mcpGrantsArrived(): void {
  MCP_TOOL_STATE.grantWaiters.slice().forEach(function(waiter) { waiter(); });
}

async function mcpEnsurePermission(id: string, spec: GrafcetStudioMcpRead.ToolSpec, preview: unknown): Promise<void> {
  await mcpLoadGrants();
  const missing = aiPermissionMissingScopes(spec.scopes);
  if (!missing.length) return;
  const entry = MCP_TOOL_STATE.pending[id];
  if (!entry) throw new Error('Cancelled.');
  toggleAiChatPanel(true);
  await new Promise<void>(function(resolve, reject) {
    const timer = window.setTimeout(function() {
      aiPermissionExpire(entry.permissionId);
      reject(new Error('The user did not answer the permission request in GrafcetStudio within ' + (MCP_PERMISSION_WAIT_MS / 1000) +
        ' s. Ask the user to allow it in the AI Preview panel (the button "Cho phép đến khi tắt app", allow until the app closes, avoids asking again), then call the tool again.'));
    }, MCP_PERMISSION_WAIT_MS);
    entry.reject = function(error) { window.clearTimeout(timer); reject(error); };
    entry.permissionId = aiPermissionAsk(spec.title, preview, spec.scopes, missing,
      function() { window.clearTimeout(timer); resolve(); },
      function() {
        window.clearTimeout(timer);
        reject(new Error('The user denied sharing this data with the AI. Do not call this tool again for the same data unless the user asks.'));
      });
  });
}
