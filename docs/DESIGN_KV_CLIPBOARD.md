# Copy từ GrafcetStudio sang KV STUDIO

Trạng thái: đang tìm hiểu, chưa code tính năng (2026-12-22). Mọi thử nghiệm làm trên **KV STUDIO 11, CPU KV-8000** (mã thiết bị 57).

## Mục tiêu
Copy ladder do GrafcetStudio sinh ra rồi dán thẳng vào KV STUDIO, không phải qua bước "Mnemonics list > Read" file `.mnm`.

## Kết luận nhanh
| Cách | Dán vào đâu | Kết quả | Ghi chú |
|---|---|---|---|
| Chữ mnemonic (CRLF) | Tab **Mnemonic list** | Được | Comment rung, lệnh, toán hạng ra đúng. Không phụ thuộc định dạng nhị phân. |
| Chữ mnemonic | Màn hình ladder | Không được | Màn hình ladder chỉ nhận định dạng riêng của KV STUDIO. |
| Nhị phân `CF_KV_STUDIO_2` | Màn hình ladder | Được (v11) | KV STUDIO nhận dữ liệu do chương trình khác đặt lên clipboard, không có checksum. |
| Nhị phân copy từ v11 | KV STUDIO 12 | Không được | Chưa rõ lý do: số phiên bản hay loại CPU. |

**Đường chắc chắn hiện có:** các nút **Copy** (từng rung), **Copy cả flow**, **Copy file** ở bước Result của Generate Code ([modal.ts](../src/web/ts/codegen/modal.ts)) đã chép mnemonic xuống dòng CRLF. Chỉ cần dán vào tab Mnemonic list. Cái này mới suy ra từ code, chưa thử trong app thật.

Chưa kiểm tra:
- Dán chữ vào KV STUDIO 12.
- **Copy file** có chép cả `DEVICE:57`, `;MODULE:`, `END`, `ENDH`; chưa biết dán các dòng này vào Mnemonic list có lỗi không.

## Quyết định
- Chưa code tính năng dán vào ladder (định dạng nhị phân). Ghi lại phần đã giải mã để làm sau.
- Mất **comment thiết bị** khi dán là chấp nhận được. Comment cuối dòng (`LD MR2206 ; Start button`) dán vào Mnemonic list không xuất hiện trong dữ liệu copy ra từ ladder.
- Nếu làm bản nhị phân: chỉ hỗ trợ các lệnh đã giải mã; gặp lệnh lạ thì báo rung đó không copy được, không đoán.

## Sửa kèm: KV-8000 không nhận `DMOV`
Khi dán thử, KV STUDIO từ chối `DMOV #100000 DM104`, phải viết `MOV.D`. KV-8000 ghi kiểu dữ liệu bằng hậu tố sau lệnh. Đã sửa `DeviceValueFormat.MoveInstruction` ([DeviceOutputGroup.cs](../src/GrafcetStudio.App/CodeGen/Runtime/Models/DeviceOutputGroup.cs)):

| DataType | Lệnh |
|---|---|
| UDINT, DWORD, D, DW, 32 | `MOV.D` |
| DINT | `MOV.L` |
| REAL | `MOV.F` |
| còn lại (INT…) | `MOV` |

Mới thử thật `MOV.D`; `MOV.L` và `MOV.F` theo tài liệu KV, chưa dán thử.

## Cách lấy mẫu để giải mã
1. Viết một đoạn mnemonic thử, mỗi rung đổi một thứ, mỗi rung dùng thiết bị khác nhau, đặt comment rung làm nhãn.
2. Đặt đoạn đó lên clipboard dưới dạng chữ. Người dùng dán vào tab Mnemonic list (project trống).
3. Người dùng chọn các rung trong màn hình ladder, Ctrl+C.
4. Đọc định dạng `CF_KV_STUDIO_2` từ clipboard (PowerShell: `[System.Windows.Forms.Clipboard]::GetDataObject().GetData("CF_KV_STUDIO_2")` trả về `MemoryStream`) rồi so từng byte với đoạn mnemonic đã biết.

Đặt dữ liệu nhị phân lên clipboard (đã thử, KV STUDIO 11 nhận):
```powershell
Add-Type -AssemblyName System.Windows.Forms
$d = New-Object System.Windows.Forms.DataObject
$d.SetData("CF_KV_STUDIO_2", (New-Object IO.MemoryStream(,$bytes)))
[System.Windows.Forms.Clipboard]::SetDataObject($d, $true)
```

Các mẫu nhị phân đã copy không được giữ lại. Muốn có lại thì dán đoạn thử ở phụ lục A và copy như trên.

## Định dạng `CF_KV_STUDIO_2` (KV STUDIO 11)
Số nguyên little-endian; chữ UTF-16 LE.

