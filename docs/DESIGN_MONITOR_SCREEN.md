# Màn hình giám sát (tab Giám sát)

Ngày: 2026-12-25, sửa 2026-12-27 · Trạng thái: **GĐ 1 đến 5 đã code** (nhánh `feat/monitor-screen`, `feat/monitor-screen-live`, `feat/monitor-screen-motion`, `feat/monitor-screen-picture`, `feat/monitor-screen-process`), GĐ 2, 3 và 5 chưa thử với PLC thật. Demo chạy với PLC mô phỏng: [monitor-screen/demo.html](monitor-screen/demo.html) (mở bằng trình duyệt).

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
| 11 | Bơm và van dùng **struct riêng**, chưa có trong project; thêm vào Excel khi dùng. App nhận tín hiệu theo tên, sai thì chọn ở Device Library (mục 3) |
| 12 | **Giới hạn số vật** mỗi màn hình: tối đa 300, tính cả ống (mục 6). Máy lớn thì chia nhiều màn hình |
| 13 | Ký hiệu xi lanh **không có mũi tên chiều chạy**. Chiều đi đọc ở dòng thông tin: "Tới LSH", "Tới LSL" |
| 14 | **Giới hạn diện tích**: mỗi màn hình là một khung cố định 1280 × 720, không phải canvas vô hạn. Vẫn zoom được, nhưng chỉ trong khung (mục 5). Vẫn giữ giới hạn 300 vật |
| 15 | Máy có **cả bàn xoay servo và robot**. Bàn xoay mặc định **4 trạm** và **luôn quay một chiều** (2026-12-27) |
| 16 | Robot đưa về PLC: số chương trình / điểm, đang chạy / xong, ở Home, lỗi. Chưa biết tên biến thật nên app tự nhận theo tên và cho chọn tay (2026-12-27) |
| 17 | **Cụm thiết bị** thu gọn được và cờ **"Ẩn khi xem"** (2026-12-29). Bấm thu gọn lúc xem chỉ là tạm thời, không lưu; lúc mở theo "Thu gọn lúc mở". Vật ẩn **vẫn được đọc và vẫn báo lỗi**: đang lỗi thì tự hiện lại đúng chỗ, khung cụm chuyển đỏ (mục 5) |

## 3. Dữ liệu
Lưu trong project: `project.monitorScreens`.

```ts
interface MonitorScreen { id: string; name: string; items: MonitorItem[] }
interface MonitorItem {
  id: string;
  type: string;                    // 'cylinder' | 'rotary' | 'servo' | 'tank' | 'pipe' | 'number' | ...
  parentId?: string;               // gắn vào vật nào (cụm chuyển động)
  x: number; y: number; angle: number;   // vị trí trên màn hình khi mọi trục ở vị trí đầu, không tính theo vật cha
  variable?: string;               // tên biến thiết bị, hoặc tag của đèn / ô số / bồn
  props: Record<string, unknown>;  // hành trình, góc xoay, ngưỡng, nhãn...
}
// ống: type 'pipe', props.from / props.to = { itemId, port }. Không lưu đường đi, app tự tính.
```

- Lưu **tên biến**, không lưu địa chỉ. Địa chỉ lấy lúc đọc, nên đổi địa chỉ trong Excel không làm hỏng màn hình. Biến không còn → vật hiện "chưa gán", không xoá.
- `exportProject` ([export.ts](../src/web/ts/editor/export.ts)) ghi từng trường một, nên phải thêm `monitorScreens` cả ở Export lẫn Import, kèm test.
- **Ảnh không để trong project.** Project đang nằm trong `localStorage` (khoảng 5 MB), vài ảnh là đầy. Ảnh nằm trong IndexedDB, vật chỉ giữ mã ảnh; khi Export project thì nhúng ảnh vào file.

