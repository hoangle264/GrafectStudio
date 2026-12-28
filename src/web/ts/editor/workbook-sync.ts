// Excel variable workbook → project (docs/DESIGN_EXCEL_SOURCE_OF_TRUTH.md, phase 2).
// Pure logic, no DOM: the C# host reads and checks the workbook; this compares it with the project,
// finds where items about to disappear are still used, and applies the rows the user selected.
// The workbook is the source of truth: managed items missing from it show up as removals.
namespace GrafcetStudioWorkbookSync {
  type Project = GrafcetStudioProject.Project;
  type DeviceType = GrafcetStudioProject.DeviceType;
  type DeviceSignal = GrafcetStudioProject.DeviceSignal;
  type ProjectVariable = GrafcetStudioProject.ProjectVariable;
  type PhysicalIO = GrafcetStudioProject.PhysicalIO;
  type UnitConfig = GrafcetStudioProject.UnitConfig;
  type StoredDiagramData = GrafcetStudioProject.StoredDiagramData;

  // ---- Model sent by the host (C# VariableWorkbook, camelCase) -------------------------------------

  export interface WorkbookMeta { formatVersion: string; projectName: string; platform: string; updatedBy: string; updatedAt: string; }
  export interface WorkbookSignal { name: string; dataType: string; varType: string; comment: string; row: number; }
  export interface WorkbookStruct { name: string; signals: WorkbookSignal[]; }
  export interface WorkbookVariable {
    label: string; dataType: string; isStruct: boolean; address: string; comment: string;
    signalAddresses: Record<string, string>; row: number;
  }
  export interface WorkbookPhysicalIO { deviceTag: string; plcAddress: string; direction: string; description: string; row: number; }
  /** A Flows row: flow variable `code` drives diagram `diagram` (the code itself when the Diagram cell is blank). */
  export interface WorkbookFlowLink { code: string; diagram: string; row: number; }
  /** A Points row: a point of a servo axis, for the monitoring screens. */
  export interface WorkbookConstant extends GrafcetStudioProject.Constant { row: number; }
  export interface WorkbookPoint extends GrafcetStudioProject.ServoPoint { row: number; }
  export interface Workbook {
    meta: WorkbookMeta; structs: WorkbookStruct[]; variables: WorkbookVariable[]; physicalIOs: WorkbookPhysicalIO[];
    /** Read only; absent in a model built by the app for export. */
    flowLinks?: WorkbookFlowLink[];
    /** Step members (ActiveWord, CompleteWord, StepNo) the declared struct Flow lacks; Sync offers to add them to the file. */
    missingFlowStepMembers?: string[];
    /** Every sheet read as a struct sheet, with the leaf columns it lacks. Read only. */
    structSheets?: WorkbookStructSheet[];
    /** Structs that can be a variable type but have no sheet yet; Sync offers to add them to the file. Read only. */
    structsWithoutSheet?: string[];
    /** Rows of the optional Points sheet. */
    points?: WorkbookPoint[];
    /** Rows of the optional Constants sheet. */
    constants?: WorkbookConstant[];
    /** The file has no Constants sheet yet; Sync offers to add it. Read only. */
    noConstantsSheet?: boolean;
  }
  /** A struct sheet as read: `struct` is the StructData struct (the sheet name for a type StructData lacks). */
  export interface WorkbookStructSheet { struct: string; sheet: string; missingColumns: string[]; }
  /** blocking: the file could not be read. Otherwise a warning: the row was read as the message says. */
  export interface WorkbookIssue { sheet: string; row: number; message: string; text: string; blocking?: boolean; }
  export interface WorkbookMessage {
    requestId: string; path: string; ok: boolean; cancelled: boolean;
    workbook: Workbook | null; issues: WorkbookIssue[];
    /** SHA-256 of the bytes the host read. */
    hash?: string;
  }

  // ---- Diff -------------------------------------------------------------------------------------------

  export type Section = 'struct' | 'variable' | 'io' | 'flow' | 'point' | 'constant';
  export type ChangeKind = 'add' | 'change' | 'remove';

  export interface DiffRow {
    /** Stable key for selection: section + ':' + lower-cased name. */
    id: string;
    section: Section;
    kind: ChangeKind;
    name: string;
    /** What differs, one line each. */
    details: string[];
    /** Places that still use something this row takes away. */
    usages: string[];
  }

  export interface SyncContext {
    project: Project;
    loadDiagram(id: string): StoredDiagramData | null;
    /** Unit Station signals with their unitConfig path (GrafcetStudioVars.UNIT_SIGNALS). */
    unitSignals: DeviceSignal[];
    /** Signals the app falls back to for a "Cylinder" variable when no such struct exists (GrafcetStudioVars.CYL_SIGNALS). */
    cylinderSignals?: DeviceSignal[];
  }

  export interface ApplyResult {
    ok: boolean;
    errors: string[];
    /** Ids of physical IOs created by this apply (so the caller can auto-match only those). */
    addedPhysicalIOIds: string[];
  }

  const PRIMITIVES = ['Bool', 'Int', 'DInt', 'UInt', 'UDInt', 'Real', 'LReal', 'Word', 'DWord', 'Byte', 'String', 'Time'];

