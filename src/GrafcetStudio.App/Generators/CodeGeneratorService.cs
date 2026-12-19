using GrafcetStudio.Domain.Models;
using GrafcetStudio.CodeGen.Template;
using System;
using System.Collections.Generic;
using System.Linq;

namespace GrafcetStudio.App.Generators;

public class CodeGeneratorService : ICodeGeneratorService
{
    private readonly Dictionary<string, ICodeGenerator> _generators;
    private readonly TemplateManager _templates;

    public CodeGeneratorService(IEnumerable<ICodeGenerator> generators, TemplateManager templates)
    {
        _generators = new(StringComparer.OrdinalIgnoreCase);
        foreach (var generator in generators) _generators[generator.Platform] = generator;
        _templates = templates;
    }

    public CodegenOutput Generate(string platform, CodegenPayload data)
    {
        if (!_generators.TryGetValue(platform, out var generator))
            throw new InvalidOperationException($"Unsupported platform: {platform}");

        var output = new CodegenOutput();
        foreach (var file in generator.GenerateFiles(data))
        {
            if (file is null) continue;
            if (string.IsNullOrWhiteSpace(file.Content))
            {
                // Empty files are left out; say so for a user-added one, or it just seems to be missing.
                if (file.Kind == CodegenFileKind.Custom)
                {
                    output.Warnings.Add($"{file.Path}: {OutputFileCatalog.ProjectFilesFolder}/{System.IO.Path.GetFileNameWithoutExtension(file.Path)}.hbs rendered an empty file, so it is not in the output.");
                }
                continue;
            }

            output.Files.Add(new CodegenFile
            {
                Path = string.IsNullOrWhiteSpace(file.Path) ? $"{platform}.st" : file.Path,
                Content = RenderIfTemplateExists(file, data.TemplateProfile, platform, data),
                Kind = file.Kind
            });
        }

        FormatKeyenceFiles(platform, output.Files);
        AttachRungs(platform, data, output.Files);
        return output;
    }

    /// <summary>
    /// Keyence .mnm files are laid out the way KV STUDIO exports them (one space between operands, no blank
    /// lines, CRLF), so importing a file into KV STUDIO and exporting it again gives the same text back.
    /// </summary>
    private static void FormatKeyenceFiles(string platform, IList<CodegenFile> files)
    {
        if (!string.Equals(platform, "Keyence", StringComparison.OrdinalIgnoreCase)) return;

        foreach (var file in files.Where(file => file.Path.EndsWith(".mnm", StringComparison.OrdinalIgnoreCase)))
        {
            file.Content = Keyence.KeyenceMnemonicFormat.Normalize(file.Content);
        }
    }

    /// <summary>
    /// Keyence .mnm files carry their rungs with stable keys so the UI can diff them against the
    /// "loaded" baseline (docs/DESIGN_OUTPUT_DIFF.md). Runs on the formatted text and does not change it.
    /// </summary>
    private static void AttachRungs(string platform, CodegenPayload data, IList<CodegenFile> files)
    {
        if (!string.Equals(platform, "Keyence", StringComparison.OrdinalIgnoreCase)) return;

        var symbols = Common.RungSymbolTable.Build(data);
        foreach (var file in files.Where(file => file.Path.EndsWith(".mnm", StringComparison.OrdinalIgnoreCase)))
        {
            file.Rungs = Keyence.KeyenceRungExtractor.Extract(file.Content, symbols);
        }
    }

    private string RenderIfTemplateExists(CodegenFile file, string profile, string platform, CodegenPayload payload)
    {
        // A user-added file is rendered by CustomFileGenerator already.
        if (file.Kind == CodegenFileKind.Custom) return file.Content;

        var path = file.Path?.Replace('\\', '/') ?? string.Empty;
        if (!path.EndsWith(".st", StringComparison.OrdinalIgnoreCase) && !path.EndsWith(".mnm", StringComparison.OrdinalIgnoreCase))
        {
            return file.Content;
        }

        var fileName = System.IO.Path.GetFileNameWithoutExtension(path);
        var folder = System.IO.Path.GetDirectoryName(path)?.Replace('\\', '/');
        var templateKey = ResolveTemplateKey(folder, fileName, profile);
        if (string.IsNullOrWhiteSpace(templateKey))
        {
            return file.Content;
        }

        var rendered = _templates.Render(templateKey, ParseModel(file.Content));
        if (string.Equals(platform, "Keyence", StringComparison.OrdinalIgnoreCase) &&
            !string.IsNullOrWhiteSpace(rendered) &&
            (rendered.Contains("->") || rendered.Contains("-&gt;")))
        {
            rendered = Keyence.MnemonicEmitter.ConvertPseudoExpressions(rendered, payload.Variables, path);
        }

        return rendered;
    }

    /// <summary>JSON text → case-insensitive dictionaries and lists, the shape the JSON-model templates render.</summary>
    internal static object ParseModel(string content)
    {
        try
        {
            using var doc = System.Text.Json.JsonDocument.Parse(content);
            return ConvertJsonElement(doc.RootElement.Clone());
        }
        catch (System.Text.Json.JsonException ex)
        {
            throw new InvalidOperationException($"Generated content is not valid JSON for template rendering: {ex.Message}", ex);
        }
    }

    private static object ConvertJsonElement(System.Text.Json.JsonElement element)
    {
        switch (element.ValueKind)
        {
            case System.Text.Json.JsonValueKind.Object:
                var dict = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
                foreach (var prop in element.EnumerateObject())
                {
                    dict[prop.Name] = ConvertJsonElement(prop.Value);
                }
                return dict;

            case System.Text.Json.JsonValueKind.Array:
                var list = new List<object>();
                foreach (var item in element.EnumerateArray())
                {
                    list.Add(ConvertJsonElement(item));
                }
                return list;

            case System.Text.Json.JsonValueKind.String:
                return element.GetString() ?? string.Empty;

            case System.Text.Json.JsonValueKind.Number:
                if (element.TryGetInt64(out long l)) return l;
                return element.GetDouble();

            case System.Text.Json.JsonValueKind.True:
                return true;

            case System.Text.Json.JsonValueKind.False:
                return false;

            case System.Text.Json.JsonValueKind.Null:
            default:
                return null!;
        }
    }

    private string? ResolveTemplateKey(string? folder, string fileName, string profile)
    {
        if (string.Equals(folder, OutputFileCatalog.DevicesFolder, StringComparison.OrdinalIgnoreCase))
        {
            if (string.Equals(fileName, OutputFileCatalog.DeviceManager, StringComparison.OrdinalIgnoreCase))
            {
                return RequireTemplate($"{profile}.DeviceManager");
            }
            if (string.Equals(fileName, OutputFileCatalog.IOMapping, StringComparison.OrdinalIgnoreCase))
            {
                return RequireTemplate($"{profile}.MapIO");
            }
        }

        if (string.IsNullOrWhiteSpace(folder))
        {
            if (string.Equals(fileName, OutputFileCatalog.Error, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(fileName, OutputFileCatalog.System, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(fileName, OutputFileCatalog.Orchestrator, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(fileName, OutputFileCatalog.SystemControl, StringComparison.OrdinalIgnoreCase))
            {
                return RequireTemplate($"{profile}.{fileName}");
            }
        }

        return null;
    }

    private string RequireTemplate(string key)
        => _templates.IsTemplateLoaded(key)
            ? key
            : throw new InvalidOperationException($"Template '{key}' is not loaded.");
}
