using GrafcetStudio.App.Services.PlcMonitor;
using Opc.Ua;
using Opc.Ua.Configuration;
using Opc.Ua.Server;
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>
/// OpcUaTagReader against a real OPC UA server in the test process (OPC Foundation stack): connect, find tags by
/// name, values pushed by the subscription, trust on first use, reconnect. Stands in for a PLC until one is tried
/// (docs/DESIGN_PLC_MONITOR.md, phase 0).
/// </summary>
[Collection("OpcUaServer")]
public sealed class PlcMonitorOpcUaTests : IAsyncLifetime
{
    private static readonly TimeSpan Wait = TimeSpan.FromSeconds(20);
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "grafcet-opcua-" + Guid.NewGuid().ToString("N"));
    private readonly List<IAsyncDisposable> _cleanup = new();

    public Task InitializeAsync() => Task.CompletedTask;

    public async Task DisposeAsync()
    {
        foreach (var item in Enumerable.Reverse(_cleanup)) await item.DisposeAsync();
        try { if (Directory.Exists(_dir)) Directory.Delete(_dir, true); } catch (IOException) { }
    }

    private sealed class Recorder
    {
        public readonly ConcurrentQueue<PlcStatus> Statuses = new();
        public readonly ConcurrentDictionary<string, TagValue> Values = new();
        public readonly ConcurrentQueue<TagValue> All = new();

        public Recorder(ITagReader reader)
        {
            reader.StatusChanged += Statuses.Enqueue;
            reader.ValuesChanged += values => { foreach (var v in values) { Values[v.Tag] = v; All.Enqueue(v); } };
        }

        public async Task<PlcStatus> WaitState(PlcConnectionState state)
        {
            var until = DateTime.UtcNow + Wait;
            while (DateTime.UtcNow < until)
            {
                var hit = Statuses.LastOrDefault(s => s.State == state);
                if (hit is not null) return hit;
                await Task.Delay(50);
            }
            throw new TimeoutException($"No {state} status; got: " + string.Join(", ", Statuses.Select(s => s.State + " " + s.Message)));
        }

        public async Task<TagValue> WaitValue(string tag, Func<TagValue, bool> match)
        {
            var until = DateTime.UtcNow + Wait;
            while (DateTime.UtcNow < until)
            {
                if (Values.TryGetValue(tag, out var v) && match(v)) return v;
                await Task.Delay(50);
            }
            throw new TimeoutException($"{tag}: " + (Values.TryGetValue(tag, out var last) ? $"{last.Value} good={last.Good} {last.Error}" : "no value")
                + "; statuses: " + string.Join(", ", Statuses.Select(s => s.State + " " + s.Message)));
        }
    }

    private OpcUaTagReader NewReader()
    {
        var reader = new OpcUaTagReader(Path.Combine(_dir, "client-pki"), new PlcTrustStore(Path.Combine(_dir, "client-pki", "trusted-plcs.txt")), TimeSpan.FromMilliseconds(300));
        _cleanup.Add(reader);
        return reader;
    }

    private async Task<TestPlcServer> StartServer(bool offerNone, int port = 0)
    {
        var server = await TestPlcServer.StartAsync(Path.Combine(_dir, "server-pki"), port == 0 ? FreePort() : port, offerNone);
        _cleanup.Add(server);
        return server;
    }

    [Fact]
    public async Task Reads_struct_members_by_name_and_follows_value_changes()
    {
        var server = await StartServer(offerNone: true);
        var reader = NewReader();
        var log = new Recorder(reader);
        await reader.WatchAsync(new[] { "TransferShaft.ActiveWord", "Cell.StepNo", "Nope.Member" });
        await reader.ConnectAsync(new PlcEndpoint(server.Url, PlcSecurityChoice.Auto));

        Assert.Equal("None", (await log.WaitState(PlcConnectionState.Connected)).SecurityMode);
        await log.WaitValue("TransferShaft.ActiveWord", v => v.Good && Equals(v.Value, 0L));
        await log.WaitValue("Cell.StepNo", v => v.Good && Equals(v.Value, 10L));
        var missing = await log.WaitValue("Nope.Member", v => !v.Good);
        Assert.Equal("\"Nope\" not found under Objects", missing.Error);

        server.Nodes.Set("ActiveWord", 0x10001u);
        server.Nodes.Set("StepNo", 20);
        await log.WaitValue("TransferShaft.ActiveWord", v => Equals(v.Value, 0x10001L));
        await log.WaitValue("Cell.StepNo", v => Equals(v.Value, 20L));

        // A new watch list replaces the old one on the live session; a tag that stays goes on without a new first value.
        log.Values.Clear();
        await reader.WatchAsync(new[] { "Cell.StepNo" });
        server.Nodes.Set("ActiveWord", 7u);
        await Task.Delay(800);
        Assert.Empty(log.Values);
        server.Nodes.Set("StepNo", 30);
        await log.WaitValue("Cell.StepNo", v => Equals(v.Value, 30L));

        // Back again: its first value is sent, and a tag not found is reported again.
        await reader.WatchAsync(new[] { "Cell.StepNo", "TransferShaft.ActiveWord", "Nope.Member" });
        await log.WaitValue("TransferShaft.ActiveWord", v => v.Good && Equals(v.Value, 7L));
        await log.WaitValue("Nope.Member", v => !v.Good);
    }

    [Fact]
    public async Task Changes_faster_than_the_publishing_interval_all_arrive_in_order_with_their_times()
    {
        var server = await StartServer(offerNone: true);
        var reader = NewReader();
        var log = new Recorder(reader);
        await reader.WatchAsync(new[] { "Cell.StepNo" });
        await reader.ConnectAsync(new PlcEndpoint(server.Url, PlcSecurityChoice.Auto));
        await log.WaitValue("Cell.StepNo", v => v.Good && Equals(v.Value, 10L));

        for (var step = 1; step <= 6; step++)
        {
            server.Nodes.Set("StepNo", step);
            await Task.Delay(130);
        }
        await log.WaitValue("Cell.StepNo", v => Equals(v.Value, 6L));

        var seen = log.All.Where(v => !Equals(v.Value, 10L)).ToList();
        Assert.Equal(new object?[] { 1L, 2L, 3L, 4L, 5L, 6L }, seen.Select(v => v.Value));
        var gaps = seen.Zip(seen.Skip(1), (a, b) => (b.At!.Value - a.At!.Value).TotalMilliseconds).ToList();
        Assert.All(gaps, ms => Assert.InRange(ms, 1, 600));
    }

    [Fact]
    public async Task Security_none_is_refused_when_the_plc_only_offers_encryption()
    {
        var server = await StartServer(offerNone: false);
        var reader = NewReader();
        var log = new Recorder(reader);
        await reader.ConnectAsync(new PlcEndpoint(server.Url, PlcSecurityChoice.None));
        Assert.Contains("does not allow security None", (await log.WaitState(PlcConnectionState.Error)).Message);
    }

    [Fact]
    public async Task An_unknown_plc_certificate_waits_for_the_user_then_connects_encrypted()
    {
        var server = await StartServer(offerNone: false);
        var trust = new PlcTrustStore(Path.Combine(_dir, "client-pki", "trusted-plcs.txt"));
        var reader = NewReader();
        var log = new Recorder(reader);
        await reader.WatchAsync(new[] { "Cell.StepNo" });
        await reader.ConnectAsync(new PlcEndpoint(server.Url, PlcSecurityChoice.Auto));

        var untrusted = await log.WaitState(PlcConnectionState.Untrusted);
        Assert.NotNull(untrusted.Certificate);
        Assert.Equal(server.CertificateThumbprint, untrusted.Certificate!.Thumbprint, ignoreCase: true);
        Assert.Empty(log.Values);

        trust.Trust(untrusted.Certificate.Thumbprint);
        var second = NewReader();
        var log2 = new Recorder(second);
        await second.WatchAsync(new[] { "Cell.StepNo" });
        await second.ConnectAsync(new PlcEndpoint(server.Url, PlcSecurityChoice.Auto));
        Assert.Equal("SignAndEncrypt", (await log2.WaitState(PlcConnectionState.Connected)).SecurityMode);
        await log2.WaitValue("Cell.StepNo", v => v.Good && Equals(v.Value, 10L));
    }

    [Fact]
    public async Task A_lost_connection_is_retried_and_watching_resumes()
    {
        var port = FreePort();
        var server = await StartServer(offerNone: true, port);
        var reader = NewReader();
        var log = new Recorder(reader);
        await reader.WatchAsync(new[] { "Cell.StepNo" });
        await reader.ConnectAsync(new PlcEndpoint(server.Url, PlcSecurityChoice.Auto));
        await log.WaitValue("Cell.StepNo", v => Equals(v.Value, 10L));

        await server.DisposeAsync();
        await log.WaitState(PlcConnectionState.Reconnecting);

        var again = await StartServer(offerNone: true, port);
        again.Nodes.Set("StepNo", 30);
        await log.WaitValue("Cell.StepNo", v => Equals(v.Value, 30L));
        Assert.Equal(PlcConnectionState.Connected, reader.Status.State);

        await reader.DisconnectAsync();
        Assert.Equal(PlcConnectionState.Disconnected, reader.Status.State);
    }

    private static int FreePort()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        return port;
    }
}

