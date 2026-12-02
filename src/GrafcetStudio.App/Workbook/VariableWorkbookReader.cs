using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using ClosedXML.Excel;
using GrafcetStudio.Domain.Models;

namespace GrafcetStudio.App.Workbook;

/// <summary>
/// Reads a variable workbook (.xlsx) and checks it against the rules in docs/DESIGN_EXCEL_SOURCE_OF_TRUTH.md.
/// Any error means no model is returned: the file is either taken whole or not at all.
/// StructView, _Lists and README are generated or informational and are never read.
/// </summary>
public static class VariableWorkbookReader
{
    // Same characters as isValidTagName on the web side, minus '.', which separates struct member paths here.
    private static readonly Regex NamePattern = new(@"^[\p{L}\p{N}_@#]+$", RegexOptions.Compiled);
    private const string NameRule = "letters, digits, '_', '@' or '#' (no spaces or dots)";

    private static readonly string[] SheetOrder =
    {
        WorkbookFormat.FileSheet, WorkbookFormat.MetaSheet, WorkbookFormat.StructDataSheet,
        WorkbookFormat.VariablesSheet, WorkbookFormat.IOMappingSheet
    };

    /// <summary>Reads a file on disk. The file may be open in Excel at the same time.</summary>
    public static VariableWorkbookReadResult Read(string path)
    {
        try
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            return Read(stream);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return Fail(new WorkbookIssue(WorkbookFormat.FileSheet, 0, $"Cannot open \"{path}\": {ex.Message}"));
        }
    }

    public static VariableWorkbookReadResult Read(Stream stream)
    {
        XLWorkbook workbook;
        try
        {
            workbook = new XLWorkbook(stream);
        }
        catch (Exception ex)
        {
            return Fail(new WorkbookIssue(WorkbookFormat.FileSheet, 0, $"Not a readable .xlsx file: {ex.Message}"));
        }

        using (workbook)
        {
            return Read(workbook);
        }
    }

    public static VariableWorkbookReadResult Read(XLWorkbook workbook)
    {
        var issues = new List<WorkbookIssue>();
        var meta = LoadSheet(workbook, WorkbookFormat.MetaSheet, WorkbookFormat.MetaHeaders, issues);
        var structData = LoadSheet(workbook, WorkbookFormat.StructDataSheet, WorkbookFormat.StructDataHeaders, issues);
        var variables = LoadSheet(workbook, WorkbookFormat.VariablesSheet, WorkbookFormat.VariablesHeaders, issues);
        var ioMapping = LoadSheet(workbook, WorkbookFormat.IOMappingSheet, WorkbookFormat.IOMappingHeaders, issues);
        if (meta is null || structData is null || variables is null || ioMapping is null) return Fail(issues);

        var builder = new Builder(issues);
        var workbookMeta = builder.ReadMeta(meta);
        var structs = builder.ReadStructs(structData);
        // Variables are checked against the structs, so broken structs would only produce follow-on noise.
        var workbookVariables = structs is null ? null : builder.ReadVariables(variables, structs);
        var physicalIOs = builder.ReadPhysicalIOs(ioMapping);
        if (workbookVariables is not null) builder.CheckAddressesUnique();

        if (issues.Count > 0 || workbookMeta is null || structs is null || workbookVariables is null) return Fail(issues);
        return new VariableWorkbookReadResult(
            new VariableWorkbook(workbookMeta, structs, workbookVariables, physicalIOs),
            Array.Empty<WorkbookIssue>());
    }

    private static VariableWorkbookReadResult Fail(params WorkbookIssue[] issues) => Fail((IEnumerable<WorkbookIssue>)issues);

    private static VariableWorkbookReadResult Fail(IEnumerable<WorkbookIssue> issues) =>
        new(null, issues
            .OrderBy(issue => Array.IndexOf(SheetOrder, issue.Sheet))
            .ThenBy(issue => issue.Row)
            .ToList());

    private sealed record SheetRow(int Number, string[] Cells)
    {
        public string this[int column] => Cells[column];
        public bool IsBlank => Cells.All(cell => cell.Length == 0);
    }

    /// <summary>Data rows of a sheet as trimmed text, after checking its header row. Null when the sheet is unusable.</summary>
    private static List<SheetRow>? LoadSheet(XLWorkbook workbook, string name, IReadOnlyList<string> headers, List<WorkbookIssue> issues)
    {
        if (!workbook.TryGetWorksheet(name, out var sheet))
        {
            issues.Add(new WorkbookIssue(WorkbookFormat.FileSheet, 0, $"Sheet \"{name}\" is missing."));
            return null;
        }

        var ok = true;
        for (var column = 1; column <= headers.Count; column++)
        {
            var found = CellText(sheet.Cell(1, column));
            if (!string.Equals(found, headers[column - 1], StringComparison.OrdinalIgnoreCase))
            {
                issues.Add(new WorkbookIssue(name, 1,
                    $"Column {ColumnLetter(column)} must be \"{headers[column - 1]}\" (found \"{found}\"). Do not rename, move or insert columns."));
                ok = false;
            }
        }
        if (!ok) return null;

        var rows = new List<SheetRow>();
        var last = sheet.LastRowUsed()?.RowNumber() ?? 1;
        for (var row = 2; row <= last; row++)
        {
            var cells = new string[headers.Count];
            for (var column = 1; column <= headers.Count; column++) cells[column - 1] = CellText(sheet.Cell(row, column));
            var sheetRow = new SheetRow(row, cells);
            if (!sheetRow.IsBlank) rows.Add(sheetRow);
        }
        return rows;
    }

    private static string CellText(IXLCell cell)
    {
        // Formulas are not recalculated here; the value Excel saved with the file is what counts.
        var value = cell.HasFormula ? cell.CachedValue : cell.Value;
        return value.Type switch
        {
            XLDataType.Blank => string.Empty,
            XLDataType.Text => value.GetText().Trim(),
            XLDataType.Number => value.GetNumber().ToString(CultureInfo.InvariantCulture),
            XLDataType.Boolean => value.GetBoolean() ? "TRUE" : "FALSE",
            XLDataType.DateTime => value.GetDateTime().TimeOfDay == TimeSpan.Zero
                ? value.GetDateTime().ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
                : value.GetDateTime().ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture),
            XLDataType.TimeSpan => value.GetTimeSpan().ToString("c", CultureInfo.InvariantCulture),
            XLDataType.Error => "#" + value.GetError(),
            _ => value.ToString(CultureInfo.InvariantCulture).Trim()
        };
    }

    private static string ColumnLetter(int column) => ((char)('A' + column - 1)).ToString();

    private static string? Canonical(IEnumerable<string> allowed, string value) =>
        allowed.FirstOrDefault(item => string.Equals(item, value, StringComparison.OrdinalIgnoreCase));

    private sealed class Builder
    {
        private readonly List<WorkbookIssue> issues;
        // Upper-cased address -> first place it was seen.
        private readonly Dictionary<string, (string Sheet, int Row)> addressOwners = new();
        private readonly List<(string Address, string Sheet, int Row)> addresses = new();

        public Builder(List<WorkbookIssue> issues) => this.issues = issues;

        private void Error(string sheet, int row, string message) => issues.Add(new WorkbookIssue(sheet, row, message));

        // ---- Meta ------------------------------------------------------------------------------------

        public WorkbookMeta? ReadMeta(List<SheetRow> rows)
        {
            const string sheet = WorkbookFormat.MetaSheet;
            var values = new Dictionary<string, (string Value, int Row)>(StringComparer.OrdinalIgnoreCase);
            foreach (var row in rows)
            {
                var key = row[0];
                if (key.Length == 0) { Error(sheet, row.Number, "Key is empty."); continue; }
                if (values.TryGetValue(key, out var first)) { Error(sheet, row.Number, $"Key \"{key}\" is already set at row {first.Row}."); continue; }
                values[key] = (row[1], row.Number);
            }

            string Get(string key) => values.TryGetValue(key, out var entry) ? entry.Value : string.Empty;
            int RowOf(string key) => values.TryGetValue(key, out var entry) ? entry.Row : 0;
            var startCount = issues.Count;

            var version = Get("FormatVersion");
            if (version.Length == 0) Error(sheet, RowOf("FormatVersion"), "FormatVersion is missing.");
            else if (version.Split('.')[0] != WorkbookFormat.FormatVersion.Split('.')[0])
                Error(sheet, RowOf("FormatVersion"), $"FormatVersion {version} is not supported; this app reads {WorkbookFormat.FormatVersion}.");

            var platformText = Get("Platform");
            var platform = Canonical(WorkbookFormat.Platforms, platformText);
            if (platform is null)
                Error(sheet, RowOf("Platform"), platformText.Length == 0
                    ? "Platform is missing."
                    : $"Platform \"{platformText}\" is not one of {string.Join(", ", WorkbookFormat.Platforms)}.");

            if (issues.Count > startCount) return null;
            return new WorkbookMeta(version, Get("ProjectName"), platform!, Get("UpdatedBy"), Get("UpdatedAt"));
        }

        // ---- StructData ------------------------------------------------------------------------------

        private sealed record RawSignal(string StructName, string Name, string DataType, string VarType, string Comment, int Row);

        public IReadOnlyList<WorkbookStruct>? ReadStructs(List<SheetRow> rows)
        {
            const string sheet = WorkbookFormat.StructDataSheet;
            var startCount = issues.Count;

            // Struct name (any casing) -> canonical spelling and its signals, in order of first appearance.
            var order = new List<string>();
            var byName = new Dictionary<string, List<RawSignal>>(StringComparer.OrdinalIgnoreCase);
            var signalRows = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);

            foreach (var row in rows)
            {
                // System structs are looked up by exact name, so take the canonical spelling.
                var structName = Canonical(WorkbookFormat.SystemStructNames, row[0]) ?? row[0];
                var signalName = row[1];
                if (structName.Length == 0) { Error(sheet, row.Number, "StructName is empty."); continue; }
                if (signalName.Length == 0) { Error(sheet, row.Number, $"SignalName is empty (struct \"{structName}\")."); continue; }

                if (structName.Contains('.') || (!NamePattern.IsMatch(structName) && Canonical(WorkbookFormat.SystemStructNames, structName) is null))
                { Error(sheet, row.Number, $"Struct name \"{structName}\" is invalid; use only {NameRule}."); continue; }
                if (Canonical(WorkbookFormat.PrimitiveTypes, structName) is not null)
                { Error(sheet, row.Number, $"Struct name \"{structName}\" is a basic type name."); continue; }
                if (!NamePattern.IsMatch(signalName))
                { Error(sheet, row.Number, $"Signal name \"{signalName}\" is invalid; use only {NameRule}."); continue; }

                var key = structName + "\u0001" + signalName;
                if (signalRows.TryGetValue(key, out var firstRow))
                { Error(sheet, row.Number, $"\"{structName}.{signalName}\" is already defined at row {firstRow}."); continue; }
                signalRows[key] = row.Number;

                if (!byName.TryGetValue(structName, out var list))
                {
                    list = new List<RawSignal>();
                    byName[structName] = list;
                    order.Add(structName);
                }
                list.Add(new RawSignal(structName, signalName, row[2], row[3], row[4], row.Number));
            }

            // Resolve data types and var types now that every struct name is known.
            var structs = new List<WorkbookStruct>();
            foreach (var name in order)
            {
                var signals = new List<WorkbookStructSignal>();
                foreach (var raw in byName[name])
                {
                    var dataType = raw.DataType;
                    if (dataType.Length == 0) { Error(sheet, raw.Row, $"DataType of \"{name}.{raw.Name}\" is empty."); continue; }
                    var primitive = Canonical(WorkbookFormat.PrimitiveTypes, dataType);
                    var structType = primitive is null ? order.FirstOrDefault(n => string.Equals(n, dataType, StringComparison.OrdinalIgnoreCase)) : null;
                    if (primitive is null && structType is null)
                    { Error(sheet, raw.Row, $"DataType \"{dataType}\" is neither a basic type nor a struct in StructData."); continue; }

                    var varType = Canonical(WorkbookFormat.VarTypes, raw.VarType);
                    if (varType is null)
                    {
                        Error(sheet, raw.Row, raw.VarType.Length == 0
                            ? $"VarType of \"{name}.{raw.Name}\" is empty; use {string.Join(", ", WorkbookFormat.VarTypes)}."
                            : $"VarType \"{raw.VarType}\" is not one of {string.Join(", ", WorkbookFormat.VarTypes)}.");
                        continue;
                    }

                    signals.Add(new WorkbookStructSignal(raw.Name, primitive ?? structType!, varType, raw.Comment, raw.Row));
                }
                structs.Add(new WorkbookStruct(name, signals));
            }

            if (issues.Count > startCount) return null;
            CheckNesting(structs);
            return issues.Count > startCount ? null : structs;
        }

        private void CheckNesting(List<WorkbookStruct> structs)
        {
            const string sheet = WorkbookFormat.StructDataSheet;
            var byName = structs.ToDictionary(s => s.Name, StringComparer.OrdinalIgnoreCase);
            bool IsStruct(WorkbookStructSignal signal) => byName.ContainsKey(signal.DataType);
            bool IsSystem(string name) => Canonical(WorkbookFormat.SystemStructNames, name) is not null;
            var startCount = issues.Count;

            foreach (var parent in structs)
            {
                foreach (var signal in parent.Signals.Where(IsStruct))
                {
                    if (string.Equals(signal.DataType, parent.Name, StringComparison.OrdinalIgnoreCase))
                        Error(sheet, signal.Row, $"\"{parent.Name}\" cannot contain itself (signal \"{signal.Name}\").");
                    else if (IsSystem(parent.Name))
                        Error(sheet, signal.Row, $"\"{parent.Name}\" is a system struct and cannot contain other structs.");
                    else if (IsSystem(signal.DataType))
                        Error(sheet, signal.Row, $"\"{signal.DataType}\" is a system struct and cannot be used inside \"{parent.Name}\".");
                }
            }
            if (issues.Count > startCount) return;

            // Loops: depth-first walk, a struct met again on the current path closes a loop.
            var done = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var path = new List<string>();
            var reportedLoopRows = new HashSet<int>();
            void Visit(WorkbookStruct current)
            {
                path.Add(current.Name);
                foreach (var signal in current.Signals.Where(IsStruct))
                {
                    var child = byName[signal.DataType];
                    var index = path.FindIndex(name => string.Equals(name, child.Name, StringComparison.OrdinalIgnoreCase));
                    if (index >= 0)
                    {
                        if (reportedLoopRows.Add(signal.Row))
                            Error(sheet, signal.Row, "Struct nesting loop: " + string.Join(" → ", path.Skip(index).Append(child.Name)) + ".");
                        continue;
                    }
                    if (!done.Contains(child.Name)) Visit(child);
                }
                path.RemoveAt(path.Count - 1);
                done.Add(current.Name);
            }
            foreach (var root in structs) if (!done.Contains(root.Name)) Visit(root);
            if (issues.Count > startCount) return;

            // Depth: levels spanned by a struct and everything below it (a flat struct spans 1).
            var heights = new Dictionary<string, (int Levels, List<string> Chain)>(StringComparer.OrdinalIgnoreCase);
            (int Levels, List<string> Chain) Height(WorkbookStruct current)
            {
                if (heights.TryGetValue(current.Name, out var known)) return known;
                var best = (Levels: 1, Chain: new List<string> { current.Name });
                foreach (var signal in current.Signals.Where(IsStruct))
                {
                    var below = Height(byName[signal.DataType]);
                    if (below.Levels + 1 > best.Levels)
                        best = (below.Levels + 1, new List<string> { current.Name + "." + signal.Name }.Concat(below.Chain).ToList());
                }
                heights[current.Name] = best;
                return best;
            }
            foreach (var parent in structs)
            {
                foreach (var signal in parent.Signals.Where(IsStruct))
                {
                    var below = Height(byName[signal.DataType]);
                    if (below.Levels + 1 > StructLimits.MaxNestingDepth)
                        Error(sheet, signal.Row,
                            $"Nesting reaches {below.Levels + 1} levels ({parent.Name}.{signal.Name} → {string.Join(" → ", below.Chain)}); the limit is {StructLimits.MaxNestingDepth}.");
                }
            }
        }

        // ---- Variables -------------------------------------------------------------------------------

        private sealed class VariableDraft
        {
            public required string Label { get; init; }
            public required int Row { get; init; }
            public string DataType { get; init; } = string.Empty;
            public string Address { get; init; } = string.Empty;
            public string Comment { get; init; } = string.Empty;
            /// <summary>Null for a primitive variable. Leaf path -> declared data type.</summary>
            public Dictionary<string, string>? Leaves { get; init; }
            /// <summary>Struct-typed member path -> its struct name.</summary>
            public Dictionary<string, string>? Containers { get; init; }
            public Dictionary<string, string> SignalAddresses { get; } = new();
            public Dictionary<string, int> SeenPaths { get; } = new(StringComparer.OrdinalIgnoreCase);
            /// <summary>The variable row itself was rejected; its child rows are skipped without further errors.</summary>
            public bool Rejected { get; init; }
            public bool IsStruct => Leaves is not null;
        }

        public IReadOnlyList<WorkbookVariable>? ReadVariables(List<SheetRow> rows, IReadOnlyList<WorkbookStruct> structs)
        {
            const string sheet = WorkbookFormat.VariablesSheet;
            var startCount = issues.Count;
            var types = structs.Select(s => new DeviceType
            {
                Id = s.Name,
                Name = s.Name,
                Signals = s.Signals.Select(signal => new DeviceSignal { Id = signal.Name, Name = signal.Name, DataType = signal.DataType }).ToList()
            }).ToList();
            var typeByName = types.ToDictionary(t => t.Name, StringComparer.OrdinalIgnoreCase);

            var drafts = new List<VariableDraft>();
            var labels = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            VariableDraft? current = null;

            foreach (var row in rows)
            {
                var label = row[0];
                var dataType = row[1];
                var address = row[2];
                if (label.Length == 0) { Error(sheet, row.Number, "Label is empty."); continue; }

                var dot = label.IndexOf('.');
                if (dot >= 0)
                {
                    ReadMemberRow(row, label[..dot], label[(dot + 1)..], dataType, address, current);
                    continue;
                }

                // A top-level variable.
                current = null;
                var rejected = false;
                if (!NamePattern.IsMatch(label)) { Error(sheet, row.Number, $"Label \"{label}\" is invalid; use only {NameRule}."); rejected = true; }
                else if (labels.TryGetValue(label, out var firstRow)) { Error(sheet, row.Number, $"Label \"{label}\" is already used at row {firstRow}."); rejected = true; }
                else if (typeByName.ContainsKey(label)) { Error(sheet, row.Number, $"Label \"{label}\" is the name of a struct."); rejected = true; }

                var primitive = Canonical(WorkbookFormat.PrimitiveTypes, dataType);
                typeByName.TryGetValue(dataType, out var structType);
                if (!rejected && dataType.Length == 0) { Error(sheet, row.Number, $"DataType of \"{label}\" is empty."); rejected = true; }
                else if (!rejected && primitive is null && structType is null)
                { Error(sheet, row.Number, $"DataType \"{dataType}\" is neither a basic type nor a struct in StructData."); rejected = true; }
                else if (!rejected && structType is not null && address.Length > 0)
                { Error(sheet, row.Number, $"\"{label}\" is a struct variable; leave Address empty and put addresses on its signal rows."); rejected = true; }

                if (!rejected) labels[label] = row.Number;
                if (rejected || structType is null)
                {
                    current = new VariableDraft { Label = label, Row = row.Number, DataType = primitive ?? dataType, Address = address, Comment = row[3], Rejected = rejected };
                    if (!rejected)
                    {
                        drafts.Add(current);
                        if (address.Length > 0) addresses.Add((address, sheet, row.Number));
                    }
                    continue;
                }

                var leaves = StructNesting.FlattenLeaves(structType, types)
                    .ToDictionary(leaf => leaf.Path, leaf => leaf.Signal.DataType, StringComparer.OrdinalIgnoreCase);
                var containers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                foreach (var path in StructNesting.ContainerPaths(structType, types))
                    containers[path] = StructNesting.FindSignalType(types, MemberSignal(structType, types, path))!.Name;

                current = new VariableDraft
                {
                    Label = label, Row = row.Number, DataType = structType.Name, Comment = row[3],
                    Leaves = leaves, Containers = containers
                };
                // The file is the source of truth: a leaf without a row has no address.
                foreach (var leaf in leaves.Keys) current.SignalAddresses[leaf] = string.Empty;
                drafts.Add(current);
            }

            if (issues.Count > startCount) return null;
            return drafts.Select(d => new WorkbookVariable(
                d.Label, d.DataType, d.IsStruct, d.IsStruct ? string.Empty : d.Address, d.Comment,
                d.IsStruct ? new Dictionary<string, string>(d.SignalAddresses) : new Dictionary<string, string>(),
                d.Row)).ToList();
        }

        private void ReadMemberRow(SheetRow row, string owner, string memberPath, string dataType, string address, VariableDraft? current)
        {
            const string sheet = WorkbookFormat.VariablesSheet;
            var label = row[0];
            if (current is null || !string.Equals(current.Label, owner, StringComparison.OrdinalIgnoreCase))
            {
                Error(sheet, row.Number, $"\"{label}\" must sit right under the rows of variable \"{owner}\".");
                return;
            }
            if (current.Rejected) return;
            if (!current.IsStruct)
            {
                Error(sheet, row.Number, $"\"{owner}\" is a {current.DataType} variable, not a struct; it has no signal rows.");
                return;
            }

            string expectedType;
            string canonicalPath;
            if (current.Containers!.Keys.FirstOrDefault(p => string.Equals(p, memberPath, StringComparison.OrdinalIgnoreCase)) is { } container)
            {
                canonicalPath = container;
                expectedType = current.Containers[container];
                if (address.Length > 0)
                    Error(sheet, row.Number, $"\"{owner}.{container}\" is a struct member; leave Address empty and put addresses on its signal rows.");
            }
            else if (current.Leaves!.Keys.FirstOrDefault(p => string.Equals(p, memberPath, StringComparison.OrdinalIgnoreCase)) is { } leaf)
            {
                canonicalPath = leaf;
                expectedType = current.Leaves[leaf];
                current.SignalAddresses[leaf] = address;
                if (address.Length > 0) addresses.Add((address, sheet, row.Number));
            }
            else
            {
                Error(sheet, row.Number, $"\"{memberPath}\" is not a signal of struct \"{current.DataType}\" (variable \"{owner}\").");
                return;
            }

            if (current.SeenPaths.TryGetValue(canonicalPath, out var firstRow))
                Error(sheet, row.Number, $"\"{owner}.{canonicalPath}\" is already listed at row {firstRow}.");
            else
                current.SeenPaths[canonicalPath] = row.Number;

            if (dataType.Length > 0 && !string.Equals(dataType, expectedType, StringComparison.OrdinalIgnoreCase))
                Error(sheet, row.Number, $"DataType of \"{owner}.{canonicalPath}\" is {expectedType} in StructData, not \"{dataType}\".");
        }

        /// <summary>The signal at a dotted member path inside <paramref name="root"/>.</summary>
        private static DeviceSignal MemberSignal(DeviceType root, IList<DeviceType> types, string path)
        {
            var type = root;
            DeviceSignal? signal = null;
            foreach (var part in path.Split('.'))
            {
                signal = type.Signals.First(s => string.Equals(s.Name, part, StringComparison.OrdinalIgnoreCase));
                type = StructNesting.FindSignalType(types, signal) ?? type;
            }
            return signal!;
        }

        // ---- IOMapping -------------------------------------------------------------------------------

        public IReadOnlyList<WorkbookPhysicalIO> ReadPhysicalIOs(List<SheetRow> rows)
        {
            const string sheet = WorkbookFormat.IOMappingSheet;
            var result = new List<WorkbookPhysicalIO>();
            var tags = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            foreach (var row in rows)
            {
                var tag = row[0];
                var plcAddress = row[1];
                var directionText = row[2];
                var ok = true;
                if (tag.Length == 0) { Error(sheet, row.Number, "DeviceTag is empty."); ok = false; }
                else if (tags.TryGetValue(tag, out var firstRow)) { Error(sheet, row.Number, $"DeviceTag \"{tag}\" is already used at row {firstRow}."); ok = false; }
                if (plcAddress.Length == 0) { Error(sheet, row.Number, "PLCAddress is empty."); ok = false; }
                var direction = Canonical(WorkbookFormat.Directions, directionText);
                if (direction is null)
                {
                    Error(sheet, row.Number, $"Direction \"{directionText}\" must be Input or Output.");
                    ok = false;
                }

                if (tag.Length > 0 && !tags.ContainsKey(tag)) tags[tag] = row.Number;
                if (plcAddress.Length > 0) addresses.Add((plcAddress, sheet, row.Number));
                if (ok) result.Add(new WorkbookPhysicalIO(tag, plcAddress, direction!, row[3], row.Number));
            }
            return result;
        }

        // ---- Whole workbook --------------------------------------------------------------------------

        /// <summary>A PLC address is used once across Variables and IOMapping together.</summary>
        public void CheckAddressesUnique()
        {
            foreach (var (address, sheet, row) in addresses)
            {
                var key = address.ToUpperInvariant();
                if (addressOwners.TryGetValue(key, out var owner))
                    Error(sheet, row, $"Address \"{address}\" is already used at {owner.Sheet} row {owner.Row}.");
                else
                    addressOwners[key] = (sheet, row);
            }
        }
    }
}
