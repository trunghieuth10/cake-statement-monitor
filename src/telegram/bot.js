// src/telegram/bot.js

import { createMagicLink } from './auth.js';
import { renderBarChartPng } from '../cake/chart-png.js';
import { generateCsvString } from '../api/analytics.js';

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const VN_TIMEZONE = 'Asia/Ho_Chi_Minh';
const DEFAULT_MAGIC_LINK_TTL = 86400;

export const TELEGRAM_BOT_COMMANDS = [
  { command: 'start', description: 'Khởi động & hướng dẫn sử dụng' },
  { command: 'menu', description: 'Mở bảng điều khiển nhanh' },
  { command: 'add', description: 'Thêm link sao kê Cake (/add <url>)' },
  { command: 'status', description: 'Xem số dư & tổng thu/chi các quỹ' },
  { command: 'scan', description: 'Quét giao dịch mới ngay' },
  { command: 'homnay', description: 'Báo cáo thu chi hôm nay' },
  { command: 'thang', description: 'Báo cáo thu chi tháng này' },
  { command: 'nam', description: 'Báo cáo thu chi năm nay' },
  { command: 'bieudo', description: 'Vẽ ảnh biểu đồ Thu/Chi' },
  { command: 'tim', description: 'Tìm giao dịch (/tim từ khóa)' },
  { command: 'xuat', description: 'Xuất file CSV sao kê' },
  { command: 'config', description: 'Mở Web Dashboard & Cấu hình' },
  { command: 'pause', description: 'Tạm dừng thông báo' },
  { command: 'resume', description: 'Bật lại thông báo' },
];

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

export async function registerBotCommands(env) {
  if (!env?.TELEGRAM_BOT_TOKEN) return;
  await fetch(`${TELEGRAM_API_BASE}/bot${env.TELEGRAM_BOT_TOKEN}/setMyCommands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ commands: TELEGRAM_BOT_COMMANDS }),
  });
}

export async function sendMessage(env, chatId, text, options = {}) {
  if (!env?.TELEGRAM_BOT_TOKEN) {
    throw new Error('Missing TELEGRAM_BOT_TOKEN');
  }

  const payload = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...options,
  };

  const res = await fetch(
    `${TELEGRAM_API_BASE}/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );

  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(`Telegram sendMessage failed (${res.status}): ${data.description || 'Unknown error'}`);
  }
  return data.result;
}

export async function sendTelegramPhoto(env, chatId, pngBytes, caption = '') {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('photo', new Blob([pngBytes], { type: 'image/png' }), 'chart.png');
  if (caption) {
    form.append('caption', caption);
    form.append('parse_mode', 'HTML');
  }
  const res = await fetch(`${TELEGRAM_API_BASE}/bot${env.TELEGRAM_BOT_TOKEN}/sendPhoto`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(`Telegram sendPhoto failed: ${data.description || res.status}`);
  }
  return data.result;
}

