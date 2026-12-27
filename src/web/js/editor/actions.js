"use strict";

// ═══════════════════════════════════════════════════════════
//  ACTION QUALIFIERS — IEC 61131-3
// ═══════════════════════════════════════════════════════════
const ACT_QUALIFIERS = ['N','S','R','P','P0','L','D','SD','DS','SL'];
const ACT_QUAL_COLORS = {
  N:'#4fa3e3', S:'#39d353', R:'#e35a4f', P:'#f5a623',
  P0:'#f5a623', L:'#22d3ee', D:'#a78bfa', SD:'#39d353',
  DS:'#a78bfa', SL:'#22d3ee'
};
const ACT_TIME_NEEDED = new Set(['L','D','SD','DS','SL']);

// ═══════════════════════════════════════════════════════════
//  ASSIGNMENT ACTIONS — "State := 5"
//  IEC 60848 stored actions: P = on activation (↑), P0 = on deactivation (↓).
//  IEC 61131-3: N = assigned every scan while the step is active.
// ═══════════════════════════════════════════════════════════
const ACT_ASSIGN_QUALIFIERS = new Set(['N','P','P0']);
const ACT_ASSIGN_RE = /^\s*([^:=\s][^:=]*?)\s*:=\s*(.*?)\s*;?\s*$/;

// "State := 5" -> {target:'State', value:'5'}; null when the text is not an assignment.
function parseActAssignment(text) {
  const m = ACT_ASSIGN_RE.exec(String(text||''));
  return m ? { target: m[1], value: m[2] } : null;
}

function actHasValue(act) {
  return !!act && act.value != null && String(act.value).trim() !== '';
}

function actAssignmentText(act) {
  return (act.variable || (act.address ? '@'+act.address : '')) + ' := ' + String(act.value).trim();
}

// Qualifier column label: assignments on activation/deactivation use the IEC 60848 arrows.
function actQualifierLabel(act) {
  const q = act.qualifier || 'N';
  if(actHasValue(act)){
    if(q === 'P') return '↑';
    if(q === 'P0') return '↓';
  }
  return q;
}

// Returns a problem description for an assignment action, or '' when it is fine.
function actAssignmentIssue(act) {
  if(!actHasValue(act)) return '';
  const q = act.qualifier || 'N';
  const target = String(act.variable || act.address || '').trim();
  if(!target) return 'Assignment has no target variable.';
  if(!ACT_ASSIGN_QUALIFIERS.has(q))
    return `Qualifier ${q} cannot assign a value. Use P (on activation), P0 (on deactivation) or N (every scan).`;
  if(q === 'N'){
    const esc = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if(new RegExp('(^|[^A-Za-z0-9_.])' + esc + '($|[^A-Za-z0-9_])').test(String(act.value)))
      return `N runs every scan, so "${target} := ${String(act.value).trim()}" changes ${target} on every scan. Use P to assign once on activation.`;
  }
  return '';
}

// Get actions as [{qualifier,variable,address,time}] array.
function getStepActions(s) {
  if(!s) return [];
  if(Array.isArray(s.actions)) return s.actions;
  return [];
}

// Render the action editor in the right panel
function renderActEditor(s) {
  const list = document.getElementById('act-list');
  if(!list) return;
  list.innerHTML='';
  const acts = getStepActions(s);
  updateVarDatalist();
  acts.forEach((act,i)=>{
    list.appendChild(makeActRow(act, i, s.id));
  });
}

// HTML of the last list written to #var-datalist. The list is rebuilt as a string and the DOM is only
// touched when it changed: re-creating thousands of <option>s on every step click lagged on large projects.
let _varDatalistHtml = null;

