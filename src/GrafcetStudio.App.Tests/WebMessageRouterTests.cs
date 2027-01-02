using GrafcetStudio.App.Events;
using GrafcetStudio.App.Services;
using Prism.Events;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>Messages the page posts, read by WebMessageRouter into the events the orchestrators listen to.</summary>
public class WebMessageRouterTests
{
    private readonly EventAggregator _events = new();

    private T Capture<TEvent, T>(string type, object payload) where TEvent : PubSubEvent<T>, new()
    {
        var received = new List<T>();
        _events.GetEvent<TEvent>().Subscribe(received.Add, keepSubscriberReferenceAlive: true);
        new WebMessageRouter(_events).Route(JsonSerializer.Serialize(new { type, payload }));
        return Assert.Single(received);
    }

    [Fact]
    public void GenerateCode_ReadsPathsAndKeepsTheWholePayload()
    {
        var m = Capture<GenerateCodeRequestedEvent, GenerateCodePayload>("GENERATE_CODE",
            new { deviceLibraryPath = "D.json", platform = "Keyence", templateRootPath = "T", outputPath = "O", flows = new[] { 1 } });
        Assert.Equal(("D.json", "Keyence", "T", "O"), (m.DevPath, m.Platform, m.TemplatePath, m.OutputPath));
        Assert.Contains("\"flows\":[1]", m.RawJson);
    }

    [Fact]
    public void AiPermissions_And_McpSettings()
    {
        var p = Capture<AiPermissionsRequestedEvent, AiPermissionsPayload>("AI_PERMISSIONS", new { action = "set", projectId = "p1", scopes = "code" });
        Assert.Equal(("set", "p1", "code"), (p.Action, p.ProjectId, p.Scopes));
        Assert.Equal("enable", Capture<McpSettingsRequestedEvent, McpSettingsPayload>("MCP_SETTINGS", new { action = "enable" }).Action);
    }

    [Fact]
    public void McpToolResult_ReadsOkResultAndError()
    {
        var ok = Capture<McpToolResultEvent, McpToolResultPayload>("MCP_TOOL_RESULT", new { id = "7", ok = true, result = new { n = 1 } });
        Assert.Equal(("7", true, "{\"n\":1}", ""), (ok.Id, ok.Ok, ok.ResultJson, ok.Error));

        var failed = Capture<McpToolResultEvent, McpToolResultPayload>("MCP_TOOL_RESULT", new { id = "8", ok = "yes", error = "boom" });
        Assert.Equal((false, "", "boom"), (failed.Ok, failed.ResultJson, failed.Error));
    }

    [Fact]
    public void ExportCode_ReadsFilesAndPlatform()
    {
        var m = Capture<ExportCodeRequestedEvent, ExportCodePayload>("EXPORT_CODE",
            new { platform = "Keyence", files = new[] { new { path = "Unit.mnm", content = "LD R0" } } });
        Assert.Equal("Keyence", m.Platform);
        var file = Assert.Single(m.Files);
        Assert.Equal(("Unit.mnm", "LD R0"), (file.Path, file.Content));

        Assert.Empty(Capture<ExportCodeRequestedEvent, ExportCodePayload>("EXPORT_CODE", new { platform = "Keyence", files = "none" }).Files);
    }

