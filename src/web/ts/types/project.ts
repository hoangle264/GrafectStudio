namespace GrafcetStudioProject {
  export type JsonPrimitive = string | number | boolean | null;
  export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
  export interface JsonObject { [key: string]: JsonValue | undefined; }

  export type DiagramMode = 'Main' | 'Sub' | 'Error' | 'Manual' | 'Drivers' | string;
  export type FlowCategory = 'normal' | 'orchestrator';

  export type DiagramType = 'Macro' | 'MacroStep' | 'Grafcet' | 'Driver' | string;
  export type StepKind = 'normal' | 'macro';
  export type AddressMode = 'bool' | 'word' | 'numeric' | string;
  export type BoolAddressMode = 'linear' | 'block' | string;
  export type SignalVarType = 'Input' | 'Output' | 'Var' | 'Instance' | string;
  export type IODirection = 'Input' | 'Output' | '' | string;
  export type IOMappingStatus = 'matched' | 'mapped' | 'unmatched' | string;
  export type VariableKind = 'primitive' | 'struct' | string;
  export type VariableSource = 'csv' | 'manual' | 'excel' | string;
  export type DeclarationMode = 'AddressMapped' | 'SymbolicBlock' | string;
  export type ActionQualifier = 'N' | 'S' | 'R' | 'P' | 'P0' | 'L' | 'D' | 'SD' | 'DS' | 'SL';

  /**
   * A Flows row of the linked workbook: variable `code` (of struct Flow) drives the diagram named `diagram`.
   * Word / Numeric step addresses come from that variable (docs/DESIGN_FLOW_STRUCT.md).
   */
  export interface FlowLink {
    code: string;
    diagram: string;
  }

  export interface Project {
    id: string;
    name: string;
    machineName: string;
    units: Unit[];
    diagrams: DiagramMeta[];
    devices: DeviceType[];
    variables: ProjectVariables;
    excelVars: ProjectVariable[];
    unitConfig: Record<string, UnitConfig>;
    ioMapping: IOMapping;
    plcConfig?: PlcConfig;
    plcName?: string;
    /** From the workbook's Flows sheet on Sync; empty when no workbook is linked. */
    flowLinks?: FlowLink[];
    structFolders?: StructFolder[];  // one level under Structure > User; tree grouping only, never read by code generation
    /** Set once the project is linked to a variable workbook: structs, variables and physical IO are then edited in Excel. */
    workbookLink?: WorkbookLink;
    /** Output as last loaded into the PLC, per generated file (docs/DESIGN_OUTPUT_DIFF.md). */
    loadedBaseline?: LoadedBaseline;
    /** Which generated files the Result step exports (codegen/export-select.ts). */
    codegenExport?: CodegenExportSettings;
    /** Project in KV STUDIO the code was last loaded into (codegen/kv-load-ui.ts): another one is asked about first. */
    kvStudioProject?: string;
    /** Screens drawn in the "Monitoring" tab (docs/DESIGN_MONITOR_SCREEN.md). */
    monitorScreens?: MonitorScreen[];
    /** Points sheet of the workbook, taken over on Sync: names and positions for the monitoring screens only. */
    servoPoints?: ServoPoint[];
    /** Constants sheet of the workbook, taken over on Sync (flow-constants.ts). */
    constants?: Constant[];
    [key: string]: unknown;
  }

  /** A constant the flows name instead of its number; `value` is text, a number when it is one. */
  export interface Constant { name: string; value: string; comment: string; }

  export interface ServoPoint {
    /** Label of the servo variable. */
    variable: string;
    pointNo: number;
    /** Name of the constant the sheet gives instead of the number. */
    constant?: string;
    name: string;
    /** Null = not given; the point then only has a name. */
    position: number | null;
    /** "mm" for a linear axis, "deg" for a rotary one. */
    unit: string;
  }

  export interface MonitorScreen { id: string; name: string; items: MonitorItem[]; }

  export interface MonitorItem {
    id: string;
    /** Kind of symbol, a key of GrafcetStudioMonitorScreen.SPECS. */
    type: string;
    /** Item that carries this one, or the group it is in: it goes along when that one moves. x, y and angle stay those on the screen all the same. */
    parentId?: string;
    /** Place on the screen with every axis at its start. */
    x: number;
    y: number;
    /** Degrees, clockwise. */
    angle: number;
    /** Name of the device variable, or the tag of a lamp / number. Never an address, so a new address in Excel breaks nothing. */
    variable?: string;
    /** Settings of the kind (Spec.fields). */
    props: Record<string, unknown>;
  }

  /** Files left out of Copy all / Download ZIP / "Đánh dấu đã nạp": stored as exclusions so new files start ticked. */
  export interface CodegenExportSettings {
    /** Path of a unit or user-added file, kind of the others (error, system, declarations...). */
    excluded: string[];
  }

  /** The variable workbook (.xlsx) a project is linked to (docs/DESIGN_EXCEL_SOURCE_OF_TRUTH.md, phase 4). */
  export interface WorkbookLink {
    path: string;
    /** Keyence / Siemens / TwinCAT: written to Meta when the project is exported again. */
    platform: string;
    /** SHA-256 of the file as last synced (read and reviewed in Sync, or written by Export). */
    fileHash: string;
    /** GrafcetStudioWorkbookSync.fingerprint() of the project right after that sync. */
    projectHash: string;
    /** ISO time of that sync. */
    syncedAt: string;
  }

  export interface StructFolder {
    id: string;
    name: string;
    open?: boolean;
  }

  export interface UnitFolder {
    id: string;
    name: string;
    open?: boolean;
  }

  export interface Unit {
    id: string;
    name: string;
    open?: boolean;
    folders?: UnitFolder[];   // one level; organizes the tree only, never read by code generation
    [key: string]: unknown;
  }

  export interface DiagramMeta {
    id: string;
    name: string;
    mode: DiagramMode;
    controlState?: string;
    category?: FlowCategory;
    orchestratorConfig?: OrchestratorConfig;
    unitId?: string;
    unit?: string;
    folderId?: string;        // UnitFolder.id inside unitId; tree grouping only
    diagramType?: DiagramType;
    machine?: string;
    description?: string;
    addressMode?: AddressMode;
    boolAddressMode?: BoolAddressMode;
    baseMr?: number | string;
    activeWord?: string;
    completeWord?: string;
    activeWordTag?: string;
    completeWordTag?: string;
    // true => the flow is left out of code generation; it still holds its step addresses
    excludeFromCodegen?: boolean;
    [key: string]: unknown;
  }

  export interface DiagramState {
    steps: Step[];
    transitions: Transition[];
    connections: Connection[];
    variables?: DeviceVariable[];
    [key: string]: unknown;
  }

  export interface StoredDiagramData {
    state: DiagramState;
    nextId: number;
    nextStepNum: number;
    viewX: number;
    viewY: number;
    viewScale: number;
    [key: string]: unknown;
  }

  export interface Step {
    id: string;
    number?: number;
    stepValue?: number;        // numeric address mode: CASE value (default number * 10)
    label?: string;
    initial?: boolean;
    // "Last step" ticked (one per flow): the flow has run through after it and waits at the initial step again
    last?: boolean;
    // Skip ticked: codegen SETs the flow's Skip bit at this step (stub condition CR2003)
    skip?: boolean;
    kind?: StepKind;
    macroFlowId?: string | null;
    actions?: StepAction[];
    execAddress?: string | null;
    doneAddress?: string | null;
    // true => execAddress/doneAddress are typed by hand; otherwise derived from the flow address config
    addressManual?: boolean;
    // canvas-only, not serialized to C#
    x?: number;
    y?: number;
    w?: number;
    h?: number;
    connections?: Connection[];
  }

  export interface Transition {
    id: string;
    label?: string;
    condition?: string;
    fromStepIds?: string[];
    toStepIds?: string[];
    // canvas-only, not serialized to C#
    x?: number;
    y?: number;
    w?: number;
    h?: number;
    connections?: Connection[];
  }

  export interface Connection {
    from?: string;
    to?: string;
    fromId?: string;
    toId?: string;
    parallelGroupId?: string | null;
    [key: string]: unknown;
  }

  export interface StepAction {
    variable: string;
    address?: string | null;
    qualifier: ActionQualifier;
    // assignment action "variable := value" (P: on activation, P0: on deactivation, N: every scan)
    value?: string | null;
    timeMs: number;
    // IEC time as typed in the row (T#500MS); sent to C# as text, which reads it
    time?: number | string;
    // UI-only, not serialized to C#
    complete?: StepActionCompletion | null;
    sensorRef?: string | null;
  }

  export interface StepActionCompletion {
    sensor: string;
    sensorLabel: string;
    address: string;
    [key: string]: unknown;
  }

  export interface DeviceType {
    id: string;
    name: string;
    signals: DeviceSignal[];
    categoryId?: string;
    open?: boolean;
    folderId?: string;        // StructFolder.id; tree grouping only
    [key: string]: unknown;
  }

  export interface DeviceSignal {
    id: string;
    name: string;
    dataType: string;
    varType?: SignalVarType;
    ioType?: SignalVarType;
    address?: string;
    comment?: string;
    path?: string;
    nestedTypeId?: string;   // nested DeviceType reference; optional, can be inferred from dataType
    // true => member exists only in the app (e.g. Alarm.Device, Alarm.Error): each instance keeps its
    // value in signalAddresses; never declared on the PLC, never IO-mapped, never offered in conditions/actions
    appOnly?: boolean;
    [key: string]: unknown;
  }

  export interface DeviceVariable {
    label: string;
    format: string;
    address?: string | null;
    signalAddresses?: Record<string, string>;
    declarationMode?: DeclarationMode;   // absent => AddressMapped (legacy behavior)
  }

  export interface ProjectVariable extends DeviceVariable {
    id?: string;
    kind?: VariableKind;
    dataType?: string;
    comment?: string;
    source?: VariableSource;
    _source?: VariableSource;
    _sigExpanded?: boolean;
    /** Nested struct member paths ("Sensor", "Sensor.Fwd") the user collapsed in the variable table. */
    _nestCollapsed?: Record<string, boolean>;
  }

  export interface ProjectVariables {
    imported: ProjectVariable[];
    user: ProjectVariable[];
    [key: string]: ProjectVariable[] | unknown;
  }

  export interface FlowInfo {
    id?: string;
    name?: string;
    type?: string;
    mode?: DiagramMode;
    controlState?: string;
    category?: FlowCategory;
    orchestratorConfig?: OrchestratorConfig;
    diagramType?: DiagramType;
    diagram?: DiagramInfo;
    steps: Step[];
    transitions: Transition[];
    /** Steps where the diagram branches: several ways out, or an AND bar on the way. */
    branchStepIds?: string[];
    macroPortVariable?: DeviceVariable | null;
    /** The flow variable (struct Flow) the Flows sheet links to this diagram, if any. */
    flowVariable?: DeviceVariable | null;
    [key: string]: unknown;
  }

  export interface DiagramInfo {
    id?: string;
    name?: string;
    mode?: DiagramMode;
    controlState?: string;
    category?: FlowCategory;
    orchestratorConfig?: OrchestratorConfig;
    unitId?: string;
    unit?: string;
    diagramType?: DiagramType;
    addressMode?: AddressMode;
    boolAddressMode?: BoolAddressMode;
    baseMr?: string | null;
    hideStepAddress?: boolean;   // true => canvas hides the address inside steps
    // Canvas only: 'packed' (default, max 3 rows) | 'chain' (one box per action, chained right) | 'count' (badge)
    actionDisplay?: 'packed' | 'chain' | 'count';
    activeWord?: string;
    completeWord?: string;
    activeWordTag?: string;
    completeWordTag?: string;
    [key: string]: unknown;
  }

  export interface OrchestratorConfig {
    elements: Array<{ type: string; config: JsonValue }>;
  }

  export interface CodegenFile {
    path: string;
    content: string;
    /** unit, error, system, orchestrator, deviceManager, ioMapping, declarations or custom (CodegenFileKind in C#). */
    kind?: string;
    /** Keyence .mnm only: the file's rungs with stable keys (docs/DESIGN_OUTPUT_DIFF.md). */
    rungs?: GeneratedRung[];
  }

  /** One rung of generated code, as the C# host keys it (GeneratedRung in CodegenPayload.cs). */
  export interface GeneratedRung {
    /** Symbolic coil: step ID for step rungs, device signal name for output rungs. */
    key: string;
    /** What the rung does, for the user (output-diff.ts addTitles); missing in baselines marked before 2027-01. */
    title?: string;
    flowId?: string | null;
    flowName?: string | null;
    /** Text to paste, comment lines included. */
    text: string;
    /** Instructions only, normalized; changes when addresses change. */
    code: string;
    /** Instructions with addresses replaced by names; changes only when the logic changes. */
    symbolic: string;
  }

  /** The generated output as last loaded into the PLC ("Đánh dấu đã nạp"), the reference for the output diff. */
  export interface LoadedBaseline {
    /** ISO time of the last "Đánh dấu đã nạp". */
    markedAt: string;
    files: LoadedBaselineFile[];
    /** PLC Monitor: step signature of each diagram when its output was marked (docs/DESIGN_PLC_MONITOR.md). */
    stepSignatures?: Record<string, string>;
  }

  export interface LoadedBaselineFile {
    path: string;
    /** ISO time this file was marked; files of units not generated at that time keep their older mark. */
    markedAt: string;
    rungs: GeneratedRung[];
  }

  export interface CodegenOutput {
    files: CodegenFile[];
  }

  export interface CodegenPayload {
    platform: string;
    templateRootPath: string;
    project?: ProjectInfo;
    unit?: UnitInfo;
    units: UnitInfo[];
    flows: FlowInfo[];
    variables: DeviceVariable[];
    deviceTypes: DeviceType[];
    deviceLibraryPath: string;
    templateProfile: string;
    /** Siemens only: SimaticML version (19, 20). Omitted = template TIA_VERSION. */
    tiaVersion?: number;
    ioMapping?: IOMapping;
    unitConfig?: Record<string, UnitConfig>;
    system?: SystemControlInfo;
        // UI-only, not serialized to C#
    outputPath?: string;
  }

  export interface ProjectInfo {
    id?: string;
    name?: string;
    machineName?: string;
    plc?: PlcPayloadInfo;
    [key: string]: unknown;
  }

  export interface PlcPayloadInfo {
    namePlc?: string;
    deviceCode?: string;
    [key: string]: unknown;
  }

  export interface UnitInfo {
    id?: string;
    name?: string;
    label?: string;
    [key: string]: unknown;
  }

  export interface UnitConfig {
    label: string;
    unitIndex?: number;
    originBaseAddr?: string;
    autoBaseAddr?: string;
    flags?: UnitConfigFlags;
    io?: UnitConfigIO;
    signalAddresses?: Record<string, string>;
    _sigExpanded?: boolean;
    [key: string]: unknown;
  }

  export interface UnitConfigFlags {
    flagOrigin?: string;
    flagAuto?: string;
    flagManual?: string;
    flagError?: string;
    [key: string]: string | undefined;
  }

  export interface UnitConfigIO {
    btnStart?: string;
    hmiStop?: string;
    btnReset?: string;
    eStop?: string;
    outHomed?: string;
    [key: string]: string | undefined;
  }

  export interface IOMapping {
    physicalIOs: PhysicalIO[];
    entries: IOMappingEntry[];
    [key: string]: unknown;
  }

  export interface PhysicalIO {
    id: string;
    deviceTag: string;
    plcAddress: string;
    direction: IODirection;
    description?: string;
    Direction?: IODirection;
    [key: string]: unknown;
  }

  export interface IOMappingEntry {
    physicalIOId: string;
    appVariable: string;
    status: IOMappingStatus;
    matchScore: number;
    [key: string]: unknown;
  }

  export interface SystemControlInfo {
    label: string;
    signalAddresses: Record<string, string>;
  }

  export interface PlcConfig {
    name?: string;
    deviceCode?: string | number;
    ip?: string;
    port?: string | number;
    [key: string]: unknown;
  }
}




