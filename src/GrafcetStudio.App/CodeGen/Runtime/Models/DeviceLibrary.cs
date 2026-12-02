using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Serialization;

namespace GrafcetStudio.CodeGen.Runtime.Models;

public class DeviceCommandComplete
{
    [JsonPropertyName("sensor")]
    public string Sensor { get; init; } = string.Empty;

    [JsonPropertyName("sensorLabel")]
    public string SensorLabel { get; init; } = string.Empty;

    [JsonPropertyName("value")]
    public string? Value { get; init; }
}

public class DeviceCommandInterlock
{
    [JsonPropertyName("signal")]
    public string Signal { get; init; } = string.Empty;

    [JsonPropertyName("label")]
    public string Label { get; init; } = string.Empty;

    [JsonPropertyName("requiredState")]
    public string RequiredState { get; init; } = string.Empty;
}

public class DeviceCommand
{
    [JsonPropertyName("actionLabel")]
    public string ActionLabel { get; init; } = string.Empty;

    [JsonPropertyName("driveSignal")]
    public string DriveSignal { get; init; } = string.Empty;

    /// <summary>
    /// Value command: the device signal (register) that receives the value of a
    /// <c>Dev.Cmd := value</c> step action. A command with a value signal matches only assignments;
    /// <see cref="DriveSignal"/> is then optional (e.g. a Start bit set after the write).
    /// </summary>
    [JsonPropertyName("valueSignal")]
    public string ValueSignal { get; init; } = string.Empty;

    /// <summary>Value command data type: INT (default, Keyence MOV) or DINT (DMOV), REAL, ...</summary>
    [JsonPropertyName("dataType")]
    public string DataType { get; init; } = string.Empty;

    [JsonIgnore]
    public bool IsValueCommand => !string.IsNullOrWhiteSpace(ValueSignal);

    [JsonPropertyName("complete")]
    public DeviceCommandComplete? Complete { get; init; }

    [JsonPropertyName("interlock")]
    public DeviceCommandInterlock? Interlock { get; init; }
}

/// <summary>
/// PLCopen-style error outputs of a device type: one BOOL Error and one ErrorID code. Values are signal
/// paths in the type's Struct Data (e.g. "Sts.Error"), resolved per device to its real addresses.
/// </summary>
public class DeviceErrorSignals
{
    [JsonPropertyName("errorSignal")]
    public string ErrorSignal { get; init; } = string.Empty;

    [JsonPropertyName("errorIdSignal")]
    public string ErrorIdSignal { get; init; } = string.Empty;

    [JsonIgnore]
    public bool IsComplete => !string.IsNullOrWhiteSpace(ErrorSignal) && !string.IsNullOrWhiteSpace(ErrorIdSignal);
}

public class DeviceLibraryEntry
{
    [JsonPropertyName("deviceId")]
    public string DeviceId { get; init; } = string.Empty;

    [JsonPropertyName("name")]
    public string Name { get; init; } = string.Empty;

    [JsonPropertyName("commands")]
    public IDictionary<string, DeviceCommand> Commands { get; init; } = new Dictionary<string, DeviceCommand>(StringComparer.OrdinalIgnoreCase);

    /// <summary>Optional: the signals an Alarm reads for this device type (Error.mnm).</summary>
    [JsonPropertyName("error")]
    public DeviceErrorSignals? Error { get; init; }
}

public class DeviceLibraryRoot
{
    [JsonPropertyName("devices")]
    public IList<DeviceLibraryEntry> Devices { get; init; } = new List<DeviceLibraryEntry>();

    [JsonIgnore]
    public IDictionary<string, DeviceLibraryEntry> ById { get; }

    public DeviceLibraryRoot()
    {
        ById = new Dictionary<string, DeviceLibraryEntry>(StringComparer.OrdinalIgnoreCase);
    }

    [JsonConstructor]
    public DeviceLibraryRoot(IList<DeviceLibraryEntry>? devices)
    {
        Devices = devices ?? new List<DeviceLibraryEntry>();
        ById = Devices
            .Where(device => !string.IsNullOrWhiteSpace(device.DeviceId))
            .GroupBy(device => device.DeviceId, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(group => group.Key, group => group.First(), StringComparer.OrdinalIgnoreCase);
    }

    /// <summary>Entry for a Struct Data type name: by deviceId (as device commands do), then by name.</summary>
    public DeviceLibraryEntry? FindByTypeName(string? typeName)
    {
        if (string.IsNullOrWhiteSpace(typeName)) return null;
        var key = typeName.Trim();
        return ById.TryGetValue(key, out var entry)
            ? entry
            : Devices.FirstOrDefault(device => string.Equals(device.DeviceId, key, StringComparison.OrdinalIgnoreCase))
              ?? Devices.FirstOrDefault(device => string.Equals(device.Name, key, StringComparison.OrdinalIgnoreCase));
    }
}