    [Fact]
    public void TemplateEditorMessages()
    {
        Assert.Equal("deviceLibrary", Capture<BrowseCodegenPathRequestedEvent, BrowseCodegenPathPayload>("BROWSE_CODEGEN_PATH", new { target = "deviceLibrary" }).Target);

        var read = Capture<ReadTemplateFileRequestedEvent, ReadTemplateFilePayload>("READ_TEMPLATE_FILE", new { requestId = "r", rootPath = "T", relativePath = "unit.hbs" });
        Assert.Equal(("r", "T", "unit.hbs"), (read.RequestId, read.RootPath, read.RelativePath));

        var vars = Capture<ListTemplateVariablesRequestedEvent, PreviewTemplatePayload>("LIST_TEMPLATE_VARIABLES", new { requestId = "r", relativePath = "unit.hbs", codegenPayload = new { a = 1 } });
        Assert.Equal(("r", "unit.hbs", "{\"a\":1}"), (vars.RequestId, vars.RelativePath, vars.RawJson));

        var preview = Capture<PreviewTemplateRequestedEvent, PreviewTemplatePayload>("PREVIEW_TEMPLATE", new { requestId = "r", rootPath = "T", relativePath = "unit.hbs", content = "{{x}}", codegenPayload = "not an object" });
        Assert.Equal(("{{x}}", ""), (preview.Content, preview.RawJson));

        Assert.Equal("T2", Capture<SetTemplateRootRequestedEvent, SetTemplateRootPayload>("SET_TEMPLATE_ROOT", new { path = "T2" }).Path);
        Assert.Equal("T", Capture<ListTemplateFilesRequestedEvent, ListTemplateFilesPayload>("LIST_TEMPLATE_FILES", new { requestId = "r", rootPath = "T" }).RootPath);
        Assert.Equal("", Capture<ValidateTemplateRequestedEvent, ValidateTemplatePayload>("VALIDATE_TEMPLATE", new { requestId = "r", content = 5 }).Content);

        var create = Capture<CreateOutputTemplateRequestedEvent, CreateOutputTemplatePayload>("CREATE_OUTPUT_TEMPLATE", new { requestId = "r", rootPath = "T", name = "Init" });
        Assert.Equal(("r", "T", "Init"), (create.RequestId, create.RootPath, create.Name));

        var write = Capture<WriteTemplateFileRequestedEvent, WriteTemplateFilePayload>("WRITE_TEMPLATE_FILE", new { requestId = "r", rootPath = "T", relativePath = "a.hbs", content = "x" });
        Assert.Equal(("T", "a.hbs", "x"), (write.RootPath, write.RelativePath, write.Content));
    }

    [Fact]
    public void PushSiemensLad_UsesTheNestedPayload_OrTheWholeMessage()
    {
        var nested = Capture<PushSiemensLadRequestedEvent, PushSiemensLadPayload>("PUSH_SIEMENS_LAD",
            new { platform = "siemens-lad", codegenPayload = new { unit = "U1" }, projectPath = "P.ap20", plcName = "PLC_1", tiaVersion = "V20" });
        Assert.Equal(("{\"unit\":\"U1\"}", "P.ap20", "PLC_1", "V20"), (nested.RawJson, nested.ProjectPath, nested.PlcName, nested.TiaVersion));

        var whole = Capture<PushSiemensLadRequestedEvent, PushSiemensLadPayload>("PUSH_SIEMENS_LAD", new { platform = "siemens-lad" });
        Assert.Equal("{\"platform\":\"siemens-lad\"}", whole.RawJson);
    }

    [Fact]
    public void WorkbookAndFlowRelationsMessages()
    {
        Assert.Equal("W.xlsx", Capture<ReadVariableWorkbookRequestedEvent, ReadVariableWorkbookPayload>("READ_VARIABLE_WORKBOOK", new { requestId = "r", path = "W.xlsx" }).Path);
        Assert.Equal("W.xlsx", Capture<ReadFlowRelationsRequestedEvent, ReadVariableWorkbookPayload>("READ_FLOW_RELATIONS", new { requestId = "r", path = "W.xlsx" }).Path);

        var export = Capture<ExportVariableWorkbookRequestedEvent, ExportVariableWorkbookPayload>("EXPORT_VARIABLE_WORKBOOK", new { requestId = "r", path = "W.xlsx", workbook = new { s = 1 } });
        Assert.Equal(("{\"s\":1}", "W.xlsx"), (export.WorkbookJson, export.Path));

        var file = Capture<VariableWorkbookFileRequestedEvent, VariableWorkbookFilePayload>("VARIABLE_WORKBOOK_FILE",
            new { action = "add", requestId = "r", path = "W.xlsx", hash = "h", flows = new[] { new { id = "f" } }, constants = new[] { "P_GAP" }, structs = new object[] { "Cyl", "", 3, "Motor" } });
        Assert.Equal(("add", "h", "[{\"id\":\"f\"}]"), (file.Action, file.Hash, file.FlowsJson));
        Assert.Equal(new[] { "Cyl", "Motor" }, file.Structs);
        Assert.Equal("[\"P_GAP\"]", file.ConstantsJson);
    }

    [Fact]
    public void CheckAndSaveFlowRelations_GoToTheirOwnEvents()
    {
        var saved = new List<FlowRelationsEditPayload>();
        _events.GetEvent<SaveFlowRelationsRequestedEvent>().Subscribe(saved.Add, keepSubscriberReferenceAlive: true);

        var check = Capture<CheckFlowRelationsRequestedEvent, FlowRelationsEditPayload>("CHECK_FLOW_RELATIONS", new { requestId = "r", path = "W.xlsx", hash = "h", sheets = new { Flows = 1 } });
        Assert.Equal(("h", "{\"Flows\":1}"), (check.Hash, check.SheetsJson));
        Assert.Empty(saved);

        new WebMessageRouter(_events).Route("{\"type\":\"SAVE_FLOW_RELATIONS\",\"payload\":{\"path\":\"W.xlsx\"}}");
        Assert.Equal("W.xlsx", Assert.Single(saved).Path);
    }

