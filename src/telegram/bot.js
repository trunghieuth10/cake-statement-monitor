// src/telegram/bot.js

import { createMagicLink } from './auth.js';
import { renderBarChartPng } from '../cake/chart-png.js';
import { generateCsvString } from '../api/analytics.js';
import { getSetting } from '../db/queries.js';

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const VN_TIMEZONE = 'Asia/Ho_Chi_Minh';
const DEFAULT_MAGIC_LINK_TTL = 86400;

export const TELEGRAM_BOT_COMMANDS = [
  { command: 'start', description: 'Khởi động & bảng điều khiển' },
  { command: 'menu', description: 'Mở bảng điều khiển nhanh' },
  { command: 'list', description: 'Quản lý & cấu hình quỹ trực tiếp' },
  { command: 'add', description: 'Thêm link sao kê Cake (/add <url>)' },
  { command: 'ten', description: 'Đổi tên quỹ (/ten <id> <tên mới>)' },
  { command: 'loc', description: 'Lọc thông báo (/loc <id> all|thu|chi [min])' },
  { command: 'tansuat', description: 'Đặt tần suất quét (/tansuat <id> <phút>)' },
  { command: 'baotin', description: 'Bật/tắt gửi tin GD mới (/baotin <id> on|off)' },
  { command: 'xoa', description: 'Xóa quỹ (/xoa <id>)' },
  { command: 'backfill', description: 'Tải đủ lịch sử cũ (/backfill <id>)' },
  { command: 'status', description: 'Xem số dư & tổng thu/chi các quỹ' },
  { command: 'scan', description: 'Quét giao dịch mới ngay' },
  { command: 'homnay', description: 'Báo cáo thu chi hôm nay' },
  { command: 'thang', description: 'Báo cáo thu chi tháng này' },
  { command: 'nam', description: 'Báo cáo thu chi năm nay' },
  { command: 'bieudo', description: 'Vẽ ảnh biểu đồ Thu/Chi' },
  { command: 'tim', description: 'Tìm giao dịch (/tim từ khóa)' },
  { command: 'xuat', description: 'Xuất file CSV sao kê' },
  { command: 'config', description: 'Mở Web Dashboard & Cấu hình' },
  { command: 'pause', description: 'Tạm dừng quét toàn bộ quỹ' },
  { command: 'resume', description: 'Bật lại quét toàn bộ quỹ' },
];

export const DEFAULT_QUICK_MENU = [
  { id: 'list', label: '⚙️ Cấu hình quỹ (/list)', callback_data: 'cmd:list', enabled: true },
  { id: 'scan', label: '🔍 Quét ngay', callback_data: 'cmd:scan', enabled: true },
  { id: 'today', label: '📅 Hôm nay', callback_data: 'cmd:report:today', enabled: true },
  { id: 'month', label: '📆 Tháng này', callback_data: 'cmd:report:month', enabled: true },
  { id: 'chart', label: '📊 Biểu đồ PNG', callback_data: 'cmd:bieudo:month', enabled: true },
  { id: 'csv', label: '📥 Xuất CSV', callback_data: 'cmd:xuat:month', enabled: true },
  { id: 'status', label: '💳 Trạng thái quỹ', callback_data: 'cmd:status', enabled: true },
  { id: 'config', label: '🌐 Web Dashboard', callback_data: 'cmd:config', enabled: true },
];

export function normalizeMenuConfig(raw) {
  const disabledSet = new Set(
    Array.isArray(raw?.disabled_commands)
      ? raw.disabled_commands.map((c) => String(c).toLowerCase()).filter((c) => c !== 'start' && c !== 'menu')
      : []
  );

  const byId = new Map(DEFAULT_QUICK_MENU.map((item) => [item.id, item]));
  const seen = new Set();
  const quickMenu = [];

  if (Array.isArray(raw?.quick_menu)) {
    for (const item of raw.quick_menu) {
      const id = String(item?.id || '');
      const base = byId.get(id);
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

  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: VN_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour12: false,
  }).format(date);
}

