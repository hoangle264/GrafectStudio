# Excel làm nguồn dữ liệu gốc (source of truth) cho biến/struct

Trạng thái: đã chốt thiết kế (2026-12-02). Giai đoạn 1, 2, 3 xong (2026-12-03), giai đoạn 4 và 5 xong (2026-12-04), branch `feat/excel-source-of-truth`. Định dạng file 2.0 (sheet riêng cho mỗi struct) từ 2026-12-03.
Mở rộng 2026-12-05 (đọc + kiểm tra + lưu đồ đã code 2026-12-06): 3 sheet quan hệ flow — chi tiết ở [DESIGN_FLOW_RELATIONS.md](DESIGN_FLOW_RELATIONS.md).

## Vấn đề
Đồng bộ biến, struct, IO giữa app và phần mềm PLC đang khó: app chỉ import từng CSV lẻ (Struct Data, Variables, Physical IO, Unit Station), dữ liệu dễ lệch.

## Mục tiêu
Một file .xlsx là bản gốc cho Struct Data, bảng biến và IO Mapping. App đọc file, so sánh với project, người dùng xác nhận rồi mới áp dụng. App xuất ngược ra Excel được để sao lưu / khôi phục.

## Quyết định
- 1 file = 1 hãng PLC (Meta.Platform), chỉ 1 cột địa chỉ.
- Struct lồng tối đa 3 cấp (khớp `GrafcetStudioStructNesting.MAX_DEPTH`).
- Không tách Devices khỏi Variables: thiết bị = biến có DataType là struct (khớp `ProjectVariable.format` + `signalAddresses`).
- Mọi struct phải có trong StructData, kể cả struct hệ thống (Unit Station, MacroPort, SystemControl) và struct app hay tự tạo (vd Cylinder). Khi project đã liên kết Excel, app không tự tạo struct (`ensureStructDataType`, `ucEnsureCylinderDeviceType`, struct sinh từ `excelVars`) và không giữ struct nào ngoài Excel.
- Unit là biến struct bình thường có DataType `Unit Station`, địa chỉ nằm ở `signalAddresses` (đường này app đã đọc sẵn qua `excelVars`). `unitConfig` không dùng cho project liên kết Excel. Giai đoạn 5 chỉ bỏ import CSV Unit Station; `unitConfig` của project cũ vẫn được đọc (codegen, Sync chuyển thành biến `Unit Station`), gỡ hẳn để sau (TECH_DEBT TD-007).
- ~~Địa chỉ signal nằm ngay trong sheet Variables (dòng con).~~ Đổi 2026-12-03 (định dạng 2.0, người dùng chọn phương án B): biến struct dàn dọc làm sheet Variables quá dài. Nay Variables chỉ giữ biến kiểu cơ bản; mỗi struct dùng làm kiểu biến có 1 sheet riêng mang tên struct, mỗi biến 1 dòng, mỗi signal lá 1 cột. Biến struct chỉ khai ở sheet của struct đó (không khai lại ở Variables), để không có chỗ nào phải gõ 2 lần.
- IOMapping giữ đúng 4 cột như import Physical IO. Excel chỉ cung cấp danh sách IO thật (`ioMapping.physicalIOs`); việc nối IO với biến (`ioMapping.entries`) do app làm và không đưa vào Excel. Khi Apply, mapping của IO vẫn còn (khớp theo DeviceTag) được giữ nguyên; mapping của IO bị xoá thì bỏ theo.
- Địa chỉ PLC không được trùng trong cả workbook: Variables.Address, các ô địa chỉ ở sheet struct và IOMapping.PLCAddress tính chung. Vì vậy biến/signal dùng địa chỉ nội bộ (vd Keyence MR/DM), còn địa chỉ IO thật (vd R) chỉ nằm ở IOMapping.
- Tên kiểu cơ bản theo app: Bool, Int, DInt, UInt, UDInt, Real, LReal, Word, DWord, Byte, String, Time.
- VarType: Input, Output, Var, hoặc App (thành viên chỉ app dùng, vd Alarm.Device: ô chứa giá trị app đọc chứ không phải địa chỉ, không khai báo lên PLC, không kiểm tra trùng địa chỉ; chỉ cho kiểu cơ bản).
- Biến local của diagram không đưa vào Excel.
- Excel là bản gốc: mục có trong app mà không có trong Excel bị xoá khi áp dụng. Bảng khác biệt phải cảnh báo mục bị xoá đang được diagram dùng.
- Sửa dữ liệu bằng Excel thật (mở từ app), không nhúng trình sửa bảng tính vào app (dễ mất định dạng, validation, group).
- Bảng biến/struct trong app chỉ xem khi project đã liên kết Excel.
- Có chiều xuất app → Excel: app tạo file mới từ đầu theo mẫu (ClosedXML), nên không mất định dạng.
- Bỏ các import CSV cũ (Struct Data, Variables, Physical IO, Unit Station) sau khi Excel chạy ổn.
- Siemens block (parseSiemensBlockCSV, blocks/SymbolicBlock): ngoài phạm vi, không đưa vào Excel. Sau giai đoạn 5 đã bỏ hẳn tính năng PLC Blocks (xem mục "Sau giai đoạn 5").

