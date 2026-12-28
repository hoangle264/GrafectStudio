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
/// Reads a variable workbook (.xlsx, format 2) and checks it against the rules in docs/DESIGN_EXCEL_SOURCE_OF_TRUTH.md.
/// Basic-type variables come from Variables; struct variables from the sheet named after their struct.
/// Only an unreadable file is refused (missing sheet or header, unsupported format version, struct loop).
/// Every other broken rule is a warning: the row is kept as written, read with a default, or skipped, and the
/// warning says which. StructView, _Lists and README are generated or informational and are never read.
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
            return Result(null, new[] { new WorkbookIssue(WorkbookFormat.FileSheet, 0, $"Cannot open \"{path}\": {ex.Message}", true) }, SheetOrder);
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
            return Result(null, new[] { new WorkbookIssue(WorkbookFormat.FileSheet, 0, $"Not a readable .xlsx file: {ex.Message}", true) }, SheetOrder);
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
        if (meta is null || structData is null || variables is null || ioMapping is null) return Result(null, issues, SheetOrder);

        var builder = new Builder(issues);
        var workbookMeta = builder.ReadMeta(meta);
        var structs = builder.ReadStructs(structData);
        builder.UseStructs(structs);
        builder.ReadVariables(variables);
        var structSheets = workbook.Worksheets.Where(builder.ReadStructSheet).Select(sheet => sheet.Name).ToList();
        builder.ReadStructRowsInVariables();
        var physicalIOs = builder.ReadPhysicalIOs(ioMapping);
        builder.CheckAddressesUnique();

        var constants = builder.ReadConstants(workbook);
        var points = builder.ReadPoints(workbook, constants);

        var model = issues.Any(issue => issue.Blocking)
            ? null
            : new VariableWorkbook(workbookMeta, structs, builder.Variables.ToList(), physicalIOs)
            {
                FlowLinks = ReadFlowLinks(workbook),
                MissingFlowStepMembers = FlowRelationsFormat.MissingStepMembers(structs
                    .FirstOrDefault(s => string.Equals(s.Name, FlowRelationsFormat.FlowStructName, StringComparison.OrdinalIgnoreCase))
                    ?.Signals.Select(signal => signal.Name)),
                StructSheets = builder.StructSheets.ToList(),
                StructsWithoutSheet = builder.StructsWithoutSheet(structs),
                Points = points,
                Constants = constants,
                NoConstantsSheet = !HasConstantsSheet(workbook)
            };
        // Struct sheets are reported between Variables and IOMapping, in workbook order.
        var order = SheetOrder.Take(4).Concat(structSheets).Concat(SheetOrder.Skip(4)).Append(WorkbookFormat.PointsSheet).Append(WorkbookFormat.ConstantsSheet).ToList();
        return Result(model, issues, order);
    }

    /// <summary>
    /// FlowCode and Diagram of every Flows row (first row wins for a repeated code). The Flows sheet is checked by
    /// FlowRelationsReader, so nothing here is reported: a missing sheet or header simply gives no links.
    /// </summary>
    private static List<WorkbookFlowLink> ReadFlowLinks(XLWorkbook workbook)
    {
        var links = new List<WorkbookFlowLink>();
        if (!workbook.TryGetWorksheet(FlowRelationsFormat.FlowsSheet, out var sheet)) return links;
        if (!string.Equals(CellText(sheet.Cell(1, 1)), FlowRelationsFormat.FlowsHeaders[0], StringComparison.OrdinalIgnoreCase)) return links;
        var diagramColumn = FlowRelationsFormat.FlowsHeaders.ToList().IndexOf("Diagram") + 1;
        var hasDiagram = string.Equals(CellText(sheet.Cell(1, diagramColumn)), "Diagram", StringComparison.OrdinalIgnoreCase);
        var last = sheet.LastRowUsed()?.RowNumber() ?? 1;
        for (var row = 2; row <= last; row++)
        {
            var code = CellText(sheet.Cell(row, 1));
            if (code.Length == 0 || links.Any(link => string.Equals(link.Code, code, StringComparison.OrdinalIgnoreCase))) continue;
            var diagram = hasDiagram ? CellText(sheet.Cell(row, diagramColumn)) : string.Empty;
            links.Add(new WorkbookFlowLink(code, diagram.Length > 0 ? diagram : code, row));
        }
        return links;
    }

    private static VariableWorkbookReadResult Result(VariableWorkbook? model, IEnumerable<WorkbookIssue> issues, IReadOnlyList<string> sheetOrder) =>
        new(model, issues
            .OrderBy(issue => IndexOf(sheetOrder, issue.Sheet))
            .ThenBy(issue => issue.Row)
            .ToList());

    private static int IndexOf(IReadOnlyList<string> list, string value)
    {
        for (var i = 0; i < list.Count; i++) if (list[i] == value) return i;
        return -1;
    }

    /// <summary>The optional sheet (Points, Constants) is there, and is not the sheet of a struct of that name (A1 "Label").</summary>
    internal static bool HasOptionalSheet(XLWorkbook workbook, string name) => workbook.TryGetWorksheet(name, out var sheet)
        && !string.Equals(CellText(sheet.Cell(1, 1)), WorkbookFormat.StructSheetHeaders[0], StringComparison.OrdinalIgnoreCase);

    /// <summary>The Constants sheet is there with something on it; a blank one counts as none.</summary>
    internal static bool HasConstantsSheet(XLWorkbook workbook) =>
        workbook.TryGetWorksheet(WorkbookFormat.ConstantsSheet, out var sheet) && sheet.LastCellUsed() is not null;

    /// <summary>Whether the Constants sheet can hold this name.</summary>
    internal static bool IsConstantName(string name) => NamePattern.IsMatch(name) && NumberOf(name) is null;

    private static double? NumberOf(string text) =>
        double.TryParse(text.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var number) && double.IsFinite(number) ? number : null;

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
            issues.Add(new WorkbookIssue(WorkbookFormat.FileSheet, 0, $"Sheet \"{name}\" is missing.", true));
            return null;
        }

        var ok = true;
        for (var column = 1; column <= headers.Count; column++)
        {
            var found = CellText(sheet.Cell(1, column));
            if (!string.Equals(found, headers[column - 1], StringComparison.OrdinalIgnoreCase))
            {
                issues.Add(new WorkbookIssue(name, 1,
                    $"Column {ColumnLetter(column)} must be \"{headers[column - 1]}\" (found \"{found}\"). Do not rename, move or insert columns.", true));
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

    internal static string CellText(IXLCell cell)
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

        private void Warn(string sheet, int row, string message) => issues.Add(new WorkbookIssue(sheet, row, message));
        private void Block(string sheet, int row, string message) => issues.Add(new WorkbookIssue(sheet, row, message, true));

        // ---- Meta ------------------------------------------------------------------------------------

        public WorkbookMeta ReadMeta(List<SheetRow> rows)
        {
            const string sheet = WorkbookFormat.MetaSheet;
            var values = new Dictionary<string, (string Value, int Row)>(StringComparer.OrdinalIgnoreCase);
            foreach (var row in rows)
            {
                var key = row[0];
                if (key.Length == 0) { Warn(sheet, row.Number, "Key is empty; row skipped."); continue; }
                if (values.TryGetValue(key, out var first)) { Warn(sheet, row.Number, $"Key \"{key}\" is already set at row {first.Row}; row skipped."); continue; }
                values[key] = (row[1], row.Number);
            }

            string Get(string key) => values.TryGetValue(key, out var entry) ? entry.Value : string.Empty;
            int RowOf(string key) => values.TryGetValue(key, out var entry) ? entry.Row : 0;

            var version = Get("FormatVersion");
            if (version.Length == 0)
            {
                Warn(sheet, RowOf("FormatVersion"), $"FormatVersion is missing; read as {WorkbookFormat.FormatVersion}.");
                version = WorkbookFormat.FormatVersion;
            }
            else if (version.Split('.')[0] != WorkbookFormat.FormatVersion.Split('.')[0])
                Block(sheet, RowOf("FormatVersion"), $"FormatVersion {version} is not supported; this app reads {WorkbookFormat.FormatVersion}.");

            var platformText = Get("Platform");
            var platform = Canonical(WorkbookFormat.Platforms, platformText);
            if (platform is null)
                Warn(sheet, RowOf("Platform"), platformText.Length == 0
                    ? "Platform is missing."
                    : $"Platform \"{platformText}\" is not one of {string.Join(", ", WorkbookFormat.Platforms)}.");

            return new WorkbookMeta(version, Get("ProjectName"), platform ?? platformText, Get("UpdatedBy"), Get("UpdatedAt"));
        }

        // ---- StructData ------------------------------------------------------------------------------

        private sealed record RawSignal(string StructName, string Name, string DataType, string VarType, string Comment, int Row);

        public IReadOnlyList<WorkbookStruct> ReadStructs(List<SheetRow> rows)
        {
            const string sheet = WorkbookFormat.StructDataSheet;

            // Struct name (any casing) -> canonical spelling and its signals, in order of first appearance.
            var order = new List<string>();
            var byName = new Dictionary<string, List<RawSignal>>(StringComparer.OrdinalIgnoreCase);
            var signalRows = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);

            foreach (var row in rows)
            {
                // System structs are looked up by exact name, so take the canonical spelling.
                var structName = Canonical(WorkbookFormat.SystemStructNames, row[0]) ?? row[0];
                var signalName = row[1];
                if (structName.Length == 0) { Warn(sheet, row.Number, "StructName is empty; row skipped."); continue; }
                if (signalName.Length == 0) { Warn(sheet, row.Number, $"SignalName is empty (struct \"{structName}\"); row skipped."); continue; }
                if (Canonical(WorkbookFormat.PrimitiveTypes, structName) is not null)
                { Warn(sheet, row.Number, $"Struct name \"{structName}\" is a basic type name; row skipped."); continue; }

                var key = structName + "\u0001" + signalName;
                if (signalRows.TryGetValue(key, out var firstRow))
                { Warn(sheet, row.Number, $"\"{structName}.{signalName}\" is already defined at row {firstRow}; row skipped."); continue; }
                signalRows[key] = row.Number;

                if (!byName.TryGetValue(structName, out var list))
                {
                    list = new List<RawSignal>();
                    byName[structName] = list;
                    order.Add(structName);
                    if (structName.Contains('.') || (!NamePattern.IsMatch(structName) && Canonical(WorkbookFormat.SystemStructNames, structName) is null))
                        Warn(sheet, row.Number, $"Struct name \"{structName}\" should use only {NameRule}; kept as written.");
                }
                if (!NamePattern.IsMatch(signalName))
                    Warn(sheet, row.Number, $"Signal name \"{signalName}\" should use only {NameRule}; kept as written.");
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
                    if (dataType.Length == 0)
                    {
                        Warn(sheet, raw.Row, $"DataType of \"{name}.{raw.Name}\" is empty; read as Bool.");
                        dataType = "Bool";
                    }
                    var primitive = Canonical(WorkbookFormat.PrimitiveTypes, dataType);
                    var structType = primitive is null ? order.FirstOrDefault(n => string.Equals(n, dataType, StringComparison.OrdinalIgnoreCase)) : null;
                    if (primitive is null && structType is null)
                        Warn(sheet, raw.Row, $"DataType \"{dataType}\" is neither a basic type nor a struct in StructData; kept as written.");

                    var varType = Canonical(WorkbookFormat.VarTypes, raw.VarType);
                    if (varType is null)
                    {
                        Warn(sheet, raw.Row, raw.VarType.Length == 0
                            ? $"VarType of \"{name}.{raw.Name}\" is empty; read as Var."
                            : $"VarType \"{raw.VarType}\" is not one of {string.Join(", ", WorkbookFormat.VarTypes)}; read as Var.");
                        varType = "Var";
                    }
                    else if (varType == WorkbookFormat.AppVarType && structType is not null)
                    {
                        Warn(sheet, raw.Row, $"VarType {WorkbookFormat.AppVarType} is for basic-type signals; struct member \"{name}.{raw.Name}\" read as Var.");
                        varType = "Var";
                    }

                    signals.Add(new WorkbookStructSignal(raw.Name, primitive ?? structType ?? dataType, varType, raw.Comment, raw.Row));
                }
                structs.Add(new WorkbookStruct(name, signals));
            }

            CheckNesting(structs);
            return structs;
        }

        /// <summary>Loops block the file; everything else about nesting is a warning.</summary>
        private void CheckNesting(List<WorkbookStruct> structs)
        {
            const string sheet = WorkbookFormat.StructDataSheet;
            var byName = structs.ToDictionary(s => s.Name, StringComparer.OrdinalIgnoreCase);
            bool IsStruct(WorkbookStructSignal signal) => byName.ContainsKey(signal.DataType);
            bool IsSystem(string name) => Canonical(WorkbookFormat.SystemStructNames, name) is not null;

            foreach (var parent in structs)
            {
                foreach (var signal in parent.Signals.Where(IsStruct))
                {
                    if (string.Equals(signal.DataType, parent.Name, StringComparison.OrdinalIgnoreCase))
                        Block(sheet, signal.Row, $"\"{parent.Name}\" cannot contain itself (signal \"{signal.Name}\").");
                    else if (IsSystem(parent.Name))
                        Warn(sheet, signal.Row, $"\"{parent.Name}\" is a system struct and should not contain other structs.");
                    else if (IsSystem(signal.DataType))
                        Warn(sheet, signal.Row, $"\"{signal.DataType}\" is a system struct and should not be used inside \"{parent.Name}\".");
                }
            }

            // Loops: depth-first walk, a struct met again on the current path closes a loop.
            var done = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var path = new List<string>();
            var reportedLoopRows = new HashSet<int>();
            var hasLoop = false;
            void Visit(WorkbookStruct current)
            {
                path.Add(current.Name);
                foreach (var signal in current.Signals.Where(IsStruct))
                {
                    var child = byName[signal.DataType];
                    var index = path.FindIndex(name => string.Equals(name, child.Name, StringComparison.OrdinalIgnoreCase));
                    if (index >= 0)
                    {
                        hasLoop = true;
                        // A struct holding itself is already reported above.
                        if (index < path.Count - 1 && reportedLoopRows.Add(signal.Row))
                            Block(sheet, signal.Row, "Struct nesting loop: " + string.Join(" → ", path.Skip(index).Append(child.Name)) + ".");
                        continue;
                    }
                    if (!done.Contains(child.Name)) Visit(child);
                }
                path.RemoveAt(path.Count - 1);
                done.Add(current.Name);
            }
            foreach (var root in structs) if (!done.Contains(root.Name)) Visit(root);
            if (hasLoop) return;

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
                        Warn(sheet, signal.Row,
                            $"Nesting reaches {below.Levels + 1} levels ({parent.Name}.{signal.Name} → {string.Join(" → ", below.Chain)}); the limit is {StructLimits.MaxNestingDepth}, deeper members are not expanded.");
                }
            }
        }

        // ---- Variables and struct sheets ---------------------------------------------------------------

        private List<DeviceType> types = new();
        private Dictionary<string, DeviceType> typeByName = new(StringComparer.OrdinalIgnoreCase);
        private IReadOnlyDictionary<string, string> sheetNames = new Dictionary<string, string>();
        private readonly HashSet<string> claimedStructs = new(StringComparer.OrdinalIgnoreCase);
        // Label -> where it was first declared, across Variables and every struct sheet.
        private readonly Dictionary<string, (string Sheet, int Row)> labels = new(StringComparer.OrdinalIgnoreCase);
        private readonly List<WorkbookVariable> variables = new();
        // Struct-typed rows found in Variables; taken after the struct sheets, unless a struct sheet declares them.
        private readonly List<(SheetRow Row, DeviceType Type)> structRowsInVariables = new();

        public IReadOnlyList<WorkbookVariable> Variables => variables;

        private readonly List<WorkbookStructSheet> structSheets = new();
        public IReadOnlyList<WorkbookStructSheet> StructSheets => structSheets;

        /// <summary>
        /// Structs without a sheet that can be a variable type: not nested in another struct, or nested but used by a
        /// Variables row. Call after the struct sheets and Variables were read.
        /// </summary>
        public IReadOnlyList<string> StructsWithoutSheet(IReadOnlyList<WorkbookStruct> structs)
        {
            var nested = new HashSet<string>(structs.SelectMany(s => s.Signals).Select(signal => signal.DataType), StringComparer.OrdinalIgnoreCase);
            var usedInVariables = new HashSet<string>(structRowsInVariables.Select(entry => entry.Type.Name), StringComparer.OrdinalIgnoreCase);
            return structs
                .Where(s => !claimedStructs.Contains(s.Name) && (!nested.Contains(s.Name) || usedInVariables.Contains(s.Name)))
                .Select(s => s.Name)
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
        }

        public void UseStructs(IReadOnlyList<WorkbookStruct> structs)
        {
            types = WorkbookStructTypes.ToDeviceTypes(structs);
            typeByName = types.ToDictionary(t => t.Name, StringComparer.OrdinalIgnoreCase);
            sheetNames = WorkbookFormat.StructSheetNames(structs.Select(s => s.Name));
        }

        private string SheetOf(string structName) => sheetNames.TryGetValue(structName, out var name) ? name : structName;

        /// <summary>Checks a label shared by every sheet; false when the row must be skipped.</summary>
        private bool ClaimLabel(string sheet, int row, string label, string skipped)
        {
            if (labels.TryGetValue(label, out var first))
            {
                Warn(sheet, row, $"Label \"{label}\" is already used at {first.Sheet} row {first.Row}; {skipped}.");
                return false;
            }
            labels[label] = (sheet, row);
            if (!NamePattern.IsMatch(label)) Warn(sheet, row, $"Label \"{label}\" should use only {NameRule}; kept as written.");
            if (typeByName.ContainsKey(label)) Warn(sheet, row, $"Label \"{label}\" is also the name of a struct.");
            return true;
        }

        /// <summary>The Variables sheet: basic-type variables, one row each.</summary>
        public void ReadVariables(List<SheetRow> rows)
        {
            const string sheet = WorkbookFormat.VariablesSheet;
            foreach (var row in rows)
            {
                var label = row[0];
                var dataType = row[1];
                var address = row[2];
                if (label.Length == 0) { Warn(sheet, row.Number, "Label is empty; row skipped."); continue; }
                if (label.Contains('.'))
                {
                    Warn(sheet, row.Number, $"\"{label}\" has a dot: struct signals are columns on the struct's own sheet, not rows here; row skipped.");
                    continue;
                }

                if (dataType.Length == 0)
                {
                    Warn(sheet, row.Number, $"DataType of \"{label}\" is empty; read as Bool.");
                    dataType = "Bool";
                }
                if (typeByName.TryGetValue(dataType, out var structType))
                {
                    structRowsInVariables.Add((row, structType));
                    continue;
                }

                if (!ClaimLabel(sheet, row.Number, label, "row skipped")) continue;
                var primitive = Canonical(WorkbookFormat.PrimitiveTypes, dataType);
                if (primitive is null)
                    Warn(sheet, row.Number, $"DataType \"{dataType}\" is neither a basic type nor a struct in StructData; kept as written.");
                variables.Add(new WorkbookVariable(label, primitive ?? dataType, false, address, row[3], new Dictionary<string, string>(), row.Number));
                if (address.Length > 0) addresses.Add((address, sheet, row.Number));
            }
        }

        /// <summary>
        /// Reads <paramref name="sheet"/> if it is a struct sheet: named after a StructData struct, or any other
        /// sheet whose A1 is "Label" (a type StructData lacks, kept as written). Returns false for other sheets.
        /// </summary>
        public bool ReadStructSheet(IXLWorksheet sheet)
        {
            var name = sheet.Name;
            // These became fixed sheets later: a struct of that name in an older file still has its variables there.
            var olderStruct = (string.Equals(name, WorkbookFormat.PointsSheet, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(name, WorkbookFormat.ConstantsSheet, StringComparison.OrdinalIgnoreCase))
                && string.Equals(CellText(sheet.Cell(1, 1)), WorkbookFormat.StructSheetHeaders[0], StringComparison.OrdinalIgnoreCase);
            if (!olderStruct && WorkbookFormat.ReservedSheetNames.Contains(name, StringComparer.OrdinalIgnoreCase)) return false;

            var type = typeByName.TryGetValue(name, out var exact) ? exact
                : sheetNames.Where(pair => string.Equals(pair.Value, name, StringComparison.OrdinalIgnoreCase))
                    .Select(pair => typeByName[pair.Key]).FirstOrDefault();
            if (type is null)
            {
                if (!string.Equals(CellText(sheet.Cell(1, 1)), WorkbookFormat.StructSheetHeaders[0], StringComparison.OrdinalIgnoreCase)) return false;
                Warn(name, 0, $"\"{name}\" is not a struct in StructData; its variables are kept with type \"{name}\" and the signal columns as listed.");
            }
            else if (!claimedStructs.Add(type.Name))
            {
                Warn(name, 0, $"Struct \"{type.Name}\" already has its own sheet; this sheet is skipped.");
                return true;
            }
            var typeName = type?.Name ?? name;

            var headersOk = true;
            for (var column = 1; column <= WorkbookFormat.StructSheetHeaders.Count; column++)
            {
                var found = CellText(sheet.Cell(1, column));
                if (string.Equals(found, WorkbookFormat.StructSheetHeaders[column - 1], StringComparison.OrdinalIgnoreCase)) continue;
                Block(name, 1, $"Column {ColumnLetter(column)} must be \"{WorkbookFormat.StructSheetHeaders[column - 1]}\" (found \"{found}\"); signal columns start at C.");
                headersOk = false;
            }
            if (!headersOk) return true;

            var leaves = type is null ? new List<string>() : StructNesting.FlattenLeaves(type, types).Select(leaf => leaf.Path).ToList();
            var containers = type is null ? new List<string>() : StructNesting.ContainerPaths(type, types).ToList();
            // App-only cells hold app values (e.g. Alarm.Device = CY01), not addresses: they may repeat.
            var appOnly = type is null ? new HashSet<string>() : StructNesting.AppOnlyLeafPaths(type, types);
            var lastRow = sheet.LastRowUsed()?.RowNumber() ?? 1;
            var lastColumn = sheet.LastColumnUsed()?.ColumnNumber() ?? 2;

            // Signal columns: (column number, path, whether the struct has that leaf).
            var columns = new List<(int Number, string Path, bool Leaf)>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for (var column = WorkbookFormat.StructSheetHeaders.Count + 1; column <= lastColumn; column++)
            {
                var header = CellText(sheet.Cell(1, column));
                var letter = XLHelper.GetColumnLetterFromNumber(column);
                if (header.Length == 0)
                {
                    var hasData = Enumerable.Range(2, Math.Max(0, lastRow - 1)).Any(row => CellText(sheet.Cell(row, column)).Length > 0);
                    if (hasData) Warn(name, 1, $"Column {letter} has no header; ignored.");
                    continue;
                }

                var path = header;
                var leaf = false;
                if (type is not null)
                {
                    if (leaves.FirstOrDefault(p => string.Equals(p, header, StringComparison.OrdinalIgnoreCase)) is { } known)
                    {
                        path = known;
                        leaf = true;
                    }
                    else if (containers.Any(p => string.Equals(p, header, StringComparison.OrdinalIgnoreCase)))
                    {
                        Warn(name, 1, $"Column \"{header}\" is a struct member, not a signal; column {letter} ignored (its signals have their own columns).");
                        continue;
                    }
                    else
                    {
                        Warn(name, 1, $"Column \"{header}\" is not a signal of struct \"{typeName}\"; kept as written.");
                    }
                }
                if (!seen.Add(path))
                {
                    Warn(name, 1, $"Column \"{header}\" appears twice; column {letter} ignored.");
                    continue;
                }
                columns.Add((column, path, leaf));
            }
            structSheets.Add(new WorkbookStructSheet(typeName, name, leaves.Where(leaf => !columns.Any(c => c.Leaf && c.Path == leaf)).ToList()));

            for (var row = 2; row <= lastRow; row++)
            {
                var label = CellText(sheet.Cell(row, 1));
                var comment = CellText(sheet.Cell(row, 2));
                var values = columns.Select(column => CellText(sheet.Cell(row, column.Number))).ToList();
                if (label.Length == 0)
                {
                    if (comment.Length > 0 || values.Any(value => value.Length > 0)) Warn(name, row, "Label is empty; row skipped.");
                    continue;
                }
                if (!ClaimLabel(name, row, label, "row skipped")) continue;

                // The file is the source of truth: a signal without a column or a value has no address.
                var signalAddresses = new Dictionary<string, string>();
                foreach (var leaf in leaves) signalAddresses[leaf] = string.Empty;
                for (var i = 0; i < columns.Count; i++)
                {
                    var value = values[i];
                    // A path the struct lacks only matters when it carries an address; for an unknown type every column counts.
                    if (columns[i].Leaf || type is null || value.Length > 0) signalAddresses[columns[i].Path] = value;
                    if (value.Length > 0 && !appOnly.Contains(columns[i].Path)) addresses.Add((value, name, row));
                }
                variables.Add(new WorkbookVariable(label, typeName, true, string.Empty, comment, signalAddresses, row));
            }
            return true;
        }

        /// <summary>Struct-typed rows of Variables: kept (without addresses) only when no struct sheet declares them.</summary>
        public void ReadStructRowsInVariables()
        {
            const string sheet = WorkbookFormat.VariablesSheet;
            foreach (var (row, type) in structRowsInVariables)
            {
                var label = row[0];
                if (labels.TryGetValue(label, out var first))
                {
                    Warn(sheet, row.Number, $"\"{label}\" is a {type.Name} variable and is already declared at {first.Sheet} row {first.Row}; row skipped.");
                    continue;
                }
                Warn(sheet, row.Number, $"\"{label}\" is a {type.Name} variable: struct variables go on sheet \"{SheetOf(type.Name)}\". Read with no signal addresses"
                                        + (row[2].Length > 0 ? $"; Address \"{row[2]}\" is ignored." : "."));
                ClaimLabel(sheet, row.Number, label, "row skipped");
                var signalAddresses = StructNesting.FlattenLeaves(type, types).ToDictionary(leaf => leaf.Path, _ => string.Empty);
                variables.Add(new WorkbookVariable(label, type.Name, true, string.Empty, row[3], signalAddresses, row.Number));
            }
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
                if (tag.Length == 0) { Warn(sheet, row.Number, "DeviceTag is empty; row skipped."); continue; }
                if (tags.TryGetValue(tag, out var firstRow)) { Warn(sheet, row.Number, $"DeviceTag \"{tag}\" is already used at row {firstRow}; row skipped."); continue; }
                tags[tag] = row.Number;

                if (plcAddress.Length == 0) Warn(sheet, row.Number, $"PLCAddress of \"{tag}\" is empty.");
                var direction = Canonical(WorkbookFormat.Directions, directionText);
                if (direction is null)
                    Warn(sheet, row.Number, $"Direction \"{directionText}\" should be Input or Output; kept as written.");

                if (plcAddress.Length > 0) addresses.Add((plcAddress, sheet, row.Number));
                result.Add(new WorkbookPhysicalIO(tag, plcAddress, direction ?? directionText, row[3], row.Number));
            }
            return result;
        }

        // ---- Constants, Points (optional) ------------------------------------------------------------

        /// <summary>Rows of an optional sheet, or null. A wrong header is only a warning: these sheets never stop the read.</summary>
        private List<SheetRow>? LoadOptionalSheet(XLWorkbook workbook, string sheet, IReadOnlyList<string> headers)
        {
            if (!HasOptionalSheet(workbook, sheet)) return null;
            var problems = new List<WorkbookIssue>();
            var rows = LoadSheet(workbook, sheet, headers, problems);
            foreach (var problem in problems) Warn(sheet, problem.Row, problem.Message + " The sheet is ignored.");
            return rows;
        }

        /// <summary>Constants named in the flows. The generated code keeps their names, so nothing here stops the read.</summary>
        public IReadOnlyList<WorkbookConstant> ReadConstants(XLWorkbook workbook)
        {
            const string sheet = WorkbookFormat.ConstantsSheet;
            var result = new List<WorkbookConstant>();
            foreach (var row in LoadOptionalSheet(workbook, sheet, WorkbookFormat.ConstantsHeaders) ?? new List<SheetRow>())
            {
                var name = row[0];
                if (name.Length == 0) { Warn(sheet, row.Number, "Name is empty; row skipped."); continue; }
                if (!IsConstantName(name))
                { Warn(sheet, row.Number, $"Name \"{name}\" must use only {NameRule} and must not be a number; row skipped."); continue; }
                if (result.FirstOrDefault(c => string.Equals(c.Name, name, StringComparison.OrdinalIgnoreCase)) is { } first)
                { Warn(sheet, row.Number, $"Constant \"{name}\" is already set at row {first.Row}; row skipped."); continue; }
                if (labels.TryGetValue(name, out var label))
                { Warn(sheet, row.Number, $"\"{name}\" is already a variable at {label.Sheet} row {label.Row}; row skipped."); continue; }

                var number = NumberOf(row[1]);
                if (number is null)
                    Warn(sheet, row.Number, $"Value \"{row[1]}\" of \"{name}\" is not a number; the name is known but the screens cannot use its value.");
                result.Add(new WorkbookConstant(name, number?.ToString(CultureInfo.InvariantCulture) ?? row[1], row[2], row.Number));
            }
            return result;
        }

        /// <summary>Points of servo axes. The sheet is optional and only for display, so nothing in it stops the read.</summary>
        public IReadOnlyList<WorkbookPoint> ReadPoints(XLWorkbook workbook, IReadOnlyList<WorkbookConstant> constants)
        {
            const string sheet = WorkbookFormat.PointsSheet;
            var result = new List<WorkbookPoint>();
            var firstRows = new Dictionary<(string Variable, int PointNo), int>();
            foreach (var row in LoadOptionalSheet(workbook, sheet, WorkbookFormat.PointsHeaders) ?? new List<SheetRow>())
            {
                if (row[0].Length == 0) { Warn(sheet, row.Number, "Variable is empty; row skipped."); continue; }
                // A constant can stand for the number, so it is not written twice.
                var constant = constants.FirstOrDefault(c => string.Equals(c.Name, row[1], StringComparison.OrdinalIgnoreCase));
                if (!int.TryParse(constant?.Value ?? row[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out var pointNo))
                { Warn(sheet, row.Number, $"PointNo \"{row[1]}\" is not a whole number or a constant with one; row skipped."); continue; }

                var variable = variables.FirstOrDefault(v => string.Equals(v.Label, row[0], StringComparison.OrdinalIgnoreCase));
                if (variable is not { IsStruct: true })
                    Warn(sheet, row.Number, $"\"{row[0]}\" is not a struct variable of this workbook; kept as written.");
                var label = variable?.Label ?? row[0];
                var key = (label.ToUpperInvariant(), pointNo);
                if (firstRows.TryGetValue(key, out var first))
                { Warn(sheet, row.Number, $"Point {pointNo} of \"{label}\" is already set at row {first}; row skipped."); continue; }
                firstRows[key] = row.Number;

                var position = NumberOf(row[3]);
                if (position is null && row[3].Length > 0) Warn(sheet, row.Number, $"Position \"{row[3]}\" is not a number; read as empty.");
                result.Add(new WorkbookPoint(label, pointNo, row[2], position, row[4], row.Number, constant?.Name));
            }
            return result;
        }

        // ---- Whole workbook --------------------------------------------------------------------------

        /// <summary>A PLC address should be used once across Variables and IOMapping together.</summary>
        public void CheckAddressesUnique()
        {
            foreach (var (address, sheet, row) in addresses)
            {
                var key = address.ToUpperInvariant();
                if (addressOwners.TryGetValue(key, out var owner))
                    Warn(sheet, row, $"Address \"{address}\" is already used at {owner.Sheet} row {owner.Row}.");
                else
                    addressOwners[key] = (sheet, row);
            }
        }
    }
}
