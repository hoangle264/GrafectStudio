using GrafcetStudio.App.Expressions;
using GrafcetStudio.Domain.Models;
using System;
using System.Collections.Generic;
using System.Linq;

namespace GrafcetStudio.App.Generators.Keyence;

/// <summary>
/// What follows "->" on a rung line when it is more than outputs on one condition (docs/DESIGN_TEMPLATE_BLOCKS.md):
/// <list type="bullet">
/// <item><c>A -> SET X CON RES Y</c>, <c>A -> OUT X CON (C) OUT Y</c>: outputs one after the other on the same line,
/// with contacts of their own in between.</item>
/// <item><c>A -> [C -> OUT Y] [!D -> SET Z]</c>: branches with their own contacts, written with MPS / MRD / MPP.</item>
/// </list>
/// What can never be on (its loops rendered nothing) is left out, named in a comment above the rung.
/// </summary>
internal static class KeyenceRungOutputs
{
    /// <summary>One output. <paramref name="Con"/>: null = on the condition itself, else after the output before it, through these contacts ("" = none).</summary>
    private sealed record Output(string Text, KeyenceInstruction Instruction, string? Con);

    private sealed record Branch(string Condition, string Text, IReadOnlyList<Output> Outputs);

    public static bool IsExtended(string outputs)
        => outputs.StartsWith('[') || FindTopLevel(outputs, IsCon) >= 0;

    public static IList<string> Emit(string condition, string outputs, IList<DeviceVariable> vars)
    {
        // Read all of it first: a wrong output is an error also in a part that is left out.
        var branches = outputs.StartsWith('[')
            ? ReadBranches(outputs, vars)
            : new List<Branch> { new(string.Empty, outputs, ReadOutputs(outputs, vars)) };

        var common = ParseCondition(condition);
        if (LogicExpressionUtilities.IsFalse(common)) return new List<string> { Skipped(outputs) };

        var variables = vars.ToList();
        var comments = new List<string>();
        var kept = new List<List<string>>();
        foreach (var branch in branches)
        {
            var parsed = ParseCondition(branch.Condition);
            if (LogicExpressionUtilities.IsFalse(parsed))
            {
                comments.Add(Skipped(branch.Text));
                continue;
            }

            var lines = AndWithCurrent(parsed, variables);
            AddOutputs(branch.Outputs, lines, comments, variables);
            kept.Add(lines);
        }

        if (kept.Count == 0) return comments;

        // Unlike plain outputs, these need a logic result to start from: always on when there is no condition.
        var rung = new List<string>(comments);
        rung.AddRange(KeyenceMnemonicExpressionEmitter.EmitCondition(common, variables));
        for (var i = 0; i < kept.Count; i++)
        {
            if (kept.Count > 1) rung.Add(i == 0 ? "MPS" : i == kept.Count - 1 ? "MPP" : "MRD");
            rung.AddRange(kept[i]);
        }

        return rung;
    }

    private static void AddOutputs(IReadOnlyList<Output> outputs, List<string> lines, List<string> comments, IReadOnlyList<DeviceVariable> vars)
    {
        for (var i = 0; i < outputs.Count; i++)
        {
            var output = outputs[i];
            if (output.Con is not null)
            {
                var parsed = ParseCondition(output.Con);
                if (LogicExpressionUtilities.IsFalse(parsed))
                {
                    comments.Add(Skipped(string.Join(" CON ", outputs.Skip(i).Select(rest => rest.Text))));
                    return;
                }

                lines.Add("CON");
                lines.AddRange(AndWithCurrent(parsed, vars));
            }

            lines.AddRange(MnemonicEmitter.SplitMnemonicLines(KeyenceMnemonicInstructionEmitter.Format(output.Instruction)));
        }
    }

    private static string Skipped(string outputs) => $"; skipped, no condition: {outputs}";

    /// <summary>No text is no contact: always true. ("()" is an empty OR loop: never true.)</summary>
    private static LogicExpression ParseCondition(string condition)
        => string.IsNullOrWhiteSpace(condition) ? LogicExpressionUtilities.CreateTrue() : KeyenceMnemonicExpressionEmitter.Parse(condition);

    private static List<string> AndWithCurrent(LogicExpression condition, IReadOnlyList<DeviceVariable> vars)
        => KeyenceMnemonicExpressionEmitter
            .EmitCondition(condition, vars, new KeyenceExpressionEmitOptions { Mode = KeyenceExpressionEmitMode.AndWithCurrent })
            .ToList();

