using System;
using System.Threading.Tasks;
using GrafcetStudio.App.DeviceLibrary;
using GrafcetStudio.App.Events;
using Prism.Events;

namespace GrafcetStudio.App.Services;

/// <summary>Answers the Device Library editor's bridge messages (LOAD / VALIDATE / SAVE_DEVICE_LIBRARY).</summary>
public class DeviceLibraryOrchestrator
{
    private readonly IEventAggregator _events;
    private readonly IWebViewBridgeService _bridge;
    private readonly IDeviceLibraryService _library;

    public DeviceLibraryOrchestrator(IEventAggregator events, IWebViewBridgeService bridge, IDeviceLibraryService library)
    {
        _events = events;
        _bridge = bridge;
        _library = library;
    }

    public void Init()
    {
        _events.GetEvent<LoadDeviceLibraryRequestedEvent>().Subscribe(OnLoadRequested);
        _events.GetEvent<ValidateDeviceLibraryRequestedEvent>().Subscribe(OnValidateRequested);
        _events.GetEvent<SaveDeviceLibraryRequestedEvent>().Subscribe(OnSaveRequested);
    }

    private async void OnLoadRequested(DeviceLibraryRequestPayload payload)
    {
        try
        {
            var result = await Task.Run(() => _library.Load(payload.Path));
            await _bridge.SendDeviceLibraryAsync(DeviceLibraryMessage.Loaded(payload.RequestId, result));
        }
        catch (Exception ex)
        {
            await _bridge.SendDeviceLibraryAsync(DeviceLibraryMessage.LoadFailed(payload.RequestId, payload.Path, ex.Message));
        }
    }

    private async void OnValidateRequested(DeviceLibraryRequestPayload payload)
    {
        try
        {
            var issues = await Task.Run(() => _library.Validate(
                DeviceLibraryMessage.ParseLibrary(payload.LibraryJson),
                DeviceLibraryMessage.ParseStructSignals(payload.StructSignalsJson)));
            await _bridge.SendDeviceLibraryIssuesAsync(DeviceLibraryMessage.Issues(payload.RequestId, issues));
        }
        catch (Exception ex)
        {
            await _bridge.SendDeviceLibraryIssuesAsync(DeviceLibraryMessage.Issues(payload.RequestId, Array.Empty<DeviceLibraryIssue>(), ex.Message));
        }
    }

    private async void OnSaveRequested(DeviceLibraryRequestPayload payload)
    {
        try
        {
            var result = await Task.Run(() => _library.Save(
                payload.Path,
                DeviceLibraryMessage.ParseLibrary(payload.LibraryJson),
                payload.Hash,
                DeviceLibraryMessage.ParseStructSignals(payload.StructSignalsJson)));
            await _bridge.SendDeviceLibrarySavedAsync(DeviceLibraryMessage.Saved(payload.RequestId, result));
        }
        catch (Exception ex)
        {
            await _bridge.SendDeviceLibrarySavedAsync(DeviceLibraryMessage.SaveFailed(payload.RequestId, "Saving failed: " + ex.Message));
        }
    }
}
