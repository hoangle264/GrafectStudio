using GrafcetStudio.App.Generators;
using GrafcetStudio.App.Generators.Common;
using GrafcetStudio.App.Generators.Siemens;
using GrafcetStudio.CodeGen.Runtime;
using GrafcetStudio.CodeGen.Runtime.Models;
using GrafcetStudio.CodeGen.Template;
using GrafcetStudio.Domain.Enums;
using GrafcetStudio.Domain.Models;
using GrafcetStudio.Domain.Resolution;
using HandlebarsDotNet;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>"Var := value" step actions: P = on activation, P0 = on deactivation, N = every scan.</summary>
public class AssignmentActionTests
{
    private static CodegenPayload BuildPayload(string platform = "Keyence") => new()
    {
        Platform = platform,
        Project = new ProjectInfo { Name = "AssignDemo" },
        Unit = new UnitInfo { Id = "unit-1", Name = "MainUnit", Label = "MainUnit" },
        Variables = new List<DeviceVariable>(),
        DeviceTypes = new List<DeviceType>(),
        Flows = new List<FlowInfo>
        {
            new()
            {
                Id = "flow-auto",
                Name = "AutoFlow",
                Type = "auto",
                Mode = "auto",
                DiagramType = "Macro",
                Diagram = new DiagramInfo { Id = "diag-auto", UnitId = "unit-1", Unit = "MainUnit", AddressMode = "numeric", ActiveWord = "DM0", ActiveWordTag = "StepNo" },
                Steps = new List<Step>
                {
                    new()
                    {
                        Id = "s1", Number = 1, StepValue = 10, Label = "Start", IsInitial = true,
                        Actions = new List<StepAction>
                        {
                            new() { Variable = "Lamp", Qualifier = ActionQualifier.N },
                            new() { Variable = "State", Qualifier = ActionQualifier.P, Value = "1" }
                        }
                    },
                    new()
                    {
                        Id = "s2", Number = 2, StepValue = 20, Label = "Run",
                        Actions = new List<StepAction>
                        {
                            new() { Variable = "State", Qualifier = ActionQualifier.P, Value = "5" },
                            new() { Variable = "Speed", Qualifier = ActionQualifier.N, Value = "SetPoint" },
                            new() { Variable = "State", Qualifier = ActionQualifier.P0, Value = "0" }
                        }
                    }
                },
                Transitions = new List<Transition>
                {
                    new() { Id = "t1", Condition = "MR102", FromStepIds = new List<string> { "s1" }, ToStepIds = new List<string> { "s2" } },
                    new() { Id = "t2", Condition = "MR103", FromStepIds = new List<string> { "s2" }, ToStepIds = new List<string> { "s1" } }
                }
            }
        }
    };

    [Fact]
    public void StepAction_ReadsValueAndClassifiesAssignment()
    {
        var action = JsonSerializer.Deserialize<StepAction>("""{"variable":"State","qualifier":"P","value":" 5 ","timeMs":0}""")!;

        Assert.True(action.IsAssignment);
        Assert.Equal("5", action.AssignValue);
        Assert.Equal("State", action.AssignTarget);
        Assert.Equal("activation", action.AssignEvent);
        Assert.Equal("deactivation", new StepAction { Variable = "X", Qualifier = ActionQualifier.P0, Value = "0" }.AssignEvent);
        Assert.Equal("continuous", new StepAction { Variable = "X", Qualifier = ActionQualifier.N, Value = "0" }.AssignEvent);
        Assert.Equal(string.Empty, new StepAction { Variable = "X", Qualifier = ActionQualifier.S, Value = "0" }.AssignEvent);
        Assert.False(new StepAction { Variable = "X", Qualifier = ActionQualifier.N }.IsAssignment);
        Assert.Equal("DM10", new StepAction { Variable = "State", Address = "DM10", Qualifier = ActionQualifier.P, Value = "5" }.AssignTarget);
    }

