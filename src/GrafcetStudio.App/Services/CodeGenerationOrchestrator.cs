using GrafcetStudio.App.Events;
using Prism.Events;
using System;
using System.Threading.Tasks;

namespace GrafcetStudio.App.Services;

public class CodeGenerationOrchestrator
{
    private readonly IEventAggregator _events;
    private readonly CodegenRunner _runner;
    private readonly IWebViewBridgeService _bridge;
    private readonly ConfigService _config;

    public CodeGenerationOrchestrator(IEventAggregator events, CodegenRunner runner, IWebViewBridgeService bridge, ConfigService config)
    {
        _events = events;
        _runner = runner;
        _bridge = bridge;
        _config = config;
    }

    public void Init()
    {
        _events.GetEvent<GenerateCodeRequestedEvent>().Subscribe(OnRequested);
    }

    private async void OnRequested(GenerateCodePayload message)
    {
        try
        {
            // Reading the payload, loading the templates and generating take a moment on a big project: they run off
            // the UI thread, like the MCP tools do, so the window keeps painting the editor's busy overlay. The
            // awaits come back to the UI thread, where the bridge must run.
            var payload = await Task.Run(() =>
            {
                var parsed = CodegenRunner.ParsePayload(message.RawJson);
                _runner.PrepareTemplates(parsed, message.TemplatePath);
                return parsed;
            });
            await _config.SavePathsAsync(message.DevPath, message.TemplatePath, message.OutputPath);
            var output = await Task.Run(() => _runner.Generate(payload, message.Platform));
            await _bridge.SendGeneratedCodeAsync(output);
        }
        catch (CodegenStepException ex)
        {
            await _bridge.SendErrorAsync(ex.StepSource, ex.Message);
        }
        catch (Exception ex)
        {
            await _bridge.SendErrorAsync("codegen", ex.Message);
        }
    }
}
