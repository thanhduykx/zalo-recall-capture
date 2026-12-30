# Tham chiếu kỹ thuật Zalo Recall 1.5.0

Tài liệu cho người chạy mã nguồn, tự build hoặc chẩn đoán kết nối. Nếu chỉ sử dụng ứng dụng, xem [README](../README.md) và tải EXE từ [Releases](https://github.com/thanhduykx/zalo-recall-capture/releases/latest).

## 1. Thành phần và dữ liệu

- `capture-agent.mjs`: quản lý kết nối Zalo PC, nhận bản ghi và phục vụ HTTP trên loopback.
- `hook.js`, `cdp-messages.mjs`: đọc kho tin sau xử lý trong renderer và quan sát bản tin socket được hỗ trợ. Không tự gửi tin thay người dùng.
- `ghost.mjs`: cài đặt Chế độ bóng (ẩn đã xem / đang nhập / hoạt động); `capture-agent.mjs` đẩy sang `hook.js` qua `window.__zcapSetConfig`, lưu ở `data/ghost-settings.json`.
- `history-session.mjs`: đọc phiên của tài khoản đang đăng nhập qua CDP sẵn có, không sửa module hoặc ghi khóa vào log/kho.
- `history-cache.mjs`: sao chép chỉ mục `ftsm_<uid>.db`, mở bản sao read-only bằng SQLite/SQLCipher của runtime Zalo và dọn tệp sau khi đóng database. Không sửa database gốc.
- `archive-storage.mjs`, `archive-backup.mjs`: ghi JSONL có hàng đợi, sao lưu và nhập bổ sung.
- `viewer.html`: dashboard dùng chung cho trình duyệt và cửa sổ Edge app.
- `runtime-copy.mjs`, `prepare-runtime-copy.mjs`: kiểm tra và tạo bản sao chương trình khi bản Zalo chặn pipe.
- `packaging/`: build EXE và xác minh payload.

`data/` chứa tin nhắn, media, profile, cấu hình và log riêng của máy. Các tệp `.example.jsonl` trong Git là fixture tự tạo. Bản sao lưu không chứa khóa/chứng chỉ, profile hay toàn bộ cache gốc của Zalo. Không công khai dữ liệu runtime.

## 2. Chọn cách khởi chạy

### EXE dành cho người dùng

Xem [cài đặt](../README.md#cài-và-sử-dụng). Launcher dò bản Zalo mới nhất theo phiên bản số; khi không tìm được, người dùng chọn EXE. Thiết lập lưu cấu hình riêng theo máy, tạo shortcut Desktop và khởi động agent với Node đã nhúng.

### Mã nguồn, bản Zalo có hỗ trợ CDP

```powershell
npm ci --ignore-scripts
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1
```

Auto thử cách kết nối theo phiên bản. Có thể chỉ định EXE và pipe:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Transport Pipe -ZaloExe 'D:\Apps\Zalo\Zalo.exe'
```

Bản Zalo từ chối cả TCP/pipe sẽ báo `disallowed switch`; đổi cổng hoặc chạy lặp không giải quyết được chính sách này.

### Bản sao Zalo PC khi kết nối bị chặn

Chọn thư mục phiên bản có `Zalo.exe` và `resources/app.asar`. Lệnh đầu chỉ kiểm tra; lệnh có `--create` mới ghi một thư mục mới riêng:

```powershell
node .\prepare-runtime-copy.mjs --source 'D:\Apps\Zalo\Zalo-26.11.20'
node .\prepare-runtime-copy.mjs --source 'D:\Apps\Zalo\Zalo-26.11.20' --destination 'D:\Tools\ZaloRecallRuntime' --create
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Transport Pipe -ZaloExe 'D:\Tools\ZaloRecallRuntime\Zalo.exe'
```

Không dùng thư mục đích đã có. Bộ chuẩn bị kiểm tra định dạng, giới hạn chỉnh sửa đúng policy pipe và tính lại integrity cần thiết; ghi manifest checksum. Launcher kiểm tra manifest trước khi chạy. Định dạng lạ bị từ chối thay vì vá theo phỏng đoán.

Bản cài gốc không bị sửa. Chữ ký của bản sao có thể không còn hợp lệ vì EXE/ASAR đã thay đổi. Dùng thêm dung lượng và có thể cần tạo lại sau khi Zalo nâng cấp. Không sao chép profile/tài khoản từ máy tác giả và không chuyển sang Zalo Web.

## 3. Desktop và chạy cùng Windows

Với bản mã nguồn và một EXE đã kết nối pipe thành công:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-desktop.ps1 -ZaloExe 'D:\Tools\ZaloRecallRuntime\Zalo.exe' -RunAtLogon
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-desktop.ps1
```

`-RunAtLogon` tạo shortcut Startup trong tài khoản hiện tại; mặc định chạy nền. Thêm `-OpenAtLogon` để mở cả cửa sổ. `start-desktop.ps1 -NoWindow` chỉ khởi động nền. Gỡ Startup bằng `uninstall-autostart.ps1`.

Bản EXE chưa cung cấp thiết lập Startup tự động. Không dùng trực tiếp shortcut PowerShell của bản nguồn cho bản EXE nếu chưa bảo đảm PATH có Node nhúng; shortcut Desktop do EXE tạo trỏ về launcher EXE.

Cửa sổ Edge app và web dùng chung agent/kho. Thoát riêng cửa sổ hoặc biểu tượng khay không dừng agent. `stop.ps1` dừng agent của thư mục hiện tại và khởi động lại Zalo bình thường. Script này đóng các tiến trình Zalo, nên lưu thao tác đang làm trước khi chạy.

## 4. Lịch sử và thu hồi

Mỗi yêu cầu lịch sử đọc lại mã tài khoản/khóa phiên hiện tại; không dùng khóa cũ khi chưa có phiên đăng nhập. Không chọn ngẫu nhiên một account hoặc file FTS khác nếu database đúng tài khoản không tồn tại. Tab tự thử lại theo chế độ Tự làm mới, kể cả khi revision kho archive không đổi.

Chỉ mục FTS chứa văn bản đã chuẩn hóa; không bảo đảm giữ đầy đủ dấu câu/định dạng gốc. Dashboard lấy tối đa 500 tin cho mỗi truy vấn. Chỉ mục này khác kho JSONL của Recall và không được tự nhập toàn bộ vào bản sao lưu.

Đường CDP có thể đọc tin mà Zalo đã xử lý để hiển thị; điều đó không có nghĩa ứng dụng tự giải mã độc lập Signal/Sync2. Tin thu hồi chỉ được coi có bản gốc khi đối chiếu đúng ID và có nội dung hợp lệ. Sidebar preview được gắn nhãn riêng, có thể bị cắt.

Ảnh JXL được chuyển qua worker; file đính kèm được tải theo luồng, tối đa 128 MiB/tệp và ba lượt đồng thời. Cache ảnh chuyển đổi mặc định 512 MiB, có thể dọn lại. Không truy cập nội dung trang web chỉ vì người dùng gửi một URL.

### Chế độ bóng (Ghost)

Quan sát trên Zalo PC 26.12.20 (bundle renderer `compact-app-pc`): xác nhận đã đọc là các yêu cầu HTTP POST `/api/message/seen`, `/api/message/seenv2`, `/api/group/seen`, `/api/group/seenv2`, `/api/e2ee/pc/t/message/seen`, `/api/e2ee/pc/t/group/seen`; đang nhập là `/api/message/typing`, `/api/group/typing`; nhịp hoạt động là khung WebSocket `PING_ACTIVE` (cmd 4). `hook.js` bọc `XMLHttpRequest`/`fetch`/`WebSocket` trong trang renderer và, khi bật, trả lời giả lập `{"error_code":0,…}` (HTTP 200) cho các POST đó, hoặc bỏ khung cmd 4. Khi `seenDelaySeconds > 0`, POST đã xem gốc được xếp hàng và phát lại bằng XHR/fetch gốc (bỏ qua wrapper) sau N giây; `beforeunload` cố gửi nốt phần còn lại. `window.__zcapFlushDelayedSeen()` gửi ngay các yêu cầu đang chờ. Không có thay đổi nào ở phía máy chủ; nếu Zalo đổi đường dẫn, bộ đếm và luồng `ghost` ở tab Hoạt động sẽ không tăng. Cài đặt lưu ở `data/ghost-settings.json` (boolean + số giây 0–3600); không hỗ trợ ở chế độ MITM.

## 5. HTTP cục bộ và sao lưu

Dashboard bind loopback, kiểm tra Host/Origin; thao tác ghi dùng token phiên. Token dùng cục bộ không được coi là cơ chế ngăn phần mềm khác chạy cùng tài khoản Windows. Bản ghi và media không được ứng dụng mã hóa toàn bộ trên đĩa.

Khôi phục kiểm tra gzip, đường dẫn và SHA-256 media trong vùng tạm trước khi nhập; giới hạn dữ liệu sau giải nén 2 GiB, 1.000.000 bản ghi và 2 MiB mỗi dòng. Nhập bổ sung giữ bản có sẵn theo ID, thêm nội dung/media còn thiếu và tránh nhân đôi. Lỗi ghi trong lúc nhập có thể để lại phần đã nhập; xử lý dung lượng/quyền ghi rồi nhập lại cùng bản sao lưu.

Bản EXE dùng trang GitHub Releases để nâng cấp bằng tải lại và sao lưu/khôi phục. Bản Git dùng fast-forward trên `main`, kiểm tra xung đột trước khi thay mã, không reset dữ liệu. Không tự đổi phương thức kết nối hoặc cài CA trong cập nhật.

## 6. MITM và CA trên Zalo PC gốc

Đây là đường nâng cao riêng, không tự bật trong EXE. Cần Python 3.12+ và môi trường thư viện riêng:

```powershell
python -m venv .venv-mitm
.\.venv-mitm\Scripts\python.exe -m pip install -r requirements-mitm.txt
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-mitm.ps1 -CheckOnly -PythonExe .\.venv-mitm\Scripts\python.exe
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-mitm.ps1 -TrustCA -PythonExe .\.venv-mitm\Scripts\python.exe
```

Chỉ thêm `-TrustCA` khi muốn tin cậy CA của riêng công cụ trong `CurrentUser/Root`. Proxy bind loopback, đặt cho tiến trình Zalo; không đổi proxy toàn hệ thống, không tắt xác thực TLS upstream. CA ở kho Windows không bị giới hạn riêng cho Zalo, nên không chia sẻ private key.

Kết thúc bằng Ctrl+C để khối dọn dẹp dừng proxy/agent, gỡ CA mà chính lần chạy vừa thêm và mở lại Zalo không có proxy. Nếu tắt cưỡng bức hoặc mất điện, dọn dẹp có thể không chạy. Sau khi dừng bằng `stop.ps1`, chỉ gỡ đúng thumbprint đọc từ chứng chỉ công cụ:

```powershell
$caFile = Join-Path $PWD 'data\mitm\ca\mitmproxy-ca-cert.cer'
$ownCA = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($caFile)
Remove-Item -LiteralPath "Cert:\CurrentUser\Root\$($ownCA.Thumbprint)"
```

Không xóa hàng loạt chứng chỉ theo tên. Không chép `.venv-mitm`, CA/private key hoặc `data/` sang máy khác.

### 6.1. Bản Advanced: bật/tắt MITM trong app

Bản `-Advanced` (build bằng `packaging/build.ps1 -Advanced`) biến đường thủ công ở trên thành nút bấm trong app, cho máy mà Zalo PC chặn debug (`reason=official-debugging-blocked`). Khác biệt so với `start-mitm.ps1`:

- Gói kèm Python nhúng + `mitmproxy==12.3.1`, `pyasn1==0.6.5` trong `runtime-mitm/` (xem `requirements-mitm.txt`); không cần người dùng cài Python. Mã giải mã Python (`mitm_addon.py`, `mitm_wire.py`, `mitm_ca.py`) giữ nguyên để rủi ro thấp nhất.
- Agent (`capture-agent.mjs`) chỉ ở bản Advanced mở hai endpoint loopback, đều kiểm Host/Origin (qua `protectLocalHandler`) và `x-zcap-update-token` như các endpoint đặc quyền khác, chỉ chạy trên Windows:
  - `POST /api/mitm/enable`: khởi chạy proxy bằng `MitmTransport` (Python nhúng), sinh CA qua `mitm_ca.py`, rồi `mitm-control.ps1 -Action Enable` tin cậy CA vào `CurrentUser\Root` (theo file), xác minh chữ ký `Zalo.exe` (VNG GROUP JSC), dừng và mở lại đúng Zalo đó kèm `--proxy-server=http://127.0.0.1:<port>`.
  - `POST /api/mitm/disable`: `mitm-control.ps1 -Action Disable` dừng Zalo, gỡ CA **đúng theo thumbprint** (đường dẫn `Cert:\CurrentUser\Root\<thumbprint>`, không bao giờ theo tên `mitmproxy`), mở lại Zalo không proxy, rồi dừng proxy.
- Viewer chỉ gọi `enable` sau khi người dùng đọc và đồng ý hộp xác nhận (nêu rõ việc cài CA, chặn TLS, khởi động lại Zalo). Không bao giờ tự bật ngầm.
- Vòng đời bền thay cho mô hình Ctrl+C: trạng thái (thumbprint, cổng proxy, `zaloExe`, `addedCert`) lưu ở `data/mitm/advanced-state.json`; `SIGINT`/`SIGTERM` chạy dọn dẹp đầy đủ; và nếu tiến trình chết cứng, lần khởi động sau phát hiện trạng thái còn sót (proxy cũ đã chết) sẽ gỡ CA theo thumbprint và mở lại Zalo sạch — không để CA sót hay Zalo kẹt trỏ vào proxy chết. Enable thất bại cũng tự rollback như vậy.

Kiểm thử: `npm test` bao gồm `tests/advanced-mitm.test.mjs` (gating endpoint theo marker/Origin/token). Kiểm thử gỡ CA đúng thumbprint (không theo tên) chạm `CurrentUser\Root` nên là opt-in: `$env:ZCAP_CERT_TEST='1'; npm run test:mitm-control`.

MITM đã quan sát được HTTPS/WebSocket và tin mới trên 26.11.20.3672 trong kiểm tra trước đây; chưa xác nhận đầy đủ gửi → lưu → thu hồi theo đúng ID trên đường này. Proxy sẵn sàng/HTTPS tăng không chứng minh đã đọc được tin; E2EE lớp ứng dụng có thể vẫn không giải mã được. MITM không có overlay renderer hoặc cơ chế tự lấy lịch sử qua CDP.

## 7. Kiểm thử

```powershell
npm test
npm run test:startup
npm run test:ports
powershell -NoProfile -ExecutionPolicy Bypass -File tests/desktop-setup.Tests.ps1
npm run audit:public
npm run audit:history
```

UI dùng Playwright trong môi trường kiểm thử riêng. Cài một phiên bản phù hợp bằng `npm install --no-save --package-lock=false playwright`, rồi chạy `npm run test:ui`; không thêm Playwright vào dependency production. Có thể trỏ `ZCAP_PLAYWRIGHT_MODULE` đến `index.mjs` của bản Playwright đã cài. Test dùng dữ liệu tự tạo và không gửi tin Zalo.

Kiểm thử MITM:

```powershell
npm run test:mitm
npm run test:mitm-startup
```

Kiểm thử trực tiếp khi đường MITM đang chạy, chỉ khi có tin thử do bạn kiểm soát:

```powershell
$env:ZCAP_EXPECT_RECALLED_TEXT = 'NOI DUNG THU DUY NHAT'
node .\tests\live-smoke.mjs
Remove-Item Env:ZCAP_EXPECT_RECALLED_TEXT
```

Chỉ `recallCheckPassed: true` mới xác nhận trùng nội dung và ID của tin đã thu hồi. Không tái dùng nội dung của phiên cũ để kết luận cho phiên mới. Kiểm thử EXE tách riêng tại [packaging/README.md](../packaging/README.md).
