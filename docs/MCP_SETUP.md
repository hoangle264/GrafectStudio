# Kết nối AI với GrafcetStudio qua MCP

GrafcetStudio có một MCP server nhỏ là `GrafcetStudio.Mcp.exe`. Client MCP (Claude Desktop, Claude Code, Cursor, VS Code…) tự chạy exe này. Exe nói chuyện với app GrafcetStudio đang mở qua named pipe của Windows: không mở cổng mạng, và chỉ tài khoản Windows đang dùng mới kết nối được. Thiết kế đầy đủ ở [DESIGN_MCP.md](DESIGN_MCP.md).

Hiện tại (P2) chỉ có tool `get_status`, dùng để kiểm tra đã kết nối được hay chưa. Tool này không gửi dữ liệu project nào.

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
