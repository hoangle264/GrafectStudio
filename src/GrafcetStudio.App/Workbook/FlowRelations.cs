using System;
using System.Collections.Generic;
using System.Linq;

namespace GrafcetStudio.App.Workbook;

// Flow relations (docs/DESIGN_FLOW_RELATIONS.md): three sheets of the variable workbook that describe how the
// flows (Macro diagrams) wait for one another. Design aid only: nothing here is written to the project or used
// to generate code. The app reads them straight from the file each time, checks them and draws them.

/// <summary>The three sheets as read, keeping only rows that can be drawn.</summary>
/// <param name="NormalCase">Name a blank Case stands for: the first row of Cases, or "Normal" when Cases is empty.</param>
/// <param name="FlowSignals">Signals of struct Flow (or the default set when StructData has none), in StructData order.</param>
/// <param name="ExternalSignals">Every external signal the relations use, with what the workbook says about it.</param>
public sealed record FlowRelations(
    IReadOnlyList<FlowDefinition> Flows,
    IReadOnlyList<FlowRelation> Relations,
    IReadOnlyList<FlowCase> Cases,
    string NormalCase,
    IReadOnlyList<FlowSignalInfo> FlowSignals,
    IReadOnlyList<ExternalSignalInfo> ExternalSignals);

/// <param name="Diagram">Name of the Macro diagram this flow is drawn in; empty means a diagram named like the flow code.</param>
/// <param name="Group">Area of the machine the flow belongs to (feeding unit, press unit...); empty = no group. Only
/// used to split the view: the checks always run over the whole machine.</param>
public sealed record FlowDefinition(string Code, string Name, string Task, string Diagram, string Comment, int Row, string Group = "");

/// <summary>One Relations row: when Source.Signal is ON (or OFF), each target's Var condition holds.</summary>
/// <param name="Case">Case name; a blank cell is read as <see cref="FlowRelations.NormalCase"/>.</param>
/// <param name="Source">A flow code, or <see cref="FlowRelationsFormat.ExternalSource"/> when <paramref name="External"/>.</param>
/// <param name="Targets">Flow codes the row applies to; codes that are not flows are left out (and reported).</param>
/// <param name="Var">"Start", "Interlock" or "Wait".</param>
/// <param name="OrGroup">
/// OR group (docs/DESIGN_FLOW_RELATIONS_V2.md): rows with the same Target, Var, Case and OrGroup OR together, and
/// the groups AND together. Empty = the row stands alone (ANDed with the rest). Compared ignoring case.
/// </param>
/// <param name="Step">
/// Var Wait only (docs/DESIGN_FLOW_RELATIONS_V2.md, section 5): the step of each target that waits there; the rows of
/// one (Target, Step) AND together, OR groups work as for Start. 0 on other rows.
/// </param>
public sealed record FlowRelation(
    string Case,
    string Source,
    bool External,
    string Signal,
    bool On,
    IReadOnlyList<string> Targets,
    string Var,
    string Comment,
    int Row,
    string OrGroup = "",
    int Step = 0);

public sealed record FlowCase(string Name, string When, string Required, int Row);

public sealed record FlowSignalInfo(string Name, string VarType, string Comment);

/// <param name="Declared">False when no variable or struct signal of that name is in the workbook.</param>
public sealed record ExternalSignalInfo(string Name, string DataType, string Address, string Comment, bool Declared);

/// <summary>A design finding, tied to a sheet and row (0 for the whole sheet).</summary>
/// <param name="Severity">"error", "warning" or "note" (<see cref="FlowRelationsFormat"/>).</param>
/// <param name="Check">Number of the check in docs/DESIGN_FLOW_RELATIONS.md (0 for sheet-level problems).</param>
/// <param name="Flows">Flow codes the finding is about, so the UI can show it on those flows.</param>
/// <param name="Blocking">The sheets could not be read at all (missing sheet or header).</param>
public sealed record FlowIssue(string Sheet, int Row, string Severity, int Check, string Message, IReadOnlyList<string> Flows, bool Blocking = false)
{
    public override string ToString() => Row > 0 ? $"{Sheet} row {Row}: {Message}" : $"{Sheet}: {Message}";
}

/// <param name="HasSheets">False when the workbook has none of the three sheets (nothing designed yet).</param>
/// <param name="VariablesRead">False when the variable sheets could not be read, so names were not checked against them.</param>
public sealed record FlowRelationsReadResult(bool HasSheets, FlowRelations? Model, IReadOnlyList<FlowIssue> Issues, bool VariablesRead)
{
    public bool Ok => Model is not null;

    /// <summary>The rows as written (null when the sheets could not be read): what the app edits and saves back.</summary>
    public FlowRelationsSheets? Sheets { get; init; }

    /// <summary>Variable names an external signal can use, for the editor's suggestions.</summary>
    public IReadOnlyList<SignalChoice> Signals { get; init; } = Array.Empty<SignalChoice>();

    /// <summary>SHA-256 of the file that was read; a save is refused if the file has changed since.</summary>
    public string Hash { get; init; } = string.Empty;
}

/// <summary>One sheet row as text, in the column order of FlowRelationsFormat.</summary>
/// <param name="Row">Row number shown and used to tie findings to the row (a new row gets the next free number).</param>
/// <param name="Orig">Row the line was read from, or 0 for a line added in the app.</param>
public sealed record FlowSheetRow(int Row, int Orig, IReadOnlyList<string> Cells);

/// <summary>The three sheets as raw rows; a row that is read but missing from a save is deleted.</summary>
public sealed record FlowRelationsSheets(IReadOnlyList<FlowSheetRow> Flows, IReadOnlyList<FlowSheetRow> Relations, IReadOnlyList<FlowSheetRow> Cases)
{
    public static FlowRelationsSheets Empty { get; } = new(Array.Empty<FlowSheetRow>(), Array.Empty<FlowSheetRow>(), Array.Empty<FlowSheetRow>());
}

