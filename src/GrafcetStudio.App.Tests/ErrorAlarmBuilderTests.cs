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
    [InlineData("CY01", "Jammed", "", "Error \"Jammed\" is neither an error of \"Cylinder\" in Devices.json (ExtendNG, RetractNG) nor a Bool member of it")]
    [InlineData("CY01", "Status.ErrorID", "", "Error \"Status.ErrorID\" is neither an error of \"Cylinder\"")]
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
        var payload = Payload(TypesWithStepper(), Alarm("Err1", ""), Alarm("Err2", "CY99"),
            Cylinder("CY01", "MR1000", "DM2000"), Alarm("Err3", "CY01", "ExtendNG"), Stepper("SM01", "R2003"), Alarm("Err4", "SM01", "AlmIn"));

        var ex = Assert.Throws<InvalidOperationException>(() => new ErrorGenerator().Generate(payload));

        // No device library either (Err3 needs it): its error is listed next to the field errors, not instead of them.
        Assert.Contains("Err1", ex.Message);
        Assert.Contains("Err2", ex.Message);
        Assert.Contains("Device library path is not set", ex.Message);
        // A bit alarm on a Bool member needs no library and has no error.
        Assert.DoesNotContain("Err4", ex.Message);
    }

    [Fact]
    public void Generate_WithOnlyBitAlarmsOnMembersNeedsNoDeviceLibrary()
    {
        var payload = Payload(TypesWithStepper(), Stepper("SM01", "R2003"), Alarm("Err1", "SM01", "AlmIn"));

        Assert.Empty(ErrorAlarmBuilder.Build(payload).Errors);
        Assert.Empty(ErrorGenerator.CollectWarnings(payload));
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

            // The template block editor keeps ";DEVICE:"; the formatter writes it the way KV STUDIO reads it.
            Assert.StartsWith("DEVICE:KV-X550\n;MODULE:Error\n", output);
            Assert.EndsWith("END\nENDH\n", output);
            Assert.Contains(
                ";[0] Err1 : CY01.ExtendNG (ErrorID = 1) Extend timeout\n" +
                "LD MR1000\nAND= DM2000 #1\nOUT MR3000\n", output);
            Assert.Contains(
                ";[1] Err2 : CY01.RetractNG (ErrorID >= 2) Retract <timeout>\n" +
                "LD MR1000\nAND>= DM2000 #2\nOUT Err2.Active\n", output);
        }
        finally
        {
            File.Delete(path);
        }
    }

    // ---- Bit alarms: no ErrorID, the alarm is on while one Bool is on ----

    private static List<DeviceType> TypesWithStepper()
    {
        var types = Types();
        types.Add(new() { Id = "t-step", Name = "Stepper", Signals = new List<DeviceSignal>
        {
            new() { Id = "Pulse", Name = "Pulse", DataType = "Bool" },
            new() { Id = "AlmIn", Name = "AlmIn", DataType = "Bool" },
            new() { Id = "Speed", Name = "Speed", DataType = "Int" }
        } });
        return types;
    }

    private static DeviceVariable Stepper(string label, string almIn = "") => new()
    {
        Label = label,
        Format = "Stepper",
        SignalAddresses = new Dictionary<string, string> { ["Pulse"] = "", ["AlmIn"] = almIn, ["Speed"] = "" }
    };

    private static DeviceLibraryRoot LibraryWithStepper(string stepperErrorSignal = "")
        => new(Library().Devices.Concat(new[]
        {
            new DeviceLibraryEntry
            {
                DeviceId = "stepper", Name = "Stepper",
                Error = stepperErrorSignal.Length > 0 ? new DeviceErrorSignals { ErrorSignal = stepperErrorSignal } : null
            }
        }).ToList());

    [Fact]
    public void Build_BitAlarmOnABoolMember_NeedsNoErrorSection()
    {
        var payload = Payload(TypesWithStepper(), Stepper("SM01", "R2003"), Alarm("Err1", "SM01", "almin"));

        var result = ErrorAlarmBuilder.Build(payload, LibraryWithStepper());

        Assert.Empty(result.Errors);
        Assert.Empty(result.Warnings);
        var alarm = Assert.Single(result.Alarms);
        Assert.True(alarm.BitOnly);
        Assert.Equal(("SM01", "Stepper", "AlmIn", "R2003", "", "="), (alarm.Device, alarm.DeviceType, alarm.ErrorName, alarm.ErrorSignal, alarm.ErrorIdSignal, alarm.CompareOp));
    }

    [Fact]
    public void Build_ErrorEmptyOnADevice_WatchesItsErrorSignalAndCoversAllItsErrors()
    {
        var payload = Payload(null, Cylinder("CY01", "MR1000", "DM2000"), Cylinder("CY02", "MR1100", "DM2100"),
            Alarm("Err1", "CY01", ""),
            Alarm("Err2", "CY02", "ExtendNG"));

        var result = ErrorAlarmBuilder.Build(payload, Library());

        Assert.Empty(result.Errors);
        Assert.Collection(result.Alarms,
            alarm =>
            {
                Assert.True(alarm.BitOnly);
                Assert.Equal(("CY01", "", "MR1000", ""), (alarm.Device, alarm.ErrorName, alarm.ErrorSignal, alarm.ErrorIdSignal));
            },
            alarm => Assert.False(alarm.BitOnly));
        var warning = Assert.Single(result.Warnings);
        Assert.Contains("1 device error(s)", warning);
        Assert.Contains("CY02.RetractNG", warning);
        Assert.DoesNotContain("CY01", warning);
    }

    [Fact]
    public void Build_DeviceWithOnlyAnErrorSignal_IsReportedUntilAnAlarmWatchesIt()
    {
        var types = TypesWithStepper();
        var library = LibraryWithStepper("AlmIn");

        var without = ErrorAlarmBuilder.Build(Payload(types, Stepper("SM01", "R2003"), Alarm("Err1", "SM01", "Pulse")), library);
        var bySignal = ErrorAlarmBuilder.Build(Payload(types, Stepper("SM01", "R2003"), Alarm("Err1", "SM01", "")), library);
        var byMember = ErrorAlarmBuilder.Build(Payload(types, Stepper("SM01", "R2003"), Alarm("Err1", "SM01", "AlmIn")), library);

        Assert.Empty(without.Errors);
        Assert.Contains(without.Warnings, warning => warning.Contains("SM01.AlmIn"));
        Assert.Empty(bySignal.Errors);
        Assert.Equal("R2003", Assert.Single(bySignal.Alarms).ErrorSignal);
        Assert.DoesNotContain(bySignal.Warnings, warning => warning.Contains("SM01"));
        Assert.Empty(byMember.Errors);
        Assert.DoesNotContain(byMember.Warnings, warning => warning.Contains("SM01"));
    }

    [Fact]
    public void Build_AnErrorCodeWinsOverAMemberOfTheSameName()
    {
        var types = Types();
        types.Single(type => type.Name == "Cylinder").Signals.Add(new DeviceSignal { Id = "ExtendNG", Name = "ExtendNG", DataType = "Bool" });
        var payload = Payload(types, Cylinder("CY01", "MR1000", "DM2000"), Alarm("Err1", "CY01", "ExtendNG"));

        var alarm = Assert.Single(ErrorAlarmBuilder.Build(payload, Library()).Alarms);

        Assert.False(alarm.BitOnly);
        Assert.Equal(1, alarm.ErrorCode);
    }

    [Theory]
    [InlineData("DoorOpen", "", "", "Device \"DoorOpen\" is a Bool variable, not a device")]
    [InlineData("DoorOpen", "Open", "", "Device \"DoorOpen\" is a Bool variable, not a device")]
    [InlineData("Count1", "", "", "Device \"Count1\" is a Int variable, not a device")]
    [InlineData("M01", "", "", "Error is empty, so the alarm watches the error signal of \"M01\", but \"Motor\" has no errorSignal in Devices.json")]
    [InlineData("SM01", "AlmIn", ">=", "Compare \">=\" only applies to an ErrorID alarm")]
    [InlineData("SM01", "Speed", "", "\"Stepper\" has no \"error\" section in Devices.json")]
    public void Build_RejectsBadBitAlarm(string device, string error, string compare, string expected)
    {
        var payload = Payload(TypesWithStepper(),
            new DeviceVariable { Label = "DoorOpen", Format = "Bool", Address = "R1005" }, new DeviceVariable { Label = "Count1", Format = "Int", Address = "DM10" },
            new DeviceVariable { Label = "M01", Format = "Motor" }, Stepper("SM01", "R2003"),
            Alarm("Err_X", device, error, compare));

        var result = ErrorAlarmBuilder.Build(payload, LibraryWithStepper());

        Assert.Contains(result.Errors, message => message.Contains("Alarm \"Err_X\"") && message.Contains(expected));
        Assert.Empty(result.Alarms);
    }

    [Fact]
    public void Build_RejectsTwoBitAlarmsOnTheSameBit_AndActiveOnTheWatchedBit()
    {
        var payload = Payload(TypesWithStepper(), Stepper("SM01", "R2003"),
            Alarm("Err_A", "SM01", "AlmIn"),
            Alarm("Err_B", "sm01", "almin"),
            Alarm("Err_C", "SM01", "Pulse", active: "SM01.Pulse"));

        var result = ErrorAlarmBuilder.Build(payload, LibraryWithStepper());

        Assert.Equal(2, result.Errors.Count);
        Assert.Contains(result.Errors, error => error.Contains("Alarm \"Err_B\": SM01.AlmIn is already watched by \"Err_A\""));
        Assert.Contains(result.Errors, error => error.Contains("Alarm \"Err_C\": Active \"SM01.Pulse\" is the bit the alarm watches"));
        Assert.Equal("Err_A", Assert.Single(result.Alarms).Name);
    }

    [Fact]
    public void GenerateModel_MarksBitAlarmsAndLeavesErrorCodeOut()
    {
        var payload = Payload(TypesWithStepper(), Stepper("SM01", "R2003"), Alarm("Err1", "SM01", "AlmIn", active: "MR3000"));

        using var doc = JsonDocument.Parse(new ErrorGenerator().Generate(payload));

        var alarm = doc.RootElement.GetProperty("alarms").EnumerateArray().Single();
        Assert.True(alarm.GetProperty("bitOnly").GetBoolean());
        Assert.Equal(JsonValueKind.Null, alarm.GetProperty("errorCode").ValueKind);
        Assert.Equal("R2003", alarm.GetProperty("errorSignal").GetString());
        Assert.Equal("", alarm.GetProperty("errorIdSignal").GetString());
        Assert.Equal("MR3000", alarm.GetProperty("active").GetString());
    }

    [Fact]
    public void ErrorTemplate_CanRenderBitAlarmsWithoutErrorId()
    {
        const string template = """
            {{#each alarms}}
            {{#if bitOnly}}
            LD   {{errorSignal}}
            {{else}}
            LD   {{errorSignal}}
            AND{{{compare}}} {{errorIdSignal}} #{{errorCode}}
            {{/if}}
            OUT  {{active}}
            {{/each}}
            """;
        var path = WriteLibrary("""[ { "id": "ExtendNG", "code": 1, "message": "Extend timeout" } ]""");
        try
        {
            var payload = Payload(null,
                Cylinder("CY01", "MR1000", "DM2000"),
                Alarm("Err1", "CY01", "ExtendNG", active: "MR3000"),
                Alarm("Err2", "CY01", "", active: "MR3001"));
            payload.DeviceLibraryPath = path;
            payload.TemplateProfile = "simple";
            var templates = new TemplateManager(Handlebars.Create());
            templates.LoadTemplate("simple.Error", template);

            var output = new CodeGeneratorService(new ICodeGenerator[] { new ErrorOnlyGenerator() }, templates)
                .Generate("Keyence", payload).Files.Single().Content.Replace("\r\n", "\n");

            Assert.Equal("LD MR1000\nAND= DM2000 #1\nOUT MR3000\nLD MR1000\nOUT MR3001\n", output);
        }
        finally
        {
            File.Delete(path);
        }
    }

    [Fact]
    public void ErrorTemplate_BitAlarmRungInLadderFormBecomesMnemonic()
    {
        // The bitOnly branch of the user's templates/simple/Error.hbs (templates/ is not in git).
        const string template = """
            {{#each alarms}}
            {{#if bitOnly}}
            {{errorSignal}} -> OUT {{active}}
            {{/if}}
            {{/each}}
            """;
        var payload = Payload(TypesWithStepper(), Stepper("SM01", "R2003"), Alarm("Err1", "SM01", "AlmIn", active: "MR3000"));
        payload.TemplateProfile = "simple";
        var templates = new TemplateManager(Handlebars.Create());
        templates.LoadTemplate("simple.Error", template);

        var output = new CodeGeneratorService(new ICodeGenerator[] { new ErrorOnlyGenerator() }, templates)
            .Generate("Keyence", payload).Files.Single().Content.Replace("\r\n", "\n");

        Assert.DoesNotContain("->", output);
        Assert.Matches(@"LD\s+R2003\nOUT\s+MR3000", output);
    }

    // ---- Standalone alarms: no device; Active is the bit itself (e.g. a variable) or set by the user's logic ----

    [Fact]
    public void Build_AlarmWithoutDeviceAndError_IsStandalone_AndNeedsNoDeviceLibrary()
    {
        var payload = Payload(null, Alarm("Err147", "", "", active: "bDoorClose100"), Alarm("Err148", "", ""));

        var result = ErrorAlarmBuilder.Build(payload);

        Assert.Empty(result.Errors);
        Assert.Empty(result.Warnings);
        Assert.Collection(result.Alarms,
            alarm =>
            {
                Assert.True(alarm.Standalone);
                Assert.False(alarm.BitOnly);
                Assert.Equal(("Err147", "", "", "", "bDoorClose100"), (alarm.Name, alarm.Device, alarm.ErrorSignal, alarm.ErrorIdSignal, alarm.Active));
            },
            alarm => Assert.Equal("Err148.Active", alarm.Active));
    }

    [Theory]
    [InlineData("ExtendNG", "", "Device is empty but Error is \"ExtendNG\"")]
    [InlineData("", ">", "Device is empty but Compare is \">\"")]
    public void Build_RejectsErrorOrCompareWithoutDevice(string error, string compare, string expected)
    {
        var result = ErrorAlarmBuilder.Build(Payload(null, Alarm("Err_X", "", error, compare)), Library());

        Assert.Contains(result.Errors, message => message.Contains("Alarm \"Err_X\"") && message.Contains(expected) && message.Contains("alarm of its own"));
        Assert.Empty(result.Alarms);
    }

    [Fact]
    public void ErrorTemplate_CanSkipTheRungOfStandaloneAlarms()
    {
        const string template = """
            {{#each alarms}}
            {{#if standalone}}
            ;{{name}} standalone {{active}}
            {{else if bitOnly}}
            LD   {{errorSignal}}
            OUT  {{active}}
            {{else}}
            LD   {{errorSignal}}
            AND{{{compare}}} {{errorIdSignal}} #{{errorCode}}
            OUT  {{active}}
            {{/if}}
            {{/each}}
            """;
        var payload = Payload(TypesWithStepper(), Stepper("SM01", "R2003"),
            Alarm("Err1", "SM01", "AlmIn", active: "MR3001"),
            Alarm("Err147", "", "", active: "bDoorClose100"));
        payload.TemplateProfile = "simple";
        var templates = new TemplateManager(Handlebars.Create());
        templates.LoadTemplate("simple.Error", template);

        var output = new CodeGeneratorService(new ICodeGenerator[] { new ErrorOnlyGenerator() }, templates)
            .Generate("Keyence", payload).Files.Single().Content.Replace("\r\n", "\n");

        Assert.Equal("LD R2003\nOUT MR3001\n;Err147 standalone bDoorClose100\n", output);
        using var doc = JsonDocument.Parse(new ErrorGenerator().Generate(payload));
        var model = doc.RootElement.GetProperty("alarms")[1];
        Assert.True(model.GetProperty("standalone").GetBoolean());
        Assert.Equal(JsonValueKind.Null, model.GetProperty("errorCode").ValueKind);
    }
}
