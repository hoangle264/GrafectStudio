"use strict";

//  RENDER
// ═══════════════════════════════════════════════════════════
function render() {
  renderConn();
  renderEl();
  updateStats();
  miniMap();
  updateAlignBtns();
}

// What the flow covers, in diagram units and with the action boxes; ids = only these elements. null = nothing.
function flowBox(ids) {
  const all=[
    ...state.steps.map(s=>({id:s.id, x:s.x, y:s.y, w:SW+(_stepActsW.get(s.id)||0), h:SH})),
    ...state.transitions.map(t=>({id:t.id, x:t.x, y:t.y, w:TW, h:TH})),
    ...state.parallels.map(p=>({id:p.id, x:p.x, y:p.y, w:p.width, h:PH*2+4})),
    ...canvasReturns().flatMap(r=>r.points.map(p=>({id:'', x:p.x, y:p.y, w:0, h:0}))),
  ].filter(a=>!ids || ids.has(a.id));
  if(!all.length) return null;
  return {
    left:Math.min(...all.map(a=>a.x)), top:Math.min(...all.map(a=>a.y)),
    right:Math.max(...all.map(a=>a.x+a.w)), bottom:Math.max(...all.map(a=>a.y+a.h)),
  };
}

// The dashed line from the last step's transition back to the initial step (graph-utils.ts). Not in a MacroStep.
function canvasReturns() {
  const diagram=(project.diagrams||[]).find(d=>d.id===activeDiagramId);
  return diagram && diagram.diagramType==='MacroStep' ? [] : lastStepReturns(state);
}

// ── Connections ──
function renderConn() {
  const layer=document.getElementById('conn-layer');
  layer.innerHTML='';
  state.connections.forEach(c=>{
    const g=buildConnEl(c);
    if(g) layer.appendChild(g);
  });
  canvasReturns().forEach(r=>{
    const path=svgE('path'); path.setAttribute('class','gf-return');
    path.setAttribute('d','M'+r.points.map(p=>`${p.x},${p.y}`).join(' L'));
    path.setAttribute('marker-end','url(#arr)');
    layer.appendChild(path);
  });
}
function getPortXY(id, port) {
  const s=state.steps.find(x=>x.id===id);
  if(s){
    const cx=s.x+SW/2;
    if(port==='top') return {x:cx, y:s.y};
    if(port==='bottom') return {x:cx, y:s.y+SH};
    return {x:cx, y:s.y+SH/2};
  }
  const t=state.transitions.find(x=>x.id===id);
  if(t){
    const cx=t.x+TW/2;
    if(port==='top') return {x:cx, y:t.y-10};
    if(port==='bottom') return {x:cx, y:t.y+TH+10};
    return {x:cx, y:t.y+TH/2};
  }
  const p=state.parallels.find(x=>x.id===id);
  if(p){
    const barH=PH*2+4;
    if(port==='top') return {x:p.x+p.width/2, y:p.y};
    if(port==='bottom') return {x:p.x+p.width/2, y:p.y+barH};
    if(port?.startsWith('top-')){
      const idx=+port.split('-')[1];
      const metrics=getParallelPortMetrics(p);
      return {x:metrics.startX+metrics.gap*idx, y:p.y};
    }
    if(port?.startsWith('bottom-')){
      const idx=+port.split('-')[1];
      const metrics=getParallelPortMetrics(p);
      return {x:metrics.startX+metrics.gap*idx, y:p.y+barH};
    }
    return {x:p.x+p.width/2, y:p.y+barH/2};
  }
  return null;
}

function buildConnEl(c) {
  const fp=getPortXY(c.from, c.fromPort||'bottom');
  const tp=getPortXY(c.to, c.toPort||'top');
  if(!fp||!tp) return null;
  const g=svgE('g'); g.setAttribute('class','gf-conn'+(selIds.has(c.id)?' sel':''));
  g.dataset.id=c.id; g.dataset.type='connection';
  const path=svgE('path');
  const dx=fp.x-tp.x, dy=fp.y-tp.y;
  const isP1Top = (c.fromPort || 'bottom').startsWith('top');
  const isP2Bottom = (c.toPort || 'top').startsWith('bottom');

  let d;
  if (isP1Top === isP2Bottom) {
    // bottom to top, or top to bottom: straight or stepped when the target lies ahead, a loop around the side when behind
    const ahead = isP1Top ? fp.y >= tp.y - 4 : fp.y <= tp.y + 4;
    if (ahead) {
      if (Math.abs(dx) < 2) d = `M${fp.x},${fp.y} L${tp.x},${tp.y}`;
      else {
        const my = (fp.y + tp.y) / 2;
        d = `M${fp.x},${fp.y} L${fp.x},${my} L${tp.x},${my} L${tp.x},${tp.y}`;
      }
    } else {
      const LOOP_OFFSET = 70;
      const ox = fp.x >= tp.x ? Math.max(fp.x, tp.x) + LOOP_OFFSET : Math.min(fp.x, tp.x) - LOOP_OFFSET;
      d = `M${fp.x},${fp.y} L${ox},${fp.y} L${ox},${tp.y} L${tp.x},${tp.y}`;
    }
  } else if (!isP1Top && isP2Bottom) {
    // bottom to bottom (U-shape)
    const maxY = Math.max(fp.y, tp.y) + 20;
    d = `M${fp.x},${fp.y} L${fp.x},${maxY} L${tp.x},${maxY} L${tp.x},${tp.y}`;
  } else {
    // top to top (inverted U-shape)
    const minY = Math.min(fp.y, tp.y) - 20;
    d = `M${fp.x},${fp.y} L${fp.x},${minY} L${tp.x},${minY} L${tp.x},${tp.y}`;
  }

  path.setAttribute('d',d);
  path.setAttribute('marker-end', selIds.has(c.id)?'url(#arr-sel)':'url(#arr)');
  g.appendChild(path);
  g.addEventListener('click', e=>{e.stopPropagation(); selectEl(c.id,'connection',e);});
  return g;
}


