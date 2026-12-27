using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using GrafcetStudio.App.DeviceLibrary;
using GrafcetStudio.CodeGen.Runtime.Models;
using Xunit;

namespace GrafcetStudio.App.Tests;

public class DeviceLibraryServiceTests : IDisposable
{
    // Devices.sample.json of the Device Library editor handoff.
    private const string Sample = """
        {
          "devices": [
            {
              "deviceId": "Cylinder",
              "name": "Cylinder",
              "commands": {
                "extend": {
                  "actionLabel": "Cylinder Extend",
                  "driveSignal": "Cmd.CtrlWork",
                  "interlock": { "signal": "Cmd.ILockA", "label": "Cylinder Extend Interlock", "requiredState": "ON" },
                  "complete": { "sensor": "Status.InCoilA", "sensorLabel": "Cylinder Extend Complete" }
                },
                "retract": {
                  "actionLabel": "Cylinder Retract",
                  "driveSignal": "Cmd.CtrlHome",
                  "interlock": { "signal": "Cmd.ILockB", "label": "Cylinder Retract Interlock", "requiredState": "ON" },
                  "complete": { "sensor": "Status.InCoilB", "sensorLabel": "Cylinder Retract Complete" }
                }
              },
              "error": {
                "errorSignal": "Status.Error",
                "errorIdSignal": "Status.ErrorID",
                "codes": [
                  { "id": "ExtendNG", "code": 1, "message": "Cylinder extend NG" },
                  { "id": "RetractNG", "code": 2, "message": "Cylinder retract NG" },
                  { "id": "BothSensor", "code": 3, "message": "High and low limit both ON" }
                ]
              }
            },
            {
              "deviceId": "Servo",
              "name": "Servo",
              "commands": {
                "home": {
                  "actionLabel": "Servo Home",
                  "driveSignal": "Cmd.Home",
                  "interlock": { "signal": "Cmd.ILockHome", "label": "Servo Home Interlock", "requiredState": "ON" },
                  "complete": { "sensor": "Status.Homed", "sensorLabel": "Servo Home Complete" }
                },
                "move": {
                  "actionLabel": "Servo Move",
                  "valueSignal": "Cmd.PointNo",
                  "dataType": "INT",
                  "driveSignal": "Cmd.MoveAbs",
                  "complete": { "sensor": "Status.INP", "sensorLabel": "Servo Move Complete" }
                }
              },
              "error": {
                "errorSignal": "Status.Error",
                "errorIdSignal": "Status.ErrorID",
                "codes": [
                  { "id": "HomeNG", "code": 1, "message": "Servo home NG" },
                  { "id": "MoveNG", "code": 2, "message": "Servo move NG" }
                ]
              }
            }
          ]
        }
        """;

    private static readonly IReadOnlyDictionary<string, IReadOnlySet<string>> Structs = new Dictionary<string, IReadOnlySet<string>>(StringComparer.OrdinalIgnoreCase)
    {
        ["Cylinder"] = new HashSet<string> { "Cmd.CtrlWork", "Cmd.CtrlHome", "Cmd.ILockA", "Cmd.ILockB", "Status.InCoilA", "Status.InCoilB", "Status.Error", "Status.ErrorID" },
        ["Servo"] = new HashSet<string> { "Cmd.Home", "Cmd.ILockHome", "Cmd.PointNo", "Cmd.MoveAbs", "Status.Homed", "Status.INP", "Status.Error", "Status.ErrorID" }
    };

    private readonly string _folder = Path.Combine(Path.GetTempPath(), "devlib-svc-" + Guid.NewGuid().ToString("N"));
    private readonly DeviceLibraryService _service = new();

    public DeviceLibraryServiceTests() => Directory.CreateDirectory(_folder);

    public void Dispose()
    {
        try { Directory.Delete(_folder, recursive: true); } catch (IOException) { }
    }

