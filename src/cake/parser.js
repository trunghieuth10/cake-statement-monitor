// src/cake/parser.js

const CAKE_STATEMENT_ORIGIN = 'https://statement.cake.vn';
const CAKE_GW_ENDPOINT = 'https://gw.cake.vn/public/user-group-account/statement';
// Base64 of {"mambu":{"0":{"limit":15,"offset":0,"total_item":0}}}
export const CAKE_INITIAL_NEXT_PAGE =
  'eyJtYW1idSI6eyIwIjp7ImxpbWl0IjoxNSwib2Zmc2V0IjowLCJ0b3RhbF9pdGVtIjowfX19';
const ENCODED_ID_REGEX = /^[A-Za-z0-9_-]{8,128}$/;
const INITIAL_DATA_SCRIPT_REGEX =
  /<script\b[^>]*\bid=["']initial-statement-data["'][^>]*>([\s\S]*?)<\/script>/i;
const CAKE_TIME_REGEX =
  /^(\d{1,2})\/(\d{1,2})\/(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/;
const textEncoder = new TextEncoder();

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
  'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
};

/**
 * Trích xuất và validate `encoded_id` từ URL statement.cake.vn hoặc chuỗi ID thuần.
 * Chống SSRF: chỉ chấp nhận hostname `statement.cake.vn`, không userinfo, không redirect.
 */
export function extractEncodedId(input) {
  if (typeof input !== 'string') {
    throw new Error('Input phải là chuỗi hợp lệ.');
  }

  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Không tìm thấy encoded_id.');
  }

  let candidate = trimmed;

  if (/^https?:\/\//i.test(trimmed) || trimmed.includes('statement.cake.vn')) {
    const normalizedUrl = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;

    let url;
    try {
      url = new URL(normalizedUrl);
    } catch {
      throw new Error('URL không hợp lệ.');
    }

    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new Error('Protocol không hợp lệ.');
    }
    if (url.username || url.password) {
      throw new Error('URL không được chứa thông tin xác thực.');
    }
    if (url.hostname.toLowerCase() !== 'statement.cake.vn') {
      throw new Error('Chỉ hỗ trợ domain statement.cake.vn.');
    }

    candidate = url.searchParams.get('encoded_id')?.trim() ?? '';
  }

  if (!candidate || !ENCODED_ID_REGEX.test(candidate)) {
    throw new Error(
      'encoded_id không hợp lệ (yêu cầu 8-128 ký tự A-Z, a-z, 0-9, _ hoặc -).'
    );
  }

  return candidate;
}

/**
 * Chuyển chuỗi thời gian Cake "DD/MM/YYYY, HH:mm" (UTC+7)
 * sang ISO 8601 ("YYYY-MM-DDTHH:mm:ss+07:00"), timestampMs và timestampSec.
 */
export function parseCakeTime(timeStr) {
  if (typeof timeStr !== 'string') {
    throw new Error(`Thời gian không hợp lệ: ${String(timeStr)}`);
  }

  const match = timeStr.trim().match(CAKE_TIME_REGEX);
  if (!match) {
    throw new Error(`Sai định dạng thời gian Cake: "${timeStr}"`);
  }

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    throw new Error(`Giá trị ngày/giờ vượt giới hạn: "${timeStr}"`);
  }

  const utcCheck = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    utcCheck.getUTCFullYear() !== year ||
    utcCheck.getUTCMonth() !== month - 1 ||
    utcCheck.getUTCDate() !== day
  ) {
    throw new Error(`Ngày không tồn tại trong lịch: "${timeStr}"`);
  }

  const pad = (n) => String(n).padStart(2, '0');
  const iso = `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}+07:00`;
  const timestamp = utcCheck.getTime() - 7 * 3600 * 1000;

  if (Number.isNaN(timestamp)) {
    throw new Error(`Không thể tính timestamp từ: "${iso}"`);
  }

  return {
    iso,
    timestamp,
    timestampSec: Math.floor(timestamp / 1000),
  };
}

function stableSerialize(value, depth = 0) {
  if (depth > 8 || value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value).trim().replace(/\s+/g, ' ');
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableSerialize(v, depth + 1)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableSerialize(value[k], depth + 1)}`).join(',')}}`;
}