// ── Elements ──
function renderEl() {
  const layer=document.getElementById('el-layer');
  layer.innerHTML='';
  state.parallels.forEach(p=>layer.appendChild(buildParEl(p)));
  state.steps.forEach(s=>layer.appendChild(buildStepEl(s)));
  state.transitions.forEach(t=>layer.appendChild(buildTransEl(t)));
  buildRelationMarks(layer);
  // PLC Monitor (plc-monitor-ui.ts): running steps from the PLC, drawn over the fresh elements.
  if(typeof plcMonitorApplyMarks==='function') plcMonitorApplyMarks();
}

// Wait points of Tools › Flow Relations (docs/DESIGN_FLOW_RELATIONS_V2.md, section 5), read only, never part of the
// diagram or of an export. The transition is what makes the flow wait, so the marks follow its condition:
//  - it tests what the sheet asks for: a small violet ⇄ (handshake) or ← (another flow);
//  - it does not: in amber "⚠ Excel: wait A.M1"; another way out of the step does: in violet "no wait A.M1".
// By the steps:
//  - a step another flow waits for: a dashed violet outline and "T3 waits for this step";
//  - a step that does not do its part of a handshake: in amber ("⚠ No action A.M1").
const REL_MARK_MAX = 44;
function buildRelationMarks(layer){
  if(typeof frCanvasMarks!=='function') return;
  let marks=null;
  try { marks=frCanvasMarks(activeDiagramId); } catch(e) { marks=null; }
  if(!marks) return;
  const problems=marks.problems||[], transitions=marks.transitions||[];
  if(!transitions.length && !marks.waitedOn.length && !problems.length) return;
  const stepOf=n=>state.steps.find(s=>Number(s.number)===n);
  const cut=t=>t.length>REL_MARK_MAX ? t.slice(0,REL_MARK_MAX-1)+'…' : t;
  // parts: [class, text] one after the other
  const text=(cls,x,y,anchor,title,parts)=>{
    const t=svgE('text'); t.setAttribute('class','rel-mark-txt'+(cls?' '+cls:''));
    t.setAttribute('x',x); t.setAttribute('y',y); t.setAttribute('text-anchor',anchor);
    parts.forEach(([part,value],i)=>{
      const span=svgE('tspan'); if(part) span.setAttribute('class',part);
      if(i) span.setAttribute('dx','8');
      span.textContent=cut(value); t.appendChild(span);
    });
    const tip=svgE('title'); tip.textContent=title; t.appendChild(tip);
    return t;
  };
  const g=svgE('g'); g.setAttribute('class','rel-marks');
  marks.waitedOn.forEach(m=>{
    const s=stepOf(m.step); if(!s) return;
    const box=svgE('rect'); box.setAttribute('class','rel-mark-src');
    box.setAttribute('x',s.x-4); box.setAttribute('y',s.y-4); box.setAttribute('width',SW+8); box.setAttribute('height',SH+8); box.setAttribute('rx','4');
    g.appendChild(box);
    g.appendChild(text('by', s.x+SW/2-10, s.y+SH+16, 'end', m.title, [['',m.text]]));
  });
  transitions.forEach(m=>{
    const t=state.transitions.find(t=>t.id===m.id); if(!t) return;
    const parts=[['rel-mark-sign',m.sign],['',m.note],['bad',m.missing]].filter(p=>p[1]);
    if(!parts.length) return;
    const x=t.x+TW+8+(t.condition ? stepAddrTextWidth(t.condition)+8 : 0);
    g.appendChild(text('', x, t.y+7, 'start', m.title, parts));
  });
  problems.forEach(m=>{
    const s=stepOf(m.step); if(!s) return;
    g.appendChild(text('bad', s.x+SW/2+14, s.y+SH+16, 'start', m.title, [['',m.text]]));
  });
  layer.appendChild(g);
}

