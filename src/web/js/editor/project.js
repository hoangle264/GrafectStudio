"use strict";

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
//  PROJECT MANAGEMENT
//  loadProject / saveProject / saveDiagramData / loadDiagramData /
//  deleteDiagramData / flushState â†’ moved to src/js/modules/store.js
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
//  VIRTUAL TAB: GLOBAL VARIABLES  (__vars__)
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
const VARS_TAB_ID = '__vars__';
const IO_MAPPING_TAB_ID = '__io_mapping__';
/** Monitoring screens drawn by the user (monitor-screen-ui.ts). */
const MONITOR_TAB_ID = '__monitor__';
const STRUCT_TAB_PREFIX = '__struct__:';
/** Template Editor (Tools > Template Editor): one tab, its file picker switches the file. Not restored on reload. */
const TEMPLATE_TAB_ID = '__template__';
/** Generate Code (header button): one tab, filled by codegen/modal. Not restored on reload. */
const CODEGEN_TAB_ID = '__codegen__';

/** The tab to open next time. Full storage must not stop openTab halfway: the old flow would be saved under the new id. */
function rememberActiveTab(id) {
  try { localStorage.setItem('gf2-active', id); } catch (_) { /* only the last tab is forgotten */ }
}

function showMainView(view) {
  const panels = {
    vars: document.getElementById('gvt-main-panel'),
    struct: document.getElementById('struct-main-panel'),
    iomap: document.getElementById('iomap-main-panel'),
    template: document.getElementById('template-main-panel'),
    codegen: document.getElementById('codegen-main-panel'),
    monitor: document.getElementById('monitor-main-panel'),
    canvas: document.getElementById('canvas-wrap'),
    vartable: document.getElementById('vartable-panel')
  };
  if(panels.vars) panels.vars.style.display = view === 'vars' ? 'flex' : 'none';
  if(panels.struct) panels.struct.style.display = view === 'struct' ? 'flex' : 'none';
  if(panels.iomap) panels.iomap.style.display = view === 'iomap' ? 'flex' : 'none';
  if(panels.template) panels.template.style.display = view === 'template' ? 'flex' : 'none';
  if(panels.codegen) panels.codegen.style.display = view === 'codegen' ? 'flex' : 'none';
  if(panels.monitor) panels.monitor.style.display = view === 'monitor' ? 'flex' : 'none';
  if(panels.canvas) panels.canvas.style.display = view === 'canvas' ? '' : 'none';
  if(panels.vartable) panels.vartable.style.display = view === 'canvas' ? '' : 'none';
  const timeline = document.getElementById('flow-timeline');
  if(timeline) timeline.style.display = view === 'canvas' ? '' : 'none';
  // Properties show the Template Editor's selection while its tab is open
  document.getElementById('props-area')?.classList.toggle('is-template', view === 'template');
  document.getElementById('props-area')?.classList.toggle('is-monitor', view === 'monitor');
}

function isVirtualTab(id) {
  return id === VARS_TAB_ID || id === IO_MAPPING_TAB_ID || id === MONITOR_TAB_ID || id === TEMPLATE_TAB_ID || id === CODEGEN_TAB_ID || String(id).startsWith(STRUCT_TAB_PREFIX);
}

/** Shows the Generate Code tab; codegen/modal fills #codegen-main-panel. */
function openCodegenTab() {
  flushActiveDiagramIfNeeded();
  if(!openTabs.find(t=>t.id===CODEGEN_TAB_ID)) openTabs.push({id:CODEGEN_TAB_ID});
  activeDiagramId = CODEGEN_TAB_ID;
  showMainView('codegen');
  selIds.clear();
  renderTabs();
  renderTree();
}

/** Shows the Template Editor tab; the editor itself (codegen/template-editor) fills #template-main-panel. */
function openTemplateTab() {
  flushActiveDiagramIfNeeded();
  if(!openTabs.find(t=>t.id===TEMPLATE_TAB_ID)) openTabs.push({id:TEMPLATE_TAB_ID});
  activeDiagramId = TEMPLATE_TAB_ID;
  showMainView('template');
  selIds.clear();
  renderTabs();
  renderTree();
}