### Bổ sung 2026-12-05 — quan hệ flow
- Thêm 3 sheet vào **cùng file này** (không làm file thứ hai, tránh lại bài toán đồng bộ): Flows, Relations, Cases.
- **Chỉ dùng để thiết kế, không sinh code** (chốt 2026-12-06). App đọc, kiểm tra, hiện danh sách lỗi thiết kế và lưu đồ từng flow; không ghi biến nào, không cấm diagram ghi `*.Start` / `*.Interlock` / `*.Skip`.
- Không cần sheet "Tín hiệu" riêng — tín hiệu ngoài vốn đã là biến thường.
- 3 sheet này **không phụ thuộc hãng PLC**: xuất file cho hãng khác thì copy nguyên, chỉ cột địa chỉ đổi.
- Không đưa cột tự tính vào Excel (Diễn giải, Logic, cột phụ) — app tự hiện khi cần.
- Lỗi thiết kế ở Relations không chặn Sync. Flow là biến kiểu struct `Flow`. 3 sheet **không lưu vào project**: app đọc thẳng từ file mỗi lần mở Tools › Flow Relations, và Export to Excel chép nguyên 3 sheet từ file cũ khi ghi đè (file mới thì có 3 sheet trống kèm tiêu đề).

## Cấu trúc file
| Sheet | Cột | Ghi chú |
|---|---|---|
| Meta | Key, Value, Comment | FormatVersion, ProjectName, Platform, UpdatedBy, UpdatedAt |
| StructData | StructName, SignalName, DataType, VarType, Comment | Khoá StructName+SignalName. VarType: Input/Output/Var/App. DataType = kiểu cơ bản hoặc tên struct |
| StructView | (chỉ xem) | Cây struct + danh sách sheet struct (số biến, tên biến, link tới sheet), app sinh lại |
| Variables | Label, DataType, Address, Comment | Chỉ biến kiểu cơ bản, 1 dòng 1 biến. DataType có danh sách thả xuống |
| *Tên struct* (vd `CylUnit`, `Unit Station`) | Label, Comment, rồi 1 cột / signal lá | Các biến có kiểu là struct đó, 1 dòng 1 biến. Tiêu đề cột = đường dẫn lá (`Valve.CoilA`), ô = địa chỉ. App nhận cột theo tên tiêu đề nên đổi thứ tự được. Rê chuột vào tiêu đề thấy kiểu + comment. Tab màu tím. Unit Station cũng là 1 sheet như vậy |
| IOMapping | DeviceTag, PLCAddress, Direction, Description | Khoá DeviceTag. Direction: Input/Output. Không có cột mapping, nối IO với biến làm trong app |
| Flows *(2026-12-05)* | FlowCode, Name, Task, Comment, Diagram, Group | 1 flow = 1 diagram Macro. FlowCode + Diagram được Sync (`project.flowLinks`): diagram Word / Numeric lấy địa chỉ bước từ biến flow (DESIGN_FLOW_STRUCT.md) |
| Relations *(2026-12-05, chưa code)* | Case, Source, Signal, OnOff, Targets, Var, Comment | Targets cho nhiều đích (`T1,T2,T3,T4`). Var chỉ Start/Interlock/Skip. Case = nhóm OR, Case trống = Bình thường |
| Cases *(2026-12-05, chưa code)* | Case, When, Required | Các trường hợp cần xử lý (edge case) |
| Points *(2026-12-27, tuỳ chọn)* | Variable, PointNo, Name, Position, Unit | Bảng điểm servo, chỉ cho màn hình Giám sát. App không tạo sheet trống, cần thì tự thêm ([DESIGN_MONITOR_SCREEN.md](DESIGN_MONITOR_SCREEN.md)). Dòng sai chỉ cảnh báo. Xuất đè thì chép nguyên từ file cũ |
| Constants *(2026-12-27, tuỳ chọn)* | Name, Value, Comment | Hằng số dùng trong flow thay cho số (`P_GAP`, `C_MAX`), xem mục "Hằng số" bên dưới. Dòng sai chỉ cảnh báo. Xuất đè thì chép nguyên từ file cũ |
| _Lists | (ẩn) | Danh sách thả xuống |

