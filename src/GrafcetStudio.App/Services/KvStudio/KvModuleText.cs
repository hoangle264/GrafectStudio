using System.Text.RegularExpressions;

namespace GrafcetStudio.App.Services.KvStudio;

/// <summary>One line that differs between two texts of a module; null: that side has no such line.</summary>
public sealed record KvDifference(int Line, string? Wanted, string? Actual);

/// <summary>
/// The text of one module in a mnemonic list (.mnm): its name, what "Edit list" takes, and a comparison that ignores
/// what KV STUDIO is known to change when it writes a list back (checked on KV STUDIO 11, 2027-01-02): the device
/// comment at the end of a line is lost, TMR T20 becomes TMR #20, and #-5 becomes -5.
/// </summary>
public static class KvModuleText
{
    private static readonly Regex Spaces = new(@"\s+", RegexOptions.CultureInvariant);
    private static readonly Regex TimerNumber = new(@"^[TC](\d+)$", RegexOptions.CultureInvariant | RegexOptions.IgnoreCase);
    private static readonly Regex Number = new(@"^#?([+-]?)0*(\d+)$", RegexOptions.CultureInvariant);

    /// <summary>How many differing lines a comparison reports.</summary>
    public const int MaxDifferences = 3;

    private static IEnumerable<string> Lines(string? text) =>
        (text ?? string.Empty).Replace("\r", string.Empty).Split('\n').Select(line => line.Trim()).Where(line => line.Length > 0);

    private static string? Header(string? text, string name) => Lines(text)
        .Where(line => line.TrimStart(';').StartsWith(name + ":", StringComparison.OrdinalIgnoreCase))
        .Select(line => line.TrimStart(';')[(name.Length + 1)..].Trim())
        .FirstOrDefault();

    /// <summary>The module of a file with exactly one ";MODULE:name" line, else null.</summary>
    public static string? ModuleName(string? text)
    {
        var names = Lines(text).Where(line => line.StartsWith(";MODULE:", StringComparison.OrdinalIgnoreCase)).ToList();
        if (names.Count != 1) return null;
        var name = names[0][";MODULE:".Length..].Trim();
        return name.Length == 0 ? null : name;
    }

    /// <summary>The PLC code of the "DEVICE:57" line, or null.</summary>
    public static string? DeviceCode(string? text) => Header(text, "DEVICE");

    /// <summary>The module's rungs with END and ENDH, without the lines that name the PLC and the module.</summary>
    public static string Body(string? text) => string.Concat(Lines(text).Where(line => !IsHeader(line)).Select(line => line + "\r\n"));

    private static bool IsHeader(string line) =>
        line.StartsWith("DEVICE:", StringComparison.OrdinalIgnoreCase)
        || line.StartsWith(";DEVICE:", StringComparison.OrdinalIgnoreCase)
        || line.StartsWith(";MODULE", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// The first lines that differ; empty when both have the same instructions and rung comments. A difference in a rung comment alone counts: it is the user's text too.
    /// </summary>
    public static IReadOnlyList<KvDifference> Differences(string? wanted, string? actual)
    {
        var a = Canonical(wanted);
        var b = Canonical(actual);
        var start = 0;
        while (start < a.Count && start < b.Count && a[start] == b[start]) start++;
        if (start == a.Count && start == b.Count) return [];

        var endA = a.Count;
        var endB = b.Count;
        while (endA > start && endB > start && a[endA - 1] == b[endB - 1]) { endA--; endB--; }

        var found = new List<KvDifference>();
        for (var i = start; i < Math.Max(endA, endB) && found.Count < MaxDifferences; i++)
        {
            var want = i < endA ? a[i] : null;
            var have = i < endB ? b[i] : null;
            if (want != have) found.Add(new KvDifference(i + 1, want, have));
        }
        return found;
    }

    /// <summary>
    /// The lines in one spelling. END / ENDH and comments after the last rung are left out: the loaded baseline does
    /// not keep them.
    /// </summary>
    private static List<string> Canonical(string? text)
    {
        var result = new List<string>();
        foreach (var line in Lines(text))
        {
            if (IsHeader(line)) continue;
            if (line.StartsWith(';'))
            {
                var comment = Spaces.Replace(line[1..].Trim(), " ");
                if (comment.Length > 0) result.Add(";" + comment);
                continue;
            }
            var tokens = Tokens(line);
            if (tokens.Count == 0 || tokens[0] is "END" or "ENDH") continue;
            for (var i = 1; i < tokens.Count; i++) tokens[i] = Operand(tokens[0], i, tokens[i]);
            result.Add(string.Join(' ', tokens));
        }
        while (result.Count > 0 && result[^1].StartsWith(';')) result.RemoveAt(result.Count - 1);
        return result;
    }

    private static string Operand(string opcode, int index, string operand)
    {
        // A timer or counter is named by its number: TMR T20 and TMR #20 are the same.
        if (index == 1 && (opcode.StartsWith("TM", StringComparison.Ordinal) || opcode.StartsWith("CT", StringComparison.Ordinal) || opcode is "C" or "UDC"))
        {
            var timer = TimerNumber.Match(operand);
            if (timer.Success) operand = "#" + timer.Groups[1].Value;
        }
        var number = Number.Match(operand);
        if (!number.Success) return operand;
        return (number.Groups[1].Value == "-" ? "-" : "#") + number.Groups[2].Value;
    }

    /// <summary>Opcode and operands, a "quoted string" kept whole, without the comment after ';'.</summary>
    private static List<string> Tokens(string line)
    {
        var tokens = new List<string>();
        var current = new System.Text.StringBuilder();
        var quoted = false;
        foreach (var c in line)
        {
            if (c == '"') quoted = !quoted;
            if (!quoted && c == ';') break;
            if (!quoted && char.IsWhiteSpace(c)) Flush();
            else current.Append(c);
        }
        Flush();
        if (tokens.Count > 0) tokens[0] = tokens[0].ToUpperInvariant();
        return tokens;

        void Flush()
        {
            if (current.Length > 0) tokens.Add(current.ToString());
            current.Clear();
        }
    }
}
