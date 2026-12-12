// src/index.js

import { extractEncodedId, fetchCakeStatement, parseFlexibleTime, parseCsvImport, computeTxHash } from './cake/parser.js';
import {
  ensureSchema,
  upsertCakeSource,
  getSourcesByChat,
  getAllSources,
  updateSourceSettings,
  updateSourceSettingsAdmin,
  setAllSourcesActiveForChat,
  getSourceById,
  getSourceByIdAdmin,
  deleteCakeSource,
  deleteCakeSourceAdmin,
  getPeriodReportStats,
  getDailySeriesForChat,
  searchTransactionsForChat,
  getTransactionsForExport,
  getSetting,
  setSetting,
  insertTransactionsBatch,
  getTransactionById,
  updateTransaction,
  deleteTransaction,
  createSession,
  validateAndTouchSession,
  revokeSession,
} from './db/queries.js';
import { runScheduledScan, scanSingleSource, backfillSourceHistory } from './cron/scanner.js';
import { extractTokenFromRequest, signMagicToken, verifyMagicToken } from './telegram/auth.js';
import { handleTelegramWebhook, sendNotifyEvent, sendTransactionAlert, TELEGRAM_BOT_COMMANDS, normalizeMenuConfig, registerBotCommands, getTelegramBotToken } from './telegram/bot.js';
import {
  handleGetTransactions,
  handleGetAnalytics,
  handleExportCsv,
} from './api/analytics.js';
import { renderAppHtml } from './ui/page.js';

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

const HTML_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
].join('; ');

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
    },
  });
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function generateRandomPassword(length = 12) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

async function getOrInitAdminPassword(env) {
  const stored = await getSetting(env.DB, 'admin_password');
  if (stored) {
    return { password: stored, fromEnv: false };
  }
  if (env.ADMIN_PASSWORD && String(env.ADMIN_PASSWORD).trim()) {
    return { password: String(env.ADMIN_PASSWORD).trim(), fromEnv: true };
  }
  const generated = generateRandomPassword(12);
  await setSetting(env.DB, 'admin_password', generated);
  return { password: generated, fromEnv: false };
}

async function getShareVersion(db) {
  const v = await getSetting(db, 'public_share_version');
  const num = Number.parseInt(v || '1', 10);
  return Number.isFinite(num) && num >= 1 ? num : 1;
}

async function bumpShareVersion(db) {
  const next = (await getShareVersion(db)) + 1;
  await setSetting(db, 'public_share_version', String(next));
  return next;
}

async function verifyActiveToken(token, env) {
  const verified = await verifyMagicToken(token, env.AUTH_SECRET);
  if (!verified.valid) return verified;
  if (verified.payload?.role === 'viewer') {
    const currentSv = await getShareVersion(env.DB);
    if (Number(verified.payload.sv || 1) !== currentSv) {
      return { valid: false, error: 'Liên kết chia sẻ đã bị thu hồi.' };
    }
    return verified;
  }
  if (env?.DB && verified.payload?.jti) {
    const sess = await validateAndTouchSession(env.DB, verified.payload.jti);
    if (!sess.valid) {
      return { valid: false, error: sess.error };
    }
  }
  return verified;
}

async function authenticateApi(request, env) {
  const token = extractTokenFromRequest(request);
  const verified = await verifyActiveToken(token, env);
  if (!verified.valid) return null;
  return verified.payload;
}

async function addAndSyncSource(env, chatId, rawUrlOrId, meta = {}) {
  const encodedId = extractEncodedId(rawUrlOrId);
  const sourceUrl = `https://statement.cake.vn/view?encoded_id=${encodedId}`;

  const preview = await fetchCakeStatement(encodedId, { maxPages: 1 });
  const g = preview.groupInfo || {};

  const source = await upsertCakeSource(env.DB, {
    chatId,
    chatType: meta.chatType || 'private',
    chatTitle: meta.chatTitle || null,
    encodedId,
    sourceUrl,
    aliasName: meta.aliasName || g.group_name || `Quỹ ${encodedId.slice(0, 6)}`,
    ownerName: g.owner_name || null,
    accountId: g.account_id || null,
    balance: g.balance || 0,
    totalIncome: g.total_income || 0,
    totalExpense: g.total_expense || 0,
    notifyType: meta.notifyType || 'all',
    minAmount: meta.minAmount || 0,
    notifyEnabled: meta.notifyEnabled !== undefined ? meta.notifyEnabled : true,
    scanIntervalMinutes: meta.scanIntervalMinutes !== undefined ? meta.scanIntervalMinutes : 5,
  });

  await scanSingleSource(env, source, {
    notifyCallback: (ev) => sendNotifyEvent(env, ev),
    sendInitialSummary: Boolean(meta.sendInitialSummary),
  });

  return source;
}


