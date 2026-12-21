# Theo dõi step PLC trực tiếp (PLC Monitor) – OPC UA trước

Ngày: 2026-12-21 · Trạng thái: thiết kế, chưa viết code

## 1. Mục tiêu
Kết nối app với PLC thật, **chỉ đọc**, và tô sáng trên sơ đồ GRAFCET step nào đang chạy.

Không làm: mô phỏng, ghi xuống PLC, force bit, sửa giá trị.

## 2. Vì sao chọn OPC UA
- KV-8000 / KV-X dùng biến (ví dụ `stSequence.indata.stepin`), không gán địa chỉ.
- Host Link (cổng 8501, lệnh `RD`, `RDS`…) chỉ đọc theo **địa chỉ thiết bị**, không đọc theo tên biến.
  Thư viện `PlcComm.KvHostLink` (fa-yoshinobu) có hỗ trợ KV-X500 / KV-8000 nhưng cũng chỉ đọc theo địa chỉ.
- Giao thức HMI đọc theo tên biến (cổng 8502) không có tài liệu công khai → không dùng.
- KV-X520 và KV-8000A có sẵn **OPC UA server**: đọc theo tên biến, kể cả struct; chỉ cần LAN, không cần internet.
  (KV-8000 thường: kiểm tra firmware.)
- Dùng lại được cho hãng khác: Siemens S7-1200 (FW ≥ V4.4) / S7-1500 có OPC UA nhưng **cần license runtime phía PLC**;
  S7-300/400 không có. Mitsubishi, Omron đời mới: kiểm tra từng dòng khi cần.

### Cài đặt phía PLC (KV STUDIO 11.5 trở lên)
1. Bật OPC UA server trong cài đặt unit.
2. Biến global cần đọc: đặt quyền **OUT** (chỉ đọc). Biến Private bên ngoài không thấy.
3. Tải project xuống PLC. Thêm biến cần đọc thì tải lại.
4. Cổng mặc định `opc.tcp://IP_PLC:4840`.

Lưu ý: KV-X chỉ chạy OPC UA trên 1 cổng Ethernet; một struct trọn vẹn tính là 1 mục theo dõi (giới hạn ~2.000 mục).

## 3. Quyết định thiết kế

### 3.1 Hai lớp: "step → tag" dùng chung, "đọc tag" riêng từng giao thức
Cổng đọc **không** hỏi "step này có đang bật không". Nó chỉ trả lời "tag X đang có giá trị gì".

| Lớp | Ở đâu | Việc |
|---|---|---|
| `StepWatchResolver` | Web (TS), cạnh `src/web/ts/codegen/payload.ts` | Từ project + sơ đồ: cần đọc tag nào, và từ giá trị suy ra step nào đang chạy |
| `ITagReader` | C# (`Services/PlcMonitor/`) | Kết nối, đăng ký danh sách tag, đẩy giá trị khi đổi. Không biết gì về GRAFCET |

Lý do: logic step → địa chỉ đã có sẵn trong `payload.ts` (`resolveStepAddress`, `flowVariable`, `flowMemberTag`)
và là nơi duy nhất sinh code dùng. Nếu mỗi bộ đọc (OPC UA, Host Link, SLMP, FINS) tự trả lời "step có bật không"
thì kiến thức GRAFCET bị chép lại ở từng bộ, và sẽ lệch khỏi code sinh ra.

Thêm hãng mới = thêm một `ITagReader`, giống cách sinh code tra bộ sinh theo Platform.

### 3.2 Step đang chạy đọc từ đâu (đã có sẵn trong app)
App tự sinh code nên biết chính xác biến nào giữ trạng thái step của từng sơ đồ (docs/DESIGN_FLOW_STRUCT.md):

| `addressMode` | Tag cần đọc | Step n đang chạy khi |
|---|---|---|
| Word | `<Flow>.ActiveWord` (DWord), hoặc member đã gán trên sheet Flow (ví dụ `st_alg.SqIn.StepIN`) | bit n−1 = 1 |
| Numeric | `<Flow>.StepNo` (DInt), hoặc member đã gán | giá trị = `StepValue` của step (10, 20…) |
| Bool | `execAddress` của từng step (MR100…), hoặc địa chỉ nhập tay | bit = 1 |

