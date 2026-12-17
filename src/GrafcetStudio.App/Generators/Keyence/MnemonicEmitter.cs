using GrafcetStudio.App.Expressions;
using GrafcetStudio.Domain.Models;
using GrafcetStudio.Domain.Resolution;
using System;
using System.Collections.Generic;
using System.Linq;

namespace GrafcetStudio.App.Generators.Keyence;

public static class MnemonicEmitter
{
    public static string EmitRung(string condition, string instruction, string target, IList<DeviceVariable> vars)
        => JoinMnemonicLines(EmitRungLines(condition, instruction, target, vars));

    public static IList<string> EmitRungLines(string condition, string instruction, string target, IList<DeviceVariable> vars)
    {
        if (string.IsNullOrWhiteSpace(instruction) || string.IsNullOrWhiteSpace(target)) return new List<string>();

        var keyenceInstruction = ToInstruction(instruction, target, vars);
        if (keyenceInstruction is null) return new List<string>();

        if (string.IsNullOrWhiteSpace(condition))
        {
            return SplitMnemonicLines(KeyenceMnemonicInstructionEmitter.Format(keyenceInstruction));
        }

        return SplitMnemonicLines(KeyenceMnemonicExpressionEmitter.EmitExpressionAndInstruction(condition, vars.ToList(), keyenceInstruction));
    }

    public static IList<string> EmitConditionLines(string condition, IList<DeviceVariable> vars)
    {
        if (string.IsNullOrWhiteSpace(condition)) return new List<string>();

        return KeyenceMnemonicExpressionEmitter.EmitCondition(condition, vars.ToList()).ToList();
    }

    public static KeyenceInstruction? ToInstruction(string instruction, string target, IList<DeviceVariable> vars)
    {
        if (string.IsNullOrWhiteSpace(instruction)) return null;
        if (string.Equals(instruction.Trim(), "MOV", StringComparison.OrdinalIgnoreCase)) return ToMove(target, vars);
        if (string.IsNullOrWhiteSpace(target)) return null;

        var resolvedTarget = AddressResolver.Resolve(target, vars.ToList(), PlcAddressFormats.Keyence);
        return instruction.Trim().ToUpperInvariant() switch
        {
            "OUT" => KeyenceOutputInstruction.Create(KeyenceInstructionType.Out, resolvedTarget),
            "SET" => KeyenceOutputInstruction.Create(KeyenceInstructionType.Set, resolvedTarget),
            "RST" => KeyenceOutputInstruction.Create(KeyenceInstructionType.Rst, resolvedTarget),
            "RES" => KeyenceOutputInstruction.Create(KeyenceInstructionType.Res, resolvedTarget),
            _ => null
        };
    }

