# Màn hình giám sát (tab Giám sát)

Ngày: 2026-12-25, sửa 2026-12-26 · Trạng thái: **GĐ 1 và 2 đã code** (nhánh `feat/monitor-screen`, `feat/monitor-screen-live`), GĐ 2 chưa thử với PLC thật. Quyết định 14 (khung màn hình) đã code. GĐ 3–5 chưa. Demo chạy với PLC mô phỏng: [monitor-screen/demo.html](monitor-screen/demo.html) (mở bằng trình duyệt).

| Trạm trộn | Van kẹt | Cụm chuyển động | Thiết kế |
|---|---|---|---|
| ![](monitor-screen/1-tram-tron.png) | ![](monitor-screen/2-van-ket.png) | ![](monitor-screen/3-lap-rap.png) | ![](monitor-screen/4-thiet-ke.png) |

## 1. Mục tiêu
Người dùng tự vẽ màn hình của máy từ ký hiệu có sẵn, gắn với thiết bị của project, rồi xem trạng thái thật qua PLC Monitor.
Trả lời nhanh ba câu: máy đang ở step nào, đang chờ tín hiệu gì, thiết bị nào lỗi.

**Không làm:** ghi xuống PLC (Start/Stop, setpoint), lưu lịch sử, đồ thị xu hướng, báo cáo, 3D.

## 2. Quyết định đã chốt
| # | Quyết định |
|---|---|
| 1 | Là một **tab riêng** cạnh các sơ đồ |
| 2 | Chỉ **một dạng hiển thị**, người dùng tự thiết kế. Không có dạng P&ID / dạng ô tự sinh |
| 3 | Trong app chủ yếu để **xem**; thông tin quan trọng hơn chuyển động |
| 4 | Không thu thập dữ liệu |
| 5 | Theo ISA-101 / High Performance HMI, hình thức theo mẫu **WWTP-01 DCS** (mục 7) |
| 6 | Gắn được các trục thành **cụm chuyển động** |
| 7 | Servo khi chạy mô phỏng có vị trí = 0, nên mặc định vẽ theo **điểm đích + `INP`** |
| 8 | Phải tính trước chuyện **lag** khi có nhiều vật (mục 6) |
| 9 | Máy có **bàn xoay servo / robot**: hỗ trợ trục xoay ở GĐ 3 (mục 5) |
| 10 | Servo **không cần biến lỗi** (chỉ chạy mô phỏng). Thiết bị không khai báo `error` thì không có trạng thái lỗi và không sinh cảnh báo |
| 11 | Bơm và van dùng **struct riêng**, chưa có trong project; thêm vào Excel trước GĐ 5 (mục 3) |
| 12 | **Giới hạn số vật** mỗi màn hình: tối đa 300, tính cả ống (mục 6). Máy lớn thì chia nhiều màn hình |
| 13 | Ký hiệu xi lanh **không có mũi tên chiều chạy**. Chiều đi đọc ở dòng thông tin: "Tới LSH", "Tới LSL" |
| 14 | **Giới hạn diện tích**: mỗi màn hình là một khung cố định 1280 × 720, không phải canvas vô hạn. Vẫn zoom được, nhưng chỉ trong khung (mục 5). Vẫn giữ giới hạn 300 vật |

## 3. Dữ liệu
Lưu trong project: `project.monitorScreens`.

```ts
interface MonitorScreen { id: string; name: string; items: MonitorItem[] }
interface MonitorItem {
  id: string;
  type: string;                    // 'cylinder' | 'rotary' | 'servo' | 'tank' | 'pipe' | 'number' | ...
  parentId?: string;               // gắn vào vật nào (cụm chuyển động)
  x: number; y: number; angle: number;   // tính theo vật cha
  variable?: string;               // tên biến thiết bị, hoặc tag của đèn / ô số / bồn
  props: Record<string, unknown>;  // hành trình, góc xoay, ngưỡng, nhãn...
}
// ống: props.from / props.to = { itemId, port }. Không lưu đường đi, app tự tính.
```

- Lưu **tên biến**, không lưu địa chỉ. Địa chỉ lấy lúc đọc, nên đổi địa chỉ trong Excel không làm hỏng màn hình. Biến không còn → vật hiện "chưa gán", không xoá.
- `exportProject` ([export.ts](../src/web/ts/editor/export.ts)) ghi từng trường một, nên phải thêm `monitorScreens` cả ở Export lẫn Import, kèm test.
- **Ảnh không để trong project.** Project đang nằm trong `localStorage` (khoảng 5 MB), vài ảnh là đầy. Đề xuất: ảnh nằm trong IndexedDB, vật chỉ giữ mã ảnh; khi Export project thì nhúng ảnh vào file.

