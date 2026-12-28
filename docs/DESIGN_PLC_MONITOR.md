# Theo dõi step PLC trực tiếp (PLC Monitor) – OPC UA trước

Ngày: 2026-12-21 · Trạng thái: đã làm GĐ 1–3 trên nhánh `feat/plc-monitor`, đã thử với OPC UA server trong test; **chưa thử với PLC thật** (GĐ 0 còn chờ)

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
Dùng mốc **"đã nạp"** của Output diff (docs/DESIGN_OUTPUT_DIFF.md): lúc đánh dấu, app lưu chữ ký step của sơ đồ;
khi theo dõi, sơ đồ có chữ ký khác → cảnh báo "Sơ đồ có thể khác chương trình trong PLC" (chi tiết ở mục 6).

### 3.7 Khóa sửa flow khi đang kết nối (2026-12-27)
Khi app đã kết nối với PLC thì không sửa được flow, để sơ đồ trên màn hình luôn là chương trình đang được theo dõi.
- Khóa từ lúc kết nối thành công đến khi bấm Ngắt hoặc kết nối báo lỗi. Mất kết nối tạm thời (đang thử lại) vẫn khóa.
- Bị chặn: vẽ, kéo, xóa, dán, Undo/Redo, Properties của step/transition, thêm/xóa/đổi tên/nhân bản sơ đồ, Save Properties của sơ đồ,
  xóa unit, chuyển sơ đồ sang unit khác, New/Import Project, Apply/Undo đề xuất flow và sơ đồ của AI.
- Vẫn dùng được: chọn, zoom, đổi tab, copy, export, Generate Code, màn hình Monitoring, Variables, IO Mapping, Excel.
- Code: `flow-lock.ts`. Lệnh mới có sửa flow phải gọi `flowEditBlocked()` ở đầu; `afterChange()` hoàn tác mọi sửa đổi lọt qua.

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

### Mặc định (đã làm)
Hộp thoại kết nối có mục Bảo mật:
- **Tự chọn** (mặc định): dùng None nếu PLC cho phép. Vì app chỉ đọc nên đặt sự đơn giản lên trước. Nếu PLC không cho None thì dùng mức PLC đưa ra.
- **None**: PLC không cho None thì báo lỗi, không tự chuyển sang mức khác.
- **Có mã hoá**: chọn mức an toàn nhất PLC đưa ra; PLC chỉ có None thì báo lỗi.

Mật khẩu **không lưu** (chỉ giữ trong bộ nhớ lúc kết nối); địa chỉ, mức bảo mật và user lưu trong project (`project.plcMonitor`).
Chứng chỉ của PLC mà người dùng đã tin: `%APPDATA%\GrafcetStudio\pki\trusted-plcs.txt` (mỗi dòng một thumbprint).

## 5. Thư viện phía app (.NET 8)

| Thư viện | Giấy phép | Ghi chú |
|---|---|---|
| **OPCFoundation.NetStandard.Opc.Ua.Client 1.5.378.210** (đã chọn) | MIT (đã kiểm tra file LICENSE trong gói) | Chính thức. Bản 2.0.x chỉ hỗ trợ net10/net11/net48, app đang chạy net8, nên dùng bản 1.5.378.210 (cũng MIT, có net8.0) |
| LibUA (nauful) | Apache 2.0 | Nhẹ, ít bảo trì, gói NuGet bị ẩn |
| Workstation.UaClient | miễn phí | Không có bản mới từ 02/2024 |

Đã kiểm tra 2026-12-21: nuspec của 2.0.3 / 2.0.4 ghi `MIT`; file LICENSE.txt trong gói 1.5.378.210 (Client và Server)
là "OPC Foundation MIT License 1.00". Khi nâng app lên net10 thì có thể chuyển sang 2.0.x.

## 6. Thành phần (đã làm)

