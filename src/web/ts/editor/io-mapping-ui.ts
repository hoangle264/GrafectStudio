"use strict";

type IuiPhysicalIO = GrafcetStudioProject.PhysicalIO;
type IuiIOMappingEntry = GrafcetStudioProject.IOMappingEntry;

declare function renderGlobalVarTable(): void;

interface IuiAddressTarget {
  get(): string;
  set(value: string): void;
}

function ioNormalizeTag(v: unknown): string {
  return ioGetApi().ioNormalizeTag(v);
}

function ioCollectCandidateVariables(): GrafcetStudioIOMapping.CandidateVariable[] {
  return ioGetApi().ioCollectCandidateVariables(ioGetContext());
}

/** Same-name match for every row without a variable; rows with one are kept. Returns how many got one. */
function ioMatchUnmatched(): GrafcetStudioIOMapping.AutoMatchResult {
  if (typeof ensureProjectIOMapping === 'function') ensureProjectIOMapping();
  return ioGetApi().ioAutoMatch(ioGetContext());
}

function ioAutoMatchSummary(result: GrafcetStudioIOMapping.AutoMatchResult): string {
  return result.matched + ' IO row(s) matched by name'
    + (result.unmatched ? ', ' + result.unmatched + ' still unmatched (map them by hand)' : '');
}

/**
 * ioMatchUnmatched with an Undo for the toast (undefined when nothing was matched). The Undo puts back only
 * the IO entries, so it does not take away anything else done since.
 */
function ioMatchUnmatchedUndoable(): { result: GrafcetStudioIOMapping.AutoMatchResult; undo?: { label: string; run: () => void } } {
  if (typeof ensureProjectIOMapping === 'function') ensureProjectIOMapping();
  const before = JSON.stringify(project.ioMapping.entries);
  const result = ioMatchUnmatched();
  if (!result.matched) return { result };
  return {
    result,
    undo: {
      label: 'Undo',
      run: function() {
        project.ioMapping.entries = JSON.parse(before);
        saveProject();
        renderIOMappingTable(ioCurrentFilter());
        toast('Restored');
      }
    }
  };
}

/** The Auto match button: fills only rows without a variable, by the same name. */
function ioAutoMatchButton(): void {
  if (typeof ensureProjectIOMapping === 'function') ensureProjectIOMapping();
  if (!project.ioMapping.physicalIOs.length) {
    toast('No physical IO yet: Sync from Excel first');
    return;
  }
  const { result, undo } = ioMatchUnmatchedUndoable();
  saveProject();
  renderIOMappingTable(ioCurrentFilter());
  if (!result.matched) {
    toast(result.unmatched
      ? 'No row matched: ' + result.unmatched + ' IO row(s) have no variable with the same name. Map them by hand.'
      : 'Every IO row already has a variable');
    return;
  }
  toast(ioAutoMatchSummary(result), { action: undo });
}
function ioResolveVariableAddressTarget(appVariable: string): IuiAddressTarget | null {
  const target = ioGetApi().ioResolveVariableAddressTarget(ioGetContext(), appVariable);
  if (!target) return null;
  return {
    get: target.get,
    set: function(value: string) {
      target.set(value);
      saveProject();
      renderGlobalVarTable();
      if(typeof updateVarDatalist === 'function') updateVarDatalist();
    }
  };
}

function ioCurrentFilter(): string {
  return (document.getElementById('iomap-filter') as HTMLSelectElement | null)?.value || 'All';
}

function ioSetEntryMapped(physicalIOId: string, appVariable: string): void {
  if (!ioGetApi().ioSetEntryMapped(ioGetContext(), physicalIOId, appVariable)) return;
  ioAfterEntryChange(physicalIOId);
}

function ioUnmapEntry(physicalIOId: string): void {
  if (!ioGetApi().ioUnmapEntry(ioGetContext(), physicalIOId)) return;
  ioAfterEntryChange(physicalIOId);
}

