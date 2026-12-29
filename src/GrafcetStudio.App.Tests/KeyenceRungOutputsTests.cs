using GrafcetStudio.App.Expressions;
using GrafcetStudio.App.Generators.Common;
using GrafcetStudio.App.Generators.Keyence;
using GrafcetStudio.App.Services;
using GrafcetStudio.CodeGen.Template;
using GrafcetStudio.Domain.Models;
using HandlebarsDotNet;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>CON lines, branches (MPS / MRD / MPP) and AND loops that start a parallel branch (docs/DESIGN_TEMPLATE_BLOCKS.md).</summary>
public class KeyenceRungOutputsTests
{
    [Theory]
    // KV STUDIO draws both forms on one line (checked by importing them, 2026-12-29).
    [InlineData("A -> SET X CON RES Y", "LD A|SET X|CON|RES Y")]
    [InlineData("A -> OUT X CON (C) OUT Y", "LD A|OUT X|CON|AND C|OUT Y")]
    [InlineData("A -> MOV #1 DM0 CON SET X CON RES Y", "LD A|MOV #1 DM0|CON|SET X|CON|RES Y")]
    [InlineData("A -> RES Z, OUT X CON (C | !D) OUT Y", "LD A|RES Z|OUT X|CON|LD C|ORB D|ANL|OUT Y")]
    [InlineData("A -> OUT X CON (CMP(DM1, #2, &gt;=) & C) OUT Y", "LD A|OUT X|CON|AND>= DM1 #2|AND C|OUT Y")]
    [InlineData("A -> OUT X CON () OUT Y", "LD A|OUT X|CON|OUT Y")]
    [InlineData(" -> SET X CON RES Y", "LD CR2002|SET X|CON|RES Y")]
    [InlineData("A -> SET CON", "LD A|SET CON")]
    [InlineData("A -> SET CON, RES X", "LD A|SET CON|RES X")]
    // branches
    [InlineData("A & B -> [C -> OUT Y] [!D -> SET Z]", "LD A|AND B|MPS|AND C|OUT Y|MPP|ANB D|SET Z")]
    [InlineData("A -> [B -> OUT X] [C -> OUT Y] [D -> OUT Z]", "LD A|MPS|AND B|OUT X|MRD|AND C|OUT Y|MPP|AND D|OUT Z")]
    [InlineData("A -> [B -> OUT W] [C -> OUT X] [D -> OUT Y] [E -> OUT Z]", "LD A|MPS|AND B|OUT W|MRD|AND C|OUT X|MRD|AND D|OUT Y|MPP|AND E|OUT Z")]
    [InlineData("A -> [-> OUT Y] [D -> SET Z]", "LD A|MPS|OUT Y|MPP|AND D|SET Z")]
    [InlineData("(A | B) -> [(C | D & E) & F -> OUT Y] [G -> SET Z, RES W]", "LD A|OR B|MPS|LD C|LD D|AND E|ORL|ANL|AND F|OUT Y|MPP|AND G|SET Z|RES W")]
    [InlineData("A -> [B -> OUT X CON (C) OUT Y] [D -> SET Z CON RES W]", "LD A|MPS|AND B|OUT X|CON|AND C|OUT Y|MPP|AND D|SET Z|CON|RES W")]
    [InlineData("A -> [C -> OUT Y]", "LD A|AND C|OUT Y")]
    [InlineData(" -> [C -> OUT Y] [D -> SET Z]", "LD CR2002|MPS|AND C|OUT Y|MPP|AND D|SET Z")]
    // a part that can never be on is left out, and the branches left are counted again
    [InlineData("( | ) -> [C -> OUT Y] [D -> SET Z]", "; skipped, no condition: [C -> OUT Y] [D -> SET Z]")]
    [InlineData("A -> [B -> OUT X] [( | ) -> OUT Y, SET W] [D -> OUT Z]", "; skipped, no condition: OUT Y, SET W|LD A|MPS|AND B|OUT X|MPP|AND D|OUT Z")]
    [InlineData("A -> [( | ) -> OUT Y] [D -> OUT Z]", "; skipped, no condition: OUT Y|LD A|AND D|OUT Z")]
    [InlineData("A -> [( | ) -> OUT Y] [D & () -> OUT Z]", "; skipped, no condition: OUT Y|; skipped, no condition: OUT Z")]
    [InlineData("A -> OUT X CON (( | )) OUT Y CON SET Z", "; skipped, no condition: OUT Y CON SET Z|LD A|OUT X")]
    public void RungLine_WritesMnemonic(string line, string expected)
        => Assert.Equal(expected.Split('|'), Emit(line));

