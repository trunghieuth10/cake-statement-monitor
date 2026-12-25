// src/db/queries.js
import { computeTxHash, buildCanonicalTxKey } from '../cake/parser.js';

export const DEFAULT_USER_MAX_SOURCES = 3;
export const DEFAULT_USER_MIN_SCAN_INTERVAL = 10;

let schemaReadyPromise = null;
const HOT_SETTING_KEYS = new Set([
  'allowed_domain',
  'public_url',
  'app_name',
  'tx_page_size_options',
  'default_tx_page_size',
  'log_level',
  'last_log_prune_at',
  'max_consecutive_scan_errors',
  'log_retention_days',
  'telegram_bot_token',
  'telegram_webhook_secret',
  'auth_secret',
  'session_idle_timeout_minutes',
  'public_share_version',
  'telegram_webhook_synced',
  'admin_logged_in',
  'r2_s3_config',
  'r2_s3_last_backup_at',
  'telegram_admin_users',
  'telegram_menu_config',
  'telegram_bot_username',
  'group_admin_only_edit',
  'group_send_token_to_group',
  'internal_webhook_bindings',
]);
const HOT_SETTING_TTL_MS = 300_000;
const globalHotSettingsCache = new Map();
let dbHotSettingsCache = new WeakMap();

function getHotCacheForDb(db) {
  if (!db) return null;
  const ctorName = db?.constructor?.name;
  if (ctorName === 'D1Database' || ctorName === 'D1DatabaseSession') return globalHotSettingsCache;
  if (ctorName !== 'SqliteD1Shim' && !db?.__enableHotCache) return null;
  let map = dbHotSettingsCache.get(db);
  if (!map) {
    map = new Map();
    dbHotSettingsCache.set(db, map);
  }
  return map;
}

export function clearHotSettingsCache(key = null, db = null) {
  if (key) {
    const k = String(key);
    globalHotSettingsCache.delete(k);
    if (db) dbHotSettingsCache.get(db)?.delete(k);
  } else {
    globalHotSettingsCache.clear();
    dbHotSettingsCache = new WeakMap();
  }
}

export function resetSchemaCache() {
  schemaReadyPromise = null;
  clearHotSettingsCache();
}

export function parseNotifyChatIds(raw, fallbackChatId = null) {
  const tokens = Array.isArray(raw)
    ? raw.map((x) => String(x).trim())
    : String(raw || '').split(/[\s,;]+/).map((x) => x.trim());
  const valid = [...new Set(tokens.filter((t) => /^-?\d+$/.test(t)))];
  if (valid.length > 0) return valid;
  const fb = String(fallbackChatId || '').trim();
  if (fb && /^-?\d+$/.test(fb)) return [fb];
  return [];
}

export function normalizeNotifyChatIdsStr(raw) {
  const ids = parseNotifyChatIds(raw, null);
  return ids.length ? ids.join(', ') : null;
}

export function clampScanInterval(minutes, fallback = 5) {
  const n = Math.trunc(Number(minutes));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(1440, n);
}

export const CURRENT_SCHEMA_VERSION = '2026-12-25.2';

export async function ensureSchema(db) {
  if (!db) return;
  if (schemaReadyPromise) return schemaReadyPromise;

  schemaReadyPromise = (async () => {
    try {
      // Fast-path: bỏ qua toàn bộ DDL/PRAGMA/backfill nếu schema đã khớp phiên bản hiện tại
      try {
        const verRow = await db
          .prepare(`SELECT value FROM app_settings WHERE key = 'schema_version' LIMIT 1`)
          .first();
        if (verRow && String(verRow.value || '') === CURRENT_SCHEMA_VERSION) {
          return;
        }
      } catch {
        // Bảng app_settings chưa tồn tại hoặc DB mới -> chạy migration đầy đủ bên dưới
      }

      await db.batch([
        db.prepare(`CREATE TABLE IF NOT EXISTS cake_sources (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          job_no INTEGER,
          chat_id TEXT NOT NULL,
          chat_type TEXT NOT NULL DEFAULT 'private',
          chat_title TEXT,
          encoded_id TEXT NOT NULL,
          source_url TEXT NOT NULL,
          alias_name TEXT,
          owner_name TEXT,
          account_id TEXT,
          balance INTEGER NOT NULL DEFAULT 0,
          total_income INTEGER NOT NULL DEFAULT 0,
          total_expense INTEGER NOT NULL DEFAULT 0,
          notify_type TEXT NOT NULL DEFAULT 'all',
          min_amount INTEGER NOT NULL DEFAULT 0,
          notify_enabled INTEGER NOT NULL DEFAULT 1,
          scan_interval_minutes INTEGER NOT NULL DEFAULT 5,
          notify_chat_ids TEXT,
          is_active INTEGER NOT NULL DEFAULT 1,
          is_initial_sync INTEGER NOT NULL DEFAULT 1,
          backfill_cursor TEXT,
          backfill_done INTEGER NOT NULL DEFAULT 0,
          last_scan_at INTEGER,
          last_error TEXT,
          consecutive_errors INTEGER NOT NULL DEFAULT 0,
          webhook_url TEXT,
          webhook_headers TEXT,
          last_webhook_status TEXT,
          created_at INTEGER NOT NULL DEFAULT (unixepoch()),
          updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
          UNIQUE (chat_id, encoded_id)
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS transactions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          source_id INTEGER NOT NULL,
          chat_id TEXT NOT NULL,
          tx_hash TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT,
          detail TEXT,
          amount INTEGER NOT NULL,
          tx_type TEXT NOT NULL,
          tx_time_str TEXT NOT NULL,
          tx_timestamp INTEGER NOT NULL,
          is_refund INTEGER NOT NULL DEFAULT 0,
          notified INTEGER NOT NULL DEFAULT 0,
          note TEXT,
          created_at INTEGER NOT NULL DEFAULT (unixepoch()),
          FOREIGN KEY (source_id) REFERENCES cake_sources(id) ON DELETE CASCADE,
          UNIQUE (source_id, tx_hash)
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at INTEGER NOT NULL DEFAULT (unixepoch())
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS user_sessions (
          jti TEXT PRIMARY KEY,
          role TEXT NOT NULL,
          chat_id TEXT NOT NULL,
          auth_method TEXT NOT NULL DEFAULT 'password',
          device_label TEXT,
          user_agent TEXT,
          ip_address TEXT,
          last_activity_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          revoked INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL DEFAULT (unixepoch())
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS admin_passkeys (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          rp_id TEXT NOT NULL,
          public_key_jwk TEXT NOT NULL,
          algorithm INTEGER NOT NULL DEFAULT -7,
          sign_count INTEGER NOT NULL DEFAULT 0,
          transports TEXT,
          created_at INTEGER NOT NULL DEFAULT (unixepoch()),
          last_used_at INTEGER
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS webauthn_challenges (
          challenge TEXT PRIMARY KEY,
          purpose TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL DEFAULT (unixepoch())
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS share_links (
          id TEXT PRIMARY KEY,
          created_by_chat_id TEXT NOT NULL,
          created_by_role TEXT NOT NULL,
          created_by_name TEXT,
          created_from TEXT,
          title TEXT NOT NULL,
          source_ids TEXT NOT NULL,
          share_url TEXT NOT NULL,
          alias TEXT,
          expires_at INTEGER NOT NULL,
          revoked INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL DEFAULT (unixepoch())
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS bot_users (
          chat_id TEXT PRIMARY KEY,
          user_id TEXT,
          username TEXT,
          full_name TEXT,
          chat_type TEXT NOT NULL DEFAULT 'private',
          chat_title TEXT,
          is_blocked INTEGER NOT NULL DEFAULT 0,
          note TEXT,
          max_sources INTEGER,
          min_scan_interval INTEGER,
          last_command TEXT,
          first_seen_at INTEGER NOT NULL DEFAULT (unixepoch()),
          last_seen_at INTEGER NOT NULL DEFAULT (unixepoch())
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS scan_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          source_id INTEGER NOT NULL,
          log_type TEXT NOT NULL DEFAULT 'scan',
          status TEXT NOT NULL DEFAULT 'success',
          new_tx_count INTEGER NOT NULL DEFAULT 0,
          duration_ms INTEGER,
          error_message TEXT,
          error_code TEXT,
          scanned_at INTEGER NOT NULL DEFAULT (unixepoch()),
          FOREIGN KEY (source_id) REFERENCES cake_sources(id) ON DELETE CASCADE
        )`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_cake_sources_active ON cake_sources (is_active, last_scan_at)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_cake_sources_chat ON cake_sources (chat_id, is_active)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_cake_sources_encoded_active ON cake_sources (encoded_id, is_active)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_tx_chat_time ON transactions (chat_id, tx_timestamp DESC)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_tx_source_time ON transactions (source_id, tx_timestamp DESC)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_tx_source_type_time ON transactions (source_id, tx_type, tx_timestamp DESC)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_tx_hash ON transactions (tx_hash)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_scan_logs_source_time ON scan_logs (source_id, scanned_at DESC)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_scan_logs_time ON scan_logs (scanned_at DESC, id DESC)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions (expires_at)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_user_sessions_chat_active ON user_sessions (chat_id, revoked, expires_at)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_share_links_owner_time ON share_links (created_by_chat_id, created_at DESC)`),
      ]);

      const { results: cols } = await db.prepare(`PRAGMA table_info(cake_sources)`).all();
      const colNames = new Set((cols || []).map((c) => c.name));
      if (!colNames.has('backfill_cursor')) {
        await db.prepare(`ALTER TABLE cake_sources ADD COLUMN backfill_cursor TEXT`).run();
      }
      if (!colNames.has('backfill_done')) {
        await db.prepare(`ALTER TABLE cake_sources ADD COLUMN backfill_done INTEGER NOT NULL DEFAULT 0`).run();
      }
      if (!colNames.has('scan_interval_minutes')) {
        await db.prepare(`ALTER TABLE cake_sources ADD COLUMN scan_interval_minutes INTEGER NOT NULL DEFAULT 5`).run();
      }
      if (!colNames.has('notify_enabled')) {
        await db.prepare(`ALTER TABLE cake_sources ADD COLUMN notify_enabled INTEGER NOT NULL DEFAULT 1`).run();
      }
      if (!colNames.has('notify_chat_ids')) {
        await db.prepare(`ALTER TABLE cake_sources ADD COLUMN notify_chat_ids TEXT`).run();
      }
      if (!colNames.has('consecutive_errors')) {
        await db.prepare(`ALTER TABLE cake_sources ADD COLUMN consecutive_errors INTEGER NOT NULL DEFAULT 0`).run();
      }
      if (!colNames.has('webhook_url')) {
        await db.prepare(`ALTER TABLE cake_sources ADD COLUMN webhook_url TEXT`).run();
      }
      if (!colNames.has('webhook_headers')) {
        await db.prepare(`ALTER TABLE cake_sources ADD COLUMN webhook_headers TEXT`).run();
      }
      if (!colNames.has('last_webhook_status')) {
        await db.prepare(`ALTER TABLE cake_sources ADD COLUMN last_webhook_status TEXT`).run();
      }
      if (!colNames.has('code')) {
        await db.prepare(`ALTER TABLE cake_sources ADD COLUMN code TEXT`).run();
      }
      await db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_cake_sources_code ON cake_sources (code)`).run().catch(() => {});
      if (!colNames.has('job_no')) {
        await db.prepare(`ALTER TABLE cake_sources ADD COLUMN job_no INTEGER`).run();
      }
      const { results: missingCodeRows } = await db
        .prepare(`SELECT id, code FROM cake_sources WHERE code IS NULL OR code = ''`)
        .all()
        .catch(() => ({ results: [] }));
      if (missingCodeRows && missingCodeRows.length > 0) {
        const { results: existingCodeRows } = await db
          .prepare(`SELECT code FROM cake_sources WHERE code IS NOT NULL AND code != ''`)
          .all()
          .catch(() => ({ results: [] }));
        const usedCodes = new Set((existingCodeRows || []).map((r) => String(r.code).toLowerCase()));
        const codeStmts = [];
        for (const r of missingCodeRows) {
          let c = generateSourceCode();
          while (usedCodes.has(c)) c = generateSourceCode();
          usedCodes.add(c);
          codeStmts.push(db.prepare(`UPDATE cake_sources SET code = ? WHERE id = ?`).bind(c, r.id));
        }
        if (codeStmts.length) await db.batch(codeStmts);
      }
      const { results: missingJobRows } = await db
        .prepare(`SELECT id, chat_id, job_no FROM cake_sources ORDER BY chat_id ASC, id ASC`)
        .all();
      if (missingJobRows && missingJobRows.some((r) => !r.job_no || Number(r.job_no) <= 0)) {
        const usedByChat = new Map();
        for (const r of missingJobRows) {
          const cid = String(r.chat_id);
          if (!usedByChat.has(cid)) usedByChat.set(cid, new Set());
          if (Number(r.job_no) > 0) usedByChat.get(cid).add(Number(r.job_no));
        }
        const backfillStmts = [];
        for (const r of missingJobRows) {
          if (Number(r.job_no) > 0) continue;
          const used = usedByChat.get(String(r.chat_id));
          let nextNo = 1;
          while (used.has(nextNo)) nextNo++;
          used.add(nextNo);
          backfillStmts.push(
            db.prepare(`UPDATE cake_sources SET job_no = ? WHERE id = ?`).bind(nextNo, Number(r.id))
          );
        }
        if (backfillStmts.length) {
          await runInBatches(db, backfillStmts);
        }
      }

      const { results: txCols } = await db.prepare(`PRAGMA table_info(transactions)`).all();
      const txColNames = new Set((txCols || []).map((c) => c.name));
      if (!txColNames.has('note')) {
        await db.prepare(`ALTER TABLE transactions ADD COLUMN note TEXT`).run();
      }

      const { results: buCols } = await db.prepare(`PRAGMA table_info(bot_users)`).all();
      const buColNames = new Set((buCols || []).map((c) => c.name));
      if (!buColNames.has('max_sources')) {
        await db.prepare(`ALTER TABLE bot_users ADD COLUMN max_sources INTEGER`).run();
      }
      if (!buColNames.has('min_scan_interval')) {
        await db.prepare(`ALTER TABLE bot_users ADD COLUMN min_scan_interval INTEGER`).run();
      }
      if (!buColNames.has('password_hash')) {
        await db.prepare(`ALTER TABLE bot_users ADD COLUMN password_hash TEXT`).run();
      }

      const { results: usCols } = await db.prepare(`PRAGMA table_info(user_sessions)`).all();
      const usColNames = new Set((usCols || []).map((c) => c.name));
      if (!usColNames.has('auth_method')) {
        await db.prepare(`ALTER TABLE user_sessions ADD COLUMN auth_method TEXT NOT NULL DEFAULT 'password'`).run();
      }
      if (!usColNames.has('device_label')) {
        await db.prepare(`ALTER TABLE user_sessions ADD COLUMN device_label TEXT`).run();
      }
      if (!usColNames.has('user_agent')) {
        await db.prepare(`ALTER TABLE user_sessions ADD COLUMN user_agent TEXT`).run();
      }
      if (!usColNames.has('ip_address')) {
        await db.prepare(`ALTER TABLE user_sessions ADD COLUMN ip_address TEXT`).run();
      }

      const { results: slCols } = await db.prepare(`PRAGMA table_info(share_links)`).all();
      const slColNames = new Set((slCols || []).map((c) => c.name));
      if (!slColNames.has('created_by_name')) {
        await db.prepare(`ALTER TABLE share_links ADD COLUMN created_by_name TEXT`).run();
      }
      if (!slColNames.has('created_from')) {
        await db.prepare(`ALTER TABLE share_links ADD COLUMN created_from TEXT`).run();
      }
      if (!slColNames.has('alias')) {
        await db.prepare(`ALTER TABLE share_links ADD COLUMN alias TEXT`).run();
      }
      await db.prepare(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_share_links_alias ON share_links(alias) WHERE alias IS NOT NULL AND revoked = 0`
      ).run();
      const { results: logCols } = await db.prepare(`PRAGMA table_info(scan_logs)`).all();
      const logColNames = new Set((logCols || []).map((c) => c.name));
      if (!logColNames.has('log_type')) {
        await db.prepare(`ALTER TABLE scan_logs ADD COLUMN log_type TEXT NOT NULL DEFAULT 'scan'`).run();
      }
      if (!logColNames.has('error_code')) {
        await db.prepare(`ALTER TABLE scan_logs ADD COLUMN error_code TEXT`).run();
      }
      await db.prepare(
        `CREATE INDEX IF NOT EXISTS idx_scan_logs_error_code ON scan_logs(error_code, scanned_at DESC)`
      ).run();
      // Đồng bộ lại transactions.chat_id theo chủ sở hữu hiện tại trên cake_sources
      await db.prepare(`
        UPDATE transactions
        SET chat_id = (SELECT s.chat_id FROM cake_sources s WHERE s.id = transactions.source_id)
        WHERE EXISTS (
          SELECT 1 FROM cake_sources s
          WHERE s.id = transactions.source_id AND s.chat_id != transactions.chat_id
        )
      `).run();
      // Dọn các bản ghi nhóm trong bot_users bị dính user_id/full_name/username của thành viên
      await db.prepare(`
        UPDATE bot_users
        SET user_id = NULL,
            full_name = NULL,
            username = CASE
              WHEN username IS NOT NULL AND EXISTS (
                SELECT 1 FROM bot_users p
                WHERE p.chat_type = 'private' AND p.chat_id != bot_users.chat_id AND p.username = bot_users.username
              ) THEN NULL
              ELSE username
            END
        WHERE chat_type IN ('group', 'supergroup', 'channel') OR chat_id LIKE '-%'
      `).run();
      await db
        .prepare(`INSERT INTO app_settings (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
        .bind(CURRENT_SCHEMA_VERSION)
        .run()
        .catch(() => {});
    } catch (err) {
      schemaReadyPromise = null;
      throw err;
    }
  })();

  return schemaReadyPromise;
}

const D1_BATCH_CHUNK_SIZE = 50;

async function runInBatches(db, statements) {
  if (!statements.length) return [];
  const results = [];
  for (let i = 0; i < statements.length; i += D1_BATCH_CHUNK_SIZE) {
    const chunk = statements.slice(i, i + D1_BATCH_CHUNK_SIZE);
    const res = await db.batch(chunk);
    results.push(...res);
  }
  return results;
}

export function parseInternalWebhookBindings(raw) {
  const lines = Array.isArray(raw)
    ? raw.map((x) => (typeof x === 'string' ? x : (x?.host && x?.binding ? `${x.host}=${x.binding}` : '')))
    : String(raw ?? '').split(/[\r\n,;]+/);
  const seen = new Set();
  const out = [];
  for (const line of lines) {
    const clean = String(line || '').trim();
    if (!clean || clean.startsWith('#')) continue;
    const eqIdx = clean.indexOf('=');
    if (eqIdx === -1) continue;
    let rawHost = clean.slice(0, eqIdx).trim().toLowerCase();
    const binding = clean.slice(eqIdx + 1).trim();
    if (rawHost.startsWith('https://') || rawHost.startsWith('http://')) {
      try {
        rawHost = new URL(rawHost).hostname.toLowerCase();
      } catch {
        continue;
      }
    }
    rawHost = rawHost.split('/')[0].replace(/^\[|\]$/g, '').replace(/\.+$/, '');
    if (!rawHost || !rawHost.includes('.') || !/^[a-z0-9.-]+$/.test(rawHost)) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(binding)) continue;
    if (seen.has(rawHost)) continue;
    seen.add(rawHost);
    out.push({ host: rawHost, binding });
  }
  return out;
}

export function formatInternalWebhookBindings(raw) {
  return parseInternalWebhookBindings(raw).map((item) => `${item.host}=${item.binding}`).join('\n');
}

export function validateInternalWebhookBindingsInput(raw) {
  const lines = String(raw ?? '').split(/\r?\n/);
  for (const line of lines) {
    const clean = line.trim();
    if (!clean || clean.startsWith('#')) continue;
    const eqIdx = clean.indexOf('=');
    if (eqIdx === -1) {
      throw new Error(`Dòng cấu hình không hợp lệ: "${clean}". Định dạng đúng: host=BINDING (ví dụ: finmark.internal=FINMARK).`);
    }
    const parsed = parseInternalWebhookBindings(clean);
    if (!parsed.length) {
      throw new Error(`Dòng cấu hình không hợp lệ: "${clean}". Host cần có dấu chấm (vd: finmark.internal) và tên binding chỉ gồm chữ, số, dấu _.`);
    }
  }
  return formatInternalWebhookBindings(raw);
}

export function mergeDetectedServiceBindings(env, existingBindings = []) {
  const list = Array.isArray(existingBindings) ? existingBindings.map((x) => ({ ...x })) : [];
  const mappedBindings = new Set(list.map((x) => String(x?.binding || '').trim()));
  const mappedHosts = new Set(list.map((x) => String(x?.host || '').trim().toLowerCase()));
  const detected = listAvailableServiceBindings(env);
  const added = [];
  for (const name of detected) {
    if (mappedBindings.has(name)) continue;
    const defaultHost = `${name.toLowerCase().replace(/_/g, '-')}.internal`;
    if (mappedHosts.has(defaultHost)) continue;
    const entry = { host: defaultHost, binding: name };
    list.push(entry);
    added.push(entry);
    mappedBindings.add(name);
    mappedHosts.add(defaultHost);
  }
  return { bindings: list, added };
}

export async function getInternalWebhookBindings(db, env = null) {
  const saved = db ? parseInternalWebhookBindings(await getSetting(db, 'internal_webhook_bindings')) : [];
  if (!env) return saved;
  const { bindings, added } = mergeDetectedServiceBindings(env, saved);
  if (db && added.length > 0) {
    await setSetting(db, 'internal_webhook_bindings', formatInternalWebhookBindings(bindings)).catch(() => {});
  }
  return bindings;
}

export function findInternalWebhookBinding(urlOrHost, bindings = []) {
  if (!urlOrHost || !Array.isArray(bindings) || !bindings.length) return null;
  let host = String(urlOrHost).trim().toLowerCase();
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname.toLowerCase();
    } catch {
      return null;
    }
  }
  host = host.replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  for (const item of bindings) {
    const itemHost = typeof item === 'string' ? item.trim().toLowerCase() : String(item?.host || '').trim().toLowerCase();
    const itemBinding = typeof item === 'string' ? null : String(item?.binding || '').trim();
    if (itemHost && itemBinding && itemHost === host) return itemBinding;
  }
  return null;
}

export function listAvailableServiceBindings(env) {
  if (!env || typeof env !== 'object') return [];
  const out = [];
  for (const key of Object.keys(env)) {
    if (key === 'DB' || key === 'ASSETS' || key === 'AI') continue;
    const val = env[key];
    if (val && typeof val === 'object' && typeof val.fetch === 'function') {
      out.push(key);
    }
  }
  return out.sort();
}

export function normalizeWebhookUrl(raw, { allowedInternalHosts = [] } = {}) {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Địa chỉ Webhook URL không hợp lệ.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Webhook URL chỉ hỗ trợ giao thức https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Webhook URL không được chứa thông tin đăng nhập (userinfo).');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  const allowedSet = new Set(
    (Array.isArray(allowedInternalHosts) ? allowedInternalHosts : [])
      .map((item) => (typeof item === 'string' ? item : item?.host))
      .map((h) => String(h || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, ''))
      .filter(Boolean)
  );
  const isWhitelistedInternal = Boolean(host && allowedSet.has(host));
  if (
    !isWhitelistedInternal &&
    (
      !host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal' ||
      host === '::1' ||
      host === '::' ||
      host === '0:0:0:0:0:0:0:1' ||
      host === '0:0:0:0:0:0:0:0' ||
      /^f[cd][0-9a-f]{0,2}:/i.test(host) ||
      /^fe[89ab][0-9a-f]:/i.test(host) ||
      /^::ffff:/i.test(host) ||
      /^0\./.test(host) ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)
    )
  ) {
    throw new Error('Webhook URL không được trỏ tới địa chỉ nội bộ (SSRF).');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Webhook URL bắt buộc sử dụng giao thức bảo mật https://.');
  }
  parsed.hash = '';
  return parsed.toString();
}

