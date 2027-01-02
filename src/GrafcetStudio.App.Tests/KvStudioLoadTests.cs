using GrafcetStudio.App.Events;
using GrafcetStudio.App.Services;
using GrafcetStudio.App.Services.KvStudio;
using Prism.Events;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>Loading modules into KV STUDIO (docs/DESIGN_KV_LOAD.md), with a fake KV STUDIO.</summary>
public sealed class KvStudioLoadTests : IDisposable
{
    private readonly string root = Directory.CreateTempSubdirectory("kvload-").FullName;

    public void Dispose() => Directory.Delete(root, recursive: true);

    // ── Text of a module ─────────────────────────────────────

    private static string Module(string name, string rungs, string device = "57") => $"DEVICE:{device}\r\n;MODULE:{name}\r\n;MODULE_TYPE:0\r\n{rungs}\r\nEND\r\nENDH\r\n";

    private static KvLoadFile File_(string name, string rungs, string? loaded = null, string device = "57") => new($"Units/{name}.mnm", Module(name, rungs, device), loaded);

    [Fact]
    public void Body_LeavesOutTheLinesThatNameThePlcAndTheModule()
    {
        Assert.Equal(";Kẹp\r\nLD MR0                ; Nút\r\nOUT MR1\r\nEND\r\nENDH\r\n", KvModuleText.Body(Module("A", ";Kẹp\r\nLD MR0                ; Nút\r\nOUT MR1")));
        Assert.Equal("A b", KvModuleText.ModuleName(";MODULE:A b\n;MODULE_TYPE:0"));
        Assert.Null(KvModuleText.ModuleName("LD MR0"));
        Assert.Null(KvModuleText.ModuleName(";MODULE:A\n;MODULE:B"));
        Assert.Equal("57", KvModuleText.DeviceCode(Module("A", "")));
    }

    [Theory]
    // What KV STUDIO 11 changes when it writes a list back.
    [InlineData("LD MR1400                ; Nút kẹp", "LD MR1400")]
    [InlineData("TMR T21 #50", "TMR #21 #50")]
    [InlineData("MOV #-5 DM10", "MOV -5 DM10")]
    [InlineData("LD   MR0\nOUT MR1\n;after the last rung", "ld MR0\nOUT MR1")]
    public void Differences_IgnoresWhatKvStudioRewrites(string wanted, string actual) =>
        Assert.Empty(KvModuleText.Differences(Module("A", wanted), Module("A", actual)));

    [Theory]
    [InlineData("LD MR0\nOUT MR1", "LDB MR0\nOUT MR1", 1, "LD MR0", "LDB MR0")]
    [InlineData("LD MR0\nOUT MR1", "LD MR0", 2, "OUT MR1", null)]
    [InlineData("LD MR0", "LD MR0\nOUT MR1", 2, null, "OUT MR1")]
    [InlineData(";Step 1\nLD MR0", ";Step 2\nLD MR0", 1, ";Step 1", ";Step 2")]
    [InlineData("LD T20\nOUT MR1", "LD T21\nOUT MR1", 1, "LD T20", "LD T21")]
    [InlineData("MOV #5 DM10", "MOV -5 DM10", 1, "MOV #5 DM10", "MOV -5 DM10")]
    public void Differences_NamesTheFirstLineThatDiffers(string wanted, string actual, int line, string? want, string? have) =>
        Assert.Equal(new KvDifference(line, want, have), KvModuleText.Differences(wanted, actual)[0]);

    // ── KV STUDIO's window and files ─────────────────────────

    [Theory]
    [InlineData("KV STUDIO -[Editor: KV-8000] - [Line 1 *]", "Editor", "KV-8000", "Line 1", true)]
    [InlineData("KV STUDIO -[Monitor: KV-8000] - [Line 1]", "Monitor", "KV-8000", "Line 1", false)]
    public void Title_IsRead(string text, string mode, string model, string project, bool dirty) =>
        Assert.Equal(new KvTitle(mode, model, project, dirty), KvTitle.Parse(text));

    [Fact]
    public void Title_WithoutAProjectIsNone() => Assert.Null(KvTitle.Parse("KV STUDIO"));

