/**
 * Cake Statement Monitor — Local / Docker Node.js Server Adapter
 *
 * Chạy nguyên bản mã nguồn Cloudflare Worker (`src/index.js`) trên Node.js 22+
 * bằng SQLite tích hợp (`node:sqlite`), không cần chỉnh sửa bất kỳ file nào trong `src/`.
 *
 * Biến môi trường hỗ trợ (tất cả đều tùy chọn):
 * - PORT                 : Cổng HTTP lắng nghe (mặc định: 8787)
 * - HOST                 : Địa chỉ bind (mặc định: 0.0.0.0)
 * - DB_PATH              : Đường dẫn file SQLite (mặc định: ./data/cake_monitor.db)
 * - PUBLIC_URL           : URL công khai khi chạy sau reverse proxy/tunnel (vd: https://cake.example.com)
 * - AUTH_SECRET          : Chuỗi bí mật ký phiên (bỏ trống sẽ tự sinh & lưu trong SQLite)
 * - ADMIN_PASSWORD       : Mật khẩu Admin khởi tạo (bỏ trống sẽ tự sinh & in ra server log)
 * - ENABLE_CRON          : Bật/tắt bộ quét định kỳ (mặc định: true; đặt "false" hoặc "0" để tắt)
 * - CRON_INTERVAL_SECONDS: Chu kỳ kích hoạt scheduled() tính bằng giây (mặc định: 60)
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from './src/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAX_TRANSPORT_BODY_BYTES = 16 * 1024 * 1024; // 16 MB (cao hơn mức 10 MB của /api/admin/restore để worker trả 413 chuẩn)

function normalizeBindParam(val) {
  if (val === undefined) return null;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'bigint') return Number(val);
  return val;
}

function isReadStatement(sql) {
  const trimmed = String(sql || '').trim();
  if (/^(SELECT|PRAGMA|WITH|EXPLAIN)\b/i.test(trimmed)) return true;
  if (/\bRETURNING\b/i.test(trimmed)) return true;
  return false;
}

/**
 * Bọc `DatabaseSync` (node:sqlite) thành giao diện tương thích Cloudflare D1
 * (`.prepare().bind().first()/.all()/.run()`, `.batch()`, `.exec()`).
 */
export function createD1Shim(sqliteDb) {
  function makeStmt(sql, boundParams = []) {
    const stmtApi = {
      _sql: sql,
      _params: boundParams,
      bind(...params) {
        return makeStmt(sql, params.map(normalizeBindParam));
      },
      async first(colName) {
        const prepared = sqliteDb.prepare(sql);
        const row = prepared.get(...boundParams);
        if (!row) return null;
        if (colName !== undefined) {
          return Object.prototype.hasOwnProperty.call(row, colName) ? row[colName] : null;
        }
        return row;
      },
      async all() {
        const prepared = sqliteDb.prepare(sql);
        const rows = prepared.all(...boundParams);
        return {
          success: true,
          results: Array.isArray(rows) ? rows : [],
          meta: { changes: 0, last_row_id: 0 },
        };
      },
      async run() {
        const prepared = sqliteDb.prepare(sql);
        const info = prepared.run(...boundParams);
        return {
          success: true,
          results: [],
          meta: {
            changes: Number(info?.changes || 0),
            last_row_id: Number(info?.lastInsertRowid || 0),
          },
        };
      },
      _execSync() {
        const prepared = sqliteDb.prepare(sql);
        if (isReadStatement(sql)) {
          const rows = prepared.all(...boundParams);
          return {
            success: true,
            results: Array.isArray(rows) ? rows : [],
            meta: { changes: 0, last_row_id: 0 },
          };
        }
        const info = prepared.run(...boundParams);
        return {
          success: true,
          results: [],
          meta: {
            changes: Number(info?.changes || 0),
            last_row_id: Number(info?.lastInsertRowid || 0),
          },
        };
      },
    };
    return stmtApi;
  }

  return {
    prepare(sql) {
      return makeStmt(sql, []);
    },
    async batch(statements) {
      if (!Array.isArray(statements) || statements.length === 0) return [];
      const results = [];
      sqliteDb.exec('BEGIN IMMEDIATE');
      try {
        for (const stmt of statements) {
          results.push(stmt._execSync());
        }
        sqliteDb.exec('COMMIT');
        return results;
      } catch (err) {
        try {
          sqliteDb.exec('ROLLBACK');
        } catch {}
        throw err;
      }
    },
    async exec(sql) {
      sqliteDb.exec(sql);
      return { count: 1, duration: 0 };
    },
  };
}

/**
 * Tách câu lệnh SQL đơn giản theo dấu `;` (bỏ qua chú thích dòng `--`).
 */
