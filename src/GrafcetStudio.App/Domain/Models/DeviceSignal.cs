using System.Text.Json.Serialization;
using GrafcetStudio.Domain.Enums;

namespace GrafcetStudio.Domain.Models;

/// <summary>Represents a signal definition available on a device type.</summary>
public class DeviceSignal
{
    public string Id { get; init; } = string.Empty;

    public string Name { get; init; } = string.Empty;

    public string DataType { get; init; } = string.Empty;

    public SignalVarType VarType { get; init; }

    public string Comment { get; init; } = string.Empty;

    [JsonPropertyName("nestedTypeId")]
    public string? NestedTypeId { get; init; }

    /// <summary>
    /// True for a member that exists only in the app (e.g. Alarm.FunctionName, Alarm.Device). Each instance
    /// keeps its value in <see cref="DeviceVariable.SignalAddresses"/>; the member is never declared on the PLC
    /// (struct type, UDT, global declarations) and gets no label fallback.
    /// </summary>
    [JsonPropertyName("appOnly")]
    public bool AppOnly { get; init; }
}
