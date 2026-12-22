// src/auth/crypto.js
// Pure Web Crypto API helpers for PBKDF2-SHA256 password hashing & AES-256-GCM at-rest secret encryption

const PBKDF2_PREFIX = 'pbkdf2_sha256';
const PBKDF2_ITERATIONS = 100000;
const ENC_PREFIX = 'enc:v1:';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(String(b64 || ''));
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

export function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export function isPasswordHash(stored) {
  return typeof stored === 'string' && stored.startsWith(`${PBKDF2_PREFIX}$`);
}

export async function hashPassword(password) {
  const pwd = String(password ?? '');
  if (!pwd) throw new Error('Mật khẩu không được để trống.');
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(pwd),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${bytesToBase64(salt)}$${bytesToBase64(new Uint8Array(bits))}`;
}

export async function verifyPassword(password, stored) {
  const pwd = String(password ?? '');
  const ref = String(stored ?? '');
  if (!pwd || !ref) return { ok: false, needsRehash: false };

  if (!isPasswordHash(ref)) {
    const ok = timingSafeEqualStr(pwd, ref);
    return { ok, needsRehash: ok };
  }

  const parts = ref.split('$');
  if (parts.length !== 4 || parts[0] !== PBKDF2_PREFIX) {
    return { ok: false, needsRehash: false };
  }
  const iterations = Number.parseInt(parts[1], 10);
  if (!Number.isFinite(iterations) || iterations < 10000 || iterations > 500000) {
    return { ok: false, needsRehash: false };
  }

  try {
    const salt = base64ToBytes(parts[2]);
    const expectedB64 = parts[3];
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      textEncoder.encode(pwd),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      keyMaterial,
      256
    );
    const actualB64 = bytesToBase64(new Uint8Array(bits));
    const ok = timingSafeEqualStr(actualB64, expectedB64);
    return { ok, needsRehash: ok && iterations < PBKDF2_ITERATIONS };
  } catch {
    return { ok: false, needsRehash: false };
  }
}

export function isEncryptedSecret(value) {
  return typeof value === 'string' && value.startsWith(ENC_PREFIX);
}

const AES_KEY_CACHE_LIMIT = 8;
const aesKeyCache = new Map();

function importSecretAesKey(masterSecret) {
  const cacheKey = String(masterSecret || '');
  const cached = aesKeyCache.get(cacheKey);
  if (cached) return cached;

  const keyPromise = (async () => {
    const digest = await crypto.subtle.digest(
      'SHA-256',
      textEncoder.encode(`cake-monitor-secret-v1:${cacheKey}`)
    );
    return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  })();

  keyPromise.catch(() => {
    if (aesKeyCache.get(cacheKey) === keyPromise) aesKeyCache.delete(cacheKey);
  });

  if (aesKeyCache.size >= AES_KEY_CACHE_LIMIT) {
    const oldestKey = aesKeyCache.keys().next().value;
    if (oldestKey !== undefined) aesKeyCache.delete(oldestKey);
  }
  aesKeyCache.set(cacheKey, keyPromise);
  return keyPromise;
}

export async function encryptSecret(plaintext, masterSecret) {
  if (plaintext === null || plaintext === undefined || plaintext === '') return plaintext;
  const str = String(plaintext);
  if (isEncryptedSecret(str) || !masterSecret) return str;
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const key = await importSecretAesKey(masterSecret);
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, textEncoder.encode(str));
  return `${ENC_PREFIX}${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(cipherBuf))}`;
}

export async function decryptSecret(stored, masterSecret) {
  if (stored === null || stored === undefined || stored === '') return stored;
  const str = String(stored);
  if (!isEncryptedSecret(str)) return str;
  if (!masterSecret) return '';
  try {
    const rest = str.slice(ENC_PREFIX.length);
    const sep = rest.indexOf(':');
    if (sep <= 0) return '';
    const iv = base64ToBytes(rest.slice(0, sep));
    const ct = base64ToBytes(rest.slice(sep + 1));
    const key = await importSecretAesKey(masterSecret);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return textDecoder.decode(plainBuf);
  } catch {
    return '';
  }
}
