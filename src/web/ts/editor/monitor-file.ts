"use strict";

// Monitoring screens in a file of their own (docs/DESIGN_MONITOR_SCREEN.md, section 3), to use them again in another
// project. Export writes the screens picked with their pictures; Import takes them from such a file or from a whole
// project file, always as new screens. Nothing else of the project is read or changed.
namespace GrafcetStudioMonitorFile {
  import M = GrafcetStudioMonitorScreen;

  export const EXT = '.gfscreens';

  /** A flow as the file names it: ids differ between projects, so step items find their flow by its name. */
  export interface Flow { id: string; name: string; unit: string; }
  export interface Content { screens: M.Screen[]; flows: Flow[]; pictures: unknown; }

  const isRecord = (raw: unknown): raw is Record<string, unknown> => !!raw && typeof raw === 'object' && !Array.isArray(raw);
  const records = (raw: unknown): Record<string, unknown>[] => (Array.isArray(raw) ? raw : []).filter(isRecord);
  const str = (raw: unknown): string => (typeof raw === 'string' ? raw : '');
  const key = (name: string): string => name.trim().toLowerCase();
  const flowOf = (item: M.Item): string => (item.type === 'step' ? M.textOf(item, 'flowId') : '');

  /** The flows of a project, open here or read from its file. */
  export function flowsOf(diagrams: unknown, units: unknown): Flow[] {
    const unitNames = new Map(records(units).map(u => [str(u.id), str(u.name)] as [string, string]));
    return records(diagrams).map(d => ({ id: str(d.id), name: str(d.name), unit: unitNames.get(str(d.unitId)) || '' }));
  }

  /** What goes into the file, pictures apart. Only the flows these screens show are named. */
  export function contentOf(screens: M.Screen[], flows: Flow[]): Record<string, unknown> {
    const shown = new Set<string>();
    screens.forEach(s => s.items.forEach(i => shown.add(flowOf(i))));
    return { version: '1.0', exported: new Date().toISOString(), monitorScreens: JSON.parse(JSON.stringify(screens)), flows: flows.filter(f => f.id && shown.has(f.id)) };
  }

  /** The screens of a screen file or of a project file; null when it is neither. */
  export function read(raw: unknown): Content | null {
    if (!isRecord(raw)) return null;
    const isProject = isRecord(raw.project) && Array.isArray(raw.diagrams);
    if (!isProject && !Array.isArray(raw.monitorScreens)) return null;
    return {
      screens: M.normalizeScreens(raw.monitorScreens),
      flows: isProject ? flowsOf(raw.diagrams, raw.units) : records(raw.flows).map(f => ({ id: str(f.id), name: str(f.name), unit: str(f.unit) })),
      pictures: raw.monitorPictures
    };
  }

  /** Id in the file -> id here, by name. Several flows of one name are told apart by their unit; still unsure = left out. */
  export function flowIds(theirs: Flow[], here: Flow[]): Record<string, string> {
    const out: Record<string, string> = {};
    theirs.forEach(flow => {
      const named = here.filter(f => key(f.name) && key(f.name) === key(flow.name));
      const found = named.length > 1 ? named.filter(f => key(f.unit) === key(flow.unit)) : named;
      if (flow.id && found.length === 1) out[flow.id] = found[0].id;
    });
    return out;
  }

  /** The screens here with the ones of a file added. A single empty screen, as every new project has, makes room for them. */
  export function added(current: M.Screen[], imported: M.Screen[], ids: Record<string, string>): { screens: M.Screen[]; first: string } {
    const kept = current.length === 1 && !current[0].items.length ? [] : current, screens = M.mergeScreens(kept, imported, ids);
    return { screens, first: screens[kept.length].id };
  }

  /** What the screens name that this project does not have: variables, each once, and how many steps lost their flow. */
  export function missing(imported: M.Screen[], ids: Record<string, string>, catalog: M.Catalog): { variables: string[]; steps: number } {
    const variables = new Map<string, string>();
    let steps = 0;
    imported.forEach(s => s.items.forEach(item => {
      if (item.variable && !M.isKnown(item, catalog)) variables.set(key(item.variable), item.variable);
      if (flowOf(item) && !Object.prototype.hasOwnProperty.call(ids, flowOf(item))) steps++;
    }));
    return { variables: Array.from(variables.values()), steps };
  }

  /** One line for the user; '' = everything was found. */
  export function missingText(lost: { variables: string[]; steps: number }): string {
    const names = lost.variables.slice(0, 3).join(', '), more = lost.variables.length - 3;
    return [
      lost.variables.length ? 'Biến chưa có trong project: ' + names + (more > 0 ? ' và ' + more + ' biến khác' : '') + '.' : '',
      lost.steps ? lost.steps + ' ô step chưa tìm được flow cùng tên.' : ''
    ].filter(Boolean).join(' ');
  }
}

// ---- Export / Import buttons of the tab --------------------------------------------------------------------

