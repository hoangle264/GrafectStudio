"use strict";
// ===========================================================
//  DEVICES - Class-based device type library (flat list)
//  Each device has: name, categoryId (type tag), signals[]
//  Signals: name | dataType | variableType (Input/Output/Var) | comment
//  NO address here - address assigned in Variable Table (instance)
// ===========================================================

type DevDeviceType = GrafcetStudioProject.DeviceType;
type DevDeviceSignal = GrafcetStudioProject.DeviceSignal;
type DevPlcConfig = GrafcetStudioProject.PlcConfig;

interface DevCategory {
  id: string;
  name: string;
  icon: string;
}

declare function treeIcon(name: string, cls?: string): string;
declare function showModal(id: string): void;

const DEV_BUILTIN_CATS: DevCategory[] = [
  { id:'cat-cylinder', name:'Cylinder',  icon:'O' },
  { id:'cat-motor',    name:'Motor',     icon:'*'  },
  { id:'cat-inverter', name:'Inverter',  icon:'I' },
  { id:'cat-servo',    name:'Servo',     icon:'S' },
  { id:'cat-step',     name:'Step Motor',icon:'R' },
  { id:'cat-other',    name:'Other',     icon:'+' },
];

function getDevCatById(catId: string | undefined): DevCategory {
  return DEV_BUILTIN_CATS.find(c=>c.id===catId) || {id:catId||'',name:catId||'',icon:'+'};
}

// -- Tree section ------------------------------------------
function makeDevicesSection(): HTMLElement {
  if(!project.devices) project.devices = [];
  const isOpen = localStorage.getItem('gf2-devices-open') !== '0';
  const wrap = document.createElement('div');
  wrap.className = 'tree-devices-section';

  const head = document.createElement('div');
  head.className = 'tree-devices-head';
  const totalTypes = (project.devices||[]).length;
  head.innerHTML = `
    <span class="tree-dev-toggle ${isOpen?'':'closed'}">${treeIcon('chevron')}</span>
    ${treeIcon('structure','structure')}
    <span class="tree-dev-title">Structure</span>
    <span class="tree-dev-count">${totalTypes}</span>
    <button class="tree-dev-add-btn" onclick="addStructFolder();event.stopPropagation()" title="Add folder">${treeIcon('folder','unit')}</button>
    <button class="tree-dev-add-btn" onclick="openDeviceTypeModal(null);event.stopPropagation()" title="Add Struct Data">+</button>`;

  const body = document.createElement('div');
  body.className = 'tree-devices-body' + (isOpen?'':' hidden');
  body.id = 'devices-body';

  head.addEventListener('click', ()=>{
    const h = body.classList.toggle('hidden');
    head.querySelector('.tree-dev-toggle')?.classList.toggle('closed', h);
    localStorage.setItem('gf2-devices-open', h?'0':'1');
  });

  renderDevicesList(body);
  wrap.appendChild(head);
  wrap.appendChild(body);
  return wrap;
}

// Structs that codegen looks up by exact name. Shown in their own group so they are not forgotten.
const SYSTEM_STRUCT_HINTS: Record<string, string> = {
  'Unit Station': 'Unit structure. Templates read it as {{unit.X}}.',
  'MacroPort': 'MacroStep interface port. The variable name must match the MacroStep diagram name.',
  'SystemControl': 'System-level control, kept separate. Not counted as a device.'
};
const FLOW_STRUCT_HINT = 'Shared struct for every flow. Creates ST_<FlowName> automatically.';

// Collapsible "System" / "User" groups; open state is a per-viewer UI preference.
function devGroupOpen(key: string): boolean {
  return localStorage.getItem('gf2-struct-group-open-' + key) !== '0';
}
function devSetGroupOpen(key: string, open: boolean): void {
  localStorage.setItem('gf2-struct-group-open-' + key, open ? '1' : '0');
}

/** Appends a group label + body to container and returns the body to fill. */
function makeDevGroup(container: HTMLElement, text: string, key: string, count: number): { label: HTMLElement; body: HTMLElement } {
  const isOpen = devGroupOpen(key);
  const label = document.createElement('div');
  label.className = 'tree-dev-group';
  label.innerHTML = `
    <span class="tree-dev-toggle ${isOpen?'':'closed'}">${treeIcon('chevron')}</span>
    <span class="tree-dev-group-name">${esc2(text)}</span>
    <span class="tree-dev-group-count">${count}</span>`;
  const body = document.createElement('div');
  body.className = 'tree-dev-group-body' + (isOpen ? '' : ' hidden');
  label.addEventListener('click', () => {
    const hidden = body.classList.toggle('hidden');
    label.querySelector('.tree-dev-toggle')?.classList.toggle('closed', hidden);
    devSetGroupOpen(key, !hidden);
  });
  container.appendChild(label);
  container.appendChild(body);
  return { label, body };
}

