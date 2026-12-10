using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using ClosedXML.Excel;
using GrafcetStudio.Domain.Models;

namespace GrafcetStudio.App.Workbook;

// Sync's "Add to Excel" for struct sheets: a sheet for a struct that has none, and the signal columns a struct
// sheet lacks. Everything else in the file is left as it is, except the generated parts that depend on which
// struct sheets exist: the red "duplicate" marks (they compare across sheets) and StructView.
public static partial class VariableWorkbookWriter
{
    /// <summary>
    /// Adds a sheet for each of <paramref name="structNames"/> that has none (<see cref="VariableWorkbook.StructsWithoutSheet"/>)
    /// and the missing signal columns of each one that has (<see cref="WorkbookStructSheet.MissingColumns"/>), with the
    /// same checks as the other Sync writes: file unchanged since it was read, not locked by Excel, backup first.
    /// </summary>
    /// <returns>Path of the backup made before writing, or empty when none was made.</returns>
    public static string AddStructSheets(string path, IReadOnlyCollection<string> structNames, string expectedHash, DateTime now)
    {
        var bytes = VariableWorkbookFile.ReadBytes(path);
        if (expectedHash.Length > 0 && !string.Equals(VariableWorkbookFile.Hash(bytes), expectedHash, StringComparison.OrdinalIgnoreCase))
            throw new FlowRelationsSaveException("The workbook was changed (in Excel?) after it was read. Sync again, then add the struct sheets.");
        return FlowRelationsWriter.Rewrite(path, bytes, now, workbook =>
            {
                if (AddStructSheets(workbook, structNames) == 0)
                    throw new FlowRelationsSaveException("Every struct picked already has its sheet and all its signal columns.");
            },
            $"\"{Path.GetFileName(path)}\" is open in Excel, which locks it. Close it in Excel (save your changes there first), then try again.");
    }

    /// <summary>The edit behind <see cref="AddStructSheets(string, IReadOnlyCollection{string}, string, DateTime)"/>.</summary>
    /// <returns>How many sheets and columns were added.</returns>
    public static int AddStructSheets(XLWorkbook workbook, IReadOnlyCollection<string> structNames)
    {
        var read = VariableWorkbookReader.Read(workbook);
        var model = read.Workbook ?? throw new FlowRelationsSaveException(
            "The workbook cannot be read (" + (read.Issues.FirstOrDefault(i => i.Blocking)?.ToString() ?? "unknown error") + "). Sync again to see why.");
        bool Picked(string name) => structNames.Contains(name, StringComparer.OrdinalIgnoreCase);
        var types = WorkbookStructTypes.ToDeviceTypes(model.Structs);
        DeviceType TypeOf(string name) => types.First(t => string.Equals(t.Name, name, StringComparison.OrdinalIgnoreCase));
        var added = 0;

        foreach (var entry in model.StructSheets.Where(e => e.MissingColumns.Count > 0 && Picked(e.Struct)))
        {
            var sheet = workbook.Worksheet(entry.Sheet);
            var type = TypeOf(entry.Struct);
            var leaves = StructNesting.FlattenLeaves(type, types);
            var next = LastHeaderColumn(sheet) + 1;
            foreach (var leafPath in entry.MissingColumns)
            {
                var leaf = leaves.First(l => l.Path == leafPath);
                WriteStructColumnHeader(sheet, next++, new StructColumn(leaf.Path, leaf.Signal), type.Name);
                added++;
            }
            sheet.Range(1, 1, 1, next - 1).SetAutoFilter();
            BorderDataRows(sheet);
        }

        var structSheets = model.StructSheets.Select(e => (e.Struct, e.Sheet)).ToList();
        var sheetNames = WorkbookFormat.StructSheetNames(model.Structs.Select(s => s.Name));
        var noMarks = new CrossChecks(Array.Empty<(string, int)>());
        foreach (var name in model.StructsWithoutSheet.Where(Picked))
        {
            var type = TypeOf(name);
            var sheetName = sheetNames[type.Name];
            if (workbook.TryGetWorksheet(sheetName, out _))
                throw new FlowRelationsSaveException($"Sheet \"{sheetName}\" already exists but is not read as the sheet of struct \"{type.Name}\". Rename it in Excel, then try again.");
            var columns = StructNesting.FlattenLeaves(type, types)
                .GroupBy(leaf => leaf.Path, StringComparer.OrdinalIgnoreCase).Select(g => g.First())
                .Select(leaf => new StructColumn(leaf.Path, leaf.Signal)).ToList();
            // New struct sheets go just before IOMapping, after the ones already there.
            var position = workbook.TryGetWorksheet(WorkbookFormat.IOMappingSheet, out var ioMapping) ? ioMapping.Position : 0;
            var sheet = position > 0 ? workbook.AddWorksheet(sheetName, position) : workbook.AddWorksheet(sheetName);
            WriteStructSheet(sheet, new StructSheet(type.Name, sheetName, columns, Array.Empty<WorkbookVariable>()), noMarks);
            structSheets.Add((type.Name, sheetName));
            added++;
        }

        if (added > 0)
        {
            RefreshMarks(workbook, structSheets.Select(s => s.Sheet).ToList());
            RefreshStructView(workbook, model, structSheets);
        }
        return added;
    }