    /// <summary>"MOV src dst": both operands go through the variable table; a constant source (#10, $FF, T#2S) stays as written.</summary>
    private static KeyenceCustomInstruction ToMove(string? operands, IList<DeviceVariable> vars)
    {
        var parts = (operands ?? string.Empty).Split(new[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length != 2)
        {
            throw new LogicExpressionParseException($"MOV needs a source and a destination (MOV src dst), got \"MOV {(operands ?? string.Empty).Trim()}\"");
        }

        var source = parts[0].Contains('#') || parts[0].StartsWith('$')
            ? parts[0]
            : AddressResolver.Resolve(parts[0], vars.ToList(), PlcAddressFormats.Keyence);
        var destination = AddressResolver.Resolve(parts[1], vars.ToList(), PlcAddressFormats.Keyence);
        return new KeyenceCustomInstruction { Mnemonic = "MOV", Operands = new[] { source, destination } };
    }

    public static string ConvertPseudoExpressions(string rendered, IList<DeviceVariable> vars, string? sourceName = null)
    {
        if (string.IsNullOrWhiteSpace(rendered)) return rendered;

        var lines = rendered.Replace("\r", string.Empty).Split('\n');
        var output = new List<string>(lines.Length);

        for (var i = 0; i < lines.Length; i++)
        {
            var rawLine = lines[i];
            IList<string> mnemonicLines;
            try
            {
                if (TryReadFunctionBlockHeader(rawLine, out var fbCondition))
                {
                    var end = Array.FindIndex(lines, i + 1, line => IsFunctionBlockEnd(line));
                    if (end < 0) throw new LogicExpressionParseException($"a \"{FunctionBlockArrow}\" line needs a closing {FunctionBlockEnd} line");
                    output.AddRange(EmitFunctionBlock(fbCondition, lines[(i + 1)..end], vars));
                    i = end;
                    continue;
                }

                if (IsFunctionBlockEnd(rawLine)) throw new LogicExpressionParseException($"{FunctionBlockEnd} without a \"{FunctionBlockArrow}\" line before it");

                if (!TryConvertPseudoExpressionLine(rawLine, vars, out mnemonicLines))
                {
                    output.Add(rawLine);
                    continue;
                }
            }
            catch (LogicExpressionParseException ex)
            {
                // The parser only sees the condition; name the rendered line (and file) so a bad
                // value from a table (IO mapping, variables, ...) can be found.
                var where = string.IsNullOrWhiteSpace(sourceName) ? $"line {i + 1}" : $"{sourceName}, line {i + 1}";
                throw new LogicExpressionParseException($"{where}: \"{rawLine.Trim()}\" -> {ex.Message}", ex);
            }

            output.AddRange(mnemonicLines);
        }

        return string.Join(Environment.NewLine, output);
    }

    private const string FunctionBlockArrow = "-> FB";
    private const string FunctionBlockEnd = "END_FB";

    /// <summary>"cond -> FB" opens an FB box: the lines up to END_FB are written as they are, after the condition.</summary>
    private static bool TryReadFunctionBlockHeader(string? rawLine, out string condition)
    {
        condition = string.Empty;
        if (string.IsNullOrWhiteSpace(rawLine)) return false;
        var trimmed = System.Net.WebUtility.HtmlDecode(rawLine).Trim();
        if (trimmed.StartsWith(";", StringComparison.Ordinal)) return false;
        var arrowIndex = trimmed.IndexOf("->", StringComparison.Ordinal);
        if (arrowIndex < 0 || !string.Equals(trimmed[(arrowIndex + 2)..].Trim(), "FB", StringComparison.Ordinal)) return false;
        condition = trimmed[..arrowIndex].Trim();
        return true;
    }

    private static bool IsFunctionBlockEnd(string? rawLine)
        => string.Equals(rawLine?.Trim(), FunctionBlockEnd, StringComparison.Ordinal);

    /// <summary>
    /// An FB box: the condition once, then the box lines exactly as typed (after Handlebars). The lines are not
    /// resolved or re-spaced; "???" (a parameter left out, the FB takes its default) stays as it is.
    /// </summary>
    private static IList<string> EmitFunctionBlock(string condition, IEnumerable<string> body, IList<DeviceVariable> vars)
    {
        var boxLines = body
            .Select(line => System.Net.WebUtility.HtmlDecode(line).TrimEnd())
            .Where(line => line.Trim().Length > 0)
            .ToList();
        if (boxLines.Count == 0) throw new LogicExpressionParseException($"the FB box is empty: write the call between \"{FunctionBlockArrow}\" and {FunctionBlockEnd}");

        var lines = new List<string>();
        if (!string.IsNullOrWhiteSpace(condition))
        {
            var parsed = KeyenceMnemonicExpressionEmitter.Parse(condition);
            if (LogicExpressionUtilities.IsFalse(parsed))
            {
                // As for an output rung: every loop of the condition rendered nothing, so the box is never called.
                return new List<string> { $"; skipped, no condition: FB {boxLines[0].Trim()}" };
            }

            lines.AddRange(KeyenceMnemonicExpressionEmitter.EmitCondition(parsed, vars.ToList()));
        }

        lines.AddRange(boxLines);
        return lines;
    }

    public static bool TryConvertPseudoExpressionLine(string? rawLine, IList<DeviceVariable> vars, out IList<string> mnemonicLines)
    {
        mnemonicLines = new List<string>();
        if (string.IsNullOrWhiteSpace(rawLine)) return false;

        var trimmed = System.Net.WebUtility.HtmlDecode(rawLine).Trim();
        if (trimmed.StartsWith(";", StringComparison.Ordinal) || !trimmed.Contains("->", StringComparison.Ordinal)) return false;

        var arrowIndex = trimmed.IndexOf("->", StringComparison.Ordinal);
        if (arrowIndex < 0 || arrowIndex >= trimmed.Length - 2) return false;

        var condition = trimmed[..arrowIndex].Trim();
        var instructionPart = trimmed[(arrowIndex + 2)..].Trim();

        // "cond -> SET a, RES b": one condition, several outputs, all after the same logic result.
        var parts = instructionPart.Split(',');
        var instructions = new List<KeyenceInstruction>(parts.Length);
        foreach (var part in parts)
        {
            var split = part.Trim().Split(new[] { ' ', '\t' }, 2, StringSplitOptions.RemoveEmptyEntries);
            var target = split.Length == 2 ? split[1].Trim() : string.Empty;
            var instruction = split.Length == 0 || target.Contains("->", StringComparison.Ordinal)
                ? null
                : ToInstruction(split[0], target, vars);
            if (instruction is null)
            {
                // A single unknown instruction is not a rung line: it stays as written (as before).
                if (parts.Length == 1) return false;
                throw new LogicExpressionParseException($"\"{part.Trim()}\" is not an output instruction (OUT, SET, RST, RES or MOV src dst)");
            }

            instructions.Add(instruction);
        }

        // An empty condition writes the outputs alone, as before ("{{#if isFirst}} -> SET {{execAddress}}").
        var lines = new List<string>();
        if (!string.IsNullOrWhiteSpace(condition))
        {
            var parsed = KeyenceMnemonicExpressionEmitter.Parse(condition);
            if (LogicExpressionUtilities.IsFalse(parsed))
            {
                // Every loop of the condition rendered nothing ("( | ) -> SET Y0100"): the rung can never be on.
                mnemonicLines = new List<string> { $"; skipped, no condition: {instructionPart}" };
                return true;
            }

            lines.AddRange(KeyenceMnemonicExpressionEmitter.EmitCondition(parsed, vars.ToList()));
        }
        foreach (var instruction in instructions)
        {
            lines.AddRange(SplitMnemonicLines(KeyenceMnemonicInstructionEmitter.Format(instruction)));
        }

        mnemonicLines = lines;
        return true;
    }

    public static string JoinMnemonicLines(IEnumerable<string> lines)
        => string.Join(Environment.NewLine, lines.Where(line => !string.IsNullOrWhiteSpace(line)));

    public static string JoinMnemonicBlocks(IEnumerable<string> blocks)
        => string.Join(Environment.NewLine, blocks.Where(block => !string.IsNullOrWhiteSpace(block)));

    public static IList<string> SplitMnemonicLines(string text)
        => string.IsNullOrWhiteSpace(text)
            ? new List<string>()
            : text.Replace("\r", string.Empty).Split('\n', StringSplitOptions.RemoveEmptyEntries).ToList();
}