### Hằng số (sheet `Constants`)
Trong flow viết tên thay cho số: `SV01.Cmd.PointNo := P_GAP`, `CMP(Count, C_MAX, >=)`. Sheet cho app biết tên nào có và giá trị bao nhiêu. Lưu ở `project.constants`, chỉ sửa trong Excel. Code: `flow-constants.ts`.
- **Code sinh ra giữ nguyên tên**, không thay bằng số. Hằng số vẫn phải khai báo trong KV STUDIO; app không đọc được bên đó, đổi giá trị thì sửa cả hai nơi.
- **Gợi ý:** gõ tới `:=` trong ô action thì danh sách gợi ý đổi từ biến sang hằng số, kèm giá trị và ghi chú.
- **Cảnh báo:** Generate Code (bước Scope và Result) liệt kê tên không phải biến, cũng không phải hằng số. Không chặn. Chỉ xét chỗ đặt được hằng số: giá trị gán và hai vế của `CMP`; `Bien.TinHieu` thì chỉ xét `Bien`. Xét mọi flow của project trừ flow bị loại khỏi codegen.
- **Thêm vào Excel từ app** *(2026-12-28)*: hộp thoại Sync from Excel có khung "Constants" + nút Add to Excel, cùng chỗ với Struct sheets / Flows (người dùng chốt: chỉ một chỗ, chung với các sheet khác; Generate Code chỉ cảnh báo). Khung hiện khi file chưa có sheet (tạo được cả sheet rỗng), hoặc flow dùng tên chưa khai: mỗi tên một ô tick, bỏ tick tên gõ sai. App ghi tên vào cuối sheet, để trống Value và Comment, không đụng dòng cũ; cùng các kiểm tra như nút Add to Excel khác. Ghi xong app đọc lại file, tên mới nằm ở mục CONSTANTS để Apply. Tên có dấu chấm (`Bien.TinHieu`) là biến chưa khai nên không liệt kê. Code: `VariableWorkbookWriter.Constants.cs`, `wsConstantsHtml` trong `workbook-sync-ui.ts`.
- **Dùng giá trị:** vạch điểm servo ở màn hình Giám sát, và "Đang chờ" (so sánh với số, không hỏi PLC tên hằng số).
- `Points.PointNo` nhận tên hằng số. Cột Name trống thì điểm lấy tên hằng số.
- Tên trùng biến thì biến được dùng, dòng hằng số bị bỏ qua kèm cảnh báo. Value không phải số (`T#2s`) vẫn được nhận tên, nhưng màn hình không dùng giá trị.
- Export / Import project giữ lại; Merge chỉ thêm tên chưa có.

## Quy tắc kiểm tra khi đọc
1. Không trùng khoá; Label không trùng tên struct.
2. DataType là kiểu cơ bản hoặc struct có trong StructData (mọi struct, kể cả struct hệ thống, đều phải có ở đó); lồng ≤ 3 cấp, không vòng.
3. Không lồng struct hệ thống: Unit Station, MacroPort, SystemControl.
4. Tiêu đề cột ở sheet struct là đường dẫn signal lá của struct đó; thiếu cột hoặc ô trống = địa chỉ trống (giống import CSV hiện nay). Label không trùng giữa Variables và mọi sheet struct.
5. Struct lồng (vd `Cyl` trong Gripper) không có cột riêng; chỉ lá có địa chỉ. Variables chỉ chứa biến kiểu cơ bản.
6. Một địa chỉ PLC không dùng hai lần trong cả workbook (Variables, sheet struct và IOMapping tính chung).
7. *(2026-12-05, chưa code)* Source / Targets ở Relations chỉ được là FlowCode có trong Flows, hoặc `Ngoài`. Tên macro ở đây = lỗi.
8. *(2026-12-05, chưa code)* Các kiểm tra thiết kế của Relations (vòng chờ, điều kiện mâu thuẫn, trường hợp chưa khai…): xem DESIGN_FLOW_RELATIONS.md. Không chặn Sync.

Đổi 2026-12-03 (người dùng chốt: "chỉ cảnh báo, vẫn cho phép import"): các quy tắc trên chỉ **cảnh báo** theo sheet + dòng, Sync vẫn chạy. Mỗi cảnh báo nói dòng đó được đọc thế nào (giữ nguyên như ghi / đọc theo mặc định / bỏ dòng). Chỉ **chặn** (không nhập gì) khi không đọc nổi file: thiếu sheet, sai tiêu đề cột (ở sheet struct là cột A/B: Label, Comment), FormatVersion khác số chính, struct lồng vòng (kể cả tự chứa chính nó), file không mở được.

