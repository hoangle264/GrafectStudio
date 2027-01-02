# Nạp code vào KV STUDIO bằng một nút

Trạng thái: đã code (2027-01-02). Thử trên **KV STUDIO 11.0.4 tiếng Anh, CPU KV-8000**, project nháp. Chưa thử trên project thật, KV STUDIO 12 (cách thử: [TASK_KV12_IMPORT.md](TASK_KV12_IMPORT.md)), module có biến local.

Nút **Nạp vào KV STUDIO** ở bước Result của Generate Code: thêm hoặc thay các module đang tích trong project **đang mở** ở KV STUDIO. Không bao giờ Transfer xuống PLC.

## Người dùng thấy gì
1. Bấm nút. App tìm project đang mở, hỏi trước khi lưu. Nếu khác project lần trước thì cảnh báo. Ở đây có ô **Sao lưu cả thư mục project trước khi ghi**: tích sẵn, bỏ tích thì app nhớ cho lần sau.
2. App lưu project, sao lưu cả thư mục (nếu để tích), đọc các module hiện có rồi đưa ra bảng:

| Tình trạng | Nghĩa | Tích sẵn |
|---|---|---|
| Thêm mới | Chưa có trong project | Có |
| Thay | Đúng như lần nạp trước, không ai sửa | Có |
| Giống rồi | KV STUDIO đã có bản này | Bỏ qua |
| Đã sửa tay | Khác mốc "đã nạp", có ghi dòng khác | **Không** |
| Chưa có mốc | Module có sẵn, chưa từng đánh dấu đã nạp | **Không** |
| Không đọc được | Project còn lỗi Convert nên không so được | **Không** |

3. Bấm **Ghi**. KV STUDIO hiện lên trước; không dùng chuột và bàn phím cho đến khi app báo xong.
4. App xuất lại từ KV STUDIO và so. Chỉ module **đọc lại khớp** mới được đánh dấu "đã nạp".

Code có flow vẽ nhánh (cảnh báo `DO NOT LOAD`, TD-009) thì bị chặn ngay từ đầu.

## Vì sao làm cách này
KV STUDIO không có API hay dòng lệnh, nên phải điều khiển cửa sổ của nó.

| Cách | Module chưa có | Module đã có |
|---|---|---|
| File → Mnemonics list → **Read** | Dùng cách này | Bị từ chối vì trùng tên; xoá rồi Read thì không hoàn tác được và mất thứ tự chạy |
| Edit → **Edit list** (Ctrl+D) → Insert, rồi xoá rung cũ | Không | Dùng cách này: giữ thứ tự, **Undo hai lần** là về bản cũ |
| Dán clipboard | | Không cần, xem [DESIGN_KV_CLIPBOARD.md](DESIGN_KV_CLIPBOARD.md) |

Thay một module gồm các bước sau. Cả ba lần đếm phải khớp, nếu không app Undo về bản cũ:

1. Mở module (cây Project → `Program → Open`), đếm số dòng cũ.
2. `Jump → Top`, Edit list, **Insert** nội dung mới lên đầu. Lệnh sai thì KV STUDIO từ chối ở đây và module chưa bị động tới.
3. Đếm lại để biết nội dung mới dài bao nhiêu dòng, nhảy tới dòng cũ đầu tiên, **Ctrl+Shift+End**, `Delete rung`.
4. Đếm lần cuối: chỉ còn các dòng mới.

- Không dùng **Replace block**: nó chỉ thay dòng đang đặt con trỏ dù đã chọn nhiều dòng. Bản đầu của nút nạp dùng cách đó nên để lại rung cũ dưới `ENDH` mới (sửa 2027-01-02).
- Không kiểm bằng file xuất được: danh sách mnemonic **dừng ở `ENDH`**, rung nằm dưới không hiện. Vì vậy phải đếm dòng trong ladder.
- Đếm: `Jump → Bottom`, rồi mở `Jump → Rung/step No.`. Hộp này điền sẵn số của dòng đang đứng. Sau hộp này ladder chỉ nhận phím khi đã chạy một mục menu di chuyển con trỏ (`Jump → Home`).
- Chỉ phím Ctrl+Shift+End cần KV STUDIO ở trước, vì không có mục menu tương đương.
- Khi một hộp thoại đang mở, UI Automation gọi vào KV STUDIO sẽ treo. Hộp thoại chỉ được đọc và bấm qua Win32.
- Hộp thoại Windows (`#32770`) nhận `WM_COMMAND`, form WinForms nhận `BM_CLICK`.
- Thư mục project lấy từ `%LOCALAPPDATA%\KEYENCE\<phiên bản>\KVS\RecentFiles.txt` (dòng mới nhất trùng tên).

