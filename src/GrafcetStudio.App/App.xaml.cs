using GrafcetStudio.App.DeviceLibrary;
using GrafcetStudio.App.Generators;
using GrafcetStudio.App.Generators.Siemens;
using GrafcetStudio.App.Services.Ai;
using GrafcetStudio.App.Services.KvStudio;
using GrafcetStudio.App.Services.Mcp;
using GrafcetStudio.App.Services.PlcMonitor;
using GrafcetStudio.App.Services.Siemens;
using GrafcetStudio.App.Services;
using GrafcetStudio.CodeGen.Template;
using GrafcetStudio.Domain.Resolution;
using HandlebarsDotNet;
using Prism.DryIoc;
using Prism.Events;
using Prism.Ioc;
using System;
using System.IO;
using System.Windows;

namespace GrafcetStudio.App;

public partial class App : PrismApplication
{
    /// <summary>The first code of the app that runs: the splash is up while the rest is set up.</summary>
    public App() => StartupSplash.Show();

    protected override void OnExit(ExitEventArgs e)
    {
        Container.Resolve<McpOrchestrator>().StopAsync().Wait(TimeSpan.FromSeconds(2));
        Container.Resolve<PlcMonitorService>().StopAsync().Wait(TimeSpan.FromSeconds(2));
        base.OnExit(e);
    }

    protected override IContainerExtension CreateContainerExtension() => new DryIocContainerExtension();

    protected override Window CreateShell() => Container.Resolve<MainWindow>();

    protected override void RegisterTypes(IContainerRegistry containerRegistry)
    {
        containerRegistry.RegisterSingleton<IWebViewBridgeService, WebViewBridgeService>();
        containerRegistry.RegisterSingleton<IFileService, FileService>();
        RegisterSiemensTiaServices(containerRegistry);
        containerRegistry.RegisterSingleton<ISequenceResolver, SequenceResolver>();
        containerRegistry.RegisterSingleton<ICodeGenerator, SiemensLadDslGenerator>();
        containerRegistry.RegisterSingleton<KeyenceGenerator>();
        containerRegistry.RegisterSingleton<ISystemControlGenerator, SystemControlGenerator>();
        containerRegistry.RegisterSingleton<ICustomFileGenerator, CustomFileGenerator>();
        containerRegistry.RegisterSingleton<ICodeGenerator, MultiFileGenerator>();
        containerRegistry.RegisterSingleton<IMapIOGenerator, MapIOGenerator>();
        containerRegistry.RegisterSingleton<IErrorGenerator, ErrorGenerator>();
        containerRegistry.RegisterSingleton<IDeviceManagerGenerator, DeviceManagerGenerator>();
        containerRegistry.RegisterSingleton<ICodeGeneratorService, CodeGeneratorService>();
        containerRegistry.RegisterInstance<IHandlebars>(Handlebars.Create());
        containerRegistry.RegisterSingleton<TemplateManager>();
        containerRegistry.RegisterSingleton<ConfigService>();
        containerRegistry.RegisterSingleton<CodegenRunner>();
        containerRegistry.RegisterSingleton<CodeGenerationOrchestrator>();
        containerRegistry.RegisterSingleton<FileIOOrchestrator>();
        containerRegistry.RegisterSingleton<IDeviceLibraryService, DeviceLibraryService>();
        containerRegistry.RegisterSingleton<DeviceLibraryOrchestrator>();
        containerRegistry.RegisterSingleton<SiemensTiaPushOrchestrator>();
        containerRegistry.RegisterSingleton<AiPermissionStore>();
        containerRegistry.RegisterSingleton<AiPermissionOrchestrator>();
        containerRegistry.RegisterSingleton<McpOrchestrator>();
        RegisterPlcMonitor(containerRegistry);
        RegisterKvStudio(containerRegistry);

        Container.Resolve<CodeGenerationOrchestrator>().Init();
        Container.Resolve<FileIOOrchestrator>().Init();
        Container.Resolve<DeviceLibraryOrchestrator>().Init();
        Container.Resolve<SiemensTiaPushOrchestrator>().Init();
        Container.Resolve<AiPermissionOrchestrator>().Init();
        Container.Resolve<PlcMonitorService>().Init();
        Container.Resolve<KvLoadService>().Init();
        var mcp = Container.Resolve<McpOrchestrator>();
        mcp.Init();
        _ = mcp.StartFromConfigAsync();
    }

    /// <summary>PLC Monitor (docs/DESIGN_PLC_MONITOR.md): the app's OPC UA certificate and the PLCs the user trusted live in %APPDATA%\GrafcetStudio\pki.</summary>
    private void RegisterPlcMonitor(IContainerRegistry containerRegistry)
    {
        var pki = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "GrafcetStudio", "pki");
        var trust = new PlcTrustStore(Path.Combine(pki, "trusted-plcs.txt"));
        var bridge = Container.Resolve<IWebViewBridgeService>();
        // Values arrive on OPC UA threads; the page is only talked to from the UI thread.
        containerRegistry.RegisterInstance(new PlcMonitorService(
            Container.Resolve<IEventAggregator>(),
            json => bridge.SendPlcMonitorAsync(json),
            () => new OpcUaTagReader(pki, trust),
            trust,
            PlcMonitorService.PostTo(new System.Windows.Threading.DispatcherSynchronizationContext(Dispatcher)),
            PlcMonitorService.DefaultFlushInterval));
    }

    /// <summary>Loads generated modules into the project open in KV STUDIO (docs/DESIGN_KV_LOAD.md).</summary>
    private void RegisterKvStudio(IContainerRegistry containerRegistry)
    {
        var bridge = Container.Resolve<IWebViewBridgeService>();
        containerRegistry.RegisterInstance(new KvLoadService(
            Container.Resolve<IEventAggregator>(),
            json => bridge.SendKvStudioAsync(json),
            KvStudioSession.OpenProjects,
            new KvStudioLoader(KvStudioSession.Open, () => DateTime.Now, Path.Combine(Path.GetTempPath(), "GrafcetStudio", "kv")),
            PlcMonitorService.PostTo(new System.Windows.Threading.DispatcherSynchronizationContext(Dispatcher)),
            () => MainWindow?.Activate(),
            // Selected in its parent, so the older copies are in view too.
            folder => System.Diagnostics.Process.Start("explorer.exe", $"/select,\"{folder}\"")?.Dispose()));
    }

    private static void RegisterSiemensTiaServices(IContainerRegistry containerRegistry)
    {
        var mode = Environment.GetEnvironmentVariable(BridgeSiemensTiaProjectService.ImportModeEnvironmentVariable)?.Trim();
        if (string.Equals(mode, "bridge", StringComparison.OrdinalIgnoreCase) || string.IsNullOrWhiteSpace(mode))
        {
            containerRegistry.RegisterInstance<ISiemensTiaProjectService>(new BridgeSiemensTiaProjectService());
            return;
        }

        if (string.Equals(mode, "reflection", StringComparison.OrdinalIgnoreCase))
        {
            containerRegistry.RegisterInstance<ISiemensTiaProjectService>(new ReflectionSiemensTiaProjectService());
            return;
        }

        containerRegistry.RegisterSingleton<ISiemensTiaProjectService, UnavailableSiemensTiaProjectService>();
    }
}
