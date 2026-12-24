# Cake Statement Monitor — Docker Image (Node.js 22 Slim + built-in node:sqlite)
# Dùng Debian slim (glibc) để tránh lỗi SQLite ERR_SQLITE_ERROR 778 trên kernel cũ như CentOS 7.
# Giữ nguyên 100% mã nguồn Cloudflare Worker trong src/, không cần cài đặt thêm npm runtime dependency.

FROM node:22-slim

WORKDIR /app

# Chỉ chép mã nguồn runtime cần thiết
COPY package.json server.mjs ./
COPY src ./src
COPY migrations ./migrations

# Tạo thư mục lưu trữ SQLite bền vững và chạy dưới quyền user không phải root
RUN mkdir -p /data && chown -R node:node /app /data

USER node

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    DB_PATH=/data/cake_monitor.db \
    ENABLE_CRON=true \
    CRON_INTERVAL_SECONDS=60 \
    TZ=Asia/Ho_Chi_Minh

VOLUME ["/data"]
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "--no-warnings", "server.mjs"]
