# Đánh dấu thay đổi trong code sinh ra (Output diff)

Trạng thái: đã chốt thiết kế (2026-12-05). Đã code cả 3 giai đoạn (2026-12-06), chỉ Keyence; chưa thử với KV Studio thật. Cách ghép rung và màn hình đổi ngày 2027-01-02, xem [Ghép rung theo step rời đi](#ghép-rung-theo-step-rời-đi-2027-01-02); chỗ nào ở dưới khác với mục đó thì mục đó đúng.

## Vấn đề thật

Thêm hoặc sửa 1 step trong flow thì ở phần output **không biết đoạn nào đã thay đổi để copy**. Cách đang làm: xoá hết output trong chương trình PLC rồi dán lại toàn bộ. Mất thời gian, trong khi thay đổi thật chỉ nhỏ.

Mục tiêu: **chỉ hiện và copy đúng những rung cần thay.**

## Mốc so sánh: bản "đã nạp PLC"

Không so với lần gen trước, vì có thể gen nhiều lần mới nạp một lần — so với lần gen trước sẽ thiếu thay đổi.

- Thêm nút **"Đánh dấu đã nạp"**: app lưu bản output hiện tại làm mốc, kèm ngày giờ.
- Mốc lưu theo project.
- Chỗ này cũng là nơi hợp lý để ghi **hash phiên bản chương trình** (ý tưởng ghi hash vào 1 ô DM cố định, bàn 10/2026).

## Khoá rung — điểm then chốt

So sánh theo **từng rung**, không theo từng dòng text. Mỗi rung cần một khoá ổn định:

| Kiểu rung | Khoá |
|---|---|
| Rung theo output (OR các step) | **Tên coil** |
| Rung theo step | **ID step** |

Cả 2 kiểu đều dùng, tuỳ thiết bị.

**Không dùng địa chỉ làm khoá** — địa chỉ đổi khi chạy lại thứ tự step.
**Không dùng comment trong .hbs làm khoá** — comment là phần trình bày; sau này đổi cách viết comment thì phần so sánh hỏng mà không báo lỗi.

Khoá lấy từ **C# lúc dựng context**, đúng nguyên tắc đã chốt: .hbs chỉ lo trình bày, domain logic ở C#.

Vì vậy generator phải **trả về danh sách rung kèm khoá** (dữ liệu có cấu trúc), không chỉ một khối text như hiện nay. Đây là phần việc chính của tính năng.

Điều kiện thuận lợi: quy ước **1 network = 1 coil** đã theo sẵn, nên "1 rung = 1 đơn vị copy" là tự nhiên.

## Về việc dồn địa chỉ

Chạy lại thứ tự step → các step phía sau đổi bit → mọi rung dùng các step đó cũng đổi. Chấp nhận cách này (không giữ địa chỉ cố định).

Chấp nhận được vì **chuẩn Keyence của công ty: mỗi flow chiếm 1 double word riêng**. Nên thay đổi chỉ nằm trong flow bị sửa và các output dùng step của flow đó — không lan ra cả chương trình. Không còn phải xoá hết output.

Hệ quả: sau khi sửa 1 step, gần như **cả phần step logic của flow đó đều đổi** → cần nút "Copy cả flow", xem phần Hiển thị.

## Hiển thị

Mỗi rung so với mốc "đã nạp" được gắn 1 nhãn:

| Nhãn | Nghĩa | Việc phải làm |
|---|---|---|
| 🟢 Mới | Chưa có trong bản đã nạp | Dán thêm vào PLC |
| 🟡 Đổi logic | Điều kiện thật sự thay đổi | Dán đè, nên kiểm tra kỹ |
| 🔵 Chỉ đổi địa chỉ | Logic y cũ, chỉ dồn bit | Dán đè, không cần kiểm tra |
| 🔴 Xoá | Không còn trong bản mới | **Tự xoá trong PLC** |

- Mỗi rung có nút **Copy** riêng (KV Studio dán đè từng rung được).
- Phần step logic của flow bị sửa: thêm nút **"Copy cả flow"**, vì sau khi chạy lại thứ tự gần như cả flow đều đổi, dán một lần nhanh hơn từng rung.
- Nhãn 🔴 **bắt buộc phải hiện** — đây là thứ duy nhất app không copy giúp được.

## Không làm

- **Chèn comment đánh dấu vào code sinh ra** (`; NEW`, `; CHANGED`): làm bẩn code, comment tích tụ qua nhiều lần sửa, phải thêm cơ chế xoá. Diff để trong app sạch hơn.
- **App xử lý comment**: comment đã tự thêm trong .hbs, app không quan tâm.
- **Giữ địa chỉ cố định** (step mới lấy bit trống cuối DWORD, không dồn step cũ): chỉ cần nếu sau này muốn **sửa online trên máy đang chạy** — lúc đó dồn địa chỉ rất nguy hiểm. Hiện chỉ dùng để review trước khi nạp, nên chưa cần.
- **So sánh theo text**: dồn địa chỉ sẽ làm báo đỏ hàng loạt chỗ dù logic chỉ đổi 1 chỗ.

## Liên quan

Cùng hướng với **phát hiện lệch so với PLC thật** (đã chốt 10/2026: so theo cấu trúc, không so text). Hai tính năng dùng chung ý tưởng khoá rung ổn định, nên làm phần khoá một lần, dùng cho cả hai.

## Giai đoạn

1. **Generator trả về danh sách rung kèm khoá** — cả kiểu rung theo output và theo step. Chưa có UI. Cần test golden để chắc output text không đổi.
2. **Lưu mốc "đã nạp"** theo project + nút "Đánh dấu đã nạp".
3. **Panel diff trên UI** — 4 nhãn, nút Copy từng rung, nút "Copy cả flow".

## Câu hỏi mở — đã chốt khi code (2026-12-06)

1. **Tách "đổi logic" với "chỉ đổi địa chỉ"**: chọn **dạng ký hiệu + bảng địa chỉ**. Mỗi rung có `code` (lệnh đã gán địa chỉ, bỏ comment, chuẩn hoá khoảng trắng) và `symbolic` (cùng lệnh đó nhưng toán hạng là tên: bit step → `step:<flowId>/<stepId>.exec|.done`, thanh ghi step số → `flow:<flowId>.stepNo`, hằng số `#N` cạnh thanh ghi đó → step có StepValue N, địa chỉ tín hiệu thiết bị → `<Thiết bị>.<Tín hiệu>`). `symbolic` khác → 🟡; `symbolic` giống mà `code` khác → 🔵.
2. **Hãng nào trước**: chỉ Keyence (file `.mnm` của platform Keyence). Các platform khác không có `rungs`, UI giữ như cũ.
3. **Test golden**: test không đọc thư mục `templates/`; dùng `KeyenceGoldenOutput.mnm` có sẵn trong repo và text mnemonic viết trong test. Text output không đổi vì việc tách rung chạy **sau** khi render.

## Cách đã làm

**Tách rung trên text đã render, không cần đánh dấu trong .hbs.** Không thêm marker hay comment vào template: generator render như cũ, rồi `KeyenceRungExtractor` tách text mnemonic thành rung. Quy tắc: rung = các dòng comment phía trước + khối điều kiện (`LD*`, `AND*`, `AN*`, `OR*`, `MPS/MRD/MPP`, ...) + các lệnh ghi (`OUT`, `SET`, `RES`, `MOV`, ...). Sau lệnh ghi, gặp `LD*` hoặc dòng comment thì sang rung mới. Dòng trống bỏ qua; comment ở cuối file không có lệnh theo sau thì không thành rung.

**Khoá** = toán hạng đích của lệnh ghi đầu tiên (toán hạng cuối với lệnh `*MOV*`, toán hạng đầu với lệnh khác), đổi sang tên qua `RungSymbolTable`. Bảng này dựng trong C# từ payload (step ID, địa chỉ step, tín hiệu thiết bị), không lấy từ comment. Nhiều rung cùng ghi một coil (double coil, thanh ghi step số) thì **tất cả** rung đó được thêm dòng điều kiện đầu dạng ký hiệu vào khoá (`Cyl1.CoilA @ LD step:f1/s1.exec`); nếu vẫn trùng thì thêm `#1`, `#2`.

### Ghép rung theo step rời đi (2027-01-02)

Rung chuyển step trong template là `Done(A) & điều kiện → OUT Exec(B)`. Trước đây rung này được so theo B (coil), nên chèn hoặc xoá một step thì nhãn bị lệch sang step bên cạnh: xoá "Push" mà app bảo xoá rung "Wait Start", rung giống hệt bản đã nạp vẫn báo Mới.

- **Nhóm để ghép** (`groupOf` trong `output-diff.ts`, tính từ `key` và `symbolic`): rung bật một step thì theo **step mà nó rời đi** (A); rung khởi động flow (`!Busy → OUT step 1`) là nhóm riêng; mọi rung khác theo coil. Một nhóm có thể có nhiều rung (Skip ở hai step, sau này là nhiều nhánh rời một step).
- **Trong nhóm**, ghép cặp giống nhất trước: cùng `symbolic`, cùng `code`, cùng coil và dòng đầu, cùng dòng đầu, rồi theo thứ tự. Cuối cùng, rung còn lẻ ở hai bên mà `code` giống hệt thì cũng ghép với nhau.
- **Nhãn**: `code` giống hệt → luôn là "Không đổi" (PLC không có gì để dán), dù step đứng sau bit đó đã đổi tên hay đổi ID. `symbolic` giống → chỉ đổi địa chỉ. Còn lại → đổi logic.
- **Bit sau step cuối** có tên `step:<flowId>/END.exec` (`RungSymbolTable.AddEnd`; Numeric: `step:<flowId>/END` cho giá trị CASE kế tiếp). Nhờ vậy rung cuối thuộc về flow: nó nằm trong "Copy cả flow", và không còn bị báo một Xoá một Mới mỗi khi flow dài ra. Bit đó là step của flow khác thì vẫn giữ tên của step kia.
- **Mốc cũ** chưa có tên này và chưa có tên rung: `nameEndRungs` đặt lại lúc so, nên không phải đánh dấu lại. Trừ flow Numeric: rung cuối có thể báo "Đổi logic" một lần.
- **Tên rung** (`title`, lưu cả trong mốc): `Step 3 NEW → Step 4 Wait FlowB`, `Step 5 Back → hết flow`, `FlowA.Skip · Step 2 Push`. Lấy từ payload lúc sinh code, nên rung của step đã xoá vẫn có tên.

**Màn hình**: mỗi flow có dòng đếm theo nhãn. Rung Mới ghi "chèn sau rung …". Rung Xoá nằm đúng chỗ của nó trong flow. Rung chỉ đổi địa chỉ gom vào một dòng, mở ra thì mỗi rung có nút Copy riêng. Có ba cách copy: từng rung; **"Copy đoạn thay đổi"** (từ rung thay đổi đầu đến rung cuối của flow, có ghi dán thay những rung nào trong PLC); "Copy cả flow". Nút đoạn chỉ hiện khi đoạn đó liền nhau ở cả hai bản, có từ hai rung trở lên và ngắn hơn cả flow.

**Flow có nhánh**: code step của Keyence đi theo thứ tự step, không theo nhánh đã vẽ (`NextStep` trong `GeneratorContextBuilder`), nên mất điều kiện và chạy sai thứ tự. Generate Code cảnh báo `DO NOT LOAD …` (`FlowBranchChecker`; web gửi `branchStepIds`). Sinh code đúng cho nhánh chưa làm.

**Rung thuộc flow nào** (dùng cho "Copy cả flow"): coil là bit step / thanh ghi step của flow đó. Rung OUT thiết bị nằm giữa hai rung của cùng một flow cũng tính vào flow đó, để copy ra một khối liền; rung ở phần OUTPUT riêng thì không thuộc flow nào.

| Phần | File |
|---|---|
| Model `GeneratedRung`, `CodegenFile.rungs` | `src/GrafcetStudio.App/Domain/Models/CodegenPayload.cs` |
| Bảng địa chỉ → tên | `src/GrafcetStudio.App/Generators/Common/RungSymbolTable.cs` |
| Tách rung + khoá | `src/GrafcetStudio.App/Generators/Keyence/KeyenceRungExtractor.cs` |
| Gắn `rungs` vào mọi file `.mnm` khi platform là Keyence | `CodeGeneratorService.AttachRungs` |
| So sánh, nhóm theo flow, lưu mốc (không có DOM) | `src/web/ts/codegen/output-diff.ts` |
| Vẽ rung thành ladder bằng kvladder, tô chỗ khác bản đã nạp (không có DOM) | `src/web/ts/codegen/output-ladder.ts` |
| UI: nút "Đánh dấu đã nạp", xem "Thay đổi / Toàn bộ file", Copy từng rung, "Copy cả flow" | `src/web/ts/codegen/modal.ts` |
| Test | `KeyenceRungExtractorTests.cs`, `FlowBranchCheckerTests.cs`, `tests/web/output-diff.test.js`, `tests/web/output-ladder.test.js`, `tests/e2e/output-diff.spec.js` |

**Mốc "đã nạp"** lưu trong project: `project.loadedBaseline = { markedAt, files: [{ path, markedAt, rungs }] }`. Mốc được lưu cùng project trong localStorage, và được đưa vào khi Export / Import (replace) `.grafcet2`. Đánh dấu chỉ thay mốc của những file vừa sinh; file của unit không sinh lần này giữ mốc cũ. File chưa từng đánh dấu thì mọi rung là 🟢 Mới.

**Màn hình kết quả**: khi có mốc, file đang chọn hiện ở chế độ "Thay đổi". Phần trên cùng là tóm tắt số lượng theo từng nhãn. Tiếp theo là nhóm 🔴 **Phải tự xoá trong PLC**, luôn hiện khi có rung bị xoá. Sau đó là từng flow có thay đổi, mỗi flow có nút "Copy cả flow" (copy mọi rung của flow, kể cả rung không đổi, theo thứ tự), rồi đến nhóm "Output và phần khác". Mỗi rung thay đổi có nút Copy; rung 🟡/🔵 có thể mở xem "Bản đã nạp".

**Vẽ ladder** (2026-12-19): mỗi rung hiện thành ladder do kvladder vẽ (`src/web/vendor/kvladder`, lõi dùng chung với extension VS Code), text mnemonic gập trong mục "Mnemonic" bên dưới. Rung 🟢 tô xanh cả rung, 🔴 tô đỏ cả rung. Rung 🟡/🔵 so cây logic với bản đã nạp: phần tử thêm tô xanh, phần tử đổi (khác loại tiếp điểm hoặc khác địa chỉ) tô vàng, trên cả bản mới lẫn "Bản đã nạp". kvladder chỉ đọc text của từng rung do C# đã tách; text kvladder không đọc được thành đúng một rung (hoặc đọc có cảnh báo) thì hiện text như cũ. Dòng tiêu đề template (`;<h1/>...`) không hiện trên ladder. Ô chọn file ghi số thay đổi của từng file.

**Tab Generate Code** (2026-12-19): nút Generate Code mở trình hướng dẫn trong một tab (`__codegen__`, như Template Editor) thay cho modal, nên bước Result có cả vùng làm việc và vẫn giữ nguyên khi chuyển sang sơ đồ hay template rồi quay lại. Bấm Generate Code lần nữa thì bắt đầu lại từ bước 1; bấm vào tab thì thấy như lúc rời đi. Tab không được mở lại khi tải lại trang.

**Chế độ xem** (2026-12-19): thanh file có ba nút "Thay đổi | Ladder | Mnemonic". "Thay đổi" chỉ có khi file có rung và project đã có mốc đã nạp. "Ladder" có với mọi file `.mnm`, không cần mốc: kvladder vẽ cả file, rung nối tiếp rung, cùng chiều rộng để thanh cái phải thẳng hàng; mỗi rung ghi số thứ tự và dòng (`#3 · L13`); dòng `;<h1/>...` của template thành tiêu đề mục; comment sau rung cuối hiện dạng text. Cảnh báo và lỗi kvladder đọc ra được liệt kê phía trên, rung vẫn được vẽ (`GrafcetStudioOutputLadder.drawFile`). "Mnemonic" là toàn bộ file dạng text (trước đây tên là "Toàn bộ file"). Chế độ chọn giữ nguyên trong phiên khi đổi file; file không có chế độ đó thì hiện text.

Ở cả hai chế độ, mỗi rung rộng tối thiểu 6 ô (`GrafcetStudioOutputLadder.MIN_CELLS`) để các rung ngắn kết thúc cùng chỗ; rung dài hơn giữ chiều rộng của nó. Rung 🟡/🔵 vẽ bản mới và "Bản đã nạp" cùng chiều rộng.

**Chưa kiểm chứng / giới hạn**
- Chưa thử dán đè từng rung trên KV Studio thật. Text copy gồm cả các dòng comment ngay trước rung, nên rung đầu của một phần có thể mang theo dòng tiêu đề `;<h1/>...`.
- Comment chỉ thay đổi (đổi nhãn step) không tính là thay đổi.
- Khoá phụ thuộc đường dẫn file (`Units/Unit_<tên unit>.mnm`): đổi tên unit thì file đó coi như chưa có mốc.
- Rung có coil trùng nhau và trùng cả dòng điều kiện đầu thì phân biệt bằng nội dung, rồi mới đến thứ tự.
- Hash phiên bản chương trình (ghi vào ô DM) chưa làm.