const FORBIDDEN_WEBHOOK_HEADERS = new Set([
  'host', 'content-length', 'transfer-encoding', 'connection', 'keep-alive',
  'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer',
  'upgrade', 'cookie', 'set-cookie', 'x-cake-event-id', 'x-cake-timestamp', 'x-cake-signature',
]);

function isForbiddenWebhookHeader(name) {
  const lower = String(name || '').trim().toLowerCase();
  if (!lower) return true;
  if (FORBIDDEN_WEBHOOK_HEADERS.has(lower)) return true;
  if (lower.startsWith('cf-') || lower.startsWith('x-forwarded-') || lower.startsWith('proxy-')) return true;
  if (!/^[a-z0-9-]+$/.test(lower)) return true;
  return false;
}

export function parseWebhookHeaders(raw) {
  if (!raw) return [];
  let data = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      data = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  const out = [];
  const pushSafe = (rawKey, rawVal) => {
    if (out.length >= 20) return;
    const k = String(rawKey ?? '').replace(/[\r\n\0]/g, '').trim().slice(0, 64);
    if (!k || isForbiddenWebhookHeader(k)) return;
    const v = String(rawVal ?? '').replace(/[\r\n\0]/g, '').trim().slice(0, 2048);
    out.push({ key: k, value: v });
  };
  if (Array.isArray(data)) {
    for (const item of data) {
      pushSafe(item?.key ?? item?.name, item?.value);
    }
  } else if (data && typeof data === 'object') {
    for (const [key, val] of Object.entries(data)) {
      pushSafe(key, val);
    }
  }
  return out;
}

export function normalizeWebhookHeaders(raw) {
  if (typeof raw === 'string' && raw.startsWith('enc:v1:')) return raw;
  const list = parseWebhookHeaders(raw);
  return list.length ? JSON.stringify(list) : null;
}

export async function allocateNextJobNo(db, chatId) {
  const { results } = await db
    .prepare(`SELECT job_no FROM cake_sources WHERE chat_id = ? AND job_no IS NOT NULL`)
    .bind(String(chatId))
    .all();
  const used = new Set((results || []).map((r) => Number(r.job_no)).filter((n) => Number.isInteger(n) && n > 0));
  let nextNo = 1;
  while (used.has(nextNo)) nextNo++;
  return nextNo;
}

const SOURCE_CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export function generateSourceCode(len = 6) {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += SOURCE_CODE_ALPHABET[bytes[i] % SOURCE_CODE_ALPHABET.length];
  }
  return out;
}

export async function allocateUniqueSourceCode(db) {
  for (let i = 0; i < 8; i++) {
    const candidate = generateSourceCode(6);
    const existing = await db
      .prepare(`SELECT id FROM cake_sources WHERE code = ? LIMIT 1`)
      .bind(candidate)
      .first()
      .catch(() => null);
    if (!existing) return candidate;
  }
  return generateSourceCode(8);
}

