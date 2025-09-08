# Đối chiếu bố cục trình xem ngoại tuyến

**Mốc kiểm tra: 1440 × 900 px CSS, mức thu phóng 100%.** Mục tiêu 1:1 chỉ áp dụng cho các cạnh của khung chung trong bảng dưới. Đây là thông số đích, không phải kết quả kiểm thử hay tuyên bố hai ứng dụng giống hệt nhau.

## Nguồn và cách đo

Đối chiếu ba trạng thái trong `zalo-ui-dump/dump`: `00-messages-list` (danh sách), `01-chat-open` (mở hội thoại) và `08-messages-search` (tìm kiếm). Dùng kích thước khung nhìn trong `info.json`, các hình chữ nhật bố cục trong `snapshot.json` và vị trí vùng cuộn trong `scrollables.json`. Chỉ đối chiếu nhãn giao diện cố định.

Khung bố cục là 1800 × 1125, còn khung nhìn là 1440 × 900. Chia cả bốn số của mỗi hình chữ nhật bố cục cho **1,25**; tọa độ vùng cuộn đã ở đơn vị CSS nên không chia lần nữa. Ví dụ: cạnh trái vùng chính là 518,5 / 1,25 = 414,8. Tọa độ (0, 0) ở góc trên trái. Dấu chấm trong bảng là dấu thập phân.

## Tiêu chí đối chiếu khung chung

Nạp dữ liệu mẫu, để vùng cuộn ở đầu và không mở bảng phụ. So sánh từng cạnh trái, trên, phải, dưới theo `getBoundingClientRect()` với sai số tối đa **1 px CSS mỗi cạnh**. Kích thước dưới đây tính cả viền; nếu viền nằm trên phần tử cha, đo cả hộp bố cục. Không dùng độ rộng nội dung cuộn làm độ rộng cột.

| Vùng trình xem | x | y | Rộng | Cao | Căn cứ |
| --- | ---: | ---: | ---: | ---: | --- |
| Thanh công cụ `.rail` | 0 | 0 | 70 | 900 | 00, 01, 08 |
| Thanh tiêu đề `.titlebar` | 70 | 0 | 1370 | 32 | 00, 01, 08 |
| Cột danh sách `.sidebar` | 70 | 32 | 344 | 868 | 00, 01, 08 |
| Vùng tìm kiếm `.search` | 70 | 32 | 344 | 64 | 00, 01, 08 |
| Hàng bộ lọc `.filters` | 70 | 96 | 344 | 32 | 00, 01, 08 |
| Khung danh sách `#conversations` | 70 | 128 | 344 | 772 | 00, 01, 08 |
| Vùng chính `.workspace` | 414.8 | 32 | 1025.2 | 868 | 00, không tách cột phải |
| Đầu vùng chính `.workspace-header` | 414.8 | 32 | 1025.2 | 68 | Chiều cao theo 01, chiều rộng theo 00 |

Ranh giới giữa cột danh sách và vùng chính rộng 0,8 px, có thể làm tròn thành 1 px. **70** là chiều rộng thanh công cụ; **78** là tọa độ x của thẻ bên trong danh sách, không phải chiều rộng thanh công cụ. Chiều cao 68 của đầu vùng chính đặt cạnh tiếp theo ở y = 100. Không có trạng thái nguồn nào xác nhận riêng tổ hợp đầu trang và nút nhập tệp của trình xem.

## Chi tiết tham khảo, không tính vào khung chung

- **Thanh công cụ:** khối trên cùng 40 × 40 tại (15, 44). Các vị trí nút cách nhau 56 px theo chiều dọc. Nút đầu tiên 54 × 48 tại (8, 106).
- **Danh sách:** ở trạng thái 00 và 01, ô “Tìm kiếm” 240 × 32 tại (86, 48). Hai nút kế bên 32 × 32 tại x = 330 và 366, y = 48. Hàng dưới có “Ưu tiên”, “Khác”, “Phân loại”. Vị trí đầu danh sách cao 72; các hàng kế tiếp cao 78, bắt đầu tại y = 200, 278, 356. Thẻ bên trong 328 × 70, lùi vào 8 px hai bên và 4 px trên dưới. Ảnh đại diện 48 × 48 tại x = 86, cách đỉnh hàng 15 px.
- **Hội thoại mở:** ở trạng thái 01, phần giữa rộng 681,2 và bảng “Thông tin nhóm” rộng 344 bắt đầu ở x = 1096. Tổng hai phần bằng 1025,2. Hai đầu cột cùng cao 68. Khối ảnh đầu hội thoại 48 × 48 tại (430,8; 42); các nút bên phải 32 × 32, cách nhau 4 px.
- **Tìm kiếm:** ở trạng thái 08, nút “Đóng” bắt đầu ở (330, 48). Các nhãn tìm kiếm gồm “Tất cả”, “Liên hệ”, “Tin nhắn”, “File”. Không suy ra hành vi tìm kiếm hay kết quả từ vị trí nhãn.

## Giới hạn kiểm chứng

Trình xem dùng dữ liệu mẫu hoặc tệp do người dùng chọn. Bộ lọc tin đã thu hồi, nút chọn tệp, thông báo trạng thái và phân trang là chức năng riêng. Không dùng nội dung hội thoại, ảnh chụp, biểu tượng hay dữ liệu tài khoản gốc để tái dựng màn hình. Không có đối chiếu giao thức hoặc hành vi dịch vụ.

Không dùng bảng trên để chứng nhận màu, phông chữ, điểm ngắt responsive, bố cục tối hoặc độ trùng khớp từng điểm ảnh. Mục `11-responsive` không có phép đo bố cục dạng số tương ứng. Ở kích thước khác, kiểm tra khả năng dùng trình xem độc lập: không tràn ngang toàn trang, truy cập được bộ lọc và phân trang, đọc được nội dung dài.
