using GrafcetStudio.App.Events;
using GrafcetStudio.App.Services;
using GrafcetStudio.App.Services.PlcMonitor;
using Opc.Ua;
using Prism.Events;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>PLC Monitor (docs/DESIGN_PLC_MONITOR.md): tag lookup by name, the service between page and reader, trust store.</summary>
public class PlcMonitorTests
{
    // ---- TagNodeResolver ------------------------------------------------------------------------------------

    /// <summary>A server tree: Objects → (Server in ns 0) and DeviceSet → KV-X520 → GlobalVars → variables.</summary>
    private sealed class FakeTree : ITagNodeBrowser
    {
        private readonly Dictionary<NodeId, List<BrowsedNode>> _children = new();
        public int BrowseCount { get; private set; }

        public NodeId Add(NodeId parent, string name, ushort ns = 4, string? displayName = null)
        {
            var id = new NodeId(parent.Identifier + "/" + name, ns);
            if (!_children.TryGetValue(parent, out var list)) _children[parent] = list = new List<BrowsedNode>();
            list.Add(new BrowsedNode(name, displayName ?? name, id));
            return id;
        }

        public Task<IReadOnlyList<BrowsedNode>> ChildrenAsync(NodeId parent, CancellationToken ct)
        {
            BrowseCount++;
            return Task.FromResult<IReadOnlyList<BrowsedNode>>(_children.TryGetValue(parent, out var list) ? list : new List<BrowsedNode>());
        }
    }

    private static (FakeTree Tree, NodeId ActiveWord, NodeId StepIn, NodeId Element) KeyenceLikeTree()
    {
        var tree = new FakeTree();
        var server = tree.Add(ObjectIds.ObjectsFolder, "Server", 0);
        tree.Add(server, "TransferShaft", 0); // a namespace-0 node of the same name must never match
        var device = tree.Add(ObjectIds.ObjectsFolder, "DeviceSet");
        var plc = tree.Add(device, "KV-X520");
        var globals = tree.Add(plc, "GlobalVars");
        var flow = tree.Add(globals, "TransferShaft");
        var active = tree.Add(flow, "ActiveWord");
        tree.Add(flow, "StepNo");
        var seq = tree.Add(globals, "stSequence");
        var indata = tree.Add(seq, "indata");
        var stepIn = tree.Add(indata, "stepin");
        var array = tree.Add(globals, "arrFlags");
        var element = tree.Add(array, "[3]");
        return (tree, active, stepIn, element);
    }

    [Fact]
    public async Task Resolver_finds_a_struct_member_by_name_wherever_the_plc_puts_its_variables()
    {
        var (tree, active, stepIn, _) = KeyenceLikeTree();
        var resolver = new TagNodeResolver(tree);
        Assert.Equal(active, await resolver.ResolveAsync("TransferShaft.ActiveWord", CancellationToken.None));
        Assert.Equal(stepIn, await resolver.ResolveAsync("STSEQUENCE.InData.StepIn", CancellationToken.None));
    }

    [Fact]
    public async Task Resolver_reads_array_elements_given_as_child_nodes()
    {
        var (tree, _, _, element) = KeyenceLikeTree();
        Assert.Equal(element, await new TagNodeResolver(tree).ResolveAsync("arrFlags[3]", CancellationToken.None));
    }

    [Fact]
    public async Task Resolver_says_which_segment_is_missing()
    {
        var (tree, _, _, _) = KeyenceLikeTree();
        var resolver = new TagNodeResolver(tree);
        var member = await Assert.ThrowsAsync<TagNotFoundException>(() => resolver.ResolveAsync("TransferShaft.CompleteWord", CancellationToken.None));
        Assert.Equal("\"CompleteWord\" not found under \"TransferShaft\"", member.Message);
        var root = await Assert.ThrowsAsync<TagNotFoundException>(() => resolver.ResolveAsync("MR100", CancellationToken.None));
        Assert.Equal("\"MR100\" not found under Objects", root.Message);
    }

