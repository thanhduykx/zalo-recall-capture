# Goal: Trình xem Recall ngoại tuyến

**Đích:** trình xem độc lập để mở JSON do người dùng tự tạo hoặc dữ liệu mà họ được phép sử dụng. Giao diện dùng những số đo được xác nhận từ mẫu Zalo PC; tính năng dựa trên dữ liệu cục bộ, không hứa tương thích giao thức Zalo.

| Hạng mục | Điều kiện nghiệm thu | Bằng chứng |
| --- | --- | --- |
| 1. Đối chiếu bố cục | Tại 1440×900, thanh công cụ 70 px, cột hội thoại 344 px tính đến vạch phân cách, thanh tiêu đề 32 px, đầu khung hội thoại 68 px; công bố phép đo và sai khác. | `REFERENCE.md`, bộ kiểm thử trình duyệt |
| 2. Nhập liệu | JSON `recall-offline-v1`, giới hạn 2 MiB và 2.000 dòng, loại bản ghi sai kiểu hoặc trùng ID; dữ liệu trước giữ nguyên nếu đọc lỗi. Không nhập thẳng log hay kho chụp. | Unit parser + ca nhập JSON trong trình duyệt |
| 3. Duyệt dữ liệu | Chọn hội thoại, tìm tiếng Việt không dấu, lọc cờ thu hồi, phân trang theo thời gian; thao tác không làm sai bộ lọc hoặc mở đường dẫn trong nội dung. | Unit query và hành trình trên dữ liệu giả |
| 4. Bàn phím và chiều rộng nhỏ | Điều khiển từ bàn phím, thông báo trạng thái, không tràn khung ở 620×540 và 360×640, có sáng/tối. Đây là nghiệm thu riêng cho bản ngoại tuyến, không phải đo đúng bản gốc ở kích thước nhỏ. | Headless Edge trên Windows |
| 5. Phần chạy độc lập | Node chỉ phục vụ các tệp giao diện được chỉ định, chỉ lắng nghe 127.0.0.1; không gửi nội dung qua mạng, không lưu lại nội dung trên đĩa. | Kiểm thử HTTP + kiểm tra yêu cầu trình duyệt |
| 6. Bàn giao | Hướng dẫn chạy/kiểm thử, kết quả thực tế, ghi rõ các phần không làm hoặc chưa đo. | README ngoại tuyến và kết quả dưới đây |

**Ngoài phạm vi:** chặn lưu lượng, lấy khóa/phiên, sửa client để vượt chặn, đọc tài khoản thật, API nội bộ, tự khôi phục tin đã mất, đóng gói hoặc chạy lại công cụ chụp gốc. Không so sánh 1:1 các nút/hành vi phụ thuộc Zalo thật; không sao chép nội dung hoặc thành phần nhận diện riêng tư từ thư mục tham chiếu.

## Đợt tiếp nối

Xem [FOLLOWUP.md](FOLLOWUP.md) cho luồng nhập, duyệt, đóng kho và [DATE-FILTER.md](DATE-FILTER.md) cho lọc ngày và [PAGING.md](PAGING.md) cho điều hướng kho 2.000 tin; [SEARCH-HIGHLIGHT.md](SEARCH-HIGHLIGHT.md) cho tô sáng kết quả.

## Kết quả nghiệm thu trên Windows (lần đầu)

- Đối chiếu 32 cạnh của 8 vùng khung tại 1440×900: sai số lớn nhất **0,20 px CSS**, dưới ngưỡng 1 px mỗi cạnh. Đầu khung rộng toàn phần là kích thước suy ra từ vùng chính với bảng phụ đóng; không phải phép đối chiếu từng điểm ảnh.
- `npm run offline:test`: **15/15** kiểm thử parser, lọc/phân trang và giới hạn máy chủ cục bộ.
- Headless Edge: kiểm thử 1440×900, 620×540 và 360×640, thao tác bàn phím, chuyển sáng/tối, tìm không dấu, lọc, 31 tin giả lập với phân trang, nhập sai không mất kho đang xem, và chuỗi HTML hiển thị dưới dạng văn bản. Không có yêu cầu trình duyệt sau khi tải các tệp cục bộ, không có WebSocket hay bản ghi trong localStorage/sessionStorage/IndexedDB. Tải lại trang trở về dữ liệu mẫu.
- Dùng `npm run offline:viewer` và mở `http://127.0.0.1:1468/`. Không chạy hay phát hành EXE của công cụ chụp gốc.