    // ---------- reading ----------

    private static List<Branch> ReadBranches(string text, IList<DeviceVariable> vars)
    {
        var branches = new List<Branch>();
        var rest = text.Trim();
        while (rest.Length > 0)
        {
            if (rest[0] != '[') throw new LogicExpressionParseException($"\"{rest}\" after a branch: every output of a rung with branches is inside [ ... ]");
            var end = FindClosing(rest, '[', ']');
            if (end < 0) throw new LogicExpressionParseException("a branch \"[\" is not closed with \"]\"");

            var inside = rest[1..end].Trim();
            var arrow = inside.IndexOf("->", StringComparison.Ordinal);
            if (arrow < 0) throw new LogicExpressionParseException($"the branch [{inside}] has no \"->\"");
            var outputs = inside[(arrow + 2)..].Trim();
            if (outputs.StartsWith('[')) throw new LogicExpressionParseException("a branch inside a branch is not supported: only one level of [ ... ]");
            branches.Add(new Branch(inside[..arrow].Trim(), outputs, ReadOutputs(outputs, vars)));
            rest = rest[(end + 1)..].Trim();
        }

        return branches;
    }

    /// <summary>"SET a, OUT b CON (C) RES d": outputs on the same condition, the last one may go on with CON.</summary>
    private static List<Output> ReadOutputs(string text, IList<DeviceVariable> vars)
    {
        var outputs = new List<Output>();
        foreach (var part in Split(text, (value, index) => value[index] == ',', 1))
        {
            if (outputs.Count > 0 && outputs[^1].Con is not null)
            {
                throw new LogicExpressionParseException($"\"{part.Trim()}\" after CON: only the last output of a condition may go on with CON");
            }

            var links = Split(part, IsCon, 3);
            for (var i = 0; i < links.Count; i++) outputs.Add(ReadOutput(links[i].Trim(), i > 0, vars));
        }

        return outputs;
    }

    private static Output ReadOutput(string text, bool afterCon, IList<DeviceVariable> vars)
    {
        string? con = null;
        if (afterCon)
        {
            con = string.Empty;
            if (text.StartsWith('('))
            {
                var end = FindClosing(text, '(', ')');
                if (end < 0) throw new LogicExpressionParseException("the contacts after CON are not closed with \")\"");
                con = text[1..end].Trim();
                text = text[(end + 1)..].Trim();
            }
        }

        var words = text.Split(new[] { ' ', '\t' }, 2, StringSplitOptions.RemoveEmptyEntries);
        var target = words.Length == 2 ? words[1].Trim() : string.Empty;
        var instruction = words.Length == 0 || target.Contains("->", StringComparison.Ordinal)
            ? null
            : MnemonicEmitter.ToInstruction(words[0], target, vars);
        if (instruction is null)
        {
            throw new LogicExpressionParseException($"\"{text}\" is not an output instruction (OUT, SET, RST, RES or MOV src dst)");
        }

        return new Output(text, instruction, con);
    }

    /// <summary>The word CON between two outputs (a lone "SET CON" writes a variable of that name).</summary>
    private static bool IsCon(string text, int index)
        => index > 0 && char.IsWhiteSpace(text[index - 1])
            && index + 3 < text.Length
            && string.CompareOrdinal(text, index, "CON", 0, 3) == 0
            && (char.IsWhiteSpace(text[index + 3]) || text[index + 3] == '(');

    private static int FindTopLevel(string text, Func<string, int, bool> match, int from = 0)
    {
        var depth = 0;
        for (var i = 0; i < text.Length; i++)
        {
            if (depth == 0 && i >= from && match(text, i)) return i;
            if (text[i] is '(' or '[') depth++;
            else if (text[i] is ')' or ']') depth--;
        }

        return -1;
    }

    private static List<string> Split(string text, Func<string, int, bool> match, int length)
    {
        var parts = new List<string>();
        var start = 0;
        for (var at = FindTopLevel(text, match); at >= 0; at = FindTopLevel(text, match, start))
        {
            parts.Add(text[start..at]);
            start = at + length;
        }

        parts.Add(text[start..]);
        return parts;
    }

    private static int FindClosing(string text, char open, char close)
    {
        var depth = 0;
        for (var i = 0; i < text.Length; i++)
        {
            if (text[i] == open) depth++;
            else if (text[i] == close && --depth == 0) return i;
        }

        return -1;
    }
}
