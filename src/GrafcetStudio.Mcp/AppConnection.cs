using System.Diagnostics;
using System.Reflection;
using System.Text.Json.Nodes;
using GrafcetStudio.Mcp.Contracts;
using ModelContextProtocol;

namespace GrafcetStudio.Mcp;

/// <summary>Calls the running app; turns every failure into an MCP tool error the AI can read and relay to the user.</summary>
public sealed class AppConnection
{
    public const string NotRunningMessage = "GrafcetStudio is not running. Ask the user to open GrafcetStudio, then try again.";
    public const string McpOffMessage = "GrafcetStudio is open but its MCP server is turned off. Ask the user to turn MCP on in the AI Preview panel, then try again.";

    public static string ServerVersion { get; } =
        typeof(AppConnection).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion?.Split('+')[0] ?? "1.0.0";

    private readonly McpPipeClient _client;

    public AppConnection(McpPipeClient client)
    {
        _client = client;
    }

    public async Task<JsonNode?> CallAsync(string method, JsonObject? parameters, CancellationToken cancellationToken)
    {
        McpPipeResponse response;
        try
        {
            response = await _client.SendAsync(method, parameters, cancellationToken);
        }
        catch (McpAppUnavailableException)
        {
            throw new McpException(IsAppRunning() ? McpOffMessage : NotRunningMessage);
        }

        if (!response.Ok) throw new McpException(response.Error ?? "GrafcetStudio returned an error without a message.");
        return response.Result;
    }

    private static bool IsAppRunning()
    {
        var processes = Process.GetProcessesByName(McpPipeProtocol.AppProcessName);
        foreach (var process in processes) process.Dispose();
        return processes.Length > 0;
    }
}
