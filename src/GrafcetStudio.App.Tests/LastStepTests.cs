using GrafcetStudio.App.Generators;
using GrafcetStudio.App.Generators.Common;
using GrafcetStudio.CodeGen.Runtime;
using GrafcetStudio.CodeGen.Template;
using GrafcetStudio.Domain.Enums;
using GrafcetStudio.Domain.Models;
using GrafcetStudio.Domain.Resolution;
using HandlebarsDotNet;
using System.Text.Json;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>The "Last step" tick (generated code) and the warning about steps with nothing to wait for.</summary>
public class LastStepTests
{
    // The step rungs of the auto section of templates/unit.hbs (the templates are not in git).
    private const string AutoTemplate =
        "{{#each autoFlows}}\n" +
        "{{#each steps}}\n" +
        "{{#if IsFirst}}\n" +
        "!{{../flowVariable.signalAddresses.Busy}} -> OUT {{ExecAddress}}\n" +
        "{{/if}}\n" +
        "{{#if IsLast}}\n" +
        "{{DoneAddress}}{{#if OutTransitionCondition}} & ({{OutTransitionCondition}}){{/if}} -> OUT {{NextExecAddress}}\n" +
        "{{else}}\n" +
        "{{DoneAddress}}{{#if OutTransitionCondition}} & ({{OutTransitionCondition}}){{/if}} -> OUT {{NextStep.execAddress}}\n" +
        "{{/if}}\n" +
        "{{/each}}\n" +
        "{{/each}}";

    private static readonly string[] OldRungs =
    {
        "LDB F1.Busy", "OUT F1.ActiveWord.0",
        "LD F1.CompleteWord.0", "AND X1", "OUT F1.ActiveWord.1",
        "LD F1.CompleteWord.1", "AND X2", "OUT F1.ActiveWord.2",
        "LD F1.CompleteWord.2", "OUT F1.ActiveWord.3"
    };

    /// <summary>S1 > X1 > S2 > X2 > S3; <paramref name="end"/> is the condition after S3, null = no transition there.</summary>
    private static CodegenPayload Payload(string? end, bool marked, string mode = "word", string? target = null)
    {
        Step Step(int n) => new()
        {
            Id = "s" + n, Number = n, Label = "Step " + n, IsInitial = n == 1, IsMarkedLast = marked && n == 3,
            StepValue = mode == "numeric" ? n * 10 : 0,
            ExecAddress = mode == "numeric" ? "" : $"F1.ActiveWord.{n - 1}",
            DoneAddress = mode == "numeric" ? "" : $"F1.CompleteWord.{n - 1}"
        };
        var transitions = new List<Transition>
        {
            new() { Id = "t1", Condition = "X1", FromStepIds = new List<string> { "s1" }, ToStepIds = new List<string> { "s2" } },
            new() { Id = "t2", Condition = "X2", FromStepIds = new List<string> { "s2" }, ToStepIds = new List<string> { "s3" } }
        };
        if (end is not null)
        {
            transitions.Add(new Transition
            {
                Id = "t3", Condition = end, FromStepIds = new List<string> { "s3" },
                ToStepIds = target is null ? new List<string>() : new List<string> { target }
            });
        }
        return new CodegenPayload
        {
            Platform = "Keyence",
            Project = new ProjectInfo { Name = "P" },
            Unit = new UnitInfo { Id = "u1", Name = "U", Label = "U" },
            Variables = new List<DeviceVariable>(),
            DeviceTypes = new List<DeviceType>(),
            Flows = new List<FlowInfo>
            {
                new()
                {
                    Id = "f1", Name = "Infeed", Type = "auto", Mode = "auto", DiagramType = "Macro",
                    Diagram = new DiagramInfo { Id = "f1", UnitId = "u1", Unit = "U", AddressMode = mode, ActiveWordTag = "F1.StepNo" },
                    FlowVariable = new DeviceVariable { Label = "F1", Format = "Flow", SignalAddresses = new Dictionary<string, string> { ["Busy"] = "F1.Busy" } },
                    Steps = new List<Step> { Step(1), Step(2), Step(3) },
                    Transitions = transitions
                }
            }
        };
    }

