using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using ClosedXML.Excel;

namespace GrafcetStudio.App.Workbook;

/// <summary>
/// Reads the Flows / Relations / Cases sheets of a variable workbook and runs the design checks of
/// docs/DESIGN_FLOW_RELATIONS.md. Findings never stop the read: a row that cannot be drawn is left out and
/// reported, everything else is kept. Only a missing sheet or a wrong header leaves no model.
/// </summary>
public static class FlowRelationsReader
{
    private static readonly string[] SheetOrder =
    {
        WorkbookFormat.FileSheet, FlowRelationsFormat.FlowsSheet, FlowRelationsFormat.RelationsSheet, FlowRelationsFormat.CasesSheet
    };

    /// <summary>Reads a file on disk. The file may be open in Excel at the same time.</summary>
    public static FlowRelationsReadResult Read(string path)
    {
        byte[] bytes;
        try
        {
            bytes = VariableWorkbookFile.ReadBytes(path);
        }
        catch (Exception ex)
        {
            return Failed($"Cannot read \"{path}\": {ex.Message}");
        }
        try
        {
            using var stream = new MemoryStream(bytes);
            using var workbook = new XLWorkbook(stream);
            return Read(workbook) with { Hash = VariableWorkbookFile.Hash(bytes) };
        }
        catch (Exception ex)
        {
            return Failed($"Cannot read \"{path}\": {ex.Message}");
        }
    }

    public static FlowRelationsReadResult Failed(string message) =>
        new(true, null, new[] { new FlowIssue(WorkbookFormat.FileSheet, 0, FlowRelationsFormat.Error, 0, message, Array.Empty<string>(), true) }, false);

    /// <summary>Reads the relations and checks names against the variable sheets of the same workbook.</summary>
    public static FlowRelationsReadResult Read(XLWorkbook workbook)
    {
        var variables = VariableWorkbookReader.Read(workbook).Workbook;
        var present = FlowRelationsFormat.SheetNames.Where(name => workbook.TryGetWorksheet(name, out _)).ToList();
        if (present.Count == 0)
            return new FlowRelationsReadResult(false, null, Array.Empty<FlowIssue>(), variables is not null)
            {
                Sheets = FlowRelationsSheets.Empty,
                Signals = SignalChoices(variables)
            };
        return Read(workbook, variables);
    }

    /// <param name="variables">The variable model of the same file, or null when it could not be read.</param>
    public static FlowRelationsReadResult Read(XLWorkbook workbook, VariableWorkbook? variables)
    {
        var issues = new List<FlowIssue>();
        var flowRows = Load(workbook, FlowRelationsFormat.FlowsSheet, FlowRelationsFormat.FlowsHeaders, FlowRelationsFormat.FlowsRequiredHeaders, issues);
        var relationRows = Load(workbook, FlowRelationsFormat.RelationsSheet, FlowRelationsFormat.RelationsHeaders, FlowRelationsFormat.RelationsRequiredHeaders, issues);
        var caseRows = Load(workbook, FlowRelationsFormat.CasesSheet, FlowRelationsFormat.CasesHeaders, FlowRelationsFormat.CasesHeaders.Count, issues);
        var hasSheets = FlowRelationsFormat.SheetNames.Any(name => workbook.TryGetWorksheet(name, out _));
        if (flowRows is null || relationRows is null || caseRows is null)
            return new FlowRelationsReadResult(hasSheets, null, Sorted(issues), variables is not null);

        var sheets = new FlowRelationsSheets(Raw(flowRows), Raw(relationRows), Raw(caseRows));
        return Run(sheets, flowRows, relationRows, caseRows, variables, editing: false, issues);
    }

    /// <summary>
    /// Checks rows edited in the app before they are saved. Flow variables and struct Flow are not required yet:
    /// saving adds what is missing (FlowRelationsWriter).
    /// </summary>
    public static FlowRelationsReadResult Check(FlowRelationsSheets sheets, VariableWorkbook? variables)
    {
        List<Row> Rows(IReadOnlyList<FlowSheetRow> list, int width) => list
            .Select(r => new Row(r.Row, Enumerable.Range(0, width).Select(i => i < r.Cells.Count ? (r.Cells[i] ?? string.Empty).Trim() : string.Empty).ToArray()))
            .Where(r => r.Cells.Any(cell => cell.Length > 0))
            .OrderBy(r => r.Number)
            .ToList();
        return Run(sheets,
            Rows(sheets.Flows, FlowRelationsFormat.FlowsHeaders.Count),
            Rows(sheets.Relations, FlowRelationsFormat.RelationsHeaders.Count),
            Rows(sheets.Cases, FlowRelationsFormat.CasesHeaders.Count),
            variables, editing: true, new List<FlowIssue>());
    }

