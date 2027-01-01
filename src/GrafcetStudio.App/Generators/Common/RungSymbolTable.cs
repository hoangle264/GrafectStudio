using GrafcetStudio.Domain.Models;
using GrafcetStudio.Domain.Resolution;
using System;
using System.Collections.Generic;
using System.Linq;

namespace GrafcetStudio.App.Generators.Common;

/// <summary>
/// Address → name table used to key and compare generated rungs (docs/DESIGN_OUTPUT_DIFF.md).
/// Built from the payload in C#, never from template comments:
/// <list type="bullet">
/// <item>step exec / done bits → <c>step:&lt;flowId&gt;/&lt;stepId&gt;.exec</c> / <c>.done</c> (survives step reordering)</item>
/// <item>numeric step register → <c>flow:&lt;flowId&gt;.stepNo</c>, and its CASE values → <c>step:&lt;flowId&gt;/&lt;stepId&gt;</c></item>
/// <item>the bit (or CASE value) after the last step → <c>step:&lt;flowId&gt;/END</c>: it moves when a step is added, and its rung belongs to the flow</item>
/// <item>device signal addresses → <c>&lt;Device&gt;.&lt;Signal&gt;</c> (survives re-addressing in the workbook)</item>
/// </list>
/// </summary>
public sealed class RungSymbolTable
{
    /// <summary>Stands for the step ID in the name of the bit after the last step.</summary>
    public const string EndStepId = "END";

    private readonly Dictionary<string, Symbol> _symbols = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, Dictionary<int, string>> _stepValuesByFlow = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, string> _flowNames = new(StringComparer.OrdinalIgnoreCase);

    public static readonly RungSymbolTable Empty = new();

    /// <summary>A named operand; <see cref="FlowId"/> is set for step bits and step registers.</summary>
    public sealed record Symbol(string Name, string? FlowId, bool IsStepRegister = false);

    public static RungSymbolTable Build(CodegenPayload payload)
    {
        var table = new RungSymbolTable();

        // Devices first: a step bit that happens to equal a device address is still a step bit.
        foreach (var variable in payload.Variables ?? new List<DeviceVariable>())
        {
            if (string.IsNullOrWhiteSpace(variable.Label)) continue;
            table.AddIfFree(variable.Address, new Symbol(variable.Label, null));
            foreach (var pair in variable.SignalAddresses ?? new Dictionary<string, string>())
            {
                table.AddIfFree(pair.Value, new Symbol($"{variable.Label}.{pair.Key}", null));
            }
        }

        foreach (var flow in payload.Flows ?? new List<FlowInfo>())
        {
            if (string.IsNullOrWhiteSpace(flow.Id)) continue;
            var flowId = flow.Id!;
            table._flowNames[flowId] = !string.IsNullOrWhiteSpace(flow.Name) ? flow.Name! : flowId;

            foreach (var step in flow.Steps ?? new List<Step>())
            {
                if (string.IsNullOrWhiteSpace(step.Id)) continue;
                table.Set(step.ExecAddress, new Symbol($"step:{flowId}/{step.Id}.exec", flowId));
                table.Set(step.DoneAddress, new Symbol($"step:{flowId}/{step.Id}.done", flowId));
            }

            if (!string.Equals(flow.Diagram?.AddressMode, "numeric", StringComparison.OrdinalIgnoreCase)) continue;

            var register = new Symbol($"flow:{flowId}.stepNo", flowId, IsStepRegister: true);
            table.Set(flow.Diagram?.ActiveWordTag, register);
            table.Set(flow.Diagram?.ActiveWord, register);
            table._stepValuesByFlow[flowId] = (flow.Steps ?? new List<Step>())
                .Where(step => step.StepValue > 0 && !string.IsNullOrWhiteSpace(step.Id))
                .GroupBy(step => step.StepValue)
                .ToDictionary(group => group.Key, group => $"step:{flowId}/{group.First().Id}");
        }

        // After every step of every flow: a bit that is a step's own stays that step's.
        foreach (var flow in payload.Flows ?? new List<FlowInfo>())
        {
            if (!string.IsNullOrWhiteSpace(flow.Id)) table.AddEnd(flow, flow.Id!, payload.Variables ?? new List<DeviceVariable>());
        }

        return table;
    }

    /// <summary>What the last step's rung writes when it leaves the flow, as GeneratorContextBuilder gives it to the templates.</summary>
    private void AddEnd(FlowInfo flow, string flowId, IList<DeviceVariable> variables)
    {
        var last = new SequenceResolver().Resolve(flow.ToDiagramState(variables)).LastOrDefault()?.Step;
        if (last is null) return;

        AddIfFree(StepAddressHelper.ResolveEndAddress(last, flow), new Symbol($"step:{flowId}/{EndStepId}.exec", flowId));
        if (last.StepValue > 0 && _stepValuesByFlow.TryGetValue(flowId, out var values))
        {
            values.TryAdd(last.StepValue + 10, $"step:{flowId}/{EndStepId}");
        }
    }

    public Symbol? Find(string operand)
        => !string.IsNullOrWhiteSpace(operand) && _symbols.TryGetValue(operand.Trim(), out var symbol) ? symbol : null;

    public string? FlowName(string? flowId)
        => flowId is not null && _flowNames.TryGetValue(flowId, out var name) ? name : null;

    /// <summary>The step whose CASE value is <paramref name="value"/> in a numeric-step flow.</summary>
    public string? FindStepValue(string flowId, int value)
        => _stepValuesByFlow.TryGetValue(flowId, out var values) && values.TryGetValue(value, out var step) ? step : null;

    private void Set(string? address, Symbol symbol)
    {
        if (!string.IsNullOrWhiteSpace(address)) _symbols[address.Trim()] = symbol;
    }

    private void AddIfFree(string? address, Symbol symbol)
    {
        if (!string.IsNullOrWhiteSpace(address)) _symbols.TryAdd(address.Trim(), symbol);
    }
}
