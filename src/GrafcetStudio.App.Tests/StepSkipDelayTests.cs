using GrafcetStudio.App.Generators;
using GrafcetStudio.CodeGen.Runtime;
using GrafcetStudio.CodeGen.Template;
using GrafcetStudio.Domain.Enums;
using GrafcetStudio.Domain.Models;
using GrafcetStudio.Domain.Resolution;
using HandlebarsDotNet;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>Step Skip tick (SET the flow's Skip bit) and D actions (MOV the delay into the flow's DelayStep).</summary>
public class StepSkipDelayTests
{
    // The Skip / delay part of templates/unitAuto.hbs.
    private const string AutoTemplate =
        "{{#each autoFlows}}\n" +
        "{{#each steps}}\n" +
        "; {{StepLabel}}\n" +
        "{{#if IsSkip}}\n" +
        "{{#if ../flowVariable.signalAddresses.Skip}}\n" +
        "{{ExecAddress}} & CR2003 -> SET {{../flowVariable.signalAddresses.Skip}}\n" +
        "{{/if}}\n" +
        "{{/if}}\n" +
        "{{#if HasDelay}}\n" +
        "{{#if ../flowVariable.signalAddresses.DelayStep}}\n" +
        "LD   {{ExecAddress}}\n" +
        "MOV  {{DelayTime}} {{../flowVariable.signalAddresses.DelayStep}}\n" +
        "{{/if}}\n" +
        "{{/if}}\n" +
        "{{/each}}\n" +
        "{{/each}}";

    [Theory]
    [InlineData("T#500MS", 500)]
    [InlineData("t#500ms", 500)]
    [InlineData("T#2S", 2000)]
    [InlineData("TIME#1m30s", 90000)]
    [InlineData("T#1s500ms", 1500)]
    [InlineData("T#1.5s", 1500)]
    [InlineData("T#1_000ms", 1000)]
    [InlineData("2s", 2000)]
    [InlineData("250", 250)]
    [InlineData("T#0S", 0)]
    public void IecTime_ReadsLiterals(string text, double expected)
    {
        Assert.True(IecTime.TryParseMs(text, out var ms));
        Assert.Equal(expected, ms);
    }

    [Theory]
    [InlineData("")]
    [InlineData("T#")]
    [InlineData("abc")]
    [InlineData("T#5x")]
    [InlineData("T#-5s")]
    [InlineData("T#5s junk")]
    public void IecTime_RejectsBadText(string text)
        => Assert.False(IecTime.TryParseMs(text, out _));

    [Theory]
    [InlineData(0, "T#0S")]
    [InlineData(500, "T#500MS")]
    [InlineData(2000, "T#2S")]
    [InlineData(1500, "T#1500MS")]
    public void IecTime_FormatsUpperCase(double ms, string expected)
        => Assert.Equal(expected, IecTime.Format(ms));

    [Fact]
    public void ResolvedStep_DelayIsLongestDTime_EmptyIsZero()
    {
        ResolvedStep Of(params StepAction[] actions) => new() { Step = new Step { Actions = actions.ToList() } };

        var none = Of(new StepAction { Variable = "Y1", Qualifier = ActionQualifier.N, Time = "T#5S" });
        Assert.False(none.HasDelay);
        Assert.Equal(string.Empty, none.DelayTime);

        var empty = Of(new StepAction { Variable = "Y1", Qualifier = ActionQualifier.D });
        Assert.True(empty.HasDelay);
        Assert.Equal("T#0S", empty.DelayTime);

        var two = Of(
            new StepAction { Variable = "Y1", Qualifier = ActionQualifier.D, Time = "T#500MS" },
            new StepAction { Variable = "Y2", Qualifier = ActionQualifier.D, Time = "T#2S" },
            new StepAction { Variable = "Y3", Qualifier = ActionQualifier.L, Time = "T#9S" });
        Assert.Equal("T#2S", two.DelayTime);
    }

    [Fact]
    public void Payload_ReadsSkipAndTimeText()
    {
        var step = JsonSerializer.Deserialize<Step>(
            "{\"id\":\"s1\",\"number\":1,\"skip\":true,\"actions\":[{\"variable\":\"Y1\",\"qualifier\":\"D\",\"timeMs\":0,\"time\":\"T#500MS\"}]}")!;

        Assert.True(step.Skip);
        Assert.Equal(500, Assert.Single(step.Actions).DurationMs);
    }

    [Fact]
    public void Keyence_SkipStepSetsSkip_DelayStepMovesTime()
    {
        var output = Generate(BuildPayload(withMembers: true));

        Assert.Equal(new[]
        {
            "; Pick",
            "LD MR100", "AND CR2003", "SET stInfeed.Skip",
            "; Blow",
            "LD MR102", "MOV T#2S stInfeed.DelayStep",
            "; Wait",
            "LD MR104", "MOV T#0S stInfeed.DelayStep"
        }, output);
    }

