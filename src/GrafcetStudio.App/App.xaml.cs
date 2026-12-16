using GrafcetStudio.App.DeviceLibrary;
using GrafcetStudio.App.Generators;
using GrafcetStudio.App.Generators.Siemens;
using GrafcetStudio.App.Services.Ai;
using GrafcetStudio.App.Services.Mcp;
using GrafcetStudio.App.Services.Siemens;
using GrafcetStudio.App.Services;
using GrafcetStudio.CodeGen.Template;
using GrafcetStudio.Domain.Resolution;
using HandlebarsDotNet;
using Prism.DryIoc;
using Prism.Ioc;
using System;
using System.Windows;

namespace GrafcetStudio.App;

public partial class App : PrismApplication
{
    protected override void OnExit(ExitEventArgs e)
    {
        Container.Resolve<McpOrchestrator>().StopAsync().Wait(TimeSpan.FromSeconds(2));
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

        Container.Resolve<CodeGenerationOrchestrator>().Init();
        Container.Resolve<FileIOOrchestrator>().Init();
        Container.Resolve<DeviceLibraryOrchestrator>().Init();
        Container.Resolve<SiemensTiaPushOrchestrator>().Init();
        Container.Resolve<AiPermissionOrchestrator>().Init();
        var mcp = Container.Resolve<McpOrchestrator>();
        mcp.Init();
        _ = mcp.StartFromConfigAsync();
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
