using GrafcetStudio.App.Generators.Common;
using GrafcetStudio.Domain.Models;
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;

namespace GrafcetStudio.App.Generators.Keyence;

/// <summary>
/// Splits generated KV mnemonic text into rungs with stable keys (docs/DESIGN_OUTPUT_DIFF.md).
/// Works on the rendered text, so templates need no markers: a rung is its leading comment lines
/// plus a condition block and the output instructions after it, with the branches (MPS / MRD / MPP) and CON lines that belong to it. The key is the symbolic coil —
/// the destination of the first output instruction, named through <see cref="RungSymbolTable"/>.
/// </summary>
public static class KeyenceRungExtractor
{
    // Opcodes that load, combine or branch a condition; anything else writes something (OUT, SET, MOV, ...).
    private static readonly string[] ConditionPrefixes = ["LD", "AND", "AN", "OR", "MPS", "MRD", "MPP", "INV", "MEP", "MEF", "NOT", "CON"];

    public static List<GeneratedRung> Extract(string? content, RungSymbolTable symbols)
    {
        var drafts = Split(content);
        var rungs = drafts.Select(draft => Build(draft, symbols)).ToList();
        AssignUniqueKeys(rungs);
        var result = rungs.Select(rung => rung.Rung).ToList();
        FillEnclosedFlows(result, symbols);
        return result;
    }

    /// <summary>
    /// A rung whose coil is not a step bit (a device OUT written inside a step section) belongs to the
    /// flow when rungs of that same flow come right before and after it, so "copy whole flow" stays one
    /// contiguous block. Rungs in a separate output section are not enclosed and keep no flow.
    /// </summary>
    private static void FillEnclosedFlows(List<GeneratedRung> rungs, RungSymbolTable symbols)
    {
        var index = 0;
        while (index < rungs.Count)
        {
            if (rungs[index].FlowId is not null) { index++; continue; }

            var end = index;
            while (end < rungs.Count && rungs[end].FlowId is null) end++;
            var before = index > 0 ? rungs[index - 1].FlowId : null;
            var after = end < rungs.Count ? rungs[end].FlowId : null;
            if (before is not null && string.Equals(before, after, StringComparison.OrdinalIgnoreCase))
            {
                for (var i = index; i < end; i++)
                {
                    rungs[i].FlowId = before;
                    rungs[i].FlowName = symbols.FlowName(before);
                }
            }
            index = end;
        }
    }

    private sealed class Draft
    {
        public List<string> Lines { get; } = new();
        public List<string> Instructions { get; } = new();
        /// <summary>The last instruction is an output, not one that leads on from it (CON, MRD, MPP, a contact).</summary>
        public bool AtOutput { get; set; }
        /// <summary>MPS still open: more branches follow.</summary>
        public int Branches { get; set; }
        /// <summary>The next LD or comment starts another rung. Same rule as kvladder's.</summary>
        public bool Complete => AtOutput && Branches == 0;
    }

    private sealed record BuiltRung(GeneratedRung Rung, string BaseKey, string FirstCondition);

    private static List<Draft> Split(string? content)
    {
        var drafts = new List<Draft>();
        if (string.IsNullOrWhiteSpace(content)) return drafts;

        var current = new Draft();
        void Close()
        {
            if (current.Instructions.Count > 0) drafts.Add(current);
            current = new Draft();
        }

        foreach (var raw in content.Replace("\r", string.Empty).Split('\n'))
        {
            var line = raw.TrimEnd();
            var trimmed = line.Trim();
            if (trimmed.Length == 0) continue;

            if (trimmed.StartsWith(';'))
            {
                // A comment after the outputs belongs to the next rung.
                if (current.Complete) Close();
                current.Lines.Add(line);
                continue;
            }

            var opcode = Opcode(trimmed);
            // The file frame KeyenceMnemonicFormat adds (DEVICE:57 header, END/ENDH) is not a rung.
            if (IsFileFrame(opcode)) continue;

            var isCondition = IsCondition(opcode);
            if (current.Complete && opcode.StartsWith("LD", StringComparison.Ordinal)) Close();

            current.Lines.Add(line);
            current.Instructions.Add(trimmed);
            current.AtOutput = !isCondition;
            if (opcode == "MPS") current.Branches++;
            else if (opcode == "MPP" && current.Branches > 0) current.Branches--;
        }

        // Trailing comments with no instruction after them are not a rung.
        Close();
        return drafts;
    }