function flushActiveDiagramIfNeeded() {
  if(activeDiagramId && !isVirtualTab(activeDiagramId)) flushState();
}

function openVarsTab() {
  flushActiveDiagramIfNeeded();
  if(!openTabs.find(t=>t.id===VARS_TAB_ID)) openTabs.push({id:VARS_TAB_ID});
  activeDiagramId = VARS_TAB_ID;
  rememberActiveTab(VARS_TAB_ID);
  showMainView('vars');
  selIds.clear();
  renderTabs();
  renderTree();
  if(typeof renderGlobalVarTable === 'function') renderGlobalVarTable();
}

function openIOMappingTab() {
  if (typeof ensureProjectIOMapping === 'function') ensureProjectIOMapping();
  flushActiveDiagramIfNeeded();
  if(!openTabs.find(t=>t.id===IO_MAPPING_TAB_ID)) openTabs.push({id:IO_MAPPING_TAB_ID});
  activeDiagramId = IO_MAPPING_TAB_ID;
  rememberActiveTab(IO_MAPPING_TAB_ID);
  showMainView('iomap');
  selIds.clear();
  renderTabs();
  renderTree();
  if (typeof renderIOMappingTable === 'function') renderIOMappingTable();
}

function openMonitorTab() {
  flushActiveDiagramIfNeeded();
  if(!openTabs.find(t=>t.id===MONITOR_TAB_ID)) openTabs.push({id:MONITOR_TAB_ID});
  activeDiagramId = MONITOR_TAB_ID;
  rememberActiveTab(MONITOR_TAB_ID);
  showMainView('monitor');
  selIds.clear();
  renderTabs();
  renderTree();
  if (typeof renderMonitorTab === 'function') renderMonitorTab();
}

function openStructTab(devId) {
  flushActiveDiagramIfNeeded();
  const tabId = STRUCT_TAB_PREFIX + devId;
  if(!openTabs.find(t=>t.id===tabId)) openTabs.push({id:tabId});
  activeDiagramId = tabId;
  rememberActiveTab(tabId);
  showMainView('struct');
  renderTabs();
  renderTree();
  renderStructPanel(devId);
}

function renderStructPanel(devId) {
  const dev = (project.devices||[]).find(d=>d.id===devId);
  const title = document.getElementById('struct-panel-title');
  const edit = document.getElementById('struct-panel-edit');
  const exportBtn = document.getElementById('struct-panel-export');
  const importBtn = document.getElementById('struct-panel-import');
  const body = document.getElementById('struct-panel-body');
  if(!body) return;
  if(!dev) {
    if(title) title.textContent = 'STRUCTURE';
    if(exportBtn) exportBtn.style.display = 'none';
    if(importBtn) importBtn.style.display = 'none';
    body.innerHTML = '<div class="vt-empty">Struct data not found</div>';
    return;
  }
  if(title) title.textContent = 'STRUCTURE: ' + dev.name;
  if(edit) edit.setAttribute('onclick', "openDeviceTypeModal('"+dev.id+"')");
  if(exportBtn) {
    exportBtn.style.display = '';
    exportBtn.setAttribute('onclick', "exportStructData('"+dev.id+"')");
  }
  if(importBtn) importBtn.style.display = '';
  const rows = (dev.signals||[]).map(sig=>`
    <tr>
      <td>${esc2(sig.name||'')}</td>
      <td><span class="sdcol-type sig-bool">${esc2(sig.dataType||'Bool')}</span></td>
      <td>${sig.appOnly
        ? '<span class="sdcol-io vt-app" title="Value per instance, not declared on the PLC">App only</span>'
        : `<span class="sdcol-io vt-${String(sig.varType||'Var').toLowerCase()}">${esc2(sig.varType||'Var')}</span>`}</td>
      <td>${esc2(sig.address||'')}</td>
      <td>${esc2(sig.comment||'')}</td>
    </tr>`).join('');
  body.innerHTML = `
    <div class="et-section-title">${esc2(dev.name)} signals</div>
    <table class="et-table">
      <thead><tr><th>Signal</th><th>Data Type</th><th>Variable Type</th><th>Address</th><th>Comment</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="5" class="vt-empty">No signals</td></tr>'}</tbody>
    </table>`;
}

