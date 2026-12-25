// src/auth/webauthn.js
// Pure-JS WebAuthn (Passkey / FIDO2) verification using Web Crypto API (Cloudflare Workers & Node 18+)

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function base64UrlEncode(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64url');
  }
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)));
  }
  return btoa(chunks.join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(str) {
  const s = String(str || '');
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(s, 'base64url');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const normalized = s.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function generateChallenge(byteLength = 32) {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return base64UrlEncode(buf);
}

export function parseDeviceLabel(userAgent = '') {
  const ua = String(userAgent || '').slice(0, 512);
  if (!ua) return 'Trình duyệt web';

  let browser = 'Trình duyệt';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua)) browser = 'Opera';
  else if (/SamsungBrowser/i.test(ua)) browser = 'Samsung Internet';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/CriOS\//i.test(ua) || /Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua)) browser = 'Safari';

  let os = '';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Macintosh|Mac OS X/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return os ? `${browser} · ${os}` : browser;
}

// Minimal CBOR decoder for WebAuthn attestationObject & COSE_Key
export function decodeCbor(bytes, maxDepth = 16, maxNodes = 1024) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let offset = 0;
  let nodesLeft = maxNodes;

  function ensureAvailable(n) {
    if (!Number.isInteger(n) || n < 0 || offset + n > data.length) {
      throw new Error('CBOR length exceeds buffer bounds');
    }
  }

  function readLength(ai) {
    if (ai < 24) return ai;
    if (ai === 24) {
      ensureAvailable(1);
      return data[offset++];
    }
    if (ai === 25) {
      ensureAvailable(2);
      const v = (data[offset] << 8) | data[offset + 1];
      offset += 2;
      return v;
    }
    if (ai === 26) {
      ensureAvailable(4);
      const v =
        ((data[offset] << 24) >>> 0) +
        (data[offset + 1] << 16) +
        (data[offset + 2] << 8) +
        data[offset + 3];
      offset += 4;
      return v;
    }
    throw new Error(`Unsupported CBOR length info: ${ai}`);
  }

  function readValue(depth = 0) {
    if (depth > maxDepth) throw new Error('CBOR nesting depth exceeded');
    if (--nodesLeft < 0) throw new Error('CBOR node count exceeded');
    if (offset >= data.length) throw new Error('Unexpected end of CBOR data');
    const initial = data[offset++];
    const major = initial >> 5;
    const ai = initial & 0x1f;

    if (major === 0) {
      return readLength(ai);
    }
    if (major === 1) {
      return -1 - readLength(ai);
    }
    if (major === 2) {
      const len = readLength(ai);
      ensureAvailable(len);
      const out = data.subarray(offset, offset + len);
      offset += len;
      return out;
    }
    if (major === 3) {
      const len = readLength(ai);
      ensureAvailable(len);
      const out = textDecoder.decode(data.subarray(offset, offset + len));
      offset += len;
      return out;
    }
    if (major === 4) {
      const len = readLength(ai);
      if (len > data.length - offset) throw new Error('CBOR array length exceeds buffer');
      const arr = [];
      for (let i = 0; i < len; i++) arr.push(readValue(depth + 1));
      return arr;
    }
    if (major === 5) {
      const len = readLength(ai);
      if (len > data.length - offset) throw new Error('CBOR map length exceeds buffer');
      const map = new Map();
      for (let i = 0; i < len; i++) {
        const k = readValue(depth + 1);
        const v = readValue(depth + 1);
        map.set(k, v);
      }
      return map;
    }
    if (major === 6) {
      readLength(ai); // tag
      return readValue(depth + 1);
    }
    if (major === 7) {
      if (ai === 20) return false;
      if (ai === 21) return true;
      if (ai === 22 || ai === 23) return null;
      throw new Error(`Unsupported CBOR simple value: ${ai}`);
    }
    throw new Error(`Unsupported CBOR major type: ${major}`);
  }

  const value = readValue(0);
  return { value, bytesRead: offset };
}

function bytesEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function sha256(bytes) {
  const input = typeof bytes === 'string' ? textEncoder.encode(bytes) : bytes;
  const hash = await crypto.subtle.digest('SHA-256', input);
  return new Uint8Array(hash);
}

