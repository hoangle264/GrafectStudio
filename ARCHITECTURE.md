# GrafcetStudio — Kiến trúc

## Tổng quan
```text
WPF Window (.NET 8, WebView2)
 ├─ Web UI (src/web)                 HTML + CSS + TypeScript → JS (classic script)
 │    canvas SVG, bảng biến, tree, khung Xem trước đề xuất AI, modal sinh code
 └─ C# Core (src/GrafcetStudio.App)  Prism + DryIoc, IEventAggregator
      ├─ Generators (ICodeGenerator, tra theo Platform)
      ├─ TemplateManager (Handlebars.Net) + TemplateLoader
      ├─ AI: AiPermissionStore, AiAuditLog, Mcp/* (docs/DESIGN_MCP.md)
      ├─ File I/O, ConfigService
      ├─ PLC Monitor: đọc PLC qua OPC UA, chỉ đọc (Services/PlcMonitor, docs/DESIGN_PLC_MONITOR.md)
      ├─ Nạp vào KV STUDIO: điều khiển cửa sổ KV STUDIO (Services/KvStudio, docs/DESIGN_KV_LOAD.md)
      └─ Siemens TIA push (Bridge / Reflection / Unavailable)
src/SimaticML                         dựng XML Siemens (FC, FB, DB, UDT)
src/GrafcetStudio.TiaBridge.Shared    source + MSBuild dùng chung cho mọi bridge TIA
src/GrafcetStudio.TiaBridge.V19/.V20  exe .NET 4.8 mỗi version TIA, gọi TIA Openness
src/GrafcetStudio.TiaBridge.Contracts model dùng chung App ↔ Bridge
src/GrafcetStudio.Mcp                 exe MCP (stdio) cho AI ngoài, gọi app qua named pipe
src/GrafcetStudio.Mcp.Contracts       giao thức pipe dùng chung App ↔ exe MCP
```

## Phân chia trách nhiệm
**Web (`src/web`)**: toàn bộ giao diện, soạn sơ đồ, lưu `localStorage`, dựng payload sinh code (`payload.ts`), tính địa chỉ step, làm sạch context cho AI, xem trước/Apply đề xuất AI.

**kvladder (`src/web/vendor/kvladder`)**: lõi dùng chung với extension VS Code, đọc file `.mnm` của Keyence, tách rung, so sánh hai bản và vẽ ladder ra SVG. File `kvladder.js` và `types/` là bản sinh từ repo kvladder (`node scripts/bundle.mjs --out <thư mục này>`), không sửa tay. Script định nghĩa biến toàn cục `kvladder`, kiểu khai báo ở `src/web/ts/types/kvladder.d.ts`, test ở `tests/web/kvladder-bundle.test.js`. Màn hình output diff dùng nó để vẽ từng rung thành ladder (`codegen/output-ladder.ts`). Việc tách rung và tạo khoá vẫn ở C# (`KeyenceRungExtractor`); test `GoldenOutput_SplitMatchesKvladder` và `tests/web/kvladder-bundle.test.js` cùng so với `KeyenceGoldenRungs.json` để hai bộ tách không lệch nhau.

**C# (`src/GrafcetStudio.App`)**: sinh code, render template, lưu quyền AI, hộp thoại file native, đẩy XML vào TIA. Địa chỉ step do web tính, C# chỉ đọc (thiếu là báo lỗi).

## Nền tảng sinh code
| Platform | Generator | Đầu ra |
|---|---|---|
| `Keyence` | `MultiFileGenerator` (+ `KeyenceGenerator`, Error, System, Orchestrator, DeviceManager, MapIO) | `.mnm`, trình bày như file KV STUDIO xuất (`KeyenceMnemonicFormat`: một dấu cách giữa toán hạng, comment cuối dòng từ cột 26, bỏ dòng trống, CRLF; dòng `;DEVICE:` trong template thành `DEVICE:` vì KV STUDIO từ chối file có `;`, và file có `;MODULE:` được thêm `END`/`ENDH` nếu thiếu — template block editor chỉ nhận dòng `;` là comment nên phần này làm trong code), ghi UTF-16 LE có BOM. `KeyenceRungExtractor` bỏ qua các dòng khung file này |
| `siemens-lad` | `SiemensLadDslGenerator` | XML FC (template `.hbs` dạng text → SimaticML) |

