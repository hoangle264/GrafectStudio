"use strict";

type MdCodegenFile = GrafcetStudioProject.CodegenFile;

declare function esc2(s: unknown): string;
declare function flushState(): void;
declare function cgBuildUnitList(): void;
declare function cgUpdatePreview(): void;
declare function cgGenerateSelectedUnit(): boolean;
declare function cgGenerateAllUnits(): boolean;
declare function cgResolveHostPlatform(target: string): string;
declare function openTemplateEditor(): void;
declare function openCodegenTab(): void;
declare function saveProject(): void;
declare function confirmDialog(title: string, message: string, okLabel?: string, danger?: boolean): Promise<boolean>;

let cgSavedPaths: { deviceLibraryPath: string; templatePath: string; outputPath: string } = { deviceLibraryPath: '', templatePath: '', outputPath: '' };
let cgSavedSiemensTiaConfig: { projectPath: string; deviceName: string; plcName: string; targetFolderPath: string; overwriteMode: string; tiaVersion: string } = { projectPath: '', deviceName: '', plcName: '', targetFolderPath: 'Program blocks', overwriteMode: 'FailIfExists', tiaVersion: 'V19' };
let cgPendingSiemensTiaPush = false;

let cgStep = 1;

// Output diff (docs/DESIGN_OUTPUT_DIFF.md): 'diff' shows only the rungs that changed since "Đánh dấu đã nạp",
// 'ladder' the whole .mnm file drawn by kvladder, 'full' the text. The choice holds for the session.
type CgView = 'diff' | 'ladder' | 'full';
let cgDiffView: CgView = 'diff';
let cgCurrentDiff: GrafcetStudioOutputDiff.FileDiff | null = null;
let cgCurrentGroups: GrafcetStudioOutputDiff.FlowGroup[] = [];

/**
 * Generate Code opens the wizard in its own tab (like the Template Editor), so the result has the whole work area
 * and stays there while you switch to a diagram or a template. The header button starts again from step 1;
 * clicking the tab shows it as it was.
 */
function showGenerateCodeModal(): void {
  if (activeDiagramId && typeof flushState === 'function') flushState();
  const panel = document.getElementById('codegen-main-panel');
  if (!panel) return;
  openCodegenTab();
  cgBuildWizard(panel);
}

/** The Generate Code tab was shown again (tab click, Undo): an empty panel gets a new wizard. */
function codegenTabShown(): void {
  const panel = document.getElementById('codegen-main-panel');
  if (panel && !document.getElementById('cg-root')) cgBuildWizard(panel);
  else cgRefreshNotes();
}

