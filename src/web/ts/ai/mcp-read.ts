// What the MCP read tools return (docs/DESIGN_MCP.md, P3). Pure logic, no DOM: the page glue (editor/mcp-tools.ts)
// passes the project in and sends the result out after the user allowed it. Every text goes through the sanitizer:
// no local path, no secret, no network setting (PLC IP / port) ever leaves the app.
namespace GrafcetStudioMcpRead {
  type Project = GrafcetStudioProject.Project;
  type DiagramMeta = GrafcetStudioProject.DiagramMeta;

  /** Every kind of project data a tool can share; validate_project and generate_preview need all of them. */
  export const ALL_DATA_SCOPES = ['project', 'unit', 'diagram', 'step', 'variable', 'io', 'structure'];

  /** The generated PLC code. A permission of its own: allowing every kind of project data never lets the AI read the code. */
  export const CODE_SCOPE = 'code';

  /** Every scope a tool may ask for. */
  export const KNOWN_SCOPES = ALL_DATA_SCOPES.concat([CODE_SCOPE]);

  export interface ToolSpec {
    /** Permission scopes the user must allow (see AI_SCOPE_LABELS). */
    scopes: string[];
    /** Title of the permission card. */
    title: string;
  }

  export const TOOLS: Record<string, ToolSpec> = {
    get_project_summary: { scopes: ['project'], title: 'AI wants the project summary' },
    list_units: { scopes: ['unit'], title: 'AI wants the list of units' },
    list_diagrams: { scopes: ['diagram'], title: 'AI wants the list of diagrams' },
    get_diagram: { scopes: ['step'], title: 'AI wants to read a diagram' },
    list_variables: { scopes: ['variable'], title: 'AI wants the variables' },
    get_io_mapping: { scopes: ['io'], title: 'AI wants the IO mapping' },
    list_device_types: { scopes: ['structure'], title: 'AI wants the device types' },
    get_plc_config: { scopes: ['project'], title: 'AI wants the PLC settings' },
    get_flow_relations: { scopes: ['diagram'], title: 'AI wants the Flow Relations' },
    review_diagram: { scopes: ['step'], title: 'AI wants the review of a diagram' },
    validate_project: { scopes: ALL_DATA_SCOPES, title: 'AI wants to check the whole project' },
    generate_preview: { scopes: ALL_DATA_SCOPES.concat([CODE_SCOPE]), title: 'AI wants to read the generated code' },
    // What the app can draw, nothing of the project.
    get_monitor_symbols: { scopes: [], title: 'AI reads the monitoring symbols' },
    get_monitor_screens: { scopes: ['variable', 'diagram'], title: 'AI wants the monitoring screens' },
    // No permission card: the proposal itself is shown in the AI Preview panel, and nothing changes until Apply.
    submit_proposal: { scopes: [], title: 'AI proposes a change' },
    get_proposal_status: { scopes: [], title: 'AI asks what happened to its proposal' }
  };

  const MAX_ITEMS = 5000;

  function text(value: unknown): string {
    return GrafcetStudioAISanitizer.safeText(value) || '';
  }

  function argText(args: Record<string, unknown> | null | undefined, name: string): string {
    const value = args ? args[name] : undefined;
    return typeof value === 'string' ? value.trim() : '';
  }

  export function argString(args: Record<string, unknown> | null | undefined, name: string): string {
    return argText(args, name);
  }

  function allVariables(project: Project): GrafcetStudioProject.ProjectVariable[] {
    const buckets = project.variables || { imported: [], user: [] };
    const seen: Record<string, boolean> = {};
    const result: GrafcetStudioProject.ProjectVariable[] = [];
    ([] as GrafcetStudioProject.ProjectVariable[])
      .concat(buckets.imported || [], buckets.user || [], project.excelVars || [])
      .forEach(function(v) {
        const key = v && v.label ? String(v.label).toLowerCase() : '';
        if (!key || seen[key]) return;
        seen[key] = true;
        result.push(v);
      });
    return result;
  }

  function diagramKind(diagram: DiagramMeta): string {
    return String(diagram.diagramType || 'Macro');
  }

