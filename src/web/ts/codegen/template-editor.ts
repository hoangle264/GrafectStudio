// The Template tab (editor/project.js): the editor opens and closes it like the other virtual tabs.
declare function openTemplateTab(): void;

namespace GrafcetStudioTemplateEditor {
  type TemplateDiagnosticSeverity = 'error' | 'warning' | 'info';
  type Preset = { id: string; label: string; path: string; platform?: string; group?: string; description?: string; active?: boolean; note?: string };
  type CatalogEntry = { path: string; platform: string; group: string; description: string; active: boolean; note: string };
  type Suggestion = { label: string; insert: string; cursorToken?: string; detail?: string; range?: { start: number; end: number } };
  type VarNode = { name: string; kind: string; sample?: string | null; children: VarNode[]; discriminator?: string | null; variants?: VarNode[] };
  type TemplateDiagnostic = { line: number; column: number; message: string; severity: TemplateDiagnosticSeverity };
  type TemplateFilePayload = { requestId?: string; relativePath?: string; content?: string; error?: string; files?: CatalogEntry[]; syntaxError?: string | null; preview?: PreviewResult; variables?: VarNode };
  type PreviewResult = { files: { path: string; content: string }[]; warnings: string[] };
  type PendingRead = { resolve: (payload: TemplateFilePayload) => void; reject: (error: Error) => void };
  type TemplateEditorApi = {
    open(templateId?: string): Promise<void>;
    close(): void;
    save(): Promise<void>;
    reset(): Promise<void>;
  };


  const EMPTY_PRESET: Preset = { id: '', label: '', path: '' };
  let PRESETS: Preset[] = [];

  const HELPERS: Suggestion[] = ['pad', 'padStart2', 'eq', 'ne', 'and', 'or', 'not', 'renderDevice'].map(name => ({ label: name, insert: name + ' ', detail: 'helper' }));

  const SUGGESTIONS: Suggestion[] = [
    { label: '{{#each }}', insert: '{{#each items}}\n  \n{{/each}}', cursorToken: 'items' },
    { label: '{{#if }}', insert: '{{#if condition}}\n  \n{{/if}}', cursorToken: 'condition' },
    { label: '{{#with }}', insert: '{{#with object}}\n  \n{{/with}}', cursorToken: 'object' },
    { label: '{{else}}', insert: '{{else}}' },
    { label: '{{/each}}', insert: '{{/each}}' },
    { label: '{{/if}}', insert: '{{/if}}' },
    { label: '{{/with}}', insert: '{{/with}}' },
    { label: '{{> partial}}', insert: '{{> partial}}', cursorToken: 'partial' },
    { label: '{{! comment }}', insert: '{{! comment }}', cursorToken: 'comment' }
  ];

  let activeId = '';
  let currentText = '';
  let loadedText = '';
  /** Line break of the file as read: the editor works in \n (a textarea turns \r\n into \n), Save writes this back. */
  let fileLineBreak = '\n';
  let defaultText = '';
  let visibleSuggestions: Suggestion[] = SUGGESTIONS;
  let suggestionVisible = false;
  let suggestionIndex = 0;
  let loadError = '';
  let hostSyntaxError = '';
  let validateTimer = 0;
  let validateToken = 0;
  let previewOn = false;
  let previewTimer = 0;
  let previewToken = 0;
  let previewPayload: unknown = null;
  let previewPayloadError = '';
  let previewFiles: { path: string; content: string }[] = [];
  let previewSelected = '';
  let variableRoot: VarNode | null = null;
  /** Blocks view (docs/DESIGN_TEMPLATE_BLOCKS.md): only Keyence files in block form open in it. */
  let blocksOn = false;
  let blocksCheck: GrafcetStudioTemplateBlocks.CheckResult | null = null;
  let variablesToken = 0;
  const pendingTemplateReads: Record<string, PendingRead> = {};

  function el<T extends HTMLElement = HTMLElement>(id: string): T | null {
    return document.getElementById(id) as T | null;
  }


  function isDirty(): boolean {
    return !loadError && currentText !== loadedText;
  }

  function confirmDiscard(): boolean {
    return !isDirty() || window.confirm('You have unsaved changes to this template. Discard them?');
  }

  // execCommand keeps the edit on the browser undo stack (assigning .value would clear Ctrl+Z).
  function replaceTextRange(input: HTMLTextAreaElement, start: number, end: number, text: string): void {
    input.focus();
    input.setSelectionRange(start, end);
    if (!document.execCommand('insertText', false, text)) {
      input.setRangeText(text, start, end, 'end');
    }
  }

  function presetById(id: string): Preset {
    return PRESETS.find(preset => preset.id === id) || PRESETS[0] || EMPTY_PRESET;
  }

