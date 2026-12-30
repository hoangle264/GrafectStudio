"use strict";

// ═══════════════════════════════════════════════════════════
//  ELEMENT CREATION
// ═══════════════════════════════════════════════════════════
function addStep(x,y,init=false, kind='normal', macroFlowId=null){
  if(flowEditBlocked()) return null;
  const id='S'+(nextId++);
  const isMacro = kind === 'macro';
  state.steps.push({id,x:snap(x-SW/2),y:snap(y-SH/2),number:Math.max(1, nextStepNum++),label:isMacro?'Macro Step':'',actions:[],initial:init,kind:isMacro?'macro':'normal',macroFlowId:isMacro?null:macroFlowId});
  afterChange(); return id;
}
function addMacroStep(x,y){
  return addStep(x, y, false, 'macro', null);
}
function addTransition(x,y){
  if(flowEditBlocked()) return null;
  const id='T'+(nextId++);
  state.transitions.push({id,x:snap(x-TW/2),y:snap(y-TH/2),condition:'',label:''});
  afterChange(); return id;
}
function addParallel(x,y,type){
  if(flowEditBlocked()) return null;
  if(isNumericFlow()){ toast('Numeric step mode has one step register per flow: AND branches are not allowed. Split them into separate flows.',{kind:'warn'}); return null; }
  const id='B'+(nextId++);
  state.parallels.push({id,x:snap(x-100),y:snap(y),type,width:200,ports:3});
  afterChange(); return id;
}
function addConn(from,fromPort,to,toPort){
  if(flowEditBlocked()) return false;
  const ft=getElType(from), tt=getElType(to);
  // Validate
  const ok=(ft==='step'&&tt==='transition')||(ft==='transition'&&tt==='step')||
           (ft==='step'&&tt==='parallel')||(ft==='parallel'&&tt==='step')||
           (ft==='transition'&&tt==='parallel')||(ft==='parallel'&&tt==='transition');
  if(!ok){toast('⚠ Invalid connection: Step↔Transition or Step/Trans↔ParallelBar');return false;}
  if(state.connections.find(c=>c.from===from&&c.to===to&&c.fromPort===fromPort&&c.toPort===toPort)){
    toast('⚠ Duplicate connection');return false;
  }
  state.connections.push({id:'C'+(nextId++),from,fromPort:fromPort||'bottom',to,toPort:toPort||'top'});
  afterChange(); return true;
}
// ═══════════════════════════════════════════════════════════
//  QUICK ADD — append Transition+Step below a step, or build a
//  straight (non-branching) flow of N steps in one undo entry.
// ═══════════════════════════════════════════════════════════
const QA_GAP = 40; // vertical gap between chained elements
function _qaPushStep(cx,top,init){
  const id='S'+(nextId++);
  state.steps.push({id,x:snap(cx-SW/2),y:snap(top),number:Math.max(1, nextStepNum++),label:'',actions:[],initial:!!init,kind:'normal',macroFlowId:null});
  return state.steps[state.steps.length-1];
}
function _qaPushTrans(cx,top){
  const id='T'+(nextId++);
  // x is not grid-snapped: TW isn't a multiple of GRID, snapping would shift it off the step's centre line.
  state.transitions.push({id,x:cx-TW/2,y:snap(top),condition:'',label:''});
  return state.transitions[state.transitions.length-1];
}
function _qaPushConn(from,to){
  state.connections.push({id:'C'+(nextId++),from,fromPort:'bottom',to,toPort:'top'});
}
function _qaHasOutgoing(id){
  return state.connections.some(c=>c.from===id&&(c.fromPort||'bottom')==='bottom');
}
// ═══════════════════════════════════════════════════════════
//  LAST STEP — the step after which the flow has run through (tick "Last step"). One per flow. It keeps a
//  transition below for its condition; that one leads to no step, the canvas draws a line back to the initial step.
// ═══════════════════════════════════════════════════════════
function setLastStep(id, on){
  if(flowEditBlocked()){ updateProps(); return; }
  const s=state.steps.find(x=>x.id===id); if(!s) return;
  const before=state.steps.filter(x=>x.last && x!==s);
  if(on){
    before.forEach(_lastClear);
    _lastMark(s);
  } else _lastClear(s);
  afterChange(); updateProps();
  if(on && before.length) toast(`Last step is now step ${s.number} (was ${before.map(x=>x.number).join(', ')})`);
}
// Marks a step and gives it a transition to type the condition in, unless something already follows it.
function _lastMark(s){
  s.last=true;
  if(state.connections.some(c=>c.from===s.id)) return;
  _qaPushConn(s.id, _qaPushTrans(s.x+SW/2, s.y+SH+QA_GAP).id);
}
// Unmarks a step; a transition below it that is still blank and leads nowhere goes too.
function _lastClear(s){
  delete s.last;
  const blank=new Set(state.transitions.filter(t=>!t.condition && !t.label
    && state.connections.some(c=>c.from===s.id && c.to===t.id)
    && !state.connections.some(c=>c.from===t.id || c.to===t.id && c.from!==s.id)).map(t=>t.id));
  state.transitions=state.transitions.filter(t=>!blank.has(t.id));
  state.connections=state.connections.filter(c=>!blank.has(c.to));
}
// The last step when `srcId` (it, or its transition) is the only way out of it, else null: a step added there is the new last one.
function _lastBefore(srcId){
  const s=state.steps.find(x=>x.last); if(!s) return null;
  if(s.id===srcId) return s;
  const outs=state.connections.filter(c=>c.from===s.id);
  return outs.length && outs.every(c=>c.to===srcId) ? s : null;
}
function _lastMove(from, to){
  if(!from) return '';
  delete from.last;
  _lastMark(to);
  return `Last step is now step ${to.number}`;
}
// Selected step → add Transition + Step below; selected transition → add Step below.
function quickAppend(srcId){
  if(flowEditBlocked()) return null;
  srcId = srcId || (selIds.size===1 ? [...selIds][0] : null);
  const type = srcId && getElType(srcId);
  if(type!=='step' && type!=='transition'){ toast('⚠ Select one step or transition to quick-add after'); return null; }
  // The last step already has its transition: go on from there.
  const last=_lastBefore(srcId);
  if(last && type==='step'){
    const own=state.connections.filter(c=>c.from===srcId);
    if(own.length===1 && getElType(own[0].to)==='transition' && !_qaHasOutgoing(own[0].to)) return quickAppend(own[0].to);
  }
  if(_qaHasOutgoing(srcId)){ toast('⚠ Element already has an outgoing connection'); return null; }
  let newStep;
  if(type==='step'){
    const s=state.steps.find(x=>x.id===srcId);
    const cx=s.x+SW/2;
    const t=_qaPushTrans(cx, s.y+SH+QA_GAP);
    newStep=_qaPushStep(cx, t.y+TH+QA_GAP, false);
    _qaPushConn(s.id,t.id); _qaPushConn(t.id,newStep.id);
  } else {
    const t=state.transitions.find(x=>x.id===srcId);
    const cx=t.x+TW/2;
    newStep=_qaPushStep(cx, t.y+TH+QA_GAP, false);
    _qaPushConn(t.id,newStep.id);
  }
  const moved=_lastMove(last,newStep);
  // Select the new step so repeated quick-adds keep chaining downward.
  selIds.clear(); selIds.add(newStep.id);
  afterChange(); updateProps();
  if(moved) toast(moved);
  return newStep.id;
}
// ═══════════════════════════════════════════════════════════
//  INSERT STEP — put a Step (with its Transition) in the middle of a flow,
//  push what follows down and renumber the steps after it. One undo entry.
//   After transition T:  T → S_new → T_new → (T's old targets)
//   After step S:        S → T → B becomes S → T → S_new → T_new → B
//                        (S keeps its own exit condition). When S branches
//                        (several ways out, or an AND split) the new pair goes
//                        right under S: S → T_new → S_new → (S's old targets).
//  Nothing below the element yet → same as quickAppend.
// ═══════════════════════════════════════════════════════════
function insertStepAfter(srcId){
  if(flowEditBlocked()) return null;
  srcId = srcId || (selIds.size===1 ? [...selIds][0] : null);
  let type = srcId && getElType(srcId);
  if(type!=='step' && type!=='transition'){ toast('⚠ Select one step or transition to insert after'); return null; }
  let outs=state.connections.filter(c=>c.from===srcId);
  if(type==='step' && outs.length===1 && getElType(outs[0].to)==='transition'){
    srcId=outs[0].to; type='transition';
    outs=state.connections.filter(c=>c.from===srcId);
  }
  if(!outs.length) return quickAppend(srcId);

  const src=type==='step' ? state.steps.find(x=>x.id===srcId) : state.transitions.find(x=>x.id===srcId);
  const downstream=_insDownstream(outs, src.y);
  const base=_insBase(_insStepBefore(srcId, type, downstream), downstream);
  const relWarn=_insRelationsWarning(base.num);
  const last=_lastBefore(srcId);

  // New pair, laid out like quickAppend; everything downstream moves by what the pair takes.
  let newStep, newTrans, delta;
  if(type==='transition'){
    const cx=src.x+TW/2;
    newStep=_qaPushStep(cx, src.y+TH+QA_GAP, false);
    newTrans=_qaPushTrans(cx, newStep.y+SH+QA_GAP);
    delta=newTrans.y-src.y;
    outs.forEach(c=>{ c.from=newTrans.id; });
    _qaPushConn(src.id,newStep.id); _qaPushConn(newStep.id,newTrans.id);
  } else {
    const cx=src.x+SW/2;
    newTrans=_qaPushTrans(cx, src.y+SH+QA_GAP);
    newStep=_qaPushStep(cx, newTrans.y+TH+QA_GAP, false);
    delta=newStep.y-src.y;
    outs.forEach(c=>{ c.from=newStep.id; });
    _qaPushConn(src.id,newTrans.id); _qaPushConn(newTrans.id,newStep.id);
  }
  downstream.forEach(el=>{ el.y+=delta; });

  const shifted=_insRenumber(newStep, base);
  const moved=_lastMove(last,newStep);
  selIds.clear(); selIds.add(newStep.id);
  afterChange(); updateProps();
  toast(`✓ Inserted step ${newStep.number}`+(shifted ? `, renumbered ${shifted} step${shifted>1?'s':''} after it` : '')
    + (moved ? '. '+moved : '') + (relWarn ? '. '+relWarn : ''), relWarn ? {kind:'warn'} : undefined);
  return newStep.id;
}
// Elements reached from the outgoing connections that sit below the source (a jump back up stops the walk).
function _insDownstream(outs, srcY){
  const byId=id=>state.steps.find(x=>x.id===id)||state.transitions.find(x=>x.id===id)||state.parallels.find(x=>x.id===id);
  const seen=new Set(), found=[];
  const queue=outs.map(c=>c.to);
  while(queue.length){
    const id=queue.shift();
    if(seen.has(id)) continue;
    seen.add(id);
    const el=byId(id);
    if(!el || el.y<=srcY) continue;
    found.push(el);
    state.connections.forEach(c=>{ if(c.from===id) queue.push(c.to); });
  }
  return found;
}
// The step the new one follows: the source step, or the step(s) leading into the source transition
// (through an AND join too); the highest number wins. null when there is none.
function _insStepBefore(srcId, type, downstream){
  if(type==='step') return state.steps.find(x=>x.id===srcId);
  const into=id=>state.connections.filter(c=>c.to===id).map(c=>c.from);
  let ids=into(srcId);
  ids=ids.concat(...ids.filter(id=>getElType(id)==='parallel').map(into));
  const moved=new Set(downstream);
  const steps=state.steps.filter(s=>ids.includes(s.id) && !moved.has(s));
  if(!steps.length) return null;
  return steps.reduce((a,b)=>(Number(b.number)||0)>(Number(a.number)||0) ? b : a);
}
// Number and value the new step comes right after: those of the step before it; with none, just under
// the first step that follows; with neither, after the last step.
function _insBase(before, downstream){
  if(before) return {num:Number(before.number)||0, val:getStepValue(before)};
  const next=state.steps.filter(s=>downstream.includes(s));
  if(next.length){
    const first=next.reduce((a,b)=>(Number(b.number)||0)<(Number(a.number)||0) ? b : a);
    return {num:Math.max(0,(Number(first.number)||0)-1), val:Math.max(0,getStepValue(first)-10)};
  }
  return {num:Math.max(0, ...state.steps.map(s=>Number(s.number)||0)), val:Math.max(0, ...state.steps.map(getStepValue))};
}
// New step gets the number (and, in Numeric mode, the value) right after base; every step numbered
// past it moves up by one (valued past it: by 10). Returns how many existing steps changed number.
function _insRenumber(newStep, base){
  const others=state.steps.filter(s=>s!==newStep);
  const baseNum=base.num, baseVal=base.val;
  const numeric=isNumericFlow();
  // Values are read before any number changes: an unset value follows the number.
  const values=numeric ? new Map(others.map(s=>[s, getStepValue(s)])) : null;
  let shifted=0;
  others.forEach(s=>{
    if((Number(s.number)||0)>baseNum){ s.number=(Number(s.number)||0)+1; shifted++; }
    if(!numeric) return;
    const v=values.get(s), nv=v>baseVal ? v+10 : v;
    if(Number.isInteger(s.stepValue) && s.stepValue>0 || nv!==Math.max(1, s.number||1)*10) s.stepValue=nv;
  });
  newStep.number=baseNum+1;
  if(numeric && baseVal+10!==newStep.number*10) newStep.stepValue=baseVal+10;
  const maxNumber=Math.max(0, ...state.steps.map(s=>Number(s.number)||0));
  if(nextStepNum<=maxNumber) nextStepNum=maxNumber+1;
  return shifted;
}
// Wait points in the linked workbook name steps by number: say so when some of them are about to move.
function _insRelationsWarning(baseNum){
  if(typeof frCanvasMarks!=='function') return '';
  let marks=null;
  try { marks=frCanvasMarks(activeDiagramId); } catch(e) { marks=null; }
  if(!marks) return '';
  const moved=[...new Set([...(marks.waits||[]), ...(marks.waitedOn||[])].map(m=>Number(m.step)).filter(n=>n>baseNum))].sort((a,b)=>a-b);
  if(!moved.length) return '';
  return `Flow Relations use step${moved.length>1?'s':''} ${moved.join(', ')} of this flow: they are now ${moved.map(n=>n+1).join(', ')}, update the Relations sheet`;
}
// Build a straight flow: N steps joined by N-1 transitions, placed below existing content.
function addLinearFlow(count){
  if(flowEditBlocked()) return;
  count=Math.floor(Number(count));
  if(!(count>=1&&count<=200)){ toast('⚠ Step count must be between 1 and 200'); return; }
  const bottoms=[...state.steps.map(s=>s.y+SH),...state.transitions.map(t=>t.y+TH),...state.parallels.map(p=>p.y+PH*2)];
  const lefts=[...state.steps.map(s=>s.x),...state.transitions.map(t=>t.x),...state.parallels.map(p=>p.x)];
  const top=bottoms.length ? Math.max(...bottoms)+QA_GAP*2 : 60;
  const cx=(lefts.length ? Math.min(...lefts) : 100)+SW/2;
  const hasInit=state.steps.some(s=>s.initial);
  const created=[];
  let prev=_qaPushStep(cx, top, !hasInit);
  created.push(prev.id);
  for(let i=1;i<count;i++){
    const t=_qaPushTrans(prev.x+SW/2, prev.y+SH+QA_GAP);
    const s=_qaPushStep(prev.x+SW/2, t.y+TH+QA_GAP, false);
    _qaPushConn(prev.id,t.id); _qaPushConn(t.id,s.id);
    created.push(t.id,s.id);
    prev=s;
  }
  selIds.clear(); created.forEach(id=>selIds.add(id));
  afterChange(); updateProps(); fitView();
  toast(`✓ Added flow with ${count} step${count>1?'s':''}`);
}
function openLinearFlowModal(){
  if(flowEditBlocked()) return;
  const inp=document.getElementById('modal-flow-count');
  inp.value=inp.value||'5';
  document.getElementById('modal-linear-flow').classList.add('show');
  setTimeout(()=>{inp.focus();inp.select();},0);
}
function confirmLinearFlow(){
  const n=document.getElementById('modal-flow-count').value;
  closeModal('modal-linear-flow');
  addLinearFlow(n);
}

