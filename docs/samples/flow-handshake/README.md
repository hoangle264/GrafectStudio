# Sinh lệnh M1–M5 của flow (bắt tay giữa hai flow)

Action `A.M1` trong một step của flow A bật `A.M1` suốt lúc A đứng ở step đó, và tự tắt khi A rời step:

```
LD   A.CompleteWord.1
OUT  A.M1
```

`config/` và `templates/` không nằm trong git, nên mỗi máy phải chép tay hai phần này một lần:

1. **Thư viện thiết bị** (file `Devices.json` mà hộp thoại Generate Code đang trỏ tới): thêm mục `Flow` trong [Devices.flow.json](Devices.flow.json) vào danh sách `devices`.
2. **Template**: chép [flow.hbs](flow.hbs) vào thư mục `devices` của bộ template đang dùng (`templates` hoặc `templates-done`). File giống nhau cho cả hai bộ.

Thiếu mục 1 thì Generate Code báo `action(s) use a type that is not in the device library and produce no output: 'A.M1' (Flow: …)`.
Thiếu mục 2 thì trong code có dòng `; WARNING: no template for flow device A`.

## Vì sao dùng bit Done (CompleteWord)

`ActiveWord` chỉ là yêu cầu vào step, và đã tắt trong lúc flow đứng chờ. Nếu M đi theo `ActiveWord` thì M chỉ là một xung, flow kia có thể bỏ lỡ và hai flow chờ nhau mãi.
Cách này cần `CompleteWord` chỉ giữ bit của step hiện tại (đứng ở step 3 thì bằng 4). Nếu FB cộng dồn bit (bằng 7) thì M không tự tắt: **cần kiểm tra trên PLC**.

Qualifier của action nên để **N**. S, R, P, P0 không có tác dụng với tín hiệu của flow (M vẫn chỉ ON trong lúc đứng ở step đó), và Generate Code sẽ cảnh báo.

Chế độ Numeric: M bật khi `StepNo` bằng giá trị của step. Hai step cùng giữ một M thì gộp vào một cuộn OUT.

Kiểm tra: `FlowMilestoneTests`, `DeviceActionCheckerTests`.

Khai báo và kiểm tra cặp bắt tay trong Flow Relations: xem [DESIGN_FLOW_RELATIONS_V2.md](../../DESIGN_FLOW_RELATIONS_V2.md), mục 6.

## Project demo

[Handshake_Demo.grafcet2](Handshake_Demo.grafcet2) là project có hai flow bắt tay nhau: FlowA đẩy hàng ra rồi chờ, FlowB kẹp hàng. [Handshake_Demo.xlsx](Handshake_Demo.xlsx) là file Excel đi kèm.

1. **File › Import**, chọn file `.grafcet2`, bấm **Replace** (export project đang làm trước, vì bước này thay thế nó). Generate Code dùng được ngay.
2. Để xem Flow Relations: **Tools › Sync from Excel**, chọn file `.xlsx`, bấm **Link**.

Trong demo, `FlowA.Start` và `FlowB.Start` chưa có lệnh nào bật: Flow Relations chỉ là thiết kế, phải tự viết trong KV STUDIO. Không khai báo Alarm nên `Error.mnm` có một cảnh báo; không có nút Start/Stop nên `System.mnm` thiếu địa chỉ, đừng nạp file này vào PLC.
