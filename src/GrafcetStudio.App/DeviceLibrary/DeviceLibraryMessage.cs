using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Serialization;
using GrafcetStudio.CodeGen.Runtime.Models;

namespace GrafcetStudio.App.DeviceLibrary;

/// <summary>Bridge names of the Device Library editor; the web side (device-library-ui.ts) uses the same.</summary>
public static class DeviceLibraryBridge
{
    public const string LoadMessage = "LOAD_DEVICE_LIBRARY";
    public const string ValidateMessage = "VALIDATE_DEVICE_LIBRARY";
    public const string SaveMessage = "SAVE_DEVICE_LIBRARY";

    public const string LoadedCallback = "receiveDeviceLibrary";
    public const string IssuesCallback = "receiveDeviceLibraryIssues";
    public const string SavedCallback = "receiveDeviceLibrarySaved";
}

/// <summary>JSON exchanged with the web side's Device Library editor. Property names are camelCase.</summary>
public static class DeviceLibraryMessage
{
    private static readonly JsonSerializerOptions Options = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    // A Code typed as "abc" or 1.5 arrives as null and is reported by the validator, not as a parse failure.
    private static readonly JsonSerializerOptions ParseOptions = new() { Converters = { new LenientIntConverter() } };

    /// <summary>receiveDeviceLibrary: the library as read from the file (not yet normalized for saving).</summary>
    public static string Loaded(string requestId, DeviceLibraryLoadResult result) =>
        JsonSerializer.Serialize(new
        {
            requestId,
            ok = result.Ok,
            path = result.Path,
            exists = result.Exists,
            hash = result.Hash,
            library = JsonSerializer.SerializeToNode(result.Library),
            unknownKeys = result.UnknownKeys,
            error = result.Error
        }, Options);

    public static string LoadFailed(string requestId, string path, string error)
        => Loaded(requestId, new DeviceLibraryLoadResult(false, path, false, string.Empty, new DeviceLibraryRoot(), Array.Empty<string>(), error));

    /// <summary>receiveDeviceLibraryIssues.</summary>
    public static string Issues(string requestId, IReadOnlyList<DeviceLibraryIssue> issues, string error = "") =>
        JsonSerializer.Serialize(new { requestId, issues = IssueList(issues), error }, Options);

    /// <summary>receiveDeviceLibrarySaved.</summary>
    public static string Saved(string requestId, DeviceLibrarySaveResult result) =>
        JsonSerializer.Serialize(new
        {
            requestId,
            ok = result.Ok,
            hash = result.Hash,
            backupPath = result.BackupPath,
            issues = IssueList(result.Issues),
            error = result.Error
        }, Options);

    public static string SaveFailed(string requestId, string error)
        => Saved(requestId, new DeviceLibrarySaveResult(false, string.Empty, string.Empty, Array.Empty<DeviceLibraryIssue>(), error));

    /// <summary>The "library" object sent by the editor, in Devices.json form.</summary>
    public static DeviceLibraryRoot ParseLibrary(string json)
        => string.IsNullOrWhiteSpace(json)
            ? new DeviceLibraryRoot()
            : JsonSerializer.Deserialize<DeviceLibraryRoot>(json, ParseOptions) ?? new DeviceLibraryRoot();

    /// <summary>The "structSignals" object sent by the editor: Struct Data name → leaf signal paths.</summary>
    public static IReadOnlyDictionary<string, IReadOnlySet<string>> ParseStructSignals(string json)
    {
        var map = new Dictionary<string, IReadOnlySet<string>>(StringComparer.OrdinalIgnoreCase);
        if (string.IsNullOrWhiteSpace(json)) return map;
        var parsed = JsonSerializer.Deserialize<Dictionary<string, List<string?>?>>(json) ?? new();
        foreach (var (name, signals) in parsed)
        {
            var set = new HashSet<string>((signals ?? new List<string?>()).Select(DeviceLibraryFile.Clean).Where(signal => signal.Length > 0), StringComparer.Ordinal);
            map.TryAdd(name.Trim(), set);
        }
        return map;
    }

    private static List<object> IssueList(IReadOnlyList<DeviceLibraryIssue> issues)
        => issues.Select(issue => (object)new
        {
            issue.DeviceIndex,
            issue.DeviceId,
            issue.Command,
            issue.Field,
            issue.Row,
            issue.Level,
            issue.Message
        }).ToList();

    private sealed class LenientIntConverter : JsonConverter<int?>
    {
        public override bool HandleNull => true;

        public override int? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            switch (reader.TokenType)
            {
                case JsonTokenType.Number:
                    return reader.TryGetInt32(out var number) ? number : null;
                case JsonTokenType.String:
                    return int.TryParse(reader.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed) ? parsed : null;
                case JsonTokenType.StartObject:
                case JsonTokenType.StartArray:
                    reader.Skip();
                    return null;
                default:
                    return null;
            }
        }

        public override void Write(Utf8JsonWriter writer, int? value, JsonSerializerOptions options)
        {
            if (value is { } number) writer.WriteNumberValue(number);
            else writer.WriteNullValue();
        }
    }
}