/** Saves after a pause and redraws the one changed row: both lagged on large projects when done in full per click. */
function ioAfterEntryChange(physicalIOId: string): void {
  gvtScheduleSave();
  const row = ioFindRow(physicalIOId);
  const physical = project.ioMapping.physicalIOs.find(function (p) { return p.id === physicalIOId; });
  const entry = project.ioMapping.entries.find(function (e) { return e.physicalIOId === physicalIOId; });
  if (!row || !physical || !entry) {
    renderIOMappingTable(ioCurrentFilter());
    return;
  }
  if (!ioRowVisible(physical, entry, ioCurrentFilter())) {
    const tbody = row.parentElement!;
    row.remove();
    if (!tbody.children.length) tbody.innerHTML = IO_EMPTY_ROW_HTML;
    return;
  }
  row.outerHTML = ioRowHtml(physical, entry, ioGetLookup().resolveAddress);
}

const IO_EMPTY_ROW_HTML = '<tr><td colspan="8" class="vt-empty">No IO mapping rows</td></tr>';

function ioFindRow(physicalIOId: string): HTMLTableRowElement | null {
  const rows = (document.getElementById('iomap-tbody') as HTMLTableSectionElement | null)?.rows;
  return Array.from(rows || []).find(function (row) { return row.dataset.io === physicalIOId; }) || null;
}

function ioRowVisible(p: IuiPhysicalIO, e: IuiIOMappingEntry, filter: string): boolean {
  if (filter === 'Input' || filter === 'Output') return p.direction === filter;
  if (filter === 'Unmatched') return e.status === 'unmatched';
  return true;
}

type IuiResolveAddress = (appVariable: string) => GrafcetStudioIOMapping.AddressTarget | null;

function ioRowHtml(p: IuiPhysicalIO, e: IuiIOMappingEntry, resolveAddress: IuiResolveAddress): string {
  const unmatched = e.status === 'unmatched';
  let variableCell: string;
  if (unmatched) {
    variableCell = '<input class="iomap-input" type="text" role="combobox" aria-expanded="false" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="Type to find a variable" aria-label="Variable for ' + esc2(p.deviceTag || p.id) + '">';
  } else {
    const mappedAddress = (e.appVariable && resolveAddress(e.appVariable)?.get()) || '';
    variableCell = '<span class="iomap-var">' + esc2(e.appVariable || '') + '</span><span class="iomap-address">' + esc2(mappedAddress || p.plcAddress || '') + '</span>';
  }
  return '<tr data-io="' + esc2(p.id) + '"><td>' + esc2(p.deviceTag || '') + '</td><td class="vt-cell addr">' + esc2(p.plcAddress || '') + '</td><td>' + esc2(p.direction || '') + '</td><td>' + esc2(p.description || '') + '</td><td>' + variableCell
    + '</td><td><span class="iomap-status ' + (unmatched ? 'iomap-status-unmapped' : 'iomap-status-mapped') + '">' + esc2(e.status || 'unmatched') + '</span></td><td>' + esc2(String(e.matchScore ?? 0))
    + '</td><td class="iomap-actions">' + (unmatched ? '' : '<button class="panel-head-btn" data-io-unmap>Unmap</button>') + '</td></tr>';
}

function renderIOMappingTable(filter?: string): void {
  if (typeof ensureProjectIOMapping === 'function') ensureProjectIOMapping();
  const tbody = document.getElementById('iomap-tbody');
  if (!tbody) return;
  ioCloseSuggestions();
  ioLookup = null;
  const io = project.ioMapping || { physicalIOs: [], entries: [] };
  const byId: Record<string, IuiIOMappingEntry> = Object.create(null);
  (io.entries || []).forEach(function (e) { byId[e.physicalIOId] = e; });
  const eff = filter || ioCurrentFilter();
  const resolveAddress = ioGetLookup().resolveAddress;
  const html: string[] = [];
  io.physicalIOs.forEach(function (p) {
    const e: IuiIOMappingEntry = byId[p.id] || { physicalIOId: p.id, appVariable: '', status: 'unmatched', matchScore: 0 };
    if (ioRowVisible(p, e, eff)) html.push(ioRowHtml(p, e, resolveAddress));
  });
  tbody.innerHTML = html.length ? html.join('') : IO_EMPTY_ROW_HTML;
  ioBindTableEvents(tbody);
}

