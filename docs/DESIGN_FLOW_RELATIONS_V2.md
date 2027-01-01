# Flow Relations v2: nhóm OR, bỏ Skip, giao diện kiểu node

Trạng thái: **đã chốt thiết kế (2026-12-08). Giai đoạn 1 (dữ liệu và kiểm tra) và giai đoạn 2 (UI dạng nút) đã code 2026-12-08**; giai đoạn 3 (Wait theo step) đã code 2026-12-09. Tài liệu này dùng để giao việc (Claude Code trên VS Code).
Giai đoạn 3, chỗ cần biết: check 17/18 cần step của diagram nên chạy trong app (`stepFindings`), không chạy khi đọc Excel ở host; step lấy từ diagram đã lưu, chưa lưu thì chưa thấy; form thêm điều kiện ẩn Case khi Var = Wait.
Giai đoạn 2, chỗ cần biết: UI cũ (`frSetsHtml`, khối và thẻ cũ) đã bỏ; sửa một điều kiện nằm trên dòng có nhiều Target thì tách dòng (`editCondition`), các flow khác giữ nguyên; panel phải chỉ là nơi sửa, Case chỉ chọn ở nút cạnh tiêu đề. Giai đoạn 1: form thêm điều kiện có ô OrGroup; example trong `FlowRelationsReaderTests` đổi 6 dòng Skip thành Interlock (giữ số dòng cho các test khác).
Bổ sung cho [DESIGN_FLOW_RELATIONS.md](DESIGN_FLOW_RELATIONS.md). Chỗ nào hai file khác nhau thì theo file này.
Demo: `docs/flow-relations-v2/demo.html` (tĩnh, 4 trạng thái) và các ảnh `docs/flow-relations-v2/*.png`. Bản bấm thử được: artifact "Demo Flow Relations: node và gọn", bảng vẽ "B v2 · after review".

## 1. Tóm tắt thay đổi

| # | Thay đổi | Lý do |
|---|---|---|
| 1 | Thêm cột **`OrGroup`** (tuỳ chọn) ở cuối sheet Relations | Viết được `(a OR b) AND (c OR d) AND (e OR f)` mà không cần tạo Case giả |
| 2 | **Bỏ `Skip`** khỏi thiết kế | Người dùng không dùng; giảm rối giao diện |
| 3 | Giao diện 1 flow chuyển sang **kiểu node** (cổng OR, panel chi tiết bên phải, ô LOGIC ở đáy) | Bản 3 cột thẻ chiếm nhiều chỗ, khó thấy logic nhóm |
| 4 | (Giai đoạn 3) **Điểm chờ theo step** (`Var = Wait` + cột `Step`) | Flow B chạy tới một bước thì chờ flow A xong một bước (ví dụ A để hàng xong) |

Không đổi: Relations **chỉ để thiết kế, không sinh code**; app đọc thẳng từ Excel; luật Case hiện có.

## 2. Dữ liệu

### 2.1 Cột `OrGroup` ở sheet Relations

Header mới: `Case, Source, Signal, OnOff, Targets, Var, Comment, OrGroup` (cột H, **tuỳ chọn**: file cũ không có cột này vẫn đọc được, giống cột Group của sheet Flows).
Không đặt tên `Group` vì sheet Flows đã có cột `Group` (khu vực máy).

Luật đọc một điều kiện `Target.Var`:

```
Target.Var = OR theo Case ( AND theo nhóm ( OR các dòng trong nhóm ) )
```

- Các dòng có **cùng Target, Var, Case và OrGroup** thì OR với nhau.
- Các nhóm khác nhau thì AND với nhau.
- Dòng có `OrGroup` trống tạo thành một nhóm riêng (nên AND với các nhóm còn lại, **đúng như hiện nay**).
- Mã nhóm (`G1`, `G2`…) chỉ có nghĩa trong phạm vi (Target, Var, Case). Một dòng có nhiều Targets thì mỗi target có nhóm riêng của nó.
- So sánh mã nhóm không phân biệt hoa thường, và bỏ khoảng trắng ở hai đầu.
- **Interlock** cũng dùng được OrGroup, theo cùng luật. Interlock vẫn bỏ qua Case, nên với Interlock, phạm vi nhóm là (Target, Interlock).

