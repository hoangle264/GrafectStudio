using System;
using System.IO;
using System.Linq;
using System.Text.Json;
using ClosedXML.Excel;
using GrafcetStudio.App.Workbook;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>
/// The sample workbook plus the 4-station example of "Quan he Flow v2.xlsx" (VC moves the parts, T1-T4 work on them),
/// written in the compact form of docs/DESIGN_FLOW_RELATIONS.md. Each test breaks one rule in memory.
/// </summary>
public class FlowRelationsReaderTests
{
    private static readonly string TemplatePath = Path.Combine(FindRepoRoot(), "docs", "samples", "excel", "GrafcetStudio_Variables_Template.xlsx");

    private static string FindRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "GrafectStudio.sln"))) dir = dir.Parent;
        return dir?.FullName ?? throw new InvalidOperationException("Repository root (GrafectStudio.sln) not found.");
    }

    private static readonly string[] ExternalSignals =
        { "Auto_LanDau", "HMI_NgungNap", "HMI_Bypass_T2", "X_CoSP_T2", "X_CoSP_T3", "X_CoSP_T4", "SP_NG_T3" };

    // Relations rows start at row 2: Case, Source, Signal, OnOff, Targets, Var, Comment. The sheet has no OrGroup
    // column, as in files made before it (tests that need it add the header). Rows 13-18 were Skip rows before v2.
    private static readonly string[][] ExampleRelations =
    {
        new[] { "", "VC", "Done", "ON", "T1,T2,T3,T4", "Start", "VC moved one step" },                 // 2
        new[] { "", "T1", "Done", "ON", "VC", "Start", "Wait for all four stations" },                    // 3
        new[] { "", "T2", "Done", "ON", "VC", "Start", "" },                                              // 4
        new[] { "", "T3", "Done", "ON", "VC", "Start", "" },                                              // 5
        new[] { "", "T4", "Done", "ON", "VC", "Start", "" },                                              // 6
        new[] { "", "VC", "Busy", "OFF", "T1,T2,T3,T4", "Interlock", "Not while VC moves" },             // 7
        new[] { "", "T1", "Busy", "OFF", "VC", "Interlock", "" },                                         // 8
        new[] { "", "T2", "Busy", "OFF", "VC", "Interlock", "" },                                         // 9
        new[] { "", "T3", "Busy", "OFF", "VC", "Interlock", "" },                                         // 10
        new[] { "", "T4", "Busy", "OFF", "VC", "Interlock", "" },                                         // 11
        new[] { "Lần đầu", "Ngoài", "Auto_LanDau", "ON", "T1,T2,T3,T4", "Start", "Stations finish first" }, // 12
        new[] { "Ngừng nạp", "Ngoài", "HMI_NgungNap", "ON", "T1", "Interlock", "" },                          // 13
        new[] { "Không có SP", "External", "X_CoSP_T2", "OFF", "T2", "Interlock", "" },                       // 14
        new[] { "Không có SP", "External", "X_CoSP_T3", "OFF", "T3", "Interlock", "" },                       // 15
        new[] { "Không có SP", "External", "X_CoSP_T4", "OFF", "T4", "Interlock", "" },                       // 16
        new[] { "SP NG", "External", "SP_NG_T3", "", "T3", "Interlock", "" },                                  // 17
        new[] { "Bypass trạm", "External", "HMI_Bypass_T2", "ON", "T2", "Interlock", "" },                    // 18
    };

    /// <summary>Template + struct Flow + flow variables + external signals + the three relation sheets.</summary>
    private static XLWorkbook Example()
    {
        var workbook = new XLWorkbook(TemplatePath);
        var structData = workbook.Worksheet("StructData");
        foreach (var (signal, varType, comment) in new[]
                 {
                     ("Start", "Input", "Allowed to start"), ("Interlock", "Input", "Allowed to run"), ("Skip", "Input", "Skip, report Done"),
                     ("Busy", "Output", "Running"), ("Done", "Output", "Finished"), ("M1", "Output", "Milestone 1"), ("M2", "Output", "Milestone 2")
                 })
            Append(structData, "Flow", signal, "Bool", varType, comment);

        var flowSheet = workbook.AddWorksheet("Flow");
        flowSheet.Cell(1, 1).Value = "Label";
        flowSheet.Cell(1, 2).Value = "Comment";
        foreach (var code in new[] { "VC", "T1", "T2", "T3", "T4" }) Append(flowSheet, code, "");

        var variables = workbook.Worksheet("Variables");
        for (var i = 0; i < ExternalSignals.Length; i++) Append(variables, ExternalSignals[i], "Bool", "MR" + (7000 + i), "signal " + i);

        var flows = workbook.AddWorksheet("Flows");
        Append(flows, "FlowCode", "Name", "Task", "Comment", "Diagram");
        Append(flows, "VC", "Transfer", "Move every part one step", "", "");
        Append(flows, "T1", "Station 1 - Load", "Load a blank", "", "");
        Append(flows, "T2", "Station 2 - Assemble", "Fit the part", "", "Station2");
        Append(flows, "T3", "Station 3 - Camera", "Inspect OK/NG", "", "");
        Append(flows, "T4", "Station 4 - Unload", "Unload to OK or NG chute", "", "");

        var relations = workbook.AddWorksheet("Relations");
        Append(relations, "Case", "Source", "Signal", "OnOff", "Targets", "Var", "Comment");
        foreach (var row in ExampleRelations) Append(relations, row);

        var cases = workbook.AddWorksheet("Cases");
        Append(cases, "Case", "When", "Required");
        Append(cases, "Bình thường", "Auto, running", "VC moves, stations work");
        Append(cases, "Lần đầu", "Just entered Auto", "Stations finish first");
        Append(cases, "Không có SP", "Empty nest", "Station skips");
        Append(cases, "SP NG", "Part already NG", "T3 skips");
        Append(cases, "Bypass trạm", "Station off on HMI", "T2 skips");
        Append(cases, "Ngừng nạp", "End of shift", "T1 skips");
        return workbook;
    }

    private static int Append(IXLWorksheet sheet, params string[] values)
    {
        var row = (sheet.LastRowUsed()?.RowNumber() ?? 0) + 1;
        for (var column = 0; column < values.Length; column++) sheet.Cell(row, column + 1).Value = values[column];
        return row;
    }

    private static FlowRelationsReadResult Read(Action<XLWorkbook>? edit = null)
    {
        using var workbook = Example();
        edit?.Invoke(workbook);
        return FlowRelationsReader.Read(workbook);
    }

    private static string List(FlowRelationsReadResult result) => string.Join("\n", result.Issues.Select(i => $"[{i.Severity} #{i.Check}] {i}"));

    private static FlowIssue AssertIssue(FlowRelationsReadResult result, string severity, int check, string sheet, int row, string fragment)
    {
        Assert.True(result.Ok, List(result));
        var issue = result.Issues.FirstOrDefault(i => i.Severity == severity && i.Check == check && i.Sheet == sheet && i.Row == row
                                                      && i.Message.Contains(fragment, StringComparison.OrdinalIgnoreCase));
        Assert.True(issue is not null, $"Expected {severity} #{check} {sheet} row {row} \"{fragment}\"; got:\n{List(result)}");
        return issue!;
    }

    private static void SetRelation(XLWorkbook workbook, int row, int column, string value) =>
        workbook.Worksheet("Relations").Cell(row, column).Value = value;

    [Fact]
    public void Example_ReadsWithoutErrorsOrWarnings()
    {
        var result = Read();

        Assert.True(result.Ok, List(result));
        Assert.True(result.HasSheets);
        Assert.True(result.VariablesRead);
        Assert.DoesNotContain(result.Issues, i => i.Severity != FlowRelationsFormat.Note);
        var model = result.Model!;
        Assert.Equal(new[] { "VC", "T1", "T2", "T3", "T4" }, model.Flows.Select(f => f.Code));
        Assert.Equal("Station2", model.Flows[2].Diagram);
        Assert.Equal("Bình thường", model.NormalCase);
        Assert.Equal(ExampleRelations.Length, model.Relations.Count);

        var first = model.Relations[0];
        Assert.Equal(("Bình thường", "VC", false, "Done", true, "Start"), (first.Case, first.Source, first.External, first.Signal, first.On, first.Var));
        Assert.Equal(new[] { "T1", "T2", "T3", "T4" }, first.Targets);

        var external = model.Relations.Single(r => r.Row == 12);
        Assert.True(external.External);
        Assert.Equal(FlowRelationsFormat.ExternalSource, external.Source);
        Assert.True(model.Relations.Single(r => r.Row == 17).On); // empty OnOff = ON

        Assert.Equal(ExternalSignals.OrderBy(s => s), model.ExternalSignals.Select(s => s.Name).OrderBy(s => s));
        Assert.All(model.ExternalSignals, s => Assert.True(s.Declared));
        Assert.Equal("MR7000", model.ExternalSignals.Single(s => s.Name == "Auto_LanDau").Address);
        // A struct Flow made before v2 keeps its Skip member, with no finding: it is just one more signal.
        Assert.Equal(new[] { "Start", "Interlock", "Skip", "Busy", "Done", "M1", "M2" }, model.FlowSignals.Select(s => s.Name));
        Assert.All(model.Relations, r => Assert.Equal(string.Empty, r.OrGroup)); // no OrGroup column
    }

    [Fact]
    public void Example_SerializesForTheWebSide()
    {
        var json = FlowRelationsMessage.Read("r1", "C:/x.xlsx", Read(wb => OrGroups(wb, (3, "G4"))));
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        Assert.True(root.GetProperty("ok").GetBoolean());
        Assert.Equal("VC", root.GetProperty("model").GetProperty("flows")[0].GetProperty("code").GetString());
        var relations = root.GetProperty("model").GetProperty("relations");
        Assert.Equal("Start", relations[0].GetProperty("var").GetString());
        Assert.Equal("", relations[0].GetProperty("orGroup").GetString());
        Assert.Equal("G4", relations[1].GetProperty("orGroup").GetString());
        Assert.True(root.GetProperty("issues").GetArrayLength() > 0);
        Assert.Equal("warning", root.GetProperty("issues")[0].GetProperty("severity").GetString());
        Assert.Equal(9, root.GetProperty("sheets").GetProperty("relations")[0].GetProperty("cells").GetArrayLength());
    }

    [Fact]
    public void NoRelationSheets_IsNotAnError()
    {
        using var workbook = new XLWorkbook(TemplatePath);
        var result = FlowRelationsReader.Read(workbook);
        Assert.False(result.HasSheets);
        Assert.False(result.Ok);
        Assert.Empty(result.Issues);
    }

    [Fact]
    public void MissingSheet_OrWrongHeader_LeavesNoModel()
    {
        var missing = Read(wb => wb.Worksheet("Cases").Delete());
        Assert.False(missing.Ok);
        Assert.Contains(missing.Issues, i => i.Blocking && i.Message.Contains("\"Cases\" is missing"));

        var header = Read(wb => wb.Worksheet("Relations").Cell(1, 5).Value = "Target");
        Assert.False(header.Ok);
        Assert.Contains(header.Issues, i => i.Blocking && i.Sheet == "Relations" && i.Message.Contains("\"Targets\""));
    }

    [Fact]
    public void DiagramColumn_IsOptional()
    {
        var result = Read(wb => wb.Worksheet("Flows").Column(5).Clear());
        Assert.True(result.Ok, List(result));
        Assert.All(result.Model!.Flows, f => Assert.Equal(string.Empty, f.Diagram));
    }

    [Fact]
    public void Check1_SourceOrTargetNotAFlow()
    {
        var result = Read(wb => { SetRelation(wb, 2, 5, "T1,Macro_Load"); SetRelation(wb, 3, 2, "T9"); });
        AssertIssue(result, "error", 1, "Relations", 2, "Target \"Macro_Load\"");
        AssertIssue(result, "error", 1, "Relations", 3, "Source \"T9\"");
        Assert.Equal(new[] { "T1" }, result.Model!.Relations.Single(r => r.Row == 2).Targets);
        Assert.DoesNotContain(result.Model.Relations, r => r.Row == 3);
    }

    [Fact]
    public void Check2And3_BadVarOrOnOff()
    {
        var result = Read(wb => { SetRelation(wb, 2, 6, "Enable"); SetRelation(wb, 3, 4, "1"); });
        AssertIssue(result, "error", 2, "Relations", 2, "Var \"Enable\"");
        AssertIssue(result, "error", 3, "Relations", 3, "OnOff \"1\"");
        Assert.DoesNotContain(result.Model!.Relations, r => r.Row is 2 or 3);
    }

    [Fact]
    public void Check4_CaseNotDeclared()
    {
        var result = Read(wb => SetRelation(wb, 13, 1, "Đổi mã"));
        var issue = AssertIssue(result, "error", 4, "Relations", 13, "\"Đổi mã\"");
        Assert.Equal(new[] { "T1" }, issue.Flows);
    }

    [Fact]
    public void Check5_UndeclaredSignals()
    {
        var result = Read(wb => { SetRelation(wb, 12, 3, "Auto_First"); SetRelation(wb, 2, 3, "M9"); });
        AssertIssue(result, "error", 5, "Relations", 12, "\"Auto_First\" is not a variable");
        AssertIssue(result, "error", 5, "Relations", 2, "Flow VC has no signal \"M9\"");
        Assert.False(result.Model!.ExternalSignals.Single(s => s.Name == "Auto_First").Declared);
    }

    [Fact]
    public void Check5_StructSignalPathCountsAsDeclared()
    {
        var result = Read(wb => SetRelation(wb, 12, 3, "cy_push.valve.coila"));
        Assert.DoesNotContain(result.Issues, i => i.Check == 5);
        Assert.Equal("CY_Push.Valve.CoilA", result.Model!.ExternalSignals.Single(s => s.Name.StartsWith("CY_")).Name);
    }

    [Fact]
    public void Check6_WaitCycleWithoutTheFirstRunCase()
    {
        var result = Read(wb => wb.Worksheet("Relations").Row(12).Delete());
        var issue = AssertIssue(result, "error", 6, "Relations", 2, "Wait cycle: VC waits for T1 waits for VC");
        Assert.Equal(new[] { "VC", "T1", "T2", "T3", "T4" }, issue.Flows);
    }

    [Fact]
    public void Check6_FlowWaitingOnAStuckFlowIsReported()
    {
        var result = Read(wb =>
        {
            wb.Worksheet("Relations").Row(12).Delete();
            Append(wb.Worksheet("Flows"), "T5", "Station 5", "", "", "");
            Append(wb.Worksheet("Flow"), "T5", "");
            Append(wb.Worksheet("Relations"), "", "T4", "Done", "ON", "T5", "Start", "");
        });
        var issue = AssertIssue(result, "error", 6, "Flows", 7, "Flow T5 can never start");
        Assert.Contains("T4", issue.Flows);
    }

    [Fact]
    public void Check7And8_IncompleteRowAndSelfWait()
    {
        var result = Read(wb =>
        {
            Append(wb.Worksheet("Relations"), "", "VC", "", "ON", "T1", "Start", "");
            Append(wb.Worksheet("Relations"), "", "T2", "M1", "ON", "T2", "Interlock", "");
        });
        AssertIssue(result, "warning", 7, "Relations", 19, "no Signal");
        AssertIssue(result, "warning", 8, "Relations", 20, "Flow T2 waits for its own signal M1");
    }

    [Fact]
    public void Check9_ContradictoryConditions()
    {
        var result = Read(wb =>
        {
            Append(wb.Worksheet("Relations"), "", "VC", "Busy", "ON", "T1", "Start", "");
            Append(wb.Worksheet("Relations"), "Lần đầu", "Ngoài", "Auto_LanDau", "OFF", "T2", "Interlock", "");
        });
        AssertIssue(result, "warning", 9, "Relations", 2, "Flow T1 needs both VC.Done and VC.Busy");
        AssertIssue(result, "warning", 9, "Relations", 7, "Flow T1 needs both VC.Busy and NOT VC.Busy");
        AssertIssue(result, "warning", 9, "Relations", 12, "Flow T2 needs both Auto_LanDau and NOT Auto_LanDau in case Lần đầu");
    }

    [Fact]
    public void Check10_CaseWithoutRelations()
    {
        var result = Read(wb => Append(wb.Worksheet("Cases"), "Dừng giữa chu kỳ", "Stop while VC moves", "VC finishes its move"));
        AssertIssue(result, "warning", 10, "Cases", 8, "\"Dừng giữa chu kỳ\" has no relation");
    }

    [Fact]
    public void Check2_SkipIsNoLongerAVar()
    {
        var result = Read(wb => SetRelation(wb, 13, 6, "Skip"));
        var issue = AssertIssue(result, "error", 2, "Relations", 13, "Var \"Skip\" must be Start, Interlock or Wait.");
        Assert.Equal(new[] { "T1" }, issue.Flows);
        Assert.DoesNotContain(result.Model!.Relations, r => r.Row == 13);
        Assert.DoesNotContain(result.Issues, i => i.Check == 11);
    }

    // ---- Wait points (docs/DESIGN_FLOW_RELATIONS_V2.md, section 5) --------------------------------------------

    /// <summary>Adds the OrGroup and Step headers (columns H, I) and appends Relations rows from row 19 on.</summary>
    private static void WaitRows(XLWorkbook workbook, params string[][] rows)
    {
        var sheet = workbook.Worksheet("Relations");
        sheet.Cell(1, 8).Value = "OrGroup";
        sheet.Cell(1, 9).Value = "Step";
        foreach (var row in rows) Append(sheet, row);
    }

    [Fact]
    public void Wait_IsReadWithItsStep()
    {
        var result = Read(wb => WaitRows(wb,
            new[] { "", "T2", "s2.done", "ON", "T3", "wait", "T2 put the part down", "", "2" },   // 19
            new[] { "Lần đầu", "External", "X_CoSP_T3", "ON", "T3", "Wait", "", "", " 2 " })); // 20

        Assert.True(result.Ok, List(result));
        Assert.DoesNotContain(result.Issues, i => i.Severity != "note" && i.Sheet == "Relations" && i.Row >= 19);
        var wait = result.Model!.Relations.Single(r => r.Row == 19);
        Assert.Equal(("Wait", "S2.Done", 2), (wait.Var, wait.Signal, wait.Step));
        Assert.Equal(2, result.Model.Relations.Single(r => r.Row == 20).Step);
        Assert.Equal(0, result.Model.Relations.Single(r => r.Row == 2).Step);
        Assert.Contains("\"step\":2", FlowRelationsMessage.Read("r1", "C:/x.xlsx", result));
    }

    [Fact]
    public void Check16_WaitNeedsAStep_AndStepsAreOnlyForWait()
    {
        var result = Read(wb => WaitRows(wb,
            new[] { "", "T2", "S2.Done", "ON", "T3", "Wait", "", "", "" },    // 19: no step
            new[] { "", "T2", "S2.Done", "ON", "T3", "Wait", "", "", "x" },   // 20: not a step number
            new[] { "", "T2", "Done", "ON", "T3", "Start", "", "", "2" },     // 21: a step on a Start row
            new[] { "", "T2", "S2.Done", "ON", "T4", "Start", "", "", "" },   // 22: a step signal on a Start row
            new[] { "", "T2", "M9", "ON", "T3", "Wait", "", "", "2" }));      // 23: unknown signal

        AssertIssue(result, "error", 16, "Relations", 19, "Var Wait needs column Step: the step of T3 that waits");
        AssertIssue(result, "error", 16, "Relations", 20, "Step \"x\" must be a step number");
        AssertIssue(result, "error", 16, "Relations", 21, "Step \"2\" is only for Var Wait");
        AssertIssue(result, "error", 16, "Relations", 22, "Signal S2.Done (\"T2 has finished step 2\") is only for Var Wait");
        AssertIssue(result, "error", 5, "Relations", 23, "a step it has finished is S<n>.Done");
        Assert.DoesNotContain(result.Model!.Relations, r => r.Row is 19 or 20);
    }

    [Fact]
    public void Check14_OrGroupsAreCountedPerWaitPoint()
    {
        var result = Read(wb => WaitRows(wb,
            new[] { "", "T2", "S2.Done", "ON", "T3", "Wait", "", "G1", "2" },   // 19
            new[] { "", "T4", "S1.Done", "ON", "T3", "Wait", "", "G1", "2" },   // 20: ORed with 19 (same step)
            new[] { "", "T1", "S3.Done", "ON", "T3", "Wait", "", "G1", "3" })); // 21: alone at step 3

        AssertIssue(result, "warning", 14, "Relations", 21, "OrGroup \"G1\" has only one row (T3.Wait[S3])");
        Assert.DoesNotContain(result.Issues, i => i.Check == 14 && i.Row is 19 or 20);
    }

    [Fact]
    public void Check19_WaitPointsWaitingForEachOther()
    {
        var result = Read(wb => WaitRows(wb,
            new[] { "", "T2", "S2.Done", "ON", "T3", "Wait", "", "", "2" },   // 19
            new[] { "", "T3", "S1.Done", "ON", "T2", "Wait", "", "", "3" })); // 20

        var issue = AssertIssue(result, "warning", 19, "Relations", 19, "Wait points wait for each other: T2 waits for T3 waits for T2");
        Assert.Equal(new[] { "T2", "T3" }, issue.Flows);
        // Wait points never decide whether a flow can start (check 6).
        Assert.DoesNotContain(result.Issues, i => i.Check == 6);
    }

    [Fact]
    public void Check19_AHandshakeOfMilestonesIsNotReported()
    {
        // T2 holds M1 until T3 has taken the part, T3 waits for it and holds its own M1 until T2 left: the intended pattern.
        var handshake = new[]
        {
            new[] { "", "T3", "M1", "ON", "T2", "Wait", "", "", "3" },    // 19
            new[] { "", "T2", "M1", "ON", "T3", "Wait", "", "", "2" },    // 20
            new[] { "", "T2", " m1 ", "OFF", "T3", "Wait", "", "", "5" }  // 21
        };
        Assert.DoesNotContain(Read(wb => WaitRows(wb, handshake)).Issues, i => i.Check == 19);

        // Without the OFF row it is still a handshake (an incomplete one: the app says which row is missing).
        Assert.DoesNotContain(Read(wb => WaitRows(wb, handshake[0], handshake[1])).Issues, i => i.Check == 19);

        // A milestone one way and a finished step the other way is not one.
        var mixed = Read(wb => WaitRows(wb, handshake[0], new[] { "", "T2", "S2.Done", "ON", "T3", "Wait", "", "", "2" }));
        AssertIssue(mixed, "warning", 19, "Relations", 19, "T2 waits for T3 waits for T2");
    }

    [Fact]
    public void Check19_AHandshakeDoesNotHideAnotherCycle()
    {
        var result = Read(wb => WaitRows(wb,
            new[] { "", "T3", "M1", "ON", "T2", "Wait", "", "", "3" },       // 19
            new[] { "", "T2", "M1", "ON", "T3", "Wait", "", "", "2" },       // 20
            new[] { "", "T3", "S1.Done", "ON", "T2", "Wait", "", "", "1" },  // 21
            new[] { "", "T2", "S2.Done", "ON", "T3", "Wait", "", "", "4" })); // 22
        AssertIssue(result, "warning", 19, "Relations", 21, "T2 waits for T3 waits for T2");
    }

    // ---- OrGroup (docs/DESIGN_FLOW_RELATIONS_V2.md) -------------------------------------------------------

    /// <summary>Adds the OrGroup header (column H) and puts each group name on its Relations row.</summary>
    private static void OrGroups(XLWorkbook workbook, params (int Row, string Group)[] rows)
    {
        var sheet = workbook.Worksheet("Relations");
        sheet.Cell(1, 8).Value = "OrGroup";
        foreach (var (row, group) in rows) sheet.Cell(row, 8).Value = group;
    }

    [Fact]
    public void OrGroup_IsReadWhenItsHeaderIsThere()
    {
        var result = Read(wb => OrGroups(wb, (3, "G1"), (4, " g1 ")));
        Assert.True(result.Ok, List(result));
        var model = result.Model!;
        Assert.Equal("G1", model.Relations.Single(r => r.Row == 3).OrGroup);
        Assert.Equal("g1", model.Relations.Single(r => r.Row == 4).OrGroup);
        Assert.Equal(string.Empty, model.Relations.Single(r => r.Row == 5).OrGroup);
        Assert.Equal("", result.Sheets!.Relations.Single(r => r.Row == 5).Cells[7]);
        // G1 and " g1 " are the same group: two rows, so no check 14.
        Assert.DoesNotContain(result.Issues, i => i.Severity != FlowRelationsFormat.Note);

        // Without its header column H is not read, whatever it holds.
        var noHeader = Read(wb => wb.Worksheet("Relations").Cell(3, 8).Value = "G1");
        Assert.Equal(string.Empty, noHeader.Model!.Relations.Single(r => r.Row == 3).OrGroup);
    }

    [Fact]
    public void Check6_AnOrGroupWithAWayOutBreaksTheWaitCycle()
    {
        // Without the first-run case VC and the stations wait for each other. VC.Start = T1.Done OR ... OR T4.Done
        // still waits for stuck flows only, so the cycle is still there...
        var stuck = Read(wb =>
        {
            wb.Worksheet("Relations").Row(12).Delete();
            OrGroups(wb, (3, "G1"), (4, "G1"), (5, "G1"), (6, "G1"));
        });
        AssertIssue(stuck, "error", 6, "Relations", 2, "Wait cycle");

        // ...until the group has a row that can hold on its own.
        var free = Read(wb =>
        {
            wb.Worksheet("Relations").Row(12).Delete();
            OrGroups(wb, (3, "G1"), (4, "G1"), (5, "G1"), (6, "G1"));
            Append(wb.Worksheet("Relations"), "", "External", "Auto_LanDau", "ON", "VC", "Start", "", "G1");
        });
        Assert.True(free.Ok, List(free));
        Assert.DoesNotContain(free.Issues, i => i.Check == 6);
    }

    [Fact]
    public void Check9_RowsWithAlternativesInTheirGroupDoNotClash()
    {
        // VC.Busy ON for T1's Start clashes with VC.Busy OFF (its Interlock) and with VC.Done (check 9)...
        var result = Read(wb =>
        {
            Append(wb.Worksheet("Relations"), "", "VC", "Busy", "ON", "T1", "Start", "");
            Append(wb.Worksheet("Relations"), "", "External", "Auto_LanDau", "ON", "T1", "Start", "");
            OrGroups(wb, (19, "G1"), (20, "G1"));
        });
        // ...unless it is only one way among others in an OR group.
        Assert.True(result.Ok, List(result));
        Assert.DoesNotContain(result.Issues, i => i.Check == 9 && i.Flows.Contains("T1"));
    }

    [Fact]
    public void Check14_OrGroupWithOneRow()
    {
        var result = Read(wb => OrGroups(wb, (3, "G4"), (8, "G9")));
        var start = AssertIssue(result, "warning", 14, "Relations", 3,
            "OrGroup \"G4\" has only one row (VC.Start, case Bình thường): it acts as a plain AND. Typo?");
        Assert.Equal(new[] { "VC" }, start.Flows);
        AssertIssue(result, "warning", 14, "Relations", 8, "OrGroup \"G9\" has only one row (VC.Interlock)");
    }

    [Fact]
    public void Check15_OrGroupThatAlwaysHolds()
    {
        var result = Read(wb =>
        {
            Append(wb.Worksheet("Relations"), "", "T1", "Done", "OFF", "VC", "Start", "");
            OrGroups(wb, (3, "G1"), (19, "G1"));
        });
        AssertIssue(result, "warning", 15, "Relations", 3, "OrGroup \"G1\" of VC.Start (case Bình thường) is always true: it holds T1.Done OR NOT T1.Done.");
    }

    [Fact]
    public void Check12And13_NoStartAndIsolatedFlows()
    {
        var result = Read(wb =>
        {
            Append(wb.Worksheet("Flows"), "T5", "Station 5", "", "", "");
            Append(wb.Worksheet("Flows"), "T6", "Station 6", "", "", "");
            Append(wb.Worksheet("Flow"), "T5", "");
            Append(wb.Worksheet("Flow"), "T6", "");
            Append(wb.Worksheet("Relations"), "", "VC", "Busy", "OFF", "T5", "Interlock", "");
        });
        AssertIssue(result, "note", 12, "Flows", 7, "Flow T5 has no Start condition");
        AssertIssue(result, "note", 13, "Flows", 8, "Flow T6 is in no relation");
    }

    [Fact]
    public void FlowCode_MustBeAVariableOfStructFlow()
    {
        var result = Read(wb =>
        {
            wb.Worksheet("Flows").Cell(2, 1).Value = "G_AutoMode";
            Append(wb.Worksheet("Flows"), "T7", "", "", "", "");
        });
        AssertIssue(result, "error", 0, "Flows", 2, "\"G_AutoMode\" is a variable of type Bool");
        AssertIssue(result, "error", 0, "Flows", 7, "\"T7\" is not a variable");
    }

    [Fact]
    public void MissingFlowStruct_IsReportedAndDefaultSignalsAreUsed()
    {
        var result = Read(wb =>
        {
            var structData = wb.Worksheet("StructData");
            foreach (var row in structData.RowsUsed().Where(r => r.Cell(1).GetString() == "Flow").Reverse().ToList()) row.Delete();
        });
        AssertIssue(result, "error", 0, "Flows", 0, "no struct \"Flow\"");
        Assert.Equal(FlowRelationsFormat.DefaultFlowSignals, result.Model!.FlowSignals.Select(s => s.Name));
    }

    // ---- Export keeps the design sheets ---------------------------------------------------------------

    [Fact]
    public void Export_CopiesTheRelationSheetsOfTheFileItReplaces()
    {
        using var previous = Example();
        var model = VariableWorkbookReader.Read(previous).Workbook!;

        using var stream = new MemoryStream();
        using (var written = VariableWorkbookWriter.Build(model, previous)) written.SaveAs(stream);
        stream.Position = 0;
        using var back = new XLWorkbook(stream);

        var result = FlowRelationsReader.Read(back);
        Assert.True(result.Ok, List(result));
        Assert.DoesNotContain(result.Issues, i => i.Severity != FlowRelationsFormat.Note);
        Assert.Equal(ExampleRelations.Length, result.Model!.Relations.Count);
        Assert.True(VariableWorkbookReader.Read(back).Ok);
        foreach (var name in FlowRelationsFormat.SheetNames) AssertDataRowsBordered(back.Worksheet(name));
    }

    /// <summary>Every data row has thin borders on every column that has a header.</summary>
    internal static void AssertDataRowsBordered(IXLWorksheet sheet)
    {
        var lastColumn = sheet.Row(1).LastCellUsed()!.Address.ColumnNumber;
        var lastRow = sheet.LastRowUsed()!.RowNumber();
        Assert.True(lastRow >= 2, $"{sheet.Name} has no data rows");
        for (var r = 2; r <= lastRow; r++)
            foreach (var c in new[] { 1, lastColumn })
            {
                var border = sheet.Cell(r, c).Style.Border;
                Assert.True(border.LeftBorder == XLBorderStyleValues.Thin && border.RightBorder == XLBorderStyleValues.Thin
                            && border.BottomBorder == XLBorderStyleValues.Thin, $"{sheet.Name}!R{r}C{c} has no border");
            }
    }

    [Fact]
    public void Export_WithoutAPreviousFile_AddsEmptyRelationSheets()
    {
        using var source = new XLWorkbook(TemplatePath);
        using var written = VariableWorkbookWriter.Build(VariableWorkbookReader.Read(source).Workbook!);

        Assert.Equal(FlowRelationsFormat.RelationsHeaders, written.Worksheet("Relations").Row(1).CellsUsed().Select(c => c.GetString()));
        Assert.True(written.Worksheet("Relations").DataValidations.Any());
        var result = FlowRelationsReader.Read(written);
        Assert.True(result.Ok, List(result));
        Assert.Empty(result.Model!.Flows);
    }
}