// Resolved {execAddress, doneAddress} for a step (manual override or auto from flow config); null if unresolvable
function getStepAddresses(s) {
  try {
    const api=window.GrafcetStudio && window.GrafcetStudio.codegenPayload;
    const diagram=(project.diagrams||[]).find(d=>d.id===activeDiagramId);
    if(!api || !diagram) return null;
    return api.resolveStepAddress(s, diagram, undefined, api.flowVariable(project, diagram));
  } catch(e) { return null; }
}

// Numeric step mode: steps are CASE values of one step register (10, 20, ...).
function isNumericFlow() {
  const diagram=(project.diagrams||[]).find(d=>d.id===activeDiagramId);
  return !!diagram && String(diagram.addressMode||'').toLowerCase()==='numeric';
}
function getStepValue(s) {
  const api=window.GrafcetStudio && window.GrafcetStudio.codegenPayload;
  if(api && api.resolveStepValue) return api.resolveStepValue(s);
  return Number.isInteger(s.stepValue) && s.stepValue>0 ? s.stepValue : Math.max(1, s.number||1)*10;
}

// Step address text: 10px mono (.gf-step .s-addr), measured so a long address can be cut to the box.
const STEP_ADDR_PAD_R = 4;
// Last step bar: this far above the bottom edge.
const LAST_BAR_UP = 5;
let _stepAddrCtx = null;
function stepAddrTextWidth(text) {
  if(_stepAddrCtx===null){
    try { _stepAddrCtx = document.createElement('canvas').getContext('2d') || false; }
    catch(e){ _stepAddrCtx = false; }
    if(_stepAddrCtx) _stepAddrCtx.font = '10px "JetBrains Mono", Consolas, monospace';
  }
  return _stepAddrCtx ? _stepAddrCtx.measureText(text).width : text.length*6;
}

function buildStepEl(s) {
  const g=svgE('g'); g.setAttribute('class','gf-step'); g.id='el-'+s.id;
  g.dataset.id=s.id; g.dataset.type='step';
  const sel=selIds.has(s.id);

  // Body
  const isMacroStep = s.kind === 'macro';
  const body=svgE('rect'); body.setAttribute('class','s-body'+(isMacroStep?' macro':'')+(sel?' sel':''));
  body.setAttribute('x',s.x);body.setAttribute('y',s.y);body.setAttribute('width',SW);body.setAttribute('height',SH);body.setAttribute('rx','2');
  g.appendChild(body);

  // Initial double border
  if(s.initial){
    const ob=svgE('rect'); ob.setAttribute('class','s-init');
    ob.setAttribute('x',s.x+3);ob.setAttribute('y',s.y+3);ob.setAttribute('width',SW-6);ob.setAttribute('height',SH-6);ob.setAttribute('rx','1');
    g.appendChild(ob);
  }

  // Last step: a bar along the bottom
  if(s.last){
    const lb=svgE('line'); lb.setAttribute('class','s-last');
    lb.setAttribute('x1',s.x+5);lb.setAttribute('y1',s.y+SH-LAST_BAR_UP);lb.setAttribute('x2',s.x+SW-5);lb.setAttribute('y2',s.y+SH-LAST_BAR_UP);
    g.appendChild(lb);
  }

  // Number area (left portion)
  const numW=34;
  const div=svgE('line'); div.setAttribute('class','s-divider');
  div.setAttribute('x1',s.x+numW);div.setAttribute('y1',s.y+4);div.setAttribute('x2',s.x+numW);div.setAttribute('y2',s.y+SH-4);
  g.appendChild(div);

  const num=svgE('text'); num.setAttribute('class','s-num');
  num.setAttribute('x',s.x+numW/2); num.setAttribute('y',s.y+SH/2+4);
  num.setAttribute('text-anchor','middle');
  num.textContent=isNumericFlow() ? String(getStepValue(s)) : String(s.number).padStart(2,'0');
  g.appendChild(num);

  if(isMacroStep){
    const tag=svgE('text'); tag.setAttribute('class','s-kind');
    tag.setAttribute('x',s.x+SW-6); tag.setAttribute('y',s.y+10);
    tag.setAttribute('text-anchor','end');
    tag.textContent='MACRO STEP';
    g.appendChild(tag);
  }

  // Label (right of divider); shares the box with the active address when both exist
  const curDiagram=(project.diagrams||[]).find(d=>d.id===activeDiagramId);
  const addr=curDiagram && curDiagram.hideStepAddress ? null : getStepAddresses(s);
  if(s.label){
    const lbl=svgE('text'); lbl.setAttribute('class','s-lbl');
    lbl.setAttribute('x',s.x+numW+6); lbl.setAttribute('y',addr?s.y+21:s.y+SH/2+4);
    lbl.textContent=s.label.length>15?s.label.slice(0,14)+'…':s.label;
    g.appendChild(lbl);
  }

  // Active-step (exec) address inside the step; a long one keeps its ends (sequence…instep.0), full on hover
  if(addr){
    const full=String(addr.execAddress||'');
    const shown=fitDottedText(full, SW-numW-6-STEP_ADDR_PAD_R, stepAddrTextWidth);
    const at=svgE('text'); at.setAttribute('class','s-addr'+(s.addressManual?' manual':'')+(shown!==full?' cut':''));
    at.setAttribute('x',s.x+numW+6); at.setAttribute('y',s.label?s.y+SH-10:s.y+SH/2+3);
    at.textContent=shown;
    if(shown!==full){ const tip=svgE('title'); tip.textContent=full; at.appendChild(tip); }
    g.appendChild(at);
  }

  buildStepActionBox(g, s);

  // Ports
  addPort(g, s.x+SW/2, s.y, s.id,'step','top');
  addPort(g, s.x+SW/2, s.y+SH, s.id,'step','bottom');

  g.addEventListener('mousedown',e=>elDown(e,s.id,'step'));
  g.addEventListener('click',e=>{e.stopPropagation();selectEl(s.id,'step',e);});
  // Double-click: navigate into macro step's flowchart
  g.addEventListener('dblclick', e => {
    e.stopPropagation();
    if (s.kind !== 'macro') return;
    if (s.macroFlowId) {
      openTab(s.macroFlowId);
    } else {
      toast('⚠ Macro step has no flowchart assigned');
    }
  });
  // Right-click: context menu
  g.addEventListener('contextmenu', e => showStepContextMenu(e, s));
  return g;

}

