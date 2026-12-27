using System.ComponentModel;
using System.Text.Json.Nodes;
using GrafcetStudio.Mcp.Contracts;
using ModelContextProtocol.Server;

namespace GrafcetStudio.Mcp;

/// <summary>
/// Read and check tools (docs/DESIGN_MCP.md, P3). They only read: nothing is written to the project or to disk.
/// The first read of each kind of data asks the user in GrafcetStudio; a denied or unanswered request comes back as a tool error.
/// </summary>
[McpServerToolType]
public sealed class ProjectTools
{
    private const string PermissionNote = " The first time, GrafcetStudio asks the user to allow sharing this data; the call waits for that answer (up to about 45 s).";

    private const string ConventionsNote = " Judge it by get_conventions (this app's rules, such as the last step returning to the initial step without a drawn connection), not by textbook GRAFCET.";

    private readonly AppConnection _app;

    public ProjectTools(AppConnection app)
    {
        _app = app;
    }

    [McpServerTool(Name = McpPipeMethods.GetProjectSummary, ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Description("Summary of the open GrafcetStudio project: name, number of units, diagrams (Macro / MacroStep), variables and IO points, and the PLC platform." + PermissionNote)]
    public Task<string> GetProjectSummary(CancellationToken cancellationToken)
        => CallAsync(McpPipeMethods.GetProjectSummary, null, cancellationToken);

    [McpServerTool(Name = McpPipeMethods.ListUnits, ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Description("Units (machine sections) of the project, with id and name. Diagrams belong to a unit." + PermissionNote)]
    public Task<string> ListUnits(CancellationToken cancellationToken)
        => CallAsync(McpPipeMethods.ListUnits, null, cancellationToken);

    [McpServerTool(Name = McpPipeMethods.ListDiagrams, ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Description("GRAFCET diagrams (flows) of the project: id, name, unit, type (Macro or MacroStep), category and step address mode. Use the id with get_diagram and review_diagram." + PermissionNote)]
    public Task<string> ListDiagrams(
        [Description("Only diagrams of this unit id (from list_units). Omit for all diagrams.")] string? unitId = null,
        CancellationToken cancellationToken = default)
        => CallAsync(McpPipeMethods.ListDiagrams, Args(("unitId", unitId)), cancellationToken);

    [McpServerTool(Name = McpPipeMethods.GetDiagram, ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Description("One diagram in full: steps (number, actions), transitions (conditions), connections, and the structural findings of the built-in review." + ConventionsNote + PermissionNote)]
    public Task<string> GetDiagram(
        [Description("Diagram id from list_diagrams (a unique diagram name also works).")] string diagramId,
        CancellationToken cancellationToken = default)
        => CallAsync(McpPipeMethods.GetDiagram, Args(("diagramId", diagramId)), cancellationToken);

    [McpServerTool(Name = McpPipeMethods.ListVariables, ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Description("Project variables: name, data type or device type, address, signal addresses and comment." + PermissionNote)]
    public Task<string> ListVariables(
        [Description("Only variables whose name or comment contains this text (case ignored). Omit for all.")] string? search = null,
        CancellationToken cancellationToken = default)
        => CallAsync(McpPipeMethods.ListVariables, Args(("search", search)), cancellationToken);

    [McpServerTool(Name = McpPipeMethods.GetIoMapping, ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Description("Physical IO points of the PLC and the variable mapped to each one." + PermissionNote)]
    public Task<string> GetIoMapping(CancellationToken cancellationToken)
        => CallAsync(McpPipeMethods.GetIoMapping, null, cancellationToken);

    [McpServerTool(Name = McpPipeMethods.ListDeviceTypes, ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Description("Device types (Struct Data) that already exist in the project, such as Cylinder or Motor." + PermissionNote)]
    public Task<string> ListDeviceTypes(CancellationToken cancellationToken)
        => CallAsync(McpPipeMethods.ListDeviceTypes, null, cancellationToken);

    [McpServerTool(Name = McpPipeMethods.GetPlcConfig, ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Description("PLC settings: PLC type, platform, and the step address mode of each diagram (bool or word, base address). Network settings are never shared." + PermissionNote)]
    public Task<string> GetPlcConfig(CancellationToken cancellationToken)
        => CallAsync(McpPipeMethods.GetPlcConfig, null, cancellationToken);

    [McpServerTool(Name = McpPipeMethods.GetFlowRelations, ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Description("Flow Relations of the linked Excel workbook (sheets Flows, Relations, Cases): which flow waits for which signal, and the problems found in them. Needs a workbook linked to the project." + PermissionNote)]
    public Task<string> GetFlowRelations(
        [Description("Only relations of this flow code (rows where it is the target or the source). Omit for all.")] string? flow = null,
        CancellationToken cancellationToken = default)
        => CallAsync(McpPipeMethods.GetFlowRelations, Args(("flow", flow)), cancellationToken);

    [McpServerTool(Name = McpPipeMethods.GetMonitorSymbols, ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Description("What a monitoring screen (the \"Monitoring\" tab, an operator view of the machine) can be drawn from: every kind of symbol with the variable it takes, its settings with their limits, its size, " +
                 "where carried items are fixed and the names of its pipe ports, plus the layout rules. Contains no project data. Read it before designing a screen.")]
    public Task<string> GetMonitorSymbols(CancellationToken cancellationToken)
        => CallAsync(McpPipeMethods.GetMonitorSymbols, null, cancellationToken);

    [McpServerTool(Name = McpPipeMethods.GetMonitorScreens, ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Description("Monitoring screens of the project. Without screenId: the screens, and the devices with the symbol suggested for each and the screens it is already on. " +
                 "With screenId: every item of that screen in drawing order (the last one is on top) with the box it takes, and the revision of the screen. " +
                 "Names listed under \"withheld\" have a value that was not shared: leave those settings alone." + PermissionNote)]
    public Task<string> GetMonitorScreens(
        [Description("Id of one screen (a unique name also works). Omit for the list of screens and devices.")] string? screenId = null,
        CancellationToken cancellationToken = default)
        => CallAsync(McpPipeMethods.GetMonitorScreens, Args(("screenId", screenId)), cancellationToken);

    [McpServerTool(Name = McpPipeMethods.ReviewDiagram, ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Description("Runs GrafcetStudio's structural review of one diagram (unreachable steps, dangling transitions, unknown variables...) and returns its errors and warnings." + ConventionsNote + PermissionNote)]
    public Task<string> ReviewDiagram(
        [Description("Diagram id from list_diagrams (a unique diagram name also works).")] string diagramId,
        CancellationToken cancellationToken = default)
        => CallAsync(McpPipeMethods.ReviewDiagram, Args(("diagramId", diagramId)), cancellationToken);

    [McpServerTool(Name = McpPipeMethods.ValidateProject, ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Description("Runs the checks that Generate runs, for every unit (missing addresses, MacroStep rules, step numbers, device actions...), plus the structural review of every diagram. Writes nothing." + ConventionsNote + PermissionNote)]
    public Task<string> ValidateProject(
        [Description("Target platform: \"keyence\" (default) or \"siemens-lad\".")] string? platform = null,
        CancellationToken cancellationToken = default)
        => CallAsync(McpPipeMethods.ValidateProject, Args(("platform", platform)), cancellationToken);

    [McpServerTool(Name = McpPipeMethods.GeneratePreview, ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Description("Generates the PLC code of one unit and returns it for reading. No file is written and nothing is sent to a PLC or TIA Portal. Large output is cut; ask for one file to read it whole. The generated code has a permission of its own (shown to the user as \"Code PLC sinh ra\"): the user may allow the project data and still deny the code; then do not retry, review the diagrams instead." + ConventionsNote + PermissionNote)]
    public Task<string> GeneratePreview(
        [Description("Target platform: \"keyence\" (Keyence mnemonic list) or \"siemens-lad\" (Siemens LAD SimaticML).")] string platform,
        [Description("Unit id from list_units. Omit for the first unit.")] string? unitId = null,
        [Description("Return only the generated file whose path contains this text, in full.")] string? file = null,
        CancellationToken cancellationToken = default)
        => CallAsync(McpPipeMethods.GeneratePreview, Args(("platform", platform), ("unitId", unitId), ("file", file)), cancellationToken);

    private async Task<string> CallAsync(string method, JsonObject? args, CancellationToken cancellationToken)
    {
        var result = await _app.CallAsync(method, args, cancellationToken);
        return result?.ToJsonString() ?? "null";
    }

    private static JsonObject Args(params (string Name, string? Value)[] values)
    {
        var args = new JsonObject();
        foreach (var (name, value) in values)
        {
            if (!string.IsNullOrWhiteSpace(value)) args[name] = value.Trim();
        }
        return args;
    }
}
