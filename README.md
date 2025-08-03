# Zalo Recall

Kho tin nhắn cục bộ cho tài khoản Zalo PC của bạn: xem tin đã ghi nhận, đối chiếu thu hồi, tìm ảnh/sticker và mở trong cửa sổ app hoặc trình duyệt.

![Dashboard minh họa bằng dữ liệu tự tạo](assets/dashboard-compact.png)

## Cài đặt

Cần Windows 10/11, Zalo PC, Node.js 22+; Microsoft Edge nếu dùng cửa sổ app. Không cần quyền Administrator cho cách chạy thông thường.

```powershell
git clone https://github.com/thanhduykx/zalo-recall-capture.git
cd zalo-recall-capture
npm install
```

Tải ZIP thì giải nén toàn bộ, mở PowerShell trong thư mục có `package.json` rồi chạy `npm install`.

## Mở công cụ

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1
```

Trang xem ở [localhost:9333](http://localhost:9333). Mở một cuộc trò chuyện trên Zalo PC để công cụ ghi nhận tin. Nếu hiện lỗi `disallowed switch` hoặc không kết nối được, xem [cách kết nối phù hợp và giới hạn](docs/technical-reference.md#2-chọn-cách-khởi-chạy), không lặp lại cùng lệnh.

**Phạm vi đã thử:** kết nối gốc trên 26.10.20; bản sao riêng của Zalo Windows 26.11.20.3672 đã đọc được kho tin. Có đường kết nối nâng cao cho bộ cài gốc 26.11.20. Không cam kết mọi phiên bản/máy đều tương thích. Chưa hoàn tất thử gửi rồi thu hồi trong chat mã hóa đầu cuối. Chi tiết và các thay đổi hệ thống nằm trong [tham chiếu kỹ thuật](docs/technical-reference.md).

## Cửa sổ app và chạy cùng Windows

Sau khi đã có đường kết nối hoạt động, dùng đúng EXE đã kiểm thử để cài:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-desktop.ps1 -ZaloExe 'C:\Apps\Zalo\Zalo.exe' -RunAtLogon
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-desktop.ps1
```

Thay đường dẫn bằng EXE phù hợp trên máy của bạn. Nếu đang dùng bản sao chương trình, chọn EXE của bản sao. Chạy cùng Windows không tự làm một bản Zalo đang chặn kết nối trở nên tương thích.

- Shortcut **Zalo Recall** trên Desktop mở cửa sổ riêng, dùng Edge, không có thanh tab/địa chỉ; chưa phải EXE native độc lập.
- Mặc định khởi động nền khi đăng nhập, không tự mở app/web. Thêm `-OpenAtLogon` khi cài nếu muốn app tự hiện.
- Icon trong khay hệ thống (có thể nằm trong nút `^`): bấm trái mở app, chuột phải mở app/web hoặc thoát icon. Đóng app/thoát icon vẫn giữ agent lưu tin nền.
- Web và app dùng chung kho trên máy. Nhấn F5 để tải giao diện mới sau khi cập nhật.
- Gỡ chạy cùng Windows: `powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall-autostart.ps1`.
- Chuyển thư mục hoặc cập nhật Zalo thì kiểm tra lại và cài lại shortcut. Lỗi launcher nằm trong `data/desktop-launch.err.log`.

## Dùng dashboard

