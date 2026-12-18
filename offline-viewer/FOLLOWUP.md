# Checklist tiếp nối · 13/12/2026

| Hạng mục | Tiêu chí trước khi hoàn tất |
| --- | --- |
| Nhập và nhận diện kho | Xác thực UTF-8, giữ kho cũ nếu nhập lỗi, cho biết tên tệp đang xem; kho rỗng khác với bộ lọc không có kết quả. |
| Duyệt và về mặc định | Chọn cũ nhất/mới nhất; đổi thứ tự quay về trang đầu, giữ các bộ lọc khác; có cách xóa toàn bộ bộ lọc. |
| Dọn phiên xem | “Đóng kho” bỏ dữ liệu đang mở khỏi bộ nhớ ứng dụng, không xóa tệp nguồn, hủy hiệu lực lần đọc đang chờ; dữ liệu mẫu vẫn mở lại được. |
| Kiểm thử và bàn giao | Kiểm tra bàn phím, phân trang, bố cục ba kích thước, thông báo và phạm vi mạng như trước. Cập nhật README và kết quả. |

Chỉ thực hiện trong offline-viewer. Không chạy Capture, không dùng dữ liệu tài khoản thật, không đọc log gốc và không mở cửa sổ ứng dụng trên desktop.

## Kết quả trên Windows

- **17/17** kiểm thử Node đạt; thêm kiểm tra thứ tự cũ nhất theo trang, UTF-8 không hợp lệ, BOM và giới hạn byte của tệp.
- **3/3** kích thước Edge headless đạt: 1440×900, 620×540, 360×640. Luồng gồm kho rỗng, nhập lỗi giữ kho, sắp xếp, đặt lại, điều hướng bàn phím và kết quả đến muộn không mở lại kho vừa đóng.
- **32 cạnh bố cục** ở 1440×900 tiếp tục đạt ngưỡng 1 px, sai lệch tối đa 0,20 px CSS. Đây là phép đo khung hình đã có trong Goal, không phải so sánh toàn bộ ứng dụng.
- Kiểm thử chỉ dùng tệp hư cấu; không có yêu cầu trình duyệt sau khi tải các tài nguyên từ máy chủ loopback và không có lưu trữ trình duyệt.
