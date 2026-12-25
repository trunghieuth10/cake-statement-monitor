// src/telegram/auth.js

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64Url(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString('base64url');
  }
  const chunks = [];
  for (let i = 0; i < arr.length; i += 8192) {
    chunks.push(String.fromCharCode.apply(null, arr.subarray(i, i + 8192)));
  }
  return btoa(chunks.join(''))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlToBytes(base64Url) {
  const str = String(base64Url || '');
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(str, 'base64url');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const padded = str
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(str.length + ((4 - (str.length % 4)) % 4), '=');

  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const HMAC_KEY_CACHE_LIMIT = 8;
const hmacKeyCache = new Map();

export function importSharedHmacKey(secret) {
  if (!secret || typeof secret !== 'string') {
    throw new Error('Missing AUTH_SECRET');
  }
  const cached = hmacKeyCache.get(secret);
  if (cached) return cached;

  const keyPromise = crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
  keyPromise.catch(() => {
    if (hmacKeyCache.get(secret) === keyPromise) hmacKeyCache.delete(secret);
  });
  if (hmacKeyCache.size >= HMAC_KEY_CACHE_LIMIT) {
    const oldestKey = hmacKeyCache.keys().next().value;
    if (oldestKey !== undefined) hmacKeyCache.delete(oldestKey);
  }
  hmacKeyCache.set(secret, keyPromise);
  return keyPromise;
}

export async function signMagicToken(payload, secret, ttlSeconds = 86400) {
  const now = Math.floor(Date.now() / 1000);
  const normalizedPayload = {
    jti: payload.jti || crypto.randomUUID(),
    role: payload.role || 'chat',
    chat_id: String(payload.chat_id),
    chat_type: payload.chat_type || 'private',
    chat_title: payload.chat_title || '',
    exp: typeof payload.exp === 'number' ? payload.exp : now + ttlSeconds,
  };
  if (payload.source_id !== undefined && payload.source_id !== null) {
    normalizedPayload.source_id = String(payload.source_id);
  }
  if (payload.sv !== undefined && payload.sv !== null) {
    normalizedPayload.sv = Number(payload.sv);
  }
  if (payload.auth_method) {
    normalizedPayload.auth_method = String(payload.auth_method);
  }
  if (payload.share_id) {
    normalizedPayload.share_id = String(payload.share_id);
  }

  const payloadBytes = textEncoder.encode(JSON.stringify(normalizedPayload));
  const encodedPayload = bytesToBase64Url(payloadBytes);

  const key = await importSharedHmacKey(secret);
  const signatureBuffer = await crypto.subtle.sign(
    'HMAC',
    key,
    textEncoder.encode(encodedPayload)
  );

  const encodedSignature = bytesToBase64Url(new Uint8Array(signatureBuffer));
  return `${encodedPayload}.${encodedSignature}`;
}

export async function verifyMagicToken(token, secret) {
  try {
    if (!token || typeof token !== 'string') {
      return { valid: false, error: 'Missing token' };
    }
    if (token.length > 4096) {
      return { valid: false, error: 'Malformed token' };
    }

    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0 || dotIdx === token.length - 1 || token.indexOf('.', dotIdx + 1) !== -1) {
      return { valid: false, error: 'Malformed token' };
    }

    const encodedPayload = token.slice(0, dotIdx);
    const encodedSignature = token.slice(dotIdx + 1);
    const signatureBytes = base64UrlToBytes(encodedSignature);
    if (signatureBytes.length !== 32) {
      return { valid: false, error: 'Invalid signature' };
    }
    const key = await importSharedHmacKey(secret);

    const isValidSig = await crypto.subtle.verify(
      'HMAC',
      key,
      signatureBytes,
      textEncoder.encode(encodedPayload)
    );

    if (!isValidSig) {
      return { valid: false, error: 'Invalid signature' };
    }

    const payloadJson = textDecoder.decode(base64UrlToBytes(encodedPayload));
    const payload = JSON.parse(payloadJson);

    if (!payload?.chat_id || typeof payload.exp !== 'number') {
      return { valid: false, error: 'Invalid payload structure' };
    }

    const now = Math.floor(Date.now() / 1000);
    if (payload.exp <= now) {
      return { valid: false, error: 'Token expired' };
    }

    return { valid: true, payload };
  } catch (err) {
    return { valid: false, error: err?.message || 'Verification failed' };
  }
}

export async function createMagicLink(baseUrl, payload, secret, ttlSeconds = 86400) {
  const token = await signMagicToken(payload, secret, ttlSeconds);
  const url = new URL(baseUrl);
  url.searchParams.set('token', token);
  return url.toString();
}

export function extractTokenFromRequest(request, preParsedUrl = null) {
  const authHeader = request.headers.get('Authorization');
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const magicHeader = request.headers.get('X-Magic-Token');
  if (magicHeader) return magicHeader.trim();

  if (preParsedUrl) {
    const q = preParsedUrl.searchParams.get('token');
    return q ? q.trim() : null;
  }
  if (!request.url || !request.url.includes('token=')) return null;
  const url = new URL(request.url);
  const queryToken = url.searchParams.get('token');
  if (queryToken) return queryToken.trim();

  return null;
}