    [Fact]
    public async Task Resolver_takes_a_node_id_as_it_is_and_caches_browsing()
    {
        var (tree, _, _, _) = KeyenceLikeTree();
        var resolver = new TagNodeResolver(tree);
        Assert.Equal(new NodeId("Root.X", 4), await resolver.ResolveAsync("ns=4;s=Root.X", CancellationToken.None));
        Assert.Equal(0, tree.BrowseCount);

        await resolver.ResolveAsync("TransferShaft.ActiveWord", CancellationToken.None);
        var afterFirst = tree.BrowseCount;
        await resolver.ResolveAsync("TransferShaft.ActiveWord", CancellationToken.None);
        await resolver.ResolveAsync("TransferShaft.StepNo", CancellationToken.None);
        Assert.Equal(afterFirst, tree.BrowseCount);
    }

    [Theory]
    [InlineData("a.b.c", "a|b|c")]
    [InlineData("arr[1].x", "arr[1]|x")]
    [InlineData("m[a.b].c", "m[a.b]|c")]
    public void Segments_split_on_dots_outside_brackets(string tag, string expected)
        => Assert.Equal(expected, string.Join("|", TagNodeResolver.SplitSegments(tag)));

    [Fact]
    public void Plain_values_are_what_the_page_can_read()
    {
        Assert.Equal(5L, OpcUaTagReader.ToPlain((uint)5));
        Assert.Equal(0x80000000L, OpcUaTagReader.ToPlain(0x80000000u));
        Assert.Equal(-3L, OpcUaTagReader.ToPlain((short)-3));
        Assert.Equal(true, OpcUaTagReader.ToPlain(true));
        Assert.Equal(1.5, OpcUaTagReader.ToPlain(1.5f));
        Assert.Null(OpcUaTagReader.ToPlain(null));
    }

    [Fact]
    public void Sample_time_is_on_this_pcs_clock_and_uses_the_plc_clock_only_for_the_delay()
    {
        var received = new DateTime(2026, 12, 24, 8, 0, 0, DateTimeKind.Utc);
        var plc = new DateTime(2001, 1, 1, 0, 0, 0, DateTimeKind.Utc);   // a PLC with a wrong date
        DateTime At(DateTime source, DateTime server, DateTime published) => OpcUaTagReader.SampleTime(source, server, published, received);
        Assert.Equal(received.AddMilliseconds(-150), At(plc, plc.AddMilliseconds(50), plc.AddMilliseconds(150)));
        Assert.Equal(received.AddMilliseconds(-100), At(DateTime.MinValue, plc.AddMilliseconds(50), plc.AddMilliseconds(150)));
        Assert.Equal(received, At(DateTime.MinValue, DateTime.MinValue, plc));
        Assert.Equal(received, At(plc, plc, DateTime.MinValue));
        Assert.Equal(received, At(plc.AddSeconds(5), plc, plc));          // sampled "after" it was sent
        Assert.Equal(received, At(plc.AddHours(-1), plc, plc));           // first value: unchanged for an hour
    }

    // ---- PlcMonitorService ----------------------------------------------------------------------------------

    private sealed class FakeReader : ITagReader
    {
        public PlcEndpoint? Endpoint { get; private set; }
        public List<IReadOnlyList<string>> Watched { get; } = new();
        public bool Disposed { get; private set; }
        public PlcStatus Status { get; private set; } = new(PlcConnectionState.Disconnected);
        public event Action<PlcStatus>? StatusChanged;
        public event Action<IReadOnlyList<TagValue>>? ValuesChanged;

        public Task ConnectAsync(PlcEndpoint endpoint, CancellationToken ct = default)
        {
            Endpoint = endpoint;
            Raise(new PlcStatus(PlcConnectionState.Connected, endpoint.Url, "None"));
            return Task.CompletedTask;
        }

        public Task WatchAsync(IReadOnlyList<string> tags, CancellationToken ct = default)
        {
            Watched.Add(tags.ToList());
            return Task.CompletedTask;
        }

        public Task DisconnectAsync() => Task.CompletedTask;

        public ValueTask DisposeAsync()
        {
            Disposed = true;
            return ValueTask.CompletedTask;
        }

        public void Raise(PlcStatus status)
        {
            Status = status;
            StatusChanged?.Invoke(status);
        }