### Nơi lưu ảnh máy
- IndexedDB `gf2-pictures`, mỗi ảnh một dòng: mã, tên file, loại, cỡ, nội dung, ngày dùng gần nhất. Vật ảnh giữ `props.image` = mã ảnh.
- **Mã ảnh là SHA-256 của nội dung.** Cùng một ảnh thì cùng mã nên chỉ lưu một bản, và hai ảnh khác nhau không thể đè lên nhau.
- Export thêm mục `monitorPictures` vào file (base64), chỉ gồm ảnh đang được dùng, mỗi ảnh một lần. Thiếu ảnh thì vẫn xuất và báo thiếu mấy ảnh.
- Import (Replace và Merge) ghi ảnh vào IndexedDB trước, rồi mới đổi project. App tính lại mã từ nội dung, không tin mã trong file; mã lệch thì vật được đổi theo mã đúng. Ảnh hỏng thì bỏ qua và báo số lượng. File cũ không có `monitorPictures` vẫn mở được.
- Không xoá ảnh trong lúc làm việc, nên hoàn tác và "Undo" sau Import luôn còn ảnh. Chỉ dọn lúc mở app: ảnh không còn trong project **và** đã quá 30 ngày không dùng. File project khác mang ảnh riêng của nó, nên không bị ảnh hưởng.
- Có hai nơi ghi và đọc file mang theo ảnh: `export.ts` (cả project) và `monitor-file.ts` (chỉ màn hình).

### File màn hình riêng (`.gfscreens`)
Để dùng lại màn hình cho project khác. Import Project → Merge không hợp cho việc này: nó thay IO mapping và thêm lại mọi flow của file.
- Nút **Import** và **Export** ở thanh trên của tab, trong chế độ Thiết kế. Export Project vẫn chứa đủ màn hình và ảnh như cũ.
- File có `monitorScreens`, `monitorPictures` (như file project) và `flows` = `{ id, name, unit }` của các flow mà màn hình đang gắn. Không có biến, điểm servo, hằng số: nguồn đúng của chúng là Excel của project đích.
- Import nhận cả file project `.grafcet2` và chỉ lấy màn hình trong đó. Màn hình luôn được **thêm mới**, trùng tên thì thành "Tên (2)"; không có Replace. Riêng khi project chỉ có một màn hình trống thì màn hình trống đó nhường chỗ.
- Ô step gắn lại theo **tên flow** (không phân biệt hoa thường); nhiều flow trùng tên thì xét thêm unit, vẫn không rõ thì để trống. Biến không có trong project hiện "chưa gán".
- Sau khi import app báo biến và step nào chưa có. Undo ở thông báo hoặc Ctrl+Z.

### Loại thiết bị → ký hiệu
Mục tuỳ chọn `monitor` cho mỗi thiết bị trong `Devices.json`, sửa ở **Device Library → tab Monitor**:

```json
{ "deviceId": "Valve", "monitor": { "symbol": "valve", "open": "ZSO", "closed": "ZSC", "toOpen": "Cmd.Open" } }
```

| `symbol` | Tín hiệu |
|---|---|
| `cylinder` | `work`, `home`, `toWork`, `toHome` |
| `servo` | `point`, `inPosition` |
| `robot` | `program`, `busy`, `done`, `atHome` |
| `pump`, `mixer` | `run` (đang chạy), `toRun` (lệnh) |
| `valve` | `open`, `closed`, `toOpen`, `toClose` |

- Không có mục này thì app suy từ tên struct, tên tín hiệu và `commands`. Chỉ cần điền chỗ app nhận sai: tín hiệu bỏ trống vẫn được tìm theo tên.
- Mục này chỉ dùng cho tab Giám sát, sinh code không đọc.
- Tín hiệu lỗi vẫn lấy từ mục `error`. Bơm, van, cánh khuấy không khai báo thì app tìm `Error`, `Alarm`, `Fault` trong struct.
- Xi lanh xoay **không phải** loại thiết bị mới: vẫn là Cylinder, chỉ khác ký hiệu.
- Băng tải, giác hút, cảm biến: chưa có ký hiệu.

### Struct bơm và van
Chưa có struct thật. Tên dưới đây lấy từ demo và app nhận ra ngay. Thêm theo cách đang có: sheet struct trong Excel → Sync → thêm thiết bị trong Device Library.

| Struct | Tín hiệu tối thiểu | Tuỳ chọn | Tên khác cũng nhận |
|---|---|---|---|
| Bơm, cánh khuấy | `Cmd.Run`, `Status.Run` | `Status.Error`, `Status.ErrorID` | `Running`, `RunFB`; `Cmd.Start`, `CmdRun` |
| Van | `Cmd.Open`, `ZSO`, `ZSC` | `Cmd.Close`, `Status.Error`, `Status.ErrorID` | `Opened`, `Closed`, `OpenFB`, `CloseFB` |

