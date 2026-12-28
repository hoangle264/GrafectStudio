using System.Collections.Generic;
using System.Linq;
using GrafcetStudio.Domain.Models;

namespace GrafcetStudio.App.Workbook;

// Shared model of the variable workbook (docs/DESIGN_EXCEL_SOURCE_OF_TRUTH.md): what the reader produces,
// what the diff compares against the project and what the exporter writes. Strings match the web side
// ("Input"/"Output"/"Var", primitive type names) so the model serializes straight to the web UI.

/// <summary>Everything one workbook holds. Produced unless a blocking issue made the file unreadable.</summary>
public sealed record VariableWorkbook(
    WorkbookMeta Meta,
    IReadOnlyList<WorkbookStruct> Structs,
    IReadOnlyList<WorkbookVariable> Variables,
    IReadOnlyList<WorkbookPhysicalIO> PhysicalIOs)
{
    /// <summary>
    /// Which diagram each flow variable drives, from the Flows sheet (empty when the sheet is missing).
    /// Code generation takes a diagram's step addresses from this variable (docs/DESIGN_FLOW_STRUCT.md).
    /// Read only; the exporter copies the Flows sheet as it is.
    /// </summary>
    public IReadOnlyList<WorkbookFlowLink> FlowLinks { get; init; } = System.Array.Empty<WorkbookFlowLink>();

    /// <summary>
    /// Step members (ActiveWord, CompleteWord, StepNo) that the declared struct Flow lacks; the Sync dialog offers to add
    /// them to the file. Empty when struct Flow has them all or is not declared.
    /// </summary>
    public IReadOnlyList<string> MissingFlowStepMembers { get; init; } = System.Array.Empty<string>();

    /// <summary>Every sheet read as a struct sheet, in workbook order.</summary>
    public IReadOnlyList<WorkbookStructSheet> StructSheets { get; init; } = System.Array.Empty<WorkbookStructSheet>();

    /// <summary>
    /// StructData structs that can be a variable type but have no sheet yet, in StructData order: structs no other
    /// struct nests, plus nested ones that a Variables row uses as its type. The Sync dialog offers to add their sheets.
    /// </summary>
    public IReadOnlyList<string> StructsWithoutSheet { get; init; } = System.Array.Empty<string>();

    /// <summary>Points of servo axes, from the optional Points sheet (docs/DESIGN_MONITOR_SCREEN.md). Only the monitoring screens use them.</summary>
    public IReadOnlyList<WorkbookPoint> Points { get; init; } = System.Array.Empty<WorkbookPoint>();

    /// <summary>Rows of the optional Constants sheet.</summary>
    public IReadOnlyList<WorkbookConstant> Constants { get; init; } = new List<WorkbookConstant>();

    /// <summary>The file has no Constants sheet yet; the Sync dialog offers to add it.</summary>
    public bool NoConstantsSheet { get; init; }
}

/// <summary>A constant named in the flows instead of its number. The generated code keeps the name; the value is for the app's own screens.</summary>
/// <param name="Value">As written in the sheet; a number in invariant form when it is one.</param>
public sealed record WorkbookConstant(string Name, string Value, string Comment, int Row);

/// <summary>A Points row: where point <paramref name="PointNo"/> of servo variable <paramref name="Variable"/> lies.</summary>
/// <param name="Position">Null when the cell is empty or not a number: the point then only has a name.</param>
/// <param name="Unit">As written: "mm" for a linear axis, "deg" for a rotary one.</param>
public sealed record WorkbookPoint(string Variable, int PointNo, string Name, double? Position, string Unit, int Row, string? Constant = null);

/// <summary>A struct sheet as read.</summary>
/// <param name="Struct">The StructData struct, or the sheet name for a type StructData lacks.</param>
/// <param name="MissingColumns">Leaf paths of the struct that have no column on the sheet (the Sync dialog offers to add them).</param>
public sealed record WorkbookStructSheet(string Struct, string Sheet, IReadOnlyList<string> MissingColumns);

/// <summary>A Flows row: the flow variable <paramref name="Code"/> drives the diagram named <paramref name="Diagram"/>.</summary>
/// <param name="Diagram">The Diagram cell, or the code itself when that cell is blank or the column is missing.</param>
public sealed record WorkbookFlowLink(string Code, string Diagram, int Row);

