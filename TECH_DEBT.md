# Nợ Kỹ Thuật (Technical Debt)

Danh sách các vấn đề đã được xác định nhưng chưa được xử lý.
Mỗi mục ghi rõ **vấn đề**, **rủi ro**, **phương án đề xuất**, và **điều kiện để ưu tiên**.

---

## [TD-004] Migrate project cũ khi mở (`migrateFlowAddressConfigs` / `migrateFlowControlState`)

| Trường | Nội dung |
|---|---|
| **Ngày ghi nhận** | 2026-10-23 |
| **Mức độ** | 🟡 Thấp — chỉ ảnh hưởng project lưu bởi bản cũ |
| **Module liên quan** | [`store.ts`](src/web/ts/core/store.ts) — `migrateFlowAddressConfigs`, `migrateFlowControlState`, `ensureFlowAddressConfig` |

### Vấn đề

Khi mở project, store tự điền giá trị mặc định cho các trường còn thiếu (`addressMode`, `boolAddressMode`, `baseMr`, `activeWord`, `completeWord`, `controlState`, `category`). Đây là lớp tương thích ngược cho project tạo bởi bản cũ, ngầm sửa dữ liệu mà người dùng không biết.

### Phương án đề xuất khi xử lý

Gắn `schemaVersion` vào project; chỉ chạy migrate khi version cũ hơn, hoặc bỏ hẳn khi không còn project cũ và để validate báo lỗi.

### Điều kiện để ưu tiên xử lý

- Khi xác nhận không còn project cũ cần mở
- Khi thêm migrate mới (cần cơ chế version thay vì chạy mọi lần)

---

## [TD-005] Gencode Orchestrator mới là skeleton, chưa có template

| Trường | Nội dung |
|---|---|
| **Ngày ghi nhận** | 2026-10-23 |
| **Mức độ** | 🟠 Trung bình — project có flow `category = "orchestrator"` không sinh được code Keyence |
| **Module liên quan** | [`SystemControlGenerator.cs`](src/GrafcetStudio.App/Generators/SystemControlGenerator.cs) — `GenerateOrchestrator`, [`MultiFileGenerator.cs`](src/GrafcetStudio.App/Generators/MultiFileGenerator.cs), [`CodeGeneratorService.cs`](src/GrafcetStudio.App/Generators/CodeGeneratorService.cs) — `ResolveTemplateKey` |

### Vấn đề

`GenerateOrchestrator` chỉ xuất JSON (`phase = 1`, `skeleton = true`) gồm danh sách flow orchestrator và `OrchestratorConfig.Elements`. Chưa có logic sinh mnemonic và chưa có `Orchestrator.hbs` trong `templates/simple` hay `templates/packml`.

Trước đây `Orchestrator.mnm` âm thầm ra JSON thô. Sau khi bỏ fallback template, codegen báo `Template '<profile>.Orchestrator' is not loaded` và dừng khi project có flow orchestrator.

### Phương án đề xuất khi xử lý

Thiết kế gencode orchestrator thật (từ `OrchestratorConfig.Elements`), thêm `Orchestrator.hbs` vào các profile. Không dùng lại fallback JSON thô.

### Điều kiện để ưu tiên xử lý

- Khi cần dùng flow orchestrator trong project thật

---

## [TD-006] Save Properties đặt lại flow orchestrator thành `normal`

