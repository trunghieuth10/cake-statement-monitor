// src/telegram/auth.js

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlToBytes(base64Url) {
  const padded = base64Url
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(base64Url.length + ((4 - (base64Url.length % 4)) % 4), '=');

  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(secret, usages) {
  if (!secret || typeof secret !== 'string') {
    throw new Error('Missing AUTH_SECRET');
  }
  return crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    usages
  );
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

  const key = await importHmacKey(secret, ['sign']);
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

    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      return { valid: false, error: 'Malformed token' };
    }

    const [encodedPayload, encodedSignature] = parts;
    const key = await importHmacKey(secret, ['verify']);

    const signatureBytes = base64UrlToBytes(encodedSignature);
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

export function extractTokenFromRequest(request) {
  const authHeader = request.headers.get('Authorization');
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const magicHeader = request.headers.get('X-Magic-Token');
  if (magicHeader) return magicHeader.trim();

  const url = new URL(request.url);
  const queryToken = url.searchParams.get('token');
  if (queryToken) return queryToken.trim();

  return null;
}
