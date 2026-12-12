using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace GrafcetStudio.Mcp.Contracts;

/// <summary>Reads and writes one JSON object per line on a stream.</summary>
public static class McpPipeMessages
{
    private static readonly UTF8Encoding Utf8NoBom = new(encoderShouldEmitUTF8Identifier: false);

    public static StreamReader CreateReader(Stream stream) => new(stream, Utf8NoBom, detectEncodingFromByteOrderMarks: false, bufferSize: 4096, leaveOpen: true);

    public static StreamWriter CreateWriter(Stream stream) => new(stream, Utf8NoBom, bufferSize: 4096, leaveOpen: true) { AutoFlush = true, NewLine = "\n" };

    public static async Task WriteAsync<T>(StreamWriter writer, T message, CancellationToken cancellationToken)
    {
        // Serialized JSON never contains a raw newline, so one line is one message.
        var line = JsonSerializer.Serialize(message, McpPipeProtocol.JsonOptions);
        await writer.WriteLineAsync(line.AsMemory(), cancellationToken);
    }

    public static async Task<T?> ReadAsync<T>(StreamReader reader, CancellationToken cancellationToken) where T : class
    {
        var line = await reader.ReadLineAsync(cancellationToken);
        if (string.IsNullOrWhiteSpace(line)) return null;
        return JsonSerializer.Deserialize<T>(line, McpPipeProtocol.JsonOptions);
    }
}

/// <summary>The app's pipe was not there: it is not running, or its MCP server is turned off.</summary>
public sealed class McpAppUnavailableException : Exception
{
    public McpAppUnavailableException(string message) : base(message) { }
}

/// <summary>Sends one request to the running app and waits for its answer.</summary>
public sealed class McpPipeClient
{
    private readonly string _pipeName;
    private readonly TimeSpan _connectTimeout;
    private readonly TimeSpan _requestTimeout;

    public McpPipeClient(string pipeName, TimeSpan? connectTimeout = null, TimeSpan? requestTimeout = null)
    {
        _pipeName = pipeName;
        _connectTimeout = connectTimeout ?? TimeSpan.FromSeconds(2);
        _requestTimeout = requestTimeout ?? TimeSpan.FromSeconds(60);
    }

    public async Task<McpPipeResponse> SendAsync(string method, JsonObject? parameters, CancellationToken cancellationToken)
    {
        using var pipe = new NamedPipeClientStream(".", _pipeName, PipeDirection.InOut, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
        try
        {
            await pipe.ConnectAsync(_connectTimeout, cancellationToken);
        }
        catch (TimeoutException)
        {
            throw new McpAppUnavailableException("No GrafcetStudio MCP pipe named '" + _pipeName + "'.");
        }

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(_requestTimeout);
        var request = new McpPipeRequest { Id = Guid.NewGuid().ToString("N"), Method = method, Params = parameters };
        try
        {
            using var writer = McpPipeMessages.CreateWriter(pipe);
            using var reader = McpPipeMessages.CreateReader(pipe);
            await McpPipeMessages.WriteAsync(writer, request, timeout.Token);
            var response = await McpPipeMessages.ReadAsync<McpPipeResponse>(reader, timeout.Token);
            return response ?? McpPipeResponse.Failure(request.Id, "GrafcetStudio closed the connection without answering.");
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return McpPipeResponse.Failure(request.Id, "GrafcetStudio did not answer within " + (int)_requestTimeout.TotalSeconds + " s.");
        }
        catch (IOException ex)
        {
            return McpPipeResponse.Failure(request.Id, "Connection to GrafcetStudio broke: " + ex.Message);
        }
    }
}
