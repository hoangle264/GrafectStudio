using GrafcetStudio.App.Generators;
using GrafcetStudio.App.Generators.Common;
using GrafcetStudio.App.Generators.Keyence;
using GrafcetStudio.CodeGen.Template;
using GrafcetStudio.Domain.Models;
using HandlebarsDotNet;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>Output diff phase 1 (docs/DESIGN_OUTPUT_DIFF.md): rungs with stable keys. No template files needed.</summary>
public class KeyenceRungExtractorTests
{
    private static readonly string GoldenFilePath = Path.Combine(AppContext.BaseDirectory, "../../../KeyenceGoldenOutput.mnm");

    [Fact]
    public void GoldenOutput_RungTextsReproduceEveryLine()
    {
        var content = File.ReadAllText(GoldenFilePath);
        var rungs = KeyenceRungExtractor.Extract(content, RungSymbolTable.Build(KeyenceGeneratorBaselineTests.BuildComprehensivePayload()));

        var expected = Lines(content);
        var actual = rungs.SelectMany(rung => Lines(rung.Text)).ToList();
        Assert.Equal(expected, actual);
        Assert.Equal(10, rungs.Count);
    }

    /// <summary>
    /// KeyenceMnemonicFormat adds a DEVICE:57 header and END/ENDH to each module. They frame the file
    /// and are not rungs: the split, keys and code stay the same, so a baseline saved before the
    /// formatter existed does not show the first or last rung as changed.
    /// </summary>
    [Fact]
    public void GoldenOutput_FileFrameAddedByTheFormatter_IsNotARung()
    {
        var content = File.ReadAllText(GoldenFilePath);
        var symbols = RungSymbolTable.Build(KeyenceGeneratorBaselineTests.BuildComprehensivePayload());
        var framed = KeyenceMnemonicFormat.Normalize(";DEVICE:57\n;MODULE:Golden\n;MODULE_TYPE:0\n" + content);
        Assert.StartsWith("DEVICE:57\r\n", framed);
        Assert.EndsWith("END\r\nENDH\r\n", framed);

        var plain = KeyenceRungExtractor.Extract(content, symbols);
        var formatted = KeyenceRungExtractor.Extract(framed, symbols);

        Assert.Equal(plain.Select(rung => (rung.Key, rung.Code, rung.Symbolic)), formatted.Select(rung => (rung.Key, rung.Code, rung.Symbolic)));
        Assert.DoesNotContain(formatted, rung => rung.Text.Contains("DEVICE:") || rung.Code.Contains("END"));
    }