// Canvas step actions, per diagram `actionDisplay` (hover always shows the full list;
// SVG/PDF export keeps its own full one-row-per-action box):
//  - 'packed' (default): actions with the same qualifier share a row as chips; the box
//    never grows past the step height: at most ACT_MAX_ROWS rows, the last one
//    becoming "+N more…" when the step has more.
//  - 'chain': one box per action, chained to the right of the step (IEC 60848 style).
//  - 'count': a small count badge.
const ACT_MAX_ROWS = 3;
const ACT_BOX_W = ACT_W;
const ACT_CHAIN_MIN_W = 70;
const ACT_TXT_X = 22;           // text start, right of the qualifier column
const ACT_CHIP_GAP = 8;
const ACT_CHIP_PAD = 3;
const ACT_FONT = '10px "JetBrains Mono", Consolas, monospace';

let _actMeasureCtx = null;
function actTextWidth(text) {
  if(_actMeasureCtx===null){
    try { _actMeasureCtx = document.createElement('canvas').getContext('2d') || false; }
    catch(e){ _actMeasureCtx = false; }
    if(_actMeasureCtx) _actMeasureCtx.font = ACT_FONT;
  }
  return _actMeasureCtx ? _actMeasureCtx.measureText(text).width : text.length*6;
}

function actionDisplayText(act) {
  if(actHasValue(act)) return actAssignmentText(act);
  return act.variable||(act.address?'@'+act.address:'');
}

// Device struct paths keep the instance and the signal: CY01.Command.ctlrWokr -> CY01.ctlrWokr
function actionShortText(act) {
  if(actHasValue(act)) return actAssignmentText(act);
  const v=act.variable||'';
  if(v){
    const parts=v.split('.');
    return parts.length>=3 ? parts[0]+'.'+parts[parts.length-1] : v;
  }
  return act.address ? '@'+act.address : '—';
}

function actTruncate(text, maxW) {
  if(actTextWidth(text)<=maxW) return text;
  let t=text;
  while(t.length>1 && actTextWidth(t+'…')>maxW) t=t.slice(0,-1);
  return t+'…';
}

// -> [{qualifier, time, chips:[text], count}] : one entry per visual row.
function packStepActionRows(acts) {
  const groups=[], byKey=new Map();
  acts.forEach(act=>{
    const q=act.qualifier||'N';
    const label=actQualifierLabel(act);
    const time=ACT_TIME_NEEDED.has(q) && act.time ? act.time : '';
    const key=label+'|'+time;
    let grp=byKey.get(key);
    if(!grp){ grp={qualifier:q, label, time, items:[]}; byKey.set(key,grp); groups.push(grp); }
    grp.items.push(actionShortText(act));
  });

  const rows=[];
  groups.forEach(grp=>{
    const grpRows=[]; // first-fit: a short chip may fill a gap left in an earlier row
    grp.items.forEach(text=>{
      const w=actTextWidth(text)+ACT_CHIP_PAD*2;
      const fit=grpRows.find(r=>r.used+ACT_CHIP_GAP+w<=r.avail);
      if(fit){
        fit.chips.push(text); fit.count++; fit.used+=ACT_CHIP_GAP+w;
        return;
      }
      const first=!grpRows.length;
      const timeW=first && grp.time ? actTextWidth(grp.time)+6 : 0;
      const avail=ACT_BOX_W-ACT_TXT_X-4-timeW;
      const row={qualifier:grp.qualifier, label:grp.label, time:first?grp.time:'', chips:[actTruncate(text, avail-ACT_CHIP_PAD*2)], count:1, used:Math.min(w, avail), avail};
      grpRows.push(row);
      rows.push(row);
    });
  });
  return rows;
}

