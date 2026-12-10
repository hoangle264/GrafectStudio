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
      const directionalSigs = sigs.filter(function(sig) {
        return !sig.appOnly && (sig.varType === 'Input' || sig.varType === 'Output');
      });

      if (!directionalSigs.length) {
        if (base) out.push({ appVariable: base, direction: '', norm: ioNormalizeTag(base) });
        return;
      }

      directionalSigs.forEach(function(sig) {
        const dir = sig.varType === 'Input' ? 'Input' : 'Output';
        const appVariable = base ? (base + '.' + sig.name) : sig.name;
        out.push({ appVariable, direction: dir, norm: ioNormalizeTag(appVariable) });
      });
    });
    return out;
  }

  export function ioAutoMatchEntries(context: IOMappingContext): IOMappingEntry[] {
    const io = ensureIO(context);
    const candidates = ioCollectCandidateVariables(context);
    io.entries = io.physicalIOs.map(function(physical) {
      const norm = ioNormalizeTag(physical.deviceTag);
      let best: IOMappingEntry | null = null;
      let bestScore = -1;
      candidates.forEach(function(candidate) {
        const score = candidate.norm === norm ? 1 : (candidate.norm.endsWith(norm) || norm.endsWith(candidate.norm) ? 0.7 : 0);
        const dirMatch = candidate.direction ? (candidate.direction === physical.direction ? 0.2 : 0) : 0.1;
        const effectiveScore = score + dirMatch;
        if (effectiveScore > bestScore) {
          bestScore = effectiveScore;
          best = { physicalIOId: physical.id, appVariable: candidate.appVariable, status: score >= 1 ? 'matched' : 'unmatched', matchScore: score };
        }
      });
      if (!best || bestScore <= 0) return { physicalIOId: physical.id, appVariable: '', status: 'unmatched', matchScore: 0 };
      return best;
    });
    return io.entries;
  }
  export function ioBuildCandidateOptions(context: IOMappingContext, direction: string): string[] {
    return ioFilterCandidateOptions(ioCollectCandidateVariables(context), direction);
  }

  /** Variable names offered for a physical IO of `direction`; collect candidates once and filter per direction. */
  export function ioFilterCandidateOptions(candidates: CandidateVariable[], direction: string): string[] {
    const seen = new Set<string>();
    return candidates
      .filter(function(candidate) { return !candidate.direction || candidate.direction === direction; })
      .map(function(candidate) { return candidate.appVariable; })
      .filter(function(appVariable) {
        if (!appVariable || seen.has(appVariable)) return false;
        seen.add(appVariable);
        return true;
      });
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
    ioBuildCandidateOptions(context: IOMappingContext, direction: string): string[];
    ioFilterCandidateOptions(candidates: CandidateVariable[], direction: string): string[];
    ioResolveVariableAddressTarget(context: IOMappingContext, appVariable: string): AddressTarget | null;
    ioCreateAddressResolver(context: IOMappingContext): (appVariable: string) => AddressTarget | null;
    ioSetEntryMapped(context: IOMappingContext, physicalIOId: string, appVariable: string): IOMappingEntry | null;
    ioUnmapEntry(context: IOMappingContext, physicalIOId: string): IOMappingEntry | null;
  }

  export const api: IOMappingApi = {
    ioNormalizeTag,
    ioCollectCandidateVariables,
    ioAutoMatchEntries,
    ioBuildCandidateOptions,
    ioFilterCandidateOptions,
    ioResolveVariableAddressTarget,
    ioCreateAddressResolver,
    ioSetEntryMapped,
    ioUnmapEntry
  };
}

GrafcetStudioInterop.registerBridge('ioMapping', GrafcetStudioIOMapping.api);



