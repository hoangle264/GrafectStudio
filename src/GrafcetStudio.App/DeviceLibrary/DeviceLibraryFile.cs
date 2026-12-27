using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using GrafcetStudio.CodeGen.Runtime.Models;

namespace GrafcetStudio.App.DeviceLibrary;

/// <summary>
/// Reads and writes Devices.json. Reading is the one place the file is parsed: code generation and the
/// Device Library editor both go through <see cref="Parse"/>. Writing keeps only the keys
/// <see cref="DeviceLibraryRoot"/> reads, fills empty labels, and drops empty interlock / complete / error / monitor.
/// </summary>
public static class DeviceLibraryFile
{
    public const string DefaultRequiredState = "ON";
    public const string BackupExtension = ".bak";
    public const string TempExtension = ".tmp";

    private static readonly JsonSerializerOptions WriteOptions = new()
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private static readonly UTF8Encoding Utf8NoBom = new(encoderShouldEmitUTF8Identifier: false);

    // Keys DeviceLibrary.cs reads, per JSON object level; anything else is dropped on save.
    private static readonly HashSet<string> RootKeys = new(StringComparer.Ordinal) { "devices" };
    private static readonly HashSet<string> DeviceKeys = new(StringComparer.Ordinal) { "deviceId", "name", "commands", "error", "monitor" };
    private static readonly HashSet<string> CommandKeys = new(StringComparer.Ordinal) { "actionLabel", "driveSignal", "valueSignal", "dataType", "complete", "interlock" };
    private static readonly HashSet<string> InterlockKeys = new(StringComparer.Ordinal) { "signal", "label", "requiredState" };
    private static readonly HashSet<string> CompleteKeys = new(StringComparer.Ordinal) { "sensor", "sensorLabel", "value" };
    private static readonly HashSet<string> ErrorKeys = new(StringComparer.Ordinal) { "errorSignal", "errorIdSignal", "codes" };
    private static readonly HashSet<string> CodeKeys = new(StringComparer.Ordinal) { "id", "code", "message" };

    public const string MonitorSymbolKey = "symbol";

    /// <summary>Symbols of the monitoring screens; device-library.ts (MONITOR_SYMBOLS) has the same, with their signals.</summary>
    public static readonly IReadOnlySet<string> MonitorSymbols =
        new HashSet<string>(StringComparer.Ordinal) { "cylinder", "servo", "robot", "pump", "mixer", "valve" };

    /// <summary>Parses Devices.json text. Throws <see cref="JsonException"/> when it is not a valid library.</summary>
    public static DeviceLibraryRoot Parse(string json)
        => JsonSerializer.Deserialize<DeviceLibraryRoot>(json) ?? new DeviceLibraryRoot();

    /// <summary>Reads and parses a Devices.json file. Throws on IO errors and invalid JSON.</summary>
    public static DeviceLibraryRoot Read(string path) => Parse(File.ReadAllText(path));

    /// <summary>SHA-256 of the file bytes, lower-case hex.</summary>
    public static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();

    /// <summary>Hash of the file on disk; empty when it does not exist.</summary>
    public static string HashOf(string path) => File.Exists(path) ? Hash(File.ReadAllBytes(path)) : string.Empty;

    /// <summary>Text of file bytes, honouring a byte-order mark like <see cref="File.ReadAllText(string)"/>.</summary>
    public static string Decode(byte[] bytes)
    {
        using var reader = new StreamReader(new MemoryStream(bytes), Encoding.UTF8, detectEncodingFromByteOrderMarks: true);
        return reader.ReadToEnd();
    }

