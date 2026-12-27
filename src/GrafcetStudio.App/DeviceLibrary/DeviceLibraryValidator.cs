using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using GrafcetStudio.CodeGen.Runtime.Models;

namespace GrafcetStudio.App.DeviceLibrary;

public static class DeviceLibraryIssueLevel
{
    /// <summary>Blocks saving.</summary>
    public const string Error = "error";
    public const string Warning = "warning";
}

/// <summary>Names of the edited values an issue points at, shared with the web editor.</summary>
public static class DeviceLibraryField
{
    public const string DeviceId = "deviceId";
    public const string Command = "command";
    public const string DriveSignal = "driveSignal";
    public const string ValueSignal = "valueSignal";
    public const string Interlock = "interlock";
    public const string Complete = "complete";
    public const string ErrorSignal = "errorSignal";
    public const string ErrorIdSignal = "errorIdSignal";
    public const string ErrorCodeId = "errorCodeId";
    public const string ErrorCode = "errorCode";
    public const string MonitorSymbol = "monitorSymbol";
    /// <summary>Followed by the key of a signal in the monitor section.</summary>
    public const string MonitorPrefix = "monitor.";
}

/// <summary>One problem of the library being edited.</summary>
/// <param name="DeviceIndex">Position in <see cref="DeviceLibraryRoot.Devices"/> (a deviceId may be empty or repeated).</param>
/// <param name="Command">Command name, for command issues.</param>
/// <param name="Field">A <see cref="DeviceLibraryField"/> value; null for the device as a whole.</param>
/// <param name="Row">Index in error.codes, for error code issues.</param>
/// <param name="Level">A <see cref="DeviceLibraryIssueLevel"/> value.</param>
public sealed record DeviceLibraryIssue(int DeviceIndex, string DeviceId, string? Command, string? Field, int? Row, string Level, string Message)
{
    public bool IsError => Level == DeviceLibraryIssueLevel.Error;
}