  function escapeHtml(text: string): string {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** The text between {{ and }} without whitespace control ({{~#if x~}}, {{/if~}}), which is not part of the name. */
  function expressionBody(inner: string): string {
    return inner.trim().replace(/^~/, '').replace(/~$/, '').trim();
  }

  function classForExpression(expression: string): string {
    const inner = expressionBody(expression.slice(2, -2));
    if (inner.startsWith('!')) return 'hbs-comment';
    if (/^#(each|if|unless|with)\b/.test(inner)) return 'hbs-block';
    if (/^\/(each|if|unless|with)$/.test(inner)) return 'hbs-block-end';
    if (inner === 'else') return 'hbs-else';
    if (inner.startsWith('>')) return 'hbs-partial';
    return 'hbs-var';
  }

  function renderExpression(expression: string): string {
    const inner = expression.slice(2, -2);
    const trimmed = inner.trim();
    const prefixWhitespace = inner.match(/^\s*/)?.[0] || '';
    const suffixWhitespace = inner.match(/\s*$/)?.[0] || '';
    const body = trimmed || inner;
    return '<span class="hbs-delim">{{</span>'
      + escapeHtml(prefixWhitespace)
      + `<span class="${classForExpression(expression)}">${escapeHtml(body)}</span>`
      + escapeHtml(suffixWhitespace)
      + '<span class="hbs-delim">}}</span>';
  }

  function renderHighlight(text: string): string {
    const pattern = /\{\{[\s\S]*?\}\}/g;
    let html = '';
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      html += escapeHtml(text.slice(lastIndex, match.index));
      html += renderExpression(match[0]);
      lastIndex = match.index + match[0].length;
    }
    html += escapeHtml(text.slice(lastIndex));
    return html || '&nbsp;';
  }

  function lineColumnAt(text: string, index: number): { line: number; column: number } {
    const before = text.slice(0, Math.max(0, index));
    const lines = before.split('\n');
    return { line: lines.length, column: lines[lines.length - 1].length + 1 };
  }

  function validateTemplate(text: string): TemplateDiagnostic[] {
    const diagnostics: TemplateDiagnostic[] = [];
    const blockStack: { name: string; line: number; column: number }[] = [];
    const pattern = /\{\{([\s\S]*?)(\}\}|$)/g;
    let match: RegExpExecArray | null;

    while ((match = pattern.exec(text)) !== null) {
      const location = lineColumnAt(text, match.index);
      if (match[2] !== '}}') {
        diagnostics.push({ ...location, message: 'Missing closing delimiter }}', severity: 'error' });
        break;
      }

      const inner = expressionBody(match[1]);
      const open = inner.match(/^#(each|if|unless|with)\b/);
      const close = inner.match(/^\/(each|if|unless|with)$/);
      if (inner === 'else' || /^else\s/.test(inner)) {
        if (!blockStack.length) diagnostics.push({ ...location, message: '{{else}} is outside any block', severity: 'error' });
      } else if (open) {
        blockStack.push({ name: open[1], ...location });
      } else if (close) {
        const expected = blockStack.pop();
        if (!expected) {
          diagnostics.push({ ...location, message: `Closing block {{/${close[1]}}} has no opening block`, severity: 'error' });
        } else if (expected.name !== close[1]) {
          diagnostics.push({ ...location, message: `Expected {{/${expected.name}}} but found {{/${close[1]}}}`, severity: 'error' });
        }
      } else if (inner.startsWith('>') && !/^>\s*[\w./-]+$/.test(inner)) {
        diagnostics.push({ ...location, message: 'Invalid partial syntax', severity: 'warning' });
      }
    }

    for (const block of blockStack.reverse()) {
      diagnostics.push({ line: block.line, column: block.column, message: `Missing closing block for {{#${block.name}}}`, severity: 'error' });
    }
    return diagnostics;
  }

  /** The editor lives in the Template tab (#template-main-panel in index.html), built on first open. */
  function ensurePanel(): HTMLElement | null {
    let root = el('template-editor-root');
    if (root) return root;
    const panel = el('template-main-panel');
    if (!panel) return null;

    root = document.createElement('div');
    root.id = 'template-editor-root';
    root.className = 'template-editor-tab';
    root.innerHTML = `
        <header class="modal-header template-editor-header">
          <span class="modal-title-accent">&#8862; TEMPLATE EDITOR</span>
          <span id="template-editor-title" class="modal-subtitle"></span>
          <div class="modal-actions">
            <button id="template-editor-blocks-toggle" class="btn" onclick="toggleTemplateEditorBlocks()">Blocks</button>
            <button id="template-editor-preview-toggle" class="btn" onclick="toggleTemplateEditorPreview()">Preview</button>
            <button class="btn" onclick="openTemplateEditorReset()">Reset to default</button>
            <button class="btn" onclick="closeTemplateEditor()" title="Close the Template tab">Close</button>
            <button id="template-editor-save" class="btn a" onclick="saveTemplateEditor()" title="Save (Ctrl+S)">Save Template</button>
          </div>
        </header>
        <div class="template-editor-toolbar">
          <div class="template-editor-field">
            <div class="template-editor-label">Template file</div>
            <div class="template-editor-pickers">
              <select id="template-editor-platform" class="modal-select" title="Platform" onchange="switchTemplateEditorPlatform(this.value)"></select>
              <select id="template-editor-select" class="modal-select" onchange="switchTemplateEditorPreset(this.value)"></select>
              <button id="template-editor-new" class="btn" onclick="toggleTemplateEditorNewFile()" title="Tạo file .hbs mới trong templates/files/project, sinh ra một file .mnm riêng">+ File mới</button>
            </div>
          </div>
          <div class="template-editor-field template-editor-help">
            <div class="template-editor-label">Shortcuts</div>
            <div>Type <b>{{</b> or press <b>Ctrl+Space</b> for Handlebars snippets</div>
          </div>
          <div class="template-editor-field template-editor-status-field">
            <div class="template-editor-label">Status</div>
            <div id="template-editor-status" class="template-editor-status">Ready</div>
          </div>
        </div>
        <div id="template-editor-new-row" class="template-editor-new-row is-hidden">
          <label for="template-editor-new-name">Tên file</label>
          <input id="template-editor-new-name" class="modal-select" type="text" placeholder="Init" autocomplete="off" spellcheck="false" oninput="onTemplateEditorNewFileInput()" onkeydown="onTemplateEditorNewFileKeydown(event)">
          <button id="template-editor-new-create" class="btn a" onclick="createTemplateEditorFile()">Tạo</button>
          <button class="btn" onclick="toggleTemplateEditorNewFile(false)">Hủy</button>
          <span id="template-editor-new-note" class="template-editor-new-note" role="status"></span>
        </div>
        <div class="template-editor-body">
          <div class="template-editor-code-wrap">
            <pre id="template-editor-highlight" class="template-editor-highlight" aria-hidden="true"></pre>
            <textarea id="template-editor-textarea" class="template-editor-textarea" spellcheck="false" oninput="onTemplateEditorInput()" onscroll="syncTemplateEditorScroll()" onkeydown="onTemplateEditorKeydown(event)"></textarea>
          </div>
          <div id="template-editor-blocks" class="template-editor-blocks is-hidden"></div>
          <div id="template-editor-completions" class="template-editor-completions is-hidden" role="listbox"></div>
          <div id="template-editor-preview" class="template-editor-preview is-hidden">
            <div class="template-editor-preview-bar">
              <select id="template-editor-preview-file" class="modal-select" onchange="selectTemplateEditorPreviewFile(this.value)"></select>
              <button class="btn" title="Re-read the current project data" onclick="refreshTemplateEditorPreviewData()">Refresh data</button>
            </div>
            <div id="template-editor-preview-note" class="template-editor-preview-note is-hidden"></div>
            <pre id="template-editor-preview-out" class="template-editor-preview-out"></pre>
          </div>
        </div>`;
    panel.appendChild(root);
    return root;
  }

  function isOpen(): boolean {
    return openTabs.some(tab => tab.id === TEMPLATE_TAB_ID);
  }

  /** The tab shows the file and an unsaved mark; renderTabs reads this. */
  function tabInfo(): { label: string; dirty: boolean } {
    return { label: presetById(activeId).label, dirty: isDirty() };
  }

  function markTabDirty(): void {
    document.querySelector(`.tab[data-id="${TEMPLATE_TAB_ID}"]`)?.classList.toggle('modified', isDirty());
  }

  function setPresetOptions(): void {
    const select = el<HTMLSelectElement>('template-editor-select');
    if (!select) return;
    const option = (preset: Preset): string => {
      const suffix = preset.active === false ? ' (not used)' : '';
      const title = [preset.description, preset.note].filter(Boolean).join(' - ');
      return `<option value="${escapeHtml(preset.id)}" title="${escapeHtml(title)}">${escapeHtml(preset.label + suffix)}</option>`;
    };
    const platforms: string[] = [];
    PRESETS.forEach(preset => {
      if (preset.platform && !platforms.includes(preset.platform)) platforms.push(preset.platform);
    });
    const platformSelect = el<HTMLSelectElement>('template-editor-platform');
    const activePlatform = presetById(activeId).platform || '';
    if (platformSelect) {
      platformSelect.innerHTML = platforms.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
      platformSelect.value = activePlatform;
      platformSelect.style.display = platforms.length > 1 ? '' : 'none';
    }

    const visible = platforms.length > 1 ? PRESETS.filter(preset => (preset.platform || '') === activePlatform) : PRESETS;
    const groups: string[] = [];
    visible.forEach(preset => {
      const name = preset.group || '';
      if (!groups.includes(name)) groups.push(name);
    });
    select.innerHTML = groups.map(name => {
      const items = visible.filter(preset => (preset.group || '') === name).map(option).join('');
      return name ? `<optgroup label="${escapeHtml(name)}">${items}</optgroup>` : items;
    }).join('');
    select.value = activeId;
    const title = el<HTMLElement>('template-editor-title');
    if (title) title.textContent = presetById(activeId).label + '  —  ' + templateRootPath();
    showTemplateRoot();
    // The tab is named after the file.
    if (isOpen()) (window as Window & { renderTabs?: () => void }).renderTabs?.();
  }

  function templateRootPath(): string {
    const getRoot = (window as Window & { cgGetTemplateRoot?: () => string }).cgGetTemplateRoot;
    return (getRoot ? getRoot() : '').trim();
  }

  function canUseHostBridge(): boolean {
    const candidate = window as Window & { chrome?: { webview?: { postMessage?: (message: unknown) => void } } };
    return typeof candidate.chrome?.webview?.postMessage === 'function';
  }

  function templateHostRequest(type: string, rootPath: string, relativePath: string, content?: string, extra?: Record<string, unknown>, timeoutMs = 5000): Promise<TemplateFilePayload> {
    const bridge = (window as Window & { chrome?: { webview?: { postMessage?: (message: unknown) => void } } }).chrome?.webview;
    const postMessage = bridge?.postMessage;
    if (!postMessage) return Promise.reject(new Error('Host bridge is unavailable.'));

    const requestId = 'template-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    return new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        delete pendingTemplateReads[requestId];
        reject(new Error('Timed out waiting for host.'));
      }, timeoutMs);
      pendingTemplateReads[requestId] = {
        resolve: result => {
          window.clearTimeout(timeout);
          delete pendingTemplateReads[requestId];
          resolve(result);
        },
        reject: error => {
          window.clearTimeout(timeout);
          delete pendingTemplateReads[requestId];
          reject(error);
        }
      };
      postMessage.call(bridge, {
        type,
        payload: { requestId, rootPath, relativePath, ...(content === undefined ? {} : { content }), ...(extra || {}) }
      });
    });
  }

  async function readTemplateViaHost(rootPath: string, relativePath: string): Promise<string> {
    return (await templateHostRequest('READ_TEMPLATE_FILE', rootPath, relativePath)).content || '';
  }

  async function writeTemplateViaHost(rootPath: string, relativePath: string, content: string): Promise<void> {
    await templateHostRequest('WRITE_TEMPLATE_FILE', rootPath, relativePath, content);
  }

  async function refreshPresets(): Promise<void> {
    const rootPath = templateRootPath();
    PRESETS = [];
    if (rootPath && canUseHostBridge()) {
      try {
        const result = await templateHostRequest('LIST_TEMPLATE_FILES', rootPath, '');
        PRESETS = (result.files || []).map<Preset>(file => ({
          id: file.path, label: file.path, path: file.path, platform: file.platform, group: file.group,
          description: file.description, active: file.active, note: file.note
        }));
      } catch (error) {
        updateStatus(`Cannot list templates: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (!PRESETS.some(preset => preset.id === activeId)) activeId = PRESETS[0]?.id || '';
  }

  async function loadDefaultText(id: string): Promise<string> {
    const preset = presetById(id);
    const rootPath = templateRootPath();
    if (!rootPath || !canUseHostBridge()) throw new Error('Template Root or desktop host is not available');
    const raw = await readTemplateViaHost(rootPath, preset.path);
    fileLineBreak = /\r\n/.test(raw) ? '\r\n' : '\n';
    return raw.replace(/\r\n/g, '\n');
  }

  function setLoadError(message: string): void {
    loadError = message;
    const input = el<HTMLTextAreaElement>('template-editor-textarea');
    if (input) input.readOnly = !!message;
    const save = el<HTMLButtonElement>('template-editor-save');
    if (save) save.disabled = !!message;
  }

  async function loadTemplate(id: string): Promise<void> {
    try {
      defaultText = await loadDefaultText(id);
      setLoadError('');
    } catch (error) {
      defaultText = '';
      setLoadError(`Cannot read ${presetById(id).path}: ${error instanceof Error ? error.message : String(error)}`);
    }
    hostSyntaxError = '';
    currentText = defaultText;
    loadedText = currentText;
    const input = el<HTMLTextAreaElement>('template-editor-textarea');
    if (input) {
      input.value = currentText;
      input.focus();
      input.setSelectionRange(0, 0);
    }
    syncFromTextarea();
  }

  function buildPreviewPayload(): void {
    previewPayload = null;
    previewPayloadError = '';
    const build = (window as Window & { cgBuildCSharpPayload?: (platform: string) => unknown }).cgBuildCSharpPayload;
    if (!build) {
      previewPayloadError = 'Project data is not available.';
      return;
    }
    try {
      previewPayload = build('Keyence');
    } catch (error) {
      previewPayloadError = 'Cannot build project data: ' + (error instanceof Error ? error.message : String(error));
    }
  }

  function defaultPreviewFile(files: { path: string }[]): string {
    const path = presetById(activeId).path.toLowerCase();
    const custom = path.match(/^files\/project\/(.+)\.hbs$/);
    if (custom) {
      const own = files.find(file => file.path.toLowerCase() === custom[1] + '.mnm');
      if (own) return own.path;
    }
    const wanted = path.includes('error') && !path.startsWith('unit') ? 'error.mnm'
      : path.includes('systemcontrol') || path.includes('system') ? 'system.mnm'
      : path.includes('devicemanager') ? 'devicemanager.mnm'
      : path.includes('mapio') ? 'iomapping.mnm'
      : 'units/';
    const hit = files.find(file => file.path.toLowerCase().includes(wanted));
    return (hit || files[0] || { path: '' }).path;
  }

  function showPreviewNote(text: string, isError: boolean): void {
    const note = el<HTMLElement>('template-editor-preview-note');
    if (!note) return;
    note.textContent = text;
    note.classList.toggle('is-hidden', !text);
    note.classList.toggle('has-error', isError);
  }

  function renderPreviewFile(): void {
    const out = el<HTMLElement>('template-editor-preview-out');
    const select = el<HTMLSelectElement>('template-editor-preview-file');
    if (!out || !select) return;
    select.innerHTML = previewFiles.map(file => `<option value="${escapeHtml(file.path)}">${escapeHtml(file.path)}</option>`).join('');
    if (!previewFiles.some(file => file.path === previewSelected)) previewSelected = defaultPreviewFile(previewFiles);
    select.value = previewSelected;
    const file = previewFiles.find(item => item.path === previewSelected);
    out.textContent = file ? file.content : '';
  }

  function schedulePreview(): void {
    window.clearTimeout(previewTimer);
    if (!previewOn || loadError) return;
    const token = ++previewToken;
    previewTimer = window.setTimeout(async () => {
      if (presetById(activeId).platform === 'Siemens LAD') {
        showPreviewNote('Preview is not available for Siemens LAD templates yet.', false);
        return;
      }
      if (!canUseHostBridge()) {
        showPreviewNote('Preview needs the desktop host.', true);
        return;
      }
      if (!previewPayload) {
        showPreviewNote(previewPayloadError || 'Project data is not available.', true);
        return;
      }
      try {
        const result = await templateHostRequest('PREVIEW_TEMPLATE', templateRootPath(), presetById(activeId).path, currentText, { codegenPayload: previewPayload }, 30000);
        if (token !== previewToken) return;
        previewFiles = result.preview?.files || [];
        showPreviewNote((result.preview?.warnings || []).join(' '), false);
        renderPreviewFile();
      } catch (error) {
        if (token !== previewToken) return;
        showPreviewNote('Render failed: ' + (error instanceof Error ? error.message : String(error)), true);
      }
    }, 500);
  }

  function toggleTemplateEditorPreview(): void {
    previewOn = !previewOn;
    el('template-editor-preview')?.classList.toggle('is-hidden', !previewOn);
    el('template-editor-root')?.querySelector('.template-editor-body')?.classList.toggle('has-preview', previewOn);
    el('template-editor-preview-toggle')?.classList.toggle('a', previewOn);
    if (previewOn) {
      refreshProjectData();
      schedulePreview();
    }
  }

  /** Project data the fields were last read from (JSON): showing the tab again asks the host only after a change. */
  let dataKey = '';

  /**
   * Builds the project data again (quick, in the page) and asks the host for the fields and the preview only when
   * it changed since the last read, or when the last read got no fields. force: always (Refresh data, first open).
   * When the data cannot be built (project not ready), the fields read before are kept.
   */
  function refreshProjectData(force = false): void {
    buildPreviewPayload();
    if (!previewPayload) { schedulePreview(); return; }
    const key = JSON.stringify(previewPayload);
    if (!force && key === dataKey && variableRoot) return;
    dataKey = key;
    schedulePreview();
    void loadVariables();
  }

  /** project.js calls this when the Template tab is shown again (back from a diagram, Variables, IO Mapping ...). */
  function templateEditorTabShown(): void {
    if (!isOpen()) return;
    // Drawn while the tab was hidden, the rungs could not be measured to line up their right rails.
    if (blocksOn && typeof GrafcetStudioTemplateBlocksUi !== 'undefined') GrafcetStudioTemplateBlocksUi.api.align();
    refreshProjectData();
  }

  /** Fields of the current file from the host. clear: drop the old ones first (another file has other fields). */
  async function loadVariables(clear = false): Promise<void> {
    if (clear) variableRoot = null;
    if (!previewPayload || !canUseHostBridge()) return;
    const token = ++variablesToken;
    try {
      const result = await templateHostRequest('LIST_TEMPLATE_VARIABLES', '', presetById(activeId).path, undefined, { codegenPayload: previewPayload }, 30000);
      if (token === variablesToken) {
        variableRoot = result.variables || null;
        if (blocksOn) refreshBlocks();
      }
    } catch {
      if (token === variablesToken) variableRoot = null;
    }
  }

  function refreshTemplateEditorPreviewData(): void {
    refreshProjectData(true);
  }

  function selectTemplateEditorPreviewFile(path: string): void {
    previewSelected = path;
    renderPreviewFile();
  }

  function scheduleHostValidation(): void {
    window.clearTimeout(validateTimer);
    if (loadError || !canUseHostBridge()) return;
    const token = ++validateToken;
    validateTimer = window.setTimeout(async () => {
      let error = '';
      try {
        const result = await templateHostRequest('VALIDATE_TEMPLATE', '', '', currentText);
        error = result.syntaxError || '';
      } catch {
        error = '';
      }
      if (token !== validateToken || error === hostSyntaxError) return;
      hostSyntaxError = error;
      updateStatus();
    }, 400);
  }

  function updateStatus(message?: string): void {
    markTabDirty();
    const status = el<HTMLElement>('template-editor-status');
    if (!status) return;
    if (loadError) {
      status.textContent = loadError;
      status.className = 'template-editor-status has-error';
      return;
    }
    if (message) {
      status.textContent = message;
      status.className = 'template-editor-status';
      return;
    }

    const diagnostics = validateTemplate(currentText);
    const firstError = diagnostics.find(diagnostic => diagnostic.severity === 'error');
    status.className = 'template-editor-status' + (firstError ? ' has-error' : '');
    if (firstError) {
      status.textContent = `Line ${firstError.line}: ${firstError.message}`;
      return;
    }
    if (hostSyntaxError) {
      status.className = 'template-editor-status has-error';
      status.textContent = `Handlebars: ${hostSyntaxError}`;
      return;
    }
    status.textContent = (currentText === loadedText ? 'No changes' : 'Edited') + (blocksOn ? ' - blocks view' : '');
  }

  // The blocks view edits the same text: each edit lands in the textarea, so Save, Preview and Text mode follow.
  const blockHooks: GrafcetStudioTemplateBlocksUi.Hooks = {
    variables: () => variableRoot,
    commit: text => {
      const input = el<HTMLTextAreaElement>('template-editor-textarea');
      if (input) input.value = text;
      syncFromTextarea();
    },
    status: message => updateStatus(message)
  };

  function blocksAvailable(): boolean {
    return typeof GrafcetStudioTemplateBlocks !== 'undefined' && typeof GrafcetStudioTemplateBlocksUi !== 'undefined'
      && presetById(activeId).platform !== 'Siemens LAD';
  }

  function showBlocks(on: boolean): void {
    blocksOn = on;
    el('template-editor-blocks')?.classList.toggle('is-hidden', !on);
    el('template-editor-root')?.querySelector('.template-editor-code-wrap')?.classList.toggle('is-hidden', on);
    el('template-editor-blocks-toggle')?.classList.toggle('a', on);
    if (on) showCompletions(false);
    else if (typeof GrafcetStudioTemplateBlocksUi !== 'undefined') GrafcetStudioTemplateBlocksUi.api.clearProps();
  }

  // Re-checks the text: the Blocks button says why a file is not in block form; the view follows the text.
  function refreshBlocks(): void {
    const button = el<HTMLButtonElement>('template-editor-blocks-toggle');
    if (!blocksAvailable() || loadError) {
      blocksCheck = null;
      if (blocksOn) showBlocks(false);
      if (button) button.classList.add('is-hidden');
      return;
    }
    blocksCheck = GrafcetStudioTemplateBlocks.api.check(currentText);
    if (button) {
      button.classList.remove('is-hidden');
      button.classList.toggle('is-off', !blocksCheck.ok);
      button.title = blocksCheck.ok
        ? 'Edit this template as blocks'
        : `Not in block form - line ${blocksCheck.line}: ${blocksCheck.message}`;
    }
    if (!blocksOn) return;
    const view = el<HTMLElement>('template-editor-blocks');
    if (blocksCheck.ok && view) GrafcetStudioTemplateBlocksUi.api.render(view, blocksCheck.blocks, blockHooks);
    else showBlocks(false);
  }

  function toggleTemplateEditorBlocks(): void {
    if (blocksOn) {
      showBlocks(false);
      updateStatus();
      return;
    }
    refreshBlocks();
    if (!blocksCheck) return;
    if (!blocksCheck.ok) {
      updateStatus(`Blocks: line ${blocksCheck.line}: ${blocksCheck.message}`);
      return;
    }
    showBlocks(true);
    refreshBlocks();
    updateStatus();
  }

  function syncFromTextarea(): void {
    const input = el<HTMLTextAreaElement>('template-editor-textarea');
    const highlight = el<HTMLElement>('template-editor-highlight');
    if (!input || !highlight) return;
    currentText = input.value;
    highlight.innerHTML = renderHighlight(currentText) + '<br>';
    syncTemplateEditorScroll();
    refreshBlocks();
    updateStatus();
    updateCompletions();
    scheduleHostValidation();
    schedulePreview();
  }

  function syncTemplateEditorScroll(): void {
    const input = el<HTMLTextAreaElement>('template-editor-textarea');
    const highlight = el<HTMLElement>('template-editor-highlight');
    if (!input || !highlight) return;
    highlight.scrollTop = input.scrollTop;
    highlight.scrollLeft = input.scrollLeft;
    if (suggestionVisible) positionCompletions();
  }

  function showCompletions(visible: boolean): void {
    const box = el<HTMLElement>('template-editor-completions');
    if (!box) return;
    suggestionVisible = visible;
    box.classList.toggle('is-hidden', !visible);
    if (visible) positionCompletions();
  }

  let measureCanvas: HTMLCanvasElement | null = null;

  // Places the list just below the caret line (or above it when there is no room), so it never covers the line being typed.
  function positionCompletions(): void {
    const box = el<HTMLElement>('template-editor-completions');
    const input = el<HTMLTextAreaElement>('template-editor-textarea');
    const body = box?.parentElement;
    if (!box || !input || !body) return;
    const style = getComputedStyle(input);
    measureCanvas = measureCanvas || document.createElement('canvas');
    const context = measureCanvas.getContext('2d');
    if (context) context.font = `${style.fontSize} ${style.fontFamily}`;
    const charWidth = context ? context.measureText('M').width : 8;
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.55;
    const caret = lineColumnAt(input.value, input.selectionStart || 0);

    const inputRect = input.getBoundingClientRect();
    const bodyRect = body.getBoundingClientRect();
    const caretLeft = inputRect.left - bodyRect.left + parseFloat(style.paddingLeft) + (caret.column - 1) * charWidth - input.scrollLeft;
    const lineTop = inputRect.top - bodyRect.top + parseFloat(style.paddingTop) + (caret.line - 1) * lineHeight - input.scrollTop;

    const boxHeight = box.offsetHeight;
    const below = lineTop + lineHeight + 4;
    const top = below + boxHeight > body.clientHeight && lineTop - boxHeight - 4 >= 0 ? lineTop - boxHeight - 4 : below;
    const left = Math.max(0, Math.min(caretLeft, body.clientWidth - box.offsetWidth - 4));
    box.style.top = `${top}px`;
    box.style.left = `${left}px`;
  }

  // True when the text the suggestion would replace already equals what it inserts.
  function isSuggestionComplete(input: HTMLTextAreaElement, item: Suggestion): boolean {
    const range = item.range || replaceRangeForSuggestion(input);
    return input.value.slice(range.start, range.end) === item.insert;
  }

  function completionContext(force: boolean): { typed: string; shouldShow: boolean } {
    const input = el<HTMLTextAreaElement>('template-editor-textarea');
    if (!input) return { typed: '', shouldShow: false };
    const cursor = input.selectionStart || 0;
    const before = input.value.slice(0, cursor);
    const markerIndex = before.lastIndexOf('{{');
    const closeIndex = before.lastIndexOf('}}');
    const insideExpression = markerIndex >= 0 && markerIndex > closeIndex;
    const typed = insideExpression ? before.slice(markerIndex + 2).trim().toLowerCase() : '';
    return {
      typed,
      shouldShow: force || before.endsWith('{{') || before.endsWith('{{#') || before.endsWith('{{/') || before.endsWith('{{>') || (insideExpression && typed.length <= 16)
    };
  }

  function descend(base: VarNode | null, parts: string[]): VarNode | null {
    let node = base;
    for (const part of parts) {
      if (!node) return null;
      node = GrafcetStudioLadderExpr.api.fieldStep(node, part);
    }
    return node;
  }

  // Resolves a Handlebars path (this., ../, @root.) against the scope stack; innermost scope is last.
  function resolveVarPath(path: string, scopes: VarNode[]): VarNode | null {
    let rest = path;
    let up = 0;
    while (rest.startsWith('../')) {
      up++;
      rest = rest.slice(3);
    }
    let base: VarNode | undefined = scopes[scopes.length - 1 - up];
    if (rest === '@root' || rest.startsWith('@root.')) {
      base = scopes[0];
      rest = rest.slice(6);
    }
    if (!base) return null;
    return descend(base, GrafcetStudioLadderExpr.api.pathSegments(rest));
  }

  // `{{#if (eq structName "Alarm")}}` inside a list scope whose items are told apart by `structName`: returns the
  // node holding only Alarm items' fields, so suggestions in that branch don't mix in other kinds.
  function narrowedScope(condition: string, current: VarNode): VarNode | null {
    if (!current.discriminator || !current.variants || !current.variants.length) return null;
    const m = condition.match(/^\(\s*eq\s+(?:"([^"]*)"|'([^']*)'|(\S+))\s+(?:"([^"]*)"|'([^']*)'|(\S+))\s*\)$/);
    if (!m) return null;
    const left = { literal: m[1] ?? m[2], path: m[3] };
    const right = { literal: m[4] ?? m[5], path: m[6] };
    const field = (left.path ?? right.path ?? '').replace(/^this\./, '');
    const value = left.path != null ? right.literal : left.literal;
    if (value == null || field.toLowerCase() !== current.discriminator.toLowerCase()) return null;
    return current.variants.find(variant => variant.name === value) || null;
  }

  // Scopes opened by #each/#with blocks that are still open at the end of `text`.
  function scopesAt(text: string): { scopes: VarNode[]; inEach: boolean } | null {
    if (!variableRoot) return null;
    const scopes: VarNode[] = [variableRoot];
    // `restore`: an #if that narrowed the innermost scope in place (#if opens no context, so ../ is unchanged).
    const blocks: { name: string; scoped: boolean; restore?: VarNode }[] = [];
    const pattern = /\{\{~?([\s\S]*?)~?\}\}/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const inner = match[1].trim();
      const open = inner.match(/^#(each|with|if|unless)\s*(.*)$/);
      const close = inner.match(/^\/(each|with|if|unless)$/);
      if (open) {
        const scoped = open[1] === 'each' || open[1] === 'with';
        if (scoped) {
          const target = resolveVarPath(open[2].trim().split(/\s+/)[0] || '', scopes);
          scopes.push(target || { name: '', kind: 'null', children: [] });
          blocks.push({ name: open[1], scoped });
        } else {
          const current = scopes[scopes.length - 1];
          const narrowed = open[1] === 'if' ? narrowedScope(open[2].trim(), current) : null;
          if (narrowed) scopes[scopes.length - 1] = narrowed;
          blocks.push({ name: open[1], scoped, restore: narrowed ? current : undefined });
        }
      } else if (close) {
        const block = blocks.pop();
        if (block && block.restore) scopes[scopes.length - 1] = block.restore;
        if (block && block.scoped && scopes.length > 1) scopes.pop();
      } else if (inner === 'else') {
        // The else branch of a narrowing #if covers every other kind: go back to the union.
        const block = blocks[blocks.length - 1];
        if (block && block.restore) {
          scopes[scopes.length - 1] = block.restore;
          block.restore = undefined;
        }
      }
    }
    return { scopes, inEach: blocks.some(block => block.name === 'each') };
  }

  function kindDetail(node: VarNode): string {
    if (node.kind === 'list') return 'list';
    if (node.kind === 'object') return 'object';
    return node.sample ? `${node.kind}: ${node.sample}` : node.kind;
  }

  // Variable suggestions for the identifier being typed inside an unclosed {{ ... }}.
  function variableSuggestions(input: HTMLTextAreaElement): Suggestion[] {
    if (!variableRoot) return [];
    const cursor = input.selectionStart || 0;
    const before = input.value.slice(0, cursor);
    const markerIndex = before.lastIndexOf('{{');
    if (markerIndex < 0 || markerIndex < before.lastIndexOf('}}')) return [];

    let expression = before.slice(markerIndex + 2).replace(/^[~{&^]+/, '');
    if (/^[/!>]/.test(expression)) return [];
    const isBlock = expression.startsWith('#');
    expression = expression.replace(/^#/, '');
    const words = expression.split(/[\s(]+/);
    const token = words[words.length - 1];
    const isFirstWord = words.length === 1;
    if (isBlock && isFirstWord) return [];

    const scope = scopesAt(before.slice(0, markerIndex));
    if (!scope) return [];

    let afterUp = token;
    let up = 0;
    while (afterUp.startsWith('../')) {
      up++;
      afterUp = afterUp.slice(3);
    }
    // The longest parent that exists: with a field named "Cmd.Lock", "signalAddresses.Cmd.Lo" is
    // signalAddresses + "Cmd.Lo", and picking it writes signalAddresses.[Cmd.Lock].
    let prefix = '';
    let parentPath = '';
    let base: VarNode | null = null;
    for (const split of GrafcetStudioLadderExpr.api.typedSplits(afterUp)) {
      prefix = split.prefix;
      parentPath = split.parent;
      base = parentPath
        ? resolveVarPath('../'.repeat(up) + parentPath, scope.scopes)
        : scope.scopes[scope.scopes.length - 1 - up] || null;
      if (base) break;
    }
    if (!base) return [];

    const lowerPrefix = prefix.replace(/^\[/, '').replace(/\]$/, '').toLowerCase();
    const matches = (name: string): number => {
      const lower = name.toLowerCase();
      return !lowerPrefix || lower.startsWith(lowerPrefix) ? 0 : lower.includes(lowerPrefix) ? 1 : -1;
    };
    const range = { start: cursor - prefix.length, end: cursor };
    const inBrackets = prefix.startsWith('[') && !prefix.endsWith(']');
    const trailing = (inBrackets ? /^[^\]{}\r\n]*\]|^[\w$]*/ : /^[\w$]*/).exec(input.value.slice(cursor));
    if (trailing) range.end += trailing[0].length;

    const found: { rank: number; suggestion: Suggestion }[] = [];
    for (const child of base.children) {
      const rank = matches(child.name);
      if (rank < 0) continue;
      found.push({ rank, suggestion: { label: child.name, insert: GrafcetStudioLadderExpr.api.pathSegment(child.name) + (child.kind === 'object' ? '.' : ''), detail: kindDetail(child), range } });
    }
    if (!parentPath && up === 0) {
      const specials = ['this'];
      if (scope.scopes.length > 1) specials.push('../');
      specials.push('@root');
      if (scope.inEach) specials.push('@index', '@first', '@last', '@key');
      for (const name of specials) {
        const rank = matches(name);
        if (rank >= 0) found.push({ rank, suggestion: { label: name, insert: name, detail: 'scope', range } });
      }
      if (isFirstWord && !isBlock) {
        for (const helper of HELPERS) {
          const rank = matches(helper.label);
          if (rank >= 0) found.push({ rank, suggestion: { ...helper, range } });
        }
      }
    }
    return found.sort((a, b) => a.rank - b.rank).slice(0, 80).map(item => item.suggestion);
  }

  function updateCompletions(force = false): void {
    const box = el<HTMLElement>('template-editor-completions');
    const input = el<HTMLTextAreaElement>('template-editor-textarea');
    if (!box || !input) return;
    const context = completionContext(force);
    const variables = variableSuggestions(input);
    if (!context.shouldShow && !variables.length) {
      showCompletions(false);
      return;
    }

    // Snippets only make sense for the first word of an expression; later words are arguments.
    const expressionStart = input.value.lastIndexOf('{{', input.selectionStart || 0);
    const inArgument = variables.length > 0 && expressionStart >= 0 && /\s/.test(input.value.slice(expressionStart + 2, input.selectionStart || 0).trimStart());
    const snippets = inArgument ? [] : SUGGESTIONS.filter(item => !context.typed || item.label.toLowerCase().includes(context.typed) || item.insert.toLowerCase().includes(context.typed));
    visibleSuggestions = context.shouldShow ? [...variables, ...snippets] : variables;
    // A single suggestion that is already fully typed has nothing left to offer.
    if (!force && visibleSuggestions.length === 1 && isSuggestionComplete(input, visibleSuggestions[0])) {
      showCompletions(false);
      return;
    }
    if (!visibleSuggestions.length) {
      showCompletions(false);
      return;
    }
    suggestionIndex = Math.max(0, Math.min(suggestionIndex, visibleSuggestions.length - 1));
    box.innerHTML = visibleSuggestions.map((item, index) => `<button class="template-editor-completion ${index === suggestionIndex ? 'active' : ''}" data-index="${index}" onclick="pickTemplateEditorSuggestion(${index})"><span>${escapeHtml(item.label)}</span>${item.detail ? `<small>${escapeHtml(item.detail)}</small>` : ''}</button>`).join('');
    showCompletions(true);
    box.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }

  // Replaces the expression being typed: from its "{{" to its own "}}". A "}}" counts only when it is on
  // the cursor's line and before the next "{{"; otherwise (e.g. "{{#I" typed with no "}}" yet) it belongs
  // to a later expression and the range stops at the cursor, so the text in between is kept.
  function replaceRangeForSuggestion(input: HTMLTextAreaElement): { start: number; end: number } {
    const cursor = input.selectionStart || 0;
    const selectionEnd = Math.max(cursor, input.selectionEnd || cursor);
    const before = input.value.slice(0, cursor);
    const markerIndex = before.lastIndexOf('{{');
    if (markerIndex < 0 || markerIndex < before.lastIndexOf('}}')) return { start: cursor, end: selectionEnd };
    const after = input.value.slice(cursor);
    const lineBreak = after.search(/\r?\n/);
    const line = lineBreak >= 0 ? after.slice(0, lineBreak) : after;
    const closingIndex = line.indexOf('}}');
    const nextOpenIndex = line.indexOf('{{');
    const ownClose = closingIndex >= 0 && (nextOpenIndex < 0 || closingIndex < nextOpenIndex);
    return { start: markerIndex, end: ownClose ? Math.max(selectionEnd, cursor + closingIndex + 2) : selectionEnd };
  }

  function insertSuggestion(index: number): void {
    const input = el<HTMLTextAreaElement>('template-editor-textarea');
    if (!input) return;
    const item = visibleSuggestions[index] || visibleSuggestions[0] || SUGGESTIONS[0];
    const range = item.range || replaceRangeForSuggestion(input);
    replaceTextRange(input, range.start, range.end, item.insert);
    const tokenIndex = item.cursorToken ? item.insert.indexOf(item.cursorToken) : -1;
    const nextPos = range.start + (tokenIndex >= 0 ? tokenIndex : item.insert.length);
    input.focus();
    input.setSelectionRange(nextPos, nextPos + (tokenIndex >= 0 && item.cursorToken ? item.cursorToken.length : 0));
    syncFromTextarea();
    // syncFromTextarea re-opens the list with the word just inserted; only keep it open to drill into an object.
    if (item.range && item.insert.endsWith('.')) updateCompletions(true);
    else showCompletions(false);
  }

  function showTemplateRoot(): void {
    const title = el<HTMLElement>('template-editor-title');
    if (title) title.title = 'Template Root: ' + templateRootPath();
  }

  async function onTemplateRootChanged(): Promise<void> {
    if (!isOpen()) return;
    await refreshPresets();
    setPresetOptions();
    await loadTemplate(activeId);
  }

  /** Opens the Template tab. Already open: shows it as it is (unsaved edits kept), or switches to the file asked for. */
  async function openTemplateEditor(id?: string): Promise<void> {
    if (!ensurePanel()) return;
    const wasOpen = isOpen();
    openTemplateTab();
    if (wasOpen) {
      refreshProjectData();
      if (id && id !== activeId) await switchTemplateEditorPreset(id);
      return;
    }
    activeId = id || activeId;
    await refreshPresets();
    setPresetOptions();
    refreshProjectData(true);
    showCompletions(false);
    await loadTemplate(activeId);
  }

  let closeWithoutAsking = false;

  /** closeTab asks this before closing the Template tab: false keeps it open (unsaved edits kept). */
  function templateEditorCanClose(): boolean {
    const force = closeWithoutAsking;
    closeWithoutAsking = false;
    if (!force && !confirmDiscard()) return false;
    // Closed: the next open reads the file again.
    loadedText = currentText;
    showCompletions(false);
    return true;
  }

  function closeTemplateEditor(force = false): void {
    if (!isOpen()) return;
    closeWithoutAsking = force;
    closeTab(TEMPLATE_TAB_ID);
  }

  /** The save before this one: two at once would write the same .tmp file. */
  let lastSave: Promise<void> = Promise.resolve();

  async function saveTemplateEditor(): Promise<void> {
    if (loadError) return;
    if (blocksOn) GrafcetStudioTemplateBlocksUi.api.applyOpenEdit();
    const preset = presetById(activeId);
    const rootPath = templateRootPath();
    if (!rootPath || !canUseHostBridge()) {
      updateStatus('Save needs Template Root and the desktop host');
      return;
    }
    // What is written is the text of this moment: an edit made while the host writes stays unsaved.
    const text = currentText || '';
    const content = text.replace(/\n/g, fileLineBreak);
    const write = lastSave.then(() => writeTemplateViaHost(rootPath, preset.path, content));
    lastSave = write.catch(() => undefined);
    try {
      await write;
      if (activeId !== preset.id) return;
      loadedText = text;
      updateStatus(`Saved ${preset.path} (previous version kept as ${preset.path}.bak)`);
    } catch (error) {
      updateStatus(`Save failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function switchTemplateEditorPlatform(platform: string): Promise<void> {
    const inPlatform = PRESETS.filter(preset => preset.platform === platform);
    const first = inPlatform.find(preset => preset.active !== false) || inPlatform[0];
    if (!first) {
      setPresetOptions();
      return;
    }
    await switchTemplateEditorPreset(first.id);
  }

  async function switchTemplateEditorPreset(id: string): Promise<void> {
    if (!confirmDiscard()) {
      setPresetOptions();
      return;
    }
    activeId = id;
    previewSelected = '';
    setPresetOptions();
    showCompletions(false);
    void loadVariables(true);
    await loadTemplate(id);
  }

  function newFileName(): string {
    return (el<HTMLInputElement>('template-editor-new-name')?.value || '').trim().replace(/\.hbs$/i, '');
  }

  function showNewFileNote(error = ''): void {
    const note = el<HTMLElement>('template-editor-new-note');
    if (!note) return;
    const name = newFileName() || 'Ten';
    note.textContent = error || `files/project/${name}.hbs → ${name}.mnm`;
    note.classList.toggle('has-error', !!error);
  }

  /** Shows or hides the name row of "+ File mới". */
  function toggleTemplateEditorNewFile(show?: boolean): void {
    const row = el<HTMLElement>('template-editor-new-row');
    const input = el<HTMLInputElement>('template-editor-new-name');
    if (!row || !input) return;
    const on = show ?? row.classList.contains('is-hidden');
    row.classList.toggle('is-hidden', !on);
    input.value = '';
    showNewFileNote();
    if (on) input.focus();
  }

  let creatingFile = false;

  /** Creates files/project/<name>.hbs (the host checks the name and never overwrites) and opens it. */
  async function createTemplateEditorFile(): Promise<void> {
    if (creatingFile) return;
    const name = newFileName();
    const rootPath = templateRootPath();
    if (!name) { showNewFileNote('Nhập tên file'); return; }
    if (!rootPath || !canUseHostBridge()) { showNewFileNote('Cần chọn Template Root và chạy trong app desktop'); return; }
    // Creating opens the new file: ask about unsaved edits first, so Cancel leaves no new file behind.
    if (!confirmDiscard()) return;
    creatingFile = true;
    let path = '';
    try {
      path = (await templateHostRequest('CREATE_OUTPUT_TEMPLATE', rootPath, '', undefined, { name })).relativePath || '';
    } catch (error) {
      showNewFileNote(error instanceof Error ? error.message : String(error));
      return;
    } finally {
      creatingFile = false;
    }
    toggleTemplateEditorNewFile(false);
    loadedText = currentText; // already agreed to discard: do not ask again
    await refreshPresets();
    await switchTemplateEditorPreset(path);
    if (!loadError) updateStatus(`Created ${path}`);
  }

  function onTemplateEditorNewFileKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Enter') void createTemplateEditorFile();
    else toggleTemplateEditorNewFile(false);
  }

  async function openTemplateEditorReset(): Promise<void> {
    if (loadError) return;
    currentText = defaultText;
    loadedText = currentText;
    const input = el<HTMLTextAreaElement>('template-editor-textarea');
    if (input) input.value = currentText;
    syncFromTextarea();
    updateStatus('Reset to default');
  }

  function onTemplateEditorInput(): void {
    syncFromTextarea();
  }

  function onTemplateEditorKeydown(event: KeyboardEvent): void {
    // In a tab Escape only closes the suggestion list: the tab closes with its ✕ or Close.
    if (event.key === 'Escape') {
      if (suggestionVisible) {
        event.preventDefault();
        showCompletions(false);
      }
      return;
    }

    if (event.key === 'Tab') {
      const input = el<HTMLTextAreaElement>('template-editor-textarea');
      if (!input) return;
      event.preventDefault();
      const start = input.selectionStart || 0;
      const end = input.selectionEnd || start;
      replaceTextRange(input, start, end, '  ');
      syncFromTextarea();
      return;
    }

    if (event.key === ' ' && event.ctrlKey) {
      event.preventDefault();
      updateCompletions(true);
      return;
    }

    if (event.key === 'ArrowDown' && suggestionVisible) {
      event.preventDefault();
      suggestionIndex = Math.min(visibleSuggestions.length - 1, suggestionIndex + 1);
      updateCompletions(true);
      return;
    }

    if (event.key === 'ArrowUp' && suggestionVisible) {
      event.preventDefault();
      suggestionIndex = Math.max(0, suggestionIndex - 1);
      updateCompletions(true);
      return;
    }

    if (event.key === 'Enter' && suggestionVisible) {
      const input = el<HTMLTextAreaElement>('template-editor-textarea');
      const item = visibleSuggestions[suggestionIndex];
      // Already typed in full: close the list and let Enter insert a newline as usual.
      if (input && item && isSuggestionComplete(input, item)) {
        showCompletions(false);
        return;
      }
      event.preventDefault();
      insertSuggestion(suggestionIndex);
    }
  }

  function pickTemplateEditorSuggestion(index: number): void {
    suggestionIndex = index;
    insertSuggestion(index);
  }

  /** Keys of the whole tab, wherever the focus is (events.js). */
  function templateEditorKey(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void saveTemplateEditor();
    } else if (blocksOn) GrafcetStudioTemplateBlocksUi.api.undoKey(event);
  }

  const api: TemplateEditorApi = {
    open: openTemplateEditor,
    close: closeTemplateEditor,
    save: saveTemplateEditor,
    reset: openTemplateEditorReset
  };

  function receiveTemplateFile(payload: TemplateFilePayload): void {
    const requestId = payload?.requestId || '';
    const pending = pendingTemplateReads[requestId];
    if (!pending) return;
    if (payload?.error) pending.reject(new Error(payload.error));
    else pending.resolve(payload || {});
  }

  (window as unknown as Window & {
    GrafcetTemplateEditor?: TemplateEditorApi;
    receiveTemplateFile?: typeof receiveTemplateFile;
    openTemplateEditor?: typeof openTemplateEditor;
    closeTemplateEditor?: typeof closeTemplateEditor;
    saveTemplateEditor?: typeof saveTemplateEditor;
    switchTemplateEditorPreset?: typeof switchTemplateEditorPreset;
    openTemplateEditorReset?: typeof openTemplateEditorReset;
    onTemplateEditorInput?: typeof onTemplateEditorInput;
    onTemplateEditorKeydown?: typeof onTemplateEditorKeydown;
    syncTemplateEditorScroll?: typeof syncTemplateEditorScroll;
    pickTemplateEditorSuggestion?: typeof pickTemplateEditorSuggestion;
  }).GrafcetTemplateEditor = api;
  (window as Window & any).templateEditorCanClose = templateEditorCanClose;
  (window as Window & any).templateEditorTabShown = templateEditorTabShown;
  (window as Window & any).templateEditorTabInfo = tabInfo;
  (window as Window & any).switchTemplateEditorPlatform = switchTemplateEditorPlatform;
  (window as Window & any).toggleTemplateEditorPreview = toggleTemplateEditorPreview;
  (window as Window & any).toggleTemplateEditorBlocks = toggleTemplateEditorBlocks;
  (window as Window & any).refreshTemplateEditorPreviewData = refreshTemplateEditorPreviewData;
  (window as Window & any).selectTemplateEditorPreviewFile = selectTemplateEditorPreviewFile;
  (window as Window & any).onTemplateRootChanged = onTemplateRootChanged;
  (window as Window & any).receiveTemplateFile = receiveTemplateFile;
  (window as Window & any).openTemplateEditor = openTemplateEditor;
  (window as Window & any).closeTemplateEditor = closeTemplateEditor;
  (window as Window & any).saveTemplateEditor = saveTemplateEditor;
  (window as Window & any).templateEditorKey = templateEditorKey;
  (window as Window & any).switchTemplateEditorPreset = switchTemplateEditorPreset;
  (window as Window & any).toggleTemplateEditorNewFile = toggleTemplateEditorNewFile;
  (window as Window & any).createTemplateEditorFile = createTemplateEditorFile;
  (window as Window & any).onTemplateEditorNewFileInput = () => showNewFileNote();
  (window as Window & any).onTemplateEditorNewFileKeydown = onTemplateEditorNewFileKeydown;
  (window as Window & any).openTemplateEditorReset = openTemplateEditorReset;
  (window as Window & any).onTemplateEditorInput = onTemplateEditorInput;
  (window as Window & any).onTemplateEditorKeydown = onTemplateEditorKeydown;
  (window as Window & any).syncTemplateEditorScroll = syncTemplateEditorScroll;
  (window as Window & any).pickTemplateEditorSuggestion = pickTemplateEditorSuggestion;
}