    private static FlowRelationsReadResult Run(FlowRelationsSheets sheets, List<Row> flowRows, List<Row> relationRows, List<Row> caseRows,
        VariableWorkbook? variables, bool editing, List<FlowIssue> issues)
    {
        var checker = new Checker(issues, variables, editing);
        if (variables is null)
            checker.Add(FlowRelationsFormat.FlowsSheet, 0, FlowRelationsFormat.Note, 0,
                "The variable sheets of this workbook could not be read (see Sync from Excel), so flow codes and external signals were not checked against them.");
        var model = checker.Build(flowRows, relationRows, caseRows);
        return new FlowRelationsReadResult(true, model, Sorted(issues), variables is not null)
        {
            Sheets = sheets,
            Signals = SignalChoices(variables)
        };
    }

    private static List<FlowSheetRow> Raw(List<Row> rows) => rows.Select(r => new FlowSheetRow(r.Number, r.Number, r.Cells)).ToList();

    /// <summary>Names an external signal can take: basic variables, and the leaf signals of struct variables (Label.path).</summary>
    private static List<SignalChoice> SignalChoices(VariableWorkbook? variables)
    {
        if (variables is null) return new List<SignalChoice>();
        var basic = variables.Variables.Where(v => !v.IsStruct).Select(v => new SignalChoice(v.Label, v.Comment));
        var leaves = variables.Variables
            .Where(v => v.IsStruct && !string.Equals(v.DataType, FlowRelationsFormat.FlowStructName, StringComparison.OrdinalIgnoreCase))
            .SelectMany(v => v.SignalAddresses.Keys.Select(path => new SignalChoice(v.Label + "." + path, v.Comment)));
        return basic.Concat(leaves).ToList();
    }

    private static readonly Dictionary<string, (DateTime Stamp, long Length, VariableWorkbook? Model)> VariablesCache = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>The variable model of a workbook file, cached until the file changes (checks run on every edit).</summary>
    public static VariableWorkbook? ReadVariables(string path)
    {
        var info = new FileInfo(path);
        if (!info.Exists) return null;
        lock (VariablesCache)
        {
            if (VariablesCache.TryGetValue(info.FullName, out var cached) && cached.Stamp == info.LastWriteTimeUtc && cached.Length == info.Length)
                return cached.Model;
        }
        var model = VariableWorkbookReader.Read(path).Workbook;
        lock (VariablesCache) VariablesCache[info.FullName] = (info.LastWriteTimeUtc, info.Length, model);
        return model;
    }

    private static readonly string[] SeverityOrder = { FlowRelationsFormat.Error, FlowRelationsFormat.Warning, FlowRelationsFormat.Note };

    private static List<FlowIssue> Sorted(IEnumerable<FlowIssue> issues) =>
        issues
            .OrderBy(issue => Array.IndexOf(SeverityOrder, issue.Severity))
            .ThenBy(issue => Array.IndexOf(SheetOrder, issue.Sheet))
            .ThenBy(issue => issue.Row)
            .ToList();

    private sealed record Row(int Number, string[] Cells)
    {
        public string this[int column] => column < Cells.Length ? Cells[column] : string.Empty;
    }

    /// <summary>Data rows as trimmed text after checking the header. Null when the sheet is missing or its header is wrong.</summary>
    private static List<Row>? Load(XLWorkbook workbook, string name, IReadOnlyList<string> headers, int required, List<FlowIssue> issues)
    {
        if (!workbook.TryGetWorksheet(name, out var sheet))
        {
            issues.Add(new FlowIssue(WorkbookFormat.FileSheet, 0, FlowRelationsFormat.Error, 0,
                $"Sheet \"{name}\" is missing. Flow relations need all three sheets: {string.Join(", ", FlowRelationsFormat.SheetNames)}.",
                Array.Empty<string>(), true));
            return null;
        }

        var ok = true;
        // Optional columns are read only when their own header is there (one may be present without the other).
        var present = new bool[headers.Count + 1];
        for (var column = 1; column <= headers.Count; column++)
        {
            var found = VariableWorkbookReader.CellText(sheet.Cell(1, column));
            var matches = string.Equals(found, headers[column - 1], StringComparison.OrdinalIgnoreCase);
            present[column] = column <= required || matches;
            if (column > required) continue;
            if (!matches)
            {
                issues.Add(new FlowIssue(name, 1, FlowRelationsFormat.Error, 0,
                    $"Column {(char)('A' + column - 1)} must be \"{headers[column - 1]}\" (found \"{found}\"). Do not rename, move or insert columns.",
                    Array.Empty<string>(), true));
                ok = false;
            }
        }
        if (!ok) return null;

        var rows = new List<Row>();
        var last = sheet.LastRowUsed()?.RowNumber() ?? 1;
        for (var row = 2; row <= last; row++)
        {
            var cells = new string[headers.Count];
            for (var column = 1; column <= headers.Count; column++)
                cells[column - 1] = present[column] ? VariableWorkbookReader.CellText(sheet.Cell(row, column)) : string.Empty;
            if (cells.Any(cell => cell.Length > 0)) rows.Add(new Row(row, cells));
        }
        return rows;
    }

