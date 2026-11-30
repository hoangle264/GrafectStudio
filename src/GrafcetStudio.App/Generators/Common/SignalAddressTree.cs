using System;
using System.Collections.Generic;

namespace GrafcetStudio.App.Generators.Common;

/// <summary>
/// Turns a flat signal address map whose nested-struct leaves use dotted keys ("Sensor.Fwd")
/// into a tree templates can walk: <c>{{signalAddresses.Sensor.Fwd}}</c>. Handlebars splits a path
/// on dots, so a flat "Sensor.Fwd" key is never reached that way. The original flat keys are kept,
/// so <c>{{lookup signalAddresses "Sensor.Fwd"}}</c> keeps working.
/// </summary>
public static class SignalAddressTree
{
    public static IDictionary<string, object> Build(IDictionary<string, string>? flat)
    {
        var root = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
        if (flat is null) return root;

        foreach (var (key, value) in flat) root[key] = value;

        foreach (var (key, value) in flat)
        {
            if (!key.Contains('.')) continue;

            var parts = key.Split('.');
            var node = root;
            for (var i = 0; i < parts.Length - 1; i++)
            {
                if (!node.TryGetValue(parts[i], out var child) || child is not Dictionary<string, object> childNode)
                {
                    // A container has no address of its own; if a stale string sits there, the tree wins.
                    childNode = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
                    node[parts[i]] = childNode;
                }
                node = childNode;
            }
            node[parts[^1]] = value;
        }

        return root;
    }
}
