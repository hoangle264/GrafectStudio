using GrafcetStudio.Domain.Models;
using System.Threading.Tasks;

namespace GrafcetStudio.App.Services;

public interface IWebViewBridgeService
{
    void Init(Microsoft.Web.WebView2.Wpf.WebView2 webView);
    Task SendGeneratedCodeAsync(CodegenOutput output);
    Task SendAiGrantsAsync(string projectId, IReadOnlyList<string> scopes, string? error = null);
    Task SendMcpStatusAsync(object status);
    Task SendErrorAsync(string source, string message);
    Task LoadProjectDataAsync(string json);
    Task UpdateDiagramStateAsync(string actionsJson);
    Task SendCodegenPathAsync(string target, string path);
    Task SendSavedPathsAsync(string deviceLibraryPath, string templatePath, string outputPath);
    Task SendTemplateFileAsync(string requestId, string relativePath, string content);
    Task SendTemplateListAsync(string requestId, object files);
    Task SendTemplateValidationAsync(string requestId, string? syntaxError);
    Task SendTemplatePreviewAsync(string requestId, object preview);
    Task SendTemplateVariablesAsync(string requestId, object variables);
    Task SendTemplateFileErrorAsync(string requestId, string relativePath, string error);
    Task SendSiemensTiaPushResultAsync(object result);
    Task SendVariableWorkbookAsync(string json);
    Task SendVariableWorkbookExportAsync(string json);
    Task SendVariableWorkbookFileAsync(string json);
    Task SendFlowRelationsAsync(string json);
    Task SendDeviceLibraryAsync(string json);
    Task SendDeviceLibraryIssuesAsync(string json);
    Task SendDeviceLibrarySavedAsync(string json);
}

