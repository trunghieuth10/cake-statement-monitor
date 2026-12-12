// src/db/queries.js

let schemaReadyPromise = null;

export function resetSchemaCache() {
  schemaReadyPromise = null;
}

export function clampScanInterval(minutes, fallback = 5) {
  const n = Math.trunc(Number(minutes));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(1440, n);
}

export async function ensureSchema(db) {
  if (!db) return;
  if (schemaReadyPromise) return schemaReadyPromise;

  schemaReadyPromise = (async () => {
    try {
      await db.batch([
        db.prepare(`CREATE TABLE IF NOT EXISTS cake_sources (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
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
          is_active INTEGER NOT NULL DEFAULT 1,
          is_initial_sync INTEGER NOT NULL DEFAULT 1,
          backfill_cursor TEXT,
          backfill_done INTEGER NOT NULL DEFAULT 0,
          last_scan_at INTEGER,
          last_error TEXT,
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
          last_activity_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          revoked INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL DEFAULT (unixepoch())
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS scan_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          source_id INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'success',
          new_tx_count INTEGER NOT NULL DEFAULT 0,
          duration_ms INTEGER,
          error_message TEXT,
          scanned_at INTEGER NOT NULL DEFAULT (unixepoch()),
          FOREIGN KEY (source_id) REFERENCES cake_sources(id) ON DELETE CASCADE
        )`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_cake_sources_active ON cake_sources (is_active, last_scan_at)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_cake_sources_chat ON cake_sources (chat_id, is_active)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_tx_chat_time ON transactions (chat_id, tx_timestamp DESC)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_tx_source_time ON transactions (source_id, tx_timestamp DESC)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_tx_source_type_time ON transactions (source_id, tx_type, tx_timestamp DESC)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_tx_hash ON transactions (tx_hash)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_scan_logs_source_time ON scan_logs (source_id, scanned_at DESC)`),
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

      const { results: txCols } = await db.prepare(`PRAGMA table_info(transactions)`).all();
      const txColNames = new Set((txCols || []).map((c) => c.name));
      if (!txColNames.has('note')) {
        await db.prepare(`ALTER TABLE transactions ADD COLUMN note TEXT`).run();
      }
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
}) {
  const interval = clampScanInterval(scanIntervalMinutes, 5);
  const notifyFlag = notifyEnabled === false || notifyEnabled === 0 ? 0 : 1;

  const sql = `
    INSERT INTO cake_sources (
      chat_id, chat_type, chat_title, encoded_id, source_url,
      alias_name, owner_name, account_id, balance, total_income, total_expense,
      notify_type, min_amount, notify_enabled, scan_interval_minutes, is_active, is_initial_sync
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)
    ON CONFLICT (chat_id, encoded_id) DO UPDATE SET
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
      is_active             = 1,
      last_error            = NULL,
      updated_at            = unixepoch()
    RETURNING *;
  `;

  return await db
    .prepare(sql)
    .bind(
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
      interval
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
        ORDER BY COALESCE(last_scan_at, 0) ASC, id ASC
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
      ORDER BY COALESCE(last_scan_at, 0) ASC, id ASC
      LIMIT ?
    `)
    .bind(limit)
    .all();
  return results || [];
}

export async function getSourcesByChat(db, chatId) {
  const { results } = await db
    .prepare(`
      SELECT s.*, (SELECT COUNT(*) FROM transactions t WHERE t.source_id = s.id) AS tx_count
      FROM cake_sources s
      WHERE s.chat_id = ?
      ORDER BY s.is_active DESC, s.created_at DESC
    `)
    .bind(String(chatId))
    .all();
  return results || [];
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
      last_scan_at    = unixepoch(),
      last_error      = ?,
      updated_at      = unixepoch()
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
      Number(sourceId)
    )
    .run();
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
        inserted.push(chunk[idx]);
      }
    });
  }

  return inserted;
}

export async function markTransactionsNotifiedByHashes(db, sourceId, txHashes) {
  if (!txHashes || !txHashes.length) return;
  const stmt = db.prepare(`UPDATE transactions SET notified = 1 WHERE source_id = ? AND tx_hash = ?`);
  const stmts = txHashes.map((h) => stmt.bind(Number(sourceId), h));
  await runInBatches(db, stmts);
}

export async function insertScanLog(db, {
  sourceId,
  status = 'success',
  newTxCount = 0,
  durationMs = null,
  errorMessage = null,
}) {
  return await db
    .prepare(`
      INSERT INTO scan_logs (source_id, status, new_tx_count, duration_ms, error_message)
      VALUES (?, ?, ?, ?, ?)
    `)
    .bind(Number(sourceId), status, newTxCount, durationMs, errorMessage)
    .run();
}

