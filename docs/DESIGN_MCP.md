# Kế hoạch: thay AI gọi API (Gemini) bằng MCP

Ngày chốt: 12/12/2026. P1 (dọn dẹp) xong trên nhánh `chore/mcp-p1-cleanup`. P2 (khung MCP) xong trên nhánh `feat/mcp-p2-skeleton`, hướng dẫn cấu hình ở [MCP_SETUP.md](MCP_SETUP.md). P3 (tool đọc và kiểm tra) xong trên nhánh `feat/mcp-p3-read-tools`. P4 (đề xuất) xong trên nhánh `feat/mcp-p4-proposals`.

## 1. Mục tiêu

- Bỏ hẳn AI gọi API: không dùng Gemini, không cần API key, không chọn model.
- Bỏ tính năng sinh code robot (ABB RAPID).
- GrafcetStudio trở thành **MCP server**. Bất kỳ client MCP nào (Claude Desktop, Claude Code, Cursor, VS Code…) cũng gọi vào được, không gắn với một client riêng.
- Giữ nguyên nguyên tắc: **AI chỉ đề xuất**, người dùng xem trước rồi bấm Apply mới ghi.

## 2. Cách kết nối

```
Client MCP  --stdio-->  GrafcetStudio.Mcp.exe (exe nhỏ đi kèm app)
                               |
                          named pipe
                               |
                    App WPF đang mở  -->  WebView (dữ liệu project, xin quyền, Xem trước/Apply)
```

- Client tự khởi động exe nhỏ theo kiểu stdio. Mọi client MCP đều hỗ trợ cách này.
- Exe nói chuyện với app đang mở qua named pipe, nên không mở cổng mạng.
- App phải đang mở. Nếu app chưa mở, tool trả lỗi rõ ràng là "GrafcetStudio chưa mở".
- Tool chạy trong WebView, vì vậy phải chuyển về luồng UI và đặt timeout.

## 3. Bộ tool MCP

### 3.1 Đọc dữ liệu (lần đầu đọc mỗi loại dữ liệu sẽ hỏi quyền người dùng)

| Tool | Tác dụng | Phạm vi quyền |
|---|---|---|
| `get_project_summary` | Tóm tắt số unit, sơ đồ, biến, platform đang chọn | project |
| `list_units` | Danh sách unit của máy | unit |
| `list_diagrams` | Danh sách sơ đồ (id, tên, Macro/MacroStep, unit) | diagram |
| `get_diagram` | Chi tiết một sơ đồ (step, transition, nối dây, action) | step |
| `list_variables` | Danh sách biến (tên, kiểu, địa chỉ, signal, ghi chú) | variable |
| `get_io_mapping` | Các điểm IO vật lý và biến đang gán vào chúng | io |
| `list_device_types` | Các kiểu thiết bị (Struct Data) đã có | structure |
| `get_plc_config` | Cấu hình PLC và chế độ địa chỉ (bool/word) | project |
| `get_flow_relations` | Các sheet Flows, Relations, Cases và lỗi hiện có | diagram |

### 3.2 Kiểm tra

| Tool | Tác dụng |
|---|---|
| `review_diagram` | Chạy bộ rà lỗi sơ đồ có sẵn (`flow-review.ts`), trả về lỗi và cảnh báo |
| `validate_project` | Chạy các bước kiểm tra trước khi Generate (thiếu địa chỉ, sai luật MacroStep…) |

### 3.3 Sinh code để xem (không ghi file)

| Tool | Tác dụng |
|---|---|
| `generate_preview(platform)` | Sinh code `keyence` hoặc `siemens-lad` và trả nội dung về cho AI đọc. (Khi làm P3, app chỉ còn hai generator này: `siemens-db` đã bỏ khi gộp struct Flow, `runtime-plan` không được đăng ký.) |

### 3.4 Đề xuất

| Tool | Tác dụng |
|---|---|
| `submit_proposal` | Gửi một đề xuất. Đề xuất phải qua kiểm tra, sau đó hiện ở Xem trước. Người dùng bấm Apply thì mới ghi |
| `get_proposal_status` | Cho biết đề xuất đang chờ, đã Apply hay đã bị bỏ |

## 4. Bảy loại đề xuất (intent)

