using System.Text.RegularExpressions;
using GrafcetStudio.Domain.Enums;
using GrafcetStudio.Domain.Models;

namespace GrafcetStudio.CodeGen.Runtime;

/// <summary>
/// Checks <c>Var := value</c> step actions. IEC 60848 only allows assignments as stored actions
/// (P = on activation, P0 = on deactivation); IEC 61131-3 adds N (every scan while active).
/// </summary>
public static class AssignmentActionChecker
{
    private const int MaxListed = 10;

    // A single operand MOVE can take: a literal (5, -3, 1.5, TRUE, 16#FF, T#5s) or one tag / DB member.
    private static readonly Regex SingleOperandPattern = new(
        @"^(?:[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|TRUE|FALSE|\w+#[\w.:+-]+|""[^""]+""(?:\.[\w""]+)*|[A-Za-z_%@#][\w.%\[\],]*)$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    public static IList<string> Check(CodegenPayload payload)
    {
        var warnings = new List<string>();
        var assignments = (payload.Flows ?? new List<FlowInfo>())
            .SelectMany(flow => (flow.Steps ?? new List<Step>()).SelectMany(step => (step.Actions ?? new List<StepAction>())
                .Where(action => action.IsAssignment)
                .Select(action => (Place: $"{FlowName(flow)}/S{step.Number}", Action: action))))
            .ToList();
        if (assignments.Count == 0) return warnings;

        Report(warnings, assignments.Where(item => string.IsNullOrWhiteSpace(item.Action.AssignTarget)),
            "assignment(s) have no target variable and produce no output");

        Report(warnings, assignments.Where(item => !string.IsNullOrWhiteSpace(item.Action.AssignTarget) && item.Action.AssignEvent.Length == 0),
            "assignment(s) use a qualifier that cannot assign a value and produce no output; use P (on activation), P0 (on deactivation) or N (every scan)");

        Report(warnings, assignments.Where(item => item.Action.Qualifier == ActionQualifier.N && ReadsTarget(item.Action)),
            "N assignment(s) read their own target, so the value changes on every scan; use P to assign once on activation");

        if (string.Equals(payload.Platform, "siemens-lad", StringComparison.OrdinalIgnoreCase))
        {
            Report(warnings, assignments.Where(item => !SingleOperandPattern.IsMatch(item.Action.AssignValue)),
                "assignment(s) have an expression value; Siemens LAD MOVE takes only a literal or one tag");
        }

        return warnings;
    }

    /// <summary>True when the value is a single literal or tag (what a LAD MOVE can take).</summary>
    public static bool IsSingleOperand(string? value)
        => !string.IsNullOrWhiteSpace(value) && SingleOperandPattern.IsMatch(value.Trim());

    private static bool ReadsTarget(StepAction action)
    {
        var target = action.AssignTarget;
        var names = new[] { target, action.Variable?.Trim() ?? string.Empty }.Where(name => name.Length > 0).Distinct();
        return names.Any(name => Regex.IsMatch(
            action.AssignValue,
            $@"(^|[^\w.]){Regex.Escape(name)}($|[^\w])",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant));
    }

    private static void Report(List<string> warnings, IEnumerable<(string Place, StepAction Action)> items, string message)
    {
        var list = items.ToList();
        if (list.Count == 0) return;
        var listed = list.Take(MaxListed).Select(item => $"'{Describe(item.Action)}' ({item.Action.Qualifier}: {item.Place})");
        var more = list.Count > MaxListed ? $" and {list.Count - MaxListed} more" : string.Empty;
        warnings.Add($"{list.Count} {message}: {string.Join("; ", listed)}{more}.");
    }

    private static string Describe(StepAction action) => $"{action.Variable} := {action.AssignValue}";

    private static string FlowName(FlowInfo flow)
        => !string.IsNullOrWhiteSpace(flow.Name) ? flow.Name! : flow.Diagram?.Name ?? flow.Id ?? "?";
}