    private sealed class Checker
    {
        private readonly List<FlowIssue> issues;
        private readonly VariableWorkbook? variables;
        // Rows edited in the app: missing flow variables and struct Flow are added when they are saved.
        private readonly bool editing;
        private readonly Dictionary<string, FlowDefinition> flows = new(StringComparer.OrdinalIgnoreCase);
        private readonly List<FlowDefinition> flowOrder = new();
        private readonly List<FlowRelation> relations = new();

        public Checker(List<FlowIssue> issues, VariableWorkbook? variables, bool editing)
        {
            this.issues = issues;
            this.variables = variables;
            this.editing = editing;
        }

        public void Add(string sheet, int row, string severity, int check, string message, params string[] flowCodes) =>
            issues.Add(new FlowIssue(sheet, row, severity, check, message, flowCodes.Distinct(StringComparer.OrdinalIgnoreCase).ToList()));

        private const string F = FlowRelationsFormat.FlowsSheet;
        private const string R = FlowRelationsFormat.RelationsSheet;
        private const string C = FlowRelationsFormat.CasesSheet;
        private const string Err = FlowRelationsFormat.Error;
        private const string Warn = FlowRelationsFormat.Warning;
        private const string Note = FlowRelationsFormat.Note;

        public FlowRelations Build(List<Row> flowRows, List<Row> relationRows, List<Row> caseRows)
        {
            var flowSignals = ReadFlowSignals();
            ReadFlows(flowRows);
            var cases = ReadCases(caseRows);
            var normalCase = cases.Count > 0 ? cases[0].Name : FlowRelationsFormat.DefaultNormalCase;
            var external = new Dictionary<string, ExternalSignalInfo>(StringComparer.OrdinalIgnoreCase);
            ReadRelations(relationRows, cases, normalCase, flowSignals, external);

            CheckUnusedCases(cases);
            foreach (var flow in flowOrder) CheckFlow(flow);
            CheckWaitCycles();
            CheckWaitPointCycles();

            return new FlowRelations(flowOrder.ToList(), relations.ToList(), cases, normalCase, flowSignals, external.Values.ToList());
        }

        // ---- Sheets ----------------------------------------------------------------------------------

        private List<FlowSignalInfo> ReadFlowSignals()
        {
            var flowStruct = variables?.Structs.FirstOrDefault(s => string.Equals(s.Name, FlowRelationsFormat.FlowStructName, StringComparison.OrdinalIgnoreCase));
            if (flowStruct is not null)
                return flowStruct.Signals.Where(s => !FlowRelationsFormat.IsStepMember(s.Name))
                    .Select(s => new FlowSignalInfo(s.Name, s.VarType, s.Comment)).ToList();
            if (variables is not null && !editing)
                Add(F, 0, Err, 0,
                    $"StructData has no struct \"{FlowRelationsFormat.FlowStructName}\". Declare it (signals {string.Join(", ", FlowRelationsFormat.DefaultFlowSignals)}) and give every flow a variable of that type.");
            return FlowRelationsFormat.DefaultFlowSignals.Select(name => new FlowSignalInfo(name, string.Empty, string.Empty)).ToList();
        }

        private void ReadFlows(List<Row> rows)
        {
            foreach (var row in rows)
            {
                var code = row[0];
                if (code.Length == 0)
                {
                    Add(F, row.Number, Warn, 7, "FlowCode is empty; row skipped.");
                    continue;
                }
                if (flows.TryGetValue(code, out var first))
                {
                    Add(F, row.Number, Err, 0, $"Flow \"{code}\" is already on row {first.Row}; this row is skipped.", first.Code);
                    continue;
                }
                var flow = new FlowDefinition(code, row[1], row[2], row[4], row[3], row.Number, row[5]);
                flows[code] = flow;
                flowOrder.Add(flow);

                if (variables is null) continue;
                var variable = variables.Variables.FirstOrDefault(v => string.Equals(v.Label, code, StringComparison.OrdinalIgnoreCase));
                if (variable is null)
                {
                    if (!editing)
                        Add(F, row.Number, Err, 0,
                        $"\"{code}\" is not a variable. Add it on the \"{FlowRelationsFormat.FlowStructName}\" sheet as a variable of struct {FlowRelationsFormat.FlowStructName}.", code);
                }
                else if (!string.Equals(variable.DataType, FlowRelationsFormat.FlowStructName, StringComparison.OrdinalIgnoreCase))
                    Add(F, row.Number, Err, 0,
                        $"\"{code}\" is a variable of type {variable.DataType}; a flow must be a variable of struct {FlowRelationsFormat.FlowStructName}.", code);
            }
        }

