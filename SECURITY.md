# Chính sách Bảo mật (Security Policy)

## Phiên bản được hỗ trợ

Chỉ phiên bản mới nhất trên nhánh `main` (từ `v1.0.0` trở đi) được hỗ trợ vá lỗi bảo mật.

## Báo cáo lỗ hổng bảo mật

Vui lòng **không** mở Issue công khai nếu bạn phát hiện lỗ hổng bảo mật (SSRF, XSS, rò rỉ token/bí mật, vượt quyền xác thực, v.v.).

Thay vào đó, hãy gửi báo cáo riêng tư qua tính năng **GitHub Security Advisories** (*Security → Advisories → Report a vulnerability*) trên repository này, kèm theo:
- Mô tả ngắn gọn lỗ hổng và mức độ ảnh hưởng.
- Các bước tái hiện (PoC) trên môi trường local/test (không đính kèm dữ liệu tài khoản thật).
- Đề xuất cách khắc phục (nếu có).

Chúng tôi sẽ xác nhận tiếp nhận và phản hồi trong thời gian sớm nhất.

## Cơ chế bảo mật tích hợp sẵn
- Mã hóa bí mật lưu nghỉ trong D1/SQLite bằng **AES-256-GCM** (`TELEGRAM_BOT_TOKEN`, `telegram_webhook_secret`, `webhook_headers`) và băm mật khẩu Admin bằng **PBKDF2-SHA256** (100.000 vòng).
- Chống SSRF cho Webhook URL (chặn dải IPv4/IPv6 nội bộ, CGNAT, link-local, metadata và chặn HTTP redirect).
- Khóa đăng nhập theo từng IP, tự thu hồi phiên thiết bị khác khi đổi mật khẩu, hỗ trợ Passkey (WebAuthn/FIDO2).
- Bật CSP, HSTS, SRI cho thư viện CDN, giới hạn kích thước payload JSON và chống CSV Formula Injection.
