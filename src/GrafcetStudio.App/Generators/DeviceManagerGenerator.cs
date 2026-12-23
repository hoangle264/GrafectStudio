using GrafcetStudio.App.Generators.Common;
using GrafcetStudio.Domain.Models;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

namespace GrafcetStudio.App.Generators;

public interface IDeviceManagerGenerator
{
    string Generate(CodegenPayload payload);
}

public sealed class DeviceManagerGenerator : IDeviceManagerGenerator
{
    private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = true };

    public string Generate(CodegenPayload payload)
    {
        var deviceTypes = payload.DeviceTypes
            .GroupBy(deviceType => deviceType.Name, StringComparer.OrdinalIgnoreCase)
            .Select(group => new
            {
                structName = group.Key,
                file = $"DeviceManager_{GeneratorContextBuilder.NormalizeDeviceKind(group.Key)}.st",
                signals = group.SelectMany(deviceType => deviceType.Signals).Where(signal => !signal.AppOnly).Select(signal => new
                {
                    id = signal.Id,
                    name = signal.Name,
                    dataType = signal.DataType,
                    varType = signal.VarType.ToString(),
                    comment = signal.Comment
                }).ToList()
            })
            .OrderBy(item => item.structName, StringComparer.OrdinalIgnoreCase)
            .ToList();

        var devices = (payload.Variables ?? Enumerable.Empty<DeviceVariable>())
            .Select(v => new
            {
                name = v.Label,
                label = v.Label,
                kind = GeneratorContextBuilder.NormalizeDeviceKind(v.Format),
                structName = v.Format,
                address = v.Address,
                signalAddresses = v.SignalAddresses
            })
            .ToList();

        // project: the header line ";DEVICE:{{project.Plc.DeviceCode}}" of DeviceManager.hbs, as in Error.hbs.
        return JsonSerializer.Serialize(new { project = payload.Project, deviceTypes, devices }, JsonOptions);
    }
}
