using GrafcetStudio.CodeGen.Runtime.Models;
using GrafcetStudio.Domain.Models;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;

namespace GrafcetStudio.App.Generators;

/// <summary>One FB Alarm instance, active while the device's Error is on and ErrorID <see cref="CompareOp"/> <see cref="ErrorCode"/>.</summary>
public sealed record AlarmBinding(
    string Name,
    string FunctionName,
    string Device,
    string DeviceType,
    string Error,
    string ErrorId,
    int ErrorCode,
    string CompareOp,
    string Message,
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
/// Resolves the alarms of Error.mnm. An Alarm is an instance of a Struct Data type that has the app-only
/// members <see cref="FunctionNameField"/> (FB Alarm instance name), <see cref="DeviceField"/> (label of the
/// device raising the error) and <see cref="ErrorCodeField"/> (the ErrorID value it watches). The device's type
/// names its Error / ErrorID signals and its valid codes in the device library (Devices.json,
/// <c>"error": { "errorSignal", "errorIdSignal", "codes": [{ "id", "message" }] }</c>), so one template serves
/// every device type. Expects a payload after <see cref="CodegenPayload.EnrichVariables"/>.
/// </summary>
public static class ErrorAlarmBuilder
{
    public const string FunctionNameField = "FunctionName";
    public const string DeviceField = "Device";
    public const string ErrorCodeField = "ErrorCode";

    private static readonly string[] AppOnlyFields = { FunctionNameField, DeviceField, ErrorCodeField };

    private const int MaxListed = 10;

    /// <summary>Loads the device library from <see cref="CodegenPayload.DeviceLibraryPath"/>, then builds.</summary>
    public static AlarmBuildResult Build(CodegenPayload payload)
    {
        var library = LoadLibrary(payload.DeviceLibraryPath, out var loadError);
        // Without the library no alarm resolves; that only matters when there are alarms. Otherwise the
        // library is still read, so device error codes without any Alarm are reported.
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
            var missing = AppOnlyFields.Where(field => FindSignal(type, field) is null).ToList();
            if (missing.Count > 0)
            {
                result.Errors.Add($"Struct Data \"{type.Name}\": add the App only member(s) {string.Join(" and ", missing)}.");
            }
            var notAppOnly = AppOnlyFields.Where(field => FindSignal(type, field) is { AppOnly: false }).ToList();
            if (notAppOnly.Count > 0)
            {
                result.Errors.Add($"Struct Data \"{type.Name}\": mark {string.Join(" and ", notAppOnly)} as App only.");
            }
        }
        if (result.Errors.Count > 0) return result;

        var variablesByLabel = variables
            .Where(variable => !string.IsNullOrWhiteSpace(variable.Label))
            .GroupBy(variable => variable.Label.Trim(), StringComparer.OrdinalIgnoreCase)
            .ToDictionary(group => group.Key, group => group.First(), StringComparer.OrdinalIgnoreCase);
        var functionNames = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var faults = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var unaddressed = new List<string>();
        var typeErrors = new List<string>();

        foreach (var alarm in AlarmVariables(payload))
        {
            var functionName = Value(alarm, FunctionNameField);
            var deviceLabel = Value(alarm, DeviceField);
            var codeText = Value(alarm, ErrorCodeField);
            var hasCode = int.TryParse(codeText, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var errorCode);

            if (codeText.Length == 0)
            {
                result.Errors.Add($"Alarm \"{alarm.Label}\": {ErrorCodeField} is empty.");
            }
            else if (!hasCode)
            {
                result.Errors.Add($"Alarm \"{alarm.Label}\": {ErrorCodeField} \"{codeText}\" is not a whole number.");
            }

            if (functionName.Length == 0)
            {
                result.Errors.Add($"Alarm \"{alarm.Label}\": {FunctionNameField} is empty.");
            }
            else if (functionNames.TryGetValue(functionName, out var firstAlarm))
            {
                result.Errors.Add($"Alarm \"{alarm.Label}\": {FunctionNameField} \"{functionName}\" is already used by \"{firstAlarm}\".");
            }
            else
            {
                functionNames[functionName] = alarm.Label;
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
            if (hasCode)
            {
                var fault = $"{device.Label} #{errorCode}";
                if (faults.TryGetValue(fault, out var otherAlarm))
                {
                    result.Errors.Add($"Alarm \"{alarm.Label}\": {DeviceField} \"{device.Label}\" {ErrorCodeField} {errorCode} is already watched by \"{otherAlarm}\".");
                    continue;
                }
                faults[fault] = alarm.Label;
            }
            if (library is null) continue;

            var error = library.FindByTypeName(device.Format)?.Error;
            if (error is null || !error.IsComplete)
            {
                typeErrors.Add($"Device type \"{device.Format}\" (used by {DeviceField} \"{device.Label}\") has no complete \"error\" section (errorSignal, errorIdSignal) in Devices.json.");
                continue;
            }
            if (error.Codes.Count == 0)
            {
                typeErrors.Add($"Device type \"{device.Format}\" has no error \"codes\" in Devices.json.");
                continue;
            }
            var badOps = error.Codes.Where(item => !item.HasValidOp).ToList();
            if (badOps.Count > 0)
            {
                typeErrors.AddRange(badOps.Select(item =>
                    $"Devices.json \"{device.Format}\" error code {item.Id}: op \"{item.Op}\" is not one of {string.Join(" ", DeviceErrorCode.Operators)}."));
                continue;
            }

            var deviceType = FindType(deviceTypes, device.Format);
            var errorAddress = ResolveSignal(device, deviceType, deviceTypes, error.ErrorSignal, "errorSignal", typeErrors, unaddressed);
            var errorIdAddress = ResolveSignal(device, deviceType, deviceTypes, error.ErrorIdSignal, "errorIdSignal", typeErrors, unaddressed);
            if (errorAddress is null || errorIdAddress is null || !hasCode) continue;

            var code = error.Codes.FirstOrDefault(item => item.Id == errorCode);
            if (code is null)
            {
                result.Errors.Add($"Alarm \"{alarm.Label}\": {ErrorCodeField} {errorCode} is not in the error codes of \"{device.Format}\" in Devices.json ({string.Join(", ", error.Codes.Select(item => item.Id))}).");
                continue;
            }

            result.Alarms.Add(new AlarmBinding(
                alarm.Label,
                functionName,
                device.Label,
                device.Format,
                errorAddress,
                errorIdAddress,
                errorCode,
                code.CompareOp,
                code.Message,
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

    /// <summary>Error codes of devices (type with an error section) that no Alarm watches, e.g. "CY02 #1".</summary>
    private static void AddUncoveredDeviceWarning(AlarmBuildResult result, IList<DeviceVariable> variables, DeviceLibraryRoot library)
    {
        var covered = new HashSet<string>(result.Alarms.Select(alarm => $"{alarm.Device} #{alarm.ErrorCode}"), StringComparer.OrdinalIgnoreCase);
        var uncovered = variables
            .Where(variable => !string.IsNullOrWhiteSpace(variable.Label))
            .SelectMany(variable => library.FindByTypeName(variable.Format)?.Error is { IsComplete: true } error
                ? error.Codes.Select(code => $"{variable.Label} #{code.Id}")
                : Enumerable.Empty<string>())
            .Where(fault => !covered.Contains(fault))
            .ToList();
        if (uncovered.Count == 0) return;
        var hint = result.Alarms.Count == 0
            ? $" No Alarm found: an Alarm is a variable of a Struct Data with the App only members {FunctionNameField}, {DeviceField} and {ErrorCodeField}."
            : string.Empty;
        result.Warnings.Add($"Error.mnm: {uncovered.Count} device error code(s) in Devices.json have no Alarm: {Listed(uncovered)}.{hint}");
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

    private static IEnumerable<DeviceType> AlarmTypes(IEnumerable<DeviceType> deviceTypes)
        => deviceTypes.Where(type => FindSignal(type, FunctionNameField) is not null && FindSignal(type, DeviceField) is not null);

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
