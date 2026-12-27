"use strict";

// Pictures of the monitoring screens (docs/DESIGN_MONITOR_SCREEN.md, sections 3 and 5). The project lives in
// localStorage (about 5 MB), so it holds only the id of a picture; the picture itself is in IndexedDB, and is put
// into the file by Export. The id is made from the content: the same picture is kept once, and another one can never
// take its place. This file reads picture files, keeps them, and moves them to and from project files.
namespace GrafcetStudioMonitorPictures {
  export interface Picture {
    id: string;
    /** Name of the file it came from. */
    name: string;
    type: string;
    width: number;
    height: number;
    data: Uint8Array;
    /** When a project here last had it, for sweep(). */
    used: number;
  }
  /** A picture inside a project file: data in base64. */
  export interface FilePicture { id: string; name: string; type: string; width: number; height: number; data: string; }

  export interface Store {
    get(id: string): Promise<Picture | undefined>;
    /** Keeps the one already there when the id is known. */
    add(picture: Picture): Promise<void>;
  }

  const DAY = 24 * 3600 * 1000;
  /** A picture that no screen shows is kept this long: undo, an undone import or a second window may still want it. */
  const KEEP = 30 * DAY;
  const SVG = 'image/svg+xml';
  const MB = 1024 * 1024;
  const MAX_SVG = 5 * MB, MAX_FILE = 30 * MB, MAX_PIXELS = 100e6;
  /** A larger bitmap is made smaller: the frame is 1280 wide, so this stays sharp when zoomed in. */
  const MAX_SIDE = 2560, MAX_KEPT = 2 * MB;

  // ---- IndexedDB -------------------------------------------------------------------------------------------

  let opened: Promise<IDBDatabase> | null = null;