function stepActionsTooltip(acts) {
  return acts.map(a=>{
    const q=actQualifierLabel(a).padEnd(3,' ');
    const t=a.time && ACT_TIME_NEEDED.has(a.qualifier) ? '  ('+a.time+')' : '';
    return q+(actionDisplayText(a)||'—')+t;
  }).join('\n');
}

// Width of the action box drawn right of each step (0 = none), for flowBox().
const _stepActsW = new Map();

function buildStepActionBox(g, s) {
  const acts = getStepActions(s); // [{qualifier,variable,time}]
  _stepActsW.set(s.id, acts.length ? ACT_BOX_W : 0);
  if(!acts.length) return;

  const ag=svgE('g'); ag.setAttribute('class','s-acts');
  const tip=svgE('title'); tip.textContent=stepActionsTooltip(acts);
  ag.appendChild(tip);
  g.appendChild(ag);

  const diag=(project.diagrams||[]).find(d=>d.id===activeDiagramId);
  const mode=diag && diag.actionDisplay;
  if(mode==='count'){ buildStepActionBadge(ag, s, acts); return; }
  if(mode==='chain'){ buildStepActionChain(ag, s, acts); return; }

  let rows=packStepActionRows(acts);
  let hidden=0;
  if(rows.length>ACT_MAX_ROWS){
    rows.slice(ACT_MAX_ROWS-1).forEach(r=>{ hidden+=r.count; });
    rows=rows.slice(0,ACT_MAX_ROWS-1);
  }
  const rowCount=rows.length+(hidden?1:0);

  const lineH=15;
  const pad=Math.min(6,(SH-rowCount*lineH)/2);
  const bx=s.x+SW;
  const ab=svgE('rect'); ab.setAttribute('class','s-act-box');
  ab.setAttribute('x',bx); ab.setAttribute('y',s.y);
  ab.setAttribute('width',ACT_BOX_W); ab.setAttribute('height',SH);
  ag.appendChild(ab);

  const vsep=svgE('line');
  vsep.setAttribute('x1',bx+18);vsep.setAttribute('y1',s.y+2);
  vsep.setAttribute('x2',bx+18);vsep.setAttribute('y2',s.y+SH-2);
  vsep.setAttribute('stroke','#1e3a5a');vsep.setAttribute('stroke-width','1');
  ag.appendChild(vsep);

  rows.forEach((row,i)=>{
    const top=s.y+pad+lineH*i;
    const ty=top+lineH-5;
    const qColor=ACT_QUAL_COLORS[row.qualifier]||'#f5a623';
    const qBg=svgE('rect');
    qBg.setAttribute('x',bx+2);qBg.setAttribute('y',top+1);
    qBg.setAttribute('width',14);qBg.setAttribute('height',lineH-3);
    qBg.setAttribute('rx','2');qBg.setAttribute('fill',qColor);qBg.setAttribute('opacity','.18');
    ag.appendChild(qBg);

    const qt=svgE('text');
    qt.setAttribute('x',bx+9);qt.setAttribute('y',ty);
    qt.setAttribute('text-anchor','middle');qt.setAttribute('font-size','10');
    qt.setAttribute('font-family','JetBrains Mono,Consolas,monospace');qt.setAttribute('font-weight','bold');
    qt.setAttribute('fill',qColor);
    qt.textContent=row.label||row.qualifier;
    ag.appendChild(qt);

    let cx=bx+ACT_TXT_X;
    row.chips.forEach(text=>{
      const w=actTextWidth(text)+ACT_CHIP_PAD*2;
      if(row.chips.length>1){
        const cb=svgE('rect'); cb.setAttribute('class','s-act-chip');
        cb.setAttribute('x',cx);cb.setAttribute('y',top+2);
        cb.setAttribute('width',w);cb.setAttribute('height',lineH-4);cb.setAttribute('rx','2');
        ag.appendChild(cb);
      }
      const t=svgE('text'); t.setAttribute('class','s-act-txt');
      t.setAttribute('x',cx+ACT_CHIP_PAD);t.setAttribute('y',ty);
      t.textContent=text;
      ag.appendChild(t);
      cx+=w+ACT_CHIP_GAP;
    });

    if(row.time){
      const tt=svgE('text');
      tt.setAttribute('x',bx+ACT_BOX_W-3);tt.setAttribute('y',ty);
      tt.setAttribute('text-anchor','end');tt.setAttribute('font-size','10');
      tt.setAttribute('fill','#22d3ee');tt.setAttribute('font-family','JetBrains Mono,Consolas,monospace');
      tt.textContent=row.time;
      ag.appendChild(tt);
    }

    if(i<rowCount-1){
      const rl=svgE('line');
      rl.setAttribute('x1',bx+1);rl.setAttribute('y1',top+lineH);
      rl.setAttribute('x2',bx+ACT_BOX_W-1);rl.setAttribute('y2',top+lineH);
      rl.setAttribute('stroke','#1e3050');rl.setAttribute('stroke-width','0.5');
      ag.appendChild(rl);
    }
  });

  if(hidden){
    const more=svgE('text'); more.setAttribute('class','s-act-more');
    more.setAttribute('x',bx+ACT_TXT_X);more.setAttribute('y',s.y+pad+lineH*rows.length+lineH-5);
    more.textContent='+'+hidden+' more…';
    ag.appendChild(more);
  }
}