/**
 * Tạo SHA-256 hash duy nhất cho mỗi giao dịch bằng Web Crypto API.
 */
function normalizeTimeForHash(rawTime) {
  const s = String(rawTime ?? '').trim().replace(/\s+/g, ' ');
  if (!s) return '';
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const [, dd, mm, yyyy, hh = '00', min = '00', ss] = m;
    const base = `${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}, ${hh.padStart(2, '0')}:${min}`;
    return ss !== undefined ? `${base}:${ss}` : base;
  }
  return s;
}

const HEX_LUT = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

export function buildCanonicalTxKey(encodedId, tx) {
  return [
    encodedId,
    normalizeTimeForHash(tx?.time),
    String(Number(tx?.amount ?? 0)),
    String(tx?.title ?? '').trim().replace(/\s+/g, ' '),
    String(tx?.description ?? '').trim().replace(/\s+/g, ' '),
    stableSerialize(tx?.detail),
  ].join('|');
}

export async function computeTxHash(encodedId, tx) {
  const payload = buildCanonicalTxKey(encodedId, tx);
  const bytes = textEncoder.encode(payload);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i++) hex += HEX_LUT[view[i]];
  return hex;
}

/**
 * Parse HTML chứa <script id="initial-statement-data">
 */
function extractInitialStatementJson(html) {
  let idIdx = html.indexOf('id="initial-statement-data"');
  if (idIdx === -1) idIdx = html.indexOf("id='initial-statement-data'");
  if (idIdx !== -1) {
    const scriptStart = html.lastIndexOf('<script', idIdx);
    const openEnd = html.indexOf('>', idIdx);
    if (scriptStart !== -1 && openEnd !== -1 && scriptStart < idIdx) {
      const closeIdx = html.indexOf('</script>', openEnd + 1);
      if (closeIdx !== -1) {
        return html.slice(openEnd + 1, closeIdx);
      }
    }
  }
  const match = html.match(INITIAL_DATA_SCRIPT_REGEX);
  return match && match[1] ? match[1] : null;
}

function describeResponseDiagnostic(body, { status = null, contentType = '' } = {}) {
  const parts = [];
  if (status !== null && status !== undefined) parts.push(`HTTP ${status}`);
  const ct = String(contentType || '').split(';')[0].trim();
  if (ct) parts.push(ct);
  const len = typeof body === 'string' ? body.length : 0;
  parts.push(`${len}B`);
  if (typeof body === 'string' && body) {
    const titleMatch = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (titleMatch && titleMatch[1]) {
      const title = titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 80);
      if (title) parts.push(`title="${title}"`);
    }
  }
  return parts.join(', ');
}

export function parseInitialStatementHtml(html, meta = {}) {
  if (typeof html !== 'string' || !html) {
    throw new Error('HTML đầu vào không hợp lệ.');
  }
  const rawJson = extractInitialStatementJson(html);
  if (!rawJson) {
    const diag = describeResponseDiagnostic(html, meta);
    throw new Error(`Không tìm thấy <script id="initial-statement-data"> trong HTML (${diag}).`);
  }
  let parsed;
  try {
    parsed = JSON.parse(rawJson.trim());
  } catch (err) {
    throw new Error(`Lỗi parse JSON initial-statement-data: ${err.message}`);
  }
  const data = parsed?.data ?? parsed;
  if (!data || !Array.isArray(data.transactions)) {
    throw new Error('Cấu trúc initial-statement-data không hợp lệ.');
  }
  return {
    transactions: data.transactions,
    groupInfo: data.group_info ?? null,
    nextPage: data.next_page ?? null,
  };
}

async function normalizeTransaction(encodedId, rawTx) {
  const rawNum = Number(rawTx.amount ?? 0);
  if (!Number.isFinite(rawNum) || !Number.isSafeInteger(Math.trunc(rawNum))) {
    throw new Error('Số tiền giao dịch không hợp lệ (NaN/Infinity).');
  }
  const txHash = await computeTxHash(encodedId, rawTx);
  const parsedTime = parseCakeTime(rawTx.time);
  const amount = Math.trunc(rawNum);

  return {
    txHash,
    title: rawTx.title ?? 'Giao dịch',
    description: rawTx.description ?? '',
    icon: rawTx.icon ?? '',
    amount,
    txType: amount >= 0 ? 'income' : 'expense',
    isRefund: Boolean(rawTx.is_refund),
    detail: typeof rawTx.detail === 'string' ? rawTx.detail : rawTx.detail ? JSON.stringify(rawTx.detail) : '',
    txTimeStr: rawTx.time,
    timeIso: parsedTime.iso,
    timestampMs: parsedTime.timestamp,
    txTimestamp: parsedTime.timestampSec,
  };
}