        private List<FlowCase> ReadCases(List<Row> rows)
        {
            var cases = new List<FlowCase>();
            foreach (var row in rows)
            {
                var name = row[0];
                if (name.Length == 0)
                {
                    Add(C, row.Number, Warn, 7, "Case is empty; row skipped.");
                    continue;
                }
                var first = cases.FirstOrDefault(c => string.Equals(c.Name, name, StringComparison.OrdinalIgnoreCase));
                if (first is not null)
                {
                    Add(C, row.Number, Warn, 0, $"Case \"{name}\" is already on row {first.Row}; this row is skipped.");
                    continue;
                }
                cases.Add(new FlowCase(name, row[1], row[2], row.Number));
            }
            return cases;
        }

        private void ReadRelations(List<Row> rows, List<FlowCase> cases, string normalCase,
            List<FlowSignalInfo> flowSignals, Dictionary<string, ExternalSignalInfo> external)
        {
            foreach (var row in rows)
            {
                var source = row[1];
                var signal = row[2];
                var onOff = row[3];
                var targetText = row[4];
                var varText = row[5];
                var missing = new[] { ("Source", source), ("Signal", signal), ("Targets", targetText), ("Var", varText) }
                    .Where(pair => pair.Item2.Length == 0).Select(pair => pair.Item1).ToList();
                if (missing.Count > 0)
                {
                    Add(R, row.Number, Warn, 7, $"Row is incomplete (no {string.Join(", ", missing)}); row skipped.");
                    continue;
                }

                var targets = targetText.Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries)
                    .Select(t => t.Trim()).Where(t => t.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
                var validTargets = new List<string>();
                foreach (var target in targets)
                {
                    if (flows.TryGetValue(target, out var flow)) validTargets.Add(flow.Code);
                    else Add(R, row.Number, Err, 1, $"Target \"{target}\" is not a flow on the Flows sheet (only flow codes go here, not macro or step names).");
                }

                var ok = validTargets.Count > 0;
                var isExternal = FlowRelationsFormat.IsExternal(source);
                var sourceCode = FlowRelationsFormat.ExternalSource;
                if (!isExternal)
                {
                    if (flows.TryGetValue(source, out var sourceFlow)) sourceCode = sourceFlow.Code;
                    else
                    {
                        Add(R, row.Number, Err, 1,
                            $"Source \"{source}\" is not a flow on the Flows sheet; use a flow code, or \"{FlowRelationsFormat.ExternalSource}\" for a signal from outside the flows.",
                            validTargets.ToArray());
                        ok = false;
                    }
                }

                var varName = FlowRelationsFormat.Vars.FirstOrDefault(v => string.Equals(v, varText, StringComparison.OrdinalIgnoreCase));
                if (varName is null)
                {
                    Add(R, row.Number, Err, 2, $"Var \"{varText}\" must be {FlowRelationsFormat.VarList}.", validTargets.ToArray());
                    ok = false;
                }
                var isWait = varName == FlowRelationsFormat.WaitVar;

                // Check 16: a wait point names the step of the target it waits at; other rows have no step.
                var stepText = row[8];
                var step = 0;
                if (isWait)
                {
                    if (stepText.Length == 0)
                    {
                        Add(R, row.Number, Err, 16,
                            $"Var Wait needs column Step: the step of {string.Join(", ", validTargets.DefaultIfEmpty("the target"))} that waits (a step number such as 2).",
                            validTargets.ToArray());
                        ok = false;
                    }
                    else if (!int.TryParse(stepText, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out step) || step < 1)
                    {
                        Add(R, row.Number, Err, 16, $"Step \"{stepText}\" must be a step number (1, 2, 3...).", validTargets.ToArray());
                        ok = false;
                    }
                }
                else if (stepText.Length > 0 && varName is not null)
                    Add(R, row.Number, Err, 16, $"Step \"{stepText}\" is only for Var Wait: clear it, or set Var to Wait.", validTargets.ToArray());

                var on = true;
                if (onOff.Length > 0)
                {
                    var canonical = FlowRelationsFormat.OnOff.FirstOrDefault(v => string.Equals(v, onOff, StringComparison.OrdinalIgnoreCase));
                    if (canonical is null)
                    {
                        Add(R, row.Number, Err, 3, $"OnOff \"{onOff}\" must be ON or OFF (empty means ON).", validTargets.ToArray());
                        ok = false;
                    }
                    else on = canonical == "ON";
                }
                if (!ok) continue;

                var caseName = row[0].Length == 0 ? normalCase : row[0];
                var declaredCase = cases.FirstOrDefault(c => string.Equals(c.Name, caseName, StringComparison.OrdinalIgnoreCase));
                if (declaredCase is not null) caseName = declaredCase.Name;
                else if (row[0].Length > 0)
                    Add(R, row.Number, Err, 4, $"Case \"{caseName}\" is not on the Cases sheet. Add it there with when it happens and what the machine must do.", validTargets.ToArray());

                if (isExternal) signal = CheckExternalSignal(row.Number, signal, validTargets, external);
                else
                {
                    var known = flowSignals.FirstOrDefault(s => string.Equals(s.Name, signal, StringComparison.OrdinalIgnoreCase));
                    var stepDone = FlowRelationsFormat.StepDone(signal);
                    if (known is not null) signal = known.Name;
                    else if (stepDone > 0)
                    {
                        signal = FlowRelationsFormat.StepDoneSignal(stepDone);
                        if (!isWait)
                            Add(R, row.Number, Err, 16,
                                $"Signal {signal} (\"{sourceCode} has finished step {stepDone}\") is only for Var Wait; Start and Interlock use the signals of struct {FlowRelationsFormat.FlowStructName}.",
                                validTargets.ToArray());
                    }
                    else
                        Add(R, row.Number, Err, 5,
                            $"Flow {sourceCode} has no signal \"{signal}\" (struct {FlowRelationsFormat.FlowStructName} has {string.Join(", ", flowSignals.Select(s => s.Name))}{(isWait ? "; a step it has finished is S<n>.Done" : string.Empty)}).",
                            validTargets.Append(sourceCode).ToArray());
                    if (validTargets.Contains(sourceCode, StringComparer.OrdinalIgnoreCase))
                        Add(R, row.Number, Warn, 8, $"Flow {sourceCode} waits for its own signal {signal}.", sourceCode);
                }

                relations.Add(new FlowRelation(caseName, sourceCode, isExternal, signal, on, validTargets, varName!, row[6], row.Number, row[7], step));
            }
        }

