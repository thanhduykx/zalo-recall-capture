# Đợt lọc ngày và kiểm tra kho lớn

- [x] Lọc từ ngày/đến ngày theo ngày hiển thị ở Việt Nam, hai đầu đều được tính; không đổi kết quả nếu nhập khoảng ngược.
- [x] Giữ bộ lọc hội thoại, từ khóa, kiểu tin và thứ tự; đổi khoảng hợp lệ quay về trang đầu; Đặt lại xóa khoảng ngày.
- [x] Lập chỉ mục trong bộ nhớ theo kho đang mở; kiểm tra tìm kiếm và trang cuối với 2.000 tin giả lập.
- [x] Kiểm tra Edge chạy nền ở ba kích thước, không gửi dữ liệu ra mạng, không chạy Capture.

## Kết quả

- Windows Node 24.8: 20/20. Ca thử biên 23:59:59.999 và 00:00 theo giờ Việt Nam, hai đầu khoảng và đổi kho; trình duyệt giả lập múi giờ Los Angeles không làm thay đổi kết quả.
- Edge headless: đạt tại 1440×900, 620×540, 360×640. Kho giả lập 2.000 tin có đúng 67 trang; trang cuối còn 20 tin và tìm không dấu trả đúng về trang 1.
- 32 cạnh khung giao diện ở 1440×900: sai lệch lớn nhất 0,20 px CSS. Không có yêu cầu mạng ngoài tài nguyên loopback được phép. Không mở ứng dụng gốc, không thử tài khoản thật.
