using GrafcetStudio.App.Generators.Common;
using GrafcetStudio.CodeGen.Template;
using GrafcetStudio.Domain.Models;
using System;
using System.Collections.Generic;
using System.Linq;

namespace GrafcetStudio.App.Generators;

/// <summary>User-added Keyence output files: one file per project for each <c>templates/files/project/*.hbs</c>.</summary>
public interface ICustomFileGenerator
{
    IEnumerable<CodegenFile> Generate(CodegenPayload payload);
}

/// <summary>
/// Renders each loaded <c>file.project.&lt;Name&gt;</c> template into <c>&lt;Name&gt;.mnm</c>.
/// The template sees what System.hbs sees (project, system, units, variables) plus <c>unitContexts</c>:
/// for every unit, the same context unitAuto.hbs gets, so Init/Interlock can walk all devices, flows and steps.
/// </summary>
public sealed class CustomFileGenerator : ICustomFileGenerator
{
    public const string UnitContextsKey = "unitContexts";

    private readonly TemplateManager _templates;
    private readonly KeyenceGenerator _keyenceGenerator;

    public CustomFileGenerator(TemplateManager templates, KeyenceGenerator keyenceGenerator)
    {
        _templates = templates;
        _keyenceGenerator = keyenceGenerator;
    }

    public IEnumerable<CodegenFile> Generate(CodegenPayload payload)
    {
        var templateIds = OutputFileCatalog.ProjectTemplateIds(_templates.GetLoadedTemplateIds()).ToList();
        if (templateIds.Count == 0) return Array.Empty<CodegenFile>();

        _keyenceGenerator.EnsurePartials();
        var model = BuildModel(payload, _keyenceGenerator.BuildUnitContext);
        return templateIds.Select(id => Render(id, model, payload)).ToList();
    }

    /// <summary>The model a <c>files/project</c> template renders; also what the Template Editor lists as its variables.</summary>
    public static Dictionary<string, object> BuildModel(CodegenPayload payload, Func<CodegenPayload, GeneratorContext> buildUnitContext)
    {
        var model = CodeGeneratorService.ParseModel(new SystemControlGenerator().GenerateSystem(payload)) as Dictionary<string, object>
            ?? new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
        model[UnitContextsKey] = MultiFileGenerator.BuildUnitPayloads(payload).Select(buildUnitContext).ToList();
        return model;
    }

    private CodegenFile Render(string templateId, Dictionary<string, object> model, CodegenPayload payload)
    {
        var name = OutputFileCatalog.ProjectFileName(templateId);
        var path = OutputFileCatalog.CustomPath(name);
        string rendered;
        try
        {
            rendered = _templates.Render(templateId, model);
        }
        catch (Exception ex)
        {
            throw new InvalidOperationException($"{OutputFileCatalog.ProjectFilesFolder}/{name}.hbs: {ex.Message}", ex);
        }

        if (!string.IsNullOrWhiteSpace(rendered) && (rendered.Contains("->") || rendered.Contains("-&gt;")))
        {
            rendered = Keyence.MnemonicEmitter.ConvertPseudoExpressions(rendered, payload.Variables, path);
        }

        return new CodegenFile { Path = path, Content = rendered, Kind = CodegenFileKind.Custom };
    }
}