function cgBuildWizard(panel: HTMLElement): void {
  panel.innerHTML = `
    <div id="cg-root" class="modal cg-modal cg-tab" aria-label="Generate code">
      <div class="cg-head">
        <span class="cg-title">GENERATE CODE</span>
        <div class="cg-stepper" id="cg-stepper">
          <span class="cg-stepper-item" data-step="1" onclick="cgGoStep(1)"><span class="cg-stepper-num">1</span>Target</span>
          <span class="cg-stepper-item" data-step="2" onclick="cgGoStep(2)"><span class="cg-stepper-num">2</span>Scope</span>
          <span class="cg-stepper-item" data-step="3"><span class="cg-stepper-num">3</span>Result</span>
        </div>
        <button class="btn cg-close" onclick="closeTab(CODEGEN_TAB_ID)" title="Close">✕</button>
      </div>

      <!-- Step 1: Target -->
      <div class="cg-step" data-step="1">
        <p class="cg-step-intro">Choose what to generate code for.</p>
        <div class="cg-field">
          <div class="cg-field-label">Target PLC</div>
          <select id="cg-target" class="cg-select cg-select-wide" onchange="cgOnTargetChanged()">
            <option value="Keyence">Keyence Mnemonic List</option>
            <option value="siemens-lad">Siemens LAD XML</option>
          </select>
        </div>

        <div id="cg-base-mr-wrap" class="is-hidden">
          <input id="cg-base-mr" type="number" min="0" max="9999" value="100" step="2" oninput="cgUpdatePreview()">
        </div>

        <div id="cg-siemens-lad-panel" class="cg-panel is-hidden">
          <div class="cg-mode-row">
            <span class="cg-field-label">Siemens TIA mode</span>
            <label><input type="radio" name="cg-siemens-lad-mode" value="preview" checked onchange="cgOnSiemensLadConfigChanged()"> Preview XML</label>
            <label><input type="radio" name="cg-siemens-lad-mode" value="push" onchange="cgOnSiemensLadConfigChanged()"> Push to TIA</label>
            <label>TIA <select id="cg-tia-version" class="cg-select" onchange="cgOnSiemensLadConfigChanged()"><option value="V19">V19</option><option value="V20">V20</option></select></label>
            <span id="cg-siemens-lad-status" class="cg-mode-status">Preview XML mode</span>
          </div>
          <div id="cg-siemens-tia-config" class="cg-tia-grid">
            <label>TIA Project Path</label>
            <input id="cg-tia-project-path" class="cg-input" oninput="cgOnSiemensLadConfigChanged()" placeholder="Optional if project is already open">
            <label>Overwrite</label>
            <select id="cg-tia-overwrite-mode" class="cg-select" onchange="cgOnSiemensLadConfigChanged()"><option value="FailIfExists">Fail if exists</option><option value="Overwrite">Overwrite</option><option value="Rename">Rename</option></select>
            <label>Device / Station</label>
            <input id="cg-tia-device-name" class="cg-input" oninput="cgOnSiemensLadConfigChanged()" placeholder="TIA device name">
            <label>PLC Name</label>
            <input id="cg-tia-plc-name" class="cg-input" oninput="cgOnSiemensLadConfigChanged()" placeholder="PLC/device item name">
            <label>Block Folder</label>
            <input id="cg-tia-target-folder" class="cg-input" oninput="cgOnSiemensLadConfigChanged()" value="Program blocks" placeholder="Program blocks/Generated">
            <div class="cg-tia-note">Generating XML first, then importing it through the host bridge.</div>
          </div>
        </div>

        <div class="cg-advanced">
          <div class="cg-advanced-toggle" onclick="cgToggleAssetPaths()">
            <span id="asset-paths-chevron">&gt;</span>Advanced: file paths<span id="asset-paths-summary" class="cg-count"></span>
          </div>
          <div id="asset-paths-body" class="cg-advanced-body">
            <div class="cg-paths-grid">
              <label>Device Library</label><input id="cg-device-library-path" class="cg-input" value="config/Devices.json" oninput="cgUpdateAssetPathStatus(); cgUpdatePreview()"><span class="cg-path-btns"><button class="btn" onclick="cgBrowseCodegenPath('deviceLibrary')">Browse...</button><button class="btn" onclick="dlOpenFromGenerate()" title="Add and edit device types in this device library">Edit…</button></span>
              <label>Template Root</label><input id="cg-template-root-path" class="cg-input" value="templates" oninput="cgUpdateAssetPathStatus(); cgUpdatePreview()" onchange="cgSetTemplateRoot(this.value)"><button class="btn" onclick="cgBrowseCodegenPath('templateRoot')">Browse...</button>
              <label>Output Folder</label><input id="cg-output-root-path" class="cg-input" value="" oninput="cgUpdateAssetPathStatus(); cgUpdatePreview()"><button class="btn" onclick="cgBrowseCodegenPath('outputRoot')">Browse...</button>
            </div>
            <div id="asset-paths-status" class="cg-paths-status"></div>
          </div>
        </div>
      </div>

      <!-- Step 2: Scope -->
      <div class="cg-step" data-step="2">
        <p class="cg-step-intro">Choose the unit to generate, and which of its diagrams to include.</p>
        <div id="cg-unit-wrap" class="cg-field">
          <div class="cg-field-label">Unit</div>
          <div id="cg-unit-list" class="cg-chip-row"></div>
        </div>
        <div id="cg-unit-diag-section" class="cg-unit-diag-section">
          <div class="cg-field-label">Diagrams <span id="cg-diag-count" class="cg-count"></span>
            <span class="cg-foot-spacer"></span>
            <button class="cg-link-btn" onclick="cgSelectAll(true)">all</button>
            <button class="cg-link-btn muted" onclick="cgSelectAll(false)">none</button>
          </div>
          <div id="cg-diag-list" class="cg-flow-list"></div>
        </div>
      </div>

      <!-- Step 3: Result -->
      <div class="cg-step cg-step-result" data-step="3">
        <div id="cg-files"></div>
      </div>

      <div id="cg-names" class="cg-names" role="status" hidden></div>
      <div id="cg-checks" class="cg-names cg-checks" role="status" hidden></div>

      <div class="cg-foot" data-step="1">
        <span class="cg-foot-spacer"></span>
        <button class="btn a" onclick="cgGoStep(2)">Next: Scope</button>
      </div>
      <div class="cg-foot" data-step="2">
        <button class="btn" onclick="cgGoStep(1)">Back</button>
        <button class="cg-link-btn cg-hidden-notes" onclick="cgShowHiddenNotes()" title="Hiện lại các cảnh báo đã ẩn" hidden></button>
        <span class="cg-foot-spacer"></span>
        <button class="btn" onclick="cgGenerateAllUnits(); cgGoStep(3)">Generate all units</button>
        <button class="btn a" onclick="cgGenerateSelectedUnit(); cgGoStep(3)">Generate selected unit</button>
      </div>
      <div class="cg-foot" data-step="3">
        <button class="btn" onclick="cgGoStep(2)">Back</button>
        <button class="cg-link-btn cg-hidden-notes" onclick="cgShowHiddenNotes()" title="Hiện lại các cảnh báo đã ẩn" hidden></button>
        <span id="cg-stat" class="cg-stat"></span>
        <button class="btn" onclick="openTemplateEditor()" title="Open the Template Editor tab (this tab stays open)">Template Editor</button>
        <button class="btn" id="cg-kv-load" onclick="kvLoadStart()" title="Thêm hoặc thay các module đang tích trong project đang mở ở KV STUDIO. Có sao lưu và hỏi trước khi ghi; không Transfer xuống PLC">Nạp vào KV STUDIO</button>
        <button class="btn" id="cg-mark-loaded" onclick="cgMarkLoaded()" title="Lưu các file đang tích làm mốc: lần sau chỉ hiện các rung thay đổi so với bản này">Đánh dấu đã nạp</button>
        <button class="btn" id="cg-copy-all" onclick="cgCopyAllFiles()">Copy all</button>
        <button class="btn a" id="cg-download-zip" onclick="cgDownloadAllFiles()">Download ZIP</button>
      </div>
    </div>`;

  cgApplySavedPaths();
  cgApplySavedSiemensTiaConfig();
  cgBuildUnitList();
  cgUpdateAssetPathStatus();
  cgUpdateSiemensLadPanel();
  cgGoStep(1);
  cgUpdatePreview();
}

function cgGoStep(step: number): void {
  const root = document.getElementById('cg-root');
  if (!root) return;
  cgStep = Math.max(1, Math.min(3, step));
  root.querySelectorAll<HTMLElement>('.cg-step').forEach(el => el.classList.toggle('active', Number(el.dataset.step) === cgStep));
  root.querySelectorAll<HTMLElement>('.cg-foot').forEach(el => el.classList.toggle('active', Number(el.dataset.step) === cgStep));
  root.querySelectorAll<HTMLElement>('.cg-stepper-item').forEach(el => {
    const n = Number(el.dataset.step);
    el.classList.toggle('active', n === cgStep);
    el.classList.toggle('done', n < cgStep);
  });
  cgRefreshNotes();
}

/** What the host warned about in the last generation: listed in the Result step, the toast is gone too soon to act on it. */
let cgChecks: string[] = [];

/**
 * The warnings the user closed with ×, until the app is closed. Kept by text: a box stays away over the next
 * generations while it has nothing new to say, and comes back whole as soon as it has.
 */
const cgHiddenNotes = { names: new Set<string>(), checks: new Set<string>() };
type CgNoteKind = keyof typeof cgHiddenNotes;

function cgNotesHidden(kind: CgNoteKind, notes: string[]): boolean {
  return notes.length > 0 && notes.every(note => cgHiddenNotes[kind].has(note));
}

function cgNoteCloseButton(kind: CgNoteKind): string {
  return `<button class="cg-note-close" onclick="cgHideNotes('${kind}')" title="Ẩn, chỉ hiện lại khi có cảnh báo mới" aria-label="Ẩn cảnh báo">×</button>`;
}

function cgHideNotes(kind: CgNoteKind): void {
  cgHiddenNotes[kind] = new Set(kind === 'checks' ? cgChecks : cgUndeclaredNames().map(n => n.name));
  cgRefreshNotes();
}

function cgShowHiddenNotes(): void {
  cgHiddenNotes.names.clear();
  cgHiddenNotes.checks.clear();
  cgRefreshNotes();
}

function cgRefreshNotes(): void {
  cgShowUndeclaredNames();
  cgShowChecks();
}

