// src/db/backup.js
// Full D1 Backup & Restore with optional AES-256-GCM + PBKDF2-SHA256 password encryption (Web Crypto API)

import { clearHotSettingsCache, normalizeWebhookUrl } from './queries.js';
import { computeTxHash, buildCanonicalTxKey } from '../cake/parser.js';
import { encryptSecret, decryptSecret, isEncryptedSecret } from '../auth/crypto.js';

const ENCRYPTED_SETTING_KEYS = new Set(['telegram_bot_token', 'telegram_webhook_secret']);
const ALLOWED_BACKUP_TABLES = new Set([
  'app_settings',
  'cake_sources',
  'transactions',
  'bot_users',
  'share_links',
  'admin_passkeys',
  'scan_logs',
  'user_sessions',
]);
const BLOCKED_RESTORE_SETTING_PREFIXES = ['login_fail_count_', 'login_locked_until_', 'pw_change_fail_', 'pw_change_lock_', 'pk_opts_rl_'];

const BACKUP_FORMAT = 'cake-monitor-backup';
const BACKUP_VERSION = 2;
const PBKDF2_ITERATIONS = 100000;
const MIN_PBKDF2_ITERATIONS = 100000;
const MAX_PBKDF2_ITERATIONS = 100000;
const MAX_RESTORE_TOTAL_ROWS = 50000;
const HASH_CHUNK_SIZE = 50;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString('base64');
  }
  const chunks = [];
  for (let i = 0; i < arr.length; i += 8192) {
    chunks.push(String.fromCharCode.apply(null, arr.subarray(i, i + 8192)));
  }
  return btoa(chunks.join(''));
}

function base64ToBytes(b64) {
  const str = String(b64 || '');
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(str, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(str);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

async function deriveAesKey(password, saltBytes, iterations = PBKDF2_ITERATIONS) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(String(password)),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptBackupPayload(dataObj, password = '') {
  const exportedAt = new Date().toISOString();
  const pwd = String(password || '');
  if (!pwd) {
    return {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      encrypted: false,
      exported_at: exportedAt,
      data: dataObj,
    };
  }

  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const key = await deriveAesKey(pwd, salt, PBKDF2_ITERATIONS);
  const plaintext = textEncoder.encode(JSON.stringify(dataObj));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    encrypted: true,
    exported_at: exportedAt,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
  };
}

export async function decryptBackupPayload(envelope, password = '') {
  if (!envelope || typeof envelope !== 'object' || envelope.format !== BACKUP_FORMAT) {
    throw new Error('File sao lưu không đúng định dạng Cake Statement Monitor.');
  }
  if (!envelope.encrypted) {
    if (!envelope.data || typeof envelope.data !== 'object') {
      throw new Error('File sao lưu thiếu dữ liệu bên trong.');
    }
    return envelope.data;
  }

  const pwd = String(password || '');
  if (!pwd) {
    throw new Error('Bản sao lưu này có mật khẩu bảo vệ. Vui lòng nhập mật khẩu giải mã.');
  }

  try {
    if (envelope.kdf && envelope.kdf !== 'PBKDF2-SHA256') {
      throw new Error('Thuật toán KDF của bản sao lưu không được hỗ trợ.');
    }
    const salt = base64ToBytes(envelope.salt);
    const iv = base64ToBytes(envelope.iv);
    if (salt.length < 16 || iv.length !== 12) {
      throw new Error('Tham số mã hóa (salt/iv) của bản sao lưu không hợp lệ.');
    }
    const ciphertext = base64ToBytes(envelope.ciphertext);
    const iterations = envelope.iterations === undefined ? PBKDF2_ITERATIONS : Number(envelope.iterations);
    if (!Number.isInteger(iterations) || iterations < MIN_PBKDF2_ITERATIONS || iterations > MAX_PBKDF2_ITERATIONS) {
      throw new Error(`Số vòng KDF của bản sao lưu không hợp lệ (chấp nhận ${MIN_PBKDF2_ITERATIONS}–${MAX_PBKDF2_ITERATIONS}).`);
    }
    const key = await deriveAesKey(pwd, salt, iterations);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    const parsed = JSON.parse(textDecoder.decode(plainBuf));
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Dữ liệu sau giải mã không hợp lệ.');
    }
    return parsed;
  } catch (err) {
    if (err instanceof Error && (err.message.includes('Dữ liệu sau giải mã') || err.message.includes('Số vòng KDF') || err.message.includes('Thuật toán KDF') || err.message.includes('Tham số mã hóa'))) throw err;
    throw new Error('Mật khẩu giải mã không đúng hoặc file sao lưu bị hỏng.');
  }
}

