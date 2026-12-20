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
/// A bit alarm (<see cref="BitOnly"/>) has no ErrorID: <see cref="Active"/> follows <see cref="ErrorSignal"/>
/// alone, and <see cref="ErrorIdSignal"/> is empty, <see cref="ErrorCode"/> 0 and <see cref="CompareOp"/> "=".
/// A standalone alarm (<see cref="Standalone"/>, Device and Error empty) has no rung: <see cref="Active"/> is the
/// bit itself (e.g. a variable) or set by the user's own logic; Device, ErrorSignal and ErrorIdSignal are empty.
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
    IDictionary<string, string> SignalAddresses,
    bool BitOnly = false,
    bool Standalone = false);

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
/// <para>
/// Two kinds of Alarm row:
/// <list type="bullet">
/// <item>ErrorID alarm: <see cref="ErrorField"/> names one of the device type's error codes; the rung checks the
/// Error signal and compares ErrorID with the code.</item>
/// <item>Bit alarm (no ErrorID): <see cref="ErrorField"/> naming a Bool member of the device, e.g. a driver's
/// alarm input; or <see cref="ErrorField"/> empty, for the errorSignal of the device's type in Devices.json.
/// The rung is on while the bit is on.</item>
/// <item>Standalone alarm: Device, Error and Compare empty. Tied to no device; <see cref="ActiveField"/> is the
/// bit itself (e.g. a variable such as bDoorClose100), or the user's own logic sets it. No rung is generated,
/// only the Alarm call.</item>
/// </list>
/// A filled Device is always a device (a variable of a Struct Data), never an outside variable.
/// </para>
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

        CheckAlarmTypes(deviceTypes, result.Errors);
        if (result.Errors.Count > 0) return result;

        var rows = new AlarmRows(result, variables, deviceTypes, library);
        foreach (var alarm in AlarmVariables(payload)) rows.Add(alarm);

        if (library is null && rows.NeedsLibrary)
        {
            result.Errors.Add(loadError ?? "Device library is not loaded; it is needed to resolve the Alarm devices in Error.mnm.");
            return result;
        }

        result.Errors.AddRange(rows.TypeErrors.Distinct());
        if (rows.Unaddressed.Count > 0)
        {
            result.Warnings.Add($"Error.mnm: {Listed(rows.Unaddressed.Distinct().ToList())} have no address; the variable name is used instead.");
        }

        if (library is not null) AddUncoveredDeviceWarning(result, variables, library);
        return result;
    }

    /// <summary>Each Struct Data used for alarms needs Device, Error and Compare App only, and Active a PLC member.</summary>
    private static void CheckAlarmTypes(IEnumerable<DeviceType> deviceTypes, List<string> errors)
    {
        foreach (var type in AlarmTypes(deviceTypes))
        {
            var notAppOnly = new[] { DeviceField, ErrorField, CompareField }
                .Where(field => FindSignal(type, field) is { AppOnly: false })
                .ToList();
            if (notAppOnly.Count > 0)
            {
                errors.Add($"Struct Data \"{type.Name}\": {string.Join(" and ", notAppOnly)} must be App only (VarType App in the StructData sheet, then Sync from Excel).");
            }
            var active = FindSignal(type, ActiveField);
            if (active is null)
            {
                errors.Add($"Struct Data \"{type.Name}\": add the member {ActiveField} (Bool) that Error.mnm drives.");
            }
            else if (active.AppOnly)
            {
                errors.Add($"Struct Data \"{type.Name}\": {ActiveField} is a PLC member; its VarType cannot be App.");
            }
        }
    }

    /// <summary>
    /// One pass over the Alarm rows. Row errors go straight to the result; what is already watched is kept to
    /// catch two rows on the same error, and type errors and members without an address are reported once at
    /// the end, by <see cref="Build(CodegenPayload, DeviceLibraryRoot?, string?)"/>.
    /// </summary>
    private sealed class AlarmRows
    {
        private readonly AlarmBuildResult _result;
        private readonly IList<DeviceType> _deviceTypes;
        private readonly DeviceLibraryRoot? _library;
        private readonly Dictionary<string, DeviceVariable> _variablesByLabel;
        private readonly Dictionary<string, string> _watched = new(StringComparer.OrdinalIgnoreCase);

        public AlarmRows(AlarmBuildResult result, IEnumerable<DeviceVariable> variables, IList<DeviceType> deviceTypes, DeviceLibraryRoot? library)
        {
            _result = result;
            _deviceTypes = deviceTypes;
            _library = library;
            _variablesByLabel = variables
                .Where(variable => !string.IsNullOrWhiteSpace(variable.Label))
                .GroupBy(variable => variable.Label.Trim(), StringComparer.OrdinalIgnoreCase)
                .ToDictionary(group => group.Key, group => group.First(), StringComparer.OrdinalIgnoreCase);
        }

        public List<string> TypeErrors { get; } = new();
        public List<string> Unaddressed { get; } = new();

        /// <summary>Only ErrorID alarms and the device-error-signal kind of bit alarm need Devices.json.</summary>
        public bool NeedsLibrary { get; private set; }

        public void Add(DeviceVariable alarm)
        {
            var deviceLabel = Value(alarm, DeviceField);
            var errorName = Value(alarm, ErrorField);
            var compareText = Value(alarm, CompareField);
            var compare = compareText.Length == 0 ? "=" : compareText;
            var compareOk = CompareOperators.Contains(compare);

            if (!compareOk)
            {
                _result.Errors.Add($"Alarm \"{alarm.Label}\": {CompareField} \"{compareText}\" is not one of {string.Join(" ", CompareOperators)}.");
            }
            if (deviceLabel.Length == 0)
            {
                AddStandalone(alarm, errorName, compareText);
                return;
            }
            if (!_variablesByLabel.TryGetValue(deviceLabel, out var device))
            {
                _result.Errors.Add($"Alarm \"{alarm.Label}\": {DeviceField} \"{deviceLabel}\" does not exist.");
                return;
            }

            var deviceType = FindType(_deviceTypes, device.Format);
            var libraryError = _library?.FindByTypeName(device.Format)?.Error;
            var namesCode = errorName.Length > 0 && libraryError is not null
                && libraryError.Codes.Any(item => string.Equals(item.Id?.Trim(), errorName, StringComparison.OrdinalIgnoreCase));
            if (!namesCode)
            {
                var bit = ResolveBit(alarm, device, deviceType, _deviceTypes, errorName, _library is not null, libraryError, _result.Errors, TypeErrors, Unaddressed);
                if (bit.NeedsLibrary) NeedsLibrary = true;
                if (bit.IsBit)
                {
                    if (bit.Address is not null) AddBitAlarm(_result, _watched, alarm, device, errorName, compareText, compareOk, bit);
                    return;
                }
            }
            AddErrorIdAlarm(alarm, device, deviceType, libraryError, errorName, compare, compareOk);
        }

        /// <summary>Device empty: tied to no device; Active is the bit itself (e.g. a variable) or set by the user's own logic.</summary>
        private void AddStandalone(DeviceVariable alarm, string errorName, string compareText)
        {
            if (errorName.Length > 0 || compareText.Length > 0)
            {
                _result.Errors.Add($"Alarm \"{alarm.Label}\": {DeviceField} is empty but {(errorName.Length > 0 ? $"{ErrorField} is \"{errorName}\"" : $"{CompareField} is \"{compareText}\"")}. "
                    + $"Put the device in {DeviceField}, or leave {ErrorField} and {CompareField} empty too for an alarm of its own (its {ActiveField} is the bit, e.g. a variable).");
                return;
            }
            _result.Alarms.Add(new AlarmBinding(
                alarm.Label,
                string.Empty,
                string.Empty,
                string.Empty,
                0,
                "=",
                string.Empty,
                string.Empty,
                string.Empty,
                ActiveAddress(alarm),
                new Dictionary<string, string>(alarm.SignalAddresses, StringComparer.OrdinalIgnoreCase),
                Standalone: true));
        }

        /// <summary>Error names one of the device type's error codes: Error signal on and ErrorID compared with the code.</summary>
        private void AddErrorIdAlarm(
            DeviceVariable alarm,
            DeviceVariable device,
            DeviceType? deviceType,
            DeviceErrorSignals? error,
            string errorName,
            string compare,
            bool compareOk)
        {
            NeedsLibrary = true;
            if (errorName.Length > 0 && compareOk)
            {
                var key = $"{device.Label}.{errorName} {compare}";
                if (_watched.TryGetValue(key, out var otherAlarm))
                {
                    _result.Errors.Add($"Alarm \"{alarm.Label}\": {device.Label} {errorName} ({compare}) is already watched by \"{otherAlarm}\".");
                    return;
                }
                _watched[key] = alarm.Label;
            }
            if (_library is null) return;

            if (error is null)
            {
                _result.Errors.Add($"Alarm \"{alarm.Label}\": {ErrorField} \"{errorName}\" is not a Bool member of \"{device.Format}\", and \"{device.Format}\" has no \"error\" section in Devices.json to name ErrorID errors.");
                return;
            }
            if (!error.IsComplete)
            {
                TypeErrors.Add($"Device type \"{device.Format}\" (used by {DeviceField} \"{device.Label}\") has no complete \"error\" section (errorSignal, errorIdSignal) in Devices.json.");
                return;
            }
            var codeProblems = CodeProblems(device.Format, error);
            if (codeProblems.Count > 0)
            {
                TypeErrors.AddRange(codeProblems);
                return;
            }

            var errorAddress = ResolveSignal(device, deviceType, _deviceTypes, error.ErrorSignal, "errorSignal", TypeErrors, Unaddressed);
            var errorIdAddress = ResolveSignal(device, deviceType, _deviceTypes, error.ErrorIdSignal, "errorIdSignal", TypeErrors, Unaddressed);
            if (errorAddress is null || errorIdAddress is null || errorName.Length == 0 || !compareOk) return;

            var code = error.Codes.FirstOrDefault(item => string.Equals(item.Id.Trim(), errorName, StringComparison.OrdinalIgnoreCase));
            if (code is null)
            {
                _result.Errors.Add($"Alarm \"{alarm.Label}\": {ErrorField} \"{errorName}\" is neither an error of \"{device.Format}\" in Devices.json ({string.Join(", ", error.Codes.Select(item => item.Id))}) nor a Bool member of it.");
                return;
            }

            var active = ActiveAddress(alarm);
            if (string.Equals(active, errorAddress, StringComparison.OrdinalIgnoreCase)
                || string.Equals(active, errorIdAddress, StringComparison.OrdinalIgnoreCase))
            {
                _result.Errors.Add($"Alarm \"{alarm.Label}\": {ActiveField} \"{active}\" is the device's own error signal; Error.mnm drives {ActiveField}, so give it the Alarm's own address or leave it empty.");
                return;
            }

            _result.Alarms.Add(new AlarmBinding(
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
    }

    /// <summary>What a bit alarm watches.</summary>
    /// <param name="IsBit">The row is a bit alarm (even when it could not be resolved).</param>
    /// <param name="Address">Operand of the bit; null when the row has an error.</param>
    /// <param name="Path">Member path in the device, for the duplicate check.</param>
    /// <param name="Shown">How the bit is named in messages, e.g. "SM01.AlmIn".</param>
    /// <param name="NeedsLibrary">The bit is the device type's errorSignal, which only Devices.json names.</param>
    private sealed record BitTarget(bool IsBit, string? Address, string Path, string Shown, bool NeedsLibrary)
    {
        public static readonly BitTarget NotBit = new(false, null, string.Empty, string.Empty, false);
        public static BitTarget Failed(bool needsLibrary = false) => new(true, null, string.Empty, string.Empty, needsLibrary);
    }

    /// <summary>
    /// Resolves the bit of a bit alarm, or says the row is not one (Error names something else, so it is
    /// an ErrorID alarm). Errors of the row go to <paramref name="errors"/>.
    /// </summary>
    private static BitTarget ResolveBit(
        DeviceVariable alarm,
        DeviceVariable device,
        DeviceType? deviceType,
        IList<DeviceType> deviceTypes,
        string errorName,
        bool libraryLoaded,
        DeviceErrorSignals? libraryError,
        List<string> errors,
        List<string> typeErrors,
        List<string> unaddressed)
    {
        if (deviceType is null)
        {
            // An Alarm always watches something of a device, never an outside variable.
            errors.Add($"Alarm \"{alarm.Label}\": {DeviceField} \"{device.Label}\" is a {device.Format} variable, not a device (no Struct Data). "
                + $"Put the device in {DeviceField}, and in {ErrorField} one of its errors or Bool members (empty: its errorSignal).");
            return BitTarget.Failed();
        }

        if (errorName.Length > 0)
        {
            // A Bool member of the device, e.g. the alarm input of a stepper driver.
            var leaf = StructNesting.FlattenLeaves(deviceType, deviceTypes)
                .FirstOrDefault(item => string.Equals(item.Path, errorName, StringComparison.OrdinalIgnoreCase));
            if (leaf is null || leaf.Signal.AppOnly || !IsBool(leaf.Signal.DataType)) return BitTarget.NotBit;
            var address = MemberAddress(device, leaf.Path, unaddressed);
            return new BitTarget(true, address, leaf.Path, $"{device.Label}.{leaf.Path}", false);
        }

        // Error empty on a device: its type's errorSignal, any error at all, no ErrorID needed.
        if (!libraryLoaded) return BitTarget.Failed(needsLibrary: true);
        if (libraryError is null || string.IsNullOrWhiteSpace(libraryError.ErrorSignal))
        {
            errors.Add($"Alarm \"{alarm.Label}\": {ErrorField} is empty, so the alarm watches the error signal of \"{device.Label}\", but \"{device.Format}\" has no errorSignal in Devices.json. "
                + $"Add one, or put in {ErrorField} one of its errors or a Bool member of \"{device.Format}\".");
            return BitTarget.Failed(needsLibrary: true);
        }
        var signal = ResolveSignal(device, deviceType, deviceTypes, libraryError.ErrorSignal, "errorSignal", typeErrors, unaddressed);
        if (signal is null) return BitTarget.Failed(needsLibrary: true);
        var path = libraryError.ErrorSignal.Trim();
        return new BitTarget(true, signal, path, $"{device.Label}.{path}", true);
    }

    private static void AddBitAlarm(
        AlarmBuildResult result,
        Dictionary<string, string> watched,
        DeviceVariable alarm,
        DeviceVariable device,
        string errorName,
        string compareText,
        bool compareOk,
        BitTarget bit)
    {
        if (!compareOk) return; // already reported
        if (compareText.Length > 0 && compareText != "=")
        {
            result.Errors.Add($"Alarm \"{alarm.Label}\": {CompareField} \"{compareText}\" only applies to an ErrorID alarm; a bit alarm has no ErrorID. Leave it empty.");
            return;
        }
        var key = $"{device.Label}.{bit.Path} bit";
        if (watched.TryGetValue(key, out var otherAlarm))
        {
            result.Errors.Add($"Alarm \"{alarm.Label}\": {bit.Shown} is already watched by \"{otherAlarm}\".");
            return;
        }
        watched[key] = alarm.Label;

        var active = ActiveAddress(alarm);
        if (string.Equals(active, bit.Address, StringComparison.OrdinalIgnoreCase))
        {
            result.Errors.Add($"Alarm \"{alarm.Label}\": {ActiveField} \"{active}\" is the bit the alarm watches; Error.mnm drives {ActiveField}, so give it the Alarm's own address or leave it empty.");
            return;
        }
        result.Alarms.Add(new AlarmBinding(
            alarm.Label,
            device.Label,
            device.Format,
            errorName.Length > 0 ? bit.Path : string.Empty,
            0,
            "=",
            string.Empty,
            bit.Address!,
            string.Empty,
            active,
            new Dictionary<string, string>(alarm.SignalAddresses, StringComparer.OrdinalIgnoreCase),
            BitOnly: true));
    }

    /// <summary>Address of a member of the device; its label path (with a warning) when it has none.</summary>
    private static string MemberAddress(DeviceVariable device, string path, List<string> unaddressed)
    {
        var fallback = $"{device.Label}.{path}";
        var address = device.SignalAddresses
            .FirstOrDefault(pair => string.Equals(pair.Key, path, StringComparison.OrdinalIgnoreCase)).Value?.Trim();
        // EnrichVariables fills a missing address with the label path; both mean "no address".
        if (string.IsNullOrWhiteSpace(address) || string.Equals(address, fallback, StringComparison.OrdinalIgnoreCase))
        {
            unaddressed.Add(fallback);
            return fallback;
        }
        return address;
    }

    private static bool IsBool(string? dataType)
        => string.Equals(dataType?.Trim(), "Bool", StringComparison.OrdinalIgnoreCase)
        || string.Equals(dataType?.Trim(), "Boolean", StringComparison.OrdinalIgnoreCase);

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

    /// <summary>
    /// Errors of devices (type with an error section) that no Alarm watches, e.g. "CY02.RetractNG"; for a type
    /// with an errorSignal but no codes, the signal itself, e.g. "SM01.Alm". A bit alarm on a device's
    /// errorSignal watches all of that device's errors.
    /// </summary>
    private static void AddUncoveredDeviceWarning(AlarmBuildResult result, IList<DeviceVariable> variables, DeviceLibraryRoot library)
    {
        var covered = new HashSet<string>(result.Alarms.Where(alarm => !alarm.BitOnly).Select(alarm => $"{alarm.Device}.{alarm.ErrorName}"), StringComparer.OrdinalIgnoreCase);
        var wholeDevice = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var alarm in result.Alarms.Where(alarm => alarm.BitOnly))
        {
            var errorSignal = library.FindByTypeName(alarm.DeviceType)?.Error?.ErrorSignal?.Trim() ?? string.Empty;
            if (errorSignal.Length > 0
                && (alarm.ErrorName.Length == 0 || string.Equals(alarm.ErrorName, errorSignal, StringComparison.OrdinalIgnoreCase)))
            {
                wholeDevice.Add(alarm.Device);
            }
        }
        var uncovered = variables
            .Where(variable => !string.IsNullOrWhiteSpace(variable.Label) && !wholeDevice.Contains(variable.Label.Trim()))
            .SelectMany(variable => library.FindByTypeName(variable.Format)?.Error switch
            {
                { IsComplete: true, Codes.Count: > 0 } error =>
                    error.Codes.Where(code => !string.IsNullOrWhiteSpace(code.Id)).Select(code => $"{variable.Label}.{code.Id.Trim()}"),
                { ErrorSignal: var signal } when !string.IsNullOrWhiteSpace(signal) =>
                    new[] { $"{variable.Label}.{signal.Trim()}" },
                _ => Enumerable.Empty<string>()
            })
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

        return MemberAddress(device, leaf.Path, unaddressed);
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
            return GrafcetStudio.App.DeviceLibrary.DeviceLibraryFile.Read(path);
        }
        catch (Exception ex) when (ex is JsonException or IOException or UnauthorizedAccessException)
        {
            error = $"Device library '{path}' cannot be read: {ex.Message}";
            return null;
        }
    }
}