// Chain mode: one box per action, side by side to the right of the step, each sized
// to its full name (ACT_CHAIN_MIN_W..ACT_W); qualifier column on the left, time below the name.
function buildStepActionChain(ag, s, acts) {
  let bx=s.x+SW;
  acts.forEach(act=>{
    const q=act.qualifier||'N';
    const name=actionDisplayText(act)||'—';
    const time=ACT_TIME_NEEDED.has(q) && act.time ? act.time : '';
    const textW=Math.max(actTextWidth(name), time?actTextWidth(time):0);
    const w=Math.round(Math.min(ACT_W, Math.max(ACT_CHAIN_MIN_W, ACT_TXT_X+textW+8)));

    const ab=svgE('rect'); ab.setAttribute('class','s-act-box');
    ab.setAttribute('x',bx); ab.setAttribute('y',s.y);
    ab.setAttribute('width',w); ab.setAttribute('height',SH);
    ag.appendChild(ab);

    const qColor=ACT_QUAL_COLORS[q]||'#f5a623';
    const qBg=svgE('rect');
    qBg.setAttribute('x',bx+2);qBg.setAttribute('y',s.y+2);
    qBg.setAttribute('width',14);qBg.setAttribute('height',SH-4);
    qBg.setAttribute('rx','2');qBg.setAttribute('fill',qColor);qBg.setAttribute('opacity','.18');
    ag.appendChild(qBg);

    const qt=svgE('text');
    qt.setAttribute('x',bx+9);qt.setAttribute('y',s.y+SH/2+3);
    qt.setAttribute('text-anchor','middle');qt.setAttribute('font-size','10');
    qt.setAttribute('font-family','JetBrains Mono,Consolas,monospace');qt.setAttribute('font-weight','bold');
    qt.setAttribute('fill',qColor);
    qt.textContent=actQualifierLabel(act);
    ag.appendChild(qt);

    const nt=svgE('text'); nt.setAttribute('class','s-act-txt');
    nt.setAttribute('x',bx+ACT_TXT_X);nt.setAttribute('y',time?s.y+SH/2-1:s.y+SH/2+3);
    nt.textContent=actTruncate(name, w-ACT_TXT_X-6);
    ag.appendChild(nt);

    if(time){
      const tt=svgE('text');
      tt.setAttribute('x',bx+ACT_TXT_X);tt.setAttribute('y',s.y+SH/2+11);
      tt.setAttribute('font-size','10');
      tt.setAttribute('fill','#22d3ee');tt.setAttribute('font-family','JetBrains Mono,Consolas,monospace');
      tt.textContent=time;
      ag.appendChild(tt);
    }
    bx+=w;
  });
  _stepActsW.set(s.id, bx-s.x-SW);
}

// Count mode (per diagram): a small count badge next to the step instead of the list.
function buildStepActionBadge(ag, s, acts) {
  const label=acts.length+(acts.length===1?' action':' actions');
  const h=SH, w=label.length*6+16;
  const x=s.x+SW, y=s.y+(SH-h)/2;
  const bb=svgE('rect'); bb.setAttribute('class','s-act-box');
  bb.setAttribute('x',x); bb.setAttribute('y',y);
  bb.setAttribute('width',w); bb.setAttribute('height',h); bb.setAttribute('rx','2');
  _stepActsW.set(s.id, w);
  ag.appendChild(bb);
  const bt=svgE('text'); bt.setAttribute('class','s-act-txt');
  bt.setAttribute('x',x+w/2); bt.setAttribute('y',y+h/2+3.5);
  bt.setAttribute('text-anchor','middle'); bt.setAttribute('font-size','10');
  bt.textContent=label;
  ag.appendChild(bt);
}

