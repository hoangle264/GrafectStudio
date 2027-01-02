# Nhiệm vụ: kiểm tra cách nạp mnemonic vào KV STUDIO 12

Doc này viết cho **Claude Code trong VS Code**, chạy trên máy **có cài KV STUDIO 12**. Một mình file này là đủ: script dò nằm ở [phụ lục](#phụ-lục-script-dò), chỉ cần Windows PowerShell 5.1 có sẵn, không cần cài gì và không cần mở project GrafcetStudio.

Câu để người dùng dán vào Claude:

> Đọc file TASK_KV12_IMPORT.md và làm theo từng bước. Chỉ làm trên project nháp Kv12Test, không kết nối PLC. Làm xong ghi kết quả vào KV12_IMPORT_RESULT.md.

## 1. Bối cảnh và câu hỏi cần trả lời
App GrafcetStudio sinh file mnemonic Keyence (`.mnm`) và có nút **Nạp vào KV STUDIO** điều khiển cửa sổ KV STUDIO để thêm hoặc thay module. Nút đó mới chạy trên **KV STUDIO 11.0.4 tiếng Anh, KV-8000**. Chưa ai thử trên V12. Đã tìm trên web (2027-01-02) mà không thấy tài liệu công khai nào nói V12 nạp mnemonic thế nào, nên phải đo trên máy thật.

Cần trả lời, mỗi câu kèm bằng chứng (kết quả lệnh, ảnh hoặc file xuất ra):

1. V12 còn **File → Mnemonics list → Read / Save** không? Tên menu có đổi không?
2. File `.mnm` của V12 có dạng gì: mã hoá, dòng đầu, mã `DEVICE:` của từng loại PLC (nhất là KV-X)?
3. File `.mnm` do GrafcetStudio sinh cho KV-8000 có vào được V12 không?
4. **Module đã có** thì thay bằng cách nào? Undo được không, thứ tự module có giữ không?
5. Thay module thì comment thiết bị, biến local và khai báo biến còn nguyên không?
6. V12 có cách nạp chính thức nào tốt hơn không (dòng lệnh, API, import file text)?

## 2. Luật an toàn
- **Chỉ làm trên project nháp** `Kv12Test`. Script từ chối thao tác nếu project đang mở có tên khác; đừng tìm cách vượt qua, đừng truyền tên project thật vào `-Project`.
- **Không kết nối PLC, không Transfer, không vào Monitor / Simulator / Online edit.**
- Hộp thoại lạ: đọc nội dung bằng `dialogs`, rồi chọn **Cancel** hoặc **No**. Không chắc thì dừng và hỏi người dùng.
- Không sửa code GrafcetStudio trong nhiệm vụ này. Chỉ ghi kết quả.
- Không đoán. Bước nào không làm được thì ghi "chưa thử" và lý do.

## 3. Người dùng chuẩn bị (khoảng 5 phút)
1. Mở KV STUDIO 12 **bằng quyền thường** (chạy Administrator thì script không điều khiển được).
2. **File → New project**, tên **`Kv12Test`**, chọn **KV-8000** nếu V12 còn có, để so được với V11. Lưu ở ổ đĩa trên máy, không lưu trong thư mục project thật.
3. Trong module `Main` vẽ một rung: tiếp điểm `MR3000`, cuộn `MR3001`. Lưu lại (Ctrl+S).
4. Rút cáp hoặc ngắt kết nối PLC khỏi máy tính.
5. Làm xong với KV-8000 thì tạo thêm project **`Kv12TestX`** với đúng loại **KV-X** đang dùng và làm lại từ bước T1 (thêm `-Project Kv12TestX` vào mỗi lệnh thao tác). V12 không có KV-8000 thì làm thẳng với KV-X.

## 4. Chuẩn bị script
Chạy trong thư mục chứa doc này. Lệnh lấy script ra từ phụ lục, không cần chép tay:

```powershell
$w = "$env:TEMP\kv12"; [void](New-Item -ItemType Directory -Force $w, "$w\out"); $doc = [IO.File]::ReadAllText((Resolve-Path TASK_KV12_IMPORT.md).Path); if ($doc -match '(?s)<!-- kv-probe -->\s*```powershell\r?\n(.*?)\r?\n```') { [IO.File]::WriteAllText("$w\kv-probe.ps1", $Matches[1]); "ok $w" } else { 'script not found in the doc' }
```

Mọi lệnh sau đây viết tắt là `probe …`, nghĩa là:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\kv12\kv-probe.ps1" info
```

Phải dùng `powershell` (5.1), không dùng `pwsh` (7).

| Lệnh | Việc |
|---|---|
| `info` | Process, phiên bản, 32/64 bit, tiêu đề cửa sổ, thư mục cài, `RecentFiles.txt` |
| `tree` | Cây Project (và cây kết quả Convert nếu đang hiện) |
| `menu`, `menu -Path "File(F)"`, `menu -Path "File(F)>Mnemonics list(R)"` | Các mục menu; `(grey)` là đang mờ |
| `dialogs` | Mọi hộp thoại đang mở, kèm handle, id, class và chữ của từng ô |
| `shot -File a.png` | Chụp **riêng** cửa sổ KV STUDIO. Sau đó dùng tool Read để xem ảnh |
| `press -Path "A>B>C"` | Bấm một mục menu rồi in hộp thoại hiện ra |
| `select -Path TênModule` | Chọn module trên cây Project |
| `selectend` | Đưa KV STUDIO lên trước, gửi Ctrl+Shift+End: chọn từ dòng đang đứng tới cuối module. Người dùng không chạm chuột, bàn phím lúc này |
| `set -Window n -File f.txt` / `-Text x` | Ghi chữ vào một ô và đọc lại để so |
| `combo -Window n -Index i` | Chọn dòng thứ i trong danh sách xổ xuống |
| `folder -Window n -File D:\x` | Chọn thư mục trong hộp "Browse For Folder" (n là handle của hộp thoại) |
| `click -Window n` | Bấm nút. Không ăn thì thử thêm `-How command` hoặc `-How click` |

Cần nhớ:
- `n` là **handle** ở đầu mỗi dòng của `dialogs`. Handle đổi mỗi lần hộp thoại mở lại, nên luôn chạy `dialogs` trước.
- Đang có hộp thoại thì `tree`, `menu`, `press` không chạy được. Trả lời hộp thoại trước.
- `menu` không bao giờ bấm vào một mục: mục không có danh sách con thì nó báo STOP.
- Lệnh thao tác mặc định chỉ chạy với project `Kv12Test`.
- Menu không phải tiếng Anh thì lấy tên thật từ `menu` và ghi lại.

## 5. Mốc so sánh: KV STUDIO 11.0.4 (đã thử thật)
**Cửa sổ**
- `Kvs.exe`, 32-bit, WinForms. Tiêu đề: `KV STUDIO -[Editor: KV-8000] - [TênProject]`, có ` *` sau tên khi chưa lưu.
- Cây Project: `Program: TênProject` → `Every-scan execution` → các module.
- Project gần đây: `%LOCALAPPDATA%\KEYENCE\KVS11G\KVS\RecentFiles.txt`, mới nhất ở đầu, file `.kpr`.

**File `.mnm`**: UTF-16 LE có BOM, xuống dòng CRLF:

```
DEVICE:57
;MODULE:ModC
;MODULE_TYPE:0
;Comment của rung
LD MR3010
OUT MR3001
END
ENDH
```

**Save** (`File(F)>Mnemonics list(R)>Save(S)...`)
- Hộp "Select comment type" (combo id 2263; chọn `Comment 1`, vì `No Comments` làm mất cả comment rung) → "Browse For Folder" → "Mnemonics list is saved."
- Ghi mỗi module một file `.mnm`.
- Thư mục đã có file cùng tên thì hỏi "The following same files exist. Overwritten?". Dùng thư mục mới cho gọn.
- **File xuất dừng ở `ENDH`.** Rung nằm dưới `ENDH` không hiện trong file, và Save vẫn báo thành công. Muốn biết module có sạch không thì phải nhìn ladder.
- Project còn lỗi Convert thì báo "Fail to save mnemonics list." và không ghi file nào.

**Read** (`File(F)>Mnemonics list(R)>Read(R)...`)
- Hộp Open chuẩn (ô tên file: id 1148, class `Edit`) → "Select program type" → module nằm cuối thứ tự chạy.
- Trùng tên module thì **từ chối**, không có ghi đè. Chọn nhiều file thì chỉ đọc file đầu.
- Khác mã `DEVICE:` hoặc có lệnh sai thì từ chối cả file.

**Edit list** (`Edit(E)>Edit list(L)...`, Ctrl+D): cách thay module đã có
- Hộp "List edit": ô chữ id 1010, **Insert** id 4, **Replace block** id 1370, Cancel id 2.
- **Replace block chỉ thay dòng đang đặt con trỏ**, kể cả khi đã chọn nhiều dòng; module chỉ có một dòng thì dòng đó cũng không mất. Vì vậy dùng **Insert**.
- Không xoá hết mọi dòng được: "Fail to delete all lines.".
- Cách thay sạch: chèn nội dung mới lên đầu bằng Insert → xoá mọi dòng từ dòng cũ đầu tiên tới cuối. Thứ tự module giữ nguyên, **Undo hai lần** là về bản cũ.
- **Đếm số dòng**: `Jump(J)>Bottom(B)`, rồi mở `Jump(J)>Rung/step No.(L)...`. Ô id 1382 điền sẵn số của dòng đang đứng, tức là dòng cuối.
- Sau hộp Jump, ladder không nhận phím cho tới khi chạy một mục menu di chuyển con trỏ, ví dụ `Jump(J)>Home(H)`.
- Chữ đưa vào **không gồm** dòng `DEVICE:`, `;MODULE:` và `;MODULE_TYPE:`.
- Lệnh sai: "Nonexistent instruction." và không chèn gì, module còn nguyên.

**V11 tự đổi khi ghi ra**: bỏ comment thiết bị ở cuối dòng (`LD MR0 ; Nút`), `TMR T20` → `TMR #20`, `#-5` → `-5`. Khi so hai file thì bỏ qua các khác biệt này.

## 6. Các bước thử
Làm theo thứ tự. Sau mỗi bước ghi ngay vào file kết quả, đừng dồn đến cuối.

### T0. Nhìn qua
`probe info`, `probe shot -File "$env:TEMP\kv12\t0.png"`, `probe tree`, `probe menu`, rồi `menu -Path` với File, Edit, Program, Convert, View và mục Import trong File. Ghi: phiên bản, 32/64 bit, tiêu đề, class cửa sổ, đường dẫn `RecentFiles.txt`, và các mục menu **khác V11**. Tìm kỹ mục nào có chữ *mnemonic, list, text, import, export, script, external*.

Nếu `menu` báo `no menu bar` hoặc `tree` rỗng: V12 đổi công nghệ giao diện. Ghi class cửa sổ rồi chuyển sang [mục 7](#7-nếu-v12-khác-v11).

### T1. Xuất để biết định dạng
1. `probe press -Path "File(F)>Mnemonics list(R)>Save(S)..."`
2. Trả lời từng hộp: `combo` chọn `Comment 1` → `click` OK → `folder` chọn `%TEMP%\kv12\out` → `click` OK → `click` OK ở "is saved".
3. Xem file xuất ra:

```powershell
Get-ChildItem "$env:TEMP\kv12\out" -File | ForEach-Object { $b = [IO.File]::ReadAllBytes($_.FullName); "$($_.Name)  $($b.Length) bytes  first: $(($b[0..3] | ForEach-Object { $_.ToString('X2') }) -join ' ')"; Get-Content $_.FullName -TotalCount 12 }
```

Ghi: đuôi file, 4 byte đầu (`FF FE` là UTF-16 LE), mã `DEVICE:`, các dòng `;` ở đầu. **Mã `DEVICE:` của KV-X là thông tin quan trọng nhất**: danh sách PLC của app chưa có mã này.

### T2. Read một module mới
Tạo các file thử. Thay `57` bằng mã vừa thấy ở T1; nếu phần đầu file ở T1 khác V11 thì sửa theo V12:

```powershell
$w = "$env:TEMP\kv12"; $dev = '57'; $u = [Text.Encoding]::Unicode; $n = "`r`n"; $top = "DEVICE:$dev$n;MODULE:PrbA$n;MODULE_TYPE:0$n"; [IO.File]::WriteAllText("$w\PrbA.mnm", $top + (";Version 1", "LD MR3100", "OUT MR3101", "END", "ENDH", "" -join $n), $u); [IO.File]::WriteAllText("$w\body2.txt", (";Version 2", "LD MR3100", "ANB MR3102", "OUT MR3101", "END", "ENDH", "" -join $n), $u); [IO.File]::WriteAllText("$w\bad.txt", ("LD MR3100", "ANDX MR3102", "OUT MR3101", "END", "ENDH", "" -join $n), $u); [IO.File]::WriteAllText("$w\undeclared.txt", ("LD btnNotDeclared", "OUT MR3101", "END", "ENDH", "" -join $n), $u); Get-ChildItem $w -File
```

1. `probe press -Path "File(F)>Mnemonics list(R)>Read(R)..."`
2. `probe set -Window <ô tên file> -Text "<đường dẫn đầy đủ của PrbA.mnm>"`, rồi `click` nút Open.
3. `click` OK ở "Select program type".
4. `probe tree`: `PrbA` có chưa, nằm ở đâu? Chụp một ảnh.

### T3. Read trùng tên
Đọc lại đúng `PrbA.mnm`. V12 có cho **ghi đè** không? Nếu có thì ghi nguyên văn hộp thoại và chọn **ghi đè** (đây là project nháp), rồi xem thứ tự module và thử Undo. Nếu từ chối như V11 thì Cancel.

### T4. Thay cả module bằng Edit list
1. `probe select -Path PrbA`, `probe press -Path "Program(M)>Open(E)"`
2. Đếm dòng cũ: `probe press -Path "Edit(E)>Jump(J)>Bottom(B)"`, `probe press -Path "Edit(E)>Jump(J)>Rung/step No.(L)..."`. Số trong ô id 1382 là **M**. Bấm Cancel.
3. Chèn: `probe press -Path "Edit(E)>Jump(J)>Top(T)"`, `probe press -Path "Edit(E)>Edit list(L)..."`, `probe set -Window <ô chữ> -File "$env:TEMP\kv12\body2.txt"` (phải thấy `read back equal=True`), `probe click -Window <Insert>`.
4. Đếm lại như bước 2, được **T**. Code mới dài T − M dòng. Lần này đừng Cancel: `probe set -Window <ô 1382> -Text "<T − M + 1>"` rồi `click` OK. Con trỏ đứng ở dòng cũ đầu tiên.
5. `probe press -Path "Edit(E)>Jump(J)>Home(H)"`, `probe selectend`, rồi **chụp ảnh: chỉ các dòng cũ được tô chọn**.
   `selectend` báo STOP thì nhờ người dùng bấm vào dòng cũ đầu tiên rồi nhấn Ctrl+Shift+End.
6. `probe press -Path "Edit(E)>Delete rung(Y)"`
7. Đếm lại, phải bằng T − M. Cancel, rồi chụp ảnh: **`ENDH` phải là dòng cuối cùng, không còn gì bên dưới**. Đừng kết luận từ file xuất.

Sau đó thử riêng một câu: chọn cả module rồi bấm **Replace block** ngay, V12 thay **cả vùng chọn** hay chỉ một dòng như V11? Nếu thay cả vùng thì cách làm cho V12 đơn giản hơn. Undo sau khi thử.

### T5. Undo
`probe press -Path "Edit(E)>Undo(U)"`, chụp ảnh, đếm xem bao nhiêu lần thì về đúng "Version 1" (V11: hai lần). Sau đó làm lại T4 để có bản 2.

### T6. Lệnh sai
Làm tới bước 3 của T4 nhưng dùng `bad.txt`. Ghi nguyên văn thông báo, V12 có chỉ ra dòng lỗi không, có chèn gì không. Đóng hộp thoại bằng OK rồi Cancel.

### T7. Xuất lại và so
Làm như T1 vào một thư mục mới. So `PrbA.mnm` vừa xuất với `body2.txt`, và các module khác với bản xuất ở T1. Ghi mọi chỗ V12 tự đổi, kể cả ngoài danh sách của V11. Thử thêm: khi dưới `ENDH` còn rung thừa, file xuất của V12 có hiện chúng không?

### T8. Biến chưa khai báo
Thay `PrbA` bằng `undeclared.txt`. V12 có nhận không? Chạy Save: có xuất được không, lỗi Convert ghi gì, `probe tree` có đọc được danh sách lỗi không? Xong thì Undo.

### T9. Những thứ có thể bị mất
Nhờ người dùng làm tay trong `Kv12Test`: gõ comment thiết bị cho `MR3100`; khai báo một biến **global** và một biến **local của `PrbA`** rồi dùng cả hai trong `PrbA`; lưu lại. Xuất (T1) để xem mnemonic viết biến global, local và phần tử struct thế nào. Sau đó thay cả module bằng chính nội dung vừa xuất (bỏ các dòng `DEVICE` / `;MODULE`). Kiểm: comment thiết bị, biến global, **biến local** còn nguyên không?

### T10. Khác loại PLC
Read một file có mã `DEVICE:` của PLC khác (ví dụ `57` vào project KV-X). V12 từ chối, tự đổi hay vẫn nhận? Edit list thì sao?

### T11. Module lớn
Tạo nội dung khoảng 450 rung (1800 dòng) rồi thay bằng T4, xem cuối module bằng Bottom, xuất lại và so số dòng. Ghi thời gian.

```powershell
$n = "`r`n"; $s = New-Object Text.StringBuilder; foreach ($i in 0..449) { $ch = [Math]::Floor($i / 16) * 100 + $i % 16; [void]$s.Append(";Rung $i$($n)LD MR$(5000 + $i % 16)$($n)ANB MR$(6000 + $i % 16)$($n)OUT MR$(10000 + $ch)$n") }; [void]$s.Append("END$($n)ENDH$n"); [IO.File]::WriteAllText("$env:TEMP\kv12\big.txt", $s.ToString(), [Text.Encoding]::Unicode)
```

### T12. File thật của GrafcetStudio
Nếu người dùng có file `.mnm` do GrafcetStudio xuất: Read vào `Kv12Test`, rồi Convert (`probe press -Path "Convert(A)>Convert(C)"`), ghi các lỗi. Phân biệt lỗi do **thiếu khai báo biến** (bình thường) với lỗi do **cú pháp** V12 không nhận.

### T13. Cách chính thức tốt hơn
- Đọc Help / User's Manual cài kèm V12, tìm: *command line, external, API, script, import program, text, mnemonic*.
- Xem T0 có mục menu nào mới. `Import program(M)...` có ở V11 nhưng chưa ai thử: nó lấy module từ project khác.
- Có dòng lệnh hoặc API chính thức thì ghi kỹ, vì sẽ chắc chắn hơn việc điều khiển cửa sổ.
- Nếu tiện: **File → Output CSV/TXT file → Variable information** sau T9. File này cho biết định dạng khai báo biến thật của Keyence, app đang cần mẫu.

## 7. Nếu V12 khác V11
| Gặp | Làm |
|---|---|
| Menu đổi tên hoặc đổi chỗ | Lấy tên thật từ `menu`, làm tiếp như V11, ghi lại tên mới |
| Id ô hoặc nút khác | Nhận theo `class` và chữ trên nút, ghi id mới |
| `click` không ăn | Thử `-How command` rồi `-How click`, ghi cách nào ăn |
| Không thấy menu hoặc cây qua script | Nhờ người dùng bấm tay, Claude đọc bằng `dialogs` và `shot`. Ghi class cửa sổ (`HwndWrapper…` là WPF) |
| Không còn Mnemonics list → Read | Thử Edit list với module trống; nếu cũng không có thì thử dán chữ bằng clipboard vào ladder và vào tab Mnemonic list |
| Không còn Edit list | Xem T3 có ghi đè không; nếu không thì thử xoá module rồi Read, và ghi rõ mất gì |
| `View(V)>Mnemonics list(N)` không mờ | Ở V11 mục này luôn mờ trong Editor. Mở ra, chụp ảnh, thử dán chữ vào đó |

Một bước hỏng không có nghĩa là dừng cả bài: ghi lại rồi làm bước sau nếu bước sau không cần nó.

## 8. Mẫu báo cáo
Tạo `KV12_IMPORT_RESULT.md` cạnh doc này:

```markdown
# Kết quả thử nạp mnemonic vào KV STUDIO 12
Ngày: … | KV STUDIO: … (32/64 bit, ngôn ngữ …) | PLC của project: … | Windows: …

## Kết luận
- Module mới: nạp bằng …
- Module đã có: thay bằng … (Undo: …, thứ tự: …)
- Nút "Nạp vào KV STUDIO" hiện tại dùng được với V12: được / cần sửa / không được. Lý do: …

## Định dạng .mnm
Mã hoá: … | DEVICE: KV-8000 = …, KV-X… = … | Dòng đầu khác V11: …

## Từng bước
| Bước | Kết quả | Giống V11? | Bằng chứng (lệnh, chữ trên hộp thoại, tên ảnh) |
|---|---|---|---|
| T0 | | | |
| … T13 | | | |

## Giá trị cần cho code
| Mục | V11 | V12 |
|---|---|---|
| Tên process | Kvs | |
| Tiêu đề cửa sổ | KV STUDIO -[Editor: KV-8000] - [X *] | |
| RecentFiles.txt | …\KEYENCE\KVS11G\KVS\ | |
| Menu Save / Read | File(F)>Mnemonics list(R)>Save(S)... / Read(R)... | |
| Menu Edit list | Edit(E)>Edit list(L)... | |
| Menu Open / Top / Save project | Program(M)>Open(E) / Edit(E)>Jump(J)>Top(T) / File(F)>Save project(S) | |
| Ô tên file | id 1148, Edit | |
| List edit: ô chữ / Insert / Replace block | id 1010 / 4 / 1370 | |
| Replace block thay | một dòng | |
| Hộp Jump: ô số dòng | id 1382, điền sẵn dòng đang đứng | |
| Menu Delete rung / Undo | Edit(E)>Delete rung(Y) / Edit(E)>Undo(U) | |
| Menu Jump: Bottom / Home / số dòng | Bottom(B) / Home(H) / Rung/step No.(L)... | |
| Hộp loại chương trình | "Select program type" | |
| Báo lưu xong / lưu hỏng | "Mnemonics list is saved." / "Fail to save mnemonics list." | |
| Dòng lỗi Convert | "Conversion result NG" → "[Error 214]…" | |

## V12 tự đổi gì khi xuất lại
…

## Chưa thử và lý do
…
```

Kèm theo: các file `.mnm` mà V12 xuất ở T1 và T9, và file Variable information nếu có. Xem lại để chắc chúng chỉ chứa dữ liệu của project nháp.

Dọn dẹp: đóng project nháp. Thư mục `%TEMP%\kv12` và `%TEMP%\kv-probe-uia` xoá được.

## 9. Để sửa app về sau (không làm trong nhiệm vụ này)
Những chỗ trong repo GrafcetStudio đang gắn với V11:

| Chỗ | Đang giả định |
|---|---|
| `src/GrafcetStudio.App/Services/KvStudio/KvStudioSession.cs` | Tên process, tên menu, id các ô, chữ trên hộp thoại, cây `Program:`, đường dẫn `RecentFiles.txt`, đuôi `.kpr` |
| `KvStudioSession.ReplaceModule` | Các bước thay module ở T4: đếm, Insert, xoá dòng cũ, đếm lại |
| `src/GrafcetStudio.App/Services/KvStudio/KvTypes.cs` | Dạng tiêu đề cửa sổ (`KvTitle.Parse`) |
| `src/GrafcetStudio.App/Services/KvStudio/KvModuleText.cs` | Những gì KV STUDIO tự đổi khi xuất (`Differences`), cách đọc `DEVICE:` và `;MODULE:` |
| `src/GrafcetStudio.App/Generators/Keyence/KeyenceMnemonicFormat.cs` | Mã hoá và khung file `.mnm` |
| `src/web/ts/editor/tree-devices-ui.ts` (`plcOptionsCatalog`) | Danh sách PLC và mã `DEVICE:`, **chưa có KV-X** |
| `KeyenceDeclarationGenerator` | Định dạng khai báo biến, chưa có mẫu thật của Keyence |

Thiết kế của nút: [DESIGN_KV_LOAD.md](DESIGN_KV_LOAD.md).

## Phụ lục: script dò
Đã chạy trọn vòng trên KV STUDIO 11.0.4 (2027-01-02): Read, mở module, thay cả module, lệnh sai, Undo, Save. Chưa chạy trên V12. Đừng chép tay, dùng lệnh ở [mục 4](#4-chuẩn-bị-script).

<!-- kv-probe -->
```powershell
# Looks at and drives the window of KV STUDIO. Windows PowerShell 5.1, nothing to install.
#   powershell -NoProfile -ExecutionPolicy Bypass -File kv-probe.ps1 <command> [options]
# Look only:    info | tree | menu [-Path "File(F)"] | dialogs | shot -File a.png [-Window n]
# Act on it:    press -Path "A>B>C" | select -Path ModuleName | set -Window n -File t.txt (or -Text x) | combo -Window n -Index i
#               folder -Window <dialog> -File <folder> | click -Window n [-How command|click] | selectend
# The second group only works while the project named by -Project is open.
param(
  [Parameter(Position = 0)][string]$Do = 'info',
  [string]$Path, [long]$Window, [string]$File, [string]$Text, [int]$Index = -1,
  [string]$How = 'auto', [string]$Project = 'Kv12Test', [int]$Kv
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
# UI Automation 3, the one the app uses too, out of Windows' own type library. (The .NET one sees nothing in KV STUDIO 11.)
$uia = Join-Path $env:TEMP 'kv-probe-uia\KvUia.dll'
if (-not (Test-Path $uia)) {
  [void](New-Item -ItemType Directory -Force (Split-Path $uia))
  Add-Type -TypeDefinition @'
using System; using System.IO; using System.Reflection; using System.Reflection.Emit; using System.Runtime.InteropServices; using System.Runtime.InteropServices.ComTypes;
public class KvLib : ITypeLibImporterNotifySink {
  [DllImport("oleaut32.dll", CharSet = CharSet.Unicode, PreserveSig = false)] static extern void LoadTypeLibEx(string file, int kind, out ITypeLib lib);
  public void ReportEvent(ImporterEventKind kind, int code, string text) { }
  public Assembly ResolveRef(object lib) { return null; }
  public static void Make(string file) {
    ITypeLib lib; LoadTypeLibEx("UIAutomationCore.dll", 2, out lib); var here = Directory.GetCurrentDirectory();
    try { Directory.SetCurrentDirectory(Path.GetDirectoryName(file)); new TypeLibConverter().ConvertTypeLibToAssembly(lib, Path.GetFileName(file), 0, new KvLib(), null, null, "KvUia", null).Save(Path.GetFileName(file)); }
    finally { Directory.SetCurrentDirectory(here); }
  }
}
'@
  [KvLib]::Make($uia)
}
Add-Type -Path $uia
Add-Type -AssemblyName System.Drawing
Add-Type -IgnoreWarnings -WarningAction SilentlyContinue -ReferencedAssemblies $uia, System.Drawing -TypeDefinition @'
using System; using System.Collections.Generic; using System.Drawing; using System.Runtime.InteropServices; using System.Text; using System.Threading;
// PowerShell cannot call the COM interfaces of UI Automation itself.
public class KvItem {
  static readonly KvUia.IUIAutomation ui = new KvUia.CUIAutomationClass();
  readonly KvUia.IUIAutomationElement e;
  KvItem(KvUia.IUIAutomationElement element) { e = element; }
  public static KvItem Of(IntPtr window) { return new KvItem(ui.ElementFromHandle(window)); }
  public string Name { get { return e.CurrentName; } }
  public string Id { get { return e.CurrentAutomationId; } }
  public bool Enabled { get { return e.CurrentIsEnabled != 0; } }
  public KvItem[] Find(int type, bool children) {
    var found = e.FindAll(children ? KvUia.TreeScope.TreeScope_Children : KvUia.TreeScope.TreeScope_Descendants, ui.CreatePropertyCondition(30003, type));
    var all = new KvItem[found.Length]; for (int i = 0; i < all.Length; i++) all[i] = new KvItem(found.GetElement(i)); return all;
  }
  KvUia.IUIAutomationExpandCollapsePattern Expander { get { return e.GetCurrentPattern(10005) as KvUia.IUIAutomationExpandCollapsePattern; } }
  public bool Collapsed { get { var x = Expander; return x != null && x.CurrentExpandCollapseState == KvUia.ExpandCollapseState.ExpandCollapseState_Collapsed; } }
  // KV STUDIO's menus say nothing about being a menu, but the items under them can be counted before opening.
  public bool HasList { get { return Expander != null || Find(50011, true).Length > 0; } }
  public void Open() { var x = Expander; if (x != null) x.Expand(); else Invoke(); }
  public void Select() { ((KvUia.IUIAutomationSelectionItemPattern)e.GetCurrentPattern(10010)).Select(); }
  // An item that opens a dialog does not return until the dialog closes, so it is invoked from a thread of its own.
  public void Invoke() { var t = new Thread(() => { try { ((KvUia.IUIAutomationInvokePattern)e.GetCurrentPattern(10000)).Invoke(); } catch (Exception) { } }); t.IsBackground = true; t.Start(); }
}
public static class KvWin {
  delegate bool Each(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, Each f, IntPtr p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", EntryPoint = "PostMessageW")] public static extern bool Post(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")] static extern IntPtr Smt(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint ms, out IntPtr r);
  [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW", CharSet = CharSet.Unicode)] static extern IntPtr SmtGet(IntPtr h, uint m, IntPtr w, StringBuilder l, uint f, uint ms, out IntPtr r);
  [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW", CharSet = CharSet.Unicode)] static extern IntPtr SmtSet(IntPtr h, uint m, IntPtr w, string l, uint f, uint ms, out IntPtr r);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Box b);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint t, ref Gui g);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, Input[] i, int size);
  [DllImport("kernel32.dll")] public static extern bool IsWow64Process(IntPtr p, out bool wow);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool i, uint pid);
  [DllImport("kernel32.dll")] static extern IntPtr VirtualAllocEx(IntPtr p, IntPtr a, UIntPtr n, uint t, uint f);
  [DllImport("kernel32.dll")] static extern bool VirtualFreeEx(IntPtr p, IntPtr a, UIntPtr n, uint t);
  [DllImport("kernel32.dll")] static extern bool WriteProcessMemory(IntPtr p, IntPtr a, byte[] b, UIntPtr n, out UIntPtr done);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  struct Box { public int L, T, R, B; }
  struct Gui { public int Size, Flags; public IntPtr Active, Focus, Capture, Menu, Move, Caret; public int L, T, R, B; }
  struct KeyIn { public ushort Key, Scan; public uint Flags, Time; public IntPtr Extra; }
  struct MouseIn { public int X, Y; public uint Data, Flags, Time; public IntPtr Extra; }
  [StructLayout(LayoutKind.Explicit)] struct Any { [FieldOffset(0)] public KeyIn Key; [FieldOffset(0)] public MouseIn Mouse; }
  struct Input { public uint Type; public Any Data; }
  public static int Send(IntPtr h, uint m, int w, int l) { IntPtr r; return Smt(h, m, (IntPtr)w, (IntPtr)l, 2, 3000, out r) == IntPtr.Zero ? -1 : unchecked((int)r.ToInt64()); }
  public static List<IntPtr> Top(int pid) { var a = new List<IntPtr>(); EnumWindows((h, p) => { uint o; GetWindowThreadProcessId(h, out o); if (o == pid && IsWindowVisible(h)) a.Add(h); return true; }, IntPtr.Zero); return a; }
  public static List<IntPtr> Inside(IntPtr w) { var a = new List<IntPtr>(); EnumChildWindows(w, (h, p) => { a.Add(h); return true; }, IntPtr.Zero); return a; }
  public static string Class(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
  public static string Text(IntPtr h) { int n = Send(h, 0x0E, 0, 0); if (n <= 0) return ""; var s = new StringBuilder(n + 1); IntPtr r; SmtGet(h, 0x0D, (IntPtr)(n + 1), s, 2, 10000, out r); return s.ToString(); }
  public static bool SetText(IntPtr h, string t) { IntPtr r; return SmtSet(h, 0x0C, IntPtr.Zero, t, 2, 30000, out r) != IntPtr.Zero; }
  public static List<string> Combo(IntPtr h) { var a = new List<string>(); int n = Send(h, 0x146, 0, 0); for (int i = 0; i < n; i++) { int k = Send(h, 0x149, i, 0); if (k < 0) break; var s = new StringBuilder(k + 1); IntPtr r; SmtGet(h, 0x148, (IntPtr)i, s, 2, 3000, out r); a.Add(s.ToString()); } return a; }
  // "Browse For Folder" takes a path by message (BFFM_SETSELECTIONW); the text has to be inside its own process.
  public static bool Folder(IntPtr w, string path) {
    uint pid; GetWindowThreadProcessId(w, out pid); var p = OpenProcess(0x28, false, pid); if (p == IntPtr.Zero) return false;
    var b = Encoding.Unicode.GetBytes(path + "\0"); var n = (UIntPtr)(uint)b.Length; var a = VirtualAllocEx(p, IntPtr.Zero, n, 0x3000, 4); UIntPtr done; IntPtr r;
    bool ok = a != IntPtr.Zero && WriteProcessMemory(p, a, b, n, out done) && Smt(w, 0x467, (IntPtr)1, a, 2, 10000, out r) != IntPtr.Zero;
    if (a != IntPtr.Zero) VirtualFreeEx(p, a, UIntPtr.Zero, 0x8000); CloseHandle(p); return ok;
  }
  public static IntPtr Focus(IntPtr w) { uint o; var g = new Gui(); g.Size = Marshal.SizeOf(typeof(Gui)); return GetGUIThreadInfo(GetWindowThreadProcessId(w, out o), ref g) ? g.Focus : IntPtr.Zero; }
  public static void Shot(IntPtr h, string file) { Box b; GetWindowRect(h, out b); using (var bmp = new Bitmap(b.R - b.L, b.B - b.T)) { using (var g = Graphics.FromImage(bmp)) { var dc = g.GetHdc(); PrintWindow(h, dc, 2); g.ReleaseHdc(dc); } bmp.Save(file, System.Drawing.Imaging.ImageFormat.Png); } }
  static Input Key(ushort k, uint f) { var i = new Input(); i.Type = 1; i.Data.Key.Key = k; i.Data.Key.Flags = f; return i; }
  public static uint CtrlShiftEnd() { var a = new[] { Key(0x11, 0), Key(0x10, 0), Key(0x23, 1), Key(0x23, 3), Key(0x10, 2), Key(0x11, 2) }; return SendInput(6, a, Marshal.SizeOf(typeof(Input))); }
}
'@
$MenuBar = 50010; $MenuItem = 50011; $Tree = 50023; $TreeItem = 50024
function Stop-Here($why) { Write-Output "STOP: $why"; exit 1 }

# ---- which KV STUDIO ----
$all = @(Get-Process | Where-Object { $_.Path -like '*\KEYENCE\*' -or $_.Name -like 'Kvs*' })
$found = @(foreach ($p in $all) { foreach ($w in [KvWin]::Top($p.Id)) { $t = [KvWin]::Text($w); if ($t -match '^KV STUDIO' -and [KvWin]::Class($w) -ne '#32770') { [pscustomobject]@{ Process = $p; Window = $w; Title = $t } } } })
if ($Kv) { $found = @($found | Where-Object { $_.Process.Id -eq $Kv }) }

if ($Do -eq 'info') {
  foreach ($p in $all) {
    $wow = $false; [void][KvWin]::IsWow64Process($p.Handle, [ref]$wow)
    "process $($p.Id)  $($p.Name)  version $($p.MainModule.FileVersionInfo.ProductVersion)  $(if ($wow) { '32-bit' } else { '64-bit' })  $($p.Path)"
    foreach ($w in [KvWin]::Top($p.Id)) { "  window $w  enabled=$([KvWin]::IsWindowEnabled($w))  class=$([KvWin]::Class($w))  title='$([KvWin]::Text($w))'" }
  }
  if (-not $all) { 'KV STUDIO is not running.' }
  'installed:'; Get-ChildItem "${env:ProgramFiles(x86)}\KEYENCE", "$env:ProgramFiles\KEYENCE" -ErrorAction SilentlyContinue | ForEach-Object { "  $($_.FullName)" }
  'recent projects:'; Get-ChildItem "$env:LOCALAPPDATA\KEYENCE" -Recurse -Filter 'Recent*' -ErrorAction SilentlyContinue | ForEach-Object { "  $($_.FullName)  ($($_.Length) bytes, $($_.LastWriteTime))" }
  "windows language: $((Get-Culture).Name), screen: $((Get-UICulture).Name)"
  exit
}
if ($found.Count -ne 1) { Stop-Here "$($found.Count) KV STUDIO windows with a title. Open one, or choose with -Kv <process id>: $(($found | ForEach-Object { "$($_.Process.Id) '$($_.Title)'" }) -join '; ')" }
$main = $found[0].Window; $kvId = $found[0].Process.Id; $title = $found[0].Title

function Show-Dialogs {
  foreach ($w in [KvWin]::Top($kvId)) {
    if ($w -eq $main -or -not [KvWin]::Inside($w).Count) { continue }
    "dialog $w  class=$([KvWin]::Class($w))  title='$([KvWin]::Text($w))'"
    foreach ($c in [KvWin]::Inside($w)) {
      if (-not [KvWin]::IsWindowVisible($c)) { continue }
      $t = [KvWin]::Text($c); $class = [KvWin]::Class($c)
      if (-not $t -and $class -notmatch 'edit|combo|list|tree|button') { continue }
      $more = if ($class -match 'combobox') { '  items=[' + ([KvWin]::Combo($c) -join ' | ') + "] selected=$([KvWin]::Send($c, 0x147, 0, 0))" } else { '' }
      $short = $t.Substring(0, [Math]::Min(160, $t.Length)) -replace '\s+', ' '
      "  $c  id=$([KvWin]::GetDlgCtrlID($c))  class=$class  enabled=$([KvWin]::IsWindowEnabled($c))  length=$($t.Length)  '$short'$more"
    }
  }
  "main window enabled=$([KvWin]::IsWindowEnabled($main))  title='$([KvWin]::Text($main))'"
}
# UI Automation hangs while KV STUDIO shows a dialog (an open dialog disables the main window).
function Assert-Free {
  if (-not [KvWin]::IsWindowEnabled($main)) { Show-Dialogs; Stop-Here 'a dialog is open. Answer it first (set / combo / click).' }
  if ([KvWin]::IsIconic($main)) { [void][KvWin]::ShowWindow($main, 9); Start-Sleep -Milliseconds 700 }
}
function Assert-Project {
  if ($title -notmatch ('\[\*?\s*' + [regex]::Escape($Project) + '\s*\*?\]')) { Stop-Here "the open project is not '$Project' ('$title'). Nothing was done." }
}
function Get-MenuItems($from) {
  $items = @($from.Find($MenuItem, $true))
  if (-not $items) { $items = @($from.Find($MenuItem, $false)) }
  # Some menus drop down in a window of their own.
  if (-not $items) { foreach ($w in [KvWin]::Top($kvId)) { if ($before -notcontains $w) { $items += @([KvItem]::Of($w).Find($MenuItem, $false)) } } }
  $items
}
function Close-Menus {
  foreach ($round in 1..4) {
    $open = @([KvWin]::Top($kvId) | Where-Object { $before -notcontains $_ }); if (-not $open) { return }
    foreach ($w in $open) { [void][KvWin]::Post($w, 0x100, [IntPtr]0x1B, [IntPtr]0); [void][KvWin]::Post($w, 0x101, [IntPtr]0x1B, [IntPtr]0) }
    Start-Sleep -Milliseconds 200
  }
}
function Open-Menu([string[]]$names, [bool]$last) {
  $bar = @([KvItem]::Of($main).Find($MenuBar, $false) | Where-Object { @($_.Find($MenuItem, $true)).Count -gt 3 })[0]
  if (-not $bar) { Stop-Here 'no menu bar found through UI Automation.' }
  $item = $bar
  for ($i = 0; $i -lt $names.Count; $i++) {
    $item = @(Get-MenuItems $item | Where-Object { $_.Name -eq $names[$i] })[0]
    if (-not $item) { Close-Menus; Stop-Here "no menu item '$($names[$i])'." }
    if ($i -eq $names.Count - 1 -and -not $last) { break }
    # Opening is pressing here, so an item with nothing under it is left alone: it would run.
    if (-not $item.HasList) { Close-Menus; Stop-Here "'$($names[$i])' has no list under it, it is a command." }
    $item.Open()
    Start-Sleep -Milliseconds 400
  }
  $item
}
$before = [KvWin]::Top($kvId)

switch ($Do) {
  'dialogs' { Show-Dialogs }
  'shot' {
    if (-not $File) { Stop-Here '-File a.png is missing.' }
    $full = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($File)
    [KvWin]::Shot($(if ($Window) { [IntPtr]$Window } else { $main }), $full); "saved $full"
  }
  'tree' {
    Assert-Free
    function Show-Item($item, $depth) {
      ('  ' * $depth) + $item.Name
      if ($depth -gt 2) { return }
      if ($item.Collapsed) { $item.Open(); Start-Sleep -Milliseconds 150 }
      foreach ($child in $item.Find($TreeItem, $true)) { Show-Item $child ($depth + 1) }
    }
    foreach ($tree in [KvItem]::Of($main).Find($Tree, $false)) { "tree '$($tree.Name)' id=$($tree.Id)"; foreach ($item in $tree.Find($TreeItem, $true)) { Show-Item $item 1 } }
  }
  'menu' {
    Assert-Free
    $names = @($Path -split '>' | Where-Object { $_ } | ForEach-Object { $_.Trim() })
    $from = Open-Menu $names $true
    foreach ($item in Get-MenuItems $from) { "  $(if ($item.Enabled) { '      ' } else { '(grey)' }) $($item.Name)" }
    Close-Menus
  }
  'press' {
    Assert-Project; Assert-Free
    if ($Path -match 'transfer|monitor|simulat|online|plc') { Stop-Here 'this menu talks to a PLC or leaves the editor.' }
    $item = Open-Menu @($Path -split '>' | ForEach-Object { $_.Trim() }) $false
    if (-not $item.Enabled) { Close-Menus; Stop-Here "'$Path' is grey." }
    $item.Invoke(); Start-Sleep -Milliseconds 1500; Show-Dialogs
  }
  'select' {
    Assert-Project; Assert-Free
    $hit = @([KvItem]::Of($main).Find($TreeItem, $false) | Where-Object { $_.Name.Trim() -eq $Path })
    if ($hit.Count -ne 1) { Stop-Here "$($hit.Count) tree items are called '$Path'. Run 'tree' first, it opens the branches." }
    $hit[0].Select(); "selected '$($hit[0].Name)'"
  }
  'set' {
    Assert-Project
    $value = if ($File) { [IO.File]::ReadAllText((Resolve-Path $File).Path) } else { $Text }
    $ok = [KvWin]::SetText([IntPtr]$Window, $value)
    "set=$ok  characters=$($value.Length)  read back equal=$([KvWin]::Text([IntPtr]$Window) -ceq $value)"
  }
  'combo' {
    Assert-Project; $h = [IntPtr]$Window
    [void][KvWin]::Send($h, 0x14E, $Index, 0)
    [void][KvWin]::Post([KvWin]::GetParent($h), 0x111, [IntPtr]((1 -shl 16) -bor ([KvWin]::GetDlgCtrlID($h) -band 0xFFFF)), $h)
    "selected=$([KvWin]::Send($h, 0x147, 0, 0)) of [$([KvWin]::Combo($h) -join ' | ')]"
  }
  'folder' {
    Assert-Project; $full = (Resolve-Path $File).Path
    "folder sent=$([KvWin]::Folder([IntPtr]$Window, $full))  $full"
  }
  'click' {
    Assert-Project; $h = [IntPtr]$Window; $parent = [KvWin]::GetParent($h)
    if ($How -eq 'auto') { $How = if ([KvWin]::Class($parent) -eq '#32770') { 'command' } else { 'click' } }
    "pressing '$([KvWin]::Text($h))' by $How"
    if ($How -eq 'command') { [void][KvWin]::Post($parent, 0x111, [IntPtr]([KvWin]::GetDlgCtrlID($h) -band 0xFFFF), $h) } else { [void][KvWin]::Post($h, 0xF5, [IntPtr]0, [IntPtr]0) }
    Start-Sleep -Milliseconds 1500; Show-Dialogs
  }
  'selectend' {
    Assert-Project; Assert-Free
    [void][KvWin]::SetForegroundWindow($main); Start-Sleep -Milliseconds 400
    $focus = [KvWin]::Class([KvWin]::Focus($main))
    if ([KvWin]::GetForegroundWindow() -ne $main) { Stop-Here 'Windows did not bring KV STUDIO to the front. Ask the user to click the ladder and press Ctrl+Shift+End there.' }
    if ($focus -match 'tree|edit|combo|list') { Stop-Here "the keyboard focus is in '$focus', not in the ladder." }
    "focus=$focus  keys sent=$([KvWin]::CtrlShiftEnd())"
  }
  default { Stop-Here "unknown command '$Do'." }
}
```
