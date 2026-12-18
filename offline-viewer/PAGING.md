# Duyệt kho lớn

- [x] Chọn trực tiếp một trang bất kỳ, dùng được bằng bàn phím.
- [x] Nút trước/sau đồng bộ với mục đang chọn; bộ lọc mới đưa về trang 1.
- [x] Giữ kết quả lọc đã sắp xếp trong bộ nhớ khi chỉ đổi trang. Đổi điều kiện hoặc thay kho phải dùng kết quả mới.
- [x] Kiểm tra với 2.000 tin mẫu ở Windows và ghi kết quả. Không mở Capture hoặc dùng tài khoản thật.

## Kết quả trên Windows

- 21/21 kiểm thử Node. Kiểm tra kết quả phân trang lặp lại và thay bộ lọc không trả nhầm dữ liệu trước đó.
- Edge headless đạt 1440×900, 620×540 và 360×640. Kho mẫu 2.000 tin: chọn thẳng trang 34, dùng End sang trang 67 có 20 tin, Home về trang 1. Tìm kiếm ở trang 67 quay về trang 1.
- 32 cạnh bố cục ở 1440×900 giữ sai lệch tối đa 0,20 px CSS. Không mở cửa sổ Edge trên desktop, không chạy Capture, không sử dụng dữ liệu thật và không gửi dữ liệu qua mạng.
