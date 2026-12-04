"use strict";

type VuiProjectVariable = GrafcetStudioProject.ProjectVariable;
type VuiUnitConfig = GrafcetStudioProject.UnitConfig;
type VuiDeviceSignal = GrafcetStudioProject.DeviceSignal;
type VuiVarEntry = GrafcetStudioVars.VarEntry;
type VuiPlcBlock = GrafcetStudioProject.PlcBlock;

declare function updateVarDatalist(): void;
declare function init(): void;
declare function fitView(): void;
declare function confirmRename(): void;

function varsGetApi(): GrafcetStudioVars.VarsApi {
  const api = window.GrafcetStudio && window.GrafcetStudio.vars as GrafcetStudioVars.VarsApi | undefined;
  if (!api) throw new Error('GrafcetStudio vars bridge is not loaded');
  return api;
}

function ioGetApi(): GrafcetStudioIOMapping.IOMappingApi {
  const api = window.GrafcetStudio && window.GrafcetStudio.ioMapping as GrafcetStudioIOMapping.IOMappingApi | undefined;
  if (!api) throw new Error('GrafcetStudio IO mapping bridge is not loaded');
  return api;
}

function varsGetContext(): GrafcetStudioVars.VarsContext {
  return {
    project,
    ensureProjectVariables: typeof ensureProjectVariables === 'function' ? ensureProjectVariables : undefined
  };
}

function ioGetContext(): GrafcetStudioIOMapping.IOMappingContext {
  return {
    project,
    ensureProjectIOMapping: typeof ensureProjectIOMapping === 'function' ? ensureProjectIOMapping : undefined,
    varsApi: varsGetApi(),
    varsContext: varsGetContext()
  };
}
// ─────────────────────────────────────────────
//  GLOBAL VARIABLE TABLE (sidebar panel)
// ─────────────────────────────────────────────
const GVT_CYL_SIGNALS: VuiDeviceSignal[] = [
  {id:'cyl_coilA',  name:'CoilA',    dataType:'Bool', varType:'Output', comment:'Output coil A (extend)'},
  {id:'cyl_coilB',  name:'CoilB',    dataType:'Bool', varType:'Output', comment:'Output coil B (retract)'},
  {id:'cyl_lsh',    name:'LSH',      dataType:'Bool', varType:'Input',  comment:'Limit switch high (extended)'},
  {id:'cyl_lsl',    name:'LSL',      dataType:'Bool', varType:'Input',  comment:'Limit switch low (retracted)'},
  {id:'cyl_lockA',  name:'LockA',    dataType:'Bool', varType:'Var',    comment:'Interlock coil A'},
  {id:'cyl_lockB',  name:'LockB',    dataType:'Bool', varType:'Var',    comment:'Interlock coil B'},
  {id:'cyl_disSnsH',name:'DisSnsH',  dataType:'Bool', varType:'Var',    comment:'Disable sensor LSH'},
  {id:'cyl_disSnsL',name:'DisSnsL',  dataType:'Bool', varType:'Var',    comment:'Disable sensor LSL'},
  {id:'cyl_errA',   name:'ErrorA',   dataType:'Bool', varType:'Var',    comment:'Error flag dir A'},
  {id:'cyl_errB',   name:'ErrorB',   dataType:'Bool', varType:'Var',    comment:'Error flag dir B'},
  {id:'cyl_state',  name:'State',    dataType:'Bool', varType:'Var',    comment:'Cylinder state'},
  {id:'cyl_hmiMan', name:'HmiManBtn',dataType:'Bool', varType:'Var',    comment:'HMI manual button'},
];

const GVT_UNIT_SIGNALS: VuiDeviceSignal[] = [
  {id:'originBaseAddr', name:'originBaseAddr', dataType:'Word', varType:'Var', path:'originBaseAddr'},
  {id:'autoBaseAddr',   name:'autoBaseAddr',   dataType:'Word', varType:'Var', path:'autoBaseAddr'},
  {id:'flagOrigin',     name:'flagOrigin',     dataType:'Bool', varType:'Var', path:'flags.flagOrigin'},
  {id:'flagAuto',       name:'flagAuto',       dataType:'Bool', varType:'Var', path:'flags.flagAuto'},
  {id:'flagManual',     name:'flagManual',     dataType:'Bool', varType:'Var', path:'flags.flagManual'},
  {id:'flagError',      name:'flagError',      dataType:'Bool', varType:'Var', path:'flags.flagError'},
  {id:'btnStart',       name:'btnStart',       dataType:'Bool', varType:'Input', path:'io.btnStart'},
  {id:'hmiStop',        name:'hmiStop',        dataType:'Bool', varType:'Input', path:'io.hmiStop'},
  {id:'btnReset',       name:'btnReset',       dataType:'Bool', varType:'Input', path:'io.btnReset'},
  {id:'eStop',          name:'eStop',          dataType:'Bool', varType:'Input', path:'io.eStop'},
  {id:'outHomed',       name:'outHomed',       dataType:'Bool', varType:'Output', path:'io.outHomed'},
];

// Danh sách kiểu primitive phổ thông (bao gồm kiểu Robot POS & TOOL)
const GVT_PRIMITIVE_TYPES = ['BOOL','BOOL','INT','DINT','UINT','UDINT','WORD','DWORD','BYTE','REAL','LREAL','STRING','TIME','POS','TOOL'].filter(function(value, index, list) { return list.indexOf(value) === index; });

function gvtGetEntries(): VuiVarEntry[] {
  return varsGetApi().gvtGetEntries(varsGetContext());
}

function gvtGetUnitAddr(cfg: VuiUnitConfig | null | undefined, path: string): string {
  return varsGetApi().gvtGetUnitAddr(cfg, path);
}

function gvtSetUnitAddr(cfg: VuiUnitConfig, path: string, value: string): void {
  return varsGetApi().gvtSetUnitAddr(cfg, path, value);
}

function gvtGetUnitSigList(): VuiDeviceSignal[] {
  return varsGetApi().gvtGetUnitSigList(varsGetContext());
}

function gvtGetSigList(v: VuiProjectVariable): VuiDeviceSignal[] {
  return varsGetApi().gvtGetSigList(varsGetContext(), v);
}

function gvtGetExcelSignalAddress(v: VuiProjectVariable | null | undefined, sig: VuiDeviceSignal | null | undefined): string {
  return varsGetApi().gvtGetExcelSignalAddress(v, sig);
}