Phân vai Case và OrGroup (ghi vào trợ giúp `?` và vào sheet hướng dẫn trong Excel, `VariableWorkbookWriter.cs` dòng ~60):
- **Case** dùng cho *tình huống của máy* (Lần đầu, Ngừng nạp…).
- **OrGroup** dùng cho *các phương án tương đương trong cùng một tình huống* (T1 xong HOẶC T2 xong).

Ví dụ: `T3.Start = (VC.Done OR HMI_Bypass_VC) AND (T1.Done OR T2.Done) AND X_CoSP_T3`, và trong case "First run" thì chỉ cần `Auto_First`.

| Case | Source | Signal | OnOff | Targets | Var | Comment | OrGroup |
|---|---|---|---|---|---|---|---|
| | VC | Done | ON | T3 | Start | | G1 |
| | External | HMI_Bypass_VC | ON | T3 | Start | | G1 |
| | T1 | Done | ON | T3 | Start | | G2 |
| | T2 | Done | ON | T3 | Start | | G2 |
| | External | X_CoSP_T3 | ON | T3 | Start | | |
| First run | External | Auto_First | ON | T3 | Start | | |
| | VC | Busy | OFF | T3 | Interlock | | |
| | T2 | M1 | ON | T3 | Interlock | | |

### 2.2 Bỏ Skip

- `Var` chỉ còn nhận `Start`, `Interlock` (giai đoạn 3 thêm `Wait`, xem mục 5). Dòng có `Var = Skip` thì báo **lỗi** theo check 2 hiện có, với câu: `Var "Skip" must be Start or Interlock.` Không được lặng lẽ bỏ qua.
- Bỏ check 11 ("flow có Skip phải bật mốc").
- Struct Flow mặc định (`FlowRelationsFormat.DefaultFlowSignals`, `FlowRelationsWriter.DefaultFlowStruct`) bỏ member `Skip`. File cũ đã có member `Skip` thì **không xoá, không báo lỗi**: member đó chỉ là một signal thường.
- Cập nhật `docs/DESIGN_FLOW_STRUCT.md` (bảng có Skip) và phần Skip trong `DESIGN_FLOW_RELATIONS.md`.
- Đã kiểm tra: không template `.hbs` nào dùng `Skip` của flow.

### 2.3 Model

C# `FlowRelation` thêm `string OrGroup` (chuỗi rỗng khi không có). TS `FlowRelation` thêm `orGroup: string` (camelCase, qua `FlowRelationsMessage`). `Sheets.relations` có thêm cột thứ 8.

TS `flow-relations.ts`: thay `CaseGroup.conditions: Condition[]` bằng:

```ts
export interface OrSet { group: string; conditions: Condition[]; }   // group '' = một dòng đứng riêng
export interface CaseGroup { case: string; normal: boolean; sets: OrSet[]; } // sets AND với nhau
```

`FlowView.interlock` chuyển thành `OrSet[]`. Bỏ `FlowView.skip`. Các hàm sinh câu chữ (`groupWords`, `orOfGroups`, logic line) in nhóm có nhiều hơn 1 dòng trong ngoặc: `(VC.Done OR HMI_Bypass_VC) AND …`. Dùng chữ **OR / AND / NOT**, không dùng `+ · /`.

## 3. Kiểm tra (Reader C#)