    private string WriteFile(string json, string name = "Devices.json")
    {
        var path = Path.Combine(_folder, name);
        File.WriteAllText(path, json);
        return path;
    }

    private static DeviceLibraryRoot Parse(string json) => DeviceLibraryFile.Parse(json);

    private static IReadOnlyList<DeviceLibraryIssue> Validate(string json, IReadOnlyDictionary<string, IReadOnlySet<string>>? structs = null)
        => DeviceLibraryValidator.Validate(DeviceLibraryMessage.ParseLibrary(json), structs ?? Structs);

    private static string OneDevice(string commands, string error = "", string deviceId = "Cylinder")
        => $$"""{ "devices": [ { "deviceId": "{{deviceId}}", "name": "{{deviceId}}", "commands": { {{commands}} } {{error}} } ] }""";

    // ---------------------------------------------------------------- Load

    [Fact]
    public void Load_Sample_ReadsLibraryAndHash()
    {
        var path = WriteFile(Sample);

        var result = _service.Load(path);

        Assert.True(result.Ok);
        Assert.True(result.Exists);
        Assert.Equal(DeviceLibraryFile.Hash(File.ReadAllBytes(path)), result.Hash);
        Assert.Equal(new[] { "Cylinder", "Servo" }, result.Library.Devices.Select(d => d.DeviceId));
        Assert.Empty(result.UnknownKeys);
    }

    [Fact]
    public void Load_ReportsKeysTheAppDoesNotRead()
    {
        var path = WriteFile("""
            { "version": 2, "devices": [ { "deviceId": "Cylinder", "errors": [],
              "commands": { "extend": { "driveSignal": "Cmd.CtrlWork", "note": "x", "interlock": { "signal": "Cmd.ILockA", "extra": 1 } } } } ] }
            """);

        var result = _service.Load(path);

        Assert.True(result.Ok);
        Assert.Equal(new[] { "version", "Cylinder.errors", "Cylinder.commands.extend.note", "Cylinder.commands.extend.interlock.extra" }, result.UnknownKeys);
    }

    [Fact]
    public void Load_MissingFile_IsAnEmptyLibraryThatSavingCreates()
    {
        var result = _service.Load(Path.Combine(_folder, "nope.json"));

        Assert.True(result.Ok);
        Assert.False(result.Exists);
        Assert.Equal(string.Empty, result.Hash);
        Assert.Empty(result.Library.Devices);
    }

    [Fact]
    public void Load_InterlockAsText_Fails()
    {
        var path = WriteFile("""{ "devices": [ { "deviceId": "Cylinder", "commands": { "extend": { "driveSignal": "Cmd.CtrlWork", "interlock": "Cmd.ILockA" } } } ] }""");

        var result = _service.Load(path);

        Assert.False(result.Ok);
        Assert.Contains("cannot be read", result.Error);
    }

    [Fact]
    public void Load_EmptyPath_Fails()
        => Assert.Equal(DeviceLibraryService.PathNotSetError, _service.Load(" ").Error);

    // ---------------------------------------------------------------- Save: file format