//  Compatibility: getVars() dng bi actions.js / updateVarDatalist 

function gvtSetSignalAddress(entry: VuiVarEntry, sig: VuiDeviceSignal, value: string): boolean {
  if (!entry || !sig) return false;
  const sigKey = sig.name || sig.id;
  if (!sigKey) return false;
  if((entry.source === 'imported' || entry.source === 'user') && project.variables && entry.bucket && project.variables[entry.bucket] && (project.variables[entry.bucket] as VuiProjectVariable[])[entry.key as number]){
    const rec = (project.variables[entry.bucket] as VuiProjectVariable[])[entry.key as number];
    if(!rec.signalAddresses) rec.signalAddresses={};
    rec.signalAddresses[sigKey]=value;
  } else if(entry.source === 'excel' && project.excelVars[entry.key as number]){
    if(!project.excelVars[entry.key as number].signalAddresses) project.excelVars[entry.key as number].signalAddresses={};
    project.excelVars[entry.key as number].signalAddresses![sigKey]=value;
  } else if(entry.source === 'unit' && project.unitConfig && project.unitConfig[entry.key as string]) {
    const cfg = project.unitConfig[entry.key as string];
    if (!cfg.signalAddresses) cfg.signalAddresses = {};
    cfg.signalAddresses[sigKey] = value;
  } else {
    return false;
  }
  return true;
}

function gvtFlushFocusedAddressInput(): void {
  const active = document.activeElement as (HTMLElement & { dispatchEvent(e: Event): boolean }) | null;
  if (active && typeof active.dispatchEvent === 'function' && active.classList
      && (active.classList.contains('vt-sig-addr') || active.classList.contains('addr'))) {
    active.dispatchEvent(new Event('input', { bubbles: true }));
  }
  gvtFlushPendingSave();
}

// Typing in an address cell updates the project at once but writes storage after a pause:
// serializing the whole project on every keystroke lagged with many variables.
let gvtSaveTimer: number | undefined;

function gvtScheduleSave(): void {
  if (gvtSaveTimer !== undefined) clearTimeout(gvtSaveTimer);
  gvtSaveTimer = window.setTimeout(function() { gvtSaveTimer = undefined; saveProject(); }, 300);
}

function gvtFlushPendingSave(): void {
  if (gvtSaveTimer === undefined) return;
  clearTimeout(gvtSaveTimer);
  gvtSaveTimer = undefined;
  saveProject();
}

window.addEventListener('beforeunload', gvtFlushPendingSave);

function getVars(): VuiProjectVariable[] {
  return varsGetApi().getVars(varsGetContext());
}

// Struct / Device names offered in the Type column; computed once per table render.
function gvtTypeStructOptions(): string[] {
  const structDevices = (project.devices || []).map(function(d) { return d.name; });
  const structOptions = structDevices.length
    ? structDevices
    : ['Cylinder', 'Unit Station', 'Struct Data'];
  const flowStructType = project.sharedFlowStruct && project.sharedFlowStruct.enabled !== false
    ? (project.sharedFlowStruct.structTypeName || 'UDT_FlowData')
    : '';
  if (flowStructType && !structOptions.includes(flowStructType)) structOptions.push(flowStructType);
  return structOptions;
}

// <select> HTML for the Type column (primitive + struct/device). Changes are handled in gvtBindTableEvents.
function gvtTypeSelectHtml(structOptions: string[], v: VuiProjectVariable): string {
  const currentFormat = v.format || v.dataType || 'BOOL';
  const upper = currentFormat.toUpperCase();
  const isPrimitive = GVT_PRIMITIVE_TYPES.includes(upper);
  const structSelected = structOptions.includes(currentFormat);
  const html = ['<select class="vt-cell gvt-type-select" title="' + esc2(currentFormat) + '"' + (gvtRowLocked(v) ? ' disabled' : '') + '><optgroup label="Primitive">'];
  GVT_PRIMITIVE_TYPES.forEach(function(t) {
    html.push('<option value="' + t + '"' + (!structSelected && t === upper ? ' selected' : '') + '>' + t + '</option>');
  });
  html.push('</optgroup><optgroup label="Struct / Device">');
  structOptions.forEach(function(t) {
    html.push('<option value="' + esc2(t) + '"' + (t === currentFormat ? ' selected' : '') + '>' + esc2(t) + '</option>');
  });
  // A struct type that is no longer in the list still shows as selected.
  if (!isPrimitive && !structSelected) html.push('<option value="' + esc2(currentFormat) + '" selected>' + esc2(currentFormat) + '</option>');
  html.push('</optgroup></select>');
  return html.join('');
}


function gvtEnsurePlcBlocks(): VuiPlcBlock[] {
  if (!Array.isArray(project.blocks)) project.blocks = [];
  return project.blocks;
}

function gvtBlockIdFromName(name: string): string {
  const base = String(name || 'DB_Block').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'block';
  let id = 'plc-block-' + base;
  const blocks = gvtEnsurePlcBlocks();
  let index = 2;
  while (blocks.some(function(block) { return block.id === id; })) id = 'plc-block-' + base + '-' + (index++);
  return id;
}

function gvtVariableEntriesForBlocks(): VuiVarEntry[] {
  return gvtGetEntries().filter(function(entry) { return entry.source === 'imported' || entry.source === 'user' || entry.source === 'excel'; });
}

function gvtSyncPlcBlockMemberIds(): void {
  const blocks = gvtEnsurePlcBlocks();
  blocks.forEach(function(block) { block.memberVarIds = []; });
  gvtVariableEntriesForBlocks().forEach(function(entry) {
    const variable = entry.data as VuiProjectVariable;
    if (!variable || !variable.blockId) return;
    const block = blocks.find(function(item) { return item.id === variable.blockId; });
    if (!block) return;
    if (!block.memberVarIds) block.memberVarIds = [];
    const variableId = variable.id || (entry.source + '-' + entry.key);
    if (block.memberVarIds.indexOf(variableId) < 0) block.memberVarIds.push(variableId);
  });
}

function gvtBlockOptionsHtml(selectedBlockId: string): string {
  const options = ['<option value="">(Address mapped / no block)</option>'];
  gvtEnsurePlcBlocks().forEach(function(block) {
    options.push('<option value="' + esc2(block.id) + '" ' + (block.id === selectedBlockId ? 'selected' : '') + '>' + esc2(block.kind || 'DB') + ' ? ' + esc2(block.name || block.id) + '</option>');
  });
  return options.join('');
}

