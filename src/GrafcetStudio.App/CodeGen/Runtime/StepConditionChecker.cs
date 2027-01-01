using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using GrafcetStudio.CodeGen.Models;
using GrafcetStudio.CodeGen.Runtime.Models;
using GrafcetStudio.Domain.Enums;
using GrafcetStudio.Domain.Models;

namespace GrafcetStudio.CodeGen.Runtime;

/// <summary>
/// Finds the steps with nothing to wait for: no action with a complete signal in the device library, no D action and an
/// empty condition on the way out. Their rung holds only the step's Done bit, so the flow runs straight through them.
/// The last step counts too: its condition is what ends the cycle. TRUE as the condition says it is meant that way.
/// A macro step waits for the flow it calls and is left out.
/// </summary>
public static class StepConditionChecker
{
    private const int MaxListed = 30;

    public static IList<string> Check(CodegenPayload payload)
    {
        var library = ReadLibrary(payload.DeviceLibraryPath);
        var places = (payload.Flows ?? new List<FlowInfo>())
            .SelectMany(flow => (flow.Steps ?? new List<Step>())
                .Where(step => !string.Equals(step.Kind, "macro", StringComparison.OrdinalIgnoreCase))
                .Where(step => HasOpenWayOut(flow, step) && !HasDelay(step) && !HasComplete(step, payload.Variables, library))
                .OrderBy(step => step.Number)
                .Select(step => Place(flow, step)))
            .ToList();
        if (places.Count == 0) return new List<string>();

        var more = places.Count > MaxListed ? $" and {places.Count - MaxListed} more" : string.Empty;
        return new List<string>
        {
            $"{places.Count} step(s) have no Complete signal, no D action and no condition after them, so the flow does not wait there " +
            $"(type a condition in the transition below, or TRUE in capitals when that is meant): {string.Join("; ", places.Take(MaxListed))}{more}."
        };
    }

    /// <summary>No transition out, or one of them without a condition.</summary>
    private static bool HasOpenWayOut(FlowInfo flow, Step step)
    {
        var ways = (flow.Transitions ?? new List<Transition>()).Where(transition => transition.FromStepIds?.Contains(step.Id) == true).ToList();
        return ways.Count == 0 || ways.Any(transition => string.IsNullOrWhiteSpace(transition.Condition));
    }

    private static bool HasDelay(Step step) => step.Actions.Any(action => action.Qualifier == ActionQualifier.D);

    private static bool HasComplete(Step step, IList<DeviceVariable> variables, DeviceLibraryRoot library)
        => step.Actions.Any(action => !string.IsNullOrWhiteSpace(action.Complete?.Address)
            || DeviceCommandResolver.Resolve(action, step.ExecAddress ?? string.Empty, variables, library)?
                .FeedbackSignals.Any(signal => !string.IsNullOrWhiteSpace(signal.PhysicalAddress)) == true);

    /// <summary>A missing or unreadable library is reported by <see cref="DeviceActionChecker"/>; no action has a complete signal then.</summary>
    private static DeviceLibraryRoot ReadLibrary(string? path)
    {
        if (string.IsNullOrWhiteSpace(path) || !File.Exists(path)) return new DeviceLibraryRoot();
        try
        {
            return GrafcetStudio.App.DeviceLibrary.DeviceLibraryFile.Read(path);
        }
        catch (JsonException)
        {
            return new DeviceLibraryRoot();
        }
    }

    internal static string Place(FlowInfo flow, Step step)
    {
        var name = !string.IsNullOrWhiteSpace(flow.Name) ? flow.Name! : flow.Diagram?.Name ?? flow.Id ?? "?";
        return $"{name}/S{step.Number}" + (string.IsNullOrWhiteSpace(step.Label) ? string.Empty : $" ({step.Label.Trim()})");
    }
}