Template Handlebars nằm ở `templates/`, nạp bởi `TemplateLoader` theo tên chuẩn: `unit.hbs` (cả module của một unit: header, Error, Manual, Origin, Auto, Output), `step-body.hbs`, `devices/*.hbs`, `simple/*.hbs`, `files/project/*.hbs` (file xuất tự thêm)... Đầu ra Keyence dạng `điều kiện -> INST đích` được `MnemonicEmitter` đổi thành mnemonic.

## Giao thức bridge
**Web → C#** (`chrome.webview.postMessage({ type, payload })`). `MainWindow` chuyển mọi message cho `WebMessageRouter` (`Services/WebMessageRouter.cs`): mỗi `type` thành một Prism event, orchestrator tương ứng xử lý. `type` lạ hoặc thiếu thì bỏ qua. Test `WebMessageRouterTests.RoutesEveryMessageThePageSends` giữ danh sách dưới đây.

| type | Việc |
|---|---|
| `GENERATE_CODE` | sinh code theo payload |
| `EXPORT_CODE` | xuất file hoặc ZIP |
| `PUSH_SIEMENS_LAD` | sinh XML và đẩy vào TIA |
| `BROWSE_CODEGEN_PATH` | chọn đường dẫn device library / template / output |
| `AI_PERMISSIONS` | đọc / cấp / thu hồi quyền chia sẻ dữ liệu với AI theo project |
| `MCP_SETTINGS` | đọc trạng thái / bật / tắt MCP server |
| `MCP_TOOL_RESULT` | trả lời một tool call MCP mà host đã gửi xuống bằng `mcpHandleToolRequest` |
| `READ_TEMPLATE_FILE` / `WRITE_TEMPLATE_FILE` | đọc / ghi một file template cho Template Editor |
| `CREATE_OUTPUT_TEMPLATE` | tạo file xuất tự thêm mới (`files/project/<Tên>.hbs`), không ghi đè |
| `LIST_TEMPLATE_FILES` | liệt kê file trong thư mục template |
| `SET_TEMPLATE_ROOT` | đổi thư mục template |
| `VALIDATE_TEMPLATE` | kiểm cú pháp Handlebars |
| `PREVIEW_TEMPLATE` | render thử template với project hiện tại |
| `LIST_TEMPLATE_VARIABLES` | danh sách biến template dùng được |
| `READ_VARIABLE_WORKBOOK` | đọc file Excel biến (Struct / Variables / IO) |
| `EXPORT_VARIABLE_WORKBOOK` | ghi project ra file Excel biến |
| `VARIABLE_WORKBOOK_FILE` | thao tác trên file Excel đã link (`check`, `open`, `watch`, `backup`, thêm sheet / dòng) |
| `READ_FLOW_RELATIONS` | đọc quan hệ flow từ file Excel |
| `CHECK_FLOW_RELATIONS` / `SAVE_FLOW_RELATIONS` | kiểm / ghi các dòng quan hệ flow sửa trong app |
| `LOAD_DEVICE_LIBRARY` / `VALIDATE_DEVICE_LIBRARY` / `SAVE_DEVICE_LIBRARY` | Device Library editor: đọc / kiểm / ghi `Devices.json` |
| `PLC_MONITOR` | PLC Monitor: `connect` / `watch` / `disconnect` / `trust` (chỉ đọc, không có lệnh ghi) |
| `KV_STUDIO` | Nạp module vào project đang mở ở KV STUDIO: `check` / `prepare` / `write` / `openBackup` (trả về `receiveKvStudio`) |

Lưu và mở project là Export / Import JSON ở phía web (`editor/export.ts`), không qua C#.