  const lower = (value: unknown): string => String(value == null ? '' : value).toLowerCase();
  const text = (value: unknown): string => String(value == null ? '' : value);
  const isPrimitive = (type: string): boolean => PRIMITIVES.some(p => p.toLowerCase() === lower(type));
  /** Basic types match without case (old data has "BOOL"); struct names are looked up exactly by the app. */
  const sameType = (a: unknown, b: unknown): boolean =>
    isPrimitive(text(a)) && isPrimitive(text(b)) ? lower(a) === lower(b) : text(a) === text(b);

  // ---- Project side -----------------------------------------------------------------------------------

  /** Where a managed global variable lives in the project. */
  type VariableRef =
    | { kind: 'bucket'; list: ProjectVariable[]; item: ProjectVariable }
    | { kind: 'unit'; key: string };

  interface ManagedVariable {
    label: string;
    format: string;
    address: string;
    comment: string;
    signalAddresses: Record<string, string>;
    ref: VariableRef;
  }

  function ensureVariables(project: Project): GrafcetStudioProject.ProjectVariables {
    if (!project.variables || Array.isArray(project.variables)) project.variables = { imported: [], user: [] };
    if (!Array.isArray(project.variables.imported)) project.variables.imported = [];
    if (!Array.isArray(project.variables.user)) project.variables.user = [];
    if (!Array.isArray(project.excelVars)) project.excelVars = [];
    return project.variables;
  }

  function ensureIO(project: Project): GrafcetStudioProject.IOMapping {
    if (!project.ioMapping || typeof project.ioMapping !== 'object') project.ioMapping = { physicalIOs: [], entries: [] };
    if (!Array.isArray(project.ioMapping.physicalIOs)) project.ioMapping.physicalIOs = [];
    if (!Array.isArray(project.ioMapping.entries)) project.ioMapping.entries = [];
    return project.ioMapping;
  }

  /** Variables the workbook owns: every global variable except old SymbolicBlock ones (never in Excel). */
  function isManaged(variable: ProjectVariable | null | undefined): variable is ProjectVariable {
    return !!variable && !!variable.label
      && variable.declarationMode !== 'SymbolicBlock';
  }

  function unitAddress(cfg: UnitConfig, path: string): string {
    if (cfg.signalAddresses && Object.prototype.hasOwnProperty.call(cfg.signalAddresses, path)) return text(cfg.signalAddresses[path]);
    const value = path.split('.').reduce<unknown>(function(current, part) {
      return current && typeof current === 'object' ? (current as Record<string, unknown>)[part] : undefined;
    }, cfg);
    return value == null ? '' : text(value);
  }

  function managedVariables(ctx: SyncContext, project: Project): ManagedVariable[] {
    const vars = ensureVariables(project);
    const out: ManagedVariable[] = [];
    [vars.imported, vars.user, project.excelVars].forEach(function(list) {
      list.forEach(function(item) {
        if (!isManaged(item)) return;
        out.push({
          label: item.label, format: text(item.format || item.dataType), address: text(item.address),
          comment: text(item.comment), signalAddresses: Object.assign({}, item.signalAddresses || {}),
          ref: { kind: 'bucket', list, item }
        });
      });
    });
    Object.keys(project.unitConfig || {}).forEach(function(key) {
      const cfg = project.unitConfig[key];
      if (!cfg) return;
      const signalAddresses: Record<string, string> = {};
      ctx.unitSignals.forEach(function(sig) {
        const name = sig.name || sig.id;
        signalAddresses[name] = unitAddress(cfg, sig.path || name);
      });
      out.push({ label: cfg.label || key, format: 'Unit Station', address: '', comment: '', signalAddresses, ref: { kind: 'unit', key } });
    });
    return out;
  }

  // ---- Usage scan -------------------------------------------------------------------------------------

  interface UsageSource { where: string; text: string; }
  interface LocalVariable { where: string; format: string; }

  export interface UsageIndex {
    sources: UsageSource[];
    localVariables: LocalVariable[];
  }

  /** Every place a global name can be written: step actions, transition conditions and IO mapping. */
  export function buildUsageIndex(ctx: SyncContext): UsageIndex {
    const sources: UsageSource[] = [];
    const localVariables: LocalVariable[] = [];
    (ctx.project.diagrams || []).forEach(function(diagram) {
      if (!diagram) return;
      const data = ctx.loadDiagram(diagram.id);
      const state = data && data.state;
      if (!state) return;
      const flow = diagram.name || diagram.id;
      (state.steps || []).forEach(function(step) {
        const stepName = step.number != null ? 'step ' + step.number : (step.label || step.id);
        (step.actions || []).forEach(function(action) {
          if (!action) return;
          const parts = [action.variable, action.value, action.sensorRef, action.complete && action.complete.sensor].filter(Boolean);
          if (parts.length) sources.push({ where: flow + ' › ' + stepName, text: parts.join(' ') });
        });
      });
      (state.transitions || []).forEach(function(transition) {
        if (transition && transition.condition) sources.push({ where: flow + ' › transition ' + (transition.label || transition.id), text: transition.condition });
      });
      (state.variables || []).forEach(function(local) {
        if (local && local.format) localVariables.push({ where: flow + ' › local variable ' + local.label, format: local.format });
      });
    });
    const io = ensureIO(ctx.project);
    const tagById = new Map(io.physicalIOs.map(p => [p.id, p.deviceTag] as [string, string]));
    io.entries.forEach(function(entry) {
      if (entry && entry.appVariable) sources.push({ where: 'IO Mapping › ' + (tagById.get(entry.physicalIOId) || entry.physicalIOId), text: entry.appVariable });
    });
    return { sources, localVariables };
  }

