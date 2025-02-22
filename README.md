# Zalo Recall Capture — Zalo PC

Ghi lại tin nhắn đã quan sát trong ứng dụng **Zalo PC** và giữ bản gốc khi phát hiện thu hồi. Công cụ có kho tìm kiếm, dashboard cục bộ và overlay trong cửa sổ Zalo. Không sửa file cài đặt Zalo.

![Giao diện minh họa](assets/banner.jpg)

## Bản sửa 1.1.0

- Thêm kết nối **CDP pipe** cho trường hợp Zalo từ chối `remote-debugging-port` và `remote-allow-origins`.
- Tiếp tục dùng ứng dụng Zalo PC và phiên đăng nhập PC hiện có. Không chuyển sang Zalo Web.
- Tự chọn kết nối phù hợp, báo trạng thái kết nối và đếm số bản ghi nhận trong phiên hiện tại.
- Giới hạn thời gian dò cổng, nhận diện cờ bị chặn và dừng đúng khi kết nối thất bại.

**Phạm vi đã kiểm chứng:** Zalo PC **26.10.20** trên Windows, kết nối TCP và pipe, chạy tay và chạy ngầm. Trong kiểm thử pipe thật, một tin thu hồi được đối chiếu theo `msgId` và khớp nội dung gốc đã lưu. Hai bản ghi khác là preview sidebar, không được tính thành hai tin độc lập.

**Zalo 26.11.20: hiện chưa tương thích trên bản đã được người dùng báo lỗi.** Log từ máy đó xác nhận ứng dụng từ chối cả TCP (`remote-debugging-port`, `remote-allow-origins`) và pipe (`remote-debugging-pipe`). Pipe chỉ được kiểm thử thành công trên 26.10.20; không phải bản sửa đã được xác minh cho 26.11.20. Đổi cổng, cài lại npm hoặc thử lại cùng lệnh không xử lý được việc ứng dụng từ chối cờ.