    [Fact]
    public void FindProject_TakesTheNewestExistingOneOfThatName()
    {
        var list = Encoding.UTF8.GetBytes("C:\\gone\\Line1\\Line1.kpr\r\nC:\\máy\\Line1\\Line1.kpr\r\nC:\\old\\Line1\\Line1.kpr\r\nC:\\x\\Line2\\Line2.kpr\r\n");
        Assert.Equal("C:\\máy\\Line1\\Line1.kpr", KvStudioSession.FindProject(list, "line1", path => !path.Contains("gone")));
        Assert.Null(KvStudioSession.FindProject(list, "Line3", _ => true));
    }

    [Fact]
    public void Backup_CopiesTheFolderAndKeepsTheNewest()
    {
        var project = ProjectFolder("Line1");
        Directory.CreateDirectory(Path.Combine(root, "Line1_backup", "Line1_keep me"));
        var made = Enumerable.Range(0, 3).Select(i => KvProjectBackup.Create(project, new DateTime(2027, 1, 2, 10, 0, i), keep: 2)).ToList();
        Assert.Equal(Path.Combine(root, "Line1_backup", "Line1_20270102-100002"), made[2]);
        Assert.Equal("module", File.ReadAllText(Path.Combine(made[2], "0_CARD", "sub.mod")));
        Assert.Equal(["Line1_20270102-100001", "Line1_20270102-100002", "Line1_keep me"],
            Directory.GetDirectories(Path.Combine(root, "Line1_backup")).Select(Path.GetFileName).Order(StringComparer.Ordinal));
        // Two in the same second do not write over each other.
        Assert.EndsWith("-2", KvProjectBackup.Create(project, new DateTime(2027, 1, 2, 10, 0, 2)));
    }

    private string ProjectFolder(string name)
    {
        var folder = Directory.CreateDirectory(Path.Combine(root, name)).FullName;
        File.WriteAllText(Path.Combine(folder, name + ".kpr"), "project");
        Directory.CreateDirectory(Path.Combine(folder, "0_CARD"));
        File.WriteAllText(Path.Combine(folder, "0_CARD", "sub.mod"), "module");
        return Path.Combine(folder, name + ".kpr");
    }

    // ── The load ─────────────────────────────────────────────

    /// <summary>A project in memory; "ANDX" is an instruction it does not know, "@x" a variable nobody declared.</summary>
    private sealed class FakeKvStudio(string? projectFile) : IKvStudioSession
    {
        public Dictionary<string, string> Modules { get; } = new(StringComparer.OrdinalIgnoreCase);
        public List<string> Calls { get; } = new();
        public string Mode = "Editor";
        public bool Dirty;
        public Action<FakeKvStudio>? AfterReplace;

        public KvTitle Title => new(Mode, "KV-8000", "Line1", Dirty);
        public string? ProjectFile => projectFile;
        public void Save() { Calls.Add("save"); Dirty = false; }
        public IReadOnlyList<string> ModuleNames() => Modules.Keys.ToList();
        public void Dispose() { }

        public void Export(string folder)
        {
            if (Modules.Values.Any(text => text.Contains('@'))) throw new KvFailure("Conversion error");
            Dirty = false;
            foreach (var module in Modules) File.WriteAllText(Path.Combine(folder, module.Key + ".mnm"), module.Value, Encoding.Unicode);
        }

        public void AddModule(string module, string file)
        {
            Calls.Add("add " + module);
            Modules[module] = File.ReadAllText(file);
            Dirty = true;
        }

        public void ReplaceModule(string module, string body)
        {
            Calls.Add("replace " + module);
            if (body.Contains("ANDX")) throw new KvFailure("Nonexistent instruction.");
            if (body.Contains("BROKEN")) { Modules[module] = string.Empty; Dirty = true; throw new KvFailure("Half replaced.", moduleBroken: true); }
            Modules[module] = $"DEVICE:57\r\n;MODULE:{module}\r\n;MODULE_TYPE:0\r\n{body}";
            Dirty = true;
            AfterReplace?.Invoke(this);
        }
    }

    private FakeKvStudio Kv(params (string Name, string Rungs)[] modules)
    {
        var kv = new FakeKvStudio(ProjectFolder("Line1"));
        foreach (var (name, rungs) in modules) kv.Modules[name] = Module(name, rungs);
        return kv;
    }