  function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** Places that name `name` (a variable or "Variable.Signal.Path") as a whole identifier, case ignored. */
  export function findUsages(index: UsageIndex, name: string): string[] {
    if (!name) return [];
    const pattern = new RegExp('(^|[^\\p{L}\\p{N}_@#.])' + escapeRegex(name) + '(?![\\p{L}\\p{N}_@#])', 'iu');
    const out: string[] = [];
    index.sources.forEach(function(source) {
      if (pattern.test(source.text) && out.indexOf(source.where) < 0) out.push(source.where);
    });
    return out;
  }

  // ---- Diff -------------------------------------------------------------------------------------------

  /** StructData VarType of an app-only member (WorkbookFormat.AppVarType). */
  const APP_VAR_TYPE = 'App';

  /** The VarType a project signal has in the workbook: App for an app-only member. */
  function projectVarType(sig: DeviceSignal): string {
    return sig.appOnly ? APP_VAR_TYPE : text(sig.varType);
  }

  function signalLine(sig: WorkbookSignal): string {
    return sig.name + ' (' + sig.dataType + ', ' + sig.varType + ')';
  }

  function diffStruct(current: DeviceType, next: WorkbookStruct): string[] {
    const details: string[] = [];
    if (current.name !== next.name) details.push('name: ' + current.name + ' → ' + next.name);
    const oldSignals = current.signals || [];
    const oldByName = new Map(oldSignals.map(s => [lower(s.name || s.id), s] as [string, DeviceSignal]));
    const newNames = new Set(next.signals.map(s => lower(s.name)));
    next.signals.forEach(function(sig) {
      const old = oldByName.get(lower(sig.name));
      if (!old) { details.push('+ ' + signalLine(sig)); return; }
      if (!sameType(old.dataType, sig.dataType)) details.push(sig.name + ': ' + (old.dataType || '?') + ' → ' + sig.dataType);
      if (projectVarType(old) !== sig.varType) details.push(sig.name + ': ' + (projectVarType(old) || '(none)') + ' → ' + sig.varType);
      if (text(old.comment) !== sig.comment) details.push(sig.name + ': comment changed');
    });
    oldSignals.forEach(function(old) {
      if (!newNames.has(lower(old.name || old.id))) details.push('− ' + (old.name || old.id));
    });
    if (!details.length) {
      const oldOrder = oldSignals.map(s => lower(s.name || s.id)).join('|');
      const newOrder = next.signals.map(s => lower(s.name)).join('|');
      if (oldOrder !== newOrder) details.push('signal order');
    }
    return details;
  }

  function diffVariable(current: ManagedVariable, next: WorkbookVariable): { details: string[]; removedPaths: string[] } {
    const details: string[] = [];
    if (current.label !== next.label) details.push('name: ' + current.label + ' → ' + next.label);
    if (!sameType(current.format, next.dataType)) details.push('type: ' + (current.format || '?') + ' → ' + next.dataType);
    if (current.ref.kind === 'unit') details.push('moves from Unit config to a Unit Station variable');
    if (!next.isStruct && current.address !== next.address) details.push('address: ' + (current.address || '(empty)') + ' → ' + (next.address || '(empty)'));
    if (current.comment !== next.comment && current.ref.kind !== 'unit') details.push('comment changed');
    const removedPaths: string[] = [];
    const keys: string[] = [];
    Object.keys(next.signalAddresses || {}).concat(Object.keys(current.signalAddresses)).forEach(function(key) {
      if (keys.indexOf(key) < 0) keys.push(key);
    });
    keys.forEach(function(key) {
      const inNext = Object.prototype.hasOwnProperty.call(next.signalAddresses || {}, key);
      const before = text(current.signalAddresses[key]);
      const after = inNext ? text(next.signalAddresses[key]) : '';
      if (!inNext) {
        removedPaths.push(key);
        details.push('− ' + key + (before ? ' (' + before + ')' : ''));
      } else if (before !== after) {
        details.push(key + ': ' + (before || '(empty)') + ' → ' + (after || '(empty)'));
      }
    });
    return { details, removedPaths };
  }

  function diffPhysicalIO(current: PhysicalIO, next: WorkbookPhysicalIO): string[] {
    const details: string[] = [];
    if (current.deviceTag !== next.deviceTag) details.push('tag: ' + current.deviceTag + ' → ' + next.deviceTag);
    if (text(current.plcAddress) !== next.plcAddress) details.push('address: ' + (current.plcAddress || '(empty)') + ' → ' + next.plcAddress);
    if (lower(current.direction) !== lower(next.direction)) details.push('direction: ' + (current.direction || '(none)') + ' → ' + next.direction);
    if (text(current.description) !== next.description) details.push('description changed');
    return details;
  }