    /// <summary>
    /// Keys in the file that <see cref="DeviceLibraryRoot"/> does not read (e.g. "version", "Cylinder.errors"),
    /// which saving drops. Invalid JSON yields none: parsing reports that.
    /// </summary>
    public static IReadOnlyList<string> FindUnknownKeys(string json)
    {
        var found = new List<string>();
        JsonDocument document;
        try { document = JsonDocument.Parse(json); }
        catch (JsonException) { return found; }

        using (document)
        {
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return found;
            Collect(root, RootKeys, string.Empty, found);
            if (!root.TryGetProperty("devices", out var devices) || devices.ValueKind != JsonValueKind.Array) return found;

            var index = 0;
            foreach (var device in devices.EnumerateArray())
            {
                var devicePath = DevicePath(device, index++);
                if (device.ValueKind != JsonValueKind.Object) continue;
                Collect(device, DeviceKeys, devicePath, found);

                if (device.TryGetProperty("commands", out var commands) && commands.ValueKind == JsonValueKind.Object)
                {
                    foreach (var command in commands.EnumerateObject())
                    {
                        var commandPath = $"{devicePath}.commands.{command.Name}";
                        if (command.Value.ValueKind != JsonValueKind.Object) continue;
                        Collect(command.Value, CommandKeys, commandPath, found);
                        CollectChild(command.Value, "interlock", InterlockKeys, commandPath, found);
                        CollectChild(command.Value, "complete", CompleteKeys, commandPath, found);
                    }
                }

                if (device.TryGetProperty("error", out var error) && error.ValueKind == JsonValueKind.Object)
                {
                    Collect(error, ErrorKeys, $"{devicePath}.error", found);
                    if (error.TryGetProperty("codes", out var codes) && codes.ValueKind == JsonValueKind.Array)
                    {
                        var codeIndex = 0;
                        foreach (var code in codes.EnumerateArray())
                        {
                            if (code.ValueKind == JsonValueKind.Object) Collect(code, CodeKeys, $"{devicePath}.error.codes[{codeIndex}]", found);
                            codeIndex++;
                        }
                    }
                }
            }
        }
        return found;
    }

    /// <summary>The library as it is written to disk (see <see cref="ToJsonNode"/>), UTF-8 without BOM.</summary>
    public static byte[] Serialize(DeviceLibraryRoot root)
        => Utf8NoBom.GetBytes(ToJsonNode(root).ToJsonString(WriteOptions) + Environment.NewLine);

    /// <summary>
    /// The library in file form: only the keys DeviceLibrary.cs reads, values trimmed, empty labels filled
    /// ("&lt;Name&gt; &lt;Command&gt;", "... Interlock", "... Complete"), requiredState defaulting to ON;
    /// interlock / complete only with a signal, valueSignal / dataType only for value commands, error only
    /// with at least one code.
    /// </summary>
    public static JsonObject ToJsonNode(DeviceLibraryRoot root)
    {
        var devices = new JsonArray();
        foreach (var device in root.Devices.Where(device => device is not null)) devices.Add(DeviceNode(device));
        return new JsonObject { ["devices"] = devices };
    }

    /// <summary>A value command writes a register: it has a value signal or a data type.</summary>
    public static bool IsValueKind(DeviceCommand command)
        => !string.IsNullOrWhiteSpace(command.ValueSignal) || !string.IsNullOrWhiteSpace(command.DataType);

    /// <summary>"&lt;Name&gt; &lt;Command&gt;" with the command's first letter upper-cased, e.g. "Cylinder Extend".</summary>
    public static string DefaultActionLabel(DeviceLibraryEntry device, string commandName)
    {
        var name = DisplayName(device);
        var command = Clean(commandName);
        if (command.Length > 0) command = char.ToUpperInvariant(command[0]) + command[1..];
        return $"{name} {command}".Trim();
    }

    private static JsonObject DeviceNode(DeviceLibraryEntry device)
    {
        var commands = new JsonObject();
        foreach (var (name, command) in device.Commands)
        {
            // A repeated name cannot be saved (the validator blocks it); keep the first.
            var key = Clean(name);
            if (command is not null && !commands.ContainsKey(key)) commands[key] = CommandNode(device, key, command);
        }

        var node = new JsonObject
        {
            ["deviceId"] = Clean(device.DeviceId),
            ["name"] = DisplayName(device),
            ["commands"] = commands
        };
        if (device.Error is { Codes: { Count: > 0 } } error) node["error"] = ErrorNode(error);
        if (MonitorSymbol(device).Length > 0) node["monitor"] = MonitorNode(device);
        return node;
    }

