using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using ClosedXML.Excel;

namespace GrafcetStudio.App.Workbook;

// "Thêm vào sheet Constants" of Generate Code: the names the flows use that nothing declares, Value left to the user.
public static partial class VariableWorkbookWriter
{
    /// <param name="json">["P_GAP", ...] from the web side.</param>
    public static List<string> ParseConstantNames(string json) =>
        (string.IsNullOrWhiteSpace(json) ? null : JsonSerializer.Deserialize<List<string?>>(json))?
            .Select(name => name?.Trim() ?? string.Empty).Where(name => name.Length > 0).ToList() ?? new List<string>();

    /// <summary>Adds <paramref name="names"/> to the Constants sheet, with the same checks as the Sync writes: file unchanged, not locked, backup first.</summary>
    /// <returns>Path of the backup (empty when none was made) and the names added.</returns>
    public static (string BackupPath, IReadOnlyList<string> Added) AddConstants(string path, IReadOnlyCollection<string> names, string expectedHash, DateTime now)
    {
        var bytes = VariableWorkbookFile.ReadBytes(path);
        if (expectedHash.Length > 0 && !string.Equals(VariableWorkbookFile.Hash(bytes), expectedHash, StringComparison.OrdinalIgnoreCase))
            throw new FlowRelationsSaveException("The workbook was changed after the last sync. Sync from Excel first, then add the constants.");
        IReadOnlyList<string> added = Array.Empty<string>();
        var backup = FlowRelationsWriter.Rewrite(path, bytes, now, workbook =>
            {
                added = AddConstants(workbook, names);
                if (added.Count == 0) throw new FlowRelationsSaveException("The workbook already declares these names. Sync from Excel to take them into the project.");
            },
            $"\"{Path.GetFileName(path)}\" is open in Excel, which locks it. Close it in Excel (save your changes there first), then try again.");
        return (backup, added);
    }

    /// <summary>
    /// Appends the names the workbook declares neither as a constant nor as a variable, Value and Comment left empty;
    /// makes the sheet when there is none. Rows already there are not touched.
    /// </summary>
    /// <returns>The names added.</returns>
    public static IReadOnlyList<string> AddConstants(XLWorkbook workbook, IReadOnlyCollection<string> names)
    {
        var model = VariableWorkbookReader.Read(workbook).Workbook ?? throw new FlowRelationsSaveException("The workbook cannot be read. Sync from Excel to see why.");
        var declared = model.Constants.Select(c => c.Name).Concat(model.Variables.Select(v => v.Label)).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var missing = names.Where(name => VariableWorkbookReader.IsConstantName(name) && declared.Add(name)).ToList();
        if (missing.Count == 0) return missing;

        var exists = workbook.TryGetWorksheet(WorkbookFormat.ConstantsSheet, out var sheet);
        if (!exists)
        {
            // Where an export puts it: the last sheet the user sees.
            sheet = workbook.TryGetWorksheet(WorkbookFormat.ListsSheet, out var lists)
                ? workbook.AddWorksheet(WorkbookFormat.ConstantsSheet, lists.Position)
                : workbook.AddWorksheet(WorkbookFormat.ConstantsSheet);
        }
        var blank = sheet.LastCellUsed() is null;
        if (blank) ConstantsHeader(sheet);
        else if (WorkbookFormat.ConstantsHeaders.Where((header, i) => !string.Equals(VariableWorkbookReader.CellText(sheet.Cell(1, i + 1)), header, StringComparison.OrdinalIgnoreCase)).Any())
            throw new FlowRelationsSaveException("Sheet \"Constants\" must have these columns in row 1: " + string.Join(", ", WorkbookFormat.ConstantsHeaders) + ".");

        var row = (sheet.LastRowUsed()?.RowNumber() ?? 1) + 1;
        foreach (var name in missing) sheet.Cell(row++, 1).SetValue(name);
        BorderDataRows(sheet);
        if (blank) MarkDuplicates(sheet, "A", MarkRows(sheet));
        return missing;
    }
}