### Đầu dữ liệu
| Offset | Ý nghĩa |
|---|---|
| 0 | `0x3AE` = offset của khối MODULE (942) |
| 12 | Tổng độ dài dữ liệu |
| 28 | Mã CPU (57 = KV-8000), cùng mã với dòng `DEVICE:57` của file `.mnm` |
| 44 | Chưa rõ (`0x10B70` ở mẫu 3 hàng, `0x20CCE` ở mẫu 50 hàng). Giữ nguyên khi sửa vẫn dán được. |
| 48 | `0x409` (LCID en-US) |
| 56 | Chưa rõ (0 ở mẫu đầu, 4 ở mẫu có 4 lệnh MOV) |
| 92 | Độ dài khối MODULE |
| 100 | Độ dài khối COMMENT đầu tiên |
| 148 | Đường dẫn project nguồn (UTF-16) |

### Khối MODULE
`"MODULE\0"`, +12 độ dài khối, +18 tổng byte các hàng (= số hàng × 402), +22 số hàng. Hàng đầu tiên bắt đầu ở offset 1000 của dữ liệu.

### Hàng (402 byte)
| Byte | Nội dung |
|---|---|
| 0–3 | `0x192` (402) |
| 4–13 | Đầu hàng: byte 4 = 1 nếu là hàng comment rung; byte 8–9 = mặt nạ đường dọc, bit c = có đường dọc bên phải cột c nối xuống hàng dưới |
| 14–393 | 10 ô × 38 byte |
| 394–401 | Đuôi: `ED 03 00…` hàng thường, `A5 00…` hàng comment |

- Cuộn dây luôn nằm ở cột 10 (ô cuối); giữa tiếp điểm cuối và cuộn dây là các ô đường ngang.
- Không lưu LD/AND/OR, ANL hay MPS/MRD/MPP: KV STUDIO suy ra từ vị trí ô và các đường dọc.
  - Tiếp điểm nối tiếp = các ô liền nhau trên một hàng.
  - Nhánh OR = hàng dưới, bit đường dọc của cột 0 bật ở hàng trên.
  - Hai khối OR nối tiếp (ANL) = bit cột 0 và cột 1 cùng bật (mặt nạ `03`).
  - MPS/MRD/MPP và nhiều cuộn song song = hàng dưới có ô cột 0 trống, đường dọc bên phải cột 0.
- Rung kết thúc ở hàng không có đường dọc nối xuống.

### Ô (38 byte)
`kind` (4 byte) + 3 toán hạng × 10 byte + 4 byte 0.

| kind | Phần tử |
|---|---|
| `0xFFFE` | Ô trống |
| `0xFF` | Đường ngang |
| `0x00` | Tiếp điểm thường mở (LD / AND / OR) |
| `0x01` | Tiếp điểm thường đóng (LDB / ANB / ORB) |
| `0x06` | Sườn lên (LDP / ANP / ORP) |
| `0x07` | Sườn xuống (LDF / ANF / ORF) |
| `0x12` | So sánh `=` (LD= / AND= …) |
| `0x14` | So sánh `>` |
| `0x24` | OUT |
| `0x26` | SET |
| `0x27` | RES |
| `0x34` | TMR (toán hạng 1 = số timer dạng hằng, toán hạng 2 = giá trị đặt) |
| `0x10005B` + `0x30005B` | MOV, chiếm 2 ô liền nhau (ô sau có bit `0x20`); `0x12005B`/`0x32005B` = MOV.D |

Toán hạng 10 byte: loại (2 byte) + giá trị (4 byte) + 4 byte 0. Toán hạng trống = `3F 00` + 8 byte 0.

| Loại | Thiết bị | Giá trị |
|---|---|---|
| `0x00` | R | kênh×16 + bit (R1000 → 160) |
| `0x01` | CR | kênh×16 + bit (CR2002 → 322) |
| `0x02` | T | số timer |
| `0x03` | C | số counter |
| `0x06` | DM | số DM |
| `0x11` | MR | kênh×16 + bit (MR1000 → 160) |
| `0x12` | LR | kênh×16 + bit |
| `0x1B` | B | số hex (B10 → 16) |
| `0x0B` | Hằng `#` 16 bit | giá trị |
| `0x0C` | Hằng `$` hex 16 bit | giá trị |
| `0x0D` | Hằng `#` 32 bit | giá trị (TMR, MOV.D) |