## An toàn
- Mặc định có sao lưu; sao lưu lỗi thì không ghi gì. Người dùng bỏ tích thì cả hai hộp thoại sau đều nói rõ là không có bản sao lưu.
- Bản sao lưu nằm ở `<thư mục project>_backup\<tên>_yyyyMMdd-HHmmss`, giữ 10 bản; chỉ xoá thư mục do app đặt tên. Nút **Mở thư mục sao lưu** mở Explorer với bản vừa tạo được chọn sẵn; trang không gửi đường dẫn, app chỉ mở bản do chính nó vừa tạo.
- Dừng nếu: không ở chế độ Editor, đang mở hộp thoại, khác loại PLC (`DEVICE:`), project vừa bị sửa sau khi kiểm tra.
- Một module bị từ chối thì dừng luôn, các module sau ghi "Chưa làm".
- Undo không đưa được module về bản cũ thì app **không lưu project** và không đọc lại, chỉ báo cách xử lý.
- Sau khi ghi, app so **cả các module không nạp**: module nào đổi ngoài ý muốn thì báo và chỉ sang bản sao lưu.
- Khi so, bỏ qua những gì KV STUDIO tự đổi: mất comment thiết bị cuối dòng, `TMR T20` → `TMR #20`, `#-5` → `-5`. Kiểu viết lạ khác sẽ bị báo không khớp chứ không bị bỏ qua.

## Giới hạn
- Comment thiết bị không được nạp theo.
- Biến chưa khai báo: module vẫn vào được nhưng Convert lỗi, app báo **chưa kiểm được** kèm lỗi Convert. Khai báo xong bấm Nạp lại để app kiểm và đánh dấu.
- Khi project còn lỗi Convert thì app không đọc được mã `DEVICE:` để so loại PLC; xem tên CPU ở hộp thoại đầu.
- Rung nằm dưới `ENDH` không hiện trong file xuất, nên app không báo trước chúng; khi thay module thì chúng bị xoá cùng. Module giống hệt code mới thì app bỏ qua, nên rung thừa của nó (nếu có) vẫn còn.
- Module mới nằm cuối thứ tự chạy; đổi ở `Program → Setup module execute sequence`.
- Menu tìm theo tên tiếng Anh của KV STUDIO 11.

## Code
| Phần | Việc |
|---|---|
| `Services/KvStudio/KvStudioLoader.cs` | Quyết định: kiểm tra, kế hoạch, ghi, so lại. Không biết gì về cửa sổ, test bằng KV STUDIO giả |
| `KvStudioSession.cs`, `KvDialog.cs`, `KvNative.cs` | Điều khiển KV STUDIO (FlaUI + Win32), phát triển từ KvExport của repo kvgit |
| `KvModuleText.cs` | Nội dung một module và cách so |
| `KvProjectBackup.cs` | Sao lưu thư mục |
| `KvLoadService.cs` | Nối với trang, mỗi lúc một việc, chạy ngoài luồng giao diện |
| `codegen/kv-load.ts`, `kv-load-ui.ts` | Lời văn và hộp thoại |

Message: web → host `KV_STUDIO` `{ action: 'check' }`, `{ action: 'prepare', project, backup, files: [{ path, content, loaded }] }`, `{ action: 'write', id, modules }`, `{ action: 'openBackup' }`; host → web `receiveKvStudio` với `kind`: `projects`, `progress`, `plan`, `result`, `notice`, `error`. Lựa chọn sao lưu nằm ở localStorage `gf2-kv-backup`. Project giữ `kvStudioProject`: tên project KV STUDIO của lần nạp trước.

Test: `KvStudioLoadTests.cs`, `tests/web/kv-load.test.js`, `tests/e2e/kv-load.spec.js` (KV STUDIO giả, không đụng KV STUDIO trên máy).
