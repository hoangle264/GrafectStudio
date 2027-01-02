"use strict";

/**
 * "Nạp vào KV STUDIO" (docs/DESIGN_KV_LOAD.md): what is sent to the host, and its plan and result in words.
 * The host drives KV STUDIO and compares; the dialogs are in kv-load-ui.ts. Pure logic, no DOM.
 */
namespace GrafcetStudioKvLoad {
  type CodegenFile = GrafcetStudioProject.CodegenFile;
  type Baseline = GrafcetStudioProject.LoadedBaseline;

  export interface KvProject { project: string; model: string; mode: string; dirty: boolean; }
  export interface Difference { line: number; wanted: string | null; actual: string | null; }
  export type ModuleState = 'new' | 'same' | 'unchanged' | 'edited' | 'noBaseline' | 'unknown';
  export interface PlannedModule { module: string; path: string; state: ModuleState; differences: Difference[]; }
  /** backup: the copy of the project folder, null when the user chose to go without. */
  export interface Plan { id: string; project: string; backup: string | null; modules: PlannedModule[]; exportError: string | null; }
  export type LoadAction = 'added' | 'replaced' | 'skipped' | 'failed' | 'notReached';
  export interface LoadedModule { module: string; path: string; action: LoadAction; verified: boolean; differences: Difference[]; error: string | null; }
  export interface Result { project: string; backup: string | null; modules: LoadedModule[]; exportError: string | null; othersChanged: string[]; unsaved?: boolean; }
  export type Message =
    | { kind: 'progress'; text: string }
    | { kind: 'projects'; projects: KvProject[] }
    | { kind: 'plan'; plan: Plan }
    | { kind: 'result'; result: Result }
    | { kind: 'notice'; message: string }
    | { kind: 'error'; message: string };

  export interface RequestFile { path: string; content: string; loaded: string | null; }

  /** Files KV STUDIO can take: a Keyence module (";MODULE:name"), not declarations or another platform's code. */
  function loadable(files: CodegenFile[]): CodegenFile[] {
    return (files || []).filter(file => file && /\.mnm$/i.test(file.path || '') && Array.isArray(file.rungs) && /^;MODULE:/im.test(file.content || ''));
  }

  /** The warning that makes the generated code unfit to load (a flow with branches, TD-009), or ''. */
  function blockedBy(checks: string[]): string {
    return (checks || []).find(text => /^DO NOT LOAD\b/.test(text)) || '';
  }

  /** Each file with its text at the last "đã nạp" mark, for telling what was changed by hand in KV STUDIO since. */
  function requestFiles(files: CodegenFile[], baseline: Baseline | null | undefined): RequestFile[] {
    return files.map(file => {
      const loaded = baseline && Array.isArray(baseline.files) ? baseline.files.find(item => item.path === file.path) : undefined;
      return { path: file.path || '', content: file.content || '', loaded: loaded ? loaded.rungs.map(rung => rung.text).join('\r\n') : null };
    });
  }

  export interface StateText { label: string; note: string; ticked: boolean; warn: boolean; }

  /** Ticked from the start only when nothing of the user's can be lost. */
  const STATES: Record<ModuleState, StateText> = {
    new: { label: 'Thêm mới', note: 'Chưa có trong project, nằm cuối thứ tự chạy', ticked: true, warn: false },
    same: { label: 'Giống rồi', note: 'KV STUDIO đã có đúng bản này, bỏ qua', ticked: false, warn: false },
    unchanged: { label: 'Thay', note: 'Không ai sửa từ lần nạp trước', ticked: true, warn: false },
    edited: { label: 'Đã sửa tay', note: 'Khác bản đã nạp lần trước. Tích để thay, phần sửa tay sẽ mất', ticked: false, warn: true },
    noBaseline: { label: 'Chưa có mốc', note: 'Module có sẵn nhưng chưa từng đánh dấu đã nạp. Tích để thay cả module', ticked: false, warn: true },
    unknown: { label: 'Không đọc được', note: 'Không biết module có bị sửa tay không. Tích để thay cả module', ticked: false, warn: true }
  };

  function stateText(state: ModuleState): StateText { return STATES[state] || STATES.unknown; }

  function differenceText(difference: Difference, wantedLabel: string, actualLabel: string): string {
    const side = (text: string | null) => text === null ? 'không có' : text;
    return `Dòng ${difference.line}: ${wantedLabel} ${side(difference.wanted)} → ${actualLabel} ${side(difference.actual)}`;
  }

  /** Read back from KV STUDIO and equal to the generated file: only these are marked as loaded. */
  function verifiedPaths(result: Result): string[] {
    return result.modules.filter(item => item.verified).map(item => item.path);
  }

  export interface ResultText { title: string; message: string; ok: boolean; }

  function resultText(result: Result): ResultText {
    const count = (action: LoadAction) => result.modules.filter(item => item.action === action).length;
    const written = count('added') + count('replaced');
    const failed = count('failed');
    const wrong = result.modules.filter(item => (item.action === 'added' || item.action === 'replaced') && !item.verified);
    const back = result.backup ? 'mở bản sao lưu để lấy lại' : 'thử Undo trong KV STUDIO, lần này không có bản sao lưu';
    const lines: string[] = [];
    let ok = false;
    if (failed) lines.push(`Dừng giữa chừng: đã ghi ${written} module, ${failed} module lỗi${count('notReached') ? `, ${count('notReached')} module chưa làm` : ''}.`);
    else if (!written) { ok = true; lines.push('Không có module nào cần ghi.'); }
    else if (result.exportError) lines.push(`Đã ghi ${written} module nhưng chưa kiểm được, vì KV STUDIO không xuất lại được danh sách.`);
    else if (wrong.length) lines.push(`Đã ghi ${written} module, nhưng ${wrong.length} module đọc lại không khớp.`);
    else { ok = true; lines.push(`Đã ghi ${written} module, đọc lại từ KV STUDIO khớp hết.`); }

    if (result.unsaved) lines.push('App chưa lưu project và chưa đọc lại, vì có module đang dở dang. Cách xử lý ghi ở module lỗi bên dưới.');
    if (result.exportError) lines.push(`${result.exportError}\nThường là biến chưa khai báo. Sửa xong, Convert sạch rồi bấm Nạp lại để app kiểm và đánh dấu.`);
    if (result.othersChanged.length) {
      ok = false;
      lines.push(`⚠ Module khác bị đổi ngoài ý muốn: ${result.othersChanged.join(', ')}. Hãy ${back}.`);
    }
    if (wrong.length && !result.exportError && !result.unsaved) lines.push(`Kiểm các dòng khác nhau bên dưới. Nếu sai, ${back}.`);
    if (written) lines.push('Chưa Transfer xuống PLC: việc đó bạn tự làm trong KV STUDIO.');
    return { title: ok ? 'Đã nạp vào KV STUDIO' : 'Nạp vào KV STUDIO chưa trọn', message: lines.join('\n\n'), ok };
  }

  const ACTIONS: Record<LoadAction, string> = { added: 'Đã thêm', replaced: 'Đã thay', skipped: 'Bỏ qua', failed: 'Lỗi', notReached: 'Chưa làm' };

  function actionText(item: LoadedModule): string {
    return ACTIONS[item.action] + ((item.action === 'added' || item.action === 'replaced') ? (item.verified ? ', khớp' : ', chưa khớp') : '');
  }

  export const api = { loadable, blockedBy, requestFiles, stateText, differenceText, verifiedPaths, resultText, actionText };
}