[CollectionDefinition("OpcUaServer", DisableParallelization = true)]
public sealed class OpcUaServerCollection { }

/// <summary>A small OPC UA server shaped like a PLC: Objects → DeviceSet → PLC → GlobalVars → struct variables.</summary>
internal sealed class TestPlcServer : IAsyncDisposable
{
    private readonly ApplicationInstance _application;
    private readonly StandardServer _server;
    private bool _stopped;

    private TestPlcServer(ApplicationInstance application, StandardServer server, TestPlcNodes.Factory factory, string url, string thumbprint)
    {
        _application = application;
        _server = server;
        Factory = factory;
        Url = url;
        CertificateThumbprint = thumbprint;
    }

    private TestPlcNodes.Factory Factory { get; }
    public TestPlcNodes Nodes => Factory.Created ?? throw new InvalidOperationException("Server has no node manager yet.");
    public string Url { get; }
    public string CertificateThumbprint { get; }

    public static async Task<TestPlcServer> StartAsync(string pkiRoot, int port, bool offerNone)
    {
        var telemetry = DefaultTelemetry.Create(_ => { });
        string Store(string name) => Path.Combine(pkiRoot, name);
        var url = $"opc.tcp://localhost:{port}/TestPlc";
        var policies = new ServerSecurityPolicyCollection
        {
            new ServerSecurityPolicy { SecurityMode = MessageSecurityMode.SignAndEncrypt, SecurityPolicyUri = SecurityPolicies.Basic256Sha256 }
        };
        if (offerNone) policies.Add(new ServerSecurityPolicy { SecurityMode = MessageSecurityMode.None, SecurityPolicyUri = SecurityPolicies.None });
        var config = new ApplicationConfiguration(telemetry)
        {
            ApplicationName = "Test PLC",
            ApplicationUri = $"urn:localhost:GrafcetStudio:TestPlc",
            ApplicationType = ApplicationType.Server,
            SecurityConfiguration = new SecurityConfiguration
            {
                ApplicationCertificate = new CertificateIdentifier { StoreType = CertificateStoreType.Directory, StorePath = Store("own"), SubjectName = "CN=Test PLC, O=GrafcetStudio" },
                TrustedPeerCertificates = new CertificateTrustList { StoreType = CertificateStoreType.Directory, StorePath = Store("trusted") },
                TrustedIssuerCertificates = new CertificateTrustList { StoreType = CertificateStoreType.Directory, StorePath = Store("issuers") },
                RejectedCertificateStore = new CertificateTrustList { StoreType = CertificateStoreType.Directory, StorePath = Store("rejected") },
                // A PLC is set to accept the monitor's certificate; this one accepts any.
                AutoAcceptUntrustedCertificates = true
            },
            TransportConfigurations = new TransportConfigurationCollection(),
            TransportQuotas = new TransportQuotas { OperationTimeout = 15000 },
            ServerConfiguration = new ServerConfiguration
            {
                BaseAddresses = { url },
                SecurityPolicies = policies,
                UserTokenPolicies = { new UserTokenPolicy(UserTokenType.Anonymous) },
                MinRequestThreadCount = 2,
                MaxRequestThreadCount = 20
            }
        };
        await config.ValidateAsync(ApplicationType.Server);
        var application = new ApplicationInstance(config, telemetry);
        await application.CheckApplicationInstanceCertificatesAsync(true, null);
        config.CertificateValidator.CertificateValidation += (_, e) => e.Accept = true;
        var factory = new TestPlcNodes.Factory();
        var server = new StandardServer();
        server.AddNodeManager(factory);
        await application.StartAsync(server);
        var thumbprint = config.SecurityConfiguration.ApplicationCertificate.Certificate?.Thumbprint ?? string.Empty;
        return new TestPlcServer(application, server, factory, url, thumbprint);
    }

