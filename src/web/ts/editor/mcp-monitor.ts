"use strict";

// Monitoring screens drawn by an AI client (docs/DESIGN_MCP.md, 8.3 and 8.4): checks an edit-monitor-screen proposal,
// shows the screen as it would be in the AI Preview panel, and writes it when the user presses Apply. The operations are
// worked out in monitor-screen-ops.ts, always on a copy: a screen is changed as a whole or not at all.

interface McpMonitorPrep {
  projectId: string;
  /** Ids of new items are made from this, so Apply gives exactly what was shown. */
  seed: string;
  /** The screen as it was when the proposal came in; null = it adds one. */
  sent: MonScreen | null;
  shown: GrafcetStudioAIMonitorScreen.Outcome;
  /** The picture for the card, kept because the panel is built anew with every message. */
  html: string;
  applied?: { before: MonScreen | null; after: MonScreen };
}

const MCP_MONITOR: Record<string, McpMonitorPrep> = {};

type McpMonitorData = GrafcetStudioAIContracts.EditMonitorScreenProposalData;
const mcpMonitorData = (proposal: AiChatProposal): McpMonitorData => proposal.data as McpMonitorData;

function mcpMonitorRun(data: McpMonitorData, seed: string): GrafcetStudioAIMonitorScreen.Outcome {
  return GrafcetStudioAIMonitorScreen.applyOperations(project.monitorScreens, data, { catalog: monProjectCatalog(), diagramIds: (project.diagrams || []).map(d => d.id), seed });
}

/** submit_proposal: what to answer about the items, or the errors. */
async function mcpPrepareMonitorScreen(proposal: AiChatProposal): Promise<{ answer: Record<string, unknown>; warnings: string[] } | { errors: string[] }> {
  // It can name the symbol of a device: without it the AI and the tab could understand a device differently.
  await flowStatusFreshLibrary(MCP_LIBRARY_WAIT_MS);
  const data = mcpMonitorData(proposal), stale = GrafcetStudioAIMonitorScreen.revisionProblem(project.monitorScreens, data);
  if (stale) return { errors: [stale] };
  const seed = MON.newId('ai'), shown = mcpMonitorRun(data, seed);
  if (shown.errors.length) return { errors: shown.errors };
  MCP_MONITOR[proposal.id] = { projectId: aiPermissionCurrentProjectId(), seed, sent: shown.before, shown, html: '' };
  return { answer: GrafcetStudioAIMonitorScreen.answer(shown), warnings: shown.warnings };
}

const mcpMonitorNow = (id: string): MonScreen | undefined => (project.monitorScreens || []).find(s => s.id === id);

/** The user took the change back, with Undo on the card or with Ctrl+Z in the tab. */
function mcpMonitorUndone(proposalId: string): boolean {
  const applied = MCP_MONITOR[proposalId]?.applied;
  if (!applied || MCP_MONITOR[proposalId].projectId !== aiPermissionCurrentProjectId()) return false;
  const now = mcpMonitorNow(applied.after.id);
  return applied.before ? !!now && JSON.stringify(now) === JSON.stringify(applied.before) : !now;
}

/** For get_proposal_status, once applied: what the AI client needs to go on with this screen. */
function mcpMonitorApplied(proposalId: string): Record<string, unknown> {
  const prep = MCP_MONITOR[proposalId];
  return prep && prep.applied ? { screenId: prep.applied.after.id, revision: GrafcetStudioAIMonitorScreen.revisionOf(prep.applied.after), created: prep.shown.created } : {};
}

// ---------- AI Preview panel hooks (ai-chat-ui.ts) ----------

function aiMonitorReady(proposalId: string): boolean { return !!MCP_MONITOR[proposalId]; }
function aiMonitorCanUndo(proposalId: string): boolean { return !!MCP_MONITOR[proposalId]?.applied; }

