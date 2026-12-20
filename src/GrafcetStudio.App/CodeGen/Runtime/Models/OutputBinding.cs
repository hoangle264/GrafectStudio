namespace GrafcetStudio.CodeGen.Runtime.Models;

/// <summary>One step's binding to a device output; the action fields are in <see cref="OutputBindingAction"/>.</summary>
public class OutputBinding : OutputBindingAction
{
    public string PhysicalOutputRef { get; init; } = string.Empty;

    public string BindingMode { get; init; } = "normal";

    public string SourceExecuteBitRef { get; init; } = string.Empty;
}
