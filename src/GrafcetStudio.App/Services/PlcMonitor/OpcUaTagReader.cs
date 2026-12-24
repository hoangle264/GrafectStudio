using Opc.Ua;
using Opc.Ua.Client;
using Opc.Ua.Configuration;
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace GrafcetStudio.App.Services.PlcMonitor;

/**
 * ITagReader over OPC UA (OPC Foundation .NET stack, MIT). Read-only: the session only browses and subscribes.
 * Values arrive through one subscription (the PLC sends a value when it changes); a lost connection is retried
 * every few seconds with the same watch list.
 */
public sealed class OpcUaTagReader : ITagReader
{
    public const int SamplingIntervalMs = 100;
    public const int PublishingIntervalMs = 200;
    /** Changes of one tag the PLC keeps until it sends them, so a step shorter than the publishing interval is not lost. */
    public const uint QueueSize = 20;
    /** A sample older than this is a value that did not change for a while (first value of a tag), not one that waited to be sent. */
    public static readonly TimeSpan MaxSampleAge = TimeSpan.FromSeconds(10);
    public static readonly TimeSpan DefaultReconnectDelay = TimeSpan.FromSeconds(3);
    private const int OperationTimeoutMs = 15000;
    private const uint SessionTimeoutMs = 60000;

    private readonly string _pkiRoot;
    private readonly PlcTrustStore _trust;
    private readonly ITelemetryContext _telemetry = DefaultTelemetry.Create(_ => { });
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly TimeSpan _reconnectDelay;

    private ApplicationConfiguration? _config;
    private ISession? _session;
    private Subscription? _subscription;
    private TagNodeResolver? _resolver;
    private PlcEndpoint? _endpoint;
    private IReadOnlyList<string> _tags = Array.Empty<string>();
    private CancellationTokenSource? _life;
    private PlcCertificateInfo? _pendingCertificate;
    private int _reconnecting;

    public OpcUaTagReader(string pkiRoot, PlcTrustStore trust, TimeSpan? reconnectDelay = null)
    {
        _pkiRoot = pkiRoot;
        _trust = trust;
        _reconnectDelay = reconnectDelay ?? DefaultReconnectDelay;
    }

    public PlcStatus Status { get; private set; } = new(PlcConnectionState.Disconnected);
    public event Action<PlcStatus>? StatusChanged;
    public event Action<IReadOnlyList<TagValue>>? ValuesChanged;

