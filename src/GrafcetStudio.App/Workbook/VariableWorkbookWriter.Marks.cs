using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using ClosedXML.Excel;
using DocumentFormat.OpenXml;
using DocumentFormat.OpenXml.Packaging;
using DocumentFormat.OpenXml.Spreadsheet;

namespace GrafcetStudio.App.Workbook;

// Refreshing the red "duplicate" marks of a file the app rewrites (Variables, IOMapping, the struct sheets).
//
// Older exports compared across sheets ("COUNTIF(Cylinder!...)+COUNTIF(IOMapping!...)"). Excel stores a rule that
// refers to another sheet in the worksheet's x14 extension, not with the other rules, and ClosedXML neither reads
// nor drops that extension: RemoveMarks never saw those rules, every rewrite added one more copy, and files ended
// up with three copies of rules that each counted hundreds of thousands of cells. The marks now stay in their own
// sheet; the copies already in a file are taken out of the saved bytes (RemoveExtensionMarks).
public static partial class VariableWorkbookWriter
{
    /// <summary>Namespace of the x14 conditional formats Excel writes in a worksheet's extension list.</summary>
    private const string X14Namespace = "http://schemas.microsoft.com/office/spreadsheetml/2009/9/main";

    /// <summary>
    /// Writes the red marks of Variables, IOMapping and every struct sheet again, for the sheets and columns as they
    /// are now. Returns the sheets refreshed, or none when the workbook cannot be read (its struct sheets are unknown).
    /// </summary>
    internal static IReadOnlyList<string> RefreshMarks(XLWorkbook workbook)
    {
        var model = VariableWorkbookReader.Read(workbook).Workbook;
        return model is null ? Array.Empty<string>() : RefreshMarks(workbook, model.StructSheets.Select(s => s.Sheet).ToList());
    }

    /// <summary>
    /// <see cref="RefreshMarks(XLWorkbook)"/> with the struct sheets given. Only the app's own marks are replaced
    /// (they are the COUNTIF formulas). Returns the names of the sheets refreshed.
    /// </summary>
    private static IReadOnlyList<string> RefreshMarks(XLWorkbook workbook, IReadOnlyList<string> structSheetNames)
    {
        var refreshed = new List<string>();
        foreach (var sheet in workbook.Worksheets.Where(sheet => structSheetNames.Contains(sheet.Name, StringComparer.OrdinalIgnoreCase)))
        {
            RemoveMarks(sheet);
            MarkStructSheet(sheet, LastHeaderColumn(sheet));
            refreshed.Add(sheet.Name);
        }
        if (workbook.TryGetWorksheet(WorkbookFormat.VariablesSheet, out var variables))
        {
            RemoveMarks(variables);
            MarkVariables(variables);
            refreshed.Add(variables.Name);
        }
        if (workbook.TryGetWorksheet(WorkbookFormat.IOMappingSheet, out var ioMapping))
        {
            RemoveMarks(ioMapping);
            MarkIOMapping(ioMapping);
            refreshed.Add(ioMapping.Name);
        }
        return refreshed;
    }

    private static void RemoveMarks(IXLWorksheet sheet) =>
        sheet.ConditionalFormats.Remove(format => format.ConditionalFormatType == XLConditionalFormatType.Expression
            && format.Values.Values.Any(formula => formula.Value is { } text && IsMarkFormula(text)));

    private static bool IsMarkFormula(string formula) => formula.Contains("COUNTIF", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Takes the app's marks (COUNTIF expression rules) out of the x14 extension of <paramref name="sheetNames"/> in
    /// a saved workbook, where ClosedXML cannot reach them. Other rules and other sheets are left as they are.
    /// </summary>
    /// <returns>The workbook bytes, changed or not.</returns>
    internal static byte[] RemoveExtensionMarks(byte[] xlsx, IReadOnlyCollection<string> sheetNames)
    {
        if (sheetNames.Count == 0) return xlsx;
        using var stream = new MemoryStream();
        stream.Write(xlsx);
        var changed = false;
        using (var document = SpreadsheetDocument.Open(stream, isEditable: true))
        {
            var workbookPart = document.WorkbookPart;
            var sheets = workbookPart?.Workbook.Sheets?.Elements<Sheet>() ?? Enumerable.Empty<Sheet>();
            foreach (var sheet in sheets)
            {
                if (sheet.Name?.Value is not { } name || !sheetNames.Contains(name, StringComparer.OrdinalIgnoreCase)) continue;
                if (sheet.Id?.Value is not { } id || workbookPart!.GetPartById(id) is not WorksheetPart part) continue;
                var worksheet = part.Worksheet;
                var marks = worksheet.Descendants()
                    .Where(e => e.LocalName == "cfRule" && e.NamespaceUri == X14Namespace
                        && e.GetAttributes().Any(a => a.LocalName == "type" && a.Value == "expression")
                        && e.Elements().Any(f => f.LocalName == "f" && IsMarkFormula(f.InnerText)))
                    .ToList();
                if (marks.Count == 0) continue;
                foreach (var mark in marks)
                {
                    var format = mark.Parent;
                    mark.Remove();
                    // A conditionalFormatting left without rules goes too, then any container left empty.
                    if (format is not null && !format.Elements().Any(e => e.LocalName == "cfRule")) RemoveUpToExtension(format);
                }
                worksheet.Save();
                changed = true;
            }
        }
        return changed ? stream.ToArray() : xlsx;
    }

    /// <summary>Removes <paramref name="element"/>, then each parent up to the extension list that it left empty.</summary>
    private static void RemoveUpToExtension(OpenXmlElement element)
    {
        while (true)
        {
            var parent = element.Parent;
            element.Remove();
            if (parent is null || parent.HasChildren) return;
            if (parent is WorksheetExtensionList list)
            {
                list.Remove();
                return;
            }
            element = parent;
        }
    }
}