function updateVarDatalist() {
  const dl = document.getElementById('var-datalist');
  if(!dl) return;
  // Collect vars from ALL diagrams in the project (global scope)
  const seen = new Set();
  const html = [];
  const opt = (value, label) => html.push('<option value="'+esc2(value)+'" label="'+esc2(label)+'"></option>');
  const devices=project.devices||[];
  const nest=window.GrafcetStudioStructNesting;
  const leavesByType=new Map(); // each struct type is flattened once per update
  const leavesOf = devType => {
    let leaves=leavesByType.get(devType);
    if(!leaves){
      leaves=nest&&nest.flattenSignals ? nest.flattenSignals(devices, devType) : (devType.signals||[]);
      leavesByType.set(devType, leaves);
    }
    return leaves;
  };
  const addVar = (v, unitName) => {
    const suffix = unitName ? ` [${unitName}]` : '';
    if(v.label && !seen.has('lbl:'+v.label)){
      seen.add('lbl:'+v.label);
      opt(v.label, (v.address?v.address+' | ':'')+v.comment+suffix);
    }
    if(v.address && !seen.has('addr:'+v.address)){
      seen.add('addr:'+v.address);
      opt(v.address, (v.label?v.label+' | ':'')+v.comment+suffix);
    }
    // For device type instances: add per-signal addresses too (nested struct leaves included)
    if(v.signalAddresses){
      const devType=devices.find(d=>d.name===(v.format||''));
      if(devType){
        leavesOf(devType).forEach(sig=>{
          if(sig.appOnly) return; // app-only value (e.g. Alarm.Device), not a PLC operand
          const addr=v.signalAddresses[sig.id];
          const sigLabel=(v.label||'?')+'.'+sig.name;
          if(sigLabel && !seen.has('lbl:'+sigLabel)){
            seen.add('lbl:'+sigLabel);
            opt(sigLabel, (addr?addr+' | ':'')+sig.comment+suffix);
          }
          if(addr && !seen.has('addr:'+addr)){
            seen.add('addr:'+addr);
            opt(addr, (sigLabel?sigLabel+' | ':'')+sig.comment+suffix);
          }
        });
      }
    }
  };

  // Current diagram first (highest priority)
  getVars().forEach(v => addVar(v, ''));

  // All other diagrams (loaded once per active diagram / diagram list, then cached)
  getOtherDiagramVars().forEach(e => addVar(e.v, e.unitName));

  const next = html.join('');
  if(next === _varDatalistHtml && dl.childElementCount === html.length) return;
  _varDatalistHtml = next;
  dl.innerHTML = next;
}

// While "Var := value" is typed the row suggests the project's constants; before ":=" the variables.
function updateActSuggestions(vInp) {
  const options = window.GrafcetStudioConstants ? GrafcetStudioConstants.assignOptions(vInp.value, project.constants) : null;
  const dl = document.getElementById('const-datalist');
  const list = options && dl ? 'const-datalist' : 'var-datalist';
  if(vInp.getAttribute('list') !== list) vInp.setAttribute('list', list);
  if(options && dl) dl.innerHTML = options.map(o => '<option value="'+esc2(o.value)+'" label="'+esc2(o.label)+'"></option>').join('');
}

let _otherVarsCache = null;
function getOtherDiagramVars() {
  const key = activeDiagramId + '|' + (project.diagrams||[]).map(d => d.id + ':' + (d.unit||d.name||'')).join(',');
  if(_otherVarsCache && _otherVarsCache.key === key) return _otherVarsCache.list;
  const list = [];
  (project.diagrams||[]).forEach(diag => {
    if(diag.id === activeDiagramId) return; // current diagram is read live
    const raw = loadDiagramData(diag.id);
    if(!raw?.state?.vars) return;
    const unitName = diag.unit || diag.name || '';
    raw.state.vars.forEach(v => list.push({ v, unitName }));
  });
  _otherVarsCache = { key, list };
  return list;
}
function invalidateVarDatalistCache() { _otherVarsCache = null; }

