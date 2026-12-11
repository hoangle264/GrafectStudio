using GrafcetStudio.Domain.Enums;
using GrafcetStudio.Domain.Models;
using GrafcetStudio.Domain.Resolution;

namespace GrafcetStudio.CodeGen.Runtime;

/// <summary>
/// Checks the step Skip tick and D (time delayed) actions. A ticked step SETs the flow's Skip bit and a
/// step with D actions MOVes the delay into the flow's DelayStep, so both need that struct Flow member;
/// one DelayStep per flow means a step with several D times uses the longest.
/// </summary>
public static class StepSkipDelayChecker
{
    private const int MaxListed = 10;

    public static IList<string> Check(CodegenPayload payload)
    {
        var warnings = new List<string>();
        var flows = payload.Flows ?? new List<FlowInfo>();

        Report(warnings, flows.SelectMany(flow => Steps(flow)
                .Where(step => step.Skip && !HasMember(flow, "Skip"))
                .Select(step => Place(flow, step))),
            "step(s) tick Skip but their flow variable has no Skip member, so no Skip line is generated");

        Report(warnings, flows.SelectMany(flow => Steps(flow)
                .Where(step => Delays(step).Any() && !HasMember(flow, "DelayStep"))
                .Select(step => Place(flow, step))),
            "step(s) have a D action but their flow variable has no DelayStep member, so the delay is not moved");

        Report(warnings, flows.SelectMany(flow => Steps(flow)
                .Where(step => Delays(step).Select(action => action.DurationMs).Distinct().Count() > 1)
                .Select(step => $"{Place(flow, step)}: {string.Join(", ", Delays(step).Select(Describe))}")),
            "step(s) have D actions with different times; DelayStep takes the longest");

        Report(warnings, flows.SelectMany(flow => Steps(flow)
                .SelectMany(step => Delays(step).Where(action => action.HasUnreadableTime)
                    .Select(action => $"{Place(flow, step)}: {action.Variable} '{action.Time}'"))),
            "D action time(s) are not IEC times (T#500MS, T#2S) and count as T#0S");

        return warnings;
    }

    private static IEnumerable<Step> Steps(FlowInfo flow) => flow.Steps ?? new List<Step>();

    private static IEnumerable<StepAction> Delays(Step step)
        => (step.Actions ?? new List<StepAction>()).Where(action => action.Qualifier == ActionQualifier.D);

    private static bool HasMember(FlowInfo flow, string member)
        => flow.FlowVariable?.SignalAddresses?.Any(pair =>
            string.Equals(pair.Key, member, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(pair.Value)) == true;

    private static string Describe(StepAction action)
        => $"{action.Variable} {(string.IsNullOrWhiteSpace(action.Time) ? IecTime.Format(action.DurationMs) : action.Time!.Trim())}";

    private static string Place(FlowInfo flow, Step step) => $"{FlowName(flow)}/S{step.Number}";

    private static string FlowName(FlowInfo flow)
        => !string.IsNullOrWhiteSpace(flow.Name) ? flow.Name! : flow.Diagram?.Name ?? flow.Id ?? "?";

    private static void Report(List<string> warnings, IEnumerable<string> places, string message)
    {
        var list = places.ToList();
        if (list.Count == 0) return;
        var more = list.Count > MaxListed ? $" and {list.Count - MaxListed} more" : string.Empty;
        warnings.Add($"{list.Count} {message}: {string.Join("; ", list.Take(MaxListed))}{more}.");
    }
}