function gvtAddPlcBlockFromModal(): void {
  const name = ((document.getElementById('gvt-block-name') as HTMLInputElement | null)?.value || '').trim();
  const kind = ((document.getElementById('gvt-block-kind') as HTMLSelectElement | null)?.value || 'DB').trim() || 'DB';
  const comment = ((document.getElementById('gvt-block-comment') as HTMLInputElement | null)?.value || '').trim();
  if (!name) { toast('PLC block name is required'); return; }
  const blocks = gvtEnsurePlcBlocks();
  if (blocks.some(function(block) { return String(block.name || '').toLowerCase() === name.toLowerCase(); })) { toast('PLC block name already exists'); return; }
  blocks.push({ id: gvtBlockIdFromName(name), name, kind, comment, memberVarIds: [] });
  gvtSyncPlcBlockMemberIds();
  saveProject();
  gvtRenderPlcBlockManager();
}

function gvtUpdatePlcBlock(blockId: string, field: string, value: string): void {
  const block = gvtEnsurePlcBlocks().find(function(item) { return item.id === blockId; });
  if (!block) return;
  if (field === 'name') block.name = value;
  else if (field === 'kind') block.kind = value;
  else if (field === 'comment') block.comment = value;
  gvtSyncPlcBlockMemberIds();
  saveProject();
}

async function gvtDeletePlcBlock(blockId: string): Promise<void> {
  const blocks = gvtEnsurePlcBlocks();
  const idx = blocks.findIndex(function(block) { return block.id === blockId; });
  if (idx < 0) return;
  const block = blocks[idx];
  const blockName = block.name || block.id;
  if (!(await confirmDialog('Delete PLC block', 'Delete PLC block "' + blockName + '"? Variables assigned to it will become address-mapped.', 'Delete', true))) return;
  runUndoableProjectChange('Deleted PLC block "' + blockName + '"', function() {
    // Re-resolve: the list may have changed while the dialog was open.
    const liveBlocks = gvtEnsurePlcBlocks();
    const liveIdx = liveBlocks.findIndex(function(b) { return b.id === blockId; });
    if (liveIdx < 0) return false;
    liveBlocks.splice(liveIdx, 1);
    gvtVariableEntriesForBlocks().forEach(function(entry) {
      const variable = entry.data as VuiProjectVariable;
      if (variable && variable.blockId === blockId) {
        variable.blockId = '';
        variable.declarationMode = 'AddressMapped';
      }
    });
    saveProject();
    renderGlobalVarTable();
    gvtRenderPlcBlockManager();
    return true;
  });
}

function gvtAssignVariableBlock(source: string, key: string, blockId: string): void {
  const hit = gvtResolveEntry(source, key);
  if (!hit.item) return;
  hit.item.blockId = blockId || '';
  hit.item.declarationMode = blockId ? 'SymbolicBlock' : 'AddressMapped';
  gvtSyncPlcBlockMemberIds();
  saveProject();
  renderGlobalVarTable();
  gvtRenderPlcBlockManager();
}