### C# (`src/GrafcetStudio.App/Services/PlcMonitor/`)
| File | Việc |
|---|---|
| `ITagReader.cs` | Interface đọc tag: `ConnectAsync`, `WatchAsync` (thay cả danh sách), `DisconnectAsync`, sự kiện `StatusChanged` / `ValuesChanged`. **Không có Write**: chỉ đọc theo cấu trúc, không chỉ theo quy ước |
| `OpcUaTagReader.cs` | Bản OPC UA: chọn endpoint theo mức bảo mật, tự tạo chứng chỉ app, hỏi tin chứng chỉ PLC lần đầu, một subscription (sampling 100 ms, publishing 200 ms, PLC giữ tối đa 20 lần đổi mỗi tag giữa hai lần gửi); đổi danh sách tag thì chỉ thêm / bớt, tag cũ không bị ngắt; giờ lấy mẫu quy về đồng hồ PC (`SampleTime`); tự kết nối lại sau 3 s khi mất keep-alive |
| `TagNodeResolver.cs` | Tìm node theo tên: tầng đầu tìm theo chiều rộng dưới Objects (sâu tối đa 4 tầng, bỏ namespace 0), các tầng sau là node con; `arr[3]` là con `[3]` hoặc `3` của `arr`; tag dạng `ns=…;s=…` dùng nguyên NodeId |
| `PlcTrustStore.cs` | Danh sách thumbprint đã tin |
| `PlcMonitorService.cs` | Nhận `PLC_MONITOR` từ trang, giữ một reader, gom giá trị gửi trang tối đa ~10 lần/giây, giữ **mọi** lần đổi theo thứ tự; trạng thái gửi ngay |

Tag không tìm thấy hoặc chất lượng xấu được trả về `good = false` kèm lý do, không làm hỏng các tag khác.

### Web
| File | Việc |
|---|---|
| `ts/editor/plc-monitor.ts` | Logic thuần: `buildWatchPlan` (step → tag, dùng `resolveStepAddress` / `flowVariable` / `flowMemberTag` / `resolveStepValue` của codegen), `readDiagram` (giá trị → step đang chạy), chữ ký step |
| `ts/editor/plc-monitor-ui.ts` | Hộp thoại Tools › PLC Monitor, mục "PLC:" trên thanh trạng thái, dải thông báo góc dưới canvas, tô sáng step |
| `ts/editor/flow-status.ts` | Logic thuần của bảng trạng thái flow: đọc điều kiện, tín hiệu còn thiếu, thời gian đứng, trạng thái |
| `ts/editor/flow-status-ui.ts` | Bảng bên phải canvas, tô vàng step đứng quá lâu, tự chạy theo step |
| `ts/editor/flow-timeline.ts` | Logic thuần của biểu đồ thời gian: ghi đoạn step, đoạn mất kết nối, quá giới hạn, chia hàng cho nhánh AND |
| `ts/editor/flow-timeline-ui.ts` | Biểu đồ dưới canvas: vẽ, chọn flow, step mảnh, zoom / kéo |
| `js/editor/canvas.js` | Gọi `plcMonitorApplyMarks()` sau mỗi lần vẽ |

Cách đọc từng chế độ:
- Địa chỉ step dạng `<tag>.<n>` (n ≤ 31) → bit n của tag; dạng khác → tag là bit của step.
- Numeric → `StepNo` = giá trị step.
- **Hiện step** (hộp thoại, lưu ở `project.plcMonitor.show`, đổi được khi đang kết nối): *Đang chạy (Active)* đọc như
  trên, tô xanh lá, dấu "● S3"; *Đã xong (Done)* đọc `CompleteWord` / địa chỉ done của step, tô xanh dương sáng, dấu "✓ S3".
  Numeric không có Done nên luôn hiện step đang chạy. Chỉ đăng ký tag của lựa chọn hiện tại. Chữ ký step luôn tính
  theo địa chỉ Active, nên đổi lựa chọn không làm sơ đồ bị báo "đã đổi".
- Tag chưa đọc được → step viền đứt; mất kết nối → step đang chạy chuyển xám.