    /// <summary>
    /// The web draws each rung with kvladder (src/web/vendor/kvladder), which splits rungs on its own.
    /// KeyenceGoldenRungs.json is kvladder's split of the golden output; tests/web/kvladder-bundle.test.js
    /// checks kvladder against the same file, so the two splitters cannot drift apart unnoticed.
    /// </summary>
    [Fact]
    public void GoldenOutput_SplitMatchesKvladder()
    {
        var content = File.ReadAllText(GoldenFilePath);
        var rungs = KeyenceRungExtractor.Extract(content, RungSymbolTable.Build(KeyenceGeneratorBaselineTests.BuildComprehensivePayload()));
        var kvladder = JsonSerializer.Deserialize<string[]>(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "../../../KeyenceGoldenRungs.json")));

        Assert.Equal(kvladder, rungs.Select(rung => rung.Code));
    }

    [Fact]
    public void GoldenOutput_KeysAreStepIdsAndCoilNames_AndUnique()
    {
        var content = File.ReadAllText(GoldenFilePath);
        var rungs = KeyenceRungExtractor.Extract(content, RungSymbolTable.Build(KeyenceGeneratorBaselineTests.BuildComprehensivePayload()));

        Assert.Equal(rungs.Count, rungs.Select(rung => rung.Key).Distinct(StringComparer.OrdinalIgnoreCase).Count());
        Assert.Equal(
            new[]
            {
                "step:flow-origin/s10.exec",
                "Cylinder1.CoilA @ LD step:flow-origin/s10.exec",
                "step:flow-origin/s10.done",
                "step:flow-auto/s1.exec",
                "Cylinder1.CoilA @ LD step:flow-auto/s1.exec",
                "step:flow-auto/s1.done",
                "step:flow-auto/s2.exec",
                "step:flow-auto/s2.done",
                "Cylinder1.CoilA @ LD MainUnit.flagOrigin",
                "Cylinder1.CoilA @ LD MainUnit.flagAuto"
            },
            rungs.Select(rung => rung.Key));

        var s2Exec = rungs.Single(rung => rung.Key == "step:flow-auto/s2.exec");
        Assert.Equal("flow-auto", s2Exec.FlowId);
        Assert.Equal("AutoFlow", s2Exec.FlowName);
        Assert.Equal("LD MR1001\nAND MR102\nSET MR1002", s2Exec.Code);
        Assert.Equal("LD step:flow-auto/s1.done\nAND Cylinder1.ExtendDone\nSET step:flow-auto/s2.exec", s2Exec.Symbolic);
        Assert.StartsWith("; Step 2 (Step2)", s2Exec.Text);
        // A device OUT between two rungs of the same flow belongs to it; the output section does not.
        Assert.Equal("flow-auto", rungs.Single(rung => rung.Key == "Cylinder1.CoilA @ LD step:flow-auto/s1.exec").FlowId);
        Assert.Equal("flow-origin", rungs.Single(rung => rung.Key == "Cylinder1.CoilA @ LD step:flow-origin/s10.exec").FlowId);
        Assert.Null(rungs.Single(rung => rung.Key == "Cylinder1.CoilA @ LD MainUnit.flagOrigin").FlowId);
        Assert.Null(rungs.Single(rung => rung.Key == "Cylinder1.CoilA @ LD MainUnit.flagAuto").FlowId);
    }

    [Fact]
    public void InsertingAStep_ShiftsAddresses_ButKeepsKeysAndLogicOfLaterSteps()
    {
        // Before: A(bit 0) -> C(bit 1). After: A(bit 0) -> B(bit 1) -> C(bit 2).
        var before = KeyenceRungExtractor.Extract(StepRungs(("a", 0), ("c", 1)), Symbols(("a", 0), ("c", 1)));
        var after = KeyenceRungExtractor.Extract(StepRungs(("a", 0), ("b", 1), ("c", 2)), Symbols(("a", 0), ("b", 1), ("c", 2)));

        // C's done rung: only its bits moved (F1.*.1 -> F1.*.2), the logic is the same.
        var oldDone = before.Single(rung => rung.Key == "step:f1/c.done");
        var newDone = after.Single(rung => rung.Key == "step:f1/c.done");
        Assert.NotEqual(oldDone.Code, newDone.Code);
        Assert.Equal(oldDone.Symbolic, newDone.Symbolic);
        Assert.Equal("LD step:f1/c.exec\nAND X0\nSET step:f1/c.done", newDone.Symbolic);

        // C's exec rung: its previous step is now B, a real logic change.
        Assert.NotEqual(
            before.Single(rung => rung.Key == "step:f1/c.exec").Symbolic,
            after.Single(rung => rung.Key == "step:f1/c.exec").Symbolic);

        // A is untouched.
        Assert.Equal(before.Single(rung => rung.Key == "step:f1/a.done").Code, after.Single(rung => rung.Key == "step:f1/a.done").Code);

        Assert.Contains(after, rung => rung.Key == "step:f1/b.exec");
        Assert.DoesNotContain(before, rung => rung.Key == "step:f1/b.exec");
    }

    [Fact]
    public void OutputRung_KeyIsTheCoilName_AndInlineCommentsDoNotCount()
    {
        var symbols = RungSymbolTable.Build(new CodegenPayload
        {
            Variables = new List<DeviceVariable>
            {
                new() { Label = "Cyl1", SignalAddresses = new Dictionary<string, string> { ["Cmd.CtrlWork"] = "R500", ["Cmd.CtrlHome"] = "R501" } }
            },
            Flows = new List<FlowInfo> { Flow("f1", ("a", 0), ("b", 1)) }
        });

        var first = KeyenceRungExtractor.Extract(";Cyl1\n;Cmd.CtrlWork\nLD   F1.CompleteWord.0\nAND   F1.CompleteWord.1\nSET  R500    ;work\nRES  R501\n", symbols).Single();
        var second = KeyenceRungExtractor.Extract(";Cyl1 renamed\nLD F1.CompleteWord.0\nAND F1.CompleteWord.1\nSET R500 ;other comment\nRES R501", symbols).Single();

        Assert.Equal("Cyl1.Cmd.CtrlWork", first.Key);
        Assert.Null(first.FlowId);
        Assert.Equal("LD F1.CompleteWord.0\nAND F1.CompleteWord.1\nSET R500\nRES R501", first.Code);
        Assert.Equal(first.Code, second.Code);
        Assert.Equal("LD step:f1/a.done\nAND step:f1/b.done\nSET Cyl1.Cmd.CtrlWork\nRES Cyl1.Cmd.CtrlHome", first.Symbolic);
    }

    [Fact]
    public void NumericStepMode_RegisterWritesGetDistinctKeys_AndRenumberingIsAddressOnly()
    {
        static (RungSymbolTable, string) Version(int a, int b) => (
            RungSymbolTable.Build(new CodegenPayload
            {
                Flows = new List<FlowInfo>
                {
                    new()
                    {
                        Id = "f1",
                        Name = "Feed",
                        Diagram = new DiagramInfo { AddressMode = "numeric", ActiveWordTag = "Feed.StepNo" },
                        Steps = new List<Step> { new() { Id = "a", StepValue = a }, new() { Id = "b", StepValue = b } }
                    }
                }
            }),
            $"LD=  Feed.StepNo #{a}\nAND  X0\nMOV  #{b} Feed.StepNo\nLD=  Feed.StepNo #{b}\nAND  X1\nMOV  #{a} Feed.StepNo\n");

        var (symbols10, text10) = Version(10, 20);
        var (symbols20, text20) = Version(20, 30);
        var old = KeyenceRungExtractor.Extract(text10, symbols10);
        var renumbered = KeyenceRungExtractor.Extract(text20, symbols20);

        Assert.Equal(2, old.Count);
        Assert.Equal("flow:f1.stepNo @ LD= flow:f1.stepNo step:f1/a", old[0].Key);
        Assert.Equal("f1", old[0].FlowId);
        Assert.Equal(old.Select(rung => rung.Key), renumbered.Select(rung => rung.Key));
        Assert.Equal(old.Select(rung => rung.Symbolic), renumbered.Select(rung => rung.Symbolic));
        Assert.NotEqual(old[0].Code, renumbered[0].Code);
    }

    /// <summary>The last step's rung writes the bit after the steps: no step's bit, but it is the flow's, and it moves when a step is added.</summary>
    [Fact]
    public void RungAfterTheLastStep_BelongsToTheFlow_AndKeepsItsKeyWhenTheFlowGrows()
    {
        static string Text(int last) => $"LD F1.ActiveWord.{last}\nAND CR2003\nSET F1.Skip\nLD F1.CompleteWord.{last}\nAND X1\nOUT F1.ActiveWord.{last + 1}\nLD X9\nOUT R600";
        var before = KeyenceRungExtractor.Extract("LD CR2002\nSET F1.ActiveWord.0\n" + Text(1), Symbols(("a", 0), ("c", 1)));
        var after = KeyenceRungExtractor.Extract("LD CR2002\nSET F1.ActiveWord.0\n" + Text(2), Symbols(("a", 0), ("b", 1), ("c", 2)));

        var oldEnd = before.Single(rung => rung.Key == "step:f1/END.exec");
        var newEnd = after.Single(rung => rung.Key == "step:f1/END.exec");
        Assert.Equal("LD step:f1/c.done\nAND X1\nOUT step:f1/END.exec", oldEnd.Symbolic);
        Assert.Equal(oldEnd.Symbolic, newEnd.Symbolic);
        Assert.NotEqual(oldEnd.Code, newEnd.Code);
        Assert.Equal("f1", newEnd.FlowId);
        // The Skip rung of the last step is between two rungs of the flow now; the output after it is not.
        Assert.Equal(new[] { "f1", "f1", "f1", null }, after.Select(rung => rung.FlowId));
    }

    [Fact]
    public void BitAfterTheLastStep_StaysAnotherFlowsStep()
    {
        static FlowInfo Bool(string id, params int[] bits) => new()
        {
            Id = id,
            Name = id,
            Steps = bits.Select((bit, i) => new Step { Id = $"s{i + 1}", Number = i + 1, ExecAddress = $"MR{bit}", DoneAddress = $"MR{bit + 1}" }).ToList()
        };

        // f1 ends at MR104, which is the first step of f2; f2 ends at MR106, which nobody uses.
        var symbols = RungSymbolTable.Build(new CodegenPayload { Flows = new List<FlowInfo> { Bool("f1", 100, 102), Bool("f2", 104) } });

        Assert.Equal("step:f2/s1.exec", symbols.Find("MR104")!.Name);
        Assert.Equal("step:f2/END.exec", symbols.Find("MR106")!.Name);
    }

    [Fact]
    public void NumericStepMode_ValueAfterTheLastStep_IsNamed()
    {
        var symbols = RungSymbolTable.Build(new CodegenPayload
        {
            Flows = new List<FlowInfo>
            {
                new()
                {
                    Id = "f1",
                    Diagram = new DiagramInfo { AddressMode = "numeric", ActiveWordTag = "Feed.StepNo" },
                    Steps = new List<Step> { new() { Id = "a", Number = 1, StepValue = 10 }, new() { Id = "b", Number = 2, StepValue = 20 } }
                }
            }
        });

        Assert.Equal("LD= flow:f1.stepNo step:f1/b\nMOV step:f1/END flow:f1.stepNo",
            KeyenceRungExtractor.Extract("LD= Feed.StepNo #20\nMOV #30 Feed.StepNo", symbols).Single().Symbolic);
    }

    [Fact]
    public void CodeGeneratorService_FormatsAndAttachesRungsToKeyenceMnmFilesOnly()
    {
        var service = new CodeGeneratorService(new ICodeGenerator[] { new FixedGenerator() }, new TemplateManager(Handlebars.Create()));
        var output = service.Generate("Keyence", new CodegenPayload { Flows = new List<FlowInfo> { Flow("f1", ("a", 0)) } });

        var unit = output.Files.Single(file => file.Path == "Units/Unit_A.mnm");
        // Laid out as KV STUDIO exports (KeyenceMnemonicFormat); other files are left as generated.
        Assert.Equal("LD CR2002\r\nSET F1.ActiveWord.0\r\nLD F1.ActiveWord.0\r\nSET F1.CompleteWord.0\r\n", unit.Content);
        Assert.NotNull(unit.Rungs);
        Assert.Equal(new[] { "step:f1/a.exec", "step:f1/a.done" }, unit.Rungs!.Select(rung => rung.Key));
        var declarations = output.Files.Single(file => file.Path == "KV/Declarations.txt");
        Assert.Null(declarations.Rungs);
        Assert.Equal("Cyl1  :  Cylinder", declarations.Content);
    }

    private const string UnitText = "LD   CR2002\nSET  F1.ActiveWord.0\n\nLD   F1.ActiveWord.0\nSET  F1.CompleteWord.0";

    private sealed class FixedGenerator : ICodeGenerator
    {
        public string Platform => "Keyence";

        public IEnumerable<CodegenFile> GenerateFiles(CodegenPayload payload)
        {
            yield return new CodegenFile { Path = "Units/Unit_A.mnm", Content = UnitText };
            yield return new CodegenFile { Path = "KV/Declarations.txt", Content = "Cyl1  :  Cylinder" };
        }
    }

    // Word-mode steps in flow "f1": exec = F1.ActiveWord.<bit>, done = F1.CompleteWord.<bit>.
    private static FlowInfo Flow(string id, params (string Id, int Bit)[] steps) => new()
    {
        Id = id,
        Name = id.ToUpperInvariant(),
        Steps = steps.Select(step => new Step
        {
            Id = step.Id,
            ExecAddress = $"F1.ActiveWord.{step.Bit}",
            DoneAddress = $"F1.CompleteWord.{step.Bit}"
        }).ToList()
    };

    private static RungSymbolTable Symbols(params (string Id, int Bit)[] steps)
        => RungSymbolTable.Build(new CodegenPayload { Flows = new List<FlowInfo> { Flow("f1", steps) } });

    private static string StepRungs(params (string Id, int Bit)[] steps)
    {
        var lines = new List<string>();
        for (var i = 0; i < steps.Length; i++)
        {
            var bit = steps[i].Bit;
            lines.Add($"; Step {steps[i].Id}");
            lines.Add(i == 0 ? "LD CR2002" : $"LD F1.CompleteWord.{steps[i - 1].Bit}");
            lines.Add($"SET F1.ActiveWord.{bit}");
            lines.Add($"LD F1.ActiveWord.{bit}");
            lines.Add("AND X0");
            lines.Add($"SET F1.CompleteWord.{bit}");
        }
        return string.Join("\n", lines);
    }

    private static List<string> Lines(string text)
        => text.Replace("\r", string.Empty).Split('\n').Select(line => line.TrimEnd()).Where(line => line.Trim().Length > 0).ToList();
}
