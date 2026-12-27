using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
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

    /// <summary>Value command data type: INT (default, Keyence MOV) or DINT (MOV.L), UDINT/DWORD (MOV.D), REAL (MOV.F), ...</summary>
    [JsonPropertyName("dataType")]
    public string DataType { get; init; } = string.Empty;

    [JsonIgnore]
    public bool IsValueCommand => !string.IsNullOrWhiteSpace(ValueSignal);

    [JsonPropertyName("complete")]
    public DeviceCommandComplete? Complete { get; init; }

    [JsonPropertyName("interlock")]
    public DeviceCommandInterlock? Interlock { get; init; }
}

/// <summary>One fault of a device type: a name an Alarm picks (its Error field) and the ErrorID value it stands for.</summary>
public class DeviceErrorCode
{
    /// <summary>Name of the fault, e.g. "ExtendNG"; unique within the type. A number (old format) reads as text.</summary>
    [JsonPropertyName("id")]
    [JsonConverter(typeof(TextOrNumberConverter))]
    public string Id { get; init; } = string.Empty;

    /// <summary>The ErrorID value; null when missing from Devices.json.</summary>
    [JsonPropertyName("code")]
    public int? Code { get; init; }

    [JsonPropertyName("message")]
    public string Message { get; init; } = string.Empty;
}

/// <summary>Reads a JSON string or number as text, so an old numeric id does not make the whole library unreadable.</summary>
public sealed class TextOrNumberConverter : JsonConverter<string>
{
    public override string Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        => reader.TokenType switch
        {
            JsonTokenType.String => reader.GetString() ?? string.Empty,
            JsonTokenType.Number => reader.TryGetInt64(out var whole)
                ? whole.ToString(System.Globalization.CultureInfo.InvariantCulture)
                : reader.GetDouble().ToString(System.Globalization.CultureInfo.InvariantCulture),
            JsonTokenType.Null => string.Empty,
            _ => throw new JsonException($"Expected text or a number, found {reader.TokenType}.")
        };

    public override void Write(Utf8JsonWriter writer, string value, JsonSerializerOptions options) => writer.WriteStringValue(value);
}

/// <summary>
/// PLCopen-style error outputs of a device type: one BOOL Error and one ErrorID code. Signal values are
/// paths in the type's Struct Data (e.g. "Status.Error"), resolved per device to its real addresses;
/// <see cref="Codes"/> names the faults an Alarm may watch.
/// </summary>
public class DeviceErrorSignals
{
    [JsonPropertyName("errorSignal")]
    public string ErrorSignal { get; init; } = string.Empty;

    [JsonPropertyName("errorIdSignal")]
    public string ErrorIdSignal { get; init; } = string.Empty;

    [JsonPropertyName("codes")]
    public IList<DeviceErrorCode> Codes { get; init; } = new List<DeviceErrorCode>();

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

    /// <summary>
    /// Optional: "symbol" and the signals that tell its state on the monitoring screens (device-library.ts,
    /// MONITOR_SYMBOLS). Only the web side reads it; code generation does not.
    /// </summary>
    [JsonPropertyName("monitor")]
    public IDictionary<string, string?>? Monitor { get; init; }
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
