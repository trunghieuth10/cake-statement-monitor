// src/db/s3.js
// Pure JS + Web Crypto API AWS Signature v4 client for Cloudflare R2 & S3-compatible storage.
// Works identically on Cloudflare Workers and Node.js 22+ (server.mjs / Docker) with zero dependencies.

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const HEX_LUT = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
const KSIGNING_CACHE_LIMIT = 8;
const kSigningCache = new Map();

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
    out += HEX_LUT[arr[i]];
  }
  return out;
}

async function sha256Hex(data) {
  const bytes = typeof data === 'string' ? textEncoder.encode(data) : data;
  if (!bytes || bytes.byteLength === 0) return EMPTY_SHA256;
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

async function getSigningKey(dateStamp, region, secretAccessKey) {
  const cacheKey = `${dateStamp}|${region}|${secretAccessKey}`;
  const cached = kSigningCache.get(cacheKey);
  if (cached) return cached;
  const keyPromise = (async () => {
    const kDate = await hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
    const kRegion = await hmacSha256(kDate, region);
    const kService = await hmacSha256(kRegion, 's3');
    const kSigningBytes = await hmacSha256(kService, 'aws4_request');
    return crypto.subtle.importKey(
      'raw',
      kSigningBytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
  })();
  keyPromise.catch(() => {
    if (kSigningCache.get(cacheKey) === keyPromise) kSigningCache.delete(cacheKey);
  });
  if (kSigningCache.size >= KSIGNING_CACHE_LIMIT) {
    const oldest = kSigningCache.keys().next().value;
    if (oldest !== undefined) kSigningCache.delete(oldest);
  }
  kSigningCache.set(cacheKey, keyPromise);
  return keyPromise;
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

function parseIpv4Parts(ip) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return null;
  const parts = ip.split('.').map(Number);
  if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return parts;
}

function isBlockedIpv4(parts) {
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isBlockedHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === 'metadata.google.internal' ||
    h === 'metadata'
  ) {
    return true;
  }
  const v4 = parseIpv4Parts(h);
  if (v4) return isBlockedIpv4(v4);

  if (h.includes(':')) {
    if (h === '::' || h === '::1' || h === '0:0:0:0:0:0:0:0' || h === '0:0:0:0:0:0:0:1') return true;
    // Block ULA (fc00::/7), link-local (fe80::/10), multicast (ff00::/8), NAT64 (64:ff9b::), 6to4 (2002::), Teredo (2001::)
    if (/^(fc|fd|fe[89ab]|ff)/i.test(h)) return true;
    if (/^(64:ff9b:|2002:|2001:0?:)/i.test(h)) return true;
    // IPv4-mapped IPv6 in dotted form (::ffff:127.0.0.1) or hex form (::ffff:7f00:1 / ::ffff:7f00:0001)
    const mappedDot = h.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
    if (mappedDot) {
      const m = parseIpv4Parts(mappedDot[1]);
      if (!m || isBlockedIpv4(m)) return true;
    }
    const mappedHex = h.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      const m = [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff];
      if (isBlockedIpv4(m)) return true;
    }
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
  if (!bucket || bucket.includes('..') || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new Error('Tên bucket R2/S3 không hợp lệ (3–63 ký tự chữ thường, số, dấu chấm hoặc gạch ngang; không chứa "..").');
  }
  return bucket;
}

export function normalizeS3Prefix(rawPrefix) {
  let p = String(rawPrefix || '').trim();
  if (!p) return '';
  if (/[\x00-\x1f\x7f]/.test(p)) {
    throw new Error('Prefix chứa ký tự điều khiển không hợp lệ.');
  }
  p = p.replace(/\\/g, '/');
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
  unsignedPayload = false,
}) {
  const parsed = new URL(url);
  const httpMethod = String(method || 'GET').toUpperCase();
  const payloadBytes = bodyBytes instanceof Uint8Array
    ? bodyBytes
    : bodyBytes
      ? new Uint8Array(bodyBytes)
      : new Uint8Array(0);
  const payloadHash = unsignedPayload
    ? 'UNSIGNED-PAYLOAD'
    : (payloadBytes.byteLength === 0 ? EMPTY_SHA256 : await sha256Hex(payloadBytes));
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
  queryPairs.sort((a, b) => {
    if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
    if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
    return 0;
  });
  const canonicalQuery = queryPairs.map(([k, v]) => `${k}=${v}`).join('&');

  // Avoid double-encoding pathname segments that were already percent-encoded by buildObjectUrl
  const decodedPath = parsed.pathname
    .split('/')
    .map((seg) => {
      try { return decodeURIComponent(seg); } catch { return seg; }
    })
    .join('/');
  const canonicalUri = encodeS3Path(decodedPath);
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

  const signingKey = await getSigningKey(dateStamp, cleanRegion, secretAccessKey);
  const sigBuf = await crypto.subtle.sign('HMAC', signingKey, textEncoder.encode(stringToSign));
  const signature = toHex(new Uint8Array(sigBuf));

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
  if (!cleanKey || cleanKey.includes('..') || cleanKey.includes('\\') || /[\x00-\x1f\x7f]/.test(cleanKey)) {
    throw new Error('Tên object backup không hợp lệ.');
  }
  return `${cfg.endpoint}/${encodeRfc3986(cfg.bucket)}/${encodeS3Path(cleanKey)}`;
}

