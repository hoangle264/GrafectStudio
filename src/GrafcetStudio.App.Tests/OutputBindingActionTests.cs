using GrafcetStudio.CodeGen.Runtime.Models;
using System.Collections.Generic;
using System.Linq;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>
/// OutputBindingSource takes its action fields from the step's OutputBinding through the
/// OutputBindingAction copy constructor; a field added there without a copy line would reach the
/// device templates empty.
/// </summary>
public class OutputBindingActionTests
{
    [Fact]
    public void Source_CopiesEveryActionField_FromTheBinding()
    {
        var binding = new OutputBinding
        {
            PhysicalOutputRef = "R100",
            SourceExecuteBitRef = "MR000",
            FeedbackSignals = new List<FeedbackSignalResult> { new() { SignalName = "Work", PhysicalAddress = "R200" } }
        };
        var stringFields = typeof(OutputBindingAction).GetProperties().Where(p => p.PropertyType == typeof(string)).ToList();
        foreach (var field in stringFields) field.SetValue(binding, "value of " + field.Name);

        var source = new OutputBindingSource(binding);

        foreach (var field in stringFields) Assert.Equal("value of " + field.Name, field.GetValue(source));
        var feedback = Assert.Single(source.FeedbackSignals);
        Assert.Equal("R200", feedback.PhysicalAddress);
        Assert.NotSame(binding.FeedbackSignals, source.FeedbackSignals);
    }

    [Fact]
    public void ActionFields_AreOnlyStringsAndTheFeedbackList()
    {
        // The copy test above sets string fields only; a field of another type needs its own check there.
        var other = typeof(OutputBindingAction).GetProperties()
            .Where(p => p.PropertyType != typeof(string) && p.Name != nameof(OutputBindingAction.FeedbackSignals))
            .Select(p => p.Name);
        Assert.Empty(other);
    }
}
