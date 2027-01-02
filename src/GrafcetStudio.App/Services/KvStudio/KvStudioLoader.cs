using System.IO;

namespace GrafcetStudio.App.Services.KvStudio;

/// <summary>A generated .mnm file; Loaded is its text at the last "đã nạp" mark, null without one.</summary>
public sealed record KvLoadFile(string Path, string Content, string? Loaded);

/// <summary>What KV STUDIO has of a module before it is loaded.</summary>
public enum KvModuleState
{
    /// <summary>Not in the project: it is added.</summary>
    New,
    /// <summary>Already what the app generated: nothing to do.</summary>
    Same,
    /// <summary>As it was last loaded: safe to replace.</summary>
    Unchanged,
    /// <summary>Differs from what was last loaded: someone changed it in KV STUDIO.</summary>
    Edited,
    /// <summary>In the project, never marked as loaded: the app cannot tell what would be lost.</summary>
    NoBaseline,
    /// <summary>In the project, but it could not be read (the conversion has errors).</summary>
    Unknown
}

public sealed record KvPlannedModule(string Module, string Path, KvModuleState State, IReadOnlyList<KvDifference> Differences);

/// <summary>What the load would do. Nothing was changed yet, apart from saving the project.</summary>
/// <param name="Backup">The copy of the project folder; null when the user chose to go without.</param>
public sealed record KvLoadPlan(string Id, string Project, string? Backup, IReadOnlyList<KvPlannedModule> Modules, string? ExportError);

public enum KvLoadAction { Added, Replaced, Skipped, Failed, NotReached }

/// <summary>Verified: read back from KV STUDIO and equal to the generated file.</summary>
public sealed record KvLoadedModule(string Module, string Path, KvLoadAction Action, bool Verified, IReadOnlyList<KvDifference> Differences, string? Error);

/// <param name="Backup">The copy made before writing; null when the user chose to go without.</param>
/// <param name="ExportError">Why the result could not be read back (the conversion has errors); null when it was.</param>
/// <param name="OthersChanged">Modules that were not loaded (or failed) but are different now: never expected.</param>
/// <param name="Unsaved">A module was left half replaced: nothing was read back, and the app did not save the project.</param>
public sealed record KvLoadResult(string Project, string? Backup, IReadOnlyList<KvLoadedModule> Modules, string? ExportError, IReadOnlyList<string> OthersChanged, bool Unsaved = false);

/// <summary>
/// Loads generated modules into the open KV STUDIO project in two steps, so the user decides in between:
/// <see cref="Prepare"/> saves the project, copies its folder if wanted and compares each module with what was last loaded;
/// <see cref="Write"/> adds or replaces the chosen modules, then reads everything back and compares. It never transfers
/// anything to the PLC.
/// </summary>
public sealed class KvStudioLoader(Func<string?, IKvStudioSession> open, Func<DateTime> now, string tempFolder)
{
    private sealed record Prepared(KvLoadPlan Plan, IReadOnlyList<KvLoadFile> Files, IReadOnlyDictionary<string, string>? Before);

    private Prepared? prepared;

    public KvLoadPlan Prepare(string project, IReadOnlyList<KvLoadFile> files, bool backup, Action<string> progress)
    {
        prepared = null;
        var modules = Modules(files);
        using var kv = open(project);
        RequireEditor(kv.Title);

        progress("Đang lưu project KV STUDIO…");
        kv.Save();
        var copy = backup ? BackUp(kv, progress) : null;

        progress("Đang đọc các module hiện có trong KV STUDIO…");
        var names = kv.ModuleNames();
        var (before, error) = Export(kv);
        if (before is not null) RequireSamePlc(before, modules);

        var planned = modules.Select(m => Plan(m.Module, m.File, names, before)).ToList();
        var plan = new KvLoadPlan(Guid.NewGuid().ToString("N"), kv.Title.Project, copy, planned, error);
        prepared = new Prepared(plan, files, before);
        return plan;
    }