export async function getSourceByCode(db, code, chatId = null) {
  const clean = String(code ?? '').trim().replace(/^#/, '').toLowerCase();
  if (!clean || !/^[a-z0-9]{4,12}$/.test(clean)) return null;
  if (chatId !== null && chatId !== undefined && String(chatId).trim() !== '') {
    return await db
      .prepare(`SELECT s.*, (SELECT COUNT(*) FROM transactions t WHERE t.source_id = s.id) AS tx_count FROM cake_sources s WHERE s.code = ? AND s.chat_id = ? LIMIT 1`)
      .bind(clean, String(chatId))
      .first();
  }
  return await db
    .prepare(`SELECT s.*, (SELECT COUNT(*) FROM transactions t WHERE t.source_id = s.id) AS tx_count FROM cake_sources s WHERE s.code = ? LIMIT 1`)
    .bind(clean)
    .first();
}

export async function resolveSourceForChat(db, chatId, refNo, { byId = false } = {}) {
  const raw = String(refNo ?? '').trim().replace(/^#/, '');
  if (!raw) return null;
  const explicitById = Boolean(byId) || raw.startsWith('id:');
  if (explicitById) {
    const num = Number(raw.startsWith('id:') ? raw.slice(3) : raw);
    if (!Number.isInteger(num) || num <= 0) return null;
    return await getSourceById(db, num, chatId);
  }
  if (!/^\d+$/.test(raw)) {
    return await getSourceByCode(db, raw, chatId);
  }
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) return null;
  const byJobNo = await db
    .prepare(`SELECT s.*, (SELECT COUNT(*) FROM transactions t WHERE t.source_id = s.id) AS tx_count FROM cake_sources s WHERE s.chat_id = ? AND s.job_no = ? LIMIT 1`)
    .bind(String(chatId), num)
    .first();
  if (byJobNo) return byJobNo;
  return await getSourceById(db, num, chatId);
}

export async function upsertCakeSource(db, {
  chatId,
  chatType = 'private',
  chatTitle = null,
  encodedId,
  sourceUrl,
  aliasName = null,
  ownerName = null,
  accountId = null,
  balance = 0,
  totalIncome = 0,
  totalExpense = 0,
  notifyType = 'all',
  minAmount = 0,
  notifyEnabled = true,
  scanIntervalMinutes = 5,
  notifyChatIds = undefined,
  webhookUrl = undefined,
  webhookHeaders = undefined,
  allowedInternalHosts = [],
}) {
  const interval = clampScanInterval(scanIntervalMinutes, 5);
  const notifyFlag = notifyEnabled === false || notifyEnabled === 0 ? 0 : 1;
  const normalizedNotifyIds = notifyChatIds !== undefined ? normalizeNotifyChatIdsStr(notifyChatIds) : null;
  const normalizedWebhookUrl = webhookUrl !== undefined ? normalizeWebhookUrl(webhookUrl, { allowedInternalHosts }) : null;
  const normalizedWebhookHeaders = webhookHeaders !== undefined ? normalizeWebhookHeaders(webhookHeaders) : null;

  const nextJobNo = await allocateNextJobNo(db, chatId);
  const nextCode = await allocateUniqueSourceCode(db);

  const sql = `
    INSERT INTO cake_sources (
      code, job_no, chat_id, chat_type, chat_title, encoded_id, source_url,
      alias_name, owner_name, account_id, balance, total_income, total_expense,
      notify_type, min_amount, notify_enabled, scan_interval_minutes, notify_chat_ids, webhook_url, webhook_headers, is_active, is_initial_sync
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)
    ON CONFLICT (chat_id, encoded_id) DO UPDATE SET
      code                  = COALESCE(cake_sources.code, excluded.code),
      chat_type             = excluded.chat_type,
      chat_title            = COALESCE(excluded.chat_title, cake_sources.chat_title),
      source_url            = excluded.source_url,
      alias_name            = COALESCE(excluded.alias_name, cake_sources.alias_name),
      owner_name            = COALESCE(excluded.owner_name, cake_sources.owner_name),
      account_id            = COALESCE(excluded.account_id, cake_sources.account_id),
      balance               = excluded.balance,
      total_income          = excluded.total_income,
      total_expense         = excluded.total_expense,
      notify_type           = COALESCE(excluded.notify_type, cake_sources.notify_type),
      min_amount            = COALESCE(excluded.min_amount, cake_sources.min_amount),
      notify_enabled        = excluded.notify_enabled,
      scan_interval_minutes = excluded.scan_interval_minutes,
      notify_chat_ids       = COALESCE(excluded.notify_chat_ids, cake_sources.notify_chat_ids),
      webhook_url           = COALESCE(excluded.webhook_url, cake_sources.webhook_url),
      webhook_headers       = COALESCE(excluded.webhook_headers, cake_sources.webhook_headers),
      is_active             = 1,
      last_error            = NULL,
      updated_at            = unixepoch()
    RETURNING *;
  `;

  return await db
    .prepare(sql)
    .bind(
      nextCode,
      nextJobNo,
      String(chatId),
      chatType,
      chatTitle,
      encodedId,
      sourceUrl,
      aliasName,
      ownerName,
      accountId,
      Math.trunc(Number(balance) || 0),
      Math.trunc(Number(totalIncome) || 0),
      Math.trunc(Number(totalExpense) || 0),
      notifyType,
      Math.trunc(Number(minAmount) || 0),
      notifyFlag,
      interval,
      normalizedNotifyIds,
      normalizedWebhookUrl,
      normalizedWebhookHeaders
    )
    .first();
}

export async function getActiveSources(db, chatId = null, limit = 10, { dueOnly = false } = {}) {
  const dueClause = dueOnly
    ? `AND (last_scan_at IS NULL OR (unixepoch() - last_scan_at) >= (COALESCE(scan_interval_minutes, 5) * 60 - 15))`
    : '';

  if (chatId !== null) {
    const { results } = await db
      .prepare(`
        SELECT * FROM cake_sources
        WHERE is_active = 1 AND chat_id = ? ${dueClause}
        ORDER BY last_scan_at ASC, id ASC
        LIMIT ?
      `)
      .bind(String(chatId), limit)
      .all();
    return results || [];
  }

  const { results } = await db
    .prepare(`
      SELECT * FROM cake_sources
      WHERE is_active = 1 ${dueClause}
      ORDER BY last_scan_at ASC, id ASC
      LIMIT ?
    `)
    .bind(limit)
    .all();
  return results || [];
}

export async function getPublicSources(db, chatId, allowedIds = null) {
  const cols = `id, job_no, code, alias_name, owner_name, balance, total_income, total_expense, is_active`;
  const hasFilter = Array.isArray(allowedIds) && allowedIds.length > 0;
  const safeIds = hasFilter
    ? [...new Set(allowedIds.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))]
    : [];
  const params = [];
  const conds = [];
  if (String(chatId) !== 'all') {
    conds.push(`chat_id = ?`);
    params.push(String(chatId));
  }
  if (safeIds.length === 1) {
    conds.push(`id = ?`);
    params.push(safeIds[0]);
  } else if (safeIds.length > 1) {
    conds.push(`id IN (${safeIds.map(() => '?').join(', ')})`);
    params.push(...safeIds);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const { results } = await db
    .prepare(`SELECT ${cols} FROM cake_sources ${where} ORDER BY COALESCE(job_no, id) ASC, id ASC`)
    .bind(...params)
    .all();
  return results || [];
}

async function enrichSourcesWithNotifyTargets(db, sources) {
  if (!sources || !sources.length) return [];
  const parsedByIdx = new Array(sources.length);
  const allTargetIds = new Set();
  for (let i = 0; i < sources.length; i++) {
    const s = sources[i];
    const ids = parseNotifyChatIds(s.notify_chat_ids, s.chat_id);
    parsedByIdx[i] = ids;
    for (const id of ids) allTargetIds.add(id);
  }
  const userMap = new Map();
  if (allTargetIds.size > 0) {
    const idList = [...allTargetIds];
    for (let offset = 0; offset < idList.length; offset += 90) {
      const chunk = idList.slice(offset, offset + 90);
      const placeholders = chunk.map(() => '?').join(',');
      const { results: uRows } = await db
        .prepare(`SELECT chat_id, full_name, chat_title, username, chat_type FROM bot_users WHERE chat_id IN (${placeholders})`)
        .bind(...chunk)
        .all();
      for (const u of uRows || []) {
        userMap.set(String(u.chat_id), u);
      }
    }
  }
  return sources.map((s, idx) => {
    const ids = parsedByIdx[idx];
    const notify_targets = ids.map((id) => {
      const u = userMap.get(id);
      const isGrp = id.startsWith('-') || u?.chat_type === 'group' || u?.chat_type === 'supergroup' || u?.chat_type === 'channel';
      const displayName = isGrp
        ? (u?.chat_title || (u?.username ? `@${u.username}` : null))
        : (u?.full_name || u?.chat_title || (u?.username ? `@${u.username}` : null));
      return {
        chat_id: id,
        display_name: displayName,
        username: u?.username || null,
        chat_type: u?.chat_type || (id.startsWith('-') ? 'group' : 'private'),
      };
    });
    return { ...s, notify_targets };
  });
}

export async function getSourcesByChat(db, chatId) {
  const { results } = await db
    .prepare(`
      SELECT s.*,
             (SELECT COUNT(*) FROM transactions t WHERE t.source_id = s.id) AS tx_count,
             CASE WHEN s.chat_id LIKE '-%' OR u.chat_type IN ('group', 'supergroup', 'channel') THEN COALESCE(NULLIF(TRIM(u.chat_title), ''), NULLIF(TRIM(s.chat_title), ''), CASE WHEN u.username IS NOT NULL AND u.username != '' THEN '@' || u.username ELSE NULL END) ELSE COALESCE(NULLIF(TRIM(u.full_name), ''), NULLIF(TRIM(s.chat_title), ''), NULLIF(TRIM(u.chat_title), ''), CASE WHEN u.username IS NOT NULL AND u.username != '' THEN '@' || u.username ELSE NULL END) END AS resolved_chat_title,
             u.username AS resolved_username,
             COALESCE(NULLIF(TRIM(u.chat_type), ''), s.chat_type) AS resolved_chat_type
      FROM cake_sources s
      LEFT JOIN bot_users u ON u.chat_id = s.chat_id
      WHERE s.chat_id = ?
      ORDER BY COALESCE(s.job_no, s.id) ASC, s.id ASC
    `)
    .bind(String(chatId))
    .all();
  return await enrichSourcesWithNotifyTargets(db, results || []);
}

export async function getSourceById(db, sourceId, chatId) {
  return await db
    .prepare(`SELECT s.*, (SELECT COUNT(*) FROM transactions t WHERE t.source_id = s.id) AS tx_count FROM cake_sources s WHERE s.id = ? AND s.chat_id = ?`)
    .bind(Number(sourceId), String(chatId))
    .first();
}

export async function updateSourceSettings(db, sourceId, chatId, {
  aliasName,
  notifyType,
  minAmount,
  isActive,
  notifyEnabled,
  scanIntervalMinutes,
  sourceUrl,
  encodedId,
  webhookUrl,
  webhookHeaders,
  allowedInternalHosts = [],
}) {
  const fields = [];
  const params = [];

  if (aliasName !== undefined) {
    fields.push('alias_name = ?');
    params.push(aliasName);
  }
  if (notifyType !== undefined && ['all', 'income', 'expense'].includes(notifyType)) {
    fields.push('notify_type = ?');
    params.push(notifyType);
  }
  if (minAmount !== undefined) {
    fields.push('min_amount = ?');
    params.push(Math.max(0, Math.trunc(Number(minAmount) || 0)));
  }
  if (isActive !== undefined) {
    fields.push('is_active = ?');
    params.push(isActive ? 1 : 0);
    if (isActive) {
      fields.push('consecutive_errors = 0');
    }
  }
  if (sourceUrl !== undefined && encodedId !== undefined) {
    fields.push('source_url = ?', 'encoded_id = ?', 'consecutive_errors = 0', 'last_error = NULL', 'is_active = 1');
    params.push(String(sourceUrl), String(encodedId));
  }
  if (webhookUrl !== undefined) {
    fields.push('webhook_url = ?');
    params.push(normalizeWebhookUrl(webhookUrl, { allowedInternalHosts }));
  }
  if (webhookHeaders !== undefined) {
    fields.push('webhook_headers = ?');
    params.push(normalizeWebhookHeaders(webhookHeaders));
  }
  if (notifyEnabled !== undefined) {
    fields.push('notify_enabled = ?');
    params.push(notifyEnabled ? 1 : 0);
  }
  if (scanIntervalMinutes !== undefined) {
    fields.push('scan_interval_minutes = ?');
    params.push(clampScanInterval(scanIntervalMinutes, 5));
  }

  if (!fields.length) return null;

  fields.push('updated_at = unixepoch()');
  params.push(Number(sourceId), String(chatId));

  return await db
    .prepare(`UPDATE cake_sources SET ${fields.join(', ')} WHERE id = ? AND chat_id = ? RETURNING *;`)
    .bind(...params)
    .first();
}

export async function setAllSourcesActiveForChat(db, chatId, isActive) {
  return await db
    .prepare(`UPDATE cake_sources SET is_active = ?, updated_at = unixepoch() WHERE chat_id = ?`)
    .bind(isActive ? 1 : 0, String(chatId))
    .run();
}

export async function deleteCakeSource(db, sourceId, chatId) {
  return await db
    .prepare(`DELETE FROM cake_sources WHERE id = ? AND chat_id = ?`)
    .bind(Number(sourceId), String(chatId))
    .run();
}

export async function updateSourceScanState(db, sourceId, {
  ownerName = null,
  accountId = null,
  balance = null,
  totalIncome = null,
  totalExpense = null,
  lastError = null,
  clearInitialSync = true,
}) {
  const sql = `
    UPDATE cake_sources
    SET
      owner_name      = COALESCE(?, owner_name),
      account_id      = COALESCE(?, account_id),
      balance         = COALESCE(?, balance),
      total_income    = COALESCE(?, total_income),
      total_expense   = COALESCE(?, total_expense),
      is_initial_sync = CASE WHEN ? = 1 THEN 0 ELSE is_initial_sync END,
      last_scan_at       = unixepoch(),
      last_error         = ?,
      consecutive_errors = CASE WHEN ? IS NULL THEN 0 ELSE consecutive_errors END,
      updated_at         = unixepoch()
    WHERE id = ?;
  `;

  return await db
    .prepare(sql)
    .bind(
      ownerName,
      accountId,
      balance !== null && balance !== undefined ? Math.trunc(Number(balance)) : null,
      totalIncome !== null && totalIncome !== undefined ? Math.trunc(Number(totalIncome)) : null,
      totalExpense !== null && totalExpense !== undefined ? Math.trunc(Number(totalExpense)) : null,
      clearInitialSync ? 1 : 0,
      lastError,
      lastError,
      Number(sourceId)
    )
    .run();
}

export async function recordSourceScanError(db, sourceId, errorMessage, maxFailures = 3) {
  const errStr = errorMessage ? String(errorMessage).slice(0, 500) : 'Lỗi không xác định';
  return await db
    .prepare(`
      UPDATE cake_sources
      SET
        last_scan_at       = unixepoch(),
        last_error         = ?,
        consecutive_errors = COALESCE(consecutive_errors, 0) + 1,
        is_active          = CASE WHEN COALESCE(consecutive_errors, 0) + 1 >= ? THEN 0 ELSE is_active END,
        updated_at         = unixepoch()
      WHERE id = ?
      RETURNING *;
    `)
    .bind(errStr, Number(maxFailures), Number(sourceId))
    .first();
}

export async function loadRecentTxHashes(db, sourceId, limit = 200) {
  const { results } = await db
    .prepare(`
      SELECT tx_hash FROM transactions
      WHERE source_id = ?
      ORDER BY tx_timestamp DESC, id DESC
      LIMIT ?
    `)
    .bind(Number(sourceId), limit)
    .all();

  return new Set((results || []).map((r) => r.tx_hash));
}

export async function insertTransactionsBatch(db, sourceId, chatId, transactions, markNotified = false) {
  if (!transactions || !transactions.length) return [];

  const stmt = db.prepare(`
    INSERT OR IGNORE INTO transactions (
      source_id, chat_id, tx_hash, title, description, detail,
      amount, tx_type, tx_time_str, tx_timestamp, is_refund, notified, note
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const inserted = [];
  for (let i = 0; i < transactions.length; i += D1_BATCH_CHUNK_SIZE) {
    const chunk = transactions.slice(i, i + D1_BATCH_CHUNK_SIZE);
    const stmts = chunk.map((tx) =>
      stmt.bind(
        Number(sourceId),
        String(chatId),
        tx.txHash,
        tx.title || 'Giao dịch',
        tx.description || null,
        tx.detail || null,
        Math.trunc(Number(tx.amount)),
        tx.txType,
        tx.txTimeStr,
        Math.trunc(Number(tx.txTimestamp)),
        tx.isRefund ? 1 : 0,
        markNotified ? 1 : 0,
        tx.note || null
      )
    );
    const results = await db.batch(stmts);
    results.forEach((res, idx) => {
      if (res?.meta?.changes > 0) {
        const rowId = Number(res?.meta?.last_row_id || 0);
        inserted.push(rowId > 0 ? { ...chunk[idx], id: rowId } : chunk[idx]);
      }
    });
  }

  return inserted;
}

export async function markTransactionsNotifiedByHashes(db, sourceId, txHashes) {
  if (!txHashes || !txHashes.length) return;
  const CHUNK_SIZE = 90;
  const sid = Number(sourceId);
  for (let i = 0; i < txHashes.length; i += CHUNK_SIZE) {
    const chunk = txHashes.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    await db
      .prepare(`UPDATE transactions SET notified = 1 WHERE source_id = ? AND tx_hash IN (${placeholders})`)
      .bind(sid, ...chunk)
      .run();
  }
}

export const DEFAULT_MAX_CONSECUTIVE_SCAN_ERRORS = 3;
export const DEFAULT_LOG_RETENTION_DAYS = 7;

export const VALID_LOG_LEVELS = new Set(['all', 'changes_and_errors', 'error', 'off']);
export const VALID_LOG_TYPES = new Set(['scan', 'webhook', 'job']);

export function normalizeLogType(logType) {
  const t = String(logType || '').trim().toLowerCase();
  return VALID_LOG_TYPES.has(t) ? t : 'scan';
}

export function clampScanPolicy({ maxConsecutiveErrors, logRetentionDays, logLevel } = {}) {
  const rawErr = Number(maxConsecutiveErrors);
  const maxErrors = Number.isFinite(rawErr) && rawErr >= 1
    ? Math.min(50, Math.max(1, Math.trunc(rawErr)))
    : DEFAULT_MAX_CONSECUTIVE_SCAN_ERRORS;
  const rawDays = Number(logRetentionDays);
  const retentionDays = Number.isFinite(rawDays) && rawDays >= 1
    ? Math.min(365, Math.max(1, Math.trunc(rawDays)))
    : DEFAULT_LOG_RETENTION_DAYS;
  const rawLevel = String(logLevel || '').trim().toLowerCase();
  const normalizedLevel = VALID_LOG_LEVELS.has(rawLevel) ? rawLevel : 'all';
  return { maxConsecutiveErrors: maxErrors, logRetentionDays: retentionDays, logLevel: normalizedLevel };
}

export function shouldWriteScanLog(logLevel, { status = 'success', newTxCount = 0, logType = 'scan', errorMessage = '' } = {}) {
  const level = VALID_LOG_LEVELS.has(String(logLevel || '').toLowerCase())
    ? String(logLevel).toLowerCase()
    : 'all';
  const normalizedType = normalizeLogType(logType);
  if (level === 'off') return false;
  if (level === 'error') return status === 'error';
  if (level === 'changes_and_errors') {
    if (status === 'error') return true;
    if (Number(newTxCount || 0) > 0) return true;
    if (normalizedType === 'webhook' && String(errorMessage || '').startsWith('[Test')) return true;
    return false;
  }
  return true;
}

export async function getScanPolicy(db) {
  if (!db) return clampScanPolicy();
  const [rawErr, rawDays, rawLevel] = await Promise.all([
    getSetting(db, 'max_consecutive_scan_errors'),
    getSetting(db, 'log_retention_days'),
    getSetting(db, 'log_level'),
  ]);
  return clampScanPolicy({
    maxConsecutiveErrors: rawErr ? Number(rawErr) : DEFAULT_MAX_CONSECUTIVE_SCAN_ERRORS,
    logRetentionDays: rawDays ? Number(rawDays) : DEFAULT_LOG_RETENTION_DAYS,
    logLevel: rawLevel || 'all',
  });
}

export async function setScanPolicy(db, { maxConsecutiveErrors, logRetentionDays, logLevel } = {}) {
  const clamped = clampScanPolicy({ maxConsecutiveErrors, logRetentionDays, logLevel });
  await setSetting(db, 'max_consecutive_scan_errors', String(clamped.maxConsecutiveErrors));
  await setSetting(db, 'log_retention_days', String(clamped.logRetentionDays));
  await setSetting(db, 'log_level', clamped.logLevel);
  return clamped;
}

export async function insertScanLog(db, {
  sourceId,
  status = 'success',
  newTxCount = 0,
  durationMs = null,
  errorMessage = null,
  logType = 'scan',
}) {
  const normalizedType = normalizeLogType(logType);
  const normalizedStatus = status === 'error' ? 'error' : 'success';
  const normalizedCount = Math.max(0, Math.trunc(Number(newTxCount || 0)));
  const normalizedDur = durationMs != null ? Math.max(0, Math.trunc(Number(durationMs))) : null;
  const rawLevel = await getSetting(db, 'log_level').catch(() => 'all');
  if (!shouldWriteScanLog(rawLevel, {
    status: normalizedStatus,
    newTxCount: normalizedCount,
    logType: normalizedType,
    errorMessage,
  })) {
    return { skipped: true, logLevel: rawLevel || 'all' };
  }
  const errCode = classifyLogError({
    log_type: normalizedType,
    status: normalizedStatus,
    error_message: errorMessage,
  }).code;
  return await db
    .prepare(`
      INSERT INTO scan_logs (source_id, log_type, status, new_tx_count, duration_ms, error_message, error_code)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .bind(Number(sourceId), normalizedType, normalizedStatus, normalizedCount, normalizedDur, errorMessage, errCode)
    .run();
}

function normalizeJobLogItems(rawItems, maxItems = 150) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) return { items: [], truncated: 0 };
  const cleaned = [];
  for (const it of rawItems) {
    if (!it || typeof it !== 'object') continue;
    const rawSt = String(it.status || 'ok').toLowerCase();
    const st = rawSt === 'err' || rawSt === 'error' || rawSt === 'fail'
      ? 'error'
      : (rawSt === 'skip' || rawSt === 'skipped' ? 'skip' : 'ok');
    const label = String(it.label || it.id || '').trim().slice(0, 100);
    const detail = String(it.detail || it.reason || it.message || '').trim().slice(0, 180);
    if (!label && !detail) continue;
    cleaned.push({ label: label || 'Mục', status: st, detail });
  }
  if (cleaned.length <= maxItems) return { items: cleaned, truncated: 0 };
  // Ưu tiên giữ toàn bộ item lỗi & bỏ qua trước khi cắt bớt item thành công
  const priority = cleaned.filter((x) => x.status !== 'ok');
  const oks = cleaned.filter((x) => x.status === 'ok');
  const kept = [...priority.slice(0, maxItems)];
  if (kept.length < maxItems) {
    kept.push(...oks.slice(0, maxItems - kept.length));
  }
  return { items: kept, truncated: Math.max(0, cleaned.length - kept.length) };
}

