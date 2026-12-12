using GrafcetStudio.App.DeviceLibrary;
using GrafcetStudio.App.Events;
using GrafcetStudio.App.Services;
using GrafcetStudio.Domain.Models;
using Microsoft.Web.WebView2.Core;
using Prism.Events;
using Prism.Ioc;
using System;
using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Input;
namespace GrafcetStudio.App;

public partial class MainWindow : Window
{
    private readonly IEventAggregator _eventAggregator;

    public MainWindow(IEventAggregator eventAggregator)
    {
        _eventAggregator = eventAggregator;
        InitializeComponent();
        Loaded += MainWindow_Loaded;
    }

    /// <summary>Prefers the folder shipped next to the exe (publish output), then the repo layout used in development.</summary>
    private static string? ResolveContentFolder(string name)
    {
        var baseDir = AppDomain.CurrentDomain.BaseDirectory;
        var shipped = Path.Combine(baseDir, name);
        if (Directory.Exists(shipped)) return shipped;
        var devPath = Path.GetFullPath(Path.Combine(baseDir, "..", "..", "..", "..", name));
        return Directory.Exists(devPath) ? devPath : null;
    }

    private async void MainWindow_Loaded(object sender, RoutedEventArgs e)
    {
        var baseDir = AppDomain.CurrentDomain.BaseDirectory;
        // A "portable.flag" file next to the exe keeps all WebView2 state inside the app folder.
        var userDataFolder = File.Exists(Path.Combine(baseDir, "portable.flag"))
            ? Path.Combine(baseDir, "data", "WebView2")
            : Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "GrafcetStudio", "WebView2");
        var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: userDataFolder);
        await webView.EnsureCoreWebView2Async(environment);
        var bridge = ((App)System.Windows.Application.Current).Container.Resolve<IWebViewBridgeService>();
        bridge.Init(webView);

        webView.CoreWebView2.WebMessageReceived += CoreWebView2_WebMessageReceived;
        var webPath = ResolveContentFolder("web");
        if (webPath == null)
        {
            var tried = string.Join(Environment.NewLine, Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "..", "..", "..", "web")));
            System.Windows.MessageBox.Show($"Required 'web' folder not found. Tried the following paths:\n{tried}", "Missing content", MessageBoxButton.OK, MessageBoxImage.Error);
            return;
        }
        webView.CoreWebView2.SetVirtualHostNameToFolderMapping("grafcet.local", webPath, CoreWebView2HostResourceAccessKind.Allow);

        var templatesPath = ResolveContentFolder("templates");
        if (templatesPath != null)
        {
            webView.CoreWebView2.SetVirtualHostNameToFolderMapping("templates.grafcet.local", templatesPath, CoreWebView2HostResourceAccessKind.Allow);
        }
        webView.CoreWebView2.NavigationCompleted += async (_, _) =>
        {
            AppConfig config;
            try
            {
                config = await ((App)System.Windows.Application.Current).Container.Resolve<ConfigService>().LoadAsync();
            }
            catch (InvalidOperationException ex)
            {
                System.Windows.MessageBox.Show(ex.Message, "Invalid config", MessageBoxButton.OK, MessageBoxImage.Error);
                return;
            }
            await bridge.SendSavedPathsAsync(config.DeviceLibraryPath, config.TemplatePath, config.OutputPath);
            await bridge.SendSiemensTiaPushResultAsync(new
            {
                kind = "config",
                config = new
                {
                    projectPath = config.SiemensTia.ProjectPath,
                    deviceName = config.SiemensTia.DeviceName,
                    plcName = config.SiemensTia.PlcName,
                    targetFolderPath = config.SiemensTia.TargetFolderPath,
                    overwriteMode = config.SiemensTia.OverwriteMode,
                    tiaVersion = config.SiemensTia.TiaVersion
                }
            });
            if (!string.IsNullOrWhiteSpace(config.DeviceLibraryPath) && File.Exists(config.DeviceLibraryPath))
            {
                var projectJson = await File.ReadAllTextAsync(config.DeviceLibraryPath);
            }
        };
        webView.CoreWebView2.Navigate("https://grafcet.local/index.html");
    }

    private void TitleBar_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        if (e.ClickCount == 2)
        {
            WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;
            return;
        }
        DragMove();
    }

    private void MinimizeButton_Click(object sender, RoutedEventArgs e)
    {
        WindowState = WindowState.Minimized;
    }

    private void MaximizeButton_Click(object sender, RoutedEventArgs e)
    {
        WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;
    }

    private void CloseButton_Click(object sender, RoutedEventArgs e)
    {
        Close();
    }

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true
    };

    private void CoreWebView2_WebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        using var doc = JsonDocument.Parse(e.WebMessageAsJson);
        if (!doc.RootElement.TryGetProperty("type", out var typeElement))
        {
            return;
        }
        var type = typeElement.GetString();
        var payload = doc.RootElement.TryGetProperty("payload", out var payloadElement) ? payloadElement : default;
        switch (type)
        {
            case "GENERATE_CODE":
                {
                    var flowCount = GetOptionalArrayLength(payload, "flows");
                    var variableCount = GetOptionalArrayLength(payload, "variables");
                    var message = new GenerateCodePayload
                    {
                        DevPath = GetOptionalString(payload, "deviceLibraryPath"),
                        Platform = GetOptionalString(payload, "platform"),
                        TemplatePath = GetOptionalString(payload, "templateRootPath"),
                        OutputPath = GetOptionalString(payload, "outputPath"),
                        RawJson = payload.GetRawText()
                    };
                    _eventAggregator.GetEvent<GenerateCodeRequestedEvent>().Publish(message);
                    break;
                }
            case "AI_REQUEST":
                {
                    var message = new AiRequestPayload
                    {
                        Type = GetOptionalString(payload, "type"),
                        Prompt = GetOptionalString(payload, "prompt", "message"),
                        DiagramContext = GetOptionalString(payload, "diagramContext"),
                        RequestJson = payload.ValueKind == JsonValueKind.Undefined ? string.Empty : payload.GetRawText(),
                        FixtureName = GetOptionalString(payload, "fixtureName", "mockFixture"),
                        Stream = GetOptionalBool(payload, "stream")
                    };
                    _eventAggregator.GetEvent<AiRequestedEvent>().Publish(message);
                    break;
                }
            case "AI_AGENT_START":
                {
                    var message = new AiAgentStartPayload
                    {
                        SessionId = GetOptionalString(payload, "sessionId"),
                        Message = GetOptionalString(payload, "message"),
                        HistoryJson = payload.TryGetProperty("history", out var historyElement) && historyElement.ValueKind == JsonValueKind.Array ? historyElement.GetRawText() : string.Empty
                    };
                    _eventAggregator.GetEvent<AiAgentStartRequestedEvent>().Publish(message);
                    break;
                }
            case "AI_AGENT_TOOL_RESULT":
                {
                    var message = new AiAgentToolResultPayload
                    {
                        SessionId = GetOptionalString(payload, "sessionId"),
                        CallId = GetOptionalString(payload, "callId"),
                        ResultJson = payload.TryGetProperty("result", out var resultElement) ? resultElement.GetRawText() : "{}"
                    };
                    _eventAggregator.GetEvent<AiAgentToolResultEvent>().Publish(message);
                    break;
                }
            case "AI_SETTINGS":
                {
                    var message = new AiSettingsPayload
                    {
                        Action = GetOptionalString(payload, "action"),
                        ApiKey = GetOptionalString(payload, "apiKey"),
                        Model = GetOptionalString(payload, "model"),
                        ProjectId = GetOptionalString(payload, "projectId"),
                        Scopes = GetOptionalString(payload, "scopes")
                    };
                    _eventAggregator.GetEvent<AiSettingsRequestedEvent>().Publish(message);
                    break;
                }
            case "SAVE_FILE":
                {
                    var projectJson = payload.GetProperty("projectJson").GetString() ?? string.Empty;
                    _eventAggregator.GetEvent<SaveFileRequestedEvent>().Publish(projectJson);
                    break;
                }
            case "OPEN_FILE":
                _eventAggregator.GetEvent<OpenFileRequestedEvent>().Publish(new object());
                break;
            case "EXPORT_CODE":
                {
                    var message = new ExportCodePayload
                    {
                        Files = payload.TryGetProperty("files", out var filesElement) && filesElement.ValueKind == JsonValueKind.Array ? JsonSerializer.Deserialize<List<CodegenFile>>(filesElement.GetRawText()) ?? new List<CodegenFile>() : new List<CodegenFile>(),
                        Platform = payload.GetProperty("platform").GetString() ?? string.Empty
                    };
                    _eventAggregator.GetEvent<ExportCodeRequestedEvent>().Publish(message);
                    break;
                }
            case "BROWSE_CODEGEN_PATH":
                {
                    var message = new BrowseCodegenPathPayload
                    {
                        Target = GetOptionalString(payload, "target")
                    };
                    _eventAggregator.GetEvent<BrowseCodegenPathRequestedEvent>().Publish(message);
                    break;
                }

            case "READ_TEMPLATE_FILE":
                {
                    var message = new ReadTemplateFilePayload
                    {
                        RequestId = GetOptionalString(payload, "requestId"),
                        RootPath = GetOptionalString(payload, "rootPath"),
                        RelativePath = GetOptionalString(payload, "relativePath")
                    };
                    _eventAggregator.GetEvent<ReadTemplateFileRequestedEvent>().Publish(message);
                    break;
                }
            case "LIST_TEMPLATE_VARIABLES":
                {
                    var message = new PreviewTemplatePayload
                    {
                        RequestId = GetOptionalString(payload, "requestId"),
                        RelativePath = GetOptionalString(payload, "relativePath"),
                        RawJson = payload.TryGetProperty("codegenPayload", out var variablesPayload) && variablesPayload.ValueKind == JsonValueKind.Object ? variablesPayload.GetRawText() : string.Empty
                    };
                    _eventAggregator.GetEvent<ListTemplateVariablesRequestedEvent>().Publish(message);
                    break;
                }

            case "PREVIEW_TEMPLATE":
                {
                    var message = new PreviewTemplatePayload
                    {
                        RequestId = GetOptionalString(payload, "requestId"),
                        RootPath = GetOptionalString(payload, "rootPath"),
                        RelativePath = GetOptionalString(payload, "relativePath"),
                        Content = payload.TryGetProperty("content", out var previewContent) && previewContent.ValueKind == JsonValueKind.String ? previewContent.GetString() ?? string.Empty : string.Empty,
                        RawJson = payload.TryGetProperty("codegenPayload", out var previewPayload) && previewPayload.ValueKind == JsonValueKind.Object ? previewPayload.GetRawText() : string.Empty
                    };
                    _eventAggregator.GetEvent<PreviewTemplateRequestedEvent>().Publish(message);
                    break;
                }

            case "SET_TEMPLATE_ROOT":
                {
                    var message = new SetTemplateRootPayload { Path = GetOptionalString(payload, "path") };
                    _eventAggregator.GetEvent<SetTemplateRootRequestedEvent>().Publish(message);
                    break;
                }

            case "LIST_TEMPLATE_FILES":
                {
                    var message = new ListTemplateFilesPayload
                    {
                        RequestId = GetOptionalString(payload, "requestId"),
                        RootPath = GetOptionalString(payload, "rootPath")
                    };
                    _eventAggregator.GetEvent<ListTemplateFilesRequestedEvent>().Publish(message);
                    break;
                }

            case "VALIDATE_TEMPLATE":
                {
                    var message = new ValidateTemplatePayload
                    {
                        RequestId = GetOptionalString(payload, "requestId"),
                        Content = payload.TryGetProperty("content", out var validateContent) && validateContent.ValueKind == JsonValueKind.String ? validateContent.GetString() ?? string.Empty : string.Empty
                    };
                    _eventAggregator.GetEvent<ValidateTemplateRequestedEvent>().Publish(message);
                    break;
                }

            case "WRITE_TEMPLATE_FILE":
                {
                    var message = new WriteTemplateFilePayload
                    {
                        RequestId = GetOptionalString(payload, "requestId"),
                        RootPath = GetOptionalString(payload, "rootPath"),
                        RelativePath = GetOptionalString(payload, "relativePath"),
                        Content = payload.TryGetProperty("content", out var contentProp) && contentProp.ValueKind == JsonValueKind.String ? contentProp.GetString() ?? string.Empty : string.Empty
                    };
                    _eventAggregator.GetEvent<WriteTemplateFileRequestedEvent>().Publish(message);
                    break;
                }
            case "PUSH_SIEMENS_LAD":
                {
                    var message = new PushSiemensLadPayload
                    {
                        DevPath = GetOptionalString(payload, "deviceLibraryPath"),
                        Platform = GetOptionalString(payload, "platform"),
                        TemplatePath = GetOptionalString(payload, "templateRootPath"),
                        OutputPath = GetOptionalString(payload, "outputPath"),
                        RawJson = payload.TryGetProperty("codegenPayload", out var codegenPayload) && codegenPayload.ValueKind == JsonValueKind.Object ? codegenPayload.GetRawText() : payload.GetRawText(),
                        ProjectPath = GetOptionalString(payload, "projectPath"),
                        DeviceName = GetOptionalString(payload, "deviceName"),
                        PlcName = GetOptionalString(payload, "plcName"),
                        TargetFolderPath = GetOptionalString(payload, "targetFolderPath"),
                        OverwriteMode = GetOptionalString(payload, "overwriteMode"),
                        TiaVersion = GetOptionalString(payload, "tiaVersion")
                    };
                    _eventAggregator.GetEvent<PushSiemensLadRequestedEvent>().Publish(message);
                    break;
                }
            case "READ_VARIABLE_WORKBOOK":
                {
                    var message = new ReadVariableWorkbookPayload
                    {
                        RequestId = GetOptionalString(payload, "requestId"),
                        Path = GetOptionalString(payload, "path")
                    };
                    _eventAggregator.GetEvent<ReadVariableWorkbookRequestedEvent>().Publish(message);
                    break;
                }
            case "READ_FLOW_RELATIONS":
                {
                    var message = new ReadVariableWorkbookPayload
                    {
                        RequestId = GetOptionalString(payload, "requestId"),
                        Path = GetOptionalString(payload, "path")
                    };
                    _eventAggregator.GetEvent<ReadFlowRelationsRequestedEvent>().Publish(message);
                    break;
                }
            case "CHECK_FLOW_RELATIONS":
            case "SAVE_FLOW_RELATIONS":
                {
                    var message = new FlowRelationsEditPayload
                    {
                        RequestId = GetOptionalString(payload, "requestId"),
                        Path = GetOptionalString(payload, "path"),
                        Hash = GetOptionalString(payload, "hash"),
                        SheetsJson = payload.TryGetProperty("sheets", out var sheetsElement) && sheetsElement.ValueKind == JsonValueKind.Object ? sheetsElement.GetRawText() : string.Empty
                    };
                    if (type == "SAVE_FLOW_RELATIONS") _eventAggregator.GetEvent<SaveFlowRelationsRequestedEvent>().Publish(message);
                    else _eventAggregator.GetEvent<CheckFlowRelationsRequestedEvent>().Publish(message);
                    break;
                }
            case DeviceLibraryBridge.LoadMessage:
            case DeviceLibraryBridge.ValidateMessage:
            case DeviceLibraryBridge.SaveMessage:
                {
                    var message = new DeviceLibraryRequestPayload
                    {
                        RequestId = GetOptionalString(payload, "requestId"),
                        Path = GetOptionalString(payload, "path"),
                        Hash = GetOptionalString(payload, "hash"),
                        LibraryJson = payload.TryGetProperty("library", out var libraryElement) && libraryElement.ValueKind == JsonValueKind.Object ? libraryElement.GetRawText() : string.Empty,
                        StructSignalsJson = payload.TryGetProperty("structSignals", out var signalsElement) && signalsElement.ValueKind == JsonValueKind.Object ? signalsElement.GetRawText() : string.Empty
                    };
                    switch (type)
                    {
                        case DeviceLibraryBridge.LoadMessage: _eventAggregator.GetEvent<LoadDeviceLibraryRequestedEvent>().Publish(message); break;
                        case DeviceLibraryBridge.ValidateMessage: _eventAggregator.GetEvent<ValidateDeviceLibraryRequestedEvent>().Publish(message); break;
                        default: _eventAggregator.GetEvent<SaveDeviceLibraryRequestedEvent>().Publish(message); break;
                    }
                    break;
                }
            case "EXPORT_VARIABLE_WORKBOOK":
                {
                    var message = new ExportVariableWorkbookPayload
                    {
                        RequestId = GetOptionalString(payload, "requestId"),
                        WorkbookJson = payload.TryGetProperty("workbook", out var workbookElement) && workbookElement.ValueKind == JsonValueKind.Object ? workbookElement.GetRawText() : string.Empty,
                        Path = GetOptionalString(payload, "path")
                    };
                    _eventAggregator.GetEvent<ExportVariableWorkbookRequestedEvent>().Publish(message);
                    break;
                }
            case "VARIABLE_WORKBOOK_FILE":
                {
                    var message = new VariableWorkbookFilePayload
                    {
                        Action = GetOptionalString(payload, "action"),
                        RequestId = GetOptionalString(payload, "requestId"),
                        Path = GetOptionalString(payload, "path"),
                        Hash = GetOptionalString(payload, "hash"),
                        FlowsJson = payload.TryGetProperty("flows", out var flowsElement) && flowsElement.ValueKind == JsonValueKind.Array ? flowsElement.GetRawText() : string.Empty,
                        Structs = payload.TryGetProperty("structs", out var structsElement) && structsElement.ValueKind == JsonValueKind.Array
                            ? structsElement.EnumerateArray().Where(e => e.ValueKind == JsonValueKind.String).Select(e => e.GetString() ?? string.Empty).Where(s => s.Length > 0).ToList()
                            : new List<string>()
                    };
                    _eventAggregator.GetEvent<VariableWorkbookFileRequestedEvent>().Publish(message);
                    break;
                }
        }
    }

    private static string GetOptionalString(JsonElement element, string propertyName)
        => element.TryGetProperty(propertyName, out var property) && property.ValueKind == JsonValueKind.String ? property.GetString() ?? string.Empty : string.Empty;

    private static string GetOptionalString(JsonElement element, params string[] propertyNames)
    {
        foreach (var propertyName in propertyNames)
        {
            var value = GetOptionalString(element, propertyName);
            if (!string.IsNullOrWhiteSpace(value))
                return value;
        }
        return string.Empty;
    }

    private static bool GetOptionalBool(JsonElement element, string propertyName)
        => element.TryGetProperty(propertyName, out var property) && property.ValueKind == JsonValueKind.True;

    private static int GetOptionalArrayLength(JsonElement element, string propertyName)
        => element.TryGetProperty(propertyName, out var property) && property.ValueKind == JsonValueKind.Array ? property.GetArrayLength() : 0;
}
