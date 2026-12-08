# Flow Relations v2: nhóm OR, bỏ Skip, giao diện kiểu node

Trạng thái: **đã chốt thiết kế (2026-12-08). Giai đoạn 1 (dữ liệu và kiểm tra) và giai đoạn 2 (UI dạng nút) đã code 2026-12-08**; giai đoạn 3 (Wait) chưa làm. Tài liệu này dùng để giao việc (Claude Code trên VS Code).
Giai đoạn 2, chỗ cần biết: UI cũ (`frSetsHtml`, khối và thẻ cũ) đã bỏ; sửa một điều kiện nằm trên dòng có nhiều Target thì tách dòng (`editCondition`), các flow khác giữ nguyên; panel phải chỉ là nơi sửa, Case chỉ chọn ở nút cạnh tiêu đề. Giai đoạn 1: form thêm điều kiện có ô OrGroup; example trong `FlowRelationsReaderTests` đổi 6 dòng Skip thành Interlock (giữ số dòng cho các test khác).
Bổ sung cho [DESIGN_FLOW_RELATIONS.md](DESIGN_FLOW_RELATIONS.md). Chỗ nào hai file khác nhau thì theo file này.
Demo: `docs/flow-relations-v2/demo.html` (tĩnh, 4 trạng thái) và các ảnh `docs/flow-relations-v2/*.png`. Bản bấm thử được: artifact "Demo Flow Relations: node và gọn", bảng vẽ "B v2 · after review".

## 1. Tóm tắt thay đổi

| # | Thay đổi | Lý do |
|---|---|---|
| 1 | Thêm cột **`OrGroup`** (tuỳ chọn) ở cuối sheet Relations | Viết được `(a OR b) AND (c OR d) AND (e OR f)` mà không cần tạo Case giả |
| 2 | **Bỏ `Skip`** khỏi thiết kế | Người dùng không dùng; giảm rối giao diện |
| 3 | Giao diện 1 flow chuyển sang **kiểu node** (cổng OR, panel chi tiết bên phải, ô LOGIC ở đáy) | Bản 3 cột thẻ chiếm nhiều chỗ, khó thấy logic nhóm |
| 4 | (Làm sau) **`Wait1`…`Wait5`**: điểm chờ giữa quy trình | Flow B chạy tới một bước thì chờ mốc của flow A (ví dụ A để hàng xong) |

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

- `Var` chỉ còn nhận `Start`, `Interlock` (sau này thêm `Wait1`…`Wait5`). Dòng có `Var = Skip` thì báo **lỗi** theo check 2 hiện có, với câu: `Var "Skip" must be Start or Interlock.` Không được lặng lẽ bỏ qua.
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

Giữ: chọn flow ở sidebar, màu theo Var (Start xanh lá, Interlock cam, Wait hồng sau này), dây cong, cột "Needs T3", trang Whole machine, nhóm khu vực, sửa/ghi Excel, giao diện **tiếng Anh**.

Bố cục 1 flow, từ trái sang phải:

1. **Cột "T3 NEEDS"**, chia **dải theo Var**: START, INTERLOCK. Mỗi dải có nhãn, nền tô nhạt theo màu Var, nút `+ condition` ở cuối dải. Nhãn phụ: START "any case is enough", INTERLOCK "every case".
2. Mỗi điều kiện là **một node thấp 24px**: chip nguồn + tên tín hiệu. Chip flow là nền xám đặc; chip `EXT` có viền đứt màu cyan. OFF ghi chữ `NOT` màu trung tính, không tô đỏ. Comment hiện khi rê chuột (title) và trong panel.
3. **Cổng OR**: một viên nhỏ chữ "OR" bên phải các node cùng nhóm. Dây từ các node vào cổng, từ cổng vào chân Var của khối flow. Dòng đứng riêng đi thẳng vào chân. Chân Var của khối flow tự hiểu là AND.
4. **Khối flow**: chỉ cao vừa đủ cho các chân. Bên trái là chân Start, Interlock; bên phải chỉ hiện các chân ra đang có flow khác dùng (Done, M1…). Viền xám, **không dùng xanh dương**.
5. **Cột "NEEDS T3"**: các flow chờ T3, như hiện tại, viết gọn `VC Start needs Done`.