public sealed record WorkbookMeta(
    string FormatVersion,
    string ProjectName,
    string Platform,
    string UpdatedBy,
    string UpdatedAt);

/// <summary>A Struct Data type: the StructData rows sharing one StructName, in sheet order.</summary>
public sealed record WorkbookStruct(string Name, IReadOnlyList<WorkbookStructSignal> Signals);

/// <param name="DataType">A primitive type name or the name of another struct, spelled as declared.</param>
/// <param name="VarType">"Input", "Output", "Var" or "App" (<see cref="WorkbookFormat.AppVarType"/>).</param>
/// <param name="Row">StructData row the signal came from.</param>
public sealed record WorkbookStructSignal(string Name, string DataType, string VarType, string Comment, int Row);

/// <summary>A global variable. A device is a variable whose data type is a struct.</summary>
/// <param name="Address">Empty for a struct variable; its addresses are in <paramref name="SignalAddresses"/>.</param>
/// <param name="SignalAddresses">
/// Struct variables only: every leaf path of the struct ("Cyl.Valve.CoilA"), relative to the variable,
/// mapped to its address. Leaves without a row in the sheet map to an empty address. Same keys as
/// ProjectVariable.signalAddresses in the app.
/// </param>
/// <param name="Row">Variables row of the variable itself.</param>
public sealed record WorkbookVariable(
    string Label,
    string DataType,
    bool IsStruct,
    string Address,
    string Comment,
    IReadOnlyDictionary<string, string> SignalAddresses,
    int Row);

/// <summary>A physical IO point. Which variable it drives is decided in the app, not in the workbook.</summary>
/// <param name="Direction">"Input" or "Output".</param>
public sealed record WorkbookPhysicalIO(string DeviceTag, string PlcAddress, string Direction, string Description, int Row);

/// <summary>A problem found while reading, tied to a sheet and row (0 when it concerns the whole sheet or file).</summary>
/// <param name="Blocking">
/// True when the file cannot be read at all (missing sheet or header, unsupported format, struct loop).
/// Otherwise it is a warning: the message says how the row was read, and the model is still produced.
/// </param>
public sealed record WorkbookIssue(string Sheet, int Row, string Message, bool Blocking = false)
{
    public override string ToString() => Row > 0 ? $"{Sheet} row {Row}: {Message}" : $"{Sheet}: {Message}";
}

/// <summary>Result of reading a workbook: the model plus warnings, or no model when an issue is blocking.</summary>
public sealed record VariableWorkbookReadResult(VariableWorkbook? Workbook, IReadOnlyList<WorkbookIssue> Issues)
{
    public bool Ok => Workbook is not null;
}

/// <summary>Sheet names, headers and fixed values of format version 2.</summary>
/// <remarks>
/// Version 2: struct variables are not in Variables. Each struct used as a variable type has its own sheet
/// (named after the struct, see <see cref="StructSheetNames"/>): one row per variable, columns Label, Comment,
/// then one column per leaf path ("Valve.CoilA") holding its address.
/// </remarks>
public static class WorkbookFormat
{
    public const string FormatVersion = "2.0";

    public const string ReadmeSheet = "README";
    public const string MetaSheet = "Meta";
    public const string StructDataSheet = "StructData";
    public const string StructViewSheet = "StructView";
    public const string VariablesSheet = "Variables";
    public const string IOMappingSheet = "IOMapping";
    public const string ListsSheet = "_Lists";
    public const string PointsSheet = "Points";
    public const string ConstantsSheet = "Constants";
    public const string FileSheet = "File";

    public static readonly IReadOnlyList<string> MetaHeaders = new[] { "Key", "Value", "Comment" };
    public static readonly IReadOnlyList<string> StructDataHeaders = new[] { "StructName", "SignalName", "DataType", "VarType", "Comment" };
    public static readonly IReadOnlyList<string> VariablesHeaders = new[] { "Label", "DataType", "Address", "Comment" };
    public static readonly IReadOnlyList<string> IOMappingHeaders = new[] { "DeviceTag", "PLCAddress", "Direction", "Description" };
    public static readonly IReadOnlyList<string> PointsHeaders = new[] { "Variable", "PointNo", "Name", "Position", "Unit" };
    public static readonly IReadOnlyList<string> ConstantsHeaders = new[] { "Name", "Value", "Comment" };
    /// <summary>First columns of a struct sheet; leaf path columns follow.</summary>
    public static readonly IReadOnlyList<string> StructSheetHeaders = new[] { "Label", "Comment" };