  /** Rows that bring the project in line with the workbook: structs, then variables, then physical IO. */
  export function computeDiff(ctx: SyncContext, workbook: Workbook, index?: UsageIndex): DiffRow[] {
    const usage = index || buildUsageIndex(ctx);
    const rows: DiffRow[] = [];
    const project = ctx.project;

    // Structs
    const devices = project.devices || [];
    const nextStructs = new Map(workbook.structs.map(s => [lower(s.name), s] as [string, WorkbookStruct]));
    workbook.structs.forEach(function(next) {
      const current = devices.find(d => !!d && lower(d.name) === lower(next.name));
      if (!current) {
        rows.push({ id: 'struct:' + lower(next.name), section: 'struct', kind: 'add', name: next.name, details: next.signals.map(signalLine), usages: [] });
        return;
      }
      const details = diffStruct(current, next);
      if (details.length) rows.push({ id: 'struct:' + lower(next.name), section: 'struct', kind: 'change', name: next.name, details, usages: [] });
    });
    devices.forEach(function(current) {
      if (!current || nextStructs.has(lower(current.name))) return;
      const usages = usage.localVariables.filter(local => local.format === current.name).map(local => local.where);
      rows.push({
        id: 'struct:' + lower(current.name), section: 'struct', kind: 'remove', name: current.name,
        details: [(current.signals || []).length + ' signal(s)'], usages
      });
    });

    // Variables
    const managed = managedVariables(ctx, project);
    const nextVars = new Map(workbook.variables.map(v => [lower(v.label), v] as [string, WorkbookVariable]));
    const seen = new Set<string>();
    workbook.variables.forEach(function(next) {
      const current = managed.find(v => lower(v.label) === lower(next.label));
      const id = 'variable:' + lower(next.label);
      if (!current) {
        const details = next.isStruct
          ? [next.dataType + ', ' + Object.keys(next.signalAddresses).length + ' signal(s)']
          : [next.dataType + (next.address ? ' @ ' + next.address : '')];
        rows.push({ id, section: 'variable', kind: 'add', name: next.label, details, usages: [] });
        return;
      }
      const diff = diffVariable(current, next);
      // A label kept in more than one place (old CSV buckets) collapses into one variable.
      const copies = managed.filter(v => v !== current && lower(v.label) === lower(next.label)).length;
      if (copies) diff.details.push('merges ' + copies + ' duplicate(s) of this label');
      if (!diff.details.length) return;
      const usages: string[] = [];
      diff.removedPaths.forEach(function(path) {
        findUsages(usage, next.label + '.' + path).forEach(where => { if (usages.indexOf(where) < 0) usages.push(where); });
      });
      rows.push({ id, section: 'variable', kind: 'change', name: next.label, details: diff.details, usages });
    });
    managed.forEach(function(current) {
      const key = lower(current.label);
      if (nextVars.has(key) || seen.has(key)) return;
      seen.add(key);
      rows.push({
        id: 'variable:' + key, section: 'variable', kind: 'remove', name: current.label,
        details: [current.format + (current.address ? ' @ ' + current.address : '') + (current.ref.kind === 'unit' ? ' (Unit config)' : '')],
        usages: findUsages(usage, current.label)
      });
    });

    // Physical IO
    const io = ensureIO(project);
    const nextIOs = new Map(workbook.physicalIOs.map(p => [lower(p.deviceTag), p] as [string, WorkbookPhysicalIO]));
    const entryById = new Map(io.entries.map(e => [e.physicalIOId, e] as [string, GrafcetStudioProject.IOMappingEntry]));
    workbook.physicalIOs.forEach(function(next) {
      const current = io.physicalIOs.find(p => lower(p.deviceTag) === lower(next.deviceTag));
      const id = 'io:' + lower(next.deviceTag);
      if (!current) {
        rows.push({ id, section: 'io', kind: 'add', name: next.deviceTag, details: [next.plcAddress + ', ' + next.direction + (next.description ? ' — ' + next.description : '')], usages: [] });
        return;
      }
      const details = diffPhysicalIO(current, next);
      if (details.length) rows.push({ id, section: 'io', kind: 'change', name: next.deviceTag, details, usages: [] });
    });
    io.physicalIOs.forEach(function(current) {
      if (!current || nextIOs.has(lower(current.deviceTag))) return;
      const entry = entryById.get(current.id);
      rows.push({
        id: 'io:' + lower(current.deviceTag), section: 'io', kind: 'remove', name: current.deviceTag,
        details: [text(current.plcAddress) + ', ' + text(current.direction)],
        usages: entry && entry.appVariable ? ['IO Mapping › mapped to ' + entry.appVariable] : []
      });
    });

    // Flow → diagram links (Flows sheet): one row for the whole list.
    const flowRow = diffFlowLinks(project.flowLinks || [], flowLinksOf(workbook));
    if (flowRow) rows.push(flowRow);
    return rows.concat(diffConstants(project.constants || [], constantsOf(workbook), usage), diffPoints(project.servoPoints || [], pointsOf(workbook)));
  }

  function pointsOf(workbook: Workbook): GrafcetStudioProject.ServoPoint[] {
    return (workbook.points || []).map(p => ({
      variable: text(p.variable), pointNo: Number(p.pointNo), ...(p.constant ? { constant: text(p.constant) } : {}), name: text(p.name), position: typeof p.position === 'number' ? p.position : null, unit: text(p.unit)
    }));
  }

