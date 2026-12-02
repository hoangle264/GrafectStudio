using System.Collections.Generic;

namespace GrafcetStudio.App.Workbook;

// Shared model of the variable workbook (docs/DESIGN_EXCEL_SOURCE_OF_TRUTH.md): what the reader produces,
// what the diff compares against the project and what the exporter writes. Strings match the web side
// ("Input"/"Output"/"Var", primitive type names) so the model serializes straight to the web UI.

/// <summary>Everything one workbook holds. Only produced when the file passed every check.</summary>
public sealed record VariableWorkbook(
    WorkbookMeta Meta,
    IReadOnlyList<WorkbookStruct> Structs,
    IReadOnlyList<WorkbookVariable> Variables,
    IReadOnlyList<WorkbookPhysicalIO> PhysicalIOs);

public sealed record WorkbookMeta(
    string FormatVersion,
    string ProjectName,
    string Platform,
    string UpdatedBy,
    string UpdatedAt);

/// <summary>A Struct Data type: the StructData rows sharing one StructName, in sheet order.</summary>
public sealed record WorkbookStruct(string Name, IReadOnlyList<WorkbookStructSignal> Signals);

/// <param name="DataType">A primitive type name or the name of another struct, spelled as declared.</param>
/// <param name="VarType">"Input", "Output" or "Var".</param>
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
public sealed record WorkbookIssue(string Sheet, int Row, string Message)
{
    public override string ToString() => Row > 0 ? $"{Sheet} row {Row}: {Message}" : $"{Sheet}: {Message}";
}

/// <summary>Result of reading a workbook: either the model, or the issues that stopped it (nothing is half-read).</summary>
public sealed record VariableWorkbookReadResult(VariableWorkbook? Workbook, IReadOnlyList<WorkbookIssue> Issues)
{
    public bool Ok => Workbook is not null;
}

/// <summary>Sheet names, headers and fixed values of format version 1.</summary>
public static class WorkbookFormat
{
    public const string FormatVersion = "1.0";

    public const string MetaSheet = "Meta";
    public const string StructDataSheet = "StructData";
    public const string StructViewSheet = "StructView";
    public const string VariablesSheet = "Variables";
    public const string IOMappingSheet = "IOMapping";
    public const string ListsSheet = "_Lists";
    public const string FileSheet = "File";

    public static readonly IReadOnlyList<string> MetaHeaders = new[] { "Key", "Value", "Comment" };
    public static readonly IReadOnlyList<string> StructDataHeaders = new[] { "StructName", "SignalName", "DataType", "VarType", "Comment" };
    public static readonly IReadOnlyList<string> VariablesHeaders = new[] { "Label", "DataType", "Address", "Comment" };
    public static readonly IReadOnlyList<string> IOMappingHeaders = new[] { "DeviceTag", "PLCAddress", "Direction", "Description" };

    public static readonly IReadOnlyList<string> Platforms = new[] { "Keyence", "Siemens", "TwinCAT" };

    /// <summary>Same list and spelling as GrafcetStudioStructNesting.PRIMITIVE_TYPES on the web side.</summary>
    public static readonly IReadOnlyList<string> PrimitiveTypes = new[]
    {
        "Bool", "Int", "DInt", "UInt", "UDInt", "Real", "LReal", "Word", "DWord", "Byte", "String", "Time"
    };

    public static readonly IReadOnlyList<string> VarTypes = new[] { "Input", "Output", "Var" };
    public static readonly IReadOnlyList<string> Directions = new[] { "Input", "Output" };

    /// <summary>Codegen looks these up by exact name, so they never nest or get nested (GrafcetStudioStructNesting.SYSTEM_STRUCT_NAMES).</summary>
    public static readonly IReadOnlyList<string> SystemStructNames = new[] { "Unit Station", "MacroPort", "SystemControl" };
}
