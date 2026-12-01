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
        if (string.IsNullOrWhiteSpace(instruction) || string.IsNullOrWhiteSpace(target)) return null;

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
        var instructionSplit = instructionPart.Split(new[] { ' ', '\t' }, 2, StringSplitOptions.RemoveEmptyEntries);
        if (instructionSplit.Length < 2) return false;

        var instruction = instructionSplit[0].Trim();
        var target = instructionSplit[1].Trim();
        if (string.IsNullOrWhiteSpace(instruction)
            || string.IsNullOrWhiteSpace(target)
            || target.Contains("->", StringComparison.Ordinal))
        {
            return false;
        }

        mnemonicLines = EmitRungLines(condition, instruction, target, vars);
        return mnemonicLines.Count > 0;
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
