using GrafcetStudio.App.Services;
using GrafcetStudio.CodeGen.Runtime;
using GrafcetStudio.Domain.Models;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using Xunit;

namespace GrafcetStudio.App.Tests;

/// <summary>Flows with branches: the Keyence step code follows the step order, so Generate Code says not to load it.</summary>
public class FlowBranchCheckerTests
{
    private static CodegenPayload Payload(string? category = null, params string[] branches) => new()
    {
        Flows = new List<FlowInfo>
        {
            new()
            {
                Id = "f1", Name = "Feed", Category = category, BranchStepIds = branches.ToList(),
                Steps = new List<Step> { new() { Id = "b", Number = 3, Label = "Right" }, new() { Id = "a", Number = 2, Label = "Choose" } }
            }
        }
    };

    [Fact]
    public void NamesTheStepsInOrder()
    {
        var warning = Assert.Single(FlowBranchChecker.Check(Payload(null, "b", "a")));
        Assert.StartsWith("DO NOT LOAD", warning);
        Assert.EndsWith("Branches at: Feed/S2 (Choose); Feed/S3 (Right).", warning);
    }

    [Fact]
    public void StraightFlowsAndOrchestratorFlows_HaveNoWarning()
    {
        Assert.Empty(FlowBranchChecker.Check(Payload()));
        Assert.Empty(FlowBranchChecker.Check(Payload("orchestrator", "a")));
        // A payload from before the field existed.
        Assert.Empty(FlowBranchChecker.Check(JsonSerializer.Deserialize<CodegenPayload>("{\"flows\":[{\"id\":\"f1\",\"branchStepIds\":null,\"steps\":[{\"id\":\"a\"}]}]}")!));
    }

    [Fact]
    public void OnlyKeyence_AndFirstInTheList()
    {
        Assert.StartsWith("DO NOT LOAD", CodegenRunner.CollectCheckWarnings(Payload(null, "a"), "Keyence")[0]);
        Assert.DoesNotContain(CodegenRunner.CollectCheckWarnings(Payload(null, "a"), "siemens-lad"), warning => warning.StartsWith("DO NOT LOAD"));
    }
}
