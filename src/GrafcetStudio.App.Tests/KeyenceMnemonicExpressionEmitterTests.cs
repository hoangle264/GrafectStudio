using GrafcetStudio.App.Generators.Keyence;
using GrafcetStudio.Domain.Models;
using Xunit;

namespace GrafcetStudio.App.Tests;

public class KeyenceMnemonicExpressionEmitterTests
{
    [Theory]
    [InlineData("A", new[] { "LD   A" })]
    [InlineData("A&B", new[] { "LD   A", "AND  B" })]
    [InlineData("A|B", new[] { "LD   A", "OR   B" })]
    [InlineData("(A|B)&C", new[] { "LD   A", "OR   B", "AND  C" })]
    [InlineData("A&(B|C)", new[] { "LD   A", "LD   B", "OR   C", "ANL" })]
    [InlineData("((A|B)&C)|D", new[] { "LD   A", "OR   B", "AND  C", "OR   D" })]
    [InlineData("(A&B)|(C&D)", new[] { "LD   A", "AND  B", "LD   C", "AND  D", "ORL" })]
    [InlineData("!A", new[] { "LDB  A" })]
    [InlineData("A&!B", new[] { "LD   A", "ANB  B" })]
    public void EmitCondition_BasicExpressions_ReturnsExpectedMnemonic(string expression, string[] expected)
    {
        var lines = KeyenceMnemonicExpressionEmitter.EmitCondition(expression, Array.Empty<DeviceVariable>());

        Assert.Equal(expected, lines);
    }

    [Theory]
    [InlineData("A^P", new[] { "LDP  A" })]
    [InlineData("!A^F", new[] { "LDFB A" })]
    [InlineData("A&B^P", new[] { "LD   A", "ANP  B" })]
    [InlineData("A|B^F", new[] { "LD   A", "ORF  B" })]
    [InlineData("!A^P & !B^F", new[] { "LDPB A", "ANFB B" })]
    [InlineData("CMP(DM0, DM1, =)", new[] { "LD=  DM0 DM1" })]
    [InlineData("!CMP(DM0, DM1, <>)", new[] { "LD<> DM0 DM1", "INV" })]
    [InlineData("A & CMP(DM0, K100, >=)", new[] { "LD   A", "AND>= DM0 K100" })]
    [InlineData("A^P | CMP(DM0, K100, <=)", new[] { "LDP  A", "OR<= DM0 K100" })]
    public void EmitCondition_EdgeAndComparison_ReturnsExpectedMnemonic(string expression, string[] expected)
    {
        var lines = KeyenceMnemonicExpressionEmitter.EmitCondition(expression, Array.Empty<DeviceVariable>());

        Assert.Equal(expected, lines);
    }

    [Fact]
    public void EmitCondition_ResolvesOperandsThroughDeviceVariables()
    {
        var vars = new List<DeviceVariable>
        {
            new()
            {
                Label = "Motor",
                SignalAddresses = new Dictionary<string, string> { ["Run"] = "MR10" }
            }
        };

        var lines = KeyenceMnemonicExpressionEmitter.EmitCondition("Motor.Run & @MR20", vars);

        Assert.Equal(new[] { "LD   MR10", "AND  @MR20" }, lines);
    }

    [Fact]
    public void EmitCondition_AndWithCurrentMode_UsesAndForSimpleOperand()
    {
        var lines = KeyenceMnemonicExpressionEmitter.EmitCondition(
            "StartButton",
            Array.Empty<DeviceVariable>(),
            new KeyenceExpressionEmitOptions { Mode = KeyenceExpressionEmitMode.AndWithCurrent, PadOperands = true });

        Assert.Equal(new[] { "AND  StartButton " }, lines);
    }

    [Fact]
    public void EmitCondition_AndWithCurrentMode_CombinesGroupedExpressionWithAnl()
    {
        var lines = KeyenceMnemonicExpressionEmitter.EmitCondition(
            "A|B",
            Array.Empty<DeviceVariable>(),
            new KeyenceExpressionEmitOptions { Mode = KeyenceExpressionEmitMode.AndWithCurrent });

        Assert.Equal(new[] { "LD   A", "OR   B", "ANL" }, lines);
    }

