using System.Text.Json;
using GrafcetStudio.App.Generators;
using GrafcetStudio.CodeGen.Runtime.Models;
using GrafcetStudio.Domain.Models;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>
/// Error.mnm alarms: each Alarm (app-only FunctionName + Device) is wired to the Error / ErrorID signals that
/// its device's type names in Devices.json, resolved to the device's real addresses.
/// </summary>
public class ErrorAlarmBuilderTests
{
    private static List<DeviceType> Types(bool appOnly = true) => new()
    {
        new() { Id = "t-status", Name = "CylStatus", Signals = new List<DeviceSignal>
        {
            new() { Id = "Error", Name = "Error", DataType = "Bool" },
            new() { Id = "ErrorID", Name = "ErrorID", DataType = "UInt" }
        } },
        new() { Id = "t-cyl", Name = "Cylinder", Signals = new List<DeviceSignal>
        {
            new() { Id = "CoilA", Name = "CoilA", DataType = "Bool" },
            new() { Id = "Status", Name = "Status", DataType = "CylStatus", NestedTypeId = "t-status" }
        } },
        new() { Id = "t-motor", Name = "Motor", Signals = new List<DeviceSignal>
        {
            new() { Id = "Run", Name = "Run", DataType = "Bool" }
        } },
        new() { Id = "t-alarm", Name = "Alarm", Signals = new List<DeviceSignal>
        {
            new() { Id = "Trigger", Name = "Trigger", DataType = "Bool" },
            new() { Id = "FunctionName", Name = "FunctionName", DataType = "String", AppOnly = appOnly },
            new() { Id = "Device", Name = "Device", DataType = "String", AppOnly = true }
        } }
    };

    private static DeviceLibraryRoot Library(string errorSignal = "Status.Error", string errorIdSignal = "Status.ErrorID")
        => new(new List<DeviceLibraryEntry>
        {
            new() { DeviceId = "cylinder", Name = "Cylinder", Error = new DeviceErrorSignals { ErrorSignal = errorSignal, ErrorIdSignal = errorIdSignal } },
            new() { DeviceId = "motor", Name = "Motor" }
        });

    private static DeviceVariable Cylinder(string label, string? error = "", string? errorId = "") => new()
    {
        Label = label,
        Format = "Cylinder",
        SignalAddresses = new Dictionary<string, string> { ["CoilA"] = "", ["Status.Error"] = error ?? "", ["Status.ErrorID"] = errorId ?? "" }
    };

    private static DeviceVariable Alarm(string label, string functionName, string device) => new()
    {
        Label = label,
        Format = "Alarm",
        SignalAddresses = new Dictionary<string, string> { ["Trigger"] = "", ["FunctionName"] = functionName, ["Device"] = device }
    };

    private static CodegenPayload Payload(List<DeviceType>? types, params DeviceVariable[] variables)
    {
        var payload = new CodegenPayload { DeviceTypes = types ?? Types(), Variables = variables.ToList() };
        payload.EnrichVariables();
        return payload;
    }

