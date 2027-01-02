namespace GrafcetStudio.App.Services.KvStudio;

/// <summary>A control inside a dialog, read through Win32.</summary>
internal sealed record KvControl(IntPtr Handle, int Id, string ClassName, string Text, bool Visible)
{
    /// <summary>The Win32 class, also as a WinForms window class ("WindowsForms10.BUTTON.app.0...").</summary>
    public bool Is(string win32Class) => ClassName.Equals(win32Class, StringComparison.OrdinalIgnoreCase)
        || ClassName.Contains("." + win32Class + ".", StringComparison.OrdinalIgnoreCase);

    /// <summary>The text without the accelerator mark: "&amp;OK" → "OK".</summary>
    public string Label => Text.Replace("&", string.Empty).Trim();
}

/// <summary>
/// A window KV STUDIO opened, read and answered through Win32 only. UI Automation cannot be used while one is open:
/// KV STUDIO runs its dialogs inside the click handler of the menu item, and every UI Automation call into it blocks.
/// </summary>
internal sealed class KvDialog
{
    public IntPtr Handle { get; }
    public string Title { get; }
    public IReadOnlyList<KvControl> Controls { get; }
    /// <summary>A Windows dialog (message box, file dialog, folder browser), not a WinForms form.</summary>
    public bool IsStandard { get; }

    private KvDialog(IntPtr handle)
    {
        Handle = handle;
        IsStandard = KvNative.ClassName(handle) == "#32770";
        Title = KvNative.Text(handle);
        Controls = KvNative.Children(handle)
            .Select(h => new KvControl(h, KvNative.GetDlgCtrlID(h), KvNative.ClassName(h), KvNative.Text(h), KvNative.IsWindowVisible(h)))
            .ToList();
    }

    public static KvDialog Read(IntPtr handle) => new(handle);

    public bool IsOpen => KvNative.IsWindow(Handle) && KvNative.IsWindowVisible(Handle);

    public bool IsFolderBrowser => IsStandard && Controls.Any(c => c.ClassName == "SysTreeView32");

    public KvControl? Combo => Controls.FirstOrDefault(c => c.Visible && c.Is("ComboBox"));

    public IEnumerable<KvControl> Buttons => Controls.Where(c => c.Visible && c.Is("Button") && c.Label.Length > 0);

    /// <summary>The text of a message box.</summary>
    public string Message => string.Join(" ", Controls
        .Where(c => c.Visible && c.Is("Static") && c.Text.Length > 0)
        .Select(c => c.Text.Replace("\r", " ").Replace("\n", " ").Trim()));

    public bool Has(int id) => Controls.Any(c => c.Id == id);

    /// <summary>A button by dialog id (Windows dialog) or by its text (WinForms form).</summary>
    public KvControl? Button(int id, string label) =>
        (IsStandard ? Buttons.FirstOrDefault(b => b.Id == id) : null)
        ?? Buttons.FirstOrDefault(b => b.Label.Equals(label, StringComparison.OrdinalIgnoreCase) || b.Label.StartsWith(label + "(", StringComparison.OrdinalIgnoreCase));

    /// <summary>
    /// Presses a button without waiting: one that opens the next dialog would not return until that closes. A Windows
    /// dialog takes WM_COMMAND and ignores BM_CLICK; a WinForms form of KV STUDIO is the other way round.
    /// </summary>
    public void Press(KvControl button)
    {
        if (IsStandard) KvNative.PostMessage(KvNative.GetParent(button.Handle), KvNative.WM_COMMAND, KvNative.MakeWParam(button.Id, KvNative.BN_CLICKED), button.Handle);
        else KvNative.PostMessage(button.Handle, KvNative.BM_CLICK, 0, 0);
    }

    /// <summary>Closes it without agreeing to anything: Cancel, No, or the only button of a message.</summary>
    public void Dismiss()
    {
        var button = Button(KvNative.IDCANCEL, "Cancel") ?? Button(KvNative.IDNO, "No") ?? Button(KvNative.IDOK, "OK");
        if (button is not null) Press(button);
        else KvNative.PostMessage(Handle, KvNative.WM_CLOSE, 0, 0);
    }
}