    private static string[] Rungs(CodegenPayload payload)
    {
        var templates = new TemplateManager(Handlebars.Create());
        templates.LoadTemplate("uc.main", AutoTemplate);
        return new KeyenceGenerator(templates, new SequenceResolver()).GenerateUnitContent(payload)
            .Split('\n').Select(line => System.Text.RegularExpressions.Regex.Replace(line.Trim(), @"\s+", " "))
            .Where(line => line.StartsWith("LD") || line.StartsWith("AND") || line.StartsWith("OUT")).ToArray();
    }

    [Theory]
    [InlineData(null, false)]
    [InlineData(null, true)]
    [InlineData("", true)]
    [InlineData("TRUE", true)]
    public void WordMode_WithoutAnEndConditionTheRungsAreThoseOfAnOldDiagram(string? end, bool marked)
        => Assert.Equal(OldRungs, Rungs(Payload(end, marked)));

    [Fact]
    public void WordMode_EndConditionGoesIntoTheLastRungOnly()
        => Assert.Equal(OldRungs.Take(9).Concat(new[] { "AND ServerOK", "OUT F1.ActiveWord.3" }), Rungs(Payload("ServerOK", marked: true)));

    // ---- Bool mode: two bits per step (active, done) ----

    /// <summary>The flow of <see cref="Payload"/> with <paramref name="count"/> steps addressed as payload.ts does it.</summary>
    private static CodegenPayload BoolPayload(string packing, int count, string? end, string baseMr = "MR100")
    {
        var payload = Payload(null, marked: false);
        var flow = payload.Flows[0];
        flow.Diagram = new DiagramInfo { Id = "f1", UnitId = "u1", Unit = "U", AddressMode = "bool", BoolAddressMode = packing, BaseMr = baseMr };
        StepAddressHelper.TryParseAddressBase(baseMr, out var start);
        string At(int offset) => StepAddressHelper.FormatAddressBase(start.Prefix, StepAddressHelper.ResolveBoolMr(start.Number, offset, packing), start.Width);
        flow.Steps = Enumerable.Range(1, count).Select(n => new Step
        {
            Id = "s" + n, Number = n, Label = "Step " + n, IsInitial = n == 1, IsMarkedLast = n == count,
            ExecAddress = At((n - 1) * 2), DoneAddress = At((n - 1) * 2 + 1)
        }).ToList();
        flow.Transitions = Enumerable.Range(1, count).Where(n => n < count || end is not null).Select(n => new Transition
        {
            Id = "t" + n, Condition = n < count ? "X" + n : end!, FromStepIds = new List<string> { "s" + n },
            ToStepIds = n < count ? new List<string> { "s" + (n + 1) } : new List<string>()
        }).ToList();
        return payload;
    }

    [Theory]
    [InlineData("linear", 1, "MR100", "MR101", "MR102")]
    [InlineData("linear", 3, "MR100", "MR105", "MR106")]
    [InlineData("linear", 3, "MR0100", "MR0105", "MR0106")]
    [InlineData("block", 3, "MR100", "MR105", "MR106")]
    [InlineData("block", 4, "MR100", "MR107", "MR200")]   // 4 steps fill a block: the end is in the next one
    [InlineData("block", 5, "MR100", "MR201", "MR202")]
    public void BoolMode_LastRungDrivesTheBitAfterItsDoneBit(string packing, int count, string baseMr, string done, string endBit)
    {
        Assert.Equal(new[] { "LD " + done, "OUT " + endBit }, Rungs(BoolPayload(packing, count, null, baseMr)).TakeLast(2));
        Assert.Equal(new[] { "LD " + done, "AND ServerOK", "OUT " + endBit }, Rungs(BoolPayload(packing, count, "ServerOK", baseMr)).TakeLast(3));
    }

    [Theory]
    [InlineData("linear", 3)]
    [InlineData("block", 4)]
    [InlineData("block", 9)]
    public void BoolMode_EndIsTheSequenceEndOfTheFlowAndNoRungDrivesADoneBit(string packing, int count)
    {
        var payload = BoolPayload(packing, count, "ServerOK");
        var flow = Assert.Single(GeneratorContextBuilder.Build(payload, new SequenceResolver()).autoFlows);
        Assert.Equal(flow.sequenceEnd, flow.steps[^1].NextExecAddress);

        var driven = Rungs(payload).Where(line => line.StartsWith("OUT ")).Select(line => line[4..]).ToList();
        Assert.Equal(driven.Count, driven.Distinct().Count());
        Assert.Empty(driven.Intersect(payload.Flows[0].Steps.Select(step => step.DoneAddress!)));
    }

