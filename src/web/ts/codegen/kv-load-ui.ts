"use strict";

// "Nạp vào KV STUDIO" in the Result step (docs/DESIGN_KV_LOAD.md): asks before the KV STUDIO project is saved, shows
// what each module would become, asks again before writing, then shows what was read back. Messages: KV_STUDIO to the
// host, receiveKvStudio back.

/** The files of the load that is running: the Result step may be drawn again meanwhile. */
let kvLoadFiles: GrafcetStudioProject.CodegenFile[] = [];

/** '0' = the user chose to load without a backup; kept for the next load. */
const KV_BACKUP_KEY = 'gf2-kv-backup';

function kvLoadWantsBackup(): boolean {
  try { return localStorage.getItem(KV_BACKUP_KEY) !== '0'; } catch (_) { return true; }
}

function kvLoadSaveWantsBackup(wanted: boolean): void {
  try { localStorage.setItem(KV_BACKUP_KEY, wanted ? '1' : '0'); } catch (_) { /* storage unavailable: asked again next time */ }
}

/** Without a busy text the page does not wait for an answer. */
function kvLoadPost(payload: unknown, busy: string): void {
  const host = (window as Window & { chrome?: { webview?: { postMessage?: (message: unknown) => void } } }).chrome?.webview;
  if (!host || typeof host.postMessage !== 'function') { notifyError('Chỉ nạp được khi chạy trong app GrafcetStudio.'); return; }
  // The host limits every step itself; this is only for a host that died.
  if (busy) showBusy(busy, { maxMs: 15 * 60 * 1000, onTimeout: () => notifyError('KV STUDIO: app không trả lời.') });
  host.postMessage({ type: 'KV_STUDIO', payload });
}

function kvLoadNotice(title: string, message: string, body?: HTMLElement): Promise<boolean> {
  return choiceDialog<boolean>({ title, message, body, choices: [], cancelValue: false, cancelLabel: 'Đóng' });
}

function kvLoadStart(): void {
  const files = GrafcetStudioKvLoad.api.loadable(cgSelectedFiles());
  if (!files.length) { toast('Không có file .mnm nào đang được tích để nạp.'); return; }
  const blocked = GrafcetStudioKvLoad.api.blockedBy(cgChecks);
  if (blocked) { void kvLoadNotice('Không nạp được code này', `Có flow vẽ nhánh OR / AND, code step sinh ra chạy sai thứ tự.\n\n${blocked}`); return; }
  kvLoadFiles = files;
  kvLoadPost({ action: 'check' }, 'Đang tìm KV STUDIO…');
}

/** The tick box of the first dialog. */
function kvLoadBackupOption(): HTMLElement {
  const option = document.createElement('label');
  option.className = 'kv-load-option';
  option.innerHTML = '<input type="checkbox" id="kv-load-backup"><span>Sao lưu cả thư mục project trước khi ghi<span class="kv-load-option-note"></span></span>';
  const box = option.querySelector('input') as HTMLInputElement;
  const note = option.querySelector('.kv-load-option-note') as HTMLElement;
  const update = () => {
    option.classList.toggle('warn', !box.checked);
    note.textContent = box.checked ? 'Nằm cạnh thư mục project, tên có thêm _backup. Giữ 10 bản mới nhất.' : 'Lần nạp này sẽ không có bản nào để quay lại.';
  };
  box.checked = kvLoadWantsBackup();
  box.addEventListener('change', update);
  update();
  return option;
}

/** Where the backup is, with a button that opens it, or that there is none. */
function kvLoadBackupLine(backup: string | null): HTMLElement {
  const line = document.createElement('div');
  line.className = 'kv-load-backup' + (backup ? '' : ' warn');
  const text = document.createElement('span');
  text.textContent = backup ? `Bản sao lưu: ${backup}` : 'Không sao lưu lần này (bạn đã bỏ tích).';
  line.append(text);
  if (backup) {
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'btn';
    open.textContent = 'Mở thư mục sao lưu';
    open.onclick = () => kvLoadPost({ action: 'openBackup' }, '');
    line.append(open);
  }
  return line;
}

async function kvLoadAskProject(projects: GrafcetStudioKvLoad.KvProject[]): Promise<void> {
  if (!projects.length) {
    await kvLoadNotice('Chưa mở KV STUDIO', 'Mở project trong KV STUDIO trước, rồi bấm Nạp vào KV STUDIO lại.');
    return;
  }
  let target: GrafcetStudioKvLoad.KvProject | null = projects[0];
  if (projects.length > 1) {
    target = await choiceDialog<GrafcetStudioKvLoad.KvProject | null>({
      title: 'Nạp vào project nào?',
      message: 'KV STUDIO đang mở nhiều project.',
      choices: projects.map(item => ({ label: item.project, value: item, style: item.project === project.kvStudioProject ? 'primary' as const : undefined })),
      cancelValue: null
    });
  }
  if (!target) return;
  const last = project.kvStudioProject;
  const other = !!last && last !== target.project;
  const option = kvLoadBackupOption();
  const ok = await choiceDialog<boolean>({
    title: 'Nạp vào KV STUDIO',
    message: (other ? `⚠ Lần trước code này nạp vào "${last}", giờ KV STUDIO đang mở "${target.project}".\n\n` : '')
    + `Kiểm tra ${kvLoadFiles.length} module với project "${target.project}" (${target.model}) đang mở trong KV STUDIO.\n\n`
    + 'App sẽ lưu project đó rồi so từng module. Bạn xem kết quả rồi mới quyết định ghi.',
    body: option,
    choices: [{ label: 'Lưu và kiểm tra', value: true, style: other ? 'danger' : 'primary' }],
    cancelValue: false
  });
  if (!ok) return;
  const backup = (option.querySelector('input') as HTMLInputElement).checked;
  kvLoadSaveWantsBackup(backup);
  kvLoadPost({ action: 'prepare', project: target.project, backup, files: GrafcetStudioKvLoad.api.requestFiles(kvLoadFiles, project.loadedBaseline) },
    'Đang kiểm tra project KV STUDIO…');
}

