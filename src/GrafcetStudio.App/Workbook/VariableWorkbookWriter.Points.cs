using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using ClosedXML.Excel;

namespace GrafcetStudio.App.Workbook;

// "Thêm điểm vào Excel" of the monitoring designer: the Points sheet is only made when the user asks for it.
public static partial class VariableWorkbookWriter
{
    private static readonly JsonSerializerOptions PointOptions = new() { PropertyNameCaseInsensitive = true };

    /// <param name="json">[{ variable, pointNo, constant, unit }] from the web side.</param>
    public static List<WorkbookPoint> ParsePoints(string json) =>
        (string.IsNullOrWhiteSpace(json) ? null : JsonSerializer.Deserialize<List<WorkbookPoint>>(json, PointOptions))?
            .Where(p => p is not null && !string.IsNullOrWhiteSpace(p.Variable))
            .Select(p => p with { Name = p.Name ?? string.Empty, Unit = p.Unit ?? string.Empty }).ToList() ?? new List<WorkbookPoint>();

    /// <summary>Adds <paramref name="points"/> to the Points sheet, with the same checks as the Sync writes: file unchanged, not locked, backup first.</summary>
    /// <returns>Path of the backup, or empty when none was made.</returns>
    public static string AddPoints(string path, IReadOnlyCollection<WorkbookPoint> points, string expectedHash, DateTime now)
    {
        var bytes = VariableWorkbookFile.ReadBytes(path);
        if (expectedHash.Length > 0 && !string.Equals(VariableWorkbookFile.Hash(bytes), expectedHash, StringComparison.OrdinalIgnoreCase))
            throw new FlowRelationsSaveException("The workbook was changed after the last sync. Sync from Excel first, then add the points.");
        return FlowRelationsWriter.Rewrite(path, bytes, now, workbook =>
            {
                if (AddPoints(workbook, points) == 0) throw new FlowRelationsSaveException("These points are already on the Points sheet.");
            },
            $"\"{Path.GetFileName(path)}\" is open in Excel, which locks it. Close it in Excel (save your changes there first), then try again.");
    }

    /// <summary>
    /// Appends the points the sheet does not have yet, Position left empty for the user; makes the sheet when there is none.
    /// PointNo is the constant's name when the workbook declares it with that number, else the number.
    /// </summary>
    /// <returns>How many rows were added.</returns>
    public static int AddPoints(XLWorkbook workbook, IReadOnlyCollection<WorkbookPoint> points)
    {
        var model = VariableWorkbookReader.Read(workbook).Workbook ?? throw new FlowRelationsSaveException("The workbook cannot be read. Sync from Excel to see why.");
        var missing = points.Where(p => !model.Points.Any(old => old.PointNo == p.PointNo && string.Equals(old.Variable, p.Variable, StringComparison.OrdinalIgnoreCase))).ToList();
        if (missing.Count == 0) return 0;

        if (!workbook.TryGetWorksheet(WorkbookFormat.PointsSheet, out var sheet))
        {
            sheet = workbook.TryGetWorksheet(WorkbookFormat.ConstantsSheet, out var constants)
                ? workbook.AddWorksheet(WorkbookFormat.PointsSheet, constants.Position)
                : workbook.AddWorksheet(WorkbookFormat.PointsSheet);
            PointsHeader(sheet);
        }
        else if (WorkbookFormat.PointsHeaders.Where((header, i) => !string.Equals(VariableWorkbookReader.CellText(sheet.Cell(1, i + 1)), header, StringComparison.OrdinalIgnoreCase)).Any())
            throw new FlowRelationsSaveException("Sheet \"Points\" must have these columns in row 1: " + string.Join(", ", WorkbookFormat.PointsHeaders) + ".");

        var row = (sheet.LastRowUsed()?.RowNumber() ?? 1) + 1;
        foreach (var point in missing)
        {
            var known = model.Constants.Any(c => string.Equals(c.Name, point.Constant, StringComparison.OrdinalIgnoreCase)
                && c.Value == point.PointNo.ToString(System.Globalization.CultureInfo.InvariantCulture));
            WritePoint(sheet, row++, known ? point : point with { Constant = null });
        }
        BorderDataRows(sheet);
        return missing.Count;
    }
}
