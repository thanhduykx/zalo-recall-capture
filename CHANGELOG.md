# Các thay đổi

## Chưa phát hành

- Chế độ bóng (Ghost) trong Cài đặt: ẩn đã xem, ẩn đang nhập và ẩn hoạt động (thử nghiệm). Hook trong Zalo trả lời thành công giả lập cho các yêu cầu `seen`/`typing` và bỏ `PING_ACTIVE`; cài đặt lưu ở `data/ghost-settings.json`, bộ đếm hiện trong Cài đặt/Chẩn đoán, huy hiệu 👻 cạnh trạng thái kết nối và luồng `ghost` hiện ở tab Hoạt động. Chỉ áp dụng khi kết nối Zalo PC qua hook (`tcp`/`pipe`).
- Thêm **Trì hoãn báo “Đã xem”** (0–3600 giây): `hook.js` giữ lại POST đã xem gốc và phát lại sau N giây (hoặc khi đóng trang; `window.__zcapFlushDelayedSeen()` để gửi ngay), kèm luồng `ghost/seen-replay`.
- Tăng cửa sổ ghi nhớ bản gốc từ 120 lên 300 tin gần nhất mỗi hội thoại: tin cũ đã nạp (ví dụ khi cuộn lên) cũng được lưu bản gốc và phát hiện thu hồi qua thay đổi chữ ký rẻ, trong khi chỉ 120 tin đuôi được băm nội dung mỗi lần cập nhật kho.
- Tên người tương tác cảm xúc/tên nhóm: `cdp-messages`/`mitm_wire.py` lấy `dName` (hoặc `displayName`/`fromD`) của reaction và tên thành viên trong control; `nameByUid` được lưu ở `data/names.jsonl`; tooltip phản ứng không còn UID dài (rơi về `Người dùng #xxxx` khi chưa biết tên) và tiêu đề phản ứng dùng tên nhóm/người gửi.
- Ảnh & media: ghép tệp cache Zalo (`sticker/<catId>/<id>/…`, tên tệp băm) với tin nhắn đã lưu để hiện đúng hội thoại/người gửi thay vì “Chưa rõ chat”; đánh dấu `matched` và đổi nhãn “Cache Zalo · Đã ghép tin nhắn”.
- Lấp bản gốc thiếu: khi thu hồi đến mà kho chưa có tin, agent tra ngược chỉ mục FTS cục bộ của Zalo theo `msgId` (`readZaloMessageHistory` nhận `msgId`) và khôi phục nội dung (nguồn `zalo-fts`), ghi lại `recalls.jsonl`.
- Chống lỗi phiên bản sau này: `runtime-copy` vá được `debug-guard` kể cả khi Zalo đổi tên mảng/hàm hoặc di chuyển tệp guard; SQLCipher thử `cipher_compatibility=4` và tự tìm binding `sqlite3` mới nếu layout đổi; hook quét lại kho định kỳ + chờ store tới 10 phút; nhận thêm các mẫu thu hồi mới (“rút lại”, “removed”); pipe tự hồi phục khi Zalo tắt/crash; ghost chặn thêm seen/typing các phiên bản `vN` và có lớp dự phòng CDP `Fetch` (chặn cả request từ worker).
- Sửa bản OfficialOnly: Zalo PC 26.12.20 có `debug-guard.js` từ chối `--remote-debugging-pipe` trên bản cài chính thức (chỉ mở khi có `zdbg-token` ký bằng khóa riêng của Zalo). Launcher giờ tự tạo bản sao runtime đã vá debug-guard + tắt integrity fuse (`zalo-runtime/copy-*`), dừng Zalo đang chạy rồi kết nối pipe với đủ hook/ghost/lịch sử như bản Desktop; bản cài gốc không bị sửa.
- `ghost.mjs`: đọc/kiểm tra cài đặt, chỉ nhận trường boolean đã biết. Sửa `packaging/build.ps1` để bản OfficialOnly vẫn đóng gói tệp mới.

## 1.5.0 — 11/12/2026

- Thêm bản EXE Windows x64 kèm Node.js, tự tìm bản Zalo mới nhất và tạo shortcut Desktop.
- Lịch sử tin nhắn tự lấy phiên đăng nhập từ Zalo PC; bỏ yêu cầu dán khóa, đọc lại phiên khi đổi tài khoản và tự thử lại khi chưa sẵn sàng.
- Chỉ chọn chỉ mục đúng tài khoản; không lấy ngẫu nhiên cơ sở dữ liệu của tài khoản khác.
- Đợi SQLite đóng trước khi dọn bản sao chỉ mục tạm trên Windows.
- Sửa tràn ngang thanh điều hướng trên màn hình 320px; điều hướng nhỏ có thể cuộn ngang.
- Nút cập nhật của bản EXE mở trang tải chính thức, không yêu cầu Git.
- Khóa phiên bản thư viện bằng lockfile, build dùng danh sách tệp cho phép và kiểm tra SHA-256 của Node.js chính thức.
- Viết lại tài liệu cài đặt, nâng cấp, sao lưu, giới hạn và quy trình build/kiểm chứng.

## 1.4.0

- Phân trang kho tin/thu hồi; ghi nhớ từ khóa, bộ lọc và vị trí xem.
- Sao lưu/khôi phục bổ sung, giới hạn cache và thử tải lại tệp.
- Ghi bản ghi theo hàng đợi, tiếp tục đọc khi gặp dòng JSONL hỏng.
- Cập nhật bản Git bằng fast-forward và giữ dữ liệu cục bộ.

Các bản cũ và thay đổi chi tiết có thể xem trong lịch sử Git. Kiểm tra bản phát hành tương ứng để biết file tải và checksum.