function normalizeDomain(input) {
  let raw = String(input || '').trim().toLowerCase();
  if (!raw) return '';
  raw = raw.replace(/^https?:\/\//, '').split('/')[0].trim();
  return raw;
}

function generateWebhookSecret(length = 48) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

async function getOrInitWebhookSecret(env) {
  let secret = await getSetting(env.DB, 'telegram_webhook_secret');
  if (!secret) {
    secret = (env.TELEGRAM_WEBHOOK_SECRET && String(env.TELEGRAM_WEBHOOK_SECRET).trim()) || generateWebhookSecret(48);
    await setSetting(env.DB, 'telegram_webhook_secret', secret);
  }
  return secret;
}

function maskBotToken(token) {
  const s = String(token || '').trim();
  if (!s) return '';
  if (s.length <= 12) return '••••••••';
  return `${s.slice(0, 8)}••••••${s.slice(-6)}`;
}

async function syncTelegramWebhook(env, origin, secretToken) {
  const botToken = await getTelegramBotToken(env);
  if (!botToken) return { ok: false, error: 'Chưa cấu hình Telegram Bot Token trong Cài đặt.' };
  const webhookUrl = `${origin}/api/telegram/webhook`;
  const res = await fetch(`https://api.telegram.org/bot${botToken}/setWebhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: webhookUrl,
      secret_token: secretToken,
      allowed_updates: ['message', 'callback_query'],
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok && data.ok) {
    await setSetting(env.DB, 'telegram_webhook_synced', '1');
    return { ok: true };
  }
  return { ok: false, error: data.description || `HTTP ${res.status}` };
}

async function getTelegramAdminUsers(db) {
  const raw = await getSetting(db, 'telegram_admin_users');
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map((x) => String(x).trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

async function getTelegramMenuConfig(db) {
  const raw = await getSetting(db, 'telegram_menu_config');
  if (!raw) return normalizeMenuConfig(null);
  try {
    return normalizeMenuConfig(JSON.parse(raw));
  } catch {
    return normalizeMenuConfig(null);
  }
}

function computeShareTtlSeconds(body) {
  if (body?.ttl_value !== undefined && body?.ttl_unit) {
    const val = Math.max(1, Number(body.ttl_value) || 1);
    const unitMap = {
      minute: 60,
      hour: 3600,
      day: 86400,
      week: 7 * 86400,
      month: 30 * 86400,
      year: 365 * 86400,
    };
    const mult = unitMap[String(body.ttl_unit).toLowerCase()] || 86400;
    const labelMap = {
      minute: 'phút',
      hour: 'giờ',
      day: 'ngày',
      week: 'tuần',
      month: 'tháng',
      year: 'năm',
    };
    const secs = Math.min(5 * 365 * 86400, Math.max(60, Math.trunc(val * mult)));
    return { ttlSeconds: secs, expiresLabel: `${Math.trunc(val)} ${labelMap[body.ttl_unit] || 'ngày'}` };
  }
  const days = Math.min(365, Math.max(1, Math.trunc(Number(body?.ttl_days || 7))));
  return { ttlSeconds: days * 86400, expiresLabel: `${days} ngày` };
}

const botDeps = {
  registerSession: (env, session) => createSession(env.DB, session),
  isTelegramAdmin: async (env, userId) => {
    const admins = await getTelegramAdminUsers(env.DB);
    return admins.includes(String(userId));
  },
  getTelegramMenuConfig: (env) => getTelegramMenuConfig(env.DB),
  getWebhookSecret: async (env) => {
    const synced = await getSetting(env.DB, 'telegram_webhook_synced');
    if (synced === '1' || env.TELEGRAM_WEBHOOK_SECRET) {
      return await getOrInitWebhookSecret(env);
    }
    return null;
  },
  addSource: (env, chatId, url, meta) =>
    addAndSyncSource(env, chatId, url, { ...meta, sendInitialSummary: true }),
  getSourcesStatus: (env, chatId) => getSourcesByChat(env.DB, chatId),
  getSource: (env, sourceId, chatId) => getSourceById(env.DB, sourceId, chatId),
  updateSource: (env, sourceId, chatId, settings) =>
    updateSourceSettings(env.DB, sourceId, chatId, settings),
  deleteSource: (env, sourceId, chatId) => deleteCakeSource(env.DB, sourceId, chatId),
  backfillSource: async (env, sourceId, chatId) => {
    const src = await getSourceById(env.DB, sourceId, chatId);
    if (!src) return null;
    return await backfillSourceHistory(env, src, { maxPages: 25 });
  },
  scanOneSource: async (env, sourceId, chatId) => {
    const res = await runScheduledScan(env, {
      chatId,
      sourceId,
      dueOnly: false,
      notifyCallback: (ev) => sendNotifyEvent(env, ev),
    });
    return res.results?.[0] || null;
  },
  scanChatSources: (env, chatId) =>
    runScheduledScan(env, {
      chatId,
      dueOnly: false,
      notifyCallback: (ev) => sendNotifyEvent(env, ev),
    }),
  setNotificationsPaused: (env, chatId, paused) =>
    setAllSourcesActiveForChat(env.DB, chatId, !paused),
  getPeriodReport: (env, chatId, startTs) => getPeriodReportStats(env.DB, chatId, startTs),
  getDailySeries: (env, chatId, startTs) => getDailySeriesForChat(env.DB, chatId, startTs),
  searchTransactions: (env, chatId, kw, limit) => searchTransactionsForChat(env.DB, chatId, kw, limit),
  getExportRows: (env, chatId, startTs) => getTransactionsForExport(env.DB, chatId, startTs),
};

export default {
  async fetch(request, env, ctx) {
    if (env?.DB) await ensureSchema(env.DB);
    const url = new URL(request.url);
    const { pathname } = url;

    if (env?.DB) {
      const allowedDomain = normalizeDomain(await getSetting(env.DB, 'allowed_domain'));
      if (allowedDomain) {
        const reqHost = url.host.toLowerCase();
        const reqHostname = url.hostname.toLowerCase();
        if (reqHost !== allowedDomain && reqHostname !== allowedDomain) {
          return new Response('Truy cập bị từ chối: Tên miền không được phép.', {
            status: 403,
            headers: { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS },
          });
        }
      }
    }

    if (pathname === '/api/telegram/webhook') {
      return handleTelegramWebhook(request, env, ctx, botDeps);
    }

    if (pathname === '/' && request.method === 'GET') {
      const token = url.searchParams.get('token');
      let initialContext = {};
      if (token) {
        const verified = await verifyActiveToken(token, env);
        if (verified.valid) {
          initialContext = {
            token,
            chatTitle: verified.payload.chat_title,
            chatType: verified.payload.chat_type,
            role: verified.payload.role || 'chat',
            authMethod: verified.payload.auth_method || (verified.payload.role === 'admin' ? 'password' : verified.payload.role || 'chat'),
            lockedSourceId: verified.payload.source_id || 'all',
          };
        } else {
          initialContext = { error: verified.error === 'Liên kết chia sẻ đã bị thu hồi.' ? verified.error : 'Liên kết đăng nhập đã hết hạn hoặc không hợp lệ.' };
        }
      }

      if (env?.DB) {
        const botToken = await getTelegramBotToken(env);
        if (botToken) {
          const synced = await getSetting(env.DB, 'telegram_webhook_synced');
          if (synced !== '1') {
            const whSecret = await getOrInitWebhookSecret(env);
            ctx.waitUntil(syncTelegramWebhook(env, url.origin, whSecret).catch(() => {}));
          }
        }
      }

      if (!initialContext.token && !env.ADMIN_PASSWORD) {
        const loggedIn = await getSetting(env.DB, 'admin_logged_in');
        if (loggedIn !== '1') {
          const { password } = await getOrInitAdminPassword(env);
          initialContext.autoPasswordHint = password;
        }
      }

      return new Response(renderAppHtml(initialContext), {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': HTML_CSP,
          ...SECURITY_HEADERS,
        },
      });
    }

    if (pathname === '/api/auth/login' && request.method === 'POST') {
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        const lockedUntil = Number((await getSetting(env.DB, 'login_locked_until')) || 0);
        if (lockedUntil > nowSec) {
          const waitMin = Math.ceil((lockedUntil - nowSec) / 60);
          return json({ error: `Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ${waitMin} phút.` }, 429);
        }

        const body = await request.json();
        const inputPassword = String(body?.password || '');
        if (!inputPassword) {
          return json({ error: 'Vui lòng nhập mật khẩu quản trị.' }, 400);
        }

        const { password, fromEnv } = await getOrInitAdminPassword(env);
        if (!timingSafeEqual(inputPassword, password)) {
          const failCount = Number((await getSetting(env.DB, 'login_fail_count')) || 0) + 1;
          await setSetting(env.DB, 'login_fail_count', String(failCount));
          if (failCount >= 5) {
            await setSetting(env.DB, 'login_locked_until', String(nowSec + 900));
            await setSetting(env.DB, 'login_fail_count', '0');
            return json({ error: 'Đăng nhập sai 5 lần liên tiếp. Tài khoản bị tạm khóa 15 phút.' }, 429);
          }
          return json({ error: 'Mật khẩu quản trị không đúng.' }, 401);
        }

        await setSetting(env.DB, 'login_fail_count', '0');
        await setSetting(env.DB, 'login_locked_until', '0');
        if (!fromEnv) {
          await setSetting(env.DB, 'admin_logged_in', '1');
        }

        const jti = crypto.randomUUID();
        const ttl = 7 * 86400;
        await createSession(env.DB, {
          jti,
          role: 'admin',
          chatId: 'admin',
          expiresAt: nowSec + ttl,
          nowSec,
        });

        const adminPayload = {
          jti,
          chat_id: 'admin',
          chat_type: 'admin',
          chat_title: 'Quản trị viên (Admin)',
          role: 'admin',
        };
        const token = await signMagicToken(adminPayload, env.AUTH_SECRET, ttl);

        return json({
          ok: true,
          token,
          role: 'admin',
          auth_method: 'password',
          chat_title: adminPayload.chat_title,
          chat_type: adminPayload.chat_type,
        });
      } catch {
        return json({ error: 'Yêu cầu đăng nhập không hợp lệ.' }, 400);
      }
    }

    if (pathname.startsWith('/api/')) {
      const auth = await authenticateApi(request, env);
      if (!auth) return json({ error: 'Unauthorized' }, 401);
      const isAdmin = auth.role === 'admin';
      const isViewer = auth.role === 'viewer';

      if (pathname === '/api/auth/logout' && request.method === 'POST') {
        if (auth.jti && !isViewer) {
          await revokeSession(env.DB, auth.jti);
        }
        return json({ ok: true });
      }

      if (pathname === '/api/auth/change-password' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền đổi mật khẩu.' }, 403);
        try {
          const body = await request.json();
          const currentPassword = String(body?.current_password || '');
          const newPassword = String(body?.new_password || '');
          const isTeleAdminSession = auth.auth_method === 'tele_admin';
          if (!newPassword) {
            return json({ error: 'Vui lòng nhập mật khẩu mới.' }, 400);
          }
          if (newPassword.length < 6) {
            return json({ error: 'Mật khẩu mới phải có ít nhất 6 ký tự.' }, 400);
          }
          if (!isTeleAdminSession) {
            if (!currentPassword) {
              return json({ error: 'Vui lòng nhập mật khẩu hiện tại.' }, 400);
            }
            const { password } = await getOrInitAdminPassword(env);
            if (!timingSafeEqual(currentPassword, password)) {
              return json({ error: 'Mật khẩu hiện tại không đúng.' }, 401);
            }
          }
          await setSetting(env.DB, 'admin_password', newPassword);
          await setSetting(env.DB, 'admin_logged_in', '1');
          return json({ ok: true });
        } catch {
          return json({ error: 'Yêu cầu đổi mật khẩu không hợp lệ.' }, 400);
        }
      }

      if (pathname === '/api/share' && request.method === 'POST') {
        if (isViewer) return json({ error: 'Chế độ chỉ xem không có quyền tạo link chia sẻ.' }, 403);
        try {
          const body = await request.json();
          const rawSource = body?.source_id ? String(body.source_id).trim() : 'all';
          const { ttlSeconds, expiresLabel } = computeShareTtlSeconds(body);
          let targetTitle = 'Public Dashboard (Chỉ xem)';

          if (rawSource !== 'all') {
            const sid = Number(rawSource);
            if (!Number.isFinite(sid) || sid <= 0) {
              return json({ error: 'Quỹ không hợp lệ.' }, 400);
            }
            const src = isAdmin
              ? await getSourceByIdAdmin(env.DB, sid)
              : await getSourceById(env.DB, sid, auth.chat_id);
            if (!src) return json({ error: 'Không tìm thấy quỹ.' }, 404);
            targetTitle = `Public: ${src.alias_name || src.encoded_id}`;
          }

          const sv = await getShareVersion(env.DB);
          const token = await signMagicToken(
            {
              role: 'viewer',
              chat_id: isAdmin ? 'all' : auth.chat_id,
              source_id: rawSource,
              chat_type: 'public',
              chat_title: targetTitle,
              sv,
            },
            env.AUTH_SECRET,
            ttlSeconds
          );
          const shareUrl = `${url.origin}/?token=${encodeURIComponent(token)}`;
          return json({ ok: true, share_url: shareUrl, ttl_seconds: ttlSeconds, expires_label: expiresLabel });
        } catch {
          return json({ error: 'Không thể tạo liên kết chia sẻ.' }, 400);
        }
      }

      if (pathname === '/api/share/revoke' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền thu hồi liên kết chia sẻ.' }, 403);
        const shareVersion = await bumpShareVersion(env.DB);
        return json({ ok: true, share_version: shareVersion });
      }

      if (pathname === '/api/admin/settings' && request.method === 'GET') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền xem cài đặt hệ thống.' }, 403);
        const webhookSecret = await getOrInitWebhookSecret(env);
        const botToken = await getTelegramBotToken(env);
        let webhookSynced = (await getSetting(env.DB, 'telegram_webhook_synced')) === '1';
        if (!webhookSynced && botToken) {
          const syncRes = await syncTelegramWebhook(env, url.origin, webhookSecret);
          webhookSynced = syncRes.ok;
        }
        const allowedDomain = (await getSetting(env.DB, 'allowed_domain')) || '';
        const botUsername = (await getSetting(env.DB, 'telegram_bot_username')) || '';
        const telegramAdminUsers = await getTelegramAdminUsers(env.DB);
        const telegramMenuConfig = await getTelegramMenuConfig(env.DB);
        return json({
          allowed_domain: allowedDomain,
          webhook_secret: webhookSecret,
          webhook_synced: webhookSynced,
          telegram_bot_token_configured: Boolean(botToken),
          telegram_bot_token_masked: maskBotToken(botToken),
          telegram_bot_username: botUsername,
          telegram_admin_users: telegramAdminUsers,
          telegram_menu_config: telegramMenuConfig,
          available_commands: TELEGRAM_BOT_COMMANDS,
        });
      }

      if (pathname === '/api/admin/telegram-bot' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền cấu hình Telegram Bot API.' }, 403);
        try {
          const body = await request.json();
          const botToken = String(body?.bot_token || '').trim();
          if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(botToken)) {
            return json({ error: 'Telegram Bot Token không đúng định dạng (VD: 123456789:ABCdef...).' }, 400);
          }

          const meRes = await fetch(`https://api.telegram.org/bot${botToken}/getMe`);
          const meData = await meRes.json().catch(() => ({}));
          if (!meRes.ok || !meData.ok || !meData.result?.is_bot) {
            return json({ error: `Bot Token không hợp lệ hoặc Telegram từ chối: ${meData.description || 'HTTP ' + meRes.status}` }, 400);
          }

          const botUsername = meData.result.username || '';
          await setSetting(env.DB, 'telegram_bot_token', botToken);
          await setSetting(env.DB, 'telegram_bot_username', botUsername);

          const requestedDomain = normalizeDomain(body?.allowed_domain);
          const effectiveDomain = requestedDomain || normalizeDomain(url.host);
          await setSetting(env.DB, 'allowed_domain', effectiveDomain);

          const newSecret = generateWebhookSecret(48);
          await setSetting(env.DB, 'telegram_webhook_secret', newSecret);

          const targetOrigin = effectiveDomain ? `${url.protocol}//${effectiveDomain}` : url.origin;
          const syncRes = await syncTelegramWebhook(env, targetOrigin, newSecret);
          const menuCfg = await getTelegramMenuConfig(env.DB);
          await registerBotCommands(env, menuCfg).catch(() => {});

          return json({
            ok: true,
            bot_username: botUsername,
            telegram_bot_token_configured: true,
            telegram_bot_token_masked: maskBotToken(botToken),
            allowed_domain: effectiveDomain,
            webhook_secret: newSecret,
            webhook_synced: syncRes.ok,
            sync_error: syncRes.error || null,
          });
        } catch (err) {
          return json({ error: err?.message || 'Không thể cấu hình Telegram Bot API.' }, 400);
        }
      }

      if (pathname === '/api/admin/domain' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền cấu hình tên miền.' }, 403);
        try {
          const body = await request.json();
          const domain = normalizeDomain(body?.allowed_domain);
          await setSetting(env.DB, 'allowed_domain', domain);
          return json({ ok: true, allowed_domain: domain });
        } catch {
          return json({ error: 'Tên miền không hợp lệ.' }, 400);
        }
      }

      if (pathname === '/api/admin/webhook-secret/rotate' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền rotate secret.' }, 403);
        const newSecret = generateWebhookSecret(48);
        await setSetting(env.DB, 'telegram_webhook_secret', newSecret);
        const syncRes = await syncTelegramWebhook(env, url.origin, newSecret);
        return json({
          ok: true,
          webhook_secret: newSecret,
          webhook_synced: syncRes.ok,
          sync_error: syncRes.error || null,
        });
      }

      if (pathname === '/api/admin/telegram-admins' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền cấu hình Telegram Admin.' }, 403);
        try {
          const body = await request.json();
          const rawList = Array.isArray(body?.user_ids)
            ? body.user_ids
            : String(body?.user_ids || '').split(/[\s,;]+/);
          const cleaned = [...new Set(rawList.map((x) => String(x).trim()).filter((x) => /^\d+$/.test(x)))];
          await setSetting(env.DB, 'telegram_admin_users', JSON.stringify(cleaned));
          return json({ ok: true, telegram_admin_users: cleaned });
        } catch {
          return json({ error: 'Danh sách Telegram User ID không hợp lệ.' }, 400);
        }
      }

      if (pathname === '/api/admin/telegram-menu' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền cấu hình Menu Telegram.' }, 403);
        try {
          const body = await request.json();
          const normalized = normalizeMenuConfig(body);
          await setSetting(env.DB, 'telegram_menu_config', JSON.stringify(normalized));
          await registerBotCommands(env, normalized).catch(() => {});
          return json({ ok: true, telegram_menu_config: normalized });
        } catch {
          return json({ error: 'Cấu hình Menu Telegram không hợp lệ.' }, 400);
        }
      }

      if (pathname === '/api/sources' && request.method === 'GET') {
        if (isViewer) {
          let list = [];
          if (auth.source_id && auth.source_id !== 'all') {
            const one = await getSourceByIdAdmin(env.DB, Number(auth.source_id));
            if (one && (String(auth.chat_id) === 'all' || String(one.chat_id) === String(auth.chat_id))) {
              list = [one];
            }
          } else if (String(auth.chat_id) === 'all') {
            list = await getAllSources(env.DB);
          } else {
            list = await getSourcesByChat(env.DB, auth.chat_id);
          }
          const safeItems = list.map((s) => ({
            id: s.id,
            alias_name: s.alias_name,
            balance: s.balance,
            total_income: s.total_income,
            total_expense: s.total_expense,
            last_scan_at: s.last_scan_at,
            is_active: s.is_active,
            backfill_done: s.backfill_done,
          }));
          return json({ items: safeItems });
        }

        const items = isAdmin
          ? await getAllSources(env.DB)
          : await getSourcesByChat(env.DB, auth.chat_id);
        return json({ items });
      }

      if (isViewer && !['/api/transactions', '/api/analytics', '/api/export/csv'].includes(pathname)) {
        return json({ error: 'Chế độ chỉ xem (Public Dashboard) không có quyền chỉnh sửa.' }, 403);
      }

      if (pathname === '/api/sources' && request.method === 'POST') {
        try {
          const body = await request.json();
          const targetChatId = isAdmin && body.chat_id && String(body.chat_id).trim()
            ? String(body.chat_id).trim()
            : auth.chat_id;
          const targetChatType = isAdmin && targetChatId !== 'admin' ? 'private' : auth.chat_type;
          const targetChatTitle = isAdmin && targetChatId !== 'admin' ? null : auth.chat_title;

          const source = await addAndSyncSource(env, targetChatId, body.source_url, {
            chatType: targetChatType,
            chatTitle: targetChatTitle,
            aliasName: body.alias_name,
            notifyType: body.notify_type,
            minAmount: body.min_amount,
            notifyEnabled: body.notify_enabled,
            scanIntervalMinutes: body.scan_interval_minutes,
            sendInitialSummary: false,
          });
          return json({ ok: true, source }, 201);
        } catch (err) {
          return json({ error: err.message }, 400);
        }
      }

      const sourceMatch = pathname.match(/^\/api\/sources\/(\d+)$/);
      if (sourceMatch) {
        const sourceId = Number(sourceMatch[1]);
        if (request.method === 'PATCH') {
          const body = await request.json();
          const updated = isAdmin
            ? await updateSourceSettingsAdmin(env.DB, sourceId, {
                aliasName: body.alias_name,
                notifyType: body.notify_type,
                minAmount: body.min_amount,
                isActive: body.is_active,
                notifyEnabled: body.notify_enabled,
                scanIntervalMinutes: body.scan_interval_minutes,
                chatId: body.chat_id,
              })
            : await updateSourceSettings(env.DB, sourceId, auth.chat_id, {
                aliasName: body.alias_name,
                notifyType: body.notify_type,
                minAmount: body.min_amount,
                isActive: body.is_active,
                notifyEnabled: body.notify_enabled,
                scanIntervalMinutes: body.scan_interval_minutes,
              });
          return updated ? json({ ok: true, source: updated }) : json({ error: 'Not found' }, 404);
        }
        if (request.method === 'DELETE') {
          if (isAdmin) {
            await deleteCakeSourceAdmin(env.DB, sourceId);
          } else {
            await deleteCakeSource(env.DB, sourceId, auth.chat_id);
          }
          return json({ ok: true });
        }
      }

      const backfillMatch = pathname.match(/^\/api\/sources\/(\d+)\/backfill$/);
      if (backfillMatch && request.method === 'POST') {
        const sourceId = Number(backfillMatch[1]);
        const source = isAdmin
          ? await getSourceByIdAdmin(env.DB, sourceId)
          : await getSourceById(env.DB, sourceId, auth.chat_id);
        if (!source) return json({ error: 'Not found' }, 404);
        try {
          const res = await backfillSourceHistory(env, source, { maxPages: 25 });
          return json(res);
        } catch (err) {
          return json({ error: err.message }, 500);
        }
      }

      const scanOneMatch = pathname.match(/^\/api\/sources\/(\d+)\/scan$/);
      if (scanOneMatch && request.method === 'POST') {
        const res = await runScheduledScan(env, {
          chatId: isAdmin ? null : auth.chat_id,
          sourceId: Number(scanOneMatch[1]),
          dueOnly: false,
          notifyCallback: (ev) => sendNotifyEvent(env, ev),
        });
        return json(res.results?.[0] || { ok: false, error: 'Source not found' });
      }

      if (pathname === '/api/scan' && request.method === 'POST') {
        const res = await runScheduledScan(env, {
          chatId: isAdmin ? null : auth.chat_id,
          dueOnly: false,
          notifyCallback: (ev) => sendNotifyEvent(env, ev),
        });
        return json(res);
      }

      if (pathname === '/api/transactions' && request.method === 'GET') {
        return handleGetTransactions(request, env, auth);
      }

      if (pathname === '/api/transactions/import' && request.method === 'POST') {
        if (isViewer) return json({ error: 'Chế độ chỉ xem không có quyền import.' }, 403);
        try {
          const body = await request.json();
          const sourceId = Number(body?.source_id);
          if (!sourceId) return json({ error: 'Vui lòng chọn quỹ cần import.' }, 400);

          const source = isAdmin
            ? await getSourceByIdAdmin(env.DB, sourceId)
            : await getSourceById(env.DB, sourceId, auth.chat_id);
          if (!source) return json({ error: 'Không tìm thấy quỹ.' }, 404);

          let rawItems = [];
          if (body.csv_text && String(body.csv_text).trim()) {
            rawItems = parseCsvImport(String(body.csv_text));
          } else if (Array.isArray(body.transactions)) {
            rawItems = body.transactions;
          } else {
            return json({ error: 'Thiếu dữ liệu giao dịch hoặc CSV.' }, 400);
          }

          if (!rawItems.length) {
            return json({ error: 'Không có giao dịch hợp lệ để import.' }, 400);
          }
          if (rawItems.length > 500) {
            return json({ error: 'Mỗi lần import tối đa 500 giao dịch.' }, 400);
          }

          const normalized = [];
          for (const item of rawItems) {
            const rawAmt = Number(String(item.amount ?? '').replace(/[^\d-]/g, ''));
            if (!Number.isFinite(rawAmt) || rawAmt === 0) continue;
            const txType = item.txType || item.tx_type || (rawAmt < 0 ? 'expense' : 'income');
            if (!['income', 'expense'].includes(txType)) continue;
            const absAmt = Math.abs(Math.trunc(rawAmt));
            const signedAmt = txType === 'expense' ? -absAmt : absAmt;

            let txTimeStr = item.txTimeStr;
            let txTimestamp = item.txTimestamp;
            if (!txTimeStr || !txTimestamp) {
              const parsedTime = parseFlexibleTime(item.tx_time_str || item.txTimeStr);
              txTimeStr = parsedTime.txTimeStr;
              txTimestamp = parsedTime.txTimestamp;
            }

            const title = item.title || (txType === 'income' ? 'Nhận tiền' : 'Chuyển tiền');
            const description = String(item.description || '').trim();
            const detail = String(item.detail || '').trim();
            const note = String(item.note || '').trim();

            const txHash = await computeTxHash({
              sourceId: source.id,
              txTimestamp,
              amount: signedAmt,
              txType,
              title,
              description,
              detail,
            });

            normalized.push({
              txHash,
              title,
              description,
              detail,
              note,
              amount: signedAmt,
              txType,
              txTimeStr,
              txTimestamp,
              isRefund: false,
            });
          }

          if (!normalized.length) {
            return json({ error: 'Không có giao dịch hợp lệ sau khi kiểm tra.' }, 400);
          }

          const inserted = await insertTransactionsBatch(env.DB, source.id, source.chat_id, normalized, true);
          return json({
            ok: true,
            total_received: normalized.length,
            inserted_count: inserted.length,
            skipped_duplicates: normalized.length - inserted.length,
          });
        } catch (err) {
          return json({ error: err?.message || 'Lỗi import giao dịch.' }, 400);
        }
      }


      if (pathname === '/api/transactions/resend' && request.method === 'POST') {
        if (isViewer) return json({ error: 'Chế độ chỉ xem không có quyền gửi lại Telegram.' }, 403);
        try {
          const body = await request.json();
          const txIds = Array.isArray(body?.tx_ids)
            ? [...new Set(body.tx_ids.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0))]
            : [];
          if (!txIds.length) return json({ error: 'Vui lòng chọn ít nhất 1 giao dịch để gửi.' }, 400);
          if (txIds.length > 20) return json({ error: 'Mỗi lần chỉ gửi tối đa 20 giao dịch để tránh giới hạn Telegram.' }, 400);

          const target = ['source', 'self', 'custom'].includes(body?.target) ? body.target : 'source';
          const customChatId = String(body?.target_chat_id || '').trim();
          const teleAdmins = await getTelegramAdminUsers(env.DB);

          let sentCount = 0;
          let failedCount = 0;
          const errors = [];

          for (const id of txIds) {
            const tx = await getTransactionById(env.DB, id, isAdmin ? null : auth.chat_id);
            if (!tx) {
              failedCount++;
              errors.push(`#${id}: Không tìm thấy giao dịch`);
              continue;
            }

            const src = await getSourceByIdAdmin(env.DB, tx.source_id);
            let destChatId = null;

            if (target === 'source') {
              if (src?.chat_id && src.chat_id !== 'admin') {
                destChatId = src.chat_id;
              } else if (customChatId && /^-?\d+$/.test(customChatId)) {
                destChatId = customChatId;
              } else if (teleAdmins.length > 0) {
                destChatId = teleAdmins[0];
              }
            } else if (target === 'self') {
              if (!isAdmin && auth.chat_id && auth.chat_id !== 'admin') {
                destChatId = auth.chat_id;
              } else if (customChatId && /^-?\d+$/.test(customChatId)) {
                destChatId = customChatId;
              } else if (teleAdmins.length > 0) {
                destChatId = teleAdmins[0];
              }
            } else if (target === 'custom') {
              if (/^-?\d+$/.test(customChatId)) {
                destChatId = customChatId;
              }
            }

            if (!destChatId) {
              failedCount++;
              errors.push(`#${id}: Chưa có Telegram Chat ID đích hợp lệ`);
              continue;
            }

            try {
              await sendTransactionAlert(env, destChatId, src || { alias_name: 'Quỹ Cake' }, {
                txType: tx.tx_type,
                amount: tx.amount,
                description: tx.description,
                detail: tx.detail,
                note: tx.note,
                txTimeStr: tx.tx_time_str,
                txTimestamp: tx.tx_timestamp,
              });
              sentCount++;
            } catch (err) {
              failedCount++;
              errors.push(`#${id}: ${err?.message || 'Lỗi gửi Telegram'}`);
            }
          }

          return json({
            ok: sentCount > 0,
            sent_count: sentCount,
            failed_count: failedCount,
            errors: errors.slice(0, 5),
          }, sentCount > 0 ? 200 : 400);
        } catch (err) {
          return json({ error: err?.message || 'Không thể gửi lại giao dịch.' }, 400);
        }
      }

      const txItemMatch = pathname.match(/^\/api\/transactions\/(\d+)$/);
      if (txItemMatch) {
        if (isViewer) return json({ error: 'Chế độ chỉ xem không có quyền chỉnh sửa.' }, 403);
        const txId = Number(txItemMatch[1]);
        const existing = await getTransactionById(env.DB, txId, isAdmin ? null : auth.chat_id);
        if (!existing) return json({ error: 'Không tìm thấy giao dịch.' }, 404);

        if (request.method === 'PATCH') {
          try {
            const body = await request.json();
            const updated = await updateTransaction(env.DB, txId, isAdmin ? null : auth.chat_id, {
              description: body.description,
              detail: body.detail,
              note: body.note,
              txType: body.tx_type,
              amount: body.amount,
            });
            return json({ ok: true, transaction: updated });
          } catch (err) {
            return json({ error: err?.message || 'Không thể cập nhật giao dịch.' }, 400);
          }
        }

        if (request.method === 'DELETE') {
          await deleteTransaction(env.DB, txId, isAdmin ? null : auth.chat_id);
          return json({ ok: true });
        }
      }
      if (pathname === '/api/analytics' && request.method === 'GET') {
        return handleGetAnalytics(request, env, auth);
      }
      if (pathname === '/api/export/csv' && request.method === 'GET') {
        return handleExportCsv(request, env, auth);
      }

      return json({ error: 'Not Found' }, 404);
    }

    return new Response('Not Found', { status: 404 });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      if (env?.DB) await ensureSchema(env.DB);
      await runScheduledScan(env, {
        dueOnly: true,
        notifyCallback: (ev) => sendNotifyEvent(env, ev),
      });
    })());
  },
};
