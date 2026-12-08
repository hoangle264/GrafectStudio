# Gộp UDT_FlowData và struct Flow (2026-12-06, đã làm)

## Vấn đề
Trước đây mỗi flow có hai struct chạy song song:

| | UDT_FlowData (shared flow struct của app) | Flow (Excel) |
|---|---|---|
| Khai ở | App, hộp thoại Shared Flow Struct (`project.sharedFlowStruct`) | Excel StructData: Start, Interlock, Skip, Busy, Done, M1–M5 |
| Biến | App tự tạo `ST_<Diagram>` cho mỗi diagram (`source: 'flowStruct'`, `SymbolicBlock`) | Mỗi FlowCode ở sheet Flows là một biến ở sheet struct `Flow` |
| Sinh code | Siemens: UDT + DB `ST_<Flow>` (platform `siemens-db`). Keyence: khai báo kiểu + biến | Không |

Địa chỉ bước thì nhập tay ở thuộc tính diagram: Active word / Complete word (chế độ Word, quá 16 bước dùng thêm `Tag_1`), thanh ghi bước (chế độ Numeric) và Base address (chế độ Bool).

## Quyết định (người dùng chốt 2026-12-06)
1. **Chỉ giữ struct `Flow` trong Excel.** Đã bỏ `project.sharedFlowStruct`, hộp thoại Shared Flow Struct, tên `UDT_FlowData` và biến `ST_<Diagram>`.
2. **Tên biến = FlowCode ở sheet Flows.** Diagram tìm biến của nó qua cột Diagram (ô trống thì Diagram = FlowCode).
3. **Chế độ Word dùng một DWord, tối đa 32 bước.** Bước n là bit n−1, không còn `_1`.
4. **Chế độ Bool vẫn nhập Base address tay.**
5. **Bỏ toàn bộ phần UDT Siemens:** generator `SiemensDbUdtGenerator`, platform `siemens-db` (lựa chọn "Siemens DB/UDT XML" trong hộp thoại sinh code, nhánh push DB trong `SiemensTiaPushOrchestrator`). App không sinh UDT / DB cho struct Flow; biến flow ở TIA do người dùng tạo.
6. Diagram Word / Numeric **không có biến flow thì báo lỗi** khi sinh code.
7. Tên member `ActiveWord`, `CompleteWord`, `StepNo`; `StepNo` kiểu **DInt**.
8. Truy cập bit `F.ActiveWord.17` trên Keyence: người dùng nhận kiểm tra trên KV thật.

## Struct Flow
| Signal | DataType | VarType | Dùng cho |
|---|---|---|---|
| Start, Interlock | Bool | Input | Flow Relations |
| Busy, Done, M1–M5 | Bool | Output | Flow Relations |
| ActiveWord | DWord | Var | Chế độ Word: bit n−1 = bước n đang chạy |
| CompleteWord | DWord | Var | Chế độ Word: bit n−1 = bước n đã xong |
| StepNo | DInt | Var | Chế độ Numeric: thanh ghi bước (10, 20, …) |

- Bỏ `Skip` từ 2026-12-08 (DESIGN_FLOW_RELATIONS_V2.md): bộ mặc định không còn `Skip`. File cũ đã có member `Skip` thì giữ nguyên, không báo lỗi; nó chỉ là một signal thường.
- `FlowRelationsFormat.StepMembers` khai 3 member cuối. Member người dùng đã khai thì không bao giờ bị đổi.
- **Ai thêm 3 member này vào Excel** (người dùng chốt 2026-12-06: không thêm lúc Save ở Flow Relations):
  - **Sync:** reader báo `MissingFlowStepMembers` khi struct Flow có trong StructData mà thiếu member. Hộp thoại Sync hiện khung cảnh báo kèm nút **Add to Excel**: host ghi các dòng thiếu vào cuối StructData (`FlowRelationsWriter.AddFlowStepMembers`, thao tác file `addFlowStepMembers`), có kiểm tra file chưa bị đổi kể từ lúc đọc, không bị Excel khoá, backup trước, rồi Sync đọc lại file. Khung này làm Sync tự mở (không lặng lẽ đóng) dù không có thay đổi nào khác.
  - **Xuất workbook từ app:** struct Flow luôn được ghi đủ 3 member (`VariableWorkbookWriter.WithFlowStepMembers`).
  - **Flow Relations Save:** chỉ khai struct Flow khi file chưa có (lần đầu thêm flow), lúc đó khai đủ cả 3 member; struct Flow đã có thì không đụng tới.
- **Diagram chưa có dòng ở sheet Flows** (nên chưa có biến flow): Sync cũng hiện khung cảnh báo kèm nút **Add to Excel**, thêm dòng Flows và biến struct Flow cho các diagram đó (xem docs/DESIGN_FLOW_RELATIONS.md, mục ＋ Add flows).
- 3 member này không phải tín hiệu quan hệ: Flow Relations không đưa chúng vào danh sách tín hiệu.

## Địa chỉ bước
Diagram `D` có biến flow `F`, lấy theo `project.flowLinks` (Sync từ sheet Flows):

