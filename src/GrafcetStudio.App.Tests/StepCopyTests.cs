using GrafcetStudio.Domain.Models;
using System;
using System.Collections.Generic;
using System.Text.Json;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>
/// The code generators change a step through <c>new Step(step) { ... }</c>; a field added to Step
/// without a line in the copy constructor would silently drop out of the generated code.
/// </summary>
public class StepCopyTests
{
    [Fact]
    public void CopyConstructor_CopiesEveryProperty()
    {
        var original = new Step();
        foreach (var property in typeof(Step).GetProperties())
        {
            property.SetValue(original, SampleValue(property.PropertyType, property.Name));
        }

        var copy = new Step(original);

        foreach (var property in typeof(Step).GetProperties())
        {
            Assert.True(Equals(property.GetValue(original), property.GetValue(copy)), $"Step.{property.Name} is not copied by new Step(step).");
        }
        Assert.Same(original.Actions, copy.Actions);
    }

    [Fact]
    public void Json_StillUsesTheParameterlessConstructor()
    {
        var step = JsonSerializer.Deserialize<Step>("{\"id\":\"s1\",\"number\":3,\"skip\":true,\"actions\":[]}");

        Assert.NotNull(step);
        Assert.Equal("s1", step!.Id);
        Assert.Equal(3, step.Number);
        Assert.True(step.Skip);
        Assert.Equal("normal", step.Kind);
    }

    private static object SampleValue(Type type, string name)
    {
        if (type == typeof(string)) return "value of " + name;
        if (type == typeof(int)) return 7;
        if (type == typeof(bool)) return true;
        if (type == typeof(IList<StepAction>)) return new List<StepAction> { new() };
        throw new InvalidOperationException($"Step.{name} has a type this test does not fill ({type.Name}): add it to SampleValue.");
    }
}
