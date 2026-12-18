# Recall · Trình xem ngoại tuyến

Dùng trình xem này để thử tìm kiếm và lọc trên 12 tin nhắn hư cấu hoặc trên tệp JSON bạn tự tạo. Nhãn **Đã thu hồi** chỉ phản ánh trường `recalled` trong dữ liệu. Trình xem không kết nối Zalo, không lấy tin nhắn từ tài khoản và không khôi phục nội dung bị xóa.

Xem [mục tiêu và tiêu chí nghiệm thu](GOAL.md), [đối chiếu bố cục](REFERENCE.md) và [checklist tiếp nối](FOLLOWUP.md) để biết phần nào đã có số đo tham chiếu và phần nào dành riêng cho bản ngoại tuyến.

## Mở trên Windows

Trong PowerShell, từ thư mục `zalo-recall-capture`, chạy bằng Node.js (đã thử với Node 24):

```powershell
node offline-viewer/serve.mjs
```

Mở <http://127.0.0.1:1468/> trong trình duyệt. Giữ cửa sổ PowerShell đó khi xem, nhấn `Ctrl+C` để dừng máy chủ. Không cần cài gói, biên dịch hay mở ứng dụng gốc.

Máy chủ chỉ phục vụ các tệp giao diện trên máy này. Khi bạn chọn tệp, trình duyệt đọc dữ liệu vào bộ nhớ của trang, không tải lên máy chủ và không ghi lại vào tệp. Chọn **Đóng kho** để bỏ dữ liệu đã nhập khỏi trình xem. **Dữ liệu mẫu** hoặc tải lại trang cũng bỏ kho đang xem và mở lại mẫu. Tệp gốc trên đĩa vẫn còn nguyên.

## Thử với tệp tự tạo

Lưu ví dụ dưới đây thành `thu.json` với mã hóa UTF-8, rồi dùng **Mở tệp JSON**. Bạn sẽ thấy một tin của Mây lúc 10:00 ngày 12/06/2026 theo giờ Việt Nam.

```json
{
  "format": "recall-offline-v1",
  "messages": [
    {
      "id": "thu-01",
      "conversation": "Buổi vẽ",
      "author": "Mây",
      "text": "Nhớ mang theo cọ nhé!",
      "timestamp": "2026-06-12T03:00:00.000Z",
      "recalled": false
    }
  ]
}
```

- Tệp phải là UTF-8, có thể có hoặc không có BOM. Tệp lỗi không thay thế kho đang mở.
- Tối đa **2 MiB** (2.097.152 byte) và **2.000 tin**. Giữ đúng các trường như ví dụ, không thêm, bớt hoặc lặp khóa.
- `id`, `conversation`, `author`, `text` là chuỗi không được để trống. Mỗi `id` chỉ dùng một lần trong tệp.
- `timestamp` là thời điểm UTC dạng `YYYY-MM-DDTHH:mm:ssZ`; phần giây lẻ nếu có gồm 1 đến 3 chữ số sau dấu chấm. Màn hình hiển thị giờ Việt Nam.
- `recalled` là `true` hoặc `false`, không có dấu nháy. Chỉ dùng dữ liệu bạn có quyền xem.

## Kiểm tra từng thao tác

| Thao tác | Kết quả cần thấy |
| --- | --- |
| Chọn **Dữ liệu mẫu** | 3 cuộc trò chuyện, tổng 12 tin. Tin mới nhất về màu nước và giấy vẽ đứng đầu. |
| Gõ từ khóa không dấu | Các đoạn khớp được tô sáng trong nội dung, tên người gửi hoặc tên hội thoại nhưng vẫn giữ dấu gốc. |
| Đổi **Loại tin** thành **Đã thu hồi**, rồi chọn **Nhóm mô phỏng** | Từ 3 tin còn 1 tin, nội dung hẹn ở cổng phía đông. |
| Chuyển sang **Tất cả**, vẫn trong nhóm, gõ `cong` vào **Tìm trong kho** | Có 2 tin về cổng, tin sửa thành cổng phía tây đứng trước. |
| Chọn **Tất cả hội thoại**, thay từ khóa bằng `cam tu cau` | Chỉ còn 1 tin trong **Góc đọc sách**. Thay bằng `zzz123` để thử trạng thái không có kết quả. |
| Xóa từ khóa và chọn **Bạn mẫu** | Chuỗi `<b>Ngày hội</b> & bạn bè` hiện nguyên văn, không in đậm do thẻ. Tin về hai bản thiệp có xuống dòng. |
| Mở `thu.json`, sau đó thử một bản sao đổi `false` thành `"false"` | Tệp thứ hai báo lỗi. Tin đã mở từ tệp đầu vẫn còn. Tải lại trang để quay về dữ liệu mẫu. |
| Mở tệp thử có 31 tin với các `id` khác nhau, nhấn **Trang sau** rồi **Trang trước** | Trang 1 có 30 tin, trang 2 có 1 tin. Không thể đi quá trang đầu hoặc trang cuối. |
| Đổi **Thứ tự tin nhắn** sang **Cũ nhất** khi đang ở trang sau | Quay về trang 1 với tin cũ nhất của bộ lọc hiện tại đứng đầu. **Đặt lại** xóa từ khóa và bộ lọc, quay về thứ tự mới nhất. |
| Dùng **Chọn trang** ở chân danh sách | Đi thẳng tới trang cần xem. Khi ô chọn đang được chọn bằng bàn phím, nhấn **Home** để về đầu, **End** để tới cuối. Đổi bộ lọc quay về trang 1. |
| Mở **Lọc ngày**, chọn **Từ ngày** và **Đến ngày** | Lọc theo giờ Việt Nam, gồm cả hai đầu. Có thể để trống một đầu; nếu nhập ngược, giữ kết quả của khoảng hợp lệ trước đó. **Đặt lại** cũng xóa ngày. |
| Nhập tệp hợp lệ rồi chọn **Đóng kho** | Dữ liệu biến mất khỏi trình xem, tệp gốc không thay đổi; có thể mở tệp hoặc mẫu lại. Tệp hợp lệ có mảng rỗng hiển thị “Kho này chưa có tin nhắn”. |
| Dùng `Tab`, `Shift+Tab`, phím mũi tên trong danh sách chọn và `Enter` trên nút | Có thể chọn hội thoại, lọc tin và đổi **Tối** / **Sáng** bằng bàn phím. |
| Kiểm tra ở 1440 × 900 và 620 × 540, trong cả hai chế độ màu | Vẫn đọc được nội dung, dùng được bộ lọc, điều hướng và nút mở tệp. |

## Kiểm thử tự động

Từ thư mục `zalo-recall-capture`, kiểm tra nhập tệp, truy vấn và máy chủ cục bộ:

```powershell
node --test offline-viewer/tests/*.test.mjs
```

Để kiểm tra giao diện, cần có Microsoft Edge và gói `playwright` mà Node tìm thấy. Nếu gói này nằm trong một thư mục `node_modules` tin cậy khác, đặt `$env:NODE_PATH` tới thư mục đó trong phiên PowerShell hiện tại. Lệnh sau không tự cài thêm phần mềm:

```powershell
node offline-viewer/tests/browser.mjs
```

Nếu không biết hội thoại, đặt `conversation` thành `null` (không có dấu nháy). Bản xem sẽ ghi **Chưa xác định hội thoại** và cho lọc riêng các tin đó. Nội dung hiển thị đúng như tệp nhập: tìm không dấu vẫn khớp chữ có dấu, nhưng bản xem không tự thêm dấu vào tin gốc.