### Loại thiết bị → ký hiệu
Thêm mục tuỳ chọn `monitor` cho mỗi thiết bị trong `Devices.json`:

```json
{ "deviceId": "cylinder", "monitor": { "symbol": "cylinder", "work": "LSH", "home": "LSL" } }
```

- Không có mục này thì suy từ `commands[].complete.sensor` (đã có LSH/LSL, `Status.INP`). Không suy được thì người dùng chọn trong Device Library.
- Xi lanh xoay **không phải** loại thiết bị mới: vẫn là Cylinder, chỉ khác ký hiệu.
- Băng tải, giác hút, cảm biến, cánh khuấy: chưa có trong `Devices.json`, phải thêm.
- Bơm và van: struct riêng, xem ngay dưới.

### Struct bơm và van (đề xuất, chưa chốt)
Tên dưới đây lấy từ demo, để có chỗ bắt đầu. Khi có struct thật thì dùng tên thật và khai báo vai trò của từng tín hiệu trong mục `monitor`.

| Struct | Tín hiệu tối thiểu | Tuỳ chọn |
|---|---|---|
| Bơm | `Cmd.Run`, `Status.Run` | `Status.Error`, `Status.ErrorID` |
| Van | `Cmd.Open`, `ZSO`, `ZSC` | `Status.Error`, `Status.ErrorID` |

Thêm theo cách đang có: sheet struct trong Excel → Sync → thêm thiết bị trong Device Library.
Van không có công tắc hành trình thì hiện theo lệnh, ghi rõ "theo lệnh" để không hiểu nhầm là đã mở thật.

### Bảng điểm servo
Tên điểm và vị trí lấy từ **Excel**, app chỉ xem. Đề xuất sheet `Points`: `Variable | PointNo | Name | Position | Unit` (`mm` cho trục thẳng, `deg` cho trục xoay).
Chưa có sheet thì vẫn chạy: hiện "Điểm 2", các điểm chia đều trên trục (trục xoay: chia đều trên vòng).

## 4. Đọc PLC
Dùng lại PLC Monitor ([DESIGN_PLC_MONITOR.md](DESIGN_PLC_MONITOR.md)); **C# không phải sửa** cho phần đọc.

- `pmWatch` đang gộp tag của step và của bảng flow. Thêm nguồn thứ ba: `monitorScreenTags()`, chỉ gồm vật của **màn hình đang mở** và bit lỗi của các thiết bị trên mọi màn hình (để cảnh báo không sót).
- Tên biến → tag: `resolveTag` trong `flow-status.ts`. "Đang chờ gì": `missingFor`. Step đang chạy: `readDiagram`. Không viết lại.
- Biến chất lượng xấu hoặc mất kết nối → vật chuyển xám, hiện giờ của giá trị cuối.
- Tín hiệu nào là Work / Home / lệnh / điểm / lỗi: suy từ tên (LSH, LSL, INP, PointNo) và `Devices.json`. Chỉ đọc tín hiệu struct thật sự có.
- Tab Giám sát mở nhưng đang xem tab khác: vẫn đọc màn hình đó để thời gian không bị ngắt, chỉ không vẽ. Đóng tab: chỉ còn đọc các biến cảnh báo.
- Bấm một thiết bị thì đọc thêm mọi tín hiệu của nó để hiện ở khung chi tiết.

| Vật | Trạng thái lấy từ |
|---|---|
| Xi lanh, xi lanh xoay, tay kẹp | LSH → Work, LSL → Home, không có cả hai → đang đi (vẽ ở giữa); lúc đó hai lệnh đều tắt → "giữa hành trình". Chiều "Tới LSH" lấy theo lệnh Work / Home, không có biến lệnh thì theo đầu vừa rời |
| Servo, bàn xoay servo | `PointNo` + `INP`. Vạch điểm trên trục là các số điểm dùng trong flow, chia đều. Tuỳ chọn, chưa code: biến vị trí thực |
| Robot | số chương trình / điểm đang chạy và bit xong, tuỳ biến robot đưa ra |
| Van | ZSO → mở, ZSC → đóng, còn lại → đang đi |
| Bơm, cánh khuấy, băng tải | có phản hồi chạy → RUN; mới có lệnh → START |
| Ống | sáng khi cả hai phía thông tới bồn hoặc đầu ống qua bơm đang chạy và van đang mở |

