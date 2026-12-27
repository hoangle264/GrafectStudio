// ═══════════════════════════════════════════════════════════
//  flow-lock.ts — Grafcet Studio
//  Flows cannot be edited while the app is connected to a PLC: the highlights and the flow table show what the PLC
//  runs, so the drawing must stay the program they are read against. plc-monitor-ui.ts turns the lock on and off.
//
//  Two layers:
//    - every command that edits a flow asks flowEditBlocked() first, which also tells the user why nothing happened;
//    - afterChange() takes back an edit that got past those (change-manager.ts), so no edit is ever kept.
//  Selecting, zooming, switching tabs, copying, exporting, code generation and the monitoring screens stay free.
// ═══════════════════════════════════════════════════════════

declare function setTool(tool: string): void;

const FLOW_LOCK_TEXT = 'Đang kết nối PLC nên không sửa được flow. Ngắt kết nối để sửa.';
/** Properties of the selected step, transition, bar or group. */
const FLOW_LOCK_PROPS = ['step-props', 'trans-props', 'par-props', 'multi-props'];

let flowLocked = false;

function flowEditLocked(): boolean { return flowLocked; }

/** For the start of a command that edits a flow: true = locked, the user has been told, do nothing. */
function flowEditBlocked(): boolean {
  if (!flowLocked) return false;
  toast(FLOW_LOCK_TEXT, { kind: 'warn', action: { label: 'Ngắt kết nối', run: pmDisconnect } });
  return true;
}

function flowLockSet(on: boolean): void {
  if (on === flowLocked) return;
  flowLocked = on;
  document.body.classList.toggle('flow-locked', on);
  // Ends a connection being drawn and an armed Step / Transition tool.
  if (on) setTool('select');
  flowLockFields();
  historyUpdateUi();
}

/** Disables the property fields; only those this lock disabled are enabled again. */
function flowLockFields(): void {
  FLOW_LOCK_PROPS.forEach(id => {
    const panel = document.getElementById(id);
    if (!panel) return;
    panel.querySelectorAll<HTMLInputElement>(flowLocked ? 'input, select, textarea, button' : '[data-flow-lock]').forEach(field => {
      if (flowLocked) {
        if (field.disabled) return;
        field.disabled = true;
        field.dataset.flowLock = '1';
      } else {
        field.disabled = false;
        delete field.dataset.flowLock;
      }
    });
  });
}

// Action rows and the fields of a group are built again on every selection.
(function flowLockInit(): void {
  const observer = new MutationObserver(() => { if (flowLocked) flowLockFields(); });
  FLOW_LOCK_PROPS.forEach(id => {
    const panel = document.getElementById(id);
    if (panel) observer.observe(panel, { childList: true, subtree: true });
  });
})();

Object.assign(window, { flowEditLocked, flowEditBlocked, flowLockSet });