export async function insertJobLog(db, {
  sourceId = null,
  title = 'Tác vụ nền',
  status = 'done',
  okCount = 0,
  skipCount = 0,
  failCount = 0,
  durationMs = null,
  detail = '',
  items = [],
} = {}) {
  if (!db) return null;
  let targetSourceId = Number(sourceId);
  if (!Number.isInteger(targetSourceId) || targetSourceId <= 0) {
    const firstSrc = await db.prepare(`SELECT id FROM cake_sources ORDER BY id ASC LIMIT 1`).first().catch(() => null);
    targetSourceId = Number(firstSrc?.id || 0);
  }
  if (!Number.isInteger(targetSourceId) || targetSourceId <= 0) {
    return { skipped: true, reason: 'no_source' };
  }

  const safeOk = Math.max(0, Math.trunc(Number(okCount || 0)));
  const safeSkip = Math.max(0, Math.trunc(Number(skipCount || 0)));
  const safeFail = Math.max(0, Math.trunc(Number(failCount || 0)));
  const normalizedJobStatus = String(status || 'done').toLowerCase();
  const hasError = normalizedJobStatus === 'error' || safeFail > 0;
  const logStatus = hasError ? 'error' : 'success';
  const stateLabel = normalizedJobStatus === 'stopped'
    ? 'Đã dừng'
    : (normalizedJobStatus === 'error' ? 'Lỗi' : (hasError ? 'Có lỗi' : 'Hoàn tất'));
  const cleanTitle = String(title || 'Tác vụ').trim().slice(0, 120);
  const cleanDetail = String(detail || '').trim().slice(0, 220);
  const summaryMsg = `[Job · ${stateLabel}] ${cleanTitle}${cleanDetail ? ` — ${cleanDetail}` : ''}`.slice(0, 400);

  const { items: normalizedItems, truncated } = normalizeJobLogItems(items, 150);
  const storedPayload = (normalizedItems.length > 0 || safeSkip > 0)
    ? JSON.stringify({
        v: 1,
        summary: summaryMsg,
        ok: safeOk,
        skip: safeSkip,
        fail: safeFail,
        total: safeOk + safeSkip + safeFail,
        items: normalizedItems,
        ...(truncated > 0 ? { truncated } : {}),
      })
    : summaryMsg;

  return await insertScanLog(db, {
    sourceId: targetSourceId,
    logType: 'job',
    status: logStatus,
    newTxCount: safeOk,
    durationMs,
    errorMessage: storedPayload,
  });
}

export function sanitizeWebhookUrlForLog(rawUrl) {
  if (!rawUrl) return '';
  try {
    const u = new URL(String(rawUrl));
    return `${u.origin}${u.pathname}`;
  } catch {
    return String(rawUrl).split('?')[0].slice(0, 120);
  }
}

export async function insertWebhookLog(db, {
  sourceId,
  ok = false,
  statusCode = null,
  durationMs = null,
  eventType = '',
  trigger = 'auto',
  url = '',
  responsePreview = '',
  errorMessage = '',
  txCount = 0,
}) {
  if (!db || !sourceId) return null;
  const triggerLabel = trigger === 'test' ? 'Test' : trigger === 'resend' ? 'Gửi lại' : 'Tự động';
  const evPart = eventType ? ` · ${eventType}` : '';
  const safeUrl = sanitizeWebhookUrlForLog(url);
  const previewClean = String(responsePreview || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const parts = [`[${triggerLabel}${evPart}]`];
  if (statusCode != null) {
    parts.push(`HTTP ${statusCode}`);
  } else if (errorMessage) {
    parts.push(`Lỗi: ${String(errorMessage).trim().slice(0, 140)}`);
  } else {
    parts.push(ok ? 'OK' : 'Lỗi');
  }
  if (safeUrl) parts.push(`→ ${safeUrl}`);
  if (!ok && previewClean) parts.push(`(${previewClean})`);
  const detail = parts.join(' ').slice(0, 400);

  return await insertScanLog(db, {
    sourceId,
    logType: 'webhook',
    status: ok ? 'success' : 'error',
    newTxCount: Number(txCount || 0),
    durationMs: durationMs != null ? Math.max(0, Math.trunc(Number(durationMs))) : null,
    errorMessage: detail,
  });
}

export function classifyLogError(item) {
  const msg = String(item?.error_message || '');
  const status = String(item?.status || 'success');
  const logType = String(item?.log_type || 'scan');
  const isPartial = msg.startsWith('[Partial]');
  if (status !== 'error' && !isPartial) {
    return { code: 'NONE', label: 'OK', group: 'ok' };
  }
  if (isPartial) {
    return { code: 'PARTIAL', label: 'PARTIAL', group: 'partial' };
  }
  const httpMatch = msg.match(/\bHTTP\s*(\d{3})\b/i) || msg.match(/\b(4\d{2}|5\d{2})\b/);
  if (httpMatch) {
    const num = Number(httpMatch[1]);
    if (num === 429) return { code: 'HTTP_429', label: 'HTTP 429', group: 'http_429' };
    if (num === 404) return { code: 'HTTP_404', label: 'HTTP 404', group: 'http_4xx' };
    if (num === 401 || num === 403) return { code: 'HTTP_401_403', label: `HTTP ${num}`, group: 'http_4xx' };
    if (num >= 500 && num < 600) return { code: 'HTTP_5XX', label: `HTTP ${num}`, group: 'http_5xx' };
    if (num >= 400 && num < 500) return { code: 'HTTP_4XX', label: `HTTP ${num}`, group: 'http_4xx' };
  }
  const lower = msg.toLowerCase();
  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('quá thời gian') || lower.includes('abort')) {
    return { code: 'TIMEOUT', label: 'TIMEOUT', group: 'timeout' };
  }
  if (lower.includes('ssrf') || lower.includes('redirect') || lower.includes('chặn') || lower.includes('bị từ chối')) {
    return { code: 'SSRF_BLOCKED', label: 'BLOCKED', group: 'blocked' };
  }
  if (lower.includes('parse') || lower.includes('json') || lower.includes('html') || lower.includes('phân tích') || lower.includes('initial-statement-data')) {
    return { code: 'PARSE_ERROR', label: 'PARSE', group: 'parse' };
  }
  if (lower.includes('network') || lower.includes('fetch') || lower.includes('kết nối') || lower.includes('econn') || lower.includes('dns')) {
    return { code: 'NETWORK_ERROR', label: 'NETWORK', group: 'network' };
  }
  if (logType === 'job') {
    return { code: 'JOB_ERROR', label: 'JOB_ERR', group: 'job' };
  }
  return { code: 'OTHER_ERROR', label: 'ERR', group: 'other' };
}

const LOG_SORT_MAP = {
  newest: 'l.scanned_at DESC, l.id DESC',
  oldest: 'l.scanned_at ASC, l.id ASC',
  type_asc: "COALESCE(l.log_type, 'scan') ASC, l.scanned_at DESC, l.id DESC",
  type_desc: "COALESCE(l.log_type, 'scan') DESC, l.scanned_at DESC, l.id DESC",
  fund_asc: "COALESCE(NULLIF(TRIM(s.alias_name), ''), 'Quỹ #' || COALESCE(l.source_id, 0)) ASC, l.scanned_at DESC",
  fund_desc: "COALESCE(NULLIF(TRIM(s.alias_name), ''), 'Quỹ #' || COALESCE(l.source_id, 0)) DESC, l.scanned_at DESC",
  status_asc: 'l.status ASC, l.scanned_at DESC, l.id DESC',
  status_desc: 'l.status DESC, l.scanned_at DESC, l.id DESC',
  tx_desc: 'l.new_tx_count DESC, l.scanned_at DESC, l.id DESC',
  tx_asc: 'l.new_tx_count ASC, l.scanned_at DESC, l.id DESC',
  duration_desc: 'COALESCE(l.duration_ms, -1) DESC, l.scanned_at DESC, l.id DESC',
  duration_asc: 'COALESCE(l.duration_ms, 999999999) ASC, l.scanned_at DESC, l.id DESC',
};

const ERROR_CODE_META = {
  NONE: { code: 'NONE', label: 'OK', group: 'ok' },
  PARTIAL: { code: 'PARTIAL', label: 'PARTIAL', group: 'partial' },
  HTTP_429: { code: 'HTTP_429', label: 'HTTP 429', group: 'http_429' },
  HTTP_404: { code: 'HTTP_404', label: 'HTTP 404', group: 'http_4xx' },
  HTTP_401_403: { code: 'HTTP_401_403', label: 'HTTP 401/403', group: 'http_4xx' },
  HTTP_5XX: { code: 'HTTP_5XX', label: 'HTTP 5xx', group: 'http_5xx' },
  HTTP_4XX: { code: 'HTTP_4XX', label: 'HTTP 4xx', group: 'http_4xx' },
  TIMEOUT: { code: 'TIMEOUT', label: 'TIMEOUT', group: 'timeout' },
  SSRF_BLOCKED: { code: 'SSRF_BLOCKED', label: 'BLOCKED', group: 'blocked' },
  PARSE_ERROR: { code: 'PARSE_ERROR', label: 'PARSE', group: 'parse' },
  NETWORK_ERROR: { code: 'NETWORK_ERROR', label: 'NETWORK', group: 'network' },
  JOB_ERROR: { code: 'JOB_ERROR', label: 'JOB_ERR', group: 'job' },
  OTHER_ERROR: { code: 'OTHER_ERROR', label: 'ERR', group: 'other' },
};

