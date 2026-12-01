//  Build unit selector cho Unit Config mode

type MsDiagramMeta = GrafcetStudioProject.DiagramMeta;

declare function esc2(s: unknown): string;

// Build unit radio list
function cgBuildUnitList(): void {
  const wrap = document.getElementById('cg-unit-list');
  if (!wrap) return;
  wrap.innerHTML = '';

  const units = project.units || [];
  const allDiags: MsDiagramMeta[] = project.diagrams || [];
  const hasOrphans = allDiags.some(d => !d.unitId);

  if (!units.length && !hasOrphans) {
    wrap.innerHTML = '<span class="cg-empty">No units found</span>';
    return;
  }

  let firstId: string | null = null;

  units.forEach((u, i) => {
    const count = allDiags.filter(d => d.unitId === u.id).length;
    const lbl = document.createElement('label');
    lbl.className = 'cg-radio-lbl';
    lbl.innerHTML = `<input type="radio" name="cg-unit-radio" value="${u.id}"
      onchange="cgOnUnitSelect('${u.id}')">${esc2(u.name || u.id)}
      <span class="cg-count">(${count})</span>`;
    wrap.appendChild(lbl);
    if (i === 0) firstId = u.id;
  });

  if (hasOrphans) {
    const count = allDiags.filter(d => !d.unitId).length;
    const lbl = document.createElement('label');
    lbl.className = 'cg-radio-lbl';
    lbl.innerHTML = `<input type="radio" name="cg-unit-radio" value="__none__"
      onchange="cgOnUnitSelect('__none__')">(No unit)
      <span class="cg-count">(${count})</span>`;
    wrap.appendChild(lbl);
    if (!firstId) firstId = '__none__';
  }

  // Pre-select first unit and render its diagrams
  if (firstId) {
    const radio = wrap.querySelector(`input[value="${firstId}"]`);
    if (radio) (radio as HTMLInputElement).checked = true;
    cgBuildDiagForUnit(firstId);
  }
}

//  Called when user selects a unit radio button
function cgOnUnitSelect(unitId: string): void {
  cgBuildDiagForUnit(unitId);
  const root = document.getElementById('cg-files');
  const stat = document.getElementById('cg-stat');
  if (root) root.innerHTML = '<div class="cg-empty">Unit selected. Choose Generate to create code.</div>';
  if (stat) stat.textContent = 'Unit selected';
}

// Build diagram checkboxes for the selected unit
function cgBuildDiagForUnit(unitId: string): void {
  const listWrap = document.getElementById('cg-diag-list');
  const section  = document.getElementById('cg-unit-diag-section');
  if (!listWrap) return;
  listWrap.innerHTML = '';

  const diags = (project.diagrams || []).filter(d =>
    unitId === '__none__' ? !d.unitId : d.unitId === unitId
  );

  if (section) section.style.display = diags.length ? 'block' : 'none';

  diags.forEach(d => {
    const modeName = d.mode || 'Auto';
    const modeColor = DIAGRAM_MODE_COLORS[modeName] || 'var(--text3)';
    const isMacroStep = d.diagramType === 'MacroStep';
    const typeColor = isMacroStep ? 'var(--blue)' : 'var(--amber)';
    // Excluded flows are listed for context but cannot be picked.
    const excluded = d.excludeFromCodegen === true;
    const lbl = document.createElement('label');
    lbl.className = 'cg-flow-row' + (excluded ? ' cg-flow-excluded' : '');
    lbl.dataset.diagId = d.id;
    if (excluded) lbl.title = 'Excluded from codegen (flow properties)';
    lbl.innerHTML = `<input type="checkbox" value="${esc2(d.id)}" ${excluded ? 'disabled' : 'checked'} onchange="cgOnDiagSelectionChanged()">
      <span class="tree-item-mode-dot" style="background:${modeColor};box-shadow:0 0 5px ${modeColor};"></span>
      <span class="cg-flow-name">${esc2(d.name || d.id)}</span>
      <span class="cg-flow-mode">${excluded ? 'Excluded' : esc2(modeName)}</span>
      <span class="tree-item-type-badge cg-flow-type" style="border-color:${typeColor};color:${typeColor};">${isMacroStep ? 'MacroStep' : 'Macro'}</span>`;
    listWrap.appendChild(lbl);
  });
  cgUpdateDiagCount();
}

function cgOnDiagSelectionChanged(): void {
  cgUpdateDiagCount();
  cgUpdatePreview();
}

function cgUpdateDiagCount(): void {
  const count = document.getElementById('cg-diag-count');
  if (!count) return;
  const total = document.querySelectorAll('#cg-diag-list input[type=checkbox]:not(:disabled)').length;
  count.textContent = cgGetSelectedDiagramIds().length + '/' + total;
}

function cgSelectAll(val: boolean): void {
  document.querySelectorAll<HTMLInputElement>('#cg-diag-list input[type=checkbox]:not(:disabled)')
    .forEach(c => { c.checked = val; });
  cgOnDiagSelectionChanged();
}


//  Live preview
function cgUpdatePreview(): void {
  const target = (document.getElementById('cg-target') as HTMLSelectElement | null)?.value || 'Keyence';
  const unitId = cgGetDefaultUnitId();
  const selectedDiagramIds = cgGetSelectedDiagramIds();

  // All codegen targets use a single selected Unit Config payload.
  const baseMRWrap  = document.getElementById('cg-base-mr-wrap');
  const unitWrap    = document.getElementById('cg-unit-wrap');
  if (baseMRWrap) baseMRWrap.style.display = 'none';
  if (unitWrap)   unitWrap.style.display   = '';

  const root = document.getElementById('cg-files');
  const stat = document.getElementById('cg-stat');
  if (!root) return;

  root.innerHTML = '<div class="cg-empty">Nothing generated yet. Go back and choose Generate.</div>';
  if (stat) stat.textContent = 'Waiting for unit selection';
}

// Syntax highlight cho Unit Config output
function cgResolveHostPlatform(target: string): string {
  return target || 'Keyence';
}
function cgGetDefaultUnitId(): string {
  const unitRadio = document.querySelector<HTMLInputElement>('#cg-unit-list input[name="cg-unit-radio"]:checked');
  if (unitRadio) return unitRadio.value;
  const firstUnit = (project.units || [])[0];
  if (firstUnit) return firstUnit.id || '';
  return (project.diagrams || []).some(d => !d.unitId) ? '__none__' : '';
}

function cgGetSelectedDiagramIds(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLInputElement>('#cg-diag-list input[type=checkbox]:checked')
  ).map(c => c.value);
}
