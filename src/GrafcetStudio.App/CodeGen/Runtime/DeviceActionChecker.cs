using System.IO;
using System.Text.Json;
using GrafcetStudio.CodeGen.Runtime.Models;
using GrafcetStudio.Domain.Models;

namespace GrafcetStudio.CodeGen.Runtime;

/// <summary>
/// Finds step actions that silently produce no device output: the device library file is missing or
/// unreadable, or an action names a command its device type does not define (e.g. a typo like
/// "CY101.Cmd.CtrHome"). The generator itself skips such actions without a trace.
/// </summary>
public static class DeviceActionChecker
{
    private const int MaxListed = 10;

    public static IList<string> Check(CodegenPayload payload)
    {
        var warnings = new List<string>();
        var variables = payload.Variables ?? new List<DeviceVariable>();
        var deviceActions = (payload.Flows ?? new List<FlowInfo>())
            .SelectMany(flow => (flow.Steps ?? new List<Step>()).SelectMany(step => (step.Actions ?? new List<StepAction>())
                .Select(action => (Flow: flow, Step: step, Action: action, Device: FindDevice(action.Variable, variables)))))
            .Where(item => item.Device is not null)
            .ToList();
        if (deviceActions.Count == 0) return warnings;

        var library = LoadLibrary(payload.DeviceLibraryPath, warnings);
        if (library is null) return warnings;

        var unmatched = deviceActions
            .Where(item => library.ById.TryGetValue(item.Device!.Value.Variable.Format, out var entry)
                           && !DeviceCommandResolver.TryResolveCommand(entry, item.Device.Value.CommandId, out _))
            .GroupBy(item => item.Action.Variable, StringComparer.OrdinalIgnoreCase)
            .ToList();
        if (unmatched.Count == 0) return warnings;

        var listed = unmatched.Take(MaxListed).Select(group =>
        {
            var format = group.First().Device!.Value.Variable.Format;
            var places = string.Join(", ", group.Select(item => $"{FlowName(item.Flow)}/S{item.Step.Number}").Distinct());
            return $"'{group.Key}' ({format}: {places})";
        });
        var more = unmatched.Count > MaxListed ? $" and {unmatched.Count - MaxListed} more" : string.Empty;
        warnings.Add($"{unmatched.Count} action(s) match no command in the device library and produce no output: {string.Join("; ", listed)}{more}.");
        return warnings;
    }

    private static (DeviceVariable Variable, string CommandId)? FindDevice(string? actionVariable, IList<DeviceVariable> variables)
    {
        var text = actionVariable ?? string.Empty;
        var separator = text.IndexOf('.');
        if (separator <= 0 || separator == text.Length - 1) return null;
        var label = text[..separator];
        var variable = variables.FirstOrDefault(v => string.Equals(v.Label, label, StringComparison.OrdinalIgnoreCase));
        return variable is null ? null : (variable, text[(separator + 1)..]);
    }

    private static DeviceLibraryRoot? LoadLibrary(string? path, IList<string> warnings)
    {
        if (string.IsNullOrWhiteSpace(path))
        {
            warnings.Add("Device library path is not set, so device actions produce no output.");
            return null;
        }
        if (!File.Exists(path))
        {
            warnings.Add($"Device library not found: '{path}', so device actions produce no output.");
            return null;
        }
        try
        {
            return JsonSerializer.Deserialize<DeviceLibraryRoot>(File.ReadAllText(path)) ?? new DeviceLibraryRoot();
        }
        catch (JsonException ex)
        {
            warnings.Add($"Device library '{path}' is not valid JSON ({ex.Message}).");
            return null;
        }
    }

    private static string FlowName(FlowInfo flow)
        => !string.IsNullOrWhiteSpace(flow.Name) ? flow.Name! : flow.Diagram?.Name ?? flow.Id ?? "?";
}
