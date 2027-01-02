# Chế độ bóng (Ghost) — danh sách tính năng, API và bản kế hoạch iOS

Tài liệu này gom (1) các tính năng "gian lận" đang có trong Zalo Recall, (2) các endpoint HTTP của agent, (3) bản tóm tắt giao thức Zalo đã quan sát thật trên Zalo PC 26.12.20 và (4) **prompt mẫu để dán cho ChatGPT** yêu cầu làm tính năng tương tự trên iOS.

## 1. Tính năng "gian lận" hiện có

| Tính năng | Cách hoạt động | Hiệu quả |
|---|---|---|
| **Ẩn đã xem (hideSeen)** | Chặn POST `…/seen`, `…/seenv2` (1-1, nhóm, E2EE) ngay trong renderer, trả response giả 200 `{"error_code":0}` | Người gửi không bao giờ thấy “Đã xem” |
| **Trì hoãn đã xem (seenDelaySeconds 0–3600)** | Request đã xem gốc được giữ lại rồi phát lại đúng request đó sau N giây (`seen-replay`), `beforeunload` cố gửi nốt | Đọc ngay nhưng “Đã xem” chỉ hiện sau N giây |
| **Ẩn đang nhập (hideTyping)** | Chặn POST `…/typing` | Người khác không thấy “đang gõ…” |
| **Ẩn hoạt động (hideOnline, thử nghiệm)** | Bỏ khung WebSocket `PING_ACTIVE` (cmd 4) | Giảm dấu hiệu “đang hoạt động” |
| **Chống thu hồi (anti-recall overlay)** | Hook vào store/renderer, lưu bản gốc theo msgId; khi tin bị thu hồi thì hiện lại nội dung trong bong bóng Zalo + lưu vào kho | Đọc được tin đã bị thu hồi |
| **Bắt tin nền & thu hồi history** | Quét store + quan sát WS; tin thu hồi khi app tắt được đánh dấu `HISTORY_RECALL` và (nếu FTS còn) tự lấp bản gốc từ `data/names.jsonl`-style index (`zalo-fts`) | Ít tin “Thiếu bản gốc” |
| **Bộ đếm & audit** | Mỗi lần chặn tăng bộ đếm trong Cài đặt, ghi luồng `ghost` ở tab Hoạt động, huy hiệu 👻 cạnh trạng thái kết nối | Kiểm chứng được đang chặn thật |
| **Lớp dự phòng CDP Fetch** | Nếu wrapper XHR/fetch bị vô hiệu ở bản Zalo mới, agent chặn ở tầng mạng qua CDP (kể cả request từ worker) | Chống “vô hiệu” khi Zalo đổi kiến trúc |

## 2. API của agent (localhost:9333)

| Endpoint | Ý nghĩa |
|---|---|
| `GET /api/stats` | Trạng thái kết nối, `ghost: {hideSeen, hideTyping, hideOnline, seenDelaySeconds, supported, stats:{suppressedSeen, suppressedTyping, suppressedOnline, lastAt}}` |
| `POST /api/ghost` | Đặt cấu hình bóng: `{"hideSeen":bool,"hideTyping":bool,"hideOnline":bool,"seenDelaySeconds":0..3600}` (cần token `X-Zcap-Update-Token`, lấy từ `GET /api/update/status`) |
| `GET /api/recalled`, `/api/search`, `/api/media-cache`, `/api/conversations`, `/api/reactions`, `/api/events`, `/api/flows`, `/api/history`, `/api/files` | Dữ liệu kho/thu hồi/hoạt động/lịch sử |
| `POST /api/read` | Đánh dấu tin thu hồi đã đọc |
| `POST /api/settings/startup` | Bật/tắt chạy nền khi đăng nhập Windows |
| `GET/POST /api/storage*`, `/api/backup`, `/api/restore` | Dung lượng, sao lưu/khôi phục |
| `GET /api/update/status`, `POST /api/update/check|apply` | Cập nhật |

## 3. Giao thức Zalo đã quan sát (Zalo PC 26.12.20)

- **Đã xem (HTTP POST, form-urlencoded `params=<AES>`):**
  - `/api/message/seen`, `/api/message/seenv2` (chat domain `tt-chat*.zalo.me`)
  - `/api/group/seen`, `/api/group/seenv2` (`tt-group*.zalo.me`)
  - `/api/e2ee/pc/t/message/seen`, `/api/e2ee/pc/t/group/seen` (domain E2EE)
- **Đang nhập:** `/api/message/typing`, `/api/group/typing`
- **Đã nhận (giữ nguyên, đừng chặn):** `/api/message/delivered(,v2)`, `/api/group/delivered(,v2)`, `…/e2ee/…/delivered`
- **Không cần chặn:** `/api/subtab/seen` (badge tab), `/api/preloadconvers/get-last-seen`
- **Response chuẩn:** HTTP 200 + JSON `{"error_code":0,"error_message":"","data":…}`; client chấp nhận `data:null`.
- **WebSocket** `wss://ws*.chat.zalo.me/`: khung nhị phân `[ver=1][cmd uint16 LE][subCmd][JSON]`; `PING`=2, `PING_ACTIVE`=4 (nhịp “đang hoạt động”), tin nhắn 501/521, seen-status 502/522 (server→client).
- Client xác nhận đã đọc **không đi qua WebSocket** mà đi qua HTTP POST ở trên.