### Sau các hàng
1. **Mục `0x08` – comment rung** (chỉ có khi có comment): `08 00`, độ dài (4), số comment (4), rồi mỗi comment: độ dài mục (4), chỉ số hàng (4), 4 byte 0, chữ UTF-16 kết thúc bằng NUL.
2. **Mục `0x1B` – bảng theo hàng**: `1B 00`, độ dài (= số hàng × 24), số hàng (4), 32 byte 0, rồi mỗi hàng 24 byte `18 00 00 00 FF FF FF FF` + 16 byte 0.
3. **8 khối `"COMMENT\0"`** ("Comment 1" … "Comment 8", có lẽ là 8 bộ comment của KV STUDIO). Khối 1 chứa comment thiết bị: nhóm theo loại thiết bị (mã nhóm `0xA5` = MR, `0xA9` = CR; khác mã loại ở toán hạng), mỗi mục 76 byte: `4C 00 00 00`, chỉ số bit, chữ UTF-16.
4. **`"LABEL\0"`** ở cuối.

## Còn chưa biết
- Vì sao dữ liệu v11 không dán được vào v12: cần mẫu cùng ladder copy từ v12 (cùng CPU KV-8000) để so phần đầu.
- Ý nghĩa offset 44 và 56 ở đầu dữ liệu.
- Lệnh chưa có mẫu: so sánh `<`, `<>`, `>=`, `<=`; counter; lệnh hơn 3 toán hạng; FB / gọi chương trình con; MEP/MEF/INV; `@MR`, chỉ số bit trong word (`DM100.5`); hằng âm, số thực.
- Rung dài hơn 10 ô (xuống dòng thế nào).
- Rung có cả nhánh OR lẫn khối nhiều hàng phức tạp hơn.

## Phụ lục A: đoạn mnemonic thử (đã dán được, KV STUDIO 11)
Kết quả copy ra ladder: 21 rung, 50 hàng (29 hàng lệnh + 21 hàng comment).
```
LD MR2000
OUT MR3000
;R02 NC contact
LDB MR2001
OUT MR3001
;R03 rising edge
LDP MR2002
OUT MR3002
;R04 falling edge
LDF MR2003
OUT MR3003
;R05 AND variants
LD MR2004
AND MR2005
ANB MR2006
ANP MR2007
ANF MR2008
OUT MR3004
;R06 OR variants
LD MR2100
OR MR2101
ORB MR2102
ORP MR2103
ORF MR2104
OUT MR3005
;R07 SET
LD MR2105
SET MR3006
;R08 RES
LD MR2106
RES MR3006
;R09 device types
LD R1000
AND LR1000
AND B10
AND T10
AND C10
AND CR2002
OUT LR2000
;R10 timer const
LD MR2107
TMR T20 #50
;R11 timer DM
LD MR2108
TMR T21 DM200
;R12 MOV const
LD MR2109
MOV #10 DM100
;R13 MOV hex
LD MR2110
MOV $FF DM101
;R14 MOV DM to DM
LD MR2111
MOV DM102 DM103
;R15 DMOV
LD MR2112
MOV.D #100000 DM104
;R16 compare
LD= DM110 #5
AND> DM111 #3
OUT MR3007
;R17 block ANL
LD MR2113
OR MR2114
LD MR2115
OR MR2200
ANL
OUT MR3008
;R18 MPS MRD MPP
LD MR2201
MPS
AND MR2202
OUT MR3009
MRD
AND MR2203
OUT MR3010
MPP
AND MR2204
OUT MR3011
;R19 two outputs
LD MR2205
OUT MR3012
OUT MR3013
;R20 device comments
LD MR2206                ; Start button
OUT MR3014               ; Nút khởi động
;R21 two-line comment line 1
;R21 two-line comment line 2
LD MR2207
OUT MR3015
```

## Phụ lục B: script đọc các hàng
Đọc file nhị phân đã lưu từ clipboard, in mỗi hàng: đầu hàng, các ô (`.` trống, `-` đường ngang, `[kind|toán hạng|4 byte cuối]`), đuôi hàng.
```python
import sys, struct
b = open(sys.argv[1], 'rb').read()
end = b.find(b'COMMENT\x00')
r, s = 0, 1000
while s + 402 <= end and struct.unpack_from('<I', b, s)[0] == 0x192:
    row = b[s:s + 402]
    cells = []
    for c in range(10):
        e = row[14 + c * 38:14 + c * 38 + 38]
        kind = struct.unpack_from('<I', e, 0)[0]
        if kind == 0xFFFE: cells.append('.'); continue
        if kind == 0xFF: cells.append('-'); continue
        ops = [e[4 + k * 10:14 + k * 10].hex() for k in range(3)
               if not (e[4 + k * 10] == 0x3F and not any(e[5 + k * 10:14 + k * 10]))]
        cells.append(f"[{kind:x}|{'/'.join(ops)}|{e[34:38].hex()}]")
    print(f"{r:2d} {row[4:14].hex(' ')} :: {' '.join(cells)}  T={row[394:].hex()}")
    r, s = r + 1, s + 402
```
