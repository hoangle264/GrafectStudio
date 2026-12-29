using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Threading;

namespace GrafcetStudio.App;

/// <summary>
/// The picture shown from the start of the process until the page inside the window has loaded (Assets/splash.png).
/// It is a small window of its own: WebView2 draws over anything XAML puts on top of it.
/// </summary>
public static class StartupSplash
{
    public const string Image = "Assets/splash.png";

    /// <summary>The page never reported back: the picture goes away all the same.</summary>
    private static readonly TimeSpan Longest = TimeSpan.FromSeconds(20);

    private static SplashScreen? _screen;
    private static IntPtr _handle;
    private static DispatcherTimer? _timeout;

    public static void Show()
    {
        try
        {
            _screen = new SplashScreen(Image);
            // Not topmost: it would cover the windows of other programs.
            _screen.Show(autoClose: false, topMost: false);
            _handle = FindHandle();
            _timeout = new DispatcherTimer(Longest, DispatcherPriority.Normal, (_, _) => Close(), Dispatcher.CurrentDispatcher);
            _timeout.Start();
        }
        catch (Exception ex)
        {
            // Only a picture: the app starts without it.
            System.Diagnostics.Debug.WriteLine($"[splash] {ex.Message}");
            _screen = null;
        }
    }

    /// <summary>Keeps the picture in front of the main window, and of that one only.</summary>
    public static void StayAbove(Window window)
    {
        if (_screen is null || _handle == IntPtr.Zero) return;
        SetWindowLongPtr(_handle, OwnerIndex, new WindowInteropHelper(window).Handle);
    }

    /// <summary>May be called again. Call it before any message box: the picture could hide it.</summary>
    public static void Close()
    {
        _timeout?.Stop();
        var screen = _screen;
        _screen = null;
        // No fade: SplashScreen makes itself the active window for that and takes the keyboard from the main window.
        screen?.Close(TimeSpan.Zero);
    }

    /// <summary>SplashScreen does not give its handle; on this thread there is only one window of its class.</summary>
    private static IntPtr FindHandle()
    {
        var found = IntPtr.Zero;
        EnumThreadWindows(GetCurrentThreadId(), (window, _) =>
        {
            var name = new StringBuilder(64);
            GetClassName(window, name, name.Capacity);
            if (name.ToString() != "SplashScreen") return true;
            found = window;
            return false;
        }, IntPtr.Zero);
        return found;
    }

    private const int OwnerIndex = -8;   // GWLP_HWNDPARENT: the owner of a top-level window

    private delegate bool EnumWindow(IntPtr window, IntPtr parameter);

    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] private static extern bool EnumThreadWindows(uint thread, EnumWindow callback, IntPtr parameter);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder name, int length);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] private static extern IntPtr SetWindowLongPtr(IntPtr window, int index, IntPtr value);
}
