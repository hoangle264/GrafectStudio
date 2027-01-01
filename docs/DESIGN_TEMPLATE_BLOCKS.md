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
  - `eq`/`ne` so hai số theo giá trị (`TemplateManager.ValuesEqual`, 2026-12-17): số từ JSON (`long`) bằng số nguyên viết trong hbs (`int`). Số và chuỗi vẫn khác nhau (`20` khác `"20"`). Handlebars.Net truyền số thập phân viết trong hbs (`0.5`) dưới dạng chuỗi, nên chỉ số nguyên mới so được như số.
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
type Coil = { instr: 'OUT' | 'SET' | 'RES' | 'RST' | 'MOV'; operands: string[]
              con?: Elem[] }                     // có `con`: đứng sau cuộn trước trên cùng một line (CON), qua các tiếp điểm này
type OutBranch = { cond: Elem[]; coils: Coil[] } // nhánh có điều kiện riêng (MPS / MRD / MPP)
type Rung = { series: Elem[]; coils: Coil[]      // có ít nhất 1 cuộn, trừ khi có branches hoặc fb
              fb?: string[]; branches?: OutBranch[] }  // branches: từ 2 nhánh, khi đó coils rỗng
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
- CON và nhánh có điều kiện riêng: xem mục "CON và nhánh MPS / MRD / MPP".
- Lặp AND đứng đầu một nhánh song song: `(TRUE{{#each L}} & <body>{{/each}} | T1)`. Chữ `TRUE` giữ cho danh sách rỗng là luôn đúng (như một đoạn dây). Không có nó thì `( | T1)` giống hệt một nhánh lặp OR rỗng, và T1 thành điều kiện duy nhất.

Parser của dòng Rung chỉ đọc đúng dạng do printer sinh ra.

### Thao tác
- Đổi NO/NC: chọn tiếp điểm rồi nhấn phím `/`, hoặc ô Contact trong Properties. Bấm vào tiếp điểm chỉ chọn nó, không bao giờ đổi logic (2026-12-17: bấm nhầm là đổi NO/NC mà không thấy, nguy hiểm).
- Menu của tiếp điểm: sườn lên/xuống, thêm điều kiện (guard), xoá.
- Nút: thêm tiếp điểm nối tiếp, thêm nhánh song song, thêm lặp AND, thêm nhánh lặp OR, thêm cuộn. Nhánh rỗng tự gộp lại.
- Nút **nhân bản rung**: cần khi hai nhánh Nếu / Nếu không có rung gần giống nhau.
- Ô nhập là địa chỉ (`MR1000`, `T#2S`, `#10`) thì giữ nguyên. Ô nhập là tên trường thì thành chip `{{…}}`.

### Hộp Function Block (đã chốt và đã làm 2026-12-17)
- Lệnh ra kiểu **hộp FB**: hộp vuông ở cột lệnh ra, **đứng một mình** (rung có hộp FB thì không có cuộn nào khác). Bên trái có thể có điều kiện hoặc không (không có thì là gọi không điều kiện).
- Nội dung hộp gõ tự do trong Properties, ví dụ `FBCALL {{input1}} ??? true {{input2}}`. Gõ `{{` thì gợi ý trường theo phạm vi; trường không tìm thấy thì chip đỏ.
- Dạng chuẩn trong .hbs:
  ```
  <điều kiện> -> FB
  FBCALL {{input1}} ??? true {{input2}}
  END_FB
  ```
  Không ghi trên một dòng `->`: phần sau `->` bị tách theo dấu phẩy, và lệnh lạ sau `->` phải tiếp tục bị báo lỗi (bắt lỗi gõ như `SETT`).