- **Tin thu hồi:** xem bản gốc đã lưu; badge đỏ **Mới** là mục chưa xem. Nút **✓ Đã đọc tất cả** luôn nằm cạnh bộ lọc, đánh dấu toàn bộ kho thu hồi, kể cả mục chưa tải và ngoài bộ lọc. Không cần bấm từng tin; nút bị vô hiệu hóa khi tất cả đã đọc. Bật **Chưa đọc** để chỉ xem tin chưa xem.
- **Kho tin nhắn:** tìm theo nội dung, người gửi, tên nhóm hoặc mã hội thoại; ảnh và sticker hiện trực tiếp nếu đã có tệp.
- Khi Zalo đã tải và công cụ lưu được ảnh/sticker trước lúc thu hồi, bản xem lại cũng hiển thị media ngay trong bong bóng tin thu hồi ở Zalo PC. Nếu tệp không còn hoặc nguồn không tải được, dashboard vẫn là nơi xem bản đã lưu (nếu có).
- **Ảnh & media:** xem ảnh, sticker, video, âm thanh và file đã ghi nhận kèm hội thoại, người gửi, ngày giờ; đồng thời xem cache còn trên máy. Cache chưa ghép được tin nhắn ghi rõ **Chưa xác định hội thoại**.
- **Lịch sử tin nhắn:** tìm trong chỉ mục tìm kiếm cục bộ của Zalo (read-only, đọc từ đĩa, không gọi API). Tắt mặc định; chỉ bật khi bạn cấp khóa phiên (dkey) của chính mình — công cụ không tự trích bất kỳ khóa nào. Cấp bằng biến môi trường `ZCAP_ZALO_DKEY`, hoặc để `start.ps1` tự nạp, dán dkey vào `data\history-key.txt` (đã gitignore, không bao giờ commit). dkey là khóa phiên nên có thể đổi sau khi đăng nhập lại Zalo; làm mới file nếu tab báo khóa sai. Nội dung đã chuẩn hóa để tìm kiếm (thường hóa, bỏ dấu câu), không phải bản gốc đầy đủ. Binding giải mã lấy từ bản sao runtime (suy ra từ `ZCAP_ZALO_EXE`, hoặc đặt riêng `ZCAP_SQLCIPHER`).
- Tên hội thoại được lấy từ kho/side bar của Zalo; tin nhóm từ socket giữ cờ nhóm. Khi chưa có tên, hiển thị mã hội thoại thay vì đoán tên nhóm từ người gửi.
- Mở **Lọc ngày giờ, hội thoại & bố cục** để lọc từ/đến ngày giờ Việt Nam (bao gồm hai mốc), hội thoại, loại nội dung, giờ gửi/ghi nhận thu hồi; xếp mới/cũ trước, xem danh sách/lưới/thu gọn và gom theo ngày/hội thoại. Tệp cache chưa ghép tin dùng giờ sửa tệp. Tin không rõ giờ không được đưa vào khoảng ngày giờ.
- File được tải theo luồng vào `data/media` khi ghi nhận URL đính kèm hợp lệ, tối đa 128 MiB/tệp, ba lượt tải đồng thời; thử URL dự phòng khi URL đầu lỗi. Bản cục bộ được giữ khi có bản ghi thu hồi và sau khi mở lại app. Nhãn **Đã lưu trên máy** xác nhận đã có bản cục bộ; link gốc có thể hết hạn. Không khôi phục được file chưa lưu mà nguồn đã bị xóa/hết hạn.
- Link trong tin được lưu và có thể bấm mở sau thu hồi; không sao lưu nội dung trang web đích.
- Bản xem trước ở sidebar được ghi rõ, có thể bị cắt ngắn hoặc trùng tin. Không tính nó là bản gốc đầy đủ.
- Trạng thái đã xem lưu tại agent và đồng bộ giữa các cửa sổ/profile cùng kho, kể cả `localhost` và `127.0.0.1`. Trạng thái cũ trong trình duyệt được nhập bổ sung khi mở giao diện mới; khi tắt tự làm mới, bấm Làm mới để nhận trạng thái từ cửa sổ khác.
- Giờ Việt Nam UTC+7. Mặc định bộ lọc/xếp thứ tự dùng giờ gửi; có thể chọn giờ công cụ ghi nhận thu hồi. Tin lịch sử thiếu giờ nằm cuối, không lấy giờ tải lại để thay thế.

## Nâng cấp 1.4.0