Phía trên: tiêu đề flow + **nút gạt Case** đặt ngay cạnh tiêu đề (`Normal | First run`…). Đây là nơi duy nhất chọn Case. Bỏ chọn Case ở sidebar. Dải START hiện nhóm của Case đang chọn. Khi đang xem Case khác Normal, có một dòng nhắc "Case Normal still applies too (see LOGIC)".

Phía dưới, ghim ở đáy và thu gọn được: **LOGIC · ALL CASES** (luôn hiện đủ mọi Case, ví dụ `T3.Start = [Normal] (…) AND (…) AND X OR [First run] Auto_First`), rồi **IN WORDS**.

Bên phải, **panel 300px**:
- Khi chưa chọn gì: hiện **FINDINGS** của flow này (thay cho dải lỗi ở đầu trang hiện nay).
- Khi bấm một node điều kiện: hiện form Source / Signal / On-Off / OrGroup / Comment, dòng Excel tương ứng, và các nút `Move out of group`, `Delete`.
- Khi bấm một cổng OR: hiện "OR group G2 · Into T3.Start · case Normal", danh sách thành viên, `+ OR condition`, các dòng Excel (có cột OrGroup), và các nút `Split into AND`, `Delete group`.
- Phần đang chọn được **tô sáng trong dòng LOGIC**. Nút × hoặc bấm vào nền thì bỏ chọn.

Màu: **xanh dương chỉ dùng cho "đang chọn"**. Badge "design only" để xám. Số lỗi: đỏ cho lỗi, vàng (`#e3b341`) cho cảnh báo, xám cho lưu ý. Chữ nhỏ nhất 11px. Bỏ nền lưới chấm (bố cục tự động, không kéo thả). Câu hướng dẫn chuyển vào nút `?` trên thanh tiêu đề. Có dấu "● Unsaved changes" khi có sửa chưa ghi.

Canvas phải cuộn được khi nhiều điều kiện. Bố cục tính theo số node, không dùng toạ độ cố định như demo.

Code liên quan: `src/web/ts/editor/flow-relations-ui.ts` (`frInputsHtml`, `frGroupsHtml`, `frBlockHtml`, `frFlowHtml`, `frDrawWires`, form sửa `frRelationFormHtml`), CSS `.fr-*` trong `grafcet-studio.css`. Không sửa tay file trong `src/web/js`. Hàm gọi từ HTML phải còn trên `window`.

Lưu ý nhánh `claude/project-thread-408fv5`: có các sửa UI ngày 06/12 (findings lên đầu, nút thêm trong thẻ…) **chưa merge**. Bản v2 thay phần lớn bố cục đó, nên làm v2 **từ `main`** và chỉ lấy lại phần nào còn dùng được (ví dụ dọn CSS trùng, bỏ chữ 10px cứng).

## 5. Wait trong quy trình (giai đoạn 3, chưa làm)

- Struct Flow thêm `Wait1`…`Wait5` (Input), **thêm vào cuối struct** để địa chỉ các member cũ không dịch. Phải kiểm tra lại cách đánh địa chỉ ở chế độ word (DESIGN_FLOW_STRUCT.md) trước khi làm.
- Relations: `Var = Wait1` nghĩa là `T3.Wait1 = T2.M2` (dùng được OrGroup).
- Diagram T3 chỉ đọc `T3.Wait1` ở transition của bước chờ, không đọc thẳng `T2.M2`. Diagram T2 chỉ bật mốc của chính nó.
- Kiểm tra: không bước nào bật mốc nguồn → lỗi; không bước nào đọc Wait → cảnh báo. Vòng chờ qua Wait (bắt tay A↔B) ban đầu chỉ cảnh báo, vì app chưa biết thứ tự bước trong diagram.
- Giao diện: dải WAIT màu hồng dưới INTERLOCK, mỗi chân Wait có chú thích (xem bảng vẽ "B · Điểm chờ" trong artifact).

## 6. Thứ tự làm

1. **Dữ liệu và kiểm tra**: cột OrGroup (đọc, ghi, giữ khi Save), bỏ Skip, sửa check 2/6/9, thêm check 14/15, model TS `sets`, logic line có ngoặc, test C# và web. UI cũ chỉ cần không vỡ: tạm hiện mỗi nhóm như một khung OR.
2. **Giao diện kiểu node** theo mục 4.
3. **Wait** theo mục 5.

Mỗi giai đoạn: `npm run typecheck`, `npm run build`, `dotnet test`. Lưu ý: môi trường cloud không có .NET, nên `dotnet test` phải chạy trên máy Windows.
