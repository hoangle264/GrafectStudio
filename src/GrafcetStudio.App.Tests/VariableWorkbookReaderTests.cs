using System;
using System.IO;
using System.Linq;
using ClosedXML.Excel;
using GrafcetStudio.App.Workbook;
using Xunit;

namespace GrafcetStudio.App.Tests;

public class VariableWorkbookReaderTests
{
    private static readonly string TemplatePath = Path.Combine(FindRepoRoot(), "docs", "samples", "excel", "GrafcetStudio_Variables_Template.xlsx");

    private static string FindRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "GrafectStudio.sln"))) dir = dir.Parent;
        return dir?.FullName ?? throw new InvalidOperationException("Repository root (GrafectStudio.sln) not found.");
    }

    /// <summary>Reads the sample workbook after applying <paramref name="edit"/> to it in memory.</summary>
    private static VariableWorkbookReadResult ReadTemplate(Action<XLWorkbook>? edit = null)
    {
        using var workbook = new XLWorkbook(TemplatePath);
        edit?.Invoke(workbook);
        return VariableWorkbookReader.Read(workbook);
    }

    private static void AssertIssue(VariableWorkbookReadResult result, string sheet, int row, string fragment)
    {
        Assert.False(result.Ok);
        Assert.Null(result.Workbook);
        Assert.True(
            result.Issues.Any(issue => issue.Sheet == sheet && issue.Row == row && issue.Message.Contains(fragment, StringComparison.OrdinalIgnoreCase)),
            $"Expected {sheet} row {row} \"{fragment}\"; got:\n" + string.Join("\n", result.Issues));
    }

    private static IXLWorksheet Sheet(XLWorkbook workbook, string name) => workbook.Worksheet(name);

    /// <summary>Writes a row right after the last used one and returns its number.</summary>
    private static int AppendRow(IXLWorksheet sheet, params string[] values)
    {
        var row = (sheet.LastRowUsed()?.RowNumber() ?? 1) + 1;
        for (var column = 0; column < values.Length; column++) sheet.Cell(row, column + 1).Value = values[column];
        return row;
    }

    [Fact]
    public void Template_ReadsWithoutIssues()
    {
        var result = ReadTemplate();

        Assert.True(result.Ok, string.Join("\n", result.Issues));
        var model = result.Workbook!;
        Assert.Equal("Keyence", model.Meta.Platform);
        Assert.Equal("1.0", model.Meta.FormatVersion);
        Assert.Equal(new[] { "Gripper", "CylUnit", "Valve", "LimitSw", "Motor", "Unit Station" }, model.Structs.Select(s => s.Name));
        Assert.Equal(new[] { "GRP_Pick", "CY_Push", "MOT_Conv", "G_AutoMode", "G_ProductCount", "UNIT_Main" }, model.Variables.Select(v => v.Label));
        Assert.Equal(7, model.PhysicalIOs.Count);

        var gripper = model.Structs[0];
        Assert.Equal("CylUnit", gripper.Signals[0].DataType);
        Assert.Equal("Output", gripper.Signals[1].VarType);
    }

    [Fact]
    public void StructVariable_SignalAddressesUseLeafPathsRelativeToTheVariable()
    {
        var grp = ReadTemplate().Workbook!.Variables.Single(v => v.Label == "GRP_Pick");

        Assert.True(grp.IsStruct);
        Assert.Equal("Gripper", grp.DataType);
        Assert.Equal(string.Empty, grp.Address);
        Assert.Equal(
            new[] { "Cyl.Valve.CoilA", "Cyl.Valve.CoilB", "Cyl.Limit.LSH", "Cyl.Limit.LSL", "Cyl.Lock", "VacOn", "VacOk" },
            grp.SignalAddresses.Keys);
        Assert.Equal("MR100", grp.SignalAddresses["Cyl.Valve.CoilA"]);
        Assert.Equal("MR1000", grp.SignalAddresses["Cyl.Lock"]);
        Assert.Equal("MR105", grp.SignalAddresses["VacOk"]);
    }

    [Fact]
    public void PrimitiveVariable_KeepsAddressAndHasNoSignals()
    {
        var count = ReadTemplate().Workbook!.Variables.Single(v => v.Label == "G_ProductCount");

        Assert.False(count.IsStruct);
        Assert.Equal("DInt", count.DataType);
        Assert.Equal("DM2000", count.Address);
        Assert.Empty(count.SignalAddresses);
    }

    [Fact]
    public void MissingSignalRow_LeavesThatAddressEmpty()
    {
        // Row 12 is GRP_Pick.VacOk.
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Row(12).Delete());

        Assert.True(result.Ok, string.Join("\n", result.Issues));
        var grp = result.Workbook!.Variables.Single(v => v.Label == "GRP_Pick");
        Assert.Equal(string.Empty, grp.SignalAddresses["VacOk"]);
    }

    [Fact]
    public void NamesAndChoices_AreMatchedWithoutCaseAndStoredInCanonicalSpelling()
    {
        var result = ReadTemplate(wb =>
        {
            Sheet(wb, "StructData").Cell(3, 3).Value = "bool";
            Sheet(wb, "StructData").Cell(3, 4).Value = "output";
            Sheet(wb, "Variables").Cell(25, 2).Value = "dint";
            Sheet(wb, "IOMapping").Cell(2, 3).Value = "INPUT";
        });

        Assert.True(result.Ok, string.Join("\n", result.Issues));
        var model = result.Workbook!;
        Assert.Equal("Bool", model.Structs[0].Signals[1].DataType);
        Assert.Equal("Output", model.Structs[0].Signals[1].VarType);
        Assert.Equal("DInt", model.Variables.Single(v => v.Label == "G_ProductCount").DataType);
        Assert.Equal("Input", model.PhysicalIOs[0].Direction);
    }

    [Fact]
    public void Read_FromPath_WorksWhileAnotherProcessHoldsTheFileForWriting()
    {
        var copy = Path.Combine(Path.GetTempPath(), "gs-workbook-" + Guid.NewGuid().ToString("N") + ".xlsx");
        File.Copy(TemplatePath, copy);
        try
        {
            // Roughly what Excel does while the file is open.
            using (new FileStream(copy, FileMode.Open, FileAccess.ReadWrite, FileShare.Read))
            {
                var result = VariableWorkbookReader.Read(copy);
                Assert.True(result.Ok, string.Join("\n", result.Issues));
            }
        }
        finally
        {
            File.Delete(copy);
        }
    }

    [Fact]
    public void Read_FromMissingPath_ReportsTheFile()
    {
        var result = VariableWorkbookReader.Read(Path.Combine(Path.GetTempPath(), "does-not-exist-" + Guid.NewGuid().ToString("N") + ".xlsx"));

        AssertIssue(result, "File", 0, "Cannot open");
    }

    // ---- Structure ---------------------------------------------------------------------------------

    [Fact]
    public void MissingSheet_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "IOMapping").Delete());

        AssertIssue(result, "File", 0, "Sheet \"IOMapping\" is missing");
    }

    [Fact]
    public void RenamedHeader_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(1, 3).Value = "Addr");

        AssertIssue(result, "Variables", 1, "Column C must be \"Address\"");
    }

    [Fact]
    public void UnknownPlatform_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Meta").Cell(4, 2).Value = "Omron");

        AssertIssue(result, "Meta", 4, "Platform \"Omron\"");
    }

    [Fact]
    public void NewerFormatVersion_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Meta").Cell(2, 2).Value = "2.0");

        AssertIssue(result, "Meta", 2, "not supported");
    }

    // ---- Rule 1: unique keys ----------------------------------------------------------------------

    [Fact]
    public void DuplicateStructSignal_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "StructData").Cell(13, 2).Value = "Run");

        AssertIssue(result, "StructData", 13, "\"Motor.Run\" is already defined at row 12");
    }

    [Fact]
    public void DuplicateLabel_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(25, 1).Value = "G_AutoMode");

        AssertIssue(result, "Variables", 25, "already used at row 24");
    }

    [Fact]
    public void LabelSameAsStructName_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(24, 1).Value = "Motor");

        AssertIssue(result, "Variables", 24, "is the name of a struct");
    }

    [Fact]
    public void DuplicateDeviceTag_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "IOMapping").Cell(3, 1).Value = "X000");

        AssertIssue(result, "IOMapping", 3, "DeviceTag \"X000\" is already used at row 2");
    }

    // ---- Rule 2: data types, depth, loops ---------------------------------------------------------

    [Fact]
    public void UnknownStructDataType_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "StructData").Cell(12, 3).Value = "Boolean");

        AssertIssue(result, "StructData", 12, "DataType \"Boolean\"");
    }

    [Fact]
    public void UnknownVariableDataType_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(24, 2).Value = "Pump");

        AssertIssue(result, "Variables", 24, "DataType \"Pump\"");
    }

    [Fact]
    public void BadVarType_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "StructData").Cell(12, 4).Value = "InOut");

        AssertIssue(result, "StructData", 12, "VarType \"InOut\"");
    }

    [Fact]
    public void NestingDeeperThanThreeLevels_IsReported()
    {
        // Station -> Gripper -> CylUnit -> Valve spans 4 levels.
        var row = 0;
        var result = ReadTemplate(wb => row = AppendRow(Sheet(wb, "StructData"), "Station", "Grip", "Gripper", "Var"));

        AssertIssue(result, "StructData", row, "Nesting reaches 4 levels");
    }

    [Fact]
    public void NestingLoop_IsReported()
    {
        // Valve -> CylUnit -> Valve.
        var result = ReadTemplate(wb => AppendRow(Sheet(wb, "StructData"), "Valve", "Owner", "CylUnit", "Var"));

        Assert.False(result.Ok);
        Assert.Contains(result.Issues, issue => issue.Sheet == "StructData" && issue.Message.Contains("loop"));
    }

    [Fact]
    public void StructContainingItself_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "StructData").Cell(12, 3).Value = "Motor");

        AssertIssue(result, "StructData", 12, "cannot contain itself");
    }

    // ---- Rule 3: system structs -------------------------------------------------------------------

    [Fact]
    public void SystemStructHoldingAStruct_IsReported()
    {
        var row = 0;
        var result = ReadTemplate(wb => row = AppendRow(Sheet(wb, "StructData"), "Unit Station", "Valve", "Valve", "Var"));

        AssertIssue(result, "StructData", row, "\"Unit Station\" is a system struct");
    }

    [Fact]
    public void SystemStructInsideAStruct_IsReported()
    {
        var result = ReadTemplate(wb =>
        {
            AppendRow(Sheet(wb, "StructData"), "MacroPort", "Start", "Bool", "Input");
            Sheet(wb, "StructData").Cell(12, 3).Value = "MacroPort";
        });

        AssertIssue(result, "StructData", 12, "\"MacroPort\" is a system struct and cannot be used inside \"Motor\"");
    }

    [Fact]
    public void UnitStationVariable_IsAnOrdinaryStructVariable()
    {
        var model = ReadTemplate().Workbook!;

        var unitStation = model.Structs.Single(s => s.Name == "Unit Station");
        Assert.Equal(
            new[] { "originBaseAddr", "autoBaseAddr", "flagOrigin", "flagAuto", "flagManual", "flagError", "btnStart", "hmiStop", "btnReset", "eStop", "outHomed" },
            unitStation.Signals.Select(s => s.Name));
        var unit = model.Variables.Single(v => v.Label == "UNIT_Main");
        Assert.True(unit.IsStruct);
        Assert.Equal("Unit Station", unit.DataType);
        Assert.Equal("@MR3100", unit.SignalAddresses["originBaseAddr"]);
        Assert.Equal("MR3004", unit.SignalAddresses["btnStart"]);
    }

    [Fact]
    public void SystemStructName_IsStoredInItsExactSpelling()
    {
        var result = ReadTemplate(wb =>
        {
            var sheet = Sheet(wb, "StructData");
            for (var row = 14; row <= 24; row++) sheet.Cell(row, 1).Value = "unit station";
        });

        Assert.True(result.Ok, string.Join("\n", result.Issues));
        Assert.Contains(result.Workbook!.Structs, s => s.Name == "Unit Station");
    }

    [Fact]
    public void StructNotListedInStructData_IsReportedEvenForSystemStructs()
    {
        // Every struct must be in the workbook; the app does not supply Unit Station on its own.
        var result = ReadTemplate(wb => Sheet(wb, "StructData").Rows(14, 24).Delete());

        AssertIssue(result, "Variables", 26, "DataType \"Unit Station\" is neither a basic type nor a struct in StructData");
    }

    // ---- Rule 4: signal rows follow the struct ----------------------------------------------------

    [Fact]
    public void SignalRowWithWrongPath_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(12, 1).Value = "GRP_Pick.VacFull");

        AssertIssue(result, "Variables", 12, "\"VacFull\" is not a signal of struct \"Gripper\"");
    }

    [Fact]
    public void SignalRowUnderAnotherVariable_IsReported()
    {
        // Row 14 sits under CY_Push but names GRP_Pick.
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(14, 1).Value = "GRP_Pick.Cyl.Valve");

        AssertIssue(result, "Variables", 14, "must sit right under the rows of variable \"GRP_Pick\"");
    }

    [Fact]
    public void SignalRowUnderPrimitiveVariable_IsReported()
    {
        // Row 25 is G_ProductCount (DInt); a signal row goes right under it.
        var result = ReadTemplate(wb =>
        {
            var sheet = Sheet(wb, "Variables");
            sheet.Row(25).InsertRowsBelow(1);
            sheet.Cell(26, 1).Value = "G_ProductCount.Low";
            sheet.Cell(26, 2).Value = "Bool";
        });

        AssertIssue(result, "Variables", 26, "not a struct");
    }

    [Fact]
    public void SignalRowWithWrongDataType_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(11, 2).Value = "Int");

        AssertIssue(result, "Variables", 11, "is Bool in StructData");
    }

    [Fact]
    public void DuplicateSignalRow_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(12, 1).Value = "GRP_Pick.VacOn");

        AssertIssue(result, "Variables", 12, "already listed at row 11");
    }

    [Fact]
    public void StructDataErrors_StopVariablesFromBeingChecked()
    {
        // Broken StructData would turn every Variables row of that struct into noise.
        var result = ReadTemplate(wb =>
        {
            Sheet(wb, "StructData").Cell(8, 3).Value = "Boolean";
            Sheet(wb, "Variables").Cell(24, 2).Value = "Pump";
        });

        Assert.False(result.Ok);
        Assert.Contains(result.Issues, issue => issue.Sheet == "StructData");
        Assert.DoesNotContain(result.Issues, issue => issue.Sheet == "Variables");
    }

    // ---- Rule 5: struct rows carry no address -----------------------------------------------------

    [Fact]
    public void StructVariableWithAddress_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(2, 3).Value = "MR900");

        AssertIssue(result, "Variables", 2, "is a struct variable; leave Address empty");
    }

    [Fact]
    public void NestedStructRowWithAddress_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(3, 3).Value = "MR900");

        AssertIssue(result, "Variables", 3, "\"GRP_Pick.Cyl\" is a struct member");
    }

    // ---- Rule 6: addresses unique across the workbook ---------------------------------------------

    [Fact]
    public void AddressUsedInVariablesAndIOMapping_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(5, 3).Value = "R000");

        AssertIssue(result, "IOMapping", 2, "Address \"R000\" is already used at Variables row 5");
    }

    [Fact]
    public void AddressUsedTwiceInVariables_IsReportedWithoutCase()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(25, 3).Value = "mr2000");

        AssertIssue(result, "Variables", 25, "already used at Variables row 24");
    }

    // ---- IOMapping ---------------------------------------------------------------------------------

    [Fact]
    public void BadDirection_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "IOMapping").Cell(4, 3).Value = "InOut");

        AssertIssue(result, "IOMapping", 4, "must be Input or Output");
    }

    [Fact]
    public void ExtraColumnAfterDescription_IsIgnored()
    {
        // Older files and user notes may carry more columns; mapping to variables is done in the app.
        var result = ReadTemplate(wb =>
        {
            Sheet(wb, "IOMapping").Cell(1, 5).Value = "AppVariable";
            Sheet(wb, "IOMapping").Cell(2, 5).Value = "GRP_Pick.Cyl.Limit.LSH";
        });

        Assert.True(result.Ok, string.Join("\n", result.Issues));
    }

    [Fact]
    public void Issues_AreOrderedBySheetThenRow()
    {
        var result = ReadTemplate(wb =>
        {
            Sheet(wb, "IOMapping").Cell(4, 3).Value = "InOut";
            Sheet(wb, "Variables").Cell(24, 2).Value = "Pump";
            Sheet(wb, "Meta").Cell(4, 2).Value = "Omron";
            Sheet(wb, "Variables").Cell(2, 3).Value = "MR900";
        });

        Assert.Equal(
            new[] { ("Meta", 4), ("Variables", 2), ("Variables", 24), ("IOMapping", 4) },
            result.Issues.Select(issue => (issue.Sheet, issue.Row)));
    }
}
