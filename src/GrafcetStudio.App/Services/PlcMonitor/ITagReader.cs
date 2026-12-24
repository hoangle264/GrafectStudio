using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace GrafcetStudio.App.Services.PlcMonitor;

// PLC Monitor (docs/DESIGN_PLC_MONITOR.md): the app reads, never writes. A reader only answers "what value does tag X
// have"; which tag and bit belong to which step is the page's job (plc-monitor.ts), from the same logic codegen uses.

public enum PlcConnectionState
{
    Disconnected,
    Connecting,
    Connected,
    Reconnecting,
    /** The PLC's certificate is not trusted yet: the user must confirm it (trust on first use). */
    Untrusted,
    Error
}

/** Which security the connection asks for: Auto takes None when the PLC offers it (read-only on a plant LAN), else the most secure. */
public enum PlcSecurityChoice
{
    Auto,
    None,
    Secure
}

public sealed record PlcEndpoint(string Url, PlcSecurityChoice Security, string? User = null, string? Password = null);

/** Certificate a PLC presented that the user has not trusted yet. */
public sealed record PlcCertificateInfo(string Thumbprint, string Subject, string NotAfter);

public sealed record PlcStatus(
    PlcConnectionState State,
    string? Message = null,
    /** Security of the session once connected (None, Sign, SignAndEncrypt). */
    string? SecurityMode = null,
    PlcCertificateInfo? Certificate = null);

/**
 * One tag value. Good is false when the tag was not found or the PLC reports a bad quality; Error says why.
 * At: when the PLC sampled it, in UTC of this PC's clock (the PLC's own clock may be off); null when not known.
 */
public sealed record TagValue(string Tag, object? Value, bool Good, string? Error = null, DateTime? At = null);

/**
 * Reads tags from one PLC. There is deliberately no Write: the monitor is read-only by construction.
 * Events may be raised on any thread.
 */
public interface ITagReader : IAsyncDisposable
{
    PlcStatus Status { get; }
    event Action<PlcStatus>? StatusChanged;
    /** Only the tags whose value changed (or could not be read); every change of a tag, in order. */
    event Action<IReadOnlyList<TagValue>>? ValuesChanged;
    Task ConnectAsync(PlcEndpoint endpoint, CancellationToken ct = default);
    /**
     * Replaces the whole watch list. May be called before or after connecting; kept across reconnects.
     * Tags already watched go on without a break: their value is not sent again.
     */
    Task WatchAsync(IReadOnlyList<string> tags, CancellationToken ct = default);
    Task DisconnectAsync();
}
