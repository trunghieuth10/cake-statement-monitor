import { APP_CSS } from './styles.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ERROR_PRESETS = {
  400: {
    badge: 'Yêu cầu không hợp lệ',
    title: 'Dữ liệu gửi lên chưa đúng định dạng',
    message: 'Đường dẫn hoặc tham số truy cập không hợp lệ. Vui lòng kiểm tra lại và thử lại.',
    accentBg: 'bg-amber-50',
    accentBorder: 'border-amber-200',
    accentText: 'text-amber-700',
    iconBg: 'bg-amber-100 text-amber-600',
    barGradient: 'linear-gradient(90deg, #f59e0b, #fbbf24)',
    iconSvg: '<svg class="w-8 h-8" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z"/></svg>',
  },
  401: {
    badge: 'Chưa xác thực',
    title: 'Phiên truy cập đã hết hạn',
    message: 'Vui lòng đăng nhập lại hoặc lấy liên kết mới từ Telegram Bot để tiếp tục.',
    accentBg: 'bg-amber-50',
    accentBorder: 'border-amber-200',
    accentText: 'text-amber-700',
    iconBg: 'bg-amber-100 text-amber-600',
    barGradient: 'linear-gradient(90deg, #f59e0b, #ec4899)',
    iconSvg: '<svg class="w-8 h-8" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z"/></svg>',
  },
  403: {
    badge: 'Không có quyền truy cập',
    title: 'Truy cập bị từ chối',
    message: 'Bạn không có quyền truy cập tài nguyên này hoặc tên miền hiện tại chưa được cấp phép.',
    accentBg: 'bg-rose-50',
    accentBorder: 'border-rose-200',
    accentText: 'text-rose-700',
    iconBg: 'bg-rose-100 text-rose-600',
    barGradient: 'linear-gradient(90deg, #e11d48, #db2777)',
    iconSvg: '<svg class="w-8 h-8" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m0-10.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.75c0 5.592 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.57-.598-3.75h-.152c-3.196 0-6.1-1.25-8.25-3.286Zm0 13.036h.008v.008H12v-.008Z"/></svg>',
  },
  404: {
    badge: 'Không tìm thấy',
    title: 'Trang hoặc liên kết không tồn tại',
    message: 'Đường dẫn bạn vừa mở không tồn tại, đã đổi alias hoặc liên kết chia sẻ đã bị xóa.',
    accentBg: 'bg-cake-50',
    accentBorder: 'border-rose-200',
    accentText: 'text-cake-700',
    iconBg: 'bg-cake-50 text-cake-600',
    barGradient: 'linear-gradient(90deg, #ec4899, #4f46e5)',
    iconSvg: '<svg class="w-8 h-8" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z"/></svg>',
  },
  405: {
    badge: 'Phương thức không hợp lệ',
    title: 'Thao tác không được hỗ trợ',
    message: 'Phương thức gửi yêu cầu tới đường dẫn này không được hệ thống hỗ trợ.',
    accentBg: 'bg-slate-100',
    accentBorder: 'border-slate-200',
    accentText: 'text-slate-700',
    iconBg: 'bg-slate-100 text-slate-600',
    barGradient: 'linear-gradient(90deg, #64748b, #475569)',
    iconSvg: '<svg class="w-8 h-8" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M18.364 18.364A9 9 0 0 0 5.636 5.636m12.728 12.728A9 9 0 0 1 5.636 5.636m12.728 12.728L5.636 5.636"/></svg>',
  },
  429: {
    badge: 'Giới hạn tần suất',
    title: 'Quá nhiều yêu cầu cùng lúc',
    message: 'Hệ thống tạm giới hạn truy cập để bảo vệ dịch vụ. Vui lòng đợi ít phút rồi thử lại.',
    accentBg: 'bg-amber-50',
    accentBorder: 'border-amber-200',
    accentText: 'text-amber-700',
    iconBg: 'bg-amber-100 text-amber-600',
    barGradient: 'linear-gradient(90deg, #f59e0b, #e11d48)',
    iconSvg: '<svg class="w-8 h-8" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"/></svg>',
  },
  500: {
    badge: 'Lỗi hệ thống',
    title: 'Đã xảy ra sự cố máy chủ',
    message: 'Hệ thống gặp lỗi ngoài ý muốn khi xử lý yêu cầu. Vui lòng tải lại trang hoặc thử lại sau.',
    accentBg: 'bg-rose-50',
    accentBorder: 'border-rose-200',
    accentText: 'text-rose-700',
    iconBg: 'bg-rose-100 text-rose-600',
    barGradient: 'linear-gradient(90deg, #e11d48, #4f46e5)',
    iconSvg: '<svg class="w-8 h-8" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z"/></svg>',
  },
};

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
  const preset = ERROR_PRESETS[code] || (code >= 500 ? ERROR_PRESETS[500] : ERROR_PRESETS[404]);
  const safeAppName = escapeHtml(String(appName || '').trim() || 'CAKE • Quản lý quỹ chung');
  const safeTitle = escapeHtml(title || preset.title);
  const safeMessage = escapeHtml(message || preset.message);
  const safeDetail = detail ? escapeHtml(detail) : '';
  const safeHomeUrl = escapeHtml(homeUrl || '/');

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${code} • ${safeTitle} — ${safeAppName}</title>
  <style>${APP_CSS}</style>
  <style>
    body { font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
    .err-accent-bar { height: 4px; width: 100%; background: ${preset.barGradient}; }
    .err-code { font-size: 3rem; line-height: 1; letter-spacing: -0.04em; }
    .w-16 { width: 4rem; }
    .h-16 { height: 4rem; }
  </style>
</head>
<body class="bg-slate-50 text-slate-800 min-h-screen flex flex-col items-center justify-center p-4 antialiased">
  <main class="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-lg overflow-hidden">
    <div class="err-accent-bar"></div>
    <div class="p-6 sm:p-8 text-center space-y-4">
      <div class="w-16 h-16 rounded-2xl ${preset.iconBg} flex items-center justify-center mx-auto">
        ${preset.iconSvg}
      </div>

      <div class="space-y-1.5">
        <div class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold ${preset.accentBg} ${preset.accentText} border ${preset.accentBorder}">
          <span>HTTP ${code}</span>
          <span>•</span>
          <span>${escapeHtml(preset.badge)}</span>
        </div>
        <div class="err-code font-extrabold text-slate-900 tabular-nums pt-1">${code}</div>
        <h1 class="text-lg font-bold text-slate-900">${safeTitle}</h1>
      </div>

      <p class="text-sm text-slate-600 leading-relaxed">${safeMessage}</p>

      ${safeDetail ? `<div class="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs font-mono text-slate-600 break-all">${safeDetail}</div>` : ''}

      <div class="pt-2 flex flex-wrap items-center justify-center gap-2">
        ${showHomeButton ? `<a href="${safeHomeUrl}" class="px-4 py-2.5 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold shadow-sm transition">Về trang chủ</a>` : ''}
        <a href="" class="px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium transition">Tải lại trang</a>
      </div>
    </div>
    <div class="px-6 py-3 bg-slate-50 border-t border-slate-100 text-center text-xs text-slate-400">
      ${safeAppName}
    </div>
  </main>
</body>
</html>`;
}