- Struct có `ZSO` hoặc `ZSC` là van. Bơm nhận theo tên struct (`Pump`, `Bom`), cánh khuấy cũng vậy (`Mixer`, `Agitator`), vì tín hiệu của hai loại giống nhau.
- Van không có công tắc hành trình, hoặc bơm không có phản hồi chạy, thì hiện theo lệnh và ghi "Theo lệnh" để không hiểu nhầm là đã mở / chạy thật.
- Properties của bơm, van, cánh khuấy ghi rõ app đang đọc tín hiệu nào, thấy sai ngay khi chưa nối PLC.

### Bảng điểm servo
Tên điểm và vị trí lấy từ **Excel**, app chỉ xem. Sheet `Points` (tuỳ chọn): `Variable | PointNo | Name | Position | Unit` (`mm` cho trục thẳng, `deg` cho bàn xoay).
- Sync from Excel hiện mỗi servo một dòng thay đổi; chọn thì lưu vào `project.servoPoints`. Export / Import project giữ lại bảng này.
- App không tạo sheet trống (người dùng chốt 2026-12-27): cần thì chọn servo khi thiết kế rồi bấm **"Thêm điểm vào Excel"** ở mục "Bảng điểm" của Properties. App tạo sheet nếu chưa có, ghi các điểm flow đang dùng mà sheet còn thiếu (tên hằng số nếu có), để trống Position. Cần project đã liên kết file Excel, file đang đóng và chưa đổi từ lần Sync trước; có sao lưu. Cũng tự thêm tay được: sheet tên `Points`, dòng 1 đúng 5 tiêu đề trên. Khi xuất đè, sheet được chép nguyên từ file cũ; file mới chỉ có sheet này khi project đã có điểm.
- Dòng sai chỉ cảnh báo, không chặn Sync. Position trống thì điểm chỉ có tên.
- Mọi điểm của một servo đều có Position thì vẽ đúng tỉ lệ (mốc 0 luôn nằm trên trục). Thiếu một điểm thì chia đều. Bàn xoay chỉ nhận đơn vị `deg` hoặc để trống.
- PointNo ghi được tên hằng số của sheet `Constants` ([DESIGN_EXCEL_SOURCE_OF_TRUTH.md](DESIGN_EXCEL_SOURCE_OF_TRUTH.md)). Flow gán bằng tên hằng số thì vạch lấy giá trị của nó, và lấy luôn tên đó làm tên điểm nếu sheet không có.
- Chưa có sheet: hiện "ĐIỂM 2", các điểm chia đều. Bàn xoay lấy theo số trạm: điểm 1 là trạm 1, hoặc điểm 0 là trạm đầu nếu flow có dùng điểm 0.

## 4. Đọc PLC
Dùng lại PLC Monitor ([DESIGN_PLC_MONITOR.md](DESIGN_PLC_MONITOR.md)); **C# không phải sửa** cho phần đọc.

- `pmWatch` đang gộp tag của step và của bảng flow. Thêm nguồn thứ ba: `monitorScreenTags()`, chỉ gồm vật của **màn hình đang mở** và bit lỗi của các thiết bị trên mọi màn hình (để cảnh báo không sót).
- Tên biến → tag: `resolveTag` trong `flow-status.ts`. "Đang chờ gì": `missingFor`. Step đang chạy: `readDiagram`. Không viết lại.
- Ô step và mục "Step điều khiển" theo **"Hiện step"** *(2026-12-28)*, giống sơ đồ và bảng flow: chọn Done thì đọc bit Done, thời gian đứng và "Đang chờ" tính theo bit đó, mục "Step điều khiển" ghi "đã xong". Flow Numeric không có Done nên luôn là step đang chạy. Đổi lựa chọn thì thời gian đứng tính lại từ đầu ("≥").
- Biến chất lượng xấu hoặc mất kết nối → vật chuyển xám, hiện giờ của giá trị cuối.
- Tín hiệu nào là Work / Home / lệnh / điểm / lỗi: suy từ tên (INP, PointNo...) và `Devices.json`. Work / Home của xi lanh lấy theo `complete` trong `Devices.json` trước, không khai hoặc struct không có thì mới theo tên LSH / LSL *(2026-12-29)*. Chỉ đọc tín hiệu struct thật sự có.
- Tab Giám sát mở nhưng đang xem tab khác: vẫn đọc màn hình đó để thời gian không bị ngắt, chỉ không vẽ. Đóng tab: chỉ còn đọc các biến cảnh báo.
- Khung chi tiết không liệt kê tín hiệu của thiết bị (nhiều quá, khó đọc), nên bấm vào thiết bị cũng không đọc thêm tín hiệu nào của nó.