    [Fact]
    public void Build_WiresEachAlarmToItsDeviceErrorAddresses()
    {
        var payload = Payload(null,
            Cylinder("CY01", "MR1000", "DM2000"),
            Cylinder("CY02", "MR1001", "DM2002"),
            Alarm("AL_CY01", "FB_AL01", "CY01"),
            Alarm("AL_CY02", "FB_AL02", "cy02"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        Assert.Empty(result.Errors);
        Assert.Empty(result.Warnings);
        Assert.Collection(result.Alarms,
            alarm =>
            {
                Assert.Equal(("AL_CY01", "FB_AL01", "CY01", "Cylinder"), (alarm.Name, alarm.FunctionName, alarm.Device, alarm.DeviceType));
                Assert.Equal(("MR1000", "DM2000"), (alarm.Error, alarm.ErrorId));
            },
            alarm => Assert.Equal(("FB_AL02", "CY02", "MR1001", "DM2002"), (alarm.FunctionName, alarm.Device, alarm.Error, alarm.ErrorId)));
    }

    [Fact]
    public void Build_UsesVariableNameAndWarnsWhenErrorSignalHasNoAddress()
    {
        var payload = Payload(null, Cylinder("CY01", "MR1000", ""), Alarm("AL_CY01", "FB_AL01", "CY01"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        Assert.Empty(result.Errors);
        Assert.Equal("CY01.Status.ErrorID", result.Alarms.Single().ErrorId);
        Assert.Contains(result.Warnings, warning => warning.Contains("CY01.Status.ErrorID") && warning.Contains("no address"));
    }

    [Fact]
    public void Build_WarnsAboutDevicesWithErrorSectionButNoAlarm()
    {
        var payload = Payload(null,
            Cylinder("CY01", "MR1000", "DM2000"),
            Cylinder("CY02", "MR1001", "DM2002"),
            new DeviceVariable { Label = "M01", Format = "Motor" },
            Alarm("AL_CY01", "FB_AL01", "CY01"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        Assert.Empty(result.Errors);
        var warning = Assert.Single(result.Warnings);
        Assert.Contains("1 device(s)", warning);
        Assert.Contains("CY02", warning);
        Assert.DoesNotContain("M01", warning);
    }

    [Theory]
    [InlineData("FB_AL01", "", "Device is empty")]
    [InlineData("FB_AL01", "CY99", "Device \"CY99\" does not exist")]
    [InlineData("", "CY01", "FunctionName is empty")]
    public void Build_RejectsAlarmWithBadFields(string functionName, string device, string expected)
    {
        var payload = Payload(null, Cylinder("CY01", "MR1000", "DM2000"), Alarm("AL_X", functionName, device));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        Assert.Contains(result.Errors, error => error.Contains("Alarm \"AL_X\"") && error.Contains(expected));
    }

    [Fact]
    public void Build_RejectsDuplicateFunctionName()
    {
        var payload = Payload(null,
            Cylinder("CY01", "MR1000", "DM2000"),
            Cylinder("CY02", "MR1001", "DM2002"),
            Alarm("AL_CY01", "FB_AL01", "CY01"),
            Alarm("AL_CY02", "fb_al01", "CY02"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        var error = Assert.Single(result.Errors);
        Assert.Contains("\"AL_CY02\"", error);
        Assert.Contains("already used by \"AL_CY01\"", error);
    }

    [Fact]
    public void Build_RejectsDeviceTypeWithoutErrorSection()
    {
        var payload = Payload(null, new DeviceVariable { Label = "M01", Format = "Motor" }, Alarm("AL_M01", "FB_AL01", "M01"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        var error = Assert.Single(result.Errors);
        Assert.Contains("\"Motor\"", error);
        Assert.Contains("Devices.json", error);
        Assert.Empty(result.Alarms);
    }

    [Fact]
    public void Build_RejectsErrorSignalMissingFromStructData_OncePerType()
    {
        var payload = Payload(null,
            Cylinder("CY01", "MR1000", "DM2000"),
            Cylinder("CY02", "MR1001", "DM2002"),
            Alarm("AL_CY01", "FB_AL01", "CY01"),
            Alarm("AL_CY02", "FB_AL02", "CY02"));

        var result = ErrorAlarmBuilder.Build(payload, Library(errorIdSignal: "Sts.ErrorID"));

        var error = Assert.Single(result.Errors);
        Assert.Contains("error.errorIdSignal \"Sts.ErrorID\"", error);
        Assert.Contains("Struct Data \"Cylinder\"", error);
    }

    [Fact]
    public void Build_RequiresAlarmFieldsToBeAppOnly()
    {
        var payload = Payload(Types(appOnly: false), Cylinder("CY01", "MR1000", "DM2000"), Alarm("AL_CY01", "FB_AL01", "CY01"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        var error = Assert.Single(result.Errors);
        Assert.Contains("Struct Data \"Alarm\": mark FunctionName as App only", error);
    }

    [Fact]
    public void Generate_ThrowsListingEveryAlarmError()
    {
        var payload = Payload(null, Alarm("AL_1", "FB_AL01", ""), Alarm("AL_2", "FB_AL02", "CY99"));

        var ex = Assert.Throws<InvalidOperationException>(() => new ErrorGenerator().Generate(payload));

        // No device library either: its error is listed next to the field errors, not instead of them.
        Assert.Contains("AL_1", ex.Message);
        Assert.Contains("AL_2", ex.Message);
        Assert.Contains("Device library path is not set", ex.Message);
    }

    [Fact]
    public void GenerateModel_LenientModeSkipsUnresolvedAlarms()
    {
        var payload = Payload(null, Alarm("AL_1", "FB_AL01", ""));

        var json = new ErrorGenerator().GenerateModel(payload, throwOnAlarmErrors: false);

        using var doc = JsonDocument.Parse(json);
        Assert.Equal(0, doc.RootElement.GetProperty("alarms").GetArrayLength());
    }

    [Fact]
    public void Generate_WithoutAlarmsNeedsNoDeviceLibrary()
    {
        var payload = Payload(null, Cylinder("CY01", "MR1000", "DM2000"));

        var json = new ErrorGenerator().Generate(payload);

        using var doc = JsonDocument.Parse(json);
        Assert.Equal(0, doc.RootElement.GetProperty("alarms").GetArrayLength());
        Assert.True(doc.RootElement.TryGetProperty("deviceGroups", out _));
        Assert.Empty(ErrorGenerator.CollectWarnings(payload));
    }

    [Fact]
    public void Generate_ReadsErrorSectionFromDevicesJsonFile()
    {
        var path = Path.Combine(Path.GetTempPath(), $"devices-{Guid.NewGuid():N}.json");
        File.WriteAllText(path, """
            { "devices": [ { "deviceId": "cylinder", "name": "Cylinder",
              "error": { "errorSignal": "Status.Error", "errorIdSignal": "Status.ErrorID" }, "commands": {} } ] }
            """);
        try
        {
            var payload = Payload(null, Cylinder("CY01", "MR1000", "DM2000"), Alarm("AL_CY01", "FB_AL01", "CY01"));
            payload.DeviceLibraryPath = path;

            using var doc = JsonDocument.Parse(new ErrorGenerator().Generate(payload));

            var alarm = doc.RootElement.GetProperty("alarms")[0];
            Assert.Equal(0, alarm.GetProperty("index").GetInt32());
            Assert.Equal("FB_AL01", alarm.GetProperty("functionName").GetString());
            Assert.Equal("CY01", alarm.GetProperty("device").GetString());
            Assert.Equal("MR1000", alarm.GetProperty("error").GetString());
            Assert.Equal("DM2000", alarm.GetProperty("errorId").GetString());
        }
        finally
        {
            File.Delete(path);
        }
    }
}