async function readResponseTextLimited(res, maxBytes) {
  if (!res?.body || typeof res.body.getReader !== 'function') {
    const txt = await res.text().catch(() => '');
    if (textEncoder.encode(txt).byteLength > maxBytes) {
      throw new Error(`Phản hồi R2/S3 vượt quá giới hạn ${Math.round(maxBytes / 1024)} KB.`);
    }
    return txt;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch {}
        throw new Error(`Phản hồi R2/S3 vượt quá giới hạn ${Math.round(maxBytes / 1024)} KB.`);
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return textDecoder.decode(out);
}

const XML_ENTITY_MAP = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeXmlEntities(str) {
  return String(str || '').replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => XML_ENTITY_MAP[e]);
}

const MAX_S3_XML_BYTES = 2 * 1024 * 1024;
const MAX_S3_GET_BYTES = 12 * 1024 * 1024;
const MAX_S3_LIST_ITEMS = 1000;

export function parseS3ListXml(xmlText, { sort = true } = {}) {
  const text = String(xmlText || '').slice(0, MAX_S3_XML_BYTES);
  const items = [];
  const blockRegex = /<Contents>([\s\S]*?)<\/Contents>/gi;
  let match;
  while ((match = blockRegex.exec(text)) !== null && items.length < MAX_S3_LIST_ITEMS) {
    const block = match[1];
    if (block.length > 8192) continue;
    const keyMatch = block.match(/<Key>([^<]*)<\/Key>/i);
    const modMatch = block.match(/<LastModified>([^<]*)<\/LastModified>/i);
    const sizeMatch = block.match(/<Size>(\d+)<\/Size>/i);
    const etagMatch = block.match(/<ETag>([^<]*)<\/ETag>/i);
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
      _ts: lastModified ? (Date.parse(lastModified) || 0) : 0,
    });
  }
  if (sort) {
    items.sort((a, b) => {
      if (b._ts !== a._ts) return b._ts - a._ts;
      return b.key.localeCompare(a.key);
    });
    for (let i = 0; i < items.length; i++) delete items[i]._ts;
  }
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
    unsignedPayload: true,
  });

  const res = await fetch(url, {
    method: 'PUT',
    headers,
    body: bodyBytes,
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status >= 300 && res.status < 400) {
    try { await res.body?.cancel?.(); } catch {}
    throw new Error('R2/S3 endpoint trả về HTTP redirect (bị chặn để chống SSRF).');
  }
  if (!res.ok) {
    try { await res.body?.cancel?.(); } catch {}
    throw new Error(`Upload R2/S3 thất bại (HTTP ${res.status}).`);
  }
  try { await res.body?.cancel?.(); } catch {}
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
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status >= 300 && res.status < 400) {
    try { await res.body?.cancel?.(); } catch {}
    throw new Error('R2/S3 endpoint trả về HTTP redirect (bị chặn để chống SSRF).');
  }
  if (!res.ok) {
    try { await res.body?.cancel?.(); } catch {}
    throw new Error(`Tải bản sao lưu từ R2/S3 thất bại (HTTP ${res.status}).`);
  }
  return await readResponseTextLimited(res, MAX_S3_GET_BYTES);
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
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status >= 300 && res.status < 400) {
    try { await res.body?.cancel?.(); } catch {}
    throw new Error('R2/S3 endpoint trả về HTTP redirect (bị chặn để chống SSRF).');
  }
  if (!res.ok && res.status !== 204 && res.status !== 404) {
    try { await res.body?.cancel?.(); } catch {}
    throw new Error(`Xóa bản sao lưu trên R2/S3 thất bại (HTTP ${res.status}).`);
  }
  try { await res.body?.cancel?.(); } catch {}
  return { ok: true, key };
}