export async function listScanLogs(db, { sourceId = null, status = null, logType = null, errorCode = null, q = '', itemStatus = '', sort = 'newest', limit = 80, offset = 0 } = {}) {
  const where = [];
  const params = [];
  const sid = Number(sourceId);
  if (Number.isInteger(sid) && sid > 0) {
    where.push('l.source_id = ?');
    params.push(sid);
  }
  if (status === 'error' || status === 'success') {
    where.push('l.status = ?');
    params.push(status);
  }
  if (VALID_LOG_TYPES.has(logType)) {
    where.push(`COALESCE(l.log_type, 'scan') = ?`);
    params.push(logType);
  }
  const cleanErrCode = String(errorCode || '').trim().toUpperCase();
  if (cleanErrCode && cleanErrCode !== 'ALL') {
    if (cleanErrCode === 'PARTIAL') {
      where.push(`(l.error_code = 'PARTIAL' OR (l.error_code IS NULL AND COALESCE(l.error_message, '') LIKE '[Partial]%'))`);
    } else if (cleanErrCode === 'HTTP_429') {
      where.push(`(l.error_code = 'HTTP_429' OR (l.error_code IS NULL AND l.status = 'error' AND LOWER(COALESCE(l.error_message, '')) LIKE '%429%'))`);
    } else if (cleanErrCode === 'HTTP_404') {
      where.push(`(l.error_code = 'HTTP_404' OR (l.error_code IS NULL AND l.status = 'error' AND LOWER(COALESCE(l.error_message, '')) LIKE '%404%'))`);
    } else if (cleanErrCode === 'HTTP_401_403') {
      where.push(`(l.error_code = 'HTTP_401_403' OR (l.error_code IS NULL AND l.status = 'error' AND (LOWER(COALESCE(l.error_message, '')) LIKE '%401%' OR LOWER(COALESCE(l.error_message, '')) LIKE '%403%')))`);
    } else if (cleanErrCode === 'HTTP_5XX') {
      where.push(`(l.error_code = 'HTTP_5XX' OR (l.error_code IS NULL AND l.status = 'error' AND (LOWER(COALESCE(l.error_message, '')) LIKE '%http 5%' OR LOWER(COALESCE(l.error_message, '')) LIKE '%500%' OR LOWER(COALESCE(l.error_message, '')) LIKE '%502%' OR LOWER(COALESCE(l.error_message, '')) LIKE '%503%' OR LOWER(COALESCE(l.error_message, '')) LIKE '%504%')))`);
    } else if (cleanErrCode === 'TIMEOUT') {
      where.push(`(l.error_code = 'TIMEOUT' OR (l.error_code IS NULL AND l.status = 'error' AND (LOWER(COALESCE(l.error_message, '')) LIKE '%timeout%' OR LOWER(COALESCE(l.error_message, '')) LIKE '%timed out%' OR LOWER(COALESCE(l.error_message, '')) LIKE '%quá thời gian%' OR LOWER(COALESCE(l.error_message, '')) LIKE '%abort%')))`);
    } else if (cleanErrCode === 'SSRF_BLOCKED') {
      where.push(`(l.error_code = 'SSRF_BLOCKED' OR (l.error_code IS NULL AND l.status = 'error' AND (LOWER(COALESCE(l.error_message, '')) LIKE '%ssrf%' OR LOWER(COALESCE(l.error_message, '')) LIKE '%redirect%' OR LOWER(COALESCE(l.error_message, '')) LIKE '%chặn%')))`);
    } else if (cleanErrCode === 'PARSE_ERROR') {
      where.push(`(l.error_code = 'PARSE_ERROR' OR (l.error_code IS NULL AND l.status = 'error' AND (LOWER(COALESCE(l.error_message, '')) LIKE '%parse%' OR LOWER(COALESCE(l.error_message, '')) LIKE '%json%' OR LOWER(COALESCE(l.error_message, '')) LIKE '%phân tích%')))`);
    } else if (cleanErrCode === 'NETWORK_ERROR') {
      where.push(`(l.error_code = 'NETWORK_ERROR' OR (l.error_code IS NULL AND l.status = 'error' AND (LOWER(COALESCE(l.error_message, '')) LIKE '%network%' OR LOWER(COALESCE(l.error_message, '')) LIKE '%fetch%' OR LOWER(COALESCE(l.error_message, '')) LIKE '%kết nối%')))`);
    } else if (cleanErrCode === 'JOB_ERROR') {
      where.push(`(l.error_code = 'JOB_ERROR' OR (l.error_code IS NULL AND l.status = 'error' AND COALESCE(l.log_type, 'scan') = 'job'))`);
    } else if (ERROR_CODE_META[cleanErrCode]) {
      where.push(`l.error_code = ?`);
      params.push(cleanErrCode);
    }
  }
  const cleanItemStatus = String(itemStatus || '').trim().toLowerCase();
  if (cleanItemStatus === 'ok' || cleanItemStatus === 'skip' || cleanItemStatus === 'error') {
    where.push(`COALESCE(l.error_message, '') LIKE ?`);
    params.push(`%"status":"${cleanItemStatus}"%`);
  }
  const cleanQ = String(q || '').trim().toLowerCase();
  if (cleanQ) {
    const escaped = cleanQ.replace(/[\\%_]/g, (ch) => `\\${ch}`);
    const likePattern = `%${escaped}%`;
    where.push(`(LOWER(COALESCE(l.error_message, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(s.alias_name, '')) LIKE ? ESCAPE '\\')`);
    params.push(likePattern, likePattern);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const orderBySql = LOG_SORT_MAP[String(sort || 'newest')] || LOG_SORT_MAP.newest;
  const safeLimit = Math.min(200, Math.max(1, Math.trunc(Number(limit) || 80)));
  const safeOffset = Math.max(0, Math.trunc(Number(offset) || 0));

  // Keep the main list query prepared first (contract relied upon by tests inspecting capturedSqls[0])
  const listPromise = db
    .prepare(`
      SELECT
        l.id, l.source_id, COALESCE(l.log_type, 'scan') AS log_type,
        l.status, l.new_tx_count, l.duration_ms, l.error_message, l.error_code, l.scanned_at,
        s.alias_name, s.job_no
      FROM scan_logs l
      LEFT JOIN cake_sources s ON s.id = l.source_id
      ${whereSql}
      ORDER BY ${orderBySql}
      LIMIT ? OFFSET ?
    `)
    .bind(...params, safeLimit, safeOffset)
    .all();

  const statsPromise = db
    .prepare(`
      SELECT
        COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0) AS errors,
        COALESCE(SUM(CASE WHEN COALESCE(log_type, 'scan') = 'scan' THEN 1 ELSE 0 END), 0) AS scans,
        COALESCE(SUM(CASE WHEN COALESCE(log_type, 'scan') = 'webhook' THEN 1 ELSE 0 END), 0) AS webhooks,
        COALESCE(SUM(CASE WHEN COALESCE(log_type, 'scan') = 'job' THEN 1 ELSE 0 END), 0) AS jobs,
        COALESCE(SUM(CASE WHEN error_code = 'PARTIAL' OR (error_code IS NULL AND COALESCE(error_message, '') LIKE '[Partial]%') THEN 1 ELSE 0 END), 0) AS partials,
        COALESCE(SUM(CASE WHEN error_code = 'HTTP_429' OR (error_code IS NULL AND status = 'error' AND LOWER(COALESCE(error_message, '')) LIKE '%429%') THEN 1 ELSE 0 END), 0) AS err_429,
        COALESCE(SUM(CASE WHEN error_code = 'HTTP_5XX' OR (error_code IS NULL AND status = 'error' AND (LOWER(COALESCE(error_message, '')) LIKE '%http 5%' OR LOWER(COALESCE(error_message, '')) LIKE '%500%' OR LOWER(COALESCE(error_message, '')) LIKE '%502%' OR LOWER(COALESCE(error_message, '')) LIKE '%503%' OR LOWER(COALESCE(error_message, '')) LIKE '%504%')) THEN 1 ELSE 0 END), 0) AS err_5xx,
        COALESCE(SUM(CASE WHEN error_code = 'TIMEOUT' OR (error_code IS NULL AND status = 'error' AND (LOWER(COALESCE(error_message, '')) LIKE '%timeout%' OR LOWER(COALESCE(error_message, '')) LIKE '%timed out%' OR LOWER(COALESCE(error_message, '')) LIKE '%quá thời gian%')) THEN 1 ELSE 0 END), 0) AS err_timeout,
        MIN(scanned_at) AS oldest_at
      FROM scan_logs
    `)
    .first();

  const errPromise = Promise.resolve()
    .then(() =>
      db
        .prepare(`
          SELECT COALESCE(log_type, 'scan') AS log_type, status, error_message, error_code
          FROM scan_logs
          WHERE status = 'error' OR error_code = 'PARTIAL' OR COALESCE(error_message, '') LIKE '[Partial]%'
          LIMIT 500
        `)
        .all()
    )
    .catch(() => null);

  const [listRes, statsRow, errRes] = await Promise.all([listPromise, statsPromise, errPromise]);
  const rawItems = listRes?.results || [];

  const items = rawItems.map((row) => {
    const storedMeta = row.error_code && ERROR_CODE_META[row.error_code] ? ERROR_CODE_META[row.error_code] : null;
    const errMeta = storedMeta || classifyLogError(row);
    return {
      ...row,
      error_code: errMeta.code,
      error_label: errMeta.label,
      error_group: errMeta.group,
    };
  });

  const codeMap = new Map();
  if (errRes && Array.isArray(errRes.results)) {
    for (const r of errRes.results) {
      const storedMeta = r.error_code && ERROR_CODE_META[r.error_code] ? ERROR_CODE_META[r.error_code] : null;
      const meta = storedMeta || classifyLogError(r);
      if (!meta?.code || meta.code === 'NONE') continue;
      const prev = codeMap.get(meta.code);
      if (prev) prev.count += 1;
      else codeMap.set(meta.code, { code: meta.code, label: meta.label, count: 1 });
    }
  } else {
    for (const it of items) {
      if (!it.error_code || it.error_code === 'NONE') continue;
      const prev = codeMap.get(it.error_code);
      if (prev) prev.count += 1;
      else codeMap.set(it.error_code, { code: it.error_code, label: it.error_label || it.error_code, count: 1 });
    }
  }
  const errorCodes = [...codeMap.values()].sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));

  return {
    items,
    stats: {
      total: Number(statsRow?.total || 0),
      errors: Number(statsRow?.errors || 0),
      scans: Number(statsRow?.scans || 0),
      webhooks: Number(statsRow?.webhooks || 0),
      jobs: Number(statsRow?.jobs || 0),
      partials: Number(statsRow?.partials || 0),
      err_429: Number(statsRow?.err_429 || 0),
      err_5xx: Number(statsRow?.err_5xx || 0),
      err_timeout: Number(statsRow?.err_timeout || 0),
      error_codes: errorCodes,
      oldest_at: statsRow?.oldest_at ? Number(statsRow.oldest_at) : null,
    },
  };
}

export async function pruneOldScanLogs(db, retentionDays = DEFAULT_LOG_RETENTION_DAYS) {
  const days = Math.min(365, Math.max(1, Math.trunc(Number(retentionDays) || DEFAULT_LOG_RETENTION_DAYS)));
  const cutoff = Math.floor(Date.now() / 1000) - days * 86400;
  const res = await db
    .prepare(`DELETE FROM scan_logs WHERE scanned_at < ?`)
    .bind(cutoff)
    .run();
  return Number(res?.meta?.changes || 0);
}

export async function clearScanLogs(db, { mode = 'all' } = {}) {
  if (mode === 'errors') {
    const res = await db.prepare(`DELETE FROM scan_logs WHERE status = 'error'`).run();
    return Number(res?.meta?.changes || 0);
  }
  const res = await db.prepare(`DELETE FROM scan_logs`).run();
  return Number(res?.meta?.changes || 0);
}

export async function maybeAutoPruneScanLogs(db) {
  if (!db) return 0;
  const nowSec = Math.floor(Date.now() / 1000);
  const lastPrune = Number((await getSetting(db, 'last_log_prune_at')) || 0);
  if (nowSec - lastPrune < 3600) return 0;
  const policy = await getScanPolicy(db);
  const deleted = await pruneOldScanLogs(db, policy.logRetentionDays);
  await setSetting(db, 'last_log_prune_at', String(nowSec));
  return deleted;
}

export async function getPeriodReportStats(db, chatId, startTs, sourceId = null) {
  const sid = Number(sourceId);
  if (Number.isInteger(sid) && sid > 0) {
    return await db
      .prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN tx_type = 'income' THEN amount ELSE 0 END), 0) AS total_income,
          COALESCE(SUM(CASE WHEN tx_type = 'expense' THEN ABS(amount) ELSE 0 END), 0) AS total_expense,
          COALESCE(SUM(CASE WHEN tx_type = 'income' THEN 1 ELSE 0 END), 0) AS income_count,
          COALESCE(SUM(CASE WHEN tx_type = 'expense' THEN 1 ELSE 0 END), 0) AS expense_count,
          COUNT(*) AS tx_count
        FROM transactions
        WHERE chat_id = ? AND tx_timestamp >= ? AND source_id = ?
      `)
      .bind(String(chatId), Number(startTs), sid)
      .first();
  }
  return await db
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN tx_type = 'income' THEN amount ELSE 0 END), 0) AS total_income,
        COALESCE(SUM(CASE WHEN tx_type = 'expense' THEN ABS(amount) ELSE 0 END), 0) AS total_expense,
        COALESCE(SUM(CASE WHEN tx_type = 'income' THEN 1 ELSE 0 END), 0) AS income_count,
        COALESCE(SUM(CASE WHEN tx_type = 'expense' THEN 1 ELSE 0 END), 0) AS expense_count,
        COUNT(*) AS tx_count
      FROM transactions
      WHERE chat_id = ? AND tx_timestamp >= ?
    `)
    .bind(String(chatId), Number(startTs))
    .first();
}

export async function getDailySeriesForChat(db, chatId, startTs, sourceId = null) {
  const sid = Number(sourceId);
  if (Number.isInteger(sid) && sid > 0) {
    const { results } = await db
      .prepare(`
        SELECT
          strftime('%Y-%m-%d', tx_timestamp, 'unixepoch', '+7 hours') AS date,
          COALESCE(SUM(CASE WHEN tx_type = 'income' THEN amount ELSE 0 END), 0) AS income,
          COALESCE(SUM(CASE WHEN tx_type = 'expense' THEN ABS(amount) ELSE 0 END), 0) AS expense
        FROM transactions
        WHERE chat_id = ? AND tx_timestamp >= ? AND source_id = ?
        GROUP BY date
        ORDER BY date ASC
      `)
      .bind(String(chatId), Number(startTs), sid)
      .all();
    return results || [];
  }
  const { results } = await db
    .prepare(`
      SELECT
        strftime('%Y-%m-%d', tx_timestamp, 'unixepoch', '+7 hours') AS date,
        COALESCE(SUM(CASE WHEN tx_type = 'income' THEN amount ELSE 0 END), 0) AS income,
        COALESCE(SUM(CASE WHEN tx_type = 'expense' THEN ABS(amount) ELSE 0 END), 0) AS expense
      FROM transactions
      WHERE chat_id = ? AND tx_timestamp >= ?
      GROUP BY date
      ORDER BY date ASC
    `)
    .bind(String(chatId), Number(startTs))
    .all();
  return results || [];
}

export async function searchTransactionsForChat(db, chatId, keyword, limit = 10) {
  const escaped = String(keyword || '').trim().toLowerCase().replace(/[\\%_]/g, '\\$&');
  const pattern = `%${escaped}%`;
  const safeLimit = Math.min(100, Math.max(1, Math.trunc(Number(limit) || 10)));
  const { results } = await db
    .prepare(`
      SELECT t.*, s.alias_name AS source_name
      FROM transactions t
      LEFT JOIN cake_sources s ON s.id = t.source_id
      WHERE t.chat_id = ?
        AND (LOWER(COALESCE(t.description, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(t.detail, '')) LIKE ? ESCAPE '\\')
      ORDER BY t.tx_timestamp DESC, t.id DESC
      LIMIT ?
    `)
    .bind(String(chatId), pattern, pattern, safeLimit)
    .all();
  return results || [];
}

export async function getTransactionsForExport(db, chatId, startTs = 0, sourceId = null, limit = 10000) {
  const sid = sourceId && Number(sourceId) > 0 ? Number(sourceId) : null;
  const maxRows = Math.max(1, Math.min(25000, Number(limit) || 10000));
  const sql = `
    SELECT t.id, t.tx_time_str, t.source_id, s.alias_name AS source_name,
           t.tx_type, t.amount, t.description, t.detail, t.note
    FROM transactions t
    LEFT JOIN cake_sources s ON s.id = t.source_id
    WHERE t.chat_id = ? AND t.tx_timestamp >= ?${sid ? ' AND t.source_id = ?' : ''}
    ORDER BY t.tx_timestamp DESC, t.id DESC
    LIMIT ?
  `;
  const stmt = db.prepare(sql);
  const { results } = sid
    ? await stmt.bind(String(chatId), Number(startTs), sid, maxRows).all()
    : await stmt.bind(String(chatId), Number(startTs), maxRows).all();
  return results || [];
}

export async function updateSourceBackfillState(db, sourceId, { backfillCursor, backfillDone }) {
  return await db
    .prepare(`
      UPDATE cake_sources
      SET backfill_cursor = ?,
          backfill_done = ?,
          updated_at = unixepoch()
      WHERE id = ?
    `)
    .bind(backfillCursor ?? null, backfillDone ? 1 : 0, Number(sourceId))
    .run();
}

export async function updateSourceWebhookStatus(db, sourceId, statusText) {
  if (!db || !sourceId) return;
  await db
    .prepare(`UPDATE cake_sources SET last_webhook_status = ? WHERE id = ?`)
    .bind(statusText ? String(statusText).slice(0, 200) : null, Number(sourceId))
    .run();
}

export async function deleteSetting(db, key) {
  const k = String(key);
  await db.prepare(`DELETE FROM app_settings WHERE key = ?`).bind(k).run();
  if (HOT_SETTING_KEYS.has(k)) {
    clearHotSettingsCache(k, db);
  }
}

export async function getSetting(db, key) {
  const k = String(key || '');
  const cache = HOT_SETTING_KEYS.has(k) ? getHotCacheForDb(db) : null;
  if (cache) {
    const cached = cache.get(k);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
  }
  const stmt = db.prepare(`SELECT value FROM app_settings WHERE key = ?`);
  const row = typeof stmt?.bind === 'function'
    ? await stmt.bind(k).first()
    : await stmt?.first?.();
  const val = row ? row.value : null;
  if (cache) {
    cache.set(k, { value: val, expiresAt: Date.now() + HOT_SETTING_TTL_MS });
  }
  return val;
}

