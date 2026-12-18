# Nợ Kỹ Thuật (Technical Debt)

Danh sách các vấn đề đã được xác định nhưng chưa được xử lý.
Mỗi mục ghi rõ **vấn đề**, **rủi ro**, **phương án đề xuất**, và **điều kiện để ưu tiên**.

---

## [TD-002] `GenerateFallbackJson` không đọc Actions/Transitions thực từ Grafcet

| Trường | Nội dung |
|---|---|
| **Ngày ghi nhận** | 2026-08-04 |
| **Mức độ** | 🟡 Thấp — chỉ ảnh hưởng khi AI fail; cơ chế Fallback vẫn sinh code chạy được |
| **Module liên quan** | [`AbbRapidGenerator.cs:L101-L188`](file:///c:/Users/NITRO%205/source/vscode/GrafectStudio/src/GrafcetStudio.App/Generators/Robot/AbbRapidGenerator.cs#L101-L188) |

### Vấn đề

Khi AI fail hoặc không được cấu hình, `GenerateFallbackJson` rơi vào kịch bản **hardcode Pick & Place 4 bước** (`stepIdx == 1..4`) thay vì đọc `Actions` và `Transitions` thực từ sơ đồ Grafcet. Đồng thời tự thêm 4 biến vị trí mẫu (`pHome`, `pWait`, `pPickup`, `pPlace`) bất kể người dùng có khai báo chúng hay không.

### Điều kiện để ưu tiên xử lý

- Sau khi fix xong Lỗi #2 (DI) và Lỗi #3/#4 (Prompt) để AI hoạt động đúng
- Khi muốn Fallback cũng phản ánh đúng flow Grafcet thay vì kịch bản mẫu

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
| **Module liên quan** | [`tree-diagrams-ui.ts:425`](src/web/ts/editor/tree-diagrams-ui.ts#L425) — `dpIsOrchestrator`, [`tree-diagrams-ui.ts:527`](src/web/ts/editor/tree-diagrams-ui.ts#L527) — `saveDiagPropsPanel`, [`index.html`](src/web/index.html) — panel thuộc tính flow (`dp-panel`) |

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
| **Module liên quan** | [`payload.ts:377`](src/web/ts/codegen/payload.ts#L377), [`payload.ts:624`](src/web/ts/codegen/payload.ts#L624), [`CodegenPayload.cs:51`](src/GrafcetStudio.App/Domain/Models/CodegenPayload.cs#L51), [`ErrorGenerator.cs:74`](src/GrafcetStudio.App/Generators/ErrorGenerator.cs#L74), [`MapIOGenerator.cs:78`](src/GrafcetStudio.App/Generators/MapIOGenerator.cs#L78), [`MultiFileGenerator.cs:133`](src/GrafcetStudio.App/Generators/MultiFileGenerator.cs#L133), `vars.ts` / `vars-ui.ts` / `io-mapping.ts` (`gvtGetUnitAddr`), [`workbook-sync.ts`](src/web/ts/editor/workbook-sync.ts) |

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
| **Module liên quan** | [`ResolvedStep.cs:121`](src/GrafcetStudio.App/Domain/Models/ResolvedStep.cs#L121) (`DelayTime`), [`IecTime.cs:57`](src/GrafcetStudio.App/Domain/Resolution/IecTime.cs#L57) (`Format`), `templates/unitAuto.hbs` (dòng `MOV {{DelayTime}}`, gitignore), [`tree-devices-ui.ts:376`](src/web/ts/editor/tree-devices-ui.ts#L376) (danh sách PLC) |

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

*File này được duy trì thủ công. Khi một mục được xử lý xong, chuyển nó sang mục `## Đã Xử Lý` bên dưới và ghi ngày hoàn thành.*

## Đã Xử Lý

### ✅ [TD-001] Bảo mật API Key nhập từ UI

| Trường | Nội dung |
|---|---|
| **Ngày ghi nhận** | 2026-08-04 |
| **Ngày hoàn thành** | 2026-10-23 |
| **Mức độ** | ~~🟠 Trung bình~~ → ✅ Đã xử lý |
| **Module liên quan** | [`AiKeyStore.cs`](src/GrafcetStudio.App/Services/Ai/AiKeyStore.cs), [`DynamicAiCompletionService.cs`](src/GrafcetStudio.App/Services/Ai/DynamicAiCompletionService.cs), [`AiSettingsOrchestrator.cs`](src/GrafcetStudio.App/Services/AiSettingsOrchestrator.cs), `ai-chat-ui.ts` |

**Đã sửa:**
- Người dùng nhập/xóa Gemini API key và model ngay trong panel AI (nút ⚙), không cần set biến môi trường.
- Key mã hóa bằng Windows DPAPI (`DataProtectionScope.CurrentUser`), lưu ở `%AppData%/GrafcetStudio/ai_key.bin`; model lưu riêng ở `ai_settings.json`. Không ghi key vào `config.json`.
- WebView chỉ nhận trạng thái (đã cấu hình, nguồn, model), không bao giờ nhận lại key.
- Thứ tự ưu tiên: key lưu từ UI → `GEMINI_API_KEY` → `GRAFCETSTUDIO_GEMINI_API_KEY`. `GRAFCETSTUDIO_AI_MODE=mock` ép dùng mock.
- `DynamicAiCompletionService` chọn Gemini/mock theo từng request nên key mới có hiệu lực ngay, không cần khởi động lại.

**Đã sửa thêm:**
- Chọn model qua dropdown lấy từ Gemini API (`GeminiModelLister`, nút "Load models"); lần gọi này cũng kiểm tra key đúng/sai nên thay cho nút Test connection.

- Mọi request tới Gemini (sinh nội dung, streaming, danh sách model) gửi key qua header `x-goog-api-key`, không còn nằm trong URL.

### ✅ [TD-003] ABB RAPID Prompt — Rule 3 thiếu logic phân biệt `WaitDI`/`WaitDO` vs `WaitUntil`

| Trường | Nội dung |
|---|---|
| **Ngày ghi nhận** | 2026-08-09 |
| **Ngày hoàn thành** | 2026-08-09 |
| **Mức độ** | ~~🔴 Cao~~ → ✅ Đã xử lý |
| **Module liên quan** | [`RobotSnippetPromptBuilder.cs`](file:///c:/Users/NITRO%205/source/vscode/GrafectStudio/src/GrafcetStudio.App/Generators/Robot/RobotSnippetPromptBuilder.cs) — Rule 1, Rule 3, Rule 6, Rule 7 |

**Đã sửa trong cùng phiên (2026-08-09):**
- **Rule 1**: Thêm exemption list RAPID built-in identifiers (`v500`, `fine`, `z10`, `tool0`, `syncident`) — miễn trừ khỏi ràng buộc Variable Table.
- **Rule 3**: Thay danh sách Wait examples bằng **bảng dispatch theo cột `Address`**: có DI/DO prefix → `WaitDI`/`WaitDO`; Address rỗng → `WaitUntil <var> = TRUE;`; số giây → `WaitTime`.
- **Rule 6**: Thêm **scope clause** — chỉ xét các nhánh trong block IF/TEST đang đóng, không xét cross-block.
- **Rule 7**: Thêm **counting rule** + ví dụ — chỉ mở `IF`/`TEST` mới tính +1 depth; `ELSIF`/`ELSE`/`CASE` cùng cấp không tính thêm.