export async function s3ListObjects(cfg, prefixOverride = undefined, timeoutMs = 15000) {
  assertCompleteS3Config(cfg);
  const prefix = prefixOverride !== undefined ? normalizeS3Prefix(prefixOverride) : normalizeS3Prefix(cfg.prefix || '');
  const collected = [];
  let continuationToken = '';
  for (let page = 0; page < 5; page++) {
    const listUrl = new URL(`${cfg.endpoint}/${encodeRfc3986(cfg.bucket)}`);
    listUrl.searchParams.set('list-type', '2');
    if (prefix) listUrl.searchParams.set('prefix', prefix);
    listUrl.searchParams.set('max-keys', '200');
    if (continuationToken) listUrl.searchParams.set('continuation-token', continuationToken);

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
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status >= 300 && res.status < 400) {
      try { await res.body?.cancel?.(); } catch {}
      throw new Error('R2/S3 endpoint trả về HTTP redirect (bị chặn để chống SSRF).');
    }
    if (!res.ok) {
      try { await res.body?.cancel?.(); } catch {}
      throw new Error(`Không thể liệt kê bản sao lưu R2/S3 (HTTP ${res.status}).`);
    }
    const xml = await readResponseTextLimited(res, MAX_S3_XML_BYTES);
    collected.push(...parseS3ListXml(xml, { sort: false }));
    const truncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml);
    const nextMatch = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/i);
    if (!truncated || !nextMatch || collected.length >= MAX_S3_LIST_ITEMS) break;
    continuationToken = decodeXmlEntities(nextMatch[1].trim());
  }
  collected.sort((a, b) => {
    if (b._ts !== a._ts) return b._ts - a._ts;
    return b.key.localeCompare(a.key);
  });
  for (let i = 0; i < collected.length; i++) delete collected[i]._ts;
  return collected;
}

export async function enforceS3Retention(cfg, maxBackups = DEFAULT_R2_MAX_BACKUPS) {
  const limit = Math.max(1, Math.min(100, Math.trunc(Number(maxBackups || DEFAULT_R2_MAX_BACKUPS))));
  const all = await s3ListObjects(cfg);
  const jsonBackups = all.filter((item) => item.key.endsWith('.json'));
  const toKeep = jsonBackups.slice(0, limit);
  const toDelete = jsonBackups.slice(limit);
  let deletedCount = 0;
  const CONCURRENCY = 4;
  for (let i = 0; i < toDelete.length; i += CONCURRENCY) {
    const chunk = toDelete.slice(i, i + CONCURRENCY);
    await Promise.all(chunk.map((item) => s3DeleteObject(cfg, item.key)));
    deletedCount += chunk.length;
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
  if (!/^[a-z0-9-]{1,32}$/i.test(region)) {
    throw new Error('Region R2/S3 không hợp lệ (1–32 ký tự chữ, số hoặc gạch ngang).');
  }
  const prefix = normalizeS3Prefix(input?.prefix !== undefined ? input.prefix : (existing?.prefix ?? 'cake-backups/'));
  const accessKeyId = String(input?.access_key_id ?? existing?.access_key_id ?? '').trim();
  if (accessKeyId && (accessKeyId.length > 128 || /[\s\x00-\x1f\x7f]/.test(accessKeyId))) {
    throw new Error('Access Key ID R2/S3 không hợp lệ.');
  }

  const newSecret = input?.secret_access_key !== undefined ? String(input.secret_access_key).trim() : '';
  const secretAccessKey = newSecret || String(existing?.secret_access_key || '').trim();

  const newBackupPwd = input?.backup_password !== undefined ? String(input.backup_password).trim() : '';
  const backupPassword = newBackupPwd || String(existing?.backup_password || '').trim();
  if (backupPassword.length > 256) {
    throw new Error('Mật khẩu mã hóa bản sao lưu R2/S3 không được vượt quá 256 ký tự.');
  }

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
