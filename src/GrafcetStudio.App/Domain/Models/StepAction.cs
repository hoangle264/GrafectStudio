using System.Collections.Generic;
using System.Text.Json.Serialization;
using GrafcetStudio.Domain.Enums;
using GrafcetStudio.Domain.Resolution;
using GrafcetStudio.CodeGen.Runtime.Models;

namespace GrafcetStudio.Domain.Models;

/// <summary>Represents an action bound to a step in a Grafcet diagram.</summary>
public class StepAction
{
    [JsonPropertyName("variable")]
    public string Variable { get; init; } = string.Empty;

    [JsonPropertyName("address")]
    public string? Address { get; init; }

    [JsonPropertyName("qualifier")]
    [JsonConverter(typeof(JsonStringEnumConverter))]
    public ActionQualifier Qualifier { get; init; }

    [JsonPropertyName("timeMs")]
    public double TimeMs { get; init; }

    /// <summary>Time as typed in the action row (IEC literal such as <c>T#500MS</c>, <c>T#2S</c>).</summary>
    [JsonPropertyName("time")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Time { get; init; }

    /// <summary>Duration in ms: <see cref="TimeMs"/> when set, else <see cref="Time"/> read as an IEC literal; 0 when neither.</summary>
    [JsonIgnore]
    public double DurationMs => TimeMs > 0 ? TimeMs : IecTime.TryParseMs(Time, out var ms) ? ms : 0;

    /// <summary>True when <see cref="Time"/> holds text that is not a readable IEC time.</summary>
    [JsonIgnore]
    public bool HasUnreadableTime => TimeMs <= 0 && !string.IsNullOrWhiteSpace(Time) && !IecTime.TryParseMs(Time, out _);

    /// <summary>
    /// Assignment value: when set, the action is <c>Variable := Value</c> instead of a BOOL output.
    /// IEC 60848 stored actions: P = on activation (↑), P0 = on deactivation (↓).
    /// IEC 61131-3: N = assigned every scan while the step is active.
    /// </summary>
    [JsonPropertyName("value")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Value { get; init; }

    /// <summary>True for <c>Variable := Value</c> actions. Templates: <c>{{#if isAssignment}}</c>.</summary>
    [JsonPropertyName("isAssignment")]
    public bool IsAssignment => !string.IsNullOrWhiteSpace(Value);

    /// <summary>Trimmed assignment value (right-hand side). Templates: <c>{{assignValue}}</c>.</summary>
    [JsonPropertyName("assignValue")]
    public string AssignValue => IsAssignment ? Value!.Trim() : string.Empty;

    /// <summary>Assignment target: the address when set, else the variable. Templates: <c>{{assignTarget}}</c>.</summary>
    [JsonPropertyName("assignTarget")]
    public string AssignTarget => !IsAssignment
        ? string.Empty
        : !string.IsNullOrWhiteSpace(Address) ? Address!.Trim() : Variable.Trim();

    /// <summary>
    /// When the assignment runs: "activation" (P), "deactivation" (P0), "continuous" (N).
    /// Empty for BOOL actions and for qualifiers that cannot assign a value.
    /// </summary>
    [JsonPropertyName("assignEvent")]
    public string AssignEvent => !IsAssignment ? string.Empty : Qualifier switch
    {
        ActionQualifier.P => "activation",
        ActionQualifier.P0 => "deactivation",
        ActionQualifier.N => "continuous",
        _ => string.Empty
    };

    /// <summary>
    /// True when the action resolved to a device library command; for an assignment that means a value
    /// command (Devices.json <c>valueSignal</c>) emitted by the device template, not a plain assignment.
    /// </summary>
    [JsonPropertyName("isDeviceCommand")]
    public bool IsDeviceCommand => ResolvedCommand is not null;

    // Lowercase aliases for templates rendered from the C# object (Siemens LAD); the JSON names above
    // already serve templates rendered from the serialized context.
    [JsonIgnore] public bool isAssignment => IsAssignment;
    [JsonIgnore] public string assignValue => AssignValue;
    [JsonIgnore] public string assignTarget => AssignTarget;
    [JsonIgnore] public string assignEvent => AssignEvent;
    [JsonIgnore] public bool isDeviceCommand => IsDeviceCommand;

    [JsonPropertyName("complete")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public StepActionCompletion? Complete { get; init; }

    [JsonPropertyName("sensorRef")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? SensorRef { get; init; }

    [JsonIgnore]
    public bool DeviceCommandResolutionAttempted { get; init; }

    [JsonIgnore]
    public ActionResolveResult? ResolvedCommand { get; init; }

    [JsonIgnore]
    public string TargetAddress => ResolvedCommand?.OutputBindings.FirstOrDefault()?.PhysicalOutputRef 
        ?? (!string.IsNullOrWhiteSpace(Address) ? Address! : Variable);

    /// <summary>Lowercase alias for <see cref="TargetAddress"/>. Used by Handlebars templates via <c>{{target}}</c>.</summary>
    [JsonIgnore]
    public string target => TargetAddress;

    [JsonIgnore]
    public string? InterlockAddress => ResolvedCommand?.OutputBindings.FirstOrDefault()?.InterlockAddress;

    /// <summary>Lowercase alias for <see cref="InterlockAddress"/>. Used by Handlebars templates via <c>{{interlockAddress}}</c>.</summary>
    [JsonIgnore]
    public string? interlockAddress => InterlockAddress;

    public string ToPhysicalAddress(IList<DeviceVariable> vars, PlcAddressFormat format)
        => !string.IsNullOrWhiteSpace(Address)
            ? Address!
            : SignalResolver.ResolveAddress(Variable, vars, format) ?? Variable;
}

public class StepActionCompletion
{
    [JsonPropertyName("sensor")]
    public string Sensor { get; init; } = string.Empty;

    [JsonPropertyName("sensorLabel")]
    public string SensorLabel { get; init; } = string.Empty;

    [JsonPropertyName("address")]
    public string Address { get; init; } = string.Empty;
}
