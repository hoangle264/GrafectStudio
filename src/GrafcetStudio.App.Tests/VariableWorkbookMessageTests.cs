using System;
using System.IO;
using System.Linq;
using System.Text.Json;
using GrafcetStudio.App.Workbook;
using Xunit;

namespace GrafcetStudio.App.Tests;

public class VariableWorkbookMessageTests
{
    private static string TemplatePath()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "GrafectStudio.sln"))) dir = dir.Parent;
        return Path.Combine(dir!.FullName, "docs", "samples", "excel", "GrafcetStudio_Variables_Template.xlsx");
    }

    [Fact]
    public void ReadMessage_UsesCamelCaseNamesAndKeepsSignalPathsAsRead()
    {
        var path = TemplatePath();
        var json = VariableWorkbookMessage.Read("r1", path, VariableWorkbookReader.Read(path));

        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        Assert.Equal("r1", root.GetProperty("requestId").GetString());
        Assert.True(root.GetProperty("ok").GetBoolean());
        Assert.False(root.GetProperty("cancelled").GetBoolean());
        var workbook = root.GetProperty("workbook");
        Assert.Equal("Keyence", workbook.GetProperty("meta").GetProperty("platform").GetString());
        var grp = workbook.GetProperty("variables").EnumerateArray().Single(v => v.GetProperty("label").GetString() == "GRP_Pick");
        Assert.Equal("GRP_Pick", grp.GetProperty("label").GetString());
        Assert.True(grp.GetProperty("isStruct").GetBoolean());
        Assert.Equal("MR100", grp.GetProperty("signalAddresses").GetProperty("Cyl.Valve.CoilA").GetString());
        Assert.Equal("Input", workbook.GetProperty("physicalIOs")[0].GetProperty("direction").GetString());
        Assert.Equal(0, root.GetProperty("issues").GetArrayLength());
    }

    [Fact]
    public void FailedMessage_CarriesTheIssueText()
    {
        using var doc = JsonDocument.Parse(VariableWorkbookMessage.Failed("r2", "C:\\x.xlsx", "Boom"));

        Assert.False(doc.RootElement.GetProperty("ok").GetBoolean());
        Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty("workbook").ValueKind);
        var issue = doc.RootElement.GetProperty("issues")[0];
        Assert.Equal("File", issue.GetProperty("sheet").GetString());
        Assert.Equal("File: Boom", issue.GetProperty("text").GetString());
        Assert.True(issue.GetProperty("blocking").GetBoolean());
    }

    [Fact]
    public void ReadMessage_WithWarnings_CarriesBothTheWorkbookAndTheWarnings()
    {
        var result = new VariableWorkbookReadResult(
            VariableWorkbookReader.Read(TemplatePath()).Workbook,
            new[] { new WorkbookIssue("Variables", 5, "Address \"MR1\" is already used at Variables row 4.") });

        using var doc = JsonDocument.Parse(VariableWorkbookMessage.Read("r4", "C:\\x.xlsx", result));

        Assert.True(doc.RootElement.GetProperty("ok").GetBoolean());
        Assert.Equal(JsonValueKind.Object, doc.RootElement.GetProperty("workbook").ValueKind);
        Assert.False(doc.RootElement.GetProperty("issues")[0].GetProperty("blocking").GetBoolean());
    }

    [Fact]
    public void CancelledMessage_IsNotAnError()
    {
        using var doc = JsonDocument.Parse(VariableWorkbookMessage.Cancelled("r3"));

        Assert.True(doc.RootElement.GetProperty("cancelled").GetBoolean());
        Assert.Equal(0, doc.RootElement.GetProperty("issues").GetArrayLength());
    }
}
