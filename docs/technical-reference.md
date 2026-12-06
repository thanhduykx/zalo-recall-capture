# Tham chiếu kỹ thuật và giới hạn kiểm chứng

Các chế độ nâng cao dưới đây thay đổi cách Zalo kết nối hoặc tạo bản sao chương trình. Đọc đúng phần thay đổi CA/chữ ký trước khi chọn; launcher mặc định không tự thực hiện các thay đổi này.

# Zalo Recall Capture — Zalo PC

Ghi lại tin nhắn đã quan sát trong ứng dụng **Zalo PC** và giữ bản gốc khi phát hiện thu hồi. Công cụ có kho tìm kiếm, dashboard cục bộ và overlay trong cửa sổ Zalo. Không sửa file cài đặt Zalo.

**Bản 1.3.0 có chế độ MITM + CA cho ứng dụng Zalo PC gốc.** Đã quan sát HTTPS/WebSocket, giải mã envelope ứng dụng và nhận tin mới trên Zalo Windows **26.11.20.3672**, không dùng CDP hay sửa EXE/ASAR. Xem phần [MITM](#mitm-và-ca-trên-zalo-pc-gốc). Chế độ MITM không có overlay trong cửa sổ Zalo.

**Giới hạn kiểm chứng MITM hiện tại:** đã nhận 13 bản ghi tin trong phiên thật; đã thấy một sự kiện thu hồi nhưng thiếu bản gốc tương ứng trong kho. Chưa xác nhận đầy đủ chuỗi gửi → lưu bản gốc → thu hồi trên phiên MITM. Không coi kết quả CDP cũ hay fixture giải mã là bằng chứng bước này; không cam kết mọi phiên bản Zalo đều tương thích.

**Tin mã hóa đầu cuối và lịch sử:** đường CDP đọc kho tin sau xử lý của Zalo, dùng bộ giải mã của chính ứng dụng thay vì CA. Đã chạy bản sao riêng của Zalo Windows 26.11.20 qua pipe, hook hoạt động và nhận 13 bản ghi sau khi người dùng mở chat họ xác nhận có mã hóa đầu cuối. Chưa thử gửi/thu hồi trong chat mã hóa đó. Việc đọc được kho tin không được diễn giải thành giải mã độc lập giao thức E2EE.

![Dashboard gọn với dữ liệu minh họa, không phải tin nhắn thật](../assets/dashboard-compact.png)

## Dashboard mới

### Cửa sổ app và chạy cùng Windows

Có hai cách xem cùng một kho: dashboard web và cửa sổ **Zalo Recall** không có thanh tab/địa chỉ. Cửa sổ app dùng Microsoft Edge đã cài, chưa phải một EXE native độc lập; đóng cửa sổ vẫn giữ agent chạy nền.

Sau khi có một đường pipe hoạt động, cài shortcut và chạy nền khi đăng nhập Windows:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-desktop.ps1 -ZaloExe 'C:\duong-dan\Zalo.exe' -RunAtLogon
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-desktop.ps1
```

Thay đường dẫn bằng EXE **đã kiểm thử pipe thành công**, hoặc EXE bản sao runtime đã tạo ở phần bên dưới. Bản gốc 26.11.20 chặn pipe thì không dùng đường dẫn bản gốc cho launcher này. Cấu hình được lưu riêng trên từng máy tại `data/desktop-settings.json`; launcher xác minh hash bản sao trước khi khởi động. Không chép đường dẫn máy khác vào cấu hình.

- Shortcut **Zalo Recall** trên Desktop mở cửa sổ app và tự khởi động agent nếu cần.
- `-RunAtLogon` thêm shortcut vào Startup của tài khoản Windows hiện tại, thay task cũ của tool nếu có; không cần Administrator. Mặc định chạy nền, không mở app/web khi đăng nhập.
- Thêm `-OpenAtLogon` lúc cài nếu muốn cửa sổ app cũng tự hiện. Không có tham số này, chỉ mở app khi bấm shortcut.
- Muốn chỉ chạy nền ngay: `powershell -NoProfile -ExecutionPolicy Bypass -File .\start-desktop.ps1 -NoWindow`.
- Web vẫn ở `http://localhost:9333`; cửa sổ app và web dùng cùng agent/kho dữ liệu.
- Biểu tượng **Zalo Recall** xuất hiện trong khay hệ thống cạnh đồng hồ (có thể nằm trong nút mũi tên `^`). Bấm trái để mở app; chuột phải để mở app/web, xem trạng thái agent hoặc thoát riêng biểu tượng. Thoát biểu tượng không dừng lưu tin nền. Windows quyết định icon nằm ngoài hay trong vùng ẩn; có thể kéo icon ra cạnh đồng hồ.
- Icon mới do AI tạo: bong bóng chat xanh ngọc mềm, vòng lụa và điểm sáng. Dùng chung cho khay, shortcut Desktop và app/web; file ICO có các kích thước 16–256 px. Mỗi thư mục công cụ chỉ chạy một tiến trình tray, mở app nhiều lần không tạo icon trùng.
- Tắt chạy cùng Windows: `powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall-autostart.ps1`. Shortcut Desktop vẫn giữ để mở thủ công.
- Khi chuyển thư mục công cụ, đổi bản Zalo hoặc bản sao bị thay đổi, cần kiểm tra lại và cài lại shortcut. Chạy nền không làm bản Zalo chặn pipe tự tương thích. Chế độ này không tự thêm CA hay chạy MITM có tin cậy CA ngầm.

### Ảnh và sticker

Ảnh đã lưu dạng JPEG XL được chuyển sang PNG khi xem. Tin ảnh/sticker hiện trực tiếp trong kho tin, danh sách thu hồi và overlay trong bong bóng thu hồi của Zalo PC khi có tệp cục bộ; ảnh được phục vụ từ endpoint loopback chỉ đọc với token phiên ngẫu nhiên, rồi thử URL Zalo an toàn nếu cần. Với sticker chỉ có `id/catId`, mở lại chat trong Zalo PC để hook đọc URL tệp mà component sticker đã tải. Tool không tự suy đoán URL từ ID; nếu thiếu tệp thì hiển thị lý do. GIF/WebP được hỗ trợ nếu Zalo cung cấp tệp đó; chưa tái tạo animation từ sprite sheet.

Đã kiểm tra một ảnh JXL thật đã lưu trả về PNG hợp lệ, 7 phần tử ảnh trong kho giải mã được trên trình duyệt, và 3 sticker thật hiển thị sau khi mở chat. Kiểm thử UI fixture xác nhận ảnh sticker đã lưu được nhúng trong bong bóng thu hồi; chưa kiểm chứng lần cuối trên cửa sổ Zalo thật sau thay đổi này. Media đã hết hạn, mất cache hoặc chưa được Zalo giải mã vẫn có thể không tải được.

- Điều hướng riêng cho tin thu hồi, kho tin nhắn và media; hỗ trợ màn hình nhỏ và sáng/tối.
- Lọc tin **Có bản gốc / Thiếu bản gốc / Chỉ có preview**, tìm nhanh và sao chép nội dung.
- Đã bỏ các ô thống kê và banner lớn để ưu tiên nội dung tin. Trạng thái kết nối chỉ còn một dòng nhỏ.
- Badge đỏ **Mới** và dấu đếm cạnh mục Tin thu hồi cho biết mục chưa xem. Bấm tin hoặc nút **Đã xem tất cả** để bỏ badge. Tin được nạp về sau vẫn hiện mới; làm mới trang không tự đánh dấu đã xem.
- Trạng thái đã xem lưu trong localStorage của trình duyệt/profile app hiện tại, không đồng bộ giữa các profile hoặc `localhost` và `127.0.0.1`. Lần đầu mở coi các mục trong kho là chưa xem; badge “Mới” mang nghĩa chưa xem ở profile này.
- Thời gian hiển thị theo Việt Nam (UTC+7), có giây. Kho tin nhắn xếp mới nhất theo giờ gửi đã xác thực; tin thu hồi xếp theo lúc công cụ ghi nhận thu hồi, không đảo thứ tự file. Tin đã thu hồi khi tải lịch sử dùng giờ gửi nếu có và ghi rõ “Tin cũ”; nếu thiếu giờ thì nằm cuối và báo chưa rõ, không lấy giờ tải lại/cache làm giờ gửi hay giờ thu hồi. Giờ ghi nhận có thể khác giờ thu hồi trên máy chủ nếu kết nối chậm hoặc mất mạng.
- Phân biệt proxy sẵn sàng với đang nhận tin, hiển thị lỗi có nút thử lại và giữ dữ liệu đang xem khi yêu cầu lỗi.
- Tìm kiếm chống phản hồi cũ ghi đè kết quả mới, media có nút xem thêm, điều khiển dùng được bằng bàn phím.

Mở dashboard tại `http://localhost:9333` sau khi chạy launcher. Giao diện không tự thêm CA hay đổi chế độ kết nối.

## Bản sửa 1.1.0

- Thêm kết nối **CDP pipe** cho trường hợp Zalo từ chối `remote-debugging-port` và `remote-allow-origins`.
- Tiếp tục dùng ứng dụng Zalo PC và phiên đăng nhập PC hiện có. Không chuyển sang Zalo Web.
- Tự chọn kết nối phù hợp, báo trạng thái kết nối và đếm số bản ghi nhận trong phiên hiện tại.
- Giới hạn thời gian dò cổng, nhận diện cờ bị chặn và dừng đúng khi kết nối thất bại.

**Phạm vi đã kiểm chứng:** Zalo PC **26.10.20** trên Windows, kết nối TCP và pipe, chạy tay và chạy ngầm. Trong kiểm thử pipe thật, một tin thu hồi được đối chiếu theo `msgId` và khớp nội dung gốc đã lưu. Hai bản ghi khác là preview sidebar, không được tính thành hai tin độc lập.

**CDP trên Zalo 26.11.20: bị chặn trên bản đã được người dùng báo lỗi.** Log từ máy đó xác nhận ứng dụng từ chối cả TCP (`remote-debugging-port`, `remote-allow-origins`) và pipe (`remote-debugging-pipe`). Pipe chỉ được kiểm thử thành công trên 26.10.20; không phải bản sửa đã được xác minh cho 26.11.20. Đổi cổng, cài lại npm hoặc thử lại cùng lệnh không xử lý được việc ứng dụng từ chối cờ.

**Bản 1.2.0 bổ sung hướng thử nghiệm có chủ đích:** [tạo một bản sao chương trình chỉ mở pipe](#thử-nghiệm-bản-sao-zalo-pc-khi-cả-tcp-và-pipe-bị-chặn). Công cụ không tự áp dụng cách này khi chạy Auto và không sửa bản cài gốc.

## 1. Cài đặt lần đầu

Yêu cầu:

- Windows 10/11 và Zalo PC đã cài đặt theo đường dẫn mặc định.
- Node.js **22 trở lên**: [tải từ nodejs.org](https://nodejs.org/).
- Git nếu tải bằng `git clone`; tải ZIP trên GitHub thì không cần Git.

Mở PowerShell tại thư mục muốn lưu công cụ:

```powershell
git clone https://github.com/thanhduykx/zalo-recall-capture.git
cd zalo-recall-capture
node --version
npm install
```

Nếu tải ZIP: chọn **Code → Download ZIP**, giải nén toàn bộ, mở PowerShell trong thư mục có `package.json`, rồi chạy `node --version` và `npm install`.

Không cần chạy PowerShell bằng quyền Administrator.

## 2. Chọn cách khởi chạy

Nếu log có `refusing to start, disallowed switch: remote-debugging-pipe` như Zalo 26.11.20 trong ảnh, dùng [chế độ MITM + CA](#mitm-và-ca-trên-zalo-pc-gốc) bên dưới. Không chạy lại pipe cho trường hợp này.

Nếu chỉ TCP bị chặn và bản Zalo vẫn cho phép pipe, có thể dùng cách sau (đã kiểm thử trên 26.10.20):

Chạy tại thư mục có `start.ps1`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Transport Pipe
```

Script sẽ đóng/mở lại Zalo PC để tạo hai pipe kết nối với agent. **Không truyền hai cờ debug TCP bị từ chối.** Trang xem ở [http://localhost:9333](http://localhost:9333).

Dấu hiệu kết nối thành công trong console:

```text
Zalo PC pipe ready: Zalo/...
CDP up via pipe; ... targets
hook: msg-store-found
```

Sau đó:

1. Đợi Zalo PC đăng nhập xong và mở một cuộc trò chuyện có tin nhắn.
2. Dashboard phải báo đã kết nối và số tin nhận **trong phiên hiện tại** tăng lên.
3. Nhờ tài khoản khác gửi một tin thử vào cuộc trò chuyện đó.
4. Chờ ít nhất 3 giây, rồi thu hồi tin thử từ tài khoản gửi.
5. Kiểm tra tab **Tin thu hồi** và overlay trong cửa sổ Zalo.

Kho có tin cũ hoặc dashboard mở được **không tự chứng minh** agent đang nhận tin mới. Kiểm tra trạng thái và bộ đếm phiên hiện tại.


## MITM và CA trên Zalo PC gốc

### Cơ chế và phạm vi

Zalo PC được mở với proxy riêng `--proxy-server=http://127.0.0.1:8848`. Công cụ tạo một CA riêng trong `data/mitm/ca`, dùng CA này để kết thúc TLS ở proxy rồi xác thực TLS của máy chủ thật ở chiều upstream. Không dùng `ssl_insecure`, không tắt kiểm tra chứng chỉ chung và không đổi proxy hệ thống.

HTTPS sau giải mã TLS chưa chắc chứa tin nhắn đọc được. Adapter có thêm bộ đọc WebSocket: quan sát khóa phiên ở handshake của chính kết nối, mở envelope AES-GCM/gzip khi định dạng được hỗ trợ, rồi chỉ xuất các trường tin nhắn/thu hồi cần thiết. Khóa phiên chỉ nằm trong bộ nhớ và được xóa khỏi kho của adapter khi kết nối kết thúc; không có cam kết xóa mọi bản sao bộ nhớ do Python/thư viện tạo ra. Không lưu raw flow, cookie, header xác thực hoặc URL yêu cầu mạng có query vào kho tin nhắn. URL được người dùng gửi trong nội dung chat vẫn là một phần của nội dung tin đã lưu.

Chỉ các miền Zalo được xử lý. Proxy chỉ lắng nghe `127.0.0.1`. Không tiêm JavaScript vào trang đăng nhập, không gửi tin hay phát lại yêu cầu thay cho người dùng. Nội dung được mã hóa đầu cuối ở lớp Signal/Sync2 không tự trở thành plaintext chỉ bằng cách cài CA; định dạng không hỗ trợ được đếm trong chẩn đoán thay vì được báo là khôi phục thành công.

**Proxy** chuyển lưu lượng của tiến trình Zalo qua công cụ. **CA** ký chứng chỉ cho chặng Zalo → proxy để ứng dụng chấp nhận kết nối TLS đó; proxy tạo một kết nối TLS riêng tới máy chủ Zalo. CA được tin cậy trong tài khoản Windows không bị Windows giới hạn riêng cho ứng dụng Zalo, dù launcher chỉ đặt proxy cho Zalo và adapter chỉ đọc các miền đã cho phép. Vì vậy không chia sẻ private key và gỡ CA tạm khi kết thúc. CA không khôi phục tin đã mất trước khi bật công cụ và không tự mở được mọi loại mã hóa của ứng dụng.

### Cài thành phần Python riêng

Cần Node.js 22+, Python 3.12+ và bộ Zalo PC gốc có chữ ký hợp lệ. Đã dùng Python 3.13.7 và mitmproxy 12.3.1 để kiểm thử.

```powershell
npm install
python -m venv .venv-mitm
.\.venv-mitm\Scripts\python.exe -m pip install -r requirements-mitm.txt
```

Không cài thư viện này vào môi trường Python của dự án khác. `requirements-mitm.txt` khóa mitmproxy và bản vá pyasn1; CA/private key của từng máy được tạo riêng, không nằm trong repository.

### Chạy với CA tạm thời

Trên máy mới, tải/clone repository sạch và tạo lại `.venv-mitm` theo phần trên. **Không chép `data/`, CA/private key hoặc `.venv-mitm` từ máy cũ.** Mỗi máy tự tạo CA và dùng phiên đăng nhập Zalo PC của máy đó; không cần đường dẫn hay tài khoản Windows giống máy tác giả.

Kiểm tra điều kiện khởi chạy trước, không thêm CA và không đóng/mở Zalo:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-mitm.ps1 -CheckOnly -PythonExe .\.venv-mitm\Scripts\python.exe
```

Kiểm tra này xác nhận Node/Python/thư viện, EXE Zalo có chữ ký hợp lệ và hai cổng còn trống. Nếu đang có phiên tool chạy, dừng phiên cũ hoặc chọn cổng khác khi kiểm tra. Nếu cài Zalo ngoài đường dẫn mặc định, thêm `-ZaloExe 'D:\Apps\Zalo\Zalo.exe'`. Kết quả đạt chưa thay thế kiểm thử nhận/thu hồi tin thật trên máy mới.

Đọc thumbprint CA được script hiển thị. Chỉ dùng `-TrustCA` khi bạn chủ động đồng ý tin cậy CA riêng của công cụ trong tài khoản Windows đang dùng:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-mitm.ps1 -TrustCA -PythonExe .\.venv-mitm\Scripts\python.exe
```

Script chỉ thêm CA vào `CurrentUser/Root`, không dùng `LocalMachine`, không yêu cầu sửa EXE và không mở cổng CDP. Giữ cửa sổ PowerShell này trong lúc dùng. Dashboard mặc định ở [localhost:9333](http://localhost:9333). Có thể đổi cổng bằng `-ProxyPort 8848 -ViewerPort 9335` hoặc chọn EXE gốc bằng `-ZaloExe`.

Nếu CA chưa được tin cậy mà không có `-TrustCA`, script dừng và không tự thêm CA. Nếu Windows yêu cầu xác nhận chứng chỉ, người dùng tự đọc và quyết định trong hộp thoại đó.

### Kiểm chứng bắt tin và thu hồi

1. Đợi Zalo PC đăng nhập và mở một cuộc trò chuyện.
2. Kiểm tra bộ đếm HTTPS và gói ứng dụng đã giải mã. Chỉ thấy HTTPS tăng không chứng minh đã đọc được tin.
3. Gửi/nhận tin thử từ tài khoản khác; bộ đếm **Phiên này** phải tăng. Tin cũ trong kho không được tính làm bằng chứng.
4. Chờ khoảng 3 giây rồi thu hồi tin thử và đối chiếu nội dung trong dashboard.

```powershell
node .\tests\live-smoke.mjs
```

Kiểm tra live MITM yêu cầu cả HTTPS, gói đã giải mã và bản ghi tin mới trong phiên hiện tại. Nếu CA bị từ chối, proxy bị bỏ qua, thiếu handshake key hoặc gặp mã hóa/định dạng khác thì cần xem các bộ đếm tương ứng; không coi proxy mở được là đã khôi phục tin.

Để đối chiếu thu hồi theo đúng ID, dùng một nội dung thử riêng cho mỗi lần kiểm tra, rồi đặt biến sau bằng chính nội dung đã gửi và thu hồi:

```powershell
$env:ZCAP_EXPECT_RECALLED_TEXT = 'MITM TEST 0412'
node .\tests\live-smoke.mjs
Remove-Item Env:ZCAP_EXPECT_RECALLED_TEXT
```

Chỉ kết quả `recallCheckPassed: true` xác nhận bản gốc khớp cả nội dung lẫn ID với sự kiện thu hồi. Dùng lại nội dung của lần thử cũ có thể khớp dữ liệu lịch sử.

### Kết thúc và gỡ CA

Nhấn **Ctrl+C trong cửa sổ `start-mitm.ps1`**. Khối `finally` dừng agent/proxy của thư mục này, gỡ đúng CA mà lần chạy vừa thêm và mở lại Zalo không có cờ proxy. CA đã được tin cậy từ trước không bị tự xóa. Không chia sẻ thư mục `data/mitm/ca` vì có private key.

Nếu đóng cưỡng bức cửa sổ hoặc mất điện, `finally` có thể không chạy. Sau khi dừng Zalo/agent và mở lại Zalo bình thường bằng `stop.ps1`, có thể gỡ chính CA của thư mục này bằng thumbprint đọc từ file công khai:

```powershell
$caFile = Join-Path $PWD 'data\mitm\ca\mitmproxy-ca-cert.cer'
$ownCA = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($caFile)
Remove-Item -LiteralPath "Cert:\CurrentUser\Root\$($ownCA.Thumbprint)"
```

Không xóa chứng chỉ theo tên `mitmproxy`, vì máy có thể có CA khác cùng tên. Khi đổi sang bản công cụ ở thư mục mới, dừng/gỡ CA của bản cũ trước.

### Kiểm tra thành phần và giới hạn phụ thuộc

```powershell
npm test
npm run test:mitm-startup
.\.venv-mitm\Scripts\python.exe -m unittest discover -s tests -p test_mitm_wire.py
```

Bộ test dùng khóa/tin tự sinh, kiểm tra AES-GCM bằng vector tạo độc lập từ Node crypto, giới hạn giải nén, chống nhầm miền, giữ ID lớn và loại bỏ thông tin xác thực khỏi bản ghi. Test này không thay thế kiểm thử một phiên Zalo thật.

Kiểm tra OSV ngày 04/12/2026 trên môi trường dùng để thử tìm thấy advisory ở Tornado 6.5.10 và pyasn1 0.6.3. Requirements mới khóa pyasn1 0.6.5. Upstream mitmproxy 12.3.1 hiện giới hạn Tornado tối đa 6.5.10; công cụ chỉ chạy **mitmdump**, không chạy server/GUI **mitmweb** hay console Tornado. Không diễn giải việc giới hạn chế độ này là toàn bộ cây phụ thuộc không có lỗ hổng; cần đánh giá lại khi nâng phiên bản.

Tham khảo: [CA của mitmproxy](https://docs.mitmproxy.org/stable/concepts/certificates/), [addon API](https://docs.mitmproxy.org/stable/addons-examples/), [định dạng listener tham khảo](https://github.com/RFS-ADRENO/zca-js/blob/main/src/apis/listen.ts).

## 3. Chế độ tự chọn và TCP cũ

Tự chọn, dùng được cho cả script chạy tay và chạy ngầm:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1
```

- `Auto` là mặc định: bản từ 26.11.20 chọn pipe ngay; bản cũ thử TCP và chuyển sang pipe khi TCP thất bại.
- `Pipe`: ép dùng pipe, không mở cổng debug TCP trên Zalo.
- `Tcp`: chỉ thử cách cũ, báo lỗi nếu Zalo từ chối cờ.

Ví dụ kiểm tra TCP và đổi cổng dashboard:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Transport Tcp -CdpPort 9222 -ViewerPort 9335
```

`-CdpPort` chỉ có tác dụng với TCP. Cổng dashboard là 9333 mặc định ở cả hai chế độ.

## Thử nghiệm bản sao Zalo PC khi cả TCP và pipe bị chặn

### Đã tìm thấy gì

Đã tải gói macOS 26.11.20 từ máy chủ Zalo và đọc được `debug-guard.js`, chứa đúng thông báo từ chối trong ảnh lỗi. Guard chặn 11 cờ debug và chỉ mở chế độ debug khi token Ed25519 có chữ ký được tin cậy, đúng máy, đúng phiên bản và còn hạn. Biến `ZPC_DEBUG_UNLOCKED=1` không thay thế việc xác thực token. Token do nhà phát hành cấp là đường mở debug có sẵn; dự án không có khóa ký và không tạo token giả.

Một hướng khác là bản sao chương trình cục bộ. Công cụ mới chỉ xóa mục `remote-debugging-pipe` khỏi danh sách chặn trên bản sao, giữ nguyên các mục khác. Nếu native runtime bật kiểm tra ASAR, công cụ đổi đúng fuse đó **trên EXE của bản sao** để cho phép ASAR đã sửa. Khi đổi EXE, chữ ký số gốc của **bản sao** không còn hợp lệ. Không đổi cookie-encryption fuse và không sửa file trong thư mục cài đặt nguồn.

### Phạm vi kiểm chứng của hướng này

- Đã sửa và kiểm tra cấu trúc ASAR thật của gói macOS 26.11.20: giữ nguyên độ dài/offset và cập nhật hash của file guard.
- Đã chạy guard chính thức 26.11.20 trong một ứng dụng mẫu trên runtime Electron Windows lấy từ bộ cài 26.11.12: bản nguồn từ chối pipe, bản sao mở pipe thành công; file nguồn không đổi.
- Các kiểm tra tự động xác minh chỉ gỡ cấm pipe, không đổi các fuse khác, không ghi đè thư mục đích có sẵn và không sao chép thư mục profile.
- Đã khởi động bản sao của bộ cài **Windows 26.11.20.3672** trên máy thử: pipe kết nối, hook tìm thấy kho tin và nhận 13 bản ghi trong phiên. Bản cài gốc giữ nguyên hash EXE/ASAR. Chưa xác minh đầy đủ gửi/thu hồi trong chat mã hóa đầu cuối; runtime và profile trên máy khác vẫn cần kiểm tra riêng.

### Cách thử trên máy đang cài 26.11.20

Tải/cập nhật bản mới của công cụ rồi mở PowerShell trong thư mục có `prepare-runtime-copy.mjs`. Lệnh đầu **chỉ kiểm tra**, chưa ghi gì:

```powershell
$zaloSource = Join-Path $env:LOCALAPPDATA 'Programs\Zalo\Zalo-26.11.20'
node .\prepare-runtime-copy.mjs --source "$zaloSource"
```

Chỉ tiếp tục nếu có `inspectionOnly: true` và `recognizedGuard: true`. Nếu báo không nhận diện được guard/fuse/ASAR thì dừng và gửi thông báo lỗi; công cụ sẽ không đoán vị trí để vá.

Đóng Zalo trước bước sao chép để tránh cập nhật chương trình giữa lúc đang chép. Tạo bản sao vào một thư mục **mới**, nằm ngoài thư mục nguồn. Việc tạo bản sao là lựa chọn riêng qua `--create`:

```powershell
node .\prepare-runtime-copy.mjs --source "$zaloSource" --destination .\data\pc-copy-26.11.20 --create
```

Đợi kết quả có `complete: true`, rồi chạy **EXE của bản sao**:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Transport Pipe -ZaloExe .\data\pc-copy-26.11.20\Zalo.exe
```

Sau đó kiểm tra nhận tin/thu hồi theo phần 2. Nếu vẫn lỗi, giữ lại `data/zalo-pipe.log` và thông báo từ chương trình; không coi bản sao tạo xong là đã kết nối thành công.

Bản sao và manifest `zcap-runtime-copy.json` nằm trong `data/`, được Git ignore. Manifest lưu hash nguồn/đích để đối chiếu; launcher kiểm tra trạng thái hoàn tất và hash EXE/ASAR trước khi mở bản sao. Thư mục đích đã tồn tại sẽ bị từ chối thay vì ghi đè. Bản sao lỗi giữa chừng giữ trạng thái chưa hoàn tất và không được chạy. Chuẩn bị vài trăm MB đến hơn 1 GB dung lượng tùy gói Zalo.

Để quay về bản cài gốc, chạy `stop.ps1` rồi mở shortcut Zalo bình thường. Auto và task tự khởi động vẫn chọn bản cài gốc; không tự chuyển sang bản sao thử nghiệm.

Nguồn phân tích: [gói macOS 26.11.20 từ máy chủ Zalo](https://res-download-pc.zadn.vn/mac/ZaloSetup-universal-26.11.20.dmg), [Electron Fuses](https://www.electronjs.org/docs/latest/tutorial/fuses), [ASAR Integrity](https://www.electronjs.org/docs/latest/tutorial/asar-integrity). Gói macOS chỉ được đọc/phân tích trên máy Windows; không được coi là kiểm thử ứng dụng Windows.

## 4. Cập nhật từ bản cũ

1. Dừng console agent cũ bằng `Ctrl+C`. Nếu bản cũ đang chạy ẩn, dừng đúng tiến trình agent cũ của công cụ trước khi cập nhật.
2. Với bản Git, chạy:

```powershell
git pull --ff-only origin main
npm install
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Transport Pipe
```

Nếu Git báo có file đã sửa: lưu bản sửa riêng trước, không chạy lệnh reset/xóa để ép cập nhật.

Với bản ZIP: giải nén phiên bản mới vào thư mục riêng rồi chạy `npm install`. Nếu muốn giữ lịch sử, sao chép thư mục `data/` của bản cũ sang bản mới khi cả hai agent đã dừng. Không chia sẻ thư mục này vì chứa tin nhắn cá nhân.

Từ bản 1.1.0, launcher nhận diện agent theo đường dẫn script đầy đủ của chính thư mục dự án. Không tắt mọi tiến trình Node.js trên máy.

## 5. Dừng và chạy ngầm

Dừng agent console bằng `Ctrl+C`. Để dừng agent của thư mục này và mở Zalo PC bình thường:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\stop.ps1
```

Chạy pipe ngầm ngay:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\autostart.ps1 -Transport Pipe
```

Cài tự khởi động khi đăng nhập Windows, dùng chế độ Auto:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-autostart.ps1
```

Nếu đã đăng ký task từ thư mục cũ rồi chuyển công cụ sang thư mục mới, chạy lại script cài task tại thư mục mới.

Gỡ tự khởi động:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall-autostart.ps1
```

Gỡ task không tự xóa kho tin nhắn.

## 6. Xử lý lỗi

### `refusing to start, disallowed switch: remote-debugging-port, remote-allow-origins`

Đây là Zalo từ chối cờ khởi động TCP. Đổi cổng, cài lại npm hoặc mở firewall không giải quyết việc từ chối cờ. Dùng lệnh `-Transport Pipe` ở phần 2.

### `CDP_PIPE_BLOCKED`

Ứng dụng cũng từ chối cờ pipe. Trường hợp này đã được báo cáo trên Zalo 26.11.20. Xem phần thử nghiệm bản sao ở trên; chưa có kết quả chạy toàn bộ bản Windows này được xác minh trong dự án.

Để tái hiện và sửa đúng bản này, cần bộ cài tương ứng hoặc bản nén thư mục chương trình `%LOCALAPPDATA%\Programs\Zalo\Zalo-26.11.20` của máy gặp lỗi. Không gửi thư mục `ZaloData`, kho `data/` của công cụ, cookie hay thông tin đăng nhập. Chỉ log lỗi không đủ để xác định cách thay thế cơ chế kết nối bị chặn.

Không tự hạ phiên bản trên dữ liệu đang dùng. Quy trình thử nghiệm chỉ đổi bản sao mới và được chọn riêng qua `--create`; không tự tắt kiểm tra toàn vẹn của bản cài nguồn.

### `CDP pipe timeout: Browser.getVersion` hoặc `Zalo pipe exited`

Zalo chưa chấp nhận kết nối hoặc tiến trình đã đóng. Dừng agent cũ, chờ Zalo đóng hết rồi chạy lại một lần bằng `-Transport Pipe`. Nếu lặp lại, gửi phiên bản Zalo và log khởi động; cần phân tích log trước khi thử tiếp.

### `EADDRINUSE` / dashboard không mở được

Cổng dashboard đang được dùng. Dừng agent cũ hoặc chọn cổng khác:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Transport Pipe -ViewerPort 9335
```

Sau đó mở [http://localhost:9335](http://localhost:9335).

### Đã kết nối nhưng số tin phiên hiện tại vẫn là 0

Mở một cuộc trò chuyện và đợi tin nhắn tải xong. Chỉ các tin đã được hook quan sát mới có bản gốc để đối chiếu. Tin đã thu hồi trước khi bật tool có thể không khôi phục được.

Nếu `msg-store-found` không xuất hiện dù chat đã tải xong, cấu trúc renderer có thể đã đổi. Ghi lại phiên bản Zalo và log để sửa adapter.

### Vị trí log

- Pipe: `data/zalo-pipe.log`.
- Khởi động TCP: `data/zalo-start.stdout.log`, `data/zalo-start.stderr.log`.
- Chạy ngầm: `data/autostart.log`, `data/agent.log`, `data/agent.err.log`.

Log có thể chứa dữ liệu cá nhân. Che nội dung tin nhắn, tên người dùng và mã định danh trước khi chia sẻ.

## 7. Kiểm thử

Kiểm tra tự động, dùng fixture và socket loopback; không gửi tin nhắn thật:

```powershell
npm test
npm run test:startup
npm run test:ports
```

Kiểm tra trực tiếp sau khi đã chạy tool và mở một hội thoại:

```powershell
node .\tests\live-smoke.mjs
```

Kiểm tra live chỉ in trạng thái, phiên bản và số lượng. Với pipe, nó yêu cầu có bản ghi nhận trong phiên hiện tại, không lấy số tin cũ trên đĩa làm bằng chứng. Để xác minh thu hồi thật, làm đầy đủ các bước gửi/thu hồi ở phần 2.

Kiểm tra UI dành cho người phát triển (cần Microsoft Edge; chỉ dùng dữ liệu giả, không kết nối Zalo):

```powershell
npm install --no-save --package-lock=false playwright@1.65.2
npm run test:ui
```

Playwright chỉ phục vụ kiểm thử, không cần cài để chạy công cụ. Có thể đặt `ZCAP_PLAYWRIGHT_MODULE` tới file `playwright/index.mjs` trong môi trường kiểm thử riêng.

## 8. Dữ liệu và giới hạn

### Tin đã thu hồi trước khi bật công cụ

Trong chế độ CDP, mở một chat và tải phần lịch sử cần xem. Tool ghi nhận tin có `msgType=20` là sự kiện `HISTORY_RECALL`, đối chiếu bằng đúng `msgId` với bản gốc trong kho lưu. Nếu bản gốc cùng ID được quan sát về sau, dashboard đối chiếu lại khi tải dữ liệu; không cần tạo sự kiện thu hồi giả và không gửi thông báo desktop hàng loạt khi mở lịch sử. Mở lại cùng tin không tạo thêm sự kiện trùng ID.

Kiểm tra trực tiếp Windows 26.11.20 đã nhận diện lại 1 tin thu hồi cũ qua `connection.historyRecallsObserved`; sự kiện đã có trong kho nên tổng số không tăng. Bản gốc của tin đó vẫn thiếu, không được tính là khôi phục thành công.

Nếu chỉ còn dòng “Tin nhắn đã được thu hồi”, dashboard báo thiếu bản gốc. Các file DB cục bộ được kiểm tra trên máy thử có dấu hiệu mã hóa, chưa có adapter đọc/giải mã độc lập cho chúng. Bản gốc đã bị xóa khỏi mọi nguồn và không có bản sao/khóa phù hợp thì không thể khôi phục bằng chức năng này. Các kiểm tra fixture về đối chiếu lại bản gốc không phải bằng chứng đã tìm lại được một tin cũ ngoài thực tế.

- Tin nhắn và media được lưu trong `data/`, được Git ignore. Agent có thể tải media từ URL trong tin nhắn; dashboard chỉ lắng nghe trên `127.0.0.1`.
- Nội dung đầy đủ đã quan sát được giữ để đối chiếu thu hồi. Preview sidebar chỉ là phần xem trước, có thể bị cắt ngắn; bản ghi sidebar có thể trùng một sự kiện đã bắt theo `msgId`.
- Không bảo đảm khôi phục media đã mất cache hoặc nội dung chưa từng được ghi nhận.
- `npm run clean` xóa kho tin, media và log theo `sanitize.ps1`. Chỉ chạy khi thực sự muốn xóa dữ liệu.
- Các launcher cấu hình transport/đường dẫn cho agent. `npm start` chạy agent trực tiếp và mặc định dùng TCP; không tự khởi động Zalo. Dự án không tự nạp `.env`.
- Công cụ dành cho tài khoản của chính người dùng trên máy đó. Cấu trúc nội bộ và khả năng CDP của Zalo có thể thay đổi theo phiên bản.

## Các file chính

- `start.ps1`: khởi chạy tương tác và tự chọn transport.
- `autostart.ps1`: khởi chạy agent ẩn.
- `start-mitm.ps1`: mở Zalo PC gốc qua proxy riêng, quản lý CA tạm thời.
- `mitm-startup.ps1`: kiểm tra môi trường và tìm bản cài Zalo đầy đủ trên máy hiện tại.
- `mitm-transport.mjs`, `mitm_addon.py`, `mitm_wire.py`: proxy, IPC và bộ đọc envelope/tin nhắn.
- `mitm_ca.py`, `requirements-mitm.txt`: tạo CA riêng và khai báo phụ thuộc Python.
- `cdp-startup.ps1`: kiểm tra khởi động và quản lý agent của thư mục dự án.
- `cdp-pipe.mjs`: CDP qua pipe, định tuyến lệnh và sự kiện theo session.
- `prepare-runtime-copy.mjs`, `runtime-copy.mjs`: kiểm tra và tạo bản sao PC thử nghiệm, chỉ khi chọn `--create`.
- `capture-agent.mjs`: thu thập, lưu kho, tải media và phục vụ dashboard.
- `viewer.html`: giao diện dashboard cục bộ, không dùng CDN hay thư viện giao diện bên ngoài.
- `recall-originals.mjs`: đối chiếu bản gốc cùng ID và loại sự kiện thu hồi trùng.
- `hook.js`: quan sát kho tin nhắn và hiển thị overlay trong Zalo PC.
- `tests/`: fixture, kiểm tra hồi quy và kiểm tra live.


## Archive API 1.4

`GET /api/stats` returns an instance-scoped `revision`, `seenRevision`, `unread`, and storage health. Clients poll stats and request a data page only when needed. Archive search caches its projected rows until the revision changes; filtering/sorting remain in memory. This is not a disk-backed full-text index.

`GET /api/recalled` accepts `limit` (default 100, max 500), `offset`, `q`, `from`, `to`, `conversation`, `kind`, `state`, `unread=1`, `time=sent|recall` and `sort`. The response includes `recalls`, `total`, `unread`, and keys seen on that page. Each item carries a stable `recallKey`. `GET /api/search` additionally returns `total` and accepts `offset`. Existing item fields remain available; consumers requiring the full archive must paginate.

Mutation routes `/api/read`, `/api/media/retry`, `/api/storage/retry`, `/api/storage/settings`, `/api/storage/clean` require same-origin JSON POST and the `X-Zcap-Update-Token` from `/api/update/status`. `/api/restore` requires the same origin/token with `application/octet-stream`; it streams a gzip upload into a bounded staging parser. `/api/backup` streams the archive gzip; `/api/storage` returns storage usage. Archive management rejects overlapping maintenance operations. Read synchronization is scoped to the same agent/data folder.

JSONL writes batch up to 250 pending records, sync each batch to disk, retain failed batches, and bound each writer to 10,000 queued records. On overflow, the UI reports an error and explicit storage retry writes the in-memory archive again. A forced process kill or power failure before persistence can still lose pending records; normal SIGINT/SIGTERM attempts to flush them. This does not make JSONL transactional.
