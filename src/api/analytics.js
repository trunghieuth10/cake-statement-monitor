// src/api/analytics.js

import { getSetting } from '../db/queries.js';

const DEFAULT_LIMIT = 20;
const DEFAULT_MAX_LIMIT = 100;
export const ALLOWED_TX_PAGE_SIZE_PRESETS = [20, 50, 100, 200, 500];

export function parseTxPageSizeConfig(optionsRaw, defaultRaw) {
  const rawList = Array.isArray(optionsRaw)
    ? optionsRaw
    : String(optionsRaw || '').split(/[,\s]+/);
  const parsed = [...new Set(
    rawList
      .map((x) => Number(String(x).trim()))
      .filter((n) => ALLOWED_TX_PAGE_SIZE_PRESETS.includes(n))
  )].sort((x, y) => x - y);
  const pageSizeOptions = parsed.length ? parsed : [20, 50, 100];
  const defNum = Number(defaultRaw);
  const defaultPageSize = pageSizeOptions.includes(defNum) ? defNum : pageSizeOptions[0];
  return {
    pageSizeOptions,
    defaultPageSize,
    maxPageSize: pageSizeOptions[pageSizeOptions.length - 1],
  };
}
const VALID_TX_TYPES = new Set(['income', 'expense']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const ANALYTICS_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Cache-Control': 'no-store',
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...ANALYTICS_SECURITY_HEADERS,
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

export function parseSourceIdsList(raw) {
  const s = String(raw || '').trim();
  if (!s || s === 'all') return null;
  const ids = [...new Set(
    s.split(',')
      .map((x) => Number(x.trim()))
      .filter((n) => Number.isInteger(n) && n > 0)
  )];
  return ids.length ? ids : null;
}

export function normalizeSourceScope(raw) {
  if (Array.isArray(raw)) {
    const ids = [...new Set(raw.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
    return ids.length ? { kind: 'set', ids } : { kind: 'all', ids: [] };
  }
  const ids = parseSourceIdsList(raw);
  if (!ids) return { kind: 'all', ids: [] };
  return { kind: 'set', ids: [...ids].sort((a, b) => a - b) };
}

function buildFilterQuery(searchParams, auth, tableAlias = 't') {
  const prefix = tableAlias ? `${tableAlias}.` : '';
  const conditions = [];
  const params = [];
  const isAllChatsViewer = auth?.role === 'viewer' && String(auth?.chat_id) === 'all';
  if (auth?.role === 'admin' || isAllChatsViewer) {
    const filterChat = auth?.role === 'admin' ? searchParams.get('chat_id')?.trim() : null;
    if (filterChat && filterChat !== 'all') {
      conditions.push(`${prefix}source_id IN (SELECT id FROM cake_sources WHERE chat_id = ?)`);
      params.push(filterChat);
    } else {
      conditions.push('1 = 1');
    }
  } else {
    conditions.push(`${prefix}source_id IN (SELECT id FROM cake_sources WHERE chat_id = ?)`);
    params.push(String(auth.chat_id));
  }

  const lockedSources = auth?.role === 'viewer' ? parseSourceIdsList(auth?.source_id) : null;
  const reqSourceId = searchParams.get('source_id')?.trim();
  if (lockedSources) {
    const reqNum = reqSourceId && reqSourceId !== 'all' ? Number(reqSourceId) : null;
    if (reqNum && lockedSources.includes(reqNum)) {
      conditions.push(`${prefix}source_id = ?`);
      params.push(reqNum);
    } else if (lockedSources.length === 1) {
      conditions.push(`${prefix}source_id = ?`);
      params.push(lockedSources[0]);
    } else {
      conditions.push(`${prefix}source_id IN (${lockedSources.map(() => '?').join(', ')})`);
      params.push(...lockedSources);
    }
  } else if (reqSourceId && reqSourceId !== 'all') {
    conditions.push(`${prefix}source_id = ?`);
    params.push(Number(reqSourceId));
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

export function formatExportTimestampVn(date = new Date()) {
  const vnNow = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const year = vnNow.getUTCFullYear();
  const month = String(vnNow.getUTCMonth() + 1).padStart(2, '0');
  const day = String(vnNow.getUTCDate()).padStart(2, '0');
  const hour = String(vnNow.getUTCHours()).padStart(2, '0');
  const min = String(vnNow.getUTCMinutes()).padStart(2, '0');
  const sec = String(vnNow.getUTCSeconds()).padStart(2, '0');
  return `${year}-${month}-${day}_${hour}-${min}-${sec}`;
}

export function formatExportDisplayTimeVn(date = new Date()) {
  const vnNow = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const year = vnNow.getUTCFullYear();
  const month = String(vnNow.getUTCMonth() + 1).padStart(2, '0');
  const day = String(vnNow.getUTCDate()).padStart(2, '0');
  const hour = String(vnNow.getUTCHours()).padStart(2, '0');
  const min = String(vnNow.getUTCMinutes()).padStart(2, '0');
  const sec = String(vnNow.getUTCSeconds()).padStart(2, '0');
  return `${year}-${month}-${day} ${hour}:${min}:${sec}`;
}

export async function handleGetTransactions(request, env, auth) {
  if (!auth?.chat_id) {
    return jsonResponse({ error: 'Unauthorized: missing chat_id' }, 401);
  }

  try {
    const { searchParams } = new URL(request.url);
    const rawPage = Number.parseInt(searchParams.get('page') || '1', 10);
    let maxLimit = DEFAULT_MAX_LIMIT;
    try {
      const useHotCache = env.DB?.constructor?.name === 'D1Database' || env.DB?.constructor?.name === 'SqliteD1Shim' || Boolean(env.DB?.__enableHotCache);
      const optVal = useHotCache
        ? await getSetting(env.DB, 'tx_page_size_options')
        : (await env.DB?.prepare?.(`SELECT value FROM app_settings WHERE key = 'tx_page_size_options'`)?.first?.())?.value;
      if (optVal) {
        maxLimit = parseTxPageSizeConfig(optVal, DEFAULT_LIMIT).maxPageSize;
      }
    } catch {}
    const rawLimit = Number.parseInt(searchParams.get('limit') || String(DEFAULT_LIMIT), 10);

    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, maxLimit) : DEFAULT_LIMIT;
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

    const lockedSources = auth?.role === 'viewer' ? parseSourceIdsList(auth?.source_id) : null;
    const reqSourceId = searchParams.get('source_id')?.trim();
    const isAllChatsViewer = auth?.role === 'viewer' && String(auth?.chat_id) === 'all';
    let balanceSql = 'SELECT COALESCE(SUM(balance), 0) AS current_balance FROM cake_sources WHERE 1 = 1';
    const balanceParams = [];
    const reqChatId = searchParams.get('chat_id')?.trim();
    if (auth?.role !== 'admin' && !isAllChatsViewer) {
      balanceSql += ' AND chat_id = ?';
      balanceParams.push(String(auth.chat_id));
    } else if (auth?.role === 'admin' && reqChatId && reqChatId !== 'all') {
      balanceSql += ' AND chat_id = ?';
      balanceParams.push(String(reqChatId));
    }
    if (lockedSources) {
      const reqNum = reqSourceId && reqSourceId !== 'all' ? Number(reqSourceId) : null;
      if (reqNum && lockedSources.includes(reqNum)) {
        balanceSql += ' AND id = ?';
        balanceParams.push(reqNum);
      } else if (lockedSources.length === 1) {
        balanceSql += ' AND id = ?';
        balanceParams.push(lockedSources[0]);
      } else {
        balanceSql += ` AND id IN (${lockedSources.map(() => '?').join(', ')})`;
        balanceParams.push(...lockedSources);
      }
    } else if (reqSourceId && reqSourceId !== 'all') {
      balanceSql += ' AND id = ?';
      balanceParams.push(Number(reqSourceId));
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

    const bySourceStmt = env.DB.prepare(
      `SELECT
         t.source_id,
         COALESCE(NULLIF(TRIM(s.alias_name), ''), 'Quỹ #' || t.source_id) AS name,
         COALESCE(s.balance, 0) AS balance,
         COALESCE(SUM(CASE WHEN t.tx_type = 'income' THEN t.amount ELSE 0 END), 0) AS income,
         COALESCE(SUM(CASE WHEN t.tx_type = 'expense' THEN ABS(t.amount) ELSE 0 END), 0) AS expense,
         COUNT(*) AS tx_count
       FROM transactions t
       LEFT JOIN cake_sources s ON s.id = t.source_id
       WHERE ${whereSql}
       GROUP BY t.source_id
       ORDER BY (income + expense) DESC`
    ).bind(...params);

    const [summaryRes, balanceRes, dailyRes, topExpenseRes, topIncomeRes, bySourceRes] = await env.DB.batch([
      summaryStmt,
      balanceStmt,
      dailyStmt,
      topExpenseStmt,
      topIncomeStmt,
      bySourceStmt,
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
      by_source: (bySourceRes.results || []).map((r) => ({
        source_id: Number(r.source_id),
        name: r.name || `Quỹ #${r.source_id}`,
        balance: Number(r.balance || 0),
        income: Number(r.income || 0),
        expense: Number(r.expense || 0),
        net_flow: Number(r.income || 0) - Number(r.expense || 0),
        tx_count: Number(r.tx_count || 0),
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
       ORDER BY t.tx_timestamp DESC, t.id DESC
       LIMIT 25000`
    )
      .bind(...params)
      .all();

    const csvContent = generateCsvString(results || []);
    const rawSid = searchParams.get('source_id');
    const fundScope = normalizeSourceScope(rawSid);
    const fundSuffix = fundScope.kind === 'set' && fundScope.ids.length === 1 ? `-quy-${fundScope.ids[0]}` : '';
    const filename = `cake-statement${fundSuffix}-${formatExportTimestampVn()}.csv`;

    return new Response(csvContent, {
      status: 200,
      headers: {
        ...ANALYTICS_SECURITY_HEADERS,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Access-Control-Expose-Headers': 'Content-Disposition',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return jsonResponse({ error: 'Failed to export CSV' }, 500);
  }
}