/** The button in the footer that brings the closed warnings of this step back. */
function cgUpdateHiddenNotesButton(): void {
  const count = ['cg-names', 'cg-checks'].reduce((sum, id) => sum + Number(document.getElementById(id)?.dataset.hiddenNotes || 0), 0);
  document.querySelectorAll<HTMLElement>('.cg-hidden-notes').forEach(button => {
    button.hidden = !count;
    button.textContent = count ? `⚠ ${count} cảnh báo đã ẩn` : '';
  });
}

function cgSetChecks(warnings: string[]): void {
  cgChecks = warnings;
  cgShowChecks();
}

function cgShowChecks(): void {
  const box = document.getElementById('cg-checks');
  if (!box) return;
  const closed = cgStep === 3 && cgNotesHidden('checks', cgChecks);
  box.dataset.hiddenNotes = String(closed ? cgChecks.length : 0);
  cgUpdateHiddenNotesButton();
  box.hidden = cgStep !== 3 || !cgChecks.length || closed;
  box.innerHTML = box.hidden ? '' : `${cgNoteCloseButton('checks')}<strong>${cgChecks.length} cảnh báo</strong> (code vẫn được sinh)<ul>${cgChecks.map(text => `<li>${esc2(text)}</li>`).join('')}</ul>`;
}

/** Names in the flows (all but those left out of codegen) that are neither a variable nor a constant of the project, nor in `alsoKnown`. */
function cgUndeclaredNames(alsoKnown: string[] = []): GrafcetStudioConstants.Undeclared[] {
  if (activeDiagramId && typeof flushState === 'function') flushState();
  const known = (project.ioMapping?.physicalIOs || []).map(io => io.deviceTag).concat(alsoKnown);
  return GrafcetStudioConstants.undeclared((project.diagrams || []).filter(d => !d.excludeFromCodegen).map(diagram => {
    const flow = loadDiagramData(diagram.id)?.state;
    return { flow: diagram.name || diagram.id, steps: flow?.steps || [], transitions: flow?.transitions || [],
      known: GrafcetStudioAIApply.knownVariableLabels(project, (flow || null) as { vars?: Array<{ label?: string }> } | null).concat(known) };
  }));
}

/**
 * The undeclared names, listed before and after generating. A warning only: the code carries such a name as it is,
 * and the PLC program may declare it on its own. They are added to the workbook from Sync (wsConstantsHtml).
 */
function cgShowUndeclaredNames(): void {
  const box = document.getElementById('cg-names');
  if (!box) return;
  const names = cgStep === 1 ? [] : cgUndeclaredNames();
  const closed = cgNotesHidden('names', names.map(n => n.name));
  box.dataset.hiddenNotes = String(closed ? names.length : 0);
  cgUpdateHiddenNotesButton();
  box.hidden = !names.length || closed;
  if (box.hidden) return;
  box.innerHTML = `${cgNoteCloseButton('names')}<strong>${names.length} tên không phải biến, cũng không phải hằng số</strong> (mọi flow của project). Vẫn sinh code được, tên được giữ nguyên. Khai báo ở sheet Constants (Tools › Sync from Excel có nút thêm), hoặc sửa lại nếu gõ sai.<ul>`
    + names.map(n => `<li><code>${esc2(n.name)}</code> ${esc2(n.where.slice(0, 3).join('; '))}${n.where.length > 3 ? ` và ${n.where.length - 3} chỗ nữa` : ''}</li>`).join('') + '</ul>';
}

function cgAllFiles(): MdCodegenFile[] {
  return (window.GrafcetStudio && (window.GrafcetStudio as unknown as { codegenLastFiles?: MdCodegenFile[] }).codegenLastFiles) || [];
}

function cgSelectedFileIndex(): number {
  const index = window.GrafcetStudio && (window.GrafcetStudio as unknown as { codegenSelectedFileIndex?: number }).codegenSelectedFileIndex;
  return typeof index === 'number' ? index : -1;
}

function cgSetSelectedFileIndex(index: number): void {
  if (window.GrafcetStudio) (window.GrafcetStudio as unknown as { codegenSelectedFileIndex?: number }).codegenSelectedFileIndex = index;
}

function cgExportSettings(): GrafcetStudioProject.CodegenExportSettings | undefined {
  return typeof project !== 'undefined' && project ? project.codegenExport : undefined;
}

/** The generated files ticked in the Result step: the FILE list, Copy all, Download ZIP and "Đánh dấu đã nạp" use only these. */
function cgSelectedFiles(): MdCodegenFile[] {
  const files = cgAllFiles();
  // A single file has no picker (cgRenderGeneratedFiles), so it cannot be unticked: it is always exported.
  return files.length > 1 ? GrafcetStudioExportSelect.api.selectedFiles(files, cgExportSettings()) : files;
}

function cgRenderGeneratedFiles(files: MdCodegenFile[]): void {
  const root = document.getElementById('cg-files');
  if (!root) return;
  if (!window.GrafcetStudio) window.GrafcetStudio = {};
  (window.GrafcetStudio as unknown as { codegenLastFiles?: MdCodegenFile[] }).codegenLastFiles = Array.isArray(files) ? files : [];
  cgSetSelectedFileIndex(-1);
  cgUpdateMarkLoadedButton();

  if (!files || !files.length) {
    root.innerHTML = '<div class="cg-empty">No files generated yet.</div>';
    cgUpdateExportButtons();
    return;
  }

  // One file (Siemens LAD) needs no picker.
  const pick = files.length > 1;
  root.innerHTML = `<div class="cg-result-body${pick ? '' : ' cg-no-pick'}">`
    + (pick ? '<aside id="cg-pick" class="cg-pick" aria-label="File xuất"></aside>' : '')
    + `<section class="cg-result-view"><div class="cg-file-bar"><label for="cg-file-select">FILE</label><select id="cg-file-select" class="cg-select cg-file-select" onchange="cgShowGeneratedFile(this.value)"></select>`
    + `<span id="cg-view-toggle" class="od-view-toggle"><button class="btn" data-view="diff" onclick="cgSetDiffView('diff')">Thay đổi</button><button class="btn" data-view="ladder" onclick="cgSetDiffView('ladder')" title="Vẽ cả file thành ladder">Ladder</button><button class="btn" data-view="full" onclick="cgSetDiffView('full')" title="Toàn bộ file dạng text">Mnemonic</button></span>`
    + `<span class="cg-foot-spacer"></span><button class="btn" id="cg-copy-file" onclick="cgCopySelectedFile()">Copy file</button><button class="btn" id="cg-download-file" onclick="cgDownloadSelectedFile()">Download file</button></div>`
    + `<div id="cg-file-meta" class="cg-file-meta"></div><pre id="cg-file-preview" class="cg-file-preview"></pre><div id="cg-diff-view" class="od-view"></div></section></div>`;
  cgRenderExportPick();
  cgRefreshFileSelect();
}