public sealed record SignalChoice(string Name, string Comment);

public static class FlowRelationsFormat
{
    public const string FlowsSheet = "Flows";
    public const string RelationsSheet = "Relations";
    public const string CasesSheet = "Cases";

    /// <summary>Diagram and Group are optional: each is read when its header is there.</summary>
    public static readonly IReadOnlyList<string> FlowsHeaders = new[] { "FlowCode", "Name", "Task", "Comment", "Diagram", "Group" };
    public const int FlowsRequiredHeaders = 4;
    /// <summary>OrGroup and Step are optional: each is read when its header is there (files made before them still read).</summary>
    public static readonly IReadOnlyList<string> RelationsHeaders = new[] { "Case", "Source", "Signal", "OnOff", "Targets", "Var", "Comment", "OrGroup", "Step" };
    public const int RelationsRequiredHeaders = 7;
    public static readonly IReadOnlyList<string> CasesHeaders = new[] { "Case", "When", "Required" };

    public static readonly IReadOnlyList<string> SheetNames = new[] { FlowsSheet, RelationsSheet, CasesSheet };

    /// <summary>Struct a FlowCode variable must have as its type.</summary>
    public const string FlowStructName = "Flow";

    /// <summary>
    /// Signals assumed for a flow when StructData has no struct Flow. A struct Flow that still has a Skip member
    /// (files made before v2) keeps it: it is then just one more signal.
    /// </summary>
    public static readonly IReadOnlyList<string> DefaultFlowSignals = new[] { "Start", "Interlock", "Busy", "Done", "M1", "M2", "M3", "M4", "M5" };

    /// <summary>
    /// Members of struct Flow that hold a flow's step state for code generation (docs/DESIGN_FLOW_STRUCT.md):
    /// Word step mode uses one bit per step of ActiveWord / CompleteWord (bit n-1 = step n, at most 32 steps),
    /// Numeric step mode uses StepNo as the step register. They are not relation signals.
    /// </summary>
    public static readonly IReadOnlyList<(string Name, string DataType, string Comment)> StepMembers = new[]
    {
        ("ActiveWord", "DWord", "Active step bits (bit n-1 = step n), Word step mode"),
        ("CompleteWord", "DWord", "Done step bits (bit n-1 = step n), Word step mode"),
        ("StepNo", "DInt", "Step register (10, 20, ...), Numeric step mode")
    };

    public static bool IsStepMember(string name) =>
        StepMembers.Any(member => string.Equals(member.Name, name, StringComparison.OrdinalIgnoreCase));

    /// <summary>Step members that a declared struct Flow lacks; empty when it has them all or is not declared.</summary>
    public static IReadOnlyList<string> MissingStepMembers(IEnumerable<string>? declaredSignals) =>
        declaredSignals is null
            ? Array.Empty<string>()
            : StepMembers.Select(m => m.Name).Where(name => !declaredSignals.Contains(name, StringComparer.OrdinalIgnoreCase)).ToList();

    /// <summary>Var of a wait point inside a flow: the target waits at its step (column Step) until the condition holds.</summary>
    public const string WaitVar = "Wait";

    public static readonly IReadOnlyList<string> Vars = new[] { "Start", "Interlock", WaitVar };

    /// <summary>"Start, Interlock or Wait".</summary>
    public static string VarList => string.Join(", ", Vars.Take(Vars.Count - 1)) + " or " + Vars[^1];

    /// <summary>
    /// Signal "S&lt;n&gt;.Done" of a flow: it has finished step n of its diagram (Word: CompleteWord bit n-1; Numeric:
    /// step register past the value of step n). Only for Var Wait. Returns 0 when the signal is not one.
    /// </summary>
    public static int StepDone(string signal)
    {
        var match = System.Text.RegularExpressions.Regex.Match(signal ?? string.Empty, @"^\s*S(\d{1,4})\.Done\s*$",
            System.Text.RegularExpressions.RegexOptions.IgnoreCase);
        return match.Success && int.TryParse(match.Groups[1].Value, out var step) && step > 0 ? step : 0;
    }

    public static string StepDoneSignal(int step) => "S" + step + ".Done";

    /// <summary>Milestone of struct Flow (M1…M5): the flow's own step actions turn it ON, so two flows can hand over with it.</summary>
    public static bool IsMilestone(string signal) =>
        System.Text.RegularExpressions.Regex.IsMatch(signal ?? string.Empty, @"^\s*M\d+\s*$", System.Text.RegularExpressions.RegexOptions.IgnoreCase);

    /// <summary>Key rows of one (Target, Var, Case) share when they OR together; a blank OrGroup gives each row its own key.</summary>
    public static string OrSetKey(FlowRelation relation) =>
        relation.OrGroup.Trim().Length == 0 ? "\u0001" + relation.Row : relation.OrGroup.Trim().ToUpperInvariant();
    public static readonly IReadOnlyList<string> OnOff = new[] { "ON", "OFF" };

    /// <summary>Source of a signal that does not belong to a flow (sensor, HMI, machine mode...).</summary>
    public const string ExternalSource = "External";
    public static readonly IReadOnlyList<string> ExternalAliases = new[] { ExternalSource, "Ngoài", "Ngoai", "Ext" };

    public const string DefaultNormalCase = "Normal";

    public const string Error = "error";
    public const string Warning = "warning";
    public const string Note = "note";

    public static bool IsExternal(string source) =>
        ExternalAliases.Any(alias => string.Equals(alias, source, StringComparison.OrdinalIgnoreCase));
}