function kvLoadDifferences(differences: GrafcetStudioKvLoad.Difference[], wanted: string, actual: string): string {
  return differences.map(item => `<div class="kv-load-diff">${esc2(GrafcetStudioKvLoad.api.differenceText(item, wanted, actual))}</div>`).join('');
}

async function kvLoadAskPlan(plan: GrafcetStudioKvLoad.Plan): Promise<void> {
  const body = document.createElement('div');
  const list = document.createElement('div');
  list.className = 'kv-load';
  body.append(list, kvLoadBackupLine(plan.backup));
  list.innerHTML = plan.modules.map((item, index) => {
    const text = GrafcetStudioKvLoad.api.stateText(item.state);
    return `<label class="kv-load-row${text.warn ? ' warn' : ''}"><input type="checkbox" data-index="${index}"${text.ticked ? ' checked' : ''}${item.state === 'same' ? ' disabled' : ''}>`
      + `<span class="kv-load-name">${esc2(item.module)}</span><span class="kv-load-state">${esc2(text.label)}</span>`
      + `<span class="kv-load-note">${esc2(text.note)}${item.state === 'edited' ? kvLoadDifferences(item.differences, 'lúc nạp', 'bây giờ') : ''}</span></label>`;
  }).join('');
  const boxes = () => Array.from(body.querySelectorAll<HTMLInputElement>('input'));
  const update = () => {
    const button = body.closest('.ui-dialog')?.querySelector<HTMLButtonElement>('.modal-btns .btn.a');
    const count = boxes().filter(box => box.checked).length;
    if (button) { button.disabled = !count; button.textContent = `Ghi ${count} module`; }
  };
  body.addEventListener('change', update);

  const nothing = plan.modules.every(item => item.state === 'same');
  if (nothing) {
    kvLoadRemember(plan.project, plan.modules.map(item => item.path));
    await kvLoadNotice('Không có gì để nạp', `KV STUDIO ("${plan.project}") đã có đúng các module này. Đã đánh dấu là đã nạp.`);
    return;
  }
  const answer = choiceDialog<boolean>({
    title: `Ghi vào "${plan.project}"`,
    message: (plan.exportError ? `Không đọc được module hiện có: ${plan.exportError}\n\n` : '')
      + 'KV STUDIO sẽ hiện lên trước trong lúc ghi: đừng dùng chuột và bàn phím cho đến khi app báo xong. Comment của thiết bị không được nạp theo.',
    body,
    choices: [{ label: 'Ghi', value: true, style: 'primary' }],
    cancelValue: false
  });
  update();
  if (!(await answer)) return;
  kvLoadPost({ action: 'write', id: plan.id, modules: boxes().filter(box => box.checked).map(box => plan.modules[Number(box.dataset.index)].module) },
    'Đang ghi vào KV STUDIO… Đừng dùng chuột và bàn phím.');
}

/** The project it went to, and the modules KV STUDIO is known to have now. */
function kvLoadRemember(kvProject: string, paths: string[]): void {
  project.kvStudioProject = kvProject;
  const files = kvLoadFiles.filter(file => paths.includes(file.path));
  if (files.length) cgStoreLoaded(files);
  else saveProject();
}

async function kvLoadShowResult(result: GrafcetStudioKvLoad.Result): Promise<void> {
  const api = GrafcetStudioKvLoad.api;
  kvLoadRemember(result.project, api.verifiedPaths(result));
  const text = api.resultText(result);
  const body = document.createElement('div');
  const list = document.createElement('div');
  list.className = 'kv-load';
  body.append(list, kvLoadBackupLine(result.backup));
  list.innerHTML = result.modules.map(item => {
    const bad = item.action === 'failed' || ((item.action === 'added' || item.action === 'replaced') && !item.verified);
    return `<div class="kv-load-row${bad ? ' warn' : ''}"><span class="kv-load-name">${esc2(item.module)}</span><span class="kv-load-state">${esc2(api.actionText(item))}</span>`
      + `<span class="kv-load-note">${item.error ? esc2(item.error) : ''}${kvLoadDifferences(item.differences, 'cần', 'KV STUDIO có')}</span></div>`;
  }).join('');
  await kvLoadNotice(text.title, text.message, body);
}

function receiveKvStudio(message: GrafcetStudioKvLoad.Message): void {
  if (!message) return;
  if (message.kind === 'progress') {
    showBusy(message.text, { maxMs: 15 * 60 * 1000 });
    return;
  }
  // A dialog is open behind this one.
  if (message.kind === 'notice') { notifyError(message.message); return; }
  hideBusy();
  if (message.kind === 'projects') void kvLoadAskProject(message.projects || []);
  else if (message.kind === 'plan') void kvLoadAskPlan(message.plan);
  else if (message.kind === 'result') void kvLoadShowResult(message.result);
  else void kvLoadNotice('Nạp vào KV STUDIO', message.message);
}

(window as unknown as { receiveKvStudio: typeof receiveKvStudio }).receiveKvStudio = receiveKvStudio;