**C# → Web** (`ExecuteScriptAsync`, trong `WebViewBridgeService`): `receiveGeneratedCode`, `receiveError`, `receiveAiGrants`, `receiveMcpStatus`, `mcpHandleToolRequest`, `mcpCancelToolRequest`, `receiveCodegenPath`, `receiveSavedPaths`, `receiveTemplateFile`, `receiveSiemensTiaPushResult`, `receiveVariableWorkbook`, `receiveVariableWorkbookExport`, `receiveVariableWorkbookFile`, `receiveFlowRelations`, `receiveDeviceLibrary`, `receiveDeviceLibraryIssues`, `receiveDeviceLibrarySaved`, `receivePlcMonitor`.

Đổi tên callback hoặc `type` phải sửa cả hai phía.

## Luồng AI
App không còn gọi API AI (đã bỏ Gemini). AI ngoài sẽ kết nối qua MCP, kế hoạch ở [docs/DESIGN_MCP.md](docs/DESIGN_MCP.md):
```text
Client MCP → GrafcetStudio.Mcp.exe (stdio) → named pipe → app → WebView
đề xuất → parser + validator → xem trước (dry-run) → Apply
```
- AI chỉ đề xuất, không tự sửa project. Đọc dữ liệu phải qua thẻ xin quyền theo từng loại dữ liệu.
- Intent: create-variable, clone-variable, map-io, create-structure, create-diagram (sơ đồ rỗng), create-flow (chỉ thêm vào sơ đồ đã có), edit-flow-relations (Apply mở trang Flow Relations với bản nháp, Save mới ghi Excel).
- Hiện có: khung Xem trước/Apply/Undo, thẻ xin quyền, nút Review flow (kiểm tra offline), MCP server (bật trong khung AI Preview, cấu hình client ở [docs/MCP_SETUP.md](docs/MCP_SETUP.md)) với `get_status`, 9 tool đọc, `review_diagram`, `validate_project`, `generate_preview`, `submit_proposal` và `get_proposal_status`; mỗi loại dữ liệu hỏi quyền lần đầu, đề xuất hiện ở khung AI Preview và chỉ Apply mới sửa project.

## Đẩy vào TIA Portal
`SiemensTiaPushOrchestrator` sinh XML rồi gọi `ISiemensTiaProjectService`:
- `bridge` (mặc định): chạy `GrafcetStudio.TiaBridge.{V19|V20}.exe` theo version chọn trong modal (`SiemensTiaConfig.TiaVersion`, mặc định V19), giao tiếp bằng file JSON và stdout. Bridge từ chối request của version khác.
- Version TIA của push ghi đè `TIA_VERSION` trong template (`CodegenPayload.tiaVersion`). Cả `siemens-lad` và `siemens-db` set `SimaticMLAPI.TIA_VERSION` rõ ràng qua `SiemensTiaXmlVersion`.
- Mỗi bridge chỉ là một csproj đặt `<TiaVersion>` và import `TiaBridge.Shared.targets`. `Siemens.Engineering.dll` tham chiếu `Private=false`, nạp lúc chạy qua `AssemblyResolve`. Máy không có Openness của version đó thì build ra stub báo `TiaNotInstalled`.
- `reflection`: nạp `Siemens.Engineering.dll` bằng reflection (chỉ để debug, không theo version chọn trong modal).
- Biến môi trường: `GRAFCETSTUDIO_TIA_IMPORT_MODE`, `GRAFCETSTUDIO_TIA_BRIDGE_PATH[_V{n}]` (exe hoặc thư mục), `GRAFCETSTUDIO_TIA_OPENNESS_DIR[_V{n}]`.
- Luôn giữ đường import XML thủ công. Chưa xác nhận import và compile thật trên TIA (V19 lẫn V20). Setup V20: `docs/SIEMENS_TIA_V20_QUICK_SETUP.md`.

## Công nghệ
| Lớp | Công nghệ |
|---|---|
| Host | WPF, .NET 8, WebView2 |
| Giao diện | HTML, CSS, TypeScript (tsc, không bundler; kvladder nhận bản đã gói sẵn) |
| DI / sự kiện | Prism 9 + DryIoc |
| Template | Handlebars.Net |
| Parser biểu thức | Sprache |
| Test | xUnit |
| AI | MCP server (docs/DESIGN_MCP.md) |

Xem thêm [docs/README.md](docs/README.md).