### Sheet struct (định dạng 2.0, 2026-12-03)
- Tên sheet = tên struct. Tên mà Excel không cho (quá 31 ký tự, có `: \ / ? * [ ]`, trùng sheet cố định như `Variables`) thì đổi theo `WorkbookFormat.StructSheetNames`: thay ký tự cấm bằng `_`, cắt còn 31, trùng thì thêm `~2`, `~3`. Writer và reader cùng gọi hàm này theo thứ tự StructData nên luôn khớp. Reader khớp tên sheet với struct trước theo đúng tên (không phân biệt hoa thường), rồi mới theo tên đã đổi.
- Writer chỉ tạo sheet cho struct có biến dùng; struct chỉ nằm lồng (vd Valve) không có sheet. Thêm struct mới làm kiểu biến: tự thêm sheet đặt đúng tên struct, A1 = Label, B1 = Comment.
- Thêm 2026-12-09 (người dùng: thêm sheet bằng tay khó): Sync from Excel có khung "Struct sheets" + nút Add to Excel (giống thêm step members / flows: file không đổi từ lúc đọc, Excel phải đóng file, sao lưu trước).
  - Reader báo `StructsWithoutSheet`: struct trong StructData chưa có sheet, không bị struct khác lồng (hoặc bị lồng nhưng có dòng Variables dùng làm kiểu). Struct hệ thống cũng được liệt kê; người dùng bỏ tick nếu không cần.
  - Reader báo `StructSheets[].MissingColumns`: signal lá chưa có cột (kể cả qua struct lồng: thêm signal vào CylUnit thì sheet Gripper chứa CylUnit cũng thiếu cột).
  - Mỗi mục 1 ô tick (mặc định tick). Add to Excel: sheet mới đặt ngay trước IOMapping, có Label, Comment, đủ cột lá, ghi chú kiểu + comment, tab tím; cột thiếu thêm sau cột cuối cùng, không chèn giữa nên dữ liệu không xê dịch.
  - Sau khi thêm, app viết lại công thức tô đỏ (các định dạng điều kiện có COUNTIF) ở Variables, IOMapping và mọi sheet struct để công thức trùng tính cả sheet/cột mới, và sinh lại StructView. Các sheet khác (sheet ghi chú của người dùng...) để nguyên.
- Sheet không phải sheet cố định, không khớp struct nào: nếu A1 = `Label` thì coi là sheet của một kiểu không có trong StructData (cảnh báo, giữ biến với kiểu = tên sheet, các cột lấy đúng như ghi); nếu không thì bỏ qua (sheet ghi chú của người dùng).
- Cảnh báo ở sheet struct: cột không phải signal (giữ như ghi, tiêu đề tô đỏ khi xuất), cột là struct lồng (bỏ cột), cột lặp (giữ cột đầu), cột không tiêu đề mà có dữ liệu (bỏ cột), Label trống / trùng (bỏ dòng), 2 sheet cùng 1 struct (bỏ sheet sau).
- Dòng ở Variables có DataType là struct: nếu sheet struct đã khai biến đó thì bỏ dòng; nếu chưa thì giữ biến với địa chỉ trống, cảnh báo nên chuyển sang sheet struct. Label có dấu chấm ở Variables (kiểu dòng con của định dạng 1) thì bỏ dòng.
- Đánh dấu đỏ trong Excel: trùng Label và trùng địa chỉ so trên mọi sheet có lúc xuất (công thức COUNTIF qua từng sheet). Sheet struct thêm tay sau khi xuất không nằm trong công thức (thêm qua Sync › Add to Excel thì có); app vẫn cảnh báo khi Sync.
- Không đọc định dạng 1.0 (chỉ có file thử, xuất lại là xong). File mẫu đã sinh lại bằng writer, thêm biến `CY_Lift` để sheet CylUnit có 2 dòng.

## Luồng làm việc
- Đọc: chọn file → C# (host) đọc → mô hình chung → kiểm tra → bảng khác biệt (Struct / Biến / IO; thêm / sửa / xoá; sau này thêm Flow / Quan hệ / Trường hợp) → chọn → Apply.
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

3 sheet quan hệ flow đi theo giai đoạn riêng, xem DESIGN_FLOW_RELATIONS.md. Giai đoạn 1 ở đó (đọc + kiểm tra + danh sách lỗi) dùng chung reader (`VariableWorkbookReader`) và bảng khác biệt (`workbook-sync.ts`) đã làm ở đây.

## File mẫu
[samples/excel/GrafcetStudio_Variables_Template.xlsx](samples/excel/GrafcetStudio_Variables_Template.xlsx) (tạo trong chat 2026-12-02), ví dụ struct theo bộ mẫu CSV cũ (Valve, LimitSw, CylUnit, Gripper; `samples/csv-import` đã xoá ở giai đoạn 5). Có sẵn: validation thả xuống (VarType, Direction từ `_Lists`), tô đỏ ô trùng/sai kiểu, mỗi struct có biến thì có sheet riêng (định dạng 2.0, sinh lại bằng writer 2026-12-03; bản đầu dùng dòng con group trong Variables). Ô địa chỉ tô đỏ khi trùng ở bất kỳ đâu trong workbook. Ví dụ: signal dùng MR100–MR115, IO thật dùng R000–R005 / R500–R502. Có ví dụ struct `Unit Station` (11 signal như app) và biến `UNIT_Main` (MR3000–MR3008, @MR3100, @MR3300).

