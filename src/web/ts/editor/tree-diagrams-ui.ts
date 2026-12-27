"use strict";

type TdDiagramMeta = GrafcetStudioProject.DiagramMeta;
type TdOrchestratorConfig = GrafcetStudioProject.OrchestratorConfig;
type TdAddressMode = GrafcetStudioProject.AddressMode;
type TdBoolAddressMode = GrafcetStudioProject.BoolAddressMode;

declare function normalizeBoolAddressMode(mode: unknown): string;

interface TdAddressConfig {
  addressMode: string;
  boolAddressMode: string;
  baseMr: string;
  activeWord: string;
  completeWord: string;
  activeWordTag: string;
  completeWordTag: string;
}

interface TdCodePreviewSource {
  machine?: string;
  unit?: string;
  unitId?: string;
  mode?: string;
  controlState?: string;
  diagramType?: string;
  name?: string;
  addressMode?: string;
  activeWordTag?: string;
  activeWord?: string;
  completeWordTag?: string;
  completeWord?: string;
  baseMr?: string | number;
  boolAddressMode?: string;
}

// Diagram mode dot colors; shared with the codegen Scope list.
const DIAGRAM_MODE_COLORS: Record<string, string> = {Auto:'#39d353',Origin:'#f5a623',Manual:'#4fa3e3',Error:'#e35a4f',Drivers:'#a78bfa'};

