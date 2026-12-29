using GrafcetStudio.App.Services;
using Microsoft.Web.WebView2.Core;
using Prism.Events;
using Prism.Ioc;
using System;
using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Input;
namespace GrafcetStudio.App;

public partial class MainWindow : Window
{
    private readonly WebMessageRouter _messageRouter;

    public MainWindow(IEventAggregator eventAggregator)
    {
        _messageRouter = new WebMessageRouter(eventAggregator);
        InitializeComponent();
        SourceInitialized += (_, _) => StartupSplash.StayAbove(this);
        Closing += (_, _) => StartupSplash.Close();
        Loaded += MainWindow_Loaded;
    }

    /// <summary>Prefers the folder shipped next to the exe (publish output), then the repo layout used in development.</summary>
    private static string? ResolveContentFolder(string name)
    {
        var baseDir = AppDomain.CurrentDomain.BaseDirectory;
        var shipped = Path.Combine(baseDir, name);
        if (Directory.Exists(shipped)) return shipped;
        var devPath = Path.GetFullPath(Path.Combine(baseDir, "..", "..", "..", "..", name));
        return Directory.Exists(devPath) ? devPath : null;
    }

    private async void MainWindow_Loaded(object sender, RoutedEventArgs e)
    {
        var baseDir = AppDomain.CurrentDomain.BaseDirectory;
        // A "portable.flag" file next to the exe keeps all WebView2 state inside the app folder.
        var userDataFolder = File.Exists(Path.Combine(baseDir, "portable.flag"))
            ? Path.Combine(baseDir, "data", "WebView2")
            : Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "GrafcetStudio", "WebView2");
        try
        {
            var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: userDataFolder);
            await webView.EnsureCoreWebView2Async(environment);
        }
        catch (Exception ex)
        {
            StartupSplash.Close();
            System.Windows.MessageBox.Show($"The page of the app cannot be shown: Microsoft Edge WebView2 did not start.\n{ex.Message}", "WebView2", MessageBoxButton.OK, MessageBoxImage.Error);
            Close();
            return;
        }
        var bridge = ((App)System.Windows.Application.Current).Container.Resolve<IWebViewBridgeService>();
        bridge.Init(webView);

        webView.CoreWebView2.WebMessageReceived += CoreWebView2_WebMessageReceived;
        var webPath = ResolveContentFolder("web");
        if (webPath == null)
        {
            StartupSplash.Close();
            var tried = string.Join(Environment.NewLine, Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "..", "..", "..", "web")));
            System.Windows.MessageBox.Show($"Required 'web' folder not found. Tried the following paths:\n{tried}", "Missing content", MessageBoxButton.OK, MessageBoxImage.Error);
            return;
        }
        webView.CoreWebView2.SetVirtualHostNameToFolderMapping("grafcet.local", webPath, CoreWebView2HostResourceAccessKind.Allow);

        var templatesPath = ResolveContentFolder("templates");
        if (templatesPath != null)
        {
            webView.CoreWebView2.SetVirtualHostNameToFolderMapping("templates.grafcet.local", templatesPath, CoreWebView2HostResourceAccessKind.Allow);
        }
        webView.CoreWebView2.NavigationCompleted += async (_, _) =>
        {
            // Also when the page could not be loaded: its error is then seen.
            StartupSplash.Close();
            AppConfig config;
            try
            {
                config = await ((App)System.Windows.Application.Current).Container.Resolve<ConfigService>().LoadAsync();
            }
            catch (InvalidOperationException ex)
            {
                System.Windows.MessageBox.Show(ex.Message, "Invalid config", MessageBoxButton.OK, MessageBoxImage.Error);
                return;
            }
            await bridge.SendSavedPathsAsync(config.DeviceLibraryPath, config.TemplatePath, config.OutputPath);
            await bridge.SendSiemensTiaPushResultAsync(new
            {
                kind = "config",
                config = new
                {
                    projectPath = config.SiemensTia.ProjectPath,
                    deviceName = config.SiemensTia.DeviceName,
                    plcName = config.SiemensTia.PlcName,
                    targetFolderPath = config.SiemensTia.TargetFolderPath,
                    overwriteMode = config.SiemensTia.OverwriteMode,
                    tiaVersion = config.SiemensTia.TiaVersion
                }
            });
        };
        webView.CoreWebView2.Navigate("https://grafcet.local/index.html");
    }

    private void TitleBar_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        if (e.ClickCount == 2)
        {
            WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;
            return;
        }
        DragMove();
    }

    private void MinimizeButton_Click(object sender, RoutedEventArgs e)
    {
        WindowState = WindowState.Minimized;
    }

    private void MaximizeButton_Click(object sender, RoutedEventArgs e)
    {
        WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;
    }

    private void CloseButton_Click(object sender, RoutedEventArgs e)
    {
        Close();
    }

    private void CoreWebView2_WebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
        => _messageRouter.Route(e.WebMessageAsJson);
}