function _showCanvas() {
  showMainView('canvas');
}

// A diagram name is unique in the project (case ignored): the Flows sheet links flows by diagram name.
function uniqueDiagramNameFor(base, exceptId) {
  const api = window.GrafcetStudio && window.GrafcetStudio.tree;
  return api ? api.uniqueDiagramName(project, base, exceptId) : base;
}
function diagramNameTaken(name, exceptId) {
  const api = window.GrafcetStudio && window.GrafcetStudio.tree;
  return !!api && api.isDiagramNameTaken(project, name, exceptId);
}

function addDiagram(isFirst=false, unitId=null, mode='Auto') {
  if (flowEditBlocked()) return;
  const id = 'diag-'+Date.now();
  const num = project.diagrams.length + 1;
  const unit = unitId ? (project.units.find(u=>u.id===unitId)?.name||'') : '';
  const name = uniqueDiagramNameFor(isFirst ? 'GRAFCET_Main' : `GRAFCET_${mode}`);
  const diagram = {
    id, name, unitId: unitId||null,
    mode: mode||'Auto', diagramType:'Macro',
    machine: project.machineName||project.name||'Machine',
    unit: unit, description:'',
    addressMode:'bool',
    boolAddressMode:'linear',
    baseMr: typeof findNextAvailableBaseMr === 'function' ? findNextAvailableBaseMr(unitId||null, id) : 'MR100'
  };
  project.diagrams.push(diagram);
  const emptyState = {steps:[],transitions:[],parallels:[],connections:[],vars:[]};
  saveDiagramData(id, emptyState, 1, 1, 100, 80, 1);
  saveProject(); renderTree(); openTab(id);
}

// deleteDiagramData â†’ moved to src/js/modules/store.js

function openTab(id) {
  if(id === VARS_TAB_ID) { openVarsTab(); return; }
  if(id === IO_MAPPING_TAB_ID) { openIOMappingTab(); return; }
  if(id === MONITOR_TAB_ID) { openMonitorTab(); return; }
  if(String(id).startsWith(STRUCT_TAB_PREFIX)) { openStructTab(String(id).slice(STRUCT_TAB_PREFIX.length)); return; }
  if(id === CODEGEN_TAB_ID) {
    openCodegenTab();
    // an empty panel (tab restored by Undo) gets the wizard (codegen/modal)
    if(typeof codegenTabShown === 'function') codegenTabShown();
    return;
  }
  if(id === TEMPLATE_TAB_ID) {
    openTemplateTab();
    // fields read again only if the project changed while away (template-editor)
    if(typeof templateEditorTabShown === 'function') templateEditorTabShown();
    return;
  }
  _showCanvas();
  // Flush current state if active
  if (activeDiagramId) flushState();
  // Check if already open
  if (!openTabs.find(t=>t.id===id)) openTabs.push({id});
  activeDiagramId = id;
  rememberActiveTab(id);
  // Load diagram data
  const data = loadDiagramData(id);
  if (data) {
    state = data.state;
    if (!state || typeof state !== "object") state = {steps:[],transitions:[],parallels:[],connections:[],vars:[]};
    if (!Array.isArray(state.steps)) state.steps = [];
    if (!Array.isArray(state.transitions)) state.transitions = [];
    if (!Array.isArray(state.parallels)) state.parallels = [];
    if (!Array.isArray(state.connections)) state.connections = [];
    if (!Array.isArray(state.vars)) state.vars = [];
    nextId = data.nextId || 1;
    nextStepNum = Math.max(1, data.nextStepNum || 1);
    viewX = data.viewX ?? 60;
    viewY = data.viewY ?? 40;
    viewScale = data.viewScale ?? 1;
  } else {
    state = {steps:[],transitions:[],parallels:[],connections:[],vars:[]};
    nextId=1; nextStepNum=1; viewX=60; viewY=40; viewScale=1;
  }
  selIds.clear();
  renderTabs();
  renderTree();
  applyView();
  render();
  historyCommit();
}