  export function projectSummary(project: Project, platform: string): Record<string, unknown> {
    const diagrams = project.diagrams || [];
    const io = project.ioMapping || { physicalIOs: [], entries: [] };
    const mapped = (io.entries || []).filter(function(e) { return e && e.appVariable; }).length;
    return {
      name: text(project.name),
      machineName: text(project.machineName),
      platform: text(platform),
      plc: text((project.plcConfig && (project.plcConfig.type || project.plcConfig.name)) || project.plcName),
      workbookLinked: !!(project.workbookLink && project.workbookLink.path),
      counts: {
        units: (project.units || []).length,
        diagrams: diagrams.length,
        macroDiagrams: diagrams.filter(function(d) { return diagramKind(d) === 'Macro'; }).length,
        macroStepDiagrams: diagrams.filter(function(d) { return diagramKind(d) === 'MacroStep'; }).length,
        orchestratorDiagrams: diagrams.filter(function(d) { return d.category === 'orchestrator'; }).length,
        excludedFromCodegen: diagrams.filter(function(d) { return !!d.excludeFromCodegen; }).length,
        variables: allVariables(project).length,
        deviceTypes: (project.devices || []).length,
        ioPoints: (io.physicalIOs || []).length,
        ioPointsMapped: mapped
      }
    };
  }

  export function units(project: Project): Array<Record<string, unknown>> {
    const diagrams = project.diagrams || [];
    return (project.units || []).map(function(unit) {
      return {
        id: text(unit.id),
        name: text(unit.name) || text(unit.id),
        diagramCount: diagrams.filter(function(d) { return d.unitId === unit.id; }).length
      };
    }).filter(function(u) { return u.id; });
  }

  export function diagrams(project: Project, args?: Record<string, unknown>): GrafcetStudioProject.DiagramInfo[] {
    const unitId = argText(args, 'unitId');
    return (project.diagrams || [])
      .filter(function(d) { return !unitId || d.unitId === unitId; })
      .map(function(d) { return GrafcetStudioAISanitizer.sanitizeDiagram(d); })
      .filter(function(d): d is GrafcetStudioProject.DiagramInfo { return d !== null; });
  }

  /** The diagram a tool names by id, or by a name no other diagram has. Throws a message the AI can act on. */
  export function findDiagram(project: Project, idOrName: string): DiagramMeta {
    const wanted = String(idOrName || '').trim();
    if (!wanted) throw new Error('diagramId is required. Call list_diagrams to get the ids.');
    const all = project.diagrams || [];
    const byId = all.find(function(d) { return d.id === wanted; });
    if (byId) return byId;
    const byName = all.filter(function(d) { return String(d.name || '').toLowerCase() === wanted.toLowerCase(); });
    if (byName.length === 1) return byName[0];
    if (byName.length > 1) throw new Error('More than one diagram is named "' + wanted + '". Use its id from list_diagrams.');
    throw new Error('No diagram with id or name "' + wanted + '". Call list_diagrams to get the ids.');
  }

  export function variables(project: Project, args?: Record<string, unknown>): GrafcetStudioProject.ProjectVariable[] {
    const search = argText(args, 'search').toLowerCase();
    const list = GrafcetStudioAISanitizer.sanitizeVariables(allVariables(project), MAX_ITEMS);
    if (!search) return list;
    return list.filter(function(v) {
      return String(v.label || '').toLowerCase().indexOf(search) >= 0 || String(v.comment || '').toLowerCase().indexOf(search) >= 0;
    });
  }

  export function ioMapping(project: Project): GrafcetStudioProject.IOMapping {
    return GrafcetStudioAISanitizer.sanitizeIoMapping(project, MAX_ITEMS);
  }

  /** Device types with their members; local file paths of nested types never leave. */
  export function deviceTypes(project: Project): Array<Record<string, unknown>> {
    return (project.devices || []).map(function(device) {
      const signals = (device.signals || []).map(function(signal) {
        const item: Record<string, unknown> = { name: text(signal.name), dataType: text(signal.dataType) };
        const varType = text(signal.varType || signal.ioType);
        if (varType) item.varType = varType;
        const comment = text(signal.comment);
        if (comment) item.comment = comment;
        if (signal.appOnly) item.appOnly = true;
        return item;
      }).filter(function(item) { return item.name; });
      return { name: text(device.name), signals };
    }).filter(function(device) { return device.name; });
  }

