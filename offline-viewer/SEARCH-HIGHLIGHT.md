# Tô sáng kết quả tìm kiếm

- Tìm không dấu vẫn giữ nguyên chữ gốc. Ví dụ `diem hen` tô sáng “Điểm” và “hẹn” trong nội dung; từ khóa cũng được tô trong tên người gửi và tên hội thoại nếu khớp.
- Tô sáng không chia đôi dấu tổ hợp hoặc emoji và không biến chuỗi có dạng HTML thành thẻ. Xóa từ khóa bỏ tô sáng. Mỗi trường hiển thị tối đa 64 vùng tô; giới hạn không ảnh hưởng số kết quả tìm.
- 23/23 kiểm thử Node. Edge headless đạt 1440×900, 620×540, 360×640; vẫn qua kiểm thử kho mẫu 2.000 tin, khung sai lệch tối đa 0,20 px CSS, không phát sinh yêu cầu mạng ngoài tài nguyên loopback.
- Phạm vi: trình xem ngoại tuyến; không sửa hoặc chạy Capture, không dùng tài khoản thật.
