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

  <!-- Auth Error View -->
  <div id="auth-error-view" class="hidden flex-1 flex items-center justify-center p-4">
    <div class="bg-white border border-slate-200 rounded-2xl shadow-sm max-w-md w-full p-8 text-center">
      <div class="w-14 h-14 rounded-2xl bg-cake-50 text-cake-600 flex items-center justify-center mx-auto mb-5">
        <svg class="w-7 h-7" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
        </svg>
      </div>
      <h1 class="text-xl font-bold text-slate-900 mb-2">Thiếu hoặc hết hạn Magic Token</h1>
      <p id="auth-error-message" class="text-sm text-slate-600 leading-relaxed mb-6">
        Vui lòng mở Telegram Bot (chat riêng hoặc nhóm) và gõ lệnh bên dưới để nhận liên kết đăng nhập mới.
      </p>
      <div class="bg-slate-100 border border-slate-200 rounded-xl px-4 py-3 mb-6 flex items-center justify-between">
        <code class="text-sm font-semibold text-cake-700">/config</code>
        <span class="text-xs text-slate-500">Gửi trong Telegram Bot</span>
      </div>
      <button onclick="window.location.reload()" class="w-full py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium transition">
        Tải lại trang
      </button>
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

          <div class="flex items-center gap-2.5">
            <button id="btn-refresh" type="button" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium transition">
              Làm mới
            </button>
            <button id="btn-scan-all" type="button" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold transition shadow-sm">
              Quét ngay
            </button>
          </div>
        </div>

        <nav class="flex gap-6 -mb-px">
          <button type="button" data-tab="dashboard" class="tab-btn py-3 px-1 border-b-2 font-semibold text-sm border-cake-600 text-cake-600">
            Tổng quan & Báo cáo
          </button>
          <button type="button" data-tab="settings" class="tab-btn py-3 px-1 border-b-2 font-medium text-sm border-transparent text-slate-500 hover:text-slate-700">
            Cấu hình Quỹ (<span id="settings-fund-count">0</span>)
          </button>
        </nav>
      </div>
    </header>

    <main class="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
      <!-- TAB 1: DASHBOARD -->
      <section id="tab-dashboard" class="space-y-6">
        <div class="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          <div class="lg:col-span-3">
            <label class="block text-xs font-medium text-slate-600 mb-1">Quỹ Cake</label>
            <select id="filter-fund" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
              <option value="all">Tất cả các quỹ</option>
            </select>
          </div>
          <div class="lg:col-span-2">
            <label class="block text-xs font-medium text-slate-600 mb-1">Từ ngày</label>
            <input id="filter-from" type="date" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
          </div>
          <div class="lg:col-span-2">
            <label class="block text-xs font-medium text-slate-600 mb-1">Đến ngày</label>
            <input id="filter-to" type="date" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
          </div>
          <div class="lg:col-span-2">
            <label class="block text-xs font-medium text-slate-600 mb-1">Loại</label>
            <select id="filter-type" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
              <option value="all">Tất cả</option>
              <option value="income">Chỉ Thu (+)</option>
              <option value="expense">Chỉ Chi (-)</option>
            </select>
          </div>
          <div class="lg:col-span-3">
            <label class="block text-xs font-medium text-slate-600 mb-1">Tìm kiếm</label>
            <input id="filter-search" type="text" placeholder="Đối tác hoặc nội dung..." class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div class="bg-white border border-slate-200 rounded-2xl p-5">
            <div class="text-xs font-semibold uppercase text-slate-500 mb-2">Số dư hiện tại</div>
            <div id="kpi-balance" class="text-2xl font-bold text-slate-900 tabular-nums">0 đ</div>
          </div>
          <div class="bg-white border border-slate-200 rounded-2xl p-5">
            <div class="text-xs font-semibold uppercase text-slate-500 mb-2">Tổng Thu (trong kỳ)</div>
            <div id="kpi-income" class="text-2xl font-bold text-emerald-600 tabular-nums">+0 đ</div>
            <div id="kpi-income-count" class="text-xs text-slate-500 mt-1">0 giao dịch</div>
          </div>
          <div class="bg-white border border-slate-200 rounded-2xl p-5">
            <div class="text-xs font-semibold uppercase text-slate-500 mb-2">Tổng Chi (trong kỳ)</div>
            <div id="kpi-expense" class="text-2xl font-bold text-rose-600 tabular-nums">-0 đ</div>
            <div id="kpi-expense-count" class="text-xs text-slate-500 mt-1">0 giao dịch</div>
          </div>
          <div class="bg-white border border-slate-200 rounded-2xl p-5">
            <div class="text-xs font-semibold uppercase text-slate-500 mb-2">Chênh lệch ròng</div>
            <div id="kpi-net-flow" class="text-2xl font-bold text-indigo-600 tabular-nums">0 đ</div>
            <div id="kpi-tx-count" class="text-xs text-slate-500 mt-1">Tổng 0 giao dịch</div>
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
            <button id="btn-export-csv" type="button" class="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-emerald-700">
              Xuất CSV (Excel)
            </button>
          </div>
          <div class="overflow-x-auto">
            <table class="min-w-full divide-y divide-slate-200 text-sm">
              <thead class="bg-slate-50 text-slate-500 text-xs uppercase">
                <tr>
                  <th class="px-4 py-3 text-left">Thời gian</th>
                  <th class="px-4 py-3 text-left">Quỹ</th>
                  <th class="px-4 py-3 text-left">Loại</th>
                  <th class="px-4 py-3 text-left">Đối tác</th>
                  <th class="px-4 py-3 text-left">Nội dung</th>
                  <th class="px-4 py-3 text-right">Số tiền</th>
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
        <div class="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6">
          <h2 id="fund-form-title" class="text-base font-bold text-slate-900 mb-4">Thêm link sao kê Cake mới</h2>
          <form id="fund-form" class="space-y-4">
            <input type="hidden" id="fund-edit-id" value="" />
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Link sao kê Cake *</label>
              <input id="fund-url" type="url" required placeholder="https://statement.cake.vn/view?encoded_id=..." class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Tên gợi nhớ</label>
              <input id="fund-name" type="text" placeholder="VD: Quỹ ăn trưa, Quỹ đá bóng..." class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm" />
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Thông báo</label>
                <select id="fund-notify-type" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                  <option value="all">Tất cả (Thu & Chi)</option>
                  <option value="income">Chỉ Thu</option>
                  <option value="expense">Chỉ Chi</option>
                </select>
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Ngưỡng tối thiểu (đ)</label>
                <input id="fund-min-amount" type="number" min="0" value="0" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
              </div>
            </div>
            <div class="flex gap-2">
              <button type="submit" id="btn-save-fund" class="flex-1 py-2.5 px-4 rounded-xl bg-cake-600 hover:bg-cake-700 text-white text-sm font-semibold">
                Lưu cấu hình & Đồng bộ
              </button>
              <button type="button" id="btn-cancel-edit" class="hidden py-2.5 px-4 rounded-xl border border-slate-200 text-sm">Hủy</button>
            </div>
          </form>
        </div>

        <div class="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6">
          <h2 class="text-base font-bold text-slate-900 mb-4">Danh sách quỹ đang theo dõi</h2>
          <div id="sources-list" class="space-y-3"></div>
        </div>
      </section>
    </main>
  </div>

  <script>
    const INITIAL_CONTEXT = ${safeInitialJson};
    const urlParams = new URLSearchParams(window.location.search);
    let TOKEN = urlParams.get('token') || INITIAL_CONTEXT.token || sessionStorage.getItem('cake_token') || '';
    if (urlParams.get('token')) {
      sessionStorage.setItem('cake_token', TOKEN);
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    const state = {
      sources: [],
      analytics: null,
      page: 1,
      totalPages: 1,
      doughnutMode: 'expense',
      cashflowChart: null,
      partnersChart: null,
    };

    function fmtVND(n) {
      return Math.round(Number(n || 0)).toLocaleString('vi-VN') + ' đ';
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
        showAuthError('Phiên đăng nhập đã hết hạn hoặc không hợp lệ.');
        throw new Error('Unauthorized');
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Lỗi kết nối API');
      return data;
    }

    function showAuthError(msg) {
      document.getElementById('app-shell').classList.add('hidden');
      document.getElementById('auth-error-view').classList.remove('hidden');
      if (msg) document.getElementById('auth-error-message').textContent = msg;
    }

    function getFilterParams() {
      const p = new URLSearchParams();
      const f = document.getElementById('filter-fund').value;
      const from = document.getElementById('filter-from').value;
      const to = document.getElementById('filter-to').value;
      const type = document.getElementById('filter-type').value;
      const q = document.getElementById('filter-search').value.trim();
      if (f && f !== 'all') p.set('source_id', f);
      if (from) p.set('from', from);
      if (to) p.set('to', to);
      if (type && type !== 'all') p.set('tx_type', type);
      if (q) p.set('q', q);
      return p;
    }

    async function loadSources() {
      const res = await api('/api/sources');
      state.sources = res.items || [];
      document.getElementById('settings-fund-count').textContent = state.sources.length;

      const select = document.getElementById('filter-fund');
      const prev = select.value;
      select.innerHTML = '<option value="all">Tất cả các quỹ</option>' +
        state.sources.map(s => '<option value="' + s.id + '">' + esc(s.alias_name || s.encoded_id) + '</option>').join('');
      if ([...select.options].some(o => o.value === prev)) select.value = prev;

      const listEl = document.getElementById('sources-list');
      if (!state.sources.length) {
        listEl.innerHTML = '<p class="text-sm text-slate-500">Chưa có quỹ nào. Hãy thêm link sao kê Cake ở bên trái.</p>';
        return;
      }
      listEl.innerHTML = state.sources.map(s => \`
        <div class="border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div class="flex items-center gap-2">
              <span class="font-bold text-slate-900">\${esc(s.alias_name || s.encoded_id)}</span>
              <span class="px-2 py-0.5 rounded-full text-xs \${s.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}">
                \${s.is_active ? 'Active' : 'Paused'}
              </span>
            </div>
            <div class="text-xs text-slate-500 mt-1">Số dư: <strong>\${fmtVND(s.balance)}</strong> • Thông báo: \${s.notify_type} (≥ \${fmtVND(s.min_amount)})</div>
          </div>
          <div class="flex items-center gap-2 text-xs">
            \${Number(s.backfill_done) === 1 ? '<span class="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-medium">Đã đủ lịch sử</span>' : \`<button onclick="backfillAll(\${s.id})" class="px-2.5 py-1.5 rounded-lg border border-indigo-200 text-indigo-700 bg-indigo-50 hover:bg-indigo-100 font-medium">Tải đủ lịch sử</button>\`}
            <button onclick="scanOne(\${s.id})" class="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50">Quét</button>
            <button onclick="toggleSource(\${s.id}, \${s.is_active ? 0 : 1})" class="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50">\${s.is_active ? 'Tạm dừng' : 'Bật'}</button>
            <button onclick="deleteSource(\${s.id})" class="px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50">Xóa</button>
          </div>
        </div>
      \`).join('');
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

      const list = state.analytics.top_counterparties?.[state.doughnutMode] || [];
      if (state.partnersChart) state.partnersChart.destroy();
      state.partnersChart = new Chart(document.getElementById('chart-partners'), {
        type: 'doughnut',
        data: {
          labels: list.map(i => i.name),
          datasets: [{
            data: list.map(i => i.total),
            backgroundColor: ['#ec4899', '#6366f1', '#10b981', '#f59e0b', '#06b6d4', '#8b5cf6']
          }]
        },
        options: { responsive: true, maintainAspectRatio: false }
      });
    }

    function renderTable(txData) {
      state.totalPages = txData.totalPages || 1;
      document.getElementById('tx-table-subtitle').textContent = txData.total + ' giao dịch';
      document.getElementById('tx-page-info').textContent = 'Trang ' + txData.page + ' / ' + state.totalPages;
      document.getElementById('btn-prev-page').disabled = txData.page <= 1;
      document.getElementById('btn-next-page').disabled = txData.page >= state.totalPages;

      const tbody = document.getElementById('tx-tbody');
      if (!txData.items?.length) {
        tbody.innerHTML = '<tr><td colspan="6" class="px-4 py-8 text-center text-slate-400">Không có giao dịch nào</td></tr>';
        return;
      }
      tbody.innerHTML = txData.items.map(tx => {
        const isInc = tx.tx_type === 'income';
        return \`
          <tr class="hover:bg-slate-50">
            <td class="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">\${esc(tx.tx_time_str)}</td>
            <td class="px-4 py-3 text-xs font-medium">\${esc(tx.source_name || tx.source_id)}</td>
            <td class="px-4 py-3"><span class="px-2 py-0.5 rounded-full text-xs font-semibold \${isInc ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}">\${isInc ? 'Thu' : 'Chi'}</span></td>
            <td class="px-4 py-3 font-medium text-slate-800">\${esc(tx.description || tx.title)}</td>
            <td class="px-4 py-3 text-xs text-slate-500">\${esc(tx.detail)}</td>
            <td class="px-4 py-3 text-right font-bold tabular-nums \${isInc ? 'text-emerald-600' : 'text-rose-600'}">\${isInc ? '+' : ''}\${fmtVND(tx.amount)}</td>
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

    window.deleteSource = async (id) => {
      if (!confirm('Xóa quỹ này và toàn bộ lịch sử giao dịch đã lưu?')) return;
      try {
        await api('/api/sources/' + id, { method: 'DELETE' });
        toast('Đã xóa quỹ.');
        await Promise.all([loadSources(), loadDashboard()]);
      } catch (e) { toast(e.message, true); }
    };

    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        document.getElementById('tab-dashboard').classList.toggle('hidden', target !== 'dashboard');
        document.getElementById('tab-settings').classList.toggle('hidden', target !== 'settings');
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
      try {
        await api('/api/sources', {
          method: 'POST',
          body: JSON.stringify({
            source_url: document.getElementById('fund-url').value.trim(),
            alias_name: document.getElementById('fund-name').value.trim() || null,
            notify_type: document.getElementById('fund-notify-type').value,
            min_amount: Number(document.getElementById('fund-min-amount').value || 0),
          }),
        });
        document.getElementById('fund-form').reset();
        toast('Đã thêm quỹ và đồng bộ dữ liệu!');
        await Promise.all([loadSources(), loadDashboard()]);
      } catch (err) { toast(err.message, true); }
    });

    ['filter-fund', 'filter-from', 'filter-to', 'filter-type'].forEach(id => {
      document.getElementById(id).addEventListener('change', () => { state.page = 1; loadDashboard(); });
    });
    document.getElementById('filter-search').addEventListener('input', () => { state.page = 1; loadDashboard(); });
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
    document.getElementById('btn-export-csv').addEventListener('click', () => {
      const p = getFilterParams();
      p.set('token', TOKEN);
      window.location.href = '/api/export/csv?' + p.toString();
    });
    document.getElementById('doughnut-mode-expense').addEventListener('click', () => { state.doughnutMode = 'expense'; renderCharts(); });
    document.getElementById('doughnut-mode-income').addEventListener('click', () => { state.doughnutMode = 'income'; renderCharts(); });

    if (INITIAL_CONTEXT.error || !TOKEN) {
      showAuthError(INITIAL_CONTEXT.error);
    } else {
      document.getElementById('app-shell').classList.remove('hidden');
      document.getElementById('header-user-name').textContent = INITIAL_CONTEXT.chatTitle || 'Telegram User';
      document.getElementById('header-chat-badge').textContent = INITIAL_CONTEXT.chatType === 'private' ? 'Cá nhân' : 'Nhóm';
      Promise.all([loadSources(), loadDashboard()]).catch(() => {});
    }
  </script>
</body>
</html>`;
}