    [Fact]
    public void Context_GroupsAssignmentsAndActivatesThemAtTheTransition()
    {
        var context = GeneratorContextBuilder.Build(BuildPayload(), new SequenceResolver());

        var steps = Assert.Single(context.autoFlows).steps;
        var start = steps[0];
        var run = steps[1];

        Assert.Equal(new[] { "Lamp" }, start.OutputActions.Select(action => action.Variable));
        Assert.Equal(new[] { "1" }, start.ActivationAssignments.Select(action => action.AssignValue));
        Assert.Equal(new[] { "5" }, run.ActivationAssignments.Select(action => action.AssignValue));
        Assert.Equal(new[] { "0" }, run.DeactivationAssignments.Select(action => action.AssignValue));
        Assert.Equal(new[] { "SetPoint" }, run.ContinuousAssignments.Select(action => action.AssignValue));
        // Clearing t1 activates Run, clearing t2 loops back and activates Start.
        Assert.Equal(new[] { "5" }, start.NextActivationAssignments.Select(action => action.AssignValue));
        Assert.Equal(new[] { "1" }, run.NextActivationAssignments.Select(action => action.AssignValue));
    }

    [Fact]
    public void Assignment_DoesNotResolveAsDeviceCommand()
    {
        var action = new StepAction { Variable = "Cyl1.Fwd", Qualifier = ActionQualifier.P, Value = "1" };

        Assert.Null(DeviceCommandResolver.Resolve(action, "@MR300", new List<DeviceVariable> { new() { Label = "Cyl1", Format = "Cylinder" } }, new DeviceLibraryRoot()));
    }

    [Fact]
    public void Template_RendersAssignmentsInCaseBlock()
    {
        var templates = new TemplateManager(Handlebars.Create());
        templates.LoadTemplate("uc.main",
            "{{#each autoFlows}}CASE {{stepVar}} OF\n" +
            "{{#each steps}}{{StepValue}}:\n" +
            "{{#each continuousAssignments}}  {{assignTarget}} := {{assignValue}};\n{{/each}}" +
            "  IF {{OutTransition.Condition}} THEN\n" +
            "{{#each deactivationAssignments}}    {{assignTarget}} := {{assignValue}};\n{{/each}}" +
            "    {{../stepVar}} := {{NextStepValue}};\n" +
            "{{#each nextActivationAssignments}}    {{assignTarget}} := {{assignValue}};\n{{/each}}" +
            "  END_IF;\n{{/each}}END_CASE;{{/each}}");

        var output = new KeyenceGenerator(templates, new SequenceResolver()).GenerateUnitContent(BuildPayload()).Replace("\r\n", "\n");

        Assert.Contains("10:\n  IF MR102 THEN\n    StepNo := 20;\n    State := 5;\n  END_IF;", output);
        Assert.Contains("20:\n  Speed := SetPoint;\n  IF MR103 THEN\n    State := 0;\n    StepNo := 10;\n    State := 1;\n  END_IF;", output);
    }

    [Fact]
    public void Checker_WarnsAboutInvalidQualifierAndSelfReadingN()
    {
        var payload = BuildPayload();
        payload.Flows[0].Steps[1].Actions.Add(new StepAction { Variable = "Count", Qualifier = ActionQualifier.S, Value = "3" });
        payload.Flows[0].Steps[1].Actions.Add(new StepAction { Variable = "Count", Qualifier = ActionQualifier.N, Value = "Count + 1" });

        var warnings = AssignmentActionChecker.Check(payload);

        Assert.Equal(2, warnings.Count);
        Assert.Contains(warnings, warning => warning.Contains("cannot assign a value") && warning.Contains("'Count := 3' (S: AutoFlow/S2)"));
        Assert.Contains(warnings, warning => warning.Contains("read their own target") && warning.Contains("'Count := Count + 1'"));
    }

    [Fact]
    public void Checker_SiemensLadRejectsExpressionValues()
    {
        var payload = BuildPayload("siemens-lad");
        payload.Flows[0].Steps[1].Actions.Add(new StepAction { Variable = "Total", Qualifier = ActionQualifier.P, Value = "A + B" });
        // One DB member and one time literal: single operands, not flagged.
        payload.Flows[0].Steps[1].Actions.Add(new StepAction { Variable = "State", Qualifier = ActionQualifier.P, Value = "\"DB_Seq\".State" });
        payload.Flows[0].Steps[1].Actions.Add(new StepAction { Variable = "Delay", Qualifier = ActionQualifier.P, Value = "T#5s" });

        var warning = Assert.Single(AssignmentActionChecker.Check(payload));

        Assert.StartsWith("1 assignment(s) have an expression value", warning);
        Assert.Contains("Siemens LAD MOVE takes only a literal or one tag", warning);
        Assert.Contains("'Total := A + B'", warning);
    }