        private string CheckExternalSignal(int row, string signal, List<string> targets, Dictionary<string, ExternalSignalInfo> external)
        {
            if (external.TryGetValue(signal, out var seen))
            {
                if (!seen.Declared && variables is not null)
                    Add(R, row, Err, 5, $"Signal \"{signal}\" is not a variable or struct signal in this workbook.", targets.ToArray());
                return seen.Name;
            }

            ExternalSignalInfo info;
            if (variables is null) info = new ExternalSignalInfo(signal, string.Empty, string.Empty, string.Empty, true);
            else
            {
                info = LookUpSignal(signal) ?? new ExternalSignalInfo(signal, string.Empty, string.Empty, string.Empty, false);
                if (!info.Declared)
                    Add(R, row, Err, 5, $"Signal \"{signal}\" is not a variable or struct signal in this workbook.", targets.ToArray());
            }
            external[signal] = info;
            return info.Name;
        }

        /// <summary>A basic variable by label, or a struct signal written as Label.path.</summary>
        private ExternalSignalInfo? LookUpSignal(string signal)
        {
            var whole = variables!.Variables.FirstOrDefault(v => string.Equals(v.Label, signal, StringComparison.OrdinalIgnoreCase));
            if (whole is not null) return new ExternalSignalInfo(whole.Label, whole.DataType, whole.Address, whole.Comment, true);
            var dot = signal.IndexOf('.');
            if (dot <= 0) return null;
            var owner = variables.Variables.FirstOrDefault(v => v.IsStruct && string.Equals(v.Label, signal[..dot], StringComparison.OrdinalIgnoreCase));
            if (owner is null) return null;
            var path = signal[(dot + 1)..];
            var leaf = owner.SignalAddresses.FirstOrDefault(pair => string.Equals(pair.Key, path, StringComparison.OrdinalIgnoreCase));
            return leaf.Key is null ? null : new ExternalSignalInfo(owner.Label + "." + leaf.Key, string.Empty, leaf.Value, owner.Comment, true);
        }

        // ---- Design checks ----------------------------------------------------------------------------

        private IEnumerable<FlowRelation> Into(string code, string var) =>
            relations.Where(r => r.Var == var && r.Targets.Contains(code, StringComparer.OrdinalIgnoreCase));

        /// <summary>A condition that only holds once its flow has run (X.Done / X.Busy / X.Mn is ON).</summary>
        private static bool Waits(FlowRelation r) => !r.External && r.On;

