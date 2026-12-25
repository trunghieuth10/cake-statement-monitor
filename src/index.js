// src/index.js

import { extractEncodedId, fetchCakeStatement, normalizeGatewayPayload, parseFlexibleTime, parseCsvImport, computeTxHash } from './cake/parser.js';
import {
  ensureSchema,
  upsertCakeSource,
  getSourcesByChat,
  getAllSources,
  getPublicSources,
  getActiveSources,
  updateSourceSettings,
  updateSourceSettingsAdmin,
  setAllSourcesActiveForChat,
  getSourceById,
  getSourceByCode,
  resolveSourceForChat,
  getSourceByIdAdmin,
  deleteCakeSource,
  deleteCakeSourceAdmin,
  getPeriodReportStats,
  getDailySeriesForChat,
  searchTransactionsForChat,
  getTransactionsForExport,
  getSetting,
  setSetting,
  deleteSetting,
  insertTransactionsBatch,
  getTransactionById,
  updateTransaction,
  deleteTransaction,
  deleteTransactionsBulk,
  clearSourceTransactions,
  dedupeTransactions,
  createSession,
  validateAndTouchSession,
  revokeSession,
  revokeOwnedSession,
  listActiveAdminSessions,
  listAllActiveSessions,
  listActiveSessionsForUser,
  revokeOtherAdminSessions,
  revokeOtherUserSessions,
  getSessionIdleTimeoutMinutes,
  setSessionIdleTimeoutMinutes,
  getUserPasswordHash,
  setUserPasswordHash,
  saveWebAuthnChallenge,
  consumeWebAuthnChallenge,
  listAdminPasskeys,
  hasAnyAdminPasskey,
  getAdminPasskeyById,
  createAdminPasskey,
  touchAdminPasskey,
  deleteAdminPasskey,
  RESERVED_SHARE_ALIASES,
  buildShareAliasUrl,
  createShareLink,
  getShareLinkById,
  getShareLinkStatusById,
  getShareLinkByAlias,
  updateShareLinkAlias,
  listShareLinks,
  getScanPolicy,
  setScanPolicy,
  insertWebhookLog,
  insertJobLog,
  listScanLogs,
  pruneOldScanLogs,
  clearScanLogs,
  revokeShareLinkById,
  revokeAllShareLinks,
  deleteShareLinkById,
  deleteRevokedShareLinks,
  upsertBotUser,
  isBotUserBlocked,
  listBotUsers,
  updateBotUser,
  deleteBotUser,
  getUserQuota,
  parseNotifyChatIds,
  normalizeWebhookUrl,
  parseInternalWebhookBindings,
  formatInternalWebhookBindings,
  validateInternalWebhookBindingsInput,
  getInternalWebhookBindings,
  listAvailableServiceBindings,
  normalizeWebhookHeaders,
} from './db/queries.js';
import { createFullBackup, restoreFullBackup } from './db/backup.js';
import {
  R2_CONFIG_SETTING_KEY,
  R2_LAST_BACKUP_AT_KEY,
  R2_LAST_STATUS_KEY,
  DEFAULT_R2_MAX_BACKUPS,
  DEFAULT_R2_INTERVAL_HOURS,
  validateS3Endpoint,
  normalizeS3ConfigInput,
  formatBackupKey,
  maskSecretValue,
  s3PutObject,
  s3GetObject,
  s3DeleteObject,
  s3ListObjects,
  enforceS3Retention,
} from './db/s3.js';
import { runScheduledScan, scanSingleSource, applyStatementToSource, backfillSourceHistory } from './cron/scanner.js';
import { extractTokenFromRequest, signMagicToken, verifyMagicToken, importSharedHmacKey } from './telegram/auth.js';
import {
  generateChallenge,
  parseDeviceLabel,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
} from './auth/webauthn.js';
import {
  hashPassword,
  verifyPassword,
  isPasswordHash,
  encryptSecret,
  decryptSecret,
  isEncryptedSecret,
} from './auth/crypto.js';
import { handleTelegramWebhook, sendNotifyEvent, sendWebhookNotification, sendTransactionAlert, sendMessage, buildFormalShareAnnouncement, notifyUserAccountChange, TELEGRAM_BOT_COMMANDS, DEFAULT_QUICK_MENU, normalizeMenuConfig, registerBotCommands, getTelegramBotToken } from './telegram/bot.js';
import {
  handleGetTransactions,
  handleGetAnalytics,
  handleExportCsv,
  parseSourceIdsList,
  normalizeSourceScope,
  parseTxPageSizeConfig,
} from './api/analytics.js';
import { renderAppHtml, handleStaticAssetRequest } from './ui/page.js';
import { renderErrorPageHtml } from './ui/error-page.js';

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Cache-Control': 'no-store',
};

const MAX_IMPORT_BODY_BYTES = 2 * 1024 * 1024;
const MAX_RESTORE_BODY_BYTES = 10 * 1024 * 1024;
const indexTextEncoder = new TextEncoder();
const indexTextDecoder = new TextDecoder();

export async function readJsonBodyWithLimit(request, maxBytes) {
  const limitMb = Math.round(maxBytes / (1024 * 1024));
  const tooLargeErr = () => {
    const err = new Error(`Dữ liệu tải lên vượt quá giới hạn ${limitMb} MB.`);
    err.status = 413;
    return err;
  };
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    try { await request.body?.cancel?.(); } catch {}
    throw tooLargeErr();
  }
  if (request.body && typeof request.body.getReader === 'function') {
    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch {}
          throw tooLargeErr();
        }
        chunks.push(value);
      }
    } finally {
      try { reader.releaseLock(); } catch {}
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (let i = 0; i < chunks.length; i++) {
      merged.set(chunks[i], offset);
      offset += chunks[i].byteLength;
    }
    return JSON.parse(indexTextDecoder.decode(merged));
  }
  const raw = await request.text();
  if (indexTextEncoder.encode(raw).length > maxBytes) {
    throw tooLargeErr();
  }
  return JSON.parse(raw);
}

function generateCspNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/=+$/, '');
}

export function buildHtmlCsp(nonce = '') {
  const cleanNonce = String(nonce || '').replace(/[^A-Za-z0-9+/=_-]/g, '');
  const scriptSrc = cleanNonce
    ? `script-src 'self' 'nonce-${cleanNonce}' https://cdn.jsdelivr.net`
    : "script-src 'none'";
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "connect-src 'self' https://gw.cake.vn",
    "base-uri 'none'",
    "object-src 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

function errorHtmlResponse(opts = {}) {
  const status = Number(opts.status) || 404;
  return new Response(renderErrorPageHtml(opts), {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': buildHtmlCsp(''),
      ...SECURITY_HEADERS,
    },
  });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
    },
  });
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

async function getOrInitAuthSecret(env) {
  if (env?.AUTH_SECRET && String(env.AUTH_SECRET).trim()) {
    return String(env.AUTH_SECRET).trim();
  }
  if (!env?.DB) {
    throw new Error('Missing AUTH_SECRET');
  }
  const stored = await getSetting(env.DB, 'auth_secret');
  if (stored && stored.trim()) return stored.trim();
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const generated = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  await setSetting(env.DB, 'auth_secret', generated);
  return generated;
}

let secretsMigratedPromise = null;

const CURRENT_SECRETS_MIGRATION_VERSION = '2026-12-17.1';

export function getPbkdf2Iterations(env) {
  const raw = env?.PBKDF2_ITERATIONS;
  if (raw === undefined || raw === null || String(raw).trim() === '') return 100000;
  const n = Number(raw);
  if (!Number.isFinite(n)) return 100000;
  return Math.max(10000, Math.min(100000, Math.trunc(n)));
}

async function migrateSensitiveDataAtRest(env) {
  if (!env?.DB) return;
  if (secretsMigratedPromise) return secretsMigratedPromise;
  secretsMigratedPromise = (async () => {
    try {
      // Fast-path: bỏ qua quét & mã hóa lại nếu đã migrate xong ở phiên bản hiện tại
      const migVer = await getSetting(env.DB, 'secrets_migrated_version');
      if (migVer === CURRENT_SECRETS_MIGRATION_VERSION) {
        return;
      }

      const master = await getOrInitAuthSecret(env);

      // 1. Auto-hash legacy plaintext admin_password once admin has logged in
      const loggedIn = await getSetting(env.DB, 'admin_logged_in');
      const storedPw = await getSetting(env.DB, 'admin_password');
      if (storedPw && !isPasswordHash(storedPw) && loggedIn === '1') {
        const hashed = await hashPassword(storedPw, getPbkdf2Iterations(env));
        await setSetting(env.DB, 'admin_password', hashed);
        await deleteSetting(env.DB, 'admin_initial_password_once');
      } else if (loggedIn === '1') {
        const oncePw = await getSetting(env.DB, 'admin_initial_password_once');
        if (oncePw) await deleteSetting(env.DB, 'admin_initial_password_once');
      } else if (!env.ADMIN_PASSWORD && !storedPw) {
        await getOrInitAdminPassword(env);
      }

      // 2. Encrypt plaintext telegram_bot_token & telegram_webhook_secret at rest
      for (const key of ['telegram_bot_token', 'telegram_webhook_secret']) {
        const val = await getSetting(env.DB, key);
        if (val && val.trim() && !isEncryptedSecret(val)) {
          const enc = await encryptSecret(val.trim(), master);
          await setSetting(env.DB, key, enc);
        }
      }

      // 3. Encrypt plaintext webhook_headers in cake_sources at rest
      const { results: whRows } = await env.DB
        .prepare(`SELECT id, webhook_headers FROM cake_sources WHERE webhook_headers IS NOT NULL AND webhook_headers != ''`)
        .all();
      for (const row of whRows || []) {
        if (row.webhook_headers && !isEncryptedSecret(row.webhook_headers)) {
          const enc = await encryptSecret(row.webhook_headers, master);
          await env.DB.prepare(`UPDATE cake_sources SET webhook_headers = ? WHERE id = ?`).bind(enc, Number(row.id)).run();
        }
      }
      await setSetting(env.DB, 'secrets_migrated_version', CURRENT_SECRETS_MIGRATION_VERSION);
    } catch {
      secretsMigratedPromise = null;
    }
  })();
  return secretsMigratedPromise;
}

async function getOrInitAdminPassword(env) {
  const stored = await getSetting(env.DB, 'admin_password');
  if (stored) {
    return { storedHash: stored, fromEnv: false };
  }
  if (env.ADMIN_PASSWORD && String(env.ADMIN_PASSWORD).trim()) {
    return { storedHash: String(env.ADMIN_PASSWORD).trim(), fromEnv: true };
  }
  const generated = generateRandomPassword(16);
  const hashed = await hashPassword(generated, getPbkdf2Iterations(env));
  await setSetting(env.DB, 'admin_password', hashed);
  await deleteSetting(env.DB, 'admin_initial_password_once').catch(() => {});
  console.warn(`[CAKE-BOOTSTRAP] Initial Admin password generated (not exposed publicly): ${generated}`);
  return { storedHash: hashed, fromEnv: false };
}

async function decryptSourceWebhookHeaders(source, masterSecret) {
  if (!source || !source.webhook_headers) return source;
  if (!isEncryptedSecret(source.webhook_headers)) return source;
  const dec = await decryptSecret(source.webhook_headers, masterSecret);
  return { ...source, webhook_headers: dec || null };
}

async function loadR2S3Config(env, { skipDecrypt = false } = {}) {
  const [raw, lastBackupAtRaw, rawStatus] = await Promise.all([
    getSetting(env.DB, R2_CONFIG_SETTING_KEY),
    getSetting(env.DB, R2_LAST_BACKUP_AT_KEY),
    getSetting(env.DB, R2_LAST_STATUS_KEY),
  ]);
  const lastBackupAt = Number(lastBackupAtRaw || 0) || 0;
  let lastStatus = null;
  if (rawStatus) {
    try { lastStatus = JSON.parse(rawStatus); } catch {}
  }
  const empty = {
    enabled: false,
    endpoint: '',
    bucket: '',
    region: 'auto',
    prefix: 'cake-backups/',
    access_key_id: '',
    secret_access_key: '',
    backup_password: '',
    max_backups: DEFAULT_R2_MAX_BACKUPS,
    schedule_interval_hours: DEFAULT_R2_INTERVAL_HOURS,
    last_backup_at: lastBackupAt,
    last_status: lastStatus,
  };
  if (!raw) return empty;
  try {
    const parsed = JSON.parse(raw);
    let secretKey = String(parsed.secret_access_key || '').trim();
    let backupPwd = String(parsed.backup_password || '').trim();
    if (!skipDecrypt && ((secretKey && isEncryptedSecret(secretKey)) || (backupPwd && isEncryptedSecret(backupPwd)))) {
      const master = await getOrInitAuthSecret(env);
      const [decSecret, decPwd] = await Promise.all([
        secretKey && isEncryptedSecret(secretKey) ? decryptSecret(secretKey, master) : Promise.resolve(secretKey),
        backupPwd && isEncryptedSecret(backupPwd) ? decryptSecret(backupPwd, master) : Promise.resolve(backupPwd),
      ]);
      secretKey = decSecret || '';
      backupPwd = decPwd || '';
    }
    return {
      ...empty,
      ...parsed,
      secret_access_key: secretKey,
      backup_password: backupPwd,
      max_backups: Math.max(1, Math.min(100, Number(parsed.max_backups || DEFAULT_R2_MAX_BACKUPS))),
      schedule_interval_hours: Number(parsed.schedule_interval_hours ?? DEFAULT_R2_INTERVAL_HOURS),
      last_backup_at: lastBackupAt,
      last_status: lastStatus,
    };
  } catch {
    return empty;
  }
}

async function saveR2S3Config(env, cfg) {
  const master = await getOrInitAuthSecret(env);
  const [encSecret, encPwd] = await Promise.all([
    cfg.secret_access_key ? encryptSecret(cfg.secret_access_key, master) : Promise.resolve(''),
    cfg.backup_password ? encryptSecret(cfg.backup_password, master) : Promise.resolve(''),
  ]);
  const stored = {
    enabled: Boolean(cfg.enabled),
    endpoint: cfg.endpoint || '',
    bucket: cfg.bucket || '',
    region: cfg.region || 'auto',
    prefix: cfg.prefix || '',
    access_key_id: cfg.access_key_id || '',
    secret_access_key: encSecret,
    backup_password: encPwd,
    max_backups: cfg.max_backups || DEFAULT_R2_MAX_BACKUPS,
    schedule_interval_hours: cfg.schedule_interval_hours ?? DEFAULT_R2_INTERVAL_HOURS,
  };
  await setSetting(env.DB, R2_CONFIG_SETTING_KEY, JSON.stringify(stored));
}

function toPublicR2Config(cfg) {
  return {
    enabled: Boolean(cfg.enabled),
    endpoint: cfg.endpoint || '',
    bucket: cfg.bucket || '',
    region: cfg.region || 'auto',
    prefix: cfg.prefix || '',
    access_key_id: cfg.access_key_id || '',
    secret_access_key_configured: Boolean(cfg.secret_access_key),
    secret_access_key_masked: maskSecretValue(cfg.secret_access_key),
    backup_password_configured: Boolean(cfg.backup_password),
    max_backups: cfg.max_backups || DEFAULT_R2_MAX_BACKUPS,
    schedule_interval_hours: cfg.schedule_interval_hours ?? DEFAULT_R2_INTERVAL_HOURS,
    last_backup_at: Number(cfg.last_backup_at || 0),
    last_status: cfg.last_status || null,
  };
}

async function performR2BackupNow(env, overridePassword = '', preloadedCfg = null) {
  const cfg = preloadedCfg || await loadR2S3Config(env);
  const pwd = String(overridePassword || cfg.backup_password || '').trim();
  if (pwd.length < 8) {
    throw new Error('Cần cấu hình mật khẩu mã hóa bản sao lưu R2/S3 (tối thiểu 8 ký tự).');
  }
  const masterSecret = await getOrInitAuthSecret(env);
  const { envelope, counts } = await createFullBackup(env.DB, pwd, { masterSecret });
  const key = formatBackupKey(cfg.prefix || '');
  const payloadStr = JSON.stringify(envelope);
  const putRes = await s3PutObject(cfg, key, payloadStr, 'application/json; charset=utf-8');
  const retention = await enforceS3Retention(cfg, cfg.max_backups || DEFAULT_R2_MAX_BACKUPS);
  const nowSec = Math.floor(Date.now() / 1000);
  const statusObj = {
    ok: true,
    at: nowSec,
    key,
    size_bytes: putRes.size,
    deleted_count: retention.deletedCount,
    kept_count: retention.keptCount,
  };
  await Promise.all([
    setSetting(env.DB, R2_LAST_BACKUP_AT_KEY, String(nowSec)),
    setSetting(env.DB, R2_LAST_STATUS_KEY, JSON.stringify(statusObj)),
  ]);
  return { ...statusObj, counts };
}

