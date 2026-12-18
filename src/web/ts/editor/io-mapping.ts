namespace GrafcetStudioIOMapping {
  type Project = GrafcetStudioProject.Project;
  type IOMappingEntry = GrafcetStudioProject.IOMappingEntry;
  type DeviceSignal = GrafcetStudioProject.DeviceSignal;
  type UnitConfig = GrafcetStudioProject.UnitConfig;
  type ProjectVariable = GrafcetStudioProject.ProjectVariable;
  type VarEntry = GrafcetStudioVars.VarEntry;

  export interface IOMappingContext {
    project: Project;
    ensureProjectIOMapping?: () => GrafcetStudioProject.IOMapping;
    varsApi: GrafcetStudioVars.VarsApi;
    varsContext: GrafcetStudioVars.VarsContext;
  }

  export interface CandidateVariable {
    appVariable: string;
    direction: string;
    norm: string;
    /** Comment of the variable and of its signal, for the suggestion list. */
    comment: string;
  }

  /** One variable prepared for searching; built once and reused for every keystroke. */
  interface SearchItem {
    candidate: CandidateVariable;
    /** Name without separators, accents or case: "Cyl1.CmdFwd" -> "CYL1CMDFWD". */
    compact: string;
    /** Offsets in `compact` where a word of the name starts. */
    starts: number[];
    words: string[];
    /** The comment without accents or case. */
    comment: string;
  }

  export interface SearchIndex { items: SearchItem[]; }

  export interface SearchRequest {
    direction: string;
    /** What the user typed; empty lists the variables closest to the physical IO first. */
    query: string;
    deviceTag: string;
    description?: string;
    /** Variables another physical IO is already mapped to: listed after the free ones. */
    used?: { has(appVariable: string): boolean };
    limit: number;
  }

  export interface SearchResult {
    items: CandidateVariable[];
    /** Matches before `limit` was applied. */
    total: number;
  }

  export interface AddressTarget {
    get(): string;
    set(value: string): void;
  }

  function ensureIO(context: IOMappingContext): GrafcetStudioProject.IOMapping {
    if (context.ensureProjectIOMapping) return context.ensureProjectIOMapping();
    if (!context.project.ioMapping) context.project.ioMapping = { physicalIOs: [], entries: [] };
    if (!Array.isArray(context.project.ioMapping.physicalIOs)) context.project.ioMapping.physicalIOs = [];
    if (!Array.isArray(context.project.ioMapping.entries)) context.project.ioMapping.entries = [];
    return context.project.ioMapping;
  }

  export function ioNormalizeTag(value: unknown): string {
    return String(value || '').trim().toUpperCase().replace(/[-_\s]+/g, '.').replace(/\.+/g, '.');
  }

  export function ioCollectCandidateVariables(context: IOMappingContext): CandidateVariable[] {
    const out: CandidateVariable[] = [];
    const sigCache = new Map<string, DeviceSignal[]>();
    let unitSigs: DeviceSignal[] | null = null;
    context.varsApi.gvtGetEntries(context.varsContext).forEach(function(entry) {
      const variable = entry.data || {};
      const sigs = entry.source === 'unit'
        ? (unitSigs || (unitSigs = context.varsApi.gvtGetUnitSigList(context.varsContext)))
        : context.varsApi.gvtGetSigList(context.varsContext, variable as ProjectVariable, sigCache);
      const base = String((variable as ProjectVariable | UnitConfig).label || '').trim();
      const baseComment = String((variable as ProjectVariable).comment || '').trim();
      const directionalSigs = sigs.filter(function(sig) {
        return !sig.appOnly && (sig.varType === 'Input' || sig.varType === 'Output');
      });

      if (!directionalSigs.length) {
        if (base) out.push({ appVariable: base, direction: '', norm: ioNormalizeTag(base), comment: baseComment });
        return;
      }

      directionalSigs.forEach(function(sig) {
        const dir = sig.varType === 'Input' ? 'Input' : 'Output';
        const appVariable = base ? (base + '.' + sig.name) : sig.name;
        const comment = [baseComment, String(sig.comment || '').trim()].filter(Boolean).join(' · ');
        out.push({ appVariable, direction: dir, norm: ioNormalizeTag(appVariable), comment });
      });
    });
    return out;
  }

  export interface AutoMatchResult {
    entries: IOMappingEntry[];
    /** Rows that had no variable and got one now. */
    matched: number;
    /** Rows still without a variable. */
    unmatched: number;
  }

  /**
   * Maps each physical IO that has no variable yet to the variable with the same name (separators and case
   * ignored), preferring one of its direction. Rows that already have a variable (matched or mapped by hand)
   * are kept as they are. Anything less than the same name stays unmatched with no variable: codegen wires
   * whatever is stored, so a guess must never be stored.
   */
  export function ioAutoMatch(context: IOMappingContext): AutoMatchResult {
    const io = ensureIO(context);
    const byName = new Map<string, CandidateVariable[]>();
    ioCollectCandidateVariables(context).forEach(function(candidate) {
      const same = byName.get(candidate.norm);
      if (same) same.push(candidate);
      else byName.set(candidate.norm, [candidate]);
    });
    const existing = new Map<string, IOMappingEntry>();
    io.entries.forEach(function(entry) { if (entry && !existing.has(entry.physicalIOId)) existing.set(entry.physicalIOId, entry); });
    let matched = 0;
    let unmatched = 0;
    io.entries = io.physicalIOs.map(function(physical) {
      const kept = existing.get(physical.id);
      if (kept && kept.appVariable && kept.status !== 'unmatched') return kept;
      const same = byName.get(ioNormalizeTag(physical.deviceTag)) || [];
      const best = same.find(candidate => !!candidate.direction && candidate.direction === physical.direction)
        || same.find(candidate => !candidate.direction)
        || same[0];
      if (best) matched++;
      else unmatched++;
      return best
        ? { physicalIOId: physical.id, appVariable: best.appVariable, status: 'matched', matchScore: 1 }
        : { physicalIOId: physical.id, appVariable: '', status: 'unmatched', matchScore: 0 };
    });
    return { entries: io.entries, matched, unmatched };
  }

  /** ioAutoMatch, returning only the entries. */
  export function ioAutoMatchEntries(context: IOMappingContext): IOMappingEntry[] {
    return ioAutoMatch(context).entries;
  }

  // ---- Variable suggestions for mapping by hand ----------------------------------------------------------

  /** Upper case without accents, so "dong co" finds "Động cơ". */
  function fold(value: string): string {
    const upper = value.toUpperCase();
    // Plain ASCII (nearly every tag) has nothing to strip.
    return /^[\x00-\x7F]*$/.test(upper) ? upper : upper.normalize('NFD').replace(/\p{M}+/gu, '').replace(/Đ/g, 'D');
  }

  /** "bCyl01_CmdFwd" -> B, CYL, 1, CMD, FWD: split at separators, camelCase and letter/digit borders. */
  function splitWords(value: string): string[] {
    return fold(value.replace(/(\p{Ll})(?=\p{Lu})|(\p{L})(?=\p{N})|(\p{N})(?=\p{L})/gu, '$& '))
      .split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  }

  /** Same word whatever the zero padding: "01" and "1". */
  function wordKey(word: string): string {
    return word.replace(/^0+(?=\d)/, '');
  }

  export function ioBuildSearchIndex(candidates: CandidateVariable[]): SearchIndex {
    const seen = new Set<string>();
    // The same signal names and comments repeat in every variable of a struct type.
    const wordCache = new Map<string, string[]>();
    const commentCache = new Map<string, string>();
    const items: SearchItem[] = [];
    candidates.forEach(function(candidate) {
      const key = candidate.direction + '|' + candidate.appVariable;
      if (!candidate.appVariable || seen.has(key)) return;
      seen.add(key);
      const words: string[] = [];
      const starts: number[] = [];
      let compact = '';
      candidate.appVariable.split('.').forEach(function(part) {
        let partWords = wordCache.get(part);
        if (!partWords) { partWords = splitWords(part); wordCache.set(part, partWords); }
        partWords.forEach(function(word) {
          starts.push(compact.length);
          compact += word;
          words.push(wordKey(word));
        });
      });
      let comment = commentCache.get(candidate.comment);
      if (comment === undefined) { comment = fold(candidate.comment); commentCache.set(candidate.comment, comment); }
      items.push({ candidate, compact, starts, words, comment });
    });
    return { items };
  }

  /** How well a variable fits the typed words; 0 = no match. Every word must be in the name or the comment. */
  function queryScore(item: SearchItem, tokens: string[], joined: string): number {
    let inName = true;
    for (const token of tokens) {
      if (item.compact.includes(token)) continue;
      if (!item.comment.includes(token)) return 0;
      inName = false;
    }
    if (!inName) return 1;
    if (item.compact === joined) return 6;
    if (item.compact.startsWith(joined)) return 5;
    if (tokens.every(token => item.starts.some(start => item.compact.startsWith(token, start)))) return 4;
    return item.compact.includes(joined) ? 3 : 2;
  }

  /** The same word, or one shortened from the other: CY / CYL, LS / LSH. */
  function wordsAlike(a: string, b: string): boolean {
    return a === b || (a.length >= 2 && b.length >= 2 && (a.startsWith(b) || b.startsWith(a)));
  }

  /** How much a variable looks like the physical IO: words shared with its tag, then with its description. */
  function similarity(item: SearchItem, tagWords: string[], tagCompact: string, descriptionWords: string[]): number {
    let score = 0;
    if (tagCompact.length >= 3 && item.compact.length >= 3
      && (item.compact.includes(tagCompact) || tagCompact.includes(item.compact))) score += 10;
    tagWords.forEach(function(word, i) {
      if (/^\d/.test(word)) {
        // A number counts with the word before it: CY2 is Cyl2, hardly Cyl1.Cmd2.
        const before = i > 0 ? tagWords[i - 1] : '';
        if (before && item.words.some((other, j) => other === word && j > 0 && wordsAlike(item.words[j - 1], before))) score += 5;
        else if (item.words.includes(word)) score += 1;
      } else if (item.words.includes(word)) score += 2 + Math.min(word.length, 6) / 2;
      else if (item.words.some(other => wordsAlike(other, word))) score += 1.5;
    });
    descriptionWords.forEach(function(word) {
      if (item.words.includes(word) || item.comment.includes(word)) score += 0.5;
    });
    return score;
  }

  /** Variables to offer for one physical IO, best first. */
  export function ioSearchCandidates(index: SearchIndex, request: SearchRequest): SearchResult {
    const tokens = fold(request.query).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const joined = tokens.join('');
    const rawTagWords = splitWords(request.deviceTag);
    const tagWords = rawTagWords.map(wordKey);
    const tagCompact = rawTagWords.join('');
    const descriptionWords = Array.from(new Set(splitWords(request.description || ''))).filter(word => word.length >= 2);
    const hits: { item: SearchItem; match: number; used: number; similar: number; order: number }[] = [];
    index.items.forEach(function(item, order) {
      const candidate = item.candidate;
      if (candidate.direction && candidate.direction !== request.direction) return;
      const match = tokens.length ? queryScore(item, tokens, joined) : 1;
      if (!match) return;
      hits.push({
        item, match, order,
        used: request.used && request.used.has(candidate.appVariable) ? 1 : 0,
        similar: similarity(item, tagWords, tagCompact, descriptionWords)
      });
    });
    hits.sort((a, b) => b.match - a.match || a.used - b.used || b.similar - a.similar || a.order - b.order);
    return { items: hits.slice(0, request.limit).map(hit => hit.item.candidate), total: hits.length };
  }

  function findEntryByLabel(entries: VarEntry[], label: string): VarEntry | null {
    return entries.find(function(entry) { return String((entry.data as ProjectVariable | UnitConfig)?.label || '') === label; }) || null;
  }

  function setSignalAddress(context: IOMappingContext, entry: VarEntry, sig: DeviceSignal, value: string): void {
    const project = context.project;
    if (entry.source === 'unit' && project.unitConfig && project.unitConfig[entry.key]) {
      const cfg = project.unitConfig[entry.key];
      const isKnownPath = context.varsApi.UNIT_SIGNALS.some(function(unitSig) { return unitSig.path === sig.path; });
      if (isKnownPath && sig.path) context.varsApi.gvtSetUnitAddr(cfg, sig.path, value);
      else {
        if (!cfg.signalAddresses) cfg.signalAddresses = {};
        cfg.signalAddresses[sig.name || sig.id] = value;
      }
    } else if ((entry.source === 'imported' || entry.source === 'user') && project.variables && entry.bucket) {
      const list = project.variables[entry.bucket] as ProjectVariable[] | undefined;
      const rec = list && list[entry.key as number];
      if (!rec) return;
      if (!rec.signalAddresses) rec.signalAddresses = {};
      rec.signalAddresses[sig.name || sig.id] = value;
    } else if (entry.source === 'excel' && project.excelVars) {
      const rec = project.excelVars[entry.key as number];
      if (!rec) return;
      if (!rec.signalAddresses) rec.signalAddresses = {};
      rec.signalAddresses[sig.name || sig.id] = value;
    }
  }

  export function ioResolveVariableAddressTarget(context: IOMappingContext, appVariable: string): AddressTarget | null {
    const label = String(appVariable || '').split('.')[0];
    if (!label) return null;
    return resolveAddressTarget(context, findEntryByLabel(context.varsApi.gvtGetEntries(context.varsContext), label), appVariable, undefined);
  }

  /**
   * Resolver for many lookups against the same variable list (e.g. one table render):
   * indexes entries by label and expands each struct type once.
   */
  export function ioCreateAddressResolver(context: IOMappingContext): (appVariable: string) => AddressTarget | null {
    const byLabel = new Map<string, VarEntry>();
    context.varsApi.gvtGetEntries(context.varsContext).forEach(function(entry) {
      const label = String((entry.data as ProjectVariable | UnitConfig)?.label || '');
      if (!byLabel.has(label)) byLabel.set(label, entry); // first match wins, as in findEntryByLabel
    });
    const sigCache = new Map<string, DeviceSignal[]>();
    return function(appVariable: string) {
      const label = String(appVariable || '').split('.')[0];
      if (!label) return null;
      return resolveAddressTarget(context, byLabel.get(label) || null, appVariable, sigCache);
    };
  }

  function resolveAddressTarget(context: IOMappingContext, entry: VarEntry | null, appVariable: string, sigCache: Map<string, DeviceSignal[]> | undefined): AddressTarget | null {
    if (!entry) return null;
    const sigName = String(appVariable || '').split('.').slice(1).join('.');
    const variable = entry.data || {};
    if (!sigName) {
      return {
        get: function() { return (variable as ProjectVariable).address || ''; },
        set: function(value) { (variable as ProjectVariable).address = value; }
      };
    }
    const sigList = entry.source === 'unit'
      ? context.varsApi.gvtGetUnitSigList(context.varsContext)
      : context.varsApi.gvtGetSigList(context.varsContext, variable as ProjectVariable, sigCache);
    const sig = sigList.find(function(item) { return item.name === sigName; });
    if (!sig) return null;
    return {
      get: function() {
        return entry.source === 'unit'
          ? context.varsApi.gvtGetUnitAddr(variable as UnitConfig, sig.path || sig.id)
          : context.varsApi.gvtGetExcelSignalAddress(variable as ProjectVariable, sig);
      },
      set: function(value) { setSignalAddress(context, entry, sig, value); }
    };
  }

  export function ioSetEntryMapped(context: IOMappingContext, physicalIOId: string, appVariable: string): IOMappingEntry | null {
    const io = ensureIO(context);
    const physical = (io.physicalIOs || []).find(function(item) { return item.id === physicalIOId; });
    if (!physical) return null;
    let entry = (io.entries || []).find(function(item) { return item.physicalIOId === physicalIOId; });
    if (!entry) {
      entry = { physicalIOId, appVariable: '', status: 'unmatched', matchScore: 0 };
      io.entries.push(entry);
    }
    entry.appVariable = appVariable || '';
    entry.status = entry.appVariable ? 'mapped' : 'unmatched';
    entry.matchScore = entry.appVariable ? 1 : 0;
    return entry;
  }

  export function ioUnmapEntry(context: IOMappingContext, physicalIOId: string): IOMappingEntry | null {
    const io = ensureIO(context);
    const entry = (io.entries || []).find(function(item) { return item.physicalIOId === physicalIOId; });
    if (!entry) return null;
    entry.appVariable = '';
    entry.status = 'unmatched';
    entry.matchScore = 0;
    return entry;
  }

  export interface IOMappingApi {
    ioNormalizeTag(value: unknown): string;
    ioCollectCandidateVariables(context: IOMappingContext): CandidateVariable[];
    ioAutoMatchEntries(context: IOMappingContext): IOMappingEntry[];
    ioAutoMatch(context: IOMappingContext): AutoMatchResult;
    ioBuildSearchIndex(candidates: CandidateVariable[]): SearchIndex;
    ioSearchCandidates(index: SearchIndex, request: SearchRequest): SearchResult;
    ioResolveVariableAddressTarget(context: IOMappingContext, appVariable: string): AddressTarget | null;
    ioCreateAddressResolver(context: IOMappingContext): (appVariable: string) => AddressTarget | null;
    ioSetEntryMapped(context: IOMappingContext, physicalIOId: string, appVariable: string): IOMappingEntry | null;
    ioUnmapEntry(context: IOMappingContext, physicalIOId: string): IOMappingEntry | null;
  }

  export const api: IOMappingApi = {
    ioNormalizeTag,
    ioCollectCandidateVariables,
    ioAutoMatchEntries,
    ioAutoMatch,
    ioBuildSearchIndex,
    ioSearchCandidates,
    ioResolveVariableAddressTarget,
    ioCreateAddressResolver,
    ioSetEntryMapped,
    ioUnmapEntry
  };
}

GrafcetStudioInterop.registerBridge('ioMapping', GrafcetStudioIOMapping.api);