    /// <summary>Last column with a header on a struct sheet (2 when it has no signal column).</summary>
    private static int LastHeaderColumn(IXLWorksheet sheet) =>
        Math.Max(WorkbookFormat.StructSheetHeaders.Count, sheet.Row(1).LastCellUsed()?.Address.ColumnNumber ?? 0);

    /// <summary>
    /// Writes the red marks of Variables, IOMapping and every struct sheet again, so the duplicate checks cover the
    /// sheets and columns as they are now. Only the app's own marks are replaced (they are the COUNTIF formulas).
    /// </summary>
    private static void RefreshMarks(XLWorkbook workbook, IReadOnlyList<string> structSheetNames)
    {
        var structSheets = workbook.Worksheets
            .Where(sheet => structSheetNames.Contains(sheet.Name, StringComparer.OrdinalIgnoreCase))
            .ToList();
        var checks = new CrossChecks(structSheets.Select(sheet => (sheet.Name, LastHeaderColumn(sheet))).ToList());
        foreach (var sheet in structSheets)
        {
            RemoveMarks(sheet);
            MarkStructSheet(sheet, LastHeaderColumn(sheet), checks);
        }
        if (workbook.TryGetWorksheet(WorkbookFormat.VariablesSheet, out var variables))
        {
            RemoveMarks(variables);
            MarkVariables(variables, checks);
        }
        if (workbook.TryGetWorksheet(WorkbookFormat.IOMappingSheet, out var ioMapping))
        {
            RemoveMarks(ioMapping);
            MarkIOMapping(ioMapping, checks);
        }
    }

    private static void RemoveMarks(IXLWorksheet sheet) =>
        sheet.ConditionalFormats.Remove(format => format.ConditionalFormatType == XLConditionalFormatType.Expression
            && format.Values.Values.Any(formula => formula.Value is { } text && text.Contains("COUNTIF", StringComparison.OrdinalIgnoreCase)));

    /// <summary>StructView is generated and read-only: write it again so its struct tree and sheet list are current.</summary>
    private static void RefreshStructView(XLWorkbook workbook, VariableWorkbook model, IReadOnlyList<(string Struct, string Sheet)> structSheets)
    {
        if (!workbook.TryGetWorksheet(WorkbookFormat.StructViewSheet, out var old)) return;
        var position = old.Position;
        var visibility = old.Visibility;
        var active = old.TabActive;
        var selected = old.TabSelected;
        old.Delete();
        var sheet = workbook.AddWorksheet(WorkbookFormat.StructViewSheet, position);
        sheet.Visibility = visibility;
        sheet.TabSelected = selected;
        if (active) sheet.SetTabActive();
        var byName = model.Structs
            .GroupBy(s => s.Name, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);
        // Same order as an export: StructData order, then sheets of types StructData lacks.
        int Order(string type)
        {
            for (var i = 0; i < model.Structs.Count; i++)
                if (string.Equals(model.Structs[i].Name, type, StringComparison.OrdinalIgnoreCase)) return i;
            return int.MaxValue;
        }
        var ordered = structSheets
            .OrderBy(s => Order(s.Struct))
            .Select(s => new StructSheet(s.Struct, s.Sheet, Array.Empty<StructColumn>(),
                model.Variables.Where(v => v.IsStruct && string.Equals(v.DataType, s.Struct, StringComparison.OrdinalIgnoreCase)).ToList()))
            .ToList();
        WriteStructView(sheet, model.Structs, byName, ordered);
    }
}
