using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using GrafcetStudio.CodeGen.Runtime.Models;

namespace GrafcetStudio.App.DeviceLibrary;

/// <param name="Exists">False when the file is not there yet: the library is empty and saving creates it.</param>
/// <param name="Hash">SHA-256 of the file read; empty when it does not exist. Saving must name it.</param>
/// <param name="UnknownKeys">Keys the app does not read, which saving drops (see <see cref="DeviceLibraryFile.FindUnknownKeys"/>).</param>
public sealed record DeviceLibraryLoadResult(
    bool Ok,
    string Path,
    bool Exists,
    string Hash,
    DeviceLibraryRoot Library,
    IReadOnlyList<string> UnknownKeys,
    string Error);

/// <param name="Hash">Hash of the file written; empty when nothing was written.</param>
/// <param name="BackupPath">Copy of the previous file; empty when there was none or nothing was written.</param>
/// <param name="Issues">All issues of the library sent; errors mean nothing was written.</param>
public sealed record DeviceLibrarySaveResult(
    bool Ok,
    string Hash,
    string BackupPath,
    IReadOnlyList<DeviceLibraryIssue> Issues,
    string Error);

/// <summary>Reads, checks and writes the device library (Devices.json) for the Device Library editor.</summary>
public interface IDeviceLibraryService
{
    DeviceLibraryLoadResult Load(string path);

    IReadOnlyList<DeviceLibraryIssue> Validate(DeviceLibraryRoot root, IReadOnlyDictionary<string, IReadOnlySet<string>> structSignals);

    /// <summary>
    /// Writes <paramref name="root"/> to <paramref name="path"/> unless it has errors or the file on disk no
    /// longer has <paramref name="expectedHash"/> (empty: the file must not exist). The old file is kept as
    /// "&lt;path&gt;.bak"; the new one is written to a temporary file first, then moved over it.
    /// </summary>
    DeviceLibrarySaveResult Save(string path, DeviceLibraryRoot root, string expectedHash, IReadOnlyDictionary<string, IReadOnlySet<string>> structSignals);
}

public sealed class DeviceLibraryService : IDeviceLibraryService
{
    public const string PathNotSetError = "Device library path is not set.";
    public const string HasErrorsError = "The device library has errors; fix them before saving.";
    public const string ChangedElsewhereError = "The device library file was changed somewhere else since it was opened. Reload it before saving.";

    public DeviceLibraryLoadResult Load(string path)
    {
        if (string.IsNullOrWhiteSpace(path)) return Failed(path, PathNotSetError);
        if (!File.Exists(path))
            return new DeviceLibraryLoadResult(true, path, false, string.Empty, new DeviceLibraryRoot(), Array.Empty<string>(), string.Empty);

        try
        {
            var bytes = File.ReadAllBytes(path);
            var json = DeviceLibraryFile.Decode(bytes);
            var library = DeviceLibraryFile.Parse(json);
            return new DeviceLibraryLoadResult(true, path, true, DeviceLibraryFile.Hash(bytes), library, DeviceLibraryFile.FindUnknownKeys(json), string.Empty);
        }
        catch (Exception ex) when (ex is JsonException or IOException or UnauthorizedAccessException or NotSupportedException)
        {
            return Failed(path, $"Device library '{path}' cannot be read: {ex.Message}");
        }
    }

    public IReadOnlyList<DeviceLibraryIssue> Validate(DeviceLibraryRoot root, IReadOnlyDictionary<string, IReadOnlySet<string>> structSignals)
        => DeviceLibraryValidator.Validate(root, structSignals);

    public DeviceLibrarySaveResult Save(string path, DeviceLibraryRoot root, string expectedHash, IReadOnlyDictionary<string, IReadOnlySet<string>> structSignals)
    {
        var issues = Validate(root, structSignals);
        if (string.IsNullOrWhiteSpace(path)) return SaveFailed(issues, PathNotSetError);
        if (issues.Any(issue => issue.IsError)) return SaveFailed(issues, HasErrorsError);

        var onDisk = DeviceLibraryFile.HashOf(path);
        if (!string.Equals(onDisk, expectedHash ?? string.Empty, StringComparison.OrdinalIgnoreCase))
            return SaveFailed(issues, ChangedElsewhereError);

        var bytes = DeviceLibraryFile.Serialize(root);
        var folder = System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(path));
        if (!string.IsNullOrEmpty(folder)) Directory.CreateDirectory(folder);

        var backupPath = string.Empty;
        if (File.Exists(path))
        {
            backupPath = path + DeviceLibraryFile.BackupExtension;
            File.Copy(path, backupPath, overwrite: true);
        }

        var tempPath = path + DeviceLibraryFile.TempExtension;
        File.WriteAllBytes(tempPath, bytes);
        File.Move(tempPath, path, overwrite: true);
        return new DeviceLibrarySaveResult(true, DeviceLibraryFile.Hash(bytes), backupPath, issues, string.Empty);
    }

    private static DeviceLibraryLoadResult Failed(string path, string error)
        => new(false, path ?? string.Empty, false, string.Empty, new DeviceLibraryRoot(), Array.Empty<string>(), error);

    private static DeviceLibrarySaveResult SaveFailed(IReadOnlyList<DeviceLibraryIssue> issues, string error)
        => new(false, string.Empty, string.Empty, issues, error);
}