Sơ đồ đang mở được tô sáng trên canvas. Các sơ đồ khác: tab của sơ đồ nào có step chạy
thì có dấu xanh "● S3" (nhiều step: "● S3, S5 +2"), bấm vào để mở; **chỉ hiện khi đã kết nối**, mất kết nối thì dấu biến
mất (người dùng chốt 2026-12-21: không chia canvas, không tự nhảy tab; 2026-12-23: bỏ dấu trên cây, thay bằng bảng dưới đây).
Danh sách tag gửi cho host gồm **cả project** (mỗi flow Word/Numeric chỉ 1 tag).
Sửa sơ đồ trong lúc theo dõi: tag mới được gửi lại cho host (debounce 400 ms).

### Bảng trạng thái flow (2026-12-23)
Nằm bên phải canvas, chỉ hiện khi đã kết nối (mất kết nối: bảng xám, thời gian dừng lại). Mỗi flow một dòng;
flow bị loại khỏi codegen không có dòng.

- **Hai phần** (2026-12-25): *Origin* ở trên, *Auto* ở dưới, theo Mode của sơ đồ (như codegen: không phải Origin thì là Auto);
  trong mỗi phần nhóm theo unit. Bấm tiêu đề để thu gọn, app nhớ lựa chọn; tiêu đề luôn ghi số flow đang chạy / đứng quá lâu.
  Phần không có flow thì không hiện. Thứ tự trên biểu đồ thời gian không đổi.
- **Trạng thái:** xanh = đang chạy; vàng = có step đứng quá giới hạn; xám = chờ / chưa chạy (chỉ step chờ đang bật, mặc định là
  step khởi đầu, xem "Step mảnh" ở biểu đồ dưới đây; hoặc không step nào) hoặc chưa đọc được. Flow chờ Start vì vậy không bị báo vàng.
- **Giới hạn:** `project.plcMonitor.slowSec` (mặc định 10 giây), riêng từng flow ở `slowByFlow[diagramId]`.
- **Thời gian đứng:** tính lúc app thấy step bật. Step đã bật sẵn khi vừa kết nối (lại) thì ghi "≥".
- **Đang chờ gì** (chỉ khi đứng quá lâu): theo rung app sinh ra trong `unit.hbs`, tức tín hiệu hoàn thành của action
  (`complete.sensor` trong Devices.json) **và** điều kiện transition; thêm nhánh chưa tới ở AND-join. Tên → địa chỉ dùng đúng
  danh sách biến của codegen (`buildCSharpFlow`). Tín hiệu đọc được mà chưa đạt thì nêu tên; không đọc được thì hiện nguyên
  phần điều kiện đó. Template sửa khác `unit.hbs` thì phần này có thể không khớp.
- **Tag của điều kiện** chỉ đăng ký khi flow đứng quá lâu, rồi giữ tới khi ngắt: không tốn mục theo dõi cho mọi điều kiện.
  Các biến này cũng phải có quyền OUT phía PLC.
- **"Hiện step" = Done** (2026-12-25, thay cách của 2026-12-24): cả dòng tính theo bit Done: "S3 Kẹp · S5" (số và tên step, chữ xanh
  dương, để trống khi chưa có step xong), thời gian đứng, giới hạn, phần đang chờ và tự chạy theo step. Lý do: rung sinh ra là
  `Done_n & hoàn thành & điều kiện -> Exec_(n+1)`, nên bit Done giữ suốt lúc step chờ. Flow Numeric không có Done nên giữ
  dòng như khi chọn Active. Đổi lựa chọn khi đang kết nối: thời gian đứng tính lại từ đầu ("≥").
- **Tự chạy theo step:** bấm một dòng thì mở sơ đồ, phóng tới mức dễ đọc và cuộn tới step đang chạy. View chỉ di chuyển khi
  step đổi. Kéo canvas bằng tay thì tự tắt; nút ở góc dưới canvas bật / tắt.

### Biểu đồ thời gian flow (2026-12-24)
Panel dưới canvas, hiện khi kết nối. Mỗi flow một hàng, mỗi step một đoạn; ưu tiên dễ hiểu, chỉ để quan sát
(người dùng chốt: không cần đo chi tiết, không lưu file).

