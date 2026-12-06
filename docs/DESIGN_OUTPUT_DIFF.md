# Đánh dấu thay đổi trong code sinh ra (Output diff)

Trạng thái: đã chốt thiết kế (2026-12-05). Chưa code.

## Vấn đề thật

Thêm hoặc sửa 1 step trong flow thì ở phần output **không biết đoạn nào đã thay đổi để copy**. Cách đang làm: xoá hết output trong chương trình PLC rồi dán lại toàn bộ. Mất thời gian, trong khi thay đổi thật chỉ nhỏ.

Mục tiêu: **chỉ hiện và copy đúng những rung cần thay.**

## Mốc so sánh: bản "đã nạp PLC"

Không so với lần gen trước, vì có thể gen nhiều lần mới nạp một lần — so với lần gen trước sẽ thiếu thay đổi.

- Thêm nút **"Đánh dấu đã nạp"**: app lưu bản output hiện tại làm mốc, kèm ngày giờ.
- Mốc lưu theo project.
- Chỗ này cũng là nơi hợp lý để ghi **hash phiên bản chương trình** (ý tưởng ghi hash vào 1 ô DM cố định, bàn 10/2026).

## Khoá rung — điểm then chốt

So sánh theo **từng rung**, không theo từng dòng text. Mỗi rung cần một khoá ổn định:

| Kiểu rung | Khoá |
|---|---|
| Rung theo output (OR các step) | **Tên coil** |
| Rung theo step | **ID step** |

Cả 2 kiểu đều dùng, tuỳ thiết bị.

**Không dùng địa chỉ làm khoá** — địa chỉ đổi khi chạy lại thứ tự step.
**Không dùng comment trong .hbs làm khoá** — comment là phần trình bày; sau này đổi cách viết comment thì phần so sánh hỏng mà không báo lỗi.

Khoá lấy từ **C# lúc dựng context**, đúng nguyên tắc đã chốt: .hbs chỉ lo trình bày, domain logic ở C#.

Vì vậy generator phải **trả về danh sách rung kèm khoá** (dữ liệu có cấu trúc), không chỉ một khối text như hiện nay. Đây là phần việc chính của tính năng.

Điều kiện thuận lợi: quy ước **1 network = 1 coil** đã theo sẵn, nên "1 rung = 1 đơn vị copy" là tự nhiên.

## Về việc dồn địa chỉ

Chạy lại thứ tự step → các step phía sau đổi bit → mọi rung dùng các step đó cũng đổi. Chấp nhận cách này (không giữ địa chỉ cố định).

Chấp nhận được vì **chuẩn Keyence của công ty: mỗi flow chiếm 1 double word riêng**. Nên thay đổi chỉ nằm trong flow bị sửa và các output dùng step của flow đó — không lan ra cả chương trình. Không còn phải xoá hết output.

Hệ quả: sau khi sửa 1 step, gần như **cả phần step logic của flow đó đều đổi** → cần nút "Copy cả flow", xem phần Hiển thị.

## Hiển thị

Mỗi rung so với mốc "đã nạp" được gắn 1 nhãn:

| Nhãn | Nghĩa | Việc phải làm |
|---|---|---|
| 🟢 Mới | Chưa có trong bản đã nạp | Dán thêm vào PLC |
| 🟡 Đổi logic | Điều kiện thật sự thay đổi | Dán đè, nên kiểm tra kỹ |
| 🔵 Chỉ đổi địa chỉ | Logic y cũ, chỉ dồn bit | Dán đè, không cần kiểm tra |
| 🔴 Xoá | Không còn trong bản mới | **Tự xoá trong PLC** |

- Mỗi rung có nút **Copy** riêng (KV Studio dán đè từng rung được).
- Phần step logic của flow bị sửa: thêm nút **"Copy cả flow"**, vì sau khi chạy lại thứ tự gần như cả flow đều đổi, dán một lần nhanh hơn từng rung.
- Nhãn 🔴 **bắt buộc phải hiện** — đây là thứ duy nhất app không copy giúp được.

## Không làm

- **Chèn comment đánh dấu vào code sinh ra** (`; NEW`, `; CHANGED`): làm bẩn code, comment tích tụ qua nhiều lần sửa, phải thêm cơ chế xoá. Diff để trong app sạch hơn.
- **App xử lý comment**: comment đã tự thêm trong .hbs, app không quan tâm.
- **Giữ địa chỉ cố định** (step mới lấy bit trống cuối DWORD, không dồn step cũ): chỉ cần nếu sau này muốn **sửa online trên máy đang chạy** — lúc đó dồn địa chỉ rất nguy hiểm. Hiện chỉ dùng để review trước khi nạp, nên chưa cần.
- **So sánh theo text**: dồn địa chỉ sẽ làm báo đỏ hàng loạt chỗ dù logic chỉ đổi 1 chỗ.

## Liên quan

Cùng hướng với **phát hiện lệch so với PLC thật** (đã chốt 10/2026: so theo cấu trúc, không so text). Hai tính năng dùng chung ý tưởng khoá rung ổn định, nên làm phần khoá một lần, dùng cho cả hai.

## Giai đoạn

1. **Generator trả về danh sách rung kèm khoá** — cả kiểu rung theo output và theo step. Chưa có UI. Cần test golden để chắc output text không đổi.
2. **Lưu mốc "đã nạp"** theo project + nút "Đánh dấu đã nạp".
3. **Panel diff trên UI** — 4 nhãn, nút Copy từng rung, nút "Copy cả flow".

## Câu hỏi mở (cần chốt trước khi code)

1. **Tách "đổi logic" với "chỉ đổi địa chỉ".** Để biết logic có đổi không phải so rung ở dạng chưa gán địa chỉ (toán hạng là tên step / tên biến), rồi mới so dạng đã gán. Nghĩa là generator phải trả về cả 2 dạng cho mỗi rung, hoặc trả về dạng ký hiệu + bảng địa chỉ. Cần chọn khi làm giai đoạn 1.
2. **Hãng nào trước.** Thiết kế viết theo Keyence (KV Studio, double word / flow). Siemens LAD đẩy qua TIA Openness theo cả block, nên có thể chưa cần — mặc định giai đoạn 1 chỉ làm Keyence.
3. **Templates không nằm trong git** (`templates/**` gitignored), nên test golden của giai đoạn 1 chỉ chạy được trên máy có template; cần chọn: tự bỏ qua khi thiếu file (như test template hiện nay) hay đưa bộ template dùng cho test vào repo.