    /// <summary>Symbol of the device type on the monitoring screens; empty = worked out from its signals.</summary>
    public static string MonitorSymbol(DeviceLibraryEntry device)
        => device.Monitor is { } monitor && monitor.TryGetValue(MonitorSymbolKey, out var symbol) ? Clean(symbol) : string.Empty;

    /// <summary>Signals of the monitor section that are filled in, by key.</summary>
    public static IEnumerable<KeyValuePair<string, string>> MonitorSignals(DeviceLibraryEntry device)
        => (device.Monitor ?? new Dictionary<string, string?>())
            .Where(pair => pair.Key != MonitorSymbolKey && !string.IsNullOrWhiteSpace(pair.Value))
            .Select(pair => KeyValuePair.Create(pair.Key, Clean(pair.Value)));

    private static JsonObject MonitorNode(DeviceLibraryEntry device)
    {
        var node = new JsonObject { [MonitorSymbolKey] = MonitorSymbol(device) };
        foreach (var (key, signal) in MonitorSignals(device)) node[key] = signal;
        return node;
    }

    private static JsonObject CommandNode(DeviceLibraryEntry device, string name, DeviceCommand command)
    {
        var label = DefaultActionLabel(device, name);
        var node = new JsonObject { ["actionLabel"] = Or(command.ActionLabel, label) };
        if (!string.IsNullOrWhiteSpace(command.DriveSignal)) node["driveSignal"] = Clean(command.DriveSignal);
        if (IsValueKind(command))
        {
            node["valueSignal"] = Clean(command.ValueSignal);
            node["dataType"] = Clean(command.DataType);
        }
        if (command.Interlock is { } interlock && !string.IsNullOrWhiteSpace(interlock.Signal))
        {
            node["interlock"] = new JsonObject
            {
                ["signal"] = Clean(interlock.Signal),
                ["label"] = Or(interlock.Label, $"{label} Interlock"),
                ["requiredState"] = Or(interlock.RequiredState, DefaultRequiredState)
            };
        }
        if (command.Complete is { } complete && !string.IsNullOrWhiteSpace(complete.Sensor))
        {
            var completeNode = new JsonObject
            {
                ["sensor"] = Clean(complete.Sensor),
                ["sensorLabel"] = Or(complete.SensorLabel, $"{label} Complete")
            };
            if (complete.Value is not null) completeNode["value"] = complete.Value;
            node["complete"] = completeNode;
        }
        return node;
    }

    private static JsonObject ErrorNode(DeviceErrorSignals error)
    {
        var codes = new JsonArray();
        foreach (var code in error.Codes.Where(code => code is not null))
        {
            codes.Add(new JsonObject
            {
                ["id"] = Clean(code.Id),
                ["code"] = code.Code,
                ["message"] = code.Message ?? string.Empty
            });
        }
        return new JsonObject
        {
            ["errorSignal"] = Clean(error.ErrorSignal),
            ["errorIdSignal"] = Clean(error.ErrorIdSignal),
            ["codes"] = codes
        };
    }

    private static string DisplayName(DeviceLibraryEntry device)
        => Or(device.Name, Clean(device.DeviceId));

    /// <summary>Trimmed text; null reads as empty.</summary>
    public static string Clean(string? value) => value?.Trim() ?? string.Empty;

    private static string Or(string? value, string fallback)
        => string.IsNullOrWhiteSpace(value) ? fallback : value;

    private static string DevicePath(JsonElement device, int index)
        => device.ValueKind == JsonValueKind.Object
           && device.TryGetProperty("deviceId", out var id)
           && id.ValueKind == JsonValueKind.String
           && !string.IsNullOrWhiteSpace(id.GetString())
            ? id.GetString()!.Trim()
            : $"devices[{index}]";

    private static void CollectChild(JsonElement parent, string key, HashSet<string> known, string path, List<string> found)
    {
        if (parent.TryGetProperty(key, out var child) && child.ValueKind == JsonValueKind.Object)
            Collect(child, known, $"{path}.{key}", found);
    }

    private static void Collect(JsonElement element, HashSet<string> known, string path, List<string> found)
    {
        found.AddRange(element.EnumerateObject()
            .Where(property => !known.Contains(property.Name))
            .Select(property => path.Length == 0 ? property.Name : $"{path}.{property.Name}"));
    }
}
