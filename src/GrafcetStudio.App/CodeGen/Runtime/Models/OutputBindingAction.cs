namespace GrafcetStudio.CodeGen.Runtime.Models;

/// <summary>
/// What a step does to a device output: the action, the device command and its interlock, the value of a
/// value command, the feedback signals. Shared by <see cref="OutputBinding"/> (one step) and
/// <see cref="OutputBindingSource"/> (one step inside an aggregated output); a new field added here
/// reaches both, and the copy constructor carries it from the step binding to the source.
/// </summary>
public abstract class OutputBindingAction
{
    protected OutputBindingAction()
    {
    }

    /// <summary>Copies every action field of <paramref name="other"/>; the feedback list is copied, not shared.</summary>
    protected OutputBindingAction(OutputBindingAction other)
    {
        ActionSymbol = other.ActionSymbol;
        Qualifier = other.Qualifier;
        DeviceLabel = other.DeviceLabel;
        DeviceFormat = other.DeviceFormat;
        CommandId = other.CommandId;
        ActionLabel = other.ActionLabel;
        DriveSignal = other.DriveSignal;
        InterlockSignal = other.InterlockSignal;
        InterlockAddress = other.InterlockAddress;
        InterlockLabel = other.InterlockLabel;
        InterlockRequiredState = other.InterlockRequiredState;
        Value = other.Value;
        ValueSignal = other.ValueSignal;
        ValueAddress = other.ValueAddress;
        DataType = other.DataType;
        AssignEvent = other.AssignEvent;
        FeedbackSignals = other.FeedbackSignals.ToList();
    }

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
