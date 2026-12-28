using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

namespace GrafcetStudio.App.Workbook;

/// <summary>
/// The JSON handed to the web side's receiveVariableWorkbook(). Property names are camelCase; dictionary
/// keys (signal paths such as "Cyl.Valve.CoilA") are left exactly as read.
/// </summary>
public static class VariableWorkbookMessage
{
    private static readonly JsonSerializerOptions Options = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    /// <param name="hash">SHA-256 of the bytes that were read; the web side stores it as "last synced".</param>
    public static string Read(string requestId, string path, VariableWorkbookReadResult result, string hash = "") =>
        JsonSerializer.Serialize(new
        {
            requestId,
            path,
            hash,
            ok = result.Ok,
            cancelled = false,
            workbook = result.Workbook,
            issues = Issues(result.Issues)
        }, Options);

    public static string Cancelled(string requestId) =>
        JsonSerializer.Serialize(new
        {
            requestId,
            path = string.Empty,
            hash = string.Empty,
            ok = false,
            cancelled = true,
            workbook = (VariableWorkbook?)null,
            issues = new List<object>()
        }, Options);

    public static string Failed(string requestId, string path, string message) =>
        Read(requestId, path, new VariableWorkbookReadResult(null, new[] { new WorkbookIssue(WorkbookFormat.FileSheet, 0, message, true) }));

    // ---- Export (web → host → receiveVariableWorkbookExport) --------------------------------------------

    private static readonly JsonSerializerOptions ParseOptions = new() { PropertyNameCaseInsensitive = true };

    /// <summary>Model built by the web side; missing strings and lists become empty, rows are not used for writing.</summary>
    public static VariableWorkbook ParseModel(string json)
    {
        var raw = JsonSerializer.Deserialize<VariableWorkbook>(string.IsNullOrWhiteSpace(json) ? "{}" : json, ParseOptions)
                  ?? throw new System.InvalidOperationException("Empty workbook model.");
        static string S(string? value) => value ?? string.Empty;
        var meta = raw.Meta ?? new WorkbookMeta(string.Empty, string.Empty, string.Empty, string.Empty, string.Empty);
        return new VariableWorkbook(
            new WorkbookMeta(S(meta.FormatVersion), S(meta.ProjectName), S(meta.Platform), S(meta.UpdatedBy), S(meta.UpdatedAt)),
            (raw.Structs ?? new List<WorkbookStruct>()).Where(s => s is not null).Select(s => new WorkbookStruct(S(s.Name),
                (s.Signals ?? new List<WorkbookStructSignal>()).Where(x => x is not null)
                    .Select(x => new WorkbookStructSignal(S(x.Name), S(x.DataType), S(x.VarType), S(x.Comment), x.Row)).ToList())).ToList(),
            (raw.Variables ?? new List<WorkbookVariable>()).Where(v => v is not null).Select(v => new WorkbookVariable(
                S(v.Label), S(v.DataType), v.IsStruct, S(v.Address), S(v.Comment),
                (v.SignalAddresses ?? new Dictionary<string, string>()).ToDictionary(p => p.Key, p => S(p.Value)), v.Row)).ToList(),
            (raw.PhysicalIOs ?? new List<WorkbookPhysicalIO>()).Where(p => p is not null).Select(p => new WorkbookPhysicalIO(
                S(p.DeviceTag), S(p.PlcAddress), S(p.Direction), S(p.Description), p.Row)).ToList())
        {
            Points = (raw.Points ?? new List<WorkbookPoint>()).Where(p => p is not null)
                .Select(p => p with { Variable = S(p.Variable), Name = S(p.Name), Unit = S(p.Unit) }).ToList(),
            Constants = (raw.Constants ?? new List<WorkbookConstant>()).Where(c => c is not null)
                .Select(c => new WorkbookConstant(S(c.Name), S(c.Value), S(c.Comment), c.Row)).ToList()
        };
    }

    /// <param name="check">The written file read back: its issues are the warnings Sync will show.</param>
    /// <param name="hash">SHA-256 of the written file.</param>
    /// <param name="backupPath">Copy of the file that was overwritten, or empty when there was none.</param>
    public static string Exported(string requestId, string path, VariableWorkbookReadResult check, string hash = "", string backupPath = "") =>
        JsonSerializer.Serialize(new { requestId, path, hash, backupPath, ok = true, cancelled = false, error = string.Empty, issues = Issues(check.Issues) }, Options);

    public static string ExportCancelled(string requestId) =>
        JsonSerializer.Serialize(new { requestId, path = string.Empty, hash = string.Empty, backupPath = string.Empty, ok = false, cancelled = true, error = string.Empty, issues = new List<object>() }, Options);

    public static string ExportFailed(string requestId, string path, string error) =>
        JsonSerializer.Serialize(new { requestId, path, hash = string.Empty, backupPath = string.Empty, ok = false, cancelled = false, error, issues = new List<object>() }, Options);

    // ---- Linked file (host → receiveVariableWorkbookFile) ----------------------------------------------

    /// <param name="action">"status" (answer to check), "changed" (the watcher saw a save), "backup" or "error".</param>
    /// <param name="names">"constantsAdded": the names written to the Constants sheet.</param>
    public static string File(string action, string requestId, string path, WorkbookFileStatus? status = null, string backupPath = "", string error = "", IReadOnlyList<string>? names = null) =>
        JsonSerializer.Serialize(new
        {
            action,
            requestId,
            path,
            exists = status?.Exists ?? false,
            hash = status?.Hash ?? string.Empty,
            modifiedAt = status?.ModifiedAt ?? string.Empty,
            backupPath,
            names = names ?? System.Array.Empty<string>(),
            error = error.Length > 0 ? error : status?.Error ?? string.Empty
        }, Options);

    private static List<object> Issues(IEnumerable<WorkbookIssue> issues) =>
        issues.Select(issue => (object)new { issue.Sheet, issue.Row, issue.Message, issue.Blocking, text = issue.ToString() }).ToList();
}