// ── Variable suggestions ─────────────────────────────────────────────────────
// One list shared by every row, filled with the best matches only, so the DOM stays small
// however many variables the project has.

const IO_SUGGEST_LIMIT = 50;

interface IuiLookup {
  resolveAddress: IuiResolveAddress;
  /** Searchable variables; built the first time a row asks for suggestions. */
  index: GrafcetStudioIOMapping.SearchIndex | null;
}

/** Variables indexed for the rendered table; dropped by the next renderIOMappingTable. */
let ioLookup: IuiLookup | null = null;

function ioGetLookup(): IuiLookup {
  if (!ioLookup) ioLookup = { resolveAddress: ioGetApi().ioCreateAddressResolver(ioGetContext()), index: null };
  return ioLookup;
}

interface IuiSuggestions {
  input: HTMLInputElement;
  physical: IuiPhysicalIO;
  /** Variable -> physical IO it is already mapped to. */
  used: Map<string, string>;
  items: GrafcetStudioIOMapping.CandidateVariable[];
  /** Highlighted row; -1 while nothing was typed, so Enter cannot map a variable by accident. */
  active: number;
}

let ioSuggest: IuiSuggestions | null = null;

function ioSuggestBox(): HTMLElement {
  let box = document.getElementById('iomap-suggest');
  if (!box) {
    box = document.createElement('div');
    box.id = 'iomap-suggest';
    box.className = 'iomap-suggest is-hidden';
    box.setAttribute('role', 'listbox');
    // Keep the focus in the input, so a click is not first seen as leaving it.
    box.addEventListener('mousedown', function (ev) { ev.preventDefault(); });
    box.addEventListener('click', function (ev) {
      const option = (ev.target as HTMLElement).closest('[data-index]') as HTMLElement | null;
      if (option) ioPickSuggestion(Number(option.dataset.index), false);
    });
    document.body.appendChild(box);
  }
  return box;
}

function ioOpenSuggestions(input: HTMLInputElement): void {
  const id = (input.closest('tr') as HTMLTableRowElement | null)?.dataset.io;
  const physical = project.ioMapping.physicalIOs.find(function (p) { return p.id === id; });
  if (!physical) return;
  const tags = new Map(project.ioMapping.physicalIOs.map(function (p) { return [p.id, p.deviceTag || p.plcAddress || p.id] as [string, string]; }));
  const used = new Map<string, string>();
  project.ioMapping.entries.forEach(function (e) {
    if (e.appVariable && e.status !== 'unmatched') used.set(e.appVariable, tags.get(e.physicalIOId) || e.physicalIOId);
  });
  ioSuggest = { input, physical, used, items: [], active: -1 };
  ioUpdateSuggestions();
}

function ioUpdateSuggestions(): void {
  const open = ioSuggest;
  if (!open) return;
  const api = ioGetApi();
  const lookup = ioGetLookup();
  if (!lookup.index) lookup.index = api.ioBuildSearchIndex(api.ioCollectCandidateVariables(ioGetContext()));
  const query = open.input.value.trim();
  const result = api.ioSearchCandidates(lookup.index, {
    direction: open.physical.direction || '',
    query,
    deviceTag: open.physical.deviceTag || '',
    description: open.physical.description,
    used: open.used,
    limit: IO_SUGGEST_LIMIT
  });
  open.items = result.items;
  open.active = query && result.items.length ? 0 : -1;
  const html = result.items.map(function (item, index) {
    const address = lookup.resolveAddress(item.appVariable)?.get() || '';
    const usedBy = open.used.get(item.appVariable);
    return '<div class="iomap-option' + (index === open.active ? ' active' : '') + '" id="iomap-option-' + index + '" role="option" aria-selected="' + (index === open.active) + '" data-index="' + index + '">'
      + '<span class="iomap-option-name">' + esc2(item.appVariable) + '</span>'
      + (address ? '<span class="iomap-option-addr">' + esc2(address) + '</span>' : '')
      + (usedBy ? '<span class="iomap-option-used">mapped to ' + esc2(usedBy) + '</span>' : '')
      + (item.comment ? '<span class="iomap-option-comment">' + esc2(item.comment) + '</span>' : '')
      + '</div>';
  });
  if (!result.total) html.push('<div class="iomap-suggest-note">No ' + esc2((open.physical.direction || '').toLowerCase()) + ' variable matches</div>');
  else if (result.total > result.items.length) html.push('<div class="iomap-suggest-note">' + (result.total - result.items.length) + ' more, type to narrow the list</div>');
  const box = ioSuggestBox();
  box.innerHTML = html.join('');
  box.classList.remove('is-hidden');
  box.scrollTop = 0;
  open.input.setAttribute('aria-expanded', 'true');
  open.input.setAttribute('aria-controls', box.id);
  ioMarkActive();
  ioPlaceSuggestions();
}