function gvtRenderPlcBlockManager(): void {
  const body = document.getElementById('gvt-block-manager-body');
  if (!body) return;
  const blocks = gvtEnsurePlcBlocks();
  gvtSyncPlcBlockMemberIds();
  const blockRows = blocks.length ? blocks.map(function(block) {
    const count = gvtVariableEntriesForBlocks().filter(function(entry) { return (entry.data as VuiProjectVariable).blockId === block.id; }).length;
    const udtNote = String(block.kind || '').toUpperCase() === 'UDT' ? '<span class="pb-note-amber">manual import only</span>' : '<span class="pb-note-cyan">pushable DB</span>';
    return '<tr>'
      + '<td><input value="' + esc2(block.name || '') + '" onchange="gvtUpdatePlcBlock(\'' + esc2(block.id) + '\',\'name\',this.value)" class="pb-input pb-w-full"></td>'
      + '<td><select onchange="gvtUpdatePlcBlock(\'' + esc2(block.id) + '\',\'kind\',this.value)" class="pb-input"><option value="DB" ' + (String(block.kind).toUpperCase()==='DB'?'selected':'') + '>DB</option><option value="UDT" ' + (String(block.kind).toUpperCase()==='UDT'?'selected':'') + '>UDT</option></select></td>'
      + '<td class="pb-count">' + count + ' vars<br>' + udtNote + '</td>'
      + '<td><input value="' + esc2(block.comment || '') + '" onchange="gvtUpdatePlcBlock(\'' + esc2(block.id) + '\',\'comment\',this.value)" class="pb-input pb-w-full pb-muted"></td>'
      + '<td><button class="btn r btn-sm" onclick="gvtDeletePlcBlock(\'' + esc2(block.id) + '\')">Delete</button></td>'
      + '</tr>';
  }).join('') : '<tr><td colspan="5" class="pb-empty">No PLC blocks yet.</td></tr>';

  const variableRows = gvtVariableEntriesForBlocks().map(function(entry) {
    const variable = entry.data as VuiProjectVariable;
    const key = String(entry.key).replace(/'/g, '&#39;');
    return '<tr>'
      + '<td class="pb-cell-label">' + esc2(variable.label || '') + '</td>'
      + '<td class="pb-cell-type">' + esc2(variable.format || variable.dataType || '') + '</td>'
      + '<td><select onchange="gvtAssignVariableBlock(\'' + esc2(entry.source) + '\',\'' + key + '\',this.value)" class="pb-input pb-w-full">' + gvtBlockOptionsHtml(variable.blockId || '') + '</select></td>'
      + '<td class="pb-cell-mode' + (variable.declarationMode === 'SymbolicBlock' ? ' on' : '') + '">' + esc2(variable.declarationMode || 'AddressMapped') + '</td>'
      + '</tr>';
  }).join('');

  body.innerHTML = '<div class="pb-grid">'
    + '<div class="pb-col"><div class="pb-col-title">BLOCKS</div>'
    + '<div class="pb-add-row"><input id="gvt-block-name" placeholder="DB_Motor" class="pb-input"><select id="gvt-block-kind" class="pb-input"><option value="DB">DB</option><option value="UDT">UDT</option></select><input id="gvt-block-comment" placeholder="Comment" class="pb-input pb-muted"><button class="btn" onclick="gvtAddPlcBlockFromModal()">Add</button></div>'
    + '<div class="pb-scroll pb-scroll-360"><table class="vt-table table-full"><thead><tr><th>Name</th><th>Kind</th><th>Status</th><th>Comment</th><th></th></tr></thead><tbody>' + blockRows + '</tbody></table></div></div>'
    + '<div class="pb-col"><div class="pb-col-title">VARIABLE ASSIGNMENT</div>'
    + '<div class="pb-help">Assigning a variable to a block sets declarationMode=SymbolicBlock and blockId. Clearing it restores AddressMapped.</div>'
    + '<div class="pb-scroll pb-scroll-410"><table class="vt-table table-full"><thead><tr><th>Variable</th><th>Type</th><th>Block</th><th>Mode</th></tr></thead><tbody>' + (variableRows || '<tr><td colspan="4" class="pb-empty">No variables.</td></tr>') + '</tbody></table></div></div>'
    + '</div>';
}

function gvtOpenPlcBlockManager(): void {
  if (typeof ensureProjectVariables === 'function') ensureProjectVariables();
  gvtEnsurePlcBlocks();
  const existing = document.getElementById('modal-plc-blocks');
  if (existing) existing.remove();
  const el = document.createElement('div');
  el.id = 'modal-plc-blocks';
  el.className = 'modal-bg show';
  el.innerHTML = '<div class="modal dlg-modal pb-modal">'
    + '<div class="dlg-head"><span class="pb-title">PLC BLOCK MANAGER</span><span class="pb-sub">DB can be pushed via bridge; UDT generates XML for manual import.</span><span class="dlg-spacer"></span><button class="btn pb-close" onclick="closeModal(\'modal-plc-blocks\')">X</button></div>'
    + '<div id="gvt-block-manager-body" class="pb-body"></div>'
    + '<div class="dlg-foot"><button class="btn a" onclick="gvtSyncPlcBlockMemberIds(); saveProject(); renderGlobalVarTable(); closeModal(\'modal-plc-blocks\')">Done</button></div>'
    + '</div>';
  document.body.appendChild(el);
  gvtRenderPlcBlockManager();
}

// What each data row of the variable table stands for; indexed by the row's data-gvt attribute.
interface GvtRowMeta {
  kind: 'head' | 'sig' | 'nest';
  entry: VuiVarEntry;
  v: VuiProjectVariable;
  hasSigs?: boolean;
  isExpanded?: boolean;
  sig?: VuiDeviceSignal;
  path?: string;
  isCollapsed?: boolean;
}
let gvtRowMeta: GvtRowMeta[] = [];

// Builds the whole table as one HTML string (one parse) and handles row events by delegation on the tbody:
// building thousands of rows node by node, each with its own listeners, lagged on large projects.
function renderGlobalVarTable(): void {
  const tbody = document.getElementById('gvt-tbody');
  if(!tbody) return;
  gvtBindTableEvents(tbody);
  // Diagrams can be added/renamed anywhere, so bring ST_<FlowName> variables up to date before showing them.
  if (typeof syncFlowStructVariables === 'function' && syncFlowStructVariables()) saveProject();
  const entries = gvtGetEntries();
  const filter = ((document.getElementById('gvt-search') as HTMLInputElement | null)?.value||'').toLowerCase();
  const filtered = entries.filter(v=>
    !filter ||
    (v.label||'').toLowerCase().includes(filter) ||
    (v.format||'').toLowerCase().includes(filter)
  );

  const cnt = document.getElementById('gvt-count');
  if(cnt) cnt.textContent = entries.length+' item'+(entries.length!==1?'s':'');

  gvtRowMeta = [];
  if(filtered.length===0){
    gvtVirt.active = false;
    tbody.innerHTML = `<tr><td colspan="4" class="vt-empty">${entries.length===0
      ?'Change the filter or import a CSV/Excel file'
      :'No match for filter'}</td></tr>`;
    return;
  }

  const sigCache = new Map<string, VuiDeviceSignal[]>();
  let unitSigs: VuiDeviceSignal[] | null = null;
  const structOptions = gvtTypeStructOptions();
  // One HTML string per <tr>, plus its kind (for the row-height estimate used by virtual scrolling).
  const html: string[] = [];
  const kinds: GvtRowKind[] = [];
  let lastGroup = '';
  filtered.forEach(function(entry){
    const v = entry.data as VuiProjectVariable;
    // Variables that come from a linked workbook are shown read-only.
    const ro = gvtRowLocked(v) ? ' readonly' : '';
    const sigList = entry.source === 'unit'
      ? (unitSigs || (unitSigs = gvtGetUnitSigList()))
      : varsGetApi().gvtGetSigList(varsGetContext(), v, sigCache);
    const isExpanded = v._sigExpanded !== false;
    const groupName = (entry.bucket || entry.source) === 'user' ? 'User Variables' : 'Imported / Unit Devices';
    if(groupName !== lastGroup) {
      html.push(`<tr><td colspan="4" class="gvt-group">${groupName}</td></tr>`);
      kinds.push('group');
      lastGroup = groupName;
    }

    //  Device header row: delete | label | type | expand toggle, or the address for a primitive
    const rowIdx = gvtRowMeta.push({ kind: 'head', entry, v, hasSigs: sigList.length > 0, isExpanded }) - 1;
    const togCell = sigList.length
      ? `<td class="gvt-tog"><span class="gvt-tog-inner"> <span>${isExpanded?'▼':'▶'}</span> <span class="gvt-tog-count">${sigList.length} address${sigList.length!==1?'es':''}</span> </span></td>`
      : `<td class="gvt-tog"><input type="text" class="vt-cell addr" value="${esc2(v.address || '')}" placeholder="%MX0.0"${ro}></td>`;
    html.push(`<tr class="${sigList.length ? 'vt-dev-instance' : ''}" data-gvt="${rowIdx}">`
      + `<td class="vt-rownum"><button onclick="gvtDeleteVar('${entry.source}', '${String(entry.key).replace(/'/g, '\\&#39;')}')" title="Delete" class="gvt-del-btn${ro ? ' is-hidden' : ''}">X</button></td>`
      + `<td><input class="vt-cell lbl" value="${esc2(v.label||'')}" onchange="gvtEditVar('${entry.source}','${entry.key}','label',this.value)"${ro}></td>`
      + `<td>${gvtTypeSelectHtml(structOptions, v)}</td>`
      + togCell
      + '</tr>');
    kinds.push('head');

    //  Signal sub-rows (editable)
    if(isExpanded && sigList.length>0){
      const collapsed = v._nestCollapsed || {};
      const emittedGroups: Record<string, boolean> = {};
      sigList.forEach(function(sig){
        const parts = String(sig.name || sig.id || '').split('.');
        // Emit a foldable row for each nested member path the first time it appears; skip leaves under a collapsed one.
        let hidden = false;
        for (let depth = 0; depth < parts.length - 1 && !hidden; depth++) {
          const path = parts.slice(0, depth + 1).join('.');
          if (!emittedGroups[path]) {
            emittedGroups[path] = true;
            html.push(gvtNestGroupRowHtml(entry, v, path, depth, !!collapsed[path], sigList));
            kinds.push('nest');
          }
          if (collapsed[path]) hidden = true;
        }
        if (hidden) return;
        const depth = parts.length - 1;
        const vc=({Input:'vt-input',Output:'vt-output',Var:'vt-var'} as Record<string,string>)[sig.varType||'']||'vt-var';
        const vs=({Input:'IN',Output:'OUT',Var:'VAR'} as Record<string,string>)[sig.varType||'']||'VAR';
        const tc=({Bool:'sig-bool',Int:'sig-int',DInt:'sig-int',UInt:'sig-int',UDInt:'sig-int',Real:'sig-real',LReal:'sig-real',Word:'sig-word',DWord:'sig-word',Byte:'sig-word',String:'sig-word',Time:'sig-word'} as Record<string,string>)[sig.dataType||'Bool']||'sig-bool';
        const addr = entry.source === 'unit' ? gvtGetUnitAddr(v as unknown as VuiUnitConfig, sig.path!) : gvtGetExcelSignalAddress(v, sig);
        const placeholder = sig.varType==='Input'?'MR':sig.varType==='Output'?'LR':'MR';
        const sigIdx = gvtRowMeta.push({ kind: 'sig', entry, v, sig }) - 1;
        html.push(`<tr class="vt-dev-signal-row" data-gvt="${sigIdx}">`
          + '<td><div class="vt-sig-num"></div></td>'
          + `<td><div class="vt-sig-label" style="padding-left:${6 + depth * 14}px"> <span class="vt-sig-indent"></span> `
          + `<span class="vt-sig-name" title="${esc2(v.label||'?')}.${esc2(sig.name)}">${depth ? esc2(parts[depth]) : esc2(v.label||'?') + '.' + esc2(sig.name)}</span> </div></td>`
          + `<td><span class="sdcol-type ${tc}">${esc2(sig.dataType||'Bool')}</span> <span class="sdcol-io ${vc} gvt-sig-io">${vs}</span></td>`
          + `<td><input type="text" class="vt-cell addr vt-sig-addr" value="${esc2(addr || '')}" placeholder="${placeholder}"${ro}></td>`
          + '</tr>');
        kinds.push('sig');
      });
    }
  });
  gvtVirtualRender(tbody, html, kinds);
}

// ── Virtual scrolling ─────────────────────────────────────────
// Layout, not JS, is the cost of a big table (~1 s for 6000 rows), so large tables keep only the rows
// near the viewport in the DOM, between two spacer rows that hold the full scroll height.
type GvtRowKind = 'group' | 'head' | 'sig' | 'nest';
const GVT_VIRTUAL_MIN_ROWS = 300;
const GVT_VIRTUAL_BUFFER_PX = 800;
// Row heights by kind; first guesses are replaced by measured heights after each window render.
const gvtKindHeight: Record<GvtRowKind, number> = { group: 32, head: 39, sig: 40, nest: 40 };
const gvtVirt = {
  active: false,
  rows: [] as string[],
  kinds: [] as GvtRowKind[],
  offsets: [0] as number[], // offsets[i] = top of row i; offsets[n] = total height
  start: 0,
  end: 0,
  frame: 0
};

function gvtVirtualRender(tbody: HTMLElement, rows: string[], kinds: GvtRowKind[]): void {
  gvtVirt.rows = rows;
  gvtVirt.kinds = kinds;
  gvtVirt.active = rows.length > GVT_VIRTUAL_MIN_ROWS;
  if (!gvtVirt.active) {
    tbody.innerHTML = rows.join('');
    return;
  }
  gvtVirtComputeOffsets();
  gvtVirtUpdate(tbody, true);
}

function gvtVirtComputeOffsets(): void {
  const kinds = gvtVirt.kinds;
  const offsets = new Array<number>(kinds.length + 1);
  offsets[0] = 0;
  for (let i = 0; i < kinds.length; i++) offsets[i + 1] = offsets[i] + gvtKindHeight[kinds[i]];
  gvtVirt.offsets = offsets;
}

// Index of the row that contains height y (clamped to the last row).
function gvtVirtIndexAt(y: number): number {
  const offsets = gvtVirt.offsets;
  let lo = 0, hi = offsets.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= y) lo = mid; else hi = mid - 1;
  }
  return Math.max(0, lo);
}

