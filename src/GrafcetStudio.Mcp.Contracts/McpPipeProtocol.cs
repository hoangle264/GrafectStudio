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

/// <summary>Methods the app answers over the pipe.</summary>
public static class McpPipeMethods
{
    public const string GetStatus = "get_status";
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
