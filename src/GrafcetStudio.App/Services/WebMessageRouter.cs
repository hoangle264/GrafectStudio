using GrafcetStudio.App.DeviceLibrary;
using GrafcetStudio.App.Events;
using GrafcetStudio.Domain.Models;
using Prism.Events;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

namespace GrafcetStudio.App.Services;

/// <summary>
/// Turns a message the page posts (<c>chrome.webview.postMessage({ type, payload })</c>) into the Prism event its
/// orchestrator listens to. A message without a type, or of a type no route knows, is ignored. A required field
/// that is missing (EXPORT_CODE platform) throws, as it always did.
/// </summary>
public sealed class WebMessageRouter
{
    private readonly IEventAggregator _events;
    private readonly IReadOnlyDictionary<string, Action<JsonElement>> _routes;

    public WebMessageRouter(IEventAggregator events)
    {
        _events = events;
        _routes = new Dictionary<string, Action<JsonElement>>
        {
            ["GENERATE_CODE"] = p => Publish<GenerateCodeRequestedEvent, GenerateCodePayload>(GenerateCode(p)),
            ["AI_PERMISSIONS"] = p => Publish<AiPermissionsRequestedEvent, AiPermissionsPayload>(AiPermissions(p)),
            ["MCP_SETTINGS"] = p => Publish<McpSettingsRequestedEvent, McpSettingsPayload>(new McpSettingsPayload { Action = Str(p, "action") }),
            ["PLC_MONITOR"] = p => Publish<PlcMonitorRequestedEvent, PlcMonitorPayload>(PlcMonitor(p)),
            ["KV_STUDIO"] = p => Publish<KvStudioRequestedEvent, KvStudioPayload>(KvStudio(p)),
            ["MCP_TOOL_RESULT"] = p => Publish<McpToolResultEvent, McpToolResultPayload>(McpToolResult(p)),
            ["EXPORT_CODE"] = p => Publish<ExportCodeRequestedEvent, ExportCodePayload>(ExportCode(p)),
            ["BROWSE_CODEGEN_PATH"] = p => Publish<BrowseCodegenPathRequestedEvent, BrowseCodegenPathPayload>(new BrowseCodegenPathPayload { Target = Str(p, "target") }),
            ["READ_TEMPLATE_FILE"] = p => Publish<ReadTemplateFileRequestedEvent, ReadTemplateFilePayload>(ReadTemplateFile(p)),
            ["LIST_TEMPLATE_VARIABLES"] = p => Publish<ListTemplateVariablesRequestedEvent, PreviewTemplatePayload>(ListTemplateVariables(p)),
            ["PREVIEW_TEMPLATE"] = p => Publish<PreviewTemplateRequestedEvent, PreviewTemplatePayload>(PreviewTemplate(p)),
            ["SET_TEMPLATE_ROOT"] = p => Publish<SetTemplateRootRequestedEvent, SetTemplateRootPayload>(new SetTemplateRootPayload { Path = Str(p, "path") }),
            ["LIST_TEMPLATE_FILES"] = p => Publish<ListTemplateFilesRequestedEvent, ListTemplateFilesPayload>(ListTemplateFiles(p)),
            ["VALIDATE_TEMPLATE"] = p => Publish<ValidateTemplateRequestedEvent, ValidateTemplatePayload>(ValidateTemplate(p)),
            ["CREATE_OUTPUT_TEMPLATE"] = p => Publish<CreateOutputTemplateRequestedEvent, CreateOutputTemplatePayload>(CreateOutputTemplate(p)),
            ["WRITE_TEMPLATE_FILE"] = p => Publish<WriteTemplateFileRequestedEvent, WriteTemplateFilePayload>(WriteTemplateFile(p)),
            ["PUSH_SIEMENS_LAD"] = p => Publish<PushSiemensLadRequestedEvent, PushSiemensLadPayload>(PushSiemensLad(p)),
            ["READ_VARIABLE_WORKBOOK"] = p => Publish<ReadVariableWorkbookRequestedEvent, ReadVariableWorkbookPayload>(ReadWorkbook(p)),
            ["READ_FLOW_RELATIONS"] = p => Publish<ReadFlowRelationsRequestedEvent, ReadVariableWorkbookPayload>(ReadWorkbook(p)),
            ["CHECK_FLOW_RELATIONS"] = p => Publish<CheckFlowRelationsRequestedEvent, FlowRelationsEditPayload>(FlowRelationsEdit(p)),
            ["SAVE_FLOW_RELATIONS"] = p => Publish<SaveFlowRelationsRequestedEvent, FlowRelationsEditPayload>(FlowRelationsEdit(p)),
            [DeviceLibraryBridge.LoadMessage] = p => Publish<LoadDeviceLibraryRequestedEvent, DeviceLibraryRequestPayload>(DeviceLibraryRequest(p)),
            [DeviceLibraryBridge.ValidateMessage] = p => Publish<ValidateDeviceLibraryRequestedEvent, DeviceLibraryRequestPayload>(DeviceLibraryRequest(p)),
            [DeviceLibraryBridge.SaveMessage] = p => Publish<SaveDeviceLibraryRequestedEvent, DeviceLibraryRequestPayload>(DeviceLibraryRequest(p)),
            ["EXPORT_VARIABLE_WORKBOOK"] = p => Publish<ExportVariableWorkbookRequestedEvent, ExportVariableWorkbookPayload>(ExportVariableWorkbook(p)),
            ["VARIABLE_WORKBOOK_FILE"] = p => Publish<VariableWorkbookFileRequestedEvent, VariableWorkbookFilePayload>(VariableWorkbookFile(p))
        };
    }

