using FlaUI.Core.AutomationElements;
using FlaUI.Core.Definitions;
using FlaUI.UIA3;
using GrafcetStudio.App.Generators.Keyence;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;

namespace GrafcetStudio.App.Services.KvStudio;

/// <summary>
/// The running KV STUDIO (Kvs.exe). It has no interface for other programs, so its window is driven: menus and the
/// project tree through UI Automation, dialogs through Win32 (<see cref="KvDialog"/>). Everything works behind other
/// windows except selecting the rungs of a module, which needs the real keyboard focus for a moment. Grown out of the
/// exporter in the kvgit repo; menu names are those of the English KV STUDIO 11.
/// </summary>
public sealed class KvStudioSession : IKvStudioSession
{
    private static readonly string[] SaveProjectMenu = ["File(F)", "Save project(S)"];
    private static readonly string[] SaveListMenu = ["File(F)", "Mnemonics list(R)", "Save(S)..."];
    private static readonly string[] ReadListMenu = ["File(F)", "Mnemonics list(R)", "Read(R)..."];
    private static readonly string[] OpenProgramMenu = ["Program(M)", "Open(E)"];
    private static readonly string[] JumpTopMenu = ["Edit(E)", "Jump(J)", "Top(T)"];
    private static readonly string[] JumpBottomMenu = ["Edit(E)", "Jump(J)", "Bottom(B)"];
    private static readonly string[] JumpHomeMenu = ["Edit(E)", "Jump(J)", "Home(H)"];
    private static readonly string[] JumpRungMenu = ["Edit(E)", "Jump(J)", "Rung/step No.(L)..."];
    private static readonly string[] DeleteRungMenu = ["Edit(E)", "Delete rung(Y)"];
    private static readonly string[] UndoMenu = ["Edit(E)", "Undo(U)"];
    private static readonly string[] EditListMenu = ["Edit(E)", "Edit list(L)..."];

    // "Open" file dialog, "List edit" and "Jump to specified line".
    private const int FileNameId = 1148, ListTextId = 1010, InsertId = 4, RungNumberId = 1382;

    private static readonly TimeSpan Short = TimeSpan.FromSeconds(8);
    private static readonly TimeSpan Long = TimeSpan.FromSeconds(120);

    private readonly UIA3Automation automation = new();
    private readonly int processId;
    private readonly IntPtr main;
    private AutomationElement? menuBar;

    private KvStudioSession(int processId, IntPtr main)
    {
        this.processId = processId;
        this.main = main;
    }

    public void Dispose() => automation.Dispose();

    private static IEnumerable<(int ProcessId, IntPtr Window, KvTitle Title)> Windows()
    {
        foreach (var process in Process.GetProcessesByName("Kvs"))
        {
            using (process)
            {
                foreach (var window in KvNative.TopWindows(process.Id))
                    if (KvTitle.Parse(KvNative.Text(window)) is { } title) yield return (process.Id, window, title);
            }
        }
    }

    /// <summary>The projects open in KV STUDIO now.</summary>
    public static IReadOnlyList<KvTitle> OpenProjects() => Windows().Select(w => w.Title).ToList();

    public static KvStudioSession Open(string? project)
    {
        var found = Windows().Where(w => string.Equals(w.Title.Project, project, StringComparison.OrdinalIgnoreCase)).ToList();
        if (found.Count == 0) throw new KvFailure($"KV STUDIO không còn mở project \"{project}\".");
        if (found.Count > 1) throw new KvFailure($"Có {found.Count} cửa sổ KV STUDIO cùng mở \"{project}\". Đóng bớt rồi thử lại.");
        var session = new KvStudioSession(found[0].ProcessId, found[0].Window);
        if (!session.Ready)
        {
            session.Dispose();
            throw new KvFailure("KV STUDIO đang mở một hộp thoại. Đóng hộp thoại đó rồi thử lại.");
        }
        return session;
    }

    public KvTitle Title => KvTitle.Parse(KvNative.Text(main)) ?? throw new KvFailure("KV STUDIO đã đóng project.");