    [Fact]
    public void Save_SampleUnchanged_KeepsTheSameData()
    {
        var path = WriteFile(Sample);
        var loaded = _service.Load(path);

        var saved = _service.Save(path, loaded.Library, loaded.Hash, Structs);

        Assert.True(saved.Ok, saved.Error);
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(Sample), JsonNode.Parse(File.ReadAllText(path))));
    }

    [Fact]
    public void Save_IsStable_SecondSaveWritesTheSameBytes()
    {
        var path = WriteFile(Sample);
        var first = _service.Load(path);
        _service.Save(path, first.Library, first.Hash, Structs);
        var bytes = File.ReadAllBytes(path);

        var second = _service.Load(path);
        _service.Save(path, second.Library, second.Hash, Structs);

        Assert.Equal(bytes, File.ReadAllBytes(path));
    }

    [Fact]
    public void Save_WritesUtf8WithoutBomAndTwoSpaceIndent()
    {
        var path = Path.Combine(_folder, "new.json");

        var saved = _service.Save(path, Parse(Sample), string.Empty, Structs);

        Assert.True(saved.Ok, saved.Error);
        var bytes = File.ReadAllBytes(path);
        Assert.False(bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF);
        var text = Encoding.UTF8.GetString(bytes);
        Assert.StartsWith("{" + Environment.NewLine + "  \"devices\": [", text);
        Assert.Equal(DeviceLibraryFile.Hash(bytes), saved.Hash);
    }

    [Fact]
    public void Save_FillsEmptyLabelsAndRequiredState_AndKeepsExistingLabels()
    {
        var library = Parse("""
            { "devices": [ { "deviceId": "Cylinder", "name": "Cyl",
              "commands": {
                "extend": { "driveSignal": "Cmd.CtrlWork", "interlock": { "signal": "Cmd.ILockA" }, "complete": { "sensor": "Status.InCoilA" } },
                "retract": { "actionLabel": "Mine", "driveSignal": "Cmd.CtrlHome", "interlock": { "signal": "Cmd.ILockB", "label": "My IL", "requiredState": "OFF" } } } } ] }
            """);
        var path = Path.Combine(_folder, "labels.json");

        Assert.True(_service.Save(path, library, string.Empty, Structs).Ok);

        var commands = JsonNode.Parse(File.ReadAllText(path))!["devices"]![0]!["commands"]!;
        Assert.Equal("Cyl Extend", (string?)commands["extend"]!["actionLabel"]);
        Assert.Equal("Cyl Extend Interlock", (string?)commands["extend"]!["interlock"]!["label"]);
        Assert.Equal("ON", (string?)commands["extend"]!["interlock"]!["requiredState"]);
        Assert.Equal("Cyl Extend Complete", (string?)commands["extend"]!["complete"]!["sensorLabel"]);
        Assert.Equal("Mine", (string?)commands["retract"]!["actionLabel"]);
        Assert.Equal("My IL", (string?)commands["retract"]!["interlock"]!["label"]);
        Assert.Equal("OFF", (string?)commands["retract"]!["interlock"]!["requiredState"]);
    }

    [Fact]
    public void Save_LeavesOutEmptyParts_AndUnknownKeys()
    {
        var path = WriteFile("""
            { "version": 2, "devices": [ { "deviceId": "Cylinder", "name": "Cylinder", "errors": [ 1 ],
              "commands": { "extend": { "driveSignal": "Cmd.CtrlWork", "valueSignal": "", "interlock": { "signal": "", "label": "x" }, "complete": { "sensor": " " } } },
              "error": { "errorSignal": "Status.Error", "errorIdSignal": "Status.ErrorID", "codes": [] } } ] }
            """);
        var loaded = _service.Load(path);

        Assert.True(_service.Save(path, loaded.Library, loaded.Hash, Structs).Ok);

        var device = JsonNode.Parse(File.ReadAllText(path))!["devices"]![0]!.AsObject();
        Assert.Null(JsonNode.Parse(File.ReadAllText(path))!["version"]);
        Assert.Equal(new[] { "deviceId", "name", "commands" }, device.Select(p => p.Key));
        var extend = device["commands"]!["extend"]!.AsObject();
        Assert.Equal(new[] { "actionLabel", "driveSignal" }, extend.Select(p => p.Key));
    }

    [Fact]
    public void Save_ValueCommand_WritesValueSignalAndDataType_WithoutDrive()
    {
        var library = Parse(OneDevice("""
            "point": { "valueSignal": "Cmd.PointNo", "dataType": "DINT" }
            """, deviceId: "Servo"));
        var path = Path.Combine(_folder, "value.json");

        var saved = _service.Save(path, library, string.Empty, Structs);

        Assert.True(saved.Ok, saved.Error);
        var point = JsonNode.Parse(File.ReadAllText(path))!["devices"]![0]!["commands"]!["point"]!.AsObject();
        Assert.Equal(new[] { "actionLabel", "valueSignal", "dataType" }, point.Select(p => p.Key));
        Assert.Equal("DINT", (string?)point["dataType"]);
        // Read back the way code generation reads it.
        Assert.True(DeviceLibraryFile.Read(path).Devices[0].Commands["point"].IsValueCommand);
    }

    [Fact]
    public void Save_ErrorCodesAreNumbers()
    {
        var path = Path.Combine(_folder, "codes.json");
        Assert.True(_service.Save(path, Parse(Sample), string.Empty, Structs).Ok);

        var code = JsonNode.Parse(File.ReadAllText(path))!["devices"]![0]!["error"]!["codes"]![0]!["code"]!;
        Assert.Equal(JsonValueKind.Number, code.GetValueKind());
    }

    // ---------------------------------------------------------------- Save: safety

    [Fact]
    public void Save_KeepsTheOldFileAsBak()
    {
        var path = WriteFile(Sample);
        var loaded = _service.Load(path);
        var edited = Parse(Sample.Replace("Cylinder extend NG", "Extend timeout"));

        var saved = _service.Save(path, edited, loaded.Hash, Structs);

        Assert.True(saved.Ok, saved.Error);
        Assert.Equal(path + ".bak", saved.BackupPath);
        Assert.Equal(Sample, File.ReadAllText(saved.BackupPath));
        Assert.Contains("Extend timeout", File.ReadAllText(path));
        Assert.False(File.Exists(path + ".tmp"));
        Assert.Equal(_service.Load(path).Hash, saved.Hash);
    }

    [Fact]
    public void Save_NewFile_HasNoBackup()
    {
        var path = Path.Combine(_folder, "sub", "Devices.json");

        var saved = _service.Save(path, Parse(Sample), string.Empty, Structs);

        Assert.True(saved.Ok, saved.Error);
        Assert.Equal(string.Empty, saved.BackupPath);
        Assert.True(File.Exists(path));
    }

    [Fact]
    public void Save_RefusesWhenTheFileChangedElsewhere()
    {
        var path = WriteFile(Sample);
        var loaded = _service.Load(path);
        File.WriteAllText(path, Sample.Replace("Servo home NG", "changed in Notepad"));

        var saved = _service.Save(path, loaded.Library, loaded.Hash, Structs);

        Assert.False(saved.Ok);
        Assert.Equal(DeviceLibraryService.ChangedElsewhereError, saved.Error);
        Assert.Contains("changed in Notepad", File.ReadAllText(path));
        Assert.False(File.Exists(path + ".bak"));
    }

    [Fact]
    public void Save_RefusesWhenAFileAppearedWhereNoneWas()
    {
        var path = WriteFile(Sample);

        var saved = _service.Save(path, Parse(Sample), string.Empty, Structs);

        Assert.False(saved.Ok);
        Assert.Equal(DeviceLibraryService.ChangedElsewhereError, saved.Error);
    }

    [Fact]
    public void Save_RefusesWhenTheLibraryHasErrors()
    {
        var path = WriteFile(Sample);
        var loaded = _service.Load(path);
        var broken = Parse(Sample.Replace("\"Cmd.CtrlWork\"", "\"Cmd.CtrWork\""));

        var saved = _service.Save(path, broken, loaded.Hash, Structs);

        Assert.False(saved.Ok);
        Assert.Equal(DeviceLibraryService.HasErrorsError, saved.Error);
        Assert.Contains(saved.Issues, issue => issue.IsError && issue.Field == DeviceLibraryField.DriveSignal);
        Assert.Equal(Sample, File.ReadAllText(path));
    }

    // ---------------------------------------------------------------- Monitor section

    private static string WithMonitor(string monitor) => $$"""
        { "devices": [ { "deviceId": "Cylinder", "name": "Cylinder", "commands": { "extend": { "driveSignal": "Cmd.CtrlWork" } }, "monitor": {{monitor}} } ] }
        """;

    [Fact]
    public void Monitor_IsKeptBySave_AndIsNotAnUnknownKey()
    {
        var path = WriteFile(WithMonitor("""{ "symbol": "cylinder", "work": " Status.InCoilA ", "home": "" }"""));
        var loaded = _service.Load(path);

        Assert.True(_service.Save(path, loaded.Library, loaded.Hash, Structs).Ok);

        Assert.Empty(loaded.UnknownKeys);
        var monitor = JsonNode.Parse(File.ReadAllText(path))!["devices"]![0]!["monitor"]!.AsObject();
        Assert.Equal(new[] { ("symbol", "cylinder"), ("work", "Status.InCoilA") }, monitor.Select(p => (p.Key, (string?)p.Value ?? "")));
    }

    [Theory]
    [InlineData("{ }")]
    [InlineData("null")]
    [InlineData("{ \"work\": \"Status.InCoilA\" }")]
    public void Monitor_WithoutASymbol_IsLeftOut(string monitor)
    {
        var path = WriteFile(WithMonitor(monitor));
        var loaded = _service.Load(path);

        Assert.True(_service.Save(path, loaded.Library, loaded.Hash, Structs).Ok);

        Assert.False(JsonNode.Parse(File.ReadAllText(path))!["devices"]![0]!.AsObject().ContainsKey("monitor"));
    }

    [Theory]
    [InlineData("{ \"symbol\": \"cylinder\", \"work\": \"Status.InCoilA\" }", "")]
    [InlineData("{ \"symbol\": \"cylinder\", \"work\": \"LSH\" }", "error:monitor.work")]
    [InlineData("{ \"symbol\": \"laser\" }", "warning:monitorSymbol")]
    [InlineData("{ \"work\": \"Status.InCoilA\" }", "warning:monitorSymbol")]
    public void Monitor_Rules(string monitor, string expected)
        => Assert.Equal(expected, string.Join(" ", Validate(WithMonitor(monitor)).Select(i => $"{i.Level}:{i.Field}")));

    // ---------------------------------------------------------------- Validate: errors

    [Fact]
    public void Validate_Sample_HasNoIssues()
        => Assert.Empty(Validate(Sample));

    [Fact]
    public void Validate_EmptyDeviceId_IsAnError()
    {
        var issue = Assert.Single(Validate(OneDevice("""
            "extend": { "driveSignal": "Cmd.CtrlWork" }
            """, deviceId: " ")), i => i.IsError);
        Assert.Equal(DeviceLibraryField.DeviceId, issue.Field);
    }

    [Fact]
    public void Validate_DeviceIdRepeatedIgnoringCase_IsAnErrorOnBoth()
    {
        var issues = Validate("""
            { "devices": [
              { "deviceId": "Cylinder", "commands": { "extend": { "driveSignal": "Cmd.CtrlWork" } } },
              { "deviceId": "cylinder", "commands": { "extend": { "driveSignal": "Cmd.CtrlWork" } } } ] }
            """);

        Assert.Equal(new[] { 0, 1 }, issues.Where(i => i.IsError && i.Field == DeviceLibraryField.DeviceId).Select(i => i.DeviceIndex));
    }

    [Fact]
    public void Validate_EmptyCommandName_IsAnError()
    {
        var issue = Assert.Single(Validate(OneDevice("""
            "": { "driveSignal": "Cmd.CtrlWork" }
            """)), i => i.IsError);
        Assert.Equal(DeviceLibraryField.Command, issue.Field);
    }

    [Fact]
    public void Validate_CommandNameRepeatedIgnoringCase_IsAnError()
    {
        var issues = Validate(OneDevice("""
            "extend": { "driveSignal": "Cmd.CtrlWork" }, "Extend": { "driveSignal": "Cmd.CtrlHome" }
            """));

        Assert.Equal(2, issues.Count(i => i.IsError && i.Field == DeviceLibraryField.Command));
    }

    [Fact]
    public void Validate_BitCommandWithoutDrive_IsAnError()
    {
        var issue = Assert.Single(Validate(OneDevice("""
            "extend": { "complete": { "sensor": "Status.InCoilA" } }
            """)), i => i.IsError);
        Assert.Equal(("extend", DeviceLibraryField.DriveSignal), (issue.Command, issue.Field));
    }

    [Fact]
    public void Validate_ValueCommandWithoutValueSignal_IsAnError()
    {
        var issue = Assert.Single(Validate(OneDevice("""
            "move": { "dataType": "INT", "driveSignal": "Cmd.MoveAbs" }
            """, deviceId: "Servo")), i => i.IsError);
        Assert.Equal(("move", DeviceLibraryField.ValueSignal), (issue.Command, issue.Field));
    }

    [Theory]
    [InlineData("\"driveSignal\": \"Cmd.Nope\"", DeviceLibraryField.DriveSignal)]
    [InlineData("\"driveSignal\": \"cmd.ctrlwork\"", DeviceLibraryField.DriveSignal)]
    [InlineData("\"driveSignal\": \"Cmd.CtrlWork\", \"interlock\": { \"signal\": \"Cmd.Nope\" }", DeviceLibraryField.Interlock)]
    [InlineData("\"driveSignal\": \"Cmd.CtrlWork\", \"complete\": { \"sensor\": \"Status.Nope\" }", DeviceLibraryField.Complete)]
    [InlineData("\"valueSignal\": \"Cmd.Nope\", \"dataType\": \"INT\"", DeviceLibraryField.ValueSignal)]
    public void Validate_SignalNotInStructData_IsAnError(string command, string field)
    {
        var issue = Assert.Single(Validate(OneDevice($"\"extend\": {{ {command} }}")), i => i.IsError);
        Assert.Equal(field, issue.Field);
        Assert.Contains("is not a signal of Struct Data 'Cylinder'", issue.Message);
    }

    [Fact]
    public void Validate_ErrorSignalsNotInStructData_AreErrors()
    {
        var issues = Validate(OneDevice("""
            "extend": { "driveSignal": "Cmd.CtrlWork" }
            """, """
            , "error": { "errorSignal": "Sts.Error", "errorIdSignal": "Sts.ErrorID", "codes": [ { "id": "A", "code": 1 } ] }
            """));

        Assert.Equal(new[] { DeviceLibraryField.ErrorSignal, DeviceLibraryField.ErrorIdSignal }, issues.Where(i => i.IsError).Select(i => i.Field));
    }

    [Fact]
    public void Validate_CodesWithoutErrorSignals_AreErrors()
    {
        var issues = Validate(OneDevice("""
            "extend": { "driveSignal": "Cmd.CtrlWork" }
            """, """
            , "error": { "errorSignal": "", "codes": [ { "id": "A", "code": 1 } ] }
            """));

        Assert.Equal(new[] { DeviceLibraryField.ErrorSignal, DeviceLibraryField.ErrorIdSignal }, issues.Where(i => i.IsError).Select(i => i.Field));
    }

    [Fact]
    public void Validate_ErrorRows_IdAndCodeRules()
    {
        var issues = Validate(OneDevice("""
            "extend": { "driveSignal": "Cmd.CtrlWork" }
            """, """
            , "error": { "errorSignal": "Status.Error", "errorIdSignal": "Status.ErrorID", "codes": [
                { "id": "A", "code": 1 }, { "id": "a", "code": 1 }, { "id": "", "code": 2 }, { "id": "B", "code": -1 }, { "id": "C", "code": "x" }, { "id": "D", "code": 1.5 } ] }
            """));

        var errors = issues.Where(i => i.IsError).Select(i => (i.Field, i.Row)).ToList();
        Assert.Equal(new (string?, int?)[]
        {
            (DeviceLibraryField.ErrorCodeId, 0), (DeviceLibraryField.ErrorCode, 0),
            (DeviceLibraryField.ErrorCodeId, 1), (DeviceLibraryField.ErrorCode, 1),
            (DeviceLibraryField.ErrorCodeId, 2),
            (DeviceLibraryField.ErrorCode, 3),
            (DeviceLibraryField.ErrorCode, 4),
            (DeviceLibraryField.ErrorCode, 5)
        }, errors);
    }

    // ---------------------------------------------------------------- Validate: warnings

    [Fact]
    public void Validate_NoStructData_WarnsAndSkipsSignalChecks()
    {
        var issues = Validate(OneDevice("""
            "extend": { "driveSignal": "Anything.Typed" }
            """, deviceId: "Gripper"));

        var issue = Assert.Single(issues);
        Assert.Equal(DeviceLibraryIssueLevel.Warning, issue.Level);
        Assert.Equal(DeviceLibraryField.DeviceId, issue.Field);
    }

    [Fact]
    public void Validate_TwoCommandsWithOneDrive_WarnOnBoth()
    {
        var issues = Validate(OneDevice("""
            "extend": { "driveSignal": "Cmd.CtrlWork" }, "push": { "driveSignal": "Cmd.CtrlWork" }
            """));

        Assert.All(issues, i => Assert.Equal(DeviceLibraryIssueLevel.Warning, i.Level));
        Assert.Equal(new[] { "extend", "push" }, issues.Where(i => i.Field == DeviceLibraryField.DriveSignal).Select(i => i.Command));
    }

    [Fact]
    public void Validate_DeviceWithoutCommands_Warns()
    {
        var issue = Assert.Single(Validate(OneDevice(string.Empty)));
        Assert.Equal(DeviceLibraryIssueLevel.Warning, issue.Level);
        Assert.Null(issue.Command);
    }

    // ---------------------------------------------------------------- Bridge messages

    [Fact]
    public void Message_ParseStructSignals_MatchesNamesIgnoringCase()
    {
        var map = DeviceLibraryMessage.ParseStructSignals("""{ "Cylinder": [ "Cmd.CtrlWork", " Status.InCoilA ", "" ] }""");

        Assert.True(map["cylinder"].SetEquals(new[] { "Cmd.CtrlWork", "Status.InCoilA" }));
    }

    [Fact]
    public void Message_Loaded_CarriesTheLibraryInFileForm()
    {
        var path = WriteFile(Sample);
        var json = DeviceLibraryMessage.Loaded("r1", _service.Load(path));

        var message = JsonNode.Parse(json)!;
        Assert.Equal("r1", (string?)message["requestId"]);
        Assert.True((bool)message["ok"]!);
        Assert.Equal("Cmd.CtrlWork", (string?)message["library"]!["devices"]![0]!["commands"]!["extend"]!["driveSignal"]);
        // What the web side sends back parses as the same library.
        var back = DeviceLibraryMessage.ParseLibrary(message["library"]!.ToJsonString());
        Assert.Empty(DeviceLibraryValidator.Validate(back, Structs));
    }

    [Fact]
    public void Message_Saved_ListsIssuesWithLevelAndField()
    {
        var path = WriteFile(Sample);
        var loaded = _service.Load(path);
        var result = _service.Save(path, Parse(Sample.Replace("\"Cmd.CtrlWork\"", "\"Cmd.CtrWork\"")), loaded.Hash, Structs);

        var issue = JsonNode.Parse(DeviceLibraryMessage.Saved("r2", result))!["issues"]![0]!;
        Assert.Equal("error", (string?)issue["level"]);
        Assert.Equal("driveSignal", (string?)issue["field"]);
        Assert.Equal("extend", (string?)issue["command"]);
        Assert.Equal(0, (int)issue["deviceIndex"]!);
    }
}
