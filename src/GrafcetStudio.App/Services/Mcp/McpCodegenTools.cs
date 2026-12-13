using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using GrafcetStudio.Mcp.Contracts;

namespace GrafcetStudio.App.Services.Mcp;

/// <summary>
/// generate_preview and validate_project: the editor page builds the same payload as the Generate button (after asking
/// the user), then the C# generator and checkers run here. Nothing is written: no file, no saved path, no push.
/// The payload carries local paths (template root, device library, output folder); it never goes back to the AI.
/// </summary>
public sealed class McpCodegenTools
{
    /// <summary>Most characters of generated code returned in one answer; the rest is cut, and one file can be asked for.</summary>
    public const int MaxPreviewChars = 120_000;

    private static readonly Regex PathPattern = new(@"(?:[A-Za-z]:[\\/]|\\\\)[^\s""'<>|;,]*", RegexOptions.Compiled);

    private readonly Func<string, JsonObject?, CancellationToken, Task<JsonNode?>> _callPage;
    private readonly CodegenRunner _runner;

    public McpCodegenTools(Func<string, JsonObject?, CancellationToken, Task<JsonNode?>> callPage, CodegenRunner runner)
    {
        _callPage = callPage;
        _runner = runner;
    }

    /// <summary>The generator name for a platform the AI gives: keyence → Keyence, siemens-lad. Null when unknown.</summary>
    public static string? NormalizePlatform(string? value)
    {
        var text = (value ?? string.Empty).Trim().ToLowerInvariant();
        return text switch
        {
            "" or "keyence" or "kv" => "Keyence",
            "siemens-lad" or "siemens" or "lad" => "siemens-lad",
            _ => null
        };
    }

    /// <summary>Replaces absolute Windows paths in a message with &lt;path&gt;, so a template error does not leak where files live.</summary>
    public static string ScrubPaths(string? text) => PathPattern.Replace(text ?? string.Empty, "<path>");

    public async Task<JsonNode?> GeneratePreviewAsync(JsonObject? args, CancellationToken cancellationToken)
    {
        var platform = RequirePlatform(args, required: true);
        var pageArgs = new JsonObject { ["platform"] = platform };
        var unitId = Text(args, "unitId");
        if (unitId.Length > 0) pageArgs["unitId"] = unitId;

        var page = await _callPage(McpPipeMethods.GeneratePreview, pageArgs, cancellationToken).ConfigureAwait(false) as JsonObject
                   ?? throw new McpToolErrorException("GrafcetStudio did not return the code generation input.");
        var payloadJson = page["payload"]?.ToJsonString()
                          ?? throw new McpToolErrorException("GrafcetStudio did not return the code generation input.");

        GrafcetStudio.Domain.Models.CodegenOutput output;
        try
        {
            var payload = CodegenRunner.ParsePayload(payloadJson);
            output = await Task.Run(() => _runner.Run(payload, null, platform), cancellationToken).ConfigureAwait(false);
        }
        catch (CodegenStepException ex)
        {
            throw new McpToolErrorException("Code generation failed (" + ex.StepSource + "): " + ScrubPaths(ex.Message));
        }

        var fileFilter = Text(args, "file");
        var files = output.Files
            .Where(f => fileFilter.Length == 0 || (f.Path ?? string.Empty).Contains(fileFilter, StringComparison.OrdinalIgnoreCase))
            .ToList();
        if (fileFilter.Length > 0 && files.Count == 0)
        {
            var names = string.Join(", ", output.Files.Select(f => ScrubPaths(f.Path)));
            throw new McpToolErrorException("No generated file matches \"" + fileFilter + "\". Files: " + names + ".");
        }

        var budget = MaxPreviewChars;
        var truncated = false;
        var fileNodes = new JsonArray();
        foreach (var file in files)
        {
            var content = file.Content ?? string.Empty;
            var node = new JsonObject { ["path"] = ScrubPaths(file.Path), ["chars"] = content.Length };
            if (content.Length <= budget)
            {
                node["content"] = content;
                budget -= content.Length;
            }
            else
            {
                node["content"] = budget > 0 ? content[..budget] : string.Empty;
                node["truncated"] = true;
                budget = 0;
                truncated = true;
            }
            fileNodes.Add(node);
        }

        var result = new JsonObject
        {
            ["platform"] = platform,
            ["unit"] = page["unit"]?.DeepClone(),
            ["files"] = fileNodes,
            ["warnings"] = new JsonArray(output.Warnings.Select(w => (JsonNode?)JsonValue.Create(ScrubPaths(w))).ToArray()),
            ["note"] = "Preview only: no file was written. The user writes files with Generate in GrafcetStudio."
        };
        if (truncated)
        {
            result["truncatedNote"] = "Output was cut at " + MaxPreviewChars + " characters. Call generate_preview again with \"file\" set to one path to read that file.";
        }
        return result;
    }