function gvtVirtRowsHtml(from: number, to: number): string {
  const out: string[] = [];
  for (let i = from; i < to; i++) out.push(gvtVirt.rows[i].replace('<tr', '<tr data-r="' + i + '"'));
  return out.join('');
}

function gvtVirtSpacerHtml(which: string, height: number): string {
  return '<tr class="gvt-spacer" data-spacer="' + which + '"><td colspan="4" style="padding:0;border:0;height:' + height + 'px"></td></tr>';
}

function gvtVirtUpdate(tbody: HTMLElement, force: boolean, learnHeights: boolean = true): void {
  const n = gvtVirt.rows.length;
  const offsets = gvtVirt.offsets;
  const total = offsets[n];
  const scroller = tbody.closest('.panel-scroll') as HTMLElement | null;
  // A hidden panel has no height yet; fill a window's worth so the first paint is not blank.
  const viewH = (scroller && scroller.clientHeight) || window.innerHeight;
  const rel = scroller ? scroller.getBoundingClientRect().top - tbody.getBoundingClientRect().top : 0;
  const top = Math.max(0, Math.min(rel, total - viewH));
  const bottom = top + viewH;
  if (!force && gvtVirt.end > gvtVirt.start
      && offsets[gvtVirt.start] <= Math.max(0, top - 200) && offsets[gvtVirt.end] >= Math.min(total, bottom + 200)) return;

  const ns = gvtVirtIndexAt(Math.max(0, top - GVT_VIRTUAL_BUFFER_PX));
  const ne = Math.min(n, gvtVirtIndexAt(bottom + GVT_VIRTUAL_BUFFER_PX) + 1);
  const topSpacer = tbody.querySelector('tr[data-spacer="top"]') as HTMLElement | null;
  const bottomSpacer = tbody.querySelector('tr[data-spacer="bottom"]') as HTMLElement | null;
  if (force || !topSpacer || !bottomSpacer || ne <= gvtVirt.start || ns >= gvtVirt.end) {
    tbody.innerHTML = gvtVirtSpacerHtml('top', offsets[ns]) + gvtVirtRowsHtml(ns, ne) + gvtVirtSpacerHtml('bottom', total - offsets[ne]);
  } else {
    // Patch the edges only, so the row being edited keeps its focus while the list scrolls.
    let row = topSpacer.nextElementSibling;
    while (row && row !== bottomSpacer) {
      const next = row.nextElementSibling;
      const idx = Number(row.getAttribute('data-r'));
      if (idx < ns || idx >= ne) row.remove();
      row = next;
    }
    if (ns < gvtVirt.start) topSpacer.insertAdjacentHTML('afterend', gvtVirtRowsHtml(ns, Math.min(gvtVirt.start, ne)));
    if (ne > gvtVirt.end) bottomSpacer.insertAdjacentHTML('beforebegin', gvtVirtRowsHtml(Math.max(gvtVirt.end, ns), ne));
  }
  gvtVirt.start = ns;
  gvtVirt.end = ne;
  const heightsChanged = learnHeights && gvtVirtLearnHeights(tbody);
  gvtVirtSetSpacers(tbody);
  // Measured heights moved the offsets: re-check the window once.
  if (heightsChanged) gvtVirtUpdate(tbody, false, false);
}

