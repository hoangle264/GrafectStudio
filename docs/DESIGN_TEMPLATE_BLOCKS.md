# Thiết kế: tạo template .hbs bằng khối (if/else/lặp) và ladder

Bản 3, ngày 2026-12-16. Chỉ là kế hoạch, chưa có code. Bản 1 có demo tại https://claude.ai/artifact/YHvZB2c7Ghb4TSEMp54myN. Giao diện tham khảo trình "Actions and conditions" của TwinCAT HMI.

## Mục tiêu và phạm vi
- Template Editor có thêm chế độ **Khối**, cạnh chế độ **Text**. File lưu xuống vẫn là text `.hbs`, không có file phụ.
- Mục đích: **tạo template đơn giản hơn**. Người viết không cần nhớ cú pháp `#each`, `../`, `eq`, hay cách viết dấu nối AND/OR khi lặp.
- **Không cố bao quát mọi trường hợp, và không có fallback.** Chế độ Khối chỉ đọc được những file viết đúng *dạng chuẩn*, tức đúng dạng mà chính nó in ra. Các file viết tay khác thì vẫn sửa bằng Text như hiện nay.
- Chỉ dùng cho template Keyence, vì C# chỉ đổi `->` sang mnemonic cho Keyence. Template Siemens không có nút Khối.

## Mở và lưu
- Khi mở file: parse cả file, in lại, so với bản gốc (bỏ qua khoảng trắng cuối dòng và kiểu xuống dòng).
  - Giống nhau thì bật được chế độ Khối.
  - Khác nhau thì nút Khối bị mờ, kèm lý do: "dòng N: … không phải dạng khối".
- Không có khối Text thô, không giữ nguyên văn từng phần, không có parse dở dang. **File không bao giờ bị âm thầm thay đổi**, vì chỉ file in lại y hệt mới vào được chế độ Khối.
- Đổi từ Khối sang Text: in mô hình ra text. Đổi từ Text sang Khối: chạy lại bước kiểm tra ở trên.
- Save và trạng thái "chưa lưu" dùng chung với chế độ Text.

## Các loại khối
| Khối | In ra .hbs (dạng chuẩn) |
|---|---|
| Ghi chú | `;text`; bên trong được có chip `{{path}}` |
| Ghi chú template | `{{!-- text --}}` (không xuất ra file kết quả) |
| Nếu / Nếu không | `{{#if <đk>}}` … `{{else}}` … `{{/if}}` |
| Lặp mỗi | `{{#each L}}` … `{{/each}}` |
| Rung | một dòng `<điều kiện> -> LỆNH đích[, LỆNH đích…]` |
| Xuất giá trị | một dòng chỉ có `{{path}}` hoặc `{{renderDevice this}}` |

Quy ước của dạng chuẩn:
- Mỗi thẻ khối nằm riêng một dòng.
- Không dùng `~`, không thụt lề. Handlebars tự bỏ những dòng chỉ chứa thẻ, nên `~` không cần.
- Thẻ nằm giữa dòng chỉ có trong dòng Rung, do printer tự sinh.

**Điều kiện của khối Nếu** có dạng một hoặc nhiều dòng `[chip trường] [toán tử ▾] [giá trị]`:
- Toán tử:
  - *có* → `X`
  - *không có* → `(not X)`
  - `==` → `(eq X "v")`
  - `!=` → `(ne X "v")`
- Ô giá trị: chuỗi thì in có `"…"`; trường kiểu số thì in không có ngoặc kép.
  - Lưu ý cho P2: `eq` dùng `Equals(object, object)`. Số từ JSON (`long`) so với số viết trong hbs (`int`) sẽ ra *khác nhau*. Cần thử trên dữ liệu thật trước khi cho phép so sánh số.
- Nhiều dòng điều kiện thì nối bằng một phép **chung cho cả khối**, AND hoặc OR (không trộn): `(and c1 c2 …)` / `(or c1 c2 …)`.
- Vì đã có *không có*, không cần khối Trừ khi riêng.

## Ladder trong khối Rung

