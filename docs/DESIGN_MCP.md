# Kế hoạch: thay AI gọi API (Gemini) bằng MCP

Ngày chốt: 12/12/2026. P1 (dọn dẹp) xong trên nhánh `chore/mcp-p1-cleanup`. P2 (khung MCP) xong trên nhánh `feat/mcp-p2-skeleton`, hướng dẫn cấu hình ở [MCP_SETUP.md](MCP_SETUP.md). P3 (tool đọc và kiểm tra) xong trên nhánh `feat/mcp-p3-read-tools`. P4 (đề xuất) xong trên nhánh `feat/mcp-p4-proposals`. Mục 8 (AI thiết kế màn hình Giám sát): thiết kế đã duyệt, phần đọc đã code, phần ghi chưa.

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


## 8. Thiết kế màn hình Giám sát qua MCP

Ngày: 27/12/2026 · Trạng thái: **đã duyệt, đã code đủ; chưa thử trong app thật và với Claude Desktop** · Nhánh `feat/mcp-monitor-screen`

Người dùng nói "vẽ màn hình cho trạm cấp phôi". AI đọc thiết bị trong project và gửi đề xuất, người dùng xem hình rồi bấm Apply. Mô hình màn hình ở [DESIGN_MONITOR_SCREEN.md](DESIGN_MONITOR_SCREEN.md).

### 8.1 Chỗ khác với đề nghị ban đầu
| # | Đổi | Vì sao |
|---|---|---|
| 1 | Sửa màn hình đang có thì phải gửi kèm `revision` lấy từ `get_monitor_screens`. Lệch thì từ chối, AI đọc lại | Không có nó thì chỗ người dùng sửa **giữa lúc AI đọc và lúc AI gửi** bị đè. Nó cũng buộc AI đọc trước khi sửa |
| 2 | Chồng lấn tính riêng cho ký hiệu (kèm hành trình) và cho nhãn, không dùng `extentOf`. Lấn dưới 5 đơn vị thì bỏ qua | `extentOf` gộp cả hai: servo dài thì góc trống cũng bị báo chồng, còn nhãn đè lên chính ký hiệu của nó thì không thấy. Xi lanh và servo xoay 90° đều bị lỗi thứ hai nếu giữ chỗ nhãn mặc định. Vật cha và vật nó mang: ký hiệu chạm nhau thì không tính, nhưng nhãn bị đè vẫn báo |
| 3 | Chữ bị bộ lọc giữ lại thì ghi tên trường vào `withheld` | Bộ lọc coi `mm/s`, `l/min`, `OK/NG` là đường dẫn và bỏ đi. AI sẽ tưởng ô trống rồi "sửa" mất |
| 4 | Thẻ xem trước có nút **Xem lớn** | Khung AI Preview hẹp: khung 1280 co còn khoảng 320 px, nhãn không đọc được |
| 5 | Undo của loại này chỉ so và trả lại **đúng màn hình đó**, không so cả project | Mở tab hay sửa biến ở chỗ khác không còn làm Undo bị từ chối |
| 6 | Apply được ghi thành một bước Ctrl+Z của tab | Giữ được lịch sử trước đó. Theo cách cũ (`monSync`) thì lịch sử bị xoá |
| 7 | Kết quả của `submit_proposal` chỉ kể đủ về vật mà đề xuất đụng tới; vật khác chỉ có id và loại | Tool này không hỏi quyền, nên không được làm lộ tên biến và chữ trên màn hình |
| 8 | Thêm cảnh báo: khối đặc hoặc ảnh **nằm trên** thiết bị. `order` nhận cả `ref` | Khối không tính là chồng, nhưng khối thêm sau được vẽ đè lên và che thiết bị |
| 9 | Vật mang được vật khác có thêm `mount`: điểm gắn (đầu ty xi lanh, bàn trượt servo) | AI không nhìn thấy hình nên không biết đặt tay kẹp vào đâu |
| 10 | Thẻ này không có nút Edit | Sửa bằng chuột trong tab sau khi Apply dễ hơn sửa JSON |

### 8.2 Tool đọc
**`get_monitor_symbols`**, không hỏi quyền. Sinh từ `SPECS`, mỗi loại:
- `type`, `name`, `variable` (`device` / `bool` / `number` / không có), với `device` thì kèm ký hiệu thiết bị mà nó nhận;
- `props`: kiểu, mặc định, min, max, lựa chọn. Trường ẩn (`ratio`) và mã ảnh không đưa ra;
- `box` quanh gốc toạ độ ở cỡ mặc định (gồm nhãn và hành trình), `symbolBox` là phần không có nhãn, `carries`, `mount`, `ports`. Loại không thêm được (`picture`, `pipe`) có `cannotAdd` nói lý do.