    [Theory]
    [InlineData("A -> [B -> [C -> OUT X] [D -> OUT Y]] [E -> OUT Z]", "only one level")]
    [InlineData("A -> [B -> OUT X", "not closed")]
    [InlineData("A -> [B] [C -> OUT X]", "has no \"->\"")]
    [InlineData("A -> [B -> OUT X], OUT Y", "inside [ ... ]")]
    [InlineData("A -> [B -> FOO X] [C -> OUT Y]", "\"FOO X\" is not an output instruction")]
    [InlineData("A -> [( | ) -> FOO X] [C -> OUT Y]", "\"FOO X\" is not an output instruction")]
    [InlineData("A -> OUT X CON (C) OUT Y, SET Z", "only the last output")]
    [InlineData("A -> OUT X CON (C OUT Y", "not closed")]
    [InlineData("A -> OUT X CON (C)", "\"\" is not an output instruction")]
    public void RungLine_Bad_ErrorNamesFileAndLine(string line, string fragment)
    {
        var ex = Assert.Throws<LogicExpressionParseException>(() => MnemonicEmitter.ConvertPseudoExpressions(line, new List<DeviceVariable>(), "Units/U1.mnm"));
        Assert.Contains("Units/U1.mnm, line 1", ex.Message);
        Assert.Contains(fragment, ex.Message);
    }

    [Fact]
    public void RungLine_ResolvesEveryOperand()
    {
        var vars = new List<DeviceVariable>
        {
            new() { Label = "Cyl1", SignalAddresses = new Dictionary<string, string> { ["Home"] = "MR501", ["Work"] = "MR502" } }
        };
        var output = MnemonicEmitter.ConvertPseudoExpressions("A -> [Cyl1.Home -> OUT Cyl1.Work CON (!Cyl1.Work) MOV Cyl1.Home DM0] [B -> SET Cyl1.Home]", vars);
        Assert.Equal("LD A|MPS|AND MR501|OUT MR502|CON|ANB MR502|MOV MR501 DM0|MPP|AND B|SET MR501".Split('|'), Lines(output));
    }

    // ---------- an AND loop that starts a branch: no item = nothing asked for, as in the rest of a row ----------