async function maybeRunScheduledR2Backup(env) {
  if (!env?.DB) return null;
  const metaCfg = await loadR2S3Config(env, { skipDecrypt: true });
  if (!metaCfg.enabled || !metaCfg.schedule_interval_hours || metaCfg.schedule_interval_hours <= 0) return null;
  if (!metaCfg.endpoint || !metaCfg.bucket || !metaCfg.access_key_id || !metaCfg.secret_access_key || !metaCfg.backup_password) {
    return null;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const intervalSec = metaCfg.schedule_interval_hours * 3600;
  if (metaCfg.last_backup_at > 0 && (nowSec - metaCfg.last_backup_at) < intervalSec) {
    return null;
  }
  const fullCfg = await loadR2S3Config(env, { skipDecrypt: false });
  if (!fullCfg.secret_access_key || (fullCfg.backup_password || '').length < 8) {
    return null;
  }
  try {
    return await performR2BackupNow(env, '', fullCfg);
  } catch (err) {
    const failStatus = {
      ok: false,
      at: nowSec,
      error: err instanceof Error ? err.message : String(err),
    };
    await setSetting(env.DB, R2_LAST_STATUS_KEY, JSON.stringify(failStatus)).catch(() => {});
    throw err;
  }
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

function extractClientMeta(request) {
  const userAgent = request?.headers?.get('User-Agent') || '';
  const cfIp = request?.headers?.get('CF-Connecting-IP') || '';
  const xff = request?.headers?.get('X-Forwarded-For') || '';
  const ipAddress = (cfIp || xff.split(',')[0] || '').trim() || null;
  const deviceLabel = parseDeviceLabel(userAgent);
  return { userAgent, ipAddress, deviceLabel };
}

async function verifyActiveToken(token, env, request = null, preloadedShareRow = null) {
  const authSecret = await getOrInitAuthSecret(env);
  const verified = await verifyMagicToken(token, authSecret);
  if (!verified.valid) return verified;
  if (verified.payload?.role === 'viewer') {
    if (verified.payload?.share_id) {
      const currentSv = await getShareVersion(env.DB);
      if (Number(verified.payload.sv || 1) !== currentSv) {
        return { valid: false, error: 'Liên kết chia sẻ đã bị thu hồi.' };
      }
      if (env?.DB) {
        const shareId = String(verified.payload.share_id);
        const linkRow = (preloadedShareRow && String(preloadedShareRow.id) === shareId)
          ? preloadedShareRow
          : await getShareLinkStatusById(env.DB, shareId);
        if (!linkRow || Number(linkRow.revoked) === 1) {
          return { valid: false, error: 'Liên kết chia sẻ đã bị thu hồi.' };
        }
        const expAt = Number(linkRow.expires_at || 0);
        if (expAt > 0 && expAt <= Math.floor(Date.now() / 1000)) {
          return { valid: false, error: 'Liên kết chia sẻ đã hết hạn.' };
        }
      }
      return verified;
    }
    // Phiên viewer không phải public share (ví dụ thành viên nhóm mở từ /config) vẫn phải kiểm tra idle/revoke nếu có jti
    if (env?.DB && verified.payload?.jti) {
      const getMeta = request ? () => extractClientMeta(request) : null;
      const sess = await validateAndTouchSession(env.DB, verified.payload.jti, Math.floor(Date.now() / 1000), getMeta);
      if (!sess.valid) {
        return { valid: false, error: sess.error };
      }
    }
    return verified;
  }
  if (env?.DB && verified.payload?.jti) {
    const getMeta = request ? () => extractClientMeta(request) : null;
    const sess = await validateAndTouchSession(env.DB, verified.payload.jti, Math.floor(Date.now() / 1000), getMeta);
    if (!sess.valid) {
      return { valid: false, error: sess.error };
    }
  }
  return verified;
}

async function authenticateApi(request, env, preParsedUrl = null) {
  const token = extractTokenFromRequest(request, preParsedUrl);
  const verified = await verifyActiveToken(token, env, request);
  if (!verified.valid) return null;
  return verified.payload;
}

async function resolveAndCacheChatMeta(env, chatId) {
  if (!env?.DB || !chatId || String(chatId) === 'admin') return null;
  const botToken = await getTelegramBotToken(env);
  if (!botToken) return null;
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/getChat?chat_id=${encodeURIComponent(String(chatId))}`);
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok && data.result) {
      const c = data.result;
      const fullName = [c.first_name, c.last_name].filter(Boolean).join(' ').trim() || null;
      const chatTitle = c.title || fullName || (c.username ? `@${c.username}` : null);
      await upsertBotUser(env.DB, {
        chatId: String(c.id),
        userId: String(c.id),
        username: c.username || null,
        fullName,
        chatType: c.type || 'private',
        chatTitle,
      });
      return { chatType: c.type || 'private', chatTitle };
    }
  } catch {}
  return null;
}

async function addAndSyncSource(env, chatId, rawUrlOrId, meta = {}) {
  const encodedId = extractEncodedId(rawUrlOrId);
  const sourceUrl = `https://statement.cake.vn/view?encoded_id=${encodedId}`;

  const preview = await fetchCakeStatement(encodedId, { maxPages: 5 });
  const g = preview.groupInfo || {};

  const masterSecret = await getOrInitAuthSecret(env);
  const internalBindings = (meta.isAdmin && meta.webhookUrl !== undefined) ? await getInternalWebhookBindings(env.DB, env) : [];
  const normWhHeaders = meta.webhookHeaders !== undefined ? normalizeWebhookHeaders(meta.webhookHeaders) : undefined;
  const encWhHeaders = normWhHeaders ? await encryptSecret(normWhHeaders, masterSecret) : normWhHeaders;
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
    notifyChatIds: meta.notifyChatIds,
    webhookUrl: meta.webhookUrl,
    webhookHeaders: encWhHeaders,
    allowedInternalHosts: internalBindings,
  });

  await applyStatementToSource(env, source, preview, {
    notifyCallback: (ev) => sendNotifyEvent(env, ev),
    sendInitialSummary: Boolean(meta.sendInitialSummary),
  });

  return normWhHeaders !== undefined ? { ...source, webhook_headers: normWhHeaders || null } : source;
}


const DEFAULT_APP_NAME = 'CAKE • Quản lý quỹ chung';

async function getAppName(db) {
  if (!db) return DEFAULT_APP_NAME;
  const saved = String((await getSetting(db, 'app_name')) || '').trim();
  return saved || DEFAULT_APP_NAME;
}

async function getTxTableConfig(db) {
  if (!db) return parseTxPageSizeConfig(null, 20);
  const [optsRaw, defRaw] = await Promise.all([
    getSetting(db, 'tx_page_size_options'),
    getSetting(db, 'default_tx_page_size'),
  ]);
  return parseTxPageSizeConfig(optsRaw, defRaw);
}

function normalizeDomain(input) {
  let raw = String(input || '').trim().toLowerCase();
  if (!raw) return '';
  raw = raw.replace(/^https?:\/\//, '').split('/')[0].trim();
  if (!raw || !/^[a-z0-9.-]+(:\d+)?$/.test(raw)) {
    throw new Error('Tên miền không hợp lệ.');
  }
  return raw;
}

let _allowedDomainsCache = { raw: undefined, list: [] };

export function parseAllowedDomains(raw) {
  const key = raw === null || raw === undefined ? '' : String(raw);
  if (_allowedDomainsCache.raw === key) {
    return [..._allowedDomainsCache.list];
  }
  const parts = key
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const seen = new Set();
  const out = [];
  for (const p of parts) {
    const d = normalizeDomain(p);
    if (d && !seen.has(d)) {
      seen.add(d);
      out.push(d);
    }
  }
  _allowedDomainsCache = { raw: key, list: out };
  return [...out];
}

export function normalizeAllowedDomainsStr(raw) {
  return parseAllowedDomains(raw).join(', ');
}

export function normalizePublicUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (s.length > 255) {
    throw new Error('Public URL tối đa 255 ký tự.');
  }
  if (/[\x00-\x1f\x7f\s]/.test(s)) {
    throw new Error('Public URL không được chứa khoảng trắng hoặc ký tự điều khiển.');
  }
  let candidate = s;
  if (!/^https?:\/\//i.test(candidate)) {
    const colonIdx = candidate.indexOf(':');
    const slashIdx = candidate.indexOf('/');
    const hasScheme = colonIdx > 0 && (slashIdx === -1 || colonIdx < slashIdx) && !/^(?:\[[^\]]+\]|[a-z0-9.-]+):\d+(?:\/|$)/i.test(candidate);
    if (hasScheme) {
      throw new Error('Public URL chỉ hỗ trợ giao thức http:// hoặc https://.');
    }
    candidate = `https://${candidate}`;
  }
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Public URL không đúng định dạng (ví dụ: https://cake.example.com).');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Public URL chỉ hỗ trợ giao thức http:// hoặc https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Public URL không được chứa thông tin đăng nhập (user:pass@).');
  }
  if (!parsed.hostname || !/^[a-z0-9.\[\]:-]+$/i.test(parsed.hostname) || parsed.hostname.includes('..')) {
    throw new Error('Tên miền trong Public URL không hợp lệ.');
  }
  return parsed.origin;
}

function normalizePublicUrlSafe(raw) {
  try {
    return normalizePublicUrl(raw);
  } catch {
    return '';
  }
}

async function getConfiguredPublicUrl(env) {
  const dbRaw = env?.DB ? await getSetting(env.DB, 'public_url').catch(() => '') : '';
  const dbPublicUrl = normalizePublicUrlSafe(dbRaw);
  const envPublicUrl = normalizePublicUrlSafe(env?.PUBLIC_URL || '');
  return {
    dbPublicUrl,
    envPublicUrl,
    configuredPublicUrl: dbPublicUrl || envPublicUrl,
  };
}

async function resolveEffectiveOrigin(env, url, { allowSecondaryHttps = false } = {}) {
  const { dbPublicUrl, envPublicUrl, configuredPublicUrl } = await getConfiguredPublicUrl(env);
  if (!configuredPublicUrl) return url.origin;
  if (allowSecondaryHttps && url.protocol === 'https:') {
    if (!dbPublicUrl) return url.origin;
    const reqHost = url.host.toLowerCase();
    const cfgHost = new URL(configuredPublicUrl).host.toLowerCase();
    const envHost = envPublicUrl ? new URL(envPublicUrl).host.toLowerCase() : '';
    if (reqHost !== cfgHost && (!envHost || reqHost !== envHost)) {
      return url.origin;
    }
  }
  return configuredPublicUrl;
}