    /// <summary>Message types this router handles.</summary>
    public IEnumerable<string> MessageTypes => _routes.Keys;

    /// <summary>Publishes the event for one posted message (<c>CoreWebView2WebMessageReceivedEventArgs.WebMessageAsJson</c>).</summary>
    public void Route(string messageJson)
    {
        using var doc = JsonDocument.Parse(messageJson);
        if (!doc.RootElement.TryGetProperty("type", out var typeElement)) return;
        var type = typeElement.GetString();
        var payload = doc.RootElement.TryGetProperty("payload", out var payloadElement) ? payloadElement : default;
        // Subscribers run on the publishing thread, so the payload is read before the document is disposed.
        if (type is not null && _routes.TryGetValue(type, out var route)) route(payload);
    }

    private void Publish<TEvent, TPayload>(TPayload message) where TEvent : PubSubEvent<TPayload>, new()
        => _events.GetEvent<TEvent>().Publish(message);

    private static GenerateCodePayload GenerateCode(JsonElement p) => new()
    {
        DevPath = Str(p, "deviceLibraryPath"),
        Platform = Str(p, "platform"),
        TemplatePath = Str(p, "templateRootPath"),
        OutputPath = Str(p, "outputPath"),
        RawJson = p.GetRawText()
    };

    private static AiPermissionsPayload AiPermissions(JsonElement p) => new()
    {
        Action = Str(p, "action"),
        ProjectId = Str(p, "projectId"),
        Scopes = Str(p, "scopes")
    };

    private static McpToolResultPayload McpToolResult(JsonElement p) => new()
    {
        Id = Str(p, "id"),
        Ok = p.ValueKind == JsonValueKind.Object && p.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True,
        ResultJson = p.ValueKind == JsonValueKind.Object && p.TryGetProperty("result", out var result) ? result.GetRawText() : string.Empty,
        Error = Str(p, "error")
    };

    private static PlcMonitorPayload PlcMonitor(JsonElement p) => new()
    {
        Action = Str(p, "action"),
        Url = Str(p, "url"),
        Security = Str(p, "security"),
        User = Str(p, "user"),
        Password = Str(p, "password"),
        Tags = p.ValueKind == JsonValueKind.Object && p.TryGetProperty("tags", out var tags) && tags.ValueKind == JsonValueKind.Array
            ? tags.EnumerateArray().Where(e => e.ValueKind == JsonValueKind.String).Select(e => e.GetString() ?? string.Empty).Where(s => s.Length > 0).ToList()
            : new List<string>(),
        Thumbprint = Str(p, "thumbprint")
    };

    private static KvStudioPayload KvStudio(JsonElement p) => new()
    {
        Action = Str(p, "action"),
        Project = Str(p, "project"),
        Files = Items(p, "files")
            .Select(f => new KvStudio.KvLoadFile(Str(f, "path"), Str(f, "content"), Str(f, "loaded") is { Length: > 0 } loaded ? loaded : null)).ToList(),
        Backup = !(p.ValueKind == JsonValueKind.Object && p.TryGetProperty("backup", out var backup) && backup.ValueKind == JsonValueKind.False),
        Id = Str(p, "id"),
        Modules = Items(p, "modules").Where(m => m.ValueKind == JsonValueKind.String).Select(m => m.GetString()!).ToList()
    };

    private static IEnumerable<JsonElement> Items(JsonElement p, string name) =>
        p.ValueKind == JsonValueKind.Object && p.TryGetProperty(name, out var list) && list.ValueKind == JsonValueKind.Array
            ? list.EnumerateArray() : Enumerable.Empty<JsonElement>();

    private static ExportCodePayload ExportCode(JsonElement p) => new()
    {
        Files = p.TryGetProperty("files", out var files) && files.ValueKind == JsonValueKind.Array
            ? JsonSerializer.Deserialize<List<CodegenFile>>(files.GetRawText()) ?? new List<CodegenFile>()
            : new List<CodegenFile>(),
        Platform = p.GetProperty("platform").GetString() ?? string.Empty
    };

    private static ReadTemplateFilePayload ReadTemplateFile(JsonElement p) => new()
    {
        RequestId = Str(p, "requestId"),
        RootPath = Str(p, "rootPath"),
        RelativePath = Str(p, "relativePath")
    };

