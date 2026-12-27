namespace GrafcetStudioStorePersistence {
  type Project = GrafcetStudioProject.Project;
  type DiagramState = GrafcetStudioProject.DiagramState;
  type StoredDiagramData = GrafcetStudioProject.StoredDiagramData;

  export interface DiagramSaveData {
    state: DiagramState;
    nextId: number;
    nextStepNum: number;
    viewX: number;
    viewY: number;
    viewScale: number;
  }

  const PROJECT_KEY = 'gf2-project';

  function diagramKey(id: string): string { return 'gf2-diag-' + id; }

  /**
   * Writes localStorage rejected (e.g. quota exceeded), by key. localStorage still holds the older text of these keys,
   * so reads look here first: switching tabs and Export Project must not go back to the older text.
   */
  const unsaved = new Map<string, string>();

  /** Returns true when everything is in localStorage, false while any write is still only in memory. */
  function write(key: string, text: string): boolean {
    try {
      localStorage.setItem(key, text);
      unsaved.delete(key);
    } catch (e) {
      unsaved.set(key, text);
      return false;
    }
    // This write fitted, so space may have been freed: try the ones that did not.
    Array.from(unsaved.entries()).forEach(([otherKey, otherText]) => {
      try { localStorage.setItem(otherKey, otherText); unsaved.delete(otherKey); } catch (e) { /* stays in memory */ }
    });
    return unsaved.size === 0;
  }

  /** Returns false while localStorage rejects a write (e.g. quota exceeded). */
  export function saveProject(project: Project): boolean {
    return write(PROJECT_KEY, JSON.stringify(project));
  }

  export function saveDiagramData(id: string, data: DiagramSaveData): boolean {
    return write(diagramKey(id), JSON.stringify({
      state: data.state,
      nextId: data.nextId,
      nextStepNum: data.nextStepNum,
      viewX: data.viewX,
      viewY: data.viewY,
      viewScale: data.viewScale
    }));
  }

  /** The diagram's latest text, also when it could not be written to localStorage. */
  export function readDiagramText(id: string): string | null {
    const pending = unsaved.get(diagramKey(id));
    if (pending !== undefined) return pending;
    try { return localStorage.getItem(diagramKey(id)); } catch (e) { return null; }
  }

  export function writeDiagramText(id: string, text: string): boolean {
    return write(diagramKey(id), text);
  }

  export function loadDiagramData(id: string): StoredDiagramData | null {
    try {
      const raw = readDiagramText(id);
      if (raw) return JSON.parse(raw) as StoredDiagramData;
    } catch (e) {}
    return null;
  }

  export function deleteDiagramData(id: string): void {
    unsaved.delete(diagramKey(id));
    try { localStorage.removeItem(diagramKey(id)); } catch (e) {}
  }

  /** What Chromium / WebView2 allows one site: 10 MB at 2 bytes a character, keys and values together. */
  const STORAGE_LIMIT_CHARS = 5 * 1024 * 1024;

  /** The used share of localStorage, 0 to 1. */
  export function storageShare(): number {
    try {
      let used = 0;
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key !== null) used += key.length + (localStorage.getItem(key) || '').length;
      }
      return Math.min(1, used / STORAGE_LIMIT_CHARS);
    } catch (e) { return 0; }
  }

  /** 0 = plenty of room, 1 = remind the user to keep a file, 2 = nearly full. */
  export function storageLevel(share: number): 0 | 1 | 2 {
    return share >= 0.85 ? 2 : share >= 0.6 ? 1 : 0;
  }

  export interface StorePersistenceApi {
    saveProject(project: Project): boolean;
    saveDiagramData(id: string, data: DiagramSaveData): boolean;
    loadDiagramData(id: string): StoredDiagramData | null;
    deleteDiagramData(id: string): void;
    readDiagramText(id: string): string | null;
    writeDiagramText(id: string, text: string): boolean;
    storageShare(): number;
    storageLevel(share: number): 0 | 1 | 2;
  }

  export const api: StorePersistenceApi = {
    saveProject,
    saveDiagramData,
    loadDiagramData,
    deleteDiagramData,
    readDiagramText,
    writeDiagramText,
    storageShare,
    storageLevel
  };
}