export async function setSetting(db, key, value) {
  const k = String(key || '');
  if (HOT_SETTING_KEYS.has(k)) clearHotSettingsCache(k, db);
  return await db
    .prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, unixepoch()) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = unixepoch()`)
    .bind(k, String(value))
    .run();
}

export async function getAllSources(db) {
  const { results } = await db
    .prepare(`
      SELECT s.*,
             (SELECT COUNT(*) FROM transactions t WHERE t.source_id = s.id) AS tx_count,
             CASE WHEN s.chat_id LIKE '-%' OR u.chat_type IN ('group', 'supergroup', 'channel') THEN COALESCE(NULLIF(TRIM(u.chat_title), ''), NULLIF(TRIM(s.chat_title), ''), CASE WHEN u.username IS NOT NULL AND u.username != '' THEN '@' || u.username ELSE NULL END) ELSE COALESCE(NULLIF(TRIM(u.full_name), ''), NULLIF(TRIM(s.chat_title), ''), NULLIF(TRIM(u.chat_title), ''), CASE WHEN u.username IS NOT NULL AND u.username != '' THEN '@' || u.username ELSE NULL END) END AS resolved_chat_title,
             u.username AS resolved_username,
             COALESCE(NULLIF(TRIM(u.chat_type), ''), s.chat_type) AS resolved_chat_type
      FROM cake_sources s
      LEFT JOIN bot_users u ON u.chat_id = s.chat_id
      ORDER BY COALESCE(s.job_no, s.id) ASC, s.id ASC
    `)
    .all();
  return await enrichSourcesWithNotifyTargets(db, results || []);
}

export async function getSourceByIdAdmin(db, sourceId) {
  return await db
    .prepare(`SELECT s.*, (SELECT COUNT(*) FROM transactions t WHERE t.source_id = s.id) AS tx_count FROM cake_sources s WHERE s.id = ?`)
    .bind(Number(sourceId))
    .first();
}

export async function updateSourceSettingsAdmin(db, sourceId, {
  aliasName,
  notifyType,
  minAmount,
  isActive,
  notifyEnabled,
  scanIntervalMinutes,
  chatId,
  notifyChatIds,
  sourceUrl,
  encodedId,
  webhookUrl,
  webhookHeaders,
  allowedInternalHosts = [],
}) {
  const fields = [];
  const params = [];
  if (aliasName !== undefined) { fields.push('alias_name = ?'); params.push(aliasName); }
  if (notifyType !== undefined && ['all', 'income', 'expense'].includes(notifyType)) { fields.push('notify_type = ?'); params.push(notifyType); }
  if (minAmount !== undefined) { fields.push('min_amount = ?'); params.push(Math.max(0, Math.trunc(Number(minAmount) || 0))); }
  if (isActive !== undefined) {
    fields.push('is_active = ?');
    params.push(isActive ? 1 : 0);
    if (isActive) fields.push('consecutive_errors = 0');
  }
  if (sourceUrl !== undefined && encodedId !== undefined) {
    fields.push('source_url = ?', 'encoded_id = ?', 'consecutive_errors = 0', 'last_error = NULL', 'is_active = 1');
    params.push(String(sourceUrl), String(encodedId));
  }
  if (notifyEnabled !== undefined) { fields.push('notify_enabled = ?'); params.push(notifyEnabled ? 1 : 0); }
  if (scanIntervalMinutes !== undefined) { fields.push('scan_interval_minutes = ?'); params.push(clampScanInterval(scanIntervalMinutes, 5)); }
  let reassignedChatId = null;
  if (chatId !== undefined && String(chatId).trim()) {
    const newChatId = String(chatId).trim();
    const existing = await getSourceByIdAdmin(db, sourceId);
    fields.push('chat_id = ?');
    params.push(newChatId);
    if (newChatId.startsWith('-')) {
      fields.push('chat_type = ?');
      params.push('group');
    } else if (newChatId !== 'admin') {
      fields.push('chat_type = ?');
      params.push('private');
    }
    if (existing && String(existing.chat_id) !== newChatId) {
      reassignedChatId = newChatId;
      const nextNo = await allocateNextJobNo(db, newChatId);
      fields.push('job_no = ?');
      params.push(nextNo);
    }
  }
  if (notifyChatIds !== undefined) { fields.push('notify_chat_ids = ?'); params.push(normalizeNotifyChatIdsStr(notifyChatIds)); }
  if (webhookUrl !== undefined) { fields.push('webhook_url = ?'); params.push(normalizeWebhookUrl(webhookUrl, { allowedInternalHosts })); }
  if (webhookHeaders !== undefined) { fields.push('webhook_headers = ?'); params.push(normalizeWebhookHeaders(webhookHeaders)); }
  if (!fields.length) return null;
  fields.push('updated_at = unixepoch()');
  params.push(Number(sourceId));
  const updatedRow = await db.prepare(`UPDATE cake_sources SET ${fields.join(', ')} WHERE id = ? RETURNING *;`).bind(...params).first();
  if (reassignedChatId) {
    await db.prepare(`UPDATE transactions SET chat_id = ? WHERE source_id = ?`).bind(reassignedChatId, Number(sourceId)).run();
  }
  return updatedRow;
}

export async function deleteCakeSourceAdmin(db, sourceId) {
  return await db.prepare(`DELETE FROM cake_sources WHERE id = ?`).bind(Number(sourceId)).run();
}

export async function getTransactionById(db, txId, chatId = null) {
  if (chatId !== null) {
    return await db
      .prepare(`SELECT * FROM transactions WHERE id = ? AND chat_id = ?`)
      .bind(Number(txId), String(chatId))
      .first();
  }
  return await db
    .prepare(`SELECT * FROM transactions WHERE id = ?`)
    .bind(Number(txId))
    .first();
}

export async function updateTransaction(db, txId, chatId, {
  description,
  detail,
  note,
  txType,
  amount,
}) {
  const fields = [];
  const params = [];

  if (description !== undefined) {
    fields.push('description = ?');
    params.push(description === null ? null : String(description).trim());
  }
  if (detail !== undefined) {
    fields.push('detail = ?');
    params.push(detail === null ? null : String(detail).trim());
  }
  if (note !== undefined) {
    const cleanNote = note === null ? null : String(note).trim();
    fields.push('note = ?');
    params.push(cleanNote || null);
  }
  if (txType !== undefined && ['income', 'expense'].includes(txType)) {
    fields.push('tx_type = ?');
    params.push(txType);
    fields.push('title = ?');
    params.push(txType === 'income' ? 'Nhận tiền' : 'Chuyển tiền');
  }
  if (amount !== undefined && Number.isFinite(Number(amount))) {
    const absAmt = Math.abs(Math.trunc(Number(amount)));
    const finalAmt = txType === 'expense' ? -absAmt : txType === 'income' ? absAmt : Math.trunc(Number(amount));
    fields.push('amount = ?');
    params.push(finalAmt);
  }

  if (!fields.length) return null;

  params.push(Number(txId));
  let sql = `UPDATE transactions SET ${fields.join(', ')} WHERE id = ?`;
  if (chatId !== null) {
    sql += ' AND chat_id = ?';
    params.push(String(chatId));
  }
  sql += ' RETURNING *;';
  return await db.prepare(sql).bind(...params).first();
}

export async function deleteTransaction(db, txId, chatId = null) {
  if (chatId !== null) {
    return await db
      .prepare(`DELETE FROM transactions WHERE id = ? AND chat_id = ?`)
      .bind(Number(txId), String(chatId))
      .run();
  }
  return await db
    .prepare(`DELETE FROM transactions WHERE id = ?`)
    .bind(Number(txId))
    .run();
}

export async function deleteTransactionsBulk(db, txIds = [], chatId = null, options = {}) {
  const uniqueIds = [...new Set(
    (Array.isArray(txIds) ? txIds : [])
      .map((x) => Number(x))
      .filter((x) => Number.isInteger(x) && x > 0)
  )].slice(0, 500);

  if (!uniqueIds.length) {
    return { deletedCount: 0, affectedSourceIds: [], resetSync: false };
  }

  const affectedSet = new Set();
  const useMultiBatch = uniqueIds.length > D1_BATCH_CHUNK_SIZE && typeof db.batch === 'function';
  if (useMultiBatch) {
    const findStmts = [];
    for (let i = 0; i < uniqueIds.length; i += D1_BATCH_CHUNK_SIZE) {
      const chunk = uniqueIds.slice(i, i + D1_BATCH_CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      let findSql = `SELECT DISTINCT source_id FROM transactions WHERE id IN (${placeholders})`;
      const findParams = [...chunk];
      if (chatId !== null) {
        findSql += ' AND chat_id = ?';
        findParams.push(String(chatId));
      }
      findStmts.push(db.prepare(findSql).bind(...findParams));
    }
    const findResults = await db.batch(findStmts);
    for (const batchRes of findResults || []) {
      for (const r of batchRes?.results || []) {
        if (r?.source_id) affectedSet.add(Number(r.source_id));
      }
    }
  } else {
    for (let i = 0; i < uniqueIds.length; i += D1_BATCH_CHUNK_SIZE) {
      const chunk = uniqueIds.slice(i, i + D1_BATCH_CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      let findSql = `SELECT DISTINCT source_id FROM transactions WHERE id IN (${placeholders})`;
      const findParams = [...chunk];
      if (chatId !== null) {
        findSql += ' AND chat_id = ?';
        findParams.push(String(chatId));
      }
      const { results } = await db.prepare(findSql).bind(...findParams).all();
      for (const r of results || []) {
        if (r?.source_id) affectedSet.add(Number(r.source_id));
      }
    }
  }

  let deletedCount = 0;
  if (useMultiBatch) {
    const delStmts = [];
    for (let i = 0; i < uniqueIds.length; i += D1_BATCH_CHUNK_SIZE) {
      const chunk = uniqueIds.slice(i, i + D1_BATCH_CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      let delSql = `DELETE FROM transactions WHERE id IN (${placeholders})`;
      const delParams = [...chunk];
      if (chatId !== null) {
        delSql += ' AND chat_id = ?';
        delParams.push(String(chatId));
      }
      delStmts.push(db.prepare(delSql).bind(...delParams));
    }
    const delResults = await db.batch(delStmts);
    for (const res of delResults || []) {
      deletedCount += Number(res?.meta?.changes || 0);
    }
  } else {
    for (let i = 0; i < uniqueIds.length; i += D1_BATCH_CHUNK_SIZE) {
      const chunk = uniqueIds.slice(i, i + D1_BATCH_CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      let delSql = `DELETE FROM transactions WHERE id IN (${placeholders})`;
      const delParams = [...chunk];
      if (chatId !== null) {
        delSql += ' AND chat_id = ?';
        delParams.push(String(chatId));
      }
      const res = await db.prepare(delSql).bind(...delParams).run();
      deletedCount += Number(res?.meta?.changes || 0);
    }
  }

  const affectedSourceIds = [...affectedSet];
  const resetSync = Boolean(options?.resetSync);
  if (resetSync && affectedSourceIds.length > 0) {
    const stmts = affectedSourceIds.map((sid) =>
      chatId !== null
        ? db.prepare(`UPDATE cake_sources SET is_initial_sync = 1, backfill_cursor = NULL, backfill_done = 0, last_scan_at = NULL, updated_at = unixepoch() WHERE id = ? AND chat_id = ?`).bind(sid, String(chatId))
        : db.prepare(`UPDATE cake_sources SET is_initial_sync = 1, backfill_cursor = NULL, backfill_done = 0, last_scan_at = NULL, updated_at = unixepoch() WHERE id = ?`).bind(sid)
    );
    await db.batch(stmts);
  }

  return { deletedCount, affectedSourceIds, resetSync: resetSync && affectedSourceIds.length > 0 };
}

export async function clearSourceTransactions(db, sourceId, chatId = null, options = {}) {
  const sid = Number(sourceId);
  if (!Number.isInteger(sid) || sid <= 0) {
    return { deletedCount: 0, affectedSourceIds: [], resetSync: false };
  }
  let delSql = `DELETE FROM transactions WHERE source_id = ?`;
  const delParams = [sid];
  if (chatId !== null) {
    delSql += ' AND chat_id = ?';
    delParams.push(String(chatId));
  }
  const res = await db.prepare(delSql).bind(...delParams).run();
  const deletedCount = Number(res?.meta?.changes || 0);

  const resetSync = Boolean(options?.resetSync);
  if (resetSync) {
    if (chatId !== null) {
      await db.prepare(`UPDATE cake_sources SET is_initial_sync = 1, backfill_cursor = NULL, backfill_done = 0, last_scan_at = NULL, updated_at = unixepoch() WHERE id = ? AND chat_id = ?`).bind(sid, String(chatId)).run();
    } else {
      await db.prepare(`UPDATE cake_sources SET is_initial_sync = 1, backfill_cursor = NULL, backfill_done = 0, last_scan_at = NULL, updated_at = unixepoch() WHERE id = ?`).bind(sid).run();
    }
  }

  return { deletedCount, affectedSourceIds: [sid], resetSync };
}

function normalizeDedupeTime(rawTime) {
  const s = String(rawTime ?? '').trim().replace(/\s+/g, ' ');
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const [, dd, mm, yyyy, hh = '00', min = '00'] = m;
    return `${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}, ${hh.padStart(2, '0')}:${min}`;
  }
  return s.toLowerCase();
}

function normalizeDedupeText(val) {
  return String(val ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export async function dedupeTransactions(db, {
  sourceId = null,
  chatId = null,
  matchMode = 'strict',
  dryRun = true,
} = {}) {
  const mode = matchMode === 'loose' ? 'loose' : 'strict';
  const isDryRun = Boolean(dryRun);
  const where = [];
  const params = [];

  if (sourceId !== null && sourceId !== undefined && Number(sourceId) > 0) {
    where.push('t.source_id = ?');
    params.push(Number(sourceId));
  }
  if (chatId !== null && chatId !== undefined) {
    where.push('t.chat_id = ?');
    params.push(String(chatId));
  }

  const sql = `
    SELECT t.id, t.source_id, t.tx_hash, t.title, t.description, t.detail,
           t.amount, t.tx_type, t.tx_time_str, t.tx_timestamp, t.notified, t.note,
           s.encoded_id, COALESCE(NULLIF(TRIM(s.alias_name), ''), 'Quỹ #' || t.source_id) AS source_name
    FROM transactions t
    LEFT JOIN cake_sources s ON s.id = t.source_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY t.id ASC
  `;

  const stmt = params.length ? db.prepare(sql).bind(...params) : db.prepare(sql);
  const { results } = await stmt.all();
  const rows = results || [];

  const groups = new Map();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const encId = r.encoded_id || String(r.source_id);
    const groupKey = mode === 'loose'
      ? `${Number(r.source_id)}|${normalizeDedupeTime(r.tx_time_str)}|${Math.trunc(Number(r.amount || 0))}|${normalizeDedupeText(r.description)}`
      : (r.tx_time_str
          ? `${Number(r.source_id)}|${buildCanonicalTxKey(encId, {
              time: r.tx_time_str,
              amount: Number(r.amount || 0),
              title: r.title ?? '',
              description: r.description ?? '',
              detail: r.detail ?? '',
            })}`
          : `${Number(r.source_id)}|${String(r.tx_hash)}`);

    let bucket = groups.get(groupKey);
    if (!bucket) {
      bucket = [];
      groups.set(groupKey, bucket);
    }
    bucket.push({ row: r, encId });
  }

  const deleteIds = [];
  const keepers = [];
  const sampleDuplicates = [];
  const keptCount = groups.size;

  for (const entries of groups.values()) {
    if (entries.length > 1) {
      // Ưu tiên giữ dòng: (1) có note -> (2) đã notified -> (3) id nhỏ nhất
      entries.sort((a, b) => {
        const aNote = Boolean(String(a.row.note || '').trim()) ? 1 : 0;
        const bNote = Boolean(String(b.row.note || '').trim()) ? 1 : 0;
        if (aNote !== bNote) return bNote - aNote;
        const aNotif = Number(a.row.notified || 0) ? 1 : 0;
        const bNotif = Number(b.row.notified || 0) ? 1 : 0;
        if (aNotif !== bNotif) return bNotif - aNotif;
        return Number(a.row.id) - Number(b.row.id);
      });
    }

    const keeper = entries[0];
    keepers.push(keeper);

    for (let i = 1; i < entries.length; i++) {
      const dup = entries[i].row;
      deleteIds.push(Number(dup.id));
      if (sampleDuplicates.length < 10) {
        sampleDuplicates.push({
          id: Number(dup.id),
          kept_id: Number(keeper.row.id),
          source_name: dup.source_name,
          tx_time_str: dup.tx_time_str,
          amount: Number(dup.amount || 0),
          description: dup.description || dup.title || '',
          reason: dup.tx_hash === keeper.row.tx_hash ? 'same_hash' : (mode === 'loose' ? 'loose_match' : 'legacy_hash'),
        });
      }
    }
  }

  let deletedCount = 0;
  let rehashedCount = 0;
  const rehashUpdates = [];
  if (isDryRun) {
    for (let i = 0; i < keepers.length; i++) {
      const r = keepers[i].row;
      if (r.tx_time_str && !SHA256_HEX_RE.test(String(r.tx_hash || ''))) {
        rehashedCount += 1;
      }
    }
  } else {
    const HASH_CHUNK = 50;
    const toCheck = keepers.filter((k) => Boolean(k.row.tx_time_str));
    for (let i = 0; i < toCheck.length; i += HASH_CHUNK) {
      const chunk = toCheck.slice(i, i + HASH_CHUNK);
      const hashes = await Promise.all(
        chunk.map(({ row: r, encId }) =>
          computeTxHash(encId, {
            time: r.tx_time_str,
            amount: Number(r.amount || 0),
            title: r.title ?? '',
            description: r.description ?? '',
            detail: r.detail ?? '',
          })
        )
      );
      for (let j = 0; j < chunk.length; j++) {
        const r = chunk[j].row;
        if (r.tx_hash !== hashes[j]) {
          rehashUpdates.push({ id: Number(r.id), txHash: hashes[j] });
        }
      }
    }

    for (let i = 0; i < deleteIds.length; i += D1_BATCH_CHUNK_SIZE) {
      const chunk = deleteIds.slice(i, i + D1_BATCH_CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const res = await db.prepare(`DELETE FROM transactions WHERE id IN (${placeholders})`).bind(...chunk).run();
      deletedCount += Number(res?.meta?.changes || 0);
    }

    if (rehashUpdates.length > 0) {
      const updateHashStmt = db.prepare(`UPDATE OR IGNORE transactions SET tx_hash = ? WHERE id = ?`);
      for (let i = 0; i < rehashUpdates.length; i += D1_BATCH_CHUNK_SIZE) {
        const chunk = rehashUpdates.slice(i, i + D1_BATCH_CHUNK_SIZE);
        const stmts = chunk.map((u) => updateHashStmt.bind(u.txHash, u.id));
        const resultsBatch = await db.batch(stmts);
        for (const r of resultsBatch || []) {
          rehashedCount += Number(r?.meta?.changes || 0);
        }
      }
    }
  }

  return {
    totalScanned: rows.length,
    keptCount,
    duplicateCount: deleteIds.length,
    deletedCount,
    rehashedCount,
    matchMode: mode,
    dryRun: isDryRun,
    sampleDuplicates,
  };
}

export const SESSION_IDLE_TIMEOUT_SEC = 300; // 5 phút mặc định không hoạt động tự hết hạn
export const DEFAULT_SESSION_IDLE_TIMEOUT_MINUTES = 5;
export const SESSION_TIMEOUT_SETTING_KEY = 'session_idle_timeout_minutes';

export async function getSessionIdleTimeoutMinutes(db) {
  if (!db) return DEFAULT_SESSION_IDLE_TIMEOUT_MINUTES;
  try {
    const raw = await getSetting(db, SESSION_TIMEOUT_SETTING_KEY);
    if (raw === null || raw === undefined || String(raw).trim() === '') {
      return DEFAULT_SESSION_IDLE_TIMEOUT_MINUTES;
    }
    const num = Math.trunc(Number(raw));
    if (!Number.isFinite(num) || num < 0) return DEFAULT_SESSION_IDLE_TIMEOUT_MINUTES;
    if (num === 0) return 0; // 0 = không giới hạn thời gian nhàn rỗi
    return Math.min(10080, Math.max(1, num)); // 1 phút – 7 ngày
  } catch {
    return DEFAULT_SESSION_IDLE_TIMEOUT_MINUTES;
  }
}

export async function getSessionIdleTimeoutSec(db) {
  const mins = await getSessionIdleTimeoutMinutes(db);
  return mins === 0 ? 0 : mins * 60;
}

export async function setSessionIdleTimeoutMinutes(db, minutes) {
  const isBlank = minutes === null || minutes === undefined || (typeof minutes === 'string' && minutes.trim() === '');
  if (isBlank || typeof minutes === 'boolean' || typeof minutes === 'object') {
    throw new Error('Thời gian chờ phiên phải là số nguyên từ 0 (không giới hạn) đến 10080 phút.');
  }
  const num = Number(minutes);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0 || num > 10080) {
    throw new Error('Thời gian chờ phiên phải là số nguyên từ 0 (không giới hạn) đến 10080 phút.');
  }
  await setSetting(db, SESSION_TIMEOUT_SETTING_KEY, String(num));
  return num;
}

export async function getUserPasswordHash(db, chatId) {
  if (!db || !chatId) return null;
  const row = await db
    .prepare(`SELECT password_hash FROM bot_users WHERE chat_id = ?`)
    .bind(String(chatId))
    .first();
  return row?.password_hash ? String(row.password_hash) : null;
}

export async function setUserPasswordHash(db, chatId, passwordHash) {
  if (!db || !chatId || !passwordHash) return null;
  return await db
    .prepare(`UPDATE bot_users SET password_hash = ?, last_seen_at = unixepoch() WHERE chat_id = ?`)
    .bind(String(passwordHash), String(chatId))
    .run();
}

export async function createSession(db, {
  jti,
  role,
  chatId,
  authMethod = 'password',
  deviceLabel = null,
  userAgent = null,
  ipAddress = null,
  expiresAt,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  if (!db || !jti) return null;
  await db
    .prepare(`DELETE FROM user_sessions WHERE expires_at <= ? OR (revoked = 1 AND last_activity_at < ?)`)
    .bind(nowSec, nowSec - 86400)
    .run()
    .catch(() => {});

  return await db
    .prepare(`
      INSERT INTO user_sessions (jti, role, chat_id, auth_method, device_label, user_agent, ip_address, last_activity_at, expires_at, revoked)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
      ON CONFLICT(jti) DO UPDATE SET
        auth_method = excluded.auth_method,
        device_label = COALESCE(excluded.device_label, user_sessions.device_label),
        user_agent = COALESCE(excluded.user_agent, user_sessions.user_agent),
        ip_address = COALESCE(excluded.ip_address, user_sessions.ip_address),
        last_activity_at = excluded.last_activity_at,
        expires_at = excluded.expires_at,
        revoked = 0
    `)
    .bind(
      String(jti),
      String(role || 'chat'),
      String(chatId),
      String(authMethod || 'password'),
      deviceLabel ? String(deviceLabel).slice(0, 120) : null,
      userAgent ? String(userAgent).slice(0, 300) : null,
      ipAddress ? String(ipAddress).slice(0, 80) : null,
      nowSec,
      Number(expiresAt)
    )
    .run();
}

export async function listActiveAdminSessions(db, nowSec = Math.floor(Date.now() / 1000)) {
  if (!db) return [];
  const idleSec = await getSessionIdleTimeoutSec(db);
  const minActivity = idleSec > 0 ? nowSec - idleSec : 0;
  const { results } = await db
    .prepare(`
      SELECT jti, role, chat_id, auth_method, device_label, user_agent, ip_address, last_activity_at, expires_at, created_at
      FROM user_sessions
      WHERE role = 'admin' AND revoked = 0 AND expires_at > ? AND last_activity_at >= ?
      ORDER BY last_activity_at DESC
      LIMIT 50
    `)
    .bind(nowSec, minActivity)
    .all();
  return results || [];
}

export async function listAllActiveSessions(db, nowSec = Math.floor(Date.now() / 1000)) {
  if (!db) return [];
  const idleSec = await getSessionIdleTimeoutSec(db);
  const minActivity = idleSec > 0 ? nowSec - idleSec : 0;
  const { results } = await db
    .prepare(`
      SELECT s.jti, s.role, s.chat_id, s.auth_method, s.device_label, s.user_agent, s.ip_address,
             s.last_activity_at, s.expires_at, s.created_at,
             COALESCE(NULLIF(TRIM(u.chat_title), ''), NULLIF(TRIM(u.full_name), ''), u.username, '') AS display_name
      FROM user_sessions s
      LEFT JOIN bot_users u ON u.chat_id = s.chat_id
      WHERE s.revoked = 0 AND s.expires_at > ? AND s.last_activity_at >= ?
      ORDER BY s.last_activity_at DESC
      LIMIT 100
    `)
    .bind(nowSec, minActivity)
    .all();
  return results || [];
}

export async function listActiveSessionsForUser(db, chatId, isAdmin = false, nowSec = Math.floor(Date.now() / 1000)) {
  if (!db) return [];
  const idleSec = await getSessionIdleTimeoutSec(db);
  const minActivity = idleSec > 0 ? nowSec - idleSec : 0;
  const sql = isAdmin
    ? `SELECT jti, role, chat_id, auth_method, device_label, user_agent, ip_address, last_activity_at, expires_at, created_at
       FROM user_sessions
       WHERE role = 'admin' AND revoked = 0 AND expires_at > ? AND last_activity_at >= ?
       ORDER BY last_activity_at DESC
       LIMIT 50`
    : `SELECT jti, role, chat_id, auth_method, device_label, user_agent, ip_address, last_activity_at, expires_at, created_at
       FROM user_sessions
       WHERE role != 'admin' AND chat_id = ? AND revoked = 0 AND expires_at > ? AND last_activity_at >= ?
       ORDER BY last_activity_at DESC
       LIMIT 50`;
  const stmt = isAdmin
    ? db.prepare(sql).bind(nowSec, minActivity)
    : db.prepare(sql).bind(String(chatId), nowSec, minActivity);
  const { results } = await stmt.all();
  return results || [];
}

export async function revokeOtherUserSessions(db, chatId, currentJti, isAdmin = false) {
  if (!db || !currentJti) return null;
  if (isAdmin) {
    return await db
      .prepare(`UPDATE user_sessions SET revoked = 1 WHERE role = 'admin' AND jti != ? AND revoked = 0`)
      .bind(String(currentJti))
      .run();
  }
  return await db
    .prepare(`UPDATE user_sessions SET revoked = 1 WHERE role != 'admin' AND chat_id = ? AND jti != ? AND revoked = 0`)
    .bind(String(chatId), String(currentJti))
    .run();
}

export async function revokeOtherAdminSessions(db, currentJti) {
  if (!db || !currentJti) return null;
  return await db
    .prepare(`UPDATE user_sessions SET revoked = 1 WHERE role = 'admin' AND jti != ? AND revoked = 0`)
    .bind(String(currentJti))
    .run();
}

export async function saveWebAuthnChallenge(db, { challenge, purpose, ttlSeconds = 300 }) {
  const nowSec = Math.floor(Date.now() / 1000);
  await db.prepare(`DELETE FROM webauthn_challenges WHERE expires_at <= ?`).bind(nowSec).run().catch(() => {});
  await db
    .prepare(`INSERT INTO webauthn_challenges (challenge, purpose, expires_at) VALUES (?, ?, ?)`)
    .bind(String(challenge), String(purpose), nowSec + Number(ttlSeconds))
    .run();
}

export async function consumeWebAuthnChallenge(db, challenge, expectedPurpose) {
  if (!db || !challenge) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  const delStmt = db
    .prepare(`DELETE FROM webauthn_challenges WHERE challenge = ? AND purpose = ? AND expires_at > ? RETURNING challenge`)
    .bind(String(challenge), String(expectedPurpose || ''), nowSec);
  const deletedRow = await delStmt.first();
  if (deletedRow) return true;
  return false;
}

export async function listAdminPasskeys(db) {
  if (!db) return [];
  const { results } = await db
    .prepare(`SELECT id, name, rp_id, algorithm, sign_count, transports, created_at, last_used_at FROM admin_passkeys ORDER BY created_at DESC`)
    .all();
  return results || [];
}

export async function hasAnyAdminPasskey(db) {
  if (!db) return false;
  const row = await db.prepare(`SELECT 1 AS ok FROM admin_passkeys LIMIT 1`).first();
  return Boolean(row);
}

export async function getAdminPasskeyById(db, id) {
  if (!db || !id) return null;
  return await db
    .prepare(`SELECT * FROM admin_passkeys WHERE id = ?`)
    .bind(String(id))
    .first();
}

export async function createAdminPasskey(db, { id, name, rpId, publicKeyJwk, algorithm = -7, signCount = 0, transports = null }) {
  const nowSec = Math.floor(Date.now() / 1000);
  return await db
    .prepare(`
      INSERT INTO admin_passkeys (id, name, rp_id, public_key_jwk, algorithm, sign_count, transports, created_at, last_used_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      RETURNING id, name, rp_id, algorithm, sign_count, transports, created_at, last_used_at;
    `)
    .bind(
      String(id),
      String(name || 'Passkey').slice(0, 80),
      String(rpId),
      String(publicKeyJwk),
      Number(algorithm),
      Number(signCount || 0),
      transports ? JSON.stringify(transports) : null,
      nowSec,
      nowSec
    )
    .first();
}

export async function touchAdminPasskey(db, id, newSignCount) {
  const nowSec = Math.floor(Date.now() / 1000);
  const sc = Number.isFinite(Number(newSignCount)) && Number(newSignCount) >= 0 ? Math.trunc(Number(newSignCount)) : 0;
  return await db
    .prepare(`UPDATE admin_passkeys SET sign_count = CASE WHEN ? > sign_count THEN ? ELSE sign_count END, last_used_at = ? WHERE id = ?`)
    .bind(sc, sc, nowSec, String(id))
    .run();
}

export async function deleteAdminPasskey(db, id) {
  return await db
    .prepare(`DELETE FROM admin_passkeys WHERE id = ?`)
    .bind(String(id))
    .run();
}

export async function validateAndTouchSession(db, jti, nowSec = Math.floor(Date.now() / 1000), meta = null) {
  if (!db || !jti) return { valid: false, error: 'Missing session' };
  const row = await db
    .prepare(`SELECT jti, role, chat_id, auth_method, device_label, ip_address, last_activity_at, expires_at, revoked FROM user_sessions WHERE jti = ?`)
    .bind(String(jti))
    .first();

  if (!row) {
    return { valid: false, error: 'Phiên đăng nhập không tồn tại hoặc đã hết hạn.' };
  }
  if (Number(row.revoked) === 1) {
    return { valid: false, error: 'Phiên đăng nhập đã được đăng xuất.' };
  }
  if (Number(row.expires_at) <= nowSec) {
    return { valid: false, error: 'Liên kết đăng nhập đã hết hạn.' };
  }
  const idleTimeoutSec = await getSessionIdleTimeoutSec(db);
  if (idleTimeoutSec > 0 && (nowSec - Number(row.last_activity_at)) > idleTimeoutSec) {
    await db.prepare(`UPDATE user_sessions SET revoked = 1 WHERE jti = ?`).bind(String(jti)).run().catch(() => {});
    const mins = Math.max(1, Math.round(idleTimeoutSec / 60));
    return { valid: false, error: `Phiên đã tự hết hạn sau ${mins} phút không hoạt động.` };
  }

  const needsMeta = !row.device_label || !row.ip_address;
  const resolvedMeta = needsMeta && meta ? (typeof meta === 'function' ? meta() : meta) : null;
  if (resolvedMeta && needsMeta) {
    await db
      .prepare(`
        UPDATE user_sessions
        SET last_activity_at = ?,
            device_label = COALESCE(NULLIF(device_label, ''), ?),
            user_agent   = COALESCE(NULLIF(user_agent, ''), ?),
            ip_address   = COALESCE(NULLIF(ip_address, ''), ?)
        WHERE jti = ? AND revoked = 0
      `)
      .bind(
        nowSec,
        resolvedMeta.deviceLabel ? String(resolvedMeta.deviceLabel).slice(0, 120) : null,
        resolvedMeta.userAgent ? String(resolvedMeta.userAgent).slice(0, 300) : null,
        resolvedMeta.ipAddress ? String(resolvedMeta.ipAddress).slice(0, 80) : null,
        String(jti)
      )
      .run();
  } else if ((nowSec - Number(row.last_activity_at || 0)) >= 15) {
    await db
      .prepare(`UPDATE user_sessions SET last_activity_at = ? WHERE jti = ? AND revoked = 0 AND last_activity_at <= ?`)
      .bind(nowSec, String(jti), nowSec - 15)
      .run();
  }

  return { valid: true, session: row };
}

export async function revokeSession(db, jti) {
  if (!db || !jti) return null;
  return await db
    .prepare(`UPDATE user_sessions SET revoked = 1 WHERE jti = ?`)
    .bind(String(jti))
    .run();
}

export async function revokeOwnedSession(db, jti, chatId, isAdmin = false) {
  if (!db || !jti) return false;
  const res = isAdmin
    ? await db.prepare(`UPDATE user_sessions SET revoked = 1 WHERE jti = ?`).bind(String(jti)).run()
    : await db.prepare(`UPDATE user_sessions SET revoked = 1 WHERE jti = ? AND chat_id = ?`).bind(String(jti), String(chatId)).run();
  return Number(res?.meta?.changes || 0) > 0;
}

export async function getSourcesByEncodedId(db, encodedId) {
  const { results } = await db
    .prepare(`SELECT * FROM cake_sources WHERE encoded_id = ? AND is_active = 1 ORDER BY id ASC`)
    .bind(String(encodedId))
    .all();
  return results || [];
}

export async function createShareLink(db, {
  id,
  createdByChatId,
  createdByRole,
  createdByName = null,
  createdFrom = null,
  title,
  sourceIds,
  shareUrl,
  expiresAt,
}) {
  await db
    .prepare(
      `INSERT INTO share_links (
         id, created_by_chat_id, created_by_role, created_by_name, created_from,
         title, source_ids, share_url, expires_at, revoked
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
    )
    .bind(
      String(id),
      String(createdByChatId),
      String(createdByRole || 'chat'),
      createdByName ? String(createdByName).trim().slice(0, 120) : null,
      createdFrom ? String(createdFrom).trim().slice(0, 120) : null,
      String(title || 'Public Dashboard'),
      String(sourceIds || 'all'),
      String(shareUrl),
      Number(expiresAt)
    )
    .run();
}

