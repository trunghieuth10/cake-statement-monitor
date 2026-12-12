// src/api/analytics.js

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const VALID_TX_TYPES = new Set(['income', 'expense']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * Chuyển YYYY-MM-DD (giờ VN UTC+7) sang Unix seconds bắt đầu/kết thúc ngày
 */
function vnDateToEpoch(dateStr, endOfDay = false) {
  const timePart = endOfDay ? '23:59:59+07:00' : '00:00:00+07:00';
  return Math.floor(Date.parse(`${dateStr}T${timePart}`) / 1000);
}

function buildFilterQuery(searchParams, auth, tableAlias = 't') {
  const prefix = tableAlias ? `${tableAlias}.` : '';
  const conditions = [];
  const params = [];
  const isAllChatsViewer = auth?.role === 'viewer' && String(auth?.chat_id) === 'all';
  if (auth?.role === 'admin' || isAllChatsViewer) {
    const filterChat = auth?.role === 'admin' ? searchParams.get('chat_id')?.trim() : null;
    if (filterChat && filterChat !== 'all') {
      conditions.push(`${prefix}chat_id = ?`);
      params.push(filterChat);
    } else {
      conditions.push('1 = 1');
    }
  } else {
    conditions.push(`${prefix}chat_id = ?`);
    params.push(String(auth.chat_id));
  }

  const lockedSource = auth?.role === 'viewer' && auth?.source_id && auth.source_id !== 'all'
    ? String(auth.source_id)
    : null;
  const sourceId = lockedSource || searchParams.get('source_id')?.trim();
  if (sourceId && sourceId !== 'all') {
    conditions.push(`${prefix}source_id = ?`);
    params.push(Number(sourceId));
  }

  const txType = searchParams.get('tx_type')?.trim();
  if (txType && VALID_TX_TYPES.has(txType)) {
    conditions.push(`${prefix}tx_type = ?`);
    params.push(txType);
  }

  const from = searchParams.get('from')?.trim();
  if (from && DATE_RE.test(from)) {
    conditions.push(`${prefix}tx_timestamp >= ?`);
    params.push(vnDateToEpoch(from, false));
  }

  const to = searchParams.get('to')?.trim();
  if (to && DATE_RE.test(to)) {
    conditions.push(`${prefix}tx_timestamp <= ?`);
    params.push(vnDateToEpoch(to, true));
  }

  const minAmt = Number(searchParams.get('min_amount'));
  if (Number.isFinite(minAmt) && minAmt > 0) {
    conditions.push(`ABS(${prefix}amount) >= ?`);
    params.push(Math.trunc(minAmt));
  }

  const maxAmt = Number(searchParams.get('max_amount'));
  if (Number.isFinite(maxAmt) && maxAmt > 0) {
    conditions.push(`ABS(${prefix}amount) <= ?`);
    params.push(Math.trunc(maxAmt));
  }

  const q = searchParams.get('q')?.trim();
  if (q) {
    const pattern = `%${escapeLike(q.toLowerCase())}%`;
    conditions.push(
      `(LOWER(COALESCE(${prefix}description, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(${prefix}detail, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(${prefix}title, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(${prefix}note, '')) LIKE ? ESCAPE '\\')`
    );
    params.push(pattern, pattern, pattern, pattern);
  }

  return {
    whereSql: conditions.join(' AND '),
    params,
  };
}

export function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  // Chống CSV Formula Injection (giữ nguyên số âm hợp lệ như -52000)
  if (/^[=+\-@\t\r]/.test(str) && !/^-\d+(\.\d+)?$/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateCsvString(rows) {
  const headers = [
    'ID',
    'Thời gian',
    'Quỹ',
    'Loại giao dịch',
    'Số tiền (VND)',
    'Đối tác / Mô tả',
    'Nội dung chi tiết',
    'Ghi chú',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const row of rows || []) {
    const txTypeLabel = row.tx_type === 'income' ? 'Thu' : 'Chi';
    lines.push(
      [
        row.id,
        row.tx_time_str,
        row.source_name || row.source_id,
        txTypeLabel,
        row.amount,
        row.description,
        row.detail,
        row.note || '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return '\uFEFF' + lines.join('\r\n');
}

function getTodayYyyymmddVn() {
  const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const year = vnNow.getUTCFullYear();
  const month = String(vnNow.getUTCMonth() + 1).padStart(2, '0');
  const day = String(vnNow.getUTCDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

export async function handleGetTransactions(request, env, auth) {
  if (!auth?.chat_id) {
    return jsonResponse({ error: 'Unauthorized: missing chat_id' }, 401);
  }

  try {
    const { searchParams } = new URL(request.url);
    const rawPage = Number.parseInt(searchParams.get('page') || '1', 10);
    const rawLimit = Number.parseInt(searchParams.get('limit') || String(DEFAULT_LIMIT), 10);

    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, MAX_LIMIT) : DEFAULT_LIMIT;
    const offset = (page - 1) * limit;

    const { whereSql, params } = buildFilterQuery(searchParams, auth, 't');

    const countStmt = env.DB.prepare(
      `SELECT COUNT(*) AS total FROM transactions t WHERE ${whereSql}`
    ).bind(...params);

    const listStmt = env.DB.prepare(
      `SELECT
         t.id, t.source_id, s.alias_name AS source_name,
         t.tx_type, t.amount, t.title, t.description, t.detail, t.note,
         t.tx_time_str, t.tx_timestamp, t.is_refund
       FROM transactions t
       LEFT JOIN cake_sources s ON s.id = t.source_id
       WHERE ${whereSql}
       ORDER BY ${
         searchParams.get('sort') === 'oldest' ? 't.tx_timestamp ASC, t.id ASC' :
         searchParams.get('sort') === 'amount_desc' ? 'ABS(t.amount) DESC, t.tx_timestamp DESC' :
         searchParams.get('sort') === 'amount_asc' ? 'ABS(t.amount) ASC, t.tx_timestamp DESC' :
         't.tx_timestamp DESC, t.id DESC'
       }
       LIMIT ? OFFSET ?`
    ).bind(...params, limit, offset);

    const [countRes, listRes] = await env.DB.batch([countStmt, listStmt]);
    const total = Number(countRes.results?.[0]?.total || 0);
    const totalPages = total > 0 ? Math.ceil(total / limit) : 0;

    return jsonResponse({
      items: listRes.results || [],
      total,
      page,
      totalPages,
    });
  } catch (err) {
    return jsonResponse({ error: 'Failed to fetch transactions' }, 500);
  }
}

export async function handleGetAnalytics(request, env, auth) {
  if (!auth?.chat_id) {
    return jsonResponse({ error: 'Unauthorized: missing chat_id' }, 401);
  }

  try {
    const { searchParams } = new URL(request.url);
    const { whereSql, params } = buildFilterQuery(searchParams, auth, 't');

    const summaryStmt = env.DB.prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN t.tx_type = 'income' THEN t.amount ELSE 0 END), 0) AS total_income,
         COALESCE(SUM(CASE WHEN t.tx_type = 'expense' THEN ABS(t.amount) ELSE 0 END), 0) AS total_expense,
         COALESCE(SUM(CASE WHEN t.tx_type = 'income' THEN 1 ELSE 0 END), 0) AS income_count,
         COALESCE(SUM(CASE WHEN t.tx_type = 'expense' THEN 1 ELSE 0 END), 0) AS expense_count,
         COUNT(*) AS tx_count
       FROM transactions t
       WHERE ${whereSql}`
    ).bind(...params);

    const lockedSource = auth?.role === 'viewer' && auth?.source_id && auth.source_id !== 'all'
      ? String(auth.source_id)
      : null;
    const sourceId = lockedSource || searchParams.get('source_id')?.trim();
    const hasSource = sourceId && sourceId !== 'all';
    const isAllChatsViewer = auth?.role === 'viewer' && String(auth?.chat_id) === 'all';
    let balanceSql = 'SELECT COALESCE(SUM(balance), 0) AS current_balance FROM cake_sources WHERE 1 = 1';
    const balanceParams = [];
    if (auth?.role !== 'admin' && !isAllChatsViewer) {
      balanceSql += ' AND chat_id = ?';
      balanceParams.push(String(auth.chat_id));
    }
    if (hasSource) {
      balanceSql += ' AND id = ?';
      balanceParams.push(Number(sourceId));
    }
    const balanceStmt = env.DB.prepare(balanceSql).bind(...balanceParams);

    const dailyStmt = env.DB.prepare(
      `SELECT
         strftime('%Y-%m-%d', t.tx_timestamp, 'unixepoch', '+7 hours') AS date,
         COALESCE(SUM(CASE WHEN t.tx_type = 'income' THEN t.amount ELSE 0 END), 0) AS income,
         COALESCE(SUM(CASE WHEN t.tx_type = 'expense' THEN ABS(t.amount) ELSE 0 END), 0) AS expense
       FROM transactions t
       WHERE ${whereSql}
       GROUP BY date
       ORDER BY date ASC`
    ).bind(...params);

    const topExpenseStmt = env.DB.prepare(
      `SELECT
         COALESCE(NULLIF(TRIM(t.description), ''), NULLIF(TRIM(t.title), ''), 'Không rõ') AS name,
         COALESCE(SUM(ABS(t.amount)), 0) AS total,
         COUNT(*) AS count
       FROM transactions t
       WHERE ${whereSql} AND t.tx_type = 'expense'
       GROUP BY name
       ORDER BY total DESC
       LIMIT 6`
    ).bind(...params);

    const topIncomeStmt = env.DB.prepare(
      `SELECT
         COALESCE(NULLIF(TRIM(t.description), ''), NULLIF(TRIM(t.title), ''), 'Không rõ') AS name,
         COALESCE(SUM(t.amount), 0) AS total,
         COUNT(*) AS count
       FROM transactions t
       WHERE ${whereSql} AND t.tx_type = 'income'
       GROUP BY name
       ORDER BY total DESC
       LIMIT 6`
    ).bind(...params);

    const [summaryRes, balanceRes, dailyRes, topExpenseRes, topIncomeRes] = await env.DB.batch([
      summaryStmt,
      balanceStmt,
      dailyStmt,
      topExpenseStmt,
      topIncomeStmt,
    ]);

    const rawSummary = summaryRes.results?.[0] || {};
    const totalIncome = Number(rawSummary.total_income || 0);
    const totalExpense = Number(rawSummary.total_expense || 0);

    return jsonResponse({
      summary: {
        total_income: totalIncome,
        total_expense: totalExpense,
        net_flow: totalIncome - totalExpense,
        income_count: Number(rawSummary.income_count || 0),
        expense_count: Number(rawSummary.expense_count || 0),
        tx_count: Number(rawSummary.tx_count || 0),
        current_balance: Number(balanceRes.results?.[0]?.current_balance || 0),
      },
      daily_series: (dailyRes.results || []).map((r) => ({
        date: r.date,
        income: Number(r.income || 0),
        expense: Number(r.expense || 0),
      })),
      top_counterparties: {
        expense: (topExpenseRes.results || []).map((r) => ({
          name: r.name,
          total: Number(r.total || 0),
          count: Number(r.count || 0),
        })),
        income: (topIncomeRes.results || []).map((r) => ({
          name: r.name,
          total: Number(r.total || 0),
          count: Number(r.count || 0),
        })),
      },
    });
  } catch (err) {
    return jsonResponse({ error: 'Failed to fetch analytics' }, 500);
  }
}

export async function handleExportCsv(request, env, auth) {
  if (!auth?.chat_id) {
    return jsonResponse({ error: 'Unauthorized: missing chat_id' }, 401);
  }

  try {
    const { searchParams } = new URL(request.url);
    const { whereSql, params } = buildFilterQuery(searchParams, auth, 't');

    const { results } = await env.DB.prepare(
      `SELECT
         t.id, t.tx_time_str, t.source_id, s.alias_name AS source_name,
         t.tx_type, t.amount, t.description, t.detail, t.note
       FROM transactions t
       LEFT JOIN cake_sources s ON s.id = t.source_id
       WHERE ${whereSql}
       ORDER BY t.tx_timestamp DESC, t.id DESC`
    )
      .bind(...params)
      .all();

    const csvContent = generateCsvString(results || []);
    const filename = `cake-statement-${getTodayYyyymmddVn()}.csv`;

    return new Response(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return jsonResponse({ error: 'Failed to export CSV' }, 500);
  }
}
