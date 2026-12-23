using GrafcetStudio.Domain.Models;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace GrafcetStudio.App.Generators;

public interface IErrorGenerator
{
    string Generate(CodegenPayload payload);
}

public sealed class ErrorGenerator : IErrorGenerator
{
    private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = true };

    /// <summary>Các kiểu dữ liệu nguyên thủy (primitive) cần lọc bỏ khỏi deviceGroups.</summary>
    private static readonly HashSet<string> PrimitiveFormats = new(StringComparer.OrdinalIgnoreCase)
    {
        "BOOL", "BOOLEAN",
        "BYTE", "USINT",
        "WORD", "INT", "UINT",
        "DWORD", "DINT", "UDINT",
        "LWORD",
        "REAL", "LREAL",
        "TIME", "TIMER",
        "STRING", "WSTRING",
        "COUNTER",
        "SystemControl"  // được tách riêng thành field systemControl
    };

    /// <summary>Model for Error.hbs. Throws when an Alarm cannot be resolved (see <see cref="ErrorAlarmBuilder"/>).</summary>
    public string Generate(CodegenPayload payload) => GenerateModel(payload, throwOnAlarmErrors: true);

    /// <summary>Warnings of Error.mnm (devices without an Alarm, error signals without an address).</summary>
    public static IList<string> CollectWarnings(CodegenPayload payload)
    {
        var build = ErrorAlarmBuilder.Build(payload);
        return build.Errors.Count > 0 ? new List<string>() : build.Warnings;
    }

    /// <param name="throwOnAlarmErrors">false keeps only the alarms that resolve (template variable catalog).</param>
    public string GenerateModel(CodegenPayload payload, bool throwOnAlarmErrors)
    {
        var alarmBuild = ErrorAlarmBuilder.Build(payload);
        if (throwOnAlarmErrors && alarmBuild.Errors.Count > 0)
        {
            throw new InvalidOperationException("Error.mnm: cannot resolve the alarms.\n- " + string.Join("\n- ", alarmBuild.Errors));
        }

        var variables = payload.Variables ?? Enumerable.Empty<DeviceVariable>();
        var result = new JsonObject
        {
            // Header line ";DEVICE:{{project.Plc.DeviceCode}}" of Error.hbs.
            ["project"]      = JsonSerializer.SerializeToNode(payload.Project, JsonOptions),
            ["alarms"]       = AlarmsNode(alarmBuild.Alarms),
            ["errors"]       = TransitionsNode(payload),
            ["deviceGroups"] = DeviceGroupsNode(variables)
        };
        AddUnits(result, payload, variables);
        AddSystemControl(result, variables);
        return result.ToJsonString(JsonOptions);
    }

    /// <summary>
    /// A bit alarm (bitOnly) has no ErrorID: errorIdSignal is empty and errorCode null; errorSignal is the bit.
    /// A standalone alarm watches nothing (device, errorSignal, errorIdSignal empty): only its Alarm call is generated.
    /// </summary>
    private static JsonNode? AlarmsNode(IEnumerable<AlarmBinding> alarmBindings)
    {
        var alarms = alarmBindings.Select((alarm, index) => new
        {
            index,
            name = alarm.Name,
            device = alarm.Device,
            deviceType = alarm.DeviceType,
            bitOnly = alarm.BitOnly,
            standalone = alarm.Standalone,
            errorName = alarm.ErrorName,
            errorCode = alarm.BitOnly || alarm.Standalone ? (int?)null : alarm.ErrorCode,
            compare = alarm.CompareOp,
            message = alarm.Message,
            errorSignal = alarm.ErrorSignal,
            errorIdSignal = alarm.ErrorIdSignal,
            active = alarm.Active,
            signalAddresses = alarm.SignalAddresses
        }).ToList();
        return JsonSerializer.SerializeToNode(alarms, JsonOptions);
    }

    /// <summary>The "errors" field: every transition of every flow.</summary>
    private static JsonNode? TransitionsNode(CodegenPayload payload)
    {
        var errors = payload.Flows
            .SelectMany(flow => flow.Transitions)
            .Select(transition => new
            {
                id = transition.Id,
                label = transition.Label,
                condition = transition.Condition,
                fromStepIds = transition.FromStepIds,
                toStepIds = transition.ToStepIds
            })
            .ToList();
        return JsonSerializer.SerializeToNode(errors, JsonOptions);
    }

    /// <summary>Devices (variables of a Struct Data, not primitives) grouped by their type.</summary>
    private static JsonNode? DeviceGroupsNode(IEnumerable<DeviceVariable> variables)
    {
        var deviceGroups = variables
            .Where(v => !PrimitiveFormats.Contains(v.Format))
            .GroupBy(v => v.Format)
            .Select(g => new
            {
                structName = g.Key,
                devices = g.Select(v => new
                {
                    name = v.Label,
                    label = v.Label,
                    address = v.Address,
                    signalAddresses = v.SignalAddresses
                }).ToList()
            })
            .ToList();
        return JsonSerializer.SerializeToNode(deviceGroups, JsonOptions);
    }

    /// <summary>
    /// The "unit" field (only when the payload has one; kept for older templates) and the "units" field (every
    /// unit of the project, else that one unit). Neither is written when there is no unit.
    /// </summary>
    private static void AddUnits(JsonObject result, CodegenPayload payload, IEnumerable<DeviceVariable> variables)
    {
        // Devices được sử dụng trong unit: lọc bỏ primitive và Unit Station (giống nhau cho "unit" và mọi phần tử "units")
        var unitDevices = variables
            .Where(v => !PrimitiveFormats.Contains(v.Format)
                     && !string.Equals(v.Format, "Unit Station", StringComparison.OrdinalIgnoreCase))
            .Select(v => new
            {
                name            = v.Label,
                label           = v.Label,
                kind            = Common.GeneratorContextBuilder.NormalizeDeviceKind(v.Format),
                structName      = v.Format,
                address         = v.Address,
                signalAddresses = v.SignalAddresses
            })
            .ToList();

        // 1. Tạo field "unit" đơn lẻ nếu payload.Unit != null (tương thích ngược)
        if (payload.Unit is not null)
        {
            var signalAddresses = ResolveUnitSignalAddresses(payload, payload.Unit, variables);

            result["unit"] = JsonSerializer.SerializeToNode(new
            {
                id              = payload.Unit.Id,
                label           = payload.Unit.Label ?? payload.Unit.Name,
                signalAddresses = signalAddresses,
                devices         = unitDevices
            }, JsonOptions);
        }

        // 2. Tạo field "units" (danh sách tất cả các Unit trong project)
        var allUnits = (payload.Units ?? Enumerable.Empty<UnitInfo>()).ToList();
        if (allUnits.Count == 0 && payload.Unit is not null)
        {
            allUnits.Add(payload.Unit);
        }

        if (allUnits.Count > 0)
        {
            var unitsList = allUnits.Select(u => new
            {
                id              = u.Id,
                name            = u.Name,
                label           = u.Label ?? u.Name,
                signalAddresses = ResolveUnitSignalAddresses(payload, u, variables),
                devices         = unitDevices
            }).ToList();

            result["units"] = JsonSerializer.SerializeToNode(unitsList, JsonOptions);
        }
    }

    /// <summary>
    /// signalAddresses of a unit: its UnitConfig when that has any, else the Unit Station variable named like the
    /// unit (label, name or id), else the first Unit Station variable.
    /// </summary>
    private static IDictionary<string, string> ResolveUnitSignalAddresses(CodegenPayload payload, UnitInfo u, IEnumerable<DeviceVariable> variables)
    {
        var unitId = u.Id ?? string.Empty;
        if (payload.UnitConfig != null && payload.UnitConfig.TryGetValue(unitId, out var cfg) && cfg?.SignalAddresses is { Count: > 0 } cfgAddresses)
        {
            return cfgAddresses;
        }

        var unitVar = variables
            .FirstOrDefault(v => string.Equals(v.Format, "Unit Station", StringComparison.OrdinalIgnoreCase)
                              && (string.Equals(v.Label, u.Label, StringComparison.OrdinalIgnoreCase)
                               || string.Equals(v.Label, u.Name, StringComparison.OrdinalIgnoreCase)
                               || string.Equals(v.Label, u.Id, StringComparison.OrdinalIgnoreCase)));

        unitVar ??= variables
            .FirstOrDefault(v => string.Equals(v.Format, "Unit Station", StringComparison.OrdinalIgnoreCase));

        return unitVar?.SignalAddresses ?? new Dictionary<string, string>();
    }

    /// <summary>The "systemControl" field: the first SystemControl variable, when there is one.</summary>
    private static void AddSystemControl(JsonObject result, IEnumerable<DeviceVariable> variables)
    {
        var sysCtrl = variables
            .FirstOrDefault(v => string.Equals(v.Format, "SystemControl", StringComparison.OrdinalIgnoreCase));

        if (sysCtrl is not null)
        {
            result["systemControl"] = JsonSerializer.SerializeToNode(new
            {
                label           = sysCtrl.Label,
                signalAddresses = sysCtrl.SignalAddresses
            }, JsonOptions);
        }
    }
}
