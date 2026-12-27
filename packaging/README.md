# Build EXE Windows

Bộ phát hành là EXE tự giải nén theo tài khoản Windows, kèm Node.js 24 LTS và thư viện đã khóa trong `package-lock.json`. Giao diện cửa sổ dùng Microsoft Edge có sẵn. Người tải EXE không cần cài Node/npm/Git.

## Build

Cần Windows x64, Git, Node/npm, Windows PowerShell 5.1 và trình biên dịch .NET Framework C# tại `%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe`.

```powershell
npm ci --ignore-scripts
npm test
npm run test:startup
npm run test:ports
powershell -NoProfile -ExecutionPolicy Bypass -File tests/desktop-setup.Tests.ps1
npm run audit:public
npm run audit:history
powershell -NoProfile -ExecutionPolicy Bypass -File packaging/build.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File packaging/verify.ps1
```

Build từ commit đã kiểm tra, gồm tất cả tệp cần phát hành đã được Git theo dõi. Script lấy nguồn theo allowlist từ `git ls-files`; tệp chưa theo dõi không được tự đưa vào EXE. Không sao chép `data/`, `.git`, profile hoặc môi trường Python.

Mặc định script chọn Node.js 24 LTS từ danh sách bản phát hành chính thức, tải ZIP Windows x64 và đối chiếu `SHASUMS256.txt` trước khi nhúng. Có thể cố định/tái sử dụng ZIP chính thức:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File packaging/build.ps1 -NodeVersion v24.X.Y -RuntimeArchive D:\Build\node-v24.X.Y-win-x64.zip
```

Thay `v24.X.Y` bằng phiên bản thực tế có trên máy chủ chính thức. Dependency production cài bằng `npm ci --omit=dev --ignore-scripts` và phải vượt qua `npm audit`. Script không tải hoặc đóng gói Zalo.

### Biến thể phát hành

```powershell
# Bản official-only: chỉ dò Zalo PC chính thức, không kèm mã capture/MITM.
powershell -NoProfile -ExecutionPolicy Bypass -File packaging/build.ps1 -OfficialOnly
# Bản advanced: như official-only nhưng gói kèm Python nhúng + mitmproxy để bật MITM trong app.
powershell -NoProfile -ExecutionPolicy Bypass -File packaging/build.ps1 -Advanced
```

`-OfficialOnly` và `-Advanced` loại trừ nhau; EXE có hậu tố `-Official`/`-Advanced`, mỗi bản cài vào thư mục riêng (`1.5.0-official.2`, `1.5.0-advanced.1`) để không đụng nhau. Bản `-Advanced` tải CPython nhúng (đối chiếu SHA256 như Node), bật site-packages, bootstrap pip rồi cài đúng pin `mitmproxy==12.3.1`/`pyasn1==0.6.5` vào `runtime-mitm/`. Để build offline hoàn toàn, tải sẵn wheel và truyền `-MitmproxyWheelDirectory`; cố định bản Python bằng `-PythonEmbedVersion`/`-PythonEmbedSha256`. `release.json` ghi `distribution` là `desktop`/`official`/`advanced`.

## Xác minh

`verify.ps1` chạy chính EXE bằng `--self-test` trong thư mục thử có khoảng trắng và tiếng Việt, so SHA-256 từng tệp giải nén, kiểm tra không có dữ liệu/khóa/log riêng, parse launcher PowerShell và chạy các bộ kiểm thử API, sao lưu, HTTP, giải mã ảnh, lịch sử và runtime copy bằng Node đã nhúng.

Lần giải nén thứ hai phải giữ nguyên một tệp dữ liệu giả lập đã tạo. Kiểm thử không gửi tin, không đăng nhập hay kết nối tài khoản Zalo thật. Kết quả này không chứng minh tương thích với mọi bản Zalo hoặc thu hồi E2EE trên bản đóng gói.

## Đầu ra và phát hành

Tệp tạo trong `dist/` đã được Git ignore:

- `ZaloRecall-1.5.0-Windows-x64.exe`: chương trình cho người dùng.
- `HUONG-DAN.txt`: hướng dẫn cài, nâng cấp và gỡ.
- `SHA256SUMS.txt`: SHA-256 của EXE.
- `build-report.json`, `verification-report.json`: báo cáo cục bộ chứa đường dẫn máy build, **không tải lên release**.

Chỉ tải ba tệp đầu lên GitHub Releases, gắn tag cùng commit ghi trong `release.json` nằm trong payload. Giữ cả mã nguồn, hướng dẫn và checksum ở cùng bản phát hành. EXE hiện chưa được ký mã.

Phiên bản 1.5.0 cài vào `%LOCALAPPDATA%\Programs\ZaloRecall\1.5.0-desktop.1`. Mỗi phiên bản có kho riêng; nâng cấp bằng xuất/nhập `.zcap.gz`, không tự chép cấu hình hoặc khóa. Launcher tạo bản sao Zalo trên máy sau khi người dùng chọn; bản cài Zalo gốc được giữ nguyên. Xem [README](../README.md) và `HUONG-DAN.txt`.