    [Fact]
    public void DeviceLibraryMessages_GoToTheirOwnEvents()
    {
        var load = Capture<LoadDeviceLibraryRequestedEvent, DeviceLibraryRequestPayload>("LOAD_DEVICE_LIBRARY", new { requestId = "r", path = "D.json" });
        Assert.Equal(("D.json", "", ""), (load.Path, load.LibraryJson, load.StructSignalsJson));

        var validate = Capture<ValidateDeviceLibraryRequestedEvent, DeviceLibraryRequestPayload>("VALIDATE_DEVICE_LIBRARY", new { library = new { v = 2 }, structSignals = new { Cyl = 1 } });
        Assert.Equal(("{\"v\":2}", "{\"Cyl\":1}"), (validate.LibraryJson, validate.StructSignalsJson));

        Assert.Equal("h", Capture<SaveDeviceLibraryRequestedEvent, DeviceLibraryRequestPayload>("SAVE_DEVICE_LIBRARY", new { hash = "h" }).Hash);
    }

    [Fact]
    public void PlcMonitorMessage_CarriesTheConnectionAndTheWatchList()
    {
        var connect = Capture<PlcMonitorRequestedEvent, PlcMonitorPayload>("PLC_MONITOR",
            new { action = "connect", url = "opc.tcp://10.0.0.5:4840", security = "none", user = "op", password = "pw" });
        Assert.Equal(("connect", "opc.tcp://10.0.0.5:4840", "none", "op", "pw"), (connect.Action, connect.Url, connect.Security, connect.User, connect.Password));

        var watch = Capture<PlcMonitorRequestedEvent, PlcMonitorPayload>("PLC_MONITOR", new { action = "watch", tags = new object?[] { "F.StepNo", 3, "", null, "G.ActiveWord" } });
        Assert.Equal(new[] { "F.StepNo", "G.ActiveWord" }, watch.Tags);

        Assert.Equal("AB12", Capture<PlcMonitorRequestedEvent, PlcMonitorPayload>("PLC_MONITOR", new { action = "trust", thumbprint = "AB12" }).Thumbprint);
    }

    [Theory]
    [InlineData("{\"payload\":{}}")]
    [InlineData("{\"type\":\"NO_SUCH_MESSAGE\",\"payload\":{}}")]
    [InlineData("{\"type\":null}")]
    public void MessagesWithoutAKnownType_AreIgnored(string json)
    {
        var any = 0;
        _events.GetEvent<ExportCodeRequestedEvent>().Subscribe(_ => any++, keepSubscriberReferenceAlive: true);
        new WebMessageRouter(_events).Route(json);
        Assert.Equal(0, any);
    }

    [Fact]
    public void RoutesEveryMessageThePageSends()
    {
        var expected = new[]
        {
            "GENERATE_CODE", "AI_PERMISSIONS", "MCP_SETTINGS", "MCP_TOOL_RESULT", "EXPORT_CODE",
            "BROWSE_CODEGEN_PATH", "READ_TEMPLATE_FILE", "LIST_TEMPLATE_VARIABLES", "PREVIEW_TEMPLATE", "SET_TEMPLATE_ROOT",
            "LIST_TEMPLATE_FILES", "VALIDATE_TEMPLATE", "CREATE_OUTPUT_TEMPLATE", "WRITE_TEMPLATE_FILE", "PUSH_SIEMENS_LAD", "READ_VARIABLE_WORKBOOK",
            "READ_FLOW_RELATIONS", "CHECK_FLOW_RELATIONS", "SAVE_FLOW_RELATIONS", "LOAD_DEVICE_LIBRARY", "VALIDATE_DEVICE_LIBRARY",
            "SAVE_DEVICE_LIBRARY", "EXPORT_VARIABLE_WORKBOOK", "VARIABLE_WORKBOOK_FILE", "PLC_MONITOR", "KV_STUDIO"
        };
        Assert.Equal(expected.OrderBy(t => t), new WebMessageRouter(_events).MessageTypes.OrderBy(t => t));
    }
}