**Bản 1.2.0 bổ sung hướng thử nghiệm có chủ đích:** [tạo một bản sao chương trình chỉ mở pipe](#thử-nghiệm-bản-sao-zalo-pc-khi-cả-tcp-và-pipe-bị-chặn). Công cụ không tự áp dụng cách này khi chạy Auto và không sửa bản cài gốc.

## 1. Cài đặt lần đầu

Yêu cầu:

- Windows 10/11 và Zalo PC đã cài đặt theo đường dẫn mặc định.
- Node.js **22 trở lên**: [tải từ nodejs.org](https://nodejs.org/).
- Git nếu tải bằng `git clone`; tải ZIP trên GitHub thì không cần Git.

Mở PowerShell tại thư mục muốn lưu công cụ:

```powershell
git clone https://github.com/thanhduykx/zalo-recall-capture.git
cd zalo-recall-capture
node --version
npm install
```

Nếu tải ZIP: chọn **Code → Download ZIP**, giải nén toàn bộ, mở PowerShell trong thư mục có `package.json`, rồi chạy `node --version` và `npm install`.

Không cần chạy PowerShell bằng quyền Administrator.

## 2. Khởi chạy trên máy gặp lỗi trong ảnh

Chạy tại thư mục có `start.ps1`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Transport Pipe
```

Script sẽ đóng/mở lại Zalo PC để tạo hai pipe kết nối với agent. **Không truyền hai cờ debug TCP bị từ chối.** Trang xem ở [http://localhost:9333](http://localhost:9333).

Dấu hiệu kết nối thành công trong console:

```text
Zalo PC pipe ready: Zalo/...
CDP up via pipe; ... targets
hook: msg-store-found
```

Sau đó:

1. Đợi Zalo PC đăng nhập xong và mở một cuộc trò chuyện có tin nhắn.
2. Dashboard phải báo đã kết nối và số tin nhận **trong phiên hiện tại** tăng lên.
3. Nhờ tài khoản khác gửi một tin thử vào cuộc trò chuyện đó.
4. Chờ ít nhất 3 giây, rồi thu hồi tin thử từ tài khoản gửi.
5. Kiểm tra tab **Tin thu hồi** và overlay trong cửa sổ Zalo.

Kho có tin cũ hoặc dashboard mở được **không tự chứng minh** agent đang nhận tin mới. Kiểm tra trạng thái và bộ đếm phiên hiện tại.

## 3. Chế độ tự chọn và TCP cũ

Tự chọn, dùng được cho cả script chạy tay và chạy ngầm:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1
```

- `Auto` là mặc định: bản từ 26.11.20 chọn pipe ngay; bản cũ thử TCP và chuyển sang pipe khi TCP thất bại.
- `Pipe`: ép dùng pipe, không mở cổng debug TCP trên Zalo.
- `Tcp`: chỉ thử cách cũ, báo lỗi nếu Zalo từ chối cờ.

Ví dụ kiểm tra TCP và đổi cổng dashboard:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Transport Tcp -CdpPort 9222 -ViewerPort 9335
```

`-CdpPort` chỉ có tác dụng với TCP. Cổng dashboard là 9333 mặc định ở cả hai chế độ.

## Thử nghiệm bản sao Zalo PC khi cả TCP và pipe bị chặn

### Đã tìm thấy gì

Đã tải gói macOS 26.11.20 từ máy chủ Zalo và đọc được `debug-guard.js`, chứa đúng thông báo từ chối trong ảnh lỗi. Guard chặn 11 cờ debug và chỉ mở chế độ debug khi token Ed25519 có chữ ký được tin cậy, đúng máy, đúng phiên bản và còn hạn. Biến `ZPC_DEBUG_UNLOCKED=1` không thay thế việc xác thực token. Token do nhà phát hành cấp là đường mở debug có sẵn; dự án không có khóa ký và không tạo token giả.

Một hướng khác là bản sao chương trình cục bộ. Công cụ mới chỉ xóa mục `remote-debugging-pipe` khỏi danh sách chặn trên bản sao, giữ nguyên các mục khác. Nếu native runtime bật kiểm tra ASAR, công cụ đổi đúng fuse đó **trên EXE của bản sao** để cho phép ASAR đã sửa. Khi đổi EXE, chữ ký số gốc của **bản sao** không còn hợp lệ. Không đổi cookie-encryption fuse và không sửa file trong thư mục cài đặt nguồn.

### Phạm vi kiểm chứng của hướng này

- Đã sửa và kiểm tra cấu trúc ASAR thật của gói macOS 26.11.20: giữ nguyên độ dài/offset và cập nhật hash của file guard.
- Đã chạy guard chính thức 26.11.20 trong một ứng dụng mẫu trên runtime Electron Windows lấy từ bộ cài 26.11.12: bản nguồn từ chối pipe, bản sao mở pipe thành công; file nguồn không đổi.
- Các kiểm tra tự động xác minh chỉ gỡ cấm pipe, không đổi các fuse khác, không ghi đè thư mục đích có sẵn và không sao chép thư mục profile.
- **Chưa chạy toàn bộ Zalo Windows 26.11.20.** Đây là hướng thử nghiệm để kiểm chứng trên chính máy gặp lỗi, không phải kết quả đã xác nhận hỗ trợ đầy đủ phiên bản đó. Runtime mới có thể còn kiểm tra khác.

### Cách thử trên máy đang cài 26.11.20

Tải/cập nhật bản mới của công cụ rồi mở PowerShell trong thư mục có `prepare-runtime-copy.mjs`. Lệnh đầu **chỉ kiểm tra**, chưa ghi gì:

```powershell
$zaloSource = Join-Path $env:LOCALAPPDATA 'Programs\Zalo\Zalo-26.11.20'
node .\prepare-runtime-copy.mjs --source "$zaloSource"
```

Chỉ tiếp tục nếu có `inspectionOnly: true` và `recognizedGuard: true`. Nếu báo không nhận diện được guard/fuse/ASAR thì dừng và gửi thông báo lỗi; công cụ sẽ không đoán vị trí để vá.

Đóng Zalo trước bước sao chép để tránh cập nhật chương trình giữa lúc đang chép. Tạo bản sao vào một thư mục **mới**, nằm ngoài thư mục nguồn. Việc tạo bản sao là lựa chọn riêng qua `--create`:

```powershell
node .\prepare-runtime-copy.mjs --source "$zaloSource" --destination .\data\pc-copy-26.11.20 --create
```

Đợi kết quả có `complete: true`, rồi chạy **EXE của bản sao**:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Transport Pipe -ZaloExe .\data\pc-copy-26.11.20\Zalo.exe
```

Sau đó kiểm tra nhận tin/thu hồi theo phần 2. Nếu vẫn lỗi, giữ lại `data/zalo-pipe.log` và thông báo từ chương trình; không coi bản sao tạo xong là đã kết nối thành công.

Bản sao và manifest `zcap-runtime-copy.json` nằm trong `data/`, được Git ignore. Manifest lưu hash nguồn/đích để đối chiếu; launcher kiểm tra trạng thái hoàn tất và hash EXE/ASAR trước khi mở bản sao. Thư mục đích đã tồn tại sẽ bị từ chối thay vì ghi đè. Bản sao lỗi giữa chừng giữ trạng thái chưa hoàn tất và không được chạy. Chuẩn bị vài trăm MB đến hơn 1 GB dung lượng tùy gói Zalo.

Để quay về bản cài gốc, chạy `stop.ps1` rồi mở shortcut Zalo bình thường. Auto và task tự khởi động vẫn chọn bản cài gốc; không tự chuyển sang bản sao thử nghiệm.

Nguồn phân tích: [gói macOS 26.11.20 từ máy chủ Zalo](https://res-download-pc.zadn.vn/mac/ZaloSetup-universal-26.11.20.dmg), [Electron Fuses](https://www.electronjs.org/docs/latest/tutorial/fuses), [ASAR Integrity](https://www.electronjs.org/docs/latest/tutorial/asar-integrity). Gói macOS chỉ được đọc/phân tích trên máy Windows; không được coi là kiểm thử ứng dụng Windows.

## 4. Cập nhật từ bản cũ

1. Dừng console agent cũ bằng `Ctrl+C`. Nếu bản cũ đang chạy ẩn, dừng đúng tiến trình agent cũ của công cụ trước khi cập nhật.
2. Với bản Git, chạy:

```powershell
git pull --ff-only origin main
npm install
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Transport Pipe
```

Nếu Git báo có file đã sửa: lưu bản sửa riêng trước, không chạy lệnh reset/xóa để ép cập nhật.

Với bản ZIP: giải nén phiên bản mới vào thư mục riêng rồi chạy `npm install`. Nếu muốn giữ lịch sử, sao chép thư mục `data/` của bản cũ sang bản mới khi cả hai agent đã dừng. Không chia sẻ thư mục này vì chứa tin nhắn cá nhân.

Từ bản 1.1.0, launcher nhận diện agent theo đường dẫn script đầy đủ của chính thư mục dự án. Không tắt mọi tiến trình Node.js trên máy.

## 5. Dừng và chạy ngầm

Dừng agent console bằng `Ctrl+C`. Để dừng agent của thư mục này và mở Zalo PC bình thường:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\stop.ps1
```

Chạy pipe ngầm ngay:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\autostart.ps1 -Transport Pipe
```

Cài tự khởi động khi đăng nhập Windows, dùng chế độ Auto:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-autostart.ps1
```

Nếu đã đăng ký task từ thư mục cũ rồi chuyển công cụ sang thư mục mới, chạy lại script cài task tại thư mục mới.

Gỡ tự khởi động:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall-autostart.ps1
```

Gỡ task không tự xóa kho tin nhắn.

## 6. Xử lý lỗi

### `refusing to start, disallowed switch: remote-debugging-port, remote-allow-origins`

Đây là Zalo từ chối cờ khởi động TCP. Đổi cổng, cài lại npm hoặc mở firewall không giải quyết việc từ chối cờ. Dùng lệnh `-Transport Pipe` ở phần 2.

### `CDP_PIPE_BLOCKED`

Ứng dụng cũng từ chối cờ pipe. Trường hợp này đã được báo cáo trên Zalo 26.11.20. Xem phần thử nghiệm bản sao ở trên; chưa có kết quả chạy toàn bộ bản Windows này được xác minh trong dự án.

Để tái hiện và sửa đúng bản này, cần bộ cài tương ứng hoặc bản nén thư mục chương trình `%LOCALAPPDATA%\Programs\Zalo\Zalo-26.11.20` của máy gặp lỗi. Không gửi thư mục `ZaloData`, kho `data/` của công cụ, cookie hay thông tin đăng nhập. Chỉ log lỗi không đủ để xác định cách thay thế cơ chế kết nối bị chặn.

Không tự hạ phiên bản trên dữ liệu đang dùng. Quy trình thử nghiệm chỉ đổi bản sao mới và được chọn riêng qua `--create`; không tự tắt kiểm tra toàn vẹn của bản cài nguồn.

### `CDP pipe timeout: Browser.getVersion` hoặc `Zalo pipe exited`

Zalo chưa chấp nhận kết nối hoặc tiến trình đã đóng. Dừng agent cũ, chờ Zalo đóng hết rồi chạy lại một lần bằng `-Transport Pipe`. Nếu lặp lại, gửi phiên bản Zalo và log khởi động; cần phân tích log trước khi thử tiếp.

### `EADDRINUSE` / dashboard không mở được

Cổng dashboard đang được dùng. Dừng agent cũ hoặc chọn cổng khác:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Transport Pipe -ViewerPort 9335
```

Sau đó mở [http://localhost:9335](http://localhost:9335).

### Đã kết nối nhưng số tin phiên hiện tại vẫn là 0

Mở một cuộc trò chuyện và đợi tin nhắn tải xong. Chỉ các tin đã được hook quan sát mới có bản gốc để đối chiếu. Tin đã thu hồi trước khi bật tool có thể không khôi phục được.

Nếu `msg-store-found` không xuất hiện dù chat đã tải xong, cấu trúc renderer có thể đã đổi. Ghi lại phiên bản Zalo và log để sửa adapter.

### Vị trí log

- Pipe: `data/zalo-pipe.log`.
- Khởi động TCP: `data/zalo-start.stdout.log`, `data/zalo-start.stderr.log`.
- Chạy ngầm: `data/autostart.log`, `data/agent.log`, `data/agent.err.log`.

Log có thể chứa dữ liệu cá nhân. Che nội dung tin nhắn, tên người dùng và mã định danh trước khi chia sẻ.

## 7. Kiểm thử

Kiểm tra tự động, dùng fixture và socket loopback; không gửi tin nhắn thật:

```powershell
npm test
npm run test:startup
npm run test:ports
```

Kiểm tra trực tiếp sau khi đã chạy tool và mở một hội thoại:

```powershell
node .\tests\live-smoke.mjs
```

Kiểm tra live chỉ in trạng thái, phiên bản và số lượng. Với pipe, nó yêu cầu có bản ghi nhận trong phiên hiện tại, không lấy số tin cũ trên đĩa làm bằng chứng. Để xác minh thu hồi thật, làm đầy đủ các bước gửi/thu hồi ở phần 2.

## 8. Dữ liệu và giới hạn

- Tin nhắn và media được lưu trong `data/`, được Git ignore. Agent có thể tải media từ URL trong tin nhắn; dashboard chỉ lắng nghe trên `127.0.0.1`.
- Nội dung đầy đủ đã quan sát được giữ để đối chiếu thu hồi. Preview sidebar chỉ là phần xem trước, có thể bị cắt ngắn; bản ghi sidebar có thể trùng một sự kiện đã bắt theo `msgId`.
- Không bảo đảm khôi phục media đã mất cache hoặc nội dung chưa từng được ghi nhận.
- `npm run clean` xóa kho tin, media và log theo `sanitize.ps1`. Chỉ chạy khi thực sự muốn xóa dữ liệu.
- Các launcher cấu hình transport/đường dẫn cho agent. `npm start` chạy agent trực tiếp và mặc định dùng TCP; không tự khởi động Zalo. Dự án không tự nạp `.env`.
- Công cụ dành cho tài khoản của chính người dùng trên máy đó. Cấu trúc nội bộ và khả năng CDP của Zalo có thể thay đổi theo phiên bản.

## Các file chính

- `start.ps1`: khởi chạy tương tác và tự chọn transport.
- `autostart.ps1`: khởi chạy agent ẩn.
- `cdp-startup.ps1`: kiểm tra khởi động và quản lý agent của thư mục dự án.
- `cdp-pipe.mjs`: CDP qua pipe, định tuyến lệnh và sự kiện theo session.
- `prepare-runtime-copy.mjs`, `runtime-copy.mjs`: kiểm tra và tạo bản sao PC thử nghiệm, chỉ khi chọn `--create`.
- `capture-agent.mjs`: thu thập, lưu kho, tải media và phục vụ dashboard.
- `hook.js`: quan sát kho tin nhắn và hiển thị overlay trong Zalo PC.
- `tests/`: fixture, kiểm tra hồi quy và kiểm tra live.
