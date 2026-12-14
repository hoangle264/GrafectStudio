using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using ClosedXML.Excel;

namespace GrafcetStudio.App.Workbook;

/// <summary>The save was refused before anything was written; the message says why and what to do.</summary>
public sealed class FlowRelationsSaveException : Exception
{
    public FlowRelationsSaveException(string message) : base(message) { }
}

/// <summary>
/// Saves flow relations edited in the app (Tools › Flow Relations) into the workbook file: the Flows / Relations /
/// Cases sheets are updated row by row (other columns and sheets are left as they are), and every flow gets a
/// variable of struct Flow (the struct itself is added to StructData when missing). The file is backed up first.
/// </summary>
public static class FlowRelationsWriter
{
    /// <param name="expectedHash">Hash of the file the edits were made on; a different file on disk refuses the save.</param>
    /// <returns>Path of the backup made before writing, or empty when none was made.</returns>
    public static string Save(string path, FlowRelationsSheets sheets, string expectedHash, DateTime now)
    {
        var bytes = VariableWorkbookFile.ReadBytes(path);
        if (expectedHash.Length > 0 && !string.Equals(VariableWorkbookFile.Hash(bytes), expectedHash, StringComparison.OrdinalIgnoreCase))
            throw new FlowRelationsSaveException(
                "The workbook was changed (in Excel?) after it was read, so saving could overwrite that change. Reload, then make your edits again.");

        return Rewrite(path, bytes, now, workbook => Apply(workbook, sheets),
            $"\"{Path.GetFileName(path)}\" is open in Excel, which locks it. Close it in Excel (save your changes there first), then Save again. Your edits here are kept.");
    }

    /// <summary>
    /// Sync's "Add to Excel": appends the step members (ActiveWord, CompleteWord, StepNo) that struct Flow lacks
    /// to StructData, with the same checks as <see cref="Save"/> (file unchanged since it was read, not locked, backup first).
    /// Nothing else in the file changes.
    /// </summary>
    /// <returns>Path of the backup made before writing, or empty when none was made.</returns>
    public static string AddFlowStepMembers(string path, string expectedHash, DateTime now)
    {
        var bytes = VariableWorkbookFile.ReadBytes(path);
        if (expectedHash.Length > 0 && !string.Equals(VariableWorkbookFile.Hash(bytes), expectedHash, StringComparison.OrdinalIgnoreCase))
            throw new FlowRelationsSaveException("The workbook was changed (in Excel?) after it was read. Sync again, then add the members.");
        return Rewrite(path, bytes, now, workbook =>
            {
                if (EnsureFlowStepMembers(workbook) == 0)
                    throw new FlowRelationsSaveException($"Struct \"{FlowRelationsFormat.FlowStructName}\" already has its step members, or is not declared in StructData.");
            },
            $"\"{Path.GetFileName(path)}\" is open in Excel, which locks it. Close it in Excel (save your changes there first), then try again.");
    }

    /// <summary>
    /// Sync's "Add to Excel" for Macro diagrams that have no Flows row: appends those rows and their struct Flow
    /// variables, with the same checks as <see cref="Save"/>. Rows already on the sheet are left as they are.
    /// </summary>
    /// <returns>Path of the backup made before writing, or empty when none was made.</returns>
    public static string AddFlows(string path, IReadOnlyList<FlowSheetRow> rows, string expectedHash, DateTime now)
    {
        var bytes = VariableWorkbookFile.ReadBytes(path);
        if (expectedHash.Length > 0 && !string.Equals(VariableWorkbookFile.Hash(bytes), expectedHash, StringComparison.OrdinalIgnoreCase))
            throw new FlowRelationsSaveException("The workbook was changed (in Excel?) after it was read. Sync again, then add the flows.");
        return Rewrite(path, bytes, now, workbook =>
            {
                if (AppendFlows(workbook, rows) == 0)
                    throw new FlowRelationsSaveException("Every diagram sent already has a row on the Flows sheet.");
            },
            $"\"{Path.GetFileName(path)}\" is open in Excel, which locks it. Close it in Excel (save your changes there first), then try again.");
    }

