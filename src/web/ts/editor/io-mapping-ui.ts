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

function ioAutoMatchEntries(): void {
  ioGetApi().ioAutoMatchEntries(ioGetContext());
  saveProject();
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

function ioSetEntryMapped(physicalIOId: string, appVariable: string): void {
  const entry = ioGetApi().ioSetEntryMapped(ioGetContext(), physicalIOId, appVariable);
  if (!entry) return;
  saveProject();
  renderIOMappingTable((document.getElementById('iomap-filter') as HTMLSelectElement | null)?.value || 'All');
}
function ioUnmapEntry(physicalIOId: string): void {
  const entry = ioGetApi().ioUnmapEntry(ioGetContext(), physicalIOId);
  if (!entry) return;
  saveProject();
  renderIOMappingTable((document.getElementById('iomap-filter') as HTMLSelectElement | null)?.value || 'All');
}
function ioConfirmManual(physicalIOId: string): void {
  const sel = document.getElementById('iomap-sel-' + physicalIOId) as HTMLSelectElement | null;
  if (!sel) return;
  ioSetEntryMapped(physicalIOId, sel.value || '');
}

function renderIOMappingTable(filter?: string): void {
  if (typeof ensureProjectIOMapping === 'function') ensureProjectIOMapping();
  const tbody = document.getElementById('iomap-tbody');
  if (!tbody) return;
  const io = project.ioMapping || { physicalIOs: [], entries: [] };
  const byId: Record<string, IuiIOMappingEntry> = Object.create(null);
  (io.entries || []).forEach(function (e) { byId[e.physicalIOId] = e; });
  const eff = filter || 'All';
  const rows = io.physicalIOs.filter(function (p) {
    const e = byId[p.id] || { status: 'unmatched' };
    if (eff === 'Input') return p.direction === 'Input';
    if (eff === 'Output') return p.direction === 'Output';
    if (eff === 'Unmatched') return e.status === 'unmatched';
    return true;
  });
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="vt-empty">No IO mapping rows</td></tr>';
    return;
  }
  // Collect variables and index them once per render; per-row scans made large projects take seconds.
  const api = ioGetApi();
  const context = ioGetContext();
  const candidates = api.ioCollectCandidateVariables(context);
  const resolveAddress = api.ioCreateAddressResolver(context);
  ioOptionsHtmlByDirection = Object.create(null);
  const html: string[] = [];
  rows.forEach(function (p) {
    const e: IuiIOMappingEntry = byId[p.id] || { physicalIOId: p.id, appVariable: '', status: 'unmatched', matchScore: 0 };
    const direction = p.direction || '';
    let manualCell: string;
    if (e.status === 'unmatched') {
      if (!(direction in ioOptionsHtmlByDirection)) {
        ioOptionsHtmlByDirection[direction] = api.ioFilterCandidateOptions(candidates, direction)
          .map(function (o) { return '<option value="' + esc2(o) + '">' + esc2(o) + '</option>'; }).join('');
      }
      // Options are filled on first focus/click (ioFillManualSelect): one full list per row made the DOM huge.
      manualCell = '<select id="iomap-sel-' + p.id + '" class="dp-select iomap-select" data-dir="' + esc2(direction) + '"><option value=""></option></select>';
    } else {
      const mappedAddress = (e.appVariable && resolveAddress(e.appVariable)?.get()) || '';
      manualCell = '<span class="iomap-var">' + esc2(e.appVariable || '') + '</span><span class="iomap-address">' + esc2(mappedAddress || p.plcAddress || '') + '</span>';
    }
    const statusClass = e.status === 'unmatched' ? 'iomap-status-unmapped' : 'iomap-status-mapped';
    const action = e.status === 'unmatched'
      ? '<button class="panel-head-btn btn-cyan" onclick="ioConfirmManual(\'' + p.id + '\')">Map</button>'
      : '<button class="panel-head-btn" onclick="ioUnmapEntry(\'' + p.id + '\')">Unmap</button>';
    html.push('<tr><td>' + esc2(p.deviceTag || '') + '</td><td class="vt-cell addr">' + esc2(p.plcAddress || '') + '</td><td>' + esc2(p.direction || '') + '</td><td>' + esc2(p.description || '') + '</td><td>' + manualCell + '</td><td><span class="iomap-status ' + statusClass + '">' + esc2(e.status || 'unmatched') + '</span></td><td>' + esc2(String(e.matchScore ?? 0)) + '</td><td class="iomap-actions">' + action + '</td></tr>');
  });
  tbody.innerHTML = html.join('');
  if (!tbody.dataset.iomapLazy) {
    tbody.dataset.iomapLazy = '1';
    tbody.addEventListener('mousedown', ioFillManualSelect, true);
    tbody.addEventListener('focusin', ioFillManualSelect);
  }
}

// Candidate <option> HTML per direction, from the last renderIOMappingTable.
let ioOptionsHtmlByDirection: Record<string, string> = Object.create(null);

function ioFillManualSelect(ev: Event): void {
  const sel = ev.target as HTMLSelectElement | null;
  if (!sel || sel.tagName !== 'SELECT' || !sel.classList.contains('iomap-select') || sel.dataset.filled) return;
  sel.dataset.filled = '1';
  sel.insertAdjacentHTML('beforeend', ioOptionsHtmlByDirection[sel.dataset.dir || ''] || '');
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
    renderIOMappingTable((document.getElementById('iomap-filter') as HTMLSelectElement | null)?.value || 'All');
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
