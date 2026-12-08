# Quan hệ giữa các flow (Relations)

Trạng thái: đã chốt thiết kế (2026-12-05). Giai đoạn 1 và 2 đã code (2026-12-06), thêm phần tạo / sửa quan hệ ngay trong app (2026-12-06), branch `feat/excel-source-of-truth`, chưa commit — xem "Đã làm" cuối file.
Sửa 2026-12-06 (người dùng chốt): **phần quan hệ flow chỉ dùng để thiết kế, không dùng để sinh code.** Đã bỏ giai đoạn sinh code liên động, luật "Relations sở hữu Start / Interlock / Skip" và việc sửa template Skip khỏi tính năng này.
Chốt thêm 2026-12-06: (1) flow vẫn là biến kiểu struct `Flow`; (2) app đọc thẳng từ file mỗi lần xem, không lưu vào project; (3) có nối flow với diagram (cột Diagram, tuỳ chọn); ưu tiên cao nhất là phần hiển thị quan hệ phải dễ hiểu.
**Bản v2 (2026-12-08): [DESIGN_FLOW_RELATIONS_V2.md](DESIGN_FLOW_RELATIONS_V2.md)** — thêm cột `OrGroup`, **bỏ `Skip`**, giao diện kiểu node. Chỗ nào hai file khác nhau thì theo v2; các đoạn nói về Skip dưới đây là lịch sử.
Liên quan: [DESIGN_EXCEL_SOURCE_OF_TRUTH.md](DESIGN_EXCEL_SOURCE_OF_TRUTH.md) (3 sheet mới nằm trong file đó).
Nguồn thiết kế: artifact "Quan hệ flow demo" (https://claude.ai/artifact/5bYdZKXEghK51zVEov7wzs) + file `Quan he Flow v2.xlsx` (05/12/2026, ở OneDrive\Documents của người dùng, không nằm trong repo).

## Mục đích

Phục vụ **thiết kế** quy trình máy — nghĩ và kiểm tra liên động giữa các flow *trước khi* vẽ GRAFCET.
Không phải tính năng để xem lại hay bàn giao, và **không sinh code**.

Luồng: gõ trong Excel **hoặc tạo ngay trong app** → app kiểm tra, báo lỗi thiết kế → xem lưu đồ từng flow. Sau đó người lập trình tự vẽ GRAFCET / viết liên động theo thiết kế đã kiểm tra.

Giá trị nằm ở **bắt lỗi thiết kế** (vòng chờ, điều kiện mâu thuẫn, trường hợp quên xử lý…), không nằm ở đồ thị.

## Flow là gì

1 flow = **1 diagram Macro**. Ví dụ: `VC` (vận chuyển), `T1`…`T4` (các trạm).

Mỗi flow có các tín hiệu quy ước: `Start`, `Interlock` (đầu vào), `Busy`, `Done` (đầu ra) và mốc `M1`…`M5`. (`Skip` bỏ từ v2.)

Flow là **biến kiểu struct `Flow`** (chốt 2026-12-06): struct `Flow` khai ở StructData, `VC`, `T1`… là biến ở sheet struct `Flow` (1 dòng / flow). Tín hiệu dùng được của một flow = các signal của struct `Flow`. Từ 2026-12-06 struct này thay luôn shared flow struct `UDT_FlowData` / `ST_<Diagram>` của app, và chứa địa chỉ bước của chế độ Word / Numeric (xem DESIGN_FLOW_STRUCT.md).

Tín hiệu ngoài (`X_CoSP_T2`, `HMI_Bypass_T2`…) vẫn là biến thường trong file Excel, cột Comment là ý nghĩa, nên **không cần sheet "Tín hiệu" riêng**. Dòng quan hệ dùng tín hiệu không có trong file → báo lỗi (bắt gõ sai tên).

## Ranh giới với Orchestrator

|  | Orchestrator | Relations |
|---|---|---|
| Phạm vi | **Bên trong** 1 diagram Macro | **Giữa** các diagram Macro |
| Nguồn dữ liệu | Vẽ trên canvas | Gõ trong Excel, hoặc tạo trong app rồi ghi vào Excel |
| Ghi vào biến | Macro step, `Enable` của macro | **Không ghi gì** — chỉ là mô tả thiết kế |
| Đầu ra | Orchestrator .hbs | Danh sách lỗi thiết kế + lưu đồ, không có code |

**Luật:**
- `Source` và `Targets` ở sheet Relations chỉ được là mã flow có trong sheet Flows (hoặc `Ngoài`). Ghi tên macro vào đó → báo lỗi.
- `Enable` của macro không được xuất hiện trong Relations.

Vì Relations không sinh code, diagram vẫn được ghi `*.Start` / `*.Interlock` / `*.Skip` như bình thường; app không cấm.

## Dữ liệu — 3 sheet thêm vào file source-of-truth

| Sheet | Cột | Ghi chú |
|---|---|---|
| Flows | FlowCode, Name, Task, Comment, Diagram | Task = "Việc chính" của file v2 (mô tả, chữ tự do). Diagram (tuỳ chọn, thêm 2026-12-06) = tên diagram Macro của flow; trống = diagram trùng tên FlowCode |
| Relations | Case, Source, Signal, OnOff, Targets, Var, Comment, OrGroup | Xem quy tắc dưới. OrGroup (tuỳ chọn, v2) |
| Cases | Case, When, Required | Case = trường hợp cần xử lý (edge case) |

Đối chiếu file v2: `Flow` (Mã flow, Tên flow, Việc chính) → Flows; `Quan hệ` (Trường hợp, Nguồn, Tín hiệu, ON/OFF, Flow sau, Biến, Ghi chú) → Relations; `Trường hợp` (Trường hợp, Khi nào xảy ra, Hệ thống phải làm gì) → Cases; `Tín hiệu` bỏ (tín hiệu ngoài là biến). Các cột tự tính của v2 (Diễn giải, Logic, cột phụ, Start khi / Interlock khi / Skip khi / Ảnh hưởng tới, Số dòng, Biến liên quan) không đưa sang.

Quy tắc sheet Relations:
- **`Targets` cho nhiều đích**, cách nhau bằng dấu phẩy: `T1,T2,T3,T4`. Nhờ vậy 26 dòng của bản v2 còn ~11 dòng.
- `Source` = mã flow, hoặc `Ngoài` cho tín hiệu bên ngoài.
- `OnOff` = `ON` / `OFF`; `OFF` nghĩa là NOT. Trống = ON (như file v2).
- `Var` chỉ nhận `Start`, `Interlock` (v2: `Skip` báo lỗi).
- `Case` trống = Bình thường.
- **`Case` là nhóm OR**: các dòng cùng Case AND với nhau, các Case khác nhau OR với nhau. Interlock luôn ghép AND (đúng cho mọi trường hợp), như file v2.
  Ví dụ: `T1.Start ← VC.Done OR [Lần đầu] Auto_LanDau`.
- **`OrGroup`** (v2): trong cùng Target, Var, Case, các dòng cùng OrGroup OR với nhau rồi AND với phần còn lại: `Target.Var = OR theo Case ( AND theo nhóm ( OR các dòng trong nhóm ) )`.
- **Không đưa cột tự tính vào Excel** (Diễn giải, Logic, các cột phụ). Muốn xem thì để app hiện. Excel càng ít công thức càng dễ sửa tay.

## Kiểm tra khi đọc (danh sách lỗi thiết kế)

Phần đáng tiền nhất của tính năng. Đã chạy được trong bản demo, giữ lại nguyên:

**Lỗi**
1. Nguồn hoặc đích không có trong sheet Flows.
2. `Var` không phải Start / Interlock (v2: `Skip` cũng báo lỗi này).
3. `OnOff` không phải ON / OFF.
4. Trường hợp dùng ở Relations mà chưa khai ở sheet Cases.
5. Tín hiệu chưa khai báo (không phải Done/Busy/mốc của flow và không có trong file).
6. **Vòng chờ** — tìm bằng SCC (Tarjan): mọi flow trong vòng đều chờ một flow khác trong vòng, không trường hợp nào cho chạy trước. Báo kèm đường đi của vòng.

**Cảnh báo**
7. Dòng chưa đủ thông tin.
8. Flow tự chờ chính nó.
9. **Điều kiện mâu thuẫn**: Start và Interlock vừa cần `X` vừa cần `NOT X`; hoặc vừa cần `X.Done` vừa cần `X.Busy`. (v2: chỉ xét dòng đứng một mình trong nhóm OR của nó.)
10. Trường hợp đã khai mà chưa có quan hệ nào.
14. (v2) OrGroup chỉ có một dòng: nhóm đó chỉ là AND, có thể gõ nhầm.
15. (v2) OrGroup luôn đúng: cùng nhóm có `X.S` và `NOT X.S`.

**Lưu ý**
11. ~~Flow có Skip: nhắc bật các mốc mà flow khác đang chờ.~~ Bỏ ở v2 (bỏ Skip).
12. Flow không có điều kiện Start.
13. ~~Tín hiệu khai báo mà chưa dùng.~~ Đổi 2026-12-06: flow không nằm trong quan hệ nào (sheet Tín hiệu đã bỏ).

Báo đúng sheet + dòng. Vì không sinh code, **lỗi thiết kế không chặn Sync**: Struct / Biến / IO vẫn áp dụng như thường; lỗi chỉ hiện trong danh sách để sửa thiết kế. Chỉ chặn khi không đọc nổi 3 sheet (thiếu sheet, sai tiêu đề cột), giống luật Excel hiện tại.

## UI

Ba phần, **không có đồ thị toàn máy**:

| Phần | Việc | Chi phí |
|---|---|---|
| ~~Bảng khác biệt~~ | Bỏ 2026-12-06: không lưu vào project nên không có gì để so | — |
| Danh sách lỗi | 13 mục kiểm tra ở trên, bấm vào để tới đúng flow | Nhỏ |
| **Lưu đồ 1 flow** | Chọn 1 flow, vẽ nó + láng giềng trực tiếp theo **3 cột cố định**: nguồn \| flow \| đích | Nhỏ |

Vì sao lưu đồ 1 flow thay cho đồ thị toàn máy:

| | Đồ thị toàn máy | Lưu đồ 1 flow |
|---|---|---|
| Số khối | Tăng theo số flow, không kiểm soát được | Luôn nhỏ: 1 + láng giềng |
| Layout | Cần dagre | 3 cột cố định, tự tính |
| Kéo / phóng to | Cần | Không cần |
| Khi thiết kế | Phải tìm flow đang nghĩ | Đúng flow đang nghĩ |
| Code | Nhiều | ~1/5 |

Lúc thiết kế thì nghĩ **từng flow một**, nên dạng này khớp việc thật. Đồ thị toàn máy chỉ hữu ích khi giải thích cho người khác — việc hiếm hơn, và nó chính là chỗ gây rối ở bản demo (16 dây dồn giữa VC và 4 trạm).

Nếu sau này làm đồ thị toàn máy, luật bắt buộc: **1 cặp flow = 1 dây**, bấm vào mới mở ra các dòng bên trong.

**Không làm**:
- Sinh code liên động từ Relations (bỏ 2026-12-06).
- Tab mô phỏng / chạy thử. Đã bỏ hướng mô phỏng trên canvas từ 10/2026, thay bằng nối PLC thật.

## Skip

Bỏ ở v2 (2026-12-08): người dùng không dùng. `Var = Skip` báo lỗi check 2; struct Flow mặc định không còn member `Skip` (file cũ có thì giữ, chỉ là signal thường).

## Giai đoạn

1. **3 sheet + đọc + kiểm tra + danh sách lỗi.** Riêng bước này đã đủ dùng cho việc thiết kế.
2. **Lưu đồ 1 flow.**
3. Đồ thị toàn máy — chỉ làm nếu lúc đó còn thấy cần.

## Ghi chú

- File source-of-truth là 1 file / 1 hãng PLC, nhưng **quan hệ flow không phụ thuộc hãng**. Khi xuất file cho hãng khác thì 3 sheet này copy nguyên.
- Mô hình dữ liệu của bản demo giữ nguyên; phần bỏ đi là đồ thị toàn máy, tab chạy thử, sheet Tín hiệu, các cột tự tính, và (2026-12-06) phần sinh code.

## Câu hỏi đã chốt (2026-12-06)

1. Flow có là biến kiểu struct `Flow` không? → **Có.** Lúc đầu chốt đi song song với `ST_<Diagram>`; ngày 2026-12-06 đã gộp, chỉ còn struct `Flow` (DESIGN_FLOW_STRUCT.md).
2. Có lưu 3 sheet vào project không? → **Không** (phương án b): đọc thẳng từ file mỗi lần xem.
3. Có nối FlowCode với diagram không? → **Có**: cột Diagram tuỳ chọn ở sheet Flows, trống = diagram trùng tên FlowCode.

## Đã làm (2026-12-06): giai đoạn 1 + 2

- C#: `src/GrafcetStudio.App/Workbook/FlowRelations.cs` (mô hình, `FlowRelationsFormat`), `FlowRelationsReader.cs` (đọc 3 sheet + 13 kiểm tra), `FlowRelationsMessage.cs` (JSON cho web). Host: message `READ_FLOW_RELATIONS {requestId, path}` (path trống = hỏi chọn file) → `receiveFlowRelations(...)`. Test: `FlowRelationsReaderTests` (ví dụ 4 trạm + vận chuyển của file v2, mỗi test phá 1 luật).
- Web: `src/web/ts/editor/flow-relations.ts` (phần thuần: dựng lưu đồ 1 flow, câu diễn giải, dòng logic, nối diagram; test `tests/web/flow-relations.test.js`), `flow-relations-ui.ts` (cửa sổ). Mở bằng menu **Tools › Flow Relations**; đọc file Excel đã liên kết, chưa liên kết thì hỏi file.
- Cửa sổ: cột trái là danh sách flow (số lỗi / cảnh báo từng flow), mục All findings, danh sách Cases kèm số dòng dùng. Bên phải là flow đang chọn:
  - Lưu đồ 3 cột: **X WAITS FOR** (thẻ START / MAY RUN only while / SKIPPED when, mỗi Case một khối, giữa các khối có chữ OR) | khối flow với chân Start / Interlock / Skip và chân tín hiệu ra | **WAITING ON X** (các flow chờ nó). Dây cong nối thẻ → chân, màu theo Var (Start xanh lá, Interlock cam, Skip tím; tín hiệu ngoài xanh dương). Bấm mã flow nào thì chuyển sang flow đó.
  - Gộp cho dễ đọc: cùng một tín hiệu của nhiều flow trong một khối AND hiện thành 1 dòng ("T1 T2 T3 T4 are all done", "none is running"); các flow chờ theo đúng cùng một cách hiện chung 1 thẻ.
  - **IN WORDS**: đọc quan hệ thành câu. **LOGIC**: `T1.Start = VC.Done OR Auto_LanDau`. **FINDINGS FOR X**: lỗi liên quan tới flow này.
  - Nút: Open diagram (đóng cửa sổ, mở diagram), Reload, Open in Excel, Other file…. File liên kết được lưu thì cửa sổ tự đọc lại.
  - Bố cục (chỉnh 2026-12-06 theo góp ý "nhiều chỗ trống mà nội dung dồn lên trên"): lưu đồ chiếm hết chiều cao còn lại, 3 cột nằm giữa theo chiều dọc, chữ / thẻ / khối flow to hơn; IN WORDS, LOGIC, FINDINGS nằm dưới cùng. Khoảng cách cột co theo độ rộng cửa sổ. Màn hình trống (chưa có flow) đặt giữa cửa sổ.
- Xuất Excel: 3 sheet được **chép nguyên từ file cũ** khi ghi đè (vì project không giữ chúng); file mới thì có 3 sheet trống kèm tiêu đề và danh sách thả xuống (Var, OnOff). README của file có mục hướng dẫn. Reader biến bỏ qua 3 sheet này (tên dành riêng).

Các điểm tự quyết khi code (cần duyệt):
- Nguồn ngoài nhận `External` (chuẩn), `Ngoài`, `Ngoai`, `Ext`, không phân biệt hoa thường. Tín hiệu ngoài là biến cơ bản (theo Label) hoặc signal của biến struct viết `Label.đường_dẫn` (vd `CY_Push.Valve.CoilA`).
- Case trống = dòng đầu tiên của sheet Cases (giống file v2), không có Cases thì là `Normal`.
- Kiểm tra 6 (vòng chờ): chỉ điều kiện **ON trên tín hiệu của flow** mới là "chờ" (Done / Busy / Mn = ON); OFF và tín hiệu ngoài không chờ ai. Flow chạy được nếu mọi Interlock "chờ" của nó trỏ tới flow chạy được, và có ít nhất 1 Case Start mà mọi điều kiện "chờ" trỏ tới flow chạy được (lặp tới khi không đổi). Flow kẹt mà chờ nhau → lỗi vòng chờ kèm đường đi; flow kẹt vì chờ flow trong vòng → lỗi riêng "can never start". Skip không tính là cách để chạy.
- Kiểm tra 13: sheet Tín hiệu đã bỏ nên "tín hiệu khai báo mà chưa dùng" không còn nghĩa (báo mọi biến chưa dùng sẽ quá nhiều). Đổi thành "flow không nằm trong quan hệ nào".
- Kiểm tra 9 xét từng Case Start cộng với toàn bộ Interlock; Skip không xét.
- Lỗi đọc dòng (1, 2, 3, nguồn sai) thì bỏ dòng khỏi lưu đồ; đích sai thì chỉ bỏ đích đó. Lỗi 4 (Case chưa khai) và 5 (tín hiệu chưa khai) vẫn giữ dòng để vẫn thấy ý thiết kế.
- FlowCode không phải biến kiểu `Flow`, hoặc StructData không có struct `Flow` → lỗi (số 0, không thuộc 13 mục). Không có struct `Flow` thì dùng bộ tín hiệu mặc định để vẫn vẽ được.
- Chữ trong app (nhãn, câu diễn giải, lỗi) bằng tiếng Anh như phần còn lại của app; tên flow, Case, comment giữ nguyên như gõ trong Excel.

## Đã làm (2026-12-06): tạo và sửa quan hệ trong app

Lý do: file chưa có quan hệ nào thì cửa sổ mở ra trống. Người dùng chốt: **ghi thẳng vào file Excel** (file vẫn là nguồn duy nhất, project vẫn không lưu gì) và **flow chọn từ các diagram Macro** của project.

- Cách làm: sửa trong app là **bản nháp**. Mỗi lần sửa, host kiểm tra lại bản nháp (cùng 13 mục, `CHECK_FLOW_RELATIONS`), lưu đồ và lỗi cập nhật ngay. Bấm **💾 Save to Excel** mới ghi vào file (`SAVE_FLOW_RELATIONS`). Có dấu "● Unsaved", nút Discard; đóng / Reload / Other file khi còn nháp thì hỏi lại.
- Tạo được:
  - **＋ Add flows…**: tick các diagram Macro (hoặc Main) chưa là flow. FlowCode = tên diagram đổi ký tự lạ thành `_` (bắt đầu bằng số thì thêm `F_`); khi mã khác tên thì cột Diagram ghi tên diagram. Name = mô tả của diagram.
  - **Sheet Flows phải có mọi flow** (người dùng chốt 2026-12-06): mọi diagram Macro / Main là một flow, kể cả flow chưa có quan hệ nào. Hộp thoại Sync from Excel liệt kê các diagram chưa có dòng ở sheet Flows, kèm nút **Add to Excel** (`FlowRelationsWriter.AddFlows`, thao tác file `addFlows`). Dòng được thêm giống hệt nút ＋ Add flows ở trên; host chỉ ghi nối vào cuối sheet (dòng đã có không đổi, trùng FlowCode thì bỏ qua), khai biến struct Flow cho flow mới, kiểm tra file chưa đổi kể từ lúc đọc / không bị Excel khoá, backup trước, rồi Sync đọc lại file. Sync tự chạy (lúc lưu file, lúc mở app) không mở hộp thoại chỉ vì việc này; nó chỉ nhắc trong thông báo "matches the project".
  - **＋ Start / ＋ Interlock / ＋ Skip** dưới cột "X WAITS FOR": chọn nguồn (flow khác hoặc External), tín hiệu (signal Output của struct `Flow`; External thì gõ tên biến, có gợi ý từ file), ON/OFF, Case (bình thường / có sẵn / Case mới), "Also for" (áp cho thêm flow khác trên cùng dòng), Comment.
  - **＋ A flow that waits on X** dưới cột "WAITING ON X": chọn các flow chờ, Var, tín hiệu của X, ON/OFF, Case.
  - **＋ Add case…** (Name / When / Required); **✎ Edit** flow (Name, Task, Comment, Diagram).
- Xoá: ✕ trên một điều kiện = bỏ flow này khỏi Targets của các dòng đó (dòng hết đích thì xoá dòng); ✕ trên một dòng ở cột phải = các flow đó không chờ nữa; **Remove** flow = xoá flow, các dòng nó là nguồn, và bỏ nó khỏi mọi Targets (biến và diagram giữ nguyên); ✕ ở Case chưa dùng (không xoá được Case bình thường).
- Ghi file (`FlowRelationsWriter`):
  - Từ chối nếu file đã đổi sau lần đọc (so SHA-256), hoặc file đang mở trong Excel (bị khoá) → báo "đóng file trong Excel rồi Save lại", bản nháp giữ nguyên.
  - Sao lưu trước khi ghi (thư mục `<tên>_backup`, như Export).
  - Chỉ ghi từng ô của 3 sheet: dòng đọc từ file giữ nguyên số dòng (cột khác và định dạng không đụng tới), dòng mới thêm vào cuối, dòng bị xoá trong app thì xoá dòng. Thiếu sheet thì tạo (trước `_Lists`). Cột Diagram chỉ thêm tiêu đề khi có dòng cần.
  - Mỗi flow phải là biến struct `Flow`: StructData chưa có struct `Flow` thì thêm bộ mặc định (Start / Interlock / Skip Input; Busy / Done / M1…M5 Output; Bool); flow chưa có biến cùng tên thì thêm 1 dòng vào sheet struct `Flow` (tạo sheet nếu thiếu).
- Khi kiểm tra bản nháp, thiếu biến cho flow mới hoặc thiếu struct `Flow` **không** báo lỗi (vì Save sẽ thêm).
- Sau khi Save: file đổi nên Sync from Excel chạy như mọi lần lưu file. Nếu Save vừa thêm struct / biến `Flow` thì Sync hiện các thay đổi đó để Apply vào project; chỉ đổi 3 sheet thì Sync báo "matches the project". Cửa sổ Flow Relations không tự đọc lại do chính lần lưu của nó (so hash), và không đọc đè lên bản nháp.
- Test: C# `FlowRelationsWriterTests` (sửa / thêm / xoá dòng, file chưa có sheet, struct + biến `Flow`, file đổi, file khoá, backup, JSON từ web); web `tests/web/flow-relations.test.js` (các hàm sửa: `addFlows`, `diagramsToAdd`, `removeFlow`, `removeTargets`, `addRelation`, `addCase`…).

Các điểm tự quyết (cần duyệt):
- Dòng mới ghi Case **trống** cho Case bình thường. Thêm Case mới khi sheet Cases đang trống thì ghi Case bình thường lên trước (vì dòng đầu Cases là nghĩa của Case trống).
- Biến `Flow` mới đặt ở sheet struct `Flow`, Comment = Name. Không ghi địa chỉ.
- Lưu vẫn được khi còn lỗi thiết kế (đây là bản thiết kế dở dang); lỗi vẫn hiện trong app.
- Tín hiệu ngoài gõ tên chưa có trong file vẫn báo lỗi như khi đọc: cần khai biến đó trong Excel.

## Đã làm (2026-12-06): chia máy thành cụm (Group)

Người dùng hỏi có tạo được "nhiều phiên bản" quan hệ không, vì một máy thường có nhiều mối liên hệ. Đã chốt: chia **theo cụm / khu vực máy** (cụm cấp phôi, cụm ép…) cho mỗi phần nhỏ, dễ nhìn; lưu bằng **một cột thêm**, không thêm sheet. (Chế độ máy như Auto / Về gốc, hay nhiều phương án thiết kế để so sánh: không làm.)

- Dữ liệu: cột **F `Group`** ở sheet Flows, tuỳ chọn, trống = không thuộc cụm nào. Cột nằm ở Flows chứ không ở Relations, vì cụm là thuộc tính của flow; quan hệ giữa hai flow khác cụm vẫn là một dòng Relations bình thường. Không có sheet khai báo cụm: tên cụm lấy từ chính cột Group, thứ tự là thứ tự xuất hiện trên sheet Flows.
- Cột Diagram (E) và Group (F) giờ độc lập nhau: cột nào có đúng tiêu đề thì đọc cột đó. Khi ghi, tiêu đề được thêm vào ô trống nếu có dòng cần; ô tiêu đề đang chứa chữ khác thì không ghi vào cột đó.
- **Kiểm tra vẫn chạy trên cả máy** (vòng chờ có thể đi qua nhiều cụm). Cụm chỉ để chia màn hình.
- Giao diện:
  - Cột trái xếp flow theo cụm; mỗi cụm có một dòng tiêu đề (số flow, số lỗi), bấm vào để mở trang cụm. Flow không có cụm nằm cuối, dưới "No group". Khi không flow nào có cụm, danh sách giữ như cũ.
  - **Trang cụm**, 3 cột như lưu đồ flow: **WAITS ON** (cụm này chờ flow nào của cụm khác, và chờ tín hiệu ngoài nào) | **IN THIS GROUP** (các flow trong cụm, mỗi flow kèm câu "starts when…") | **OTHER GROUPS WAITING ON IT**. Mỗi dòng đọc là "VC is done → Start of T1 T2"; các nguồn cùng tín hiệu gộp thành một dòng ("T1 T2 are all done → Start of VC"). Bên dưới là lỗi của các flow trong cụm.
  - Trên trang flow, nhãn cụm nằm cạnh tên flow (bấm vào để mở trang cụm). Mã flow thuộc cụm khác hiện viền nét đứt kèm tên cụm.
  - Sửa: ô Group trong form ✎ Edit flow và form Add flows (gợi ý các cụm đã có; mở form từ trang cụm thì điền sẵn tên cụm đó); nút ✎ Rename ở trang cụm (đổi tên cho mọi flow trong cụm; trùng tên cụm khác thì gộp hai cụm).
- Gán cụm hàng loạt: nút **▦ Group flows by area… / Groups…** ở cột trái mở form liệt kê mọi flow, mỗi flow một ô Group.
- Thu gọn / mở cụm: mũi tên ▾/▸ ở dòng tiêu đề cụm, thêm "Expand all / Collapse all" cạnh chữ FLOWS. Cụm thu gọn vẫn hiện flow đang xem. Các khung IN WORDS, LOGIC, FINDINGS ẩn / hiện bằng cách bấm tiêu đề khung (khung FINDINGS ẩn vẫn hiện số lỗi). Lựa chọn được nhớ giữa các lần mở (localStorage `gf2-flow-relations-view`, không ghi vào project hay Excel).
- Test: C# `Read_GroupColumn_IsOptionalAndIndependentOfDiagram`, `Apply_AddsTheGroupHeaderWhenNeeded_AndNeverWritesOverAnotherColumn`; web `groupList`, `groupLinks`, `mergeGroupLinks`, `renameGroup`.

## Đã làm (2026-12-06): trang toàn máy (Whole machine)

Người dùng hỏi có trang tổng kiểu FL1 → FL2 → FL3 → FL4 không. Đây là "giai đoạn 3: đồ thị toàn máy" để dành từ trước; làm theo luật đã ghi: **1 cặp flow = 1 dây**.

- Mở bằng mục **◈ Whole machine** trên cùng cột trái.
- Bố cục tự tính, không cần kéo thả: flow xếp cột từ trái sang phải theo thứ tự Start (flow nằm bên phải mọi flow mà Start của nó chờ; chỉ tính điều kiện Start ON trên tín hiệu flow). Vòng chờ được cắt theo kiểu Eades: flow không chờ ai đặt trái, flow không ai chờ đặt phải, còn lại chọn flow có (số flow chờ nó − số flow nó chờ) lớn nhất, hoà thì flow ít bị chờ hơn rồi thứ tự sheet. Flow không chờ flow nào được kéo sang sát bên trái flow đầu tiên chờ nó (không luôn nằm cột 1) để dây ngắn. Trong một cột, flow được xếp gần các flow nối với nó ở cột trước cho ít dây cắt nhau.
- Dây: mỗi cặp flow một dây, mũi tên ở đầu flow phải chờ; hai flow chờ lẫn nhau thì mũi tên hai đầu. Màu theo Var (Start xanh lá liền, Interlock cam gạch, Skip tím chấm; nhiều Var thì dây đậm hơn, màu theo Var đầu). Dây trong vòng chờ (lỗi 6) và khung các flow đó tô đỏ. Sang cột kế bên: dây thẳng; qua nhiều cột: vòng lên trên các hộp; cùng cột: vòng bên phải; quay ngược: vòng phía dưới. Các đầu dây trên cùng một cạnh hộp được dàn đều dọc cạnh đó (xếp theo vị trí đầu kia) để mũi tên không chồng lên nhau.
- Rê chuột lên dây: hiện các dòng Relations của cặp đó. Rê lên một flow: các dây không chạm flow đó mờ đi. Bấm flow: mở trang flow.
- Bật / tắt dây Start, Interlock, Skip bằng các nút trong chú thích (được nhớ như các lựa chọn ẩn / hiện khác). Bố cục không đổi khi tắt dây.
- Tín hiệu ngoài không vẽ ở trang này (xem trong trang flow / trang cụm).
- Khi flow có Group: mỗi cụm là một dải khung gạch có tên cụm (bấm tên để mở trang cụm); các cột vẫn thẳng hàng giữa các dải. Dòng **Groups** dưới chú thích có ô ✓ cho từng cụm: bỏ chọn thì ẩn cụm đó, bố cục tính lại trên các flow còn lại (dây tới cụm bị ẩn cũng ẩn). Lựa chọn được nhớ (`ovg-<tên cụm>` trong `hidden`).
- Test: web `overview` (chuỗi xếp đúng thứ tự dù sheet xếp lộn, Interlock quay ngược là dây ngược, vòng chờ vẫn vẽ, bố cục máy thật Inspection/InFeed, flow nguồn nằm sát flow chờ nó).