  /** PLC type and the step address mode of every diagram. The PLC IP address and port are left out on purpose. */
  export function plcConfig(project: Project, platform: string): Record<string, unknown> {
    const plc = project.plcConfig || {};
    const deviceCode = plc.deviceCode === undefined || plc.deviceCode === null ? '' : text(String(plc.deviceCode));
    return {
      platform: text(platform),
      plc: text(plc.type || plc.name || project.plcName),
      deviceCode,
      diagrams: (project.diagrams || []).map(function(d) {
        const item: Record<string, unknown> = {
          id: text(d.id),
          name: text(d.name),
          addressMode: text(d.addressMode) || 'bool'
        };
        ['boolAddressMode', 'activeWord', 'completeWord', 'activeWordTag', 'completeWordTag'].forEach(function(key) {
          const value = text(d[key]);
          if (value) item[key] = value;
        });
        if (typeof d.baseMr === 'number') item.baseMr = d.baseMr;
        else if (text(d.baseMr)) item.baseMr = text(d.baseMr);
        return item;
      })
    };
  }

  function scrubDeep(value: unknown): unknown {
    if (typeof value === 'string') return value.replace(/(?:[A-Za-z]:[\\/]|\\\\)[^\s"'<>|;,]*/g, '<path>');
    if (Array.isArray(value)) return value.map(scrubDeep);
    if (value && typeof value === 'object') {
      const result: Record<string, unknown> = {};
      Object.keys(value as Record<string, unknown>).forEach(function(key) { result[key] = scrubDeep((value as Record<string, unknown>)[key]); });
      return result;
    }
    return value;
  }

  function same(a: unknown, b: unknown): boolean {
    return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  }

  /** The workbook's relations and their problems; only the flow's own rows when a flow code is given. No file path or hash. */
  export function flowRelations(model: GrafcetStudioFlowRelations.Model, issues: GrafcetStudioFlowRelations.Issue[], args?: Record<string, unknown>): Record<string, unknown> {
    const flow = argText(args, 'flow');
    if (flow && !model.flows.some(function(f) { return same(f.code, flow); })) {
      throw new Error('No flow with code "' + flow + '" in the Flows sheet. Flows: ' + model.flows.map(function(f) { return f.code; }).join(', ') + '.');
    }
    const relations = flow
      ? model.relations.filter(function(r) { return same(r.source, flow) || r.targets.some(function(t) { return same(t, flow); }); })
      : model.relations;
    const found = flow ? issues.filter(function(i) { return !i.flows || !i.flows.length || i.flows.some(function(f) { return same(f, flow); }); }) : issues;
    return scrubDeep({
      flows: model.flows,
      relations,
      cases: model.cases,
      normalCase: model.normalCase,
      flowSignals: model.flowSignals,
      externalSignals: model.externalSignals.map(function(s) { return { name: s.name, dataType: s.dataType, address: s.address, comment: s.comment, declared: s.declared }; }),
      issues: found.map(function(i) { return { severity: i.severity, sheet: i.sheet, row: i.row, check: i.check, message: i.message, flows: i.flows, blocking: i.blocking }; }),
      conventions: 'Each relation row gives the target flows a condition under Var (Start, Interlock or Wait; for Wait, "step" is the step that waits). ' +
        'Rows with the same target, var, case and orGroup are OR-ed; the groups are AND-ed; an empty orGroup stands alone. ' +
        'A signal like S3.Done means the source flow has finished its step 3. Edits are made in GrafcetStudio (Tools > Flow Relations), not here.'
    }) as Record<string, unknown>;
  }

  export const api = {
    ALL_DATA_SCOPES, CODE_SCOPE, KNOWN_SCOPES, TOOLS, argString, projectSummary, units, diagrams, findDiagram, variables, ioMapping, deviceTypes, plcConfig, flowRelations
  };
}
