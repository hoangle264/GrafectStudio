using System.Collections.Generic;
using System.Text.Json.Serialization;

namespace GrafcetStudio.Domain.Models;

/// <summary>Represents a Grafcet step with metadata and assigned actions.</summary>
public class Step
{
    /// <summary>Used by JSON deserialization (the parameterless constructor wins over the copy constructor).</summary>
    public Step()
    {
    }

    /// <summary>
    /// A copy of <paramref name="other"/> to change a few fields with an object initializer
    /// (<c>new Step(step) { ExecAddress = ... }</c>). The action list is shared, not copied.
    /// A new field must be copied here too.
    /// </summary>
    public Step(Step other)
    {
        Id = other.Id;
        Number = other.Number;
        Label = other.Label;
        Kind = other.Kind;
        MacroFlowId = other.MacroFlowId;
        IsInitial = other.IsInitial;
        IsMarkedLast = other.IsMarkedLast;
        ExecAddress = other.ExecAddress;
        DoneAddress = other.DoneAddress;
        StepValue = other.StepValue;
        Skip = other.Skip;
        Actions = other.Actions;
    }

    [JsonPropertyName("id")]
    public string Id { get; init; } = string.Empty;

    [JsonPropertyName("number")]
    public int Number { get; init; }

    [JsonPropertyName("label")]
    public string Label { get; init; } = string.Empty;

    [JsonPropertyName("kind")]
    public string Kind { get; init; } = "normal";

    [JsonPropertyName("macroFlowId")]
    public string? MacroFlowId { get; init; }

    [JsonPropertyName("initial")]
    public bool IsInitial { get; init; }

    /// <summary>
    /// Ticked "Last step" in the step properties: the flow has run through after this step and goes back to waiting at
    /// the initial step. No code activates the initial step from here; the flow's start rung decides when it runs again.
    /// Not the same as <see cref="ResolvedStep.IsLast"/>, the position in the generated order.
    /// </summary>
    [JsonPropertyName("last")]
    public bool IsMarkedLast { get; init; }

    [JsonPropertyName("execAddress")]
    public string? ExecAddress { get; init; }

    [JsonPropertyName("doneAddress")]
    public string? DoneAddress { get; init; }

    /// <summary>Numeric step mode: CASE value of the flow's step register (10, 20, ...); 0 in bool/word mode.</summary>
    [JsonPropertyName("stepValue")]
    public int StepValue { get; init; }

    /// <summary>
    /// Ticked "Skip" in the step properties: the step emits a line that SETs the flow's Skip bit
    /// (struct Flow member). The sequence block decides what Skip does and resets it.
    /// </summary>
    [JsonPropertyName("skip")]
    public bool Skip { get; init; }

    [JsonPropertyName("actions")]
    public IList<StepAction> Actions { get; init; } = new List<StepAction>();
}