| Intent | Việc làm | Ghi chú |
|---|---|---|
| `create-variable` | Tạo biến | Đã có |
| `clone-variable` | Nhân bản biến | Đã có |
| `map-io` | Gán biến vào IO | Đã có |
| `create-structure` | Tạo kiểu thiết bị (struct) | Đã có |
| `create-flow` | Thêm step, transition, action vào một sơ đồ **đã có** | Đã có, cần sửa để không tự tạo sơ đồ nữa |
| `create-diagram` | Tạo sơ đồ rỗng | **Mới** |
| `edit-flow-relations` | Thêm, sửa, xoá dòng trong Flow Relations | **Mới** |

### 4.1 `create-diagram`
- Đầu vào: tên, unit, loại (Macro hoặc MacroStep), và step macro sẽ gọi nó (chỉ khi là MacroStep).
- Kiểm tra:
  - Tên không trùng trong cùng unit.
  - Luật MacroStep: chỉ 1 step gọi, cùng unit, không lồng nhau, có biến MacroPort cùng tên.

### 4.2 `create-flow` (sau khi sửa)
- Đầu vào: id sơ đồ đích, danh sách step, transition, nối dây và action.
- Kiểm tra:
  - Số step không trùng.
  - Biến dùng trong action và điều kiện phải có thật.
  - Chạy `review_diagram` và hiện kết quả ở Xem trước.

### 4.3 `edit-flow-relations`
- Đầu vào: danh sách thao tác thêm, sửa hoặc xoá. Mỗi dòng gồm:
  - flow đích;
  - Var (`Start`, `Interlock` hoặc `Wait`);
  - nguồn (một flow khác hoặc `External`);
  - signal (ví dụ `S3.Done`);
  - On/Off, Case, OrGroup;
  - step (chỉ khi Var là Wait).
- Kiểm tra: dùng lại bộ kiểm tra Flow Relations có sẵn (flow và signal có tồn tại không, step Wait có thật không…).
- Xem trước: mở trang Flow Relations, tô màu các dòng sẽ bị thêm, sửa hoặc xoá.
- Ghi: Apply chỉ đổi dữ liệu trong app. Muốn ghi ra sheet Relations của Excel thì người dùng bấm **Save** như hiện nay.

## 5. Những việc AI không được làm qua MCP

- Ghi thẳng vào project mà không qua Xem trước/Apply.
- Lưu file, xoá, ghi Excel.
- Generate ra file, đẩy code vào TIA Portal.
- Đọc đường dẫn, secret hay cấu hình máy. Bộ lọc context hiện có vẫn được giữ.

## 6. Lộ trình

### P1 – Dọn dẹp
Gỡ:
- Sinh code robot: thư mục `Generators/Robot/` (6 file), platform `abb-rapid` trong modal Generate (`codegen/modal.ts`, `modal-host.ts`), phần đăng ký trong `App.xaml.cs`, và test `RobotCodegenTests`, `RobotRapidCodegenTests`.
- Gemini: `GeminiAiCompletionService`, `GeminiAgentClient`, `GeminiModelLister`, `DynamicAiCompletionService`, `AiKeyStore`, `AiSettingsOrchestrator`, `AiAgentOrchestrator`, `AiAgentRunner`, phần gọi model trong `AiRequestOrchestrator`, cùng các test của chúng.
- UI: khung chat AI và phần cài đặt key/model trong `ai-chat-ui.ts`.

Giữ lại, vì MCP sẽ dùng:
- `AiContractGuard` (kiểm tra đề xuất), `AiPermissionStore` (xin quyền), `AiAuditLog`.
- Phía web: `ai/contracts.ts`, `parser.ts`, `sanitizer.ts`, `apply.ts`, `flow-review.ts`, và khung Xem trước/Apply.

Sau P4 (13/12/2026), những thứ trong danh sách trên mà MCP rốt cuộc không dùng đã được xoá: `AiContractGuard` (kiểm tra request gửi Gemini; đề xuất được kiểm tra ở trang web), `AiIntegrationSecurityValidation`, `AiAuditLog.Record` bản cho request Gemini, và `ai/context-builder.ts` (dựng request cho khung chat).

Lưu ý: sau P1, app tạm thời không có AI cho đến khi xong P3.

