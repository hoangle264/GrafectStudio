# Test thao tác trên app thật (Playwright)

Bộ test này mở `GrafcetStudio.App.exe`, bấm chuột và gõ phím như người dùng, rồi kiểm tra kết quả trên màn hình.
`npm run test:web` chỉ kiểm tra logic, không mở app.

## Chạy

```
npm install            # lần đầu trên máy mới
npm run test:e2e
```

Lệnh này tự build app vào `artifacts/e2e/app`, nên chạy được cả khi app của bạn đang mở. Cửa sổ app sẽ hiện lên rồi tự đóng.

Chạy một phần, hoặc bỏ qua build khi không sửa gì trong `src/`:

```
npm run test:e2e -- -g "import"
$env:E2E_SKIP_BUILD='1'; npm run test:e2e
```

Không chạy cùng lúc với `npm run test:web`: cả hai đều chạy `tsc`, ghi lại các file JS mà bên kia đang đọc.

Khi có test hỏng, mở báo cáo kèm ảnh chụp màn hình:

```
npx playwright show-report artifacts/e2e/report
```

## Dữ liệu của bạn không bị đụng tới

Mỗi test mở app với một thư mục người dùng tạm (`%TEMP%\grafcet-e2e-*`), xóa khi xong. Project, `config.json` và quyền AI
thật không được đọc hay ghi. App trong test vì vậy cũng chưa có đường dẫn Devices.json, template và output.

## Viết thêm kịch bản

Thêm file `tests/e2e/<tên>.spec.js`:

```js
const { test, expect } = require('./app');

test('tên kịch bản', async ({ app }) => {
  const page = app.page;            // trang bên trong app
  await page.locator('#ft-linear-flow').click();
  // ...
  await app.restart();              // đóng rồi mở lại app, dùng app.page mới
});
```

Kịch bản cần sinh code thật thì dùng bộ template nhỏ trong `tests/e2e/hbs` (xem `output-diff.spec.js`): template thật không nằm trong git.

Test cũng tự báo hỏng khi trang phát sinh lỗi JavaScript.

## Chưa làm được

- Hộp thoại của Windows (chọn file Excel, chọn thư mục, lưu code): Playwright chỉ điều khiển được phần trang web bên trong app.
- KV STUDIO, TIA Portal và PLC thật: vẫn phải thử tay.