function makeDiagItem(d: TdDiagramMeta): HTMLElement {
  const item = document.createElement('div');
  const excluded = d.excludeFromCodegen === true;
  item.className = 'tree-item' + (d.id===activeDiagramId?' active':'') + (excluded?' excluded':'');
  item.dataset.id = d.id; item.dataset.type = 'diagram';

  const modeColor = DIAGRAM_MODE_COLORS[d.mode]||'var(--text3)';
  const typeLbl = d.diagramType==='MacroStep'?'MS':'M';
  const typeColor = d.diagramType==='MacroStep'?'var(--blue)':'var(--amber)';
  // Diagrams from before names were kept unique: the Flows sheet cannot tell them apart.
  const sameName = treeGetApi().isDiagramNameTaken(project, d.name, d.id);

  item.innerHTML = `
    <span class="tree-item-mode-dot" style="background:${modeColor};box-shadow:0 0 5px ${modeColor};" title="${esc2(d.mode||'Program')}"></span>
    <span class="tree-item-name"${excluded?' title="Excluded from codegen"':''}>${esc2(d.name)}</span>
    ${sameName?'<span class="tree-item-dup" title="Another diagram has this name: the Flows sheet links flows by diagram name. Rename one of them.">same name</span>':''}
    <span class="tree-item-type-badge" style="border-color:${typeColor};color:${typeColor};">${typeLbl}</span>
    <div class="tree-item-actions">
      <button class="tree-item-btn" onclick="openDiagPropsPanel('${d.id}');event.stopPropagation()" title="Properties">⚙</button>
      <button class="tree-item-btn del" onclick="removeDiagram('${d.id}',event)" title="Delete">✕</button>
    </div>`;
  item.addEventListener('click', e=>{ if(!(e.target as HTMLElement).closest('.tree-item-btn')) openTab(d.id); });
  item.addEventListener('dblclick', ()=>openDiagPropsPanel(d.id));
  item.addEventListener('contextmenu', e=>{ e.preventDefault(); showTreeCtx(e, d.id, 'diagram'); });
  // Drag onto a unit or folder row to move the diagram there (tree organization only).
  item.draggable = true;
  item.addEventListener('dragstart', e=>{
    e.dataTransfer?.setData(TD_DRAG_MIME, d.id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    item.classList.add('dragging');
  });
  item.addEventListener('dragend', ()=>item.classList.remove('dragging'));
  return item;
}

// -- Unit management --
let unitModalMode: string | null = null; // 'add' | 'rename:{id}'

function addUnit(): void {
  unitModalMode = 'add';
  document.getElementById('modal-unit-title')!.textContent = 'ADD UNIT';
  (document.getElementById('modal-unit-name') as HTMLInputElement).value = treeGetApi().getNextUnitName(project);
  showModal('modal-unit');
  setTimeout(()=>(document.getElementById('modal-unit-name') as HTMLInputElement).select(),60);
}
function renameUnit(id: string): void {
  unitModalMode = 'rename:'+id;
  const u = (project.units||[]).find(x=>x.id===id);
  document.getElementById('modal-unit-title')!.textContent = 'RENAME UNIT';
  (document.getElementById('modal-unit-name') as HTMLInputElement).value = u?.name||'';
  showModal('modal-unit');
}
function confirmUnit(): void {
  const val = (document.getElementById('modal-unit-name') as HTMLInputElement).value.trim();
  if(!val) return;
  if(unitModalMode?.startsWith('structFolder:')){
    if(confirmStructFolderName(unitModalMode, val)) closeModal('modal-unit');
    return;
  }
  let result: GrafcetStudioTree.MutationResult<GrafcetStudioProject.Unit> | null = null;
  if(unitModalMode==='add'){
    result = treeGetApi().addUnit(treeGetContext(), val);
    if (!result.ok) { notifyError(result.message || 'Unable to add unit.'); return; }
    saveProject(); renderTree();
    toast('Unit added: '+val);
  } else if(unitModalMode?.startsWith('addFolder:')){
    const u = tdFindUnit(unitModalMode.split(':')[1]);
    if(!u) return;
    if((u.folders||[]).some(f=>f.name.toLowerCase()===val.toLowerCase())){ notifyError('Folder "'+val+'" already exists in this unit.'); return; }
    u.folders = (u.folders||[]).concat([{ id:'fld-'+Date.now()+'-'+Math.random().toString(36).slice(2,6), name:val, open:true }]);
    u.open = true;
    saveProject(); renderTree();
    toast('Folder added: '+val);
  } else if(unitModalMode?.startsWith('renameFolder:')){
    const parts = unitModalMode.split(':');
    const u = tdFindUnit(parts[1]);
    const f = u && (u.folders||[]).find(x=>x.id===parts[2]);
    if(!u || !f) return;
    if((u.folders||[]).some(x=>x.id!==f.id && x.name.toLowerCase()===val.toLowerCase())){ notifyError('Folder "'+val+'" already exists in this unit.'); return; }
    f.name = val;
    saveProject(); renderTree();
  } else if(unitModalMode?.startsWith('rename:')){
    const id=unitModalMode.split(':')[1];
    result = treeGetApi().renameUnit(treeGetContext(), id, val);
    if (!result.ok) { notifyError(result.message || 'Unable to rename unit.'); return; }
    saveProject(); renderTree();
  }
  closeModal('modal-unit');
}
async function removeUnit(id: string, e?: Event): Promise<void> {
  if(e) e.stopPropagation();
  if (flowEditBlocked()) return;
  const u=(project.units||[]).find(x=>x.id===id);
  const diagsIn=(project.diagrams||[]).filter(d=>d.unitId===id);
  const detail = diagsIn.length>0 ? ` ${diagsIn.length} diagram(s) will be unassigned.` : '';
  if(!(await confirmDialog('Delete unit', `Delete unit "${u?.name}"?${detail}`, 'Delete', true))) return;
  if (flowEditBlocked()) return; // connected while the question was open
  runUndoableProjectChange(`Deleted unit "${u?.name}"`, () => {
    const result = treeGetApi().removeUnit(treeGetContext(), id);
    if (!result.ok) { notifyError(result.message || 'Unable to delete unit.'); return false; }
    saveProject(); renderTree();
    return true;
  });
}
// -- Drag & drop of diagrams onto unit / folder rows --
const TD_DRAG_MIME = 'application/x-grafcet-diagram';

/** Makes a unit row (folderId empty = unit root) or a folder row accept dropped diagrams. */
function tdMakeDropTarget(head: HTMLElement, unitId: string, folderId: string): void {
  const accepts = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).indexOf(TD_DRAG_MIME) >= 0;
  head.addEventListener('dragover', e=>{
    if (!accepts(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    head.classList.add('drop-target');
  });
  head.addEventListener('dragleave', ()=>head.classList.remove('drop-target'));
  head.addEventListener('drop', e=>{
    head.classList.remove('drop-target');
    if (!accepts(e)) return;
    e.preventDefault();
    const id = e.dataTransfer!.getData(TD_DRAG_MIME);
    moveDiagramTo(id, unitId, folderId);
  });
}

function moveDiagramTo(diagramId: string, unitId: string, folderId: string): void {
  const d = project.diagrams.find(x=>x.id===diagramId);
  const u = tdFindUnit(unitId);
  if (!d || !u) return;
  if ((d.unitId||'') === unitId && (d.folderId||'') === (folderId||'')) return;
  // Another folder of the same unit is only tidying; another unit changes the flow.
  if ((d.unitId||'') !== unitId && flowEditBlocked()) return;
  const folderName = folderId ? (u.folders||[]).find(x=>x.id===folderId)?.name : '';
  runUndoableProjectChange('Moved "'+d.name+'" to '+u.name+(folderName ? ' / '+folderName : ''), () => {
    d.unitId = unitId;
    d.unit = u.name;
    if (folderId) d.folderId = folderId; else delete d.folderId;
    if (folderId) { const f = (u.folders||[]).find(x=>x.id===folderId); if (f) f.open = true; }
    u.open = true;
    saveProject(); renderTree();
    if (diagPropsId === diagramId) openDiagPropsPanel(diagramId);
  });
}

// -- Folders (one level inside a unit; tree organization only, code generation ignores them) --
function tdFindUnit(id: string): GrafcetStudioProject.Unit | undefined {
  return (project.units||[]).find(x=>x.id===id);
}
function addFolder(unitId: string): void {
  if(!tdFindUnit(unitId)) return;
  unitModalMode = 'addFolder:'+unitId;
  document.getElementById('modal-unit-title')!.textContent = 'ADD FOLDER';
  (document.getElementById('modal-unit-name') as HTMLInputElement).value = 'Folder'+(((tdFindUnit(unitId)!.folders||[]).length)+1);
  showModal('modal-unit');
  setTimeout(()=>(document.getElementById('modal-unit-name') as HTMLInputElement).select(),60);
}
function renameFolder(unitId: string, folderId: string): void {
  const f = (tdFindUnit(unitId)?.folders||[]).find(x=>x.id===folderId);
  if(!f) return;
  unitModalMode = 'renameFolder:'+unitId+':'+folderId;
  document.getElementById('modal-unit-title')!.textContent = 'RENAME FOLDER';
  (document.getElementById('modal-unit-name') as HTMLInputElement).value = f.name;
  showModal('modal-unit');
}
async function removeFolder(unitId: string, folderId: string, e?: Event): Promise<void> {
  if(e) e.stopPropagation();
  const u = tdFindUnit(unitId);
  const f = (u?.folders||[]).find(x=>x.id===folderId);
  if(!u || !f) return;
  const inside = project.diagrams.filter(d=>d.unitId===unitId && d.folderId===folderId);
  const detail = inside.length ? ` ${inside.length} diagram(s) move to unit "${u.name}".` : '';
  if(!(await confirmDialog('Delete folder', `Delete folder "${f.name}"?${detail}`, 'Delete', true))) return;
  runUndoableProjectChange(`Deleted folder "${f.name}"`, () => {
    inside.forEach(d=>{ delete d.folderId; });
    u.folders = (u.folders||[]).filter(x=>x.id!==folderId);
    saveProject(); renderTree();
  });
}
function toggleFolderOpen(unitId: string, folderId: string): void {
  const f = (tdFindUnit(unitId)?.folders||[]).find(x=>x.id===folderId);
  if(!f) return;
  f.open = f.open === false;
  saveProject(); renderTree();
}
function addDiagramInFolder(unitId: string, folderId: string): void {
  if (flowEditBlocked()) return;
  const result = treeGetApi().addDiagramInUnit(treeGetContext(), unitId, 'Auto');
  result.diagram.folderId = folderId;
  saveDiagramData(result.diagram.id, result.emptyState, result.nextId, result.nextStepNum, result.viewX, result.viewY, result.viewScale);
  saveProject(); renderTree(); openTab(result.diagram.id);
}
function moveDiagramToFolder(diagramId: string, folderId: string): void {
  const d = project.diagrams.find(x=>x.id===diagramId);
  if(!d) return;
  if(folderId) d.folderId = folderId; else delete d.folderId;
  saveProject(); renderTree();
  if(diagPropsId===diagramId) dpFillFolderSelect(d.unitId||'', d.folderId||'');
}
function dpFillFolderSelect(unitId: string, folderId: string): void {
  const sel = document.getElementById('dp-folder') as HTMLSelectElement | null;
  if(!sel) return;
  const folders = (tdFindUnit(unitId)?.folders)||[];
  sel.innerHTML = '<option value="">- unit root -</option>';
  folders.forEach(f=>{
    const o = document.createElement('option');
    o.value = f.id; o.textContent = f.name;
    if(f.id===folderId) o.selected = true;
    sel.appendChild(o);
  });
  sel.disabled = !folders.length;
}

function toggleUnitOpen(id: string): void {
  const result = treeGetApi().toggleUnitOpen(treeGetContext(), id);
  if(result.ok){ saveProject(); renderTree(); }
}
function addDiagramInUnit(unitId: string | null | undefined, mode: string): void {
  if (flowEditBlocked()) return;
  const result = treeGetApi().addDiagramInUnit(treeGetContext(), unitId, mode);
  saveDiagramData(result.diagram.id, result.emptyState, result.nextId, result.nextStepNum, result.viewX, result.viewY, result.viewScale);
  saveProject(); renderTree(); openTab(result.diagram.id);
}

// -- Inline Diagram Properties Panel --
let diagPropsId: string | null = null;
const MODE_CFG: Record<string, { color: string; bg: string }> = {
  Auto:   {color:'#39d353', bg:'rgba(57,211,83,.12)'},
  Origin: {color:'#f5a623', bg:'rgba(245,166,35,.12)'},
  Manual: {color:'#4fa3e3', bg:'rgba(79,163,227,.12)'},
  Error:  {color:'#e35a4f', bg:'rgba(227,90,79,.12)'}
};

function openDiagPropsPanel(id: string): void {
  diagPropsId = id;
  const d = project.diagrams.find(x=>x.id===id);
  if(!d) return;

  // Populate unit dropdown
  const sel = document.getElementById('dp-unit') as HTMLSelectElement;
  sel.innerHTML = '<option value="">- unassigned -</option>';
  (project.units||[]).forEach(u=>{
    const o = document.createElement('option');
    o.value = u.id; o.textContent = u.name;
    if(u.id===d.unitId) o.selected=true;
    sel.appendChild(o);
  });
  dpFillFolderSelect(d.unitId||'', d.folderId||'');

  // Fill fields
  (document.getElementById('dp-name') as HTMLInputElement).value = d.name||'';
  (document.getElementById('dp-desc') as HTMLInputElement).value = d.description||'';
  (document.getElementById('dp-machine') as HTMLInputElement).value = d.machine||project.machineName||'';

  if (typeof ensureFlowAddressConfig === 'function') ensureFlowAddressConfig(d, true);

  dpSetControlState(d.controlState || d.mode || 'Auto');
  dpSetMode(d.mode||'Auto');
  dpSetOrchestrator(!!(d.category === 'orchestrator'));
  dpRenderOrchestratorElements(d.orchestratorConfig);
  (document.getElementById('dp-exclude-codegen') as HTMLInputElement).checked = d.excludeFromCodegen === true;
  // Type chips
  dpSetType(d.diagramType||'Macro');
  dpSetAddressMode(d.addressMode||'bool');
  dpSetBoolAddressMode(d.boolAddressMode||'linear');
  (document.getElementById('dp-base-mr') as HTMLInputElement).value = String(d.baseMr || 'MR100');
  dpUpdateAddressFields();
  (document.getElementById('dp-show-step-addr') as HTMLInputElement).checked = !d.hideStepAddress;
  (document.getElementById('dp-action-display') as HTMLSelectElement).value = String(d.actionDisplay || 'packed');
  // Header badge
  dpUpdateBadge(d.mode||'Auto');
  document.getElementById('dp-title')!.textContent = d.name;
  // Code preview
  dpUpdateCodePreview(d);

  // Show panel, hide element props
  document.getElementById('dp-panel')!.classList.add('show');
  document.getElementById('right-panel')?.classList.add('dp-open');
}

function closeDiagPropsPanel(): void {
  diagPropsId = null;
  document.getElementById('dp-panel')!.classList.remove('show');
  document.getElementById('right-panel')?.classList.remove('dp-open');
}

function dpSetMode(mode: string): void {
  document.querySelectorAll<HTMLElement>('#dp-mode-chips .dp-chip').forEach(c=>{
    c.classList.toggle('active', c.dataset.mode===mode);
  });
  dpUpdateBadge(mode);
  dpLiveUpdate();
}
function dpSetType(type: string): void {
  const mBtn = document.getElementById('dp-type-main')!;
  const sBtn = document.getElementById('dp-type-sub')!;
  mBtn.className = 'dp-type-chip' + (type==='Macro'||type==='Main'?' active-main':'');
  sBtn.className = 'dp-type-chip' + (type==='MacroStep'||type==='SubRoutine'?' active-sub':'');
  dpLiveUpdate();
}

function dpSetAddressMode(mode: string): void {
  const lower = String(mode || 'bool').toLowerCase();
  const normalized = lower === 'word' || lower === 'numeric' ? lower : 'bool';
  document.querySelectorAll<HTMLElement>('#dp-address-mode-chips .dp-chip').forEach(c=>{
    c.classList.toggle('active', c.dataset.addressMode===normalized);
  });
  dpUpdateAddressFields();
  dpLiveUpdate();
}
function dpSetBoolAddressMode(mode: string): void {
  const normalized = typeof normalizeBoolAddressMode === 'function' ? normalizeBoolAddressMode(mode) : (String(mode).toLowerCase()==='block'?'block':'linear');
  document.querySelectorAll<HTMLElement>('#dp-bool-mode-chips .dp-chip').forEach(c=>{
    c.classList.toggle('active', c.dataset.boolMode===normalized);
  });
  dpLiveUpdate();
}
function dpGetCurrentAddressMode(): string {
  const active = document.querySelector<HTMLElement>('#dp-address-mode-chips .dp-chip.active');
  return active ? active.dataset.addressMode || 'bool' : 'bool';
}
function dpGetCurrentBoolAddressMode(): string {
  const active = document.querySelector<HTMLElement>('#dp-bool-mode-chips .dp-chip.active');
  return active ? active.dataset.boolMode || 'linear' : 'linear';
}
function dpUpdateAddressFields(): void {
  const mode = dpGetCurrentAddressMode();
  const isWord = mode === 'word' || mode === 'numeric';
  const boolFields = document.getElementById('dp-bool-address-fields');
  const wordFields = document.getElementById('dp-word-address-fields');
  const completeWrap = document.getElementById('dp-complete-word-wrap');
  if (boolFields) boolFields.style.display = isWord ? 'none' : 'block';
  if (wordFields) wordFields.style.display = isWord ? 'block' : 'none';
  // Numeric mode keeps one step register (Active word) and has no Done state.
  if (completeWrap) completeWrap.style.display = mode === 'numeric' ? 'none' : '';
  const hint = document.getElementById('dp-numeric-hint');
  if (hint) hint.style.display = mode === 'numeric' ? '' : 'none';
  const activeLabel = document.getElementById('dp-active-word-label');
  if (activeLabel) activeLabel.textContent = mode === 'numeric' ? 'Step register' : 'Active word';
  // Word / Numeric keep their step state in the flow variable (docs/DESIGN_FLOW_STRUCT.md): shown, not typed.
  const flowVar = dpFlowVariable();
  const api = cgGetPayloadApi();
  const ref = api ? api.flowVariable(project, { id: '', name: dpDiagramName() } as TdDiagramMeta) : null;
  // A member mapped to an address or label on the Flow sheet is used as it is (st_alg.SqIn.StepIN).
  const member = (name: string) => ref && api ? api.flowMemberTag(ref, name) : '';
  const set = (id: string, value: string) => { const input = document.getElementById(id) as HTMLInputElement | null; if (input) input.value = value; };
  set('dp-flow-var', flowVar || '(none)');
  set('dp-active-word', member(mode === 'numeric' ? 'StepNo' : 'ActiveWord'));
  set('dp-complete-word', member('CompleteWord'));
  // Skip / DelayStep of struct Flow: read-only here, the workbook is where they are set.
  set('dp-flow-skip', flowVar ? member('Skip') : '(no flow variable)');
  set('dp-flow-delay', flowVar ? member('DelayStep') : '(no flow variable)');
  const missing = document.getElementById('dp-flow-var-hint');
  if (missing) missing.style.display = isWord && !flowVar ? '' : 'none';
}
/** Flow variable of the diagram being edited, looked up by the name typed in the panel. */
function dpFlowVariable(): string {
  const api = cgGetPayloadApi();
  return api ? api.flowVariableName(project, { id: '', name: dpDiagramName() } as TdDiagramMeta) : '';
}
function dpDiagramName(): string {
  return ((document.getElementById('dp-name') as HTMLInputElement | null)?.value || '').trim();
}
function dpReadAddressConfig(): TdAddressConfig {
  const mode = dpGetCurrentAddressMode();
  const baseMr = ((document.getElementById('dp-base-mr') as HTMLInputElement | null)?.value || 'MR100').trim() || 'MR100';
  // Word / Numeric addresses come from the flow variable; the old typed fields are cleared.
  return {
    addressMode: mode,
    boolAddressMode: dpGetCurrentBoolAddressMode(),
    baseMr,
    activeWord: '',
    completeWord: '',
    activeWordTag: '',
    completeWordTag: ''
  };
}
function dpValidateAddressConfig(config: TdAddressConfig): boolean {
  if (config.addressMode === 'bool') {
    const boolRe = /^[A-Za-z]+\d+$/;
    if (!boolRe.test(String(config.baseMr || '').trim())) {
      toast('Warning: Base address must look like MR100 or LR0');
      return false;
    }
  }
  // Saved anyway: the link is made in Excel, and code generation reports it until then.
  if ((config.addressMode === 'word' || config.addressMode === 'numeric') && !dpFlowVariable()) {
    toast('Warning: this diagram has no flow variable yet. Add it to the Flows sheet in Excel, then Sync.', { kind: 'warn' });
  }
  return true;
}

function dpSetControlState(value: string): void {
  const select = document.getElementById('dp-control-state') as HTMLSelectElement | null;
  if (select) select.value = value || 'Auto';
}
function dpGetCurrentControlState(): string {
  const select = document.getElementById('dp-control-state') as HTMLSelectElement | null;
  return select ? (select.value || 'Auto') : 'Auto';
}
function dpSetOrchestrator(enabled: boolean): void {
  const toggle = document.getElementById('dp-orchestrator-toggle') as HTMLInputElement | null;
  if (toggle) toggle.checked = !!enabled;
  dpUpdateOrchestratorUi();
}
function dpIsOrchestrator(): boolean {
  const toggle = document.getElementById('dp-orchestrator-toggle') as HTMLInputElement | null;
  return !!(toggle && toggle.checked);
}
function dpUpdateOrchestratorUi(): void {
  const area = document.getElementById('dp-orchestrator-area');
  if (area) area.style.display = dpIsOrchestrator() ? 'block' : 'none';
}
function dpBuildOrchestratorConfig(): TdOrchestratorConfig {
  const text = (document.getElementById('dp-orchestrator-elements') as HTMLTextAreaElement | null)?.value || '';
  const elements = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(type => ({ type, config: {} }));
  return { elements };
}
function dpRenderOrchestratorElements(config: TdOrchestratorConfig | null | undefined): void {
  const area = document.getElementById('dp-orchestrator-elements') as HTMLTextAreaElement | null;
  if (!area) return;
  const elements = (config && Array.isArray(config.elements)) ? config.elements : [];
  area.value = elements.map(el => el && el.type ? el.type : '').filter(Boolean).join('\n');
}
function dpUpdateBadge(mode: string): void {
  const cfg = MODE_CFG[mode]||{color:'var(--text2)',bg:'var(--s3)'};
  const badge = document.getElementById('dp-mode-badge') as HTMLElement;
  badge.textContent = mode||'-';
  badge.style.color = cfg.color;
  badge.style.borderColor = cfg.color;
  badge.style.background = cfg.bg;
}
function dpGetCurrentMode(): string {
  const active = document.querySelector<HTMLElement>('#dp-mode-chips .dp-chip.active');
  return active ? active.dataset.mode || 'Auto' : 'Auto';
}
function dpGetCurrentType(): string {
  return document.getElementById('dp-type-main')!.classList.contains('active-main') ? 'Macro' : 'MacroStep';
}

function dpLiveUpdate(): void {
  const mode = dpGetCurrentMode();
  dpUpdateBadge(mode);
  dpUpdateOrchestratorUi();
  dpUpdateAddressFields();   // the flow variable follows the name being typed
  // Build preview
  const machine = (document.getElementById('dp-machine') as HTMLInputElement).value||'Machine';
  const unitSel = document.getElementById('dp-unit') as HTMLSelectElement;
  const unitName = unitSel.selectedIndex>0 ? unitSel.options[unitSel.selectedIndex].text : ((document.getElementById('dp-desc') as HTMLInputElement).value||'Unit');
  const type = dpGetCurrentType();
  const name = (document.getElementById('dp-name') as HTMLInputElement).value||'GRAFCET';
  const address = dpReadAddressConfig();
  const fake: TdCodePreviewSource = {machine, unit:unitName, mode, controlState: dpGetCurrentControlState(), diagramType:type, name, ...address};
  dpUpdateCodePreview(fake);
}
function dpUpdateCodePreview(d: TdDiagramMeta | TdCodePreviewSource): void {
  const el = document.getElementById('dp-codeprev');
  if(!el) return;
  const unit = d.unit || ((project.units||[]).find(u=>u.id===d.unitId)?.name)||'-';
  el.innerHTML = [
    ['machine', d.machine||project.machineName||'Machine'],
    ['unit',    unit],
    ['mode',    d.mode||'Auto'],
    ['type',    d.diagramType||'Macro'],
    ['address', d.addressMode === 'word' || d.addressMode === 'numeric'
      ? (dpFlowVariable() || 'no flow variable')
      : `${d.baseMr || 'MR100'} (${d.boolAddressMode||'linear'})`],
    ['name',    d.name||'GRAFCET'],
  ].map(([k,v])=>`<span class="k">${k}</span>: <span class="v">${esc(v as string)}</span>`).join('\n');
}

// Applies immediately (display-only), independent of Save Properties
function dpToggleStepAddress(show: boolean): void {
  const d = project.diagrams.find(x=>x.id===diagPropsId);
  if(!d) return;
  d.hideStepAddress = !show;
  saveProject();
  if (activeDiagramId === d.id) render();
}

// Display-only like the step address toggle: how the canvas draws step actions
function dpSetActionDisplay(mode: string): void {
  const d = project.diagrams.find(x=>x.id===diagPropsId);
  if(!d) return;
  if (mode === 'chain' || mode === 'count') d.actionDisplay = mode;
  else delete d.actionDisplay;
  saveProject();
  if (activeDiagramId === d.id) render();
}

function saveDiagPropsPanel(): void {
  if(!diagPropsId || flowEditBlocked()) return;
  const d = project.diagrams.find(x=>x.id===diagPropsId);
  if(!d) return;
  const newName = (document.getElementById('dp-name') as HTMLInputElement).value.trim()||d.name;
  if (treeGetApi().isDiagramNameTaken(project, newName, d.id)) {
    toast('Another diagram is already named "'+newName+'": pick another name', { kind: 'error' });
    return;
  }
  d.name = newName;
  d.description = (document.getElementById('dp-desc') as HTMLInputElement).value.trim();
  d.machine = (document.getElementById('dp-machine') as HTMLInputElement).value.trim()||project.machineName;
  const unitSel = document.getElementById('dp-unit') as HTMLSelectElement;
  d.unitId = unitSel.value||undefined;
  d.unit = unitSel.value ? (project.units.find(u=>u.id===unitSel.value)?.name||'') : '';
  // A folder belongs to one unit: keep it only if it exists in the (possibly new) unit.
  const folderSel = document.getElementById('dp-folder') as HTMLSelectElement | null;
  const folderId = folderSel ? folderSel.value : (d.folderId||'');
  if(folderId && (tdFindUnit(d.unitId||'')?.folders||[]).some(f=>f.id===folderId)) d.folderId = folderId;
  else delete d.folderId;
  d.mode = dpGetCurrentMode();
  d.controlState = dpGetCurrentControlState();
  d.category = dpIsOrchestrator() ? 'orchestrator' : 'normal';
  d.orchestratorConfig = dpIsOrchestrator() ? dpBuildOrchestratorConfig() : undefined;
  d.diagramType = dpGetCurrentType();
  const address = dpReadAddressConfig();
  if (!dpValidateAddressConfig(address)) return;
  if ((document.getElementById('dp-exclude-codegen') as HTMLInputElement).checked) d.excludeFromCodegen = true;
  else delete d.excludeFromCodegen;
  d.addressMode = address.addressMode as TdAddressMode;
  d.boolAddressMode = address.boolAddressMode as TdBoolAddressMode;
  d.baseMr = address.baseMr;
  d.activeWord = address.activeWord;
  d.completeWord = address.completeWord;
  d.activeWordTag = address.activeWordTag;
  d.completeWordTag = address.completeWordTag;
  saveProject(); renderTree(); renderTabs();
  if (activeDiagramId === d.id) { render(); updateProps(); }   // numeric mode changes step labels on the canvas
  document.getElementById('dp-title')!.textContent = d.name;
  dpUpdateCodePreview(d);
  toast('Properties saved');
}

async function removeDiagram(id: string, e?: Event): Promise<void> {
  if (e) e.stopPropagation();
  if (flowEditBlocked()) return;
  const allDiags = project.diagrams.length;
  if (allDiags <= 1) { toast('Cannot delete the last diagram', { kind: 'warn' }); return; }
  const name = project.diagrams.find(d=>d.id===id)?.name;
  if (!(await confirmDialog('Delete diagram', 'Delete diagram "'+name+'"?', 'Delete', true))) return;
  if (flowEditBlocked()) return; // connected while the question was open
  runUndoableProjectChange('Deleted diagram "'+name+'"', () => {
    deleteDiagramData(id);
    historyForget(id);
    project.diagrams = project.diagrams.filter(d=>d.id!==id);
    openTabs = openTabs.filter(t=>t.id!==id);
    saveProject();
    if (activeDiagramId===id) {
      activeDiagramId=null;
      if (openTabs.length>0) openTab(openTabs[0].id);
      else if(project.diagrams.length>0) openTab(project.diagrams[0].id);
      else { renderTree(); renderTabs(); }
    } else { renderTree(); renderTabs(); }
  });
}

// --- Tree context menu ---
let treeCtxTarget: { id: string; type: string } | null = null;
function showTreeCtx(e: Event, id: string, type: string): void {
  e.stopPropagation();
  treeCtxTarget = {id, type};
  const m = document.getElementById('tree-ctx') as HTMLElement;
  const isDiag = type==='diagram';
  (document.getElementById('tctx-open') as HTMLElement).style.display = isDiag?'flex':'none';
  (document.getElementById('tctx-dup') as HTMLElement).style.display  = isDiag?'flex':'none';
  tdFillMoveMenu(isDiag ? id : null);
  m.style.display='block';
  const vw=window.innerWidth, vh=window.innerHeight;
  const mouseEvent = e as MouseEvent;
  m.style.left=mouseEvent.clientX+'px'; m.style.top=mouseEvent.clientY+'px';
  requestAnimationFrame(()=>{
    const r=m.getBoundingClientRect();
    if(r.right>vw) m.style.left=(mouseEvent.clientX-r.width)+'px';
    if(r.bottom>vh) m.style.top=(mouseEvent.clientY-r.height)+'px';
  });
}
// "Move to <folder>" entries for the diagram's own unit; hidden when the unit has no folders.
function tdFillMoveMenu(diagramId: string | null): void {
  const box = document.getElementById('tctx-move');
  if(!box) return;
  box.innerHTML = '';
  const d = diagramId ? project.diagrams.find(x=>x.id===diagramId) : undefined;
  const folders = (d && tdFindUnit(d.unitId||'')?.folders) || [];
  if(!d || !folders.length) return;
  const targets: Array<[string, string]> = [['', 'Unit root'] as [string, string]].concat(folders.map(f=>[f.id, f.name] as [string, string]));
  const sep = document.createElement('div'); sep.className = 'tree-ctx-sep'; box.appendChild(sep);
  targets.forEach(([fid, label])=>{
    if((d.folderId||'') === fid) return;
    const item = document.createElement('div');
    item.className = 'tree-ctx-i';
    item.textContent = '↳ Move to ' + label;
    item.addEventListener('click', ()=>{ hideTreeCtx(); moveDiagramToFolder(d.id, fid); });
    box.appendChild(item);
  });
}
function hideTreeCtx(): void {
  (document.getElementById('tree-ctx') as HTMLElement).style.display='none';
}
document.addEventListener('click', e=>{
  if(!(e.target as HTMLElement).closest('#tree-ctx')) hideTreeCtx();
});
function tctxOpen(): void { if(treeCtxTarget?.type==='diagram') openTab(treeCtxTarget.id); hideTreeCtx(); }
function tctxRename(): void { if(!treeCtxTarget) return; hideTreeCtx(); if(treeCtxTarget.type==='diagram') renameCurrentDiagram(treeCtxTarget.id); }
function tctxDup(): void {
  hideTreeCtx();
  if(!treeCtxTarget||treeCtxTarget.type!=='diagram'||flowEditBlocked()) return;
  const d=project.diagrams.find(x=>x.id===treeCtxTarget!.id); if(!d) return;
  const newId='diag-'+Date.now();
  const srcData=loadDiagramData(d.id);
  // Keep unit, folder, mode, type and address settings; a fresh base MR avoids sharing step bits with the source.
  const copy = JSON.parse(JSON.stringify(d)) as TdDiagramMeta;
  copy.id = newId;
  copy.name = treeGetApi().uniqueDiagramName(project, d.name+'_Copy');
  if (copy.addressMode !== 'word') delete copy.baseMr;
  project.diagrams.push(copy);
  if (typeof ensureFlowAddressConfig === 'function') ensureFlowAddressConfig(copy, true);
  if(srcData) saveDiagramData(newId, JSON.parse(JSON.stringify(srcData.state)), srcData.nextId, srcData.nextStepNum, srcData.viewX, srcData.viewY, srcData.viewScale);
  saveProject(); renderTree();
  toast('Duplicated');
}
function tctxDel(): void { hideTreeCtx(); if(!treeCtxTarget) return; if(treeCtxTarget.type==='diagram') removeDiagram(treeCtxTarget.id); }
