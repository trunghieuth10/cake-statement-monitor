# Hướng dẫn Đóng góp (Contributing)

Cảm ơn bạn đã quan tâm và đóng góp cho **CAKE • Quản lý quỹ chung**!

## Cách thiết lập môi trường phát triển

1. Fork repository và clone về máy:
   ```bash
   git clone https://github.com/<username>/cake-statement-monitor.git
   cd cake-statement-monitor
   ```
2. Cài đặt devDependencies (chỉ cần khi chạy/deploy bằng Wrangler):
   ```bash
   npm install
   ```
3. Chạy kiểm tra cú pháp và toàn bộ unit test trước & sau khi sửa mã:
   ```bash
   npm run check
   npm test
   ```
4. Chạy thử cục bộ:
   - Qua Wrangler: `npm run dev` (hoặc `npm run dev:cron`)
   - Qua Node.js 22+ / Docker: `npm run start:local` hoặc `docker compose up -d --build`

## Quy tắc khi gửi Pull Request

- **Giữ mã nguồn gọn nhẹ, không thêm dependency runtime không cần thiết:** `src/` chạy trực tiếp trên Cloudflare Workers và Node.js 22+ không cần bước build.
- **Không đưa dữ liệu cá nhân thật vào repo:** Mọi file test, fixture, ví dụ payload hoặc ảnh chụp màn hình bắt buộc dùng dữ liệu giả lập (ví dụ `Quỹ Demo`, `hook.example.com`, không chứa `database_id`, token, số tài khoản hay tên cá nhân thật).
- **Bổ sung unit test:** Mỗi tính năng mới hoặc bản vá lỗi nên có kiểm thử tương ứng trong `tests/run_tests.mjs`.
- **Đảm bảo CI xanh:** `npm run check && npm test` phải đạt 100% trước khi mở PR.
- **Tài liệu hóa thay đổi:** Cập nhật `README.md` nếu có thêm lệnh Bot, biến môi trường, API hoặc thay đổi cơ chế vận hành.

## Báo lỗi & Đề xuất tính năng

Hãy sử dụng các mẫu sẵn trong mục **Issues** (Báo lỗi / Đề xuất tính năng) và cung cấp đầy đủ thông tin môi trường (Cloudflare Workers hay Docker/Node.js) để việc hỗ trợ diễn ra nhanh nhất.