/** The screen as it would be, with the new items in a solid outline and the changed ones in a dashed one. */
function aiMonitorSvg(proposalId: string): string {
  const { shown } = MCP_MONITOR[proposalId], items = shown.screen.items, byId = new Map(items.map(i => [i.id, i] as [string, MonItem]));
  monReadCatalog();
  const view: MonView = {
    items, below: MON.carriedBy(items), find: id => byId.get(id || ''), catalog: mon.catalog, acts: () => false,
    stops: monStopsNow,
    arrived: () => { MCP_MONITOR[proposalId].html = ''; aiChatRender(); }
  };
  const mark = (id: string, cls: string): string => {
    const item = byId.get(id);
    if (!item) return '';
    if (MON.isPipe(item)) { const route = MON.routeOf(item, view.find); return route ? `<path class="${cls}" d="${GrafcetStudioMonitorSymbols.pipePath(route).line}"/>` : ''; }
    const b = MON.boxOf(item);
    return `<rect class="${cls}" transform="${monPlace(item)}" x="${b.x - 3}" y="${b.y - 3}" width="${b.w + 6}" height="${b.h + 6}" rx="4"/>`;
  };
  // On a new screen everything is new: outlines would only be in the way.
  const marks = shown.before ? shown.added.map(id => mark(id, 'ms-mark')).join('') + shown.changed.map(id => mark(id, 'ms-mark ms-mark-changed')).join('') : '';
  return `<svg class="ms-still" viewBox="${[MON_FULL.x, MON_FULL.y, MON_FULL.w, MON_FULL.h].join(' ')}" role="img" aria-label="${aiChatEscape('Preview of the screen ' + shown.screen.name)}">`
    + `<rect class="ms-frame" width="${MON.FRAME.w}" height="${MON.FRAME.h}"/>${monScreenHtml(view)}${marks}</svg>`;
}

const aiMonitorCount = (count: number, word: string): string => (count ? count + ' ' + word : '');

function aiMonitorPreviewHtml(proposal: AiChatProposal): string {
  const prep = MCP_MONITOR[proposal.id];
  if (!prep) return '<pre class="ai-preview-json">' + aiChatEscape(JSON.stringify(proposal.data, null, 2)) + '</pre>';
  const { shown } = prep, title = (shown.before ? 'Screen "' : 'New screen "') + shown.screen.name + '"';
  const counts = [aiMonitorCount(shown.added.length, 'new'), aiMonitorCount(shown.changed.length, 'changed'), aiMonitorCount(shown.removed.length, 'removed')].filter(Boolean).join(', ');
  const head = '<div class="ai-proposal-summary"><b>' + aiChatEscape(title) + '</b>' + (counts ? ': ' + counts : '') + '</div>';
  // Only what is still to be decided needs its picture; a long session would fill the panel with drawings.
  if (proposal.status === 'applied' || proposal.status === 'discarded') return head;
  if (!prep.html) prep.html = aiMonitorSvg(proposal.id);
  const old = shown.before?.items || [], find = (id: string | undefined): MonItem | undefined => old.find(i => i.id === id);
  const legend = shown.before ? '<span class="ai-ms-key"></span>new <span class="ai-ms-key ai-ms-key-changed"></span>changed' : 'Everything on this screen is new.';
  return head + '<div class="ai-ms-picture">' + prep.html + '</div>'
    + '<div class="ai-ms-foot"><span>' + legend + '</span><button class="btn" onclick="aiMonitorEnlarge(\'' + aiChatEscape(proposal.id) + '\')">Enlarge</button></div>'
    + (shown.removed.length ? '<div class="ai-proposal-summary">Removed:</div>' + aiChatRenderList(shown.removed.map(i => monItemName(i, find)), 'ai-ms-removed') : '')
    + aiChatRenderList(shown.notes, 'ai-warnings');
}

function aiMonitorEnlarge(proposalId: string): void {
  const prep = MCP_MONITOR[proposalId], box = document.getElementById('ai-screen-picture'), title = document.getElementById('ai-screen-title'), modal = document.getElementById('modal-ai-screen');
  if (!prep || !box || !title || !modal) return;
  title.textContent = prep.shown.screen.name;
  box.innerHTML = prep.html || aiMonitorSvg(proposalId);
  modal.classList.add('show');
  // Keys go to the dialog, not to the screen or the diagram behind it.
  modal.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') aiMonitorCloseLarge(); };
  modal.onclick = e => { if (e.target === modal) aiMonitorCloseLarge(); };
  modal.querySelector('button')?.focus();
}

