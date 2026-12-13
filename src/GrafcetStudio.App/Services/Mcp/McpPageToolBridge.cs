using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace GrafcetStudio.App.Services.Mcp;

/// <summary>An answer meant for the AI as it is (no prefix): a missing diagram, a denied permission, a check that failed.</summary>
public sealed class McpToolErrorException : Exception
{
    public McpToolErrorException(string message) : base(message) { }
}

/// <summary>
/// Hands a tool call to the editor page (mcpHandleToolRequest) and waits for its MCP_TOOL_RESULT message.
/// The page holds the project and asks the user for permission, so the answer can take as long as the user does;
/// when the caller gives up, the page is told (mcpCancelToolRequest) so a pending permission card closes.
/// </summary>
public sealed class McpPageToolBridge
{
    private readonly Func<string, Task> _sendRequest;
    private readonly Func<string, Task> _sendCancel;
    private readonly ConcurrentDictionary<string, TaskCompletionSource<JsonNode?>> _pending = new(StringComparer.Ordinal);

    /// <param name="sendRequest">Delivers the request JSON to the page (on the UI thread).</param>
    /// <param name="sendCancel">Tells the page that the request with this id was abandoned.</param>
    public McpPageToolBridge(Func<string, Task> sendRequest, Func<string, Task> sendCancel)
    {
        _sendRequest = sendRequest;
        _sendCancel = sendCancel;
    }

    public int PendingCount => _pending.Count;

    public async Task<JsonNode?> CallAsync(string tool, JsonObject? args, CancellationToken cancellationToken)
    {
        var id = Guid.NewGuid().ToString("N");
        var completion = new TaskCompletionSource<JsonNode?>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pending[id] = completion;
        var request = new JsonObject
        {
            ["id"] = id,
            ["tool"] = tool,
            ["args"] = args?.DeepClone() ?? new JsonObject()
        };
        try
        {
            using (cancellationToken.Register(() => completion.TrySetCanceled(cancellationToken)))
            {
                await _sendRequest(request.ToJsonString()).ConfigureAwait(false);
                return await completion.Task.ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException)
        {
            await TryCancelAsync(id).ConfigureAwait(false);
            throw;
        }
        finally
        {
            _pending.TryRemove(id, out _);
        }
    }

    /// <summary>The page answered: ok with a JSON result, or an error message for the AI.</summary>
    public bool Complete(string id, bool ok, string? resultJson, string? error)
    {
        if (string.IsNullOrEmpty(id) || !_pending.TryRemove(id, out var completion)) return false;
        if (!ok) return completion.TrySetException(new McpToolErrorException(string.IsNullOrWhiteSpace(error) ? "GrafcetStudio could not answer this tool call." : McpCodegenTools.ScrubPaths(error)));
        try
        {
            return completion.TrySetResult(string.IsNullOrWhiteSpace(resultJson) ? null : JsonNode.Parse(resultJson));
        }
        catch (JsonException ex)
        {
            return completion.TrySetException(new McpToolErrorException("GrafcetStudio returned an unreadable answer: " + ex.Message));
        }
    }

    private async Task TryCancelAsync(string id)
    {
        try
        {
            await _sendCancel(id).ConfigureAwait(false);
        }
        catch (Exception)
        {
            // The page is gone or busy; the card it may show stays until the user answers it, which then does nothing.
        }
    }
}