## 4. Prompt mẫu dán cho ChatGPT (làm trên iOS)

```text
Bạn là lập trình viên iOS (Swift/SwiftUI). Hãy giúp tôi xây dựng tính năng “Ẩn đã xem / Ẩn đang nhập” cho ứng dụng Zalo trên iPhone, tương tự một chế độ ghost. Bối cảnh đã được reverse-engineer từ Zalo PC:

- Khi người dùng mở/một tin mới tới và được đọc, Zalo gửi các POST HTTPS (form-urlencoded, body `params=<AES>`):
  * 1-1:  https://tt-chat*.zalo.me/api/message/seen và /api/message/seenv2
  * Nhóm: https://tt-group*.zalo.me/api/group/seen và /api/group/seenv2
  * E2EE:  https://<e2ee-domain>/api/e2ee/pc/t/message/seen và /api/e2ee/pc/t/group/seen
- Khi người dùng đang gõ: POST …/api/message/typing (1-1) hoặc /api/group/typing (nhóm).
- “Đã nhận” (delivered) đi qua /api/message/delivered(,v2), /api/group/delivered(,v2), /api/e2ee/…/delivered — KHÔNG được chặn.
- /api/subtab/seen chỉ là badge tab, không cần chặn.
- Server chỉ cần nhận HTTP 200 + JSON {"error_code":0,"error_message":"","data":null} là client coi như thành công (không retry).
- Trên Zalo PC tôi chặn bằng cách bọc XMLHttpRequest/fetch trong renderer và (dự phòng) chặn tầng mạng; URL match theo PATH, bỏ qua query, chỉ áp dụng cho POST.

Yêu cầu:
1. Kiến trúc đề nghị cho iOS (không jailbreak): NetworkExtension content-filter/VPN cục bộ hoặc proxy MITM cài CA riêng cho Zalo; nếu Zalo pin certificate thì đề xuất phương án thay thế (ví dụ DNS/tunnel chặn theo SNI + heuristic, hoặc jailbreak tweak hook NSURLSession như phương án B tôi mô tả dưới).
2. Triển khai module `GhostFilter` với规则:
   - match PATH bằng regex: ^/api/(message|group)/seen(v\d+)?$ , ^/api/e2ee/.*/seen(v\d+)?$ , ^/api/(message|group)/typing(v\d+)?$
   - chỉ chặn method POST; mọi request khác cho qua.
   - Chế độ: (a) chặn vĩnh viễn, (b) trì hoãn N giây rồi chính request gốc được phát lại, (c) tắt.
3. UI SwiftUI: toggle Ẩn đã xem / Ẩn đang nhập / Ẩn hoạt động, slider trì hoãn 0–3600 giây, bộ đếm số request đã chặn (giống dashboard Zalo Recall), thông báo khi bật/tắt.
4. Phương án B (jailbreak/tweaked, Theos): hook `[NSURLSession dataTaskWithRequest:completionHandler:]` và `NSURLSessionDataTask resume` của bundle Zalo; nếu URL khớp rule ở trên thì không gửi đi, gọi completionHandler với NSHTTPURLResponse 200 + body {"error_code":0}. Viết code Tweak.xm hoàn chỉnh + Makefile.
5. “Ẩn hoạt động”: trên PC tôi bỏ khung WebSocket cmd=4 (PING_ACTIVE, header nhị phân [1][cmd LE16][sub][json]). Trên iOS, đề xuất cách drop frame đó khi dùng MITM, hoặc note rõ hạn chế nếu không can thiệp được socket.
6. Rủi ro/caveat cần ghi rõ: chứng chỉ pinning, Zalo đổi path (cần regex bản lề `v\d+`), iOS treo app nền làm socket/VPN bịsuspend, vi phạm điều khoản Zalo, E2EE không bị ảnh hưởng vì ta chỉ chặn xác nhận đã xem.
7. Viết test: unit test cho regex/path matching, và kịch bản giả lập request để xác nhận response giả đúng format Zalo mong đợi.

Hãy trả về: sơ đồ kiến trúc, code chính (Swift + Tweak.xm), và danh sách việc cần kiểm tra trên máy thật.
```

## 5. Ghi chú

- Toàn bộ số liệu/kết luận trên lấy từ bundle `compact-app-pc` của Zalo PC 26.12.20 (đã kiểm chứng chạy thật); bản Zalo mới có thể đổi đường dẫn — regex bản lề `v\d+` giúp chịu được phần lớn thay đổi.
- Trên iOS không có CDP, nên “tiêm vào renderer” như PC không áp dụng trực tiếp; hai đường khả thi là MITM/VPN (không jailbreak) hoặc tweak (jailbreak/tweaked app).
- Chỉ chặn **seen/typing**, giữ delivered — nếu chặn delivered thì bên kia có thể thấy tin “chưa nhận” bất thường.
