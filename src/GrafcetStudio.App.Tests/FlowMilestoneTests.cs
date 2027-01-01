using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using GrafcetStudio.App.Generators;
using GrafcetStudio.CodeGen.Runtime;
using GrafcetStudio.CodeGen.Template;
using GrafcetStudio.Domain.Enums;
using GrafcetStudio.Domain.Models;
using GrafcetStudio.Domain.Resolution;
using HandlebarsDotNet;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>
/// Step actions on the milestones of a flow variable ("A.M1"), which two flows use to hand a part over. The device
/// entry and the template are the ones in docs/samples/flow-handshake (templates/ and config/ are not in git).
/// </summary>
public class FlowMilestoneTests
{
    private static readonly string Samples = Path.Combine(FindRepoRoot(), "docs", "samples", "flow-handshake");
    private static readonly string Library = Path.Combine(Samples, "Devices.flow.json");

    private static string FindRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "GrafectStudio.sln"))) dir = dir.Parent;
        return dir?.FullName ?? throw new InvalidOperationException("Repository root (GrafectStudio.sln) not found.");
    }

    private static Step Step(int number, params string[] actions) => new()
    {
        Id = "s" + number, Number = number, StepValue = number * 10, IsInitial = number == 1,
        ExecAddress = $"A.ActiveWord.{number - 1}", DoneAddress = $"A.CompleteWord.{number - 1}",
        Actions = actions.Select(variable => new StepAction { Variable = variable, Qualifier = ActionQualifier.N }).ToList()
    };

    private static CodegenPayload Payload(string mode, Dictionary<string, string> addresses, params Step[] steps)
    {
        var flow = new DeviceVariable { Label = "A", Format = "Flow", SignalAddresses = addresses };
        if (mode == "numeric") steps = steps.Select(step => new Step(step) { ExecAddress = string.Empty, DoneAddress = string.Empty }).ToArray();
        return new CodegenPayload
        {
            Platform = "Keyence",
            DeviceLibraryPath = Library,
            Project = new ProjectInfo { Name = "Demo" },
            Unit = new UnitInfo { Id = "u1", Name = "U", Label = "U" },
            Variables = new List<DeviceVariable> { flow },
            DeviceTypes = new List<DeviceType>(),
            Flows = new List<FlowInfo>
            {
                new()
                {
                    Id = "f1", Name = "A", Type = "auto", Mode = "auto", DiagramType = "Macro", FlowVariable = flow,
                    Diagram = new DiagramInfo { Id = "f1", Name = "A", UnitId = "u1", Unit = "U", AddressMode = mode, ActiveWordTag = mode == "numeric" ? "A.StepNo" : null },
                    Steps = steps.ToList(),
                    Transitions = steps.Zip(steps.Skip(1)).Select(pair => new Transition
                    {
                        Id = "t" + pair.First.Number, Condition = "B.M1",
                        FromStepIds = new List<string> { pair.First.Id }, ToStepIds = new List<string> { pair.Second.Id }
                    }).ToList()
                }
            }
        };
    }

    private static string Generate(CodegenPayload payload)
    {
        var templates = new TemplateManager(Handlebars.Create());
        templates.RegisterPartial("device_flow", File.ReadAllText(Path.Combine(Samples, "flow.hbs")));
        templates.LoadTemplate("uc.main", "{{#each deviceOutputGroups}}{{renderDevice this}}{{/each}}");
        var output = new KeyenceGenerator(templates, new SequenceResolver()).GenerateUnitContent(payload).Replace("\r\n", "\n");
        return string.Join("\n", output.Split('\n').Select(line => Regex.Replace(line.Trim(), @"\s+", " ")).Where(line => line.Length > 0));
    }

    /// <summary>The Done bit, not the Execute bit: the Execute bit is OFF while the flow waits at the step.</summary>
    [Fact]
    public void WordMode_MilestoneIsOnWhileTheStepIsTheCurrentOne()
    {
        var payload = Payload("word", new Dictionary<string, string>(), Step(1), Step(2, "A.M1"), Step(3));
        Assert.Equal(";A\nLD A.CompleteWord.1\nOUT A.M1", Generate(payload));
        Assert.Empty(DeviceActionChecker.Check(payload));
    }

    [Fact]
    public void TwoStepsHoldingTheSameMilestoneShareOneCoil()
    {
        var payload = Payload("word", new Dictionary<string, string>(), Step(1), Step(2, "A.M1"), Step(3, "A.M1", "A.M2"));
        Assert.Equal(";A\nLD A.CompleteWord.1\nOR A.CompleteWord.2\nOUT A.M1\nLD A.CompleteWord.2\nOUT A.M2", Generate(payload));
    }

    [Fact]
    public void NumericMode_ComparesTheStepRegister()
    {
        var payload = Payload("numeric", new Dictionary<string, string>(), Step(1), Step(2, "A.M1"));
        Assert.Equal(";A\nLD= A.StepNo #20\nOUT A.M1", Generate(payload));
    }

    [Fact]
    public void MilestoneWithAnAddressUsesIt()
    {
        var payload = Payload("word", new Dictionary<string, string> { ["M1"] = "MR500" }, Step(1, "A.M1"), Step(2));
        Assert.Equal(";A\nLD A.CompleteWord.0\nOUT MR500", Generate(payload));
    }

    [Fact]
    public void ActionOnAnotherMemberOfTheFlowIsReported()
    {
        var payload = Payload("word", new Dictionary<string, string>(), Step(1, "A.M9"), Step(2));
        Assert.Contains("'A.M9' (Flow: A/S1)", Assert.Single(DeviceActionChecker.Check(payload)));
    }

    /// <summary>The template holds the signal while the step is the current one, whatever the qualifier says.</summary>
    [Theory]
    [InlineData(ActionQualifier.R)]
    [InlineData(ActionQualifier.S)]
    public void QualifierOtherThanN_IsReported(ActionQualifier qualifier)
    {
        var payload = Payload("word", new Dictionary<string, string>(), Step(1), Step(2, "A.M1"));
        payload.Flows[0].Steps[1].Actions[0] = new StepAction { Variable = "A.M1", Qualifier = qualifier };
        Assert.Equal(";A\nLD A.CompleteWord.1\nOUT A.M1", Generate(payload));
        Assert.Contains("Use N: 'A.M1' (Flow: A/S2)", Assert.Single(DeviceActionChecker.Check(payload)));
    }
}
