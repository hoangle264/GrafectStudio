using GrafcetStudio.App.Events;
using Prism.Events;
using System;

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
            var payload = CodegenRunner.ParsePayload(message.RawJson);
            _runner.PrepareTemplates(payload, message.TemplatePath);
            await _config.SavePathsAsync(message.DevPath, message.TemplatePath, message.OutputPath);
            var output = _runner.Generate(payload, message.Platform);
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