        /// <summary>
        /// Rows of one (Target, Var, Case) split into their OR sets: the rows of a set OR together, the sets AND
        /// together. A row with a blank OrGroup is a set of its own.
        /// </summary>
        private static IEnumerable<List<FlowRelation>> OrSets(IEnumerable<FlowRelation> rows) =>
            rows.GroupBy(FlowRelationsFormat.OrSetKey, StringComparer.Ordinal).Select(g => g.ToList());

        /// <summary>Rows that must hold whatever else holds: each one alone in its OR set.</summary>
        private static IEnumerable<FlowRelation> Alone(IEnumerable<FlowRelation> rows) =>
            OrSets(rows).Where(set => set.Count == 1).Select(set => set[0]);

        /// <summary>The same signal: X.Done of flow X, or an external signal by name.</summary>
        private static string SignalKey(FlowRelation r) => r.External ? "\u0001" + r.Signal : r.Source + "." + r.Signal;

        private static string SignalName(FlowRelation r) => r.External ? r.Signal : r.Source + "." + r.Signal;

        private void CheckUnusedCases(List<FlowCase> cases)
        {
            foreach (var flowCase in cases)
                if (!relations.Any(r => string.Equals(r.Case, flowCase.Name, StringComparison.OrdinalIgnoreCase)))
                    Add(C, flowCase.Row, Warn, 10,
                        $"Case \"{flowCase.Name}\" has no relation yet: describe on the Relations sheet what each flow does in this case.");
        }

        private void CheckFlow(FlowDefinition flow)
        {
            var code = flow.Code;
            var starts = Into(code, "Start").ToList();
            var interlocks = Into(code, "Interlock").ToList();
            var waits = Into(code, FlowRelationsFormat.WaitVar).ToList();
            var asSource = relations.Where(r => !r.External && string.Equals(r.Source, code, StringComparison.OrdinalIgnoreCase)).ToList();

            if (starts.Count + interlocks.Count + waits.Count + asSource.Count == 0)
                Add(F, flow.Row, Note, 13, $"Flow {code} is in no relation: nothing waits for it and it waits for nothing.", code);
            else if (starts.Count == 0)
                Add(F, flow.Row, Note, 12, $"Flow {code} has no Start condition: it starts as soon as it is allowed to.", code);

            // Check 9: within one case, Start and Interlock together must not need X and NOT X, or X.Done and X.Busy.
            // Only rows alone in their OR group must hold; a row with alternatives in its group cannot clash.
            var aloneInterlocks = Alone(interlocks).ToList();
            var groups = starts.GroupBy(r => r.Case, StringComparer.OrdinalIgnoreCase)
                .Select(g => (Case: g.Key, Rows: Alone(g).Concat(aloneInterlocks).ToList())).ToList();
            if (groups.Count == 0 && interlocks.Count > 0) groups.Add((Case: string.Empty, Rows: aloneInterlocks));
            var reported = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var (caseName, rows) in groups)
            {
                var where = caseName.Length > 0 ? $" in case {caseName}" : string.Empty;
                foreach (var clash in rows.GroupBy(SignalKey, StringComparer.OrdinalIgnoreCase)
                             .Where(g => g.Any(r => r.On) && g.Any(r => !r.On)))
                {
                    var key = "x" + clash.Key;
                    if (!reported.Add(key)) continue;
                    var name = SignalName(clash.First());
                    Add(R, clash.Min(r => r.Row), Warn, 9,
                        $"Flow {code} needs both {name} and NOT {name}{where} (Start and Interlock together): it can never run.",
                        code);
                }
                foreach (var source in rows.Where(r => !r.External && r.On).GroupBy(r => r.Source, StringComparer.OrdinalIgnoreCase))
                {
                    var done = source.FirstOrDefault(r => string.Equals(r.Signal, "Done", StringComparison.OrdinalIgnoreCase));
                    var busy = source.FirstOrDefault(r => string.Equals(r.Signal, "Busy", StringComparison.OrdinalIgnoreCase));
                    if (done is null || busy is null || !reported.Add("db" + source.Key)) continue;
                    Add(R, Math.Min(done.Row, busy.Row), Warn, 9,
                        $"Flow {code} needs both {source.Key}.Done and {source.Key}.Busy{where}: a flow is not busy and done at the same time.",
                        code, source.Key);
                }
            }

            // Checks 14 and 15: OR groups that do not OR anything, or always hold.
            foreach (var g in starts.GroupBy(r => r.Case, StringComparer.OrdinalIgnoreCase)) CheckOrGroups(code, "Start", g.Key, g);
            CheckOrGroups(code, "Interlock", null, interlocks);
            foreach (var g in waits.GroupBy(r => r.Step)) CheckOrGroups(code, WaitLabel(g.Key), null, g);
        }