    private string BackUp(IKvStudioSession kv, Action<string> progress)
    {
        progress("Đang sao lưu thư mục project…");
        var projectFile = kv.ProjectFile
            ?? throw new KvFailure($"Không tìm được thư mục của project \"{kv.Title.Project}\" để sao lưu. Mở lại project trong KV STUDIO (File → Open) rồi thử lại.");
        return KvProjectBackup.Create(projectFile, now());
    }

    public KvLoadResult Write(string id, IReadOnlyCollection<string> chosen, Action<string> progress)
    {
        var (plan, files, before) = prepared is { } p && p.Plan.Id == id ? p : throw new KvFailure("Lần kiểm tra trước đã hết hiệu lực. Bấm Nạp vào KV STUDIO lại.");
        // One write per check: what KV STUDIO has is different afterwards.
        prepared = null;

        using var kv = open(plan.Project);
        RequireEditor(kv.Title);
        if (kv.Title.Dirty) throw new KvFailure("Project KV STUDIO vừa được sửa sau khi kiểm tra. Bấm Nạp vào KV STUDIO lại.");

        var results = new List<KvLoadedModule>();
        var failed = false;
        var broken = false;
        var todo = plan.Modules.Where(m => m.State != KvModuleState.Same && chosen.Contains(m.Module)).ToList();
        foreach (var module in plan.Modules)
        {
            var content = files.First(f => f.Path == module.Path).Content;
            if (!todo.Contains(module))
            {
                results.Add(new KvLoadedModule(module.Module, module.Path, KvLoadAction.Skipped, module.State == KvModuleState.Same, [], null));
                continue;
            }
            if (failed)
            {
                results.Add(new KvLoadedModule(module.Module, module.Path, KvLoadAction.NotReached, false, [], null));
                continue;
            }
            progress($"Đang nạp {module.Module} ({todo.IndexOf(module) + 1}/{todo.Count})… Đừng dùng chuột và bàn phím.");
            try
            {
                if (module.State == KvModuleState.New) AddModule(kv, module.Module, content);
                else kv.ReplaceModule(module.Module, KvModuleText.Body(content));
                results.Add(new KvLoadedModule(module.Module, module.Path, module.State == KvModuleState.New ? KvLoadAction.Added : KvLoadAction.Replaced, false, [], null));
            }
            catch (KvFailure ex)
            {
                failed = true;
                broken = ex.ModuleBroken;
                results.Add(new KvLoadedModule(module.Module, module.Path, KvLoadAction.Failed, false, [], ex.Message));
            }
        }
        if (results.All(r => r.Action is KvLoadAction.Skipped)) return new KvLoadResult(plan.Project, plan.Backup, results, null, []);

        // Reading back saves the project first: a module that is half replaced must not end up in the file.
        if (broken) return new KvLoadResult(plan.Project, plan.Backup, results, null, [], Unsaved: true);

        progress("Đang đọc lại từ KV STUDIO để kiểm tra…");
        var (after, error) = Export(kv);
        if (after is null) return new KvLoadResult(plan.Project, plan.Backup, results, error, []);

        var verified = results.Select(r => r.Action is KvLoadAction.Added or KvLoadAction.Replaced ? Verify(r, files.First(f => f.Path == r.Path).Content, after) : r).ToList();
        return new KvLoadResult(plan.Project, plan.Backup, verified, null, OthersChanged(before, after, results.Where(r => r.Action is KvLoadAction.Added or KvLoadAction.Replaced).Select(r => r.Module)));
    }

    private static KvLoadedModule Verify(KvLoadedModule result, string content, IReadOnlyDictionary<string, string> after)
    {
        if (!after.TryGetValue(result.Module, out var text)) return result with { Error = "KV STUDIO không có module này sau khi nạp." };
        var differences = KvModuleText.Differences(content, text);
        return result with { Verified = differences.Count == 0, Differences = differences };
    }

    private static IReadOnlyList<string> OthersChanged(IReadOnlyDictionary<string, string>? before, IReadOnlyDictionary<string, string> after, IEnumerable<string> loaded)
    {
        if (before is null) return [];
        var skip = new HashSet<string>(loaded, StringComparer.OrdinalIgnoreCase);
        return before
            .Where(m => !skip.Contains(m.Key) && (!after.TryGetValue(m.Key, out var text) || KvModuleText.Differences(m.Value, text).Count > 0))
            .Select(m => m.Key).ToList();
    }