Vì vậy hai câu hỏi trong ghi chú ban đầu ("`stepin` là số hay dãy bit", "mỗi sơ đồ có biến riêng không")
không cần hỏi: chế độ của sơ đồ quyết định cách hiểu, và mỗi sơ đồ có biến flow riêng (FlowCode trên sheet Flows).

Chế độ Word: đọc **cả DWord** rồi tách bit trong app. Mỗi flow chỉ tốn 1 mục theo dõi, và không cần truy cập
`F.ActiveWord.17` qua OPC UA (cách truy cập bit này vẫn chưa thử trên KV thật).

Chế độ Bool: địa chỉ là **thiết bị** (MR…). OPC UA của KV có thể chỉ công bố biến global, không công bố thiết bị →
kiểm tra ở GĐ 0. Nếu không đọc được: sơ đồ Bool hiện nhãn "chưa theo dõi được", không im lặng.

### 3.3 Subscription, không đọc vòng
Dùng OPC UA Subscription / MonitoredItem (sampling ~100–200 ms): PLC chỉ gửi khi giá trị đổi.
GĐ 2 được phép đọc vòng để thử nhanh, nhưng `ITagReader` thiết kế theo kiểu đăng ký ngay từ đầu.

### 3.4 Tìm node theo tên, không ghép NodeId cứng
Dùng `TranslateBrowsePathsToNodeIds` từ đường dẫn tên (`stSequence` → `indata` → `stepin`).
Không ghép chuỗi `ns=…;s=…` trong code: namespace index có thể đổi sau mỗi lần tải chương trình.
Cache NodeId trong một phiên, tìm lại sau khi kết nối lại.

### 3.5 Dữ liệu cũ và mất kết nối
- Tự kết nối lại (`SessionReconnectHandler` của thư viện OPC Foundation, hoặc tương đương).
- Khi đang mất kết nối hoặc giá trị có quality xấu: các ô tô sáng chuyển **xám** ("dữ liệu cũ"), không giữ màu "đang chạy".

### 3.6 Chương trình trong PLC khác sơ đồ đang mở
Nếu sơ đồ đã sửa mà chưa nạp, app sẽ tô sai step mà không ai biết.
Dùng mốc **"đã nạp"** của Output diff (docs/DESIGN_OUTPUT_DIFF.md): khi bật theo dõi, nếu chưa có mốc
hoặc sơ đồ đã sửa sau thời điểm của mốc → hiện cảnh báo "Sơ đồ có thể khác chương trình trong PLC".

## 4. Chứng chỉ và bảo mật

### Chỉ đọc có làm chứng chỉ đơn giản hơn không?
**Không trực tiếp.** Trong OPC UA, bảo mật được chọn cho **cả kết nối** (SecureChannel), không theo từng thao tác.
Một client chỉ đọc vẫn đi qua đúng các bước bắt tay như client đọc/ghi.
"Chỉ đọc" là chuyện **quyền trên biến** (OUT phía PLC) và việc app không bao giờ gọi Write. Đó là một lớp riêng.

Thứ quyết định độ phức tạp là **chế độ bảo mật mà PLC cho phép**:

| Mức | Chứng chỉ | Việc người dùng phải làm | Ghi chú |
|---|---|---|---|
| A. Security None + Anonymous | Không trao đổi chứng chỉ | Không gì cả | Đơn giản nhất. Dữ liệu không mã hoá trên LAN; máy nào trong LAN cũng đọc được biến OUT. Ghi vẫn bị chặn nhờ quyền OUT |
| B. Sign / SignAndEncrypt | App có chứng chỉ tự ký; PLC có chứng chỉ riêng | Một lần: tin chứng chỉ PLC phía app; tin chứng chỉ app phía PLC | Cách tin chứng chỉ app phía KV: kiểm tra ở GĐ 0 |
| C. Thêm user / mật khẩu | Như A hoặc B | Nhập user/mật khẩu | Mật khẩu lưu bằng DPAPI (`ProtectedData`, gói đã có) |