Kèm `frame`, `maxItems`, `label`, `grid` và quy tắc bố cục (8.6). Tên đầu nối đặt ngay trong `portsOf`, tính theo ký hiệu ở góc 0: bơm, van, đầu ống có `left`, `right`; bồn có `topLeft`, `topRight`, `left`, `right`, `bottom`. File project vẫn lưu số thứ tự như cũ.

**`get_monitor_screens(screenId?)`**, quyền `variable` và `diagram`.
- Không có `screenId`: `screens` (id, tên, số vật còn thêm được) và `devices` (tên biến, mô tả, ký hiệu gợi ý, đang nằm trên màn hình nào). Thiết bị app không nhận ra ký hiệu nằm riêng ở `unrecognized`, chỉ có tên và kiểu.
- Có `screenId`: `revision` và mọi vật theo thứ tự vẽ (dưới lên trên), mỗi vật có `box` (`extentOf`), `carrier`, `mount`. Ống trả theo tên đầu nối. Biến không còn trong project thì có `variableMissing`.
- Chỉ đọc: không thêm màn hình trống, không chuẩn hoá đè lên project.
- Chờ `Devices.json` (tối đa 3 giây) trước khi trả lời, vì file này đổi được ký hiệu của thiết bị. Không chờ thì AI và tab Giám sát có thể hiểu khác nhau. Không đọc được thì vẫn trả lời, kèm `warning`.

### 8.3 Intent `edit-monitor-screen`
`data` = `{ screenId, revision, operations }` hoặc `{ newScreen: { name }, operations }`.

| `op` | Trường | Ghi chú |
|---|---|---|
| `add` | `ref`, `type`, `x`, `y`, `angle?`, `variable?`, `carrier?`, `props?` | Props không gửi thì lấy mặc định |
| `update` | `id`, `x?`, `y?`, `angle?`, `variable?`, `carrier?`, `props?` | `variable` hoặc `carrier` là `""` thì bỏ gán / tháo ra |
| `remove` | `id` | Ống của vật bị xoá theo, vật nó mang chuyển lên cha phía trên (như xoá bằng tay) |
| `connect` | `from`, `to`: `{ item, port }` | Muốn bỏ ống thì `remove` id của ống |
| `order` | `id`, `to` | `front`, `forward`, `backward`, `back` |

- Các thao tác chạy **lần lượt**. Chỗ nào nhận id cũng nhận `ref` đã khai báo ở thao tác trước đó.
- Dời, xoay hay đổi hành trình của vật cha thì vật nó mang đi theo, như khi kéo bằng tay. Muốn đặt lại vật con thì để `update` của con sau cha.
- `x`, `y` luôn là toạ độ trên màn hình, kể cả vật đang được mang.
- Ví dụ nối ống: `{ "op": "connect", "from": { "item": "bom", "port": "right" }, "to": { "item": "bon", "port": "topLeft" } }`

**Từ chối.** Trả mọi lỗi trong một lần, dạng `operations[3] (add "nang"): …`, đếm từ 0:
- `op`, `type`, tên trường, kiểu giá trị sai; số ngoài min / max; lựa chọn không có. `add` với `picture` (báo người dùng tự thêm) và `pipe` (báo dùng `connect`).
- Biến không có trong project, sai kiểu Bool / số, hoặc là thiết bị loại khác. Tín hiệu robot không có trong struct. `flowId` không có.
- Id, `ref` không có hoặc trùng; vật cha không mang được hoặc tạo vòng; ống không nối được; tên màn hình mới bị trùng.
- Vật, nhãn hoặc hành trình ra ngoài khung sau thao tác cuối. Lỗi nói thừa bao nhiêu ở cạnh nào.
- Hơn 300 vật sau thao tác cuối. Màn hình đã quá 300 từ trước thì vẫn dời và xoá được.

Chỉ xét những gì đề xuất đụng tới: một biến đã mất từ trước trên màn hình không làm đề xuất bị từ chối.