    [Fact]
    public void Keyence_NoLinesWhenFlowVariableLacksMembers()
    {
        var output = Generate(BuildPayload(withMembers: false));

        Assert.Equal(new[] { "; Pick", "; Blow", "; Wait" }, output);
    }

    [Fact]
    public void Checker_ReportsMissingMembersMixedTimesAndBadText()
    {
        var withMembers = StepSkipDelayChecker.Check(BuildPayload(withMembers: true));
        var warning = Assert.Single(withMembers);
        Assert.Contains("different times", warning);
        Assert.Contains("Infeed/S2", warning);

        var bad = BuildPayload(withMembers: true);
        bad.Flows[0].Steps[2].Actions[0] = new StepAction { Variable = "Y3", Qualifier = ActionQualifier.D, Time = "5 seconds" };
        Assert.Contains(StepSkipDelayChecker.Check(bad), w => w.Contains("not IEC times") && w.Contains("'5 seconds'"));

        var missing = StepSkipDelayChecker.Check(BuildPayload(withMembers: false));
        Assert.Contains(missing, w => w.Contains("no Skip member") && w.Contains("Infeed/S1"));
        Assert.Contains(missing, w => w.Contains("no DelayStep member") && w.Contains("Infeed/S2") && w.Contains("Infeed/S3"));
    }

    private static string[] Generate(CodegenPayload payload)
    {
        var templates = new TemplateManager(Handlebars.Create());
        templates.LoadTemplate("uc.unitAuto", AutoTemplate);
        templates.LoadTemplate("uc.unitOrigin", "");
        templates.LoadTemplate("uc.unitMainOutput", "");
        var output = new KeyenceGenerator(templates, new SequenceResolver()).GenerateUnitContent(payload);
        return output.Replace("\r", string.Empty).Split('\n')
            .Select(line => Regex.Replace(line.Trim(), @"\s+", " "))
            .Where(line => line.Length > 0)
            .ToArray();
    }

    private static CodegenPayload BuildPayload(bool withMembers) => new()
    {
        Platform = "Keyence",
        Project = new ProjectInfo { Name = "SkipDemo" },
        Unit = new UnitInfo { Id = "unit-1", Name = "MainUnit", Label = "MainUnit" },
        Variables = new List<DeviceVariable>(),
        DeviceTypes = new List<DeviceType>(),
        Flows = new List<FlowInfo>
        {
            new()
            {
                Id = "flow-infeed",
                Name = "Infeed",
                Type = "auto",
                Mode = "auto",
                DiagramType = "Macro",
                Diagram = new DiagramInfo { Id = "diag-infeed", UnitId = "unit-1", Unit = "MainUnit" },
                FlowVariable = new DeviceVariable
                {
                    Label = "stInfeed", Format = "Flow",
                    SignalAddresses = withMembers
                        ? new Dictionary<string, string> { ["Skip"] = "stInfeed.Skip", ["DelayStep"] = "stInfeed.DelayStep" }
                        : new Dictionary<string, string> { ["Busy"] = "stInfeed.Busy" }
                },
                Steps = new List<Step>
                {
                    new()
                    {
                        Id = "s1", Number = 1, Label = "Pick", IsInitial = true, Skip = true,
                        ExecAddress = "MR100", DoneAddress = "MR101",
                        Actions = new List<StepAction> { new() { Variable = "Y1", Qualifier = ActionQualifier.N } }
                    },
                    new()
                    {
                        Id = "s2", Number = 2, Label = "Blow",
                        ExecAddress = "MR102", DoneAddress = "MR103",
                        Actions = new List<StepAction>
                        {
                            new() { Variable = "Y2", Qualifier = ActionQualifier.D, Time = "T#500MS" },
                            new() { Variable = "Y3", Qualifier = ActionQualifier.D, Time = "T#2S" }
                        }
                    },
                    new()
                    {
                        Id = "s3", Number = 3, Label = "Wait",
                        ExecAddress = "MR104", DoneAddress = "MR105",
                        Actions = new List<StepAction> { new() { Variable = "Y4", Qualifier = ActionQualifier.D } }
                    }
                },
                Transitions = new List<Transition>
                {
                    new() { Id = "t1", Condition = "X1", FromStepIds = new List<string> { "s1" }, ToStepIds = new List<string> { "s2" } },
                    new() { Id = "t2", Condition = "X2", FromStepIds = new List<string> { "s2" }, ToStepIds = new List<string> { "s3" } },
                    new() { Id = "t3", Condition = "X3", FromStepIds = new List<string> { "s3" }, ToStepIds = new List<string> { "s1" } }
                }
            }
        }
    };
}