| Check | Thay đổi |
|---|---|
| 2 | Var hợp lệ: Start, Interlock. Skip báo lỗi (xem 2.2) |
| 6, vòng chờ | Một Case của Start "sẵn sàng" khi **mỗi nhóm** có ít nhất một dòng sẵn sàng (dòng ngoài, dòng OFF, hoặc nguồn đã chạy được). Interlock tương tự. Cạnh `waitsFor` của SCC: chỉ lấy nhóm mà **mọi** dòng đều chờ flow bị kẹt (nhóm có một lối thoát thì không tạo vòng) |
| 9, mâu thuẫn | Chỉ xét các dòng **đứng một mình trong nhóm của nó** (bắt buộc phải đúng). Dòng nằm trong nhóm OR nhiều dòng thì không gây mâu thuẫn |
| 11 | Bỏ |
| **14, mới** (cảnh báo) | `OrGroup "G4" has only one row (T3.Start, case Normal): it acts as a plain AND. Typo?`. Báo ở dòng đó, sheet Relations |
| **15, mới** (cảnh báo) | Cùng một nhóm mà trộn dòng ON của một flow với dòng OFF của chính nó (`X.Done OR NOT X.Done`) thì nhóm luôn đúng: `OrGroup "G1" of T3.Start is always true` |

Thêm test vào `FlowRelationsReaderTests.cs`: đọc cột OrGroup (có và không có cột), luật nhóm, Skip bị báo lỗi, vòng chờ có nhóm OR có lối thoát (không báo), check 14, check 9 bỏ qua dòng trong nhóm. Test web (`tests/web/flow-relations.test.js`): `flowView` tạo `sets` đúng, logic line có ngoặc.

## 4. Giao diện (xem ảnh trong `docs/flow-relations-v2/`)

Giữ: chọn flow ở sidebar, màu theo Var (Start xanh lá, Interlock cam, Wait tím ở giai đoạn 3), dây cong, cột "Needs T3", trang Whole machine, nhóm khu vực, sửa/ghi Excel, giao diện **tiếng Anh**.

Bố cục 1 flow, từ trái sang phải:

1. **Cột "T3 NEEDS"**, chia **dải theo Var**: START, INTERLOCK. Mỗi dải có nhãn, nền tô nhạt theo màu Var, nút `+ condition` ở cuối dải. Nhãn phụ: START "any case is enough", INTERLOCK "every case".
2. Mỗi điều kiện là **một node thấp 24px**: chip nguồn + tên tín hiệu. Chip flow là nền xám đặc; chip `EXT` có viền đứt màu cyan. OFF ghi chữ `NOT` màu trung tính, không tô đỏ. Comment hiện khi rê chuột (title) và trong panel.
3. **Cổng OR**: một viên nhỏ chữ "OR" bên phải các node cùng nhóm. Dây từ các node vào cổng, từ cổng vào chân Var của khối flow. Dòng đứng riêng đi thẳng vào chân. Chân Var của khối flow tự hiểu là AND.
4. **Khối flow**: chỉ cao vừa đủ cho các chân. Bên trái là chân Start, Interlock; bên phải chỉ hiện các chân ra đang có flow khác dùng (Done, M1…). Viền xám, **không dùng xanh dương**.
5. **Cột "NEEDS T3"**: các flow chờ T3, như hiện tại, viết gọn `VC Start needs Done`.

Phía trên: tiêu đề flow + **nút gạt Case** đặt ngay cạnh tiêu đề (`Normal | First run`…). Đây là nơi duy nhất chọn Case. Bỏ chọn Case ở sidebar. Dải START hiện nhóm của Case đang chọn. Khi đang xem Case khác Normal, có một dòng nhắc "Case Normal still applies too (see LOGIC)".

> Cập nhật 2027-01-01: LOGIC và IN WORDS chuyển sang panel phải, điều kiện giống nhau gộp thành một ô, các cột căn theo tâm khối flow. Xem mục 7.