        /// <summary>A wait point as the logic line names it: Wait[S2].</summary>
        private static string WaitLabel(int step) => FlowRelationsFormat.WaitVar + "[S" + step + "]";

        /// <param name="var">Start, Interlock, or a wait point (Wait[S2]).</param>
        /// <param name="caseName">Case of the Start rows; null for Interlock and Wait, which ignore cases.</param>
        private void CheckOrGroups(string code, string var, string? caseName, IEnumerable<FlowRelation> rows)
        {
            foreach (var set in OrSets(rows).Where(set => set[0].OrGroup.Trim().Length > 0))
            {
                var name = set[0].OrGroup.Trim();
                if (set.Count == 1)
                {
                    Add(R, set[0].Row, Warn, 14,
                        $"OrGroup \"{name}\" has only one row ({code}.{var}{(caseName is null ? string.Empty : ", case " + caseName)}): it acts as a plain AND. Typo?",
                        code);
                    continue;
                }
                var clash = set.GroupBy(SignalKey, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Any(r => r.On) && g.Any(r => !r.On));
                if (clash is null) continue;
                var signal = SignalName(clash.First());
                Add(R, clash.Min(r => r.Row), Warn, 15,
                    $"OrGroup \"{name}\" of {code}.{var}{(caseName is null ? string.Empty : " (case " + caseName + ")")} is always true: it holds {signal} OR NOT {signal}.",
                    code);
            }
        }

        /// <summary>
        /// Check 6. A flow can start once one Start case has, in each of its OR groups, a row that can hold (external,
        /// OFF, or from a flow able to run), and every Interlock group has one too. Flows never able to start that
        /// wait for each other form a wait cycle.
        /// </summary>
        private void CheckWaitCycles()
        {
            var runnable = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            bool Ready(FlowRelation r) => !Waits(r) || runnable.Contains(r.Source);
            bool AllSetsReady(IEnumerable<FlowRelation> rows) => OrSets(rows).All(set => set.Any(Ready));
            bool changed;
            do
            {
                changed = false;
                foreach (var flow in flowOrder)
                {
                    if (runnable.Contains(flow.Code)) continue;
                    var interlockReady = AllSetsReady(Into(flow.Code, "Interlock"));
                    var startGroups = Into(flow.Code, "Start").GroupBy(r => r.Case, StringComparer.OrdinalIgnoreCase).ToList();
                    var startReady = startGroups.Count == 0 || startGroups.Any(AllSetsReady);
                    if (interlockReady && startReady)
                    {
                        runnable.Add(flow.Code);
                        changed = true;
                    }
                }
            } while (changed);

            var stuck = flowOrder.Where(f => !runnable.Contains(f.Code)).Select(f => f.Code).ToList();
            if (stuck.Count == 0) return;

            // waitsFor[a] = stuck flows that a Start or Interlock group of a waits for with no way out: every row of
            // the group waits for a stuck flow (a group with one row that can hold makes no cycle).
            IEnumerable<string> Blocking(IEnumerable<FlowRelation> rows) => OrSets(rows)
                .Where(set => set.All(r => Waits(r) && stuck.Contains(r.Source, StringComparer.OrdinalIgnoreCase)))
                .SelectMany(set => set.Select(r => r.Source));
            var waitsFor = stuck.ToDictionary(code => code, code =>
                Into(code, "Start").GroupBy(r => r.Case, StringComparer.OrdinalIgnoreCase).SelectMany(Blocking)
                    .Concat(Blocking(Into(code, "Interlock")))
                    .Distinct(StringComparer.OrdinalIgnoreCase).ToList(), StringComparer.OrdinalIgnoreCase);

            var inCycle = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var component in StronglyConnected(stuck, waitsFor))
            {
                var cyclic = component.Count > 1 || waitsFor[component[0]].Contains(component[0], StringComparer.OrdinalIgnoreCase);
                if (!cyclic) continue;
                foreach (var code in component) inCycle.Add(code);
                var path = CyclePath(component, waitsFor);
                var row = relations.Where(r => Waits(r) && component.Contains(r.Source, StringComparer.OrdinalIgnoreCase)
                                               && r.Targets.Any(t => component.Contains(t, StringComparer.OrdinalIgnoreCase)))
                    .Select(r => r.Row).DefaultIfEmpty(0).Min();
                Add(R, row, Err, 6,
                    $"Wait cycle: {string.Join(" waits for ", path)}. Every flow in it waits for another one in it, and no case lets one start first (add a case such as a first-run signal).",
                    component.ToArray());
            }

