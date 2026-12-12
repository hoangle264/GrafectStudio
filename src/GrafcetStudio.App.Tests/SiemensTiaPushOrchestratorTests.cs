using GrafcetStudio.App.Events;
using GrafcetStudio.App.Generators;
using GrafcetStudio.App.Services;
using GrafcetStudio.App.Services.Siemens;
using GrafcetStudio.CodeGen.Template;
using GrafcetStudio.Domain.Models;
using HandlebarsDotNet;
using Microsoft.Web.WebView2.Wpf;
using Prism.Events;
using System.Text.Json;
using Xunit;

namespace GrafcetStudio.App.Tests;

public class SiemensTiaPushOrchestratorTests
{
    [Fact]
    public async Task PushAsync_GeneratesSiemensLadXmlBeforeCallingTiaService()
    {
        var codegen = new FakeCodeGeneratorService();
        var tia = new CapturingSiemensTiaProjectService();
        var bridge = new CapturingBridgeService();
        var orchestrator = new SiemensTiaPushOrchestrator(
            new EventAggregator(),
            codegen,
            tia,
            bridge,
            new ConfigService(Path.Combine(Path.GetTempPath(), "grafcetstudio-test-" + Guid.NewGuid().ToString("N"), "config.json")),
            new TemplateManager(Handlebars.Create()));

        var result = await orchestrator.PushAsync(new PushSiemensLadPayload
        {
            Platform = "siemens-lad",
            RawJson = "{\"platform\":\"siemens-lad\",\"project\":{\"name\":\"Demo\"}}",
            DeviceName = "PLC Station",
            PlcName = "PLC_1",
            TargetFolderPath = "Program blocks/Grafcet",
            OverwriteMode = "Overwrite"
        });

        Assert.True(result.Ok);
        Assert.Equal("siemens-lad", codegen.Platform);
        Assert.NotNull(tia.Request);
        Assert.Equal("PLC Station", tia.Request!.DeviceName);
        Assert.Equal("PLC_1", tia.Request.PlcName);
        Assert.Equal("Program blocks/Grafcet", tia.Request.TargetFolderPath);
        Assert.Equal("Main_Grafcet_LAD", tia.Request.BlockName);
        Assert.Equal(SiemensOverwriteMode.Overwrite, tia.Request.OverwriteMode);
        Assert.Contains("SW.Blocks.FC", tia.Request.XmlContent);
        Assert.NotNull(bridge.LastPushResult);

        var json = JsonSerializer.Serialize(bridge.LastPushResult);
        Assert.Contains("generatedXmlPath", json);
        Assert.Contains("generated successfully", json);
        Assert.Contains("completed successfully", json);
    }

    [Fact]
    public async Task PushAsync_ReportsManualFallbackWhenBridgeIsMissing()
    {
        var codegen = new FakeCodeGeneratorService();
        var tia = new FailingSiemensTiaProjectService(SiemensPushResult.Failure(
            SiemensTiaProjectServiceStatus.BridgeNotFound,
            "TIA bridge executable was not found.",
            new SiemensPushRequest
            {
                DeviceName = "PLC Station",
                PlcName = "PLC_1",
                TargetFolderPath = "Program blocks/Grafcet",
                BlockName = "Main_Grafcet_LAD"
            }));
        var bridge = new CapturingBridgeService();
        var orchestrator = new SiemensTiaPushOrchestrator(
            new EventAggregator(),
            codegen,
            tia,
            bridge,
            new ConfigService(Path.Combine(Path.GetTempPath(), "grafcetstudio-test-" + Guid.NewGuid().ToString("N"), "config.json")),
            new TemplateManager(Handlebars.Create()));

        var result = await orchestrator.PushAsync(new PushSiemensLadPayload
        {
            Platform = "siemens-lad",
            RawJson = "{\"platform\":\"siemens-lad\",\"project\":{\"name\":\"Demo\"}}",
            DeviceName = "PLC Station",
            PlcName = "PLC_1",
            TargetFolderPath = "Program blocks/Grafcet",
            OverwriteMode = "Overwrite"
        });

        Assert.False(result.Ok);

        var json = JsonSerializer.Serialize(bridge.LastPushResult);
        Assert.Contains("generated successfully", json);
        Assert.Contains("manually in TIA Portal", json);
    }

    [Theory]
    [InlineData("", "V19", 19u)]
    [InlineData("V20", "V20", 20u)]
    public async Task PushAsync_PassesTiaVersionToGeneratorRequestAndConfig(string payloadVersion, string expectedVersion, uint expectedXmlVersion)
    {
        var codegen = new FakeCodeGeneratorService();
        var tia = new CapturingSiemensTiaProjectService();
        var configPath = Path.Combine(Path.GetTempPath(), "grafcetstudio-test-" + Guid.NewGuid().ToString("N"), "config.json");
        var config = new ConfigService(configPath);
        var orchestrator = new SiemensTiaPushOrchestrator(
            new EventAggregator(),
            codegen,
            tia,
            new CapturingBridgeService(),
            config,
            new TemplateManager(Handlebars.Create()));

        var result = await orchestrator.PushAsync(new PushSiemensLadPayload
        {
            Platform = "siemens-lad",
            RawJson = "{\"platform\":\"siemens-lad\",\"project\":{\"name\":\"Demo\"}}",
            DeviceName = "PLC Station",
            PlcName = "PLC_1",
            TargetFolderPath = "Program blocks",
            TiaVersion = payloadVersion
        });

        Assert.True(result.Ok);
        Assert.Equal(expectedXmlVersion, codegen.TiaVersion);
        Assert.Equal(expectedVersion, tia.Request!.TiaVersion);
        Assert.Equal(expectedVersion, (await config.LoadAsync()).SiemensTia.TiaVersion);
    }

