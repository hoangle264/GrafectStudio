using System.Collections.Generic;

namespace GrafcetStudio.Domain.Models;

/// <summary>Template-friendly flow with resolved step sequence.</summary>
public class ResolvedFlow
{
    public string? id { get; init; }

    public string? name { get; init; }

    public string? type { get; init; }

    public string? mode { get; init; }

    public string normalizedType { get; init; } = string.Empty;

    public string diagramType { get; init; } = "Macro";

    public DiagramInfo? diagram { get; init; }

    public DeviceVariable? macroPortVariable { get; init; }

    public DeviceVariable? flowVariable { get; init; }

    public string stepMinAddress { get; init; } = string.Empty;

    public string stepMaxAddress { get; init; } = string.Empty;

    public string sequenceEnd { get; init; } = string.Empty;

    /// <summary>True when the flow uses numeric step mode (CASE stepVar OF 10, 20, ...; no Done bits).</summary>
    public bool isNumericStep { get; init; }

    /// <summary>Numeric step mode: the flow's step register (Active word tag, else Active word address).</summary>
    public string stepVar { get; init; } = string.Empty;

    public IList<ResolvedStep> steps { get; init; } = new List<ResolvedStep>();

    /// <summary>Number of steps in the flow (branches included), 0 when it has none.</summary>
    public int stepCount => steps.Count;

    public IList<ResolvedStep> resolvedSteps => steps;

    public IList<ResolvedStep> sequence => steps;

    public IList<Step> rawSteps { get; init; } = new List<Step>();

    public IList<Transition> transitions { get; init; } = new List<Transition>();

    public IList<MacroBindingContext> macroBindings { get; init; } = new List<MacroBindingContext>();

    public IList<MacroBindingContext> callerMacroBindings { get; init; } = new List<MacroBindingContext>();

    public IList<MacroBindingContext> calleeMacroBindings { get; init; } = new List<MacroBindingContext>();
}