### Cảnh báo
- Lỗi thiết bị: `errorSignal` / `errorIdSignal` và câu báo trong `Devices.json`.
- Đèn có ý nghĩa Cảnh báo / Lỗi khi sáng cũng thành một dòng cảnh báo. Lỗi hết thì dòng còn lại, giữ 50 dòng gần nhất.
- Tab Giám sát có số cảnh báo đang tác động, nhìn thấy từ tab khác.
- Ngưỡng của ô số và bồn: có vùng trễ 2% để không bật tắt liên tục.
- "Đã xem" chỉ là trong app, không ghi PLC. Danh sách mất khi đóng app.

## 5. Thiết kế màn hình
- Kéo ký hiệu vào, chọn thiết bị ở khung bên phải. "Thêm thiết bị còn thiếu" đặt sẵn mọi thiết bị chưa có trên màn hình.
- Hoàn tác, làm lại, nhân đôi, xoay, thứ tự trên dưới, bắt lưới 5 px, zoom, nhiều màn hình.
- Thanh dưới luôn hiện số vật, ví dụ "24/300 vật". Đủ 300 thì khoá thư viện, Nhân đôi và "Thêm thiết bị còn thiếu", kèm câu nhắc thêm màn hình mới. Màn hình Import đã quá 300 vẫn mở đủ, chỉ không thêm được nữa.
- Khi thiết kế, các trục đứng ở vị trí đầu; thanh "Thử chuyển động" cho xem cụm chạy mà không cần PLC.
- Bấm step trong khung chi tiết thì mở đúng sơ đồ và step đó.

### Khung màn hình
- Mỗi màn hình là một khung cố định **1280 × 720** (16:9). Đây là đơn vị vẽ, không phải pixel: app tự co giãn cho vừa tab. Chỉ có một cỡ nên không phải lưu trong project.
- Chọn 1280 × 720 thay vì 1920 × 1080 để chữ đọc được khi hai bên còn cây project và Properties. Một khung chứa khoảng 36 xi lanh có nhãn; máy lớn hơn thì mỗi trạm một màn hình.
- Mở màn hình là thấy trọn khung. Lăn chuột để phóng to (tối đa 6 lần), kéo chỗ trống để xem phần khác. Không thu nhỏ quá khung, không kéo ra ngoài khung.
- Vật, nhãn và cả đường đi của ty xi lanh đều phải nằm trong khung: kéo tới viền thì dừng, kéo dài hay xoay ở sát viền thì vật tự lùi vào.
- Màn hình vẽ trước khi có khung: dời cả bản vẽ vào khung, giữ nguyên bố cục. Phần nào vẫn thừa thì dời vào sát viền, không mất vật nào.
- "Thêm thiết bị còn thiếu" xếp vào các chỗ trống trong khung. Hết chỗ thì dừng và báo thêm màn hình mới.

### Cụm chuyển động
Mỗi vật nhớ vật cha, vẽ lồng nhau. Cha đi bao nhiêu thì con đi bấy nhiêu, nhiều tầng: trục X → nâng hạ → xoay → tay kẹp.
Ba quy tắc phải có test:
1. Gắn / tháo không làm vật nhảy chỗ (đổi toạ độ sang hệ của cha mới).
2. Không cho gắn vòng tròn.
3. Xoá vật ở giữa thì các con chuyển sang cha phía trên, giữ nguyên chỗ.

### Trục xoay servo và robot
- **Bàn xoay servo:** giống xi lanh xoay nhưng có nhiều điểm dừng. Góc lấy từ bảng điểm (`deg`), vật gắn vào xoay theo tâm. Có số trạm (4, 6, 8…) để vẽ vạch chia.
  Đi từ trạm cuối về trạm đầu (270° → 0°) phải quay tiếp theo chiều đang quay, không quay ngược cả vòng. Quy tắc này cần test.
- **Robot:** bản đầu chỉ là một ký hiệu có nhãn: chương trình hoặc điểm đang chạy, trạng thái, thời gian. **Không** vẽ các khớp chuyển động: PLC thường không có góc khớp, và quyết định 3 ưu tiên thông tin.
- Hai ký hiệu này chưa có trong demo.

### Ống
Nối hai đầu nối, đường đi vuông góc tự tính lại khi dời thiết bị. Chưa cho chỉnh tay đường đi.

### Ảnh máy
SVG, PNG, JPG, WebP. SVG giữ dạng vector; thiếu `viewBox` thì tự thêm; vẽ qua thẻ `<image>` nên script trong file không chạy. Bản vẽ nét đen tự đổi thành nét sáng. DWG/DXF phải xuất ra SVG trước.