function getElType(id){
  if(state.steps.find(s=>s.id===id)) return 'step';
  if(state.transitions.find(t=>t.id===id)) return 'transition';
  if(state.parallels.find(p=>p.id===id)) return 'parallel';
  return null;
}

// ═══════════════════════════════════════════════════════════
//  SELECTION
// ═══════════════════════════════════════════════════════════
// keepPanel: a hidden Properties panel stays hidden (an open one shows the element as usual).
function selectEl(id, type, e, keepPanel) {
  if(e?.shiftKey) { selIds.has(id)?selIds.delete(id):selIds.add(id); }
  else { selIds.clear(); if(id) selIds.add(id); }
  // Close diagram props panel if open
  if(diagPropsId) closeDiagPropsPanel();
  render(); updateProps();
  if(!keepPanel) revealPropsForSelection(selIds.size>0);
}
function updateProps() {
  const ids=[...selIds];
  // Align bar
  updateAlignBtns();
  if(ids.length===0){
    show('no-sel'); hide('step-props'); hide('trans-props'); hide('par-props'); hide('multi-props'); return;
  }
  if(ids.length===1){
    const id=ids[0];
    const s=state.steps.find(x=>x.id===id);
    if(s){ hide('no-sel');show('step-props');hide('trans-props');hide('par-props');hide('multi-props');
      document.getElementById('px-x').value=s.x;
      document.getElementById('px-y').value=s.y;
      document.getElementById('px-num').value=s.number;
      const numeric=isNumericFlow();
      document.getElementById('px-val-group').style.display=numeric?'':'none';
      document.getElementById('px-addr-group').style.display=numeric?'none':'';
      document.getElementById('px-val').value=numeric?getStepValue(s):'';
      document.getElementById('px-lbl').value=s.label||'';
      document.getElementById('px-init').checked=s.initial||false;
      const lastBox=document.getElementById('px-last'); if(lastBox) lastBox.checked=!!s.last;
      const skipBox=document.getElementById('px-skip'); if(skipBox) skipBox.checked=!!s.skip;
      renderStepAddressEditor(s);
      renderMacroStepEditor(s);
      renderActEditor(s);
      return;
    }
    const t=state.transitions.find(x=>x.id===id);
    if(t){ hide('no-sel');hide('step-props');show('trans-props');hide('par-props');hide('multi-props');
      document.getElementById('tx-x').value=t.x;
      document.getElementById('tx-y').value=t.y;
      document.getElementById('tx-cond').value=t.condition||'';
      document.getElementById('tx-lbl').value=t.label||'';
      return;
    }
    const p=state.parallels.find(x=>x.id===id);
    if(p){ hide('no-sel');hide('step-props');hide('trans-props');show('par-props');hide('multi-props');
      document.getElementById('bx-x').value=p.x;
      document.getElementById('bx-y').value=p.y;
      document.getElementById('bx-w').value=p.width;
      document.getElementById('bx-ports').value=p.ports||3;
      document.getElementById('bx-type').textContent=p.type==='split'?'AND-SPLIT (divergence)':'AND-JOIN (convergence)';
      return;
    }
  }
  // Multiple selected: common properties grid (prop-grid.ts)
  hide('no-sel');hide('step-props');hide('trans-props');hide('par-props');
  if(typeof renderMultiProps==='function'){ show('multi-props'); renderMultiProps(ids); } else hide('multi-props');
}
function updateAlignBtns() {
  const multi = selIds.size >= 2;
  const anyEl = selIds.size >= 1;
  document.getElementById('ft-align-group')?.classList.toggle('is-hidden', !multi);
  const alignIds = ['ab-left','ab-centerX','ab-right','ab-distH','ab-top','ab-centerY','ab-bottom','ab-distV'];
  alignIds.forEach(id=>{
    const btn = document.getElementById(id);
    if(btn){
      const needsMulti = id==='ab-distH'||id==='ab-distV';
      btn.disabled = needsMulti ? !multi : !anyEl;
    }
  });
}
function getEligibleMacroStepFlows(step) {
  const currentDiagram = (project.diagrams||[]).find(d => d.id === activeDiagramId);
  if(!currentDiagram) return [];

  const currentUnitId = currentDiagram.unitId || null;
  const boundFlowIds = new Set();

  (project.diagrams || [])
    .filter(d => (d.unitId || null) === currentUnitId)
    .forEach(diagram => {
      const diagramState = diagram.id === activeDiagramId ? state : loadDiagramData(diagram.id);
      const steps = diagramState && Array.isArray(diagramState.steps)
        ? diagramState.steps
        : (diagramState && diagramState.state && Array.isArray(diagramState.state.steps) ? diagramState.state.steps : []);

      steps.forEach(candidateStep => {
        if(!candidateStep || candidateStep.kind !== 'macro' || !candidateStep.macroFlowId) return;
        const isCurrentStep = diagram.id === activeDiagramId && candidateStep.id === step.id;
        if(!isCurrentStep) boundFlowIds.add(candidateStep.macroFlowId);
      });
    });

  return (project.diagrams || [])
    .filter(diagram => (diagram.unitId || null) === currentUnitId)
    .filter(diagram => (diagram.diagramType || 'Macro') === 'MacroStep')
    .filter(diagram => diagram.id === step.macroFlowId || !boundFlowIds.has(diagram.id));
}

