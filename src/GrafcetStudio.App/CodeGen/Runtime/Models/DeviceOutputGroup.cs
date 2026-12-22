using System.Collections.Generic;

namespace GrafcetStudio.CodeGen.Runtime.Models;

public class DeviceCommandOutput
{
    public string CommandId { get; init; } = string.Empty;

    public string ActionLabel { get; init; } = string.Empty;

    public string DriveSignal { get; init; } = string.Empty;

    public string InterlockSignal { get; init; } = string.Empty;

    public string InterlockAddress { get; init; } = string.Empty;

    public string InterlockLabel { get; init; } = string.Empty;

    public string InterlockRequiredState { get; init; } = string.Empty;

    public bool HasInterlock { get; init; }

    /// <summary>Value command (Devices.json <c>valueSignal</c>): the signal that receives the value.</summary>
    public string ValueSignal { get; init; } = string.Empty;

    /// <summary>Value command: the resolved address (or label) of <see cref="ValueSignal"/>.</summary>
    public string ValueAddress { get; init; } = string.Empty;

    /// <summary>Value command: data type from the device library (INT when not set).</summary>
    public string DataType { get; init; } = string.Empty;

    /// <summary>True for value commands. Templates: <c>{{#if IsValueCommand}}</c>.</summary>
    public bool IsValueCommand => !string.IsNullOrWhiteSpace(ValueSignal);

    /// <summary>Value command: Keyence move for <see cref="DataType"/> — MOV.D / MOV.L / MOV.F for 32-bit and real types, else MOV.</summary>
    public string MoveInstruction => DeviceValueFormat.MoveInstruction(DataType);

    public string PhysicalOutputRef { get; init; } = string.Empty;

    public string AggregationMode { get; init; } = "OR";

    public IList<string> SourceSteps { get; init; } = new List<string>();

    public IList<string> SourceExecuteBitRefs { get; init; } = new List<string>();

    public IList<string> SourceDoneBitRefs { get; init; } = new List<string>();

    public IList<DeviceCommandFlowOutput> FlowCommands { get; init; } = new List<DeviceCommandFlowOutput>();

    /// <summary>
    /// <see cref="FlowCommands"/> grouped by source flow, for per-flow logic such as
    /// <c>(T.1 | T.2) &amp; !T.Skip | (Q.1 | Q.2) &amp; !Q.Skip -&gt; OUT Y</c>. Bit-mode flows only:
    /// numeric-step (CASE) flows are left out.
    /// </summary>
    public IList<DeviceCommandFlowGroup> FlowGroups { get; init; } = new List<DeviceCommandFlowGroup>();

    public int FlowCommandCount { get; init; }

    public int OriginCommandCount { get; init; }

    public int AutoCommandCount { get; init; }

    public bool HasOriginCommands { get; init; }

    public bool HasAutoCommands { get; init; }

    public IList<FeedbackSignalResult> FeedbackSignals { get; init; } = new List<FeedbackSignalResult>();
}

public class DeviceCommandFlowOutput
{
    public string Id { get; init; } = string.Empty;

    public string Name { get; init; } = string.Empty;

    public string FlowType { get; init; } = string.Empty;

    public bool IsOrigin { get; init; }

    public bool IsAuto { get; init; }

    public string CommandId { get; init; } = string.Empty;

    public string ActionLabel { get; init; } = string.Empty;

    public string SourceStep { get; init; } = string.Empty;

    public string SourceExecuteBit { get; init; } = string.Empty;

    public string SourceDoneBit { get; init; } = string.Empty;

    /// <summary>
    /// The source flow's struct Flow variable, as in unit.hbs. Device templates:
    /// <c>{{#each FlowCommands}}{{flowVariable.signalAddresses.Skip}}{{/each}}</c>. Null when the flow has none.
    /// </summary>
    public GrafcetStudio.Domain.Models.DeviceVariable? flowVariable { get; init; }

    /// <summary>
    /// True when the source step belongs to a numeric-step flow. Its SourceExecuteBit is then
    /// "&lt;stepVar&gt;=&lt;value&gt;" and there is no done bit; templates use StepVar / StepValue to emit a compare.
    /// </summary>
    public bool IsNumericStep => TrySplitNumericRef(SourceExecuteBit, out _, out _);

    /// <summary>Numeric step mode: the flow's step register (e.g. DM0 or StepNo).</summary>
    public string StepVar => TrySplitNumericRef(SourceExecuteBit, out var name, out _) ? name : string.Empty;

    /// <summary>Numeric step mode: the CASE value of the source step (e.g. 10).</summary>
    public int StepValue => TrySplitNumericRef(SourceExecuteBit, out _, out var value) ? value : 0;

    private static bool TrySplitNumericRef(string reference, out string name, out int value)
    {
        name = string.Empty;
        value = 0;
        var index = (reference ?? string.Empty).LastIndexOf('=');
        if (index <= 0 || index == reference!.Length - 1) return false;
        if (!int.TryParse(reference[(index + 1)..].Trim(), out value)) return false;
        name = reference[..index].Trim();
        return name.Length > 0;
    }

    public int Index { get; init; }

    public int Number { get; init; }