## 6. Chống lag
Đo ngày 2026-12-25 trên demo với ký hiệu kiểu cũ, Chrome headless, máy của người dùng. "Bận" là phần thời gian luồng chính của trình duyệt làm việc khi đang xem:

| Số vật | Vẽ kiểu đơn giản | Theo các quy tắc dưới |
|---|---|---|
| ~350 | 51% | 11% |
| ~1.000 | 88% | 12% (thu nhỏ hết cỡ: 23%, khoảng 180 nhóm vật cùng hiện) |

Kéo một vật ở màn hình ~350 vật: 117 ms → 17 ms mỗi khung hình.

Đo lại ngày 2026-12-26 với ký hiệu kiểu mới, thu nhỏ hết cỡ. Bật và tắt chuyển động xen kẽ, mỗi kiểu 4 lượt. Số dao động nhiều giữa các lượt, chỉ nên so hai cột với nhau, không so với bảng trên:

| Số vật | Có chuyển động mượt | Tắt chuyển động |
|---|---|---|
| 50 | 12–27% | 8–14% |
| 100 | 14–45% | 6–21% |
| 300 | 51–63% | 25–32% |

Chuyển động mượt tốn khoảng gấp đôi, nên tắt sớm hơn trước (100 thay vì 300 vật) và không cho vượt 300 vật.

Quy tắc bắt buộc khi code:
1. Chỉ ghi DOM khi giá trị thật sự đổi.
2. Khi kéo: chỉ sửa vật đó, nhãn và ống của nó; gom theo `requestAnimationFrame`.
3. Khung cố định nên không cần ẩn vật ngoài khung nhìn. Tab không mở thì không vẽ (quy tắc 8).
4. Trên 100 vật: tắt chuyển động mượt, vạch chạy trên ống và dây băng tải.
5. Thời gian đứng yên hiện theo giây, chỉ lúc đang đi mới hiện 0.1 s.
6. Tra vật theo id bằng `Map`, không duyệt mảng.
7. Tối đa 300 vật mỗi màn hình, tính cả ống. Chặn ở mọi đường thêm vật: kéo từ thư viện, nối ống, nhân đôi, thêm thiết bị còn thiếu.
8. Tab Giám sát không mở thì không vẽ.
9. Mất kết nối PLC: dừng mọi chuyển động (ống, băng tải), để không hiểu nhầm là máy đang chạy.

Đo bản trong app ngày 2026-12-26 (Chrome headless, PLC giả lập): màn hình 300 vật, một tin làm đổi khoảng 200 vật tốn 5–16 ms; tin không đổi gì: 1–2 ms.

Chưa đo: tải OPC UA thật. Giới hạn PLC khoảng 2.000 mục theo dõi.

## 7. Hình thức (theo mẫu WWTP-01 DCS)
| Phần | Quy định |
|---|---|
| Nền | canvas `#2b2f36`, khung `#30353d`, thanh `#23272d`, viền `#3d434d` |
| Chữ | mono cho tag, giá trị, nhãn; Segoe UI cho câu giải thích. Tiêu đề mục: chữ hoa nhỏ, xám `#8d95a1` |
| Nhãn thiết bị | không khung, 4 dòng: tag đậm, tên chữ hoa nhỏ, trạng thái, thông tin. Chỉ có khung khi lỗi hoặc đang chọn |
| Ký hiệu | nét `#c7ced8` 1.6 px, thân `#3a3f47`; bơm, van, cánh khuấy, tay kẹp đang chạy thì thân sáng `#9aa3ae` |
| Xi lanh | thân khối trơn bo 2 px, ty đặc 6 px sáng lên khi đi hoặc ở Work, đèn LSL / LSH nằm dưới thân. Không mũi tên |
| Servo | motor và bàn trượt là khối trơn bo 2 px, ray `#6b7480`, vạch điểm dừng `#8d95a1`; bàn trượt sáng khi đang đi |
| Băng tải | thân trơn hai đầu tròn, dây băng nét đứt chạy khi RUN |
| Ống | 2 px `#8d95a1`, mũi tên ở cuối; có dòng chảy thì vạch trắng chạy |
| Bồn | mức `#5b6b7d`, chọn được màu chất lỏng (nước, hoá chất, bùn); vạch ngưỡng H / L vàng |
| Màu unit | vạch 3 px: U01 `#2dd4bf`, U02 `#818cf8`, U03 `#c084fc`, U04 `#fb923c`, sau đó lặp lại |
| Cảnh báo | đỏ `#f87171` + ô vuông 1; vàng `#facc15` + tam giác 2; chỉ ký hiệu chưa xem mới nhấp nháy |
| Khung phải | mặc định: danh sách thiết bị + nhãn trạng thái; chọn vật: faceplate (cột mức, PV, ngưỡng), tín hiệu, step điều khiển |

