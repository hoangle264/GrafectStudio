using GrafcetStudio.App.Events;
using GrafcetStudio.App.Workbook;
using Prism.Events;
using System;
using System.Diagnostics;
using System.IO;

namespace GrafcetStudio.App.Services;

public class FileIOOrchestrator
{
    private static readonly System.Text.Json.JsonSerializerOptions PreviewJsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() }
    };

    private readonly IEventAggregator _events;
    private readonly IFileService _files;
    private readonly IWebViewBridgeService _bridge;
    private readonly ConfigService _config;
    private readonly VariableWorkbookWatcher _workbookWatcher;

    public FileIOOrchestrator(IEventAggregator events, IFileService files, IWebViewBridgeService bridge, ConfigService config)
    {
        _events = events;
        _files = files;
        _bridge = bridge;
        _config = config;
        _workbookWatcher = new VariableWorkbookWatcher(OnWatchedWorkbookChanged);
    }

    public void Init()
    {
        _events.GetEvent<ExportCodeRequestedEvent>().Subscribe(OnExportRequested);
        _events.GetEvent<BrowseCodegenPathRequestedEvent>().Subscribe(OnBrowseCodegenPathRequested);
        _events.GetEvent<ReadTemplateFileRequestedEvent>().Subscribe(OnReadTemplateFileRequested);
        _events.GetEvent<ListTemplateVariablesRequestedEvent>().Subscribe(OnListTemplateVariablesRequested);
        _events.GetEvent<PreviewTemplateRequestedEvent>().Subscribe(OnPreviewTemplateRequested);
        _events.GetEvent<SetTemplateRootRequestedEvent>().Subscribe(OnSetTemplateRootRequested);
        _events.GetEvent<ListTemplateFilesRequestedEvent>().Subscribe(OnListTemplateFilesRequested);
        _events.GetEvent<ValidateTemplateRequestedEvent>().Subscribe(OnValidateTemplateRequested);
        _events.GetEvent<CreateOutputTemplateRequestedEvent>().Subscribe(OnCreateOutputTemplateRequested);
        _events.GetEvent<WriteTemplateFileRequestedEvent>().Subscribe(OnWriteTemplateFileRequested);
        _events.GetEvent<ReadVariableWorkbookRequestedEvent>().Subscribe(OnReadVariableWorkbookRequested);
        _events.GetEvent<ExportVariableWorkbookRequestedEvent>().Subscribe(OnExportVariableWorkbookRequested);
        _events.GetEvent<VariableWorkbookFileRequestedEvent>().Subscribe(OnVariableWorkbookFileRequested);
        _events.GetEvent<ReadFlowRelationsRequestedEvent>().Subscribe(OnReadFlowRelationsRequested);
        _events.GetEvent<CheckFlowRelationsRequestedEvent>().Subscribe(OnCheckFlowRelationsRequested);
        _events.GetEvent<SaveFlowRelationsRequestedEvent>().Subscribe(OnSaveFlowRelationsRequested);
    }

    private async void OnExportVariableWorkbookRequested(ExportVariableWorkbookPayload payload)
    {
        var path = payload.Path ?? string.Empty;
        try
        {
            var model = VariableWorkbookMessage.ParseModel(payload.WorkbookJson);
            if (path.Length == 0)
                path = await _files.PickVariableWorkbookSavePathAsync(VariableWorkbookWriter.SuggestedFileName(model.Meta.ProjectName)) ?? string.Empty;
            if (path.Length == 0)
            {
                await _bridge.SendVariableWorkbookExportAsync(VariableWorkbookMessage.ExportCancelled(payload.RequestId));
                return;
            }

            var stamped = VariableWorkbookWriter.Stamp(model, Environment.UserName, DateTime.Now);
            // Our own write is not an edit made in Excel.
            if (_workbookWatcher.IsWatching(path)) _workbookWatcher.Suppress(TimeSpan.FromSeconds(3));
            // Read the written file back so the user learns right away what Sync will warn about.
            var (check, hash, backupPath) = await System.Threading.Tasks.Task.Run(() =>
            {
                var backup = VariableWorkbookFile.Backup(path, DateTime.Now) ?? string.Empty;
                VariableWorkbookWriter.Write(stamped, path);
                var (result, written) = VariableWorkbookFile.ReadWithHash(path);
                return (result, written, backup);
            });
            await _bridge.SendVariableWorkbookExportAsync(VariableWorkbookMessage.Exported(payload.RequestId, path, check, hash, backupPath));
        }
        catch (Exception ex)
        {
            await _bridge.SendVariableWorkbookExportAsync(VariableWorkbookMessage.ExportFailed(payload.RequestId, path, ex.Message));
        }
    }

    private async void OnReadVariableWorkbookRequested(ReadVariableWorkbookPayload payload)
    {
        var path = payload.Path;
        try
        {
            if (string.IsNullOrWhiteSpace(path))
            {
                path = await _files.BrowseVariableWorkbookAsync() ?? string.Empty;
                if (path.Length == 0)
                {
                    await _bridge.SendVariableWorkbookAsync(VariableWorkbookMessage.Cancelled(payload.RequestId));
                    return;
                }
            }

            var (result, hash) = await System.Threading.Tasks.Task.Run(() => VariableWorkbookFile.ReadWithHash(path));
            await _bridge.SendVariableWorkbookAsync(VariableWorkbookMessage.Read(payload.RequestId, path, result, hash));
        }
        catch (Exception ex)
        {
            await _bridge.SendVariableWorkbookAsync(VariableWorkbookMessage.Failed(payload.RequestId, path, ex.Message));
        }
    }

    private async void OnReadFlowRelationsRequested(ReadVariableWorkbookPayload payload)
    {
        var path = payload.Path;
        try
        {
            if (string.IsNullOrWhiteSpace(path))
            {
                path = await _files.BrowseVariableWorkbookAsync() ?? string.Empty;
                if (path.Length == 0)
                {
                    await _bridge.SendFlowRelationsAsync(FlowRelationsMessage.Cancelled(payload.RequestId));
                    return;
                }
            }

            var result = await System.Threading.Tasks.Task.Run(() => FlowRelationsReader.Read(path));
            await _bridge.SendFlowRelationsAsync(FlowRelationsMessage.Read(payload.RequestId, path, result));
        }
        catch (Exception ex)
        {
            await _bridge.SendFlowRelationsAsync(FlowRelationsMessage.Read(payload.RequestId, path, FlowRelationsReader.Failed(ex.Message)));
        }
    }

    /// <summary>Checks rows edited in the app against the workbook's variables; nothing is written.</summary>
    private async void OnCheckFlowRelationsRequested(FlowRelationsEditPayload payload)
    {
        try
        {
            var result = await System.Threading.Tasks.Task.Run(() =>
                FlowRelationsReader.Check(FlowRelationsMessage.ParseSheets(payload.SheetsJson), FlowRelationsReader.ReadVariables(payload.Path))
                    with { Hash = payload.Hash });
            await _bridge.SendFlowRelationsAsync(FlowRelationsMessage.Read(payload.RequestId, payload.Path, result, "check"));
        }
        catch (Exception ex)
        {
            await _bridge.SendFlowRelationsAsync(FlowRelationsMessage.Read(payload.RequestId, payload.Path, FlowRelationsReader.Failed(ex.Message), "check"));
        }
    }

    /// <summary>Writes rows edited in the app into the workbook (after a backup), then reads the file back.</summary>
    private async void OnSaveFlowRelationsRequested(FlowRelationsEditPayload payload)
    {
        try
        {
            var (result, backupPath) = await System.Threading.Tasks.Task.Run(() =>
            {
                var backup = FlowRelationsWriter.Save(payload.Path, FlowRelationsMessage.ParseSheets(payload.SheetsJson), payload.Hash, DateTime.Now);
                return (FlowRelationsReader.Read(payload.Path), backup);
            });
            await _bridge.SendFlowRelationsAsync(FlowRelationsMessage.Read(payload.RequestId, payload.Path, result, "save", backupPath: backupPath));
        }
        catch (FlowRelationsSaveException ex)
        {
            await _bridge.SendFlowRelationsAsync(FlowRelationsMessage.SaveFailed(payload.RequestId, payload.Path, ex.Message));
        }
        catch (Exception ex)
        {
            await _bridge.SendFlowRelationsAsync(FlowRelationsMessage.SaveFailed(payload.RequestId, payload.Path, "Saving failed: " + ex.Message));
        }
    }

    private async void OnVariableWorkbookFileRequested(VariableWorkbookFilePayload payload)
    {
        var path = payload.Path ?? string.Empty;
        try
        {
            switch (payload.Action)
            {
                case "check":
                    {
                        var status = await System.Threading.Tasks.Task.Run(() => VariableWorkbookFile.Status(path));
                        await _bridge.SendVariableWorkbookFileAsync(VariableWorkbookMessage.File("status", payload.RequestId, path, status));
                        break;
                    }
                case "open":
                    if (!File.Exists(path)) throw new FileNotFoundException("The workbook was not found.", path);
                    Process.Start(new ProcessStartInfo(path) { UseShellExecute = true });
                    break;
                case "watch":
                    _workbookWatcher.Watch(path);
                    break;
                case "backup":
                    {
                        var backupPath = await System.Threading.Tasks.Task.Run(() => VariableWorkbookFile.Backup(path, DateTime.Now)) ?? string.Empty;
                        await _bridge.SendVariableWorkbookFileAsync(VariableWorkbookMessage.File("backup", payload.RequestId, path, backupPath: backupPath));
                        break;
                    }
                case "addFlowStepMembers":
                    {
                        var backupPath = await System.Threading.Tasks.Task.Run(() => FlowRelationsWriter.AddFlowStepMembers(path, payload.Hash ?? string.Empty, DateTime.Now));
                        var status = await System.Threading.Tasks.Task.Run(() => VariableWorkbookFile.Status(path));
                        await _bridge.SendVariableWorkbookFileAsync(VariableWorkbookMessage.File("flowStepMembers", payload.RequestId, path, status, backupPath));
                        break;
                    }
                case "addFlows":
                    {
                        var rows = FlowRelationsMessage.ParseRows(payload.FlowsJson);
                        var backupPath = await System.Threading.Tasks.Task.Run(() => FlowRelationsWriter.AddFlows(path, rows, payload.Hash ?? string.Empty, DateTime.Now));
                        var status = await System.Threading.Tasks.Task.Run(() => VariableWorkbookFile.Status(path));
                        await _bridge.SendVariableWorkbookFileAsync(VariableWorkbookMessage.File("flowsAdded", payload.RequestId, path, status, backupPath));
                        break;
                    }
                case "addStructSheets":
                    {
                        var structs = payload.Structs;
                        var backupPath = await System.Threading.Tasks.Task.Run(() => VariableWorkbookWriter.AddStructSheets(path, structs, payload.Hash ?? string.Empty, DateTime.Now));
                        var status = await System.Threading.Tasks.Task.Run(() => VariableWorkbookFile.Status(path));
                        await _bridge.SendVariableWorkbookFileAsync(VariableWorkbookMessage.File("structSheetsAdded", payload.RequestId, path, status, backupPath));
                        break;
                    }
                case "addPoints":
                    {
                        var points = VariableWorkbookWriter.ParsePoints(payload.PointsJson);
                        var backupPath = await System.Threading.Tasks.Task.Run(() => VariableWorkbookWriter.AddPoints(path, points, payload.Hash ?? string.Empty, DateTime.Now));
                        var status = await System.Threading.Tasks.Task.Run(() => VariableWorkbookFile.Status(path));
                        await _bridge.SendVariableWorkbookFileAsync(VariableWorkbookMessage.File("pointsAdded", payload.RequestId, path, status, backupPath));
                        break;
                    }
                case "addConstants":
                    {
                        var names = VariableWorkbookWriter.ParseConstantNames(payload.ConstantsJson);
                        var (backupPath, added) = await System.Threading.Tasks.Task.Run(() => VariableWorkbookWriter.AddConstants(path, names, payload.Hash ?? string.Empty, DateTime.Now));
                        var status = await System.Threading.Tasks.Task.Run(() => VariableWorkbookFile.Status(path));
                        await _bridge.SendVariableWorkbookFileAsync(VariableWorkbookMessage.File("constantsAdded", payload.RequestId, path, status, backupPath, names: added));
                        break;
                    }
                default:
                    throw new InvalidOperationException($"Unknown workbook file action \"{payload.Action}\".");
            }
        }
        catch (Exception ex)
        {
            await _bridge.SendVariableWorkbookFileAsync(VariableWorkbookMessage.File("error", payload.RequestId, path, error: ex.Message));
        }
    }

    /// <summary>Runs on a thread-pool thread; the bridge must be called on the UI thread.</summary>
    private void OnWatchedWorkbookChanged(string path)
    {
        var status = VariableWorkbookFile.Status(path);
        System.Windows.Application.Current?.Dispatcher.InvokeAsync(async () =>
        {
            try
            {
                await _bridge.SendVariableWorkbookFileAsync(VariableWorkbookMessage.File("changed", string.Empty, path, status));
            }
            catch (InvalidOperationException)
            {
                // WebView not ready (app closing); nothing to tell.
            }
        });
    }

    private async void OnExportRequested(ExportCodePayload payload)
    {
        try
        {
            await _files.ExportCodeAsync(payload.Files, payload.Platform);
        }
        catch (Exception ex)
        {
            await _bridge.SendErrorAsync("fileIO", ex.Message);
        }
    }

    private async void OnBrowseCodegenPathRequested(BrowseCodegenPathPayload payload)
    {
        try
        {
            var target = string.Equals(payload.Target, "deviceLibrary", StringComparison.OrdinalIgnoreCase)
                ? "deviceLibrary"
                : string.Equals(payload.Target, "outputRoot", StringComparison.OrdinalIgnoreCase)
                    ? "outputRoot"
                    : "templateRoot";
            var path = target switch
            {
                "deviceLibrary" => await _files.BrowseDeviceLibraryPathAsync(),
                "outputRoot" => await _files.BrowseOutputRootPathAsync(),
                _ => await _files.BrowseTemplateRootPathAsync()
            };

            if (!string.IsNullOrWhiteSpace(path))
            {
                await _bridge.SendCodegenPathAsync(target, path);
            }
        }
        catch (Exception ex)
        {
            await _bridge.SendErrorAsync("fileIO", ex.Message);
        }
    }

    private async void OnReadTemplateFileRequested(ReadTemplateFilePayload payload)
    {
        try
        {
            var content = await _files.ReadTemplateFileAsync(payload.RootPath, payload.RelativePath);
            await _bridge.SendTemplateFileAsync(payload.RequestId, payload.RelativePath, content);
        }
        catch (Exception ex)
        {
            await _bridge.SendTemplateFileErrorAsync(payload.RequestId, payload.RelativePath, ex.Message);
        }
    }

    private async void OnListTemplateVariablesRequested(PreviewTemplatePayload payload)
    {
        try
        {
            var codegen = System.Text.Json.JsonSerializer.Deserialize<GrafcetStudio.Domain.Models.CodegenPayload>(payload.RawJson, PreviewJsonOptions)
                          ?? throw new InvalidOperationException("Invalid codegen payload.");
            var (tree, error) = await System.Threading.Tasks.Task.Run<(GrafcetStudio.CodeGen.Template.TemplateVariableNode? Tree, string? Error)>(() =>
            {
                try
                {
                    return (GrafcetStudio.CodeGen.Template.TemplateVariableCatalog.Build(payload.RelativePath, codegen), null);
                }
                catch (Exception ex)
                {
                    return (null, ex.Message);
                }
            });
            if (tree is null)
            {
                await _bridge.SendTemplateFileErrorAsync(payload.RequestId, payload.RelativePath, error ?? "Cannot list variables.");
                return;
            }

            await _bridge.SendTemplateVariablesAsync(payload.RequestId, tree);
        }
        catch (Exception ex)
        {
            await _bridge.SendTemplateFileErrorAsync(payload.RequestId, payload.RelativePath, ex.Message);
        }
    }

    private async void OnPreviewTemplateRequested(PreviewTemplatePayload payload)
    {
        try
        {
            var codegen = System.Text.Json.JsonSerializer.Deserialize<GrafcetStudio.Domain.Models.CodegenPayload>(payload.RawJson, PreviewJsonOptions)
                          ?? throw new InvalidOperationException("Invalid codegen payload.");
            var editedPath = FileService.ResolveTemplatePath(payload.RootPath, payload.RelativePath);
            // Errors are caught inside the lambda: half-typed templates are expected while editing and
            // must not surface as unhandled exceptions on the worker thread.
            var (preview, error) = await System.Threading.Tasks.Task.Run<(GrafcetStudio.CodeGen.Template.TemplatePreviewResult? Preview, string? Error)>(() =>
            {
                var syntaxError = GrafcetStudio.CodeGen.Template.TemplateSyntaxChecker.Check(payload.Content);
                if (syntaxError is not null) return (null, "Handlebars: " + syntaxError);
                try
                {
                    return (GrafcetStudio.CodeGen.Template.TemplatePreviewService.Render(payload.RootPath.Trim(), editedPath, payload.Content, codegen), null);
                }
                catch (Exception ex)
                {
                    return (null, ex.Message);
                }
            });
            if (preview is null)
            {
                await _bridge.SendTemplateFileErrorAsync(payload.RequestId, payload.RelativePath, error ?? "Preview failed.");
                return;
            }

            await _bridge.SendTemplatePreviewAsync(payload.RequestId, preview);
        }
        catch (Exception ex)
        {
            await _bridge.SendTemplateFileErrorAsync(payload.RequestId, payload.RelativePath, ex.Message);
        }
    }

    private async void OnSetTemplateRootRequested(SetTemplateRootPayload payload)
    {
        try
        {
            await _config.SaveTemplateRootAsync(payload.Path);
        }
        catch (Exception ex)
        {
            await _bridge.SendErrorAsync("fileIO", ex.Message);
        }
    }

    private async void OnListTemplateFilesRequested(ListTemplateFilesPayload payload)
    {
        try
        {
            var files = GrafcetStudio.CodeGen.Template.TemplateCatalog.List(payload.RootPath);
            await _bridge.SendTemplateListAsync(payload.RequestId, files);
        }
        catch (Exception ex)
        {
            await _bridge.SendTemplateFileErrorAsync(payload.RequestId, string.Empty, ex.Message);
        }
    }

    private async void OnValidateTemplateRequested(ValidateTemplatePayload payload)
    {
        try
        {
            var error = GrafcetStudio.CodeGen.Template.TemplateSyntaxChecker.Check(payload.Content);
            await _bridge.SendTemplateValidationAsync(payload.RequestId, error);
        }
        catch (Exception ex)
        {
            await _bridge.SendTemplateFileErrorAsync(payload.RequestId, string.Empty, ex.Message);
        }
    }

    private async void OnCreateOutputTemplateRequested(CreateOutputTemplatePayload payload)
    {
        try
        {
            var relativePath = GrafcetStudio.CodeGen.Template.TemplateCatalog.CreateProjectFile(payload.RootPath, payload.Name);
            await _bridge.SendTemplateFileAsync(payload.RequestId, relativePath, string.Empty);
        }
        catch (Exception ex)
        {
            await _bridge.SendTemplateFileErrorAsync(payload.RequestId, string.Empty, ex.Message);
        }
    }

    private async void OnWriteTemplateFileRequested(WriteTemplateFilePayload payload)
    {
        try
        {
            await _files.WriteTemplateFileAsync(payload.RootPath, payload.RelativePath, payload.Content);
            await _bridge.SendTemplateFileAsync(payload.RequestId, payload.RelativePath, payload.Content);
        }
        catch (Exception ex)
        {
            await _bridge.SendTemplateFileErrorAsync(payload.RequestId, payload.RelativePath, ex.Message);
        }
    }
}