    private static PreviewTemplatePayload ListTemplateVariables(JsonElement p) => new()
    {
        RequestId = Str(p, "requestId"),
        RelativePath = Str(p, "relativePath"),
        RawJson = Raw(p, "codegenPayload", JsonValueKind.Object)
    };

    private static PreviewTemplatePayload PreviewTemplate(JsonElement p) => new()
    {
        RequestId = Str(p, "requestId"),
        RootPath = Str(p, "rootPath"),
        RelativePath = Str(p, "relativePath"),
        Content = Str(p, "content"),
        RawJson = Raw(p, "codegenPayload", JsonValueKind.Object)
    };

    private static ListTemplateFilesPayload ListTemplateFiles(JsonElement p) => new()
    {
        RequestId = Str(p, "requestId"),
        RootPath = Str(p, "rootPath")
    };

    private static ValidateTemplatePayload ValidateTemplate(JsonElement p) => new()
    {
        RequestId = Str(p, "requestId"),
        Content = Str(p, "content")
    };

    private static CreateOutputTemplatePayload CreateOutputTemplate(JsonElement p) => new()
    {
        RequestId = Str(p, "requestId"),
        RootPath = Str(p, "rootPath"),
        Name = Str(p, "name")
    };

    private static WriteTemplateFilePayload WriteTemplateFile(JsonElement p) => new()
    {
        RequestId = Str(p, "requestId"),
        RootPath = Str(p, "rootPath"),
        RelativePath = Str(p, "relativePath"),
        Content = Str(p, "content")
    };

    private static PushSiemensLadPayload PushSiemensLad(JsonElement p) => new()
    {
        DevPath = Str(p, "deviceLibraryPath"),
        Platform = Str(p, "platform"),
        TemplatePath = Str(p, "templateRootPath"),
        OutputPath = Str(p, "outputPath"),
        // The page sends the codegen payload nested; an older page sent it as the whole message payload.
        RawJson = p.TryGetProperty("codegenPayload", out var codegen) && codegen.ValueKind == JsonValueKind.Object ? codegen.GetRawText() : p.GetRawText(),
        ProjectPath = Str(p, "projectPath"),
        DeviceName = Str(p, "deviceName"),
        PlcName = Str(p, "plcName"),
        TargetFolderPath = Str(p, "targetFolderPath"),
        OverwriteMode = Str(p, "overwriteMode"),
        TiaVersion = Str(p, "tiaVersion")
    };

    private static ReadVariableWorkbookPayload ReadWorkbook(JsonElement p) => new()
    {
        RequestId = Str(p, "requestId"),
        Path = Str(p, "path")
    };

    private static FlowRelationsEditPayload FlowRelationsEdit(JsonElement p) => new()
    {
        RequestId = Str(p, "requestId"),
        Path = Str(p, "path"),
        Hash = Str(p, "hash"),
        SheetsJson = Raw(p, "sheets", JsonValueKind.Object)
    };

    private static DeviceLibraryRequestPayload DeviceLibraryRequest(JsonElement p) => new()
    {
        RequestId = Str(p, "requestId"),
        Path = Str(p, "path"),
        Hash = Str(p, "hash"),
        LibraryJson = Raw(p, "library", JsonValueKind.Object),
        StructSignalsJson = Raw(p, "structSignals", JsonValueKind.Object)
    };

    private static ExportVariableWorkbookPayload ExportVariableWorkbook(JsonElement p) => new()
    {
        RequestId = Str(p, "requestId"),
        WorkbookJson = Raw(p, "workbook", JsonValueKind.Object),
        Path = Str(p, "path")
    };

    private static VariableWorkbookFilePayload VariableWorkbookFile(JsonElement p) => new()
    {
        Action = Str(p, "action"),
        RequestId = Str(p, "requestId"),
        Path = Str(p, "path"),
        Hash = Str(p, "hash"),
        FlowsJson = Raw(p, "flows", JsonValueKind.Array),
        PointsJson = Raw(p, "points", JsonValueKind.Array),
        ConstantsJson = Raw(p, "constants", JsonValueKind.Array),
        Structs = p.TryGetProperty("structs", out var structs) && structs.ValueKind == JsonValueKind.Array
            ? structs.EnumerateArray().Where(e => e.ValueKind == JsonValueKind.String).Select(e => e.GetString() ?? string.Empty).Where(s => s.Length > 0).ToList()
            : new List<string>()
    };

    /// <summary>The string property, or empty when it is missing or not a string.</summary>
    private static string Str(JsonElement element, string propertyName)
        => element.TryGetProperty(propertyName, out var property) && property.ValueKind == JsonValueKind.String ? property.GetString() ?? string.Empty : string.Empty;

    /// <summary>The property's raw JSON when it has the given kind, else empty.</summary>
    private static string Raw(JsonElement element, string propertyName, JsonValueKind kind)
        => element.TryGetProperty(propertyName, out var property) && property.ValueKind == kind ? property.GetRawText() : string.Empty;
}
