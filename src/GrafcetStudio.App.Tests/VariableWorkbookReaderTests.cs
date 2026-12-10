using System;
using System.IO;
using System.Linq;
using ClosedXML.Excel;
using GrafcetStudio.App.Workbook;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>
/// Runs on docs/samples/excel/GrafcetStudio_Variables_Template.xlsx, editing cells in memory to break one rule at a time.
/// Layout: Variables rows 2-3 (G_AutoMode, G_ProductCount); struct sheets Gripper (GRP_Pick), CylUnit (CY_Push, CY_Lift),
/// Motor (MOT_Conv), Unit Station (UNIT_Main); StructData rows 2-24 (Motor = rows 12-13, Unit Station = rows 14-24).
/// </summary>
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

    /// <summary>The file is refused: no model, and the issue is marked blocking.</summary>
    private static void AssertBlocked(VariableWorkbookReadResult result, string sheet, int row, string fragment)
    {
        Assert.False(result.Ok);
        Assert.Null(result.Workbook);
        AssertHas(result, sheet, row, fragment, blocking: true);
    }

    /// <summary>The file is still read; the issue is only a warning. Returns the model.</summary>
    private static VariableWorkbook AssertWarned(VariableWorkbookReadResult result, string sheet, int row, string fragment)
    {
        Assert.True(result.Ok, string.Join("\n", result.Issues));
        Assert.DoesNotContain(result.Issues, issue => issue.Blocking);
        AssertHas(result, sheet, row, fragment, blocking: false);
        return result.Workbook!;
    }

    private static void AssertHas(VariableWorkbookReadResult result, string sheet, int row, string fragment, bool blocking) =>
        Assert.True(
            result.Issues.Any(issue => issue.Sheet == sheet && issue.Row == row && issue.Blocking == blocking
                                       && issue.Message.Contains(fragment, StringComparison.OrdinalIgnoreCase)),
            $"Expected {(blocking ? "blocking" : "warning")} {sheet} row {row} \"{fragment}\"; got:\n" + string.Join("\n", result.Issues));

    private static IXLWorksheet Sheet(XLWorkbook workbook, string name) => workbook.Worksheet(name);

    /// <summary>Writes a row right after the last used one and returns its number.</summary>
    private static int AppendRow(IXLWorksheet sheet, params string[] values)
    {
        var row = (sheet.LastRowUsed()?.RowNumber() ?? 1) + 1;
        for (var column = 0; column < values.Length; column++) sheet.Cell(row, column + 1).Value = values[column];
        return row;
    }

    private static WorkbookVariable Variable(VariableWorkbook model, string label) => model.Variables.Single(v => v.Label == label);

    [Fact]
    public void Template_ReadsWithoutIssues()
    {
        var result = ReadTemplate();

        Assert.True(result.Ok, string.Join("\n", result.Issues));
        Assert.Empty(result.Issues);
        var model = result.Workbook!;
        Assert.Equal("Keyence", model.Meta.Platform);
        Assert.Equal("2.0", model.Meta.FormatVersion);
        Assert.Equal(new[] { "Gripper", "CylUnit", "Valve", "LimitSw", "Motor", "Unit Station" }, model.Structs.Select(s => s.Name));
        Assert.Equal(new[] { "G_AutoMode", "G_ProductCount", "GRP_Pick", "CY_Push", "CY_Lift", "MOT_Conv", "UNIT_Main" }, model.Variables.Select(v => v.Label));
        Assert.Equal(7, model.PhysicalIOs.Count);

        var gripper = model.Structs[0];
        Assert.Equal("CylUnit", gripper.Signals[0].DataType);
        Assert.Equal("Output", gripper.Signals[1].VarType);
    }

    [Fact]
    public void StructVariable_SignalAddressesUseLeafPathsRelativeToTheVariable()
    {
        var grp = Variable(ReadTemplate().Workbook!, "GRP_Pick");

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
    public void StructSheet_HoldsOneVariablePerRow()
    {
        var model = ReadTemplate().Workbook!;

        var lift = Variable(model, "CY_Lift");
        Assert.Equal("CylUnit", lift.DataType);
        Assert.Equal("Xi lanh nâng", lift.Comment);
        Assert.Equal("MR112", lift.SignalAddresses["Valve.CoilA"]);
        Assert.Equal(string.Empty, lift.SignalAddresses["Lock"]);
        Assert.Equal(3, lift.Row);
    }

    [Fact]
    public void PrimitiveVariable_KeepsAddressAndHasNoSignals()
    {
        var count = Variable(ReadTemplate().Workbook!, "G_ProductCount");

        Assert.False(count.IsStruct);
        Assert.Equal("DInt", count.DataType);
        Assert.Equal("DM2000", count.Address);
        Assert.Empty(count.SignalAddresses);
    }

    [Fact]
    public void SignalColumns_AreMatchedByHeaderNotPosition()
    {
        var result = ReadTemplate(wb =>
        {
            Sheet(wb, "Gripper").Cell(1, 3).Value = "Cyl.Valve.CoilB";
            Sheet(wb, "Gripper").Cell(1, 4).Value = "Cyl.Valve.CoilA";
        });

        Assert.True(result.Ok);
        Assert.Empty(result.Issues);
        var grp = Variable(result.Workbook!, "GRP_Pick");
        Assert.Equal("MR101", grp.SignalAddresses["Cyl.Valve.CoilA"]);
        Assert.Equal("MR100", grp.SignalAddresses["Cyl.Valve.CoilB"]);
        Assert.Equal("Cyl.Valve.CoilA", grp.SignalAddresses.Keys.First());
    }

    [Fact]
    public void MissingSignalColumn_LeavesThatAddressEmpty()
    {
        // Column I is VacOk.
        var result = ReadTemplate(wb => Sheet(wb, "Gripper").Column(9).Delete());

        Assert.True(result.Ok);
        Assert.Empty(result.Issues);
        Assert.Equal(string.Empty, Variable(result.Workbook!, "GRP_Pick").SignalAddresses["VacOk"]);
    }

    [Fact]
    public void NamesAndChoices_AreMatchedWithoutCaseAndStoredInCanonicalSpelling()
    {
        var result = ReadTemplate(wb =>
        {
            Sheet(wb, "StructData").Cell(3, 3).Value = "bool";
            Sheet(wb, "StructData").Cell(3, 4).Value = "output";
            Sheet(wb, "Variables").Cell(3, 2).Value = "dint";
            Sheet(wb, "IOMapping").Cell(2, 3).Value = "INPUT";
            Sheet(wb, "Gripper").Cell(1, 3).Value = "cyl.valve.coila";
        });

        Assert.True(result.Ok, string.Join("\n", result.Issues));
        Assert.Empty(result.Issues);
        var model = result.Workbook!;
        Assert.Equal("Bool", model.Structs[0].Signals[1].DataType);
        Assert.Equal("Output", model.Structs[0].Signals[1].VarType);
        Assert.Equal("DInt", Variable(model, "G_ProductCount").DataType);
        Assert.Equal("Input", model.PhysicalIOs[0].Direction);
        Assert.Equal("MR100", Variable(model, "GRP_Pick").SignalAddresses["Cyl.Valve.CoilA"]);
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

        AssertBlocked(result, "File", 0, "Cannot open");
    }

    // ---- Structure ---------------------------------------------------------------------------------

    [Fact]
    public void MissingSheet_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "IOMapping").Delete());

        AssertBlocked(result, "File", 0, "Sheet \"IOMapping\" is missing");
    }

    [Fact]
    public void RenamedHeader_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(1, 3).Value = "Addr");

        AssertBlocked(result, "Variables", 1, "Column C must be \"Address\"");
    }

    [Fact]
    public void RenamedStructSheetHeader_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Gripper").Cell(1, 2).Value = "Note");

        AssertBlocked(result, "Gripper", 1, "Column B must be \"Comment\"");
    }

    [Fact]
    public void UnknownPlatform_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Meta").Cell(4, 2).Value = "Omron");

        var model = AssertWarned(result, "Meta", 4, "Platform \"Omron\"");
        Assert.Equal("Omron", model.Meta.Platform);
    }

    [Theory]
    [InlineData("3.0")]
    [InlineData("1.0")]
    public void OtherFormatVersion_IsReported(string version)
    {
        var result = ReadTemplate(wb => Sheet(wb, "Meta").Cell(2, 2).Value = version);

        AssertBlocked(result, "Meta", 2, "not supported");
    }

    // ---- Rule 1: unique keys ----------------------------------------------------------------------

    [Fact]
    public void DuplicateStructSignal_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "StructData").Cell(13, 2).Value = "Run");

        var model = AssertWarned(result, "StructData", 13, "\"Motor.Run\" is already defined at row 12; row skipped");
        Assert.Equal(new[] { "Run" }, model.Structs.Single(s => s.Name == "Motor").Signals.Select(s => s.Name));
    }

    [Fact]
    public void DuplicateLabel_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(3, 1).Value = "G_AutoMode");

        var model = AssertWarned(result, "Variables", 3, "already used at Variables row 2");
        Assert.Equal("MR2000", Variable(model, "G_AutoMode").Address);
    }

    [Fact]
    public void DuplicateLabelAcrossSheets_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "CylUnit").Cell(3, 1).Value = "GRP_Pick");

        var model = AssertWarned(result, "CylUnit", 3, "already used at Gripper row 2; row skipped");
        Assert.Equal("Gripper", Variable(model, "GRP_Pick").DataType);
        Assert.DoesNotContain(model.Variables, v => v.Label == "CY_Lift");
    }

    [Fact]
    public void LabelSameAsStructName_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(2, 1).Value = "Motor");

        var model = AssertWarned(result, "Variables", 2, "is also the name of a struct");
        Assert.Contains(model.Variables, v => v.Label == "Motor");
    }

    [Fact]
    public void DuplicateDeviceTag_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "IOMapping").Cell(3, 1).Value = "X000");

        var model = AssertWarned(result, "IOMapping", 3, "DeviceTag \"X000\" is already used at row 2; row skipped");
        Assert.Equal(6, model.PhysicalIOs.Count);
    }

    // ---- Rule 2: data types, depth, loops ---------------------------------------------------------

    [Fact]
    public void UnknownStructDataType_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "StructData").Cell(12, 3).Value = "Boolean");

        var model = AssertWarned(result, "StructData", 12, "DataType \"Boolean\"");
        Assert.Equal("Boolean", model.Structs.Single(s => s.Name == "Motor").Signals[0].DataType);
    }

    [Fact]
    public void UnknownVariableDataType_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(2, 2).Value = "Pump");

        var model = AssertWarned(result, "Variables", 2, "DataType \"Pump\"");
        var auto = Variable(model, "G_AutoMode");
        Assert.Equal("Pump", auto.DataType);
        Assert.False(auto.IsStruct);
        Assert.Equal("MR2000", auto.Address);
    }

    [Fact]
    public void BadVarType_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "StructData").Cell(12, 4).Value = "InOut");

        var model = AssertWarned(result, "StructData", 12, "VarType \"InOut\"");
        Assert.Equal("Var", model.Structs.Single(s => s.Name == "Motor").Signals[0].VarType);
    }

    [Fact]
    public void NestingDeeperThanThreeLevels_IsReported()
    {
        // Station -> Gripper -> CylUnit -> Valve spans 4 levels.
        var row = 0;
        var result = ReadTemplate(wb => row = AppendRow(Sheet(wb, "StructData"), "Station", "Grip", "Gripper", "Var"));

        AssertWarned(result, "StructData", row, "Nesting reaches 4 levels");
    }

    [Fact]
    public void NestingLoop_IsReported()
    {
        // Valve -> CylUnit -> Valve.
        var result = ReadTemplate(wb => AppendRow(Sheet(wb, "StructData"), "Valve", "Owner", "CylUnit", "Var"));

        Assert.False(result.Ok);
        Assert.Contains(result.Issues, issue => issue.Sheet == "StructData" && issue.Blocking && issue.Message.Contains("loop"));
    }

    [Fact]
    public void StructContainingItself_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "StructData").Cell(12, 3).Value = "Motor");

        AssertBlocked(result, "StructData", 12, "cannot contain itself");
    }

    // ---- Rule 3: system structs -------------------------------------------------------------------

    [Fact]
    public void SystemStructHoldingAStruct_IsReported()
    {
        var row = 0;
        var result = ReadTemplate(wb => row = AppendRow(Sheet(wb, "StructData"), "Unit Station", "Valve", "Valve", "Var"));

        AssertWarned(result, "StructData", row, "\"Unit Station\" is a system struct");
    }

    [Fact]
    public void SystemStructInsideAStruct_IsReported()
    {
        var result = ReadTemplate(wb =>
        {
            AppendRow(Sheet(wb, "StructData"), "MacroPort", "Start", "Bool", "Input");
            Sheet(wb, "StructData").Cell(12, 3).Value = "MacroPort";
        });

        AssertWarned(result, "StructData", 12, "\"MacroPort\" is a system struct and should not be used inside \"Motor\"");
    }

    [Fact]
    public void UnitStationVariable_IsAnOrdinaryStructVariable()
    {
        var model = ReadTemplate().Workbook!;

        var unitStation = model.Structs.Single(s => s.Name == "Unit Station");
        Assert.Equal(
            new[] { "originBaseAddr", "autoBaseAddr", "flagOrigin", "flagAuto", "flagManual", "flagError", "btnStart", "hmiStop", "btnReset", "eStop", "outHomed" },
            unitStation.Signals.Select(s => s.Name));
        var unit = Variable(model, "UNIT_Main");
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
        Assert.Equal("Unit Station", Variable(result.Workbook, "UNIT_Main").DataType);
    }

    [Fact]
    public void StructNotListedInStructData_IsReportedEvenForSystemStructs_AndItsSheetIsKept()
    {
        // Every struct should be in the workbook; the app does not supply Unit Station on its own.
        var result = ReadTemplate(wb => Sheet(wb, "StructData").Rows(14, 24).Delete());

        var model = AssertWarned(result, "Unit Station", 0, "\"Unit Station\" is not a struct in StructData");
        var unit = Variable(model, "UNIT_Main");
        Assert.True(unit.IsStruct);
        Assert.Equal("Unit Station", unit.DataType);
        Assert.Equal("MR3004", unit.SignalAddresses["btnStart"]);
        Assert.Equal(11, unit.SignalAddresses.Count);
    }

    // ---- Struct sheets ----------------------------------------------------------------------------

    [Fact]
    public void ColumnThatIsNotASignal_IsKeptAsWritten()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Gripper").Cell(1, 9).Value = "VacFull");

        var model = AssertWarned(result, "Gripper", 1, "\"VacFull\" is not a signal of struct \"Gripper\"");
        var grp = Variable(model, "GRP_Pick");
        Assert.Equal("MR105", grp.SignalAddresses["VacFull"]);
        Assert.Equal(string.Empty, grp.SignalAddresses["VacOk"]);
    }

    [Fact]
    public void ColumnForANestedStruct_IsIgnored()
    {
        var result = ReadTemplate(wb =>
        {
            Sheet(wb, "Gripper").Cell(1, 10).Value = "Cyl";
            Sheet(wb, "Gripper").Cell(2, 10).Value = "MR900";
        });

        var model = AssertWarned(result, "Gripper", 1, "\"Cyl\" is a struct member");
        Assert.False(Variable(model, "GRP_Pick").SignalAddresses.ContainsKey("Cyl"));
    }

    [Fact]
    public void ColumnListedTwice_KeepsTheFirst()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Gripper").Cell(1, 4).Value = "Cyl.Valve.CoilA");

        var model = AssertWarned(result, "Gripper", 1, "appears twice; column D ignored");
        var grp = Variable(model, "GRP_Pick");
        Assert.Equal("MR100", grp.SignalAddresses["Cyl.Valve.CoilA"]);
        Assert.Equal(string.Empty, grp.SignalAddresses["Cyl.Valve.CoilB"]);
    }

    [Fact]
    public void ColumnWithoutHeader_IsIgnored()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Gripper").Cell(2, 10).Value = "MR901");

        AssertWarned(result, "Gripper", 1, "Column J has no header");
    }

    [Fact]
    public void AppVarType_MarksAppOnlyMembersAndTheirValuesMayRepeat()
    {
        var result = ReadTemplate(wb =>
        {
            AppendRow(Sheet(wb, "StructData"), "Alarm", "Active", "Bool", "Var");
            AppendRow(Sheet(wb, "StructData"), "Alarm", "Device", "String", "app");
            var sheet = wb.AddWorksheet("Alarm");
            sheet.Cell(1, 1).Value = "Label";
            sheet.Cell(1, 2).Value = "Comment";
            sheet.Cell(1, 3).Value = "Active";
            sheet.Cell(1, 4).Value = "Device";
            AppendRow(sheet, "Err1", "", "MR7000", "CY_Push");
            AppendRow(sheet, "Err2", "", "MR7001", "CY_Push");
        });

        Assert.True(result.Ok, string.Join("\n", result.Issues));
        Assert.Empty(result.Issues);
        var model = result.Workbook!;
        Assert.Equal(new[] { "Var", "App" }, model.Structs.Single(s => s.Name == "Alarm").Signals.Select(s => s.VarType));
        Assert.Equal("CY_Push", Variable(model, "Err2").SignalAddresses["Device"]);
    }

    [Fact]
    public void AppVarTypeOnAStructMember_IsReadAsVar()
    {
        var row = 0;
        var result = ReadTemplate(wb => row = AppendRow(Sheet(wb, "StructData"), "Station", "Valve", "Valve", "App"));

        var model = AssertWarned(result, "StructData", row, "VarType App is for basic-type signals");
        Assert.Equal("Var", model.Structs.Single(s => s.Name == "Station").Signals[0].VarType);
    }

    [Fact]
    public void SheetForAStructMissingFromStructData_IsReadAsListed()
    {
        var result = ReadTemplate(wb =>
        {
            var sheet = wb.AddWorksheet("Pump");
            sheet.Cell(1, 1).Value = "Label";
            sheet.Cell(1, 2).Value = "Comment";
            sheet.Cell(1, 3).Value = "Run";
            sheet.Cell(2, 1).Value = "PUMP1";
            sheet.Cell(2, 3).Value = "MR4000";
        });

        var model = AssertWarned(result, "Pump", 0, "\"Pump\" is not a struct in StructData");
        var pump = Variable(model, "PUMP1");
        Assert.True(pump.IsStruct);
        Assert.Equal("Pump", pump.DataType);
        Assert.Equal("MR4000", pump.SignalAddresses["Run"]);
    }

    [Fact]
    public void OtherSheets_AreIgnored()
    {
        var result = ReadTemplate(wb => wb.AddWorksheet("Notes").Cell(1, 1).Value = "Ghi chú");

        Assert.True(result.Ok);
        Assert.Empty(result.Issues);
    }

    [Fact]
    public void StructVariableInVariablesSheet_IsKeptWithoutAddresses()
    {
        var row = 0;
        var result = ReadTemplate(wb => row = AppendRow(Sheet(wb, "Variables"), "CY_New", "CylUnit", "MR950", ""));

        var model = AssertWarned(result, "Variables", row, "struct variables go on sheet \"CylUnit\"");
        var added = Variable(model, "CY_New");
        Assert.True(added.IsStruct);
        Assert.All(added.SignalAddresses.Values, value => Assert.Equal(string.Empty, value));
        Assert.Equal(5, added.SignalAddresses.Count);
    }

    [Fact]
    public void StructVariableInVariablesSheet_AlsoOnItsSheet_TakesTheSheet()
    {
        var row = 0;
        var result = ReadTemplate(wb => row = AppendRow(Sheet(wb, "Variables"), "CY_Push", "CylUnit", "", ""));

        var model = AssertWarned(result, "Variables", row, "already declared at CylUnit row 2; row skipped");
        Assert.Equal("MR106", Variable(model, "CY_Push").SignalAddresses["Valve.CoilA"]);
    }

    [Fact]
    public void DottedLabelInVariables_IsSkipped()
    {
        var row = 0;
        var result = ReadTemplate(wb => row = AppendRow(Sheet(wb, "Variables"), "GRP_Pick.VacOn", "Bool", "MR950", ""));

        var model = AssertWarned(result, "Variables", row, "has a dot");
        Assert.DoesNotContain(model.Variables, v => v.Label.Contains('.'));
    }

    // ---- Rule 6: addresses unique across the workbook ---------------------------------------------

    [Fact]
    public void AddressUsedInAStructSheetAndIOMapping_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Gripper").Cell(2, 3).Value = "R000");

        AssertWarned(result, "IOMapping", 2, "Address \"R000\" is already used at Gripper row 2");
    }

    [Fact]
    public void AddressUsedInTwoStructSheets_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "CylUnit").Cell(3, 3).Value = "MR100");

        AssertWarned(result, "CylUnit", 3, "Address \"MR100\" is already used at Gripper row 2");
    }

    [Fact]
    public void AddressUsedTwiceInVariables_IsReportedWithoutCase()
    {
        var result = ReadTemplate(wb => Sheet(wb, "Variables").Cell(3, 3).Value = "mr2000");

        AssertWarned(result, "Variables", 3, "already used at Variables row 2");
    }

    // ---- IOMapping ---------------------------------------------------------------------------------

    [Fact]
    public void BadDirection_IsReported()
    {
        var result = ReadTemplate(wb => Sheet(wb, "IOMapping").Cell(4, 3).Value = "InOut");

        var model = AssertWarned(result, "IOMapping", 4, "should be Input or Output");
        Assert.Equal("InOut", model.PhysicalIOs[2].Direction);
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

    // ---- Warnings and blocking ---------------------------------------------------------------------

    [Fact]
    public void StructDataWarnings_DoNotStopVariablesFromBeingRead()
    {
        var result = ReadTemplate(wb =>
        {
            Sheet(wb, "StructData").Cell(8, 3).Value = "Boolean";
            Sheet(wb, "Variables").Cell(2, 2).Value = "Pump";
        });

        AssertWarned(result, "StructData", 8, "DataType \"Boolean\"");
        AssertWarned(result, "Variables", 2, "DataType \"Pump\"");
    }

    [Fact]
    public void BlockingIssue_RefusesTheFileButStillListsWarnings()
    {
        var result = ReadTemplate(wb =>
        {
            Sheet(wb, "Meta").Cell(2, 2).Value = "3.0";
            Sheet(wb, "Variables").Cell(3, 3).Value = "MR2000";
        });

        AssertBlocked(result, "Meta", 2, "not supported");
        AssertHas(result, "Variables", 3, "already used", blocking: false);
    }

    [Fact]
    public void Issues_AreOrderedBySheetThenRow_StructSheetsBetweenVariablesAndIOMapping()
    {
        var result = ReadTemplate(wb =>
        {
            Sheet(wb, "IOMapping").Cell(4, 3).Value = "InOut";
            Sheet(wb, "Motor").Cell(1, 4).Value = "Trip";
            Sheet(wb, "Variables").Cell(3, 2).Value = "Pump";
            Sheet(wb, "Meta").Cell(4, 2).Value = "Omron";
            Sheet(wb, "Gripper").Cell(1, 9).Value = "VacFull";
        });

        Assert.Equal(
            new[] { ("Meta", 4), ("Variables", 3), ("Gripper", 1), ("Motor", 1), ("IOMapping", 4) },
            result.Issues.Select(issue => (issue.Sheet, issue.Row)));
    }

    // ---- Struct sheet names -----------------------------------------------------------------------

    [Fact]
    public void StructSheetNames_FitExcelRules()
    {
        var names = WorkbookFormat.StructSheetNames(new[]
        {
            "Cylinder", "A/B", "Variables", new string('X', 40), new string('X', 35), "Unit Station"
        });

        Assert.Equal("Cylinder", names["Cylinder"]);
        Assert.Equal("A_B", names["A/B"]);
        Assert.Equal("Variables~2", names["Variables"]);
        Assert.Equal(new string('X', 31), names[new string('X', 40)]);
        Assert.Equal(new string('X', 29) + "~2", names[new string('X', 35)]);
        Assert.Equal("Unit Station", names["Unit Station"]);
    }
}