function buildTransEl(t) {
  const g=svgE('g'); g.setAttribute('class','gf-trans'); g.id='el-'+t.id;
  g.dataset.id=t.id; g.dataset.type='transition';
  const sel=selIds.has(t.id);
  const cx=t.x+TW/2;

  const vl=svgE('line'); vl.setAttribute('class','t-vline');
  vl.setAttribute('x1',cx);vl.setAttribute('y1',t.y-10);vl.setAttribute('x2',cx);vl.setAttribute('y2',t.y+TH+10);
  g.appendChild(vl);

  const bar=svgE('rect'); bar.setAttribute('class','t-bar'+(sel?' sel':''));
  bar.setAttribute('x',t.x);bar.setAttribute('y',t.y);bar.setAttribute('width',TW);bar.setAttribute('height',TH);bar.setAttribute('rx','1');
  g.appendChild(bar);

  if(t.condition){
    const ct=svgE('text'); ct.setAttribute('class','t-cond');
    ct.setAttribute('x',t.x+TW+8); ct.setAttribute('y',t.y+7);
    ct.textContent=t.condition;
    g.appendChild(ct);
  }
  if(t.label){
    const lt=svgE('text'); lt.setAttribute('class','t-lbl');
    lt.setAttribute('x',cx); lt.setAttribute('y',t.y-4);
    lt.setAttribute('text-anchor','middle');
    lt.textContent=t.label;
    g.appendChild(lt);
  }

  addPort(g, cx, t.y-10, t.id,'transition','top');
  addPort(g, cx, t.y+TH+10, t.id,'transition','bottom');

  g.addEventListener('mousedown',e=>elDown(e,t.id,'transition'));
  g.addEventListener('click',e=>{e.stopPropagation();selectEl(t.id,'transition',e);});
  g.addEventListener('contextmenu', e => showTransitionContextMenu(e, t));
  return g;
}

function buildParEl(p) {
  const g=svgE('g'); g.setAttribute('class','gf-par'); g.id='el-'+p.id;
  g.dataset.id=p.id; g.dataset.type='parallel';
  const sel=selIds.has(p.id);
  const barH=PH*1.25;
  const isSplit=p.type==='split';
  const ports=p.ports||3;
  const metrics=getParallelPortMetrics(p);
  const cx=p.x+p.width/2;

  // ── Hit area FIRST (lowest z-order) so ports sit on top ──
  const hit=svgE('rect');
  hit.setAttribute('x',p.x-8); hit.setAttribute('y',p.y-8);
  hit.setAttribute('width',p.width+16); hit.setAttribute('height',barH+16);
  hit.setAttribute('fill','transparent');
  g.appendChild(hit);

  // Double bar
  const bar1=svgE('line'); bar1.setAttribute('class','p-bar1'+(sel?' sel':''));
  bar1.setAttribute('x1',p.x);bar1.setAttribute('y1',p.y);bar1.setAttribute('x2',p.x+p.width);bar1.setAttribute('y2',p.y);
  g.appendChild(bar1);
  const bar2=svgE('line'); bar2.setAttribute('class','p-bar2'+(sel?' sel':''));
  bar2.setAttribute('x1',p.x);bar2.setAttribute('y1',p.y+barH);bar2.setAttribute('x2',p.x+p.width);bar2.setAttribute('y2',p.y+barH);
  g.appendChild(bar2);

  // Label
  const lbl=svgE('text'); lbl.setAttribute('class','p-lbl');
  lbl.setAttribute('x',p.x); lbl.setAttribute('y',p.y-6);
  lbl.textContent=isSplit?'AND-SPLIT':'AND-JOIN';
  g.appendChild(lbl);

  // Center vertical line (single-connection side)
  const cv=svgE('line'); cv.setAttribute('class','p-vline');
  if(isSplit){cv.setAttribute('x1',cx);cv.setAttribute('y1',p.y-18);cv.setAttribute('x2',cx);cv.setAttribute('y2',p.y);}
  else       {cv.setAttribute('x1',cx);cv.setAttribute('y1',p.y+barH);cv.setAttribute('x2',cx);cv.setAttribute('y2',p.y+barH+18);}
  g.appendChild(cv);

  // Branch vertical lines
  for(let i=0;i<ports;i++){
    const bx=metrics.startX+metrics.gap*i;
    const bv=svgE('line'); bv.setAttribute('class','p-vline');
    if(isSplit){bv.setAttribute('x1',bx);bv.setAttribute('y1',p.y+barH);bv.setAttribute('x2',bx);bv.setAttribute('y2',p.y+barH+18);}
    else       {bv.setAttribute('x1',bx);bv.setAttribute('y1',p.y-18);bv.setAttribute('x2',bx);bv.setAttribute('y2',p.y);}
    g.appendChild(bv);
    // Branch index label
    const bidx=svgE('text'); bidx.setAttribute('font-size','12');
    bidx.setAttribute('fill','rgba(167,139,250,.5)'); bidx.setAttribute('text-anchor','middle');
    bidx.setAttribute('font-family','monospace');
    if(isSplit){bidx.setAttribute('x',bx);bidx.setAttribute('y',p.y+barH+30);}
    else       {bidx.setAttribute('x',bx);bidx.setAttribute('y',p.y-22);}
    bidx.textContent='B'+(i+1);
    g.appendChild(bidx);
  }

  // Resize handles
  ['left','right'].forEach(side=>{
    const rx2=svgE('rect'); rx2.setAttribute('class','p-resize');
    rx2.setAttribute('x', side==='left'?p.x-6:p.x+p.width-6);
    rx2.setAttribute('y',p.y-2); rx2.setAttribute('width',12); rx2.setAttribute('height',barH+4);
    rx2.dataset.side=side;
    rx2.addEventListener('mousedown',e=>{e.stopPropagation();startResize(e,p.id,side);});
    g.appendChild(rx2);
  });

  // ── Ports LAST (highest z-order) so they receive clicks ──
  // Single port (Transition side)
  const singPY = isSplit ? p.y : p.y+barH;
  const singPort = isSplit?'top':'bottom';
  addParPort(g, cx, singPY, p.id, singPort, true);

  // Branch ports (Step side) — one per branch, each individually clickable
  const branchPY = isSplit ? p.y+barH : p.y;
  for(let i=0;i<ports;i++){
    const bx=metrics.startX+metrics.gap*i;
    const bPort = isSplit?`bottom-${i}`:`top-${i}`;
    addParPort(g, bx, branchPY, p.id, bPort, false);
  }

  g.addEventListener('mousedown',e=>elDown(e,p.id,'parallel'));
  g.addEventListener('click',e=>{e.stopPropagation();selectEl(p.id,'parallel',e);});
  return g;
}