export async function sendTelegramDocument(env, chatId, content, filename, caption = '') {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('document', new Blob([content], { type: 'text/csv;charset=utf-8' }), filename);
  if (caption) {
    form.append('caption', caption);
    form.append('parse_mode', 'HTML');
  }
  const res = await fetch(`${TELEGRAM_API_BASE}/bot${env.TELEGRAM_BOT_TOKEN}/sendDocument`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(`Telegram sendDocument failed: ${data.description || res.status}`);
  }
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

  const text = [
    `🏦 <b>Biến động quỹ: ${fundName}</b>`,
    `${badge}: <b>${sign}${escapeHtml(formatVND(rawAmount))}</b>`,
    `👤 <b>Đối tác:</b> ${counterparty}`,
    `📝 <b>Nội dung:</b> ${detail}`,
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
  const chatId = source.chat_id;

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

  return {
    command: rawCommand.toLowerCase(),
    args: (rawArgs || '').trim(),
  };
}

function getChatTitle(chat) {
  if (chat?.title) return chat.title;
  const fullName = [chat?.first_name, chat?.last_name].filter(Boolean).join(' ').trim();
  return fullName || chat?.username || `Chat ${chat?.id}`;
}

async function handleMenu(env, chatId) {
  try { await registerBotCommands(env); } catch {}
  const text = [
    `👋 <b>Cake Statement Monitor — Bảng điều khiển</b>`,
    `Chọn nhanh tác vụ bên dưới hoặc gõ <code>/</code> để xem toàn bộ lệnh.`,
  ].join('\n');

  await sendMessage(env, chatId, text, {
    reply_markup: {
      inline_keyboard: [
        [
          { text: '💳 Trạng thái quỹ', callback_data: 'cmd:status' },
          { text: '🔍 Quét ngay', callback_data: 'cmd:scan' },
        ],
        [
          { text: '📅 Hôm nay', callback_data: 'cmd:report:today' },
          { text: '📆 Tháng này', callback_data: 'cmd:report:month' },
        ],
        [
          { text: '📊 Biểu đồ PNG', callback_data: 'cmd:bieudo:month' },
          { text: '📥 Xuất CSV', callback_data: 'cmd:xuat:month' },
        ],
      ],
    },
  });
}

async function handleConfig(request, env, chat) {
  const chatId = chat.id;
  const chatType = chat.type || 'private';
  const chatTitle = getChatTitle(chat);
  const baseUrl = env.WEB_UI_URL || new URL(request.url).origin;

  const magicLink = await createMagicLink(
    baseUrl,
    { chat_id: chatId, chat_type: chatType, chat_title: chatTitle },
    env.AUTH_SECRET,
    DEFAULT_MAGIC_LINK_TTL
  );

  const isGroup = chatType === 'group' || chatType === 'supergroup';
  const groupNotice = isGroup
    ? '\n\n⚠️ <i>Lưu ý: Link này dùng chung để cấu hình và xem báo cáo cho cả nhóm.</i>'
    : '';

  const text = [
    `⚙️ <b>Giao diện Cấu hình &amp; Báo cáo</b>`,
    `Truy cập Web UI tại đây (hiệu lực 24 giờ):`,
    `🔗 <a href="${escapeHtml(magicLink)}">Mở trang quản lý quỹ</a>`,
    groupNotice,
  ].filter(Boolean).join('\n');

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
  const filename = `cake-statement-${period}.csv`;
  await sendTelegramDocument(env, chatId, csv, filename, `📥 File sao kê CSV (${rows.length} giao dịch).`);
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
      `✅ Đã thêm quỹ <b>${sourceName}</b> (Số dư: <code>${escapeHtml(formatVND(result?.balance ?? 0))}</code>).\nDùng /config để mở Web Dashboard.`
    );
  } catch (err) {
    await sendMessage(env, chatId, `❌ Không thể thêm quỹ: ${escapeHtml(err.message)}`);
  }
}

async function handleStatus(env, chatId, deps) {
  const sources = await deps.getSourcesStatus(env, String(chatId));
  if (!sources || sources.length === 0) {
    await sendMessage(env, chatId, '📭 Hiện chưa có quỹ nào được theo dõi.\nDùng <code>/add &lt;url_cake&gt;</code> để bắt đầu.');
    return;
  }

  const lines = [`📊 <b>Trạng thái các quỹ Cake đang theo dõi</b>`, ''];
  for (const src of sources) {
    const statusIcon = src.is_active ? '🔔' : '⏸';
    const name = escapeHtml(src.alias_name || src.encoded_id);
    lines.push(
      `${statusIcon} <b>${name}</b>`,
      `• Số dư: <code>${escapeHtml(formatVND(src.balance ?? 0))}</code>`,
      `• 🟢 Tổng thu: <code>${escapeHtml(formatVND(src.total_income ?? 0))}</code> | 🔴 Tổng chi: <code>${escapeHtml(formatVND(src.total_expense ?? 0))}</code>`,
      `• 🕒 Quét gần nhất: ${escapeHtml(formatDateTimeVN(src.last_scan_at))}`,
      ''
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

  if (env.TELEGRAM_WEBHOOK_SECRET) {
    const incomingSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
    if (!timingSafeEqual(incomingSecret, env.TELEGRAM_WEBHOOK_SECRET)) {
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
    // Handle Inline Keyboard Callback Query
    if (update?.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message?.chat?.id;
      const data = cq.data || '';
      if (env.TELEGRAM_BOT_TOKEN) {
        await fetch(`${TELEGRAM_API_BASE}/bot${env.TELEGRAM_BOT_TOKEN}/answerCallbackQuery`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ callback_query_id: cq.id }),
        }).catch(() => {});
      }
      if (!chatId) return;
      if (data === 'cmd:status') await handleStatus(env, chatId, deps);
      else if (data === 'cmd:scan') await handleScan(env, chatId, deps);
      else if (data.startsWith('cmd:report:')) await handlePeriodReport(env, chatId, data.split(':')[2], deps);
      else if (data.startsWith('cmd:bieudo:')) await handleChartCommand(env, chatId, data.split(':')[2], deps);
      else if (data.startsWith('cmd:xuat:')) await handleExportCommand(env, chatId, data.split(':')[2], deps);
      return;
    }

    const message = update?.message;
    if (!message?.chat?.id || !message?.text) return;

    const parsed = parseCommand(message.text, env.TELEGRAM_BOT_USERNAME);
    if (!parsed) return;

    const chatId = message.chat.id;
    try {
      switch (parsed.command) {
        case 'start':
        case 'menu':
          await handleMenu(env, chatId);
          break;
        case 'config':
          await handleConfig(request, env, message.chat);
          break;
        case 'add':
          await handleAdd(env, message, parsed.args, deps);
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