function aiMonitorCloseLarge(): void {
  closeModal('modal-ai-screen');
  const box = document.getElementById('ai-screen-picture');
  if (box) box.innerHTML = '';
}

function aiMonitorApply(proposal: AiChatProposal): AiChatApplyResult {
  const id = proposal.id, prep = MCP_MONITOR[id];
  const result = (ok: boolean, errors: string[], warnings: string[] = [], changed = false): AiChatApplyResult =>
    ({ ok, proposalId: id, dryRun: false, affectedIds: changed ? [prep.shown.screen.id] : [], warnings, errors, changed });
  if (!prep) return result(false, ['This proposal was not checked against the monitoring screens. Ask the AI to submit it again.']);
  if (prep.projectId !== aiPermissionCurrentProjectId()) return result(false, ['This proposal was made for another project. Nothing was applied.']);
  const data = mcpMonitorData(proposal), old = prep.sent, now = old ? MON.normalizeScreens(project.monitorScreens).find(s => s.id === old.id) : undefined;
  if (old && !now) return result(false, ['The screen "' + old.name + '" is no longer there. Nothing was applied.']);
  const met = GrafcetStudioAIMonitorScreen.conflicts(old, now, prep.shown.used);
  if (met.length) {
    const find = (itemId: string | undefined): MonItem | undefined => old?.items.find(i => i.id === itemId);
    return result(false, ['Items this proposal works on were changed after the AI sent it: ' + met.map(c => monItemName(c.item, find) + (c.gone ? ' (removed)' : '')).join(', ')
      + '. Nothing was applied, so your change is kept. Ask the AI to read the screen again.']);
  }
  const outcome = mcpMonitorRun(data, prep.seed);
  if (outcome.errors.length) return result(false, outcome.errors);
  if (JSON.stringify(outcome.screen) !== JSON.stringify(prep.shown.screen)) {
    prep.shown = outcome;
    prep.html = '';
    return result(true, [], ['The screen was changed after the AI sent this. The picture now shows both changes together: check it, then press Apply again.']);
  }
  prep.shown = outcome;
  prep.applied = { before: outcome.before, after: outcome.screen };
  prep.html = '';
  proposal.status = 'applied';
  monitorTakeScreens(aiChatClone(outcome.screens), outcome.screen.id);
  openMonitorTab();
  return result(true, [], [], true);
}

/** Puts the one screen back; the rest of the project may have changed. '' = done, else why not. */
function aiMonitorUndo(proposalId: string): string {
  const prep = MCP_MONITOR[proposalId], applied = prep?.applied;
  if (!applied) return 'There is nothing to undo.';
  if (prep.projectId !== aiPermissionCurrentProjectId()) return 'Another project is open now.';
  if (mcpMonitorUndone(proposalId)) return '';
  const { before, after } = applied, now = mcpMonitorNow(after.id);
  if (JSON.stringify(now) !== JSON.stringify(after)) return 'The screen "' + after.name + '" was changed after this proposal was applied; undoing now would discard those changes. Take them back first (Ctrl+Z in the tab), or change the screen by hand.';
  const screens = (project.monitorScreens || []).slice(), at = screens.findIndex(s => s.id === after.id);
  if (before) screens.splice(at, 1, aiChatClone(before)); else screens.splice(at, 1);
  monitorTakeScreens(screens, before ? before.id : mon.screenId === after.id ? '' : mon.screenId);
  return '';
}

(window as unknown as { aiMonitorEnlarge: typeof aiMonitorEnlarge }).aiMonitorEnlarge = aiMonitorEnlarge;
(window as unknown as { aiMonitorCloseLarge: typeof aiMonitorCloseLarge }).aiMonitorCloseLarge = aiMonitorCloseLarge;