    [Theory]
    [InlineData("MR500", "MR501", "MR502")]   // typed by hand as a pair
    [InlineData("MR500", "MR600", "MR501")]   // + 1 is free
    [InlineData("Auto_Step3", "Auto_Done3", "Auto_Step4")]
    public void BoolMode_AddressTypedByHand(string exec, string done, string expected)
    {
        var payload = BoolPayload("linear", 3, null);
        payload.Flows[0].Steps[2] = new Step { Id = "s3", Number = 3, Label = "Step 3", ExecAddress = exec, DoneAddress = done };
        var flow = Assert.Single(GeneratorContextBuilder.Build(payload, new SequenceResolver()).autoFlows);
        Assert.Equal(expected, flow.steps[^1].NextExecAddress);
    }

    [Theory]
    [InlineData(false, null, 40)]   // old diagram: last + 10, as before
    [InlineData(true, null, 0)]     // marked: no step active
    [InlineData(true, "s1", 10)]    // joined back by the user: the target wins
    public void NumericMode_ValueAfterTheLastStep(bool marked, string? target, int expected)
    {
        var flow = Assert.Single(GeneratorContextBuilder.Build(Payload("ServerOK", marked, "numeric", target), new SequenceResolver()).autoFlows);
        Assert.Equal(new[] { 20, 30, expected }, flow.steps.Select(step => step.NextStepValue));
    }

    [Fact]
    public void Json_ReadsTheMark()
        => Assert.True(JsonSerializer.Deserialize<Step>("{\"id\":\"s1\",\"last\":true}")!.IsMarkedLast);

    // ---- Steps with nothing to wait for ----

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("  ")]
    public void Warning_NamesFlowAndStep(string? end)
    {
        var warning = Assert.Single(StepConditionChecker.Check(Payload(end, marked: true)));
        Assert.Contains("1 step(s)", warning);
        Assert.Contains("Infeed/S3 (Step 3)", warning);
    }

    [Theory]
    [InlineData("TRUE")]
    [InlineData("ServerOK")]
    public void Warning_NotForAConditionOrTrue(string end) => Assert.Empty(StepConditionChecker.Check(Payload(end, marked: true)));

    [Fact]
    public void Warning_AlsoForAStepInTheMiddle()
    {
        var payload = Payload("ServerOK", marked: true);
        payload.Flows[0].Transitions[0] = new Transition { Id = "t1", FromStepIds = new List<string> { "s1" }, ToStepIds = new List<string> { "s2" } };
        Assert.Contains("Infeed/S1", Assert.Single(StepConditionChecker.Check(payload)));
    }

    [Fact]
    public void Warning_NotForADelayAMacroStepOrACompleteSignal()
    {
        var path = Path.Combine(Path.GetTempPath(), "devlib-" + Guid.NewGuid().ToString("N") + ".json");
        File.WriteAllText(path, """
            { "devices": [ { "deviceId": "cylinder", "name": "Cylinder", "commands": {
                "Work": { "driveSignal": "CoilA", "complete": { "sensor": "LSH" } }, "Blow": { "driveSignal": "CoilB" } } } ] }
            """);
        try
        {
            CodegenPayload With(string kind, params StepAction[] actions)
            {
                var payload = Payload(null, marked: true);
                payload.DeviceLibraryPath = path;
                payload.Variables.Add(new DeviceVariable
                {
                    Label = "CY1", Format = "Cylinder",
                    SignalAddresses = new Dictionary<string, string> { ["CoilA"] = "MR500", ["CoilB"] = "MR501", ["LSH"] = "R100" }
                });
                payload.Flows[0].Steps[2] = new Step(payload.Flows[0].Steps[2]) { Kind = kind, Actions = actions.ToList() };
                return payload;
            }
            Assert.Empty(StepConditionChecker.Check(With("normal", new StepAction { Variable = "CY1.Work" })));
            Assert.Empty(StepConditionChecker.Check(With("normal", new StepAction { Variable = "Y1", Qualifier = ActionQualifier.D, Time = "T#2S" })));
            Assert.Empty(StepConditionChecker.Check(With("macro")));
            // A command without "complete" and a plain signal leave nothing to wait for.
            Assert.Single(StepConditionChecker.Check(With("normal", new StepAction { Variable = "CY1.Blow" }, new StepAction { Variable = "Lamp" })));
        }
        finally { File.Delete(path); }
    }
}
