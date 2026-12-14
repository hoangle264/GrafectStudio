using System;
using System.IO;
using System.Linq;
using System.Text.Json;
using ClosedXML.Excel;
using DocumentFormat.OpenXml.Packaging;
using DocumentFormat.OpenXml.Spreadsheet;
using GrafcetStudio.App.Workbook;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>Sync's "Add to Excel" for struct sheets: a sheet for a new struct, missing signal columns on an existing one.</summary>
public class StructSheetAddTests
{
    private static readonly string TemplatePath = Path.Combine(FindRepoRoot(), "docs", "samples", "excel", "GrafcetStudio_Variables_Template.xlsx");

    private static string FindRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "GrafectStudio.sln"))) dir = dir.Parent;
        return dir?.FullName ?? throw new InvalidOperationException("Repository root (GrafectStudio.sln) not found.");
    }

    private static string Json(object value) => JsonSerializer.Serialize(value);

    private static XLWorkbook Reopen(XLWorkbook workbook)
    {
        var stream = new MemoryStream();
        workbook.SaveAs(stream);
        workbook.Dispose();
        stream.Position = 0;
        return new XLWorkbook(stream);
    }

    /// <summary>
    /// The template as exported, then edited in "Excel": a new struct Conveyor in StructData (no sheet), signal Alarm
    /// added to CylUnit (no column), and a notes sheet of the user's own. Saved and opened again, like a real file.
    /// </summary>
    private static XLWorkbook EditedFile()
    {
        var workbook = VariableWorkbookWriter.Build(VariableWorkbookReader.Read(TemplatePath).Workbook!);
        var structData = workbook.Worksheet("StructData");
        var next = structData.LastRowUsed()!.RowNumber() + 1;
        foreach (var (structName, signal, type, varType, comment) in new[]
                 {
                     ("Conveyor", "Run", "Bool", "Output", "Motor on"),
                     ("Conveyor", "Fwd", "Bool", "Input", ""),
                     ("Conveyor", "Speed", "Int", "Var", "mm/s"),
                     ("CylUnit", "Alarm", "Bool", "Var", "Timeout")
                 })
        {
            structData.Cell(next, 1).Value = structName;
            structData.Cell(next, 2).Value = signal;
            structData.Cell(next, 3).Value = type;
            structData.Cell(next, 4).Value = varType;
            structData.Cell(next, 5).Value = comment;
            next++;
        }
        workbook.AddWorksheet("Notes").Cell(1, 1).Value = "ghi chú của tôi";
        return Reopen(workbook);
    }

    [Fact]
    public void Reader_ReportsStructsWithoutSheetAndSheetsMissingColumns()
    {
        using var workbook = EditedFile();

        var model = VariableWorkbookReader.Read(workbook).Workbook!;

        Assert.Equal(new[] { "Conveyor" }, model.StructsWithoutSheet.Where(s => s == "Conveyor"));
        Assert.DoesNotContain("Valve", model.StructsWithoutSheet);   // only nested in CylUnit
        Assert.DoesNotContain("CylUnit", model.StructsWithoutSheet); // has its sheet
        Assert.Equal(new[] { "Alarm" }, model.StructSheets.Single(s => s.Struct == "CylUnit").MissingColumns);
        // Gripper nests CylUnit, so the new signal is missing there too.
        Assert.Equal(new[] { "Cyl.Alarm" }, model.StructSheets.Single(s => s.Struct == "Gripper").MissingColumns);
        Assert.Empty(model.StructSheets.Single(s => s.Struct == "Motor").MissingColumns);
        Assert.DoesNotContain(model.StructSheets, s => s.Sheet == "Notes");
    }

    [Fact]
    public void Reader_OffersASheetForANestedStructThatAVariablesRowUses()
    {
        using var workbook = EditedFile();
        var variables = workbook.Worksheet("Variables");
        var row = variables.LastRowUsed()!.RowNumber() + 1;
        variables.Cell(row, 1).Value = "V_Spare";
        variables.Cell(row, 2).Value = "Valve";

        var model = VariableWorkbookReader.Read(workbook).Workbook!;

        Assert.Contains("Valve", model.StructsWithoutSheet);
    }

    [Fact]
    public void AddStructSheets_WritesTheSheetAndColumns_AndKeepsEverythingElse()
    {
        using var edited = EditedFile();
        var before = VariableWorkbookReader.Read(edited).Workbook!;

        var added = VariableWorkbookWriter.AddStructSheets(edited, new[] { "conveyor", "CylUnit", "Gripper" });
        Assert.Equal(3, added);
        using var workbook = Reopen(edited);

        // New sheet: named after the struct, just before IOMapping, Label / Comment then one column per signal.
        var names = workbook.Worksheets.Select(s => s.Name).ToList();
        Assert.Equal(names.IndexOf("IOMapping") - 1, names.IndexOf("Conveyor"));
        var conveyor = workbook.Worksheet("Conveyor");
        Assert.Equal(new[] { "Label", "Comment", "Run", "Fwd", "Speed" }, conveyor.Row(1).CellsUsed().Select(c => c.GetString()));
        Assert.Contains("Int - mm/s", conveyor.Cell(1, 5).GetComment().Text);
        Assert.Equal(XLColor.FromHtml("#7030A0"), conveyor.TabColor);

        // Existing sheet: the missing column goes after the last one; rows are untouched.
        var cyl = workbook.Worksheet("CylUnit");
        Assert.Equal(new[] { "Label", "Comment", "Valve.CoilA", "Valve.CoilB", "Limit.LSH", "Limit.LSL", "Lock", "Alarm" },
            cyl.Row(1).CellsUsed().Select(c => c.GetString()));
        Assert.Equal("CY_Lift", cyl.Cell(3, 1).GetString());
        Assert.Equal("MR112", cyl.Cell(3, 3).GetString());

        // The user's own sheet stays.
        Assert.Equal("ghi chú của tôi", workbook.Worksheet("Notes").Cell(1, 1).GetString());

        // Duplicate marks now cover the new sheet and the new column, without piling up old copies.
        string Formulas(string sheet) => string.Join(" | ", workbook.Worksheet(sheet).ConditionalFormats.SelectMany(f => f.Values.Values).Select(v => v.Value));
        Assert.Contains("COUNTIF($C$2:$E$", Formulas("Conveyor"));
        Assert.Contains("COUNTIF($C$2:$H$", Formulas("CylUnit"));
        Assert.Contains("COUNTIF($C$2:$J$", Formulas("Gripper"));
        Assert.Equal(2, workbook.Worksheet("CylUnit").ConditionalFormats.Count());
        Assert.Equal(2, workbook.Worksheet("IOMapping").ConditionalFormats.Count());
        Assert.Equal(2, workbook.Worksheet("Variables").ConditionalFormats.Count());

        // StructView lists the new sheet.
        var view = workbook.Worksheet("StructView");
        Assert.Contains("Conveyor", view.Column(6).CellsUsed().Select(c => c.GetString()));

        // Read again: nothing left to add, same variables and structs.
        var after = VariableWorkbookReader.Read(workbook);
        Assert.True(after.Ok, string.Join("\n", after.Issues));
        Assert.DoesNotContain("Conveyor", after.Workbook!.StructsWithoutSheet);
        Assert.All(after.Workbook.StructSheets, s => Assert.Empty(s.MissingColumns));
        Assert.Equal(Json(before.Structs), Json(after.Workbook.Structs));
        Assert.Equal(Json(before.Variables.Select(v => (v.Label, v.DataType, v.Address))), Json(after.Workbook.Variables.Select(v => (v.Label, v.DataType, v.Address))));
        Assert.Contains(after.Workbook.StructSheets, s => s.Struct == "Conveyor" && s.Sheet == "Conveyor");
    }

    /// <summary>
    /// Excel saves a rule that refers to another sheet in the worksheet's x14 extension, which ClosedXML neither
    /// reads nor drops. Older exports had such marks; each rewrite added another copy. Plants them as Excel does.
    /// </summary>
    private static void PlantExtensionRules(string path, string sheetName, params string[] formulas)
    {
        using var document = SpreadsheetDocument.Open(path, isEditable: true);
        var workbookPart = document.WorkbookPart!;
        var sheet = workbookPart.Workbook.Sheets!.Elements<Sheet>().Single(s => s.Name == sheetName);
        var worksheet = ((WorksheetPart)workbookPart.GetPartById(sheet.Id!)).Worksheet;
        var rules = string.Concat(formulas.Select((formula, i) =>
            "<x14:conditionalFormatting xmlns:xm=\"http://schemas.microsoft.com/office/excel/2006/main\">"
            + $"<x14:cfRule type=\"expression\" priority=\"{i + 1}\" id=\"{{{Guid.NewGuid().ToString().ToUpperInvariant()}}}\">"
            + $"<xm:f>{System.Security.SecurityElement.Escape(formula)}</xm:f><x14:dxf /></x14:cfRule><xm:sqref>A2:A3000</xm:sqref>"
            + "</x14:conditionalFormatting>"));
        worksheet.Append(new WorksheetExtensionList(
            "<x:extLst xmlns:x=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">"
            + "<x:ext uri=\"{78C0D931-6437-407d-A8EE-F0AAD7539E65}\" xmlns:x14=\"http://schemas.microsoft.com/office/spreadsheetml/2009/9/main\">"
            + "<x14:conditionalFormattings>" + rules + "</x14:conditionalFormattings></x:ext></x:extLst>"));
        worksheet.Save();
    }

    private static string SheetXml(string path, string sheetName)
    {
        using var document = SpreadsheetDocument.Open(path, isEditable: false);
        var workbookPart = document.WorkbookPart!;
        var sheet = workbookPart.Workbook.Sheets!.Elements<Sheet>().Single(s => s.Name == sheetName);
        return ((WorksheetPart)workbookPart.GetPartById(sheet.Id!)).Worksheet.OuterXml;
    }

    [Fact]
    public void Rewrite_RemovesOldCrossSheetMarks_ClosedXmlCannotSee_AndKeepsOtherRules()
    {
        var dir = Path.Combine(Path.GetTempPath(), "gs-struct-marks-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try
        {
            var path = Path.Combine(dir, "Line_Variables.xlsx");
            using (var workbook = EditedFile()) workbook.SaveAs(path);
            const string userRule = "Notes!$A$1=\"stop\"";
            // Three copies of an old mark, as the real file had, and a rule of the user's own.
            PlantExtensionRules(path, "Variables",
                "AND($A2<>\"\",COUNTIF($A$2:$A$3000,$A2)+COUNTIF(CylUnit!$A$2:$A$3000,$A2)>1)",
                "AND($A2<>\"\",COUNTIF($A$2:$A$3000,$A2)+COUNTIF(CylUnit!$A$2:$A$3000,$A2)>1)",
                "AND($A2<>\"\",COUNTIF(StructData!$A$2:$A$3000,$A2)>0)",
                userRule);
            PlantExtensionRules(path, "CylUnit", "AND(C2<>\"\",COUNTIF(IOMapping!$B$2:$B$3000,C2)>1)");
            // ClosedXML sees only the two marks of the export, not the planted one.
            using (var before = new XLWorkbook(path)) Assert.Equal(2, before.Worksheet("CylUnit").ConditionalFormats.Count());

            // Two rewrites in a row: nothing piles up.
            VariableWorkbookWriter.AddStructSheets(path, new[] { "CylUnit" }, string.Empty, new DateTime(2026, 12, 14, 9, 0, 0));
            VariableWorkbookWriter.AddStructSheets(path, new[] { "Conveyor" }, string.Empty, new DateTime(2026, 12, 14, 9, 1, 0));

            var variables = SheetXml(path, "Variables");
            Assert.DoesNotContain("CylUnit!", variables);
            Assert.DoesNotContain("StructData!", variables);
            Assert.Contains("Notes!$A$1", variables);
            Assert.DoesNotContain("x14:", SheetXml(path, "CylUnit"));
            using var after = new XLWorkbook(path);
            Assert.Equal(2, after.Worksheet("Variables").ConditionalFormats.Count());
            Assert.Equal(2, after.Worksheet("CylUnit").ConditionalFormats.Count());
            var read = VariableWorkbookReader.Read(path);
            Assert.True(read.Ok, string.Join("\n", read.Issues));
        }
        finally
        {
            Directory.Delete(dir, true);
        }
    }

    [Fact]
    public void AddStructSheets_AddsOnlyWhatWasPicked()
    {
        using var workbook = EditedFile();

        Assert.Equal(1, VariableWorkbookWriter.AddStructSheets(workbook, new[] { "CylUnit" }));
        Assert.False(workbook.TryGetWorksheet("Conveyor", out _));
        Assert.Equal(0, VariableWorkbookWriter.AddStructSheets(workbook, new[] { "Motor", "Valve", "Nope" }));
    }

    [Fact]
    public void AddStructSheets_OnFile_RefusesAChangedFile_ThenWritesWithABackup()
    {
        var dir = Path.Combine(Path.GetTempPath(), "gs-struct-sheets-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try
        {
            var path = Path.Combine(dir, "Line_Variables.xlsx");
            using (var workbook = EditedFile()) workbook.SaveAs(path);
            var hash = VariableWorkbookFile.Hash(File.ReadAllBytes(path));

            var refused = Assert.Throws<FlowRelationsSaveException>(() =>
                VariableWorkbookWriter.AddStructSheets(path, new[] { "Conveyor" }, "deadbeef", new DateTime(2026, 12, 9, 10, 0, 0)));
            Assert.Contains("changed", refused.Message);

            var backup = VariableWorkbookWriter.AddStructSheets(path, new[] { "Conveyor" }, hash, new DateTime(2026, 12, 9, 10, 0, 0));

            Assert.True(File.Exists(backup));
            var read = VariableWorkbookReader.Read(path);
            Assert.True(read.Ok, string.Join("\n", read.Issues));
            Assert.Contains(read.Workbook!.StructSheets, s => s.Struct == "Conveyor");
        }
        finally
        {
            Directory.Delete(dir, true);
        }
    }
}