    [Fact]
    public void AppendExpressionAndInstruction_AppendsFinalOutputInstruction()
    {
        var sb = new System.Text.StringBuilder();
        var instruction = KeyenceOutputInstruction.Create(KeyenceInstructionType.Set, "MR100");

        KeyenceMnemonicExpressionEmitter.AppendExpressionAndInstruction(
            sb,
            "A&B",
            Array.Empty<DeviceVariable>(),
            instruction);

        Assert.Equal("LD   A" + Environment.NewLine
                     + "AND  B" + Environment.NewLine
                     + "SET  MR100" + Environment.NewLine,
            sb.ToString());
    }

    [Theory]
    [InlineData("A|B", KeyenceInstructionType.Rst, "RST  MR200")]
    [InlineData("(A|B)&C", KeyenceInstructionType.Out, "OUT  MR200")]
    [InlineData("A&(B|C)", KeyenceInstructionType.Fb, "FB   MR200")]
    public void EmitExpressionAndInstruction_SupportsOutputInstructionTypes(
        string expression,
        KeyenceInstructionType instructionType,
        string expectedInstructionLine)
    {
        var instruction = KeyenceOutputInstruction.Create(instructionType, "MR200");

        var text = KeyenceMnemonicExpressionEmitter.EmitExpressionAndInstruction(
            expression,
            Array.Empty<DeviceVariable>(),
            instruction);

        Assert.Contains(expectedInstructionLine, text);
        Assert.StartsWith("LD   ", text);
    }

    [Fact]
    public void CollectRefs_ReturnsExpressionOperands()
    {
        var expression = KeyenceMnemonicExpressionEmitter.Parse("(A|B)&Motor.Run");

        var refs = KeyenceMnemonicExpressionEmitter.CollectRefs(expression);

        Assert.Equal(new[] { "A", "B", "Motor.Run" }, refs.OrderBy(r => r, StringComparer.OrdinalIgnoreCase));
    }

    [Fact]
    public void Parse_InvalidExpression_ThrowsHelpfulKeyenceError()
    {
        var ex = Assert.Throws<GrafcetStudio.App.Expressions.LogicExpressionParseException>(
            () => KeyenceMnemonicExpressionEmitter.Parse("A(B)"));

        Assert.Contains("Invalid Keyence mnemonic expression", ex.Message);
        Assert.Contains("position 1", ex.Message);
    }

    [Fact]
    public void ConvertPseudoExpressions_InvalidLine_ErrorNamesFileAndLine()
    {
        var rendered = ";MODULE:U1\nR000 -> OUT Cyl1.LSL\nLamp_1 ON -> OUT R500";

        var ex = Assert.Throws<GrafcetStudio.App.Expressions.LogicExpressionParseException>(
            () => MnemonicEmitter.ConvertPseudoExpressions(rendered, new List<DeviceVariable>(), "Devices/IOMapping.mnm"));

        Assert.Contains("Devices/IOMapping.mnm, line 3", ex.Message);
        Assert.Contains("\"Lamp_1 ON -> OUT R500\"", ex.Message);
        Assert.Contains("Invalid Keyence mnemonic expression at position 7", ex.Message);
    }

    // A looping template writes the joiner before every item, so the first item of a group starts with one.
    [Theory]
    [InlineData("| A | B", new[] { "LD   A", "OR   B" })]
    [InlineData("& A & B", new[] { "LD   A", "AND  B" })]
    [InlineData("A & ( | B | C)", new[] { "LD   A", "LD   B", "OR   C", "ANL" })]
    [InlineData("( | (MR100 | MR102) & !MR2105 | CMP(DM0, #10, =))", new[] { "LD   MR100", "OR   MR102", "ANB  MR2105", "OR=  DM0 #10" })]
    [InlineData("DONE & ( & A & B)", new[] { "LD   DONE", "AND  A", "AND  B" })]
    public void EmitCondition_LeadingOperatorOfAGroup_IsIgnored(string expression, string[] expected)
    {
        var lines = KeyenceMnemonicExpressionEmitter.EmitCondition(expression, Array.Empty<DeviceVariable>());

        Assert.Equal(expected, lines);
    }

