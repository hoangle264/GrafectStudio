namespace GrafcetStudioCodegenPayload {
  type Project = GrafcetStudioProject.Project;
  type DiagramMeta = GrafcetStudioProject.DiagramMeta;
  type DiagramState = GrafcetStudioProject.DiagramState;
  type StoredDiagramData = GrafcetStudioProject.StoredDiagramData;
  type Step = GrafcetStudioProject.Step;
  type Transition = GrafcetStudioProject.Transition;
  type Connection = GrafcetStudioProject.Connection;
  type DeviceSignal = GrafcetStudioProject.DeviceSignal;
  type DeviceType = GrafcetStudioProject.DeviceType;
  type ProjectVariable = GrafcetStudioProject.ProjectVariable;
  type DeviceVariable = GrafcetStudioProject.DeviceVariable;
  type FlowInfo = GrafcetStudioProject.FlowInfo;
  type CodegenPayload = GrafcetStudioProject.CodegenPayload;
  type UnitInfo = GrafcetStudioProject.UnitInfo;

  export interface CodegenAssets {
    deviceLibraryPath: string;
    templateRootPath: string;
    outputPath: string;
    templateProfile?: string;
  }

  export interface PayloadContext {
    project: Project;
    loadDiagramData(diagramId: string): StoredDiagramData | null;
    getAssets(): CodegenAssets;
    ensureFlowAddressConfig?: (diagram: DiagramMeta, assignUniqueBase: boolean) => unknown;
    ensureProjectVariables?: () => GrafcetStudioProject.ProjectVariables;
    syncVariableSignalAddressesFromDeviceTypes?: () => boolean;
    saveProject?: () => void;
    getDefaultUnitId?: () => string;
    unitSignals?: DeviceSignal[];
    projectUnitStructSignals?: DeviceSignal[];
  }

  export interface ResolvedStepAddress {
    execAddress: string;
    doneAddress: string;
  }

  interface FlowBuildResult extends FlowInfo {
    variables: DeviceVariable[];
    /** Label of the flow variable linked to the diagram ('' when none). */
    flowVariableName: string;
  }

  interface FlowRange {
    start: number;
    end: number;
  }

  interface BoolFlowRange {
    name: string;
    range: FlowRange | null;
  }


  function splitSiemensSymbolicPath(tagName: string): string[] {
    const source = String(tagName || '').trim();
    if (!source) throw new Error('Siemens symbolic tag name is required');

    const components: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let index = 0; index < source.length; index++) {
      const char = source[index];
      if (char === '"') {
        inQuotes = !inQuotes;
        current += char;
        continue;
      }

      if (char === '.' && !inQuotes) {
        const component = current.trim();
        if (!component) throw new Error('Invalid Siemens symbolic path: ' + tagName);
        components.push(component);
        current = '';
        continue;
      }

      current += char;
    }

    if (inQuotes) throw new Error('Invalid Siemens symbolic path: ' + tagName);

    const last = current.trim();
    if (!last) throw new Error('Invalid Siemens symbolic path: ' + tagName);
    components.push(last);
    return components;
  }

  function normalizeSiemensSymbolicComponent(component: string, index: number): string {
    const value = String(component || '').trim();
    if (!value) throw new Error('Invalid Siemens symbolic component');

    const quotedMatch = value.match(/^"([^"]+)"$/);
    if (quotedMatch) return '"' + quotedMatch[1] + '"';

    return index === 0 ? '"' + value + '"' : value;
  }

  function formatSiemensBitSlice(tagName: string, bit: number): string {
    const components = splitSiemensSymbolicPath(tagName);
    return components.map((component, index) => normalizeSiemensSymbolicComponent(component, index)).join('.') + '.%X' + bit;
  }

  function formatBaseAddress(base: ParsedAddressBase, number: number): string {
    const numberText = base.width > 1 ? String(number).padStart(base.width, '0') : String(number);
    return base.prefix + numberText;
  }

  function normalizeBoolAddressMode(mode: unknown): string {
    const value = String(mode || '').trim().toLowerCase();
    return value === 'block' ? 'block' : 'linear';
  }

  function resolveBoolMr(baseMr: unknown, offset: number, boolAddressMode: unknown): number {
    const base = parseAddressBase(baseMr, 'MR100').number;
    if (normalizeBoolAddressMode(boolAddressMode) === 'block') {
      return base + Math.floor(offset / 8) * 100 + (offset % 8);
    }
    return base + offset;
  }

  function isSiemensPlatform(platform?: string): boolean {
    return String(platform || '').trim().toLowerCase().startsWith('siemens');
  }

  // ---- Flow variable (docs/DESIGN_FLOW_STRUCT.md) ------------------------------------------------------
  // Each flow is a variable of struct Flow; the Flows sheet says which diagram it drives. Word and Numeric
  // step modes keep their step state in members of that variable.

  export const FLOW_STEP_MEMBERS = { active: 'ActiveWord', complete: 'CompleteWord', register: 'StepNo' };

  /** Label of the flow variable the Flows sheet links to this diagram ('' when none). */
  export function flowVariableName(project: Project | null | undefined, diagram: DiagramMeta | null | undefined): string {
    const name = String((diagram && diagram.name) || '').trim().toLowerCase();
    if (!project || !name) return '';
    const link = (project.flowLinks || []).find(item => !!item && String(item.diagram || '').trim().toLowerCase() === name);
    return link ? String(link.code || '').trim() : '';
  }

  /**
   * A flow variable with what its members are mapped to: a member given an address or label on the Flow sheet
   * (ActiveWord = st_alg.SqIn.StepIN, or DM100) is used as it is; an empty member stays Variable.Member.
   */
  export interface FlowVariableRef { name: string; members: Record<string, string>; }

  /** The flow variable of this diagram and its member mapping, or null when the Flows sheet links none. */
  export function flowVariable(project: Project | null | undefined, diagram: DiagramMeta | null | undefined): FlowVariableRef | null {
    const name = flowVariableName(project, diagram);
    if (!name) return null;
    const lists: unknown[] = [];
    const vars = project && (project.variables as unknown as { imported?: unknown; user?: unknown } | undefined);
    if (vars && !Array.isArray(vars)) lists.push(vars.imported, vars.user);
    lists.push(project && project.excelVars);
    const wanted = name.toLowerCase();
    let found: DeviceVariable | undefined;
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      found = (list as DeviceVariable[]).find(v => !!v && String(v.label || '').trim().toLowerCase() === wanted);
      if (found) break;
    }
    const members: Record<string, string> = {};
    const raw: Record<string, string> = (found && found.signalAddresses) || {};
    Object.keys(raw).forEach(key => {
      const value = String(raw[key] == null ? '' : raw[key]).trim();
      if (value) members[key.toLowerCase()] = value;
    });
    return { name, members };
  }

  type FlowVariableArg = string | FlowVariableRef | null | undefined;

  /** Tag of one step member: what the member is mapped to, else Variable.Member. */
  export function flowMemberTag(flowVariable: FlowVariableArg, member: string): string {
    const ref = typeof flowVariable === 'string' ? { name: flowVariable, members: {} as Record<string, string> } : flowVariable;
    const name = String((ref && ref.name) || '').trim();
    if (!name) return '';
    return (ref && ref.members[member.toLowerCase()]) || name + '.' + member;
  }

  /** Bit of a step word. A raw Keyence word device (DM100) holds 16 bits, so bits 16-31 go to the next word. */
  function keyenceWordBit(tag: string, bit: number): string {
    const device = /^(DM|EM|FM|ZF|W|TM|CM|LM)(\d+)$/i.exec(tag);
    if (!device) return tag + '.' + bit;
    return device[1].toUpperCase() + (Number(device[2]) + Math.floor(bit / 16)) + '.' + (bit % 16);
  }

  function requireFlowVariable(flow: DiagramMeta, flowVariable: FlowVariableArg, mode: string): string {
    const name = String((typeof flowVariable === 'string' ? flowVariable : flowVariable && flowVariable.name) || '').trim();
    if (name) return name;
    throw new Error('Diagram "' + (flow.name || flow.id) + '" uses ' + mode + ' step mode but has no flow variable. '
      + 'Add it to the Flows sheet of the workbook (FlowCode, and Diagram when the code is not the diagram name), then Sync.');
  }

  /** flowVariable: from flowVariable() (or just its name); required in Word and Numeric step modes. */
  export function resolveStepAddress(step: Step, flow: DiagramMeta, platform?: string, flowVariable?: FlowVariableArg): ResolvedStepAddress {
    const manualExec = step && step.addressManual ? String(step.execAddress || '').trim() : '';
    const manualDone = step && step.addressManual ? String(step.doneAddress || '').trim() : '';
    if (manualExec && manualDone) return { execAddress: manualExec, doneAddress: manualDone };
    const auto = resolveAutoStepAddress(step, flow, platform, flowVariable);
    return { execAddress: manualExec || auto.execAddress, doneAddress: manualDone || auto.doneAddress };
  }

  function resolveAutoStepAddress(step: Step, flow: DiagramMeta, platform?: string, flowVariable?: FlowVariableArg): ResolvedStepAddress {
    const stepNumber = Number(step && step.number);
    if (!Number.isInteger(stepNumber) || stepNumber < 1) {
      throw new Error('Step number must be an integer >= 1');
    }

    const mode = String((flow && flow.addressMode) || 'bool').toLowerCase();
    // Numeric mode: the step is a value of the flow's step register, not a bit; there is no Done state.
    if (mode === 'numeric') return { execAddress: '', doneAddress: '' };
    if (mode === 'word') {
      // One DWord member per state: step n is bit n-1 of ActiveWord / CompleteWord.
      if (stepNumber > 32) throw new Error('Word address mode supports at most 32 steps per flow');
      requireFlowVariable(flow, flowVariable, 'Word');
      const bit = stepNumber - 1;
      const active = flowMemberTag(flowVariable, FLOW_STEP_MEMBERS.active);
      const complete = flowMemberTag(flowVariable, FLOW_STEP_MEMBERS.complete);
      if (isSiemensPlatform(platform)) {
        return { execAddress: formatSiemensBitSlice(active, bit), doneAddress: formatSiemensBitSlice(complete, bit) };
      }
      return { execAddress: keyenceWordBit(active, bit), doneAddress: keyenceWordBit(complete, bit) };
    }

    const pairOffset = (stepNumber - 1) * 2;
    const boolBase = parseAddressBase(flow.baseMr, 'MR100');
    return {
      execAddress: formatBaseAddress(boolBase, resolveBoolMr(flow.baseMr, pairOffset, flow.boolAddressMode)),
      doneAddress: formatBaseAddress(boolBase, resolveBoolMr(flow.baseMr, pairOffset + 1, flow.boolAddressMode))
    };
  }

  /** CASE value of a step in numeric mode: stepValue when set, else number * 10. */
  export function resolveStepValue(step: Step): number {
    const explicit = Number(step && step.stepValue);
    if (Number.isInteger(explicit) && explicit > 0) return explicit;
    return Math.max(1, Number(step && step.number) || 1) * 10;
  }

  /** Step register of a numeric flow: member StepNo of its flow variable (or what that member is mapped to). */
  export function resolveStepVar(flow: DiagramMeta, flowVariable?: FlowVariableArg): string {
    requireFlowVariable(flow, flowVariable, 'Numeric');
    return flowMemberTag(flowVariable, FLOW_STEP_MEMBERS.register);
  }

  function validateNumericFlow(diagram: DiagramMeta, state: { steps?: Step[]; parallels?: unknown[] } | null | undefined): void {
    const name = diagram.name || diagram.id;
    if (state && Array.isArray(state.parallels) && state.parallels.length) {
      throw new Error('Flow "' + name + '" uses numeric step mode, which cannot hold AND (parallel) branches. Remove them or split them into separate flows.');
    }
    const seen = new Map<number, string>();
    ((state && state.steps) || []).forEach(function(step) {
      const value = resolveStepValue(step);
      const label = 'step ' + (step.number || step.id);
      if (seen.has(value)) throw new Error('Flow "' + name + '" has step value ' + value + ' on both ' + seen.get(value) + ' and ' + label + '.');
      seen.set(value, label);
    });
  }

  function getFlowAddressRange(flow: DiagramMeta, steps: Step[]): FlowRange | null {
    if (!flow || flow.addressMode !== 'bool') return null;
    const maxStepNumber = (steps || []).reduce((max, step) => Math.max(max, Number(step.number) || 0), 0);
    const start = parseAddressBase(flow.baseMr, 'MR100').number;
    return { start, end: start + Math.max(1, maxStepNumber) * 2 - 1 };
  }

  function validateStepNumbers(steps: Step[], flowName: string): void {
    const seen = new Set<number>();
    (steps || []).forEach(function(step) {
      const stepNumber = Number(step.number);
      if (!Number.isInteger(stepNumber) || stepNumber < 1) throw new Error('Flow "' + flowName + '" has a step.number that is not >= 1.');
      if (seen.has(stepNumber)) throw new Error('Flow "' + flowName + '" has duplicate step.number ' + stepNumber + '.');
      seen.add(stepNumber);
    });
  }

  // reservedDiagrams: flows excluded from codegen. They are not generated, so their content is not
  // validated, but they keep their step addresses: a generated flow may not reuse them.
  export function validateUnitAddressConfig(context: PayloadContext, unitDiagrams: DiagramMeta[], reservedDiagrams: DiagramMeta[] = []): void {
    const boolFlows: BoolFlowRange[] = [];
    const usedWords = new Map<string, string>();
    const reservedIds = new Set((reservedDiagrams || []).map(diagram => diagram.id));
    const label = (diagram: DiagramMeta): string =>
      (diagram.name || diagram.id) + (reservedIds.has(diagram.id) ? ' (excluded from codegen)' : '');
    (unitDiagrams || []).concat(reservedDiagrams || []).forEach(function(diagram) {
      if (context.ensureFlowAddressConfig) context.ensureFlowAddressConfig(diagram, true);
      const data = context.loadDiagramData(diagram.id);
      const steps = ((data && data.state && data.state.steps) || []);
      const reserved = reservedIds.has(diagram.id);
      if (!reserved) validateStepNumbers(steps, diagram.name || diagram.id);

      if (diagram.addressMode === 'numeric' || diagram.addressMode === 'word') {
        // The step state lives in the flow variable, so two diagrams may not share one.
        const variable = flowVariableName(context.project, diagram);
        if (reserved && !variable) return;
        if (diagram.addressMode === 'numeric') {
          if (!reserved) validateNumericFlow(diagram, data && data.state);
          resolveStepVar(diagram, variable);
        } else {
          if (!reserved && steps.some(step => Number(step.number) > 32)) {
            throw new Error('Flow "' + (diagram.name || diagram.id) + '" uses word mode but has step.number > 32.');
          }
          requireFlowVariable(diagram, variable, 'Word');
        }
        const key = variable.toUpperCase();
        if (usedWords.has(key)) throw new Error('Flow variable ' + variable + ' is linked to both "' + usedWords.get(key) + '" and "' + label(diagram) + '" in the Flows sheet.');
        usedWords.set(key, label(diagram));
        return;
      }

      const range = getFlowAddressRange(diagram, steps);
      boolFlows.forEach(function(existing) {
        if (range && existing.range && range.start <= existing.range.end && existing.range.start <= range.end) {
          throw new Error('MR range overlap between "' + existing.name + '" and "' + label(diagram) + '".');
        }
      });
      boolFlows.push({ name: label(diagram), range });
    });
  }

  function normalizeCSharpSignal(context: PayloadContext, deviceTypeName: string, signal: DeviceSignal): DeviceSignal {
    const canonicalUnitSignals = new Map<string, DeviceSignal>((context.projectUnitStructSignals || []).map(item => [item.id, item]));
    const canonical = deviceTypeName === 'Unit Station' ? canonicalUnitSignals.get(signal && signal.id) : null;
    const normalized = Object.assign({}, signal || {}, canonical || {});
    const signalId = normalized.id || normalized.name || '';
    const signalName = normalized.name || signalId;
    return Object.assign({}, normalized, { id: signalId, name: signalName });
  }

  function getCSharpDeviceTypes(context: PayloadContext): DeviceType[] {
    return ((context.project && context.project.devices) || []).map(deviceType => {
      if (!deviceType) return deviceType;
      return Object.assign({}, deviceType, {
        signals: (deviceType.signals || []).map(signal => normalizeCSharpSignal(context, deviceType.name, signal))
      });
    });
  }

  function getCSharpSignalAddresses(context: PayloadContext, variable: ProjectVariable): Record<string, string> {
    const format = variable && (variable.format || variable.dataType || '');
    const deviceType = ((context.project && context.project.devices) || []).find(device => device && device.name === format);
    const rawAddresses = (variable && variable.signalAddresses) || {};
    if (!deviceType || !Array.isArray(deviceType.signals)) return Object.assign({}, rawAddresses);

    const signalAddresses: Record<string, string> = {};
    // Nested members are sent per leaf, keyed by path ("Sensor.Fwd"); the struct-typed member itself is not.
    GrafcetStudioStructNesting.flattenSignals(context.project.devices || [], deviceType).forEach(signal => {
      const normalized = signal.depth > 1 ? signal : normalizeCSharpSignal(context, deviceType.name, signal);
      const outputKey = normalized.name || normalized.id;
      if (!outputKey) return;
      const address = rawAddresses[normalized.name] || rawAddresses[signal && signal.name] || '';
      signalAddresses[outputKey] = address;
    });
    return signalAddresses;
  }

  function normalizeVariableFormat(variable: { format?: string; dataType?: string; structure?: string } | null | undefined): string {
    return String((variable && (variable.format || variable.dataType || variable.structure)) || '').trim();
  }

  function findMacroPortVariable(flowName: string, variables: DeviceVariable[]): DeviceVariable | null {
    if (!flowName) return null;
    const matches = (variables || []).filter(variable => variable && String(variable.label || (variable as any).name || '').trim().toLowerCase() === flowName.trim().toLowerCase());
    if (matches.length === 0) return null;
    if (matches.length > 1) throw new Error('Duplicate MacroPort variable name for MacroStep "' + flowName + '".');
    const variable = matches[0];
    const format = normalizeVariableFormat(variable as any);
    if (format !== 'MacroPort') throw new Error('MacroStep "' + flowName + '" has variable with same name but format/dataType/structure is "' + format + '", expected "MacroPort".');
    return variable;
  }

  function getCSharpVariables(context: PayloadContext, diagramState: DiagramState & { vars?: ProjectVariable[] }): DeviceVariable[] {
    const vars: DeviceVariable[] = [];
    const seen = new Set<string>();
    const add = function(variable: ProjectVariable | null | undefined): void {
      if (!variable || !variable.label) return;
      const signalAddresses = getCSharpSignalAddresses(context, variable);
      if (seen.has(variable.label)) return;
      seen.add(variable.label);
      vars.push({
        label: variable.label,
        format: normalizeVariableFormat(variable as any),
        address: variable.address || null,
        signalAddresses: signalAddresses,
        declarationMode: variable.declarationMode
      });
    };

    (diagramState.vars || []).forEach(add);
    if (context.ensureProjectVariables) {
      const grouped = context.ensureProjectVariables();
      (grouped.imported || []).forEach(add);
      (grouped.user || []).forEach(add);
    }
    Object.keys((context.project && context.project.unitConfig) || {}).forEach(key => {
      const cfg = context.project.unitConfig[key] || { label: key };
      const signalAddresses = Object.assign({}, cfg.signalAddresses || {});
      (context.unitSignals || []).forEach(signal => {
        if (!signal || !signal.id || !signal.path) return;
        const address = signal.path.split('.').reduce<unknown>((current, part) => {
          return current && typeof current === 'object' && (current as Record<string, unknown>)[part] != null
            ? (current as Record<string, unknown>)[part]
            : '';
        }, cfg) || '';
        if (address) signalAddresses[signal.name || signal.id] = String(address);
      });
      add({ label: cfg.label || key, format: 'Unit Station', address: null, signalAddresses });
    });
    (context.project.excelVars || []).forEach(add);
    return vars;
  }

  /**
   * Steps where the drawing branches: more than one way out, an AND bar before or after the step's transition, or a
   * transition that joins / splits steps without a bar. The generated step code cannot follow these yet.
   */
  export function findBranchSteps(
    state: { steps?: Step[]; connections?: Connection[]; parallels?: Array<{ id: string }> },
    transitions: Array<{ id: string; fromStepIds: string[]; toStepIds: string[] }>
  ): string[] {
    const bars = new Set((state.parallels || []).map(bar => bar.id));
    const ways = (id: string): string[] => (state.connections || []).filter(c => c.from === id && !!c.to).map(c => c.to || '');
    const byId = new Map(transitions.map(t => [t.id, t] as [string, typeof transitions[number]]));
    return (state.steps || []).filter(step => {
      const outs = ways(step.id);
      return outs.length > 1 || outs.some(out => {
        const transition = byId.get(out);
        return bars.has(out) || (!!transition && (transition.fromStepIds.length > 1 || transition.toStepIds.length > 1 || ways(out).some(to => bars.has(to))));
      });
    }).map(step => step.id);
  }

  export function buildCSharpFlow(context: PayloadContext, diagramId: string, platform?: string): FlowBuildResult {
    const diagram = (context.project.diagrams || []).find(item => item.id === diagramId) || ({ id: diagramId, name: diagramId, mode: '' } as DiagramMeta);
    const data = context.loadDiagramData(diagramId);
    const state = ((data && data.state) || { steps: [], transitions: [], connections: [], vars: [] }) as DiagramState & { vars?: ProjectVariable[] };
    if (context.ensureFlowAddressConfig) context.ensureFlowAddressConfig(diagram, true);
    const flowRef = flowVariable(context.project, diagram);
    const addressMode = String(diagram.addressMode || 'bool').toLowerCase();
    // The C# side reads the step state names from the diagram's tags (step register, sequence end).
    const stepTags = addressMode === 'word'
      ? (requireFlowVariable(diagram, flowRef, 'Word'),
        { activeWordTag: flowMemberTag(flowRef, FLOW_STEP_MEMBERS.active), completeWordTag: flowMemberTag(flowRef, FLOW_STEP_MEMBERS.complete) })
      : addressMode === 'numeric'
        ? { activeWordTag: resolveStepVar(diagram, flowRef), completeWordTag: '' }
        : { activeWordTag: '', completeWordTag: '' };
    const steps = (state.steps || []).map(step => {
      const address = resolveStepAddress(step, diagram, platform, flowRef);
      return {
        id: step.id || '',
        number: Number(step.number || 0),
        stepValue: diagram.addressMode === 'numeric' ? resolveStepValue(step) : 0,
        label: step.label || '',
        initial: !!step.initial,
        last: !!step.last,
        skip: !!step.skip,
        kind: step.kind || 'normal',
        macroFlowId: step.macroFlowId || null,
        execAddress: address.execAddress,
        doneAddress: address.doneAddress,
        actions: (step.actions || []).map(action => ({
          variable: action.variable || '',
          address: action.address || null,
          qualifier: action.qualifier || 'N',
          value: action.value != null && String(action.value).trim() !== '' ? String(action.value).trim() : null,
          // The row keeps the IEC text (T#500MS); C# reads it. A number is already ms.
          timeMs: typeof action.timeMs === 'number' && isFinite(action.timeMs) ? action.timeMs
            : typeof action.time === 'number' && isFinite(action.time) ? action.time : 0,
          time: typeof action.time === 'string' && action.time.trim() !== '' ? action.time.trim() : undefined
        }))
      };
    });
    const stepIds = new Set(steps.map(step => step.id));
    const transitions = (state.transitions || []).map((transition: Transition) => ({
      id: transition.id || '',
      label: transition.label || '',
      condition: transition.condition || '',
      fromStepIds: (state.connections || [])
        .filter((connection: Connection) => connection.to === transition.id && !!connection.from && stepIds.has(connection.from))
        .map((connection: Connection) => connection.from || ''),
      toStepIds: (state.connections || [])
        .filter((connection: Connection) => connection.from === transition.id && !!connection.to && stepIds.has(connection.to))
        .map((connection: Connection) => connection.to || '')
    }));

    const branchStepIds = findBranchSteps(state, transitions);

    const variables = getCSharpVariables(context, state);
    const macroPortVariable = String(diagram.diagramType || 'Macro').toLowerCase() === 'macrostep'
      ? findMacroPortVariable(diagram.name || diagramId, variables)
      : null;

    return {
      diagram: {
        id: diagram.id || diagramId,
        name: diagram.name || diagramId,
        mode: diagram.mode || '',
        controlState: diagram.controlState || diagram.mode || 'Auto',
        category: diagram.category || 'normal',
        orchestratorConfig: diagram.category === 'orchestrator' ? (diagram.orchestratorConfig || { elements: [] }) : undefined,
        unitId: diagram.unitId || '',
        unit: diagram.unit || '',
        diagramType: diagram.diagramType || 'Macro',
        addressMode: diagram.addressMode || 'bool',
        boolAddressMode: diagram.boolAddressMode || 'linear',
        baseMr: diagram.baseMr == null || diagram.baseMr === '' ? null : String(diagram.baseMr),
        activeWord: '',
        completeWord: '',
        activeWordTag: stepTags.activeWordTag,
        completeWordTag: stepTags.completeWordTag
      },
      steps,
      transitions,
      branchStepIds,
      macroPortVariable,
      variables,
      flowVariableName: flowRef ? flowRef.name : ''
    };
  }

  function normalizeFlowType(mode: unknown): string {
    const value = String(mode || '').trim().toLowerCase();
    return value === 'origin' ? 'origin' : 'auto';
  }

  function buildProjectInfo(context: PayloadContext) {
    const plcConfig = (context.project && context.project.plcConfig) || {};
    return {
      id: context.project.id || '',
      name: context.project.name || '',
      machineName: context.project.machineName || '',
      plc: {
        namePlc: String(plcConfig.type || plcConfig.name || context.project.plcName || context.project.machineName || '').trim(),
        deviceCode: String(plcConfig.deviceCode ?? '').trim()
      }
    };
  }

  function buildUnitsInfo(context: PayloadContext): UnitInfo[] {
    const units = (context.project.units || []).map(unit => ({
      id: unit.id || '',
      name: unit.name || unit.id || '',
      label: unit.name || unit.id || ''
    }));

    if ((context.project.diagrams || []).some(diagram => !diagram.unitId)) {
      units.push({ id: '__none__', name: 'No unit', label: 'No unit' });
    }

    return units;
  }

  function buildCSharpPayloadCore(
    context: PayloadContext,
    platform: string,
    unit: UnitInfo | null | undefined,
    flowsWithVariables: FlowBuildResult[]
  ): CodegenPayload {
    const ioMapping = getGeneratedIoMapping(context);
    assertValidIoMappingNames(ioMapping, platform);
    const allVars: DeviceVariable[] = [];
    const seenVars = new Set<string>();
    const addVar = (variable: DeviceVariable): void => {
      if (!variable || !variable.label || seenVars.has(variable.label)) return;
      seenVars.add(variable.label);
      allVars.push(variable);
    };

    const projectVars = getCSharpVariables(context, { steps: [], transitions: [], connections: [], vars: [] });
    const projectVarMap = new Map<string, DeviceVariable>();
    projectVars.forEach(v => {
      if (v && v.label) {
        projectVarMap.set(v.label, v);
        addVar(v);
      }
    });

    const flows = flowsWithVariables.map(flow => {
      (flow.variables || []).forEach(addVar);
      const flowVar = (flow.flowVariableName && projectVarMap.get(flow.flowVariableName)) || null;
      return {
        id: flow.diagram && flow.diagram.id,
        name: flow.diagram && flow.diagram.name,
        type: normalizeFlowType(flow.diagram && flow.diagram.mode),
        controlState: flow.diagram && (flow.diagram.controlState || flow.diagram.mode),
        category: flow.diagram && (flow.diagram.category || 'normal'),
        diagramType: flow.diagram && (flow.diagram.diagramType || 'Macro'),
        orchestratorConfig: flow.diagram && flow.diagram.category === 'orchestrator'
          ? (flow.diagram.orchestratorConfig || { elements: [] })
          : undefined,
        diagram: flow.diagram,
        steps: flow.steps,
        transitions: flow.transitions,
        branchStepIds: flow.branchStepIds,
        macroPortVariable: (flow as any).macroPortVariable || null,
        flowVariable: flowVar
      };
    });
    getCSharpVariables(context, { steps: [], transitions: [], connections: [], vars: [] }).forEach(addVar);


    const assets = context.getAssets();
    const units = unit
      ? [{
          id: unit.id || '',
          name: unit.name || unit.id || '',
          label: unit.label || unit.name || unit.id || ''
        }]
      : buildUnitsInfo(context);

    return {
      platform,
      deviceLibraryPath: assets.deviceLibraryPath,
      templateRootPath: assets.templateRootPath,
      templateProfile: assets.templateProfile || 'simple',
      outputPath: assets.outputPath,
      project: buildProjectInfo(context),
      unit: unit ? {
        id: unit.id || '',
        name: unit.name || unit.id || '',
        label: unit.label || unit.name || unit.id || ''
      } : undefined,
      units,
      flows,
      variables: allVars,
      deviceTypes: getCSharpDeviceTypes(context),
      ioMapping,
      unitConfig: JSON.parse(JSON.stringify((context.project && context.project.unitConfig) || {}))
    };
  }

  /** Copy of the IO mapping to generate: a row shown as unmatched is never wired, whatever variable it holds. */
  function getGeneratedIoMapping(context: PayloadContext): GrafcetStudioProject.IOMapping {
    const io: GrafcetStudioProject.IOMapping = JSON.parse(JSON.stringify((context.project && context.project.ioMapping) || { physicalIOs: [], entries: [] }));
    (io.entries || []).forEach(entry => { if (entry && entry.status === 'unmatched') entry.appVariable = ''; });
    return io;
  }

  // Keyence IOMapping.mnm writes each mapped row as "name -> OUT address" (or the reverse) and parses
  // the left side as an expression, so a name or address with a space breaks codegen. List every
  // bad row at once instead of failing on the first generated line. A mapped value may itself be an
  // expression ("A & !B"), so each operand is checked, not the whole string.
  function isValidMappingOperand(value: string): boolean {
    const parts = value.split(/[&|()!]/).map(part => part.trim()).filter(Boolean);
    return parts.length > 0 && parts.every(part => isValidTagName(part.replace(/\^[PF]$/i, '')));
  }

  function assertValidIoMappingNames(io: GrafcetStudioProject.IOMapping, platform: string): void {
    if (String(platform || '').toLowerCase() !== 'keyence') return;
    const byId = new Map((io.physicalIOs || []).map(p => [p.id, p] as [string, GrafcetStudioProject.PhysicalIO]));
    const problems: string[] = [];
    (io.entries || []).forEach(entry => {
      const appVariable = String(entry && entry.appVariable || '').trim();
      const physical = entry && byId.get(entry.physicalIOId);
      if (!appVariable || !physical) return;
      const address = String(physical.plcAddress || '').trim();
      const row = (physical.deviceTag || physical.id) + (address ? ' (' + address + ')' : '');
      if (!isValidMappingOperand(appVariable)) problems.push(row + ': variable "' + appVariable + '"');
      if (address && !isValidMappingOperand(address)) problems.push(row + ': PLC address "' + address + '"');
    });
    if (problems.length) {
      throw new Error('IO Mapping has names the Keyence generator cannot use (use only ' + TAG_NAME_RULE + '): ' + problems.join('; ') + '.');
    }
  }

  export function isExcludedFromCodegen(diagram: DiagramMeta | null | undefined): boolean {
    return !!diagram && diagram.excludeFromCodegen === true;
  }

  function unitDisplayName(context: PayloadContext, unitId: string): string {
    if (!unitId || unitId === '__none__') return 'No unit';
    const unit = (context.project.units || []).find(item => item.id === unitId);
    return unit ? (unit.name || unit.id) : unitId;
  }

  // A unit whose flows are all excluded has nothing to generate.
  function assertUnitHasGeneratedFlows(context: PayloadContext, unitId: string, unitDiagrams: DiagramMeta[]): void {
    if (unitDiagrams.length && unitDiagrams.every(isExcludedFromCodegen)) {
      throw new Error('Unit "' + unitDisplayName(context, unitId) + '" has no flow to generate: every flow is excluded from codegen.');
    }
  }

  // A generated flow (a Macro or an orchestrator) may not call a flow that is excluded from codegen:
  // the macro step would point at a flow the generator never sees.
  function assertNoCallsToExcludedFlows(context: PayloadContext, generatedDiagrams: DiagramMeta[]): void {
    const byId = new Map((context.project.diagrams || []).map(diagram => [diagram.id, diagram] as [string, DiagramMeta]));
    generatedDiagrams.forEach(diagram => {
      const data = context.loadDiagramData(diagram.id);
      ((data && data.state && data.state.steps) || []).forEach(step => {
        if (step.kind !== 'macro' || !step.macroFlowId) return;
        const target = byId.get(step.macroFlowId);
        if (!isExcludedFromCodegen(target)) return;
        const caller = (diagram.category === 'orchestrator' ? 'Orchestrator flow "' : 'Flow "') + (diagram.name || diagram.id) + '"';
        const stepName = 'S' + (step.number != null ? step.number : step.id);
        throw new Error(caller + ' (' + stepName + ') calls flow "' + (target!.name || target!.id) + '", which is excluded from codegen.');
      });
    });
  }

  // Keeps only the picked diagrams, plus every MacroStep flow they call: the generator rejects a
  // macro step whose target flow is missing from the payload.
  function filterUnitDiagrams(context: PayloadContext, unitDiagrams: DiagramMeta[], diagramIds: string[]): DiagramMeta[] {
    const byId = new Map(unitDiagrams.map(diagram => [diagram.id, diagram] as [string, DiagramMeta]));
    const included = new Set<string>();
    const queue = diagramIds.filter(id => byId.has(id));
    while (queue.length) {
      const id = queue.shift()!;
      if (included.has(id)) continue;
      included.add(id);
      const data = context.loadDiagramData(id);
      ((data && data.state && data.state.steps) || []).forEach(step => {
        if (step.kind === 'macro' && step.macroFlowId && byId.has(step.macroFlowId)) queue.push(step.macroFlowId);
      });
    }
    return unitDiagrams.filter(diagram => included.has(diagram.id));
  }

  export function buildCSharpUnitPayload(context: PayloadContext, platform: string, unitId: string, diagramIds?: string[]): CodegenPayload {
    const units = context.project.units || [];
    const selectedUnit = unitId && unitId !== '__none__'
      ? units.find(unit => unit.id === unitId)
      : null;
    const allUnitDiagrams = (context.project.diagrams || []).filter(diagram =>
      unitId === '__none__' ? !diagram.unitId : diagram.unitId === unitId
    );
    assertUnitHasGeneratedFlows(context, unitId, allUnitDiagrams);
    const generatedDiagrams = allUnitDiagrams.filter(diagram => !isExcludedFromCodegen(diagram));
    const excludedDiagrams = allUnitDiagrams.filter(isExcludedFromCodegen);
    const unitDiagrams = diagramIds ? filterUnitDiagrams(context, generatedDiagrams, diagramIds) : generatedDiagrams;
    if (diagramIds && !unitDiagrams.length) throw new Error('No diagram selected for this unit.');
    assertNoCallsToExcludedFlows(context, unitDiagrams);
    validateUnitAddressConfig(context, unitDiagrams, excludedDiagrams);

    const flowResults = unitDiagrams.map(diagram => buildCSharpFlow(context, diagram.id, platform));
    const unit = {
      id: selectedUnit ? (selectedUnit.id || '') : (unitId || ''),
      name: selectedUnit ? (selectedUnit.name || selectedUnit.id || '') : (unitId === '__none__' ? 'No unit' : ''),
      label: selectedUnit ? (selectedUnit.name || selectedUnit.id || '') : (unitId === '__none__' ? 'No unit' : '')
    };

    return buildCSharpPayloadCore(context, platform, unit, flowResults);
  }

  export function buildCSharpProjectPayload(context: PayloadContext, platform: string): CodegenPayload {
    const allDiagrams = context.project.diagrams || [];
    const flowsByUnit = new Map<string, DiagramMeta[]>();

    allDiagrams.forEach(diagram => {
      const key = diagram.unitId || '__none__';
      const list = flowsByUnit.get(key) || [];
      list.push(diagram);
      flowsByUnit.set(key, list);
    });

    flowsByUnit.forEach((unitDiagrams, unitId) => assertUnitHasGeneratedFlows(context, unitId, unitDiagrams));

    const generatedDiagrams = allDiagrams.filter(diagram => !isExcludedFromCodegen(diagram));
    assertNoCallsToExcludedFlows(context, generatedDiagrams);
    flowsByUnit.forEach(unitDiagrams => {
      validateUnitAddressConfig(
        context,
        unitDiagrams.filter(diagram => !isExcludedFromCodegen(diagram)),
        unitDiagrams.filter(isExcludedFromCodegen)
      );
    });

    const flowResults = generatedDiagrams.map(diagram => buildCSharpFlow(context, diagram.id, platform));
    return buildCSharpPayloadCore(context, platform, null, flowResults);
  }

  // diagramIds limits a single-unit payload to those diagrams; it is ignored for '__all__'.
  export function buildCSharpPayload(context: PayloadContext, platform: string, unitId?: string, diagramIds?: string[]): CodegenPayload {
    if (context.syncVariableSignalAddressesFromDeviceTypes && context.syncVariableSignalAddressesFromDeviceTypes()) {
      if (context.saveProject) context.saveProject();
    }
    if (unitId === '__all__') return buildCSharpProjectPayload(context, platform);
    const resolvedUnitId = unitId || (context.getDefaultUnitId ? context.getDefaultUnitId() : '') || '';
    return buildCSharpUnitPayload(context, platform, resolvedUnitId, diagramIds);
  }

  export interface CodegenPayloadApi {
    buildCSharpPayload(context: PayloadContext, platform: string, unitId?: string, diagramIds?: string[]): CodegenPayload;
    buildCSharpFlow(context: PayloadContext, diagramId: string, platform?: string): FlowBuildResult;
    buildCSharpUnitPayload(context: PayloadContext, platform: string, unitId: string, diagramIds?: string[]): CodegenPayload;
    buildCSharpProjectPayload(context: PayloadContext, platform: string): CodegenPayload;
    validateUnitAddressConfig(context: PayloadContext, unitDiagrams: DiagramMeta[], reservedDiagrams?: DiagramMeta[]): void;
    isExcludedFromCodegen(diagram: DiagramMeta | null | undefined): boolean;
    resolveStepAddress(step: Step, flow: DiagramMeta, platform?: string, flowVariable?: FlowVariableArg): ResolvedStepAddress;
    flowVariableName(project: Project | null | undefined, diagram: DiagramMeta | null | undefined): string;
    flowVariable(project: Project | null | undefined, diagram: DiagramMeta | null | undefined): FlowVariableRef | null;
    flowMemberTag(flowVariable: FlowVariableArg, member: string): string;
    resolveStepValue(step: Step): number;
  }

  export const api: CodegenPayloadApi = {
    buildCSharpPayload,
    buildCSharpFlow,
    buildCSharpUnitPayload,
    buildCSharpProjectPayload,
    validateUnitAddressConfig,
    isExcludedFromCodegen,
    resolveStepAddress,
    flowVariableName,
    flowVariable,
    flowMemberTag,
    resolveStepValue
  };
}

GrafcetStudioInterop.registerBridge('codegenPayload', GrafcetStudioCodegenPayload.api);







