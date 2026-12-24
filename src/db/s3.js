// src/db/s3.js
// Pure JS + Web Crypto API AWS Signature v4 client for Cloudflare R2 & S3-compatible storage.
// Works identically on Cloudflare Workers and Node.js 22+ (server.mjs / Docker) with zero dependencies.

const textEncoder = new TextEncoder();

export const DEFAULT_R2_MAX_BACKUPS = 10;
export const DEFAULT_R2_INTERVAL_HOURS = 24;
export const VALID_R2_INTERVAL_HOURS = new Set([0, 6, 12, 24, 72, 168]);
export const R2_CONFIG_SETTING_KEY = 'r2_s3_config';
export const R2_LAST_BACKUP_AT_KEY = 'r2_s3_last_backup_at';
export const R2_LAST_STATUS_KEY = 'r2_s3_last_status';

function toHex(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = '';
  for (let i = 0; i < arr.length; i++) {
    out += arr[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function sha256Hex(data) {
  const bytes = typeof data === 'string' ? textEncoder.encode(data) : data;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return toHex(digest);
}

async function hmacSha256(keyData, message) {
  const rawKey = typeof keyData === 'string' ? textEncoder.encode(keyData) : keyData;
  const key = await crypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(message));
  return new Uint8Array(sig);
}

function encodeRfc3986(str) {
  return encodeURIComponent(String(str)).replace(/[!'()*]/g, (c) =>
    '%' + c.charCodeAt(0).toString(16).toUpperCase()
  );
}

function encodeS3Path(pathname) {
  return String(pathname || '/')
    .split('/')
    .map((seg) => encodeRfc3986(seg))
    .join('/');
}

function isBlockedHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) {
    const parts = h.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export function validateS3Endpoint(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) throw new Error('Vui lòng nhập Endpoint URL của R2/S3.');
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error('Endpoint URL R2/S3 không hợp lệ.');
  }
  if (url.protocol !== 'https:') {
    throw new Error('Endpoint R2/S3 bắt buộc dùng https://.');
  }
  if (url.username || url.password) {
    throw new Error('Endpoint R2/S3 không được chứa thông tin đăng nhập (userinfo).');
  }
  if (isBlockedHost(url.hostname)) {
    throw new Error('Endpoint R2/S3 không được trỏ tới địa chỉ nội bộ.');
  }
  return url.origin;
}

export function normalizeS3Bucket(rawBucket) {
  const bucket = String(rawBucket || '').trim();
  if (!bucket || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/i.test(bucket)) {
    throw new Error('Tên bucket R2/S3 không hợp lệ (3–63 ký tự chữ, số, dấu chấm hoặc gạch ngang).');
  }
  return bucket;
}

export function normalizeS3Prefix(rawPrefix) {
  let p = String(rawPrefix || '').trim().replace(/\\/g, '/');
  if (!p) return '';
  if (p.includes('..')) {
    throw new Error('Prefix không được chứa "..".');
  }
  p = p.replace(/^\/+/, '').replace(/\/+$/, '');
  return p ? `${p}/` : '';
}

export function formatBackupKey(prefix = '', date = new Date()) {
  const cleanPrefix = normalizeS3Prefix(prefix);
  const vnNow = new Date(date.getTime() + 7 * 3600 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  const ts = `${vnNow.getUTCFullYear()}-${pad(vnNow.getUTCMonth() + 1)}-${pad(vnNow.getUTCDate())}_${pad(vnNow.getUTCHours())}-${pad(vnNow.getUTCMinutes())}-${pad(vnNow.getUTCSeconds())}`;
  return `${cleanPrefix}cake-monitor-backup-${ts}.json`;
}

export function maskSecretValue(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '••••••••';
  return `${s.slice(0, 4)}••••••${s.slice(-4)}`;
}

function buildAmzDate(date = new Date()) {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate: iso, // YYYYMMDDTHHMMSSZ
    dateStamp: iso.slice(0, 8), // YYYYMMDD
  };
}

export async function signS3Request({
  method,
  url,
  region = 'auto',
  accessKeyId,
  secretAccessKey,
  bodyBytes = null,
  contentType = '',
  date = new Date(),
}) {
  const parsed = new URL(url);
  const httpMethod = String(method || 'GET').toUpperCase();
  const payloadBytes = bodyBytes instanceof Uint8Array
    ? bodyBytes
    : bodyBytes
      ? new Uint8Array(bodyBytes)
      : new Uint8Array(0);
  const payloadHash = await sha256Hex(payloadBytes);
  const { amzDate, dateStamp } = buildAmzDate(date);
  const cleanRegion = String(region || 'auto').trim() || 'auto';

  const headerMap = {
    host: parsed.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) {
    headerMap['content-type'] = contentType;
  }

  const sortedHeaderKeys = Object.keys(headerMap).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${String(headerMap[k]).trim()}\n`).join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const queryPairs = [];
  parsed.searchParams.forEach((v, k) => {
    queryPairs.push([encodeRfc3986(k), encodeRfc3986(v)]);
  });
  queryPairs.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const canonicalQuery = queryPairs.map(([k, v]) => `${k}=${v}`).join('&');

  const canonicalUri = encodeS3Path(parsed.pathname);
  const canonicalRequest = [
    httpMethod,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${cleanRegion}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = await hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = await hmacSha256(kDate, cleanRegion);
  const kService = await hmacSha256(kRegion, 's3');
  const kSigning = await hmacSha256(kService, 'aws4_request');
  const signature = toHex(await hmacSha256(kSigning, stringToSign));

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const headers = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: authorization,
  };
  if (contentType) {
    headers['content-type'] = contentType;
  }

  return { headers, amzDate, dateStamp, authorization, payloadHash };
}

function assertCompleteS3Config(cfg) {
  if (!cfg || !cfg.endpoint || !cfg.bucket || !cfg.access_key_id || !cfg.secret_access_key) {
    throw new Error('Chưa cấu hình đầy đủ Endpoint, Bucket, Access Key ID và Secret Access Key của R2/S3.');
  }
}

function buildObjectUrl(cfg, key) {
  const cleanKey = String(key || '').replace(/^\/+/, '');
  if (!cleanKey || cleanKey.includes('..')) {
    throw new Error('Tên object backup không hợp lệ.');
  }
  return `${cfg.endpoint}/${encodeRfc3986(cfg.bucket)}/${encodeS3Path(cleanKey)}`;
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export function parseS3ListXml(xmlText) {
  const text = String(xmlText || '');
  const items = [];
  const blockRegex = /<Contents>([\s\S]*?)<\/Contents>/gi;
  let match;
  while ((match = blockRegex.exec(text)) !== null) {
    const block = match[1];
    const keyMatch = block.match(/<Key>([\s\S]*?)<\/Key>/i);
    const modMatch = block.match(/<LastModified>([\s\S]*?)<\/LastModified>/i);
    const sizeMatch = block.match(/<Size>(\d+)<\/Size>/i);
    const etagMatch = block.match(/<ETag>([\s\S]*?)<\/ETag>/i);
    if (!keyMatch) continue;
    const key = decodeXmlEntities(keyMatch[1].trim());
    const lastModified = modMatch ? decodeXmlEntities(modMatch[1].trim()) : '';
    const size = sizeMatch ? Number(sizeMatch[1]) : 0;
    const name = key.includes('/') ? key.slice(key.lastIndexOf('/') + 1) : key;
    items.push({
      key,
      name,
      last_modified: lastModified,
      size,
      etag: etagMatch ? decodeXmlEntities(etagMatch[1].replace(/"/g, '').trim()) : '',
    });
  }
  items.sort((a, b) => {
    const ta = Date.parse(a.last_modified || '') || 0;
    const tb = Date.parse(b.last_modified || '') || 0;
    if (tb !== ta) return tb - ta;
    return b.key.localeCompare(a.key);
  });
  return items;
}

export async function s3PutObject(cfg, key, body, contentType = 'application/json; charset=utf-8', timeoutMs = 20000) {
  assertCompleteS3Config(cfg);
  const url = buildObjectUrl(cfg, key);
  const bodyBytes = typeof body === 'string' ? textEncoder.encode(body) : (body instanceof Uint8Array ? body : new Uint8Array(body));
  const { headers } = await signS3Request({
    method: 'PUT',
    url,
    region: cfg.region || 'auto',
    accessKeyId: cfg.access_key_id,
    secretAccessKey: cfg.secret_access_key,
    bodyBytes,
    contentType,
  });

  const res = await fetch(url, {
    method: 'PUT',
    headers,
    body: bodyBytes,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const preview = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 200);
    throw new Error(`Upload R2/S3 thất bại (HTTP ${res.status})${preview ? ': ' + preview : ''}`);
  }
  return { ok: true, key, size: bodyBytes.byteLength };
}

export async function s3GetObject(cfg, key, timeoutMs = 20000) {
  assertCompleteS3Config(cfg);
  const url = buildObjectUrl(cfg, key);
  const { headers } = await signS3Request({
    method: 'GET',
    url,
    region: cfg.region || 'auto',
    accessKeyId: cfg.access_key_id,
    secretAccessKey: cfg.secret_access_key,
  });

  const res = await fetch(url, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const preview = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 200);
    throw new Error(`Tải bản sao lưu từ R2/S3 thất bại (HTTP ${res.status})${preview ? ': ' + preview : ''}`);
  }
  return await res.text();
}

export async function s3DeleteObject(cfg, key, timeoutMs = 15000) {
  assertCompleteS3Config(cfg);
  const url = buildObjectUrl(cfg, key);
  const { headers } = await signS3Request({
    method: 'DELETE',
    url,
    region: cfg.region || 'auto',
    accessKeyId: cfg.access_key_id,
    secretAccessKey: cfg.secret_access_key,
  });

  const res = await fetch(url, {
    method: 'DELETE',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok && res.status !== 204 && res.status !== 404) {
    const preview = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 200);
    throw new Error(`Xóa bản sao lưu trên R2/S3 thất bại (HTTP ${res.status})${preview ? ': ' + preview : ''}`);
  }
  return { ok: true, key };
}

export async function s3ListObjects(cfg, prefixOverride = undefined, timeoutMs = 15000) {
  assertCompleteS3Config(cfg);
  const prefix = prefixOverride !== undefined ? normalizeS3Prefix(prefixOverride) : normalizeS3Prefix(cfg.prefix || '');
  const listUrl = new URL(`${cfg.endpoint}/${encodeRfc3986(cfg.bucket)}`);
  listUrl.searchParams.set('list-type', '2');
  if (prefix) listUrl.searchParams.set('prefix', prefix);
  listUrl.searchParams.set('max-keys', '200');

  const { headers } = await signS3Request({
    method: 'GET',
    url: listUrl.toString(),
    region: cfg.region || 'auto',
    accessKeyId: cfg.access_key_id,
    secretAccessKey: cfg.secret_access_key,
  });

  const res = await fetch(listUrl.toString(), {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const preview = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 200);
    throw new Error(`Không thể liệt kê bản sao lưu R2/S3 (HTTP ${res.status})${preview ? ': ' + preview : ''}`);
  }
  const xml = await res.text();
  return parseS3ListXml(xml);
}

export async function enforceS3Retention(cfg, maxBackups = DEFAULT_R2_MAX_BACKUPS) {
  const limit = Math.max(1, Math.min(100, Math.trunc(Number(maxBackups || DEFAULT_R2_MAX_BACKUPS))));
  const all = await s3ListObjects(cfg);
  const jsonBackups = all.filter((item) => item.key.endsWith('.json'));
  const toKeep = jsonBackups.slice(0, limit);
  const toDelete = jsonBackups.slice(limit);
  let deletedCount = 0;
  for (const item of toDelete) {
    await s3DeleteObject(cfg, item.key);
    deletedCount += 1;
  }
  return { totalFound: jsonBackups.length, keptCount: toKeep.length, deletedCount };
}

export function normalizeS3ConfigInput(input = {}, existing = {}) {
  const enabled = Boolean(input?.enabled);
  const endpointRaw = input?.endpoint !== undefined ? String(input.endpoint).trim() : String(existing?.endpoint || '').trim();
  const endpoint = endpointRaw ? validateS3Endpoint(endpointRaw) : '';
  const bucketRaw = input?.bucket !== undefined ? String(input.bucket).trim() : String(existing?.bucket || '').trim();
  const bucket = bucketRaw ? normalizeS3Bucket(bucketRaw) : '';
  const region = String(input?.region ?? existing?.region ?? 'auto').trim() || 'auto';
  const prefix = normalizeS3Prefix(input?.prefix !== undefined ? input.prefix : (existing?.prefix ?? 'cake-backups/'));
  const accessKeyId = String(input?.access_key_id ?? existing?.access_key_id ?? '').trim();

  const newSecret = input?.secret_access_key !== undefined ? String(input.secret_access_key).trim() : '';
  const secretAccessKey = newSecret || String(existing?.secret_access_key || '').trim();

  const newBackupPwd = input?.backup_password !== undefined ? String(input.backup_password).trim() : '';
  const backupPassword = newBackupPwd || String(existing?.backup_password || '').trim();

  const rawMax = input?.max_backups !== undefined ? Number(input.max_backups) : Number(existing?.max_backups || DEFAULT_R2_MAX_BACKUPS);
  const maxBackups = Math.max(1, Math.min(100, Number.isFinite(rawMax) ? Math.trunc(rawMax) : DEFAULT_R2_MAX_BACKUPS));

  const rawInterval = input?.schedule_interval_hours !== undefined
    ? Number(input.schedule_interval_hours)
    : Number(existing?.schedule_interval_hours ?? DEFAULT_R2_INTERVAL_HOURS);
  const scheduleIntervalHours = VALID_R2_INTERVAL_HOURS.has(rawInterval) ? rawInterval : DEFAULT_R2_INTERVAL_HOURS;

  if (enabled) {
    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
      throw new Error('Khi bật R2/S3, cần nhập đủ Endpoint, Bucket, Access Key ID và Secret Access Key.');
    }
    if (backupPassword.length < 8) {
      throw new Error('Mật khẩu mã hóa bản sao lưu R2/S3 cần tối thiểu 8 ký tự.');
    }
  } else if (backupPassword && backupPassword.length < 8) {
    throw new Error('Mật khẩu mã hóa bản sao lưu R2/S3 cần tối thiểu 8 ký tự.');
  }

  return {
    enabled,
    endpoint,
    bucket,
    region,
    prefix,
    access_key_id: accessKeyId,
    secret_access_key: secretAccessKey,
    backup_password: backupPassword,
    max_backups: maxBackups,
    schedule_interval_hours: scheduleIntervalHours,
  };
}
