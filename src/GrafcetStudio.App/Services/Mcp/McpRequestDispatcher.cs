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

    private readonly Dictionary<string, (Handler Handler, TimeSpan Timeout)> _handlers = new(StringComparer.Ordinal);
    private readonly TimeSpan _timeout;

    public McpRequestDispatcher(TimeSpan timeout)
    {
        _timeout = timeout;
    }

    /// <param name="timeout">Overrides the default timeout, for handlers that wait for the user (a permission prompt).</param>
    public McpRequestDispatcher Register(string method, Handler handler, TimeSpan? timeout = null)
    {
        _handlers[method] = (handler, timeout ?? _timeout);
        return this;
    }

    public async Task<McpPipeResponse> DispatchAsync(McpPipeRequest request, CancellationToken cancellationToken)
    {
        if (!_handlers.TryGetValue(request.Method, out var entry))
        {
            return McpPipeResponse.Failure(request.Id, "Unknown method '" + request.Method + "'. The MCP server and the app may be different versions.");
        }

        var (handler, limit) = entry;
        var timeoutMessage = "GrafcetStudio did not answer within " + (int)limit.TotalSeconds + " s. The app may be busy, or a permission prompt is still open; try again.";
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(limit);
        try
        {
            var work = handler(request.Params, timeout.Token);
            var finished = await Task.WhenAny(work, Task.Delay(Timeout.InfiniteTimeSpan, timeout.Token)).ConfigureAwait(false);
            if (finished != work)
            {
                _ = work.ContinueWith(t => _ = t.Exception, TaskScheduler.Default);
                return McpPipeResponse.Failure(request.Id, timeoutMessage);
            }
            return McpPipeResponse.Success(request.Id, await work.ConfigureAwait(false));
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return McpPipeResponse.Failure(request.Id, timeoutMessage);
        }
        catch (McpToolErrorException ex)
        {
            return McpPipeResponse.Failure(request.Id, McpCodegenTools.ScrubPaths(ex.Message));
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return McpPipeResponse.Failure(request.Id, "GrafcetStudio failed to answer '" + request.Method + "': " + McpCodegenTools.ScrubPaths(ex.Message));
        }
    }
}