function ioMarkActive(): void {
  if (!ioSuggest) return;
  const box = ioSuggestBox();
  box.querySelectorAll('.iomap-option.active').forEach(function (el) { el.classList.remove('active'); el.setAttribute('aria-selected', 'false'); });
  const el = ioSuggest.active >= 0 ? document.getElementById('iomap-option-' + ioSuggest.active) : null;
  if (!el) {
    ioSuggest.input.removeAttribute('aria-activedescendant');
    return;
  }
  el.classList.add('active');
  el.setAttribute('aria-selected', 'true');
  el.scrollIntoView({ block: 'nearest' });
  ioSuggest.input.setAttribute('aria-activedescendant', el.id);
}

/** Puts the list under its input, or above it when there is more room there. */
function ioPlaceSuggestions(): void {
  if (!ioSuggest) return;
  const input = ioSuggest.input;
  const rect = input.getBoundingClientRect();
  const view = input.closest('.panel-scroll')?.getBoundingClientRect();
  if (!rect.width || (view && (rect.bottom < view.top || rect.top > view.bottom))) {
    ioCloseSuggestions(); // scrolled away or the tab was hidden
    return;
  }
  const box = ioSuggestBox();
  const below = window.innerHeight - rect.bottom - 8;
  const above = rect.top - 8;
  const up = below < 220 && above > below;
  const width = Math.min(Math.max(rect.width, 420), window.innerWidth - 16);
  box.style.width = width + 'px';
  box.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + 'px';
  box.style.maxHeight = Math.min(320, up ? above : below) + 'px';
  box.style.top = up ? '' : (rect.bottom + 2) + 'px';
  box.style.bottom = up ? (window.innerHeight - rect.top + 2) + 'px' : '';
}

function ioCloseSuggestions(): void {
  if (!ioSuggest) return;
  ioSuggest.input.setAttribute('aria-expanded', 'false');
  ioSuggest.input.removeAttribute('aria-activedescendant');
  ioSuggest = null;
  ioSuggestBox().classList.add('is-hidden');
}

/** Maps the row to a suggestion; with the keyboard, goes on to the next row without a variable. */
function ioPickSuggestion(index: number, goToNext: boolean): void {
  const open = ioSuggest;
  const item = open && open.items[index];
  if (!open || !item) return;
  let next = (open.input.closest('tr') as HTMLTableRowElement).nextElementSibling as HTMLElement | null;
  while (next && !next.querySelector('.iomap-input')) next = next.nextElementSibling as HTMLElement | null;
  ioCloseSuggestions();
  ioSetEntryMapped(open.physical.id, item.appVariable);
  if (goToNext && next) (next.querySelector('.iomap-input') as HTMLInputElement).focus();
}

function ioOnInputKeydown(ev: KeyboardEvent): void {
  const input = ev.target as HTMLElement;
  if (!input.classList.contains('iomap-input') || ev.isComposing) return;
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    ev.preventDefault();
    if (!ioSuggest) { ioOpenSuggestions(input as HTMLInputElement); return; }
    const last = ioSuggest.items.length - 1;
    ioSuggest.active = ev.key === 'ArrowDown' ? Math.min(last, ioSuggest.active + 1) : Math.max(Math.min(0, last), ioSuggest.active - 1);
    ioMarkActive();
  } else if (ev.key === 'Enter') {
    ev.preventDefault();
    if (ioSuggest) ioPickSuggestion(ioSuggest.active, true);
    else ioOpenSuggestions(input as HTMLInputElement);
  } else if (ev.key === 'Escape' && ioSuggest) {
    ev.preventDefault();
    ev.stopPropagation();
    ioCloseSuggestions();
  }
}