    [Theory]
    [InlineData("| |A")]
    [InlineData("|")]
    [InlineData("( | | )")]
    [InlineData("( | A | )")]
    [InlineData("!( | )")]
    [InlineData("A & !()")]
    public void Parse_DoubleLeadingOperatorOrNegatedEmptyGroup_StillFails(string expression)
    {
        var ex = Assert.Throws<GrafcetStudio.App.Expressions.LogicExpressionParseException>(
            () => KeyenceMnemonicExpressionEmitter.Parse(expression));

        Assert.Contains("Invalid Keyence mnemonic expression", ex.Message);
    }

    // An empty group is a loop that rendered no item: it is never true.
    [Theory]
    [InlineData("()")]
    [InlineData("( | )")]
    [InlineData("( & )")]
    [InlineData("A & ( | )")]
    [InlineData("( | () | ( | ))")]
    [InlineData("(( | ) & A) | ()")]
    public void Parse_OnlyEmptyGroups_IsFalse(string expression)
    {
        Assert.True(GrafcetStudio.App.Expressions.LogicExpressionUtilities.IsFalse(KeyenceMnemonicExpressionEmitter.Parse(expression)));
    }

    [Theory]
    [InlineData("A | ()", new[] { "LD   A" })]
    [InlineData("( | (MR300 | MR304) & !MR1200 | ( | )) & !MR1000", new[] { "LD   MR300", "OR   MR304", "ANB  MR1200", "ANB  MR1000" })]
    [InlineData("B & ( | A | () & C)", new[] { "LD   B", "AND  A" })]
    public void EmitCondition_EmptyGroupInsideAnOr_IsDropped(string expression, string[] expected)
    {
        var lines = KeyenceMnemonicExpressionEmitter.EmitCondition(expression, Array.Empty<DeviceVariable>());

        Assert.Equal(expected, lines);
    }

    [Fact]
    public void EmitCondition_OnlyEmptyGroups_Fails()
    {
        var ex = Assert.Throws<GrafcetStudio.App.Expressions.LogicExpressionParseException>(
            () => KeyenceMnemonicExpressionEmitter.EmitCondition("( | )", Array.Empty<DeviceVariable>()));

        Assert.Contains("only empty groups", ex.Message);
    }

    [Fact]
    public void ConvertPseudoExpressions_ConditionOnlyEmptyGroups_DropsTheRungWithAComment()
    {
        var rendered = ";Cmd.CtrlWork\n( | ) -> SET Y0100, RES MR501\nMR100 & ( | ) -> OUT MR500\nMR102 -> OUT MR502";

        var output = MnemonicEmitter.ConvertPseudoExpressions(rendered, new List<DeviceVariable>());

        Assert.Equal(new[]
        {
            ";Cmd.CtrlWork",
            "; skipped, no condition: SET Y0100, RES MR501",
            "; skipped, no condition: OUT MR500",
            "LD   MR102",
            "OUT  MR502"
        }, SplitLines(output));
    }

    [Fact]
    public void ConvertPseudoExpressions_Mov_EmitsConditionThenMove()
    {
        var vars = new List<DeviceVariable>
        {
            new() { Label = "Flow1", SignalAddresses = new Dictionary<string, string> { ["DelayStep"] = "DM100" } }
        };

        var output = MnemonicEmitter.ConvertPseudoExpressions("MR100 & !MR101 -> MOV T#2S Flow1.DelayStep\nMR102 -> MOV DM5 DM6", vars);

        Assert.Equal(new[] { "LD   MR100", "ANB  MR101", "MOV  T#2S DM100", "LD   MR102", "MOV  DM5 DM6" }, SplitLines(output));
    }

    [Theory]
    [InlineData("MR100 -> MOV DM10")]
    [InlineData("MR100 -> MOV DM10 DM11 DM12")]
    [InlineData("MR100 -> MOV")]
    public void ConvertPseudoExpressions_MovWithoutTwoOperands_ErrorNamesFileAndLine(string line)
    {
        var ex = Assert.Throws<GrafcetStudio.App.Expressions.LogicExpressionParseException>(
            () => MnemonicEmitter.ConvertPseudoExpressions(";x\n" + line, new List<DeviceVariable>(), "Units/U1.mnm"));

        Assert.Contains("Units/U1.mnm, line 2", ex.Message);
        Assert.Contains("MOV needs a source and a destination", ex.Message);
    }