/**
 * Chuẩn hóa & xác thực payload JSON gửi từ trình duyệt user (đã gọi trực tiếp gw.cake.vn).
 */
export async function normalizeGatewayPayload(encodedId, payload, { maxItems = 100 } = {}) {
  const data = payload?.data ?? payload;
  if (!data || !Array.isArray(data.transactions)) {
    throw new Error('Payload giao dịch không hợp lệ (thiếu mảng transactions).');
  }
  const cap = Math.max(1, Math.min(200, Number(maxItems || 100)));
  const rawList = data.transactions.slice(0, cap);
  const seen = new Set();
  const transactions = [];
  let skipped = 0;

  for (const rawTx of rawList) {
    if (!rawTx || typeof rawTx !== 'object') {
      skipped += 1;
      continue;
    }
    try {
      const tx = await normalizeTransaction(encodedId, rawTx);
      if (!seen.has(tx.txHash)) {
        seen.add(tx.txHash);
        transactions.push(tx);
      }
    } catch {
      skipped += 1;
    }
  }

  return {
    encodedId,
    groupInfo: data.group_info && typeof data.group_info === 'object' ? data.group_info : null,
    transactions,
    skipped,
    pagesFetched: 1,
    stoppedEarly: false,
    nextCursor: typeof data.next_page === 'string' && data.next_page.trim() ? data.next_page.trim() : null,
    hasMore: Boolean(typeof data.next_page === 'string' && data.next_page.trim()),
    partialError: null,
  };
}