    /// <summary>Applies <paramref name="edit"/> to the workbook in <paramref name="bytes"/>, then backs the file up and replaces it.</summary>
    internal static string Rewrite(string path, byte[] bytes, DateTime now, Action<XLWorkbook> edit, string lockedMessage)
    {
        byte[] output;
        using (var input = new MemoryStream(bytes))
        using (var workbook = new XLWorkbook(input))
        {
            edit(workbook);
            // StructData rows may have been added; this also drops the slow shading rule of older exports.
            if (workbook.TryGetWorksheet(WorkbookFormat.StructDataSheet, out var structData))
                VariableWorkbookWriter.ShadeStructBands(structData);
            // Red marks as they are now; this also drops the cross-sheet marks older exports piled up.
            var marked = VariableWorkbookWriter.RefreshMarks(workbook);
            using var memory = new MemoryStream();
            workbook.SaveAs(memory);
            output = VariableWorkbookWriter.RemoveExtensionMarks(memory.ToArray(), marked);
        }

        try
        {
            // Excel keeps the file locked while it is open: find out before backing up or writing anything.
            using (new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { }
        }
        catch (IOException)
        {
            throw new FlowRelationsSaveException(lockedMessage);
        }

        var backup = VariableWorkbookFile.Backup(path, now) ?? string.Empty;
        using (var stream = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None)) stream.Write(output);
        return backup;
    }

    /// <summary>Appends to StructData the step members a declared struct Flow lacks; returns how many rows were added.</summary>
    public static int EnsureFlowStepMembers(XLWorkbook workbook)
    {
        if (!workbook.TryGetWorksheet(WorkbookFormat.StructDataSheet, out var structData)) return 0;
        var signals = structData.RowsUsed().Skip(1)
            .Where(r => string.Equals(Text(r.Cell(1)), FlowRelationsFormat.FlowStructName, StringComparison.OrdinalIgnoreCase))
            .Select(r => Text(r.Cell(2))).Where(s => s.Length > 0).ToList();
        if (signals.Count == 0) return 0;
        var missing = FlowRelationsFormat.MissingStepMembers(signals);
        var next = (structData.LastRowUsed()?.RowNumber() ?? 1) + 1;
        foreach (var (name, dataType, comment) in FlowRelationsFormat.StepMembers.Where(m => missing.Contains(m.Name)))
        {
            structData.Cell(next, 1).Value = FlowRelationsFormat.FlowStructName;
            structData.Cell(next, 2).Value = name;
            structData.Cell(next, 3).Value = dataType;
            structData.Cell(next, 4).Value = "Var";
            structData.Cell(next, 5).Value = comment;
            VariableWorkbookWriter.BorderDataRow(structData, next, WorkbookFormat.StructDataHeaders.Count);
            next++;
        }
        return missing.Count;
    }

    /// <summary>Writes the rows into the open workbook; rows read from the file but missing from <paramref name="sheets"/> are deleted.</summary>
    public static void Apply(XLWorkbook workbook, FlowRelationsSheets sheets)
    {
        WriteSheet(workbook, FlowRelationsFormat.FlowsSheet, FlowRelationsFormat.FlowsHeaders, sheets.Flows);
        WriteSheet(workbook, FlowRelationsFormat.RelationsSheet, FlowRelationsFormat.RelationsHeaders, sheets.Relations);
        WriteSheet(workbook, FlowRelationsFormat.CasesSheet, FlowRelationsFormat.CasesHeaders, sheets.Cases);
        EnsureFlowVariables(workbook, sheets.Flows);
    }

    private static string Text(IXLCell cell) => VariableWorkbookReader.CellText(cell);

    private static string CellOf(FlowSheetRow row, int index) =>
        index < row.Cells.Count ? (row.Cells[index] ?? string.Empty).Trim() : string.Empty;

    /// <summary>Puts new sheets before _Lists (hidden, last) when the file has it.</summary>
    private static int NewSheetPosition(XLWorkbook workbook, string before) =>
        workbook.TryGetWorksheet(before, out var sheet) ? sheet.Position : 0;

    private static void WriteSheet(XLWorkbook workbook, string name, IReadOnlyList<string> headers, IReadOnlyList<FlowSheetRow> rows)
    {
        var sheet = SheetFor(workbook, name);
        var columns = WritableColumns(sheet, name, headers, rows);

        var last = sheet.LastRowUsed()?.RowNumber() ?? 1;
        var existing = Enumerable.Range(2, Math.Max(0, last - 1))
            .Where(n => columns.Any(c => Text(sheet.Cell(n, c)).Length > 0))
            .ToList();
        var kept = new HashSet<int>();

        foreach (var row in rows.Where(r => r.Orig >= 2 && r.Orig <= last))
        {
            kept.Add(row.Orig);
            Put(sheet, columns, row.Orig, row);
        }
        var next = last + 1;
        foreach (var row in rows.Where(r => r.Orig < 2 || r.Orig > last).OrderBy(r => r.Row))
        {
            if (columns.All(c => CellOf(row, c - 1).Length == 0)) continue;
            Put(sheet, columns, next++, row);
        }
        foreach (var n in existing.Where(n => !kept.Contains(n)).OrderByDescending(n => n))
            sheet.Row(n).Delete();
        VariableWorkbookWriter.BorderDataRows(sheet);
    }