| Vật | Trạng thái lấy từ |
|---|---|
| Xi lanh, xi lanh xoay, tay kẹp | `complete` của lệnh Work / Home trong `Devices.json` (vd `Status.inCoilA` / `Status.inCoilB`), không có thì LSH / LSL. Nhiều lệnh cùng chiều thì lấy lệnh khai trước mà struct có tín hiệu. Hai đèn trên hình sáng theo đúng hai tín hiệu này. Không có cả hai → đang đi (vẽ ở giữa); lúc đó hai lệnh đều tắt → "giữa hành trình". Struct chỉ có tín hiệu ở một đầu thì đầu kia hiện theo lệnh, ghi "Theo lệnh"; không có lệnh nào → "KHÔNG Ở WORK" / "KHÔNG Ở HOME". Chiều "Tới LSH" lấy theo lệnh Work / Home, không có biến lệnh thì theo đầu vừa rời |
| Servo, bàn xoay servo | `PointNo` + `INP`. Vạch điểm trên trục là các số điểm dùng trong flow, chia đều. Tuỳ chọn, chưa code: biến vị trí thực |
| Tay kẹp | như xi lanh; "Kẹp khi" chọn Work (LSH) hoặc Home (LSL). Hiện KẸP / MỞ |
| Robot | bit đang chạy → ĐANG CHẠY; hết chạy thì XONG, HOME, hoặc DỪNG. Dòng thông tin: "CT 3 · 1,2 s", chạy xong thì "CT 3 · hết 4,2 s". Không có bit đang chạy thì chỉ nói điều biết chắc: CHƯA XONG, RỜI HOME |
| Van | ZSO → MỞ, ZSC → ĐÓNG, còn lại → ĐANG ĐI. Thiếu công tắc ở đầu nào thì đầu đó hiện theo lệnh |
| Bơm, cánh khuấy | có phản hồi chạy → RUN; mới có lệnh → START; còn lại → STOP |
| Bồn | một biến số. "Mức khi đầy" đổi giá trị thành chiều cao cột nước. Ngưỡng thấp / cao như ô số |
| Ống | sáng khi cả hai phía thông tới bồn hoặc đầu ống qua bơm đang chạy và van đang mở |

### Cảnh báo
- Lỗi thiết bị: `errorSignal` / `errorIdSignal` và câu báo trong `Devices.json`.
- Đèn có ý nghĩa Cảnh báo / Lỗi khi sáng cũng thành một dòng cảnh báo. Lỗi hết thì dòng còn lại, giữ 50 dòng gần nhất.
- Tab Giám sát có số cảnh báo đang tác động, nhìn thấy từ tab khác.
- Ngưỡng của ô số và bồn: có vùng trễ 2% để không bật tắt liên tục.
- "Đã xem" chỉ là trong app, không ghi PLC. Danh sách mất khi đóng app.

