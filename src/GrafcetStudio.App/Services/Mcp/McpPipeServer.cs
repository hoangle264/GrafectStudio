using System.IO;
using System.IO.Pipes;
using GrafcetStudio.Mcp.Contracts;

namespace GrafcetStudio.App.Services.Mcp;

/// <summary>
/// Named pipe that GrafcetStudio.Mcp.exe connects to: one request per connection, one JSON line each way.
/// Created CurrentUserOnly (no network, no other Windows accounts). The first instance is created with
/// FirstPipeInstance, so a second running copy of the app cannot take over the name.
/// </summary>
public sealed class McpPipeServer : IAsyncDisposable
{
    private const int MaxConnections = 4;

    private readonly string _pipeName;
    private readonly Func<McpPipeRequest, CancellationToken, Task<McpPipeResponse>> _handler;
    private CancellationTokenSource? _stop;
    private Task? _acceptLoop;

    public McpPipeServer(string pipeName, Func<McpPipeRequest, CancellationToken, Task<McpPipeResponse>> handler)
    {
        _pipeName = pipeName;
        _handler = handler;
    }

    public string PipeName => _pipeName;

    public bool IsListening => _acceptLoop is { IsCompleted: false };

    /// <summary>Opens the pipe. Throws IOException or UnauthorizedAccessException when the name is already taken.</summary>
    public void Start()
    {
        if (IsListening) return;
        var first = CreatePipe(firstInstance: true);
        _stop = new CancellationTokenSource();
        _acceptLoop = Task.Run(() => AcceptLoopAsync(first, _stop.Token));
    }

    public async Task StopAsync()
    {
        if (_stop is null) return;
        _stop.Cancel();
        try
        {
            // ConfigureAwait(false): App.OnExit waits on this from the UI thread.
            if (_acceptLoop is not null) await _acceptLoop.ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
        }
        _stop.Dispose();
        _stop = null;
        _acceptLoop = null;
    }

    public async ValueTask DisposeAsync() => await StopAsync();

    private NamedPipeServerStream CreatePipe(bool firstInstance)
    {
        var options = PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly;
        if (firstInstance) options |= PipeOptions.FirstPipeInstance;
        return new NamedPipeServerStream(_pipeName, PipeDirection.InOut, MaxConnections, PipeTransmissionMode.Byte, options);
    }

    private async Task AcceptLoopAsync(NamedPipeServerStream pipe, CancellationToken cancellationToken)
    {
        while (true)
        {
            try
            {
                await pipe.WaitForConnectionAsync(cancellationToken);
            }
            catch (OperationCanceledException)
            {
                await pipe.DisposeAsync();
                return;
            }
            catch (IOException)
            {
                // The client gave up before the connection completed; wait for the next one.
                await pipe.DisposeAsync();
                pipe = CreatePipe(firstInstance: false);
                continue;
            }

            var connected = pipe;
            // Create the next instance before serving this one, so the name never disappears while the app runs.
            pipe = CreatePipe(firstInstance: false);
            _ = ServeAsync(connected, cancellationToken);
        }
    }

    private async Task ServeAsync(NamedPipeServerStream pipe, CancellationToken cancellationToken)
    {
        await using (pipe)
        {
            try
            {
                using var reader = McpPipeMessages.CreateReader(pipe);
                using var writer = McpPipeMessages.CreateWriter(pipe);
                var request = await McpPipeMessages.ReadAsync<McpPipeRequest>(reader, cancellationToken);
                if (request is null) return;
                var response = await _handler(request, cancellationToken);
                await McpPipeMessages.WriteAsync(writer, response, cancellationToken);
            }
            catch (Exception ex) when (ex is IOException or OperationCanceledException or System.Text.Json.JsonException)
            {
                // Broken or malformed connection: drop it; the exe reports the failure to the AI.
            }
        }
    }
}
