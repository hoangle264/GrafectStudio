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

public class AiPermissionsPayload
{
    /// <summary>"get", "grant" or "revoke".</summary>
    public string Action { get; set; } = string.Empty;
    public string ProjectId { get; set; } = string.Empty;
    /// <summary>Comma separated context scopes, used by "grant".</summary>
    public string Scopes { get; set; } = string.Empty;
}

/// <summary>PLC Monitor request from the page (PLC_MONITOR, docs/DESIGN_PLC_MONITOR.md). Read-only: there is no write action.</summary>
public class KvStudioPayload
{
    /// <summary>"check", "prepare", "write" or "openBackup".</summary>
    public string Action { get; set; } = string.Empty;
    /// <summary>For "prepare": the project in KV STUDIO the user confirmed.</summary>
    public string Project { get; set; } = string.Empty;
    /// <summary>For "prepare": the ticked files, each with its text at the last "loaded" mark.</summary>
    public List<Services.KvStudio.KvLoadFile> Files { get; set; } = new();
    /// <summary>For "prepare": copy the project folder first. Only an explicit false from the page leaves it out.</summary>
    public bool Backup { get; set; } = true;
    /// <summary>For "write": the plan the user saw, and the modules to load from it.</summary>
    public string Id { get; set; } = string.Empty;
    public List<string> Modules { get; set; } = new();
}

public class PlcMonitorPayload
{
    /// <summary>"connect", "watch", "disconnect" or "trust".</summary>
    public string Action { get; set; } = string.Empty;
    public string Url { get; set; } = string.Empty;
    /// <summary>"auto", "none" or "secure".</summary>
    public string Security { get; set; } = string.Empty;
    public string User { get; set; } = string.Empty;
    /// <summary>Kept in memory for the session only, never stored.</summary>
    public string Password { get; set; } = string.Empty;
    public List<string> Tags { get; set; } = new();
    /// <summary>For "trust": the PLC certificate the user confirmed.</summary>
    public string Thumbprint { get; set; } = string.Empty;
}

public class McpSettingsPayload
{
    /// <summary>"get", "enable" or "disable".</summary>
    public string Action { get; set; } = string.Empty;
}

/// <summary>The editor page's answer to an MCP tool call (MCP_TOOL_RESULT).</summary>
public class McpToolResultPayload
{
    public string Id { get; set; } = string.Empty;
    public bool Ok { get; set; }
    /// <summary>The result as raw JSON; empty when the call failed.</summary>
    public string ResultJson { get; set; } = string.Empty;
    public string Error { get; set; } = string.Empty;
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
    /// <summary>"check", "open", "watch" (empty Path stops watching), "backup", "addFlowStepMembers", "addFlows", "addStructSheets", "addPoints" or "addConstants".</summary>
    public string Action { get; set; } = string.Empty;
    public string RequestId { get; set; } = string.Empty;
    public string Path { get; set; } = string.Empty;
    /// <summary>addFlowStepMembers / addFlows / addStructSheets: hash of the file as Sync read it; a different file on disk is refused.</summary>
    public string Hash { get; set; } = string.Empty;
    /// <summary>addFlows: the Flows rows to append, as a JSON array of { row, orig, cells }.</summary>
    public string FlowsJson { get; set; } = string.Empty;
    /// <summary>addStructSheets: structs whose missing sheet or signal columns are added.</summary>
    public List<string> Structs { get; set; } = new();
    /// <summary>addPoints: the servo points to append, as a JSON array (VariableWorkbookWriter.ParsePoints).</summary>
    public string PointsJson { get; set; } = string.Empty;
    /// <summary>addConstants: the names to append, as a JSON array (VariableWorkbookWriter.ParseConstantNames).</summary>
    public string ConstantsJson { get; set; } = string.Empty;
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

public class CreateOutputTemplatePayload
{
    public string RequestId { get; set; } = string.Empty;
    public string RootPath { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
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