function renderDevicesList(container?: HTMLElement | null): void {
  if(!container) container = document.getElementById('devices-body');
  if(!container) return;
  container.innerHTML = '';
  const devs = project.devices||[];

  const system = makeDevGroup(container, 'System', 'system', Object.keys(SYSTEM_STRUCT_HINTS).length + 1);
  Object.keys(SYSTEM_STRUCT_HINTS).forEach(name => {
    const dev = devs.find(d => d.name === name);
    system.body.appendChild(dev ? makeDevTypeRow(dev, SYSTEM_STRUCT_HINTS[name]) : makeMissingSystemStructRow(name));
  });
  system.body.appendChild(makeFlowStructRow());

  const userDevs = devs.filter(d => !treeGetApi().isSystemStruct(d.name));
  const user = makeDevGroup(container, 'User', 'user', userDevs.length);
  // Dropping a struct on the "User" label takes it out of its folder.
  devMakeStructDropTarget(user.label, '');
  // Folders first, then structs at the root. A folderId that no longer exists counts as root.
  const folders = devStructFolders();
  const folderIds = new Set(folders.map(f => f.id));
  folders.forEach(f => user.body.appendChild(makeStructFolderItem(f, userDevs.filter(d => d.folderId === f.id))));
  const rootDevs = userDevs.filter(d => !d.folderId || !folderIds.has(d.folderId));
  if(!rootDevs.length && !folders.length){
    const e=document.createElement('div');
    e.className='tree-dev-empty';
    e.textContent='no struct data defined';
    user.body.appendChild(e);
    return;
  }
  rootDevs.forEach(dev => user.body.appendChild(makeDevTypeRow(dev)));
}

// -- Struct folders (one level under User; tree organization only, code generation ignores them) --
type DevStructFolder = GrafcetStudioProject.StructFolder;
const DEV_DRAG_MIME = 'application/x-grafcet-struct';

function devStructFolders(): DevStructFolder[] {
  return project.structFolders || [];
}

function makeStructFolderItem(f: DevStructFolder, devs: DevDeviceType[]): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'tree-dev-folder';
  const isOpen = f.open !== false;
  const head = document.createElement('div');
  head.className = 'tree-dev-type-head tree-dev-folder-head';
  head.innerHTML = `
    <span class="tree-dev-toggle ${isOpen?'':'closed'}">${treeIcon('chevron')}</span>
    ${treeIcon('folder','unit')}
    <span class="tree-dev-type-name">${esc2(f.name)}</span>
    <span class="tree-dev-type-meta">${devs.length}</span>
    <div class="tree-dev-type-acts">
      <button class="tree-dev-btn" onclick="openDeviceTypeModal(null,'${f.id}');event.stopPropagation()" title="Add struct data in this folder">+</button>
      <button class="tree-dev-btn" onclick="renameStructFolder('${f.id}');event.stopPropagation()" title="Rename">✎</button>
      <button class="tree-dev-btn del" onclick="removeStructFolder('${f.id}',event)" title="Delete folder (structs move to User)">✕</button>
    </div>`;
  head.addEventListener('click', () => toggleStructFolderOpen(f.id));
  devMakeStructDropTarget(head, f.id);
  const children = document.createElement('div');
  children.className = 'tree-dev-folder-children' + (isOpen ? '' : ' hidden');
  if (!devs.length) {
    const e = document.createElement('div');
    e.className = 'tree-dev-empty';
    e.textContent = 'empty';
    children.appendChild(e);
  } else {
    devs.forEach(d => children.appendChild(makeDevTypeRow(d)));
  }
  wrap.appendChild(head); wrap.appendChild(children);
  return wrap;
}