    [Theory]
    [InlineData("M & (TRUE{{#each L}} & {{this}}{{/each}} | T1) -> OUT Y", "", "LD M|OUT Y")]
    [InlineData("M & (TRUE{{#each L}} & {{this}}{{/each}} | T1) -> OUT Y", "A", "LD M|LD A|OR T1|ANL|OUT Y")]
    [InlineData("M & (TRUE{{#each L}} & {{this}}{{/each}} | T1) -> OUT Y", "A B", "LD M|LD A|AND B|OR T1|ANL|OUT Y")]
    [InlineData("M & (T1 | TRUE{{#each L}} & {{this}}{{/each}}) -> OUT Y", "", "LD M|OUT Y")]
    [InlineData("M & (T1 | TRUE{{#each L}} & {{this}}{{/each}}) -> OUT Y", "A", "LD M|LD T1|OR A|ANL|OUT Y")]
    [InlineData("M & (T1 | TRUE{{#each L}} & {{this}}{{/each}}) -> OUT Y", "A B", "LD M|LD T1|LD A|AND B|ORL|ANL|OUT Y")]
    [InlineData("(TRUE{{#each L}} & {{this}}{{/each}} | T1) -> OUT Y", "", "LD CR2002|OUT Y")]
    [InlineData("M & (TRUE{{#each L}} & {{this}}{{/each}} & N | T1) -> OUT Y", "", "LD M|LD N|OR T1|ANL|OUT Y")]
    // an empty OR loop still adds no branch
    [InlineData("M & ({{#each L}} | {{this}}{{/each}} | T1) -> OUT Y", "", "LD M|AND T1|OUT Y")]
    // the contacts of an output branch or a CON line may be a loop alone
    [InlineData("M -> [{{#each L}} & {{this}}{{/each}} -> OUT Y] [N -> OUT Z]", "", "LD M|MPS|OUT Y|MPP|AND N|OUT Z")]
    [InlineData("M -> [{{#each L}} & {{this}}{{/each}} -> OUT Y] [N -> OUT Z]", "A B", "LD M|MPS|AND A|AND B|OUT Y|MPP|AND N|OUT Z")]
    [InlineData("M -> OUT Z CON ({{#each L}} & {{this}}{{/each}}) OUT Y", "", "LD M|OUT Z|CON|OUT Y")]
    [InlineData("M -> OUT Z CON ({{#each L}} & {{this}}{{/each}}) OUT Y", "A B", "LD M|OUT Z|CON|AND A|AND B|OUT Y")]
    public void AndLoopFirst_NoOneOrSeveralItems(string template, string items, string expected)
    {
        var rendered = Handlebars.Create().Compile(template)(new { L = items.Split(' ', StringSplitOptions.RemoveEmptyEntries) });
        Assert.Equal(expected.Split('|'), Emit(rendered));
    }

    [Theory]
    [InlineData("A & TRUE & B -> OUT Y", "LD A|AND B|OUT Y")]
    [InlineData("!TRUE -> OUT Y", "; skipped, no condition: OUT Y")]
    [InlineData("!(TRUE | A) & B -> OUT Y", "; skipped, no condition: OUT Y")]
    public void TrueWord_IsWorkedOut(string line, string expected) => Assert.Equal(expected.Split('|'), Emit(line));

    // ---------- the mnemonic does what the line says ----------

    [Theory]
    [InlineData("A & (B | C) -> [(C | D) & !E -> OUT X] [-> OUT Y] [A & (D & E | !B) -> OUT Z]")]
    [InlineData("A -> [B -> OUT X CON (C | D) OUT Y] [!B -> OUT Z CON (E & (C | !D)) OUT W]")]
    [InlineData("(A | !B) -> OUT X CON (C) OUT Y CON ((D | E) & !C) OUT Z")]
    public void Mnemonic_EqualsTheLine_ForEveryInput(string line)
    {
        var mnemonic = Emit(line);
        var names = new[] { "A", "B", "C", "D", "E" };
        for (var bits = 0; bits < 1 << names.Length; bits++)
        {
            var inputs = names.Select((name, i) => (name, on: (bits >> i & 1) == 1)).ToDictionary(x => x.name, x => x.on);
            Assert.Equal(Expected(line, inputs), Run(mnemonic, inputs));
        }
    }

    /// <summary>What the line says, output by output: common AND branch AND the contacts of every CON up to the output.</summary>
    private static Dictionary<string, bool> Expected(string line, Dictionary<string, bool> inputs)
    {
        var result = new Dictionary<string, bool>();
        var arrow = line.IndexOf("->", StringComparison.Ordinal);
        var common = Eval(line[..arrow], inputs);
        var rest = line[(arrow + 2)..].Trim();
        foreach (var branch in rest.StartsWith('[') ? rest[1..^1].Split("] [") : new[] { "-> " + rest })
        {
            var sides = branch.Split("->");
            var on = common && Eval(sides[0], inputs);
            foreach (var link in sides[1].Split(" CON "))
            {
                var output = link.LastIndexOf("OUT ", StringComparison.Ordinal);
                on = on && Eval(link[..output], inputs);
                result[link[(output + 4)..].Trim()] = on;
            }
        }

        return result;
    }