function renderMacroStepEditor(step) {
  const group = document.getElementById('px-macro-flow-group');
  const select = document.getElementById('px-macro-flow');
  if(!group || !select) return;

  if(!step || step.kind !== 'macro') {
    group.style.display = 'none';
    select.innerHTML = '';
    return;
  }

  group.style.display = '';
  const flows = getEligibleMacroStepFlows(step);
  select.innerHTML = '<option value="">- none -</option>' + flows.map(diagram =>
    `<option value="${esc2(diagram.id)}" ${diagram.id === step.macroFlowId ? 'selected' : ''}>${esc2(diagram.name || diagram.id)}</option>`
  ).join('');
}

function setMacroFlowId(val) {
  const id=[...selIds][0]; if(!id) return;
  const s=state.steps.find(x=>x.id===id);
  if(!s || s.kind !== 'macro') return;
  s.macroFlowId = val || null;
  afterChange();
}
function renderStepAddressEditor(s) {
  const manual=!!s.addressManual;
  const resolved=getStepAddresses(s) || {execAddress:'',doneAddress:''};
  const exec=document.getElementById('px-addr-exec');
  const done=document.getElementById('px-addr-done');
  document.getElementById('px-addr-manual').checked=manual;
  exec.readOnly=done.readOnly=!manual;
  exec.value=resolved.execAddress||'';
  done.value=resolved.doneAddress||'';
}
function setStepAddressManual(on) {
  const id=[...selIds][0]; if(!id) return;
  const s=state.steps.find(x=>x.id===id); if(!s) return;
  if(on){
    // seed the manual fields with the current auto address
    const cur=getStepAddresses(Object.assign({}, s, {addressManual:false})) || {};
    s.addressManual=true;
    s.execAddress=cur.execAddress||'';
    s.doneAddress=cur.doneAddress||'';
  } else {
    s.addressManual=false;
    s.execAddress=null;
    s.doneAddress=null;
  }
  afterChange();
  renderStepAddressEditor(s);
}
function setStepAddress(prop, val) {
  const id=[...selIds][0]; if(!id) return;
  const s=state.steps.find(x=>x.id===id);
  if(!s || !s.addressManual) return;
  s[prop]=val.trim();
  afterChange();
}
function setProp(prop, val) {
  const id=[...selIds][0]; if(!id) return;
  const s=state.steps.find(x=>x.id===id);
  if(s){s[prop]=val;afterChange();return;}
  const t=state.transitions.find(x=>x.id===id);
  if(t){t[prop]=val;afterChange();return;}
  const p=state.parallels.find(x=>x.id===id);
  if(p){p[prop]=val;afterChange();}
}
function setPropCoord(coord, val) {
  const v=snap(+val);
  const id=[...selIds][0]; if(!id) return;
  const s=state.steps.find(x=>x.id===id);
  if(s){s[coord]=v;afterChange();return;}
  const t=state.transitions.find(x=>x.id===id);
  if(t){t[coord]=v;afterChange();return;}
  const p=state.parallels.find(x=>x.id===id);
  if(p){p[coord]=v;afterChange();}
}
function delSelected(){if(flowEditBlocked()) return;const n=selIds.size;[...selIds].forEach(id=>{deleteEl(id);});selIds.clear();updateProps();notifyDeleted(n);}
// Toast with a one-click Undo after a canvas delete
function notifyDeleted(n){
  if(n>0) toast(`Deleted ${n} element${n>1?'s':''}`,{kind:'info',action:{label:'Undo',run:historyUndo}});
}
function deleteEl(id){
  if(flowEditBlocked()) return;
  state.steps=state.steps.filter(s=>s.id!==id);
  state.transitions=state.transitions.filter(t=>t.id!==id);
  state.parallels=state.parallels.filter(p=>p.id!==id);
  state.connections=state.connections.filter(c=>c.from!==id&&c.to!==id&&c.id!==id);
  selIds.delete(id);
  afterChange();
}