**Cảnh báo**, vẫn cho xem trước:
- Ký hiệu hoặc nhãn chồng nhau, kể cả nhãn đè lên chính ký hiệu của nó. Không tính `rect`, `picture`, ống, và hai vật trong cùng một cụm khi ký hiệu chạm ký hiệu.
- Khối đặc hoặc ảnh nằm trên thiết bị.
- Một thiết bị xuất hiện hai lần trên cùng màn hình. Có ở màn hình khác thì không báo.
- Thiết bị app không nhận ra ký hiệu (nhắc chọn ở Device Library, tab Monitor).

**Kết quả khi nhận:** `proposalId`, `items` (vật mới / đổi: id hoặc ref, `box`, `mount`), `alsoRemoved`, `overlaps`, `warnings`. Sau Apply, `get_proposal_status` trả thêm `created` (`ref` → id thật) và `revision` mới, để AI sửa tiếp.

### 8.4 Xem trước, Apply, Undo
**Xem trước.** Thẻ vẽ màn hình sau khi sửa bằng chính `monitor-symbols.ts`. Vật mới viền liền, vật đổi viền đứt, có chú thích. Màn hình mới thì mọi vật đều mới, nên không kẻ viền cho đỡ rối. Dưới hình là danh sách vật bị xoá và cảnh báo. Nút Enlarge mở hình lớn. Thẻ đã Apply hoặc Discard chỉ còn chữ, để khung không nặng dần.

**Apply** chạy lại toàn bộ kiểm tra trên màn hình lúc bấm:

| Màn hình từ lúc gửi đề xuất | Bấm Apply |
|---|---|
| Không đổi | Ghi |
| Đổi, nhưng không đụng vật đề xuất sửa, xoá, nối hay gắn vào | Vẽ lại hình trên màn hình mới, nhắc xem lại rồi bấm Apply lần nữa |
| Đã đổi đúng những vật đó, hoặc màn hình đã bị xoá | Từ chối, nói rõ vật nào, bảo AI đọc lại |

Các thao tác chạy trên bản sao; đúng hết mới thay vào project một lần. Sau đó mở tab Giám sát ở đúng màn hình, giữ chế độ xem / thiết kế đang dùng.

**Dữ liệu ghi ra phải chuẩn hoá sẵn.** Kết quả đi qua `normalizeScreens`. Nếu việc đó còn làm đổi một vật mà đề xuất đụng tới thì đó là lỗi và bị từ chối. Nhờ vậy mở tab sau đó không đổi gì nữa. Project chưa có màn hình nào thì ghi màn hình mới trước rồi mới mở tab, để không sinh thêm "Màn hình 1" trống.

**Ctrl+Z của tab.** Apply là một bước trong lịch sử, các bước cũ vẫn còn. Như mọi bước khác, Ctrl+Z chỉ chạy ở chế độ thiết kế. Project đổi từ đường khác (Import) vẫn xoá lịch sử như hiện nay.

**Undo trên thẻ.** Màn hình đó còn đúng như sau Apply thì trả lại bản trước (màn hình mới thì xoá đi), và cũng là một bước Ctrl+Z. Đã sửa tiếp thì từ chối như các loại khác. Nếu người dùng đã Ctrl+Z đề xuất trong tab thì trạng thái báo cho AI là `undone`.

**Đang nối PLC.** Sau Apply và Undo gọi `pmScheduleWatch`, để đọc tag mới và bit cảnh báo của thiết bị mới, kể cả khi tab đang ở chế độ thiết kế. Màn hình chỉ lưu tên biến, địa chỉ vẫn tra lúc đọc.

### 8.5 Ví dụ: trạm có 2 xi lanh, 1 servo, 1 đèn
CY01 đẩy phôi. SV01 là trục X, mang CY02 (nâng hạ, quay xuống). Đèn báo đủ phôi. Đã chạy thử với hình học thật của app: nằm trọn trong khung, không có cảnh báo, chuẩn hoá không đổi gì.

