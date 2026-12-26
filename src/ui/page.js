// src/ui/page.js
import { APP_CSS } from './styles.js';

const DEFAULT_APP_NAME = 'CAKE • Quản lý quỹ chung';

const assetEncoder = new TextEncoder();

function fnv1aHex(str) {
  let h = 0x811c9dc5;
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function escapeHtmlAttr(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderAppHtml(initialContext = {}) {
  const { externalAssets = false, ...publicInitCtx } = initialContext || {};
  const cspNonce = String(publicInitCtx?.cspNonce || '').replace(/[^A-Za-z0-9+/=_-]/g, '');
  const nonceAttr = cspNonce ? ` nonce="${cspNonce}"` : '';
  const rawAppName = String(publicInitCtx?.appName || '').trim() || DEFAULT_APP_NAME;
  const safeAppName = escapeHtmlAttr(rawAppName);
  const safeInitialJson = JSON.stringify({ ...publicInitCtx, appName: rawAppName })
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const cssTag = externalAssets
    ? `<link rel="stylesheet" href="${APP_CSS_PATH}" />`
    : `<style${nonceAttr}>${APP_CSS}</style>`;

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="referrer" content="no-referrer" />
  <title>${safeAppName}</title>
  ${cssTag}
  <script${nonceAttr} src="https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js" integrity="sha384-NrKB+u6Ts6AtkIhwPixiKTzgSKNblyhlk0Sohlgar9UHUBzai/sgnNNWWd291xqt" crossorigin="anonymous" defer></script>
  <style${nonceAttr}>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; }
    .tabular-nums { font-variant-numeric: tabular-nums; }
  </style>
</head>
<body class="bg-slate-50 text-slate-800 min-h-screen flex flex-col antialiased">
  <div id="toast-container" class="fixed top-4 right-4 z-[9999] flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"></div>

  <!-- Floating Draggable Circular Job Widget -->
  <div id="job-dock" class="hidden fixed z-[65] select-none" style="top:14px;right:14px;left:auto;touch-action:none;">
    <button type="button" id="job-pill" title="Hàng đợi tác vụ (kéo để di chuyển)" class="relative w-12 h-12 rounded-full bg-white hover:bg-cake-50 text-slate-800 shadow-lg border border-slate-200 flex items-center justify-center cursor-grab active:cursor-grabbing transition-transform active:scale-95">
      <svg class="absolute inset-0 w-full h-full -rotate-90 pointer-events-none" viewBox="0 0 48 48">
        <circle cx="24" cy="24" r="20" fill="none" stroke="#e2e8f0" stroke-width="3"></circle>
        <circle id="job-ring" cx="24" cy="24" r="20" fill="none" stroke="#db2777" stroke-width="3" stroke-linecap="round" stroke-dasharray="125.66" stroke-dashoffset="125.66"></circle>
      </svg>
      <span id="job-pill-icon" class="text-xs font-bold leading-none pointer-events-none text-cake-600">0</span>
      <span id="job-pill-badge" class="hidden absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-cake-600 text-white font-extrabold text-[10px] flex items-center justify-center shadow pointer-events-none">0</span>
    </button>
    <div id="job-drawer" class="hidden fixed z-[66] w-[min(22rem,calc(100vw-1.5rem))] bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden">
      <div class="flex items-center justify-between px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-slate-800">
        <span class="text-xs font-bold">Hàng đợi tác vụ (lần lượt)</span>
        <div class="flex items-center gap-2">
          <button type="button" id="btn-clear-done-jobs" class="text-[11px] font-medium text-cake-600 hover:text-cake-700 underline">Xóa đã xong</button>
          <button type="button" id="btn-collapse-jobs" class="text-slate-400 hover:text-slate-700 text-base leading-none font-bold">&times;</button>
        </div>
      </div>
      <div id="job-list" class="max-h-72 overflow-y-auto divide-y divide-slate-100 p-2 space-y-1.5"></div>
    </div>
  </div>

  <!-- Admin Login View -->
  <div id="login-view" class="hidden flex-1 flex items-center justify-center p-4">
    <div class="bg-white border border-slate-200 rounded-2xl shadow-sm max-w-md w-full p-8">
      <div class="w-14 h-14 rounded-2xl bg-gradient-to-br from-cake-500 to-indigo-600 text-white flex items-center justify-center mx-auto mb-5 shadow-sm">
        <svg class="w-7 h-7" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
        </svg>
      </div>
      <h1 id="login-app-title" class="text-xl font-bold text-slate-900 text-center mb-1">${safeAppName}</h1>
      <p id="login-subtitle" class="text-sm text-slate-500 text-center mb-6">
        Đăng nhập bằng mật khẩu quản trị (Admin) để quản lý toàn bộ quỹ &amp; báo cáo.
      </p>

      <div id="login-error-box" class="hidden mb-4 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium"></div>

      <div id="auto-password-hint" class="hidden mb-4 px-3.5 py-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs leading-relaxed">
        <div class="font-semibold mb-1">Mật khẩu Admin khởi tạo tự động (chỉ hiển thị lần đầu):</div>
        <div class="flex items-center justify-between gap-2 bg-white/80 rounded-lg px-2.5 py-1.5 border border-amber-200">
          <code id="auto-password-value" class="font-mono font-bold text-sm select-all"></code>
          <button type="button" id="btn-fill-hint" class="text-xs font-semibold text-cake-600 hover:text-cake-700">Điền nhanh</button>
        </div>
      </div>

      <form id="login-form" class="space-y-4">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1.5">Mật khẩu Admin</label>
          <input id="login-password" type="password" required autocomplete="current-password" placeholder="Nhập ADMIN_PASSWORD..." class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-cake-500 focus:bg-white" />
        </div>
        <button id="btn-login" type="submit" class="w-full py-2.5 px-4 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold transition shadow-sm">
          Đăng nhập Admin
        </button>
      </form>

      <div id="passkey-login-wrap" class="${initialContext?.passkeyAvailable ? '' : 'hidden '}mt-3">
        <button id="btn-passkey-login" type="button" class="w-full py-2.5 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold transition flex items-center justify-center gap-2 shadow-2xs">
          <svg class="w-4 h-4 text-cake-600" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M12 11c0 3.517-1.009 6.799-2.753 9.571m-3.44-2.04l.054-.09A13.916 13.916 0 008 11a4 4 0 118 0c0 1.017-.07 2.019-.203 3m-2.118 6.844A21.88 21.88 0 0015.171 17m3.839 1.132c.645-2.266.99-4.659.99-7.132A8 8 0 008 4.07M3 15.364c.64-1.319 1-2.8 1-4.364 0-1.457.39-2.823 1.07-4" />
          </svg>
          <span>Đăng nhập bằng Passkey</span>
        </button>
      </div>

      <div class="mt-6 pt-5 border-t border-slate-100 text-center">
        <p class="text-xs text-slate-500">
          Hoặc dùng lệnh <code class="px-1.5 py-0.5 rounded bg-slate-100 font-semibold text-cake-700">/config</code> trong Telegram Bot để mở nhanh theo nhóm chat, hay <code class="px-1.5 py-0.5 rounded bg-slate-100 font-semibold text-cake-700">/list</code> để cấu hình trực tiếp trên Telegram.
        </p>
      </div>
    </div>
  </div>

  <!-- Main App -->
  <div id="app-shell" class="hidden flex-1 flex flex-col">
    <header class="bg-white border-b border-slate-200 sticky top-0 z-30">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between py-3.5 gap-3">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-gradient-to-br from-cake-500 to-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M21 12a2.25 2.25 0 00-2.25-2.25H15a3 3 0 11-6 0H5.25A2.25 2.25 0 003 12m18 0v6a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 18v-6m18 0V9M3 12V9m18 0a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 9m18 0V6a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 6v3" />
              </svg>
            </div>
            <div>
              <div class="flex items-center gap-2">
                <h1 id="header-app-title" class="text-base sm:text-lg font-bold text-slate-900">${safeAppName}</h1>
                <span id="header-chat-badge" class="px-2 py-0.5 rounded-full text-xs font-medium bg-indigo-50 text-indigo-700 border border-indigo-100">Telegram</span>
              </div>
              <p class="text-xs text-slate-500 mt-0.5">
                Phiên: <strong id="header-user-name" class="text-slate-700 font-semibold">...</strong>
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button id="btn-refresh" type="button" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-medium transition">
              Làm mới
            </button>
            <button id="btn-open-share" type="button" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs sm:text-sm font-semibold transition">
              Chia sẻ
            </button>
            <button id="btn-scan-all" type="button" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-xs sm:text-sm font-semibold transition shadow-sm">
              Quét ngay
            </button>
            <button id="btn-open-account" type="button" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-medium transition">
              Tài khoản
            </button>
            <button id="btn-logout" type="button" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 text-slate-600 text-xs sm:text-sm font-medium transition">
              Đăng xuất
            </button>
          </div>
        </div>

        <nav class="flex gap-5 overflow-x-auto -mb-px">
          <button type="button" data-tab="dashboard" class="tab-btn whitespace-nowrap py-3 px-1 border-b-2 font-semibold text-sm border-cake-600 text-cake-600">
            Tổng quan &amp; Báo cáo
          </button>
          <button type="button" data-tab="settings" class="tab-btn whitespace-nowrap py-3 px-1 border-b-2 font-medium text-sm border-transparent text-slate-500 hover:text-slate-700">
            Cấu hình Quỹ (<span id="settings-fund-count">0</span>)
          </button>
          <button type="button" data-tab="admin-telegram" class="hidden tab-btn admin-only-tab whitespace-nowrap py-3 px-1 border-b-2 font-medium text-sm border-transparent text-slate-500 hover:text-slate-700">
            Telegram Bot
          </button>
          <button type="button" data-tab="admin-users" class="hidden tab-btn admin-only-tab whitespace-nowrap py-3 px-1 border-b-2 font-medium text-sm border-transparent text-slate-500 hover:text-slate-700">
            User &amp; Phiên
          </button>
          <button type="button" data-tab="admin-settings" class="hidden tab-btn admin-only-tab whitespace-nowrap py-3 px-1 border-b-2 font-medium text-sm border-transparent text-slate-500 hover:text-slate-700">
            Cài đặt
          </button>
          <button type="button" data-tab="admin-logs" class="hidden tab-btn admin-only-tab whitespace-nowrap py-3 px-1 border-b-2 font-medium text-sm border-transparent text-slate-500 hover:text-slate-700">
            Logs
          </button>
        </nav>
      </div>
    </header>

    <main class="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
      <!-- TAB 1: DASHBOARD -->
      <section id="tab-dashboard" class="space-y-5">
        <div class="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 shadow-xs space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <button type="button" id="btn-toggle-filters" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700">
                <span id="filter-toggle-label">Hiện bộ lọc</span>
                <span id="filter-active-badge" class="hidden px-1.5 py-0.5 rounded-full bg-cake-600 text-white text-[10px] font-bold">0</span>
              </button>
              <span class="text-xs text-slate-500 hidden sm:inline">Lọc theo quỹ, loại, ngày, số tiền, từ khóa</span>
            </div>
            <button type="button" id="btn-reset-filters" class="text-xs font-medium text-slate-500 hover:text-rose-600">Xóa lọc</button>
          </div>

          <div id="filter-fields-panel" class="hidden grid grid-cols-2 lg:grid-cols-12 gap-2.5 sm:gap-3 items-end pt-2 border-t border-slate-100">
            <div class="col-span-1 lg:col-span-2">
              <label class="block text-[11px] font-semibold text-slate-600 mb-1">Quỹ Cake</label>
              <select id="filter-fund" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs sm:text-sm">
                <option value="all">Tất cả các quỹ</option>
              </select>
            </div>
            <div class="col-span-1 lg:col-span-2">
              <label class="block text-[11px] font-semibold text-slate-600 mb-1">Loại GD</label>
              <select id="filter-type" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs sm:text-sm">
                <option value="all">Tất cả</option>
                <option value="income">Chỉ Thu (+)</option>
                <option value="expense">Chỉ Chi (-)</option>
              </select>
            </div>
            <div class="col-span-1 lg:col-span-2">
              <label class="block text-[11px] font-semibold text-slate-600 mb-1">Từ ngày</label>
              <input id="filter-from" type="date" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs sm:text-sm" />
            </div>
            <div class="col-span-1 lg:col-span-2">
              <label class="block text-[11px] font-semibold text-slate-600 mb-1">Đến ngày</label>
              <input id="filter-to" type="date" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs sm:text-sm" />
            </div>
            <div class="col-span-1 lg:col-span-2">
              <label class="block text-[11px] font-semibold text-slate-600 mb-1">Tiền tối thiểu</label>
              <input id="filter-min-amount" type="number" min="0" placeholder="VD: 50000" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs sm:text-sm" />
            </div>
            <div class="col-span-1 lg:col-span-2">
              <label class="block text-[11px] font-semibold text-slate-600 mb-1">Tiền tối đa</label>
              <input id="filter-max-amount" type="number" min="0" placeholder="Không giới hạn" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs sm:text-sm" />
            </div>
            <div class="col-span-1 lg:col-span-3">
              <label class="block text-[11px] font-semibold text-slate-600 mb-1">Sắp xếp</label>
              <select id="filter-sort" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs sm:text-sm">
                <option value="newest">Mới nhất</option>
                <option value="oldest">Cũ nhất</option>
                <option value="amount_desc">Số tiền lớn nhất</option>
                <option value="amount_asc">Số tiền nhỏ nhất</option>
              </select>
            </div>
            <div class="col-span-1 lg:col-span-9">
              <label class="block text-[11px] font-semibold text-slate-600 mb-1">Tìm kiếm</label>
              <input id="filter-search" type="text" placeholder="Đối tác, nội dung hoặc ghi chú..." class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs sm:text-sm" />
            </div>
          </div>
        </div>

        <div id="fund-quick-bar" class="hidden bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 sm:px-4 sm:py-3 flex flex-wrap items-center gap-2">
          <span class="text-[11px] font-semibold uppercase tracking-wide text-slate-500 shrink-0">Quỹ:</span>
          <div id="fund-quick-pills" class="flex flex-wrap items-center gap-1.5 flex-1 min-w-0"></div>
          <div id="fund-quick-select-wrap" class="hidden flex-1 min-w-[200px] max-w-sm">
            <select id="fund-quick-select" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-800">
              <option value="all">Tất cả các quỹ</option>
            </select>
          </div>
        </div>

        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div class="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-5">
            <div class="text-[11px] sm:text-xs font-semibold uppercase text-slate-500 mb-1.5">Số dư hiện tại</div>
            <div id="kpi-balance" class="text-lg sm:text-2xl font-bold text-slate-900 tabular-nums truncate">0 đ</div>
          </div>
          <div class="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-5">
            <div class="text-[11px] sm:text-xs font-semibold uppercase text-slate-500 mb-1.5">Tổng Thu (trong kỳ)</div>
            <div id="kpi-income" class="text-lg sm:text-2xl font-bold text-emerald-600 tabular-nums truncate">+0 đ</div>
            <div id="kpi-income-count" class="text-[11px] sm:text-xs text-slate-500 mt-1">0 giao dịch</div>
          </div>
          <div class="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-5">
            <div class="text-[11px] sm:text-xs font-semibold uppercase text-slate-500 mb-1.5">Tổng Chi (trong kỳ)</div>
            <div id="kpi-expense" class="text-lg sm:text-2xl font-bold text-rose-600 tabular-nums truncate">-0 đ</div>
            <div id="kpi-expense-count" class="text-[11px] sm:text-xs text-slate-500 mt-1">0 giao dịch</div>
          </div>
          <div class="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-5">
            <div class="text-[11px] sm:text-xs font-semibold uppercase text-slate-500 mb-1.5">Chênh lệch ròng</div>
            <div id="kpi-net-flow" class="text-lg sm:text-2xl font-bold text-indigo-600 tabular-nums truncate">0 đ</div>
            <div id="kpi-tx-count" class="text-[11px] sm:text-xs text-slate-500 mt-1">Tổng 0 giao dịch</div>
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div class="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h2 class="text-sm font-bold text-slate-900">Dòng tiền Thu vs Chi theo ngày</h2>
              <div class="flex flex-wrap items-center gap-1">
                <button type="button" data-preset="today" class="date-preset-btn px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700">Hôm nay</button>
                <button type="button" data-preset="7d" class="date-preset-btn px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700">7 ngày</button>
                <button type="button" data-preset="month" class="date-preset-btn px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700">Tháng này</button>
                <button type="button" data-preset="prev_month" class="date-preset-btn px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700">Tháng trước</button>
                <button type="button" data-preset="year" class="date-preset-btn px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700">Năm nay</button>
                <button type="button" data-preset="all" class="date-preset-btn px-2 py-1 rounded-lg border border-cake-200 bg-cake-50 text-[11px] font-semibold text-cake-700">Tất cả</button>
              </div>
            </div>
            <div class="h-64 relative"><canvas id="chart-cashflow"></canvas></div>
          </div>
          <div class="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5">
            <div class="flex items-center justify-between mb-3">
              <h2 class="text-sm font-bold text-slate-900">Top đối tác</h2>
              <div class="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
                <button type="button" id="doughnut-mode-expense" class="px-2.5 py-1 rounded-md bg-white text-slate-900 shadow-xs">Chi</button>
                <button type="button" id="doughnut-mode-income" class="px-2.5 py-1 rounded-md text-slate-600">Thu</button>
              </div>
            </div>
            <div class="h-64 relative"><canvas id="chart-partners"></canvas></div>
          </div>
        </div>

        <div id="chart-by-fund-card" class="hidden bg-white border border-slate-200 rounded-2xl p-5">
          <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 class="text-sm font-bold text-slate-900">Biểu đồ theo dõi theo từng quỹ</h2>
              <p class="text-[11px] text-slate-500">Bấm trực tiếp vào cột của quỹ để lọc nhanh KPI, biểu đồ &amp; giao dịch</p>
            </div>
            <div class="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
              <button type="button" id="fund-chart-mode-flow" class="px-2.5 py-1 rounded-md bg-white text-slate-900 shadow-xs font-semibold">Thu / Chi</button>
              <button type="button" id="fund-chart-mode-balance" class="px-2.5 py-1 rounded-md text-slate-600">Số dư</button>
            </div>
          </div>
          <div class="h-64 relative"><canvas id="chart-by-fund"></canvas></div>
        </div>

        <div class="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div class="px-4 py-3 sm:px-5 sm:py-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center md:justify-between gap-2.5">
            <div class="flex items-center justify-between md:block">
              <h2 class="text-sm font-bold text-slate-900">Chi tiết giao dịch</h2>
              <p id="tx-table-subtitle" class="text-xs text-slate-500">0 giao dịch</p>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-4 md:flex md:flex-wrap md:items-center gap-1.5 md:gap-2">
              <button id="btn-open-resend" type="button" class="px-2.5 py-2 md:px-3 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-800 whitespace-nowrap truncate">
                Gửi lại
              </button>
              <button id="btn-open-bulk-delete" type="button" class="px-2.5 py-2 md:px-3 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-700 whitespace-nowrap truncate">
                Xóa
              </button>
              <button id="btn-open-dedupe" type="button" class="px-2.5 py-2 md:px-3 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-xs font-semibold text-teal-700 whitespace-nowrap truncate">
                Dọn trùng
              </button>
              <button id="btn-open-import" type="button" class="px-2.5 py-2 md:px-3 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-xs font-semibold text-indigo-700 whitespace-nowrap truncate">
                + Import cũ
              </button>
              <button id="btn-export-csv" type="button" class="px-2.5 py-2 md:px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-emerald-700 whitespace-nowrap truncate">
                Xuất CSV
              </button>
            </div>
          </div>

          <!-- Mobile Sort & Filter Bar -->
          <div class="block md:hidden border-b border-slate-200 bg-slate-50 px-3 py-2 space-y-2">
            <div class="flex items-center justify-between gap-1.5">
              <label id="mob-select-all-wrap" class="inline-flex items-center gap-1.5 text-xs text-slate-600 font-medium shrink-0">
                <input id="tx-select-all-mobile" type="checkbox" class="w-4 h-4 rounded border-slate-300 text-cake-600" />
                <span>Chọn</span>
              </label>
              <div class="flex items-center gap-1.5 overflow-x-auto">
                <button type="button" id="mob-sort-time" class="px-2 py-1 rounded-lg border border-cake-500 bg-cake-50 text-[11px] font-semibold text-cake-700 whitespace-nowrap">Thời gian ↓</button>
                <button type="button" id="mob-sort-amount" class="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-700 whitespace-nowrap">Số tiền ↕</button>
                <button type="button" id="mob-toggle-filter" class="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-700 whitespace-nowrap">Lọc ▾</button>
              </div>
            </div>
            <div id="mob-filter-panel" class="hidden grid grid-cols-2 gap-1.5 pt-1">
              <select id="mob-filter-fund" class="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700">
                <option value="all">Tất cả quỹ</option>
              </select>
              <select id="mob-filter-type" class="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700">
                <option value="all">Thu &amp; Chi</option>
                <option value="income">Thu (+)</option>
                <option value="expense">Chi (-)</option>
              </select>
              <input id="mob-filter-search" type="text" placeholder="Tìm đối tác, nội dung, ghi chú..." class="col-span-2 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700" />
              <input id="mob-filter-min-amount" type="number" min="0" placeholder="Số tiền ≥" class="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700" />
              <button type="button" id="mob-filter-reset" class="w-full rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:text-rose-600 px-2.5 py-1.5 text-xs font-medium text-slate-600">Xóa bộ lọc</button>
            </div>
          </div>

          <!-- Mobile Card List -->
          <div id="tx-mobile-list" class="block md:hidden divide-y divide-slate-100"></div>

          <!-- Desktop Table -->
          <div class="hidden md:block overflow-x-auto">
            <table class="min-w-full divide-y divide-slate-200 text-sm">
              <thead class="bg-slate-50 text-slate-500 text-xs uppercase">
                <tr>
                  <th id="th-tx-select" class="px-3 py-3 text-center w-9">
                    <input id="tx-select-all" type="checkbox" class="w-4 h-4 rounded border-slate-300 text-cake-600" />
                  </th>
                  <th id="th-sort-time" title="Bấm để sắp xếp theo Thời gian" class="px-4 py-3 text-left cursor-pointer select-none hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap">
                    <span>Thời gian</span> <span id="sort-ind-time" class="text-cake-600 font-bold">↓</span>
                  </th>
                  <th id="th-filter-fund" title="Bấm để lọc theo Quỹ" class="px-4 py-3 text-left cursor-pointer select-none hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap">
                    <span>Quỹ</span> <span id="filter-ind-fund" class="text-slate-400">▾</span>
                  </th>
                  <th id="th-filter-type" title="Bấm để lọc Thu/Chi" class="px-4 py-3 text-left cursor-pointer select-none hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap">
                    <span>Loại</span> <span id="filter-ind-type" class="text-slate-400">▾</span>
                  </th>
                  <th id="th-filter-partner" title="Bấm để lọc theo Đối tác" class="px-4 py-3 text-left cursor-pointer select-none hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap">
                    <span>Đối tác</span> <span id="filter-ind-partner" class="text-slate-400">▾</span>
                  </th>
                  <th id="th-filter-detail" title="Bấm để lọc Nội dung &amp; Ghi chú" class="px-4 py-3 text-left cursor-pointer select-none hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap">
                    <span>Nội dung &amp; Ghi chú</span> <span id="filter-ind-detail" class="text-slate-400">▾</span>
                  </th>
                  <th id="th-sort-amount" title="Bấm để sắp xếp theo Số tiền" class="px-4 py-3 text-right cursor-pointer select-none hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap">
                    <span>Số tiền</span> <span id="sort-ind-amount" class="text-slate-400">↕</span>
                  </th>
                  <th id="th-tx-actions" class="px-4 py-3 text-right">Thao tác</th>
                </tr>
                <tr id="tx-col-filter-row" class="hidden bg-white border-t border-slate-200 normal-case font-normal">
                  <th id="th-tx-select-filter" class="px-2 py-1.5"></th>
                  <th class="px-2 py-1.5">
                    <select id="col-filter-sort" class="w-full min-w-[96px] rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-1 text-[11px] font-medium text-slate-700">
                      <option value="newest">Mới nhất ↓</option>
                      <option value="oldest">Cũ nhất ↑</option>
                      <option value="amount_desc">Tiền lớn ↓</option>
                      <option value="amount_asc">Tiền nhỏ ↑</option>
                    </select>
                  </th>
                  <th class="px-2 py-1.5">
                    <select id="col-filter-fund" class="w-full min-w-[96px] rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-1 text-[11px] font-medium text-slate-700">
                      <option value="all">Tất cả</option>
                    </select>
                  </th>
                  <th class="px-2 py-1.5">
                    <select id="col-filter-type" class="w-full min-w-[74px] rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-1 text-[11px] font-medium text-slate-700">
                      <option value="all">Tất cả</option>
                      <option value="income">Thu (+)</option>
                      <option value="expense">Chi (-)</option>
                    </select>
                  </th>
                  <th colspan="2" class="px-2 py-1.5">
                    <input id="col-filter-search" type="text" placeholder="Lọc nhanh đối tác, nội dung, ghi chú..." class="w-full min-w-[160px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-700" />
                  </th>
                  <th class="px-2 py-1.5">
                    <input id="col-filter-min-amount" type="number" min="0" placeholder="≥ Số tiền" class="w-full min-w-[84px] rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-right text-slate-700" />
                  </th>
                  <th id="th-tx-actions-filter" class="px-2 py-1.5 text-right">
                    <button type="button" id="btn-col-reset" title="Xóa bộ lọc" class="px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-rose-50 hover:text-rose-600 text-[11px] font-medium text-slate-500">Xóa</button>
                  </th>
                </tr>
              </thead>
              <tbody id="tx-tbody" class="divide-y divide-slate-100"></tbody>
            </table>
          </div>
          <div id="tx-scroll-sentinel" class="h-1 w-full"></div>
          <div class="px-4 py-3 sm:px-5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-2">
              <span id="tx-page-info">Đang hiển thị 0 / 0 giao dịch</span>
              <select id="tx-page-size" title="Số dòng mỗi lần tải" class="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 font-medium">
                ${(Array.isArray(initialContext?.pageSizeOptions) && initialContext.pageSizeOptions.length ? initialContext.pageSizeOptions : [20, 50, 100])
                  .map((n) => `<option value="${Number(n)}">${Number(n)} dòng / lần</option>`)
                  .join('')}
              </select>
            </div>
            <div class="flex items-center gap-2">
              <button id="btn-load-more-tx" type="button" class="hidden px-3.5 py-1.5 rounded-lg border border-cake-200 bg-cake-50 hover:bg-cake-100 text-cake-700 font-semibold disabled:opacity-50">Tải thêm giao dịch</button>
              <span id="tx-all-loaded" class="hidden text-[11px] text-slate-400">Đã tải hết</span>
            </div>
            <div class="hidden">
              <button id="btn-prev-page" type="button" class="px-3 py-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40">Trước</button>
              <button id="btn-next-page" type="button" class="px-3 py-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40">Sau</button>
            </div>
          </div>
        </div>
      </section>

      <!-- TAB 2: SETTINGS -->
      <section id="tab-settings" class="hidden grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div class="lg:col-span-5 space-y-6">
        <div class="bg-white border border-slate-200 rounded-2xl p-6">
          <div class="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 id="fund-form-title" class="text-base font-bold text-slate-900">Thêm link sao kê Cake mới</h2>
            <span id="user-quota-banner" class="px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-slate-100 text-slate-600">Đang tải giới hạn...</span>
          </div>
          <form id="fund-form" class="space-y-4">
            <input type="hidden" id="fund-edit-id" value="" />
            <div id="fund-url-wrap">
              <label class="block text-xs font-semibold text-slate-700 mb-1">Link sao kê Cake *</label>
              <input id="fund-url" type="url" required placeholder="https://statement.cake.vn/view?encoded_id=..." class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Tên gợi nhớ</label>
              <input id="fund-name" type="text" placeholder="VD: Quỹ ăn trưa, Quỹ đá bóng..." class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
            </div>
            <div id="fund-chat-id-wrap">
              <label class="block text-xs font-semibold text-slate-700 mb-1">Liên kết quỹ thuộc về (Telegram Chat ID chủ quỹ)</label>
              <input id="fund-chat-id" type="text" placeholder="VD: 123456789 hoặc để trống (= Admin)" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
            </div>
            <div id="fund-notify-chat-ids-wrap">
              <label class="block text-xs font-semibold text-slate-700 mb-1">Gửi thông báo tới (Các Chat ID / Nhóm, cách nhau dấu phẩy)</label>
              <input id="fund-notify-chat-ids" type="text" placeholder="Để trống = gửi về chủ quỹ; hoặc nhiều ID: 123456789, -100123456789" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Tần suất quét (phút)</label>
                <input id="fund-scan-interval" type="number" min="1" max="1440" value="5" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Ngưỡng tối thiểu (đ)</label>
                <input id="fund-min-amount" type="number" min="0" value="0" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
              </div>
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Loại giao dịch thông báo</label>
              <select id="fund-notify-type" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                <option value="all">Tất cả (Thu &amp; Chi)</option>
                <option value="income">Chỉ Thu</option>
                <option value="expense">Chỉ Chi</option>
              </select>
            </div>
            <div class="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Webhook URL (tùy chọn, song song Telegram)</label>
                <input id="fund-webhook-url" type="url" placeholder="https://example.com/webhook" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs" />
              </div>
              <div>
                <div class="flex items-center justify-between gap-2 mb-1">
                  <span class="text-[11px] font-semibold text-slate-600">Webhook Headers (tùy chọn)</span>
                  <button type="button" data-action="add-webhook-header" data-target="fund-webhook-headers-list" class="px-2 py-0.5 rounded-lg border border-cake-200 bg-white text-cake-700 text-[11px] font-semibold hover:bg-cake-50">+ Thêm Header</button>
                </div>
                <div id="fund-webhook-headers-list" class="space-y-1.5"></div>
              </div>
            </div>
            <label class="flex items-center gap-2.5 cursor-pointer select-none pt-1">
              <input id="fund-notify-enabled" type="checkbox" checked class="w-4 h-4 rounded border-slate-300 text-cake-600 focus:ring-cake-500" />
              <span class="text-xs font-medium text-slate-700">Gửi thông báo (Telegram &amp; Webhook) khi có giao dịch mới</span>
            </label>
            <div class="flex gap-2">
              <button type="submit" id="btn-save-fund" class="flex-1 py-2.5 px-4 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold">
                Lưu cấu hình &amp; Đồng bộ
              </button>
              <button type="button" id="btn-cancel-edit" class="hidden py-2.5 px-4 rounded-xl border border-slate-200 text-sm">Hủy</button>
            </div>
          </form>
        </div>

        </div>

        <div class="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6">
          <h2 class="text-base font-bold text-slate-900 mb-4">Danh sách quỹ đang theo dõi</h2>
          <div id="sources-list" class="space-y-3"></div>
        </div>
      </section>

      <!-- TAB 3: TELEGRAM BOT (ADMIN) -->
      <section id="tab-admin-telegram" class="hidden grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div class="lg:col-span-5 space-y-6">
          <!-- Cấu hình Telegram Bot API -->
          <div class="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="min-w-0 flex-1 basis-56">
                <h2 class="text-base font-bold text-slate-900">Cấu hình Telegram Bot API</h2>
                <p class="text-xs text-slate-500 mt-1">Nhập Bot Token từ <code>@BotFather</code> (lưu trong D1, không dùng biến môi trường). Khi lưu sẽ tự động rotate Webhook Secret, cập nhật Allowed Domain và đồng bộ webhook + menu lên Telegram.</p>
              </div>
              <span id="tele-bot-status-badge" class="px-2.5 py-1 rounded-xl text-xs font-semibold bg-slate-100 text-slate-600 max-w-full break-words leading-snug">Chưa cấu hình</span>
            </div>
            <form id="tele-bot-form" class="space-y-3">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Tên hiển thị Bot trên Telegram (tối đa 64 ký tự)</label>
                <input id="setting-tele-bot-name" type="text" maxlength="64" placeholder="Gợi ý: Cake Monitor - Báo Thu Chi" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Telegram Bot Token <span class="font-normal text-slate-400">(để trống nếu chỉ đổi tên Bot)</span></label>
                <input id="setting-tele-bot-token" type="password" autocomplete="off" placeholder="123456789:ABCdefGHIjklMNOpqrSTUvwxYZ" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-mono" />
              </div>
              <button type="submit" id="btn-save-tele-bot" class="w-full py-2.5 px-4 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold transition">
                Lưu cấu hình Bot &amp; Đồng bộ Telegram
              </button>
            </form>
          </div>

          <!-- Telegram Webhook Secret & Cloudflare WAF Rule -->
          <div class="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="min-w-0 flex-1 basis-56">
                <h2 class="text-base font-bold text-slate-900">Telegram Webhook Secret &amp; Cloudflare WAF</h2>
                <p class="text-xs text-slate-500 mt-1">Hệ thống tự sinh secret, lưu D1 và tự động gọi <code>setWebhook</code> tới Telegram Bot. Dùng biểu thức bên dưới để cấu hình Cloudflare Security Rule.</p>
              </div>
              <span id="webhook-sync-badge" class="px-2.5 py-1 rounded-xl text-xs font-semibold bg-slate-100 text-slate-600 max-w-full break-words leading-snug">Đang kiểm tra</span>
            </div>

            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">X-Telegram-Bot-Api-Secret-Token</label>
              <div class="flex gap-2">
                <input id="setting-webhook-secret" type="text" readonly class="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono text-slate-800" />
                <button type="button" id="btn-copy-wh-secret" class="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold">Copy</button>
                <button type="button" id="btn-rotate-wh-secret" class="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold">Rotate</button>
              </div>
            </div>

            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Cloudflare WAF Custom Rule Expression (Action: Block)</label>
              <div class="flex gap-2">
                <input id="setting-cf-waf-rule" type="text" readonly class="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono text-slate-700" />
                <button type="button" id="btn-copy-cf-rule" class="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold">Copy Rule</button>
              </div>
            </div>
          </div>

          <!-- User Telegram Admin -->
          <div class="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
            <div>
              <h2 class="text-base font-bold text-slate-900">User Telegram quyền Admin</h2>
              <p class="text-xs text-slate-500 mt-1">Nhập các Telegram User ID (cách nhau bởi dấu phẩy hoặc xuống dòng). Khi user này gõ <code>/config</code>, link sẽ có toàn quyền Admin.</p>
            </div>
            <form id="tele-admins-form" class="space-y-3">
              <textarea id="setting-tele-admins" rows="2" placeholder="VD: 123456789, 987654321" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-mono"></textarea>
              <button type="submit" class="w-full py-2 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold">Lưu danh sách Tele Admin</button>
            </form>
            <div class="pt-3 border-t border-slate-100">
              <label class="flex items-start gap-2.5 cursor-pointer select-none">
                <input id="setting-group-admin-only" type="checkbox" checked class="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500">
                <span class="text-xs text-slate-700 leading-relaxed">
                  <strong class="text-slate-900">Phân quyền Nhóm Telegram (mặc định bật):</strong> Chỉ <strong>Chủ nhóm (Owner)</strong> hoặc <strong>Quản trị viên nhóm</strong> mới nhận được token có quyền chỉnh sửa và sửa cấu hình quỹ; thành viên thường chỉ được xem.
                </span>
              </label>
              <label class="flex items-start gap-2.5 cursor-pointer select-none mt-2.5">
                <input id="setting-group-send-token-to-group" type="checkbox" class="mt-0.5 rounded text-amber-600 focus:ring-amber-500">
                <span class="text-xs text-slate-700 leading-relaxed">
                  <strong class="text-slate-900">Gửi link token trực tiếp vào nhóm (mặc định tắt):</strong> Khi Owner/Admin nhóm lấy token bằng <code>/config</code>, gửi thẳng link vào nhóm để mọi người cùng mở thay vì gửi qua tin nhắn riêng (DM).
                </span>
              </label>
            </div>
          </div>
        </div>

        <div class="lg:col-span-7 space-y-6">
          <!-- Gửi tin nhắn trực tiếp từ Telegram Bot -->
          <div class="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div>
              <h2 class="text-base font-bold text-slate-900">Gửi tin nhắn từ Telegram Bot</h2>
              <p class="text-xs text-slate-500 mt-1">Soạn và gửi thông báo trực tiếp từ Bot tới một hoặc nhiều tài khoản / nhóm chat Telegram.</p>
            </div>
            <form id="tele-send-form" class="space-y-3">
              <div class="space-y-2">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <label class="block text-xs font-semibold text-slate-700">Chọn người dùng / nhóm nhận tin <span id="tele-send-recipient-count" class="ml-1 font-normal text-indigo-700 tabular-nums">Đã chọn: 0</span></label>
                  <div class="flex items-center gap-1.5">
                    <button type="button" id="tele-send-recipient-select-all" class="px-2 py-1 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-semibold">Chọn tất cả</button>
                    <button type="button" id="tele-send-recipient-clear" class="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-[11px] font-medium">Bỏ chọn</button>
                  </div>
                </div>
                <input id="tele-send-recipient-search" type="text" placeholder="Tìm tên, @username hoặc Chat ID..." class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white" />
                <div id="tele-send-recipient-list" class="max-h-40 overflow-y-auto space-y-1 rounded-xl border border-slate-200 bg-slate-50/60 p-1.5"></div>
                <div id="tele-send-recipient-chips" class="flex flex-wrap gap-1.5"></div>
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Hoặc nhập thêm Chat ID thủ công <span class="font-normal text-slate-400">(tùy chọn, cách nhau dấu phẩy hoặc xuống dòng)</span></label>
                <input id="tele-send-chat-ids" type="text" placeholder="VD: -1001234567890, 123456789" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-mono" />
              </div>
              <div class="flex flex-wrap items-center gap-4">
                <div class="flex items-center gap-2">
                  <label class="text-xs font-semibold text-slate-700">Định dạng:</label>
                  <select id="tele-send-parse-mode" class="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700">
                    <option value="HTML" selected>HTML (&lt;b&gt;, &lt;i&gt;, &lt;a&gt;)</option>
                    <option value="plain">Văn bản thường</option>
                  </select>
                </div>
                <label class="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                  <input id="tele-send-no-preview" type="checkbox" checked class="rounded text-cake-600 focus:ring-cake-500" />
                  <span>Tắt xem trước link</span>
                </label>
                <label class="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                  <input id="tele-send-silent" type="checkbox" class="rounded text-cake-600 focus:ring-cake-500" />
                  <span>Gửi im lặng</span>
                </label>
              </div>
              <div>
                <div class="flex items-center justify-between mb-1">
                  <label class="text-xs font-semibold text-slate-700">Nội dung tin nhắn</label>
                  <span id="tele-send-char-count" class="text-[11px] text-slate-400 tabular-nums">0 / 4096</span>
                </div>
                <textarea id="tele-send-text" rows="4" maxlength="4096" placeholder="Nhập nội dung tin nhắn cần gửi qua Telegram Bot..." class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm"></textarea>
              </div>
              <div class="flex items-center gap-2">
                <button type="submit" id="btn-tele-send-submit" class="flex-1 py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition">
                  📨 Gửi tin nhắn qua Bot
                </button>
              </div>
              <div id="tele-send-status" class="hidden text-xs rounded-xl px-3 py-2"></div>
            </form>
          </div>

          <!-- Menu & Quick Menu Telegram -->
          <div class="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="text-base font-bold text-slate-900">Menu &amp; Quick Menu Telegram Bot</h2>
                <button type="button" id="btn-reset-tele-menu" class="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition">
                  ↺ Khôi phục mặc định
                </button>
              </div>
              <p class="text-xs text-slate-500 mt-1">Giữ &amp; kéo biểu tượng <strong>⋮⋮</strong> (hoặc bấm ↑/↓) để sắp xếp thứ tự nút trong Quick Menu (<code>/menu</code>, <code>/start</code>) và bật/tắt các lệnh chức năng.</p>
            </div>

            <div>
              <h3 class="text-xs font-bold uppercase text-slate-500 mb-2">1. Thứ tự &amp; Hiển thị Quick Menu</h3>
              <div id="quick-menu-editor" class="space-y-2"></div>
            </div>

            <div>
              <h3 class="text-xs font-bold uppercase text-slate-500 mb-2">2. Bật / Tắt Lệnh Bot</h3>
              <div id="bot-commands-editor" class="grid grid-cols-1 sm:grid-cols-2 gap-2"></div>
            </div>

            <button type="button" id="btn-save-tele-menu" class="w-full py-2.5 px-4 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold transition">
              Lưu &amp; Đồng bộ Menu lên Telegram
            </button>
          </div>
        </div>
      </section>

      <!-- TAB 4: USER & PHIÊN ĐĂNG NHẬP (ADMIN) -->
      <section id="tab-admin-users" class="hidden grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <!-- Quản lý User đang sử dụng Bot -->
        <div id="admin-bot-users-card" class="lg:col-span-12 bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="text-base font-bold text-slate-900">Quản lý User sử dụng Bot (<span id="bot-users-count">0</span>)</h2>
              <p class="text-xs text-slate-500 mt-0.5">Theo dõi người dùng/nhóm đã tương tác với bot, cấp quyền Tele Admin, gửi tin nhắn hoặc khóa quyền sử dụng.</p>
            </div>
            <div class="flex items-center gap-2">
              <input id="bot-users-search" type="text" placeholder="Tìm tên, @username, ID..." class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs sm:text-sm w-48 sm:w-64" />
              <button type="button" id="btn-refresh-bot-users" class="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700">Làm mới</button>
            </div>
          </div>
          <div id="bot-users-list" class="grid grid-cols-1 md:grid-cols-2 gap-3"></div>
        </div>

        <div class="lg:col-span-12 space-y-6">
          <!-- Thiết bị đang đăng nhập (Quản lý phiên) -->
          <div id="admin-sessions-card" class="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div>
              <h2 class="text-base font-bold text-slate-900">Thiết bị đang đăng nhập (<span id="admin-sessions-count">0</span>)</h2>
              <p class="text-xs text-slate-500 mt-1">Theo dõi các phiên trình duyệt đang có quyền quản trị và thu hồi ngay thiết bị lạ hoặc không còn sử dụng.</p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <button type="button" id="btn-refresh-sessions" class="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold">
                ↻ Làm mới
              </button>
              <button type="button" id="btn-revoke-other-sessions" class="px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold">
                Đăng xuất mọi thiết bị khác
              </button>
            </div>
            <div class="overflow-x-auto border border-slate-100 rounded-xl">
              <table class="min-w-full text-xs text-left">
                <thead class="bg-slate-50 text-slate-500 border-b border-slate-100">
                  <tr>
                    <th class="px-3 py-2 font-semibold">Tài khoản</th>
                    <th class="px-3 py-2 font-semibold">Thiết bị / Trình duyệt</th>
                    <th class="px-3 py-2 font-semibold">Phương thức</th>
                    <th class="px-3 py-2 font-semibold">Địa chỉ IP</th>
                    <th class="px-3 py-2 font-semibold">Hoạt động</th>
                    <th class="px-3 py-2 font-semibold text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody id="admin-sessions-tbody" class="divide-y divide-slate-100"></tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      <!-- TAB 5: CÀI ĐẶT CHUNG (ADMIN) -->
      <section id="tab-admin-settings" class="hidden space-y-5">
        <div class="bg-white border border-slate-200 rounded-2xl p-2 flex flex-wrap gap-1.5" role="tablist" aria-label="Nhóm cài đặt">
          <button type="button" data-settings-tab="general" class="settings-subtab-btn px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-slate-900 text-white transition">Chung</button>
          <button type="button" data-settings-tab="security" class="settings-subtab-btn px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-600 hover:bg-slate-100 transition">Bảo mật &amp; Phiên</button>
          <button type="button" data-settings-tab="backup" class="settings-subtab-btn px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-600 hover:bg-slate-100 transition">Sao lưu &amp; R2</button>
          <button type="button" data-settings-tab="system" class="settings-subtab-btn px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-600 hover:bg-slate-100 transition">Hệ thống</button>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div data-settings-group="security" class="hidden lg:col-span-12 grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <!-- Đăng nhập quản trị & Passkey -->
          <div id="admin-passkey-card" class="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div class="space-y-2">
              <h2 class="text-base font-bold text-slate-900">Đăng nhập quản trị</h2>
              <p class="text-xs text-slate-500">Quản lý Passkey (khuôn mặt, vân tay, mã PIN) và mật khẩu quản trị.</p>
              <div id="current-auth-method-badge" class="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                Đang đăng nhập: Mật khẩu
              </div>
            </div>
            <div class="border-t border-slate-100 pt-4 space-y-3">
              <div>
                <h3 class="text-sm font-bold text-slate-900">Passkey (<span id="admin-passkeys-count">0</span>)</h3>
                <p class="text-xs text-slate-500 mt-0.5">Đăng nhập nhanh bằng sinh trắc học hoặc mã PIN thiết bị. Mật khẩu quản trị vẫn dùng được.</p>
              </div>
              <div class="space-y-2">
                <label class="block text-xs font-semibold text-slate-700">Tên passkey</label>
                <input id="passkey-name-input" type="text" maxlength="80" placeholder="VD: Chrome · Android" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
                <button type="button" id="btn-add-passkey" class="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition">
                  + Thêm passkey
                </button>
              </div>
              <div id="admin-passkeys-list" class="space-y-2"></div>
            </div>
          </div>

          <!-- Đổi mật khẩu Admin -->
          <div id="admin-password-card" class="bg-white border border-slate-200 rounded-2xl p-6">
            <h2 class="text-base font-bold text-slate-900 mb-1">Đổi mật khẩu Admin</h2>
            <p class="text-xs text-slate-500 mb-4">Mật khẩu quản trị được băm một chiều bằng <strong>PBKDF2-SHA256</strong> kèm salt ngẫu nhiên, không lưu dạng rõ trong D1.</p>
            <p id="pw-tele-admin-hint" class="hidden text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 mb-3">Đang đăng nhập bằng Telegram Admin (<code>/config</code>) — có thể đặt mật khẩu mới mà không cần mật khẩu cũ.</p>
            <form id="change-password-form" class="space-y-3">
              <div id="pw-current-wrap">
                <label class="block text-xs font-semibold text-slate-700 mb-1">Mật khẩu hiện tại</label>
                <input id="pw-current" type="password" required autocomplete="current-password" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Mật khẩu mới (tối thiểu 6 ký tự)</label>
                <input id="pw-new" type="password" required minlength="6" autocomplete="new-password" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Nhập lại mật khẩu mới</label>
                <input id="pw-confirm" type="password" required minlength="6" autocomplete="new-password" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
              </div>
              <button type="submit" id="btn-change-password" class="w-full py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition">
                Cập nhật mật khẩu
              </button>
            </form>
          </div>

          <!-- Cấu hình thời gian hết hạn phiên (Session Idle Timeout) -->
          <div id="admin-session-policy-card" class="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
            <div>
              <h2 class="text-base font-bold text-slate-900">Thời gian hết hạn phiên (Idle Timeout)</h2>
              <p class="text-xs text-slate-500 mt-1">Áp dụng cho mọi phiên đăng nhập (Admin &amp; User). Chọn <strong>Không giới hạn</strong> nếu không muốn tự đăng xuất khi treo máy.</p>
            </div>
            <form id="session-policy-form" class="space-y-3">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Chế độ hết hạn không hoạt động</label>
                <select id="setting-session-timeout-preset" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                  <option value="5">5 phút (mặc định)</option>
                  <option value="15">15 phút</option>
                  <option value="30">30 phút</option>
                  <option value="60">60 phút (1 giờ)</option>
                  <option value="1440">24 giờ (1 ngày)</option>
                  <option value="0">Không giới hạn</option>
                  <option value="custom">Tùy chỉnh (phút)</option>
                </select>
              </div>
              <div id="setting-session-timeout-custom-wrap" class="hidden">
                <label class="block text-xs font-semibold text-slate-700 mb-1">Số phút tùy chỉnh (1–10080, nhập 0 = Không giới hạn)</label>
                <input id="setting-session-timeout-minutes" type="number" min="0" max="10080" value="5" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm tabular-nums" />
              </div>
              <button type="submit" id="btn-save-session-policy" class="w-full py-2.5 px-4 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold transition">
                Lưu thời gian hết hạn phiên
              </button>
            </form>
          </div>
        </div>

        <div class="lg:col-span-12 space-y-6">
          <!-- Tên phần mềm (Thương hiệu giao diện) -->
          <div data-settings-group="general" class="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
            <div>
              <h2 class="text-base font-bold text-slate-900">Tên phần mềm (Giao diện)</h2>
              <p class="text-xs text-slate-500 mt-1">Tùy chỉnh tên hiển thị trên tiêu đề trình duyệt, trang đăng nhập, thanh tiêu đề và tin nhắn hướng dẫn của Bot Telegram.</p>
            </div>
            <form id="app-name-form" class="space-y-3">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Tên hiển thị (tối đa 64 ký tự)</label>
                <input id="setting-app-name" type="text" maxlength="64" placeholder="CAKE • Quản lý quỹ chung" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
              </div>
              <div class="flex gap-2">
                <button type="submit" class="flex-1 py-2 px-4 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold">Lưu tên phần mềm</button>
                <button type="button" id="btn-reset-app-name" class="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50">Mặc định</button>
              </div>
            </form>
          </div>

          <!-- Hiển thị bảng giao dịch -->
          <div data-settings-group="general" class="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
            <div>
              <h2 class="text-base font-bold text-slate-900">Hiển thị bảng giao dịch</h2>
              <p class="text-xs text-slate-500 mt-1">Cấu hình các mức số dòng được phép chọn khi mở rộng bảng giao dịch và mức mặc định khi mở trang.</p>
            </div>
            <form id="tx-page-size-form" class="space-y-3">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1.5">Các mức số dòng cho phép trên bảng</label>
                <div class="flex flex-wrap gap-2">
                  <label class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer">
                    <input type="checkbox" class="tx-page-size-opt rounded border-slate-300 text-cake-600" value="20" checked /> 20
                  </label>
                  <label class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer">
                    <input type="checkbox" class="tx-page-size-opt rounded border-slate-300 text-cake-600" value="50" checked /> 50
                  </label>
                  <label class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer">
                    <input type="checkbox" class="tx-page-size-opt rounded border-slate-300 text-cake-600" value="100" checked /> 100
                  </label>
                  <label class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer">
                    <input type="checkbox" class="tx-page-size-opt rounded border-slate-300 text-cake-600" value="200" /> 200
                  </label>
                  <label class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer">
                    <input type="checkbox" class="tx-page-size-opt rounded border-slate-300 text-cake-600" value="500" /> 500
                  </label>
                </div>
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Số dòng mặc định mỗi trang</label>
                <select id="setting-default-tx-page-size" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                  <option value="20">20 dòng / trang</option>
                  <option value="50">50 dòng / trang</option>
                  <option value="100">100 dòng / trang</option>
                </select>
              </div>
              <button type="submit" class="w-full py-2 px-4 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold transition">Lưu cấu hình hiển thị bảng</button>
            </form>
          </div>

          <!-- Public URL (HTTPS) -->
          <div data-settings-group="general" class="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
            <div>
              <h2 class="text-base font-bold text-slate-900">Public URL (HTTPS)</h2>
              <p class="text-xs text-slate-500 mt-1">URL công khai dùng cho Passkey, Link chia sẻ, Magic Link và Telegram Webhook khi chạy sau Cloudflare Tunnel / reverse proxy (không cần sửa biến môi trường <code>PUBLIC_URL</code>).</p>
            </div>
            <form id="public-url-form" class="space-y-3">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Public URL (ưu tiên hơn biến môi trường PUBLIC_URL)</label>
                <input id="setting-public-url" type="text" placeholder="vd: https://cake.example.com" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-mono" />
                <p id="public-url-effective-hint" class="text-[11px] text-slate-500 mt-1"></p>
              </div>
              <div class="flex flex-wrap gap-2">
                <button type="submit" class="flex-1 min-w-[140px] py-2 px-4 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold">Lưu Public URL</button>
                <button type="button" id="btn-fill-current-public-url" class="px-3.5 py-2 rounded-xl border border-indigo-200 bg-indigo-50 text-xs font-semibold text-indigo-700 hover:bg-indigo-100">Dùng URL hiện tại</button>
                <button type="button" id="btn-clear-public-url" class="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50">Xóa</button>
              </div>
            </form>
          </div>

          <!-- Giới hạn tên miền -->
          <div data-settings-group="general" class="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
            <div>
              <h2 class="text-base font-bold text-slate-900">Tên miền được phép truy cập</h2>
              <p class="text-xs text-slate-500 mt-1">Hỗ trợ nhiều tên miền (cách nhau bằng dấu phẩy hoặc xuống dòng). Tên miền đầu tiên là tên miền chính dùng cho Telegram Webhook. Để trống để tắt giới hạn.</p>
            </div>
            <form id="domain-form" class="space-y-3">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Allowed Domains (có thể nhập nhiều domain)</label>
                <textarea id="setting-allowed-domain" rows="2" placeholder="vd: app.example.com, backup.example.com" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-mono"></textarea>
              </div>
              <div class="flex gap-2">
                <button type="submit" class="flex-1 py-2 px-4 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold">Lưu Domain</button>
                <button type="button" id="btn-clear-domain" class="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50">Xóa</button>
              </div>
            </form>
          </div>

          <!-- Cấu hình Retry lỗi & Lưu trữ Log -->
          <div data-settings-group="system" class="hidden bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div>
              <h2 class="text-base font-bold text-slate-900">Cấu hình Retry lỗi &amp; Lưu trữ Log</h2>
              <p class="text-xs text-slate-500 mt-1">Điều chỉnh số lần quét lỗi liên tiếp trước khi hệ thống tự tạm dừng quỹ &amp; báo Telegram, đồng thời tự động dọn log quét cũ trong D1.</p>
            </div>
            <form id="scan-policy-form" class="space-y-3">
              <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label class="block text-xs font-semibold text-slate-700 mb-1">Số lần lỗi liên tiếp (1–50)</label>
                  <input id="setting-max-scan-errors" type="number" min="1" max="50" value="3" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm tabular-nums" />
                  <p class="text-[11px] text-slate-400 mt-1">Mặc định 3 lần lỗi mới tạm dừng.</p>
                </div>
                <div>
                  <label class="block text-xs font-semibold text-slate-700 mb-1">Mức độ lưu Log (Log Level)</label>
                  <select id="setting-log-level" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                    <option value="all">Tất cả (Info + Error)</option>
                    <option value="changes_and_errors">Có giao dịch mới + Lỗi (Warn/Error)</option>
                    <option value="error">Chỉ lưu Lỗi (Error)</option>
                    <option value="off">Tắt lưu log (Off)</option>
                  </select>
                  <p class="text-[11px] text-slate-400 mt-1">Áp dụng cho cả Quét &amp; Webhook.</p>
                </div>
                <div>
                  <label class="block text-xs font-semibold text-slate-700 mb-1">Giữ log (ngày, 1–365)</label>
                  <input id="setting-log-retention-days" type="number" min="1" max="365" value="7" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm tabular-nums" />
                  <p class="text-[11px] text-slate-400 mt-1">Tự động xóa log cũ hơn số ngày này.</p>
                </div>
              </div>
              <button type="submit" class="w-full py-2 px-4 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold transition">
                Lưu cấu hình Retry &amp; Log Retention
              </button>
            </form>
          </div>

          <!-- Webhook nội bộ (Cloudflare Service Binding) -->
          <div id="admin-internal-webhook-card" data-settings-group="system" class="hidden bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div>
              <h2 class="text-base font-bold text-slate-900">Webhook nội bộ (Cloudflare Service Binding)</h2>
              <p class="text-xs text-slate-500 mt-1">
                Cho phép gọi thẳng nội bộ tới các Cloudflare Worker khác qua <code>env.&lt;BINDING&gt;.fetch()</code> mà không ra internet và không bị chặn SSRF.
                Mọi địa chỉ <code>.internal</code>, <code>localhost</code> hoặc IP riêng khác không có trong danh sách này vẫn bị chặn.
              </p>
            </div>
            <div class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
              <span class="font-semibold">Binding đang gắn trên Worker:</span>
              <span id="internal-webhook-detected-bindings" class="ml-1 font-mono text-slate-600">Đang kiểm tra...</span>
            </div>
            <form id="internal-webhook-form" class="space-y-3">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Danh sách whitelist (mỗi dòng: <code>hostname=BINDING</code>)</label>
                <textarea id="setting-internal-webhook-bindings" rows="3" placeholder="finmark.internal=FINMARK" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-mono text-slate-800"></textarea>
                <p class="text-[11px] text-slate-400 mt-1">Tự động nhận diện &amp; lưu <code>&lt;binding&gt;.internal=&lt;BINDING&gt;</code> khi phát hiện Service Binding trong <code>wrangler.jsonc</code> / Cloudflare Bindings. Bạn vẫn có thể sửa hoặc thêm domain riêng.</p>
              </div>
              <button type="submit" class="w-full py-2 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition">
                Lưu danh sách Webhook nội bộ
              </button>
            </form>
          </div>

          <!-- Sao lưu & Phục hồi dữ liệu (Admin) -->
          <div id="admin-backup-card" data-settings-group="backup" class="hidden bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div>
              <h2 class="text-base font-bold text-slate-900">Sao lưu &amp; Phục hồi dữ liệu</h2>
              <p class="text-xs text-slate-500 mt-1">Xuất toàn bộ cấu hình, quỹ, giao dịch, người dùng, link chia sẻ và Passkey ra tệp <code>.json</code>. Khuyến nghị nhập mật khẩu để mã hóa AES-256-GCM.</p>
            </div>

            <div class="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
              <div class="text-xs font-bold text-slate-800 uppercase tracking-wide">1. Tạo bản sao lưu</div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Mật khẩu bảo vệ bản sao lưu (bắt buộc, tối thiểu 8 ký tự)</label>
                <input id="backup-password" type="password" autocomplete="new-password" required minlength="8" placeholder="Nhập mật khẩu mã hóa (tối thiểu 8 ký tự)..." class="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm" />
              </div>
              <button id="btn-download-backup" type="button" class="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition">
                Tải xuống bản sao lưu (.json)
              </button>
              <div id="backup-status-msg" class="hidden text-xs rounded-xl px-3 py-2"></div>
            </div>

            <div class="p-4 rounded-xl border border-amber-200 bg-amber-50/50 space-y-3">
              <div class="text-xs font-bold text-amber-900 uppercase tracking-wide">2. Phục hồi từ tệp sao lưu</div>
              <p class="text-[11px] text-amber-800">Lưu ý: Phục hồi sẽ ghi đè toàn bộ dữ liệu hiện tại trong D1 bằng nội dung trong tệp sao lưu.</p>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Chọn tệp sao lưu (.json)</label>
                <input id="restore-file-input" type="file" accept=".json,application/json" class="w-full text-xs text-slate-700 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-slate-200 file:bg-white file:text-xs file:font-semibold hover:file:bg-slate-50" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Mật khẩu giải mã (nếu tệp có bảo vệ)</label>
                <input id="restore-password" type="password" autocomplete="current-password" placeholder="Nhập mật khẩu đã dùng khi sao lưu..." class="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm" />
              </div>
              <button id="btn-restore-backup" type="button" class="w-full py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold transition">
                Phục hồi dữ liệu
              </button>
              <div id="restore-status-msg" class="hidden text-xs rounded-xl px-3 py-2"></div>
            </div>
          </div>

          <!-- Sao lưu & Phục hồi qua Cloudflare R2 / S3 (Admin) -->
          <div id="admin-r2-backup-card" data-settings-group="backup" class="hidden lg:col-span-12 bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 class="text-base font-bold text-slate-900">Sao lưu &amp; Phục hồi qua Cloudflare R2 / S3</h2>
                <p class="text-xs text-slate-500 mt-1">Hỗ trợ Cloudflare R2, AWS S3, MinIO, Wasabi, Backblaze B2 (ký AWS SigV4 bằng Web Crypto). Tự động xóa bản cũ vượt quá giới hạn để tránh đầy bucket.</p>
              </div>
              <label class="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 cursor-pointer">
                <input id="r2-enabled" type="checkbox" class="w-4 h-4 rounded border-slate-300 text-cake-600" />
                <span>Tự động sao lưu định kỳ</span>
              </label>
            </div>

            <form id="r2-config-form" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              <div class="md:col-span-2 lg:col-span-2">
                <label class="block text-xs font-semibold text-slate-700 mb-1">Endpoint URL (HTTPS) *</label>
                <input id="r2-endpoint" type="url" placeholder="https://<account_id>.r2.cloudflarestorage.com" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs sm:text-sm" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Bucket *</label>
                <input id="r2-bucket" type="text" placeholder="cake-backups" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs sm:text-sm" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Region</label>
                <input id="r2-region" type="text" value="auto" placeholder="auto" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs sm:text-sm" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Thư mục / Prefix</label>
                <input id="r2-prefix" type="text" value="cake-backups/" placeholder="cake-backups/" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs sm:text-sm" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Access Key ID *</label>
                <input id="r2-access-key-id" type="text" autocomplete="off" placeholder="R2 / S3 Access Key ID" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs sm:text-sm" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Secret Access Key *</label>
                <input id="r2-secret-access-key" type="password" autocomplete="new-password" placeholder="Nhập để đặt hoặc đổi key..." class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs sm:text-sm" />
                <div id="r2-secret-hint" class="hidden text-[11px] text-emerald-700 mt-0.5"></div>
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Mật khẩu mã hóa bản lưu (≥ 8 ký tự)</label>
                <input id="r2-backup-password" type="password" autocomplete="new-password" placeholder="Bỏ trống nếu giữ mật khẩu đã lưu" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs sm:text-sm" />
                <div id="r2-pwd-hint" class="hidden text-[11px] text-emerald-700 mt-0.5"></div>
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Giới hạn số bản lưu tối đa (1–100)</label>
                <input id="r2-max-backups" type="number" min="1" max="100" value="10" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs sm:text-sm" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Tần suất tự động</label>
                <select id="r2-schedule-hours" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs sm:text-sm">
                  <option value="0">Chỉ sao lưu thủ công</option>
                  <option value="6">Mỗi 6 giờ</option>
                  <option value="12">Mỗi 12 giờ</option>
                  <option value="24" selected>Mỗi 24 giờ (hàng ngày)</option>
                  <option value="72">Mỗi 3 ngày</option>
                  <option value="168">Mỗi 7 ngày</option>
                </select>
              </div>
              <div class="md:col-span-2 lg:col-span-3 flex flex-wrap items-center gap-2 pt-1">
                <button type="submit" id="btn-save-r2-config" class="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold">Lưu cấu hình R2/S3</button>
                <button type="button" id="btn-test-r2" class="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold">Kiểm tra kết nối</button>
                <button type="button" id="btn-backup-r2-now" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-semibold">Sao lưu lên R2 ngay</button>
                <button type="button" id="btn-list-r2" class="px-4 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs sm:text-sm font-semibold">Tải danh sách bản lưu</button>
              </div>
            </form>

            <div id="r2-status-msg" class="hidden text-xs rounded-xl px-3 py-2"></div>

            <div class="border-t border-slate-200 pt-4 space-y-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h3 class="text-xs font-bold text-slate-800 uppercase tracking-wide">Danh sách bản sao lưu trên R2 / S3</h3>
                <span id="r2-list-meta" class="text-[11px] text-slate-500">Chưa tải danh sách</span>
              </div>
              <div id="r2-backup-list" class="space-y-2 text-xs text-slate-500">
                Bấm <strong>Tải danh sách bản lưu</strong> để xem các bản đang lưu trên R2/S3.
              </div>
            </div>
          </div>
        </div>
        </div>

      </section>

      <!-- TAB 6: NHẬT KÝ HỆ THỐNG (ADMIN) -->
      <section id="tab-admin-logs" class="hidden space-y-6">
        <div id="admin-logs-card" class="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-4">
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 class="text-base font-bold text-slate-900">Nhật ký hệ thống (Quét, Webhook &amp; Job)</h2>
              <p id="admin-logs-summary" class="text-xs text-slate-500 mt-0.5">Đang tải thống kê log...</p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <select id="logs-filter-type" class="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700">
                <option value="all">Tất cả loại</option>
                <option value="scan">🔍 Quét Cake</option>
                <option value="webhook">🔗 Push Webhook</option>
                <option value="job">⚙️ Tác vụ (Job)</option>
              </select>
              <select id="logs-filter-source" class="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700">
                <option value="all">Tất cả quỹ</option>
              </select>
              <select id="logs-filter-status" class="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700">
                <option value="all">Tất cả trạng thái</option>
                <option value="error">Chỉ xem Lỗi</option>
                <option value="success">Chỉ Thành công</option>
              </select>
              <select id="logs-filter-error-code" class="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700">
                <option value="all">Tất cả mã lỗi</option>
              </select>
              <select id="logs-filter-item-status" class="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700">
                <option value="all">Mọi mục trong Job</option>
                <option value="error">Job có mục Lỗi</option>
                <option value="skip">Job có mục Bỏ qua</option>
                <option value="ok">Job có mục Thành công</option>
              </select>
              <select id="logs-mobile-sort" class="block md:hidden rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700" title="Sắp xếp log">
                <option value="newest">🕒 Mới nhất</option>
                <option value="oldest">🕒 Cũ nhất</option>
                <option value="status_asc">⚠️ Trạng thái (A-Z)</option>
                <option value="status_desc">⚠️ Trạng thái (Z-A)</option>
                <option value="tx_desc">📈 GD mới nhiều nhất</option>
                <option value="duration_desc">⏱ Thời lượng lâu nhất</option>
              </select>
              <input id="logs-filter-q" type="search" placeholder="Tìm #ID, quỹ, lỗi, bỏ qua..." class="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 w-full sm:w-52" />
              <button type="button" id="btn-refresh-logs" class="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold">↻ Làm mới</button>
              <button type="button" id="btn-prune-logs" class="px-3 py-1.5 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold">Dọn log quá hạn</button>
              <button type="button" id="btn-clear-all-logs" class="px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold">Xóa hết log</button>
            </div>
          </div>
          <div id="admin-logs-mobile-list" class="block md:hidden space-y-2.5 max-h-[68vh] overflow-y-auto pr-0.5">
            <div class="py-4 text-center text-xs text-slate-400">Đang tải...</div>
          </div>
          <div id="admin-logs-table-wrap" class="hidden md:block overflow-x-auto border border-slate-100 rounded-xl max-h-[68vh] overflow-y-auto">
            <table class="min-w-full text-xs text-left">
              <thead class="bg-slate-50 text-slate-500 border-b border-slate-100 sticky top-0">
                <tr>
                  <th id="th-logs-sort-time" data-log-sort="time" title="Bấm để sắp xếp theo Thời gian" class="px-3 py-2 font-semibold whitespace-nowrap cursor-pointer select-none hover:bg-slate-100 hover:text-slate-900"><span>Thời gian</span> <span id="logs-sort-ind-time" class="text-cake-600 font-bold">↓</span></th>
                  <th id="th-logs-sort-type" data-log-sort="type" title="Bấm để sắp xếp theo Loại" class="px-3 py-2 font-semibold whitespace-nowrap cursor-pointer select-none hover:bg-slate-100 hover:text-slate-900"><span>Loại</span> <span id="logs-sort-ind-type" class="text-slate-400">↕</span></th>
                  <th id="th-logs-sort-fund" data-log-sort="fund" title="Bấm để sắp xếp theo Quỹ" class="px-3 py-2 font-semibold whitespace-nowrap cursor-pointer select-none hover:bg-slate-100 hover:text-slate-900"><span>Quỹ</span> <span id="logs-sort-ind-fund" class="text-slate-400">↕</span></th>
                  <th id="th-logs-sort-status" data-log-sort="status" title="Bấm để sắp xếp theo Trạng thái" class="px-3 py-2 font-semibold whitespace-nowrap cursor-pointer select-none hover:bg-slate-100 hover:text-slate-900"><span>Trạng thái / Mã lỗi</span> <span id="logs-sort-ind-status" class="text-slate-400">↕</span></th>
                  <th id="th-logs-sort-tx" data-log-sort="tx" title="Bấm để sắp xếp theo GD mới" class="px-3 py-2 font-semibold whitespace-nowrap text-right cursor-pointer select-none hover:bg-slate-100 hover:text-slate-900"><span>GD mới</span> <span id="logs-sort-ind-tx" class="text-slate-400">↕</span></th>
                  <th id="th-logs-sort-duration" data-log-sort="duration" title="Bấm để sắp xếp theo Thời lượng" class="px-3 py-2 font-semibold whitespace-nowrap text-right cursor-pointer select-none hover:bg-slate-100 hover:text-slate-900"><span>Thời lượng</span> <span id="logs-sort-ind-duration" class="text-slate-400">↕</span></th>
                  <th class="px-3 py-2 font-semibold">Chi tiết / Lỗi</th>
                </tr>
              </thead>
              <tbody id="admin-logs-tbody" class="divide-y divide-slate-100">
                <tr><td colspan="7" class="px-3 py-4 text-center text-slate-400">Đang tải...</td></tr>
              </tbody>
            </table>
          </div>
        </div>
        <div id="job-log-detail-modal" class="hidden fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div class="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">
            <div class="px-4 py-3 border-b border-slate-100 flex items-start justify-between gap-3">
              <div class="min-w-0">
                <h3 id="job-log-detail-title" class="text-sm font-bold text-slate-900 truncate">Chi tiết tác vụ</h3>
                <p id="job-log-detail-sub" class="text-[11px] text-slate-500 mt-0.5"></p>
              </div>
              <button type="button" id="job-log-detail-close" class="px-2 py-1 rounded-lg text-slate-500 hover:bg-slate-100 text-xs font-semibold">✕ Đóng</button>
            </div>
            <div class="px-4 py-2.5 bg-slate-50 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div id="job-log-detail-tabs" class="flex flex-wrap items-center gap-1.5 text-[11px]">
                <button type="button" data-action="job-detail-filter" data-st="all" class="px-2.5 py-1 rounded-lg font-semibold bg-slate-900 text-white">Tất cả</button>
                <button type="button" data-action="job-detail-filter" data-st="ok" class="px-2.5 py-1 rounded-lg font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">Thành công</button>
                <button type="button" data-action="job-detail-filter" data-st="skip" class="px-2.5 py-1 rounded-lg font-semibold bg-slate-100 text-slate-700 border border-slate-200">Bỏ qua</button>
                <button type="button" data-action="job-detail-filter" data-st="error" class="px-2.5 py-1 rounded-lg font-semibold bg-rose-50 text-rose-700 border border-rose-200">Thất bại</button>
              </div>
              <input id="job-log-detail-search" type="search" placeholder="Lọc nhanh mục..." class="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs w-40" />
            </div>
            <div id="job-log-detail-list" class="p-3 overflow-y-auto divide-y divide-slate-100 text-xs flex-1"></div>
          </div>
        </div>
      </section>
    </main>
  </div>


  <!-- Modal: Edit Fund Source -->
  <div id="edit-source-modal" class="hidden fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
    <div class="bg-white border border-slate-200 rounded-2xl shadow-xl max-w-md w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
      <div class="flex items-center justify-between">
        <div>
          <h3 id="edit-fund-modal-title" class="text-base font-bold text-slate-900">Chỉnh sửa quỹ</h3>
          <p class="text-xs text-slate-500 mt-0.5">Cập nhật tên, tần suất quét, bộ lọc và nơi nhận thông báo.</p>
        </div>
        <button type="button" id="btn-close-edit-source" class="text-slate-400 hover:text-slate-600 text-lg font-bold">&times;</button>
      </div>
      <div id="edit-fund-error-alert" class="hidden mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"></div>
      <form id="edit-fund-form" class="space-y-3.5">
        <input type="hidden" id="edit-fund-id" value="" />
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Link sao kê Cake *</label>
          <input id="edit-fund-url" type="url" required placeholder="https://statement.cake.vn/view?encoded_id=..." class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
          <p class="text-[11px] text-slate-500 mt-1">Khi đổi sang link mới và lưu, bộ đếm lỗi sẽ được đặt lại và job tự động bật lại.</p>
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Tên gợi nhớ</label>
          <input id="edit-fund-name" type="text" required class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
        </div>
        <div id="edit-fund-chat-id-wrap">
          <label class="block text-xs font-semibold text-slate-700 mb-1">Liên kết quỹ thuộc về (Telegram Chat ID chủ quỹ)</label>
          <input id="edit-fund-chat-id" type="text" placeholder="VD: 123456789 hoặc để trống (= Admin)" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
        </div>
        <div id="edit-fund-notify-chat-ids-wrap">
          <label class="block text-xs font-semibold text-slate-700 mb-1">Gửi thông báo tới (Các Chat ID / Nhóm, cách nhau dấu phẩy)</label>
          <input id="edit-fund-notify-chat-ids" type="text" placeholder="Để trống = gửi về chủ quỹ; hoặc nhiều ID: 123456789, -100123456789" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Tần suất quét (phút)</label>
            <input id="edit-fund-scan-interval" type="number" min="1" max="1440" value="5" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Ngưỡng tối thiểu (đ)</label>
            <input id="edit-fund-min-amount" type="number" min="0" value="0" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
          </div>
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Loại giao dịch thông báo</label>
          <select id="edit-fund-notify-type" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
            <option value="all">Tất cả (Thu &amp; Chi)</option>
            <option value="income">Chỉ Thu</option>
            <option value="expense">Chỉ Chi</option>
          </select>
        </div>
        <div class="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
          <div>
            <div class="flex items-center justify-between gap-2 mb-1">
              <label class="block text-xs font-semibold text-slate-700">Webhook URL (song song Telegram)</label>
              <button type="button" id="btn-test-edit-webhook" class="px-2 py-0.5 rounded-lg border border-indigo-200 bg-white text-indigo-700 text-[11px] font-semibold hover:bg-indigo-50">Test Webhook</button>
            </div>
            <input id="edit-fund-webhook-url" type="url" placeholder="https://example.com/webhook (để trống nếu tắt)" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs" />
          </div>
          <div>
            <div class="flex items-center justify-between gap-2 mb-1">
              <span class="text-[11px] font-semibold text-slate-600">Webhook Headers (có thể thêm nhiều)</span>
              <button type="button" data-action="add-webhook-header" data-target="edit-fund-webhook-headers-list" class="px-2 py-0.5 rounded-lg border border-cake-200 bg-white text-cake-700 text-[11px] font-semibold hover:bg-cake-50">+ Thêm Header</button>
            </div>
            <div id="edit-fund-webhook-headers-list" class="space-y-1.5"></div>
          </div>
          <div id="edit-webhook-status" class="hidden rounded-lg px-2.5 py-1.5 text-[11px] font-medium"></div>
        </div>
        <label class="flex items-center gap-2.5 cursor-pointer select-none pt-1">
          <input id="edit-fund-notify-enabled" type="checkbox" class="w-4 h-4 rounded border-slate-300 text-cake-600 focus:ring-cake-500" />
          <span class="text-xs font-medium text-slate-700">Gửi thông báo (Telegram &amp; Webhook) khi có giao dịch mới</span>
        </label>
        <div class="flex gap-2 pt-1">
          <button type="submit" id="btn-save-edit-fund" class="flex-1 py-2.5 px-4 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold">Lưu thay đổi</button>
          <button type="button" id="btn-cancel-edit-source-modal" class="px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-medium text-slate-600 hover:bg-slate-50">Hủy</button>
        </div>
      </form>
    </div>
  </div>

  <!-- Modal: Upgrade Bot User Quota (Admin only) -->
  <div id="quota-modal" class="hidden fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
    <div class="bg-white border border-slate-200 rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4">
      <div class="flex items-center justify-between">
        <h3 id="quota-modal-title" class="text-base font-bold text-slate-900">Nâng cấp giới hạn User</h3>
        <button type="button" id="btn-close-quota-modal" class="text-slate-400 hover:text-slate-600 text-lg font-bold">&times;</button>
      </div>
      <form id="quota-form" class="space-y-3.5">
        <input type="hidden" id="quota-chat-id" value="" />
        <div class="flex flex-wrap gap-1.5">
          <button type="button" data-action="quota-preset" data-max="" data-interval="" class="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700">Mặc định (3 quỹ · ≥10p)</button>
          <button type="button" data-action="quota-preset" data-max="5" data-interval="5" class="px-2.5 py-1 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-[11px] font-medium text-indigo-700">5 quỹ · ≥5p</button>
          <button type="button" data-action="quota-preset" data-max="10" data-interval="3" class="px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-[11px] font-medium text-emerald-700">10 quỹ · ≥3p</button>
          <button type="button" data-action="quota-preset" data-max="-1" data-interval="1" class="px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-[11px] font-medium text-amber-800">Không giới hạn · ≥1p</button>
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Số quỹ tối đa <span class="font-normal text-slate-400">(để trống = mặc định 3; -1 = không giới hạn)</span></label>
          <input id="quota-max-sources" type="number" min="-1" placeholder="Mặc định: 3 (nhập -1 để mở không giới hạn)" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Tần suất quét tối thiểu (phút) <span class="font-normal text-slate-400">(để trống = mặc định 10 phút)</span></label>
          <input id="quota-min-interval" type="number" min="1" max="1440" placeholder="Mặc định: 10 (nhập 1 để mở tối đa)" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
        </div>
        <div class="flex gap-2 pt-1">
          <button type="submit" id="btn-save-quota" class="flex-1 py-2.5 px-4 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold">Lưu giới hạn</button>
          <button type="button" id="btn-cancel-quota-modal" class="px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-medium text-slate-600 hover:bg-slate-50">Hủy</button>
        </div>
      </form>
    </div>
  </div>

  <!-- Modal: Share Public Dashboard -->
  <div id="share-modal" class="hidden fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
    <div class="bg-white border border-slate-200 rounded-2xl shadow-xl max-w-4xl w-full p-4 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto">
      <div class="flex items-center justify-between">
        <div>
          <h3 class="text-base font-bold text-slate-900">Chia sẻ Public Dashboard (Chỉ xem)</h3>
          <p class="text-xs text-slate-500 mt-0.5">Chọn 1 hoặc nhiều quỹ để chia sẻ và quản lý các liên kết đã tạo.</p>
        </div>
        <button type="button" id="btn-close-share-modal" class="text-slate-400 hover:text-slate-600 text-lg font-bold">&times;</button>
      </div>
      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <label class="block text-xs font-semibold text-slate-700">Chọn quỹ chia sẻ</label>
          <label class="inline-flex items-center gap-1.5 cursor-pointer text-xs font-medium text-indigo-700">
            <input id="share-select-all" type="checkbox" checked class="w-4 h-4 rounded border-slate-300 text-indigo-600" />
            <span>Tất cả các quỹ</span>
          </label>
        </div>
        <div id="share-sources-list" class="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto p-2.5 rounded-xl border border-slate-200 bg-slate-50"></div>
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Thời hạn (số)</label>
          <input id="share-ttl-value" type="number" min="1" value="7" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Đơn vị</label>
          <select id="share-ttl-unit" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
            <option value="minute">Phút</option>
            <option value="hour">Giờ</option>
            <option value="day" selected>Ngày</option>
            <option value="week">Tuần</option>
            <option value="month">Tháng</option>
            <option value="year">Năm</option>
            <option value="unlimited">Không giới hạn</option>
          </select>
        </div>
      </div>
      <div class="flex flex-wrap gap-2">
        <button id="btn-create-share" type="button" class="flex-1 py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition">
          Tạo link chia sẻ
        </button>
        <button id="btn-revoke-share" type="button" class="hidden py-2.5 px-4 rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-semibold transition">
          Thu hồi tất cả
        </button>
      </div>
      <div id="share-result-wrap" class="hidden space-y-2 pt-1">
        <label class="block text-xs font-semibold text-slate-700">Liên kết Public Dashboard mới tạo:</label>
        <div class="flex gap-2">
          <input id="share-url-output" type="text" readonly class="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono text-slate-700" />
          <button id="btn-edit-created-share-alias" type="button" class="hidden px-3 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-xs font-semibold text-indigo-700 shrink-0">
            ✏️ Đặt alias
          </button>
          <button id="btn-announce-created-share" type="button" class="hidden px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-700 shrink-0">
            📣 Thông báo
          </button>
          <button id="btn-copy-share" type="button" class="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 shrink-0">
            Copy
          </button>
        </div>
      </div>
      <div id="share-alias-editor" class="hidden rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span id="share-alias-editor-title" class="text-xs font-semibold text-indigo-900 truncate">Đặt đường dẫn rút gọn (Alias)</span>
          <button type="button" id="btn-close-alias-editor" class="text-slate-400 hover:text-slate-600 text-sm font-bold">&times;</button>
        </div>
        <div class="flex items-center rounded-xl border border-indigo-200 bg-white overflow-hidden">
          <span id="share-alias-origin-prefix" class="px-2.5 py-2 text-xs font-mono text-slate-400 bg-slate-50 border-r border-slate-200 shrink-0">/</span>
          <input id="share-alias-input" type="text" placeholder="vd: quy-occ" autocomplete="off" class="flex-1 min-w-0 px-2.5 py-2 text-xs font-mono text-slate-800 focus:outline-none" />
        </div>
        <p class="text-[11px] text-slate-500">3–50 ký tự gồm chữ thường a-z, số 0-9, dấu <code>-</code> hoặc <code>_</code>; không trùng alias khác hoặc chức năng hệ thống.</p>
        <div class="flex items-center gap-2">
          <button type="button" id="btn-save-share-alias" class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold">Lưu alias</button>
          <button type="button" id="btn-clear-share-alias" class="hidden px-3 py-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 text-xs font-semibold">Xóa alias</button>
          <button type="button" id="btn-cancel-share-alias" class="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-medium">Hủy</button>
        </div>
      </div>
      <div class="border-t border-slate-200 pt-3 space-y-2">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <h4 class="text-xs font-bold uppercase text-slate-500">Các link đã chia sẻ</h4>
          <div class="flex items-center gap-3">
            <button type="button" id="btn-purge-shares" class="hidden text-xs font-medium text-rose-600 hover:underline">Xóa link đã thu hồi</button>
            <button type="button" id="btn-refresh-shares" class="text-xs font-medium text-indigo-600 hover:underline">Làm mới</button>
          </div>
        </div>
        <div id="share-links-list" class="max-h-80 overflow-y-auto"></div>
      </div>
    </div>
  </div>


  <!-- Modal: Send Formal Share Alias Announcement via Telegram Bot -->
  <div id="share-announce-modal" class="hidden fixed inset-0 z-[60] bg-slate-900/50 flex items-center justify-center p-4">
    <div class="bg-white border border-slate-200 rounded-2xl shadow-xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <h3 class="text-base font-bold text-slate-900">📣 Gửi thông báo công khai sao kê quỹ</h3>
          <p id="share-announce-subtitle" class="text-xs text-slate-500 mt-0.5 truncate">Chỉ kèm đường dẫn alias gọn gàng, trang trọng.</p>
        </div>
        <button type="button" id="btn-close-share-announce" class="text-slate-400 hover:text-slate-600 text-lg font-bold">&times;</button>
      </div>
      <div class="rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-xs">
        <span class="font-semibold text-indigo-900">Đường dẫn alias:</span>
        <span id="share-announce-url-preview" class="font-mono text-indigo-700 break-all ml-1"></span>
      </div>
      <form id="share-announce-form" class="space-y-3">
        <input type="hidden" id="share-announce-share-id" value="" />
        <div class="space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <label class="block text-xs font-semibold text-slate-700">Chọn nhóm / người nhận Telegram <span id="share-announce-recipient-count" class="ml-1 font-normal text-indigo-700 tabular-nums">Đã chọn: 0</span></label>
            <div class="flex items-center gap-1.5">
              <button type="button" id="share-announce-recipient-select-all" class="px-2 py-1 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-semibold">Chọn tất cả</button>
              <button type="button" id="share-announce-recipient-clear" class="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-[11px] font-medium">Bỏ chọn</button>
            </div>
          </div>
          <input id="share-announce-recipient-search" type="text" placeholder="Tìm tên, @username hoặc Chat ID..." class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white" />
          <div id="share-announce-recipient-list" class="max-h-36 overflow-y-auto space-y-1 rounded-xl border border-slate-200 bg-slate-50/60 p-1.5"></div>
          <div id="share-announce-recipient-chips" class="flex flex-wrap gap-1.5"></div>
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Hoặc nhập thêm Chat ID thủ công <span class="font-normal text-slate-400">(tùy chọn, cách nhau dấu phẩy)</span></label>
          <input id="share-announce-chat-ids" type="text" placeholder="VD: -1001234567890" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono" />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Nội dung thông báo (HTML Telegram)</label>
          <textarea id="share-announce-text" rows="9" maxlength="4096" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed"></textarea>
        </div>
        <div class="flex flex-wrap items-center gap-2 pt-1">
          <button type="button" id="btn-copy-share-announce" class="px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition">
            📋 Copy nội dung
          </button>
          <button type="submit" id="btn-send-share-announce" class="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition">
            📨 Gửi thông báo qua Telegram Bot
          </button>
        </div>
      </form>
    </div>
  </div>

  <!-- Modal: Resend Transactions to Telegram -->
  <div id="tx-resend-modal" class="hidden fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
    <div class="bg-white border border-slate-200 rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4">
      <div class="flex items-center justify-between">
        <div>
          <h3 class="text-base font-bold text-slate-900">Gửi lại giao dịch (Telegram &amp; Webhook)</h3>
          <p id="resend-count-label" class="text-xs text-slate-500 mt-0.5">Đang chọn 0 giao dịch</p>
        </div>
        <button type="button" id="btn-close-resend-modal" class="text-slate-400 hover:text-slate-600 text-lg font-bold">&times;</button>
      </div>
      <form id="tx-resend-form" class="space-y-3">
        <div id="resend-config-wrap" class="space-y-3">
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Kênh gửi</label>
            <select id="resend-channel" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
              <option value="all">Cả Telegram &amp; Webhook (nếu có)</option>
              <option value="telegram">Chỉ Telegram</option>
              <option value="webhook">Chỉ Webhook của quỹ</option>
            </select>
          </div>
          <div id="resend-target-wrap">
            <label class="block text-xs font-semibold text-slate-700 mb-1">Nơi nhận tin nhắn Telegram</label>
            <select id="resend-target" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
              <option value="source">Nhóm / Tele quản lý của quỹ</option>
              <option value="self">Chính tôi / Tele Admin</option>
              <option value="custom">Nhập Chat ID tùy chọn</option>
            </select>
          </div>
          <div id="resend-custom-wrap" class="hidden">
            <label class="block text-xs font-semibold text-slate-700 mb-1">Telegram Chat ID / Group ID</label>
            <input id="resend-custom-chat-id" type="text" placeholder="VD: 123456789 hoặc -100123456789" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-mono" />
          </div>
        </div>
        <div id="resend-progress-wrap" class="hidden space-y-3">
          <div class="flex items-center justify-between text-xs font-semibold">
            <span id="resend-progress-status" class="text-slate-700">Đang chuẩn bị gửi...</span>
            <span id="resend-progress-pct" class="font-mono text-amber-700">0%</span>
          </div>
          <div class="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div id="resend-progress-bar" class="h-full bg-amber-500 transition-all duration-200" style="width:0%"></div>
          </div>
          <div class="grid grid-cols-4 gap-1.5 text-center">
            <div class="rounded-lg bg-slate-50 border border-slate-200 px-1 py-1">
              <div class="text-[10px] leading-snug text-slate-500 whitespace-nowrap">Đã xử lý</div>
              <div id="resend-stat-done" class="text-xs font-bold tabular-nums text-slate-800">0 / 0</div>
            </div>
            <div class="rounded-lg bg-emerald-50 border border-emerald-200 px-1 py-1">
              <div class="text-[10px] leading-snug text-emerald-700 whitespace-nowrap">Thành công</div>
              <div id="resend-stat-ok" class="text-xs font-bold tabular-nums text-emerald-700">0</div>
            </div>
            <div class="rounded-lg bg-slate-100 border border-slate-200 px-1 py-1">
              <div class="text-[10px] leading-snug text-slate-600 whitespace-nowrap">Bỏ qua</div>
              <div id="resend-stat-skip" class="text-xs font-bold tabular-nums text-slate-700">0</div>
            </div>
            <div class="rounded-lg bg-rose-50 border border-rose-200 px-1 py-1">
              <div class="text-[10px] leading-snug text-rose-700 whitespace-nowrap">Lỗi</div>
              <div id="resend-stat-fail" class="text-xs font-bold tabular-nums text-rose-700">0</div>
            </div>
          </div>
          <div id="resend-progress-log" class="max-h-44 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-2 space-y-1 text-[11px] font-mono"></div>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" id="btn-cancel-resend-modal" class="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium">Hủy</button>
          <button type="button" id="btn-retry-resend" class="hidden px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold">Thử lại lỗi</button>
          <button type="button" id="btn-bg-resend" class="hidden px-4 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-sm font-semibold">Chạy ngầm</button>
          <button type="button" id="btn-stop-resend" class="hidden px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold">Dừng gửi</button>
          <button type="submit" id="btn-submit-resend" class="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold">Gửi ngay</button>
        </div>
      </form>
    </div>
  </div>

  <!-- Modal: Edit / Note Transaction -->
  <div id="tx-edit-modal" class="hidden fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
    <div class="bg-white border border-slate-200 rounded-2xl shadow-xl max-w-md w-full p-6">
      <div class="flex items-center justify-between mb-4">
        <h3 class="text-base font-bold text-slate-900">Chỉnh sửa &amp; Ghi chú giao dịch</h3>
        <button type="button" id="btn-close-edit-modal" class="text-slate-400 hover:text-slate-600 text-lg font-bold">&times;</button>
      </div>
      <form id="tx-edit-form" class="space-y-3">
        <input type="hidden" id="edit-tx-id" />
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Loại</label>
            <select id="edit-tx-type" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
              <option value="income">Thu (+)</option>
              <option value="expense">Chi (-)</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Số tiền (đ)</label>
            <input id="edit-tx-amount" type="number" min="1" required class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
          </div>
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Đối tác / Mô tả</label>
          <input id="edit-tx-desc" type="text" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Nội dung chi tiết</label>
          <textarea id="edit-tx-detail" rows="2" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm"></textarea>
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Ghi chú thêm</label>
          <textarea id="edit-tx-note" rows="2" placeholder="VD: Tiền quỹ tháng 11, đã đối soát..." class="w-full rounded-xl border border-amber-200 bg-amber-50/40 px-3 py-2 text-sm"></textarea>
        </div>
        <div class="flex items-center justify-between gap-2 pt-2">
          <button type="button" id="btn-delete-tx" class="px-3.5 py-2 rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-semibold">
            Xóa GD
          </button>
          <div class="flex gap-2">
            <button type="button" id="btn-cancel-edit-modal" class="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium">Hủy</button>
            <button type="submit" class="px-4 py-2 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold">Lưu</button>
          </div>
        </div>
      </form>
    </div>
  </div>

  <!-- Modal: Bulk Delete Transactions (for re-pulling from Cake) -->
  <div id="tx-delete-modal" class="hidden fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
    <div class="bg-white border border-slate-200 rounded-2xl shadow-xl max-w-md w-full p-6">
      <div class="flex items-center justify-between mb-3">
        <h3 class="text-base font-bold text-slate-900">Xóa giao dịch để bot pull lại</h3>
        <button type="button" id="btn-close-delete-modal" class="text-slate-400 hover:text-slate-600 text-lg font-bold">&times;</button>
      </div>
      <div class="space-y-3 text-sm text-slate-700">
        <p id="bulk-delete-summary" class="text-xs text-slate-600">Đã chọn 0 giao dịch.</p>

        <label id="bulk-delete-clear-fund-wrap" class="hidden flex items-start gap-2 p-3 rounded-xl border border-rose-200 bg-rose-50/70 text-xs text-rose-800 cursor-pointer">
          <input id="bulk-delete-clear-fund" type="checkbox" class="mt-0.5 w-4 h-4 rounded border-rose-300 text-rose-600" />
          <span>Xóa <strong>toàn bộ</strong> giao dịch của quỹ đang lọc (<span id="bulk-delete-fund-name" class="font-semibold"></span>) để tải lại từ đầu.</span>
        </label>

        <label class="flex items-start gap-2 p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-700 cursor-pointer">
          <input id="bulk-delete-reset-sync" type="checkbox" class="mt-0.5 w-4 h-4 rounded border-slate-300 text-cake-600" />
          <span>Đặt lại mốc đồng bộ quỹ (để bot <strong>pull lại lịch sử từ trang đầu</strong> khi quét, không gửi lại thông báo cũ).</span>
        </label>

        <p class="text-[11px] text-slate-500">
          Nếu chỉ xóa vài giao dịch mới nhất và <strong>không</strong> tích ô đặt lại đồng bộ, lượt bấm <strong>Quét ngay</strong> tiếp theo sẽ pull lại và gửi thông báo như giao dịch mới.
        </p>

        <div class="flex items-center justify-end gap-2 pt-2">
          <button type="button" id="btn-cancel-delete-modal" class="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium">Hủy</button>
          <button type="button" id="btn-confirm-bulk-delete" class="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold">Xác nhận xóa</button>
        </div>
      </div>
    </div>
  </div>

  <!-- Modal: Deduplicate Transactions -->
  <div id="tx-dedupe-modal" class="hidden fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
    <div class="bg-white border border-slate-200 rounded-2xl shadow-xl max-w-lg w-full p-6 max-h-[90vh] overflow-y-auto">
      <div class="flex items-center justify-between mb-3">
        <h3 class="text-base font-bold text-slate-900">Tự lọc &amp; dọn giao dịch trùng</h3>
        <button type="button" id="btn-close-dedupe-modal" class="text-slate-400 hover:text-slate-600 text-lg font-bold">&times;</button>
      </div>
      <div class="space-y-3 text-sm text-slate-700">
        <p id="dedupe-scope-label" class="text-xs text-slate-500">Phạm vi: Tất cả quỹ</p>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Chế độ nhận diện trùng</label>
          <select id="dedupe-match-mode" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
            <option value="strict">Chuẩn xác (cùng thời gian, số tiền, title, mô tả, nội dung)</option>
            <option value="loose">Mở rộng — gộp cả CSV import (cùng thời gian, số tiền, mô tả)</option>
          </select>
        </div>
        <p class="text-[11px] text-slate-500">
          Hệ thống luôn ưu tiên giữ lại giao dịch <strong>có ghi chú (note)</strong> → <strong>đã thông báo</strong> → <strong>ID cũ nhất</strong>, đồng thời chuẩn hóa lại <code>tx_hash</code> để lần quét sau không bị trùng lại.
        </p>
        <div id="dedupe-result-box" class="hidden rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-2">
          <div id="dedupe-result-summary" class="font-semibold text-slate-800"></div>
          <div id="dedupe-sample-list" class="max-h-40 overflow-y-auto space-y-1 text-[11px] text-slate-600"></div>
        </div>
        <div class="flex flex-wrap items-center justify-end gap-2 pt-2">
          <button type="button" id="btn-cancel-dedupe-modal" class="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-medium">Đóng</button>
          <button type="button" id="btn-preview-dedupe" class="px-3.5 py-2 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-semibold">Kiểm tra trùng</button>
          <button type="button" id="btn-confirm-dedupe" disabled class="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-40 text-white text-xs font-semibold">Xác nhận dọn</button>
        </div>
      </div>
    </div>
  </div>

  <!-- Modal: Import Historical Transactions -->
  <div id="my-account-modal" class="hidden fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
    <div class="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
      <div class="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-100">
        <div>
          <h3 class="text-base font-bold text-slate-900">Tài khoản &amp; Phiên đăng nhập</h3>
          <p id="my-account-subtitle" class="text-xs text-slate-500 mt-0.5">Đang tải thông tin...</p>
        </div>
        <button id="btn-close-account-modal" type="button" class="text-slate-400 hover:text-slate-700 text-lg leading-none px-1">&times;</button>
      </div>
      <div class="p-5 overflow-y-auto space-y-5">
        <div class="space-y-2.5">
          <h4 class="text-sm font-bold text-slate-900">Đổi / Đặt mật khẩu</h4>
          <p id="my-pw-hint" class="text-xs text-slate-500">Đổi mật khẩu sẽ tự đăng xuất các thiết bị khác.</p>
          <form id="my-password-form" class="space-y-3">
            <div id="my-pw-current-wrap">
              <label for="my-pw-current" class="block text-xs font-medium text-slate-700 mb-1">Mật khẩu hiện tại</label>
              <input id="my-pw-current" type="password" autocomplete="current-password" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm focus:bg-white focus:border-cake-500 outline-none" />
            </div>
            <div>
              <label for="my-pw-new" class="block text-xs font-medium text-slate-700 mb-1">Mật khẩu mới</label>
              <input id="my-pw-new" type="password" required minlength="6" maxlength="128" autocomplete="new-password" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm focus:bg-white focus:border-cake-500 outline-none" />
            </div>
            <div>
              <label for="my-pw-confirm" class="block text-xs font-medium text-slate-700 mb-1">Xác nhận mật khẩu mới</label>
              <input id="my-pw-confirm" type="password" required minlength="6" maxlength="128" autocomplete="new-password" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm focus:bg-white focus:border-cake-500 outline-none" />
            </div>
            <button id="btn-my-change-password" type="submit" class="w-full sm:w-auto px-4 py-2 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold transition">
              Cập nhật mật khẩu
            </button>
          </form>
        </div>

        <div class="pt-4 border-t border-slate-100 space-y-2.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h4 class="text-sm font-bold text-slate-900">Phiên đăng nhập của tôi</h4>
              <p id="my-sessions-timeout-hint" class="text-[11px] text-slate-500">Hết hạn sau: ...</p>
            </div>
            <button id="btn-my-revoke-other-sessions" type="button" class="px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold">
              Đăng xuất thiết bị khác
            </button>
          </div>
          <div id="my-sessions-list" class="space-y-2"></div>
        </div>
      </div>
    </div>
  </div>

  <div id="tx-import-modal" class="hidden fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
    <div class="bg-white border border-slate-200 rounded-2xl shadow-xl max-w-lg w-full p-6 max-h-[90vh] overflow-y-auto">
      <div class="flex items-center justify-between mb-4">
        <h3 class="text-base font-bold text-slate-900">Import giao dịch cũ lên Dashboard</h3>
        <button type="button" id="btn-close-import-modal" class="text-slate-400 hover:text-slate-600 text-lg font-bold">&times;</button>
      </div>

      <div class="space-y-4">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Chọn quỹ đích *</label>
          <select id="import-source-id" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm"></select>
        </div>

        <div class="flex gap-2 border-b border-slate-200 pb-2">
          <button type="button" data-imp-tab="csv" class="imp-tab-btn px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700">Import từ CSV</button>
          <button type="button" data-imp-tab="manual" class="imp-tab-btn px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100">Thêm 1 giao dịch</button>
        </div>

        <form id="import-csv-form" class="space-y-3">
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Chọn file CSV (hoặc dán nội dung bên dưới)</label>
            <input id="import-csv-file" type="file" accept=".csv,text/csv" class="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100" />
          </div>
          <div>
            <textarea id="import-csv-text" rows="5" placeholder="Thời gian,Loại,Số tiền,Đối tác,Nội dung,Ghi chú&#10;01/11/2026, 09:30,Thu,500000,NGUYEN VAN A,Đóng quỹ T11,Đã kiểm tra" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono"></textarea>
            <p class="text-[11px] text-slate-500 mt-1">Hỗ trợ đúng định dạng file CSV xuất từ Dashboard/Bot (tự động bỏ qua giao dịch trùng).</p>
          </div>
          <button type="submit" id="btn-submit-csv" class="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold">
            Import CSV
          </button>
        </form>

        <form id="import-manual-form" class="hidden space-y-3">
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Thời gian *</label>
              <input id="manual-time" type="text" required placeholder="01/11/2026, 09:30" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Loại *</label>
              <select id="manual-type" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                <option value="income">Thu (+)</option>
                <option value="expense">Chi (-)</option>
              </select>
            </div>
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Số tiền (VND) *</label>
            <input id="manual-amount" type="number" min="1" required placeholder="100000" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Đối tác / Mô tả</label>
            <input id="manual-desc" type="text" placeholder="VD: NGUYEN VAN A" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Nội dung chi tiết</label>
            <input id="manual-detail" type="text" placeholder="VD: Đóng quỹ tháng 11" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Ghi chú thêm</label>
            <input id="manual-note" type="text" placeholder="VD: Giao dịch cũ bổ sung" class="w-full rounded-xl border border-amber-200 bg-amber-50/40 px-3 py-2 text-sm" />
          </div>
          <button type="submit" class="w-full py-2.5 px-4 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold">
            Thêm giao dịch
          </button>
        </form>
      </div>
    </div>
  </div>

  ${externalAssets
    ? `<script${nonceAttr}>window.__CAKE_INIT__=${safeInitialJson};</script>\n  <script${nonceAttr} src="${APP_JS_PATH}" defer></script>`
    : `<script${nonceAttr}>\n    window.__CAKE_INIT__ = ${safeInitialJson};\n${APP_CLIENT_JS}\n  </script>`}
</body>
</html>`;
}

export const APP_CLIENT_JS = `    const INITIAL_CONTEXT = window.__CAKE_INIT__ || {};
    const urlParams = new URLSearchParams(window.location.search);
    const urlHasToken = urlParams.has('token');
    let TOKEN = INITIAL_CONTEXT.token || sessionStorage.getItem('cake_token') || '';
    let ROLE = INITIAL_CONTEXT.role || sessionStorage.getItem('cake_role') || 'chat';
    let AUTH_METHOD = INITIAL_CONTEXT.authMethod || sessionStorage.getItem('cake_auth_method') || '';
    let CHAT_ID = INITIAL_CONTEXT.chatId || sessionStorage.getItem('cake_chat_id') || '';
    let CHAT_TITLE = INITIAL_CONTEXT.chatTitle || sessionStorage.getItem('cake_title') || 'Telegram User';
    let CHAT_TYPE = INITIAL_CONTEXT.chatType || sessionStorage.getItem('cake_chat_type') || 'private';
    let LOCKED_SOURCE_ID = INITIAL_CONTEXT.lockedSourceId || sessionStorage.getItem('cake_locked_source') || 'all';

    if (urlHasToken && INITIAL_CONTEXT.token) {
      sessionStorage.setItem('cake_token', TOKEN);
      sessionStorage.setItem('cake_role', ROLE);
      sessionStorage.setItem('cake_auth_method', AUTH_METHOD);
      sessionStorage.setItem('cake_chat_id', CHAT_ID);
      sessionStorage.setItem('cake_title', CHAT_TITLE);
      sessionStorage.setItem('cake_chat_type', CHAT_TYPE);
      sessionStorage.setItem('cake_locked_source', LOCKED_SOURCE_ID);
    }
    if (urlHasToken) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    const state = {
      sources: [],
      transactions: [],
      selectedTxIds: new Set(),
      resendIds: [],
      activeResendJobId: null,
      jobs: [],
      jobSeq: 0,
      jobWorkerActive: false,
      jobDrawerOpen: false,
      tabLoaded: {},
      settingsSubtabLoaded: {},
      activeSettingsSubtab: 'general',
      dashboardAbortCtrl: null,
      logsAbortCtrl: null,
      analytics: null,
      fundChartMode: 'flow',
      fundChart: null,
      adminSettings: null,
      page: 1,
      pageSizeOptions: Array.isArray(INITIAL_CONTEXT.pageSizeOptions) && INITIAL_CONTEXT.pageSizeOptions.length ? INITIAL_CONTEXT.pageSizeOptions : [20, 50, 100],
      pageSize: (() => {
        const opts = Array.isArray(INITIAL_CONTEXT.pageSizeOptions) && INITIAL_CONTEXT.pageSizeOptions.length ? INITIAL_CONTEXT.pageSizeOptions : [20, 50, 100];
        try { const s = Number(localStorage.getItem('cake_tx_page_size')); if (opts.includes(s)) return s; } catch {}
        const d = Number(INITIAL_CONTEXT.defaultPageSize);
        return opts.includes(d) ? d : opts[0];
      })(),
      totalPages: 1,
      txLoadingMore: false,
      txTotal: 0,
      sessionIdleTimeoutMinutes: Number.isFinite(Number(INITIAL_CONTEXT.sessionIdleTimeoutMinutes)) ? Math.max(0, Math.round(Number(INITIAL_CONTEXT.sessionIdleTimeoutMinutes))) : 5,
      doughnutMode: 'expense',
      cashflowChart: null,
      partnersChart: null,
    };

    function fmtVND(n) {
      return Math.round(Number(n || 0)).toLocaleString('vi-VN') + ' đ';
    }

    function fmtInterval(min) {
      const m = Math.max(1, Number(min || 5));
      if (m < 60) return m + ' phút';
      if (m % 60 === 0) return (m / 60) + ' giờ';
      return m + ' phút';
    }

    function fmtDateTime(ts) {
      if (!ts) return 'Chưa quét';
      return new Date(Number(ts) * 1000).toLocaleString('vi-VN', { hour12: false });
    }

    function esc(s) {
      return String(s ?? '')
        .replace(/&/g,'&amp;')
        .replace(/</g,'&lt;')
        .replace(/>/g,'&gt;')
        .replace(/"/g,'&quot;')
        .replace(/'/g,'&#39;');
    }

    function toast(msg, isError = false) {
      const el = document.createElement('div');
      el.className = 'pointer-events-auto px-4 py-3 rounded-xl shadow-lg text-sm font-medium text-white ' + (isError ? 'bg-rose-600' : 'bg-slate-900');
      el.textContent = msg;
      document.getElementById('toast-container').appendChild(el);
      setTimeout(() => el.remove(), 3500);
    }

    let _pendingFetchSignal = null;
    function withFetchSignal(signal, fn) {
      const prev = _pendingFetchSignal;
      _pendingFetchSignal = signal || null;
      try { return fn(); } finally { _pendingFetchSignal = prev; }
    }

    async function api(path, opts = {}) {
      const timeoutMs = Number(opts.timeoutMs || 25000);
      const externalSignal = opts.signal || _pendingFetchSignal || null;
      const controller = new AbortController();
      let timedOut = false;

      const onExternalAbort = () => controller.abort();
      if (externalSignal) {
        if (externalSignal.aborted) controller.abort();
        else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
      const timer = timeoutMs > 0
        ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs)
        : null;

      try {
        const fetchOpts = { ...opts, signal: controller.signal };
        delete fetchOpts.timeoutMs;
        const res = await fetch(path, {
          ...fetchOpts,
          headers: {
            'Authorization': 'Bearer ' + TOKEN,
            'Content-Type': 'application/json',
            ...(opts.headers || {}),
          },
        });
        if (res.status === 401) {
          logout('Phiên đăng nhập đã hết hạn hoặc không hợp lệ.');
          throw new Error('Unauthorized');
        }
        const rawText = await res.text();
        let data = {};
        try {
          data = rawText ? JSON.parse(rawText) : {};
        } catch {
          if (!res.ok) throw new Error('Lỗi máy chủ HTTP ' + res.status);
          throw new Error('Phản hồi máy chủ không hợp lệ.');
        }
        if (!res.ok) throw new Error(data.error || ('Lỗi kết nối API (HTTP ' + res.status + ')'));
        return data;
      } catch (err) {
        if (err && err.name === 'AbortError') {
          if (timedOut) throw new Error('Quá thời gian chờ phản hồi (' + Math.round(timeoutMs / 1000) + 's)');
          throw err;
        }
        throw err;
      } finally {
        if (timer) clearTimeout(timer);
        if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }

    function positionJobDrawer() {
      const dock = document.getElementById('job-dock');
      const drawer = document.getElementById('job-drawer');
      if (!dock || !drawer || drawer.classList.contains('hidden')) return;
      const rect = dock.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const dw = Math.min(352, vw - 24);
      const left = Math.max(12, Math.min(rect.right - dw, vw - dw - 12));
      drawer.style.left = left + 'px';
      if (rect.bottom + 300 <= vh || rect.top < vh / 2) {
        drawer.style.top = Math.min(vh - 60, rect.bottom + 8) + 'px';
        drawer.style.bottom = 'auto';
      } else {
        drawer.style.bottom = Math.max(12, vh - rect.top + 8) + 'px';
        drawer.style.top = 'auto';
      }
    }

    function applySavedJobDockPos() {
      const dock = document.getElementById('job-dock');
      if (!dock) return;
      try {
        localStorage.removeItem('cake_job_dock_pos');
        const raw = localStorage.getItem('cake_job_dock_pos_v2');
        if (!raw) {
          dock.style.top = '14px';
          dock.style.right = '14px';
          dock.style.left = 'auto';
          dock.style.bottom = 'auto';
          return;
        }
        const pos = JSON.parse(raw);
        if (Number.isFinite(pos?.right) && Number.isFinite(pos?.top)) {
          const vw = window.innerWidth;
          const vh = window.innerHeight;
          const right = Math.max(8, Math.min(pos.right, vw - 56));
          const top = Math.max(8, Math.min(pos.top, vh - 56));
          dock.style.right = right + 'px';
          dock.style.top = top + 'px';
          dock.style.left = 'auto';
          dock.style.bottom = 'auto';
        }
      } catch {}
    }
    applySavedJobDockPos();

    function renderJobDock() {
      const dock = document.getElementById('job-dock');
      const drawer = document.getElementById('job-drawer');
      const listEl = document.getElementById('job-list');
      const pillIcon = document.getElementById('job-pill-icon');
      const pillBadge = document.getElementById('job-pill-badge');
      const ring = document.getElementById('job-ring');
      if (!dock) return;

      const isAppHidden = document.getElementById('app-shell')?.classList.contains('hidden');
      if (!state.jobs.length || isAppHidden) {
        dock.classList.add('hidden');
        if (drawer) drawer.classList.add('hidden');
        return;
      }
      dock.classList.remove('hidden');
      drawer.classList.toggle('hidden', !state.jobDrawerOpen);
      if (state.jobDrawerOpen) positionJobDrawer();

      const activeJob = state.jobs.find((j) => j.status === 'running');
      const queuedCount = state.jobs.filter((j) => j.status === 'queued').length;
      const errCount = state.jobs.filter((j) => j.status === 'error').length;
      const circ = 125.66;

      if (activeJob) {
        const pct = activeJob.total > 0 ? Math.min(100, Math.round((activeJob.done / activeJob.total) * 100)) : 35;
        if (ring) {
          ring.setAttribute('stroke', '#db2777');
          ring.setAttribute('stroke-dashoffset', String(circ * (1 - pct / 100)));
        }
        pillIcon.textContent = pct + '%';
        pillIcon.className = 'text-[11px] font-extrabold text-cake-600 leading-none pointer-events-none';
        const totalPending = 1 + queuedCount;
        pillBadge.textContent = String(totalPending);
        pillBadge.className = 'absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-cake-600 text-white font-extrabold text-[10px] flex items-center justify-center shadow pointer-events-none';
      } else {
        const partialWarn = state.jobs.some((j) => Number(j.failCount || 0) > 0);
        if (ring) {
          ring.setAttribute('stroke', errCount > 0 ? '#e11d48' : (partialWarn ? '#d97706' : '#059669'));
          ring.setAttribute('stroke-dashoffset', '0');
        }
        pillIcon.textContent = (errCount > 0 || partialWarn) ? '!' : '✓';
        pillIcon.className = 'text-sm font-extrabold ' + (errCount > 0 ? 'text-rose-600' : (partialWarn ? 'text-amber-600' : 'text-emerald-600')) + ' leading-none pointer-events-none';
        pillBadge.textContent = String(state.jobs.length);
        pillBadge.className = 'absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full ' + (errCount > 0 ? 'bg-rose-600 text-white' : (partialWarn ? 'bg-amber-500 text-white' : 'bg-emerald-600 text-white')) + ' font-extrabold text-[10px] flex items-center justify-center shadow pointer-events-none';
      }

      listEl.innerHTML = state.jobs.slice().reverse().map((job) => {
        const pct = job.total > 0 ? Math.round((job.done / job.total) * 100) : (job.status === 'done' ? 100 : 35);
        const hasPartialErr = job.status === 'done' && Number(job.failCount || 0) > 0;
        const badgeMap = {
          queued: '<span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">Đang chờ</span>',
          running: '<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold">Đang chạy</span>',
          done: hasPartialErr
            ? '<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold">Có lỗi (' + job.failCount + ')</span>'
            : '<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">Hoàn tất</span>',
          stopped: '<span class="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-semibold">Đã dừng</span>',
          error: '<span class="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-semibold">Lỗi</span>',
        };
        const barColor = job.status === 'done'
          ? (hasPartialErr ? 'bg-amber-500' : 'bg-emerald-500')
          : (job.status === 'error' ? 'bg-rose-500' : (job.status === 'stopped' ? 'bg-slate-400' : 'bg-amber-500'));
        const retryBtn = (job.status !== 'running' && job.status !== 'queued' && typeof job.retryFn === 'function' && (Number(job.failCount || 0) > 0 || job.status === 'error' || (job.status === 'stopped' && Array.isArray(job.pendingIds) && job.pendingIds.length > 0)))
          ? '<button type="button" data-action="job-retry" data-id="' + Number(job.id) + '" class="px-2 py-0.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 text-[10px] font-semibold">Thử lại</button>'
          : '';
        const actionBtn = (job.status === 'running' || job.status === 'queued')
          ? '<button type="button" data-action="job-stop" data-id="' + Number(job.id) + '" class="px-2 py-0.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[10px] font-semibold">Dừng</button>'
          : retryBtn + '<button type="button" data-action="job-remove" data-id="' + Number(job.id) + '" class="px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[10px] font-semibold">Ẩn</button>';

        return '<div class="p-2 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">'
          + '<div class="flex items-center justify-between gap-2">'
          + '<span class="text-xs font-semibold text-slate-800 truncate">' + esc(job.title) + '</span>'
          + '<div class="flex items-center gap-1.5 shrink-0">' + (badgeMap[job.status] || '') + actionBtn + '</div>'
          + '</div>'
          + '<div class="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">'
          + '<div class="h-full ' + barColor + ' transition-all duration-200" style="width:' + pct + '%"></div>'
          + '</div>'
          + '<div class="flex items-center justify-between text-[11px] text-slate-600">'
          + '<span class="truncate">' + esc(job.detail || '') + '</span>'
          + (job.total > 0 ? '<span class="font-mono shrink-0 ml-2">' + job.done + '/' + job.total + '</span>' : '')
          + '</div>'
          + '</div>';
      }).join('');
    }

    window.stopJob = (jobId) => {
      const job = state.jobs.find((j) => j.id === Number(jobId));
      if (!job) return;
      job.aborted = true;
      if (job.controller) {
        try { job.controller.abort(); } catch {}
      }
      if (job.status === 'queued') {
        job.status = 'stopped';
        job.detail = 'Đã hủy trước khi chạy.';
      } else if (job.status === 'running') {
        job.detail = 'Đang dừng...';
      }
      renderJobDock();
    };

    window.removeJob = (jobId) => {
      state.jobs = state.jobs.filter((j) => j.id !== Number(jobId) || j.status === 'running' || j.status === 'queued');
      renderJobDock();
    };

    window.retryJob = (jobId) => {
      const job = state.jobs.find((j) => j.id === Number(jobId));
      if (!job || typeof job.retryFn !== 'function') return;
      job.retryFn(job);
    };

    (function initJobPillDrag() {
      const dock = document.getElementById('job-dock');
      const pill = document.getElementById('job-pill');
      if (!dock || !pill) return;
      let dragging = false;
      let moved = false;
      let startX = 0;
      let startY = 0;
      let origLeft = 0;
      let origTop = 0;

      pill.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        const rect = dock.getBoundingClientRect();
        dragging = true;
        moved = false;
        startX = e.clientX;
        startY = e.clientY;
        origLeft = rect.left;
        origTop = rect.top;
        pill.setPointerCapture?.(e.pointerId);
      });

      pill.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < 6) return;
        moved = true;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const nextLeft = Math.max(8, Math.min(origLeft + dx, vw - 56));
        const nextTop = Math.max(8, Math.min(origTop + dy, vh - 56));
        dock.style.left = nextLeft + 'px';
        dock.style.top = nextTop + 'px';
        dock.style.right = 'auto';
        dock.style.bottom = 'auto';
        if (state.jobDrawerOpen) positionJobDrawer();
      });

      const endDrag = (e) => {
        if (!dragging) return;
        dragging = false;
        try { pill.releasePointerCapture?.(e.pointerId); } catch {}
        if (moved) {
          const rect = dock.getBoundingClientRect();
          const right = Math.max(8, Math.round(window.innerWidth - rect.right));
          const top = Math.max(8, Math.round(rect.top));
          dock.style.right = right + 'px';
          dock.style.top = top + 'px';
          dock.style.left = 'auto';
          try {
            localStorage.setItem('cake_job_dock_pos_v2', JSON.stringify({ right, top }));
          } catch {}
        } else {
          state.jobDrawerOpen = !state.jobDrawerOpen;
          renderJobDock();
        }
      };

      pill.addEventListener('pointerup', endDrag);
      pill.addEventListener('pointercancel', endDrag);
      window.addEventListener('resize', () => {
        const rect = dock.getBoundingClientRect();
        if (dock.style.left) {
          const vw = window.innerWidth;
          const vh = window.innerHeight;
          dock.style.left = Math.max(8, Math.min(rect.left, vw - 56)) + 'px';
          dock.style.top = Math.max(8, Math.min(rect.top, vh - 56)) + 'px';
        }
        if (state.jobDrawerOpen) positionJobDrawer();
      });
    })();
    document.getElementById('btn-collapse-jobs').addEventListener('click', () => {
      state.jobDrawerOpen = false;
      renderJobDock();
    });
    document.getElementById('btn-clear-done-jobs').addEventListener('click', () => {
      state.jobs = state.jobs.filter((j) => j.status === 'running' || j.status === 'queued');
      renderJobDock();
    });

    async function processJobQueue() {
      if (state.jobWorkerActive) return;
      state.jobWorkerActive = true;
      try {
        while (true) {
          const nextJob = state.jobs.find((j) => j.status === 'queued');
          if (!nextJob) break;
          if (nextJob.aborted) {
            nextJob.status = 'stopped';
            nextJob.detail = 'Đã hủy.';
            renderJobDock();
            continue;
          }
          nextJob.status = 'running';
          nextJob.startedAt = Date.now();
          nextJob.controller = new AbortController();
          renderJobDock();
          try {
            await nextJob.runner(nextJob);
            if (nextJob.aborted) {
              nextJob.status = 'stopped';
            } else if (nextJob.status === 'running') {
              nextJob.status = nextJob.failCount > 0 && nextJob.okCount === 0 ? 'error' : 'done';
            }
          } catch (err) {
            if (nextJob.aborted || err?.name === 'AbortError') {
              nextJob.status = 'stopped';
              nextJob.detail = nextJob.detail || 'Đã dừng.';
            } else {
              nextJob.status = 'error';
              nextJob.detail = err?.message || 'Lỗi thực thi tác vụ';
              toast(nextJob.title + ': ' + nextJob.detail, true);
            }
          } finally {
            nextJob.controller = null;
            const jobDurationMs = nextJob.startedAt ? (Date.now() - nextJob.startedAt) : null;
            if (ROLE !== 'viewer') {
              api('/api/admin/logs/job', {
                method: 'POST',
                timeoutMs: 8000,
                body: JSON.stringify({
                  source_id: nextJob.sourceId || null,
                  title: nextJob.title,
                  status: nextJob.status,
                  ok_count: nextJob.okCount || 0,
                  skip_count: nextJob.skipCount || 0,
                  fail_count: nextJob.failCount || 0,
                  duration_ms: jobDurationMs,
                  detail: nextJob.detail || '',
                  items: Array.isArray(nextJob.items) ? nextJob.items.slice(0, 200) : [],
                }),
              }).then(() => {
                if (ROLE === 'admin' && !document.getElementById('tab-admin-logs')?.classList.contains('hidden')) loadAdminLogs().catch(() => {});
              }).catch(() => {});
            }
            if (typeof nextJob.onFinish === 'function') {
              try { await nextJob.onFinish(nextJob); } catch {}
            }
            renderJobDock();
          }
        }
      } finally {
        state.jobWorkerActive = false;
      }
    }

    function enqueueJob({ title, sourceId = null, total = 0, detail = 'Đang xếp hàng...', runner, onFinish, retryFn = null, openDrawer = false }) {
      const hasBusy = state.jobs.some((j) => j.status === 'running' || j.status === 'queued');
      const job = {
        id: ++state.jobSeq,
        sourceId,
        title,
        total,
        done: 0,
        okCount: 0,
        skipCount: 0,
        failCount: 0,
        items: [],
        failedIds: [],
        pendingIds: [],
        status: 'queued',
        aborted: false,
        controller: null,
        detail: hasBusy ? 'Đang chờ tác vụ trước hoàn tất...' : detail,
        runner,
        onFinish,
        retryFn,
      };
      state.jobs.push(job);
      if (state.jobs.length > 15) {
        const idxToDrop = state.jobs.findIndex((j) => j.status !== 'running' && j.status !== 'queued');
        if (idxToDrop >= 0) state.jobs.splice(idxToDrop, 1);
      }
      if (openDrawer) state.jobDrawerOpen = true;
      renderJobDock();
      if (hasBusy) {
        toast('Đã xếp hàng tác vụ "' + title + '" (chạy lần lượt).');
      }
      processJobQueue();
      return job;
    }

    const ALL_MODAL_IDS = [
      'job-log-detail-modal',
      'edit-source-modal',
      'quota-modal',
      'share-modal',
      'share-announce-modal',
      'tx-resend-modal',
      'tx-edit-modal',
      'tx-delete-modal',
      'tx-dedupe-modal',
      'my-account-modal',
      'tx-import-modal',
    ];

    function closeAllModals() {
      ALL_MODAL_IDS.forEach((id) => {
        document.getElementById(id)?.classList.add('hidden');
      });
    }

    function clearSensitiveUiState() {
      // Abort running background jobs on logout/timeout
      if (Array.isArray(state.jobs)) {
        state.jobs.forEach((j) => {
          try { j.aborted = true; j.controller?.abort(); } catch {}
        });
      }
      if (state.dashboardAbortCtrl) {
        try { state.dashboardAbortCtrl.abort(); } catch {}
        state.dashboardAbortCtrl = null;
      }
      if (state.logsAbortCtrl) {
        try { state.logsAbortCtrl.abort(); } catch {}
        state.logsAbortCtrl = null;
      }
      state.jobs = [];
      state.jobWorkerActive = false;
      state.transactions = [];
      state.sources = [];
      state.selectedTxIds = new Set();
      state.analytics = null;
      state.adminSettings = null;
      state.botUsers = [];
      state.shareLinks = [];
      state.jobLogPayloads = {};
      state.activeJobLogDetail = null;
      state.resendIds = [];
      state.lastResendRetryIds = [];
      state.lastResendRetryOpts = null;
      state.txTotal = 0;
      state.txLoadingMore = false;
      state.tabLoaded = {};
      state.settingsSubtabLoaded = {};
      state.activeSettingsSubtab = 'general';
      ['cashflowChart', 'partnersChart', 'fundChart'].forEach((k) => {
        try { if (state[k]) state[k].destroy(); } catch {}
        state[k] = null;
      });
      ['my-password-form', 'change-password-form'].forEach((id) => {
        document.getElementById(id)?.reset();
      });
      [
        'backup-password', 'restore-password', 'r2-backup-password', 'r2-secret-access-key',
        'setting-webhook-secret', 'setting-tele-bot-token', 'setting-cf-waf-rule',
        'my-pw-current', 'my-pw-new', 'my-pw-confirm',
        'pw-current', 'pw-new', 'pw-confirm', 'login-password', 'share-url-output',
      ].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = '';
      });
      [
        'tx-tbody', 'tx-mobile-list', 'my-sessions-list', 'admin-sessions-tbody',
        'share-links-list', 'admin-passkeys-list', 'sources-list', 'bot-users-list',
        'admin-logs-tbody', 'admin-logs-mobile-list', 'r2-backup-list',
        'resend-progress-log', 'job-list', 'job-log-detail-list',
        'tele-send-recipient-list', 'tele-send-recipient-chips',
        'share-announce-recipient-list', 'share-announce-recipient-chips',
      ].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = '';
      });
    }

    function showLoginView(errMsg) {
      closeAllModals();
      clearSensitiveUiState();
      document.getElementById('app-shell').classList.add('hidden');
      document.getElementById('login-view').classList.remove('hidden');
      state.jobDrawerOpen = false;
      document.getElementById('job-dock')?.classList.add('hidden');
      document.getElementById('job-drawer')?.classList.add('hidden');
      const errBox = document.getElementById('login-error-box');
      if (errMsg) {
        errBox.textContent = errMsg;
        errBox.classList.remove('hidden');
      } else {
        errBox.classList.add('hidden');
      }
      if (INITIAL_CONTEXT.autoPasswordHint) {
        document.getElementById('auto-password-value').textContent = INITIAL_CONTEXT.autoPasswordHint;
        document.getElementById('auto-password-hint').classList.remove('hidden');
      }
      const pkWrap = document.getElementById('passkey-login-wrap');
      if (!window.PublicKeyCredential) {
        if (pkWrap) pkWrap.classList.add('hidden');
      } else if (typeof INITIAL_CONTEXT.passkeyAvailable === 'boolean') {
        if (pkWrap) pkWrap.classList.toggle('hidden', !INITIAL_CONTEXT.passkeyAvailable);
      } else {
        fetch('/api/auth/passkey/status')
          .then(r => r.json())
          .then(d => {
            INITIAL_CONTEXT.passkeyAvailable = Boolean(d?.available);
            if (pkWrap) pkWrap.classList.toggle('hidden', !d?.available);
          })
          .catch(() => {});
      }
    }

    function enterApp() {
      document.getElementById('login-view').classList.add('hidden');
      document.getElementById('app-shell').classList.remove('hidden');
      document.getElementById('header-user-name').textContent = CHAT_TITLE;
      const badge = document.getElementById('header-chat-badge');
      const settingsTabBtn = document.querySelector('[data-tab="settings"]');
      const openShareBtn = document.getElementById('btn-open-share');
      const openAccountBtn = document.getElementById('btn-open-account');
      const adminTabBtns = document.querySelectorAll('.admin-only-tab');
      const scanAllBtn = document.getElementById('btn-scan-all');
      const logoutBtn = document.getElementById('btn-logout');

      if (ROLE === 'viewer') {
        badge.textContent = 'Public (Chỉ xem)';
        badge.className = 'px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200';
        settingsTabBtn.classList.add('hidden');
        openShareBtn.classList.add('hidden');
        if (openAccountBtn) openAccountBtn.classList.add('hidden');
        adminTabBtns.forEach(b => b.classList.add('hidden'));
        scanAllBtn.classList.add('hidden');
        logoutBtn.classList.add('hidden');
        document.getElementById('btn-open-import').classList.add('hidden');
        document.getElementById('btn-open-resend').classList.add('hidden');
        document.getElementById('btn-open-bulk-delete').classList.add('hidden');
        document.getElementById('btn-open-dedupe').classList.add('hidden');
        document.getElementById('th-tx-select').classList.add('hidden');
        document.getElementById('mob-select-all-wrap')?.classList.add('hidden');
        document.getElementById('th-tx-select-filter').classList.add('hidden');
        document.getElementById('th-tx-actions').classList.add('hidden');
        document.getElementById('th-tx-actions-filter').classList.add('hidden');
        document.getElementById('fund-chat-id-wrap').classList.add('hidden');
        document.getElementById('fund-notify-chat-ids-wrap').classList.add('hidden');
        document.getElementById('btn-revoke-share').classList.add('hidden');
      } else if (ROLE === 'admin') {
        badge.textContent = 'Admin';
        badge.className = 'px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200';
        settingsTabBtn.classList.remove('hidden');
        openShareBtn.classList.remove('hidden');
        if (openAccountBtn) openAccountBtn.classList.remove('hidden');
        adminTabBtns.forEach(b => b.classList.remove('hidden'));
        scanAllBtn.classList.remove('hidden');
        logoutBtn.classList.remove('hidden');
        document.getElementById('btn-open-import').classList.remove('hidden');
        document.getElementById('btn-open-resend').classList.remove('hidden');
        document.getElementById('btn-open-bulk-delete').classList.remove('hidden');
        document.getElementById('btn-open-dedupe').classList.remove('hidden');
        document.getElementById('th-tx-select').classList.remove('hidden');
        document.getElementById('mob-select-all-wrap')?.classList.remove('hidden');
        document.getElementById('th-tx-select-filter').classList.remove('hidden');
        document.getElementById('th-tx-actions').classList.remove('hidden');
        document.getElementById('th-tx-actions-filter').classList.remove('hidden');
        document.getElementById('fund-chat-id-wrap').classList.remove('hidden');
        document.getElementById('fund-chat-id').readOnly = false;
        document.getElementById('fund-chat-id').disabled = false;
        document.getElementById('fund-chat-id').classList.remove('bg-slate-100', 'text-slate-500');
        document.getElementById('fund-notify-chat-ids-wrap').classList.remove('hidden');
        document.getElementById('fund-notify-chat-ids').readOnly = false;
        document.getElementById('fund-notify-chat-ids').disabled = false;
        document.getElementById('fund-notify-chat-ids').classList.remove('bg-slate-100', 'text-slate-500');
        document.getElementById('btn-revoke-share').classList.remove('hidden');
        const isTeleAdminAuth = AUTH_METHOD === 'tele_admin';
        document.getElementById('pw-current-wrap').classList.toggle('hidden', isTeleAdminAuth);
        document.getElementById('pw-current').required = !isTeleAdminAuth;
        document.getElementById('pw-tele-admin-hint').classList.toggle('hidden', !isTeleAdminAuth);
        const authBadge = document.getElementById('current-auth-method-badge');
        if (authBadge) {
          const methodLabel = AUTH_METHOD === 'passkey' ? 'Passkey' : (AUTH_METHOD === 'tele_admin' ? 'Tele Admin (/config)' : 'Mật khẩu');
          authBadge.textContent = 'Đang đăng nhập: ' + methodLabel;
        }
        const pkInput = document.getElementById('passkey-name-input');
        if (pkInput && !pkInput.value) {
          pkInput.value = detectBrowserDeviceLabel();
        }
        state.tabLoaded = {};
      } else {
        badge.textContent = CHAT_TYPE === 'private' ? 'Cá nhân' : 'Nhóm';
        badge.className = 'px-2 py-0.5 rounded-full text-xs font-medium bg-indigo-50 text-indigo-700 border border-indigo-100';
        settingsTabBtn.classList.remove('hidden');
        openShareBtn.classList.remove('hidden');
        if (openAccountBtn) openAccountBtn.classList.remove('hidden');
        adminTabBtns.forEach(b => b.classList.add('hidden'));
        scanAllBtn.classList.remove('hidden');
        logoutBtn.classList.remove('hidden');
        document.getElementById('btn-open-import').classList.remove('hidden');
        document.getElementById('btn-open-resend').classList.remove('hidden');
        document.getElementById('btn-open-bulk-delete').classList.remove('hidden');
        document.getElementById('btn-open-dedupe').classList.remove('hidden');
        document.getElementById('th-tx-select').classList.remove('hidden');
        document.getElementById('mob-select-all-wrap')?.classList.remove('hidden');
        document.getElementById('th-tx-select-filter').classList.remove('hidden');
        document.getElementById('th-tx-actions').classList.remove('hidden');
        document.getElementById('th-tx-actions-filter').classList.remove('hidden');
        document.getElementById('fund-chat-id-wrap').classList.remove('hidden');
        const chatInput = document.getElementById('fund-chat-id');
        chatInput.value = CHAT_ID || '';
        chatInput.readOnly = true;
        chatInput.disabled = true;
        chatInput.classList.add('bg-slate-100', 'text-slate-500');
        document.getElementById('fund-notify-chat-ids-wrap').classList.remove('hidden');
        const notifyInput = document.getElementById('fund-notify-chat-ids');
        notifyInput.value = CHAT_ID || '';
        notifyInput.readOnly = true;
        notifyInput.disabled = true;
        notifyInput.classList.add('bg-slate-100', 'text-slate-500');
        document.getElementById('btn-revoke-share').classList.add('hidden');
      }
      resetIdleTimer();
      Promise.all([loadSources(), loadDashboard()]).catch(() => {});
    }

    let idleTimer = null;
    let lastIdleActivityResetAt = 0;
    function resetIdleTimer() {
      lastIdleActivityResetAt = Date.now();
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (!TOKEN || ROLE === 'viewer') return;
      const mins = Number(state.sessionIdleTimeoutMinutes);
      if (!Number.isFinite(mins) || mins <= 0) return;
      idleTimer = setTimeout(() => {
        logout('Phiên đã tự hết hạn sau ' + mins + ' phút không hoạt động.');
      }, mins * 60 * 1000);
    }
    function resetIdleTimerThrottled() {
      const now = Date.now();
      if (now - lastIdleActivityResetAt < 5000) return;
      resetIdleTimer();
    }
    ['click', 'keydown'].forEach(ev => {
      document.addEventListener(ev, resetIdleTimer, { passive: true });
    });
    ['mousemove', 'scroll', 'touchstart'].forEach(ev => {
      document.addEventListener(ev, resetIdleTimerThrottled, { passive: true });
    });

    function logout(errMsg) {
      const oldToken = TOKEN;
      if (oldToken && ROLE !== 'viewer') {
        fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + oldToken },
          keepalive: true,
        }).catch(() => {});
      }
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      TOKEN = '';
      ROLE = 'chat';
      AUTH_METHOD = '';
      CHAT_ID = '';
      LOCKED_SOURCE_ID = 'all';
      sessionStorage.removeItem('cake_token');
      sessionStorage.removeItem('cake_role');
      sessionStorage.removeItem('cake_auth_method');
      sessionStorage.removeItem('cake_chat_id');
      sessionStorage.removeItem('cake_title');
      sessionStorage.removeItem('cake_chat_type');
      sessionStorage.removeItem('cake_locked_source');
      showLoginView(errMsg);
    }

    function parseWebhookHeadersList(raw) {
      if (!raw) return [];
      try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (Array.isArray(parsed)) {
          return parsed.map(x => ({ key: String(x?.key || x?.name || ''), value: String(x?.value || '') })).filter(x => x.key);
        }
        if (parsed && typeof parsed === 'object') {
          return Object.entries(parsed).map(([k, v]) => ({ key: String(k), value: String(v ?? '') })).filter(x => x.key);
        }
      } catch {}
      return [];
    }

    window.addWebhookHeaderRow = (containerId, key = '', value = '') => {
      const el = document.getElementById(containerId);
      if (!el) return;
      const row = document.createElement('div');
      row.className = 'flex items-center gap-1.5 webhook-header-row';
      row.innerHTML =
        '<input type="text" placeholder="Header (VD: Authorization)" class="wh-key flex-1 min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs" />' +
        '<input type="text" placeholder="Giá trị (VD: Bearer ...)" class="wh-val flex-1 min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs" />' +
        '<button type="button" data-action="remove-parent" class="shrink-0 px-2 py-1 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-bold" title="Xóa header">&times;</button>';
      row.querySelector('.wh-key').value = key;
      row.querySelector('.wh-val').value = value;
      el.appendChild(row);
    };

    function renderWebhookHeaderRows(containerId, raw) {
      const el = document.getElementById(containerId);
      if (!el) return;
      el.innerHTML = '';
      const list = parseWebhookHeadersList(raw);
      for (const h of list) {
        addWebhookHeaderRow(containerId, h.key, h.value);
      }
    }

    function collectWebhookHeaders(containerId) {
      const el = document.getElementById(containerId);
      if (!el) return [];
      const rows = el.querySelectorAll('.webhook-header-row');
      const out = [];
      for (const r of rows) {
        const k = r.querySelector('.wh-key')?.value?.trim() || '';
        const v = r.querySelector('.wh-val')?.value?.trim() || '';
        if (k) out.push({ key: k, value: v });
      }
      return out;
    }

    function resetFundForm() {
      document.getElementById('fund-form').reset();
      document.getElementById('fund-edit-id').value = '';
      document.getElementById('fund-scan-interval').value = String(state.quota?.minScanInterval || (ROLE === 'admin' ? 5 : 10));
      if (ROLE !== 'admin') {
        document.getElementById('fund-chat-id').value = CHAT_ID || '';
        document.getElementById('fund-notify-chat-ids').value = CHAT_ID || '';
      }
      document.getElementById('fund-webhook-url').value = '';
      renderWebhookHeaderRows('fund-webhook-headers-list', []);
      document.getElementById('fund-notify-enabled').checked = true;
      document.getElementById('fund-url').required = true;
      document.getElementById('fund-url-wrap').classList.remove('hidden');
      document.getElementById('fund-form-title').textContent = 'Thêm link sao kê Cake mới';
      document.getElementById('btn-save-fund').textContent = 'Lưu cấu hình & Đồng bộ';
      document.getElementById('btn-cancel-edit').classList.add('hidden');
    }

    window.editSource = (id, focusField = 'name') => {
      const s = state.sources.find(x => Number(x.id) === Number(id));
      if (!s) return;
      document.getElementById('edit-fund-id').value = String(s.id);
      document.getElementById('edit-fund-modal-title').textContent = 'Chỉnh sửa quỹ #' + (s.code || s.job_no || s.id) + ' — ' + (s.alias_name || s.encoded_id);
      document.getElementById('edit-fund-url').value = s.source_url || (s.encoded_id ? ('https://statement.cake.vn/view?encoded_id=' + encodeURIComponent(s.encoded_id)) : '');
      document.getElementById('edit-fund-name').value = s.alias_name || '';
      const errAlert = document.getElementById('edit-fund-error-alert');
      const errCnt = Number(s.consecutive_errors || 0);
      const maxErr = Math.max(1, Number(s.max_consecutive_scan_errors || state.maxConsecutiveScanErrors || 3));
      if (errCnt >= maxErr) {
        errAlert.innerHTML = '<strong>Job đã tự động dừng (lỗi ' + errCnt + '/' + maxErr + ' lần liên tiếp)</strong><div class="mt-0.5">' + esc(s.last_error || 'Không thể truy cập link sao kê.') + '</div><div class="mt-1 font-medium">Vui lòng cập nhật lại Link sao kê Cake mới bên dưới rồi bấm Lưu thay đổi để chạy lại.</div>';
        errAlert.classList.remove('hidden');
      } else if (errCnt > 0 || s.last_error) {
        errAlert.innerHTML = '<strong>Cảnh báo lỗi quét gần nhất (' + errCnt + '/' + maxErr + '):</strong> ' + esc(s.last_error || '');
        errAlert.classList.remove('hidden');
      } else {
        errAlert.classList.add('hidden');
        errAlert.innerHTML = '';
      }
      document.getElementById('edit-fund-notify-type').value = s.notify_type || 'all';
      document.getElementById('edit-fund-min-amount').value = String(s.min_amount || 0);
      document.getElementById('edit-fund-scan-interval').value = String(s.scan_interval_minutes || 5);
      document.getElementById('edit-fund-webhook-url').value = s.webhook_url || '';
      const whStatusEl = document.getElementById('edit-webhook-status');
      if (whStatusEl) { whStatusEl.classList.add('hidden'); whStatusEl.textContent = ''; }
      renderWebhookHeaderRows('edit-fund-webhook-headers-list', s.webhook_headers);
      document.getElementById('edit-fund-notify-enabled').checked = Number(s.notify_enabled ?? 1) !== 0;
      const editChatInput = document.getElementById('edit-fund-chat-id');
      editChatInput.value = s.chat_id === 'admin' ? '' : (s.chat_id || CHAT_ID || '');
      const editNotifyInput = document.getElementById('edit-fund-notify-chat-ids');
      editNotifyInput.value = s.notify_chat_ids || (ROLE !== 'admin' ? (CHAT_ID || '') : '');
      if (ROLE !== 'admin') {
        editChatInput.readOnly = true;
        editChatInput.disabled = true;
        editChatInput.classList.add('bg-slate-100', 'text-slate-500');
        editNotifyInput.readOnly = true;
        editNotifyInput.disabled = true;
        editNotifyInput.classList.add('bg-slate-100', 'text-slate-500');
      } else {
        editChatInput.readOnly = false;
        editChatInput.disabled = false;
        editChatInput.classList.remove('bg-slate-100', 'text-slate-500');
        editNotifyInput.readOnly = false;
        editNotifyInput.disabled = false;
        editNotifyInput.classList.remove('bg-slate-100', 'text-slate-500');
      }
      document.getElementById('edit-source-modal').classList.remove('hidden');
      document.getElementById(focusField === 'url' ? 'edit-fund-url' : 'edit-fund-name').focus();
    };

    function closeEditSourceModal() {
      document.getElementById('edit-source-modal').classList.add('hidden');
    }
    document.getElementById('btn-close-edit-source').addEventListener('click', closeEditSourceModal);
    document.getElementById('btn-cancel-edit-source-modal').addEventListener('click', closeEditSourceModal);
    document.getElementById('edit-source-modal').addEventListener('click', (e) => {
      if (e.target.id === 'edit-source-modal') closeEditSourceModal();
    });

    document.getElementById('btn-test-edit-webhook').addEventListener('click', async () => {
      const id = document.getElementById('edit-fund-id').value;
      if (!id) return;
      const btn = document.getElementById('btn-test-edit-webhook');
      btn.disabled = true;
      btn.textContent = 'Đang gửi...';
      try {
        const whStatusEl = document.getElementById('edit-webhook-status');
        if (whStatusEl) whStatusEl.classList.add('hidden');
        const res = await api('/api/sources/' + id + '/test-webhook', {
          method: 'POST',
          body: JSON.stringify({
            webhook_url: document.getElementById('edit-fund-webhook-url').value.trim(),
            webhook_headers: collectWebhookHeaders('edit-fund-webhook-headers-list'),
          }),
        });
        if (whStatusEl) {
          whStatusEl.className = 'rounded-lg px-2.5 py-1.5 text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200';
          whStatusEl.textContent = '✅ Đã gửi Test Webhook thành công (HTTP ' + res.status + '). Bấm "Lưu thay đổi" bên dưới để lưu cấu hình!';
        }
        toast('Test Webhook thành công (HTTP ' + res.status + ')!');
      } catch (err) {
        const whStatusEl = document.getElementById('edit-webhook-status');
        if (whStatusEl) {
          whStatusEl.className = 'rounded-lg px-2.5 py-1.5 text-[11px] font-medium bg-rose-50 text-rose-700 border border-rose-200';
          whStatusEl.textContent = '❌ ' + (err.message || 'Gửi Test Webhook thất bại');
        }
        toast(err.message, true);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Test Webhook';
      }
    });

    document.getElementById('edit-fund-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('edit-fund-id').value;
      if (!id) return;
      const btn = document.getElementById('btn-save-edit-fund');
      btn.disabled = true;
      btn.textContent = 'Đang lưu...';
      try {
        const body = {
          source_url: document.getElementById('edit-fund-url').value.trim(),
          alias_name: document.getElementById('edit-fund-name').value.trim(),
          notify_type: document.getElementById('edit-fund-notify-type').value,
          min_amount: Number(document.getElementById('edit-fund-min-amount').value || 0),
          scan_interval_minutes: Number(document.getElementById('edit-fund-scan-interval').value || 5),
          webhook_url: document.getElementById('edit-fund-webhook-url').value.trim(),
          webhook_headers: collectWebhookHeaders('edit-fund-webhook-headers-list'),
          notify_enabled: document.getElementById('edit-fund-notify-enabled').checked,
        };
        if (ROLE === 'admin') {
          body.chat_id = document.getElementById('edit-fund-chat-id').value.trim();
          body.notify_chat_ids = document.getElementById('edit-fund-notify-chat-ids').value.trim();
        }
        await api('/api/sources/' + id, { method: 'PATCH', body: JSON.stringify(body) });
        closeEditSourceModal();
        const updatedSrc = state.sources.find(x => Number(x.id) === Number(id));
        toast('Đã cập nhật cấu hình quỹ #' + (updatedSrc?.code || updatedSrc?.job_no || id) + '!');
        await Promise.all([loadSources(), loadDashboard()]);
      } catch (err) {
        toast(err.message, true);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Lưu thay đổi';
      }
    });

    function getFilterParams() {
      const p = new URLSearchParams();
      const f = document.getElementById('filter-fund').value;
      const from = document.getElementById('filter-from').value;
      const to = document.getElementById('filter-to').value;
      const type = document.getElementById('filter-type').value;
      const minAmt = document.getElementById('filter-min-amount').value.trim();
      const maxAmt = document.getElementById('filter-max-amount').value.trim();
      const sort = document.getElementById('filter-sort').value;
      const q = document.getElementById('filter-search').value.trim();
      if (f && f !== 'all') p.set('source_id', f);
      if (from) p.set('from', from);
      if (to) p.set('to', to);
      if (type && type !== 'all') p.set('tx_type', type);
      if (minAmt && Number(minAmt) > 0) p.set('min_amount', minAmt);
      if (maxAmt && Number(maxAmt) > 0) p.set('max_amount', maxAmt);
      if (sort && sort !== 'newest') p.set('sort', sort);
      if (q) p.set('q', q);
      return p;
    }

    function applyQuotaToUi(q) {
      if (!q) return;
      state.quota = q;
      const banner = document.getElementById('user-quota-banner');
      const addInterval = document.getElementById('fund-scan-interval');
      const editInterval = document.getElementById('edit-fund-scan-interval');
      const minInt = Math.max(1, Number(q.minScanInterval || (q.isAdmin ? 1 : 10)));
      if (addInterval) {
        addInterval.min = String(minInt);
        if (Number(addInterval.value || 0) < minInt) addInterval.value = String(minInt);
      }
      if (editInterval) editInterval.min = String(minInt);
      if (banner) {
        if (q.isAdmin) {
          banner.textContent = '👑 Admin: Không giới hạn (≥1 phút)';
          banner.className = 'px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200';
        } else {
          const maxStr = q.isUnlimitedSources ? 'Không giới hạn' : (q.currentSources + '/' + q.maxSources + ' quỹ');
          banner.textContent = 'Giới hạn: ' + maxStr + ' · ≥' + minInt + ' phút';
          const atLimit = !q.isUnlimitedSources && q.currentSources >= q.maxSources;
          banner.className = atLimit
            ? 'px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200'
            : 'px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200';
        }
      }
    }

    async function loadSources() {
      const res = await api('/api/sources');
      if (ROLE !== 'viewer') {
        if (res.quota) {
          applyQuotaToUi(res.quota);
        } else {
          api('/api/quota').then((q) => { if (q) applyQuotaToUi(q); }).catch(() => {});
        }
      }
      state.sources = res.items || [];
      if (ROLE === 'admin') renderTelegramRecipientPicker('tele-send');
      if (res.max_consecutive_scan_errors) state.maxConsecutiveScanErrors = Number(res.max_consecutive_scan_errors);
      document.getElementById('settings-fund-count').textContent = state.sources.length;

      const select = document.getElementById('filter-fund');
      const prev = select.value;
      const optionsHtml = '<option value="all">Tất cả các quỹ</option>' +
        state.sources.map(s => '<option value="' + s.id + '">' + esc(s.alias_name || s.encoded_id || ('Quỹ #' + s.id)) + '</option>').join('');
      select.innerHTML = optionsHtml;
      if (ROLE === 'viewer' && LOCKED_SOURCE_ID && LOCKED_SOURCE_ID !== 'all' && state.sources.length <= 1) {
        select.value = state.sources[0] ? String(state.sources[0].id) : LOCKED_SOURCE_ID;
        select.disabled = true;
      } else {
        select.disabled = false;
        if ([...select.options].some(o => o.value === prev)) select.value = prev;
      }
      const colFund = document.getElementById('col-filter-fund');
      if (colFund) {
        colFund.innerHTML = optionsHtml;
        colFund.value = select.value;
        colFund.disabled = select.disabled;
      }
      const mobFund = document.getElementById('mob-filter-fund');
      if (mobFund) {
        mobFund.innerHTML = optionsHtml;
        mobFund.value = select.value;
        mobFund.disabled = select.disabled;
      }
      renderQuickFundBar();

      const shareListEl = document.getElementById('share-sources-list');
      if (shareListEl) {
        const allChecked = document.getElementById('share-select-all')?.checked ?? true;
        shareListEl.innerHTML = state.sources.length
          ? state.sources.map(s => \`
            <label class="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-white cursor-pointer text-xs text-slate-700">
              <input type="checkbox" class="share-source-cb w-4 h-4 rounded border-slate-300 text-indigo-600" value="\${s.id}" \${allChecked ? 'checked' : ''} />
              <span class="truncate">\${esc(s.alias_name || s.encoded_id || ('Quỹ #' + s.id))}</span>
            </label>\`).join('')
          : '<span class="text-xs text-slate-400">Chưa có quỹ nào.</span>';
        shareListEl.querySelectorAll('.share-source-cb').forEach(cb => {
          cb.addEventListener('change', () => {
            const allCbs = [...shareListEl.querySelectorAll('.share-source-cb')];
            document.getElementById('share-select-all').checked = allCbs.length > 0 && allCbs.every(c => c.checked);
          });
        });
      }

      const importSelect = document.getElementById('import-source-id');
      if (importSelect) {
        const prevImp = importSelect.value;
        importSelect.innerHTML = state.sources.map(s => '<option value="' + s.id + '">' + esc(s.alias_name || s.encoded_id || ('Quỹ #' + s.id)) + '</option>').join('');
        if ([...importSelect.options].some(o => o.value === prevImp)) importSelect.value = prevImp;
      }

      if (!state.analytics) {
        const selectedFund = document.getElementById('filter-fund')?.value || 'all';
        const matchedSources = selectedFund && selectedFund !== 'all'
          ? state.sources.filter(s => String(s.id) === String(selectedFund))
          : state.sources;
        if (matchedSources.length) {
          const quickBalance = matchedSources.reduce((acc, s) => acc + Number(s.balance || 0), 0);
          const balEl = document.getElementById('kpi-balance');
          if (balEl) balEl.textContent = fmtVND(quickBalance);
        }
      }

      const listEl = document.getElementById('sources-list');
      if (!state.sources.length) {
        listEl.innerHTML = '<p class="text-sm text-slate-500">Chưa có quỹ nào. Hãy thêm link sao kê Cake ở bên trái.</p>';
        return;
      }
      const notifyTypeLabel = (t) => t === 'income' ? 'Chỉ Thu' : (t === 'expense' ? 'Chỉ Chi' : 'Tất cả (Thu & Chi)');
      const chatTypeLabel = (t) => (t === 'group' || t === 'supergroup') ? 'Nhóm Telegram' : (t === 'admin' ? 'Admin Web' : 'Cá nhân Telegram');
      const formatChatTarget = (item) => {
        if (!item || item.chat_id === 'admin') return 'Quản trị viên (Web Admin)';
        const name = item.display_name || item.resolved_chat_title || item.chat_title || '';
        const unameRaw = item.username || item.resolved_username || '';
        const uname = unameRaw ? ' (@' + unameRaw + ')' : '';
        const ctype = chatTypeLabel(item.resolved_chat_type || item.chat_type);
        return (name ? '<strong>' + esc(name) + '</strong>' + esc(uname) + ' • ' : '') + '<code>' + esc(item.chat_id) + '</code> (' + ctype + ')';
      };
      listEl.innerHTML = state.sources.map(s => {
        const notifyOn = Number(s.notify_enabled ?? 1) !== 0;
        const sameUrlAll = ROLE === 'admin' && s.encoded_id
          ? state.sources.filter(x => x.encoded_id === s.encoded_id)
          : [s];
        const sameUrlOthers = sameUrlAll.filter(x => Number(x.id) !== Number(s.id));
        const ownerHtml = formatChatTarget(s) + (sameUrlOthers.length
          ? '<div class="text-[11px] text-slate-500 mt-0.5">Cùng liên kết URL này (' + sameUrlOthers.length + '): ' + sameUrlOthers.map(x => formatChatTarget(x)).join('; ') + '</div>'
          : '');
        const targets = (Array.isArray(s.notify_targets) && s.notify_targets.length)
          ? s.notify_targets
          : (s.chat_id && s.chat_id !== 'admin' ? [s] : []);
        const whHeaders = parseWebhookHeadersList(s.webhook_headers);
        const whStatusText = s.last_webhook_status || 'Chưa có lượt gửi mới kể từ sau cập nhật';
        const whStatusCls = !s.last_webhook_status
          ? 'text-slate-500'
          : (String(s.last_webhook_status).includes('OK') ? 'text-emerald-700' : 'text-rose-600 font-medium');
        const whStatusBadge = '<div class="mt-0.5 text-[11px] ' + whStatusCls + '">↳ Trạng thái Webhook: ' + esc(whStatusText) + '</div>';
        const webhookLine = s.webhook_url
          ? '<div class="mt-0.5 text-[11px] text-indigo-700 break-all">🌐 Webhook: <code>' + esc(s.webhook_url) + '</code>' + (whHeaders.length ? ' (' + whHeaders.length + ' header)' : '') + '</div>' + whStatusBadge
          : '';
        const notifyTargetHtml = !notifyOn
          ? '<span class="text-slate-500">Đang tắt báo tin</span>'
          : (!targets.length && !s.webhook_url)
            ? '<span class="text-slate-500">Không gửi Telegram (chỉ lưu trên Web Admin)</span>'
            : (targets.length ? targets.map(t => '<div>' + formatChatTarget(t) + '</div>').join('') : '<div class="text-slate-500">Chỉ gửi qua Webhook (không gửi Telegram)</div>') + webhookLine + (sameUrlOthers.filter(x => Number(x.notify_enabled ?? 1) !== 0 && x.chat_id !== 'admin').length
              ? '<div class="text-[11px] text-slate-500 mt-0.5">Nơi khác cùng nhận báo: ' + sameUrlOthers.filter(x => Number(x.notify_enabled ?? 1) !== 0 && x.chat_id !== 'admin').map(x => formatChatTarget(x)).join('; ') + '</div>'
              : '');
        return \`
        <div class="border border-slate-200 rounded-xl p-4 flex flex-col gap-3">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-bold text-slate-900">#\${s.code || s.job_no || s.id} \${esc(s.alias_name || s.encoded_id)}</span>
            <span class="px-2 py-0.5 rounded-full text-xs \${s.is_active ? 'bg-emerald-50 text-emerald-700' : (Number(s.consecutive_errors || 0) >= Math.max(1, Number(s.max_consecutive_scan_errors || state.maxConsecutiveScanErrors || 3)) ? 'bg-rose-100 text-rose-700 font-semibold' : 'bg-slate-100 text-slate-600')}">
              \${s.is_active ? 'Đang quét' : (Number(s.consecutive_errors || 0) >= Math.max(1, Number(s.max_consecutive_scan_errors || state.maxConsecutiveScanErrors || 3)) ? 'Đã dừng (Lỗi ' + Number(s.consecutive_errors || 0) + '/' + Math.max(1, Number(s.max_consecutive_scan_errors || state.maxConsecutiveScanErrors || 3)) + ')' : 'Tạm dừng')}
            </span>
            \${Number(s.consecutive_errors || 0) > 0 && Number(s.consecutive_errors || 0) < Math.max(1, Number(s.max_consecutive_scan_errors || state.maxConsecutiveScanErrors || 3)) ? \`<span class="px-2 py-0.5 rounded-full text-xs bg-amber-50 text-amber-700">Lỗi \${Number(s.consecutive_errors)}/\${Math.max(1, Number(s.max_consecutive_scan_errors || state.maxConsecutiveScanErrors || 3))}</span>\` : ''}
            <span class="px-2 py-0.5 rounded-full text-xs \${notifyOn ? 'bg-cake-50 text-cake-700' : 'bg-slate-100 text-slate-500'}">
              \${notifyOn ? 'Báo tin: Bật' : 'Báo tin: Tắt'}
            </span>
            <span class="px-2 py-0.5 rounded-full text-xs bg-indigo-50 text-indigo-700">
              Mỗi \${fmtInterval(s.scan_interval_minutes)}
            </span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs bg-slate-50/80 rounded-xl p-3 border border-slate-100">
            <div class="flex items-center justify-between sm:justify-start gap-1.5">
              <span class="text-slate-500">Chủ quỹ Cake:</span>
              <strong class="text-slate-800">\${esc(s.owner_name || 'Chưa rõ')}\${s.account_id ? ' (' + esc(s.account_id) + ')' : ''}</strong>
            </div>
            <div class="flex items-center justify-between sm:justify-start gap-1.5">
              <span class="text-slate-500">Số dư hiện tại:</span>
              <strong class="text-slate-900">\${fmtVND(s.balance)}</strong>
            </div>
            <div class="flex items-center justify-between sm:justify-start gap-1.5">
              <span class="text-slate-500">Lọc thông báo:</span>
              <span class="font-medium text-slate-800">\${notifyTypeLabel(s.notify_type)} (≥ \${fmtVND(s.min_amount)})</span>
            </div>
            <div class="flex items-center justify-between sm:justify-start gap-1.5">
              <span class="text-slate-500">Quét gần nhất:</span>
              <span class="font-medium text-slate-800">\${fmtDateTime(s.last_scan_at)}</span>
            </div>
            <div class="sm:col-span-2 pt-1 border-t border-slate-200/60">
              <div class="text-slate-500">Liên kết quỹ thuộc về:</div>
              <div class="font-medium text-slate-800 mt-0.5">\${ownerHtml}</div>
            </div>
            <div class="sm:col-span-2 pt-1 border-t border-slate-200/60">
              <div class="text-slate-500">Gửi thông báo tới:</div>
              <div class="font-medium text-slate-800 mt-0.5">\${notifyTargetHtml}</div>
            </div>
            \${s.last_error ? \`<div class="sm:col-span-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-rose-700 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"><div><strong>Lỗi quét (\${Number(s.consecutive_errors || 0)}/\${Math.max(1, Number(s.max_consecutive_scan_errors || state.maxConsecutiveScanErrors || 3))}):</strong> \${esc(s.last_error)}</div><div class="flex flex-wrap items-center gap-1.5 shrink-0"><button type="button" data-action="source-browser-scan" data-id="\${Number(s.id)}" class="px-2.5 py-1 rounded-lg border border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-700 text-[11px] font-semibold">Quét bằng trình duyệt</button><button type="button" data-action="source-edit" data-id="\${Number(s.id)}" data-focus="url" class="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold">Cập nhật URL mới</button></div></div>\` : ''}
          </div>
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <button data-action="source-edit" data-id="\${Number(s.id)}" class="px-2.5 py-1.5 rounded-lg border border-cake-200 text-cake-700 bg-cake-50 hover:bg-cake-100 font-medium">Sửa</button>
            <button data-action="source-toggle-notify" data-id="\${Number(s.id)}" data-next="\${notifyOn ? 0 : 1}" class="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50">\${notifyOn ? 'Tắt báo tin' : 'Bật báo tin'}</button>
            \${Number(s.backfill_done) === 1 ? '<span class="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-medium">Đã đủ lịch sử</span>' : \`<button data-action="source-backfill" data-id="\${Number(s.id)}" class="px-2.5 py-1.5 rounded-lg border border-indigo-200 text-indigo-700 bg-indigo-50 hover:bg-indigo-100 font-medium">Tải đủ lịch sử</button>\`}
            <button data-action="source-scan" data-id="\${Number(s.id)}" class="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50">Quét</button>
            <button data-action="source-toggle" data-id="\${Number(s.id)}" data-next="\${s.is_active ? 0 : 1}" class="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50">\${s.is_active ? 'Tạm dừng' : 'Bật quét'}</button>
            <button data-action="source-delete" data-id="\${Number(s.id)}" class="px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50">Xóa</button>
          </div>
        </div>
      \`;
      }).join('');
    }

    async function loadDashboard({ includeAnalytics = true } = {}) {
      const p = getFilterParams();
      const qs = p.toString();
      if (state.dashboardAbortCtrl) {
        try { state.dashboardAbortCtrl.abort(); } catch {}
      }
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      state.dashboardAbortCtrl = ctrl;
      const analyticsPromise = includeAnalytics
        ? withFetchSignal(ctrl ? ctrl.signal : null, () => api('/api/analytics?' + qs).then((analytics) => {
            state.analytics = analytics;
            const s = analytics.summary;
            document.getElementById('kpi-balance').textContent = fmtVND(s.current_balance);
            document.getElementById('kpi-income').textContent = '+' + fmtVND(s.total_income);
            document.getElementById('kpi-income-count').textContent = s.income_count + ' giao dịch thu';
            document.getElementById('kpi-expense').textContent = '-' + fmtVND(s.total_expense);
            document.getElementById('kpi-expense-count').textContent = s.expense_count + ' giao dịch chi';
            document.getElementById('kpi-net-flow').textContent = (s.net_flow >= 0 ? '+' : '') + fmtVND(s.net_flow);
            document.getElementById('kpi-tx-count').textContent = 'Tổng ' + s.tx_count + ' giao dịch';
            renderCharts();
            return analytics;
          }))
        : Promise.resolve(null);
      const txPromise = api('/api/transactions?' + qs + '&page=' + state.page + '&limit=' + state.pageSize, ctrl ? { signal: ctrl.signal } : {}).then((txData) => {
        renderTable(txData);
        return txData;
      });
      try {
        await Promise.all([analyticsPromise, txPromise]);
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        throw err;
      } finally {
        if (state.dashboardAbortCtrl === ctrl) state.dashboardAbortCtrl = null;
      }
    }

    function renderCharts() {
      if (!state.analytics) return;
      const rawDaily = state.analytics.daily_series || [];
      let chartSeries = rawDaily.map(d => {
        const p = String(d.date || '').split('-');
        return { label: p.length === 3 ? (p[2] + '/' + p[1]) : d.date, income: Number(d.income || 0), expense: Number(d.expense || 0) };
      });
      if (rawDaily.length > 45) {
        const byMonth = new Map();
        rawDaily.forEach(d => {
          const ym = String(d.date || '').slice(0, 7);
          if (!ym) return;
          if (!byMonth.has(ym)) {
            const p = ym.split('-');
            byMonth.set(ym, { label: p.length === 2 ? (p[1] + '/' + p[0]) : ym, income: 0, expense: 0 });
          }
          const b = byMonth.get(ym);
          b.income += Number(d.income || 0);
          b.expense += Number(d.expense || 0);
        });
        chartSeries = Array.from(byMonth.values());
      }
      if (state.cashflowChart) state.cashflowChart.destroy();
      state.cashflowChart = new Chart(document.getElementById('chart-cashflow'), {
        type: 'bar',
        data: {
          labels: chartSeries.map(d => d.label),
          datasets: [
            { label: 'Thu', data: chartSeries.map(d => d.income), backgroundColor: '#10b981', borderRadius: 4 },
            { label: 'Chi', data: chartSeries.map(d => d.expense), backgroundColor: '#f43f5e', borderRadius: 4 },
          ]
        },
        options: { responsive: true, maintainAspectRatio: false }
      });

      const expBtn = document.getElementById('doughnut-mode-expense');
      const incBtn = document.getElementById('doughnut-mode-income');
      const isExp = state.doughnutMode === 'expense';
      expBtn.className = isExp ? 'px-2.5 py-1 rounded-md bg-white text-slate-900 shadow-xs font-semibold' : 'px-2.5 py-1 rounded-md text-slate-600 hover:text-slate-900';
      incBtn.className = !isExp ? 'px-2.5 py-1 rounded-md bg-white text-slate-900 shadow-xs font-semibold' : 'px-2.5 py-1 rounded-md text-slate-600 hover:text-slate-900';

      const list = state.analytics.top_counterparties?.[state.doughnutMode] || [];
      const totalSum = list.reduce((s, i) => s + Number(i.total || 0), 0);
      if (state.partnersChart) state.partnersChart.destroy();
      state.partnersChart = new Chart(document.getElementById('chart-partners'), {
        type: 'doughnut',
        data: {
          labels: list.map(i => i.name.length > 22 ? i.name.slice(0, 20) + '…' : i.name),
          datasets: [{
            data: list.map(i => i.total),
            backgroundColor: ['#f43f5e', '#6366f1', '#10b981', '#f59e0b', '#0ea5e9', '#8b5cf6'],
            borderColor: '#ffffff',
            borderWidth: 2,
            borderRadius: 6,
            hoverOffset: 6
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '64%',
          plugins: {
            legend: {
              position: 'bottom',
              labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true, pointStyle: 'circle', padding: 10, font: { size: 11 } }
            },
            tooltip: {
              callbacks: {
                label: (ctx) => {
                  const val = Number(ctx.raw || 0);
                  const pct = totalSum > 0 ? ((val / totalSum) * 100).toFixed(1) : '0';
                  return ' ' + fmtVND(val) + ' (' + pct + '%)';
                }
              }
            }
          }
        }
      });

      renderByFundChart();
    }

    function renderQuickFundBar() {
      const bar = document.getElementById('fund-quick-bar');
      const pillsEl = document.getElementById('fund-quick-pills');
      const selectWrap = document.getElementById('fund-quick-select-wrap');
      const quickSelect = document.getElementById('fund-quick-select');
      const mainSelect = document.getElementById('filter-fund');
      if (!bar || !pillsEl || !selectWrap || !quickSelect || !mainSelect) return;

      const sources = Array.isArray(state.sources) ? state.sources : [];
      const isLockedSingle = ROLE === 'viewer' && LOCKED_SOURCE_ID && LOCKED_SOURCE_ID !== 'all' && sources.length <= 1;
      if (sources.length === 0 || isLockedSingle) {
        bar.classList.add('hidden');
        return;
      }

      bar.classList.remove('hidden');
      const currentVal = String(mainSelect.value || 'all');
      const useDropdown = sources.length >= 10;

      if (useDropdown) {
        pillsEl.classList.add('hidden');
        selectWrap.classList.remove('hidden');
        quickSelect.innerHTML = '<option value="all">Tất cả các quỹ (' + sources.length + ')</option>' +
          sources.map((s) => '<option value="' + Number(s.id) + '">' + esc(s.alias_name || s.encoded_id || ('Quỹ #' + s.id)) + '</option>').join('');
        quickSelect.value = currentVal;
        quickSelect.disabled = mainSelect.disabled;
      } else {
        selectWrap.classList.add('hidden');
        pillsEl.classList.remove('hidden');
        const activeCls = 'bg-cake-600 text-white border-cake-600 shadow-xs';
        const idleCls = 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100';
        const allBtn = '<button type="button" data-action="quick-fund" data-fund="all" class="px-2.5 py-1 rounded-full border text-xs font-semibold transition whitespace-nowrap ' + (currentVal === 'all' ? activeCls : idleCls) + '">Tất cả (' + sources.length + ')</button>';
        const fundBtns = sources.map((s) => {
          const sid = String(s.id);
          const label = s.alias_name || s.encoded_id || ('Quỹ #' + s.id);
          return '<button type="button" data-action="quick-fund" data-fund="' + esc(sid) + '" class="px-2.5 py-1 rounded-full border text-xs font-semibold transition whitespace-nowrap ' + (currentVal === sid ? activeCls : idleCls) + '">' + esc(label) + '</button>';
        }).join('');
        pillsEl.innerHTML = allBtn + fundBtns;
      }
    }

    function selectQuickFund(fundVal) {
      const mainSelect = document.getElementById('filter-fund');
      if (!mainSelect || mainSelect.disabled) return;
      const nextVal = String(fundVal || 'all');
      if (mainSelect.value === nextVal && nextVal !== 'all') {
        // Click lại vào quỹ đang chọn -> quay về Tất cả
        mainSelect.value = 'all';
      } else {
        mainSelect.value = nextVal;
      }
      mainSelect.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function renderByFundChart() {
      const card = document.getElementById('chart-by-fund-card');
      const canvas = document.getElementById('chart-by-fund');
      if (!card || !canvas) return;

      const sources = Array.isArray(state.sources) ? state.sources : [];
      if (!sources.length) {
        card.classList.add('hidden');
        return;
      }
      card.classList.remove('hidden');

      const flowBtn = document.getElementById('fund-chart-mode-flow');
      const balBtn = document.getElementById('fund-chart-mode-balance');
      const isFlow = state.fundChartMode !== 'balance';
      if (flowBtn && balBtn) {
        flowBtn.className = isFlow ? 'px-2.5 py-1 rounded-md bg-white text-slate-900 shadow-xs font-semibold' : 'px-2.5 py-1 rounded-md text-slate-600 hover:text-slate-900';
        balBtn.className = !isFlow ? 'px-2.5 py-1 rounded-md bg-white text-slate-900 shadow-xs font-semibold' : 'px-2.5 py-1 rounded-md text-slate-600 hover:text-slate-900';
      }

      const bySourceMap = new Map();
      const apiList = Array.isArray(state.analytics?.by_source) ? state.analytics.by_source : [];
      for (const item of apiList) {
        bySourceMap.set(Number(item.source_id), item);
      }

      const selectedFund = String(document.getElementById('filter-fund')?.value || 'all');
      const rows = sources
        .filter((s) => selectedFund === 'all' || String(s.id) === selectedFund)
        .map((s) => {
          const agg = bySourceMap.get(Number(s.id)) || {};
          return {
            source_id: Number(s.id),
            name: s.alias_name || s.encoded_id || ('Quỹ #' + s.id),
            balance: Number(agg.balance !== undefined ? agg.balance : (s.balance || 0)),
            income: Number(agg.income || 0),
            expense: Number(agg.expense || 0),
          };
        });

      const labels = rows.map((r) => r.name.length > 18 ? r.name.slice(0, 16) + '…' : r.name);
      const datasets = isFlow
        ? [
            { label: 'Thu', data: rows.map((r) => r.income), backgroundColor: '#10b981', borderRadius: 4 },
            { label: 'Chi', data: rows.map((r) => r.expense), backgroundColor: '#f43f5e', borderRadius: 4 },
          ]
        : [
            { label: 'Số dư', data: rows.map((r) => r.balance), backgroundColor: '#6366f1', borderRadius: 4 },
          ];

      if (state.fundChart) state.fundChart.destroy();
      state.fundChart = new Chart(canvas, {
        type: 'bar',
        data: { labels, datasets },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          onClick: (_evt, elements) => {
            if (!elements || !elements.length) return;
            const idx = elements[0].index;
            if (rows[idx]) selectQuickFund(String(rows[idx].source_id));
          },
          plugins: {
            tooltip: {
              callbacks: {
                label: (ctx) => ' ' + (ctx.dataset.label || '') + ': ' + fmtVND(Number(ctx.raw || 0)),
              },
            },
          },
        },
      });
    }

    function renderTxRowHtml(tx) {
      const isInc = tx.tx_type === 'income';
      const checked = state.selectedTxIds.has(Number(tx.id)) ? 'checked' : '';
      const selectCell = ROLE === 'viewer'
        ? ''
        : '<td class="px-3 py-3 text-center"><input type="checkbox" class="tx-select-cb w-4 h-4 rounded border-slate-300 text-cake-600" value="' + Number(tx.id) + '" ' + checked + ' data-change-action="tx-select" data-id="' + Number(tx.id) + '" /></td>';
      const noteHtml = tx.note
        ? '<div class="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[11px]">📝 ' + esc(tx.note) + '</div>'
        : '';
      const actionCell = ROLE === 'viewer'
        ? ''
        : '<td class="px-4 py-3 text-right whitespace-nowrap space-x-1"><button data-action="tx-resend" data-id="' + Number(tx.id) + '" class="px-2 py-1 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-xs font-medium text-amber-800">Gửi</button><button data-action="tx-edit" data-id="' + Number(tx.id) + '" class="px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-medium text-slate-700">Sửa</button></td>';
      return \`
        <tr class="hover:bg-slate-50">
          \${selectCell}
          <td class="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">\${esc(tx.tx_time_str)}</td>
          <td class="px-4 py-3 text-xs font-medium">\${esc(tx.source_name || tx.source_id)}</td>
          <td class="px-4 py-3 whitespace-nowrap"><span class="inline-block px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap \${isInc ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}">\${isInc ? 'Thu' : 'Chi'}</span></td>
          <td class="px-4 py-3 font-medium text-slate-800">\${esc(tx.description || tx.title)}</td>
          <td class="px-4 py-3 text-xs text-slate-500"><div>\${esc(tx.detail)}</div>\${noteHtml}</td>
          <td class="px-4 py-3 text-right font-bold tabular-nums \${isInc ? 'text-emerald-600' : 'text-rose-600'}">\${isInc ? '+' : ''}\${fmtVND(tx.amount)}</td>
          \${actionCell}
        </tr>
      \`;
    }

    function renderTxMobileCardHtml(tx) {
      const isInc = tx.tx_type === 'income';
      const checked = state.selectedTxIds.has(Number(tx.id)) ? 'checked' : '';
      const mobCb = ROLE === 'viewer'
        ? ''
        : '<input type="checkbox" class="tx-select-cb w-4 h-4 rounded border-slate-300 text-cake-600 shrink-0" value="' + Number(tx.id) + '" ' + checked + ' data-change-action="tx-select" data-id="' + Number(tx.id) + '" />';
      const mobActions = ROLE === 'viewer'
        ? ''
        : '<div class="flex items-center gap-1 shrink-0"><button data-action="tx-resend" data-id="' + Number(tx.id) + '" class="px-2 py-0.5 rounded-md border border-amber-200 bg-amber-50 text-[11px] font-medium text-amber-800">Gửi</button><button data-action="tx-edit" data-id="' + Number(tx.id) + '" class="px-2 py-0.5 rounded-md border border-slate-200 bg-white text-[11px] font-medium text-slate-700">Sửa</button></div>';
      const detailText = String(tx.detail || '').trim();
      const noteHtml = tx.note
        ? '<div class="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[11px]">📝 ' + esc(tx.note) + '</div>'
        : '';
      const subDetail = (detailText || noteHtml)
        ? '<div class="text-[11px] text-slate-500 leading-snug break-words">' + (detailText ? '<div>' + esc(detailText) + '</div>' : '') + noteHtml + '</div>'
        : '';
      return \`
        <div class="p-3 space-y-1.5 hover:bg-slate-50">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 min-w-0 flex-1">
              \${mobCb}
              <span class="inline-block px-1.5 py-0.5 rounded-full text-[10px] font-semibold shrink-0 \${isInc ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}">\${isInc ? 'Thu' : 'Chi'}</span>
              <span class="text-xs font-semibold text-slate-900 truncate">\${esc(tx.description || tx.title || 'Giao dịch')}</span>
            </div>
            <span class="text-xs font-bold tabular-nums shrink-0 \${isInc ? 'text-emerald-600' : 'text-rose-600'}">\${isInc ? '+' : ''}\${fmtVND(tx.amount)}</span>
          </div>
          <div class="flex items-center justify-between gap-2 text-[11px] text-slate-500">
            <span class="truncate">\${esc(tx.tx_time_str)} • <span class="font-medium text-slate-700">\${esc(tx.source_name || tx.source_id)}</span></span>
            \${mobActions}
          </div>
          \${subDetail}
        </div>
      \`;
    }

    function updateTxScrollFooter(currentPage) {
      const total = Number(state.txTotal || 0);
      const shown = state.transactions.length;
      const hasMore = currentPage < state.totalPages;
      const infoEl = document.getElementById('tx-page-info');
      if (infoEl) infoEl.textContent = 'Đang hiển thị ' + shown + ' / ' + total + ' giao dịch';
      const prevBtn = document.getElementById('btn-prev-page');
      const nextBtn = document.getElementById('btn-next-page');
      if (prevBtn) prevBtn.disabled = currentPage <= 1;
      if (nextBtn) nextBtn.disabled = !hasMore;
      const loadMoreBtn = document.getElementById('btn-load-more-tx');
      if (loadMoreBtn) {
        loadMoreBtn.classList.toggle('hidden', !hasMore);
        loadMoreBtn.disabled = !!state.txLoadingMore;
        loadMoreBtn.textContent = state.txLoadingMore ? 'Đang tải thêm...' : 'Tải thêm giao dịch';
      }
      const allLoadedEl = document.getElementById('tx-all-loaded');
      if (allLoadedEl) {
        allLoadedEl.classList.toggle('hidden', !(shown > 0 && !hasMore));
      }
    }

    function renderTable(txData, { append = false } = {}) {
      const incoming = Array.isArray(txData.items) ? txData.items : [];
      state.totalPages = txData.totalPages || 1;
      state.txTotal = Number(txData.total || 0);
      state.page = Number(txData.page || state.page || 1);

      const tbody = document.getElementById('tx-tbody');
      const mobList = document.getElementById('tx-mobile-list');

      let toAppend = incoming;
      if (append && state.transactions.length) {
        const seen = new Set(state.transactions.map((x) => Number(x.id)));
        toAppend = incoming.filter((x) => !seen.has(Number(x.id)));
        state.transactions = state.transactions.concat(toAppend);
      } else {
        state.transactions = incoming.slice();
      }

      const subEl = document.getElementById('tx-table-subtitle');
      if (subEl) subEl.textContent = state.txTotal + ' giao dịch';
      updateTxScrollFooter(state.page);

      if (!state.transactions.length) {
        tbody.innerHTML = '<tr><td colspan="' + (ROLE === 'viewer' ? '6' : '8') + '" class="px-4 py-8 text-center text-slate-400">Không có giao dịch nào</td></tr>';
        if (mobList) mobList.innerHTML = '<div class="px-4 py-8 text-center text-xs text-slate-400">Không có giao dịch nào</div>';
        return;
      }

      if (append) {
        if (toAppend.length) {
          tbody.insertAdjacentHTML('beforeend', toAppend.map(renderTxRowHtml).join(''));
          if (mobList) mobList.insertAdjacentHTML('beforeend', toAppend.map(renderTxMobileCardHtml).join(''));
        }
      } else {
        tbody.innerHTML = state.transactions.map(renderTxRowHtml).join('');
        if (mobList) mobList.innerHTML = state.transactions.map(renderTxMobileCardHtml).join('');
      }
    }

    async function loadMoreTransactions() {
      if (state.txLoadingMore || !TOKEN) return;
      if (state.page >= state.totalPages) return;
      state.txLoadingMore = true;
      updateTxScrollFooter(state.page);
      try {
        const nextPage = state.page + 1;
        const p = getFilterParams();
        const qs = p.toString();
        const txData = await api('/api/transactions?' + qs + '&page=' + nextPage + '&limit=' + state.pageSize);
        renderTable(txData, { append: true });
      } catch (err) {
        toast('Không tải thêm được giao dịch: ' + err.message, true);
      } finally {
        state.txLoadingMore = false;
        updateTxScrollFooter(state.page);
      }
    }

    window.backfillAll = (id) => {
      const src = state.sources.find((s) => Number(s.id) === Number(id));
      const label = src ? (src.alias_name || ('Quỹ #' + id)) : ('Quỹ #' + id);
      enqueueJob({
        title: 'Tải lịch sử: ' + label,
        sourceId: Number(id),
        total: 30,
        detail: 'Đang tải trang lịch sử từ Cake...',
        openDrawer: true,
        runner: async (job) => {
          let totalInserted = 0;
          let rounds = 0;
          while (rounds < 30 && !job.aborted) {
            rounds++;
            job.done = rounds;
            job.detail = 'Vòng ' + rounds + ' • +' + totalInserted + ' giao dịch mới';
            renderJobDock();
            const res = await api('/api/sources/' + id + '/backfill', {
              method: 'POST',
              timeoutMs: 60000,
              signal: job.controller.signal,
            });
            const added = Number(res.insertedCount || 0);
            totalInserted += added;
            job.okCount = totalInserted;
            job.items.push({ label: 'Vòng #' + rounds, status: added > 0 ? 'ok' : 'skip', detail: added > 0 ? ('+' + added + ' giao dịch mới') : 'Không có giao dịch mới' });
            if (!res.hasMore) {
              job.total = rounds;
              job.done = rounds;
              job.detail = 'Xong 100% lịch sử (+' + totalInserted + ' giao dịch mới)';
              toast('Đã tải xong lịch sử "' + label + '" (+' + totalInserted + ' giao dịch mới)!');
              return;
            }
          }
          if (job.aborted) {
            job.detail = 'Đã dừng ở vòng ' + rounds + ' (+' + totalInserted + ' giao dịch mới)';
            toast('Đã dừng tải lịch sử "' + label + '".');
          } else {
            job.detail = 'Hoàn tất 30 vòng (+' + totalInserted + ' giao dịch mới)';
            toast('Đã tải 30 vòng lịch sử "' + label + '" (+' + totalInserted + ' giao dịch mới).');
          }
        },
        onFinish: async () => {
          await Promise.all([loadSources(), loadDashboard()]);
        },
      });
    };

    const BROWSER_SYNC_CURSOR_OFFSET_0 = 'eyJtYW1idSI6eyIwIjp7ImxpbWl0IjoxNSwib2Zmc2V0IjowLCJ0b3RhbF9pdGVtIjowfX19';
    const BROWSER_SYNC_COOLDOWN_MS = 2 * 60 * 1000;
    const browserSyncInFlight = new Set();

    function extractEncodedIdClient(src) {
      if (src?.encoded_id && /^[A-Za-z0-9_-]{8,128}$/.test(String(src.encoded_id).trim())) {
        return String(src.encoded_id).trim();
      }
      const rawUrl = String(src?.source_url || '').trim();
      if (!rawUrl) return '';
      try {
        const u = new URL(rawUrl);
        if (u.protocol !== 'https:' || u.hostname.toLowerCase() !== 'statement.cake.vn') return '';
        const eid = (u.searchParams.get('encoded_id') || '').trim();
        return /^[A-Za-z0-9_-]{8,128}$/.test(eid) ? eid : '';
      } catch {
        return '';
      }
    }

    async function scanSourceViaBrowser(src, { force = false, signal = null } = {}) {
      if (ROLE === 'viewer' || !src || !src.id) {
        throw new Error('Chỉ chủ quỹ hoặc Admin mới được quét bằng trình duyệt.');
      }
      const sid = Number(src.id);
      const encodedId = extractEncodedIdClient(src);
      if (!encodedId) {
        throw new Error('Quỹ thiếu encoded_id hợp lệ để quét từ trình duyệt.');
      }
      if (browserSyncInFlight.has(sid)) {
        return null;
      }
      const cdKey = 'cake_browser_sync_' + sid;
      if (!force) {
        try {
          const lastAt = Number(sessionStorage.getItem(cdKey) || 0);
          if (lastAt && Date.now() - lastAt < BROWSER_SYNC_COOLDOWN_MS) {
            return null;
          }
        } catch {}
      }

      browserSyncInFlight.add(sid);
      try {
        const gwUrl =
          'https://gw.cake.vn/public/user-group-account/statement?encoded_id=' +
          encodeURIComponent(encodedId) +
          '&next_page=' +
          encodeURIComponent(BROWSER_SYNC_CURSOR_OFFSET_0);

        const gwRes = await fetch(gwUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          credentials: 'omit',
          signal: signal || AbortSignal.timeout(15000),
        });
        if (!gwRes.ok) {
          throw new Error('Trình duyệt gọi gw.cake.vn thất bại (HTTP ' + gwRes.status + ').');
        }
        const json = await gwRes.json();
        const data = json?.data ?? json;
        if (!data || !Array.isArray(data.transactions)) {
          throw new Error('Dữ liệu từ gw.cake.vn không đúng cấu trúc.');
        }

        try { sessionStorage.setItem(cdKey, String(Date.now())); } catch {}

        const syncRes = await api('/api/sources/' + sid + '/sync-browser', {
          method: 'POST',
          timeoutMs: 30000,
          signal: signal || undefined,
          body: JSON.stringify({
            group_info: data.group_info || null,
            transactions: data.transactions.slice(0, 100),
            next_page: data.next_page || null,
          }),
        });
        return syncRes;
      } finally {
        browserSyncInFlight.delete(sid);
      }
    }

    function maybeAutoBrowserScan(src) {
      if (ROLE === 'viewer' || !src) return;
      const isFailing = Boolean(src.last_error) || Number(src.consecutive_errors || 0) > 0;
      if (!isFailing) return;
      const label = src.alias_name || ('Quỹ #' + src.id);
      scanSourceViaBrowser(src, { force: false })
        .then(async (res) => {
          if (!res) return;
          const cnt = Number(res.insertedCount || 0);
          toast('Đã tự quét quỹ "' + label + '" bằng trình duyệt' + (cnt > 0 ? ' (+' + cnt + ' GD mới).' : ' (không có GD mới).'));
          await Promise.all([loadSources(), loadDashboard()]);
        })
        .catch(() => {
          // im lặng ở chế độ tự động nền; user vẫn có thể bấm nút "Quét bằng trình duyệt"
        });
    }

    window.scanOneViaBrowser = (id) => {
      const src = state.sources.find((s) => Number(s.id) === Number(id));
      if (!src) return;
      const label = src.alias_name || ('Quỹ #' + id);
      enqueueJob({
        title: 'Quét trình duyệt: ' + label,
        sourceId: Number(id),
        total: 1,
        detail: 'Đang lấy sao kê từ gw.cake.vn bằng trình duyệt...',
        runner: async (job) => {
          const res = await scanSourceViaBrowser(src, { force: true, signal: job.controller.signal });
          job.done = 1;
          job.okCount = 1;
          const cnt = Number(res?.insertedCount || 0);
          job.items.push({ label: label, status: cnt > 0 ? 'ok' : 'skip', detail: cnt > 0 ? ('[Browser] +' + cnt + ' giao dịch mới') : '[Browser] Không có giao dịch mới' });
          job.detail = 'Đồng bộ trình duyệt: +' + cnt + ' GD mới';
          toast('Quét trình duyệt xong "' + label + '"! Phát hiện ' + cnt + ' giao dịch mới.');
        },
        onFinish: async () => {
          await Promise.all([loadSources(), loadDashboard()]);
        },
      });
    };

    window.scanOne = (id) => {
      const src = state.sources.find((s) => Number(s.id) === Number(id));
      const label = src ? (src.alias_name || ('Quỹ #' + id)) : ('Quỹ #' + id);
      enqueueJob({
        title: 'Quét quỹ: ' + label,
        sourceId: Number(id),
        total: 1,
        detail: 'Đang lấy sao kê mới nhất...',
        runner: async (job) => {
          let res;
          try {
            res = await api('/api/sources/' + id + '/scan', {
              method: 'POST',
              timeoutMs: 45000,
              signal: job.controller.signal,
            });
          } catch (serverErr) {
            if (ROLE !== 'viewer' && src) {
              job.detail = 'Server lỗi, đang tự quét bằng trình duyệt...';
              const br = await scanSourceViaBrowser(src, { force: true, signal: job.controller.signal });
              job.done = 1;
              job.okCount = 1;
              const cnt = Number(br?.insertedCount || 0);
              job.items.push({ label: label, status: cnt > 0 ? 'ok' : 'skip', detail: '[Browser fallback] ' + (cnt > 0 ? ('+' + cnt + ' GD mới') : 'Không có GD mới') });
              job.detail = 'Quét trình duyệt: +' + cnt + ' GD mới';
              toast('Server lỗi → đã tự quét "' + label + '" bằng trình duyệt (+' + cnt + ' GD mới).');
              return;
            }
            throw serverErr;
          }

          if (res && res.ok === false) {
            if (ROLE !== 'viewer' && src) {
              job.detail = 'Server bị chặn/lỗi, đang tự quét bằng trình duyệt...';
              const br = await scanSourceViaBrowser(src, { force: true, signal: job.controller.signal });
              job.done = 1;
              job.okCount = 1;
              const cnt = Number(br?.insertedCount || 0);
              job.items.push({ label: label, status: cnt > 0 ? 'ok' : 'skip', detail: '[Browser fallback] ' + (cnt > 0 ? ('+' + cnt + ' GD mới') : 'Không có GD mới') });
              job.detail = 'Quét trình duyệt: +' + cnt + ' GD mới';
              toast('Server lỗi → đã tự quét "' + label + '" bằng trình duyệt (+' + cnt + ' GD mới).');
              return;
            }
            throw new Error(res.error || 'Quét thất bại');
          }

          job.done = 1;
          job.okCount = 1;
          const cnt = Number(res.insertedCount || 0);
          job.items.push({ label: label, status: cnt > 0 ? 'ok' : 'skip', detail: cnt > 0 ? ('+' + cnt + ' giao dịch mới') : 'Không có giao dịch mới' });
          job.detail = 'Phát hiện ' + cnt + ' giao dịch mới';
          toast('Quét xong "' + label + '"! Phát hiện ' + cnt + ' giao dịch mới.');
        },
        onFinish: async () => {
          await Promise.all([loadSources(), loadDashboard()]);
        },
      });
    };

    window.toggleSource = async (id, active) => {
      try {
        await api('/api/sources/' + id, { method: 'PATCH', body: JSON.stringify({ is_active: Boolean(active) }) });
        await loadSources();
      } catch (e) { toast(e.message, true); }
    };

    window.toggleNotify = async (id, enabled) => {
      try {
        await api('/api/sources/' + id, { method: 'PATCH', body: JSON.stringify({ notify_enabled: Boolean(enabled) }) });
        toast(enabled ? 'Đã bật gửi tin nhắn giao dịch mới.' : 'Đã tắt gửi tin nhắn giao dịch mới.');
        await loadSources();
      } catch (e) { toast(e.message, true); }
    };

    window.deleteSource = async (id) => {
      if (!confirm('Xóa quỹ này và toàn bộ lịch sử giao dịch đã lưu?')) return;
      try {
        await api('/api/sources/' + id, { method: 'DELETE' });
        toast('Đã xóa quỹ.');
        await Promise.all([loadSources(), loadDashboard()]);
      } catch (e) { toast(e.message, true); }
    };

    document.getElementById('btn-fill-hint').addEventListener('click', () => {
      document.getElementById('login-password').value = INITIAL_CONTEXT.autoPasswordHint || '';
    });

    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-login');
      const errBox = document.getElementById('login-error-box');
      errBox.classList.add('hidden');
      btn.disabled = true;
      btn.textContent = 'Đang đăng nhập...';
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: document.getElementById('login-password').value }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Đăng nhập thất bại');
        TOKEN = data.token;
        ROLE = data.role || 'admin';
        AUTH_METHOD = data.auth_method || 'password';
        CHAT_TITLE = data.chat_title || 'Quản trị viên (Admin)';
        CHAT_TYPE = data.chat_type || 'admin';
        sessionStorage.setItem('cake_token', TOKEN);
        sessionStorage.setItem('cake_role', ROLE);
        sessionStorage.setItem('cake_auth_method', AUTH_METHOD);
        sessionStorage.setItem('cake_title', CHAT_TITLE);
        sessionStorage.setItem('cake_chat_type', CHAT_TYPE);
        document.getElementById('login-password').value = '';
        enterApp();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Đăng nhập Admin';
      }
    });

    function detectBrowserDeviceLabel() {
      const ua = navigator.userAgent || '';
      let b = 'Trình duyệt';
      if (/Edg\\//i.test(ua)) b = 'Edge';
      else if (/OPR\\//i.test(ua)) b = 'Opera';
      else if (/SamsungBrowser/i.test(ua)) b = 'Samsung Internet';
      else if (/Firefox\\//i.test(ua)) b = 'Firefox';
      else if (/CriOS\\//i.test(ua) || /Chrome\\//i.test(ua)) b = 'Chrome';
      else if (/Safari\\//i.test(ua)) b = 'Safari';
      let os = '';
      if (/Android/i.test(ua)) os = 'Android';
      else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
      else if (/Windows/i.test(ua)) os = 'Windows';
      else if (/Macintosh|Mac OS X/i.test(ua)) os = 'macOS';
      else if (/Linux/i.test(ua)) os = 'Linux';
      return os ? (b + ' · ' + os) : b;
    }

    function b64urlToUint8(b64) {
      const norm = String(b64 || '').replace(/-/g, '+').replace(/_/g, '/');
      const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
      const bin = atob(norm + pad);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return arr;
    }

    function uint8ToB64url(buf) {
      const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
    }

    function fmtShortDateTime(sec) {
      if (!sec) return 'Chưa rõ';
      const d = new Date(Number(sec) * 1000);
      const p2 = (n) => String(n).padStart(2, '0');
      return p2(d.getHours()) + ':' + p2(d.getMinutes()) + ' ' + p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '/' + String(d.getFullYear()).slice(-2);
    }

    document.getElementById('btn-passkey-login').addEventListener('click', async () => {
      const btn = document.getElementById('btn-passkey-login');
      const errBox = document.getElementById('login-error-box');
      errBox.classList.add('hidden');
      if (!window.PublicKeyCredential) {
        errBox.textContent = 'Trình duyệt này không hỗ trợ Passkey (WebAuthn).';
        errBox.classList.remove('hidden');
        return;
      }
      btn.disabled = true;
      try {
        const optRes = await fetch('/api/auth/passkey/login/options', { method: 'POST' });
        const opts = await optRes.json();
        if (!optRes.ok) throw new Error(opts.error || 'Không lấy được phiên Passkey');

        const publicKey = {
          challenge: b64urlToUint8(opts.challenge),
          timeout: opts.timeout || 60000,
          rpId: opts.rpId,
          userVerification: opts.userVerification || 'preferred',
          allowCredentials: (opts.allowCredentials || []).map(c => ({
            type: 'public-key',
            id: b64urlToUint8(c.id),
            ...(c.transports ? { transports: c.transports } : {}),
          })),
        };
        const cred = await navigator.credentials.get({ publicKey });
        if (!cred) throw new Error('Đã hủy xác thực Passkey.');

        const verRes = await fetch('/api/auth/passkey/login/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: cred.id,
            challenge: opts.challenge,
            response: {
              clientDataJSON: uint8ToB64url(cred.response.clientDataJSON),
              authenticatorData: uint8ToB64url(cred.response.authenticatorData),
              signature: uint8ToB64url(cred.response.signature),
              userHandle: cred.response.userHandle ? uint8ToB64url(cred.response.userHandle) : null,
            },
          }),
        });
        const data = await verRes.json();
        if (!verRes.ok) throw new Error(data.error || 'Đăng nhập bằng Passkey thất bại.');
        TOKEN = data.token;
        ROLE = data.role || 'admin';
        AUTH_METHOD = data.auth_method || 'passkey';
        CHAT_TITLE = data.chat_title || 'Quản trị viên (Admin)';
        CHAT_TYPE = data.chat_type || 'admin';
        sessionStorage.setItem('cake_token', TOKEN);
        sessionStorage.setItem('cake_role', ROLE);
        sessionStorage.setItem('cake_auth_method', AUTH_METHOD);
        sessionStorage.setItem('cake_title', CHAT_TITLE);
        sessionStorage.setItem('cake_chat_type', CHAT_TYPE);
        enterApp();
      } catch (err) {
        if (err && err.name === 'NotAllowedError') {
          errBox.textContent = 'Bạn đã hủy hoặc hết thời gian xác thực Passkey.';
        } else {
          errBox.textContent = err?.message || 'Đăng nhập Passkey thất bại.';
        }
        errBox.classList.remove('hidden');
      } finally {
        btn.disabled = false;
      }
    });

    async function loadAdminPasskeys() {
      const listEl = document.getElementById('admin-passkeys-list');
      const cntEl = document.getElementById('admin-passkeys-count');
      if (!listEl || ROLE !== 'admin') return;
      try {
        const res = await api('/api/admin/passkeys');
        const items = res.items || [];
        if (cntEl) cntEl.textContent = String(items.length);
        if (!items.length) {
          listEl.innerHTML = '<p class="text-xs text-slate-400">Chưa có Passkey nào. Bấm "+ Thêm passkey" để đăng ký cho thiết bị này.</p>';
          return;
        }
        listEl.innerHTML = items.map(pk => \`
          <div class="rounded-xl border border-slate-200 bg-slate-50/70 p-3 flex items-center justify-between gap-3">
            <div class="flex items-start gap-2.5 min-w-0">
              <div class="w-8 h-8 rounded-lg bg-white border border-slate-200 text-slate-700 flex items-center justify-center shrink-0 mt-0.5">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M12 11c0 3.517-1.009 6.799-2.753 9.571m-3.44-2.04l.054-.09A13.916 13.916 0 008 11a4 4 0 118 0c0 1.017-.07 2.019-.203 3m-2.118 6.844A21.88 21.88 0 0015.171 17m3.839 1.132c.645-2.266.99-4.659.99-7.132A8 8 0 008 4.07M3 15.364c.64-1.319 1-2.8 1-4.364 0-1.457.39-2.823 1.07-4" />
                </svg>
              </div>
              <div class="min-w-0">
                <div class="text-xs font-bold text-slate-900 truncate">\${esc(pk.name)}</div>
                <div class="text-[11px] text-slate-500 mt-0.5">\${esc(pk.rp_id)} · Thêm lúc \${fmtShortDateTime(pk.created_at)}</div>
                <div class="text-[11px] text-slate-400">Dùng gần nhất \${fmtShortDateTime(pk.last_used_at)}</div>
              </div>
            </div>
            <button type="button" data-action="delete-passkey" data-id="\${esc(encodeURIComponent(pk.id))}" class="shrink-0 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 text-xs font-medium">
              Xoá
            </button>
          </div>
        \`).join('');
      } catch (err) {
        listEl.innerHTML = '<p class="text-xs text-rose-600">' + esc(err.message) + '</p>';
      }
    }

    window.deleteAdminPasskeyItem = async (encodedId) => {
      if (!confirm('Xoá Passkey này khỏi tài khoản quản trị?')) return;
      try {
        await api('/api/admin/passkeys/' + encodedId, { method: 'DELETE' });
        delete INITIAL_CONTEXT.passkeyAvailable;
        toast('Đã xoá Passkey.');
        await loadAdminPasskeys();
      } catch (err) { toast(err.message, true); }
    };

    document.getElementById('btn-add-passkey').addEventListener('click', async () => {
      if (!window.PublicKeyCredential) {
        toast('Trình duyệt này không hỗ trợ Passkey (WebAuthn).', true);
        return;
      }
      const btn = document.getElementById('btn-add-passkey');
      const nameInput = document.getElementById('passkey-name-input');
      const passkeyName = (nameInput.value || '').trim() || detectBrowserDeviceLabel();
      btn.disabled = true;
      btn.textContent = 'Đang xác thực...';
      try {
        const opts = await api('/api/admin/passkeys/register/options', { method: 'POST' });
        const publicKey = {
          challenge: b64urlToUint8(opts.challenge),
          rp: opts.rp,
          user: {
            id: b64urlToUint8(opts.user.id),
            name: opts.user.name,
            displayName: opts.user.displayName,
          },
          pubKeyCredParams: opts.pubKeyCredParams,
          timeout: opts.timeout || 60000,
          attestation: opts.attestation || 'none',
          authenticatorSelection: opts.authenticatorSelection,
          excludeCredentials: (opts.excludeCredentials || []).map(c => ({
            type: 'public-key',
            id: b64urlToUint8(c.id),
          })),
        };
        const cred = await navigator.credentials.create({ publicKey });
        if (!cred) throw new Error('Đã hủy tạo Passkey.');
        const transports = typeof cred.response.getTransports === 'function' ? cred.response.getTransports() : null;
        await api('/api/admin/passkeys/register/verify', {
          method: 'POST',
          body: JSON.stringify({
            name: passkeyName,
            challenge: opts.challenge,
            transports,
            response: {
              clientDataJSON: uint8ToB64url(cred.response.clientDataJSON),
              attestationObject: uint8ToB64url(cred.response.attestationObject),
            },
          }),
        });
        INITIAL_CONTEXT.passkeyAvailable = true;
        toast('Đã thêm Passkey "' + passkeyName + '" thành công!');
        await loadAdminPasskeys();
      } catch (err) {
        if (err && err.name === 'NotAllowedError') {
          toast('Đã hủy thao tác đăng ký Passkey.', true);
        } else {
          toast(err?.message || 'Không thể thêm Passkey.', true);
        }
      } finally {
        btn.disabled = false;
        btn.textContent = '+ Thêm passkey';
      }
    });

    async function loadAdminSessions() {
      const tbody = document.getElementById('admin-sessions-tbody');
      const cntEl = document.getElementById('admin-sessions-count');
      if (!tbody || ROLE !== 'admin') return;
      try {
        const res = await api('/api/admin/sessions');
        const items = res.items || [];
        if (Number.isFinite(Number(res.session_idle_timeout_minutes))) {
          state.sessionIdleTimeoutMinutes = Math.max(0, Math.round(Number(res.session_idle_timeout_minutes)));
          resetIdleTimer();
        }
        if (cntEl) cntEl.textContent = String(items.length);
        if (!items.length) {
          tbody.innerHTML = '<tr><td colspan="6" class="px-3 py-4 text-center text-slate-400">Không có phiên hoạt động.</td></tr>';
          return;
        }
        const methodBadge = (m) => {
          if (m === 'passkey') return '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">Passkey</span>';
          if (m === 'tele_admin') return '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">Tele Admin</span>';
          if (m === 'token') return '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 text-sky-700 border border-sky-200">Token</span>';
          return '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">Mật khẩu</span>';
        };
        const roleBadge = (r) => {
          if (r === 'admin') return '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">Admin</span>';
          return '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">User</span>';
        };
        tbody.innerHTML = items.map(s => \`
          <tr>
            <td class="px-3 py-2.5 whitespace-nowrap">
              <div class="flex items-center gap-1.5">
                \${roleBadge(s.role)}
                <span class="font-semibold text-slate-900">\${esc(s.display_name || (s.role === 'admin' ? 'Admin' : ('Chat #' + (s.chat_id || ''))))}</span>
              </div>
              \${s.chat_id ? '<div class="font-mono text-[10px] text-slate-400 mt-0.5">' + esc(s.chat_id) + '</div>' : ''}
            </td>
            <td class="px-3 py-2.5 whitespace-nowrap">
              <div class="font-semibold text-slate-900">\${esc(s.device_label || 'Trình duyệt web')}</div>
              \${s.is_current ? '<span class="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">Thiết bị này</span>' : ''}
            </td>
            <td class="px-3 py-2.5 whitespace-nowrap">\${methodBadge(s.auth_method)}</td>
            <td class="px-3 py-2.5 whitespace-nowrap font-mono text-[11px] text-slate-600">\${esc(s.ip_address || 'Không rõ')}</td>
            <td class="px-3 py-2.5 whitespace-nowrap text-slate-500">\${fmtShortDateTime(s.last_activity_at)}</td>
            <td class="px-3 py-2.5 whitespace-nowrap text-right">
              \${s.is_current
                ? '<span class="text-[11px] text-slate-400">Hiện tại</span>'
                : \`<button type="button" data-action="revoke-session" data-id="\${esc(encodeURIComponent(s.jti))}" class="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-[11px] font-semibold">Thu hồi</button>\`}
            </td>
          </tr>
        \`).join('');
      } catch (err) {
        tbody.innerHTML = '<tr><td colspan="6" class="px-3 py-4 text-center text-rose-600">' + esc(err.message) + '</td></tr>';
      }
    }

    window.revokeAdminSessionItem = async (encodedJti) => {
      if (!confirm('Thu hồi và đăng xuất thiết bị này?')) return;
      try {
        await api('/api/admin/sessions/' + encodedJti, { method: 'DELETE' });
        toast('Đã thu hồi phiên đăng nhập.');
        await loadAdminSessions();
      } catch (err) { toast(err.message, true); }
    };

    document.getElementById('btn-refresh-sessions').addEventListener('click', () => {
      loadAdminSessions().then(() => toast('Đã làm mới danh sách thiết bị.')).catch(() => {});
    });

    document.getElementById('btn-revoke-other-sessions').addEventListener('click', async () => {
      if (!confirm('Đăng xuất toàn bộ các thiết bị quản trị khác?')) return;
      try {
        await api('/api/admin/sessions/revoke-others', { method: 'POST' });
        toast('Đã đăng xuất mọi thiết bị khác.');
        await loadAdminSessions();
      } catch (err) { toast(err.message, true); }
    });

    function syncSessionTimeoutForm(minutes) {
      const m = Number.isFinite(Number(minutes)) ? Math.max(0, Math.round(Number(minutes))) : 5;
      const presetEl = document.getElementById('setting-session-timeout-preset');
      const customWrap = document.getElementById('setting-session-timeout-custom-wrap');
      const minInput = document.getElementById('setting-session-timeout-minutes');
      if (minInput) minInput.value = String(m);
      if (!presetEl) return;
      const known = Array.from(presetEl.options).map((o) => o.value).filter((v) => v !== 'custom');
      if (known.includes(String(m))) {
        presetEl.value = String(m);
        if (customWrap) customWrap.classList.add('hidden');
      } else {
        presetEl.value = 'custom';
        if (customWrap) customWrap.classList.remove('hidden');
      }
    }

    async function loadSessionPolicy() {
      if (ROLE !== 'admin') return;
      try {
        const res = await api('/api/admin/session-policy');
        const m = Number.isFinite(Number(res.session_idle_timeout_minutes))
          ? Math.max(0, Math.round(Number(res.session_idle_timeout_minutes)))
          : 5;
        state.sessionIdleTimeoutMinutes = m;
        syncSessionTimeoutForm(m);
        resetIdleTimer();
      } catch (err) {
        toast('Không tải được cấu hình thời gian phiên: ' + err.message, true);
      }
    }

    const sessionTimeoutPresetEl = document.getElementById('setting-session-timeout-preset');
    if (sessionTimeoutPresetEl) {
      sessionTimeoutPresetEl.addEventListener('change', () => {
        const val = sessionTimeoutPresetEl.value;
        const customWrap = document.getElementById('setting-session-timeout-custom-wrap');
        const minInput = document.getElementById('setting-session-timeout-minutes');
        if (val === 'custom') {
          if (customWrap) customWrap.classList.remove('hidden');
        } else {
          if (customWrap) customWrap.classList.add('hidden');
          if (minInput) minInput.value = String(val);
        }
      });
    }

    const sessionPolicyForm = document.getElementById('session-policy-form');
    if (sessionPolicyForm) {
      sessionPolicyForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btn-save-session-policy');
        const presetEl = document.getElementById('setting-session-timeout-preset');
        const minInput = document.getElementById('setting-session-timeout-minutes');
        const raw = presetEl && presetEl.value !== 'custom' ? presetEl.value : (minInput ? minInput.value : '5');
        const mins = Math.max(0, Math.min(10080, Math.round(Number(raw || 0))));
        if (!Number.isFinite(mins)) {
          toast('Giá trị phút không hợp lệ.', true);
          return;
        }
        if (btn) btn.disabled = true;
        try {
          const res = await api('/api/admin/session-policy', {
            method: 'POST',
            body: JSON.stringify({ session_idle_timeout_minutes: mins }),
          });
          const applied = Number.isFinite(Number(res.session_idle_timeout_minutes))
            ? Math.max(0, Math.round(Number(res.session_idle_timeout_minutes)))
            : mins;
          state.sessionIdleTimeoutMinutes = applied;
          syncSessionTimeoutForm(applied);
          resetIdleTimer();
          toast(applied === 0 ? 'Đã đặt thời gian phiên: Không giới hạn.' : ('Đã lưu thời gian phiên: ' + applied + ' phút.'));
        } catch (err) {
          toast(err.message, true);
        } finally {
          if (btn) btn.disabled = false;
        }
      });
    }

    function fmtSessionTimeoutLabel(mins) {
      const m = Number(mins);
      if (!Number.isFinite(m) || m <= 0) return 'Không giới hạn';
      if (m >= 1440 && m % 1440 === 0) return (m / 1440) + ' ngày';
      if (m >= 60 && m % 60 === 0) return (m / 60) + ' giờ';
      return m + ' phút';
    }

    async function loadMySessions() {
      const listEl = document.getElementById('my-sessions-list');
      const hintEl = document.getElementById('my-sessions-timeout-hint');
      if (!listEl || ROLE === 'viewer') return;
      listEl.innerHTML = '<div class="text-xs text-slate-400 py-2">Đang tải danh sách phiên...</div>';
      try {
        const res = await api('/api/me/sessions');
        const items = res.items || [];
        if (Number.isFinite(Number(res.session_idle_timeout_minutes))) {
          state.sessionIdleTimeoutMinutes = Math.max(0, Math.round(Number(res.session_idle_timeout_minutes)));
          resetIdleTimer();
        }
        if (hintEl) {
          hintEl.textContent = 'Hết hạn sau: ' + fmtSessionTimeoutLabel(state.sessionIdleTimeoutMinutes);
        }
        if (!items.length) {
          listEl.innerHTML = '<div class="text-xs text-slate-400 py-2">Chưa có phiên hoạt động.</div>';
          return;
        }
        const methodLabel = (m) => {
          if (m === 'passkey') return 'Passkey';
          if (m === 'tele_admin') return 'Tele Admin';
          if (m === 'token') return 'Token';
          return 'Mật khẩu';
        };
        listEl.innerHTML = items.map((s) => \`
          <div class="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5 text-xs">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="font-semibold text-slate-800 truncate">\${esc(s.device_label || 'Trình duyệt web')}</span>
                <span class="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-white border border-slate-200 text-slate-600">\${esc(methodLabel(s.auth_method))}</span>
                \${s.is_current ? '<span class="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 border border-emerald-200 text-emerald-700">Thiết bị này</span>' : ''}
              </div>
              <div class="text-[11px] text-slate-500 mt-0.5">\${esc(s.ip_address || 'Không rõ IP')} • \${fmtShortDateTime(s.last_activity_at)}</div>
            </div>
            \${s.is_current
              ? '<span class="text-[11px] text-slate-400 shrink-0">Hiện tại</span>'
              : \`<button type="button" data-action="revoke-my-session" data-id="\${esc(encodeURIComponent(s.jti))}" class="shrink-0 px-2.5 py-1 rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 text-[11px] font-semibold">Thu hồi</button>\`}
          </div>
        \`).join('');
      } catch (err) {
        listEl.innerHTML = '<div class="text-xs text-rose-600 py-2">' + esc(err.message) + '</div>';
      }
    }

    async function openMyAccountModal() {
      if (ROLE === 'viewer') return;
      const modal = document.getElementById('my-account-modal');
      if (!modal) return;
      modal.classList.remove('hidden');
      const form = document.getElementById('my-password-form');
      if (form) form.reset();
      const [acctRes] = await Promise.all([
        api('/api/me/account').then((acct) => ({ ok: true, acct })).catch((err) => ({ ok: false, err })),
        loadMySessions(),
      ]);
      if (acctRes.ok) {
        const acct = acctRes.acct;
        if (Number.isFinite(Number(acct.session_idle_timeout_minutes))) {
          state.sessionIdleTimeoutMinutes = Math.max(0, Math.round(Number(acct.session_idle_timeout_minutes)));
          resetIdleTimer();
        }
        const subEl = document.getElementById('my-account-subtitle');
        if (subEl) {
          const name = acct.display_name || (ROLE === 'admin' ? 'Quản trị viên' : ('Chat #' + (acct.chat_id || '')));
          subEl.textContent = name + (acct.role === 'admin' ? ' (Admin)' : ' (Người dùng)');
        }
        const needCurrent = acct.role === 'admin' ? (acct.auth_method !== 'tele_admin') : Boolean(acct.has_password);
        const curWrap = document.getElementById('my-pw-current-wrap');
        const curInput = document.getElementById('my-pw-current');
        const hintEl = document.getElementById('my-pw-hint');
        const newInput = document.getElementById('my-pw-new');
        if (curWrap) curWrap.classList.toggle('hidden', !needCurrent);
        if (curInput) curInput.required = needCurrent;
        if (newInput) newInput.minLength = acct.role === 'admin' ? 12 : 6;
        if (hintEl) {
          if (acct.role === 'admin') {
            hintEl.textContent = acct.auth_method === 'tele_admin'
              ? 'Bạn đang đăng nhập bằng Tele Admin (/config), có thể đặt mật khẩu mới (12–128 ký tự) mà không cần nhập mật khẩu cũ.'
              : 'Mật khẩu Admin yêu cầu 12–128 ký tự. Đổi mật khẩu sẽ tự đăng xuất các thiết bị khác.';
          } else if (acct.has_password) {
            hintEl.textContent = 'Nhập mật khẩu hiện tại và mật khẩu mới (6–128 ký tự). Đổi mật khẩu sẽ tự đăng xuất các thiết bị khác.';
          } else {
            hintEl.textContent = 'Bạn chưa đặt mật khẩu web. Có thể tạo mật khẩu riêng (6–128 ký tự) để đăng nhập nhanh lần sau.';
          }
        }
      } else {
        toast('Không tải được thông tin tài khoản: ' + acctRes.err.message, true);
      }
    }

    function closeMyAccountModal() {
      const modal = document.getElementById('my-account-modal');
      if (modal) modal.classList.add('hidden');
    }

    window.revokeMySessionItem = async (encodedJti) => {
      if (!confirm('Thu hồi và đăng xuất phiên thiết bị này?')) return;
      try {
        await api('/api/me/sessions/' + encodedJti, { method: 'DELETE' });
        toast('Đã thu hồi phiên đăng nhập.');
        await loadMySessions();
        if (ROLE === 'admin' && state.tabLoaded.adminSessions) {
          loadAdminSessions().catch(() => {});
        }
      } catch (err) { toast(err.message, true); }
    };

    const btnOpenAccount = document.getElementById('btn-open-account');
    if (btnOpenAccount) btnOpenAccount.addEventListener('click', openMyAccountModal);
    const btnCloseAccount = document.getElementById('btn-close-account-modal');
    if (btnCloseAccount) btnCloseAccount.addEventListener('click', closeMyAccountModal);
    const myAccountModalEl = document.getElementById('my-account-modal');
    if (myAccountModalEl) {
      myAccountModalEl.addEventListener('click', (e) => {
        if (e.target === myAccountModalEl) closeMyAccountModal();
      });
    }

    const myPwForm = document.getElementById('my-password-form');
    if (myPwForm) {
      myPwForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const curInput = document.getElementById('my-pw-current');
        const newInput = document.getElementById('my-pw-new');
        const cfmInput = document.getElementById('my-pw-confirm');
        const btn = document.getElementById('btn-my-change-password');
        const current_password = curInput ? curInput.value : '';
        const new_password = newInput ? newInput.value : '';
        const confirm_password = cfmInput ? cfmInput.value : '';
        if (new_password !== confirm_password) {
          toast('Mật khẩu xác nhận không khớp.', true);
          return;
        }
        const minLen = ROLE === 'admin' ? 12 : 6;
        if (new_password.length < minLen) {
          toast('Mật khẩu mới cần tối thiểu ' + minLen + ' ký tự.', true);
          return;
        }
        if (btn) btn.disabled = true;
        try {
          await api('/api/auth/change-password', {
            method: 'POST',
            body: JSON.stringify({ current_password, new_password }),
          });
          toast('Đã cập nhật mật khẩu và đăng xuất các thiết bị khác.');
          myPwForm.reset();
          await openMyAccountModal();
        } catch (err) {
          toast(err.message, true);
        } finally {
          if (btn) btn.disabled = false;
        }
      });
    }

    const btnMyRevokeOthers = document.getElementById('btn-my-revoke-other-sessions');
    if (btnMyRevokeOthers) {
      btnMyRevokeOthers.addEventListener('click', async () => {
        if (!confirm('Đăng xuất toàn bộ các thiết bị khác của tài khoản này?')) return;
        try {
          await api('/api/me/sessions/revoke-others', { method: 'POST' });
          toast('Đã đăng xuất các thiết bị khác.');
          await loadMySessions();
          if (ROLE === 'admin' && state.tabLoaded.adminSessions) {
            loadAdminSessions().catch(() => {});
          }
        } catch (err) { toast(err.message, true); }
      });
    }




    document.getElementById('btn-download-backup').addEventListener('click', async () => {
      const btn = document.getElementById('btn-download-backup');
      const statusEl = document.getElementById('backup-status-msg');
      const password = (document.getElementById('backup-password').value || '').trim();
      if (password.length < 8) { toast('Vui lòng nhập mật khẩu sao lưu tối thiểu 8 ký tự.', true); return; }
      btn.disabled = true;
      btn.textContent = 'Đang tạo bản sao lưu...';
      statusEl.classList.add('hidden');
      try {
        const res = await api('/api/admin/backup', {
          method: 'POST',
          body: JSON.stringify({ password }),
        });
        const blob = new Blob([JSON.stringify(res.backup, null, 2)], { type: 'application/json;charset=utf-8' });
        const dlUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = dlUrl;
        a.download = res.filename || 'cake-monitor-backup.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(dlUrl), 3000);
        const c = res.counts || {};
        statusEl.className = 'text-xs rounded-xl px-3 py-2 bg-emerald-50 border border-emerald-200 text-emerald-800';
        statusEl.textContent = (res.encrypted ? 'Đã mã hóa AES-256-GCM và tải xuống: ' : 'Đã tải xuống (không mật khẩu): ') +
          (c.cake_sources || 0) + ' quỹ, ' + (c.transactions || 0) + ' giao dịch, ' + (c.bot_users || 0) + ' người dùng.';
        statusEl.classList.remove('hidden');
        toast('Đã tải xuống bản sao lưu thành công!');
      } catch (err) {
        statusEl.className = 'text-xs rounded-xl px-3 py-2 bg-rose-50 border border-rose-200 text-rose-700';
        statusEl.textContent = err.message || 'Lỗi tạo bản sao lưu.';
        statusEl.classList.remove('hidden');
        toast(err.message, true);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Tải xuống bản sao lưu (.json)';
      }
    });

    function showR2Status(msg, isError = false) {
      const el = document.getElementById('r2-status-msg');
      if (!el) return;
      el.className = 'text-xs rounded-xl px-3 py-2 border ' + (isError ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-emerald-50 border-emerald-200 text-emerald-800');
      el.textContent = msg;
      el.classList.remove('hidden');
    }

    function applyR2ConfigToUi(cfg) {
      if (!cfg) return;
      document.getElementById('r2-enabled').checked = Boolean(cfg.enabled);
      document.getElementById('r2-endpoint').value = cfg.endpoint || '';
      document.getElementById('r2-bucket').value = cfg.bucket || '';
      document.getElementById('r2-region').value = cfg.region || 'auto';
      document.getElementById('r2-prefix').value = cfg.prefix || '';
      document.getElementById('r2-access-key-id').value = cfg.access_key_id || '';
      document.getElementById('r2-secret-access-key').value = '';
      document.getElementById('r2-backup-password').value = '';
      document.getElementById('r2-max-backups').value = Number(cfg.max_backups || 10);
      document.getElementById('r2-schedule-hours').value = String(cfg.schedule_interval_hours ?? 24);

      const secHint = document.getElementById('r2-secret-hint');
      if (secHint) {
        if (cfg.secret_access_key_configured) {
          secHint.textContent = 'Đã lưu: ' + (cfg.secret_access_key_masked || '••••••••') + ' (để trống nếu giữ nguyên)';
          secHint.classList.remove('hidden');
        } else {
          secHint.classList.add('hidden');
        }
      }
      const pwdHint = document.getElementById('r2-pwd-hint');
      if (pwdHint) {
        if (cfg.backup_password_configured) {
          pwdHint.textContent = 'Đã lưu mật khẩu mã hóa (để trống nếu giữ nguyên)';
          pwdHint.classList.remove('hidden');
        } else {
          pwdHint.classList.add('hidden');
        }
      }
      if (cfg.last_status) {
        const st = cfg.last_status;
        const when = st.at ? new Date(Number(st.at) * 1000).toLocaleString('vi-VN') : '';
        if (st.ok) {
          const kb = ((Number(st.size_bytes || 0)) / 1024).toFixed(1);
          showR2Status('Lần sao lưu gần nhất thành công (' + when + '): ' + (st.key || '') + ' (' + kb + ' KB, giữ ' + Number(st.kept_count || 0) + ', đã dọn ' + Number(st.deleted_count || 0) + ' bản cũ).', false);
        } else if (st.error) {
          showR2Status('Lần sao lưu tự động gần nhất lỗi (' + when + '): ' + st.error, true);
        }
      }
    }

    function collectR2FormPayload() {
      return {
        enabled: document.getElementById('r2-enabled').checked,
        endpoint: document.getElementById('r2-endpoint').value.trim(),
        bucket: document.getElementById('r2-bucket').value.trim(),
        region: document.getElementById('r2-region').value.trim() || 'auto',
        prefix: document.getElementById('r2-prefix').value.trim(),
        access_key_id: document.getElementById('r2-access-key-id').value.trim(),
        secret_access_key: document.getElementById('r2-secret-access-key').value.trim(),
        backup_password: document.getElementById('r2-backup-password').value.trim(),
        max_backups: Number(document.getElementById('r2-max-backups').value || 10),
        schedule_interval_hours: Number(document.getElementById('r2-schedule-hours').value || 0),
      };
    }

    async function loadR2BackupConfig() {
      if (ROLE !== 'admin') return;
      const res = await api('/api/admin/r2-backup/config');
      applyR2ConfigToUi(res.config);
    }

    async function loadR2BackupList() {
      if (ROLE !== 'admin') return;
      const listEl = document.getElementById('r2-backup-list');
      const metaEl = document.getElementById('r2-list-meta');
      if (!listEl || !metaEl) return;
      metaEl.textContent = 'Đang tải...';
      try {
        const res = await api('/api/admin/r2-backup/list');
        const items = Array.isArray(res.items) ? res.items : [];
        metaEl.textContent = items.length + ' / giới hạn ' + Number(res.max_backups || 10) + ' bản';
        if (!items.length) {
          listEl.innerHTML = '<div class="text-slate-400">Chưa có bản sao lưu nào trên R2/S3.</div>';
          return;
        }
        listEl.innerHTML = items.map((it) => {
          const kb = ((Number(it.size || 0)) / 1024).toFixed(1);
          const dt = it.last_modified ? new Date(it.last_modified).toLocaleString('vi-VN') : '';
          return '<div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-2.5 rounded-xl border border-slate-200 bg-slate-50">' +
            '<div class="min-w-0">' +
            '<div class="font-semibold text-slate-800 truncate">' + esc(it.name || it.key) + '</div>' +
            '<div class="text-[11px] text-slate-500">' + esc(dt) + ' • ' + kb + ' KB</div>' +
            '</div>' +
            '<div class="flex items-center gap-1.5 shrink-0">' +
            '<button type="button" data-action="r2-restore" data-key="' + esc(it.key) + '" class="px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-semibold">Phục hồi</button>' +
            '<button type="button" data-action="r2-delete" data-key="' + esc(it.key) + '" class="px-2.5 py-1 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 text-[11px] font-semibold">Xóa</button>' +
            '</div></div>';
        }).join('');
      } catch (err) {
        metaEl.textContent = 'Lỗi tải danh sách';
        listEl.innerHTML = '<div class="text-rose-600">' + esc(err.message || 'Không thể tải danh sách.') + '</div>';
      }
    }

    window.restoreFromR2Key = async (key) => {
      if (!key) return;
      if (!confirm('Phục hồi dữ liệu từ bản R2/S3 "' + key + '"? Toàn bộ dữ liệu hiện tại sẽ bị ghi đè!')) return;
      const customPwd = prompt('Nhập mật khẩu giải mã bản sao lưu (để trống để dùng mật khẩu R2 đã lưu):', '');
      if (customPwd === null) return;
      try {
        const res = await api('/api/admin/r2-backup/restore', {
          method: 'POST',
          timeoutMs: 60000,
          body: JSON.stringify({ key, password: customPwd.trim() || undefined }),
        });
        const c = res.counts || {};
        showR2Status('Phục hồi thành công từ "' + key + '": ' + (c.cake_sources || 0) + ' quỹ, ' + (c.transactions || 0) + ' giao dịch.', false);
        toast('Đã phục hồi dữ liệu từ R2/S3!');
        await Promise.all([loadSources(), loadDashboard()]);
      } catch (err) {
        showR2Status(err.message || 'Phục hồi từ R2/S3 thất bại.', true);
        toast(err.message, true);
      }
    };

    window.deleteR2BackupKey = async (key) => {
      if (!key) return;
      if (!confirm('Xóa bản sao lưu "' + key + '" trên R2/S3?')) return;
      try {
        await api('/api/admin/r2-backup/object', {
          method: 'DELETE',
          body: JSON.stringify({ key }),
        });
        toast('Đã xóa bản sao lưu trên R2/S3.');
        await loadR2BackupList();
      } catch (err) {
        toast(err.message, true);
      }
    };

    document.getElementById('r2-config-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-save-r2-config');
      btn.disabled = true;
      try {
        const res = await api('/api/admin/r2-backup/config', {
          method: 'POST',
          body: JSON.stringify(collectR2FormPayload()),
        });
        applyR2ConfigToUi(res.config);
        showR2Status('Đã lưu cấu hình R2/S3 thành công.', false);
        toast('Đã lưu cấu hình R2/S3!');
      } catch (err) {
        showR2Status(err.message || 'Không thể lưu cấu hình R2/S3.', true);
        toast(err.message, true);
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('btn-test-r2')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-test-r2');
      btn.disabled = true;
      try {
        const res = await api('/api/admin/r2-backup/test', {
          method: 'POST',
          body: JSON.stringify(collectR2FormPayload()),
        });
        showR2Status('Kết nối R2/S3 thành công! Hiện có ' + Number(res.backup_count || 0) + ' bản sao lưu .json.', false);
        toast('Kết nối R2/S3 OK!');
      } catch (err) {
        showR2Status(err.message || 'Không thể kết nối R2/S3.', true);
        toast(err.message, true);
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('btn-backup-r2-now')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-backup-r2-now');
      btn.disabled = true;
      btn.textContent = 'Đang sao lưu...';
      try {
        const pwdInput = document.getElementById('r2-backup-password').value.trim();
        const res = await api('/api/admin/r2-backup/now', {
          method: 'POST',
          timeoutMs: 60000,
          body: JSON.stringify({ password: pwdInput || undefined }),
        });
        const kb = ((Number(res.size_bytes || 0)) / 1024).toFixed(1);
        showR2Status('Đã sao lưu lên R2/S3: ' + (res.key || '') + ' (' + kb + ' KB, giữ ' + Number(res.kept_count || 0) + ', đã dọn ' + Number(res.deleted_count || 0) + ' bản cũ).', false);
        toast('Đã sao lưu lên R2/S3 thành công!');
        await loadR2BackupList();
      } catch (err) {
        showR2Status(err.message || 'Sao lưu lên R2/S3 thất bại.', true);
        toast(err.message, true);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Sao lưu lên R2 ngay';
      }
    });

    document.getElementById('btn-list-r2')?.addEventListener('click', () => loadR2BackupList());

    document.getElementById('btn-restore-backup').addEventListener('click', async () => {
      const btn = document.getElementById('btn-restore-backup');
      const statusEl = document.getElementById('restore-status-msg');
      const fileInput = document.getElementById('restore-file-input');
      const password = document.getElementById('restore-password').value || '';
      const file = fileInput.files && fileInput.files[0];
      if (!file) {
        toast('Vui lòng chọn tệp sao lưu .json trước.', true);
        return;
      }
      if (!confirm('Phục hồi sẽ ghi đè toàn bộ dữ liệu hiện tại trong D1. Bạn có chắc muốn tiếp tục?')) return;
      btn.disabled = true;
      btn.textContent = 'Đang giải mã & phục hồi...';
      statusEl.classList.add('hidden');
      try {
        const rawText = await file.text();
        let envelope;
        try { envelope = JSON.parse(rawText); } catch { throw new Error('Tệp không phải JSON hợp lệ.'); }
        const res = await api('/api/admin/restore', {
          method: 'POST',
          body: JSON.stringify({ backup: envelope, password }),
        });
        const c = res.counts || {};
        statusEl.className = 'text-xs rounded-xl px-3 py-2 bg-emerald-50 border border-emerald-200 text-emerald-800';
        statusEl.textContent = 'Phục hồi thành công: ' + (c.cake_sources || 0) + ' quỹ, ' + (c.transactions || 0) + ' giao dịch, ' + (c.bot_users || 0) + ' người dùng, ' + (c.admin_passkeys || 0) + ' passkey.';
        statusEl.classList.remove('hidden');
        fileInput.value = '';
        document.getElementById('restore-password').value = '';
        toast('Phục hồi dữ liệu thành công! Đang tải lại...');
        await Promise.all([loadSources(), loadDashboard(), loadAdminSettings(), loadAdminPasskeys(), loadAdminSessions()]);
      } catch (err) {
        statusEl.className = 'text-xs rounded-xl px-3 py-2 bg-rose-50 border border-rose-200 text-rose-700';
        statusEl.textContent = err.message || 'Phục hồi thất bại.';
        statusEl.classList.remove('hidden');
        toast(err.message, true);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Phục hồi dữ liệu';
      }
    });

    document.getElementById('btn-logout').addEventListener('click', () => logout(''));
    document.getElementById('btn-cancel-edit').addEventListener('click', resetFundForm);

    async function loadShareLinks() {
      const listEl = document.getElementById('share-links-list');
      if (!listEl) return;
      listEl.innerHTML = '<p class="text-xs text-slate-400">Đang tải...</p>';
      try {
        const res = await api('/api/shares');
        const items = res.items || [];
        state.shareLinks = items;
        if (!items.length) {
          listEl.innerHTML = '<p class="text-xs text-slate-400">Chưa có link chia sẻ nào.</p>';
          return;
        }
        const nowSec = Math.floor(Date.now() / 1000);
        const hasInactive = items.some(it => Number(it.revoked) === 1 || (Number(it.expires_at) > 0 && Number(it.expires_at) <= nowSec));
        const purgeBtn = document.getElementById('btn-purge-shares');
        if (purgeBtn) purgeBtn.classList.toggle('hidden', !hasInactive);
        const rowsMeta = items.map(item => {
          const isRevoked = Number(item.revoked) === 1;
          const isUnlimited = Number(item.expires_at) === 0;
          const isExpired = !isUnlimited && Number(item.expires_at) <= nowSec;
          const statusBadge = isRevoked
            ? '<span class="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 text-[10px] font-semibold whitespace-nowrap">Đã thu hồi</span>'
            : isExpired
              ? '<span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold whitespace-nowrap">Hết hạn</span>'
              : isUnlimited
                ? '<span class="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-semibold whitespace-nowrap">Không giới hạn</span>'
                : '<span class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-semibold whitespace-nowrap">Còn hạn</span>';
          const expLabel = isUnlimited ? 'Không giới hạn' : fmtDateTime(item.expires_at);
          const createdAtLabel = item.created_at ? fmtDateTime(item.created_at) : 'Không rõ';
          const creatorLabel = item.created_by_display || item.created_by_name || (item.created_by_role === 'admin' ? 'Quản trị viên (Admin)' : ('Chat ' + (item.created_by_chat_id || '')));
          const originLabel = item.created_from_display || item.created_from || (item.created_by_role === 'admin' ? 'Web Dashboard (Admin)' : 'Telegram');
          const aliasSlug = item.alias ? String(item.alias).trim() : '';
          const aliasUrl = aliasSlug ? (item.alias_url || (window.location.origin + '/' + aliasSlug)) : '';
          const copyTarget = aliasUrl || item.share_url;
          const aliasBadge = aliasSlug
            ? '<span class="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-mono font-semibold whitespace-nowrap">/' + esc(aliasSlug) + '</span>'
            : '';
          const actionsHtml = (!isRevoked && !isExpired)
            ? (aliasSlug ? '<button type="button" data-action="share-announce" data-id="' + esc(encodeURIComponent(item.id)) + '" class="px-2 py-1 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-[11px] font-semibold whitespace-nowrap">📣 Thông báo</button>' : '')
              + '<button type="button" data-action="share-copy" data-url="' + esc(encodeURIComponent(copyTarget)) + '" class="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-medium whitespace-nowrap">Copy</button>'
              + '<button type="button" data-action="share-alias" data-id="' + esc(encodeURIComponent(item.id)) + '" data-alias="' + esc(encodeURIComponent(aliasSlug)) + '" data-title="' + esc(encodeURIComponent(item.title || '')) + '" class="px-2 py-1 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-[11px] font-medium whitespace-nowrap">' + (aliasSlug ? 'Sửa alias' : 'Alias') + '</button>'
              + '<button type="button" data-action="share-revoke" data-id="' + esc(encodeURIComponent(item.id)) + '" class="px-2 py-1 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-[11px] font-medium whitespace-nowrap">Thu hồi</button>'
            : '<button type="button" data-action="share-delete" data-id="' + esc(encodeURIComponent(item.id)) + '" class="px-2 py-1 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 text-[11px] font-medium whitespace-nowrap">Xóa vĩnh viễn</button>';
          return { item, statusBadge, expLabel, createdAtLabel, creatorLabel, originLabel, aliasSlug, aliasUrl, aliasBadge, actionsHtml };
        });

        const desktopTableHtml = '<div id="share-links-table-wrap" class="hidden md:block overflow-x-auto rounded-xl border border-slate-200">'
          + '<table class="min-w-full divide-y divide-slate-200 text-xs">'
          + '<thead class="bg-slate-50 text-slate-500 text-[11px] uppercase">'
          + '<tr>'
          + '<th class="px-3 py-2 text-left">Phạm vi &amp; Link</th>'
          + '<th class="px-3 py-2 text-left">Người tạo &amp; Nguồn</th>'
          + '<th class="px-3 py-2 text-left whitespace-nowrap">Thời hạn</th>'
          + '<th class="px-3 py-2 text-right whitespace-nowrap">Thao tác</th>'
          + '</tr>'
          + '</thead>'
          + '<tbody class="divide-y divide-slate-100 bg-white">'
          + rowsMeta.map(m => \`
              <tr class="hover:bg-slate-50">
                <td class="px-3 py-2.5 align-top max-w-[260px]">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="font-semibold text-slate-800">\${esc(m.item.title)}</span>
                    \${m.statusBadge}
                    \${m.aliasBadge}
                  </div>
                  \${m.aliasUrl ? \`<div class="mt-0.5 text-[11px] font-mono text-indigo-700 truncate">🔗 \${esc(m.aliasUrl)}</div>\` : ''}
                </td>
                <td class="px-3 py-2.5 align-top">
                  <div class="font-semibold text-slate-800">\${esc(m.creatorLabel)}</div>
                  <div class="text-[11px] text-slate-500">\${esc(m.originLabel)}</div>
                </td>
                <td class="px-3 py-2.5 align-top whitespace-nowrap">
                  <div class="text-slate-700">\${m.expLabel}</div>
                  <div class="text-[11px] text-slate-400">Tạo: \${m.createdAtLabel}</div>
                </td>
                <td class="px-3 py-2.5 align-top text-right">
                  <div class="inline-flex items-center justify-end gap-1 flex-wrap">\${m.actionsHtml}</div>
                </td>
              </tr>\`).join('')
          + '</tbody></table></div>';

        const mobileCardsHtml = '<div id="share-links-mobile-wrap" class="block md:hidden space-y-2">'
          + rowsMeta.map(m => \`
              <div class="border border-slate-200 rounded-xl p-2.5 bg-slate-50 space-y-2">
                <div class="space-y-1">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="text-xs font-semibold text-slate-900 break-words">\${esc(m.item.title)}</span>
                    \${m.statusBadge}
                    \${m.aliasBadge}
                  </div>
                  \${m.aliasUrl ? \`<div class="text-[11px] font-mono text-indigo-700 truncate">🔗 \${esc(m.aliasUrl)}</div>\` : ''}
                </div>
                <div class="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] bg-white rounded-lg border border-slate-200 p-2">
                  <div class="min-w-0">
                    <div class="text-[10px] text-slate-400">Tạo bởi</div>
                    <div class="font-semibold text-slate-800 truncate">\${esc(m.creatorLabel)}</div>
                  </div>
                  <div class="min-w-0">
                    <div class="text-[10px] text-slate-400">Nguồn</div>
                    <div class="text-slate-700 truncate">\${esc(m.originLabel)}</div>
                  </div>
                  <div class="min-w-0">
                    <div class="text-[10px] text-slate-400">Tạo lúc</div>
                    <div class="text-slate-600 truncate">\${m.createdAtLabel}</div>
                  </div>
                  <div class="min-w-0">
                    <div class="text-[10px] text-slate-400">Hết hạn</div>
                    <div class="font-medium text-slate-700 truncate">\${m.expLabel}</div>
                  </div>
                </div>
                <div class="flex items-center gap-1.5 flex-wrap pt-1">\${m.actionsHtml}</div>
              </div>\`).join('')
          + '</div>';

        listEl.innerHTML = desktopTableHtml + mobileCardsHtml;
      } catch (e) {
        listEl.innerHTML = '<p class="text-xs text-rose-500">' + esc(e.message) + '</p>';
      }
    }

    window.copyShareUrl = async (encUrl) => {
      let url = '';
      try { url = decodeURIComponent(encUrl); } catch { toast('Liên kết không hợp lệ.', true); return; }
      try {
        await navigator.clipboard.writeText(url);
        toast('Đã copy link chia sẻ!');
      } catch {
        toast('Không thể copy tự động trên trình duyệt này.', true);
      }
    };

    let editingAliasShareId = '';
    let lastCreatedShareId = '';
    let lastCreatedShareTitle = '';

    function closeShareAliasEditor() {
      editingAliasShareId = '';
      const box = document.getElementById('share-alias-editor');
      if (box) box.classList.add('hidden');
    }

    window.openShareAliasEditor = (encId, encCurrentAlias, encTitle) => {
      editingAliasShareId = decodeURIComponent(encId || '');
      const currentAlias = decodeURIComponent(encCurrentAlias || '');
      const title = decodeURIComponent(encTitle || '');
      const box = document.getElementById('share-alias-editor');
      const titleEl = document.getElementById('share-alias-editor-title');
      const prefixEl = document.getElementById('share-alias-origin-prefix');
      const inputEl = document.getElementById('share-alias-input');
      const clearBtn = document.getElementById('btn-clear-share-alias');
      if (!box || !inputEl) return;
      if (titleEl) titleEl.textContent = title ? ('Alias cho: ' + title) : 'Đặt đường dẫn rút gọn (Alias)';
      if (prefixEl) prefixEl.textContent = window.location.origin + '/';
      inputEl.value = currentAlias;
      if (clearBtn) clearBtn.classList.toggle('hidden', !currentAlias);
      box.classList.remove('hidden');
      inputEl.focus();
    };

    async function submitShareAlias(rawAlias) {
      if (!editingAliasShareId) return;
      try {
        const res = await api('/api/shares/' + encodeURIComponent(editingAliasShareId) + '/alias', {
          method: 'PATCH',
          body: JSON.stringify({ alias: rawAlias }),
        });
        if (lastCreatedShareId && editingAliasShareId === lastCreatedShareId) {
          const outEl = document.getElementById('share-url-output');
          if (outEl && res.item) outEl.value = res.alias_url || res.item.share_url || outEl.value;
          const editBtn = document.getElementById('btn-edit-created-share-alias');
          if (editBtn) editBtn.textContent = res.alias ? '✏️ Sửa alias' : '✏️ Đặt alias';
          const annBtn = document.getElementById('btn-announce-created-share');
          if (annBtn) annBtn.classList.toggle('hidden', !res.alias);
        }
        toast(res.alias ? ('Đã lưu alias /' + res.alias + '!') : 'Đã xóa alias (dùng lại link token).');
        closeShareAliasEditor();
        await loadShareLinks();
      } catch (e) {
        toast(e.message, true);
      }
    }

    document.getElementById('btn-save-share-alias').addEventListener('click', () => {
      const val = document.getElementById('share-alias-input').value.trim();
      submitShareAlias(val);
    });
    document.getElementById('btn-clear-share-alias').addEventListener('click', () => {
      submitShareAlias('');
    });
    document.getElementById('btn-cancel-share-alias').addEventListener('click', closeShareAliasEditor);
    document.getElementById('btn-close-alias-editor').addEventListener('click', closeShareAliasEditor);
    document.getElementById('share-alias-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitShareAlias(e.target.value.trim());
      }
    });
    document.getElementById('btn-edit-created-share-alias').addEventListener('click', () => {
      if (!lastCreatedShareId) return;
      const curUrl = document.getElementById('share-url-output').value || '';
      let curAlias = '';
      try {
        const u = new URL(curUrl);
        if (u.pathname && u.pathname !== '/' && !u.searchParams.get('token')) {
          curAlias = u.pathname.split('/').filter(Boolean)[0] || '';
        }
      } catch {}
      window.openShareAliasEditor(
        encodeURIComponent(lastCreatedShareId),
        encodeURIComponent(curAlias),
        encodeURIComponent(lastCreatedShareTitle || 'Link mới tạo')
      );
    });

    window.revokeOneShare = async (encId) => {
      if (!confirm('Thu hồi link chia sẻ này?')) return;
      try {
        await api('/api/shares/' + encId, { method: 'DELETE' });
        toast('Đã thu hồi link chia sẻ!');
        await loadShareLinks();
      } catch (e) { toast(e.message, true); }
    };

    window.deleteOneShare = async (encId) => {
      if (!confirm('Xóa vĩnh viễn link chia sẻ này khỏi danh sách?')) return;
      try {
        await api('/api/shares/' + encId + '?permanent=1', { method: 'DELETE' });
        toast('Đã xóa vĩnh viễn link chia sẻ!');
        await loadShareLinks();
      } catch (e) { toast(e.message, true); }
    };

    document.getElementById('btn-purge-shares').addEventListener('click', async () => {
      if (!confirm('Xóa vĩnh viễn toàn bộ link đã thu hồi / hết hạn?')) return;
      try {
        const res = await api('/api/shares/purge-revoked', { method: 'POST' });
        toast('Đã xóa vĩnh viễn ' + (res.deleted || 0) + ' link!');
        await loadShareLinks();
      } catch (e) { toast(e.message, true); }
    });

    document.getElementById('share-ttl-unit').addEventListener('change', (e) => {
      const valInput = document.getElementById('share-ttl-value');
      const isUnlimited = e.target.value === 'unlimited';
      valInput.disabled = isUnlimited;
      valInput.classList.toggle('opacity-50', isUnlimited);
      if (isUnlimited) {
        valInput.dataset.prevVal = valInput.value || '7';
        valInput.value = '';
        valInput.placeholder = '∞';
      } else {
        valInput.placeholder = '';
        valInput.value = valInput.dataset.prevVal || '7';
      }
    });

    document.getElementById('share-select-all').addEventListener('change', (e) => {
      document.querySelectorAll('.share-source-cb').forEach(cb => { cb.checked = e.target.checked; });
    });

    document.getElementById('btn-refresh-shares').addEventListener('click', () => {
      loadShareLinks().catch(() => {});
    });

    document.getElementById('btn-create-share').addEventListener('click', async () => {
      try {
        const allChecked = document.getElementById('share-select-all').checked;
        const selectedIds = [...document.querySelectorAll('.share-source-cb:checked')].map(cb => cb.value);
        if (!allChecked && !selectedIds.length) {
          toast('Vui lòng chọn ít nhất 1 quỹ để chia sẻ.', true);
          return;
        }
        const res = await api('/api/share', {
          method: 'POST',
          body: JSON.stringify({
            source_ids: allChecked ? ['all'] : selectedIds,
            ttl_value: Number(document.getElementById('share-ttl-value').value || 7),
            ttl_unit: document.getElementById('share-ttl-unit').value || 'day',
          }),
        });
        lastCreatedShareId = res.share_id || '';
        lastCreatedShareTitle = allChecked ? 'Tất cả quỹ' : (selectedIds.length + ' quỹ');
        document.getElementById('share-url-output').value = res.share_url;
        const editCreatedBtn = document.getElementById('btn-edit-created-share-alias');
        if (editCreatedBtn) {
          editCreatedBtn.textContent = '✏️ Đặt alias';
          editCreatedBtn.classList.toggle('hidden', !lastCreatedShareId);
        }
        const annCreatedBtn = document.getElementById('btn-announce-created-share');
        if (annCreatedBtn) annCreatedBtn.classList.add('hidden');
        document.getElementById('share-result-wrap').classList.remove('hidden');
        toast('Đã tạo link Public Dashboard (' + res.expires_label + ')!');
        await loadShareLinks();
      } catch (e) { toast(e.message, true); }
    });

    document.getElementById('btn-copy-share').addEventListener('click', async () => {
      const val = document.getElementById('share-url-output').value;
      if (!val) return;
      try {
        await navigator.clipboard.writeText(val);
        toast('Đã copy link chia sẻ!');
      } catch {
        document.getElementById('share-url-output').select();
        document.execCommand('copy');
        toast('Đã copy link chia sẻ!');
      }
    });

    document.getElementById('btn-revoke-share').addEventListener('click', async () => {
      if (!confirm('Thu hồi toàn bộ link Public Dashboard đã tạo trước đây?')) return;
      try {
        await api('/api/share/revoke', { method: 'POST' });
        document.getElementById('share-result-wrap').classList.add('hidden');
        document.getElementById('share-url-output').value = '';
        toast('Đã vô hiệu hóa toàn bộ link chia sẻ cũ!');
        await loadShareLinks();
      } catch (e) { toast(e.message, true); }
    });

    document.getElementById('change-password-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const currentPassword = document.getElementById('pw-current').value;
      const newPassword = document.getElementById('pw-new').value;
      const confirmPassword = document.getElementById('pw-confirm').value;
      if (newPassword !== confirmPassword) {
        toast('Mật khẩu mới nhập lại không khớp.', true);
        return;
      }
      try {
        const payload = AUTH_METHOD === 'tele_admin'
          ? { new_password: newPassword }
          : { current_password: currentPassword, new_password: newPassword };
        await api('/api/auth/change-password', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        document.getElementById('change-password-form').reset();
        toast('Đã đổi mật khẩu Admin thành công!');
      } catch (err) { toast(err.message, true); }
    });

    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        document.getElementById('tab-dashboard').classList.toggle('hidden', target !== 'dashboard');
        document.getElementById('tab-settings').classList.toggle('hidden', target !== 'settings');
        document.getElementById('tab-admin-telegram').classList.toggle('hidden', target !== 'admin-telegram');
        document.getElementById('tab-admin-users').classList.toggle('hidden', target !== 'admin-users');
        document.getElementById('tab-admin-settings').classList.toggle('hidden', target !== 'admin-settings');
        document.getElementById('tab-admin-logs').classList.toggle('hidden', target !== 'admin-logs');
        if (ROLE === 'admin') {
          if (target === 'admin-telegram') {
            if (!state.tabLoaded.adminSettings) {
              state.tabLoaded.adminSettings = true;
              loadAdminSettings().catch(() => { state.tabLoaded.adminSettings = false; });
            }
            if (!state.tabLoaded.botUsers) {
              state.tabLoaded.botUsers = true;
              loadBotUsers().catch(() => { state.tabLoaded.botUsers = false; });
            }
          } else if (target === 'admin-users') {
            if (!state.tabLoaded.botUsers) {
              state.tabLoaded.botUsers = true;
              loadBotUsers().catch(() => { state.tabLoaded.botUsers = false; });
            }
            if (!state.tabLoaded.adminSessions) {
              state.tabLoaded.adminSessions = true;
              loadAdminSessions().catch(() => { state.tabLoaded.adminSessions = false; });
            }
          } else if (target === 'admin-settings') {
            ensureSettingsSubtabLoaded(state.activeSettingsSubtab || 'general');
          } else if (target === 'admin-logs') {
            loadAdminLogs().catch(() => {});
          }
        }
        document.querySelectorAll('.tab-btn').forEach(b => {
          const active = b.dataset.tab === target;
          b.classList.toggle('border-cake-600', active);
          b.classList.toggle('text-cake-600', active);
          b.classList.toggle('border-transparent', !active);
          b.classList.toggle('text-slate-500', !active);
        });
      });
    });

    function ensureSettingsSubtabLoaded(name) {
      if (ROLE !== 'admin' || !TOKEN) return;
      const target = name || 'general';
      if (!state.settingsSubtabLoaded) state.settingsSubtabLoaded = {};
      if (target === 'general') {
        if (!state.tabLoaded.adminSettings) {
          state.tabLoaded.adminSettings = true;
          loadAdminSettings().catch(() => { state.tabLoaded.adminSettings = false; });
        }
        state.settingsSubtabLoaded.general = true;
      } else if (target === 'security') {
        if (!state.settingsSubtabLoaded.security) {
          state.settingsSubtabLoaded.security = true;
          if (!state.tabLoaded.adminPasskeys) {
            state.tabLoaded.adminPasskeys = true;
            loadAdminPasskeys().catch(() => { state.tabLoaded.adminPasskeys = false; state.settingsSubtabLoaded.security = false; });
          }
          if (!state.tabLoaded.adminSessionPolicy) {
            state.tabLoaded.adminSessionPolicy = true;
            loadSessionPolicy().catch(() => { state.tabLoaded.adminSessionPolicy = false; state.settingsSubtabLoaded.security = false; });
          }
        }
      } else if (target === 'backup') {
        if (!state.settingsSubtabLoaded.backup) {
          state.settingsSubtabLoaded.backup = true;
          if (!state.tabLoaded.adminR2Backup) {
            state.tabLoaded.adminR2Backup = true;
            loadR2BackupConfig().catch(() => { state.tabLoaded.adminR2Backup = false; state.settingsSubtabLoaded.backup = false; });
          }
        }
      }
    }

    function switchSettingsSubtab(name, lazyLoad = true) {
      const target = name || 'general';
      state.activeSettingsSubtab = target;
      document.querySelectorAll('[data-settings-group]').forEach((el) => {
        el.classList.toggle('hidden', el.getAttribute('data-settings-group') !== target);
      });
      document.querySelectorAll('.settings-subtab-btn').forEach((b) => {
        const active = b.getAttribute('data-settings-tab') === target;
        b.classList.toggle('bg-cake-600', active);
        b.classList.toggle('text-white', active);
        b.classList.toggle('border-cake-600', active);
        b.classList.toggle('shadow-sm', active);
        b.classList.toggle('bg-white', !active);
        b.classList.toggle('text-slate-600', !active);
        b.classList.toggle('border-slate-200', !active);
        b.classList.toggle('hover:bg-slate-50', !active);
      });
      if (lazyLoad) ensureSettingsSubtabLoaded(target);
    }
    document.querySelectorAll('.settings-subtab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchSettingsSubtab(btn.getAttribute('data-settings-tab') || 'general', true);
      });
    });
    switchSettingsSubtab('general', false);

    document.getElementById('fund-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = document.getElementById('fund-edit-id').value;
      try {
        const payload = {
          alias_name: document.getElementById('fund-name').value.trim() || null,
          notify_type: document.getElementById('fund-notify-type').value,
          min_amount: Number(document.getElementById('fund-min-amount').value || 0),
          scan_interval_minutes: Math.min(1440, Math.max(1, Number(document.getElementById('fund-scan-interval').value || 5))),
          webhook_url: document.getElementById('fund-webhook-url').value.trim() || null,
          webhook_headers: collectWebhookHeaders('fund-webhook-headers-list'),
          notify_enabled: document.getElementById('fund-notify-enabled').checked,
        };
        const chatIdVal = document.getElementById('fund-chat-id').value.trim();
        const notifyIdsVal = document.getElementById('fund-notify-chat-ids').value.trim();
        if (ROLE === 'admin') {
          if (chatIdVal) payload.chat_id = chatIdVal;
          if (notifyIdsVal) payload.notify_chat_ids = notifyIdsVal;
        }

        if (editId) {
          await api('/api/sources/' + editId, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          });
          resetFundForm();
          toast('Đã cập nhật cấu hình quỹ!');
          await loadSources();
        } else {
          payload.source_url = document.getElementById('fund-url').value.trim();
          await api('/api/sources', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          resetFundForm();
          toast('Đã thêm quỹ và đồng bộ dữ liệu!');
          await Promise.all([loadSources(), loadDashboard()]);
        }
      } catch (err) { toast(err.message, true); }
    });

    document.getElementById('btn-open-share').addEventListener('click', () => {
      document.getElementById('share-modal').classList.remove('hidden');
      loadShareLinks().catch(() => {});
    });
    document.getElementById('btn-close-share-modal').addEventListener('click', () => {
      document.getElementById('share-modal').classList.add('hidden');
    });

    function toYmdVn(d) {
      const vn = new Date(d.getTime() + 7 * 3600 * 1000);
      return vn.toISOString().slice(0, 10);
    }
    document.querySelectorAll('.date-preset-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const p = btn.dataset.preset;
        const now = new Date();
        const vnNow = new Date(now.getTime() + 7 * 3600 * 1000);
        const y = vnNow.getUTCFullYear();
        const m = vnNow.getUTCMonth();
        const todayStr = toYmdVn(now);
        let from = '', to = '';
        if (p === 'today') { from = todayStr; to = todayStr; }
        else if (p === '7d') { from = toYmdVn(new Date(now.getTime() - 6 * 86400000)); to = todayStr; }
        else if (p === 'month') { from = y + '-' + String(m + 1).padStart(2, '0') + '-01'; to = todayStr; }
        else if (p === 'prev_month') {
          const pm = m === 0 ? 11 : m - 1;
          const py = m === 0 ? y - 1 : y;
          const lastDay = new Date(Date.UTC(py, pm + 1, 0)).getUTCDate();
          from = py + '-' + String(pm + 1).padStart(2, '0') + '-01';
          to = py + '-' + String(pm + 1).padStart(2, '0') + '-' + String(lastDay).padStart(2, '0');
        }
        else if (p === 'year') { from = y + '-01-01'; to = todayStr; }

        document.getElementById('filter-from').value = from;
        document.getElementById('filter-to').value = to;
        highlightPresetBtn(p);
        updateFilterBadge();
        state.page = 1;
        loadDashboard();
      });
    });

    function highlightPresetBtn(activePreset) {
      document.querySelectorAll('.date-preset-btn').forEach(b => {
        const active = b.dataset.preset === activePreset;
        b.className = active
          ? 'date-preset-btn px-2 py-1 rounded-lg border border-cake-200 bg-cake-50 text-[11px] font-semibold text-cake-700'
          : 'date-preset-btn px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700';
      });
    }

    function updateFilterBadge() {
      let cnt = 0;
      if (document.getElementById('filter-fund').value !== 'all') cnt++;
      if (document.getElementById('filter-type').value !== 'all') cnt++;
      if (document.getElementById('filter-from').value) cnt++;
      if (document.getElementById('filter-to').value) cnt++;
      if (document.getElementById('filter-min-amount').value.trim()) cnt++;
      if (document.getElementById('filter-max-amount').value.trim()) cnt++;
      if (document.getElementById('filter-sort').value !== 'newest') cnt++;
      if (document.getElementById('filter-search').value.trim()) cnt++;
      const badge = document.getElementById('filter-active-badge');
      badge.textContent = String(cnt);
      badge.classList.toggle('hidden', cnt === 0);
    }

    document.getElementById('btn-toggle-filters').addEventListener('click', () => {
      const panel = document.getElementById('filter-fields-panel');
      const isHidden = panel.classList.toggle('hidden');
      document.getElementById('filter-toggle-label').textContent = isHidden ? 'Hiện bộ lọc' : 'Ẩn bộ lọc';
    });

    document.getElementById('btn-reset-filters').addEventListener('click', () => {
      if (ROLE !== 'viewer' || LOCKED_SOURCE_ID === 'all') document.getElementById('filter-fund').value = 'all';
      document.getElementById('filter-type').value = 'all';
      document.getElementById('filter-from').value = '';
      document.getElementById('filter-to').value = '';
      document.getElementById('filter-min-amount').value = '';
      document.getElementById('filter-max-amount').value = '';
      document.getElementById('filter-sort').value = 'newest';
      document.getElementById('filter-search').value = '';
      document.getElementById('col-filter-fund').value = document.getElementById('filter-fund').value;
      document.getElementById('col-filter-type').value = 'all';
      document.getElementById('col-filter-sort').value = 'newest';
      document.getElementById('col-filter-search').value = '';
      document.getElementById('col-filter-min-amount').value = '';
      if (document.getElementById('mob-filter-fund')) document.getElementById('mob-filter-fund').value = document.getElementById('filter-fund').value;
      if (document.getElementById('mob-filter-type')) document.getElementById('mob-filter-type').value = 'all';
      if (document.getElementById('mob-filter-search')) document.getElementById('mob-filter-search').value = '';
      if (document.getElementById('mob-filter-min-amount')) document.getElementById('mob-filter-min-amount').value = '';
      renderQuickFundBar();
      updateTableHeaderIndicators();
      highlightPresetBtn('all');
      updateFilterBadge();
      state.page = 1;
      scheduleFilterSearch(true);
    });

    ['filter-fund', 'filter-from', 'filter-to', 'filter-type', 'filter-sort'].forEach(id => {
      document.getElementById(id).addEventListener('change', () => {
        if (id === 'filter-fund') {
          renderQuickFundBar();
          const fVal = document.getElementById('filter-fund')?.value;
          if (fVal && fVal !== 'all') {
            const selectedSrc = state.sources.find((s) => String(s.id) === String(fVal));
            if (selectedSrc) maybeAutoBrowserScan(selectedSrc);
          }
        }
        if (id === 'filter-from' || id === 'filter-to') highlightPresetBtn('');
        updateFilterBadge();
        state.page = 1;
        loadDashboard({ includeAnalytics: id !== 'filter-sort' });
      });
    });
    let filterInputTimer = null;
    const FILTER_SEARCH_DEBOUNCE_MS = 700;
    function scheduleFilterSearch(immediate = false, includeAnalytics = true) {
      clearTimeout(filterInputTimer);
      filterInputTimer = null;
      if (immediate) {
        loadDashboard({ includeAnalytics });
        return;
      }
      filterInputTimer = setTimeout(() => {
        filterInputTimer = null;
        loadDashboard({ includeAnalytics });
      }, FILTER_SEARCH_DEBOUNCE_MS);
    }
    ['filter-search', 'filter-min-amount', 'filter-max-amount'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', (e) => {
        if (id === 'filter-search') {
          const colSearch = document.getElementById('col-filter-search');
          const mobSearch = document.getElementById('mob-filter-search');
          if (colSearch) colSearch.value = el.value;
          if (mobSearch) mobSearch.value = el.value;
        }
        if (id === 'filter-min-amount') {
          const colMin = document.getElementById('col-filter-min-amount');
          const mobMin = document.getElementById('mob-filter-min-amount');
          if (colMin) colMin.value = el.value;
          if (mobMin) mobMin.value = el.value;
        }
        updateTableHeaderIndicators();
        updateFilterBadge();
        state.page = 1;
        if (e && e.isComposing) return;
        scheduleFilterSearch(false);
      });
      el.addEventListener('compositionend', () => {
        updateFilterBadge();
        state.page = 1;
        scheduleFilterSearch(false);
      });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          state.page = 1;
          scheduleFilterSearch(true);
        }
      });
    });

    function updateTableHeaderIndicators() {
      const sortVal = document.getElementById('filter-sort').value;
      const fundVal = document.getElementById('filter-fund').value;
      const typeVal = document.getElementById('filter-type').value;
      const searchVal = document.getElementById('filter-search').value.trim();
      const minAmtVal = document.getElementById('filter-min-amount').value.trim();

      const timeInd = document.getElementById('sort-ind-time');
      const amtInd = document.getElementById('sort-ind-amount');
      const mobTimeBtn = document.getElementById('mob-sort-time');
      const mobAmtBtn = document.getElementById('mob-sort-amount');

      if (timeInd) {
        if (sortVal === 'newest' || sortVal === 'oldest') {
          timeInd.textContent = sortVal === 'oldest' ? '↑' : '↓';
          timeInd.className = 'text-cake-600 font-bold';
        } else {
          timeInd.textContent = '↕';
          timeInd.className = 'text-slate-400';
        }
      }
      if (amtInd) {
        if (sortVal === 'amount_desc' || sortVal === 'amount_asc') {
          amtInd.textContent = sortVal === 'amount_asc' ? '↑' : '↓';
          amtInd.className = 'text-cake-600 font-bold';
        } else {
          amtInd.textContent = '↕';
          amtInd.className = 'text-slate-400';
        }
      }
      if (mobTimeBtn) {
        const active = sortVal === 'newest' || sortVal === 'oldest';
        mobTimeBtn.textContent = sortVal === 'oldest' ? 'Thời gian ↑' : (active ? 'Thời gian ↓' : 'Thời gian ↕');
        mobTimeBtn.className = active
          ? 'px-2 py-1 rounded-lg border border-cake-500 bg-cake-50 text-[11px] font-semibold text-cake-700 whitespace-nowrap'
          : 'px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-700 whitespace-nowrap';
      }
      if (mobAmtBtn) {
        const active = sortVal === 'amount_desc' || sortVal === 'amount_asc';
        mobAmtBtn.textContent = sortVal === 'amount_asc' ? 'Số tiền ↑' : (active ? 'Số tiền ↓' : 'Số tiền ↕');
        mobAmtBtn.className = active
          ? 'px-2 py-1 rounded-lg border border-cake-500 bg-cake-50 text-[11px] font-semibold text-cake-700 whitespace-nowrap'
          : 'px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-700 whitespace-nowrap';
      }

      const fundInd = document.getElementById('filter-ind-fund');
      if (fundInd) fundInd.className = fundVal !== 'all' ? 'text-cake-600 font-bold' : 'text-slate-400';
      const typeInd = document.getElementById('filter-ind-type');
      if (typeInd) typeInd.className = typeVal !== 'all' ? 'text-cake-600 font-bold' : 'text-slate-400';
      const partnerInd = document.getElementById('filter-ind-partner');
      if (partnerInd) partnerInd.className = searchVal ? 'text-cake-600 font-bold' : 'text-slate-400';
      const detailInd = document.getElementById('filter-ind-detail');
      if (detailInd) detailInd.className = searchVal ? 'text-cake-600 font-bold' : 'text-slate-400';
      if (amtInd && minAmtVal) amtInd.className = 'text-cake-600 font-bold';
    }

    function applySortChoice(nextSort) {
      document.getElementById('filter-sort').value = nextSort;
      document.getElementById('col-filter-sort').value = nextSort;
      updateTableHeaderIndicators();
      updateFilterBadge();
      state.page = 1;
      loadDashboard({ includeAnalytics: false });
    }

    document.getElementById('th-sort-time')?.addEventListener('click', () => {
      const cur = document.getElementById('filter-sort').value;
      applySortChoice(cur === 'newest' ? 'oldest' : 'newest');
    });
    document.getElementById('th-sort-amount')?.addEventListener('click', () => {
      const cur = document.getElementById('filter-sort').value;
      applySortChoice(cur === 'amount_desc' ? 'amount_asc' : 'amount_desc');
    });
    document.getElementById('mob-sort-time')?.addEventListener('click', () => {
      const cur = document.getElementById('filter-sort').value;
      applySortChoice(cur === 'newest' ? 'oldest' : 'newest');
    });
    document.getElementById('mob-sort-amount')?.addEventListener('click', () => {
      const cur = document.getElementById('filter-sort').value;
      applySortChoice(cur === 'amount_desc' ? 'amount_asc' : 'amount_desc');
    });
    document.getElementById('mob-toggle-filter')?.addEventListener('click', () => {
      document.getElementById('mob-filter-panel')?.classList.toggle('hidden');
    });

    let lastOpenedFilterFocus = '';
    function openColFilterAndFocus(focusId) {
      const row = document.getElementById('tx-col-filter-row');
      if (!row) return;
      const isHidden = row.classList.contains('hidden');
      if (!isHidden && lastOpenedFilterFocus === focusId) {
        row.classList.add('hidden');
        lastOpenedFilterFocus = '';
        return;
      }
      row.classList.remove('hidden');
      lastOpenedFilterFocus = focusId;
      const target = document.getElementById(focusId);
      if (target) target.focus();
    }
    document.getElementById('th-filter-fund')?.addEventListener('click', () => openColFilterAndFocus('col-filter-fund'));
    document.getElementById('th-filter-type')?.addEventListener('click', () => openColFilterAndFocus('col-filter-type'));
    document.getElementById('th-filter-partner')?.addEventListener('click', () => openColFilterAndFocus('col-filter-search'));
    document.getElementById('th-filter-detail')?.addEventListener('click', () => openColFilterAndFocus('col-filter-search'));

    const syncPairs = [
      ['col-filter-sort', 'filter-sort', 'change'],
      ['col-filter-fund', 'filter-fund', 'change'],
      ['col-filter-type', 'filter-type', 'change'],
      ['col-filter-search', 'filter-search', 'input'],
      ['col-filter-min-amount', 'filter-min-amount', 'input'],
      ['mob-filter-fund', 'filter-fund', 'change'],
      ['mob-filter-type', 'filter-type', 'change'],
      ['mob-filter-search', 'filter-search', 'input'],
      ['mob-filter-min-amount', 'filter-min-amount', 'input'],
    ];
    syncPairs.forEach(([colId, mainId, ev]) => {
      const colEl = document.getElementById(colId);
      const mainEl = document.getElementById(mainId);
      if (!colEl || !mainEl) return;
      colEl.addEventListener(ev, (e) => {
        mainEl.value = colEl.value;
        syncPairs.forEach(([otherId, otherMain]) => {
          if (otherMain === mainId && otherId !== colId) {
            const otherEl = document.getElementById(otherId);
            if (otherEl) otherEl.value = mainEl.value;
          }
        });
        updateTableHeaderIndicators();
        updateFilterBadge();
        state.page = 1;
        if (ev === 'input') {
          if (e && e.isComposing) return;
          scheduleFilterSearch(false);
        } else {
          scheduleFilterSearch(true, mainId !== 'filter-sort');
        }
      });
      if (ev === 'input') {
        colEl.addEventListener('compositionend', () => {
          mainEl.value = colEl.value;
          updateTableHeaderIndicators();
          updateFilterBadge();
          state.page = 1;
          scheduleFilterSearch(false);
        });
        colEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            mainEl.value = colEl.value;
            state.page = 1;
            scheduleFilterSearch(true);
          }
        });
      }
      mainEl.addEventListener(ev, () => {
        colEl.value = mainEl.value;
        updateTableHeaderIndicators();
      });
    });
    document.getElementById('btn-col-reset')?.addEventListener('click', () => {
      document.getElementById('btn-reset-filters').click();
    });
    document.getElementById('mob-filter-reset')?.addEventListener('click', () => {
      document.getElementById('btn-reset-filters').click();
    });
    document.getElementById('tx-select-all-mobile')?.addEventListener('change', (e) => {
      const mainCb = document.getElementById('tx-select-all');
      if (mainCb) {
        mainCb.checked = e.target.checked;
        mainCb.dispatchEvent(new Event('change'));
      }
    });
    updateTableHeaderIndicators();
    function renderTxPageSizeSelect() {
      const el = document.getElementById('tx-page-size');
      if (!el) return;
      const opts = Array.isArray(state.pageSizeOptions) && state.pageSizeOptions.length ? state.pageSizeOptions : [20, 50, 100];
      el.innerHTML = opts.map(n => '<option value="' + n + '">' + n + ' dòng / trang</option>').join('');
      if (!opts.includes(state.pageSize)) state.pageSize = opts[0];
      el.value = String(state.pageSize);
    }
    const pageSizeEl = document.getElementById('tx-page-size');
    if (pageSizeEl) {
      renderTxPageSizeSelect();
      pageSizeEl.addEventListener('change', () => {
        const v = Number(pageSizeEl.value);
        if ((state.pageSizeOptions || [20, 50, 100]).includes(v)) {
          state.pageSize = v;
          try { localStorage.setItem('cake_tx_page_size', String(v)); } catch {}
          state.page = 1;
          loadDashboard({ includeAnalytics: false });
        }
      });
    }
    document.getElementById('btn-prev-page').addEventListener('click', () => { if (state.page > 1) { state.page--; loadDashboard({ includeAnalytics: false }); } });
    document.getElementById('btn-next-page').addEventListener('click', () => { if (state.page < state.totalPages) { state.page++; loadDashboard({ includeAnalytics: false }); } });
    const btnLoadMoreTx = document.getElementById('btn-load-more-tx');
    if (btnLoadMoreTx) {
      btnLoadMoreTx.addEventListener('click', () => { loadMoreTransactions(); });
    }
    const txScrollSentinel = document.getElementById('tx-scroll-sentinel');
    if (txScrollSentinel && typeof IntersectionObserver === 'function') {
      const txObserver = new IntersectionObserver((entries) => {
        if (!entries || !entries.some((e) => e.isIntersecting)) return;
        const dashTab = document.getElementById('tab-dashboard');
        if (dashTab && dashTab.classList.contains('hidden')) return;
        if (!state.txLoadingMore && state.transactions.length > 0 && state.page < state.totalPages) {
          loadMoreTransactions();
        }
      }, { rootMargin: '220px' });
      txObserver.observe(txScrollSentinel);
    }
    document.getElementById('btn-refresh').addEventListener('click', () => Promise.all([loadSources(), loadDashboard()]));
    document.getElementById('btn-scan-all').addEventListener('click', () => {
      enqueueJob({
        title: 'Quét tất cả quỹ',
        total: 1,
        detail: 'Đang quét toàn bộ quỹ đang bật...',
        runner: async (job) => {
          const res = await api('/api/scan', {
            method: 'POST',
            timeoutMs: 60000,
            signal: job.controller.signal,
          });
          job.done = 1;
          job.okCount = 1;
          const scanList = Array.isArray(res?.results) ? res.results : [];
          let totalNew = 0;
          let okFunds = 0;
          let skipFunds = 0;
          let errFunds = 0;
          for (const r of scanList) {
            const added = Number(r?.insertedCount || 0);
            totalNew += added;
            const sObj = state.sources.find((s) => Number(s.id) === Number(r?.sourceId));
            const fLabel = sObj ? ('#' + (sObj.code || sObj.job_no || sObj.id) + ' ' + (sObj.alias_name || sObj.encoded_id)) : ('Quỹ #' + (r?.sourceId || '?'));
            if (r?.ok === false || r?.error) {
              errFunds++;
              job.items.push({ label: fLabel, status: 'error', detail: String(r?.error || 'Lỗi quét quỹ') });
            } else if (r?.skipped) {
              skipFunds++;
              job.items.push({ label: fLabel, status: 'skip', detail: String(r?.reason || 'Chưa đến chu kỳ quét') });
            } else {
              okFunds++;
              job.items.push({ label: fLabel, status: 'ok', detail: added > 0 ? ('+' + added + ' giao dịch mới') : 'Đã quét (0 GD mới)' });
            }
          }
          if (scanList.length) {
            job.okCount = okFunds;
            job.skipCount = skipFunds;
            job.failCount = errFunds;
          }
          job.detail = 'Hoàn tất (+' + totalNew + ' giao dịch mới)';
          toast('Quét tất cả quỹ hoàn tất! (+' + totalNew + ' giao dịch mới)');
        },
        onFinish: async () => {
          await Promise.all([loadSources(), loadDashboard()]);
        },
      });
    });
    document.getElementById('btn-export-csv').addEventListener('click', async () => {
      try {
        const p = getFilterParams();
        const res = await fetch('/api/export/csv?' + p.toString(), {
          headers: { Authorization: 'Bearer ' + TOKEN },
        });
        if (res.status === 401) {
          logout('Phiên đăng nhập đã hết hạn.');
          return;
        }
        if (!res.ok) throw new Error('Không thể xuất CSV');
        const blob = await res.blob();
        const disp = res.headers.get('Content-Disposition') || '';
        const m = disp.match(/filename="([^"]+)"/i);
        const now = new Date(Date.now() + 7 * 60 * 60 * 1000);
        const pad = (n) => String(n).padStart(2, '0');
        const fallbackName = 'cake-statement-' + now.getUTCFullYear() + '-' + pad(now.getUTCMonth() + 1) + '-' + pad(now.getUTCDate()) + '_' + pad(now.getUTCHours()) + '-' + pad(now.getUTCMinutes()) + '-' + pad(now.getUTCSeconds()) + '.csv';
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = (m && m[1]) ? m[1] : fallbackName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(blobUrl);
      } catch (e) { toast(e.message, true); }
    });
    document.getElementById('doughnut-mode-expense').addEventListener('click', () => { state.doughnutMode = 'expense'; renderCharts(); });
    document.getElementById('doughnut-mode-income').addEventListener('click', () => { state.doughnutMode = 'income'; renderCharts(); });
    document.getElementById('fund-quick-select')?.addEventListener('change', (e) => {
      const mainSelect = document.getElementById('filter-fund');
      if (mainSelect && !mainSelect.disabled) {
        mainSelect.value = e.target.value;
        mainSelect.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    document.getElementById('fund-chart-mode-flow')?.addEventListener('click', () => { state.fundChartMode = 'flow'; renderByFundChart(); });
    document.getElementById('fund-chart-mode-balance')?.addEventListener('click', () => { state.fundChartMode = 'balance'; renderByFundChart(); });



    function updateResendButtonLabel() {
      const btn = document.getElementById('btn-open-resend');
      const delBtn = document.getElementById('btn-open-bulk-delete');
      const count = state.selectedTxIds.size;
      if (btn) btn.textContent = count > 0 ? 'Gửi lại (' + count + ')' : 'Gửi lại';
      if (delBtn) delBtn.textContent = count > 0 ? 'Xóa (' + count + ')' : 'Xóa';
    }

    const closeBulkDeleteModal = () => {
      document.getElementById('tx-delete-modal')?.classList.add('hidden');
    };
    document.getElementById('btn-close-delete-modal')?.addEventListener('click', closeBulkDeleteModal);
    document.getElementById('btn-cancel-delete-modal')?.addEventListener('click', closeBulkDeleteModal);

    function syncBulkDeleteSummary() {
      const clearFundCb = document.getElementById('bulk-delete-clear-fund');
      const summary = document.getElementById('bulk-delete-summary');
      const fundFilter = document.getElementById('filter-fund')?.value;
      const src = fundFilter && fundFilter !== 'all'
        ? state.sources.find((s) => Number(s.id) === Number(fundFilter))
        : null;
      if (clearFundCb?.checked && src) {
        summary.textContent = 'Sẽ xóa toàn bộ giao dịch của quỹ "' + (src.alias_name || ('Quỹ #' + src.id)) + '".';
      } else {
        summary.textContent = 'Đang chọn ' + state.selectedTxIds.size + ' giao dịch để xóa.';
      }
    }

    document.getElementById('bulk-delete-clear-fund')?.addEventListener('change', (e) => {
      if (e.target.checked) {
        const resetCb = document.getElementById('bulk-delete-reset-sync');
        if (resetCb) resetCb.checked = true;
      }
      syncBulkDeleteSummary();
    });

    document.getElementById('btn-open-bulk-delete')?.addEventListener('click', () => {
      const fundFilter = document.getElementById('filter-fund')?.value;
      const src = fundFilter && fundFilter !== 'all'
        ? state.sources.find((s) => Number(s.id) === Number(fundFilter))
        : null;
      if (!state.selectedTxIds.size && !src) {
        toast('Hãy tích chọn giao dịch cần xóa hoặc lọc theo 1 quỹ cụ thể.', true);
        return;
      }
      const clearWrap = document.getElementById('bulk-delete-clear-fund-wrap');
      const clearCb = document.getElementById('bulk-delete-clear-fund');
      const resetCb = document.getElementById('bulk-delete-reset-sync');
      if (src) {
        clearWrap?.classList.remove('hidden');
        document.getElementById('bulk-delete-fund-name').textContent = src.alias_name || ('Quỹ #' + src.id);
        clearCb.checked = state.selectedTxIds.size === 0;
        resetCb.checked = clearCb.checked;
      } else {
        clearWrap?.classList.add('hidden');
        clearCb.checked = false;
        resetCb.checked = false;
      }
      syncBulkDeleteSummary();
      document.getElementById('tx-delete-modal')?.classList.remove('hidden');
    });

    document.getElementById('btn-confirm-bulk-delete')?.addEventListener('click', async () => {
      const confirmBtn = document.getElementById('btn-confirm-bulk-delete');
      const clearAll = Boolean(document.getElementById('bulk-delete-clear-fund')?.checked);
      const resetSync = Boolean(document.getElementById('bulk-delete-reset-sync')?.checked);
      const fundFilter = document.getElementById('filter-fund')?.value;
      const payload = clearAll && fundFilter && fundFilter !== 'all'
        ? { clear_all: true, source_id: Number(fundFilter), reset_sync: resetSync }
        : { ids: [...state.selectedTxIds], reset_sync: resetSync };

      if (!payload.clear_all && (!payload.ids || !payload.ids.length)) {
        toast('Vui lòng chọn ít nhất 1 giao dịch.', true);
        return;
      }
      if (payload.clear_all && !confirm('Chắc chắn xóa TOÀN BỘ giao dịch của quỹ đang lọc? Hành động này không thể hoàn tác.')) {
        return;
      }

      confirmBtn.disabled = true;
      try {
        const res = await api('/api/transactions/delete-bulk', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        state.selectedTxIds.clear();
        const selAll = document.getElementById('tx-select-all');
        const selAllMob = document.getElementById('tx-select-all-mobile');
        if (selAll) selAll.checked = false;
        if (selAllMob) selAllMob.checked = false;
        updateResendButtonLabel();
        closeBulkDeleteModal();
        toast(
          'Đã xóa ' + Number(res.deleted_count || 0) + ' giao dịch' +
          (res.reset_sync ? ' và đặt lại đồng bộ quỹ. Bấm Quét ngay để bot pull lại.' : '.')
        );
        await loadDashboard();
      } catch (err) {
        toast(err.message || 'Không thể xóa giao dịch.', true);
      } finally {
        confirmBtn.disabled = false;
      }
    });

    const closeDedupeModal = () => {
      document.getElementById('tx-dedupe-modal')?.classList.add('hidden');
    };
    document.getElementById('btn-close-dedupe-modal')?.addEventListener('click', closeDedupeModal);
    document.getElementById('btn-cancel-dedupe-modal')?.addEventListener('click', closeDedupeModal);

    let lastDedupeCount = 0;
    function getDedupeScope() {
      const fundFilter = document.getElementById('filter-fund')?.value;
      if (fundFilter && fundFilter !== 'all') {
        const src = state.sources.find((s) => Number(s.id) === Number(fundFilter));
        return { sourceId: Number(fundFilter), label: src ? (src.alias_name || ('Quỹ #' + src.id)) : ('Quỹ #' + fundFilter) };
      }
      return { sourceId: null, label: 'Tất cả các quỹ' };
    }

    async function runDedupeRequest(dryRun) {
      const scope = getDedupeScope();
      const matchMode = document.getElementById('dedupe-match-mode')?.value === 'loose' ? 'loose' : 'strict';
      const previewBtn = document.getElementById('btn-preview-dedupe');
      const confirmBtn = document.getElementById('btn-confirm-dedupe');
      const resultBox = document.getElementById('dedupe-result-box');
      const summaryEl = document.getElementById('dedupe-result-summary');
      const sampleEl = document.getElementById('dedupe-sample-list');

      previewBtn.disabled = true;
      confirmBtn.disabled = true;
      try {
        const res = await api('/api/transactions/dedupe', {
          method: 'POST',
          body: JSON.stringify({
            source_id: scope.sourceId,
            match_mode: matchMode,
            dry_run: dryRun,
          }),
        });
        resultBox.classList.remove('hidden');
        if (dryRun) {
          lastDedupeCount = Number(res.duplicate_count || 0);
          summaryEl.textContent =
            'Đã quét ' + Number(res.total_scanned || 0) + ' giao dịch • Phát hiện ' +
            lastDedupeCount + ' bản trùng' +
            (Number(res.rehashed_count || 0) > 0 ? ' • ' + Number(res.rehashed_count) + ' hash cũ cần chuẩn hóa' : '') + '.';
          const samples = Array.isArray(res.sample_duplicates) ? res.sample_duplicates : [];
          sampleEl.innerHTML = samples.length
            ? samples.map((x) =>
                '<div class="p-1.5 rounded-lg bg-white border border-slate-200">' +
                '<span class="font-semibold text-rose-600">Xóa #' + Number(x.id) + '</span> → giữ #' + Number(x.kept_id) +
                ' • ' + esc(x.tx_time_str) + ' • ' + fmtVND(x.amount) + ' • ' + esc(x.description) +
                '</div>'
              ).join('') + (lastDedupeCount > samples.length ? '<div class="text-slate-400 pt-1">... và ' + (lastDedupeCount - samples.length) + ' giao dịch trùng khác.</div>' : '')
            : '<div class="text-emerald-700">Không có giao dịch trùng nào!</div>';
          confirmBtn.disabled = lastDedupeCount === 0 && Number(res.rehashed_count || 0) === 0;
          confirmBtn.textContent = lastDedupeCount > 0 ? 'Xác nhận dọn ' + lastDedupeCount + ' bản trùng' : 'Chuẩn hóa hash';
        } else {
          lastDedupeCount = 0;
          closeDedupeModal();
          toast(
            'Đã xóa ' + Number(res.deleted_count || 0) + ' giao dịch trùng' +
            (Number(res.rehashed_count || 0) > 0 ? ' và chuẩn hóa ' + Number(res.rehashed_count) + ' tx_hash.' : '.')
          );
          await loadDashboard();
        }
      } catch (err) {
        toast(err.message || 'Không thể kiểm tra/dọn trùng.', true);
      } finally {
        previewBtn.disabled = false;
      }
    }

    document.getElementById('btn-open-dedupe')?.addEventListener('click', () => {
      const scope = getDedupeScope();
      document.getElementById('dedupe-scope-label').textContent = 'Phạm vi: ' + scope.label;
      document.getElementById('dedupe-result-box').classList.add('hidden');
      document.getElementById('dedupe-sample-list').innerHTML = '';
      document.getElementById('btn-confirm-dedupe').disabled = true;
      document.getElementById('btn-confirm-dedupe').textContent = 'Xác nhận dọn';
      document.getElementById('tx-dedupe-modal')?.classList.remove('hidden');
      runDedupeRequest(true);
    });

    document.getElementById('dedupe-match-mode')?.addEventListener('change', () => {
      runDedupeRequest(true);
    });
    document.getElementById('btn-preview-dedupe')?.addEventListener('click', () => {
      runDedupeRequest(true);
    });
    document.getElementById('btn-confirm-dedupe')?.addEventListener('click', async () => {
      if (lastDedupeCount > 0 && !confirm('Xác nhận xóa ' + lastDedupeCount + ' giao dịch trùng? (Hệ thống luôn giữ bản ghi có ghi chú / đã thông báo / ID cũ nhất.)')) {
        return;
      }
      await runDedupeRequest(false);
    });

    window.toggleTxSelect = (id, checked) => {
      if (checked) state.selectedTxIds.add(Number(id));
      else state.selectedTxIds.delete(Number(id));
      updateResendButtonLabel();
    };

    document.getElementById('tx-select-all').addEventListener('change', (e) => {
      const checked = e.target.checked;
      document.querySelectorAll('.tx-select-cb').forEach(cb => {
        cb.checked = checked;
        const id = Number(cb.value);
        if (checked) state.selectedTxIds.add(id);
        else state.selectedTxIds.delete(id);
      });
      updateResendButtonLabel();
    });

    function sourceHasTelegram(src) {
      if (!src) return false;
      if (Array.isArray(src.notify_targets) && src.notify_targets.length > 0) return true;
      return String(src.notify_chat_ids || src.chat_id || '')
        .split(/[\s,;]+/)
        .some((x) => /^-?\d+$/.test(x.trim()));
    }

    function sourceHasWebhook(src) {
      return Boolean(src && src.webhook_url && String(src.webhook_url).trim());
    }

    function openResendModal(ids) {
      if (!ids || !ids.length) {
        toast('Hãy tích chọn ít nhất 1 giao dịch hoặc bấm nút Gửi ở từng dòng.', true);
        return;
      }
      state.resendIds = ids.slice(0, 500);

      const sourceIds = new Set();
      for (const txId of state.resendIds) {
        const tx = state.transactions.find((x) => Number(x.id) === Number(txId));
        if (tx && tx.source_id) sourceIds.add(Number(tx.source_id));
      }
      const matchedSources = [...sourceIds]
        .map((sid) => state.sources.find((s) => Number(s.id) === sid))
        .filter(Boolean);
      const activeFundFilter = document.getElementById('filter-fund')?.value;
      const sourcesToCheck = matchedSources.length
        ? matchedSources
        : (activeFundFilter && activeFundFilter !== 'all' ? state.sources.filter((s) => Number(s.id) === Number(activeFundFilter)) : state.sources);

      const hasTele = sourcesToCheck.some(sourceHasTelegram);
      const hasWebhook = sourcesToCheck.some(sourceHasWebhook);

      const chSelect = document.getElementById('resend-channel');
      const targetSelect = document.getElementById('resend-target');
      const options = [];
      if (hasTele && hasWebhook) {
        options.push({ value: 'all', label: 'Cả Telegram & Webhook' });
        options.push({ value: 'telegram', label: 'Chỉ Telegram' });
        options.push({ value: 'webhook', label: 'Chỉ Webhook của quỹ' });
      } else if (hasWebhook) {
        options.push({ value: 'webhook', label: 'Webhook của quỹ' });
      } else if (hasTele) {
        options.push({ value: 'telegram', label: 'Telegram' });
      } else {
        options.push({ value: 'telegram', label: 'Telegram (nhập Chat ID thủ công)' });
      }
      chSelect.innerHTML = options.map((o) => '<option value="' + o.value + '">' + o.label + '</option>').join('');
      chSelect.value = options[0].value;
      if (!hasTele && !hasWebhook) {
        targetSelect.value = 'custom';
      } else if (targetSelect.value === 'custom' && hasTele) {
        targetSelect.value = 'source';
      }
      syncResendModalVisibility();

      state.activeResendJobId = null;
      state.lastResendRetryIds = [];
      document.getElementById('resend-config-wrap').classList.remove('hidden');
      document.getElementById('resend-progress-wrap').classList.add('hidden');
      document.getElementById('resend-progress-log').innerHTML = '';
      document.getElementById('btn-submit-resend').classList.remove('hidden');
      document.getElementById('btn-submit-resend').disabled = false;
      document.getElementById('btn-retry-resend').classList.add('hidden');
      document.getElementById('btn-bg-resend').classList.add('hidden');
      document.getElementById('btn-stop-resend').classList.add('hidden');
      document.getElementById('btn-cancel-resend-modal').classList.remove('hidden');
      document.getElementById('btn-cancel-resend-modal').textContent = 'Hủy';
      document.getElementById('btn-cancel-resend-modal').disabled = false;

      document.getElementById('resend-count-label').textContent = 'Đang chọn ' + state.resendIds.length + ' giao dịch';
      document.getElementById('tx-resend-modal').classList.remove('hidden');
    }

    window.openResendSingle = (id) => openResendModal([Number(id)]);
    document.getElementById('btn-open-resend').addEventListener('click', () => {
      openResendModal([...state.selectedTxIds]);
    });

    const hideResendModalOnly = () => {
      document.getElementById('tx-resend-modal').classList.add('hidden');
    };
    const closeResendModal = () => {
      const job = state.activeResendJobId ? state.jobs.find((j) => j.id === state.activeResendJobId) : null;
      if (job && (job.status === 'running' || job.status === 'queued')) {
        state.jobDrawerOpen = true;
        renderJobDock();
        hideResendModalOnly();
        toast('Tác vụ gửi vẫn tiếp tục chạy ngầm theo hàng đợi.');
        return;
      }
      hideResendModalOnly();
    };
    document.getElementById('btn-close-resend-modal').addEventListener('click', closeResendModal);
    document.getElementById('btn-cancel-resend-modal').addEventListener('click', closeResendModal);
    document.getElementById('btn-bg-resend').addEventListener('click', () => {
      state.jobDrawerOpen = true;
      renderJobDock();
      hideResendModalOnly();
    });
    document.getElementById('btn-stop-resend').addEventListener('click', () => {
      if (!state.activeResendJobId) return;
      window.stopJob(state.activeResendJobId);
      const stopBtn = document.getElementById('btn-stop-resend');
      stopBtn.disabled = true;
      stopBtn.textContent = 'Đang dừng...';
    });

    function syncResendModalVisibility() {
      const ch = document.getElementById('resend-channel').value;
      const v = document.getElementById('resend-target').value;
      document.getElementById('resend-target-wrap').classList.toggle('hidden', ch === 'webhook');
      const showCustom = ch !== 'webhook' && (v === 'custom' || (v === 'self' && ROLE === 'admin'));
      document.getElementById('resend-custom-wrap').classList.toggle('hidden', !showCustom);
    }
    document.getElementById('resend-channel').addEventListener('change', syncResendModalVisibility);
    document.getElementById('resend-target').addEventListener('change', syncResendModalVisibility);

    function startResendJob(ids, { channel, target, customChatId, isRetry = false } = {}) {
      if (!ids || !ids.length) return;

      const configWrap = document.getElementById('resend-config-wrap');
      const progressWrap = document.getElementById('resend-progress-wrap');
      const statusEl = document.getElementById('resend-progress-status');
      const pctEl = document.getElementById('resend-progress-pct');
      const barEl = document.getElementById('resend-progress-bar');
      const doneEl = document.getElementById('resend-stat-done');
      const okEl = document.getElementById('resend-stat-ok');
      const skipEl = document.getElementById('resend-stat-skip');
      const failEl = document.getElementById('resend-stat-fail');
      const logEl = document.getElementById('resend-progress-log');
      const submitBtn = document.getElementById('btn-submit-resend');
      const retryBtn = document.getElementById('btn-retry-resend');
      const bgBtn = document.getElementById('btn-bg-resend');
      const stopBtn = document.getElementById('btn-stop-resend');
      const cancelBtn = document.getElementById('btn-cancel-resend-modal');

      // Tự động lọc trước các giao dịch thuộc quỹ chưa cấu hình kênh gửi tương ứng -> đưa sang Skip
      const sendIds = [];
      const preSkippedItems = [];
      for (const txId of ids) {
        const tx = state.transactions.find((x) => Number(x.id) === Number(txId));
        const src = tx?.source_id ? state.sources.find((s) => Number(s.id) === Number(tx.source_id)) : null;
        if (src) {
          const hasWh = sourceHasWebhook(src);
          const hasTele = sourceHasTelegram(src);
          if (channel === 'webhook' && !hasWh) {
            preSkippedItems.push({ txId, reason: 'Bỏ qua (quỹ chưa bật Webhook)' });
            continue;
          }
          if (channel === 'all' && !hasWh && !hasTele) {
            preSkippedItems.push({ txId, reason: 'Bỏ qua (chưa bật Tele/Webhook)' });
            continue;
          }
        }
        sendIds.push(txId);
      }

      document.getElementById('resend-count-label').textContent = (isRetry ? 'Thử lại ' : 'Đang chọn ') + ids.length + ' giao dịch';
      configWrap.classList.add('hidden');
      progressWrap.classList.remove('hidden');
      submitBtn.classList.add('hidden');
      retryBtn.classList.add('hidden');
      bgBtn.classList.remove('hidden');
      stopBtn.classList.remove('hidden');
      stopBtn.disabled = false;
      stopBtn.textContent = 'Dừng gửi';
      cancelBtn.classList.add('hidden');
      logEl.innerHTML = '';

      const total = ids.length;
      const channelLabel = channel === 'webhook' ? 'Webhook' : (channel === 'telegram' ? 'Telegram' : 'Telegram & Webhook');
      let teleSentCount = 0;
      let whSentCount = 0;

      const appendLogRow = (txId, kind, detailText) => {
        const tx = state.transactions.find((x) => Number(x.id) === Number(txId));
        const amtText = tx ? ((tx.tx_type === 'income' ? '+' : '-') + fmtVND(Math.abs(Number(tx.amount || 0)))) : '';
        const row = document.createElement('div');
        const cls = kind === 'ok'
          ? 'bg-emerald-50 text-emerald-800'
          : (kind === 'skip' ? 'bg-slate-100 text-slate-600' : 'bg-rose-50 text-rose-800');
        const icon = kind === 'ok' ? '✓' : (kind === 'skip' ? '⏭' : '✕');
        row.className = 'flex items-center justify-between gap-2 px-2 py-1 rounded-lg ' + cls;
        row.innerHTML = '<span class="truncate">' + icon + ' #' + txId + (amtText ? ' • ' + esc(amtText) : '') + '</span>'
          + '<span class="shrink-0 text-[10px] opacity-85">' + esc(detailText) + '</span>';
        logEl.prepend(row);
      };

      const renderModalProgress = (job, finished = false) => {
        if (state.activeResendJobId !== job.id) return;
        const pct = total > 0 ? Math.round((job.done / total) * 100) : 100;
        pctEl.textContent = pct + '%';
        barEl.style.width = pct + '%';
        doneEl.textContent = job.done + ' / ' + total;
        okEl.textContent = String(job.okCount);
        if (skipEl) skipEl.textContent = String(job.skipCount || 0);
        failEl.textContent = String(job.failCount);
        if (!finished) {
          statusEl.textContent = job.status === 'queued'
            ? 'Đang chờ tác vụ trước hoàn tất...'
            : ('Đang gửi (' + channelLabel + ')...');
          barEl.className = 'h-full bg-amber-500 transition-all duration-200';
        } else if (job.aborted && job.done < total) {
          statusEl.textContent = 'Đã dừng (' + job.done + '/' + total + ' giao dịch)';
          barEl.className = 'h-full bg-slate-500 transition-all duration-200';
        } else if (job.failCount === 0) {
          const skipTxt = job.skipCount > 0 ? (', bỏ qua ' + job.skipCount) : '';
          statusEl.textContent = 'Hoàn tất: ' + job.okCount + ' thành công' + skipTxt + '!';
          barEl.className = 'h-full bg-emerald-500 transition-all duration-200';
        } else if (job.okCount === 0) {
          statusEl.textContent = 'Gửi thất bại (' + job.failCount + ' lỗi' + (job.skipCount ? ', bỏ qua ' + job.skipCount : '') + ')';
          barEl.className = 'h-full bg-rose-500 transition-all duration-200';
        } else {
          statusEl.textContent = 'Hoàn tất: ' + job.okCount + ' thành công' + (job.skipCount ? ', bỏ qua ' + job.skipCount : '') + ', ' + job.failCount + ' lỗi';
          barEl.className = 'h-full bg-amber-500 transition-all duration-200';
        }
      };

      const sendBatchWithAutoRetry = async (batchIds, signal) => {
        let lastErr = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          try {
            const res = await api('/api/transactions/resend', {
              method: 'POST',
              timeoutMs: 30000,
              signal,
              body: JSON.stringify({
                tx_ids: batchIds,
                channel,
                target,
                target_chat_id: customChatId,
              }),
            });
            return { ok: true, res, retried: attempt > 0 };
          } catch (err) {
            if (signal?.aborted || err?.name === 'AbortError') throw err;
            lastErr = err?.message || 'Lỗi mạng';
          }
          if (attempt === 0 && !signal?.aborted) {
            await new Promise((r) => setTimeout(r, 850));
          }
        }
        return { ok: false, res: null, errMsg: lastErr || 'Thất bại' };
      };

      const firstTxObj = state.transactions.find((x) => Number(x.id) === Number(ids[0]));
      const createdJob = enqueueJob({
        title: (isRetry ? 'Thử lại ' : 'Gửi lại ') + total + ' GD (' + channelLabel + ')',
        sourceId: firstTxObj?.source_id ? Number(firstTxObj.source_id) : ((document.getElementById('filter-fund')?.value && document.getElementById('filter-fund').value !== 'all') ? Number(document.getElementById('filter-fund').value) : null),
        total,
        detail: 'Chuẩn bị gửi...',
        retryFn: (prevJob) => {
          const retryTargets = [...new Set([...(prevJob.failedIds || []), ...(prevJob.pendingIds || [])])];
          if (!retryTargets.length) return;
          document.getElementById('tx-resend-modal').classList.remove('hidden');
          startResendJob(retryTargets, { channel, target, customChatId, isRetry: true });
        },
        runner: async (job) => {
          const pushResendItem = (txId, st, msg) => {
            const txObj = state.transactions.find((x) => Number(x.id) === Number(txId));
            const amtTxt = txObj ? ((txObj.tx_type === 'income' ? '+' : '-') + fmtVND(Math.abs(Number(txObj.amount || 0)))) : '';
            job.items.push({ label: '#' + txId + (amtTxt ? ' · ' + amtTxt : ''), status: st === 'err' ? 'error' : st, detail: String(msg || '') });
          };
          for (const sk of preSkippedItems) {
            job.done++;
            job.skipCount++;
            appendLogRow(sk.txId, 'skip', sk.reason);
            pushResendItem(sk.txId, 'skip', sk.reason);
          }
          job.detail = 'Thành công ' + job.okCount + (job.skipCount ? ' • Bỏ qua ' + job.skipCount : '') + ' • Lỗi ' + job.failCount;
          job.pendingIds = [...sendIds];
          renderModalProgress(job, false);
          renderJobDock();
          if (!sendIds.length) return;

          const RESEND_BATCH_SIZE = 8;
          const batches = [];
          for (let i = 0; i < sendIds.length; i += RESEND_BATCH_SIZE) {
            batches.push(sendIds.slice(i, i + RESEND_BATCH_SIZE));
          }
          const CONCURRENCY = Math.min(2, batches.length);
          let cursor = 0;
          await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
            while (cursor < batches.length && !job.aborted) {
              const batchIds = batches[cursor++];
              const batchSet = new Set(batchIds.map((x) => Number(x)));
              job.pendingIds = job.pendingIds.filter((x) => !batchSet.has(Number(x)));
              try {
                const outcome = await sendBatchWithAutoRetry(batchIds, job.controller.signal);
                if (outcome.ok && outcome.res) {
                  const res = outcome.res;
                  const resultList = Array.isArray(res.results) ? res.results : null;
                  if (resultList && resultList.length) {
                    const resultMap = new Map();
                    for (const item of resultList) {
                      resultMap.set(Number(item.id), item);
                    }
                    teleSentCount += Number(res.telegram_sent_count || 0);
                    whSentCount += Number(res.webhook_sent_count || 0);
                    for (const txId of batchIds) {
                      job.done++;
                      const it = resultMap.get(Number(txId));
                      if (it && it.status === 'ok') {
                        job.okCount++;
                        const sentVia = [];
                        if (it.telegram_sent) sentVia.push('Tele');
                        if (it.webhook_sent) sentVia.push('Webhook');
                        const tag = (sentVia.length ? sentVia.join(' + ') : channelLabel) + (outcome.retried ? ' (thử lại OK)' : '');
                        appendLogRow(txId, 'ok', tag);
                        pushResendItem(txId, 'ok', tag);
                      } else if (it && it.status === 'skip') {
                        job.skipCount++;
                        const skipMsg = it.error || 'Bỏ qua (chưa cấu hình kênh)';
                        appendLogRow(txId, 'skip', skipMsg);
                        pushResendItem(txId, 'skip', skipMsg);
                      } else {
                        job.failCount++;
                        job.failedIds.push(txId);
                        const errRaw = it?.error || (Array.isArray(res.errors) && res.errors[0]) || 'Thất bại';
                        const cleanErr = String(errRaw).replace(/^#\d+:\s*/, '');
                        appendLogRow(txId, 'err', cleanErr);
                        pushResendItem(txId, 'err', cleanErr);
                      }
                    }
                  } else {
                    teleSentCount += Number(res.telegram_sent_count || 0);
                    whSentCount += Number(res.webhook_sent_count || 0);
                    let remOk = Number(res.sent_count || 0);
                    let remSkip = Number(res.skipped_count || 0);
                    const fallbackErr = String((Array.isArray(res.errors) && res.errors[0]) || 'Thất bại').replace(/^#\d+:\s*/, '');
                    for (const txId of batchIds) {
                      job.done++;
                      if (remOk > 0) {
                        remOk--;
                        job.okCount++;
                        const tag = channelLabel + (outcome.retried ? ' (thử lại OK)' : '');
                        appendLogRow(txId, 'ok', tag);
                        pushResendItem(txId, 'ok', tag);
                      } else if (remSkip > 0) {
                        remSkip--;
                        job.skipCount++;
                        appendLogRow(txId, 'skip', 'Bỏ qua (chưa cấu hình kênh)');
                        pushResendItem(txId, 'skip', 'Bỏ qua (chưa cấu hình kênh)');
                      } else {
                        job.failCount++;
                        job.failedIds.push(txId);
                        appendLogRow(txId, 'err', fallbackErr);
                        pushResendItem(txId, 'err', fallbackErr);
                      }
                    }
                  }
                } else {
                  const cleanErr = String(outcome.errMsg || 'Thất bại').replace(/^#\d+:\s*/, '');
                  for (const txId of batchIds) {
                    job.done++;
                    job.failCount++;
                    job.failedIds.push(txId);
                    appendLogRow(txId, 'err', cleanErr);
                    pushResendItem(txId, 'err', cleanErr);
                  }
                }
              } catch (err) {
                const isAbort = job.aborted || err?.name === 'AbortError';
                const errMsg = isAbort ? 'Đã dừng' : (err?.message || 'Lỗi mạng');
                for (const txId of batchIds) {
                  job.done++;
                  if (!isAbort) job.failCount++;
                  job.failedIds.push(txId);
                  appendLogRow(txId, 'err', errMsg);
                  pushResendItem(txId, 'err', errMsg);
                }
              }
              job.detail = 'Thành công ' + job.okCount + (job.skipCount ? ' • Bỏ qua ' + job.skipCount : '') + ' • Lỗi ' + job.failCount;
              renderModalProgress(job, false);
              renderJobDock();
            }
          }));
        },
        onFinish: async (job) => {
          const retryTargets = [...new Set([...(job.failedIds || []), ...(job.pendingIds || [])])];
          state.lastResendRetryIds = retryTargets;
          state.lastResendRetryOpts = { channel, target, customChatId };
          renderModalProgress(job, true);
          if (state.activeResendJobId === job.id) {
            bgBtn.classList.add('hidden');
            stopBtn.classList.add('hidden');
            cancelBtn.classList.remove('hidden');
            cancelBtn.disabled = false;
            cancelBtn.textContent = 'Đóng';
            if (retryTargets.length > 0) {
              retryBtn.classList.remove('hidden');
              retryBtn.textContent = 'Thử lại lỗi (' + retryTargets.length + ')';
            } else {
              retryBtn.classList.add('hidden');
            }
          }
          if (job.okCount > 0) {
            state.selectedTxIds.clear();
            const selectAll = document.getElementById('tx-select-all');
            if (selectAll) selectAll.checked = false;
            const selectAllMob = document.getElementById('tx-select-all-mobile');
            if (selectAllMob) selectAllMob.checked = false;
            document.querySelectorAll('.tx-select-cb').forEach((cb) => { cb.checked = false; });
            updateResendButtonLabel();
          }
          const skipNote = job.skipCount > 0 ? (' • bỏ qua ' + job.skipCount + ' GD chưa có kênh') : '';
          if (job.aborted) {
            toast('Đã dừng gửi (' + job.okCount + ' thành công' + skipNote + ').');
          } else if (!job.okCount && job.skipCount > 0 && !job.failCount) {
            toast('Đã bỏ qua ' + job.skipCount + '/' + total + ' giao dịch vì quỹ chưa cấu hình kênh gửi.');
          } else if (!job.okCount) {
            toast('Gửi thất bại ' + job.failCount + '/' + total + ' giao dịch.', true);
          } else {
            const failSuffix = job.failCount ? ' (' + job.failCount + ' lỗi)' : '';
            let msg = '';
            if (channel === 'webhook') {
              msg = 'Đã gửi ' + job.okCount + ' giao dịch qua Webhook' + skipNote + '!' + failSuffix;
            } else if (channel === 'telegram') {
              msg = 'Đã gửi ' + job.okCount + ' giao dịch qua Telegram' + skipNote + '!' + failSuffix;
            } else {
              const parts = [];
              if (teleSentCount > 0) parts.push('Telegram: ' + teleSentCount);
              if (whSentCount > 0) parts.push('Webhook: ' + whSentCount);
              msg = parts.length
                ? 'Đã gửi ' + job.okCount + ' giao dịch (' + parts.join(', ') + ')' + skipNote + '!' + failSuffix
                : 'Đã gửi ' + job.okCount + ' giao dịch qua Telegram & Webhook' + skipNote + '!' + failSuffix;
            }
            toast(msg);
          }
        },
      });

      state.activeResendJobId = createdJob.id;
      renderModalProgress(createdJob, false);
    }

    document.getElementById('btn-retry-resend').addEventListener('click', () => {
      const retryIds = [...(state.lastResendRetryIds || [])];
      if (!retryIds.length) return;
      startResendJob(retryIds, { ...(state.lastResendRetryOpts || {}), isRetry: true });
    });

    document.getElementById('tx-resend-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const ids = [...(state.resendIds || [])];
      if (!ids.length) return;
      startResendJob(ids, {
        channel: document.getElementById('resend-channel').value,
        target: document.getElementById('resend-target').value,
        customChatId: document.getElementById('resend-custom-chat-id').value.trim(),
        isRetry: false,
      });
    });

    window.openEditTx = (id) => {
      const tx = state.transactions.find(x => Number(x.id) === Number(id));
      if (!tx) return;
      document.getElementById('edit-tx-id').value = String(tx.id);
      document.getElementById('edit-tx-type').value = tx.tx_type || 'expense';
      document.getElementById('edit-tx-amount').value = String(Math.abs(Number(tx.amount || 0)));
      document.getElementById('edit-tx-desc').value = tx.description || '';
      document.getElementById('edit-tx-detail').value = tx.detail || '';
      document.getElementById('edit-tx-note').value = tx.note || '';
      document.getElementById('tx-edit-modal').classList.remove('hidden');
    };

    const closeEditModal = () => document.getElementById('tx-edit-modal').classList.add('hidden');
    document.getElementById('btn-close-edit-modal').addEventListener('click', closeEditModal);
    document.getElementById('btn-cancel-edit-modal').addEventListener('click', closeEditModal);

    document.getElementById('tx-edit-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('edit-tx-id').value;
      try {
        await api('/api/transactions/' + id, {
          method: 'PATCH',
          body: JSON.stringify({
            tx_type: document.getElementById('edit-tx-type').value,
            amount: Number(document.getElementById('edit-tx-amount').value || 0),
            description: document.getElementById('edit-tx-desc').value,
            detail: document.getElementById('edit-tx-detail').value,
            note: document.getElementById('edit-tx-note').value,
          }),
        });
        closeEditModal();
        toast('Đã cập nhật giao dịch!');
        await loadDashboard();
      } catch (err) { toast(err.message, true); }
    });

    document.getElementById('btn-delete-tx').addEventListener('click', async () => {
      const id = document.getElementById('edit-tx-id').value;
      if (!confirm('Xóa giao dịch này khỏi Dashboard?')) return;
      try {
        await api('/api/transactions/' + id, { method: 'DELETE' });
        closeEditModal();
        toast('Đã xóa giao dịch.');
        await loadDashboard();
      } catch (err) { toast(err.message, true); }
    });

    const closeImportModal = () => document.getElementById('tx-import-modal').classList.add('hidden');
    document.getElementById('btn-open-import').addEventListener('click', () => {
      if (!state.sources.length) {
        toast('Vui lòng thêm ít nhất 1 quỹ trước khi import.', true);
        return;
      }
      document.getElementById('tx-import-modal').classList.remove('hidden');
    });
    document.getElementById('btn-close-import-modal').addEventListener('click', closeImportModal);

    document.querySelectorAll('.imp-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const t = btn.dataset.impTab;
        document.getElementById('import-csv-form').classList.toggle('hidden', t !== 'csv');
        document.getElementById('import-manual-form').classList.toggle('hidden', t !== 'manual');
        document.querySelectorAll('.imp-tab-btn').forEach(b => {
          const active = b.dataset.impTab === t;
          b.className = active
            ? 'imp-tab-btn px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700'
            : 'imp-tab-btn px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100';
        });
      });
    });

    document.getElementById('import-csv-file').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const text = await file.text();
      document.getElementById('import-csv-text').value = text;
    });

    document.getElementById('import-csv-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const sourceId = Number(document.getElementById('import-source-id').value);
      const csvText = document.getElementById('import-csv-text').value.trim();
      if (!csvText) { toast('Vui lòng chọn file hoặc dán nội dung CSV.', true); return; }
      try {
        const res = await api('/api/transactions/import', {
          method: 'POST',
          body: JSON.stringify({ source_id: sourceId, csv_text: csvText }),
        });
        document.getElementById('import-csv-form').reset();
        closeImportModal();
        toast('Đã import ' + res.inserted_count + ' giao dịch (bỏ qua ' + res.skipped_duplicates + ' trùng).');
        await loadDashboard();
      } catch (err) { toast(err.message, true); }
    });

    document.getElementById('import-manual-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const sourceId = Number(document.getElementById('import-source-id').value);
      try {
        const res = await api('/api/transactions/import', {
          method: 'POST',
          body: JSON.stringify({
            source_id: sourceId,
            transactions: [{
              tx_time_str: document.getElementById('manual-time').value.trim(),
              tx_type: document.getElementById('manual-type').value,
              amount: Number(document.getElementById('manual-amount').value || 0),
              description: document.getElementById('manual-desc').value.trim(),
              detail: document.getElementById('manual-detail').value.trim(),
              note: document.getElementById('manual-note').value.trim(),
            }],
          }),
        });
        document.getElementById('import-manual-form').reset();
        closeImportModal();
        toast(res.inserted_count > 0 ? 'Đã thêm giao dịch!' : 'Giao dịch đã tồn tại (trùng lặp).');
        await loadDashboard();
      } catch (err) { toast(err.message, true); }
    });


    function updateWebhookDisplay(secret, synced) {
      document.getElementById('setting-webhook-secret').value = secret || '';
      document.getElementById('setting-cf-waf-rule').value = secret
        ? '(http.request.uri.path eq "/api/telegram/webhook" and not any(http.request.headers["x-telegram-bot-api-secret-token"][*] eq "' + secret + '"))'
        : '';
      const badge = document.getElementById('webhook-sync-badge');
      if (synced) {
        badge.textContent = 'Đã đồng bộ Telegram';
        badge.className = 'px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap';
      } else {
        badge.textContent = 'Chưa đồng bộ';
        badge.className = 'px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200 whitespace-nowrap';
      }
    }

    function renderTeleMenuEditor() {
      const cfg = state.adminSettings?.telegram_menu_config;
      const cmds = state.adminSettings?.available_commands || [];
      if (!cfg) return;

      const qEl = document.getElementById('quick-menu-editor');
      qEl.innerHTML = cfg.quick_menu.map((item, idx) => \`
        <div data-qidx="\${idx}" class="quick-menu-row flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 transition-all select-none">
          <span class="quick-drag-handle cursor-grab active:cursor-grabbing px-1 py-1 text-slate-400 hover:text-slate-600 text-sm leading-none shrink-0" style="touch-action:none" title="Giữ và kéo để sắp xếp">⋮⋮</span>
          <label class="flex items-center gap-2.5 cursor-pointer flex-1 min-w-0">
            <input type="checkbox" \${item.enabled ? 'checked' : ''} data-change-action="quick-item-toggle" data-idx="\${Number(idx)}" class="w-4 h-4 rounded border-slate-300 text-cake-600" />
            <span class="text-xs font-medium text-slate-800 truncate">\${esc(item.label)}</span>
          </label>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" data-action="move-quick-item" data-idx="\${Number(idx)}" data-dir="-1" \${idx === 0 ? 'disabled' : ''} class="px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs disabled:opacity-30">↑</button>
            <button type="button" data-action="move-quick-item" data-idx="\${Number(idx)}" data-dir="1" \${idx === cfg.quick_menu.length - 1 ? 'disabled' : ''} class="px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs disabled:opacity-30">↓</button>
          </div>
        </div>
      \`).join('');
      bindQuickMenuDrag();

      const disabledSet = new Set(cfg.disabled_commands || []);
      const cEl = document.getElementById('bot-commands-editor');
      cEl.innerHTML = cmds.map(c => {
        const locked = c.command === 'start' || c.command === 'menu';
        const enabled = locked || !disabledSet.has(c.command);
        return \`
          <label class="flex items-start gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
            <input type="checkbox" \${enabled ? 'checked' : ''} \${locked ? 'disabled' : ''} data-change-action="bot-command-toggle" data-cmd="\${esc(c.command)}" class="mt-0.5 w-4 h-4 rounded border-slate-300 text-cake-600" />
            <div class="min-w-0">
              <div class="text-xs font-bold text-slate-800">/\${esc(c.command)}</div>
              <div class="text-[11px] text-slate-500 truncate">\${esc(c.description)}</div>
            </div>
          </label>
        \`;
      }).join('');
    }

    window.toggleQuickItem = (idx, checked) => {
      if (!state.adminSettings?.telegram_menu_config) return;
      state.adminSettings.telegram_menu_config.quick_menu[idx].enabled = checked;
    };

    window.moveQuickItem = (idx, dir) => {
      const list = state.adminSettings?.telegram_menu_config?.quick_menu;
      if (!list) return;
      const target = idx + dir;
      if (target < 0 || target >= list.length) return;
      const tmp = list[idx];
      list[idx] = list[target];
      list[target] = tmp;
      renderTeleMenuEditor();
    };

    function bindQuickMenuDrag() {
      const container = document.getElementById('quick-menu-editor');
      if (!container) return;
      const handles = container.querySelectorAll('.quick-drag-handle');
      handles.forEach((handle) => {
        handle.addEventListener('pointerdown', (e) => {
          const row = handle.closest('.quick-menu-row');
          if (!row) return;
          e.preventDefault();
          const rows = [...container.querySelectorAll('.quick-menu-row')];
          const startIdx = Number(row.dataset.qidx);
          if (!Number.isInteger(startIdx) || startIdx < 0 || startIdx >= rows.length) return;

          const rects = rows.map(r => r.getBoundingClientRect());
          const rowRect = rects[startIdx];
          const stepH = rows.length > 1
            ? Math.max(rowRect.height, (rects[rows.length - 1].top - rects[0].top) / (rows.length - 1))
            : rowRect.height + 8;
          const startY = e.clientY;
          let targetIdx = startIdx;

          // Tạo bản sao nổi (floating ghost) bám ngón tay mượt 60fps, không tách DOM gốc giữa chừng
          const ghost = row.cloneNode(true);
          ghost.style.position = 'fixed';
          ghost.style.left = rowRect.left + 'px';
          ghost.style.top = rowRect.top + 'px';
          ghost.style.width = rowRect.width + 'px';
          ghost.style.height = rowRect.height + 'px';
          ghost.style.margin = '0';
          ghost.style.zIndex = '9999';
          ghost.style.pointerEvents = 'none';
          ghost.style.willChange = 'transform';
          ghost.style.transform = 'translate3d(0, 0, 0) scale(1.02)';
          ghost.style.transition = 'box-shadow 120ms ease';
          ghost.classList.remove('bg-slate-50', 'border-slate-200');
          ghost.classList.add('bg-white', 'border-cake-500', 'ring-2', 'ring-cake-500', 'shadow-xl');
          document.body.appendChild(ghost);

          // Biến dòng gốc thành khung giữ chỗ mờ
          row.classList.add('opacity-30', 'border-dashed', 'border-cake-400', 'bg-cake-50');
          rows.forEach((r, idx) => {
            if (idx !== startIdx) {
              r.style.transition = 'transform 160ms cubic-bezier(0.2, 0, 0, 1)';
              r.style.willChange = 'transform';
            }
          });

          const preventScroll = (ev) => { ev.preventDefault(); };
          window.addEventListener('touchmove', preventScroll, { passive: false });

          const updatePositions = (clientY) => {
            const dy = clientY - startY;
            ghost.style.transform = 'translate3d(0, ' + dy + 'px, 0) scale(1.02)';

            // Tự cuộn nhẹ khi kéo sát mép trên/dưới màn hình điện thoại
            if (clientY < 72) window.scrollBy(0, -10);
            else if (clientY > window.innerHeight - 72) window.scrollBy(0, 10);

            const deltaSlots = Math.round(dy / stepH);
            const nextIdx = Math.max(0, Math.min(rows.length - 1, startIdx + deltaSlots));
            if (nextIdx !== targetIdx) {
              targetIdx = nextIdx;
              rows.forEach((r, idx) => {
                if (idx === startIdx) return;
                let shift = 0;
                if (targetIdx > startIdx && idx > startIdx && idx <= targetIdx) {
                  shift = -stepH;
                } else if (targetIdx < startIdx && idx >= targetIdx && idx < startIdx) {
                  shift = stepH;
                }
                r.style.transform = shift ? ('translate3d(0, ' + shift + 'px, 0)') : '';
              });
            }
          };

          const onMove = (ev) => {
            ev.preventDefault();
            updatePositions(ev.clientY);
          };

          const finishDrag = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', finishDrag);
            window.removeEventListener('pointercancel', finishDrag);
            window.removeEventListener('touchmove', preventScroll);
            ghost.remove();
            rows.forEach((r) => {
              r.style.transition = '';
              r.style.transform = '';
              r.style.willChange = '';
            });
            row.classList.remove('opacity-30', 'border-dashed', 'border-cake-400', 'bg-cake-50');
            if (targetIdx !== startIdx) {
              const list = state.adminSettings?.telegram_menu_config?.quick_menu;
              if (list) {
                const [moved] = list.splice(startIdx, 1);
                list.splice(targetIdx, 0, moved);
              }
              renderTeleMenuEditor();
            }
          };

          window.addEventListener('pointermove', onMove, { passive: false });
          window.addEventListener('pointerup', finishDrag);
          window.addEventListener('pointercancel', finishDrag);
        });
      });
    }

    document.getElementById('btn-reset-tele-menu')?.addEventListener('click', () => {
      if (!state.adminSettings) return;
      const defaults = Array.isArray(state.adminSettings.default_quick_menu)
        ? state.adminSettings.default_quick_menu.map(x => ({ ...x }))
        : [];
      if (!defaults.length) return;
      state.adminSettings.telegram_menu_config = {
        quick_menu: defaults,
        disabled_commands: [],
      };
      renderTeleMenuEditor();
      toast('Đã đưa về thứ tự & trạng thái mặc định. Bấm "Lưu & Đồng bộ Menu lên Telegram" để áp dụng.');
    });

    window.toggleBotCommand = (cmd, enabled) => {
      const cfg = state.adminSettings?.telegram_menu_config;
      if (!cfg) return;
      const set = new Set(cfg.disabled_commands || []);
      if (enabled) set.delete(cmd);
      else set.add(cmd);
      cfg.disabled_commands = [...set];
    };

    function updateTeleBotBadge(configured, username, masked, botName) {
      const badge = document.getElementById('tele-bot-status-badge');
      const input = document.getElementById('setting-tele-bot-token');
      if (configured) {
        const label = [botName, username ? ('@' + username) : ''].filter(Boolean).join(' · ');
        badge.textContent = label ? ('Đã cấu hình (' + label + ')') : 'Đã cấu hình';
        badge.className = 'px-2.5 py-1 rounded-xl text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 max-w-full break-words leading-snug';
        if (masked) input.placeholder = 'Đang dùng: ' + masked + ' (để trống nếu chỉ đổi tên Bot)';
      } else {
        badge.textContent = 'Chưa cấu hình';
        badge.className = 'px-2.5 py-1 rounded-xl text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200 max-w-full break-words leading-snug';
        input.placeholder = '123456789:ABCdefGHIjklMNOpqrSTUvwxYZ';
      }
    }

    function applyAppName(name) {
      const finalName = String(name || '').trim() || 'CAKE • Quản lý quỹ chung';
      document.title = finalName;
      const loginTitle = document.getElementById('login-app-title');
      if (loginTitle) loginTitle.textContent = finalName;
      const headerTitle = document.getElementById('header-app-title');
      if (headerTitle) headerTitle.textContent = finalName;
      const input = document.getElementById('setting-app-name');
      if (input) input.value = finalName;
    }

    function renderPublicUrlHint(dbUrl, envUrl, effectiveUrl) {
      const hintEl = document.getElementById('public-url-effective-hint');
      if (!hintEl) return;
      const eff = String(effectiveUrl || dbUrl || envUrl || (window.location && window.location.origin) || '').trim();
      const sourceLabel = dbUrl ? 'từ cấu hình Web' : (envUrl ? 'từ biến môi trường' : 'tự nhận diện');
      const browserOrigin = (window.location && window.location.origin) ? String(window.location.origin).trim() : '';
      const mismatch = Boolean(browserOrigin && eff && browserOrigin !== eff);
      if (mismatch) {
        hintEl.className = 'text-[11px] text-amber-700 font-medium';
        hintEl.textContent = '⚠️ Trình duyệt đang dùng ' + browserOrigin + ' nhưng máy chủ nhận ' + eff + ' (' + sourceLabel + ') — hãy bấm "Dùng URL hiện tại" rồi lưu để dùng Passkey!';
      } else {
        hintEl.className = 'text-[11px] text-slate-500';
        hintEl.textContent = eff ? ('Đang áp dụng: ' + eff + ' (' + sourceLabel + ')') : '';
      }
    }

    async function loadAdminSettings() {
      const data = await api('/api/admin/settings');
      state.adminSettings = data;
      if (data.app_name) applyAppName(data.app_name);
      const allowedOpts = Array.isArray(data.tx_page_size_options) && data.tx_page_size_options.length ? data.tx_page_size_options : [20, 50, 100];
      document.querySelectorAll('.tx-page-size-opt').forEach(cb => {
        cb.checked = allowedOpts.includes(Number(cb.value));
      });
      syncAdminDefaultPageSizeSelect(data.default_tx_page_size);
      const pubUrlInput = document.getElementById('setting-public-url');
      if (pubUrlInput) pubUrlInput.value = data.public_url || '';
      renderPublicUrlHint(data.public_url, data.env_public_url, data.effective_public_url);
      const domainInput = document.getElementById('setting-allowed-domain');
      domainInput.value = data.allowed_domain || window.location.host;
      document.getElementById('setting-tele-admins').value = (data.telegram_admin_users || []).join(', ');
      const grpOnlyEl = document.getElementById('setting-group-admin-only');
      if (grpOnlyEl) grpOnlyEl.checked = data.group_admin_only_edit !== false;
      const grpSendEl = document.getElementById('setting-group-send-token-to-group');
      if (grpSendEl) grpSendEl.checked = Boolean(data.group_send_token_to_group);
      document.getElementById('setting-tele-bot-name').value = data.telegram_bot_name || '';
      updateTeleBotBadge(data.telegram_bot_token_configured, data.telegram_bot_username, data.telegram_bot_token_masked, data.telegram_bot_name);
      updateWebhookDisplay(data.webhook_secret, data.webhook_synced);
      const maxErrInput = document.getElementById('setting-max-scan-errors');
      if (maxErrInput) maxErrInput.value = String(data.max_consecutive_scan_errors || 3);
      const retDaysInput = document.getElementById('setting-log-retention-days');
      if (retDaysInput) retDaysInput.value = String(data.log_retention_days || 7);
      const logLevelSel = document.getElementById('setting-log-level');
      if (logLevelSel) logLevelSel.value = data.log_level || 'all';
      const internalWhInput = document.getElementById('setting-internal-webhook-bindings');
      if (internalWhInput) internalWhInput.value = data.internal_webhook_bindings || '';
      const detectedEl = document.getElementById('internal-webhook-detected-bindings');
      if (detectedEl) {
        const list = Array.isArray(data.available_service_bindings) ? data.available_service_bindings : [];
        detectedEl.textContent = list.length ? list.join(', ') : 'Chưa phát hiện Service Binding nào';
      }
      renderTeleMenuEditor();
    }

    function parseJobLogPayload(raw) {
      if (!raw || typeof raw !== 'string' || raw[0] !== '{') return null;
      try {
        const obj = JSON.parse(raw);
        if (obj && obj.v === 1 && typeof obj.summary === 'string') return obj;
      } catch {}
      return null;
    }

    state.jobLogPayloads = {};
    state.activeJobLogDetail = null;
    state.activeJobLogFilter = 'all';

    function renderJobLogDetailModal() {
      const payload = state.activeJobLogDetail;
      const listEl = document.getElementById('job-log-detail-list');
      if (!payload || !listEl) return;
      const stFilter = state.activeJobLogFilter || 'all';
      document.querySelectorAll('[data-action="job-detail-filter"]').forEach((b) => {
        const st = b.getAttribute('data-st') || 'all';
        const active = st === stFilter;
        if (st === 'all') b.className = 'px-2.5 py-1 rounded-lg font-semibold ' + (active ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 border border-slate-200');
        else if (st === 'ok') b.className = 'px-2.5 py-1 rounded-lg font-semibold ' + (active ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-700 border border-emerald-200');
        else if (st === 'skip') b.className = 'px-2.5 py-1 rounded-lg font-semibold ' + (active ? 'bg-slate-700 text-white' : 'bg-slate-100 text-slate-700 border border-slate-200');
        else if (st === 'error') b.className = 'px-2.5 py-1 rounded-lg font-semibold ' + (active ? 'bg-rose-600 text-white' : 'bg-rose-50 text-rose-700 border border-rose-200');
      });
      const qText = (document.getElementById('job-log-detail-search')?.value || '').trim().toLowerCase();
      const rows = (payload.items || []).filter((r) => {
        if (stFilter !== 'all' && r.status !== stFilter) return false;
        if (qText && !String(r.label || '').toLowerCase().includes(qText) && !String(r.detail || '').toLowerCase().includes(qText)) return false;
        return true;
      });
      if (!rows.length) {
        listEl.innerHTML = '<div class="py-6 text-center text-slate-400">Không có mục nào khớp bộ lọc.</div>';
        return;
      }
      listEl.innerHTML = rows.map((r) => {
        const badge = r.status === 'error'
          ? '<span class="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold whitespace-nowrap">✕ Lỗi</span>'
          : r.status === 'skip'
            ? '<span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-semibold whitespace-nowrap">⏭ Bỏ qua</span>'
            : '<span class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold whitespace-nowrap">✓ OK</span>';
        return '<div class="py-2 flex items-start justify-between gap-2">'
          + '<div class="min-w-0 flex items-center gap-2">' + badge + '<span class="font-medium text-slate-800 truncate">' + esc(r.label || '') + '</span></div>'
          + '<div class="text-right text-slate-500 break-words max-w-[55%]">' + esc(r.detail || '') + '</div>'
          + '</div>';
      }).join('');
    }

    window.openJobLogDetail = (logId) => {
      const payload = state.jobLogPayloads[String(logId)];
      if (!payload) return;
      state.activeJobLogDetail = payload;
      state.activeJobLogFilter = 'all';
      const titleEl = document.getElementById('job-log-detail-title');
      const subEl = document.getElementById('job-log-detail-sub');
      const searchEl = document.getElementById('job-log-detail-search');
      if (titleEl) titleEl.textContent = payload.summary || 'Chi tiết tác vụ';
      if (subEl) {
        subEl.textContent = 'Thành công: ' + (payload.ok || 0) + ' • Bỏ qua: ' + (payload.skip || 0) + ' • Lỗi: ' + (payload.fail || 0)
          + (payload.truncated ? (' (đã rút gọn ' + payload.truncated + ' mục thành công)') : '');
      }
      if (searchEl) searchEl.value = '';
      renderJobLogDetailModal();
      document.getElementById('job-log-detail-modal')?.classList.remove('hidden');
    };

    document.getElementById('job-log-detail-close')?.addEventListener('click', () => {
      document.getElementById('job-log-detail-modal')?.classList.add('hidden');
    });
    document.getElementById('job-log-detail-search')?.addEventListener('input', () => renderJobLogDetailModal());
    state.logsSort = 'newest';
    function updateLogsSortIndicators() {
      const s = state.logsSort || 'newest';
      const setInd = (id, active, asc) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = active ? (asc ? '↑' : '↓') : '↕';
        el.className = active ? 'text-cake-600 font-bold' : 'text-slate-400';
      };
      setInd('logs-sort-ind-time', s === 'newest' || s === 'oldest', s === 'oldest');
      setInd('logs-sort-ind-type', s === 'type_asc' || s === 'type_desc', s === 'type_asc');
      setInd('logs-sort-ind-fund', s === 'fund_asc' || s === 'fund_desc', s === 'fund_asc');
      setInd('logs-sort-ind-status', s === 'status_asc' || s === 'status_desc', s === 'status_asc');
      setInd('logs-sort-ind-tx', s === 'tx_desc' || s === 'tx_asc', s === 'tx_asc');
      setInd('logs-sort-ind-duration', s === 'duration_desc' || s === 'duration_asc', s === 'duration_asc');
      const mobSort = document.getElementById('logs-mobile-sort');
      if (mobSort && Array.from(mobSort.options).some(o => o.value === s)) mobSort.value = s;
    }
    document.getElementById('logs-mobile-sort')?.addEventListener('change', (e) => {
      state.logsSort = e.target.value || 'newest';
      updateLogsSortIndicators();
      loadAdminLogs();
    });
    document.querySelectorAll('[data-log-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const col = th.getAttribute('data-log-sort');
        const cur = state.logsSort || 'newest';
        if (col === 'time') state.logsSort = cur === 'newest' ? 'oldest' : 'newest';
        else if (col === 'type') state.logsSort = cur === 'type_asc' ? 'type_desc' : 'type_asc';
        else if (col === 'fund') state.logsSort = cur === 'fund_asc' ? 'fund_desc' : 'fund_asc';
        else if (col === 'status') state.logsSort = cur === 'status_asc' ? 'status_desc' : 'status_asc';
        else if (col === 'tx') state.logsSort = cur === 'tx_desc' ? 'tx_asc' : 'tx_desc';
        else if (col === 'duration') state.logsSort = cur === 'duration_desc' ? 'duration_asc' : 'duration_desc';
        updateLogsSortIndicators();
        loadAdminLogs();
      });
    });

    document.getElementById('logs-filter-error-code')?.addEventListener('change', () => loadAdminLogs());
    document.getElementById('logs-filter-item-status')?.addEventListener('change', () => loadAdminLogs());
    let logsSearchTimer = null;
    document.getElementById('logs-filter-q')?.addEventListener('input', () => {
      clearTimeout(logsSearchTimer);
      logsSearchTimer = setTimeout(() => loadAdminLogs(), 500);
    });

    async function loadAdminLogs() {
      const tbody = document.getElementById('admin-logs-tbody');
      const mobileList = document.getElementById('admin-logs-mobile-list');
      const summaryEl = document.getElementById('admin-logs-summary');
      const typeSelect = document.getElementById('logs-filter-type');
      const srcSelect = document.getElementById('logs-filter-source');
      const statusSelect = document.getElementById('logs-filter-status');
      const errCodeSelect = document.getElementById('logs-filter-error-code');
      const itemStatusSelect = document.getElementById('logs-filter-item-status');
      const qInput = document.getElementById('logs-filter-q');
      if (!tbody) return;
      if (state.logsAbortCtrl) {
        try { state.logsAbortCtrl.abort(); } catch {}
      }
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      state.logsAbortCtrl = ctrl;
      if (srcSelect && Array.isArray(state.sources)) {
        const curVal = srcSelect.value || 'all';
        srcSelect.innerHTML = '<option value="all">Tất cả quỹ</option>' + state.sources.map(s =>
          '<option value="' + s.id + '">#' + (s.code || s.job_no || s.id) + ' ' + esc(s.alias_name || s.encoded_id) + '</option>'
        ).join('');
        srcSelect.value = curVal;
      }
      const q = new URLSearchParams();
      if (typeSelect && typeSelect.value && typeSelect.value !== 'all') q.set('log_type', typeSelect.value);
      if (srcSelect && srcSelect.value && srcSelect.value !== 'all') q.set('source_id', srcSelect.value);
      if (statusSelect && statusSelect.value && statusSelect.value !== 'all') q.set('status', statusSelect.value);
      if (errCodeSelect && errCodeSelect.value && errCodeSelect.value !== 'all') q.set('error_code', errCodeSelect.value);
      if (itemStatusSelect && itemStatusSelect.value && itemStatusSelect.value !== 'all') q.set('item_status', itemStatusSelect.value);
      if (qInput && qInput.value.trim()) q.set('q', qInput.value.trim());
      q.set('sort', state.logsSort || 'newest');
      q.set('limit', '80');
      try {
        const res = await api('/api/admin/logs?' + q.toString(), ctrl ? { signal: ctrl.signal } : {});
        const stats = res.stats || {};
        if (summaryEl) {
          const errBreakdown = [];
          if (stats.err_429) errBreakdown.push('429: ' + stats.err_429);
          if (stats.err_5xx) errBreakdown.push('5xx: ' + stats.err_5xx);
          if (stats.err_timeout) errBreakdown.push('Timeout: ' + stats.err_timeout);
          if (stats.partials) errBreakdown.push('Partial: ' + stats.partials);
          const errExtra = errBreakdown.length ? ' [' + errBreakdown.join(' · ') + ']' : '';
          summaryEl.textContent = 'Tổng: ' + (stats.total || 0) + ' (Quét: ' + (stats.scans || 0) + ' • Webhook: ' + (stats.webhooks || 0) + ' • Job: ' + (stats.jobs || 0) + ') • Lỗi: ' + (stats.errors || 0) + errExtra + ' • Tự dọn sau ' + (stats.retention_days || 7) + ' ngày';
        }
        const items = res.items || [];
        if (errCodeSelect) {
          const curErrVal = errCodeSelect.value || 'all';
          const dynamicCodes = Array.isArray(stats.error_codes) ? stats.error_codes : [];
          let errOpts = '<option value="all">Tất cả mã lỗi</option>';
          for (const ec of dynamicCodes) {
            if (!ec || !ec.code || ec.code === 'NONE') continue;
            errOpts += '<option value="' + esc(ec.code) + '">' + esc(ec.label || ec.code) + ' (' + (ec.count || 0) + ')</option>';
          }
          if (curErrVal !== 'all' && !dynamicCodes.some(ec => ec && ec.code === curErrVal)) {
            errOpts += '<option value="' + esc(curErrVal) + '">' + esc(curErrVal) + '</option>';
          }
          errCodeSelect.innerHTML = errOpts;
          errCodeSelect.value = curErrVal;
        }
        state.jobLogPayloads = {};
        if (!items.length) {
          tbody.innerHTML = '<tr><td colspan="7" class="px-3 py-6 text-center text-slate-400">Không có bản ghi log nào phù hợp.</td></tr>';
          if (mobileList) mobileList.innerHTML = '<div class="py-6 text-center text-xs text-slate-400">Không có bản ghi log nào phù hợp.</div>';
          return;
        }
        const desktopRows = [];
        const mobileCards = [];
        for (const it of items) {
          const isErr = it.status === 'error';
          const isWh = it.log_type === 'webhook';
          const isJob = it.log_type === 'job';
          const typeBadge = isWh
            ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">🔗 Webhook</span>'
            : isJob
              ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">⚙️ Job</span>'
              : '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">🔍 Quét</span>';
          const errCode = it.error_code || (isErr ? 'OTHER_ERROR' : 'NONE');
          const errLabel = it.error_label || (isErr ? 'ERR' : 'OK');
          const badge = isErr
            ? '<button type="button" data-action="filter-log-error-code" data-code="' + esc(errCode) + '" title="Bấm để lọc theo mã lỗi này" class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100">' + esc(errLabel) + '</button>'
            : (errCode === 'PARTIAL'
                ? '<button type="button" data-action="filter-log-error-code" data-code="PARTIAL" title="Bấm để lọc log Partial" class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100">PARTIAL</button>'
                : '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">OK</span>');
          const fundLabel = it.alias_name ? ('#' + (it.code || it.job_no || it.source_id) + ' ' + it.alias_name) : ('Quỹ #' + (it.code || it.source_id));
          const durText = it.duration_ms != null ? (it.duration_ms + ' ms') : '—';
          const parsedJob = isJob ? parseJobLogPayload(it.error_message) : null;
          let detailText = it.error_message ? esc(it.error_message) : '<span class="text-slate-400">—</span>';
          if (parsedJob) {
            state.jobLogPayloads[String(it.id)] = parsedJob;
            const itemCount = Array.isArray(parsedJob.items) ? parsedJob.items.length : 0;
            const pills = '<div class="flex flex-wrap items-center gap-1 mt-1">'
              + '<span class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-semibold">✓ ' + (parsedJob.ok || 0) + '</span>'
              + (parsedJob.skip ? '<span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">⏭ ' + parsedJob.skip + '</span>' : '')
              + (parsedJob.fail ? '<span class="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 text-[10px] font-semibold">✕ ' + parsedJob.fail + '</span>' : '')
              + (itemCount > 0 ? '<button type="button" data-action="job-log-detail" data-id="' + esc(String(it.id)) + '" class="px-2 py-0.5 rounded border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-[10px] font-semibold">Xem chi tiết (' + itemCount + ')</button>' : '')
              + '</div>';
            detailText = '<div>' + esc(parsedJob.summary) + '</div>' + pills;
          }
          desktopRows.push('<tr>' +
            '<td class="px-3 py-2 whitespace-nowrap tabular-nums text-slate-600">' + fmtDateTime(it.scanned_at) + '</td>' +
            '<td class="px-3 py-2 whitespace-nowrap">' + typeBadge + '</td>' +
            '<td class="px-3 py-2 whitespace-nowrap font-medium text-slate-800">' + esc(fundLabel) + '</td>' +
            '<td class="px-3 py-2 whitespace-nowrap">' + badge + '</td>' +
            '<td class="px-3 py-2 whitespace-nowrap text-right tabular-nums text-slate-700">' + Number(it.new_tx_count || 0) + '</td>' +
            '<td class="px-3 py-2 whitespace-nowrap text-right tabular-nums text-slate-500">' + durText + '</td>' +
            '<td class="px-3 py-2 text-slate-600 max-w-md break-words">' + detailText + '</td>' +
          '</tr>');
          mobileCards.push(
            '<div class="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2 text-xs">' +
              '<div class="flex items-center justify-between gap-2">' +
                '<div class="flex flex-wrap items-center gap-1.5">' + typeBadge + badge + '</div>' +
                '<span class="text-[11px] tabular-nums text-slate-500 whitespace-nowrap">' + fmtDateTime(it.scanned_at) + '</span>' +
              '</div>' +
              '<div class="flex items-center justify-between gap-2">' +
                '<span class="font-semibold text-slate-900 truncate">' + esc(fundLabel) + '</span>' +
                '<span class="text-[11px] tabular-nums text-slate-600 whitespace-nowrap">GD: <b>' + Number(it.new_tx_count || 0) + '</b> • ' + durText + '</span>' +
              '</div>' +
              (it.error_message || parsedJob ? '<div class="text-[11px] text-slate-600 break-words pt-1 border-t border-slate-200/70">' + detailText + '</div>' : '') +
            '</div>'
          );
        }
        tbody.innerHTML = desktopRows.join('');
        if (mobileList) mobileList.innerHTML = mobileCards.join('');
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        tbody.innerHTML = '<tr><td colspan="7" class="px-3 py-4 text-center text-rose-500">' + esc(err.message) + '</td></tr>';
        if (mobileList) mobileList.innerHTML = '<div class="py-4 text-center text-xs text-rose-500">' + esc(err.message) + '</div>';
      } finally {
        if (state.logsAbortCtrl === ctrl) state.logsAbortCtrl = null;
      }
    }

    function renderBotUsersList() {
      const listEl = document.getElementById('bot-users-list');
      if (!listEl) return;
      const q = (document.getElementById('bot-users-search')?.value || '').trim().toLowerCase();
      const allUsers = state.botUsers || [];
      const filtered = q
        ? allUsers.filter(u =>
            String(u.chat_id || '').toLowerCase().includes(q) ||
            String(u.user_id || '').toLowerCase().includes(q) ||
            String(u.username || '').toLowerCase().includes(q) ||
            String(u.full_name || '').toLowerCase().includes(q) ||
            String(u.chat_title || '').toLowerCase().includes(q)
          )
        : allUsers;
      document.getElementById('bot-users-count').textContent = String(allUsers.length);
      if (!filtered.length) {
        listEl.innerHTML = '<p class="text-xs text-slate-400 md:col-span-2">Chưa có user nào tương tác với bot.</p>';
        return;
      }
      listEl.innerHTML = filtered.map(u => {
        const isBlocked = Number(u.is_blocked || 0) === 1;
        const isGroup = Boolean(u.is_group) || String(u.chat_id || '').startsWith('-') || u.chat_type === 'group' || u.chat_type === 'supergroup' || u.chat_type === 'channel';
        const isTeleAdmin = !isGroup && Boolean(u.is_tele_admin);
        const typeLabel = isGroup ? 'Nhóm' : 'Cá nhân';
        const displayName = isGroup
          ? (u.chat_title || (u.username ? '@' + u.username : 'Nhóm ' + u.chat_id))
          : (u.full_name || u.chat_title || (u.username ? '@' + u.username : 'Chat ' + u.chat_id));
        return \`
          <div class="border border-slate-200 rounded-xl p-3.5 bg-slate-50/70 flex flex-col gap-2.5">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="text-sm font-bold text-slate-900 truncate">\${esc(displayName)}</span>
                  <span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-200/70 text-slate-700">\${typeLabel}</span>
                  \${isTeleAdmin ? '<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800">Tele Admin</span>' : ''}
                  \${isBlocked ? '<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-100 text-rose-700">Đã khóa</span>' : '<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-700">Hoạt động</span>'}
                </div>
                <div class="text-xs text-slate-500 mt-1 space-y-0.5">
                  <div>Chat ID: <code>\${esc(u.chat_id)}</code>\${u.username ? ' • @' + esc(u.username) : ''}</div>
                  <div>Số quỹ: <strong>\${Number(u.sources_count || 0)}</strong> • Giới hạn: <strong>\${(u.max_sources === -1 || u.max_sources === 0) ? 'Không giới hạn' : ((u.max_sources || 3) + ' quỹ')} · ≥\${u.min_scan_interval || 10}p</strong></div>
                  <div>Lệnh cuối: <code>\${esc(u.last_command || '—')}</code> • Hoạt động: \${fmtDateTime(u.last_seen_at)}</div>
                </div>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
              <button type="button" data-action="bot-quota" data-id="\${esc(encodeURIComponent(u.chat_id))}" class="px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-medium">
                Nâng cấp / Giới hạn
              </button>
              \${isGroup ? '' : '<button type="button" data-action="bot-admin" data-id="' + esc(encodeURIComponent(u.chat_id)) + '" data-user-id="' + esc(encodeURIComponent(u.user_id || u.chat_id)) + '" data-next="' + (!isTeleAdmin ? '1' : '0') + '" class="px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 font-medium">' + (isTeleAdmin ? 'Gỡ Tele Admin' : 'Cấp Tele Admin') + '</button>'}
              <button type="button" data-action="bot-message" data-id="\${esc(encodeURIComponent(u.chat_id))}" class="px-2.5 py-1 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-medium">
                Nhắn tin
              </button>
              <button type="button" data-action="bot-block" data-id="\${esc(encodeURIComponent(u.chat_id))}" data-next="\${!isBlocked ? '1' : '0'}" class="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-medium">
                \${isBlocked ? 'Mở khóa' : 'Khóa'}
              </button>
              <button type="button" data-action="bot-delete" data-id="\${esc(encodeURIComponent(u.chat_id))}" class="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 font-medium">
                Xóa
              </button>
            </div>
          </div>\`;
      }).join('');
    }

    async function loadBotUsers() {
      const res = await api('/api/admin/bot-users');
      state.botUsers = res.items || [];
      if (res.telegram_admin_users) {
        document.getElementById('setting-tele-admins').value = res.telegram_admin_users.join(', ');
      }
      renderBotUsersList();
      renderTelegramRecipientPicker('tele-send');
      if (!document.getElementById('share-announce-modal')?.classList.contains('hidden')) {
        renderTelegramRecipientPicker('share-announce');
      }
    }

    function buildTelegramRecipientOptions() {
      const seen = new Set();
      const opts = [];
      const users = state.botUsers || [];
      for (const u of users) {
        const cid = String(u.chat_id || '').trim();
        if (!cid || seen.has(cid)) continue;
        seen.add(cid);
        const icon = u.is_group ? '👥' : '👤';
        const name = u.chat_title || u.full_name || (u.username ? ('@' + u.username) : ('Chat ' + cid));
        const sub = (!u.is_group && u.username) ? (' @' + u.username) : '';
        opts.push({
          chat_id: cid,
          label: icon + ' ' + name + sub + ' (' + cid + ')',
          shortLabel: icon + ' ' + name + sub,
          searchText: (name + ' ' + (u.username || '') + ' ' + cid).toLowerCase(),
        });
      }
      for (const s of (state.sources || [])) {
        const rawIds = String(s.notify_chat_ids || s.chat_id || '').split(/[\\s,;]+/).map(x => x.trim()).filter(x => /^-?\\d+$/.test(x));
        for (const cid of rawIds) {
          if (seen.has(cid)) continue;
          seen.add(cid);
          const icon = cid.startsWith('-') ? '👥' : '👤';
          const shortName = 'Quỹ ' + (s.alias_name || ('#' + s.id));
          opts.push({
            chat_id: cid,
            label: icon + ' ' + shortName + ' (' + cid + ')',
            shortLabel: icon + ' ' + shortName,
            searchText: (shortName + ' ' + cid).toLowerCase(),
          });
        }
      }
      if (CHAT_ID && /^-?\\d+$/.test(String(CHAT_ID)) && !seen.has(String(CHAT_ID))) {
        seen.add(String(CHAT_ID));
        opts.push({
          chat_id: String(CHAT_ID),
          label: '💬 Chat hiện tại (' + CHAT_ID + ')',
          shortLabel: '💬 Chat hiện tại',
          searchText: ('chat hien tai ' + CHAT_ID).toLowerCase(),
        });
      }
      return opts;
    }

    function parseChatIdsListClient(val) {
      return [...new Set(String(val || '').split(/[\\s,;]+/).map(x => x.trim()).filter(Boolean))];
    }

    function getRecipientPickerInputId(prefix) {
      return prefix === 'share-announce' ? 'share-announce-chat-ids' : 'tele-send-chat-ids';
    }

    function renderTelegramRecipientPicker(prefix) {
      const inputEl = document.getElementById(getRecipientPickerInputId(prefix));
      const listEl = document.getElementById(prefix + '-recipient-list');
      const chipsEl = document.getElementById(prefix + '-recipient-chips');
      const countEl = document.getElementById(prefix + '-recipient-count');
      const searchEl = document.getElementById(prefix + '-recipient-search');
      if (!inputEl) return;

      const selected = parseChatIdsListClient(inputEl.value);
      const selectedSet = new Set(selected);
      const opts = buildTelegramRecipientOptions();
      const optMap = new Map(opts.map(o => [o.chat_id, o]));
      const q = String(searchEl?.value || '').trim().toLowerCase();
      const filtered = q ? opts.filter(o => o.searchText.includes(q)) : opts;

      if (countEl) {
        countEl.textContent = 'Đã chọn: ' + selected.length;
      }

      if (chipsEl) {
        if (!selected.length) {
          chipsEl.innerHTML = '<span class="text-[11px] text-slate-400">Chưa chọn người nhận nào.</span>';
        } else {
          chipsEl.innerHTML = selected.map(cid => {
            const info = optMap.get(cid);
            const label = info ? info.shortLabel : ('🆔 ' + cid);
            return '<span class="inline-flex items-center gap-1 max-w-full rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-800">'
              + '<span class="truncate">' + esc(label) + '</span>'
              + '<button type="button" data-action="tg-pick-remove" data-prefix="' + esc(prefix) + '" data-chat-id="' + esc(cid) + '" class="text-indigo-500 hover:text-rose-600 font-bold leading-none ml-0.5" aria-label="Bỏ chọn">&times;</button>'
              + '</span>';
          }).join('');
        }
      }

      if (listEl) {
        if (!opts.length) {
          listEl.innerHTML = '<p class="text-[11px] text-slate-400 px-2 py-2">Chưa có user/nhóm nào tương tác với bot. Bạn có thể nhập Chat ID thủ công bên dưới.</p>';
        } else if (!filtered.length) {
          listEl.innerHTML = '<p class="text-[11px] text-slate-400 px-2 py-2">Không tìm thấy người nhận phù hợp.</p>';
        } else {
          listEl.innerHTML = filtered.map(o => {
            const checked = selectedSet.has(o.chat_id) ? ' checked' : '';
            const rowCls = selectedSet.has(o.chat_id) ? 'bg-indigo-50/70 border-indigo-200' : 'bg-white border-transparent hover:bg-slate-50';
            return '<label class="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer transition ' + rowCls + '">'
              + '<input type="checkbox" data-change-action="tg-pick-toggle" data-prefix="' + esc(prefix) + '" data-chat-id="' + esc(o.chat_id) + '"' + checked + ' class="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 shrink-0" />'
              + '<span class="min-w-0 flex-1 truncate text-slate-800 font-medium">' + esc(o.shortLabel) + '</span>'
              + '<code class="text-[10px] text-slate-400 shrink-0">' + esc(o.chat_id) + '</code>'
              + '</label>';
          }).join('');
        }
      }
    }

    function toggleTelegramRecipientInPicker(prefix, chatIdVal, checked) {
      const inputEl = document.getElementById(getRecipientPickerInputId(prefix));
      const cid = String(chatIdVal || '').trim();
      if (!inputEl || !cid) return;
      const list = parseChatIdsListClient(inputEl.value);
      const next = checked
        ? (list.includes(cid) ? list : [...list, cid])
        : list.filter(x => x !== cid);
      inputEl.value = next.join(', ');
      renderTelegramRecipientPicker(prefix);
    }

    function bindTelegramRecipientPicker(prefix) {
      const inputEl = document.getElementById(getRecipientPickerInputId(prefix));
      const searchEl = document.getElementById(prefix + '-recipient-search');
      const selectAllBtn = document.getElementById(prefix + '-recipient-select-all');
      const clearBtn = document.getElementById(prefix + '-recipient-clear');

      searchEl?.addEventListener('input', () => renderTelegramRecipientPicker(prefix));
      inputEl?.addEventListener('input', () => renderTelegramRecipientPicker(prefix));
      selectAllBtn?.addEventListener('click', () => {
        if (!inputEl) return;
        const opts = buildTelegramRecipientOptions();
        const q = String(searchEl?.value || '').trim().toLowerCase();
        const filtered = q ? opts.filter(o => o.searchText.includes(q)) : opts;
        const merged = parseChatIdsListClient(inputEl.value);
        for (const o of filtered) {
          if (!merged.includes(o.chat_id)) merged.push(o.chat_id);
        }
        inputEl.value = merged.join(', ');
        renderTelegramRecipientPicker(prefix);
      });
      clearBtn?.addEventListener('click', () => {
        if (!inputEl) return;
        inputEl.value = '';
        renderTelegramRecipientPicker(prefix);
      });
      renderTelegramRecipientPicker(prefix);
    }

    function buildFormalShareAnnouncementClient(item, aliasUrl) {
      const fundName = String(item?.title || 'Quỹ chung').replace(/^Public:\\s*/i, '').trim() || 'Quỹ chung';
      const brandEl = document.getElementById('header-app-title');
      const brandName = (brandEl && brandEl.textContent ? brandEl.textContent.trim() : '') || 'CAKE • Quản lý quỹ chung';
      const lines = [
        '🏛 <b>THÔNG BÁO CÔNG KHAI SAO KÊ QUỸ</b>',
        '━━━━━━━━━━━━━━━━━━━━',
        '',
        'Kính gửi Quý thành viên,',
        '',
        'Hệ thống <b>' + esc(brandName) + '</b> trân trọng gửi tới mọi người đường dẫn tra cứu sao kê minh bạch cho <b>' + esc(fundName) + '</b>:',
        '',
        '🔗 <b>Đường dẫn tra cứu:</b>',
        aliasUrl,
        '',
        '📌 <i>Quý thành viên có thể truy cập đường dẫn trên để theo dõi số dư hiện tại, lịch sử thu chi và báo cáo tổng quan theo thời gian thực.</i>',
      ];
      if (Number(item?.expires_at || 0) > 0) {
        lines.push('⏳ <i>Liên kết có hiệu lực đến ' + fmtDateTime(item.expires_at) + ' (UTC+7).</i>');
      }
      lines.push('', 'Trân trọng thông báo!');
      return lines.join('\\n');
    }

    window.openShareAnnounceModal = (encId) => {
      const shareId = decodeURIComponent(encId || '');
      const item = (state.shareLinks || []).find(it => String(it.id) === String(shareId));
      if (!item || !item.alias) {
        toast('Link chia sẻ này chưa có alias. Vui lòng đặt alias trước.', true);
        return;
      }
      const aliasUrl = item.alias_url || (window.location.origin + '/' + item.alias);
      document.getElementById('share-announce-share-id').value = item.id;
      document.getElementById('share-announce-subtitle').textContent = (item.title || 'Public Dashboard') + ' — chỉ đính kèm đường dẫn alias.';
      document.getElementById('share-announce-url-preview').textContent = aliasUrl;
      document.getElementById('share-announce-text').value = buildFormalShareAnnouncementClient(item, aliasUrl);

      // Gợi ý sẵn Chat ID từ quỹ thuộc phạm vi chia sẻ (hoặc chat hiện tại)
      const shareSrcIds = String(item.source_ids || '').split(',').map(x => x.trim()).filter(x => x && x !== 'all');
      const matchedSources = shareSrcIds.length
        ? (state.sources || []).filter(s => shareSrcIds.includes(String(s.id)))
        : (state.sources || []);
      const suggested = [];
      for (const s of matchedSources) {
        const ids = String(s.notify_chat_ids || s.chat_id || '').split(/[\\s,;]+/).map(x => x.trim()).filter(x => /^-?\\d+$/.test(x));
        for (const cid of ids) {
          if (!suggested.includes(cid)) suggested.push(cid);
        }
      }
      if (!suggested.length && CHAT_ID && /^-?\\d+$/.test(String(CHAT_ID))) {
        suggested.push(String(CHAT_ID));
      }
      document.getElementById('share-announce-chat-ids').value = suggested.join(', ');
      const searchEl = document.getElementById('share-announce-recipient-search');
      if (searchEl) searchEl.value = '';
      renderTelegramRecipientPicker('share-announce');
      document.getElementById('share-announce-modal').classList.remove('hidden');
    };

    document.getElementById('btn-announce-created-share')?.addEventListener('click', () => {
      if (!lastCreatedShareId) return;
      window.openShareAnnounceModal(encodeURIComponent(lastCreatedShareId));
    });
    document.getElementById('btn-close-share-announce')?.addEventListener('click', () => {
      document.getElementById('share-announce-modal').classList.add('hidden');
    });
    document.getElementById('btn-copy-share-announce')?.addEventListener('click', async () => {
      const rawHtml = document.getElementById('share-announce-text').value || '';
      const plain = rawHtml.replace(/<[^>]+>/g, '');
      await navigator.clipboard.writeText(plain).catch(() => {});
      toast('Đã copy nội dung thông báo!');
    });
    document.getElementById('share-announce-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const shareId = document.getElementById('share-announce-share-id').value;
      const chatIds = document.getElementById('share-announce-chat-ids').value.trim();
      const text = document.getElementById('share-announce-text').value.trim();
      if (!shareId) return;
      if (!chatIds) { toast('Vui lòng tick chọn hoặc nhập ít nhất 1 Telegram Chat ID.', true); return; }
      const btn = document.getElementById('btn-send-share-announce');
      const prevText = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Đang gửi...';
      try {
        const res = await api('/api/shares/' + encodeURIComponent(shareId) + '/announce', {
          method: 'POST',
          body: JSON.stringify({ chat_ids: chatIds, text }),
        });
        toast('Đã gửi thông báo sao kê tới ' + (res.sent || 0) + '/' + (res.total || 0) + ' cuộc trò chuyện!');
        document.getElementById('share-announce-modal').classList.add('hidden');
      } catch (err) {
        toast(err.message, true);
      } finally {
        btn.disabled = false;
        btn.textContent = prevText;
      }
    });

    // Gửi tin nhắn trực tiếp từ Telegram Bot (Tab Telegram Bot)
    bindTelegramRecipientPicker('tele-send');
    bindTelegramRecipientPicker('share-announce');
    document.getElementById('tele-send-text')?.addEventListener('input', (e) => {
      const counter = document.getElementById('tele-send-char-count');
      if (counter) counter.textContent = String((e.target.value || '').length) + ' / 4096';
    });
    document.getElementById('tele-send-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const chatIds = document.getElementById('tele-send-chat-ids').value.trim();
      const text = document.getElementById('tele-send-text').value.trim();
      const parseMode = document.getElementById('tele-send-parse-mode').value || 'HTML';
      const disablePreview = document.getElementById('tele-send-no-preview').checked;
      const disableNotification = document.getElementById('tele-send-silent').checked;
      const statusEl = document.getElementById('tele-send-status');
      const btn = document.getElementById('btn-tele-send-submit');
      if (!chatIds) { toast('Vui lòng nhập hoặc chọn Telegram Chat ID nhận tin.', true); return; }
      if (!text) { toast('Vui lòng nhập nội dung tin nhắn.', true); return; }
      const prevBtn = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Đang gửi...';
      if (statusEl) statusEl.classList.add('hidden');
      try {
        const res = await api('/api/admin/telegram-send', {
          method: 'POST',
          body: JSON.stringify({
            chat_ids: chatIds,
            text,
            parse_mode: parseMode,
            disable_web_page_preview: disablePreview,
            disable_notification: disableNotification,
          }),
        });
        const msg = 'Đã gửi thành công tới ' + (res.sent || 0) + '/' + (res.total || 0) + ' cuộc trò chuyện' + (res.failed ? (' (lỗi ' + res.failed + ')') : '') + '.';
        if (statusEl) {
          statusEl.className = 'text-xs rounded-xl px-3 py-2 ' + (res.failed ? 'bg-amber-50 border border-amber-200 text-amber-800' : 'bg-emerald-50 border border-emerald-200 text-emerald-700');
          statusEl.textContent = msg;
          statusEl.classList.remove('hidden');
        }
        toast(msg);
      } catch (err) {
        if (statusEl) {
          statusEl.className = 'text-xs rounded-xl px-3 py-2 bg-rose-50 border border-rose-200 text-rose-700';
          statusEl.textContent = err.message;
          statusEl.classList.remove('hidden');
        }
        toast(err.message, true);
      } finally {
        btn.disabled = false;
        btn.textContent = prevBtn;
      }
    });

    document.getElementById('bot-users-search')?.addEventListener('input', renderBotUsersList);
    document.getElementById('btn-refresh-bot-users')?.addEventListener('click', () => loadBotUsers().catch(() => {}));

    window.applyQuotaPreset = (maxVal, minVal) => {
      document.getElementById('quota-max-sources').value = maxVal;
      document.getElementById('quota-min-interval').value = minVal;
    };

    window.openQuotaModal = (encChatId) => {
      const cid = decodeURIComponent(encChatId);
      const u = (state.botUsers || []).find(x => String(x.chat_id) === String(cid));
      document.getElementById('quota-chat-id').value = cid;
      document.getElementById('quota-modal-title').textContent = 'Nâng cấp giới hạn: ' + (u?.full_name || u?.chat_title || cid);
      document.getElementById('quota-max-sources').value = (u && u.max_sources !== null && u.max_sources !== undefined) ? String(u.max_sources) : '';
      document.getElementById('quota-min-interval').value = (u && u.min_scan_interval !== null && u.min_scan_interval !== undefined) ? String(u.min_scan_interval) : '';
      document.getElementById('quota-modal').classList.remove('hidden');
    };

    function closeQuotaModal() {
      document.getElementById('quota-modal').classList.add('hidden');
    }
    document.getElementById('btn-close-quota-modal')?.addEventListener('click', closeQuotaModal);
    document.getElementById('btn-cancel-quota-modal')?.addEventListener('click', closeQuotaModal);
    document.getElementById('quota-modal')?.addEventListener('click', (e) => { if (e.target.id === 'quota-modal') closeQuotaModal(); });
    document.getElementById('quota-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const cid = document.getElementById('quota-chat-id').value;
      const rawMax = document.getElementById('quota-max-sources').value.trim();
      const rawMin = document.getElementById('quota-min-interval').value.trim();
      const max_sources = rawMax === '' ? null : Number(rawMax);
      const min_scan_interval = rawMin === '' ? null : Number(rawMin);
      try {
        await api('/api/admin/bot-users/' + encodeURIComponent(cid), {
          method: 'PATCH',
          body: JSON.stringify({ max_sources, min_scan_interval }),
        });
        closeQuotaModal();
        toast('Đã cập nhật giới hạn cho user ' + cid + '!');
        await loadBotUsers();
      } catch (err) { toast(err.message, true); }
    });

    window.toggleBotUserAdmin = async (encChatId, encUserId, nextVal) => {
      try {
        await api('/api/admin/bot-users/' + encChatId, {
          method: 'PATCH',
          body: JSON.stringify({ user_id: decodeURIComponent(encUserId), is_tele_admin: nextVal }),
        });
        toast(nextVal ? 'Đã cấp quyền Tele Admin!' : 'Đã gỡ quyền Tele Admin.');
        await loadBotUsers();
      } catch (e) { toast(e.message, true); }
    };

    window.toggleBotUserBlock = async (encChatId, nextVal) => {
      try {
        await api('/api/admin/bot-users/' + encChatId, {
          method: 'PATCH',
          body: JSON.stringify({ is_blocked: nextVal }),
        });
        toast(nextVal ? 'Đã khóa user khỏi bot!' : 'Đã mở khóa user.');
        await loadBotUsers();
      } catch (e) { toast(e.message, true); }
    };

    window.messageBotUser = async (encChatId) => {
      const text = prompt('Nhập nội dung tin nhắn gửi tới Telegram Chat ID ' + decodeURIComponent(encChatId) + ':');
      if (!text || !text.trim()) return;
      try {
        await api('/api/admin/bot-users/' + encChatId + '/message', {
          method: 'POST',
          body: JSON.stringify({ text: text.trim() }),
        });
        toast('Đã gửi tin nhắn tới Telegram!');
      } catch (e) { toast(e.message, true); }
    };

    window.deleteBotUserRow = async (encChatId) => {
      if (!confirm('Xóa user này khỏi danh sách quản lý?')) return;
      try {
        await api('/api/admin/bot-users/' + encChatId, { method: 'DELETE' });
        toast('Đã xóa user khỏi danh sách.');
        await loadBotUsers();
      } catch (e) { toast(e.message, true); }
    };

    document.getElementById('tele-bot-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-save-tele-bot');
      const tokenVal = document.getElementById('setting-tele-bot-token').value.trim();
      const botNameVal = document.getElementById('setting-tele-bot-name').value.trim();
      const isConfigured = Boolean(state.adminSettings && state.adminSettings.telegram_bot_token_configured);
      if (!tokenVal && !isConfigured) { toast('Vui lòng nhập Telegram Bot Token.', true); return; }
      if (!tokenVal && !botNameVal) { toast('Nhập tên Bot mới hoặc Bot Token mới để cập nhật.', true); return; }
      btn.disabled = true;
      btn.textContent = 'Đang kiểm tra & đồng bộ...';
      try {
        const domainVal = document.getElementById('setting-allowed-domain').value.trim() || window.location.host;
        const res = await api('/api/admin/telegram-bot', {
          method: 'POST',
          body: JSON.stringify({ bot_token: tokenVal, bot_name: botNameVal, allowed_domain: domainVal }),
        });
        document.getElementById('setting-tele-bot-token').value = '';
        if (res.bot_name) document.getElementById('setting-tele-bot-name').value = res.bot_name;
        document.getElementById('setting-allowed-domain').value = res.allowed_domain || domainVal;
        if (state.adminSettings) {
          state.adminSettings.telegram_bot_token_configured = true;
          state.adminSettings.telegram_bot_name = res.bot_name || '';
          state.adminSettings.telegram_bot_username = res.bot_username || '';
        }
        updateTeleBotBadge(true, res.bot_username, res.telegram_bot_token_masked, res.bot_name);
        updateWebhookDisplay(res.webhook_secret, res.webhook_synced);
        if (res.webhook_synced) {
          toast('Đã lưu Bot ' + (res.bot_name || '@' + (res.bot_username || 'Telegram')) + ' & đồng bộ Telegram!');
        } else {
          toast('Đã lưu Bot nhưng đồng bộ webhook lỗi: ' + (res.sync_error || 'Không rõ'), true);
        }
      } catch (err) {
        toast(err.message, true);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Lưu cấu hình Bot & Đồng bộ Telegram';
      }
    });

    document.getElementById('app-name-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/admin/app-name', {
          method: 'POST',
          body: JSON.stringify({ app_name: document.getElementById('setting-app-name').value.trim() }),
        });
        applyAppName(res.app_name);
        toast('Đã cập nhật tên phần mềm: ' + res.app_name);
      } catch (err) { toast(err.message, true); }
    });

    function syncAdminDefaultPageSizeSelect(preferredVal) {
      const checked = [...document.querySelectorAll('.tx-page-size-opt:checked')].map(cb => Number(cb.value)).sort((a, b) => a - b);
      const opts = checked.length ? checked : [20];
      const sel = document.getElementById('setting-default-tx-page-size');
      if (!sel) return;
      const prev = Number(preferredVal || sel.value);
      sel.innerHTML = opts.map(n => '<option value="' + n + '">' + n + ' dòng / trang</option>').join('');
      sel.value = String(opts.includes(prev) ? prev : opts[0]);
    }
    document.querySelectorAll('.tx-page-size-opt').forEach(cb => {
      cb.addEventListener('change', () => {
        const checked = [...document.querySelectorAll('.tx-page-size-opt:checked')];
        if (!checked.length) {
          cb.checked = true;
          return;
        }
        syncAdminDefaultPageSizeSelect();
      });
    });

    document.getElementById('tx-page-size-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const options = [...document.querySelectorAll('.tx-page-size-opt:checked')].map(cb => Number(cb.value));
        const size = Number(document.getElementById('setting-default-tx-page-size').value);
        const res = await api('/api/admin/tx-page-size', {
          method: 'POST',
          body: JSON.stringify({ tx_page_size_options: options, default_tx_page_size: size }),
        });
        const nextOpts = Array.isArray(res.tx_page_size_options) && res.tx_page_size_options.length ? res.tx_page_size_options : [20, 50, 100];
        const applied = Number(res.default_tx_page_size || nextOpts[0]);
        INITIAL_CONTEXT.pageSizeOptions = nextOpts;
        INITIAL_CONTEXT.defaultPageSize = applied;
        state.pageSizeOptions = nextOpts;
        state.pageSize = applied;
        state.page = 1;
        try { localStorage.setItem('cake_tx_page_size', String(applied)); } catch {}
        renderTxPageSizeSelect();
        loadDashboard();
        toast('Đã lưu giới hạn bảng (' + nextOpts.join('/') + ') · mặc định ' + applied + ' dòng');
      } catch (err) { toast(err.message, true); }
    });

    document.getElementById('btn-reset-app-name').addEventListener('click', async () => {
      try {
        const res = await api('/api/admin/app-name', {
          method: 'POST',
          body: JSON.stringify({ app_name: '' }),
        });
        applyAppName(res.app_name);
        toast('Đã đặt lại tên phần mềm về mặc định: ' + res.app_name);
      } catch (err) { toast(err.message, true); }
    });

    document.getElementById('internal-webhook-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/admin/internal-webhooks', {
          method: 'POST',
          body: JSON.stringify({
            internal_webhook_bindings: document.getElementById('setting-internal-webhook-bindings')?.value || '',
          }),
        });
        const input = document.getElementById('setting-internal-webhook-bindings');
        if (input) input.value = res.internal_webhook_bindings || '';
        const detectedEl = document.getElementById('internal-webhook-detected-bindings');
        if (detectedEl) {
          const list = Array.isArray(res.available_service_bindings) ? res.available_service_bindings : [];
          detectedEl.textContent = list.length ? list.join(', ') : 'Chưa phát hiện Service Binding nào';
        }
        const count = Array.isArray(res.bindings) ? res.bindings.length : 0;
        toast('Đã lưu ' + count + ' Webhook nội bộ (Service Binding).');
      } catch (err) { toast(err.message, true); }
    });

    document.getElementById('scan-policy-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/admin/scan-policy', {
          method: 'POST',
          body: JSON.stringify({
            max_consecutive_scan_errors: Number(document.getElementById('setting-max-scan-errors').value),
            log_retention_days: Number(document.getElementById('setting-log-retention-days').value),
            log_level: document.getElementById('setting-log-level').value,
          }),
        });
        document.getElementById('setting-max-scan-errors').value = String(res.max_consecutive_scan_errors);
        document.getElementById('setting-log-retention-days').value = String(res.log_retention_days);
        document.getElementById('setting-log-level').value = res.log_level || 'all';
        const levelTextMap = { all: 'Tất cả', changes_and_errors: 'Có GD mới + Lỗi', error: 'Chỉ Lỗi', off: 'Tắt lưu log' };
        toast('Đã lưu: ' + res.max_consecutive_scan_errors + ' lỗi • Log: ' + (levelTextMap[res.log_level] || res.log_level) + ' • Giữ ' + res.log_retention_days + ' ngày' + (res.pruned ? ' (đã dọn ' + res.pruned + ' log cũ)' : ''));
        if (!document.getElementById('tab-admin-logs')?.classList.contains('hidden')) {
          loadAdminLogs().catch(() => {});
        }
      } catch (err) { toast(err.message, true); }
    });

    document.getElementById('logs-filter-type').addEventListener('change', () => loadAdminLogs());
    document.getElementById('logs-filter-source').addEventListener('change', () => loadAdminLogs());
    document.getElementById('logs-filter-status').addEventListener('change', () => loadAdminLogs());
    document.getElementById('btn-refresh-logs').addEventListener('click', () => loadAdminLogs());
    document.getElementById('btn-prune-logs').addEventListener('click', async () => {
      try {
        const res = await api('/api/admin/logs/prune', { method: 'POST', body: JSON.stringify({ mode: 'retention' }) });
        toast('Đã dọn ' + (res.deleted || 0) + ' dòng log quá hạn.');
        loadAdminLogs().catch(() => {});
      } catch (err) { toast(err.message, true); }
    });
    document.getElementById('btn-clear-all-logs').addEventListener('click', async () => {
      if (!confirm('Xóa toàn bộ nhật ký quét (scan_logs)?')) return;
      try {
        const res = await api('/api/admin/logs/prune', { method: 'POST', body: JSON.stringify({ mode: 'all' }) });
        toast('Đã xóa ' + (res.deleted || 0) + ' dòng log.');
        loadAdminLogs().catch(() => {});
      } catch (err) { toast(err.message, true); }
    });

    document.getElementById('domain-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/admin/domain', {
          method: 'POST',
          body: JSON.stringify({ allowed_domain: document.getElementById('setting-allowed-domain').value.trim() }),
        });
        document.getElementById('setting-allowed-domain').value = res.allowed_domain || '';
        toast(res.allowed_domain ? 'Đã lưu danh sách domain được phép: ' + res.allowed_domain : 'Đã tắt giới hạn tên miền.');
      } catch (err) { toast(err.message, true); }
    });

    document.getElementById('btn-clear-domain').addEventListener('click', async () => {
      document.getElementById('setting-allowed-domain').value = '';
      try {
        await api('/api/admin/domain', { method: 'POST', body: JSON.stringify({ allowed_domain: '' }) });
        toast('Đã tắt giới hạn tên miền.');
      } catch (err) { toast(err.message, true); }
    });

    document.getElementById('public-url-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inputEl = document.getElementById('setting-public-url');
      try {
        const res = await api('/api/admin/public-url', {
          method: 'POST',
          body: JSON.stringify({ public_url: inputEl ? inputEl.value.trim() : '' }),
        });
        if (inputEl) inputEl.value = res.public_url || '';
        renderPublicUrlHint(res.public_url, res.env_public_url, res.effective_public_url);
        toast(res.public_url ? 'Đã lưu Public URL: ' + res.public_url : 'Đã xóa Public URL trên web (tự dùng env/request URL).');
      } catch (err) { toast(err.message, true); }
    });

    document.getElementById('btn-fill-current-public-url')?.addEventListener('click', () => {
      const inputEl = document.getElementById('setting-public-url');
      if (inputEl && window.location && window.location.origin) {
        inputEl.value = window.location.origin;
        inputEl.focus();
      }
    });

    document.getElementById('btn-clear-public-url')?.addEventListener('click', async () => {
      const inputEl = document.getElementById('setting-public-url');
      try {
        const res = await api('/api/admin/public-url', {
          method: 'POST',
          body: JSON.stringify({ public_url: '' }),
        });
        if (inputEl) inputEl.value = '';
        renderPublicUrlHint(res.public_url, res.env_public_url, res.effective_public_url);
        toast('Đã xóa Public URL trên web (tự dùng env/request URL).');
      } catch (err) { toast(err.message, true); }
    });

    document.getElementById('tele-admins-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/admin/telegram-admins', {
          method: 'POST',
          body: JSON.stringify({ user_ids: document.getElementById('setting-tele-admins').value }),
        });
        document.getElementById('setting-tele-admins').value = (res.telegram_admin_users || []).join(', ');
        toast('Đã lưu danh sách Telegram Admin (' + res.telegram_admin_users.length + ' user)!');
      } catch (err) { toast(err.message, true); }
    });

    document.getElementById('setting-group-admin-only')?.addEventListener('change', async (e) => {
      const checked = Boolean(e.target.checked);
      try {
        await api('/api/admin/group-policy', {
          method: 'POST',
          body: JSON.stringify({ group_admin_only_edit: checked }),
        });
        toast(checked ? 'Đã bật: Chỉ Chủ nhóm / Admin nhóm mới được chỉnh sửa.' : 'Đã tắt: Mọi thành viên trong nhóm đều có thể chỉnh sửa.');
      } catch (err) {
        e.target.checked = !checked;
        toast(err.message, true);
      }
    });

    document.getElementById('setting-group-send-token-to-group')?.addEventListener('change', async (e) => {
      const checked = Boolean(e.target.checked);
      try {
        await api('/api/admin/group-policy', {
          method: 'POST',
          body: JSON.stringify({ group_send_token_to_group: checked }),
        });
        toast(checked ? 'Đã bật: Link token của Admin nhóm sẽ gửi thẳng vào nhóm.' : 'Đã tắt: Link token của Admin nhóm sẽ gửi qua DM riêng.');
      } catch (err) {
        e.target.checked = !checked;
        toast(err.message, true);
      }
    });

    document.getElementById('btn-copy-wh-secret').addEventListener('click', async () => {
      const v = document.getElementById('setting-webhook-secret').value;
      if (v) { await navigator.clipboard.writeText(v).catch(() => {}); toast('Đã copy Webhook Secret!'); }
    });

    document.getElementById('btn-copy-cf-rule').addEventListener('click', async () => {
      const v = document.getElementById('setting-cf-waf-rule').value;
      if (v) { await navigator.clipboard.writeText(v).catch(() => {}); toast('Đã copy Cloudflare WAF Rule!'); }
    });

    document.getElementById('btn-rotate-wh-secret').addEventListener('click', async () => {
      if (!confirm('Tạo Webhook Secret mới và đồng bộ lại với Telegram Bot? (Nhớ cập nhật lại Cloudflare WAF Rule nếu đang bật)')) return;
      try {
        const res = await api('/api/admin/webhook-secret/rotate', { method: 'POST' });
        updateWebhookDisplay(res.webhook_secret, res.webhook_synced);
        toast(res.webhook_synced ? 'Đã rotate secret và đồng bộ Telegram!' : 'Đã tạo secret mới nhưng đồng bộ Telegram lỗi: ' + res.sync_error, !res.webhook_synced);
      } catch (err) { toast(err.message, true); }
    });

    document.getElementById('btn-save-tele-menu').addEventListener('click', async () => {
      if (!state.adminSettings?.telegram_menu_config) return;
      try {
        const res = await api('/api/admin/telegram-menu', {
          method: 'POST',
          body: JSON.stringify(state.adminSettings.telegram_menu_config),
        });
        state.adminSettings.telegram_menu_config = res.telegram_menu_config;
        toast('Đã lưu và đồng bộ Menu lên Telegram Bot!');
      } catch (err) { toast(err.message, true); }
    });

    if (INITIAL_CONTEXT.error || !TOKEN) {
      showLoginView(INITIAL_CONTEXT.error);
    } else {
      enterApp();
    }
  
    // Delegated action handler (prevents stored-XSS via inline onclick interpolation)
    document.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
      if (!btn) return;
      const act = btn.getAttribute('data-action');
      const id = btn.getAttribute('data-id') || '';
      if (act === 'quick-fund') return selectQuickFund(btn.getAttribute('data-fund') || 'all');
      if (act === 'delete-passkey') return window.deleteAdminPasskeyItem && window.deleteAdminPasskeyItem(id);
      if (act === 'r2-restore') return window.restoreFromR2Key && window.restoreFromR2Key(btn.getAttribute('data-key') || '');
      if (act === 'r2-delete') return window.deleteR2BackupKey && window.deleteR2BackupKey(btn.getAttribute('data-key') || '');
      if (act === 'revoke-session') return window.revokeAdminSessionItem && window.revokeAdminSessionItem(id);
      if (act === 'revoke-my-session') return window.revokeMySessionItem && window.revokeMySessionItem(id);
      if (act === 'share-announce') return window.openShareAnnounceModal && window.openShareAnnounceModal(id);
      if (act === 'share-copy') return window.copyShareUrl && window.copyShareUrl(btn.getAttribute('data-url') || '');
      if (act === 'share-alias') return window.openShareAliasEditor && window.openShareAliasEditor(id, btn.getAttribute('data-alias') || '', btn.getAttribute('data-title') || '');
      if (act === 'share-revoke') return window.revokeOneShare && window.revokeOneShare(id);
      if (act === 'share-delete') return window.deleteOneShare && window.deleteOneShare(id);
      if (act === 'bot-quota') return window.openQuotaModal && window.openQuotaModal(id);
      if (act === 'bot-admin') return window.toggleBotUserAdmin && window.toggleBotUserAdmin(id, btn.getAttribute('data-user-id') || id, btn.getAttribute('data-next') === '1');
      if (act === 'bot-message') return window.messageBotUser && window.messageBotUser(id);
      if (act === 'bot-block') return window.toggleBotUserBlock && window.toggleBotUserBlock(id, btn.getAttribute('data-next') === '1');
      if (act === 'bot-delete') return window.deleteBotUserRow && window.deleteBotUserRow(id);
      if (act === 'job-log-detail') return window.openJobLogDetail && window.openJobLogDetail(id);
      if (act === 'job-detail-filter') {
        state.activeJobLogFilter = btn.getAttribute('data-st') || 'all';
        renderJobLogDetailModal();
        return;
      }
      if (act === 'add-webhook-header') return window.addWebhookHeaderRow && window.addWebhookHeaderRow(btn.getAttribute('data-target') || '');
      if (act === 'quota-preset') return window.applyQuotaPreset && window.applyQuotaPreset(btn.getAttribute('data-max') ?? '', btn.getAttribute('data-interval') ?? '');
      if (act === 'job-retry') return window.retryJob && window.retryJob(Number(id));
      if (act === 'job-stop') return window.stopJob && window.stopJob(Number(id));
      if (act === 'job-remove') return window.removeJob && window.removeJob(Number(id));
      if (act === 'remove-parent') return btn.parentElement && btn.parentElement.remove();
      if (act === 'source-edit') return window.editSource && window.editSource(Number(id), btn.getAttribute('data-focus') || undefined);
      if (act === 'source-toggle-notify') return window.toggleNotify && window.toggleNotify(Number(id), Number(btn.getAttribute('data-next') || 0));
      if (act === 'source-backfill') return window.backfillAll && window.backfillAll(Number(id));
      if (act === 'source-scan') return window.scanOne && window.scanOne(Number(id));
      if (act === 'source-browser-scan') return window.scanOneViaBrowser && window.scanOneViaBrowser(Number(id));
      if (act === 'source-toggle') return window.toggleSource && window.toggleSource(Number(id), Number(btn.getAttribute('data-next') || 0));
      if (act === 'source-delete') return window.deleteSource && window.deleteSource(Number(id));
      if (act === 'tx-resend') return window.openResendSingle && window.openResendSingle(Number(id));
      if (act === 'tx-edit') return window.openEditTx && window.openEditTx(Number(id));
      if (act === 'move-quick-item') return window.moveQuickItem && window.moveQuickItem(Number(btn.getAttribute('data-idx') || 0), Number(btn.getAttribute('data-dir') || 0));
      if (act === 'filter-log-error-code') {
        const sel = document.getElementById('logs-filter-error-code');
        const code = btn.getAttribute('data-code') || 'all';
        if (sel) {
          const hasOpt = Array.from(sel.options).some((o) => o.value === code);
          sel.value = hasOpt ? (sel.value === code ? 'all' : code) : 'all';
          loadAdminLogs();
        }
        return;
      }
      if (act === 'tg-pick-remove') {
        return toggleTelegramRecipientInPicker(btn.getAttribute('data-prefix') || '', btn.getAttribute('data-chat-id') || '', false);
      }
    });
    document.addEventListener('change', (e) => {
      const el = e.target && e.target.closest ? e.target.closest('[data-change-action]') : null;
      if (!el) return;
      const act = el.getAttribute('data-change-action');
      if (act === 'tx-select') return window.toggleTxSelect && window.toggleTxSelect(Number(el.getAttribute('data-id') || el.value || 0), Boolean(el.checked));
      if (act === 'quick-item-toggle') return window.toggleQuickItem && window.toggleQuickItem(Number(el.getAttribute('data-idx') || 0), Boolean(el.checked));
      if (act === 'bot-command-toggle') return window.toggleBotCommand && window.toggleBotCommand(el.getAttribute('data-cmd') || '', Boolean(el.checked));
      if (act === 'tg-pick-toggle') return toggleTelegramRecipientInPicker(el.getAttribute('data-prefix') || '', el.getAttribute('data-chat-id') || el.value || '', Boolean(el.checked));
    });`;

const APP_CSS_TAG = fnv1aHex(APP_CSS);
const APP_JS_TAG = fnv1aHex(APP_CLIENT_JS);
export const APP_CSS_PATH = `/assets/app.${APP_CSS_TAG}.css`;
export const APP_JS_PATH = `/assets/app.${APP_JS_TAG}.js`;
const APP_CSS_BYTES = assetEncoder.encode(APP_CSS);
const APP_JS_BYTES = assetEncoder.encode(APP_CLIENT_JS);

export function handleStaticAssetRequest(request) {
  let pathname = '';
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return null;
  }
  let bytes = null;
  let contentType = '';
  let tag = '';
  if (pathname === APP_CSS_PATH) {
    bytes = APP_CSS_BYTES;
    contentType = 'text/css; charset=utf-8';
    tag = APP_CSS_TAG;
  } else if (pathname === APP_JS_PATH) {
    bytes = APP_JS_BYTES;
    contentType = 'application/javascript; charset=utf-8';
    tag = APP_JS_TAG;
  } else {
    return null;
  }
  const method = String(request.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: {
        Allow: 'GET, HEAD',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  const etag = `"${tag}"`;
  const headers = {
    'Content-Type': contentType,
    'Cache-Control': 'public, max-age=31536000, immutable',
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };
  const ifNoneMatch = request.headers?.get('if-none-match') || '';
  if (ifNoneMatch) {
    const candidates = ifNoneMatch.split(',').map((s) => s.trim().replace(/^W\//i, ''));
    if (candidates.includes(etag) || candidates.includes('*')) {
      return new Response(null, { status: 304, headers });
    }
  }
  return new Response(method === 'HEAD' ? null : bytes, { status: 200, headers });
}