        public void Push(params TagValue[] values) => ValuesChanged?.Invoke(values);
    }

    private sealed class Harness : IDisposable
    {
        public readonly string Dir = Path.Combine(Path.GetTempPath(), "grafcet-plcmon-" + Guid.NewGuid().ToString("N"));
        public readonly EventAggregator Events = new();
        public readonly List<JsonElement> Sent = new();
        public readonly List<FakeReader> Readers = new();
        public readonly PlcTrustStore Trust;
        private readonly WebMessageRouter _router;
        // Prism holds subscribers weakly: the service must stay referenced, as the app's container does.
        private readonly PlcMonitorService _service;

        public Harness()
        {
            Trust = new PlcTrustStore(Path.Combine(Dir, "trusted-plcs.txt"));
            var service = _service = new PlcMonitorService(Events,
                json => { lock (Sent) Sent.Add(JsonDocument.Parse(json).RootElement.Clone()); return Task.CompletedTask; },
                () => { var reader = new FakeReader(); Readers.Add(reader); return reader; },
                Trust, PlcMonitorService.PostTo(null), TimeSpan.FromMilliseconds(30));
            service.Init();
            _router = new WebMessageRouter(Events);
        }

        public void Post(object payload) => _router.Route(JsonSerializer.Serialize(new { type = "PLC_MONITOR", payload }));

        public List<JsonElement> Messages(string kind)
        {
            lock (Sent) return Sent.Where(m => m.GetProperty("kind").GetString() == kind).ToList();
        }

        public async Task<List<JsonElement>> WaitFor(string kind, int count)
        {
            for (var i = 0; i < 100 && Messages(kind).Count < count; i++) await Task.Delay(10);
            return Messages(kind);
        }

        public void Dispose()
        {
            if (Directory.Exists(Dir)) Directory.Delete(Dir, true);
        }
    }

    [Fact]
    public async Task Connect_passes_the_endpoint_and_the_watch_list_to_a_new_reader()
    {
        using var h = new Harness();
        h.Post(new { action = "watch", tags = new[] { "TransferShaft.ActiveWord", "", "Cell.StepNo" } });
        h.Post(new { action = "connect", url = "opc.tcp://192.168.0.10:4840", security = "none", user = "op", password = "pw" });

        var reader = Assert.Single(h.Readers);
        Assert.Equal(new PlcEndpoint("opc.tcp://192.168.0.10:4840", PlcSecurityChoice.None, "op", "pw"), reader.Endpoint);
        Assert.Equal(new[] { "TransferShaft.ActiveWord", "Cell.StepNo" }, reader.Watched.Single());
        var status = Assert.Single(await h.WaitFor("status", 1));
        Assert.Equal("connected", status.GetProperty("state").GetString());
        Assert.Equal("None", status.GetProperty("securityMode").GetString());
    }

