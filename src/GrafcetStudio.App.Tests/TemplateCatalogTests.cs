using GrafcetStudio.CodeGen.Template;
using Xunit;

namespace GrafcetStudio.App.Tests;

public class TemplateCatalogTests
{
    private static string MakeRoot(params string[] files)
    {
        var root = Path.Combine(Path.GetTempPath(), "tplcat-" + Guid.NewGuid().ToString("N"));
        foreach (var file in files)
        {
            var path = Path.Combine(root, file.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, file.EndsWith("profile.txt") ? "simple" : "x");
        }
        return root;
    }

    [Fact]
    public void List_ShowsOnlyTheCanonicalName()
    {
        var root = MakeRoot("unit-error.hbs", "unitError.hbs", "unit.hbs");
        try
        {
            var entries = TemplateCatalog.List(root);
            var unit = Assert.Single(entries);
            Assert.Equal("unit.hbs", unit.Path);
            Assert.Empty(unit.Ignored);
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public void Load_ReportsFormerAliasNamesAsErrors()
    {
        var root = MakeRoot("unit-error.hbs", "output.hbs", "MapIO.hbs", "unit.hbs");
        try
        {
            var result = TemplateLoader.LoadFromPath(root);
            Assert.False(result.IsValid);
            Assert.Contains(result.Errors, e => e.Contains("'unit-error.hbs'") && e.Contains("unit.hbs"));
            Assert.Contains(result.Errors, e => e.Contains("'output.hbs'") && e.Contains("unit.hbs"));
            Assert.Contains(result.Errors, e => e.Contains("'MapIO.hbs'") && e.Contains("simple/MapIO.hbs"));
        }
        finally { Directory.Delete(root, true); }
    }

    [Theory]
    [InlineData("unitError.hbs")]
    [InlineData("unitManual.hbs")]
    [InlineData("unitOrigin.hbs")]
    [InlineData("unitAuto.hbs")]
    [InlineData("unitMainOutput.hbs")]
    public void Load_ReportsTheFiveFormerUnitSectionsAsErrors(string name)
    {
        var root = MakeRoot("unit.hbs", name);
        try
        {
            var result = TemplateLoader.LoadFromPath(root);
            Assert.False(result.IsValid);
            var error = Assert.Single(result.Errors);
            Assert.Contains($"'{name}'", error);
            Assert.Contains("move its content into 'unit.hbs'", error);
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public void Load_ReadsUnitHbsAsTheUnitModuleTemplate()
    {
        var root = MakeRoot("unit.hbs");
        try
        {
            var result = TemplateLoader.LoadFromPath(root);
            Assert.True(result.IsValid, string.Join("; ", result.Errors));
            Assert.True(result.Templates.ContainsKey("uc.main"));
            Assert.False(result.Templates["uc.main"].IsPartial);
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public void List_MarksPackmlInactiveUnlessProfileSelectsIt()
    {
        var root = MakeRoot("profile.txt", "simple/UnitCode.hbs", "packml/UnitCode.hbs");
        try
        {
            var entries = TemplateCatalog.List(root);
            Assert.True(entries.Single(e => e.Path == "simple/UnitCode.hbs").Active);
            Assert.False(entries.Single(e => e.Path == "packml/UnitCode.hbs").Active);
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public void List_PutsSiemensLadTemplateUnderItsOwnPlatform()
    {
        var root = MakeRoot("default.lad.hbs");
        try
        {
            var entry = Assert.Single(TemplateCatalog.List(root));
            Assert.Equal("Siemens LAD", entry.Platform);
        }
        finally { Directory.Delete(root, true); }
    }
}

public class TemplateSyntaxCheckerTests
{
    [Theory]
    [InlineData("{{#each a}}{{name}}{{/each}}")]
    [InlineData("{{#unless a}}x{{else}}y{{/unless}}")]
    public void Check_ReturnsNullForValidTemplates(string source) => Assert.Null(TemplateSyntaxChecker.Check(source));

    [Theory]
    [InlineData("{{#unless a}}x")]
    [InlineData("{{#with a}}{{#each b}}{{/with}}{{/each}}")]
    [InlineData("{{#if a}}x{{/each}}")]
    [InlineData("{{foo")]
    public void Check_ReturnsMessageForBrokenTemplates(string source) => Assert.False(string.IsNullOrEmpty(TemplateSyntaxChecker.Check(source)));
}

public class TemplatePreviewServiceTests
{
    private static void WriteBaseTemplates(string root)
    {
        var simple = Path.Combine(root, "simple");
        Directory.CreateDirectory(simple);
        foreach (var name in new[] { "Error", "System", "SystemControl", "DeviceManager", "MapIO" })
        {
            File.WriteAllText(Path.Combine(simple, name + ".hbs"), "; " + name);
        }
    }

    [Fact]
    public void Render_UsesUnsavedTextForTheEditedFileOnly()
    {
        var root = Path.Combine(Path.GetTempPath(), "tplprev-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var file = Path.Combine(root, "unit.hbs");
        File.WriteAllText(file, "ON-DISK");
        WriteBaseTemplates(root);
        try
        {
            var payload = new GrafcetStudio.Domain.Models.CodegenPayload
            {
                Project = new GrafcetStudio.Domain.Models.ProjectInfo { Name = "Demo" },
                Unit = new GrafcetStudio.Domain.Models.UnitInfo { Name = "Main" }
            };

            var result = TemplatePreviewService.Render(root, Path.GetFullPath(file), "UNSAVED {{unit.name}}", payload);

            var unit = Assert.Single(result.Files, f => f.Path.StartsWith("Units/"));
            Assert.Contains("UNSAVED", unit.Content);
            Assert.DoesNotContain("ON-DISK", unit.Content);
            Assert.Empty(result.Warnings);
            Assert.Equal("ON-DISK", File.ReadAllText(file));
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public void Render_WarnsWhenEditedFileIsNotLoadedByTheGenerator()
    {
        var root = Path.Combine(Path.GetTempPath(), "tplprev-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        WriteBaseTemplates(root);
        Directory.CreateDirectory(Path.Combine(root, "packml"));
        File.WriteAllText(Path.Combine(root, "packml", "Error.hbs"), "B");
        try
        {
            var payload = new GrafcetStudio.Domain.Models.CodegenPayload
            {
                Unit = new GrafcetStudio.Domain.Models.UnitInfo { Name = "Main" }
            };

            var result = TemplatePreviewService.Render(root, Path.GetFullPath(Path.Combine(root, "packml", "Error.hbs")), "X", payload);

            Assert.Single(result.Warnings);
        }
        finally { Directory.Delete(root, true); }
    }
}

public class TemplateVariableCatalogTests
{
    private static GrafcetStudio.Domain.Models.CodegenPayload Payload() => new()
    {
        Project = new GrafcetStudio.Domain.Models.ProjectInfo { Name = "Demo" },
        Unit = new GrafcetStudio.Domain.Models.UnitInfo { Name = "Main" },
        Variables = new List<GrafcetStudio.Domain.Models.DeviceVariable>
        {
            new() { Label = "UnitMain", Format = "Motor", Address = "@M1" }
        },
        DeviceTypes = new List<GrafcetStudio.Domain.Models.DeviceType>
        {
            new() { Name = "Motor", Signals = new List<GrafcetStudio.Domain.Models.DeviceSignal> { new() { Id = "run", Name = "Run" } } }
        }
    };

    [Fact]
    public void Build_UnitTemplate_ExposesGeneratorContext()
    {
        var root = TemplateVariableCatalog.Build("unit.hbs", Payload());
        Assert.Contains(root.Children, c => c.Name == "devices" && c.Kind == "list");
        var devices = root.Children.Single(c => c.Name == "devices");
        Assert.Contains(devices.Children, c => c.Name == "label" && c.Sample == "UnitMain");
        Assert.Contains(devices.Children.Single(c => c.Name == "signals").Children, c => c.Name == "name");
    }

    [Fact]
    public void StepCount_IsOfferedAndRendersPerFlow()
    {
        static GrafcetStudio.Domain.Models.FlowInfo Flow(string name, int steps) => new()
        {
            Id = name,
            Name = name,
            Steps = Enumerable.Range(1, steps)
                .Select(n => new GrafcetStudio.Domain.Models.Step { Id = $"{name}-{n}", Number = n, Label = $"S{n}", ExecAddress = $"@MR{n}00", DoneAddress = $"@MR{n}01" }).ToList()
        };
        var payload = Payload();
        payload.Flows = new List<GrafcetStudio.Domain.Models.FlowInfo> { Flow("A", 3), Flow("B", 1), Flow("C", 0) };

        var flows = TemplateVariableCatalog.Build("unit.hbs", payload).Children.Single(c => c.Name == "flows");
        Assert.Contains(flows.Children, c => c.Name == "stepCount" && c.Kind == "number" && c.Sample == "3");

        var context = GrafcetStudio.App.Generators.Common.GeneratorContextBuilder.Build(payload, new GrafcetStudio.Domain.Resolution.SequenceResolver());
        var render = HandlebarsDotNet.Handlebars.Create().Compile(
            "{{#each flows}}{{name}}={{stepCount}}{{#each steps}} {{../stepCount}}{{/each}};{{/each}}");
        Assert.Equal("A=3 3 3 3;B=1 1;C=0;", render(context));
    }

    [Fact]
    public void Build_DevicePartial_StartsAtTheDeviceElement()
    {
        var root = TemplateVariableCatalog.Build("devices/cylinder.hbs", Payload());
        Assert.Contains(root.Children, c => c.Name == "partialName");
    }

    [Fact]
    public void Build_ErrorTemplate_UsesTheErrorGeneratorModel()
    {
        var root = TemplateVariableCatalog.Build("simple/Error.hbs", Payload());
        Assert.DoesNotContain(root.Children, c => c.Name == "devices");
    }

    [Fact]
    public void Build_ErrorTemplate_KeepsDeviceGroupFieldsApartPerType()
    {
        var payload = Payload();
        payload.Variables = new List<GrafcetStudio.Domain.Models.DeviceVariable>
        {
            new() { Label = "CY01", Format = "Cylinder", SignalAddresses = new Dictionary<string, string> { ["Cmd.CtrlHome"] = "CY01.Cmd.CtrlHome" } },
            new() { Label = "AL01", Format = "Alarm", SignalAddresses = new Dictionary<string, string> { ["Code"] = "AL01.Code" } }
        };

        var root = TemplateVariableCatalog.Build("simple/Error.hbs", payload);
        var groups = root.Children.Single(c => c.Name == "deviceGroups");

        Assert.Equal("structName", groups.Discriminator);
        static List<string> Keys(TemplateVariableNode group) => group.Children.Single(c => c.Name == "devices")
            .Children.Single(c => c.Name == "signalAddresses").Children.Select(c => c.Name).ToList();

        var alarm = Keys(groups.Variants.Single(v => v.Name == "Alarm"));
        Assert.Contains("Code", alarm);
        Assert.DoesNotContain("Cmd.CtrlHome", alarm);

        var cylinder = Keys(groups.Variants.Single(v => v.Name == "Cylinder"));
        Assert.Contains("Cmd.CtrlHome", cylinder);
        Assert.DoesNotContain("Code", cylinder);

        // The union stays for code outside a type branch.
        Assert.Contains("Code", Keys(groups));
        Assert.Contains("Cmd.CtrlHome", Keys(groups));
    }
}