- **Chọn flow:** `project.plcMonitor.timelineFlows` (id sơ đồ), nên 5–10. Chưa chọn lần nào: các flow cùng unit với sơ đồ
  đang mở, tối đa 10. Khi bật, app ghi **mọi** flow, nên flow chọn thêm có luôn phần đã qua.
- **Step mảnh:** step chờ, vẽ vạch mảnh và không bao giờ báo vàng, cả ở bảng trạng thái và trên canvas. Mặc định là step
  khởi đầu; chọn một step rồi bấm *Bình thường / Mảnh*, lưu ở `project.plcMonitor.thinSteps[diagramId][stepId]`
  (chỉ lưu khi khác mặc định). Không đụng tới sơ đồ và code sinh ra.
- **Màu:** xanh = đang chạy; vàng = phần vượt giới hạn (cùng giới hạn với bảng); gạch chéo = mất kết nối.
  Nhánh AND chia đôi hàng theo cấu trúc sơ đồ (`stepLanes`).
- **Thao tác:** rê chuột xem tên step, thời gian, tín hiệu đang chờ, và cột tên hiện step của mọi flow tại thời điểm đó; bấm đoạn mở sơ đồ và
  chọn step (tắt tự chạy theo step). Panel Properties đang ẩn thì vẫn ẩn, muốn xem thì bấm Ctrl+Alt+B. Cuộn = cuộn hàng,
  Ctrl + cuộn = zoom, Shift + cuộn hoặc kéo = dịch thời gian.
- **Dữ liệu:** trong RAM, 10 phút gần nhất. Ngắt kết nối vẫn xem lại được, nút *Đóng* xoá đi. Đổi project thì xoá.
- **Tắt / Bật** (app nhớ lựa chọn): tắt thì chỉ còn thanh tiêu đề và **ngừng ghi**; bật lại thì ghi tiếp, khoảng đã tắt là vùng
  gạch chéo. Bảng trạng thái flow và tô sáng step không bị ảnh hưởng.
- **Độ chính xác:** khoảng ±100 ms (chu kỳ lấy mẫu); step ngắn hơn 100 ms có thể không thấy. "≥" = step đã chạy trước khi
  kết nối hoặc còn chạy khi mất kết nối. Mất cáp chỉ được biết khi hết keep-alive, nên vùng gạch chéo có thể bắt đầu trễ vài giây.
- **Theo "Hiện step"** (2026-12-25): chọn Done thì ghi bit Done, đoạn màu xanh dương; flow Numeric vẫn là step đang chạy, xanh lá.
  Đổi lựa chọn thì xoá phần đã ghi và ghi lại từ đầu, để một hàng không trộn hai loại step.

### Kiểm tra sơ đồ khác PLC
Khi bấm "Đánh dấu đã nạp", app lưu **chữ ký step** (chế độ, step id, tag, bit/giá trị) của các sơ đồ có rung trong
file đã đánh dấu vào `project.loadedBaseline.stepSignatures`. Hộp thoại PLC Monitor liệt kê sơ đồ đã đổi step sau đó
(⚠) và sơ đồ chưa đánh dấu; dải thông báo trên canvas cảnh báo khi sơ đồ đang mở đã đổi.
Chỉ đổi action thì không tính, vì không ảnh hưởng step nào sáng. Siemens chưa có rung nên chưa có mốc.

### Tin nhắn web ↔ host
| Hướng | Loại | Nội dung |
|---|---|---|
| web → host | `PLC_MONITOR` | `{ action: 'connect', url, security: 'auto'\|'none'\|'secure', user, password }` |
| web → host | `PLC_MONITOR` | `{ action: 'watch', tags: string[] }` |
| web → host | `PLC_MONITOR` | `{ action: 'disconnect' }` (trang cũng gửi lệnh này khi tải lại) |
| web → host | `PLC_MONITOR` | `{ action: 'trust', thumbprint }` → lưu rồi kết nối lại |
| host → web | `receivePlcMonitor` | `{ kind: 'status', state, message, securityMode, certificate }`; state: disconnected, connecting, connected, reconnecting, untrusted, error |
| host → web | `receivePlcMonitor` | `{ kind: 'values', values: [{ tag, value, good, error, time }] }`; time = lúc PLC lấy mẫu (ms, đồng hồ PC); một tag có thể có nhiều giá trị, theo thứ tự |

