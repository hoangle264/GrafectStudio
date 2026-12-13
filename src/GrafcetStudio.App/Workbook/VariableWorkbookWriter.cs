using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using ClosedXML.Excel;
using GrafcetStudio.Domain.Models;

namespace GrafcetStudio.App.Workbook;

/// <summary>
/// Writes a variable workbook from scratch (format 2): README, Meta, StructData, StructView, Variables (basic-type
/// variables), one sheet per struct used as a variable type (one row per variable, one column per signal), IOMapping
/// and the hidden _Lists sheet, with drop-downs and the red marks for duplicates and unknown types.
/// What the reader warns about is still written, so nothing in the project is lost on the way out.
/// </summary>
public static partial class VariableWorkbookWriter
{
    private const int LastRow = 3000;
    private static readonly XLColor HeaderFill = XLColor.FromHtml("#1F4E78");
    private static readonly XLColor KeyFill = XLColor.FromHtml("#FFF2CC");
    private static readonly XLColor ErrorFill = XLColor.FromHtml("#F8CBAD");
    private static readonly XLColor StructRowFill = XLColor.FromHtml("#E4DFEC");
    private static readonly XLColor BandFill = XLColor.FromHtml("#EDF3FA");
    private static readonly XLColor TreeRootFill = XLColor.FromHtml("#2E75B6");
    private static readonly XLColor StructTabColor = XLColor.FromHtml("#7030A0");
    // Excel's limit is 8192; past this the cross-sheet duplicate marks fall back to the sheet itself.
    private const int MaxFormulaLength = 7500;

    private static readonly string[] Readme =
    {
        "#GrafcetStudio - File biến dùng chung (nguồn dữ liệu gốc)",
        "Cấu trúc bám theo dữ liệu trong app: Struct Data, bảng biến (Global Variables), IO Mapping.",
        "",
        "*Cách dùng",
        "- Dòng 1 mỗi sheet là tiêu đề: không gộp ô. Ở Meta, StructData, Variables, IOMapping không đổi tên, không chèn cột.",
        "- Cột tiêu đề tô vàng là cột khoá: không được trùng (ô trùng tự tô đỏ).",
        "- Ô tô đỏ = sai (trùng khoá, trùng địa chỉ, sai kiểu).",
        "- Sửa xong thì lưu file, rồi trong app chọn Sync from Excel để xem thay đổi trước khi áp dụng.",
        "",
        "*Các sheet",
        "Meta - Phiên bản định dạng, tên project, hãng PLC.",
        "StructData - Định nghĩa Struct Data (giống hộp thoại Struct Data trong app). Mỗi dòng là 1 signal.",
        "   DataType: kiểu cơ bản (Bool, Int...) hoặc tên struct khác để lồng (tối đa 3 cấp).",
        "   VarType: Input / Output / Var, hoặc App = giá trị chỉ app dùng (vd Alarm.Device), không khai báo lên PLC.",
        "StructView - Cây struct và danh sách sheet struct, để XEM. Không sửa ở đây; app sinh lại khi xuất.",
        "Variables - Biến kiểu cơ bản (Bool, Int, DInt...): mỗi biến 1 dòng, điền Address.",
        "Sheet mang tên struct (vd Cylinder, Unit Station) - Các biến có kiểu là struct đó (thiết bị, unit...).",
        "   Mỗi biến 1 dòng: Label, Comment, rồi mỗi signal 1 cột, ô là địa chỉ của signal đó.",
        "   Tiêu đề cột là đường dẫn signal, struct lồng thì có dấu chấm (vd Valve.CoilA). Rê chuột vào tiêu đề để xem kiểu.",
        "   Cột signal đổi thứ tự được; app nhận theo tên tiêu đề. Ô trống = chưa có địa chỉ.",
        "   Thêm signal vào StructData, hoặc thêm struct mới dùng làm kiểu biến: lưu file, đóng Excel, rồi trong app chọn Sync from Excel",
        "   và bấm Add to Excel ở mục \"Struct sheets\": app thêm cột còn thiếu / sheet mới (đúng tên struct, đủ cột signal).",
        "   Tự thêm tay cũng được: sheet đặt đúng tên struct, cột A = Label, B = Comment, rồi mỗi signal lá 1 cột.",
        "IOMapping - IO thật, như file import Physical IO: DeviceTag, PLCAddress, Direction, Description.",
        "   Việc nối IO với biến (mapping) làm trong app; file này chỉ cung cấp danh sách IO thật.",
        "Flows, Relations, Cases - Quan hệ giữa các flow. Relations và Cases chỉ để THIẾT KẾ (app không sinh code).",
        "   Flows: mỗi flow 1 dòng; FlowCode là biến kiểu struct Flow; Diagram = tên diagram Macro (trống = trùng FlowCode); Group = cụm máy (tuỳ chọn, chỉ để chia nhỏ khi xem).",
        "   FlowCode + Diagram được Sync vào app: diagram chạy chế độ Word / Numeric lấy địa chỉ bước từ biến này",
        "   (Word: bit n-1 của FlowCode.ActiveWord / FlowCode.CompleteWord, tối đa 32 bước; Numeric: FlowCode.StepNo).",
        "   Relations: KHI Source.Signal = ON/OFF THÌ mỗi flow ở Targets (cách nhau dấu phẩy) có điều kiện Var (Start / Interlock / Wait).",
        "   Source = mã flow, hoặc External (hay Ngoài) cho tín hiệu ngoài; tín hiệu ngoài là tên biến trong file này.",
        "   Case trống = trường hợp đầu tiên ở sheet Cases. Cùng Case ghép AND, khác Case ghép OR; Interlock luôn ghép AND (bỏ qua Case).",
        "   OrGroup (tuỳ chọn): các dòng cùng Target, Var, Case và cùng OrGroup (vd G1) ghép OR với nhau, rồi AND với phần còn lại.",
        "   Case dùng cho tình huống của máy (Lần đầu, Ngừng nạp...); OrGroup dùng cho các phương án tương đương trong cùng tình huống (T1 xong HOẶC T2 xong).",
        "   Wait = điểm chờ trong flow: Step (cột I) = số step của flow ở Targets đứng chờ; Signal S<n>.Done = flow nguồn đã xong step n (vd T2 | S2.Done | ON | T3 | Wait | | 2).",
        "   Các dòng cùng Target và cùng Step ghép AND (OrGroup dùng được); Wait bỏ qua Case.",
        "   Cases: các trường hợp cần xử lý (khi nào xảy ra, máy phải làm gì).",
        "   Trong app: Tools > Flow Relations để xem lưu đồ từng flow và danh sách lỗi thiết kế.",
        "   Xuất lại từ app thì 3 sheet này được chép nguyên từ file cũ.",
        "",
        "*Quy tắc app sẽ kiểm tra khi đọc (sai thì chỉ cảnh báo, trừ khi file không đọc được)",
        "1. Không trùng khoá; Label không trùng nhau giữa Variables và các sheet struct, không trùng tên struct.",
        "2. StructData.DataType là kiểu cơ bản hoặc tên struct có trong StructData; lồng tối đa 3 cấp, không vòng lặp.",
        "3. Không lồng các struct hệ thống: Unit Station, MacroPort, SystemControl.",
        "4. Variables.DataType là kiểu cơ bản; biến kiểu struct nằm ở sheet của struct đó.",
        "5. Tiêu đề cột signal phải là đường dẫn signal lá của struct (struct lồng không có cột riêng).",
        "6. Một địa chỉ PLC không được dùng hai lần trong cả file (Variables, các sheet struct và IOMapping tính chung).",
        "7. Mọi struct, kể cả struct hệ thống (Unit Station, MacroPort, SystemControl), phải có trong StructData; app không tự tạo struct.",
        "",
        "Biến local của diagram không đưa vào file này, vẫn nằm trong project."
    };