  /** One row per servo variable. */
  function diffPoints(current: GrafcetStudioProject.ServoPoint[], next: GrafcetStudioProject.ServoPoint[]): DiffRow[] {
    const line = (p: GrafcetStudioProject.ServoPoint): string => [p.pointNo, p.constant ? '(' + p.constant + ')' : '', p.name, p.position === null ? '' : p.position + (p.unit ? ' ' + p.unit : '')].filter(part => part !== '').join(' ');
    const rows: DiffRow[] = [];
    const names = new Map(current.concat(next).map(p => [lower(p.variable), p.variable] as [string, string]));
    names.forEach(function(name, key) {
      const of = (list: GrafcetStudioProject.ServoPoint[]): Map<number, string> => new Map(list.filter(p => lower(p.variable) === key).map(p => [p.pointNo, line(p)] as [number, string]));
      const was = of(current), will = of(next), details: string[] = [];
      will.forEach(function(value, no) {
        const old = was.get(no);
        if (old === undefined) details.push('+ ' + value); else if (old !== value) details.push('~ ' + old + '  ⇒  ' + value);
      });
      was.forEach((value, no) => { if (!will.has(no)) details.push('− ' + value); });
      if (details.length) rows.push({ id: 'point:' + key, section: 'point', kind: !was.size ? 'add' : !will.size ? 'remove' : 'change', name, details, usages: [] });
    });
    return rows;
  }

  function applyPoints(project: Project, workbook: Workbook, selected: Set<string>): void {
    const picked = (p: GrafcetStudioProject.ServoPoint): boolean => selected.has('point:' + lower(p.variable));
    const before = project.servoPoints || [];
    if (before.some(picked) || pointsOf(workbook).some(picked)) project.servoPoints = before.filter(p => !picked(p)).concat(pointsOf(workbook).filter(picked));
  }

  function constantsOf(workbook: Workbook): GrafcetStudioProject.Constant[] {
    return (workbook.constants || []).map(c => ({ name: text(c.name), value: text(c.value), comment: text(c.comment) }));
  }

  function diffConstants(current: GrafcetStudioProject.Constant[], next: GrafcetStudioProject.Constant[], usage: UsageIndex): DiffRow[] {
    const line = (c: GrafcetStudioProject.Constant): string => c.value + (c.comment ? ' — ' + c.comment : '');
    const was = new Map(current.map(c => [lower(c.name), c] as [string, GrafcetStudioProject.Constant]));
    const will = new Set(next.map(c => lower(c.name)));
    const rows: DiffRow[] = [];
    const add = (kind: ChangeKind, name: string, details: string[], usages: string[] = []): void => {
      rows.push({ id: 'constant:' + lower(name), section: 'constant', kind, name, details, usages });
    };
    next.forEach(function(c) {
      const old = was.get(lower(c.name));
      if (!old) add('add', c.name, [line(c)]);
      else if (old.name !== c.name || line(old) !== line(c)) add('change', c.name, [(old.name !== c.name ? old.name + ' = ' : '') + line(old) + '  ⇒  ' + line(c)]);
    });
    current.forEach(c => { if (!will.has(lower(c.name))) add('remove', c.name, [line(c)], findUsages(usage, c.name)); });
    return rows;
  }

  function applyConstants(project: Project, workbook: Workbook, selected: Set<string>): void {
    const picked = (c: GrafcetStudioProject.Constant): boolean => selected.has('constant:' + lower(c.name));
    const before = project.constants || [], next = constantsOf(workbook);
    if (before.some(picked) || next.some(picked)) project.constants = before.filter(c => !picked(c)).concat(next.filter(picked));
  }

  function flowLinksOf(workbook: Workbook): GrafcetStudioProject.FlowLink[] {
    return (workbook.flowLinks || []).map(link => ({ code: text(link.code), diagram: text(link.diagram) }));
  }

  function diffFlowLinks(current: GrafcetStudioProject.FlowLink[], next: GrafcetStudioProject.FlowLink[]): DiffRow | null {
    const line = (link: GrafcetStudioProject.FlowLink) => link.code === link.diagram ? link.code : link.code + ' → ' + link.diagram;
    const was = new Map(current.map(link => [lower(link.code), link] as [string, GrafcetStudioProject.FlowLink]));
    const will = new Map(next.map(link => [lower(link.code), link] as [string, GrafcetStudioProject.FlowLink]));
    const details: string[] = [];
    next.forEach(function(link) {
      const old = was.get(lower(link.code));
      if (!old) details.push('+ ' + line(link));
      else if (old.diagram !== link.diagram || old.code !== link.code) details.push('~ ' + line(old) + '  ⇒  ' + line(link));
    });
    current.forEach(link => { if (!will.has(lower(link.code))) details.push('− ' + line(link)); });
    if (!details.length) return null;
    const kind: ChangeKind = !current.length ? 'add' : !next.length ? 'remove' : 'change';
    return { id: 'flow:links', section: 'flow', kind, name: 'Flow variables → diagrams', details, usages: [] };
  }

  // ---- Apply ------------------------------------------------------------------------------------------

