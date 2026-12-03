# Excel làm nguồn dữ liệu gốc (source of truth) cho biến/struct

Trạng thái: đã chốt thiết kế (2026-12-02). Giai đoạn 1 xong (2026-12-03, branch `feat/excel-source-of-truth`), các giai đoạn sau chưa code.

## Vấn đề
Đồng bộ biến, struct, IO giữa app và phần mềm PLC đang khó: app chỉ import từng CSV lẻ (Struct Data, Variables, Physical IO, Unit Station), dữ liệu dễ lệch.

## Mục tiêu
Một file .xlsx là bản gốc cho Struct Data, bảng biến và IO Mapping. App đọc file, so sánh với project, người dùng xác nhận rồi mới áp dụng. App xuất ngược ra Excel được để sao lưu / khôi phục.

## Quyết định
- 1 file = 1 hãng PLC (Meta.Platform), chỉ 1 cột địa chỉ.
- Struct lồng tối đa 3 cấp (khớp `GrafcetStudioStructNesting.MAX_DEPTH`).
- Không tách Devices khỏi Variables: thiết bị = biến có DataType là struct (khớp `ProjectVariable.format` + `signalAddresses`).
- Mọi struct phải có trong StructData, kể cả struct hệ thống (Unit Station, MacroPort, SystemControl) và struct app hay tự tạo (vd Cylinder). Khi project đã liên kết Excel, app không tự tạo struct (`ensureStructDataType`, `ucEnsureCylinderDeviceType`, struct sinh từ `excelVars`) và không giữ struct nào ngoài Excel.
- Unit là biến struct bình thường có DataType `Unit Station`, địa chỉ nằm ở `signalAddresses` (đường này app đã đọc sẵn qua `excelVars`). `unitConfig` không dùng cho project liên kết Excel; bỏ cùng import CSV Unit Station ở giai đoạn 5.
- Địa chỉ signal nằm ngay trong sheet Variables (dòng con, Label = đường dẫn đầy đủ), không có sheet riêng.
- IOMapping giữ đúng 4 cột như import Physical IO. Excel chỉ cung cấp danh sách IO thật (`ioMapping.physicalIOs`); việc nối IO với biến (`ioMapping.entries`) do app làm và không đưa vào Excel. Khi Apply, mapping của IO vẫn còn (khớp theo DeviceTag) được giữ nguyên; mapping của IO bị xoá thì bỏ theo.
- Địa chỉ PLC không được trùng trong cả workbook: Variables.Address và IOMapping.PLCAddress tính chung. Vì vậy biến/signal dùng địa chỉ nội bộ (vd Keyence MR/DM), còn địa chỉ IO thật (vd R) chỉ nằm ở IOMapping.
- Tên kiểu cơ bản theo app: Bool, Int, DInt, UInt, UDInt, Real, LReal, Word, DWord, Byte, String, Time.
- VarType chỉ 3 giá trị: Input, Output, Var.
- Biến local của diagram không đưa vào Excel.
- Excel là bản gốc: mục có trong app mà không có trong Excel bị xoá khi áp dụng. Bảng khác biệt phải cảnh báo mục bị xoá đang được diagram dùng.
- Sửa dữ liệu bằng Excel thật (mở từ app), không nhúng trình sửa bảng tính vào app (dễ mất định dạng, validation, group).
- Bảng biến/struct trong app chỉ xem khi project đã liên kết Excel.
- Có chiều xuất app → Excel: app tạo file mới từ đầu theo mẫu (ClosedXML), nên không mất định dạng.
- Bỏ các import CSV cũ (Struct Data, Variables, Physical IO, Unit Station) sau khi Excel chạy ổn.
- Siemens block (parseSiemensBlockCSV, blocks/SymbolicBlock): ngoài phạm vi, không đưa vào Excel, không đụng tới import này.