    private static IXLWorksheet SheetFor(XLWorkbook workbook, string name) =>
        workbook.TryGetWorksheet(name, out var sheet)
            ? sheet
            : VariableWorkbookWriter.AddFlowRelationSheet(workbook, name, NewSheetPosition(workbook, WorkbookFormat.ListsSheet));

    /// <summary>
    /// Columns a save writes. Optional columns (Diagram, Group on Flows; OrGroup on Relations): written where the header
    /// is; the header is added in a blank cell when a row needs it; a column whose header cell holds something else is
    /// never written.
    /// </summary>
    private static List<int> WritableColumns(IXLWorksheet sheet, string name, IReadOnlyList<string> headers, IReadOnlyList<FlowSheetRow> rows)
    {
        var width = headers.Count;
        var required = name == FlowRelationsFormat.FlowsSheet ? FlowRelationsFormat.FlowsRequiredHeaders
            : name == FlowRelationsFormat.RelationsSheet ? FlowRelationsFormat.RelationsRequiredHeaders
            : width;
        return Enumerable.Range(1, width).Where(c =>
        {
            if (c <= required) return true;
            var header = Text(sheet.Cell(1, c));
            if (string.Equals(header, headers[c - 1], StringComparison.OrdinalIgnoreCase)) return true;
            if (header.Length > 0 || !rows.Any(r => CellOf(r, c - 1).Length > 0)) return false;
            VariableWorkbookWriter.StyleHeaderCell(sheet.Cell(1, c), headers[c - 1]);
            return true;
        }).ToList();
    }

    private static void Put(IXLWorksheet sheet, IReadOnlyList<int> columns, int rowNumber, FlowSheetRow row)
    {
        foreach (var c in columns)
        {
            var value = CellOf(row, c - 1);
            var cell = sheet.Cell(rowNumber, c);
            if (Text(cell) != value) cell.Value = value;
        }
    }

    /// <summary>
    /// Appends Flows rows whose FlowCode the sheet does not have yet (other rows stay as they are), and gives each
    /// new flow its variable of struct Flow. Returns how many rows were added.
    /// </summary>
    public static int AppendFlows(XLWorkbook workbook, IReadOnlyList<FlowSheetRow> rows)
    {
        var sheet = SheetFor(workbook, FlowRelationsFormat.FlowsSheet);
        var last = sheet.LastRowUsed()?.RowNumber() ?? 1;
        var codes = new HashSet<string>(Enumerable.Range(2, Math.Max(0, last - 1)).Select(n => Text(sheet.Cell(n, 1))).Where(c => c.Length > 0),
            StringComparer.OrdinalIgnoreCase);
        var added = rows.Where(r => CellOf(r, 0).Length > 0 && codes.Add(CellOf(r, 0))).ToList();
        if (added.Count == 0) return 0;

        var columns = WritableColumns(sheet, FlowRelationsFormat.FlowsSheet, FlowRelationsFormat.FlowsHeaders, added);
        var next = last + 1;
        foreach (var row in added) Put(sheet, columns, next++, row);
        VariableWorkbookWriter.BorderDataRows(sheet);
        EnsureFlowVariables(workbook, added);
        return added.Count;
    }

    private static readonly (string Name, string VarType, string Comment)[] DefaultFlowStruct =
    {
        ("Start", "Input", "Allowed to start"),
        ("Interlock", "Input", "Allowed to run"),
        ("Busy", "Output", "Running"),
        ("Done", "Output", "Finished"),
        ("M1", "Output", "Milestone 1"),
        ("M2", "Output", "Milestone 2"),
        ("M3", "Output", "Milestone 3"),
        ("M4", "Output", "Milestone 4"),
        ("M5", "Output", "Milestone 5")
    };