Phía dưới, ghim ở đáy và thu gọn được: **LOGIC · ALL CASES** (luôn hiện đủ mọi Case, ví dụ `T3.Start = [Normal] (…) AND (…) AND X OR [First run] Auto_First`), rồi **IN WORDS**.

Bên phải, **panel 300px**:
- Khi chưa chọn gì: hiện **FINDINGS** của flow này (thay cho dải lỗi ở đầu trang hiện nay).
- Khi bấm một node điều kiện: hiện form Source / Signal / On-Off / OrGroup / Comment, dòng Excel tương ứng, và các nút `Move out of group`, `Delete`.
- Khi bấm một cổng OR: hiện "OR group G2 · Into T3.Start · case Normal", danh sách thành viên, `+ OR condition`, các dòng Excel (có cột OrGroup), và các nút `Split into AND`, `Delete group`.
- Phần đang chọn được **tô sáng trong dòng LOGIC**. Nút × hoặc bấm vào nền thì bỏ chọn.

Màu: **xanh dương chỉ dùng cho "đang chọn"**. Badge "design only" để xám. Số lỗi: đỏ cho lỗi, vàng (`#e3b341`) cho cảnh báo, xám cho lưu ý. Chữ nhỏ nhất 11px. Bỏ nền lưới chấm (bố cục tự động, không kéo thả). Câu hướng dẫn chuyển vào nút `?` trên thanh tiêu đề. Có dấu "● Unsaved changes" khi có sửa chưa ghi.

Canvas phải cuộn được khi nhiều điều kiện. Bố cục tính theo số node, không dùng toạ độ cố định như demo.

Code liên quan: `src/web/ts/editor/flow-relations-ui.ts` (`frSideHtml` danh sách flow bên trái, `frFlowHtml` / `frBlockHtml` khối flow, `frNodeHtml` một điều kiện, `frWaitBandsHtml` các điểm chờ, `frDetailHtml` khung bên phải, `frDrawWires`, form sửa `frRelationFormHtml`), CSS `.fr-*` trong `grafcet-studio.css`. Không sửa tay file trong `src/web/js`. Hàm gọi từ HTML phải còn trên `window`.

Lưu ý nhánh `claude/project-thread-408fv5`: có các sửa UI ngày 06/12 (findings lên đầu, nút thêm trong thẻ…) **chưa merge**. Bản v2 thay phần lớn bố cục đó, nên làm v2 **từ `main`** và chỉ lấy lại phần nào còn dùng được (ví dụ dọn CSS trùng, bỏ chữ 10px cứng).

## 5. Wait trong quy trình (giai đoạn 3, chốt và code 2026-12-09)

Bảng vẽ: "C · Điểm chờ theo step" trong artifact demo. Ví dụ: T3 ở step 2 "Chờ hàng" chờ T2 xong step 2 "Để hàng lên bàn".

Người dùng chốt:
- **Không thêm `Wait1`…`Wait5` vào struct Flow**, nguồn không cần bật mốc (`M2`). Điểm chờ trỏ thẳng vào step của diagram, nên struct Flow và cách đánh địa chỉ chế độ Word không đổi.
- **Cách ghi Excel A**: thêm cột I `Step` (tuỳ chọn) ở sheet Relations. `Var = Wait` (thêm vào danh sách Var), cột Step = số step **của flow chờ** (Target). Dòng ví dụ: `T2 | S2.Done | ON | T3 | Wait | (OrGroup) | 2`.
- **Nguồn là "đã xong step"**: Signal `S<n>.Done` = flow nguồn đã xong step n. Excel luôn ghi theo số step, giống nhau ở mọi chế độ; app tự đổi ra địa chỉ để hiện:
  - Word: `<Flow>.CompleteWord.(n−1)` (theo DESIGN_FLOW_STRUCT.md, có tính label đã gán).
  - Numeric: `<Flow>.StepNo > <giá trị thanh ghi của step n>` (ví dụ `> 20`), kèm **cảnh báo**: sai khi flow quay vòng.
