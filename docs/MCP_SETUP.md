# Kết nối AI với GrafcetStudio qua MCP

GrafcetStudio có một MCP server nhỏ là `GrafcetStudio.Mcp.exe`. Client MCP (Claude Desktop, Claude Code, Cursor, VS Code…) tự chạy exe này. Exe nói chuyện với app GrafcetStudio đang mở qua named pipe của Windows: không mở cổng mạng, và chỉ tài khoản Windows đang dùng mới kết nối được. Thiết kế đầy đủ ở [DESIGN_MCP.md](DESIGN_MCP.md).

Các tool hiện có. Tool đọc không sửa gì; tool đề xuất chỉ đưa đề xuất vào khung AI Preview, project chỉ đổi khi bạn bấm **Apply**. Không tool nào lưu file, ghi Excel hay đẩy code vào PLC/TIA Portal.

| Tool | Việc |
|---|---|
| `get_status` | Kiểm tra đã kết nối được chưa. Không gửi dữ liệu project. |
| `get_conventions` | Quy ước riêng của app (vd. step cuối tự quay về step đầu, không vẽ nối) cộng ghi chú của bạn. Không gửi dữ liệu project. |
| `get_project_summary`, `get_plc_config` | Tóm tắt project; loại PLC và chế độ địa chỉ của từng sơ đồ (không gửi IP/port) |
| `list_units`, `list_diagrams`, `get_diagram` | Unit, danh sách sơ đồ, nội dung một sơ đồ |
| `list_variables`, `get_io_mapping`, `list_device_types` | Biến, gán IO, kiểu thiết bị |
| `get_flow_relations` | Flow Relations của workbook Excel đã liên kết |
| `get_monitor_symbols` | Các ký hiệu vẽ được trong tab Monitoring và quy tắc bố cục. Không gửi dữ liệu project, không hỏi quyền. |
| `get_monitor_screens` | Danh sách màn hình giám sát và thiết bị; hoặc mọi vật của một màn hình. Dùng quyền **Biến** và **Thông tin sơ đồ**. |
| `review_diagram`, `validate_project` | Rà lỗi một sơ đồ; chạy các bước kiểm tra của Generate cho cả project |
| `generate_preview` | Sinh code `keyence` hoặc `siemens-lad` của một unit để AI đọc. Không ghi file. Cần quyền riêng **Code PLC sinh ra**: cho phép mọi dữ liệu project khác vẫn không cho đọc code. |
| `submit_proposal` | Đề xuất một thay đổi: tạo biến, nhân bản biến, gán IO, tạo kiểu thiết bị, tạo sơ đồ rỗng, thêm step/transition vào sơ đồ đã có, sửa Flow Relations, vẽ hoặc sửa một màn hình Giám sát. App kiểm tra rồi hiện ở khung AI Preview. |
| `get_proposal_status` | Cho AI biết đề xuất đang chờ, đã Apply hay đã bị bỏ. |

Lần đầu AI đọc một loại dữ liệu, khung AI Preview hiện thẻ xin quyền kèm đúng dữ liệu sẽ gửi. Chọn **Cho phép một lần**, **Cho phép đến khi tắt app**, **Luôn cho phép với project này** hoặc **Từ chối**. Nếu không trả lời trong 45 giây, AI nhận lỗi và có thể hỏi lại. Nút **Thu hồi quyền** thu hồi mọi quyền đã cấp.

Đề xuất của AI hiện thành thẻ trong khung AI Preview, có **Apply**, **Edit**, **Discard** và **Undo** sau khi Apply. Đề xuất sửa Flow Relations hiện bảng các dòng thêm (xanh), sửa (vàng), xoá (đỏ); **Apply** mở trang Flow Relations với thay đổi là bản nháp, bạn xem lại rồi bấm **Save to Excel** mới ghi vào file.

Đề xuất màn hình Giám sát hiện **hình vẽ** của màn hình sau khi sửa: vật mới viền liền, vật đổi viền đứt, kèm danh sách vật bị xoá và cảnh báo chồng lấn. Bấm **Enlarge** để xem lớn. **Apply** mở tab Monitoring ở đúng màn hình đó.

- Màn hình đã đổi sau khi AI gửi: nếu không đụng tới vật trong đề xuất, lần bấm Apply đầu chỉ vẽ lại hình, bấm lần nữa mới ghi. Nếu bạn đã sửa đúng những vật đó thì đề xuất bị từ chối và phần bạn sửa được giữ.
- **Undo** trên thẻ chỉ trả lại màn hình đó. Trong tab, ở chế độ Thiết kế, Ctrl+Z cũng được.
- AI không thêm ảnh máy được: bạn tự thêm, AI dời và đổi cỡ được.

Câu mẫu:
- "Vẽ màn hình giám sát cho trạm cấp phôi, gồm CY01, CY02, SV01 và đèn đủ phôi."
- "Các thiết bị chưa nằm trên màn hình nào thì vẽ vào một màn hình mới, gom theo trạm."
- "Trên màn hình Trạm cấp phôi, dời các vật đang chồng lên nhau ra."

### Quy ước của app

Sơ đồ trong GrafcetStudio cố ý khác GRAFCET sách vở ở vài chỗ (step cuối tự quay về step đầu, transition trống là hợp lệ, CASE 10/20/30…). MCP server gửi danh sách quy ước này cho AI ngay lúc kết nối (server instructions) và qua tool `get_conventions`, để AI không báo những chỗ đó là lỗi. Danh sách có sẵn nằm ở `src/GrafcetStudio.Mcp/Conventions.cs`.