```json
{
  "intent": "edit-monitor-screen",
  "summary": "Màn hình trạm cấp phôi: đẩy phôi, trục X mang xi lanh nâng, đèn đủ phôi",
  "data": {
    "newScreen": { "name": "Trạm cấp phôi" },
    "operations": [
      { "op": "add", "ref": "khung", "type": "rect", "x": 640, "y": 360, "props": { "width": 1200, "height": 560, "shade": "0" } },
      { "op": "add", "ref": "tieu_de", "type": "text", "x": 60, "y": 120, "props": { "text": "TRẠM CẤP PHÔI", "size": 20 } },
      { "op": "add", "ref": "day", "type": "cylinder", "x": 240, "y": 460, "variable": "CY01", "props": { "stroke": 100 } },
      { "op": "add", "ref": "truc_x", "type": "servo", "x": 760, "y": 220, "variable": "SV01", "props": { "width": 420, "labelX": 60, "labelY": 26 } },
      { "op": "add", "ref": "nang", "type": "cylinder", "x": 566, "y": 285, "angle": 90, "variable": "CY02", "carrier": "truc_x",
        "props": { "stroke": 60, "labelX": 30, "labelY": -30 } },
      { "op": "add", "ref": "du_phoi", "type": "lamp", "x": 1080, "y": 460, "variable": "Part_Ready", "props": { "label": "Đủ phôi" } }
    ]
  }
}
```

Trả lời (rút gọn):

```json
{
  "accepted": true, "proposalId": "mcp-…", "status": "pending",
  "items": [
    { "ref": "truc_x", "type": "servo", "box": { "x": 526, "y": 201, "w": 450, "h": 109 }, "mount": { "x": 566, "y": 220 } },
    { "ref": "nang", "type": "cylinder", "box": { "x": 538, "y": 240, "w": 200, "h": 168 }, "mount": { "x": 566, "y": 343 } }
  ],
  "overlaps": [], "warnings": []
}
```

Nếu `nang` giữ chỗ nhãn mặc định thì nhãn đè lên chính xi lanh, và cảnh báo sẽ nói điều đó.

### 8.6 Quy tắc bố cục gửi cho AI
- Khung 1280 × 720, gốc ở góc trên trái. `x`, `y` là gốc toạ độ của ký hiệu, xem `box` để biết nó nằm đâu. Góc theo độ, thuận kim đồng hồ. Lưới 5.
- Toạ độ là lúc mọi trục ở vị trí đầu. Chừa chỗ cho nhãn (142 × 64) và hành trình xi lanh.
- Nhãn không xoay theo ký hiệu: xoay 90° thì phải dời `labelX`, `labelY` sang bên cạnh.
- Vật gắn trên trục thì đặt ở `mount` của vật cha.
- Vật thêm sau nằm trên. Khối nền thì thêm trước, hoặc dùng `order` với `back`.
- Theo ISA-101: đỏ và vàng chỉ dành cho cảnh báo, gom thiết bị theo trạm, dòng chảy từ trái sang phải, đừng nhồi quá dày. Máy lớn thì mỗi trạm một màn hình.
- Gọi `get_monitor_symbols` và `get_monitor_screens` trước khi đề xuất. Không bịa tên biến; thiếu thì hỏi người dùng.

### 8.7 Thành phần
| File | Việc |
|---|---|
| `ts/ai/monitor-screen-ops.ts` (mới) | Logic thuần: nội dung hai tool đọc, chạy thao tác, lỗi, cảnh báo, chồng lấn, xung đột |
| `monitor-screen.ts` | Tên đầu nối, `mount`, kiểm tra giá trị không tự ép. Tách phần đổi giá trị của `setField` khỏi phần tự đẩy vào khung; `setField` cho người dùng vẫn chạy như cũ |
| `monitor-screen-ui.ts` | Hàm dựng SVG nhận màn hình và dữ liệu qua tham số thay vì đọc `mon`; tab và thẻ xem trước dùng chung |
| `monitor-designer-ui.ts` | Một hàm ghi màn hình từ ngoài vào: lưu, thêm bước Ctrl+Z, đọc lại tag |
| `editor/mcp-monitor.ts` (mới) | Phần trang: kiểm tra lúc nhận, hình xem trước, Xem lớn, Apply, Undo, trạng thái |
| `contracts.ts`, `sanitizer.ts`, `apply.ts`, `mcp-read.ts`, `mcp-tools.ts`, `mcp-proposals.ts`, `ai-chat-ui.ts` | Nối intent và hai tool vào đường đi có sẵn |
| `McpPipeProtocol.cs`, `ProjectTools.cs`, `ProposalTools.cs` | Hai tool mới, mô tả ngắn của intent (chi tiết nằm ở `get_monitor_symbols`) |
| `tests/web/mcp-monitor-screen.test.js` (đọc), `mcp-monitor-edit.test.js` (ghi), `McpReadToolsTests`, `McpProposalToolsTests` | Test |

**Không làm ở bản này:** thêm ảnh, đổi tên hoặc xoá màn hình, kiểm tra va chạm khi các trục đang chạy, sửa nhiều màn hình trong một đề xuất.