/** The tick boxes of the Result step, grouped by kind (Units / Hệ thống / Thiết bị / Khai báo / Tự thêm). */
function cgRenderExportPick(): void {
  const root = document.getElementById('cg-pick');
  const files = cgAllFiles();
  if (root) {
    const settings = cgExportSettings();
    const groups = GrafcetStudioExportSelect.api.groupFiles(files).map(group => {
      const rows = group.files.map(file => {
        const index = files.indexOf(file);
        const on = GrafcetStudioExportSelect.api.isSelected(file, settings);
        const path = String(file.path || '');
        const diff = cgHasBaseline() ? cgDiffOf(file) : null;
        const changed = diff && diff.changed ? `<em class="cg-pick-chg" title="${diff.changed} rung thay đổi so với bản đã nạp">${diff.changed} đổi</em>` : '';
        return `<label class="cg-pick-row${on ? '' : ' off'}" title="${esc2(path)}"><input type="checkbox" data-index="${index}"${on ? ' checked' : ''} onchange="cgToggleExportFile(${index}, this.checked)">`
          + `<span class="cg-pick-name">${esc2(path.split('/').pop() || path)}</span>${changed}</label>`;
      }).join('');
      const tag = group.custom ? '<span class="cg-pick-tag">templates/files/project</span>' : '';
      return `<div class="cg-pick-group"><div class="cg-pick-group-head">${esc2(group.label)}${tag}</div>${rows}</div>`;
    }).join('');
    root.innerHTML = `<div class="cg-pick-head"><strong>File xuất</strong><span id="cg-pick-count" class="cg-count"></span><span class="cg-foot-spacer"></span>`
      + `<button class="cg-link-btn" onclick="cgSelectAllExportFiles(true)">tất cả</button><button class="cg-link-btn muted" onclick="cgSelectAllExportFiles(false)">bỏ hết</button></div>`
      + groups
      + '<div class="cg-pick-hint">Lựa chọn được lưu theo project. Thêm file: Template Editor → + File mới.</div>';
  }
  cgUpdateExportButtons();
}

/** Counts and the buttons that act on the ticked files. */
function cgUpdateExportButtons(): void {
  const total = cgAllFiles().length;
  const count = cgSelectedFiles().length;
  const label = document.getElementById('cg-pick-count');
  if (label) label.textContent = `${count}/${total} file`;
  const zip = document.getElementById('cg-download-zip') as HTMLButtonElement | null;
  if (zip) zip.textContent = total > 1 ? `Download ZIP (${count})` : 'Download ZIP';
  ['cg-download-zip', 'cg-copy-all', 'cg-mark-loaded', 'cg-kv-load'].forEach(id => {
    const button = document.getElementById(id) as HTMLButtonElement | null;
    if (button) button.disabled = total > 0 && count === 0;
  });
  const load = document.getElementById('cg-kv-load');
  if (load) load.hidden = !GrafcetStudioKvLoad.api.loadable(cgAllFiles()).length;
}

function cgToggleExportFile(index: number, selected: boolean): void {
  const file = cgAllFiles()[index];
  if (!file || typeof project === 'undefined' || !project) return;
  project.codegenExport = GrafcetStudioExportSelect.api.setSelected(project.codegenExport, [file], selected);
  saveProject();
  // Update in place so the focused tick box keeps focus.
  const box = document.querySelector<HTMLInputElement>(`#cg-pick input[data-index="${index}"]`);
  if (box && box.parentElement) box.parentElement.classList.toggle('off', !selected);
  cgUpdateExportButtons();
  cgRefreshFileSelect();
}

function cgSelectAllExportFiles(selected: boolean): void {
  if (typeof project === 'undefined' || !project) return;
  project.codegenExport = GrafcetStudioExportSelect.api.setSelected(project.codegenExport, cgAllFiles(), selected);
  saveProject();
  cgRenderExportPick();
  cgRefreshFileSelect();
}

/** Rebuilds the FILE list from the ticked files, keeping the shown file when it is still ticked. */
function cgRefreshFileSelect(): void {
  const files = cgAllFiles();
  const selected = cgSelectedFiles();
  const select = document.getElementById('cg-file-select') as HTMLSelectElement | null;
  if (!select) return;
  select.innerHTML = selected.map(file => `<option value="${files.indexOf(file)}">${esc2(cgFileOptionLabel(file))}</option>`).join('');
  select.disabled = selected.length === 0;
  ['cg-copy-file', 'cg-download-file'].forEach(id => {
    const button = document.getElementById(id) as HTMLButtonElement | null;
    if (button) button.disabled = selected.length === 0;
  });

  if (!selected.length) {
    cgSetSelectedFileIndex(-1);
    cgCurrentDiff = null;
    cgCurrentGroups = [];
    const preview = document.getElementById('cg-file-preview');
    const meta = document.getElementById('cg-file-meta');
    const diffRoot = document.getElementById('cg-diff-view');
    const toggle = document.getElementById('cg-view-toggle');
    if (preview) { preview.style.display = ''; preview.textContent = 'Chưa chọn file nào. Tích file ở cột bên trái để xem và xuất.'; }
    if (meta) meta.textContent = '';
    if (diffRoot) { diffRoot.style.display = 'none'; diffRoot.innerHTML = ''; }
    if (toggle) toggle.style.display = 'none';
    return;
  }

  const current = files[cgSelectedFileIndex()];
  if (current && selected.includes(current)) {
    cgShowGeneratedFile(cgSelectedFileIndex());
    return;
  }
  const firstChanged = cgHasBaseline() ? selected.find(file => { const diff = cgDiffOf(file); return !!diff && diff.changed > 0; }) : undefined;
  cgShowGeneratedFile(files.indexOf(firstChanged || selected[0]));
}

