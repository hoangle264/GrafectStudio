using System.Collections.Generic;
using System.Text.Json.Serialization;

namespace GrafcetStudio.Domain.Models;

/// <summary>Represents a Grafcet step with metadata and assigned actions.</summary>
public class Step
{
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

