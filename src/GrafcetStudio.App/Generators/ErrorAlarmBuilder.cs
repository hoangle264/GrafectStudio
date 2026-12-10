using GrafcetStudio.CodeGen.Runtime.Models;
using GrafcetStudio.Domain.Models;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;

namespace GrafcetStudio.App.Generators;

/// <summary>
/// One Alarm row: <see cref="Active"/> is on while the device's Error is on and its ErrorID
/// <see cref="CompareOp"/> <see cref="ErrorCode"/>; the Alarm function is then called for the row.
/// </summary>
public sealed record AlarmBinding(
    string Name,
    string Device,
    string DeviceType,
    string ErrorName,
    int ErrorCode,
    string CompareOp,
    string Message,
    string ErrorSignal,
    string ErrorIdSignal,
    string Active,
    IDictionary<string, string> SignalAddresses);

public sealed class AlarmBuildResult
{
    public List<AlarmBinding> Alarms { get; } = new();

    /// <summary>Problems that make Error.mnm wrong; generation stops.</summary>
    public List<string> Errors { get; } = new();

    /// <summary>Generation continues.</summary>
    public List<string> Warnings { get; } = new();
}

/// <summary>
/// Resolves the alarms of Error.mnm. An Alarm is a variable of a Struct Data type that has the app-only members
/// <see cref="DeviceField"/> (label of the device raising the error) and <see cref="ErrorField"/> (name of one of
/// that device type's errors), optionally <see cref="CompareField"/> (how ErrorID is compared, default "="), and
/// a PLC member <see cref="ActiveField"/> that the generated rung drives. The device's type names its Error /
/// ErrorID signals and its errors in the device library (Devices.json,
/// <c>"error": { "errorSignal", "errorIdSignal", "codes": [{ "id", "code", "message" }] }</c>), so one template
/// serves every device type. Expects a payload after <see cref="CodegenPayload.EnrichVariables"/>.
/// </summary>
public static class ErrorAlarmBuilder
{
    public const string DeviceField = "Device";
    public const string ErrorField = "Error";
    public const string CompareField = "Compare";
    public const string ActiveField = "Active";

    /// <summary>Values allowed in <see cref="CompareField"/>; empty means "=".</summary>
    public static readonly IReadOnlyList<string> CompareOperators = new[] { "=", "<", ">", "<=", ">=" };

    private const int MaxListed = 10;

    /// <summary>Loads the device library from <see cref="CodegenPayload.DeviceLibraryPath"/>, then builds.</summary>
    public static AlarmBuildResult Build(CodegenPayload payload)
    {
        var library = LoadLibrary(payload.DeviceLibraryPath, out var loadError);
        // Without the library no alarm resolves; that only matters when there are alarms. Otherwise the
        // library is still read, so device errors without any Alarm are reported.
        if (library is null && !AlarmVariables(payload).Any()) return new AlarmBuildResult();
        return Build(payload, library, loadError);
    }

    public static AlarmBuildResult Build(CodegenPayload payload, DeviceLibraryRoot library) => Build(payload, library, null);

