using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

namespace GrafcetStudio.App.Workbook;

/// <summary>The JSON handed to the web side's receiveFlowRelations(). Property names are camelCase.</summary>
public static class FlowRelationsMessage
{
    private static readonly JsonSerializerOptions Options = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    private static readonly JsonSerializerOptions ParseOptions = new() { PropertyNameCaseInsensitive = true };

    /// <param name="mode">"read" (file read), "check" (edits checked, nothing written) or "save" (edits written, file read back).</param>
    /// <param name="error">Why a save was refused; the web side keeps its edits.</param>
    public static string Read(string requestId, string path, FlowRelationsReadResult result, string mode = "read", string error = "", string backupPath = "") =>
        JsonSerializer.Serialize(new
        {
            requestId,
            path,
            mode,
            error,
            backupPath,
            ok = result.Ok,
            cancelled = false,
            hasSheets = result.HasSheets,
            variablesRead = result.VariablesRead,
            hash = result.Hash,
            model = result.Model,
            sheets = result.Sheets,
            signals = result.Signals,
            issues = result.Issues.Select(issue => new
            {
                issue.Sheet, issue.Row, issue.Severity, issue.Check, issue.Message, issue.Flows, issue.Blocking, text = issue.ToString()
            }).ToList()
        }, Options);

    public static string Cancelled(string requestId) =>
        JsonSerializer.Serialize(new
        {
            requestId,
            path = string.Empty,
            mode = "read",
            error = string.Empty,
            backupPath = string.Empty,
            ok = false,
            cancelled = true,
            hasSheets = false,
            variablesRead = false,
            hash = string.Empty,
            model = (FlowRelations?)null,
            sheets = (FlowRelationsSheets?)null,
            signals = new List<object>(),
            issues = new List<object>()
        }, Options);

    /// <summary>A save that did not happen: no model, so the web side keeps showing its own edits.</summary>
    public static string SaveFailed(string requestId, string path, string error) =>
        Read(requestId, path, new FlowRelationsReadResult(true, null, Array.Empty<FlowIssue>(), false), "save", error);

    /// <summary>Rows sent by the web side; missing lists and cells become empty.</summary>
    public static FlowRelationsSheets ParseSheets(string json)
    {
        var raw = string.IsNullOrWhiteSpace(json) ? null : JsonSerializer.Deserialize<FlowRelationsSheets>(json, ParseOptions);
        return new FlowRelationsSheets(Clean(raw?.Flows), Clean(raw?.Relations), Clean(raw?.Cases));
    }

    /// <summary>One sheet's rows sent by the web side (a JSON array); missing cells become empty.</summary>
    public static List<FlowSheetRow> ParseRows(string json) =>
        Clean(string.IsNullOrWhiteSpace(json) ? null : JsonSerializer.Deserialize<List<FlowSheetRow>>(json, ParseOptions));

    private static List<FlowSheetRow> Clean(IReadOnlyList<FlowSheetRow>? rows) =>
        (rows ?? Array.Empty<FlowSheetRow>()).Where(r => r is not null)
            .Select(r => new FlowSheetRow(r.Row, r.Orig, (r.Cells ?? Array.Empty<string>()).Select(c => c ?? string.Empty).ToList()))
            .ToList();
}