- C#: sinh điều kiện một lần, rồi in nguyên các dòng giữa `-> FB` và `END_FB` (đã qua Handlebars). Không resolve địa chỉ, không đổi khoảng trắng, không qua `FormatCustom`. Dòng `END_FB` không ra output.
- `???` là tham số bỏ trống: FB tự lấy giá trị mặc định. Giữ nguyên chữ, không cảnh báo.
- Trong hộp chỉ cho chip đơn `{{path}}` / `{{../path}}`, không cho `{{#if}}` / `{{#each}}`.
- Ladder: hộp hiện dòng đầu kèm chip; rê chuột thì xem toàn bộ nội dung.
- Cần thử trên KV STUDIO: một khối điều kiện `LD…` có áp cho nhiều dòng lệnh liên tiếp trong hộp không. Một dòng thì chắc chắn đúng.
- Đã làm:
  - C#: `MnemonicEmitter.ConvertPseudoExpressions` đọc `cond -> FB` … `END_FB` (không qua `KeyenceFunctionBlockInstruction`). Dòng trong hộp được `HtmlDecode` (Handlebars escape giá trị, giống dòng rung) và bỏ khoảng trắng cuối dòng; dòng trống bị bỏ qua. Điều kiện chỉ gồm nhóm rỗng thì thay cả hộp bằng `; skipped, no condition: FB <dòng đầu>`. Báo lỗi kèm file và dòng khi thiếu `END_FB`, hộp rỗng, hoặc `END_FB` đứng lẻ.
  - Mô hình: `Rung.fb?: string[]` (khi có thì `coils` rỗng, `series` có thể rỗng). `printRung` in nhiều dòng, `parseRung` đọc nhiều dòng; dạng chuẩn khi không có điều kiện là `-> FB` ở đầu dòng. Block form từ chối dòng trống trong hộp và `{{#if}}` / helper trong hộp.
  - Giao diện: khối "FB BOX" trong palette; hộp rộng 3 ô ở cột lệnh ra, hiện dòng đầu (tên trường có màu), "+n more lines", rê chuột xem hết. Properties: Instruction (đổi qua lại FB box và OUT / SET / RES / RST / MOV; một lệnh ra duy nhất mới đổi được sang FB), ô nhiều dòng, "Insert a field…" chèn `{{field}}` tại con trỏ, + Condition khi chưa có tiếp điểm, Delete (xoá cả rung). Thả trường lên hộp thì thêm vào cuối dòng cuối.

### CON và nhánh MPS / MRD / MPP (2026-12-29)
Cú pháp trên một dòng `->`:

| Viết | Nghĩa |
|---|---|
| `A -> SET X CON RES Y` | hai lệnh ra trên cùng một line |
| `A -> OUT X CON (C) OUT Y` | như trên, có tiếp điểm ở giữa; luôn đặt trong `( … )` |
| `A & B -> [C -> OUT Y] [!D -> SET Z]` | điều kiện chung `A & B`, rồi mỗi nhánh có điều kiện riêng |
| `A -> [-> OUT Y] [C -> OUT Z]` | nhánh không có điều kiện riêng |

- Trong một nhánh được có nhiều lệnh ra (dấu phẩy), CON, nhóm song song và vòng lặp. **Chỉ một cấp nhánh**: nhánh trong nhánh bị từ chối, cả trong Blocks và C#.
- Chỉ lệnh ra **cuối** của danh sách phẩy được đi tiếp bằng CON (`SET X, SET Z CON RES Y`). Sau CON không dùng dấu phẩy.
- C# (`KeyenceRungOutputs`): nhánh đầu là `MPS`, các nhánh giữa `MRD`, nhánh cuối `MPP`. Dòng `cond -> a, b` cũ không đi qua đoạn này.
- Điều kiện luôn sai (vòng lặp OR rỗng):
  - Điều kiện chung luôn sai: bỏ cả rung, như trước.
  - Một nhánh luôn sai: bỏ nhánh đó và đếm lại nhánh; còn một nhánh thì không có MPS.
  - Tiếp điểm sau CON luôn sai: bỏ lệnh ra đó và mọi lệnh ra sau nó trên line.
  - Mỗi phần bị bỏ có một dòng `; skipped, no condition: …` ở trên rung.
- Điều kiện luôn đúng (vòng lặp AND rỗng) hoặc điều kiện chung trống mà có nhánh / CON: `LD CR2002` (luôn ON).
- Blocks:
  - Chọn lệnh ra: **+ CON** thêm lệnh ra phía sau trên cùng line, **+ Contact** thêm tiếp điểm trước lệnh ra sau CON, **+ Output** thêm lệnh ra ở line trên.
  - **+ Branch** thêm nhánh; lần đầu, các lệnh ra đang có thành nhánh 1 không có điều kiện riêng. Mục "Branch n of m" có ↑ Up, ↓ Down, Delete branch. Còn một nhánh thì nhánh đó nhập lại vào hàng.
  - Hộp FB không nằm trong nhánh hay sau CON.
  - **+ OR** trên vòng lặp AND đặt tiếp điểm mới ngoài vòng lặp, nên nó chỉ có một lần. Khung nét đứt chỉ bao phần được lặp.
- Tách rung (`KeyenceRungExtractor`): `LD` sau `MRD` / `MPP` / `CON` vẫn thuộc rung đang mở, cùng quy tắc với kvladder.
- Mẫu 9 rung (`SampleTemplate` trong `KeyenceRungOutputsTests.cs`): test C# so mnemonic sinh ra, test web đọc cùng các rung đó bằng kvladder. Người dùng đã import mẫu này vào KV STUDIO được (2026-12-29), gồm cả nhánh `MPS` có `OUT` đi ngay sau và nhóm song song ngay sau `CON` / `MPS` / `MPP`.