/** Makes a row accept dropped user structs; folderId '' means the User root. */
function devMakeStructDropTarget(el: HTMLElement, folderId: string): void {
  const accepts = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).indexOf(DEV_DRAG_MIME) >= 0;
  el.addEventListener('dragover', e => {
    if (!accepts(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    el.classList.add('drop-target');
  });
  el.addEventListener('dragleave', () => el.classList.remove('drop-target'));
  el.addEventListener('drop', e => {
    el.classList.remove('drop-target');
    if (!accepts(e)) return;
    e.preventDefault();
    moveStructToFolder(e.dataTransfer!.getData(DEV_DRAG_MIME), folderId);
  });
}

function moveStructToFolder(devId: string, folderId: string): void {
  const dev = (project.devices || []).find(d => d.id === devId);
  if (!dev || treeGetApi().isSystemStruct(dev.name)) return;
  const folder = folderId ? devStructFolders().find(f => f.id === folderId) : undefined;
  if (folderId && !folder) return;
  if ((dev.folderId || '') === folderId) return;
  runUndoableProjectChange('Moved "' + dev.name + '" to ' + (folder ? folder.name : 'User'), () => {
    if (folder) { dev.folderId = folder.id; folder.open = true; } else delete dev.folderId;
    devSetGroupOpen('user', true);
    saveProject(); renderTree();
  });
}

// Folder names go through the shared name modal (#modal-unit); confirmUnit() hands 'structFolder:*' modes back here.
function addStructFolder(): void {
  unitModalMode = 'structFolder:add';
  document.getElementById('modal-unit-title')!.textContent = 'ADD STRUCT FOLDER';
  const used = new Set(devStructFolders().map(f => f.name.toLowerCase()));
  let n = devStructFolders().length + 1;
  while (used.has(('Folder' + n).toLowerCase())) n++;
  (document.getElementById('modal-unit-name') as HTMLInputElement).value = 'Folder' + n;
  showModal('modal-unit');
  setTimeout(() => (document.getElementById('modal-unit-name') as HTMLInputElement).select(), 60);
}

function renameStructFolder(folderId: string): void {
  const f = devStructFolders().find(x => x.id === folderId);
  if (!f) return;
  unitModalMode = 'structFolder:rename:' + folderId;
  document.getElementById('modal-unit-title')!.textContent = 'RENAME STRUCT FOLDER';
  (document.getElementById('modal-unit-name') as HTMLInputElement).value = f.name;
  showModal('modal-unit');
}

/** Applies the name modal for a 'structFolder:*' mode. Returns false to keep the modal open. */
function confirmStructFolderName(mode: string, name: string): boolean {
  const folders = devStructFolders();
  const parts = mode.split(':');
  const renameId = parts[1] === 'rename' ? parts[2] : '';
  if (folders.some(f => f.id !== renameId && f.name.toLowerCase() === name.toLowerCase())) {
    notifyError('Folder "' + name + '" already exists in Structure.');
    return false;
  }
  if (renameId) {
    const f = folders.find(x => x.id === renameId);
    if (!f) return true;
    f.name = name;
  } else {
    project.structFolders = folders.concat([{ id: 'sfld-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6), name, open: true }]);
    localStorage.setItem('gf2-devices-open', '1');
    devSetGroupOpen('user', true);
    toast('Folder added: ' + name);
  }
  saveProject(); renderTree();
  return true;
}

async function removeStructFolder(folderId: string, e?: Event): Promise<void> {
  if (e) e.stopPropagation();
  const f = devStructFolders().find(x => x.id === folderId);
  if (!f) return;
  const inside = (project.devices || []).filter(d => d.folderId === folderId);
  const detail = inside.length ? ` ${inside.length} struct(s) move to User.` : '';
  if (!(await confirmDialog('Delete folder', `Delete folder "${f.name}"?${detail}`, 'Delete', true))) return;
  runUndoableProjectChange(`Deleted folder "${f.name}"`, () => {
    inside.forEach(d => { delete d.folderId; });
    project.structFolders = devStructFolders().filter(x => x.id !== folderId);
    saveProject(); renderTree();
  });
}

function toggleStructFolderOpen(folderId: string): void {
  const f = devStructFolders().find(x => x.id === folderId);
  if (!f) return;
  f.open = f.open === false;
  saveProject(); renderTree();
}

function makeMissingSystemStructRow(name: string): HTMLElement {
  const head = document.createElement('div');
  head.className = 'tree-dev-type-head is-missing';
  head.title = SYSTEM_STRUCT_HINTS[name] + '\nNot created yet. Click to create it.';
  head.innerHTML = `
    <span class="tree-dev-toggle"></span>
    <span class="tree-dev-dot"></span>
    <span class="tree-dev-type-name">${esc2(name)}</span>
    <span class="tree-dev-type-tag is-system">System</span>
    <span class="tree-dev-type-meta">not created</span>`;
  head.addEventListener('click', () => createSystemStruct(name));
  return head;
}

function createSystemStruct(name: string): void {
  // Unit Station has a fixed signal list; MacroPort/SystemControl signals depend on the template, so start empty.
  const signals = name === 'Unit Station' && typeof PROJECT_UNIT_STRUCT_SIGNALS !== 'undefined'
    ? PROJECT_UNIT_STRUCT_SIGNALS.map(s => ({ id: s.id, name: s.name || s.id, dataType: s.dataType || 'Bool', varType: s.varType || 'Var', comment: s.comment || '' }))
    : [];
  const result = treeGetApi().confirmDeviceType(treeGetContext(), { modalDeviceId: null, name, categoryId: 'cat-other', signals });
  if (!result.ok || !result.value) { notifyError(result.message || 'Unable to create struct data.'); return; }
  saveProject(); renderTree();
  if (typeof openStructTab === 'function') openStructTab(result.value.id);
  toast('Struct Data: ' + name);
}

function makeFlowStructRow(): HTMLElement {
  const schema = GrafcetStudioFlowStruct.getSharedFlowStruct(project);
  const head = document.createElement('div');
  head.className = 'tree-dev-type-head' + (schema.enabled === false ? ' is-missing' : '');
  head.title = FLOW_STRUCT_HINT + (schema.enabled === false ? '\nDisabled.' : '');
  head.innerHTML = `
    <span class="tree-dev-toggle"></span>
    <span class="tree-dev-dot"></span>
    <span class="tree-dev-type-name">${esc2(schema.structTypeName || 'UDT_FlowData')}</span>
    <span class="tree-dev-type-tag is-system">System</span>
    <span class="tree-dev-type-meta">${schema.enabled === false ? 'off' : schema.members.length + ' mem'}</span>`;
  head.addEventListener('click', () => {
    GrafcetStudioFlowStruct.renderSharedFlowStructModal(project, () => {
      syncFlowStructVariables();
      saveProject(); renderTree();
      if (typeof renderGlobalVarTable === 'function') renderGlobalVarTable();
    });
  });
  return head;
}

function makeDevTypeRow(dev: DevDeviceType, systemHint?: string): HTMLElement {
  const isOpen = false;
  const cat = getDevCatById(dev.categoryId||'cat-other');
  const wrap = document.createElement('div');
  wrap.className = 'tree-dev-type';

  const head = document.createElement('div');
  head.className = 'tree-dev-type-head';
  if (systemHint) head.title = systemHint;
  // No chevron: a struct row opens its tab on click and never expands in the tree.
  head.innerHTML = `
    <span class="tree-dev-toggle"></span>
    <span class="tree-dev-dot"></span>
    <span class="tree-dev-type-name">${esc2(dev.name)}</span>
    ${systemHint
      ? '<span class="tree-dev-type-tag is-system">System</span>'
      : `<span class="tree-dev-type-tag" title="${esc2(cat.name)}">${esc2(cat.name)}</span>`}
    <span class="tree-dev-type-meta">${(dev.signals||[]).length} sig</span>
    <div class="tree-dev-type-acts">
      <button class="tree-dev-btn" onclick="openDeviceTypeModal('${dev.id}');event.stopPropagation()" title="Edit">✎</button>
      ${systemHint ? '' : `<button class="tree-dev-btn del" onclick="removeDeviceType('${dev.id}',event)">✕</button>`}
    </div>`;

  const children = document.createElement('div');
  children.className = 'tree-dev-sig-list' + (isOpen?'':' hidden');

  if(!(dev.signals||[]).length){
    const e=document.createElement('div');e.className='tree-dev-empty';e.textContent='no signals';
    children.appendChild(e);
  } else {
    const hdr=document.createElement('div');
    hdr.className='tree-dev-sig-hdr';
    hdr.innerHTML='<span class="sdcol-name">SIGNAL</span><span class="sdcol-type">TYPE</span><span class="sdcol-io">VAR</span><span class="sdcol-cmt">COMMENT</span>';
    children.appendChild(hdr);
    (dev.signals||[]).forEach(sig=>{
      const row=document.createElement('div');
      row.className='tree-dev-sig-row';
      const tc=({Bool:'sig-bool',Int:'sig-int',DInt:'sig-int',UInt:'sig-int',UDInt:'sig-int',Real:'sig-real',LReal:'sig-real',Word:'sig-word',DWord:'sig-word',Byte:'sig-word',String:'sig-word',Time:'sig-word'} as Record<string,string>)[sig.dataType]||'sig-bool';
      const vc=sig.appOnly?'vt-app':({Input:'vt-input',Output:'vt-output',Var:'vt-var'} as Record<string,string>)[sig.varType||'']||'vt-var';
      const vs=sig.appOnly?'APP':({Input:'IN',Output:'OUT',Var:'VAR'} as Record<string,string>)[sig.varType||'']||'VAR';
      row.innerHTML=`
        <span class="sdcol-name" title="${esc2(sig.name)}">${esc2(sig.name)}</span>
        <span class="sdcol-type ${tc}">${esc2(sig.dataType||'Bool')}</span>
        <span class="sdcol-io ${vc}">${vs}</span>
        <span class="sdcol-cmt" title="${esc2(sig.comment||'')}">${esc2(sig.comment||'')}</span>
        <button class="tree-dev-sig-del" onclick="removeDeviceSignal('${dev.id}','${sig.id}',event)" title="Remove">✕</button>`;
      children.appendChild(row);
    });
  }

  head.addEventListener('click',()=>{
    if(typeof openStructTab === 'function') openStructTab(dev.id);
    else openDeviceTypeModal(dev.id);
  });
  // User structs can be dragged onto a folder row (or the User label) to regroup them.
  if (!systemHint) {
    head.draggable = true;
    head.addEventListener('dragstart', e => {
      e.dataTransfer?.setData(DEV_DRAG_MIME, dev.id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      head.classList.add('dragging');
    });
    head.addEventListener('dragend', () => head.classList.remove('dragging'));
  }

  wrap.appendChild(head); wrap.appendChild(children);
  return wrap;
}

// -- PLC configuration modal ---------------------------------
function openPlcConfigModal(): void {
  const cfg: DevPlcConfig = project.plcConfig || {};
  let el = document.getElementById('modal-plc-config');
  if (el) el.remove();
  el = document.createElement('div');
  el.id = 'modal-plc-config';
  el.className = 'modal-bg';

  const plcOptionsCatalog = [
    { name: 'Siemens S7-1200', deviceCode: '' },
    { name: 'Siemens S7-1500', deviceCode: '' },
    { name: 'Modbus TCP', deviceCode: '' },
    { name: 'Omron', deviceCode: '' },
    { name: 'Mitsubishi', deviceCode: '' },
    { name: 'KV-NC32', deviceCode: '128' },
    { name: 'KV-N40', deviceCode: '133' },
    { name: 'KV-NC60', deviceCode: '132' },
    { name: 'KV-5500', deviceCode: '53' },
    { name: 'KV-7500', deviceCode: '55' },
    { name: 'KV-8000', deviceCode: '57' }
  ];
  const currentType = String(cfg.type || cfg.name || 'Siemens S7-1200');
  const plcOptions = plcOptionsCatalog.map(item => `<option value="${esc2(item.name)}" data-device-code="${esc2(item.deviceCode)}" ${currentType===item.name?'selected':''}>${esc2(item.name)}${item.deviceCode ? ' (DEVICE:' + esc2(item.deviceCode) + ')' : ''}</option>`).join('');
  const currentDeviceCode = String(cfg.deviceCode ?? (plcOptionsCatalog.find(item => item.name === currentType)?.deviceCode || '')).trim();

  el.innerHTML = `
    <div class="modal dlg-modal dlg-w-520">
      <div class="dlg-head">
        <span class="dlg-head-icon">${treeIcon('plc','plc')}</span>
        <span class="dlg-head-title">PLC Configuration</span>
      </div>
      <div class="dlg-grid-2">
        <div class="dlg-span-all">
          <div class="dev-field-lbl">Name / Model PLC</div>
          <input id="plc-modal-name" type="text" placeholder="Model PLC" value="${esc2(cfg.name || project.plcName || project.machineName || 'Model PLC')}" class="dlg-input">
        </div>
        <div class="dlg-span-all">
          <div class="dev-field-lbl">PLC</div>
          <select id="plc-modal-type" class="dlg-input">
            ${plcOptions}
          </select>
        </div>
        <div>
          <div class="dev-field-lbl">Device code</div>
          <input id="plc-modal-device-code" type="text" placeholder="e.g. 128" value="${esc2(currentDeviceCode)}" class="dlg-input">
        </div>
        <div>
          <div class="dev-field-lbl">IP Address</div>
          <input id="plc-modal-ip" type="text" placeholder="192.168.0.1" value="${esc2(cfg.ip || '')}" class="dlg-input">
        </div>
        <div>
          <div class="dev-field-lbl">Port</div>
          <input id="plc-modal-port" type="number" min="0" placeholder="102" value="${esc2(cfg.port ?? '102')}" class="dlg-input">
        </div>
        <div>
          <div class="dev-field-lbl">Rack</div>
          <input id="plc-modal-rack" type="number" min="0" placeholder="0" value="${esc2(cfg.rack ?? '0')}" class="dlg-input">
        </div>
        <div>
          <div class="dev-field-lbl">Slot</div>
          <input id="plc-modal-slot" type="number" min="0" placeholder="1" value="${esc2(cfg.slot ?? '1')}" class="dlg-input">
        </div>
        <div class="dlg-span-all">
          <div class="dev-field-lbl">Timeout</div>
          <input id="plc-modal-timeout" type="number" min="0" placeholder="3000" value="${esc2(cfg.timeout ?? '3000')}" class="dlg-input">
        </div>
      </div>
      <div class="dlg-actions">
        <button class="btn" onclick="plcConnect()">Connect</button>
        <button class="btn" onclick="plcDisconnect()">Disconnect</button>
        <button class="btn" onclick="plcPingTest()">Ping Test</button>
      </div>
      <div class="dlg-foot">
        <button class="btn" onclick="closeModal('modal-plc-config')">Cancel</button>
        <button class="btn a" onclick="confirmPlcConfig()">Save</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  showModal('modal-plc-config');
  const plcTypeEl = document.getElementById('plc-modal-type') as HTMLSelectElement | null;
  const plcDeviceCodeEl = document.getElementById('plc-modal-device-code') as HTMLInputElement | null;
  const syncPlcDeviceCode = (): void => {
    if (!plcTypeEl || !plcDeviceCodeEl) return;
    const selected = plcTypeEl.selectedOptions && plcTypeEl.selectedOptions[0];
    const code = String(selected?.getAttribute('data-device-code') || '').trim();
    if (code) plcDeviceCodeEl.value = code;
  };
  plcTypeEl?.addEventListener('change', syncPlcDeviceCode);
  setTimeout(()=>document.getElementById('plc-modal-name')?.focus(),80);
}

function confirmPlcConfig(): void {
  const name = ((document.getElementById('plc-modal-name') as HTMLInputElement).value || '').trim() || 'Model PLC';
  project.plcConfig = {
    name,
    type: (document.getElementById('plc-modal-type') as HTMLSelectElement).value,
    deviceCode: ((document.getElementById('plc-modal-device-code') as HTMLInputElement).value || '').trim(),
    ip: ((document.getElementById('plc-modal-ip') as HTMLInputElement).value || '').trim(),
    port: (document.getElementById('plc-modal-port') as HTMLInputElement).value,
    rack: (document.getElementById('plc-modal-rack') as HTMLInputElement).value,
    slot: (document.getElementById('plc-modal-slot') as HTMLInputElement).value,
    timeout: (document.getElementById('plc-modal-timeout') as HTMLInputElement).value
  };
  project.plcName = name;
  saveProject(); renderTree();
  closeModal('modal-plc-config');
  toast('PLC configuration saved');
}

function plcConnect(): void {
  toast('PLC connect command is ready');
}

function plcDisconnect(): void {
  toast('PLC disconnect command is ready');
}

function plcPingTest(): void {
  const ip = ((document.getElementById('plc-modal-ip') as HTMLInputElement | null)?.value || '').trim();
  toast(ip ? 'Ping Test: ' + ip : 'Ping Test: enter IP Address');
}
// -- Device type modal -------------------------------------
let _devModalDevId: string | null = null;

function openDeviceTypeModal(devId: string | null, folderId?: string): void {
  _devModalDevId=devId;
  const dev=devId?(project.devices||[]).find(d=>d.id===devId):null;

  // Folder picker: only when folders exist and this is not a system struct.
  const folders = devStructFolders();
  const selFolderId = dev ? (dev.folderId || '') : (folderId || '');
  const folderField = folders.length && !(dev && treeGetApi().isSystemStruct(dev.name))
    ? `<div class="dlg-col-fixed">
          <div class="dev-field-lbl">Folder</div>
          <select id="dev-modal-folder" class="dlg-input">
            <option value="">- none -</option>
            ${folders.map(f => `<option value="${f.id}" ${selFolderId===f.id?'selected':''}>${esc2(f.name)}</option>`).join('')}
          </select>
        </div>`
    : '';

  let el=document.getElementById('modal-device-type');
  if(el) el.remove();
  el=document.createElement('div');
  el.id='modal-device-type';
  el.className='modal-bg';

  const selCatId = dev?.categoryId || 'cat-cylinder';
  const typeOptions = DEV_BUILTIN_CATS.map(c=>
    `<option value="${c.id}" ${selCatId===c.id?'selected':''}>${c.icon} ${esc2(c.name)}</option>`
  ).join('');

  el.innerHTML=`
    <div class="modal dlg-modal dlg-w-800">
      <div class="dlg-head">
        <span class="dlg-head-title">${devId?'Edit':'New'} Struct Data</span>
      </div>
      <div class="dlg-row">
        <div class="dlg-col-grow">
          <div class="dev-field-lbl">Struct data name</div>
          <input id="dev-modal-name" type="text" placeholder="e.g. CylA, MotorConv..." class="dlg-input">
        </div>
        <div class="dlg-col-fixed">
          <div class="dev-field-lbl">Type</div>
          <select id="dev-modal-cat" class="dlg-input">
            ${typeOptions}
          </select>
        </div>
        ${folderField}
      </div>
      <div class="dlg-section-bar">
        <span class="dlg-section-title">Signals</span>
        <button class="btn btn-cyan btn-sm" onclick="devModalAddRow()">+ Add Signal</button>
      </div>
      <div class="dlg-scroll">
        <table class="dev-sig-table">
          <thead><tr>
            <th class="col-name">Signal name</th>
            <th class="col-type">Data type</th>
            <th class="col-var">Variable type</th>
            <th class="col-app" title="App only: the value is kept per instance in GrafcetStudio and never declared on the PLC">App only</th>
            <th class="col-addr">Address</th>
            <th>Comment</th>
            <th class="col-del"></th>
          </tr></thead>
          <tbody id="dev-modal-tbody"></tbody>
        </table>
      </div>
      <div class="dlg-foot">
        <button class="btn" onclick="closeModal('modal-device-type')">Cancel</button>
        <button class="btn a" onclick="confirmDeviceType()">Save</button>
      </div>
    </div>`;
  document.body.appendChild(el);

  const nameInput = document.getElementById('dev-modal-name') as HTMLInputElement;
  nameInput.value = dev?.name||'';
  if (dev && treeGetApi().isSystemStruct(dev.name)) {
    nameInput.readOnly = true;
    nameInput.title = 'System struct: codegen looks it up by this exact name.';
  }

  const sigs = dev?.signals||[];
  if(sigs.length) sigs.forEach(s=>devModalAddRow(s));
  else { devModalAddRow(); devModalAddRow(); }

  showModal('modal-device-type');
  setTimeout(()=>document.getElementById('dev-modal-name')?.focus(),80);
}

// Data type options: primitives, then structs this struct may hold. Structs that would break a
// nesting rule stay visible but disabled, with the reason as tooltip.
function devModalTypeOptions(sig?: DevDeviceSignal): string {
  const nesting = GrafcetStudioStructNesting;
  const devices = project.devices || [];
  const current = sig ? nesting.findSignalType(devices, sig) : undefined;
  const selected = current ? 'struct:' + current.id : (sig?.dataType || 'Bool');
  const primitives = nesting.PRIMITIVE_TYPES
    .map(t => `<option value="${t}" ${selected===t?'selected':''}>${t}</option>`).join('');
  const parent = _devModalDevId ? devices.find(d => d.id === _devModalDevId) || null : null;
  if (parent && nesting.isSystemStructName(parent.name)) return primitives;
  const parentName = ((document.getElementById('dev-modal-name') as HTMLInputElement | null)?.value || '').trim();
  const structs = devices
    .filter(d => d && d.id !== _devModalDevId && !nesting.isSystemStructName(d.name))
    .map(d => {
      const value = 'struct:' + d.id;
      const check = nesting.canContain(devices, parent, parentName, d);
      const blocked = !check.ok && value !== selected;
      return `<option value="${value}" ${value===selected?'selected':''} ${blocked?'disabled':''} title="${esc2(check.ok ? '' : check.message || '')}">${esc2(d.name)}</option>`;
    }).join('');
  return primitives + (structs ? `<optgroup label="Struct (max ${nesting.MAX_DEPTH} levels)">${structs}</optgroup>` : '');
}

function devModalSyncRowType(tr: HTMLTableRowElement): void {
  const isStruct = String((tr.querySelector('[data-f="dataType"]') as HTMLSelectElement).value).indexOf('struct:') === 0;
  const appBox = tr.querySelector('[data-f="appOnly"]') as HTMLInputElement | null;
  // A struct-typed member cannot be app-only: its leaves decide for themselves.
  if (appBox) { appBox.disabled = isStruct; if (isStruct) appBox.checked = false; }
  const appOnly = !!appBox && appBox.checked;
  const varSel = tr.querySelector('[data-f="varType"]') as HTMLSelectElement | null;
  if (varSel) { varSel.disabled = appOnly; if (appOnly) varSel.value = 'Var'; }
  const addr = tr.querySelector('[data-f="address"]') as HTMLInputElement | null;
  if (!addr) return;
  addr.disabled = isStruct || appOnly;
  addr.placeholder = isStruct ? 'set per member in Variables' : appOnly ? 'value per instance in Variables' : '%IX0.0 / %QX0.0';
  if (isStruct || appOnly) addr.value = '';
}

function devModalAddRow(sig?: DevDeviceSignal): void {
  const tbody=document.getElementById('dev-modal-tbody');
  if(!tbody) return;
  const sid=sig?.id||'';
  const tr=document.createElement('tr');
  tr.dataset.sigId=sid;
  tr.innerHTML=`
    <td><input class="dev-sig-input" placeholder="LSL" value="${esc2(sig?.name||'')}" data-f="name"></td>
    <td>
      <select class="dev-sig-select" data-f="dataType">
        ${devModalTypeOptions(sig)}
      </select>
    </td>
    <td>
      <select class="dev-sig-select is-plain" data-f="varType">
        <option value="Input"  ${(sig?.varType||'Input')==='Input' ?'selected':''}>Input</option>
        <option value="Output" ${(sig?.varType||'')==='Output'?'selected':''}>Output</option>
        <option value="Var"    ${(sig?.varType||'')==='Var'   ?'selected':''}>Var</option>
      </select>
    </td>
    <td class="col-app"><input type="checkbox" data-f="appOnly" ${sig?.appOnly?'checked':''} title="App only: value per instance, not declared on the PLC"></td>
    <td><input class="dev-sig-input is-addr" placeholder="%IX0.0 / %QX0.0" value="${esc2(sig?.address||'')}" data-f="address"></td>
    <td><input class="dev-sig-input is-comment" placeholder="e.g. Lower limit sensor" value="${esc2(sig?.comment||'')}" data-f="comment"></td>
    <td><button class="dev-del-row" onclick="this.closest('tr').remove()">✕</button></td>`;
  tbody.appendChild(tr);
  (tr.querySelector('[data-f="dataType"]') as HTMLSelectElement).addEventListener('change', () => devModalSyncRowType(tr));
  (tr.querySelector('[data-f="appOnly"]') as HTMLInputElement).addEventListener('change', () => devModalSyncRowType(tr));
  devModalSyncRowType(tr);
}

function confirmDeviceType(): void {
  const name=((document.getElementById('dev-modal-name') as HTMLInputElement).value||'').trim();
  if(!name){notifyError('Please enter a struct data name.');return;}
  const catId=(document.getElementById('dev-modal-cat') as HTMLSelectElement).value;
  const signals=Array.from(document.getElementById('dev-modal-tbody')!.querySelectorAll('tr')).map(tr=>{
    const typeValue = (tr.querySelector('[data-f="dataType"]') as HTMLSelectElement).value;
    const nestedTypeId = typeValue.indexOf('struct:') === 0 ? typeValue.slice('struct:'.length) : '';
    const appOnly = !nestedTypeId && !!(tr.querySelector('[data-f="appOnly"]') as HTMLInputElement | null)?.checked;
    return {
      appOnly,
      id: String(tr.dataset.sigId || '').trim(),
      name: (tr.querySelector('[data-f="name"]') as HTMLInputElement).value.trim(),
      dataType: nestedTypeId ? '' : typeValue,
      nestedTypeId,
      varType: (tr.querySelector('[data-f="varType"]') as HTMLSelectElement).value,
      address: nestedTypeId ? '' : (tr.querySelector('[data-f="address"]') as HTMLInputElement | null)?.value.trim() || '',
      comment: (tr.querySelector('[data-f="comment"]') as HTMLInputElement).value.trim()
    };
  });
  const result = treeGetApi().confirmDeviceType(treeGetContext(), {
    modalDeviceId: _devModalDevId,
    name,
    categoryId: catId,
    signals
  });
  if (!result.ok) { notifyError(result.message || 'Unable to save struct data.'); return; }
  const folderSel = document.getElementById('dev-modal-folder') as HTMLSelectElement | null;
  if (folderSel && result.value) {
    const fid = folderSel.value;
    if (fid && !treeGetApi().isSystemStruct(result.value.name) && devStructFolders().some(f => f.id === fid)) result.value.folderId = fid;
    else delete result.value.folderId;
  }
  saveProject(); renderTree();
  closeModal('modal-device-type');
  toast('Struct Data: '+name);
}
async function removeDeviceType(devId: string, e?: Event): Promise<void> {
  if(e)e.stopPropagation();
  const d=(project.devices||[]).find(x=>x.id===devId);
  if(!(await confirmDialog('Delete struct data', `Delete struct data "${d?.name}"?`, 'Delete', true))) return;
  runUndoableProjectChange(`Deleted struct data "${d?.name}"`, () => {
    const result = treeGetApi().removeDeviceType(treeGetContext(), devId);
    if (!result.ok) { notifyError(result.message || 'Unable to delete struct data.'); return false; }
    saveProject(); renderTree();
    return true;
  });
}
function removeDeviceSignal(devId: string, sigId: string, e?: Event): void {
  if(e)e.stopPropagation();
  const d=(project.devices||[]).find(x=>x.id===devId);
  if(!d)return;
  d.signals=(d.signals||[]).filter(s=>s.id!==sigId);
  saveProject(); renderTree();
}

// -- Struct JSON Export / Import --------------------------------

function exportStructData(devId: string): void {
  const dev = (project.devices || []).find(d => d.id === devId);
  if (!dev) { toast('Struct data not found'); return; }
  const payload = {
    exportedFrom: 'GrafectStudio',
    version: 1,
    struct: dev
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = (dev.name || 'struct') + '.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  toast('Exported: ' + dev.name);
}

function triggerStructImport(): void {
  const input = document.getElementById('struct-import-input') as HTMLInputElement | null;
  if (input) { input.value = ''; input.click(); }
}

function handleStructImport(event: Event): void {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const data = JSON.parse(e.target?.result as string);
      // Support both wrapped format { struct: {...} } and raw device object
      const incoming = data.struct || data;
      if (!incoming || typeof incoming !== 'object' || !incoming.name) {
        notifyError('Invalid struct JSON: missing "name" field.'); return;
      }
      if (!project.devices) project.devices = [];
      const existingIdx = project.devices.findIndex(d => d.name === incoming.name);
      if (existingIdx >= 0) {
        // Same name → replace, keep existing id and tree folder
        const prev = project.devices[existingIdx];
        const next = { ...incoming, id: prev.id };
        if (prev.folderId) next.folderId = prev.folderId; else delete next.folderId;
        project.devices[existingIdx] = next;
      } else {
        // New name → add; a folderId from another project means nothing here
        const next = { ...incoming, id: 'dev-' + Date.now() };
        if (!devStructFolders().some(f => f.id === next.folderId)) delete next.folderId;
        project.devices.push(next);
      }
      saveProject();
      renderTree();
      const devAfter = project.devices.find(d => d.name === incoming.name);
      if (devAfter && typeof openStructTab === 'function') (openStructTab as Function)(devAfter.id);
      toast('Imported struct: ' + incoming.name);
    } catch (err) {
      notifyError('Failed to parse JSON: ' + (err as Error).message);
    }
  };
  reader.readAsText(file);
}