export async function getPeriodReportStats(db, chatId, startTs) {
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

export async function getDailySeriesForChat(db, chatId, startTs) {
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
  const pattern = `%${String(keyword || '').trim().toLowerCase()}%`;
  const { results } = await db
    .prepare(`
      SELECT t.*, s.alias_name AS source_name
      FROM transactions t
      LEFT JOIN cake_sources s ON s.id = t.source_id
      WHERE t.chat_id = ?
        AND (LOWER(COALESCE(t.description, '')) LIKE ? OR LOWER(COALESCE(t.detail, '')) LIKE ?)
      ORDER BY t.tx_timestamp DESC, t.id DESC
      LIMIT ?
    `)
    .bind(String(chatId), pattern, pattern, limit)
    .all();
  return results || [];
}

export async function getTransactionsForExport(db, chatId, startTs = 0) {
  const { results } = await db
    .prepare(`
      SELECT t.id, t.tx_time_str, t.source_id, s.alias_name AS source_name,
             t.tx_type, t.amount, t.description, t.detail
      FROM transactions t
      LEFT JOIN cake_sources s ON s.id = t.source_id
      WHERE t.chat_id = ? AND t.tx_timestamp >= ?
      ORDER BY t.tx_timestamp DESC, t.id DESC
    `)
    .bind(String(chatId), Number(startTs))
    .all();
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

export async function getSetting(db, key) {
  const row = await db.prepare(`SELECT value FROM app_settings WHERE key = ?`).bind(key).first();
  return row ? row.value : null;
}

export async function setSetting(db, key, value) {
  return await db
    .prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, unixepoch()) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = unixepoch()`)
    .bind(key, String(value))
    .run();
}

export async function getAllSources(db) {
  const { results } = await db
    .prepare(`
      SELECT s.*, (SELECT COUNT(*) FROM transactions t WHERE t.source_id = s.id) AS tx_count
      FROM cake_sources s
      ORDER BY s.is_active DESC, s.created_at DESC
    `)
    .all();
  return results || [];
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
}) {
  const fields = [];
  const params = [];
  if (aliasName !== undefined) { fields.push('alias_name = ?'); params.push(aliasName); }
  if (notifyType !== undefined && ['all', 'income', 'expense'].includes(notifyType)) { fields.push('notify_type = ?'); params.push(notifyType); }
  if (minAmount !== undefined) { fields.push('min_amount = ?'); params.push(Math.max(0, Math.trunc(Number(minAmount) || 0))); }
  if (isActive !== undefined) { fields.push('is_active = ?'); params.push(isActive ? 1 : 0); }
  if (notifyEnabled !== undefined) { fields.push('notify_enabled = ?'); params.push(notifyEnabled ? 1 : 0); }
  if (scanIntervalMinutes !== undefined) { fields.push('scan_interval_minutes = ?'); params.push(clampScanInterval(scanIntervalMinutes, 5)); }
  if (chatId !== undefined && String(chatId).trim()) { fields.push('chat_id = ?'); params.push(String(chatId).trim()); }
  if (!fields.length) return null;
  fields.push('updated_at = unixepoch()');
  params.push(Number(sourceId));
  return await db.prepare(`UPDATE cake_sources SET ${fields.join(', ')} WHERE id = ? RETURNING *;`).bind(...params).first();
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

export const SESSION_IDLE_TIMEOUT_SEC = 300; // 5 phút không hoạt động tự hết hạn

export async function createSession(db, { jti, role, chatId, expiresAt, nowSec = Math.floor(Date.now() / 1000) }) {
  if (!db || !jti) return null;
  await db
    .prepare(`DELETE FROM user_sessions WHERE expires_at <= ? OR (revoked = 1 AND last_activity_at < ?)`)
    .bind(nowSec, nowSec - 86400)
    .run()
    .catch(() => {});

  return await db
    .prepare(`
      INSERT INTO user_sessions (jti, role, chat_id, last_activity_at, expires_at, revoked)
      VALUES (?, ?, ?, ?, ?, 0)
      ON CONFLICT(jti) DO UPDATE SET
        last_activity_at = excluded.last_activity_at,
        expires_at = excluded.expires_at,
        revoked = 0
    `)
    .bind(String(jti), String(role || 'chat'), String(chatId), nowSec, Number(expiresAt))
    .run();
}

export async function validateAndTouchSession(db, jti, nowSec = Math.floor(Date.now() / 1000)) {
  if (!db || !jti) return { valid: false, error: 'Missing session' };
  const row = await db
    .prepare(`SELECT jti, role, chat_id, last_activity_at, expires_at, revoked FROM user_sessions WHERE jti = ?`)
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
  if ((nowSec - Number(row.last_activity_at)) > SESSION_IDLE_TIMEOUT_SEC) {
    await db.prepare(`UPDATE user_sessions SET revoked = 1 WHERE jti = ?`).bind(String(jti)).run().catch(() => {});
    return { valid: false, error: 'Phiên đã tự hết hạn sau 5 phút không hoạt động.' };
  }

  await db
    .prepare(`UPDATE user_sessions SET last_activity_at = ? WHERE jti = ?`)
    .bind(nowSec, String(jti))
    .run();

  return { valid: true, session: row };
}

export async function revokeSession(db, jti) {
  if (!db || !jti) return null;
  return await db
    .prepare(`UPDATE user_sessions SET revoked = 1 WHERE jti = ?`)
    .bind(String(jti))
    .run();
}

export async function getSourcesByEncodedId(db, encodedId) {
  const { results } = await db
    .prepare(`SELECT * FROM cake_sources WHERE encoded_id = ? AND is_active = 1 ORDER BY id ASC`)
    .bind(String(encodedId))
    .all();
  return results || [];
}