- **Màu tím** (`#a78bfa`, màu cũ của Skip).
- Diagram của một flow: cột Diagram ở sheet Flows, trống thì diagram trùng tên FlowCode. Mỗi diagram chỉ chứa một flow.

Quy tắc dữ liệu:
- `Var = Wait` mà Step trống hoặc không phải số nguyên dương → lỗi. Step có giá trị ở dòng Var khác Wait → lỗi.
- Một điểm chờ = (Target, Step). Các dòng cùng điểm chờ AND với nhau, dùng được OrGroup như Start (nhóm tính trong từng điểm chờ).
- Logic: `T3.Wait[S2] = T2.S2.Done`. In words: "T3 at step 2 (Chờ hàng) goes on only when T2 (Lắp ráp) has finished step 2 (Để hàng lên bàn)."

Kiểm tra (mới). 16 và 19 chạy ở host (C#, đọc Excel); 17 và 18 cần diagram nên chạy trong app (`stepFindings` ở flow-relations.ts) và được gộp vào danh sách lỗi khi nhận kết quả từ host:
- **16** (lỗi): `Var = Wait` mà Step trống / không phải số nguyên dương (dòng bị bỏ); Step có giá trị ở dòng không phải Wait; `S<n>.Done` ở dòng Start / Interlock.
- **17**: diagram nguồn không có step n của `S<n>.Done`, hoặc diagram của Target không có step ghi ở cột Step → lỗi. Flow không có diagram (không kiểm được step) → cảnh báo, mỗi flow một lần, ở sheet Flows.
- **18** (cảnh báo): `S<n>.Done` của flow chế độ Numeric (quay vòng thì sai).
- **19** (cảnh báo): các flow chờ nhau qua Wait (T3 chờ T2, T2 chờ T3); chưa báo lỗi vì app chưa biết thứ tự thời gian của các step. Wait không ảnh hưởng check 6 (flow có chạy được không). Hai flow cùng chờ mốc M của nhau (`A.M1` ON và `B.M1` ON) là một cặp bắt tay nên **không báo** (mục 6).
- Check 14 / 15 (OrGroup) tính trong từng điểm chờ; thông báo ghi `T3.Wait[S2]`.

Giao diện:
- Cột "T3 NEEDS": mỗi điểm chờ một dải WAIT tím dưới INTERLOCK, nhãn `WAIT · S2 Chờ hàng`, có "+ condition".
- Khối flow: thêm phần "ĐIỂM CHỜ" dưới Start / Interlock, mỗi điểm chờ một chân `S2 Chờ hàng`.
- Panel phải: Var Wait thì form có ô Step (chọn từ các step của diagram Target); Signal của nguồn là flow thì có thêm các `S<n>.Done` lấy từ diagram nguồn; hiện địa chỉ đã đổi.
- LOGIC: thêm dòng `T3.Wait[S2] = ...`.
- **Canvas GRAFCET** (thêm 2026-12-09, đổi 2027-01-01): chỉ để xem, không sửa diagram, không vào file xuất SVG/PDF, không ảnh hưởng sinh code.
  - Diagram của flow chờ (T3): dấu nằm **sau điều kiện của transition**, vì transition mới là chỗ làm flow chờ. Trước đây là một vạch tím kèm `wait …` dưới step; người dùng thấy trùng với điều kiện và trông như transition thứ hai (`flow-waits.ts`).
    - Transition có xét tín hiệu: dấu tím nhỏ, `⇄` cho cặp bắt tay, `←` cho điểm chờ thường. Di chuột xem nội dung.
    - Không nhánh nào xét: chữ vàng `⚠ Excel: wait !A.M1`, viết như trong điều kiện. Di chuột xem phải gõ gì (`S<n>.Done` đổi ra địa chỉ).
    - Nhánh này không xét nhưng nhánh khác của cùng step có (ví dụ nhánh timeout): chữ tím `no wait A.M1`, không tính là lỗi.
    - Điều kiện không đọc được, hoặc flow nguồn không có diagram: chữ tím `wait A.M1` để tự so.
    - Step chưa có transition: chữ vàng dưới step.
  - Diagram của flow nguồn (T2): viền tím nét đứt quanh step 2, kèm `T3 waits for this step`; di chuột xem T3 chờ ở step nào.
  - Dữ liệu: app tự đọc ngầm Relations của file Excel đã liên kết (khi mở project, khi liên kết, khi file được lưu, khi đọc / ghi trong cửa sổ Flow Relations). Bản nháp chưa ghi không hiện. Chưa liên kết file thì không có dấu.

Tự quyết, cần xem lại khi code:
- Wait **bỏ qua Case** như Interlock (điểm chờ giống nhau ở mọi Case).
- `S<n>.Done` chỉ dùng cho Var Wait; Start / Interlock vẫn dùng signal của struct Flow.
- ~~Flow chế độ Bool: cảnh báo.~~ Khi code thấy chế độ Bool có sẵn bit "đã xong" của từng step (cặp MR exec/done), nên `S<n>.Done` dùng bit đó, không cảnh báo.
- Địa chỉ hiện trong app tính như phần sinh code (`resolveStepAddress`, platform để trống như canvas): Word `F.CompleteWord.1` (hoặc label đã gán cho member), Numeric `F.StepNo > 20`. Step lấy từ diagram đã lưu.

## 6. Bắt tay giữa hai flow (chốt và code 2027-01-01)

Hai flow giao nhận một chi tiết: A (giao) giữ `A.M1` và đứng chờ, B (nhận) lấy hàng rồi giữ `B.M1` cho tới khi A rời đi. **Không thêm sheet hay cột**: một cặp bắt tay là ba dòng Wait.

| Vai trò | Source | Signal | OnOff | Targets | Var | Step |
|---|---|---|---|---|---|---|
| give: A chờ B lấy xong | B | M1 | ON | A | Wait | 11 |
| take: B chờ A có hàng | A | M1 | ON | B | Wait | 20 |
| off: B giữ M1 tới khi A rời đi | A | M1 | OFF | B | Wait | 22 |

Người dùng chốt:
- M đi theo **CompleteWord** (flow đứng ở step nào thì bit CompleteWord của step đó ON), không theo ActiveWord. Lệnh bật M sinh từ action `A.M1` trong diagram (xem `docs/samples/flow-handshake`), Flow Relations vẫn **không sinh code**.
- Chờ Start ở step đầu, không chờ ở step đang giữ M. Khi reset thì reset cả hai flow.
- Giao diện phần này tiếng Anh.

App nhận ra cặp bắt tay (`flow-handshake.ts`, chỉ TypeScript vì cần diagram; C# chỉ bỏ check 19 cho cặp này). Khi một dòng có thể thuộc nhiều cặp: ưu tiên cặp đủ ba dòng, rồi cặp khớp với M mà diagram đang giữ, rồi các dòng gần nhau. Thiếu dòng give vẫn nhận ra nếu diagram cho thấy cả hai flow đang giữ M. Chưa vẽ diagram thì không nói gì về diagram.

Kiểm tra (đều là cảnh báo, hiện trong Flow Relations, và trả cho AI qua MCP):
- **20**: thiếu một trong ba dòng. Panel có nút thêm dòng thiếu khi biết được step.
- **21**: step đang chờ không có action giữ M của chính flow đó. Qualifier R, P0 và phép gán (`A.M1 := 1`) không tính là giữ.
- **22**: dòng Wait ghi một tín hiệu mà không transition nào sau step đó xét tới (nhiều nhánh thì một nhánh là đủ; điều kiện không đọc được thì bỏ qua). Tín hiệu đã gán địa chỉ (MR500) được hiểu là `A.M1`. Từ 2027-01-01 áp dụng cho **mọi** dòng Wait, không chỉ dòng của cặp bắt tay (`flow-waits.ts`).
- **23**: step giữ M mà transition lại chờ Start của chính flow đó.
- **24**: hai flow chờ nhau mãi: một flow chỉ Start được sau khi flow kia Done (ở mọi Case), hoặc Interlock đòi flow kia không chạy / đã xong, trong khi flow kia đứng chờ nó giữa chừng. Panel có nút xóa dòng gây lỗi.

Giao diện:
- Cột NEEDS: dải `HANDSHAKE ⇄ B` (giao: một điểm chờ; nhận: hai điểm chờ), kèm `✓ complete` hoặc `⚠ n to fix`. Cột bên phải: một thẻ, một dây cho mỗi cặp.
- Panel phải: trình tự 5 bước, mỗi bước ghi dòng Excel và diagram có khớp không.
- `+ handshake`: chọn hai flow và ba step, app lấy M còn trống đầu tiên của mỗi flow và thêm ba dòng. Diagram không tự đổi.
- Canvas: chữ vàng dưới step khi step chưa giữ M hoặc còn chờ Start (21, 23), sau điều kiện của transition khi thiếu tín hiệu (22), theo file Excel đã lưu. Generate Code thêm một dòng tóm tắt, vẫn sinh code.

Code: `flow-handshake.ts` (logic), `flow-handshake-ui.ts` (giao diện), test `tests/web/flow-handshake.test.js`, `tests/e2e/flow-handshake.spec.js`.

## 7. Cải thiện giao diện (chốt và code 2027-01-01)

- **Whole machine** (`flow-overview-ui.ts`): mỗi nhóm một khung có cột riêng, nên trang rộng bằng nhóm dài nhất, không bằng cả máy nối đuôi. Dây giữa hai khung chạy trong khe giữa các khung. Bắt tay là một dây tím liền có nút ⇄, bấm để mở.
  - Mở trước tiên khi máy có từ hai flow; mở lại trong cùng phiên thì về trang đang xem dở.
  - Cạnh dấu ⇄ ghi step mà mỗi flow đứng chờ (`S3 ⇄ S2, S4`), mỗi bên đúng phía flow của nó.
  - Tín hiệu ngoài (`HMI_Auto`) là một cột ô nét đứt ở đầu mỗi khung, dây chạy dọc mép trên của khung. Nút **External** ẩn/hiện; tự ẩn khi có quá 12 dây, và nhớ lựa chọn của người dùng.
- **Trang một flow**: cột trái, khối flow và cột phải chung một đường tâm ngang; tiêu đề cột nằm trên, nút thêm nằm dưới phần nội dung. LOGIC (mỗi AND một dòng) và IN WORDS nằm trong panel phải.
- **Một ô cho cùng một tín hiệu của nhiều flow** (`T1 T2 T3 T4 · Done`): chỉ gộp các dòng đứng riêng (AND). Dòng có OrGroup và tín hiệu ngoài không gộp. Bấm vào ô để xem và sửa từng dòng.
- **Ô lọc** (theo mã, tên, nhóm; không cần dấu; Enter mở flow đầu tiên) và **nút quay lại** trang trước.

## 8. Thứ tự làm

1. **Dữ liệu và kiểm tra**: cột OrGroup (đọc, ghi, giữ khi Save), bỏ Skip, sửa check 2/6/9, thêm check 14/15, model TS `sets`, logic line có ngoặc, test C# và web. UI cũ chỉ cần không vỡ: tạm hiện mỗi nhóm như một khung OR.
2. **Giao diện kiểu node** theo mục 4.
3. **Wait** theo mục 5.

Mỗi giai đoạn: `npm run typecheck`, `npm run build`, `dotnet test`. Lưu ý: môi trường cloud không có .NET, nên `dotnet test` phải chạy trên máy Windows.