    [Fact]
    public void SiemensLad_MoveGeneratesXml()
    {
        var templateRoot = Path.Combine(Path.GetTempPath(), "grafcetstudio-siemens-lad-move-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(templateRoot);
        File.WriteAllText(Path.Combine(templateRoot, "siemens-lad.hbs"), """
        TIA_VERSION 17
        BLOCK_NAME Main_Move_LAD

        NETWORK move_literal
        TITLE MoveLiteral
        EXPR M0.0
        MOVE SRC=5 DST=MW10
        END

        NETWORK move_tag
        TITLE MoveTag
        EXPR M0.1
        MOVE SRC=MW20 DST=MW10
        END
        """);

        try
        {
            var payload = BuildPayload("siemens-lad");
            payload.TemplateRootPath = templateRoot;

            var file = Assert.Single(new SiemensLadDslGenerator(new SequenceResolver()).GenerateFiles(payload));

            Assert.Contains("Name=\"Move\"", file.Content);
            Assert.Contains("<ConstantType>Int</ConstantType>", file.Content);
            Assert.Contains("<ConstantValue>5</ConstantValue>", file.Content);
            Assert.Contains("MW20", file.Content);
            Assert.Contains("Name=\"out1\"", file.Content);
        }
        finally
        {
            if (Directory.Exists(templateRoot)) Directory.Delete(templateRoot, true);
        }
    }

    [Fact]
    public void SiemensLad_MoveWithoutDestinationReportsError()
    {
        var ex = Assert.Throws<InvalidOperationException>(() => SiemensLadTextTemplateParser.Parse("""
        BLOCK_NAME Bad
        NETWORK n1
        EXPR M0.0
        MOVE SRC=5
        END
        """, "bad.lad.hbs"));

        Assert.Contains("MOVE DST must not be empty", ex.Message);
    }

    // ---------------------------------------------------------------------
    // Device value commands: Devices.json "valueSignal" + "SV1.Cmd.Point := 5"
    // ---------------------------------------------------------------------

    private const string ServoLibrary = """
        { "devices": [ { "deviceId": "Servo", "name": "Servo", "commands": {
            "Cmd.Point": { "actionLabel": "Move To Point", "valueSignal": "Cmd.Point", "dataType": "DINT", "driveSignal": "Cmd.Start",
                           "complete": { "sensor": "Sts.InPos", "sensorLabel": "In Position" } },
            "Cmd.ServoOn": { "actionLabel": "Servo On", "driveSignal": "Cmd.ServoOn" } } } ] }
        """;

    private static CodegenPayload BuildServoPayload(string libraryPath)
    {
        var payload = BuildPayload();
        payload.DeviceLibraryPath = libraryPath;
        payload.Variables = new List<DeviceVariable>
        {
            new()
            {
                Label = "SV1", Format = "Servo",
                SignalAddresses = new Dictionary<string, string>
                {
                    ["Cmd.Point"] = "DM100", ["Cmd.Start"] = "MR500", ["Cmd.ServoOn"] = "MR501", ["Sts.InPos"] = "MR600"
                }
            }
        };
        payload.DeviceTypes = new List<DeviceType> { new() { Name = "Servo" } };
        var steps = payload.Flows[0].Steps;
        steps[0].Actions.Add(new StepAction { Variable = "SV1.Cmd.Point", Qualifier = ActionQualifier.P, Value = "1" });
        steps[0].Actions.Add(new StepAction { Variable = "SV1.Cmd.ServoOn", Qualifier = ActionQualifier.N });
        steps[1].Actions.Add(new StepAction { Variable = "SV1.Cmd.Point", Qualifier = ActionQualifier.P, Value = "5" });
        return payload;
    }

    private static string WriteServoLibrary()
    {
        var path = Path.Combine(Path.GetTempPath(), "servo-lib-" + Guid.NewGuid().ToString("N") + ".json");
        File.WriteAllText(path, ServoLibrary);
        return path;
    }

    [Fact]
    public void DeviceValueCommand_ResolvesOnlyForAssignments()
    {
        var library = System.Text.Json.JsonSerializer.Deserialize<DeviceLibraryRoot>(ServoLibrary)!;
        var variables = BuildServoPayload("unused").Variables;

        var assign = DeviceCommandResolver.Resolve(new StepAction { Variable = "SV1.Cmd.Point", Qualifier = ActionQualifier.P, Value = "5" }, "StepNo=20", variables, library);
        Assert.NotNull(assign);
        var binding = Assert.Single(assign!.OutputBindings);
        Assert.Equal("MR500", binding.PhysicalOutputRef);
        Assert.Equal("DM100", binding.ValueAddress);
        Assert.Equal("5", binding.Value);
        Assert.Equal("DINT", binding.DataType);
        Assert.Equal("MR600", assign.FeedbackSignals.Single().PhysicalAddress);

        // A value command needs ":= value"; a BOOL command does not take one.
        Assert.Null(DeviceCommandResolver.Resolve(new StepAction { Variable = "SV1.Cmd.Point", Qualifier = ActionQualifier.N }, "StepNo=20", variables, library));
        Assert.Null(DeviceCommandResolver.Resolve(new StepAction { Variable = "SV1.Cmd.ServoOn", Qualifier = ActionQualifier.P, Value = "1" }, "StepNo=20", variables, library));
    }

    [Fact]
    public void DeviceValueCommand_ReachesDeviceGroupAndLeavesPlainAssignments()
    {
        var path = WriteServoLibrary();
        try
        {
            var context = GeneratorContextBuilder.Build(BuildServoPayload(path), new SequenceResolver());

            var servo = Assert.Single(context.deviceOutputGroups);
            var point = Assert.Single(servo.Commands, command => command.CommandId == "Cmd.Point");
            Assert.True(point.IsValueCommand);
            Assert.Equal("DM100", point.ValueAddress);
            Assert.Equal("MOV.L", point.MoveInstruction);
            Assert.Equal("MR500", point.PhysicalOutputRef);
            Assert.Equal(new[] { ("StepNo", 10, "#1"), ("StepNo", 20, "#5") },
                point.FlowCommands.Select(command => (command.StepVar, command.StepValue, command.ValueOperand)).OrderBy(item => item.StepValue));

            var servoOn = Assert.Single(servo.Commands, command => command.CommandId == "Cmd.ServoOn");
            Assert.False(servoOn.IsValueCommand);

            // The device template writes the point, so the plain assignment lists skip it.
            var steps = Assert.Single(context.autoFlows).steps;
            Assert.Equal(new[] { "1" }, steps[0].ActivationAssignments.Select(action => action.AssignValue));
            Assert.Equal(new[] { "5" }, steps[0].NextActivationAssignments.Select(action => action.AssignValue));
            Assert.DoesNotContain(steps.SelectMany(step => step.ActivationAssignments.Concat(step.NextActivationAssignments)), action => action.Variable == "SV1.Cmd.Point");
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public void DeviceValueCommand_RendersThroughDevicePartial()
    {
        var path = WriteServoLibrary();
        try
        {
            var templates = new TemplateManager(Handlebars.Create());
            templates.RegisterPartial("device_servo",
                "{{#each Commands}}{{#if IsValueCommand}}{{#each FlowCommands}}LD= {{StepVar}} #{{StepValue}}\n{{MoveInstruction}} {{ValueOperand}} {{ValueAddress}}\n{{/each}}{{/if}}{{/each}}");
            templates.LoadTemplate("uc.main", "{{#each deviceOutputGroups}}{{renderDevice this}}{{/each}}");

            var output = new KeyenceGenerator(templates, new SequenceResolver()).GenerateUnitContent(BuildServoPayload(path)).Replace("\r\n", "\n");

            Assert.Contains("LD= StepNo #10\nMOV.L #1 DM100", output);
            Assert.Contains("LD= StepNo #20\nMOV.L #5 DM100", output);
        }
        finally { File.Delete(path); }
    }

    // KV-8000 takes the data type as a MOV suffix and rejects "DMOV".
    [Theory]
    [InlineData("UDINT", "MOV.D")]
    [InlineData("dword", "MOV.D")]
    [InlineData("32", "MOV.D")]
    [InlineData("DINT", "MOV.L")]
    [InlineData("REAL", "MOV.F")]
    [InlineData("INT", "MOV")]
    [InlineData("", "MOV")]
    [InlineData(null, "MOV")]
    public void MoveInstruction_UsesKeyenceSuffix(string? dataType, string expected)
        => Assert.Equal(expected, DeviceValueFormat.MoveInstruction(dataType));

    [Fact]
    public void DevicePartial_SeesSourceFlowVariable()
    {
        var path = WriteServoLibrary();
        try
        {
            var payload = BuildServoPayload(path);
            payload.Flows[0].FlowVariable = new DeviceVariable
            {
                Label = "Auto_Flow", Format = "Flow",
                SignalAddresses = new Dictionary<string, string> { ["Skip"] = "MR2105" }
            };

            var templates = new TemplateManager(Handlebars.Create());
            templates.RegisterPartial("device_servo",
                "{{#each Commands}}{{#each FlowCommands}}{{CommandId}} skip={{flowVariable.signalAddresses.Skip}}\n{{/each}}{{/each}}");
            templates.LoadTemplate("uc.main", "{{#each deviceOutputGroups}}{{renderDevice this}}{{/each}}");

            var output = new KeyenceGenerator(templates, new SequenceResolver()).GenerateUnitContent(payload).Replace("\r\n", "\n");

            Assert.Contains("Cmd.Point skip=MR2105", output);
            Assert.Contains("Cmd.ServoOn skip=MR2105", output);
        }
        finally { File.Delete(path); }
    }

    // Bit-mode flow whose two steps both switch SV1.Cmd.ServoOn on; skipAddress null = no struct Flow variable.
    private static FlowInfo BitFlowCallingServoOn(string name, int baseMr, string? skipAddress) => new()
    {
        Id = "flow-" + name,
        Name = name,
        Type = "auto",
        Mode = "auto",
        DiagramType = "Macro",
        Diagram = new DiagramInfo { Id = "diag-" + name, UnitId = "unit-1", Unit = "MainUnit" },
        FlowVariable = skipAddress is null ? null : new DeviceVariable
        {
            Label = name + "_Flow", Format = "Flow",
            SignalAddresses = new Dictionary<string, string> { ["Skip"] = skipAddress }
        },
        Steps = new List<Step>
        {
            new()
            {
                Id = name + "1", Number = 1, Label = name + "1", IsInitial = true,
                ExecAddress = $"MR{baseMr}", DoneAddress = $"MR{baseMr + 1}",
                Actions = new List<StepAction> { new() { Variable = "SV1.Cmd.ServoOn", Qualifier = ActionQualifier.N } }
            },
            new()
            {
                Id = name + "2", Number = 2, Label = name + "2",
                ExecAddress = $"MR{baseMr + 2}", DoneAddress = $"MR{baseMr + 3}",
                Actions = new List<StepAction> { new() { Variable = "SV1.Cmd.ServoOn", Qualifier = ActionQualifier.N } }
            }
        },
        Transitions = new List<Transition>
        {
            new() { Id = name + "t1", Condition = "MR900", FromStepIds = new List<string> { name + "1" }, ToStepIds = new List<string> { name + "2" } },
            new() { Id = name + "t2", Condition = "MR901", FromStepIds = new List<string> { name + "2" }, ToStepIds = new List<string> { name + "1" } }
        }
    };

    [Fact]
    public void FlowGroups_BuildPerFlowExpressionWithSkip()
    {
        var path = WriteServoLibrary();
        try
        {
            var payload = BuildServoPayload(path);
            payload.Flows.Add(BitFlowCallingServoOn("T", 100, "MR2105"));
            payload.Flows.Add(BitFlowCallingServoOn("Q", 200, "MR2205"));
            payload.Flows.Add(BitFlowCallingServoOn("C", 300, null));

            var context = GeneratorContextBuilder.Build(payload, new SequenceResolver());
            var servoOn = Assert.Single(Assert.Single(context.deviceOutputGroups).Commands, command => command.CommandId == "Cmd.ServoOn");

            // The numeric (CASE) AutoFlow also calls ServoOn but is left out of the groups.
            Assert.Equal(new[] { "C", "Q", "T" }, servoOn.FlowGroups.Select(group => group.Name));
            Assert.Equal("(MR100 | MR102)", servoOn.FlowGroups.Single(group => group.Name == "T").StepCondition);
            Assert.Equal("(MR101 | MR103)", servoOn.FlowGroups.Single(group => group.Name == "T").DoneCondition);
            Assert.Null(servoOn.FlowGroups.Single(group => group.Name == "C").flowVariable);

            var templates = new TemplateManager(Handlebars.Create());
            templates.RegisterPartial("device_servo",
                "{{#each Commands}}{{#if (eq CommandId \"Cmd.ServoOn\")}}" +
                "{{#each FlowGroups}}{{#unless @first}} | {{/unless}}{{StepCondition}}{{#if flowVariable.signalAddresses.Skip}} & !{{flowVariable.signalAddresses.Skip}}{{/if}}{{/each}}" +
                " -> OUT {{PhysicalOutputRef}}\n{{/if}}{{/each}}");
            templates.LoadTemplate("uc.main", "{{#each deviceOutputGroups}}{{renderDevice this}}{{/each}}");

            var output = new KeyenceGenerator(templates, new SequenceResolver()).GenerateUnitContent(payload).Replace("\r\n", "\n");

            Assert.Equal(
                "LD MR300\nOR MR302\nLD MR200\nOR MR202\nANB MR2205\nORL\nLD MR100\nOR MR102\nANB MR2105\nORL\nOUT MR501",
                string.Join("\n", output.Split('\n').Select(line => System.Text.RegularExpressions.Regex.Replace(line.Trim(), @"\s+", " ")).Where(line => line.Length > 0)));
        }
        finally { File.Delete(path); }
    }

    // A Done-based template (block form): the same rung as the Execute one, with the DoneCondition chip.
    [Fact]
    public void FlowGroups_DoneCondition_DrivesADoneBasedRung()
    {
        var path = WriteServoLibrary();
        try
        {
            var payload = BuildServoPayload(path);
            payload.Flows.Add(BitFlowCallingServoOn("T", 100, "MR2105"));
            payload.Flows.Add(BitFlowCallingServoOn("C", 300, null));

            var templates = new TemplateManager(Handlebars.Create());
            templates.RegisterPartial("device_servo",
                "{{#each Commands}}{{#if (eq CommandId \"Cmd.ServoOn\")}}" +
                "({{#each FlowGroups}}{{#if DoneCondition}} | ({{DoneCondition}}){{#if flowVariable.signalAddresses.Skip}} & !{{flowVariable.signalAddresses.Skip}}{{/if}}{{/if}}{{/each}}) -> OUT {{PhysicalOutputRef}}\n" +
                "{{/if}}{{/each}}");
            templates.LoadTemplate("uc.main", "{{#each deviceOutputGroups}}{{renderDevice this}}{{/each}}");

            var output = new KeyenceGenerator(templates, new SequenceResolver()).GenerateUnitContent(payload).Replace("\r\n", "\n");

            Assert.Equal(
                "LD MR301\nOR MR303\nLD MR101\nOR MR103\nANB MR2105\nORL\nOUT MR501",
                string.Join("\n", output.Split('\n').Select(line => System.Text.RegularExpressions.Regex.Replace(line.Trim(), @"\s+", " ")).Where(line => line.Length > 0)));
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public void DevicePartialSuggestions_ComeFromDeviceOutputGroups()
    {
        var path = WriteServoLibrary();
        try
        {
            var root = TemplateVariableCatalog.Build("devices/servo.hbs", BuildServoPayload(path));

            Assert.Contains(root.Children, child => child.Name == "DeviceLabel" && child.Sample == "SV1");
            var commands = Assert.Single(root.Children, child => child.Name == "Commands");
            Assert.Contains(commands.Children, child => child.Name == "IsValueCommand");
            Assert.Contains(commands.Children, child => child.Name == "ValueAddress");
            var flowCommands = Assert.Single(commands.Children, child => child.Name == "FlowCommands");
            Assert.Contains(flowCommands.Children, child => child.Name == "ValueOperand");
            Assert.Contains(flowCommands.Children, child => child.Name == "StepVar");
            // ValueOperand exists only per step: offering it at the Commands level would render empty.
            Assert.DoesNotContain(commands.Children, child => child.Name == "ValueOperand");
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public void DeviceActionChecker_ReportsValueCommandMisuse()
    {
        var path = WriteServoLibrary();
        try
        {
            var payload = BuildServoPayload(path);
            payload.Flows[0].Steps[1].Actions.Add(new StepAction { Variable = "SV1.Cmd.Point", Qualifier = ActionQualifier.N });
            payload.Flows[0].Steps[1].Actions.Add(new StepAction { Variable = "SV1.Cmd.ServoOn", Qualifier = ActionQualifier.P, Value = "1" });
            payload.Flows[0].Steps[1].Actions.Add(new StepAction { Variable = "SV1.Cmd.Speed", Qualifier = ActionQualifier.P, Value = "100" });

            var warnings = DeviceActionChecker.Check(payload);

            Assert.Equal(2, warnings.Count);
            Assert.Contains(warnings, warning => warning.Contains("without ':= value'") && warning.Contains("'SV1.Cmd.Point' (Servo: AutoFlow/S2)"));
            Assert.Contains(warnings, warning => warning.Contains("command without valueSignal") && warning.Contains("'SV1.Cmd.ServoOn'"));
            // SV1.Cmd.Speed matches no command: a plain assignment, no warning.
            Assert.DoesNotContain(warnings, warning => warning.Contains("Cmd.Speed"));
        }
        finally { File.Delete(path); }
    }
}