## 5. Thiết kế màn hình
- Kéo ký hiệu vào, chọn thiết bị ở khung bên phải. "Thêm thiết bị còn thiếu" đặt sẵn mọi thiết bị chưa có trên màn hình.
- Hoàn tác, làm lại, nhân đôi, xoay, bắt lưới 5 px, zoom, nhiều màn hình.
- Thứ tự lớp: "Ra trước" / "Ra sau" đi qua từng vật đang chồng lên nhau (`Ctrl+]` / `Ctrl+[`), "Trước nhất" / "Sau cùng" đi hết (thêm `Shift`). Nút mờ khi không còn vật nào để vượt qua. Vật nằm trong cụm chỉ đổi thứ tự với vật cùng cha. Ba thứ có lớp cố định: khung rỗng và ống luôn dưới thiết bị, nhãn luôn trên cùng.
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
Chọn vật, rồi ở mục "Cụm chuyển động" chọn "Gắn vào", hoặc bấm "Chọn trên hình" rồi bấm vật cha. Vật mang được vật khác: xi lanh, xi lanh xoay, tay kẹp, trục servo, bàn xoay, robot, khối.
Mỗi vật nhớ vật cha, vẽ lồng nhau. Cha đi bao nhiêu thì con đi bấy nhiêu, nhiều tầng: trục X → nâng hạ → xoay → tay kẹp.
Ba quy tắc phải có test:
1. Gắn / tháo không làm vật nhảy chỗ (đổi toạ độ sang hệ của cha mới).
2. Không cho gắn vòng tròn.
3. Xoá vật ở giữa thì các con chuyển sang cha phía trên, giữ nguyên chỗ.

Khi code (2026-12-27) đổi so với bản thiết kế: toạ độ lưu theo **màn hình**, không theo vật cha. Nhờ vậy gắn, tháo, xoá không phải đổi toạ độ, nên không thể nhảy chỗ. Đổi lại, kéo, xoay, đổi hành trình của cha thì app dời luôn các con.
- Nhân đôi thì chép cả cụm; không đủ chỗ trong 300 vật thì khoá nút.
- Cả cụm phải nằm trong khung khi các trục ở **vị trí đầu**. Khi chạy, vật có thể đi ra ngoài khung và bị khuất: dùng "Thử chuyển động" để xem trước.
- Nhãn đứng yên cho dễ đọc, dấu cảnh báo đi theo vật.

### Cụm thiết bị và ẩn thiết bị
Ký hiệu "Cụm thiết bị" (`group`) là khung có tên, vẽ dưới các vật trong nó. Khác "Cụm chuyển động": khung chỉ để gom, không chạy và không xoay.
- Dùng chung `parentId`: thả vật có tâm nằm trong khung thì vào cụm, kéo ra ngoài thì ra khỏi cụm. Khối và ảnh phải nằm trọn trong khung. Khung chồng nhau thì vào khung nhỏ nhất.
- Vật đang gắn vào trục, bàn xoay… thì giữ nguyên, đi theo vật mang nó. Ống không vào cụm. Không có cụm trong cụm.
- Màn hình đã vẽ: đặt khung lên rồi bấm "Lấy thiết bị trong khung" ở Properties.
- Thu gọn: bấm dòng tên, hoặc Tab tới rồi Enter / Space. Còn một dòng: tên, số thiết bị, số lỗi, số cảnh báo, số chưa đọc được. Vật trong cụm, nhãn và ống nối tới chúng không vẽ.
- "Ẩn khi xem" (`hideInView`) chỉ ẩn vật đó, nhãn và ống nối tới nó, không ẩn vật nó mang. Lúc thiết kế vẽ mờ.
- Lỗi trong cụm: khung đỏ. Chỉ có cảnh báo: khung vàng. Tính cả khi cụm đang mở.

### Trục xoay servo và robot
- **Bàn xoay servo:** giống xi lanh xoay nhưng có nhiều điểm dừng. Góc lấy từ bảng điểm (`deg`), vật gắn vào xoay theo tâm. Có số trạm (4, 6, 8…) để vẽ vạch chia.
  Đi từ trạm cuối về trạm đầu (270° → 0°) thì quay tiếp, không quay ngược cả vòng. Mỗi bàn chọn chiều quay thuận hoặc ngược kim đồng hồ. Lùi một trạm (chạy tay) thì hình vẫn quay tới gần hết vòng, vì bàn chỉ quay một chiều.
  Dấu tam giác ngoài bàn là vị trí đầu, chấm tròn trên bàn là trạm đầu.
- **Robot:** bản đầu chỉ là một ký hiệu có nhãn: chương trình hoặc điểm đang chạy, trạng thái, thời gian. **Không** vẽ các khớp chuyển động: PLC thường không có góc khớp, và quyết định 3 ưu tiên thông tin.
  Tên biến robot không có chuẩn chung. App nhận theo tên (`Busy`, `Done`, `AtHome`, `ProgramNo`, `Alarm`…), bỏ qua lệnh `Cmd.*` trừ số chương trình; nhận sai thì chọn tay ở Properties.