Khác ISA-101 một chỗ, theo mẫu: chữ RUN của động cơ màu **xanh lá**. Màu đỏ và vàng vẫn chỉ dành cho cảnh báo.

## 8. Thành phần
| File (đề xuất) | Việc |
|---|---|
| `ts/editor/monitor-screen.ts` | Logic thuần, test được: mô hình, cây cụm, toạ độ, đường ống, dòng chảy, trạng thái thiết bị, ngưỡng, danh sách tag |
| `ts/editor/monitor-live.ts` | Logic thuần khi có giá trị PLC: vai trò tín hiệu, trạng thái, thời gian, ngưỡng, cảnh báo, danh sách tag |
| `ts/editor/monitor-live-ui.ts` | Vẽ giá trị lên màn hình, danh sách cảnh báo, khung chi tiết |
| `ts/editor/monitor-symbols.ts` | Hàm vẽ SVG và đầu nối của từng ký hiệu |
| `ts/editor/monitor-screen-ui.ts` | Vẽ màn hình, zoom trong khung |
| `ts/editor/monitor-designer-ui.ts` | Kéo thả, thuộc tính, hoàn tác, ảnh |
| `project.js` | Tab ảo mới, giống `openIOMappingTab` |
| `plc-monitor-ui.ts` | Gộp thêm tag; gọi cập nhật trong `pmRefresh` |
| `tests/web/monitor-screen.test.js` | Test logic thuần, thêm vào `test:web` |

## 9. Các giai đoạn
Mỗi giai đoạn dùng được ngay và là một nhánh riêng. Số dòng là **ước lượng**, chưa gồm test.

| GĐ | Nội dung | Dòng | Xong khi |
|---|---|---|---|
| 1 (đã code) | Tab, mô hình, lưu / Export / Import; vẽ và thiết kế với xi lanh, servo, đèn, ô số, step, chữ, khối; hoàn tác | ~1.100 | Vẽ được một màn hình, đóng mở app vẫn còn. Chưa cần PLC |
| 2 (đã code, chờ thử với PLC) | Đọc PLC: trạng thái, chữ và khối chỉ hiện khi một bit = 1, khung chi tiết, cảnh báo, mất kết nối, quy tắc chống lag | ~700 | Thử với OPC UA server trong test, sau đó với PLC ở công ty |
| 3 | Cụm chuyển động, xi lanh xoay, bàn xoay servo, robot (ký hiệu), tay kẹp, "Thử chuyển động"; sheet `Points` | ~500 | Ba quy tắc cụm và quy tắc quay hết vòng ở mục 5 có test |
| 4 | Ảnh máy SVG / PNG | ~200 | Export rồi Import ở máy khác vẫn có ảnh |
| 5 | Bơm, van, bồn, cánh khuấy, ống; mục `monitor` trong Device Library | ~600 | Dựng lại được màn Trạm trộn của demo. Cần có struct bơm và van trước |

Sau GĐ 2 nên dừng để dùng thử trên máy thật rồi mới làm tiếp.

## 10. Cần kiểm tra và câu hỏi còn mở
**Kiểm tra với PLC ở công ty**
- [ ] LSH, LSL, `INP`, `PointNo` có đọc được qua OPC UA (quyền OUT) không.
- [ ] Xi lanh: HOME / ĐANG ĐI / WORK, "Đi hết … s" có gần đúng thực tế không. Servo: đúng số điểm, đổi khi `INP` tắt / bật.
- [ ] Tạo một lỗi: dòng cảnh báo và số trên tab hiện ra, hết lỗi thì ghi "Hết lúc".
- [ ] Step và "Đang chờ" khớp với máy.
- [ ] Rút cáp mạng: màn hình chuyển xám; cắm lại thì tự chạy tiếp.
- [ ] Số tag của một màn hình thật và tốc độ cập nhật.

**Câu hỏi (không cản GĐ 1 và 2)**
1. Trước GĐ 3: máy có bàn xoay servo, robot, hay cả hai? Bàn xoay mấy trạm? Robot đưa về PLC những tín hiệu nào?
2. Trước GĐ 5: struct bơm và van thật có những tín hiệu nào?