### Mô hình
```ts
type Contact =
  | { kind: 'tag';  ref: string; nc: boolean; edge?: 'P' | 'F' }   // chip {{path}} hoặc địa chỉ (MR1000, CR2003)
  | { kind: 'cmp';  a: string; b: string; op: '=' | '<>' | '<' | '>' | '<=' | '>=' }
  | { kind: 'expr'; ref: string }            // trường mà giá trị đã là cả một biểu thức; luôn in ({{X}})
type Elem =
  | Contact & { guard?: string }             // tiếp điểm có điều kiện: chỉ có khi trường guard có giá trị
  | { kind: 'par'; branches: Branch[] }
  | { kind: 'andEach'; list: string; filter?: string; body: Elem[] }   // tiếp điểm lặp AND
type Branch =
  | { kind: 'series'; items: Elem[] }
  | { kind: 'orEach'; list: string; filter?: string; body: Elem[] }    // nhánh lặp OR
type Coil = { instr: 'OUT' | 'SET' | 'RES' | 'RST' | 'MOV'; operands: string[] }
type Rung = { series: Elem[]; coils: Coil[] }   // có ít nhất 1 cuộn
```

### Tiếp điểm lặp (ý của người dùng)
- **Lặp AND**, vẽ `-| |--| |--| |-- ×n`: mỗi phần tử của `list`, nếu qua bộ lọc `filter`, góp `body` vào chuỗi nối tiếp.
- **Nhánh lặp OR**, vẽ các nhánh chồng nhau: mỗi phần tử góp một nhánh song song.
- `body` là một tiếp điểm hoặc một chuỗi ngắn. Ví dụ cylinder: `StepCondition` rồi `!Skip`.
- Gợi ý trường trong `body` theo phạm vi của phần tử (có cả `../`). Phần tử đầu vẽ đậm, các phần tử lặp vẽ mờ, kèm nhãn "mỗi `list` [có `filter`]".

### Printer
Dấu nối luôn đặt **trước** mỗi phần tử. Nhờ C# (b), cách này vẫn đúng khi có lọc, khi danh sách rỗng, và khi phần tử đứng đầu nhóm:
- Lặp AND: `{{#each L}}{{#if f}} & <body>{{/if}}{{/each}}`
- Nhánh lặp OR: `{{#each L}}{{#if f}} | <body>{{/if}}{{/each}}`. Nhóm song song luôn in trong `( … )`.
- Tiếp điểm có điều kiện: `{{#if g}} & X{{/if}}`
- Tiếp điểm biểu thức: `({{X}})`
- Cuộn: `-> SET {{A}}, RES {{B}}`, theo C# (d).

Parser của dòng Rung chỉ đọc đúng dạng do printer sinh ra.

### Thao tác
- Bấm vào ký hiệu tiếp điểm: đổi NO/NC.
- Menu của tiếp điểm: sườn lên/xuống, thêm điều kiện (guard), xoá.
- Nút: thêm tiếp điểm nối tiếp, thêm nhánh song song, thêm lặp AND, thêm nhánh lặp OR, thêm cuộn. Nhánh rỗng tự gộp lại.
- Nút **nhân bản rung**: cần khi hai nhánh Nếu / Nếu không có rung gần giống nhau.
- Ô nhập là địa chỉ (`MR1000`, `T#2S`, `#10`) thì giữ nguyên. Ô nhập là tên trường thì thành chip `{{…}}`.

### Cố ý không làm
- `!( … )` có nhiều tiếp điểm.
- Cuộn có điều kiện riêng: đặt cả rung vào trong khối Nếu.
- Else-if, partial, helper khác ngoài `renderDevice`.

## Giao diện (tham khảo TwinCAT HMI)
**Panel trái: thư viện**
- *Khối*: Nếu, Lặp mỗi, Rung, Ghi chú, Ghi chú template, Xuất giá trị.
- *Biến*: cây biến (`loadVariables`), lọc theo phạm vi của khối đang chọn, có ô tìm.

**Kéo thả**
- Kéo khối sang panel phải.
- Kéo biến vào ô trống thì thành chip.
- Kéo danh sách vào vùng khối thì tạo Lặp mỗi. Kéo bool vào vùng khối thì tạo Nếu.

**Panel phải**
- Màu: Nếu vàng, THEN xanh lá, ELSE đỏ nhạt, Lặp xanh dương, Rung trắng có lưới.
- Mỗi khối có dải kéo ở mép trái, nút `−` xoá, nút `^` thu gọn.