- Hai ký hiệu này chưa có trong demo.

### Ống
Nối hai đầu nối, đường đi vuông góc tự tính lại khi dời thiết bị. Chưa cho chỉnh tay đường đi.

Khi code (2026-12-27):
- Bấm "Ống nối" trong thư viện thì các đầu nối hiện ra; bấm đầu ống đi ra rồi đầu ống đi tới. Chế độ này giữ nguyên để nối tiếp, Esc để thôi.
- Bơm, van, đầu ống có 2 đầu nối; bồn có 5 (hai trên nắp, hai bên hông, một dưới đáy). Một đầu nối nhận nhiều ống. Cánh khuấy không có đầu nối: đặt lên bồn rồi gắn vào bồn.
- Ống chỉ chọn, đổi chiều và xoá được; không dời, xoay hay nhân đôi riêng. Xoá thiết bị thì xoá luôn ống của nó. Nhân đôi cả cụm thì chép luôn các ống nằm trong cụm.
- Ống sáng khi mỗi phía đi tiếp được, qua bơm đang chạy và van đang mở, tới bồn hoặc tới chỗ không còn ống nào nối tiếp; mạch vòng kín cũng tính. Bơm, van chưa gán thiết bị thì coi như chặn.
- Ống tránh đi ngược và tránh ra ngoài khung, nhưng không tự tránh các thiết bị khác.
- Bơm, van gắn trên trục chuyển động: khi trục chạy, ống vẫn đứng ở vị trí đầu.

### Ảnh máy
SVG, PNG, JPG, WebP. SVG giữ dạng vector; thiếu `viewBox` thì tự thêm; vẽ qua thẻ `<image>` nên script trong file không chạy. Bản vẽ nét đen tự đổi thành nét sáng. DWG/DXF phải xuất ra SVG trước.

Khi code (2026-12-27):
- Kéo "Ảnh máy" vào thì hộp chọn file mở ngay; bấm Cancel thì không thêm gì. Ảnh mới chiếm khoảng 60% khung và nằm **dưới** mọi vật đã có. Ảnh dưới cùng nằm dưới cả "Khung nền".
- Luôn giữ tỉ lệ: đổi Dài thì Cao đổi theo và ngược lại. Đổi sang ảnh khác thì giữ chỗ và chiều dài.
- Màu ảnh: giữ màu gốc, xám, nét sáng. Bản vẽ nét đen tự chọn "nét sáng", còn lại "xám" (màu chỉ dành cho cảnh báo). Độ rõ 10–100%, mặc định 60%.
- "Nét sáng": điểm càng đen càng rõ, nền trắng hoặc trống biến mất, mọi nét cùng một màu sáng.
- Có "Chỉ hiện khi" một bit = 1, và mang được vật khác, như khối.
- Giới hạn: SVG 5 MB, ảnh điểm 30 MB và 100 triệu điểm. Ảnh điểm dài hơn 2560 điểm hoặc nặng hơn 2 MB thì nén lại thành WebP, dài tối đa 2560 điểm. Loại file nhận theo nội dung, không theo đuôi; file bị cắt cụt cũng bị từ chối.
- Mất ảnh: vật vẫn giữ chỗ, ghi "Không tìm thấy ảnh". Chọn lại đúng file cũ thì mọi vật dùng ảnh đó hiện lại (vì cùng mã).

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
10. Ảnh máy nằm ở lớp vẽ riêng khi xem (`will-change`), và giữ nguyên thẻ `<image>` khi vẽ lại màn hình (không thì ảnh nháy).

Đo bản trong app ngày 2026-12-26 (Chrome headless, PLC giả lập): màn hình 300 vật, một tin làm đổi khoảng 200 vật tốn 5–16 ms; tin không đổi gì: 1–2 ms.

Đo ảnh máy ngày 2026-12-27 (Chrome headless, vẽ bằng CPU, PLC giả lập): 300 vật, mỗi tin đổi 200 xi lanh và 99 đèn, ảnh nền phủ kín khung. Ba lượt mỗi kiểu, số là ms mỗi lần cập nhật:

| Ảnh nền | Script | Raster | GPU |
|---|---|---|---|
| Không có | 6–10 | 4–7 | 10–18 |
| JPG 2560 × 1440 | 5–14 | 4–8 | 11–22 |
| SVG 20.000 nét, nét sáng | 7–15 | 5–8 | 14–28 |
| SVG đó, không có lớp riêng | 5 | 13–14 | 69–71 |

Máy dao động nhiều giữa các lượt, nên ba dòng đầu coi như ngang nhau.

Đo ống ngày 2026-12-27 (Chrome headless, PLC giả lập, mỗi tin đổi mọi bơm, van và mức bồn):

| Màn hình | Cập nhật (giữa / 90%) | Tin không đổi gì |
|---|---|---|
| 85 vật, 42 ống, có vạch chạy | 1,4 / 2,4 ms | 0,6 ms |
| 292 vật, 144 ống, tắt vạch chạy | 3,4 / 6,5 ms | 1,0 ms |

Chưa đo: tải OPC UA thật. Giới hạn PLC khoảng 2.000 mục theo dõi.

## 7. Hình thức (theo mẫu WWTP-01 DCS)
| Phần | Quy định |
|---|---|
| Trong khung 1280 × 720 | nền `#2b2f36`, viền `#59616d`; mọi màu ở các dòng dưới là của phần này |
| Quanh khung (thanh nút, thư viện, vùng trống, danh sách cảnh báo, dòng trạng thái) | dùng biến màu của app (`--bg`, `--s1`, `--s2`, `--border`, `--text`, `--blue`), không ghi màu riêng; nút đang bật nền `--blue2`. Riêng đỏ / vàng của cảnh báo giống trong khung |
| Chữ | mono cho tag, giá trị, nhãn; Segoe UI cho câu giải thích. Tiêu đề mục: chữ hoa nhỏ, xám `#8d95a1` |
| Nhãn thiết bị | không khung, 4 dòng: tag đậm, tên chữ hoa nhỏ, trạng thái, thông tin. Chỉ có khung khi lỗi hoặc đang chọn |
| Ký hiệu | nét `#c7ced8` 1.6 px, thân `#3a3f47`; bơm, van, cánh khuấy, tay kẹp đang chạy thì thân sáng `#9aa3ae` |
| Xi lanh | thân khối trơn bo 2 px, ty đặc 6 px sáng lên khi đi hoặc ở Work, đèn LSL / LSH nằm dưới thân. Bỏ tick "Hiện cảm biến" thì ẩn hai đèn này (xi lanh xoay cũng vậy); trạng thái, thời gian và cảnh báo vẫn đọc cảm biến như cũ. Không mũi tên |
| Servo | motor và bàn trượt là khối trơn bo 2 px, ray `#6b7480`, vạch điểm dừng `#8d95a1`; bàn trượt sáng khi đang đi. "Thanh trục" chọn được: hiện cả trục (mặc định), hoặc chỉ từ motor tới bàn trượt (dài ra / ngắn lại theo bàn trượt, không vẽ vạch điểm dừng) |
| Cỡ (%) | 50 đến 300, mặc định 100; có ở mọi ký hiệu trừ các loại đã có kích thước riêng (bàn xoay, bồn, chữ, khối, ảnh). Chiều dài đã đặt (Hành trình, Dài, Dài trục) giữ nguyên, chỉ phần còn lại to ra. Vật gắn trên trục, đầu nối ống và nhãn dời theo; vật được mang không đổi cỡ. Trục quá ngắn so với cỡ thì tự dài ra |
| Băng tải | thân trơn hai đầu tròn, dây băng nét đứt chạy khi RUN |
| Ống | 2 px `#8d95a1`, mũi tên ở cuối; có dòng chảy thì vạch trắng chạy |
| Bồn | mức `#5b6b7d`, chọn được màu chất lỏng (nước, hoá chất, bùn); vạch ngưỡng H / L vàng |
| Màu unit | vạch 3 px: U01 `#2dd4bf`, U02 `#818cf8`, U03 `#c084fc`, U04 `#fb923c`, sau đó lặp lại |
| Cảnh báo | đỏ `#f87171` + ô vuông 1; vàng `#facc15` + tam giác 2; chỉ ký hiệu chưa xem mới nhấp nháy |
| Khung phải | mặc định: danh sách thiết bị + nhãn trạng thái; chọn vật: faceplate (cột mức, PV, ngưỡng), thời gian, step điều khiển; không liệt kê tín hiệu của thiết bị |