function makeActRow(act, idx, stepId) {
  const row = document.createElement('div');
  row.className = 'act-row';
  row.dataset.idx = idx;

  // Qualifier select
  const qSel = document.createElement('select');
  qSel.className = 'act-qual';
  qSel.title = 'Action qualifier';
  ACT_QUALIFIERS.forEach(q=>{
    const o=document.createElement('option'); o.value=q; o.textContent=q;
    if(q===act.qualifier) o.selected=true;
    qSel.appendChild(o);
  });
  qSel.style.color = ACT_QUAL_COLORS[act.qualifier||'N'];
  qSel.addEventListener('change', ()=>{
    qSel.style.color = ACT_QUAL_COLORS[qSel.value];
    timeInp.classList.toggle('visible', ACT_TIME_NEEDED.has(qSel.value));
    saveActRow(stepId);
  });
  row.appendChild(qSel);

  // Variable input with datalist; "Var := value" makes an assignment action
  const vInp = document.createElement('input');
  vInp.type='text'; vInp.className='act-var';
  vInp.value = actHasValue(act) ? actAssignmentText(act) : (act.variable || act.address || '');
  vInp.placeholder = 'variable / address / Var := value';
  vInp.setAttribute('list','var-datalist');
  vInp.setAttribute('autocomplete','off');
  vInp.addEventListener('focus', ()=>updateActSuggestions(vInp));
  vInp.addEventListener('input', ()=>{ updateActSuggestions(vInp); saveActRow(stepId); });
  vInp.addEventListener('keydown', e=>{
    if(e.key==='Enter'){ e.preventDefault(); actAddRow(); }
    if(e.key==='Delete'&&e.ctrlKey){ e.preventDefault(); actDelRow(stepId,idx); }
  });
  row.appendChild(vInp);

  // Time input (for L/D/SD/DS/SL)
  const timeInp = document.createElement('input');
  timeInp.type='text'; timeInp.className='act-time';
  timeInp.value=act.time||''; timeInp.placeholder='t#500ms';
  if(ACT_TIME_NEEDED.has(act.qualifier)) timeInp.classList.add('visible');
  timeInp.addEventListener('input', ()=>saveActRow(stepId));
  row.appendChild(timeInp);

  // Delete button
  const del = document.createElement('button');
  del.className='act-del'; del.textContent='✕'; del.title='Remove (Ctrl+Del)';
  del.addEventListener('click', ()=>actDelRow(stepId, idx));
  row.appendChild(del);

  // Attach refs for saveActRow
  row._qSel=qSel; row._vInp=vInp; row._timeInp=timeInp;
  markActRowIssue(row, act);
  return row;
}

function markActRowIssue(row, act) {
  const issue = actAssignmentIssue(act);
  row.classList.toggle('act-invalid', !!issue);
  if(row._vInp) row._vInp.title = issue || (actHasValue(act) ? 'Assignment: ' + actAssignmentText(act) : '');
}

function saveActRow(stepId) {
  const s = state.steps.find(x=>x.id===stepId);
  if(!s) return;
  const rows = document.querySelectorAll('#act-list .act-row');
  const acts = [];
  const vars=getVars();
  rows.forEach(row=>{
    const q=row._qSel?.value||'N';
    const text=row._vInp?.value||'';
    const t=row._timeInp?.value||'';
    const assign=parseActAssignment(text);
    const v=assign ? assign.target : text;
    // Resolve address: check if v is a label or address from var table
    const byLabel=vars.find(x=>x.label&&x.label===v);
    const byAddr=vars.find(x=>x.address&&x.address===v);
    const act={
      qualifier:q,
      variable: byLabel?byLabel.label : byAddr?byAddr.label||v : v,
      address:  byLabel?byLabel.address : byAddr?byAddr.address : '',
      time:     t
    };
    if(assign) act.value=assign.value;
    markActRowIssue(row, act);
    acts.push(act);
  });
  s.actions = acts;
  afterChange();
}

function actAddRow() {
  const id=[...selIds][0]; if(!id) return;
  const s=state.steps.find(x=>x.id===id); if(!s) return;
  const acts=getStepActions(s);
  acts.push({qualifier:'N',variable:'',address:'',time:''});
  s.actions=acts; afterChange();
  // Re-render and focus last input
  renderActEditor(s);
  setTimeout(()=>{
    const rows=document.querySelectorAll('#act-list .act-row');
    if(rows.length){ const last=rows[rows.length-1]; const inp=last.querySelector('.act-var'); if(inp)inp.focus(); }
  },30);
}

function actDelRow(stepId, idx) {
  const s=state.steps.find(x=>x.id===stepId); if(!s) return;
  const acts=getStepActions(s);
  acts.splice(idx,1); s.actions=acts; afterChange();
  renderActEditor(s);
}