function getVnPeriodStartSec(period) {
  const vnNow = new Date(Date.now() + 7 * 3600 * 1000);
  const y = vnNow.getUTCFullYear();
  const m = String(vnNow.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vnNow.getUTCDate()).padStart(2, '0');
  if (period === 'today') return Math.floor(Date.parse(`${y}-${m}-${d}T00:00:00+07:00`) / 1000);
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

export async function getTelegramBotToken(env) {
  if (env?.DB) {
    const dbToken = await getSetting(env.DB, 'telegram_bot_token');
    if (dbToken && String(dbToken).trim()) return String(dbToken).trim();
  }
  return '';
}

export async function registerBotCommands(env, menuConfig = null) {
  const botToken = await getTelegramBotToken(env);
  if (!botToken) return;
  const cfg = normalizeMenuConfig(menuConfig);
  const disabled = new Set(cfg.disabled_commands);
  const commands = TELEGRAM_BOT_COMMANDS.filter((c) => !disabled.has(c.command));
  await fetch(`${TELEGRAM_API_BASE}/bot${botToken}/setMyCommands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ commands }),
  });
}

export async function sendMessage(env, chatId, text, options = {}) {
  const botToken = await getTelegramBotToken(env);
  if (!botToken) throw new Error('Chưa cấu hình Telegram Bot Token trong phần Cài đặt Web Admin.');
  const payload = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...options,
  };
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
  await fetch(`${TELEGRAM_API_BASE}/bot${botToken}/editMessageText`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...options,
    }),
  });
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

export async function sendTransactionAlert(env, chatId, source, tx, groupInfo = null) {
  const rawAmount = Number(tx.amount ?? 0);
  const isIncome = tx.txType === 'income' || rawAmount >= 0;

  const badge = isIncome ? '🟢 <b>Thu</b>' : '🔴 <b>Chi</b>';
  const sign = isIncome ? '+' : '-';
  const fundName = escapeHtml(source?.alias_name || groupInfo?.group_name || 'Quỹ Cake');
  const counterparty = escapeHtml(tx.description || 'Không rõ');
  const detail = escapeHtml(tx.detail || 'Không có nội dung');
  const timeStr = escapeHtml(tx.txTimeStr || formatDateTimeVN(tx.txTimestamp));
  const currentBalance = groupInfo?.balance ?? source?.balance;
  const balanceLine =
    currentBalance !== undefined && currentBalance !== null
      ? `\n💰 <b>Số dư hiện tại:</b> <code>${escapeHtml(formatVND(currentBalance))}</code>`
      : '';

  const header = isIncome ? '🟢 <b>GIAO DỊCH THU MỚI</b>' : '🔴 <b>GIAO DỊCH CHI MỚI</b>';
  const noteLine = tx.note ? `\n📌 <b>Ghi chú:</b> ${escapeHtml(tx.note)}` : '';
  const text = [
    `${header} — <b>${fundName}</b>`,
    `💵 <b>Số tiền:</b> <code>${sign}${escapeHtml(formatVND(Math.abs(rawAmount)))}</code>`,
    `👤 <b>Đối tác:</b> ${counterparty}`,
    `📝 <b>Nội dung:</b> ${detail}${noteLine}`,
    `🕒 <b>Thời gian:</b> ${timeStr}${balanceLine}`,
  ].join('\n');

  return sendMessage(env, chatId, text, {
    reply_markup: {
      inline_keyboard: [[
        { text: '📊 Biểu đồ tháng', callback_data: 'cmd:bieudo:month' },
        { text: '📥 Xuất CSV', callback_data: 'cmd:xuat:month' },
      ]],
    },
  });
}

export async function sendNotifyEvent(env, event) {
  const { type, source, groupInfo } = event;
  const chatId = source?.chat_id;
  if (!chatId || String(chatId) === 'admin') return;

  if (type === 'initial_summary') {
    const name = escapeHtml(source.alias_name || groupInfo?.group_name || 'Quỹ Cake');
    const bal = formatVND(groupInfo?.balance ?? source.balance ?? 0);
    await sendMessage(
      env,
      chatId,
      `✅ <b>Đã đồng bộ lần đầu quỹ ${name}</b>\n📦 Đã lưu <b>${event.totalSaved}</b> giao dịch lịch sử.\n💰 Số dư hiện tại: <code>${escapeHtml(bal)}</code>`
    );
    return;
  }

  if (type === 'batch_summary') {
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
    await sendMessage(env, chatId, lines.join('\n'));
    return;
  }

  if (type === 'new_transaction') {
    await sendTransactionAlert(env, chatId, source, event.transaction, groupInfo);
  }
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

function formatSourceCard(src) {
  const statusIcon = src.is_active ? '▶️ Đang quét' : '⏸ Tạm dừng';
  const notifyEnabled = Number(src.notify_enabled ?? 1) !== 0;
  const intervalMin = Math.max(1, Number(src.scan_interval_minutes || 5));
  const notifyMap = { all: 'Tất cả (Thu & Chi)', income: 'Chỉ Thu', expense: 'Chỉ Chi' };
  const notifyLabel = notifyMap[src.notify_type] || 'Tất cả';
  const historyLabel = Number(src.backfill_done) === 1 ? '✅ Đã đủ' : '⏳ Còn cũ hơn';

  const text = [
    `🏦 <b>#${src.id} — ${escapeHtml(src.alias_name || src.encoded_id)}</b>`,
    `• Trạng thái quét: ${statusIcon} | Tần suất: <b>Mỗi ${formatIntervalLabel(intervalMin)}</b>`,
    `• Báo tin GD mới: <b>${notifyEnabled ? '🔔 Đang bật' : '🔕 Đang tắt'}</b>`,
    `• Số dư: <code>${escapeHtml(formatVND(src.balance ?? 0))}</code>`,
    `• Lọc thông báo: <b>${notifyLabel}</b> | Ngưỡng ≥ <code>${escapeHtml(formatVND(src.min_amount ?? 0))}</code>`,
    `• Lịch sử: ${historyLabel} (${src.tx_count ?? 0} GD)`,
  ].join('\n');

  const nextType = src.notify_type === 'all' ? 'income' : src.notify_type === 'income' ? 'expense' : 'all';
  const minSteps = [0, 50000, 100000, 500000];
  const curIdx = minSteps.indexOf(Number(src.min_amount || 0));
  const nextMin = minSteps[(curIdx + 1) % minSteps.length];

  const intervalSteps = [1, 5, 10, 15, 30, 60];
  const curIntIdx = intervalSteps.indexOf(intervalMin);
  const nextInterval = intervalSteps[(curIntIdx + 1) % intervalSteps.length];

  const keyboard = [
    [
      { text: src.is_active ? '⏸ Tạm dừng quét' : '▶️ Bật quét', callback_data: `cfg:toggle:${src.id}` },
      { text: notifyEnabled ? '🔔 Báo tin: Bật' : '🔕 Báo tin: Tắt', callback_data: `cfg:notify:${src.id}` },
    ],
    [
      { text: `⏱ Tần suất: ${intervalMin}p → ${nextInterval}p`, callback_data: `cfg:interval:${src.id}:${nextInterval}` },
      { text: `🔄 Loại: ${src.notify_type}`, callback_data: `cfg:type:${src.id}:${nextType}` },
    ],
    [
      { text: `💰 Ngưỡng → ${formatVND(nextMin)}`, callback_data: `cfg:min:${src.id}:${nextMin}` },
      { text: '📥 Tải thêm lịch sử', callback_data: `cfg:backfill:${src.id}` },
    ],
    [
      { text: '🔍 Quét quỹ này', callback_data: `cfg:scan:${src.id}` },
      { text: '🗑 Xóa quỹ', callback_data: `cfg:del:${src.id}` },
    ],
  ];

  return { text, reply_markup: { inline_keyboard: keyboard } };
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

async function handleMenu(env, chatId, deps = {}, fromUserId = null) {
  const menuConfig = typeof deps.getTelegramMenuConfig === 'function'
    ? await deps.getTelegramMenuConfig(env)
    : normalizeMenuConfig(null);
  try { await registerBotCommands(env, menuConfig); } catch {}

  const enabledButtons = menuConfig.quick_menu.filter((item) => item.enabled);
  const inlineKeyboard = [];
  for (let i = 0; i < enabledButtons.length; i += 2) {
    const row = [{ text: enabledButtons[i].label, callback_data: enabledButtons[i].callback_data }];
    if (enabledButtons[i + 1]) {
      row.push({ text: enabledButtons[i + 1].label, callback_data: enabledButtons[i + 1].callback_data });
    }
    inlineKeyboard.push(row);
  }

  const idLine = fromUserId ? `\n🆔 Telegram User ID của bạn: <code>${escapeHtml(String(fromUserId))}</code>` : '';
  const text = [
    `👋 <b>Cake Statement Monitor — Bảng điều khiển</b>`,
    `Bạn có thể cấu hình toàn bộ trực tiếp trên Telegram hoặc mở Web Dashboard.${idLine}`,
  ].join('\n');

  await sendMessage(env, chatId, text, {
    reply_markup: {
      inline_keyboard: inlineKeyboard,
    },
  });
}

async function handleConfig(request, env, chat, fromUser = null, deps = {}) {
  const chatId = chat.id;
  const chatType = chat.type || 'private';
  const chatTitle = getChatTitle(chat);
  const baseUrl = env.WEB_UI_URL || new URL(request.url).origin;
  const fromId = fromUser?.id ? String(fromUser.id) : String(chatId);
  const isTeleAdmin = typeof deps.isTelegramAdmin === 'function'
    ? await deps.isTelegramAdmin(env, fromId)
    : false;

  const jti = crypto.randomUUID();
  const expiresAt = Math.floor(Date.now() / 1000) + DEFAULT_MAGIC_LINK_TTL;
  const role = isTeleAdmin ? 'admin' : 'chat';
  if (typeof deps.registerSession === 'function') {
    await deps.registerSession(env, { jti, role, chatId: isTeleAdmin ? fromId : String(chatId), expiresAt });
  }

  const magicLink = await createMagicLink(
    baseUrl,
    {
      role,
      chat_id: isTeleAdmin ? 'admin' : String(chatId),
      chat_type: isTeleAdmin ? 'admin' : chatType,
      chat_title: isTeleAdmin ? `${chatTitle} (Tele Admin)` : chatTitle,
      auth_method: isTeleAdmin ? 'tele_admin' : 'chat',
      jti,
    },
    env.AUTH_SECRET,
    DEFAULT_MAGIC_LINK_TTL
  );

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

async function handlePeriodReport(env, chatId, period, deps) {
  const startTs = getVnPeriodStartSec(period);
  const stats = await deps.getPeriodReport(env, String(chatId), startTs);
  const label = period === 'today' ? 'Hôm nay' : period === 'month' ? 'Tháng này' : 'Năm nay';
  const net = Number(stats.total_income || 0) - Number(stats.total_expense || 0);
  const netSign = net >= 0 ? '+' : '-';

  const text = [
    `📊 <b>Báo cáo Thu/Chi (${label})</b>`,
    `• 🟢 Tổng thu (${stats.income_count || 0} GD): <code>+${escapeHtml(formatVND(stats.total_income))}</code>`,
    `• 🔴 Tổng chi (${stats.expense_count || 0} GD): <code>-${escapeHtml(formatVND(stats.total_expense))}</code>`,
    `• ⚖️ Chênh lệch ròng: <b>${netSign}${escapeHtml(formatVND(net))}</b>`,
    `• 📦 Tổng giao dịch: <b>${stats.tx_count || 0}</b>`,
  ].join('\n');

  await sendMessage(env, chatId, text);
}

async function handleChartCommand(env, chatId, periodArg, deps) {
  const period = periodArg === 'nam' || periodArg === 'year' ? 'year' : 'month';
  const startTs = getVnPeriodStartSec(period);
  const series = await deps.getDailySeries(env, String(chatId), startTs);
  const title = period === 'year' ? 'CAKE THU CHI NAM NAY' : 'CAKE THU CHI THANG NAY';
  const png = renderBarChartPng(series, title);
  await sendTelegramPhoto(env, chatId, png, `📊 <b>Biểu đồ Thu vs Chi (${period === 'year' ? 'Năm nay' : 'Tháng này'})</b>`);
}

async function handleExportCommand(env, chatId, periodArg, deps) {
  const period = periodArg === 'homnay' || periodArg === 'today' ? 'today' : periodArg === 'nam' || periodArg === 'year' ? 'year' : 'month';
  const startTs = getVnPeriodStartSec(period);
  const rows = await deps.getExportRows(env, String(chatId), startTs);
  const csv = generateCsvString(rows);
  await sendTelegramDocument(env, chatId, csv, `cake-statement-${period}.csv`, `📥 File sao kê CSV (${rows.length} giao dịch).`);
}

async function handleSearchCommand(env, chatId, keyword, deps) {
  if (!keyword) {
    await sendMessage(env, chatId, '❗ Nhập từ khóa cần tìm. Ví dụ: <code>/tim PHAN GIANG NAM</code>');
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
    await sendMessage(env, chatId, '❗ Nhập link sao kê Cake. Ví dụ: <code>/add https://statement.cake.vn/view?encoded_id=...</code>');
    return;
  }
  const rawInput = args.split(/\s+/)[0];
  try {
    const result = await deps.addSource(env, String(chatId), rawInput, {
      chatType: message.chat.type,
      chatTitle: getChatTitle(message.chat),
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
  const m = args.match(/^(\d+)\s+(.+)$/);
  if (!m) {
    await sendMessage(env, chatId, '❗ Cú pháp: <code>/ten &lt;id&gt; &lt;tên mới&gt;</code>\nVí dụ: <code>/ten 1 Quỹ OCC</code> (xem ID bằng /list)');
    return;
  }
  const updated = await deps.updateSource(env, Number(m[1]), String(chatId), { aliasName: m[2].trim() });
  if (!updated) {
    await sendMessage(env, chatId, `❌ Không tìm thấy quỹ #${m[1]}.`);
    return;
  }
  await sendMessage(env, chatId, `✅ Đã đổi tên quỹ #${updated.id} thành <b>${escapeHtml(updated.alias_name)}</b>.`);
}

async function handleFilterCommand(env, chatId, args, deps) {
  const parts = args.split(/\s+/).filter(Boolean);
  if (parts.length < 2 || !/^\d+$/.test(parts[0])) {
    await sendMessage(env, chatId, '❗ Cú pháp: <code>/loc &lt;id&gt; &lt;all|thu|chi&gt; [ngưỡng_vnd]</code>\nVí dụ: <code>/loc 1 thu 50000</code>');
    return;
  }
  const id = Number(parts[0]);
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
    await sendMessage(env, chatId, `❌ Không tìm thấy quỹ #${id}.`);
    return;
  }
  await sendMessage(
    env,
    chatId,
    `✅ Đã cập nhật lọc quỹ #${updated.id}: <b>${updated.notify_type}</b>, ngưỡng ≥ <code>${escapeHtml(formatVND(updated.min_amount))}</code>.`
  );
}

async function handleIntervalCommand(env, chatId, args, deps) {
  const parts = args.split(/\s+/).filter(Boolean);
  if (parts.length < 2 || !/^\d+$/.test(parts[0]) || !/^\d+$/.test(parts[1])) {
    await sendMessage(env, chatId, '❗ Cú pháp: <code>/tansuat &lt;id&gt; &lt;số_phút&gt;</code> (từ 1 đến 1440 phút)\nVí dụ: <code>/tansuat 1 10</code>');
    return;
  }
  const id = Number(parts[0]);
  const minutes = Math.min(1440, Math.max(1, Number(parts[1])));
  const updated = await deps.updateSource(env, id, String(chatId), { scanIntervalMinutes: minutes });
  if (!updated) {
    await sendMessage(env, chatId, `❌ Không tìm thấy quỹ #${id}.`);
    return;
  }
  await sendMessage(
    env,
    chatId,
    `✅ Đã đặt tần suất quét quỹ #${updated.id} (<b>${escapeHtml(updated.alias_name)}</b>): <b>Mỗi ${formatIntervalLabel(updated.scan_interval_minutes)}</b>.`
  );
}

async function handleNotifyToggleCommand(env, chatId, args, deps) {
  const parts = args.split(/\s+/).filter(Boolean);
  if (parts.length < 2 || !/^\d+$/.test(parts[0])) {
    await sendMessage(env, chatId, '❗ Cú pháp: <code>/baotin &lt;id&gt; &lt;on|off&gt;</code>\nVí dụ: <code>/baotin 1 on</code> hoặc <code>/baotin 1 off</code>');
    return;
  }
  const id = Number(parts[0]);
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
    await sendMessage(env, chatId, `❌ Không tìm thấy quỹ #${id}.`);
    return;
  }
  await sendMessage(
    env,
    chatId,
    notifyEnabled
      ? `🔔 Đã <b>bật</b> gửi tin nhắn khi có giao dịch mới cho quỹ #${updated.id} (<b>${escapeHtml(updated.alias_name)}</b>).`
      : `🔕 Đã <b>tắt</b> gửi tin nhắn giao dịch mới cho quỹ #${updated.id} (<b>${escapeHtml(updated.alias_name)}</b>). Quỹ vẫn được quét ngầm để cập nhật báo cáo.`
  );
}

async function handleDeleteCommand(env, chatId, args, deps) {
  const id = Number(args.trim());
  if (!id) {
    await sendMessage(env, chatId, '❗ Cú pháp: <code>/xoa &lt;id&gt;</code> (xem ID bằng /list)');
    return;
  }
  await deps.deleteSource(env, id, String(chatId));
  await sendMessage(env, chatId, `🗑 Đã xóa quỹ #${id} (nếu tồn tại).`);
}

async function handleBackfillCommand(env, chatId, args, deps) {
  const id = Number(args.trim());
  if (!id) {
    await sendMessage(env, chatId, '❗ Cú pháp: <code>/backfill &lt;id&gt;</code> (xem ID bằng /list)');
    return;
  }
  await sendMessage(env, chatId, `⏳ Đang tải thêm lịch sử cũ cho quỹ #${id}...`);
  const res = await deps.backfillSource(env, id, String(chatId));
  if (!res) {
    await sendMessage(env, chatId, `❌ Không tìm thấy quỹ #${id}.`);
    return;
  }
  await sendMessage(
    env,
    chatId,
    `✅ Đã tải thêm <b>${res.insertedCount || 0}</b> giao dịch (${res.pagesFetched || 0} trang). ${res.hasMore ? 'Vẫn còn lịch sử cũ hơn, bấm /backfill lại để tải tiếp.' : '🎉 Đã tải đủ 100% lịch sử!'}`
  );
}

async function handleStatus(env, chatId, deps) {
  const sources = await deps.getSourcesStatus(env, String(chatId));
  if (!sources || sources.length === 0) {
    await sendMessage(env, chatId, '📭 Hiện chưa có quỹ nào được theo dõi.\nDùng <code>/add &lt;url_cake&gt;</code> để bắt đầu.');
    return;
  }

  const lines = [`📊 <b>Trạng thái các quỹ Cake đang theo dõi</b>`, ''];
  for (const src of sources) {
    const statusIcon = src.is_active ? '▶️' : '⏸';
    const notifyIcon = Number(src.notify_enabled ?? 1) !== 0 ? '🔔' : '🔕';
    const intervalLabel = formatIntervalLabel(src.scan_interval_minutes || 5);
    const name = escapeHtml(src.alias_name || src.encoded_id);
    lines.push(
      `${statusIcon} ${notifyIcon} <b>#${src.id} — ${name}</b> <i>(${intervalLabel}/lần)</i>`,
      `💰 Số dư: <b><code>${escapeHtml(formatVND(src.balance ?? 0))}</code></b>`,
      `🟢 Tổng thu: <code>+${escapeHtml(formatVND(src.total_income ?? 0))}</code>`,
      `🔴 Tổng chi: <code>-${escapeHtml(formatVND(src.total_expense ?? 0))}</code>`,
      `🕒 Quét gần nhất: ${escapeHtml(formatDateTimeVN(src.last_scan_at))}`,
      '───────────────'
    );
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

export async function handleTelegramWebhook(request, env, ctx, deps = {}) {
  if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });

  const expectedSecret = typeof deps.getWebhookSecret === 'function'
    ? await deps.getWebhookSecret(env)
    : env.TELEGRAM_WEBHOOK_SECRET;
  if (expectedSecret) {
    const incomingSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
    if (!timingSafeEqual(incomingSecret, expectedSecret)) {
      return new Response('Unauthorized', { status: 401 });
    }
  }

  let update;
  try {
    update = await request.json();
  } catch {
    return new Response('Bad Request', { status: 400 });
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

      if (data === 'cmd:list') await handleListConfig(env, chatId, deps);
      else if (data === 'cmd:status') await handleStatus(env, chatId, deps);
      else if (data === 'cmd:scan') await handleScan(env, chatId, deps);
      else if (data === 'cmd:config') await handleConfig(request, env, cq.message.chat, cq.from, deps);
      else if (data.startsWith('cmd:report:')) await handlePeriodReport(env, chatId, data.split(':')[2], deps);
      else if (data.startsWith('cmd:bieudo:')) await handleChartCommand(env, chatId, data.split(':')[2], deps);
      else if (data.startsWith('cmd:xuat:')) await handleExportCommand(env, chatId, data.split(':')[2], deps);
      else if (data.startsWith('cfg:')) {
        const [, action, idStr, val] = data.split(':');
        const id = Number(idStr);
        if (action === 'toggle') {
          const cur = await deps.getSource(env, id, String(chatId));
          if (cur) {
            const updated = await deps.updateSource(env, id, String(chatId), { isActive: !cur.is_active });
            const card = formatSourceCard({ ...updated, tx_count: cur.tx_count });
            await editMessageText(env, chatId, messageId, card.text, { reply_markup: card.reply_markup });
          }
        } else if (action === 'notify') {
          const cur = await deps.getSource(env, id, String(chatId));
          if (cur) {
            const nextNotify = Number(cur.notify_enabled ?? 1) === 0;
            const updated = await deps.updateSource(env, id, String(chatId), { notifyEnabled: nextNotify });
            const card = formatSourceCard({ ...updated, tx_count: cur.tx_count });
            await editMessageText(env, chatId, messageId, card.text, { reply_markup: card.reply_markup });
          }
        } else if (action === 'interval') {
          const cur = await deps.getSource(env, id, String(chatId));
          if (cur) {
            const updated = await deps.updateSource(env, id, String(chatId), { scanIntervalMinutes: Number(val) });
            const card = formatSourceCard({ ...updated, tx_count: cur.tx_count });
            await editMessageText(env, chatId, messageId, card.text, { reply_markup: card.reply_markup });
          }
        } else if (action === 'type') {
          const cur = await deps.getSource(env, id, String(chatId));
          if (cur) {
            const updated = await deps.updateSource(env, id, String(chatId), { notifyType: val });
            const card = formatSourceCard({ ...updated, tx_count: cur.tx_count });
            await editMessageText(env, chatId, messageId, card.text, { reply_markup: card.reply_markup });
          }
        } else if (action === 'min') {
          const cur = await deps.getSource(env, id, String(chatId));
          if (cur) {
            const updated = await deps.updateSource(env, id, String(chatId), { minAmount: Number(val) });
            const card = formatSourceCard({ ...updated, tx_count: cur.tx_count });
            await editMessageText(env, chatId, messageId, card.text, { reply_markup: card.reply_markup });
          }
        } else if (action === 'backfill') {
          await handleBackfillCommand(env, chatId, idStr, deps);
        } else if (action === 'scan') {
          const res = await deps.scanOneSource(env, id, String(chatId));
          await sendMessage(env, chatId, `✅ Quét xong quỹ #${id}: +${res?.insertedCount || 0} giao dịch mới.`);
        } else if (action === 'del') {
          await deps.deleteSource(env, id, String(chatId));
          await editMessageText(env, chatId, messageId, `🗑 Đã xóa quỹ #${id}.`);
        }
      }
      return;
    }

    const message = update?.message;
    if (!message?.chat?.id || !message?.text) return;

    const parsed = parseCommand(message.text, env.TELEGRAM_BOT_USERNAME);
    if (!parsed) return;

    const chatId = message.chat.id;
    try {
      const menuCfg = typeof deps.getTelegramMenuConfig === 'function'
        ? await deps.getTelegramMenuConfig(env)
        : normalizeMenuConfig(null);
      if (menuCfg.disabled_commands.includes(parsed.command)) {
        await sendMessage(env, chatId, '⛔ Lệnh này hiện đang tạm tắt bởi Quản trị viên.');
        return;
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
        case 'loc':
          await handleFilterCommand(env, chatId, parsed.args, deps);
          break;
        case 'tansuat':
          await handleIntervalCommand(env, chatId, parsed.args, deps);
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
          await handleStatus(env, chatId, deps);
          break;
        case 'scan':
          await handleScan(env, chatId, deps);
          break;
        case 'homnay':
          await handlePeriodReport(env, chatId, 'today', deps);
          break;
        case 'thang':
          await handlePeriodReport(env, chatId, 'month', deps);
          break;
        case 'nam':
          await handlePeriodReport(env, chatId, 'year', deps);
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
        case 'pause':
          await handlePauseResume(env, chatId, true, deps);
          break;
        case 'resume':
          await handlePauseResume(env, chatId, false, deps);
          break;
        default:
          break;
      }
    } catch (err) {
      console.error(`Error handling /${parsed.command} for chat ${chatId}:`, err);
      await sendMessage(env, chatId, '❌ Đã xảy ra lỗi khi xử lý lệnh. Vui lòng thử lại sau.').catch(() => {});
    }
  };

  if (ctx?.waitUntil) {
    ctx.waitUntil(processUpdate());
  } else {
    await processUpdate();
  }

  return new Response('OK', { status: 200 });
}