Sửa 2026-12-02: bản đầu (trong chat) để signal dùng chung địa chỉ R với IOMapping và có cột AppVariable. Đã bỏ cột này và đổi địa chỉ signal sang MR.

## Giai đoạn 1: đã làm
- Code: `src/GrafcetStudio.App/Workbook/` gồm `VariableWorkbook.cs` (mô hình chung, `WorkbookFormat`) và `VariableWorkbookReader.cs`. Test: `src/GrafcetStudio.App.Tests/VariableWorkbookReaderTests.cs` (chạy trên file mẫu và sửa ô trong bộ nhớ để gây từng lỗi).
- `VariableWorkbookReader.Read(path)` mở file với chia sẻ đọc/ghi, nên đọc được khi Excel đang mở file. Kết quả: mô hình + danh sách cảnh báo, hoặc (khi có lỗi chặn) không có mô hình. Mỗi `WorkbookIssue` có cờ `Blocking`; danh sách sắp theo thứ tự sheet rồi dòng.
- `WorkbookVariable.SignalAddresses` của biến struct: khoá là đường dẫn lá tính từ biến (`Cyl.Valve.CoilA`), giống `ProjectVariable.signalAddresses`. Mọi lá đều có khoá; lá không có dòng thì địa chỉ rỗng.

Các điểm tự quyết khi code (cần duyệt):
- So tên, kiểu, VarType, Direction không phân biệt hoa thường; lưu theo cách viết chuẩn (`bool` → `Bool`, tên struct theo dòng StructData đầu tiên, struct hệ thống theo đúng tên hệ thống). So địa chỉ cũng không phân biệt hoa thường. Không kiểm tra cú pháp địa chỉ theo hãng (giống import CSV).
- Label và SignalName theo luật tên của app (`isValidTagName`) nhưng không cho dấu chấm, vì dấu chấm là phân cách đường dẫn. StructName cũng không cho dấu chấm; được có dấu cách chỉ với `Unit Station`.
- (Định dạng 1, đã thay bằng sheet struct) Dòng con trong Variables: DataType được để trống; nếu ghi thì phải khớp StructData. Định dạng 2 không có chú thích riêng cho từng signal của từng biến, vì app không có chỗ lưu.
- Biến kiểu struct hệ thống (vd `Unit Station`) cũng phải có struct đó trong StructData (đã chốt 2026-12-03: mọi struct đều phải liệt kê). Tên signal Unit Station nên giữ đúng như `PROJECT_UNIT_STRUCT_SIGNALS` vì template đọc theo tên; reader không ép điều này. Giai đoạn 2: project cũ còn `unitConfig` thì bảng khác biệt coi các unit đó là mục bị xoá nếu Excel không có, nên cần xuất Excel (giai đoạn 3) trước khi liên kết, chuyển `unitConfig` thành biến Unit Station.
- Cách xử lý từng cảnh báo (từ 2026-12-03):
  - Bỏ dòng: khoá/tên trống, khoá trùng (giữ dòng đầu; nhãn trùng thì bỏ cả các dòng con của nó), StructName trùng tên kiểu cơ bản, dòng con không nằm ngay dưới biến của nó hoặc nằm dưới biến kiểu cơ bản, đường dẫn con lặp lại.
  - Đọc theo mặc định: DataType trống → `Bool`, VarType trống/sai → `Var`, FormatVersion trống → `1.0`; Address ghi trên dòng struct bị bỏ qua.
  - Giữ nguyên như ghi: tên sai luật đặt tên, Platform/Direction ngoài danh sách, DataType không có trong StructData, đường dẫn signal mà struct không có, DataType dòng con không khớp (StructData thắng), lồng quá 3 cấp (phần sâu hơn không bung ra), lồng struct hệ thống, trùng địa chỉ, PLCAddress trống.
  - (Các mục về dòng con ở trên thuộc định dạng 1; định dạng 2 xem mục "Sheet struct".) Biến có kiểu không có trong StructData: các dòng con được lấy đúng như liệt kê (thành `SignalAddresses`), có dòng con thì coi là biến struct. Nhờ vậy xuất rồi Sync ngay không làm mất gì.
- StructData có cảnh báo vẫn kiểm tra Variables (trước đây thì bỏ qua).
- Cột thừa bên phải các cột chuẩn bị bỏ qua (vd cột AppVariable của file cũ). Ô công thức lấy giá trị Excel đã lưu, không tính lại.
- FormatVersion chấp nhận cùng số chính (1.x). Platform: Keyence / Siemens / TwinCAT.