    /// <summary>Sheets that are never a struct sheet (FileSheet included so issues about the file never clash).</summary>
    public static readonly IReadOnlyList<string> ReservedSheetNames = new[]
    {
        ReadmeSheet, MetaSheet, StructDataSheet, StructViewSheet, VariablesSheet, IOMappingSheet, ListsSheet, FileSheet,
        // Flow relations (FlowRelationsFormat): read by FlowRelationsReader, never a struct sheet.
        "Flows", "Relations", "Cases", PointsSheet, ConstantsSheet
    };

    public const int MaxSheetNameLength = 31;

    /// <summary>
    /// Sheet name of each struct, assigned in the given order: the struct name with characters Excel forbids
    /// replaced by '_', cut to 31 characters; a name already taken (Excel ignores case) or reserved gets "~2", "~3"...
    /// The writer and the reader both call this with the StructData order, so they agree.
    /// </summary>
    public static IReadOnlyDictionary<string, string> StructSheetNames(IEnumerable<string> structNames)
    {
        var result = new Dictionary<string, string>(System.StringComparer.OrdinalIgnoreCase);
        var taken = new HashSet<string>(ReservedSheetNames, System.StringComparer.OrdinalIgnoreCase);
        foreach (var name in structNames)
        {
            if (result.ContainsKey(name)) continue;
            var baseName = new string(name.Select(c => @":\/?*[]".IndexOf(c) >= 0 ? '_' : c).ToArray()).Trim('\'');
            if (baseName.Length == 0) baseName = "Struct";
            if (baseName.Length > MaxSheetNameLength) baseName = baseName[..MaxSheetNameLength];
            var candidate = baseName;
            for (var n = 2; taken.Contains(candidate); n++)
            {
                var suffix = "~" + n;
                candidate = (baseName.Length + suffix.Length > MaxSheetNameLength ? baseName[..(MaxSheetNameLength - suffix.Length)] : baseName) + suffix;
            }
            taken.Add(candidate);
            result[name] = candidate;
        }
        return result;
    }

    public static readonly IReadOnlyList<string> Platforms = new[] { "Keyence", "Siemens", "TwinCAT" };

    /// <summary>Same list and spelling as GrafcetStudioStructNesting.PRIMITIVE_TYPES on the web side.</summary>
    public static readonly IReadOnlyList<string> PrimitiveTypes = new[]
    {
        "Bool", "Int", "DInt", "UInt", "UDInt", "Real", "LReal", "Word", "DWord", "Byte", "String", "Time"
    };

    /// <summary>
    /// VarType of an app-only member (e.g. Alarm.Device): its cells hold a value the app reads, not a PLC address,
    /// and it is never declared on the PLC. In the project it is a Var with <see cref="DeviceSignal.AppOnly"/>.
    /// </summary>
    public const string AppVarType = "App";

    public static readonly IReadOnlyList<string> VarTypes = new[] { "Input", "Output", "Var", AppVarType };
    public static readonly IReadOnlyList<string> Directions = new[] { "Input", "Output" };

    /// <summary>Codegen looks these up by exact name, so they never nest or get nested (GrafcetStudioStructNesting.SYSTEM_STRUCT_NAMES).</summary>
    public static readonly IReadOnlyList<string> SystemStructNames = new[] { "Unit Station", "MacroPort", "SystemControl" };
}

/// <summary>StructData as app device types, so StructNesting can walk it the same way the app does.</summary>
internal static class WorkbookStructTypes
{
    public static List<DeviceType> ToDeviceTypes(IEnumerable<WorkbookStruct> structs) =>
        structs.Select(s => new DeviceType
        {
            Id = s.Name,
            Name = s.Name,
            Signals = s.Signals.Select(signal => new DeviceSignal
            {
                Id = signal.Name, Name = signal.Name, DataType = signal.DataType, Comment = signal.Comment,
                AppOnly = string.Equals(signal.VarType, WorkbookFormat.AppVarType, StringComparison.OrdinalIgnoreCase)
            }).ToList()
        }).ToList();
}