function cgShowGeneratedFile(index: number | string): void {
  const files = (window.GrafcetStudio && (window.GrafcetStudio as unknown as { codegenLastFiles?: MdCodegenFile[] }).codegenLastFiles) || [];
  const safeIndex = Math.max(0, Math.min(files.length - 1, Number(index) || 0));
  const file = files[safeIndex];
  const preview = document.getElementById('cg-file-preview');
  const meta = document.getElementById('cg-file-meta');
  const select = document.getElementById('cg-file-select') as HTMLSelectElement | null;
  const diffRoot = document.getElementById('cg-diff-view');
  const toggle = document.getElementById('cg-view-toggle');
  if (!file || !preview) return;
  cgSetSelectedFileIndex(safeIndex);
  if (select) select.value = String(safeIndex);
  preview.textContent = file.content || '';
  if (meta) meta.textContent = (file.path || 'file.st') + ' - ' + String((file.content || '').length) + ' chars';

  cgCurrentDiff = cgDiffOf(file);
  cgCurrentGroups = cgCurrentDiff ? GrafcetStudioOutputDiff.api.groups(cgCurrentDiff) : [];
  // The diff view needs rungs (Keyence .mnm) and a loaded baseline to compare with; the ladder view only a .mnm
  // file and kvladder. A view the file cannot have falls back to the text.
  const canDiff = !!cgCurrentDiff && cgHasBaseline();
  const canLadder = /\.mnm$/i.test(file.path || '') && GrafcetStudioOutputLadder.api.style() !== '';
  let view: CgView = cgDiffView === 'diff' && canDiff ? 'diff' : cgDiffView === 'ladder' && canLadder ? 'ladder' : 'full';
  const ladder = view === 'ladder' ? GrafcetStudioOutputLadder.api.drawFile(file.content || '') : null;
  if (view === 'ladder' && !ladder) view = 'full';
  if (toggle) {
    toggle.style.display = canDiff || canLadder ? '' : 'none';
    toggle.querySelectorAll<HTMLElement>('button').forEach(button => {
      const shown = button.dataset.view === 'diff' ? canDiff : button.dataset.view === 'ladder' ? canLadder : true;
      button.style.display = shown ? '' : 'none';
      button.classList.toggle('a', button.dataset.view === view);
    });
  }
  if (meta && ladder) meta.textContent += ` - ${ladder.rungs} rung`;
  preview.style.display = view === 'full' ? '' : 'none';
  if (diffRoot) {
    diffRoot.style.display = view === 'full' ? 'none' : '';
    diffRoot.innerHTML = view === 'diff' && cgCurrentDiff ? cgRenderDiff(cgCurrentDiff, cgCurrentGroups)
      : ladder ? cgRenderFileLadder(ladder) : '';
  }
}

/** The whole file as ladder; what kvladder could not read well is listed above it, the rungs are drawn anyway. */
function cgRenderFileLadder(ladder: GrafcetStudioOutputLadder.FileLadder): string {
  cgEnsureLadderStyle();
  const shown = ladder.problems.slice(0, 5).map(problem => `<div>${esc2(problem)}</div>`).join('');
  const more = ladder.problems.length > 5 ? `<div>… và ${ladder.problems.length - 5} cảnh báo khác</div>` : '';
  const note = ladder.problems.length
    ? `<div class="od-ladder-note"><strong>kvladder: ${ladder.problems.length} cảnh báo</strong> (xem tab Mnemonic để đối chiếu)${shown}${more}</div>`
    : '';
  return `${note}<div class="od-ladder od-ladder-file">${ladder.html}</div>`;
}

function cgSetDiffView(view: CgView): void {
  cgDiffView = view;
  const index = cgSelectedFileIndex();
  if (index >= 0) cgShowGeneratedFile(index);
}

function cgBaseline(): GrafcetStudioProject.LoadedBaseline | null {
  return typeof project !== 'undefined' && project && project.loadedBaseline ? project.loadedBaseline : null;
}

function cgHasBaseline(): boolean {
  const baseline = cgBaseline();
  return !!baseline && Array.isArray(baseline.files) && baseline.files.length > 0;
}

function cgDiffOf(file: MdCodegenFile): GrafcetStudioOutputDiff.FileDiff | null {
  return GrafcetStudioOutputDiff.api.diffFile(file, cgBaseline());
}

function cgFileOptionLabel(file: MdCodegenFile): string {
  const path = file && file.path ? String(file.path) : 'file.st';
  const diff = cgHasBaseline() ? cgDiffOf(file) : null;
  if (!diff) return path;
  return diff.changed ? `${path}  (${diff.changed} thay đổi)` : `${path}  (không đổi)`;
}

const CG_STATUS_LABEL: Record<GrafcetStudioOutputDiff.Status, string> = {
  new: 'Mới',
  logic: 'Đổi logic',
  address: 'Chỉ đổi địa chỉ',
  deleted: 'Xoá',
  same: 'Không đổi'
};

const CG_STATUS_HINT: Record<GrafcetStudioOutputDiff.Status, string> = {
  new: 'Chưa có trong bản đã nạp: dán thêm vào PLC',
  logic: 'Điều kiện thay đổi: dán đè, nên kiểm tra kỹ',
  address: 'Logic y cũ, chỉ dồn bit: vẫn phải dán đè, không cần kiểm tra',
  deleted: 'Không còn trong bản mới: tự xoá trong PLC',
  same: 'Giống bản đã nạp'
};

