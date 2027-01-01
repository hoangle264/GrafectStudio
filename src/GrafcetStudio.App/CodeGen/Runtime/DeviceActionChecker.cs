using System.IO;
using System.Text.Json;
using System.Text.RegularExpressions;
using GrafcetStudio.CodeGen.Runtime.Models;
using GrafcetStudio.Domain.Enums;
using GrafcetStudio.Domain.Models;

namespace GrafcetStudio.CodeGen.Runtime;

/// <summary>
/// Finds step actions that silently produce no device output: the device library file is missing or
/// unreadable, an action names a command its device type does not define (e.g. a typo like
/// "CY101.Cmd.CtrHome"), its type is not in the library (e.g. "A.M1" without a Flow device), or its
/// variable does not exist. The generator itself skips such actions without a trace.
/// A name without a dot ("MR100", a note) is left alone.
/// </summary>
public static class DeviceActionChecker
{
    private const int MaxListed = 10;

    // "A.M1", "CY101.Cmd.CtrlWork": a member of a variable, not a plain signal or a note.
    private static readonly Regex MemberPattern = new(@"^\s*[^\s.:=]+(\.[^\s.:=]+)+\s*$", RegexOptions.CultureInvariant);

    public static IList<string> Check(CodegenPayload payload)
    {
        var warnings = new List<string>();
        var variables = payload.Variables ?? new List<DeviceVariable>();
        var actions = (payload.Flows ?? new List<FlowInfo>())
            .SelectMany(flow => (flow.Steps ?? new List<Step>()).SelectMany(step => (step.Actions ?? new List<StepAction>())
                .Select(action => (Flow: flow, Step: step, Action: action, Device: FindDevice(action.Variable, variables)))))
            .ToList();
        // The Siemens LAD template writes every BOOL action itself, without the device library.
        var needsDevice = !string.Equals(payload.Platform, "siemens-lad", StringComparison.OrdinalIgnoreCase);
        if (needsDevice)
        {
            Report(warnings, actions.Where(item => item.Device is null && !item.Action.IsAssignment && MemberPattern.IsMatch(item.Action.Variable ?? string.Empty))
                    .Select(item => (item.Flow, item.Step, item.Action, item.Device, (DeviceCommand?)null)),
                "action(s) name a variable the project does not have and produce no output");
        }

        var deviceActions = actions.Where(item => item.Device is not null).ToList();
        if (deviceActions.Count == 0) return warnings;

        var library = LoadLibrary(payload.DeviceLibraryPath, warnings);
        if (library is null) return warnings;

        var resolved = deviceActions
            .Where(item => library.ById.ContainsKey(item.Device!.Value.Variable.Format ?? string.Empty))
            .Select(item =>
            {
                var entry = library.ById[item.Device!.Value.Variable.Format];
                var found = DeviceCommandResolver.TryResolveCommand(entry, item.Device.Value.CommandId, out var command);
                return (item.Flow, item.Step, item.Action, item.Device, Command: found ? command : null);
            })
            .ToList();

        if (needsDevice)
        {
            Report(warnings, deviceActions.Where(item => !library.ById.ContainsKey(item.Device!.Value.Variable.Format ?? string.Empty) && !item.Action.IsAssignment)
                    .Select(item => (item.Flow, item.Step, item.Action, item.Device, (DeviceCommand?)null)),
                "action(s) use a type that is not in the device library and produce no output");
        }
        // An assignment that matches no command is a plain assignment to a device member: no warning.
        Report(warnings, resolved.Where(item => item.Command is null && !item.Action.IsAssignment),
            "action(s) match no command in the device library and produce no output");
        Report(warnings, resolved.Where(item => item.Command is { IsValueCommand: true } && !item.Action.IsAssignment),
            "action(s) name a value command (valueSignal) without ':= value' and produce no output");
        Report(warnings, resolved.Where(item => item.Command is { IsValueCommand: false } && item.Action.IsAssignment),
            "assignment(s) name a command without valueSignal, so they are written as plain assignments and skip the device template");
        // A milestone is held ON for as long as its step is the current one: R would turn it ON, S would not keep it.
        Report(warnings, resolved.Where(item => item.Command is not null && !item.Action.IsAssignment
                && string.Equals(item.Device!.Value.Variable.Format, "Flow", StringComparison.OrdinalIgnoreCase)
                && item.Action.Qualifier is ActionQualifier.S or ActionQualifier.R or ActionQualifier.P or ActionQualifier.P0),
            "flow signal action(s) use S, R, P or P0, which is ignored: the signal is ON exactly while the step is the current one. Use N");
        return warnings;
    }

    private static void Report(
        List<string> warnings,
        IEnumerable<(FlowInfo Flow, Step Step, StepAction Action, (DeviceVariable Variable, string CommandId)? Device, DeviceCommand? Command)> items,
        string message)
    {
        var groups = items.GroupBy(item => item.Action.Variable, StringComparer.OrdinalIgnoreCase).ToList();
        if (groups.Count == 0) return;

        var listed = groups.Take(MaxListed).Select(group =>
        {
            var format = group.First().Device?.Variable.Format;
            var places = string.Join(", ", group.Select(item => $"{FlowName(item.Flow)}/S{item.Step.Number}").Distinct());
            return string.IsNullOrWhiteSpace(format) ? $"'{group.Key}' ({places})" : $"'{group.Key}' ({format}: {places})";
        });
        var more = groups.Count > MaxListed ? $" and {groups.Count - MaxListed} more" : string.Empty;
        warnings.Add($"{groups.Count} {message}: {string.Join("; ", listed)}{more}.");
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
            return GrafcetStudio.App.DeviceLibrary.DeviceLibraryFile.Read(path);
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
