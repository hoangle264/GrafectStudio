using GrafcetStudio.App.Generators.Common;
using GrafcetStudio.App.Generators.Keyence;
using System;
using System.IO;
using System.Linq;
using System.Text;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>Generated .mnm text laid out the way KV STUDIO exports a mnemonic list (KeyenceMnemonicFormat).</summary>
public class KeyenceMnemonicFormatTests
{
    private static readonly string GoldenFilePath = Path.Combine(AppContext.BaseDirectory, "../../../KeyenceGoldenOutput.mnm");

    /// <summary>A mnemonic list exported by KV STUDIO (KV-8000), as it is on disk after decoding.</summary>
    private const string KvStudioExport =
        "DEVICE:57\r\n" +
        ";MODULE:Main\r\n" +
        ";MODULE_TYPE:0\r\n" +
        ";Step 1\r\n" +
        "LD MR000                 ; Auto\r\n" +
        "AND MR100                ; transiton\r\n" +
        "SET @MR100               ; step 1 execute\r\n" +
        "LD @MR100                ; step 1 execute\r\n" +
        "AND MR1000               ; CY Up\r\n" +
        "SET @MR101               ; step 1 complete\r\n" +
        ";Step 2\r\n" +
        "LD @MR101                ; step 1 complete\r\n" +
        "ANB MR101                ; transtion\r\n" +
        "SET @MR102               ; step 2 execute\r\n" +
        "END\r\n" +
        "ENDH\r\n";

    [Fact]
    public void KvStudioExport_IsLeftAsItIs()
    {
        Assert.Equal(KvStudioExport, KeyenceMnemonicFormat.Normalize(KvStudioExport));
    }

    [Theory]
    [InlineData("LD   MR1000", "LD MR1000")]
    [InlineData("AND= DM2000 #1", "AND= DM2000 #1")]
    [InlineData("OUT  MR100       ", "OUT MR100")]
    [InlineData("  MOV  #10    DM0", "MOV #10 DM0")]
    [InlineData("LD\tMR0", "LD MR0")]
    [InlineData("LD   MR000 ; Auto", "LD MR000                 ; Auto")]
    [InlineData("AND MR100;transiton", "AND MR100                ; transiton")]
    [InlineData("LD MR0 ;", "LD MR0                   ;")]
    [InlineData("SMOV \"A  B;C\" DM100", "SMOV \"A  B;C\" DM100")]
    [InlineData("SMOV  \"AB\"  DM100 ; text", "SMOV \"AB\" DM100          ; text")]
    [InlineData("  ; Step 2 (Step2)  ", "; Step 2 (Step2)")]
    [InlineData(";<h1/> Orchestrator A", ";<h1/> Orchestrator A")]
    [InlineData("DEVICE:57", "DEVICE:57")]
    [InlineData("   ", "")]
    public void FormatLine_OneSpaceBetweenTokens_CommentAtColumn26(string raw, string expected)
    {
        Assert.Equal(expected, KeyenceMnemonicFormat.FormatLine(raw));
    }

    [Fact]
    public void FormatLine_CommentAfterALongInstruction_GetsOneSpace()
    {
        Assert.Equal("CAL+ DM1000 DM1002 DM1004000 ; sum", KeyenceMnemonicFormat.FormatLine("CAL+   DM1000 DM1002 DM1004000 ;sum"));
    }

    [Fact]
    public void Normalize_DropsBlankLines_AndEndsEveryLineWithCrLf()
    {
        Assert.Equal("LD MR0\r\nOUT MR1\r\n", KeyenceMnemonicFormat.Normalize("\nLD   MR0\n\n   \r\nOUT  MR1"));
        Assert.Equal(string.Empty, KeyenceMnemonicFormat.Normalize("\r\n  \r\n"));
        Assert.Equal(string.Empty, KeyenceMnemonicFormat.Normalize(null));
    }