    [Fact]
    public void ConvertPseudoExpressions_SeveralOutputs_ShareOneCondition()
    {
        var vars = new List<DeviceVariable>
        {
            new() { Label = "Cyl1", SignalAddresses = new Dictionary<string, string> { ["Home"] = "MR501" } }
        };

        var output = MnemonicEmitter.ConvertPseudoExpressions("( | A | B) & !C -> SET MR500, RES Cyl1.Home, MOV #1 DM0", vars);

        Assert.Equal(new[] { "LD   A", "OR   B", "ANB  C", "SET  MR500", "RES  MR501", "MOV  #1 DM0" }, SplitLines(output));
    }

    [Theory]
    [InlineData("A -> SET MR500, FOO MR501", "\"FOO MR501\" is not an output instruction")]
    [InlineData("A -> SET MR500, ", "\"\" is not an output instruction")]
    [InlineData("!( | ) -> OUT MR500", "'!' before an empty group")]
    [InlineData("( | ) -> MOV DM10", "MOV needs a source and a destination")]
    public void ConvertPseudoExpressions_BadRung_ErrorNamesFileAndLine(string line, string expectedFragment)
    {
        var ex = Assert.Throws<GrafcetStudio.App.Expressions.LogicExpressionParseException>(
            () => MnemonicEmitter.ConvertPseudoExpressions(line, new List<DeviceVariable>(), "Units/U1.mnm"));

        Assert.Contains("Units/U1.mnm, line 1", ex.Message);
        Assert.Contains(expectedFragment, ex.Message);
    }

    [Fact]
    public void ConvertPseudoExpressions_EmptyCondition_KeepsTheBareOutputs()
    {
        // As before: "{{#if isFirst}} -> SET {{execAddress}}" writes the output alone (see the Keyence golden snapshot).
        var output = MnemonicEmitter.ConvertPseudoExpressions(" -> SET MR500, RES MR501", new List<DeviceVariable>());

        Assert.Equal(new[] { "SET  MR500", "RES  MR501" }, SplitLines(output));
    }

    [Theory]
    [InlineData("A -> FOO MR500")]
    [InlineData("A -> OUT")]
    [InlineData("; A -> OUT MR500")]
    public void ConvertPseudoExpressions_NotARungLine_StaysAsWritten(string line)
    {
        Assert.Equal(line, MnemonicEmitter.ConvertPseudoExpressions(line, new List<DeviceVariable>()));
    }

    [Fact]
    public void ConvertPseudoExpressions_FunctionBlock_ConditionThenBoxLinesAsTyped()
    {
        var vars = new List<DeviceVariable>
        {
            new() { Label = "Cyl1", SignalAddresses = new Dictionary<string, string> { ["Home"] = "MR501" } }
        };
        // The box lines are not resolved or re-spaced; ??? (left out, the FB takes its default) stays.
        var rendered = ";call\nMR300 & !Cyl1.Home -> FB\nFBCALL  MR100 ??? true Cyl1.Home\n\n  second line\nEND_FB\nMR102 -> OUT MR502";

        var output = MnemonicEmitter.ConvertPseudoExpressions(rendered, vars);

        Assert.Equal(new[]
        {
            ";call",
            "LD   MR300",
            "ANB  MR501",
            "FBCALL  MR100 ??? true Cyl1.Home",
            "  second line",
            "LD   MR102",
            "OUT  MR502"
        }, SplitLines(output));
    }

    [Fact]
    public void ConvertPseudoExpressions_FunctionBlockWithoutCondition_IsCalledAlways()
    {
        var output = MnemonicEmitter.ConvertPseudoExpressions(" -> FB\nFBCALL MR100 &#x3D; &quot;x&quot;\nEND_FB", new List<DeviceVariable>());

        // Handlebars escapes values; the box gets them back as typed, as a rung line does.
        Assert.Equal(new[] { "FBCALL MR100 = \"x\"" }, SplitLines(output));
    }

