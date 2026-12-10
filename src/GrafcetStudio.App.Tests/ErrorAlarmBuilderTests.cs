using System.Text.Json;
using GrafcetStudio.App.Generators;
using GrafcetStudio.CodeGen.Template;
using HandlebarsDotNet;
using GrafcetStudio.CodeGen.Runtime.Models;
using GrafcetStudio.Domain.Models;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>
/// Error.mnm alarms: each Alarm row (app-only Device + Error, optional Compare) is wired to the Error / ErrorID
/// signals that its device's type names in Devices.json, resolved to the device's real addresses; the named
/// error gives the ErrorID value.
/// </summary>
public class ErrorAlarmBuilderTests
{
    private static List<DeviceType> Types(bool appOnly = true, bool withCompare = true) => new()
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
            new() { Id = "Active", Name = "Active", DataType = "Bool" },
            new() { Id = "Code", Name = "Code", DataType = "Int" },
            new() { Id = "Device", Name = "Device", DataType = "String", AppOnly = true },
            new() { Id = "Error", Name = "Error", DataType = "String", AppOnly = appOnly }
        }.Concat(withCompare
            ? new[] { new DeviceSignal { Id = "Compare", Name = "Compare", DataType = "String", AppOnly = true } }
            : Array.Empty<DeviceSignal>()).ToList() }
    };

    private static List<DeviceErrorCode> CylinderCodes() => new()
    {
        new() { Id = "ExtendNG", Code = 1, Message = "Extend timeout" },
        new() { Id = "RetractNG", Code = 2, Message = "Retract timeout" }
    };

    private static DeviceLibraryRoot Library(
        string errorSignal = "Status.Error", string errorIdSignal = "Status.ErrorID", List<DeviceErrorCode>? codes = null)
        => new(new List<DeviceLibraryEntry>
        {
            new() { DeviceId = "cylinder", Name = "Cylinder", Error = new DeviceErrorSignals
            {
                ErrorSignal = errorSignal,
                ErrorIdSignal = errorIdSignal,
                Codes = codes ?? CylinderCodes()
            } },
            new() { DeviceId = "motor", Name = "Motor" }
        });

    private static DeviceVariable Cylinder(string label, string? error = "", string? errorId = "") => new()
    {
        Label = label,
        Format = "Cylinder",
        SignalAddresses = new Dictionary<string, string> { ["CoilA"] = "", ["Status.Error"] = error ?? "", ["Status.ErrorID"] = errorId ?? "" }
    };

    private static DeviceVariable Alarm(string label, string device, string error = "ExtendNG", string compare = "", string active = "") => new()
    {
        Label = label,
        Format = "Alarm",
        SignalAddresses = new Dictionary<string, string>
        {
            ["Active"] = active, ["Code"] = "", ["Device"] = device, ["Error"] = error, ["Compare"] = compare
        }
    };

    private static CodegenPayload Payload(List<DeviceType>? types, params DeviceVariable[] variables)
    {
        var payload = new CodegenPayload { DeviceTypes = types ?? Types(), Variables = variables.ToList() };
        payload.EnrichVariables();
        return payload;
    }

    [Fact]
    public void Build_WiresEachAlarmToItsDeviceErrorAddressesAndNamedCode()
    {
        var payload = Payload(null,
            Cylinder("CY01", "MR1000", "DM2000"),
            Alarm("Err1", "CY01", "ExtendNG", active: "MR3000"),
            Alarm("Err2", "cy01", "retractng"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        Assert.Empty(result.Errors);
        Assert.Empty(result.Warnings);
        Assert.Collection(result.Alarms,
            alarm =>
            {
                Assert.Equal(("Err1", "CY01", "Cylinder", "ExtendNG"), (alarm.Name, alarm.Device, alarm.DeviceType, alarm.ErrorName));
                Assert.Equal(("MR1000", "DM2000", 1, "=", "Extend timeout"), (alarm.ErrorSignal, alarm.ErrorIdSignal, alarm.ErrorCode, alarm.CompareOp, alarm.Message));
                Assert.Equal("MR3000", alarm.Active);
            },
            alarm =>
            {
                Assert.Equal(("CY01", "RetractNG", 2, "Retract timeout"), (alarm.Device, alarm.ErrorName, alarm.ErrorCode, alarm.Message));
                // No address: the label path of the Alarm's own member.
                Assert.Equal("Err2.Active", alarm.Active);
            });
    }

    [Fact]
    public void Build_UsesVariableNameAndWarnsWhenErrorSignalHasNoAddress()
    {
        var payload = Payload(null, Cylinder("CY01", "MR1000", ""), Alarm("Err1", "CY01"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        Assert.Empty(result.Errors);
        Assert.Equal("CY01.Status.ErrorID", result.Alarms.Single().ErrorIdSignal);
        Assert.Contains(result.Warnings, warning => warning.Contains("CY01.Status.ErrorID") && warning.Contains("no address"));
    }

    [Fact]
    public void Build_WarnsAboutDeviceErrorsWithoutAlarm()
    {
        var payload = Payload(null,
            Cylinder("CY01", "MR1000", "DM2000"),
            Cylinder("CY02", "MR1001", "DM2002"),
            new DeviceVariable { Label = "M01", Format = "Motor" },
            Alarm("Err1", "CY01", "ExtendNG"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        Assert.Empty(result.Errors);
        var warning = Assert.Single(result.Warnings);
        Assert.Contains("3 device error(s)", warning);
        Assert.Contains("CY01.RetractNG, CY02.ExtendNG, CY02.RetractNG", warning);
        Assert.DoesNotContain("CY01.ExtendNG", warning);
        Assert.DoesNotContain("M01", warning);
    }

    [Theory]
    [InlineData("CY01", "", "", "Error is empty")]
    [InlineData("CY01", "Jammed", "", "Error \"Jammed\" is not an error of \"Cylinder\" in Devices.json (ExtendNG, RetractNG)")]
    [InlineData("", "ExtendNG", "", "Device is empty")]
    [InlineData("CY99", "ExtendNG", "", "Device \"CY99\" does not exist")]
    [InlineData("CY01", "ExtendNG", "<>", "Compare \"<>\" is not one of = < > <= >=")]
    [InlineData("CY01", "ExtendNG", "==", "Compare \"==\" is not one of = < > <= >=")]
    public void Build_RejectsAlarmWithBadFields(string device, string error, string compare, string expected)
    {
        var payload = Payload(null, Cylinder("CY01", "MR1000", "DM2000"), Alarm("Err_X", device, error, compare));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        Assert.Contains(result.Errors, message => message.Contains("Alarm \"Err_X\"") && message.Contains(expected));
        Assert.Empty(result.Alarms);
    }

    [Theory]
    [InlineData("CY01.Status.Error")]
    [InlineData("MR1000")]
    public void Build_RejectsActivePointingAtTheDeviceErrorSignal(string active)
    {
        // The old Alarm sheet wired Active to the device's Error; driving it from Error.mnm would overwrite it.
        var cylinder = active == "MR1000" ? Cylinder("CY01", "MR1000", "DM2000") : Cylinder("CY01");
        var payload = Payload(null, cylinder, Alarm("Err1", "CY01", active: active));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        var error = Assert.Single(result.Errors);
        Assert.Contains($"Alarm \"Err1\": Active \"{active}\" is the device's own error signal", error);
        Assert.Empty(result.Alarms);
    }

    [Theory]
    [InlineData("", "=")]
    [InlineData(">=", ">=")]
    [InlineData(" < ", "<")]
    public void Build_TakesCompareOperatorFromTheAlarmRow(string compare, string expected)
    {
        var payload = Payload(null, Cylinder("CY01", "MR1000", "DM2000"), Alarm("Err1", "CY01", "ExtendNG", compare));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        Assert.Empty(result.Errors);
        Assert.Equal(expected, result.Alarms.Single().CompareOp);
    }

    [Fact]
    public void Build_CompareMemberIsOptional()
    {
        var alarm = Alarm("Err1", "CY01");
        alarm.SignalAddresses.Remove("Compare");
        var payload = Payload(Types(withCompare: false), Cylinder("CY01", "MR1000", "DM2000"), alarm);

        var result = ErrorAlarmBuilder.Build(payload, Library());

        Assert.Empty(result.Errors);
        Assert.Equal("=", result.Alarms.Single().CompareOp);
    }

    [Fact]
    public void Build_RejectsTwoAlarmsWatchingTheSameDeviceErrorWithTheSameCompare()
    {
        var payload = Payload(null,
            Cylinder("CY01", "MR1000", "DM2000"),
            Alarm("Err_A", "CY01", "ExtendNG"),
            Alarm("Err_B", "cy01", "extendng", "="),
            Alarm("Err_C", "CY01", "ExtendNG", ">"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        var error = Assert.Single(result.Errors);
        Assert.Contains("Alarm \"Err_B\"", error);
        Assert.Contains("already watched by \"Err_A\"", error);
    }

    [Fact]
    public void Build_RejectsDeviceTypeWithoutCodes()
    {
        var payload = Payload(null, Cylinder("CY01", "MR1000", "DM2000"), Alarm("Err1", "CY01"));

        var result = ErrorAlarmBuilder.Build(payload, Library(codes: new List<DeviceErrorCode>()));

        var error = Assert.Single(result.Errors);
        Assert.Contains("\"Cylinder\" has no error \"codes\"", error);
    }

    [Fact]
    public void Build_RejectsCodesThatCannotBeMatched_OncePerType()
    {
        var codes = new List<DeviceErrorCode>
        {
            new() { Id = "ExtendNG", Code = 1 },
            new() { Id = "extendng", Code = 3 },
            new() { Id = "RetractNG" },
            new() { Id = " ", Code = 4 }
        };
        var payload = Payload(null,
            Cylinder("CY01", "MR1000", "DM2000"),
            Alarm("Err1", "CY01"),
            Alarm("Err2", "CY01", "RetractNG"));

        var result = ErrorAlarmBuilder.Build(payload, Library(codes: codes));

        Assert.Equal(3, result.Errors.Count);
        Assert.Contains(result.Errors, error => error.Contains("error \"extendng\" is listed twice"));
        Assert.Contains(result.Errors, error => error.Contains("error \"RetractNG\" has no \"code\""));
        Assert.Contains(result.Errors, error => error.Contains("an error code has no \"id\""));
        Assert.Empty(result.Alarms);
    }

    [Fact]
    public void Build_RejectsDeviceTypeWithoutErrorSection()
    {
        var payload = Payload(null, new DeviceVariable { Label = "M01", Format = "Motor" }, Alarm("Err1", "M01"));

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
            Alarm("Err1", "CY01"),
            Alarm("Err2", "CY02"));

        var result = ErrorAlarmBuilder.Build(payload, Library(errorIdSignal: "Sts.ErrorID"));

        var error = Assert.Single(result.Errors);
        Assert.Contains("error.errorIdSignal \"Sts.ErrorID\"", error);
        Assert.Contains("Struct Data \"Cylinder\"", error);
    }

    [Fact]
    public void Build_RequiresAlarmFieldsToBeApp()
    {
        var payload = Payload(Types(appOnly: false), Cylinder("CY01", "MR1000", "DM2000"), Alarm("Err1", "CY01"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        var error = Assert.Single(result.Errors);
        Assert.Contains("Struct Data \"Alarm\": Error must be App only (VarType App in the StructData sheet, then Sync from Excel)", error);
    }

    [Fact]
    public void Build_RequiresActiveMemberOnThePlc()
    {
        var types = Types();
        var alarmType = types.Single(type => type.Name == "Alarm");
        alarmType.Signals.Remove(alarmType.Signals.Single(signal => signal.Name == "Active"));
        var payload = Payload(types, Cylinder("CY01", "MR1000", "DM2000"), Alarm("Err1", "CY01"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        var error = Assert.Single(result.Errors);
        Assert.Contains("Struct Data \"Alarm\": add the member Active", error);
    }

    [Fact]
    public void Generate_ThrowsListingEveryAlarmError()
    {
        var payload = Payload(null, Alarm("Err1", ""), Alarm("Err2", "CY99"));

        var ex = Assert.Throws<InvalidOperationException>(() => new ErrorGenerator().Generate(payload));

        // No device library either: its error is listed next to the field errors, not instead of them.
        Assert.Contains("Err1", ex.Message);
        Assert.Contains("Err2", ex.Message);
        Assert.Contains("Device library path is not set", ex.Message);
    }

    [Fact]
    public void GenerateModel_LenientModeSkipsUnresolvedAlarms()
    {
        var payload = Payload(null, Alarm("Err1", ""));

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

    private static string WriteLibrary(string codesJson)
    {
        var path = Path.Combine(Path.GetTempPath(), $"devices-{Guid.NewGuid():N}.json");
        File.WriteAllText(path, $$"""
            { "devices": [ { "deviceId": "cylinder", "name": "Cylinder",
              "error": { "errorSignal": "Status.Error", "errorIdSignal": "Status.ErrorID", "codes": {{codesJson}} },
              "commands": {} } ] }
            """);
        return path;
    }

    [Fact]
    public void Generate_ReadsErrorSectionFromDevicesJsonFile()
    {
        var path = WriteLibrary("""[ { "id": "ExtendNG", "code": 1, "message": "Extend timeout" } ]""");
        try
        {
            var payload = Payload(null, Cylinder("CY01", "MR1000", "DM2000"), Alarm("Err1", "CY01", active: "MR3000"));
            payload.DeviceLibraryPath = path;
            payload.Project = new ProjectInfo { Plc = new PlcPayloadInfo { DeviceCode = "KV-X550" } };

            using var doc = JsonDocument.Parse(new ErrorGenerator().Generate(payload));

            var alarm = doc.RootElement.GetProperty("alarms")[0];
            Assert.Equal(0, alarm.GetProperty("index").GetInt32());
            Assert.Equal("Err1", alarm.GetProperty("name").GetString());
            Assert.Equal("CY01", alarm.GetProperty("device").GetString());
            Assert.Equal("ExtendNG", alarm.GetProperty("errorName").GetString());
            Assert.Equal(1, alarm.GetProperty("errorCode").GetInt32());
            Assert.Equal("=", alarm.GetProperty("compare").GetString());
            Assert.Equal("MR1000", alarm.GetProperty("errorSignal").GetString());
            Assert.Equal("DM2000", alarm.GetProperty("errorIdSignal").GetString());
            Assert.Equal("MR3000", alarm.GetProperty("active").GetString());
            Assert.Equal("Extend timeout", alarm.GetProperty("message").GetString());
            Assert.Equal("KV-X550", doc.RootElement.GetProperty("project").GetProperty("plc").GetProperty("deviceCode").GetString());
        }
        finally
        {
            File.Delete(path);
        }
    }

    [Fact]
    public void Generate_OldNumericIdsStillLoadTheLibraryAndAskForCode()
    {
        // The v1 format ("id": 1, no "code") must not make Devices.json unreadable for everything else.
        var path = WriteLibrary("""[ { "id": 1, "message": "Extend timeout" } ]""");
        try
        {
            var payload = Payload(null, Cylinder("CY01", "MR1000", "DM2000"), Alarm("Err1", "CY01", "1"));
            payload.DeviceLibraryPath = path;

            var ex = Assert.Throws<InvalidOperationException>(() => new ErrorGenerator().Generate(payload));

            Assert.Contains("error \"1\" has no \"code\"", ex.Message);
            Assert.DoesNotContain("cannot be read", ex.Message);
        }
        finally
        {
            File.Delete(path);
        }
    }

    [Fact]
    public void CollectWarnings_ExplainsWhenNoStructIsAnAlarm()
    {
        // An Alarm struct without the App members: nothing is an Alarm yet.
        var types = Types().Where(type => type.Name != "Alarm").ToList();
        types.Add(new DeviceType { Id = "t-old-alarm", Name = "Alarm", Signals = new List<DeviceSignal>
        {
            new() { Id = "Active", Name = "Active", DataType = "Bool" },
            new() { Id = "Code", Name = "Code", DataType = "Int" },
            new() { Id = "NameFuntion", Name = "NameFuntion", DataType = "Bool" }
        } });
        var path = WriteLibrary("""[ { "id": "ExtendNG", "code": 1 } ]""");
        try
        {
            var oldAlarm = new DeviceVariable
            {
                Label = "Err1", Format = "Alarm",
                SignalAddresses = new Dictionary<string, string> { ["Active"] = "CY302.Status.Error", ["Code"] = "", ["NameFuntion"] = "Alarm[0]" }
            };
            var payload = Payload(types, Cylinder("CY302", "MR1000", "DM2000"), oldAlarm);
            payload.DeviceLibraryPath = path;

            using var doc = JsonDocument.Parse(new ErrorGenerator().Generate(payload));
            var warning = Assert.Single(ErrorGenerator.CollectWarnings(payload));

            Assert.Equal(0, doc.RootElement.GetProperty("alarms").GetArrayLength());
            Assert.Contains("CY302.ExtendNG", warning);
            Assert.Contains("No Alarm found", warning);
            Assert.Contains("App members Device and Error", warning);
        }
        finally
        {
            File.Delete(path);
        }
    }

    // Same text as templates/simple/Error.hbs (templates/ is not in git).
    private const string ErrorTemplate = """
        ;DEVICE:{{project.Plc.DeviceCode}}
        ;MODULE:Error
        ;MODULE_TYPE:0
        ;<h1/>Alarm
        {{#each alarms}}
        ;[{{index}}] {{name}} : {{device}}.{{errorName}} (ErrorID {{{compare}}} {{errorCode}}) {{{message}}}
        LD   {{errorSignal}}
        AND{{{compare}}} {{errorIdSignal}} #{{errorCode}}
        OUT  {{active}}
        ;TODO call Alarm for {{name}}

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
        var path = WriteLibrary("""
            [ { "id": "ExtendNG", "code": 1, "message": "Extend timeout" },
              { "id": "RetractNG", "code": 2, "message": "Retract <timeout>" } ]
            """);
        try
        {
            var payload = Payload(null,
                Cylinder("CY01", "MR1000", "DM2000"),
                Alarm("Err1", "CY01", "ExtendNG", active: "MR3000"),
                Alarm("Err2", "CY01", "RetractNG", ">="));
            payload.DeviceLibraryPath = path;
            payload.TemplateProfile = "simple";
            payload.Project = new ProjectInfo { Plc = new PlcPayloadInfo { DeviceCode = "KV-X550" } };
            var templates = new TemplateManager(Handlebars.Create());
            templates.LoadTemplate("simple.Error", ErrorTemplate);

            var output = new CodeGeneratorService(new ICodeGenerator[] { new ErrorOnlyGenerator() }, templates)
                .Generate("Keyence", payload).Files.Single().Content.Replace("\r\n", "\n");

            Assert.StartsWith(";DEVICE:KV-X550\n", output);
            Assert.Contains(
                ";[0] Err1 : CY01.ExtendNG (ErrorID = 1) Extend timeout\n" +
                "LD   MR1000\nAND= DM2000 #1\nOUT  MR3000\n", output);
            Assert.Contains(
                ";[1] Err2 : CY01.RetractNG (ErrorID >= 2) Retract <timeout>\n" +
                "LD   MR1000\nAND>= DM2000 #2\nOUT  Err2.Active\n", output);
        }
        finally
        {
            File.Delete(path);
        }
    }
}
