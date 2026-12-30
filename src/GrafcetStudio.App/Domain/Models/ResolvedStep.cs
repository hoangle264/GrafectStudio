using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using GrafcetStudio.Domain.Enums;
using GrafcetStudio.Domain.Resolution;

namespace GrafcetStudio.Domain.Models;

/// <summary>Template-friendly step enriched with sequence and transition context.</summary>
public class ResolvedStep
{
    public int Index { get; init; }

    public bool IsFirst { get; init; }

    public bool IsLast { get; init; }

    public Step Step { get; init; } = new();

    public Step? PreviousStep { get; init; }

    public Step? NextStep { get; init; }

    public Transition? InTransition { get; init; }

    public Transition? OutTransition { get; init; }

    public BranchType BranchType { get; init; }

    public string StepId => Step.Id;

    /// <summary>Numeric step mode: CASE value of this step. Templates: <c>{{StepValue}}</c>.</summary>
    public int StepValue => Step.StepValue;

    /// <summary>
    /// Numeric step mode: value to load into the step register when this step's transition fires —
    /// the out-transition's target step, else 0 (no step active) for the step ticked "Last step", else the next step in
    /// sequence. Templates: <c>{{NextStepValue}}</c>.
    /// </summary>
    public int NextStepValue { get; init; }

    public int StepNumber => Step.Number;

    public string StepLabel => Step.Label;

    /// <summary>Lowercase alias for <see cref="StepId"/>. Used by Handlebars templates via <c>{{id}}</c>.</summary>
    public string id => Step.Id;

    /// <summary>Lowercase alias for <see cref="StepNumber"/>. Used by Handlebars templates via <c>{{number}}</c>.</summary>
    public int number => Step.Number;

    /// <summary>Lowercase alias for <see cref="StepLabel"/>. Used by Handlebars templates via <c>{{label}}</c>.</summary>
    public string label => Step.Label;

    /// <summary>Lowercase alias for <see cref="ExecAddress"/>. Used by Handlebars templates via <c>{{execAddress}}</c>.</summary>
    public string? execAddress => Step.ExecAddress;

    /// <summary>Lowercase alias for <see cref="DoneAddress"/>. Used by Handlebars templates via <c>{{doneAddress}}</c>.</summary>
    public string? doneAddress => Step.DoneAddress;

    public bool IsInitial => Step.IsInitial;

    /// <summary>Ticked "Last step" in the step properties; <see cref="IsLast"/> is the position in the generated order.</summary>
    public bool IsMarkedLast => Step.IsMarkedLast;

    public string? ExecAddress => Step.ExecAddress;

    public string? DoneAddress => Step.DoneAddress;

    public string Kind => Step.Kind;

    public string? MacroFlowId => Step.MacroFlowId;

    public bool IsMacroStepCallPoint => string.Equals(Step.Kind, "macro", System.StringComparison.OrdinalIgnoreCase);

    public MacroBindingContext? MacroBinding { get; init; }

    public string MacroPortName => MacroBinding?.portName ?? string.Empty;

    /// <summary>Lowercase alias for <see cref="Actions"/>. Used by Handlebars templates via <c>{{#each actions}}</c>.</summary>
    public IList<StepAction> actions => Step.Actions;

    public IList<StepAction> Actions => Step.Actions;

    /// <summary>BOOL actions only (assignments excluded). Templates: <c>{{#each OutputActions}}</c>.</summary>
    public IList<StepAction> OutputActions => Step.Actions.Where(action => !action.IsAssignment).ToList();

    /// <summary>
    /// <c>P  Var := value</c> — IEC 60848 stored action on activation (↑). The step activates when its
    /// in-transition clears, so templates usually emit these through the previous step's
    /// <see cref="NextActivationAssignments"/>; initial steps need them on the first scan.
    /// </summary>
    public IList<StepAction> ActivationAssignments => Assignments("activation");

    /// <summary><c>P0  Var := value</c> — IEC 60848 stored action on deactivation (↓): runs when this step's out-transition clears.</summary>
    public IList<StepAction> DeactivationAssignments => Assignments("deactivation");

    /// <summary><c>N  Var := value</c> — IEC 61131-3: assigned every scan while the step is active.</summary>
    public IList<StepAction> ContinuousAssignments => Assignments("continuous");

    /// <summary>
    /// Activation assignments of the step(s) this step's out-transition activates. Emit them together
    /// with the transition clearing (e.g. right after <c>stepVar := NextStepValue</c>).
    /// </summary>
    public IList<StepAction> NextActivationAssignments { get; init; } = new List<StepAction>();

    /// <summary>
    /// Skip ticked in the step properties. Templates: <c>{{#if IsSkip}}{{ExecAddress}} &amp; CR2003 -&gt; SET {{../flowVariable.signalAddresses.Skip}}{{/if}}</c>.
    /// </summary>
    public bool IsSkip => Step.Skip;

