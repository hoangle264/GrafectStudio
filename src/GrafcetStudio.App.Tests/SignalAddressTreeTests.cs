using System.Collections.Generic;
using GrafcetStudio.App.Generators.Common;
using HandlebarsDotNet;
using Xunit;

namespace GrafcetStudio.App.Tests;

public class SignalAddressTreeTests
{
    [Fact]
    public void Template_ReachesLeavesOfNestedStructs()
    {
        var flat = new Dictionary<string, string>
        {
            ["Fwd"] = "R500",
            ["Sensor.Home"] = "R510",
            ["Sensor.Probe.Hi"] = "R520",
        };
        var model = new { signalAddresses = SignalAddressTree.Build(flat) };
        var render = Handlebars.Create().Compile(
            "{{signalAddresses.Fwd}}|{{signalAddresses.Sensor.Home}}|{{signalAddresses.Sensor.Probe.Hi}}|{{lookup signalAddresses \"Sensor.Home\"}}");

        Assert.Equal("R500|R510|R520|R510", render(model));
    }
}