function coseKeyToJwk(coseMap) {
  const kty = coseMap.get(1);
  const alg = coseMap.get(3);

  // EC2 P-256 (ES256, alg = -7)
  if (kty === 2 && alg === -7) {
    const crv = coseMap.get(-1);
    const x = coseMap.get(-2);
    const y = coseMap.get(-3);
    if (crv !== 1 || !(x instanceof Uint8Array) || !(y instanceof Uint8Array)) {
      throw new Error('Khóa công khai EC2 P-256 không hợp lệ.');
    }
    return {
      algorithm: -7,
      jwk: {
        kty: 'EC',
        crv: 'P-256',
        x: base64UrlEncode(x),
        y: base64UrlEncode(y),
        ext: true,
      },
    };
  }

  // RSA (RS256, alg = -257)
  if (kty === 3 && alg === -257) {
    const n = coseMap.get(-1);
    const e = coseMap.get(-2);
    if (!(n instanceof Uint8Array) || !(e instanceof Uint8Array)) {
      throw new Error('Khóa công khai RSA không hợp lệ.');
    }
    return {
      algorithm: -257,
      jwk: {
        kty: 'RSA',
        alg: 'RS256',
        n: base64UrlEncode(n),
        e: base64UrlEncode(e),
        ext: true,
      },
    };
  }

  throw new Error(`Thuật toán Passkey không được hỗ trợ (kty=${kty}, alg=${alg}).`);
}

export function ecdsaDerToRaw(derBytes, coordLen = 32) {
  const buf = derBytes instanceof Uint8Array ? derBytes : new Uint8Array(derBytes);
  let idx = 0;
  if (buf.length < 6 || buf[idx++] !== 0x30) throw new Error('Chữ ký ECDSA DER không hợp lệ.');
  let seqLen = buf[idx++];
  if (seqLen & 0x80) {
    const lenBytes = seqLen & 0x7f;
    if (lenBytes === 0 || lenBytes > 2 || idx + lenBytes > buf.length) {
      throw new Error('Độ dài ECDSA DER không hợp lệ.');
    }
    seqLen = 0;
    for (let i = 0; i < lenBytes; i++) seqLen = (seqLen << 8) | buf[idx++];
  }

  function readInt() {
    if (idx + 2 > buf.length || buf[idx++] !== 0x02) throw new Error('Thiếu thành phần số nguyên trong chữ ký ECDSA DER.');
    const len = buf[idx++];
    if (idx + len > buf.length) throw new Error('Độ dài tọa độ ECDSA vượt giới hạn.');
    let start = idx;
    const end = idx + len;
    idx = end;
    while (end - start > coordLen && buf[start] === 0x00) {
      start++;
    }
    const sliceLen = end - start;
    if (sliceLen > coordLen) {
      throw new Error('Độ dài tọa độ ECDSA không hợp lệ.');
    }
    const padded = new Uint8Array(coordLen);
    padded.set(buf.subarray(start, end), coordLen - sliceLen);
    return padded;
  }

  const r = readInt();
  const s = readInt();
  const raw = new Uint8Array(coordLen * 2);
  raw.set(r, 0);
  raw.set(s, coordLen);
  return raw;
}

export async function verifyRegistrationResponse({
  response,
  expectedChallenge,
  expectedOrigin,
  expectedRpId,
  requireUserVerification = true,
}) {
  if (!response?.clientDataJSON || !response?.attestationObject) {
    throw new Error('Thiếu dữ liệu đăng ký Passkey.');
  }

  const clientDataBytes = base64UrlDecode(response.clientDataJSON);
  let clientData;
  try {
    clientData = JSON.parse(textDecoder.decode(clientDataBytes));
  } catch {
    throw new Error('clientDataJSON không hợp lệ.');
  }

  if (clientData.type !== 'webauthn.create') {
    throw new Error('Loại yêu cầu WebAuthn không đúng (webauthn.create).');
  }
  if (clientData.challenge !== expectedChallenge) {
    throw new Error('Challenge đăng ký Passkey không khớp hoặc đã hết hạn.');
  }
  if (clientData.origin !== expectedOrigin) {
    throw new Error(`Origin không khớp (trình duyệt: ${clientData.origin}, máy chủ: ${expectedOrigin}). Hãy cấu hình Public URL trong Cài đặt → Chung.`);
  }

  const attestationBytes = base64UrlDecode(response.attestationObject);
  const { value: attObj } = decodeCbor(attestationBytes);
  const authData = attObj instanceof Map ? attObj.get('authData') : null;
  if (!(authData instanceof Uint8Array) || authData.length < 55) {
    throw new Error('authenticatorData không hợp lệ.');
  }

  const rpIdHash = authData.slice(0, 32);
  const expectedRpIdHash = await sha256(expectedRpId);
  if (!bytesEqual(rpIdHash, expectedRpIdHash)) {
    throw new Error('RP ID không khớp với tên miền hiện tại.');
  }

  const flags = authData[32];
  const userPresent = (flags & 0x01) !== 0;
  const userVerified = (flags & 0x04) !== 0;
  const attestedCredDataIncluded = (flags & 0x40) !== 0;
  if (!userPresent || !attestedCredDataIncluded) {
    throw new Error('Thiết bị không xác thực hiện diện người dùng (UP) hoặc thiếu khóa công khai.');
  }
  if (requireUserVerification && !userVerified) {
    throw new Error('Passkey Admin bắt buộc xác thực sinh trắc học hoặc PIN (UV).');
  }

  const signCount =
    ((authData[33] << 24) >>> 0) |
    (authData[34] << 16) |
    (authData[35] << 8) |
    authData[36];

  // Attested Credential Data starts at byte 37: 16-byte AAGUID + 2-byte credIdLen + credId + COSE key
  const credIdLen = (authData[53] << 8) | authData[54];
  const credIdStart = 55;
  const credIdEnd = credIdStart + credIdLen;
  if (credIdEnd >= authData.length) {
    throw new Error('Độ dài Credential ID không hợp lệ.');
  }
  const credIdBytes = authData.slice(credIdStart, credIdEnd);
  const credentialId = base64UrlEncode(credIdBytes);

  const coseKeyBytes = authData.slice(credIdEnd);
  const { value: coseMap } = decodeCbor(coseKeyBytes);
  if (!(coseMap instanceof Map)) {
    throw new Error('COSE Public Key không hợp lệ.');
  }

  const { algorithm, jwk } = coseKeyToJwk(coseMap);
  return {
    credentialId,
    publicKeyJwk: JSON.stringify(jwk),
    algorithm,
    signCount,
  };
}