    /// <summary>The step's D (time delayed) actions.</summary>
    public IList<StepAction> DelayActions => Step.Actions.Where(action => action.Qualifier == ActionQualifier.D).ToList();

    /// <summary>True when the step has a D action. Templates: <c>{{#if HasDelay}}</c>.</summary>
    public bool HasDelay => Step.Actions.Any(action => action.Qualifier == ActionQualifier.D);

    /// <summary>Delay of the step in ms: the longest D action time; a D action without a time counts as 0.</summary>
    public double DelayTimeMs => HasDelay ? DelayActions.Max(action => action.DurationMs) : 0;

    /// <summary>
    /// <see cref="DelayTimeMs"/> as an IEC literal (T#500MS, T#2S, T#0S); empty without a D action.
    /// Templates: <c>{{ExecAddress}} -&gt; MOV {{DelayTime}} {{../flowVariable.signalAddresses.DelayStep}}</c>.
    /// </summary>
    public string DelayTime => HasDelay ? IecTime.Format(DelayTimeMs) : string.Empty;

    public bool isSkip => IsSkip;
    public bool hasDelay => HasDelay;
    public string delayTime => DelayTime;

    public IList<StepAction> outputActions => OutputActions;
    public IList<StepAction> activationAssignments => ActivationAssignments;
    public IList<StepAction> deactivationAssignments => DeactivationAssignments;
    public IList<StepAction> continuousAssignments => ContinuousAssignments;
    public IList<StepAction> nextActivationAssignments => NextActivationAssignments;

    // Device value commands (Devices.json "valueSignal") are emitted by the device template instead.
    private IList<StepAction> Assignments(string assignEvent)
        => Step.Actions.Where(action => action.AssignEvent == assignEvent && !action.IsDeviceCommand).ToList();

    public string? PreviousStepId => PreviousStep?.Id;

    public int? PreviousStepNumber => PreviousStep?.Number;

    public string? PreviousStepLabel => PreviousStep?.Label;

    public string? NextStepId => NextStep?.Id;

    public int? NextStepNumber => NextStep?.Number;

    public string? NextStepLabel => NextStep?.Label;

    /// <summary>
    /// Returns the ExecAddress of the next step when available.
    /// For the last step in a flow (NextStep is null), automatically generates
    /// the address by incrementing the current step's ExecAddress by 1.
    /// See <see cref="IncrementExecAddress"/> for the supported formats.
    /// Returns null if the current step has no ExecAddress.
    /// </summary>
    public string? NextExecAddress
        => NextStep?.ExecAddress ?? IncrementExecAddress(Step.ExecAddress);

    /// <summary>Lowercase alias for <see cref="NextExecAddress"/>. Used by Handlebars templates via <c>{{nextExecAddress}}</c>.</summary>
    public string? nextExecAddress => NextExecAddress;

    // "Tag".%X3 / Db.Member.%X3 (Siemens bit slice)
    private static readonly Regex SiemensBitSlicePattern = new(@"^(.*\.%X)(\d+)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    // DM0.2, @DM10.3, ActiveWord.3 (word + bit)
    private static readonly Regex WordBitPattern = new(@"^(.+\.)(\d+)$", RegexOptions.CultureInvariant);
    // MR300, @MR300, Step_10, "Auto_S3" (trailing number, optional closing quote)
    private static readonly Regex TrailingNumberPattern = new(@"^(.*?)(\d+)(""?)$", RegexOptions.CultureInvariant);

    /// <summary>
    /// Increments an exec address or label by one, keeping its text, case and digit width:
    /// MR300 → MR301, DM0.2 → DM0.3, ActiveWord.3 → ActiveWord.4, "Tag".%X3 → "Tag".%X4,
    /// Auto_Step09 → Auto_Step10. Returns null when there is no number to increment.
    /// Bits are not rolled over into the next word.
    /// </summary>
    public static string? IncrementExecAddress(string? address)
    {
        if (string.IsNullOrWhiteSpace(address)) return null;

        var value = address.Trim();
        var match = SiemensBitSlicePattern.Match(value);
        if (!match.Success) match = WordBitPattern.Match(value);
        if (!match.Success) match = TrailingNumberPattern.Match(value);
        if (!match.Success) return null;

        var numberText = match.Groups[2].Value;
        if (!long.TryParse(numberText, out var number)) return null;

        var next = (number + 1).ToString().PadLeft(numberText.Length, '0');
        var suffix = match.Groups.Count > 3 ? match.Groups[3].Value : string.Empty;
        return match.Groups[1].Value + next + suffix;
    }

    public string? InTransitionId => InTransition?.Id;

    public string? InTransitionLabel => InTransition?.Label;

    public string? InTransitionCondition => InTransition?.Condition;

    public string? OutTransitionId => OutTransition?.Id;

    public string? OutTransitionLabel => OutTransition?.Label;

    public string? OutTransitionCondition => OutTransition?.Condition;
}