### Cố ý không làm
- `!( … )` có nhiều tiếp điểm.
- Nhánh trong nhánh (MPS lồng nhau): tách thành hai rung. Cuộn có điều kiện riêng một cấp thì đã có, xem mục trên.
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
- Nhóm rỗng `()` / `( | )` (vòng lặp không ra phần tử nào) là **luôn sai** (đổi 2026-12-17, trước đây báo lỗi): `A | ()` thành `A`, `A & ()` thành luôn sai. Cả điều kiện luôn sai thì **bỏ rung**, thay bằng dòng `; skipped, no condition: SET …`. `!()` vẫn báo lỗi. Nhờ vậy không cần cảnh báo trong Blocks: rung chỉ gồm phần lặp (như cả 2 rung của cylinder) là bình thường.
- **Điều kiện rỗng thì giữ hành vi cũ** (chỉ in lệnh ra, không có LD). Golden Keyence dựa vào hành vi này qua `{{#if isFirst}} -> SET …`. Khác với nhóm rỗng: printer của khối Rung luôn bọc nhóm song song trong `( … )`, nên vòng lặp rỗng ra `()` chứ không ra điều kiện rỗng.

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
| Sau review | **Đã làm** (2026-12-17, d3a603b): nhóm rỗng `()` là luôn sai, rung luôn sai thì bỏ, thay bằng dòng `; skipped, no condition: …`; `eq`/`ne` so số theo giá trị; `DoneCondition` cạnh `StepCondition` (OR các bit Done của flow; step bit luôn có Done vì `RuntimePlanBuilder` bắt buộc). `FormatCustom` `{Mnemonic,-4}` chỉ ảnh hưởng MOV (lệnh custom duy nhất, mới có trên nhánh này), khớp với `MOV  ` viết tay trước đây. Giao diện tab + Properties và hộp FB làm ở các dòng dưới | — |
| Bộ template | **Đã làm** (2026-12-17): 2 bộ, chọn bằng Template path. `templates/` là bộ **Execute** (`StepCondition`, `SourceExecuteBit`); `templates-done/` là bộ **Done**, bản sao của `templates/` chỉ khác `devices/cylinder.hbs` (`DoneCondition`) và `devices/servo.hbs` (`SourceDoneBit`). Cả hai bộ giữ nhánh CASE (Numeric), nên project trộn flow Bool và Numeric vẫn đủ lệnh; không tách bộ Numeric riêng. Cylinder của cả hai bộ mở được bằng Blocks; đã render cả hai trên cùng dữ liệu. Sửa file chung (`unit.hbs`, `simple/*`…) phải sửa ở cả hai bộ. Chỉ `devices/cylinder.hbs` của hai bộ được git theo dõi | — |
| Giao diện bước 1 | **Đã làm** (2026-12-17): Template Editor là một tab (`__template__`, tab ảo như Variables / IO Mapping), mở từ Tools › Template Editor hoặc nút trong bước 3 của Generate Code (đóng hộp Generate Code). Một tab duy nhất, đổi file bằng ô chọn; tên tab là file, dấu chưa lưu như tab sơ đồ. Đóng tab (✕ / Close) khi chưa lưu thì hỏi; chuyển sang tab khác thì giữ nguyên chỉnh sửa. Trong tab, phím tắt của sơ đồ bị tắt, Ctrl+S lưu template (kể cả giá trị đang gõ dở trong ô), Ctrl+Z / Ctrl+Y ở chế độ Blocks chạy dù focus ở đâu, trừ ô đang gõ chữ, Escape chỉ đóng danh sách gợi ý. Không mở lại tab khi tải lại trang. Bước 2: ladder theo lưới; bước 3: sửa qua Properties | — |
| Giao diện bước 2 | **Đã làm** (2026-12-17, 34b4c08): ladder theo lưới kiểu KV STUDIO. Mỗi tiếp điểm / lệnh ra là một ô 112×76: tên trường ở trên, ký hiệu trên dây, giá trị mẫu (hoặc `if <trường>` khi có điều kiện) ở dưới. Lớp SVG vẽ rail, dây, `-\| \|-`, `-\|/\|-`, sườn ↑/↓, hộp CMP / MOV, cuộn S / R / RST xếp chồng sát rail phải; các ô HTML nằm trên nên chọn, đổi NO/NC, nhấp đúp sửa, thả trường vẫn như cũ. Lặp OR / AND là nhãn tím `↻ OR each …` / `↻ AND each … ×n` ở đầu hàng, lặp AND có khung nét đứt. Màu tên: E xanh lơ, ↑ tím, R vàng, địa chỉ cố định trắng, không tìm thấy đỏ gạch sóng. Thanh công cụ dưới rung giữ nguyên đến bước 3 | — |
| Rail phải thẳng hàng | **Đã làm** (2026-12-17, 84f547e): rung ngắn được kéo dây tới tối thiểu 7 cột (6 ô logic + 1 ô lệnh ra; FB tính 3 ô), rung dài hơn giữ độ dài riêng. Sau khi vẽ, `alignRails` đo vị trí thụt vào của từng rung (IF / THEN / ELSE / FOR EACH) và vẽ lại để rail phải cùng một x; rail không vượt mép phải nhìn thấy được của rung hẹp nhất, nên khung hẹp không giấu lệnh ra. Căn lại khi đổi kích thước khung (ResizeObserver) và khi quay về tab Template. Không ngắt rung dài xuống dòng | — |
| Giao diện bước 3 | **Đã làm** (2026-12-17, f6a087d): sửa qua panel Properties bên phải (`#template-props`; khi tab Template mở, `#props-area.is-template` chỉ hiện panel này). Chọn tiếp điểm: Kind, Address (hoặc Left / Compare / Right, Field), Contact NO/NC, Edge, Only if (trống = luôn có; tiếp điểm đầu hàng không có); vòng lặp: Each item of, Only items with (trống = mọi phần tử); lệnh ra: Instruction, Address (MOV: Source, Destination); rung (bấm chỗ trống trong ladder): cả dòng `->` để sửa; khối IF (Join, từng test, + Test, + / bỏ ELSE), FOR EACH, ghi chú, note, Write field. Nút + AND / + OR / + AND each / + OR each / + Output / Duplicate / Delete. Mọi sửa đi qua cùng đường với sửa tại chỗ, nên giá trị không đọc lại được thì bị từ chối như cũ. Ô gõ có gợi ý trường theo phạm vi; Enter (Ctrl+Enter với ô nhiều dòng) áp dụng, Escape trả lại. Bỏ thanh công cụ dưới rung; nhấp đúp sửa tại chỗ và kéo thả vẫn giữ. Chọn trong Blocks mà panel phải đang thu thì tự mở. Kèm sửa: file CRLF mở ra không còn báo Edited, lưu giữ nguyên CRLF | — |
| Hộp FB | **Đã làm** (2026-12-17, 2b9f0ff): xem mục "Hộp Function Block". Còn phải thử trên KV STUDIO: một khối điều kiện `LD…` có áp cho nhiều dòng trong hộp không | — |
| So sánh lấy từ trường | **Đã làm** (2026-12-17, 88374a5): CMP lấy phép so sánh từ dữ liệu, dạng chuẩn `CMP(a, b, {{{compare}}})` (ba ngoặc để `<` `>` không bị escape; chỉ một tên trường, không khoảng trắng). C# nhận `CMP(DM50, #3, >=)` sau Handlebars và tự chọn LD / AND / OR theo vị trí như CMP thường. Properties: Compare có "From a field…" và ô "Compare field"; ladder hiện `CMP [compare]`. `{{{field}}}` ở chỗ khác trong rung bị từ chối. Dùng cho cột Compare của các dòng Alarm (`ErrorAlarmBuilder`, giá trị = < > <= >=) | — |
| Đổi NO/NC bằng phím | **Đã làm** (2026-12-17, e6e03a8): bỏ thao tác bấm ký hiệu để đổi NO/NC (người dùng thấy nguy hiểm); thay bằng phím `/` khi đang chọn tiếp điểm. Phím `/` khi đang gõ trong ô thì không có tác dụng; chọn lệnh ra mà nhấn `/` thì trạng thái nhắc cách dùng | — |
| Tự đọc lại dữ liệu | **Đã làm** (2026-12-17, 3842628): trước đây cây trường (gợi ý, Fields, màu chip) chỉ đọc khi mở tab Template hoặc bấm Refresh data, nên sửa project sau đó thì phải đi qua Generate Code mới thấy. Giờ mỗi lần quay về tab Template, bản dữ liệu project được dựng lại trong trang (nhanh) và so với lần đọc trước; chỉ khi khác (hoặc lần trước chưa có trường) mới xin host cây trường mới và chạy lại Preview. Không dựng được dữ liệu (project chưa sẵn) thì giữ cây trường cũ. Refresh data luôn đọc lại. Đổi file thì xoá cây cũ và đọc cây của file mới | — |
| CON, nhánh MPS | **Đã làm** (2026-12-29, nhánh `feat/template-con-mps`): xem mục "CON và nhánh MPS / MRD / MPP". Kèm sửa: + OR trên vòng lặp AND, tách rung khi `LD` đứng sau `MRD` / `MPP` / `CON`. Chưa thử trong app thật | — |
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
