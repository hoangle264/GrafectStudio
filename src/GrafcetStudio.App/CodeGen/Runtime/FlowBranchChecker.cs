using System;
using System.Collections.Generic;
using System.Linq;
using GrafcetStudio.Domain.Models;

namespace GrafcetStudio.CodeGen.Runtime;

/// <summary>
/// Finds the flows that branch. The step rungs go from each step to the next one in the generated order
/// (<see cref="ResolvedStep.NextStep"/>) with the condition of its first transition only, so an OR branch loses its other
/// conditions and an AND branch runs one side after the other. Until branches are generated, the code must not be loaded.
/// </summary>
public static class FlowBranchChecker
{
    public static IList<string> Check(CodegenPayload payload)
    {
        var places = (payload.Flows ?? new List<FlowInfo>())
            // An orchestrator flow has its own file and no step rungs.
            .Where(flow => !string.Equals(flow.Category, "orchestrator", StringComparison.OrdinalIgnoreCase))
            .SelectMany(flow => (flow.Steps ?? new List<Step>())
                .Where(step => flow.BranchStepIds?.Contains(step.Id) == true)
                .OrderBy(step => step.Number)
                .Select(step => StepConditionChecker.Place(flow, step)))
            .ToList();
        if (places.Count == 0) return new List<string>();

        return new List<string>
        {
            "DO NOT LOAD the step code of a flow with branches: it follows the step order, not the branches, so conditions are lost " +
            $"and steps run in the wrong order. Branches at: {string.Join("; ", places)}."
        };
    }
}
