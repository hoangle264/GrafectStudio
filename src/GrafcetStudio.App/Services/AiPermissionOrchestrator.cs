using GrafcetStudio.App.Events;
using GrafcetStudio.App.Services.Ai;
using Prism.Events;

namespace GrafcetStudio.App.Services;

/// <summary>Answers the AI_PERMISSIONS bridge message: reads, grants and revokes the per-project data scopes the user allowed.</summary>
public class AiPermissionOrchestrator
{
    private readonly IEventAggregator _events;
    private readonly IWebViewBridgeService _bridge;
    private readonly AiPermissionStore _permissions;

    public AiPermissionOrchestrator(IEventAggregator events, IWebViewBridgeService bridge, AiPermissionStore permissions)
    {
        _events = events;
        _bridge = bridge;
        _permissions = permissions;
    }

    public void Init()
    {
        _events.GetEvent<AiPermissionsRequestedEvent>().Subscribe(async payload => await HandleAsync(payload));
    }

    private async Task HandleAsync(AiPermissionsPayload payload)
    {
        string? error = null;
        IReadOnlyList<string> scopes = Array.Empty<string>();
        try
        {
            switch (payload.Action)
            {
                case "grant":
                    scopes = _permissions.Grant(payload.ProjectId, payload.Scopes.Split(',', StringSplitOptions.RemoveEmptyEntries));
                    break;
                case "revoke":
                    _permissions.Revoke(payload.ProjectId);
                    break;
                case "get":
                    scopes = _permissions.Get(payload.ProjectId);
                    break;
                default:
                    error = "Unknown AI permissions action.";
                    break;
            }
        }
        catch (Exception ex)
        {
            error = "Could not update AI permissions: " + ex.Message;
        }

        await _bridge.SendAiGrantsAsync(payload.ProjectId, scopes, error);
    }
}