    public int TotalCount { get; init; }

    public bool IsFirst { get; init; }

    public bool IsLast { get; init; }

    public bool IsSingle { get; init; }

    public string actionSymbol { get; init; } = string.Empty;

    public string qualifier { get; init; } = string.Empty;

    public string modeFlagAddress { get; init; } = string.Empty;

    /// <summary>Value command: the value this step assigns (raw text, e.g. 5 or DM200).</summary>
    public string Value { get; init; } = string.Empty;

    /// <summary>Value command: <see cref="Value"/> as a Keyence operand — integer literals get '#' (5 → #5).</summary>
    public string ValueOperand => DeviceValueFormat.KeyenceOperand(Value);

    /// <summary>Value command: the resolved address (or label) of the value signal.</summary>
    public string ValueAddress { get; init; } = string.Empty;

    /// <summary>Value command: data type from the device library (INT when not set).</summary>
    public string DataType { get; init; } = string.Empty;

    /// <summary>Value command: Keyence move for <see cref="DataType"/> — MOV.D / MOV.L / MOV.F for 32-bit and real types, else MOV.</summary>
    public string MoveInstruction => DeviceValueFormat.MoveInstruction(DataType);

    /// <summary>Value command: "activation" (P), "deactivation" (P0) or "continuous" (N).</summary>
    public string AssignEvent { get; init; } = string.Empty;

    /// <summary>True when this step assigns a value. Templates: <c>{{#if IsValueCommand}}</c>.</summary>
    public bool IsValueCommand => !string.IsNullOrWhiteSpace(ValueAddress);
}

/// <summary>One source flow of a device command: its steps that drive the command, and its struct Flow variable.</summary>
public class DeviceCommandFlowGroup
{
    public string Id { get; init; } = string.Empty;

    public string Name { get; init; } = string.Empty;

    public string FlowType { get; init; } = string.Empty;

    public bool IsOrigin { get; init; }

    public bool IsAuto { get; init; }

    public string modeFlagAddress { get; init; } = string.Empty;

    /// <summary>The flow's struct Flow variable: <c>{{flowVariable.signalAddresses.Skip}}</c>. Null when the flow has none.</summary>
    public GrafcetStudio.Domain.Models.DeviceVariable? flowVariable { get; init; }

    /// <summary>This flow's entries of <see cref="DeviceCommandOutput.FlowCommands"/>.</summary>
    public IList<DeviceCommandFlowOutput> Steps { get; init; } = new List<DeviceCommandFlowOutput>();

    /// <summary>
    /// The steps' execute bits ORed, ready for a "->" expression line: <c>MR100</c>, or <c>(MR100 | MR102)</c>
    /// for more than one step.
    /// </summary>
    public string StepCondition { get; init; } = string.Empty;

    /// <summary>
    /// The same for the steps' done bits, for projects whose commands follow Done instead of Execute:
    /// <c>MR101</c> or <c>(MR101 | MR103)</c>; empty when no step has a done bit (guard with <c>{{#if DoneCondition}}</c>).
    /// </summary>
    public string DoneCondition { get; init; } = string.Empty;

    public int Index { get; init; }

    public bool IsFirst { get; init; }

    public bool IsLast { get; init; }
}

public static class DeviceValueFormat
{
    /// <summary>
    /// KV-8000 writes the data type as a suffix on MOV (.D unsigned 32-bit, .L signed 32-bit, .F real); it rejects
    /// "DMOV" (seen pasting into KV STUDIO 11, 2026-12-22). 16-bit types keep plain MOV.
    /// </summary>
    private static readonly Dictionary<string, string> MoveBySuffix = new(StringComparer.OrdinalIgnoreCase)
    {
        ["UDINT"] = "MOV.D", ["DWORD"] = "MOV.D", ["D"] = "MOV.D", ["DW"] = "MOV.D", ["32"] = "MOV.D",
        ["DINT"] = "MOV.L",
        ["REAL"] = "MOV.F"
    };

    public static string MoveInstruction(string? dataType)
        => MoveBySuffix.TryGetValue((dataType ?? string.Empty).Trim(), out var move) ? move : "MOV";

    /// <summary>5 → #5, -3 → #-3; registers and expressions stay as written.</summary>
    public static string KeyenceOperand(string? value)
    {
        var text = (value ?? string.Empty).Trim();
        return long.TryParse(text, System.Globalization.NumberStyles.AllowLeadingSign, System.Globalization.CultureInfo.InvariantCulture, out _)
            ? "#" + text
            : text;
    }
}

public class DeviceOutputGroup
{
    public string DeviceLabel { get; init; } = string.Empty;

    public string DeviceFormat { get; init; } = string.Empty;

    public string DeviceKind { get; init; } = "generic";

    public string? Address { get; init; }

    public IDictionary<string, object> SignalAddresses { get; init; } = new Dictionary<string, object>();

    public IDictionary<string, string> UnitAddresses { get; init; } = new Dictionary<string, string>();

    public IList<object> Signals { get; init; } = new List<object>();

    public IList<DeviceCommandOutput> Commands { get; init; } = new List<DeviceCommandOutput>();
}