    private KvStudioLoader Loader(FakeKvStudio kv) => new(_ => kv, () => new DateTime(2027, 1, 2, 10, 0, 0), Path.Combine(root, "tmp"));

    private static void Quiet(string _) { }

    [Fact]
    public void Prepare_SavesBacksUpAndSaysWhatKvStudioHasOfEachModule()
    {
        var kv = Kv(("Same", "LD MR0\nOUT MR1"), ("Old", "LD MR2\nOUT MR3"), ("Hand", "LD MR4\nAND MR9\nOUT MR5"), ("Mine", "LD MR6\nOUT MR7"));
        var plan = Loader(kv).Prepare("Line1", [
            File_("Same", "LD MR0\nOUT MR1"), File_("Old", "LD MR20\nOUT MR3", "LD MR2\nOUT MR3"),
            File_("Hand", "LD MR40\nOUT MR5", "LD MR4\nOUT MR5"), File_("Mine", "LD MR60\nOUT MR7"), File_("Fresh", "LD MR8\nOUT MR9")], true, Quiet);

        Assert.Equal([KvModuleState.Same, KvModuleState.Unchanged, KvModuleState.Edited, KvModuleState.NoBaseline, KvModuleState.New], plan.Modules.Select(m => m.State));
        Assert.Equal(new KvDifference(2, null, "AND MR9"), plan.Modules[2].Differences[0]);
        Assert.True(File.Exists(Path.Combine(plan.Backup, "Line1.kpr")));
        Assert.Equal(["save"], kv.Calls);
    }

    [Fact]
    public void WithoutBackup_NothingIsCopiedAndTheProjectFolderIsNotNeeded()
    {
        var kv = Kv(("A", "LD MR0"));
        var loader = Loader(kv);
        var plan = loader.Prepare("Line1", [File_("A", "LD MR10")], false, Quiet);
        Assert.Null(plan.Backup);
        Assert.False(Directory.Exists(Path.Combine(root, "Line1_backup")));
        var result = loader.Write(plan.Id, ["A"], Quiet);
        Assert.Null(result.Backup);
        Assert.True(result.Modules[0].Verified);

        var unknownFolder = new FakeKvStudio(null);
        Assert.Equal(KvModuleState.New, Loader(unknownFolder).Prepare("Line1", [File_("A", "LD MR10")], false, Quiet).Modules[0].State);
    }

    [Fact]
    public void Write_AddsAndReplacesTheChosenModulesAndReadsThemBack()
    {
        var kv = Kv(("A", "LD MR0\nOUT MR1"), ("B", "LD MR2\nOUT MR3"), ("Same", "LD MR8"));
        var loader = Loader(kv);
        var plan = loader.Prepare("Line1", [File_("A", "LD MR10\nOUT MR1"), File_("B", "LD MR20\nOUT MR3"), File_("New", "LD MR30\nOUT MR3"), File_("Same", "LD MR8")], true, Quiet);
        var result = loader.Write(plan.Id, ["A", "New"], Quiet);

        Assert.Equal(["save", "replace A", "add New"], kv.Calls);
        Assert.Equal([(KvLoadAction.Replaced, true), (KvLoadAction.Skipped, false), (KvLoadAction.Added, true), (KvLoadAction.Skipped, true)], result.Modules.Select(m => (m.Action, m.Verified)));
        Assert.Contains("LD MR2", kv.Modules["B"]);
        Assert.Empty(result.OthersChanged);
        Assert.Empty(Directory.GetDirectories(Path.Combine(root, "tmp")));
        // What the user agreed to was this one state of the project.
        Assert.Throws<KvFailure>(() => loader.Write(plan.Id, ["B"], Quiet));
    }

    [Fact]
    public void Write_StopsAtTheFirstModuleKvStudioRefuses()
    {
        var kv = Kv(("A", "LD MR0"), ("B", "LD MR2"));
        var loader = Loader(kv);
        var plan = loader.Prepare("Line1", [File_("A", "ANDX MR10"), File_("B", "LD MR20")], true, Quiet);
        var result = loader.Write(plan.Id, ["A", "B"], Quiet);
        Assert.Equal([KvLoadAction.Failed, KvLoadAction.NotReached], result.Modules.Select(m => m.Action));
        Assert.Equal("Nonexistent instruction.", result.Modules[0].Error);
        Assert.Contains("LD MR2", kv.Modules["B"]);
        Assert.Empty(result.OthersChanged);
    }

