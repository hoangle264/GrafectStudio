using System.Collections.Generic;
using GrafcetStudio.Domain.Models;

namespace GrafcetStudio.Domain.Resolution;

/// <summary>Provides static helpers to resolve variables, signals, and PLC literal addresses.</summary>
public static class SignalResolver
{
    public static string? ResolveAddress(string varOrAddr, IList<DeviceVariable> vars, PlcAddressFormat format)
        => ResolveSignalInfo(varOrAddr, vars, format)?.PhysAddr;

    public static SignalInfo? ResolveSignalInfo(string varOrAddr, IList<DeviceVariable> vars, PlcAddressFormat format)
    {
        if (string.IsNullOrWhiteSpace(varOrAddr)) return null;
        if (format.IsAddress(varOrAddr)) return new SignalInfo { PhysAddr = varOrAddr };

        var dotIndex = varOrAddr.IndexOf('.');
        if (dotIndex > 0 && dotIndex < varOrAddr.Length - 1)
        {
            var label = varOrAddr[..dotIndex];
            var signal = varOrAddr[(dotIndex + 1)..];
            var device = vars.FirstOrDefault(v => string.Equals(v.Label, label, StringComparison.OrdinalIgnoreCase));
            if (device is not null)
            {
                return new SignalInfo { PhysAddr = device.GetSignalAddressOrLabel(signal), DevLabel = device.Label, SigName = signal, DevTypeName = device.Format };
            }
        }

        var variable = vars.FirstOrDefault(v => string.Equals(v.Label, varOrAddr, StringComparison.OrdinalIgnoreCase));
        return variable is null
            ? null
            : new SignalInfo { PhysAddr = variable.AddressOrLabel, DevLabel = variable.Label, DevTypeName = variable.Format };
    }
}
