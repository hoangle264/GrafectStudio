# GrafcetStudio

Ứng dụng desktop vẽ sơ đồ **GRAFCET / SFC** (IEC 60848) và sinh code cho PLC. AI ngoài sẽ đề xuất thay đổi qua MCP.

## Tính năng chính
- Vẽ sơ đồ trên canvas SVG: Step, Transition, nhánh song song (AND-split/join), Macro Step, action qualifier (N, S, R, P, L, D...).
- Quản lý project: Unit, Diagram, Struct Data, biến toàn cục, IO Mapping.
- Struct Data, biến toàn cục và Physical IO lấy từ một file Excel (variable workbook): Sync, Export, liên kết file.
- Sinh code (chạy ở C#):
  - **Keyence**: file mnemonic `.mnm` (Units, Error, System, Orchestrator, Devices), dùng template Handlebars.
  - **Siemens LAD**: XML SimaticML cho FC, từ template `.hbs` dạng text.
- Đẩy XML vào TIA Portal qua Openness bridge (V19). Luôn có đường import thủ công.
- Đề xuất AI (biến, struct, IO mapping, flow): luôn xem trước rồi mới Apply. Kết nối AI qua MCP đang làm, xem [DESIGN_MCP.md](DESIGN_MCP.md).

## Kiến trúc
```text
WPF Window (WebView2)
 ├─ Web UI (HTML + TypeScript → JS, classic script)   src/web
 └─ C# Core (Prism + DryIoc)                          src/GrafcetStudio.App
      ├─ Generators, Template (Handlebars), quyền AI, File I/O
      └─ SimaticML (XML Siemens) + TiaBridge.V19 (.NET 4.8)
```
- Hai bên giao tiếp bằng `chrome.webview.postMessage` (web → C#) và `ExecuteScriptAsync` (C# → web).
- Chi tiết xem [ARCHITECTURE.md](../ARCHITECTURE.md).

## Cấu trúc thư mục
```text
src/
  GrafcetStudio.App/             WPF host, generators, AI, services
  GrafcetStudio.App.Tests/       xUnit tests
  GrafcetStudio.TiaBridge.V19/   bridge .NET 4.8 gọi TIA Openness
  GrafcetStudio.TiaBridge.Contracts/  model dùng chung với bridge
  SimaticML/                     thư viện dựng XML Siemens
  web/                           ts/ (nguồn), js/ (biên dịch), css/, index.html
templates/   template .hbs (Keyence, siemens-lad, devices)
assets/      icon
docs/        tài liệu kỹ thuật
tests/       báo cáo kiểm thử
```

## Yêu cầu và cách chạy
- Windows 10/11, **.NET 8 SDK**, Node.js 18+.
- TIA Portal V16–V19 (tùy chọn, chỉ cần khi dùng Push to TIA).

```powershell
npm install
npm run typecheck
npm run build          # biên dịch ts -> src/web/js
dotnet build GrafectStudio.sln
dotnet test
dotnet run --project src/GrafcetStudio.App/GrafcetStudio.App.csproj
```

## AI
App không cần API key. AI ngoài (Claude Desktop, Claude Code, Cursor...) sẽ kết nối qua MCP; kế hoạch ở [DESIGN_MCP.md](DESIGN_MCP.md).

## Tài liệu
| Tài liệu | Nội dung |
|---|---|
| [ARCHITECTURE.md](../ARCHITECTURE.md) | Kiến trúc, bridge, AI |
| [DESIGN_MCP.md](DESIGN_MCP.md) | Kế hoạch AI qua MCP (thay Gemini) |
| [MCP_SETUP.md](MCP_SETUP.md) | Bật MCP và cấu hình Claude Desktop / Claude Code |
| [DESIGN_PLC_MONITOR.md](DESIGN_PLC_MONITOR.md) | Theo dõi step trên PLC thật qua OPC UA (chỉ đọc) |
| [DESIGN_MONITOR_SCREEN.md](DESIGN_MONITOR_SCREEN.md) | Màn hình giám sát do người dùng tự thiết kế (GĐ 1–5 đã code) |
| [DESIGN_KV_LOAD.md](DESIGN_KV_LOAD.md) | Nút Nạp vào KV STUDIO: thêm / thay module trong project đang mở, sao lưu, đọc lại để kiểm |
| [TASK_KV12_IMPORT.md](TASK_KV12_IMPORT.md) | Việc cho Claude trên máy có KV STUDIO 12: thử cách nạp mnemonic, kèm script dò |
| [DESIGN_KV_CLIPBOARD.md](DESIGN_KV_CLIPBOARD.md) | Copy sang KV STUDIO: dán chữ vào Mnemonic list, định dạng clipboard nhị phân (đang tìm hiểu) |
| [TECH_DEBT.md](../TECH_DEBT.md) | Nợ kỹ thuật |
| [instruction.md](../instruction.md) | Hướng dẫn phát triển phần web |
