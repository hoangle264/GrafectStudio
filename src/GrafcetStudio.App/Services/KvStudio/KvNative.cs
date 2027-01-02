using System.Runtime.InteropServices;
using System.Text;

namespace GrafcetStudio.App.Services.KvStudio;

/// <summary>Win32 calls used on the windows of KV STUDIO.</summary>
internal static class KvNative
{
    public const uint WM_SETTEXT = 0x000C, WM_GETTEXT = 0x000D, WM_GETTEXTLENGTH = 0x000E, WM_CLOSE = 0x0010;
    public const uint WM_KEYDOWN = 0x0100, WM_KEYUP = 0x0101, WM_COMMAND = 0x0111, WM_USER = 0x0400;
    /// <summary>SHBrowseForFolder: select a folder by path (lParam: the path, in the dialog's process).</summary>
    public const uint BFFM_SETSELECTIONW = WM_USER + 103;
    public const uint BM_CLICK = 0x00F5, CB_GETCOUNT = 0x0146, CB_GETCURSEL = 0x0147, CB_GETLBTEXT = 0x0148, CB_GETLBTEXTLEN = 0x0149, CB_SETCURSEL = 0x014E;
    public const int BN_CLICKED = 0, CBN_SELCHANGE = 1, IDOK = 1, IDCANCEL = 2, IDYES = 6, IDNO = 7;
    private const uint AbortIfHung = 0x0002;

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, EnumWindowsProc callback, IntPtr lParam);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int command);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool IsChild(IntPtr parent, IntPtr hWnd);
    [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint thread, ref GuiThreadInfo info);
    [DllImport("user32.dll", SetLastError = true)] private static extern uint SendInput(uint count, Input[] inputs, int size);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hWnd, StringBuilder name, int max);
    [DllImport("user32.dll", EntryPoint = "PostMessageW")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")]
    private static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam, uint flags, uint timeoutMs, out IntPtr result);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageTimeoutW")]
    private static extern IntPtr SendMessageTimeoutText(IntPtr hWnd, uint msg, IntPtr wParam, string lParam, uint flags, uint timeoutMs, out IntPtr result);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageTimeoutW")]
    private static extern IntPtr SendMessageTimeoutBuffer(IntPtr hWnd, uint msg, IntPtr wParam, StringBuilder lParam, uint flags, uint timeoutMs, out IntPtr result);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr OpenProcess(uint access, bool inherit, uint processId);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr VirtualAllocEx(IntPtr process, IntPtr address, UIntPtr size, uint type, uint protect);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool VirtualFreeEx(IntPtr process, IntPtr address, UIntPtr size, uint type);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool WriteProcessMemory(IntPtr process, IntPtr address, byte[] buffer, UIntPtr size, out UIntPtr written);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);

    [StructLayout(LayoutKind.Sequential)]
    private struct GuiThreadInfo
    {
        public int Size, Flags;
        public IntPtr Active, Focus, Capture, MenuOwner, MoveSize, Caret;
        public int Left, Top, Right, Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KeyInput { public ushort Key, Scan; public uint Flags, Time; public IntPtr Extra; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MouseInput { public int X, Y; public uint Data, Flags, Time; public IntPtr Extra; }

    // The union is as large as its largest member (the mouse one); SendInput refuses another size.
    [StructLayout(LayoutKind.Explicit)]
    private struct InputUnion { [FieldOffset(0)] public KeyInput Key; [FieldOffset(0)] public MouseInput Mouse; }

    [StructLayout(LayoutKind.Sequential)]
    private struct Input { public uint Type; public InputUnion Data; }

    public static IntPtr MakeWParam(int low, int high) => (high & 0xFFFF) << 16 | (low & 0xFFFF);

    public static string ClassName(IntPtr hWnd)
    {
        var name = new StringBuilder(256);
        GetClassName(hWnd, name, name.Capacity);
        return name.ToString();
    }

    /// <summary>SendMessage that gives up instead of hanging with KV STUDIO (null: no answer in time).</summary>
    public static IntPtr? Send(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam, uint timeoutMs = 3000)
        => SendMessageTimeout(hWnd, msg, wParam, lParam, AbortIfHung, timeoutMs, out var result) == IntPtr.Zero ? null : result;

    /// <summary>The text of a window or control, also one of another process.</summary>
    public static string Text(IntPtr hWnd)
    {
        var length = (int)(Send(hWnd, WM_GETTEXTLENGTH, 0, 0) ?? 0);
        if (length <= 0) return string.Empty;
        var text = new StringBuilder(length + 1);
        return SendMessageTimeoutBuffer(hWnd, WM_GETTEXT, text.Capacity, text, AbortIfHung, 10000, out _) == IntPtr.Zero ? string.Empty : text.ToString();
    }

    public static bool SetText(IntPtr hWnd, string text)
        => SendMessageTimeoutText(hWnd, WM_SETTEXT, 0, text, AbortIfHung, 30000, out _) != IntPtr.Zero;

    /// <summary>Visible top-level windows of a process.</summary>
    public static List<IntPtr> TopWindows(int processId)
    {
        var found = new List<IntPtr>();
        EnumWindows((hWnd, _) =>
        {
            GetWindowThreadProcessId(hWnd, out var owner);
            if (owner == processId && IsWindowVisible(hWnd)) found.Add(hWnd);
            return true;
        }, 0);
        return found;
    }

    public static List<IntPtr> Children(IntPtr parent)
    {
        var found = new List<IntPtr>();
        EnumChildWindows(parent, (hWnd, _) => { found.Add(hWnd); return true; }, 0);
        return found;
    }

    /// <summary>The control with the keyboard focus in the window's thread.</summary>
    public static IntPtr Focus(IntPtr window)
    {
        var info = new GuiThreadInfo { Size = Marshal.SizeOf<GuiThreadInfo>() };
        return GetGUIThreadInfo(GetWindowThreadProcessId(window, out _), ref info) ? info.Focus : IntPtr.Zero;
    }

    public static bool IsKeyDown(int key) => (GetAsyncKeyState(key) & 0x8000) != 0;

    /// <summary>Presses Ctrl+Shift+End in the window that has the focus of the desktop.</summary>
    public static bool PressSelectToEnd()
    {
        const ushort control = 0x11, shift = 0x10, end = 0x23;
        const uint extended = 0x0001, up = 0x0002;
        Input Key(ushort key, uint flags) => new() { Type = 1, Data = new InputUnion { Key = new KeyInput { Key = key, Flags = flags } } };
        // Without "extended" End is the one of the number pad, which Shift turns into something else.
        Input[] keys = [Key(control, 0), Key(shift, 0), Key(end, extended), Key(end, extended | up), Key(shift, up), Key(control, up)];
        return SendInput((uint)keys.Length, keys, Marshal.SizeOf<Input>()) == keys.Length;
    }

    /// <summary>The items of a combo box of another process; null when they cannot be read.</summary>
    public static List<string>? ComboItems(IntPtr combo)
    {
        var count = (int)(Send(combo, CB_GETCOUNT, 0, 0) ?? -1);
        if (count <= 0) return null;
        var items = new List<string>(count);
        for (var i = 0; i < count; i++)
        {
            var length = (int)(Send(combo, CB_GETLBTEXTLEN, i, 0) ?? -1);
            if (length < 0) return null;
            var text = new StringBuilder(length + 1);
            if (SendMessageTimeoutBuffer(combo, CB_GETLBTEXT, i, text, AbortIfHung, 3000, out var copied) == IntPtr.Zero || (int)copied < 0) return null;
            items.Add(text.ToString());
        }
        return items;
    }

    /// <summary>Sends a message whose lParam is a string: the string is written into the other process first.</summary>
    public static void SendRemoteString(IntPtr hWnd, uint msg, IntPtr wParam, string text)
    {
        GetWindowThreadProcessId(hWnd, out var owner);
        var process = OpenProcess(0x0008 | 0x0020, false, owner);
        if (process == IntPtr.Zero) throw new KvFailure("Windows không cho app điều khiển KV STUDIO. Nếu KV STUDIO chạy bằng quyền Administrator, hãy mở lại bằng quyền thường.");
        var bytes = Encoding.Unicode.GetBytes(text + "\0");
        var remote = VirtualAllocEx(process, 0, (UIntPtr)bytes.Length, 0x3000, 0x04);
        try
        {
            if (remote == IntPtr.Zero || !WriteProcessMemory(process, remote, bytes, (UIntPtr)bytes.Length, out _))
                throw new KvFailure($"Không gửi được đường dẫn sang KV STUDIO (lỗi {Marshal.GetLastWin32Error()}).");
            Send(hWnd, msg, wParam, remote, 10000);
        }
        finally
        {
            if (remote != IntPtr.Zero) VirtualFreeEx(process, remote, UIntPtr.Zero, 0x8000);
            CloseHandle(process);
        }
    }
}