    /// <summary>A struct sheet: the struct, its sheet name, its signal columns and the variables of that type.</summary>
    private sealed record StructSheet(string TypeName, string SheetName, IReadOnlyList<StructColumn> Columns, IReadOnlyList<WorkbookVariable> Variables)
    {
        public string AddressRange => Columns.Count == 0 ? string.Empty : StructAddressRange(Columns.Count + 2);
    }

    /// <param name="Signal">Null for a path the struct does not have (kept so its addresses are not lost).</param>
    private sealed record StructColumn(string Path, DeviceSignal? Signal);

    /// <summary>
    /// Writes <paramref name="model"/> to <paramref name="path"/>, replacing any file there. The flow relation
    /// sheets are not in the model (the project never holds them), so they are copied from the file being replaced.
    /// </summary>
    public static void Write(VariableWorkbook model, string path)
    {
        using var previous = LoadPrevious(path);
        using var workbook = Build(model, previous);
        using var stream = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None);
        workbook.SaveAs(stream);
    }

    /// <summary>A struct Flow is always written with its step members (docs/DESIGN_FLOW_STRUCT.md), added at the end when missing.</summary>
    private static VariableWorkbook WithFlowStepMembers(VariableWorkbook model)
    {
        var flow = model.Structs.FirstOrDefault(s => string.Equals(s.Name, FlowRelationsFormat.FlowStructName, StringComparison.OrdinalIgnoreCase));
        var missing = FlowRelationsFormat.MissingStepMembers(flow?.Signals.Select(s => s.Name));
        if (flow is null || missing.Count == 0) return model;
        var completed = new WorkbookStruct(flow.Name, flow.Signals
            .Concat(FlowRelationsFormat.StepMembers.Where(m => missing.Contains(m.Name))
                .Select(m => new WorkbookStructSignal(m.Name, m.DataType, "Var", m.Comment, 0)))
            .ToList());
        return model with { Structs = model.Structs.Select(s => ReferenceEquals(s, flow) ? completed : s).ToList() };
    }

    private static XLWorkbook? LoadPrevious(string path)
    {
        if (!File.Exists(path)) return null;
        try
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            return new XLWorkbook(stream);
        }
        catch (Exception)
        {
            // Not a readable workbook: nothing to carry over (the caller has already backed the file up).
            return null;
        }
    }

    /// <param name="previous">Workbook being replaced: its Flows / Relations / Cases sheets are copied as they are.</param>
    public static XLWorkbook Build(VariableWorkbook model, XLWorkbook? previous = null)
    {
        model = WithFlowStepMembers(model);
        var workbook = new XLWorkbook();
        workbook.Style.Font.FontName = "Arial";
        workbook.Style.Font.FontSize = 10;
        var structs = model.Structs.ToDictionary(s => s.Name, StringComparer.OrdinalIgnoreCase);
        var structSheets = PlanStructSheets(model, structs);
        var checks = new CrossChecks(structSheets);

        WriteReadme(workbook.AddWorksheet(WorkbookFormat.ReadmeSheet));
        WriteMeta(workbook.AddWorksheet(WorkbookFormat.MetaSheet), model.Meta);
        WriteStructData(workbook.AddWorksheet(WorkbookFormat.StructDataSheet), model.Structs);
        WriteStructView(workbook.AddWorksheet(WorkbookFormat.StructViewSheet), model.Structs, structs, structSheets);
        WriteVariables(workbook.AddWorksheet(WorkbookFormat.VariablesSheet), model.Variables.Where(v => !v.IsStruct).ToList(), checks);
        foreach (var structSheet in structSheets) WriteStructSheet(workbook.AddWorksheet(structSheet.SheetName), structSheet, checks);
        WriteIOMapping(workbook.AddWorksheet(WorkbookFormat.IOMappingSheet), model.PhysicalIOs, checks);
        var newRelationSheets = WriteFlowRelationSheets(workbook, previous);
        WriteLists(workbook.AddWorksheet(WorkbookFormat.ListsSheet));

        // Drop-downs refer to _Lists, so they are added once that sheet exists.
        var lists = workbook.Worksheet(WorkbookFormat.ListsSheet);
        AddList(workbook.Worksheet(WorkbookFormat.StructDataSheet).Range("D2:D" + LastRow), lists.Range("B2:B4"));
        AddList(workbook.Worksheet(WorkbookFormat.VariablesSheet).Range("B2:B" + LastRow), lists.Range("A2:A" + (WorkbookFormat.PrimitiveTypes.Count + 1)));
        AddList(workbook.Worksheet(WorkbookFormat.IOMappingSheet).Range("C2:C" + LastRow), lists.Range("C2:C3"));
        if (newRelationSheets.Contains(FlowRelationsFormat.RelationsSheet))
        {
            var relations = workbook.Worksheet(FlowRelationsFormat.RelationsSheet);
            AddList(relations.Range("D2:D" + LastRow), lists.Range("E2:E3"));
            AddList(relations.Range("F2:F" + LastRow), lists.Range("D2:D" + (FlowRelationsFormat.Vars.Count + 1)));
        }
        workbook.Worksheet(WorkbookFormat.ReadmeSheet).SetTabActive();
        return workbook;
    }

    /// <summary>One sheet per type used by a struct variable: StructData order first, then types StructData lacks.</summary>
    private static List<StructSheet> PlanStructSheets(VariableWorkbook model, IReadOnlyDictionary<string, WorkbookStruct> structs)
    {
        var structVariables = model.Variables.Where(v => v.IsStruct).ToList();
        string TypeOf(WorkbookVariable variable) => structs.TryGetValue(variable.DataType, out var known) ? known.Name : variable.DataType;
        var used = structVariables.Select(TypeOf).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        var unknown = used.Where(type => !structs.ContainsKey(type)).ToList();
        var ordered = model.Structs.Select(s => s.Name).Where(name => used.Contains(name, StringComparer.OrdinalIgnoreCase)).Concat(unknown).ToList();
        var sheetNames = WorkbookFormat.StructSheetNames(model.Structs.Select(s => s.Name).Concat(unknown));
        var types = WorkbookStructTypes.ToDeviceTypes(model.Structs);

        var result = new List<StructSheet>();
        foreach (var typeName in ordered)
        {
            var variables = structVariables.Where(v => string.Equals(TypeOf(v), typeName, StringComparison.OrdinalIgnoreCase)).ToList();
            var columns = new List<StructColumn>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var type = types.FirstOrDefault(t => string.Equals(t.Name, typeName, StringComparison.OrdinalIgnoreCase));
            if (type is not null)
            {
                foreach (var leaf in StructNesting.FlattenLeaves(type, types))
                    if (seen.Add(leaf.Path)) columns.Add(new StructColumn(leaf.Path, leaf.Signal));
            }
            // Paths the struct does not have: kept when they carry an address (any path at all for an unknown type).
            foreach (var variable in variables)
                foreach (var pair in variable.SignalAddresses)
                    if ((type is null || pair.Value.Length > 0) && seen.Add(pair.Key)) columns.Add(new StructColumn(pair.Key, null));
            result.Add(new StructSheet(typeName, sheetNames[typeName], columns, variables));
        }
        return result;
    }

    /// <summary>Ranges compared by the red "duplicate" marks: labels and addresses are unique across sheets.</summary>
    private sealed class CrossChecks
    {
        public IReadOnlyList<string> LabelRanges { get; }
        public IReadOnlyList<string> AddressRanges { get; }

        public CrossChecks(IReadOnlyList<StructSheet> structSheets)
            : this(structSheets.Select(s => (s.SheetName, s.Columns.Count + 2)).ToList())
        {
        }

        /// <param name="structSheets">Each struct sheet with its last signal column (2 when it has none).</param>
        public CrossChecks(IReadOnlyList<(string SheetName, int LastColumn)> structSheets)
        {
            LabelRanges = new[] { SheetRef(WorkbookFormat.VariablesSheet, $"$A$2:$A${LastRow}") }
                .Concat(structSheets.Select(s => SheetRef(s.SheetName, $"$A$2:$A${LastRow}"))).ToList();
            AddressRanges = new[] { SheetRef(WorkbookFormat.VariablesSheet, $"$C$2:$C${LastRow}"), SheetRef(WorkbookFormat.IOMappingSheet, $"$B$2:$B${LastRow}") }
                .Concat(structSheets.Where(s => s.LastColumn > 2).Select(s => SheetRef(s.SheetName, StructAddressRange(s.LastColumn)))).ToList();
        }

        /// <summary>"COUNTIF(r1,cell)+COUNTIF(r2,cell)...&gt;1", or just <paramref name="own"/> when that would be too long.</summary>
        public static string Duplicate(IReadOnlyList<string> ranges, string own, string cell)
        {
            var all = string.Join("+", ranges.Select(range => $"COUNTIF({range},{cell})")) + ">1";
            return all.Length <= MaxFormulaLength ? all : $"COUNTIF({own},{cell})>1";
        }
    }

    /// <summary>"$C$2:$F$3000": the address cells of a struct sheet whose last signal column is <paramref name="lastColumn"/>.</summary>
    private static string StructAddressRange(int lastColumn) => "$C$2:$" + XLHelper.GetColumnLetterFromNumber(lastColumn) + "$" + LastRow;

    private static string SheetRef(string sheet, string range) => "'" + sheet.Replace("'", "''") + "'!" + range;

    // ---- Sheets -----------------------------------------------------------------------------------------

    private static void WriteReadme(IXLWorksheet sheet)
    {
        sheet.Column(1).Width = 115;
        for (var i = 0; i < Readme.Length; i++)
        {
            var line = Readme[i];
            var cell = sheet.Cell(i + 1, 1);
            if (line.StartsWith('#')) { cell.SetValue(line[1..]); cell.Style.Font.Bold = true; cell.Style.Font.FontSize = 14; }
            else if (line.StartsWith('*')) { cell.SetValue(line[1..]); cell.Style.Font.Bold = true; }
            else if (line.Length > 0) cell.SetValue(line);
        }
    }

    private static void WriteMeta(IXLWorksheet sheet, WorkbookMeta meta)
    {
        Header(sheet, WorkbookFormat.MetaHeaders, keyColumns: 0);
        var rows = new[]
        {
            ("FormatVersion", WorkbookFormat.FormatVersion, "Phiên bản cấu trúc file. Không sửa tay."),
            ("ProjectName", meta.ProjectName, "Tên project."),
            ("Platform", meta.Platform, "Hãng PLC của file: " + string.Join(" / ", WorkbookFormat.Platforms) + ". Địa chỉ ghi theo hãng này."),
            ("UpdatedBy", meta.UpdatedBy, "Người sửa cuối."),
            ("UpdatedAt", meta.UpdatedAt, "Ngày sửa cuối (yyyy-mm-dd).")
        };
        for (var i = 0; i < rows.Length; i++)
        {
            sheet.Cell(i + 2, 1).SetValue(rows[i].Item1);
            sheet.Cell(i + 2, 2).SetValue(rows[i].Item2 ?? string.Empty);
            sheet.Cell(i + 2, 3).SetValue(rows[i].Item3);
            Bordered(sheet.Range(i + 2, 1, i + 2, 3));
        }
        Widths(sheet, 16, 20, 70);
    }

    private static void WriteStructData(IXLWorksheet sheet, IReadOnlyList<WorkbookStruct> structs)
    {
        Header(sheet, WorkbookFormat.StructDataHeaders, keyColumns: 2);
        var row = 2;
        foreach (var type in structs)
        {
            foreach (var signal in type.Signals)
            {
                sheet.Cell(row, 1).SetValue(type.Name);
                sheet.Cell(row, 2).SetValue(signal.Name);
                sheet.Cell(row, 3).SetValue(signal.DataType);
                sheet.Cell(row, 4).SetValue(signal.VarType);
                sheet.Cell(row, 5).SetValue(signal.Comment);
                Bordered(sheet.Range(row, 1, row, 5));
                row++;
            }
        }
        Widths(sheet, 16, 16, 14, 10, 40);
        Frame(sheet, 5);

        var lists = "_Lists!$A$2:$A$" + (WorkbookFormat.PrimitiveTypes.Count + 1);
        Mark(sheet, "A2:B" + LastRow, $"AND($A2<>\"\",$B2<>\"\",COUNTIFS($A$2:$A${LastRow},$A2,$B$2:$B${LastRow},$B2)>1)");
        Mark(sheet, "C2:C" + LastRow, $"AND($C2<>\"\",OR($C2=$A2,AND(COUNTIF({lists},$C2)=0,COUNTIF($A$2:$A${LastRow},$C2)=0)))");
        var nested = sheet.Range("A2:E" + LastRow).AddConditionalFormat().WhenIsTrue($"AND($C2<>\"\",COUNTIF({lists},$C2)=0)");
        nested.Fill.SetBackgroundColor(StructRowFill);
        nested.Font.SetBold();
        ShadeStructBands(sheet);
    }

    /// <summary>
    /// Alternate shading per struct on StructData, so neighbouring structs are easy to tell apart: every second
    /// struct (counted by distinct StructName, top down) gets <see cref="BandFill"/> as a plain cell fill. The app
    /// knows where each struct starts, so Excel has nothing to recalculate. Older exports did this with a
    /// conditional format (SUMPRODUCT/COUNTIF over a growing range, billions of counts, Excel froze); that rule
    /// is removed here. Cells with a fill of the user's own are left alone. Rows added in Excel are not shaded
    /// until the app next writes the file.
    /// </summary>
    internal static void ShadeStructBands(IXLWorksheet sheet)
    {
        sheet.ConditionalFormats.Remove(format => format.ConditionalFormatType == XLConditionalFormatType.Expression
            && format.Values.Values.Any(formula => formula.Value is { } text && text.Contains("SUMPRODUCT", StringComparison.OrdinalIgnoreCase)));

        var columns = WorkbookFormat.StructDataHeaders.Count;
        var lastRow = sheet.LastRowUsed()?.RowNumber() ?? 1;
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        for (var row = 2; row <= lastRow; row++)
        {
            var name = sheet.Cell(row, 1).GetString().Trim();
            if (name.Length > 0) seen.Add(name);
            var shaded = name.Length > 0 && seen.Count % 2 == 0;
            for (var column = 1; column <= columns; column++)
            {
                var fill = sheet.Cell(row, column).Style.Fill;
                var ours = fill.PatternType == XLFillPatternValues.None || fill.BackgroundColor.Equals(BandFill);
                if (!ours) continue;
                if (shaded) fill.BackgroundColor = BandFill;
                else if (fill.PatternType != XLFillPatternValues.None) fill.BackgroundColor = XLColor.NoColor;
            }
        }
    }

    private static void WriteStructView(
        IXLWorksheet sheet, IReadOnlyList<WorkbookStruct> structs, IReadOnlyDictionary<string, WorkbookStruct> byName, IReadOnlyList<StructSheet> structSheets)
    {
        sheet.SetTabColor(XLColor.FromHtml("#A6A6A6"));
        var title = sheet.Cell(1, 1);
        title.SetValue("CHỈ ĐỂ XEM. Sửa struct ở StructData, sửa biến ở Variables và các sheet struct; app sẽ sinh lại sheet này.");
        title.Style.Font.Bold = true;
        title.Style.Font.FontColor = XLColor.FromHtml("#C00000");
        var headers = new[] { "Cây", "DataType", "VarType", "Comment" };
        for (var i = 0; i < headers.Length; i++) HeaderCell(sheet.Cell(3, i + 1), headers[i], key: false);

        var row = 4;
        foreach (var type in structs)
        {
            var head = sheet.Range(row, 1, row, 4);
            sheet.Cell(row, 1).SetValue(type.Name);
            head.Style.Fill.BackgroundColor = TreeRootFill;
            head.Style.Font.Bold = true;
            head.Style.Font.FontColor = XLColor.White;
            row++;
            row = WriteTree(sheet, type, byName, 1, row, new HashSet<string>(StringComparer.OrdinalIgnoreCase) { type.Name });
            row++;
        }

        // Struct variables by type, with a link to each struct sheet.
        var overview = new[] { "Sheet struct", "Số biến", "Biến" };
        for (var i = 0; i < overview.Length; i++) HeaderCell(sheet.Cell(3, i + 6), overview[i], key: false);
        row = 4;
        foreach (var structSheet in structSheets)
        {
            var link = sheet.Cell(row, 6);
            link.SetValue(structSheet.SheetName);
            link.SetHyperlink(new XLHyperlink(SheetRef(structSheet.SheetName, "A1")));
            link.Style.Font.FontColor = XLColor.FromHtml("#0563C1");
            link.Style.Font.Underline = XLFontUnderlineValues.Single;
            sheet.Cell(row, 7).SetValue(structSheet.Variables.Count);
            sheet.Cell(row, 8).SetValue(string.Join(", ", structSheet.Variables.Select(v => v.Label)));
            Bordered(sheet.Range(row, 6, row, 8));
            row++;
        }
        Widths(sheet, 34, 14, 10, 40, 3, 22, 9, 80);
    }

    private static int WriteTree(IXLWorksheet sheet, WorkbookStruct type, IReadOnlyDictionary<string, WorkbookStruct> byName, int depth, int row, HashSet<string> stack)
    {
        foreach (var signal in type.Signals)
        {
            var child = depth < StructLimits.MaxNestingDepth && byName.TryGetValue(signal.DataType, out var found) && !stack.Contains(found.Name) ? found : null;
            sheet.Cell(row, 1).SetValue(new string(' ', depth * 6) + (child is null ? "• " : "▸ ") + signal.Name);
            sheet.Cell(row, 2).SetValue(signal.DataType);
            sheet.Cell(row, 3).SetValue(signal.VarType);
            sheet.Cell(row, 4).SetValue(signal.Comment);
            row++;
            if (child is null) continue;
            stack.Add(child.Name);
            row = WriteTree(sheet, child, byName, depth + 1, row, stack);
            stack.Remove(child.Name);
        }
        return row;
    }

    private static void WriteVariables(IXLWorksheet sheet, IReadOnlyList<WorkbookVariable> variables, CrossChecks checks)
    {
        Header(sheet, WorkbookFormat.VariablesHeaders, keyColumns: 1);
        var row = 2;
        foreach (var variable in variables)
        {
            sheet.Cell(row, 1).SetValue(variable.Label);
            sheet.Cell(row, 2).SetValue(variable.DataType);
            sheet.Cell(row, 3).SetValue(variable.Address);
            sheet.Cell(row, 4).SetValue(variable.Comment);
            Bordered(sheet.Range(row, 1, row, 4));
            row++;
        }
        Widths(sheet, 30, 14, 14, 36);
        Frame(sheet, 4);
        MarkVariables(sheet, checks);
    }

    private static void MarkVariables(IXLWorksheet sheet, CrossChecks checks)
    {
        var lists = "_Lists!$A$2:$A$" + (WorkbookFormat.PrimitiveTypes.Count + 1);
        Mark(sheet, "A2:A" + LastRow, $"AND($A2<>\"\",{CrossChecks.Duplicate(checks.LabelRanges, $"$A$2:$A${LastRow}", "$A2")})");
        Mark(sheet, "A2:A" + LastRow, $"AND($A2<>\"\",COUNTIF(StructData!$A$2:$A${LastRow},$A2)>0)");
        Mark(sheet, "B2:B" + LastRow, $"AND($B2<>\"\",COUNTIF({lists},$B2)=0)");
        Mark(sheet, "C2:C" + LastRow, $"AND($C2<>\"\",{CrossChecks.Duplicate(checks.AddressRanges, $"$C$2:$C${LastRow}", "$C2")})");
    }

    private static void WriteStructSheet(IXLWorksheet sheet, StructSheet plan, CrossChecks checks)
    {
        sheet.SetTabColor(StructTabColor);
        HeaderCell(sheet.Cell(1, 1), WorkbookFormat.StructSheetHeaders[0], key: true);
        HeaderCell(sheet.Cell(1, 2), WorkbookFormat.StructSheetHeaders[1], key: false);
        for (var i = 0; i < plan.Columns.Count; i++) WriteStructColumnHeader(sheet, i + 3, plan.Columns[i], plan.TypeName);

        var lastColumn = plan.Columns.Count + 2;
        var row = 2;
        foreach (var variable in plan.Variables)
        {
            sheet.Cell(row, 1).SetValue(variable.Label);
            sheet.Cell(row, 2).SetValue(variable.Comment);
            for (var i = 0; i < plan.Columns.Count; i++)
                if (variable.SignalAddresses.TryGetValue(plan.Columns[i].Path, out var address) && address.Length > 0) sheet.Cell(row, i + 3).SetValue(address);
            Bordered(sheet.Range(row, 1, row, lastColumn));
            row++;
        }
        sheet.Column(1).Width = 24;
        sheet.Column(2).Width = 28;
        sheet.SheetView.Freeze(1, 1);
        sheet.Range(1, 1, 1, lastColumn).SetAutoFilter();
        MarkStructSheet(sheet, lastColumn, checks);
    }

    /// <summary>Header of a signal column: the leaf path, with its type and comment in a note (red when the struct lacks it).</summary>
    private static void WriteStructColumnHeader(IXLWorksheet sheet, int columnNumber, StructColumn column, string typeName)
    {
        var cell = sheet.Cell(1, columnNumber);
        HeaderCell(cell, column.Path, key: false);
        if (column.Signal is null)
        {
            cell.Style.Fill.BackgroundColor = ErrorFill;
            cell.Style.Font.FontColor = XLColor.Black;
            cell.CreateComment().AddText($"\"{column.Path}\" không phải signal của struct {typeName}.");
        }
        else
        {
            cell.CreateComment().AddText(column.Signal.DataType + (column.Signal.Comment.Length > 0 ? " - " + column.Signal.Comment : string.Empty));
        }
        sheet.Column(columnNumber).Width = Math.Max(11, Math.Min(column.Path.Length + 3, 24));
    }

    /// <param name="lastColumn">Last signal column (2 when the sheet has none).</param>
    private static void MarkStructSheet(IXLWorksheet sheet, int lastColumn, CrossChecks checks)
    {
        Mark(sheet, "A2:A" + LastRow, $"AND($A2<>\"\",{CrossChecks.Duplicate(checks.LabelRanges, $"$A$2:$A${LastRow}", "$A2")})");
        Mark(sheet, "A2:A" + LastRow, $"AND($A2<>\"\",COUNTIF(StructData!$A$2:$A${LastRow},$A2)>0)");
        if (lastColumn > 2)
        {
            var range = "C2:" + XLHelper.GetColumnLetterFromNumber(lastColumn) + LastRow;
            Mark(sheet, range, $"AND(C2<>\"\",{CrossChecks.Duplicate(checks.AddressRanges, StructAddressRange(lastColumn), "C2")})");
        }
    }

    private static void WriteIOMapping(IXLWorksheet sheet, IReadOnlyList<WorkbookPhysicalIO> physicalIOs, CrossChecks checks)
    {
        Header(sheet, WorkbookFormat.IOMappingHeaders, keyColumns: 1);
        var row = 2;
        foreach (var io in physicalIOs)
        {
            sheet.Cell(row, 1).SetValue(io.DeviceTag);
            sheet.Cell(row, 2).SetValue(io.PlcAddress);
            sheet.Cell(row, 3).SetValue(io.Direction);
            sheet.Cell(row, 4).SetValue(io.Description);
            Bordered(sheet.Range(row, 1, row, 4));
            row++;
        }
        Widths(sheet, 16, 14, 11, 34);
        Frame(sheet, 4);
        MarkIOMapping(sheet, checks);
    }

    private static void MarkIOMapping(IXLWorksheet sheet, CrossChecks checks)
    {
        Mark(sheet, "A2:A" + LastRow, $"AND($A2<>\"\",COUNTIF($A$2:$A${LastRow},$A2)>1)");
        Mark(sheet, "B2:B" + LastRow, $"AND($B2<>\"\",{CrossChecks.Duplicate(checks.AddressRanges, $"$B$2:$B${LastRow}", "$B2")})");
    }

    /// <summary>
    /// Copies Flows / Relations / Cases from <paramref name="previous"/>; a sheet it lacks is created empty with
    /// its header. Returns the names of the sheets created here (they get drop-downs once _Lists exists).
    /// </summary>
    private static List<string> WriteFlowRelationSheets(XLWorkbook workbook, XLWorkbook? previous)
    {
        var created = new List<string>();
        foreach (var name in FlowRelationsFormat.SheetNames)
        {
            if (previous is not null && previous.TryGetWorksheet(name, out var old))
            {
                BorderDataRows(old.CopyTo(workbook, name));
                continue;
            }
            AddFlowRelationSheet(workbook, name);
            created.Add(name);
        }
        return created;
    }

    /// <summary>An empty Flows / Relations / Cases sheet with its header row (also used when the app saves relations).</summary>
    internal static IXLWorksheet AddFlowRelationSheet(XLWorkbook workbook, string name, int position = 0)
    {
        var sheet = position > 0 ? workbook.AddWorksheet(name, position) : workbook.AddWorksheet(name);
        if (name == FlowRelationsFormat.FlowsSheet)
        {
            Header(sheet, FlowRelationsFormat.FlowsHeaders, keyColumns: 1);
            Widths(sheet, 12, 26, 44, 30, 18, 16);
            Frame(sheet, FlowRelationsFormat.FlowsHeaders.Count);
        }
        else if (name == FlowRelationsFormat.RelationsSheet)
        {
            Header(sheet, FlowRelationsFormat.RelationsHeaders, keyColumns: 0);
            Widths(sheet, 16, 12, 18, 8, 22, 11, 36, 10, 7);
            Frame(sheet, FlowRelationsFormat.RelationsHeaders.Count);
        }
        else
        {
            Header(sheet, FlowRelationsFormat.CasesHeaders, keyColumns: 1);
            Widths(sheet, 18, 44, 56);
            Frame(sheet, FlowRelationsFormat.CasesHeaders.Count);
        }
        return sheet;
    }

    /// <summary>Header cell styled like the rest of the workbook.</summary>
    internal static void StyleHeaderCell(IXLCell cell, string text) => HeaderCell(cell, text, key: false);

    /// <summary>Thin borders on columns 1..<paramref name="lastColumn"/> of a data row, as the generated rows have.</summary>
    internal static void BorderDataRow(IXLWorksheet sheet, int row, int lastColumn) =>
        Bordered(sheet.Range(row, 1, row, Math.Max(1, lastColumn)));

    /// <summary>Thin borders on every data row (2..last used) across the columns that have a header.</summary>
    internal static void BorderDataRows(IXLWorksheet sheet)
    {
        var lastColumn = sheet.Row(1).LastCellUsed()?.Address.ColumnNumber ?? 0;
        var lastRow = sheet.LastRowUsed()?.RowNumber() ?? 0;
        if (lastColumn > 0 && lastRow >= 2) Bordered(sheet.Range(2, 1, lastRow, lastColumn));
    }

    private static void WriteLists(IXLWorksheet sheet)
    {
        sheet.Cell(1, 1).SetValue("PrimType");
        sheet.Cell(1, 2).SetValue("VarType");
        sheet.Cell(1, 3).SetValue("Direction");
        sheet.Cell(1, 4).SetValue("FlowVar");
        sheet.Cell(1, 5).SetValue("OnOff");
        sheet.Row(1).Style.Font.Bold = true;
        for (var i = 0; i < WorkbookFormat.PrimitiveTypes.Count; i++) sheet.Cell(i + 2, 1).SetValue(WorkbookFormat.PrimitiveTypes[i]);
        for (var i = 0; i < WorkbookFormat.VarTypes.Count; i++) sheet.Cell(i + 2, 2).SetValue(WorkbookFormat.VarTypes[i]);
        for (var i = 0; i < WorkbookFormat.Directions.Count; i++) sheet.Cell(i + 2, 3).SetValue(WorkbookFormat.Directions[i]);
        for (var i = 0; i < FlowRelationsFormat.Vars.Count; i++) sheet.Cell(i + 2, 4).SetValue(FlowRelationsFormat.Vars[i]);
        for (var i = 0; i < FlowRelationsFormat.OnOff.Count; i++) sheet.Cell(i + 2, 5).SetValue(FlowRelationsFormat.OnOff[i]);
        sheet.Visibility = XLWorksheetVisibility.Hidden;
    }

    // ---- Formatting helpers -----------------------------------------------------------------------------

    private static void Header(IXLWorksheet sheet, IReadOnlyList<string> headers, int keyColumns)
    {
        for (var i = 0; i < headers.Count; i++) HeaderCell(sheet.Cell(1, i + 1), headers[i], key: i < keyColumns);
    }

    private static void HeaderCell(IXLCell cell, string text, bool key)
    {
        cell.SetValue(text);
        cell.Style.Font.Bold = true;
        cell.Style.Font.FontColor = key ? XLColor.Black : XLColor.White;
        cell.Style.Fill.BackgroundColor = key ? KeyFill : HeaderFill;
        cell.Style.Alignment.Horizontal = XLAlignmentHorizontalValues.Center;
        cell.Style.Border.OutsideBorder = XLBorderStyleValues.Thin;
    }

    private static void Bordered(IXLRange range)
    {
        range.Style.Border.OutsideBorder = XLBorderStyleValues.Thin;
        range.Style.Border.InsideBorder = XLBorderStyleValues.Thin;
    }

    private static void Widths(IXLWorksheet sheet, params double[] widths)
    {
        for (var i = 0; i < widths.Length; i++) sheet.Column(i + 1).Width = widths[i];
    }

    private static void Frame(IXLWorksheet sheet, int columns)
    {
        sheet.SheetView.FreezeRows(1);
        sheet.Range(1, 1, 1, columns).SetAutoFilter();
    }

    private static void Mark(IXLWorksheet sheet, string range, string formula)
    {
        sheet.Range(range).AddConditionalFormat().WhenIsTrue(formula).Fill.SetBackgroundColor(ErrorFill);
    }

    private static void AddList(IXLRange target, IXLRange source)
    {
        var validation = target.CreateDataValidation();
        validation.List(source);
        validation.IgnoreBlanks = true;
        validation.ShowErrorMessage = true;
        validation.ErrorTitle = "Giá trị không hợp lệ";
        validation.ErrorMessage = "Chọn giá trị trong danh sách.";
    }

    /// <summary>Default file name for a project: "&lt;Project&gt;_Variables.xlsx" with characters Windows rejects removed.</summary>
    public static string SuggestedFileName(string projectName)
    {
        var name = string.Concat((projectName ?? string.Empty).Trim().Select(c => Path.GetInvalidFileNameChars().Contains(c) ? '_' : c));
        return (name.Length == 0 ? "GrafcetStudio" : name) + "_Variables.xlsx";
    }

    /// <summary>Stamps who and when on a model about to be written.</summary>
    public static VariableWorkbook Stamp(VariableWorkbook model, string updatedBy, DateTime now) =>
        model with
        {
            Meta = model.Meta with
            {
                FormatVersion = WorkbookFormat.FormatVersion,
                UpdatedBy = updatedBy,
                UpdatedAt = now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
            }
        };
}
