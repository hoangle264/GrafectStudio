using GrafcetStudio.Domain.Models;
using System.Threading.Tasks;

namespace GrafcetStudio.App.Services;

public interface IWebViewBridgeService
{
    void Init(Microsoft.Web.WebView2.Wpf.WebView2 webView);
    Task SendGeneratedCodeAsync(CodegenOutput output);
    Task SendAiGrantsAsync(string projectId, IReadOnlyList<string> scopes, string? error = null);
    Task SendMcpStatusAsync(object status);
    /// <summary>Hands an MCP tool call to the editor page (mcpHandleToolRequest); the answer comes back as MCP_TOOL_RESULT.</summary>
    Task SendMcpToolRequestAsync(string requestJson);
    /// <summary>The MCP call with this id was abandoned (timeout); the page closes its permission prompt.</summary>
    Task SendMcpToolCancelAsync(string id);
    Task SendErrorAsync(string source, string message);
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
    /// <summary>PLC Monitor status or values (receivePlcMonitor, docs/DESIGN_PLC_MONITOR.md).</summary>
    Task SendPlcMonitorAsync(string json);
    /// <summary>Progress, plan or result of loading modules into KV STUDIO (receiveKvStudio, docs/DESIGN_KV_LOAD.md).</summary>
    Task SendKvStudioAsync(string json);
}

