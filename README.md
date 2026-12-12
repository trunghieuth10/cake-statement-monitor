# Cake Statement Monitor

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/trunghieuth10/cake-statement-monitor)
[![CI](https://github.com/trunghieuth10/cake-statement-monitor/actions/workflows/ci.yml/badge.svg)](https://github.com/trunghieuth10/cake-statement-monitor/actions/workflows/ci.yml)

> Hệ thống theo dõi biến động quỹ chung Cake by VPBank, báo cáo biểu đồ PNG & xuất CSV ngay trên Telegram và Web Dashboard — chạy trọn gói trên **1 Cloudflare Worker + 1 D1 SQLite**.

---

## Tính năng nổi bật

- **Quét sao kê Cake tự động (`scheduled()` mỗi 5 phút):** Trích xuất JSON từ `<script id="initial-statement-data">` và phân trang `gw.cake.vn/public/user-group-account/statement`, dừng sớm khi gặp giao dịch cũ để tiết kiệm subrequest Free tier.
- **Đa người dùng / Đa nhóm Telegram (`chat_id` độc lập):** Mỗi cá nhân hoặc nhóm có danh sách quỹ, ngưỡng thông báo và Magic Link (HMAC-SHA256) truy cập Web Dashboard riêng qua `/config`.
- **Báo cáo & Biểu đồ PNG ngay trên Telegram:**
  - `/homnay`, `/thang`, `/nam` — Thống kê Thu/Chi & Chênh lệch ròng theo giờ Việt Nam (`UTC+7`).
  - `/bieudo` — Tự vẽ ảnh PNG biểu đồ cột Thu/Chi thuần JS (không cần headless browser) và gửi thẳng về Telegram.
  - `/xuat` — Gửi thẳng file `.csv` chuẩn UTF-8 BOM (mở đúng tiếng Việt trên Excel) ngay trong chat.
  - `/tim <từ khóa>` — Tìm kiếm nhanh đối tác hoặc nội dung chuyển khoản.
- **Web Dashboard & Cấu hình:** 4 thẻ KPI, biểu đồ Chart.js (cột Thu/Chi theo ngày, tròn Top đối tác), lọc đa tiêu chí, xuất CSV và quản lý bật/tắt/ngưỡng cảnh báo cho từng quỹ.

---

## Triển khai lên Cloudflare

### 1. Tạo Bot Telegram qua `@BotFather`
1. Nhắn `/newbot` cho `@BotFather` để lấy `TELEGRAM_BOT_TOKEN`.
2. Gõ `/setcommands` (hoặc gọi `/menu` sau khi deploy) để kích hoạt menu lệnh tiếng Việt.

### 2. Tạo D1 Database & chạy Migrations
```bash
npm install
npx wrangler login
npx wrangler d1 create cake_monitor_db
```
Copy `database_id` vào `wrangler.jsonc`, sau đó áp dụng migration:
```bash
# Local dev:
npm run db:migrate:local

# Production:
npm run db:migrate:remote
```

### 3. Cấu hình Secret
```bash
npx wrangler secret put AUTH_SECRET
```
*(Khuyến nghị tạo `AUTH_SECRET` bằng `openssl rand -hex 32`. `TELEGRAM_BOT_TOKEN` được cấu hình trực tiếp trên giao diện Web Admin -> tab **Cài đặt**, không cần khai báo ở biến môi trường.)*

### 4. Deploy & Cấu hình Telegram Bot trên Web Admin
```bash
npm run deploy
```
Sau khi deploy, mở Web Dashboard bằng mật khẩu Admin lần đầu, vào tab **Cài đặt -> Cấu hình Telegram Bot API**, nhập Bot Token từ `@BotFather` và bấm Lưu. Hệ thống sẽ tự kiểm tra token, cập nhật Allowed Domain, rotate Webhook Secret và tự động đồng bộ `setWebhook` + `setMyCommands` lên Telegram.

## Lệnh Telegram Bot
- `/start` / `/menu` — Hướng dẫn & đồng bộ menu lệnh bot
- `/add <url_cake>` — Thêm nhanh link sao kê Cake
- `/status` — Xem số dư, tổng thu/chi các quỹ đang theo dõi
- `/scan` — Quét giao dịch mới ngay lập tức
- `/homnay`, `/thang`, `/nam` — Báo cáo thu chi theo kỳ
- `/bieudo` — Nhận ảnh PNG biểu đồ Thu/Chi
- `/xuat` — Nhận file CSV sao kê
- `/tim <từ khóa>` — Tìm giao dịch
- `/config` — Nhận Magic Link mở Web Dashboard & Cấu hình
- `/pause` / `/resume` — Tạm dừng hoặc bật lại thông báo

## Kiểm thử
```bash
npm run check
npm test
```

> **Backfill lịch sử:** Hỗ trợ tải đủ 100% giao dịch cũ qua `POST /api/sources/:id/backfill` và nút **Tải đủ lịch sử** trên Web UI.
