# Zalo Recall

**Trình xem JSON ngoại tuyến độc lập:** [hướng dẫn](offline-viewer/README.md) và [Goal nghiệm thu](offline-viewer/GOAL.md). Dùng `npm run offline:viewer`; không cần chạy, cài đặt hay kết nối Zalo.

**Lưu tin nhắn cục bộ và xem lại nội dung thu hồi đã ghi nhận trên Zalo PC.** Dành cho Windows 10/11 x64, giao diện tiếng Việt, có bản EXE kèm môi trường chạy.

[**Tải bản Windows tại GitHub Releases**](https://github.com/thanhduykx/zalo-recall-capture/releases/latest) · [Hướng dẫn kỹ thuật](docs/technical-reference.md) · [Các thay đổi](CHANGELOG.md) · [Báo lỗi](https://github.com/thanhduykx/zalo-recall-capture/issues)

![Giao diện Zalo Recall với dữ liệu minh họa tự tạo](assets/dashboard-compact.png)

## Cài và sử dụng

1. Cài **Zalo PC** và **Microsoft Edge** trên Windows 10/11 x64.
2. Tải `ZaloRecall-1.5.0-Windows-x64.exe` trong [bản phát hành 1.5.0](https://github.com/thanhduykx/zalo-recall-capture/releases/tag/v1.5.0), rồi mở EXE. Không cần cài Node.js, npm hoặc Git.
3. Lưu công việc đang làm trên Zalo và đồng ý thiết lập. Ứng dụng tự tìm bản Zalo mới nhất trong thư mục cài mặc định; nếu không tìm thấy, chọn `Zalo.exe` thủ công.
4. Chọn **Có / Yes** để tạo bản sao chương trình riêng khi Zalo chặn kết nối, như bản 26.11.20 đã kiểm tra. Chọn **Không / No** khi bản Zalo đã hỗ trợ kết nối hoặc bạn đã chuẩn bị bản sao riêng.
5. Đợi Zalo mở lại và đăng nhập nếu được yêu cầu. Mở hội thoại để Zalo nạp dữ liệu, rồi xem trong cửa sổ **Zalo Recall**.

Những lần sau mở shortcut **Zalo Recall** trên Desktop. Giao diện web tương ứng ở [localhost:9333](http://localhost:9333). Bản EXE không tự thêm chương trình vào Startup.

Bản sao Zalo được tạo riêng trên chính máy người dùng; bộ tải không chứa Zalo, tài khoản hoặc dữ liệu mẫu từ tài khoản thật. Chữ ký của bản sao thay đổi, còn bản cài gốc được giữ nguyên. EXE Zalo Recall hiện **chưa được ký mã**.

## Chức năng

- **Tin thu hồi:** đối chiếu bản gốc theo ID, phân biệt nội dung đã lưu, thiếu bản gốc và xem trước từ sidebar. Đánh dấu đã xem từng tin hoặc tất cả.
- **Kho tin nhắn:** tìm nội dung, người gửi và hội thoại trong tin ứng dụng đã ghi nhận; có phân trang, lọc ngày giờ và bố cục danh sách/lưới.
- **Ảnh & media:** xem ảnh, sticker, video, âm thanh và tệp còn trong kho/cache. Tệp tải thành công được giữ cục bộ, có trạng thái và nút thử lại khi nguồn còn hợp lệ.
- **Tệp đã chia sẻ:** xem chỉ mục tệp còn trong dữ liệu Zalo trên máy.
- **Lịch sử tin nhắn:** mở tab là tự đọc phiên đăng nhập Zalo và chỉ mục tìm kiếm cục bộ; không cần dán khóa. Khóa tự lấy chỉ dùng trong bộ nhớ, không trả về dashboard hoặc ghi xuống đĩa. Chưa đăng nhập thì tự chờ và thử lại.
- **Hoạt động:** xem phản ứng, sự kiện nhóm và chẩn đoán kết nối đã ghi nhận.
- **Chế độ bóng (Ghost):** trong **Cài đặt**, bật **Ẩn đã xem** để Zalo ngừng gửi xác nhận đã đọc (`/api/message/seen*`, `/api/group/seen*`, `/api/e2ee/…/seen`), **Ẩn đang nhập** để ngừng gửi `/api/…/typing`, và **Ẩn hoạt động** (thử nghiệm) để bỏ nhịp `PING_ACTIVE`. Có thể đặt **Trì hoãn báo “Đã xem”** N giây: yêu cầu đã xem gốc được giữ lại rồi phát lại sau N giây (0 = không bao giờ báo; đóng trang sẽ cố gửi nốt). Yêu cầu bị chặn được hook trả lời thành công giả lập nên Zalo không báo lỗi; bộ đếm hiện trong Cài đặt, huy hiệu 👻 cạnh trạng thái kết nối và mỗi lần chặn được ghi thành luồng `ghost` ở tab Hoạt động. Chỉ hoạt động khi Recall nối trực tiếp vào Zalo PC qua hook (bản nguồn hoặc kết nối pipe), không ở chế độ MITM.
- Trong **Cài đặt → Khởi động**, bật **Tự chạy khi đăng nhập Windows** để Recall chạy nền. Tùy chọn cần cấu hình Desktop trỏ tới bản Zalo PC chính thức có hỗ trợ kết nối.
- **Cài đặt → Dung lượng & sao lưu:** xuất/nhập `.zcap.gz`, giới hạn cache ảnh chuyển đổi và dọn cache mà không xóa kho tin đã lưu.
- Giao diện sáng/tối, giờ Việt Nam, nhớ bộ lọc và trạng thái đọc giữa các cửa sổ dùng chung kho.

Lịch sử lấy từ chỉ mục tìm kiếm nên nội dung có thể đã được chuẩn hóa, không phải bản gốc đầy đủ. Tìm kiếm lịch sử hiện tải tối đa 500 tin cho mỗi từ khóa; kho tin đã ghi nhận dùng phân trang riêng.

## Phạm vi và giới hạn

- Cần ghi nhận được nội dung trước khi tin mất, hoặc còn nguồn cục bộ/URL hợp lệ. Không lấy lại được mọi tin đã thu hồi trước khi cài.
- File chưa tải, link hết hạn hoặc dữ liệu đã bị xóa khỏi mọi nguồn có thể không khôi phục được. Nhãn **Đã lưu trên máy** xác nhận đã có tệp cục bộ.
- Đã kiểm tra kết nối/thu hồi theo ID trên Zalo PC 26.10.20; kết nối qua bản sao 26.11.20 và tự tải lịch sử đã hoạt động trên máy phát triển. Không cam kết các bản Zalo khác đều tương thích.
- Chưa xác nhận trọn chuỗi gửi → lưu → thu hồi của tin mã hóa đầu cuối trên bản EXE phát hành. Kiểm thử giả lập không thay thế kết quả trên tài khoản thật.
- **Chế độ bóng** bám vào các endpoint quan sát ở Zalo PC 26.12.20; bản Zalo mới có thể đổi đường dẫn — khi đó bộ đếm và luồng `ghost` sẽ đứng yên. Khi ẩn đã xem, Zalo vẫn đánh dấu đã đọc trên máy này (và có thể hiện lại chưa đọc sau khi mở lại). **Ẩn hoạt động** là thử nghiệm: máy chủ vẫn có thể coi việc socket đang kết nối là đang online.
- Zalo PC 26.12 trở đi từ chối `--remote-debugging-pipe` trên bản cài chính thức (yêu cầu `zdbg-token` do Zalo ký). Vì vậy cả bản Desktop lẫn bản Official đều kết nối qua một bản sao runtime đã vá `debug-guard.js`; bản Official tự tạo bản sao đó trong `zalo-runtime/` (khoảng 700 MB mỗi bản Zalo, tự tạo lại khi Zalo nâng cấp). Bản cài Zalo gốc không bị sửa, nhưng chữ ký của bản sao không còn hợp lệ.
- Đóng cửa sổ hoặc thoát riêng biểu tượng khay hệ thống vẫn có thể để agent tiếp tục lưu nền. Xem cách dừng ở dưới.

## Dữ liệu, sao lưu và nâng cấp

Bản EXE 1.5.0 giải nén vào `%LOCALAPPDATA%\Programs\ZaloRecall\1.5.0-desktop.1`. Tin nhắn, tệp, cấu hình và profile riêng nằm trong `data/` bên trong thư mục đó. Không chia sẻ thư mục này hoặc bản sao lưu chứa nội dung cá nhân.

Dashboard chỉ lắng nghe loopback, có kiểm tra Host/Origin và token cho thao tác thay đổi dữ liệu. Phần mềm chạy cùng tài khoản Windows vẫn có thể truy cập kho cục bộ; kho không được mã hóa toàn bộ bởi ứng dụng.

Để chuyển từ bản cũ, kể cả bản chạy mã nguồn:

1. Vào **Cài đặt → Dung lượng & sao lưu → Tải bản sao lưu**.
2. Dừng bản cũ bằng `stop.ps1` trong thư mục của bản đó, rồi đóng biểu tượng khay nếu còn.
3. Mở EXE mới và hoàn tất thiết lập trên máy.
4. Vào **Cài đặt → Dung lượng & sao lưu**, chọn `.zcap.gz` rồi bấm **Nhập bản sao lưu đã chọn**.

Nhập sao lưu là bổ sung, giữ bản ghi có sẵn và không nhân đôi tệp/bản thu hồi đã nhập. Không tự chuyển cấu hình kết nối, profile, khóa hoặc bản sao Zalo giữa các máy.

Nút **Cập nhật** trong bản EXE dẫn đến trang phát hành chính thức. Bản chạy từ Git hỗ trợ cập nhật tiến tới trên nhánh `main` khi đủ điều kiện; không ép ghi đè mã đã sửa.

## Xử lý thường gặp

- **Không kết nối:** kiểm tra Zalo đã đăng nhập; mở hội thoại, đợi trạng thái kết nối. Bản chặn kết nối cần được thiết lập bằng bản sao riêng. Không cần mở lặp nhiều EXE.
- **Lịch sử đang chờ:** giữ Zalo mở và đăng nhập. Nếu Zalo vừa đổi phiên/tài khoản, tab sẽ đọc lại phiên ở lần làm mới.
- **Zalo vừa nâng cấp:** cấu hình có thể đang trỏ bản cũ. Dừng ứng dụng, đổi tên `data/desktop-settings.json`, mở lại EXE để thiết lập; kho tin được giữ.
- **Cổng 9333 đang do bản khác dùng:** dừng bản cũ trước khi mở bản mới. Các bản cài ở thư mục khác nhau không tự chia sẻ kho.
- **Muốn dừng:** chạy `powershell -NoProfile -ExecutionPolicy Bypass -File .\stop.ps1` từ thư mục cài. Script dừng agent và mở lại Zalo bình thường. Đóng biểu tượng khay nếu còn.
- **Muốn gỡ:** dừng agent, sao lưu nếu cần, xóa shortcut và thư mục cài. Không xóa dữ liệu khi còn cần giữ kho.

Khi báo lỗi, nêu phiên bản Windows/Zalo, thao tác gây lỗi và thông báo nhìn thấy. Che nội dung tin nhắn, mã tài khoản và đường dẫn cá nhân trong ảnh/log trước khi đăng công khai.

## Phát triển và tự build

Cần Windows, Git, Node.js 24 LTS và npm. Build EXE dùng thêm trình biên dịch C# của .NET Framework trên Windows.

```powershell
git clone https://github.com/thanhduykx/zalo-recall-capture.git
cd zalo-recall-capture
npm ci --ignore-scripts
npm test
npm run test:startup
npm run test:ports
powershell -NoProfile -ExecutionPolicy Bypass -File tests/desktop-setup.Tests.ps1
npm run audit:public
npm run audit:history
```

[Cách kết nối khi chạy từ mã nguồn](docs/technical-reference.md) · [Build và xác minh EXE](packaging/README.md).

Bản EXE thông thường dùng kết nối cục bộ qua pipe, không tự cài proxy hoặc chứng chỉ CA. Chế độ MITM là công cụ nâng cao riêng, cần Python và thao tác chọn rõ ràng; xem tài liệu kỹ thuật trước khi sử dụng.

Bản **Advanced** (`ZaloRecall-<ver>-Windows-x64-Advanced.exe`) dành cho máy mà Zalo PC chính thức chặn debug nên báo "Zalo PC từ chối kết nối". Bản này gói sẵn Python + mitmproxy, nên khi gặp thông báo đó sẽ hiện nút **Thử kết nối nâng cao** ngay trong app. Bấm nút sẽ mở hộp xác nhận nêu rõ: cài một chứng chỉ (CA) của công cụ vào kho tin cậy Windows của tài khoản bạn (CurrentUser\Root), chặn và giải mã lưu lượng TLS của Zalo qua proxy cục bộ, và khởi động lại Zalo PC. Chỉ khi bạn đồng ý mới bật. Nút **Tắt kết nối nâng cao** (hoặc đóng app) gỡ đúng chứng chỉ theo thumbprint và mở lại Zalo bình thường. Bản Advanced cài vào thư mục riêng, không đụng bản thường hay bản official đã cài.

Tác giả: **Dương Thành Thanh Duy · [thanhduykx](https://github.com/thanhduykx)**. Dự án độc lập, không thuộc Zalo.


<!-- thanhduykx-authorship -->
## Authorship & Copyright

**Thanh Duy-Steve Author** · [@thanhduykx](https://github.com/thanhduykx)

Attribution and copyright information for original contributions is available in [AUTHORSHIP.md](AUTHORSHIP.md).