- Tin thu hồi và kho tin nhắn tải theo từng trang 100 mục, có nút **Xem thêm**; lọc được thực hiện trước khi phân trang. Ảnh & media tải 200 mục mỗi lượt.
- Tự làm mới kiểm tra phiên bản kho; khi không đổi chỉ lấy trạng thái, không tải lại danh sách. Khi đang cuộn đọc và kho thay đổi, nút **Đi tới tin mới** cho phép chủ động mở dữ liệu mới. Những thẻ không đổi được giữ lại.
- Từ khóa, bộ lọc, hội thoại, bố cục, tab và vị trí cuộn được nhớ trên trình duyệt. Bấm ảnh để xem ngay trong app, phóng to, chuyển ảnh bằng nút hoặc phím mũi tên; Escape đóng ảnh.
- Tệp có trạng thái chờ tải/đang tải/đã lưu/thất bại; mục thất bại có nút **Thử tải lại** khi còn URL nguồn. Link đã hết hạn vẫn có thể thất bại sau khi thử lại.
- Quét cache dùng I/O bất đồng bộ. Giải mã JXL chạy trong worker riêng, giới hạn hàng đợi và gộp yêu cầu trùng ảnh. Tải file ghi theo luồng, giữ giới hạn ba lượt tải đồng thời và 128 MiB mỗi tệp.
- Khi một dòng JSONL hỏng, công cụ bỏ qua dòng đó và tiếp tục đọc các dòng sau. Ghi dữ liệu theo hàng đợi có đồng bộ xuống đĩa; lỗi ghi hiện cảnh báo và nút **Thử lưu lại**. Hàng đợi đầy cũng được báo rõ; tin đang giữ trong RAM có thể ghi lại qua nút này.

### Dung lượng và sao lưu

Chọn **Dung lượng & sao lưu** để xem dung lượng bản ghi, file đính kèm đã lưu và cache ảnh chuyển đổi.

- Cache ảnh chuyển đổi mặc định giới hạn **512 MiB**, có thể đặt 16–16384 MiB. Kiểm tra giới hạn mỗi phút và dọn tệp cũ trước; có nút dọn theo giới hạn hoặc xóa toàn bộ cache chuyển đổi. Không xóa tin nhắn, file đính kèm đã lưu hoặc cache gốc của Zalo. Cache có thể tạm vượt giới hạn trong lúc đang tạo ảnh.
- **Tải bản sao lưu** tạo `.zcap.gz` chứa bản ghi tin/thu hồi, tên hội thoại, trạng thái đã xem và tệp hợp lệ trong `data/media`. Không sao lưu cấu hình kết nối, chứng chỉ/khóa, log chẩn đoán hay cache gốc Zalo. Bản sao lưu chứa nội dung riêng tư như kho gốc.
- **Khôi phục từ bản sao lưu**: chọn tệp rồi bấm **Nhập bản sao lưu đã chọn**. Công cụ kiểm tra toàn bộ gzip, định dạng và SHA-256 của media trong vùng tạm trước khi nhập. Giới hạn dữ liệu sau giải nén **2 GiB**, tối đa 1.000.000 bản ghi, tối đa 2 MiB mỗi dòng sao lưu.
- Khôi phục **nhập bổ sung**: giữ nội dung đang có với cùng ID; bổ sung bản gốc/media còn thiếu. File trùng tên khác nội dung được đổi tên theo checksum; nhập lại cùng bản sao lưu không nhân đôi tin thu hồi hay file. Không nhập CA/private key hoặc thay đổi kết nối.
- Nếu ổ đĩa gặp lỗi trong lúc nhập, phần đã ghi có thể đã được bổ sung; khắc phục lỗi rồi nhập lại cùng bản sao lưu để tiếp tục. Bản sao lưu không hoàn chỉnh hoặc sai checksum bị từ chối trước khi nhập bản ghi.

Sau khi thay mã nguồn, khởi động lại agent qua shortcut/cách khởi chạy đang dùng rồi tải lại giao diện. Không thay đổi phương thức kết nối Zalo để dùng các chức năng mới.

## Dữ liệu và quyền truy cập