// Parallel bar ports — drag-to-connect, distinct colors per role, direction-aware
function addParPort(g, x, y, id, port, isSingleSide) {
  const isSplit = state.parallels.find(p=>p.id===id)?.type==='split';
  // Color logic:
  //   AND-Split: top (single input from Transition) = green; bottom-N (output to Step) = purple
  //   AND-Join:  top-N (input from Step) = purple; bottom (single output to Transition) = green
  const isInputPort = isSplit ? port==='top' : port.startsWith('top-');
  const portColor = isSingleSide ? 'var(--green)' : 'var(--purple)';
  const dirLabel = isSplit
    ? (port==='top' ? '←T' : 'S→')
    : (port.startsWith('top-') ? '←S' : 'T→');

  // Outer glow ring
  const ring = svgE('circle');
  ring.setAttribute('cx',x); ring.setAttribute('cy',y); ring.setAttribute('r','12');
  ring.setAttribute('fill','none');
  ring.setAttribute('stroke', portColor);
  ring.setAttribute('stroke-width','1.5');
  ring.setAttribute('opacity','0');
  ring.setAttribute('class','par-port-ring');
  ring.setAttribute('pointer-events','none');
  g.appendChild(ring);

  // Direction arrow indicator (shows on hover)
  const dirT = svgE('text');
  dirT.setAttribute('x', x); dirT.setAttribute('y', y + (isSplit?(port==='top'?-14:14):(port.startsWith('top-')?-14:14)));
  dirT.setAttribute('text-anchor','middle'); dirT.setAttribute('font-size','10');
  dirT.setAttribute('fill', portColor); dirT.setAttribute('opacity','0');
  dirT.setAttribute('pointer-events','none'); dirT.setAttribute('class','par-port-ring');
  dirT.setAttribute('font-family','monospace');
  dirT.textContent = dirLabel;
  g.appendChild(dirT);

  const c = svgE('circle');
  c.setAttribute('class','conn-port');
  c.setAttribute('cx',x); c.setAttribute('cy',y); c.setAttribute('r','9');
  c.setAttribute('fill', portColor);
  c.setAttribute('stroke','var(--bg)'); c.setAttribute('stroke-width','1.5');
  c.dataset.id=id; c.dataset.type='parallel'; c.dataset.port=port;
  c.setAttribute('style','pointer-events:all;cursor:crosshair;');

  c.addEventListener('mouseenter',()=>{
    ring.setAttribute('opacity','0.7');
    dirT.setAttribute('opacity','0.9');
    c.setAttribute('r','11');
  });
  c.addEventListener('mouseleave',()=>{
    ring.setAttribute('opacity','0');
    dirT.setAttribute('opacity','0');
    c.setAttribute('r','9');
  });

  // Mousedown on port = start drag-connect immediately
  c.addEventListener('mousedown', e=>{
    e.stopPropagation();
    e.preventDefault();
    if(tool==='delete') return;
    // Start connecting from this specific port
    startPortDragConnect(id, 'parallel', port, x, y, e);
  });

  // Click also works (for tool=connect mode)
  c.addEventListener('click', e=>{
    e.stopPropagation();
    handlePortClick(id,'parallel',port);
  });

  g.appendChild(c);
}

// Also upgrade regular addPort to support drag-to-connect
function addPort(g, x, y, id, type, port) {
  const c=svgE('circle'); c.setAttribute('class','conn-port');
  c.setAttribute('cx',x); c.setAttribute('cy',y); c.setAttribute('r','7');
  c.dataset.id=id; c.dataset.type=type; c.dataset.port=port;
  c.addEventListener('click',e=>{e.stopPropagation();handlePortClick(id,type,port);});
  c.addEventListener('mousedown',e=>{
    e.stopPropagation();
    if(tool==='select'||tool==='connect'){
      startPortDragConnect(id, type, port, x, y, e);
    }
  });
  g.appendChild(c);
}