    public async ValueTask DisposeAsync()
    {
        if (_stopped) return;
        _stopped = true;
        await _server.StopAsync(CancellationToken.None);
        _server.Dispose();
    }
}

internal sealed class TestPlcNodes : CustomNodeManager2
{
    public const string Namespace = "urn:GrafcetStudio:TestPlc";
    private readonly Dictionary<string, BaseDataVariableState> _variables = new();

    private TestPlcNodes(IServerInternal server, ApplicationConfiguration config) : base(server, config, Namespace) { }

    public sealed class Factory : INodeManagerFactory
    {
        public TestPlcNodes? Created { get; private set; }
        public StringCollection NamespacesUris => new() { Namespace };
        public INodeManager Create(IServerInternal server, ApplicationConfiguration configuration) => Created = new TestPlcNodes(server, configuration);
    }

    public override void CreateAddressSpace(IDictionary<NodeId, IList<IReference>> externalReferences)
    {
        lock (Lock)
        {
            var deviceSet = Folder(null, "DeviceSet");
            if (!externalReferences.TryGetValue(ObjectIds.ObjectsFolder, out var references))
                externalReferences[ObjectIds.ObjectsFolder] = references = new List<IReference>();
            deviceSet.AddReference(ReferenceTypeIds.Organizes, true, ObjectIds.ObjectsFolder);
            references.Add(new NodeStateReference(ReferenceTypeIds.Organizes, false, deviceSet.NodeId));

            var globals = Folder(Folder(deviceSet, "KV-X520"), "GlobalVars");
            var shaft = Folder(globals, "TransferShaft");
            _variables["ActiveWord"] = Variable(shaft, "ActiveWord", DataTypeIds.UInt32, 0u);
            var cell = Folder(globals, "Cell");
            _variables["StepNo"] = Variable(cell, "StepNo", DataTypeIds.Int32, 10);
            AddPredefinedNode(SystemContext, deviceSet);
        }
    }