            foreach (var code in stuck.Where(c => !inCycle.Contains(c)))
                Add(F, flows[code].Row, Err, 6,
                    $"Flow {code} can never start: in every case it waits for {string.Join(", ", waitsFor[code])}, which can never start either.",
                    waitsFor[code].Prepend(code).ToArray());
        }

        /// <summary>
        /// Check 19. Flows whose wait points wait for each other (T3 waits at a step for T2, T2 waits at a step for T3)
        /// may hang, each at its wait point. Only a warning: the app does not know when each step runs.
        /// Two flows that wait for a milestone of each other (M1…M5) are a handshake, made to wait both ways: those rows
        /// are left to the app, which knows the diagrams (flow-handshake.ts, checks 20 to 24).
        /// </summary>
        private void CheckWaitPointCycles()
        {
            bool Milestone(string code, string source) => Into(code, FlowRelationsFormat.WaitVar)
                .Any(r => Waits(r) && FlowRelationsFormat.IsMilestone(r.Signal) && string.Equals(r.Source, source, StringComparison.OrdinalIgnoreCase));
            bool Handshake(FlowRelation r, string code) => FlowRelationsFormat.IsMilestone(r.Signal) && Milestone(r.Source, code);
            var codes = flowOrder.Select(f => f.Code).ToList();
            var waitsFor = codes.ToDictionary(code => code, code =>
                Into(code, FlowRelationsFormat.WaitVar).Where(r => Waits(r) && !string.Equals(r.Source, code, StringComparison.OrdinalIgnoreCase) && !Handshake(r, code))
                    .Select(r => r.Source).Distinct(StringComparer.OrdinalIgnoreCase).ToList(), StringComparer.OrdinalIgnoreCase);
            foreach (var component in StronglyConnected(codes, waitsFor).Where(c => c.Count > 1))
            {
                var path = CyclePath(component, waitsFor);
                var row = relations.Where(r => r.Var == FlowRelationsFormat.WaitVar && Waits(r) && component.Contains(r.Source, StringComparer.OrdinalIgnoreCase)
                                               && r.Targets.Any(t => component.Contains(t, StringComparer.OrdinalIgnoreCase) && !Handshake(r, t)))
                    .Select(r => r.Row).DefaultIfEmpty(0).Min();
                Add(R, row, Warn, 19,
                    $"Wait points wait for each other: {string.Join(" waits for ", path)}. Make sure they never wait at the same time, or both flows hang.",
                    component.ToArray());
            }
        }

        /// <summary>Tarjan's algorithm; components come out in flow order of their first member.</summary>
        private List<List<string>> StronglyConnected(List<string> nodes, Dictionary<string, List<string>> edges)
        {
            var index = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            var low = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            var onStack = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var stack = new Stack<string>();
            var result = new List<List<string>>();
            var next = 0;

            void Visit(string node)
            {
                index[node] = low[node] = next++;
                stack.Push(node);
                onStack.Add(node);
                foreach (var to in edges[node])
                {
                    if (!index.ContainsKey(to))
                    {
                        Visit(to);
                        low[node] = Math.Min(low[node], low[to]);
                    }
                    else if (onStack.Contains(to)) low[node] = Math.Min(low[node], index[to]);
                }
                if (low[node] != index[node]) return;
                var component = new List<string>();
                string popped;
                do
                {
                    popped = stack.Pop();
                    onStack.Remove(popped);
                    component.Add(popped);
                } while (!string.Equals(popped, node, StringComparison.OrdinalIgnoreCase));
                result.Add(nodes.Where(n => component.Contains(n, StringComparer.OrdinalIgnoreCase)).ToList());
            }

            foreach (var node in nodes) if (!index.ContainsKey(node)) Visit(node);
            return result.OrderBy(c => nodes.IndexOf(c[0])).ToList();
        }

        /// <summary>Shortest loop from the component's first flow back to itself: [A, B, A] means A waits for B, B waits for A.</summary>
        private static List<string> CyclePath(List<string> component, Dictionary<string, List<string>> waitsFor)
        {
            var start = component[0];
            var previous = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            var queue = new Queue<string>();
            queue.Enqueue(start);
            while (queue.Count > 0)
            {
                var node = queue.Dequeue();
                foreach (var to in waitsFor[node].Where(t => component.Contains(t, StringComparer.OrdinalIgnoreCase)))
                {
                    if (string.Equals(to, start, StringComparison.OrdinalIgnoreCase))
                    {
                        var path = new List<string> { start };
                        for (var at = node; !string.Equals(at, start, StringComparison.OrdinalIgnoreCase); at = previous[at]) path.Insert(1, at);
                        path.Add(start);
                        return path;
                    }
                    if (previous.ContainsKey(to)) continue;
                    previous[to] = node;
                    queue.Enqueue(to);
                }
            }
            return component.Append(start).ToList();
        }
    }
}