    [Fact]
    public async Task PushAsync_RejectsUnsupportedTiaVersion()
    {
        var tia = new CapturingSiemensTiaProjectService();
        var orchestrator = new SiemensTiaPushOrchestrator(
            new EventAggregator(),
            new FakeCodeGeneratorService(),
            tia,
            new CapturingBridgeService(),
            new ConfigService(Path.Combine(Path.GetTempPath(), "grafcetstudio-test-" + Guid.NewGuid().ToString("N"), "config.json")),
            new TemplateManager(Handlebars.Create()));

        var result = await orchestrator.PushAsync(new PushSiemensLadPayload
        {
            Platform = "siemens-lad",
            RawJson = "{\"platform\":\"siemens-lad\"}",
            DeviceName = "PLC Station",
            PlcName = "PLC_1",
            TargetFolderPath = "Program blocks",
            TiaVersion = "V18"
        });

        Assert.False(result.Ok);
        Assert.Contains("V18", result.Message);
        Assert.Null(tia.Request);
    }

    private sealed class FakeCodeGeneratorService : ICodeGeneratorService
    {
        public string? Platform { get; private set; }
        public uint TiaVersion { get; private set; }

        public CodegenOutput Generate(string platform, CodegenPayload data)
        {
            Platform = platform;
            TiaVersion = data.TiaVersion;
            return new CodegenOutput
            {
                Files = new List<CodegenFile>
                {
                    new()
                    {
                        Path = "Main_Grafcet_LAD.xml",
                        Content = "<SW.Blocks.FC><AttributeList><Name>Main_Grafcet_LAD</Name></AttributeList></SW.Blocks.FC>"
                    }
                }
            };
        }
    }

    private sealed class CapturingSiemensTiaProjectService : ISiemensTiaProjectService
    {
        public SiemensPushRequest? Request { get; private set; }

        public Task<SiemensPushResult> PushBlockXmlAsync(SiemensPushRequest request, CancellationToken cancellationToken = default)
        {
            Request = request;
            return Task.FromResult(SiemensPushResult.Success("Imported", request, "Main_Grafcet_LAD.xml"));
        }
    }

    private sealed class FailingSiemensTiaProjectService : ISiemensTiaProjectService
    {
        private readonly SiemensPushResult result;

        public FailingSiemensTiaProjectService(SiemensPushResult result)
        {
            this.result = result;
        }

        public Task<SiemensPushResult> PushBlockXmlAsync(SiemensPushRequest request, CancellationToken cancellationToken = default)
            => Task.FromResult(result);
    }

    private sealed class CapturingBridgeService : IWebViewBridgeService
    {
        public object? LastPushResult { get; private set; }

        public void Init(WebView2 webView) { }
        public Task SendGeneratedCodeAsync(CodegenOutput output) => Task.CompletedTask;
        public Task SendAiChunkAsync(string chunk) => Task.CompletedTask;
        public Task SendAiResponseAsync(string rawText) => Task.CompletedTask;
        public Task SendAiStreamEventAsync(string kind, string? text = null, bool done = false) => Task.CompletedTask;
        public Task SendAiModelsAsync(bool ok, IReadOnlyList<string> models, string suggested, string? error = null) => Task.CompletedTask;
        public Task SendAiGrantsAsync(string projectId, IReadOnlyList<string> scopes, string? error = null) => Task.CompletedTask;
        public Task SendAiAgentEventAsync(string sessionId, string kind, System.Text.Json.Nodes.JsonObject? data) => Task.CompletedTask;
        public Task SendAiSettingsAsync(bool configured, string source, string model, string? error = null) => Task.CompletedTask;
        public Task SendErrorAsync(string source, string message) => Task.CompletedTask;
        public Task LoadProjectDataAsync(string json) => Task.CompletedTask;
        public Task UpdateDiagramStateAsync(string actionsJson) => Task.CompletedTask;
        public Task SendCodegenPathAsync(string target, string path) => Task.CompletedTask;
        public Task SendSavedPathsAsync(string deviceLibraryPath, string templatePath, string outputPath) => Task.CompletedTask;
        public Task SendTemplateFileAsync(string requestId, string relativePath, string content) => Task.CompletedTask;
        public Task SendTemplateListAsync(string requestId, object files) => Task.CompletedTask;
        public Task SendTemplateValidationAsync(string requestId, string? syntaxError) => Task.CompletedTask;
        public Task SendTemplatePreviewAsync(string requestId, object preview) => Task.CompletedTask;
        public Task SendTemplateVariablesAsync(string requestId, object variables) => Task.CompletedTask;
        public Task SendTemplateFileErrorAsync(string requestId, string relativePath, string error) => Task.CompletedTask;

        public Task SendSiemensTiaPushResultAsync(object result)
        {
            LastPushResult = result;
            return Task.CompletedTask;
        }

        public Task SendVariableWorkbookAsync(string json) => Task.CompletedTask;

        public Task SendVariableWorkbookExportAsync(string json) => Task.CompletedTask;

        public Task SendVariableWorkbookFileAsync(string json) => Task.CompletedTask;

        public Task SendDeviceLibraryAsync(string json) => Task.CompletedTask;

        public Task SendDeviceLibraryIssuesAsync(string json) => Task.CompletedTask;

        public Task SendDeviceLibrarySavedAsync(string json) => Task.CompletedTask;
        public Task SendFlowRelationsAsync(string json) => Task.CompletedTask;
    }
}