    [Fact]
    public async Task Values_are_batched_into_one_message_with_every_change_in_order_and_its_time()
    {
        using var h = new Harness();
        h.Post(new { action = "connect", url = "opc.tcp://plc:4840" });
        var reader = h.Readers.Single();
        var sampled = new DateTime(2026, 12, 24, 8, 0, 0, 250, DateTimeKind.Utc);
        reader.Push(new TagValue("F.StepNo", 10L, true, null, sampled));
        reader.Push(new TagValue("F.StepNo", 20L, true, null, sampled.AddMilliseconds(100)), new TagValue("G.ActiveWord", 4L, true));
        reader.Push(new TagValue("MR100", null, false, "\"MR100\" not found under Objects"));

        var values = Assert.Single(await h.WaitFor("values", 1)).GetProperty("values").EnumerateArray().ToList();
        var steps = values.Where(v => v.GetProperty("tag").GetString() == "F.StepNo").ToList();
        Assert.Equal(new long[] { 10, 20 }, steps.Select(v => v.GetProperty("value").GetInt64()));
        var start = new DateTimeOffset(sampled).ToUnixTimeMilliseconds();
        Assert.Equal(new[] { start, start + 100 }, steps.Select(v => v.GetProperty("time").GetInt64()));
        var batch = values.Where(v => v.GetProperty("tag").GetString() != "F.StepNo").ToDictionary(v => v.GetProperty("tag").GetString()!, v => v);
        // No time from the PLC: the time it arrived.
        Assert.InRange(batch["G.ActiveWord"].GetProperty("time").GetInt64(), DateTimeOffset.UtcNow.AddMinutes(-1).ToUnixTimeMilliseconds(), DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        Assert.Equal(4, batch["G.ActiveWord"].GetProperty("value").GetInt64());
        Assert.False(batch["MR100"].GetProperty("good").GetBoolean());
        Assert.Contains("not found", batch["MR100"].GetProperty("error").GetString());
    }

    [Fact]
    public async Task Watch_after_connect_goes_to_the_live_reader()
    {
        using var h = new Harness();
        h.Post(new { action = "connect", url = "opc.tcp://plc:4840" });
        h.Post(new { action = "watch", tags = new[] { "A.StepNo" } });
        Assert.Equal(new[] { "A.StepNo" }, h.Readers.Single().Watched.Last());
        await Task.CompletedTask;
    }

    [Fact]
    public async Task Disconnect_drops_the_reader_and_its_late_events()
    {
        using var h = new Harness();
        h.Post(new { action = "connect", url = "opc.tcp://plc:4840" });
        var reader = h.Readers.Single();
        h.Post(new { action = "disconnect" });
        Assert.True(reader.Disposed);
        reader.Push(new TagValue("F.StepNo", 10L, true));
        reader.Raise(new PlcStatus(PlcConnectionState.Connected));

        await h.WaitFor("status", 2);
        await Task.Delay(80);
        Assert.Equal(new[] { "connected", "disconnected" }, h.Messages("status").Select(s => s.GetProperty("state").GetString()));
        Assert.Empty(h.Messages("values"));
    }

    [Fact]
    public async Task Untrusted_status_carries_the_certificate_and_trust_reconnects()
    {
        using var h = new Harness();
        h.Post(new { action = "connect", url = "opc.tcp://plc:4840", security = "secure" });
        h.Readers[0].Raise(new PlcStatus(PlcConnectionState.Untrusted, "The PLC's certificate is not trusted yet.", null,
            new PlcCertificateInfo("AB12CD", "CN=KV-X520", "2030-01-01")));
        var untrusted = (await h.WaitFor("status", 2))[1];
        Assert.Equal("untrusted", untrusted.GetProperty("state").GetString());
        Assert.Equal("AB12CD", untrusted.GetProperty("certificate").GetProperty("thumbprint").GetString());

        h.Post(new { action = "trust", thumbprint = "ab:12:cd" });
        Assert.True(h.Trust.IsTrusted("AB12CD"));
        Assert.Equal(2, h.Readers.Count);
        Assert.True(h.Readers[0].Disposed);
        Assert.Equal(PlcSecurityChoice.Secure, h.Readers[1].Endpoint!.Security);
    }

    [Fact]
    public void Trust_store_keeps_thumbprints_across_instances()
    {
        var dir = Path.Combine(Path.GetTempPath(), "grafcet-plctrust-" + Guid.NewGuid().ToString("N"));
        try
        {
            var path = Path.Combine(dir, "trusted-plcs.txt");
            new PlcTrustStore(path).Trust("aa bb cc");
            var again = new PlcTrustStore(path);
            Assert.True(again.IsTrusted("AABBCC"));
            Assert.False(again.IsTrusted("AABBCD"));
            Assert.False(again.IsTrusted(""));
        }
        finally
        {
            if (Directory.Exists(dir)) Directory.Delete(dir, true);
        }
    }

    [Theory]
    [InlineData("none", PlcSecurityChoice.None)]
    [InlineData("SECURE", PlcSecurityChoice.Secure)]
    [InlineData("", PlcSecurityChoice.Auto)]
    [InlineData("whatever", PlcSecurityChoice.Auto)]
    public void Security_choice_defaults_to_auto(string text, PlcSecurityChoice expected)
        => Assert.Equal(expected, PlcMonitorService.ParseSecurity(text));
}