// ═══════════════════════════════════════════════════════════
//  ALIGNMENT
// ═══════════════════════════════════════════════════════════
function getElRect(id) {
  const s=state.steps.find(x=>x.id===id);
  if(s) return {x:s.x,y:s.y,w:SW,h:SH,el:s};
  const t=state.transitions.find(x=>x.id===id);
  if(t) return {x:t.x,y:t.y,w:TW,h:TH,el:t};
  const p=state.parallels.find(x=>x.id===id);
  if(p) return {x:p.x,y:p.y,w:p.width,h:PH*2+4,el:p};
  return null;
}
function alignSel(mode) {
  if(flowEditBlocked()) return;
  const ids=[...selIds].filter(id=>getElType(id)!=='connection');
  if(ids.length<2) return;
  const rects=ids.map(id=>({id,...getElRect(id)})).filter(r=>r.x!==undefined);
  const minX=Math.min(...rects.map(r=>r.x));
  const maxX=Math.max(...rects.map(r=>r.x+r.w));
  const minY=Math.min(...rects.map(r=>r.y));
  const maxY=Math.max(...rects.map(r=>r.y+r.h));
  const cX=(minX+maxX)/2, cY=(minY+maxY)/2;
  rects.forEach(r=>{
    if(mode==='left') r.el.x=snap(minX);
    if(mode==='right') r.el.x=snap(maxX-r.w);
    if(mode==='top') r.el.y=snap(minY);
    if(mode==='bottom') r.el.y=snap(maxY-r.h);
    if(mode==='centerX') r.el.x=snap(cX-r.w/2);
    if(mode==='centerY') r.el.y=snap(cY-r.h/2);
  });
  if(mode==='distH'){
    const sorted=rects.slice().sort((a,b)=>a.x-b.x);
    const totalW=sorted.reduce((s,r)=>s+r.w,0);
    const gap=(maxX-minX-totalW)/(sorted.length-1);
    let cx2=minX;
    sorted.forEach(r=>{r.el.x=snap(cx2);cx2+=r.w+gap;});
  }
  if(mode==='distV'){
    const sorted=rects.slice().sort((a,b)=>a.y-b.y);
    const totalH=sorted.reduce((s,r)=>s+r.h,0);
    const gap=(maxY-minY-totalH)/(sorted.length-1);
    let cy2=minY;
    sorted.forEach(r=>{r.el.y=snap(cy2);cy2+=r.h+gap;});
  }
  afterChange();
}