async function selectAllRows(db, table) {
  if (!ALLOWED_BACKUP_TABLES.has(table)) {
    throw new Error(`Bảng sao lưu không hợp lệ: ${table}`);
  }
  const { results } = await db.prepare(`SELECT * FROM ${table}`).all();
  return results || [];
}

async function tryDecryptWithKeys(value, candidateKeys = []) {
  const raw = String(value ?? '');
  if (!raw || !isEncryptedSecret(raw)) return { ok: true, value: raw, usedKey: '' };
  const tried = new Set();
  for (const key of candidateKeys) {
    const k = String(key || '').trim();
    if (!k || tried.has(k)) continue;
    tried.add(k);
    const dec = await decryptSecret(raw, k);
    if (dec) return { ok: true, value: dec, usedKey: k };
  }
  return { ok: false, value: raw, usedKey: '' };
}

export async function createFullBackup(db, password = '', options = {}) {
  const masterSecret = String(options?.masterSecret || '').trim();
  const hasPassword = Boolean(String(password || ''));
  const [
    appSettings,
    cakeSources,
    transactions,
    botUsers,
    shareLinks,
    adminPasskeys,
    scanLogs,
    userSessions,
  ] = await Promise.all([
    selectAllRows(db, 'app_settings'),
    selectAllRows(db, 'cake_sources'),
    selectAllRows(db, 'transactions'),
    selectAllRows(db, 'bot_users'),
    selectAllRows(db, 'share_links'),
    selectAllRows(db, 'admin_passkeys'),
    selectAllRows(db, 'scan_logs'),
    selectAllRows(db, 'user_sessions'),
  ]);

  const storedAuthSecret = appSettings.find((r) => r?.key === 'auth_secret' && r?.value)?.value || '';
  const decryptKeys = [masterSecret, storedAuthSecret].filter(Boolean);

  // Only unwrap at-rest secret ciphertexts when the backup envelope itself is password-encrypted
  const [filteredAppSettings, portableCakeSources] = await Promise.all([
    Promise.all(
      appSettings
        .filter((r) => r?.key !== 'admin_initial_password_once')
        .map(async (r) => {
          if (hasPassword && ENCRYPTED_SETTING_KEYS.has(r?.key) && r?.value && isEncryptedSecret(r.value)) {
            const dec = await tryDecryptWithKeys(r.value, decryptKeys);
            return dec.ok ? { ...r, value: dec.value } : r;
          }
          return r;
        })
    ),
    Promise.all(
      cakeSources.map(async (r) => {
        if (hasPassword && r?.webhook_headers && isEncryptedSecret(r.webhook_headers)) {
          const dec = await tryDecryptWithKeys(r.webhook_headers, decryptKeys);
          return dec.ok ? { ...r, webhook_headers: dec.value } : r;
        }
        return r;
      })
    ),
  ]);

  const data = {
    app_settings: filteredAppSettings,
    cake_sources: portableCakeSources,
    transactions,
    bot_users: botUsers,
    share_links: shareLinks,
    admin_passkeys: adminPasskeys,
    scan_logs: scanLogs,
    user_sessions: userSessions,
  };

  const envelope = await encryptBackupPayload(data, password);
  return {
    envelope,
    counts: {
      app_settings: filteredAppSettings.length,
      cake_sources: portableCakeSources.length,
      transactions: transactions.length,
      bot_users: botUsers.length,
      share_links: shareLinks.length,
      admin_passkeys: adminPasskeys.length,
      scan_logs: scanLogs.length,
      user_sessions: userSessions.length,
    },
  };
}