## Cấu trúc file
| Sheet | Cột | Ghi chú |
|---|---|---|
| Meta | Key, Value, Comment | FormatVersion, ProjectName, Platform, UpdatedBy, UpdatedAt |
| StructData | StructName, SignalName, DataType, VarType, Comment | Khoá StructName+SignalName. VarType: Input/Output/Var. DataType = kiểu cơ bản hoặc tên struct |
| StructView | (chỉ xem) | Cây struct, app sinh lại |
| Variables | Label, DataType, Address, Comment | Biến cơ bản 1 dòng. Biến struct: dòng biến + dòng con `Label.path`; chỉ lá có Address. Dòng con được group (outline). Unit Station cũng là 1 biến struct ở đây |
| IOMapping | DeviceTag, PLCAddress, Direction, Description | Khoá DeviceTag. Direction: Input/Output. Không có cột mapping, nối IO với biến làm trong app |
| _Lists | (ẩn) | Danh sách thả xuống |

## Quy tắc kiểm tra khi đọc
1. Không trùng khoá; Label không trùng tên struct.
2. DataType là kiểu cơ bản hoặc struct có trong StructData (mọi struct, kể cả struct hệ thống, đều phải có ở đó); lồng ≤ 3 cấp, không vòng.
3. Không lồng struct hệ thống: Unit Station, MacroPort, SystemControl.
4. Dòng con của Variables phải đúng đường dẫn signal của struct cha; thiếu signal = địa chỉ trống (giống import CSV hiện nay).
5. Dòng struct (cấp nào cũng vậy) không có Address.
6. Một địa chỉ PLC không dùng hai lần trong cả workbook (Variables.Address và IOMapping.PLCAddress tính chung).

Có lỗi → báo đúng sheet + dòng, không nhập gì.

## Luồng làm việc
- Đọc: chọn file → C# (host) đọc → mô hình chung → kiểm tra → bảng khác biệt (Struct / Biến / IO; thêm / sửa / xoá) → chọn → Apply.
- Mở Excel: project lưu đường dẫn file; nút "Mở Excel"; FileSystemWatcher thấy file được lưu → báo và mở bảng khác biệt.
- Xuất: nút "Xuất Excel" tạo file đầy đủ (validation, tô đỏ, group, StructView).
- Sao lưu: mỗi lần Apply tự lưu 1 bản có ngày giờ vào thư mục backup, giữ ~10 bản.
- Phát hiện lệch khi mở project (so hash file lần Apply cuối): mất file → đề nghị xuất lại; file đổi chưa áp dụng → mở bảng khác biệt; file cũ hơn app → cảnh báo, chọn xuất đè hoặc giữ.