export async function verifyAuthenticationResponse({
  response,
  expectedChallenge,
  expectedOrigin,
  expectedRpId,
  storedCredential,
  requireUserVerification = true,
}) {
  if (!response?.clientDataJSON || !response?.authenticatorData || !response?.signature) {
    throw new Error('Thiếu dữ liệu xác thực Passkey.');
  }
  if (!storedCredential?.public_key_jwk) {
    throw new Error('Không tìm thấy Passkey đã đăng ký.');
  }

  const clientDataBytes = base64UrlDecode(response.clientDataJSON);
  let clientData;
  try {
    clientData = JSON.parse(textDecoder.decode(clientDataBytes));
  } catch {
    throw new Error('clientDataJSON không hợp lệ.');
  }

  if (clientData.type !== 'webauthn.get') {
    throw new Error('Loại yêu cầu WebAuthn không đúng (webauthn.get).');
  }
  if (clientData.challenge !== expectedChallenge) {
    throw new Error('Challenge đăng nhập Passkey không khớp hoặc đã hết hạn.');
  }
  if (clientData.origin !== expectedOrigin) {
    throw new Error(`Origin không khớp (trình duyệt: ${clientData.origin}, máy chủ: ${expectedOrigin}). Hãy cấu hình Public URL trong Cài đặt → Chung.`);
  }

  const authData = base64UrlDecode(response.authenticatorData);
  if (authData.length < 37) {
    throw new Error('authenticatorData không hợp lệ.');
  }

  const rpIdHash = authData.slice(0, 32);
  const expectedRpIdHash = await sha256(expectedRpId);
  if (!bytesEqual(rpIdHash, expectedRpIdHash)) {
    throw new Error('RP ID không khớp với tên miền hiện tại.');
  }

  const flags = authData[32];
  if ((flags & 0x01) === 0) {
    throw new Error('Thiếu xác nhận hiện diện người dùng (UP).');
  }
  if (requireUserVerification && (flags & 0x04) === 0) {
    throw new Error('Thiếu xác thực sinh trắc học hoặc PIN người dùng (UV).');
  }

  const newSignCount =
    ((authData[33] << 24) >>> 0) |
    (authData[34] << 16) |
    (authData[35] << 8) |
    authData[36];
  const prevSignCount = Number(storedCredential.sign_count || 0);
  if (newSignCount > 0 && prevSignCount > 0 && newSignCount <= prevSignCount) {
    throw new Error('Bộ đếm chữ ký Passkey bất thường (nghi ngờ giả mạo).');
  }

  const clientDataHash = await sha256(clientDataBytes);
  const signedData = new Uint8Array(authData.length + clientDataHash.length);
  signedData.set(authData, 0);
  signedData.set(clientDataHash, authData.length);

  const jwk = JSON.parse(storedCredential.public_key_jwk);
  const alg = Number(storedCredential.algorithm || -7);
  const sigBytes = base64UrlDecode(response.signature);

  let verified = false;
  if (alg === -7) {
    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    const rawSig = ecdsaDerToRaw(sigBytes, 32);
    verified = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      cryptoKey,
      rawSig,
      signedData
    );
  } else if (alg === -257) {
    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    verified = await crypto.subtle.verify(
      { name: 'RSASSA-PKCS1-v1_5' },
      cryptoKey,
      sigBytes,
      signedData
    );
  } else {
    throw new Error(`Thuật toán Passkey không hỗ trợ: ${alg}`);
  }

  if (!verified) {
    throw new Error('Xác thực chữ ký Passkey thất bại.');
  }

  return { verified: true, newSignCount };
}