function ioBindTableEvents(tbody: HTMLElement): void {
  if (tbody.dataset.iomapBound) return;
  tbody.dataset.iomapBound = '1';
  const isInput = function (target: EventTarget | null): target is HTMLInputElement {
    return target instanceof HTMLInputElement && target.classList.contains('iomap-input');
  };
  tbody.addEventListener('focusin', function (ev) { if (isInput(ev.target)) ioOpenSuggestions(ev.target); });
  tbody.addEventListener('focusout', function (ev) { if (isInput(ev.target)) ioCloseSuggestions(); });
  tbody.addEventListener('input', function (ev) {
    if (!isInput(ev.target)) return;
    if (ioSuggest) ioUpdateSuggestions();
    else ioOpenSuggestions(ev.target);
  });
  tbody.addEventListener('keydown', ioOnInputKeydown);
  tbody.addEventListener('click', function (ev) {
    const target = ev.target as HTMLElement;
    // Click on an input that kept the focus after Escape: open the list again.
    if (isInput(target) && !ioSuggest) ioOpenSuggestions(target);
    if (!target.closest('[data-io-unmap]')) return;
    const id = (target.closest('tr') as HTMLTableRowElement).dataset.io;
    if (id) ioUnmapEntry(id);
  });
  tbody.closest('.panel-scroll')?.addEventListener('scroll', ioPlaceSuggestions, { passive: true });
  window.addEventListener('resize', ioPlaceSuggestions);
}

async function clearIOMappingImport(): Promise<void> {
  if (wbEditLocked('Physical IO')) return;
  if (typeof ensureProjectIOMapping === 'function') ensureProjectIOMapping();
  const hasData = (project.ioMapping.physicalIOs || []).length || (project.ioMapping.entries || []).length;
  if (!hasData) {
    toast('No IO mapping data to clear');
    return;
  }
  if (!(await confirmDialog('Clear IO Mapping', 'Clear all imported IO Mapping data?', 'Clear', true))) return;
  runUndoableProjectChange('IO Mapping data cleared', () => {
    project.ioMapping.physicalIOs = [];
    project.ioMapping.entries = [];
    saveProject();
    renderIOMappingTable(ioCurrentFilter());
  });
}

function exportIOCode(): void {
  if (typeof ensureProjectIOMapping === 'function') ensureProjectIOMapping();
  const io = project.ioMapping || { physicalIOs: [], entries: [] };
  const byId: Record<string, IuiIOMappingEntry> = Object.create(null);
  (io.entries || []).forEach(function (e) { byId[e.physicalIOId] = e; });

  const inputLines: string[] = [];
  const outputLines: string[] = [];
  const resolveAddress = ioGetApi().ioCreateAddressResolver(ioGetContext());

  (io.physicalIOs || []).forEach(function (p) {
    const e = byId[p.id] || { appVariable: '' } as IuiIOMappingEntry;
    if (!e.appVariable) return;

    const plcAddr = p.plcAddress || '';
    const appAddr = resolveAddress(e.appVariable)?.get() || e.appVariable || '';

    if (p.direction === 'Input') {
      inputLines.push('LD ' + plcAddr);
      inputLines.push('OUT ' + appAddr);
    } else if (p.direction === 'Output') {
      outputLines.push('LD ' + appAddr);
      outputLines.push('OUT ' + plcAddr);
    }
  });

  let code: string[] = [];
  if (inputLines.length) {
    code.push(';Input');
    code = code.concat(inputLines);
  }
  if (outputLines.length) {
    code.push(';Output');
    code = code.concat(outputLines);
  }

  if (!code.length) {
    toast('No mapped IO entries to export');
    return;
  }

  const text = code.join('\n');
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (project.name || 'io-mapping').replace(/\s+/g, '_') + '_code.txt';
  a.click();
  toast('IO Mapping code exported');
}
