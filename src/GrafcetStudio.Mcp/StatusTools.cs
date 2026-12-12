using System.ComponentModel;
using System.Text.Json.Nodes;
using GrafcetStudio.Mcp.Contracts;
using ModelContextProtocol.Server;

namespace GrafcetStudio.Mcp;

[McpServerToolType]
public sealed class StatusTools
{
    private readonly AppConnection _app;

    public StatusTools(AppConnection app)
    {
        _app = app;
    }

    [McpServerTool(Name = "get_status", ReadOnly = true, Idempotent = true, OpenWorld = false)]
    [Description("Checks that GrafcetStudio is open with its MCP server turned on, and returns the app and protocol versions. Shares no project data.")]
    public async Task<string> GetStatus(CancellationToken cancellationToken)
    {
        var appStatus = await _app.CallAsync(McpPipeMethods.GetStatus, null, cancellationToken);
        var result = new JsonObject
        {
            ["connected"] = true,
            ["mcpServerVersion"] = AppConnection.ServerVersion,
            ["app"] = appStatus?.DeepClone()
        };
        return result.ToJsonString();
    }
}