| Chế độ | Siemens | Keyence |
|---|---|---|
| Word, bước n (1–32) | exec `"F".ActiveWord.%X(n−1)`, done `"F".CompleteWord.%X(n−1)` | exec `F.ActiveWord.(n−1)`, done `F.CompleteWord.(n−1)` |
| Numeric | thanh ghi `"F".StepNo` | thanh ghi `F.StepNo` |
| Bool | Base address tay | Base address tay |

- **Member đã gán địa chỉ / label thì dùng đúng giá trị đó** (người dùng chốt 2026-12-06). Ví dụ ở sheet Flow, biến `Aligment` có cột ActiveWord = `st_alg.SqIn.StepIN`, CompleteWord = `st_alg.SqOut.StepOut`: bước n là `st_alg.SqIn.StepIN.(n−1)` / `st_alg.SqOut.StepOut.(n−1)` (Siemens `"st_alg".SqIn.StepIN.%X(n−1)`), và tag gửi C# cũng là label đó. Member để trống mới dùng `F.ActiveWord`. Numeric tương tự với StepNo. Gán vào word thiết bị Keyence 16 bit (`DM100`): bit 16–31 sang word kế tiếp (`DM101.0` … `DM101.15`). Hàm: `flowVariable(project, diagram)` → `{ name, members }`, `flowMemberTag(ref, member)`.
- Bước có địa chỉ đặt tay (`addressManual`) vẫn giữ địa chỉ tay.
- Hai diagram Word / Numeric dùng chung một biến flow là lỗi. Flow bị loại khỏi codegen vẫn giữ biến flow của nó.
- Payload gửi C# `diagram.activeWordTag` / `completeWordTag` = tên member (ví dụ `F.ActiveWord`, Numeric: `F.StepNo`), `activeWord` / `completeWord` để trống, và `flowVariable` = biến flow (hoặc null). C# không còn tự đoán biến `ST_<Name>`.

## Phần đã đổi
**Excel / host (C#)**
- `VariableWorkbook.FlowLinks` (`WorkbookFlowLink(Code, Diagram, Row)`): reader đọc FlowCode + Diagram ở sheet Flows. Sheet thiếu thì danh sách rỗng, không báo gì (FlowRelationsReader đã kiểm tra sheet này).
- README trong file Excel ghi rõ FlowCode + Diagram được Sync vào app.

**Web**
- Sync: mục mới **FLOWS** trong bảng khác biệt (một dòng `flow:links` liệt kê + / ~ / −); Apply lưu vào `project.flowLinks`.
- Mở project cũ: `migrateRemovedSharedFlowStruct` xoá `sharedFlowStruct` và các biến `source: 'flowStruct'`. Nếu struct cũ có member mà struct Flow không có, app hiện thông báo liệt kê các member đó.
- Đã xoá `flow-struct-editor.ts` (cùng bản `.js` được track), dòng struct hệ thống `UDT_FlowData` trong cây Structure, CSS `sfs-*`, `syncFlowStructVariables`.
- Thuộc tính diagram: ở chế độ Word / Numeric hiện **Flow variable**, **Active word / Step register**, **Complete word** để xem, không sửa được; thiếu biến flow thì hiện dòng nhắc. Lưu vẫn được, nhưng có cảnh báo.
- `payload.ts`: `flowVariableName`, `resolveStepAddress(step, diagram, platform, flowVariable)`, `resolveStepVar(diagram, flowVariable)`. `canvas.js` truyền biến flow khi hiện địa chỉ bước.

**Codegen (C#)**
- Bỏ `CodegenPayload.SharedFlowStruct`, `SharedFlowStructSchema` / `Member`, `FlowInfo.StructInstanceName` / `StructTypeName`.
- `KeyenceDeclarationGenerator`: struct Flow khai như mọi struct khác (DWord → DWORD, DInt → DINT).
- `GeneratorContextBuilder`: `flowVariable` lấy từ payload.

**Test**
- C#: thêm member khi Save, đọc FlowLinks, khai báo Keyence struct Flow, `flowVariable` không còn đoán `ST_`. Đã bỏ các test của `SiemensDbUdtGenerator` và shared flow struct.
- Web: `tests/web/flow-struct.test.js` (địa chỉ Word Keyence / Siemens, Numeric, thiếu biến flow, quá 32 bước, Bool không đổi), test Sync cho `flow:links`, test "numeric register reserved" viết lại theo biến flow.

## Ảnh hưởng tới PLC đã có
- Siemens: không còn sinh DB `ST_<Flow>` / UDT. Các flow Word / Numeric dùng tag `"FlowCode".ActiveWord…`, nên trong TIA phải có biến (DB) tên FlowCode với các member đó.
- Keyence: địa chỉ bước Word đổi từ DM tay sang bit của biến struct; Numeric dùng `FlowCode.StepNo`.
- Diagram chế độ Bool không đổi.

## Còn lại
- `ensureFlowAddressConfig` (store.ts) vẫn điền `activeWord = 'DM0'` / `completeWord = 'DM100'` cho diagram cũ. Các trường này không còn được dùng cho Word / Numeric (chỉ để tương thích dữ liệu cũ, export / AI sanitizer vẫn chép qua).
- Chưa thử trên KV thật: bit của DWord trong struct (`F.ActiveWord.17`).
