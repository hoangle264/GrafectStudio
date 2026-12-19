using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

namespace GrafcetStudio.App.Generators.Keyence;

/// <summary>
/// Lays generated .mnm text out the way KV STUDIO writes a mnemonic list it exports, so a file imported into
/// KV STUDIO and exported again comes back with the same lines. What KV STUDIO writes (seen in its exports):
/// one space between the instruction and each operand, a device comment at the end of a line starting at
/// column 26 (<c>LD MR000                 ; Auto</c>), comment lines as written, no blank lines, CRLF after
/// every line. The emitters and templates pad for reading; this runs once on the finished file.
/// Two things KV STUDIO needs that templates do not write: the header "DEVICE:57" without ';' (the template block
/// editor only takes ';' lines as comments, so templates write ";DEVICE:{{project.Plc.DeviceCode}}"), and END /
/// ENDH at the end of a module (without them conversion fails with errors 71 and 72). Both checked by importing
/// into KV STUDIO 11 (2026-12-19): ";DEVICE:57" makes "Mnemonics list > Read" refuse the whole file.
/// Not yet checked against a round trip through KV STUDIO: how it writes a comment after an instruction
/// longer than 25 characters, and whether it keeps the space in "; Step 1" (its own exports write ";Step 1").
/// </summary>
public static class KeyenceMnemonicFormat
{
    /// <summary>Column (0-based) where KV STUDIO starts the ';' of a comment at the end of an instruction line.</summary>
    public const int CommentColumn = 25;

    public const string NewLine = "\r\n";

    /// <summary>The encoding KV STUDIO exports mnemonic lists in: UTF-16 little endian with a byte order mark.</summary>
    public static Encoding FileEncoding { get; } = new UnicodeEncoding(bigEndian: false, byteOrderMark: true);

    public static string Normalize(string? content)
    {
        if (string.IsNullOrEmpty(content)) return string.Empty;

        var lines = new List<string>();
        foreach (var raw in content.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n'))
        {
            var line = FormatLine(raw);
            if (line.Length > 0) lines.Add(line);
        }
        UncommentDeviceHeader(lines);
        CloseModule(lines);

        var output = new StringBuilder(content.Length + 16);
        foreach (var line in lines) output.Append(line).Append(NewLine);
        return output.ToString();
    }

    private static readonly Regex DeviceComment = new(@"^;\s*DEVICE:\s*(.*)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    /// <summary>";DEVICE:57" before the first ;MODULE: line and the first instruction becomes "DEVICE:57".</summary>
    private static void UncommentDeviceHeader(List<string> lines)
    {
        for (var i = 0; i < lines.Count; i++)
        {
            var line = lines[i];
            if (IsModuleLine(line) || !line.StartsWith(';') || line.StartsWith("DEVICE:", StringComparison.OrdinalIgnoreCase)) return;
            var match = DeviceComment.Match(line);
            if (!match.Success) continue;
            lines[i] = "DEVICE:" + match.Groups[1].Value.Trim();
            return;
        }
    }

    /// <summary>A module (a file with a ;MODULE: line) ends with END then ENDH; the missing ones are added.</summary>
    private static void CloseModule(List<string> lines)
    {
        if (!lines.Any(IsModuleLine)) return;
        var opcodes = lines.Where(line => !line.StartsWith(';')).Select(line => line.Split(' ')[0].ToUpperInvariant()).ToList();
        if (!opcodes.Contains("END"))
        {
            var endh = lines.FindIndex(line => !line.StartsWith(';') && line.Split(' ')[0].Equals("ENDH", StringComparison.OrdinalIgnoreCase));
            if (endh >= 0) lines.Insert(endh, "END");
            else lines.Add("END");
        }
        if (!opcodes.Contains("ENDH")) lines.Add("ENDH");
    }

    private static bool IsModuleLine(string line) => line.StartsWith(";MODULE:", StringComparison.OrdinalIgnoreCase);

    /// <summary>One line in KV STUDIO's layout; empty for a blank line.</summary>
    public static string FormatLine(string? raw)
    {
        var line = (raw ?? string.Empty).Trim();
        if (line.Length == 0 || line.StartsWith(';')) return line;

        var (tokens, comment) = Split(line);
        var instruction = string.Join(" ", tokens);
        if (comment is null) return instruction;

        var text = comment.Trim();
        var lead = instruction.Length < CommentColumn ? instruction.PadRight(CommentColumn) : instruction + " ";
        return text.Length == 0 ? lead + ";" : lead + "; " + text;
    }

    /// <summary>Tokens split on blanks, a "quoted string" kept whole; the text after the first ';' outside quotes.</summary>
    private static (List<string> Tokens, string? Comment) Split(string line)
    {
        var tokens = new List<string>();
        var current = new StringBuilder();
        var quoted = false;
        for (var i = 0; i < line.Length; i++)
        {
            var c = line[i];
            if (c == '"') quoted = !quoted;
            if (!quoted && c == ';')
            {
                Flush();
                return (tokens, line[(i + 1)..]);
            }
            if (!quoted && char.IsWhiteSpace(c)) Flush();
            else current.Append(c);
        }
        Flush();
        return (tokens, null);

        void Flush()
        {
            if (current.Length > 0) tokens.Add(current.ToString());
            current.Clear();
        }
    }
}