    public void Set(string name, object value)
    {
        lock (Lock)
        {
            var variable = _variables[name];
            variable.Value = value;
            variable.Timestamp = DateTime.UtcNow;
            variable.ClearChangeMasks(SystemContext, false);
        }
    }

    private FolderState Folder(NodeState? parent, string name)
    {
        var path = parent is null ? name : parent.NodeId.Identifier + "." + name;
        var folder = new FolderState(parent)
        {
            SymbolicName = name,
            ReferenceTypeId = ReferenceTypeIds.Organizes,
            TypeDefinitionId = ObjectTypeIds.FolderType,
            NodeId = new NodeId(path, NamespaceIndex),
            BrowseName = new QualifiedName(name, NamespaceIndex),
            DisplayName = new LocalizedText(name),
            EventNotifier = EventNotifiers.None
        };
        parent?.AddChild(folder);
        return folder;
    }

    private BaseDataVariableState Variable(NodeState parent, string name, NodeId dataType, object value)
    {
        var variable = new BaseDataVariableState(parent)
        {
            SymbolicName = name,
            ReferenceTypeId = ReferenceTypeIds.HasComponent,
            TypeDefinitionId = VariableTypeIds.BaseDataVariableType,
            NodeId = new NodeId(parent.NodeId.Identifier + "." + name, NamespaceIndex),
            BrowseName = new QualifiedName(name, NamespaceIndex),
            DisplayName = new LocalizedText(name),
            DataType = dataType,
            ValueRank = ValueRanks.Scalar,
            AccessLevel = AccessLevels.CurrentRead,
            UserAccessLevel = AccessLevels.CurrentRead,
            Value = value,
            StatusCode = StatusCodes.Good,
            Timestamp = DateTime.UtcNow
        };
        parent.AddChild(variable);
        return variable;
    }
}