const SHARE_LINK_SELECT = `
  SELECT
    s.id, s.created_by_chat_id, s.created_by_role, s.created_by_name, s.created_from,
    s.title, s.source_ids, s.share_url, s.alias, s.expires_at, s.revoked, s.created_at,
    COALESCE(
      NULLIF(s.created_by_name, ''),
      CASE
        WHEN s.created_by_role = 'admin' OR s.created_by_chat_id = 'admin' THEN 'Quản trị viên (Admin)'
        WHEN u.chat_type IN ('group', 'supergroup', 'channel') THEN COALESCE(NULLIF(u.chat_title, ''), 'Nhóm ' || s.created_by_chat_id)
        ELSE COALESCE(NULLIF(u.full_name, ''), CASE WHEN u.username IS NOT NULL AND u.username != '' THEN '@' || u.username ELSE NULL END, 'User ' || s.created_by_chat_id)
      END
    ) AS created_by_display,
    COALESCE(
      NULLIF(s.created_from, ''),
      CASE
        WHEN s.created_by_role = 'admin' OR s.created_by_chat_id = 'admin' THEN 'Web Dashboard (Admin)'
        WHEN u.chat_type IN ('group', 'supergroup', 'channel') THEN 'Nhóm Telegram: ' || COALESCE(NULLIF(u.chat_title, ''), s.created_by_chat_id)
        ELSE 'Chat Telegram (' || s.created_by_chat_id || ')'
      END
    ) AS created_from_display
  FROM share_links s
  LEFT JOIN bot_users u ON u.chat_id = s.created_by_chat_id
`;