### P2 – Khung MCP
- Tạo project `GrafcetStudio.Mcp` (exe stdio, dùng SDK MCP chính thức cho C#).
- App mở named pipe. Có nút bật/tắt MCP, mặc định tắt.
- Chỉ có 1 tool `get_status`. Mục tiêu: client kết nối được.
- Viết hướng dẫn cấu hình cho Claude Desktop và Claude Code.

Đã làm (13/12/2026):
- `GrafcetStudio.Mcp.Contracts`: tên pipe theo user (`GrafcetStudio.Mcp.v1.<user>`, đổi được bằng `GRAFCETSTUDIO_MCP_PIPE`), mỗi kết nối một request, mỗi message một dòng JSON, và `McpPipeClient`.
- `GrafcetStudio.Mcp`: exe stdio dùng SDK `ModelContextProtocol` 2.4.1, tool `get_status`. Không kết nối được thì tool trả lỗi, phân biệt "app chưa mở" với "app mở nhưng MCP tắt" (dựa vào process `GrafcetStudio.App`).
- App: `McpPipeServer` (pipe `CurrentUserOnly`, `FirstPipeInstance` nên chỉ một cửa sổ app giữ pipe), `McpRequestDispatcher` (timeout 30 s cho mỗi request), `McpOrchestrator` (bật/tắt, lưu `McpEnabled` trong `config.json`). Bridge: `MCP_SETTINGS` (get/enable/disable) → `receiveMcpStatus`. Khung AI Preview có dòng MCP với nút Turn on/off và Copy path.
- Build: exe được chép vào `mcp\` cạnh app (`CopyMcpServer.targets`); `publish-portable.ps1` publish exe self-contained một file vào `mcp\`.
- Test: dispatcher, pipe, và end-to-end (client của SDK chạy exe thật).
- Lưu ý cho P3: handler hiện chạy trên thread pool; tool cần WebView phải chuyển về luồng UI (`Dispatcher.InvokeAsync`).

### P3 – Tool đọc và kiểm tra
- 9 tool đọc ở mục 3.1, có hỏi quyền.
- `review_diagram`, `validate_project`, `generate_preview`.

Đã làm (13/12/2026):
- Exe: `ProjectTools` với 12 tool, tất cả đánh dấu read-only. Mỗi tool gọi method pipe cùng tên.
- App: `McpPageToolBridge` gửi tool call xuống WebView (`mcpHandleToolRequest`, chạy trên luồng UI qua `Dispatcher.InvokeAsync`) và chờ message `MCP_TOOL_RESULT`. Tool cần trang web có timeout 55 s (trang tự bỏ chờ quyền sau 45 s, exe chờ app 60 s); hết giờ thì app gọi `mcpCancelToolRequest` để thẻ xin quyền chuyển sang "AI đã thôi chờ".
- `generate_preview` / `validate_project`: trang dựng payload giống nút Generate (không gọi `saveProject`), rồi `McpCodegenTools` chạy generator và các checker trong C# qua `CodegenRunner` (tách từ `CodeGenerationOrchestrator`). Không ghi file, không lưu đường dẫn. Payload chứa đường dẫn template/output nên không bao giờ gửi lại cho AI; đường dẫn trong thông báo lỗi bị thay bằng `<path>`.
- Trang: `ai/mcp-read.ts` (dữ liệu của từng tool, qua sanitizer; bỏ IP/port của PLC) và `editor/mcp-tools.ts` (đọc dữ liệu, hỏi quyền, trả kết quả). Đọc dữ liệu trước rồi mới hỏi quyền, nên id sai báo lỗi mà không hiện thẻ. Quyền "cho project này" đã lưu được đọc từ host trước lần hỏi đầu.
- Phạm vi quyền mới `project` (tóm tắt project, cấu hình PLC). `validate_project` và `generate_preview` cần đủ 7 phạm vi.
- `get_flow_relations` đọc workbook đã liên kết qua `READ_FLOW_RELATIONS` như trang Flow Relations, gộp thêm lỗi theo step (check 17/18). Không có workbook liên kết thì báo lỗi, không mở hộp chọn file.
- Nhật ký `ai_audit.log` ghi mỗi lần tool trả dữ liệu: tên tool và số byte, không ghi nội dung.
- Test: `McpReadToolsTests` (bridge, dispatcher, codegen tools, end-to-end qua exe) và `tests/web/mcp-read.test.js`.

### P4 – Đề xuất
- `submit_proposal`, `get_proposal_status`, nối vào Xem trước/Apply.
- Thêm intent `create-diagram` và `edit-flow-relations`. Sửa `create-flow` để chỉ ghi vào sơ đồ đã có.

Đã làm (13/12/2026):
- Exe: `ProposalTools` với `submit_proposal` (tool duy nhất không read-only, không destructive; mô tả tool ghi đủ dữ liệu của 7 intent) và `get_proposal_status`. Hai method đi qua `McpPageToolBridge` như tool đọc.
- Trang `editor/mcp-proposals.ts`: AI chỉ gửi `intent`, `data`, `summary`; app tự đặt id (`mcp-…`), status và schemaVersion. Đề xuất qua parser, contract và dry-run; sai thì trả lỗi cho AI và không hiện gì. Đúng thì hiện ở khung AI Preview (tự mở) và trả `proposalId`. `get_proposal_status` chỉ trả lời cho đề xuất gửi qua MCP trong phiên này: `pending`, `applying`, `applied`, `undone`, `discarded`.
- Hai tool này không hiện thẻ xin quyền: đề xuất tự hiện cho người dùng, và không có gì đổi trước khi bấm Apply. Lỗi kiểm tra có thể nhắc tên đã có trong project (ví dụ "đã có sơ đồ tên Main").
- `create-diagram`: tạo sơ đồ rỗng (meta giống nút thêm sơ đồ trong cây, baseMr theo luật của cây). Kiểm tra: unit có thật, tên hợp lệ và không trùng trong unit; Macro không có caller; MacroStep cần caller là step loại macro chưa gắn, nằm trong sơ đồ Macro cùng unit, và đúng một biến cùng tên có format `MacroPort`. Apply gắn `macroFlowId` vào step gọi.
- `create-flow`: chỉ thêm vào sơ đồ đã có (`flow.id`), không bao giờ tạo sơ đồ. Id node và số step phải mới; connection được nối vào step/transition đã có. Node mới đặt ở cột bên phải. Biến lạ trong action/điều kiện là lỗi; phát hiện mới khác của review hiện thành cảnh báo "Review: …". Sửa luôn lỗi cũ: Apply trước đây ghi đè step đã lưu bằng `state` trong meta.
- `edit-flow-relations` (`ai/flow-relations-ops.ts`, thuần, có test): áp thao tác lên các dòng Relations vừa đọc bằng đúng các hàm sửa của trang Flow Relations (`addRelation`, `editCondition` tách dòng dùng chung, `removeTargets`). Kiểm tra flow, source, dòng có đúng flow, không thêm trùng, không đổi Case; rồi host chạy `CHECK_FLOW_RELATIONS` và lỗi theo step. Lỗi mới (so với file hiện tại) thì từ chối; cảnh báo mới thì kèm theo.
- **Khác kế hoạch:** các dòng thêm/sửa/xoá được tô màu ngay trong thẻ đề xuất (bảng trước → sau), không tô trong trang Flow Relations. Apply mở trang Flow Relations với thay đổi là bản nháp chưa lưu (`frOpenDraft`); nếu file đã đổi kể từ lúc kiểm tra (hash khác) hoặc trang đang có sửa chưa lưu thì từ chối. Ghi Excel vẫn là nút Save của người dùng. Không có Undo cho loại này (bỏ bản nháp trong trang Flow Relations là đủ).
- Test: `McpProposalToolsTests` (qua exe thật) và `tests/web/mcp-proposals.test.js` (contract, create-diagram, create-flow, thao tác Flow Relations).

Mỗi giai đoạn làm trên nhánh riêng, mở PR, và chỉ xong khi qua `npm run typecheck`, `npm run build`, `dotnet test`.

## 7. Rủi ro

| Rủi ro | Cách xử lý |
|---|---|
| App phải mở thì AI mới dùng được | Tool báo lỗi rõ ràng là "GrafcetStudio chưa mở" |
| Dữ liệu project được gửi tới AI bên ngoài | Giữ bước hỏi quyền theo từng loại dữ liệu và bộ lọc context |
| UI bận làm tool bị treo | Chuyển về luồng UI và đặt timeout |
| AI gửi đề xuất sai | Validator, Xem trước, và người dùng bấm Apply |
| Một khoảng thời gian không có AI (từ P1 đến hết P3) | Làm liền P1 đến P3 |
| Mất tính năng robot | Đã chấp nhận, đây là quyết định của người dùng |