Tin nhắn, media, cấu hình máy và khóa/chứng chỉ riêng được giữ trong `data/` và bị Git ignore. **Không chia sẻ thư mục này**, không chép CA/private key hoặc môi trường Python sang máy khác. Chỉ chia sẻ bản mã sạch tải từ GitHub.

Dashboard chỉ lắng nghe loopback, kiểm tra Host/Origin và không cho website ngoài gọi vào kho qua trình duyệt. Lệnh `npm run clean` chỉ dọn log tin/media/cache; không phải công cụ xóa toàn bộ profile, CA hoặc cấu hình.

Các chương trình khác chạy cùng tài khoản Windows vẫn có thể truy cập dịch vụ cục bộ. Khóa quyền thư mục là kiểm soát truy cập, không phải mã hóa ổ đĩa.

Các chế độ nâng cao có thể thêm **CA tạm vào Trusted Root của tài khoản Windows** và chuyển kết nối Zalo qua **proxy cục bộ**, hoặc tạo bản sao chương trình với chữ ký không còn hợp lệ. Chúng cần thao tác chọn riêng; xem [cơ chế, cách gỡ và giới hạn](docs/technical-reference.md#mitm-và-ca-trên-zalo-pc-gốc) trước khi dùng.

Công cụ chỉ có bản gốc nếu đã quan sát hoặc tìm thấy trong nguồn còn lưu. Tin mất khỏi mọi nguồn, tệp hết hạn hoặc thiếu khóa phù hợp có thể không khôi phục được. Mở được dashboard không chứng minh thu hồi thành công; cần đối chiếu cùng ID với nội dung thử do bạn kiểm soát.

## Cập nhật và kiểm tra

Trong app/web, chọn **Cập nhật** ở góc trên: app kiểm tra và nếu có bản mới thì tự tải, cài rồi mở lại. Đóng hộp thoại khi còn đang kiểm tra để hủy.

Cập nhật trực tiếp hiện hỗ trợ bản **git clone**, nhánh `main`, có Git/Node/npm và đã cấu hình Desktop với kết nối pipe. Công cụ lấy nhánh main từ đúng repository chính thức, chỉ gộp tiến tới (fast-forward), không reset mã hay xóa `data/`. File riêng không trùng với bản mới được giữ nguyên. Có file đã sửa trùng với bản mới, có commit riêng, bản tải ZIP hoặc chế độ kết nối khác thì cần cập nhật thủ công. Không tự tin cậy CA hay thay đổi chế độ kết nối khi cập nhật.

Khi có bản mới, mã được cập nhật, thư viện được cài với script vòng đời bị tắt, rồi agent/Zalo được mở lại. App sẽ tự tải lại khi kết nối sẵn sàng. Cần mạng và quyền ghi thư mục; nếu bước cài thư viện hoặc mở lại thất bại, hộp thoại báo chưa hoàn tất và có thể cần mở lại bằng shortcut. Không có rollback tự động; dữ liệu `data/` được giữ lại. Trạng thái cập nhật nằm ở `data/app-update.json`.

Nếu muốn cập nhật thủ công:

```powershell
git pull --ff-only
npm install
npm test
npm run test:startup
npm run test:ports
npm run audit:public
```

Kiểm tra lịch sử Git bằng `npm run audit:history`. Bộ quét báo vị trí và loại phát hiện, không in giá trị bí mật. Đây là lớp kiểm tra các mẫu đã biết, không bảo đảm tìm được mọi bí mật hay dữ liệu cá nhân trong hình ảnh.

Kiểm tra UI dùng dữ liệu tự tạo, không kết nối tài khoản Zalo:

```powershell
npm install --no-save --package-lock=false playwright@1.65.2
npm run test:ui
```

Bộ kiểm tra kết nối nâng cao và các thao tác thử trực tiếp nằm trong [tham chiếu kỹ thuật](docs/technical-reference.md#7-kiểm-thử). Test giả lập không thay thế kiểm tra trên phiên Zalo thật.