    /// <param name="library">null when it could not be loaded: the Alarm fields are still checked.</param>
    private static AlarmBuildResult Build(CodegenPayload payload, DeviceLibraryRoot? library, string? loadError)
    {
        var result = new AlarmBuildResult();
        var variables = payload.Variables ?? new List<DeviceVariable>();
        var deviceTypes = payload.DeviceTypes ?? new List<DeviceType>();

        foreach (var type in AlarmTypes(deviceTypes))
        {
            var notAppOnly = new[] { DeviceField, ErrorField, CompareField }
                .Where(field => FindSignal(type, field) is { AppOnly: false })
                .ToList();
            if (notAppOnly.Count > 0)
            {
                result.Errors.Add($"Struct Data \"{type.Name}\": {string.Join(" and ", notAppOnly)} must be App only (VarType App in the StructData sheet, then Sync from Excel).");
            }
            var active = FindSignal(type, ActiveField);
            if (active is null)
            {
                result.Errors.Add($"Struct Data \"{type.Name}\": add the member {ActiveField} (Bool) that Error.mnm drives.");
            }
            else if (active.AppOnly)
            {
                result.Errors.Add($"Struct Data \"{type.Name}\": {ActiveField} is a PLC member; its VarType cannot be App.");
            }
        }
        if (result.Errors.Count > 0) return result;

        var variablesByLabel = variables
            .Where(variable => !string.IsNullOrWhiteSpace(variable.Label))
            .GroupBy(variable => variable.Label.Trim(), StringComparer.OrdinalIgnoreCase)
            .ToDictionary(group => group.Key, group => group.First(), StringComparer.OrdinalIgnoreCase);
        var watched = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var unaddressed = new List<string>();
        var typeErrors = new List<string>();

        foreach (var alarm in AlarmVariables(payload))
        {
            var deviceLabel = Value(alarm, DeviceField);
            var errorName = Value(alarm, ErrorField);
            var compareText = Value(alarm, CompareField);
            var compare = compareText.Length == 0 ? "=" : compareText;
            var compareOk = CompareOperators.Contains(compare);

            if (errorName.Length == 0)
            {
                result.Errors.Add($"Alarm \"{alarm.Label}\": {ErrorField} is empty.");
            }
            if (!compareOk)
            {
                result.Errors.Add($"Alarm \"{alarm.Label}\": {CompareField} \"{compareText}\" is not one of {string.Join(" ", CompareOperators)}.");
            }
            if (deviceLabel.Length == 0)
            {
                result.Errors.Add($"Alarm \"{alarm.Label}\": {DeviceField} is empty.");
                continue;
            }
            if (!variablesByLabel.TryGetValue(deviceLabel, out var device))
            {
                result.Errors.Add($"Alarm \"{alarm.Label}\": {DeviceField} \"{deviceLabel}\" does not exist.");
                continue;
            }
            if (errorName.Length > 0 && compareOk)
            {
                var key = $"{device.Label}.{errorName} {compare}";
                if (watched.TryGetValue(key, out var otherAlarm))
                {
                    result.Errors.Add($"Alarm \"{alarm.Label}\": {device.Label} {errorName} ({compare}) is already watched by \"{otherAlarm}\".");
                    continue;
                }
                watched[key] = alarm.Label;
            }
            if (library is null) continue;

            var error = library.FindByTypeName(device.Format)?.Error;
            if (error is null || !error.IsComplete)
            {
                typeErrors.Add($"Device type \"{device.Format}\" (used by {DeviceField} \"{device.Label}\") has no complete \"error\" section (errorSignal, errorIdSignal) in Devices.json.");
                continue;
            }
            var codeProblems = CodeProblems(device.Format, error);
            if (codeProblems.Count > 0)
            {
                typeErrors.AddRange(codeProblems);
                continue;
            }

            var deviceType = FindType(deviceTypes, device.Format);
            var errorAddress = ResolveSignal(device, deviceType, deviceTypes, error.ErrorSignal, "errorSignal", typeErrors, unaddressed);
            var errorIdAddress = ResolveSignal(device, deviceType, deviceTypes, error.ErrorIdSignal, "errorIdSignal", typeErrors, unaddressed);
            if (errorAddress is null || errorIdAddress is null || errorName.Length == 0 || !compareOk) continue;

            var code = error.Codes.FirstOrDefault(item => string.Equals(item.Id.Trim(), errorName, StringComparison.OrdinalIgnoreCase));
            if (code is null)
            {
                result.Errors.Add($"Alarm \"{alarm.Label}\": {ErrorField} \"{errorName}\" is not an error of \"{device.Format}\" in Devices.json ({string.Join(", ", error.Codes.Select(item => item.Id))}).");
                continue;
            }

            var active = ActiveAddress(alarm);
            if (string.Equals(active, errorAddress, StringComparison.OrdinalIgnoreCase)
                || string.Equals(active, errorIdAddress, StringComparison.OrdinalIgnoreCase))
            {
                result.Errors.Add($"Alarm \"{alarm.Label}\": {ActiveField} \"{active}\" is the device's own error signal; Error.mnm drives {ActiveField}, so give it the Alarm's own address or leave it empty.");
                continue;
            }

            result.Alarms.Add(new AlarmBinding(
                alarm.Label,
                device.Label,
                device.Format,
                code.Id.Trim(),
                code.Code!.Value,
                compare,
                code.Message,
                errorAddress,
                errorIdAddress,
                active,
                new Dictionary<string, string>(alarm.SignalAddresses, StringComparer.OrdinalIgnoreCase)));
        }

        if (library is null)
        {
            result.Errors.Add(loadError ?? "Device library is not loaded; it is needed to resolve the Alarm devices in Error.mnm.");
            return result;
        }

        result.Errors.AddRange(typeErrors.Distinct());
        if (unaddressed.Count > 0)
        {
            result.Warnings.Add($"Error.mnm: {Listed(unaddressed.Distinct().ToList())} have no address; the variable name is used instead.");
        }

        AddUncoveredDeviceWarning(result, variables, library);
        return result;
    }