/// <summary>
/// The rules of the Device Library editor (docs: device library handoff, section 5). The web editor runs the
/// same rules while typing; these are the ones a save obeys.
/// </summary>
public static class DeviceLibraryValidator
{
    /// <param name="structSignals">
    /// Struct Data name → its leaf signal paths (e.g. "Cmd.CtrlWork"), from the open project. Names compare
    /// without case, like deviceId; paths compare exactly, like the signal lookup of code generation.
    /// </param>
    public static IReadOnlyList<DeviceLibraryIssue> Validate(DeviceLibraryRoot root, IReadOnlyDictionary<string, IReadOnlySet<string>> structSignals)
    {
        var issues = new List<DeviceLibraryIssue>();
        var devices = root.Devices.ToList();
        var structs = new Dictionary<string, IReadOnlySet<string>>(StringComparer.OrdinalIgnoreCase);
        foreach (var (name, signals) in structSignals) structs.TryAdd(name.Trim(), signals);

        var idCounts = devices
            .Select(device => DeviceLibraryFile.Clean(device?.DeviceId))
            .Where(id => id.Length > 0)
            .GroupBy(id => id, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(group => group.Key, group => group.Count(), StringComparer.OrdinalIgnoreCase);

        for (var index = 0; index < devices.Count; index++)
        {
            var device = devices[index];
            if (device is null) continue;
            var id = DeviceLibraryFile.Clean(device.DeviceId);
            void Add(string level, string message, string? command = null, string? field = null, int? row = null)
                => issues.Add(new DeviceLibraryIssue(index, id, command, field, row, level, message));

            if (id.Length == 0)
                Add(DeviceLibraryIssueLevel.Error, "Device has no deviceId (Struct Data name).", field: DeviceLibraryField.DeviceId);
            else if (idCounts[id] > 1)
                Add(DeviceLibraryIssueLevel.Error, $"deviceId '{id}' is used by more than one device.", field: DeviceLibraryField.DeviceId);

            var signals = id.Length > 0 && structs.TryGetValue(id, out var found) ? found : null;
            if (id.Length > 0 && signals is null)
                Add(DeviceLibraryIssueLevel.Warning, $"The open project has no Struct Data named '{id}', so its signals are not checked.", field: DeviceLibraryField.DeviceId);

            void CheckSignal(string? signal, string field, string what, string? command = null)
            {
                var value = DeviceLibraryFile.Clean(signal);
                if (value.Length == 0 || signals is null || signals.Contains(value)) return;
                Add(DeviceLibraryIssueLevel.Error, $"{what} '{value}' is not a signal of Struct Data '{id}'.", command, field);
            }

            var commands = device.Commands
                .Where(pair => pair.Value is not null)
                .Select(pair => (Name: DeviceLibraryFile.Clean(pair.Key), Command: pair.Value))
                .ToList();
            if (commands.Count == 0)
                Add(DeviceLibraryIssueLevel.Warning, "Device has no commands.");

            var nameCounts = commands
                .Where(item => item.Name.Length > 0)
                .GroupBy(item => item.Name, StringComparer.OrdinalIgnoreCase)
                .ToDictionary(group => group.Key, group => group.Count(), StringComparer.OrdinalIgnoreCase);
            var driveUsers = commands
                .Where(item => !string.IsNullOrWhiteSpace(item.Command.DriveSignal))
                .GroupBy(item => DeviceLibraryFile.Clean(item.Command.DriveSignal), StringComparer.OrdinalIgnoreCase)
                .Where(group => group.Count() > 1)
                .ToDictionary(group => group.Key, group => group.Select(item => item.Name).ToList(), StringComparer.OrdinalIgnoreCase);

            foreach (var (name, command) in commands)
            {
                if (name.Length == 0)
                    Add(DeviceLibraryIssueLevel.Error, "Command has no name.", name, DeviceLibraryField.Command);
                else if (nameCounts[name] > 1)
                    Add(DeviceLibraryIssueLevel.Error, $"Command '{name}' is defined more than once.", name, DeviceLibraryField.Command);

                var drive = DeviceLibraryFile.Clean(command.DriveSignal);
                if (DeviceLibraryFile.IsValueKind(command))
                {
                    if (string.IsNullOrWhiteSpace(command.ValueSignal))
                        Add(DeviceLibraryIssueLevel.Error, $"Value command '{name}' has no value signal.", name, DeviceLibraryField.ValueSignal);
                }
                else if (drive.Length == 0)
                {
                    Add(DeviceLibraryIssueLevel.Error, $"Command '{name}' has no drive signal.", name, DeviceLibraryField.DriveSignal);
                }

                if (drive.Length > 0 && driveUsers.TryGetValue(drive, out var users))
                    Add(DeviceLibraryIssueLevel.Warning,
                        $"Drive signal '{drive}' is also used by {string.Join(", ", users.Where(user => !string.Equals(user, name, StringComparison.OrdinalIgnoreCase)).Select(user => $"'{user}'"))}.",
                        name, DeviceLibraryField.DriveSignal);

                CheckSignal(command.DriveSignal, DeviceLibraryField.DriveSignal, "Drive signal", name);
                CheckSignal(command.ValueSignal, DeviceLibraryField.ValueSignal, "Value signal", name);
                CheckSignal(command.Interlock?.Signal, DeviceLibraryField.Interlock, "Interlock signal", name);
                CheckSignal(command.Complete?.Sensor, DeviceLibraryField.Complete, "Complete signal", name);
            }

            var symbol = DeviceLibraryFile.MonitorSymbol(device);
            var monitorSignals = DeviceLibraryFile.MonitorSignals(device).ToList();
            if (symbol.Length > 0 && !DeviceLibraryFile.MonitorSymbols.Contains(symbol))
                Add(DeviceLibraryIssueLevel.Warning, $"Monitor symbol '{symbol}' is not known, so the monitoring screens go by the signal names.", field: DeviceLibraryField.MonitorSymbol);
            if (symbol.Length == 0 && monitorSignals.Count > 0)
                Add(DeviceLibraryIssueLevel.Warning, "Monitor signals without a symbol are not used, and are dropped on Save.", field: DeviceLibraryField.MonitorSymbol);
            if (symbol.Length > 0)
                foreach (var (key, signal) in monitorSignals) CheckSignal(signal, DeviceLibraryField.MonitorPrefix + key, $"Monitor signal {key}");

            var error = device.Error;
            if (error is null) continue;
            CheckSignal(error.ErrorSignal, DeviceLibraryField.ErrorSignal, "Error signal");
            CheckSignal(error.ErrorIdSignal, DeviceLibraryField.ErrorIdSignal, "ErrorID signal");

            var codes = (error.Codes ?? new List<DeviceErrorCode>()).ToList();
            if (codes.Count == 0) continue;
            if (string.IsNullOrWhiteSpace(error.ErrorSignal))
                Add(DeviceLibraryIssueLevel.Error, "Error codes need an Error signal.", field: DeviceLibraryField.ErrorSignal);
            if (string.IsNullOrWhiteSpace(error.ErrorIdSignal))
                Add(DeviceLibraryIssueLevel.Error, "Error codes need an ErrorID signal.", field: DeviceLibraryField.ErrorIdSignal);

            var idUses = codes
                .Select(code => DeviceLibraryFile.Clean(code?.Id))
                .Where(codeId => codeId.Length > 0)
                .GroupBy(codeId => codeId, StringComparer.OrdinalIgnoreCase)
                .ToDictionary(group => group.Key, group => group.Count(), StringComparer.OrdinalIgnoreCase);
            var valueUses = codes
                .Where(code => code?.Code is >= 0)
                .GroupBy(code => code!.Code!.Value)
                .ToDictionary(group => group.Key, group => group.Count());

            for (var row = 0; row < codes.Count; row++)
            {
                var code = codes[row];
                var codeId = DeviceLibraryFile.Clean(code?.Id);
                if (codeId.Length == 0)
                    Add(DeviceLibraryIssueLevel.Error, $"Error row {row + 1} has no Id.", field: DeviceLibraryField.ErrorCodeId, row: row);
                else if (idUses[codeId] > 1)
                    Add(DeviceLibraryIssueLevel.Error, $"Error Id '{codeId}' is used more than once.", field: DeviceLibraryField.ErrorCodeId, row: row);

                if (code?.Code is not { } value || value < 0)
                    Add(DeviceLibraryIssueLevel.Error, $"Error '{codeId}' needs a Code that is a whole number of 0 or more.", field: DeviceLibraryField.ErrorCode, row: row);
                else if (valueUses[value] > 1)
                    Add(DeviceLibraryIssueLevel.Error, $"Error Code {value.ToString(CultureInfo.InvariantCulture)} is used more than once.", field: DeviceLibraryField.ErrorCode, row: row);
            }
        }
        return issues;
    }
}
