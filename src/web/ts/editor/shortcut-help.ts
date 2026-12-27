"use strict";

// ═══════════════════════════════════════════════════════════
//  KEYBOARD SHORTCUT SHEET ("?" or Help > Keyboard Shortcuts)
//  The keys themselves live in events.js (canvas), panels.ts (Ctrl+B) and
//  template-blocks-ui.ts (ladder), monitor-designer-ui.ts (Monitoring): keep this list in step with them.
// ═══════════════════════════════════════════════════════════

type ShortcutRow = [keys: string, what: string];

const SHORTCUT_GROUPS: Array<{ title: string; rows: ShortcutRow[] }> = [
  { title: 'Tools (canvas)', rows: [
    ['V', 'Select / move'],
    ['S', 'Step'],
    ['I', 'Initial step'],
    ['M', 'Macro step'],
    ['T', 'Transition'],
    ['P', 'AND-split'],
    ['J', 'AND-join'],
    ['C', 'Connect'],
    ['D', 'Delete tool: click an element to delete it'],
    ['Esc', 'Back to Select, clear the selection'],
  ] },
  { title: 'Edit (canvas)', rows: [
    ['N', 'Add a transition + step after the selection'],
    ['Shift+N', 'Insert a step after the selection, renumber the rest'],
    ['Delete', 'Delete the selection'],
    ['Ctrl+A', 'Select all'],
    ['Shift+Click', 'Add to the selection'],
    ['Ctrl+C / Ctrl+V', 'Copy / paste'],
    ['Ctrl+Z', 'Undo'],
    ['Ctrl+Y', 'Redo (also Ctrl+Shift+Z)'],
    ['Ctrl+S', 'Save'],
    ['Double-click', 'Empty canvas: new step. Macro step: open its flowchart'],
  ] },
  { title: 'View', rows: [
    ['+ / -', 'Zoom in / out'],
    ['Wheel', 'Zoom at the pointer'],
    ['F', 'Fit the diagram to the window'],
    ['Middle drag', 'Pan (also Alt+drag)'],
    ['Ctrl+B', 'Show / hide the Project panel'],
    ['Ctrl+Alt+B', 'Show / hide the Properties panel'],
  ] },
  { title: 'Template Editor', rows: [
    ['/', 'Ladder: switch the picked contact NO / NC'],
    ['Delete', 'Ladder: delete the picked element or block'],
    ['Esc', 'Ladder: clear the pick'],
    ['Ctrl+Z / Ctrl+Y', 'Ladder: undo / redo'],
    ['Ctrl+Space', 'Text: show suggestions'],
    ['Ctrl+S', 'Save the template'],
  ] },
  { title: 'Monitoring (Thiết kế)', rows: [
    ['R', 'Turn the picked item 90°'],
    ['Arrows', 'Move it 5 px (with Shift: 1 px)'],
    ['Ctrl+D', 'Duplicate it'],
    ['Ctrl+] / Ctrl+[', 'Bring it forward / send it backward, past the next item that overlaps it'],
    ['Ctrl+Shift+] / Ctrl+Shift+[', 'Bring it to the front / send it to the back'],
    ['Delete', 'Delete it'],
    ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
    ['Wheel', 'Zoom at the pointer; drag an empty spot to pan'],
  ] },
  { title: 'Help', rows: [
    ['?', 'This list'],
  ] },
];

let shortcutHelpEl: HTMLElement | null = null;

function shortcutHelpHtml(): string {
  const kbd = (keys: string): string => keys.split(' / ')
    .map(alt => alt.split('+').map(k => '<kbd>' + esc(k) + '</kbd>').join('+'))
    .join(' / ');
  return SHORTCUT_GROUPS.map(group =>
    '<section class="sc-group"><h3>' + esc(group.title) + '</h3><table>'
    + group.rows.map(([keys, what]) => '<tr><td class="sc-keys">' + kbd(keys) + '</td><td>' + esc(what) + '</td></tr>').join('')
    + '</table></section>').join('');
}

function onShortcutHelpKey(e: KeyboardEvent): void {
  // While open no key reaches the canvas: S must not switch the tool behind the sheet.
  e.stopPropagation();
  if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); hideShortcutHelp(); }
}

function showShortcutHelp(): void {
  if (shortcutHelpEl) return;
  const bg = document.createElement('div');
  bg.className = 'modal-bg show sc-help-bg';
  bg.innerHTML = '<div class="modal sc-help" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">'
    + '<h2>Keyboard shortcuts</h2>'
    + '<div class="sc-cols">' + shortcutHelpHtml() + '</div>'
    + '<div class="modal-btns"><button class="btn" type="button">Close</button></div></div>';
  bg.addEventListener('mousedown', e => { if (e.target === bg) hideShortcutHelp(); });
  bg.querySelector('.modal-btns .btn')?.addEventListener('click', hideShortcutHelp);
  document.body.appendChild(bg);
  document.addEventListener('keydown', onShortcutHelpKey, true);
  shortcutHelpEl = bg;
}

function hideShortcutHelp(): void {
  if (!shortcutHelpEl) return;
  document.removeEventListener('keydown', onShortcutHelpKey, true);
  shortcutHelpEl.remove();
  shortcutHelpEl = null;
}

// "?" anywhere outside a text field, when no other dialog is open.
document.addEventListener('keydown', e => {
  if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || shortcutHelpEl) return;
  const t = e.target as HTMLElement | null;
  if (t && (t.closest('input, textarea, select') || t.isContentEditable)) return;
  if (document.querySelector('.modal-bg.show')) return;
  e.preventDefault();
  showShortcutHelp();
});
