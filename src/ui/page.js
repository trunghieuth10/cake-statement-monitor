// src/ui/page.js

export function renderAppHtml(initialContext = {}) {
  const safeInitialJson = JSON.stringify(initialContext || {}).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Cake Statement Monitor — Quản lý Quỹ Chung</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js"></script>

  <script>
    tailwind.config = {
      theme: {
        extend: {
          colors: {
            cake: { 50: '#fdf2f8', 100: '#fce7f3', 500: '#ec4899', 600: '#db2777', 700: '#be185d' }
          }
        }
      }
    };
  </script>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');
    body { font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
    .tabular-nums { font-variant-numeric: tabular-nums; }
  </style>
</head>
<body class="bg-slate-50 text-slate-800 min-h-screen flex flex-col antialiased">
  <div id="toast-container" class="fixed top-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"></div>

  <!-- Admin Login View -->
  <div id="login-view" class="hidden flex-1 flex items-center justify-center p-4">
    <div class="bg-white border border-slate-200 rounded-2xl shadow-sm max-w-md w-full p-8">
      <div class="w-14 h-14 rounded-2xl bg-gradient-to-br from-cake-500 to-indigo-600 text-white flex items-center justify-center mx-auto mb-5 shadow-sm">
        <svg class="w-7 h-7" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
        </svg>
      </div>
      <h1 class="text-xl font-bold text-slate-900 text-center mb-1">Cake Statement Monitor</h1>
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
                <h1 class="text-base sm:text-lg font-bold text-slate-900">Cake Statement Monitor</h1>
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
          <button type="button" data-tab="admin-settings" class="hidden tab-btn whitespace-nowrap py-3 px-1 border-b-2 font-medium text-sm border-transparent text-slate-500 hover:text-slate-700">
            Cài đặt
          </button>
        </nav>
      </div>
    </header>

    <main class="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
      <!-- TAB 1: DASHBOARD -->
      <section id="tab-dashboard" class="space-y-5">
        <div class="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 shadow-xs space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <button type="button" data-preset="today" class="date-preset-btn px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700">Hôm nay</button>
              <button type="button" data-preset="7d" class="date-preset-btn px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700">7 ngày</button>
              <button type="button" data-preset="month" class="date-preset-btn px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700">Tháng này</button>
              <button type="button" data-preset="prev_month" class="date-preset-btn px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700">Tháng trước</button>
              <button type="button" data-preset="year" class="date-preset-btn px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700">Năm nay</button>
              <button type="button" data-preset="all" class="date-preset-btn px-2.5 py-1 rounded-lg border border-cake-200 bg-cake-50 text-xs font-semibold text-cake-700">Tất cả</button>
            </div>
            <button type="button" id="btn-reset-filters" class="text-xs font-medium text-slate-500 hover:text-rose-600">Xóa lọc</button>
          </div>

          <div class="grid grid-cols-2 lg:grid-cols-12 gap-2.5 sm:gap-3 items-end">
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
            <h2 class="text-sm font-bold text-slate-900 mb-3">Dòng tiền Thu vs Chi theo ngày</h2>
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

        <div class="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div class="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 class="text-sm font-bold text-slate-900">Chi tiết giao dịch</h2>
              <p id="tx-table-subtitle" class="text-xs text-slate-500">0 giao dịch</p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <button id="btn-open-resend" type="button" class="px-3 py-2 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-800">
                Gửi lại Tele
              </button>
              <button id="btn-open-import" type="button" class="px-3 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-xs font-semibold text-indigo-700">
                + Import cũ
              </button>
              <button id="btn-export-csv" type="button" class="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-emerald-700">
                Xuất CSV (Excel)
              </button>
            </div>
          </div>
          <div class="overflow-x-auto">
            <table class="min-w-full divide-y divide-slate-200 text-sm">
              <thead class="bg-slate-50 text-slate-500 text-xs uppercase">
                <tr>
                  <th id="th-tx-select" class="px-3 py-3 text-center w-9">
                    <input id="tx-select-all" type="checkbox" class="w-4 h-4 rounded border-slate-300 text-cake-600" />
                  </th>
                  <th class="px-4 py-3 text-left">Thời gian</th>
                  <th class="px-4 py-3 text-left">Quỹ</th>
                  <th class="px-4 py-3 text-left">Loại</th>
                  <th class="px-4 py-3 text-left">Đối tác</th>
                  <th class="px-4 py-3 text-left">Nội dung &amp; Ghi chú</th>
                  <th class="px-4 py-3 text-right">Số tiền</th>
                  <th id="th-tx-actions" class="px-4 py-3 text-right"></th>
                </tr>
              </thead>
              <tbody id="tx-tbody" class="divide-y divide-slate-100"></tbody>
            </table>
          </div>
          <div class="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
            <span id="tx-page-info">Trang 1 / 1</span>
            <div class="flex gap-2">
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
          <h2 id="fund-form-title" class="text-base font-bold text-slate-900 mb-4">Thêm link sao kê Cake mới</h2>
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
            <div id="fund-chat-id-wrap" class="hidden">
              <label class="block text-xs font-semibold text-slate-700 mb-1">Telegram Chat ID nhận thông báo (tùy chọn)</label>
              <input id="fund-chat-id" type="text" placeholder="VD: -100123456789 hoặc để trống" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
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
            <label class="flex items-center gap-2.5 cursor-pointer select-none pt-1">
              <input id="fund-notify-enabled" type="checkbox" checked class="w-4 h-4 rounded border-slate-300 text-cake-600 focus:ring-cake-500" />
              <span class="text-xs font-medium text-slate-700">Gửi tin nhắn Telegram khi phát hiện giao dịch mới</span>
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

      <!-- TAB 4: ADMIN SETTINGS -->
      <section id="tab-admin-settings" class="hidden grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div class="lg:col-span-5 space-y-6">
          <!-- Đổi mật khẩu Admin -->
          <div id="admin-password-card" class="bg-white border border-slate-200 rounded-2xl p-6">
            <h2 class="text-base font-bold text-slate-900 mb-4">Đổi mật khẩu Admin</h2>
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

          <!-- Giới hạn tên miền -->
          <div class="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
            <div>
              <h2 class="text-base font-bold text-slate-900">Tên miền được phép truy cập</h2>
              <p class="text-xs text-slate-500 mt-1">Khi đã lưu, mọi truy cập từ tên miền khác (như workers.dev dự phòng) sẽ bị chặn (403). Để trống để tắt giới hạn.</p>
            </div>
            <form id="domain-form" class="space-y-3">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Allowed Domain</label>
                <input id="setting-allowed-domain" type="text" placeholder="vd: cake.example.com" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-mono" />
              </div>
              <div class="flex gap-2">
                <button type="submit" class="flex-1 py-2 px-4 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold">Lưu Domain</button>
                <button type="button" id="btn-clear-domain" class="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50">Xóa</button>
              </div>
            </form>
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
          </div>
        </div>

        <div class="lg:col-span-7 space-y-6">
          <!-- Cấu hình Telegram Bot API -->
          <div class="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div class="flex items-start justify-between gap-3">
              <div>
                <h2 class="text-base font-bold text-slate-900">Cấu hình Telegram Bot API</h2>
                <p class="text-xs text-slate-500 mt-1">Nhập Bot Token từ <code>@BotFather</code> (lưu trong D1, không dùng biến môi trường). Khi lưu sẽ tự động rotate Webhook Secret, cập nhật Allowed Domain và đồng bộ webhook + menu lên Telegram.</p>
              </div>
              <span id="tele-bot-status-badge" class="px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-600 whitespace-nowrap">Chưa cấu hình</span>
            </div>
            <form id="tele-bot-form" class="space-y-3">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Telegram Bot Token</label>
                <input id="setting-tele-bot-token" type="password" required autocomplete="off" placeholder="123456789:ABCdefGHIjklMNOpqrSTUvwxYZ" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-mono" />
              </div>
              <button type="submit" id="btn-save-tele-bot" class="w-full py-2.5 px-4 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold transition">
                Lưu API, Rotate Secret &amp; Đồng bộ Telegram
              </button>
            </form>
          </div>

          <!-- Telegram Webhook Secret & Cloudflare WAF Rule -->
          <div class="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div class="flex items-start justify-between gap-3">
              <div>
                <h2 class="text-base font-bold text-slate-900">Telegram Webhook Secret &amp; Cloudflare WAF</h2>
                <p class="text-xs text-slate-500 mt-1">Hệ thống tự sinh secret, lưu D1 và tự động gọi <code>setWebhook</code> tới Telegram Bot. Dùng biểu thức bên dưới để cấu hình Cloudflare Security Rule.</p>
              </div>
              <span id="webhook-sync-badge" class="px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-600 whitespace-nowrap">Đang kiểm tra</span>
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

          <!-- Menu & Quick Menu Telegram -->
          <div class="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div>
              <h2 class="text-base font-bold text-slate-900">Menu &amp; Quick Menu Telegram Bot</h2>
              <p class="text-xs text-slate-500 mt-1">Bật/tắt các lệnh chức năng và sắp xếp thứ tự các nút trong Quick Menu (<code>/menu</code>, <code>/start</code>).</p>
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
    </main>
  </div>


  <!-- Modal: Share Public Dashboard -->
  <div id="share-modal" class="hidden fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
    <div class="bg-white border border-slate-200 rounded-2xl shadow-xl max-w-lg w-full p-6 space-y-5">
      <div class="flex items-center justify-between">
        <div>
          <h3 class="text-base font-bold text-slate-900">Chia sẻ Public Dashboard (Chỉ xem)</h3>
          <p class="text-xs text-slate-500 mt-0.5">Tạo liên kết chỉ xem cho người khác theo dõi sao kê.</p>
        </div>
        <button type="button" id="btn-close-share-modal" class="text-slate-400 hover:text-slate-600 text-lg font-bold">&times;</button>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Phạm vi quỹ</label>
          <select id="share-source" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
            <option value="all">Tất cả các quỹ</option>
          </select>
        </div>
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
          </select>
        </div>
      </div>
      <div class="flex flex-wrap gap-2">
        <button id="btn-create-share" type="button" class="flex-1 py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition">
          Tạo link chia sẻ
        </button>
        <button id="btn-revoke-share" type="button" class="hidden py-2.5 px-4 rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-semibold transition">
          Thu hồi link cũ
        </button>
      </div>
      <div id="share-result-wrap" class="hidden space-y-2 pt-1">
        <label class="block text-xs font-semibold text-slate-700">Liên kết Public Dashboard:</label>
        <div class="flex gap-2">
          <input id="share-url-output" type="text" readonly class="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono text-slate-700" />
          <button id="btn-copy-share" type="button" class="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700">
            Copy
          </button>
        </div>
      </div>
    </div>
  </div>


  <!-- Modal: Resend Transactions to Telegram -->
  <div id="tx-resend-modal" class="hidden fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
    <div class="bg-white border border-slate-200 rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4">
      <div class="flex items-center justify-between">
        <div>
          <h3 class="text-base font-bold text-slate-900">Gửi lại giao dịch lên Telegram</h3>
          <p id="resend-count-label" class="text-xs text-slate-500 mt-0.5">Đang chọn 0 giao dịch</p>
        </div>
        <button type="button" id="btn-close-resend-modal" class="text-slate-400 hover:text-slate-600 text-lg font-bold">&times;</button>
      </div>
      <form id="tx-resend-form" class="space-y-3">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Nơi nhận tin nhắn</label>
          <select id="resend-target" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
            <option value="source">Nhóm / Tele quản lý của quỹ</option>
            <option value="self">Chính tôi / Tele Admin</option>
            <option value="custom">Nhập Chat ID tùy chọn</option>
          </select>
        </div>
        <div id="resend-custom-wrap" class="hidden">
          <label class="block text-xs font-semibold text-slate-700 mb-1">Telegram Chat ID / Group ID</label>
          <input id="resend-custom-chat-id" type="text" placeholder="VD: 554395315 hoặc -100123456789" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-mono" />
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" id="btn-cancel-resend-modal" class="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium">Hủy</button>
          <button type="submit" id="btn-submit-resend" class="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold">Gửi ngay</button>
        </div>
      </form>
    </div>
  </div>

  <!-- Modal: Edit / Note Transaction -->
  <div id="tx-edit-modal" class="hidden fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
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

  <!-- Modal: Import Historical Transactions -->
  <div id="tx-import-modal" class="hidden fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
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

  <script>
    const INITIAL_CONTEXT = ${safeInitialJson};
    const urlParams = new URLSearchParams(window.location.search);
    let TOKEN = urlParams.get('token') || INITIAL_CONTEXT.token || sessionStorage.getItem('cake_token') || '';
    let ROLE = INITIAL_CONTEXT.role || sessionStorage.getItem('cake_role') || 'chat';
    let AUTH_METHOD = INITIAL_CONTEXT.authMethod || sessionStorage.getItem('cake_auth_method') || '';
    let CHAT_TITLE = INITIAL_CONTEXT.chatTitle || sessionStorage.getItem('cake_title') || 'Telegram User';
    let CHAT_TYPE = INITIAL_CONTEXT.chatType || sessionStorage.getItem('cake_chat_type') || 'private';
    let LOCKED_SOURCE_ID = INITIAL_CONTEXT.lockedSourceId || sessionStorage.getItem('cake_locked_source') || 'all';

    if (urlParams.get('token') && INITIAL_CONTEXT.token) {
      sessionStorage.setItem('cake_token', TOKEN);
      sessionStorage.setItem('cake_role', ROLE);
      sessionStorage.setItem('cake_auth_method', AUTH_METHOD);
      sessionStorage.setItem('cake_title', CHAT_TITLE);
      sessionStorage.setItem('cake_chat_type', CHAT_TYPE);
      sessionStorage.setItem('cake_locked_source', LOCKED_SOURCE_ID);
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    const state = {
      sources: [],
      transactions: [],
      selectedTxIds: new Set(),
      resendIds: [],
      analytics: null,
      adminSettings: null,
      page: 1,
      totalPages: 1,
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

    function esc(s) {
      return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    }

    function toast(msg, isError = false) {
      const el = document.createElement('div');
      el.className = 'pointer-events-auto px-4 py-3 rounded-xl shadow-lg text-sm font-medium text-white ' + (isError ? 'bg-rose-600' : 'bg-slate-900');
      el.textContent = msg;
      document.getElementById('toast-container').appendChild(el);
      setTimeout(() => el.remove(), 3500);
    }

    async function api(path, opts = {}) {
      const res = await fetch(path, {
        ...opts,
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
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Lỗi kết nối API');
      return data;
    }

    function showLoginView(errMsg) {
      document.getElementById('app-shell').classList.add('hidden');
      document.getElementById('login-view').classList.remove('hidden');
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
    }

    function enterApp() {
      document.getElementById('login-view').classList.add('hidden');
      document.getElementById('app-shell').classList.remove('hidden');
      document.getElementById('header-user-name').textContent = CHAT_TITLE;
      const badge = document.getElementById('header-chat-badge');
      const settingsTabBtn = document.querySelector('[data-tab="settings"]');
      const openShareBtn = document.getElementById('btn-open-share');
      const adminTabBtn = document.querySelector('[data-tab="admin-settings"]');
      const scanAllBtn = document.getElementById('btn-scan-all');
      const logoutBtn = document.getElementById('btn-logout');

      if (ROLE === 'viewer') {
        badge.textContent = 'Public (Chỉ xem)';
        badge.className = 'px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200';
        settingsTabBtn.classList.add('hidden');
        openShareBtn.classList.add('hidden');
        adminTabBtn.classList.add('hidden');
        scanAllBtn.classList.add('hidden');
        logoutBtn.classList.add('hidden');
        document.getElementById('btn-open-import').classList.add('hidden');
        document.getElementById('btn-open-resend').classList.add('hidden');
        document.getElementById('th-tx-select').classList.add('hidden');
        document.getElementById('th-tx-actions').classList.add('hidden');
        document.getElementById('fund-chat-id-wrap').classList.add('hidden');
        document.getElementById('btn-revoke-share').classList.add('hidden');
      } else if (ROLE === 'admin') {
        badge.textContent = 'Admin';
        badge.className = 'px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200';
        settingsTabBtn.classList.remove('hidden');
        openShareBtn.classList.remove('hidden');
        adminTabBtn.classList.remove('hidden');
        scanAllBtn.classList.remove('hidden');
        logoutBtn.classList.remove('hidden');
        document.getElementById('btn-open-import').classList.remove('hidden');
        document.getElementById('btn-open-resend').classList.remove('hidden');
        document.getElementById('th-tx-select').classList.remove('hidden');
        document.getElementById('th-tx-actions').classList.remove('hidden');
        document.getElementById('fund-chat-id-wrap').classList.remove('hidden');
        document.getElementById('btn-revoke-share').classList.remove('hidden');
        const isTeleAdminAuth = AUTH_METHOD === 'tele_admin';
        document.getElementById('pw-current-wrap').classList.toggle('hidden', isTeleAdminAuth);
        document.getElementById('pw-current').required = !isTeleAdminAuth;
        document.getElementById('pw-tele-admin-hint').classList.toggle('hidden', !isTeleAdminAuth);
        loadAdminSettings().catch(() => {});
      } else {
        badge.textContent = CHAT_TYPE === 'private' ? 'Cá nhân' : 'Nhóm';
        badge.className = 'px-2 py-0.5 rounded-full text-xs font-medium bg-indigo-50 text-indigo-700 border border-indigo-100';
        settingsTabBtn.classList.remove('hidden');
        openShareBtn.classList.remove('hidden');
        adminTabBtn.classList.add('hidden');
        scanAllBtn.classList.remove('hidden');
        logoutBtn.classList.remove('hidden');
        document.getElementById('btn-open-import').classList.remove('hidden');
        document.getElementById('btn-open-resend').classList.remove('hidden');
        document.getElementById('th-tx-select').classList.remove('hidden');
        document.getElementById('th-tx-actions').classList.remove('hidden');
        document.getElementById('fund-chat-id-wrap').classList.add('hidden');
        document.getElementById('btn-revoke-share').classList.add('hidden');
      }
      resetIdleTimer();
      Promise.all([loadSources(), loadDashboard()]).catch(() => {});
    }

    let idleTimer = null;
    function resetIdleTimer() {
      if (idleTimer) clearTimeout(idleTimer);
      if (!TOKEN || ROLE === 'viewer') return;
      idleTimer = setTimeout(() => {
        logout('Phiên đã tự hết hạn sau 5 phút không hoạt động.');
      }, 5 * 60 * 1000);
    }
    ['click', 'keydown', 'mousemove', 'scroll', 'touchstart'].forEach(ev => {
      document.addEventListener(ev, resetIdleTimer, { passive: true });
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
      if (idleTimer) clearTimeout(idleTimer);
      TOKEN = '';
      ROLE = 'chat';
      AUTH_METHOD = '';
      LOCKED_SOURCE_ID = 'all';
      sessionStorage.removeItem('cake_token');
      sessionStorage.removeItem('cake_role');
      sessionStorage.removeItem('cake_auth_method');
      sessionStorage.removeItem('cake_title');
      sessionStorage.removeItem('cake_chat_type');
      sessionStorage.removeItem('cake_locked_source');
      showLoginView(errMsg);
    }

    function resetFundForm() {
      document.getElementById('fund-form').reset();
      document.getElementById('fund-edit-id').value = '';
      document.getElementById('fund-scan-interval').value = '5';
      document.getElementById('fund-notify-enabled').checked = true;
      document.getElementById('fund-url').required = true;
      document.getElementById('fund-url-wrap').classList.remove('hidden');
      document.getElementById('fund-form-title').textContent = 'Thêm link sao kê Cake mới';
      document.getElementById('btn-save-fund').textContent = 'Lưu cấu hình & Đồng bộ';
      document.getElementById('btn-cancel-edit').classList.add('hidden');
    }

    window.editSource = (id) => {
      const s = state.sources.find(x => Number(x.id) === Number(id));
      if (!s) return;
      document.getElementById('fund-edit-id').value = String(s.id);
      document.getElementById('fund-url').required = false;
      document.getElementById('fund-url-wrap').classList.add('hidden');
      document.getElementById('fund-name').value = s.alias_name || '';
      document.getElementById('fund-notify-type').value = s.notify_type || 'all';
      document.getElementById('fund-min-amount').value = String(s.min_amount || 0);
      document.getElementById('fund-scan-interval').value = String(s.scan_interval_minutes || 5);
      document.getElementById('fund-notify-enabled').checked = Number(s.notify_enabled ?? 1) !== 0;
      if (ROLE === 'admin') {
        document.getElementById('fund-chat-id').value = s.chat_id === 'admin' ? '' : (s.chat_id || '');
      }
      document.getElementById('fund-form-title').textContent = 'Chỉnh sửa quỹ #' + s.id;
      document.getElementById('btn-save-fund').textContent = 'Cập nhật cấu hình';
      document.getElementById('btn-cancel-edit').classList.remove('hidden');
      document.getElementById('fund-name').focus();
    };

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

    async function loadSources() {
      const res = await api('/api/sources');
      state.sources = res.items || [];
      document.getElementById('settings-fund-count').textContent = state.sources.length;

      const select = document.getElementById('filter-fund');
      const prev = select.value;
      const optionsHtml = '<option value="all">Tất cả các quỹ</option>' +
        state.sources.map(s => '<option value="' + s.id + '">' + esc(s.alias_name || s.encoded_id || ('Quỹ #' + s.id)) + '</option>').join('');
      select.innerHTML = optionsHtml;
      if (ROLE === 'viewer' && LOCKED_SOURCE_ID && LOCKED_SOURCE_ID !== 'all') {
        select.value = LOCKED_SOURCE_ID;
        select.disabled = true;
      } else {
        select.disabled = false;
        if ([...select.options].some(o => o.value === prev)) select.value = prev;
      }

      const shareSelect = document.getElementById('share-source');
      if (shareSelect) {
        const prevShare = shareSelect.value;
        shareSelect.innerHTML = optionsHtml;
        if ([...shareSelect.options].some(o => o.value === prevShare)) shareSelect.value = prevShare;
      }

      const importSelect = document.getElementById('import-source-id');
      if (importSelect) {
        const prevImp = importSelect.value;
        importSelect.innerHTML = state.sources.map(s => '<option value="' + s.id + '">' + esc(s.alias_name || s.encoded_id || ('Quỹ #' + s.id)) + '</option>').join('');
        if ([...importSelect.options].some(o => o.value === prevImp)) importSelect.value = prevImp;
      }

      const listEl = document.getElementById('sources-list');
      if (!state.sources.length) {
        listEl.innerHTML = '<p class="text-sm text-slate-500">Chưa có quỹ nào. Hãy thêm link sao kê Cake ở bên trái.</p>';
        return;
      }
      listEl.innerHTML = state.sources.map(s => {
        const notifyOn = Number(s.notify_enabled ?? 1) !== 0;
        return \`
        <div class="border border-slate-200 rounded-xl p-4 flex flex-col gap-3">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-bold text-slate-900">#\${s.id} \${esc(s.alias_name || s.encoded_id)}</span>
                <span class="px-2 py-0.5 rounded-full text-xs \${s.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}">
                  \${s.is_active ? 'Đang quét' : 'Tạm dừng'}
                </span>
                <span class="px-2 py-0.5 rounded-full text-xs \${notifyOn ? 'bg-cake-50 text-cake-700' : 'bg-slate-100 text-slate-500'}">
                  \${notifyOn ? 'Báo tin: Bật' : 'Báo tin: Tắt'}
                </span>
                <span class="px-2 py-0.5 rounded-full text-xs bg-indigo-50 text-indigo-700">
                  Mỗi \${fmtInterval(s.scan_interval_minutes)}
                </span>
              </div>
              <div class="text-xs text-slate-500 mt-1.5">
                Số dư: <strong>\${fmtVND(s.balance)}</strong> • Lọc: \${s.notify_type} (≥ \${fmtVND(s.min_amount)})
                \${ROLE === 'admin' ? ' • Chat: <code>' + esc(s.chat_id) + '</code>' : ''}
              </div>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <button onclick="editSource(\${s.id})" class="px-2.5 py-1.5 rounded-lg border border-cake-200 text-cake-700 bg-cake-50 hover:bg-cake-100 font-medium">Sửa</button>
            <button onclick="toggleNotify(\${s.id}, \${notifyOn ? 0 : 1})" class="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50">\${notifyOn ? 'Tắt báo tin' : 'Bật báo tin'}</button>
            \${Number(s.backfill_done) === 1 ? '<span class="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-medium">Đã đủ lịch sử</span>' : \`<button onclick="backfillAll(\${s.id})" class="px-2.5 py-1.5 rounded-lg border border-indigo-200 text-indigo-700 bg-indigo-50 hover:bg-indigo-100 font-medium">Tải đủ lịch sử</button>\`}
            <button onclick="scanOne(\${s.id})" class="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50">Quét</button>
            <button onclick="toggleSource(\${s.id}, \${s.is_active ? 0 : 1})" class="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50">\${s.is_active ? 'Tạm dừng' : 'Bật quét'}</button>
            <button onclick="deleteSource(\${s.id})" class="px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50">Xóa</button>
          </div>
        </div>
      \`;
      }).join('');
    }

    async function loadDashboard() {
      const p = getFilterParams();
      const [analytics, txData] = await Promise.all([
        api('/api/analytics?' + p.toString()),
        api('/api/transactions?' + p.toString() + '&page=' + state.page + '&limit=20'),
      ]);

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
      renderTable(txData);
    }

    function renderCharts() {
      if (!state.analytics) return;
      const daily = state.analytics.daily_series || [];
      if (state.cashflowChart) state.cashflowChart.destroy();
      state.cashflowChart = new Chart(document.getElementById('chart-cashflow'), {
        type: 'bar',
        data: {
          labels: daily.map(d => d.date),
          datasets: [
            { label: 'Thu', data: daily.map(d => d.income), backgroundColor: '#10b981', borderRadius: 4 },
            { label: 'Chi', data: daily.map(d => d.expense), backgroundColor: '#f43f5e', borderRadius: 4 },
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
    }

    function renderTable(txData) {
      state.transactions = txData.items || [];
      state.totalPages = txData.totalPages || 1;
      document.getElementById('tx-table-subtitle').textContent = txData.total + ' giao dịch';
      document.getElementById('tx-page-info').textContent = 'Trang ' + txData.page + ' / ' + state.totalPages;
      document.getElementById('btn-prev-page').disabled = txData.page <= 1;
      document.getElementById('btn-next-page').disabled = txData.page >= state.totalPages;

      const tbody = document.getElementById('tx-tbody');
      if (!state.transactions.length) {
        tbody.innerHTML = '<tr><td colspan="8" class="px-4 py-8 text-center text-slate-400">Không có giao dịch nào</td></tr>';
        return;
      }
      tbody.innerHTML = state.transactions.map(tx => {
        const isInc = tx.tx_type === 'income';
        const checked = state.selectedTxIds.has(Number(tx.id)) ? 'checked' : '';
        const selectCell = ROLE === 'viewer'
          ? ''
          : '<td class="px-3 py-3 text-center"><input type="checkbox" class="tx-select-cb w-4 h-4 rounded border-slate-300 text-cake-600" value="' + tx.id + '" ' + checked + ' onchange="toggleTxSelect(' + tx.id + ', this.checked)" /></td>';
        const noteHtml = tx.note
          ? '<div class="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[11px]">📝 ' + esc(tx.note) + '</div>'
          : '';
        const actionCell = ROLE === 'viewer'
          ? ''
          : '<td class="px-4 py-3 text-right whitespace-nowrap space-x-1"><button onclick="openResendSingle(' + tx.id + ')" class="px-2 py-1 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-xs font-medium text-amber-800">Gửi</button><button onclick="openEditTx(' + tx.id + ')" class="px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-medium text-slate-700">Sửa</button></td>';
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
      }).join('');
    }

    window.backfillAll = async (id) => {
      let totalInserted = 0;
      let rounds = 0;
      try {
        toast('Bắt đầu tải toàn bộ lịch sử từ Cake...');
        while (rounds < 30) {
          rounds++;
          const res = await api('/api/sources/' + id + '/backfill', { method: 'POST' });
          totalInserted += Number(res.insertedCount || 0);
          if (!res.hasMore) {
            toast('Đã tải xong 100% lịch sử (+' + totalInserted + ' giao dịch mới)!');
            break;
          }
          toast('Đang tải tiếp lịch sử... (+' + totalInserted + ' giao dịch)');
        }
        await Promise.all([loadSources(), loadDashboard()]);
      } catch (e) { toast(e.message, true); }
    };

    window.scanOne = async (id) => {
      try {
        toast('Đang quét quỹ...');
        const res = await api('/api/sources/' + id + '/scan', { method: 'POST' });
        toast('Quét xong! Phát hiện ' + (res.insertedCount || 0) + ' giao dịch mới.');
        await Promise.all([loadSources(), loadDashboard()]);
      } catch (e) { toast(e.message, true); }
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

    document.getElementById('btn-logout').addEventListener('click', () => logout(''));
    document.getElementById('btn-cancel-edit').addEventListener('click', resetFundForm);

    document.getElementById('btn-create-share').addEventListener('click', async () => {
      try {
        const res = await api('/api/share', {
          method: 'POST',
          body: JSON.stringify({
            source_id: document.getElementById('share-source').value,
            ttl_value: Number(document.getElementById('share-ttl-value').value || 7),
            ttl_unit: document.getElementById('share-ttl-unit').value || 'day',
          }),
        });
        document.getElementById('share-url-output').value = res.share_url;
        document.getElementById('share-result-wrap').classList.remove('hidden');
        toast('Đã tạo link Public Dashboard (' + res.expires_label + ')!');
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
        document.getElementById('tab-admin-settings').classList.toggle('hidden', target !== 'admin-settings');
        document.querySelectorAll('.tab-btn').forEach(b => {
          const active = b.dataset.tab === target;
          b.classList.toggle('border-cake-600', active);
          b.classList.toggle('text-cake-600', active);
          b.classList.toggle('border-transparent', !active);
          b.classList.toggle('text-slate-500', !active);
        });
      });
    });

    document.getElementById('fund-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = document.getElementById('fund-edit-id').value;
      try {
        const payload = {
          alias_name: document.getElementById('fund-name').value.trim() || null,
          notify_type: document.getElementById('fund-notify-type').value,
          min_amount: Number(document.getElementById('fund-min-amount').value || 0),
          scan_interval_minutes: Math.min(1440, Math.max(1, Number(document.getElementById('fund-scan-interval').value || 5))),
          notify_enabled: document.getElementById('fund-notify-enabled').checked,
        };
        const chatIdVal = document.getElementById('fund-chat-id').value.trim();
        if (ROLE === 'admin' && chatIdVal) {
          payload.chat_id = chatIdVal;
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
        document.querySelectorAll('.date-preset-btn').forEach(b => {
          const active = b.dataset.preset === p;
          b.className = active
            ? 'date-preset-btn px-2.5 py-1 rounded-lg border border-cake-200 bg-cake-50 text-xs font-semibold text-cake-700'
            : 'date-preset-btn px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700';
        });
        state.page = 1;
        loadDashboard();
      });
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
      state.page = 1;
      loadDashboard();
    });

    ['filter-fund', 'filter-from', 'filter-to', 'filter-type', 'filter-sort'].forEach(id => {
      document.getElementById(id).addEventListener('change', () => { state.page = 1; loadDashboard(); });
    });
    ['filter-search', 'filter-min-amount', 'filter-max-amount'].forEach(id => document.getElementById(id).addEventListener('input', () => { state.page = 1; loadDashboard(); }));
    document.getElementById('btn-prev-page').addEventListener('click', () => { if (state.page > 1) { state.page--; loadDashboard(); } });
    document.getElementById('btn-next-page').addEventListener('click', () => { if (state.page < state.totalPages) { state.page++; loadDashboard(); } });
    document.getElementById('btn-refresh').addEventListener('click', () => Promise.all([loadSources(), loadDashboard()]));
    document.getElementById('btn-scan-all').addEventListener('click', async () => {
      try {
        toast('Đang quét tất cả quỹ...');
        await api('/api/scan', { method: 'POST' });
        toast('Quét hoàn tất!');
        await Promise.all([loadSources(), loadDashboard()]);
      } catch (e) { toast(e.message, true); }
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
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = 'cake-statement.csv';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(blobUrl);
      } catch (e) { toast(e.message, true); }
    });
    document.getElementById('doughnut-mode-expense').addEventListener('click', () => { state.doughnutMode = 'expense'; renderCharts(); });
    document.getElementById('doughnut-mode-income').addEventListener('click', () => { state.doughnutMode = 'income'; renderCharts(); });



    function updateResendButtonLabel() {
      const btn = document.getElementById('btn-open-resend');
      const count = state.selectedTxIds.size;
      btn.textContent = count > 0 ? 'Gửi lại Tele (' + count + ')' : 'Gửi lại Tele';
    }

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

    function openResendModal(ids) {
      if (!ids || !ids.length) {
        toast('Hãy tích chọn ít nhất 1 giao dịch hoặc bấm nút Gửi ở từng dòng.', true);
        return;
      }
      state.resendIds = ids.slice(0, 20);
      document.getElementById('resend-count-label').textContent = 'Đang chọn ' + state.resendIds.length + ' giao dịch';
      document.getElementById('tx-resend-modal').classList.remove('hidden');
    }

    window.openResendSingle = (id) => openResendModal([Number(id)]);
    document.getElementById('btn-open-resend').addEventListener('click', () => {
      openResendModal([...state.selectedTxIds]);
    });

    const closeResendModal = () => document.getElementById('tx-resend-modal').classList.add('hidden');
    document.getElementById('btn-close-resend-modal').addEventListener('click', closeResendModal);
    document.getElementById('btn-cancel-resend-modal').addEventListener('click', closeResendModal);

    document.getElementById('resend-target').addEventListener('change', (e) => {
      const v = e.target.value;
      const showCustom = v === 'custom' || (v === 'self' && ROLE === 'admin');
      document.getElementById('resend-custom-wrap').classList.toggle('hidden', !showCustom);
    });

    document.getElementById('tx-resend-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const target = document.getElementById('resend-target').value;
      const customChatId = document.getElementById('resend-custom-chat-id').value.trim();
      try {
        const res = await api('/api/transactions/resend', {
          method: 'POST',
          body: JSON.stringify({
            tx_ids: state.resendIds,
            target,
            target_chat_id: customChatId,
          }),
        });
        closeResendModal();
        state.selectedTxIds.clear();
        document.getElementById('tx-select-all').checked = false;
        document.querySelectorAll('.tx-select-cb').forEach(cb => { cb.checked = false; });
        updateResendButtonLabel();
        toast('Đã gửi ' + res.sent_count + ' giao dịch lên Telegram!' + (res.failed_count ? ' (' + res.failed_count + ' lỗi)' : ''));
      } catch (err) { toast(err.message, true); }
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
        <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50">
          <label class="flex items-center gap-2.5 cursor-pointer flex-1 min-w-0">
            <input type="checkbox" \${item.enabled ? 'checked' : ''} onchange="toggleQuickItem(\${idx}, this.checked)" class="w-4 h-4 rounded border-slate-300 text-cake-600" />
            <span class="text-xs font-medium text-slate-800 truncate">\${esc(item.label)}</span>
          </label>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" onclick="moveQuickItem(\${idx}, -1)" \${idx === 0 ? 'disabled' : ''} class="px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs disabled:opacity-30">↑</button>
            <button type="button" onclick="moveQuickItem(\${idx}, 1)" \${idx === cfg.quick_menu.length - 1 ? 'disabled' : ''} class="px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs disabled:opacity-30">↓</button>
          </div>
        </div>
      \`).join('');

      const disabledSet = new Set(cfg.disabled_commands || []);
      const cEl = document.getElementById('bot-commands-editor');
      cEl.innerHTML = cmds.map(c => {
        const locked = c.command === 'start' || c.command === 'menu';
        const enabled = locked || !disabledSet.has(c.command);
        return \`
          <label class="flex items-start gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
            <input type="checkbox" \${enabled ? 'checked' : ''} \${locked ? 'disabled' : ''} onchange="toggleBotCommand('\${esc(c.command)}', this.checked)" class="mt-0.5 w-4 h-4 rounded border-slate-300 text-cake-600" />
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

    window.toggleBotCommand = (cmd, enabled) => {
      const cfg = state.adminSettings?.telegram_menu_config;
      if (!cfg) return;
      const set = new Set(cfg.disabled_commands || []);
      if (enabled) set.delete(cmd);
      else set.add(cmd);
      cfg.disabled_commands = [...set];
    };

    function updateTeleBotBadge(configured, username, masked) {
      const badge = document.getElementById('tele-bot-status-badge');
      const input = document.getElementById('setting-tele-bot-token');
      if (configured) {
        badge.textContent = username ? ('Đã cấu hình (@' + username + ')') : 'Đã cấu hình';
        badge.className = 'px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap';
        if (masked) input.placeholder = 'Đang dùng: ' + masked + ' (nhập token mới để thay đổi)';
      } else {
        badge.textContent = 'Chưa cấu hình';
        badge.className = 'px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200 whitespace-nowrap';
        input.placeholder = '123456789:ABCdefGHIjklMNOpqrSTUvwxYZ';
      }
    }

    async function loadAdminSettings() {
      const data = await api('/api/admin/settings');
      state.adminSettings = data;
      const domainInput = document.getElementById('setting-allowed-domain');
      domainInput.value = data.allowed_domain || window.location.host;
      document.getElementById('setting-tele-admins').value = (data.telegram_admin_users || []).join(', ');
      updateTeleBotBadge(data.telegram_bot_token_configured, data.telegram_bot_username, data.telegram_bot_token_masked);
      updateWebhookDisplay(data.webhook_secret, data.webhook_synced);
      renderTeleMenuEditor();
    }

    document.getElementById('tele-bot-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-save-tele-bot');
      const tokenVal = document.getElementById('setting-tele-bot-token').value.trim();
      if (!tokenVal) { toast('Vui lòng nhập Telegram Bot Token.', true); return; }
      btn.disabled = true;
      btn.textContent = 'Đang kiểm tra & đồng bộ...';
      try {
        const domainVal = document.getElementById('setting-allowed-domain').value.trim() || window.location.host;
        const res = await api('/api/admin/telegram-bot', {
          method: 'POST',
          body: JSON.stringify({ bot_token: tokenVal, allowed_domain: domainVal }),
        });
        document.getElementById('setting-tele-bot-token').value = '';
        document.getElementById('setting-allowed-domain').value = res.allowed_domain || domainVal;
        updateTeleBotBadge(true, res.bot_username, res.telegram_bot_token_masked);
        updateWebhookDisplay(res.webhook_secret, res.webhook_synced);
        if (res.webhook_synced) {
          toast('Đã lưu Bot @' + (res.bot_username || 'Telegram') + ', rotate secret, cập nhật domain & đồng bộ Telegram!');
        } else {
          toast('Đã lưu Bot & rotate secret nhưng đồng bộ webhook lỗi: ' + (res.sync_error || 'Không rõ'), true);
        }
      } catch (err) {
        toast(err.message, true);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Lưu API, Rotate Secret & Đồng bộ Telegram';
      }
    });

    document.getElementById('domain-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/admin/domain', {
          method: 'POST',
          body: JSON.stringify({ allowed_domain: document.getElementById('setting-allowed-domain').value.trim() }),
        });
        toast(res.allowed_domain ? 'Đã khóa truy cập theo domain: ' + res.allowed_domain : 'Đã tắt giới hạn tên miền.');
      } catch (err) { toast(err.message, true); }
    });

    document.getElementById('btn-clear-domain').addEventListener('click', async () => {
      document.getElementById('setting-allowed-domain').value = '';
      try {
        await api('/api/admin/domain', { method: 'POST', body: JSON.stringify({ allowed_domain: '' }) });
        toast('Đã tắt giới hạn tên miền.');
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
  </script>
</body>
</html>`;
}