export async function restoreFullBackup(db, envelope, password = '', options = {}) {
  const data = await decryptBackupPayload(envelope, password);
  const callerMasterSecret = String(options?.masterSecret || '').trim();

  const appSettings = Array.isArray(data.app_settings) ? data.app_settings : [];
  const cakeSources = Array.isArray(data.cake_sources) ? data.cake_sources : [];
  const transactions = Array.isArray(data.transactions) ? data.transactions : [];
  const botUsers = Array.isArray(data.bot_users) ? data.bot_users : [];
  const shareLinks = Array.isArray(data.share_links) ? data.share_links : [];
  const adminPasskeys = Array.isArray(data.admin_passkeys) ? data.admin_passkeys : [];
  const scanLogs = Array.isArray(data.scan_logs) ? data.scan_logs : [];

  const hasBackupUserSessions = Array.isArray(data.user_sessions);
  const userSessions = hasBackupUserSessions ? data.user_sessions : [];

  const totalRows =
    appSettings.length + cakeSources.length + transactions.length +
    botUsers.length + shareLinks.length + adminPasskeys.length +
    scanLogs.length + userSessions.length;
  if (totalRows > MAX_RESTORE_TOTAL_ROWS) {
    throw new Error(`Bản sao lưu vượt quá giới hạn tối đa ${MAX_RESTORE_TOTAL_ROWS} bản ghi mỗi lần phục hồi.`);
  }

  const currentAuthSecretRow = await db.prepare(`SELECT value FROM app_settings WHERE key = 'auth_secret'`).first();
  const backupAuthSecret = String(appSettings.find((r) => r && r.key === 'auth_secret' && r.value)?.value || '').trim();
  const hasBackupAuthSecret = Boolean(backupAuthSecret);
  const targetMasterSecret = callerMasterSecret || backupAuthSecret || String(currentAuthSecretRow?.value || '').trim();
  const decryptKeys = [backupAuthSecret, currentAuthSecretRow?.value, callerMasterSecret].filter(Boolean);
  let undecryptableSecrets = 0;

  // Build delete statements first; all deletes + inserts will execute atomically in a single db.batch() transaction
  const deleteStmts = [
    db.prepare(`DELETE FROM transactions`),
    db.prepare(`DELETE FROM scan_logs`),
    db.prepare(`DELETE FROM cake_sources`),
    db.prepare(`DELETE FROM bot_users`),
    db.prepare(`DELETE FROM share_links`),
    db.prepare(`DELETE FROM admin_passkeys`),
    db.prepare(`DELETE FROM webauthn_challenges`),
    db.prepare(`DELETE FROM app_settings`),
  ];
  if (hasBackupUserSessions) {
    deleteStmts.push(db.prepare(`DELETE FROM user_sessions`));
  }

  const nowSec = Math.floor(Date.now() / 1000);

  // 1. app_settings (filter invalid/transient keys & re-encrypt Telegram secrets to target server masterSecret)
  const validSettings = appSettings.filter((r) => {
    const keyName = String(r?.key || '').trim();
    if (!keyName || keyName.length > 96 || !/^[a-z0-9_.:-]+$/i.test(keyName)) return false;
    if (BLOCKED_RESTORE_SETTING_PREFIXES.some((p) => keyName.startsWith(p))) return false;
    return true;
  });
  const settingValues = await Promise.all(
    validSettings.map(async (r) => {
      const keyName = String(r.key).trim();
      let val = String(r.value ?? '');
      if (ENCRYPTED_SETTING_KEYS.has(keyName) && val && targetMasterSecret) {
        if (isEncryptedSecret(val)) {
          const dec = await tryDecryptWithKeys(val, decryptKeys);
          if (dec.ok) {
            if (dec.usedKey !== targetMasterSecret) {
              val = await encryptSecret(dec.value, targetMasterSecret);
            }
          } else {
            undecryptableSecrets += 1;
          }
        } else {
          val = await encryptSecret(val, targetMasterSecret);
        }
      }
      return {
        keyName,
        val,
        updatedAt: Number.isFinite(Number(r.updated_at)) ? Number(r.updated_at) : nowSec,
      };
    })
  );
  const settingStmt = db.prepare(`INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)`);
  const settingStmts = settingValues.map((s) => settingStmt.bind(s.keyName, s.val, s.updatedAt));
  if (!hasBackupAuthSecret && currentAuthSecretRow?.value) {
    settingStmts.push(
      db.prepare(`INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('auth_secret', ?, unixepoch())`)
        .bind(String(currentAuthSecretRow.value))
    );
  }

  // 2. cake_sources (assign compact job_no per chat_id if missing; validate webhook_url against SSRF)
  const usedByChat = new Map();
  const encodedIdBySourceId = new Map();
  const validSources = [];
  let rejectedWebhooks = 0;
  for (const r of cakeSources) {
    if (!r?.encoded_id || !r?.chat_id) continue;
    const cid = String(r.chat_id);
    if (!usedByChat.has(cid)) usedByChat.set(cid, new Set());
    const used = usedByChat.get(cid);
    let jobNo = Number.isInteger(Number(r.job_no)) && Number(r.job_no) > 0 ? Number(r.job_no) : null;
    if (!jobNo || used.has(jobNo)) {
      jobNo = 1;
      while (used.has(jobNo)) jobNo++;
    }
    used.add(jobNo);
    encodedIdBySourceId.set(Number(r.id), String(r.encoded_id));
    let safeWebhookUrl = null;
    if (r.webhook_url) {
      try {
        safeWebhookUrl = normalizeWebhookUrl(String(r.webhook_url));
      } catch {
        rejectedWebhooks += 1;
      }
    }
    validSources.push({ r, cid, jobNo, safeWebhookUrl });
  }
  const sourceHeaderVals = await Promise.all(
    validSources.map(async ({ r }) => {
      let webhookHeadersVal = r.webhook_headers ?? null;
      if (webhookHeadersVal && targetMasterSecret) {
        if (isEncryptedSecret(webhookHeadersVal)) {
          const dec = await tryDecryptWithKeys(webhookHeadersVal, decryptKeys);
          if (dec.ok) {
            if (dec.usedKey !== targetMasterSecret) {
              webhookHeadersVal = await encryptSecret(dec.value, targetMasterSecret);
            }
          } else {
            undecryptableSecrets += 1;
          }
        } else {
          webhookHeadersVal = await encryptSecret(String(webhookHeadersVal), targetMasterSecret);
        }
      }
      return webhookHeadersVal;
    })
  );
  const sourceStmt = db.prepare(`
        INSERT INTO cake_sources (
          id, job_no, code, chat_id, chat_type, chat_title, encoded_id, source_url, alias_name,
          owner_name, account_id, balance, total_income, total_expense,
          notify_type, min_amount, notify_enabled, scan_interval_minutes, notify_chat_ids,
          is_active, is_initial_sync, backfill_cursor, backfill_done,
          last_scan_at, last_error, consecutive_errors, webhook_url, webhook_headers,
          last_webhook_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
  const sourceStmts = validSources.map(({ r, cid, jobNo, safeWebhookUrl }, idx) =>
    sourceStmt.bind(
      Number(r.id),
      jobNo,
      r.code ?? null,
      cid,
      String(r.chat_type || 'private'),
      r.chat_title ?? null,
      String(r.encoded_id),
      String(r.source_url || `https://statement.cake.vn/view?encoded_id=${r.encoded_id}`),
      r.alias_name ?? null,
      r.owner_name ?? null,
      r.account_id ?? null,
      Number.isFinite(Number(r.balance)) ? Number(r.balance) : 0,
      Number.isFinite(Number(r.total_income)) ? Number(r.total_income) : 0,
      Number.isFinite(Number(r.total_expense)) ? Number(r.total_expense) : 0,
      ['all', 'income', 'expense'].includes(String(r.notify_type)) ? String(r.notify_type) : 'all',
      Number.isFinite(Number(r.min_amount)) ? Number(r.min_amount) : 0,
      Number(r.notify_enabled ?? 1) ? 1 : 0,
      Number.isFinite(Number(r.scan_interval_minutes)) && Number(r.scan_interval_minutes) >= 1 ? Number(r.scan_interval_minutes) : 5,
      r.notify_chat_ids ?? null,
      Number(r.is_active ?? 1) ? 1 : 0,
      Number(r.is_initial_sync ?? 0) ? 1 : 0,
      r.backfill_cursor ?? null,
      Number(r.backfill_done ?? 0) ? 1 : 0,
      r.last_scan_at ?? null,
      r.last_error ?? null,
      Number.isFinite(Number(r.consecutive_errors)) ? Number(r.consecutive_errors) : 0,
      safeWebhookUrl,
      sourceHeaderVals[idx],
      r.last_webhook_status ?? null,
      Number.isFinite(Number(r.created_at)) ? Number(r.created_at) : nowSec,
      Number.isFinite(Number(r.updated_at)) ? Number(r.updated_at) : nowSec
    )
  );

  // 3. transactions (dedupe synchronously via canonical key; SHA-256 only kept rows in chunks of 50)
  const dedupedTxMap = new Map();
  let dedupedTransactionsCount = 0;
  for (const r of transactions) {
    if (!r?.source_id || !r?.tx_hash) continue;
    const sourceId = Number(r.source_id);
    const encId = encodedIdBySourceId.get(sourceId) || String(sourceId);
    const canonKey = r.tx_time_str
      ? buildCanonicalTxKey(encId, {
          time: r.tx_time_str,
          amount: Number(r.amount || 0),
          title: r.title ?? '',
          description: r.description ?? '',
          detail: r.detail ?? '',
        })
      : String(r.tx_hash);
    const key = `${sourceId}|${canonKey}`;
    const existing = dedupedTxMap.get(key);
    if (!existing) {
      dedupedTxMap.set(key, { row: r, encId });
    } else {
      dedupedTransactionsCount += 1;
      const existingHasNote = Boolean(String(existing.row?.note || '').trim());
      const currentHasNote = Boolean(String(r?.note || '').trim());
      const preferCurrent =
        (!existingHasNote && currentHasNote) ||
        (existingHasNote === currentHasNote && Number(r.id || 0) < Number(existing.row.id || 0));
      if (preferCurrent) {
        dedupedTxMap.set(key, { row: r, encId });
      }
    }
  }

  const keptTxEntries = [...dedupedTxMap.values()];
  const keptTxHashes = new Array(keptTxEntries.length);
  for (let i = 0; i < keptTxEntries.length; i += HASH_CHUNK_SIZE) {
    const end = Math.min(keptTxEntries.length, i + HASH_CHUNK_SIZE);
    const chunkPromises = [];
    for (let j = i; j < end; j++) {
      const { row: r, encId } = keptTxEntries[j];
      if (r.tx_time_str) {
        chunkPromises.push(
          computeTxHash(encId, {
            time: r.tx_time_str,
            amount: Number(r.amount || 0),
            title: r.title ?? '',
            description: r.description ?? '',
            detail: r.detail ?? '',
          })
        );
      } else {
        chunkPromises.push(Promise.resolve(String(r.tx_hash)));
      }
    }
    const chunkResults = await Promise.all(chunkPromises);
    for (let k = 0; k < chunkResults.length; k++) {
      keptTxHashes[i + k] = chunkResults[k];
    }
  }

  const txStmt = db.prepare(`
        INSERT OR IGNORE INTO transactions (
          id, source_id, chat_id, tx_hash, title, description, detail,
          amount, tx_type, tx_time_str, tx_timestamp, is_refund, notified, note, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
  const txStmts = keptTxEntries.map(({ row: r }, idx) =>
    txStmt.bind(
      Number(r.id),
      Number(r.source_id),
      String(r.chat_id || ''),
      keptTxHashes[idx],
      String(r.title || 'Giao dịch'),
      r.description ?? null,
      r.detail ?? null,
      Number(r.amount || 0),
      String(r.tx_type || 'expense'),
      String(r.tx_time_str || ''),
      Number(r.tx_timestamp || 0),
      Number(r.is_refund || 0),
      Number(r.notified || 0),
      r.note ?? null,
      Number(r.created_at || nowSec)
    )
  );

  // 4. bot_users (preserve password_hash)
  const userStmt = db.prepare(`
        INSERT OR REPLACE INTO bot_users (
          chat_id, user_id, username, full_name, chat_type, chat_title,
          is_blocked, note, max_sources, min_scan_interval, last_command,
          password_hash, first_seen_at, last_seen_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
  const userStmts = [];
  for (const r of botUsers) {
    if (!r?.chat_id) continue;
    userStmts.push(
      userStmt.bind(
        String(r.chat_id),
        r.user_id ?? null,
        r.username ?? null,
        r.full_name ?? null,
        String(r.chat_type || 'private'),
        r.chat_title ?? null,
        Number(r.is_blocked || 0) ? 1 : 0,
        r.note ?? null,
        r.max_sources ?? null,
        r.min_scan_interval ?? null,
        r.last_command ?? null,
        r.password_hash ? String(r.password_hash) : null,
        Number.isFinite(Number(r.first_seen_at)) ? Number(r.first_seen_at) : nowSec,
        Number.isFinite(Number(r.last_seen_at)) ? Number(r.last_seen_at) : nowSec
      )
    );
  }

  // 5. share_links (validate http(s) scheme only)
  const shareStmt = db.prepare(`
        INSERT OR REPLACE INTO share_links (
          id, created_by_chat_id, created_by_role, created_by_name, created_from,
          title, source_ids, share_url, alias, expires_at, revoked, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
  const shareStmts = [];
  for (const r of shareLinks) {
    if (!r?.id || !r?.share_url) continue;
    let safeShareUrl = '';
    try {
      const parsed = new URL(String(r.share_url));
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
      safeShareUrl = parsed.toString();
    } catch {
      continue;
    }
    shareStmts.push(
      shareStmt.bind(
        String(r.id),
        String(r.created_by_chat_id || 'admin'),
        String(r.created_by_role || 'admin'),
        r.created_by_name ? String(r.created_by_name) : null,
        r.created_from ? String(r.created_from) : null,
        String(r.title || 'Public Dashboard'),
        String(r.source_ids || 'all'),
        safeShareUrl,
        r.alias ? String(r.alias).trim().toLowerCase() : null,
        Number.isFinite(Number(r.expires_at)) ? Number(r.expires_at) : 0,
        Number(r.revoked || 0) ? 1 : 0,
        Number.isFinite(Number(r.created_at)) ? Number(r.created_at) : nowSec
      )
    );
  }

  // 6. admin_passkeys
  const pkStmt = db.prepare(`
        INSERT OR REPLACE INTO admin_passkeys (
          id, name, rp_id, public_key_jwk, algorithm, sign_count,
          transports, created_at, last_used_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
  const pkStmts = [];
  for (const r of adminPasskeys) {
    if (!r?.id || !r?.public_key_jwk) continue;
    pkStmts.push(
      pkStmt.bind(
        String(r.id),
        String(r.name || 'Passkey'),
        String(r.rp_id || ''),
        String(r.public_key_jwk),
        Number(r.algorithm || -7),
        Number(r.sign_count || 0),
        r.transports ?? null,
        Number(r.created_at || nowSec),
        r.last_used_at ?? null
      )
    );
  }

  // 7. scan_logs
  const logStmt = db.prepare(`
        INSERT INTO scan_logs (id, source_id, log_type, status, new_tx_count, duration_ms, error_message, scanned_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
  const logStmts = [];
  for (const r of scanLogs) {
    if (!r?.source_id) continue;
    logStmts.push(
      logStmt.bind(
        Number(r.id),
        Number(r.source_id),
        String(r.log_type || 'scan'),
        String(r.status || 'success'),
        Number(r.new_tx_count || 0),
        r.duration_ms ?? null,
        r.error_message ?? null,
        Number(r.scanned_at || r.created_at || nowSec)
      )
    );
  }

  // 8. user_sessions (optional for backwards compatibility with older backups)
  const sessionStmts = [];
  if (hasBackupUserSessions) {
    const sessionStmt = db.prepare(`
          INSERT OR REPLACE INTO user_sessions (
            jti, role, chat_id, auth_method, device_label, user_agent,
            ip_address, last_activity_at, expires_at, revoked, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
    for (const r of userSessions) {
      if (!r?.jti || !r?.role || !r?.chat_id) continue;
      sessionStmts.push(
        sessionStmt.bind(
          String(r.jti),
          String(r.role),
          String(r.chat_id),
          String(r.auth_method || 'password'),
          r.device_label ?? null,
          r.user_agent ?? null,
          r.ip_address ?? null,
          Number(r.last_activity_at || nowSec),
          Number(r.expires_at || nowSec),
          Number(r.revoked || 0),
          Number(r.created_at || nowSec)
        )
      );
    }
  }

  const allStatements = [
    ...deleteStmts,
    ...settingStmts,
    ...sourceStmts,
    ...txStmts,
    ...userStmts,
    ...shareStmts,
    ...pkStmts,
    ...logStmts,
    ...sessionStmts,
  ];
  await db.batch(allStatements);
  clearHotSettingsCache();

  return {
    counts: {
      app_settings: settingStmts.length,
      cake_sources: sourceStmts.length,
      transactions: txStmts.length,
      deduped_transactions: dedupedTransactionsCount,
      bot_users: userStmts.length,
      share_links: shareStmts.length,
      admin_passkeys: pkStmts.length,
      scan_logs: logStmts.length,
      user_sessions: sessionStmts.length,
      undecryptable_secrets: undecryptableSecrets,
      rejected_webhooks: rejectedWebhooks,
    },
  };
}