    [Fact]
    public void Write_DoesNotSaveAProjectWithAHalfReplacedModule()
    {
        var kv = Kv(("A", "LD MR0"), ("B", "LD MR2"), ("C", "LD MR4"));
        var loader = Loader(kv);
        var plan = loader.Prepare("Line1", [File_("A", "LD MR10"), File_("B", "BROKEN"), File_("C", "LD MR40")], true, Quiet);
        var result = loader.Write(plan.Id, ["A", "B", "C"], Quiet);
        Assert.Equal([(KvLoadAction.Replaced, false), (KvLoadAction.Failed, false), (KvLoadAction.NotReached, false)], result.Modules.Select(m => (m.Action, m.Verified)));
        Assert.True(result.Unsaved);
        Assert.Null(result.ExportError);
        Assert.True(kv.Dirty);
    }

    [Fact]
    public void Write_ReportsAModuleThatChangedWithoutBeingChosen()
    {
        var kv = Kv(("A", "LD MR0"), ("B", "LD MR2"));
        // The text went into the wrong module.
        kv.AfterReplace = k => { k.Modules["B"] = k.Modules["A"]; k.Modules["A"] = Module("A", "LD MR0"); };
        var loader = Loader(kv);
        var plan = loader.Prepare("Line1", [File_("A", "LD MR10")], true, Quiet);
        var result = loader.Write(plan.Id, ["A"], Quiet);
        Assert.False(result.Modules[0].Verified);
        Assert.Equal(new KvDifference(1, "LD MR10", "LD MR0"), Assert.Single(result.Modules[0].Differences));
        Assert.Equal(["B"], result.OthersChanged);
    }

    [Fact]
    public void ProjectThatDoesNotConvert_IsLoadedButNeverVerified()
    {
        var kv = Kv(("A", "LD @start"));
        var loader = Loader(kv);
        var plan = loader.Prepare("Line1", [File_("A", "LD @begin", "LD @start"), File_("New", "LD MR0")], true, Quiet);
        Assert.Equal("Conversion error", plan.ExportError);
        Assert.Equal([KvModuleState.Unknown, KvModuleState.New], plan.Modules.Select(m => m.State));
        var result = loader.Write(plan.Id, ["A", "New"], Quiet);
        Assert.Equal([(KvLoadAction.Replaced, false), (KvLoadAction.Added, false)], result.Modules.Select(m => (m.Action, m.Verified)));
        Assert.Equal("Conversion error", result.ExportError);
    }

    [Fact]
    public void NothingIsWritten_WhenTheProjectIsNotAsExpected()
    {
        void Refused(FakeKvStudio kv, string reason, params KvLoadFile[] files)
        {
            Assert.Contains(reason, Assert.Throws<KvFailure>(() => Loader(kv).Prepare("Line1", files, true, Quiet)).Message);
            Assert.DoesNotContain(kv.Calls, call => call != "save");
        }
        var file = File_("A", "LD MR0");
        var monitor = Kv(("A", "LD MR1"));
        monitor.Mode = "Monitor";
        Refused(monitor, "Monitor", file);
        Assert.Empty(monitor.Calls);
        Refused(Kv(("A", "LD MR1")), "DEVICE:55", File_("A", "LD MR0", device: "55"));
        Refused(new FakeKvStudio(null), "thư mục", file);
        Refused(Kv(), "cùng tên", file, file with { Path = "Other/A.mnm" });
        Refused(Kv(), "MODULE", new KvLoadFile("X.mnm", "LD MR0", null));
        Refused(Kv(), "Không có file");

        // Edited between the two steps: the comparison the user saw is out of date.
        var edited = Kv(("A", "LD MR1"));
        var loader = Loader(edited);
        var plan = loader.Prepare("Line1", [file], true, Quiet);
        edited.Dirty = true;
        Assert.Contains("vừa được sửa", Assert.Throws<KvFailure>(() => loader.Write(plan.Id, ["A"], Quiet)).Message);
        Assert.DoesNotContain("replace A", edited.Calls);
    }