    private static bool Eval(string expression, Dictionary<string, bool> inputs)
        => string.IsNullOrWhiteSpace(expression) || Eval(KeyenceMnemonicExpressionEmitter.Parse(expression), inputs);

    private static bool Eval(LogicExpression e, Dictionary<string, bool> inputs) => e.Type switch
    {
        "TAG" => inputs[e.Ref!] != e.Negated,
        "AND" => e.Nodes.All(node => Eval(node, inputs)),
        "OR" => e.Nodes.Any(node => Eval(node, inputs)),
        _ => throw new NotSupportedException(e.Type)
    };

    /// <summary>A KV scan of one rung: a stack of blocks, a stack of its own for MPS.</summary>
    private static Dictionary<string, bool> Run(IEnumerable<string> mnemonic, Dictionary<string, bool> inputs)
    {
        var blocks = new Stack<bool>();
        var saved = new Stack<bool>();
        var outputs = new Dictionary<string, bool>();
        foreach (var line in mnemonic)
        {
            var words = line.Split(' ');
            bool Input() => inputs[words[1]];
            void Top(Func<bool, bool> change) => blocks.Push(change(blocks.Pop()));
            switch (words[0])
            {
                case "LD": blocks.Push(Input()); break;
                case "LDB": blocks.Push(!Input()); break;
                case "AND": Top(on => on & Input()); break;
                case "ANB": Top(on => on & !Input()); break;
                case "OR": Top(on => on | Input()); break;
                case "ORB": Top(on => on | !Input()); break;
                case "ANL": { var last = blocks.Pop(); Top(on => on & last); break; }
                case "ORL": { var last = blocks.Pop(); Top(on => on | last); break; }
                case "MPS": saved.Push(blocks.Peek()); break;
                case "MRD": Top(_ => saved.Peek()); break;
                case "MPP": Top(_ => saved.Pop()); break;
                case "CON": break;
                case "OUT": outputs[words[1]] = blocks.Peek(); break;
                default: throw new NotSupportedException(line);
            }
        }

        Assert.Single(blocks);
        Assert.Empty(saved);
        return outputs;
    }

    // ---------- the sample imported in KV STUDIO ----------

    private const string SampleTemplate = """
        ;R1 CON
        MR2000 -> SET MR3000 CON RES MR3001
        ;R2 CON with a contact
        MR2001 -> OUT MR3002 CON (MR2002) OUT MR3003
        ;R3 CON with contacts in parallel
        MR2003 -> OUT MR3004 CON ((MR2004 | !MR2005) & MR2006) OUT MR3005
        ;R4 two branches
        MR2007 & MR2008 -> [MR2009 -> OUT MR3006] [!MR2010 -> SET MR3007]
        ;R5 three branches
        MR2011 -> [MR2012 -> OUT MR3008] [MR2013 -> OUT MR3009] [MR2014 -> OUT MR3010]
        ;R6 branches with contacts in parallel
        (MR2015 | MR2100) -> [(MR2101 | MR2102) & MR2103 -> OUT MR3011] [(MR2104 | MR2105 & MR2106) -> OUT MR3012, SET MR3013]
        ;R7 branch with CON
        MR2107 -> [MR2108 -> OUT MR3014 CON (MR2109) OUT MR3015] [MR2110 -> SET MR3100 CON RES MR3101]
        ;R8 first and middle branch without a contact
        MR2111 -> [-> OUT MR3102] [MR2112 -> OUT MR3103] [-> OUT MR3104] [MR2113 -> OUT MR3105]
        ;R9 always on
        (TRUE | MR2114) -> OUT MR3106
        """;

