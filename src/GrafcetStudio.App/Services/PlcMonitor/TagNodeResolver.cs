using Opc.Ua;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace GrafcetStudio.App.Services.PlcMonitor;

/** One child node as the server's Browse returns it. */
public sealed record BrowsedNode(string BrowseName, string DisplayName, NodeId Id);

/** The part of an OPC UA session the resolver needs; a fake tree stands in for it in tests. */
public interface ITagNodeBrowser
{
    /** Forward hierarchical children (objects and variables) of a node. */
    Task<IReadOnlyList<BrowsedNode>> ChildrenAsync(NodeId parent, CancellationToken ct);
}

/**
 * Finds the node of a PLC tag by name ("TransferShaft.ActiveWord"), so no NodeId (and no namespace index, which may
 * change after a download) is written in code. The first segment is searched breadth-first under Objects, since
 * where a PLC puts its variables differs by maker; the next segments are children of the node before. A tag
 * written as a NodeId ("ns=4;s=...") is used as it is.
 */
public sealed class TagNodeResolver
{
    /** How deep under Objects the first segment is searched, and how many nodes at most, so a big server stays quick. */
    public const int MaxRootDepth = 4;
    public const int MaxRootNodes = 5000;

    private readonly ITagNodeBrowser _browser;
    private readonly Dictionary<NodeId, IReadOnlyList<BrowsedNode>> _children = new();
    private readonly Dictionary<string, NodeId?> _roots = new(StringComparer.OrdinalIgnoreCase);

    public TagNodeResolver(ITagNodeBrowser browser) => _browser = browser;

    /** The node of the tag; throws TagNotFoundException with the segment that could not be found. */
    public async Task<NodeId> ResolveAsync(string tag, CancellationToken ct)
    {
        var text = (tag ?? string.Empty).Trim();
        if (text.Length == 0) throw new TagNotFoundException(tag ?? string.Empty, "empty tag");
        if (LooksLikeNodeId(text))
        {
            try { return NodeId.Parse(text); }
            catch (Exception ex) { throw new TagNotFoundException(text, "invalid NodeId: " + ex.Message); }
        }

        var segments = SplitSegments(text);
        var node = await FindRootAsync(segments[0], ct).ConfigureAwait(false)
            ?? await FindRootElementAsync(segments[0], ct).ConfigureAwait(false)
            ?? throw new TagNotFoundException(text, $"\"{segments[0]}\" not found under Objects");
        for (var i = 1; i < segments.Count; i++)
        {
            node = await FindChildAsync(node, segments[i], ct).ConfigureAwait(false)
                ?? throw new TagNotFoundException(text, $"\"{segments[i]}\" not found under \"{string.Join(".", segments.Take(i))}\"");
        }
        return node;
    }

    /** Forget cached nodes (after a reconnect the PLC may hold a new program). */
    public void Clear()
    {
        _children.Clear();
        _roots.Clear();
    }

    public static bool LooksLikeNodeId(string text)
        => text.StartsWith("ns=", StringComparison.OrdinalIgnoreCase)
        || text.StartsWith("nsu=", StringComparison.OrdinalIgnoreCase)
        || (text.Length > 2 && text[1] == '=' && "isgbISGB".IndexOf(text[0]) >= 0);

    /** "a.b[2].c" → a, b[2], c: dots inside brackets do not split. */
    public static List<string> SplitSegments(string tag)
    {
        var segments = new List<string>();
        var current = new StringBuilder();
        var depth = 0;
        foreach (var ch in tag)
        {
            if (ch == '[') depth++;
            else if (ch == ']' && depth > 0) depth--;
            if (ch == '.' && depth == 0)
            {
                segments.Add(current.ToString().Trim());
                current.Clear();
                continue;
            }
            current.Append(ch);
        }
        segments.Add(current.ToString().Trim());
        if (segments.Any(s => s.Length == 0)) throw new TagNotFoundException(tag, "empty name between dots");
        return segments;
    }

    private async Task<NodeId?> FindRootAsync(string name, CancellationToken ct)
    {
        if (_roots.TryGetValue(name, out var cached)) return cached;
        var queue = new Queue<(NodeId Node, int Depth)>();
        queue.Enqueue((ObjectIds.ObjectsFolder, 0));
        var visited = new HashSet<NodeId> { ObjectIds.ObjectsFolder };
        NodeId? found = null;
        while (queue.Count > 0 && found is null && visited.Count <= MaxRootNodes)
        {
            var (node, depth) = queue.Dequeue();
            var children = await ChildrenAsync(node, ct).ConfigureAwait(false);
            // The server's own objects (Server, Aliases...) live in namespace 0 and never hold PLC variables.
            var candidates = children.Where(c => c.Id.NamespaceIndex != 0).ToList();
            found = Match(candidates, name)?.Id;
            if (found is not null || depth + 1 >= MaxRootDepth) continue;
            foreach (var child in candidates)
            {
                if (visited.Add(child.Id)) queue.Enqueue((child.Id, depth + 1));
            }
        }
        _roots[name] = found;
        return found;
    }

    private async Task<NodeId?> FindChildAsync(NodeId parent, string segment, CancellationToken ct)
    {
        var children = await ChildrenAsync(parent, ct).ConfigureAwait(false);
        var exact = Match(children, segment);
        if (exact is not null) return exact.Id;
        if (!TrySplitElement(segment, out var name, out var index)) return null;
        var array = Match(children, name);
        return array is null ? null : await FindElementAsync(array.Id, index, ct).ConfigureAwait(false);
    }

    /** A first segment that is an array element ("arr[3]") whose element is a child node of the array. */
    private async Task<NodeId?> FindRootElementAsync(string segment, CancellationToken ct)
    {
        if (!TrySplitElement(segment, out var name, out var index)) return null;
        var array = await FindRootAsync(name, ct).ConfigureAwait(false);
        return array is null ? null : await FindElementAsync(array, index, ct).ConfigureAwait(false);
    }

    /** An array element may be a child of the array node, named "[3]" or "3". */
    private async Task<NodeId?> FindElementAsync(NodeId array, string index, CancellationToken ct)
    {
        var elements = await ChildrenAsync(array, ct).ConfigureAwait(false);
        return (Match(elements, "[" + index + "]") ?? Match(elements, index))?.Id;
    }

    private static bool TrySplitElement(string segment, out string name, out string index)
    {
        var bracket = segment.IndexOf('[');
        name = bracket > 0 ? segment[..bracket].Trim() : string.Empty;
        index = bracket > 0 && segment.EndsWith(']') ? segment[(bracket + 1)..^1].Trim() : string.Empty;
        return name.Length > 0 && index.Length > 0;
    }

    private static BrowsedNode? Match(IEnumerable<BrowsedNode> nodes, string name)
        => nodes.FirstOrDefault(n => string.Equals(n.BrowseName, name, StringComparison.OrdinalIgnoreCase))
        ?? nodes.FirstOrDefault(n => string.Equals(n.DisplayName, name, StringComparison.OrdinalIgnoreCase));

    private async Task<IReadOnlyList<BrowsedNode>> ChildrenAsync(NodeId node, CancellationToken ct)
    {
        if (_children.TryGetValue(node, out var cached)) return cached;
        var children = await _browser.ChildrenAsync(node, ct).ConfigureAwait(false);
        _children[node] = children;
        return children;
    }
}

public sealed class TagNotFoundException : Exception
{
    public TagNotFoundException(string tag, string reason) : base(reason) => Tag = tag;
    public string Tag { get; }
}
