const ERROR_PAGE_CSS = `*,::before,::after{box-sizing:border-box;border:0 solid #e2e8f0}html{line-height:1.5;-webkit-text-size-adjust:100%}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f8fafc;color:#1e293b;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:1rem;-webkit-font-smoothing:antialiased}main{width:100%;max-width:28rem;background:#fff;border:1px solid #e2e8f0;border-radius:1rem;box-shadow:0 10px 15px -3px rgba(0,0,0,.1),0 4px 6px -4px rgba(0,0,0,.1);overflow:hidden}h1{margin:0;font-size:1.125rem;line-height:1.75rem;font-weight:700;color:#0f172a}p{margin:0;font-size:.875rem;line-height:1.625;color:#475569}a{text-decoration:none}.err-accent-bar{height:4px;width:100%}.err-body{padding:1.5rem;text-align:center}.err-body>*+*{margin-top:1rem}@media(min-width:640px){.err-body{padding:2rem}}.err-icon{width:4rem;height:4rem;border-radius:1rem;display:flex;align-items:center;justify-content:center;margin:0 auto}.err-icon svg{width:2rem;height:2rem}.err-meta>*+*{margin-top:.375rem}.err-badge{display:inline-flex;align-items:center;gap:.375rem;padding:.125rem .625rem;border-radius:9999px;font-size:.75rem;font-weight:600;border-width:1px}.err-code{font-size:3rem;line-height:1;letter-spacing:-.04em;font-weight:800;color:#0f172a;font-variant-numeric:tabular-nums;padding-top:.25rem}.err-detail{border-radius:.75rem;background:#f8fafc;border:1px solid #e2e8f0;padding:.5rem .75rem;font-size:.75rem;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#475569;word-break:break-all}.err-actions{padding-top:.5rem;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:.5rem}.btn-home{padding:.625rem 1rem;border-radius:.75rem;background:#db2777;color:#fff;font-size:.875rem;font-weight:600;box-shadow:0 1px 2px 0 rgba(0,0,0,.05);transition:background-color .15s}.btn-home:hover{background:#be185d}.btn-reload{padding:.625rem 1rem;border-radius:.75rem;border:1px solid #e2e8f0;background:#fff;color:#334155;font-size:.875rem;font-weight:500;transition:background-color .15s}.btn-reload:hover{background:#f8fafc}.err-footer{padding:.75rem 1.5rem;background:#f8fafc;border-top:1px solid #f1f5f9;text-align:center;font-size:.75rem;color:#94a3b8}.tone-amber .err-badge{background:#fffbeb;border-color:#fde68a;color:#b45309}.tone-amber .err-icon{background:#fef3c7;color:#d97706}.tone-rose .err-badge{background:#fff1f2;border-color:#fecdd3;color:#be123c}.tone-rose .err-icon{background:#ffe4e6;color:#e11d48}.tone-cake .err-badge{background:#fdf2f8;border-color:#fecdd3;color:#be185d}.tone-cake .err-icon{background:#fdf2f8;color:#db2777}.tone-slate .err-badge{background:#f1f5f9;border-color:#e2e8f0;color:#334155}.tone-slate .err-icon{background:#f1f5f9;color:#475569}`;

