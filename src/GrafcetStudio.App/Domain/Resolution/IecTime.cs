using System;
using System.Globalization;
using System.Text.RegularExpressions;

namespace GrafcetStudio.Domain.Resolution;

/// <summary>
/// IEC 61131-3 TIME literals: <c>T#500MS</c>, <c>T#2S</c>, <c>TIME#1m30s</c>, <c>t#1.5s</c>.
/// The <c>T#</c> prefix is optional when reading, units are d, h, m, s, ms (any case), and <c>_</c> separators are allowed.
/// A bare number is read as milliseconds.
/// </summary>
public static class IecTime
{
    private static readonly Regex PrefixPattern = new(@"^(?:T|TIME)#", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly Regex PartPattern = new(@"(\d+(?:\.\d+)?)(ms|d|h|m|s)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    /// <summary>Reads an IEC time literal into milliseconds. False for empty, negative or unreadable text.</summary>
    public static bool TryParseMs(string? text, out double ms)
    {
        ms = 0;
        if (string.IsNullOrWhiteSpace(text)) return false;

        var body = PrefixPattern.Replace(text.Trim(), string.Empty).Replace("_", string.Empty);
        if (body.Length == 0) return false;

        if (double.TryParse(body, NumberStyles.Float, CultureInfo.InvariantCulture, out var bare))
        {
            if (bare < 0) return false;
            ms = bare;
            return true;
        }

        var matches = PartPattern.Matches(body);
        var consumed = 0;
        double total = 0;
        foreach (Match match in matches)
        {
            if (match.Index != consumed) return false;
            consumed += match.Length;
            var value = double.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture);
            total += value * match.Groups[2].Value.ToLowerInvariant() switch
            {
                "d" => 86_400_000,
                "h" => 3_600_000,
                "m" => 60_000,
                "s" => 1_000,
                _ => 1
            };
        }

        if (matches.Count == 0 || consumed != body.Length) return false;
        ms = total;
        return true;
    }

    /// <summary>Writes milliseconds as an upper-case IEC literal: 0 → T#0S, 2000 → T#2S, 500 → T#500MS, 1500 → T#1500MS.</summary>
    public static string Format(double ms)
    {
        var rounded = (long)Math.Round(Math.Max(0, ms), MidpointRounding.AwayFromZero);
        if (rounded == 0) return "T#0S";
        return rounded % 1000 == 0
            ? $"T#{(rounded / 1000).ToString(CultureInfo.InvariantCulture)}S"
            : $"T#{rounded.ToString(CultureInfo.InvariantCulture)}MS";
    }
}