function splitSqlStatements(sqlText) {
  const cleaned = String(sqlText || '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  return cleaned
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Tự động chạy các file `migrations/*.sql` chưa áp dụng.
 * Tương thích cả DB mới tinh lẫn file SQLite copy từ Cloudflare D1 (đã có sẵn cột/bảng).
 */
export function runMigrations(sqliteDb, migrationsDir) {
  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS _local_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  if (!fs.existsSync(migrationsDir)) return [];

  const applied = new Set(
    sqliteDb
      .prepare('SELECT name FROM _local_migrations')
      .all()
      .map((r) => String(r.name))
  );

  // Nếu file SQLite đã chạy qua `wrangler d1 migrations apply`, đồng bộ tên migration cũ
  const hasD1Table = sqliteDb
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='d1_migrations'")
    .get();
  if (hasD1Table) {
    for (const row of sqliteDb.prepare('SELECT name FROM d1_migrations').all()) {
      applied.add(String(row.name));
    }
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const newlyApplied = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const fullPath = path.join(migrationsDir, file);
    const sqlText = fs.readFileSync(fullPath, 'utf8');
    const statements = splitSqlStatements(sqlText);

    sqliteDb.exec('BEGIN IMMEDIATE');
    try {
      for (const stmtSql of statements) {
        try {
          sqliteDb.exec(stmtSql);
        } catch (err) {
          const msg = String(err?.message || err);
          // Bỏ qua lỗi trùng cột/bảng nếu file DB đã được nâng cấp một phần trước đó
          if (/duplicate column name|already exists/i.test(msg)) {
            continue;
          }
          throw err;
        }
      }
      sqliteDb.prepare('INSERT OR IGNORE INTO _local_migrations (name) VALUES (?)').run(file);
      sqliteDb.exec('COMMIT');
      newlyApplied.push(file);
    } catch (err) {
      try {
        sqliteDb.exec('ROLLBACK');
      } catch {}
      throw new Error(`Migration ${file} thất bại: ${err?.message || err}`);
    }
  }
  return newlyApplied;
}

/**
 * Dựng URL chuẩn cho Web Request, ưu tiên `PUBLIC_URL` hoặc header từ reverse proxy.
 */
export function buildRequestUrl(req, publicUrl = '', fallbackPort = 8787) {
  const rawPath = req?.url || '/';
  if (publicUrl) {
    const base = String(publicUrl).trim().replace(/\/+$/, '');
    return `${base}${rawPath.startsWith('/') ? rawPath : `/${rawPath}`}`;
  }
  const trustProxy = ['1', 'true', 'yes'].includes(String(process.env.TRUST_PROXY || '').toLowerCase());
  const xfProto = trustProxy ? String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim() : '';
  const proto = xfProto === 'https' || xfProto === 'http' ? xfProto : 'http';
  const xfHost = trustProxy ? String(req?.headers?.['x-forwarded-host'] || '').split(',')[0].trim() : '';
  const rawHost = xfHost || req?.headers?.host || `localhost:${fallbackPort}`;
  const host = /^[a-z0-9._:\[\]-]+$/i.test(String(rawHost)) ? String(rawHost) : `localhost:${fallbackPort}`;
  return `${proto}://${host}${rawPath.startsWith('/') ? rawPath : `/${rawPath}`}`;
}

function readNodeRequestBody(req, maxBytes = MAX_TRANSPORT_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error('Payload Too Large');
        err.statusCode = 413;
        req.destroy();
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function startServer() {
  const { DatabaseSync } = await import('node:sqlite');

  const port = Math.max(1, Number(process.env.PORT || 8787));
  const host = process.env.HOST || '0.0.0.0';
  const dbPath = path.resolve(process.env.DB_PATH || path.join(__dirname, 'data', 'cake_monitor.db'));
  const publicUrl = String(process.env.PUBLIC_URL || '').trim();
  const enableCron = !['0', 'false', 'no', 'off'].includes(String(process.env.ENABLE_CRON ?? 'true').toLowerCase());
  const cronIntervalSec = Math.max(15, Number(process.env.CRON_INTERVAL_SECONDS || 60));

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const sqliteDb = new DatabaseSync(dbPath);
  const desiredJournalMode = String(process.env.SQLITE_JOURNAL_MODE || 'WAL').trim().toUpperCase();
  try {
    sqliteDb.exec(`PRAGMA journal_mode = ${desiredJournalMode === 'DELETE' || desiredJournalMode === 'TRUNCATE' || desiredJournalMode === 'OFF' ? desiredJournalMode : 'WAL'};`);
  } catch (err) {
    console.warn(`[cake-monitor] Không thể bật SQLite journal_mode=${desiredJournalMode} (${err?.message || err}), tự động chuyển sang DELETE.`);
    sqliteDb.exec('PRAGMA journal_mode = DELETE;');
  }
  sqliteDb.exec('PRAGMA foreign_keys = ON;');
  sqliteDb.exec('PRAGMA busy_timeout = 5000;');

  const appliedMigrations = runMigrations(sqliteDb, path.join(__dirname, 'migrations'));
  if (appliedMigrations.length > 0) {
    console.log(`[cake-monitor] Đã áp dụng migration: ${appliedMigrations.join(', ')}`);
  }

  const env = {
    DB: createD1Shim(sqliteDb),
    AUTH_SECRET: process.env.AUTH_SECRET || '',
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || '',
    PUBLIC_URL: publicUrl,
  };

  const pendingTasks = new Set();
  const ctx = {
    waitUntil(promise) {
      const p = Promise.resolve(promise)
        .catch((err) => console.error('[cake-monitor] Lỗi nền waitUntil:', err))
        .finally(() => pendingTasks.delete(p));
      pendingTasks.add(p);
    },
    passThroughOnException() {},
  };

  const server = http.createServer(async (req, res) => {
    try {
      // Healthcheck nội bộ cho Docker / orchestrator (không can thiệp src/index.js)
      if (req.method === 'GET' && (req.url === '/healthz' || req.url === '/healthz/')) {
        sqliteDb.prepare('SELECT 1 AS ok').get();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, mode: 'docker-node', db: 'ok' }));
        return;
      }

      const fullUrl = buildRequestUrl(req, publicUrl, port);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers || {})) {
        if (v === undefined) continue;
        if (Array.isArray(v)) {
          for (const item of v) headers.append(k, item);
        } else {
          headers.set(k, v);
        }
      }
      if (!headers.has('x-forwarded-for') && req.socket?.remoteAddress) {
        headers.set('x-forwarded-for', req.socket.remoteAddress);
      }

      const method = (req.method || 'GET').toUpperCase();
      let bodyBuf;
      if (method !== 'GET' && method !== 'HEAD') {
        bodyBuf = await readNodeRequestBody(req);
      }

      const webReq = new Request(fullUrl, {
        method,
        headers,
        body: bodyBuf && bodyBuf.length > 0 ? bodyBuf : undefined,
      });

      const webRes = await worker.fetch(webReq, env, ctx);
      const isHttps = fullUrl.startsWith('https://');

      const outHeaders = {};
      webRes.headers.forEach((value, key) => {
        // Không gửi HSTS khi chạy HTTP thuần local
        if (!isHttps && key.toLowerCase() === 'strict-transport-security') return;
        outHeaders[key] = value;
      });
      if (typeof webRes.headers.getSetCookie === 'function') {
        const cookies = webRes.headers.getSetCookie();
        if (cookies.length > 0) outHeaders['set-cookie'] = cookies;
      }

      res.writeHead(webRes.status, outHeaders);
      if (method === 'HEAD') {
        res.end();
        return;
      }
      const arrBuf = await webRes.arrayBuffer();
      res.end(Buffer.from(arrBuf));
    } catch (err) {
      if (err?.statusCode === 413) {
        res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Payload quá lớn.' }));
        return;
      }
      console.error('[cake-monitor] Lỗi xử lý HTTP:', err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Lỗi máy chủ nội bộ.' }));
      } else {
        res.end();
      }
    }
  });

  let cronTimer = null;
  let cronRunning = false;
  if (enableCron && typeof worker.scheduled === 'function') {
    const runCronTick = async () => {
      if (cronRunning) return;
      cronRunning = true;
      try {
        await worker.scheduled({ cron: '* * * * *', scheduledTime: Date.now() }, env, ctx);
      } catch (err) {
        console.error('[cake-monitor] Lỗi cron định kỳ:', err);
      } finally {
        cronRunning = false;
      }
    };
    cronTimer = setInterval(runCronTick, cronIntervalSec * 1000);
    cronTimer.unref?.();
    console.log(`[cake-monitor] Bộ quét định kỳ đã bật (mỗi ${cronIntervalSec} giây).`);
  } else {
    console.log('[cake-monitor] Bộ quét định kỳ đang TẮT (ENABLE_CRON=false).');
  }

  server.listen(port, host, () => {
    console.log(`[cake-monitor] Đang lắng nghe tại http://${host}:${port} (SQLite: ${dbPath})`);
    if (publicUrl) {
      console.log(`[cake-monitor] Public URL: ${publicUrl}`);
    }
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[cake-monitor] Nhận tín hiệu ${signal}, đang dừng an toàn...`);
    if (cronTimer) clearInterval(cronTimer);
    await new Promise((resolve) => server.close(resolve));
    if (pendingTasks.size > 0) {
      await Promise.race([
        Promise.allSettled([...pendingTasks]),
        new Promise((resolve) => setTimeout(resolve, 5000)),
      ]);
    }
    try {
      sqliteDb.close();
    } catch {}
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  startServer().catch((err) => {
    console.error('[cake-monitor] Không thể khởi động máy chủ:', err);
    process.exit(1);
  });
}
