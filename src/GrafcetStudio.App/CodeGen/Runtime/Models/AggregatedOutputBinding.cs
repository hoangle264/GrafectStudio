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

public class OutputBindingSource
{
    public string StepId { get; init; } = string.Empty;

    public int StepNumber { get; init; }

    public string FlowId { get; init; } = string.Empty;

    public string FlowName { get; init; } = string.Empty;

    public string FlowType { get; init; } = string.Empty;

    public string StepLabel { get; init; } = string.Empty;

    public string SourceStep { get; init; } = string.Empty;

    public string SourceExecuteBitRef { get; init; } = string.Empty;

    public string SourceDoneBitRef { get; init; } = string.Empty;

    public string ActionSymbol { get; init; } = string.Empty;

    public string Qualifier { get; init; } = string.Empty;

    public string DeviceLabel { get; init; } = string.Empty;

    public string DeviceFormat { get; init; } = string.Empty;

    public string CommandId { get; init; } = string.Empty;

    public string ActionLabel { get; init; } = string.Empty;

    public string DriveSignal { get; init; } = string.Empty;

    public string InterlockSignal { get; init; } = string.Empty;

    public string InterlockAddress { get; init; } = string.Empty;

    public string InterlockLabel { get; init; } = string.Empty;

    public string InterlockRequiredState { get; init; } = string.Empty;

    /// <summary>Value command: the assigned value (right-hand side of <c>Dev.Cmd := value</c>).</summary>
    public string Value { get; init; } = string.Empty;

    /// <summary>Value command: the device signal that receives the value.</summary>
    public string ValueSignal { get; init; } = string.Empty;

    /// <summary>Value command: the resolved address (or label) of <see cref="ValueSignal"/>.</summary>
    public string ValueAddress { get; init; } = string.Empty;

    /// <summary>Value command: data type from the device library (INT when not set).</summary>
    public string DataType { get; init; } = string.Empty;

    /// <summary>Value command: "activation" (P), "deactivation" (P0) or "continuous" (N).</summary>
    public string AssignEvent { get; init; } = string.Empty;

    public IList<FeedbackSignalResult> FeedbackSignals { get; init; } = new List<FeedbackSignalResult>();
}