const HTML_ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function escapeHtml(str) {
  const s = String(str ?? '');
  if (!/[&<>"']/.test(s)) return s;
  return s.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

const ERROR_PRESETS = {
  400: {
    badge: 'Yêu cầu không hợp lệ',
    title: 'Dữ liệu gửi lên chưa đúng định dạng',
    message: 'Đường dẫn hoặc tham số truy cập không hợp lệ. Vui lòng kiểm tra lại và thử lại.',
    tone: 'tone-amber',
    barGradient: 'linear-gradient(90deg, #f59e0b, #fbbf24)',
    iconSvg: '<svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z"/></svg>',
  },
  401: {
    badge: 'Chưa xác thực',
    title: 'Phiên truy cập đã hết hạn',
    message: 'Vui lòng đăng nhập lại hoặc lấy liên kết mới từ Telegram Bot để tiếp tục.',
    tone: 'tone-amber',
    barGradient: 'linear-gradient(90deg, #f59e0b, #ec4899)',
    iconSvg: '<svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z"/></svg>',
  },
  403: {
    badge: 'Không có quyền truy cập',
    title: 'Truy cập bị từ chối',
    message: 'Bạn không có quyền truy cập tài nguyên này hoặc tên miền hiện tại chưa được cấp phép.',
    tone: 'tone-rose',
    barGradient: 'linear-gradient(90deg, #e11d48, #db2777)',
    iconSvg: '<svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m0-10.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.75c0 5.592 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.57-.598-3.75h-.152c-3.196 0-6.1-1.25-8.25-3.286Zm0 13.036h.008v.008H12v-.008Z"/></svg>',
  },
  404: {
    badge: 'Không tìm thấy',
    title: 'Trang hoặc liên kết không tồn tại',
    message: 'Đường dẫn bạn vừa mở không tồn tại, đã đổi alias hoặc liên kết chia sẻ đã bị xóa.',
    tone: 'tone-cake',
    barGradient: 'linear-gradient(90deg, #ec4899, #4f46e5)',
    iconSvg: '<svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z"/></svg>',
  },
  405: {
    badge: 'Phương thức không hợp lệ',
    title: 'Thao tác không được hỗ trợ',
    message: 'Phương thức gửi yêu cầu tới đường dẫn này không được hệ thống hỗ trợ.',
    tone: 'tone-slate',
    barGradient: 'linear-gradient(90deg, #64748b, #475569)',
    iconSvg: '<svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M18.364 18.364A9 9 0 0 0 5.636 5.636m12.728 12.728A9 9 0 0 1 5.636 5.636m12.728 12.728L5.636 5.636"/></svg>',
  },
  429: {
    badge: 'Giới hạn tần suất',
    title: 'Quá nhiều yêu cầu cùng lúc',
    message: 'Hệ thống tạm giới hạn truy cập để bảo vệ dịch vụ. Vui lòng đợi ít phút rồi thử lại.',
    tone: 'tone-amber',
    barGradient: 'linear-gradient(90deg, #f59e0b, #e11d48)',
    iconSvg: '<svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"/></svg>',
  },
  500: {
    badge: 'Lỗi hệ thống',
    title: 'Đã xảy ra sự cố máy chủ',
    message: 'Hệ thống gặp lỗi ngoài ý muốn khi xử lý yêu cầu. Vui lòng tải lại trang hoặc thử lại sau.',
    tone: 'tone-rose',
    barGradient: 'linear-gradient(90deg, #e11d48, #4f46e5)',
    iconSvg: '<svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z"/></svg>',
  },
};

const defaultErrorHtmlCache = new Map();

export function renderErrorPageHtml({
  status = 404,
  title = '',
  message = '',
  detail = '',
  appName = 'CAKE • Quản lý quỹ chung',
  homeUrl = '/',
  showHomeButton = true,
} = {}) {
  const code = Number(status) || 404;
  const isCacheable = !title && !message && !detail && homeUrl === '/';
  const cacheKey = isCacheable ? `${code}|${appName}|${showHomeButton ? 1 : 0}` : '';
  if (cacheKey) {
    const cached = defaultErrorHtmlCache.get(cacheKey);
    if (cached) return cached;
  }

  const preset = ERROR_PRESETS[code] || (code >= 500 ? ERROR_PRESETS[500] : ERROR_PRESETS[404]);
  const safeAppName = escapeHtml(String(appName || '').trim() || 'CAKE • Quản lý quỹ chung');
  const safeTitle = escapeHtml(title || preset.title);
  const safeMessage = escapeHtml(message || preset.message);
  const safeDetail = detail ? escapeHtml(detail) : '';
  const safeHomeUrl = escapeHtml(homeUrl || '/');

  const html = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="referrer" content="no-referrer" />
  <title>${code} • ${safeTitle} — ${safeAppName}</title>
  <style>${ERROR_PAGE_CSS}</style>
</head>
<body class="${preset.tone}">
  <main>
    <div class="err-accent-bar" style="background:${preset.barGradient}"></div>
    <div class="err-body">
      <div class="err-icon">${preset.iconSvg}</div>
      <div class="err-meta">
        <div class="err-badge"><span>HTTP ${code}</span><span>•</span><span>${preset.badge}</span></div>
        <div class="err-code">${code}</div>
        <h1>${safeTitle}</h1>
      </div>
      <p>${safeMessage}</p>
      ${safeDetail ? `<div class="err-detail">${safeDetail}</div>` : ''}
      <div class="err-actions">
        ${showHomeButton ? `<a href="${safeHomeUrl}" class="btn-home">Về trang chủ</a>` : ''}
        <a href="" class="btn-reload">Tải lại trang</a>
      </div>
    </div>
    <div class="err-footer">${safeAppName}</div>
  </main>
</body>
</html>`;

  if (cacheKey) {
    if (defaultErrorHtmlCache.size >= 32) {
      const oldest = defaultErrorHtmlCache.keys().next().value;
      if (oldest !== undefined) defaultErrorHtmlCache.delete(oldest);
    }
    defaultErrorHtmlCache.set(cacheKey, html);
  }
  return html;
}
