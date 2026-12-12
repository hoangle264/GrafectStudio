using System.Text.Json.Nodes;
using GrafcetStudio.Mcp.Contracts;

namespace GrafcetStudio.App.Services.Mcp;

/// <summary>
/// Routes pipe requests to handlers and bounds each one with a timeout, so a busy UI turns into an error
/// for the AI instead of a hung tool call.
/// </summary>
public sealed class McpRequestDispatcher
{
    public delegate Task<JsonNode?> Handler(JsonObject? parameters, CancellationToken cancellationToken);

    private readonly Dictionary<string, Handler> _handlers = new(StringComparer.Ordinal);
    private readonly TimeSpan _timeout;

    public McpRequestDispatcher(TimeSpan timeout)
    {
        _timeout = timeout;
    }

    public McpRequestDispatcher Register(string method, Handler handler)
    {
        _handlers[method] = handler;
        return this;
    }

    public async Task<McpPipeResponse> DispatchAsync(McpPipeRequest request, CancellationToken cancellationToken)
    {
        if (!_handlers.TryGetValue(request.Method, out var handler))
        {
            return McpPipeResponse.Failure(request.Id, "Unknown method '" + request.Method + "'. The MCP server and the app may be different versions.");
        }

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(_timeout);
        try
        {
            var work = handler(request.Params, timeout.Token);
            var finished = await Task.WhenAny(work, Task.Delay(Timeout.InfiniteTimeSpan, timeout.Token)).ConfigureAwait(false);
            if (finished != work)
            {
                return McpPipeResponse.Failure(request.Id, "GrafcetStudio did not answer within " + (int)_timeout.TotalSeconds + " s. The app may be busy; try again.");
            }
            return McpPipeResponse.Success(request.Id, await work.ConfigureAwait(false));
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return McpPipeResponse.Failure(request.Id, "GrafcetStudio did not answer within " + (int)_timeout.TotalSeconds + " s. The app may be busy; try again.");
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return McpPipeResponse.Failure(request.Id, "GrafcetStudio failed to answer '" + request.Method + "': " + ex.Message);
        }
    }
}