### Test
- `PlcMonitorTests.cs`: tìm node trên cây giả, service với reader giả, trust store, đọc payload.
- `PlcMonitorOpcUaTests.cs`: **OPC UA server thật trong test** (gói Server cùng bộ, có cấu trúc giống PLC:
  Objects → DeviceSet → KV-X520 → GlobalVars): đọc member theo tên, nhận giá trị khi đổi, None bị từ chối khi PLC chỉ
  cho mã hoá, chứng chỉ lạ chờ người dùng rồi kết nối SignAndEncrypt, mất kết nối rồi tự nối lại.
- `tests/web/flow-status.test.js`: đọc điều kiện, tín hiệu còn thiếu, tín hiệu hoàn thành của action, thời gian đứng, trạng thái.
- `tests/web/flow-timeline.test.js`: ghi đoạn step, mất kết nối, đổi project, chọn flow, step mảnh, chia hàng nhánh AND.
- `tests/web/plc-monitor.test.js`: Word / Numeric / Bool, member đã gán, DM100 sang DM101, địa chỉ tay, thiếu biến
  flow, sơ đồ bỏ khỏi codegen, tag lỗi, chữ ký step, Active / Done; hộp thoại vẽ giá trị mới khi mở lại và khi có giá trị đến.

## 7. Giai đoạn

| GĐ | Nội dung | Trạng thái |
|---|---|---|
| 0 | Thử bằng UaExpert trên KV-X520 (không viết code) | **Chờ người dùng**: ghi lại đường dẫn node của biến flow; namespace; chế độ bảo mật / đăng nhập PLC cho phép; cách tin chứng chỉ client trên KV; có thấy thiết bị MR không; member của struct có phải node con không |
| 1 | Kết nối, ngắt, tự kết nối lại, chứng chỉ | Đã làm, thử với server trong test |
| 2 | Danh sách tag lấy từ project, hiện giá trị thô | Đã làm (bảng trong hộp thoại) |
| 3 | Tô sáng, xám khi dữ liệu cũ, cảnh báo sơ đồ khác mốc "đã nạp" | Đã làm, **chưa thử trong app thật** |

### Thử với PLC thật
1. Cài đặt phía PLC như mục 2; biến flow (FlowCode) đặt quyền OUT.
2. App: Tools › PLC Monitor → nhập `opc.tcp://IP_PLC:4840` → Kết nối.
3. Nếu hiện "Chưa tin chứng chỉ của PLC": so thumbprint với PLC rồi bấm "Tin PLC này". Nếu PLC từ chối chứng chỉ
   của app: chấp nhận nó phía PLC (file ở `%APPDATA%\GrafcetStudio\pki\own`), hoặc chọn Bảo mật None nếu PLC cho phép.
4. Cột "Giá trị" trong bảng cho biết từng tag đọc được hay không, và vì sao.
   Nếu báo "not found under Objects": xem trong UaExpert PLC đặt biến ở đâu. Có thể nhập địa chỉ tay dạng
   `ns=…;s=…` cho step để thử.

## 8. Câu hỏi còn mở
1. Kết quả GĐ 0 (các mục trong bảng ở trên). Đặc biệt: member của struct trên KV có phải node con không. Nếu PLC
   chỉ trả cả struct dưới dạng một giá trị (ExtensionObject) thì cần thêm bước giải mã struct.
2. Sơ đồ Orchestrator / MacroStep: tô sáng macro step dựa vào gì (step con đang chạy, hay Busy của flow con)?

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
