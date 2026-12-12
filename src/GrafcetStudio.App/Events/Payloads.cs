using GrafcetStudio.Domain.Models;

namespace GrafcetStudio.App.Events;

public class GenerateCodePayload
{
    public string DevPath { get; set; } = string.Empty;
    public string Platform { get; set; } = string.Empty;
    public string TemplatePath { get; set; } = string.Empty;
    public string OutputPath { get; set; } = string.Empty;
    public string RawJson { get; set; } = string.Empty;
}

public class AiRequestPayload
{
    public string Type { get; set; } = string.Empty;
    public string Prompt { get; set; } = string.Empty;
    public string DiagramContext { get; set; } = string.Empty;
    public string RequestJson { get; set; } = string.Empty;
    public string FixtureName { get; set; } = string.Empty;
    public bool Stream { get; set; }
}

public class AiAgentStartPayload
{
    public string SessionId { get; set; } = string.Empty;
    public string Message { get; set; } = string.Empty;
    /// <summary>Recent chat as a JSON array of {role, text}; empty for a new conversation.</summary>
    public string HistoryJson { get; set; } = string.Empty;
}

public class AiAgentToolResultPayload
{
    public string SessionId { get; set; } = string.Empty;
    public string CallId { get; set; } = string.Empty;
    public string ResultJson { get; set; } = string.Empty;
}

public class AiSettingsPayload
{
    /// <summary>"get", "save", "clear", "list", "grants-get", "grant" or "revoke".</summary>
    public string Action { get; set; } = string.Empty;
    public string ApiKey { get; set; } = string.Empty;
    public string Model { get; set; } = string.Empty;
    public string ProjectId { get; set; } = string.Empty;
    /// <summary>Comma separated context scopes, used by "grant".</summary>
    public string Scopes { get; set; } = string.Empty;
}

public class ExportCodePayload
{
    public List<CodegenFile> Files { get; set; } = new();
    public string Platform { get; set; } = string.Empty;
}

public class BrowseCodegenPathPayload
{
    public string Target { get; set; } = string.Empty;
}

/// <summary>Read a variable workbook (.xlsx). An empty <see cref="Path"/> asks the user to pick a file.</summary>
/// <summary>A Device Library editor request (LOAD / VALIDATE / SAVE_DEVICE_LIBRARY).</summary>
public class DeviceLibraryRequestPayload
{
    public string RequestId { get; set; } = string.Empty;
    public string Path { get; set; } = string.Empty;
    /// <summary>Hash of the file the edits started from (save).</summary>
    public string Hash { get; set; } = string.Empty;
    /// <summary>The edited library in Devices.json form (validate, save).</summary>
    public string LibraryJson { get; set; } = string.Empty;
    /// <summary>Struct Data name to leaf signal paths of the open project (validate, save).</summary>
    public string StructSignalsJson { get; set; } = string.Empty;
}

/// <summary>Flow relations edited in the app: check them (nothing written) or save them into the workbook.</summary>
public class FlowRelationsEditPayload
{
    public string RequestId { get; set; } = string.Empty;
    public string Path { get; set; } = string.Empty;
    public string SheetsJson { get; set; } = string.Empty;
    /// <summary>Hash of the file the edits started from.</summary>
    public string Hash { get; set; } = string.Empty;
}

public class ReadVariableWorkbookPayload
{
    public string RequestId { get; set; } = string.Empty;
    public string Path { get; set; } = string.Empty;
}

/// <summary>Write the project's structs, variables and physical IO to a new workbook the user picks.</summary>
public class ExportVariableWorkbookPayload
{
    public string RequestId { get; set; } = string.Empty;
    /// <summary>VariableWorkbook as JSON (camelCase), built by the web side.</summary>
    public string WorkbookJson { get; set; } = string.Empty;
    /// <summary>Write here without asking (the linked file); empty = ask where to save.</summary>
    public string Path { get; set; } = string.Empty;
}

public class VariableWorkbookFilePayload
{
    /// <summary>"check", "open", "watch" (empty Path stops watching), "backup", "addFlowStepMembers", "addFlows" or "addStructSheets".</summary>
    public string Action { get; set; } = string.Empty;
    public string RequestId { get; set; } = string.Empty;
    public string Path { get; set; } = string.Empty;
    /// <summary>addFlowStepMembers / addFlows / addStructSheets: hash of the file as Sync read it; a different file on disk is refused.</summary>
    public string Hash { get; set; } = string.Empty;
    /// <summary>addFlows: the Flows rows to append, as a JSON array of { row, orig, cells }.</summary>
    public string FlowsJson { get; set; } = string.Empty;
    /// <summary>addStructSheets: structs whose missing sheet or signal columns are added.</summary>
    public List<string> Structs { get; set; } = new();
}

public class ReadTemplateFilePayload
{
    public string RequestId { get; set; } = string.Empty;
    public string RootPath { get; set; } = string.Empty;
    public string RelativePath { get; set; } = string.Empty;
}

public class PreviewTemplatePayload
{
    public string RequestId { get; set; } = string.Empty;
    public string RootPath { get; set; } = string.Empty;
    public string RelativePath { get; set; } = string.Empty;
    public string Content { get; set; } = string.Empty;
    public string RawJson { get; set; } = string.Empty;
}

public class SetTemplateRootPayload
{
    public string Path { get; set; } = string.Empty;
}

public class ListTemplateFilesPayload
{
    public string RequestId { get; set; } = string.Empty;
    public string RootPath { get; set; } = string.Empty;
}

public class ValidateTemplatePayload
{
    public string RequestId { get; set; } = string.Empty;
    public string Content { get; set; } = string.Empty;
}

public class WriteTemplateFilePayload
{
    public string RequestId { get; set; } = string.Empty;
    public string RootPath { get; set; } = string.Empty;
    public string RelativePath { get; set; } = string.Empty;
    public string Content { get; set; } = string.Empty;
}

public class PushSiemensLadPayload
{
    public string DevPath { get; set; } = string.Empty;
    public string Platform { get; set; } = "siemens-lad";
    public string TemplatePath { get; set; } = string.Empty;
    public string OutputPath { get; set; } = string.Empty;
    public string RawJson { get; set; } = string.Empty;
    public string ProjectPath { get; set; } = string.Empty;
    public string DeviceName { get; set; } = string.Empty;
    public string PlcName { get; set; } = string.Empty;
    public string TargetFolderPath { get; set; } = string.Empty;
    public string OverwriteMode { get; set; } = string.Empty;
    public string TiaVersion { get; set; } = string.Empty;
}
