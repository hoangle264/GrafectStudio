"use strict";

// MCP proposals, page side (docs/DESIGN_MCP.md, P4). submit_proposal checks what the AI sends and shows it in the AI
// Preview panel; nothing changes until the user presses Apply there. get_proposal_status reports what the user did.
// Flow Relations proposals are checked against the linked workbook as read now, and Apply only opens the Flow
// Relations view with the changes as an unsaved draft: writing the sheet stays the user's Save.

interface McpFlowRelationsPrep {
  path: string;
  hash: string;
  after: GrafcetStudioFlowRelations.Sheets;
  changes: GrafcetStudioAIFlowRelations.RowChange[];
  addedCases: string[];
  warnings: string[];
  /** Apply was pressed and the view is opening; cleared when it reports back. */
  opening: boolean;
}

const MCP_PROPOSAL_STATE: {
  /** Proposals that came through MCP: get_proposal_status answers only for these. */
  submitted: Record<string, true>;
  flowRelations: Record<string, McpFlowRelationsPrep>;
} = { submitted: {}, flowRelations: {} };

const MCP_SUMMARY_MAX = 300;

function mcpProposalId(): string {
  return 'mcp-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

/** The AI gives intent, data and an optional summary; id, status and version are the app's. */
function mcpProposalEnvelope(input: unknown): Record<string, unknown> {
  let value = input;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch (error) {
      throw new Error('proposal is not valid JSON: ' + (error instanceof Error ? error.message : String(error)));
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('proposal must be an object with intent and data.');
  const record = value as Record<string, unknown>;
  const summary = typeof record.summary === 'string' ? record.summary.trim().slice(0, MCP_SUMMARY_MAX) : '';
  return {
    schemaVersion: GrafcetStudioAIContracts.schemaVersion,
    id: mcpProposalId(),
    intent: record.intent,
    status: 'draft',
    data: record.data,
    summary: summary || undefined
  };
}

function mcpRejected(errors: string[], warnings?: string[]): unknown {
  return { accepted: false, errors, warnings: warnings || [], note: 'Nothing was shown to the user. Fix the errors and submit again.' };
}

async function mcpSubmitProposal(args: Record<string, unknown>): Promise<unknown> {
  const bridge = aiChatBridge();
  if (!bridge || !bridge.proposalParser || !bridge.applyLayer) throw new Error('The AI proposal layer is not loaded in GrafcetStudio.');
  if (activeDiagramId && typeof flushState === 'function') flushState();
  const parsed = bridge.proposalParser.parseAiProposalResponse(JSON.stringify(mcpProposalEnvelope(args.proposal)));
  if (!parsed.ok || !parsed.value) return mcpRejected(parsed.errors);
  const proposal = parsed.value as AiChatProposal;
  const check = aiChatValidatePreview(proposal);
  if (!check.ok) return mcpRejected(check.errors, check.warnings);
  let warnings = check.warnings || [];
  if (proposal.intent === 'edit-flow-relations') {
    const prep = await mcpPrepareFlowRelations(proposal);
    if ('errors' in prep) return mcpRejected(prep.errors, prep.warnings);
    MCP_PROPOSAL_STATE.flowRelations[proposal.id] = prep;
    warnings = warnings.concat(prep.warnings);
  }
  MCP_PROPOSAL_STATE.submitted[proposal.id] = true;
  aiChatAddProposal(proposal, 'MCP');
  toggleAiChatPanel(true);
  return {
    accepted: true,
    proposalId: proposal.id,
    status: 'pending',
    warnings,
    note: proposal.intent === 'edit-flow-relations'
      ? 'Shown in the AI Preview panel. Apply opens Flow Relations with the changes as an unsaved draft; the workbook is written only when the user presses Save to Excel there.'
      : 'Shown in the AI Preview panel. Nothing changes until the user presses Apply. Check later with get_proposal_status.'
  };
}

function mcpProposalStatus(args: Record<string, unknown>): unknown {
  const id = GrafcetStudioMcpRead.api.argString(args, 'proposalId');
  const record = id && MCP_PROPOSAL_STATE.submitted[id] ? AI_CHAT_STATE.proposals[id] : undefined;
  if (!record) throw new Error('No proposal with id "' + id + '" was submitted in this session of GrafcetStudio.');
  const proposal = record.proposal;
  const prep = MCP_PROPOSAL_STATE.flowRelations[id];
  let status = 'pending';
  if (proposal.status === 'applied') status = record.undone ? 'undone' : 'applied';
  else if (proposal.status === 'discarded') status = 'discarded';
  else if (prep && prep.opening) status = 'applying';
  const result: Record<string, unknown> = { proposalId: id, intent: proposal.intent, status };
  const preview = record.preview;
  if (status === 'pending' && preview && !preview.ok && preview.errors.length) result.errors = preview.errors;
  if (status === 'applied' && proposal.intent === 'edit-flow-relations') {
    result.note = 'Loaded into Flow Relations as an unsaved draft. It is in the workbook only after the user presses Save to Excel.';
  }
  return result;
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

function mcpFlowRelationsIssues(message: GrafcetStudioFlowRelations.Message): GrafcetStudioFlowRelations.Issue[] {
  const issues = message.issues || [];
  return message.model ? issues.concat(GrafcetStudioFlowRelations.api.stepFindings(message.model, frCollectSteps(message.model))) : issues;
}

/** Reads the rows, applies the operations, and has the host check the result as the view does for an edit. */
async function mcpPrepareFlowRelations(proposal: AiChatProposal): Promise<McpFlowRelationsPrep | { errors: string[]; warnings: string[] }> {
  const link = typeof wbLink === 'function' ? wbLink() : null;
  if (!link || !link.path) return { errors: ['The project is not linked to an Excel workbook, so it has no Flow Relations.'], warnings: [] };
  const read = await mcpFlowRelationsCall('READ_FLOW_RELATIONS', { path: link.path });
  if (!read.ok || !read.model || !read.sheets || !read.hash) {
    return { errors: [read.hasSheets === false ? 'The linked workbook has no Flows / Relations sheets.' : 'The Flow Relations of the linked workbook could not be read' + (read.error ? ': ' + read.error : '.')], warnings: [] };
  }
  const data = proposal.data as GrafcetStudioAIContracts.EditFlowRelationsProposalData;
  const applied = GrafcetStudioAIFlowRelations.api.applyOperations(read.model, read.sheets, data.operations);
  if (!applied.ok) return { errors: applied.errors, warnings: [] };
  const checked = await mcpFlowRelationsCall('CHECK_FLOW_RELATIONS', { path: link.path, hash: read.hash, sheets: applied.sheets });
  if (!checked.ok || !checked.model) {
    return { errors: ['The changed rows cannot be read back' + (checked.error ? ': ' + checked.error : '.')], warnings: [] };
  }
  const added = GrafcetStudioAIFlowRelations.api.newIssues(mcpFlowRelationsIssues(read), mcpFlowRelationsIssues(checked));
  const text = (i: GrafcetStudioFlowRelations.Issue) => (i.row ? i.sheet + ' row ' + i.row + ': ' : '') + i.message;
  const errors = added.filter(i => i.severity === 'error').map(text);
  const warnings = added.filter(i => i.severity !== 'error').map(i => 'Flow Relations check: ' + text(i));
  if (errors.length) return { errors: errors.map(e => 'Flow Relations check: ' + e), warnings };
  if (applied.addedCases.length) warnings.push('Adds case ' + applied.addedCases.join(', ') + ' to the Cases sheet.');
  return { path: read.path || link.path, hash: read.hash, after: applied.sheets, changes: applied.changes, addedCases: applied.addedCases, warnings, opening: false };
}

// ---------- AI Preview panel hooks (ai-chat-ui.ts) ----------

function aiFlowRelationsReady(proposalId: string): boolean {
  const prep = MCP_PROPOSAL_STATE.flowRelations[proposalId];
  return !!prep && !prep.opening;
}

const AI_FR_COLUMNS: Array<[keyof GrafcetStudioAIFlowRelations.RowText, string]> = [
  ['targets', 'Targets'], ['var', 'Var'], ['case', 'Case'], ['source', 'Source'], ['signal', 'Signal'], ['onOff', 'On/Off'],
  ['step', 'Step'], ['orGroup', 'OrGroup'], ['comment', 'Comment']
];

function aiFlowRelationsCell(change: GrafcetStudioAIFlowRelations.RowChange, key: keyof GrafcetStudioAIFlowRelations.RowText): string {
  const before = change.before ? change.before[key] : '';
  const after = change.after ? change.after[key] : '';
  if (change.kind === 'update' && before !== after) {
    return '<span class="ai-fr-old">' + aiChatEscape(before || '—') + '</span> → <b>' + aiChatEscape(after || '—') + '</b>';
  }
  return aiChatEscape(change.kind === 'delete' ? before : after);
}

function aiFlowRelationsPreviewHtml(proposal: AiChatProposal): string {
  const prep = MCP_PROPOSAL_STATE.flowRelations[proposal.id];
  if (!prep) {
    const data = proposal.data as GrafcetStudioAIContracts.EditFlowRelationsProposalData;
    return '<pre class="ai-preview-json">' + aiChatEscape(JSON.stringify(data, null, 2)) + '</pre>';
  }
  const label: Record<string, string> = { add: 'New', update: 'Changed', delete: 'Removed' };
  const head = '<tr><th>Row</th>' + AI_FR_COLUMNS.map(c => '<th>' + aiChatEscape(c[1]) + '</th>').join('') + '</tr>';
  const rows = prep.changes.map(function(change) {
    return '<tr class="ai-fr-' + change.kind + '"><td title="' + aiChatEscape(label[change.kind]) + '">' + aiChatEscape(label[change.kind]) + ' ' + (change.kind === 'add' ? '' : aiChatEscape(change.row)) + '</td>' +
      AI_FR_COLUMNS.map(c => '<td>' + aiFlowRelationsCell(change, c[0]) + '</td>').join('') + '</tr>';
  }).join('');
  return '<div class="ai-fr-wrap"><table class="ai-preview-table ai-fr-table"><thead>' + head + '</thead><tbody>' + rows + '</tbody></table></div>' +
    '<div class="ai-proposal-summary">Relations sheet of ' + aiChatEscape(wsFileName(prep.path)) + '. Apply opens Flow Relations with these changes as a draft; the file is written only when you press Save to Excel there.</div>';
}

function aiFlowRelationsApply(proposal: AiChatProposal): GrafcetStudioAIContracts.ApplyResult {
  const id = proposal.id;
  const prep = MCP_PROPOSAL_STATE.flowRelations[id];
  if (!prep) return { ok: false, proposalId: id, dryRun: false, affectedIds: [], warnings: [], errors: ['This Flow Relations proposal was not checked against the workbook. Ask the AI to submit it again.'], changed: false };
  prep.opening = true;
  frOpenDraft(prep.path, prep.after, prep.hash, prep.changes.length, function(error) {
    prep.opening = false;
    const record = AI_CHAT_STATE.proposals[id];
    if (!record) return;
    if (error) {
      record.preview = { ok: false, proposalId: id, dryRun: false, affectedIds: [], warnings: [], errors: [error], changed: false };
    } else {
      record.proposal.status = 'applied';
      record.preview = { ok: true, proposalId: id, dryRun: false, affectedIds: [], errors: [], changed: true,
        warnings: ['Loaded into Flow Relations as an unsaved draft. Press Save to Excel there to write it to the workbook.'] };
    }
    aiChatRender();
  });
  return { ok: true, proposalId: id, dryRun: false, affectedIds: [], errors: [], changed: false, warnings: ['Opening Flow Relations…'] };
}