Như vậy chỉ đọc **gián tiếp** giúp đơn giản hơn: vì không ghi được gì, rủi ro khi dùng mức A trên LAN xưởng offline
là chấp nhận được (người khác chỉ đọc được đúng các biến đã đặt OUT). Nếu PLC cho phép mức A thì có thể bỏ qua
toàn bộ phần chứng chỉ ở bản đầu.

### Cách app xử lý chứng chỉ (khi cần mức B)
- Chứng chỉ của app: **tự tạo lần chạy đầu** (tự ký), lưu ở `%APPDATA%\GrafcetStudio\pki\`. Người dùng không phải làm gì.
  Thư viện OPC Foundation thường đòi có chứng chỉ ngay cả ở mức A, nên vẫn tự tạo, chỉ không dùng tới.
- Chứng chỉ của PLC: lần đầu kết nối, app hiện tên và dấu vân tay (thumbprint), hỏi "Tin PLC này?" rồi nhớ lại
  (trust on first use). Chứng chỉ đổi → hỏi lại, không tự chấp nhận.
- Phía PLC: lần đầu PLC sẽ từ chối chứng chỉ app; người dùng chấp nhận nó một lần trên PLC / KV STUDIO.

### Mặc định
Hộp thoại kết nối có mục Bảo mật: **Tự chọn** (mặc định: lấy mức cao nhất PLC cho phép mà app hỗ trợ), None, Sign, SignAndEncrypt.
Code hỗ trợ A và B ngay từ đầu (với thư viện thì đó chỉ là cấu hình), còn mức thực dùng thì GĐ 0 quyết định.

## 5. Thư viện phía app (.NET 8)

| Thư viện | Giấy phép | Ghi chú |
|---|---|---|
| OPCFoundation.NetStandard.Opc.Ua.Client | **phải kiểm tra** | Chính thức, cập nhật đều, khá nặng |
| LibUA (nauful) | Apache 2.0 | Nhẹ, ít bảo trì, gói NuGet bị ẩn |
| Workstation.UaClient | miễn phí | Không có bản mới từ 02/2024 |

**Giấy phép phải kiểm tra trước khi chọn.** Trước đây UA-.NETStandard dùng giấy phép kép:
RCL cho thành viên OPC Foundation, **GPL 2.0** cho những người còn lại. Ghi chú ban đầu nói "MIT từ 2.0.3",
nhưng điều này chưa được xác nhận. Hãy mở file LICENSE trong **đúng gói và đúng version** sẽ dùng.
Nếu vẫn là GPL thì app đóng mã không dùng được → chọn LibUA.

## 6. Thành phần

### C# (`src/GrafcetStudio.App/Services/PlcMonitor/`)
```csharp
public interface ITagReader : IAsyncDisposable
{
    PlcConnectionState State { get; }           // Disconnected, Connecting, Connected, Reconnecting, Error
    event Action<PlcConnectionState, string?> StateChanged;
    event Action<IReadOnlyList<TagValue>> ValuesChanged;  // chỉ các tag vừa đổi
    Task ConnectAsync(PlcEndpoint endpoint, CancellationToken ct);
    Task WatchAsync(IReadOnlyList<string> tags, CancellationToken ct); // thay toàn bộ danh sách đang theo dõi
    Task DisconnectAsync();
}

