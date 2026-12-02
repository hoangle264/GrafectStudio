using System.Text.Json;
using GrafcetStudio.App.Generators.Keyence;
using GrafcetStudio.App.Generators.Siemens;
using GrafcetStudio.Domain.Models;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>
/// App-only struct members (Alarm.FunctionName, Alarm.Device) keep a per-instance value in signalAddresses
/// but never reach the PLC: no struct/UDT member, no label fallback.
/// </summary>
public class AppOnlySignalTests
{
    private static List<DeviceType> Types() => new()
    {
        new() { Id = "t-alarm", Name = "Alarm", Signals = new List<DeviceSignal>
        {
            new() { Id = "Trigger", Name = "Trigger", DataType = "Bool" },
            new() { Id = "AlarmNo", Name = "AlarmNo", DataType = "UInt" },
            new() { Id = "FunctionName", Name = "FunctionName", DataType = "String", AppOnly = true },
            new() { Id = "Device", Name = "Device", DataType = "String", AppOnly = true }
        } }
    };

    private static DeviceVariable Alarm(string label, string functionName, string device) => new()
    {
        Label = label,
        Format = "Alarm",
        DeclarationMode = "SymbolicBlock",
        BlockId = "blk-1",
        SignalAddresses = new Dictionary<string, string>
        {
            ["Trigger"] = "",
            ["AlarmNo"] = "",
            ["FunctionName"] = functionName,
            ["Device"] = device
        }
    };

    [Fact]
    public void Json_ReadsAppOnlyFlag()
    {
        var signal = JsonSerializer.Deserialize<DeviceSignal>("{\"id\":\"Device\",\"name\":\"Device\",\"dataType\":\"String\",\"appOnly\":true}")!;
        var plain = JsonSerializer.Deserialize<DeviceSignal>("{\"id\":\"Trigger\",\"name\":\"Trigger\",\"dataType\":\"Bool\"}")!;

        Assert.True(signal.AppOnly);
        Assert.False(plain.AppOnly);
    }

    [Fact]
    public void LabelFallback_KeepsAppOnlyValuesAndLeavesEmptyOnesEmpty()
    {
        var payload = new CodegenPayload
        {
            DeviceTypes = Types(),
            Variables = new List<DeviceVariable> { Alarm("AL_CY01", "FB_AL01", "") }
        };

        payload.EnrichVariables();
        var addresses = payload.Variables[0].SignalAddresses;

        Assert.Equal("AL_CY01.Trigger", addresses["Trigger"]);
        Assert.Equal("FB_AL01", addresses["FunctionName"]);
        Assert.Equal(string.Empty, addresses["Device"]);
    }

    [Fact]
    public void LabelFallback_DoesNotAddMissingAppOnlyKeys()
    {
        var payload = new CodegenPayload
        {
            DeviceTypes = Types(),
            Variables = new List<DeviceVariable> { new() { Label = "AL_X", Format = "Alarm" } }
        };

        payload.EnrichVariables();
        var addresses = payload.Variables[0].SignalAddresses;

        Assert.Equal("AL_X.AlarmNo", addresses["AlarmNo"]);
        Assert.False(addresses.ContainsKey("Device"));
        Assert.False(addresses.ContainsKey("FunctionName"));
    }

    [Fact]
    public void KeyenceDeclarations_LeaveOutAppOnlyMembers()
    {
        var payload = new CodegenPayload
        {
            DeviceTypes = Types(),
            Variables = new List<DeviceVariable> { Alarm("AL_CY01", "FB_AL01", "CY01") }
        };

        var text = KeyenceDeclarationGenerator.Generate(payload);

        Assert.Contains("TYPE Alarm :", text);
        Assert.Contains("    Trigger : BOOL;", text);
        Assert.Contains("    AlarmNo : UINT;", text);
        Assert.DoesNotContain("FunctionName", text);
        Assert.DoesNotContain("Device :", text);
    }

    [Fact]
    public void SiemensUdt_LeavesOutAppOnlyMembers()
    {
        var payload = new CodegenPayload
        {
            DeviceTypes = Types(),
            Blocks = new List<PlcBlock> { new() { Id = "blk-1", Name = "UDT_Alarms", Kind = "UDT" } },
            Variables = new List<DeviceVariable> { Alarm("AL_CY01", "FB_AL01", "CY01") }
        };

        var xml = string.Concat(new SiemensDbUdtGenerator().GenerateFiles(payload).Select(file => file.Content));

        Assert.Contains("Name=\"Trigger\"", xml);
        Assert.Contains("Name=\"AlarmNo\"", xml);
        Assert.DoesNotContain("Name=\"FunctionName\"", xml);
        Assert.DoesNotContain("Name=\"Device\"", xml);
    }
}