    /// <summary>
    /// What the emitter writes for the lines above, one rung a line. Imported in KV STUDIO by hand (2026-12-29);
    /// tests/web/kvladder-bundle.test.js reads the same rungs with kvladder: change both together.
    /// </summary>
    private const string SampleMnemonic = """
        LD MR2000 / SET MR3000 / CON / RES MR3001
        LD MR2001 / OUT MR3002 / CON / AND MR2002 / OUT MR3003
        LD MR2003 / OUT MR3004 / CON / LD MR2004 / ORB MR2005 / ANL / AND MR2006 / OUT MR3005
        LD MR2007 / AND MR2008 / MPS / AND MR2009 / OUT MR3006 / MPP / ANB MR2010 / SET MR3007
        LD MR2011 / MPS / AND MR2012 / OUT MR3008 / MRD / AND MR2013 / OUT MR3009 / MPP / AND MR2014 / OUT MR3010
        LD MR2015 / OR MR2100 / MPS / LD MR2101 / OR MR2102 / ANL / AND MR2103 / OUT MR3011 / MPP / LD MR2104 / LD MR2105 / AND MR2106 / ORL / ANL / OUT MR3012 / SET MR3013
        LD MR2107 / MPS / AND MR2108 / OUT MR3014 / CON / AND MR2109 / OUT MR3015 / MPP / AND MR2110 / SET MR3100 / CON / RES MR3101
        LD MR2111 / MPS / OUT MR3102 / MRD / AND MR2112 / OUT MR3103 / MRD / OUT MR3104 / MPP / AND MR2113 / OUT MR3105
        LD CR2002 / OUT MR3106
        """;

    [Fact]
    public void Sample_IsWritten_AndSplitsIntoItsRungs()
    {
        var text = KeyenceMnemonicFormat.Normalize(MnemonicEmitter.ConvertPseudoExpressions(SampleTemplate, new List<DeviceVariable>()));

        var rungs = KeyenceRungExtractor.Extract(text, RungSymbolTable.Build(new CodegenPayload()));

        Assert.Equal(Lines(SampleMnemonic), rungs.Select(rung => rung.Code.Replace("\n", " / ")));
        Assert.All(rungs, (rung, i) => Assert.Contains($";R{i + 1} ", rung.Text));
    }

    // ---------- output diff: one rung stays one rung ----------

    [Fact]
    public void RungExtractor_KeepsBranchesAndConLinesInOneRung()
    {
        var rungs = new[]
        {
            "A -> [B -> OUT MR1] [(C | D) -> OUT MR2] [(E | F) & G -> OUT MR3]",
            "H -> OUT MR4 CON (C | D) OUT MR5",
            "A -> [( | ) -> OUT MR9] [B -> OUT MR6] [C -> OUT MR7]",
            "I -> OUT MR8"
        };
        var text = MnemonicEmitter.ConvertPseudoExpressions(string.Join("\n", rungs.Select((rung, i) => $";rung {i}\n{rung}")), new List<DeviceVariable>());

        var split = KeyenceRungExtractor.Extract(text, RungSymbolTable.Build(new CodegenPayload()));

        Assert.Equal(new[] { "MR1", "MR4", "MR6", "MR8" }, split.Select(rung => rung.Key));
        Assert.Equal(Lines(text), split.SelectMany(rung => Lines(rung.Text)));
    }

    private static string[] Emit(string line) => Lines(MnemonicEmitter.ConvertPseudoExpressions(line, new List<DeviceVariable>()));

    private static string[] Lines(string text) => text.Replace("\r", string.Empty).Split('\n')
        .Select(line => line.StartsWith(';') ? line : string.Join(' ', line.Split(' ', StringSplitOptions.RemoveEmptyEntries))).ToArray();
}
