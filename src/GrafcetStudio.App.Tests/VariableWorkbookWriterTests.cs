using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using ClosedXML.Excel;
using GrafcetStudio.App.Workbook;
using Xunit;

namespace GrafcetStudio.App.Tests;

public class VariableWorkbookWriterTests
{
    private static readonly string TemplatePath = Path.Combine(FindRepoRoot(), "docs", "samples", "excel", "GrafcetStudio_Variables_Template.xlsx");

    private static string FindRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "GrafectStudio.sln"))) dir = dir.Parent;
        return dir?.FullName ?? throw new InvalidOperationException("Repository root (GrafectStudio.sln) not found.");
    }

    private static VariableWorkbook Template() => VariableWorkbookReader.Read(TemplatePath).Workbook!;

    /// <summary>Writes the model the way the app does (to a file stream) and reads it back.</summary>
    private static VariableWorkbookReadResult RoundTrip(VariableWorkbook model)
    {
        using var stream = new MemoryStream();
        using (var workbook = VariableWorkbookWriter.Build(model)) workbook.SaveAs(stream);
        stream.Position = 0;
        return VariableWorkbookReader.Read(stream);
    }

    private static string Json(object value) => JsonSerializer.Serialize(value);

    [Fact]
    public void WrittenWorkbook_ReadsBackToTheSameModel()
    {
        var model = Template();

        var back = RoundTrip(model);

        Assert.True(back.Ok, string.Join("\n", back.Issues));
        Assert.Equal(Json(model.Structs), Json(back.Workbook!.Structs));
        Assert.Equal(Json(model.Variables), Json(back.Workbook.Variables));
        Assert.Equal(Json(model.PhysicalIOs), Json(back.Workbook.PhysicalIOs));
        Assert.Equal(model.Meta.Platform, back.Workbook.Meta.Platform);
        Assert.Equal(model.Meta.ProjectName, back.Workbook.Meta.ProjectName);
    }

    private static readonly WorkbookPoint[] SomePoints =
    {
        new("CY_Lift", 1, "Chờ", 0, "mm", 2), new("CY_Lift", 2, "Gắp", 120.5, "mm", 3), new("CY_Lift", 3, "Dự phòng", null, "", 4)
    };

    [Fact]
    public void Points_AreWrittenAndReadBack_AndParsedFromTheWebModel()
    {
        var model = Template() with { Points = SomePoints };

        var back = RoundTrip(model);
        Assert.True(back.Ok, string.Join("\n", back.Issues));
        Assert.Equal(Json(SomePoints), Json(back.Workbook!.Points));
        Assert.Empty(RoundTrip(Template()).Workbook!.Points);

        var parsed = VariableWorkbookMessage.ParseModel("{\"points\":[{\"variable\":\"SV1\",\"pointNo\":2,\"position\":90}]}");
        Assert.Equal(new WorkbookPoint("SV1", 2, "", 90, "", 0), Assert.Single(parsed.Points));
    }

    [Fact]
    public void Points_NoEmptySheetIsMade_AndOneAddedByHandIsReadAndKept()
    {
        using var workbook = VariableWorkbookWriter.Build(Template());
        Assert.False(workbook.TryGetWorksheet("Points", out _));

        workbook.AddWorksheet("Points").Cell(1, 1).InsertData(new[] { new[] { "Variable", "PointNo", "Name", "Position", "Unit" }, new[] { "CY_Lift", "2", "Gắp", "150", "mm" } });
        using var again = VariableWorkbookWriter.Build(Template(), workbook);

        Assert.Equal(new WorkbookPoint("CY_Lift", 2, "Gắp", 150, "mm", 2), Assert.Single(VariableWorkbookReader.Read(again).Workbook!.Points));
    }

    [Fact]
    public void AddPoints_MakesTheSheet_ThenOnlyAddsWhatIsMissing()
    {
        var asked = VariableWorkbookWriter.ParsePoints("[{\"variable\":\"CY_Lift\",\"pointNo\":2,\"constant\":\"P_GAP\",\"unit\":\"mm\"},{\"variable\":\"CY_Lift\",\"pointNo\":5,\"constant\":\"P_NONE\",\"unit\":\"mm\"},null]");
        using var workbook = VariableWorkbookWriter.Build(Template() with { Constants = SomeConstants });

        Assert.Equal(2, VariableWorkbookWriter.AddPoints(workbook, asked));
        workbook.Worksheet("Points").Cell(2, 4).SetValue(150);
        Assert.Equal(1, VariableWorkbookWriter.AddPoints(workbook, asked.Append(new WorkbookPoint("cy_lift", 7, "", null, "mm", 0)).ToList()));
        Assert.Equal(0, VariableWorkbookWriter.AddPoints(workbook, asked));

        Assert.Equal(new[] { new WorkbookPoint("CY_Lift", 2, "", 150, "mm", 2, "P_GAP"), new("CY_Lift", 5, "", null, "mm", 3), new("CY_Lift", 7, "", null, "mm", 4) },
            VariableWorkbookReader.Read(workbook).Workbook!.Points);
        Assert.Equal(workbook.Worksheet("Constants").Position - 1, workbook.Worksheet("Points").Position);

        workbook.Worksheet("Points").Cell(1, 2).SetValue("No");
        Assert.Contains("PointNo", Assert.Throws<FlowRelationsSaveException>(() => VariableWorkbookWriter.AddPoints(workbook, asked)).Message);
    }

    [Fact]
    public void AddPoints_OnFile_RefusesAChangedFile_ThenWritesWithABackup()
    {
        var dir = Path.Combine(Path.GetTempPath(), "gs-points-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try
        {
            var path = Path.Combine(dir, "Line_Variables.xlsx");
            VariableWorkbookWriter.Write(Template(), path);
            var points = new[] { new WorkbookPoint("CY_Lift", 1, "", null, "mm", 0) };

            Assert.Contains("changed", Assert.Throws<FlowRelationsSaveException>(() => VariableWorkbookWriter.AddPoints(path, points, "deadbeef", DateTime.Now)).Message);
            var backup = VariableWorkbookWriter.AddPoints(path, points, VariableWorkbookFile.Hash(File.ReadAllBytes(path)), DateTime.Now);

            Assert.True(File.Exists(backup));
            var read = VariableWorkbookReader.Read(path);
            Assert.True(read.Ok, string.Join("\n", read.Issues));
            Assert.Equal(1, Assert.Single(read.Workbook!.Points).PointNo);
        }
        finally
        {
            Directory.Delete(dir, true);
        }
    }

    [Fact]
    public void Points_OfTheFileBeingReplacedAreKept()
    {
        using var previous = VariableWorkbookWriter.Build(Template() with { Points = SomePoints });
        previous.Worksheet("Points").Cell(5, 1).SetValue("CY_Lift");
        previous.Worksheet("Points").Cell(5, 2).SetValue(9);

        using var workbook = VariableWorkbookWriter.Build(Template(), previous);

        Assert.Equal(new[] { 1, 2, 3, 9 }, VariableWorkbookReader.Read(workbook).Workbook!.Points.Select(p => p.PointNo));
    }

    [Fact]
    public void Points_BrokenRowsWarnAndNeverStopTheRead()
    {
        using var workbook = VariableWorkbookWriter.Build(Template() with { Points = SomePoints });
        var sheet = workbook.Worksheet("Points");
        void Row(int row, params string[] cells) { for (var i = 0; i < cells.Length; i++) sheet.Cell(row, i + 1).SetValue(cells[i]); }
        Row(5, "", "1");
        Row(6, "CY_Lift", "1,5");
        Row(7, "cy_lift", "2", "again");
        Row(8, "NoSuch", "1", "x", "12,5", "deg");
        Row(9, "CY_Lift", "4", "y", "abc");

        var result = VariableWorkbookReader.Read(workbook);

        Assert.True(result.Ok);
        Assert.Equal(new[] { 5, 6, 7, 8, 9 }, result.Issues.Where(i => i.Sheet == "Points").Select(i => i.Row));
        Assert.Equal(new[] { "CY_Lift 1 0", "CY_Lift 2 120.5", "CY_Lift 3 ", "NoSuch 1 12.5", "CY_Lift 4 " },
            result.Workbook!.Points.Select(p => FormattableString.Invariant($"{p.Variable} {p.PointNo} {p.Position}")));

        sheet.Cell(1, 2).SetValue("No");
        result = VariableWorkbookReader.Read(workbook);
        Assert.True(result.Ok);
        Assert.Empty(result.Workbook!.Points);
        Assert.Contains(result.Issues, i => i.Sheet == "Points" && i.Row == 1);
    }

    [Fact]
    public void Points_AStructOfThatNameInAnOlderFileKeepsItsVariables()
    {
        using var workbook = VariableWorkbookWriter.Build(Template());
        workbook.Worksheet("StructData").Cell(workbook.Worksheet("StructData").LastRowUsed()!.RowNumber() + 1, 1).InsertData(new[] { new[] { "Points", "P1", "Real", "Var" } });
        workbook.AddWorksheet("Points").Cell(1, 1).InsertData(new[] { new[] { "Label", "Comment", "P1" }, new[] { "Table1", "", "DM500" } });

        var result = VariableWorkbookReader.Read(workbook);

        Assert.True(result.Ok, string.Join("\n", result.Issues));
        Assert.Equal("DM500", result.Workbook!.Variables.Single(v => v.Label == "Table1").SignalAddresses["P1"]);
        Assert.Empty(result.Workbook.Points);
    }

    [Fact]
    public void AddConstants_MakesTheSheet_ThenOnlyAddsWhatIsMissing()
    {
        using var workbook = VariableWorkbookWriter.Build(Template());
        workbook.Worksheet("Constants").Delete();
        var asked = VariableWorkbookWriter.ParseConstantNames("[\"P_GAP\",\" C_MAX \",\"p_gap\",null,\"\",\"CY_Lift\",\"X.Y\",\"12\"]");

        // A repeated name, a variable, and names the sheet cannot hold are left out.
        Assert.True(VariableWorkbookReader.Read(workbook).Workbook!.NoConstantsSheet);
        Assert.Equal(3, VariableWorkbookWriter.AddConstants(workbook, asked)); // the sheet and two names
        var sheet = workbook.Worksheet("Constants");
        Assert.Equal(workbook.Worksheet("_Lists").Position - 1, sheet.Position);
        Assert.Single(sheet.ConditionalFormats);
        sheet.Cell(2, 2).SetValue(5);
        sheet.Cell(2, 3).SetValue("Điểm gắp");

        Assert.Equal(1, VariableWorkbookWriter.AddConstants(workbook, asked.Append("R_X").ToList()));
        Assert.Equal(0, VariableWorkbookWriter.AddConstants(workbook, asked));
        Assert.False(VariableWorkbookReader.Read(workbook).Workbook!.NoConstantsSheet);
        Assert.Equal(new WorkbookConstant[] { new("P_GAP", "5", "Điểm gắp", 2), new("C_MAX", "", "", 3), new("R_X", "", "", 4) },
            VariableWorkbookReader.Read(workbook).Workbook!.Constants);

        sheet.Cell(1, 2).SetValue("No");
        Assert.Contains("Value", Assert.Throws<FlowRelationsSaveException>(() => VariableWorkbookWriter.AddConstants(workbook, new[] { "NEW" })).Message);
    }

    [Fact]
    public void AddConstants_WithoutNames_MakesTheSheet_AlsoOverABlankOneMadeByHand()
    {
        using var workbook = VariableWorkbookWriter.Build(Template());
        workbook.Worksheet("Constants").Delete();
        workbook.AddWorksheet("Constants");
        Assert.True(VariableWorkbookReader.Read(workbook).Workbook!.NoConstantsSheet);

        Assert.Equal(1, VariableWorkbookWriter.AddConstants(workbook, Array.Empty<string>()));
        Assert.Equal(0, VariableWorkbookWriter.AddConstants(workbook, Array.Empty<string>()));
        Assert.DoesNotContain(VariableWorkbookReader.Read(workbook).Issues, i => i.Sheet == "Constants");
        Assert.Equal(1, VariableWorkbookWriter.AddConstants(workbook, new[] { "P_GAP" }));
        Assert.Equal(new WorkbookConstant("P_GAP", "", "", 2), Assert.Single(VariableWorkbookReader.Read(workbook).Workbook!.Constants));
    }

    [Fact]
    public void AddConstants_OnFile_RefusesAChangedOrLockedFile_ThenWritesWithABackup()
    {
        var dir = Path.Combine(Path.GetTempPath(), "gs-constants-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try
        {
            var path = Path.Combine(dir, "Line_Variables.xlsx");
            VariableWorkbookWriter.Write(Template(), path);
            var names = new[] { "P_GAP" };
            var before = File.ReadAllBytes(path);
            var hash = VariableWorkbookFile.Hash(before);

            Assert.Contains("changed", Assert.Throws<FlowRelationsSaveException>(() => VariableWorkbookWriter.AddConstants(path, names, "deadbeef", DateTime.Now)).Message);
            using (new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                Assert.Contains("open in Excel", Assert.Throws<FlowRelationsSaveException>(() => VariableWorkbookWriter.AddConstants(path, names, hash, DateTime.Now)).Message);
            Assert.Equal(before, File.ReadAllBytes(path));

            var backup = VariableWorkbookWriter.AddConstants(path, names, hash, DateTime.Now);
            Assert.Equal(before, File.ReadAllBytes(backup));
            var read = VariableWorkbookReader.Read(path);
            Assert.True(read.Ok, string.Join("\n", read.Issues));
            Assert.Equal("P_GAP", Assert.Single(read.Workbook!.Constants).Name);
            Assert.Contains("already", Assert.Throws<FlowRelationsSaveException>(() =>
                VariableWorkbookWriter.AddConstants(path, names, VariableWorkbookFile.Hash(File.ReadAllBytes(path)), DateTime.Now)).Message);
        }
        finally
        {
            Directory.Delete(dir, true);
        }
    }

    private static readonly WorkbookConstant[] SomeConstants =
    {
        new("P_GAP", "2", "Điểm gắp", 2), new("C_MAX", "50.5", "", 3), new("T_WAIT", "T#2s", "", 4)
    };

    [Fact]
    public void Constants_AreWrittenAndReadBack_AndParsedFromTheWebModel()
    {
        var back = RoundTrip(Template() with { Constants = SomeConstants });
        Assert.True(back.Ok, string.Join("\n", back.Issues));
        Assert.Equal(SomeConstants, back.Workbook!.Constants);
        Assert.Equal(new[] { 4 }, back.Issues.Where(i => i.Sheet == "Constants").Select(i => i.Row));
        Assert.Empty(RoundTrip(Template()).Workbook!.Constants);

        var parsed = VariableWorkbookMessage.ParseModel("{\"constants\":[{\"name\":\"A\",\"value\":\"1\"}]}");
        Assert.Equal(new WorkbookConstant("A", "1", "", 0), Assert.Single(parsed.Constants));
    }

    [Fact]
    public void Constants_AFileWithoutTheSheetIsRead_AndTheSheetOfTheReplacedFileIsKept()
    {
        using var previous = VariableWorkbookWriter.Build(Template() with { Constants = SomeConstants });
        using var replaced = VariableWorkbookWriter.Build(Template(), previous);
        Assert.Equal(3, VariableWorkbookReader.Read(replaced).Workbook!.Constants.Count);

        previous.Worksheet("Constants").Delete();
        var result = VariableWorkbookReader.Read(previous);
        Assert.True(result.Ok);
        Assert.Empty(result.Workbook!.Constants);
        Assert.DoesNotContain(result.Issues, i => i.Sheet == "Constants");
    }

    [Fact]
    public void Constants_BrokenRowsWarnAndNeverStopTheRead()
    {
        using var workbook = VariableWorkbookWriter.Build(Template() with { Constants = SomeConstants });
        var sheet = workbook.Worksheet("Constants");
        void Row(int row, params string[] cells) { for (var i = 0; i < cells.Length; i++) sheet.Cell(row, i + 1).SetValue(cells[i]); }
        Row(5, "", "1");
        Row(6, "P.GAP", "1");
        Row(7, "p_gap", "9");
        Row(8, "CY_Lift", "1");
        Row(9, "12", "1");
        Row(10, "R_POS", "1,5");
        Row(11, "EMPTY");

        var result = VariableWorkbookReader.Read(workbook);

        Assert.True(result.Ok);
        Assert.Equal(new[] { 4, 5, 6, 7, 8, 9, 11 }, result.Issues.Where(i => i.Sheet == "Constants").Select(i => i.Row));
        Assert.Equal(new[] { "P_GAP=2", "C_MAX=50.5", "T_WAIT=T#2s", "R_POS=1.5", "EMPTY=" }, result.Workbook!.Constants.Select(c => c.Name + "=" + c.Value));

        sheet.Cell(1, 2).SetValue("Val");
        result = VariableWorkbookReader.Read(workbook);
        Assert.True(result.Ok);
        Assert.Empty(result.Workbook!.Constants);
        Assert.Contains(result.Issues, i => i.Sheet == "Constants" && i.Row == 1);
    }

    [Fact]
    public void Points_PointNoCanBeAConstant()
    {
        var points = new[] { new WorkbookPoint("CY_Lift", 2, "", 120, "mm", 2, "P_GAP"), new WorkbookPoint("CY_Lift", 7, "", null, "", 3) };
        using var workbook = VariableWorkbookWriter.Build(Template() with { Points = points, Constants = SomeConstants });
        Assert.Equal(points, VariableWorkbookReader.Read(workbook).Workbook!.Points);

        workbook.Worksheet("Points").Cell(2, 2).SetValue("p_gap");
        workbook.Worksheet("Points").Cell(3, 2).SetValue("C_MAX");
        var result = VariableWorkbookReader.Read(workbook);
        Assert.Equal(points[0], Assert.Single(result.Workbook!.Points));
        Assert.Contains(result.Issues, i => i.Sheet == "Points" && i.Row == 3);
    }

    [Fact]
    public void Constants_AStructOfThatNameInAnOlderFileKeepsItsVariables()
    {
        using var workbook = VariableWorkbookWriter.Build(Template());
        workbook.Worksheet("Constants").Delete();
        workbook.Worksheet("StructData").Cell(workbook.Worksheet("StructData").LastRowUsed()!.RowNumber() + 1, 1).InsertData(new[] { new[] { "Constants", "C1", "Real", "Var" } });
        workbook.AddWorksheet("Constants").Cell(1, 1).InsertData(new[] { new[] { "Label", "Comment", "C1" }, new[] { "Table1", "", "DM500" } });

        var result = VariableWorkbookReader.Read(workbook);

        Assert.True(result.Ok, string.Join("\n", result.Issues));
        Assert.Equal("DM500", result.Workbook!.Variables.Single(v => v.Label == "Table1").SignalAddresses["C1"]);
        Assert.Empty(result.Workbook.Constants);
    }

    [Fact]
    public void WrittenWorkbook_HasTheTemplateLayout()
    {
        using var workbook = VariableWorkbookWriter.Build(Template());

        Assert.Equal(
            new[] { "README", "Meta", "StructData", "StructView", "Variables", "Gripper", "CylUnit", "Motor", "Unit Station", "IOMapping", "Flows", "Relations", "Cases", "Constants", "_Lists" },
            workbook.Worksheets.Select(s => s.Name));
        Assert.Equal(XLWorksheetVisibility.Hidden, workbook.Worksheet("_Lists").Visibility);
        Assert.True(workbook.Worksheet("StructData").DataValidations.Any());
        Assert.True(workbook.Worksheet("Variables").DataValidations.Any());
        Assert.True(workbook.Worksheet("IOMapping").DataValidations.Any());

        // Variables holds basic-type variables only.
        var vars = workbook.Worksheet("Variables");
        Assert.Equal(3, vars.LastRowUsed()!.RowNumber());
        Assert.Equal("G_AutoMode", vars.Cell(2, 1).GetString());

        // A struct sheet: one row per variable, one column per leaf path.
        var cyl = workbook.Worksheet("CylUnit");
        Assert.Equal(new[] { "Label", "Comment", "Valve.CoilA", "Valve.CoilB", "Limit.LSH", "Limit.LSL", "Lock" },
            cyl.Row(1).CellsUsed().Select(c => c.GetString()));
        Assert.Equal("CY_Lift", cyl.Cell(3, 1).GetString());
        Assert.Equal("MR112", cyl.Cell(3, 3).GetString());
        Assert.True(cyl.Cell(3, 7).IsEmpty());
        Assert.Contains("Bool", cyl.Cell(1, 3).GetComment().Text);
        Assert.Equal(2, cyl.ConditionalFormats.Count());
    }

    [Fact]
    public void StructData_IsShadedPerStructWithCellFills_NotAFormula()
    {
        var model = Template();
        using var workbook = VariableWorkbookWriter.Build(model);
        var sheet = workbook.Worksheet("StructData");

        Assert.DoesNotContain(sheet.ConditionalFormats.SelectMany(f => f.Values.Values),
            v => v.Value.Contains("SUMPRODUCT", StringComparison.OrdinalIgnoreCase));
        var band = XLColor.FromHtml("#EDF3FA");
        var row = 2;
        for (var i = 0; i < model.Structs.Count; i++)
        {
            foreach (var _ in model.Structs[i].Signals)
            {
                for (var column = 1; column <= 5; column++)
                    Assert.Equal(i % 2 == 1, sheet.Cell(row, column).Style.Fill.BackgroundColor.Equals(band));
                row++;
            }
        }
        Assert.Equal(XLFillPatternValues.None, sheet.Cell(row, 1).Style.Fill.PatternType);
    }

    [Fact]
    public void Rewrite_DropsTheOldShadingFormula_AndShadesNewRows()
    {
        using var input = new MemoryStream();
        using (var old = new XLWorkbook())
        {
            var sheet = old.AddWorksheet("StructData");
            sheet.Cell(1, 1).Value = "StructName";
            sheet.Cell(2, 1).Value = "A";
            sheet.Cell(2, 2).Value = "X";
            sheet.Cell(3, 1).Value = FlowRelationsFormat.FlowStructName;
            sheet.Cell(3, 2).Value = "Active";
            sheet.Range("A2:E2998").AddConditionalFormat()
                .WhenIsTrue("AND($A2<>\"\",MOD(SUMPRODUCT(($A$2:$A2<>\"\")/COUNTIF($A$2:$A2,$A$2:$A2&\"\")),2)=0)")
                .Fill.SetBackgroundColor(XLColor.FromHtml("#EDF3FA"));
            old.SaveAs(input);
        }
        var folder = Path.Combine(Path.GetTempPath(), $"shade-{Guid.NewGuid():N}");
        Directory.CreateDirectory(folder);
        var path = Path.Combine(folder, "vars.xlsx");
        File.WriteAllBytes(path, input.ToArray());
        try
        {
            // Any Sync write goes through the same rewrite; this one appends the Flow step members to StructData.
            FlowRelationsWriter.AddFlowStepMembers(path, string.Empty, DateTime.Now);

            using var back = new XLWorkbook(path);
            var sheet = back.Worksheet("StructData");
            Assert.Empty(sheet.ConditionalFormats);
            var band = XLColor.FromHtml("#EDF3FA");
            var lastRow = sheet.LastRowUsed()!.RowNumber();
            Assert.True(lastRow > 3);
            Assert.False(sheet.Cell(2, 1).Style.Fill.BackgroundColor.Equals(band));
            for (var row = 3; row <= lastRow; row++)
                Assert.True(sheet.Cell(row, 5).Style.Fill.BackgroundColor.Equals(band), $"row {row}");
        }
        finally
        {
            Directory.Delete(folder, recursive: true);
        }
    }

    [Fact]
    public void DuplicateMarks_StayInTheirOwnSheet_AndEndNearTheData()
    {
        using var workbook = VariableWorkbookWriter.Build(Template());

        // A mark that refers to another sheet is stored where ClosedXML cannot see it, so it could never be replaced.
        foreach (var name in new[] { "Variables", "Gripper", "CylUnit", "Motor", "Unit Station", "IOMapping" })
        {
            var sheet = workbook.Worksheet(name);
            var formulas = sheet.ConditionalFormats.SelectMany(f => f.Values.Values).Select(v => v.Value).ToList();
            Assert.NotEmpty(formulas);
            Assert.All(formulas, f => Assert.DoesNotContain("!", f));
            var lastRow = sheet.LastRowUsed()!.RowNumber() + 200;
            Assert.All(sheet.ConditionalFormats, f => Assert.Equal(lastRow, f.Ranges.Single().RangeAddress.LastAddress.RowNumber));
        }

        var cyl = workbook.Worksheet("CylUnit").ConditionalFormats.SelectMany(f => f.Values.Values).Select(v => v.Value);
        var last = workbook.Worksheet("CylUnit").LastRowUsed()!.RowNumber() + 200;
        Assert.Contains($"AND(C2<>\"\",COUNTIF($C$2:$G${last},C2)>1)", cyl);
    }

    [Fact]
    public void StructView_IsRebuiltAsATreeWithTheStructSheets()
    {
        using var workbook = VariableWorkbookWriter.Build(Template());
        var view = workbook.Worksheet("StructView");

        Assert.Equal("Gripper", view.Cell(4, 1).GetString());
        Assert.Equal("▸ Cyl", view.Cell(5, 1).GetString().Trim());
        Assert.Equal("• CoilA", view.Cell(7, 1).GetString().Trim());
        Assert.Equal("CylUnit", view.Cell(5, 6).GetString());
        Assert.Equal(2, view.Cell(5, 7).GetValue<int>());
        Assert.Equal("CY_Push, CY_Lift", view.Cell(5, 8).GetString());
        Assert.True(view.Cell(5, 6).HasHyperlink);
    }

    [Fact]
    public void AddressesThatLookLikeNumbers_StayText()
    {
        var model = Template();
        var vars = model.Variables.Select(v => v.Label switch
        {
            "G_ProductCount" => v with { Address = "0100" },
            "MOT_Conv" => v with { SignalAddresses = new Dictionary<string, string>(v.SignalAddresses) { ["Run"] = "0200" } },
            _ => v
        }).ToList();

        var back = RoundTrip(model with { Variables = vars });

        Assert.Equal("0100", back.Workbook!.Variables.Single(v => v.Label == "G_ProductCount").Address);
        Assert.Equal("0200", back.Workbook.Variables.Single(v => v.Label == "MOT_Conv").SignalAddresses["Run"]);
    }

    [Fact]
    public void DataTheReaderWarnsAbout_IsStillWrittenAndThenReported()
    {
        var model = Template();
        var vars = model.Variables.ToList();
        // A struct type missing from StructData, and an address under a path the struct does not have.
        vars.Add(new WorkbookVariable("PUMP1", "Pump", true, string.Empty, string.Empty, new Dictionary<string, string> { ["Run"] = "MR4000" }, 0));
        var index = vars.FindIndex(v => v.Label == "GRP_Pick");
        vars[index] = vars[index] with { SignalAddresses = new Dictionary<string, string>(vars[index].SignalAddresses) { ["OldSignal"] = "MR4001" } };

        using var workbook = VariableWorkbookWriter.Build(model with { Variables = vars });
        Assert.Contains("OldSignal", workbook.Worksheet("Gripper").Row(1).CellsUsed().Select(c => c.GetString()));
        Assert.Equal("PUMP1", workbook.Worksheet("Pump").Cell(2, 1).GetString());

        var back = VariableWorkbookReader.Read(workbook);
        Assert.True(back.Ok, string.Join("\n", back.Issues));
        Assert.Contains(back.Issues, i => i.Message.Contains("\"OldSignal\" is not a signal of struct \"Gripper\""));
        Assert.Contains(back.Issues, i => i.Message.Contains("\"Pump\" is not a struct in StructData"));
        // Both are read back as written, so a sync right after the export changes nothing.
        Assert.Equal("MR4001", back.Workbook!.Variables.Single(v => v.Label == "GRP_Pick").SignalAddresses["OldSignal"]);
        var pump = back.Workbook.Variables.Single(v => v.Label == "PUMP1");
        Assert.True(pump.IsStruct);
        Assert.Equal("Pump", pump.DataType);
        Assert.Equal("MR4000", pump.SignalAddresses["Run"]);
    }

    [Fact]
    public void StructsWithAwkwardNames_GetSheetsThatReadBack()
    {
        var longName = "VeryLongStructNameForAPickAndPlaceGantry";
        var model = new VariableWorkbook(
            new WorkbookMeta("2.0", "P", "Keyence", "", ""),
            new[]
            {
                new WorkbookStruct("Variables", new[] { new WorkbookStructSignal("A", "Bool", "Var", "", 0) }),
                new WorkbookStruct(longName, new[] { new WorkbookStructSignal("B", "Bool", "Var", "", 0) })
            },
            new[]
            {
                new WorkbookVariable("V1", "Variables", true, "", "", new Dictionary<string, string> { ["A"] = "MR1" }, 0),
                new WorkbookVariable("V2", longName, true, "", "", new Dictionary<string, string> { ["B"] = "MR2" }, 0)
            },
            Array.Empty<WorkbookPhysicalIO>());

        using (var workbook = VariableWorkbookWriter.Build(model))
            Assert.Contains("Variables~2", workbook.Worksheets.Select(s => s.Name));
        var back = RoundTrip(model);

        Assert.True(back.Ok, string.Join("\n", back.Issues));
        Assert.Empty(back.Issues);
        Assert.Equal("MR1", back.Workbook!.Variables.Single(v => v.Label == "V1").SignalAddresses["A"]);
        Assert.Equal(longName, back.Workbook.Variables.Single(v => v.Label == "V2").DataType);
    }

    [Fact]
    public void ParseModel_ReadsTheWebShapeAndFillsGaps()
    {
        const string json = """
            {"meta":{"projectName":"Line 1","platform":"Keyence"},
             "structs":[{"name":"Valve","signals":[{"name":"CoilA","dataType":"Bool","varType":"Output"}]}],
             "variables":[{"label":"V1","dataType":"Valve","isStruct":true,"signalAddresses":{"CoilA":"MR100"}},
                          {"label":"G1","dataType":"Bool","address":"MR2000"}],
             "physicalIOs":[{"deviceTag":"Y000","plcAddress":"R500","direction":"Output"}]}
            """;

        var model = VariableWorkbookMessage.ParseModel(json);

        Assert.Equal("Line 1", model.Meta.ProjectName);
        Assert.Equal(string.Empty, model.Meta.UpdatedBy);
        Assert.Equal(string.Empty, model.Structs[0].Signals[0].Comment);
        Assert.Equal("MR100", model.Variables[0].SignalAddresses["CoilA"]);
        Assert.False(model.Variables[1].IsStruct);
        Assert.Equal(string.Empty, model.PhysicalIOs[0].Description);
        Assert.True(RoundTrip(VariableWorkbookWriter.Stamp(model, "me", new DateTime(2026, 12, 3))).Ok);
    }

    [Fact]
    public void Stamp_SetsVersionAuthorAndDate()
    {
        var stamped = VariableWorkbookWriter.Stamp(Template(), "hoang", new DateTime(2026, 12, 3, 15, 30, 0));

        Assert.Equal("2.0", stamped.Meta.FormatVersion);
        Assert.Equal("hoang", stamped.Meta.UpdatedBy);
        Assert.Equal("2026-12-03", stamped.Meta.UpdatedAt);
    }

    [Theory]
    [InlineData("Demo Machine", "Demo Machine_Variables.xlsx")]
    [InlineData("A/B:C", "A_B_C_Variables.xlsx")]
    [InlineData("", "GrafcetStudio_Variables.xlsx")]
    public void SuggestedFileName_IsSafeForWindows(string project, string expected)
    {
        Assert.Equal(expected, VariableWorkbookWriter.SuggestedFileName(project));
    }
}