  function uid(prefix: string): string {
    return prefix + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  }

  function slug(name: string): string {
    return lower(name).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'struct';
  }

  function applyStructs(project: Project, workbook: Workbook, selected: Set<string>): void {
    if (!Array.isArray(project.devices)) project.devices = [];
    project.devices = project.devices.filter(d => !d || !selected.has('struct:' + lower(d.name)) || workbook.structs.some(s => lower(s.name) === lower(d.name)));
    workbook.structs.forEach(function(next) {
      if (!selected.has('struct:' + lower(next.name))) return;
      const current = project.devices.find(d => !!d && lower(d.name) === lower(next.name));
      const oldByName = new Map(((current && current.signals) || []).map(s => [lower(s.name || s.id), s] as [string, DeviceSignal]));
      const signals: DeviceSignal[] = next.signals.map(function(sig) {
        // Keep what the workbook does not carry (e.g. ioType); id and name follow the signal name, as the app stores them.
        const merged = Object.assign({}, oldByName.get(lower(sig.name)) || {}, {
          id: sig.name, name: sig.name, dataType: sig.dataType, varType: sig.varType, comment: sig.comment
        }) as DeviceSignal;
        // VarType App = app-only member (a value only the app reads, never declared on the PLC).
        if (sig.varType === APP_VAR_TYPE) { merged.varType = 'Var'; merged.appOnly = true; }
        else delete merged.appOnly;
        return merged;
      });
      if (current) {
        current.name = next.name;
        current.signals = signals;
      } else {
        project.devices.push({ id: uid('dev-xl-' + slug(next.name)), name: next.name, categoryId: 'cat-other', open: false, signals });
      }
    });
    // Pin struct-typed members by id, as the Struct Data dialog does; drop pins to structs that are gone.
    project.devices.forEach(function(device) {
      (device && device.signals || []).forEach(function(sig) {
        const target = isPrimitive(sig.dataType) ? undefined
          : project.devices.find(d => !!d && d.name === sig.dataType) || project.devices.find(d => !!d && lower(d.name) === lower(sig.dataType));
        if (target) { sig.nestedTypeId = target.id; sig.dataType = target.name; }
        else delete sig.nestedTypeId;
      });
    });
  }

  function variableRecord(next: WorkbookVariable): Partial<ProjectVariable> {
    const record: Partial<ProjectVariable> = {
      label: next.label,
      format: next.dataType,
      dataType: next.dataType,
      kind: next.isStruct ? 'struct' : 'primitive',
      address: next.isStruct ? '' : next.address,
      comment: next.comment,
      source: 'excel'
    };
    if (next.isStruct) record.signalAddresses = Object.assign({}, next.signalAddresses);
    return record;
  }

  function removeManaged(project: Project, entry: ManagedVariable): void {
    if (entry.ref.kind === 'unit') {
      delete project.unitConfig[entry.ref.key];
      return;
    }
    const list = entry.ref.list;
    const index = list.indexOf(entry.ref.item);
    if (index >= 0) list.splice(index, 1);
  }

  /** Returns the labels and "Label.path" member paths that the apply took away. */
  function applyVariables(ctx: SyncContext, project: Project, workbook: Workbook, selected: Set<string>): string[] {
    const vars = ensureVariables(project);
    const managed = managedVariables(ctx, project);
    const gone: string[] = [];
    managed.forEach(function(entry) {
      const key = lower(entry.label);
      if (!selected.has('variable:' + key) || workbook.variables.some(v => lower(v.label) === key)) return;
      removeManaged(project, entry);
      gone.push(entry.label);
    });
    workbook.variables.forEach(function(next) {
      const key = lower(next.label);
      if (!selected.has('variable:' + key)) return;
      const matches = managed.filter(v => lower(v.label) === key);
      const keep = matches.find(v => v.ref.kind === 'bucket' && v.ref.list !== project.excelVars);
      const record = variableRecord(next);
      matches.forEach(function(entry) {
        if (entry === keep) return;
        removeManaged(project, entry);
      });
      matches.forEach(function(entry) {
        Object.keys(entry.signalAddresses).forEach(function(path) {
          if (!Object.prototype.hasOwnProperty.call(next.signalAddresses || {}, path)) gone.push(next.label + '.' + path);
        });
      });
      if (keep && keep.ref.kind === 'bucket') {
        const item = keep.ref.item;
        Object.assign(item, record);
        if (!next.isStruct) delete item.signalAddresses;
        if (!item.id) item.id = uid('var-imported');
      } else {
        vars.imported.push(Object.assign({ id: uid('var-imported') }, record) as ProjectVariable);
      }
    });
    return gone;
  }