    // ── Messages ─────────────────────────────────────────────

    [Fact]
    public async Task Service_AnswersThePageInItsWords()
    {
        var sent = new List<JsonElement>();
        var kv = Kv(("A", "LD MR0"));
        var shown = 0;
        var service = new KvLoadService(new EventAggregator(), json => { sent.Add(JsonDocument.Parse(json).RootElement.Clone()); return Task.CompletedTask; },
            () => [kv.Title], Loader(kv), work => work(), () => shown++, _ => { });

        await service.HandleAsync(new KvStudioPayload { Action = "check" });
        Assert.Equal("Line1", sent.Last().GetProperty("projects")[0].GetProperty("project").GetString());
        await service.HandleAsync(new KvStudioPayload { Action = "prepare", Project = "Line1", Files = [File_("A", "LD MR10")] });
        var plan = sent.Last().GetProperty("plan");
        Assert.Equal("noBaseline", plan.GetProperty("modules")[0].GetProperty("state").GetString());
        Assert.Equal(0, shown);
        await service.HandleAsync(new KvStudioPayload { Action = "write", Id = plan.GetProperty("id").GetString()!, Modules = ["A"] });
        Assert.Equal("replaced", sent.Last().GetProperty("result").GetProperty("modules")[0].GetProperty("action").GetString());
        Assert.Equal(1, shown);
        Assert.Contains(sent, message => message.GetProperty("kind").GetString() == "progress");
        await service.HandleAsync(new KvStudioPayload { Action = "write", Id = "old" });
        Assert.Equal("error", sent.Last().GetProperty("kind").GetString());
    }

    [Fact]
    public async Task Service_OpensOnlyTheBackupOfTheLastCheck()
    {
        var sent = new List<JsonElement>();
        var opened = new List<string>();
        var kv = Kv(("A", "LD MR0"));
        var service = new KvLoadService(new EventAggregator(), json => { sent.Add(JsonDocument.Parse(json).RootElement.Clone()); return Task.CompletedTask; },
            () => [kv.Title], Loader(kv), work => work(), () => { }, opened.Add);
        var open = new KvStudioPayload { Action = "openBackup" };
        KvStudioPayload Prepare(bool backup) => new() { Action = "prepare", Project = "Line1", Files = [File_("A", "LD MR10")], Backup = backup };

        await service.HandleAsync(open);
        Assert.Equal("notice", sent.Last().GetProperty("kind").GetString());

        await service.HandleAsync(Prepare(true));
        var backup = sent.Last().GetProperty("plan").GetProperty("backup").GetString()!;
        await service.HandleAsync(open);
        Assert.Equal([backup], opened);

        Directory.Delete(backup, recursive: true);
        await service.HandleAsync(open);
        Assert.Contains(backup, sent.Last().GetProperty("message").GetString());

        await service.HandleAsync(Prepare(false));
        Assert.Equal(JsonValueKind.Null, sent.Last().GetProperty("plan").GetProperty("backup").ValueKind);
        await service.HandleAsync(open);
        Assert.Equal("notice", sent.Last().GetProperty("kind").GetString());
        Assert.Single(opened);
    }

    [Fact]
    public void Router_ReadsTheRequest()
    {
        var events = new EventAggregator();
        KvStudioPayload? got = null;
        events.GetEvent<KvStudioRequestedEvent>().Subscribe(p => got = p, keepSubscriberReferenceAlive: true);
        new WebMessageRouter(events).Route("""{"type":"KV_STUDIO","payload":{"action":"prepare","project":"Line1","files":[{"path":"A.mnm","content":"LD MR0","loaded":null},{"path":"B.mnm","content":"x","loaded":"y"}],"modules":["A",1]}}""");
        Assert.Equal(("prepare", "Line1"), (got!.Action, got.Project));
        Assert.Equal([new KvLoadFile("A.mnm", "LD MR0", null), new KvLoadFile("B.mnm", "x", "y")], got.Files);
        Assert.Equal(["A"], got.Modules);
        // The safe side unless the page says otherwise.
        Assert.True(got.Backup);
        new WebMessageRouter(events).Route("""{"type":"KV_STUDIO","payload":{"action":"prepare","backup":false}}""");
        Assert.False(got.Backup);
    }
}