    private static bool IsFileFrame(string opcode) =>
        opcode is "END" or "ENDH" || opcode.StartsWith("DEVICE:", StringComparison.Ordinal);

    private static BuiltRung Build(Draft draft, RungSymbolTable symbols)
    {
        var parsed = draft.Instructions.Select(Parse).ToList();
        var code = string.Join("\n", parsed.Select(item => Join(item.Opcode, item.Operands)));
        var symbolicLines = parsed.Select(item => Join(item.Opcode, Symbolize(item.Operands, symbols))).ToList();

        var output = parsed.FirstOrDefault(item => !IsCondition(item.Opcode));
        var coil = output is null ? null : Destination(output.Opcode, output.Operands);
        var coilSymbol = coil is null ? null : symbols.Find(coil);
        var baseKey = coil is null
            ? output?.Opcode ?? symbolicLines.FirstOrDefault() ?? string.Empty
            : coilSymbol?.Name ?? coil;

        var flowId = coilSymbol?.FlowId;
        var rung = new GeneratedRung
        {
            Key = baseKey,
            FlowId = flowId,
            FlowName = symbols.FlowName(flowId),
            Text = string.Join(Environment.NewLine, draft.Lines),
            Code = code,
            Symbolic = string.Join("\n", symbolicLines)
        };

        var firstCondition = parsed.Count > 0 && IsCondition(parsed[0].Opcode) ? symbolicLines[0] : string.Empty;
        return new BuiltRung(rung, baseKey, firstCondition);
    }

    /// <summary>
    /// Rungs writing the same coil (double coil, a step register written by every step) get the
    /// first condition line added to the key, then an ordinal if that is still not enough. Every rung
    /// of such a group gets the suffix, so deleting the first one does not rename the others.
    /// </summary>
    private static void AssignUniqueKeys(List<BuiltRung> rungs)
    {
        foreach (var group in rungs.GroupBy(rung => rung.BaseKey, StringComparer.OrdinalIgnoreCase).Where(group => group.Count() > 1))
        {
            foreach (var rung in group)
            {
                rung.Rung.Key = string.IsNullOrEmpty(rung.FirstCondition) ? rung.BaseKey : $"{rung.BaseKey} @ {rung.FirstCondition}";
            }
        }

        foreach (var group in rungs.GroupBy(rung => rung.Rung.Key, StringComparer.OrdinalIgnoreCase).Where(group => group.Count() > 1))
        {
            var ordinal = 1;
            foreach (var rung in group) rung.Rung.Key = $"{rung.Rung.Key} #{ordinal++}";
        }
    }

    private sealed record Instruction(string Opcode, IReadOnlyList<string> Operands);

    private static Instruction Parse(string instruction)
    {
        var withoutComment = instruction.Split(';', 2)[0];
        var tokens = withoutComment.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        return tokens.Length == 0
            ? new Instruction(string.Empty, Array.Empty<string>())
            : new Instruction(tokens[0].ToUpperInvariant(), tokens.Skip(1).ToList());
    }

    private static string Opcode(string instruction) => Parse(instruction).Opcode;

    private static bool IsCondition(string opcode)
        => ConditionPrefixes.Any(prefix => opcode.StartsWith(prefix, StringComparison.Ordinal));

    /// <summary>What the instruction writes: the last operand of a move (MOV #5 DM10), else the first (OUT R500, SET MR1).</summary>
    private static string? Destination(string opcode, IReadOnlyList<string> operands)
    {
        if (operands.Count == 0) return null;
        return opcode.Contains("MOV", StringComparison.Ordinal) ? operands[^1] : operands[0];
    }

    private static IReadOnlyList<string> Symbolize(IReadOnlyList<string> operands, RungSymbolTable symbols)
    {
        var found = operands.Select(symbols.Find).ToList();
        // In a line that reads or writes a numeric step register, its #constants are step numbers.
        var registerFlow = found.FirstOrDefault(symbol => symbol?.IsStepRegister == true)?.FlowId;

        return operands.Select((operand, index) =>
        {
            if (found[index] is { } symbol) return symbol.Name;
            if (registerFlow is not null
                && operand.StartsWith('#')
                && int.TryParse(operand[1..], NumberStyles.Integer, CultureInfo.InvariantCulture, out var value)
                && symbols.FindStepValue(registerFlow, value) is { } step)
            {
                return step;
            }
            return operand;
        }).ToList();
    }

    private static string Join(string opcode, IReadOnlyList<string> operands)
        => operands.Count == 0 ? opcode : $"{opcode} {string.Join(" ", operands)}";
}
