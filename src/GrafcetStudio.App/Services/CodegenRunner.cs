using GrafcetStudio.App.Generators;
using GrafcetStudio.CodeGen.Template;
using GrafcetStudio.Domain.Models;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

namespace GrafcetStudio.App.Services;

/// <summary>A step of code generation that failed: source names the step ("template-loader", "codegen"...).</summary>
public sealed class CodegenStepException : Exception
{
    public CodegenStepException(string source, string message) : base(message)
    {
        StepSource = source;
    }

    public string StepSource { get; }
}

/// <summary>
/// The steps of code generation shared by the Generate button and the MCP tools: read the payload the editor built,
/// load the templates, generate, and add the checkers' warnings. Writes no file and saves no setting.
/// Runs one generation at a time, because the template manager is shared.
/// </summary>
public class CodegenRunner
{
    private static readonly JsonSerializerOptions PayloadJsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() }
    };

    private readonly ICodeGeneratorService _codegen;
    private readonly TemplateManager _templateManager;
    private readonly object _sync = new();

    public CodegenRunner(ICodeGeneratorService codegen, TemplateManager templateManager)
    {
        _codegen = codegen;
        _templateManager = templateManager;
    }

    public static CodegenPayload ParsePayload(string rawJson)
    {
        return JsonSerializer.Deserialize<CodegenPayload>(rawJson, PayloadJsonOptions)
               ?? throw new CodegenStepException("codegen", "Invalid codegen payload.");
    }

    /// <summary>Loads the templates under the payload's template root (or <paramref name="fallbackTemplatePath"/>) and checks them.</summary>
    public void PrepareTemplates(CodegenPayload payload, string? fallbackTemplatePath)
    {
        lock (_sync)
        {
            PrepareTemplatesCore(payload, fallbackTemplatePath);
        }
    }

    /// <summary>Generates the files of <paramref name="platform"/> (the payload's own platform when it has one) and adds the checkers' warnings.</summary>
    public CodegenOutput Generate(CodegenPayload payload, string? platform)
    {
        lock (_sync)
        {
            return GenerateCore(payload, platform);
        }
    }

    /// <summary>Both steps under one lock, for callers that have nothing to do between them.</summary>
    public CodegenOutput Run(CodegenPayload payload, string? fallbackTemplatePath, string? platform)
    {
        lock (_sync)
        {
            PrepareTemplatesCore(payload, fallbackTemplatePath);
            return GenerateCore(payload, platform);
        }
    }

    /// <summary>The warnings Generate adds after the generator ran; the payload must already have its variables enriched.</summary>
    public static List<string> CollectCheckWarnings(CodegenPayload payload, string platform)
    {
        var warnings = new List<string>();
        warnings.AddRange(GrafcetStudio.CodeGen.Runtime.DeviceActionChecker.Check(payload));
        warnings.AddRange(GrafcetStudio.CodeGen.Runtime.AssignmentActionChecker.Check(payload));
        warnings.AddRange(GrafcetStudio.CodeGen.Runtime.StepSkipDelayChecker.Check(payload));
        warnings.AddRange(GrafcetStudio.CodeGen.Runtime.StepConditionChecker.Check(payload));
        // Error.mnm is generated only for Keyence (MultiFileGenerator).
        if (string.Equals(platform, "Keyence", StringComparison.OrdinalIgnoreCase))
        {
            // First in the list: it is the one that makes the code unfit to load.
            warnings.InsertRange(0, GrafcetStudio.CodeGen.Runtime.FlowBranchChecker.Check(payload));
            warnings.AddRange(ErrorGenerator.CollectWarnings(payload));
        }
        return warnings;
    }

    private void PrepareTemplatesCore(CodegenPayload payload, string? fallbackTemplatePath)
    {
        if (string.IsNullOrWhiteSpace(payload.TemplateRootPath))
        {
            payload.TemplateRootPath = fallbackTemplatePath ?? string.Empty;
        }

        if (!string.IsNullOrWhiteSpace(payload.TemplateRootPath))
        {
            var loadResult = TemplateLoader.LoadFromPath(payload.TemplateRootPath);
            if (!loadResult.IsValid)
            {
                throw new CodegenStepException("template-loader", string.Join("; ", loadResult.Errors));
            }

            try
            {
                // The singleton manager keeps what earlier runs registered: drop the user-added output files
                // so one whose .hbs was deleted or renamed is not generated any more.
                _templateManager.ResetTemplatesWithPrefix(OutputFileCatalog.ProjectTemplatePrefix);
                _templateManager.RegisterTemplates(loadResult.Templates.Values.ToList());
            }
            catch (Exception ex)
            {
                throw new CodegenStepException("template-validation", ex.Message);
            }

            if (loadResult.Warnings.Count > 0)
            {
                Console.WriteLine($"[Template Loader] Warnings: {string.Join("; ", loadResult.Warnings)}");
            }
        }

        var health = _templateManager.ValidateHealth(null);
        if (!health.IsValid)
        {
            throw new CodegenStepException("template-validation", string.Join("; ", health.Errors));
        }
    }

    private CodegenOutput GenerateCore(CodegenPayload payload, string? platform)
    {
        try
        {
            payload.EnrichVariables();
            var resolved = string.IsNullOrWhiteSpace(payload.Platform) ? platform ?? string.Empty : payload.Platform;
            var output = _codegen.Generate(resolved, payload);
            output.Warnings.AddRange(CollectCheckWarnings(payload, resolved));
            return output;
        }
        catch (CodegenStepException)
        {
            throw;
        }
        catch (Exception ex)
        {
            throw new CodegenStepException("codegen", ex.Message);
        }
    }
}
