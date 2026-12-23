using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Serialization;
using GrafcetStudio.App.Generators;
using GrafcetStudio.App.Generators.Common;
using GrafcetStudio.CodeGen.Runtime.Models;
using GrafcetStudio.Domain.Models;
using GrafcetStudio.Domain.Resolution;

namespace GrafcetStudio.CodeGen.Template;

public sealed class TemplateVariableNode
{
    public string Name { get; init; } = string.Empty;
    /// <summary>object | list | string | number | bool | null</summary>
    public string Kind { get; set; } = "null";
    public string? Sample { get; set; }
    public List<TemplateVariableNode> Children { get; } = new();
    /// <summary>
    /// List nodes only: the field (e.g. "type") whose string value tells the items apart, or null.
    /// </summary>
    public string? Discriminator { get; set; }
    /// <summary>
    /// List nodes only: one merged item per discriminator value (Name = the value), so a template branch
    /// like {{#if (eq structName "Alarm")}} can be offered only the fields Alarm items have.
    /// </summary>
    public List<TemplateVariableNode> Variants { get; } = new();
}

/// <summary>
/// Describes the variables a template can reference, built from the current project payload.
/// Unit templates see the GeneratorContext; Error/System/DeviceManager/MapIO templates see the JSON
/// model their generator emits (see CodeGeneratorService); files/project templates see the System model
/// plus one GeneratorContext per unit (see CustomFileGenerator), so the scope depends on the file.
/// </summary>
public static class TemplateVariableCatalog
{
    private const int MaxDepth = 8;
    private const int MaxMergedItems = 200;
    private const int MaxSampleLength = 40;

    private static readonly JsonSerializerOptions ContextJson = new()
    {
        ReferenceHandler = ReferenceHandler.IgnoreCycles,
        MaxDepth = 64,
        IncludeFields = true,
        Converters = { new JsonStringEnumConverter() }
    };

    public static TemplateVariableNode Build(string relativePath, CodegenPayload payload)
    {
        payload.EnrichVariables();
        var normalized = relativePath.Replace('\\', '/');
        var folder = (Path.GetDirectoryName(normalized) ?? string.Empty).Replace('\\', '/');
        var name = Path.GetFileNameWithoutExtension(normalized).ToLowerInvariant();

        if (string.Equals(folder, OutputFileCatalog.ProjectFilesFolder, StringComparison.OrdinalIgnoreCase))
        {
            var sequenceResolver = new SequenceResolver();
            var model = CustomFileGenerator.BuildModel(payload, unitPayload => GeneratorContextBuilder.Build(unitPayload, sequenceResolver));
            return FromElement("", JsonSerializer.SerializeToElement(model, ContextJson), 0);
        }

        var root = FromJsonText(TryGenerateModel(folder, name, payload));
        if (root is not null) return root;

        var context = GeneratorContextBuilder.Build(payload, new SequenceResolver());
        var tree = FromElement("", JsonSerializer.SerializeToElement(context, ContextJson), 0);

        if (folder is "devices" or "custom-devices") return DevicePartialScope(context, name) ?? Descend(tree, "devices") ?? tree;
        if (name == "step-body") return Descend(tree, "flows", "steps") ?? tree;
        return tree;
    }

    /// <summary>
    /// Device partials are rendered with one <see cref="DeviceOutputGroup"/> each ({{renderDevice}} over
    /// deviceOutputGroups), so they see Commands / FlowCommands / ValueOperand, not the "devices" entries.
    /// Groups of the file's own kind (servo.hbs → servo) are preferred; null when no step calls a device
    /// command, and the caller falls back to "devices".
    /// </summary>
    private static TemplateVariableNode? DevicePartialScope(GeneratorContext context, string fileName)
    {
        var groups = context.deviceOutputGroups;
        if (groups.Count == 0) return null;

        var kind = GeneratorContextBuilder.NormalizeDeviceKind(fileName);
        var sameKind = groups.Where(group => string.Equals(group.DeviceKind, kind, StringComparison.OrdinalIgnoreCase)).ToList();
        var chosen = sameKind.Count > 0 ? sameKind : groups.ToList();
        return FromElement("", JsonSerializer.SerializeToElement(chosen, ContextJson), 0);
    }

    private static string? TryGenerateModel(string folder, string name, CodegenPayload payload)
    {
        var isBase = folder is "simple" or "packml" or "";
        if (!isBase) return null;

        return name switch
        {
            "error" when folder != "" => new ErrorGenerator().GenerateModel(payload, throwOnAlarmErrors: false),
            "system" or "systemcontrol" when folder != "" => new SystemControlGenerator().GenerateSystem(payload),
            "orchestrator" when folder != "" => new SystemControlGenerator().GenerateOrchestrator(payload),
            "devicemanager" when folder != "" => new DeviceManagerGenerator().Generate(payload),
            "mapio" => new MapIOGenerator().Generate(payload, Array.Empty<AggregatedOutputBinding>()),
            _ => null
        };
    }

