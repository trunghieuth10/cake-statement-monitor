// src/telegram/bot.js

import { createMagicLink, importSharedHmacKey } from './auth.js';
import { renderBarChartPngFast, aggregateSeriesForPeriod } from '../cake/chart-png.js';
import { generateCsvString, formatExportTimestampVn, formatExportDisplayTimeVn } from '../api/analytics.js';
import { parseCsvImport } from '../cake/parser.js';
import { getSetting, isBotUserBlocked, parseNotifyChatIds, parseWebhookHeaders, normalizeWebhookUrl, getInternalWebhookBindings, findInternalWebhookBinding, updateSourceWebhookStatus, insertWebhookLog } from '../db/queries.js';
import { decryptSecret, isEncryptedSecret } from '../auth/crypto.js';

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const VN_TIMEZONE = 'Asia/Ho_Chi_Minh';
const DEFAULT_MAGIC_LINK_TTL = 86400;
const botTextEncoder = new TextEncoder();
const botTextDecoder = new TextDecoder();
const VN_DATETIME_FMT = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VN_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour12: false,
});
const RESERVED_WEBHOOK_HEADERS = new Set([
  'content-type', 'content-length', 'host', 'origin', 'referer',
  'x-cake-event-id', 'x-cake-timestamp', 'x-cake-signature',
  'x-forwarded-for', 'x-real-ip', 'true-client-ip',
]);
const EDIT_CFG_ACTIONS = new Set(['edit_url', 'toggle', 'notify', 'interval_menu', 'interval', 'loc_menu', 'type', 'min', 'del_confirm', 'del']);
const GROUP_EDIT_COMMANDS = new Set(['add', 'ten', 'link', 'loc', 'tansuat', 'baotin', 'xoa', 'import', 'empty', 'share', 'chiase', 'pause', 'resume', 'backfill']);

export const TELEGRAM_BOT_COMMANDS = [
  { command: 'start', description: 'Khởi động & bảng điều khiển' },
  { command: 'menu', description: 'Mở bảng điều khiển nhanh' },
  { command: 'list', description: 'Quản lý & cấu hình quỹ trực tiếp' },
  { command: 'add', description: 'Thêm link sao kê Cake (/add <url>)' },
  { command: 'ten', description: 'Đổi tên quỹ (/ten <id> <tên mới>)' },
  { command: 'link', description: 'Cập nhật link sao kê Cake mới (/link <id> <url>)' },
  { command: 'loc', description: 'Lọc thông báo (/loc <id> all|thu|chi [min])' },
  { command: 'tansuat', description: 'Đặt tần suất quét (/tansuat <id> <phút>)' },
  { command: 'baotin', description: 'Bật/tắt gửi tin GD mới (/baotin <id> on|off)' },
  { command: 'xoa', description: 'Xóa quỹ (/xoa <id>)' },
  { command: 'backfill', description: 'Tải đủ lịch sử cũ (/backfill <id>)' },
  { command: 'status', description: 'Xem số dư & tổng thu/chi các quỹ' },
  { command: 'scan', description: 'Quét giao dịch mới ngay' },
  { command: 'homnay', description: 'Báo cáo thu chi hôm nay' },
  { command: 'tuan', description: 'Báo cáo thu chi tuần này' },
  { command: 'thang', description: 'Báo cáo thu chi tháng này' },
  { command: 'nam', description: 'Báo cáo thu chi năm nay' },
  { command: 'bieudo', description: 'Vẽ ảnh biểu đồ Thu/Chi (tuần/tháng/năm)' },
  { command: 'tim', description: 'Tìm giao dịch (/tim từ khóa)' },
  { command: 'xuat', description: 'Xuất file CSV sao kê' },
  { command: 'import', description: 'Import giao dịch từ file CSV' },
  { command: 'share', description: 'Tạo & quản lý link chia sẻ' },
  { command: 'config', description: 'Mở Web Dashboard & Cấu hình' },
  { command: 'pause', description: 'Tạm dừng quét toàn bộ quỹ' },
  { command: 'resume', description: 'Bật lại quét toàn bộ quỹ' },
  { command: 'empty', description: 'Bỏ trống / xóa giá trị trường đang nhập' },
  { command: 'cancel', description: 'Hủy bỏ thao tác đang chờ & quay lại menu' },
  { command: 'help', description: 'Hướng dẫn chi tiết tất cả lệnh' },
];

export const DEFAULT_QUICK_MENU = [
  { id: 'list', label: '⚙️ Cấu hình quỹ (/list)', callback_data: 'cmd:list', enabled: true },
  { id: 'scan', label: '🔍 Quét ngay', callback_data: 'cmd:scan', enabled: true },
  { id: 'report_menu', label: '📊 Báo cáo Thu/Chi', callback_data: 'cmd:report_menu', enabled: true },
  { id: 'chart', label: '📊 Biểu đồ PNG', callback_data: 'cmd:chart_menu', enabled: true },
  { id: 'status', label: '💳 Trạng thái quỹ', callback_data: 'cmd:status', enabled: true },
  { id: 'config', label: '🌐 Web Dashboard', callback_data: 'cmd:config', enabled: true },
  { id: 'pause_menu', label: '⏸ Tạm dừng / Bật lại', callback_data: 'cmd:pause_menu', enabled: true },
  { id: 'share', label: '🔗 Chia sẻ', callback_data: 'cmd:share_menu', enabled: true },
  { id: 'csv', label: '📥 Xuất CSV', callback_data: 'cmd:export_menu', enabled: true },
  { id: 'import', label: '📤 Import CSV', callback_data: 'cmd:import_help', enabled: true },
  { id: 'help', label: '❓ Hướng dẫn lệnh', callback_data: 'cmd:help', enabled: false },
];
const DEFAULT_QUICK_MENU_BY_ID = new Map(DEFAULT_QUICK_MENU.map((item) => [item.id, item]));

export function normalizeMenuConfig(raw) {
  const disabledSet = new Set(
    Array.isArray(raw?.disabled_commands)
      ? raw.disabled_commands.map((c) => String(c).toLowerCase()).filter((c) => c !== 'start' && c !== 'menu' && c !== 'cancel' && c !== 'empty')
      : []
  );

  const seen = new Set();
  const quickMenu = [];

  if (Array.isArray(raw?.quick_menu)) {
    for (const item of raw.quick_menu) {
      const id = String(item?.id || '');
      const base = DEFAULT_QUICK_MENU_BY_ID.get(id);
      if (!base || seen.has(id)) continue;
      seen.add(id);
      quickMenu.push({
        id: base.id,
        label: item.label ? String(item.label).slice(0, 40) : base.label,
        callback_data: base.callback_data,
        enabled: item.enabled !== false,
      });
    }
  }

  for (const base of DEFAULT_QUICK_MENU) {
    if (!seen.has(base.id)) {
      quickMenu.push({ ...base });
    }
  }

  return {
    disabled_commands: [...disabledSet],
    quick_menu: quickMenu,
  };
}

export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatVND(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '0 đ';
  const formatted = Math.round(Math.abs(num))
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${formatted} đ`;
}

function formatIntervalLabel(minutes) {
  const m = Math.max(1, Number(minutes || 5));
  if (m < 60) return `${m} phút`;
  if (m % 60 === 0) return `${m / 60} giờ`;
  return `${m} phút`;
}

function formatDateTimeVN(input) {
  if (!input) return 'Chưa có';
  const date = typeof input === 'number'
    ? new Date(input < 1e12 ? input * 1000 : input)
    : new Date(input);
  if (Number.isNaN(date.getTime())) return escapeHtml(String(input));
  return VN_DATETIME_FMT.format(date);
}

function getVnPeriodStartSec(period) {
  const vnNow = new Date(Date.now() + 7 * 3600 * 1000);
  const y = vnNow.getUTCFullYear();
  const m = String(vnNow.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vnNow.getUTCDate()).padStart(2, '0');
  if (period === 'today') return Math.floor(Date.parse(`${y}-${m}-${d}T00:00:00+07:00`) / 1000);
  if (period === 'week') {
    const todayStartMs = Date.parse(`${y}-${m}-${d}T00:00:00+07:00`);
    const dayOffset = (vnNow.getUTCDay() + 6) % 7; // Monday = 0 ... Sunday = 6
    return Math.floor((todayStartMs - dayOffset * 86400 * 1000) / 1000);
  }
  if (period === 'month') return Math.floor(Date.parse(`${y}-${m}-01T00:00:00+07:00`) / 1000);
  if (period === 'year') return Math.floor(Date.parse(`${y}-01-01T00:00:00+07:00`) / 1000);
  return 0;
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function resolveMasterSecret(env) {
  if (env?.AUTH_SECRET && String(env.AUTH_SECRET).trim()) return String(env.AUTH_SECRET).trim();
  if (env?.DB) {
    const s = await getSetting(env.DB, 'auth_secret');
    if (s && String(s).trim()) return String(s).trim();
  }
  return '';
}

let _botTokenDecCache = { raw: '', master: '', value: '', expiresAt: 0 };
const BOT_TOKEN_CACHE_TTL_MS = 120_000;

export async function getTelegramBotToken(env) {
  if (env?.DB) {
    const dbToken = await getSetting(env.DB, 'telegram_bot_token');
    if (dbToken && String(dbToken).trim()) {
      const raw = String(dbToken).trim();
      if (isEncryptedSecret(raw)) {
        const master = await resolveMasterSecret(env);
        const now = Date.now();
        if (
          _botTokenDecCache.raw === raw &&
          _botTokenDecCache.master === master &&
          _botTokenDecCache.expiresAt > now
        ) {
          return _botTokenDecCache.value;
        }
        const dec = await decryptSecret(raw, master);
        const value = String(dec || '').trim();
        _botTokenDecCache = { raw, master, value, expiresAt: now + BOT_TOKEN_CACHE_TTL_MS };
        return value;
      }
      return raw;
    }
  }
  return '';
}

export async function registerBotCommands(env, menuConfig = null) {
  const botToken = await getTelegramBotToken(env);
  if (!botToken) return { ok: false, error: 'Chưa cấu hình Telegram Bot Token' };
  const cfg = normalizeMenuConfig(menuConfig);
  const disabled = new Set(cfg.disabled_commands);
  const commands = TELEGRAM_BOT_COMMANDS.filter((c) => !disabled.has(c.command));
  const res = await fetch(`${TELEGRAM_API_BASE}/bot${botToken}/setMyCommands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ commands }),
  });
  const data = await res.json().catch(() => ({}));
  return res.ok && data.ok ? { ok: true } : { ok: false, error: data.description || `HTTP ${res.status}` };
}

const activeTriggerMsgByChat = new Map();
const recentTelegramUpdateIds = new Map();
const TELEGRAM_UPDATE_DEDUP_TTL_MS = 10 * 60 * 1000;

export function extractCloseTriggerId(replyMarkup) {
  const rows = replyMarkup?.inline_keyboard;
  if (!Array.isArray(rows)) return null;
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    for (const btn of row) {
      const cb = typeof btn?.callback_data === 'string' ? btn.callback_data : '';
      if (cb.startsWith('ui:close:')) {
        const id = Number(cb.slice('ui:close:'.length));
        if (Number.isInteger(id) && id > 0) return id;
      }
    }
  }
  return null;
}

export function appendCloseButton(replyMarkup, triggerMsgId = null) {
  if (!replyMarkup || !Array.isArray(replyMarkup.inline_keyboard)) return replyMarkup;
  const hasClose = replyMarkup.inline_keyboard.some(
    (row) => Array.isArray(row) && row.some((btn) => {
      const cb = typeof btn?.callback_data === 'string' ? btn.callback_data : '';
      return cb === 'ui:close' || cb.startsWith('ui:close:');
    })
  );
  if (hasClose) return replyMarkup;
  const triggerId = Number.isInteger(Number(triggerMsgId)) && Number(triggerMsgId) > 0 ? Number(triggerMsgId) : null;
  const closeCb = triggerId ? `ui:close:${triggerId}` : 'ui:close';
  return {
    ...replyMarkup,
    inline_keyboard: [
      ...replyMarkup.inline_keyboard,
      [{ text: '✖️ Đóng', callback_data: closeCb }],
    ],
  };
}

export async function answerCallbackQuery(env, callbackQueryId, text = '', showAlert = false) {
  const token = await getTelegramBotToken(env);
  if (!token || !callbackQueryId) return null;
  const res = await fetch(`${TELEGRAM_API_BASE}/bot${token}/answerCallbackQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      callback_query_id: callbackQueryId,
      ...(text ? { text } : {}),
      ...(showAlert ? { show_alert: true } : {}),
    }),
  });
  return res.json().catch(() => {
    try { res.body?.cancel?.(); } catch {}
    return null;
  });
}

async function deleteMessage(env, chatId, messageId) {
  const msgId = Number(messageId);
  if (!chatId || !Number.isInteger(msgId) || msgId <= 0) return false;
  const botToken = await getTelegramBotToken(env);
  if (!botToken) return false;
  try {
    const res = await fetch(`${TELEGRAM_API_BASE}/bot${botToken}/deleteMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, message_id: msgId }),
    });
    const data = await res.json().catch(() => ({}));
    return Boolean(res.ok && data?.ok);
  } catch {
    return false;
  }
}

export async function sendMessage(env, chatId, text, options = {}) {
  const botToken = await getTelegramBotToken(env);
  if (!botToken) throw new Error('Chưa cấu hình Telegram Bot Token trong phần Cài đặt Web Admin.');
  const { noCloseButton, ...restOptions } = options || {};
  if (!noCloseButton && restOptions.reply_markup?.inline_keyboard) {
    const triggerId = activeTriggerMsgByChat.get(String(chatId)) || null;
    restOptions.reply_markup = appendCloseButton(restOptions.reply_markup, triggerId);
  }
  const payload = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...restOptions,
  };
  if (payload.parse_mode === null || payload.parse_mode === '' || payload.parse_mode === 'plain') {
    delete payload.parse_mode;
  }
  const res = await fetch(`${TELEGRAM_API_BASE}/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error(`Telegram sendMessage failed: ${data.description || res.status}`);
  return data.result;
}

async function editMessageText(env, chatId, messageId, text, options = {}) {
  const botToken = await getTelegramBotToken(env);
  if (!botToken) return;
  const { noCloseButton, ...restOptions } = options || {};
  if (!noCloseButton && restOptions.reply_markup?.inline_keyboard) {
    const triggerId = activeTriggerMsgByChat.get(String(chatId)) || null;
    restOptions.reply_markup = appendCloseButton(restOptions.reply_markup, triggerId);
  }
  const res = await fetch(`${TELEGRAM_API_BASE}/bot${botToken}/editMessageText`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...restOptions,
    }),
  });
  try { await res.body?.cancel?.(); } catch {}
}

export async function sendTelegramPhoto(env, chatId, pngBytes, caption = '') {
  const botToken = await getTelegramBotToken(env);
  if (!botToken) throw new Error('Chưa cấu hình Telegram Bot Token trong phần Cài đặt Web Admin.');
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('photo', new Blob([pngBytes], { type: 'image/png' }), 'chart.png');
  if (caption) {
    form.append('caption', caption);
    form.append('parse_mode', 'HTML');
  }
  const res = await fetch(`${TELEGRAM_API_BASE}/bot${botToken}/sendPhoto`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error(`Telegram sendPhoto failed: ${data.description || res.status}`);
  return data.result;
}

export async function sendTelegramDocument(env, chatId, content, filename, caption = '') {
  const botToken = await getTelegramBotToken(env);
  if (!botToken) throw new Error('Chưa cấu hình Telegram Bot Token trong phần Cài đặt Web Admin.');
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('document', new Blob([content], { type: 'text/csv;charset=utf-8' }), filename);
  if (caption) {
    form.append('caption', caption);
    form.append('parse_mode', 'HTML');
  }
  const res = await fetch(`${TELEGRAM_API_BASE}/bot${botToken}/sendDocument`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error(`Telegram sendDocument failed: ${data.description || res.status}`);
  return data.result;
}

export function formatTransactionAlertMessage(source, tx, groupInfo = null) {
  const rawAmount = Number(tx?.amount ?? 0);
  const txType = tx?.txType || tx?.tx_type;
  const isIncome = txType === 'income' || rawAmount >= 0;

  const sign = isIncome ? '+' : '-';
  const fundName = escapeHtml(source?.alias_name || groupInfo?.group_name || 'Quỹ Cake');
  const counterparty = escapeHtml(tx?.description || 'Không rõ');
  const detail = escapeHtml(tx?.detail || 'Không có nội dung');
  const timeStr = escapeHtml(tx?.txTimeStr || tx?.tx_time_str || formatDateTimeVN(tx?.txTimestamp ?? tx?.tx_timestamp));
  const currentBalance = groupInfo?.balance ?? source?.balance;
  const balanceLine =
    currentBalance !== undefined && currentBalance !== null
      ? `\n💰 <b>Số dư hiện tại:</b> <code>${escapeHtml(formatVND(currentBalance))}</code>`
      : '';

  const header = isIncome ? '🟢 <b>GIAO DỊCH THU MỚI</b>' : '🔴 <b>GIAO DỊCH CHI MỚI</b>';
  const noteVal = tx?.note ? String(tx.note).trim() : '';
  const noteLine = noteVal ? `\n📌 <b>Ghi chú:</b> ${escapeHtml(noteVal)}` : '';
  const text = [
    `${header} — <b>${fundName}</b>`,
    `💵 <b>Số tiền:</b> <code>${sign}${escapeHtml(formatVND(Math.abs(rawAmount)))}</code>`,
    `👤 <b>Đối tác:</b> ${counterparty}`,
    `📝 <b>Nội dung:</b> ${detail}${noteLine}`,
    `🕒 <b>Thời gian:</b> ${timeStr}${balanceLine}`,
  ].join('\n');

  const txId = Number(tx?.id || 0);
  const inline_keyboard = [];
  if (Number.isInteger(txId) && txId > 0) {
    inline_keyboard.push([
      { text: noteVal ? '📝 Sửa ghi chú' : '📝 Thêm ghi chú', callback_data: `tx:note:${txId}` },
      { text: '🔄 Làm mới', callback_data: `tx:refresh:${txId}` },
    ]);
  }
  inline_keyboard.push([
    { text: '📊 Biểu đồ tháng', callback_data: 'cmd:bieudo:month' },
    { text: '📥 Xuất CSV', callback_data: 'cmd:xuat:month' },
  ]);

  return { text, reply_markup: { inline_keyboard } };
}

export async function sendTransactionAlert(env, chatId, source, tx, groupInfo = null) {
  let enrichedTx = tx;
  const existingId = Number(tx?.id || 0);
  const txHash = tx?.txHash || tx?.tx_hash;
  if ((!Number.isInteger(existingId) || existingId <= 0) && env?.DB && source?.id && txHash) {
    try {
      const row = await env.DB
        .prepare('SELECT id, note FROM transactions WHERE source_id = ? AND tx_hash = ? LIMIT 1')
        .bind(Number(source.id), String(txHash))
        .first();
      if (row?.id) {
        enrichedTx = { ...tx, id: row.id, note: tx?.note ?? row.note };
      }
    } catch {}
  }

  const rendered = formatTransactionAlertMessage(source, enrichedTx, groupInfo);
  return sendMessage(env, chatId, rendered.text, {
    reply_markup: rendered.reply_markup,
  });
}

export function buildWebhookPayload(source, event) {
  const { type, groupInfo } = event || {};
  const payload = {
    event: type || 'unknown',
    timestamp: new Date().toISOString(),
    source: {
      id: source?.id ?? null,
      alias_name: source?.alias_name || groupInfo?.group_name || null,
      encoded_id: source?.encoded_id || null,
      owner_name: groupInfo?.owner_name ?? source?.owner_name ?? null,
      account_id: groupInfo?.account_id ?? source?.account_id ?? null,
      balance: groupInfo?.balance ?? source?.balance ?? null,
    },
  };
  if (type === 'new_transaction' && event?.transaction) {
    payload.transaction = {
      tx_hash: event.transaction.txHash,
      tx_type: event.transaction.txType,
      amount: event.transaction.amount,
      title: event.transaction.title,
      description: event.transaction.description,
      detail: event.transaction.detail,
      tx_time_str: event.transaction.txTimeStr,
      tx_timestamp: event.transaction.txTimestamp,
    };
  } else if (type === 'batch_summary' && Array.isArray(event?.transactions)) {
    payload.transactions = event.transactions.map((t) => ({
      tx_hash: t.txHash,
      tx_type: t.txType,
      amount: t.amount,
      title: t.title,
      description: t.description,
      detail: t.detail,
      tx_time_str: t.txTimeStr,
      tx_timestamp: t.txTimestamp,
    }));
  } else if (type === 'initial_summary') {
    payload.total_saved = Number(event?.totalSaved || 0);
  } else if (type === 'source_auto_paused') {
    payload.error = event?.error || source?.last_error || null;
    payload.consecutive_errors = Number(event?.consecutiveErrors || source?.consecutive_errors || 3);
  } else if (type === 'webhook_test') {
    payload.message = 'Kiểm tra kết nối Webhook từ Cake Statement Monitor thành công.';
  }
  return payload;
}

export async function sendWebhookNotification(source, event, masterSecret = null, opts = {}) {
  const rawUrl = source?.webhook_url;
  if (!rawUrl) return { skipped: true };
  const internalBindings = Array.isArray(opts?.internalBindings)
    ? opts.internalBindings
    : (opts?.env?.DB ? await getInternalWebhookBindings(opts.env.DB, opts.env) : []);
  const targetUrl = normalizeWebhookUrl(rawUrl, { allowedInternalHosts: internalBindings });
  if (!targetUrl) return { skipped: true };
  const bindingName = findInternalWebhookBinding(targetUrl, internalBindings);
  if (bindingName) {
    const svc = opts?.env?.[bindingName];
    if (!svc || typeof svc.fetch !== 'function') {
      throw new Error(`Service Binding "${bindingName}" chưa được gắn trong Cloudflare Workers (wrangler.jsonc / Bindings).`);
    }
  }

  let parsedCustomHeaders = Array.isArray(opts?.parsedHeaders) ? opts.parsedHeaders : null;
  if (!parsedCustomHeaders) {
    let rawHeaders = source?.webhook_headers;
    if (isEncryptedSecret(rawHeaders) && masterSecret) {
      rawHeaders = await decryptSecret(rawHeaders, masterSecret);
    }
    parsedCustomHeaders = parseWebhookHeaders(rawHeaders);
  }

  const payloadObj = buildWebhookPayload(source, event);
  const body = JSON.stringify(payloadObj);
  const txHashForEvent = event?.transaction?.txHash || event?.tx?.tx_hash || '';
  const eventId = String(
    event?.eventId ||
    (txHashForEvent ? `tx:${source?.id || 0}:${txHashForEvent}` : '') ||
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `evt:${Date.now()}`)
  );
  const timestampSec = String(Math.floor(Date.now() / 1000));

  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': 'Cake-Statement-Monitor-Webhook/1.0',
    'X-Cake-Event-Id': eventId,
    'X-Cake-Timestamp': timestampSec,
  };
  if (masterSecret) {
    try {
      const key = opts?.hmacKey || await importSharedHmacKey(String(masterSecret));
      const sigBuf = await crypto.subtle.sign('HMAC', key, botTextEncoder.encode(`${timestampSec}.${eventId}.${body}`));
      const sigBytes = new Uint8Array(sigBuf);
      let sigHex = '';
      for (let i = 0; i < sigBytes.length; i++) {
        sigHex += sigBytes[i].toString(16).padStart(2, '0');
      }
      headers['X-Cake-Signature'] = `v1=${sigHex}`;
    } catch {}
  }
  for (const h of parsedCustomHeaders) {
    const kLower = String(h.key || '').trim().toLowerCase();
    if (!kLower || RESERVED_WEBHOOK_HEADERS.has(kLower) || kLower.startsWith('x-cake-') || kLower.startsWith('x-amz-')) continue;
    headers[h.key] = h.value;
  }
  const startedAt = Date.now();
  let lastResult = null;
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const reqInit = {
        method: 'POST',
        headers,
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(12000),
      };
      const res = bindingName
        ? await opts.env[bindingName].fetch(new Request(targetUrl, reqInit))
        : await fetch(targetUrl, reqInit);
      if (res.status >= 300 && res.status < 400) {
        try { await res.body?.cancel?.(); } catch {}
        return {
          ok: false,
          status: res.status,
          responsePreview: `Đã chặn HTTP redirect (${res.status}) để chống SSRF`,
          durationMs: Date.now() - startedAt,
        };
      }
      let previewText = '';
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks = [];
        let got = 0;
        try {
          while (got < 4096) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            got += value.byteLength;
          }
        } finally {
          try { await reader.cancel(); } catch {}
          try { reader.releaseLock(); } catch {}
        }
        const merged = new Uint8Array(Math.min(got, 4096));
        let off = 0;
        for (const c of chunks) {
          const take = Math.min(c.byteLength, merged.byteLength - off);
          if (take <= 0) break;
          merged.set(c.subarray(0, take), off);
          off += take;
        }
        previewText = botTextDecoder.decode(merged).slice(0, 200);
      } else {
        previewText = (await res.text().catch(() => '')).slice(0, 200);
      }
      lastResult = {
        ok: res.ok,
        status: res.status,
        responsePreview: previewText,
        durationMs: Date.now() - startedAt,
      };
      if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429)) {
        return lastResult;
      }
    } catch (err) {
      lastError = err;
    }
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 700));
    }
  }
  if (lastResult) return lastResult;
  throw lastError || new Error('Webhook request failed');
}

function formatVnClockNow() {
  const vn = new Date(Date.now() + 7 * 3600 * 1000);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${p2(vn.getUTCHours())}:${p2(vn.getUTCMinutes())}:${p2(vn.getUTCSeconds())} ${p2(vn.getUTCDate())}/${p2(vn.getUTCMonth() + 1)}`;
}