    /// <summary>
    /// Every flow code becomes a variable of struct Flow (on the Flow sheet) unless a variable of that name exists.
    /// Struct Flow is declared when missing, step members included. An existing struct Flow is never changed here:
    /// missing step members are added from the Sync dialog (<see cref="AddFlowStepMembers"/>).
    /// </summary>
    private static void EnsureFlowVariables(XLWorkbook workbook, IReadOnlyList<FlowSheetRow> flowRows)
    {
        var flows = flowRows.Select(r => (Code: CellOf(r, 0), Name: CellOf(r, 1)))
            .Where(f => f.Code.Length > 0)
            .GroupBy(f => f.Code, StringComparer.OrdinalIgnoreCase).Select(g => g.First())
            .ToList();
        if (!workbook.TryGetWorksheet(WorkbookFormat.StructDataSheet, out var structData)) return;

        var structRows = structData.RowsUsed().Skip(1).ToList();
        var signals = structRows
            .Where(r => string.Equals(Text(r.Cell(1)), FlowRelationsFormat.FlowStructName, StringComparison.OrdinalIgnoreCase))
            .Select(r => Text(r.Cell(2))).Where(s => s.Length > 0).ToList();
        if (flows.Count == 0) return;
        if (signals.Count == 0)
        {
            var members = DefaultFlowStruct.Select(s => (s.Name, DataType: "Bool", s.VarType, s.Comment))
                .Concat(FlowRelationsFormat.StepMembers.Select(m => (m.Name, m.DataType, VarType: "Var", m.Comment)))
                .ToList();
            var next = (structData.LastRowUsed()?.RowNumber() ?? 1) + 1;
            foreach (var (name, dataType, varType, comment) in members)
            {
                structData.Cell(next, 1).Value = FlowRelationsFormat.FlowStructName;
                structData.Cell(next, 2).Value = name;
                structData.Cell(next, 3).Value = dataType;
                structData.Cell(next, 4).Value = varType;
                structData.Cell(next, 5).Value = comment;
                VariableWorkbookWriter.BorderDataRow(structData, next, WorkbookFormat.StructDataHeaders.Count);
                next++;
            }
            signals = members.Select(m => m.Name).ToList();
        }

        // Labels already declared anywhere: Variables and every struct sheet (A1 = Label).
        var labels = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var sheet in workbook.Worksheets)
        {
            var isVariables = string.Equals(sheet.Name, WorkbookFormat.VariablesSheet, StringComparison.OrdinalIgnoreCase);
            var isStructSheet = !WorkbookFormat.ReservedSheetNames.Contains(sheet.Name, StringComparer.OrdinalIgnoreCase)
                                && string.Equals(Text(sheet.Cell(1, 1)), "Label", StringComparison.OrdinalIgnoreCase);
            if (!isVariables && !isStructSheet) continue;
            foreach (var row in sheet.RowsUsed().Skip(1))
            {
                var label = Text(row.Cell(1));
                if (label.Length > 0) labels.Add(label);
            }
        }
        var missing = flows.Where(f => !labels.Contains(f.Code)).ToList();
        if (missing.Count == 0) return;

        var flowSheet = workbook.Worksheets.FirstOrDefault(s =>
            string.Equals(s.Name, FlowRelationsFormat.FlowStructName, StringComparison.OrdinalIgnoreCase)
            && string.Equals(Text(s.Cell(1, 1)), "Label", StringComparison.OrdinalIgnoreCase));
        if (flowSheet is null)
        {
            var structNames = structRows.Select(r => Text(r.Cell(1))).Where(n => n.Length > 0)
                .Append(FlowRelationsFormat.FlowStructName).Distinct(StringComparer.OrdinalIgnoreCase);
            var sheetName = WorkbookFormat.StructSheetNames(structNames)[FlowRelationsFormat.FlowStructName];
            var position = NewSheetPosition(workbook, WorkbookFormat.IOMappingSheet);
            flowSheet = position > 0 ? workbook.AddWorksheet(sheetName, position) : workbook.AddWorksheet(sheetName);
            var headers = new[] { "Label", "Comment" }.Concat(signals).ToList();
            for (var c = 0; c < headers.Count; c++) VariableWorkbookWriter.StyleHeaderCell(flowSheet.Cell(1, c + 1), headers[c]);
            flowSheet.Column(1).Width = 16;
            flowSheet.Column(2).Width = 30;
            flowSheet.SheetView.FreezeRows(1);
            flowSheet.SetTabColor(XLColor.FromHtml("#7030A0"));
        }
        var flowRow = (flowSheet.LastRowUsed()?.RowNumber() ?? 1) + 1;
        var flowColumns = flowSheet.Row(1).LastCellUsed()?.Address.ColumnNumber ?? 2;
        foreach (var (code, name) in missing)
        {
            flowSheet.Cell(flowRow, 1).Value = code;
            flowSheet.Cell(flowRow, 2).Value = name;
            VariableWorkbookWriter.BorderDataRow(flowSheet, flowRow, flowColumns);
            flowRow++;
        }
    }
}
