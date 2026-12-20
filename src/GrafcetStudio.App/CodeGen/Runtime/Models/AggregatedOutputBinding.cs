namespace GrafcetStudio.CodeGen.Runtime.Models;

public class AggregatedOutputBinding
{
    public string PhysicalOutputRef { get; init; } = string.Empty;

    public IList<string> SourceExecuteBitRefs { get; init; } = new List<string>();

    public IList<string> SourceDoneBitRefs { get; init; } = new List<string>();

    public IList<string> SourceSteps { get; init; } = new List<string>();

    public string AggregationMode { get; init; } = "OR";

    public IList<OutputBindingSource> Sources { get; init; } = new List<OutputBindingSource>();
}

/// <summary>One step that drives an aggregated output; the action fields are in <see cref="OutputBindingAction"/>.</summary>
public class OutputBindingSource : OutputBindingAction
{
    public OutputBindingSource()
    {
    }

    /// <summary>A source carrying the action fields of a step's <paramref name="binding"/>.</summary>
    public OutputBindingSource(OutputBinding binding) : base(binding)
    {
    }

    public string StepId { get; init; } = string.Empty;

    public int StepNumber { get; init; }

    public string FlowId { get; init; } = string.Empty;

    public string FlowName { get; init; } = string.Empty;

    public string FlowType { get; init; } = string.Empty;

    public string StepLabel { get; init; } = string.Empty;

    public string SourceStep { get; init; } = string.Empty;

    public string SourceExecuteBitRef { get; init; } = string.Empty;

    public string SourceDoneBitRef { get; init; } = string.Empty;
}