    [Fact]
    public void ConvertPseudoExpressions_FunctionBlockConditionOnlyEmptyGroups_IsSkippedWithAComment()
    {
        var output = MnemonicEmitter.ConvertPseudoExpressions("( | ) -> FB\nFBCALL MR100 ???\nEND_FB\nMR102 -> OUT MR502", new List<DeviceVariable>());

        Assert.Equal(new[] { "; skipped, no condition: FB FBCALL MR100 ???", "LD   MR102", "OUT  MR502" }, SplitLines(output));
    }

    [Theory]
    [InlineData(">=", "AND>=")]
    [InlineData("<", "AND<")]
    public void CompareFromAField_TemplateInBlockForm_UsesTheFieldAsTheOperator(string compare, string mnemonic)
    {
        // CMP(a, b, {{{compare}}}): the block editor's compare taken from data (the Alarm rows' Compare column).
        var template = "{{#each alarms}}\n{{active}} & CMP({{errorIdSignal}}, #{{errorCode}}, {{{compare}}}) -> OUT {{errorName}}\n{{/each}}\n";
        var model = new Dictionary<string, object?>
        {
            ["alarms"] = new List<object>
            {
                new Dictionary<string, object?> { ["active"] = "MR100", ["errorIdSignal"] = "DM50", ["errorCode"] = 3, ["compare"] = compare, ["errorName"] = "MR600" }
            }
        };
        var templates = new GrafcetStudio.CodeGen.Template.TemplateManager(HandlebarsDotNet.Handlebars.Create());
        templates.LoadTemplate("t", template);

        var lines = SplitLines(MnemonicEmitter.ConvertPseudoExpressions(templates.Render("t", model), new List<DeviceVariable>()));

        Assert.Equal("LD   MR100", lines[0]);
        Assert.StartsWith(mnemonic + " ", lines[1]);
        Assert.Contains("DM50 #3", lines[1]);
        Assert.Equal("OUT  MR600", lines[2]);
    }

    [Fact]
    public void FunctionBlock_TemplateInBlockForm_RendersTheCallAfterTheCondition()
    {
        // What the block editor writes for an FB box, through Handlebars and the rung conversion.
        var template = "{{#each Devices}}\n{{ExecAddress}} & !{{../Skip}} -> FB\nFBCALL {{Input1}} ??? true {{Input2}}\nEND_FB\n{{/each}}\n";
        var model = new Dictionary<string, object?>
        {
            ["Skip"] = "MR1200",
            ["Devices"] = new List<object>
            {
                new Dictionary<string, object?> { ["ExecAddress"] = "MR300", ["Input1"] = "MR100", ["Input2"] = "DM10" }
            }
        };
        var templates = new GrafcetStudio.CodeGen.Template.TemplateManager(HandlebarsDotNet.Handlebars.Create());
        templates.LoadTemplate("t", template);

        var output = MnemonicEmitter.ConvertPseudoExpressions(templates.Render("t", model), new List<DeviceVariable>());

        Assert.Equal(new[] { "LD   MR300", "ANB  MR1200", "FBCALL MR100 ??? true DM10" }, SplitLines(output));
    }

    [Theory]
    [InlineData(";x\nA -> FB\nFBCALL MR100\nB -> OUT MR500", "Units/U1.mnm, line 2", "needs a closing END_FB")]
    [InlineData(";x\nA -> FB\nEND_FB", "Units/U1.mnm, line 2", "the FB box is empty")]
    [InlineData(";x\nFBCALL MR100\nEND_FB", "Units/U1.mnm, line 3", "END_FB without")]
    public void ConvertPseudoExpressions_BadFunctionBlock_ErrorNamesFileAndLine(string rendered, string where, string expectedFragment)
    {
        var ex = Assert.Throws<GrafcetStudio.App.Expressions.LogicExpressionParseException>(
            () => MnemonicEmitter.ConvertPseudoExpressions(rendered, new List<DeviceVariable>(), "Units/U1.mnm"));

        Assert.Contains(where, ex.Message);
        Assert.Contains(expectedFragment, ex.Message);
    }

    private static string[] SplitLines(string text)
        => text.Replace("\r", string.Empty).Split('\n', StringSplitOptions.RemoveEmptyEntries);
}