/// <summary>Editing in the app: edit-time checks and saving the rows back into the workbook.</summary>
public class FlowRelationsWriterTests
{
    private static readonly string TemplatePath = Path.Combine(FindRepoRoot(), "docs", "samples", "excel", "GrafcetStudio_Variables_Template.xlsx");

    private static string FindRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "GrafectStudio.sln"))) dir = dir.Parent;
        return dir?.FullName ?? throw new InvalidOperationException("Repository root (GrafectStudio.sln) not found.");
    }

    private static XLWorkbook Example() =>
        (XLWorkbook)typeof(FlowRelationsReaderTests).GetMethod("Example", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!.Invoke(null, null)!;

    private static FlowSheetRow New(int row, params string[] cells) => new(row, 0, cells);

    private static string List(FlowRelationsReadResult result) => string.Join("\n", result.Issues.Select(i => $"[{i.Severity} #{i.Check}] {i}"));

    private static FlowRelationsReadResult SaveAndRead(XLWorkbook workbook, FlowRelationsSheets sheets)
    {
        FlowRelationsWriter.Apply(workbook, sheets);
        using var stream = new MemoryStream();
        workbook.SaveAs(stream);
        stream.Position = 0;
        using var back = new XLWorkbook(stream);
        return FlowRelationsReader.Read(back);
    }

    [Fact]
    public void Read_ReturnsTheRawRowsWithTheirSheetRows()
    {
        using var workbook = Example();
        var result = FlowRelationsReader.Read(workbook);
        var sheets = result.Sheets!;
        Assert.Equal(5, sheets.Flows.Count);
        Assert.Equal((2, 2), (sheets.Relations[0].Row, sheets.Relations[0].Orig));
        Assert.Equal(new[] { "", "VC", "Done", "ON", "T1,T2,T3,T4", "Start", "VC moved one step", "", "" }, sheets.Relations[0].Cells);
        Assert.Contains(result.Signals, s => s.Name == "Auto_LanDau" && s.Comment == "signal 0");
        Assert.Contains(result.Signals, s => s.Name == "CY_Push.Valve.CoilA");
        Assert.DoesNotContain(result.Signals, s => s.Name.StartsWith("VC."));
    }

    [Fact]
    public void Check_NewFlowNeedsNoVariableYet()
    {
        using var workbook = Example();
        var read = FlowRelationsReader.Read(workbook);
        var variables = VariableWorkbookReader.Read(workbook).Workbook;
        var sheets = read.Sheets! with { Flows = read.Sheets!.Flows.Append(New(7, "T5", "Station 5", "", "", "Station 5")).ToList() };

        var result = FlowRelationsReader.Check(sheets, variables);

        Assert.True(result.Ok, List(result));
        Assert.DoesNotContain(result.Issues, i => i.Message.Contains("not a variable"));
        Assert.Equal("Station 5", result.Model!.Flows.Single(f => f.Code == "T5").Diagram);
    }

    [Fact]
    public void Apply_UpdatesAddsAndDeletesRowsAndAddsFlowVariables()
    {
        using var workbook = Example();
        var read = FlowRelationsReader.Read(workbook).Sheets!;
        var relations = read.Relations
            .Where(r => r.Orig != 17)                                                            // delete "SP NG" row
            .Select(r => r.Orig == 2 ? r with { Cells = new[] { "", "VC", "Done", "ON", "T1,T2", "Start", "" } } : r)
            .Append(New(19, "", "VC", "Done", "ON", "T3,T4,T5", "Start", "new row"))
            .ToList();
        var flows = read.Flows.Append(New(7, "T5", "Station 5", "Extra station", "", "")).ToList();

        var result = SaveAndRead(workbook, read with { Flows = flows, Relations = relations });

        Assert.True(result.Ok, List(result));
        Assert.DoesNotContain(result.Issues, i => i.Severity == FlowRelationsFormat.Error);
        var model = result.Model!;
        Assert.Equal(ExampleCount - 1 + 1, model.Relations.Count);
        Assert.Equal(new[] { "T1", "T2" }, model.Relations.Single(r => r.Row == 2).Targets);
        Assert.DoesNotContain(model.Relations, r => r.Signal == "SP_NG_T3");
        Assert.Equal(new[] { "T3", "T4", "T5" }, model.Relations.Single(r => r.Comment == "new row").Targets);
        Assert.Contains(result.Issues, i => i.Check == 10 && i.Message.Contains("SP NG"));

        // T5 became a variable of struct Flow on the Flow sheet.
        var variables = VariableWorkbookReader.Read(workbook).Workbook!;
        Assert.Equal("Flow", variables.Variables.Single(v => v.Label == "T5").DataType);

        // ...with the same thin borders as the generated rows, across every column of the sheet.
        var flowSheet = workbook.Worksheet("Flow");
        var t5 = flowSheet.RowsUsed().Single(r => r.Cell(1).GetString() == "T5").RowNumber();
        var lastColumn = flowSheet.Row(1).LastCellUsed()!.Address.ColumnNumber;
        foreach (var c in new[] { 1, 2, lastColumn })
        {
            var border = flowSheet.Cell(t5, c).Style.Border;
            Assert.Equal(XLBorderStyleValues.Thin, border.LeftBorder);
            Assert.Equal(XLBorderStyleValues.Thin, border.RightBorder);
            Assert.Equal(XLBorderStyleValues.Thin, border.BottomBorder);
        }
        foreach (var name in FlowRelationsFormat.SheetNames) FlowRelationsReaderTests.AssertDataRowsBordered(workbook.Worksheet(name));
    }

    private const int ExampleCount = 17;

    [Fact]
    public void Apply_OnAWorkbookWithoutRelations_CreatesSheetsStructAndVariables()
    {
        using var workbook = new XLWorkbook(TemplatePath);
        var sheets = new FlowRelationsSheets(
            new[] { New(2, "VC", "Transfer", "", "", ""), New(3, "T1", "Load", "", "", "Station 1") },
            new[] { New(2, "", "VC", "Done", "ON", "T1", "Start", ""), New(3, "", "T1", "Done", "", "VC", "Start", "") },
            new[] { New(2, "Normal", "Auto", "") });

        var result = SaveAndRead(workbook, sheets);

        Assert.True(result.Ok, List(result));
        Assert.DoesNotContain(result.Issues, i => i.Severity == FlowRelationsFormat.Error && i.Check != 6);
        Assert.Contains(result.Issues, i => i.Check == 6); // VC and T1 wait for each other
        Assert.Equal("Diagram", workbook.Worksheet("Flows").Cell(1, 5).GetString());
        Assert.Equal("Station 1", result.Model!.Flows[1].Diagram);
        var variables = VariableWorkbookReader.Read(workbook).Workbook!;
        var flowStruct = variables.Structs.Single(s => s.Name == "Flow");
        Assert.Equal(12, flowStruct.Signals.Count); // 9 Bool signals + 3 step members
        Assert.DoesNotContain(flowStruct.Signals, s => s.Name == "Skip");
        Assert.Equal(new[] { "VC", "T1" }, variables.Variables.Where(v => v.DataType == "Flow").Select(v => v.Label));
        var structData = workbook.Worksheet("StructData");
        Assert.All(structData.RowsUsed().Skip(1).Where(r => r.Cell(1).GetString() == "Flow"),
            r => Assert.Equal(XLBorderStyleValues.Thin, r.Cell(5).Style.Border.RightBorder));
        Assert.True(workbook.Worksheet("Flows").Position < workbook.Worksheet("_Lists").Position);
    }

    [Fact]
    public void Save_RefusesAChangedFileAndALockedFile_ThenWritesWithABackup()
    {
        var dir = Path.Combine(Path.GetTempPath(), "fr-save-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try
        {
            var path = Path.Combine(dir, "Line.xlsx");
            using (var workbook = Example()) workbook.SaveAs(path);
            var read = FlowRelationsReader.Read(path);
            var sheets = read.Sheets! with { Relations = read.Sheets!.Relations.Where(r => r.Orig != 18).ToList() };

            var changed = Assert.Throws<FlowRelationsSaveException>(() => FlowRelationsWriter.Save(path, sheets, "00", DateTime.Now));
            Assert.Contains("changed", changed.Message);

            using (new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.Read))
            {
                var locked = Assert.Throws<FlowRelationsSaveException>(() => FlowRelationsWriter.Save(path, sheets, read.Hash, DateTime.Now));
                Assert.Contains("open in Excel", locked.Message);
            }

            var backup = FlowRelationsWriter.Save(path, sheets, read.Hash, DateTime.Now);
            Assert.True(File.Exists(backup));
            var after = FlowRelationsReader.Read(path);
            Assert.Equal(ExampleCount - 1, after.Model!.Relations.Count);
            Assert.NotEqual(read.Hash, after.Hash);
        }
        finally
        {
            Directory.Delete(dir, recursive: true);
        }
    }

    [Fact]
    public void Read_GroupColumn_IsOptionalAndIndependentOfDiagram()
    {
        using var workbook = Example();
        var flows = workbook.Worksheet("Flows");
        flows.Cell(1, 6).Value = "Group";
        flows.Cell(2, 6).Value = "Transfer";
        flows.Cell(3, 6).Value = "Stations";

        var withBoth = FlowRelationsReader.Read(workbook).Model!;
        Assert.Equal(new[] { "Transfer", "Stations", "", "", "" }, withBoth.Flows.Select(f => f.Group));
        Assert.Equal("Station2", withBoth.Flows[2].Diagram);

        flows.Cell(1, 5).Value = "Notes";   // Diagram header gone: column E is no longer read, Group still is
        var groupOnly = FlowRelationsReader.Read(workbook);
        Assert.True(groupOnly.Ok, List(groupOnly));
        Assert.Equal("", groupOnly.Model!.Flows[2].Diagram);
        Assert.Equal("Stations", groupOnly.Model.Flows[1].Group);
    }

    [Fact]
    public void Apply_AddsTheGroupHeaderWhenNeeded_AndNeverWritesOverAnotherColumn()
    {
        using var workbook = Example();
        var read = FlowRelationsReader.Read(workbook).Sheets!;
        var grouped = read with { Flows = read.Flows.Select(r => r with { Cells = r.Cells.Take(5).Append(r.Row == 2 ? "Transfer" : "Stations").ToList() }).ToList() };

        var result = SaveAndRead(workbook, grouped);
        Assert.Equal("Group", workbook.Worksheet("Flows").Cell(1, 6).GetString());
        Assert.Equal(new[] { "Transfer", "Stations", "Stations", "Stations", "Stations" }, result.Model!.Flows.Select(f => f.Group));

        using var other = Example();
        other.Worksheet("Flows").Cell(1, 6).Value = "Notes";
        other.Worksheet("Flows").Cell(2, 6).Value = "keep me";
        SaveAndRead(other, grouped);
        Assert.Equal("keep me", other.Worksheet("Flows").Cell(2, 6).GetString());
        Assert.Equal("", other.Worksheet("Flows").Cell(3, 6).GetString());
    }

    [Fact]
    public void Apply_WritesStep_AddingItsHeaderWhenNeeded()
    {
        using var workbook = Example();   // its Relations sheet has neither OrGroup nor Step
        var read = FlowRelationsReader.Read(workbook).Sheets!;
        var waiting = read with
        {
            Relations = read.Relations.Append(new FlowSheetRow(19, 0, new[] { "", "T2", "S2.Done", "ON", "T3", "Wait", "", "", "2" })).ToList()
        };

        var result = SaveAndRead(workbook, waiting);
        Assert.Equal("Step", workbook.Worksheet("Relations").Cell(1, 9).GetString());
        Assert.Equal("", workbook.Worksheet("Relations").Cell(1, 8).GetString());
        Assert.Equal(2, result.Model!.Relations.Single(r => r.Var == "Wait").Step);
    }

    [Fact]
    public void Apply_WritesOrGroup_AddingItsHeaderWhenNeeded_AndKeepsItOnLaterSaves()
    {
        using var workbook = Example();   // its Relations sheet has no OrGroup column
        var read = FlowRelationsReader.Read(workbook).Sheets!;
        var grouped = read with
        {
            Relations = read.Relations.Select(r => r.Orig is 3 or 4 ? r with { Cells = r.Cells.Take(7).Append("G1").ToList() } : r).ToList()
        };

        FlowRelationsWriter.Apply(workbook, grouped);
        Assert.Equal("OrGroup", workbook.Worksheet("Relations").Cell(1, 8).GetString());
        using var saved = new MemoryStream();
        workbook.SaveAs(saved);
        using var source = new MemoryStream(saved.ToArray());
        using var back = new XLWorkbook(source);
        var result = FlowRelationsReader.Read(back);
        Assert.Equal(new[] { "G1", "G1" }, result.Model!.Relations.Where(r => r.Row is 3 or 4).Select(r => r.OrGroup));

        // Saving the rows as read back changes nothing.
        var again = SaveAndRead(back, result.Sheets!);
        Assert.Equal(new[] { "G1", "G1" }, again.Model!.Relations.Where(r => r.Row is 3 or 4).Select(r => r.OrGroup));

        // Rows with no OrGroup never add the header; a column H holding something else is never written.
        using var plain = Example();
        SaveAndRead(plain, FlowRelationsReader.Read(plain).Sheets!);
        Assert.Equal("", plain.Worksheet("Relations").Cell(1, 8).GetString());
        using var other = Example();
        other.Worksheet("Relations").Cell(1, 8).Value = "Notes";
        other.Worksheet("Relations").Cell(3, 8).Value = "keep me";
        SaveAndRead(other, grouped);
        Assert.Equal("keep me", other.Worksheet("Relations").Cell(3, 8).GetString());
    }

    [Fact]
    public void ParseSheets_ReadsTheWebShape()
    {
        var sheets = FlowRelationsMessage.ParseSheets(
            "{\"flows\":[{\"row\":2,\"orig\":2,\"cells\":[\"VC\",\"Transfer\",null]}],\"relations\":[],\"cases\":null}");
        Assert.Equal(new[] { "VC", "Transfer", "" }, sheets.Flows[0].Cells);
        Assert.Empty(sheets.Cases);
    }

    [Fact]
    public void StepMembers_AreLeftToSync_ThenAddedOnceWithoutTouchingTheOtherMembers()
    {
        var dir = Path.Combine(Path.GetTempPath(), "fr-members-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try
        {
            var path = Path.Combine(dir, "Line.xlsx");
            using (var workbook = Example())
            {
                // Saving relations never changes an existing struct Flow.
                FlowRelationsWriter.Apply(workbook, FlowRelationsReader.Read(workbook).Sheets!);
                workbook.SaveAs(path);
            }
            var (read, hash) = VariableWorkbookFile.ReadWithHash(path);
            Assert.Equal(new[] { "ActiveWord", "CompleteWord", "StepNo" }, read.Workbook!.MissingFlowStepMembers);

            var changed = Assert.Throws<FlowRelationsSaveException>(() => FlowRelationsWriter.AddFlowStepMembers(path, "00", DateTime.Now));
            Assert.Contains("changed", changed.Message);

            var backup = FlowRelationsWriter.AddFlowStepMembers(path, hash, DateTime.Now);
            Assert.True(File.Exists(backup));
            var (after, afterHash) = VariableWorkbookFile.ReadWithHash(path);
            var flow = after.Workbook!.Structs.Single(s => s.Name == "Flow");
            Assert.Equal(new[] { "Start", "Interlock", "Skip", "Busy", "Done", "M1", "M2", "ActiveWord", "CompleteWord", "StepNo" },
                flow.Signals.Select(s => s.Name));
            Assert.Equal(new[] { "DWord", "DWord", "DInt" }, flow.Signals.Skip(7).Select(s => s.DataType));
            Assert.All(flow.Signals.Skip(7), s => Assert.Equal("Var", s.VarType));
            Assert.Empty(after.Workbook.MissingFlowStepMembers);
            Assert.Equal(5, FlowRelationsReader.Read(path).Model!.Flows.Count);   // relations untouched

            // Nothing left to add: refused instead of writing the file again.
            Assert.Throws<FlowRelationsSaveException>(() => FlowRelationsWriter.AddFlowStepMembers(path, afterHash, DateTime.Now));
            // Step members are not relation signals.
            Assert.DoesNotContain(FlowRelationsReader.Read(path).Model!.FlowSignals, s => s.Name == "ActiveWord" || s.Name == "StepNo");
        }
        finally
        {
            Directory.Delete(dir, recursive: true);
        }
    }

    [Fact]
    public void AddFlows_AppendsMissingFlowsWithTheirVariables_AndLeavesTheOtherRowsAlone()
    {
        var dir = Path.Combine(Path.GetTempPath(), "fr-flows-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try
        {
            var path = Path.Combine(dir, "Line.xlsx");
            using (var workbook = Example()) workbook.SaveAs(path);
            var (read, hash) = VariableWorkbookFile.ReadWithHash(path);
            var before = read.Workbook!.FlowLinks.Select(l => l.Code + ">" + l.Diagram).ToList();

            var rows = new[]
            {
                new FlowSheetRow(0, 0, new[] { "Feeder", "Feeder", "", "", "", "" }),
                new FlowSheetRow(0, 0, new[] { "Pick_1", "Pick 1", "", "", "Pick 1", "" }),
                new FlowSheetRow(0, 0, new[] { "vc", "Already there", "", "", "", "" })   // same code as VC: skipped
            };
            Assert.Throws<FlowRelationsSaveException>(() => FlowRelationsWriter.AddFlows(path, rows, "00", DateTime.Now));

            var backup = FlowRelationsWriter.AddFlows(path, rows, hash, DateTime.Now);
            Assert.True(File.Exists(backup));
            var (after, afterHash) = VariableWorkbookFile.ReadWithHash(path);
            Assert.Equal(before.Concat(new[] { "Feeder>Feeder", "Pick_1>Pick 1" }), after.Workbook!.FlowLinks.Select(l => l.Code + ">" + l.Diagram));
            var flowVariables = after.Workbook.Variables.Where(v => v.DataType == "Flow").Select(v => v.Label).ToList();
            Assert.Contains("Feeder", flowVariables);
            Assert.Contains("Pick_1", flowVariables);
            Assert.Equal(7, FlowRelationsReader.Read(path).Model!.Flows.Count);

            // Nothing left to add: refused instead of writing the file again.
            Assert.Throws<FlowRelationsSaveException>(() => FlowRelationsWriter.AddFlows(path, rows, afterHash, DateTime.Now));
        }
        finally
        {
            Directory.Delete(dir, recursive: true);
        }
    }

    [Fact]
    public void Export_WritesStructFlowWithItsStepMembers()
    {
        using var source = Example();
        var model = VariableWorkbookReader.Read(source).Workbook!;
        Assert.NotEmpty(model.MissingFlowStepMembers);

        using var written = VariableWorkbookWriter.Build(model);
        var back = VariableWorkbookReader.Read(written).Workbook!;

        Assert.Empty(back.MissingFlowStepMembers);
        Assert.Equal("DInt", back.Structs.Single(s => s.Name == "Flow").Signals.Single(s => s.Name == "StepNo").DataType);
    }

    [Fact]
    public void VariableWorkbook_ReadsWhichDiagramEachFlowDrives()
    {
        using var workbook = Example();
        var links = VariableWorkbookReader.Read(workbook).Workbook!.FlowLinks;
        Assert.Equal(new[] { "VC>VC", "T1>T1", "T2>Station2", "T3>T3", "T4>T4" }, links.Select(l => l.Code + ">" + l.Diagram));
        Assert.Equal(4, links.Single(l => l.Code == "T2").Row);

        workbook.Worksheet("Flows").Delete();
        Assert.Empty(VariableWorkbookReader.Read(workbook).Workbook!.FlowLinks);
    }
}