Khác ISA-101 một chỗ, theo mẫu: chữ RUN của động cơ màu **xanh lá**. Màu đỏ và vàng vẫn chỉ dành cho cảnh báo.

## 8. Thành phần
| File (đề xuất) | Việc |
|---|---|
| `ts/editor/monitor-screen.ts` | Logic thuần, test được: mô hình, cây cụm, toạ độ, đường ống, dòng chảy, trạng thái thiết bị, ngưỡng, danh sách tag |
| `ts/editor/monitor-live.ts` | Logic thuần khi có giá trị PLC: vai trò tín hiệu, trạng thái, thời gian, ngưỡng, cảnh báo, danh sách tag |
| `ts/editor/monitor-live-ui.ts` | Vẽ giá trị lên màn hình, danh sách cảnh báo, khung chi tiết |
| `ts/editor/monitor-picture.ts` | Ảnh máy: đọc và kiểm tra file, lưu IndexedDB, đưa vào / lấy ra khỏi file project |
| `ts/editor/monitor-file.ts` | File màn hình riêng: Export, Import, gắn lại flow theo tên, báo biến còn thiếu |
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
| 3 (đã code, chờ thử với PLC) | Cụm chuyển động, xi lanh xoay, bàn xoay servo, robot (ký hiệu), tay kẹp, "Thử chuyển động"; sheet `Points` | ~500 | Ba quy tắc cụm và quy tắc quay hết vòng ở mục 5 có test |
| 4 (đã code) | Ảnh máy SVG, PNG, JPG, WebP | ~200 | Export rồi Import ở máy khác vẫn có ảnh |
| 5 (đã code, chờ thử với PLC) | Bơm, van, bồn, cánh khuấy, ống; mục `monitor` trong Device Library | ~600 | Dựng lại được màn Trạm trộn của demo |

Sau GĐ 2 nên dừng để dùng thử trên máy thật rồi mới làm tiếp.

## 10. Cần kiểm tra và câu hỏi còn mở
**Kiểm tra với PLC ở công ty**
- [ ] `Status.inCoilA`, `Status.inCoilB` (hoặc LSH, LSL nếu không khai `complete`), `INP`, `PointNo` có đọc được qua OPC UA (quyền OUT) không.
- [ ] Xi lanh: HOME / ĐANG ĐI / WORK, "Đi hết … s" có gần đúng thực tế không. Servo: đúng số điểm, đổi khi `INP` tắt / bật.
- [ ] Tạo một lỗi: dòng cảnh báo và số trên tab hiện ra, hết lỗi thì ghi "Hết lúc".
- [ ] Step và "Đang chờ" khớp với máy, cả khi "Hiện step" là Active và Done.
- [ ] Rút cáp mạng: màn hình chuyển xám; cắm lại thì tự chạy tiếp.
- [ ] Bàn xoay: đúng trạm, quay đúng chiều, từ trạm 4 về trạm 1 quay tiếp chứ không quay ngược.
- [ ] Robot: app nhận đúng tín hiệu; ĐANG CHẠY / XONG / HOME, số chương trình và thời gian khớp với máy.
- [ ] Cụm: các trục đi cùng nhau, tay kẹp hiện KẸP / MỞ đúng.
- [ ] Bảng điểm: Sync sheet `Points`, vạch và tên điểm đúng.
- [ ] Hằng số: step chờ `CMP` có tên hằng số thì "Đang chờ" đúng, không còn "không đọc được".
- [ ] Bơm: START rồi RUN, van: ĐÓNG / ĐANG ĐI / MỞ khớp với máy. Ống sáng đúng lúc có dòng chảy.
- [ ] Bồn: mức và cảnh báo ngưỡng đúng.
- [ ] Số tag của một màn hình thật và tốc độ cập nhật.

**Câu hỏi**
1. Struct bơm và van thật có những tín hiệu nào? Không chặn việc gì: khi có thì xem app có nhận đúng không, sai thì chọn ở Device Library, tab Monitor.