    [Fact]
    public void Module_GetsDeviceHeaderWithoutSemicolon_AndEndEndh()
    {
        // As the templates write it: the template block editor only takes ';' lines as comments.
        const string template = ";DEVICE:57\n;MODULE:Error\n;MODULE_TYPE:0\n;<h1/>Alarm\nLD   R0\nOUT  R1\n";
        Assert.Equal(
            "DEVICE:57\r\n;MODULE:Error\r\n;MODULE_TYPE:0\r\n;<h1/>Alarm\r\nLD R0\r\nOUT R1\r\nEND\r\nENDH\r\n",
            KeyenceMnemonicFormat.Normalize(template));
    }

    [Theory]
    [InlineData("; DEVICE: 55\n;MODULE:A\nLD R0\nOUT R1\nEND\nENDH", "DEVICE:55\r\n;MODULE:A\r\nLD R0\r\nOUT R1\r\nEND\r\nENDH\r\n")]
    [InlineData("; Project: P1\n;DEVICE:128\n;MODULE:A\nLD R0", "; Project: P1\r\nDEVICE:128\r\n;MODULE:A\r\nLD R0\r\nEND\r\nENDH\r\n")]
    [InlineData(";MODULE:A\n;DEVICE:57\nLD R0", ";MODULE:A\r\n;DEVICE:57\r\nLD R0\r\nEND\r\nENDH\r\n")]
    [InlineData(";MODULE:A\nLD R0\nOUT R1\nEND", ";MODULE:A\r\nLD R0\r\nOUT R1\r\nEND\r\nENDH\r\n")]
    [InlineData(";MODULE:A\nLD R0\nOUT R1\nENDH", ";MODULE:A\r\nLD R0\r\nOUT R1\r\nEND\r\nENDH\r\n")]
    [InlineData(";MODULE:A\nLD R0\nOUT R1\nEND\nSBN 1\nRET\nENDH", ";MODULE:A\r\nLD R0\r\nOUT R1\r\nEND\r\nSBN 1\r\nRET\r\nENDH\r\n")]
    [InlineData("LD R0\nOUT R1", "LD R0\r\nOUT R1\r\n")]
    [InlineData(";DEVICE:57\nLD R0", "DEVICE:57\r\nLD R0\r\n")]
    public void DeviceHeader_AndEndEndh_OnlyWhereKvStudioNeedsThem(string input, string expected)
    {
        // A ;DEVICE: after the module header or an instruction is an ordinary comment; a file without
        // ;MODULE: is a fragment (tests, custom snippets) and gets no END / ENDH.
        Assert.Equal(expected, KeyenceMnemonicFormat.Normalize(input));
    }

    [Fact]
    public void GoldenOutput_KeepsEveryToken_AndRungs()
    {
        var content = File.ReadAllText(GoldenFilePath);
        var formatted = KeyenceMnemonicFormat.Normalize(content);

        string[] Tokens(string text) => text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        Assert.Equal(Tokens(content), Tokens(formatted));
        Assert.DoesNotContain("  ", formatted.Split("\r\n").Where(line => !line.StartsWith(';')));
        Assert.EndsWith("\r\n", formatted);

        var symbols = RungSymbolTable.Build(KeyenceGeneratorBaselineTests.BuildComprehensivePayload());
        var before = KeyenceRungExtractor.Extract(content, symbols);
        var after = KeyenceRungExtractor.Extract(formatted, symbols);
        Assert.Equal(before.Select(rung => (rung.Key, rung.Code, rung.Symbolic)), after.Select(rung => (rung.Key, rung.Code, rung.Symbolic)));
    }

    [Fact]
    public void FileEncoding_IsUtf16LittleEndianWithBom()
    {
        var bytes = KeyenceMnemonicFormat.FileEncoding.GetPreamble().Concat(KeyenceMnemonicFormat.FileEncoding.GetBytes("LD")).ToArray();
        Assert.Equal(new byte[] { 0xFF, 0xFE, (byte)'L', 0, (byte)'D', 0 }, bytes);
        Assert.Equal(Encoding.Unicode.WebName, KeyenceMnemonicFormat.FileEncoding.WebName);
    }
}