    /// <summary>Codes that cannot be matched: empty or repeated id, missing ErrorID value; none at all.</summary>
    private static List<string> CodeProblems(string typeName, DeviceErrorSignals error)
    {
        var problems = new List<string>();
        if (error.Codes.Count == 0)
        {
            problems.Add($"Device type \"{typeName}\" has no error \"codes\" in Devices.json.");
            return problems;
        }
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var code in error.Codes)
        {
            var id = code.Id?.Trim() ?? string.Empty;
            if (id.Length == 0)
            {
                problems.Add($"Devices.json \"{typeName}\": an error code has no \"id\" (its name, e.g. \"ExtendNG\").");
                continue;
            }
            if (!seen.Add(id)) problems.Add($"Devices.json \"{typeName}\": error \"{id}\" is listed twice.");
            if (code.Code is null) problems.Add($"Devices.json \"{typeName}\": error \"{id}\" has no \"code\" (its ErrorID value).");
        }
        return problems;
    }

    /// <summary>Errors of devices (type with an error section) that no Alarm watches, e.g. "CY02.RetractNG".</summary>
    private static void AddUncoveredDeviceWarning(AlarmBuildResult result, IList<DeviceVariable> variables, DeviceLibraryRoot library)
    {
        var covered = new HashSet<string>(result.Alarms.Select(alarm => $"{alarm.Device}.{alarm.ErrorName}"), StringComparer.OrdinalIgnoreCase);
        var uncovered = variables
            .Where(variable => !string.IsNullOrWhiteSpace(variable.Label))
            .SelectMany(variable => library.FindByTypeName(variable.Format)?.Error is { IsComplete: true } error
                ? error.Codes.Where(code => !string.IsNullOrWhiteSpace(code.Id)).Select(code => $"{variable.Label}.{code.Id.Trim()}")
                : Enumerable.Empty<string>())
            .Where(fault => !covered.Contains(fault))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        if (uncovered.Count == 0) return;
        var hint = result.Alarms.Count == 0
            ? $" No Alarm found: an Alarm is a variable of a Struct Data with the App members {DeviceField} and {ErrorField}."
            : string.Empty;
        result.Warnings.Add($"Error.mnm: {uncovered.Count} device error(s) in Devices.json have no Alarm: {Listed(uncovered)}.{hint}");
    }

    private static string? ResolveSignal(
        DeviceVariable device,
        DeviceType? deviceType,
        IList<DeviceType> deviceTypes,
        string signalPath,
        string key,
        List<string> typeErrors,
        List<string> unaddressed)
    {
        var path = signalPath.Trim();
        var leaf = deviceType is null
            ? null
            : StructNesting.FlattenLeaves(deviceType, deviceTypes)
                .FirstOrDefault(item => string.Equals(item.Path, path, StringComparison.OrdinalIgnoreCase));
        if (leaf is null || leaf.Signal.AppOnly)
        {
            typeErrors.Add($"Devices.json \"{device.Format}\" error.{key} \"{path}\" is not a signal of Struct Data \"{device.Format}\".");
            return null;
        }

        var fallback = $"{device.Label}.{leaf.Path}";
        var address = device.SignalAddresses
            .FirstOrDefault(pair => string.Equals(pair.Key, leaf.Path, StringComparison.OrdinalIgnoreCase)).Value?.Trim();
        // EnrichVariables fills a missing address with the label path; both mean "no address".
        if (string.IsNullOrWhiteSpace(address) || string.Equals(address, fallback, StringComparison.OrdinalIgnoreCase))
        {
            unaddressed.Add(fallback);
            return fallback;
        }
        return address;
    }

    /// <summary>The Alarm's own Active operand: its address, else (no address) the label path, e.g. "Err1.Active".</summary>
    private static string ActiveAddress(DeviceVariable alarm)
    {
        var address = Value(alarm, ActiveField);
        return address.Length > 0 ? address : $"{alarm.Label}.{ActiveField}";
    }

    private static IEnumerable<DeviceType> AlarmTypes(IEnumerable<DeviceType> deviceTypes)
        => deviceTypes.Where(type => FindSignal(type, DeviceField) is not null && FindSignal(type, ErrorField) is not null);

    private static IEnumerable<DeviceVariable> AlarmVariables(CodegenPayload payload)
    {
        var alarmTypeNames = new HashSet<string>(
            AlarmTypes(payload.DeviceTypes ?? new List<DeviceType>()).Select(type => type.Name),
            StringComparer.OrdinalIgnoreCase);
        return (payload.Variables ?? new List<DeviceVariable>())
            .Where(variable => !string.IsNullOrWhiteSpace(variable.Label) && alarmTypeNames.Contains(variable.Format ?? string.Empty));
    }

    private static DeviceSignal? FindSignal(DeviceType type, string name)
        => (type.Signals ?? new List<DeviceSignal>()).FirstOrDefault(signal =>
            string.Equals(signal.Name, name, StringComparison.OrdinalIgnoreCase)
            || string.Equals(signal.Id, name, StringComparison.OrdinalIgnoreCase));

    private static DeviceType? FindType(IEnumerable<DeviceType> deviceTypes, string? name)
        => string.IsNullOrWhiteSpace(name)
            ? null
            : deviceTypes.FirstOrDefault(type => string.Equals(type.Name, name.Trim(), StringComparison.OrdinalIgnoreCase));

    private static string Value(DeviceVariable variable, string field)
        => variable.SignalAddresses
            .FirstOrDefault(pair => string.Equals(pair.Key, field, StringComparison.OrdinalIgnoreCase)).Value?.Trim() ?? string.Empty;

    private static string Listed(IList<string> items)
        => string.Join(", ", items.Take(MaxListed)) + (items.Count > MaxListed ? $" and {items.Count - MaxListed} more" : string.Empty);

    private static DeviceLibraryRoot? LoadLibrary(string? path, out string? error)
    {
        error = null;
        if (string.IsNullOrWhiteSpace(path))
        {
            error = "Device library path is not set; it is needed to resolve the Alarm devices in Error.mnm.";
            return null;
        }
        if (!File.Exists(path))
        {
            error = $"Device library not found: '{path}'; it is needed to resolve the Alarm devices in Error.mnm.";
            return null;
        }
        try
        {
            return JsonSerializer.Deserialize<DeviceLibraryRoot>(File.ReadAllText(path)) ?? new DeviceLibraryRoot();
        }
        catch (Exception ex) when (ex is JsonException or IOException or UnauthorizedAccessException)
        {
            error = $"Device library '{path}' cannot be read: {ex.Message}";
            return null;
        }
    }
}
