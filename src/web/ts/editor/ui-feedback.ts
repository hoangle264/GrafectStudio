// ═══════════════════════════════════════════════════════════
//  ui-feedback.ts — Grafcet Studio
//  In-app confirm/choice dialogs (replacing window.confirm) and
//  one-shot "Undo" for project-level destructive actions.
// ═══════════════════════════════════════════════════════════

declare function openTab(id: string): void;
declare function renderTabs(): void;
declare function exportProject(): Promise<void>;

interface DialogChoice<T> {
  label: string;
  value: T;
  /** 'primary' = default action, 'danger' = destructive action */
  style?: 'primary' | 'danger';
}

interface ChoiceDialogOptions<T> {
  title: string;
  message: string;
  /** Shown under the message, for a choice that needs more than buttons. */
  body?: HTMLElement;
  choices: DialogChoice<T>[];
  /** Value returned on Escape / backdrop click / Cancel */
  cancelValue: T;
  cancelLabel?: string;
}

/** Modal dialog with custom buttons. Resolves with the chosen value. */
function choiceDialog<T>(opts: ChoiceDialogOptions<T>): Promise<T> {
  return new Promise(function(resolve) {
    const bg = document.createElement('div');
    bg.className = 'modal-bg show ui-dialog-bg';
    const box = document.createElement('div');
    box.className = 'modal ui-dialog';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');

    const h = document.createElement('h2');
    h.textContent = opts.title;
    const p = document.createElement('p');
    p.className = 'ui-dialog-msg';
    p.textContent = opts.message;
    const btns = document.createElement('div');
    btns.className = 'modal-btns';

    let done = false;
    const finish = function(value: T): void {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', onKey, true);
      bg.remove();
      resolve(value);
    };
    const onKey = function(e: KeyboardEvent): void {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(opts.cancelValue); }
    };

    const cancel = document.createElement('button');
    cancel.className = 'btn';
    cancel.textContent = opts.cancelLabel || 'Cancel';
    cancel.onclick = function() { finish(opts.cancelValue); };
    btns.appendChild(cancel);

    let focusBtn: HTMLButtonElement = cancel;
    opts.choices.forEach(function(choice) {
      const b = document.createElement('button');
      b.className = 'btn' + (choice.style === 'danger' ? ' r' : choice.style === 'primary' ? ' a' : '');
      b.textContent = choice.label;
      b.onclick = function() { finish(choice.value); };
      btns.appendChild(b);
      // Focus the primary action; destructive actions never get default focus.
      if (choice.style === 'primary') focusBtn = b;
    });

    bg.addEventListener('mousedown', function(e) { if (e.target === bg) finish(opts.cancelValue); });
    document.addEventListener('keydown', onKey, true);
    box.append(h, p);
    if (opts.body) box.append(opts.body);
    box.append(btns);
    bg.appendChild(box);
    document.body.appendChild(bg);
    focusBtn.focus();
  });
}

/** Promise-based replacement for window.confirm(). */
function confirmDialog(title: string, message: string, okLabel = 'OK', danger = false): Promise<boolean> {
  return choiceDialog<boolean>({
    title: title,
    message: message,
    choices: [{ label: okLabel, value: true, style: danger ? 'danger' : 'primary' }],
    cancelValue: false
  });
}

// ── Busy overlay ───────────────────────────────────────────

interface BusyOptions {
  /** Hide by itself after this long, in case the reply never comes. Default 2 minutes. */
  maxMs?: number;
  /** Called when maxMs ran out with the overlay still shown. */
  onTimeout?: () => void;
}

let busyTimer: number | null = null;

function busySwallowKey(e: KeyboardEvent): void {
  // No shortcut (Undo, Delete…) may change the project while it is being read for a run.
  e.preventDefault();
  e.stopPropagation();
}

/**
 * A "please wait" box over the whole app, for work the user waits on (Generate Code). It blocks clicks and keys
 * until hideBusy(). The spinner turns on the compositor, so it keeps turning while a script is busy.
 */
function showBusy(message: string, opts: BusyOptions = {}): void {
  let bg = document.getElementById('ui-busy');
  if (!bg) {
    bg = document.createElement('div');
    bg.id = 'ui-busy';
    bg.className = 'modal-bg show ui-busy-bg';
    bg.innerHTML = '<div class="modal ui-busy" role="alertdialog" aria-modal="true" aria-live="assertive" aria-busy="true">'
      + '<span class="ui-busy-spinner" aria-hidden="true"></span><span class="ui-busy-msg"></span></div>';
    document.body.appendChild(bg);
    document.addEventListener('keydown', busySwallowKey, true);
  }
  const msg = bg.querySelector('.ui-busy-msg');
  if (msg) msg.textContent = message;
  // Move focus off the button that started the work, so Enter or Space cannot start it again.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  if (busyTimer !== null) clearTimeout(busyTimer);
  busyTimer = window.setTimeout(function() {
    busyTimer = null;
    if (!document.getElementById('ui-busy')) return;
    hideBusy();
    if (opts.onTimeout) opts.onTimeout();
  }, opts.maxMs || 120000);
}

function hideBusy(): void {
  if (busyTimer !== null) { clearTimeout(busyTimer); busyTimer = null; }
  const bg = document.getElementById('ui-busy');
  if (!bg) return;
  bg.remove();
  document.removeEventListener('keydown', busySwallowKey, true);
}

// ── Project-level undo ─────────────────────────────────────