**Chip** có biểu tượng loại:
- `E`: trường của phần tử đang lặp
- `↑`: cấp ngoài (`../`)
- `R`: gốc
- `A`: địa chỉ cứng
- Rê chuột vào chip thì hiện đường dẫn đầy đủ và giá trị mẫu.

**Không làm**: nút bật/tắt từng khối (hbs không cho comment lồng nhau), bảng Template Parameters.

## Thay đổi C# (đã chốt (a)(b)(c), (d) chờ chốt)
**(a) MOV trong `->`**
- `cond -> MOV src dst` sinh ra mnemonic của điều kiện, rồi `MOV src dst`.
- Chỗ sửa: `MnemonicEmitter.ToInstruction`, dùng `KeyenceInstructionType.Custom`. `dst` đi qua `AddressResolver`; `src` là hằng (`T#…`, `#…`, `$…`) thì giữ nguyên.
- Sai số toán hạng thì **báo lỗi** kèm file và dòng. Không lặng lẽ để nguyên dòng.

**(b) Toán tử đứng đầu nhóm**
- Trong `LogicExpressionParser`, `&` hoặc `|` đứng ngay đầu biểu thức hoặc ngay sau `(` thì bỏ qua.
- Chỉ bật cho Keyence (`LogicExpressionParserOptions.AllowLeadingOperator`). Siemens vẫn báo lỗi với `|A`.
- Nhóm rỗng `()` / `( | )` thì báo lỗi kèm file và dòng.
- **Điều kiện rỗng thì giữ hành vi cũ** (chỉ in lệnh ra, không có LD). Golden Keyence dựa vào hành vi này qua `{{#if isFirst}} -> SET …`. Vì vậy printer của khối Rung phải luôn có ít nhất một tiếp điểm cố định, hoặc cảnh báo khi rung chỉ gồm phần lặp.

**(c) Helper `and`, `or`, `not`, `ne`**
- Đăng ký trong `TemplateManager` cạnh `eq`.
- `and`/`or` nhận nhiều tham số, đúng/sai theo quy tắc truthy của Handlebars. `ne` = `!eq`.
- Thêm vào danh sách `HELPERS` trong `template-editor.ts` để có gợi ý.

**(d) Nhiều cuộn trên một dòng `->`: đề xuất.**
- Cú pháp: `cond -> SET a, RES b`: điều kiện sinh một lần, các lệnh ra nối tiếp nhau, mọi đích đều đi qua `AddressResolver`.
- Lý do: cylinder cần SET out + RES lệnh ngược lại. Giữ mỗi rung trên một dòng thì parser đơn giản, và đích được resolve đúng. Hiện nay dòng `RES {{…}}` thô đứng sau thì không được resolve.
- Không làm (d) thì printer phải in mỗi cuộn thành một dòng `->` riêng, lặp lại điều kiện. Mnemonic sẽ dài hơn nhưng vẫn đúng.

## Thử nghiệm chấp nhận
Viết lại **cylinder.hbs** và **phần Auto của unit.hbs** hoàn toàn bằng chế độ Khối. Trên dữ liệu mẫu, mnemonic sinh ra phải giống bản hiện tại. Chỉ được khác ở hai chỗ: ngoặc quanh `OutTransitionCondition` (sửa lỗi bên dưới), và bản (d) gộp SET/RES vào cùng một rung.

Phác thảo cylinder ở dạng chuẩn:
```
;{{DeviceLabel}}
{{#each Commands}}
{{#if FlowCommands}}
{{#if (eq CommandId "Cmd.CtrlWork")}}
;{{CommandId}} - work
(<lặp OR FlowGroups> <lặp OR FlowCommands có IsNumericStep>) -> SET {{PhysicalOutputRef}}, RES {{../SignalAddresses.Cmd.CtrlHome}}
{{else}}
;{{CommandId}} - home
(… như trên …) -> SET {{PhysicalOutputRef}}, RES {{../SignalAddresses.Cmd.CtrlWork}}
{{/if}}
{{/if}}
{{/each}}
```

## Lỗi trong template hiện tại (sửa riêng, không phụ thuộc tính năng này)
- `unit.hbs` dòng 58/60: `& {{OutTransitionCondition}}` không có ngoặc. Điều kiện `A | B` sẽ thành `(Done & … & A) | B`, tức là **sai**. **Đã sửa** khi chuyển `unit.hbs` về dạng chuẩn: giờ là `& ({{OutTransitionCondition}})`.