  function applyPhysicalIOs(project: Project, workbook: Workbook, selected: Set<string>): string[] {
    const io = ensureIO(project);
    const added: string[] = [];
    const removedIds = new Set<string>();
    io.physicalIOs = io.physicalIOs.filter(function(current) {
      const drop = !!current && selected.has('io:' + lower(current.deviceTag)) && !workbook.physicalIOs.some(p => lower(p.deviceTag) === lower(current.deviceTag));
      if (drop) removedIds.add(current.id);
      return !drop;
    });
    io.entries = io.entries.filter(e => !removedIds.has(e.physicalIOId));
    workbook.physicalIOs.forEach(function(next, index) {
      if (!selected.has('io:' + lower(next.deviceTag))) return;
      const current = io.physicalIOs.find(p => lower(p.deviceTag) === lower(next.deviceTag));
      if (current) {
        current.deviceTag = next.deviceTag;
        current.plcAddress = next.plcAddress;
        current.direction = next.direction;
        current.description = next.description;
        return;
      }
      const id = uid('pio-xl-' + index);
      io.physicalIOs.push({ id, deviceTag: next.deviceTag, plcAddress: next.plcAddress, direction: next.direction, description: next.description });
      added.push(id);
    });
    return added;
  }

  /** Mappings to a variable or member path that no longer exists are cleared, not left dangling. */
  function unmapGone(project: Project, gone: string[]): void {
    if (!gone.length) return;
    const goneSet = new Set(gone.map(lower));
    ensureIO(project).entries.forEach(function(entry) {
      const target = lower(entry.appVariable).trim();
      if (!target) return;
      const root = target.split('.')[0];
      if (goneSet.has(target) || goneSet.has(root)) {
        entry.appVariable = '';
        entry.status = 'unmatched';
        entry.matchScore = 0;
      }
    });
  }

  /**
   * After a partial selection the project must still hold together: no struct member, variable or
   * diagram-local variable may point at a struct that is not there.
   */
  function checkConsistency(ctx: SyncContext, before: Project, after: Project, workbook: Workbook): string[] {
    const errors: string[] = [];
    const known = new Set<string>((before.devices || []).map(d => d && d.name).concat(workbook.structs.map(s => s.name)).filter(Boolean).map(lower));
    const present = new Set((after.devices || []).map(d => lower(d && d.name)));
    const missing = (type: string): boolean => !!type && known.has(lower(type)) && !present.has(lower(type));
    (after.devices || []).forEach(function(device) {
      (device && device.signals || []).forEach(function(sig) {
        if (missing(sig.dataType)) errors.push('Struct "' + device.name + '": member "' + sig.name + '" uses struct "' + sig.dataType + '", which would no longer exist.');
      });
    });
    managedVariables(ctx, after).forEach(function(entry) {
      if (missing(entry.format)) errors.push('Variable "' + entry.label + '" has type "' + entry.format + '", which would no longer exist.');
    });
    buildUsageIndex(Object.assign({}, ctx, { project: after })).localVariables.forEach(function(local) {
      if (missing(local.format)) errors.push(local.where + ' has type "' + local.format + '", which would no longer exist.');
    });
    return errors;
  }

  /**
   * Applies the selected rows to `ctx.project`. The change is first tried on a copy; if the result
   * would not hold together nothing is changed and the reasons are returned.
   */
  export function apply(ctx: SyncContext, workbook: Workbook, selectedIds: string[]): ApplyResult {
    const selected = new Set(selectedIds);
    const run = function(project: Project): { gone: string[]; added: string[] } {
      applyStructs(project, workbook, selected);
      if (selected.has('flow:links')) project.flowLinks = flowLinksOf(workbook);
      applyPoints(project, workbook, selected);
      applyConstants(project, workbook, selected);
      const gone = applyVariables(ctx, project, workbook, selected);
      const added = applyPhysicalIOs(project, workbook, selected);
      unmapGone(project, gone);
      return { gone, added };
    };

    const trial = JSON.parse(JSON.stringify(ctx.project)) as Project;
    run(trial);
    const errors = checkConsistency(ctx, ctx.project, trial, workbook);
    if (errors.length) return { ok: false, errors, addedPhysicalIOIds: [] };

    const result = run(ctx.project);
    return { ok: true, errors: [], addedPhysicalIOIds: result.added };
  }

  // ---- Export ------------------------------------------------------------------------------------------

  function canonicalType(type: unknown): string {
    const value = text(type).trim();
    return PRIMITIVES.find(p => p.toLowerCase() === value.toLowerCase()) || value;
  }

  function canonicalDirection(direction: unknown): string {
    const value = lower(direction).trim();
    if (value === 'input' || value === 'in') return 'Input';
    if (value === 'output' || value === 'out' || value === 'ouput') return 'Output';
    return text(direction);
  }

  function workbookSignals(signals: DeviceSignal[]): WorkbookSignal[] {
    return (signals || []).filter(Boolean).map(sig => ({
      name: text(sig.name || sig.id), dataType: canonicalType(sig.dataType) || 'Bool',
      varType: projectVarType(sig) || 'Var', comment: text(sig.comment), row: 0
    }));
  }

