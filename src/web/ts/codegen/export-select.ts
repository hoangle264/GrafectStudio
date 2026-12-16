"use strict";

/**
 * Which generated files the Result step exports (Copy all, Download ZIP, "Đánh dấu đã nạp").
 * The project stores the files the user unticked, so a file that appears later (a new unit,
 * a new templates/files/project/*.hbs) is ticked by default.
 * Keys: the path for unit and user-added files (each one stands alone), the kind for the others
 * (Error, System... are one per project whatever their path). Files without a kind (older host,
 * Siemens) are keyed by path.
 */
namespace GrafcetStudioExportSelect {
  type CodegenFile = GrafcetStudioProject.CodegenFile;
  type ExportSettings = GrafcetStudioProject.CodegenExportSettings;

  export interface FileGroup {
    id: string;
    label: string;
    custom: boolean;
    files: CodegenFile[];
  }

  const GROUPS: Array<{ id: string; label: string; kinds: string[] }> = [
    { id: 'units', label: 'Units', kinds: ['unit'] },
    { id: 'system', label: 'Hệ thống', kinds: ['error', 'system', 'orchestrator'] },
    { id: 'devices', label: 'Thiết bị', kinds: ['deviceManager', 'ioMapping'] },
    { id: 'declarations', label: 'Khai báo', kinds: ['declarations'] },
    { id: 'custom', label: 'Tự thêm', kinds: ['custom'] }
  ];
  const OTHER_GROUP = { id: 'other', label: 'Khác' };
  const PATH_KEYED_KINDS = ['unit', 'custom'];

  function keyOf(file: CodegenFile): string {
    const kind = file && file.kind ? String(file.kind) : '';
    return !kind || PATH_KEYED_KINDS.includes(kind) ? String(file && file.path || '') : kind;
  }

  function normalize(raw: unknown): ExportSettings {
    const excluded = raw && typeof raw === 'object' && Array.isArray((raw as ExportSettings).excluded)
      ? (raw as ExportSettings).excluded.filter(key => typeof key === 'string' && key.length > 0)
      : [];
    return { excluded: Array.from(new Set(excluded)) };
  }

  function isSelected(file: CodegenFile, settings: ExportSettings | null | undefined): boolean {
    return !normalize(settings).excluded.includes(keyOf(file));
  }

  function selectedFiles(files: CodegenFile[], settings: ExportSettings | null | undefined): CodegenFile[] {
    const excluded = new Set(normalize(settings).excluded);
    return (files || []).filter(file => file && !excluded.has(keyOf(file)));
  }

  /** Ticks or unticks the given files; keys of files not in this generation are kept as they were. */
  function setSelected(settings: ExportSettings | null | undefined, files: CodegenFile[], selected: boolean): ExportSettings {
    const excluded = new Set(normalize(settings).excluded);
    (files || []).forEach(file => {
      if (!file) return;
      if (selected) excluded.delete(keyOf(file));
      else excluded.add(keyOf(file));
    });
    return { excluded: Array.from(excluded) };
  }

  /** Non-empty groups in display order; files keep their generation order inside a group. */
  function groupFiles(files: CodegenFile[]): FileGroup[] {
    const groups: FileGroup[] = GROUPS.map(group => ({ id: group.id, label: group.label, custom: group.id === 'custom', files: [] as CodegenFile[] }));
    const other: FileGroup = { id: OTHER_GROUP.id, label: OTHER_GROUP.label, custom: false, files: [] };
    (files || []).forEach(file => {
      if (!file) return;
      const index = GROUPS.findIndex(group => group.kinds.includes(String(file.kind || '')));
      (index >= 0 ? groups[index] : other).files.push(file);
    });
    return groups.concat([other]).filter(group => group.files.length > 0);
  }

  export interface ExportSelectApi {
    keyOf(file: CodegenFile): string;
    normalize(raw: unknown): ExportSettings;
    isSelected(file: CodegenFile, settings: ExportSettings | null | undefined): boolean;
    selectedFiles(files: CodegenFile[], settings: ExportSettings | null | undefined): CodegenFile[];
    setSelected(settings: ExportSettings | null | undefined, files: CodegenFile[], selected: boolean): ExportSettings;
    groupFiles(files: CodegenFile[]): FileGroup[];
  }

  export const api: ExportSelectApi = { keyOf, normalize, isSelected, selectedFiles, setSelected, groupFiles };
}