export const RESERVED_SHARE_ALIASES = new Set([
  'api', 'auth', 'login', 'logout', 'admin', 'dashboard', 'share', 'shares', 's',
  'public', 'telegram', 'webhook', 'health', 'status', 'metrics', 'logs', 'settings',
  'config', 'sources', 'transactions', 'analytics', 'export', 'import', 'backup',
  'restore', 'passkey', 'passkeys', 'sessions', 'quota', 'scan', 'bot', 'users',
  'static', 'assets', 'cdn-cgi', 'favicon', 'robots', 'sitemap', 'manifest',
  'well-known', 'index', 'home', 'app',
]);

export function normalizeShareAlias(rawInput) {
  if (rawInput === null || rawInput === undefined) return null;
  const trimmed = String(rawInput).trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  if (!trimmed) return null;
  if (trimmed.includes('/') || trimmed.includes('.') || /\s/.test(trimmed)) {
    const err = new Error('Alias chỉ gồm 1 đoạn đường dẫn không chứa dấu cách, "/" hoặc "." (VD: quy-occ).');
    err.status = 400;
    throw err;
  }
  if (!/^[a-z0-9][a-z0-9_-]{1,48}[a-z0-9]$/.test(trimmed)) {
    const err = new Error('Alias phải dài 3–50 ký tự, chỉ gồm chữ thường a-z, số 0-9, "-" hoặc "_" và bắt đầu/kết thúc bằng chữ hoặc số.');
    err.status = 400;
    throw err;
  }
  if (RESERVED_SHARE_ALIASES.has(trimmed)) {
    const err = new Error(`Đường dẫn "/${trimmed}" trùng với chức năng hệ thống, vui lòng chọn tên khác.`);
    err.status = 400;
    throw err;
  }
  return trimmed;
}

export function buildShareAliasUrl(shareUrl, alias) {
  if (!alias || !shareUrl) return null;
  try {
    const u = new URL(shareUrl);
    return `${u.origin}/${alias}`;
  } catch {
    return `/${alias}`;
  }
}

export async function getShareLinkById(db, id) {
  return await db
    .prepare(`${SHARE_LINK_SELECT} WHERE s.id = ?`)
    .bind(String(id))
    .first();
}

export async function getShareLinkStatusById(db, id) {
  return await db
    .prepare(`SELECT id, revoked, expires_at FROM share_links WHERE id = ?`)
    .bind(String(id))
    .first();
}

export async function getShareLinkByAlias(db, rawAlias) {
  const slug = String(rawAlias || '').trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  if (!slug || RESERVED_SHARE_ALIASES.has(slug)) return null;
  return await db
    .prepare(`${SHARE_LINK_SELECT} WHERE s.alias = ? AND s.revoked = 0 LIMIT 1`)
    .bind(slug)
    .first();
}

export async function updateShareLinkAlias(db, id, rawAlias, { isAdmin = false, chatId = null } = {}) {
  const existing = await getShareLinkById(db, id);
  if (!existing || (!isAdmin && String(existing.created_by_chat_id) !== String(chatId))) {
    const err = new Error('Không tìm thấy link chia sẻ hoặc bạn không có quyền chỉnh sửa.');
    err.status = 404;
    throw err;
  }
  if (Number(existing.revoked || 0) === 1) {
    const err = new Error('Không thể đặt alias cho link đã thu hồi.');
    err.status = 400;
    throw err;
  }
  const alias = normalizeShareAlias(rawAlias);
  if (alias !== null) {
    const clash = await db
      .prepare(`SELECT id FROM share_links WHERE alias = ? AND revoked = 0 AND id != ? LIMIT 1`)
      .bind(alias, String(id))
      .first();
    if (clash) {
      const err = new Error(`Đường dẫn "/${alias}" đã được dùng cho link chia sẻ khác. Vui lòng chọn tên khác.`);
      err.status = 409;
      throw err;
    }
  }
  await db
    .prepare(`UPDATE share_links SET alias = ? WHERE id = ?`)
    .bind(alias, String(id))
    .run();
  return await getShareLinkById(db, id);
}

export async function listShareLinks(db, { isAdmin = false, chatId = null, limit = 50 } = {}) {
  if (isAdmin) {
    const { results } = await db
      .prepare(`${SHARE_LINK_SELECT} ORDER BY s.created_at DESC LIMIT ?`)
      .bind(limit)
      .all();
    return results || [];
  }
  const { results } = await db
    .prepare(`${SHARE_LINK_SELECT} WHERE s.created_by_chat_id = ? ORDER BY s.created_at DESC LIMIT ?`)
    .bind(String(chatId), limit)
    .all();
  return results || [];
}

export async function revokeShareLinkById(db, id, { isAdmin = false, chatId = null } = {}) {
  if (isAdmin) {
    const res = await db.prepare(`UPDATE share_links SET revoked = 1 WHERE id = ?`).bind(String(id)).run();
    return (res?.meta?.changes || 0) > 0;
  }
  const res = await db
    .prepare(`UPDATE share_links SET revoked = 1 WHERE id = ? AND created_by_chat_id = ?`)
    .bind(String(id), String(chatId))
    .run();
  return (res?.meta?.changes || 0) > 0;
}

export async function revokeAllShareLinks(db) {
  await db.prepare(`UPDATE share_links SET revoked = 1 WHERE revoked = 0`).run();
}

export async function deleteShareLinkById(db, id, { isAdmin = false, chatId = null } = {}) {
  if (isAdmin) {
    const res = await db.prepare(`DELETE FROM share_links WHERE id = ?`).bind(String(id)).run();
    return (res?.meta?.changes || 0) > 0;
  }
  const res = await db
    .prepare(`DELETE FROM share_links WHERE id = ? AND created_by_chat_id = ?`)
    .bind(String(id), String(chatId))
    .run();
  return (res?.meta?.changes || 0) > 0;
}

export async function deleteRevokedShareLinks(db, { isAdmin = false, chatId = null } = {}) {
  if (isAdmin) {
    const res = await db
      .prepare(`DELETE FROM share_links WHERE revoked = 1 OR (expires_at > 0 AND expires_at <= unixepoch())`)
      .run();
    return res?.meta?.changes || 0;
  }
  const res = await db
    .prepare(`DELETE FROM share_links WHERE created_by_chat_id = ? AND (revoked = 1 OR (expires_at > 0 AND expires_at <= unixepoch()))`)
    .bind(String(chatId))
    .run();
  return res?.meta?.changes || 0;
}

export async function upsertBotUser(db, { chatId, userId = null, username = null, fullName = null, chatType = 'private', chatTitle = null, lastCommand = null }) {
  if (!db || !chatId) return;
  const cid = String(chatId);
  const ctype = String(chatType || (cid.startsWith('-') ? 'group' : 'private'));
  const isGroup = cid.startsWith('-') || ctype === 'group' || ctype === 'supergroup' || ctype === 'channel';
  if (isGroup) {
    await db
      .prepare(
        `INSERT INTO bot_users (chat_id, user_id, username, full_name, chat_type, chat_title, last_command, first_seen_at, last_seen_at)
         VALUES (?, NULL, ?, NULL, ?, ?, ?, unixepoch(), unixepoch())
         ON CONFLICT(chat_id) DO UPDATE SET
           user_id = NULL,
           full_name = NULL,
           username = COALESCE(excluded.username, bot_users.username),
           chat_type = excluded.chat_type,
           chat_title = COALESCE(excluded.chat_title, bot_users.chat_title),
           last_command = COALESCE(excluded.last_command, bot_users.last_command),
           last_seen_at = unixepoch()`
      )
      .bind(
        cid,
        username ? String(username) : null,
        ctype,
        chatTitle ? String(chatTitle) : null,
        lastCommand ? String(lastCommand) : null
      )
      .run();
    return;
  }
  await db
    .prepare(
      `INSERT INTO bot_users (chat_id, user_id, username, full_name, chat_type, chat_title, last_command, first_seen_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, unixepoch(), unixepoch())
       ON CONFLICT(chat_id) DO UPDATE SET
         user_id = COALESCE(excluded.user_id, bot_users.user_id),
         username = COALESCE(excluded.username, bot_users.username),
         full_name = COALESCE(excluded.full_name, bot_users.full_name),
         chat_type = excluded.chat_type,
         chat_title = COALESCE(excluded.chat_title, bot_users.chat_title),
         last_command = COALESCE(excluded.last_command, bot_users.last_command),
         last_seen_at = unixepoch()`
    )
    .bind(
      cid,
      userId ? String(userId) : cid,
      username ? String(username) : null,
      fullName ? String(fullName) : null,
      ctype,
      chatTitle ? String(chatTitle) : null,
      lastCommand ? String(lastCommand) : null
    )
    .run();
}

export async function isBotUserBlocked(db, chatId) {
  if (!db || !chatId) return false;
  const row = await db
    .prepare(`SELECT is_blocked FROM bot_users WHERE chat_id = ?`)
    .bind(String(chatId))
    .first();
  return Number(row?.is_blocked || 0) === 1;
}

export async function listBotUsers(db) {
  const { results } = await db
    .prepare(
      `SELECT u.chat_id, u.user_id, u.username, u.full_name, u.chat_type, u.chat_title,
              u.is_blocked, u.note, u.max_sources, u.min_scan_interval, u.last_command,
              u.first_seen_at, u.last_seen_at,
              CASE WHEN u.password_hash IS NOT NULL AND u.password_hash != '' THEN 1 ELSE 0 END AS has_password,
              COALESCE(sc.cnt, 0) AS sources_count
       FROM bot_users u
       LEFT JOIN (
         SELECT chat_id, COUNT(*) AS cnt
         FROM cake_sources
         GROUP BY chat_id
       ) sc ON sc.chat_id = u.chat_id
       ORDER BY u.last_seen_at DESC`
    )
    .all();
  return results || [];
}

export async function getUserQuota(db, chatId, isAdmin = false) {
  const cntRow = db && chatId
    ? await db.prepare(`SELECT COUNT(*) AS cnt FROM cake_sources WHERE chat_id = ?`).bind(String(chatId)).first()
    : null;
  const currentSources = Number(cntRow?.cnt || 0);
  if (isAdmin) {
    return {
      isAdmin: true,
      maxSources: null,
      isUnlimitedSources: true,
      minScanInterval: 1,
      currentSources,
    };
  }
  const row = db && chatId
    ? await db.prepare(`SELECT max_sources, min_scan_interval FROM bot_users WHERE chat_id = ?`).bind(String(chatId)).first()
    : null;
  const rawMax = row?.max_sources;
  let maxSources = DEFAULT_USER_MAX_SOURCES;
  let isUnlimitedSources = false;
  if (rawMax !== null && rawMax !== undefined) {
    const n = Number(rawMax);
    if (n === -1 || n === 0) {
      maxSources = null;
      isUnlimitedSources = true;
    } else if (Number.isFinite(n) && n > 0) {
      maxSources = Math.trunc(n);
    }
  }
  const rawMin = row?.min_scan_interval;
  const minScanInterval = (rawMin !== null && rawMin !== undefined && Number(rawMin) >= 1)
    ? Math.min(1440, Math.trunc(Number(rawMin)))
    : DEFAULT_USER_MIN_SCAN_INTERVAL;
  return {
    isAdmin: false,
    maxSources,
    isUnlimitedSources,
    minScanInterval,
    currentSources,
  };
}

export async function updateBotUser(db, chatId, { isBlocked, note, maxSources, minScanInterval }) {
  await db
    .prepare(
      `INSERT OR IGNORE INTO bot_users (chat_id, user_id, chat_type, chat_title)
       VALUES (?, ?, ?, ?)`
    )
    .bind(String(chatId), String(chatId), String(chatId).startsWith('-') ? 'group' : 'private', `Chat ${chatId}`)
    .run();
  const fields = [];
  const params = [];
  if (isBlocked !== undefined) {
    fields.push('is_blocked = ?');
    params.push(isBlocked ? 1 : 0);
  }
  if (note !== undefined) {
    fields.push('note = ?');
    params.push(note === null ? null : String(note).slice(0, 500));
  }
  if (maxSources !== undefined) {
    fields.push('max_sources = ?');
    if (maxSources === null || maxSources === '') params.push(null);
    else {
      const n = Number(maxSources);
      if (!Number.isFinite(n)) params.push(null);
      else params.push(n <= 0 ? -1 : Math.min(1000, Math.trunc(n)));
    }
  }
  if (minScanInterval !== undefined) {
    fields.push('min_scan_interval = ?');
    if (minScanInterval === null || minScanInterval === '') params.push(null);
    else {
      const n = Number(minScanInterval);
      if (!Number.isFinite(n)) params.push(null);
      else params.push(Math.max(1, Math.min(1440, Math.trunc(n))));
    }
  }
  if (!fields.length) return await db.prepare(`SELECT * FROM bot_users WHERE chat_id = ?`).bind(String(chatId)).first();
  params.push(String(chatId));
  await db.prepare(`UPDATE bot_users SET ${fields.join(', ')} WHERE chat_id = ?`).bind(...params).run();
  return await db.prepare(`SELECT * FROM bot_users WHERE chat_id = ?`).bind(String(chatId)).first();
}

export async function deleteBotUser(db, chatId) {
  await db.prepare(`DELETE FROM bot_users WHERE chat_id = ?`).bind(String(chatId)).run();
}