async function resolveWebAuthnContext(env, url) {
  const origin = await resolveEffectiveOrigin(env, url, { allowSecondaryHttps: true });
  const rpId = new URL(origin).hostname;
  return { origin, rpId };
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
  const master = await getOrInitAuthSecret(env);
  const stored = await getSetting(env.DB, 'telegram_webhook_secret');
  if (stored) {
    return isEncryptedSecret(stored) ? await decryptSecret(stored, master) : stored;
  }
  const secret = (env.TELEGRAM_WEBHOOK_SECRET && String(env.TELEGRAM_WEBHOOK_SECRET).trim()) || generateWebhookSecret(48);
  await setSetting(env.DB, 'telegram_webhook_secret', await encryptSecret(secret, master));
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
  const unitLow = String(body?.ttl_unit || '').trim().toLowerCase();
  if (body?.unlimited === true || unitLow === 'unlimited' || unitLow === 'never' || unitLow === 'vinhvien') {
    return { ttlSeconds: 0, expiresLabel: 'Không giới hạn', unlimited: true };
  }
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

async function createPublicShareForScope(db, env, origin, { chatId, isAdmin, rawSourceIds = [], byId = false, ttlSeconds, expiresLabel, createdByName = null, createdFrom = null }) {
  let sourceScope = 'all';
  let targetTitle = 'Public: Tất cả các quỹ';
  const cleaned = (rawSourceIds || []).map((x) => String(x).trim()).filter(Boolean);
  if (cleaned.length > 0 && !cleaned.includes('all')) {
    const parsedRefs = [...new Set(cleaned.map((x) => String(x).trim().replace(/^#/, '')).filter((x) => {
      if (x.startsWith('id:')) return /^\d+$/.test(x.slice(3));
      return /^\d+$/.test(x) || /^[a-zA-Z0-9]{4,12}$/.test(x);
    }))];
    if (!parsedRefs.length) {
      throw new Error('Vui lòng chọn ít nhất 1 quỹ hợp lệ.');
    }
    const names = [];
    const resolvedIds = [];
    for (const ref of parsedRefs) {
      const isNum = /^\d+$/.test(ref);
      const src = !isNum && !ref.startsWith('id:')
        ? (isAdmin ? await getSourceByCode(db, ref, null) : await getSourceByCode(db, ref, chatId))
        : (byId && isNum
          ? (isAdmin ? (await getSourceByIdAdmin(db, Number(ref))) : (await getSourceById(db, Number(ref), chatId)))
          : (isAdmin
            ? (isNum ? await getSourceByIdAdmin(db, Number(ref)) : null) || (await resolveSourceForChat(db, chatId, ref))
            : await resolveSourceForChat(db, chatId, ref)));
      if (!src) throw new Error(`Không tìm thấy quỹ #${ref}.`);
      names.push(src.alias_name || src.encoded_id || `#${src.job_no || src.id}`);
      resolvedIds.push(src.id);
    }
    sourceScope = resolvedIds.join(',');
    targetTitle = names.length <= 2
      ? `Public: ${names.join(', ')}`
      : `Public: ${names.slice(0, 2).join(', ')} (+${names.length - 2} quỹ)`;
  }

  const sv = await getShareVersion(db);
  const shareId = crypto.randomUUID();
  const nowSec = Math.floor(Date.now() / 1000);
  const isUnlimited = Number(ttlSeconds) === 0;
  const tokenTtl = isUnlimited ? 100 * 365 * 86400 : Math.max(60, Number(ttlSeconds) || 7 * 86400);
  const expiresAt = isUnlimited ? 0 : nowSec + tokenTtl;
  const token = await signMagicToken(
    {
      role: 'viewer',
      chat_id: isAdmin ? 'all' : String(chatId),
      source_id: sourceScope,
      share_id: shareId,
      chat_type: 'public',
      chat_title: targetTitle,
      sv,
      never_expires: isUnlimited,
      exp: nowSec + tokenTtl,
    },
    await getOrInitAuthSecret(env),
    tokenTtl
  );
  const shareUrl = `${origin}/?token=${encodeURIComponent(token)}`;
  await createShareLink(db, {
    id: shareId,
    createdByChatId: String(chatId),
    createdByRole: isAdmin ? 'admin' : 'chat',
    createdByName,
    createdFrom,
    title: targetTitle,
    sourceIds: sourceScope,
    shareUrl,
    expiresAt,
  });
  return {
    share_id: shareId,
    share_url: shareUrl,
    title: targetTitle,
    source_ids: sourceScope,
    ttl_seconds: ttlSeconds,
    expires_at: expiresAt,
    expires_label: expiresLabel,
  };
}

export async function importTransactionsToSource(db, source, rawItems) {
  if (!rawItems || !rawItems.length) {
    throw new Error('Không có giao dịch hợp lệ để import.');
  }
  if (rawItems.length > 500) {
    throw new Error('Mỗi lần import tối đa 500 giao dịch.');
  }
  const staged = [];
  const encKey = source.encoded_id || String(source.id);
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

    staged.push({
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

  const normalized = [];
  const HASH_CHUNK = 50;
  for (let i = 0; i < staged.length; i += HASH_CHUNK) {
    const chunk = staged.slice(i, i + HASH_CHUNK);
    const hashes = await Promise.all(
      chunk.map((row) =>
        computeTxHash(encKey, {
          time: row.txTimeStr,
          amount: row.amount,
          title: row.title,
          description: row.description,
          detail: row.detail,
        })
      )
    );
    for (let j = 0; j < chunk.length; j++) {
      normalized.push({ txHash: hashes[j], ...chunk[j] });
    }
  }

  if (!normalized.length) {
    throw new Error('Không có giao dịch hợp lệ sau khi kiểm tra.');
  }

  // Tự động sửa giao dịch import cũ từng bị tính sai tx_hash ("[object Object]||0|||")
  try {
    const legacyBrokenHash = await computeTxHash('[object Object]', undefined);
    const brokenRow = await db
      .prepare(
        `SELECT id, title, description, detail, amount, tx_time_str
         FROM transactions
         WHERE source_id = ? AND tx_hash = ?
         LIMIT 1`
      )
      .bind(Number(source.id), legacyBrokenHash)
      .first();
    if (brokenRow) {
      const repairedHash = await computeTxHash(source.encoded_id || String(source.id), {
        time: brokenRow.tx_time_str || '',
        amount: Math.trunc(Number(brokenRow.amount || 0)),
        title: brokenRow.title || '',
        description: brokenRow.description || '',
        detail: brokenRow.detail || '',
      });
      const existingReal = await db
        .prepare(`SELECT id FROM transactions WHERE source_id = ? AND tx_hash = ? LIMIT 1`)
        .bind(Number(source.id), repairedHash)
        .first();
      if (existingReal) {
        await db.prepare(`DELETE FROM transactions WHERE id = ?`).bind(Number(brokenRow.id)).run();
      } else {
        await db
          .prepare(`UPDATE transactions SET tx_hash = ? WHERE id = ?`)
          .bind(repairedHash, Number(brokenRow.id))
          .run();
      }
    }
  } catch (err) {
    console.warn('Repair legacy broken import hash skipped:', err?.message || err);
  }

  const inserted = await insertTransactionsBatch(db, source.id, source.chat_id, normalized, true);
  return {
    total_received: normalized.length,
    inserted_count: inserted.length,
    skipped_duplicates: normalized.length - inserted.length,
  };
}

const botDeps = {
  getAuthSecret: (env) => getOrInitAuthSecret(env),
  registerSession: (env, session) => createSession(env.DB, session),
  touchBotUser: (env, { chat, from, lastCommand }) => {
    const chatType = chat?.type || (String(chat?.id || '').startsWith('-') ? 'group' : 'private');
    const isGroup = String(chat?.id || '').startsWith('-') || chatType === 'group' || chatType === 'supergroup' || chatType === 'channel';
    if (isGroup) {
      const chatTitle = chat?.title || (chat?.username ? `@${chat.username}` : `Nhóm ${chat?.id}`);
      return upsertBotUser(env.DB, {
        chatId: String(chat.id),
        userId: null,
        username: chat?.username || null,
        fullName: null,
        chatType,
        chatTitle,
        lastCommand,
      });
    }
    const fullName = [from?.first_name, from?.last_name].filter(Boolean).join(' ').trim() || null;
    const chatTitle = chat?.title || fullName || (from?.username ? `@${from.username}` : `Chat ${chat?.id}`);
    return upsertBotUser(env.DB, {
      chatId: String(chat.id),
      userId: from?.id ? String(from.id) : String(chat.id),
      username: from?.username || null,
      fullName,
      chatType: 'private',
      chatTitle,
      lastCommand,
    });
  },
  isBotUserBlocked: (env, chatId) => isBotUserBlocked(env.DB, chatId),
  isTelegramAdmin: async (env, userId) => {
    const admins = await getTelegramAdminUsers(env.DB);
    return admins.includes(String(userId));
  },
  getTelegramMenuConfig: (env) => getTelegramMenuConfig(env.DB),
  getWebhookSecret: async (env) => {
    if (env.TELEGRAM_WEBHOOK_SECRET && String(env.TELEGRAM_WEBHOOK_SECRET).trim()) {
      return String(env.TELEGRAM_WEBHOOK_SECRET).trim();
    }
    const botToken = await getTelegramBotToken(env);
    if (!botToken) return null;
    return await getOrInitWebhookSecret(env);
  },
  addSource: (env, chatId, url, meta) =>
    addAndSyncSource(env, chatId, url, { ...meta, sendInitialSummary: true }),
  getBotUsername: (env) => getSetting(env.DB, 'telegram_bot_username'),
  getSourcesStatus: (env, chatId) => getSourcesByChat(env.DB, chatId),
  getSource: (env, sourceId, chatId, opts) => resolveSourceForChat(env.DB, chatId, sourceId, opts),
  updateSource: async (env, sourceId, chatId, settings, opts) => {
    const resolved = await resolveSourceForChat(env.DB, chatId, sourceId, opts);
    if (!resolved) return null;
    const nextSettings = { ...settings };
    if (nextSettings.sourceUrl !== undefined && String(nextSettings.sourceUrl).trim()) {
      const encodedId = extractEncodedId(String(nextSettings.sourceUrl).trim());
      nextSettings.encodedId = encodedId;
      nextSettings.sourceUrl = `https://statement.cake.vn/view?encoded_id=${encodedId}`;
    }
    return await updateSourceSettings(env.DB, resolved.id, chatId, nextSettings);
  },
  deleteSource: async (env, sourceId, chatId, opts) => {
    const resolved = await resolveSourceForChat(env.DB, chatId, sourceId, opts);
    if (!resolved) return { meta: { changes: 0 } };
    return await deleteCakeSource(env.DB, resolved.id, chatId);
  },
  backfillSource: async (env, sourceId, chatId, opts) => {
    const src = await resolveSourceForChat(env.DB, chatId, sourceId, opts);
    if (!src) return null;
    return await backfillSourceHistory(env, src, { maxPages: 25 });
  },
  scanOneSource: async (env, sourceId, chatId, opts) => {
    const src = await resolveSourceForChat(env.DB, chatId, sourceId, opts);
    if (!src) return null;
    const res = await runScheduledScan(env, {
      chatId,
      sourceId: src.id,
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
  getPeriodReport: async (env, chatId, startTs, sourceId = null, opts) => {
    let realSid = sourceId;
    if (sourceId) {
      const resolved = await resolveSourceForChat(env.DB, chatId, sourceId, opts);
      if (resolved) realSid = resolved.id;
    }
    return getPeriodReportStats(env.DB, chatId, startTs, realSid);
  },
  getDailySeries: async (env, chatId, startTs, sourceId = null, opts) => {
    let realSid = sourceId;
    if (sourceId) {
      const resolved = await resolveSourceForChat(env.DB, chatId, sourceId, opts);
      if (resolved) realSid = resolved.id;
    }
    return getDailySeriesForChat(env.DB, chatId, startTs, realSid);
  },
  searchTransactions: (env, chatId, kw, limit) => searchTransactionsForChat(env.DB, chatId, kw, limit),
  getExportRows: async (env, chatId, startTs, sourceId = null, opts) => {
    let realSid = sourceId;
    if (sourceId) {
      const resolved = await resolveSourceForChat(env.DB, chatId, sourceId, opts);
      if (resolved) realSid = resolved.id;
    }
    return getTransactionsForExport(env.DB, chatId, startTs, realSid);
  },
  getEffectiveOrigin: async (env, requestUrl) => {
    const { configuredPublicUrl } = await getConfiguredPublicUrl(env);
    if (configuredPublicUrl) return configuredPublicUrl;
    const allowedDomains = parseAllowedDomains(await getSetting(env.DB, 'allowed_domain'));
    const u = new URL(requestUrl);
    if (!allowedDomains.length) return u.origin;
    const reqHost = u.host.toLowerCase();
    const reqHostname = u.hostname.toLowerCase();
    if (allowedDomains.includes(reqHost) || allowedDomains.includes(reqHostname)) return u.origin;
    return `${u.protocol}//${allowedDomains[0]}`;
  },
  createShareLink: (env, origin, opts) => createPublicShareForScope(env.DB, env, origin, opts),
  listShareLinks: (env, { chatId, isAdmin }) => listShareLinks(env.DB, { isAdmin, chatId }),
  getShareLinkById: (env, shareId) => getShareLinkById(env.DB, shareId),
  updateShareLinkAlias: (env, shareId, alias, { chatId, isAdmin }) =>
    updateShareLinkAlias(env.DB, shareId, alias, { isAdmin, chatId }),
  revokeShareLink: (env, shareId, { chatId, isAdmin }) => revokeShareLinkById(env.DB, shareId, { isAdmin, chatId }),
  deleteShareLink: (env, shareId, { chatId, isAdmin }) => deleteShareLinkById(env.DB, shareId, { isAdmin, chatId }),
  revokeAllShareLinks: async (env) => {
    const shareVersion = await bumpShareVersion(env.DB);
    await revokeAllShareLinks(env.DB);
    return shareVersion;
  },
  importCsvToSource: async (env, { chatId, isAdmin, sourceId, csvText, parsedItems = null, byId = false }) => {
    const rawRef = String(sourceId ?? '').trim().replace(/^#/, '');
    const isNum = /^\d+$/.test(rawRef);
    const source = !isNum
      ? (isAdmin ? await getSourceByCode(env.DB, rawRef, null) : await getSourceByCode(env.DB, rawRef, String(chatId)))
      : (byId
        ? (isAdmin ? await getSourceByIdAdmin(env.DB, Number(rawRef)) : await getSourceById(env.DB, Number(rawRef), String(chatId)))
        : (await resolveSourceForChat(env.DB, chatId, rawRef)) || (isAdmin ? await getSourceByIdAdmin(env.DB, Number(rawRef)) : null));
    if (!source) throw new Error(`Không tìm thấy quỹ #${sourceId}.`);
    const rawItems = Array.isArray(parsedItems) ? parsedItems : parseCsvImport(String(csvText || ''));
    const stats = await importTransactionsToSource(env.DB, source, rawItems);
    return { source, ...stats };
  },
  savePendingImport: (env, chatId, payload) =>
    setSetting(env.DB, `pending_import_${chatId}`, JSON.stringify(payload)),
  getPendingImport: async (env, chatId) => {
    const raw = await getSetting(env.DB, `pending_import_${chatId}`);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed?.csvText || (Date.now() - Number(parsed.createdAt || 0)) > 15 * 60 * 1000) {
        await setSetting(env.DB, `pending_import_${chatId}`, '');
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  },
  clearPendingImport: (env, chatId) => setSetting(env.DB, `pending_import_${chatId}`, ''),
  savePendingInput: (env, chatId, payload) =>
    setSetting(env.DB, `pending_input_${chatId}`, JSON.stringify({ ...payload, createdAt: Date.now() })),
  getPendingInput: async (env, chatId) => {
    const raw = await getSetting(env.DB, `pending_input_${chatId}`);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed?.type || (Date.now() - Number(parsed.createdAt || 0)) > 10 * 60 * 1000) {
        await setSetting(env.DB, `pending_input_${chatId}`, '');
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  },
  clearPendingInput: (env, chatId) => setSetting(env.DB, `pending_input_${chatId}`, ''),
  getUserQuota: (env, chatId, isAdmin = false) => getUserQuota(env.DB, chatId, isAdmin),
  listBotUsers: (env) => listBotUsers(env.DB),
  updateBotUserQuota: (env, targetChatId, { maxSources, minScanInterval }) =>
    updateBotUser(env.DB, targetChatId, { maxSources, minScanInterval }),
  getTransactionForChat: async (env, txId, chatId, isTeleAdmin = false) => {
    const tx = await getTransactionById(env.DB, txId, null);
    if (!tx) return null;
    const source = await getSourceByIdAdmin(env.DB, tx.source_id);
    if (!isTeleAdmin) {
      const chatStr = String(chatId);
      const notifyIds = source ? parseNotifyChatIds(source.notify_chat_ids, source.chat_id) : [];
      const allowed = String(tx.chat_id) === chatStr
        || (source && String(source.chat_id) === chatStr)
        || notifyIds.includes(chatStr);
      if (!allowed) return null;
    }
    return { tx, source };
  },
  getAppName: (env) => getAppName(env?.DB),
  updateTransactionNote: (env, txId, note) =>
    updateTransaction(env.DB, txId, null, { note }),
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname.startsWith('/assets/')) {
      const assetRes = handleStaticAssetRequest(request);
      if (assetRes) return assetRes;
      return new Response('Not Found', { status: 404, headers: SECURITY_HEADERS });
    }

    if (env?.DB) {
      await ensureSchema(env.DB);
      await migrateSensitiveDataAtRest(env);
    }

    if (pathname === '/healthz' && request.method === 'GET') {
      const deep = url.searchParams.get('deep') === '1';
      const hasEnvAuthSecret = Boolean(env?.AUTH_SECRET && String(env.AUTH_SECRET).trim());
      if (!env?.DB) {
        return json({ ok: false, status: 'not_ready', reason: 'MISSING_DB_BINDING', has_auth_secret: hasEnvAuthSecret }, 503);
      }
      if (!deep) {
        return json({ ok: true, status: 'ready', schema_ok: true, has_auth_secret: hasEnvAuthSecret });
      }
      try {
        await ensureSchema(env.DB);
        const { results } = await env.DB.prepare(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('app_settings', 'cake_sources', 'transactions')`
        ).all();
        const found = new Set((results || []).map((r) => r.name));
        const schemaOk = found.has('app_settings') && found.has('cake_sources') && found.has('transactions');
        if (!schemaOk) {
          return json({ ok: false, status: 'not_ready', reason: 'SCHEMA_NOT_READY', schema_ok: false, has_auth_secret: hasEnvAuthSecret }, 503);
        }
        return json({ ok: true, status: 'ready', schema_ok: true, has_auth_secret: hasEnvAuthSecret });
      } catch {
        return json({ ok: false, status: 'not_ready', reason: 'DB_PROBE_FAILED', schema_ok: false, has_auth_secret: hasEnvAuthSecret }, 503);
      }
    }

    let allowedDomains = [];
    if (env?.DB) {
      allowedDomains = parseAllowedDomains(await getSetting(env.DB, 'allowed_domain'));
      if (allowedDomains.length > 0) {
        const reqHost = url.host.toLowerCase();
        const reqHostname = url.hostname.toLowerCase();
        if (!allowedDomains.includes(reqHost) && !allowedDomains.includes(reqHostname)) {
          const appName = await getAppName(env?.DB).catch(() => 'CAKE • Quản lý quỹ chung');
          return errorHtmlResponse({
            status: 403,
            title: 'Truy cập bị từ chối',
            message: 'Tên miền hiện tại không nằm trong danh sách được phép truy cập hệ thống.',
            detail: `Host: ${url.host}`,
            appName,
            showHomeButton: false,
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
            chatId: verified.payload.chat_id ? String(verified.payload.chat_id) : '',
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
          const { configuredPublicUrl } = await getConfiguredPublicUrl(env);
          const allowedDomain = allowedDomains[0] || '';
          const syncOrigin = configuredPublicUrl && configuredPublicUrl.startsWith('https://')
            ? configuredPublicUrl
            : (allowedDomain ? `https://${allowedDomain}` : '');
          if (synced !== '1' && syncOrigin) {
            const whSecret = await getOrInitWebhookSecret(env);
            ctx.waitUntil(syncTelegramWebhook(env, syncOrigin, whSecret).catch(() => {}));
          }
        }
      }

      const [appName, txTableCfg, sessionIdleTimeoutMinutes, passkeyAvailable] = await Promise.all([
        getAppName(env?.DB),
        getTxTableConfig(env?.DB),
        env?.DB ? getSessionIdleTimeoutMinutes(env.DB).catch(() => 5) : Promise.resolve(5),
        !initialContext.token && env?.DB ? hasAnyAdminPasskey(env.DB).catch(() => false) : Promise.resolve(null),
      ]);
      initialContext.appName = appName;
      initialContext.pageSizeOptions = txTableCfg.pageSizeOptions;
      initialContext.defaultPageSize = txTableCfg.defaultPageSize;
      initialContext.sessionIdleTimeoutMinutes = sessionIdleTimeoutMinutes;
      if (passkeyAvailable !== null) {
        initialContext.passkeyAvailable = passkeyAvailable;
      }
      const cspNonce = generateCspNonce();
      initialContext.cspNonce = cspNonce;
      return new Response(renderAppHtml({ ...initialContext, externalAssets: true }), {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': buildHtmlCsp(cspNonce),
          ...SECURITY_HEADERS,
        },
      });
    }

    if (pathname === '/api/auth/login' && request.method === 'POST') {
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        const clientMeta = extractClientMeta(request);
        const ipKey = String(clientMeta.ipAddress || 'unknown').replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 64) || 'unknown';
        const failKey = `login_fail_count_${ipKey}`;
        const lockKey = `login_locked_until_${ipKey}`;
        const lockedUntil = Number((await getSetting(env.DB, lockKey)) || 0);
        if (lockedUntil > nowSec) {
          const waitMin = Math.ceil((lockedUntil - nowSec) / 60);
          return json({ error: `Đăng nhập sai quá nhiều lần từ địa chỉ này. Vui lòng thử lại sau ${waitMin} phút.` }, 429);
        }

        await env.DB.prepare(
          `DELETE FROM app_settings WHERE key LIKE 'login_locked_until_%' AND CAST(value AS INTEGER) < ?`
        ).bind(nowSec).run().catch(() => {});
        const body = await readJsonBodyWithLimit(request, 4096);
        const inputPassword = String(body?.password || '');
        if (!inputPassword) {
          return json({ error: 'Vui lòng nhập mật khẩu quản trị.' }, 400);
        }

        const { storedHash, fromEnv } = await getOrInitAdminPassword(env);
        const pwCheck = await verifyPassword(inputPassword, storedHash, getPbkdf2Iterations(env));
        if (!pwCheck.ok) {
          const failCount = Number((await getSetting(env.DB, failKey)) || 0) + 1;
          await setSetting(env.DB, failKey, String(failCount));
          if (failCount >= 5) {
            await setSetting(env.DB, lockKey, String(nowSec + 900));
            await deleteSetting(env.DB, failKey);
            return json({ error: 'Đăng nhập sai 5 lần liên tiếp. Địa chỉ IP này bị tạm khóa 15 phút.' }, 429);
          }
          return json({ error: 'Mật khẩu quản trị không đúng.' }, 401);
        }

        await deleteSetting(env.DB, failKey);
        await deleteSetting(env.DB, lockKey);
        if (!fromEnv) {
          if (pwCheck.needsRehash) {
            await setSetting(env.DB, 'admin_password', await hashPassword(inputPassword, getPbkdf2Iterations(env)));
          }
          await setSetting(env.DB, 'admin_logged_in', '1');
          await deleteSetting(env.DB, 'admin_initial_password_once');
        }

        const jti = crypto.randomUUID();
        const ttl = 7 * 86400;
        await createSession(env.DB, {
          jti,
          role: 'admin',
          chatId: 'admin',
          authMethod: 'password',
          deviceLabel: clientMeta.deviceLabel,
          userAgent: clientMeta.userAgent,
          ipAddress: clientMeta.ipAddress,
          expiresAt: nowSec + ttl,
          nowSec,
        });

        const adminPayload = {
          jti,
          chat_id: 'admin',
          chat_type: 'admin',
          chat_title: 'Quản trị viên (Admin)',
          role: 'admin',
          auth_method: 'password',
        };
        const token = await signMagicToken(adminPayload, await getOrInitAuthSecret(env), ttl);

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

    if (pathname === '/api/auth/passkey/status' && request.method === 'GET') {
      const list = await listAdminPasskeys(env.DB);
      return json({ available: list.length > 0, count: list.length });
    }

    if (pathname === '/api/auth/passkey/login/options' && request.method === 'POST') {
      const nowSec = Math.floor(Date.now() / 1000);
      const clientMeta = extractClientMeta(request);
      const ipKey = String(clientMeta.ipAddress || 'unknown').replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 64) || 'unknown';
      const rlKey = `pk_opts_rl_${ipKey}`;
      const rawRl = await getSetting(env.DB, rlKey).catch(() => null);
      let rlCount = 0;
      let rlResetAt = nowSec + 60;
      if (rawRl) {
        const [cStr, rStr] = String(rawRl).split(':');
        const parsedReset = Number(rStr || 0);
        if (parsedReset > nowSec) {
          rlCount = Number(cStr || 0);
          rlResetAt = parsedReset;
        }
      }
      if (rlCount >= 20) {
        return json({ error: 'Quá nhiều yêu cầu xác thực Passkey. Vui lòng thử lại sau 1 phút.' }, 429);
      }
      await setSetting(env.DB, rlKey, `${rlCount + 1}:${rlResetAt}`).catch(() => {});
      const passkeys = await listAdminPasskeys(env.DB);
      if (!passkeys.length) {
        return json({ error: 'Chưa có Passkey nào được đăng ký cho tài khoản quản trị.' }, 400);
      }
      const challenge = generateChallenge(32);
      await saveWebAuthnChallenge(env.DB, { challenge, purpose: 'login', ttlSeconds: 300 });
      const { rpId } = await resolveWebAuthnContext(env, url);
      const allowCredentials = passkeys.map((pk) => {
        let transports;
        try {
          transports = pk.transports ? JSON.parse(pk.transports) : undefined;
        } catch {}
        return {
          type: 'public-key',
          id: pk.id,
          ...(Array.isArray(transports) && transports.length ? { transports } : {}),
        };
      });
      return json({
        challenge,
        timeout: 60000,
        rpId,
        userVerification: 'required',
        allowCredentials,
      });
    }

    if (pathname === '/api/auth/passkey/login/verify' && request.method === 'POST') {
      try {
        const body = await request.json();
        const credentialId = String(body?.id || '').trim();
        const challenge = String(body?.challenge || '').trim();
        if (!credentialId || !challenge || !body?.response) {
          return json({ error: 'Thiếu dữ liệu xác thực Passkey.' }, 400);
        }
        const okChallenge = await consumeWebAuthnChallenge(env.DB, challenge, 'login');
        if (!okChallenge) {
          return json({ error: 'Phiên xác thực Passkey đã hết hạn. Vui lòng thử lại.' }, 400);
        }
        const stored = await getAdminPasskeyById(env.DB, credentialId);
        if (!stored) {
          return json({ error: 'Passkey không tồn tại hoặc đã bị xóa.' }, 401);
        }
        const { origin: expectedOrigin, rpId: expectedRpId } = await resolveWebAuthnContext(env, url);
        const { newSignCount } = await verifyAuthenticationResponse({
          response: body.response,
          expectedChallenge: challenge,
          expectedOrigin,
          expectedRpId,
          storedCredential: stored,
        });
        await touchAdminPasskey(env.DB, stored.id, newSignCount);

        const nowSec = Math.floor(Date.now() / 1000);
        const jti = crypto.randomUUID();
        const ttl = 7 * 86400;
        const clientMeta = extractClientMeta(request);
        await createSession(env.DB, {
          jti,
          role: 'admin',
          chatId: 'admin',
          authMethod: 'passkey',
          deviceLabel: clientMeta.deviceLabel,
          userAgent: clientMeta.userAgent,
          ipAddress: clientMeta.ipAddress,
          expiresAt: nowSec + ttl,
          nowSec,
        });
        const adminPayload = {
          jti,
          chat_id: 'admin',
          chat_type: 'admin',
          chat_title: 'Quản trị viên (Admin)',
          role: 'admin',
          auth_method: 'passkey',
        };
        const token = await signMagicToken(adminPayload, await getOrInitAuthSecret(env), ttl);
        return json({
          ok: true,
          token,
          role: 'admin',
          auth_method: 'passkey',
          chat_title: adminPayload.chat_title,
          chat_type: adminPayload.chat_type,
        });
      } catch (err) {
        return json({ error: err?.message || 'Đăng nhập bằng Passkey thất bại.' }, 401);
      }
    }

    if (pathname.startsWith('/api/')) {
      const auth = await authenticateApi(request, env, url);
      if (!auth) return json({ error: 'Unauthorized' }, 401);
      const isAdmin = auth.role === 'admin';
      const isViewer = auth.role === 'viewer';

      if (request.method === 'GET') {
        if (pathname === '/api/transactions') {
          return handleGetTransactions(request, env, auth);
        }
        if (pathname === '/api/analytics') {
          return handleGetAnalytics(request, env, auth);
        }
        if (pathname === '/api/sources') {
          if (isViewer) {
            const allowedIds = parseSourceIdsList(auth.source_id);
            const list = await getPublicSources(env.DB, auth.chat_id, allowedIds);
            const safeItems = list.map((s) => ({
              id: s.id,
              job_no: s.job_no,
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

          const [rawItems, masterSec, scanPolicy, quota] = await Promise.all([
            isAdmin ? getAllSources(env.DB) : getSourcesByChat(env.DB, auth.chat_id),
            getOrInitAuthSecret(env),
            getScanPolicy(env.DB).catch(() => ({ maxConsecutiveErrors: 3 })),
            getUserQuota(env.DB, auth.chat_id, isAdmin).catch(() => null),
          ]);
          const maxConsecutiveErrors = Math.max(1, Number(scanPolicy?.maxConsecutiveErrors || 3));
          const items = await Promise.all(
            rawItems.map(async (s) => ({
              ...(await decryptSourceWebhookHeaders(s, masterSec)),
              max_consecutive_scan_errors: maxConsecutiveErrors,
            }))
          );
          return json({ items, max_consecutive_scan_errors: maxConsecutiveErrors, quota });
        }
        if (pathname === '/api/quota') {
          if (isViewer) return json({ error: 'Public mode has no quota.' }, 403);
          const quota = await getUserQuota(env.DB, auth.chat_id, isAdmin);
          return json(quota);
        }
      }

      if (pathname === '/api/auth/logout' && request.method === 'POST') {
        if (auth.jti && !isViewer) {
          await revokeSession(env.DB, auth.jti);
        }
        return json({ ok: true });
      }

      if (pathname === '/api/me/account' && request.method === 'GET') {
        if (isViewer) return json({ error: 'Chế độ chỉ xem không có tài khoản.' }, 403);
        const idleTimeoutMinutes = await getSessionIdleTimeoutMinutes(env.DB);
        if (isAdmin) {
          return json({
            ok: true,
            role: 'admin',
            chat_id: 'admin',
            has_password: true,
            auth_method: auth.auth_method || 'password',
            session_idle_timeout_minutes: idleTimeoutMinutes,
          });
        }
        const existingHash = await getUserPasswordHash(env.DB, auth.chat_id);
        return json({
          ok: true,
          role: auth.role,
          chat_id: String(auth.chat_id),
          has_password: Boolean(existingHash),
          auth_method: auth.auth_method || 'magic_link',
          session_idle_timeout_minutes: idleTimeoutMinutes,
        });
      }

      if (pathname === '/api/me/sessions' && request.method === 'GET') {
        if (isViewer) return json({ error: 'Chế độ chỉ xem không có phiên đăng nhập.' }, 403);
        const [rows, idleTimeoutMinutes] = await Promise.all([
          listActiveSessionsForUser(env.DB, auth.chat_id, isAdmin),
          getSessionIdleTimeoutMinutes(env.DB),
        ]);
        const items = rows.map((r) => ({
          jti: r.jti,
          role: r.role,
          chat_id: r.chat_id,
          auth_method: r.auth_method || 'password',
          device_label: r.device_label || parseDeviceLabel(r.user_agent || ''),
          ip_address: r.ip_address || 'Không rõ',
          last_activity_at: r.last_activity_at,
          created_at: r.created_at,
          expires_at: r.expires_at,
          is_current: Boolean(auth.jti && r.jti === auth.jti),
        }));
        return json({ items, session_idle_timeout_minutes: idleTimeoutMinutes });
      }

      if (pathname === '/api/me/sessions/revoke-others' && request.method === 'POST') {
        if (isViewer) return json({ error: 'Chế độ chỉ xem không có quyền thu hồi phiên.' }, 403);
        if (!auth.jti) return json({ error: 'Không xác định được phiên hiện tại.' }, 400);
        await revokeOtherUserSessions(env.DB, auth.chat_id, auth.jti, isAdmin);
        return json({ ok: true });
      }

      const mySessionDelMatch = pathname.match(/^\/api\/me\/sessions\/([^/]+)$/);
      if (mySessionDelMatch && request.method === 'DELETE') {
        if (isViewer) return json({ error: 'Chế độ chỉ xem không có quyền thu hồi phiên.' }, 403);
        let targetJti = '';
        try {
          targetJti = decodeURIComponent(mySessionDelMatch[1]).trim();
        } catch {
          return json({ error: 'Mã phiên không hợp lệ.' }, 400);
        }
        if (!targetJti || targetJti.length > 128) {
          return json({ error: 'Mã phiên không hợp lệ.' }, 400);
        }
        const revoked = await revokeOwnedSession(env.DB, targetJti, auth.chat_id, isAdmin);
        if (!revoked) {
          return json({ error: 'Không tìm thấy phiên của bạn.' }, 404);
        }
        return json({ ok: true, revoked_current: Boolean(auth.jti && targetJti === auth.jti) });
      }

      if (pathname === '/api/auth/change-password' && request.method === 'POST') {
        if (isViewer) return json({ error: 'Chế độ chỉ xem không có quyền đổi mật khẩu.' }, 403);
        try {
          const body = await request.json();
          const currentPassword = String(body?.current_password || '');
          const newPassword = String(body?.new_password || '');
          if (!newPassword) {
            return json({ error: 'Vui lòng nhập mật khẩu mới.' }, 400);
          }

          const nowSec = Math.floor(Date.now() / 1000);
          const actorKey = isAdmin ? 'admin' : String(auth.chat_id || 'unknown').replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 64);
          const pwFailKey = `pw_change_fail_${actorKey}`;
          const pwLockKey = `pw_change_lock_${actorKey}`;

          const checkPwLock = async () => {
            const lockedUntil = Number((await getSetting(env.DB, pwLockKey)) || 0);
            if (lockedUntil > nowSec) {
              const waitMin = Math.ceil((lockedUntil - nowSec) / 60);
              return json({ error: `Nhập sai mật khẩu hiện tại quá nhiều lần. Vui lòng thử lại sau ${waitMin} phút.` }, 429);
            }
            return null;
          };
          const recordPwFailure = async () => {
            const failCount = Number((await getSetting(env.DB, pwFailKey)) || 0) + 1;
            await setSetting(env.DB, pwFailKey, String(failCount));
            if (failCount >= 5) {
              await setSetting(env.DB, pwLockKey, String(nowSec + 900));
              await deleteSetting(env.DB, pwFailKey);
              return json({ error: 'Nhập sai mật khẩu hiện tại 5 lần liên tiếp. Chức năng đổi mật khẩu bị tạm khóa 15 phút.' }, 429);
            }
            return json({ error: 'Mật khẩu hiện tại không đúng.' }, 401);
          };

          if (isAdmin) {
            const isTeleAdminSession = auth.auth_method === 'tele_admin';
            if (newPassword.length < 12 || newPassword.length > 128) {
              return json({ error: 'Mật khẩu mới của Admin phải có độ dài từ 12 đến 128 ký tự.' }, 400);
            }
            if (!isTeleAdminSession) {
              const lockRes = await checkPwLock();
              if (lockRes) return lockRes;
              if (!currentPassword) {
                return json({ error: 'Vui lòng nhập mật khẩu hiện tại.' }, 400);
              }
              const { storedHash } = await getOrInitAdminPassword(env);
              const pwCheck = await verifyPassword(currentPassword, storedHash, getPbkdf2Iterations(env));
              if (!pwCheck.ok) {
                return await recordPwFailure();
              }
              await deleteSetting(env.DB, pwFailKey);
              await deleteSetting(env.DB, pwLockKey);
            }
            await setSetting(env.DB, 'admin_password', await hashPassword(newPassword, getPbkdf2Iterations(env)));
            await setSetting(env.DB, 'admin_logged_in', '1');
            await deleteSetting(env.DB, 'admin_initial_password_once');
            if (auth.jti) {
              await revokeOtherAdminSessions(env.DB, auth.jti);
            }
            return json({ ok: true });
          }

          // Regular chat user changing/setting their own password
          if (newPassword.length < 6 || newPassword.length > 128) {
            return json({ error: 'Mật khẩu mới phải có độ dài từ 6 đến 128 ký tự.' }, 400);
          }
          const existingHash = await getUserPasswordHash(env.DB, auth.chat_id);
          if (existingHash) {
            const lockRes = await checkPwLock();
            if (lockRes) return lockRes;
            if (!currentPassword) {
              return json({ error: 'Vui lòng nhập mật khẩu hiện tại.' }, 400);
            }
            const pwCheck = await verifyPassword(currentPassword, existingHash, getPbkdf2Iterations(env));
            if (!pwCheck.ok) {
              return await recordPwFailure();
            }
            await deleteSetting(env.DB, pwFailKey);
            await deleteSetting(env.DB, pwLockKey);
          }
          await setUserPasswordHash(env.DB, auth.chat_id, await hashPassword(newPassword, getPbkdf2Iterations(env)));
          if (auth.jti) {
            await revokeOtherUserSessions(env.DB, auth.chat_id, auth.jti, false);
          }
          return json({ ok: true });
        } catch {
          return json({ error: 'Yêu cầu đổi mật khẩu không hợp lệ.' }, 400);
        }
      }

      if (pathname === '/api/share' && request.method === 'POST') {
        if (isViewer) return json({ error: 'Chế độ chỉ xem không có quyền tạo link chia sẻ.' }, 403);
        try {
          const body = await request.json();
          const { ttlSeconds, expiresLabel } = computeShareTtlSeconds(body);
          let rawSourceIds = [];
          if (Array.isArray(body?.source_ids)) {
            rawSourceIds = body.source_ids.map((x) => String(x).trim()).filter(Boolean);
          } else if (body?.source_id && String(body.source_id).trim() !== 'all') {
            rawSourceIds = String(body.source_id).split(',').map((x) => x.trim()).filter(Boolean);
          }

          const isTeleAdminAuth = auth.auth_method === 'tele_admin';
          const isGroupAuth = auth.chat_type === 'group' || auth.chat_type === 'supergroup' || auth.chat_type === 'channel' || String(auth.chat_id || '').startsWith('-');
          const webCreatorName = isAdmin
            ? (isTeleAdminAuth ? (auth.chat_title || 'Telegram Admin') : 'Quản trị viên (Admin)')
            : (auth.chat_title || (isGroupAuth ? `Nhóm ${auth.chat_id}` : `User ${auth.chat_id}`));
          const webCreatedFrom = isAdmin
            ? (isTeleAdminAuth ? 'Web Dashboard (Tele Admin)' : 'Web Dashboard (Admin)')
            : (isGroupAuth ? `Web Dashboard · Nhóm ${auth.chat_title || auth.chat_id}` : 'Web Dashboard (Cá nhân)');

          const shareOrigin = await resolveEffectiveOrigin(env, url);
          const created = await createPublicShareForScope(env.DB, env, shareOrigin, {
            chatId: auth.chat_id,
            isAdmin,
            rawSourceIds,
            ttlSeconds,
            expiresLabel,
            createdByName: webCreatorName,
            createdFrom: webCreatedFrom,
          });
          return json({ ok: true, share_id: created.share_id, share_url: created.share_url, ttl_seconds: ttlSeconds, expires_label: expiresLabel });
        } catch (err) {
          return json({ error: err?.message || 'Không thể tạo liên kết chia sẻ.' }, 400);
        }
      }

      if (pathname === '/api/shares' && request.method === 'GET') {
        if (isViewer) return json({ error: 'Không có quyền xem danh sách chia sẻ.' }, 403);
        const rawItems = await listShareLinks(env.DB, { isAdmin, chatId: auth.chat_id });
        const items = rawItems.map((it) => ({
          ...it,
          alias_url: buildShareAliasUrl(it.share_url, it.alias),
        }));
        return json({ items });
      }

      const shareAliasMatch = pathname.match(/^\/api\/shares\/([^/]+)\/alias$/);
      if (shareAliasMatch && (request.method === 'PATCH' || request.method === 'PUT' || request.method === 'POST')) {
        if (isViewer) return json({ error: 'Không có quyền chỉnh sửa alias link chia sẻ.' }, 403);
        let shareId = '';
        try { shareId = decodeURIComponent(shareAliasMatch[1]).trim(); } catch { return json({ error: 'ID liên kết chia sẻ không hợp lệ.' }, 400); }
        if (!shareId || shareId.length > 128) return json({ error: 'ID liên kết chia sẻ không hợp lệ.' }, 400);
        try {
          const body = await request.json().catch(() => ({}));
          const updated = await updateShareLinkAlias(env.DB, shareId, body?.alias, {
            isAdmin,
            chatId: auth.chat_id,
          });
          const aliasUrl = buildShareAliasUrl(updated.share_url, updated.alias);
          return json({
            ok: true,
            item: { ...updated, alias_url: aliasUrl },
            alias: updated.alias || null,
            alias_url: aliasUrl,
          });
        } catch (err) {
          const status = Number(err?.status) || 400;
          return json({ error: err?.message || 'Không thể cập nhật alias.' }, status);
        }
      }

      const shareAnnounceMatch = pathname.match(/^\/api\/shares\/([^/]+)\/announce$/);
      if (shareAnnounceMatch && request.method === 'POST') {
        if (isViewer) return json({ error: 'Không có quyền gửi thông báo link chia sẻ.' }, 403);
        let shareId = '';
        try { shareId = decodeURIComponent(shareAnnounceMatch[1]).trim(); } catch { return json({ error: 'ID liên kết chia sẻ không hợp lệ.' }, 400); }
        if (!shareId || shareId.length > 128) return json({ error: 'ID liên kết chia sẻ không hợp lệ.' }, 400);
        try {
          const share = await getShareLinkById(env.DB, shareId);
          if (!share) return json({ error: 'Không tìm thấy link chia sẻ.' }, 404);
          if (!isAdmin && String(share.created_by_chat_id) !== String(auth.chat_id)) {
            return json({ error: 'Bạn không có quyền gửi thông báo cho link chia sẻ này.' }, 403);
          }
          const nowSec = Math.floor(Date.now() / 1000);
          if (Number(share.revoked || 0) === 1 || (Number(share.expires_at || 0) > 0 && Number(share.expires_at) <= nowSec)) {
            return json({ error: 'Link chia sẻ đã thu hồi hoặc hết hạn.' }, 400);
          }
          if (!share.alias) {
            return json({ error: 'Link chia sẻ cần có alias trước khi gửi thông báo.' }, 400);
          }
          const aliasUrl = buildShareAliasUrl(share.share_url, share.alias);
          if (!aliasUrl) return json({ error: 'Không thể tạo đường dẫn alias hợp lệ.' }, 400);

          const body = await request.json().catch(() => ({}));
          const rawTargets = Array.isArray(body?.chat_ids)
            ? body.chat_ids
            : String(body?.chat_ids || body?.chat_id || '').split(/[\s,;]+/);
          let targetChatIds = [...new Set(rawTargets.map((x) => String(x || '').trim()).filter((x) => /^-?\d+$/.test(x)))];

          if (!targetChatIds.length) {
            const scopedSources = isAdmin
              ? await getAllSources(env.DB)
              : await getSourcesByChat(env.DB, String(auth.chat_id));
            const shareScope = normalizeSourceScope(share.source_ids);
            const matchedSources = shareScope.kind === 'set'
              ? scopedSources.filter((s) => shareScope.ids.includes(Number(s.id)))
              : scopedSources;
            const autoIds = new Set();
            for (const s of matchedSources) {
              for (const cid of parseNotifyChatIds(s.notify_chat_ids, s.chat_id)) {
                if (/^-?\d+$/.test(cid)) autoIds.add(cid);
              }
            }
            if (!autoIds.size && auth.chat_id && /^-?\d+$/.test(String(auth.chat_id))) {
              autoIds.add(String(auth.chat_id));
            }
            targetChatIds = [...autoIds];
          }

          if (!targetChatIds.length) {
            return json({ error: 'Vui lòng nhập hoặc chọn ít nhất 1 Chat ID Telegram nhận thông báo.' }, 400);
          }

          if (!isAdmin) {
            const ownedSources = await getSourcesByChat(env.DB, String(auth.chat_id));
            const allowedIds = new Set();
            if (auth.chat_id) allowedIds.add(String(auth.chat_id));
            for (const s of ownedSources) {
              for (const cid of parseNotifyChatIds(s.notify_chat_ids, s.chat_id)) allowedIds.add(cid);
            }
            const unauthorized = targetChatIds.filter((cid) => !allowedIds.has(cid));
            if (unauthorized.length) {
              return json({ error: 'Bạn chỉ được gửi thông báo tới chat/nhóm thuộc quyền quản lý của mình.' }, 403);
            }
          }

          const appName = await getAppName(env.DB);
          const customText = String(body?.text || '').trim();
          const msgText = customText || buildFormalShareAnnouncement({
            title: share.title,
            aliasUrl,
            appName,
            expiresAt: share.expires_at,
          });
          if (msgText.length > 4096) {
            return json({ error: 'Nội dung thông báo vượt quá giới hạn 4096 ký tự của Telegram.' }, 400);
          }

          const results = [];
          let sent = 0;
          let failed = 0;
          for (const cid of targetChatIds) {
            try {
              await sendMessage(env, cid, msgText, {
                disable_web_page_preview: true,
                noCloseButton: true,
                reply_markup: {
                  inline_keyboard: [[{ text: '📊 Mở trang sao kê quỹ', url: aliasUrl }]],
                },
              });
              sent++;
              results.push({ chat_id: cid, ok: true });
            } catch (err) {
              failed++;
              results.push({ chat_id: cid, ok: false, error: err?.message || 'Lỗi gửi tin nhắn' });
            }
          }
          if (sent === 0) {
            return json({ error: results[0]?.error || 'Không thể gửi thông báo qua Telegram Bot.', results }, 400);
          }
          return json({ ok: true, sent, failed, total: targetChatIds.length, alias_url: aliasUrl, results });
        } catch (err) {
          return json({ error: err?.message || 'Không thể gửi thông báo link chia sẻ.' }, 400);
        }
      }

      if (pathname === '/api/shares/purge-revoked' && request.method === 'POST') {
        if (isViewer) return json({ error: 'Không có quyền xóa link chia sẻ.' }, 403);
        const deleted = await deleteRevokedShareLinks(env.DB, { isAdmin, chatId: auth.chat_id });
        return json({ ok: true, deleted });
      }

      const shareDelMatch = pathname.match(/^\/api\/shares\/([^/]+)$/);
      if (shareDelMatch && request.method === 'DELETE') {
        if (isViewer) return json({ error: 'Không có quyền thu hồi/xóa link chia sẻ.' }, 403);
        let shareId = '';
        try { shareId = decodeURIComponent(shareDelMatch[1]).trim(); } catch { return json({ error: 'ID liên kết chia sẻ không hợp lệ.' }, 400); }
        if (!shareId || shareId.length > 128) return json({ error: 'ID liên kết chia sẻ không hợp lệ.' }, 400);
        const permanent = url.searchParams.get('permanent') === '1' || url.searchParams.get('permanent') === 'true';
        const ok = permanent
          ? await deleteShareLinkById(env.DB, shareId, { isAdmin, chatId: auth.chat_id })
          : await revokeShareLinkById(env.DB, shareId, { isAdmin, chatId: auth.chat_id });
        return ok ? json({ ok: true, permanent }) : json({ error: 'Không tìm thấy link chia sẻ.' }, 404);
      }

      if (pathname === '/api/share/revoke' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền thu hồi liên kết chia sẻ.' }, 403);
        const shareVersion = await bumpShareVersion(env.DB);
        await revokeAllShareLinks(env.DB);
        return json({ ok: true, share_version: shareVersion });
      }

      if (pathname === '/api/admin/backup' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền sao lưu dữ liệu.' }, 403);
        try {
          const body = await request.json().catch(() => ({}));
          const password = String(body?.password || '').trim();
          if (password.length < 8) {
            return json({ error: 'Bắt buộc nhập mật khẩu sao lưu (tối thiểu 8 ký tự) để mã hóa bảo vệ dữ liệu nhạy cảm.' }, 400);
          }
          const masterSecret = await getOrInitAuthSecret(env);
          const { envelope, counts } = await createFullBackup(env.DB, password, { masterSecret });
          const vnNow = new Date(Date.now() + 7 * 3600 * 1000);
          const pad = (n) => String(n).padStart(2, '0');
          const ts = `${vnNow.getUTCFullYear()}-${pad(vnNow.getUTCMonth() + 1)}-${pad(vnNow.getUTCDate())}_${pad(vnNow.getUTCHours())}-${pad(vnNow.getUTCMinutes())}-${pad(vnNow.getUTCSeconds())}`;
          const filename = `cake-monitor-backup-${ts}.json`;
          return json({ ok: true, filename, encrypted: Boolean(envelope.encrypted), counts, backup: envelope });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Không thể tạo bản sao lưu.' }, 500);
        }
      }

      if (pathname === '/api/admin/restore' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền phục hồi dữ liệu.' }, 403);
        try {
          const body = await readJsonBodyWithLimit(request, MAX_RESTORE_BODY_BYTES);
          const envelope = body?.backup;
          const password = String(body?.password || '');
          if (!envelope || typeof envelope !== 'object') {
            return json({ error: 'Vui lòng chọn tệp sao lưu JSON hợp lệ.' }, 400);
          }
          const masterSecret = await getOrInitAuthSecret(env);
          const { counts } = await restoreFullBackup(env.DB, envelope, password, { masterSecret });
          return json({ ok: true, counts });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Không thể phục hồi dữ liệu.' }, Number(err?.status) || 400);
        }
      }

      if (pathname === '/api/admin/r2-backup/config' && request.method === 'GET') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền xem cấu hình R2/S3.' }, 403);
        const cfg = await loadR2S3Config(env);
        return json({ ok: true, config: toPublicR2Config(cfg) });
      }

      if (pathname === '/api/admin/r2-backup/config' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền cấu hình R2/S3.' }, 403);
        try {
          const body = await request.json().catch(() => ({}));
          const existing = await loadR2S3Config(env);
          const nextCfg = normalizeS3ConfigInput(body, existing);
          await saveR2S3Config(env, nextCfg);
          return json({ ok: true, config: toPublicR2Config({ ...nextCfg, last_backup_at: existing.last_backup_at, last_status: existing.last_status }) });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Không thể lưu cấu hình R2/S3.' }, 400);
        }
      }

      if (pathname === '/api/admin/r2-backup/test' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền kiểm tra R2/S3.' }, 403);
        try {
          const body = await request.json().catch(() => ({}));
          const existing = await loadR2S3Config(env);
          const hasOverride = body && Object.keys(body).length > 0;
          if (hasOverride && body.endpoint && existing?.endpoint) {
            const candidateEndpoint = validateS3Endpoint(body.endpoint);
            if (candidateEndpoint !== existing.endpoint && !String(body.secret_access_key || '').trim()) {
              return json({ error: 'Khi đổi Endpoint R2/S3, vui lòng nhập lại Secret Access Key.' }, 400);
            }
          }
          const testCfg = hasOverride
            ? normalizeS3ConfigInput({ ...body, enabled: false }, existing)
            : existing;
          const items = await s3ListObjects(testCfg);
          const jsonCount = items.filter((x) => x.key.endsWith('.json')).length;
          return json({ ok: true, total_objects: items.length, backup_count: jsonCount });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Không thể kết nối tới R2/S3.' }, 400);
        }
      }

      if (pathname === '/api/admin/r2-backup/now' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền sao lưu R2/S3.' }, 403);
        try {
          const body = await request.json().catch(() => ({}));
          const res = await performR2BackupNow(env, body?.password || '');
          return json(res);
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Không thể sao lưu lên R2/S3.' }, 400);
        }
      }

      if (pathname === '/api/admin/r2-backup/list' && request.method === 'GET') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền xem danh sách R2/S3.' }, 403);
        try {
          const cfg = await loadR2S3Config(env);
          const items = (await s3ListObjects(cfg)).filter((x) => x.key.endsWith('.json'));
          return json({ ok: true, items, max_backups: cfg.max_backups || DEFAULT_R2_MAX_BACKUPS });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Không thể lấy danh sách R2/S3.' }, 400);
        }
      }

      if (pathname === '/api/admin/r2-backup/restore' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền phục hồi từ R2/S3.' }, 403);
        try {
          const body = await request.json().catch(() => ({}));
          const key = String(body?.key || '').trim();
          const cfg = await loadR2S3Config(env);
          const expectedPrefix = cfg.prefix || '';
          if (!key || !key.endsWith('.json') || (expectedPrefix && !key.startsWith(expectedPrefix))) {
            return json({ error: 'Key bản sao lưu R2/S3 không hợp lệ.' }, 400);
          }
          const rawText = await s3GetObject(cfg, key);
          const envelope = JSON.parse(rawText);
          const pwd = String(body?.password || cfg.backup_password || '');
          const masterSecret = await getOrInitAuthSecret(env);
          const { counts } = await restoreFullBackup(env.DB, envelope, pwd, { masterSecret });
          return json({ ok: true, key, counts });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Không thể phục hồi từ R2/S3.' }, 400);
        }
      }

      if (pathname === '/api/admin/r2-backup/object' && request.method === 'DELETE') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền xóa bản sao lưu R2/S3.' }, 403);
        try {
          const body = await request.json().catch(() => ({}));
          const key = String(body?.key || '').trim();
          const cfg = await loadR2S3Config(env);
          const expectedPrefix = cfg.prefix || '';
          if (!key || !key.endsWith('.json') || (expectedPrefix && !key.startsWith(expectedPrefix))) {
            return json({ error: 'Key bản sao lưu R2/S3 không hợp lệ.' }, 400);
          }
          await s3DeleteObject(cfg, key);
          return json({ ok: true, key });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Không thể xóa bản sao lưu R2/S3.' }, 400);
        }
      }

      if (pathname === '/api/admin/settings' && request.method === 'GET') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền xem cài đặt hệ thống.' }, 403);
        const availableServiceBindings = listAvailableServiceBindings(env);
        const [
          webhookSecret,
          botToken,
          webhookSyncedRaw,
          allowedDomainRaw,
          publicUrlRaw,
          botUsernameRaw,
          botNameRaw,
          telegramAdminUsers,
          telegramMenuConfig,
          rawGroupAdminOnly,
          groupSendTokenToGroupRaw,
          appName,
          txTableCfg,
          scanPolicy,
          internalWebhookBindings,
        ] = await Promise.all([
          getOrInitWebhookSecret(env),
          getTelegramBotToken(env),
          getSetting(env.DB, 'telegram_webhook_synced'),
          getSetting(env.DB, 'allowed_domain'),
          getSetting(env.DB, 'public_url'),
          getSetting(env.DB, 'telegram_bot_username'),
          getSetting(env.DB, 'telegram_bot_name'),
          getTelegramAdminUsers(env.DB),
          getTelegramMenuConfig(env.DB),
          getSetting(env.DB, 'group_admin_only_edit'),
          getSetting(env.DB, 'group_send_token_to_group'),
          getAppName(env.DB),
          getTxTableConfig(env.DB),
          getScanPolicy(env.DB),
          getInternalWebhookBindings(env.DB, env),
        ]);
        const dbPublicUrl = normalizePublicUrlSafe(publicUrlRaw);
        const envPublicUrl = normalizePublicUrlSafe(env?.PUBLIC_URL || '');
        const effectivePublicUrl = dbPublicUrl || envPublicUrl || url.origin;
        let webhookSynced = webhookSyncedRaw === '1';
        if (!webhookSynced && botToken) {
          const syncRes = await syncTelegramWebhook(env, effectivePublicUrl, webhookSecret);
          webhookSynced = syncRes.ok;
        }
        const allowedDomain = allowedDomainRaw || '';
        const botUsername = botUsernameRaw || '';
        let botName = botNameRaw || '';
        if (!botName && botToken) {
          try {
            const nameRes = await fetch(`https://api.telegram.org/bot${botToken}/getMyName`);
            const nameData = await nameRes.json().catch(() => ({}));
            if (nameRes.ok && nameData.ok && nameData.result?.name) {
              botName = String(nameData.result.name).trim();
              if (botName) await setSetting(env.DB, 'telegram_bot_name', botName);
            }
          } catch {}
        }
        const groupAdminOnlyEdit = rawGroupAdminOnly !== '0';
        const groupSendTokenToGroup = groupSendTokenToGroupRaw === '1';
        return json({
          app_name: appName,
          default_app_name: DEFAULT_APP_NAME,
          tx_page_size_options: txTableCfg.pageSizeOptions,
          default_tx_page_size: txTableCfg.defaultPageSize,
          max_tx_page_size: txTableCfg.maxPageSize,
          max_consecutive_scan_errors: scanPolicy.maxConsecutiveErrors,
          log_retention_days: scanPolicy.logRetentionDays,
          log_level: scanPolicy.logLevel,
          internal_webhook_bindings: formatInternalWebhookBindings(internalWebhookBindings),
          available_service_bindings: availableServiceBindings,
          allowed_domain: allowedDomain,
          public_url: dbPublicUrl,
          env_public_url: envPublicUrl,
          effective_public_url: effectivePublicUrl,
          webhook_secret: webhookSecret,
          webhook_synced: webhookSynced,
          telegram_bot_token_configured: Boolean(botToken),
          telegram_bot_token_masked: maskBotToken(botToken),
          telegram_bot_username: botUsername,
          telegram_bot_name: botName,
          telegram_admin_users: telegramAdminUsers,
          group_admin_only_edit: groupAdminOnlyEdit,
          group_send_token_to_group: groupSendTokenToGroup,
          telegram_menu_config: telegramMenuConfig,
          default_quick_menu: DEFAULT_QUICK_MENU,
          available_commands: TELEGRAM_BOT_COMMANDS,
        });
      }

      if (pathname === '/api/admin/internal-webhooks' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền cấu hình Webhook nội bộ (Service Binding).' }, 403);
        const body = await request.json().catch(() => ({}));
        try {
          const normalized = validateInternalWebhookBindingsInput(body?.internal_webhook_bindings ?? '');
          await setSetting(env.DB, 'internal_webhook_bindings', normalized);
          return json({
            ok: true,
            internal_webhook_bindings: normalized,
            bindings: parseInternalWebhookBindings(normalized),
            available_service_bindings: listAvailableServiceBindings(env),
          });
        } catch (err) {
          return json({ error: err?.message || 'Cấu hình Webhook nội bộ không hợp lệ.' }, 400);
        }
      }

      if (pathname === '/api/admin/group-policy' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền thay đổi chính sách nhóm.' }, 403);
        const body = await request.json().catch(() => ({}));
        let groupAdminOnly = (await getSetting(env.DB, 'group_admin_only_edit')) !== '0';
        let sendToGroup = (await getSetting(env.DB, 'group_send_token_to_group')) === '1';
        if (body?.group_admin_only_edit !== undefined) {
          groupAdminOnly = Boolean(body.group_admin_only_edit);
          await setSetting(env.DB, 'group_admin_only_edit', groupAdminOnly ? '1' : '0');
        }
        if (body?.group_send_token_to_group !== undefined) {
          sendToGroup = Boolean(body.group_send_token_to_group);
          await setSetting(env.DB, 'group_send_token_to_group', sendToGroup ? '1' : '0');
        }
        return json({ ok: true, group_admin_only_edit: groupAdminOnly, group_send_token_to_group: sendToGroup });
      }

      if (pathname === '/api/admin/telegram-bot' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền cấu hình Telegram Bot API.' }, 403);
        try {
          const body = await request.json();
          const newBotToken = String(body?.bot_token || '').trim();
          const requestedBotName = String(body?.bot_name || '').trim();
          const existingToken = await getTelegramBotToken(env);
          const effectiveToken = newBotToken || existingToken;

          if (!effectiveToken) {
            return json({ error: 'Vui lòng nhập Telegram Bot Token.' }, 400);
          }
          if (newBotToken && !/^\d+:[A-Za-z0-9_-]{20,}$/.test(newBotToken)) {
            return json({ error: 'Telegram Bot Token không đúng định dạng (VD: 123456789:ABCdef...).' }, 400);
          }
          if (requestedBotName && requestedBotName.length > 64) {
            return json({ error: 'Tên Bot Telegram tối đa 64 ký tự.' }, 400);
          }

          let botUsername = (await getSetting(env.DB, 'telegram_bot_username')) || '';
          if (newBotToken) {
            const meRes = await fetch(`https://api.telegram.org/bot${newBotToken}/getMe`);
            const meData = await meRes.json().catch(() => ({}));
            if (!meRes.ok || !meData.ok || !meData.result?.is_bot) {
              return json({ error: `Bot Token không hợp lệ hoặc Telegram từ chối: ${meData.description || 'HTTP ' + meRes.status}` }, 400);
            }
            botUsername = meData.result.username || '';
            const masterSec = await getOrInitAuthSecret(env);
            await setSetting(env.DB, 'telegram_bot_token', await encryptSecret(newBotToken, masterSec));
            await setSetting(env.DB, 'telegram_bot_username', botUsername);
          }

          let botName = (await getSetting(env.DB, 'telegram_bot_name')) || '';
          if (requestedBotName) {
            const setNameRes = await fetch(`https://api.telegram.org/bot${effectiveToken}/setMyName`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: requestedBotName }),
            });
            const setNameData = await setNameRes.json().catch(() => ({}));
            if (!setNameRes.ok || !setNameData.ok) {
              return json({ error: `Không thể đổi tên Bot trên Telegram: ${setNameData.description || 'HTTP ' + setNameRes.status}` }, 400);
            }
            botName = requestedBotName;
            await setSetting(env.DB, 'telegram_bot_name', botName);
          } else if (newBotToken || !botName) {
            try {
              const nameRes = await fetch(`https://api.telegram.org/bot${effectiveToken}/getMyName`);
              const nameData = await nameRes.json().catch(() => ({}));
              if (nameRes.ok && nameData.ok && nameData.result?.name) {
                botName = String(nameData.result.name).trim();
                if (botName) await setSetting(env.DB, 'telegram_bot_name', botName);
              }
            } catch {}
          }

          const requestedDomain = normalizeAllowedDomainsStr(body?.allowed_domain);
          const existingDomain = normalizeAllowedDomainsStr(await getSetting(env.DB, 'allowed_domain'));
          const effectiveDomain = requestedDomain || existingDomain || normalizeDomain(url.host);
          await setSetting(env.DB, 'allowed_domain', effectiveDomain);

          let webhookSecret = await getOrInitWebhookSecret(env);
          if (newBotToken) {
            webhookSecret = generateWebhookSecret(48);
            await setSetting(env.DB, 'telegram_webhook_secret', await encryptSecret(webhookSecret, await getOrInitAuthSecret(env)));
          }

          const { configuredPublicUrl } = await getConfiguredPublicUrl(env);
          const primaryDomain = parseAllowedDomains(effectiveDomain)[0] || '';
          const targetOrigin = configuredPublicUrl || (primaryDomain ? `${url.protocol}//${primaryDomain}` : url.origin);
          const syncRes = await syncTelegramWebhook(env, targetOrigin, webhookSecret);
          const menuCfg = await getTelegramMenuConfig(env.DB);
          await registerBotCommands(env, menuCfg).catch(() => {});

          return json({
            ok: true,
            bot_username: botUsername,
            bot_name: botName,
            telegram_bot_token_configured: true,
            telegram_bot_token_masked: maskBotToken(effectiveToken),
            allowed_domain: effectiveDomain,
            webhook_secret: webhookSecret,
            webhook_synced: syncRes.ok,
            sync_error: syncRes.error || null,
          });
        } catch (err) {
          return json({ error: err?.message || 'Không thể cấu hình Telegram Bot API.' }, 400);
        }
      }

      if (pathname === '/api/admin/app-name' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền đổi tên phần mềm.' }, 403);
        try {
          const body = await request.json().catch(() => ({}));
          const rawName = String(body?.app_name || '').trim();
          if (rawName.length > 64) {
            return json({ error: 'Tên phần mềm tối đa 64 ký tự.' }, 400);
          }
          await setSetting(env.DB, 'app_name', rawName);
          return json({
            ok: true,
            app_name: rawName || DEFAULT_APP_NAME,
            is_default: !rawName,
          });
        } catch {
          return json({ error: 'Không thể cập nhật tên phần mềm.' }, 400);
        }
      }

      if (pathname === '/api/admin/tx-page-size' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền cấu hình số dòng bảng.' }, 403);
        try {
          const body = await request.json().catch(() => ({}));
          const currentCfg = await getTxTableConfig(env.DB);
          const hasOptions = body?.tx_page_size_options !== undefined;
          const nextCfg = parseTxPageSizeConfig(
            hasOptions ? body.tx_page_size_options : currentCfg.pageSizeOptions,
            body?.default_tx_page_size ?? currentCfg.defaultPageSize
          );
          if (hasOptions) {
            const rawOpts = Array.isArray(body.tx_page_size_options)
              ? body.tx_page_size_options
              : String(body.tx_page_size_options || '').split(/[,\s]+/);
            const validCount = rawOpts.map((x) => Number(String(x).trim())).filter((n) => [20, 50, 100, 200, 500].includes(n)).length;
            if (validCount === 0) {
              return json({ error: 'Vui lòng chọn ít nhất 1 mức số dòng hợp lệ (20, 50, 100, 200 hoặc 500).' }, 400);
            }
          }
          await setSetting(env.DB, 'tx_page_size_options', nextCfg.pageSizeOptions.join(','));
          await setSetting(env.DB, 'default_tx_page_size', String(nextCfg.defaultPageSize));
          return json({
            ok: true,
            tx_page_size_options: nextCfg.pageSizeOptions,
            default_tx_page_size: nextCfg.defaultPageSize,
            max_tx_page_size: nextCfg.maxPageSize,
          });
        } catch {
          return json({ error: 'Không thể cập nhật cấu hình số dòng bảng.' }, 400);
        }
      }

      if (pathname === '/api/admin/scan-policy' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền cấu hình quét & log.' }, 403);
        try {
          const body = await request.json().catch(() => ({}));
          const saved = await setScanPolicy(env.DB, {
            maxConsecutiveErrors: body?.max_consecutive_scan_errors,
            logRetentionDays: body?.log_retention_days,
            logLevel: body?.log_level,
          });
          const pruned = await pruneOldScanLogs(env.DB, saved.logRetentionDays).catch(() => 0);
          return json({
            ok: true,
            max_consecutive_scan_errors: saved.maxConsecutiveErrors,
            log_retention_days: saved.logRetentionDays,
            log_level: saved.logLevel,
            pruned,
          });
        } catch {
          return json({ error: 'Không thể lưu cấu hình quét & log.' }, 400);
        }
      }

      if (pathname === '/api/admin/logs/job' && request.method === 'POST') {
        if (isViewer) return json({ error: 'Chế độ chỉ xem không thể ghi nhật ký tác vụ.' }, 403);
        const body = await readJsonBodyWithLimit(request, 64 * 1024).catch(() => ({}));
        let sourceId = Number(body?.source_id || 0);
        if (!isAdmin) {
          if (sourceId > 0) {
            const ownSrc = await getSourceById(env.DB, sourceId, auth.chat_id);
            if (!ownSrc) return json({ error: 'Không có quyền ghi log cho quỹ này.' }, 403);
          } else {
            const userSources = await getActiveSources(env.DB, auth.chat_id, 1, { dueOnly: false });
            sourceId = Number(userSources?.[0]?.id || 0);
            if (sourceId <= 0) return json({ error: 'Chưa có quỹ hợp lệ để ghi nhật ký.' }, 403);
          }
        }
        const saved = await insertJobLog(env.DB, {
          sourceId: sourceId > 0 ? sourceId : null,
          title: String(body?.title || '').slice(0, 160),
          status: body?.status,
          okCount: body?.ok_count,
          skipCount: body?.skip_count,
          failCount: body?.fail_count,
          durationMs: body?.duration_ms,
          detail: String(body?.detail || '').slice(0, 500),
          items: Array.isArray(body?.items) ? body.items.slice(0, 200) : [],
        }).catch(() => null);
        return json({ ok: true, skipped: Boolean(saved?.skipped) });
      }

      if (pathname === '/api/admin/logs' && request.method === 'GET') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền xem nhật ký hệ thống.' }, 403);
        const sourceId = url.searchParams.get('source_id');
        const status = url.searchParams.get('status');
        const logType = url.searchParams.get('log_type');
        const errorCode = url.searchParams.get('error_code');
        const sort = url.searchParams.get('sort') || 'newest';
        const q = url.searchParams.get('q') || '';
        const itemStatus = url.searchParams.get('item_status') || '';
        const limit = Number(url.searchParams.get('limit') || 80);
        const [logData, policy] = await Promise.all([
          listScanLogs(env.DB, {
            sourceId: sourceId && sourceId !== 'all' ? Number(sourceId) : null,
            status: status && status !== 'all' ? status : null,
            logType: logType && logType !== 'all' ? logType : null,
            errorCode: errorCode && errorCode !== 'all' ? errorCode : null,
            q,
            itemStatus: itemStatus && itemStatus !== 'all' ? itemStatus : '',
            sort,
            limit,
          }),
          getScanPolicy(env.DB),
        ]);
        return json({
          items: logData.items,
          stats: {
            ...logData.stats,
            retention_days: policy.logRetentionDays,
          },
        });
      }

      if (pathname === '/api/admin/logs/prune' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền dọn nhật ký.' }, 403);
        const body = await request.json().catch(() => ({}));
        const mode = String(body?.mode || 'retention');
        let deleted = 0;
        if (mode === 'all' || mode === 'errors') {
          deleted = await clearScanLogs(env.DB, { mode });
        } else {
          const policy = await getScanPolicy(env.DB);
          deleted = await pruneOldScanLogs(env.DB, policy.logRetentionDays);
        }
        return json({ ok: true, mode, deleted });
      }

      if (pathname === '/api/admin/domain' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền cấu hình tên miền.' }, 403);
        try {
          const body = await readJsonBodyWithLimit(request, 8192);
          const domainsStr = normalizeAllowedDomainsStr(body?.allowed_domain);
          const domains = parseAllowedDomains(domainsStr);
          const currentHost = url.host.toLowerCase();
          const currentHostname = url.hostname.toLowerCase();
          if (domains.length > 0 && !domains.includes(currentHost) && !domains.includes(currentHostname)) {
            return json(
              { error: `Danh sách tên miền được phép phải bao gồm tên miền bạn đang truy cập (${currentHost}) để tránh tự khóa quyền quản trị.` },
              400
            );
          }
          await setSetting(env.DB, 'allowed_domain', domainsStr);
          return json({ ok: true, allowed_domain: domainsStr, domains });
        } catch {
          return json({ error: 'Tên miền không hợp lệ.' }, 400);
        }
      }

      if (pathname === '/api/admin/public-url' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền cấu hình Public URL.' }, 403);
        try {
          const body = await readJsonBodyWithLimit(request, 4096);
          const normalized = normalizePublicUrl(body?.public_url ?? '');
          await setSetting(env.DB, 'public_url', normalized);
          const envPublicUrl = normalizePublicUrlSafe(env?.PUBLIC_URL || '');
          const effectivePublicUrl = normalized || envPublicUrl || url.origin;
          return json({
            ok: true,
            public_url: normalized,
            env_public_url: envPublicUrl,
            effective_public_url: effectivePublicUrl,
          });
        } catch (err) {
          return json({ error: err?.message || 'Public URL không hợp lệ.' }, 400);
        }
      }

      if (pathname === '/api/admin/webhook-secret/rotate' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền rotate secret.' }, 403);
        const newSecret = generateWebhookSecret(48);
        await setSetting(env.DB, 'telegram_webhook_secret', await encryptSecret(newSecret, await getOrInitAuthSecret(env)));
        const effectiveOrigin = await resolveEffectiveOrigin(env, url);
        const syncRes = await syncTelegramWebhook(env, effectiveOrigin, newSecret);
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
          const prevAdminIds = await getTelegramAdminUsers(env.DB);
          const prevSet = new Set(prevAdminIds.map(String));
          const cleaned = [...new Set(rawList.map((x) => String(x).trim()).filter((x) => /^\d+$/.test(x)))];
          const nextSet = new Set(cleaned);
          await setSetting(env.DB, 'telegram_admin_users', JSON.stringify(cleaned));
          const added = cleaned.filter((id) => !prevSet.has(id));
          const removed = prevAdminIds.map(String).filter((id) => !nextSet.has(id));
          let notifiedCount = 0;
          if (added.length || removed.length) {
            const appName = await getAppName(env.DB);
            for (const id of added) {
              const r = await notifyUserAccountChange(env, id, { type: 'role', isTeleAdmin: true, appName });
              if (r.ok) notifiedCount++;
            }
            for (const id of removed) {
              const r = await notifyUserAccountChange(env, id, { type: 'role', isTeleAdmin: false, appName });
              if (r.ok) notifiedCount++;
            }
          }
          return json({ ok: true, telegram_admin_users: cleaned, notified_count: notifiedCount });
        } catch {
          return json({ error: 'Danh sách Telegram User ID không hợp lệ.' }, 400);
        }
      }

      if (pathname === '/api/admin/telegram-send' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền gửi tin nhắn từ Telegram Bot.' }, 403);
        try {
          const body = await request.json();
          const rawTargets = Array.isArray(body?.chat_ids)
            ? body.chat_ids
            : String(body?.chat_ids || body?.chat_id || '').split(/[\s,;]+/);
          const targetChatIds = [...new Set(rawTargets.map((x) => String(x || '').trim()).filter((x) => /^-?\d+$/.test(x)))];
          if (!targetChatIds.length) {
            return json({ error: 'Vui lòng nhập hoặc chọn ít nhất 1 Telegram Chat ID hợp lệ (chỉ gồm số, nhóm có dấu - ở đầu).' }, 400);
          }
          const text = String(body?.text || '').trim();
          if (!text) return json({ error: 'Nội dung tin nhắn không được để trống.' }, 400);
          if (text.length > 4096) return json({ error: 'Nội dung tin nhắn vượt quá giới hạn 4096 ký tự của Telegram.' }, 400);
          const parseMode = body?.parse_mode === 'plain' ? null : 'HTML';
          const disablePreview = body?.disable_web_page_preview !== false;
          const disableNotification = body?.disable_notification === true;

          const results = [];
          let sent = 0;
          let failed = 0;
          for (const cid of targetChatIds) {
            try {
              await sendMessage(env, cid, text, {
                parse_mode: parseMode,
                disable_web_page_preview: disablePreview,
                disable_notification: disableNotification,
              });
              sent++;
              results.push({ chat_id: cid, ok: true });
            } catch (err) {
              failed++;
              results.push({ chat_id: cid, ok: false, error: err?.message || 'Lỗi gửi tin nhắn' });
            }
          }
          if (sent === 0) {
            return json({ error: results[0]?.error || 'Không thể gửi tin nhắn qua Telegram Bot.', results }, 400);
          }
          return json({ ok: true, sent, failed, total: targetChatIds.length, results });
        } catch (err) {
          return json({ error: err?.message || 'Yêu cầu gửi tin nhắn không hợp lệ.' }, 400);
        }
      }

      if (pathname === '/api/admin/bot-users' && request.method === 'GET') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền quản lý user bot.' }, 403);
        const users = await listBotUsers(env.DB);
        const adminIds = new Set(await getTelegramAdminUsers(env.DB));
        const items = users.map((u) => {
          const isGroup = String(u.chat_id || '').startsWith('-') || u.chat_type === 'group' || u.chat_type === 'supergroup' || u.chat_type === 'channel';
          return {
            ...u,
            is_group: isGroup,
            is_tele_admin: isGroup ? false : adminIds.has(String(u.chat_id)),
          };
        });
        return json({ items, telegram_admin_users: [...adminIds] });
      }

      const botUserMsgMatch = pathname.match(/^\/api\/admin\/bot-users\/([^/]+)\/message$/);
      if (botUserMsgMatch && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền gửi tin nhắn.' }, 403);
        try {
          let targetChatId = '';
          try { targetChatId = decodeURIComponent(botUserMsgMatch[1]).trim(); } catch { return json({ error: 'Chat ID không hợp lệ.' }, 400); }
          if (!targetChatId || targetChatId.length > 64) return json({ error: 'Chat ID không hợp lệ.' }, 400);
          const body = await request.json();
          const text = String(body?.text || '').trim();
          if (!text) return json({ error: 'Nội dung tin nhắn không được để trống.' }, 400);
          await sendMessage(env, targetChatId, text);
          return json({ ok: true });
        } catch (err) {
          return json({ error: err?.message || 'Không thể gửi tin nhắn tới user.' }, 400);
        }
      }

      const botUserMatch = pathname.match(/^\/api\/admin\/bot-users\/([^/]+)$/);
      if (botUserMatch) {
        let targetChatId = '';
        try { targetChatId = decodeURIComponent(botUserMatch[1]).trim(); } catch { return json({ error: 'Chat ID không hợp lệ.' }, 400); }
        if (!targetChatId || targetChatId.length > 64) return json({ error: 'Chat ID không hợp lệ.' }, 400);
        if (request.method === 'PATCH') {
          if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền cập nhật user bot.' }, 403);
          try {
            const body = await request.json();
            let updated = null;
            if (
              body?.is_blocked !== undefined ||
              body?.note !== undefined ||
              body?.max_sources !== undefined ||
              body?.min_scan_interval !== undefined
            ) {
              updated = await updateBotUser(env.DB, targetChatId, {
                isBlocked: body?.is_blocked,
                note: body?.note,
                maxSources: body?.max_sources,
                minScanInterval: body?.min_scan_interval,
              });
            }
            let adminIds = await getTelegramAdminUsers(env.DB);
            let roleChanged = false;
            let newIsTeleAdmin = false;
            if (body?.is_tele_admin !== undefined) {
              const cid = String(targetChatId).trim();
              if (cid.startsWith('-')) {
                return json({ error: 'Quyền Tele Admin chỉ áp dụng cho tài khoản Telegram cá nhân, không áp dụng cho nhóm.' }, 400);
              }
              const set = new Set(adminIds);
              const hadAdmin = set.has(cid);
              if (body.is_tele_admin) {
                if (/^\d+$/.test(cid)) set.add(cid);
              } else {
                set.delete(cid);
              }
              const hasAdmin = set.has(cid);
              roleChanged = hadAdmin !== hasAdmin;
              newIsTeleAdmin = hasAdmin;
              adminIds = [...set];
              await setSetting(env.DB, 'telegram_admin_users', JSON.stringify(adminIds));
            }
            const quotaChanged = body?.max_sources !== undefined || body?.min_scan_interval !== undefined;
            let notified = false;
            if (roleChanged || quotaChanged) {
              const appName = await getAppName(env.DB);
              if (roleChanged) {
                const r = await notifyUserAccountChange(env, targetChatId, {
                  type: 'role',
                  isTeleAdmin: newIsTeleAdmin,
                  appName,
                });
                if (r.ok) notified = true;
              }
              if (quotaChanged) {
                const r = await notifyUserAccountChange(env, targetChatId, {
                  type: 'quota',
                  maxSources: updated?.max_sources ?? body?.max_sources,
                  minScanInterval: updated?.min_scan_interval ?? body?.min_scan_interval,
                  appName,
                });
                if (r.ok) notified = true;
              }
            }
            return json({ ok: true, user: updated, telegram_admin_users: adminIds, notified });
          } catch {
            return json({ error: 'Không thể cập nhật user bot.' }, 400);
          }
        }
        if (request.method === 'DELETE') {
          if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền xóa user bot.' }, 403);
          await deleteBotUser(env.DB, targetChatId);
          return json({ ok: true });
        }
      }

      if (pathname === '/api/admin/passkeys' && request.method === 'GET') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền quản lý Passkey.' }, 403);
        const items = await listAdminPasskeys(env.DB);
        return json({ items });
      }

      if (pathname === '/api/admin/passkeys/register/options' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền thêm Passkey.' }, 403);
        const existing = await listAdminPasskeys(env.DB);
        const challenge = generateChallenge(32);
        await saveWebAuthnChallenge(env.DB, { challenge, purpose: 'register', ttlSeconds: 300 });
        const { rpId } = await resolveWebAuthnContext(env, url);
        return json({
          challenge,
          rp: {
            name: await getAppName(env.DB),
            id: rpId,
          },
          user: {
            id: 'Y2FrZS1hZG1pbg',
            name: 'admin@cake-monitor',
            displayName: 'Quản trị viên (Admin)',
          },
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 },
            { type: 'public-key', alg: -257 },
          ],
          timeout: 60000,
          attestation: 'none',
          authenticatorSelection: {
            residentKey: 'preferred',
            userVerification: 'required',
          },
          excludeCredentials: existing.map((pk) => ({ type: 'public-key', id: pk.id })),
        });
      }

      if (pathname === '/api/admin/passkeys/register/verify' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền thêm Passkey.' }, 403);
        try {
          const body = await request.json();
          const challenge = String(body?.challenge || '').trim();
          const name = String(body?.name || '').trim() || parseDeviceLabel(request.headers.get('User-Agent') || '');
          if (!challenge || !body?.response) {
            return json({ error: 'Thiếu dữ liệu đăng ký Passkey.' }, 400);
          }
          const okChallenge = await consumeWebAuthnChallenge(env.DB, challenge, 'register');
          if (!okChallenge) {
            return json({ error: 'Phiên đăng ký Passkey đã hết hạn. Vui lòng thử lại.' }, 400);
          }
          const { origin: expectedOrigin, rpId: expectedRpId } = await resolveWebAuthnContext(env, url);
          const verified = await verifyRegistrationResponse({
            response: body.response,
            expectedChallenge: challenge,
            expectedOrigin,
            expectedRpId,
          });
          const created = await createAdminPasskey(env.DB, {
            id: verified.credentialId,
            name,
            rpId: expectedRpId,
            publicKeyJwk: verified.publicKeyJwk,
            algorithm: verified.algorithm,
            signCount: verified.signCount,
            transports: Array.isArray(body?.transports) ? body.transports : null,
          });
          return json({ ok: true, passkey: created }, 201);
        } catch (err) {
          return json({ error: err?.message || 'Đăng ký Passkey thất bại.' }, 400);
        }
      }

      const passkeyDelMatch = pathname.match(/^\/api\/admin\/passkeys\/([^/]+)$/);
      if (passkeyDelMatch && request.method === 'DELETE') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền xóa Passkey.' }, 403);
        let pkId = '';
        try { pkId = decodeURIComponent(passkeyDelMatch[1]).trim(); } catch { return json({ error: 'ID passkey không hợp lệ.' }, 400); }
        if (!pkId || pkId.length > 256) return json({ error: 'ID passkey không hợp lệ.' }, 400);
        await deleteAdminPasskey(env.DB, pkId);
        return json({ ok: true });
      }

      if (pathname === '/api/admin/session-policy' && request.method === 'GET') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền xem cấu hình phiên.' }, 403);
        const mins = await getSessionIdleTimeoutMinutes(env.DB);
        return json({ ok: true, session_idle_timeout_minutes: mins });
      }

      if (pathname === '/api/admin/session-policy' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền cấu hình thời gian phiên.' }, 403);
        try {
          const body = await request.json();
          const saved = await setSessionIdleTimeoutMinutes(env.DB, body?.session_idle_timeout_minutes);
          return json({ ok: true, session_idle_timeout_minutes: saved });
        } catch (err) {
          return json({ error: err?.message || 'Không thể lưu cấu hình thời gian phiên.' }, 400);
        }
      }

      if (pathname === '/api/admin/sessions' && request.method === 'GET') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền xem phiên đăng nhập.' }, 403);
        const rows = await listAllActiveSessions(env.DB);
        const idleTimeoutMinutes = await getSessionIdleTimeoutMinutes(env.DB);
        const items = rows.map((r) => ({
          jti: r.jti,
          role: r.role || 'chat',
          chat_id: String(r.chat_id || ''),
          display_name: r.display_name || (r.role === 'admin' ? 'Admin' : `Chat ${r.chat_id}`),
          auth_method: r.auth_method || 'password',
          device_label: r.device_label || parseDeviceLabel(r.user_agent || ''),
          ip_address: r.ip_address || 'Không rõ',
          last_activity_at: r.last_activity_at,
          created_at: r.created_at,
          expires_at: r.expires_at,
          is_current: Boolean(auth.jti && r.jti === auth.jti),
        }));
        return json({ items, session_idle_timeout_minutes: idleTimeoutMinutes });
      }

      if (pathname === '/api/admin/sessions/revoke-others' && request.method === 'POST') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền thu hồi phiên.' }, 403);
        if (!auth.jti) return json({ error: 'Không xác định được phiên hiện tại.' }, 400);
        await revokeOtherAdminSessions(env.DB, auth.jti);
        return json({ ok: true });
      }

      const sessionDelMatch = pathname.match(/^\/api\/admin\/sessions\/([^/]+)$/);
      if (sessionDelMatch && request.method === 'DELETE') {
        if (!isAdmin) return json({ error: 'Chỉ Admin mới có quyền thu hồi phiên.' }, 403);
        let targetJti = '';
        try {
          targetJti = decodeURIComponent(sessionDelMatch[1]).trim();
        } catch {
          return json({ error: 'Mã phiên không hợp lệ.' }, 400);
        }
        if (!targetJti || targetJti.length > 128) {
          return json({ error: 'Mã phiên không hợp lệ.' }, 400);
        }
        await revokeSession(env.DB, targetJti);
        return json({ ok: true, revoked_current: Boolean(auth.jti && targetJti === auth.jti) });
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

      if (isViewer && !['/api/transactions', '/api/analytics', '/api/export/csv'].includes(pathname)) {
        return json({ error: 'Chế độ chỉ xem (Public Dashboard) không có quyền chỉnh sửa.' }, 403);
      }

      if (pathname === '/api/sources' && request.method === 'POST') {
        try {
          const body = await request.json();
          const targetChatId = isAdmin && body.chat_id && String(body.chat_id).trim()
            ? String(body.chat_id).trim()
            : auth.chat_id;
          let targetChatType = isAdmin && targetChatId !== 'admin' ? (String(targetChatId).startsWith('-') ? 'group' : 'private') : auth.chat_type;
          let targetChatTitle = isAdmin && targetChatId !== 'admin' ? null : auth.chat_title;
          if (isAdmin && targetChatId !== 'admin') {
            const meta = await resolveAndCacheChatMeta(env, targetChatId);
            if (meta) {
              targetChatType = meta.chatType;
              targetChatTitle = meta.chatTitle;
            }
          }
          const targetNotifyChatIds = isAdmin
            ? body.notify_chat_ids
            : auth.chat_id;
          if (isAdmin && body.notify_chat_ids) {
            for (const tid of parseNotifyChatIds(body.notify_chat_ids, null)) {
              if (tid !== targetChatId) await resolveAndCacheChatMeta(env, tid).catch(() => {});
            }
          }

          const quota = await getUserQuota(env.DB, targetChatId, isAdmin);
          if (!isAdmin) {
            if (!quota.isUnlimitedSources && quota.currentSources >= quota.maxSources) {
              return json({ error: `Bạn đã đạt giới hạn tối đa ${quota.maxSources} quỹ. Liên hệ Admin để nâng cấp giới hạn.` }, 403);
            }
            if (body.scan_interval_minutes !== undefined && body.scan_interval_minutes !== null && body.scan_interval_minutes !== '') {
              const reqInt = Number(body.scan_interval_minutes);
              if (Number.isFinite(reqInt) && reqInt < quota.minScanInterval) {
                return json({ error: `Tần suất quét tối thiểu của bạn là ${quota.minScanInterval} phút.` }, 400);
              }
            }
          }
          const effectiveInterval = body.scan_interval_minutes !== undefined && body.scan_interval_minutes !== ''
            ? Number(body.scan_interval_minutes)
            : (isAdmin ? 5 : quota.minScanInterval);

          const source = await addAndSyncSource(env, targetChatId, body.source_url, {
            chatType: targetChatType,
            chatTitle: targetChatTitle,
            aliasName: body.alias_name,
            notifyType: body.notify_type,
            minAmount: body.min_amount,
            notifyEnabled: body.notify_enabled,
            scanIntervalMinutes: effectiveInterval,
            notifyChatIds: targetNotifyChatIds,
            webhookUrl: body.webhook_url,
            webhookHeaders: body.webhook_headers,
            sendInitialSummary: false,
          });
          const safeSource = (source?.webhook_headers && isEncryptedSecret(source.webhook_headers))
            ? await decryptSourceWebhookHeaders(source, await getOrInitAuthSecret(env))
            : source;
          return json({ ok: true, source: safeSource }, 201);
        } catch (err) {
          return json({ error: err.message }, 400);
        }
      }

      const sourceMatch = pathname.match(/^\/api\/sources\/(\d+)$/);
      if (sourceMatch) {
        const sourceId = Number(sourceMatch[1]);
        if (request.method === 'PATCH') {
          const body = await request.json();
          if (!isAdmin && body.scan_interval_minutes !== undefined && body.scan_interval_minutes !== null && body.scan_interval_minutes !== '') {
            const quota = await getUserQuota(env.DB, auth.chat_id, false);
            const reqInt = Number(body.scan_interval_minutes);
            if (Number.isFinite(reqInt) && reqInt < quota.minScanInterval) {
              return json({ error: `Tần suất quét tối thiểu của bạn là ${quota.minScanInterval} phút.` }, 400);
            }
          }
          if (isAdmin && body.chat_id && String(body.chat_id).trim() && String(body.chat_id).trim() !== 'admin') {
            await resolveAndCacheChatMeta(env, String(body.chat_id).trim());
          }
          if (isAdmin && body.notify_chat_ids) {
            for (const tid of parseNotifyChatIds(body.notify_chat_ids, null)) {
              await resolveAndCacheChatMeta(env, tid).catch(() => {});
            }
          }
          let nextSourceUrl;
          let nextEncodedId;
          if (body.source_url !== undefined && String(body.source_url).trim()) {
            try {
              nextEncodedId = extractEncodedId(String(body.source_url).trim());
              nextSourceUrl = `https://statement.cake.vn/view?encoded_id=${nextEncodedId}`;
            } catch (err) {
              return json({ error: err.message }, 400);
            }
          }
          let updated;
          let plainPatchWebhookHeaders = undefined;
          let masterSecPatch = null;
          try {
            masterSecPatch = await getOrInitAuthSecret(env);
            const internalBindingsPatch = (isAdmin && body.webhook_url !== undefined) ? await getInternalWebhookBindings(env.DB, env) : [];
            let encPatchWebhookHeaders = undefined;
            if (body.webhook_headers !== undefined) {
              const normWh = normalizeWebhookHeaders(body.webhook_headers);
              plainPatchWebhookHeaders = normWh || null;
              encPatchWebhookHeaders = normWh ? await encryptSecret(normWh, masterSecPatch) : null;
            }
            updated = isAdmin
              ? await updateSourceSettingsAdmin(env.DB, sourceId, {
                  aliasName: body.alias_name,
                  notifyType: body.notify_type,
                  minAmount: body.min_amount,
                  isActive: body.is_active,
                  notifyEnabled: body.notify_enabled,
                  scanIntervalMinutes: body.scan_interval_minutes,
                  chatId: body.chat_id,
                  notifyChatIds: body.notify_chat_ids,
                  sourceUrl: nextSourceUrl,
                  encodedId: nextEncodedId,
                  webhookUrl: body.webhook_url,
                  webhookHeaders: encPatchWebhookHeaders,
                  allowedInternalHosts: internalBindingsPatch,
                })
              : await updateSourceSettings(env.DB, sourceId, auth.chat_id, {
                  aliasName: body.alias_name,
                  notifyType: body.notify_type,
                  minAmount: body.min_amount,
                  isActive: body.is_active,
                  notifyEnabled: body.notify_enabled,
                  scanIntervalMinutes: body.scan_interval_minutes,
                  sourceUrl: nextSourceUrl,
                  encodedId: nextEncodedId,
                  webhookUrl: body.webhook_url,
                  webhookHeaders: encPatchWebhookHeaders,
                  allowedInternalHosts: internalBindingsPatch,
                });
          } catch (err) {
            return json({ error: err.message }, 400);
          }
          if (!updated) return json({ error: 'Not found' }, 404);
          const safeUpdated = plainPatchWebhookHeaders !== undefined
            ? { ...updated, webhook_headers: plainPatchWebhookHeaders }
            : await decryptSourceWebhookHeaders(updated, masterSecPatch || await getOrInitAuthSecret(env));
          return json({ ok: true, source: safeUpdated });
        }
        if (request.method === 'DELETE') {
          const delRes = isAdmin
            ? await deleteCakeSourceAdmin(env.DB, sourceId)
            : await deleteCakeSource(env.DB, sourceId, auth.chat_id);
          if (Number(delRes?.meta?.changes ?? 1) === 0) {
            return json({ error: 'Not found' }, 404);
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

      const testWebhookMatch = pathname.match(/^\/api\/sources\/(\d+)\/test-webhook$/);
      if (testWebhookMatch && request.method === 'POST') {
        const sid = Number(testWebhookMatch[1]);
        const source = isAdmin
          ? await getSourceByIdAdmin(env.DB, sid)
          : await getSourceById(env.DB, sid, auth.chat_id);
        if (!source) return json({ error: 'Không tìm thấy quỹ.' }, 404);
        const body = await request.json().catch(() => ({}));
        try {
          const internalBindingsTest = isAdmin ? await getInternalWebhookBindings(env.DB, env) : [];
          const testUrl = body.webhook_url !== undefined
            ? normalizeWebhookUrl(body.webhook_url, { allowedInternalHosts: internalBindingsTest })
            : source.webhook_url;
          if (!testUrl) return json({ error: 'Vui lòng nhập Webhook URL trước khi test.' }, 400);
          const testHeaders = body.webhook_headers !== undefined ? normalizeWebhookHeaders(body.webhook_headers) : source.webhook_headers;
          const masterSecTest = await getOrInitAuthSecret(env);
          const testStart = Date.now();
          try {
            const result = await sendWebhookNotification(
              { ...source, webhook_url: testUrl, webhook_headers: testHeaders },
              { type: 'webhook_test', source },
              masterSecTest,
              { env, internalBindings: internalBindingsTest }
            );
            await insertWebhookLog(env.DB, {
              sourceId: source.id,
              ok: Boolean(result.ok),
              statusCode: result.status,
              durationMs: result.durationMs ?? (Date.now() - testStart),
              eventType: 'webhook_test',
              trigger: 'test',
              url: testUrl,
              responsePreview: result.responsePreview,
            }).catch(() => {});
            if (!result.ok) {
              return json({ error: `Webhook trả về HTTP ${result.status || 'Lỗi'}: ${result.responsePreview || ''}`.trim() }, 400);
            }
            return json({ ok: true, status: result.status, response_preview: result.responsePreview });
          } catch (sendErr) {
            await insertWebhookLog(env.DB, {
              sourceId: source.id,
              ok: false,
              durationMs: Date.now() - testStart,
              eventType: 'webhook_test',
              trigger: 'test',
              url: testUrl,
              errorMessage: sendErr?.message || 'Gửi Webhook thất bại',
            }).catch(() => {});
            throw sendErr;
          }
        } catch (err) {
          return json({ error: err.message || 'Gửi Webhook thất bại.' }, 400);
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

      const syncBrowserMatch = pathname.match(/^\/api\/sources\/(\d+)\/sync-browser$/);
      if (syncBrowserMatch && request.method === 'POST') {
        if (isViewer) return json({ error: 'Chế độ chỉ xem không có quyền đồng bộ.' }, 403);
        const sid = Number(syncBrowserMatch[1]);
        const source = isAdmin
          ? await getSourceByIdAdmin(env.DB, sid)
          : await getSourceById(env.DB, sid, auth.chat_id);
        if (!source) return json({ error: 'Không tìm thấy quỹ.' }, 404);
        try {
          const body = await readJsonBodyWithLimit(request, MAX_IMPORT_BODY_BYTES);
          const statement = await normalizeGatewayPayload(source.encoded_id, body, { maxItems: 100 });
          const result = await applyStatementToSource(env, source, statement, {
            notifyCallback: (ev) => sendNotifyEvent(env, ev),
            sendInitialSummary: false,
          });
          return json({ ...result, via: 'browser', skippedCount: statement.skipped || 0 });
        } catch (err) {
          return json({ error: err?.message || 'Không thể đồng bộ dữ liệu từ trình duyệt.' }, Number(err?.status) || 400);
        }
      }

      if (pathname === '/api/scan' && request.method === 'POST') {
        const res = await runScheduledScan(env, {
          chatId: isAdmin ? null : auth.chat_id,
          dueOnly: false,
          notifyCallback: (ev) => sendNotifyEvent(env, ev),
        });
        return json(res);
      }

      if (pathname === '/api/transactions/import' && request.method === 'POST') {
        if (isViewer) return json({ error: 'Chế độ chỉ xem không có quyền import.' }, 403);
        try {
          const body = await readJsonBodyWithLimit(request, MAX_IMPORT_BODY_BYTES);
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

          const stats = await importTransactionsToSource(env.DB, source, rawItems);
          return json({ ok: true, ...stats });
        } catch (err) {
          return json({ error: err?.message || 'Lỗi import giao dịch.' }, Number(err?.status) || 400);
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
          const channel = ['all', 'telegram', 'webhook'].includes(body?.channel) ? body.channel : 'all';
          const customChatId = isAdmin ? String(body?.target_chat_id || '').trim() : '';
          if (!isAdmin && target === 'custom') {
            return json({ error: 'Chỉ Admin mới có quyền gửi thông báo tới Chat ID tùy chỉnh.' }, 403);
          }
          const wantTele = channel === 'all' || channel === 'telegram';
          const wantWebhook = channel === 'all' || channel === 'webhook';
          const [teleAdmins, masterSecResend, internalBindingsResend] = await Promise.all([
            wantTele ? getTelegramAdminUsers(env.DB) : Promise.resolve([]),
            wantWebhook ? getOrInitAuthSecret(env) : Promise.resolve(null),
            wantWebhook ? getInternalWebhookBindings(env.DB, env) : Promise.resolve([]),
          ]);
          const resendHmacKey = (wantWebhook && masterSecResend)
            ? await importSharedHmacKey(String(masterSecResend)).catch(() => null)
            : null;

          const placeholders = txIds.map(() => '?').join(', ');
          const txSql = isAdmin
            ? `SELECT * FROM transactions WHERE id IN (${placeholders})`
            : `SELECT * FROM transactions WHERE id IN (${placeholders}) AND chat_id = ?`;
          const txParams = isAdmin ? txIds : [...txIds, String(auth.chat_id)];
          const txRowsRes = await env.DB.prepare(txSql).bind(...txParams).all();
          const txById = new Map();
          for (const row of txRowsRes?.results || []) {
            txById.set(Number(row.id), row);
          }

          const sourceCache = new Map();
          const getCachedSource = async (sourceId) => {
            if (!sourceCache.has(sourceId)) {
              sourceCache.set(sourceId, getSourceByIdAdmin(env.DB, sourceId));
            }
            return await sourceCache.get(sourceId);
          };

          let sentCount = 0;
          let skippedCount = 0;
          let failedCount = 0;
          let telegramSentCount = 0;
          let webhookSentCount = 0;
          const errors = [];
          const results = [];

          const processOneTx = async (id) => {
            const tx = txById.get(Number(id));
            if (!tx) {
              failedCount++;
              errors.push(`#${id}: Không tìm thấy giao dịch`);
              results.push({ id, status: 'error', telegram_sent: false, webhook_sent: false, error: 'Không tìm thấy giao dịch' });
              return;
            }

            const src = await getCachedSource(tx.source_id);
            const txPayload = {
              id: tx.id,
              txHash: tx.tx_hash,
              txType: tx.tx_type,
              amount: tx.amount,
              description: tx.description,
              detail: tx.detail,
              note: tx.note,
              txTimeStr: tx.tx_time_str,
              txTimestamp: tx.tx_timestamp,
            };

            let anySuccess = false;
            let teleItemOk = false;
            let whItemOk = false;
            let skippedNoChannel = false;
            const itemErrors = [];

            const tasks = [];

            if (wantTele) {
              tasks.push((async () => {
                let destChatIds = [];
                if (target === 'source') {
                  destChatIds = parseNotifyChatIds(src?.notify_chat_ids, src?.chat_id).filter((x) => x && x !== 'admin');
                  if (!destChatIds.length) {
                    if (customChatId && /^-?\d+$/.test(customChatId)) destChatIds = [customChatId];
                    else if (teleAdmins.length > 0) destChatIds = [teleAdmins[0]];
                  }
                } else if (target === 'self') {
                  if (!isAdmin && auth.chat_id && auth.chat_id !== 'admin') {
                    destChatIds = [auth.chat_id];
                  } else if (customChatId && /^-?\d+$/.test(customChatId)) {
                    destChatIds = [customChatId];
                  } else if (teleAdmins.length > 0) {
                    destChatIds = [teleAdmins[0]];
                  }
                } else if (target === 'custom') {
                  if (/^-?\d+$/.test(customChatId)) destChatIds = [customChatId];
                }

                if (!destChatIds.length) {
                  if (channel === 'telegram' && target === 'source') {
                    skippedNoChannel = true;
                  } else if (channel === 'all' && !src?.webhook_url) {
                    skippedNoChannel = true;
                  } else if (channel === 'telegram') {
                    itemErrors.push('Chưa có Telegram Chat ID đích hợp lệ');
                  }
                } else {
                  await Promise.all(destChatIds.map(async (destId) => {
                    try {
                      await sendTransactionAlert(env, destId, src || { alias_name: 'Quỹ Cake' }, txPayload);
                      anySuccess = true;
                      teleItemOk = true;
                    } catch (err) {
                      itemErrors.push(`Tele(${destId}): ${err?.message || 'Lỗi gửi'}`);
                    }
                  }));
                }
              })());
            }

            if (wantWebhook) {
              tasks.push((async () => {
                if (!src?.webhook_url) {
                  if (channel === 'webhook') {
                    skippedNoChannel = true;
                  }
                } else {
                  const whStart = Date.now();
                  try {
                    const whRes = await sendWebhookNotification(src, {
                      type: 'new_transaction',
                      source: src,
                      transaction: txPayload,
                    }, masterSecResend, { env, internalBindings: internalBindingsResend, hmacKey: resendHmacKey });
                    await insertWebhookLog(env.DB, {
                      sourceId: src.id,
                      ok: Boolean(whRes?.ok),
                      statusCode: whRes?.status ?? null,
                      durationMs: whRes?.durationMs ?? (Date.now() - whStart),
                      eventType: 'new_transaction',
                      trigger: 'resend',
                      url: src.webhook_url,
                      responsePreview: whRes?.responsePreview,
                      txCount: whRes?.ok ? 1 : 0,
                    }).catch(() => {});
                    if (whRes?.ok) {
                      anySuccess = true;
                      whItemOk = true;
                    } else {
                      itemErrors.push(`Webhook HTTP ${whRes?.status || 'Lỗi'}`);
                    }
                  } catch (err) {
                    await insertWebhookLog(env.DB, {
                      sourceId: src.id,
                      ok: false,
                      durationMs: Date.now() - whStart,
                      eventType: 'new_transaction',
                      trigger: 'resend',
                      url: src.webhook_url,
                      errorMessage: err?.message || 'Lỗi gửi',
                    }).catch(() => {});
                    itemErrors.push(`Webhook: ${err?.message || 'Lỗi gửi'}`);
                  }
                }
              })());
            }

            await Promise.all(tasks);

            if (teleItemOk) telegramSentCount++;
            if (whItemOk) webhookSentCount++;
            if (anySuccess) {
              sentCount++;
              results.push({ id, status: 'ok', telegram_sent: teleItemOk, webhook_sent: whItemOk, error: '' });
            } else if (skippedNoChannel && itemErrors.length === 0) {
              skippedCount++;
              results.push({ id, status: 'skip', telegram_sent: false, webhook_sent: false, error: 'Bỏ qua (chưa cấu hình kênh)' });
            } else {
              const errMsg = itemErrors.join('; ') || 'Không gửi được';
              failedCount++;
              errors.push(`#${id}: ${errMsg}`);
              results.push({ id, status: 'error', telegram_sent: teleItemOk, webhook_sent: whItemOk, error: errMsg });
            }
          };

          const serverConcurrency = Math.min(4, txIds.length);
          let cursor = 0;
          await Promise.all(Array.from({ length: serverConcurrency }, async () => {
            while (cursor < txIds.length) {
              const currentId = txIds[cursor++];
              await processOneTx(currentId);
            }
          }));

          return json({
            ok: sentCount > 0 || skippedCount > 0,
            channel,
            sent_count: sentCount,
            skipped_count: skippedCount,
            telegram_sent_count: telegramSentCount,
            webhook_sent_count: webhookSentCount,
            failed_count: failedCount,
            errors: errors.slice(0, 5),
            results,
          }, sentCount > 0 ? 200 : 400);
        } catch (err) {
          return json({ error: err?.message || 'Không thể gửi lại giao dịch.' }, 400);
        }
      }

      if (pathname === '/api/transactions/delete-bulk' && request.method === 'POST') {
        if (isViewer) return json({ error: 'Chế độ chỉ xem không có quyền xóa giao dịch.' }, 403);
        try {
          const body = await request.json();
          const resetSync = Boolean(body?.reset_sync);
          const ownerScope = isAdmin ? null : auth.chat_id;

          if (body?.clear_all === true) {
            const sourceId = Number(body?.source_id);
            if (!Number.isInteger(sourceId) || sourceId <= 0) {
              return json({ error: 'Vui lòng chọn đúng 1 quỹ cần xóa giao dịch.' }, 400);
            }
            const src = isAdmin
              ? await getSourceByIdAdmin(env.DB, sourceId)
              : await getSourceById(env.DB, sourceId, auth.chat_id);
            if (!src) return json({ error: 'Không tìm thấy quỹ cần xóa giao dịch.' }, 404);
            const result = await clearSourceTransactions(env.DB, sourceId, ownerScope, { resetSync });
            return json({
              ok: true,
              deleted_count: result.deletedCount,
              affected_source_ids: result.affectedSourceIds,
              reset_sync: result.resetSync,
            });
          }

          const rawIds = Array.isArray(body?.ids) ? body.ids : [];
          if (!rawIds.length) {
            return json({ error: 'Vui lòng chọn ít nhất 1 giao dịch cần xóa.' }, 400);
          }
          if (rawIds.length > 500) {
            return json({ error: 'Mỗi lần xóa tối đa 500 giao dịch.' }, 400);
          }
          const result = await deleteTransactionsBulk(env.DB, rawIds, ownerScope, { resetSync });
          return json({
            ok: true,
            deleted_count: result.deletedCount,
            affected_source_ids: result.affectedSourceIds,
            reset_sync: result.resetSync,
          });
        } catch (err) {
          return json({ error: err?.message || 'Không thể xóa giao dịch.' }, 400);
        }
      }

      if (pathname === '/api/transactions/dedupe' && request.method === 'POST') {
        if (isViewer) return json({ error: 'Chế độ chỉ xem không có quyền dọn giao dịch trùng.' }, 403);
        try {
          const body = await request.json().catch(() => ({}));
          const rawSourceId = body?.source_id;
          const sourceId = rawSourceId !== undefined && rawSourceId !== null && rawSourceId !== '' && rawSourceId !== 'all'
            ? Number(rawSourceId)
            : null;
          if (sourceId !== null) {
            if (!Number.isInteger(sourceId) || sourceId <= 0) {
              return json({ error: 'source_id không hợp lệ.' }, 400);
            }
            const src = isAdmin
              ? await getSourceByIdAdmin(env.DB, sourceId)
              : await getSourceById(env.DB, sourceId, auth.chat_id);
            if (!src) return json({ error: 'Không tìm thấy quỹ cần dọn trùng.' }, 404);
          }
          const matchMode = body?.match_mode === 'loose' ? 'loose' : 'strict';
          const dryRun = body?.dry_run !== false;
          const result = await dedupeTransactions(env.DB, {
            sourceId,
            chatId: isAdmin ? null : auth.chat_id,
            matchMode,
            dryRun,
          });
          return json({
            ok: true,
            total_scanned: result.totalScanned,
            kept_count: result.keptCount,
            duplicate_count: result.duplicateCount,
            deleted_count: result.deletedCount,
            rehashed_count: result.rehashedCount,
            match_mode: result.matchMode,
            dry_run: result.dryRun,
            sample_duplicates: result.sampleDuplicates,
          });
        } catch (err) {
          return json({ error: err?.message || 'Không thể kiểm tra/dọn giao dịch trùng.' }, 400);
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
      if (pathname === '/api/export/csv' && request.method === 'GET') {
        return handleExportCsv(request, env, auth);
      }

      return json({ error: 'Not Found' }, 404);
    }

    // Hỗ trợ mở Public Dashboard bằng đường dẫn rút gọn tùy chỉnh: GET /<alias>
    if (request.method === 'GET' && env?.DB) {
      const aliasMatch = pathname.match(/^\/([a-zA-Z0-9][a-zA-Z0-9_-]{1,49})\/?$/);
      if (aliasMatch) {
        const slug = aliasMatch[1].toLowerCase();
        if (!RESERVED_SHARE_ALIASES.has(slug)) {
          const shareRow = await getShareLinkByAlias(env.DB, slug);
          if (shareRow) {
            const nowSec = Math.floor(Date.now() / 1000);
            const [appName, txTableCfg] = await Promise.all([
              getAppName(env.DB),
              getTxTableConfig(env.DB),
            ]);
            let initialContext = {
              appName,
              pageSizeOptions: txTableCfg.pageSizeOptions,
              defaultPageSize: txTableCfg.defaultPageSize,
            };
            if (Number(shareRow.expires_at || 0) > 0 && Number(shareRow.expires_at) <= nowSec) {
              initialContext.error = 'Liên kết chia sẻ đã hết hạn.';
            } else {
              let token = '';
              try {
                token = new URL(shareRow.share_url).searchParams.get('token') || '';
              } catch {
                token = '';
              }
              if (token) {
                const verified = await verifyActiveToken(token, env, null, shareRow);
                if (verified.valid) {
                  initialContext = {
                    token,
                    chatId: verified.payload.chat_id ? String(verified.payload.chat_id) : '',
                    chatTitle: verified.payload.chat_title,
                    chatType: verified.payload.chat_type,
                    role: verified.payload.role || 'viewer',
                    authMethod: verified.payload.auth_method || 'viewer',
                    lockedSourceId: verified.payload.source_id || 'all',
                    appName,
                    pageSizeOptions: txTableCfg.pageSizeOptions,
                    defaultPageSize: txTableCfg.defaultPageSize,
                  };
                } else {
                  initialContext.error = verified.error === 'Liên kết chia sẻ đã bị thu hồi.'
                    ? verified.error
                    : 'Liên kết chia sẻ đã hết hạn hoặc không hợp lệ.';
                }
              } else {
                initialContext.error = 'Liên kết chia sẻ không hợp lệ.';
              }
            }
            if (!initialContext.token && env?.DB) {
              initialContext.passkeyAvailable = await hasAnyAdminPasskey(env.DB).catch(() => false);
            }
            const cspNonce = generateCspNonce();
            initialContext.cspNonce = cspNonce;
            return new Response(renderAppHtml({ ...initialContext, externalAssets: true }), {
              headers: {
                'Content-Type': 'text/html; charset=utf-8',
                'Content-Security-Policy': buildHtmlCsp(cspNonce),
                ...SECURITY_HEADERS,
              },
            });
          }
        }
      }
    }

    if (pathname.startsWith('/api/')) {
      return json({ error: 'Not Found' }, 404);
    }
    const appName404 = env?.DB ? await getAppName(env.DB).catch(() => 'CAKE • Quản lý quỹ chung') : 'CAKE • Quản lý quỹ chung';
    return errorHtmlResponse({
      status: 404,
      detail: pathname,
      appName: appName404,
    });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      if (env?.DB) await ensureSchema(env.DB);
      const cronExpr = String(event?.cron || '').trim();
      const runBackupOnly = cronExpr === '0 */6 * * *';
      const runScanOnly = cronExpr === '*/2 * * * *';
      if (!runBackupOnly) {
        await runScheduledScan(env, {
          dueOnly: true,
          notifyCallback: (ev) => sendNotifyEvent(env, ev),
        });
      }
      if (!runScanOnly) {
        await maybeRunScheduledR2Backup(env).catch((err) => {
          console.error('[R2-BACKUP] Scheduled backup error:', err?.message || err);
        });
      }
    })());
  },
};