    private static KvPlannedModule Plan(string module, KvLoadFile file, IReadOnlyList<string> names, IReadOnlyDictionary<string, string>? before)
    {
        string? current = null;
        before?.TryGetValue(module, out current);
        if (current is null && !names.Contains(module, StringComparer.OrdinalIgnoreCase)) return new KvPlannedModule(module, file.Path, KvModuleState.New, []);
        if (current is null) return new KvPlannedModule(module, file.Path, KvModuleState.Unknown, []);
        if (KvModuleText.Differences(file.Content, current).Count == 0) return new KvPlannedModule(module, file.Path, KvModuleState.Same, []);
        if (string.IsNullOrWhiteSpace(file.Loaded)) return new KvPlannedModule(module, file.Path, KvModuleState.NoBaseline, []);
        var edits = KvModuleText.Differences(file.Loaded, current);
        return new KvPlannedModule(module, file.Path, edits.Count == 0 ? KvModuleState.Unchanged : KvModuleState.Edited, edits);
    }

    private static List<(string Module, KvLoadFile File)> Modules(IReadOnlyList<KvLoadFile> files)
    {
        if (files.Count == 0) throw new KvFailure("Không có file .mnm nào để nạp.");
        var modules = files.Select(f => (Module: KvModuleText.ModuleName(f.Content)
            ?? throw new KvFailure($"{f.Path} không có đúng một dòng \";MODULE:tên\" nên không nạp được."), File: f)).ToList();
        var twice = modules.GroupBy(m => m.Module, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
        if (twice is not null) throw new KvFailure($"Hai file cùng tên module \"{twice.Key}\": {string.Join(", ", twice.Select(m => m.File.Path))}.");
        return modules;
    }

    private static void RequireEditor(KvTitle title)
    {
        if (!title.IsEditor) throw new KvFailure($"KV STUDIO đang ở chế độ {title.Mode}. Chuyển về Editor rồi thử lại.");
    }

    /// <summary>"Edit list" takes the text of any PLC, so the PLC is checked here; Read checks it by itself.</summary>
    private static void RequireSamePlc(IReadOnlyDictionary<string, string> before, IEnumerable<(string Module, KvLoadFile File)> modules)
    {
        var plc = before.Values.Select(KvModuleText.DeviceCode).FirstOrDefault(code => code is not null);
        if (plc is null) return;
        foreach (var (_, file) in modules)
        {
            var wanted = KvModuleText.DeviceCode(file.Content);
            if (wanted is not null && wanted != plc)
                throw new KvFailure($"Khác loại PLC: {file.Path} là DEVICE:{wanted}, project KV STUDIO là DEVICE:{plc}. Sửa loại PLC trong cấu hình PLC của project.");
        }
    }

    private void AddModule(IKvStudioSession kv, string module, string content)
    {
        var folder = NewTempFolder();
        try
        {
            var file = Path.Combine(folder, "module.mnm");
            File.WriteAllText(file, content, Generators.Keyence.KeyenceMnemonicFormat.FileEncoding);
            kv.AddModule(module, file);
        }
        finally { DeleteTemp(folder); }
    }

    /// <summary>The text of every module by name, or why KV STUDIO would not write them.</summary>
    private (IReadOnlyDictionary<string, string>? Modules, string? Error) Export(IKvStudioSession kv)
    {
        var folder = NewTempFolder();
        try
        {
            kv.Export(folder);
            var modules = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var file in Directory.EnumerateFiles(folder, "*.mnm")) modules[Path.GetFileNameWithoutExtension(file)] = File.ReadAllText(file);
            return (modules, null);
        }
        catch (KvFailure ex) { return (null, ex.Message); }
        finally { DeleteTemp(folder); }
    }

    private string NewTempFolder() => Directory.CreateDirectory(Path.Combine(tempFolder, Guid.NewGuid().ToString("N"))).FullName;

    private static void DeleteTemp(string folder)
    {
        try { Directory.Delete(folder, recursive: true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }
}
