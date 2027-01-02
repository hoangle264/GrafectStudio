using System.Globalization;
using System.IO;
using System.Text.RegularExpressions;

namespace GrafcetStudio.App.Services.KvStudio;

/// <summary>Copies the whole folder of a KV STUDIO project before the app changes it.</summary>
public static class KvProjectBackup
{
    /// <summary>Copies kept per project; older ones made here are deleted.</summary>
    public const int BackupsKept = 10;

    /// <summary>"Line1_backup" next to the project folder "Line1".</summary>
    public static string BackupFolder(string projectFolder) => Path.TrimEndingDirectorySeparator(Path.GetFullPath(projectFolder)) + "_backup";

    /// <summary>
    /// Copies the folder of <paramref name="projectFile"/> to "&lt;folder&gt;_backup\&lt;name&gt;_yyyyMMdd-HHmmss" and returns
    /// that path. A file that cannot be read fails the whole backup: the app then changes nothing.
    /// </summary>
    public static string Create(string projectFile, DateTime now, int keep = BackupsKept)
    {
        var source = Path.GetDirectoryName(Path.GetFullPath(projectFile)) ?? throw new KvFailure($"Không đọc được thư mục của {projectFile}.");
        var root = BackupFolder(source);
        var name = Path.GetFileName(source);
        var stamp = now.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture);
        var target = Path.Combine(root, $"{name}_{stamp}");
        for (var n = 2; Directory.Exists(target); n++) target = Path.Combine(root, $"{name}_{stamp}-{n}");
        try
        {
            CopyFolder(source, target);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            throw new KvFailure($"Không sao lưu được thư mục project KV STUDIO ({ex.Message}). Chưa thay đổi gì trong KV STUDIO.");
        }
        DeleteOld(root, name, keep);
        return target;
    }

    private static void CopyFolder(string source, string target)
    {
        Directory.CreateDirectory(target);
        foreach (var file in Directory.EnumerateFiles(source))
        {
            // KV STUDIO keeps the project open.
            using var from = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var to = new FileStream(Path.Combine(target, Path.GetFileName(file)), FileMode.CreateNew, FileAccess.Write);
            from.CopyTo(to);
        }
        foreach (var folder in Directory.EnumerateDirectories(source)) CopyFolder(folder, Path.Combine(target, Path.GetFileName(folder)));
    }

    /// <summary>Only folders this class named are deleted; anything else in the backup folder is the user's.</summary>
    private static void DeleteOld(string root, string name, int keep)
    {
        var own = new Regex("^" + Regex.Escape(name) + @"_\d{8}-\d{6}(-\d+)?$", RegexOptions.CultureInvariant);
        var old = Directory.GetDirectories(root)
            .Where(folder => own.IsMatch(Path.GetFileName(folder)))
            .OrderByDescending(Path.GetFileName, StringComparer.Ordinal)
            .Skip(Math.Max(1, keep));
        foreach (var folder in old)
        {
            try { Directory.Delete(folder, recursive: true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
    }
}