## Giai đoạn 2: đã làm
- Nút: menu Tools › **Sync from Excel**, và nút **📗 Sync Excel** ở bảng Variables. Web gửi `READ_VARIABLE_WORKBOOK` (`path` trống = hỏi chọn file; giai đoạn 4 sẽ gửi sẵn đường dẫn đã liên kết). C# đọc trên luồng nền và trả về `receiveVariableWorkbook` (JSON từ `VariableWorkbookMessage`).
- File có lỗi chặn: modal liệt kê lỗi theo sheet + dòng, không đổi gì. File chỉ có cảnh báo: bảng khác biệt vẫn hiện như thường, kèm khung "⚠ N warning(s)" ở trên (mở sẵn khi ≤ 10 cảnh báo), Apply được.
- Bảng khác biệt (`src/web/ts/editor/workbook-sync.ts`, phần thuần, test bằng `tests/web/workbook-sync.test.js`; giao diện ở `workbook-sync-ui.ts`): 3 nhóm Struct Data / Variables / Physical IO, mỗi dòng là thêm / sửa / xoá kèm chi tiết từng thay đổi. Mỗi dòng có ô chọn, mặc định chọn hết.
- Cảnh báo mục đang dùng, dò ở: action của step (variable, value, sensorRef, complete.sensor), điều kiện transition, IO Mapping, kiểu của biến local trong diagram. Biến bị xoá thì dò theo tên; biến bị bớt signal thì dò theo `Tên.đường_dẫn`; IO bị xoá thì báo nếu đang được map. Apply có mục đang dùng thì hỏi xác nhận trước.
- Apply chạy thử trên bản sao trước. Nếu chọn dở dang làm struct bị trỏ tới mà không còn (từ struct khác, từ biến, hoặc từ biến local của diagram) thì không áp dụng gì và báo lý do. Apply có Undo như các thao tác xoá khác.

Các điểm tự quyết khi code (cần duyệt):
- Biến do Excel quản lý = mọi biến toàn cục trong `variables.imported`, `variables.user`, `excelVars` và `unitConfig`, trừ biến `declarationMode: 'SymbolicBlock'` (trước đây là `ST_<Flow>` của shared flow struct và biến gán vào PLC Block; cả hai đã bỏ, xem DESIGN_FLOW_STRUCT.md); loại này không bao giờ bị sửa hay xoá.
- Biến sửa thì giữ nguyên `id` và chỗ đang nằm; biến mới vào `variables.imported` với `source: 'excel'`. Bản cũ ở `excelVars` hoặc `unitConfig` được chuyển thành biến trong `variables.imported`; nhãn bị trùng ở nhiều chỗ thì gộp lại còn một.
- Struct sửa giữ `id`, nhóm (category) và thư mục; struct mới vào nhóm `cat-other`. Member kiểu struct được ghim lại bằng `nestedTypeId` như hộp thoại Struct Data.
- Kiểu cơ bản so không phân biệt hoa thường (dữ liệu cũ có `BOOL`), tên struct so chính xác.
- IO khớp theo DeviceTag: IO sửa giữ `id` nên giữ mapping; IO xoá thì mất mapping của nó; IO mới được tự dò mapping, mapping đang có không bị đụng. Mapping trỏ tới biến hoặc signal đã bị xoá thì được gỡ (về `unmatched`), không để trỏ vào chỗ không tồn tại.
- Xoá struct mà biến local của diagram còn dùng thì bị chặn (không chỉ cảnh báo), vì kiểu đó sẽ hỏng khi sinh code.

## Giai đoạn 3: đã làm
- Nút: menu Tools › **Export to Excel**, và nút **📗 Export Excel** ở bảng Variables. App hỏi Platform (Keyence / Siemens / TwinCAT; project chưa lưu hãng PLC nên phải hỏi), rồi hỏi chỗ lưu (tên gợi ý `<Project>_Variables.xlsx`).
- Web dựng mô hình từ project (`GrafcetStudioWorkbookSync.buildWorkbook`, cùng phạm vi biến mà Sync quản lý) và gửi `EXPORT_VARIABLE_WORKBOOK`. C# ghi file mới từ đầu (`VariableWorkbookWriter`, ClosedXML) giống file mẫu: README, Meta, StructData, StructView (sinh lại), Variables (dòng signal group theo cấp), IOMapping, `_Lists` ẩn, danh sách thả xuống, tô đỏ chỗ trùng / sai kiểu, cố định dòng tiêu đề, lọc. Meta.UpdatedBy = user Windows, UpdatedAt = ngày xuất.
- Ghi xong, C# đọc lại chính file đó. Có chỗ trái quy tắc thì app liệt kê (file vẫn được ghi, dữ liệu giữ nguyên như trong project); Sync vẫn dùng được, các chỗ này hiện thành cảnh báo.
- Đảm bảo bằng test: đọc file mẫu → ghi → đọc lại ra đúng mô hình cũ; xuất project rồi so với chính nó thì bảng khác biệt trống.