## Giai đoạn
1. Mô hình chung + đọc Excel + kiểm tra (C#), có test.
2. Bảng khác biệt + Apply (web), cảnh báo xoá mục đang dùng.
3. Xuất Excel từ app.
4. Liên kết file: mở Excel, theo dõi file, sao lưu, phát hiện lệch; khoá sửa bảng trong app.
5. Bỏ import CSV cũ (Struct Data, Variables, Physical IO, Unit Station) và nút tương ứng; giữ nguyên import Siemens block.

## File mẫu
[samples/excel/GrafcetStudio_Variables_Template.xlsx](samples/excel/GrafcetStudio_Variables_Template.xlsx) (tạo trong chat 2026-12-02), ví dụ struct theo [samples/csv-import](samples/csv-import) (Valve, LimitSw, CylUnit, Gripper). Có sẵn: validation thả xuống (VarType, Direction từ `_Lists`), tô đỏ ô trùng/sai kiểu, group dòng con trong Variables (outline level = độ sâu đường dẫn). Ô địa chỉ tô đỏ khi trùng ở bất kỳ đâu trong workbook (Variables.Address so với IOMapping.PLCAddress). Ví dụ: signal dùng MR100–MR111, IO thật dùng R000–R005 / R500–R502. Có ví dụ struct `Unit Station` (11 signal như app) và biến `UNIT_Main` (MR3000–MR3008, @MR3100, @MR3300).

Sửa 2026-12-02: bản đầu (trong chat) để signal dùng chung địa chỉ R với IOMapping và có cột AppVariable. Đã bỏ cột này và đổi địa chỉ signal sang MR.

## Giai đoạn 1: đã làm
- Code: `src/GrafcetStudio.App/Workbook/` gồm `VariableWorkbook.cs` (mô hình chung, `WorkbookFormat`) và `VariableWorkbookReader.cs`. Test: `src/GrafcetStudio.App.Tests/VariableWorkbookReaderTests.cs` (39 test, chạy trên file mẫu và sửa ô trong bộ nhớ để gây từng lỗi).
- `VariableWorkbookReader.Read(path)` mở file với chia sẻ đọc/ghi, nên đọc được khi Excel đang mở file. Kết quả: hoặc mô hình đầy đủ, hoặc danh sách lỗi (sheet + dòng, sắp theo thứ tự sheet rồi dòng). Không có kết quả nửa vời.
- `WorkbookVariable.SignalAddresses` của biến struct: khoá là đường dẫn lá tính từ biến (`Cyl.Valve.CoilA`), giống `ProjectVariable.signalAddresses`. Mọi lá đều có khoá; lá không có dòng thì địa chỉ rỗng.

Các điểm tự quyết khi code (cần duyệt):
- So tên, kiểu, VarType, Direction không phân biệt hoa thường; lưu theo cách viết chuẩn (`bool` → `Bool`, tên struct theo dòng StructData đầu tiên, struct hệ thống theo đúng tên hệ thống). So địa chỉ cũng không phân biệt hoa thường. Không kiểm tra cú pháp địa chỉ theo hãng (giống import CSV).
- Label và SignalName theo luật tên của app (`isValidTagName`) nhưng không cho dấu chấm, vì dấu chấm là phân cách đường dẫn. StructName cũng không cho dấu chấm; được có dấu cách chỉ với `Unit Station`.
- Dòng con trong Variables: DataType được để trống; nếu ghi thì phải khớp StructData. Comment của dòng con bị bỏ qua vì app không có chỗ lưu chú thích riêng cho từng signal của từng biến.
- Biến kiểu struct hệ thống (vd `Unit Station`) cũng phải có struct đó trong StructData (đã chốt 2026-12-03: mọi struct đều phải liệt kê). Tên signal Unit Station nên giữ đúng như `PROJECT_UNIT_STRUCT_SIGNALS` vì template đọc theo tên; reader không ép điều này. Giai đoạn 2: project cũ còn `unitConfig` thì bảng khác biệt coi các unit đó là mục bị xoá nếu Excel không có, nên cần xuất Excel (giai đoạn 3) trước khi liên kết, chuyển `unitConfig` thành biến Unit Station.
- StructData có lỗi thì không kiểm tra Variables (tránh lỗi dây chuyền). IOMapping vẫn được kiểm tra.
- Cột thừa bên phải các cột chuẩn bị bỏ qua (vd cột AppVariable của file cũ). Ô công thức lấy giá trị Excel đã lưu, không tính lại.
- FormatVersion chấp nhận cùng số chính (1.x). Platform: Keyence / Siemens / TwinCAT.

## Ghi chú kỹ thuật (đã kiểm tra trong code 2026-12-02)
- `MAX_DEPTH = 3` và `PRIMITIVE_TYPES` (12 kiểu ở trên) nằm ở `src/web/ts/core/struct-nesting.ts`, khớp sheet `_Lists`.
- ClosedXML 0.104.2 đã có trong `src/SimaticML/SimaticML.csproj`; `GrafcetStudio.App` tham chiếu SimaticML nên dùng được ngay, không cần thêm package.
- Import CSV hiện tại: `src/web/ts/editor/excel-import.ts` (giai đoạn 5 sẽ gỡ phần Struct Data / Variables / Physical IO / Unit Station, giữ `parseSiemensBlockCSV`).