// Replaces the height guesses with what the rendered rows measure; true when any height changed.
// Measures the pitch (top of the row to top of the next one) so table border-spacing is included,
// and keeps fractions so the estimate does not drift over thousands of rows.
function gvtVirtLearnHeights(tbody: HTMLElement): boolean {
  const seen: Partial<Record<GvtRowKind, boolean>> = {};
  let changed = false;
  const rows = tbody.querySelectorAll('tr[data-r]');
  for (let i = 0; i + 1 < rows.length; i++) {
    const kind = gvtVirt.kinds[Number(rows[i].getAttribute('data-r'))];
    if (!kind || seen[kind]) continue;
    seen[kind] = true;
    const h = rows[i + 1].getBoundingClientRect().top - rows[i].getBoundingClientRect().top;
    if (h > 0 && Math.abs(h - gvtKindHeight[kind]) > 0.01) { gvtKindHeight[kind] = h; changed = true; }
  }
  if (changed) gvtVirtComputeOffsets();
  return changed;
}

function gvtVirtSetSpacers(tbody: HTMLElement): void {
  const offsets = gvtVirt.offsets;
  const topCell = tbody.querySelector('tr[data-spacer="top"] > td') as HTMLElement | null;
  const bottomCell = tbody.querySelector('tr[data-spacer="bottom"] > td') as HTMLElement | null;
  if (topCell) topCell.style.height = offsets[gvtVirt.start] + 'px';
  if (bottomCell) bottomCell.style.height = (offsets[offsets.length - 1] - offsets[gvtVirt.end]) + 'px';
}

function gvtVirtSchedule(tbody: HTMLElement): void {
  if (!gvtVirt.active || gvtVirt.frame) return;
  gvtVirt.frame = requestAnimationFrame(function() {
    gvtVirt.frame = 0;
    if (gvtVirt.active) gvtVirtUpdate(tbody, false);
  });
}

function gvtRowMetaFor(tbody: HTMLElement, target: EventTarget | null): GvtRowMeta | null {
  const el = target as HTMLElement | null;
  const tr = el && el.closest ? el.closest('tr[data-gvt]') as HTMLElement | null : null;
  // A handler earlier in the dispatch may have re-rendered the table; its old rows no longer map to gvtRowMeta.
  if (!tr || !tbody.contains(tr)) return null;
  return gvtRowMeta[Number(tr.dataset.gvt)] || null;
}

function gvtCancelPendingSave(): void {
  if (gvtSaveTimer !== undefined) { clearTimeout(gvtSaveTimer); gvtSaveTimer = undefined; }
}

function gvtBindTableEvents(tbody: HTMLElement): void {
  if (tbody.dataset.gvtBound) return;
  tbody.dataset.gvtBound = '1';

  const scroller = tbody.closest('.panel-scroll') as HTMLElement | null;
  if (scroller) {
    scroller.addEventListener('scroll', function() { gvtVirtSchedule(tbody); }, { passive: true });
    // Also covers the panel being shown again or the window being resized.
    if (typeof ResizeObserver === 'function') new ResizeObserver(function() { gvtVirtSchedule(tbody); }).observe(scroller);
  }

  tbody.addEventListener('click', function(ev) {
    const meta = gvtRowMetaFor(tbody, ev.target);
    if (!meta) return;
    if (meta.kind === 'nest') {
      const rec = gvtStoredRecord(meta.entry);
      if (!rec) return;
      const map = rec._nestCollapsed || (rec._nestCollapsed = {});
      if (meta.isCollapsed) delete map[meta.path!]; else map[meta.path!] = true;
      saveProject(); renderGlobalVarTable();
    } else if (meta.kind === 'head' && meta.hasSigs && (ev.target as HTMLElement).closest('td.gvt-tog')) {
      const rec = gvtStoredRecord(meta.entry);
      if (!rec) return;
      rec._sigExpanded = !meta.isExpanded;
      saveProject(); renderGlobalVarTable();
    }
  });

  tbody.addEventListener('input', function(ev) {
    const input = ev.target as HTMLInputElement;
    if (!input.classList || !input.classList.contains('addr')) return;
    const meta = gvtRowMetaFor(tbody, input);
    if (!meta) return;
    // Keep keystrokes from triggering handlers outside the table.
    ev.stopPropagation();
    if (gvtRowLocked(meta.v)) return;
    if (meta.kind === 'sig') {
      if (gvtSetSignalAddress(meta.entry, meta.sig!, input.value)) gvtScheduleSave();
    } else if (meta.kind === 'head') {
      const hit = gvtResolveEntry(meta.entry.source, String(meta.entry.key));
      if (hit.item) { hit.item.address = input.value; gvtScheduleSave(); }
    }
  });

  tbody.addEventListener('change', function(ev) {
    const el = ev.target as HTMLInputElement | HTMLSelectElement;
    if (!el.classList) return;
    const meta = gvtRowMetaFor(tbody, el);
    if (!meta) return;
    if (gvtRowLocked(meta.v)) { wbEditLocked('Variables'); renderGlobalVarTable(); return; }
    if (meta.kind === 'head' && el.classList.contains('gvt-type-select')) {
      gvtEditVar(meta.entry.source, String(meta.entry.key), 'format', el.value);
    } else if (meta.kind === 'head' && el.classList.contains('addr')) {
      gvtCancelPendingSave();
      gvtEditVar(meta.entry.source, String(meta.entry.key), 'address', el.value);
    } else if (meta.kind === 'sig' && el.classList.contains('vt-sig-addr')) {
      gvtCancelPendingSave();
      if (!gvtSetSignalAddress(meta.entry, meta.sig!, el.value)) return;
      saveProject();
      if(typeof updateVarDatalist==='function') updateVarDatalist();
    }
  });
}