public sealed record TagValue(string Tag, object? Value, bool Good, DateTime SourceTime);
```
- `OpcUaTagReader`: bản đầu tiên. Không có hàm Write trong interface → chỉ đọc theo cấu trúc, không chỉ theo quy ước.
- `PlcMonitorService`: giữ một reader, gom các thay đổi và đẩy lên web tối đa ~10 lần/giây qua `WebMessageRouter`.
  Kết nối và subscription chạy ngoài UI thread.
- Tag không tìm thấy trên PLC → trả `Good = false` kèm lý do, không làm hỏng cả danh sách.

### Web (TS)
- `StepWatchResolver` (cạnh `codegen/payload.ts`, dùng lại `resolveStepAddress` / `flowVariable` / `flowMemberTag`):
  với mỗi sơ đồ trả về `{ diagram, mode, tags[], stepsActive(values) → stepId[] }`.
- Thanh công cụ "PLC": ô địa chỉ, nút Kết nối / Ngắt, đèn trạng thái.
- Canvas: class tô sáng step đang chạy; class xám khi dữ liệu cũ; nhãn "chưa theo dõi được" cho sơ đồ không đọc được.

### Tin nhắn web ↔ host
| Hướng | Loại | Nội dung |
|---|---|---|
| web → host | `plcMonitor.connect` | `{ endpoint, security, user? }` |
| web → host | `plcMonitor.watch` | `{ tags: string[] }` |
| web → host | `plcMonitor.disconnect` | `{}` |
| host → web | `plcMonitor.status` | `{ state, message? }` |
| host → web | `plcMonitor.values` | `{ values: [{ tag, value, good }] }` |

## 7. Giai đoạn

| GĐ | Nội dung | Xong khi |
|---|---|---|
| 0 | Thử bằng UaExpert trên KV-X520 (không viết code) | Ghi lại: đường dẫn node của biến flow; namespace; chế độ bảo mật / đăng nhập PLC cho phép; cách tin chứng chỉ client trên KV; có thấy thiết bị MR không; đọc `ActiveWord` dạng DWord ra đúng không |
| 1 | `ITagReader` + `OpcUaTagReader`: kết nối, ngắt, tự kết nối lại, chứng chỉ (mức A và B) | App kết nối được, đèn trạng thái đúng khi rút dây mạng rồi cắm lại |
| 2 | `StepWatchResolver` + đăng ký tag lấy từ project (không nhập tay), hiện giá trị thô | Thấy giá trị ActiveWord / StepNo đổi theo máy |
| 3 | Tô sáng step, trạng thái xám khi dữ liệu cũ, cảnh báo khi sơ đồ khác mốc "đã nạp" | Tính năng chính xong |

## 8. Câu hỏi còn mở
1. Kết quả GĐ 0 (các mục trong bảng ở trên).
2. Giấy phép thư viện OPC Foundation, ở đúng version sẽ dùng.
3. Sơ đồ Orchestrator / MacroStep: tô sáng macro step dựa vào gì (step con đang chạy, hay Busy của flow con)?
4. Nhiều sơ đồ đang mở cùng lúc: chỉ theo dõi sơ đồ đang xem, hay cả project? (Đề xuất: cả project, vì mỗi flow Word / Numeric chỉ tốn 1 mục.)

## 9. Để sau
- PLC đời cũ không có OPC UA (KV Nano, KV-5000/5500, KV-7000): `ITagReader` theo Host Link, đọc địa chỉ thiết bị
  (`execAddress` của chế độ Bool đọc được trực tiếp; Word / Numeric phải gán biến flow vào DM cố định).
- Mitsubishi qua SLMP, Omron qua FINS.
- Siemens không mua license OPC UA: S7comm (ví dụ S7.Net) cần bật PUT/GET và DB không optimized,
  không hợp với code theo chuẩn V20 → chỉ là phương án dự phòng.

## Nguồn
- Thư viện Host Link: https://github.com/fa-yoshinobu/plc-comm-hostlink-dotnet
- Danh sách model / tài liệu: https://plc-comm-docs-site.fa-labo.com/
- KV-X520 (OPC UA): https://www.keyence.co.in/products/controls/plc-building-block-type/kv-x/models/kv-x520/
- KV-8000 OPC UA: https://www.keyence.com/landing/controls/pr_opc-ua_01089999.jsp
- Ví dụ cài đặt OPC UA KV-8000: http://soup01.com/en/2022/10/17/projectsetup-security-opcua-connection-wtih-twincat-tf6100-x-keyence-kv8000-2/
- OPC Foundation .NET: https://www.nuget.org/packages/OPCFoundation.NetStandard.Opc.Ua.Client
- Siemens S7-1200 FW V4.4: https://assets.new.siemens.com/siemens/assets/api/uuid:94040ec4-6ca9-4cc2-ab23-1e13c1b08e32/PR201912105727EN.pdf