    public async Task ConnectAsync(PlcEndpoint endpoint, CancellationToken ct = default)
    {
        await DisconnectAsync().ConfigureAwait(false);
        var life = new CancellationTokenSource();
        // Set before waiting, so a Disconnect that comes meanwhile cancels this connect.
        _life = life;
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, life.Token);
        var token = linked.Token;
        try
        {
            await _gate.WaitAsync(token).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            return;
        }
        try
        {
            _endpoint = endpoint;
            SetStatus(new PlcStatus(PlcConnectionState.Connecting, endpoint.Url));
            await OpenSessionAsync(endpoint, token).ConfigureAwait(false);
            SetStatus(new PlcStatus(PlcConnectionState.Connected, endpoint.Url, SecurityModeOf(_session)));
            await ApplyWatchAsync(token).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested)
        {
            await CloseSessionAsync().ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            await CloseSessionAsync().ConfigureAwait(false);
            SetStatus(FailureStatus(ex));
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task WatchAsync(IReadOnlyList<string> tags, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            _tags = (tags ?? Array.Empty<string>())
                .Select(t => (t ?? string.Empty).Trim())
                .Where(t => t.Length > 0)
                .Distinct(StringComparer.Ordinal)
                .ToList();
            if (_session is not null && Status.State == PlcConnectionState.Connected) await ApplyWatchAsync(ct).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            SetStatus(new PlcStatus(PlcConnectionState.Error, "Watching the tags failed: " + Describe(ex)));
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task DisconnectAsync()
    {
        var life = Interlocked.Exchange(ref _life, null);
        if (life is not null)
        {
            life.Cancel();
            life.Dispose();
        }
        await _gate.WaitAsync().ConfigureAwait(false);
        try
        {
            var wasOpen = _session is not null;
            await CloseSessionAsync().ConfigureAwait(false);
            if (wasOpen || Status.State != PlcConnectionState.Disconnected) SetStatus(new PlcStatus(PlcConnectionState.Disconnected));
        }
        finally
        {
            _gate.Release();
        }
    }

    public async ValueTask DisposeAsync() => await DisconnectAsync().ConfigureAwait(false);

    // ---- Session ---------------------------------------------------------------------------------------------

    private async Task OpenSessionAsync(PlcEndpoint endpoint, CancellationToken ct)
    {
        var config = await GetConfigAsync(ct).ConfigureAwait(false);
        _pendingCertificate = null;
        var url = (endpoint.Url ?? string.Empty).Trim();
        if (!url.StartsWith("opc.tcp://", StringComparison.OrdinalIgnoreCase))
            throw new PlcMonitorException("The address must start with opc.tcp:// (for example opc.tcp://192.168.0.10:4840).");

        // Auto and None ask for an endpoint without security; Auto then takes whatever the PLC offers instead.
        var useSecurity = endpoint.Security == PlcSecurityChoice.Secure;
        var description = await CoreClientUtils.SelectEndpointAsync(config, url, useSecurity, OperationTimeoutMs, _telemetry, ct).ConfigureAwait(false)
            ?? throw new PlcMonitorException("The PLC returned no endpoint at " + url + ".");
        if (endpoint.Security == PlcSecurityChoice.None && description.SecurityMode != MessageSecurityMode.None)
            throw new PlcMonitorException("The PLC does not allow security None. Choose Auto or Secure.");
        if (endpoint.Security == PlcSecurityChoice.Secure && description.SecurityMode == MessageSecurityMode.None)
            throw new PlcMonitorException("The PLC offers no secure connection. Choose Auto or None.");

        var configured = new ConfiguredEndpoint(null, description, EndpointConfiguration.Create(config));
        var identity = string.IsNullOrWhiteSpace(endpoint.User)
            ? new UserIdentity(new AnonymousIdentityToken())
            : new UserIdentity(endpoint.User.Trim(), Encoding.UTF8.GetBytes(endpoint.Password ?? string.Empty));
        var session = await new DefaultSessionFactory(_telemetry)
            .CreateAsync(config, configured, false, false, "GrafcetStudio PLC Monitor", SessionTimeoutMs, identity, null, ct)
            .ConfigureAwait(false);
        session.KeepAlive += OnKeepAlive;
        _session = session;
        _resolver = new TagNodeResolver(new SessionNodeBrowser(session));
    }

    private async Task CloseSessionAsync()
    {
        var session = _session;
        _session = null;
        _subscription = null;
        _resolver = null;
        if (session is null) return;
        session.KeepAlive -= OnKeepAlive;
        try
        {
            using var timeout = new CancellationTokenSource(5000);
            await session.CloseAsync(timeout.Token).ConfigureAwait(false);
        }
        catch
        {
            // The PLC may be gone already; the session is dropped either way.
        }
        session.Dispose();
    }

    private void OnKeepAlive(ISession session, KeepAliveEventArgs e)
    {
        if (!ServiceResult.IsBad(e.Status) || !ReferenceEquals(session, _session)) return;
        BeginReconnect(e.Status is null ? "keep-alive failed" : Describe(e.Status));
    }

    private void BeginReconnect(string reason)
    {
        var life = _life;
        var endpoint = _endpoint;
        if (life is null || endpoint is null || Interlocked.Exchange(ref _reconnecting, 1) == 1) return;
        _ = Task.Run(async () =>
        {
            try
            {
                SetStatus(new PlcStatus(PlcConnectionState.Reconnecting, "Connection lost (" + reason + "), retrying…"));
                while (!life.IsCancellationRequested)
                {
                    await _gate.WaitAsync(life.Token).ConfigureAwait(false);
                    try
                    {
                        await CloseSessionAsync().ConfigureAwait(false);
                    }
                    finally
                    {
                        _gate.Release();
                    }
                    await Task.Delay(_reconnectDelay, life.Token).ConfigureAwait(false);
                    await _gate.WaitAsync(life.Token).ConfigureAwait(false);
                    try
                    {
                        await OpenSessionAsync(endpoint, life.Token).ConfigureAwait(false);
                        SetStatus(new PlcStatus(PlcConnectionState.Connected, endpoint.Url, SecurityModeOf(_session)));
                        await ApplyWatchAsync(life.Token).ConfigureAwait(false);
                        return;
                    }
                    catch (OperationCanceledException) when (life.IsCancellationRequested)
                    {
                        return;
                    }
                    catch (Exception ex)
                    {
                        await CloseSessionAsync().ConfigureAwait(false);
                        var failure = FailureStatus(ex);
                        // A changed certificate needs the user; retrying cannot fix it.
                        if (failure.State == PlcConnectionState.Untrusted) { SetStatus(failure); return; }
                        SetStatus(new PlcStatus(PlcConnectionState.Reconnecting, "Retrying: " + failure.Message));
                    }
                    finally
                    {
                        _gate.Release();
                    }
                }
            }
            catch (OperationCanceledException)
            {
                // Disconnected by the user.
            }
            catch (ObjectDisposedException)
            {
                // Disconnected by the user while waiting.
            }
            finally
            {
                Interlocked.Exchange(ref _reconnecting, 0);
            }
        });
    }

    // ---- Watch list ------------------------------------------------------------------------------------------

    /**
     * Caller holds the gate. Brings the subscription to the current tags; tags not found are reported bad. Tags watched
     * before stay subscribed: a new subscription would lose their changes meanwhile.
     */
    private async Task ApplyWatchAsync(CancellationToken ct)
    {
        try
        {
            await UpdateSubscriptionAsync(ct).ConfigureAwait(false);
        }
        catch (ServiceResultException) when (_subscription is not null)
        {
            // The server dropped the subscription or refused the change: start over with a new one.
            var old = _subscription;
            _subscription = null;
            try { if (_session is { } session) await session.RemoveSubscriptionAsync(old, ct).ConfigureAwait(false); }
            catch (ServiceResultException) { /* the server dropped it already */ }
            await UpdateSubscriptionAsync(ct).ConfigureAwait(false);
        }
    }

    private async Task UpdateSubscriptionAsync(CancellationToken ct)
    {
        var session = _session;
        var resolver = _resolver;
        if (session is null || resolver is null) return;
        var current = _subscription;
        var wanted = new HashSet<string>(_tags, StringComparer.Ordinal);
        // An item the server refused is asked for again, like a tag that was not found.
        var watched = current?.MonitoredItems.ToList() ?? new List<MonitoredItem>();
        var gone = watched.Where(i => i.Handle is not string tag || !wanted.Contains(tag) || !i.Status.Created).ToList();
        var kept = watched.Except(gone).Select(i => (string)i.Handle).ToHashSet(StringComparer.Ordinal);
        foreach (var item in gone) item.Notification -= OnNotification;

        var bad = new List<TagValue>();
        var items = new List<MonitoredItem>();
        foreach (var tag in _tags.Where(t => !kept.Contains(t)))
        {
            try
            {
                var node = await resolver.ResolveAsync(tag, ct).ConfigureAwait(false);
                var item = new MonitoredItem(session.DefaultSubscription.DefaultItem)
                {
                    StartNodeId = node,
                    AttributeId = Attributes.Value,
                    DisplayName = tag,
                    MonitoringMode = MonitoringMode.Reporting,
                    SamplingInterval = SamplingIntervalMs,
                    QueueSize = QueueSize,
                    DiscardOldest = true,
                    Handle = tag
                };
                item.Notification += OnNotification;
                items.Add(item);
            }
            catch (TagNotFoundException ex)
            {
                bad.Add(new TagValue(tag, null, false, ex.Message));
            }
        }

        if (current is not null)
        {
            if (gone.Count > 0) current.RemoveItems(gone);
            if (items.Count > 0) current.AddItems(items);
            if (gone.Count > 0 || items.Count > 0) await current.ApplyChangesAsync(ct).ConfigureAwait(false);
        }
        else if (items.Count > 0)
        {
            var subscription = new Subscription(session.DefaultSubscription)
            {
                DisplayName = "GrafcetStudio PLC Monitor",
                PublishingEnabled = true,
                PublishingInterval = PublishingIntervalMs
            };
            subscription.AddItems(items);
            session.AddSubscription(subscription);
            await subscription.CreateAsync(ct).ConfigureAwait(false);
            _subscription = subscription;
        }
        foreach (var item in items)
        {
            if (item.Status.Error is { } error && ServiceResult.IsBad(error) && item.Handle is string tag)
                bad.Add(new TagValue(tag, null, false, Describe(error)));
        }

        if (bad.Count > 0) ValuesChanged?.Invoke(bad);
    }

    private void OnNotification(MonitoredItem item, MonitoredItemNotificationEventArgs e)
    {
        if (e.NotificationValue is not MonitoredItemNotification notification || item.Handle is not string tag) return;
        var value = notification.Value;
        var good = StatusCode.IsGood(value.StatusCode);
        var at = SampleTime(value.SourceTimestamp, value.ServerTimestamp, notification.Message?.PublishTime ?? DateTime.MinValue, DateTime.UtcNow);
        ValuesChanged?.Invoke(new[] { new TagValue(tag, good ? ToPlain(value.Value) : null, good, good ? null : value.StatusCode.ToString(), at) });
    }

    /**
     * When a value was sampled, on this PC's clock: the PLC's clock is only used for how long the value waited before it
     * was sent, so a PLC with a wrong date still gives right times.
     */
    public static DateTime SampleTime(DateTime source, DateTime server, DateTime published, DateTime received)
    {
        var sampled = source != DateTime.MinValue ? source : server;
        if (sampled == DateTime.MinValue || published == DateTime.MinValue) return received;
        var age = published - sampled;
        return age > TimeSpan.Zero && age <= MaxSampleAge ? received - age : received;
    }

    /** A value the page can read from JSON: bool, number or text. */
    public static object? ToPlain(object? value) => value switch
    {
        null => null,
        bool b => b,
        sbyte or byte or short or ushort or int or uint or long => Convert.ToInt64(value),
        ulong u => u <= long.MaxValue ? (long)u : u.ToString(),
        float f => (double)f,
        double d => d,
        decimal m => (double)m,
        string s => s,
        Array array => array.Cast<object?>().Select(ToPlain).ToList(),
        _ => value.ToString()
    };

    // ---- Configuration and certificates ----------------------------------------------------------------------

    private async Task<ApplicationConfiguration> GetConfigAsync(CancellationToken ct)
    {
        if (_config is not null) return _config;
        string Store(string name) => Path.Combine(_pkiRoot, name);
        var config = new ApplicationConfiguration(_telemetry)
        {
            ApplicationName = "GrafcetStudio PLC Monitor",
            ApplicationUri = $"urn:{Utils.GetHostName()}:GrafcetStudio:PlcMonitor",
            ProductUri = "urn:GrafcetStudio",
            ApplicationType = ApplicationType.Client,
            SecurityConfiguration = new SecurityConfiguration
            {
                ApplicationCertificate = new CertificateIdentifier
                {
                    StoreType = CertificateStoreType.Directory,
                    StorePath = Store("own"),
                    SubjectName = "CN=GrafcetStudio PLC Monitor, O=GrafcetStudio"
                },
                TrustedPeerCertificates = new CertificateTrustList { StoreType = CertificateStoreType.Directory, StorePath = Store("trusted") },
                TrustedIssuerCertificates = new CertificateTrustList { StoreType = CertificateStoreType.Directory, StorePath = Store("issuers") },
                RejectedCertificateStore = new CertificateTrustList { StoreType = CertificateStoreType.Directory, StorePath = Store("rejected") },
                AutoAcceptUntrustedCertificates = false,
                AddAppCertToTrustedStore = false,
                // PLC certificates are often old-style; the user's confirmation is what makes one trusted.
                RejectSHA1SignedCertificates = false,
                MinimumCertificateKeySize = 1024
            },
            TransportConfigurations = new TransportConfigurationCollection(),
            TransportQuotas = new TransportQuotas { OperationTimeout = OperationTimeoutMs },
            ClientConfiguration = new ClientConfiguration { DefaultSessionTimeout = (int)SessionTimeoutMs }
        };
        await config.ValidateAsync(ApplicationType.Client, ct).ConfigureAwait(false);
        // The app's own certificate is made once, silently, on first use.
        var application = new ApplicationInstance(config, _telemetry);
        await application.CheckApplicationInstanceCertificatesAsync(true, null, ct).ConfigureAwait(false);
        config.CertificateValidator.CertificateValidation += OnCertificateValidation;
        _config = config;
        return config;
    }

    private void OnCertificateValidation(CertificateValidator sender, CertificateValidationEventArgs e)
    {
        var certificate = e.Certificate;
        if (certificate is null) return;
        if (_trust.IsTrusted(certificate.Thumbprint))
        {
            e.Accept = true;
            return;
        }
        _pendingCertificate = new PlcCertificateInfo(certificate.Thumbprint, certificate.Subject, certificate.NotAfter.ToString("yyyy-MM-dd"));
        e.Accept = false;
    }

    private PlcStatus FailureStatus(Exception ex)
    {
        var pending = _pendingCertificate;
        if (pending is not null)
            return new PlcStatus(PlcConnectionState.Untrusted, "The PLC's certificate is not trusted yet.", null, pending);
        return new PlcStatus(PlcConnectionState.Error, Describe(ex));
    }

    private void SetStatus(PlcStatus status)
    {
        Status = status;
        StatusChanged?.Invoke(status);
    }

    private static string? SecurityModeOf(ISession? session)
        => session?.Endpoint?.SecurityMode.ToString();

    private static string Describe(Exception ex) => ex switch
    {
        PlcMonitorException => ex.Message,
        ServiceResultException sre => Describe(sre.Result) + (string.IsNullOrWhiteSpace(sre.Message) ? string.Empty : " – " + sre.Message),
        _ => ex.Message
    };

    private static string Describe(ServiceResult result)
        => StatusCodes.GetBrowseName(result.StatusCode.Code) is { Length: > 0 } name ? name : result.StatusCode.ToString();

    /** Children of a node over the live session (forward hierarchical references, objects and variables). */
    private sealed class SessionNodeBrowser : ITagNodeBrowser
    {
        private readonly ISession _session;
        public SessionNodeBrowser(ISession session) => _session = session;

        public async Task<IReadOnlyList<BrowsedNode>> ChildrenAsync(NodeId parent, CancellationToken ct)
        {
            var request = new BrowseDescriptionCollection
            {
                new BrowseDescription
                {
                    NodeId = parent,
                    BrowseDirection = BrowseDirection.Forward,
                    ReferenceTypeId = ReferenceTypeIds.HierarchicalReferences,
                    IncludeSubtypes = true,
                    NodeClassMask = (uint)(NodeClass.Object | NodeClass.Variable),
                    ResultMask = (uint)BrowseResultMask.All
                }
            };
            var nodes = new List<BrowsedNode>();
            var response = await _session.BrowseAsync(null, null, 0, request, ct).ConfigureAwait(false);
            var result = response.Results.Count > 0 ? response.Results[0] : null;
            while (result is not null)
            {
                foreach (var reference in result.References)
                {
                    var id = ExpandedNodeId.ToNodeId(reference.NodeId, _session.NamespaceUris);
                    if (id is null) continue;
                    nodes.Add(new BrowsedNode(reference.BrowseName?.Name ?? string.Empty, reference.DisplayName?.Text ?? string.Empty, id));
                }
                if (result.ContinuationPoint is not { Length: > 0 } point) break;
                var next = await _session.BrowseNextAsync(null, false, new ByteStringCollection { point }, ct).ConfigureAwait(false);
                result = next.Results.Count > 0 ? next.Results[0] : null;
            }
            return nodes;
        }
    }
}

public sealed class PlcMonitorException : Exception
{
    public PlcMonitorException(string message) : base(message) { }
}