function cgFormatTime(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (isNaN(date.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function cgRenderDiff(diff: GrafcetStudioOutputDiff.FileDiff, groups: GrafcetStudioOutputDiff.FlowGroup[]): string {
  cgEnsureLadderStyle();
  const badge = (status: GrafcetStudioOutputDiff.Status, text: string) => `<span class="od-badge od-${status}" title="${esc2(CG_STATUS_HINT[status])}">${esc2(text)}</span>`;
  const counts = (['new', 'logic', 'address', 'deleted'] as GrafcetStudioOutputDiff.Status[])
    .filter(status => diff.counts[status] > 0)
    .map(status => badge(status, `${CG_STATUS_LABEL[status]} ${diff.counts[status]}`))
    .join('');
  const mark = diff.markedAt
    ? `So với bản đã nạp lúc ${esc2(cgFormatTime(diff.markedAt))}`
    : 'File này chưa có mốc "đã nạp": mọi rung đều là Mới';
  let html = `<div class="od-summary"><span>${mark}</span>${counts}${diff.changed ? '' : '<span class="od-none">Không có thay đổi</span>'}`
    // The one thing the app cannot paste for the user, so it is said here too.
    + (diff.deleted.length ? '<span class="od-todelete">phải tự xoá trong PLC</span>' : '') + '</div>';

  groups.forEach((group, groupIndex) => {
    if (!group.changed) return;
    const title = group.flowId ? `Flow ${group.flowName}` : 'Output và phần khác';
    const shown = (['new', 'logic', 'address', 'deleted', 'same'] as GrafcetStudioOutputDiff.Status[])
      .filter(status => group.counts[status] > 0)
      .map(status => `${group.counts[status]} ${CG_STATUS_LABEL[status].toLowerCase()}`).join(' · ');
    const current = group.rungs.length - group.counts.deleted;
    const block = group.block;
    const copyBlock = block
      ? `<button class="btn" onclick="cgOdCopyBlock(${groupIndex})" title="Copy ${block.count} rung liền nhau, từ chỗ thay đổi đầu đến chỗ cuối">Copy đoạn thay đổi</button>`
      : '';
    const copyFlow = group.flowId && current
      ? `<button class="btn" onclick="cgOdCopyFlow(${groupIndex})" title="Copy cả ${current} rung của flow theo thứ tự, dán đè một lần">Copy cả flow</button>`
      : '';
    html += `<div class="od-group"><div class="od-group-head"><span class="od-group-title">${esc2(title)}</span>`
      + `<span class="od-group-count">${shown}</span><span class="cg-foot-spacer"></span>${copyBlock}${copyFlow}</div>`;
    if (block) html += `<div class="od-block-note">${cgBlockNote(block)}</div>`;
    const moved: string[] = [];
    group.rungs.forEach((rung, rungIndex) => {
      const id = `${groupIndex}-${rungIndex}`;
      if (rung.status === 'address') moved.push(cgRenderRung(rung, id));
      else if (rung.status !== 'same') html += cgRenderRung(rung, id);
    });
    // Nothing to check in these, so they do not push the real changes off the screen.
    if (moved.length) {
      html += `<details class="od-moved"><summary>${badge('address', `${moved.length} rung chỉ đổi địa chỉ`)} vẫn phải dán, không cần kiểm tra</summary>${moved.join('')}</details>`;
    }
    html += '</div>';
  });
  return html;
}

/** Where "Copy đoạn thay đổi" goes in the PLC. */
function cgBlockNote(block: GrafcetStudioOutputDiff.ChangedBlock): string {
  const name = (text: string) => `<b>${esc2(text)}</b>`;
  if (!block.replaces) return `Đoạn thay đổi: ${block.count} rung, chèn sau rung ${name(block.after)}`;
  const range = block.replaces === 1 ? name(block.from) : `từ ${name(block.from)} đến ${name(block.to)}`;
  return `Đoạn thay đổi: ${block.count} rung, dán thay ${block.replaces} rung trong PLC${block.deletes ? ' (gồm cả rung đỏ)' : ''}: ${range}`;
}

/**
 * A rung is drawn as ladder by kvladder (output-ladder.ts), with its mnemonic text folded below; a rung kvladder
 * cannot draw shows its text as before. "Bản đã nạp" of a changed rung is drawn the same way, shaded where it differs.
 */
function cgRenderRung(rung: GrafcetStudioOutputDiff.RungChange, id: string): string {
  const copy = rung.status === 'deleted' ? '' : `<button class="btn" onclick="cgOdCopyRung('${id}')">Copy</button>`;
  const drawing = GrafcetStudioOutputLadder.api.draw(rung);
  const body = drawing.current
    ? `<div class="od-ladder">${drawing.current}</div><details class="od-mnemonic"><summary>Mnemonic</summary><pre class="od-text">${esc2(rung.text)}</pre></details>`
    : `<pre class="od-text">${esc2(rung.text)}</pre>`;
  const old = rung.status === 'logic' || rung.status === 'address'
    ? `<details class="od-old"><summary>Bản đã nạp</summary>${drawing.old ? `<div class="od-ladder">${drawing.old}</div>` : ''}<pre>${esc2(rung.oldText)}</pre></details>`
    : '';
  const hint = rung.status === 'deleted' ? '<span class="od-where">tự xoá trong PLC</span>'
    : rung.status === 'new' ? `<span class="od-where">${rung.after ? `chèn sau rung: ${esc2(rung.after)}` : 'ở đầu file'}</span>`
    : '';
  return `<div class="od-rung od-rung-${rung.status}"><div class="od-rung-head"><span class="od-badge od-${rung.status}" title="${esc2(CG_STATUS_HINT[rung.status])}">${esc2(CG_STATUS_LABEL[rung.status])}</span>`
    + `<span class="od-name" title="${esc2(rung.key)}">${esc2(rung.title)}</span>${hint}<span class="cg-foot-spacer"></span>${copy}</div>${body}${old}</div>`;
}

/** The ladder drawings share one stylesheet from kvladder, added to the page the first time a diff is shown. */
function cgEnsureLadderStyle(): void {
  if (document.getElementById('kvl-style')) return;
  const css = GrafcetStudioOutputLadder.api.style();
  if (!css) return;
  const style = document.createElement('style');
  style.id = 'kvl-style';
  style.textContent = css;
  document.head.appendChild(style);
}

function cgOdFindRung(id: string): GrafcetStudioOutputDiff.RungChange | null {
  if (!cgCurrentDiff) return null;
  const parts = String(id).split('-');
  const group = cgCurrentGroups[Number(parts[0])];
  return group ? group.rungs[Number(parts[1])] || null : null;
}

function cgOdCopyRung(id: string): void {
  const rung = cgOdFindRung(id);
  if (rung) cgCopyText(rung.text);
}

function cgOdCopyFlow(groupIndex: number): void {
  const group = cgCurrentGroups[groupIndex];
  if (!cgCurrentDiff || !group || !group.flowId) return;
  cgCopyText(GrafcetStudioOutputDiff.api.flowText(cgCurrentDiff, group.flowId));
}

function cgOdCopyBlock(groupIndex: number): void {
  const group = cgCurrentGroups[groupIndex];
  if (group && group.block) cgCopyText(group.block.text);
}

function cgUpdateMarkLoadedButton(): void {
  const button = document.getElementById('cg-mark-loaded');
  const baseline = cgBaseline();
  if (button) button.title = 'Lưu các file đang tích làm mốc: lần sau chỉ hiện các rung thay đổi so với bản này'
    + (baseline ? `\nMốc hiện tại: ${cgFormatTime(baseline.markedAt)}` : '\nChưa có mốc');
}

/**
 * "Đánh dấu đã nạp": the output just generated is what is now in the PLC.
 * Only the ticked files: a file that is not exported is not loaded either, so its old mark stays.
 */
async function cgMarkLoaded(): Promise<void> {
  const files = cgAllFiles();
  const marked = cgSelectedFiles().filter(file => file && Array.isArray(file.rungs));
  if (!marked.length) {
    toast(files.some(file => file && Array.isArray(file.rungs))
      ? 'Không có file .mnm nào đang được tích để đánh dấu.'
      : 'Chưa có output Keyence (.mnm) để đánh dấu. Hãy sinh code trước.');
    return;
  }
  const ok = await confirmDialog(
    'Đánh dấu đã nạp',
    `Lưu ${marked.length} file đang tích làm mốc "đã nạp"?\nLần sau, phần thay đổi sẽ so với bản này. Mốc cũ của các file này sẽ bị thay.`,
    'Đánh dấu');
  if (!ok) return;
  cgStoreLoaded(marked);
  toast('Đã đánh dấu đã nạp');
}

/** These files are what the PLC program has now; the Result step is drawn again against them. */
function cgStoreLoaded(files: MdCodegenFile[]): void {
  project.loadedBaseline = GrafcetStudioOutputDiff.api.markLoaded(project.loadedBaseline, files, new Date().toISOString());
  if (typeof plcMonitorRememberLoaded === 'function') plcMonitorRememberLoaded(files);
  saveProject();
  cgRenderGeneratedFiles(cgAllFiles());
}

function cgCopySelectedFile(): void {
  const file = cgAllFiles()[cgSelectedFileIndex()];
  if (!file) return;
  cgCopyText(file.content || '');
}

function cgDownloadSelectedFile(): void {
  const file = cgAllFiles()[cgSelectedFileIndex()];
  if (!file) return;
  cgDownloadTextFile(cgSafeFilename(file.path || 'export.mnm'), file.content || '');
}

function cgCopyAllFiles(): void {
  const files = cgSelectedFiles();
  const text = files.map(file => `// FILE: ${file.path || 'file.st'}\n${file.content || ''}`).join('\n\n');
  if (text) cgCopyText(text);
}

function cgDownloadAllFiles(): void {
  const files = cgSelectedFiles();
  const platform = cgResolveHostPlatform((document.getElementById('cg-target') as HTMLSelectElement | null)?.value || 'Keyence');
  if (!files.length) {
    if (cgAllFiles().length) toast('Chưa chọn file nào để xuất.');
    return;
  }
  if (!cgExportViaHost(files, platform)) toast('Host export is unavailable');
}

function cgDownloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content || ''], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename || 'export.mnm';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function cgSafeFilename(path: string): string {
  return String(path || 'export.mnm').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'export.mnm';
}

function cgCopyText(text: string): void {
  navigator.clipboard.writeText(text || '').then(() => toast('Copied to clipboard'));
}

function cgOnTargetChanged(): void {
  cgUpdatePreview();
  cgUpdateSiemensLadPanel();
}

function cgGetSiemensLadMode(): string {
  return document.querySelector<HTMLInputElement>('input[name="cg-siemens-lad-mode"]:checked')?.value || 'preview';
}

function cgGetSiemensTiaConfig(): { projectPath: string; deviceName: string; plcName: string; targetFolderPath: string; overwriteMode: string; tiaVersion: string } {
  return {
    projectPath: ((document.getElementById('cg-tia-project-path') as HTMLInputElement | null)?.value || '').trim(),
    deviceName: ((document.getElementById('cg-tia-device-name') as HTMLInputElement | null)?.value || '').trim(),
    plcName: ((document.getElementById('cg-tia-plc-name') as HTMLInputElement | null)?.value || '').trim(),
    targetFolderPath: ((document.getElementById('cg-tia-target-folder') as HTMLInputElement | null)?.value || 'Program blocks').trim(),
    overwriteMode: (document.getElementById('cg-tia-overwrite-mode') as HTMLSelectElement | null)?.value || 'FailIfExists',
    tiaVersion: (document.getElementById('cg-tia-version') as HTMLSelectElement | null)?.value || 'V19'
  };
}

function cgApplySavedSiemensTiaConfig(): void {
  const config = cgSavedSiemensTiaConfig || {} as typeof cgSavedSiemensTiaConfig;
  const values: Record<string, string> = {
    'cg-tia-project-path': config.projectPath || '',
    'cg-tia-device-name': config.deviceName || '',
    'cg-tia-plc-name': config.plcName || '',
    'cg-tia-target-folder': config.targetFolderPath || 'Program blocks',
    'cg-tia-overwrite-mode': config.overwriteMode || 'FailIfExists',
    'cg-tia-version': config.tiaVersion || 'V19'
  };
  Object.keys(values).forEach(id => {
    const input = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
    if (input) input.value = values[id];
  });
  cgUpdateSiemensLadPanel();
}

function cgOnSiemensLadConfigChanged(): void {
  cgSavedSiemensTiaConfig = cgGetSiemensTiaConfig();
  cgUpdateSiemensLadPanel();
}

function cgUpdateSiemensLadPanel(): void {
  const target = (document.getElementById('cg-target') as HTMLSelectElement | null)?.value || '';
  const panel = document.getElementById('cg-siemens-lad-panel');
  const config = document.getElementById('cg-siemens-tia-config');
  const status = document.getElementById('cg-siemens-lad-status');
  const isSiemensTarget = target === 'siemens-lad';
  if (panel) panel.classList.toggle('is-hidden', !isSiemensTarget);
  if (!isSiemensTarget) return;
  const isPush = cgGetSiemensLadMode() === 'push';
  if (config) (config as HTMLElement).style.display = isPush ? 'grid' : 'none';
  if (status && !cgPendingSiemensTiaPush) {
    status.textContent = isPush ? 'Push mode: generate XML then import to TIA' : 'Preview XML mode';
    (status as HTMLElement).style.color = isPush ? 'var(--amber)' : 'var(--text3)';
  }
}

function cgSetSiemensLadStatus(message: string, ok: boolean | null): void {
  const status = document.getElementById('cg-siemens-lad-status');
  if (!status) return;
  status.textContent = message || '';
  (status as HTMLElement).style.color = ok === true ? 'var(--cyan)' : ok === false ? 'var(--red)' : 'var(--amber)';
}

function cgShouldPushSiemensTia(): boolean {
  const target = (document.getElementById('cg-target') as HTMLSelectElement | null)?.value || '';
  return target === 'siemens-lad' && cgGetSiemensLadMode() === 'push';
}

function receiveSiemensTiaPushResult(payload: { kind?: string; config?: typeof cgSavedSiemensTiaConfig; result?: { ok?: boolean; message?: string }; ok?: boolean; message?: string } | null): void {
  if (!payload) return;
  if (payload.kind === 'config') {
    cgSavedSiemensTiaConfig = payload.config || cgSavedSiemensTiaConfig;
    cgApplySavedSiemensTiaConfig();
    return;
  }
  const result = payload.result || payload;
  const ok = !!result.ok;
  const message = result.message || (ok ? 'TIA push completed' : 'TIA push failed');
  cgPendingSiemensTiaPush = false;
  cgSetSiemensLadStatus((ok ? 'Success: ' : 'Failure: ') + message, ok);
  const stat = document.getElementById('cg-stat');
  if (stat) stat.textContent = ok ? 'Siemens TIA push succeeded' : 'Siemens TIA push failed';
  if (typeof toast === 'function') toast((ok ? 'Success: ' : 'Warning: ') + message);
}

// Status badge cho file load
function cgExportViaHost(code: MdCodegenFile[], platform: string): boolean {
  const chromeHost = (window as Window & { chrome?: { webview?: { postMessage?: (message: unknown) => void } } }).chrome;
  if (!(chromeHost && chromeHost.webview && typeof chromeHost.webview.postMessage === 'function')) {
    return false;
  }
  chromeHost.webview.postMessage({
    type: 'EXPORT_CODE',
    payload: { files: code, platform }
  });
  toast('Export dialog opened');
  return true;
}

// JSON Files panel toggle

// --- Codegen asset paths ----------------------------------------------------
// Template Root is app-wide: the modal input mirrors it, but it is readable (and persisted) without the modal.
function cgGetTemplateRoot(): string {
  const input = document.getElementById('cg-template-root-path') as HTMLInputElement | null;
  if (input) return input.value.trim();
  return (cgSavedPaths.templatePath || '').trim() || 'templates';
}

function cgSetTemplateRoot(path: string): void {
  const value = (path || '').trim();
  const input = document.getElementById('cg-template-root-path') as HTMLInputElement | null;
  if (input) input.value = value;
  cgSavedPaths.templatePath = value;
  cgUpdateAssetPathStatus();
  cgUpdatePreview();
  const host = (window as Window & { chrome?: { webview?: { postMessage?: (message: unknown) => void } } }).chrome;
  if (host?.webview?.postMessage) host.webview.postMessage({ type: 'SET_TEMPLATE_ROOT', payload: { path: value } });
  (window as Window & { onTemplateRootChanged?: () => void }).onTemplateRootChanged?.();
}

function cgGetCodegenAssets(): { deviceLibraryPath: string; templateRootPath: string; outputPath: string } {
  // Before Generate Code has opened its inputs do not exist yet (the Template Editor builds payloads
  // too), so fall back to the paths the host saved, like cgGetTemplateRoot does.
  const devInput = document.getElementById('cg-device-library-path') as HTMLInputElement | null;
  const outInput = document.getElementById('cg-output-root-path') as HTMLInputElement | null;
  const devPath = (devInput ? devInput.value : cgSavedPaths.deviceLibraryPath) || 'config/Devices.json';
  const tplRoot = cgGetTemplateRoot() || 'templates';
  const outRoot = (outInput ? outInput.value : cgSavedPaths.outputPath) || '';
  return {
    deviceLibraryPath: devPath.trim(),
    templateRootPath: tplRoot.trim(),
    outputPath: outRoot.trim()
  };
}

function cgUpdateAssetPathStatus(): void {
  const assets = cgGetCodegenAssets();
  const status = document.getElementById('asset-paths-status');
  const summary = document.getElementById('asset-paths-summary');
  const ok = !!assets.deviceLibraryPath && !!assets.templateRootPath && !!assets.outputPath;
  const text = ok
    ? 'C# host will resolve: ' + assets.deviceLibraryPath + ' | ' + assets.templateRootPath + ' | ' + assets.outputPath
    : 'Missing device library, template root, or output path';
  if (status) {
    status.textContent = text;
    (status as HTMLElement).style.color = ok ? 'var(--cyan)' : 'var(--amber)';
  }
  if (summary) {
    summary.textContent = ok ? '✓ paths ready' : 'missing path';
    (summary as HTMLElement).style.color = ok ? 'var(--cyan)' : 'var(--amber)';
  }
}

function cgBrowseCodegenPath(target: string): boolean {
  const chromeHost = (window as Window & { chrome?: { webview?: { postMessage?: (message: unknown) => void } } }).chrome;
  if (!(chromeHost && chromeHost.webview && typeof chromeHost.webview.postMessage === 'function')) {
    toast('Browse is available only inside the WPF host');
    return false;
  }

  chromeHost.webview.postMessage({
    type: 'BROWSE_CODEGEN_PATH',
    payload: { target }
  });
  return true;
}

function receiveCodegenPath(payload: string | { target?: string; path?: string } | null): void {
  const data = typeof payload === 'string' ? { target: 'templateRoot', path: payload } : (payload || {});
  if ((!data.target || data.target === 'templateRoot') && data.path) {
    cgSetTemplateRoot(data.path);
    return;
  }
  const inputId = data.target === 'deviceLibrary'
    ? 'cg-device-library-path'
    : data.target === 'outputRoot'
      ? 'cg-output-root-path'
      : 'cg-template-root-path';
  const input = document.getElementById(inputId) as HTMLInputElement | null;
  if (!input || !data.path) return;
  input.value = data.path;
  cgUpdateAssetPathStatus();
  cgUpdatePreview();
}

function receiveSavedPaths(payload: { deviceLibraryPath?: string; templatePath?: string; templateRootPath?: string; outputPath?: string } | null): void {
  cgSavedPaths = (payload || {}) as typeof cgSavedPaths;
  cgApplySavedPaths();
}

function cgApplySavedPaths(): void {
  const data = cgSavedPaths || {} as typeof cgSavedPaths;
  const deviceInput = document.getElementById('cg-device-library-path') as HTMLInputElement | null;
  const templateInput = document.getElementById('cg-template-root-path') as HTMLInputElement | null;
  const outputInput = document.getElementById('cg-output-root-path') as HTMLInputElement | null;
  if (deviceInput && data.deviceLibraryPath) deviceInput.value = data.deviceLibraryPath;
  if (templateInput && ((data as unknown as { templateRootPath?: string }).templateRootPath || data.templatePath)) templateInput.value = (data as unknown as { templateRootPath?: string }).templateRootPath || data.templatePath;
  if (outputInput && data.outputPath) outputInput.value = data.outputPath;
  cgUpdateAssetPathStatus();
  cgUpdatePreview();
}

function cgToggleAssetPaths(): void {
  const body = document.getElementById('asset-paths-body');
  const chevron = document.getElementById('asset-paths-chevron');
  if (!body) return;
  const open = getComputedStyle(body as HTMLElement).display !== 'none';
  (body as HTMLElement).style.display = open ? 'none' : 'block';
  if (chevron) chevron.textContent = open ? '>' : 'v';
  if (!open) cgUpdateAssetPathStatus();
}
