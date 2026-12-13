using System.IO;
using System.Reflection;
using System.Text.Json.Nodes;
using System.Text;
using Application = System.Windows.Application;
using GrafcetStudio.App.Events;
using GrafcetStudio.App.Services.Ai;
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

    /// <summary>
    /// Tools answered by the editor page may wait for the user to allow sharing (the page gives up after 45 s);
    /// this stays under the 60 s the MCP server exe waits for the app.
    /// </summary>
    public static readonly TimeSpan PageToolTimeout = TimeSpan.FromSeconds(55);

    private readonly IEventAggregator _events;
    private readonly IWebViewBridgeService _bridge;
    private readonly ConfigService _config;
    private readonly McpPipeServer _server;
    private readonly McpPageToolBridge _page;
    private string? _lastError;

    public McpOrchestrator(IEventAggregator events, IWebViewBridgeService bridge, ConfigService config, CodegenRunner codegen)
    {
        _events = events;
        _bridge = bridge;
        _config = config;
        _page = new McpPageToolBridge(
            json => OnUiThreadAsync(() => _bridge.SendMcpToolRequestAsync(json)),
            id => OnUiThreadAsync(() => _bridge.SendMcpToolCancelAsync(id)));
        var codegenTools = new McpCodegenTools(_page.CallAsync, codegen);

        var dispatcher = new McpRequestDispatcher(RequestTimeout)
            .Register(McpPipeMethods.GetStatus, (_, _) => Task.FromResult<JsonNode?>(BuildStatus()));
        foreach (var tool in McpPipeMethods.PageTools)
        {
            dispatcher.Register(tool, Audited(tool, (args, ct) => _page.CallAsync(tool, args, ct)), PageToolTimeout);
        }
        dispatcher.Register(McpPipeMethods.GeneratePreview, Audited(McpPipeMethods.GeneratePreview, codegenTools.GeneratePreviewAsync), PageToolTimeout);
        dispatcher.Register(McpPipeMethods.ValidateProject, Audited(McpPipeMethods.ValidateProject, codegenTools.ValidateProjectAsync), PageToolTimeout);
        _server = new McpPipeServer(McpPipeProtocol.DefaultPipeName(), dispatcher.DispatchAsync);
    }

    public void Init()
    {
        _events.GetEvent<McpSettingsRequestedEvent>().Subscribe(async payload => await HandleAsync(payload));
        _events.GetEvent<McpToolResultEvent>().Subscribe(result => _page.Complete(result.Id, result.Ok, result.ResultJson, result.Error));
    }

    /// <summary>Notes in the local AI audit log that project data went to the MCP client: which tool and how much, not what.</summary>
    private static McpRequestDispatcher.Handler Audited(string tool, McpRequestDispatcher.Handler handler)
    {
        return async (args, cancellationToken) =>
        {
            var result = await handler(args, cancellationToken).ConfigureAwait(false);
            AiAuditLog.RecordToolCall(tool, Encoding.UTF8.GetByteCount(result?.ToJsonString() ?? string.Empty));
            return result;
        };
    }

    /// <summary>WebView2 must be called from the UI thread; pipe requests arrive on the thread pool.</summary>
    private static Task OnUiThreadAsync(Func<Task> action)
    {
        var dispatcher = Application.Current?.Dispatcher;
        if (dispatcher is null || dispatcher.HasShutdownStarted) throw new McpToolErrorException("GrafcetStudio is closing.");
        return dispatcher.InvokeAsync(action).Task.Unwrap();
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
