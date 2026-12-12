using GrafcetStudio.Domain.Models;
using Microsoft.Web.WebView2.Wpf;
using System;
using System.Text.Json;
using System.Threading.Tasks;

namespace GrafcetStudio.App.Services;

public class WebViewBridgeService : IWebViewBridgeService
{
    private WebView2? _webView;

    public void Init(WebView2 webView)
    {
        _webView = webView;
    }

    public async Task SendGeneratedCodeAsync(CodegenOutput output)
    {
        var payload = JsonSerializer.Serialize(output);
        await ExecuteAsync($"receiveGeneratedCode({payload});");
    }

    public async Task SendAiChunkAsync(string chunk)
    {
        await ExecuteAsync($"receiveAiChunk({JsonSerializer.Serialize(chunk)});");
    }

    public async Task SendAiResponseAsync(string rawText)
    {
        await SendAiChunkAsync(rawText);
        await SendAiChunkAsync("__STREAM_END__");
    }

    public async Task SendAiStreamEventAsync(string kind, string? text = null, bool done = false)
    {
        var payload = JsonSerializer.Serialize(new { kind, text = text ?? string.Empty, done });
        await ExecuteAsync($"receiveAiStreamEvent({payload});");
    }

    public async Task SendAiSettingsAsync(bool configured, string source, string model, string? error = null)
    {
        var payload = JsonSerializer.Serialize(new { configured, source, model, error = error ?? string.Empty });
        await ExecuteAsync($"receiveAiSettings({payload});");
    }

    public async Task SendAiModelsAsync(bool ok, IReadOnlyList<string> models, string suggested, string? error = null)
    {
        var payload = JsonSerializer.Serialize(new { ok, models, suggested, error = error ?? string.Empty });
        await ExecuteAsync($"receiveAiModels({payload});");
    }

    public async Task SendAiGrantsAsync(string projectId, IReadOnlyList<string> scopes, string? error = null)
    {
        var payload = JsonSerializer.Serialize(new { projectId, scopes, error = error ?? string.Empty });
        await ExecuteAsync($"receiveAiGrants({payload});");
    }

    public async Task SendAiAgentEventAsync(string sessionId, string kind, System.Text.Json.Nodes.JsonObject? data)
    {
        var payload = new System.Text.Json.Nodes.JsonObject { ["sessionId"] = sessionId, ["kind"] = kind, ["data"] = data?.DeepClone() };
        await ExecuteAsync($"receiveAiAgentEvent({payload.ToJsonString()});");
    }

    public async Task SendErrorAsync(string source, string message)
    {
        var payload = JsonSerializer.Serialize(new { source, message });
        await ExecuteAsync($"receiveError({payload});");
    }

    public async Task LoadProjectDataAsync(string json)
    {
        await ExecuteAsync($"loadProjectData({JsonSerializer.Serialize(json)});");
    }

    public async Task UpdateDiagramStateAsync(string actionsJson)
    {
        await ExecuteAsync($"updateDiagramState({JsonSerializer.Serialize(actionsJson)});");
    }

    public async Task SendCodegenPathAsync(string target, string path)
    {
        var payload = JsonSerializer.Serialize(new { target, path });
        await ExecuteAsync($"receiveCodegenPath({payload});");
    }

    public async Task SendSavedPathsAsync(string deviceLibraryPath, string templatePath, string outputPath)
    {
        var payload = JsonSerializer.Serialize(new { deviceLibraryPath, templatePath, outputPath });
        await ExecuteAsync($"receiveSavedPaths({payload});");
    }


    public async Task SendTemplateFileAsync(string requestId, string relativePath, string content)
    {
        var payload = JsonSerializer.Serialize(new { requestId, relativePath, content });
        await ExecuteAsync($"receiveTemplateFile({payload});");
    }

    public async Task SendTemplateListAsync(string requestId, object files)
    {
        var payload = JsonSerializer.Serialize(new { requestId, files }, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
        await ExecuteAsync($"receiveTemplateFile({payload});");
    }

    public async Task SendTemplateValidationAsync(string requestId, string? syntaxError)
    {
        var payload = JsonSerializer.Serialize(new { requestId, syntaxError });
        await ExecuteAsync($"receiveTemplateFile({payload});");
    }

    public async Task SendTemplatePreviewAsync(string requestId, object preview)
    {
        var payload = JsonSerializer.Serialize(new { requestId, preview }, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
        await ExecuteAsync($"receiveTemplateFile({payload});");
    }

    public async Task SendTemplateVariablesAsync(string requestId, object variables)
    {
        var payload = JsonSerializer.Serialize(new { requestId, variables }, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
        await ExecuteAsync($"receiveTemplateFile({payload});");
    }

    public async Task SendTemplateFileErrorAsync(string requestId, string relativePath, string error)
    {
        var payload = JsonSerializer.Serialize(new { requestId, relativePath, error });
        await ExecuteAsync($"receiveTemplateFile({payload});");
    }

    public async Task SendSiemensTiaPushResultAsync(object result)
    {
        var payload = JsonSerializer.Serialize(result);
        await ExecuteAsync($"receiveSiemensTiaPushResult({payload});");
    }

    /// <param name="json">Message built by <see cref="GrafcetStudio.App.Workbook.VariableWorkbookMessage"/>.</param>
    public async Task SendVariableWorkbookAsync(string json)
    {
        await ExecuteAsync($"receiveVariableWorkbook({json});");
    }

    public async Task SendVariableWorkbookExportAsync(string json)
    {
        await ExecuteAsync($"receiveVariableWorkbookExport({json});");
    }

    public async Task SendVariableWorkbookFileAsync(string json)
    {
        await ExecuteAsync($"receiveVariableWorkbookFile({json});");
    }

    /// <param name="json">Message built by <see cref="GrafcetStudio.App.Workbook.FlowRelationsMessage"/>.</param>
    public async Task SendFlowRelationsAsync(string json)
    {
        await ExecuteAsync($"receiveFlowRelations({json});");
    }

    /// <param name="json">Messages built by <see cref="GrafcetStudio.App.DeviceLibrary.DeviceLibraryMessage"/>.</param>
    public async Task SendDeviceLibraryAsync(string json)
    {
        await ExecuteAsync($"{GrafcetStudio.App.DeviceLibrary.DeviceLibraryBridge.LoadedCallback}({json});");
    }

    public async Task SendDeviceLibraryIssuesAsync(string json)
    {
        await ExecuteAsync($"{GrafcetStudio.App.DeviceLibrary.DeviceLibraryBridge.IssuesCallback}({json});");
    }

    public async Task SendDeviceLibrarySavedAsync(string json)
    {
        await ExecuteAsync($"{GrafcetStudio.App.DeviceLibrary.DeviceLibraryBridge.SavedCallback}({json});");
    }

    private async Task ExecuteAsync(string script)
    {
        if (_webView?.CoreWebView2 is null)
        {
            throw new InvalidOperationException("WebView2 is not initialized.");
        }

        await _webView.ExecuteScriptAsync(script);
    }
}