function isRetryableStatus(status) {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

function makeHttpError(message, status) {
  const err = new Error(message);
  err.httpStatus = status;
  err.retryable = isRetryableStatus(status);
  return err;
}

async function fetchWithRetry(fn, { maxRetries = 2, retryDelayMs = 400 } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      // Chỉ retry lỗi mạng/timeout (không có httpStatus) hoặc HTTP 408/429/5xx
      const retryable = err?.retryable === true || (err?.httpStatus === undefined && !err?.nonRetryable);
      if (!retryable || attempt >= maxRetries) {
        throw err;
      }
      const delay = retryDelayMs * (attempt + 1);
      if (delay > 0) {
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }
  throw lastErr;
}

async function fetchInitialHtmlPage(encodedId, timeoutMs) {
  const url = `${CAKE_STATEMENT_ORIGIN}/view?encoded_id=${encodeURIComponent(encodedId)}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: DEFAULT_HEADERS,
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (res.status >= 300 && res.status < 400) {
    const err = new Error(`Từ chối redirect (${res.status}) khi tải statement.`);
    err.httpStatus = res.status;
    err.retryable = false;
    throw err;
  }
  if (!res.ok) {
    const err = makeHttpError(`Cake HTML HTTP ${res.status} khi tải statement.`, res.status);
    if (res.status === 403) {
      err.fallbackToGateway = true;
    }
    throw err;
  }

  const contentType = res.headers?.get?.('content-type') || '';
  const html = await res.text();
  try {
    return parseInitialStatementHtml(html, { status: res.status, contentType });
  } catch (err) {
    err.nonRetryable = true;
    err.fallbackToGateway = true;
    throw err;
  }
}

async function fetchNextGatewayPage(encodedId, nextPage, timeoutMs) {
  const url = new URL(CAKE_GW_ENDPOINT);
  url.searchParams.set('encoded_id', encodedId);
  if (nextPage) {
    url.searchParams.set('next_page', nextPage);
  }

  const res = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      ...DEFAULT_HEADERS,
      Accept: 'application/json',
      Origin: CAKE_STATEMENT_ORIGIN,
      Referer: `${CAKE_STATEMENT_ORIGIN}/`,
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'same-site',
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (res.status >= 300 && res.status < 400) {
    const err = new Error(`Từ chối redirect (${res.status}) từ Cake Gateway.`);
    err.httpStatus = res.status;
    err.retryable = false;
    throw err;
  }
  const contentType = res.headers?.get?.('content-type') || '';
  const rawText = await res.text();
  if (!res.ok) {
    const diag = describeResponseDiagnostic(rawText, { status: res.status, contentType });
    throw makeHttpError(
      `Cake Gateway HTTP ${res.status} ${nextPage && nextPage !== CAKE_INITIAL_NEXT_PAGE ? 'ở next_page' : 'khi tải trang đầu'} (${diag}).`,
      res.status
    );
  }

  let json;
  try {
    json = JSON.parse(rawText);
  } catch (parseErr) {
    const diag = describeResponseDiagnostic(rawText, { status: res.status, contentType });
    const err = new Error(`Cake Gateway trả về JSON không hợp lệ (${diag}): ${parseErr.message}`);
    err.nonRetryable = true;
    throw err;
  }
  const data = json?.data ?? json;
  if (!data || !Array.isArray(data.transactions)) {
    const diag = describeResponseDiagnostic(rawText, { status: res.status, contentType });
    const err = new Error(`Phản hồi Cake Gateway không hợp lệ (${diag}).`);
    err.nonRetryable = true;
    throw err;
  }

  return {
    transactions: data.transactions,
    groupInfo: data.group_info ?? null,
    nextPage: data.next_page ?? null,
  };
}

/**
 * Cào sao kê Cake:
 * - Trang 1 ưu tiên lấy từ HTML initial-statement-data; nếu HTML lỗi cấu trúc hoặc 403 thì tự động fallback sang Gateway JSON (offset 0, limit 15).
 * - Các trang sau lặp qua `next_page` tối đa `maxPages`.
 * - Dừng sớm ngay khi gặp giao dịch đã tồn tại trong `stopOnHashes`.
 */
export async function fetchCakeStatement(encodedIdOrUrl, options = {}) {
  const {
    maxPages = 5,
    stopOnHashes = null,
    startCursor = null,
    timeoutMs = 10000,
    maxRetries = 2,
    retryDelayMs = 400,
  } = options;

  const encodedId = extractEncodedId(encodedIdOrUrl);
  const knownHashes =
    stopOnHashes instanceof Set
      ? stopOnHashes
      : Array.isArray(stopOnHashes)
        ? new Set(stopOnHashes)
        : null;

  const collected = [];
  const seenInRun = new Set();
  let groupInfo = null;
  let nextPage = startCursor || null;
  let pagesFetched = 0;
  let stoppedEarly = false;
  let partialError = null;

  while (pagesFetched < maxPages) {
    let pageData;
    try {
      const isInitialHtmlAttempt = pagesFetched === 0 && !startCursor;
      pageData = await fetchWithRetry(
        () =>
          isInitialHtmlAttempt
            ? fetchInitialHtmlPage(encodedId, timeoutMs)
            : fetchNextGatewayPage(encodedId, nextPage, timeoutMs),
        { maxRetries, retryDelayMs }
      );
    } catch (err) {
      if (pagesFetched === 0 && !startCursor && err?.fallbackToGateway) {
        try {
          pageData = await fetchWithRetry(
            () => fetchNextGatewayPage(encodedId, CAKE_INITIAL_NEXT_PAGE, timeoutMs),
            { maxRetries, retryDelayMs }
          );
        } catch (gwErr) {
          const combined = new Error(
            `${err?.message || String(err)} | Fallback JSON thất bại: ${gwErr?.message || String(gwErr)}`
          );
          combined.httpStatus = gwErr?.httpStatus ?? err?.httpStatus;
          combined.nonRetryable = true;
          throw combined;
        }
      } else if (pagesFetched > 0) {
        // Giữ nguyên kết quả hợp lệ từ các trang trước và continuation cursor nextPage để lượt sau tiếp tục
        partialError = err?.message || String(err);
        break;
      } else {
        throw err;
      }
    }

    pagesFetched += 1;
    if (pageData.groupInfo) {
      groupInfo = pageData.groupInfo;
    }

    let hitKnownHash = false;

    for (const rawTx of pageData.transactions) {
      const tx = await normalizeTransaction(encodedId, rawTx);

      if (knownHashes?.has(tx.txHash)) {
        hitKnownHash = true;
        continue;
      }

      if (!seenInRun.has(tx.txHash)) {
        seenInRun.add(tx.txHash);
        collected.push(tx);
      }
    }

    nextPage = pageData.nextPage;

    if (hitKnownHash) {
      stoppedEarly = true;
      break;
    }

    if (!nextPage || pageData.transactions.length === 0) {
      break;
    }
  }

  return {
    encodedId,
    groupInfo,
    transactions: collected,
    pagesFetched,
    stoppedEarly,
    nextCursor: nextPage || null,
    hasMore: Boolean(nextPage) && !stoppedEarly,
    partialError,
  };
}

export function parseFlexibleTime(input) {
  const raw = String(input || '').trim();
  if (!raw) throw new Error('Thiếu thời gian giao dịch.');

  // 1. Try standard Cake format: DD/MM/YYYY, HH:mm(:ss)
  try {
    const parsed = parseCakeTime(raw);
    const pad = (n) => String(n).padStart(2, '0');
    const vn = new Date(parsed.timestamp + 7 * 3600 * 1000);
    const txTimeStr = `${pad(vn.getUTCDate())}/${pad(vn.getUTCMonth() + 1)}/${vn.getUTCFullYear()}, ${pad(vn.getUTCHours())}:${pad(vn.getUTCMinutes())}`;
    return { txTimeStr, txTimestamp: parsed.timestampSec };
  } catch {}

  // 2. Try DD/MM/YYYY (no time)
  const dmY = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmY) {
    return parseFlexibleTime(`${dmY[1].padStart(2, '0')}/${dmY[2].padStart(2, '0')}/${dmY[3]}, 00:00`);
  }

  // 3. Try YYYY-MM-DD or YYYY-MM-DDTHH:mm(:ss) or YYYY-MM-DD HH:mm(:ss)
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (isoMatch) {
    const [, y, m, d, hh = '00', mm = '00', ss = '00'] = isoMatch;
    const ms = Date.parse(`${y}-${m}-${d}T${hh}:${mm}:${ss}+07:00`);
    if (!Number.isNaN(ms)) {
      return {
        txTimeStr: `${d}/${m}/${y}, ${hh}:${mm}`,
        txTimestamp: Math.floor(ms / 1000),
      };
    }
  }

  const fallbackMs = Date.parse(raw);
  if (!Number.isNaN(fallbackMs)) {
    const vn = new Date(fallbackMs + 7 * 3600 * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    return {
      txTimeStr: `${pad(vn.getUTCDate())}/${pad(vn.getUTCMonth() + 1)}/${vn.getUTCFullYear()}, ${pad(vn.getUTCHours())}:${pad(vn.getUTCMinutes())}`,
      txTimestamp: Math.floor(fallbackMs / 1000),
    };
  }

  throw new Error(`Không nhận diện được định dạng thời gian: "${raw}"`);
}

function splitCsvLines(text, maxRows = 5000) {
  const rows = [];
  let row = [];
  let cell = '';
  let cellStart = -1;
  let inQuotes = false;
  const clean = String(text || '');
  let i = clean.charCodeAt(0) === 0xfeff ? 1 : 0;
  const rowLimit = Math.max(2, Math.trunc(Number(maxRows) || 5000) + 1);

  const flushCell = (endIdx) => {
    const val = cellStart !== -1 ? cell + clean.slice(cellStart, endIdx) : cell;
    row.push(val.trim());
    cell = '';
    cellStart = -1;
  };

  for (; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    if (inQuotes) {
      if (ch === 34) { // '"'
        if (cellStart !== -1) {
          cell += clean.slice(cellStart, i);
          cellStart = -1;
        }
        if (clean.charCodeAt(i + 1) === 34) {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else if (cellStart === -1) {
        cellStart = i;
      }
    } else if (ch === 34) { // '"'
      if (cellStart !== -1) {
        cell += clean.slice(cellStart, i);
        cellStart = -1;
      }
      inQuotes = true;
    } else if (ch === 44) { // ','
      flushCell(i);
    } else if (ch === 13 || ch === 10) { // '\r' or '\n'
      flushCell(i);
      if (ch === 13 && clean.charCodeAt(i + 1) === 10) i++;
      if (row.some((c) => c !== '')) {
        rows.push(row);
        if (rows.length >= rowLimit) {
          row = [];
          break;
        }
      }
      row = [];
    } else if (cellStart === -1) {
      cellStart = i;
    }
  }
  if (rows.length < rowLimit && (cellStart !== -1 || cell.length > 0 || row.length > 0)) {
    flushCell(clean.length);
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return rows;
}

export function parseCsvImport(csvText, { maxRows = 500 } = {}) {
  const cap = Math.max(1, Math.min(5000, Math.trunc(Number(maxRows) || 500)));
  const rows = splitCsvLines(csvText, cap + 64);
  if (rows.length < 2) {
    throw new Error('File CSV cần có ít nhất 1 dòng tiêu đề và 1 dòng dữ liệu.');
  }

  const headers = rows[0].map((h) => h.toLowerCase());
  const findCol = (keywords) => headers.findIndex((h) => keywords.some((k) => h.includes(k)));

  const colTime = findCol(['thời gian', 'thoi gian', 'time', 'date', 'ngày', 'ngay']);
  const colType = findCol(['loại', 'loai', 'type']);
  const colAmount = findCol(['số tiền', 'so tien', 'amount', 'tiền', 'tien']);
  const colDesc = findCol(['đối tác', 'doi tac', 'mô tả', 'mo ta', 'description', 'title']);
  const colDetail = findCol(['nội dung', 'noi dung', 'detail']);
  const colNote = findCol(['ghi chú', 'ghi chu', 'note']);

  if (colTime === -1 || colAmount === -1) {
    throw new Error('CSV thiếu cột bắt buộc ("Thời gian" và "Số tiền").');
  }

  const items = [];
  for (let i = 1; i < rows.length; i++) {
    if (items.length >= cap) break;
    const r = rows[i];
    const rawTime = r[colTime] || '';
    const rawAmtStr = String(r[colAmount] || '').trim();
    if (!rawTime || !rawAmtStr || /[eE]/.test(rawAmtStr)) continue;
    let amtClean = rawAmtStr.replace(/[^\d.,-]/g, '');
    if (/\.\d{1,2}$/.test(amtClean) && amtClean.includes(',')) {
      amtClean = amtClean.replace(/,/g, '').replace(/\.\d{1,2}$/, '');
    } else if (/,\d{1,2}$/.test(amtClean) && amtClean.includes('.')) {
      amtClean = amtClean.replace(/\./g, '').replace(/,\d{1,2}$/, '');
    } else if (/\.\d{1,2}$/.test(amtClean) && !/^\d{1,3}\.\d{3}$/.test(amtClean)) {
      amtClean = amtClean.replace(/\.\d{1,2}$/, '');
    }
    const rawAmt = amtClean.replace(/[^\d-]/g, '');
    if (!rawAmt) continue;

    const numAmt = Number.parseInt(rawAmt, 10);
    if (!Number.isFinite(numAmt) || !Number.isSafeInteger(numAmt) || numAmt === 0) continue;

    const rawType = colType >= 0 ? (r[colType] || '').toLowerCase() : '';
    let txType;
    if (rawType.includes('thu') || rawType.includes('income') || rawType === '+') {
      txType = 'income';
    } else if (rawType.includes('chi') || rawType.includes('expense') || rawType === '-') {
      txType = 'expense';
    } else {
      txType = numAmt < 0 ? 'expense' : 'income';
    }

    const absAmt = Math.abs(numAmt);
    const signedAmt = txType === 'expense' ? -absAmt : absAmt;
    const { txTimeStr, txTimestamp } = parseFlexibleTime(rawTime);

    items.push({
      txTimeStr,
      txTimestamp,
      txType,
      amount: signedAmt,
      title: txType === 'income' ? 'Nhận tiền' : 'Chuyển tiền',
      description: colDesc >= 0 ? (r[colDesc] || '') : '',
      detail: colDetail >= 0 ? (r[colDetail] || '') : '',
      note: colNote >= 0 ? (r[colNote] || '') : '',
      isRefund: false,
    });
  }

  return items;
}