    /// <summary>An open dialog disables the main window.</summary>
    private bool Ready => KvNative.IsWindowEnabled(main);

    // ── Project ──────────────────────────────────────────────

    /// <summary>The newest entry of KV STUDIO's list of recent projects that has the open project's name.</summary>
    public string? ProjectFile
    {
        get
        {
            string? exe;
            try { using var process = Process.GetProcessById(processId); exe = process.MainModule?.FileName; }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception) { return null; }
            // ...\KEYENCE\KVS11G\KVS\Kvs.exe keeps its settings in %LOCALAPPDATA%\KEYENCE\KVS11G\KVS.
            var version = Path.GetFileName(Path.GetDirectoryName(Path.GetDirectoryName(exe)));
            if (string.IsNullOrEmpty(version)) return null;
            var list = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "KEYENCE", version, "KVS", "RecentFiles.txt");
            return File.Exists(list) ? FindProject(File.ReadAllBytes(list), Title.Project, File.Exists) : null;
        }
    }

    /// <summary>The first line that names an existing &lt;project&gt;.kpr. The list is UTF-8 or the Windows code page.</summary>
    public static string? FindProject(byte[] recentFiles, string project, Func<string, bool> exists)
    {
        var ansi = CodePagesEncodingProvider.Instance.GetEncoding(CultureInfo.CurrentCulture.TextInfo.ANSICodePage);
        return new[] { Encoding.UTF8, ansi }
            .Where(encoding => encoding is not null)
            .SelectMany(encoding => encoding!.GetString(recentFiles).Split('\n'))
            .Select(line => line.Trim().Trim('\uFEFF', '"'))
            .Where(line => line.EndsWith(".kpr", StringComparison.OrdinalIgnoreCase))
            .FirstOrDefault(line => string.Equals(Path.GetFileNameWithoutExtension(line), project, StringComparison.OrdinalIgnoreCase) && exists(line));
    }

    public void Save()
    {
        if (!Title.Dirty) return;
        PressMenu(SaveProjectMenu);
        if (!Wait(() => Ready && !Title.Dirty, Long)) throw new KvFailure("KV STUDIO chưa lưu được project. Lưu bằng tay (Ctrl+S) rồi thử lại.");
    }

    // ── Tree ─────────────────────────────────────────────────

    public IReadOnlyList<string> ModuleNames() => ModuleItems().Select(item => item.Name.Trim()).ToList();

    /// <summary>"Program: X" → a kind of program (every-scan, initialize...) → its modules.</summary>
    private List<AutomationElement> ModuleItems()
    {
        Restore();
        var program = WaitFor(() => automation.FromHandle(main)
                .FindAllDescendants(cf => cf.ByControlType(ControlType.TreeItem))
                .FirstOrDefault(item => item.Name.StartsWith("Program:", StringComparison.OrdinalIgnoreCase)), Short)
            ?? throw new KvFailure("Không thấy cây Project trong KV STUDIO. Mở tab Project ở bên trái rồi thử lại.");
        return Children(program).SelectMany(Children).ToList();
    }

    private static AutomationElement[] Children(AutomationElement item)
    {
        var expand = item.Patterns.ExpandCollapse.PatternOrDefault;
        if (expand is not null && expand.ExpandCollapseState.ValueOrDefault == ExpandCollapseState.Collapsed)
        {
            expand.Expand();
            Thread.Sleep(150);
        }
        return item.FindAllChildren(cf => cf.ByControlType(ControlType.TreeItem));
    }

    /// <summary>Shows the module's ladder; the keyboard focus goes from the tree to the ladder.</summary>
    private void OpenModule(string module)
    {
        var item = ModuleItems().FirstOrDefault(i => string.Equals(i.Name.Trim(), module, StringComparison.OrdinalIgnoreCase))
            ?? throw new KvFailure($"Không thấy module {module} trên cây Project của KV STUDIO.");
        item.Patterns.SelectionItem.Pattern.Select();
        if (!Wait(() => item.Patterns.SelectionItem.Pattern.IsSelected.ValueOrDefault, Short)) throw new KvFailure($"Không chọn được module {module} trên cây Project.");
        PressMenu(OpenProgramMenu);
        if (!Wait(() => Ready && LadderHasFocus(), Short)) throw new KvFailure($"KV STUDIO không mở được module {module}.");
    }

    private bool LadderHasFocus()
    {
        var focus = KvNative.Focus(main);
        if (focus == IntPtr.Zero || !KvNative.IsChild(main, focus)) return false;
        var name = KvNative.ClassName(focus);
        return !new[] { "SysTreeView32", "COMBOBOX", "EDIT", "SysListView32" }.Any(other => name.Contains(other, StringComparison.OrdinalIgnoreCase));
    }

    // ── Replace a module ─────────────────────────────────────

    /// <summary>
    /// Inserts the new rungs above the old ones, then deletes the old ones. "Replace block" cannot do it: it replaces
    /// the one rung under the cursor, whatever is selected, and keeps even that one when it is the only rung. The
    /// rungs are counted before and after: the exported list stops at ENDH and would not show old rungs left below it.
    /// </summary>
    public void ReplaceModule(string module, string body)
    {
        OpenModule(module);
        var old = LastRung() ?? throw new KvFailure($"Không đếm được số rung của {module} trong KV STUDIO. Module chưa bị thay đổi.");
        try { InsertAtTop(module, body); }
        catch (KvFailure ex) when (!ex.ModuleBroken) { throw new KvFailure($"{ex.Message} Module chưa bị thay đổi."); }

        var steps = 1;
        try
        {
            var total = LastRung(goTo: last => last - old + 1);
            if (total is null || total <= old) throw new KvFailure($"Không đếm được số rung của {module} sau khi chèn.");
            // The ladder takes no keys after the jump dialog until a menu command moved its cursor.
            PressMenu(JumpHomeMenu);
            Thread.Sleep(300);
            SelectToEnd();
            var refused = DeleteSelection(module);

            var left = LastRung();
            if (left == total - old) return;
            if (left != total) steps = 2;
            throw new KvFailure($"KV STUDIO không xoá hết rung cũ của {module}{(refused is null ? "." : $": \"{refused}\"")}");
        }
        catch (KvFailure ex) when (!ex.ModuleBroken) { TakeBack(module, old, steps, ex.Message); }
    }

    /// <summary>Undoes the steps done so far and makes sure the old rungs are all that is there. Always throws.</summary>
    private void TakeBack(string module, int old, int steps, string reason)
    {
        var undone = true;
        try
        {
            for (var step = 0; step < steps && undone; step++)
            {
                PressMenu(UndoMenu);
                undone = Wait(() => Ready, Long);
            }
        }
        catch (KvFailure) { undone = false; }
        if (undone && LastRung() == old) throw new KvFailure($"{reason} Module chưa bị thay đổi.");
        throw new KvFailure($"{reason} Không khôi phục được rung cũ: {module} đang dở dang và app chưa lưu project. Bấm Undo (Ctrl+Z) trong KV STUDIO, hoặc đóng project mà không lưu.", moduleBroken: true);
    }

    /// <summary>Returns what KV STUDIO said when it refused, or null.</summary>
    private string? DeleteSelection(string module)
    {
        var before = Windowed();
        PressMenu(DeleteRungMenu);
        string? refused = null;
        var done = Wait(() =>
        {
            if (Dialogs(before).FirstOrDefault(d => d.IsStandard && d.Buttons.Any() && d.Message.Length > 0) is { } message)
            {
                refused = message.Message;
                message.Dismiss();
                Wait(() => !message.IsOpen, Short);
            }
            return Ready;
        }, Long);
        return done ? refused : throw new KvFailure($"KV STUDIO chưa xoá xong rung cũ của {module} sau {Long.TotalSeconds:0} giây. Xem cửa sổ KV STUDIO.", moduleBroken: true);
    }

    /// <summary>
    /// The number of the last rung, null when it cannot be read: "Jump to specified line" opens with the number of the
    /// rung under the cursor. With <paramref name="goTo"/> the cursor then goes to the rung it returns for that number.
    /// </summary>
    private int? LastRung(Func<int, int>? goTo = null)
    {
        try
        {
            PressMenu(JumpBottomMenu);
            Thread.Sleep(300);
            var before = Windowed();
            PressMenu(JumpRungMenu);
            if (WaitDialog(before, d => d.Has(RungNumberId)) is not { } jump) return null;
            var number = jump.Controls.First(c => c.Id == RungNumberId).Handle;
            int? last = int.TryParse(KvNative.Text(number), NumberStyles.None, CultureInfo.InvariantCulture, out var read) && read > 0 ? read : null;
            if (last is { } rung && goTo is not null)
            {
                var target = goTo(rung).ToString(CultureInfo.InvariantCulture);
                if (KvNative.SetText(number, target) && KvNative.Text(number) == target) jump.Press(jump.Button(KvNative.IDOK, "OK")!);
                else last = null;
            }
            if (last is null || goTo is null) jump.Dismiss();
            return Wait(() => Ready, Short) ? last : null;
        }
        catch (KvFailure) { return null; }
    }

    private void InsertAtTop(string module, string body)
    {
        PressMenu(JumpTopMenu);
        Thread.Sleep(300);
        var before = Windowed();
        PressMenu(EditListMenu);
        var list = WaitDialog(before, d => d.Has(ListTextId) && d.Has(InsertId))
            ?? throw new KvFailure($"Hộp Edit list của KV STUDIO không mở ra nên chưa thay được {module}.");
        var text = list.Controls.First(c => c.Id == ListTextId).Handle;
        if (!KvNative.SetText(text, body) || KvNative.Text(text) != body)
        {
            list.Dismiss();
            throw new KvFailure($"KV STUDIO không nhận đủ nội dung của {module}.");
        }
        list.Press(list.Controls.First(c => c.Id == InsertId));

        // KV STUDIO closes the box when it took the text, or keeps it and says what is wrong.
        var end = DateTime.UtcNow + Long;
        while (DateTime.UtcNow < end)
        {
            var message = Dialogs(before).FirstOrDefault(d => d.Handle != list.Handle && d.Buttons.Any());
            if (message is not null)
            {
                message.Dismiss();
                Wait(() => !message.IsOpen, Short);
                if (list.IsOpen) list.Dismiss();
                Wait(() => Ready, Short);
                throw new KvFailure($"KV STUDIO không nhận nội dung của {module}: \"{message.Message}\"");
            }
            if (!list.IsOpen && Ready) return;
            Thread.Sleep(150);
        }
        throw new KvFailure($"KV STUDIO chưa thay xong {module} sau {Long.TotalSeconds:0} giây. Xem cửa sổ KV STUDIO.", moduleBroken: true);
    }

    /// <summary>
    /// Ctrl+Shift+End with KV STUDIO in front: the one step with no menu item. The keys are only sent while KV STUDIO
    /// has the desktop's focus on the ladder and the user holds no other key.
    /// </summary>
    private void SelectToEnd()
    {
        if (!Wait(() => { if (KvNative.GetForegroundWindow() != main) KvNative.SetForegroundWindow(main); return KvNative.GetForegroundWindow() == main; }, Short))
            throw new KvFailure("Windows không cho đưa KV STUDIO lên trước. Bấm vào cửa sổ KV STUDIO một lần rồi thử lại.");
        // Mouse buttons, Shift, Ctrl, Alt, the Windows keys.
        int[] held = [0x01, 0x02, 0x10, 0x11, 0x12, 0x5B, 0x5C];
        if (!Wait(() => !held.Any(KvNative.IsKeyDown), Short)) throw new KvFailure("Có phím hoặc chuột đang được giữ.");
        if (KvNative.GetForegroundWindow() != main || !LadderHasFocus() || !KvNative.PressSelectToEnd())
            throw new KvFailure("KV STUDIO mất focus khi đang chọn rung.");
        Thread.Sleep(400);
    }

    // ── Add a module ─────────────────────────────────────────

    public void AddModule(string module, string file)
    {
        var before = Windowed();
        PressMenu(ReadListMenu);
        var open = WaitDialog(before, d => d.Has(FileNameId)) ?? throw new KvFailure("Hộp chọn file của KV STUDIO không mở ra.");
        var name = open.Controls.First(c => c.Id == FileNameId && c.Is("Edit")).Handle;
        KvNative.SetText(name, file);
        open.Press(open.Button(KvNative.IDOK, "Open")!);
        if (!Wait(() => !open.IsOpen, Short))
        {
            open.Dismiss();
            throw new KvFailure($"KV STUDIO không mở được file của {module}.");
        }

        // "Select program type" is answered with what it offers; any other box is KV STUDIO refusing the file.
        string? refused = null;
        var end = DateTime.UtcNow + Long;
        DateTime? idle = null;
        while (DateTime.UtcNow < end)
        {
            var dialog = Dialogs(before).FirstOrDefault(d => d.Buttons.Any());
            if (dialog is not null)
            {
                idle = null;
                var ok = dialog.Button(KvNative.IDOK, "OK");
                if (refused is null && dialog.Title.Contains("program type", StringComparison.OrdinalIgnoreCase) && ok is not null) dialog.Press(ok);
                else
                {
                    refused ??= dialog.Message.Length > 0 ? dialog.Message : dialog.Title;
                    dialog.Dismiss();
                }
                Wait(() => !dialog.IsOpen, Short);
                continue;
            }
            idle = Ready ? idle ?? DateTime.UtcNow : null;
            if (DateTime.UtcNow - idle > TimeSpan.FromSeconds(1)) break;
            Thread.Sleep(150);
        }
        if (refused is not null) throw new KvFailure($"KV STUDIO không nhận {module}: \"{refused}\"");
        if (!ModuleNames().Contains(module, StringComparer.OrdinalIgnoreCase)) throw new KvFailure($"KV STUDIO không thêm module {module}.");
    }

    // ── Export ───────────────────────────────────────────────

    public void Export(string folder)
    {
        // The list is written from the saved project.
        Save();
        var before = Windowed();
        PressMenu(SaveListMenu);

        var folderChosen = false;
        var saved = false;
        string? refused = null;
        DateTime? idle = null;
        var end = DateTime.UtcNow + Long;
        while (DateTime.UtcNow < end)
        {
            var dialog = Dialogs(before).FirstOrDefault(d => d.IsFolderBrowser || d.Combo is not null || d.Buttons.Any());
            if (dialog is not null)
            {
                idle = null;
                if (refused is null && dialog.IsFolderBrowser)
                {
                    KvNative.SendRemoteString(dialog.Handle, KvNative.BFFM_SETSELECTIONW, 1, folder);
                    if (dialog.Controls.FirstOrDefault(c => c.Visible && c.ClassName == "Edit") is { } edit) KvNative.SetText(edit.Handle, folder);
                    Thread.Sleep(300);
                    dialog.Press(dialog.Button(KvNative.IDOK, "OK")!);
                    folderChosen = true;
                }
                else if (refused is null && !folderChosen && dialog.Combo is not null) ChooseComments(dialog);
                else if (refused is null && IsScriptNote(dialog.Message)) dialog.Dismiss();
                else if (refused is null && dialog.Message.Contains("is saved", StringComparison.OrdinalIgnoreCase))
                {
                    saved = true;
                    dialog.Dismiss();
                }
                else
                {
                    // Conversion errors end here; KV STUDIO follows with "Fail to save mnemonics list.".
                    refused ??= dialog.Message.Length > 0 ? dialog.Message : dialog.Title;
                    dialog.Dismiss();
                }
                Wait(() => !dialog.IsOpen, Short);
                continue;
            }
            idle = Ready ? idle ?? DateTime.UtcNow : null;
            var quiet = idle is { } since ? DateTime.UtcNow - since : TimeSpan.Zero;
            if (refused is not null && quiet > TimeSpan.FromSeconds(1)) throw new KvFailure(ConversionErrors() ?? $"KV STUDIO: \"{refused}\"");
            if (saved && quiet > TimeSpan.FromMilliseconds(500)) return;
            // Chosen, idle and never "saved": the conversion failed without a box of its own.
            if (quiet > TimeSpan.FromSeconds(6)) throw new KvFailure(ConversionErrors() ?? "KV STUDIO không ghi được danh sách mnemonic. Convert (Ctrl+F9) để xem lỗi.");
            Thread.Sleep(200);
        }
        throw new KvFailure($"KV STUDIO chưa ghi xong danh sách mnemonic sau {Long.TotalSeconds:0} giây.");
    }

    /// <summary>The first lines under "Conversion result NG" in the Convert pane, or null when it lists no error.</summary>
    private string? ConversionErrors()
    {
        const int shown = 5;
        try
        {
            var result = automation.FromHandle(main).FindAllDescendants(cf => cf.ByControlType(ControlType.TreeItem))
                .FirstOrDefault(item => item.Name.StartsWith("Conversion result NG", StringComparison.OrdinalIgnoreCase));
            var errors = result is null ? [] : Children(result).Select(item => item.Name.Trim()).Where(text => text.Contains("[Error", StringComparison.OrdinalIgnoreCase)).ToList();
            if (errors.Count == 0) return null;
            return $"KV STUDIO còn {errors.Count} lỗi Convert:\n" + string.Join("\n", errors.Take(shown)) + (errors.Count > shown ? $"\n… và {errors.Count - shown} lỗi khác" : string.Empty);
        }
        // Only an explanation: the load already knows the list was not written.
        catch (Exception ex) when (ex is not KvFailure) { return null; }
    }

    /// <summary>A module with a KV script or data packet: said while the list is still written.</summary>
    private static bool IsScriptNote(string message) =>
        message.Contains("mnemonic", StringComparison.OrdinalIgnoreCase)
        && (message.Contains("script", StringComparison.OrdinalIgnoreCase) || message.Contains("packet", StringComparison.OrdinalIgnoreCase));

    /// <summary>"Select comment type": any kind but "No Comments", which would drop the rung comments too.</summary>
    private static void ChooseComments(KvDialog dialog)
    {
        var combo = dialog.Combo!;
        var kinds = KvNative.ComboItems(combo.Handle);
        var index = kinds?.FindIndex(kind => !kind.Replace(" ", string.Empty).Contains("nocomment", StringComparison.OrdinalIgnoreCase)) ?? -1;
        if (index < 0 || dialog.Button(KvNative.IDOK, "OK") is not { } ok)
        {
            dialog.Dismiss();
            throw new KvFailure("Không đọc được hộp chọn loại comment của KV STUDIO.");
        }
        KvNative.Send(combo.Handle, KvNative.CB_SETCURSEL, index, 0);
        KvNative.Send(KvNative.GetParent(combo.Handle), KvNative.WM_COMMAND, KvNative.MakeWParam(combo.Id, KvNative.CBN_SELCHANGE), combo.Handle);
        Thread.Sleep(200);
        dialog.Press(ok);
    }

    // ── Menus and windows ────────────────────────────────────

    /// <summary>The menu of a minimized window cannot be reached.</summary>
    private void Restore()
    {
        if (!KvNative.IsIconic(main)) return;
        KvNative.ShowWindow(main, 9);
        Wait(() => !KvNative.IsIconic(main), Short);
        Thread.Sleep(500);
    }

    /// <summary>
    /// Presses a menu item and returns at once: an item that opens a dialog does not return until the dialog closes.
    /// </summary>
    private void PressMenu(IReadOnlyList<string> path)
    {
        Restore();
        if (!Ready) throw new KvFailure("KV STUDIO đang mở một hộp thoại. Đóng hộp thoại đó rồi thử lại.");
        var before = Windowed();
        var label = string.Join(" → ", path);
        // The menu strip is sometimes seen without its items for a moment.
        var item = WaitFor(() => FindMenuBar(path[0]), Short);
        if (item is null) throw new KvFailure($"Không thấy menu {path[0]} trong KV STUDIO. Nút này chỉ hỗ trợ KV STUDIO 11 tiếng Anh.");
        for (var i = 0; i < path.Count; i++)
        {
            var parent = item;
            var name = path[i];
            item = WaitFor(() => FindMenuItem(parent, name), Short);
            if (item is null)
            {
                CloseMenus(before);
                throw new KvFailure($"Không thấy mục menu {label} trong KV STUDIO.");
            }
            if (i == path.Count - 1) break;
            var expand = item.Patterns.ExpandCollapse.PatternOrDefault;
            if (expand is not null) expand.Expand();
            else item.Patterns.Invoke.Pattern.Invoke();
        }
        if (!item.IsEnabled)
        {
            CloseMenus(before);
            throw new KvFailure($"Mục menu {label} đang mờ trong KV STUDIO.");
        }
        var target = item;
        new Thread(() =>
        {
            try { target.Patterns.Invoke.Pattern.Invoke(); }
            catch (Exception) { /* seen as the dialog or focus that never comes */ }
        }) { IsBackground = true }.Start();
        Thread.Sleep(200);
    }

    /// <summary>Kept once found: looking through the whole window takes about a second.</summary>
    private AutomationElement? FindMenuBar(string firstItem)
    {
        bool Has(AutomationElement bar) => bar.FindFirstChild(cf => cf.ByControlType(ControlType.MenuItem).And(cf.ByName(firstItem))) is not null;
        try { if (menuBar is not null && Has(menuBar)) return menuBar; }
        catch (Exception ex) when (ex is not KvFailure) { /* KV STUDIO made a new one */ }
        return menuBar = automation.FromHandle(main).FindAllDescendants(cf => cf.ByControlType(ControlType.MenuBar)).FirstOrDefault(Has);
    }

    /// <summary>Under the opened item, or in a drop-down window of KV STUDIO.</summary>
    private AutomationElement? FindMenuItem(AutomationElement parent, string name)
    {
        AutomationElement? Under(AutomationElement element) =>
            element.FindFirstDescendant(cf => cf.ByControlType(ControlType.MenuItem).And(cf.ByName(name)));
        return Under(parent) ?? KvNative.TopWindows(processId).Where(window => window != main)
            .Select(window => Under(automation.FromHandle(window))).FirstOrDefault(found => found is not null);
    }

    private void CloseMenus(IReadOnlySet<IntPtr> before)
    {
        for (var round = 0; round < 4; round++)
        {
            var open = KvNative.TopWindows(processId).Where(window => !before.Contains(window)).ToList();
            if (open.Count == 0) return;
            foreach (var window in open)
            {
                KvNative.PostMessage(window, KvNative.WM_KEYDOWN, 0x1B, 0);
                KvNative.PostMessage(window, KvNative.WM_KEYUP, 0x1B, 0);
            }
            Thread.Sleep(200);
        }
    }

    private HashSet<IntPtr> Windowed() => [main, .. KvNative.TopWindows(processId)];

    private IEnumerable<KvDialog> Dialogs(IReadOnlySet<IntPtr> before) =>
        KvNative.TopWindows(processId).Where(window => !before.Contains(window)).Select(KvDialog.Read).Where(dialog => dialog.IsOpen);

    private KvDialog? WaitDialog(IReadOnlySet<IntPtr> before, Func<KvDialog, bool> wanted) =>
        WaitFor(() => Dialogs(before).FirstOrDefault(wanted), Short);

    private static bool Wait(Func<bool> condition, TimeSpan timeout) => WaitFor(() => condition() ? string.Empty : null, timeout) is not null;

    private static T? WaitFor<T>(Func<T?> read, TimeSpan timeout) where T : class
    {
        var end = DateTime.UtcNow + timeout;
        while (true)
        {
            T? value;
            // UI Automation throws when an element goes away while it is read.
            try { value = read(); } catch (Exception ex) when (ex is not KvFailure) { value = null; }
            if (value is not null || DateTime.UtcNow >= end) return value;
            Thread.Sleep(150);
        }
    }
}
