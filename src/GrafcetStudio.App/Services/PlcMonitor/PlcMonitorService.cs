using GrafcetStudio.App.Events;
using Prism.Events;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace GrafcetStudio.App.Services.PlcMonitor;

/**
 * Answers the page's PLC_MONITOR messages (docs/DESIGN_PLC_MONITOR.md): holds one reader, keeps the watch list across
 * reconnects, and hands status and values back to the page. Values are batched (at most one message per flush
 * interval) so a busy machine does not flood the page, but every change is kept, in order, for the flow timeline;
 * status changes go at once.
 */
public sealed class PlcMonitorService
{
    public static readonly TimeSpan DefaultFlushInterval = TimeSpan.FromMilliseconds(100);

    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    private readonly IEventAggregator _events;
    private readonly Func<string, Task> _send;
    private readonly Func<ITagReader> _readerFactory;
    private readonly PlcTrustStore _trust;
    private readonly Action<Func<Task>> _post;
    private readonly TimeSpan _flushInterval;
    private readonly object _lock = new();
    private readonly List<TagValue> _pending = new();
    private bool _flushScheduled;
    private ITagReader? _reader;
    private PlcEndpoint? _endpoint;
    private IReadOnlyList<string> _tags = Array.Empty<string>();

    /// <param name="send">Hands one JSON message to the page (receivePlcMonitor).</param>
    /// <param name="post">Runs work on the thread that may talk to the page (the UI thread in the app).</param>
    public PlcMonitorService(IEventAggregator events, Func<string, Task> send, Func<ITagReader> readerFactory, PlcTrustStore trust,
        Action<Func<Task>> post, TimeSpan flushInterval)
    {
        _events = events;
        _send = send;
        _readerFactory = readerFactory;
        _trust = trust;
        _post = post;
        _flushInterval = flushInterval;
    }

    /** Posts to the given context (the UI thread's in the app); with none, runs on the caller. */
    public static Action<Func<Task>> PostTo(SynchronizationContext? context)
    {
        return work =>
        {
            if (context is null) _ = Guard(work);
            else context.Post(_ => _ = Guard(work), null);
        };
    }

    public void Init() => _events.GetEvent<PlcMonitorRequestedEvent>().Subscribe(OnRequest);

    /** Closes the session on app exit. */
    public Task StopAsync() => DropReaderAsync();

    private async void OnRequest(PlcMonitorPayload payload)
    {
        try
        {
            switch ((payload.Action ?? string.Empty).Trim().ToLowerInvariant())
            {
                case "connect":
                    await ConnectAsync(new PlcEndpoint(payload.Url, ParseSecurity(payload.Security), payload.User, payload.Password)).ConfigureAwait(false);
                    break;
                case "watch":
                    _tags = payload.Tags.ToList();
                    if (_reader is { } reader) await reader.WatchAsync(_tags).ConfigureAwait(false);
                    break;
                case "disconnect":
                    _endpoint = null;
                    await DropReaderAsync().ConfigureAwait(false);
                    SendStatus(new PlcStatus(PlcConnectionState.Disconnected));
                    break;
                case "trust":
                    _trust.Trust(payload.Thumbprint);
                    if (_endpoint is { } endpoint) await ConnectAsync(endpoint).ConfigureAwait(false);
                    break;
            }
        }
        catch (Exception ex)
        {
            SendStatus(new PlcStatus(PlcConnectionState.Error, ex.Message));
        }
    }

    private async Task ConnectAsync(PlcEndpoint endpoint)
    {
        await DropReaderAsync().ConfigureAwait(false);
        _endpoint = endpoint;
        var reader = _readerFactory();
        reader.StatusChanged += OnStatusChanged;
        reader.ValuesChanged += OnValuesChanged;
        _reader = reader;
        await reader.WatchAsync(_tags).ConfigureAwait(false);
        await reader.ConnectAsync(endpoint).ConfigureAwait(false);
    }

    private async Task DropReaderAsync()
    {
        var reader = Interlocked.Exchange(ref _reader, null);
        if (reader is null) return;
        // Events of a reader being dropped must not reach the page any more.
        reader.StatusChanged -= OnStatusChanged;
        reader.ValuesChanged -= OnValuesChanged;
        await reader.DisposeAsync().ConfigureAwait(false);
        lock (_lock) _pending.Clear();
    }

    private void OnStatusChanged(PlcStatus status) => SendStatus(status);

    private void SendStatus(PlcStatus status)
    {
        var message = JsonSerializer.Serialize(new
        {
            kind = "status",
            state = status.State.ToString().ToLowerInvariant(),
            message = status.Message ?? string.Empty,
            securityMode = status.SecurityMode ?? string.Empty,
            certificate = status.Certificate
        }, Json);
        _post(() => _send(message));
    }

    private void OnValuesChanged(IReadOnlyList<TagValue> values)
    {
        var now = DateTime.UtcNow;
        lock (_lock)
        {
            _pending.AddRange(values.Select(v => v.At is null ? v with { At = now } : v));
            if (_flushScheduled) return;
            _flushScheduled = true;
        }
        _ = Task.Delay(_flushInterval).ContinueWith(_ => _post(Flush), TaskScheduler.Default);
    }

    private Task Flush()
    {
        List<TagValue> batch;
        lock (_lock)
        {
            batch = _pending.ToList();
            _pending.Clear();
            _flushScheduled = false;
        }
        if (batch.Count == 0) return Task.CompletedTask;
        var message = JsonSerializer.Serialize(new
        {
            kind = "values",
            values = batch.Select(v => new
            {
                tag = v.Tag, value = v.Value, good = v.Good, error = v.Error ?? string.Empty,
                time = new DateTimeOffset(DateTime.SpecifyKind(v.At ?? DateTime.UtcNow, DateTimeKind.Utc)).ToUnixTimeMilliseconds()
            })
        }, Json);
        return _send(message);
    }

    public static PlcSecurityChoice ParseSecurity(string? value) => (value ?? string.Empty).Trim().ToLowerInvariant() switch
    {
        "none" => PlcSecurityChoice.None,
        "secure" => PlcSecurityChoice.Secure,
        _ => PlcSecurityChoice.Auto
    };

    private static async Task Guard(Func<Task> work)
    {
        try { await work().ConfigureAwait(false); }
        catch
        {
            // The page may be reloading; the next status or value message carries the state again.
        }
    }
}