// Debounced handler for the variable table's filter box.
let gvtSearchTimer: number | undefined;
function gvtOnSearchInput(): void {
  if (gvtSearchTimer !== undefined) clearTimeout(gvtSearchTimer);
  gvtSearchTimer = window.setTimeout(function() { gvtSearchTimer = undefined; renderGlobalVarTable(); }, 150);
}

// Writes a UI-only flag back onto the stored variable/unit record behind a table entry.
function gvtStoredRecord(entry: GrafcetStudioVars.VarEntry): VuiProjectVariable | null {
  if ((entry.source === 'imported' || entry.source === 'user') && project.variables && entry.bucket && project.variables[entry.bucket]) {
    return (project.variables[entry.bucket] as VuiProjectVariable[])[entry.key as number] || null;
  }
  if (entry.source === 'excel' && project.excelVars) return project.excelVars[entry.key as number] || null;
  if (entry.source === 'unit' && project.unitConfig) return (project.unitConfig[entry.key as string] as unknown as VuiProjectVariable) || null;
  return null;
}

function gvtNestGroupRowHtml(entry: GrafcetStudioVars.VarEntry, v: VuiProjectVariable, path: string, depth: number, isCollapsed: boolean, sigList: GrafcetStudioProject.DeviceSignal[]): string {
  const leafCount = sigList.filter(function(sig) { return String(sig.name || sig.id || '').indexOf(path + '.') === 0; }).length;
  const name = path.split('.').pop() || path;
  const rowIdx = gvtRowMeta.push({ kind: 'nest', entry, v, path, isCollapsed }) - 1;
  return `<tr class="vt-dev-signal-row gvt-nest-row" data-gvt="${rowIdx}"><td><div class="vt-sig-num"></div></td>`
    + `<td><div class="vt-sig-label" style="padding-left:${6 + depth * 14}px" title="${esc2(v.label||'?')}.${esc2(path)}">`
    + ` <span class="gvt-nest-caret">${isCollapsed ? '▶' : '▼'}</span> `
    + `<span class="vt-sig-name">${depth ? '' : esc2(v.label||'?') + '.'}${esc2(name)}</span> </div></td>`
    + '<td><span class="sdcol-type sig-word">STRUCT</span></td>'
    + `<td class="gvt-tog"><span class="gvt-tog-count">${leafCount} member${leafCount !== 1 ? 's' : ''}</span></td></tr>`;
}

// Expands or collapses every struct row, including nested members.
function gvtSetAllExpanded(expanded: boolean): void {
  gvtGetEntries().forEach(function(entry) {
    const rec = gvtStoredRecord(entry);
    if (!rec) return;
    rec._sigExpanded = expanded;
    if (expanded) delete rec._nestCollapsed;
    else {
      const sigList = entry.source === 'unit' ? gvtGetUnitSigList() : gvtGetSigList(entry.data as VuiProjectVariable);
      const map: Record<string, boolean> = {};
      sigList.forEach(function(sig) {
        const parts = String(sig.name || sig.id || '').split('.');
        for (let i = 1; i < parts.length; i++) map[parts.slice(0, i).join('.')] = true;
      });
      if (Object.keys(map).length) rec._nestCollapsed = map; else delete rec._nestCollapsed;
    }
  });
  saveProject();
  renderGlobalVarTable();
}

function gvtResolveEntry(source: string, key: string | number): GrafcetStudioVars.ResolveEntryResult {
  return varsGetApi().gvtResolveEntry(varsGetContext(), source, key);
}

/** True when the project is linked to a workbook and this variable comes from it. */
function gvtRowLocked(v: VuiProjectVariable | null | undefined): boolean {
  return typeof wbVariableLocked === 'function' && wbVariableLocked(v);
}

function gvtEditVar(source: string, key: string | number, field: string, value: unknown): void {
  if (gvtRowLocked(source === 'unit' ? null : gvtResolveEntry(source, key).item as VuiProjectVariable | null) || (source === 'unit' && gvtRowLocked(null))) {
    wbEditLocked('Variables');
    renderGlobalVarTable();
    return;
  }
  if (field === 'label') {
    value = String(value ?? '').trim();
    if (!isValidTagName(value)) {
      notifyError('Invalid variable name "' + value + '": use only ' + TAG_NAME_RULE + '.');
      renderGlobalVarTable();
      return;
    }
  }
  const hit = varsGetApi().gvtEditVar(varsGetContext(), source, key, field, value);
  if(!hit.item) return;
  saveProject();
  renderGlobalVarTable();
  if(typeof updateVarDatalist==='function') updateVarDatalist();
}
function gvtAddUserVar(): void {
  if (wbEditLocked('Variables')) return;
  if (typeof ensureProjectVariables === 'function') ensureProjectVariables();
  const label = 'UserVar_' + String(project.variables.user.length + 1).padStart(2, '0');
  const base: Partial<VuiProjectVariable> = { label: label, format: 'BOOL', dataType: 'BOOL', address: '', comment: '', source: 'manual' };
  project.variables.user.push(typeof normalizeVariableRecord === 'function' ? normalizeVariableRecord(base, 'user') : base as VuiProjectVariable);
  saveProject();
  renderGlobalVarTable();
  toast('Added user variable');
}