## File dự kiến
- `src/web/ts/codegen/template-blocks.ts`: mô hình khối, parser và printer cho dạng chuẩn, kiểm tra khi mở file. Thuần logic, test được bằng node.
- `src/web/ts/codegen/ladder-expr.ts`: dòng Rung ↔ cây ladder.
- `src/web/ts/codegen/template-blocks-ui.ts`: panel thư viện, khối, chip, kéo thả (HTML drag & drop), ladder, hoàn tác.
- `template-editor.ts`: nút Khối / Text, `HELPERS`.
- `index.html`: 3 thẻ `<script>` **sau** `template-editor.js`.
- CSS: tiền tố `.tb-*` trong `grafcet-studio.css`.
- C#: `MnemonicEmitter.cs`, `LogicExpressionParser.cs`, `TemplateManager.cs`, cùng test.

## Các giai đoạn
| | Nội dung | Ước lượng |
|---|---|---|
| P0 | **Đã làm** (nhánh `feat/template-blocks-p0`): C# (a)(b)(c)(d) cùng test, `unit.hbs` 53–54 sang `->`. 565 test C# và test web đều qua; golden không đổi | — |
| P1 | **Đã làm** (120c023): mô hình, parser/printer dạng chuẩn (cả dòng Rung), kiểm tra khi mở file, xem chỉ đọc (nút Blocks). Nhãn giao diện bằng tiếng Anh như phần còn lại của app; CSS ở file riêng `css/template-blocks.css`. `simple/MapIO.hbs` đã đúng dạng chuẩn | — |
| P2 | **Đã làm** (5255b4a): panel thư viện (khối + trường theo phạm vi của khối đang chọn), chip (đỏ khi không tìm thấy), kéo thả (khối, trường: danh sách thành FOR EACH, trường khác thành IF, tự thêm `../`), nhấp đúp để sửa, sửa điều kiện IF (is set / is empty / == / !=, AND/OR, +/×, ELSE), Del, thu gọn, Ctrl+Z/Ctrl+Y. Rung tạm sửa bằng text (một dòng `->`) cho tới P3 | — |
| P3 | **Đã làm** (4d51cc9): bấm chọn tiếp điểm / vòng lặp / nhánh OR / cuộn; thanh công cụ dưới rung (loại tiếp điểm, NO↔NC, sườn, phép so sánh, "Only if…", + AND, + OR, + AND each, + OR each, lọc, xoá, lệnh ra OUT/SET/RES/RST/MOV, + Output, "Edit as text"); bấm ký hiệu để đổi NO/NC; nhấp đúp toán hạng để gõ (gợi ý trường theo phạm vi, tên trường tự bọc `{{ }}`, địa chỉ giữ nguyên); thả trường lên toán hạng (tự thêm `../`); Del xoá phần đang chọn; nút nhân bản cho mọi khối. "Only if…" bị tắt ở tiếp điểm đầu hàng (dạng chuẩn không cho) | khoảng 700 |
| Chuyển template | `devices/cylinder.hbs` (6987084) và `unit.hbs` (không được git theo dõi) đã ở dạng chuẩn, mở được bằng Blocks. Đã so mnemonic với bản cũ bằng generator Keyence trên cùng dữ liệu: giống hệt, trừ điều kiện chuyển bước có `|` (sửa lỗi thiếu ngoặc) | — |
| P4 | Khi cần: else-if, partial, copy/dán khối, xem ladder của output đã render | — |

## Test
- `tests/web/template-blocks.test.js`:
  - mô hình → in ra → đọc lại ra đúng mô hình
  - file không đúng dạng chuẩn bị từ chối, kèm số dòng
  - điều kiện Nếu: có / không có / == / != / and / or
- `tests/web/ladder-expr.test.js`:
  - `a & (b | c & d) & !e` ↔ cây ↔ chuỗi
  - CMP, `^P`/`^F`, guard, lặp AND, nhánh lặp OR, nhiều cuộn
- C#:
  - MOV và MOV sai số toán hạng
  - toán tử đứng đầu nhóm; nhóm rỗng hoặc điều kiện rỗng thì báo lỗi
  - `and`/`or`/`not`/`ne`
  - nhiều cuộn
- Thử nghiệm chấp nhận ở trên (so sánh mnemonic đã render).
