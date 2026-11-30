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
        DeviceLibraryPath = libraryPath,
        Variables = new List<DeviceVariable>
        {
            new() { Label = "CY01", Format = "Cylinder" },
            new() { Label = "SV1", Format = "Servo" }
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
    public void Check_IgnoresDevicesWithoutLibraryEntryAndPlainSignals()
    {
        var path = WriteLibrary();
        try
        {
            Assert.Empty(DeviceActionChecker.Check(Payload(path, "SV1.Cmd.Point", "MR100", "CY01.Cmd.CtrlHome")));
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