  function open(): Promise<IDBDatabase> {
    if (!opened) {
      opened = new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('gf2-pictures', 1);
        request.onupgradeneeded = () => { request.result.createObjectStore('pictures', { keyPath: 'id' }).createIndex('used', 'used'); };
        request.onsuccess = () => { request.result.onclose = () => { opened = null; }; resolve(request.result); };
        request.onerror = () => reject(request.error);
      });
      opened.catch(() => { opened = null; });
    }
    return opened;
  }

  /** Runs `work` in one transaction; resolves once it is safely written. */
  async function transaction(mode: IDBTransactionMode, work: (pictures: IDBObjectStore) => void): Promise<void> {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction('pictures', mode);
      t.oncomplete = () => resolve();
      t.onabort = t.onerror = () => reject(t.error);
      work(t.objectStore('pictures'));
    });
  }

  let store: Store = {
    async get(id) {
      let found: Picture | undefined;
      await transaction('readonly', pictures => { const r = pictures.get(id); r.onsuccess = () => { found = r.result as Picture | undefined; }; });
      return found;
    },
    add(picture) {
      return transaction('readwrite', pictures => {
        const r = pictures.get(picture.id);
        r.onsuccess = () => { pictures.put(r.result ? { ...r.result, used: picture.used } : picture); };
      });
    }
  };
  /** For tests. */
  export function useStore(other: Store): void { store = other; shown.clear(); }

  /**
   * At the start of the app only, when no undo is left: drops pictures not used for a long time. `projectText`: the
   * project as saved. Only those not marked today are looked at, by the index, so no picture is read for nothing.
   */
  export async function sweep(projectText: string | null, now = Date.now()): Promise<void> {
    if (!projectText) return;
    await transaction('readwrite', pictures => {
      const cursor = pictures.index('used').openKeyCursor(IDBKeyRange.upperBound(now - DAY));
      cursor.onsuccess = () => {
        const at = cursor.result;
        if (!at) return;
        const id = String(at.primaryKey);
        if (projectText.indexOf(id) >= 0) { const r = pictures.get(id); r.onsuccess = () => { pictures.put({ ...r.result, used: now }); }; }
        else if (Number(at.key) < now - KEEP) pictures.delete(id);
        at.continue();
      };
    });
  }

  // ---- For drawing -----------------------------------------------------------------------------------------

  export interface View { state: 'loading' | 'ready' | 'missing'; url: string; name: string; type: string; }
  const shown = new Map<string, View>();
  const nothing = (state: 'loading' | 'missing'): View => ({ state, url: '', name: '', type: '' });

  /** What to draw for an id now. The first time it is still loading: `arrived` is called when that is over. */
  export function view(id: string, arrived: (id: string) => void): View {
    const known = shown.get(id);
    if (known) return known;
    const loading = nothing('loading');
    shown.set(id, loading);
    store.get(id).catch(err => { console.warn('[monitor] picture ' + id, err); return undefined; }).then(picture => {
      // Added meanwhile: that one counts.
      if (shown.get(id) !== loading) return;
      // The URL stays for as long as the app runs: undo can bring the picture back.
      shown.set(id, picture ? { state: 'ready', url: URL.createObjectURL(new Blob([picture.data as BlobPart], { type: picture.type })), name: picture.name, type: picture.type } : nothing('missing'));
      arrived(id);
    });
    return loading;
  }

  async function keep(picture: Picture): Promise<void> {
    await store.add(picture);
    if (shown.get(picture.id)?.state !== 'ready') shown.delete(picture.id);
  }

  // ---- Project files ---------------------------------------------------------------------------------------

  /** Ids of the pictures on these screens, each once. */
  export function idsOn(screens: GrafcetStudioProject.MonitorScreen[]): string[] {
    const ids = new Set<string>();
    screens.forEach(s => s.items.forEach(i => { if (i.type === 'picture' && i.props.image) ids.add(String(i.props.image)); }));
    return Array.from(ids);
  }

  function toBase64(data: Uint8Array): string {
    let text = '';
    for (let at = 0; at < data.length; at += 0x8000) text += String.fromCharCode(...data.subarray(at, at + 0x8000));
    return btoa(text);
  }
  function fromBase64(text: string): Uint8Array {
    const raw = atob(text), data = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
    return data;
  }

  /** Pictures to put into the file; `missing` = how many are not there any more. */
  export async function forFile(ids: string[]): Promise<{ pictures: FilePicture[]; missing: number }> {
    const pictures: FilePicture[] = [];
    for (const id of ids) {
      const p = await store.get(id).catch(() => undefined);
      if (p) pictures.push({ id: p.id, name: p.name, type: p.type, width: p.width, height: p.height, data: toBase64(p.data) });
    }
    return { pictures, missing: ids.length - pictures.length };
  }

  /**
   * Keeps the pictures of a file. Each gets the id of its content, whatever the file says, so none here is replaced;
   * `ids` maps the id in the file to that one. `failed`: pictures that are broken or could not be saved.
   */
  export async function fromFile(raw: unknown, now = Date.now()): Promise<{ ids: Map<string, string>; failed: number }> {
    const ids = new Map<string, string>();
    let failed = 0;
    for (const p of (Array.isArray(raw) ? raw : []) as Partial<FilePicture>[]) {
      try {
        const data = fromBase64(String(p.data)), type = typeOf(data);
        if (!type) throw new Error('not a picture');
        const id = await idOf(data);
        await keep({ id, name: String(p.name || ''), type, width: Number(p.width) || 0, height: Number(p.height) || 0, data, used: now });
        ids.set(String(p.id), id);
      } catch (err) { console.warn('[monitor] picture of the file', err); failed++; }
    }
    return { ids, failed };
  }

  /** Screens of a file, with the ids its pictures have here. */
  export function renamed(screens: GrafcetStudioProject.MonitorScreen[], ids: Map<string, string>): GrafcetStudioProject.MonitorScreen[] {
    return screens.map(s => ({ ...s, items: s.items.map(i => {
      const id = i.type === 'picture' ? ids.get(String(i.props.image)) : undefined;
      return id ? { ...i, props: { ...i.props, image: id } } : i;
    }) }));
  }

  // ---- Reading a picture file ------------------------------------------------------------------------------

  export async function idOf(data: Uint8Array): Promise<string> {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource));
    return 'pic-' + Array.from(hash.subarray(0, 16)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  /** By the content, not the name of the file; '' = not a picture the app takes. */
  export function typeOf(data: Uint8Array): string {
    const starts = (at: number, ...bytes: number[]): boolean => bytes.every((b, i) => data[at + i] === b);
    if (starts(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
    if (starts(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
    if (starts(0, 0x52, 0x49, 0x46, 0x46) && starts(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
    return data.length <= MAX_FILE && /<(\w+:)?svg[\s>]/i.test(textOf(data)) ? SVG : '';
  }

  /** False for a bitmap that was cut off: browsers would show the part that is there. */
  export function isWhole(type: string, data: Uint8Array): boolean {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (type === 'image/webp') return data.length >= view.getUint32(4, true) + 8;
    if (type === 'image/png') {
      // Chunks: length, name, data, checksum; the last one is IEND.
      for (let at = 8; at + 12 <= data.length; at += view.getUint32(at) + 12) if (view.getUint32(at + 4) === 0x49454e44) return true;
      return false;
    }
    if (type !== 'image/jpeg') return true;
    // The end mark (FF D9) comes after the start of the last scan (FF DA); a preview inside has both of its own before.
    for (let at = data.length - 2; at > 0; at--) if (data[at] === 0xff && (data[at + 1] === 0xd9 || data[at + 1] === 0xda)) return data[at + 1] === 0xd9;
    return false;
  }

  /** Text of an XML file in the encoding it names. */
  function textOf(data: Uint8Array): string {
    const wide = data[0] === 0xff && data[1] === 0xfe ? 'utf-16le' : data[0] === 0xfe && data[1] === 0xff ? 'utf-16be' : '';
    const named = /^[^>]*encoding=["']([\w-]+)["']/.exec(String.fromCharCode(...data.subarray(0, 200)));
    try { return new TextDecoder(wide || (named ? named[1] : 'utf-8')).decode(data); } catch { return new TextDecoder().decode(data); }
  }

  const UNITS: Record<string, number> = { '': 1, px: 1, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, pt: 4 / 3, pc: 16 };

  /** The part of the drawing to show: its viewBox, else made from its size. Without either, 300 x 150 as browsers do. */
  export function viewBoxOf(viewBox: string | null, width: string | null, height: string | null): number[] {
    const box = (viewBox || '').trim().split(/[\s,]+/).map(Number);
    if (box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0) return box;
    const length = (text: string | null): number => {
      const m = /^\s*([\d.]+(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i.exec(text || '');
      return m ? Number(m[1]) * (UNITS[m[2].toLowerCase()] || 0) : 0;
    };
    return [0, 0, length(width) || 300, length(height) || 150];
  }

  /** The SVG made ready to be scaled: always a viewBox, and a size in the same proportion. Throws when it is broken. */
  function readySvg(text: string): { data: Uint8Array; width: number; height: number } {
    const parse = (source: string): Element => new DOMParser().parseFromString(source, SVG).documentElement;
    let root = parse(text);
    // Written by hand, without the namespace: browsers would not draw it.
    if (root.localName === 'svg' && !root.namespaceURI) root = parse(text.replace(/<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"'));
    if (root.localName !== 'svg' || root.querySelector('parsererror')) throw new Error('broken SVG');
    const box = viewBoxOf(root.getAttribute('viewBox'), root.getAttribute('width'), root.getAttribute('height'));
    const k = 1600 / Math.max(box[2], box[3]), width = Math.max(1, box[2] * k), height = Math.max(1, box[3] * k);
    root.setAttribute('viewBox', box.join(' '));
    root.setAttribute('width', String(width));
    root.setAttribute('height', String(height));
    // They never run in an <image>; the file handed on by Export should not carry them either.
    root.querySelectorAll('script').forEach(e => e.remove());
    return { data: new TextEncoder().encode(new XMLSerializer().serializeToString(root)), width, height };
  }

  function canvasOf(image: HTMLImageElement, side: number): HTMLCanvasElement {
    const k = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight)), canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * k));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * k));
    canvas.getContext('2d', { willReadFrequently: true })!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  /** Dark lines on nothing or on white, which would hardly be seen on the dark screen. `pixels`: RGBA. Null = nothing is drawn at all. */
  export function isDarkDrawing(pixels: ArrayLike<number>): boolean | null {
    let drawn = 0, light = 0, all = 0;
    for (let i = 0; i < pixels.length; i += 16) {
      all++;
      if (pixels[i + 3] > 60) { drawn++; light += (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3; }
    }
    if (!drawn) return null;
    return drawn / all < 0.6 ? light / drawn < 110 : light / drawn > 215;
  }

  const megabytes = (bytes: number): string => (bytes / MB).toFixed(1).replace('.', ',') + ' MB';

  /** Reads and keeps a file. Throws an Error with a text for the user when it cannot be used; nothing is kept then. */
  export async function take(file: File): Promise<{ picture: Picture; dark: boolean; note: string }> {
    if (/\.(dwg|dxf)$/i.test(file.name)) throw new Error('App chưa đọc được DWG/DXF. Hãy xuất bản vẽ ra SVG trong phần mềm CAD rồi chọn file SVG đó.');
    const tooLarge = (limit: number, hint: string): Error => new Error(`File ${megabytes(file.size)} là quá lớn, tối đa ${limit / MB} MB. ${hint}`);
    if (file.size > MAX_FILE) throw tooLarge(MAX_FILE, 'Hãy giảm kích thước ảnh rồi chọn lại.');
    const broken = new Error(`File "${file.name}" bị hỏng hoặc không đúng định dạng. Hãy xuất lại SVG hoặc PNG.`);
    let data = new Uint8Array(await file.arrayBuffer().catch(() => { throw new Error(`Không mở được file "${file.name}". File có thể đã bị dời, xoá hoặc đang bị khoá.`); })), type = typeOf(data), note = '';
    if (!type) throw /\.(svg|png|jpe?g|webp)$/i.test(file.name) ? broken : new Error('App chỉ nhận ảnh SVG, PNG, JPG hoặc WebP.');
    if (!isWhole(type, data)) throw broken;
    if (type === SVG) {
      if (file.size > MAX_SVG) throw tooLarge(MAX_SVG, 'Hãy bỏ bớt lớp không cần trong bản vẽ, hoặc xuất ra PNG.');
      try { data = readySvg(textOf(data)).data as typeof data; } catch { throw broken; }
    }
    const image = new Image();
    // An SVG as a data URL: from a blob one, drawings with embedded HTML text (draw.io) may not be read back.
    const url = type === SVG ? 'data:' + SVG + ';base64,' + toBase64(data) : URL.createObjectURL(new Blob([data], { type }));
    try {
      await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = reject; image.src = url; }).catch(() => { throw broken; });
      if (image.naturalWidth * image.naturalHeight > MAX_PIXELS) throw new Error(`Ảnh ${image.naturalWidth} × ${image.naturalHeight} điểm là quá lớn. Hãy thu nhỏ rồi chọn lại.`);
      await image.decode().catch(() => { throw broken; });
      let { naturalWidth: width, naturalHeight: height } = image;
      const small = canvasOf(image, 1000);
      let dark: boolean | null = false;
      try { dark = isDarkDrawing(small.getContext('2d')!.getImageData(0, 0, small.width, small.height).data); } catch (err) { console.warn('[monitor] colours of the picture', err); }
      if (dark === null) note = 'Ảnh này không có nét nào nhìn thấy được.';
      if (type !== SVG && (Math.max(width, height) > MAX_SIDE || data.length > MAX_KEPT)) {
        const canvas = canvasOf(image, MAX_SIDE), blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.9));
        if (!blob) throw broken;
        if (Math.max(width, height) > MAX_SIDE) note = note || `Ảnh lớn nên đã thu nhỏ còn ${canvas.width} × ${canvas.height} điểm.`;
        data = new Uint8Array(await blob.arrayBuffer());
        type = blob.type; width = canvas.width; height = canvas.height;
      }
      const picture: Picture = { id: await idOf(data), name: file.name, type, width, height, data, used: Date.now() };
      await keep(picture).catch(err => { console.error(err); throw new Error('Không lưu được ảnh vào máy này. Hãy kiểm tra dung lượng ổ đĩa rồi thử lại.'); });
      return { picture, dark: !!dark, note };
    } finally { if (type !== SVG) URL.revokeObjectURL(url); }
  }
}

// The project text is read right away, before anything can change it.
if (typeof indexedDB !== 'undefined') {
  GrafcetStudioMonitorPictures.sweep(localStorage.getItem('gf2-project')).catch(err => console.warn('[monitor] old pictures', err));
}
