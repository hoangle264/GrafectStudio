using System.Text.Json;
using GrafcetStudio.App.Generators;
using GrafcetStudio.CodeGen.Template;
using HandlebarsDotNet;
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
            new() { Id = "Device", Name = "Device", DataType = "String", AppOnly = true },
            new() { Id = "ErrorCode", Name = "ErrorCode", DataType = "UInt", AppOnly = true }
        } }
    };

    private static DeviceLibraryRoot Library(string errorSignal = "Status.Error", string errorIdSignal = "Status.ErrorID")
        => new(new List<DeviceLibraryEntry>
        {
            new() { DeviceId = "cylinder", Name = "Cylinder", Error = new DeviceErrorSignals
            {
                ErrorSignal = errorSignal,
                ErrorIdSignal = errorIdSignal,
                Codes = new List<DeviceErrorCode> { new() { Id = 1, Message = "Extend timeout" }, new() { Id = 2, Message = "Retract timeout" } }
            } },
            new() { DeviceId = "motor", Name = "Motor" }
        });

    private static DeviceVariable Cylinder(string label, string? error = "", string? errorId = "") => new()
    {
        Label = label,
        Format = "Cylinder",
        SignalAddresses = new Dictionary<string, string> { ["CoilA"] = "", ["Status.Error"] = error ?? "", ["Status.ErrorID"] = errorId ?? "" }
    };

    private static DeviceVariable Alarm(string label, string functionName, string device, string errorCode = "1") => new()
    {
        Label = label,
        Format = "Alarm",
        SignalAddresses = new Dictionary<string, string>
        {
            ["Trigger"] = "", ["FunctionName"] = functionName, ["Device"] = device, ["ErrorCode"] = errorCode
        }
    };

    private static CodegenPayload Payload(List<DeviceType>? types, params DeviceVariable[] variables)
    {
        var payload = new CodegenPayload { DeviceTypes = types ?? Types(), Variables = variables.ToList() };
        payload.EnrichVariables();
        return payload;
    }

    [Fact]
    public void Build_WiresEachAlarmToItsDeviceErrorAddressesAndCode()
    {
        var payload = Payload(null,
            Cylinder("CY01", "MR1000", "DM2000"),
            Alarm("AL_CY01_1", "FB_AL01", "CY01", "1"),
            Alarm("AL_CY01_2", "FB_AL02", "cy01", "2"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        Assert.Empty(result.Errors);
        Assert.Empty(result.Warnings);
        Assert.Collection(result.Alarms,
            alarm =>
            {
                Assert.Equal(("AL_CY01_1", "FB_AL01", "CY01", "Cylinder"), (alarm.Name, alarm.FunctionName, alarm.Device, alarm.DeviceType));
                Assert.Equal(("MR1000", "DM2000", 1, "Extend timeout"), (alarm.Error, alarm.ErrorId, alarm.ErrorCode, alarm.Message));
            },
            alarm => Assert.Equal(("FB_AL02", "CY01", 2, "Retract timeout"), (alarm.FunctionName, alarm.Device, alarm.ErrorCode, alarm.Message)));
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
    public void Build_WarnsAboutErrorCodesWithoutAlarm()
    {
        var payload = Payload(null,
            Cylinder("CY01", "MR1000", "DM2000"),
            Cylinder("CY02", "MR1001", "DM2002"),
            new DeviceVariable { Label = "M01", Format = "Motor" },
            Alarm("AL_CY01_1", "FB_AL01", "CY01", "1"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        Assert.Empty(result.Errors);
        var warning = Assert.Single(result.Warnings);
        Assert.Contains("3 device error code(s)", warning);
        Assert.Contains("CY01 #2, CY02 #1, CY02 #2", warning);
        Assert.DoesNotContain("CY01 #1", warning);
        Assert.DoesNotContain("M01", warning);
    }

    [Theory]
    [InlineData("", "ErrorCode is empty")]
    [InlineData("1a", "ErrorCode \"1a\" is not a whole number")]
    [InlineData("-1", "ErrorCode \"-1\" is not a whole number")]
    [InlineData("3", "ErrorCode 3 is not in the error codes of \"Cylinder\" in Devices.json (1, 2)")]
    public void Build_RejectsBadErrorCode(string errorCode, string expected)
    {
        var payload = Payload(null, Cylinder("CY01", "MR1000", "DM2000"), Alarm("AL_X", "FB_AL01", "CY01", errorCode));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        Assert.Contains(result.Errors, error => error.Contains("Alarm \"AL_X\"") && error.Contains(expected));
        Assert.Empty(result.Alarms);
    }

    [Fact]
    public void Build_RejectsTwoAlarmsWatchingTheSameDeviceCode()
    {
        var payload = Payload(null,
            Cylinder("CY01", "MR1000", "DM2000"),
            Alarm("AL_A", "FB_AL01", "CY01", "1"),
            Alarm("AL_B", "FB_AL02", "cy01", "1"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        var error = Assert.Single(result.Errors);
        Assert.Contains("Alarm \"AL_B\"", error);
        Assert.Contains("already watched by \"AL_A\"", error);
    }

    [Fact]
    public void Build_RejectsDeviceTypeWithoutCodes()
    {
        var library = new DeviceLibraryRoot(new List<DeviceLibraryEntry>
        {
            new() { DeviceId = "cylinder", Error = new DeviceErrorSignals { ErrorSignal = "Status.Error", ErrorIdSignal = "Status.ErrorID" } }
        });
        var payload = Payload(null, Cylinder("CY01", "MR1000", "DM2000"), Alarm("AL_CY01", "FB_AL01", "CY01"));

        var result = ErrorAlarmBuilder.Build(payload, library);

        var error = Assert.Single(result.Errors);
        Assert.Contains("\"Cylinder\" has no error \"codes\"", error);
    }

    [Fact]
    public void Build_RequiresErrorCodeMemberInAlarmStruct()
    {
        var types = Types();
        var alarmType = types.Single(type => type.Name == "Alarm");
        alarmType.Signals.Remove(alarmType.Signals.Single(signal => signal.Name == "ErrorCode"));
        var payload = Payload(types, Cylinder("CY01", "MR1000", "DM2000"), Alarm("AL_CY01", "FB_AL01", "CY01"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        var error = Assert.Single(result.Errors);
        Assert.Contains("Struct Data \"Alarm\": add the App only member(s) ErrorCode", error);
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
              "error": { "errorSignal": "Status.Error", "errorIdSignal": "Status.ErrorID",
                         "codes": [ { "id": 1, "message": "Extend timeout" } ] },
              "commands": {} } ] }
            """);
        try
        {
            var payload = Payload(null, Cylinder("CY01", "MR1000", "DM2000"), Alarm("AL_CY01", "FB_AL01", "CY01"));
            payload.DeviceLibraryPath = path;
            payload.Project = new ProjectInfo { Plc = new PlcPayloadInfo { DeviceCode = "KV-X550" } };

            using var doc = JsonDocument.Parse(new ErrorGenerator().Generate(payload));

            var alarm = doc.RootElement.GetProperty("alarms")[0];
            Assert.Equal(0, alarm.GetProperty("index").GetInt32());
            Assert.Equal("FB_AL01", alarm.GetProperty("functionName").GetString());
            Assert.Equal("CY01", alarm.GetProperty("device").GetString());
            Assert.Equal("MR1000", alarm.GetProperty("error").GetString());
            Assert.Equal("DM2000", alarm.GetProperty("errorId").GetString());
            Assert.Equal(1, alarm.GetProperty("errorCode").GetInt32());
            Assert.Equal("Extend timeout", alarm.GetProperty("message").GetString());
            Assert.Equal("KV-X550", doc.RootElement.GetProperty("project").GetProperty("plc").GetProperty("deviceCode").GetString());
        }
        finally
        {
            File.Delete(path);
        }
    }

    [Fact]
    public void CollectWarnings_ExplainsWhenNoStructIsAnAlarm()
    {
        // The project's Alarm struct before migration: PLC members plus the old NameFuntion field.
        var types = Types().Where(type => type.Name != "Alarm").ToList();
        types.Add(new DeviceType { Id = "t-old-alarm", Name = "Alarm", Signals = new List<DeviceSignal>
        {
            new() { Id = "Active", Name = "Active", DataType = "Bool" },
            new() { Id = "Code", Name = "Code", DataType = "Int" },
            new() { Id = "NameFuntion", Name = "NameFuntion", DataType = "Bool" }
        } });
        var path = Path.Combine(Path.GetTempPath(), $"devices-{Guid.NewGuid():N}.json");
        File.WriteAllText(path, """
            { "devices": [ { "deviceId": "cylinder", "name": "Cylinder",
              "error": { "errorSignal": "Status.Error", "errorIdSignal": "Status.ErrorID", "codes": [ { "id": 1 } ] },
              "commands": {} } ] }
            """);
        try
        {
            var oldAlarm = new DeviceVariable
            {
                Label = "AL_CY302", Format = "Alarm",
                SignalAddresses = new Dictionary<string, string> { ["Active"] = "", ["Code"] = "", ["NameFuntion"] = "CY302" }
            };
            var payload = Payload(types, Cylinder("CY302", "MR1000", "DM2000"), oldAlarm);
            payload.DeviceLibraryPath = path;

            using var doc = JsonDocument.Parse(new ErrorGenerator().Generate(payload));
            var warning = Assert.Single(ErrorGenerator.CollectWarnings(payload));

            Assert.Equal(0, doc.RootElement.GetProperty("alarms").GetArrayLength());
            Assert.Contains("CY302 #1", warning);
            Assert.Contains("No Alarm found", warning);
            Assert.Contains("FunctionName, Device and ErrorCode", warning);
        }
        finally
        {
            File.Delete(path);
        }
    }

    [Theory]
    [InlineData(null, "=")]
    [InlineData("", "=")]
    [InlineData(">=", ">=")]
    [InlineData(" < ", "<")]
    public void Build_TakesCompareOperatorFromCode(string? op, string expected)
    {
        var library = new DeviceLibraryRoot(new List<DeviceLibraryEntry>
        {
            new() { DeviceId = "cylinder", Error = new DeviceErrorSignals
            {
                ErrorSignal = "Status.Error", ErrorIdSignal = "Status.ErrorID",
                Codes = new List<DeviceErrorCode> { new() { Id = 100, Op = op } }
            } }
        });
        var payload = Payload(null, Cylinder("CY01", "MR1000", "DM2000"), Alarm("AL_CY01", "FB_AL01", "CY01", "100"));

        var result = ErrorAlarmBuilder.Build(payload, library);

        Assert.Empty(result.Errors);
        Assert.Equal(expected, result.Alarms.Single().CompareOp);
    }

    [Theory]
    [InlineData("<>")]
    [InlineData("==")]
    [InlineData("!=")]
    public void Build_RejectsUnknownCompareOperator(string op)
    {
        var library = new DeviceLibraryRoot(new List<DeviceLibraryEntry>
        {
            new() { DeviceId = "cylinder", Error = new DeviceErrorSignals
            {
                ErrorSignal = "Status.Error", ErrorIdSignal = "Status.ErrorID",
                Codes = new List<DeviceErrorCode> { new() { Id = 1 }, new() { Id = 100, Op = op } }
            } }
        });
        var payload = Payload(null, Cylinder("CY01", "MR1000", "DM2000"), Alarm("AL_CY01", "FB_AL01", "CY01", "1"));

        var result = ErrorAlarmBuilder.Build(payload, library);

        var error = Assert.Single(result.Errors);
        Assert.Contains($"error code 100: op \"{op}\" is not one of = < > <= >=", error);
    }

    // Same text as templates/simple/Error.hbs (templates/ is not in git).
    private const string ErrorTemplate = """
        ;DEVICE:{{project.Plc.DeviceCode}}
        ;MODULE:Error
        ;MODULE_TYPE:0
        ;<h1/>Alarm
        {{#each alarms}}
        ;[{{index}}] {{name}} : {{device}} ({{deviceType}}) ErrorID {{{compare}}} {{errorCode}} {{{message}}}
        LD   {{error}}
        AND{{{compare}}} {{errorId}} #{{errorCode}}
        OUT  {{functionName}}.Active
        LD   CR2002
        FB   {{functionName}}

        {{/each}}
        """;

    private sealed class ErrorOnlyGenerator : ICodeGenerator
    {
        public string Platform => "Keyence";

        public IEnumerable<CodegenFile> GenerateFiles(CodegenPayload payload)
        {
            yield return new CodegenFile { Path = "Error.mnm", Content = new ErrorGenerator().Generate(payload) };
        }
    }

    [Fact]
    public void ErrorTemplate_RendersOneBlockPerAlarm()
    {
        var path = Path.Combine(Path.GetTempPath(), $"devices-{Guid.NewGuid():N}.json");
        File.WriteAllText(path, """
            { "devices": [ { "deviceId": "cylinder", "name": "Cylinder",
              "error": { "errorSignal": "Status.Error", "errorIdSignal": "Status.ErrorID",
                         "codes": [ { "id": 1, "message": "Extend timeout" }, { "id": 2, "op": ">=", "message": "Retract <timeout>" } ] },
              "commands": {} } ] }
            """);
        try
        {
            var payload = Payload(null,
                Cylinder("CY01", "MR1000", "DM2000"),
                Alarm("AL_CY01_1", "FB_AL01", "CY01", "1"),
                Alarm("AL_CY01_2", "FB_AL02", "CY01", "2"));
            payload.DeviceLibraryPath = path;
            payload.TemplateProfile = "simple";
            payload.Project = new ProjectInfo { Plc = new PlcPayloadInfo { DeviceCode = "KV-X550" } };
            var templates = new TemplateManager(Handlebars.Create());
            templates.LoadTemplate("simple.Error", ErrorTemplate);

            var output = new CodeGeneratorService(new ICodeGenerator[] { new ErrorOnlyGenerator() }, templates)
                .Generate("Keyence", payload).Files.Single().Content.Replace("\r\n", "\n");

            Assert.StartsWith(";DEVICE:KV-X550\n", output);
            Assert.Contains(
                ";[0] AL_CY01_1 : CY01 (Cylinder) ErrorID = 1 Extend timeout\n" +
                "LD   MR1000\nAND= DM2000 #1\nOUT  FB_AL01.Active\nLD   CR2002\nFB   FB_AL01\n", output);
            Assert.Contains(
                ";[1] AL_CY01_2 : CY01 (Cylinder) ErrorID >= 2 Retract <timeout>\n" +
                "LD   MR1000\nAND>= DM2000 #2\nOUT  FB_AL02.Active\nLD   CR2002\nFB   FB_AL02\n", output);
        }
        finally
        {
            File.Delete(path);
        }
    }
}
