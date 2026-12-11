# Cake Statement Monitor

Hệ thống theo dõi giao dịch quỹ chung Cake chạy trên **Cloudflare Workers** + **Cloudflare D1**, hỗ trợ đa người dùng / đa nhóm Telegram, tự động quét định kỳ bằng Cron Trigger, giao diện Web cấu hình & báo cáo biểu đồ (Chart.js) và xuất CSV chuẩn Excel tiếng Việt.

## Tính năng chính
- **Đa user / Đa nhóm Telegram**: Mỗi cá nhân hoặc nhóm có `chat_id` riêng, dùng lệnh `/config` để nhận Magic Link (HMAC-SHA256) truy cập giao diện quản lý riêng.
- **Quét tự động & Dừng sớm**: Tự động parse `<script id="initial-statement-data">` và phân trang `gw.cake.vn/public/user-group-account/statement`, dừng sớm khi gặp giao dịch đã lưu để tối ưu hạn mức Workers Free tier.
- **Chống trùng lặp & Chống spam**: Dùng `SHA-256` hash (`tx_hash`) và cờ `is_initial_sync` (lần đầu thêm link chỉ đồng bộ lịch sử và gửi 1 tin tóm tắt).
- **Báo cáo trực quan & Xuất CSV**: Biểu đồ cột Thu/Chi theo ngày, biểu đồ tròn Top đối tác, lọc theo quỹ/thời gian/từ khóa và xuất CSV kèm UTF-8 BOM.

## Các bước triển khai

### 1. Tạo Bot Telegram qua BotFather
1. Mở Telegram, tìm **@BotFather** và gửi `/newbot`.
2. Đặt tên và username cho bot (kết thúc bằng `bot`).
3. Lưu lại **Bot Token** (`TELEGRAM_BOT_TOKEN`).

### 2. Cài đặt & tạo D1 Database
```bash
npm install
npx wrangler login
npx wrangler d1 create cake_monitor_db
```
Copy `database_id` trong output và thay vào `<YOUR_D1_DATABASE_ID>` trong `wrangler.toml`.

### 3. Khởi tạo schema database
```bash
# Local dev:
npm run db:init:local

# Production:
npm run db:init:remote
```

### 4. Cấu hình Secrets
```bash
# Local dev:
cp .dev.vars.example .dev.vars

# Production:
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put AUTH_SECRET
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
```

### 5. Deploy & Đăng ký Webhook Telegram
```bash
npm run deploy
```
Sau khi có URL Worker (vd: `https://cake-statement-monitor.<subdomain>.workers.dev`), đăng ký webhook:
```bash
curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://<WORKER_DOMAIN>/api/telegram/webhook",
    "secret_token": "<TELEGRAM_WEBHOOK_SECRET>"
  }'
```

## Lệnh Telegram Bot
- `/start` — Hướng dẫn sử dụng
- `/config` — Nhận Magic Link mở Web UI cấu hình & báo cáo riêng
- `/add <url_cake>` — Thêm nhanh link sao kê Cake
- `/status` — Xem số dư, tổng thu/chi các quỹ đang theo dõi
- `/scan` — Quét giao dịch mới ngay lập tức
- `/pause` / `/resume` — Tạm dừng hoặc bật lại thông báo

## Kiểm thử
```bash
npm test
```