Các điểm tự quyết khi code (cần duyệt):
- Ghi nguyên dữ liệu kể cả chỗ sai (kiểu struct không có, signal không còn trong struct, trùng địa chỉ...) để không mất gì; reader chỉ ra chỗ cần sửa. Địa chỉ của đường dẫn signal mà struct không còn vẫn được ghi thành cột riêng (tiêu đề tô đỏ) ở sheet struct để người dùng thấy.
- Kiểu cơ bản được ghi theo cách viết chuẩn (`BOOL` → `Bool`), Direction chuẩn hoá (`in` → `Input`). VarType trống của signal ghi thành `Var`.
- Struct mà app chỉ ngầm có thì được ghi ra StructData: `Unit Station` (khi có Unit config hoặc biến Unit Station mà project chưa có struct này) và `Cylinder` (khi có biến Cylinder mà chưa có struct, lấy signal mặc định của app). Unit config được ghi thành biến Unit Station.
- Nhãn bị trùng ở nhiều chỗ trong project: chỉ ghi bản đầu tiên (cũng là bản Sync khớp tới).

## Giai đoạn 4: đã làm (2026-12-04)
- Liên kết: `project.workbookLink = { path, platform, fileHash, projectHash, syncedAt }` (kiểu `WorkbookLink` trong `types/project.ts`). `fileHash` = SHA-256 của file lúc đồng bộ lần cuối (đọc ở Sync hoặc ghi ở Export, C# `VariableWorkbookFile`). `projectHash` = `GrafcetStudioWorkbookSync.fingerprint()`: hash của đúng phần Export sẽ ghi (struct, biến, IO thật; không gồm mapping, diagram).
- Tạo liên kết: sau Export, hoặc sau Sync (Apply, hoặc file đã khớp), app hỏi "Link this project to <file>?". Không tự liên kết. Liên kết sang file khác cũng qua câu hỏi này. Bỏ liên kết: nút Unlink.
- Khi đã liên kết:
  - Thanh trạng thái ở bảng Variables và IO Mapping: tên file, hãng, lần đồng bộ cuối, tình trạng lệch, nút Open in Excel / Sync now / Check / Unlink.
  - Sync from Excel đọc thẳng file liên kết (không hỏi file). Export ghi đè file liên kết sau khi xác nhận, dùng hãng đã lưu, sao lưu file cũ trước.
  - Khoá sửa (chỉ xem): ô trong bảng biến thành chỉ đọc, ẩn nút + User Var / Clear Data (Variables, IO Mapping) (nút Import CSV đã bỏ ở giai đoạn 5); Struct Data mở được để xem, không có Save; không tạo / xoá struct, signal, struct hệ thống, import struct. AI không được áp dụng đề xuất create-variable / clone-variable / create-structure. Các hàm sửa đều có chốt chặn (`wbEditLocked`), không chỉ ẩn nút.
  - App không tự tạo struct khi nạp project (`syncStructData` bỏ qua Cylinder / Unit Station / struct sinh từ excelVars).
  - Vẫn sửa được trong app: IO Mapping (nối IO với biến), diagram, unit, thư mục struct. PLC blocks đã bỏ sau giai đoạn 5; biến `ST_<Flow>` đã bỏ 2026-12-06 (biến flow nay ở sheet struct `Flow`).
- Theo dõi file: C# `VariableWorkbookWatcher` (FileSystemWatcher trên thư mục, lọc đúng tên file, gom sự kiện 0,8 s; Excel lưu qua file tạm + đổi tên nên bắt cả Created/Renamed). Thấy lưu và hash khác `fileHash` → toast + mở bảng khác biệt. Nếu không có gì để áp dụng và không có cảnh báo thì chỉ ghi nhận + toast, không mở hộp thoại. Lúc app tự ghi file (Export) thì bỏ qua sự kiện 3 s.
- Sao lưu: mỗi lần Apply từ file liên kết, và trước mỗi lần Export ghi đè file có sẵn, C# chép file vào thư mục `<tên file>_backup` cạnh file, tên `<tên>_yyyyMMdd-HHmmss.xlsx`, giữ 10 bản mới nhất.
- Phát hiện lệch khi mở app (`wbOnProjectLoaded` sau `init`), hoặc bấm Check: so hash file và fingerprint project với lần đồng bộ cuối.
  - Khớp cả hai: không làm gì.
  - Chỉ file đổi: mở bảng khác biệt.
  - Chỉ project đổi: hỏi "Write to workbook" (Export đè) hay "Take the workbook" (mở bảng khác biệt để đưa project về theo file).
  - Cả hai đổi: hỏi "Review workbook changes" (Excel thắng) hay "Overwrite the workbook".
  - Mất file: "Export again" (ghi lại đúng đường dẫn) / "Use another file" (chọn file khác, Sync, rồi hỏi liên kết sang file đó) / "Unlink".
- Host: message `VARIABLE_WORKBOOK_FILE {action: check|open|watch|backup|add…, requestId, path}` → `receiveVariableWorkbookFile({action: status|changed|backup|error, ...})`. `READ_VARIABLE_WORKBOOK` trả thêm `hash`; `EXPORT_VARIABLE_WORKBOOK` nhận thêm `path` (ghi thẳng, không hỏi) và trả `hash`, `backupPath`.
- Test: C# `VariableWorkbookFileTests` (hash, trạng thái, sao lưu giữ 10 bản, watcher bắt lưu kiểu Excel và bỏ qua file khác / lúc tạm dừng); web: fingerprint, drift, link helpers.

Các điểm tự quyết khi code (cần duyệt):
- "File cũ hơn app" trong thiết kế được hiểu là project đổi sau lần đồng bộ cuối mà file không đổi; phát hiện bằng fingerprint của project, không so ngày giờ file.
- Apply một phần (bỏ chọn vài dòng) vẫn ghi nhận đã đồng bộ với file đó; dòng bỏ chọn không bị hỏi lại cho tới khi file đổi. Muốn xem lại thì bấm Sync now.
- Undo một lần Apply cũng trả liên kết về lần đồng bộ trước (cùng một thay đổi), nên lần Check sau sẽ thấy file đổi và mở lại bảng khác biệt.
- Import project (Replace) tạo project mới không có liên kết; liên kết không đi theo file project xuất ra.
- Sao lưu nằm cạnh file Excel (không trong %APPDATA%), để người dùng tự thấy và mở.

## Giai đoạn 5: đã làm (2026-12-04)
- Bỏ hộp thoại import CSV (`showExcelImportModal`, file `excel-import-ui.ts`) và 3 nút mở nó: Tools > Import CSV/Excel, Variables > 📥 Import, IO Mapping > 📥 Import.
- Bỏ nút Variables > ⬇ Export (`gvtExportVariablesCSV`): xuất CSV đúng định dạng import cũ; Export Excel thay thế.
- Bỏ parser `parseUnitCSV`, `parseStructCSV`, `parsePrimitiveCSV`, `parsePhysicalIOCSV`, các hàm `build*CSVRows`, `structLeafPaths` và kiểu kết quả của chúng. Giữ `parseCSV`, `parseSiemensBlockCSV` (import Siemens block không đổi).
- Xoá `docs/samples/csv-import` (mẫu CSV cũ).
- Giữ: `unitConfig` (đọc project cũ, xem TD-007), `excelVars` (nơi Sync lưu biến), import Struct từ JSON (không phải CSV; bị khoá khi liên kết).
- IO Mapping không còn nút nhập Physical IO riêng: Physical IO vào qua Sync from Excel (Tools hoặc bảng Variables).

## Sau giai đoạn 5: bỏ PLC Blocks (2026-12-04)
- Lý do: gán biến vào block đổi biến sang `SymbolicBlock`, làm biến ra khỏi quyền quản lý của file Excel.
- Bỏ nút Variables > PLC Blocks, hộp thoại PLC Block Manager, `parseSiemensBlockCSV`, `project.blocks`, `blockId` của biến, kiểu `PlcBlock` (TS và C#) và phần sinh DB/UDT theo block trong `SiemensDbUdtGenerator`.
- ~~`siemens-db` vẫn sinh UDT shared flow struct và DB `ST_<Flow>`~~: đã bỏ 2026-12-06 cùng shared flow struct (DESIGN_FLOW_STRUCT.md).
- Project cũ: `migrateRemovedPlcBlocks` (store.ts) chạy khi nạp, xoá `project.blocks`, xoá `blockId` và trả biến từng gán block về `AddressMapped`. Test: `tests/web/plc-blocks-migration.test.js`.

## Ghi chú kỹ thuật (đã kiểm tra trong code 2026-12-02)
- `MAX_DEPTH = 3` và `PRIMITIVE_TYPES` (12 kiểu ở trên) nằm ở `src/web/ts/core/struct-nesting.ts`, khớp sheet `_Lists`.
- ClosedXML 0.104.2 đã có trong `src/SimaticML/SimaticML.csproj`; `GrafcetStudio.App` tham chiếu SimaticML nên dùng được ngay, không cần thêm package.
- `src/web/ts/editor/excel-import.ts` và bridge `excelImport` đã gỡ hẳn: phần Struct Data / Variables / Physical IO / Unit Station bỏ ở giai đoạn 5, `parseSiemensBlockCSV` bỏ cùng PLC Blocks, `parseCSV` không còn ai gọi.