Muốn thêm quy ước của riêng bạn thì ghi vào file `%APPDATA%\GrafcetStudio\ai-conventions.md`, mỗi quy ước một dòng gạch đầu dòng. Quy ước của bạn được ưu tiên hơn danh sách có sẵn. Không cần build lại: `get_conventions` đọc file ở mỗi lần gọi, còn server instructions đọc lúc client khởi động MCP server, nên khởi động lại client (hoặc `/mcp` reconnect) để AI thấy ngay từ đầu.

## 1. Bật MCP trong app

1. Mở GrafcetStudio.
2. Mở khung **AI Preview** (nút AI Preview trên thanh menu, hoặc tab AI Preview ở panel bên phải).
3. Dòng **MCP** ở đầu khung: bấm **Turn on**. Dòng chữ đổi thành `MCP: On. AI clients can connect.`
4. Bấm **Copy path** để lấy đường dẫn `GrafcetStudio.Mcp.exe`, dùng cho bước 2.

MCP mặc định tắt. App nhớ lựa chọn này (lưu ở `%APPDATA%\GrafcetStudio\config.json`, khoá `McpEnabled`). Lần sau mở app, MCP tự bật lại nếu lần trước để bật.

Chỉ một cửa sổ GrafcetStudio được bật MCP cùng lúc. Cửa sổ thứ hai bật sẽ báo lỗi.

Exe nằm ở:
- Bản portable: `<thư mục app>\mcp\GrafcetStudio.Mcp.exe`
- Bản build từ mã nguồn: `src\GrafcetStudio.App\bin\Debug\net8.0-windows\mcp\GrafcetStudio.Mcp.exe` (cần .NET 8 runtime)

Với bản build từ mã nguồn, không cần tắt client MCP khi build lại. Nếu code MCP có đổi, client vẫn chạy bản cũ cho đến khi khởi động lại; bản cũ nằm tạm trong thư mục `mcp` với đuôi `.old` và tự bị xoá ở lần build sau.

Các ví dụ dưới đây dùng `C:\GrafcetStudio\mcp\GrafcetStudio.Mcp.exe`. Đây chỉ là ví dụ: phải thay bằng đường dẫn vừa copy, nếu không client sẽ không chạy được exe.

Không cần tự chạy exe trong terminal. Chạy tay thì exe chỉ đứng chờ dữ liệu; client MCP sẽ tự khởi động nó.

## 2. Cấu hình client

### Claude Desktop

1. Mở **Settings → Developer → Edit Config** để biết file `claude_desktop_config.json` nằm ở đâu. Bản cài thường là `%APPDATA%\Claude\claude_desktop_config.json`; bản cài từ Microsoft Store là `%LOCALAPPDATA%\Claude-Data\claude_<mã>\claude_desktop_config.json`.
2. Thoát hẳn Claude Desktop **trước khi sửa file**: chuột phải biểu tượng Claude ở khay hệ thống → **Quit**. Đóng cửa sổ thôi thì app vẫn chạy ngầm, và có thể ghi đè file khi thoát, làm mất phần vừa thêm.
3. Thêm `grafcetstudio` vào `mcpServers`, giữ nguyên các server và phần `preferences` đã có. Trong JSON phải viết `\\` thay cho `\`:

```json
{
  "mcpServers": {
    "grafcetstudio": {
      "command": "C:\\GrafcetStudio\\mcp\\GrafcetStudio.Mcp.exe"
    }
  }
}
```

4. Lưu file rồi mở lại Claude Desktop. Trong **Settings → Developer**, `grafcetstudio` phải hiện trạng thái running.

### Claude Code

```powershell
claude mcp add --scope user grafcetstudio -- "C:\GrafcetStudio\mcp\GrafcetStudio.Mcp.exe"
```

- `--scope user`: dùng được trong mọi thư mục. Bỏ đi thì chỉ dùng trong thư mục hiện tại.
- Kiểm tra bằng `claude mcp list`, hoặc lệnh `/mcp` trong phiên Claude Code.

### Client khác

Client nào chạy được MCP server kiểu stdio đều dùng được: command là đường dẫn exe, không cần tham số.

## 3. Kiểm tra

Hỏi AI: "Gọi get_status của grafcetstudio". Kết quả mong đợi:

| Tình huống | AI nhận được |
|---|---|
| App mở, MCP bật | `{"connected":true, "app":{"app":"GrafcetStudio", ...}}` |
| App mở, MCP tắt | `GrafcetStudio is open but its MCP server is turned off...` |
| App chưa mở | `GrafcetStudio is not running...` |

## Ghi chú

- Biến môi trường `GRAFCETSTUDIO_MCP_PIPE` đổi tên pipe ở cả app lẫn exe. Chỉ dùng cho test hoặc khi chạy hai bản build cạnh nhau.
- Exe ghi log ra stderr. stdout dành riêng cho giao thức MCP.
- Mỗi lần tool trả dữ liệu, app ghi tên tool và số byte vào `%APPDATA%\GrafcetStudio\ai_audit.log` (không ghi nội dung).
- Sau khi cập nhật app, thoát hẳn client MCP rồi mở lại để nó nạp danh sách tool mới.
