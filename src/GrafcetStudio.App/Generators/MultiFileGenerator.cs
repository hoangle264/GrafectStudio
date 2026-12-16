using GrafcetStudio.CodeGen.Template;
using GrafcetStudio.Domain.Models;
using System;
using System.Collections.Generic;
using System.Linq;

namespace GrafcetStudio.App.Generators;

/// <summary>
/// Composite generator for the Keyence mnemonic list platform.
/// It converts the legacy single-file Keyence generator into a multi-file payload
/// so the host/UI can preview each artifact independently.
/// </summary>
public sealed class MultiFileGenerator : ICodeGenerator
{
    private readonly KeyenceGenerator _keyenceGenerator;
    private readonly IErrorGenerator _errorGenerator;
    private readonly IDeviceManagerGenerator _deviceManagerGenerator;
    private readonly ISystemControlGenerator _systemControlGenerator;
    private readonly IMapIOGenerator _mapIoGenerator;
    private readonly ICustomFileGenerator _customFileGenerator;

    public MultiFileGenerator(
        KeyenceGenerator keyenceGenerator,
        IErrorGenerator errorGenerator,
        IDeviceManagerGenerator deviceManagerGenerator,
        ISystemControlGenerator systemControlGenerator,
        IMapIOGenerator mapIoGenerator,
        ICustomFileGenerator customFileGenerator)
    {
        _keyenceGenerator = keyenceGenerator;
        _errorGenerator = errorGenerator;
        _deviceManagerGenerator = deviceManagerGenerator;
        _systemControlGenerator = systemControlGenerator;
        _mapIoGenerator = mapIoGenerator;
        _customFileGenerator = customFileGenerator;
    }

    public string Platform => "Keyence";

    public IEnumerable<CodegenFile> GenerateFiles(CodegenPayload payload)
    {
        foreach (var unitPayload in BuildUnitPayloads(payload))
        {
            var unitName = SanitizeFileToken(unitPayload.Unit?.Label ?? unitPayload.Unit?.Name ?? unitPayload.Project?.Name ?? "Unit");

            yield return new CodegenFile
            {
                Path = OutputFileCatalog.UnitPath(unitName),
                Content = _keyenceGenerator.GenerateUnitContent(unitPayload),
                Kind = CodegenFileKind.Unit
            };
        }

        yield return new CodegenFile
        {
            Path = OutputFileCatalog.ErrorPath,
            Content = _errorGenerator.Generate(payload),
            Kind = CodegenFileKind.Error
        };

        yield return new CodegenFile
        {
            Path = OutputFileCatalog.SystemPath,
            Content = _systemControlGenerator.GenerateSystem(payload),
            Kind = CodegenFileKind.System
        };

        // User-added files (templates/files/project/*.hbs), one per project.
        foreach (var file in _customFileGenerator.Generate(payload))
        {
            yield return file;
        }

        if (payload.Flows.Any(flow => string.Equals(flow.Category, "orchestrator", StringComparison.OrdinalIgnoreCase)))
        {
            yield return new CodegenFile
            {
                Path = OutputFileCatalog.OrchestratorPath,
                Content = _systemControlGenerator.GenerateOrchestrator(payload),
                Kind = CodegenFileKind.Orchestrator
            };
        }

        yield return new CodegenFile
        {
            Path = OutputFileCatalog.DeviceManagerPath,
            Content = _deviceManagerGenerator.Generate(payload),
            Kind = CodegenFileKind.DeviceManager
        };

        if ((payload.IOMapping?.PhysicalIOs?.Count ?? 0) > 0 || (payload.IOMapping?.Entries?.Count ?? 0) > 0)
        {
            yield return new CodegenFile
            {
                Path = OutputFileCatalog.IOMappingPath,
                Content = _mapIoGenerator.Generate(payload, Array.Empty<GrafcetStudio.CodeGen.Runtime.Models.AggregatedOutputBinding>()),
                Kind = CodegenFileKind.IoMapping
            };
        }

        // Variable-first KV projects: the structs and globals the .mnm refers to by name.
        yield return new CodegenFile
        {
            Path = Keyence.KeyenceDeclarationGenerator.FilePath,
            Content = Keyence.KeyenceDeclarationGenerator.Generate(payload),
            Kind = CodegenFileKind.Declarations
        };
    }

    /// <summary>One payload per unit (the payload itself when it already targets one unit), as the unit files are split.</summary>
    internal static IEnumerable<CodegenPayload> BuildUnitPayloads(CodegenPayload payload)
    {
        if (payload.Unit is not null)
        {
            yield return payload;
            yield break;
        }

        var groupedFlows = (payload.Flows ?? new List<FlowInfo>())
            .Where(flow => flow?.Diagram is not null)
            .GroupBy(flow => string.IsNullOrWhiteSpace(flow!.Diagram!.UnitId) ? "__none__" : flow.Diagram.UnitId!, StringComparer.OrdinalIgnoreCase)
            .ToList();

        foreach (var group in groupedFlows)
        {
            var sample = group.First();
            var unitId = group.Key;
            var unit = (payload.Units ?? new List<UnitInfo>()).FirstOrDefault(item => string.Equals(item.Id, unitId, StringComparison.OrdinalIgnoreCase));
            var resolvedUnit = unit ?? new UnitInfo
            {
                Id = unitId,
                Name = string.Equals(unitId, "__none__", StringComparison.OrdinalIgnoreCase) ? "No unit" : sample.Diagram?.Unit,
                Label = string.Equals(unitId, "__none__", StringComparison.OrdinalIgnoreCase) ? "No unit" : sample.Diagram?.Unit
            };

            yield return new CodegenPayload
            {
                Platform = payload.Platform,
                TemplateRootPath = payload.TemplateRootPath,
                Project = payload.Project,
                Unit = resolvedUnit,
                Units = payload.Units,
                Flows = group.ToList(),
                Variables = payload.Variables,
                DeviceTypes = payload.DeviceTypes,
                DeviceLibraryPath = payload.DeviceLibraryPath,
                TemplateProfile = payload.TemplateProfile,
                TiaVersion = payload.TiaVersion,
                IOMapping = payload.IOMapping,
                UnitConfig = payload.UnitConfig
            };
        }
    }

    private static string SanitizeFileToken(string value)
    {
        if (string.IsNullOrWhiteSpace(value)) return "Unit";
        return new string(value.Trim().Select(ch => char.IsLetterOrDigit(ch) ? ch : '_').ToArray()).Trim('_');
    }
}