interface ProjectSnapshot {
  project: string;
  diagrams: Array<[string, unknown]>;
  openTabs: string;
  activeDiagramId: string | null;
}

function captureProjectSnapshot(): ProjectSnapshot {
  // Make sure the open canvas is persisted before snapshotting diagram data.
  if (typeof saveAutoDiagram === 'function') saveAutoDiagram();
  return {
    project: JSON.stringify(project),
    diagrams: (project.diagrams || []).map(function(d) { return [d.id, loadDiagramData(d.id)] as [string, unknown]; }),
    openTabs: JSON.stringify(openTabs),
    activeDiagramId: activeDiagramId
  };
}

function restoreProjectSnapshot(snap: ProjectSnapshot): void {
  const keep = new Set(snap.diagrams.map(function(entry) { return entry[0]; }));
  // Drop diagram data created after the snapshot (e.g. by New Project).
  (project.diagrams || []).forEach(function(d) { if (!keep.has(d.id)) deleteDiagramData(d.id); });
  project = JSON.parse(snap.project);
  historyReset();
  snap.diagrams.forEach(function(entry) {
    if (entry[1]) GrafcetStudioStorePersistence.saveDiagramData(entry[0], entry[1] as GrafcetStudioStorePersistence.DiagramSaveData);
  });
  saveProject();
  openTabs = JSON.parse(snap.openTabs);
  // Clear first so openTab() does not flush the current canvas over restored data.
  activeDiagramId = null;
  if (snap.activeDiagramId) openTab(snap.activeDiagramId);
  else { renderTree(); renderTabs(); }
}

/** True when restoring the snapshot changes no flow: same diagrams with the same drawing (the view may differ). */
function snapshotKeepsFlows(snap: ProjectSnapshot): boolean {
  const flows = function(s: ProjectSnapshot): string {
    return JSON.stringify([JSON.parse(s.project).diagrams, s.diagrams.map(function(entry) {
      return [entry[0], ((entry[1] || {}) as { state?: unknown }).state];
    })]);
  };
  return flows(snap) === flows(captureProjectSnapshot());
}

/**
 * Run a destructive project change and offer a one-shot Undo in the toast.
 * `change` returns false when it did nothing (then no toast is shown).
 */
function runUndoableProjectChange(doneMessage: string, change: () => boolean | void): void {
  const snap = captureProjectSnapshot();
  if (change() === false) return;
  toast(doneMessage, {
    action: {
      label: 'Undo',
      run: function() {
        if (flowEditLocked() && !snapshotKeepsFlows(snap)) { flowEditBlocked(); return; }
        restoreProjectSnapshot(snap);
        toast('Restored');
      }
    }
  });
}

// ── Save status (status bar) ───────────────────────────────

let saveFailed = false;
let savedAt = '';
let storageShare = 0;
let storageTimer: ReturnType<typeof setTimeout> | undefined;
/** The highest storage level already announced: each one is announced once per start of the app. */
let storageLevelShown = 0;

function showSaveStatus(): void {
  const el = document.getElementById('s-save');
  if (!el) return;
  const level = GrafcetStudioStorePersistence.storageLevel(storageShare);
  el.classList.toggle('s-save-error', saveFailed || level === 2);
  el.classList.toggle('s-save-warn', !saveFailed && level === 1);
  if (saveFailed) {
    el.textContent = '⚠ Not saved';
    el.title = 'Last save failed — use File > Export Project to keep a copy';
    return;
  }
  const percent = storageShare ? Math.max(1, Math.floor(storageShare * 100)) + '%' : '';
  el.textContent = '✓ Saved' + (savedAt ? ' ' + savedAt : '') + (percent ? ' · ' + percent : '');
  el.title = 'All changes are saved automatically in the app' + (percent ? '. Storage used: ' + percent : '');
}

/** Measures the storage a moment after the last save, and reminds the user to keep a file when it fills up. */
function checkStorageSoon(): void {
  clearTimeout(storageTimer);
  storageTimer = setTimeout(function() {
    storageShare = GrafcetStudioStorePersistence.storageShare();
    showSaveStatus();
    const level = GrafcetStudioStorePersistence.storageLevel(storageShare);
    if (level <= storageLevelShown || saveFailed) return;
    // There is one toast at a time: do not take the place of one with an Undo button.
    if (document.querySelector('.toast')) { checkStorageSoon(); return; }
    storageLevelShown = level;
    const percent = Math.floor(storageShare * 100) + '%';
    toast(level === 2
      ? 'App storage is almost full (' + percent + '): new changes may soon not be saved. Export the project to a file.'
      : 'App storage is ' + percent + ' full. Export the project to keep a copy on disk.', {
      kind: level === 2 ? 'error' : 'warn',
      duration: 15000,
      action: { label: 'Export', run: function() { void exportProject(); } }
    });
  }, 1500);
}

/** Called after every localStorage write; shows the last save time or a failure. */
function noteSaveResult(ok: boolean): void {
  checkStorageSoon();
  if (ok) {
    saveFailed = false;
    const t = new Date();
    savedAt = String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0');
    showSaveStatus();
    return;
  }
  // Notify once per failure streak, not on every keystroke.
  if (!saveFailed) notifyError('Could not save: browser storage is full or unavailable. Export the project to keep your work.');
  saveFailed = true;
  showSaveStatus();
}

Object.assign(window, {
  noteSaveResult,
  checkStorageSoon,
  choiceDialog,
  confirmDialog,
  showBusy,
  hideBusy,
  runUndoableProjectChange,
});