// Single-row deletes skip the confirm dialog: the toast offers Undo instead.
function gvtDeleteVar(source: string, key: string | number): void {
  if (gvtRowLocked(source === 'unit' ? null : gvtResolveEntry(source, key).item as VuiProjectVariable | null) || (source === 'unit' && gvtRowLocked(null))) {
    wbEditLocked('Variables');
    return;
  }
  if(source === 'imported' || source === 'user') {
    const hit = gvtResolveEntry(source, key);
    if(!hit.list || !hit.item) return;
    const list = hit.list, idx = hit.idx;
    runUndoableProjectChange('Deleted "'+(hit.item.label||'variable')+'"', function() {
      list.splice(idx,1);
      saveProject();
      renderGlobalVarTable();
      if(typeof updateVarDatalist==='function') updateVarDatalist();
    });
    return;
  }
  if(source === 'excel') {
    const idx = parseInt(String(key), 10);
    if(!project.excelVars||idx<0||idx>=project.excelVars.length) return;
    runUndoableProjectChange('Deleted "'+project.excelVars[idx].label+'"', function() {
      project.excelVars.splice(idx,1);
      saveProject();
      renderGlobalVarTable();
    });
  } else if(source === 'unit') {
    if(!project.unitConfig || !project.unitConfig[key as string]) return;
    runUndoableProjectChange('Deleted unit "'+(project.unitConfig[key as string].label||key)+'"', function() {
      delete project.unitConfig[key as string];
      saveProject();
      renderGlobalVarTable();
    });
  }
}


function gvtSafeFileName(name: string): string {
  return String(name || '').trim().replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'Project';
}

// Downloads one CSV per Struct Data type, plus one for unit stations, each in the layout Excel Import reads back.
function gvtExportVariablesCSV(): void {
  const parser = eiGetParserApi();
  const devices = project.devices || [];
  const byType = new Map<string, VuiProjectVariable[]>();
  const units: VuiUnitConfig[] = [];
  const primitives: VuiProjectVariable[] = [];
  const flowSource = GrafcetStudioStoreHelpers.FLOW_STRUCT_VAR_SOURCE;
  let skipped = 0;
  gvtGetEntries().forEach(function(entry) {
    if (entry.source === 'unit') { units.push(entry.data as VuiUnitConfig); return; }
    const variable = entry.data as VuiProjectVariable;
    const typeName = variable.format || variable.dataType || '';
    if (variable.source !== flowSource && !variable.signalAddresses && variable.kind !== 'struct'
        && !devices.some(function(device) { return device && device.name === typeName; })) {
      primitives.push(variable);
      return;
    }
    // Types outside Struct Data (e.g. the shared flow struct) have no import layout.
    if (!devices.some(function(device) { return device && device.name === typeName; }) || !parser.structLeafPaths(typeName, devices).length) {
      skipped++;
      return;
    }
    if (!byType.has(typeName)) byType.set(typeName, []);
    byType.get(typeName)!.push(variable);
  });

  const base = gvtSafeFileName(project.name);
  const files: Array<[string, string[][]]> = [];
  byType.forEach(function(variables, typeName) {
    files.push([base + '_Struct_' + gvtSafeFileName(typeName) + '.csv', parser.buildStructCSVRows(variables, typeName, devices)]);
  });
  if (units.length) files.push([base + '_UnitStation.csv', parser.buildUnitCSVRows(units, gvtGetUnitAddr)]);
  if (primitives.length) files.push([base + '_Variables.csv', parser.buildPrimitiveCSVRows(primitives)]);
  if (!files.length) { toast('No variables to export'); return; }

  files.forEach(function(file, index) { setTimeout(function() { downloadCSV(file[1], file[0]); }, index * 200); });
  toast('Exporting ' + files.length + ' CSV file' + (files.length !== 1 ? 's' : '')
    + (skipped ? ' · ' + skipped + ' variable' + (skipped !== 1 ? 's' : '') + ' without an import layout skipped' : ''));
}

// Deletes every variable and unit station. ST_<Flow> variables are kept: they belong to the shared flow struct.
async function gvtClearAllVariables(): Promise<void> {
  if (wbEditLocked('Variables')) return;
  const flowSource = GrafcetStudioStoreHelpers.FLOW_STRUCT_VAR_SOURCE;
  const vars = ensureProjectVariables();
  const varCount = vars.imported.length
    + vars.user.filter(function(v) { return !v || v.source !== flowSource; }).length
    + (project.excelVars || []).length;
  const unitCount = Object.keys(project.unitConfig || {}).length;
  if (!varCount && !unitCount) { toast('No variable data to clear'); return; }
  const message = 'Delete all ' + varCount + ' variable' + (varCount !== 1 ? 's' : '')
    + ' and ' + unitCount + ' unit station' + (unitCount !== 1 ? 's' : '') + '? ST_<Flow> variables are kept.';
  if (!(await confirmDialog('Clear variables', message, 'Delete all', true))) return;
  runUndoableProjectChange('Variable data cleared', function() {
    const live = ensureProjectVariables();
    live.imported = [];
    live.user = live.user.filter(function(v) { return !!v && v.source === flowSource; });
    project.excelVars = [];
    project.unitConfig = {};
    gvtSyncPlcBlockMemberIds();
    saveProject();
    renderGlobalVarTable();
    if (typeof updateVarDatalist === 'function') updateVarDatalist();
  });
}

// ─────────────────────────────────────────────
//  BOOT
// ─────────────────────────────────────────────
window.addEventListener('load', ()=>{
  document.body.classList.add('unified-vars');
  init();
  setTimeout(fitView, 200);
  // Linked variable workbook: read-only state, then compare the file with the last sync.
  if (typeof wbOnProjectLoaded === 'function') wbOnProjectLoaded();
});
document.getElementById('modal-input')!.addEventListener('keydown', e=>{ if((e as KeyboardEvent).key==='Enter') confirmRename(); });

// Unit modal enter