async function dispatchWebhookForEvent(env, source, event) {
  if (!source?.webhook_url) return null;
  const master = await resolveMasterSecret(env);
  const dispatchStart = Date.now();
  try {
    const [internalBindings, hmacKey] = await Promise.all([
      env?.DB ? getInternalWebhookBindings(env.DB, env) : Promise.resolve([]),
      master ? importSharedHmacKey(String(master)).catch(() => null) : Promise.resolve(null),
    ]);
    let rawHeaders = source?.webhook_headers;
    if (isEncryptedSecret(rawHeaders) && master) {
      rawHeaders = await decryptSecret(rawHeaders, master);
    }
    const parsedHeaders = parseWebhookHeaders(rawHeaders);
    const sendOpts = { env, internalBindings, parsedHeaders, hmacKey };

    let lastRes = null;
    const logEntries = [];
    if (event.type === 'batch_summary' && Array.isArray(event.transactions) && event.transactions.length > 0) {
      // Send individual new_transaction events so webhook receivers handling single transactions never miss a batch
      for (const tx of event.transactions.slice(0, 15)) {
        lastRes = await sendWebhookNotification(
          source,
          { type: 'new_transaction', source, groupInfo: event.groupInfo, transaction: tx },
          master,
          sendOpts
        );
        if (env?.DB && source?.id && lastRes && !lastRes.skipped) {
          logEntries.push({
            sourceId: source.id,
            ok: Boolean(lastRes.ok),
            statusCode: lastRes.status,
            durationMs: lastRes.durationMs,
            eventType: 'new_transaction',
            trigger: 'auto',
            url: source.webhook_url,
            responsePreview: lastRes.responsePreview,
            txCount: lastRes.ok ? 1 : 0,
          });
        }
      }
    } else {
      lastRes = await sendWebhookNotification(source, event, master, sendOpts);
      if (env?.DB && source?.id && lastRes && !lastRes.skipped) {
        logEntries.push({
          sourceId: source.id,
          ok: Boolean(lastRes.ok),
          statusCode: lastRes.status,
          durationMs: lastRes.durationMs,
          eventType: event?.type || '',
          trigger: 'auto',
          url: source.webhook_url,
          responsePreview: lastRes.responsePreview,
          txCount: lastRes.ok && event?.type === 'new_transaction' ? 1 : 0,
        });
      }
    }
    if (env?.DB && source?.id && lastRes && !lastRes.skipped) {
      const stamp = formatVnClockNow();
      const previewClean = String(lastRes.responsePreview || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80);
      const statusText = lastRes.ok
        ? `[Tự động] OK (HTTP ${lastRes.status}) · ${stamp}`
        : `[Tự động] Lỗi HTTP ${lastRes.status}${previewClean ? ' (' + previewClean + ')' : ''} · ${stamp}`;
      if (logEntries.length > 1 && typeof env.DB.batch === 'function') {
        const safeUrl = String(source.webhook_url).split('?')[0].slice(0, 120);
        const logStmt = env.DB.prepare(
          `INSERT INTO scan_logs (source_id, log_type, status, new_tx_count, duration_ms, error_message, scanned_at)
           VALUES (?, 'webhook', ?, ?, ?, ?, unixepoch())`
        );
        const stmts = logEntries.map((entry) => {
          const evPart = entry.eventType ? ` · ${entry.eventType}` : '';
          const pClean = String(entry.responsePreview || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
          const parts = [`[Tự động${evPart}]`];
          if (entry.statusCode != null) parts.push(`HTTP ${entry.statusCode}`);
          else parts.push(entry.ok ? 'OK' : 'Lỗi');
          if (safeUrl) parts.push(`→ ${safeUrl}`);
          if (!entry.ok && pClean) parts.push(`(${pClean})`);
          const detail = parts.join(' ').slice(0, 400);
          return logStmt.bind(
            Number(entry.sourceId),
            entry.ok ? 'success' : 'error',
            Number(entry.txCount || 0),
            entry.durationMs != null ? Math.max(0, Math.trunc(Number(entry.durationMs))) : null,
            detail
          );
        });
        stmts.push(
          env.DB.prepare(`UPDATE cake_sources SET last_webhook_status = ?, updated_at = unixepoch() WHERE id = ?`)
            .bind(statusText, Number(source.id))
        );
        await env.DB.batch(stmts).catch(() => {});
      } else {
        for (const entry of logEntries) {
          await insertWebhookLog(env.DB, entry).catch(() => {});
        }
        await updateSourceWebhookStatus(env.DB, source.id, statusText).catch(() => {});
      }
    }
    return lastRes;
  } catch (err) {
    const errMsg = err?.message || String(err);
    console.error(`Webhook notify error for source #${source?.id}:`, errMsg);
    if (env?.DB && source?.id) {
      await updateSourceWebhookStatus(env.DB, source.id, `Lỗi: ${errMsg.slice(0, 80)} · ${formatVnClockNow()}`).catch(() => {});
      await insertWebhookLog(env.DB, {
        sourceId: source.id,
        ok: false,
        durationMs: Date.now() - dispatchStart,
        eventType: event?.type || '',
        trigger: 'auto',
        url: source.webhook_url,
        errorMessage: errMsg,
      }).catch(() => {});
    }
    return { ok: false, error: errMsg };
  }
}

export async function sendNotifyEvent(env, event) {
  const { type, source, groupInfo } = event;
  const webhookPromise = source?.webhook_url
    ? dispatchWebhookForEvent(env, source, event)
    : Promise.resolve(null);

  if (type === 'source_auto_paused') {
    const rawTargets = parseNotifyChatIds(source?.notify_chat_ids, source?.chat_id);
    if (source?.chat_id && String(source.chat_id) !== 'admin' && !rawTargets.includes(String(source.chat_id))) {
      rawTargets.unshift(String(source.chat_id));
    }
    const targets = rawTargets.filter((id) => id && String(id) !== 'admin');
    if (targets.length) {
      const name = escapeHtml(source?.alias_name || `Quỹ #${source?.id}`);
      const errText = escapeHtml(event?.error || source?.last_error || 'Không rõ lỗi');
      const count = Number(event?.consecutiveErrors || source?.consecutive_errors || 3);
      const srcRef = getSourceRef(source);
      const msg = [
        `⚠️ <b>Quỹ ${getSourceTag(source)} (${name}) đã tự động dừng quét!</b>`,
        `❌ Quét sao kê bị lỗi <b>${count} lần liên tiếp</b>.`,
        `• <b>Lỗi gần nhất:</b> <code>${errText}</code>`,
        `• <b>Nguyên nhân thường gặp:</b> Link sao kê Cake đã bị đổi, hết hạn hoặc không truy cập được.`,
        ``,
        `👉 Vui lòng cập nhật lại link sao kê mới để tiếp tục theo dõi:`,
        `• Trên Telegram: gõ <code>/link ${srcRef} &lt;link_sao_ke_mới&gt;</code> hoặc bấm nút bên dưới.`,
        `• Trên Web: vào <b>Cấu hình Quỹ → Sửa</b> để cập nhật Link sao kê Cake.`,
      ].join('\n');
      for (const chatId of targets) {
        if (env?.DB && (await isBotUserBlocked(env.DB, String(chatId)))) continue;
        await sendMessage(env, chatId, msg, {
          reply_markup: {
            inline_keyboard: [
              [
                { text: '🔗 Đổi link sao kê mới', callback_data: `cfg:edit_url:${srcRef}` },
                { text: '⚙️ Quản lý quỹ', callback_data: `cfg:card:${srcRef}` },
              ],
            ],
          },
        }).catch(() => {});
      }
    }
    await webhookPromise;
    return;
  }

  const targets = parseNotifyChatIds(source?.notify_chat_ids, source?.chat_id)
    .filter((id) => id && String(id) !== 'admin');
  if (!targets.length) {
    await webhookPromise;
    return;
  }

  let preRenderedInitial = null;
  let preRenderedBatch = null;
  let preRenderedTx = null;
  if (type === 'initial_summary') {
    const name = escapeHtml(source.alias_name || groupInfo?.group_name || 'Quỹ Cake');
    const bal = formatVND(groupInfo?.balance ?? source.balance ?? 0);
    preRenderedInitial = `✅ <b>Đã đồng bộ lần đầu quỹ ${name}</b>\n📦 Đã lưu <b>${event.totalSaved}</b> giao dịch lịch sử.\n💰 Số dư hiện tại: <code>${escapeHtml(bal)}</code>`;
  } else if (type === 'batch_summary') {
    const name = escapeHtml(source.alias_name || groupInfo?.group_name || 'Quỹ Cake');
    const lines = [`🏦 <b>${name}: ${event.transactions.length} giao dịch mới</b>`, ''];
    for (const tx of event.transactions.slice(0, 10)) {
      const sign = tx.txType === 'income' ? '🟢 +' : '🔴 -';
      lines.push(`${sign}<b>${escapeHtml(formatVND(tx.amount))}</b> — ${escapeHtml(tx.description || tx.title)} (${escapeHtml(tx.txTimeStr)})`);
    }
    if (event.transactions.length > 10) {
      lines.push(`... và ${event.transactions.length - 10} giao dịch khác.`);
    }
    if (groupInfo?.balance !== undefined) {
      lines.push(`\n💰 <b>Số dư hiện tại:</b> <code>${escapeHtml(formatVND(groupInfo.balance))}</code>`);
    }
    preRenderedBatch = lines.join('\n');
  } else if (type === 'new_transaction') {
    let enrichedTx = event.transaction;
    const existingId = Number(enrichedTx?.id || 0);
    const txHash = enrichedTx?.txHash || enrichedTx?.tx_hash;
    if ((!Number.isInteger(existingId) || existingId <= 0) && env?.DB && source?.id && txHash) {
      try {
        const row = await env.DB
          .prepare('SELECT id, note FROM transactions WHERE source_id = ? AND tx_hash = ? LIMIT 1')
          .bind(Number(source.id), String(txHash))
          .first();
        if (row?.id) {
          enrichedTx = { ...enrichedTx, id: row.id, note: enrichedTx?.note ?? row.note };
        }
      } catch {}
    }
    preRenderedTx = formatTransactionAlertMessage(source, enrichedTx, groupInfo);
  }

  for (const chatId of targets) {
    try {
      if (env?.DB && (await isBotUserBlocked(env.DB, String(chatId)))) continue;

      if (preRenderedInitial !== null) {
        await sendMessage(env, chatId, preRenderedInitial);
        continue;
      }

      if (preRenderedBatch !== null) {
        await sendMessage(env, chatId, preRenderedBatch);
        continue;
      }

      if (preRenderedTx !== null) {
        await sendMessage(env, chatId, preRenderedTx.text, {
          reply_markup: preRenderedTx.reply_markup,
        });
      }
    } catch (teleErr) {
      console.error(`Telegram notify error for chat ${chatId}:`, teleErr?.message || teleErr);
    }
  }
  await webhookPromise;
}

function parseCommand(text, configuredBotUsername) {
  if (!text || typeof text !== 'string') return null;
  const trimmed = text.trim();
  const match = trimmed.match(/^\/([a-zA-Z0-9_]+)(?:@([a-zA-Z0-9_]+))?(?:\s+([\s\S]*))?$/);
  if (!match) return null;

  const [, rawCommand, targetBot, rawArgs] = match;
  if (targetBot && configuredBotUsername) {
    const expected = configuredBotUsername.replace(/^@/, '').toLowerCase();
    if (targetBot.toLowerCase() !== expected) return null;
  }

  return { command: rawCommand.toLowerCase(), args: (rawArgs || '').trim() };
}

function getChatTitle(chat) {
  if (chat?.title) return chat.title;
  const fullName = [chat?.first_name, chat?.last_name].filter(Boolean).join(' ').trim();
  return fullName || chat?.username || `Chat ${chat?.id}`;
}

function getSourceRef(src) {
  if (!src) return '';
  return src.code ? String(src.code) : String(src.id);
}

function getSourceTag(src) {
  if (!src) return '';
  return `#${src.code || src.job_no || src.id}`;
}

function getSourceButtonText(src) {
  const name = src?.alias_name || src?.encoded_id || 'Quỹ Cake';
  if (src?.code) return `🏦 ${name} (${src.code})`;
  return `🏦 #${src?.job_no || src?.id} ${name}`;
}

function isNumericRef(ref) {
  return /^\d+$/.test(String(ref ?? '').trim().replace(/^#/, ''));
}

function buildLookupOpts(ref, forceById = false) {
  const clean = String(ref ?? '').trim().replace(/^#/, '');
  if (!clean) return undefined;
  return (forceById && isNumericRef(clean)) ? { byId: true } : undefined;
}

function formatSourceCard(src, maxErrors = 3) {
  const statusIcon = src.is_active ? '▶️ Đang quét' : '⏸ Tạm dừng';
  const notifyEnabled = Number(src.notify_enabled ?? 1) !== 0;
  const intervalMin = Math.max(1, Number(src.scan_interval_minutes || 5));
  const notifyMap = { all: 'Tất cả (Thu & Chi)', income: 'Chỉ Thu', expense: 'Chỉ Chi' };
  const notifyLabel = notifyMap[src.notify_type] || 'Tất cả';
  const historyLabel = Number(src.backfill_done) === 1 ? '✅ Đã đủ' : '⏳ Còn cũ hơn';

  const ref = getSourceRef(src);
  const text = [
    `🏦 <b>${getSourceTag(src)} — ${escapeHtml(src.alias_name || src.encoded_id)}</b>`,
    `• Trạng thái quét: ${statusIcon} | Tần suất: <b>Mỗi ${formatIntervalLabel(intervalMin)}</b>`,
    `• Báo tin GD mới: <b>${notifyEnabled ? '🔔 Đang bật' : '🔕 Đang tắt'}</b>`,
    `• Số dư: <code>${escapeHtml(formatVND(src.balance ?? 0))}</code>`,
    `• Lọc thông báo: <b>${notifyLabel}</b> | Ngưỡng ≥ <code>${escapeHtml(formatVND(src.min_amount ?? 0))}</code>`,
    `• Lịch sử: ${historyLabel} (${src.tx_count ?? 0} GD)`,
    ...(Number(src.consecutive_errors || 0) > 0 || src.last_error
      ? [`• ⚠️ Lỗi gần nhất (${Number(src.consecutive_errors || 0)}/${Math.max(1, Number(src.max_consecutive_scan_errors || maxErrors || 3))}): <code>${escapeHtml(src.last_error || 'Lỗi quét')}</code>`]
      : []),
  ].join('\n');

  const shortType = src.notify_type === 'income' ? 'Chỉ Thu' : src.notify_type === 'expense' ? 'Chỉ Chi' : 'Tất cả';
  const keyboard = [
    [
      { text: src.is_active ? '⏸ Tạm dừng quét' : '▶️ Bật quét', callback_data: `cfg:toggle:${ref}` },
      { text: notifyEnabled ? '🔔 Báo tin: Bật' : '🔕 Báo tin: Tắt', callback_data: `cfg:notify:${ref}` },
    ],
    [
      { text: `⏱ Tần suất: ${formatIntervalLabel(intervalMin)}`, callback_data: `cfg:interval_menu:${ref}` },
      { text: `🔄 Lọc: ${shortType} (≥${formatVND(src.min_amount ?? 0)})`, callback_data: `cfg:loc_menu:${ref}` },
    ],
    [
      { text: '🔍 Quét quỹ này', callback_data: `cfg:scan:${ref}` },
      { text: '📥 Tải thêm lịch sử', callback_data: `cfg:backfill:${ref}` },
    ],
    [
      { text: '📊 Xuất CSV quỹ này', callback_data: `cmd:xuat_fund:${ref}:card` },
      { text: '🔗 Chia sẻ quỹ này', callback_data: `cmd:share_new:${ref}:card` },
    ],
    [
      { text: '🔗 Đổi link URL', callback_data: `cfg:edit_url:${ref}` },
      { text: '🗑 Xóa quỹ', callback_data: `cfg:del_confirm:${ref}` },
    ],
  ];

  return { text, reply_markup: { inline_keyboard: keyboard } };
}

function formatIntervalMenu(src, minInterval = 1) {
  const ref = getSourceRef(src);
  const cur = Math.max(1, Number(src.scan_interval_minutes || minInterval || 10));
  const minVal = Math.max(1, Number(minInterval || 1));
  const opts = [1, 5, 10, 15, 30, 60, 120].filter((m) => m >= minVal);
  if (!opts.includes(minVal)) opts.unshift(minVal);
  const btns = opts.map((m) => ({
    text: `${cur === m ? '✅ ' : ''}${formatIntervalLabel(m)}`,
    callback_data: `cfg:interval:${ref}:${m}`,
  }));
  const rows = [];
  for (let i = 0; i < btns.length; i += 3) rows.push(btns.slice(i, i + 3));
  rows.push([{ text: '⬅️ Quay lại thẻ quỹ', callback_data: `cfg:card:${ref}` }]);
  const limitNote = minVal > 1 ? `\n⚠️ Giới hạn tài khoản: tối thiểu <b>${minVal} phút</b>.` : '';
  return {
    text: `⏱ <b>Chọn tần suất quét cho ${getSourceTag(src)} — ${escapeHtml(src.alias_name || src.encoded_id)}</b>\nHiện tại: <b>Mỗi ${formatIntervalLabel(cur)}</b>${limitNote}`,
    reply_markup: { inline_keyboard: rows },
  };
}

function formatFilterMenu(src) {
  const ref = getSourceRef(src);
  const curType = src.notify_type || 'all';
  const curMin = Number(src.min_amount || 0);
  const typeBtns = [
    { val: 'all', label: 'Tất cả' },
    { val: 'income', label: 'Chỉ Thu' },
    { val: 'expense', label: 'Chỉ Chi' },
  ].map((t) => ({
    text: `${curType === t.val ? '✅ ' : ''}${t.label}`,
    callback_data: `cfg:type:${ref}:${t.val}`,
  }));
  const minOpts = [
    { val: 0, label: '0 đ' },
    { val: 50000, label: '50k' },
    { val: 100000, label: '100k' },
    { val: 500000, label: '500k' },
    { val: 1000000, label: '1 triệu' },
    { val: 5000000, label: '5 triệu' },
  ].map((m) => ({
    text: `${curMin === m.val ? '✅ ' : ''}${m.label}`,
    callback_data: `cfg:min:${ref}:${m.val}`,
  }));
  return {
    text: `🔄 <b>Lọc thông báo cho ${getSourceTag(src)} — ${escapeHtml(src.alias_name || src.encoded_id)}</b>
Chọn loại giao dịch và ngưỡng tối thiểu:`,
    reply_markup: {
      inline_keyboard: [
        typeBtns,
        minOpts.slice(0, 3),
        minOpts.slice(3, 6),
        [{ text: '⬅️ Quay lại thẻ quỹ', callback_data: `cfg:card:${ref}` }],
      ],
    },
  };
}

async function handleListConfig(env, chatId, deps) {
  const sources = await deps.getSourcesStatus(env, String(chatId));
  if (!sources || sources.length === 0) {
    await sendMessage(env, chatId, '📭 Chưa có quỹ nào. Dùng <code>/add &lt;url_cake&gt;</code> để thêm quỹ ngay trên Telegram.');
    return;
  }

  for (const src of sources) {
    const card = formatSourceCard(src);
    await sendMessage(env, chatId, card.text, { reply_markup: card.reply_markup });
  }
}

function buildReplyKeyboardFromMenu(menuConfig) {
  const enabledButtons = (menuConfig?.quick_menu || []).filter((item) => item.enabled);
  const keyboard = [];
  for (let i = 0; i < enabledButtons.length; i += 2) {
    const row = [{ text: enabledButtons[i].label }];
    if (enabledButtons[i + 1]) {
      row.push({ text: enabledButtons[i + 1].label });
    }
    keyboard.push(row);
  }
  return {
    keyboard,
    resize_keyboard: true,
    is_persistent: true,
  };
}

function buildInlineKeyboardFromMenu(menuConfig) {
  const enabledButtons = (menuConfig?.quick_menu || []).filter((item) => item.enabled);
  const inlineKeyboard = [];
  for (let i = 0; i < enabledButtons.length; i += 2) {
    const row = [{ text: enabledButtons[i].label, callback_data: enabledButtons[i].callback_data }];
    if (enabledButtons[i + 1]) {
      row.push({ text: enabledButtons[i + 1].label, callback_data: enabledButtons[i + 1].callback_data });
    }
    inlineKeyboard.push(row);
  }
  return { inline_keyboard: inlineKeyboard };
}

async function handleMenu(env, chatId, deps = {}, fromUserId = null, editMessageId = null) {
  const menuConfig = typeof deps.getTelegramMenuConfig === 'function'
    ? await deps.getTelegramMenuConfig(env)
    : normalizeMenuConfig(null);

  const idLine = fromUserId ? `\n🆔 Telegram User ID của bạn: <code>${escapeHtml(String(fromUserId))}</code>` : '';
  const text = [
    `👋 <b>${escapeHtml(typeof deps.getAppName === 'function' ? await deps.getAppName(env) : 'CAKE • Quản lý quỹ chung')} — Quick Menu</b>`,
    `Bàn phím Quick Menu đã được bật bên dưới ô nhập chat. Bấm nút để dùng nhanh hoặc gõ /help để xem hướng dẫn lệnh.${idLine}`,
  ].join('\n');

  if (editMessageId) {
    await editMessageText(env, chatId, editMessageId, text, {
      reply_markup: buildInlineKeyboardFromMenu(menuConfig),
    });
  } else {
    await sendMessage(env, chatId, text, {
      reply_markup: buildReplyKeyboardFromMenu(menuConfig),
    });
  }
}

async function handleHelpCommand(env, chatId, isAdmin = false, appName = 'CAKE • Quản lý quỹ chung') {
  const lines = [
    `📖 <b>HƯỚNG DẪN SỬ DỤNG ${escapeHtml(String(appName || 'CAKE • Quản lý quỹ chung').toUpperCase())}</b>`,
    ``,
    `<b>1️⃣ Quản lý quỹ Cake:</b>`,
    `• <code>/add &lt;link_sao_ke&gt;</code> — Thêm quỹ Cake mới`,
    `• <code>/list</code> — Mở bảng chọn cấu hình trực tiếp từng quỹ`,
    `• <code>/ten &lt;id&gt; &lt;tên mới&gt;</code> — Đổi tên quỹ (VD: <code>/ten 1 Quỹ Ăn Trưa</code>)`,
    `• <code>/link &lt;id&gt; &lt;link_mới&gt;</code> — Cập nhật lại link sao kê Cake mới cho quỹ`,
    `• <code>/backfill &lt;id&gt;</code> — Tải thêm lịch sử giao dịch cũ`,
    `• <code>/xoa &lt;id&gt;</code> — Xóa quỹ khỏi theo dõi`,
    ``,
    `<b>2️⃣ Lọc thông báo &amp; Tần suất quét:</b>`,
    `• <code>/loc &lt;id&gt; &lt;all|thu|chi&gt; [ngưỡng]</code> — Lọc loại &amp; số tiền tối thiểu (VD: <code>/loc 1 thu 50000</code>)`,
    `• <code>/tansuat &lt;id&gt; &lt;phút&gt;</code> — Đặt chu kỳ quét (mặc định ≥10 phút, Admin không giới hạn)`,
    `• <code>/baotin &lt;id&gt; &lt;on|off&gt;</code> — Bật/tắt gửi tin giao dịch mới`,
    `• <code>/pause</code> | <code>/resume</code> — Tạm dừng hoặc bật lại toàn bộ quỹ`,
    ``,
    `<b>3️⃣ Báo cáo, Biểu đồ &amp; Tra cứu:</b>`,
    `• <code>/status</code> — Xem số dư, tổng thu/chi &amp; giới hạn tài khoản`,
    `• <code>/scan</code> — Quét giao dịch mới ngay`,
    `• <code>/homnay</code> | <code>/tuan</code> | <code>/thang</code> | <code>/nam</code> <code>[id_quy]</code> — Báo cáo thu chi theo kỳ (tất cả hoặc 1 quỹ)`,
    `• <code>/bieudo [tuan|thang|nam|tatca] [id_quy]</code> — Vẽ ảnh PNG biểu đồ Thu/Chi`,
    `• <code>/xuat [homnay|thang|nam|tatca] [id_quy]</code> — Xuất CSV (tất cả hoặc theo từng quỹ)`,
    `• <code>/import</code> — Gửi tệp <code>.csv</code> đính kèm (tối đa 2MB) để nhập giao dịch cũ`,
    `• <code>/share [id_quy|all] [1h|1d|7d|30d|1y]</code> — Tạo &amp; quản lý link chia sẻ`,
    `• <code>/tim &lt;từ khóa&gt;</code> — Tìm giao dịch (VD: <code>/tim NGUYEN VAN A</code>)`,
    ``,
    `<b>4️⃣ Hệ thống:</b>`,
    `• <code>/menu</code> — Bật Quick Menu bên dưới ô nhập chat (<code>/hide</code> để ẩn)`,
    `• <code>/empty</code> — Bỏ trống (xóa trắng) giá trị khi đang nhập liệu`,
    `• <code>/cancel</code> — Hủy bỏ thao tác đang chờ &amp; quay lại menu`,
    `• <code>/config</code> — Lấy link đăng nhập Web Dashboard (tự hết hạn sau 5 phút không dùng)`,
  ];
  if (isAdmin) {
    lines.push(
      ``,
      `<b>👑 Quản trị viên (Admin):</b>`,
      `• <code>/users</code> — Xem danh sách user &amp; bấm nâng cấp giới hạn`,
      `• <code>/nangcap &lt;chat_id&gt; &lt;số_quỹ|unlimited|default&gt; [min_phút]</code> — Cài giới hạn cho user`
    );
  }
  await sendMessage(env, chatId, lines.join('\n'), {
    reply_markup: {
      inline_keyboard: [[{ text: '🏠 Mở Quick Menu', callback_data: 'cmd:menu' }]],
    },
  });
}

const GROUP_ADMIN_CACHE_LIMIT = 256;
const GROUP_ADMIN_CACHE_TTL_MS = 60_000;
const groupAdminCacheByDb = new WeakMap();
const fallbackGroupAdminCache = new Map();

function getGroupAdminCache(env) {
  const db = env?.DB;
  if (db && typeof db === 'object') {
    let cache = groupAdminCacheByDb.get(db);
    if (!cache) {
      cache = new Map();
      groupAdminCacheByDb.set(db, cache);
    }
    return cache;
  }
  return fallbackGroupAdminCache;
}

export async function isTelegramGroupAdmin(env, chatId, userId) {
  if (!chatId || !userId) return false;
  const botToken = await getTelegramBotToken(env);
  if (!botToken) return false;
  const cache = getGroupAdminCache(env);
  const cacheKey = `${botToken}:${chatId}:${userId}`;
  const now = Date.now();
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }
  try {
    const res = await fetch(
      `${TELEGRAM_API_BASE}/bot${botToken}/getChatMember?chat_id=${encodeURIComponent(String(chatId))}&user_id=${encodeURIComponent(String(userId))}`
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok || !data?.result) return false;
    if (data.result.user?.is_bot) return false;
    const status = String(data.result.status || '').toLowerCase();
    const isAdmin = status === 'creator' || status === 'administrator';
    if (cache.size >= GROUP_ADMIN_CACHE_LIMIT) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(cacheKey, { value: isAdmin, expiresAt: now + GROUP_ADMIN_CACHE_TTL_MS });
    return isAdmin;
  } catch {
    return false;
  }
}

export async function canEditGroupChat(env, chat, fromUser, deps = {}) {
  const chatId = chat?.id;
  const chatType = chat?.type || (String(chatId || '').startsWith('-') ? 'group' : 'private');
  const isGroup = String(chatId || '').startsWith('-') || chatType === 'group' || chatType === 'supergroup' || chatType === 'channel';
  if (!isGroup) return { allowed: true, policyEnabled: false, isGroup: false };

  const rawPolicy = env?.DB ? await getSetting(env.DB, 'group_admin_only_edit') : null;
  const policyEnabled = rawPolicy !== '0';
  if (!policyEnabled) return { allowed: true, policyEnabled: false, isGroup: true };

  const fromId = fromUser?.id ? String(fromUser.id) : '';
  if (!fromId) return { allowed: false, policyEnabled: true, isGroup: true, reason: 'unknown' };

  const isTeleAdmin = typeof deps.isTelegramAdmin === 'function'
    ? await deps.isTelegramAdmin(env, fromId)
    : false;
  if (isTeleAdmin) return { allowed: true, policyEnabled: true, isGroup: true, reason: 'tele_admin' };

  const isGrpAdmin = await isTelegramGroupAdmin(env, chatId, fromId);
  if (isGrpAdmin) return { allowed: true, policyEnabled: true, isGroup: true, reason: 'group_admin' };

  return { allowed: false, policyEnabled: true, isGroup: true, reason: 'member' };
}

async function handleConfig(request, env, chat, fromUser = null, deps = {}) {
  const chatId = chat.id;
  const chatType = chat.type || 'private';
  const chatTitle = getChatTitle(chat);
  const baseUrl = typeof deps.getEffectiveOrigin === 'function' ? await deps.getEffectiveOrigin(env, request.url) : new URL(request.url).origin;
  const fromId = fromUser?.id ? String(fromUser.id) : String(chatId);
  const isTeleAdmin = typeof deps.isTelegramAdmin === 'function'
    ? await deps.isTelegramAdmin(env, fromId)
    : false;
  const isGroupChat = chatType === 'group' || chatType === 'supergroup' || String(chatId).startsWith('-');
  const groupPerm = isGroupChat && !isTeleAdmin
    ? await canEditGroupChat(env, chat, fromUser, deps)
    : { allowed: true, policyEnabled: false, isGroup: isGroupChat };

  const isGroupReadOnly = isGroupChat && !isTeleAdmin && groupPerm.policyEnabled && !groupPerm.allowed;
  const isGroupAdminEdit = isGroupChat && !isTeleAdmin && groupPerm.policyEnabled && groupPerm.allowed;

  const jti = crypto.randomUUID();
  const expiresAt = Math.floor(Date.now() / 1000) + DEFAULT_MAGIC_LINK_TTL;
  const role = isTeleAdmin ? 'admin' : (isGroupReadOnly ? 'viewer' : 'chat');
  const authMethod = isTeleAdmin ? 'tele_admin' : (isGroupReadOnly ? 'group_member' : (isGroupAdminEdit ? 'group_admin' : 'chat'));

  if (typeof deps.registerSession === 'function') {
    await deps.registerSession(env, {
      jti,
      role,
      chatId: isTeleAdmin ? fromId : String(chatId),
      authMethod,
      expiresAt,
    });
  }

  const magicLink = await createMagicLink(
    baseUrl,
    {
      role,
      chat_id: isTeleAdmin ? 'admin' : String(chatId),
      chat_type: isTeleAdmin ? 'admin' : chatType,
      chat_title: isTeleAdmin ? `${chatTitle} (Tele Admin)` : (isGroupReadOnly ? `${chatTitle} (Chỉ xem)` : chatTitle),
      auth_method: authMethod,
      jti,
    },
    (typeof deps.getAuthSecret === 'function' ? await deps.getAuthSecret(env) : env.AUTH_SECRET),
    DEFAULT_MAGIC_LINK_TTL
  );

  const sendTokenToGroup = env?.DB ? (await getSetting(env.DB, 'group_send_token_to_group')) === '1' : false;

  // Bảo mật: mặc định gửi link có quyền sửa qua DM riêng cho Owner/Admin; chỉ gửi vào nhóm nếu Admin bật group_send_token_to_group
  if (!sendTokenToGroup && (isGroupAdminEdit || (isGroupChat && isTeleAdmin)) && fromUser?.id && String(fromUser.id) !== String(chatId)) {
    const dmBadge = isTeleAdmin ? '\n👑 <b>Quyền Quản trị viên hệ thống (Tele Admin)</b>' : '\n🛡️ <b>Quyền Chủ nhóm / Quản trị viên nhóm (Được chỉnh sửa)</b>';
    const dmText = [
      `⚙️ <b>Web Dashboard cho nhóm ${escapeHtml(chatTitle)}</b>${dmBadge}`,
      `🔗 <a href="${escapeHtml(magicLink)}">Mở trang quản lý quỹ</a> (tự hết hạn sau 5 phút không dùng hoặc khi đăng xuất)`,
      `🔒 <i>Link được gửi riêng cho bạn để thành viên khác trong nhóm không dùng chung token chỉnh sửa.</i>`,
    ].join('\n');
    try {
      await sendMessage(env, fromId, dmText);
      await sendMessage(env, chatId, `🔐 Đã gửi link quản trị (có quyền chỉnh sửa) vào <b>tin nhắn riêng</b> của bạn để bảo mật token.`);
      return;
    } catch {
      await sendMessage(
        env,
        chatId,
        `🔐 <b>Chế độ bảo mật nhóm đang bật:</b> Để nhận link có quyền chỉnh sửa riêng tư, vui lòng mở chat riêng với bot và bấm <b>Start (/start)</b> trước, sau đó gõ lại <code>/config</code> tại đây.`
      );
      return;
    }
  }

  if (isGroupReadOnly) {
    const roText = [
      `👀 <b>Web Dashboard nhóm ${escapeHtml(chatTitle)} (Chế độ Chỉ xem)</b>`,
      `🔗 <a href="${escapeHtml(magicLink)}">Mở trang xem báo cáo &amp; giao dịch</a>`,
      `🔒 <i>Hệ thống đang bật chế độ chỉ Chủ nhóm (Owner) hoặc Quản trị viên nhóm mới có quyền chỉnh sửa cấu hình quỹ.</i>`,
    ].join('\n');
    await sendMessage(env, chatId, roText);
    return;
  }

  const isGroup = !isTeleAdmin && (chatType === 'group' || chatType === 'supergroup');
  const groupNotice = isGroup
    ? '\n\n⚠️ <i>Lưu ý: Link này dùng chung để cấu hình và xem báo cáo cho cả nhóm.</i>'
    : '';
  const adminBadge = isTeleAdmin ? '\n👑 <b>Quyền Quản trị viên (Admin)</b>' : '';

  const text = [
    `⚙️ <b>Giao diện Web Dashboard &amp; Cấu hình</b>${adminBadge}`,
    `🔗 <a href="${escapeHtml(magicLink)}">Mở trang quản lý quỹ</a> (tự hết hạn sau 5 phút không dùng hoặc khi đăng xuất)`,
    `💡 Hoặc gõ /list để cấu hình trực tiếp ngay trên Telegram.${groupNotice}`,
  ].join('\n');

  await sendMessage(env, chatId, text);
}

function parseExportArgs(rawArg, defaultPeriod = 'month') {
  const tokens = String(rawArg || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  let period = defaultPeriod;
  let sourceId = null;
  for (const t of tokens) {
    if (['homnay', 'today'].includes(t)) period = 'today';
    else if (['tuan', 'week'].includes(t)) period = 'week';
    else if (['thang', 'month'].includes(t)) period = 'month';
    else if (['nam', 'year'].includes(t)) period = 'year';
    else if (['tatca', 'all'].includes(t)) period = 'all';
    else if (/^#?\d+$/.test(t)) sourceId = Number(t.replace('#', ''));
    else if (/^#?[a-z0-9]{4,12}$/.test(t)) sourceId = t.replace(/^#/, '');
  }
  return { period, sourceId };
}

async function sendReportMenu(env, chatId, editMessageId = null) {
  const text = '📊 <b>Báo cáo Thu/Chi</b>\nChọn khoảng thời gian hoặc xem riêng theo từng quỹ:';
  const markup = {
    inline_keyboard: [
      [
        { text: '📅 Hôm nay', callback_data: 'cmd:report:today:all' },
        { text: '🗓 Tuần này', callback_data: 'cmd:report:week:all' },
      ],
      [
        { text: '📆 Tháng này', callback_data: 'cmd:report:month:all' },
        { text: '🗓 Năm nay', callback_data: 'cmd:report:year:all' },
      ],
      [
        { text: '📦 Tất cả thời gian', callback_data: 'cmd:report:all:all' },
        { text: '🏦 Theo từng quỹ', callback_data: 'cmd:report_by_fund' },
      ],
      [{ text: '⬅️ Quay lại Menu', callback_data: 'cmd:menu' }],
    ],
  };
  if (editMessageId) await editMessageText(env, chatId, editMessageId, text, { reply_markup: markup });
  else await sendMessage(env, chatId, text, { reply_markup: markup });
}

async function sendChartMenu(env, chatId, editMessageId = null) {
  const text = '📈 <b>Vẽ biểu đồ PNG Thu vs Chi</b>\nChọn khoảng thời gian hoặc vẽ riêng theo từng quỹ:';
  const markup = {
    inline_keyboard: [
      [
        { text: '🗓 Tuần này', callback_data: 'cmd:bieudo:week:all' },
        { text: '📆 Tháng này', callback_data: 'cmd:bieudo:month:all' },
      ],
      [
        { text: '🗓 Năm nay', callback_data: 'cmd:bieudo:year:all' },
        { text: '📦 Tất cả', callback_data: 'cmd:bieudo:all:all' },
      ],
      [{ text: '🏦 Biểu đồ theo từng quỹ', callback_data: 'cmd:chart_by_fund' }],
      [{ text: '⬅️ Quay lại Menu', callback_data: 'cmd:menu' }],
    ],
  };
  if (editMessageId) await editMessageText(env, chatId, editMessageId, text, { reply_markup: markup });
  else await sendMessage(env, chatId, text, { reply_markup: markup });
}

async function handlePeriodReport(env, chatId, rawArg, deps, opts = {}) {
  const { period, sourceId } = parseExportArgs(rawArg, 'today');
  const startTs = getVnPeriodStartSec(period);
  const lookupOpts = buildLookupOpts(sourceId, Boolean(opts?.byId));
  const stats = await deps.getPeriodReport(env, String(chatId), startTs, sourceId, lookupOpts);
  const label = period === 'today'
    ? 'Hôm nay'
    : period === 'week'
      ? 'Tuần này'
      : period === 'month'
        ? 'Tháng này'
        : period === 'year'
          ? 'Năm nay'
          : 'Tất cả thời gian';
  let fundLabel = 'Tất cả quỹ';
  if (sourceId && typeof deps.getSource === 'function') {
    const src = await deps.getSource(env, sourceId, String(chatId), lookupOpts).catch(() => null);
    fundLabel = src ? `Quỹ ${getSourceTag(src)} ${escapeHtml(src.alias_name || src.encoded_id)}` : `Quỹ #${sourceId}`;
  }
  const net = Number(stats?.total_income || 0) - Number(stats?.total_expense || 0);
  const netSign = net >= 0 ? '+' : '-';

  const text = [
    `📊 <b>Báo cáo Thu/Chi (${label} — ${fundLabel})</b>`,
    `• 🟢 Tổng thu (${stats?.income_count || 0} GD): <code>+${escapeHtml(formatVND(stats?.total_income || 0))}</code>`,
    `• 🔴 Tổng chi (${stats?.expense_count || 0} GD): <code>-${escapeHtml(formatVND(stats?.total_expense || 0))}</code>`,
    `• ⚖️ Chênh lệch ròng: <b>${netSign}${escapeHtml(formatVND(net))}</b>`,
    `• 📦 Tổng giao dịch: <b>${stats?.tx_count || 0}</b>`,
  ].join('\n');

  await sendMessage(env, chatId, text);
}

const CHART_PNG_CACHE_LIMIT = 16;
const CHART_PNG_CACHE_TTL_MS = 120_000;
const chartPngCache = new Map();

async function handleChartCommand(env, chatId, rawArg, deps, opts = {}) {
  const { period, sourceId } = parseExportArgs(rawArg, 'month');
  const startTs = getVnPeriodStartSec(period);
  const lookupOpts = buildLookupOpts(sourceId, Boolean(opts?.byId));
  const series = await deps.getDailySeries(env, String(chatId), startTs, sourceId, lookupOpts);
  const titlePeriod = period === 'week'
    ? 'TUAN NAY'
    : period === 'year'
      ? 'NAM NAY'
      : period === 'all'
        ? 'TAT CA'
        : 'THANG NAY';
  const captionLabel = period === 'week'
    ? 'Tuần này'
    : period === 'year'
      ? 'Năm nay'
      : period === 'all'
        ? 'Tất cả thời gian'
        : 'Tháng này';
  let fundCaption = 'Tất cả quỹ';
  let fundTitle = sourceId ? ` - QUY #${String(sourceId).toUpperCase()}` : '';
  if (sourceId && typeof deps.getSource === 'function') {
    const src = await deps.getSource(env, sourceId, String(chatId), lookupOpts).catch(() => null);
    if (src) {
      const displayTag = getSourceTag(src);
      fundTitle = ` - QUY ${displayTag.toUpperCase()}`;
      fundCaption = `Quỹ ${displayTag} ${escapeHtml(src.alias_name || src.encoded_id)}`;
    }
  }
  const chartSeries = aggregateSeriesForPeriod(series, period);
  let totalIn = 0;
  let totalOut = 0;
  let seriesKey = '';
  for (let i = 0; i < chartSeries.length; i++) {
    const item = chartSeries[i];
    const inc = Number(item.income || 0);
    const exp = Number(item.expense || 0);
    totalIn += inc;
    totalOut += exp;
    seriesKey += `${item.date || item.label}:${inc}:${exp};`;
  }
  const groupUnit = (period === 'year' || period === 'all') ? 'theo tháng' : 'theo ngày';
  const chartTitle = `CAKE THU CHI ${titlePeriod}${fundTitle}`;
  const cacheKey = `${chatId}|${period}|${sourceId || 'all'}|${chartTitle}|${seriesKey}`;
  const now = Date.now();
  let png = null;
  const cached = chartPngCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    png = cached.png;
  } else {
    png = await renderBarChartPngFast(chartSeries, chartTitle);
    if (chartPngCache.size >= CHART_PNG_CACHE_LIMIT) {
      const oldest = chartPngCache.keys().next().value;
      if (oldest !== undefined) chartPngCache.delete(oldest);
    }
    chartPngCache.set(cacheKey, { png, expiresAt: now + CHART_PNG_CACHE_TTL_MS });
  }
  const caption = [
    `📊 <b>Biểu đồ Thu vs Chi (${captionLabel} — ${fundCaption})</b>`,
    `• Gom nhóm: ${groupUnit} (${chartSeries.length} mốc)`,
    `• Thu: <code>+${escapeHtml(formatVND(totalIn))}</code> | Chi: <code>-${escapeHtml(formatVND(totalOut))}</code>`,
  ].join('\n');
  await sendTelegramPhoto(env, chatId, png, caption);
}

async function sendExportMenu(env, chatId, editMessageId = null) {
  const text = '📥 <b>Xuất file CSV sao kê</b>\nChọn khoảng thời gian hoặc xuất riêng theo từng quỹ:';
  const markup = {
    inline_keyboard: [
      [
        { text: '📅 Hôm nay', callback_data: 'cmd:xuat:today:all' },
        { text: '📆 Tháng này', callback_data: 'cmd:xuat:month:all' },
      ],
      [
        { text: '🗓 Năm nay', callback_data: 'cmd:xuat:year:all' },
        { text: '📦 Tất cả giao dịch', callback_data: 'cmd:xuat:all:all' },
      ],
      [
        { text: '🏦 Xuất theo từng quỹ', callback_data: 'cmd:xuat_by_fund' },
      ],
      [{ text: '⬅️ Quay lại Menu', callback_data: 'cmd:menu' }],
    ],
  };
  if (editMessageId) await editMessageText(env, chatId, editMessageId, text, { reply_markup: markup });
  else await sendMessage(env, chatId, text, { reply_markup: markup });
}

async function handleExportCommand(env, chatId, rawArg, deps, opts = {}) {
  const trimmed = String(rawArg || '').trim();
  if (!trimmed) {
    await sendExportMenu(env, chatId, null);
    return;
  }
  const { period, sourceId } = parseExportArgs(trimmed);
  const startTs = getVnPeriodStartSec(period);
  const lookupOpts = buildLookupOpts(sourceId, Boolean(opts?.byId));
  const rows = await deps.getExportRows(env, String(chatId), startTs, sourceId, lookupOpts);
  const csv = generateCsvString(rows);
  const now = new Date();
  const tsFile = formatExportTimestampVn(now);
  const tsDisplay = formatExportDisplayTimeVn(now);
  const fundSuffix = sourceId ? `-quy-${sourceId}` : '';
  const periodLabel = period === 'today' ? 'Hôm nay' : period === 'year' ? 'Năm nay' : period === 'all' ? 'Tất cả' : 'Tháng này';
  const fundLabel = sourceId ? ` (Quỹ #${sourceId})` : ' (Tất cả quỹ)';
  await sendTelegramDocument(
    env,
    chatId,
    csv,
    `cake-statement-${period}${fundSuffix}-${tsFile}.csv`,
    `📥 File sao kê CSV — <b>${periodLabel}</b>${fundLabel}: <b>${rows.length}</b> giao dịch.
🕒 Thời gian xuất: <code>${tsDisplay} (UTC+7)</code>`
  );
}


const SHARE_TTL_MAP = {
  '1h': { seconds: 3600, label: '1 giờ' },
  '1d': { seconds: 86400, label: '1 ngày' },
  '7d': { seconds: 604800, label: '7 ngày' },
  '30d': { seconds: 2592000, label: '30 ngày' },
  '1y': { seconds: 31536000, label: '1 năm' },
  'unlimited': { seconds: 0, label: 'Không giới hạn' },
  'vinhvien': { seconds: 0, label: 'Không giới hạn' },
  'never': { seconds: 0, label: 'Không giới hạn' },
};

function formatVnDateTimeShort(unixSec) {
  const d = new Date((Number(unixSec || 0) + 7 * 3600) * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

async function sendShareMenu(env, chatId, editMessageId = null) {
  const text = '🔗 <b>Quản lý link chia sẻ Dashboard (Chỉ xem):</b>\nChọn phạm vi tạo link mới hoặc xem danh sách link đã tạo.';
  const markup = {
    inline_keyboard: [
      [
        { text: '🌐 Chia sẻ tất cả quỹ', callback_data: 'cmd:share_new:all' },
        { text: '🏦 Chia sẻ theo quỹ', callback_data: 'cmd:share_pick_fund' },
      ],
      [{ text: '📋 Danh sách link đã tạo', callback_data: 'cmd:share_list' }],
      [{ text: '⬅️ Quay lại Menu', callback_data: 'cmd:menu' }],
    ],
  };
  if (editMessageId) await editMessageText(env, chatId, editMessageId, text, { reply_markup: markup });
  else await sendMessage(env, chatId, text, { reply_markup: markup });
}

async function sendShareExpiryMenu(env, chatId, scope, editMessageId = null, fromCard = false, scopeLabelOverride = null) {
  const scopeLabel = scope === 'all' ? 'Tất cả các quỹ' : (scopeLabelOverride || `Quỹ #${escapeHtml(scope)}`);
  const text = `⏱ <b>Chọn thời hạn cho link chia sẻ (${scopeLabel}):</b>`;
  const markup = {
    inline_keyboard: [
      [
        { text: '⏱ 1 giờ', callback_data: `cmd:share_create:${scope}:1h` },
        { text: '📅 1 ngày', callback_data: `cmd:share_create:${scope}:1d` },
        { text: '🗓 7 ngày', callback_data: `cmd:share_create:${scope}:7d` },
      ],
      [
        { text: '📆 30 ngày', callback_data: `cmd:share_create:${scope}:30d` },
        { text: '🗓 1 năm', callback_data: `cmd:share_create:${scope}:1y` },
      ],
      [
        { text: '♾ Không giới hạn', callback_data: `cmd:share_create:${scope}:unlimited` },
      ],
      [fromCard && scope && scope !== 'all'
        ? { text: '⬅️ Quay lại thẻ quỹ', callback_data: `cfg:card:${scope}` }
        : { text: '⬅️ Quay lại Chia sẻ', callback_data: 'cmd:share_menu' }],
    ],
  };
  if (editMessageId) await editMessageText(env, chatId, editMessageId, text, { reply_markup: markup });
  else await sendMessage(env, chatId, text, { reply_markup: markup });
}

export function buildFormalShareAnnouncement({ title, aliasUrl, appName = 'CAKE • Quản lý quỹ chung', expiresAt = 0 } = {}) {
  const cleanUrl = String(aliasUrl || '').trim();
  if (!cleanUrl) throw new Error('Thiếu đường dẫn alias để tạo thông báo.');
  const fundName = String(title || 'Quỹ chung').replace(/^Public:\s*/i, '').trim() || 'Quỹ chung';
  const brandName = String(appName || 'CAKE • Quản lý quỹ chung').trim() || 'CAKE • Quản lý quỹ chung';
  const lines = [
    `🏛 <b>THÔNG BÁO CÔNG KHAI SAO KÊ QUỸ</b>`,
    `━━━━━━━━━━━━━━━━━━━━`,
    ``,
    `Kính gửi Quý thành viên,`,
    ``,
    `Hệ thống <b>${escapeHtml(brandName)}</b> trân trọng gửi tới mọi người đường dẫn tra cứu sao kê minh bạch cho <b>${escapeHtml(fundName)}</b>:`,
    ``,
    `🔗 <b>Đường dẫn tra cứu:</b>`,
    escapeHtml(cleanUrl),
    ``,
    `📌 <i>Quý thành viên có thể truy cập đường dẫn trên để theo dõi số dư hiện tại, lịch sử thu chi và báo cáo tổng quan theo thời gian thực.</i>`,
  ];
  if (Number(expiresAt) > 0) {
    lines.push(`⏳ <i>Liên kết có hiệu lực đến ${formatVnDateTimeShort(expiresAt)} (UTC+7).</i>`);
  }
  lines.push('', 'Trân trọng thông báo!');
  return lines.join('\n');
}

async function handleShareCreate(request, env, chatId, fromUser, scope, ttlKey, deps, editMessageId = null, chatObj = null, opts = {}) {
  const ttlInfo = SHARE_TTL_MAP[ttlKey] || SHARE_TTL_MAP['7d'];
  const fromId = fromUser?.id ? String(fromUser.id) : String(chatId);
  const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
  const origin = typeof deps.getEffectiveOrigin === 'function'
    ? await deps.getEffectiveOrigin(env, request.url)
    : new URL(request.url).origin;
  const rawSourceIds = scope && scope !== 'all' ? [scope] : [];
  const fullName = [fromUser?.first_name, fromUser?.last_name].filter(Boolean).join(' ').trim();
  const handle = fromUser?.username ? `@${fromUser.username}` : '';
  const creatorName = fullName
    ? (handle ? `${fullName} (${handle})` : fullName)
    : (handle || `User ${fromId}`);
  const isGroupChat = chatObj?.type === 'group' || chatObj?.type === 'supergroup' || chatObj?.type === 'channel' || String(chatId).startsWith('-');
  const createdFrom = isGroupChat
    ? `Telegram Bot · Nhóm ${chatObj?.title || chatId}`
    : 'Telegram Bot (Cá nhân)';
  const res = await deps.createShareLink(env, origin, {
    chatId: String(chatId),
    isAdmin,
    rawSourceIds,
    byId: Boolean(opts?.byId),
    ttlSeconds: ttlInfo.seconds,
    expiresLabel: ttlInfo.label,
    createdByName: creatorName,
    createdFrom,
  });
  const text = [
    `✅ <b>Đã tạo link chia sẻ thành công!</b>`,
    `• Phạm vi: <b>${escapeHtml(res.title)}</b>`,
    `• Thời hạn: <b>${escapeHtml(ttlInfo.label)}</b>${Number(res.expires_at) === 0 ? ' (đến khi thu hồi)' : ` (đến ${formatVnDateTimeShort(res.expires_at)} UTC+7)`}`,
    `• Link: ${escapeHtml(res.share_url)}`,
  ].join('\n');
  const markup = {
    inline_keyboard: [
      [
        { text: '🌐 Mở link chia sẻ', url: res.share_url },
        { text: '✏️ Đặt alias', callback_data: `cmd:share_alias:${res.share_id}` },
      ],
      [
        { text: '📋 Danh sách link', callback_data: 'cmd:share_list' },
        { text: '🔗 Menu chia sẻ', callback_data: 'cmd:share_menu' },
      ],
    ],
  };
  if (editMessageId) await editMessageText(env, chatId, editMessageId, text, { reply_markup: markup, disable_web_page_preview: true });
  else await sendMessage(env, chatId, text, { reply_markup: markup, disable_web_page_preview: true });
}

async function handleShareList(env, chatId, fromUser, deps, editMessageId = null) {
  const fromId = fromUser?.id ? String(fromUser.id) : String(chatId);
  const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
  const items = await deps.listShareLinks(env, { chatId: String(chatId), isAdmin });
  if (!items || !items.length) {
    const emptyText = '📭 Chưa có link chia sẻ nào được tạo.';
    const markup = {
      inline_keyboard: [
        [{ text: '➕ Tạo link chia sẻ mới', callback_data: 'cmd:share_menu' }],
      ],
    };
    if (editMessageId) await editMessageText(env, chatId, editMessageId, emptyText, { reply_markup: markup });
    else await sendMessage(env, chatId, emptyText, { reply_markup: markup });
    return;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const shown = items.slice(0, 8);
  const lines = [`📋 <b>Danh sách link chia sẻ (${shown.length}/${items.length}):</b>`];
  const buttons = [];
  for (let i = 0; i < shown.length; i++) {
    const it = shown[i];
    const revoked = Number(it.revoked || 0) === 1;
    const isUnlimited = Number(it.expires_at || 0) === 0;
    const expired = !isUnlimited && Number(it.expires_at || 0) <= nowSec;
    const status = revoked ? '🚫 Đã thu hồi' : expired ? '⏳ Đã hết hạn' : isUnlimited ? '♾ Không giới hạn' : '🟢 Đang hoạt động';
    const expText = isUnlimited ? 'Không giới hạn' : formatVnDateTimeShort(it.expires_at);
    const createdBy = it.created_by_display || it.created_by_name || it.created_by_chat_id || 'Không rõ';
    const createdFrom = it.created_from_display || it.created_from || 'Không rõ';
    const createdAtText = it.created_at ? formatVnDateTimeShort(it.created_at) : 'Không rõ';
    let aliasUrl = '';
    if (it.alias && it.share_url) {
      try {
        aliasUrl = `${new URL(it.share_url).origin}/${it.alias}`;
      } catch {
        aliasUrl = `/${it.alias}`;
      }
    }
    lines.push(
      `\n<b>${i + 1}. ${escapeHtml(it.title || 'Public Link')}</b> — ${status}\n` +
      `• Tạo bởi: <b>${escapeHtml(createdBy)}</b> (${escapeHtml(createdFrom)})\n` +
      `• Tạo lúc: <code>${createdAtText}</code> • Hết hạn: <code>${expText}</code>\n` +
      (aliasUrl ? `• Alias: ${escapeHtml(aliasUrl)}\n` : '') +
      `• Link: ${escapeHtml(it.share_url)}`
    );
    const shortTitle = String(it.title || 'Link').replace(/^Public:\s*/i, '').slice(0, 16);
    if (!revoked && !expired) {
      if (it.alias) {
        buttons.push([
          { text: `📣 Thông báo #${i + 1}`, callback_data: `cmd:share_announce:${it.id}` },
          { text: `✏️ Sửa alias #${i + 1}`, callback_data: `cmd:share_alias:${it.id}` },
          { text: `🚫 Thu hồi #${i + 1}`, callback_data: `cmd:share_revoke:${it.id}` },
        ]);
      } else {
        buttons.push([
          { text: `✏️ Đặt alias #${i + 1}`, callback_data: `cmd:share_alias:${it.id}` },
          { text: `🚫 Thu hồi #${i + 1}: ${shortTitle}`, callback_data: `cmd:share_revoke:${it.id}` },
        ]);
      }
    } else {
      buttons.push([{ text: `🗑 Xóa vĩnh viễn #${i + 1}: ${shortTitle}`, callback_data: `cmd:share_delete:${it.id}` }]);
    }
  }
  if (isAdmin && shown.some((it) => Number(it.revoked || 0) === 0 && (Number(it.expires_at || 0) === 0 || Number(it.expires_at || 0) > nowSec))) {
    buttons.push([{ text: '🚨 Thu hồi TẤT CẢ link', callback_data: 'cmd:share_revoke_all' }]);
  }
  buttons.push([{ text: '⬅️ Quay lại Chia sẻ', callback_data: 'cmd:share_menu' }]);

  const opts = { reply_markup: { inline_keyboard: buttons }, disable_web_page_preview: true };
  if (editMessageId) await editMessageText(env, chatId, editMessageId, lines.join('\n'), opts);
  else await sendMessage(env, chatId, lines.join('\n'), opts);
}

async function handleShareCommand(request, env, chatId, fromUser, rawArg, deps, chatObj = null) {
  const trimmed = String(rawArg || '').trim();
  if (!trimmed) {
    await sendShareMenu(env, chatId, null);
    return;
  }
  const parts = trimmed.split(/\s+/);
  let scope = 'all';
  let hasExplicitScope = false;
  let ttlKey = '7d';
  const unknownTokens = [];
  for (const p of parts) {
    const low = p.toLowerCase();
    if (SHARE_TTL_MAP[low]) ttlKey = low;
    else if (low === 'all' || low === 'tatca') { scope = 'all'; hasExplicitScope = true; }
    else if (/^#?\d+$/.test(low)) { scope = low.replace('#', ''); hasExplicitScope = true; }
    else if (/^#?[a-z0-9]{6}$/.test(low)) { scope = low.replace('#', ''); hasExplicitScope = true; }
    else unknownTokens.push(p);
  }
  if (!hasExplicitScope && unknownTokens.length > 0) {
    await sendMessage(
      env,
      chatId,
      `❌ Không nhận diện được quỹ <code>${escapeHtml(unknownTokens.join(' '))}</code>.\n• Cú pháp: <code>/share [all|mã_quỹ] [1h|1d|7d|30d|vv]</code>`,
    );
    return;
  }
  await handleShareCreate(request, env, chatId, fromUser, scope, ttlKey, deps, null, chatObj);
}

async function sendImportGuide(env, chatId, deps = {}) {
  if (typeof deps.savePendingInput === 'function') {
    await deps.savePendingInput(env, String(chatId), { type: 'import_csv' }).catch(() => {});
  }
  const text = [
    `📤 <b>Hướng dẫn Import giao dịch từ file CSV:</b>`,
    `• Gửi trực tiếp tệp <code>.csv</code> đính kèm vào đoạn chat này (tối đa <b>2 MB</b> và <b>500 giao dịch/lần</b>).`,
    `• File cần có các cột chuẩn như file xuất của hệ thống: <code>Thời gian</code>, <code>Số tiền</code>, <code>Loại giao dịch</code> (Thu/Chi), <code>Đối tác / Mô tả</code>, <code>Nội dung chi tiết</code>, <code>Ghi chú</code>.`,
    `• Mẹo: Bạn có thể ghi <b>ID quỹ</b> ở phần chú thích (caption) khi gửi file (VD: <code>3</code>) để nhập thẳng, hoặc chọn quỹ bằng nút bấm ngay sau khi gửi file.`,
    `• Gõ <code>/cancel</code> để hủy bỏ thao tác này.`,
  ].join('\n');
  await sendMessage(env, chatId, text);
}

async function handleDocumentImport(env, message, deps) {
  const chatId = message.chat.id;
  const chatType = message.chat?.type || (String(chatId).startsWith('-') ? 'group' : 'private');
  const isGroup = String(chatId).startsWith('-') || chatType === 'group' || chatType === 'supergroup' || chatType === 'channel';
  const doc = message.document;
  const fileName = String(doc?.file_name || '').trim();
  const mimeType = String(doc?.mime_type || '').toLowerCase();
  const fileSize = Number(doc?.file_size || 0);
  const lowerName = fileName.toLowerCase();
  const isValidCsv = lowerName.endsWith('.csv') || mimeType.includes('csv') || (lowerName.endsWith('.txt') && (!mimeType || mimeType === 'text/plain'));

  if (isGroup) {
    if (!isValidCsv) return;
    if (message.from?.is_bot) return;
    const fromId = message.from?.id ? String(message.from.id) : '';
    const isGrpAdmin = await isTelegramGroupAdmin(env, chatId, fromId);
    if (!isGrpAdmin) return;
  }

  if (!isValidCsv) {
    await sendMessage(
      env,
      chatId,
      `❌ Tệp <b>${escapeHtml(fileName || 'không rõ')}</b> không hợp lệ để import.\nBot chỉ chấp nhận tệp sao kê định dạng <b>.csv</b>.`
    );
    return;
  }
  if (fileSize > 2 * 1024 * 1024) {
    await sendMessage(
      env,
      chatId,
      `❌ Tệp quá lớn (${(fileSize / 1024 / 1024).toFixed(2)} MB). Vui lòng gửi file CSV tối đa <b>2 MB</b>.`
    );
    return;
  }

  const botToken = await getTelegramBotToken(env);
  if (!botToken) {
    await sendMessage(env, chatId, '❌ Bot chưa được cấu hình Telegram Bot Token.');
    return;
  }

  const getFileRes = await fetch(`${TELEGRAM_API_BASE}/bot${botToken}/getFile?file_id=${encodeURIComponent(doc.file_id)}`);
  const getFileData = await getFileRes.json().catch(() => ({}));
  if (!getFileRes.ok || !getFileData.ok || !getFileData.result?.file_path) {
    await sendMessage(env, chatId, '❌ Không thể tải tệp đính kèm từ Telegram.');
    return;
  }

  const fileRes = await fetch(`${TELEGRAM_API_BASE}/file/bot${botToken}/${getFileData.result.file_path}`);
  if (!fileRes.ok) {
    await sendMessage(env, chatId, '❌ Lỗi đọc nội dung tệp CSV từ Telegram.');
    return;
  }
  const csvText = await fileRes.text();

  let parsedItems;
  try {
    parsedItems = parseCsvImport(csvText);
  } catch (err) {
    await sendMessage(env, chatId, `❌ File CSV không hợp lệ: ${escapeHtml(err?.message || 'Sai định dạng')}`);
    return;
  }
  if (!parsedItems.length) {
    await sendMessage(env, chatId, '❌ File CSV không có dòng giao dịch hợp lệ nào.');
    return;
  }
  if (parsedItems.length > 500) {
    await sendMessage(env, chatId, `❌ File có <b>${parsedItems.length}</b> giao dịch, vượt quá giới hạn <b>500</b> giao dịch/lần.`);
    return;
  }

  const caption = String(message.caption || '').trim();
  const capMatch = caption.match(/^#?([a-zA-Z0-9]{4,12}|\d+)$/)
    || caption.match(/(?:^|\s)#([a-zA-Z0-9]{4,12}|\d+)(?:\s|$)/)
    || caption.match(/(?:^|\s)(\d+)(?:\s|$)/);
  const fromId = message.from?.id ? String(message.from.id) : String(chatId);
  const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;

  if (capMatch) {
    const rawSid = capMatch[1];
    const sid = isNumericRef(rawSid) ? Number(rawSid) : rawSid.toLowerCase();
    try {
      const res = await deps.importCsvToSource(env, { chatId: String(chatId), isAdmin, sourceId: sid, csvText, parsedItems, byId: false });
      await sendMessage(
        env,
        chatId,
        `✅ <b>Import CSV hoàn tất!</b>\n` +
        `• Quỹ: <b>${getSourceTag(res.source)} ${escapeHtml(res.source.alias_name || res.source.encoded_id)}</b>\n` +
        `• Hợp lệ: <b>${res.total_received}</b> | Thêm mới: <b>${res.inserted_count}</b> | Bỏ qua trùng: <b>${res.skipped_duplicates}</b>`
      );
    } catch (err) {
      await sendMessage(env, chatId, `❌ Lỗi import vào quỹ #${sid}: ${escapeHtml(err?.message || 'Không rõ')}`);
    }
    return;
  }

  const sources = await deps.getSourcesStatus(env, String(chatId));
  if (!sources || !sources.length) {
    await sendMessage(env, chatId, '📭 Bạn chưa có quỹ nào. Dùng <code>/add &lt;link_cake&gt;</code> để thêm quỹ trước khi import.');
    return;
  }
  if (sources.length === 1) {
    const sid = sources[0].id;
    const res = await deps.importCsvToSource(env, { chatId: String(chatId), isAdmin, sourceId: sid, csvText, parsedItems, byId: true });
    await sendMessage(
      env,
      chatId,
      `✅ <b>Import CSV hoàn tất!</b>\n` +
      `• Quỹ: <b>${getSourceTag(res.source)} ${escapeHtml(res.source.alias_name || res.source.encoded_id)}</b>\n` +
      `• Hợp lệ: <b>${res.total_received}</b> | Thêm mới: <b>${res.inserted_count}</b> | Bỏ qua trùng: <b>${res.skipped_duplicates}</b>`
    );
    return;
  }

  await deps.savePendingImport(env, String(chatId), {
    csvText,
    fileName,
    count: parsedItems.length,
    createdAt: Date.now(),
  });
  const rows = sources.map((s) => ([
    { text: getSourceButtonText(s), callback_data: `imp:fund:${getSourceRef(s)}` },
  ]));
  rows.push([{ text: '❌ Hủy import', callback_data: 'imp:cancel' }]);
  await sendMessage(
    env,
    chatId,
    `📥 Đã kiểm tra tệp <b>${escapeHtml(fileName)}</b> (<b>${parsedItems.length}</b> giao dịch hợp lệ).\nChọn quỹ bạn muốn import vào:`,
    { reply_markup: { inline_keyboard: rows } }
  );
}

async function handleSearchCommand(env, chatId, keyword, deps) {
  if (!keyword) {
    if (typeof deps.savePendingInput === 'function') {
      await deps.savePendingInput(env, String(chatId), { type: 'search_tx' }).catch(() => {});
      await sendMessage(env, chatId, '🔎 Nhập từ khóa cần tìm trong giao dịch (VD: <code>NGUYEN VAN A</code>):\n<i>Gõ /cancel để hủy bỏ.</i>');
    } else {
      await sendMessage(env, chatId, '❗ Nhập từ khóa cần tìm. Ví dụ: <code>/tim NGUYEN VAN A</code>');
    }
    return;
  }
  const items = await deps.searchTransactions(env, String(chatId), keyword, 10);
  if (!items.length) {
    await sendMessage(env, chatId, `🔎 Không tìm thấy giao dịch nào khớp với "<b>${escapeHtml(keyword)}</b>".`);
    return;
  }
  const lines = [`🔎 <b>Kết quả tìm kiếm "${escapeHtml(keyword)}"</b> (${items.length} gần nhất):`, ''];
  for (const tx of items) {
    const sign = tx.tx_type === 'income' ? '🟢 +' : '🔴 -';
    lines.push(`${sign}<b>${escapeHtml(formatVND(tx.amount))}</b> | ${escapeHtml(tx.description || tx.title)} (${escapeHtml(tx.tx_time_str)})`);
  }
  await sendMessage(env, chatId, lines.join('\n'));
}

async function handleAdd(env, message, args, deps) {
  const chatId = message.chat.id;
  if (!args) {
    if (typeof deps.savePendingInput === 'function') {
      await deps.savePendingInput(env, String(chatId), { type: 'add_source' }).catch(() => {});
      await sendMessage(
        env,
        chatId,
        '➕ <b>Thêm quỹ Cake mới</b>\nHãy dán trực tiếp link sao kê Cake (<code>https://statement.cake.vn/view?encoded_id=...</code>) vào đây.\n<i>Gõ /cancel để hủy bỏ.</i>'
      );
    } else {
      await sendMessage(env, chatId, '❗ Nhập link sao kê Cake. Ví dụ: <code>/add https://statement.cake.vn/view?encoded_id=...</code>');
    }
    return;
  }
  const fromId = message.from?.id ? String(message.from.id) : String(chatId);
  const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
  const quota = typeof deps.getUserQuota === 'function'
    ? await deps.getUserQuota(env, String(chatId), isAdmin)
    : { isAdmin, maxSources: 3, isUnlimitedSources: isAdmin, minScanInterval: isAdmin ? 1 : 10, currentSources: 0 };

  if (!isAdmin && !quota.isUnlimitedSources && quota.currentSources >= quota.maxSources) {
    await sendMessage(
      env,
      chatId,
      `⚠️ Bạn đã đạt giới hạn tối đa <b>${quota.maxSources}</b> quỹ.\nLiên hệ Quản trị viên (Admin) để nâng cấp giới hạn.`
    );
    return;
  }

  const rawInput = args.split(/\s+/)[0];
  try {
    const result = await deps.addSource(env, String(chatId), rawInput, {
      chatType: message.chat.type,
      chatTitle: getChatTitle(message.chat),
      scanIntervalMinutes: isAdmin ? 5 : quota.minScanInterval,
    });
    const sourceName = escapeHtml(result?.alias_name || 'Quỹ Cake mới');
    await sendMessage(
      env,
      chatId,
      `✅ Đã thêm quỹ <b>#${result.id} — ${sourceName}</b> (Số dư: <code>${escapeHtml(formatVND(result?.balance ?? 0))}</code>).\nGõ /list để chỉnh tần suất quét, bật/tắt báo tin, lọc thông báo hoặc tải đủ lịch sử.`
    );
  } catch (err) {
    await sendMessage(env, chatId, `❌ Không thể thêm quỹ: ${escapeHtml(err.message)}`);
  }
}

async function handleRenameCommand(env, chatId, args, deps) {
  const onlyId = args.trim().match(/^#?([a-zA-Z0-9]{4,12}|\d+)$/);
  if (onlyId && typeof deps.savePendingInput === 'function') {
    const ref = isNumericRef(onlyId[1]) ? Number(onlyId[1]) : onlyId[1].toLowerCase();
    await deps.savePendingInput(env, String(chatId), { type: 'rename_source', sourceId: ref }).catch(() => {});
    await sendMessage(
      env,
      chatId,
      `✏️ Nhập tên gợi nhớ mới cho quỹ <b>#${escapeHtml(String(ref))}</b>:\n<i>Gõ /empty để xóa tên tùy chỉnh (về mặc định) hoặc /cancel để hủy bỏ.</i>`
    );
    return;
  }
  const m = args.trim().match(/^#?([a-zA-Z0-9]{4,12}|\d+)\s+(.+)$/);
  if (!m) {
    await sendMessage(env, chatId, '❗ Cú pháp: <code>/ten &lt;mã_quỹ&gt; &lt;tên mới&gt;</code>\nVí dụ: <code>/ten 1 Quỹ Ăn Trưa</code> (xem mã quỹ bằng /list)');
    return;
  }
  const ref = isNumericRef(m[1]) ? Number(m[1]) : m[1].toLowerCase();
  const updated = await deps.updateSource(env, ref, String(chatId), { aliasName: m[2].trim() });
  if (!updated) {
    await sendMessage(env, chatId, `❌ Không tìm thấy quỹ #${escapeHtml(String(ref))}.`);
    return;
  }
  await sendMessage(env, chatId, `✅ Đã đổi tên quỹ ${getSourceTag(updated)} thành <b>${escapeHtml(updated.alias_name)}</b>.`);
}

async function handleLinkCommand(env, chatId, args, deps, opts = {}) {
  const onlyId = args.trim().match(/^#?([a-zA-Z0-9]{4,12}|\d+)$/);
  if (onlyId && typeof deps.savePendingInput === 'function') {
    const ref = isNumericRef(onlyId[1]) ? Number(onlyId[1]) : onlyId[1].toLowerCase();
    await deps.savePendingInput(env, String(chatId), { type: 'edit_url', sourceId: ref }).catch(() => {});
    await sendMessage(
      env,
      chatId,
      `🔗 Nhập link sao kê Cake mới cho quỹ <b>#${escapeHtml(String(ref))}</b> (<code>https://statement.cake.vn/view?encoded_id=...</code>):\n<i>Gõ /cancel để hủy bỏ.</i>`
    );
    return;
  }
  const m = args.trim().match(/^#?([a-zA-Z0-9]{4,12}|\d+)\s+(\S+)$/);
  if (!m) {
    await sendMessage(env, chatId, '❗ Cú pháp: <code>/link &lt;mã_quỹ&gt; &lt;link_sao_ke_mới&gt;</code>\nVí dụ: <code>/link 1 https://statement.cake.vn/view?encoded_id=...</code>');
    return;
  }
  const ref = isNumericRef(m[1]) ? Number(m[1]) : m[1].toLowerCase();
  const lookupOpts = buildLookupOpts(ref, Boolean(opts?.byId));
  try {
    const updated = await deps.updateSource(env, ref, String(chatId), { sourceUrl: m[2].trim() }, lookupOpts);
    if (!updated) {
      await sendMessage(env, chatId, `❌ Không tìm thấy quỹ #${escapeHtml(String(ref))}.`);
      return;
    }
    await sendMessage(
      env,
      chatId,
      `✅ Đã cập nhật link sao kê mới cho quỹ <b>${getSourceTag(updated)} (${escapeHtml(updated.alias_name || updated.encoded_id)})</b>, reset bộ đếm lỗi và bật lại job quét.`
    );
  } catch (err) {
    await sendMessage(env, chatId, `❌ Không thể cập nhật link: ${escapeHtml(err.message)}`);
  }
}

async function handleFilterCommand(env, chatId, args, deps) {
  const parts = args.split(/\s+/).filter(Boolean);
  if (parts.length < 2 || !/^#?([a-zA-Z0-9]{4,12}|\d+)$/.test(parts[0])) {
    await sendMessage(env, chatId, '❗ Cú pháp: <code>/loc &lt;mã_quỹ&gt; &lt;all|thu|chi&gt; [ngưỡng_vnd]</code>\nVí dụ: <code>/loc 1 thu 50000</code>');
    return;
  }
  const rawRef = parts[0].replace(/^#/, '');
  const id = isNumericRef(rawRef) ? Number(rawRef) : rawRef.toLowerCase();
  const rawType = parts[1].toLowerCase();
  const typeMap = { all: 'all', tatca: 'all', thu: 'income', income: 'income', chi: 'expense', expense: 'expense' };
  const notifyType = typeMap[rawType];
  if (!notifyType) {
    await sendMessage(env, chatId, '❗ Loại thông báo phải là: <code>all</code>, <code>thu</code> hoặc <code>chi</code>.');
    return;
  }
  const minAmount = parts[2] !== undefined ? Math.max(0, Number(parts[2]) || 0) : undefined;
  const updated = await deps.updateSource(env, id, String(chatId), { notifyType, minAmount });
  if (!updated) {
    await sendMessage(env, chatId, `❌ Không tìm thấy quỹ #${escapeHtml(String(id))}.`);
    return;
  }
  await sendMessage(
    env,
    chatId,
    `✅ Đã cập nhật lọc quỹ ${getSourceTag(updated)}: <b>${updated.notify_type}</b>, ngưỡng ≥ <code>${escapeHtml(formatVND(updated.min_amount))}</code>.`
  );
}

async function handleIntervalCommand(env, chatId, args, deps, fromUser = null) {
  const parts = args.split(/\s+/).filter(Boolean);
  if (parts.length < 2 || !/^#?([a-zA-Z0-9]{4,12}|\d+)$/.test(parts[0]) || !/^\d+$/.test(parts[1])) {
    await sendMessage(env, chatId, '❗ Cú pháp: <code>/tansuat &lt;mã_quỹ&gt; &lt;số_phút&gt;</code> (từ 1 đến 1440 phút)\nVí dụ: <code>/tansuat 1 10</code>');
    return;
  }
  const rawRef = parts[0].replace(/^#/, '');
  const id = isNumericRef(rawRef) ? Number(rawRef) : rawRef.toLowerCase();
  const minutes = Math.min(1440, Math.max(1, Number(parts[1])));
  const fromId = fromUser?.id ? String(fromUser.id) : String(chatId);
  const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
  const quota = typeof deps.getUserQuota === 'function'
    ? await deps.getUserQuota(env, String(chatId), isAdmin)
    : { isAdmin, minScanInterval: isAdmin ? 1 : 10 };
  if (!isAdmin && minutes < quota.minScanInterval) {
    await sendMessage(
      env,
      chatId,
      `⚠️ Tần suất quét tối thiểu của bạn là <b>${quota.minScanInterval} phút</b>. Liên hệ Admin để nâng cấp.`
    );
    return;
  }
  const updated = await deps.updateSource(env, id, String(chatId), { scanIntervalMinutes: minutes });
  if (!updated) {
    await sendMessage(env, chatId, `❌ Không tìm thấy quỹ #${escapeHtml(String(id))}.`);
    return;
  }
  await sendMessage(
    env,
    chatId,
    `✅ Đã đặt tần suất quét quỹ ${getSourceTag(updated)} (<b>${escapeHtml(updated.alias_name)}</b>): <b>Mỗi ${formatIntervalLabel(updated.scan_interval_minutes)}</b>.`
  );
}

async function handleNotifyToggleCommand(env, chatId, args, deps) {
  const parts = args.split(/\s+/).filter(Boolean);
  if (parts.length < 2 || !/^#?([a-zA-Z0-9]{4,12}|\d+)$/.test(parts[0])) {
    await sendMessage(env, chatId, '❗ Cú pháp: <code>/baotin &lt;mã_quỹ&gt; &lt;on|off&gt;</code>\nVí dụ: <code>/baotin 1 on</code> hoặc <code>/baotin 1 off</code>');
    return;
  }
  const rawRef = parts[0].replace(/^#/, '');
  const id = isNumericRef(rawRef) ? Number(rawRef) : rawRef.toLowerCase();
  const flag = parts[1].toLowerCase();
  let notifyEnabled;
  if (['on', 'bat', '1', 'true'].includes(flag)) notifyEnabled = true;
  else if (['off', 'tat', '0', 'false'].includes(flag)) notifyEnabled = false;
  else {
    await sendMessage(env, chatId, '❗ Giá trị phải là <code>on</code> (bật) hoặc <code>off</code> (tắt).');
    return;
  }
  const updated = await deps.updateSource(env, id, String(chatId), { notifyEnabled });
  if (!updated) {
    await sendMessage(env, chatId, `❌ Không tìm thấy quỹ #${escapeHtml(String(id))}.`);
    return;
  }
  await sendMessage(
    env,
    chatId,
    notifyEnabled
      ? `🔔 Đã <b>bật</b> gửi tin nhắn khi có giao dịch mới cho quỹ ${getSourceTag(updated)} (<b>${escapeHtml(updated.alias_name)}</b>).`
      : `🔕 Đã <b>tắt</b> gửi tin nhắn giao dịch mới cho quỹ ${getSourceTag(updated)} (<b>${escapeHtml(updated.alias_name)}</b>). Quỹ vẫn được quét ngầm để cập nhật báo cáo.`
  );
}

async function handleDeleteCommand(env, chatId, args, deps) {
  const rawRef = String(args || '').trim().replace(/^#/, '');
  if (!/^[a-zA-Z0-9]{4,12}$|^\d+$/.test(rawRef)) {
    await sendMessage(env, chatId, '❗ Cú pháp: <code>/xoa &lt;mã_quỹ&gt;</code> (xem mã quỹ bằng /list)');
    return;
  }
  const id = isNumericRef(rawRef) ? Number(rawRef) : rawRef.toLowerCase();
  await deps.deleteSource(env, id, String(chatId));
  await sendMessage(env, chatId, `🗑 Đã xóa quỹ #${escapeHtml(String(id))} (nếu tồn tại).`);
}

async function handleBackfillCommand(env, chatId, args, deps, opts = {}) {
  const rawRef = String(args || '').trim().replace(/^#/, '');
  if (!/^[a-zA-Z0-9]{4,12}$|^\d+$/.test(rawRef)) {
    await sendMessage(env, chatId, '❗ Cú pháp: <code>/backfill &lt;mã_quỹ&gt;</code> (xem mã quỹ bằng /list)');
    return;
  }
  const id = isNumericRef(rawRef) ? Number(rawRef) : rawRef.toLowerCase();
  const lookupOpts = buildLookupOpts(rawRef, Boolean(opts?.byId));
  const srcInfo = typeof deps.getSource === 'function' ? await deps.getSource(env, id, String(chatId), lookupOpts).catch(() => null) : null;
  const label = srcInfo ? `${getSourceTag(srcInfo)} ${escapeHtml(srcInfo.alias_name || srcInfo.encoded_id)}` : `#${escapeHtml(String(id))}`;
  await sendMessage(env, chatId, `⏳ Đang tải thêm lịch sử cũ cho quỹ <b>${label}</b>...`);
  const res = await deps.backfillSource(env, id, String(chatId), lookupOpts);
  if (!res) {
    await sendMessage(env, chatId, `❌ Không tìm thấy quỹ ${label}.`);
    return;
  }
  await sendMessage(
    env,
    chatId,
    `✅ Đã tải thêm <b>${res.insertedCount || 0}</b> giao dịch (${res.pagesFetched || 0} trang). ${res.hasMore ? 'Vẫn còn lịch sử cũ hơn, bấm /backfill lại để tải tiếp.' : '🎉 Đã tải đủ 100% lịch sử!'}`
  );
}

async function handleStatus(env, chatId, deps, fromUser = null) {
  const sources = await deps.getSourcesStatus(env, String(chatId));
  if (!sources || sources.length === 0) {
    await sendMessage(env, chatId, '📭 Hiện chưa có quỹ nào được theo dõi.\nDùng <code>/add &lt;url_cake&gt;</code> để bắt đầu.');
    return;
  }
  const fromId = fromUser?.id ? String(fromUser.id) : String(chatId);
  const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
  const quota = typeof deps.getUserQuota === 'function'
    ? await deps.getUserQuota(env, String(chatId), isAdmin)
    : null;

  const lines = [`📊 <b>Trạng thái các quỹ Cake đang theo dõi</b>`, ''];
  for (const src of sources) {
    const statusIcon = src.is_active ? '▶️' : '⏸';
    const notifyIcon = Number(src.notify_enabled ?? 1) !== 0 ? '🔔' : '🔕';
    const intervalLabel = formatIntervalLabel(src.scan_interval_minutes || 5);
    const name = escapeHtml(src.alias_name || src.encoded_id);
    lines.push(
      `${statusIcon} ${notifyIcon} <b>${getSourceTag(src)} — ${name}</b> <i>(${intervalLabel}/lần)</i>`,
      `💰 Số dư: <b><code>${escapeHtml(formatVND(src.balance ?? 0))}</code></b>`,
      `🟢 Tổng thu: <code>+${escapeHtml(formatVND(src.total_income ?? 0))}</code>`,
      `🔴 Tổng chi: <code>-${escapeHtml(formatVND(src.total_expense ?? 0))}</code>`,
      `🕒 Quét gần nhất: ${escapeHtml(formatDateTimeVN(src.last_scan_at))}`,
      '───────────────'
    );
  }
  if (quota) {
    if (quota.isAdmin) {
      lines.push(`👑 <i>Quyền Admin: Không giới hạn số quỹ &amp; tần suất quét</i>`);
    } else {
      const maxStr = quota.isUnlimitedSources ? 'Không giới hạn' : `${quota.currentSources}/${quota.maxSources} quỹ`;
      lines.push(`📌 <i>Giới hạn tài khoản: ${maxStr} • Quét tối thiểu ${quota.minScanInterval} phút</i>`);
    }
  }
  await sendMessage(env, chatId, lines.join('\n').trim());
}

async function handleScan(env, chatId, deps) {
  await sendMessage(env, chatId, '🔍 Đang quét sao kê các quỹ...');
  const summary = await deps.scanChatSources(env, String(chatId));
  const totalNew = (summary?.results || []).reduce((s, r) => s + (r.insertedCount || 0), 0);
  await sendMessage(env, chatId, `✅ Hoàn tất quét <b>${summary?.totalSources ?? 0}</b> quỹ. Phát hiện <b>${totalNew}</b> giao dịch mới.`);
}

async function handlePauseResume(env, chatId, paused, deps) {
  await deps.setNotificationsPaused(env, String(chatId), paused);
  const text = paused
    ? '⏸ Đã <b>tạm dừng</b> quét &amp; thông báo. Dùng /resume để bật lại.'
    : '▶️ Đã <b>bật lại</b> quét &amp; thông báo biến động giao dịch.';
  await sendMessage(env, chatId, text);
}


export function buildQuotaChangeNotification({ maxSources, minScanInterval, appName = 'CAKE • Quản lý quỹ chung' } = {}) {
  const brandName = String(appName || 'CAKE • Quản lý quỹ chung').trim() || 'CAKE • Quản lý quỹ chung';
  const maxLabel = (maxSources === -1 || maxSources === 0)
    ? 'Không giới hạn'
    : (maxSources ? `${maxSources} quỹ` : 'Mặc định (3 quỹ)');
  const minLabel = minScanInterval ? `≥ ${minScanInterval} phút/lần` : '≥ 10 phút/lần (Mặc định)';
  return [
    `🚀 <b>THÔNG BÁO CẬP NHẬT GIỚI HẠN TÀI KHOẢN</b>`,
    `━━━━━━━━━━━━━━━━━━━━`,
    ``,
    `Quản trị viên hệ thống <b>${escapeHtml(brandName)}</b> vừa cập nhật giới hạn sử dụng cho tài khoản của bạn:`,
    `• Số quỹ tối đa: <b>${escapeHtml(maxLabel)}</b>`,
    `• Tần suất quét tối thiểu: <b>${escapeHtml(minLabel)}</b>`,
    ``,
    `Bạn có thể sử dụng ngay cấu hình mới trên Bot hoặc Web Dashboard (gõ <code>/config</code>).`,
  ].join('\n');
}

export function buildRoleChangeNotification({ isTeleAdmin, appName = 'CAKE • Quản lý quỹ chung' } = {}) {
  const brandName = String(appName || 'CAKE • Quản lý quỹ chung').trim() || 'CAKE • Quản lý quỹ chung';
  if (isTeleAdmin) {
    return [
      `👑 <b>THÔNG BÁO THAY ĐỔI PHÂN QUYỀN</b>`,
      `━━━━━━━━━━━━━━━━━━━━`,
      ``,
      `Tài khoản của bạn trên hệ thống <b>${escapeHtml(brandName)}</b> đã được nâng cấp lên vai trò <b>Quản trị viên (Tele Admin)</b>.`,
      ``,
      `• Không giới hạn số quỹ và tần suất quét.`,
      `• Gõ <code>/config</code> để mở Web Dashboard với toàn quyền quản trị.`,
      `• Có quyền quản lý người dùng và cài đặt hệ thống.`,
    ].join('\n');
  }
  return [
    `ℹ️ <b>THÔNG BÁO THAY ĐỔI PHÂN QUYỀN</b>`,
    `━━━━━━━━━━━━━━━━━━━━`,
    ``,
    `Vai trò tài khoản của bạn trên hệ thống <b>${escapeHtml(brandName)}</b> đã được chuyển về <b>Người dùng tiêu chuẩn (User)</b>.`,
    ``,
    `Các quỹ và dữ liệu cá nhân của bạn vẫn được giữ nguyên.`,
  ].join('\n');
}

export async function notifyUserAccountChange(env, targetChatId, options = {}) {
  const cid = String(targetChatId || '').trim();
  if (!cid || !/^-?\d+$/.test(cid)) return { ok: false, error: 'Invalid chat_id' };
  const text = options.type === 'role'
    ? buildRoleChangeNotification(options)
    : buildQuotaChangeNotification(options);
  try {
    await sendMessage(env, cid, text, { noCloseButton: true });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || 'Send failed' };
  }
}

function formatQuotaSummary(u) {
  const maxStr = (u.max_sources === -1 || u.max_sources === 0)
    ? 'Không giới hạn'
    : (u.max_sources ? `${u.max_sources} quỹ` : 'Mặc định (3 quỹ)');
  const minStr = u.min_scan_interval ? `≥${u.min_scan_interval}p` : '≥10p (Mặc định)';
  return `${maxStr} · ${minStr}`;
}

async function handleAdminUsersCommand(env, chatId, fromUser, deps, editMessageId = null) {
  const fromId = fromUser?.id ? String(fromUser.id) : String(chatId);
  const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
  if (!isAdmin) {
    await sendMessage(env, chatId, '⛔ Lệnh này chỉ dành cho Quản trị viên (Admin).');
    return;
  }
  const users = typeof deps.listBotUsers === 'function' ? await deps.listBotUsers(env) : [];
  if (!users.length) {
    await sendMessage(env, chatId, '📭 Chưa có user nào trong hệ thống.');
    return;
  }
  const shown = users.slice(0, 12);
  const lines = [`👥 <b>Danh sách Bot Users (${shown.length}/${users.length}):</b>`];
  const buttons = [];
  for (const u of shown) {
    const name = escapeHtml(u.full_name || u.chat_title || (u.username ? `@${u.username}` : `Chat ${u.chat_id}`));
    const blocked = Number(u.is_blocked || 0) === 1 ? ' 🚫' : '';
    lines.push(`• <b>${name}</b>${blocked} (<code>${escapeHtml(u.chat_id)}</code>) — ${Number(u.sources_count || 0)} quỹ • <i>${formatQuotaSummary(u)}</i>`);
    buttons.push([{ text: `⚡ Nâng cấp: ${name.slice(0, 22)} (${u.chat_id})`, callback_data: `quota:pick:${u.chat_id}` }]);
  }
  const opts = { reply_markup: { inline_keyboard: buttons } };
  if (editMessageId) await editMessageText(env, chatId, editMessageId, lines.join('\n'), opts);
  else await sendMessage(env, chatId, lines.join('\n'), opts);
}

async function handleAdminUpgradeCommand(env, chatId, fromUser, rawArgs, deps) {
  const fromId = fromUser?.id ? String(fromUser.id) : String(chatId);
  const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
  if (!isAdmin) {
    await sendMessage(env, chatId, '⛔ Lệnh này chỉ dành cho Quản trị viên (Admin).');
    return;
  }
  const parts = String(rawArgs || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) {
    await sendMessage(
      env,
      chatId,
      '❗ Cú pháp: <code>/nangcap &lt;chat_id&gt; &lt;số_quỹ|unlimited|default&gt; [min_phút]</code>\nVí dụ: <code>/nangcap 123456789 10 5</code> hoặc <code>/nangcap 123456789 unlimited 1</code>'
    );
    return;
  }
  const targetChatId = parts[0];
  const rawMax = parts[1].toLowerCase();
  const rawMin = parts[2] ? parts[2].toLowerCase() : null;
  let maxSources;
  if (['unlimited', 'khonggioihan', 'vo_han', '-1'].includes(rawMax)) maxSources = -1;
  else if (['default', 'macdinh'].includes(rawMax)) maxSources = null;
  else if (/^\d+$/.test(rawMax)) maxSources = Number(rawMax);
  else {
    await sendMessage(env, chatId, '❌ Tham số số quỹ không hợp lệ. Dùng số nguyên, <code>unlimited</code> hoặc <code>default</code>.');
    return;
  }
  let minScanInterval;
  if (rawMin === null) minScanInterval = rawMax === 'default' ? null : undefined;
  else if (['default', 'macdinh'].includes(rawMin)) minScanInterval = null;
  else if (/^\d+$/.test(rawMin)) minScanInterval = Math.max(1, Number(rawMin));
  else {
    await sendMessage(env, chatId, '❌ Tham số số phút tối thiểu không hợp lệ.');
    return;
  }
  const updated = await deps.updateBotUserQuota(env, targetChatId, { maxSources, minScanInterval });
  let notifyNote = '';
  if (String(targetChatId) !== String(chatId)) {
    const appName = typeof deps.getAppName === 'function' ? await deps.getAppName(env) : 'CAKE • Quản lý quỹ chung';
    const nRes = await notifyUserAccountChange(env, targetChatId, {
      type: 'quota',
      maxSources: updated?.max_sources ?? maxSources,
      minScanInterval: updated?.min_scan_interval ?? minScanInterval,
      appName,
    });
    if (nRes.ok) notifyNote = ' (đã gửi thông báo cho user)';
  }
  await sendMessage(
    env,
    chatId,
    `✅ Đã cập nhật giới hạn cho <code>${escapeHtml(targetChatId)}</code>: <b>${formatQuotaSummary(updated || {})}</b>${notifyNote}.`
  );
}

export async function handleTelegramWebhook(request, env, ctx, deps = {}) {
  if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });

  const expectedSecret = typeof deps.getWebhookSecret === 'function'
    ? await deps.getWebhookSecret(env)
    : env.TELEGRAM_WEBHOOK_SECRET;
  if (!expectedSecret || !String(expectedSecret).trim()) {
    return new Response('Telegram Webhook Not Configured', { status: 503 });
  }
  const incomingSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
  if (!timingSafeEqual(incomingSecret, String(expectedSecret))) {
    return new Response('Unauthorized', { status: 401 });
  }

  let update;
  try {
    update = await request.json();
  } catch {
    return new Response('Bad Request', { status: 400 });
  }

  const updateId = update?.update_id;
  if (Number.isInteger(updateId)) {
    const nowMs = Date.now();
    const seenAt = recentTelegramUpdateIds.get(updateId);
    if (seenAt && nowMs - seenAt < TELEGRAM_UPDATE_DEDUP_TTL_MS) {
      return new Response('OK', { status: 200 });
    }
    if (typeof deps.claimTelegramUpdate === 'function') {
      const claimed = await deps.claimTelegramUpdate(env, updateId).catch(() => true);
      if (claimed === false) {
        return new Response('OK', { status: 200 });
      }
    }
    recentTelegramUpdateIds.set(updateId, nowMs);
    if (recentTelegramUpdateIds.size > 2000) {
      for (const [k, ts] of recentTelegramUpdateIds) {
        if (nowMs - ts >= TELEGRAM_UPDATE_DEDUP_TTL_MS || recentTelegramUpdateIds.size > 1500) {
          recentTelegramUpdateIds.delete(k);
        }
      }
    }
  }

  const processUpdate = async () => {
    if (update?.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message?.chat?.id;
      const messageId = cq.message?.message_id;
      const data = cq.data || '';
      const botToken = await getTelegramBotToken(env);
      if (botToken) {
        await fetch(`${TELEGRAM_API_BASE}/bot${botToken}/answerCallbackQuery`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ callback_query_id: cq.id }),
        }).catch(() => {});
      }
      if (!chatId) return;
      if (data === 'ui:close' || data.startsWith('ui:close:')) {
        const triggerMsgId = data.startsWith('ui:close:') ? Number(data.slice('ui:close:'.length)) : 0;
        if (messageId) await deleteMessage(env, chatId, messageId).catch(() => {});
        if (Number.isInteger(triggerMsgId) && triggerMsgId > 0) {
          await deleteMessage(env, chatId, triggerMsgId).catch(() => {});
        }
        return;
      }
      if (typeof deps.touchBotUser === 'function') {
        await deps.touchBotUser(env, { chat: cq.message.chat, from: cq.from, lastCommand: data }).catch(() => {});
      }
      if (typeof deps.isBotUserBlocked === 'function' && (await deps.isBotUserBlocked(env, String(chatId)))) {
        return;
      }

      const chatKey = String(chatId);
      const prevTrigger = activeTriggerMsgByChat.get(chatKey);
      const inheritedTriggerId = extractCloseTriggerId(cq.message?.reply_markup);
      if (inheritedTriggerId) activeTriggerMsgByChat.set(chatKey, inheritedTriggerId);

      try {
        if (data.startsWith('tx:refresh:')) {
          const txId = Number(data.slice('tx:refresh:'.length));
          const isAdmin = typeof deps.isTelegramAdmin === 'function'
            ? await deps.isTelegramAdmin(env, cq.from?.id ? String(cq.from.id) : String(chatId))
            : false;
          const found = typeof deps.getTransactionForChat === 'function'
            ? await deps.getTransactionForChat(env, txId, String(chatId), isAdmin)
            : null;
          if (!found?.tx) {
            await sendMessage(env, chatId, `❌ Không tìm thấy giao dịch #${txId} hoặc bạn không có quyền xem.`);
          } else {
            const rendered = formatTransactionAlertMessage(found.source, found.tx, null);
            await editMessageText(env, chatId, messageId, rendered.text, {
              reply_markup: rendered.reply_markup,
            });
          }
        } else if (data.startsWith('tx:note:')) {
          const txId = Number(data.slice('tx:note:'.length));
          const grpCheck = await canEditGroupChat(env, cq.message.chat, cq.from, deps);
          if (!grpCheck.allowed) {
            await sendMessage(env, chatId, '🔒 Chỉ <b>Chủ nhóm (Owner)</b> hoặc <b>Quản trị viên nhóm</b> mới có quyền thêm/sửa ghi chú giao dịch của nhóm.');
          } else {
            const isAdmin = typeof deps.isTelegramAdmin === 'function'
              ? await deps.isTelegramAdmin(env, cq.from?.id ? String(cq.from.id) : String(chatId))
              : false;
            const found = typeof deps.getTransactionForChat === 'function'
              ? await deps.getTransactionForChat(env, txId, String(chatId), isAdmin)
              : null;
            if (!found?.tx) {
              await sendMessage(env, chatId, `❌ Không tìm thấy giao dịch #${txId} hoặc bạn không có quyền chỉnh sửa.`);
            } else {
              const curNote = found.tx.note ? `\n📌 Ghi chú hiện tại: <i>${escapeHtml(found.tx.note)}</i>` : '';
              const promptRows = [];
              if (found.tx.note) {
                promptRows.push([{ text: '🗑 Xóa ghi chú', callback_data: `tx:clearnote:${txId}:${messageId}` }]);
              }
              const sentPrompt = await sendMessage(
                env,
                chatId,
                `📝 <b>Nhập ghi chú cho giao dịch #${txId}</b> (${escapeHtml(formatVND(Math.abs(Number(found.tx.amount || 0))))})${curNote}\n\nGửi nội dung ghi chú mới ở tin nhắn tiếp theo (gõ <code>/empty</code> để xóa ghi chú, <code>/cancel</code> để hủy).`,
                { reply_markup: { inline_keyboard: promptRows } }
              );
              if (typeof deps.savePendingInput === 'function') {
                await deps.savePendingInput(env, String(chatId), {
                  type: 'tx_note',
                  txId,
                  alertMessageId: messageId,
                  promptMessageId: sentPrompt?.message_id || null,
                  userId: cq.from?.id ? String(cq.from.id) : null,
                });
              }
            }
          }
        } else if (data.startsWith('tx:clearnote:')) {
          const parts = data.split(':');
          const txId = Number(parts[2]);
          const alertMsgId = Number(parts[3] || 0);
          const grpCheck = await canEditGroupChat(env, cq.message.chat, cq.from, deps);
          if (!grpCheck.allowed) {
            await sendMessage(env, chatId, '🔒 Chỉ <b>Chủ nhóm (Owner)</b> hoặc <b>Quản trị viên nhóm</b> mới có quyền xóa ghi chú giao dịch của nhóm.');
          } else {
            const isAdmin = typeof deps.isTelegramAdmin === 'function'
              ? await deps.isTelegramAdmin(env, cq.from?.id ? String(cq.from.id) : String(chatId))
              : false;
            const found = typeof deps.getTransactionForChat === 'function'
              ? await deps.getTransactionForChat(env, txId, String(chatId), isAdmin)
              : null;
            if (found?.tx && typeof deps.updateTransactionNote === 'function') {
              await deps.updateTransactionNote(env, txId, '');
              if (typeof deps.clearPendingInput === 'function') {
                await deps.clearPendingInput(env, String(chatId)).catch(() => {});
              }
              if (alertMsgId > 0) {
                const updatedTx = { ...found.tx, note: '' };
                const rendered = formatTransactionAlertMessage(found.source, updatedTx, null);
                await editMessageText(env, chatId, alertMsgId, rendered.text, {
                  reply_markup: rendered.reply_markup,
                });
              }
              if (messageId) await deleteMessage(env, chatId, messageId).catch(() => {});
            }
          }
        } else if (data === 'cmd:menu') await handleMenu(env, chatId, deps, cq.from?.id, messageId);
        else if (data === 'cmd:list') await handleListConfig(env, chatId, deps);
        else if (data === 'cmd:status') await handleStatus(env, chatId, deps, cq.from);
        else if (data === 'cmd:scan') await handleScan(env, chatId, deps);
        else if (data === 'cmd:config') await handleConfig(request, env, cq.message.chat, cq.from, deps);
        else if (data === 'cmd:help') {
          const isAdmin = typeof deps.isTelegramAdmin === 'function'
            ? await deps.isTelegramAdmin(env, cq.from?.id ? String(cq.from.id) : String(chatId))
            : false;
          await handleHelpCommand(env, chatId, isAdmin, typeof deps.getAppName === 'function' ? await deps.getAppName(env) : 'CAKE • Quản lý quỹ chung');
        }
        else if (data === 'cmd:report_menu') {
          await sendReportMenu(env, chatId, messageId);
        } else if (data === 'cmd:report_by_fund') {
          const sources = await deps.getSourcesStatus(env, String(chatId));
          if (!sources || !sources.length) {
            await sendMessage(env, chatId, '📭 Chưa có quỹ nào.');
          } else {
            const rows = sources.map((s) => ([
              { text: getSourceButtonText(s), callback_data: `cmd:report_fund:${getSourceRef(s)}` },
            ]));
            rows.push([{ text: '⬅️ Quay lại Báo cáo', callback_data: 'cmd:report_menu' }]);
            await editMessageText(env, chatId, messageId, '🏦 <b>Chọn quỹ cần xem báo cáo Thu/Chi:</b>', {
              reply_markup: { inline_keyboard: rows },
            });
          }
        } else if (data.startsWith('cmd:report_fund:')) {
          const sid = data.split(':')[2];
          const src = typeof deps.getSource === 'function' ? await deps.getSource(env, sid, String(chatId), buildLookupOpts(sid, true)).catch(() => null) : null;
          const fundLabel = src ? `${getSourceTag(src)} ${escapeHtml(src.alias_name || src.encoded_id)}` : `#${escapeHtml(sid)}`;
          await editMessageText(env, chatId, messageId, `📊 <b>Chọn kỳ báo cáo cho quỹ ${fundLabel}:</b>`, {
            reply_markup: {
              inline_keyboard: [
                [
                  { text: '📅 Hôm nay', callback_data: `cmd:report:today:${sid}` },
                  { text: '🗓 Tuần này', callback_data: `cmd:report:week:${sid}` },
                ],
                [
                  { text: '📆 Tháng này', callback_data: `cmd:report:month:${sid}` },
                  { text: '🗓 Năm nay', callback_data: `cmd:report:year:${sid}` },
                ],
                [{ text: '📦 Tất cả GD của quỹ', callback_data: `cmd:report:all:${sid}` }],
                [{ text: '⬅️ Chọn quỹ khác', callback_data: 'cmd:report_by_fund' }],
              ],
            },
          });
        } else if (data === 'cmd:chart_menu') {
          await sendChartMenu(env, chatId, messageId);
        } else if (data === 'cmd:chart_by_fund') {
          const sources = await deps.getSourcesStatus(env, String(chatId));
          if (!sources || !sources.length) {
            await sendMessage(env, chatId, '📭 Chưa có quỹ nào.');
          } else {
            const rows = sources.map((s) => ([
              { text: getSourceButtonText(s), callback_data: `cmd:chart_fund:${getSourceRef(s)}` },
            ]));
            rows.push([{ text: '⬅️ Quay lại Biểu đồ', callback_data: 'cmd:chart_menu' }]);
            await editMessageText(env, chatId, messageId, '🏦 <b>Chọn quỹ cần vẽ biểu đồ PNG:</b>', {
              reply_markup: { inline_keyboard: rows },
            });
          }
        } else if (data.startsWith('cmd:chart_fund:')) {
          const sid = data.split(':')[2];
          const src = typeof deps.getSource === 'function' ? await deps.getSource(env, sid, String(chatId), buildLookupOpts(sid, true)).catch(() => null) : null;
          const fundLabel = src ? `${getSourceTag(src)} ${escapeHtml(src.alias_name || src.encoded_id)}` : `#${escapeHtml(sid)}`;
          await editMessageText(env, chatId, messageId, `📈 <b>Chọn kỳ vẽ biểu đồ cho quỹ ${fundLabel}:</b>`, {
            reply_markup: {
              inline_keyboard: [
                [
                  { text: '🗓 Tuần này', callback_data: `cmd:bieudo:week:${sid}` },
                  { text: '📆 Tháng này', callback_data: `cmd:bieudo:month:${sid}` },
                ],
                [
                  { text: '🗓 Năm nay', callback_data: `cmd:bieudo:year:${sid}` },
                  { text: '📦 Tất cả GD của quỹ', callback_data: `cmd:bieudo:all:${sid}` },
                ],
                [{ text: '⬅️ Chọn quỹ khác', callback_data: 'cmd:chart_by_fund' }],
              ],
            },
          });
        } else if (data === 'cmd:import_help') {
          await sendImportGuide(env, chatId, deps);
        } else if (data === 'cmd:share_menu') {
          await sendShareMenu(env, chatId, messageId);
        } else if (data === 'cmd:share_pick_fund') {
          const sources = await deps.getSourcesStatus(env, String(chatId));
          if (!sources || !sources.length) {
            await sendMessage(env, chatId, '📭 Chưa có quỹ nào để chia sẻ.');
          } else {
            const rows = sources.map((s) => ([
              { text: getSourceButtonText(s), callback_data: `cmd:share_new:${getSourceRef(s)}` },
            ]));
            rows.push([{ text: '⬅️ Quay lại Chia sẻ', callback_data: 'cmd:share_menu' }]);
            await editMessageText(env, chatId, messageId, '🏦 <b>Chọn quỹ cần tạo link chia sẻ:</b>', {
              reply_markup: { inline_keyboard: rows },
            });
          }
        } else if (data.startsWith('cmd:share_new:')) {
          const rawScope = data.slice('cmd:share_new:'.length) || 'all';
          const fromCard = rawScope.endsWith(':card');
          const scope = (fromCard ? rawScope.slice(0, -':card'.length) : rawScope) || 'all';
          let scopeLabel = null;
          if (scope !== 'all' && typeof deps.getSource === 'function') {
            const src = await deps.getSource(env, scope, String(chatId), buildLookupOpts(scope, true)).catch(() => null);
            if (src) scopeLabel = `Quỹ ${getSourceTag(src)} ${escapeHtml(src.alias_name || src.encoded_id)}`;
          }
          await sendShareExpiryMenu(env, chatId, scope, messageId, fromCard, scopeLabel);
        } else if (data.startsWith('cmd:share_create:')) {
          const parts = data.split(':');
          const scope = parts[2] || 'all';
          const ttlKey = parts[3] || '7d';
          await handleShareCreate(request, env, chatId, cq.from, scope, ttlKey, deps, messageId, cq.message?.chat, buildLookupOpts(scope, scope !== 'all'));
        } else if (data === 'cmd:share_list') {
          await handleShareList(env, chatId, cq.from, deps, messageId);
        } else if (data.startsWith('cmd:share_alias:')) {
          const shareId = data.slice('cmd:share_alias:'.length);
          const grpCheck = await canEditGroupChat(env, cq.message?.chat, cq.from, deps);
          if (!grpCheck.allowed) {
            await sendMessage(env, chatId, '🔒 Chỉ <b>Chủ nhóm (Owner)</b> hoặc <b>Quản trị viên nhóm</b> mới có quyền chỉnh sửa alias link chia sẻ của nhóm.');
          } else {
            const fromId = cq.from?.id ? String(cq.from.id) : String(chatId);
            const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
            const shareItem = typeof deps.getShareLinkById === 'function' ? await deps.getShareLinkById(env, shareId) : null;
            if (shareItem && !isAdmin && String(shareItem.created_by_chat_id) !== String(chatId)) {
              await sendMessage(env, chatId, '⛔ Bạn không có quyền chỉnh sửa alias cho link chia sẻ này.');
            } else if (shareItem && Number(shareItem.revoked || 0) === 1) {
              await sendMessage(env, chatId, '❌ Không thể đặt alias cho link đã thu hồi.');
            } else {
              const curAliasLine = shareItem?.alias ? `<code>/${escapeHtml(shareItem.alias)}</code>` : '<i>Chưa đặt</i>';
              const promptRes = await sendMessage(
                env,
                chatId,
                `✏️ <b>Đặt đường dẫn rút gọn (Alias)</b>\n` +
                `• Link: <b>${escapeHtml(shareItem?.title || shareId)}</b>\n` +
                `• Alias hiện tại: ${curAliasLine}\n\n` +
                `👉 Nhắn tên path muốn đặt (VD: <code>quy-occ</code> — 3–50 ký tự gồm chữ thường, số, <code>-</code>, <code>_</code>).\n` +
                `• Gõ <code>/empty</code> để xóa alias.\n` +
                `• Gõ <code>/cancel</code> để hủy.`,
                { reply_markup: { inline_keyboard: [] } }
              );
              if (typeof deps.savePendingInput === 'function') {
                await deps.savePendingInput(env, String(chatId), {
                  type: 'share_alias',
                  shareId,
                  userId: fromId,
                  promptMessageId: promptRes?.message_id || null,
                });
              }
            }
          }
        } else if (data.startsWith('cmd:share_announce:')) {
          const shareId = data.slice('cmd:share_announce:'.length);
          const fromId = cq.from?.id ? String(cq.from.id) : String(chatId);
          const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
          const shareItem = typeof deps.getShareLinkById === 'function' ? await deps.getShareLinkById(env, shareId) : null;
          const nowSec = Math.floor(Date.now() / 1000);
          if (!shareItem) {
            await sendMessage(env, chatId, '❌ Không tìm thấy link chia sẻ.');
          } else if (!isAdmin && String(shareItem.created_by_chat_id) !== String(chatId)) {
            await sendMessage(env, chatId, '⛔ Bạn không có quyền gửi thông báo cho link chia sẻ này.');
          } else if (Number(shareItem.revoked || 0) === 1 || (Number(shareItem.expires_at || 0) > 0 && Number(shareItem.expires_at) <= nowSec)) {
            await sendMessage(env, chatId, '❌ Link chia sẻ đã thu hồi hoặc hết hạn.');
          } else if (!shareItem.alias) {
            await sendMessage(env, chatId, '⚠️ Link chia sẻ này chưa có alias. Vui lòng đặt alias trước khi gửi thông báo.');
          } else {
            let aliasUrl = `/${shareItem.alias}`;
            if (shareItem.share_url) {
              try {
                aliasUrl = `${new URL(shareItem.share_url).origin}/${shareItem.alias}`;
              } catch {}
            }
            const appName = typeof deps.getAppName === 'function' ? await deps.getAppName(env) : 'CAKE • Quản lý quỹ chung';
            const announcementText = buildFormalShareAnnouncement({
              title: shareItem.title,
              aliasUrl,
              appName,
              expiresAt: shareItem.expires_at,
            });
            await sendMessage(env, chatId, announcementText, {
              disable_web_page_preview: true,
              noCloseButton: true,
              reply_markup: {
                inline_keyboard: [[{ text: '📊 Mở trang sao kê quỹ', url: aliasUrl }]],
              },
            });
          }
        } else if (data.startsWith('cmd:share_revoke:')) {
          const shareId = data.slice('cmd:share_revoke:'.length);
          const grpCheck = await canEditGroupChat(env, cq.message?.chat, cq.from, deps);
          if (!grpCheck.allowed) {
            await sendMessage(env, chatId, '🔒 Chỉ <b>Chủ nhóm (Owner)</b> hoặc <b>Quản trị viên nhóm</b> mới có quyền thu hồi link chia sẻ của nhóm.');
          } else {
            const fromId = cq.from?.id ? String(cq.from.id) : String(chatId);
            const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
            await deps.revokeShareLink(env, shareId, { chatId: String(chatId), isAdmin });
            await handleShareList(env, chatId, cq.from, deps, messageId);
          }
        } else if (data.startsWith('cmd:share_delete:')) {
          const shareId = data.slice('cmd:share_delete:'.length);
          const grpCheck = await canEditGroupChat(env, cq.message?.chat, cq.from, deps);
          if (!grpCheck.allowed) {
            await sendMessage(env, chatId, '🔒 Chỉ <b>Chủ nhóm (Owner)</b> hoặc <b>Quản trị viên nhóm</b> mới có quyền xóa link chia sẻ của nhóm.');
          } else {
            const fromId = cq.from?.id ? String(cq.from.id) : String(chatId);
            const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
            if (typeof deps.deleteShareLink === 'function') {
              await deps.deleteShareLink(env, shareId, { chatId: String(chatId), isAdmin });
            }
            await handleShareList(env, chatId, cq.from, deps, messageId);
          }
        } else if (data === 'cmd:share_revoke_all') {
          const fromId = cq.from?.id ? String(cq.from.id) : String(chatId);
          const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
          if (!isAdmin) {
            await sendMessage(env, chatId, '⛔ Chỉ Tele Admin mới có quyền thu hồi toàn bộ link.');
          } else {
            await deps.revokeAllShareLinks(env);
            await editMessageText(env, chatId, messageId, '🚨 Đã thu hồi toàn bộ link chia sẻ đang hoạt động.', {
              reply_markup: { inline_keyboard: [[{ text: '⬅️ Quay lại Chia sẻ', callback_data: 'cmd:share_menu' }]] },
            });
          }
        } else if (data.startsWith('imp:fund:')) {
          const rawSid = data.slice('imp:fund:'.length);
          const sid = isNumericRef(rawSid) ? Number(rawSid) : rawSid;
          const pending = await deps.getPendingImport(env, String(chatId));
          if (!pending) {
            await editMessageText(env, chatId, messageId, '⏳ Phiên import đã hết hạn hoặc đã xử lý. Vui lòng gửi lại file CSV.');
          } else {
            const fromId = cq.from?.id ? String(cq.from.id) : String(chatId);
            const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
            const res = await deps.importCsvToSource(env, { chatId: String(chatId), isAdmin, sourceId: sid, csvText: pending.csvText, byId: isNumericRef(rawSid) });
            await deps.clearPendingImport(env, String(chatId));
            await editMessageText(
              env,
              chatId,
              messageId,
              `✅ <b>Import CSV hoàn tất!</b>\n` +
              `• File: <code>${escapeHtml(pending.fileName)}</code>\n` +
              `• Quỹ: <b>${getSourceTag(res.source)} ${escapeHtml(res.source.alias_name || res.source.encoded_id)}</b>\n` +
              `• Hợp lệ: <b>${res.total_received}</b> | Thêm mới: <b>${res.inserted_count}</b> | Bỏ qua trùng: <b>${res.skipped_duplicates}</b>`
            );
          }
        } else if (data === 'imp:cancel') {
          await deps.clearPendingImport(env, String(chatId));
          await editMessageText(env, chatId, messageId, '👌 Đã hủy phiên import CSV.');
        } else if (data === 'cmd:export_menu') {
          await sendExportMenu(env, chatId, messageId);
        } else if (data === 'cmd:xuat_by_fund') {
          const sources = await deps.getSourcesStatus(env, String(chatId));
          if (!sources || !sources.length) {
            await sendMessage(env, chatId, '📭 Chưa có quỹ nào để xuất.');
          } else {
            const rows = sources.map((s) => ([
              { text: getSourceButtonText(s), callback_data: `cmd:xuat_fund:${getSourceRef(s)}` },
            ]));
            rows.push([{ text: '⬅️ Quay lại Xuất CSV', callback_data: 'cmd:export_menu' }]);
            await editMessageText(env, chatId, messageId, '🏦 <b>Chọn quỹ cần xuất file CSV:</b>', {
              reply_markup: { inline_keyboard: rows },
            });
          }
        } else if (data.startsWith('cmd:xuat_fund:')) {
          const parts = data.split(':');
          const sid = parts[2];
          const fromCard = parts[3] === 'card';
          const markup = {
            inline_keyboard: [
              [
                { text: '📅 Hôm nay', callback_data: `cmd:xuat:today:${sid}` },
                { text: '📆 Tháng này', callback_data: `cmd:xuat:month:${sid}` },
              ],
              [
                { text: '🗓 Năm nay', callback_data: `cmd:xuat:year:${sid}` },
                { text: '📦 Tất cả GD của quỹ', callback_data: `cmd:xuat:all:${sid}` },
              ],
              [fromCard
                ? { text: '⬅️ Quay lại thẻ quỹ', callback_data: `cfg:card:${sid}` }
                : { text: '⬅️ Chọn quỹ khác', callback_data: 'cmd:xuat_by_fund' }],
            ],
          };
          const src = typeof deps.getSource === 'function' ? await deps.getSource(env, sid, String(chatId), buildLookupOpts(sid, true)).catch(() => null) : null;
          const fundLabel = src ? `${getSourceTag(src)} ${escapeHtml(src.alias_name || src.encoded_id)}` : `#${escapeHtml(sid)}`;
          const msgText = `📥 <b>Chọn kỳ xuất CSV cho quỹ ${fundLabel}:</b>`;
          if (messageId) await editMessageText(env, chatId, messageId, msgText, { reply_markup: markup });
          else await sendMessage(env, chatId, msgText, { reply_markup: markup });
        } else if (data === 'cmd:pause_menu') {
          await editMessageText(env, chatId, messageId, '⏯ <b>Điều khiển quét &amp; thông báo toàn bộ quỹ:</b>', {
            reply_markup: {
              inline_keyboard: [
                [
                  { text: '⏸ Tạm dừng toàn bộ', callback_data: 'cmd:pause' },
                  { text: '▶️ Bật lại toàn bộ', callback_data: 'cmd:resume' },
                ],
                [{ text: '⬅️ Quay lại Menu', callback_data: 'cmd:menu' }],
              ],
            },
          });
        }
        else if (data === 'cmd:pause') await handlePauseResume(env, chatId, true, deps);
        else if (data === 'cmd:resume') await handlePauseResume(env, chatId, false, deps);
        else if (data.startsWith('cmd:report:')) {
          const parts = data.split(':');
          const p = parts[2] || 'today';
          const sid = parts[3] && parts[3] !== 'all' ? parts[3] : '';
          await handlePeriodReport(env, chatId, `${p} ${sid}`.trim(), deps, buildLookupOpts(sid, Boolean(sid)));
        } else if (data.startsWith('cmd:bieudo:')) {
          const parts = data.split(':');
          const p = parts[2] || 'month';
          const sid = parts[3] && parts[3] !== 'all' ? parts[3] : '';
          await handleChartCommand(env, chatId, `${p} ${sid}`.trim(), deps, buildLookupOpts(sid, Boolean(sid)));
        }
        else if (data.startsWith('cmd:xuat:')) {
          const parts = data.split(':');
          const p = parts[2] || 'month';
          const sid = parts[3] && parts[3] !== 'all' ? parts[3] : '';
          await handleExportCommand(env, chatId, `${p} ${sid}`.trim(), deps, buildLookupOpts(sid, Boolean(sid)));
        }
        else if (data === 'quota:list') {
          await handleAdminUsersCommand(env, chatId, cq.from, deps, messageId);
        } else if (data.startsWith('quota:pick:')) {
          const targetId = data.slice('quota:pick:'.length);
          const fromId = cq.from?.id ? String(cq.from.id) : String(chatId);
          const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
          if (!isAdmin) {
            await sendMessage(env, chatId, '⛔ Chỉ Quản trị viên mới có quyền nâng cấp.');
          } else {
            await editMessageText(env, chatId, messageId, `⚡ <b>Chọn gói giới hạn cho user <code>${escapeHtml(targetId)}</code>:</b>`, {
              reply_markup: {
                inline_keyboard: [
                  [{ text: '🔄 Mặc định (3 quỹ · ≥10 phút)', callback_data: `quota:set:${targetId}:def:def` }],
                  [{ text: '⭐ Nâng cấp: 5 quỹ · ≥5 phút', callback_data: `quota:set:${targetId}:5:5` }],
                  [{ text: '🚀 Nâng cấp: 10 quỹ · ≥3 phút', callback_data: `quota:set:${targetId}:10:3` }],
                  [{ text: '👑 Mở toàn bộ: Không giới hạn · ≥1 phút', callback_data: `quota:set:${targetId}:-1:1` }],
                  [{ text: '⬅️ Quay lại danh sách', callback_data: 'quota:list' }],
                ],
              },
            });
          }
        } else if (data.startsWith('quota:set:')) {
          const parts = data.split(':');
          const targetId = parts[2];
          const maxArg = parts[3];
          const minArg = parts[4];
          const fromId = cq.from?.id ? String(cq.from.id) : String(chatId);
          const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
          if (!isAdmin) {
            await sendMessage(env, chatId, '⛔ Chỉ Quản trị viên mới có quyền nâng cấp.');
          } else {
            const maxSources = maxArg === 'def' ? null : Number(maxArg);
            const minScanInterval = minArg === 'def' ? null : Number(minArg);
            const updated = await deps.updateBotUserQuota(env, targetId, { maxSources, minScanInterval });
            let notifyNote = '';
            if (String(targetId) !== String(chatId)) {
              const appName = typeof deps.getAppName === 'function' ? await deps.getAppName(env) : 'CAKE • Quản lý quỹ chung';
              const nRes = await notifyUserAccountChange(env, targetId, {
                type: 'quota',
                maxSources: updated?.max_sources ?? maxSources,
                minScanInterval: updated?.min_scan_interval ?? minScanInterval,
                appName,
              });
              if (nRes.ok) notifyNote = '\n📨 Đã gửi thông báo cập nhật cho người dùng.';
            }
            await editMessageText(
              env,
              chatId,
              messageId,
              `✅ Đã cập nhật giới hạn cho <code>${escapeHtml(targetId)}</code>: <b>${formatQuotaSummary(updated || {})}</b>${notifyNote}`,
              { reply_markup: { inline_keyboard: [[{ text: '⬅️ Quay lại danh sách', callback_data: 'quota:list' }]] } }
            );
          }
        } else if (data.startsWith('cfg:')) {
          const [, action, idStr, val] = data.split(':');
          const lookupOpts = buildLookupOpts(idStr, true);
          const id = isNumericRef(idStr) ? Number(idStr) : idStr;
          if (EDIT_CFG_ACTIONS.has(action)) {
            const grpCheck = await canEditGroupChat(env, cq.message?.chat, cq.from, deps);
            if (!grpCheck.allowed) {
              await answerCallbackQuery(env, cq.id, '🔒 Chỉ Chủ nhóm hoặc Quản trị viên nhóm mới có quyền chỉnh sửa.', true);
              return new Response('OK', { status: 200 });
            }
          }
          if (action === 'edit_url') {
            const cur = await deps.getSource(env, id, String(chatId), lookupOpts);
            if (!cur) {
              await sendMessage(env, chatId, `❌ Không tìm thấy quỹ #${escapeHtml(String(id))}.`);
            } else {
              if (typeof deps.savePendingInput === 'function') {
                await deps.savePendingInput(env, String(chatId), { type: 'edit_url', sourceId: getSourceRef(cur), byId: !cur.code, userId: cq.from?.id ? String(cq.from.id) : null }).catch(() => {});
              }
              await sendMessage(
                env,
                chatId,
                `🔗 <b>Cập nhật link sao kê mới cho quỹ ${getSourceTag(cur)} (${escapeHtml(cur.alias_name || cur.encoded_id)})</b>\nHãy dán link sao kê Cake mới (<code>https://statement.cake.vn/view?encoded_id=...</code>) vào đây.\n<i>Gõ /cancel để hủy bỏ.</i>`
              );
            }
          } else if (action === 'card') {
            const cur = await deps.getSource(env, id, String(chatId), lookupOpts);
            if (cur) {
              const card = formatSourceCard(cur);
              await editMessageText(env, chatId, messageId, card.text, { reply_markup: card.reply_markup });
            }
          } else if (action === 'toggle') {
            const cur = await deps.getSource(env, id, String(chatId), lookupOpts);
            if (cur) {
              const updated = await deps.updateSource(env, cur.id, String(chatId), { isActive: !cur.is_active }, { byId: true });
              const card = formatSourceCard({ ...updated, tx_count: cur.tx_count });
              await editMessageText(env, chatId, messageId, card.text, { reply_markup: card.reply_markup });
            }
          } else if (action === 'notify') {
            const cur = await deps.getSource(env, id, String(chatId), lookupOpts);
            if (cur) {
              const nextNotify = Number(cur.notify_enabled ?? 1) === 0;
              const updated = await deps.updateSource(env, cur.id, String(chatId), { notifyEnabled: nextNotify }, { byId: true });
              const card = formatSourceCard({ ...updated, tx_count: cur.tx_count });
              await editMessageText(env, chatId, messageId, card.text, { reply_markup: card.reply_markup });
            }
          } else if (action === 'interval_menu') {
            const cur = await deps.getSource(env, id, String(chatId), lookupOpts);
            if (cur) {
              const fromId = cq.from?.id ? String(cq.from.id) : String(chatId);
              const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
              const quota = typeof deps.getUserQuota === 'function'
                ? await deps.getUserQuota(env, String(chatId), isAdmin)
                : { minScanInterval: isAdmin ? 1 : 10 };
              const m = formatIntervalMenu(cur, quota.minScanInterval);
              await editMessageText(env, chatId, messageId, m.text, { reply_markup: m.reply_markup });
            }
          } else if (action === 'interval') {
            const cur = await deps.getSource(env, id, String(chatId), lookupOpts);
            if (cur) {
              const fromId = cq.from?.id ? String(cq.from.id) : String(chatId);
              const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
              const quota = typeof deps.getUserQuota === 'function'
                ? await deps.getUserQuota(env, String(chatId), isAdmin)
                : { minScanInterval: isAdmin ? 1 : 10 };
              const reqMin = Number(val);
              if (!Number.isInteger(reqMin) || reqMin < 1 || reqMin > 1440) {
                await sendMessage(env, chatId, '⚠️ Tần suất quét không hợp lệ (1–1440 phút).');
              } else if (!isAdmin && reqMin < quota.minScanInterval) {
                await sendMessage(env, chatId, `⚠️ Tần suất quét tối thiểu của bạn là <b>${quota.minScanInterval} phút</b>.`);
              } else {
                const updated = await deps.updateSource(env, cur.id, String(chatId), { scanIntervalMinutes: reqMin }, { byId: true });
                const card = formatSourceCard({ ...updated, tx_count: cur.tx_count });
                await editMessageText(env, chatId, messageId, card.text, { reply_markup: card.reply_markup });
              }
            }
          } else if (action === 'loc_menu') {
            const cur = await deps.getSource(env, id, String(chatId), lookupOpts);
            if (cur) {
              const m = formatFilterMenu(cur);
              await editMessageText(env, chatId, messageId, m.text, { reply_markup: m.reply_markup });
            }
          } else if (action === 'type') {
            const cur = await deps.getSource(env, id, String(chatId), lookupOpts);
            if (cur && ['all', 'income', 'expense'].includes(String(val))) {
              const updated = await deps.updateSource(env, cur.id, String(chatId), { notifyType: String(val) }, { byId: true });
              const m = formatFilterMenu({ ...updated, tx_count: cur.tx_count });
              await editMessageText(env, chatId, messageId, m.text, { reply_markup: m.reply_markup });
            }
          } else if (action === 'min') {
            const cur = await deps.getSource(env, id, String(chatId), lookupOpts);
            const minVal = Number(val);
            if (cur && Number.isFinite(minVal) && minVal >= 0 && minVal <= 1e12) {
              const updated = await deps.updateSource(env, cur.id, String(chatId), { minAmount: Math.trunc(minVal) }, { byId: true });
              const m = formatFilterMenu({ ...updated, tx_count: cur.tx_count });
              await editMessageText(env, chatId, messageId, m.text, { reply_markup: m.reply_markup });
            }
          } else if (action === 'backfill') {
            await handleBackfillCommand(env, chatId, idStr, deps, lookupOpts);
          } else if (action === 'scan') {
            const cur = typeof deps.getSource === 'function' ? await deps.getSource(env, id, String(chatId), lookupOpts).catch(() => null) : null;
            const label = cur ? `${getSourceTag(cur)} ${escapeHtml(cur.alias_name || cur.encoded_id)}` : `#${escapeHtml(String(id))}`;
            const res = await deps.scanOneSource(env, id, String(chatId), lookupOpts);
            await sendMessage(env, chatId, `✅ Quét xong quỹ <b>${label}</b>: +${res?.insertedCount || 0} giao dịch mới.`);
          } else if (action === 'del_confirm') {
            const cur = typeof deps.getSource === 'function' ? await deps.getSource(env, id, String(chatId), lookupOpts).catch(() => null) : null;
            const label = cur ? `${getSourceTag(cur)} ${escapeHtml(cur.alias_name || cur.encoded_id)}` : `#${escapeHtml(String(id))}`;
            await editMessageText(env, chatId, messageId, `⚠️ <b>Xác nhận xóa quỹ ${label}?</b>
Toàn bộ lịch sử giao dịch của quỹ này sẽ bị xóa.`, {
              reply_markup: {
                inline_keyboard: [
                  [
                    { text: '✅ Xác nhận xóa', callback_data: `cfg:del:${idStr}` },
                    { text: '❌ Hủy', callback_data: `cfg:card:${idStr}` },
                  ],
                ],
              },
            });
          } else if (action === 'del') {
            const cur = typeof deps.getSource === 'function' ? await deps.getSource(env, id, String(chatId), lookupOpts).catch(() => null) : null;
            const label = cur ? `${getSourceTag(cur)} ${escapeHtml(cur.alias_name || cur.encoded_id)}` : `#${escapeHtml(String(id))}`;
            await deps.deleteSource(env, id, String(chatId), lookupOpts);
            await editMessageText(env, chatId, messageId, `🗑 Đã xóa quỹ <b>${label}</b>.`);
          }
        }
      } catch (err) {
        console.error('Callback query error:', err);
        await sendMessage(env, chatId, `❌ Lỗi xử lý nút bấm: ${escapeHtml(err?.message || 'Không rõ')}`).catch(() => {});
      } finally {
        if (prevTrigger !== undefined) activeTriggerMsgByChat.set(chatKey, prevTrigger);
        else activeTriggerMsgByChat.delete(chatKey);
      }
      return;
    }

    const message = update?.message;
    if (!message?.chat?.id) return;
    if (!message?.text && !message?.document) return;

    const botUsername = typeof deps.getBotUsername === 'function' ? await deps.getBotUsername(env) : null;
    const parsed = message.text ? parseCommand(message.text, botUsername) : null;
    const chatId = message.chat.id;
    const msgChatKey = String(chatId);
    const prevMsgTrigger = activeTriggerMsgByChat.get(msgChatKey);
    if (Number.isInteger(Number(message.message_id)) && Number(message.message_id) > 0) {
      activeTriggerMsgByChat.set(msgChatKey, Number(message.message_id));
    }
    try {
    if (typeof deps.touchBotUser === 'function') {
      await deps.touchBotUser(env, {
        chat: message.chat,
        from: message.from,
        lastCommand: message.document ? 'document_import' : (parsed ? `/${parsed.command}` : 'text'),
      }).catch(() => {});
    }
    if (typeof deps.isBotUserBlocked === 'function' && (await deps.isBotUserBlocked(env, String(chatId)))) {
      if (message.chat.type === 'private') {
        await sendMessage(env, chatId, '🚫 Tài khoản của bạn đã bị quản trị viên tạm khóa quyền sử dụng bot.').catch(() => {});
      }
      return;
    }
    if (message.document) {
      try {
        await handleDocumentImport(env, message, deps);
      } catch (err) {
        console.error('Document import error:', err);
        await sendMessage(env, chatId, `❌ Lỗi xử lý file đính kèm: ${escapeHtml(err?.message || 'Không rõ')}`).catch(() => {});
      }
      return;
    }
    if (!parsed) {
      const trimmedText = message.text.trim();
      const menuCfg = typeof deps.getTelegramMenuConfig === 'function'
        ? await deps.getTelegramMenuConfig(env)
        : normalizeMenuConfig(null);
      const matchedBtn = (menuCfg.quick_menu || []).find((b) => b.label === trimmedText)
        || DEFAULT_QUICK_MENU.find((b) => b.label === trimmedText);
      if (!matchedBtn) {
        const pendingInput = typeof deps.getPendingInput === 'function'
          ? await deps.getPendingInput(env, String(chatId))
          : null;
        if (!pendingInput) return;
        const isMutationPending = ['add_source', 'rename_source', 'edit_url', 'share_alias', 'tx_note', 'import_csv'].includes(pendingInput.type);
        if (
          message.chat?.type !== 'private'
          && pendingInput.userId
          && String(message.from?.id || '') !== String(pendingInput.userId)
        ) {
          return;
        }
        if (isMutationPending && message.chat?.type !== 'private') {
          const grpPendingCheck = await canEditGroupChat(env, message.chat, message.from, deps);
          if (!grpPendingCheck.allowed) {
            await sendMessage(env, chatId, '🔒 Chỉ <b>Chủ nhóm (Owner)</b> hoặc <b>Quản trị viên nhóm</b> mới có quyền hoàn tất thao tác chỉnh sửa này.');
            return;
          }
        }
        if (typeof deps.clearPendingInput === 'function') {
          await deps.clearPendingInput(env, String(chatId)).catch(() => {});
        }
        try {
          if (pendingInput.type === 'add_source') {
            await handleAdd(env, message, trimmedText, deps);
          } else if (pendingInput.type === 'rename_source' && pendingInput.sourceId) {
            await handleRenameCommand(env, chatId, `${pendingInput.sourceId} ${trimmedText}`, deps);
          } else if (pendingInput.type === 'edit_url' && pendingInput.sourceId) {
            await handleLinkCommand(env, chatId, `${pendingInput.sourceId} ${trimmedText}`, deps, { byId: Boolean(pendingInput.byId) });
          } else if (pendingInput.type === 'search_tx') {
            await handleSearchCommand(env, chatId, trimmedText, deps);
          } else if (pendingInput.type === 'share_alias' && pendingInput.shareId) {
            if (typeof deps.updateShareLinkAlias === 'function') {
              const fromId = message.from?.id ? String(message.from.id) : String(chatId);
              const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromId) : false;
              try {
                const updated = await deps.updateShareLinkAlias(env, pendingInput.shareId, trimmedText, {
                  chatId: String(chatId),
                  isAdmin,
                });
                if (pendingInput.promptMessageId) {
                  await deleteMessage(env, chatId, pendingInput.promptMessageId).catch(() => {});
                }
                let shortUrl = updated?.share_url || '';
                if (updated?.alias && updated?.share_url) {
                  try {
                    shortUrl = `${new URL(updated.share_url).origin}/${updated.alias}`;
                  } catch {
                    shortUrl = `/${updated.alias}`;
                  }
                }
                await sendMessage(
                  env,
                  chatId,
                  `✅ <b>Đã cập nhật alias link chia sẻ!</b>\n` +
                  `• Phạm vi: <b>${escapeHtml(updated?.title || 'Public Link')}</b>\n` +
                  `• Đường dẫn mới: ${escapeHtml(shortUrl)}`,
                  {
                    disable_web_page_preview: true,
                    reply_markup: {
                      inline_keyboard: [
                        [
                          { text: '🌐 Mở link rút gọn', url: shortUrl },
                          { text: '✏️ Sửa alias', callback_data: `cmd:share_alias:${pendingInput.shareId}` },
                        ],
                        [
                          { text: '📣 Gửi thông báo sao kê', callback_data: `cmd:share_announce:${pendingInput.shareId}` },
                        ],
                        [{ text: '📋 Danh sách link', callback_data: 'cmd:share_list' }],
                      ],
                    },
                  }
                );
              } catch (aliasErr) {
                // Giữ lại phiên nhập để người dùng thử tên khác ngay
                if (typeof deps.savePendingInput === 'function') {
                  await deps.savePendingInput(env, String(chatId), pendingInput).catch(() => {});
                }
                await sendMessage(
                  env,
                  chatId,
                  `❌ ${escapeHtml(aliasErr?.message || 'Alias không hợp lệ.')}\n👉 Nhập lại tên path khác hoặc gõ <code>/cancel</code> để hủy.`
                );
              }
            }
          } else if (pendingInput.type === 'tx_note' && pendingInput.txId) {
            if (typeof deps.updateTransactionNote === 'function') {
              const isAdmin = typeof deps.isTelegramAdmin === 'function'
                ? await deps.isTelegramAdmin(env, message.from?.id ? String(message.from.id) : String(chatId))
                : false;
              const checkTx = typeof deps.getTransactionForChat === 'function'
                ? await deps.getTransactionForChat(env, pendingInput.txId, String(chatId), isAdmin)
                : { tx: { id: pendingInput.txId }, source: null };
              if (!checkTx?.tx) {
                await sendMessage(env, chatId, `❌ Không tìm thấy giao dịch #${pendingInput.txId} hoặc bạn không có quyền chỉnh sửa.`);
              } else {
                await deps.updateTransactionNote(env, pendingInput.txId, trimmedText);
                if (pendingInput.promptMessageId) {
                  await deleteMessage(env, chatId, pendingInput.promptMessageId).catch(() => {});
                }
                if (pendingInput.alertMessageId && checkTx.source) {
                  const updatedTx = { ...checkTx.tx, note: trimmedText };
                  const rendered = formatTransactionAlertMessage(checkTx.source, updatedTx, null);
                  await editMessageText(env, chatId, pendingInput.alertMessageId, rendered.text, {
                    reply_markup: rendered.reply_markup,
                  });
                }
                await sendMessage(
                  env,
                  chatId,
                  `✅ Đã cập nhật ghi chú cho giao dịch #${pendingInput.txId}: <i>${escapeHtml(trimmedText)}</i>`,
                  { reply_markup: { inline_keyboard: [] } }
                );
              }
            }
          }
        } catch (err) {
          console.error('Pending input error:', err);
          await sendMessage(env, chatId, '❌ Đã xảy ra lỗi khi xử lý dữ liệu nhập vào.').catch(() => {});
        }
        return;
      }
      const act = matchedBtn.callback_data;
      try {
        if (act === 'cmd:list') await handleListConfig(env, chatId, deps);
        else if (act === 'cmd:scan') await handleScan(env, chatId, deps);
        else if (act === 'cmd:status') await handleStatus(env, chatId, deps, message.from);
        else if (act === 'cmd:config') await handleConfig(request, env, message.chat, message.from, deps);
        else if (act === 'cmd:help') {
          const isAdmin = typeof deps.isTelegramAdmin === 'function'
            ? await deps.isTelegramAdmin(env, message.from?.id ? String(message.from.id) : String(chatId))
            : false;
          await handleHelpCommand(env, chatId, isAdmin, typeof deps.getAppName === 'function' ? await deps.getAppName(env) : 'CAKE • Quản lý quỹ chung');
        }
        else if (act === 'cmd:report:today') await handlePeriodReport(env, chatId, 'today', deps);
        else if (act === 'cmd:report:week') await handlePeriodReport(env, chatId, 'week', deps);
        else if (act === 'cmd:report:month') await handlePeriodReport(env, chatId, 'month', deps);
        else if (act === 'cmd:report_menu') {
          await sendReportMenu(env, chatId, null);
        } else if (act === 'cmd:chart_menu' || act.startsWith('cmd:bieudo:')) {
          await sendChartMenu(env, chatId, null);
        } else if (act === 'cmd:share_menu') {
          await sendShareMenu(env, chatId, null);
        } else if (act === 'cmd:import_help') {
          await sendImportGuide(env, chatId, deps);
        } else if (act === 'cmd:export_menu' || act.startsWith('cmd:xuat:')) {
          await sendExportMenu(env, chatId, null);
        } else if (act === 'cmd:pause_menu') {
          await sendMessage(env, chatId, '⏯ <b>Điều khiển quét &amp; thông báo toàn bộ quỹ:</b>', {
            reply_markup: {
              inline_keyboard: [
                [
                  { text: '⏸ Tạm dừng toàn bộ', callback_data: 'cmd:pause' },
                  { text: '▶️ Bật lại toàn bộ', callback_data: 'cmd:resume' },
                ],
              ],
            },
          });
        }
      } catch (err) {
        console.error('Quick menu button error:', err);
        await sendMessage(env, chatId, '❌ Đã xảy ra lỗi khi xử lý nút Quick Menu.').catch(() => {});
      }
      return;
    }
    try {
      const menuCfg = typeof deps.getTelegramMenuConfig === 'function'
        ? await deps.getTelegramMenuConfig(env)
        : normalizeMenuConfig(null);
      if (menuCfg.disabled_commands.includes(parsed.command)) {
        await sendMessage(env, chatId, '⛔ Lệnh này hiện đang tạm tắt bởi Quản trị viên.');
        return;
      }

      if (GROUP_EDIT_COMMANDS.has(parsed.command)) {
        const grpCheck = await canEditGroupChat(env, message.chat, message.from, deps);
        if (!grpCheck.allowed) {
          await sendMessage(env, chatId, '🔒 Chỉ <b>Chủ nhóm (Owner)</b> hoặc <b>Quản trị viên nhóm</b> mới có quyền chỉnh sửa cấu hình quỹ của nhóm.');
          return new Response('OK', { status: 200 });
        }
      }

      switch (parsed.command) {
        case 'start':
        case 'menu':
          await handleMenu(env, chatId, deps, message.from?.id);
          break;
        case 'list':
        case 'sources':
          await handleListConfig(env, chatId, deps);
          break;
        case 'config':
          await handleConfig(request, env, message.chat, message.from, deps);
          break;
        case 'add':
          await handleAdd(env, message, parsed.args, deps);
          break;
        case 'ten':
          await handleRenameCommand(env, chatId, parsed.args, deps);
          break;
        case 'link':
          await handleLinkCommand(env, chatId, parsed.args, deps);
          break;
        case 'loc':
          await handleFilterCommand(env, chatId, parsed.args, deps);
          break;
        case 'tansuat':
          await handleIntervalCommand(env, chatId, parsed.args, deps, message.from);
          break;
        case 'baotin':
          await handleNotifyToggleCommand(env, chatId, parsed.args, deps);
          break;
        case 'xoa':
          await handleDeleteCommand(env, chatId, parsed.args, deps);
          break;
        case 'backfill':
          await handleBackfillCommand(env, chatId, parsed.args, deps);
          break;
        case 'status':
          await handleStatus(env, chatId, deps, message.from);
          break;
        case 'scan':
          await handleScan(env, chatId, deps);
          break;
        case 'homnay':
          await handlePeriodReport(env, chatId, `today ${parsed.args || ''}`.trim(), deps);
          break;
        case 'tuan':
          await handlePeriodReport(env, chatId, `week ${parsed.args || ''}`.trim(), deps);
          break;
        case 'thang':
          await handlePeriodReport(env, chatId, `month ${parsed.args || ''}`.trim(), deps);
          break;
        case 'nam':
          await handlePeriodReport(env, chatId, `year ${parsed.args || ''}`.trim(), deps);
          break;
        case 'bieudo':
          await handleChartCommand(env, chatId, parsed.args, deps);
          break;
        case 'tim':
          await handleSearchCommand(env, chatId, parsed.args, deps);
          break;
        case 'xuat':
          await handleExportCommand(env, chatId, parsed.args, deps);
          break;
        case 'import':
          await sendImportGuide(env, chatId, deps);
          break;
        case 'share':
        case 'chiase':
          await handleShareCommand(request, env, chatId, message.from, parsed.args, deps, message.chat);
          break;
        case 'pause':
          await handlePauseResume(env, chatId, true, deps);
          break;
        case 'resume':
          await handlePauseResume(env, chatId, false, deps);
          break;
        case 'users':
          await handleAdminUsersCommand(env, chatId, message.from, deps, null);
          break;
        case 'nangcap':
          await handleAdminUpgradeCommand(env, chatId, message.from, parsed.args, deps);
          break;
        case 'help':
        case 'huongdan': {
          const isAdmin = typeof deps.isTelegramAdmin === 'function'
            ? await deps.isTelegramAdmin(env, message.from?.id ? String(message.from.id) : String(chatId))
            : false;
          await handleHelpCommand(env, chatId, isAdmin, typeof deps.getAppName === 'function' ? await deps.getAppName(env) : 'CAKE • Quản lý quỹ chung');
          break;
        }
        case 'cancel': {
          if (typeof deps.clearPendingImport === 'function') {
            await deps.clearPendingImport(env, String(chatId)).catch(() => {});
          }
          if (typeof deps.clearPendingInput === 'function') {
            await deps.clearPendingInput(env, String(chatId)).catch(() => {});
          }
          await sendMessage(env, chatId, '🚫 Đã hủy bỏ thao tác hiện tại. Chọn chức năng khác ở Quick Menu hoặc gõ /menu.', {
            reply_markup: buildReplyKeyboardFromMenu(menuCfg),
          });
          break;
        }
        case 'empty': {
          const pendingInput = typeof deps.getPendingInput === 'function'
            ? await deps.getPendingInput(env, String(chatId))
            : null;
          const fromIdEmpty = message.from?.id ? String(message.from.id) : String(chatId);
          if (pendingInput?.userId && String(message.chat?.type || '') !== 'private' && String(pendingInput.userId) !== fromIdEmpty) {
            await sendMessage(env, chatId, '⚠️ Chỉ người đang thao tác mới có thể dùng /empty lúc này.');
            break;
          }
          if (typeof deps.clearPendingInput === 'function') {
            await deps.clearPendingInput(env, String(chatId)).catch(() => {});
          }
          if (pendingInput?.type === 'rename_source' && pendingInput.sourceId) {
            const updated = await deps.updateSource(env, pendingInput.sourceId, String(chatId), { aliasName: '' });
            if (updated) {
              await sendMessage(env, chatId, `✅ Đã xóa tên tùy chỉnh của quỹ ${getSourceTag(updated)} (để trống).`);
            } else {
              await sendMessage(env, chatId, `❌ Không tìm thấy quỹ #${pendingInput.sourceId}.`);
            }
          } else if (pendingInput?.type === 'share_alias' && pendingInput.shareId && typeof deps.updateShareLinkAlias === 'function') {
            const isAdmin = typeof deps.isTelegramAdmin === 'function' ? await deps.isTelegramAdmin(env, fromIdEmpty) : false;
            await deps.updateShareLinkAlias(env, pendingInput.shareId, '', { chatId: String(chatId), isAdmin });
            if (pendingInput.promptMessageId) {
              await deleteMessage(env, chatId, pendingInput.promptMessageId).catch(() => {});
            }
            await sendMessage(
              env,
              chatId,
              '✅ Đã xóa alias — link chia sẻ quay về sử dụng URL token mặc định.',
              { reply_markup: { inline_keyboard: [[{ text: '📋 Danh sách link', callback_data: 'cmd:share_list' }]] } }
            );
          } else if (pendingInput?.type === 'tx_note' && pendingInput.txId && typeof deps.updateTransactionNote === 'function') {
            const isAdmin = typeof deps.isTelegramAdmin === 'function'
              ? await deps.isTelegramAdmin(env, fromIdEmpty)
              : false;
            const ownedTx = typeof deps.getTransactionForChat === 'function'
              ? await deps.getTransactionForChat(env, pendingInput.txId, String(chatId), isAdmin)
              : null;
            if (!ownedTx?.tx) {
              await sendMessage(env, chatId, '❌ Không tìm thấy giao dịch hoặc bạn không có quyền chỉnh sửa.');
              break;
            }
            await deps.updateTransactionNote(env, pendingInput.txId, '');
            if (pendingInput.promptMessageId) {
              await deleteMessage(env, chatId, pendingInput.promptMessageId).catch(() => {});
            }
            if (pendingInput.alertMessageId && ownedTx.source) {
              const updatedTx = { ...ownedTx.tx, note: '' };
              const rendered = formatTransactionAlertMessage(ownedTx.source, updatedTx, null);
              await editMessageText(env, chatId, pendingInput.alertMessageId, rendered.text, {
                reply_markup: rendered.reply_markup,
              });
            }
            await sendMessage(
              env,
              chatId,
              `✅ Đã xóa ghi chú của giao dịch #${pendingInput.txId}.`,
              { reply_markup: { inline_keyboard: [] } }
            );
          } else if (pendingInput) {
            await sendMessage(env, chatId, 'ℹ️ Bước nhập liệu này không hỗ trợ bỏ trống. Đã thoát thao tác hiện tại (dùng /cancel để hủy).');
          } else {
            await sendMessage(
              env,
              chatId,
              'ℹ️ Hiện không có bước nhập liệu nào đang chờ.\n• Dùng <code>/empty</code> khi được hỏi nhập trường tùy chọn (VD: xóa tên gợi nhớ sau lệnh <code>/ten &lt;id&gt;</code>).\n• Dùng <code>/cancel</code> để hủy thao tác đang chờ.'
            );
          }
          break;
        }
        case 'hide':
          await sendMessage(env, chatId, '👌 Đã ẩn bàn phím Quick Menu. Gõ /menu để bật lại.', {
            reply_markup: { remove_keyboard: true },
          });
          break;
        default:
          break;
      }
    } catch (err) {
      console.error(`Error handling /${parsed.command} for chat ${chatId}:`, err);
      await sendMessage(env, chatId, '❌ Đã xảy ra lỗi khi xử lý lệnh. Vui lòng thử lại sau.').catch(() => {});
    }
    } finally {
      if (prevMsgTrigger !== undefined) activeTriggerMsgByChat.set(msgChatKey, prevMsgTrigger);
      else activeTriggerMsgByChat.delete(msgChatKey);
    }
  };

  if (ctx?.waitUntil) {
    ctx.waitUntil(processUpdate());
  } else {
    await processUpdate();
  }

  return new Response('OK', { status: 200 });
}
