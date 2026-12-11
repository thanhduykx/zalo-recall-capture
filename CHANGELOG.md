# Các thay đổi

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