/** Lets the user tick screens. A single one is not asked about; null = cancelled. */
async function monPickScreens(title: string, okLabel: string, screens: MonScreen[], ticked: (screen: MonScreen) => boolean): Promise<MonScreen[] | null> {
  if (screens.length === 1) return screens;
  const list = document.createElement('div');
  list.className = 'ms-pick';
  list.innerHTML = '<label class="ms-pick-all"><input type="checkbox" data-all> Tất cả</label>' + screens.map((s, at) =>
    `<label><input type="checkbox" data-at="${at}"${ticked(s) ? ' checked' : ''}> <span>${esc2(s.name)}</span><small>${s.items.length} vật</small></label>`).join('');
  const boxes = Array.from(list.querySelectorAll<HTMLInputElement>('[data-at]')), all = list.querySelector<HTMLInputElement>('[data-all]')!;
  const answer = choiceDialog<boolean>({ title, message: 'Chọn màn hình:', body: list, choices: [{ label: okLabel, value: true, style: 'primary' }], cancelValue: false, cancelLabel: 'Huỷ' });
  const ok = list.closest('.modal')?.querySelector<HTMLButtonElement>('.btn.a');
  const refresh = (): void => {
    const count = boxes.filter(b => b.checked).length;
    all.checked = count === boxes.length;
    all.indeterminate = count > 0 && count < boxes.length;
    if (ok) ok.disabled = !count;
  };
  list.addEventListener('change', e => { if (e.target === all) boxes.forEach(b => { b.checked = all.checked; }); refresh(); });
  refresh();
  return await answer ? screens.filter((_, at) => boxes[at].checked) : null;
}

async function monExportScreens(): Promise<void> {
  const picked = await monPickScreens('Export màn hình', 'Export', monScreens(), s => s.id === mon.screenId);
  if (!picked) return;
  // As the screens are now; only the pictures are waited for.
  const content = GrafcetStudioMonitorFile.contentOf(picked, GrafcetStudioMonitorFile.flowsOf(project.diagrams, project.units));
  const name = [project.name, picked.length === 1 ? picked[0].name : picked.length + ' màn hình'].map(drawioSafeName).filter(Boolean).join('_');
  const { pictures, missing } = await GrafcetStudioMonitorPictures.forFile(GrafcetStudioMonitorPictures.idsOn(picked));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ ...content, monitorPictures: pictures }, null, 2)], { type: 'application/json' }));
  a.download = name + GrafcetStudioMonitorFile.EXT;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  const done = 'Đã export ' + picked.length + ' màn hình';
  if (missing) toast(done + ', thiếu ' + missing + ' ảnh máy: không tìm thấy trong máy này', { kind: 'warn', duration: 8000 });
  else toast(done);
}

function monImportScreens(): void {
  const input = document.createElement('input');
  input.type = 'file'; input.id = 'ms-import'; input.hidden = true;
  input.accept = GrafcetStudioMonitorFile.EXT + ',.grafcet2,.json';
  document.getElementById('ms-import')?.remove();
  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    input.remove();
    if (file) void file.text().then(monImportText).catch(err => { console.error(err); notifyError('Không import được màn hình: ' + (err as Error).message); });
  });
  monEl('monitor-main-panel')?.appendChild(input);
  input.click();
}

async function monImportText(text: string): Promise<void> {
  let raw: unknown = null;
  try { raw = JSON.parse(text); } catch (err) { console.warn('[monitor] screen file', err); }
  const content = GrafcetStudioMonitorFile.read(raw), from = project;
  if (!content) { notifyError('File này không phải file màn hình (' + GrafcetStudioMonitorFile.EXT + ') hoặc file project (.grafcet2).'); return; }
  if (!content.screens.length) { toast('File này không có màn hình giám sát nào.', { kind: 'warn', duration: 5000 }); return; }
  const picked = await monPickScreens('Import màn hình', 'Import', content.screens, () => true);
  if (!picked) return;
  // Only the pictures of the screens picked: a project file may hold many more.
  const wanted = new Set(GrafcetStudioMonitorPictures.idsOn(picked));
  const pictures = await GrafcetStudioMonitorPictures.fromFile((Array.isArray(content.pictures) ? content.pictures : []).filter(p => !p || wanted.has(String(p.id))));
  if (project !== from) { toast('Project đã đổi trong lúc đọc file. Hãy import lại.', { kind: 'warn' }); return; }

  const ids = GrafcetStudioMonitorFile.flowIds(content.flows, GrafcetStudioMonitorFile.flowsOf(project.diagrams, project.units));
  const before = JSON.stringify(monScreens()), shown = mon.screenId;
  const { screens, first } = GrafcetStudioMonitorFile.added(monScreens(), GrafcetStudioMonitorPictures.renamed(picked, pictures.ids), ids);
  monitorTakeScreens(screens, first);
  const after = JSON.stringify(monScreens());

  const notes = [GrafcetStudioMonitorFile.missingText(GrafcetStudioMonitorFile.missing(picked, ids, monProjectCatalog())),
    pictures.failed ? pictures.failed + ' ảnh máy không nhập được: file hỏng hoặc hết chỗ lưu.' : ''].filter(Boolean);
  toast(['Đã thêm ' + picked.length + ' màn hình.', ...notes].join(' '), {
    kind: notes.length ? 'warn' : 'success', duration: notes.length ? 15000 : 7000,
    action: { label: 'Undo', run: () => {
      if (project !== from || JSON.stringify(monScreens()) !== after) { toast('Màn hình đã được sửa sau khi import. Hãy dùng Ctrl+Z trong chế độ Thiết kế.', { kind: 'warn', duration: 6000 }); return; }
      monitorTakeScreens(JSON.parse(before) as MonScreen[], shown);
      toast('Đã bỏ các màn hình vừa import');
    } }
  });
}
