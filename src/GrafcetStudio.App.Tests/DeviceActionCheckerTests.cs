using System;
using System.Collections.Generic;
using System.IO;
using GrafcetStudio.CodeGen.Runtime;
using GrafcetStudio.Domain.Models;
using Xunit;

namespace GrafcetStudio.App.Tests;

public class DeviceActionCheckerTests
{
    private const string Library = """
        { "devices": [ { "deviceId": "cylinder", "name": "Cylinder",
          "commands": { "Cmd.CtrlWork": { "driveSignal": "Cmd.CtrlWork" }, "Cmd.CtrlHome": { "driveSignal": "Cmd.CtrlHome" } } } ] }
        """;

    private static CodegenPayload Payload(string libraryPath, params string[] actions) => new()
    {
        Platform = "Keyence",
        DeviceLibraryPath = libraryPath,
        Variables = new List<DeviceVariable>
        {
            new() { Label = "CY01", Format = "Cylinder" },
            new() { Label = "SV1", Format = "Servo" },
            new() { Label = "A", Format = "Flow" }
        },
        Flows = new List<FlowInfo>
        {
            new()
            {
                Name = "InFeed",
                Steps = new List<Step>
                {
                    new() { Id = "S1", Number = 1, Actions = actions.Select(a => new StepAction { Variable = a }).ToList() }
                }
            }
        }
    };

    private static string WriteLibrary()
    {
        var path = Path.Combine(Path.GetTempPath(), "devlib-" + Guid.NewGuid().ToString("N") + ".json");
        File.WriteAllText(path, Library);
        return path;
    }

    [Fact]
    public void Check_ReportsActionWithUnknownCommand()
    {
        var path = WriteLibrary();
        try
        {
            var warnings = DeviceActionChecker.Check(Payload(path, "CY01.Cmd.CtrlWork", "CY01.Cmd.CtrHome"));
            var warning = Assert.Single(warnings);
            Assert.Contains("'CY01.Cmd.CtrHome' (Cylinder: InFeed/S1)", warning);
            Assert.DoesNotContain("CtrlWork", warning);
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public void Check_IgnoresPlainSignalsAndNotes()
    {
        var path = WriteLibrary();
        try
        {
            Assert.Empty(DeviceActionChecker.Check(Payload(path, "MR100", "Lamp", "Open the door.", "Wait 1.5 s", "CY01.Cmd.CtrlHome")));
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public void Check_ReportsActionWhoseTypeIsNotInTheLibrary()
    {
        var path = WriteLibrary();
        try
        {
            var warning = Assert.Single(DeviceActionChecker.Check(Payload(path, "A.M1", "SV1.Cmd.Home", "CY01.Cmd.CtrlHome")));
            Assert.Contains("2 action(s) use a type that is not in the device library and produce no output", warning);
            Assert.Contains("'A.M1' (Flow: InFeed/S1)", warning);
            Assert.Contains("'SV1.Cmd.Home' (Servo: InFeed/S1)", warning);
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public void Check_ReportsActionWhoseVariableDoesNotExist()
    {
        var path = WriteLibrary();
        try
        {
            var warning = Assert.Single(DeviceActionChecker.Check(Payload(path, "AA.M1", "CY01.Cmd.CtrlHome")));
            Assert.Contains("1 action(s) name a variable the project does not have and produce no output: 'AA.M1' (InFeed/S1).", warning);
        }
        finally { File.Delete(path); }
    }

    /// <summary>The Siemens LAD template writes every BOOL action itself.</summary>
    [Fact]
    public void Check_SiemensLadNeedsNoLibraryEntry()
    {
        var path = WriteLibrary();
        try
        {
            var payload = Payload(path, "A.M1", "AA.M1", "SV1.Cmd.Home");
            payload.Platform = "siemens-lad";
            Assert.Empty(DeviceActionChecker.Check(payload));
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public void Check_ReportsMissingLibraryFile()
    {
        var warning = Assert.Single(DeviceActionChecker.Check(Payload(@"C:\nope\Devices.json", "CY01.Cmd.CtrlWork")));
        Assert.Contains("Device library not found", warning);
    }
}
