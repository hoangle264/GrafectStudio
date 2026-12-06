using System;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading;
using GrafcetStudio.App.Workbook;
using Xunit;

namespace GrafcetStudio.App.Tests;

public sealed class VariableWorkbookFileTests : IDisposable
{
    private readonly string folder = Path.Combine(Path.GetTempPath(), "gs-wbfile-" + Guid.NewGuid().ToString("N"));

    public VariableWorkbookFileTests() => Directory.CreateDirectory(folder);

    public void Dispose()
    {
        try { Directory.Delete(folder, true); } catch (IOException) { }
    }

    private static string TemplatePath()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "GrafectStudio.sln"))) dir = dir.Parent;
        return Path.Combine(dir!.FullName, "docs", "samples", "excel", "GrafcetStudio_Variables_Template.xlsx");
    }

    private string CopyTemplate(string name = "Line_Variables.xlsx")
    {
        var path = Path.Combine(folder, name);
        File.Copy(TemplatePath(), path, true);
        return path;
    }

    [Fact]
    public void ReadWithHash_HashesTheBytesItRead()
    {
        var path = CopyTemplate();

        var (result, hash) = VariableWorkbookFile.ReadWithHash(path);

        Assert.True(result.Ok);
        Assert.Equal(64, hash.Length);
        Assert.Equal(VariableWorkbookFile.Hash(File.ReadAllBytes(path)), hash);
        Assert.Equal(hash, VariableWorkbookFile.Status(path).Hash);
    }

    [Fact]
    public void Status_OfAMissingFile_SaysSo()
    {
        var status = VariableWorkbookFile.Status(Path.Combine(folder, "nope.xlsx"));

        Assert.False(status.Exists);
        Assert.Equal(string.Empty, status.Hash);
    }

    [Fact]
    public void Status_ChangesWhenTheFileChanges()
    {
        var path = CopyTemplate();
        var before = VariableWorkbookFile.Status(path).Hash;

        File.AppendAllText(path, "x");

        Assert.NotEqual(before, VariableWorkbookFile.Status(path).Hash);
    }

    [Fact]
    public void Backup_CopiesIntoTheBackupFolderAndKeepsTheNewestTen()
    {
        var path = CopyTemplate();
        var start = new DateTime(2026, 12, 4, 8, 0, 0);

        string? last = null;
        for (var i = 0; i < 12; i++) last = VariableWorkbookFile.Backup(path, start.AddMinutes(i));

        var backups = Directory.GetFiles(VariableWorkbookFile.BackupFolder(path)).Select(Path.GetFileName).OrderBy(n => n).ToList();
        Assert.Equal(10, backups.Count);
        Assert.Equal("Line_Variables_20261204-080200.xlsx", backups[0]);
        Assert.Equal("Line_Variables_20261204-081100.xlsx", Path.GetFileName(last));
        Assert.Equal(File.ReadAllBytes(path), File.ReadAllBytes(last!));
        Assert.EndsWith("Line_Variables_backup", VariableWorkbookFile.BackupFolder(path));
    }

    [Fact]
    public void Backup_TwiceInTheSameSecond_KeepsBoth()
    {
        var path = CopyTemplate();
        var now = new DateTime(2026, 12, 4, 8, 0, 0);

        var first = VariableWorkbookFile.Backup(path, now);
        var second = VariableWorkbookFile.Backup(path, now);

        Assert.NotEqual(first, second);
        Assert.True(File.Exists(first) && File.Exists(second));
    }

    [Fact]
    public void Backup_OfAMissingFile_DoesNothing()
    {
        Assert.Null(VariableWorkbookFile.Backup(Path.Combine(folder, "nope.xlsx"), DateTime.Now));
    }

    [Fact]
    public void Watcher_ReportsASaveDoneThroughARename()
    {
        var path = CopyTemplate();
        using var seen = new ManualResetEventSlim();
        using var watcher = new VariableWorkbookWatcher(_ => seen.Set());
        watcher.Watch(path);

        // What Excel does: write a temporary file, then put it in place of the original.
        var temp = Path.Combine(folder, "ABC123.tmp");
        File.Copy(TemplatePath(), temp);
        File.AppendAllText(temp, "x");
        File.Replace(temp, path, null);

        Assert.True(seen.Wait(TimeSpan.FromSeconds(5)));
    }

    [Fact]
    public void Watcher_IgnoresOtherFilesAndSuppressedWrites()
    {
        var path = CopyTemplate();
        var count = 0;
        using var watcher = new VariableWorkbookWatcher(_ => Interlocked.Increment(ref count));
        watcher.Watch(path);

        File.WriteAllText(Path.Combine(folder, "~$Line_Variables.xlsx"), "lock");
        watcher.Suppress(TimeSpan.FromSeconds(5));
        File.AppendAllText(path, "x");
        Thread.Sleep(1500);

        Assert.Equal(0, count);
        Assert.True(watcher.IsWatching(path));
    }

    [Fact]
    public void FileMessage_CarriesTheStatus()
    {
        var json = VariableWorkbookMessage.File("status", "r1", "C:\\x.xlsx", new WorkbookFileStatus(true, "abc", "2026-12-04 08:00:00", ""));

        using var doc = JsonDocument.Parse(json);
        Assert.Equal("status", doc.RootElement.GetProperty("action").GetString());
        Assert.True(doc.RootElement.GetProperty("exists").GetBoolean());
        Assert.Equal("abc", doc.RootElement.GetProperty("hash").GetString());
    }
}