    private static TemplateVariableNode? FromJsonText(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            using var doc = JsonDocument.Parse(json);
            return FromElement("", doc.RootElement, 0);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static TemplateVariableNode? Descend(TemplateVariableNode node, params string[] path)
    {
        var current = node;
        foreach (var segment in path)
        {
            current = current.Children.FirstOrDefault(child => string.Equals(child.Name, segment, StringComparison.OrdinalIgnoreCase));
            if (current is null) return null;
        }
        return current;
    }

    private static TemplateVariableNode FromElement(string name, JsonElement element, int depth)
    {
        var node = new TemplateVariableNode { Name = name };
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
                node.Kind = "object";
                if (depth >= MaxDepth) break;
                foreach (var property in element.EnumerateObject())
                {
                    node.Children.Add(FromElement(property.Name, property.Value, depth + 1));
                }
                break;
            case JsonValueKind.Array:
                node.Kind = "list";
                if (depth >= MaxDepth) break;
                var items = element.EnumerateArray().Take(MaxMergedItems).ToList();
                foreach (var item in items)
                {
                    Merge(node, FromElement(string.Empty, item, depth + 1));
                }
                AddVariants(node, items, depth);
                break;
            case JsonValueKind.String:
                node.Kind = "string";
                node.Sample = Truncate(element.GetString());
                break;
            case JsonValueKind.Number:
                node.Kind = "number";
                node.Sample = element.GetRawText();
                break;
            case JsonValueKind.True:
            case JsonValueKind.False:
                node.Kind = "bool";
                node.Sample = element.GetRawText();
                break;
        }
        return node;
    }

    private static readonly string[] DiscriminatorFields = { "structName", "type" };

    /// <summary>
    /// When every item is an object with a string "structName" (or "type") field, records one merged node per
    /// value next to the union, so items of different kinds don't leak fields into each other's suggestions.
    /// </summary>
    private static void AddVariants(TemplateVariableNode node, List<JsonElement> items, int depth)
    {
        if (items.Count == 0 || items.Any(item => item.ValueKind != JsonValueKind.Object)) return;

        foreach (var field in DiscriminatorFields)
        {
            var values = new List<string>();
            foreach (var item in items)
            {
                var property = item.EnumerateObject().FirstOrDefault(p => string.Equals(p.Name, field, StringComparison.OrdinalIgnoreCase));
                if (property.Value.ValueKind != JsonValueKind.String) { values.Clear(); break; }
                values.Add(property.Value.GetString() ?? string.Empty);
            }
            if (values.Count != items.Count) continue;

            node.Discriminator = field;
            for (var i = 0; i < items.Count; i++)
            {
                var variant = node.Variants.FirstOrDefault(v => string.Equals(v.Name, values[i], StringComparison.Ordinal));
                if (variant is null)
                {
                    variant = new TemplateVariableNode { Name = values[i], Kind = "object" };
                    node.Variants.Add(variant);
                }
                Merge(variant, FromElement(string.Empty, items[i], depth + 1));
            }
            return;
        }
    }

    /// <summary>Folds an array element into the list node, taking the union of children.</summary>
    private static void Merge(TemplateVariableNode target, TemplateVariableNode item)
    {
        foreach (var child in item.Children)
        {
            var existing = target.Children.FirstOrDefault(c => string.Equals(c.Name, child.Name, StringComparison.OrdinalIgnoreCase));
            if (existing is null)
            {
                target.Children.Add(child);
                continue;
            }

            if (existing.Kind == "null") existing.Kind = child.Kind;
            existing.Sample ??= child.Sample;
            Merge(existing, child);
            MergeVariants(existing, child);
        }
    }

    private static void MergeVariants(TemplateVariableNode target, TemplateVariableNode source)
    {
        if (source.Discriminator is null) return;
        if (target.Discriminator is not null && target.Discriminator != source.Discriminator) return;
        target.Discriminator = source.Discriminator;
        foreach (var variant in source.Variants)
        {
            var existing = target.Variants.FirstOrDefault(v => string.Equals(v.Name, variant.Name, StringComparison.Ordinal));
            if (existing is null) target.Variants.Add(variant);
            else Merge(existing, variant);
        }
    }

    private static string? Truncate(string? value)
        => value is null ? null : value.Length <= MaxSampleLength ? value : value[..MaxSampleLength] + "…";
}