function closeTab(id, e) {
  if (e) e.stopPropagation();
  // Unsaved template edits: the editor asks first and may keep the tab open.
  if (id === TEMPLATE_TAB_ID && typeof templateEditorCanClose === 'function' && !templateEditorCanClose()) return;
  if (activeDiagramId === id && !isVirtualTab(id)) flushState();
  openTabs = openTabs.filter(t=>t.id!==id);
  if (activeDiagramId === id) {
    if (openTabs.length > 0) openTab(openTabs[openTabs.length-1].id);
    else {
      activeDiagramId=null;
      _showCanvas();
      state={steps:[],transitions:[],parallels:[],connections:[],vars:[]};
      render(); renderTabs();
    }
  } else renderTabs();
}

// flushState â†’ moved to src/js/modules/store.js

function saveDiagram() {
  if (!activeDiagramId) return;
  flushState();
  toast('✓ Saved');
}

function markModified(id, yes=true) {
  // Update tab UI
  const tab = document.querySelector(`.tab[data-id="${id}"]`);
  if (tab) tab.classList.toggle('modified', yes);
  const ti = document.querySelector(`.tree-item[data-id="${id}"]`);
  if (ti) ti.classList.toggle('modified', yes);
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
//  RENAME
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
function renameProject() {
  renameMode='project';
  document.getElementById('modal-input').value = project.name;
  document.getElementById('modal-rename').querySelector('h2').textContent = 'RENAME PROJECT';
  showModal('modal-rename');
}
function renameCurrentDiagram(id) {
  if (flowEditBlocked()) return;
  renameMode='diagram:'+id;
  const d = project.diagrams.find(x=>x.id===id);
  document.getElementById('modal-input').value = d?.name||'';
  document.getElementById('modal-rename').querySelector('h2').textContent = 'RENAME DIAGRAM';
  showModal('modal-rename');
}
function confirmRename() {
  const val = document.getElementById('modal-input').value.trim();
  if (!val) return;
  if (renameMode==='project') { project.name=val; saveProject(); renderTree(); }
  else if (renameMode?.startsWith('diagram:')) {
    if (flowEditBlocked()) return;
    const id=renameMode.split(':')[1];
    const d=project.diagrams.find(x=>x.id===id);
    if (diagramNameTaken(val, id)) { toast('Another diagram is already named "'+val+'": pick another name', { kind: 'error' }); return; }
    if (d) { d.name=val; saveProject(); renderTabs(); renderTree(); }
  }
  closeModal('modal-rename');
}
function showModal(id) { document.getElementById(id).classList.add('show'); setTimeout(()=>document.getElementById('modal-input').focus(),50); }
// closeModal â†’ moved to src/js/modules/utils.js
document.addEventListener('keydown', e=>{ if(e.key==='Enter'&&document.getElementById('modal-rename').classList.contains('show')) confirmRename(); });

async function newProject() {
  if (flowEditBlocked()) return;
  if (!(await confirmDialog('New project', 'Create a new project? The current project will be cleared.', 'Create', true))) return;
  if (flowEditBlocked()) return; // connected while the question was open
  runUndoableProjectChange('New project created', () => {
    project.diagrams.forEach(d=>deleteDiagramData(d.id));
    project = { id:'proj-'+Date.now(), name:'New Project', machineName:'Machine', diagrams:[], units:[], devices:[], variables:{imported:[], user:[]}, excelVars:[], unitConfig:{}, ioMapping:{ physicalIOs:[], entries:[] } };
    openTabs = []; activeDiagramId=null;
    historyReset();
    saveProject();
    addDiagram(true);
  });
  // Immediately prompt to name the project
  renameMode='project';
  document.getElementById('modal-input').value = 'New Project';
  document.getElementById('modal-rename').querySelector('h2').textContent = 'NAME YOUR PROJECT';
  showModal('modal-rename');
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
//  SNAP & COORDINATES
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
function snap(v) { return snapOn ? Math.round(v/GRID)*GRID : Math.round(v); }
function toggleSnap() {
  snapOn=!snapOn;
  const b=document.getElementById('ft-snap');
  if(b){ b.classList.toggle('active',snapOn); b.setAttribute('aria-pressed',String(snapOn)); }
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
//  VIEWPORT
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
function applyView() {
  document.getElementById('vp').setAttribute('transform',`translate(${viewX},${viewY}) scale(${viewScale})`);
  document.getElementById('s-zoom').textContent = Math.round(viewScale*100)+'%';
  drawGrid();
}
function w2s(wx,wy) {
  const r=document.getElementById('canvas-wrap').getBoundingClientRect();
  return {x:(wx-r.left-viewX)/viewScale, y:(wy-r.top-viewY)/viewScale};
}
function drawGrid(drawGuide = true) {
  const c=document.getElementById('grid-canvas');
  const w=document.getElementById('canvas-wrap');
  c.width=w.clientWidth; c.height=w.clientHeight;
  const ctx=c.getContext('2d');
  ctx.clearRect(0,0,c.width,c.height);
  const step=GRID*viewScale;
  const ox=((viewX%step)+step)%step, oy=((viewY%step)+step)%step;
  ctx.strokeStyle='#14192a'; ctx.lineWidth=.5;
  for(let x=ox;x<c.width;x+=step){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,c.height);ctx.stroke();}
  for(let y=oy;y<c.height;y+=step){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(c.width,y);ctx.stroke();}
  const maj=GRID*5*viewScale, ox2=((viewX%maj)+maj)%maj, oy2=((viewY%maj)+maj)%maj;
  ctx.strokeStyle='#1d2438'; ctx.lineWidth=1;
  for(let x=ox2;x<c.width;x+=maj){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,c.height);ctx.stroke();}
  for(let y=oy2;y<c.height;y+=maj){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(c.width,y);ctx.stroke();}
  if(drawGuide && dragSnapState?.isSnapped) drawSnapGuideLine(dragSnapState, ctx);
}
function zoomIn(){viewScale=Math.min(4,viewScale*1.2);applyView();}
function zoomOut(){viewScale=Math.max(.15,viewScale/1.2);applyView();}
function fitView() {
  const all=[...state.steps.map(s=>({x:s.x,y:s.y,w:SW,h:SH})),
             ...state.transitions.map(t=>({x:t.x,y:t.y,w:TW,h:TH+20})),
             ...state.parallels.map(p=>({x:p.x,y:p.y,w:p.width,h:PH*2+4}))];
  if(!all.length){viewX=80;viewY=60;viewScale=1;applyView();return;}
  const minX=Math.min(...all.map(a=>a.x))-40, minY=Math.min(...all.map(a=>a.y))-40;
  const maxX=Math.max(...all.map(a=>a.x+a.w))+80, maxY=Math.max(...all.map(a=>a.y+a.h))+60;
  const wrap=document.getElementById('canvas-wrap');
  // Keep the diagram below the floating toolbars at the top of the canvas
  let top=0;
  wrap.querySelectorAll('.float-toolbar').forEach(tb=>{ if(tb.offsetParent) top=Math.max(top,tb.offsetTop+tb.offsetHeight); });
  const W=wrap.clientWidth-40, H=wrap.clientHeight-40-top;
  viewScale=Math.min(W/(maxX-minX),H/(maxY-minY),2);
  viewX=W/2-((minX+maxX)/2)*viewScale+20;
  viewY=top+H/2-((minY+maxY)/2)*viewScale+20;
  applyView();
}
function onWheel(e){
  e.preventDefault();
  const f=e.deltaY<0?1.12:1/1.12;
  const r=document.getElementById('canvas-wrap').getBoundingClientRect();
  const mx=e.clientX-r.left, my=e.clientY-r.top;
  viewX=mx-(mx-viewX)*f; viewY=my-(my-viewY)*f;
  viewScale=Math.max(.15,Math.min(4,viewScale*f));
  applyView();
  flowStatusViewMoved(false);
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