| Trường | Nội dung |
|---|---|
| **Ngày ghi nhận** | 2026-12-01 |
| **Mức độ** | 🟠 Trung bình — flow orchestrator âm thầm mất vai trò orchestrator sau một lần lưu thuộc tính, không có cảnh báo |
| **Module liên quan** | [`tree-diagrams-ui.ts:439`](src/web/ts/editor/tree-diagrams-ui.ts#L439) — `dpIsOrchestrator`, [`tree-diagrams-ui.ts:524`](src/web/ts/editor/tree-diagrams-ui.ts#L524) — `saveDiagPropsPanel`, [`index.html`](src/web/index.html) — panel thuộc tính flow (`dp-panel`) |

### Vấn đề

`index.html` không còn ô `dp-orchestrator-toggle` và `dp-orchestrator-elements`. Vì vậy `dpIsOrchestrator()` luôn trả về `false`. Khi bấm **Save Properties**, `saveDiagPropsPanel` ghi:

- `d.category = 'normal'`
- `d.orchestratorConfig = undefined`

Kết quả là mọi flow orchestrator bị chuyển thành flow thường và mất `orchestratorConfig`, kể cả khi người dùng chỉ đổi tên hay địa chỉ. Các chỗ dựa vào `category === 'orchestrator'` đều bị ảnh hưởng: `MultiFileGenerator` (có sinh file Orchestrator hay không), `SystemControlGenerator.GenerateOrchestrator`, và nội dung lỗi của Exclude from codegen ("Orchestrator flow ... calls flow ...").

### Phương án đề xuất khi xử lý

Chọn một trong hai:

1. Thêm lại ô bật/tắt orchestrator và ô danh sách elements vào nhóm Behavior của panel thuộc tính flow.
2. Nếu orchestrator không còn chỉnh trên panel nữa: khi không có ô toggle thì `saveDiagPropsPanel` giữ nguyên `category` và `orchestratorConfig`, không ghi đè.

Thêm một test: lưu thuộc tính một flow orchestrator thì `category` và `orchestratorConfig` không đổi.

### Điều kiện để ưu tiên xử lý

- Trước khi dùng flow orchestrator trong project thật (liên quan [TD-005])
- Khi người dùng báo flow orchestrator "biến mất" khỏi output sau khi sửa thuộc tính

---

## [TD-007] `project.unitConfig` còn được đọc sau khi bỏ import CSV Unit Station

| Trường | Nội dung |
|---|---|
| **Ngày ghi nhận** | 2026-12-04 |
| **Mức độ** | 🟢 Thấp — chạy đúng, chỉ là hai nơi lưu địa chỉ Unit Station cùng tồn tại |
| **Module liên quan** | [`payload.ts:400`](src/web/ts/codegen/payload.ts#L400), [`payload.ts:608`](src/web/ts/codegen/payload.ts#L608), [`CodegenPayload.cs:48`](src/GrafcetStudio.App/Domain/Models/CodegenPayload.cs#L48), [`ErrorGenerator.cs:193`](src/GrafcetStudio.App/Generators/ErrorGenerator.cs#L193), [`MapIOGenerator.cs:78`](src/GrafcetStudio.App/Generators/MapIOGenerator.cs#L78), [`MultiFileGenerator.cs:151`](src/GrafcetStudio.App/Generators/MultiFileGenerator.cs#L151), `vars.ts` / `vars-ui.ts` / `io-mapping.ts` (`gvtGetUnitAddr`), [`workbook-sync.ts`](src/web/ts/editor/workbook-sync.ts) |

### Vấn đề

Giai đoạn 5 của Excel source of truth ([DESIGN_EXCEL_SOURCE_OF_TRUTH.md](docs/DESIGN_EXCEL_SOURCE_OF_TRUTH.md)) đã bỏ import CSV Unit Station, nên không còn đường nào ghi mới vào `project.unitConfig`. Thiết kế dự định bỏ luôn `unitConfig`, nhưng project cũ vẫn lưu địa chỉ unit ở đó, và codegen (web payload + 3 generator C#), bảng biến, IO Mapping, AI chat đều còn đọc nó. Bỏ ngay thì project cũ mất địa chỉ unit.

Hiện tại: Sync from Excel coi mỗi dòng `unitConfig` là biến `Unit Station`; Apply gỡ dòng `unitConfig` và ghi biến vào `project.excelVars`. Export ghi `unitConfig` ra workbook như biến `Unit Station`.

### Phương án đề xuất khi xử lý

- Migrate khi mở project: chuyển mỗi `unitConfig[key]` thành biến `Unit Station` trong `excelVars` (cùng cách Sync đang làm), rồi xoá `unitConfig`.
- Sau đó bỏ đọc `unitConfig` ở payload, generator C# (`CodegenPayload.UnitConfig`, ErrorGenerator, MapIOGenerator, MultiFileGenerator), `gvtGetUnitAddr`, io-mapping và test C# liên quan (`GeneratorSmokeTests`, `SignalLabelFallbackTests`).

### Điều kiện để ưu tiên xử lý

- Khi không còn project cũ nào dùng `unitConfig`, hoặc khi đụng tới codegen Unit Station
- Khi có lỗi do hai nguồn địa chỉ Unit Station lệch nhau

---

## [TD-008] KV-8000 trở xuống: thời gian DelayStep phải là số nguyên, chưa đổi

| Trường | Nội dung |
|---|---|
| **Ngày ghi nhận** | 2026-12-11 |
| **Mức độ** | 🟡 Trung bình — chỉ ảnh hưởng project chạy KV-8000/7000/5000; KV-X chạy đúng |
| **Module liên quan** | [`ResolvedStep.cs:121`](src/GrafcetStudio.App/Domain/Models/ResolvedStep.cs#L121) (`DelayTime`), [`IecTime.cs:57`](src/GrafcetStudio.App/Domain/Resolution/IecTime.cs#L57) (`Format`), `templates/unit.hbs` (phần Auto) (dòng `MOV {{DelayTime}}`, gitignore), [`tree-devices-ui.ts:376`](src/web/ts/editor/tree-devices-ui.ts#L376) (danh sách PLC) |

### Vấn đề

Step có action D sinh `LD <Active>` / `MOV T#500MS <flow>.DelayStep` (commit 43ff233). KV-X nhận literal TIME `T#...`, nhưng KV-8000 trở xuống chỉ nhận số nguyên (`#50`). Hiện codegen luôn ghi `T#...`, nên project KV-8000 sẽ không nạp được dòng MOV này.

Danh sách PLC trong hộp cấu hình chưa có KV-X (có KV-8000 với DEVICE:57), nên cũng chưa có chỗ phân biệt rõ hai dòng PLC.

### Phương án đề xuất khi xử lý

- Chọn dạng theo PLC của project (`project.plc.deviceCode` trong payload): KV-X giữ `T#...`, KV-8000 trở xuống đổi sang số nguyên.
- Thêm thuộc tính `DelayValue` (hoặc cho `DelayTime` tự đổi) trong `ResolvedStep`, để template chỉ viết `MOV {{DelayValue}} ...`.
- Chốt với người dùng **đơn vị** số nguyên (ms / 10ms / 100ms, theo timer trong khối FB sequence) và kiểu của `DelayStep` trong struct Flow (TIME → UINT/UDINT) cho KV-8000.
- Thời gian không chia hết cho đơn vị (vd `T#5MS` với 10ms) thì làm tròn và cảnh báo trong `StepSkipDelayChecker`.
- Thêm KV-X vào danh sách PLC nếu cần phân biệt bằng DEVICE code.

### Điều kiện để ưu tiên xử lý

- Khi có project đầu tiên chạy KV-8000 trở xuống dùng action D / DelayStep

---

## [TD-009] Flow có nhánh (OR / AND) sinh code step sai, mới chỉ có cảnh báo

| Trường | Nội dung |
|---|---|
| **Ngày ghi nhận** | 2027-01-02 |
| **Mức độ** | 🔴 Cao khi vẽ flow có nhánh (code chạy sai thứ tự); hiện chưa project nào dùng |
| **Module liên quan** | `GeneratorContextBuilder.cs` (`NextStep`), `SequenceResolver.cs`, `payload.ts` (`fromStepIds` / `toStepIds` bỏ qua thanh song song), `templates/unit.hbs` (gitignore), `FlowBranchChecker.cs` |

### Vấn đề

Code step của Keyence nối mỗi step với step kế tiếp theo thứ tự, không theo nhánh đã vẽ:

- **Rẽ nhánh OR**: chỉ lấy transition đầu tiên, mất điều kiện của nhánh còn lại; step sau chỗ gộp bật step của nhánh kia; hai rung cùng OUT một bit.
- **Song song AND**: hai bên chạy lần lượt, mất điều kiện sau chỗ gộp.

Generate Code đã cảnh báo `DO NOT LOAD ...`. Siemens dùng template khác, chưa kiểm tra.

### Phương án đề xuất khi xử lý

- Sửa context (mỗi transition của một step, step đích thật, các step nguồn của chỗ gộp) rồi sửa `unit.hbs`; bàn cách viết rung với người dùng trước.
- Phần so sánh với bản đã nạp (`output-diff.ts`) đã cho phép nhiều rung rời một step.

### Điều kiện để ưu tiên xử lý

- Khi cần vẽ flow có nhánh trong project thật

---

*File này được duy trì thủ công. Khi một mục được xử lý xong, chuyển nó sang mục `## Đã Xử Lý` bên dưới và ghi ngày hoàn thành.*

## Đã Xử Lý

- **TD-001** (bảo mật Gemini API key, xong 2026-10-23) và **TD-003** (prompt ABB RAPID, xong 2026-08-09): cả hai tính năng đã bỏ ngày 2026-12-12 khi app chuyển sang MCP; chi tiết xem lịch sử git của file này.
