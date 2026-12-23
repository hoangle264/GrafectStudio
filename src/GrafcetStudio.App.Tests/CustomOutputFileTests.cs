using GrafcetStudio.App.Generators;
using GrafcetStudio.CodeGen.Template;
using GrafcetStudio.Domain.Models;
using GrafcetStudio.Domain.Resolution;
using HandlebarsDotNet;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>User-added output files: templates/files/project/&lt;Name&gt;.hbs → &lt;Name&gt;.mnm, one per project.</summary>
public class CustomOutputFileTests
{
    private static string MakeRoot(params (string Path, string Content)[] files)
    {
        var root = Path.Combine(Path.GetTempPath(), "outfiles-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        foreach (var (file, content) in files)
        {
            var path = Path.Combine(root, file.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, content);
        }
        return root;
    }

    private static CodegenPayload TwoUnitPayload() => new()
    {
        Project = new ProjectInfo { Name = "Demo" },
        TemplateProfile = "simple",
        Units = new List<UnitInfo>
        {
            new() { Id = "unit-a", Name = "Loader", Label = "Loader" },
            new() { Id = "unit-b", Name = "Press", Label = "Press" }
        },
        Variables = new List<DeviceVariable>
        {
            new() { Label = "Lamp", Address = "MR500" },
            new() { Label = "Start", Address = "MR501" }
        },
        Flows = new List<FlowInfo>
        {
            new()
            {
                Id = "flow-a",
                Name = "Flow A",
                Diagram = new DiagramInfo { Id = "diag-a", UnitId = "unit-a", Unit = "Loader", BaseMr = "100" },
                Steps = new List<Step> { new() { Id = "step-a", Number = 1, ExecAddress = "@MR100", DoneAddress = "@MR101" } },
                Transitions = new List<Transition>()
            },
            new()
            {
                Id = "flow-b",
                Name = "Flow B",
                Diagram = new DiagramInfo { Id = "diag-b", UnitId = "unit-b", Unit = "Press", BaseMr = "200" },
                Steps = new List<Step> { new() { Id = "step-b", Number = 1, ExecAddress = "@MR200", DoneAddress = "@MR201" } },
                Transitions = new List<Transition>()
            }
        }
    };

    /// <summary>The real pipeline (multi-file generator + template rendering) over the given templates.</summary>
    private static CodegenOutput Generate(CodegenPayload payload, params TemplateEntry[] extra)
    {
        var templates = new TemplateManager(Handlebars.Create());
        var entries = new[] { "Error", "System", "DeviceManager", "MapIO" }
            .Select(name => new TemplateEntry { Id = "simple." + name, Name = name + ".hbs", Content = "; " + name })
            .Concat(extra)
            .ToList();
        templates.RegisterTemplates(entries);

        var keyence = new KeyenceGenerator(templates, new SequenceResolver());
        var multiFile = new MultiFileGenerator(keyence, new ErrorGenerator(), new DeviceManagerGenerator(),
            new SystemControlGenerator(), new MapIOGenerator(), new CustomFileGenerator(templates, keyence));
        return new CodeGeneratorService(new ICodeGenerator[] { multiFile }, templates).Generate("Keyence", payload);
    }

    private static TemplateEntry ProjectFile(string name, string content)
        => new() { Id = OutputFileCatalog.ProjectTemplatePrefix + name, Name = name + ".hbs", Content = content };

    [Fact]
    public void Loader_ReadsProjectFileTemplates()
    {
        var root = MakeRoot(("files/project/Init.hbs", "; init"), ("files/project/Interlock.hbs", "; interlock"));
        try
        {
            var result = TemplateLoader.LoadFromPath(root);

            Assert.True(result.IsValid, string.Join("; ", result.Errors));
            Assert.Equal("; init", result.Templates["file.project.Init"].Content);
            Assert.False(result.Templates["file.project.Init"].IsPartial);
            Assert.True(result.Templates.ContainsKey("file.project.Interlock"));
        }
        finally { Directory.Delete(root, true); }
    }

    [Theory]
    [InlineData("System")]
    [InlineData("error")]
    [InlineData("DeviceManager")]
    [InlineData("KV_Declarations")]
    [InlineData("Unit_X")]
    [InlineData("unit_loader")]
    [InlineData("CON")]
    public void Loader_RejectsNamesTheAppAlreadyUses(string name)
    {
        var root = MakeRoot(($"files/project/{name}.hbs", "; clash"));
        try
        {
            var result = TemplateLoader.LoadFromPath(root);

            Assert.False(result.IsValid);
            Assert.Contains(result.Errors, error => error.Contains($"files/project/{name}.hbs"));
            Assert.DoesNotContain(result.Templates.Keys, key => key.StartsWith(OutputFileCatalog.ProjectTemplatePrefix));
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public void CatalogValidation_AcceptsOrdinaryNames()
    {
        Assert.Null(OutputFileCatalog.ValidateCustomName("Init"));
        Assert.Null(OutputFileCatalog.ValidateCustomName("Interlock_2"));
        Assert.NotNull(OutputFileCatalog.ValidateCustomName(" Init"));
        Assert.NotNull(OutputFileCatalog.ValidateCustomName("Init."));
    }

    [Fact]
    public void Generate_RendersInitMnmWithEveryUnitContext()
    {
        var output = Generate(TwoUnitPayload(), ProjectFile("Init",
            "; {{project.name}}\n{{#each unitContexts}}; Init {{unit.label}} {{#each flows}}{{name}}{{/each}}\n{{/each}}"));

        var init = Assert.Single(output.Files, file => file.Path == "Init.mnm");
        Assert.Equal(CodegenFileKind.Custom, init.Kind);
        Assert.Contains("; Demo", init.Content);
        Assert.Contains("; Init Loader Flow A", init.Content);
        Assert.Contains("; Init Press Flow B", init.Content);
        Assert.NotNull(init.Rungs);
    }

    [Fact]
    public void Generate_SeesTheSameSystemModelAsSystemHbs()
    {
        var output = Generate(TwoUnitPayload(), ProjectFile("Init",
            "{{#each units}}; unit {{label}}\n{{/each}}; lamp {{variables.Lamp.address}}"));

        var init = Assert.Single(output.Files, file => file.Path == "Init.mnm");
        Assert.Contains("; unit Loader", init.Content);
        Assert.Contains("; unit Press", init.Content);
        Assert.Contains("; lamp MR500", init.Content);
    }

    [Fact]
    public void Generate_ConvertsPseudoExpressions()
    {
        var output = Generate(TwoUnitPayload(), ProjectFile("Interlock", "Start -> OUT Lamp\n"));

        var interlock = Assert.Single(output.Files, file => file.Path == "Interlock.mnm");
        Assert.DoesNotContain("->", interlock.Content);
        Assert.Contains("OUT", interlock.Content);
    }

    [Fact]
    public void Generate_WarnsWhenTheTemplateRendersNothing()
    {
        var output = Generate(TwoUnitPayload(), ProjectFile("Init", "{{#if nothing}}x{{/if}}"));

        Assert.DoesNotContain(output.Files, file => file.Path == "Init.mnm");
        Assert.Contains(output.Warnings, warning => warning.Contains("Init.mnm") && warning.Contains("files/project/Init.hbs"));
    }

    [Fact]
    public void Generate_ReportsWhichFileFailedToRender()
    {
        var ex = Assert.ThrowsAny<Exception>(() => Generate(TwoUnitPayload(), ProjectFile("Init", "{{> no_such_partial}}")));
        Assert.Contains("files/project/Init.hbs", ex.Message);
    }

    [Fact]
    public void MultiFile_ListsCustomFilesAfterSystemWithKinds()
    {
        var output = Generate(TwoUnitPayload(), ProjectFile("Init", "; init"), ProjectFile("Interlock", "; interlock"));
        var paths = output.Files.Select(file => file.Path).ToList();

        Assert.Equal(paths.IndexOf("System.mnm") + 1, paths.IndexOf("Init.mnm"));
        Assert.Equal(paths.IndexOf("Init.mnm") + 1, paths.IndexOf("Interlock.mnm"));
        Assert.Equal(CodegenFileKind.Unit, output.Files.Single(f => f.Path == "Units/Unit_Loader.mnm").Kind);
        Assert.Equal(CodegenFileKind.Error, output.Files.Single(f => f.Path == "Error.mnm").Kind);
        Assert.Equal(CodegenFileKind.System, output.Files.Single(f => f.Path == "System.mnm").Kind);
        Assert.Equal(CodegenFileKind.DeviceManager, output.Files.Single(f => f.Path == "Devices/DeviceManager.mnm").Kind);
        Assert.Equal(CodegenFileKind.Custom, output.Files.Single(f => f.Path == "Interlock.mnm").Kind);
    }

    [Fact]
    public void MultiFile_WithoutProjectFileTemplates_AddsNothing()
    {
        var output = Generate(TwoUnitPayload());
        Assert.DoesNotContain(output.Files, file => file.Kind == CodegenFileKind.Custom);
        Assert.Empty(output.Warnings);
    }

    [Fact]
    public void TemplateEditor_ListsProjectFilesAndFlagsRejectedNames()
    {
        var root = MakeRoot(("files/project/Init.hbs", "; init"), ("files/project/System.hbs", "; clash"));
        try
        {
            var entries = TemplateCatalog.List(root);

            var init = entries.Single(e => e.Path == "files/project/Init.hbs");
            Assert.True(init.Active);
            Assert.Contains("Init.mnm", init.Description);
            var clash = entries.Single(e => e.Path == "files/project/System.hbs");
            Assert.False(clash.Active);
            Assert.Contains("already generated", clash.Note);
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public void TemplateEditor_NewFile_IsListedLoadedAndRendersWithoutWarning()
    {
        var root = MakeRoot();
        try
        {
            Assert.Equal("files/project/Init.hbs", TemplateCatalog.CreateProjectFile(root, " Init.hbs "));

            Assert.True(TemplateCatalog.List(root).Single(e => e.Path == "files/project/Init.hbs").Active);
            var content = File.ReadAllText(Path.Combine(root, "files", "project", "Init.hbs"));
            var output = Generate(TwoUnitPayload(), ProjectFile("Init", content));
            var init = Assert.Single(output.Files, file => file.Path == "Init.mnm");
            Assert.Contains(";Loader", init.Content);
            Assert.Contains(";Press", init.Content);
            Assert.DoesNotContain(output.Warnings, warning => warning.Contains("Init.mnm"));
        }
        finally { Directory.Delete(root, true); }
    }

    [Theory]
    [InlineData("")]
    [InlineData("System")]
    [InlineData("Unit_A")]
    [InlineData("../Init")]
    [InlineData("a/b")]
    public void TemplateEditor_NewFile_RejectsBadNames(string name)
    {
        var root = MakeRoot();
        try
        {
            Assert.Throws<InvalidOperationException>(() => TemplateCatalog.CreateProjectFile(root, name));
            Assert.Empty(Directory.EnumerateFileSystemEntries(root));
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public void TemplateEditor_NewFile_NeverOverwrites()
    {
        var root = MakeRoot(("files/project/Init.hbs", "; mine"));
        try
        {
            var error = Assert.Throws<InvalidOperationException>(() => TemplateCatalog.CreateProjectFile(root, "init"));
            Assert.Contains("already exists", error.Message);
            Assert.Equal("; mine", File.ReadAllText(Path.Combine(root, "files", "project", "Init.hbs")));
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public void TemplateEditor_VariablesOfAProjectFileIncludeUnitContexts()
    {
        var root = TemplateVariableCatalog.Build("files/project/Init.hbs", TwoUnitPayload());

        Assert.Contains(root.Children, c => c.Name == "units" && c.Kind == "list");
        Assert.Contains(root.Children, c => c.Name == "variables");
        var unitContexts = root.Children.Single(c => c.Name == CustomFileGenerator.UnitContextsKey);
        Assert.Equal("list", unitContexts.Kind);
        Assert.Contains(unitContexts.Children, c => c.Name == "devices");
        Assert.Contains(unitContexts.Children.Single(c => c.Name == "unit").Children, c => c.Name == "label");
    }

    [Fact]
    public void TemplateManager_ResetByPrefix_DropsADeletedProjectFile()
    {
        var templates = new TemplateManager(Handlebars.Create());
        templates.RegisterTemplates(new List<TemplateEntry>
        {
            ProjectFile("Init", "; init"),
            new() { Id = "simple.System", Name = "System.hbs", Content = "; System" }
        });

        templates.ResetTemplatesWithPrefix(OutputFileCatalog.ProjectTemplatePrefix);

        Assert.False(templates.IsTemplateLoaded("file.project.Init"));
        Assert.True(templates.IsTemplateLoaded("simple.System"));
    }
}