  /**
   * The project as a workbook: every struct, every managed global variable and every physical IO,
   * written as it is (the host's reader then reports what Sync would refuse). Structs the app only
   * supplies implicitly (Unit Station for Unit config, Cylinder) are written out, since the workbook
   * must list every struct.
   */
  export function buildWorkbook(ctx: SyncContext, platform: string): Workbook {
    const project = ctx.project;
    const structs: WorkbookStruct[] = (project.devices || []).filter(Boolean)
      .map(device => ({ name: text(device.name), signals: workbookSignals(device.signals) }));
    const managed = managedVariables(ctx, project);
    const supply = function(name: string, signals: DeviceSignal[] | undefined): void {
      if (!signals || !signals.length || structs.some(s => s.name === name) || !managed.some(v => v.format === name)) return;
      structs.push({ name, signals: workbookSignals(signals) });
    };
    supply('Unit Station', ctx.unitSignals);
    supply('Cylinder', ctx.cylinderSignals);
    const structNames = new Set(structs.map(s => s.name));

    const seen = new Set<string>();
    const variables: WorkbookVariable[] = [];
    managed.forEach(function(entry) {
      const key = lower(entry.label);
      if (seen.has(key)) return;   // the first copy wins, as Sync matches it
      seen.add(key);
      const isStruct = structNames.has(entry.format)
        || (!isPrimitive(entry.format) && !!entry.format && Object.keys(entry.signalAddresses).length > 0);
      const signalAddresses: Record<string, string> = {};
      if (isStruct) Object.keys(entry.signalAddresses).forEach(k => { signalAddresses[k] = text(entry.signalAddresses[k]); });
      variables.push({
        label: entry.label,
        dataType: isStruct ? entry.format : (canonicalType(entry.format) || 'Bool'),
        isStruct,
        address: isStruct ? '' : entry.address,
        comment: entry.comment,
        signalAddresses,
        row: 0
      });
    });

    const physicalIOs: WorkbookPhysicalIO[] = ensureIO(project).physicalIOs.filter(Boolean).map(io => ({
      deviceTag: text(io.deviceTag), plcAddress: text(io.plcAddress),
      direction: canonicalDirection(io.direction || io.Direction), description: text(io.description), row: 0
    }));

    return {
      meta: { formatVersion: '2.0', projectName: text(project.name), platform, updatedBy: '', updatedAt: '' },
      structs, variables, physicalIOs,
      points: (project.servoPoints || []).map(p => ({ ...p, row: 0 })),
      constants: (project.constants || []).map(c => ({ ...c, row: 0 }))
    };
  }

  // ---- Linked workbook (phase 4) ----------------------------------------------------------------------

  type WorkbookLink = GrafcetStudioProject.WorkbookLink;

  /** How the linked file and the project stand against the last sync. */
  export type Drift = 'in-sync' | 'missing' | 'unreadable' | 'file-changed' | 'project-changed' | 'both-changed';

  /** cyrb53: a fast 53-bit string hash; enough to notice that the managed data changed. */
  function hashText(value: string): string {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < value.length; i++) {
      const ch = value.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
  }

  /** What Export would write for this project (structs, variables, physical IO), as a short hash. */
  export function fingerprint(ctx: SyncContext): string {
    const workbook = buildWorkbook(ctx, '');
    return hashText(JSON.stringify({ structs: workbook.structs, variables: workbook.variables, physicalIOs: workbook.physicalIOs }));
  }

  /** The project's link, or null when it has none (or a broken one). */
  export function getLink(project: Project): WorkbookLink | null {
    const link = project && project.workbookLink;
    return link && typeof link === 'object' && typeof link.path === 'string' && link.path ? link : null;
  }

  export function makeLink(path: string, platform: string, fileHash: string, projectHash: string, now: Date): WorkbookLink {
    return { path, platform: platform || 'Keyence', fileHash, projectHash, syncedAt: now.toISOString() };
  }

  export function samePath(a: string, b: string): boolean {
    const norm = (p: string) => text(p).replace(/\//g, '\\').toLowerCase();
    return !!a && norm(a) === norm(b);
  }

  /**
   * Compares the file and the project with the state saved at the last sync. The file side uses the content
   * hash from the host; the project side uses fingerprint().
   */
  export function drift(link: WorkbookLink, status: { exists: boolean; hash: string }, projectHash: string): Drift {
    if (!status.exists) return 'missing';
    if (!status.hash) return 'unreadable';
    const fileChanged = status.hash !== link.fileHash;
    const projectChanged = projectHash !== link.projectHash;
    if (fileChanged && projectChanged) return 'both-changed';
    if (fileChanged) return 'file-changed';
    if (projectChanged) return 'project-changed';
    return 'in-sync';
  }

  export interface WorkbookSyncApi {
    buildWorkbook(ctx: SyncContext, platform: string): Workbook;
    buildUsageIndex(ctx: SyncContext): UsageIndex;
    findUsages(index: UsageIndex, name: string): string[];
    computeDiff(ctx: SyncContext, workbook: Workbook, index?: UsageIndex): DiffRow[];
    apply(ctx: SyncContext, workbook: Workbook, selectedIds: string[]): ApplyResult;
    fingerprint(ctx: SyncContext): string;
    getLink(project: Project): WorkbookLink | null;
    makeLink(path: string, platform: string, fileHash: string, projectHash: string, now: Date): WorkbookLink;
    samePath(a: string, b: string): boolean;
    drift(link: WorkbookLink, status: { exists: boolean; hash: string }, projectHash: string): Drift;
    isManagedVariable(variable: ProjectVariable | null | undefined): boolean;
  }

  export const api: WorkbookSyncApi = { buildWorkbook, buildUsageIndex, findUsages, computeDiff, apply, fingerprint, getLink, makeLink, samePath, drift, isManagedVariable: isManaged };
}
