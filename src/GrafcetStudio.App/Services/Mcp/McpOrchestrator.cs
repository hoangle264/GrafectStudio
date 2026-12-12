using System.IO;
using System.Reflection;
using System.Text.Json.Nodes;
using GrafcetStudio.App.Events;
using GrafcetStudio.Mcp.Contracts;
using Prism.Events;

namespace GrafcetStudio.App.Services.Mcp;

/// <summary>
/// Turns the MCP pipe on and off (off by default; the choice is kept in config.json) and answers MCP_SETTINGS
/// from the web with receiveMcpStatus. See docs/DESIGN_MCP.md.
/// </summary>
public class McpOrchestrator
{
    public static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(30);

    private readonly IEventAggregator _events;
    private readonly IWebViewBridgeService _bridge;
    private readonly ConfigService _config;
    private readonly McpPipeServer _server;
    private string? _lastError;

    public McpOrchestrator(IEventAggregator events, IWebViewBridgeService bridge, ConfigService config)
    {
        _events = events;
        _bridge = bridge;
        _config = config;
        var dispatcher = new McpRequestDispatcher(RequestTimeout)
            .Register(McpPipeMethods.GetStatus, (_, _) => Task.FromResult<JsonNode?>(BuildStatus()));
        _server = new McpPipeServer(McpPipeProtocol.DefaultPipeName(), dispatcher.DispatchAsync);
    }

    public void Init()
    {
        _events.GetEvent<McpSettingsRequestedEvent>().Subscribe(async payload => await HandleAsync(payload));
    }

    /// <summary>Starts the pipe if the user turned MCP on in an earlier session.</summary>
    public async Task StartFromConfigAsync()
    {
        try
        {
            var config = await _config.LoadAsync();
            if (config.McpEnabled) TryStart();
        }
        catch (InvalidOperationException ex)
        {
            _lastError = ex.Message;
        }
    }

    public Task StopAsync() => _server.StopAsync();

    /// <summary>Exe the MCP client should launch, shipped in the "mcp" folder next to the app; null when missing.</summary>
    public static string? ResolveServerExePath()
    {
        var path = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "mcp", "GrafcetStudio.Mcp.exe");
        return File.Exists(path) ? path : null;
    }

    private async Task HandleAsync(McpSettingsPayload payload)
    {
        switch (payload.Action)
        {
            case "enable":
                if (TryStart()) await SaveEnabledAsync(true);
                break;
            case "disable":
                await _server.StopAsync();
                _lastError = null;
                await SaveEnabledAsync(false);
                break;
        }

        await _bridge.SendMcpStatusAsync(new
        {
            enabled = _server.IsListening,
            error = _lastError ?? string.Empty,
            exePath = ResolveServerExePath() ?? string.Empty
        });
    }

    private bool TryStart()
    {
        try
        {
            _server.Start();
            _lastError = null;
            return true;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _lastError = "Could not start the MCP server (is another GrafcetStudio window already serving MCP?): " + ex.Message;
            return false;
        }
    }

    private async Task SaveEnabledAsync(bool enabled)
    {
        try
        {
            await _config.SaveMcpEnabledAsync(enabled);
        }
        catch (Exception ex) when (ex is InvalidOperationException or IOException or UnauthorizedAccessException)
        {
            _lastError = "MCP setting was not saved: " + ex.Message;
        }
    }

    public static JsonObject BuildStatus()
    {
        var assembly = typeof(McpOrchestrator).Assembly;
        var version = assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion?.Split('+')[0]
            ?? assembly.GetName().Version?.ToString() ?? "unknown";
        return new JsonObject
        {
            ["app"] = "GrafcetStudio",
            ["appVersion"] = version,
            ["protocolVersion"] = McpPipeProtocol.Version
        };
    }
}