    public async Task<JsonNode?> ValidateProjectAsync(JsonObject? args, CancellationToken cancellationToken)
    {
        var platform = RequirePlatform(args, required: false);
        var page = await _callPage(McpPipeMethods.ValidateProject, new JsonObject { ["platform"] = platform }, cancellationToken).ConfigureAwait(false) as JsonObject
                   ?? throw new McpToolErrorException("GrafcetStudio did not return the project checks.");

        var unitNodes = new JsonArray();
        var errorCount = 0;
        var warningCount = 0;
        foreach (var unit in (page["units"] as JsonArray ?? new JsonArray()).OfType<JsonObject>())
        {
            var errors = new List<string>();
            var warnings = new List<string>();
            var error = unit["error"]?.GetValue<string>();
            if (!string.IsNullOrWhiteSpace(error))
            {
                errors.Add(error);
            }
            else if (unit["payload"] is JsonNode payloadNode)
            {
                try
                {
                    var payload = CodegenRunner.ParsePayload(payloadNode.ToJsonString());
                    payload.EnrichVariables();
                    warnings.AddRange(CodegenRunner.CollectCheckWarnings(payload, platform));
                }
                catch (Exception ex)
                {
                    errors.Add("Checks could not run: " + ex.Message);
                }
            }

            errorCount += errors.Count;
            warningCount += warnings.Count;
            unitNodes.Add(new JsonObject
            {
                ["unitId"] = unit["unitId"]?.DeepClone(),
                ["unitName"] = unit["unitName"]?.DeepClone(),
                ["ok"] = errors.Count == 0,
                ["errors"] = ToArray(errors),
                ["warnings"] = ToArray(warnings)
            });
        }

        var diagrams = page["diagrams"] as JsonArray ?? new JsonArray();
        foreach (var diagram in diagrams.OfType<JsonObject>())
        {
            foreach (var finding in (diagram["findings"] as JsonArray ?? new JsonArray()).OfType<JsonObject>())
            {
                if (finding["severity"]?.GetValue<string>() == "error") errorCount++;
                else warningCount++;
            }
        }

        return new JsonObject
        {
            ["platform"] = platform,
            ["ok"] = errorCount == 0,
            ["errorCount"] = errorCount,
            ["warningCount"] = warningCount,
            ["units"] = unitNodes,
            ["diagrams"] = diagrams.DeepClone(),
            ["note"] = "Generate stops at the first error of a unit, so fixing one error can reveal the next."
        };
    }

    private static string RequirePlatform(JsonObject? args, bool required)
    {
        var raw = Text(args, "platform");
        if (required && raw.Length == 0) throw new McpToolErrorException("platform is required: \"keyence\" or \"siemens-lad\".");
        return NormalizePlatform(raw)
               ?? throw new McpToolErrorException("Unknown platform \"" + raw + "\". Use \"keyence\" or \"siemens-lad\".");
    }

    private static string Text(JsonObject? args, string name)
    {
        return args?[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text.Trim() : string.Empty;
    }

    private static JsonArray ToArray(IEnumerable<string> items)
        => new(items.Select(i => (JsonNode?)JsonValue.Create(ScrubPaths(i))).ToArray());
}
