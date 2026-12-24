# CAKE • Quản lý quỹ chung

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/trunghieuth10/cake-statement-monitor)
[![CI](https://github.com/trunghieuth10/cake-statement-monitor/actions/workflows/ci.yml/badge.svg)](https://github.com/trunghieuth10/cake-statement-monitor/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Docker](https://img.shields.io/badge/Docker-Node%2022%20Alpine-2496ED?logo=docker&logoColor=white)](#tri%E1%BB%83n-khai-c%E1%BB%A5c-b%E1%BB%99--self-hosted-b%E1%BA%B1ng-docker-kh%C3%B4ng-s%E1%BB%ADa-m%C3%A3-ngu%E1%BB%93n)

> Hệ thống theo dõi biến động quỹ chung **Cake by VPBank** đa người dùng, gửi thông báo thời gian thực song song qua **Telegram & Webhook**, vẽ biểu đồ PNG, xuất/nhập CSV, tạo link chia sẻ kèm **Alias rút gọn**, ghi nhật ký hệ thống (Quét & Webhook) và quản trị trực quan trên **Web Dashboard** — chạy trọn gói không cần build trên **1 Cloudflare Worker + 1 D1 SQLite**.

## Tính năng chính

### 1. Cơ chế quét sao kê Cake thông minh, dừng sớm & chống lỗi
- **Cron tự động (`*/2 * * * *`) với tần suất riêng từng quỹ:** Mỗi quỹ cấu hình chu kỳ quét riêng (1–1440 phút). Các quỹ dùng chung `encoded_id` được tự động gom nhóm chỉ gọi Cake 1 lần/lượt để tiết kiệm subrequest Cloudflare Free tier.
- **Dừng sớm khi gặp giao dịch đã lưu (`stopOnHashes`):**
  - **Quét tăng dần (Cron định kỳ & Quét thủ công):** Nạp sẵn danh sách `tx_hash` gần đây từ D1; luôn tải trang 1 (`initial-statement-data`, tự động fallback sang Gateway JSON nếu HTML lỗi cấu trúc hoặc HTTP 403), nếu gặp bất kỳ giao dịch nào đã tồn tại thì hoàn tất lọc trang đó và **dừng ngay (`stoppedEarly = true`)**, không gọi tiếp `next_page`. Nếu tất cả giao dịch đều mới, lật tối đa **2 trang/lượt** (`DEFAULT_MAX_PAGES_INCREMENTAL = 2`).
  - **Quét lần đầu (`is_initial_sync = 1`) & Backfill lịch sử:** Quét tối đa **5 trang** (`DEFAULT_MAX_PAGES_INITIAL = 5`); nếu còn `next_page`, hệ thống lưu `backfill_cursor` để các lượt cron sau tự động tải tiếp nền (**2 trang/lượt**, tối đa **25 trang** khi gọi `/backfill`) cho đến khi hoàn tất toàn bộ lịch sử (`backfill_done = 1`).
  - **Chống trùng tuyệt đối giữa Import CSV và Quét Live:** Giao dịch được định danh bằng `SHA-256(encoded_id|tx_time_str|amount|title|description|detail)` kết hợp `UNIQUE(source_id, tx_hash)` và tự động chuẩn hóa/sửa hash cũ khi import CSV.
- **Tự động tạm dừng & cảnh báo khi lỗi liên tiếp (cấu hình được trên Web):** Khi một quỹ quét lỗi liên tiếp đạt ngưỡng (`max_consecutive_scan_errors`, mặc định **3 lần**, cấu hình linh hoạt **1–50 lần** trong tab **Cài đặt**), hệ thống tự động tạm dừng job (`is_active = 0`) và gửi cảnh báo qua Telegram & Webhook kèm nút cập nhật URL mới. Khi cập nhật link mới hợp lệ, bộ đếm lỗi tự reset về `0` và job chạy lại ngay.

### 2. Thông báo đa kênh: Telegram + Webhook song song & Nhật ký hệ thống
- **Tách bạch chủ quỹ và kênh nhận tin:** Mỗi quỹ có riêng mục **Liên kết quỹ thuộc về** (`chat_id` chủ quỹ) và **Gửi thông báo tới** (`notify_chat_ids` — Admin có thể nhập nhiều ID cá nhân/nhóm cùng lúc, cách nhau dấu phẩy; user thường mặc định khóa về chính mình).
- **Webhook cho từng job kèm Custom Headers mã hóa:** Hỗ trợ cấu hình `Webhook URL` và thêm không giới hạn cặp `Header` / `Giá trị` (mã hóa AES-256-GCM trong D1). Có nút **Test Webhook** trực tiếp trên popup chỉnh sửa.
- **Bộ lọc thông báo linh hoạt:** Lọc theo loại giao dịch (`Tất cả`, `Chỉ Thu`, `Chỉ Chi`), ngưỡng số tiền tối thiểu và bật/tắt thông báo từng quỹ.
- **Gửi lại giao dịch (Resend) & Bỏ qua lỗi:** Chọn 1 hoặc nhiều giao dịch (tối đa 20/lần) để gửi lại qua **Cả Telegram & Webhook**, **Chỉ Telegram**, hoặc **Chỉ Webhook của quỹ** (kèm tùy chọn **Bỏ qua** các mục không cần xử lý lại). Khi đăng xuất, khung tiến trình Job nổi tự động ẩn để người dùng không xem được chi tiết nhưng các Job đang chạy vẫn tiếp tục thực thi.
- **Nhật ký hệ thống (Tab `Nhật ký` riêng):**
  - Ghi nhận đầy đủ cả **log quét Cake** (`🔍 Quét`), **log đẩy Webhook** (`🔗 Webhook` — tự động, Test Webhook và Gửi lại thủ công), lẫn **log Job tác vụ** (`log_type = 'job'` — xem chi tiết từng mục trong popup) kèm HTTP status, thời lượng (`ms`), số giao dịch mới và chi tiết phản hồi/lỗi.
  - Phân loại mã lỗi **động theo dữ liệu log thực tế** (bộ lọc `#logs-filter-error-code` tự sinh danh sách từ các mã lỗi đang có trong `scan_logs`, không gắn cứng danh sách tĩnh khi chưa có log), hỗ trợ bấm trực tiếp badge mã lỗi hoặc **sắp xếp theo tiêu đề cột** trên Desktop Table và **Mobile Card List** có menu sắp xếp riêng trên điện thoại.
  - Cấu hình mức độ ghi log **`log_level`** (`all`, `changes_and_errors`, `error`, `off`) và thời gian lưu **`log_retention_days` (1–365 ngày, mặc định 7 ngày)** trên tab **Cài đặt**, tự động ẩn query string (`?token=...`, `?key=...`) trên Webhook URL và dọn log quá hạn định kỳ.

### 3. Link chia sẻ Public Dashboard, Alias rút gọn & Thông báo trang trọng
- **Chia sẻ linh hoạt & truy vết nguồn gốc:** Tạo link Public Dashboard (chỉ xem) cho 1 quỹ, nhiều quỹ được chọn hoặc tất cả quỹ với thời hạn tùy chọn (`Phút`, `Giờ`, `Ngày`, `Tuần`, `Tháng`, `Năm` hoặc **Không giới hạn**). Mỗi link lưu đầy đủ **người tạo, nguồn tạo (Web/Telegram/Nhóm), thời điểm tạo**, hỗ trợ thu hồi và **xóa vĩnh viễn** link đã thu hồi/hết hạn.
- **Đường dẫn rút gọn (Alias):** Mặc định tạo link token dài, đồng thời cho phép đặt/sửa/xóa **path tùy chỉnh** dạng `https://<domain>/<alias>` (3–50 ký tự `a-z`, `0-9`, `-`, `_`) ngay trên cả **Web Dashboard** và **Telegram Bot inline**, tự động chống trùng alias và chặn trùng toàn bộ route chức năng hệ thống.
- **Nút gửi thông báo sao kê trang trọng (chỉ kèm link alias):** Với các link đang hoạt động **đã có alias**, hệ thống hiển thị nút **📣 Thông báo** (trên Web & Telegram Bot) để gửi mẫu thông báo công khai sao kê trang trọng — **tuyệt đối chỉ đính kèm đường dẫn alias** (không lộ `?token=...`), kèm nút inline **📊 Mở trang sao kê quỹ** và tùy chọn chỉnh sửa/copy nội dung trước khi gửi.

### 4. Telegram Bot đầy đủ, Phân quyền Nhóm & Gửi tin nhắn từ Bot
- **Persistent Quick Menu & Tương tác nhanh:** Bàn phím thao tác nhanh dưới ô nhập chat (Admin tùy chỉnh thứ tự & bật/tắt trên tab **Telegram Bot**). Nút **❌ Đóng** tự động xóa cả tin nhắn bot lẫn lệnh người dùng; tin nhắn giao dịch có sẵn nút **✏️ Thêm/Sửa ghi chú** và **↻ Làm mới** cập nhật trực tiếp tại chỗ.
- **Phân quyền Nhóm Telegram:** Mặc định chỉ **Chủ nhóm (Owner)** hoặc **Quản trị viên nhóm** mới có quyền chỉnh sửa cấu hình/alias của nhóm (`group_admin_only_edit`), kèm tùy chọn gửi link `/config` qua tin nhắn riêng (DM) hoặc gửi thẳng vào nhóm.
- **Gửi tin nhắn trực tiếp từ Telegram Bot (Web Admin):** Trong tab **Telegram Bot**, Admin có thể chọn nhanh từ danh sách Bot Users/Nhóm hoặc nhập nhiều `Chat ID` để gửi thông báo trực tiếp từ Bot (hỗ trợ `HTML` / `Văn bản thường`, tắt xem trước link, gửi im lặng).
- **Thông báo tự động khi nâng cấp / đổi quyền:** Khi Admin nâng cấp/đổi giới hạn (`max_sources`, `min_scan_interval`) hoặc cấp/gỡ quyền **Tele Admin** (từ Web Admin hoặc lệnh `/nangcap` / `/users` trên Telegram), Bot tự động gửi tin nhắn thông báo trực tiếp cho người dùng biết.
- **Báo cáo, Biểu đồ PNG & Xuất/Nhập CSV trên Telegram:** Báo cáo theo kỳ (`/homnay`, `/tuan`, `/thang`, `/nam`), vẽ ảnh PNG biểu đồ Thu/Chi thuần JS (`/bieudo`), xuất `.csv` chuẩn UTF-8 BOM (`/xuat`) và import `.csv` trực tiếp qua tệp đính kèm (`/import`).

### 5. Web Dashboard & Quản trị hệ thống
- **6 tab quản trị tách bạch:** `Tổng quan & Báo cáo`, `Cấu hình Quỹ`, `Telegram Bot`, `User & Phiên`, `Cài đặt`, và `Nhật ký`.
- **Tên phần mềm & Nhiều tên miền (`Allowed Domains`):** Mặc định hiển thị **`CAKE • Quản lý quỹ chung`**, cho phép Admin đổi tên phần mềm tùy chỉnh và khai báo **nhiều tên miền hợp lệ** cùng lúc trong tab **Cài đặt**.
- **Giới hạn mặc định & Nâng cấp (Quota):** User thường mặc định tối đa **3 quỹ**, chu kỳ quét tối thiểu **10 phút**; Admin không giới hạn và nâng cấp được cho từng user.
- **Đăng nhập Passkey (WebAuthn / FIDO2) & Quản lý phiên:** Hỗ trợ đăng ký nhiều Passkey song song với mật khẩu Admin, hiển thị danh sách phiên kèm thiết bị/IP, thu hồi từng phiên hoặc **Đăng xuất mọi thiết bị khác**.
- **Sao lưu & Phục hồi đầy đủ (AES-256-GCM):** Xuất/nhập toàn bộ dữ liệu D1 (gồm cả `scan_logs` với `log_type`, `share_links` với `alias`, `admin_passkeys`, cấu hình) ra tệp `.json`, hỗ trợ đặt mật khẩu bảo vệ (PBKDF2-SHA256 100.000 vòng + AES-256-GCM).
- **Mã quỹ cố định 6 ký tự (`code`) & Số thứ tự Job (`#1, #2, #3...`):** Mỗi quỹ có một mã định danh 6 ký tự bất biến (`migrations/0006_source_code.sql`, ví dụ `a3k9x2`) dùng xuyên suốt trên nút bấm Telegram inline, lệnh Bot và thẻ quỹ Web UI; đồng thời vẫn giữ số thứ tự hiển thị gọn theo từng user và tái sử dụng số trống khi xóa quỹ.
- **Triển khai không cần biến môi trường (Zero-Env-Var):** Toàn bộ cấu hình tự khởi tạo và quản lý trong D1 qua Web Admin.

---

## Triển khai lên Cloudflare

### 1. Tạo Bot Telegram qua `@BotFather`
1. Nhắn `/newbot` cho `@BotFather` để tạo bot và lấy Bot Token.
2. Không cần gõ `/setcommands` thủ công — hệ thống sẽ tự động đồng bộ toàn bộ lệnh và webhook khi bạn cấu hình trên Web Admin.

### 2. Tạo D1 Database & Khởi tạo
```bash
npm install
npx wrangler login
npx wrangler d1 create cake-stmt --location=apac
```
Cập nhật `database_id` vào file `wrangler.jsonc` (không commit `database_id` thật lên repo công khai), sau đó chạy migration khởi tạo:
```bash
# Local dev
npm run db:migrate:local

# Production
npm run db:migrate:remote
```
> **Lưu ý:** Hàm `ensureSchema()` trong `src/db/queries.js` tự động tạo các bảng mới và bổ sung các cột nâng cấp an toàn (`code`, `alias`, `log_type`, `created_by_name`, `created_from`, `job_no`, `webhook_headers`, v.v.) khi Worker khởi chạy, đảm bảo tương thích ngược khi cập nhật phiên bản mới.

### 3. Deploy & Cấu hình ngay trên Web Admin (Không cần biến môi trường)
- **Không cần khai báo bất kỳ biến môi trường hay secret nào** (`AUTH_SECRET`, `ADMIN_PASSWORD`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` đều tự khởi tạo và quản lý trong D1).
- Toàn bộ 9 bảng D1 được tự động tạo qua `ensureSchema()` ngay ở request hoặc cron đầu tiên.
```bash
npm run deploy
```
1. Mở URL Worker, đăng nhập bằng mật khẩu Admin.
2. Vào tab **Telegram Bot → Cấu hình Telegram Bot API**, nhập **Bot Token** (và tùy chọn **Tên hiển thị Bot**), bấm **Lưu cấu hình Bot & Đồng bộ Telegram**.
3. Hệ thống tự động kiểm tra token (`getMe`), cập nhật Allowed Domain, tạo Webhook Secret, gọi `setWebhook`, `setMyCommands` và `setMyName`.

---

## Triển khai cục bộ / Self-Hosted bằng Docker (Không sửa mã nguồn)

Dự án đi kèm lớp vỏ `server.mjs` mỏng chạy trên **Node.js 22+** (`node:sqlite` tích hợp sẵn, không cần biên dịch native hay cài thêm package runtime), giữ nguyên **100% mã nguồn trong `src/`** để bạn có thể song song deploy Cloudflare Workers hoặc tự host bằng Docker trên máy cá nhân / NAS / VPS.

### 1. Chạy nhanh với Docker Compose

```bash
git clone https://github.com/trunghieuth10/cake-statement-monitor.git
cd cake-statement-monitor
docker compose up -d --build
```

Sau khi container khởi động (mất vài giây), truy cập Web Dashboard tại `http://localhost:8787`:
- Hệ thống tự động tạo file SQLite tại `/data/cake_monitor.db` (lưu bền vững trong Docker volume `cake_monitor_data`), tự chạy toàn bộ `migrations/*.sql`, và bật bộ quét định kỳ mỗi 60 giây.
- Mật khẩu Admin khởi tạo tự động được in ra **server log** (không hiển thị trên màn hình đăng nhập vì lý do bảo mật), trừ khi bạn đặt sẵn biến `ADMIN_PASSWORD`.
- Kiểm tra trạng thái sống của container + SQLite tại endpoint `GET http://localhost:8787/healthz`.

### 2. Hoặc chạy trực tiếp bằng Node.js 22+ (không cần Docker)

```bash
npm run start:local
```

### 3. Bảng biến môi trường cho Docker / Local *(Tất cả đều tùy chọn)*

| Biến môi trường | Mặc định | Mô tả |
| :--- | :--- | :--- |
| `PORT` | `8787` | Cổng HTTP ứng dụng lắng nghe |
| `HOST` | `0.0.0.0` | Địa chỉ bind của HTTP server |
| `DB_PATH` | `/data/cake_monitor.db` | Đường dẫn file SQLite lưu dữ liệu (khi chạy không Docker mặc định `./data/cake_monitor.db`) |
| `PUBLIC_URL` | *(trống)* | Domain HTTPS công khai khi chạy sau reverse proxy/tunnel (vd: `https://cake.example.com`) — dùng để tạo Magic Link, Link chia sẻ và đăng ký Telegram Webhook |
| `AUTH_SECRET` | *(tự sinh)* | Chuỗi bí mật ký phiên & mã hóa AES-256-GCM; bỏ trống hệ thống tự sinh và lưu trong SQLite |
| `ADMIN_PASSWORD` | *(tự sinh)* | Mật khẩu Admin khởi tạo; bỏ trống hệ thống tự sinh và in ra server log |
| `ENABLE_CRON` | `true` | Đặt `false` để tắt vòng lặp quét tự động định kỳ |
| `CRON_INTERVAL_SECONDS` | `60` | Chu kỳ kích hoạt bộ quét định kỳ (giây, tối thiểu 15) |
| `TZ` | `Asia/Ho_Chi_Minh` | Múi giờ hệ thống trong container |

### 4. Lưu ý về Telegram Webhook & HTTPS khi tự host
- **Chạy thuần local (`http://localhost:8787`):** Web Dashboard, quét sao kê tự động, Webhook push ra ngoài và **gửi thông báo Telegram đi (outbound)** hoạt động đầy đủ.
- **Nhận lệnh chat / bấm nút trực tiếp trên Telegram Bot (inbound Webhook):** Telegram bắt buộc URL HTTPS công khai từ Internet. Để dùng đầy đủ Telegram Bot hai chiều trên bản tự host, hãy đặt container sau **Cloudflare Tunnel (`cloudflared`)**, **Caddy** hoặc **Nginx** có chứng chỉ SSL, điền `PUBLIC_URL=https://domain-cua-ban` trong `docker-compose.yml`, rồi vào tab **Telegram Bot** trên Web Admin để đăng ký Webhook.
- **Sao lưu dữ liệu SQLite:** Ngoài tính năng Sao lưu / Phục hồi mã hóa trên Web Admin, bạn có thể sao lưu trực tiếp Docker volume `cake_monitor_data` (hoặc copy file `cake_monitor.db`). File SQLite cũng tương thích khi chuyển đổi qua lại giữa Cloudflare D1 và bản Docker.

---

## Danh sách lệnh Telegram Bot

### Quản lý quỹ & Cấu hình
> `<id>` trong các lệnh dưới đây hỗ trợ **mã quỹ 6 ký tự cố định** (ví dụ `a3k9x2`) hoặc số thứ tự Job (`job_no`).

| Lệnh | Mô tả |
| :--- | :--- |
| `/start`, `/menu` | Khởi động & bật Quick Menu bên dưới ô nhập chat |
| `/list` | Mở bảng chọn cấu hình trực tiếp từng quỹ bằng nút bấm |
| `/add [url]` | Thêm link sao kê Cake mới (hỗ trợ hỏi từng bước nếu không kèm URL) |
| `/ten <id> [tên mới]` | Đổi tên gợi nhớ của quỹ (gõ `/ten <id>` rồi `/empty` để xóa tên tùy chỉnh) |
| `/link <id> [url mới]` | Cập nhật lại link sao kê Cake mới, reset lỗi và bật lại job |
| `/loc <id> <all\|thu\|chi> [min]` | Lọc loại giao dịch & ngưỡng số tiền tối thiểu |
| `/tansuat <id> <phút>` | Đặt tần suất quét (mặc định ≥ 10 phút, Admin không giới hạn) |
| `/baotin <id> <on\|off>` | Bật/tắt gửi thông báo khi có giao dịch mới |
| `/backfill <id>` | Tải thêm lịch sử giao dịch cũ của quỹ |
| `/xoa <id>` | Xóa quỹ khỏi danh sách theo dõi |
| `/pause`, `/resume` | Tạm dừng hoặc bật lại toàn bộ quỹ |

### Báo cáo, Xuất/Nhập & Chia sẻ
| Lệnh | Mô tả |
| :--- | :--- |
| `/status` | Xem số dư, tổng thu/chi các quỹ & giới hạn tài khoản hiện tại |
| `/scan` | Quét giao dịch mới ngay lập tức |
| `/homnay`, `/tuan`, `/thang`, `/nam` `[id_quy]` | Báo cáo thu chi theo kỳ (tất cả quỹ hoặc 1 quỹ cụ thể) |
| `/bieudo [tuan\|thang\|nam\|tatca] [id_quy]` | Vẽ & gửi ảnh PNG biểu đồ Thu/Chi |
| `/xuat [homnay\|thang\|nam\|tatca] [id_quy]` | Xuất & gửi file `.csv` chuẩn UTF-8 BOM |
| `/import` | Hướng dẫn & nhận tệp `.csv` đính kèm (tối đa 2 MB / 500 GD) |
| `/share [id_quy\|all] [1h\|1d\|7d\|30d\|1y]` | Tạo, đặt alias, gửi thông báo trang trọng & thu hồi link Public Dashboard |
| `/tim [từ khóa]` | Tìm kiếm giao dịch theo đối tác/nội dung |

### Điều hướng & Hệ thống
| Lệnh | Mô tả |
| :--- | :--- |
| `/config` | Tạo Magic Link mở Web Dashboard (tự hết hạn sau 5 phút không hoạt động) |
| `/cancel` | Hủy bỏ thao tác đang chờ & quay lại Quick Menu |
| `/empty` | Bỏ trống / xóa giá trị trường tùy chọn đang nhập |
| `/hide` | Ẩn bàn phím Quick Menu (gõ `/menu` để hiện lại) |
| `/help` | Hiển thị hướng dẫn chi tiết toàn bộ lệnh |

### Dành riêng cho Admin (Tele Admin)
| Lệnh | Mô tả |
| :--- | :--- |
| `/users` | Xem danh sách user đang dùng bot & nâng cấp giới hạn nhanh bằng nút bấm (tự gửi thông báo cho user) |
| `/nangcap <chat_id> <số_quỹ\|unlimited\|default> [min_phút]` | Cấu hình giới hạn quỹ và tần suất quét tối thiểu cho user (tự gửi thông báo cho user) |

---

## Tích hợp Webhook

Khi quỹ có cấu hình **Webhook URL**, hệ thống gửi `POST` JSON (timeout **12 giây**) kèm các header chữ ký bảo mật (`X-Cake-Event-Id`, `X-Cake-Timestamp`, `X-Cake-Signature` dạng `v1=<hmac_sha256_hex>` khi có cấu hình secret) và toàn bộ **Custom Headers** đã khai báo song song với Telegram, đồng thời ghi nhận toàn bộ kết quả đẩy Webhook vào **Nhật ký hệ thống** (`log_type = 'webhook'`, đã ẩn query string bảo mật).

### Các loại sự kiện (`event`)
- `new_transaction`: Phát hiện giao dịch mới (hoặc khi bấm **Gửi lại** giao dịch).
- `batch_summary`: Nhiều hơn 5 giao dịch mới trong 1 lượt quét.
- `initial_summary`: Hoàn tất đồng bộ lần đầu.
- `source_auto_paused`: Job tự động dừng sau khi đạt ngưỡng lỗi liên tiếp (`max_consecutive_scan_errors`).
- `webhook_test`: Gửi từ nút **Test Webhook** trên Web UI.

### Ví dụ JSON Payload (`new_transaction`)
```json
{
  "event": "new_transaction",
  "timestamp": "2026-12-13T01:45:00.000Z",
  "source": {
    "id": 1,
    "alias_name": "Quỹ Ăn Trưa",
    "encoded_id": "SampleEncodedId...",
    "owner_name": "NGUYEN VAN A",
    "account_id": "12345678",
    "balance": 500000
  },
  "transaction": {
    "tx_hash": "sha256_hex...",
    "tx_type": "income",
    "amount": 100000,
    "title": "Nhận tiền",
    "description": "Từ TRAN THI B",
    "detail": "Dong quy thang 12",
    "tx_time_str": "13/12/2026, 08:45",
    "tx_timestamp": 1797126300
  }
}
```
> **Bảo mật Webhook & Cloudflare Service Bindings:**
> - **Bắt buộc HTTPS & Chống SSRF:** Chỉ chấp nhận giao thức `https://` (chặn `http://`, chặn thông tin đăng nhập `userinfo`), chặn địa chỉ nội bộ/CGNAT/link-local/metadata (`localhost`, `127.x`, `10.x`, `172.16-31.x`, `192.168.x`, `169.254.x`, `.local`, `.internal`), lọc ký tự xuống dòng (`\r\n`) trong header, mã hóa `webhook_headers` trong D1 và tự động ẩn query string khi ghi log.
> - **Gọi nội bộ giữa các Cloudflare Workers (Service Binding):** Hỗ trợ cấu hình mảng `"services"` trong `wrangler.jsonc` (mặc định có sẵn binding `FINMARK` → `finmark`). Hệ thống tự động phát hiện và lưu quy tắc `<binding>.internal=<BINDING>` (ví dụ `finmark.internal=FINMARK`) vào whitelist `internal_webhook_bindings` trong D1; Admin có thể xem/chỉnh sửa trực tiếp tại tab **Cài đặt**.

---

## Kiến trúc & Cấu trúc thư mục

```text
├── src/
│   ├── index.js              # Cloudflare Worker entry (HTTP Router, Alias route, REST API, Cron)
│   ├── api/analytics.js      # Tổng hợp báo cáo KPI, chuỗi ngày/đối tác, xuất CSV chống Formula Injection
│   ├── auth/
│   │   ├── crypto.js         # Băm mật khẩu PBKDF2-SHA256 & mã hóa AES-256-GCM cho bí mật trong D1
│   │   └── webauthn.js       # Xác thực Passkey (WebAuthn / FIDO2, CBOR & Web Crypto ES256/RS256) thuần JS
│   ├── cake/
│   │   ├── parser.js         # Parse HTML/JSON Cake, dừng sớm stopOnHashes, SHA-256 hash, CSV import
│   │   └── chart-png.js      # Bộ vẽ ảnh PNG biểu đồ cột Thu/Chi thuần JS (không phụ thuộc native lib)
│   ├── cron/scanner.js       # Gom nhóm theo encoded_id, quét định kỳ, backfill, dừng job theo cấu hình lỗi
│   ├── db/
│   │   ├── queries.js        # D1 SQLite queries, ensureSchema() auto-migration, alias, logs, quota, webhook
│   │   └── backup.js         # Sao lưu & Phục hồi toàn bộ D1 kèm mã hóa AES-256-GCM + PBKDF2-SHA256
│   ├── telegram/
│   │   ├── auth.js           # Ký & xác thực HMAC-SHA256 Magic Link / Admin / Viewer Token
│   │   └── bot.js            # Telegram Webhook, Quick Menu, lệnh bot, thông báo alias & nâng cấp/đổi role
│   └── ui/page.js            # Single-file Responsive Web Dashboard (6 tab, CSS Tailwind biên dịch sẵn + Chart.js defer)
├── migrations/               # SQL migrations cho D1 (0001_init.sql → 0006_source_code.sql)
├── scripts/
│   ├── check.mjs             # Kiểm tra cú pháp toàn bộ mã nguồn (`npm run check`)
│   └── deploy.mjs            # Script triển khai Cloudflare Worker (`npm run deploy`)
├── schema.sql                # Schema D1 tổng hợp đầy đủ 9 bảng
├── server.mjs                # Adapter Node.js 22+ (D1 SQLite shim, HTTP, Cron) chạy local/Docker
├── Dockerfile                # Docker image node:22-alpine (non-root, healthcheck, không cần npm install)
├── docker-compose.yml        # Cấu hình Docker Compose kèm volume SQLite bền vững
├── tests/run_tests.mjs       # Bộ 81 unit test bằng Node.js built-in test runner
└── wrangler.jsonc            # Cấu hình Cloudflare Worker, D1, Service Binding (`FINMARK`), Cron, Observability (`workers_dev: false`, `preview_urls: false`)
```

---

## Bảo mật
- **Mã hóa dữ liệu nhạy cảm lưu nghỉ (Encryption at Rest):** Mật khẩu Admin băm bằng **PBKDF2-SHA256** (100.000 vòng + salt ngẫu nhiên); `TELEGRAM_BOT_TOKEN`, `telegram_webhook_secret` và `webhook_headers` mã hóa **AES-256-GCM** trong D1/SQLite (tự động tương thích ngược bản cũ).
- **Xác thực Passkey, Khóa IP & Quản lý phiên:** Hỗ trợ đăng nhập không mật khẩu bằng WebAuthn/FIDO2 (challenge một lần, origin, `rpIdHash`, chữ ký ES256/RS256 và `signCount` chống phát lại). Chống brute-force khóa đăng nhập tách theo từng IP. Phiên ký HMAC-SHA256 kèm `jti` lưu trong `user_sessions`, tự hết hạn sau **5 phút không hoạt động**, tự thu hồi mọi thiết bị khác khi đổi mật khẩu.
- **Chống SSRF, Bảo vệ Header & Giới hạn Payload:** Validate chặt domain `statement.cake.vn`, chặn toàn diện IPv4/IPv6 nội bộ/CGNAT/link-local/metadata + `redirect: 'manual'` (chặn HTTP 3xx) cho Webhook URL, ẩn query string trong log; bật HSTS, CSP và kiểm tra toàn vẹn SRI cho Chart.js; giới hạn thân JSON (2 MB import / 10 MB restore).
- **Chống CSV Formula Injection:** Tự động escape các ô bắt đầu bằng `=`, `+`, `-`, `@` (giữ nguyên số âm) khi xuất CSV.
- **Cô lập dữ liệu & Phân quyền:** User thường chỉ xem/sửa quỹ thuộc `chat_id` của mình; Public Viewer chỉ xem đúng `source_id` thuộc link chia sẻ đang hoạt động; kiểm soát quyền Owner/Admin trong nhóm Telegram.

## Kiểm thử & Phát triển cục bộ

```bash
# Kiểm tra cú pháp toàn bộ mã nguồn
npm run check

# Chạy toàn bộ 81 unit test
npm test

# Chạy dev server cục bộ
npm run dev

# Chạy dev kèm giả lập Cron trigger
npm run dev:cron
```

---

## Đóng góp, Bảo mật & Giấy phép
- **Đóng góp & PR:** Xem hướng dẫn tại [CONTRIBUTING.md](CONTRIBUTING.md).
- **Báo lỗi & Đề xuất tính năng:** Mở [GitHub Issues](https://github.com/trunghieuth10/cake-statement-monitor/issues) theo mẫu có sẵn.
- **Báo cáo lỗ hổng bảo mật:** Xem quy trình báo cáo riêng tư tại [SECURITY.md](SECURITY.md).
- **Giấy phép:** Phát hành theo giấy phép [MIT License](LICENSE) — tự do sử dụng, chỉnh sửa và triển khai cho cộng đồng.
