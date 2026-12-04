using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;

namespace GrafcetStudio.App.Workbook;

/// <summary>What the app knows about the linked workbook file right now.</summary>
/// <param name="Hash">SHA-256 of the file bytes (lower-case hex); empty when the file is missing or unreadable.</param>
/// <param name="ModifiedAt">Last write time, local, "yyyy-MM-dd HH:mm:ss"; empty when missing.</param>
public sealed record WorkbookFileStatus(bool Exists, string Hash, string ModifiedAt, string Error);

/// <summary>
/// File-level work on a linked workbook: content hash (to tell whether the file changed since the last sync),
/// and dated backups next to the file. Every read shares the file, so Excel may keep it open.
/// </summary>
public static class VariableWorkbookFile
{
    public const int BackupsKept = 10;

    public static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();

    public static byte[] ReadBytes(string path)
    {
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var memory = new MemoryStream();
        stream.CopyTo(memory);
        return memory.ToArray();
    }

    /// <summary>Reads and checks the workbook from one snapshot of its bytes, so the hash matches what was read.</summary>
    public static (VariableWorkbookReadResult Result, string Hash) ReadWithHash(string path)
    {
        byte[] bytes;
        try
        {
            bytes = ReadBytes(path);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return (VariableWorkbookReader.Read(path), string.Empty);
        }
        using var stream = new MemoryStream(bytes);
        return (VariableWorkbookReader.Read(stream), Hash(bytes));
    }

    public static WorkbookFileStatus Status(string path)
    {
        if (string.IsNullOrWhiteSpace(path) || !File.Exists(path)) return new WorkbookFileStatus(false, string.Empty, string.Empty, string.Empty);
        var modified = File.GetLastWriteTime(path).ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture);
        try
        {
            return new WorkbookFileStatus(true, Hash(ReadBytes(path)), modified, string.Empty);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return new WorkbookFileStatus(true, string.Empty, modified, ex.Message);
        }
    }

    /// <summary>"Line1_Variables_backup" next to "Line1_Variables.xlsx".</summary>
    public static string BackupFolder(string path) =>
        Path.Combine(Path.GetDirectoryName(Path.GetFullPath(path)) ?? string.Empty, Path.GetFileNameWithoutExtension(path) + "_backup");

    /// <summary>
    /// Copies the file to its backup folder as "&lt;name&gt;_yyyyMMdd-HHmmss.xlsx" and keeps the newest
    /// <paramref name="keep"/> copies. Returns the backup path, or null when there is no file to back up.
    /// </summary>
    public static string? Backup(string path, DateTime now, int keep = BackupsKept)
    {
        if (!File.Exists(path)) return null;
        var folder = BackupFolder(path);
        Directory.CreateDirectory(folder);
        var name = Path.GetFileNameWithoutExtension(path);
        var extension = Path.GetExtension(path);
        var stamp = now.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture);
        var target = Path.Combine(folder, $"{name}_{stamp}{extension}");
        for (var n = 2; File.Exists(target); n++) target = Path.Combine(folder, $"{name}_{stamp}-{n}{extension}");
        File.WriteAllBytes(target, ReadBytes(path));

        // The stamp sorts by time, so the newest copies are last by name.
        var old = Directory.GetFiles(folder, name + "_*" + extension)
            .OrderByDescending(file => Path.GetFileName(file), StringComparer.OrdinalIgnoreCase)
            .Skip(Math.Max(1, keep));
        foreach (var file in old)
        {
            try { File.Delete(file); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
        return target;
    }
}

/// <summary>
/// Watches one workbook file and reports each save once things settle. Excel saves through a temporary file
/// and a rename, so creations, renames and writes onto the watched name all count.
/// </summary>
public sealed class VariableWorkbookWatcher : IDisposable
{
    private static readonly TimeSpan Quiet = TimeSpan.FromMilliseconds(800);
    private readonly Action<string> onChanged;
    private readonly object gate = new();
    private FileSystemWatcher? watcher;
    private System.Threading.Timer? timer;
    private DateTime suppressedUntil = DateTime.MinValue;

    /// <param name="onChanged">Called on a thread-pool thread with the watched path.</param>
    public VariableWorkbookWatcher(Action<string> onChanged) => this.onChanged = onChanged;

    public string WatchedPath { get; private set; } = string.Empty;

    /// <summary>Starts watching <paramref name="path"/>, replacing any earlier watch. Empty stops watching.</summary>
    public void Watch(string path)
    {
        lock (gate)
        {
            StopLocked();
            if (string.IsNullOrWhiteSpace(path)) return;
            var full = Path.GetFullPath(path);
            var folder = Path.GetDirectoryName(full);
            if (folder is null || !Directory.Exists(folder)) return;

            WatchedPath = full;
            timer = new System.Threading.Timer(_ => Fire(), null, System.Threading.Timeout.Infinite, System.Threading.Timeout.Infinite);
            watcher = new FileSystemWatcher(folder, Path.GetFileName(full))
            {
                NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.FileName | NotifyFilters.Size
            };
            watcher.Changed += OnEvent;
            watcher.Created += OnEvent;
            watcher.Renamed += OnEvent;
            watcher.EnableRaisingEvents = true;
        }
    }

    /// <summary>Ignores changes for a while: the app is about to write the file itself.</summary>
    public void Suppress(TimeSpan duration)
    {
        lock (gate) suppressedUntil = DateTime.UtcNow + duration;
    }

    public bool IsWatching(string path) =>
        WatchedPath.Length > 0 && string.Equals(WatchedPath, Path.GetFullPath(path), StringComparison.OrdinalIgnoreCase);

    private void OnEvent(object sender, FileSystemEventArgs e)
    {
        if (!string.Equals(e.FullPath, WatchedPath, StringComparison.OrdinalIgnoreCase)) return;
        lock (gate) timer?.Change(Quiet, System.Threading.Timeout.InfiniteTimeSpan);
    }

    private void Fire()
    {
        string path;
        lock (gate)
        {
            if (DateTime.UtcNow < suppressedUntil || WatchedPath.Length == 0) return;
            path = WatchedPath;
        }
        onChanged(path);
    }

    private void StopLocked()
    {
        watcher?.Dispose();
        watcher = null;
        timer?.Dispose();
        timer = null;
        WatchedPath = string.Empty;
    }

    public void Dispose()
    {
        lock (gate) StopLocked();
    }
}
