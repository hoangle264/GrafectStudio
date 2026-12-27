using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace GrafcetStudio.Mcp.Contracts;

/// <summary>
/// Protocol between GrafcetStudio.Mcp.exe and the running app: a named pipe, one request per connection,
/// each message one line of JSON. The pipe is created CurrentUserOnly, so other Windows accounts cannot connect.
/// </summary>
public static class McpPipeProtocol
{
    public const int Version = 1;

    /// <summary>Overrides the pipe name on both sides (tests, or two dev builds side by side).</summary>
    public const string PipeNameEnvironmentVariable = "GRAFCETSTUDIO_MCP_PIPE";

    /// <summary>Process name of the WPF app, used to tell "app not running" from "MCP turned off".</summary>
    public const string AppProcessName = "GrafcetStudio.App";

    public static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public static string DefaultPipeName()
    {
        var overrideName = Environment.GetEnvironmentVariable(PipeNameEnvironmentVariable);
        if (!string.IsNullOrWhiteSpace(overrideName)) return overrideName.Trim();
        return "GrafcetStudio.Mcp.v" + Version + "." + SafeName(Environment.UserName);
    }

    private static string SafeName(string value)
    {
        var builder = new StringBuilder(value.Length);
        foreach (var ch in value) builder.Append(char.IsAsciiLetterOrDigit(ch) || ch is '_' or '-' or '.' ? ch : '_');
        return builder.Length == 0 ? "user" : builder.ToString();
    }
}

/// <summary>Methods the app answers over the pipe. Each one has the name of the MCP tool that calls it.</summary>
public static class McpPipeMethods
{
    public const string GetStatus = "get_status";

    // Read tools: answered by the editor page, which asks the user before any project data leaves the app.
    public const string GetProjectSummary = "get_project_summary";
    public const string ListUnits = "list_units";
    public const string ListDiagrams = "list_diagrams";
    public const string GetDiagram = "get_diagram";
    public const string ListVariables = "list_variables";
    public const string GetIoMapping = "get_io_mapping";
    public const string ListDeviceTypes = "list_device_types";
    public const string GetPlcConfig = "get_plc_config";
    public const string GetFlowRelations = "get_flow_relations";

    // Monitoring screens ("Monitoring" tab): what can be drawn, and what is drawn already.
    public const string GetMonitorSymbols = "get_monitor_symbols";
    public const string GetMonitorScreens = "get_monitor_screens";

    // Checks and code preview.
    public const string ReviewDiagram = "review_diagram";
    public const string ValidateProject = "validate_project";
    public const string GeneratePreview = "generate_preview";

    // Proposals: shown to the user in the AI Preview panel; only the user's Apply changes the project.
    public const string SubmitProposal = "submit_proposal";
    public const string GetProposalStatus = "get_proposal_status";

    /// <summary>Methods the editor page answers by itself; validate_project and generate_preview also run the C# generator.</summary>
    public static readonly IReadOnlyList<string> PageTools = new[]
    {
        GetProjectSummary, ListUnits, ListDiagrams, GetDiagram, ListVariables, GetIoMapping,
        ListDeviceTypes, GetPlcConfig, GetFlowRelations, GetMonitorSymbols, GetMonitorScreens, ReviewDiagram, SubmitProposal, GetProposalStatus
    };
}

public sealed class McpPipeRequest
{
    public string Id { get; set; } = string.Empty;
    public string Method { get; set; } = string.Empty;
    public JsonObject? Params { get; set; }
}

public sealed class McpPipeResponse
{
    public string Id { get; set; } = string.Empty;
    public bool Ok { get; set; }
    public JsonNode? Result { get; set; }
    public string? Error { get; set; }

    public static McpPipeResponse Success(string id, JsonNode? result) => new() { Id = id, Ok = true, Result = result };

    public static McpPipeResponse Failure(string id, string error) => new() { Id = id, Ok = false, Error = error };
}
