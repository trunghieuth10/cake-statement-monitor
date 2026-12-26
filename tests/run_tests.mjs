import { isBotUserBlocked, getUserQuota, DEFAULT_USER_MAX_SOURCES, DEFAULT_USER_MIN_SCAN_INTERVAL, parseNotifyChatIds, normalizeNotifyChatIdsStr, recordSourceScanError, updateSourceSettings, updateSourceSettingsAdmin, normalizeWebhookUrl, parseWebhookHeaders, normalizeWebhookHeaders, deleteShareLinkById, deleteRevokedShareLinks, allocateNextJobNo, resolveSourceForChat, validateAndTouchSession,
} from '../src/db/queries.js';
import { encryptBackupPayload, decryptBackupPayload } from '../src/db/backup.js';
import { hashPassword, verifyPassword, isPasswordHash, encryptSecret, decryptSecret, isEncryptedSecret } from '../src/auth/crypto.js';
// tests/run_tests.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

if (!globalThis.crypto) {
  globalThis.crypto = webcrypto;
}

import {
  extractEncodedId,
  parseInitialStatementHtml,
  parseCakeTime,
  computeTxHash,
  parseFlexibleTime,
  parseCsvImport,
} from '../src/cake/parser.js';
import { signMagicToken, verifyMagicToken } from '../src/telegram/auth.js';
import { generateCsvString, escapeCsvCell, parseSourceIdsList, handleGetTransactions } from '../src/api/analytics.js';
import { renderBarChartPng, aggregateSeriesForPeriod } from '../src/cake/chart-png.js';
import { shouldNotifyTx, isSourceDueForScan, groupSourcesByEncodedId, MAX_CONSECUTIVE_SCAN_ERRORS } from '../src/cron/scanner.js';
import { normalizeMenuConfig, DEFAULT_QUICK_MENU, TELEGRAM_BOT_COMMANDS, getTelegramBotToken, buildWebhookPayload } from '../src/telegram/bot.js';
import { renderAppHtml } from '../src/ui/page.js';
import { base64UrlEncode, generateChallenge, parseDeviceLabel, decodeCbor, ecdsaDerToRaw, verifyAuthenticationResponse } from '../src/auth/webauthn.js';

test('1. extractEncodedId validate URL statement.cake.vn & chống SSRF', () => {
  const id = 'SampleEncodedIdForTestingOnly_1234567890abcdef1234567890';
  assert.equal(extractEncodedId(`https://statement.cake.vn/view?encoded_id=${id}`), id);
  assert.equal(extractEncodedId(id), id);

  assert.throws(() => extractEncodedId('https://evil.com/view?encoded_id=abcdef1234'), /statement\.cake\.vn/);
  assert.throws(() => extractEncodedId('https://statement.cake.vn@evil.com/view?encoded_id=abcdef1234'), /xác thực/);
  assert.throws(() => extractEncodedId('short'), /không hợp lệ/);
});

test('2. parseInitialStatementHtml trích xuất JSON từ HTML Cake thật', () => {
  const mockHtml = `
    <!DOCTYPE html><html><body>
      <script id="initial-statement-data" type="application/json">
        {"encoded_id":"SampleEncodedIdForTestingOnly_1234567890abcdef1234567890","data":{"transactions":[{"title":"Chuyển tiền","description":"Tới TRAN THI B","amount":-52000,"time":"10/12/2026, 17:47","is_refund":false,"detail":"Chuyen khoan tu Cake"}],"group_info":{"owner_name":"NGUYEN VAN A","group_name":"Quỹ Mẫu","balance":11342491},"next_page":"abc"}}
      </script>
    </body></html>
  `;
  const parsed = parseInitialStatementHtml(mockHtml);
  assert.equal(parsed.groupInfo.group_name, 'Quỹ Mẫu');
  assert.equal(parsed.groupInfo.balance, 11342491);
  assert.equal(parsed.transactions.length, 1);
  assert.equal(parsed.transactions[0].amount, -52000);
  assert.equal(parsed.nextPage, 'abc');
});

test('3. parseCakeTime chuyển "10/12/2026, 17:47" sang ISO & Unix timestamp (UTC+7)', () => {
  const res = parseCakeTime('10/12/2026, 17:47');
  assert.equal(res.iso, '2026-12-10T17:47:00+07:00');
  assert.equal(res.timestampSec, Math.floor(Date.parse('2026-12-10T17:47:00+07:00') / 1000));
  assert.throws(() => parseCakeTime('31/02/2026, 10:00'));
});

test('4. computeTxHash tạo SHA-256 ổn định chống trùng lặp', async () => {
  const tx = {
    time: '10/12/2026, 17:47',
    amount: -52000,
    title: 'Chuyển tiền',
    description: 'Tới TRAN THI B',
    detail: 'Chuyen khoan tu Cake',
  };
  const h1 = await computeTxHash('fund123456', tx);
  const h2 = await computeTxHash('fund123456', { ...tx, detail: '  Chuyen khoan   tu Cake  ' });
  const h3 = await computeTxHash('fund123456', { ...tx, amount: -53000 });

  assert.equal(h1.length, 64);
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
});

test('5. HMAC-SHA256 Magic Token & Admin Token ký, xác thực, hết hạn và chống giả mạo', async () => {
  const secret = 'test-secret-key-2026';
  const token = await signMagicToken(
    { chat_id: '-100123456789', chat_type: 'supergroup', chat_title: 'Nhóm Quỹ Ăn Trưa' },
    secret,
    3600
  );

  const ok = await verifyMagicToken(token, secret);
  assert.equal(ok.valid, true);
  assert.equal(ok.payload.chat_id, '-100123456789');
  assert.equal(ok.payload.chat_title, 'Nhóm Quỹ Ăn Trưa');
  assert.equal(ok.payload.role, 'chat');

  const adminToken = await signMagicToken(
    { chat_id: 'admin', chat_type: 'admin', chat_title: 'Quản trị viên (Admin)', role: 'admin' },
    secret,
    3600
  );
  const okAdmin = await verifyMagicToken(adminToken, secret);
  assert.equal(okAdmin.valid, true);
  assert.equal(okAdmin.payload.role, 'admin');
  assert.equal(okAdmin.payload.chat_id, 'admin');

  const badSecret = await verifyMagicToken(token, 'wrong-secret');
  assert.equal(badSecret.valid, false);

  const expiredToken = await signMagicToken({ chat_id: '123' }, secret, -10);
  const expired = await verifyMagicToken(expiredToken, secret);
  assert.equal(expired.valid, false);
  assert.equal(expired.error, 'Token expired');
});

test('6. generateCsvString tạo CSV có UTF-8 BOM và escape ký tự đặc biệt', () => {
  const csv = generateCsvString([
    {
      id: 1,
      tx_time_str: '10/12/2026, 17:47',
      source_name: 'Quỹ Mẫu',
      tx_type: 'expense',
      amount: -52000,
      description: 'Tới TRẦN THỊ B',
      detail: 'Tiền trà sữa, "Phúc Long"',
    },
  ]);

  assert.equal(csv.startsWith('\uFEFF'), true);
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /"10\/12\/2026, 17:47",Quỹ Mẫu,Chi,-52000,Tới TRẦN THỊ B,"Tiền trà sữa, ""Phúc Long"""/);
});

test('7. renderBarChartPng tạo file PNG hợp lệ thuần JS (PNG signature + kích thước > 1KB)', () => {
  const png = renderBarChartPng([
    { date: '2026-12-09', income: 405000, expense: 440000 },
    { date: '2026-12-10', income: 0, expense: 140000 },
  ], 'CAKE THU CHI');

  assert.ok(png instanceof Uint8Array);
  assert.ok(png.length > 1000);
  // PNG Magic Bytes: 137 80 78 71 13 10 26 10
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
});

test('8. shouldNotifyTx & isSourceDueForScan kiểm tra notify_enabled và scan_interval_minutes', () => {
  const txInc = { txType: 'income', amount: 100000 };
  const txSmall = { txType: 'income', amount: 10000 };

  assert.equal(shouldNotifyTx({ notify_enabled: 1, notify_type: 'all', min_amount: 0 }, txInc), true);
  assert.equal(shouldNotifyTx({ notify_enabled: 0, notify_type: 'all', min_amount: 0 }, txInc), false);
  assert.equal(shouldNotifyTx({ notify_enabled: 1, notify_type: 'income', min_amount: 50000 }, txSmall), false);

  const now = 1_700_000_000;
  assert.equal(isSourceDueForScan({ is_active: 1, scan_interval_minutes: 10, last_scan_at: null }, now), true);
  assert.equal(isSourceDueForScan({ is_active: 1, scan_interval_minutes: 10, last_scan_at: now - 300 }, now), false);
  assert.equal(isSourceDueForScan({ is_active: 1, scan_interval_minutes: 10, last_scan_at: now - 590 }, now), true);
  assert.equal(isSourceDueForScan({ is_active: 0, scan_interval_minutes: 1, last_scan_at: now - 9999 }, now), false);
});
test('9. Public Viewer Token giữ nguyên source_id và share version (sv)', async () => {
  const secret = 'test-secret-key-2026';
  const token = await signMagicToken(
    {
      role: 'viewer',
      chat_id: 'all',
      source_id: '3',
      chat_type: 'public',
      chat_title: 'Public: Quỹ Chung',
      sv: 2,
    },
    secret,
    86400
  );
  const ok = await verifyMagicToken(token, secret);
  assert.equal(ok.valid, true);
  assert.equal(ok.payload.role, 'viewer');
  assert.equal(ok.payload.chat_id, 'all');
  assert.equal(ok.payload.source_id, '3');
  assert.equal(ok.payload.sv, 2);
});
test('10. parseFlexibleTime và parseCsvImport phân tích CSV giao dịch cũ & ghi chú', () => {
  const t1 = parseFlexibleTime('2026-11-01');
  assert.equal(t1.txTimeStr, '01/11/2026, 00:00');
  assert.ok(t1.txTimestamp > 0);

  const csv = [
    '\uFEFFID,Thời gian,Quỹ,Loại giao dịch,Số tiền (VND),Đối tác / Mô tả,Nội dung chi tiết,Ghi chú',
    '1,"01/11/2026, 09:30",Quỹ chung,Thu,500000,NGUYEN VAN A,"Đóng quỹ, tháng 11",Đã đối soát',
    '2,"02/11/2026, 14:15",Quỹ chung,Chi,-120000,CAFE ABC,Mua nước,Team meeting',
  ].join('\r\n');

  const items = parseCsvImport(csv);
  assert.equal(items.length, 2);
  assert.equal(items[0].txType, 'income');
  assert.equal(items[0].amount, 500000);
  assert.equal(items[0].detail, 'Đóng quỹ, tháng 11');
  assert.equal(items[0].note, 'Đã đối soát');
  assert.equal(items[1].txType, 'expense');
  assert.equal(items[1].amount, -120000);
  assert.equal(items[1].note, 'Team meeting');
});

test('11. escapeCsvCell chống CSV Formula Injection nhưng giữ nguyên số âm', () => {
  assert.equal(escapeCsvCell('=SUM(1,2)'), `"'=SUM(1,2)"`);
  assert.equal(escapeCsvCell('+1+1'), "'+1+1");
  assert.equal(escapeCsvCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
  assert.equal(escapeCsvCell(-52000), '-52000');
});

test('12. Session token có jti duy nhất cho mỗi lần ký', async () => {
  const secret = 'test-secret-key-2026';
  const t1 = await signMagicToken({ chat_id: '123', role: 'chat' }, secret, 86400);
  const t2 = await signMagicToken({ chat_id: '123', role: 'chat' }, secret, 86400);
  const v1 = await verifyMagicToken(t1, secret);
  const v2 = await verifyMagicToken(t2, secret);
  assert.equal(v1.valid, true);
  assert.equal(v2.valid, true);
  assert.ok(v1.payload.jti && v2.payload.jti);
  assert.notEqual(v1.payload.jti, v2.payload.jti);
});

test('13. normalizeMenuConfig giữ nguyên start/menu, sắp xếp và bật/tắt Quick Menu', () => {
  const cfg = normalizeMenuConfig({
    disabled_commands: ['start', 'menu', 'scan', 'xuat'],
    quick_menu: [
      { id: 'config', enabled: true },
      { id: 'scan', enabled: false },
    ],
  });
  assert.equal(cfg.disabled_commands.includes('start'), false);
  assert.equal(cfg.disabled_commands.includes('menu'), false);
  assert.deepEqual(cfg.disabled_commands, ['scan', 'xuat']);
  assert.equal(cfg.quick_menu[0].id, 'config');
  assert.equal(cfg.quick_menu[1].id, 'scan');
  assert.equal(cfg.quick_menu[1].enabled, false);
  assert.equal(cfg.quick_menu.length, DEFAULT_QUICK_MENU.length);
});

test('14. groupSourcesByEncodedId gom nhóm URL trùng và lấy MIN(scan_interval_minutes)', () => {
  const now = 1_700_000_000;
  const groups = groupSourcesByEncodedId([
    { id: 1, encoded_id: 'FUND_A', is_active: 1, scan_interval_minutes: 15, last_scan_at: now - 300 },
    { id: 2, encoded_id: 'FUND_A', is_active: 1, scan_interval_minutes: 5, last_scan_at: now - 300 },
    { id: 3, encoded_id: 'FUND_B', is_active: 1, scan_interval_minutes: 30, last_scan_at: now - 300 },
  ], now);

  assert.equal(groups.length, 2);
  const gA = groups.find(g => g.encodedId === 'FUND_A');
  const gB = groups.find(g => g.encodedId === 'FUND_B');
  assert.equal(gA.subscribers.length, 2);
  assert.equal(gA.minIntervalMin, 5);
  assert.equal(gA.isDue, true);
  assert.equal(gB.isDue, false);
});

test('15. signMagicToken giữ nguyên auth_method tele_admin cho phiên /config của Tele Admin', async () => {
  const secret = 'test-secret-key-2026';
  const tok = await signMagicToken({ chat_id: 'admin', role: 'admin', auth_method: 'tele_admin' }, secret, 86400);
  const v = await verifyMagicToken(tok, secret);
  assert.equal(v.valid, true);
  assert.equal(v.payload.role, 'admin');
  assert.equal(v.payload.auth_method, 'tele_admin');
});

test('16. getTelegramBotToken chỉ đọc từ D1 system_settings, không phụ thuộc env var', async () => {
  const mockDb = {
    prepare() {
      return {
        bind() {
          return {
            async first() { return { value: '999888:DB_TOKEN_ABC' }; },
          };
        },
      };
    },
  };
  assert.equal(await getTelegramBotToken({ DB: mockDb, TELEGRAM_BOT_TOKEN: '111:ENV_TOKEN' }), '999888:DB_TOKEN_ABC');
  assert.equal(await getTelegramBotToken({ TELEGRAM_BOT_TOKEN: '111:ENV_TOKEN' }), '');
});

test('17. parseSourceIdsList và share_id hỗ trợ chia sẻ nhiều quỹ trong 1 link', async () => {
  assert.equal(parseSourceIdsList('all'), null);
  assert.equal(parseSourceIdsList(''), null);
  assert.deepEqual(parseSourceIdsList('1, 3, 5, 3'), [1, 3, 5]);
  const tok = await signMagicToken(
    { role: 'viewer', chat_id: 'all', source_id: '1,3,5', share_id: 'share-abc-123', sv: 2 },
    'test-secret-key-2026',
    3600
  );
  const v = await verifyMagicToken(tok, 'test-secret-key-2026');
  assert.equal(v.valid, true);
  assert.equal(v.payload.source_id, '1,3,5');
  assert.equal(v.payload.share_id, 'share-abc-123');
});

test('18. isBotUserBlocked kiểm tra trạng thái khóa của bot user', async () => {
  const mockDbBlocked = {
    prepare() {
      return { bind() { return { async first() { return { is_blocked: 1 }; } }; } };
    },
  };
  const mockDbActive = {
    prepare() {
      return { bind() { return { async first() { return { is_blocked: 0 }; } }; } };
    },
  };
  assert.equal(await isBotUserBlocked(mockDbBlocked, '12345'), true);
  assert.equal(await isBotUserBlocked(mockDbActive, '12345'), false);
  assert.equal(await isBotUserBlocked(null, '12345'), false);
});

test('19. getUserQuota áp dụng mặc định (3 quỹ, 10 phút), nâng cấp và không giới hạn cho Admin', async () => {
  const makeDb = (cnt, userRow) => ({
    prepare(sql) {
      return {
        bind() {
          return {
            async first() {
              if (sql.includes('COUNT(*)')) return { cnt };
              return userRow;
            },
          };
        },
      };
    },
  });

  const defQuota = await getUserQuota(makeDb(2, null), '10001', false);
  assert.equal(defQuota.maxSources, DEFAULT_USER_MAX_SOURCES);
  assert.equal(defQuota.minScanInterval, DEFAULT_USER_MIN_SCAN_INTERVAL);
  assert.equal(defQuota.isUnlimitedSources, false);
  assert.equal(defQuota.currentSources, 2);

  const upgraded = await getUserQuota(makeDb(4, { max_sources: 10, min_scan_interval: 3 }), '10001', false);
  assert.equal(upgraded.maxSources, 10);
  assert.equal(upgraded.minScanInterval, 3);
  assert.equal(upgraded.isUnlimitedSources, false);

  const unlimitedUser = await getUserQuota(makeDb(9, { max_sources: -1, min_scan_interval: 1 }), '10001', false);
  assert.equal(unlimitedUser.isUnlimitedSources, true);
  assert.equal(unlimitedUser.minScanInterval, 1);

  const adminQuota = await getUserQuota(makeDb(9, { max_sources: 3, min_scan_interval: 10 }), 'admin', true);
  assert.equal(adminQuota.isAdmin, true);
  assert.equal(adminQuota.isUnlimitedSources, true);
  assert.equal(adminQuota.minScanInterval, 1);
});

test('20. parseNotifyChatIds và normalizeNotifyChatIdsStr tách nhiều ID cá nhân/nhóm và fallback chủ quỹ', () => {
  assert.deepEqual(parseNotifyChatIds('123456789, -100123456789; 123456789  -100999', '111'), ['123456789', '-100123456789', '-100999']);
  assert.deepEqual(parseNotifyChatIds('', '123456789'), ['123456789']);
  assert.deepEqual(parseNotifyChatIds(null, 'admin'), []);
  assert.deepEqual(parseNotifyChatIds('', null), []);
  assert.equal(normalizeNotifyChatIdsStr(' 123456789 , -100123456789 ; 123456789 '), '123456789, -100123456789');
  assert.equal(normalizeNotifyChatIdsStr('   '), null);
});

test('21. DEFAULT_QUICK_MENU đúng thứ tự mặc định, loại bỏ mục thừa và hỗ trợ /cancel, /empty', () => {
  assert.deepEqual(
    DEFAULT_QUICK_MENU.map((x) => x.id),
    ['list', 'scan', 'report_menu', 'chart', 'status', 'config', 'pause_menu', 'share', 'csv', 'import', 'help']
  );
  const migrated = normalizeMenuConfig({
    disabled_commands: ['cancel', 'empty', 'scan'],
    quick_menu: [
      { id: 'today', enabled: false },
      { id: 'week', enabled: false },
      { id: 'month', enabled: false },
      { id: 'list', enabled: true },
    ],
  });
  assert.equal(migrated.quick_menu.some((x) => ['today', 'week', 'month'].includes(x.id)), false);
  assert.equal(migrated.disabled_commands.includes('cancel'), false);
  assert.equal(migrated.disabled_commands.includes('empty'), false);
  assert.ok(TELEGRAM_BOT_COMMANDS.some((c) => c.command === 'cancel'));
  assert.ok(TELEGRAM_BOT_COMMANDS.some((c) => c.command === 'empty'));
});

test('22. recordSourceScanError dừng job sau 3 lỗi liên tiếp và updateSourceSettings reset khi đổi URL', async () => {
  assert.equal(MAX_CONSECUTIVE_SCAN_ERRORS, 3);
  let capturedSql = '';
  let capturedParams = [];
  const mockDb = {
    prepare(sql) {
      capturedSql = sql;
      return {
        bind(...args) {
          capturedParams = args;
          return {
            async first() {
              return { id: 7, consecutive_errors: 3, is_active: 0, last_error: args[0] };
            },
          };
        },
      };
    },
  };
  const res = await recordSourceScanError(mockDb, 7, 'HTTP 404', 3);
  assert.equal(res.consecutive_errors, 3);
  assert.equal(res.is_active, 0);
  assert.ok(capturedSql.includes('COALESCE(consecutive_errors, 0) + 1 >= ? THEN 0'));
  assert.equal(capturedParams[1], 3);

  await updateSourceSettings(mockDb, 7, '123456789', {
    sourceUrl: 'https://statement.cake.vn/view?encoded_id=new_encoded_id_123456',
    encodedId: 'new_encoded_id_123456',
  });
  assert.ok(capturedSql.includes('consecutive_errors = 0'));
  assert.ok(capturedSql.includes('is_active = 1'));
  assert.ok(capturedSql.includes('source_url = ?'));
});

test('23. Webhook URL validation, multi-header normalization và buildWebhookPayload', async () => {
  assert.equal(normalizeWebhookUrl('https://hook.example.com/cake?a=1'), 'https://hook.example.com/cake?a=1');
  assert.equal(normalizeWebhookUrl('  '), null);
  assert.throws(() => normalizeWebhookUrl('http://127.0.0.1:8080/hook'), /nội bộ/);
  assert.throws(() => normalizeWebhookUrl('ftp://hook.example.com/file'), /http/);

  const normalized = normalizeWebhookHeaders([
    { key: 'Authorization', value: 'Bearer abc\r\n' },
    { key: 'X-Custom-1', value: 'val1' },
    { key: '', value: 'ignored' },
  ]);
  assert.deepEqual(parseWebhookHeaders(normalized), [
    { key: 'Authorization', value: 'Bearer abc' },
    { key: 'X-Custom-1', value: 'val1' },
  ]);

  const payload = buildWebhookPayload(
    { id: 3, alias_name: 'Quỹ Mẫu', encoded_id: 'enc123', balance: 500000 },
    {
      type: 'new_transaction',
      transaction: { txHash: 'h1', txType: 'income', amount: 100000, title: 'Nhận tiền', description: 'Test', txTimeStr: '13/12/2026, 01:45', txTimestamp: 1797187500 },
    }
  );
  assert.equal(payload.event, 'new_transaction');
  assert.equal(payload.source.id, 3);
  assert.equal(payload.transaction.amount, 100000);

  let adminSql = '';
  const mockDbAdmin = {
    prepare(sql) {
      adminSql = sql;
      return { bind() { return { async first() { return { id: 5 }; } }; } };
    },
  };
  await updateSourceSettingsAdmin(mockDbAdmin, 5, {
    webhookUrl: 'https://hook.example.com/cake',
    webhookHeaders: [{ key: 'X-Token', value: '123' }],
  });
  assert.ok(adminSql.includes('webhook_url = ?'));
  assert.ok(adminSql.includes('webhook_headers = ?'));
});

test('24. WebAuthn Passkey: parseDeviceLabel, CBOR, ECDSA DER->Raw và verifyAuthenticationResponse (ES256)', async () => {
  assert.equal(
    parseDeviceLabel('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'),
    'Chrome · Android'
  );
  assert.equal(
    parseDeviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'),
    'Safari · iOS'
  );
  assert.equal(parseDeviceLabel(''), 'Trình duyệt web');

  // CBOR map { 1: 2, 3: -7 }
  const cborBytes = new Uint8Array([0xa2, 0x01, 0x02, 0x03, 0x26]);
  const { value: cborMap } = decodeCbor(cborBytes);
  assert.equal(cborMap.get(1), 2);
  assert.equal(cborMap.get(3), -7);

  // Real ES256 keypair + WebAuthn assertion verification
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const rpId = 'example.com';
  const origin = 'https://example.com';
  const challenge = generateChallenge();

  const clientDataObj = { type: 'webauthn.get', challenge, origin };
  const clientDataBytes = new TextEncoder().encode(JSON.stringify(clientDataObj));
  const rpIdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rpId)));
  const authData = new Uint8Array(37);
  authData.set(rpIdHash, 0);
  authData[32] = 0x05; // UP + UV flags
  authData[36] = 2; // signCount = 2

  const clientDataHash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataBytes));
  const signedData = new Uint8Array(authData.length + clientDataHash.length);
  signedData.set(authData, 0);
  signedData.set(clientDataHash, authData.length);

  // WebCrypto ECDSA sign returns raw IEEE P1363 (64 bytes); wrap to ASN.1 DER to test ecdsaDerToRaw
  const rawSig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, signedData));
  function trimInt(bytes) {
    let i = 0;
    while (i < bytes.length - 1 && bytes[i] === 0) i++;
    const slice = bytes.slice(i);
    return slice[0] & 0x80 ? new Uint8Array([0, ...slice]) : slice;
  }
  const rDer = trimInt(rawSig.slice(0, 32));
  const sDer = trimInt(rawSig.slice(32, 64));
  const derSig = new Uint8Array([0x30, 2 + rDer.length + 2 + sDer.length, 0x02, rDer.length, ...rDer, 0x02, sDer.length, ...sDer]);

  assert.deepEqual(ecdsaDerToRaw(derSig, 32), rawSig);

  const ok = await verifyAuthenticationResponse({
    response: {
      clientDataJSON: base64UrlEncode(clientDataBytes),
      authenticatorData: base64UrlEncode(authData),
      signature: base64UrlEncode(derSig),
    },
    expectedChallenge: challenge,
    expectedOrigin: origin,
    expectedRpId: rpId,
    storedCredential: {
      public_key_jwk: JSON.stringify(pubJwk),
      algorithm: -7,
      sign_count: 1,
    },
  });
  assert.equal(ok.verified, true);
  assert.equal(ok.newSignCount, 2);

  // Replay protection: sign_count <= prevSignCount should throw
  await assert.rejects(
    verifyAuthenticationResponse({
      response: {
        clientDataJSON: base64UrlEncode(clientDataBytes),
        authenticatorData: base64UrlEncode(authData),
        signature: base64UrlEncode(derSig),
      },
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRpId: rpId,
      storedCredential: {
        public_key_jwk: JSON.stringify(pubJwk),
        algorithm: -7,
        sign_count: 2,
      },
    }),
    /Bộ đếm chữ ký/
  );
});

test('25. renderAppHtml sinh mã JavaScript inline hợp lệ không lỗi cú pháp', () => {
  const html = renderAppHtml();
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => m[1].trim())
    .filter(Boolean);
  assert.ok(scripts.length >= 1);
  for (const code of scripts) {
    assert.doesNotThrow(() => new Function(code));
  }
});

test('26. aggregateSeriesForPeriod gom tháng cho Năm/Tất cả và giữ đủ ngày cho Tháng/Tuần', () => {
  const sample = [];
  for (let d = 1; d <= 15; d++) {
    sample.push({ date: `2026-12-${String(d).padStart(2, '0')}`, income: 100000, expense: 50000 });
  }
  sample.unshift({ date: '2026-11-28', income: 200000, expense: 80000 });

  const monthSeries = aggregateSeriesForPeriod(sample.slice(1), 'month');
  assert.equal(monthSeries.length, 15);
  assert.equal(monthSeries[0].label, '01/12');
  assert.equal(monthSeries[14].label, '15/12');

  const yearSeries = aggregateSeriesForPeriod(sample, 'year');
  assert.equal(yearSeries.length, 2);
  assert.equal(yearSeries[0].label, 'T11');
  assert.equal(yearSeries[0].income, 200000);
  assert.equal(yearSeries[1].label, 'T12');
  assert.equal(yearSeries[1].income, 1500000);

  const allSeries = aggregateSeriesForPeriod(sample, 'all');
  assert.equal(allSeries.length, 2);
  assert.equal(allSeries[0].label, '11/26');
  assert.equal(allSeries[1].label, '12/26');

  const png = renderBarChartPng(monthSeries, 'CAKE THU CHI THANG NAY');
  assert.equal(png[0], 0x89);
  assert.equal(png[1], 0x50);
});

test('27. deleteShareLinkById và deleteRevokedShareLinks xóa vĩnh viễn link đã thu hồi', async () => {
  const sqlLog = [];
  const mockDb = {
    prepare(sql) {
      sqlLog.push(sql);
      return {
        bind() { return { async run() { return { meta: { changes: 1 } }; } }; },
        async run() { return { meta: { changes: 2 } }; },
      };
    },
  };
  const okAdmin = await deleteShareLinkById(mockDb, 'share-1', { isAdmin: true });
  assert.equal(okAdmin, true);
  assert.ok(sqlLog[0].includes('DELETE FROM share_links WHERE id = ?'));

  const okUser = await deleteShareLinkById(mockDb, 'share-2', { isAdmin: false, chatId: '123456789' });
  assert.equal(okUser, true);
  assert.ok(sqlLog[1].includes('created_by_chat_id = ?'));

  const purged = await deleteRevokedShareLinks(mockDb, { isAdmin: true });
  assert.equal(purged, 2);
  assert.ok(sqlLog[2].includes('revoked = 1'));
  assert.ok(sqlLog[2].includes('expires_at > 0'));
});

test('28. Backup AES-256-GCM mã hóa/giải mã đúng mật khẩu, chặn sai mật khẩu và hỗ trợ không mật khẩu', async () => {
  const sampleData = {
    app_settings: [{ key: 'allowed_domain', value: 'example.com' }],
    cake_sources: [{ id: 1, job_no: 1, chat_id: '123456789', alias_name: 'Quỹ Mẫu' }],
    transactions: [],
  };

  // Encrypted backup
  const enc = await encryptBackupPayload(sampleData, 'MatKhauSaoLuu@2026');
  assert.equal(enc.format, 'cake-monitor-backup');
  assert.equal(enc.encrypted, true);
  assert.ok(enc.ciphertext && enc.salt && enc.iv);
  assert.equal(enc.data, undefined);

  const dec = await decryptBackupPayload(enc, 'MatKhauSaoLuu@2026');
  assert.deepEqual(dec, sampleData);

  await assert.rejects(
    decryptBackupPayload(enc, 'SaiMatKhau'),
    /Mật khẩu giải mã không đúng/
  );
  await assert.rejects(
    decryptBackupPayload(enc, ''),
    /có mật khẩu bảo vệ/
  );

  // Plaintext backup (no password)
  const plain = await encryptBackupPayload(sampleData, '');
  assert.equal(plain.encrypted, false);
  assert.deepEqual(await decryptBackupPayload(plain, ''), sampleData);
});

test('29. allocateNextJobNo cấp số gọn 1,2,3 theo từng user và tái sử dụng số trống khi xóa', async () => {
  const mockDb = {
    prepare(sql) {
      return {
        bind(cid, num) {
          return {
            async all() {
              // User A has #1 and #3 (deleted #2) -> next should be #2
              if (cid === '111') return { results: [{ job_no: 1 }, { job_no: 3 }] };
              // User B has no jobs -> next should be #1
              return { results: [] };
            },
            async first() {
              if (sql.includes('job_no = ?') && cid === '111' && num === 2) {
                return { id: 19, job_no: 2, chat_id: '111', alias_name: 'Quỹ 2' };
              }
              return null;
            },
          };
        },
      };
    },
  };

  assert.equal(await allocateNextJobNo(mockDb, '111'), 2);
  assert.equal(await allocateNextJobNo(mockDb, '222'), 1);

  const resolved = await resolveSourceForChat(mockDb, '111', 2);
  assert.equal(resolved.id, 19);
  assert.equal(resolved.job_no, 2);
});

test('30. Bảo mật PBKDF2-SHA256 cho mật khẩu Admin và mã hóa AES-256-GCM cho bí mật trong D1', async () => {
  const hash = await hashPassword('AdminSecret#2026');
  assert.equal(isPasswordHash(hash), true);
  assert.ok(!hash.includes('AdminSecret'));

  const ok = await verifyPassword('AdminSecret#2026', hash);
  assert.equal(ok.ok, true);
  assert.equal(ok.needsRehash, false);

  const bad = await verifyPassword('WrongPass', hash);
  assert.equal(bad.ok, false);

  // Legacy plaintext compatibility with needsRehash = true
  const legacy = await verifyPassword('OldPlain123', 'OldPlain123');
  assert.equal(legacy.ok, true);
  assert.equal(legacy.needsRehash, true);

  // At-rest AES-256-GCM encryption for Bot Token / Webhook Headers
  const master = 'a'.repeat(64);
  const encToken = await encryptSecret('123456:ABC-DEF-SAMPLE-TOKEN', master);
  assert.equal(isEncryptedSecret(encToken), true);
  assert.ok(!encToken.includes('SAMPLE-TOKEN'));
  assert.equal(await decryptSecret(encToken, master), '123456:ABC-DEF-SAMPLE-TOKEN');
  assert.equal(await decryptSecret(encToken, 'b'.repeat(64)), '');
  // Plaintext passthrough for unmigrated rows
  assert.equal(await decryptSecret('plain-legacy-value', master), 'plain-legacy-value');
});

test('31. sendNotifyEvent tự động gửi Webhook kèm header mã hóa kể cả khi Telegram lỗi và lưu last_webhook_status', async () => {
  const { sendNotifyEvent } = await import('../src/telegram/bot.js');
  const master = 'test-master-secret-31';
  const encHeaders = await encryptSecret(JSON.stringify([{ key: 'X-Api-Key', value: 'secret-token-31' }]), master);

  let savedStatus = null;
  const mockDb = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.includes('app_settings') && args[0] === 'auth_secret') return { value: master };
              if (sql.includes('app_settings') && args[0] === 'telegram_bot_token') return { value: '123456:TEST_TOKEN' };
              if (sql.includes('bot_users')) return { is_blocked: 0 };
              return null;
            },
            async run() {
              if (sql.includes('last_webhook_status')) savedStatus = args[0];
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
  };

  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers || {}, body: init?.body || '' });
    if (String(url).includes('api.telegram.org')) {
      throw new Error('Simulated Telegram network error');
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  try {
    await sendNotifyEvent(
      { DB: mockDb },
      {
        type: 'new_transaction',
        source: {
          id: 9,
          chat_id: '10001',
          alias_name: 'Demo Fund',
          encoded_id: 'demo_encoded',
          webhook_url: 'https://example.com/webhook',
          webhook_headers: encHeaders,
        },
        groupInfo: { group_name: 'Demo Fund', balance: 500000 },
        transaction: {
          txHash: 'hash_abc',
          txType: 'income',
          amount: 100000,
          title: 'Nhan tien',
          description: 'Test webhook',
          detail: 'Chi tiet',
          txTimeStr: '13/12/2026, 08:15',
          txTimestamp: 1797124500,
        },
      }
    );
  } finally {
    globalThis.fetch = origFetch;
  }

  const whCall = calls.find((c) => c.url === 'https://example.com/webhook');
  assert.ok(whCall, 'Webhook phải được gọi tự động dù Telegram lỗi');
  assert.equal(whCall.headers['X-Api-Key'], 'secret-token-31');
  const parsed = JSON.parse(whCall.body);
  assert.equal(parsed.event, 'new_transaction');
  assert.equal(parsed.transaction.tx_hash, 'hash_abc');
  assert.ok(savedStatus && savedStatus.includes('OK (HTTP 200)'), 'Phải lưu last_webhook_status thành công');
});

test('32. upsertBotUser tách biệt nhóm với cá nhân và updateSourceSettingsAdmin đồng bộ transactions.chat_id', async () => {
  const { upsertBotUser, updateSourceSettingsAdmin } = await import('../src/db/queries.js');
  const executed = [];
  const mockDb = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async run() {
              executed.push({ sql, args });
              return { meta: { changes: 1 } };
            },
            async first() {
              if (sql.includes('FROM cake_sources s WHERE s.id = ?')) {
                return { id: 1, chat_id: 'admin', job_no: 1 };
              }
              if (sql.includes('UPDATE cake_sources SET')) {
                executed.push({ sql, args });
                return { id: 1, chat_id: '-100999', job_no: 1 };
              }
              return null;
            },
            async all() {
              return { results: [] };
            },
          };
        },
      };
    },
  };

  await upsertBotUser(mockDb, {
    chatId: '-100999',
    userId: '555111',
    username: null,
    fullName: 'Member Name',
    chatType: 'supergroup',
    chatTitle: 'Demo Group',
    lastCommand: '/start',
  });
  const grpInsert = executed.find((e) => e.sql.includes('INSERT INTO bot_users'));
  assert.ok(grpInsert && grpInsert.sql.includes('VALUES (?, NULL, ?, NULL'), 'Nhóm không được lưu user_id hoặc full_name cá nhân');

  await updateSourceSettingsAdmin(mockDb, 1, { chatId: '-100999' });
  const txSync = executed.find((e) => e.sql.includes('UPDATE transactions SET chat_id = ? WHERE source_id = ?'));
  assert.ok(txSync, 'Chuyển chủ sở hữu quỹ phải đồng bộ lại transactions.chat_id');
  assert.deepEqual(txSync.args, ['-100999', 1]);
});

test('33. Phân quyền nhóm Telegram: chỉ Owner/Admin nhóm được chỉnh sửa khi bật group_admin_only_edit', async () => {
  const { canEditGroupChat } = await import('../src/telegram/bot.js');
  let policyVal = null; // mặc định bật khi chưa cấu hình
  const mockDb = {
    prepare() {
      return {
        bind(k) {
          return {
            async first() {
              if (k === 'group_admin_only_edit') return { value: policyVal };
              if (k === 'telegram_bot_token') return { value: '123456:TEST_TOKEN' };
              return null;
            },
          };
        },
      };
    },
  };

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('user_id=101')) return new Response(JSON.stringify({ ok: true, result: { status: 'creator' } }), { status: 200 });
    if (u.includes('user_id=102')) return new Response(JSON.stringify({ ok: true, result: { status: 'administrator' } }), { status: 200 });
    return new Response(JSON.stringify({ ok: true, result: { status: 'member' } }), { status: 200 });
  };

  try {
    const grpChat = { id: -100555, type: 'supergroup', title: 'Demo Group' };
    const rOwner = await canEditGroupChat({ DB: mockDb }, grpChat, { id: 101 });
    assert.equal(rOwner.allowed, true);
    const rAdmin = await canEditGroupChat({ DB: mockDb }, grpChat, { id: 102 });
    assert.equal(rAdmin.allowed, true);
    const rMember = await canEditGroupChat({ DB: mockDb }, grpChat, { id: 103 });
    assert.equal(rMember.allowed, false);

    policyVal = '0';
    const rMemberOff = await canEditGroupChat({ DB: mockDb }, grpChat, { id: 103 });
    assert.equal(rMemberOff.allowed, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('34. Nút Đóng inline tự động thêm và xóa cả tin nhắn bot lẫn tin nhắn lệnh người dùng', async () => {
  const { appendCloseButton, extractCloseTriggerId, handleTelegramWebhook } = await import('../src/telegram/bot.js');

  const markup = appendCloseButton({
    inline_keyboard: [[{ text: '📊 Báo cáo', callback_data: 'cmd:report_menu' }]],
  }, 456);
  const lastRow = markup.inline_keyboard[markup.inline_keyboard.length - 1];
  assert.equal(lastRow[0].text, '✖️ Đóng');
  assert.equal(lastRow[0].callback_data, 'ui:close:456');
  assert.equal(extractCloseTriggerId(markup), 456);

  // Không chèn trùng nút Đóng nếu đã có sẵn
  const dedup = appendCloseButton(markup, 999);
  assert.equal(dedup.inline_keyboard.length, markup.inline_keyboard.length);

  // Kiểm tra webhook: gửi /menu -> tin nhắn bot tự động có nút ui:close:<msgId>, bấm Đóng -> xóa cả 2 tin nhắn
  const apiCalls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    apiCalls.push({ url: String(url), body });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 789 } }), { status: 200 });
  };

  try {
    const mockDb = {
      prepare() {
        return {
          bind(k) {
            return {
              async first() {
                if (k === 'telegram_bot_token') return { value: '123456:TEST_TOKEN' };
                return null;
              },
            };
          },
        };
      },
    };
    const env = { DB: mockDb, TELEGRAM_WEBHOOK_SECRET: 'test-wh-sec' };
    const reqCmd = new Request('https://example.com/telegram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'test-wh-sec' },
      body: JSON.stringify({
        message: {
          message_id: 456,
          chat: { id: 10001, type: 'private' },
          from: { id: 10001, first_name: 'Demo' },
          text: '📊 Báo cáo Thu/Chi',
        },
      }),
    });
    await handleTelegramWebhook(reqCmd, env, null, {});
    const sendCall = apiCalls.find((c) => c.url.includes('/sendMessage') && c.body?.reply_markup?.inline_keyboard);
    assert.ok(sendCall, 'Nút Báo cáo Thu/Chi phải gửi tin nhắn có inline_keyboard');
    assert.equal(extractCloseTriggerId(sendCall.body.reply_markup), 456, 'Nút Đóng phải gắn đúng message_id lệnh người dùng');

    const reqClose = new Request('https://example.com/telegram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'test-wh-sec' },
      body: JSON.stringify({
        callback_query: {
          id: 'cq-close-1',
          from: { id: 10001, first_name: 'Demo' },
          data: 'ui:close:456',
          message: {
            message_id: 789,
            chat: { id: 10001, type: 'private' },
          },
        },
      }),
    });
    await handleTelegramWebhook(reqClose, env, null, {});
    const delIds = apiCalls
      .filter((c) => c.url.includes('/deleteMessage'))
      .map((c) => c.body.message_id);
    assert.deepEqual(delIds, [789, 456], 'Khi bấm Đóng phải xóa cả tin nhắn bot (789) và tin nhắn lệnh (456)');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('35. Tin nhắn giao dịch có nút Thêm/Sửa ghi chú & Làm mới, tự động cập nhật tin nhắn sau khi nhập', async () => {
  const { formatTransactionAlertMessage, handleTelegramWebhook } = await import('../src/telegram/bot.js');

  const source = { id: 1, alias_name: 'Quỹ Demo', balance: 500000 };
  let txRow = {
    id: 77,
    source_id: 1,
    chat_id: '10001',
    tx_type: 'expense',
    amount: -120000,
    description: 'Cửa hàng A',
    detail: 'Thanh toán hóa đơn',
    note: null,
    tx_time_str: '13/12/2026, 09:30',
    tx_timestamp: 1797129000,
  };

  const initial = formatTransactionAlertMessage(source, txRow);
  assert.equal(initial.reply_markup.inline_keyboard[0][0].text, '📝 Thêm ghi chú');
  assert.equal(initial.reply_markup.inline_keyboard[0][0].callback_data, 'tx:note:77');
  assert.equal(initial.reply_markup.inline_keyboard[0][1].text, '🔄 Làm mới');
  assert.equal(initial.reply_markup.inline_keyboard[0][1].callback_data, 'tx:refresh:77');

  let pending = null;
  const apiCalls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    apiCalls.push({ url: String(url), body });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 901 } }), { status: 200 });
  };

  const mockDb = {
    prepare() {
      return {
        bind(k) {
          return {
            async first() {
              if (k === 'telegram_bot_token') return { value: '123456:TEST_TOKEN' };
              return null;
            },
          };
        },
      };
    },
  };
  const deps = {
    getTransactionForChat: async (_env, id) => (Number(id) === 77 ? { tx: { ...txRow }, source: { ...source } } : null),
    updateTransactionNote: async (_env, id, note) => {
      if (Number(id) === 77) txRow.note = note || null;
      return { ...txRow };
    },
    savePendingInput: async (_env, _chatId, payload) => { pending = payload; },
    getPendingInput: async () => pending,
    clearPendingInput: async () => { pending = null; },
  };

  try {
    // 1) Bấm nút Thêm ghi chú
    const reqNoteBtn = new Request('https://example.com/telegram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'test-wh-sec' },
      body: JSON.stringify({
        callback_query: {
          id: 'cq-note-1',
          from: { id: 10001, first_name: 'Demo' },
          data: 'tx:note:77',
          message: { message_id: 500, chat: { id: 10001, type: 'private' } },
        },
      }),
    });
    await handleTelegramWebhook(reqNoteBtn, { DB: mockDb, TELEGRAM_WEBHOOK_SECRET: 'test-wh-sec' }, null, deps);
    assert.equal(pending?.type, 'tx_note');
    assert.equal(pending?.txId, 77);
    assert.equal(pending?.alertMessageId, 500);

    // 2) Nhập nội dung ghi chú -> lưu DB + tự động refresh tin nhắn gốc #500
    const reqNoteText = new Request('https://example.com/telegram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'test-wh-sec' },
      body: JSON.stringify({
        message: {
          message_id: 501,
          chat: { id: 10001, type: 'private' },
          from: { id: 10001, first_name: 'Demo' },
          text: 'Tiền ăn trưa nhóm',
        },
      }),
    });
    await handleTelegramWebhook(reqNoteText, { DB: mockDb, TELEGRAM_WEBHOOK_SECRET: 'test-wh-sec' }, null, deps);
    assert.equal(txRow.note, 'Tiền ăn trưa nhóm');
    const editAfterNote = apiCalls.find((c) => c.url.includes('/editMessageText') && c.body.message_id === 500);
    assert.ok(editAfterNote, 'Phải tự động cập nhật lại tin nhắn giao dịch gốc #500');
    assert.ok(editAfterNote.body.text.includes('Tiền ăn trưa nhóm'), 'Tin nhắn gốc phải hiển thị ghi chú mới');
    assert.equal(editAfterNote.body.reply_markup.inline_keyboard[0][0].text, '📝 Sửa ghi chú');

    // 3) Sửa ghi chú từ Web rồi bấm nút 🔄 Làm mới -> cập nhật lại nội dung mới nhất
    txRow.note = 'Đã sửa trên Web';
    source.balance = 450000;
    const reqRefresh = new Request('https://example.com/telegram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'test-wh-sec' },
      body: JSON.stringify({
        callback_query: {
          id: 'cq-ref-1',
          from: { id: 10001, first_name: 'Demo' },
          data: 'tx:refresh:77',
          message: { message_id: 500, chat: { id: 10001, type: 'private' } },
        },
      }),
    });
    await handleTelegramWebhook(reqRefresh, { DB: mockDb, TELEGRAM_WEBHOOK_SECRET: 'test-wh-sec' }, null, deps);
    const editCalls = apiCalls.filter((c) => c.url.includes('/editMessageText') && c.body.message_id === 500);
    const latestEdit = editCalls[editCalls.length - 1];
    assert.ok(latestEdit.body.text.includes('Đã sửa trên Web'), 'Nút Làm mới phải tải lại ghi chú mới nhất từ DB');
    assert.ok(latestEdit.body.text.includes('450.000'), 'Nút Làm mới phải cập nhật số dư mới nhất');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('36. renderAppHtml hiển thị tên phần mềm tùy chỉnh an toàn và fallback mặc định', async () => {
  const { renderAppHtml } = await import('../src/ui/page.js');

  const customHtml = renderAppHtml({ appName: 'Quỹ Nội Bộ <VIP>' });
  assert.ok(customHtml.includes('<title>Quỹ Nội Bộ &lt;VIP&gt;</title>'));
  assert.ok(customHtml.includes('id="login-app-title"'));
  assert.ok(customHtml.includes('id="header-app-title"'));
  assert.ok(customHtml.includes('>Quỹ Nội Bộ &lt;VIP&gt;</h1>'));
  assert.ok(!customHtml.includes('<VIP>'), 'Phải escape HTML để chống XSS');

  const defaultHtml = renderAppHtml({});
  assert.ok(defaultHtml.includes('<title>CAKE • Quản lý quỹ chung</title>'));
});

test('37. createShareLink lưu người tạo, nguồn tạo và listShareLinks trả đủ metadata nguồn gốc', async () => {
  const { createShareLink, listShareLinks } = await import('../src/db/queries.js');

  const captured = [];
  const mockDb = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async run() {
              captured.push({ sql, args });
              return { meta: { changes: 1 } };
            },
            async all() {
              captured.push({ sql, args });
              return {
                results: [{
                  id: 'sh-1',
                  created_by_chat_id: '-100123',
                  created_by_role: 'chat',
                  created_by_name: 'Nguyen A (@nguyena)',
                  created_from: 'Telegram Bot · Nhóm Demo',
                  created_by_display: 'Nguyen A (@nguyena)',
                  created_from_display: 'Telegram Bot · Nhóm Demo',
                  title: 'Public: Quỹ Demo',
                  source_ids: '1',
                  share_url: 'https://example.com/?token=abc',
                  expires_at: 0,
                  revoked: 0,
                  created_at: 1797129000,
                }],
              };
            },
          };
        },
      };
    },
  };

  await createShareLink(mockDb, {
    id: 'sh-1',
    createdByChatId: '-100123',
    createdByRole: 'chat',
    createdByName: 'Nguyen A (@nguyena)',
    createdFrom: 'Telegram Bot · Nhóm Demo',
    title: 'Public: Quỹ Demo',
    sourceIds: '1',
    shareUrl: 'https://example.com/?token=abc',
    expiresAt: 0,
  });

  const insertCall = captured.find((c) => c.sql.includes('INSERT INTO share_links'));
  assert.ok(insertCall && insertCall.sql.includes('created_by_name') && insertCall.sql.includes('created_from'));
  assert.equal(insertCall.args[3], 'Nguyen A (@nguyena)');
  assert.equal(insertCall.args[4], 'Telegram Bot · Nhóm Demo');

  const items = await listShareLinks(mockDb, { isAdmin: true });
  assert.equal(items.length, 1);
  assert.equal(items[0].created_by_display, 'Nguyen A (@nguyena)');
  assert.equal(items[0].created_from_display, 'Telegram Bot · Nhóm Demo');
  const selectCall = captured.find((c) => c.sql.includes('LEFT JOIN bot_users'));
  assert.ok(selectCall, 'listShareLinks phải LEFT JOIN bot_users để suy luận nguồn cho link cũ');
});

test('38. parseAllowedDomains & normalizeAllowedDomainsStr hỗ trợ nhiều tên miền hợp lệ và khử trùng lặp', async () => {
  const { parseAllowedDomains, normalizeAllowedDomainsStr } = await import('../src/index.js');

  const list = parseAllowedDomains('https://app.example.com/path, backup.example.com\nAPP.EXAMPLE.COM; third.example.com:8443');
  assert.deepEqual(list, ['app.example.com', 'backup.example.com', 'third.example.com:8443']);
  assert.equal(
    normalizeAllowedDomainsStr('a.example.com, b.example.com, a.example.com'),
    'a.example.com, b.example.com'
  );
  assert.deepEqual(parseAllowedDomains('   '), []);
  assert.throws(() => parseAllowedDomains('valid.example.com, invalid_domain!'));
});

test('39. clampScanPolicy, getScanPolicy, pruneOldScanLogs và listScanLogs hoạt động chính xác', async () => {
  const { clampScanPolicy, getScanPolicy, pruneOldScanLogs, listScanLogs } = await import('../src/db/queries.js');

  assert.deepEqual(clampScanPolicy({ maxConsecutiveErrors: 100, logRetentionDays: 500 }), {
    maxConsecutiveErrors: 50,
    logRetentionDays: 365,
    logLevel: 'all',
  });
  assert.deepEqual(clampScanPolicy({ maxConsecutiveErrors: 0, logRetentionDays: -5 }), {
    maxConsecutiveErrors: 3,
    logRetentionDays: 7,
    logLevel: 'all',
  });

  const executed = [];
  const mockDb = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (args[0] === 'max_consecutive_scan_errors') return { value: '5' };
              if (args[0] === 'log_retention_days') return { value: '14' };
              return null;
            },
            async run() {
              executed.push({ sql, args });
              return { meta: { changes: 12 } };
            },
            async all() {
              executed.push({ sql, args });
              return {
                results: [{ id: 1, source_id: 2, status: 'error', new_tx_count: 0, duration_ms: 420, error_message: 'Timeout', scanned_at: 1797129000, alias_name: 'Quỹ A', job_no: 1 }],
              };
            },
          };
        },
        async first() {
          return { total: 10, errors: 2, oldest_at: 1797000000 };
        },
      };
    },
  };

  const policy = await getScanPolicy(mockDb);
  assert.deepEqual(policy, { maxConsecutiveErrors: 5, logRetentionDays: 14, logLevel: 'all' });

  const deleted = await pruneOldScanLogs(mockDb, 14);
  assert.equal(deleted, 12);
  assert.ok(executed.some((e) => e.sql.includes('DELETE FROM scan_logs WHERE scanned_at < ?')));

  const logs = await listScanLogs(mockDb, { status: 'error', limit: 20 });
  assert.equal(logs.items.length, 1);
  assert.equal(logs.stats.total, 10);
  assert.equal(logs.stats.errors, 2);
});

test('40. importTransactionsToSource tính đúng tx_hash riêng từng dòng, khớp hash Cake live và tự sửa hash lỗi cũ', async () => {
  const { importTransactionsToSource } = await import('../src/index.js');
  const { computeTxHash } = await import('../src/cake/parser.js');

  const source = { id: 1, chat_id: '-100123', encoded_id: 'demo_encoded_id_01' };
  const brokenHash = await computeTxHash('[object Object]', undefined);

  // Giả lập bảng transactions trong D1 có sẵn 1 dòng cũ dính hash lỗi
  const rows = [
    {
      id: 10,
      source_id: 1,
      tx_hash: brokenHash,
      title: 'Chuyển tiền',
      description: 'Tới NGUYEN VAN A',
      detail: 'Chi quy mua van phong pham thang 9',
      amount: -300000,
      tx_time_str: '08/09/2026, 18:01',
    },
  ];
  let nextId = 11;

  const mockDb = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            _sql: sql,
            _args: args,
            async first() {
              if (sql.includes('FROM transactions') && sql.includes('WHERE source_id = ? AND tx_hash = ?')) {
                return rows.find((r) => r.source_id === args[0] && r.tx_hash === args[1]) || null;
              }
              return null;
            },
            async run() {
              if (sql.includes('UPDATE transactions SET tx_hash = ? WHERE id = ?')) {
                const target = rows.find((r) => r.id === args[1]);
                if (target) target.tx_hash = args[0];
                return { meta: { changes: target ? 1 : 0 } };
              }
              if (sql.includes('DELETE FROM transactions WHERE id = ?')) {
                const idx = rows.findIndex((r) => r.id === args[0]);
                if (idx >= 0) rows.splice(idx, 1);
                return { meta: { changes: idx >= 0 ? 1 : 0 } };
              }
              return { meta: { changes: 0 } };
            },
          };
        },
      };
    },
    async batch(stmts) {
      return stmts.map((st) => {
        const [sourceId, _chatId, txHash, title, description, detail, amount, _txType, txTimeStr] = st._args;
        const dup = rows.find((r) => r.source_id === sourceId && r.tx_hash === txHash);
        if (dup) return { meta: { changes: 0 } };
        const id = nextId++;
        rows.push({ id, source_id: sourceId, tx_hash: txHash, title, description, detail, amount, tx_time_str: txTimeStr });
        return { meta: { changes: 1, last_row_id: id } };
      });
    },
  };

  const incoming = [
    {
      txTimeStr: '08/09/2026, 18:01',
      txTimestamp: 1788865260,
      txType: 'expense',
      amount: -300000,
      title: 'Chuyển tiền',
      description: 'Tới NGUYEN VAN A',
      detail: 'Chi quy mua van phong pham thang 9',
      note: '',
    },
    {
      txTimeStr: '08/09/2026, 12:19',
      txTimestamp: 1788844740,
      txType: 'expense',
      amount: -150000,
      title: 'Chuyển tiền',
      description: 'Tới TRAN THI B',
      detail: 'Chi quy mua nuoc uong',
      note: '',
    },
    {
      txTimeStr: '01/09/2026, 14:59',
      txTimestamp: 1788249540,
      txType: 'income',
      amount: 100000,
      title: 'Nhận tiền',
      description: 'Từ DEMO BANK',
      detail: 'member01 dong quy thang 9 2026',
      note: '',
    },
  ];

  const stats = await importTransactionsToSource(mockDb, source, incoming);
  assert.equal(stats.total_received, 3);
  assert.equal(stats.inserted_count, 2, '2 giao dịch mới phải được import');
  assert.equal(stats.skipped_duplicates, 1, 'Dòng 08/09/2026 đã được sửa hash nên bỏ qua đúng 1 trùng');
  assert.equal(rows.length, 3, 'Tổng bảng phải có đúng 3 giao dịch không trùng');

  // Kiểm tra hash sinh ra khớp 100% với computeTxHash của Cake live
  const expectedLiveHash = await computeTxHash('demo_encoded_id_01', {
    time: '01/09/2026, 14:59',
    amount: 100000,
    title: 'Nhận tiền',
    description: 'Từ DEMO BANK',
    detail: 'member01 dong quy thang 9 2026',
  });
  assert.ok(rows.some((r) => r.tx_hash === expectedLiveHash), 'tx_hash import phải khớp với tx_hash quét live');
  assert.ok(!rows.some((r) => r.tx_hash === brokenHash), 'Không còn dòng nào mang hash lỗi cũ');
});

test('41. normalizeShareAlias & updateShareLinkAlias chống trùng alias và chặn trùng route hệ thống', async () => {
  const { normalizeShareAlias, updateShareLinkAlias, buildShareAliasUrl } = await import('../src/db/queries.js');

  assert.equal(normalizeShareAlias('/Quy-OCC/'), 'quy-occ');
  assert.equal(normalizeShareAlias('  quy_2026  '), 'quy_2026');
  assert.equal(normalizeShareAlias('   '), null);
  assert.equal(buildShareAliasUrl('https://example.com/?token=abc', 'quy-occ'), 'https://example.com/quy-occ');

  // Chặn path trùng chức năng / route hệ thống
  for (const reserved of ['api', 'admin', 'login', 'telegram', 'webhook', 'dashboard', 'settings', 'share']) {
    assert.throws(() => normalizeShareAlias(reserved), /trùng với chức năng hệ thống/);
  }
  // Chặn định dạng sai
  assert.throws(() => normalizeShareAlias('ab'));
  assert.throws(() => normalizeShareAlias('quy/occ'));
  assert.throws(() => normalizeShareAlias('quy.occ'));
  assert.throws(() => normalizeShareAlias('quy occ'));

  // Chặn trùng giữa 2 link đang hoạt động, cho phép xóa alias
  const links = [
    { id: 'sh-1', created_by_chat_id: '100', title: 'Quỹ A', share_url: 'https://example.com/?token=t1', alias: 'quy-a', revoked: 0 },
    { id: 'sh-2', created_by_chat_id: '100', title: 'Quỹ B', share_url: 'https://example.com/?token=t2', alias: null, revoked: 0 },
  ];
  const mockDb = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.includes('WHERE s.id = ?')) {
                return links.find((l) => l.id === args[0]) || null;
              }
              if (sql.includes('WHERE alias = ? AND revoked = 0 AND id != ?')) {
                return links.find((l) => (l.alias || '').toLowerCase() === args[0] && l.revoked === 0 && l.id !== args[1]) || null;
              }
              return null;
            },
            async run() {
              if (sql.includes('UPDATE share_links SET alias = ? WHERE id = ?')) {
                const target = links.find((l) => l.id === args[1]);
                if (target) target.alias = args[0];
                return { meta: { changes: target ? 1 : 0 } };
              }
              return { meta: { changes: 0 } };
            },
          };
        },
      };
    },
  };

  await assert.rejects(
    () => updateShareLinkAlias(mockDb, 'sh-2', 'quy-a', { isAdmin: false, chatId: '100' }),
    (err) => err.status === 409 && /đã được dùng/.test(err.message)
  );

  const updated = await updateShareLinkAlias(mockDb, 'sh-2', '/Quy-B/', { isAdmin: false, chatId: '100' });
  assert.equal(updated.alias, 'quy-b');

  const cleared = await updateShareLinkAlias(mockDb, 'sh-2', '', { isAdmin: false, chatId: '100' });
  assert.equal(cleared.alias, null);
});

test('42. Telegram Bot inline đặt/sửa/xóa alias cho link chia sẻ', async () => {
  const { handleTelegramWebhook } = await import('../src/telegram/bot.js');
  const { normalizeShareAlias } = await import('../src/db/queries.js');

  const shareRow = {
    id: 'sh-tele-1',
    created_by_chat_id: '10001',
    title: 'Public: Quỹ Demo',
    share_url: 'https://example.com/?token=tok123',
    alias: null,
    revoked: 0,
  };
  let pending = null;
  const apiCalls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    apiCalls.push({ url: String(url), body });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 600 + apiCalls.length } }), { status: 200 });
  };

  const mockDb = {
    prepare() {
      return {
        bind(k) {
          return {
            async first() {
              if (k === 'telegram_bot_token') return { value: '123456:TEST_TOKEN' };
              return null;
            },
          };
        },
      };
    },
  };
  const deps = {
    getShareLinkById: async (_env, id) => (id === shareRow.id ? { ...shareRow } : null),
    updateShareLinkAlias: async (_env, id, rawAlias) => {
      if (id !== shareRow.id) throw new Error('Not found');
      const slug = normalizeShareAlias(rawAlias);
      shareRow.alias = slug;
      return { ...shareRow };
    },
    savePendingInput: async (_env, _cid, payload) => { pending = payload; },
    getPendingInput: async () => pending,
    clearPendingInput: async () => { pending = null; },
  };

  try {
    // 1) Bấm nút inline cmd:share_alias:sh-tele-1
    await handleTelegramWebhook(
      new Request('https://example.com/api/telegram/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'test-wh-sec' },
        body: JSON.stringify({
          callback_query: {
            id: 'cq-alias-1',
            from: { id: 10001, first_name: 'Demo' },
            data: 'cmd:share_alias:sh-tele-1',
            message: { message_id: 500, chat: { id: 10001, type: 'private' } },
          },
        }),
      }),
      { DB: mockDb, TELEGRAM_WEBHOOK_SECRET: 'test-wh-sec' },
      null,
      deps
    );
    assert.equal(pending?.type, 'share_alias');
    assert.equal(pending?.shareId, 'sh-tele-1');

    // 2) Nhập path trùng hệ thống ("admin") -> báo lỗi & giữ nguyên pending để nhập lại
    await handleTelegramWebhook(
      new Request('https://example.com/api/telegram/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'test-wh-sec' },
        body: JSON.stringify({
          message: {
            message_id: 501,
            chat: { id: 10001, type: 'private' },
            from: { id: 10001, first_name: 'Demo' },
            text: 'admin',
          },
        }),
      }),
      { DB: mockDb, TELEGRAM_WEBHOOK_SECRET: 'test-wh-sec' },
      null,
      deps
    );
    assert.equal(shareRow.alias, null);
    assert.equal(pending?.type, 'share_alias', 'Phải giữ phiên nhập để người dùng thử lại');

    // 3) Nhập path hợp lệ ("quy-demo") -> lưu thành công và gửi link rút gọn
    await handleTelegramWebhook(
      new Request('https://example.com/api/telegram/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'test-wh-sec' },
        body: JSON.stringify({
          message: {
            message_id: 502,
            chat: { id: 10001, type: 'private' },
            from: { id: 10001, first_name: 'Demo' },
            text: 'quy-demo',
          },
        }),
      }),
      { DB: mockDb, TELEGRAM_WEBHOOK_SECRET: 'test-wh-sec' },
      null,
      deps
    );
    assert.equal(shareRow.alias, 'quy-demo');
    const okMsg = apiCalls.find((c) => c.url.includes('/sendMessage') && c.body?.text?.includes('https://example.com/quy-demo'));
    assert.ok(okMsg, 'Phải gửi xác nhận kèm URL rút gọn https://example.com/quy-demo');
    assert.equal(okMsg.body.reply_markup.inline_keyboard[0][1].callback_data, 'cmd:share_alias:sh-tele-1');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('43. insertWebhookLog ẩn query secret, lưu log_type=webhook vào scan_logs và listScanLogs lọc được theo logType', async () => {
  const { insertWebhookLog, listScanLogs, sanitizeWebhookUrlForLog } = await import('../src/db/queries.js');

  assert.equal(
    sanitizeWebhookUrlForLog('https://hook.example.com/cake/notify?token=secret123&k=1'),
    'https://hook.example.com/cake/notify'
  );

  const inserted = [];
  const queried = [];
  const mockDb = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async run() {
              inserted.push({ sql, args });
              return { meta: { changes: 1 } };
            },
            async all() {
              queried.push({ sql, args });
              return {
                results: [
                  {
                    id: 9,
                    source_id: 2,
                    log_type: 'webhook',
                    status: 'success',
                    new_tx_count: 1,
                    duration_ms: 145,
                    error_message: '[Tự động · new_transaction] HTTP 200 → https://hook.example.com/cake/notify',
                    scanned_at: 1797130000,
                    alias_name: 'Quỹ Demo',
                    job_no: 1,
                  },
                ],
              };
            },
          };
        },
        async first() {
          return { total: 5, errors: 1, webhooks: 2, oldest_at: 1797100000 };
        },
      };
    },
  };

  await insertWebhookLog(mockDb, {
    sourceId: 2,
    ok: true,
    statusCode: 200,
    durationMs: 145,
    eventType: 'new_transaction',
    trigger: 'auto',
    url: 'https://hook.example.com/cake/notify?token=secret123',
    txCount: 1,
  });

  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].args[1], 'webhook');
  assert.equal(inserted[0].args[2], 'success');
  assert.ok(inserted[0].args[5].includes('HTTP 200 → https://hook.example.com/cake/notify'));
  assert.ok(!inserted[0].args[5].includes('secret123'), 'Không được lộ query token trong log');

  const res = await listScanLogs(mockDb, { logType: 'webhook', limit: 20 });
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].log_type, 'webhook');
  assert.equal(res.stats.webhooks, 2);
  assert.ok(queried[0].sql.includes("COALESCE(l.log_type, 'scan') = ?"));
});

test('44. buildFormalShareAnnouncement và nút thông báo link alias trên Telegram/Web chỉ chứa alias URL', async () => {
  const { handleTelegramWebhook, buildFormalShareAnnouncement } = await import('../src/telegram/bot.js');
  const aliasUrl = 'https://stmt.example.com/quy-demo';
  const msg = buildFormalShareAnnouncement({
    title: 'Public: Quỹ Demo',
    aliasUrl,
    appName: 'CAKE • Quản lý quỹ chung',
    expiresAt: 0,
  });
  assert.ok(msg.includes('THÔNG BÁO CÔNG KHAI SAO KÊ QUỸ'));
  assert.ok(msg.includes('Quỹ Demo'));
  assert.ok(msg.includes(aliasUrl));
  assert.ok(!msg.includes('?token='), 'Thông báo chỉ được chứa link alias, không chứa token');

  const html = renderAppHtml({ role: 'admin', appName: 'CAKE • Quản lý quỹ chung' });
  assert.ok(html.includes('data-tab="admin-logs"'), 'Phải có tab Nhật ký riêng');
  assert.ok(html.includes('id="tab-admin-logs"'), 'Phải có section tab-admin-logs riêng');
  assert.ok(html.includes('id="tele-send-form"'), 'Phải có form gửi tin nhắn từ Telegram Bot');
  assert.ok(html.includes('id="share-announce-modal"'), 'Phải có modal gửi thông báo link alias');

  const sentMessages = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/sendMessage')) {
      sentMessages.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ ok: true, result: { message_id: 901 } }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };
  try {
    const fakeEnv = {
      TELEGRAM_WEBHOOK_SECRET: 'test-wh-sec',
      DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => ({ value: '123456:FAKE_TOKEN' }),
            run: async () => ({ meta: { changes: 1 } }),
            all: async () => ({ results: [] }),
          }),
        }),
      },
    };
    const shareItem = {
      id: 'sh_demo_01',
      title: 'Public: Quỹ Demo',
      share_url: 'https://stmt.example.com/?token=super-secret-long-token',
      alias: 'quy-demo',
      revoked: 0,
      expires_at: 0,
      created_by_chat_id: '555001',
    };
    const deps = {
      isTelegramAdmin: async () => true,
      getShareLinkById: async () => shareItem,
      getAppName: async () => 'CAKE • Quản lý quỹ chung',
      upsertBotUser: async () => {},
      isBotUserBlocked: async () => false,
    };
    const req = new Request('https://stmt.example.com/api/telegram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'test-wh-sec' },
      body: JSON.stringify({
        callback_query: {
          id: 'cq_ann_1',
          from: { id: 555001, first_name: 'Admin' },
          message: { message_id: 77, chat: { id: -100999888, type: 'supergroup', title: 'Nhóm Quỹ Demo' } },
          data: 'cmd:share_announce:sh_demo_01',
        },
      }),
    });
    await handleTelegramWebhook(req, fakeEnv, null, deps);
    assert.equal(sentMessages.length, 1);
    assert.equal(String(sentMessages[0].chat_id), '-100999888');
    assert.ok(sentMessages[0].text.includes('https://stmt.example.com/quy-demo'));
    assert.ok(!sentMessages[0].text.includes('super-secret-long-token'), 'Không được lộ token URL trong thông báo');
    const kb = sentMessages[0].reply_markup?.inline_keyboard || [];
    assert.equal(kb.length, 1, 'Không gắn thêm nút Đóng vào thông báo trang trọng');
    assert.equal(kb[0][0].url, 'https://stmt.example.com/quy-demo');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('45. Gửi thông báo Telegram khi nâng cấp giới hạn (quota) hoặc đổi quyền (role) cho user', async () => {
  const { handleTelegramWebhook, buildQuotaChangeNotification, buildRoleChangeNotification } = await import('../src/telegram/bot.js');

  const qMsg = buildQuotaChangeNotification({ maxSources: 10, minScanInterval: 3, appName: 'CAKE • Quản lý quỹ chung' });
  assert.ok(qMsg.includes('10 quỹ'));
  assert.ok(qMsg.includes('3 phút/lần'));

  const rPromote = buildRoleChangeNotification({ isTeleAdmin: true, appName: 'CAKE • Quản lý quỹ chung' });
  assert.ok(rPromote.includes('Quản trị viên (Tele Admin)'));

  const rDemote = buildRoleChangeNotification({ isTeleAdmin: false, appName: 'CAKE • Quản lý quỹ chung' });
  assert.ok(rDemote.includes('Người dùng tiêu chuẩn (User)'));

  const apiCalls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    apiCalls.push({ url: u, body: init?.body ? JSON.parse(init.body) : null });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 950 } }), { status: 200 });
  };
  try {
    const fakeEnv = {
      TELEGRAM_WEBHOOK_SECRET: 'test-wh-sec',
      DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => ({ value: '123456:FAKE_TOKEN' }),
            run: async () => ({ meta: { changes: 1 } }),
            all: async () => ({ results: [] }),
          }),
        }),
      },
    };
    const deps = {
      isTelegramAdmin: async () => true,
      updateBotUserQuota: async (_e, _id, { maxSources, minScanInterval }) => ({
        max_sources: maxSources,
        min_scan_interval: minScanInterval,
      }),
      getAppName: async () => 'CAKE • Quản lý quỹ chung',
      upsertBotUser: async () => {},
      isBotUserBlocked: async () => false,
    };
    const req = new Request('https://stmt.example.com/api/telegram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'test-wh-sec' },
      body: JSON.stringify({
        callback_query: {
          id: 'cq_quota_1',
          from: { id: 999001, first_name: 'Admin' },
          message: { message_id: 88, chat: { id: 999001, type: 'private' } },
          data: 'quota:set:888002:10:3',
        },
      }),
    });
    await handleTelegramWebhook(req, fakeEnv, null, deps);
    const userNotif = apiCalls.find((c) => c.url.includes('/sendMessage') && String(c.body?.chat_id) === '888002');
    assert.ok(userNotif, 'Phải gửi tin nhắn thông báo nâng cấp tới user 888002');
    assert.ok(userNotif.body.text.includes('10 quỹ'));
    assert.ok(userNotif.body.text.includes('3 phút/lần'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('46. Bảo mật SSRF Webhook (IPv6, 127.0.0.0/8, CGNAT, .internal, redirect:manual chặn 3xx) và SRI Chart.js', async () => {
  const { sendWebhookNotification } = await import('../src/telegram/bot.js');

  const blockedUrls = [
    'http://[::1]/hook',
    'http://[::]/hook',
    'http://[::ffff:127.0.0.1]/hook',
    'http://[fc00::1]/hook',
    'http://[fe80::1]/hook',
    'http://127.0.0.2/hook',
    'http://0.0.0.1/hook',
    'http://100.64.0.1/hook',
    'http://localhost./hook',
    'http://sub.localhost/hook',
    'http://metadata.google.internal/computeMetadata/v1/',
  ];
  for (const bad of blockedUrls) {
    assert.throws(() => normalizeWebhookUrl(bad), /SSRF/, `Phải chặn SSRF cho ${bad}`);
  }
  assert.equal(normalizeWebhookUrl('https://hook.example.com/notify'), 'https://hook.example.com/notify');

  let capturedInit = null;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    capturedInit = init;
    return new Response('ok', { status: 200 });
  };
  try {
    await sendWebhookNotification(
      { id: 1, alias_name: 'Quỹ Demo', webhook_url: 'https://hook.example.com/notify' },
      { type: 'webhook_test', source: { id: 1, alias_name: 'Quỹ Demo' } }
    );
    assert.equal(capturedInit?.redirect, 'manual', 'Webhook fetch bắt buộc dùng redirect: manual (tương thích Cloudflare Workers)');

    globalThis.fetch = async () => new Response('', { status: 302, headers: { Location: 'http://127.0.0.1/internal' } });
    const redirRes = await sendWebhookNotification(
      { id: 1, alias_name: 'Quỹ Demo', webhook_url: 'https://hook.example.com/notify' },
      { type: 'webhook_test', source: { id: 1, alias_name: 'Quỹ Demo' } }
    );
    assert.equal(redirRes.ok, false, 'Phải từ chối phản hồi HTTP 3xx từ Webhook');
    assert.equal(redirRes.status, 302);
    assert.match(redirRes.responsePreview, /SSRF/i);
  } finally {
    globalThis.fetch = origFetch;
  }

  const html = renderAppHtml({ role: 'admin', appName: 'CAKE • Quản lý quỹ chung' });
  assert.ok(html.includes('integrity="sha384-NrKB+u6Ts6AtkIhwPixiKTzgSKNblyhlk0Sohlgar9UHUBzai/sgnNNWWd291xqt"'));
  assert.ok(html.includes('crossorigin="anonymous"'));
});

test('47) Docker/Local server.mjs: D1 SQLite shim & buildRequestUrl tương thích ngược', async () => {
  const { createD1Shim, buildRequestUrl } = await import('../server.mjs');

  const execLog = [];
  const rowsStore = [];
  const fakeSqlite = {
    exec(sql) {
      execLog.push(sql);
    },
    prepare(sql) {
      return {
        get(...params) {
          if (sql.includes('SELECT id, name')) return rowsStore.find((r) => r.id === params[0]);
          return undefined;
        },
        all(...params) {
          if (sql.includes('SELECT * FROM demo')) return rowsStore.filter((r) => r.active === params[0]);
          return [...rowsStore];
        },
        run(...params) {
          if (sql.includes('FAIL_BATCH')) throw new Error('boom');
          const id = rowsStore.length + 1;
          rowsStore.push({ id, name: params[0], active: params[1], note: params[2] });
          return { changes: 1, lastInsertRowid: id };
        },
      };
    },
  };

  const db = createD1Shim(fakeSqlite);
  const ins = await db.prepare('INSERT INTO demo VALUES (?, ?, ?)').bind('Quỹ A', true, undefined).run();
  assert.equal(ins.success, true);
  assert.equal(ins.meta.changes, 1);
  assert.equal(ins.meta.last_row_id, 1);
  assert.equal(rowsStore[0].active, 1);
  assert.equal(rowsStore[0].note, null);

  const one = await db.prepare('SELECT id, name FROM demo WHERE id = ?').bind(1).first();
  assert.equal(one?.name, 'Quỹ A');
  const colOnly = await db.prepare('SELECT id, name FROM demo WHERE id = ?').bind(1).first('name');
  assert.equal(colOnly, 'Quỹ A');

  const list = await db.prepare('SELECT * FROM demo WHERE active = ?').bind(true).all();
  assert.equal(list.results.length, 1);

  const batchRes = await db.batch([
    db.prepare('INSERT INTO demo VALUES (?, ?, ?)').bind('Quỹ B', false, null),
    db.prepare('SELECT * FROM demo WHERE active = ?').bind(0),
  ]);
  assert.equal(batchRes.length, 2);
  assert.equal(batchRes[0].meta.last_row_id, 2);
  assert.equal(batchRes[1].results.length, 1);
  assert.ok(execLog.includes('BEGIN IMMEDIATE') && execLog.includes('COMMIT'));

  await assert.rejects(
    () => db.batch([db.prepare('FAIL_BATCH')]),
    /boom/
  );
  assert.ok(execLog.includes('ROLLBACK'), 'Batch lỗi phải rollback transaction');

  assert.equal(
    buildRequestUrl({ url: '/api/health', headers: { host: 'localhost:8787' } }, '', 8787),
    'http://localhost:8787/api/health'
  );
  assert.equal(
    buildRequestUrl(
      { url: '/s/quy-demo', headers: { host: '127.0.0.1:8787', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'evil.example.com' } },
      '',
      8787
    ),
    'http://127.0.0.1:8787/s/quy-demo'
  );
  const prevTrustProxy = process.env.TRUST_PROXY;
  process.env.TRUST_PROXY = '1';
  try {
    assert.equal(
      buildRequestUrl(
        { url: '/s/quy-demo', headers: { host: '127.0.0.1:8787', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'cake.example.com' } },
        '',
        8787
      ),
      'https://cake.example.com/s/quy-demo'
    );
  } finally {
    if (prevTrustProxy === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = prevTrustProxy;
  }
  assert.equal(
    buildRequestUrl({ url: '/?tab=logs', headers: { host: '127.0.0.1:8787' } }, 'https://public.example.com/', 8787),
    'https://public.example.com/?tab=logs'
  );
});

test('48) Cấu hình Log Level (all / changes_and_errors / error / off) lọc ghi log chính xác', async () => {
  const { clampScanPolicy, shouldWriteScanLog } = await import('../src/db/queries.js');

  assert.equal(clampScanPolicy({ logLevel: 'invalid' }).logLevel, 'all');
  assert.equal(clampScanPolicy({ logLevel: 'error' }).logLevel, 'error');
  assert.equal(clampScanPolicy({ logLevel: 'changes_and_errors' }).logLevel, 'changes_and_errors');
  assert.equal(clampScanPolicy({ logLevel: 'off' }).logLevel, 'off');

  assert.equal(shouldWriteScanLog('off', { status: 'error', newTxCount: 5 }), false);
  assert.equal(shouldWriteScanLog('error', { status: 'success', newTxCount: 3 }), false);
  assert.equal(shouldWriteScanLog('error', { status: 'error', newTxCount: 0 }), true);

  assert.equal(shouldWriteScanLog('changes_and_errors', { status: 'success', newTxCount: 0, logType: 'scan' }), false);
  assert.equal(shouldWriteScanLog('changes_and_errors', { status: 'success', newTxCount: 2, logType: 'scan' }), true);
  assert.equal(shouldWriteScanLog('changes_and_errors', { status: 'error', newTxCount: 0, logType: 'webhook' }), true);
  assert.equal(shouldWriteScanLog('changes_and_errors', { status: 'success', newTxCount: 0, logType: 'webhook', errorMessage: '[Test] HTTP 200' }), true);

  assert.equal(shouldWriteScanLog('all', { status: 'success', newTxCount: 0 }), true);
});

test('49) Đồng nhất insertJobLog / insertWebhookLog / insertScanLog và lọc theo log_level', async () => {
  const { insertJobLog, normalizeLogType, listScanLogs } = await import('../src/db/queries.js');

  assert.equal(normalizeLogType('job'), 'job');
  assert.equal(normalizeLogType('webhook'), 'webhook');
  assert.equal(normalizeLogType('unknown'), 'scan');

  let currentLevel = 'error';
  const inserted = [];
  const mockDb = {
    prepare(sql) {
      return {
        async first() {
          if (sql.includes('FROM cake_sources')) return { id: 3 };
          return { total: inserted.length, errors: 1, webhooks: 0, jobs: inserted.length, oldest_at: 1797130000 };
        },
        bind(...args) {
          return {
            async first() {
              if (sql.includes('FROM app_settings')) return { value: currentLevel };
              return null;
            },
            async run() {
              if (sql.includes('INSERT INTO scan_logs')) {
                inserted.push({
                  source_id: args[0],
                  log_type: args[1],
                  status: args[2],
                  new_tx_count: args[3],
                  duration_ms: args[4],
                  error_message: args[5],
                });
              }
              return { meta: { changes: 1 } };
            },
            async all() {
              return { results: inserted };
            },
          };
        },
      };
    },
  };

  // log_level = 'error' -> bỏ qua job thành công, chỉ ghi job có lỗi
  const skippedRes = await insertJobLog(mockDb, {
    title: 'Quét tất cả quỹ',
    status: 'done',
    okCount: 1,
    failCount: 0,
    durationMs: 400,
    detail: 'Hoàn tất',
  });
  assert.equal(skippedRes.skipped, true);
  assert.equal(inserted.length, 0);

  await insertJobLog(mockDb, {
    title: 'Gửi lại 10 GD (Webhook)',
    status: 'done',
    okCount: 8,
    failCount: 2,
    durationMs: 1200,
    detail: 'Thành công 8 • Lỗi 2',
  });
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].source_id, 3);
  assert.equal(inserted[0].log_type, 'job');
  assert.equal(inserted[0].status, 'error');
  assert.match(inserted[0].error_message, /^\[Job · Có lỗi\]/);

  const listRes = await listScanLogs(mockDb, { logType: 'job', limit: 20 });
  assert.equal(listRes.stats.jobs, 1);
});

test('50) Giao diện dùng CSS biên dịch sẵn (không còn Tailwind Play CDN) và lazy-load tab Admin', async () => {
  const { renderAppHtml } = await import('../src/ui/page.js');
  const html = renderAppHtml({ role: 'admin', appName: 'CAKE • Quản lý quỹ chung' });
  assert.equal(html.includes('cdn.tailwindcss.com'), false, 'Phải bỏ Tailwind Play CDN để không biên dịch CSS lúc chạy');
  assert.ok(html.includes('.bg-cake-600'), 'Phải nhúng sẵn CSS Tailwind đã biên dịch');
  assert.ok(html.includes('state.tabLoaded'), 'Phải có cơ chế lazy-load tab Admin');
  assert.ok(html.includes('chart.umd.min.js') && html.includes('defer'), 'Chart.js phải tải với defer không chặn render');
});

test('51) Giao diện gửi lại có ô Bỏ qua (Skip) và tự lọc quỹ chưa cấu hình kênh gửi', async () => {
  const { renderAppHtml } = await import('../src/ui/page.js');
  const html = renderAppHtml({ role: 'admin', appName: 'CAKE • Quản lý quỹ chung' });
  assert.ok(html.includes('id="resend-stat-skip"'), 'Phải có ô thống kê Bỏ qua (Skip)');
  assert.ok(html.includes('preSkippedItems'), 'Phải có logic tự lọc giao dịch của quỹ chưa cấu hình kênh');
});

test('52) Gửi file trong nhóm Telegram: chỉ Owner/Admin nhóm (không tính bot) được gửi CSV/TXT, còn lại im lặng bỏ qua', async () => {
  const { handleTelegramWebhook } = await import('../src/telegram/bot.js');
  const sentMessages = [];
  let importCalled = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/sendMessage')) {
      sentMessages.push(u);
      return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), { status: 200 });
    }
    if (u.includes('/getChatMember')) {
      if (u.includes('user_id=1001')) {
        return new Response(JSON.stringify({ ok: true, result: { status: 'creator', user: { id: 1001, is_bot: false } } }), { status: 200 });
      }
      if (u.includes('user_id=1002')) {
        return new Response(JSON.stringify({ ok: true, result: { status: 'member', user: { id: 1002, is_bot: false } } }), { status: 200 });
      }
      if (u.includes('user_id=9999')) {
        return new Response(JSON.stringify({ ok: true, result: { status: 'administrator', user: { id: 9999, is_bot: true } } }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, result: { status: 'member' } }), { status: 200 });
    }
    if (u.includes('/getFile')) {
      return new Response(JSON.stringify({ ok: true, result: { file_path: 'docs/test.csv' } }), { status: 200 });
    }
    if (u.includes('/file/bot')) {
      return new Response('Thời gian,Số tiền,Loại giao dịch,Đối tác / Mô tả,Nội dung chi tiết,Ghi chú\n13/12/2026 10:00,50000,Thu,Test,Demo,', { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  try {
    const env = {
      TELEGRAM_WEBHOOK_SECRET: 'test-wh-sec',
      DB: {
        prepare(sql) {
          return {
            bind(...args) {
              return {
                first: async () => {
                  if (sql.includes('app_settings') && args[0] === 'telegram_bot_token') {
                    return { value: '123456:TEST_TOKEN' };
                  }
                  return null;
                },
              };
            },
          };
        },
      },
    };
    const deps = {
      getSourcesStatus: async () => [{ id: 1, alias_name: 'Quỹ Demo', encoded_id: 'abc' }],
      importCsvToSource: async () => {
        importCalled++;
        return { source: { id: 1, alias_name: 'Quỹ Demo' }, total_received: 1, inserted_count: 1, skipped_duplicates: 0 };
      },
    };
    const mkDocUpdate = (userId, isBot, fileName, mimeType = 'text/csv') => ({
      message: {
        message_id: 1,
        chat: { id: -100123456, type: 'supergroup', title: 'Nhóm Quỹ' },
        from: { id: userId, is_bot: isBot },
        document: { file_id: 'f1', file_name: fileName, mime_type: mimeType, file_size: 128 },
      },
    });

    // Thành viên thường gửi CSV -> im lặng bỏ qua
    await handleTelegramWebhook(new Request('https://example.com/telegram/webhook', { method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': 'test-wh-sec' }, body: JSON.stringify(mkDocUpdate(1002, false, 'sao-ke.csv')) }), env, null, deps);
    assert.equal(importCalled, 0);
    assert.equal(sentMessages.length, 0);

    // Bot (kể cả là admin nhóm) gửi CSV -> im lặng bỏ qua
    await handleTelegramWebhook(new Request('https://example.com/telegram/webhook', { method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': 'test-wh-sec' }, body: JSON.stringify(mkDocUpdate(9999, true, 'sao-ke.csv')) }), env, null, deps);
    assert.equal(importCalled, 0);
    assert.equal(sentMessages.length, 0);

    // Owner nhóm gửi file không phải CSV/TXT (.pdf) -> im lặng bỏ qua
    await handleTelegramWebhook(new Request('https://example.com/telegram/webhook', { method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': 'test-wh-sec' }, body: JSON.stringify(mkDocUpdate(1001, false, 'hoa-don.pdf', 'application/pdf')) }), env, null, deps);
    assert.equal(importCalled, 0);
    assert.equal(sentMessages.length, 0);

    // Owner nhóm gửi CSV hợp lệ -> import thành công
    await handleTelegramWebhook(new Request('https://example.com/telegram/webhook', { method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': 'test-wh-sec' }, body: JSON.stringify(mkDocUpdate(1001, false, 'sao-ke.csv')) }), env, null, deps);
    assert.equal(importCalled, 1);
    assert.equal(sentMessages.length, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('53) Bảng giao dịch hỗ trợ sort/filter theo tiêu đề cột và giao diện Mobile Card List riêng biệt', () => {
  const html = renderAppHtml({ role: 'admin', appName: 'CAKE • Quản lý quỹ chung' });
  assert.ok(html.includes('id="th-sort-time"'));
  assert.ok(html.includes('id="th-sort-amount"'));
  assert.ok(html.includes('id="th-filter-fund"'));
  assert.ok(html.includes('id="th-filter-type"'));
  assert.ok(html.includes('id="th-filter-partner"'));
  assert.ok(html.includes('id="th-filter-detail"'));
  assert.ok(html.includes('id="tx-mobile-list"'));
  assert.ok(html.includes('id="mob-sort-time"'));
  assert.ok(html.includes('id="mob-sort-amount"'));
  assert.ok(html.includes('id="mob-filter-panel"'));
  assert.ok(html.includes('.md\\:block{display:block}'));
  assert.ok(html.includes('.md\\:hidden{display:none}'));
});

test('54) Trang báo lỗi HTTP (404, 403, 500) render HTML đẹp, thoát XSS và phân biệt API JSON vs Web HTML', async () => {
  const { renderErrorPageHtml } = await import('../src/ui/error-page.js');
  const html404 = renderErrorPageHtml({ status: 404, detail: '/duong-dan/<script>alert(1)</script>', appName: 'Quỹ Test' });
  assert.ok(html404.includes('HTTP 404'));
  assert.ok(html404.includes('Trang hoặc liên kết không tồn tại'));
  assert.ok(html404.includes('Về trang chủ'));
  assert.ok(!html404.includes('<script>alert(1)</script>'));
  assert.ok(html404.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  const html403 = renderErrorPageHtml({ status: 403, showHomeButton: false });
  assert.ok(html403.includes('HTTP 403'));
  assert.ok(html403.includes('Truy cập bị từ chối'));
  assert.ok(!html403.includes('Về trang chủ'));

  const html500 = renderErrorPageHtml({ status: 500 });
  assert.ok(html500.includes('HTTP 500'));
  assert.ok(html500.includes('Đã xảy ra sự cố máy chủ'));

  const worker = (await import('../src/index.js')).default;
  let allowedDomainVal = '';
  const mockDb = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            first: async () => {
              if (sql.includes('app_settings') && args[0] === 'allowed_domain') {
                return allowedDomainVal ? { value: allowedDomainVal } : null;
              }
              return null;
            },
            all: async () => ({ results: [] }),
            run: async () => ({ meta: {} }),
          };
        },
        first: async () => null,
        all: async () => ({ results: [] }),
        run: async () => ({ meta: {} }),
      };
    },
    batch: async (stmts) => (Array.isArray(stmts) ? stmts.map(() => ({ results: [], meta: {} })) : []),
    exec: async () => {},
  };

  const resWeb404 = await worker.fetch(new Request('https://example.com/khong-ton-tai/abc'), { DB: mockDb }, { waitUntil() {} });
  assert.equal(resWeb404.status, 404);
  assert.ok((resWeb404.headers.get('Content-Type') || '').includes('text/html'));
  const bodyWeb404 = await resWeb404.text();
  assert.ok(bodyWeb404.includes('HTTP 404'));

  const resApi404 = await worker.fetch(new Request('https://example.com/api/khong-ton-tai'), { DB: mockDb }, { waitUntil() {} });
  assert.ok(resApi404.status === 404 || resApi404.status === 401);
  assert.ok((resApi404.headers.get('Content-Type') || '').includes('application/json'));

  allowedDomainVal = 'allowed.example.com';
  const res403 = await worker.fetch(new Request('https://blocked.example.com/'), { DB: mockDb }, { waitUntil() {} });
  assert.equal(res403.status, 403);
  assert.ok((res403.headers.get('Content-Type') || '').includes('text/html'));
  const body403 = await res403.text();
  assert.ok(body403.includes('HTTP 403'));
  assert.ok(body403.includes('Truy cập bị từ chối'));
});

test('55) Modal quản lý link chia sẻ hỗ trợ bảng Desktop và thẻ bảng Mobile tách biệt rõ ràng', () => {
  const html = renderAppHtml({ role: 'admin', appName: 'CAKE • Quản lý quỹ chung' });
  assert.ok(html.includes('id="share-links-list"'));
  assert.ok(html.includes('share-links-table-wrap'));
  assert.ok(html.includes('share-links-mobile-wrap'));
  assert.ok(html.includes('max-w-4xl'));
  assert.ok(html.includes('.max-w-4xl{max-width:56rem}'));
  assert.ok(html.includes('.max-h-80{max-height:20rem}'));
});


test('56) Telegram webhook fail-closed (503/401), khử trùng update_id, sửa cb->cq và chặn member thường sửa nhóm', async () => {
  const { handleTelegramWebhook } = await import('../src/telegram/bot.js');
  const origFetch = globalThis.fetch;
  let sendCount = 0;
  let pauseCalled = 0;
  let cbAnswerText = '';

  const mockDb = {
    prepare: () => ({
      bind: () => ({
        first: async () => ({ value: 'fake-bot-token' }),
        all: async () => ({ results: [] }),
        run: async () => ({}),
      }),
      first: async () => ({ value: 'fake-bot-token' }),
    }),
  };

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/getChatMember')) {
      return new Response(JSON.stringify({ ok: true, result: { status: 'member', user: { id: 5555, is_bot: false } } }), { status: 200 });
    }
    if (u.includes('/answerCallbackQuery')) {
      const b = JSON.parse(init?.body || '{}');
      if (b.text) cbAnswerText = b.text;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (u.includes('/sendMessage')) {
      sendCount++;
      return new Response(JSON.stringify({ ok: true, result: { message_id: 100 + sendCount } }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  try {
    // 1. Fail-closed 503 khi chưa cấu hình secret
    const res503 = await handleTelegramWebhook(
      new Request('https://example.com/telegram/webhook', { method: 'POST', body: JSON.stringify({ update_id: 90001 }) }),
      { DB: mockDb },
      null,
      {}
    );
    assert.equal(res503.status, 503);

    // 2. Fail-closed 401 khi sai secret
    const res401 = await handleTelegramWebhook(
      new Request('https://example.com/telegram/webhook', {
        method: 'POST',
        headers: { 'X-Telegram-Bot-Api-Secret-Token': 'wrong' },
        body: JSON.stringify({ update_id: 90002 }),
      }),
      { DB: mockDb, TELEGRAM_WEBHOOK_SECRET: 'real-sec' },
      null,
      {}
    );
    assert.equal(res401.status, 401);

    // 3. Thành viên thường trong nhóm gọi /pause bị chặn (1.8) + update_id lặp bị khử trùng (1.16)
    const deps = {
      isGroupAdminOnlyEdit: async () => true,
      pauseAllSources: async () => { pauseCalled++; return 1; },
    };
    const mkPauseReq = (uid) => new Request('https://example.com/telegram/webhook', {
      method: 'POST',
      headers: { 'X-Telegram-Bot-Api-Secret-Token': 'real-sec' },
      body: JSON.stringify({
        update_id: uid,
        message: {
          message_id: 10,
          chat: { id: -100999, type: 'supergroup', title: 'Test Group' },
          from: { id: 5555, is_bot: false, first_name: 'Member' },
          text: '/pause',
        },
      }),
    });
    const r1 = await handleTelegramWebhook(mkPauseReq(90003), { DB: mockDb, TELEGRAM_WEBHOOK_SECRET: 'real-sec' }, null, deps);
    assert.equal(r1.status, 200);
    assert.equal(pauseCalled, 0, 'Thành viên thường không được phép /pause nhóm');
    const sendsAfterFirst = sendCount;
    // Gửi lại đúng update_id 90003 -> phải bị bỏ qua (không gửi thêm tin nhắn)
    await handleTelegramWebhook(mkPauseReq(90003), { DB: mockDb, TELEGRAM_WEBHOOK_SECRET: 'real-sec' }, null, deps);
    assert.equal(sendCount, sendsAfterFirst, 'update_id trùng lặp phải bị khử trùng');

    // 4. Callback cfg:toggle trong nhóm không còn ReferenceError cb (1.6)
    const cfgReq = new Request('https://example.com/telegram/webhook', {
      method: 'POST',
      headers: { 'X-Telegram-Bot-Api-Secret-Token': 'real-sec' },
      body: JSON.stringify({
        update_id: 90004,
        callback_query: {
          id: 'cq-test-1',
          from: { id: 5555, is_bot: false },
          message: { message_id: 20, chat: { id: -100999, type: 'supergroup' } },
          data: 'cfg:toggle:1',
        },
      }),
    });
    const rCfg = await handleTelegramWebhook(cfgReq, { DB: mockDb, TELEGRAM_WEBHOOK_SECRET: 'real-sec' }, null, deps);
    assert.equal(rCfg.status, 200);
    assert.match(cbAnswerText, /Chủ nhóm|Quản trị viên/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('57) handleExportCsv xử lý source_id=all/null không crash và normalizeSourceScope chuẩn hóa integer IDs', async () => {
  const { handleExportCsv, normalizeSourceScope } = await import('../src/api/analytics.js');
  assert.deepEqual(normalizeSourceScope(null), { kind: 'all', ids: [] });
  assert.deepEqual(normalizeSourceScope('all'), { kind: 'all', ids: [] });
  assert.deepEqual(normalizeSourceScope('5, 2, 5, abc, -1'), { kind: 'set', ids: [2, 5] });

  const mockDb = {
    prepare: () => ({
      bind: () => ({
        all: async () => ({ results: [{ id: 1, tx_time_str: '15/12/2026 10:00', source_id: 1, source_name: 'Quỹ A', tx_type: 'income', amount: 100000, description: 'Test', detail: '', note: '' }] }),
      }),
    }),
  };
  const resAll = await handleExportCsv(new Request('https://example.com/api/export/csv?source_id=all'), { DB: mockDb }, { role: 'admin', chat_id: 'admin' });
  assert.equal(resAll.status, 200);
  assert.match(resAll.headers.get('Content-Disposition') || '', /cake-statement-\d{4}-\d{2}-\d{2}/);

  const resNull = await handleExportCsv(new Request('https://example.com/api/export/csv'), { DB: mockDb }, { role: 'admin', chat_id: 'admin' });
  assert.equal(resNull.status, 200);
});

test('58) computeCommonStopHashes chỉ dừng tại phần giao giữa mọi subscriber cùng encoded_id', async () => {
  const { computeCommonStopHashes } = await import('../src/cron/scanner.js');
  const subA = new Set(['h1', 'h2', 'h3']);
  const subB = new Set(['h2', 'h3', 'h4']);
  const common = computeCommonStopHashes([subA, subB]);
  assert.deepEqual([...common].sort(), ['h2', 'h3']);
  // Nếu 1 subscriber chưa có giao dịch nào -> phần giao rỗng (không dừng sớm)
  assert.equal(computeCommonStopHashes([subA, new Set()]).size, 0);
});

test('59) Backup restore chặn trần iterations và thực thi atomic trong 1 db.batch() duy nhất', async () => {
  const { restoreFullBackup, encryptBackupPayload } = await import('../src/db/backup.js');

  // 1. Chặn iterations > 100000 (chống DoS/crash Workers)
  const enc = await encryptBackupPayload({ app_settings: [] }, 'secret-pass-123');
  enc.iterations = 9999999;
  const dummyDb = { prepare: () => ({ first: async () => null, bind: () => ({}) }), batch: async () => [] };
  await assert.rejects(() => restoreFullBackup(dummyDb, enc, 'secret-pass-123'), /Số vòng KDF/);

  // 2. Restore chạy đúng 1 lần db.batch() gồm cả DELETE và INSERT
  let batchCalls = 0;
  let lastBatchLen = 0;
  const mockDb = {
    prepare: (sql) => ({
      sql,
      first: async () => ({ value: 'existing-secret' }),
      bind: (...args) => ({ sql, args }),
    }),
    batch: async (stmts) => {
      batchCalls++;
      lastBatchLen = stmts.length;
      return [];
    },
  };
  const plainEnv = await encryptBackupPayload({
    app_settings: [{ key: 'app_name', value: 'Test' }],
    cake_sources: [],
    transactions: [],
    bot_users: [],
    share_links: [],
    admin_passkeys: [],
    scan_logs: [],
  }, '');
  await restoreFullBackup(mockDb, plainEnv, '');
  assert.equal(batchCalls, 1, 'Restore phải gom toàn bộ DELETE + INSERT vào 1 db.batch() nguyên tử');
  assert.ok(lastBatchLen >= 8, 'Batch phải chứa đủ cả DELETE (7 bảng) và INSERT');
});

test('60) Webhook chặn HTTP thuần, userinfo, header bị cấm và ký HMAC X-Cake-Signature + X-Cake-Event-Id', async () => {
  const { normalizeWebhookUrl, parseWebhookHeaders } = await import('../src/db/queries.js');
  const { sendWebhookNotification } = await import('../src/telegram/bot.js');

  assert.throws(() => normalizeWebhookUrl('http://hook.example.com/notify'), /https:\/\//);
  assert.throws(() => normalizeWebhookUrl('https://user:pass@hook.example.com/notify'), /userinfo/);

  const parsedHeaders = parseWebhookHeaders([
    { key: 'X-Custom-Token', value: 'ok-value' },
    { key: 'Host', value: 'evil.com' },
    { key: 'Cookie', value: 'a=1' },
    { key: 'CF-Connecting-IP', value: '1.2.3.4' },
    { key: 'X-Forwarded-For', value: '127.0.0.1' },
  ]);
  assert.deepEqual(parsedHeaders, [{ key: 'X-Custom-Token', value: 'ok-value' }]);

  const origFetch = globalThis.fetch;
  let capturedHeaders = null;
  globalThis.fetch = async (_url, init) => {
    capturedHeaders = init.headers;
    return new Response('ok', { status: 200 });
  };
  try {
    await sendWebhookNotification(
      { id: 7, webhook_url: 'https://hook.example.com/events' },
      { type: 'transaction', tx: { tx_hash: 'abc123', amount: 50000, tx_type: 'income' } },
      'signing-secret-xyz'
    );
    assert.equal(capturedHeaders['X-Cake-Event-Id'], 'tx:7:abc123');
    assert.match(capturedHeaders['X-Cake-Timestamp'], /^\d+$/);
    assert.match(capturedHeaders['X-Cake-Signature'], /^v1=[0-9a-f]{64}$/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('61) WebAuthn yêu cầu User Verification (UV) và src/index.js hết định danh lỗi / không lộ autoPasswordHint', async () => {
  const fs = await import('node:fs');
  const { verifyAuthenticationResponse } = await import('../src/auth/webauthn.js');

  // Test UV flag missing (flags = 0x01 only UP, no UV 0x04)
  const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  const rpHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('example.com')));
  const authDataNoUv = new Uint8Array(37);
  authDataNoUv.set(rpHash, 0);
  authDataNoUv[32] = 0x01; // UP only, UV = 0
  const clientData = JSON.stringify({ type: 'webauthn.get', challenge: 'chal1', origin: 'https://example.com' });

  await assert.rejects(
    () => verifyAuthenticationResponse({
      response: {
        clientDataJSON: b64u(clientData),
        authenticatorData: b64u(authDataNoUv),
        signature: b64u(new Uint8Array(64)),
      },
      expectedChallenge: 'chal1',
      expectedOrigin: 'https://example.com',
      expectedRpId: 'example.com',
      storedCredential: { public_key_jwk: '{}', algorithm: -7, sign_count: 0 },
    }),
    /UV/
  );

  const indexSrc = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.equal(indexSrc.includes('listAllSourcesAdmin'), false, 'Không còn gọi listAllSourcesAdmin chưa định nghĩa');
  assert.equal(indexSrc.includes('listSourcesByChat'), false, 'Không còn gọi listSourcesByChat chưa định nghĩa');
  assert.ok(indexSrc.includes('getAuthSecret: (env) => getOrInitAuthSecret(env)'), 'botDeps phải truyền getAuthSecret');
  assert.equal(indexSrc.includes('initialContext.autoPasswordHint ='), false, 'Không lộ mật khẩu khởi tạo ra HTML công khai');
  assert.equal(indexSrc.includes("userVerification: 'preferred'"), false, 'WebAuthn phải dùng userVerification: required');
});

test('62) Dashboard loại bỏ Google Fonts và chuyển inline onclick động sang data-action delegation chống stored XSS', async () => {
  const { renderAppHtml } = await import('../src/ui/page.js');
  const html = renderAppHtml({ token: 't', role: 'admin', chatId: 'admin', appName: 'CAKE' });
  assert.equal(html.includes('fonts.googleapis.com'), false, 'Không còn tải Google Fonts bị CSP chặn');
  assert.equal(html.includes('onclick="openShareAliasEditor('), false, 'Không còn inline onclick chèn dữ liệu động share alias');
  assert.equal(html.includes('onclick="deleteAdminPasskeyItem('), false, 'Không còn inline onclick passkey');
  assert.equal(html.includes('onclick="revokeAdminSessionItem('), false, 'Không còn inline onclick session');
  assert.equal(html.includes('onclick="openQuotaModal('), false, 'Không còn inline onclick bot user');
  assert.ok(html.includes('data-action="share-alias"'), 'Phải dùng data-action delegation');
  assert.ok(html.includes("closest('[data-action]')"), 'Phải có delegated click listener');
});


test('63) fetchCakeStatement retry có giới hạn trên HTTP 503/429 và không retry lỗi 404 vĩnh viễn', async () => {
  const { fetchCakeStatement } = await import('../src/cake/parser.js');
  const origFetch = globalThis.fetch;
  let calls503 = 0;
  let calls404 = 0;

  const sampleInitialHtml = `<!doctype html><html><body><script id="initial-statement-data" type="application/json">${JSON.stringify({
    group_info: { owner_name: 'Quỹ Test', balance: 500000 },
    transactions: [{ title: 'Nhận tiền', description: 'A', detail: 'CK', amount: 50000, time: '16/12/2026, 09:00' }],
    next_page: null,
  })}</script></body></html>`;

  try {
    // 1. 503 hai lần rồi 200 -> thành công nhờ retry
    globalThis.fetch = async () => {
      calls503++;
      if (calls503 <= 2) return new Response('Service Unavailable', { status: 503 });
      return new Response(sampleInitialHtml, { status: 200 });
    };
    const okRes = await fetchCakeStatement('AbCdEfGh1234567890', { maxPages: 1, maxRetries: 2, retryDelayMs: 5 });
    assert.equal(calls503, 3);
    assert.equal(okRes.transactions.length, 1);
    assert.equal(okRes.partialError, null);

    // 2. 404 -> fail ngay không retry
    globalThis.fetch = async () => {
      calls404++;
      return new Response('Not Found', { status: 404 });
    };
    await assert.rejects(
      () => fetchCakeStatement('AbCdEfGh1234567890', { maxPages: 1, maxRetries: 2, retryDelayMs: 5 }),
      /HTTP 404/
    );
    assert.equal(calls404, 1, 'Không được retry lỗi HTTP 404');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('64) fetchCakeStatement giữ nguyên partial progress (trang 1 + continuation cursor) khi trang 2 Gateway JSON lỗi', async () => {
  const { fetchCakeStatement } = await import('../src/cake/parser.js');
  const origFetch = globalThis.fetch;
  let gwCalls = 0;

  const page1Html = `<!doctype html><html><body><script id="initial-statement-data" type="application/json">${JSON.stringify({
    group_info: { owner_name: 'Quỹ Chung', balance: 1000000 },
    transactions: [
      { title: 'Nhận tiền', description: 'User 1', detail: 'Dong quy', amount: 200000, time: '16/12/2026, 10:00' },
    ],
    next_page: 'cursor_page_2_token',
  })}</script></body></html>`;

  try {
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('statement.cake.vn/view')) {
        return new Response(page1Html, { status: 200 });
      }
      gwCalls++;
      return new Response('Upstream Timeout', { status: 504 });
    };

    const res = await fetchCakeStatement('AbCdEfGh1234567890', { maxPages: 3, maxRetries: 1, retryDelayMs: 5 });
    assert.equal(res.pagesFetched, 1, 'Trang 1 HTML đã lấy thành công');
    assert.equal(res.transactions.length, 1, 'Phải giữ nguyên giao dịch trang 1');
    assert.equal(res.nextCursor, 'cursor_page_2_token', 'Phải giữ continuation cursor của trang 2');
    assert.equal(res.hasMore, true);
    assert.match(res.partialError || '', /HTTP 504/);
    assert.equal(gwCalls, 2, 'Trang 2 phải retry đúng 1 lần trước khi trả partial progress');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('65) applyStatementToSource lưu giao dịch trang 1, giữ backfill_cursor và ghi log partial khi trang sau lỗi', async () => {
  const { applyStatementToSource } = await import('../src/cron/scanner.js');
  const executedSql = [];
  const mockDb = {
    prepare: (sql) => ({
      bind: (...args) => ({
        sql,
        args,
        run: async () => { executedSql.push({ sql, args }); return { meta: { changes: 1 } }; },
        first: async () => ({ value: 'all' }),
        all: async () => ({ results: [] }),
      }),
      run: async () => ({ meta: { changes: 1 } }),
      first: async () => ({ value: 'all' }),
    }),
    batch: async (stmts) => {
      for (const st of stmts) executedSql.push({ sql: st.sql, args: st.args });
      return stmts.map(() => ({ meta: { changes: 1 } }));
    },
  };

  const res = await applyStatementToSource(
    { DB: mockDb },
    { id: 10, chat_id: '10001', encoded_id: 'abc123456789', is_initial_sync: 0, notify_enabled: 0 },
    {
      groupInfo: { owner_name: 'Quỹ A', balance: 500000 },
      transactions: [{ txHash: 'h_page1', title: 'Thu', description: 'A', detail: '', amount: 50000, txType: 'income', txTimeStr: '16/12/2026, 10:00', txTimestamp: 1797415200 }],
      pagesFetched: 1,
      stoppedEarly: false,
      nextCursor: 'cursor_page_2_token',
      hasMore: true,
      partialError: 'Cake Gateway HTTP 504 ở next_page.',
    },
    { startMs: Date.now() - 50 }
  );

  assert.equal(res.ok, true);
  assert.equal(res.partial, true);
  assert.equal(res.nextCursor, 'cursor_page_2_token');
  assert.ok(executedSql.some((e) => e.sql.includes('backfill_cursor') && e.args.includes('cursor_page_2_token')), 'Phải lưu continuation cursor vào backfill_cursor');
  assert.ok(executedSql.some((e) => e.sql.includes('INSERT INTO scan_logs') && e.args.some((a) => String(a || '').includes('[Partial]'))), 'Phải ghi log kèm thông tin [Partial] trong error_message');
});

test('66) Endpoint /healthz và /healthz?deep=1 trả readiness JSON sạch, không lộ bí mật', async () => {
  const worker = (await import('../src/index.js')).default;
  const mockDbOk = {
    prepare: (sql) => ({
      all: async () => ({
        results: sql.includes('sqlite_master')
          ? [{ name: 'app_settings' }, { name: 'cake_sources' }, { name: 'transactions' }]
          : [],
      }),
      first: async () => null,
      run: async () => ({}),
      bind: () => ({ first: async () => null, all: async () => ({ results: [] }), run: async () => ({}) }),
    }),
    exec: async () => ({}),
  };

  const resShallow = await worker.fetch(new Request('https://example.com/healthz'), { DB: mockDbOk, AUTH_SECRET: 'super-secret-value' }, { waitUntil: () => {} });
  assert.equal(resShallow.status, 200);
  const bodyShallow = await resShallow.text();
  assert.equal(bodyShallow.includes('super-secret-value'), false, 'Không bao giờ lộ AUTH_SECRET trong /healthz');
  const jsonShallow = JSON.parse(bodyShallow);
  assert.equal(jsonShallow.ok, true);
  assert.equal(jsonShallow.has_auth_secret, true);

  const resNoDb = await worker.fetch(new Request('https://example.com/healthz'), {}, { waitUntil: () => {} });
  assert.equal(resNoDb.status, 503);
});

test('67) scripts/deploy.mjs chạy --help sạch và hỗ trợ --dry-run đa nền tảng', async () => {
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(process.execPath, ['scripts/deploy.mjs', '--help'], { encoding: 'utf8' });
  assert.ok(out.includes('--dry-run'));
  assert.ok(out.includes('--smoke-url'));
});


test('68) insertJobLog lưu chi tiết từng item (ok/skip/error) dạng JSON, listScanLogs tìm kiếm được xuyên job và UI có modal chi tiết', async () => {
  const { insertJobLog, listScanLogs } = await import('../src/db/queries.js');
  const { renderAppHtml } = await import('../src/ui/page.js');

  const storedRows = [];
  const mockDb = {
    prepare: (sql) => ({
      bind: (...args) => ({
        run: async () => {
          if (sql.includes('INSERT INTO scan_logs')) {
            storedRows.push({
              id: storedRows.length + 1,
              source_id: args[0],
              log_type: args[1],
              status: args[2],
              new_tx_count: args[3],
              duration_ms: args[4],
              error_message: args[5],
              scanned_at: 1797420000,
              alias_name: 'Quỹ OCC',
              job_no: 1,
            });
          }
          return { meta: { changes: 1 } };
        },
        first: async () => {
          if (sql.includes('app_settings')) return { value: 'all' };
          return null;
        },
        all: async () => {
          // Simulate SQLite LIKE filtering for q and itemStatus
          const likeArgs = args.filter((a) => typeof a === 'string' && a.startsWith('%') && a.endsWith('%'));
          const filtered = storedRows.filter((r) => {
            const hay = `${String(r.error_message || '')} ${String(r.alias_name || '')}`.toLowerCase();
            return likeArgs.every((pat) => {
              const needle = pat.slice(1, -1).toLowerCase();
              return hay.includes(needle);
            });
          });
          return { results: filtered };
        },
      }),
      first: async () => ({ total: storedRows.length, errors: 0, webhooks: 0, jobs: storedRows.length, oldest_at: 1797420000 }),
    }),
  };

  await insertJobLog(mockDb, {
    sourceId: 1,
    title: 'Gửi lại 3 GD (Webhook)',
    status: 'done',
    okCount: 1,
    skipCount: 1,
    failCount: 1,
    durationMs: 420,
    detail: 'Thành công 1 • Bỏ qua 1 • Lỗi 1',
    items: [
      { label: '#221 · -30.000 đ', status: 'ok', detail: 'Webhook' },
      { label: '#25 · +20.359 đ', status: 'skip', detail: 'Bỏ qua (quỹ chưa bật Webhook)' },
      { label: '#88 · -50.000 đ', status: 'err', detail: 'HTTP 502 Bad Gateway' },
    ],
  });

  assert.equal(storedRows.length, 1);
  const parsed = JSON.parse(storedRows[0].error_message);
  assert.equal(parsed.v, 1);
  assert.equal(parsed.ok, 1);
  assert.equal(parsed.skip, 1);
  assert.equal(parsed.fail, 1);
  assert.equal(parsed.items.length, 3);
  assert.equal(parsed.items[1].status, 'skip');
  assert.equal(parsed.items[2].status, 'error');

  // Tìm kiếm theo mã giao dịch #25 và lọc itemStatus=skip
  const foundSkip = await listScanLogs(mockDb, { logType: 'job', q: '#25', itemStatus: 'skip' });
  assert.equal(foundSkip.items.length, 1);

  const notFound = await listScanLogs(mockDb, { logType: 'job', q: '#99999' });
  assert.equal(notFound.items.length, 0);

  // Verify UI has search input, item status filter and detail modal
  const html = renderAppHtml({ token: 't', role: 'admin', chatId: 'admin', appName: 'CAKE' });
  assert.ok(html.includes('id="logs-filter-q"'), 'Phải có ô tìm kiếm nhật ký');
  assert.ok(html.includes('id="logs-filter-item-status"'), 'Phải có bộ lọc mục trong job');
  assert.ok(html.includes('id="job-log-detail-modal"'), 'Phải có modal chi tiết từng item trong job');
});

test('69) renderAppHtml nhúng sẵn trạng thái passkeyAvailable để hiện nút Passkey ngay lập tức không chờ API', () => {
  const htmlWithPk = renderAppHtml({ passkeyAvailable: true });
  assert.match(htmlWithPk, /id="passkey-login-wrap" class="mt-3"/);

  const htmlWithoutPk = renderAppHtml({ passkeyAvailable: false });
  assert.match(htmlWithoutPk, /id="passkey-login-wrap" class="hidden mt-3"/);

  const htmlDefault = renderAppHtml({});
  assert.match(htmlDefault, /id="passkey-login-wrap" class="hidden mt-3"/);
});

test('70) validateAndTouchSession giảm ghi D1 trong 15s và loadDashboard cập nhật KPI độc lập với bảng giao dịch', async () => {
  let updateCount = 0;
  const sessionRow = {
    jti: 'jti-debounce-1',
    role: 'admin',
    chat_id: 'admin',
    auth_method: 'password',
    device_label: 'Chrome',
    ip_address: '1.2.3.4',
    last_activity_at: 1000,
    expires_at: 5000,
    revoked: 0,
  };
  const fakeDb = {
    prepare(sql) {
      return {
        bind() { return this; },
        async first() { return { ...sessionRow }; },
        async run() {
          if (/UPDATE user_sessions SET last_activity_at/i.test(sql)) updateCount += 1;
          return { success: true };
        },
      };
    },
  };

  const r1 = await validateAndTouchSession(fakeDb, 'jti-debounce-1', 1005);
  assert.equal(r1.valid, true);
  assert.equal(updateCount, 0);

  const r2 = await validateAndTouchSession(fakeDb, 'jti-debounce-1', 1015);
  assert.equal(r2.valid, true);
  assert.equal(updateCount, 1);

  const rExpired = await validateAndTouchSession(fakeDb, 'jti-debounce-1', 1400);
  assert.equal(rExpired.valid, false);

  const html = renderAppHtml({});
  assert.match(html, /api\('\/api\/analytics\?' \+ qs\)\.then/);
  assert.match(html, /quickBalance/);
});

test('71) Giới hạn mở rộng hàng bảng mặc định 20/50/100 và cấu hình được trong Cài đặt Admin', async () => {
  const htmlDefault = renderAppHtml({});
  const selDefault = htmlDefault.match(/<select id="tx-page-size"[\s\S]*?<\/select>/);
  assert.ok(selDefault, 'Phải có select #tx-page-size');
  assert.match(selDefault[0], /value="20"/);
  assert.match(selDefault[0], /value="50"/);
  assert.match(selDefault[0], /value="100"/);
  assert.doesNotMatch(selDefault[0], /value="200"/);
  assert.doesNotMatch(selDefault[0], /value="500"/);

  assert.match(htmlDefault, /id="tx-page-size-form"/);
  assert.match(htmlDefault, /class="tx-page-size-opt/);
  assert.match(htmlDefault, /id="setting-default-tx-page-size"/);

  const htmlCustom = renderAppHtml({ pageSizeOptions: [20, 50, 100, 200], defaultPageSize: 50 });
  const selCustom = htmlCustom.match(/<select id="tx-page-size"[\s\S]*?<\/select>/);
  assert.match(selCustom[0], /value="200"/);
  assert.match(htmlCustom, /"defaultPageSize":50/);

  let capturedLimitDefault = null;
  const fakeDbDefault = {
    prepare(sql) {
      return {
        bind(...args) {
          if (/LIMIT \? OFFSET \?/i.test(sql)) {
            capturedLimitDefault = args[args.length - 2];
          }
          return this;
        },
      };
    },
    async batch() {
      return [{ results: [{ total: 0 }] }, { results: [] }];
    },
  };
  const res1 = await handleGetTransactions(new Request('https://example.com/api/transactions?page=1&limit=500'), { DB: fakeDbDefault }, { chat_id: 'admin', role: 'admin' });
  assert.equal(res1.status, 200);
  assert.equal(capturedLimitDefault, 100);

  let capturedLimitCustom = null;
  const fakeDbCustom = {
    prepare(sql) {
      return {
        async first() {
          if (/tx_page_size_options/i.test(sql)) return { value: '20,50,100,200' };
          return null;
        },
        bind(...args) {
          if (/LIMIT \? OFFSET \?/i.test(sql)) {
            capturedLimitCustom = args[args.length - 2];
          }
          return this;
        },
      };
    },
    async batch() {
      return [{ results: [{ total: 0 }] }, { results: [] }];
    },
  };
  const res2 = await handleGetTransactions(new Request('https://example.com/api/transactions?page=1&limit=500'), { DB: fakeDbCustom }, { chat_id: 'admin', role: 'admin' });
  assert.equal(res2.status, 200);
  assert.equal(capturedLimitCustom, 200);
});


test('72) Bảo mật CSP nonce, loại bỏ hoàn toàn onclick inline, chặn non-admin resend custom chat_id và rate-limit Passkey options', async () => {
  const fs = await import('node:fs');
  const { buildHtmlCsp } = await import('../src/index.js');
  const { renderAppHtml } = await import('../src/ui/page.js');

  const cspWithNonce = buildHtmlCsp('testNonce123');
  assert.ok(cspWithNonce.includes("script-src 'self' 'nonce-testNonce123' https://cdn.jsdelivr.net"), 'CSP phải dùng nonce thay cho unsafe-inline');
  assert.equal(cspWithNonce.includes("script-src 'self' 'unsafe-inline'"), false, 'script-src không được phép chứa unsafe-inline');

  const cspError = buildHtmlCsp('');
  assert.ok(cspError.includes("script-src 'none'"), 'Trang lỗi không script phải dùng script-src none');

  const html = renderAppHtml({ role: 'admin', cspNonce: 'testNonce123' });
  assert.ok(html.includes('<script nonce="testNonce123">'), 'Inline script phải mang đúng nonce');
  assert.equal(html.includes('onclick='), false, 'Dashboard HTML không còn bất kỳ onclick= inline nào');

  const indexSrc = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.ok(indexSrc.includes("if (!isAdmin && target === 'custom')"), 'Phải chặn non-admin gửi resend tới custom chat_id');
  assert.ok(indexSrc.includes('pk_opts_rl_'), 'Phải giới hạn tần suất /api/auth/passkey/login/options theo IP');
});


test('73) Tối ưu Workers Free: cache hot app_settings trong isolate (TTL 45s, tự xóa khi ghi) và giới hạn cron backfill maxPages=2', async () => {
  const fs = await import('node:fs');
  const { getSetting, setSetting, clearHotSettingsCache } = await import('../src/db/queries.js');

  clearHotSettingsCache();
  let dbReads = 0;
  let storedVal = 'CAKE Test';
  const mockDb = {
    __enableHotCache: true,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.includes('SELECT value FROM app_settings')) {
                dbReads++;
                return { value: storedVal };
              }
              return null;
            },
            async run() {
              if (sql.includes('INSERT INTO app_settings')) {
                storedVal = String(args[1]);
              }
              return { success: true };
            },
          };
        },
      };
    },
  };

  const v1 = await getSetting(mockDb, 'app_name');
  const v2 = await getSetting(mockDb, 'app_name');
  assert.equal(v1, 'CAKE Test');
  assert.equal(v2, 'CAKE Test');
  assert.equal(dbReads, 1, 'Lần đọc thứ 2 phải dùng cache trong isolate');

  await setSetting(mockDb, 'app_name', 'CAKE New');
  const v3 = await getSetting(mockDb, 'app_name');
  assert.equal(v3, 'CAKE New');
  assert.equal(dbReads, 2, 'Sau setSetting phải xóa cache và đọc giá trị mới');
  clearHotSettingsCache();

  const scannerSrc = fs.readFileSync(new URL('../src/cron/scanner.js', import.meta.url), 'utf8');
  assert.ok(scannerSrc.includes('maxPages: 2'), 'Cron backfill phải giới hạn maxPages: 2 cho Workers Free');
  assert.ok(scannerSrc.includes('dueGroups.length <= 2 && !hasNewTxAlerts'), 'Chỉ chạy backfill khi tick cron nhẹ');
});


test('74) Bảng xem log hỗ trợ sort theo tiêu đề cột và phân loại/lọc theo mã lỗi (HTTP 429, 404, 5xx, Timeout, Partial)', async () => {
  const { classifyLogError, listScanLogs } = await import('../src/db/queries.js');
  const { renderAppHtml } = await import('../src/ui/page.js');

  assert.equal(classifyLogError({ status: 'error', error_message: '[Auto] HTTP 429 → https://x' }).code, 'HTTP_429');
  assert.equal(classifyLogError({ status: 'error', error_message: 'Cake trả về HTTP 404' }).code, 'HTTP_404');
  assert.equal(classifyLogError({ status: 'error', error_message: 'HTTP 503 Service Unavailable' }).code, 'HTTP_5XX');
  assert.equal(classifyLogError({ status: 'error', error_message: 'Request timeout after 10s' }).code, 'TIMEOUT');
  assert.equal(classifyLogError({ status: 'error', error_message: 'Đã chặn HTTP redirect (302) để chống SSRF' }).code, 'SSRF_BLOCKED');
  assert.equal(classifyLogError({ status: 'error', error_message: 'Không phân tích được dữ liệu JSON' }).code, 'PARSE_ERROR');
  assert.equal(classifyLogError({ status: 'success', error_message: '[Partial] Lỗi trang 2' }).code, 'PARTIAL');
  assert.equal(classifyLogError({ status: 'success', error_message: null }).code, 'NONE');

  const capturedSqls = [];
  const mockDb = {
    prepare(sql) {
      capturedSqls.push(sql);
      return {
        bind() {
          return {
            async all() {
              return {
                results: [
                  { id: 1, source_id: 2, log_type: 'webhook', status: 'error', new_tx_count: 0, duration_ms: 450, error_message: 'HTTP 429', scanned_at: 1700000000, alias_name: 'Quỹ A', job_no: 1 },
                ],
              };
            },
          };
        },
        async first() {
          return { total: 1, errors: 1, scans: 0, webhooks: 1, jobs: 0, partials: 0, err_429: 1, err_5xx: 0, err_timeout: 0, oldest_at: 1700000000 };
        },
      };
    },
  };

  const res = await listScanLogs(mockDb, { errorCode: 'HTTP_429', sort: 'duration_desc' });
  assert.ok(capturedSqls[0].includes('ORDER BY COALESCE(l.duration_ms, -1) DESC'), 'Phải hỗ trợ sort theo duration_desc');
  assert.equal(res.items[0].error_code, 'HTTP_429');
  assert.equal(res.items[0].error_label, 'HTTP 429');
  assert.equal(res.stats.err_429, 1);
  assert.deepEqual(res.stats.error_codes, [{ code: 'HTTP_429', label: 'HTTP 429', count: 1 }]);

  const html = renderAppHtml({ role: 'admin' });
  assert.ok(html.includes('id="logs-filter-error-code"'), 'Phải có bộ lọc mã lỗi');
  assert.ok(!html.includes('<option value="HTTP_429">'), 'Bộ lọc mã lỗi không được gắn cứng option tĩnh khi chưa có log');
  assert.ok(html.includes('data-log-sort="time"'), 'Phải có tiêu đề cột sort Thời gian');
  assert.ok(html.includes('data-log-sort="duration"'), 'Phải có tiêu đề cột sort Thời lượng');
  assert.ok(html.includes('data-action="filter-log-error-code"'), 'Phải hỗ trợ bấm badge mã lỗi để lọc');
});

test('75) Rà soát nút inline: Web UI loại bỏ toàn bộ inline onchange/onclick và Telegram Bot điều hướng thẻ quỹ/phân quyền nhóm chính xác', async () => {
  const html = renderAppHtml({ role: 'admin', cspNonce: 'testnonce123' });
  assert.equal(/\bon(?:click|change|input|submit)=/i.test(html), false, 'Không được còn inline event attribute bị CSP chặn');
  assert.ok(html.includes('data-change-action="tx-select"'), 'Checkbox chọn giao dịch phải dùng data-change-action');
  assert.ok(html.includes('data-change-action="quick-item-toggle"'), 'Checkbox Quick Menu phải dùng data-change-action');
  assert.ok(html.includes('data-change-action="bot-command-toggle"'), 'Checkbox Bot Command phải dùng data-change-action');
  assert.ok(html.includes("closest('[data-change-action]')"), 'Phải có delegated change listener');
  assert.ok(html.includes('data-user-id='), 'Nút bot-admin phải truyền đúng data-user-id');

  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const botSrc = readFileSync(join(process.cwd(), 'src/telegram/bot.js'), 'utf8');
  assert.ok(botSrc.includes('cmd:xuat_fund:${ref}:card'), 'Thẻ quỹ phải mở menu xuất CSV với ngữ cảnh :card');
  assert.ok(botSrc.includes('cmd:share_new:${ref}:card'), 'Thẻ quỹ phải mở menu chia sẻ với ngữ cảnh :card');
  assert.ok(botSrc.includes('promptRes?.message_id || null'), 'cmd:share_alias phải đọc đúng promptRes.message_id');
  assert.ok(!botSrc.includes('promptRes?.result?.message_id'), 'Không được dùng promptRes?.result?.message_id');
});

test('76) Chọn quỹ trên nút inline Telegram không bị lệch giữa job_no và DB id (id=5,job_no=4 vs id=6,job_no=5)', async () => {
  const { resolveSourceForChat } = await import('../src/db/queries.js');
  const { handleTelegramWebhook } = await import('../src/telegram/bot.js');
  const rows = [
    { id: 5, job_no: 4, chat_id: '777', alias_name: 'Hieu chi', encoded_id: 'enc5', is_active: 1, notify_enabled: 1, tx_count: 2 },
    { id: 6, job_no: 5, chat_id: '777', alias_name: 'Sau chi', encoded_id: 'enc6', is_active: 1, notify_enabled: 1, tx_count: 9 },
  ];
  const mockDb = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.includes('s.job_no = ?')) {
                return rows.find((r) => String(r.chat_id) === String(args[0]) && Number(r.job_no) === Number(args[1])) || null;
              }
              if (sql.includes('WHERE s.id = ?') || sql.includes('WHERE id = ?')) {
                return rows.find((r) => Number(r.id) === Number(args[0]) && (!args[1] || String(r.chat_id) === String(args[1]))) || null;
              }
              return null;
            },
          };
        },
      };
    },
  };

  // Lệnh gõ tay (/thang 5) -> khớp job_no = 5 -> Sau chi (id=6)
  const byJobNo = await resolveSourceForChat(mockDb, '777', 5);
  assert.equal(byJobNo.id, 6);
  assert.equal(byJobNo.alias_name, 'Sau chi');

  // Nút inline (callback_data chứa DB id=5) -> khớp chính xác id = 5 -> Hieu chi (job_no=4)
  const byExactId = await resolveSourceForChat(mockDb, '777', 5, { byId: true });
  assert.equal(byExactId.id, 5);
  assert.equal(byExactId.job_no, 4);
  assert.equal(byExactId.alias_name, 'Hieu chi');

  // Prefix id:5 cũng phải khớp chính xác DB id=5
  const byPrefix = await resolveSourceForChat(mockDb, '777', 'id:5');
  assert.equal(byPrefix.id, 5);
  assert.equal(byPrefix.alias_name, 'Hieu chi');

  // Kiểm tra luồng callback inline cmd:chart_fund:5 qua handleTelegramWebhook
  const sentEdits = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/editMessageText')) {
      sentEdits.push(JSON.parse(init.body));
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    const req = new Request('https://example.com/telegram/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': 'sec-76',
      },
      body: JSON.stringify({
        update_id: 997601,
        callback_query: {
          id: 'cq-76',
          from: { id: 777, first_name: 'Hieu' },
          message: { message_id: 50, chat: { id: 777, type: 'private' } },
          data: 'cmd:chart_fund:5',
        },
      }),
    });
    const env = {
      DB: {
        prepare(sql) {
          return {
            bind() {
              return {
                async first() {
                  if (sql.includes('app_settings')) return { value: 'bot-token-76' };
                  return null;
                },
              };
            },
          };
        },
      },
    };
    const deps = {
      getWebhookSecret: async () => 'sec-76',
      getSource: async (_env, sid, cid, opts) => resolveSourceForChat(mockDb, cid, sid, opts),
    };
    await handleTelegramWebhook(req, env, null, deps);
    assert.equal(sentEdits.length, 1);
    assert.ok(sentEdits[0].text.includes('#4 Hieu chi'), 'Phải hiển thị đúng quỹ #4 Hieu chi, nhận được: ' + sentEdits[0].text);
    assert.ok(!sentEdits[0].text.includes('#5'), 'Không được nhảy nhầm sang quỹ #5');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('77) Mã quỹ bất biến 6 ký tự (code): generateSourceCode, getSourceByCode, resolveSourceForChat và Telegram inline', async () => {
  const { generateSourceCode, getSourceByCode, resolveSourceForChat } = await import('../src/db/queries.js');
  const { handleTelegramWebhook } = await import('../src/telegram/bot.js');

  const code1 = generateSourceCode();
  assert.equal(code1.length, 6, 'Mã quỹ mặc định phải dài 6 ký tự');
  assert.match(code1, /^[a-hjkmnpqrstuvwxyz2-9]{6}$/, 'Mã quỹ chỉ gồm ký tự dễ đọc');

  const rows = [
    { id: 5, job_no: 4, code: 'a3k9x2', chat_id: '777', alias_name: 'Hieu chi', encoded_id: 'enc5', is_active: 1, notify_enabled: 1, tx_count: 2 },
    { id: 6, job_no: 5, code: 'm7p4q8', chat_id: '777', alias_name: 'Sau chi', encoded_id: 'enc6', is_active: 1, notify_enabled: 1, tx_count: 9 },
  ];
  const mockDb = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.includes('s.code = ?')) {
                return rows.find((r) => String(r.code).toLowerCase() === String(args[0]).toLowerCase() && (!args[1] || String(r.chat_id) === String(args[1]))) || null;
              }
              if (sql.includes('s.job_no = ?')) {
                return rows.find((r) => String(r.chat_id) === String(args[0]) && Number(r.job_no) === Number(args[1])) || null;
              }
              if (sql.includes('WHERE s.id = ?') || sql.includes('WHERE id = ?')) {
                return rows.find((r) => Number(r.id) === Number(args[0]) && (!args[1] || String(r.chat_id) === String(args[1]))) || null;
              }
              return null;
            },
          };
        },
      };
    },
  };

  const byCode = await getSourceByCode(mockDb, '#A3K9X2', '777');
  assert.equal(byCode.id, 5);
  assert.equal(byCode.alias_name, 'Hieu chi');

  const resolvedCode = await resolveSourceForChat(mockDb, '777', 'a3k9x2');
  assert.equal(resolvedCode.id, 5);
  assert.equal(resolvedCode.code, 'a3k9x2');

  const sentEdits = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/editMessageText')) {
      sentEdits.push(JSON.parse(init.body));
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: 101 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    const env = {
      DB: {
        prepare(sql) {
          return {
            bind() {
              return {
                async first() {
                  if (sql.includes('app_settings')) return { value: 'bot-token-77' };
                  return null;
                },
              };
            },
          };
        },
      },
    };
    const deps = {
      getWebhookSecret: async () => 'sec-77',
      getSourcesStatus: async () => rows,
      getSource: async (_env, sid, cid, opts) => resolveSourceForChat(mockDb, cid, sid, opts),
      updateSource: async (_env, sid, cid, patch, opts) => {
        const cur = await resolveSourceForChat(mockDb, cid, sid, opts);
        if (!cur) return null;
        if (patch.isActive !== undefined) cur.is_active = patch.isActive ? 1 : 0;
        return cur;
      },
    };

    const reqList = new Request('https://example.com/telegram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'sec-77' },
      body: JSON.stringify({
        update_id: 997701,
        callback_query: {
          id: 'cq-77-list',
          from: { id: 777, first_name: 'Hieu' },
          message: { message_id: 51, chat: { id: 777, type: 'private' } },
          data: 'cmd:chart_by_fund',
        },
      }),
    });
    await handleTelegramWebhook(reqList, env, null, deps);
    assert.equal(sentEdits.length, 1);
    const firstBtn = sentEdits[0].reply_markup.inline_keyboard[0][0];
    assert.equal(firstBtn.callback_data, 'cmd:chart_fund:a3k9x2');
    assert.ok(firstBtn.text.includes('(a3k9x2)'));

    const reqPick = new Request('https://example.com/telegram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'sec-77' },
      body: JSON.stringify({
        update_id: 997702,
        callback_query: {
          id: 'cq-77-pick',
          from: { id: 777, first_name: 'Hieu' },
          message: { message_id: 51, chat: { id: 777, type: 'private' } },
          data: 'cmd:chart_fund:a3k9x2',
        },
      }),
    });
    await handleTelegramWebhook(reqPick, env, null, deps);
    assert.equal(sentEdits.length, 2);
    assert.ok(sentEdits[1].text.includes('#a3k9x2 Hieu chi'));

    const reqToggle = new Request('https://example.com/telegram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'sec-77' },
      body: JSON.stringify({
        update_id: 997703,
        callback_query: {
          id: 'cq-77-toggle',
          from: { id: 777, first_name: 'Hieu' },
          message: { message_id: 51, chat: { id: 777, type: 'private' } },
          data: 'cfg:toggle:a3k9x2',
        },
      }),
    });
    await handleTelegramWebhook(reqToggle, env, null, deps);
    assert.equal(sentEdits.length, 3);
    assert.equal(rows[0].is_active, 0);
    assert.ok(sentEdits[2].text.includes('#a3k9x2'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('78) Bảng log Admin hiển thị tách biệt giao diện Mobile Card List và Desktop Table', async () => {
  const html = renderAppHtml({ role: 'admin', cspNonce: 'nonce78' });
  assert.ok(html.includes('id="admin-logs-mobile-list" class="block md:hidden'), 'Phải có container thẻ log riêng cho Mobile');
  assert.ok(html.includes('id="admin-logs-table-wrap" class="hidden md:block'), 'Phải có container bảng log riêng cho Desktop');
  assert.ok(html.includes('id="logs-mobile-sort" class="block md:hidden'), 'Phải có bộ sắp xếp log trên Mobile');
  assert.ok(html.includes('mobileCards.push('), 'Phải render danh sách thẻ log cho Mobile');
  assert.ok(html.includes('desktopRows.push('), 'Phải render dòng bảng log cho Desktop');
});

test('79) pushResendItem dùng fmtVND thay vì fmtMoney không tồn tại', async () => {
  const html = renderAppHtml({ role: 'admin', cspNonce: 'nonce79' });
  assert.ok(!html.includes('fmtMoney('), 'Không được gọi hàm fmtMoney không tồn tại');
  assert.ok(html.includes('fmtVND(Math.abs(Number(txObj.amount || 0)))'), 'pushResendItem phải gọi fmtVND');
});

test('80) Whitelist Webhook nội bộ (Service Binding): parse/validate, bỏ qua SSRF đúng host và route qua env[BINDING].fetch()', async () => {
  const {
    parseInternalWebhookBindings,
    validateInternalWebhookBindingsInput,
    findInternalWebhookBinding,
    listAvailableServiceBindings,
    normalizeWebhookUrl,
  } = await import('../src/db/queries.js');
  const { sendWebhookNotification } = await import('../src/telegram/bot.js');

  const validated = validateInternalWebhookBindingsInput('https://Finmark.internal/api=FINMARK\n# comment\nother.internal=OTHER_SVC');
  assert.equal(validated, 'finmark.internal=FINMARK\nother.internal=OTHER_SVC');
  assert.throws(() => validateInternalWebhookBindingsInput('badline_without_equals'), /không hợp lệ/);

  const bindings = parseInternalWebhookBindings(validated);
  assert.equal(findInternalWebhookBinding('https://finmark.internal/api/ingest/webhook', bindings), 'FINMARK');
  assert.equal(findInternalWebhookBinding('https://evil.internal/api', bindings), null);

  // Mặc định vẫn chặn .internal
  assert.throws(() => normalizeWebhookUrl('https://finmark.internal/api/ingest/webhook'), /SSRF/);
  // Khi có trong whitelist thì cho qua (nhưng vẫn chặn host khác & http://)
  assert.equal(
    normalizeWebhookUrl('https://finmark.internal/api/ingest/webhook', { allowedInternalHosts: bindings }),
    'https://finmark.internal/api/ingest/webhook'
  );
  assert.throws(
    () => normalizeWebhookUrl('https://unknown.internal/api', { allowedInternalHosts: bindings }),
    /SSRF/
  );
  assert.throws(
    () => normalizeWebhookUrl('http://finmark.internal/api', { allowedInternalHosts: bindings }),
    /https/
  );

  // Test listAvailableServiceBindings & sendWebhookNotification routing
  let calledUrl = null;
  let calledMethod = null;
  const mockEnv = {
    DB: {},
    FINMARK: {
      async fetch(req) {
        calledUrl = req.url;
        calledMethod = req.method;
        return new Response('ok-internal', { status: 200 });
      },
    },
  };
  assert.deepEqual(listAvailableServiceBindings(mockEnv), ['FINMARK']);

  const res = await sendWebhookNotification(
    { id: 1, alias_name: 'Hieu chi', webhook_url: 'https://finmark.internal/api/ingest/webhook' },
    { type: 'webhook_test' },
    'test-secret',
    { env: mockEnv, internalBindings: bindings }
  );
  assert.equal(res.ok, true);
  assert.equal(res.status, 200);
  assert.equal(calledUrl, 'https://finmark.internal/api/ingest/webhook');
  assert.equal(calledMethod, 'POST');

  // Binding không tồn tại trên env -> báo lỗi rõ ràng
  await assert.rejects(
    () => sendWebhookNotification(
      { id: 1, alias_name: 'Hieu chi', webhook_url: 'https://other.internal/api/hook' },
      { type: 'webhook_test' },
      'test-secret',
      { env: mockEnv, internalBindings: bindings }
    ),
    /OTHER_SVC/
  );

  // UI phải có card cấu hình Webhook nội bộ
  const html = renderAppHtml({ role: 'admin', cspNonce: 'nonce80' });
  assert.ok(html.includes('id="admin-internal-webhook-card"'), 'Phải có card Webhook nội bộ');
  assert.ok(html.includes('id="setting-internal-webhook-bindings"'), 'Phải có ô nhập whitelist host=BINDING');
  assert.ok(html.includes('id="internal-webhook-detected-bindings"'), 'Phải hiển thị danh sách binding phát hiện được');

  // Tự động phát hiện binding trên env, ghép host mặc định và lưu vào D1
  const { mergeDetectedServiceBindings, getInternalWebhookBindings } = await import('../src/db/queries.js');
  const merged = mergeDetectedServiceBindings(mockEnv, []);
  assert.deepEqual(merged.bindings, [{ host: 'finmark.internal', binding: 'FINMARK' }]);
  assert.equal(merged.added.length, 1);

  const savedStore = new Map();
  const mockSettingsDb = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.includes('SELECT value FROM app_settings')) {
                const v = savedStore.get(args[0]);
                return v !== undefined ? { value: v } : null;
              }
              return null;
            },
            async run() {
              if (sql.includes('INSERT INTO app_settings')) {
                savedStore.set(args[0], args[1]);
              }
              return { success: true };
            },
          };
        },
      };
    },
  };
  const autoBindings = await getInternalWebhookBindings(mockSettingsDb, mockEnv);
  assert.deepEqual(autoBindings, [{ host: 'finmark.internal', binding: 'FINMARK' }]);
  assert.equal(savedStore.get('internal_webhook_bindings'), 'finmark.internal=FINMARK');
});

test('81) Logout ẩn vòng tròn & ngăn kéo job (không dừng/xóa job đang chạy)', async () => {
  const html = renderAppHtml({ role: 'admin', cspNonce: 'nonce81' });
  assert.ok(html.includes("const isAppHidden = document.getElementById('app-shell')?.classList.contains('hidden');"), 'renderJobDock phải kiểm tra app-shell đang ẩn');
  assert.ok(html.includes('if (!state.jobs.length || isAppHidden)'), 'Phải ẩn job-dock khi chưa đăng nhập hoặc đã logout');
  assert.ok(html.includes('state.jobDrawerOpen = false;'), 'showLoginView phải đóng job drawer');
  assert.ok(html.includes("document.getElementById('job-dock')?.classList.add('hidden');"), 'showLoginView phải ẩn job-dock');
  // Đảm bảo logout() không abort hay xóa state.jobs
  const logoutBlock = html.slice(html.indexOf('function logout('), html.indexOf('function parseWebhookHeadersList('));
  assert.ok(!logoutBlock.includes('.abort('), 'logout không được abort job đang chạy');
  assert.ok(!logoutBlock.includes('state.jobs = []'), 'logout không được xóa danh sách job đang chạy');
});

test('82) fetchCakeStatement fallback trang 1 từ HTML sang Gateway JSON (offset 0, Sec-Fetch headers) và báo rõ lỗi khi cả hai thất bại', async () => {
  const { fetchCakeStatement } = await import('../src/cake/parser.js');
  const origFetch = globalThis.fetch;

  try {
    // 1. HTML 200 thiếu initial-statement-data (SPA shell) -> fallback gw.cake.vn JSON thành công
    const calls = [];
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      calls.push({ url: u, headers: init?.headers || {} });
      if (u.includes('statement.cake.vn/view')) {
        return new Response('<!doctype html><html><head><title>Cake Statement</title></head><body><div id="app"></div></body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      return new Response(
        JSON.stringify({
          data: {
            group_info: { owner_name: 'Quỹ Em bé', balance: 2500000 },
            transactions: [
              { title: 'Nhận tiền', description: 'Fallback OK', detail: 'CK', amount: 150000, time: '24/12/2026, 09:30' },
            ],
            next_page: 'cursor_2',
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };

    const okRes = await fetchCakeStatement('AbCdEfGh1234567890', { maxPages: 1, maxRetries: 1, retryDelayMs: 5 });
    assert.equal(calls.length, 2);
    assert.ok(calls[1].url.includes('gw.cake.vn/public/user-group-account/statement'));
    assert.equal(
      new URL(calls[1].url).searchParams.get('next_page'),
      'eyJtYW1idSI6eyIwIjp7ImxpbWl0IjoxNSwib2Zmc2V0IjowLCJ0b3RhbF9pdGVtIjowfX19',
      'Trang 1 fallback phải gửi cursor offset 0, limit 15'
    );
    assert.equal(calls[1].headers['Sec-Fetch-Dest'], 'empty');
    assert.equal(calls[1].headers['Sec-Fetch-Mode'], 'cors');
    assert.equal(calls[1].headers['Sec-Fetch-Site'], 'same-site');
    assert.equal(okRes.groupInfo?.owner_name, 'Quỹ Em bé');
    assert.equal(okRes.transactions.length, 1);
    assert.equal(okRes.nextCursor, 'cursor_2');

    // 2. HTML 403 -> fallback Gateway JSON root-level payload (không bọc trong data) vẫn thành công
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('statement.cake.vn/view')) {
        return new Response('<html><title>403</title>403 Forbidden</html>', { status: 403 });
      }
      return new Response(
        JSON.stringify({
          group_info: { owner_name: 'Quỹ Root', balance: 100000 },
          transactions: [
            { title: 'Chuyển tiền', description: 'Root JSON', detail: 'Test', amount: -50000, time: '24/12/2026, 10:00' },
          ],
          next_page: null,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };

    const rootRes = await fetchCakeStatement('AbCdEfGh1234567890', { maxPages: 1, maxRetries: 0, retryDelayMs: 5 });
    assert.equal(rootRes.groupInfo?.owner_name, 'Quỹ Root');
    assert.equal(rootRes.transactions.length, 1);

    // 3. Cả HTML thiếu script lẫn Gateway JSON 403 -> ném lỗi gộp rõ ràng kèm chẩn đoán
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('statement.cake.vn/view')) {
        return new Response('<!doctype html><html><head><title>Just a moment...</title></head><body></body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      return new Response('Forbidden', { status: 403 });
    };

    await assert.rejects(
      () => fetchCakeStatement('AbCdEfGh1234567890', { maxPages: 1, maxRetries: 0, retryDelayMs: 5 }),
      (err) => {
        const msg = err?.message || '';
        assert.match(msg, /initial-statement-data/);
        assert.match(msg, /title="Just a moment\.\.\."/);
        assert.match(msg, /text\/html/);
        assert.match(msg, /Fallback JSON thất bại/);
        assert.match(msg, /HTTP 403/);
        return true;
      }
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('83) Backup/Restore bao gồm user_sessions, tính lại tx_hash chuẩn và khử trùng giao dịch (ưu tiên giữ bản có note)', async () => {
  const { createFullBackup, restoreFullBackup, encryptBackupPayload } = await import('../src/db/backup.js');
  const { computeTxHash } = await import('../src/cake/parser.js');

  const fakeTables = {
    app_settings: [{ key: 'app_name', value: 'Test', updated_at: 100 }],
    cake_sources: [{ id: 1, chat_id: '123', encoded_id: 'EncTestFund_123456', job_no: 1 }],
    transactions: [
      { id: 10, source_id: 1, chat_id: '123', tx_hash: 'legacy_hash_a', title: 'Nhận tiền', description: 'NGUYEN  A', detail: 'CK', amount: 50000, tx_type: 'income', tx_time_str: '1/2/2026, 9:05', tx_timestamp: 1000, note: '' },
      { id: 11, source_id: 1, chat_id: '123', tx_hash: 'new_hash_b', title: 'Nhận tiền', description: 'NGUYEN A', detail: 'CK', amount: 50000, tx_type: 'income', tx_time_str: '01/02/2026, 09:05', tx_timestamp: 1000, note: 'Đã kiểm' },
    ],
    bot_users: [],
    share_links: [],
    admin_passkeys: [],
    scan_logs: [],
    user_sessions: [{ jti: 'jti-1', role: 'admin', chat_id: 'admin', last_activity_at: 100, expires_at: 999999 }],
  };

  let capturedBatch = [];
  const mockDb = {
    prepare: (sql) => ({
      sql,
      async all() {
        const m = sql.match(/FROM\s+(\w+)/i);
        return { results: m ? (fakeTables[m[1]] || []) : [] };
      },
      async first() {
        return { value: 'existing-secret' };
      },
      bind: (...args) => ({ sql, args }),
    }),
    async batch(stmts) {
      capturedBatch = stmts;
      return [];
    },
  };

  const { envelope, counts: backupCounts } = await createFullBackup(mockDb, '');
  assert.equal(backupCounts.user_sessions, 1, 'createFullBackup phải sao lưu bảng user_sessions');
  assert.equal(envelope.data.user_sessions.length, 1);

  const { counts: restoreCounts } = await restoreFullBackup(mockDb, envelope, '');
  assert.equal(restoreCounts.transactions, 1, 'Phải khử trùng 2 giao dịch cùng nội dung về 1');
  assert.equal(restoreCounts.deduped_transactions, 1, 'Phải báo đúng số giao dịch đã khử trùng');
  assert.equal(restoreCounts.user_sessions, 1, 'Phải phục hồi user_sessions');

  const txInsert = capturedBatch.find((s) => s.sql && s.sql.includes('INSERT OR IGNORE INTO transactions'));
  assert.ok(txInsert, 'Phải có câu INSERT transactions');
  const expectedHash = await computeTxHash('EncTestFund_123456', {
    time: '01/02/2026, 09:05',
    amount: 50000,
    title: 'Nhận tiền',
    description: 'NGUYEN A',
    detail: 'CK',
  });
  assert.equal(txInsert.args[3], expectedHash, 'tx_hash phải được chuẩn hóa theo computeTxHash mới');
  assert.equal(txInsert.args[13], 'Đã kiểm', 'Phải ưu tiên giữ lại giao dịch có ghi chú (note)');

  const sessionInsert = capturedBatch.find((s) => s.sql && s.sql.includes('INSERT OR REPLACE INTO user_sessions'));
  assert.ok(sessionInsert, 'Phải có câu INSERT user_sessions');

  // Backward-compatible restore: backup cũ không có user_sessions không được xóa bảng user_sessions
  const legacyEnv = await encryptBackupPayload({ ...envelope.data, user_sessions: undefined }, '');
  delete legacyEnv.data.user_sessions;
  await restoreFullBackup(mockDb, legacyEnv, '');
  const sessionDelete = capturedBatch.find((s) => s.sql && s.sql.includes('DELETE FROM user_sessions'));
  assert.equal(sessionDelete, undefined, 'Backup cũ không có user_sessions không được xóa phiên hiện tại');
});

test('84) Backup/Restore chuyển server khác AUTH_SECRET vẫn giữ nguyên Telegram Bot Token, Webhook Secret và Webhook Headers', async () => {
  const { createFullBackup, restoreFullBackup } = await import('../src/db/backup.js');
  const { encryptSecret, decryptSecret } = await import('../src/auth/crypto.js');

  const masterA = 'server-a-master-secret-key';
  const masterB = 'server-b-master-secret-key';
  const encBotTokenA = await encryptSecret('123456:BOT_TOKEN_A', masterA);
  const encWhSecretA = await encryptSecret('wh-secret-a', masterA);
  const encWhHeadersA = await encryptSecret(JSON.stringify([{ key: 'X-Api-Key', value: 'key-a' }]), masterA);

  const tablesA = {
    app_settings: [
      { key: 'telegram_bot_token', value: encBotTokenA, updated_at: 100 },
      { key: 'telegram_webhook_secret', value: encWhSecretA, updated_at: 100 },
      { key: 'telegram_admin_users', value: '["554395315"]', updated_at: 100 },
    ],
    cake_sources: [
      { id: 1, chat_id: '123', encoded_id: 'EncTestFund_123456', job_no: 1, webhook_headers: encWhHeadersA },
    ],
    transactions: [],
    bot_users: [],
    share_links: [],
    admin_passkeys: [],
    scan_logs: [],
    user_sessions: [],
  };

  const dbA = {
    prepare: (sql) => ({
      sql,
      async all() {
        const m = sql.match(/FROM\s+(\w+)/i);
        return { results: m ? (tablesA[m[1]] || []) : [] };
      },
      async first() { return null; },
      bind: (...args) => ({ sql, args }),
    }),
    async batch() { return []; },
  };

  const { envelope } = await createFullBackup(dbA, 'StrongBackupPass!123', { masterSecret: masterA });

  let restoredBatch = [];
  const dbB = {
    prepare: (sql) => ({
      sql,
      async all() { return { results: [] }; },
      async first() { return { value: masterB }; },
      bind: (...args) => ({ sql, args }),
    }),
    async batch(stmts) { restoredBatch = stmts; return []; },
  };

  const { counts } = await restoreFullBackup(dbB, envelope, 'StrongBackupPass!123', { masterSecret: masterB });
  assert.equal(counts.undecryptable_secrets, 0);

  const botTokenStmt = restoredBatch.find((s) => s.sql?.includes('INTO app_settings') && s.args?.[0] === 'telegram_bot_token');
  const whSecretStmt = restoredBatch.find((s) => s.sql?.includes('INTO app_settings') && s.args?.[0] === 'telegram_webhook_secret');
  const sourceStmt = restoredBatch.find((s) => s.sql?.includes('INTO cake_sources'));

  assert.equal(await decryptSecret(botTokenStmt.args[1], masterB), '123456:BOT_TOKEN_A');
  assert.equal(await decryptSecret(whSecretStmt.args[1], masterB), 'wh-secret-a');
  assert.equal(await decryptSecret(sourceStmt.args[27], masterB), JSON.stringify([{ key: 'X-Api-Key', value: 'key-a' }]));
});

test('85) Xóa giao dịch hàng loạt / xóa toàn bộ quỹ để bot pull lại (deleteTransactionsBulk, clearSourceTransactions, UI modal)', async () => {
  const { deleteTransactionsBulk, clearSourceTransactions } = await import('../src/db/queries.js');
  const executed = [];
  const mockDb = {
    prepare: (sql) => ({
      sql,
      bind: (...args) => ({
        sql,
        args,
        async all() {
          executed.push({ op: 'all', sql, args });
          return { results: [{ source_id: 7 }, { source_id: 9 }] };
        },
        async run() {
          executed.push({ op: 'run', sql, args });
          return { meta: { changes: 2 } };
        },
      }),
    }),
    async batch(stmts) {
      executed.push({ op: 'batch', count: stmts.length, stmts });
      return [];
    },
  };

  const bulkRes = await deleteTransactionsBulk(mockDb, [10, 11, 10, -1, 'bad'], '555', { resetSync: true });
  assert.equal(bulkRes.deletedCount, 2);
  assert.deepEqual(bulkRes.affectedSourceIds, [7, 9]);
  assert.equal(bulkRes.resetSync, true);
  assert.ok(executed.some((e) => e.op === 'run' && e.sql.includes('DELETE FROM transactions WHERE id IN') && e.sql.includes('AND chat_id = ?')));
  assert.ok(executed.some((e) => e.op === 'batch' && e.count === 2 && e.stmts[0].sql.includes('is_initial_sync = 1')));

  executed.length = 0;
  const clearRes = await clearSourceTransactions(mockDb, 7, null, { resetSync: true });
  assert.equal(clearRes.deletedCount, 2);
  assert.deepEqual(clearRes.affectedSourceIds, [7]);
  assert.equal(clearRes.resetSync, true);
  assert.ok(executed.some((e) => e.op === 'run' && e.sql.includes('DELETE FROM transactions WHERE source_id = ?')));
  assert.ok(executed.some((e) => e.op === 'run' && e.sql.includes('UPDATE cake_sources SET is_initial_sync = 1')));

  const html = renderAppHtml({ role: 'admin', cspNonce: 'nonce85' });
  assert.ok(html.includes('id="btn-open-bulk-delete"'));
  assert.ok(html.includes('id="tx-delete-modal"'));
  assert.ok(html.includes('/api/transactions/delete-bulk'));
  assert.ok(html.includes('id="bulk-delete-reset-sync"'));
  assert.ok(html.includes('id="bulk-delete-clear-fund"'));
});

test('86) dedupeTransactions hỗ trợ dry-run, strict/loose (CSV import), ưu tiên giữ bản có note và chuẩn hóa tx_hash', async () => {
  const { dedupeTransactions } = await import('../src/db/queries.js');
  const rows = [
    { id: 1, source_id: 5, tx_hash: 'old_hash_1', encoded_id: 'EncFundX_123456', source_name: 'Quỹ X', title: 'Nhận tiền', description: 'NGUYEN  A', detail: 'CK', amount: 100000, tx_type: 'income', tx_time_str: '1/2/2026, 9:05', tx_timestamp: 1000, notified: 1, note: '' },
    { id: 2, source_id: 5, tx_hash: 'new_hash_2', encoded_id: 'EncFundX_123456', source_name: 'Quỹ X', title: 'Nhận tiền', description: 'NGUYEN A', detail: 'CK', amount: 100000, tx_type: 'income', tx_time_str: '01/02/2026, 09:05', tx_timestamp: 1000, notified: 0, note: 'Đã đối soát' },
    { id: 3, source_id: 5, tx_hash: 'csv_hash_3', encoded_id: 'EncFundX_123456', source_name: 'Quỹ X', title: 'Chuyển khoản từ Cake', description: 'NGUYEN A', detail: 'Khác detail CSV', amount: 100000, tx_type: 'income', tx_time_str: '01/02/2026, 09:05', tx_timestamp: 1000, notified: 0, note: '' },
  ];

  const ops = [];
  const mockDb = {
    prepare: (sql) => ({
      sql,
      async all() { return { results: rows }; },
      bind: (...args) => ({
        sql,
        args,
        async all() { return { results: rows }; },
        async run() {
          ops.push({ op: 'run', sql, args });
          return { meta: { changes: args.length } };
        },
      }),
    }),
    async batch(stmts) {
      ops.push({ op: 'batch', stmts });
      return stmts.map(() => ({ meta: { changes: 1 } }));
    },
  };

  // Strict dry-run: only #1 and #2 match (#3 has different title/detail)
  const strictDry = await dedupeTransactions(mockDb, { sourceId: 5, matchMode: 'strict', dryRun: true });
  assert.equal(strictDry.totalScanned, 3);
  assert.equal(strictDry.duplicateCount, 1);
  assert.equal(strictDry.sampleDuplicates[0].kept_id, 2, 'Phải giữ dòng #2 vì có note');
  assert.equal(strictDry.sampleDuplicates[0].id, 1);
  assert.equal(ops.length, 0, 'Dry-run không được sửa DB');

  // Loose execute: #1, #2, #3 all merge into #2 (has note)
  const looseExec = await dedupeTransactions(mockDb, { sourceId: 5, matchMode: 'loose', dryRun: false });
  assert.equal(looseExec.duplicateCount, 2);
  assert.equal(looseExec.deletedCount, 2);
  assert.ok(ops.some((o) => o.op === 'run' && o.sql.includes('DELETE FROM transactions WHERE id IN') && o.args.includes(1) && o.args.includes(3)));
  assert.ok(ops.some((o) => o.op === 'batch' && o.stmts[0].sql.includes('UPDATE OR IGNORE transactions SET tx_hash')));

  const html = renderAppHtml({ role: 'admin', cspNonce: 'nonce86' });
  assert.ok(html.includes('id="btn-open-dedupe"'));
  assert.ok(html.includes('id="tx-dedupe-modal"'));
  assert.ok(html.includes('/api/transactions/dedupe'));
});

test('87) Biểu đồ theo dõi theo từng quỹ (by_source) & chọn nhanh quỹ (pills <10 quỹ, dropdown >=10 quỹ)', async () => {
  const { handleGetAnalytics } = await import('../src/api/analytics.js');
  const mockEnv = {
    DB: {
      prepare: (sql) => ({
        sql,
        bind: (...args) => ({ sql, args }),
      }),
      async batch(stmts) {
        assert.equal(stmts.length, 5, 'handleGetAnalytics phải chạy 5 câu query (summary gộp vào by_source)');
        return [
          { results: [{ current_balance: 300000 }] },
          { results: [{ date: '2026-12-24', income: 500000, expense: 200000 }] },
          { results: [] },
          { results: [] },
          {
            results: [
              { source_id: 1, name: 'Em bé', balance: 12000000, income: 300000, expense: 100000, income_count: 1, expense_count: 1, tx_count: 2 },
              { source_id: 2, name: 'Phòng NOC', balance: 8000000, income: 200000, expense: 100000, income_count: 1, expense_count: 0, tx_count: 1 },
            ],
          },
        ];
      },
    },
  };
  const res = await handleGetAnalytics(
    new Request('https://example.com/api/analytics'),
    mockEnv,
    { chat_id: 'admin', role: 'admin' }
  );
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.summary.total_income, 500000);
  assert.equal(body.summary.total_expense, 200000);
  assert.equal(body.summary.tx_count, 3);
  assert.equal(body.by_source.length, 2);
  assert.equal(body.by_source[0].name, 'Em bé');
  assert.equal(body.by_source[0].net_flow, 200000);
  assert.equal(body.by_source[1].balance, 8000000);

  const html = renderAppHtml({ role: 'admin', cspNonce: 'nonce87' });
  assert.ok(html.includes('id="fund-quick-bar"'));
  assert.ok(html.includes('id="fund-quick-pills"'));
  assert.ok(html.includes('id="fund-quick-select"'));
  assert.ok(html.includes('sources.length >= 10'), 'Phải chuyển sang dropdown khi >= 10 quỹ');
  assert.ok(html.includes('id="chart-by-fund"'));
  assert.ok(html.includes('id="fund-chart-mode-flow"'));
  assert.ok(html.includes('id="fund-chart-mode-balance"'));
});

test('88) Quét bằng trình duyệt: CSP mở gw.cake.vn, normalizeGatewayPayload chuẩn hóa/khử trùng & UI có đủ 3 chế độ', async () => {
  const { buildHtmlCsp } = await import('../src/index.js');
  const { normalizeGatewayPayload, CAKE_INITIAL_NEXT_PAGE } = await import('../src/cake/parser.js');

  const csp = buildHtmlCsp('nonce88');
  assert.ok(csp.includes("connect-src 'self' https://gw.cake.vn"), 'CSP connect-src phải cho phép https://gw.cake.vn');

  assert.equal(
    CAKE_INITIAL_NEXT_PAGE,
    'eyJtYW1idSI6eyIwIjp7ImxpbWl0IjoxNSwib2Zmc2V0IjowLCJ0b3RhbF9pdGVtIjowfX19'
  );

  const normalized = await normalizeGatewayPayload('EncFundBrowser_1234', {
    data: {
      group_info: { owner_name: 'NGUYEN A', balance: 500000 },
      transactions: [
        { title: 'Nhận tiền', description: 'User 1', detail: 'CK', amount: 100000, time: '24/12/2026, 09:00' },
        { title: 'Nhận tiền', description: 'User 1', detail: 'CK', amount: 100000, time: '24/12/2026, 09:00' },
        { title: 'Bad time', amount: 50000, time: 'invalid' },
        null,
      ],
      next_page: 'next_cursor_tok',
    },
  });
  assert.equal(normalized.transactions.length, 1, 'Phải khử trùng và bỏ qua bản ghi lỗi');
  assert.equal(normalized.skipped, 2);
  assert.equal(normalized.groupInfo.balance, 500000);
  assert.equal(normalized.nextCursor, 'next_cursor_tok');
  assert.equal(normalized.hasMore, true);

  const html = renderAppHtml({ role: 'admin', cspNonce: 'nonce88' });
  assert.ok(html.includes('https://gw.cake.vn/public/user-group-account/statement'));
  assert.ok(html.includes("credentials: 'omit'"));
  assert.ok(html.includes('/sync-browser'));
  assert.ok(html.includes('data-action="source-browser-scan"'));
  assert.ok(html.includes('Quét bằng trình duyệt'));
  assert.ok(html.includes('maybeAutoBrowserScan'));
});

test('89) Sao lưu R2/S3: SigV4 Web Crypto, validate chống SSRF, parse XML, giới hạn max_backups và UI cấu hình', async () => {
  const {
    validateS3Endpoint,
    normalizeS3Prefix,
    normalizeS3ConfigInput,
    signS3Request,
    parseS3ListXml,
    enforceS3Retention,
  } = await import('../src/db/s3.js');

  assert.equal(validateS3Endpoint('https://abc123.r2.cloudflarestorage.com/'), 'https://abc123.r2.cloudflarestorage.com');
  assert.throws(() => validateS3Endpoint('http://abc123.r2.cloudflarestorage.com'), /https/);
  assert.throws(() => validateS3Endpoint('https://user:pass@s3.amazonaws.com'), /userinfo/);
  assert.throws(() => validateS3Endpoint('https://127.0.0.1:9000'), /nội bộ/);

  assert.equal(normalizeS3Prefix('/cake-backups//'), 'cake-backups/');
  assert.throws(() => normalizeS3Prefix('../evil'), /\.\./);

  const cfg = normalizeS3ConfigInput(
    {
      enabled: true,
      endpoint: 'https://abc123.r2.cloudflarestorage.com',
      bucket: 'my-cake-backups',
      access_key_id: 'AKIAEXAMPLE',
      max_backups: 999,
    },
    {
      secret_access_key: 'EXISTING_SECRET',
      backup_password: 'ExistingPassword123',
    }
  );
  assert.equal(cfg.max_backups, 100, 'max_backups phải bị giới hạn tối đa 100');
  assert.equal(cfg.secret_access_key, 'EXISTING_SECRET', 'Để trống phải giữ lại secret cũ');
  assert.equal(cfg.backup_password, 'ExistingPassword123', 'Để trống phải giữ lại mật khẩu backup cũ');

  const signed = await signS3Request({
    method: 'PUT',
    url: 'https://abc123.r2.cloudflarestorage.com/my-cake-backups/cake-backups/test.json',
    region: 'auto',
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'SECRETEXAMPLE',
    bodyBytes: new TextEncoder().encode('{"ok":true}'),
    contentType: 'application/json',
    date: new Date('2026-12-24T08:00:00Z'),
  });
  assert.match(signed.headers.Authorization, /^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\/20261224\/auto\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
  assert.equal(signed.headers['x-amz-date'], '20261224T080000Z');

  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
    <ListBucketResult>
      <Contents><Key>cake-backups/old.json</Key><LastModified>2026-12-20T00:00:00.000Z</LastModified><Size>100</Size></Contents>
      <Contents><Key>cake-backups/new.json</Key><LastModified>2026-12-24T00:00:00.000Z</LastModified><Size>300</Size></Contents>
      <Contents><Key>cake-backups/mid.json</Key><LastModified>2026-12-22T00:00:00.000Z</LastModified><Size>200</Size></Contents>
    </ListBucketResult>`;
  const parsed = parseS3ListXml(sampleXml);
  assert.deepEqual(parsed.map((x) => x.name), ['new.json', 'mid.json', 'old.json']);

  const origFetch = globalThis.fetch;
  const deletedUrls = [];
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'DELETE') {
      deletedUrls.push(String(url));
      return new Response(null, { status: 204 });
    }
    return new Response(sampleXml, { status: 200 });
  };
  try {
    const ret = await enforceS3Retention(cfg, 2);
    assert.equal(ret.totalFound, 3);
    assert.equal(ret.keptCount, 2);
    assert.equal(ret.deletedCount, 1);
    assert.ok(deletedUrls[0].endsWith('/cake-backups/old.json'), 'Phải xóa đúng bản cũ nhất vượt giới hạn');
  } finally {
    globalThis.fetch = origFetch;
  }

  const html = renderAppHtml({ role: 'admin', cspNonce: 'nonce89' });
  assert.ok(html.includes('id="admin-r2-backup-card"'));
  assert.ok(html.includes('id="r2-max-backups"'));
  assert.ok(html.includes('/api/admin/r2-backup/config'));
  assert.ok(html.includes('/api/admin/r2-backup/now'));
  assert.ok(html.includes('/api/admin/r2-backup/restore'));
  assert.ok(html.includes('data-action="r2-restore"'));
  assert.ok(html.includes('data-action="r2-delete"'));
});

test('90) Session idle timeout động (0 = không giới hạn), infinite scroll, tách sub-tab Cài đặt và modal tài khoản/phiên riêng từng user', async () => {
  const {
    getSessionIdleTimeoutMinutes,
    getSessionIdleTimeoutSec,
    setSessionIdleTimeoutMinutes,
    validateAndTouchSession,
  } = await import('../src/db/queries.js');
  const { renderAppHtml } = await import('../src/ui/page.js');

  const kv = new Map();
  let sessionRow = {
    jti: 'jti-test-1',
    role: 'chat',
    chat_id: '999',
    auth_method: 'password',
    last_activity_at: Math.floor(Date.now() / 1000) - 86400 * 30,
    expires_at: Math.floor(Date.now() / 1000) + 86400 * 30,
    revoked_at: null,
  };
  const mockDb = {
    prepare: (sql) => ({
      bind: (...args) => ({
        first: async () => {
          if (sql.includes('FROM app_settings')) {
            return kv.has(args[0]) ? { value: kv.get(args[0]) } : null;
          }
          if (sql.includes('FROM user_sessions')) {
            return args[0] === sessionRow.jti ? sessionRow : null;
          }
          return null;
        },
        run: async () => {
          if (sql.includes('INSERT INTO app_settings')) {
            kv.set(args[0], args[1]);
          } else if (sql.includes('UPDATE user_sessions SET last_activity_at')) {
            sessionRow.last_activity_at = args[0];
          } else if (sql.includes('UPDATE user_sessions SET revoked_at')) {
            sessionRow.revoked_at = args[0];
          }
          return { meta: { changes: 1 } };
        },
        all: async () => ({ results: [] }),
      }),
    }),
  };

  assert.equal(await getSessionIdleTimeoutMinutes(mockDb), 5);
  assert.equal(await getSessionIdleTimeoutSec(mockDb), 300);

  await assert.rejects(() => setSessionIdleTimeoutMinutes(mockDb, 99999));
  await assert.rejects(() => setSessionIdleTimeoutMinutes(mockDb, ''));
  await assert.rejects(() => setSessionIdleTimeoutMinutes(mockDb, null));
  await assert.rejects(() => setSessionIdleTimeoutMinutes(mockDb, false));
  await assert.rejects(() => setSessionIdleTimeoutMinutes(mockDb, -1));
  assert.equal(await setSessionIdleTimeoutMinutes(mockDb, 10080), 10080);
  assert.equal(await getSessionIdleTimeoutMinutes(mockDb), 10080);

  assert.equal(await setSessionIdleTimeoutMinutes(mockDb, 0), 0);
  assert.equal(await getSessionIdleTimeoutMinutes(mockDb), 0);
  assert.equal(await getSessionIdleTimeoutSec(mockDb), 0);

  // When timeout is 0 (unlimited), a session idle for 30 days must remain valid
  const touched = await validateAndTouchSession(mockDb, 'jti-test-1', Math.floor(Date.now() / 1000));
  assert.equal(touched?.valid, true, 'Phiên idle lâu ngày phải vẫn hợp lệ khi timeout = 0');
  assert.equal(sessionRow.revoked_at, null);

  // When timeout is 5 minutes, an idle session beyond 300s must expire
  await setSessionIdleTimeoutMinutes(mockDb, 5);
  sessionRow.last_activity_at = Math.floor(Date.now() / 1000) - 600;
  const expired = await validateAndTouchSession(mockDb, 'jti-test-1', Math.floor(Date.now() / 1000));
  assert.equal(expired?.valid, false);
  assert.ok(String(expired?.error || '').includes('5 phút'));

  const html = renderAppHtml({ role: 'admin', cspNonce: 'nonce90', sessionIdleTimeoutMinutes: 0 });
  assert.ok(html.includes('id="tx-scroll-sentinel"'));
  assert.ok(html.includes('id="btn-load-more-tx"'));
  assert.ok(html.includes('settings-subtab-btn'));
  assert.ok(html.includes('data-settings-group="general"'));
  assert.ok(html.includes('data-settings-group="security"'));
  assert.ok(html.includes('data-settings-group="backup"'));
  assert.ok(html.includes('data-settings-group="system"'));
  assert.ok(html.includes('id="admin-session-policy-card"'));
  assert.ok(html.includes('id="btn-open-account"'));
  assert.ok(html.includes('id="my-account-modal"'));
  assert.ok(html.includes('/api/me/account'));
  assert.ok(html.includes('/api/me/sessions'));
  assert.ok(html.includes('/api/admin/session-policy'));
  assert.ok(html.includes('data-action="revoke-my-session"'));
});

test('91) Pentest: logout/timeout đóng sạch 11 modal & xóa dữ liệu nhạy cảm trên DOM; chặn URIError JTI & brute-force đổi mật khẩu', async () => {
  const { renderAppHtml } = await import('../src/ui/page.js');
  const { hashPassword } = await import('../src/auth/crypto.js');
  const { signMagicToken } = await import('../src/telegram/auth.js');
  const worker = (await import('../src/index.js')).default;

  // 1) Verify UI closes all 11 modals and clears sensitive DOM state on showLoginView()
  const html = renderAppHtml({ role: 'admin', cspNonce: 'nonce91' });
  const expectedModals = [
    'job-log-detail-modal',
    'edit-source-modal',
    'quota-modal',
    'share-modal',
    'share-announce-modal',
    'tx-resend-modal',
    'tx-edit-modal',
    'tx-delete-modal',
    'tx-dedupe-modal',
    'my-account-modal',
    'tx-import-modal',
  ];
  assert.ok(html.includes('function closeAllModals()'));
  assert.ok(html.includes('function clearSensitiveUiState()'));
  for (const id of expectedModals) {
    assert.ok(html.includes(`'${id}'`), `ALL_MODAL_IDS phải chứa ${id}`);
  }
  const showLoginIdx = html.indexOf('function showLoginView(');
  const showLoginSlice = html.slice(showLoginIdx, showLoginIdx + 200);
  assert.ok(showLoginSlice.includes('closeAllModals()'));
  assert.ok(showLoginSlice.includes('clearSensitiveUiState()'));

  // 2) Verify API hardening: malformed JTI -> 400 (not 500), invalid session policy -> 400, change-password rate-limit -> 429
  const kv = new Map();
  const realAdminHash = await hashPassword('CorrectAdminPass123!');
  kv.set('admin_password', realAdminHash);
  const secret = 'test-pentest-secret-key-91';
  const nowSec = Math.floor(Date.now() / 1000);
  const adminSession = {
    jti: 'jti-admin-91',
    role: 'admin',
    chat_id: 'admin',
    auth_method: 'password',
    last_activity_at: nowSec,
    expires_at: nowSec + 3600,
    revoked_at: null,
  };
  const mockDb = {
    prepare: (sql) => ({
      bind: (...args) => ({
        first: async () => {
          if (sql.includes('FROM app_settings')) return kv.has(args[0]) ? { value: kv.get(args[0]) } : null;
          if (sql.includes('FROM user_sessions')) return args[0] === adminSession.jti ? adminSession : null;
          return null;
        },
        run: async () => {
          if (sql.includes('INSERT INTO app_settings')) kv.set(args[0], args[1]);
          else if (sql.includes('DELETE FROM app_settings')) kv.delete(args[0]);
          return { meta: { changes: 1 } };
        },
        all: async () => ({ results: [] }),
      }),
      all: async () => ({ results: [] }),
      first: async () => null,
      run: async () => ({ meta: { changes: 1 } }),
    }),
    exec: async () => ({}),
  };
  const env = { DB: mockDb, AUTH_SECRET: secret };
  const adminToken = await signMagicToken({ role: 'admin', chat_id: 'admin', jti: 'jti-admin-91', auth_method: 'password' }, secret, 3600);
  const headers = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };

  const badMeDel = await worker.fetch(new Request('https://example.com/api/me/sessions/%E0%A4%A', { method: 'DELETE', headers }), env, { waitUntil: () => {} });
  assert.equal(badMeDel.status, 400);

  const badAdminDel = await worker.fetch(new Request('https://example.com/api/admin/sessions/%E0%A4%A', { method: 'DELETE', headers }), env, { waitUntil: () => {} });
  assert.equal(badAdminDel.status, 400);

  for (const badVal of ['', null, 'abc', -5, 99999, false]) {
    const badPolicy = await worker.fetch(new Request('https://example.com/api/admin/session-policy', {
      method: 'POST',
      headers,
      body: JSON.stringify({ session_idle_timeout_minutes: badVal }),
    }), env, { waitUntil: () => {} });
    assert.equal(badPolicy.status, 400, `Phải từ chối giá trị không hợp lệ: ${JSON.stringify(badVal)}`);
  }

  // 5 consecutive wrong current_password attempts -> 429 lockout
  for (let i = 0; i < 4; i++) {
    const res = await worker.fetch(new Request('https://example.com/api/auth/change-password', {
      method: 'POST',
      headers,
      body: JSON.stringify({ current_password: 'WrongPassword!', new_password: 'NewAdminPass456!' }),
    }), env, { waitUntil: () => {} });
    assert.equal(res.status, 401);
  }
  const lockedRes = await worker.fetch(new Request('https://example.com/api/auth/change-password', {
    method: 'POST',
    headers,
    body: JSON.stringify({ current_password: 'WrongPassword!', new_password: 'NewAdminPass456!' }),
  }), env, { waitUntil: () => {} });
  assert.equal(lockedRes.status, 429);
});

test('92) Vá pentest toàn diện (giữ nguyên H6–H10): S3 IPv6 SSRF, decodeCbor bounds, parseCsvImport, NaN filter, esc() & logout cleanup', async () => {
  const { validateS3Endpoint, normalizeS3Bucket, normalizeS3Prefix } = await import('../src/db/s3.js');
  const { decodeCbor } = await import('../src/auth/webauthn.js');
  const { parseCsvImport } = await import('../src/cake/parser.js');
  const { shouldNotifyTx } = await import('../src/cron/scanner.js');
  const { renderAppHtml } = await import('../src/ui/page.js');

  // S3 SSRF & bucket/prefix hardening
  for (const badEndpoint of [
    'https://localhost./',
    'https://foo.localhost/',
    'https://[::]/',
    'https://[::ffff:127.0.0.1]/',
    'https://[::ffff:7f00:1]/',
    'https://[fc00::1]/',
    'https://[fe80::1]/',
    'https://metadata.google.internal./',
  ]) {
    assert.throws(() => validateS3Endpoint(badEndpoint), `Phải chặn endpoint SSRF: ${badEndpoint}`);
  }
  assert.throws(() => normalizeS3Bucket('UPPERCASE-BUCKET'));
  assert.throws(() => normalizeS3Bucket('bad..bucket'));
  assert.throws(() => normalizeS3Prefix('abc\x00def'));

  // decodeCbor bounds & nesting depth check
  assert.throws(() => decodeCbor(new Uint8Array([0x5a, 0xff, 0xff, 0xff, 0xff]))); // huge byte string length
  const deeplyNested = new Uint8Array(25);
  deeplyNested.fill(0x81); // array of length 1 repeated 25 times
  assert.throws(() => decodeCbor(deeplyNested, 16), /depth/i);

  // parseCsvImport maxRows & scientific notation rejection
  const csv = [
    'Thời gian,Loại,Số tiền,Đối tác',
    '24/12/2026 10:00,Thu,1e6,SciAttack',
    '24/12/2026 10:01,Thu,50000,HopLe1',
    '24/12/2026 10:02,Thu,60000,HopLe2',
    '24/12/2026 10:03,Thu,70000,HopLe3',
  ].join('\n');
  const parsed = parseCsvImport(csv, { maxRows: 2 });
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].description, 'HopLe1');
  assert.equal(parsed[1].description, 'HopLe2');

  // shouldNotifyTx rejects NaN amounts
  assert.equal(shouldNotifyTx({ notify_enabled: 1, notify_type: 'all', min_amount: 10000 }, { txType: 'income', amount: NaN }), false);

  // Frontend hardening checks
  const html = renderAppHtml({ role: 'admin', cspNonce: 'nonce92' });
  assert.ok(html.includes('<meta name="referrer" content="no-referrer" />'));
  assert.ok(html.includes(".replace(/\"/g,'&quot;')"));
  assert.ok(html.includes(".replace(/'/g,'&#39;')"));
  assert.ok(html.includes("'share-links-list'"));
  assert.ok(html.includes('setting-webhook-secret'));
  assert.ok(html.includes('j.controller?.abort()'));
  assert.ok(html.includes('const urlHasToken = urlParams.has(\'token\');'));
});

test('93) Phase 1 CPU: listBotUsers không trả password_hash/INSERT OR IGNORE, error-page cache & CSS gọn, buildCanonicalTxKey/parseCakeTime, ecdsaDerToRaw/decodeCbor maxNodes', async () => {
  const { listBotUsers } = await import('../src/db/queries.js');
  const { renderErrorPageHtml } = await import('../src/ui/error-page.js');
  const { buildCanonicalTxKey, parseCakeTime } = await import('../src/cake/parser.js');
  const { ecdsaDerToRaw, decodeCbor } = await import('../src/auth/webauthn.js');

  // Bug #4: listBotUsers omits password_hash and avoids INSERT OR IGNORE write
  const capturedSqls = [];
  const fakeDb = {
    prepare(sql) {
      capturedSqls.push(sql);
      return {
        bind() { return this; },
        async all() {
          return {
            results: [{ chat_id: '123', has_password: 1, sources_count: 2 }],
          };
        },
      };
    },
  };
  const users = await listBotUsers(fakeDb);
  assert.equal(users.length, 1);
  assert.equal(users[0].has_password, 1);
  assert.equal('password_hash' in users[0], false);
  assert.equal(capturedSqls.length, 1);
  assert.doesNotMatch(capturedSqls[0], /INSERT\s+OR\s+IGNORE/i);
  assert.doesNotMatch(capturedSqls[0], /,\s*u\.password_hash\b/i);
  assert.match(capturedSqls[0], /AS\s+has_password/i);

  // error-page.js compact CSS (< 12KB) and default cache hit
  const err1 = renderErrorPageHtml({ status: 404, title: 'Không tìm thấy', message: 'Thử lại' });
  const err2 = renderErrorPageHtml({ status: 404, title: 'Không tìm thấy', message: 'Thử lại' });
  assert.ok(Buffer.byteLength(err1, 'utf8') < 12 * 1024, `error-page quá lớn: ${err1.length} bytes`);
  assert.equal(err1, err2);
  const errCustom = renderErrorPageHtml({ status: 403, title: 'Bị chặn', detail: '<script>x</script>' });
  assert.ok(errCustom.includes('&lt;script&gt;x&lt;/script&gt;'));

  // parser.js sync canonical key + parseCakeTime
  const parsedTime = parseCakeTime('24/12/2026 10:30:00');
  const keyA = buildCanonicalTxKey('ENC_1', {
    txTimeStr: '24/12/2026 10:30:00',
    txTimestamp: parsedTime.timestampSec,
    txType: 'income',
    amount: 150000,
    description: 'Nguyen Van A',
    detail: 'Chuyen khoan',
  });
  const keyB = buildCanonicalTxKey('ENC_1', {
    txTimeStr: '24/12/2026 10:30:00',
    txTimestamp: parsedTime.timestampSec,
    txType: 'income',
    amount: 150000,
    description: 'Nguyen Van A',
    detail: 'Chuyen khoan',
  });
  assert.equal(keyA, keyB);
  assert.ok(keyA.length > 10);
  assert.equal(parsedTime.timestampSec, Math.floor(Date.UTC(2026, 11, 24, 3, 30, 0) / 1000));

  // webauthn.js ecdsaDerToRaw + decodeCbor maxNodes
  const der = new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x02]);
  const raw = ecdsaDerToRaw(der, 32);
  assert.equal(raw.length, 64);
  assert.equal(raw[31], 1);
  assert.equal(raw[63], 2);
  assert.throws(() => ecdsaDerToRaw(new Uint8Array([0x30, 0x02, 0x02, 0x01]), 32));
  const manyItems = new Uint8Array([0x8a, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.throws(() => decodeCbor(manyItems, 16, 5), /node|limit/i);
});

test('94) Phase 2 CPU: chart-png 4-bit indexed & CompressionStream, Base64 roundtrip, dedupe dryRun 0 SHA-256, S3 UNSIGNED-PAYLOAD & XML, persisted error_code, streaming 413', async () => {
  const { renderBarChartPng, renderBarChartPngFast } = await import('../src/cake/chart-png.js');
  const { base64UrlEncode, base64UrlDecode } = await import('../src/auth/webauthn.js');
  const { dedupeTransactions, listScanLogs } = await import('../src/db/queries.js');
  const { signS3Request, parseS3ListXml } = await import('../src/db/s3.js');
  const { readJsonBodyWithLimit } = await import('../src/index.js');

  // 4-bit indexed sync & async deflated PNG
  const series = [
    { date: '2026-12-20', income: 1200000, expense: 400000 },
    { date: '2026-12-21', income: 500000, expense: 900000 },
    { date: '2026-12-22', income: 2000000, expense: 350000 },
  ];
  const syncPng = renderBarChartPng(series, 'THU CHI');
  const fastPng = await renderBarChartPngFast(series, 'THU CHI');
  assert.deepEqual(Array.from(syncPng.slice(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.deepEqual(Array.from(fastPng.slice(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(syncPng[25], 3, 'PNG color type phải là 3 (indexed palette)');
  assert.equal(syncPng[24], 4, 'PNG bit depth phải là 4-bit');
  assert.ok(fastPng.length < syncPng.length, `fastPng (${fastPng.length}) phải nhỏ hơn syncPng (${syncPng.length})`);

  // Base64URL roundtrip (uses Buffer fast path on Node)
  const sampleBytes = new Uint8Array(256);
  for (let i = 0; i < sampleBytes.length; i++) sampleBytes[i] = i;
  const enc = base64UrlEncode(sampleBytes);
  assert.deepEqual(Array.from(base64UrlDecode(enc)), Array.from(sampleBytes));

  // dedupeTransactions dryRun performs zero SHA-256 digests
  const origDigest = crypto.subtle.digest.bind(crypto.subtle);
  let digestCalls = 0;
  crypto.subtle.digest = async (...args) => {
    digestCalls++;
    return origDigest(...args);
  };
  try {
    const fakeDedupeDb = {
      prepare(sql) {
        return {
          bind() { return this; },
          async all() {
            if (/FROM transactions/i.test(sql)) {
              return {
                results: [
                  { id: 1, source_id: 1, encoded_id: 'E1', tx_hash: 'old1', tx_time_str: '24/12/2026 10:00:00', tx_timestamp: 1798081200, tx_type: 'income', amount: 100000, description: 'A', detail: 'D', note: '' },
                  { id: 2, source_id: 1, encoded_id: 'E1', tx_hash: 'old2', tx_time_str: '24/12/2026 10:00:00', tx_timestamp: 1798081200, tx_type: 'income', amount: 100000, description: 'A', detail: 'D', note: 'keep' },
                ],
              };
            }
            return { results: [] };
          },
          async run() { return { success: true }; },
        };
      },
    };
    const res = await dedupeTransactions(fakeDedupeDb, { dryRun: true });
    assert.equal(res.duplicateCount, 1);
    assert.equal(digestCalls, 0, 'dryRun dedupeTransactions không được gọi SHA-256');
  } finally {
    crypto.subtle.digest = origDigest;
  }

  // s3.js unsignedPayload option & XML entity decoding
  const signed = await signS3Request({
    method: 'PUT',
    url: 'https://r2.example.com/my-bucket/backups/test.json',
    region: 'auto',
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'SECRETEXAMPLE123456',
    bodyBytes: new TextEncoder().encode('{"ok":true}'),
    contentType: 'application/json',
    unsignedPayload: true,
    date: new Date('2026-12-25T00:00:00Z'),
  });
  assert.equal(signed.headers['x-amz-content-sha256'], 'UNSIGNED-PAYLOAD');
  const parsedXml = parseS3ListXml('<ListBucketResult><Contents><Key>a&amp;b/c&lt;1&gt;.json</Key><Size>12</Size><LastModified>2026-12-25T00:00:00Z</LastModified></Contents></ListBucketResult>');
  assert.equal(parsedXml[0].key, 'a&b/c<1>.json');

  // listScanLogs returns persisted error_code directly
  const fakeLogDb = {
    prepare(sql) {
      return {
        bind() { return this; },
        async all() {
          if (/SELECT\s+l\./i.test(sql)) {
            return {
              results: [{
                id: 1,
                source_id: 1,
                log_type: 'scan',
                status: 'error',
                error_code: 'HTTP_429',
                error_message: 'Rate limited',
                scanned_at: 1798081200,
              }],
            };
          }
          if (/GROUP BY/i.test(sql)) return { results: [{ error_code: 'HTTP_429', cnt: 1 }] };
          return { results: [] };
        },
        async first() {
          return { total: 1, scans: 1, webhooks: 0, jobs: 0, errors: 1, err_429: 1, err_5xx: 0, err_timeout: 0, partials: 0 };
        },
      };
    },
  };
  const logRes = await listScanLogs(fakeLogDb, { limit: 10 });
  assert.equal(logRes.items[0].error_code, 'HTTP_429');

  // Streaming readJsonBodyWithLimit throws 413 and cancels reader early
  let canceled = false;
  const bigStream = new ReadableStream({
    pull(controller) {
      controller.enqueue(new Uint8Array(64).fill(65));
    },
    cancel() {
      canceled = true;
    },
  });
  const bigReq = new Request('https://example.com/api/test', {
    method: 'POST',
    body: bigStream,
    duplex: 'half',
    headers: { 'Content-Type': 'application/json' },
  });
  await assert.rejects(() => readJsonBodyWithLimit(bigReq, 100), (err) => err?.status === 413);
  assert.equal(canceled, true, 'Phải cancel() stream ngay khi vượt giới hạn byte');
});

test('95) Phase 3 CPU: external static assets + ETag 304, /api/sources kèm quota, tối ưu UI batch/abort/throttle và getPbkdf2Iterations', async () => {
  const {
    handleStaticAssetRequest,
    APP_CSS_PATH,
    APP_JS_PATH,
    APP_CLIENT_JS,
    renderAppHtml,
  } = await import('../src/ui/page.js');
  const workerMod = await import('../src/index.js');
  const { getPbkdf2Iterations } = workerMod;

  // External assets 200, immutable, HEAD, ETag 304, null for unknown path
  const cssRes = handleStaticAssetRequest(new Request(`https://example.com${APP_CSS_PATH}`));
  assert.equal(cssRes.status, 200);
  assert.match(cssRes.headers.get('Cache-Control'), /immutable/);
  assert.match(cssRes.headers.get('Content-Type'), /text\/css/);
  const cssEtag = cssRes.headers.get('ETag');
  assert.ok(cssEtag);

  const css304 = handleStaticAssetRequest(new Request(`https://example.com${APP_CSS_PATH}`, {
    headers: { 'If-None-Match': `W/${cssEtag}` },
  }));
  assert.equal(css304.status, 304);

  const jsHead = handleStaticAssetRequest(new Request(`https://example.com${APP_JS_PATH}`, { method: 'HEAD' }));
  assert.equal(jsHead.status, 200);
  assert.match(jsHead.headers.get('Content-Type'), /javascript/);
  assert.equal(await jsHead.text(), '');

  assert.equal(handleStaticAssetRequest(new Request('https://example.com/assets/app.deadbeef.js')), null);

  // Worker fast-path returns 404 for unknown /assets/* without needing DB
  const worker404 = await workerMod.default.fetch(new Request('https://example.com/assets/missing.js'), {}, {});
  assert.equal(worker404.status, 404);

  // externalAssets: true produces slim HTML linking external CSS/JS; default stays inline
  const inlineHtml = renderAppHtml({ role: 'admin', cspNonce: 'n95' });
  const slimHtml = renderAppHtml({ role: 'admin', cspNonce: 'n95', externalAssets: true });
  assert.ok(slimHtml.includes(`<link rel="stylesheet" href="${APP_CSS_PATH}" />`));
  assert.ok(slimHtml.includes(`<script nonce="n95" src="${APP_JS_PATH}" defer></script>`));
  assert.ok(slimHtml.length < inlineHtml.length * 0.4, `slimHtml (${slimHtml.length}) phải nhỏ hơn nhiều so với inlineHtml (${inlineHtml.length})`);

  // Phase 3 UI optimizations present in APP_CLIENT_JS
  assert.ok(APP_CLIENT_JS.includes('includeAnalytics: false'));
  assert.ok(APP_CLIENT_JS.includes('dashboardAbortCtrl'));
  assert.ok(APP_CLIENT_JS.includes('logsAbortCtrl'));
  assert.ok(APP_CLIENT_JS.includes('RESEND_BATCH_SIZE = 8'));
  assert.ok(APP_CLIENT_JS.includes('resetIdleTimerThrottled'));
  assert.ok(APP_CLIENT_JS.includes('ensureSettingsSubtabLoaded'));
  assert.ok(APP_CLIENT_JS.includes('if (res.quota)'));

  // getPbkdf2Iterations clamps [10000, 100000] and defaults to 100000
  assert.equal(getPbkdf2Iterations({}), 100000);
  assert.equal(getPbkdf2Iterations({ PBKDF2_ITERATIONS: 'invalid' }), 100000);
  assert.equal(getPbkdf2Iterations({ PBKDF2_ITERATIONS: '5000' }), 10000);
  assert.equal(getPbkdf2Iterations({ PBKDF2_ITERATIONS: '25000' }), 25000);
  assert.equal(getPbkdf2Iterations({ PBKDF2_ITERATIONS: '500000' }), 100000);

  // GET /api/sources embeds quota for authenticated non-viewer
  const { signMagicToken } = await import('../src/telegram/auth.js');
  const testSecret = 'phase3-test-secret-key-123456';
  const nowSec = Math.floor(Date.now() / 1000);
  const adminToken = await signMagicToken({ role: 'admin', chat_id: 'admin', jti: 'jti-p3', exp: nowSec + 3600 }, testSecret);
  const fakeEnv = {
    AUTH_SECRET: testSecret,
    DB: {
      prepare(sql) {
        return {
          bind() { return this; },
          async first() {
            if (/FROM app_settings WHERE key = \?/i.test(sql)) return null;
            if (/FROM user_sessions/i.test(sql)) {
              return { jti: 'jti-p3', role: 'admin', chat_id: 'admin', auth_method: 'password', last_activity_at: nowSec, expires_at: nowSec + 3600, revoked: 0 };
            }
            if (/COUNT\(\*\)/i.test(sql)) return { cnt: 0 };
            return null;
          },
          async all() { return { results: [] }; },
          async run() { return { success: true }; },
        };
      },
      async batch(stmts) {
        return stmts.map(() => ({ results: [], success: true }));
      },
    },
  };
  const srcRes = await workerMod.default.fetch(
    new Request('https://example.com/api/sources', {
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    fakeEnv,
    { waitUntil() {} }
  );
  assert.equal(srcRes.status, 200);
  const srcJson = await srcRes.json();
  assert.ok(Array.isArray(srcJson.items));
  assert.ok(srcJson.quota && typeof srcJson.quota === 'object', 'GET /api/sources phải trả kèm quota');
});

test('96) Cấu hình Public URL trên web: normalizePublicUrl, POST /api/admin/public-url, Passkey qua HTTP tunnel & thông báo lỗi origin rõ ràng', async () => {
  const workerMod = await import('../src/index.js');
  const { normalizePublicUrl } = workerMod;
  const { signMagicToken } = await import('../src/telegram/auth.js');
  const { verifyRegistrationResponse, verifyAuthenticationResponse, base64UrlEncode } = await import('../src/auth/webauthn.js');
  const { renderAppHtml } = await import('../src/ui/page.js');

  // normalizePublicUrl edge cases
  assert.equal(normalizePublicUrl(''), '');
  assert.equal(normalizePublicUrl('https://cake.digicshare.net/'), 'https://cake.digicshare.net');
  assert.equal(normalizePublicUrl('https://cake.digicshare.net/some/path?x=1'), 'https://cake.digicshare.net');
  assert.equal(normalizePublicUrl('cake.digicshare.net'), 'https://cake.digicshare.net');
  assert.equal(normalizePublicUrl('http://localhost:8787/abc'), 'http://localhost:8787');
  assert.throws(() => normalizePublicUrl('javascript:alert(1)'));
  assert.throws(() => normalizePublicUrl('ftp://cake.digicshare.net'));
  assert.throws(() => normalizePublicUrl('https://user:pass@cake.digicshare.net'));
  assert.throws(() => normalizePublicUrl('https://bad host.com'));

  // Origin mismatch error shows both browser & server origins
  const b64u = (str) => base64UrlEncode(new TextEncoder().encode(str));
  await assert.rejects(
    () => verifyRegistrationResponse({
      response: {
        clientDataJSON: b64u(JSON.stringify({ type: 'webauthn.create', challenge: 'c1', origin: 'https://cake.digicshare.net' })),
        attestationObject: b64u('x'),
      },
      expectedChallenge: 'c1',
      expectedOrigin: 'http://cake.digicshare.net',
      expectedRpId: 'cake.digicshare.net',
    }),
    /trình duyệt: https:\/\/cake\.digicshare\.net, máy chủ: http:\/\/cake\.digicshare\.net/
  );
  await assert.rejects(
    () => verifyAuthenticationResponse({
      response: {
        clientDataJSON: b64u(JSON.stringify({ type: 'webauthn.get', challenge: 'c2', origin: 'https://cake.digicshare.net' })),
        authenticatorData: b64u('x'),
        signature: b64u('y'),
      },
      expectedChallenge: 'c2',
      expectedOrigin: 'http://cake.digicshare.net',
      expectedRpId: 'cake.digicshare.net',
      storedCredential: { public_key_jwk: '{}', algorithm: -7, sign_count: 0 },
    }),
    /trình duyệt: https:\/\/cake\.digicshare\.net, máy chủ: http:\/\/cake\.digicshare\.net/
  );

  // Stateful fake DB for /api/admin/public-url and Passkey behind HTTP tunnel
  const settingsMap = new Map();
  const challenges = new Map();
  const passkeys = [];
  const testSecret = 'test-public-url-secret-123456';
  const nowSec = Math.floor(Date.now() / 1000);
  const adminToken = await signMagicToken({ role: 'admin', chat_id: 'admin', jti: 'jti-pub-admin', exp: nowSec + 3600 }, testSecret);
  const userToken = await signMagicToken({ role: 'chat', chat_id: '999', jti: 'jti-pub-user', exp: nowSec + 3600 }, testSecret);

  const fakeEnv = {
    AUTH_SECRET: testSecret,
    PUBLIC_URL: 'https://env.example.com',
    DB: {
      prepare(sql) {
        let args = [];
        return {
          bind(...a) { args = a; return this; },
          async first() {
            if (/FROM app_settings WHERE key = \?/i.test(sql)) {
              const k = String(args[0]);
              return settingsMap.has(k) ? { value: settingsMap.get(k) } : null;
            }
            if (/FROM user_sessions/i.test(sql)) {
              const jti = String(args[0]);
              if (jti === 'jti-pub-admin') {
                return { jti, role: 'admin', chat_id: 'admin', auth_method: 'password', last_activity_at: nowSec, expires_at: nowSec + 3600, revoked: 0 };
              }
              if (jti === 'jti-pub-user') {
                return { jti, role: 'chat', chat_id: '999', auth_method: 'magic_link', last_activity_at: nowSec, expires_at: nowSec + 3600, revoked: 0 };
              }
              return null;
            }
            if (/DELETE FROM webauthn_challenges/i.test(sql)) {
              const ch = String(args[0]);
              if (challenges.has(ch)) { challenges.delete(ch); return { challenge: ch }; }
              return null;
            }
            if (/FROM admin_passkeys WHERE id = \?/i.test(sql)) {
              return passkeys.find((p) => p.id === String(args[0])) || null;
            }
            if (/COUNT\(\*\)/i.test(sql)) return { cnt: 0 };
            return null;
          },
          async all() {
            if (/FROM admin_passkeys/i.test(sql)) return { results: [...passkeys] };
            return { results: [] };
          },
          async run() {
            if (/INSERT.*INTO app_settings/i.test(sql)) {
              settingsMap.set(String(args[0]), String(args[1]));
            } else if (/DELETE FROM app_settings WHERE key = \?/i.test(sql)) {
              settingsMap.delete(String(args[0]));
            } else if (/INSERT INTO webauthn_challenges/i.test(sql)) {
              challenges.set(String(args[0]), String(args[1]));
            } else if (/INSERT INTO admin_passkeys/i.test(sql)) {
              passkeys.push({ id: String(args[0]), name: String(args[1]), rp_id: String(args[2]), public_key_jwk: String(args[3]), algorithm: Number(args[4]), sign_count: Number(args[5]) });
            }
            return { success: true };
          },
        };
      },
      async batch(stmts) {
        return stmts.map(() => ({ results: [], success: true }));
      },
    },
  };

  // Non-admin rejected with 403
  const forbiddenRes = await workerMod.default.fetch(
    new Request('http://cake.digicshare.net/api/admin/public-url', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ public_url: 'https://cake.digicshare.net' }),
    }),
    fakeEnv,
    { waitUntil() {} }
  );
  assert.equal(forbiddenRes.status, 403);

  // Admin saves valid Public URL (overrides env.PUBLIC_URL)
  const saveRes = await workerMod.default.fetch(
    new Request('http://cake.digicshare.net/api/admin/public-url', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ public_url: 'https://cake.digicshare.net/' }),
    }),
    fakeEnv,
    { waitUntil() {} }
  );
  assert.equal(saveRes.status, 200);
  const saveJson = await saveRes.json();
  assert.equal(saveJson.public_url, 'https://cake.digicshare.net');
  assert.equal(saveJson.env_public_url, 'https://env.example.com');
  assert.equal(saveJson.effective_public_url, 'https://cake.digicshare.net');

  // Admin invalid Public URL returns 400
  const badRes = await workerMod.default.fetch(
    new Request('http://cake.digicshare.net/api/admin/public-url', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ public_url: 'javascript:alert(1)' }),
    }),
    fakeEnv,
    { waitUntil() {} }
  );
  assert.equal(badRes.status, 400);

  // Passkey register options behind HTTP tunnel uses configured rpId
  const regOptRes = await workerMod.default.fetch(
    new Request('http://127.0.0.1:8787/api/admin/passkeys/register/options', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    fakeEnv,
    { waitUntil() {} }
  );
  assert.equal(regOptRes.status, 200);
  const regOptJson = await regOptRes.json();
  assert.equal(regOptJson.rp.id, 'cake.digicshare.net');

  // Real ES256 keypair authentication succeeds over HTTP tunnel request when DB public_url is HTTPS
  const keyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pubJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  passkeys.push({
    id: 'cred-http-tunnel-1',
    name: 'Test Android',
    rp_id: 'cake.digicshare.net',
    public_key_jwk: JSON.stringify(pubJwk),
    algorithm: -7,
    sign_count: 1,
    transports: JSON.stringify(['internal', 'hybrid']),
  });

  const loginOptRes = await workerMod.default.fetch(
    new Request('http://127.0.0.1:8787/api/auth/passkey/login/options', {
      method: 'POST',
      headers: { 'x-forwarded-for': '203.0.113.9' },
    }),
    fakeEnv,
    { waitUntil() {} }
  );
  assert.equal(loginOptRes.status, 200);
  const loginOptJson = await loginOptRes.json();
  assert.equal(loginOptJson.rpId, 'cake.digicshare.net');
  assert.equal(loginOptJson.allowCredentials[0].id, 'cred-http-tunnel-1');
  assert.equal('transports' in loginOptJson.allowCredentials[0], false, 'allowCredentials không nên gửi transports để tránh lọc mất Bitwarden trên Android');

  const clientDataBytes = new TextEncoder().encode(JSON.stringify({
    type: 'webauthn.get',
    challenge: loginOptJson.challenge,
    origin: 'https://cake.digicshare.net',
  }));
  const rpHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('cake.digicshare.net')));
  const authData = new Uint8Array(37);
  authData.set(rpHash, 0);
  authData[32] = 0x05; // UP + UV
  authData[36] = 2;
  const clientDataHash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataBytes));
  const signedData = new Uint8Array(authData.length + clientDataHash.length);
  signedData.set(authData, 0);
  signedData.set(clientDataHash, authData.length);
  const rawSig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keyPair.privateKey, signedData));
  const r = rawSig.slice(0, 32);
  const s = rawSig.slice(32, 64);
  const derInt = (arr) => {
    let i = 0;
    while (i < arr.length - 1 && arr[i] === 0) i++;
    const slice = arr.slice(i);
    const pad = (slice[0] & 0x80) ? new Uint8Array([0, ...slice]) : slice;
    return new Uint8Array([0x02, pad.length, ...pad]);
  };
  const rDer = derInt(r);
  const sDer = derInt(s);
  const derSig = new Uint8Array([0x30, rDer.length + sDer.length, ...rDer, ...sDer]);

  const loginVerifyRes = await workerMod.default.fetch(
    new Request('http://127.0.0.1:8787/api/auth/passkey/login/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'cred-http-tunnel-1',
        challenge: loginOptJson.challenge,
        response: {
          clientDataJSON: base64UrlEncode(clientDataBytes),
          authenticatorData: base64UrlEncode(authData),
          signature: base64UrlEncode(derSig),
        },
      }),
    }),
    fakeEnv,
    { waitUntil() {} }
  );
  assert.equal(loginVerifyRes.status, 200);
  const loginVerifyJson = await loginVerifyRes.json();
  assert.equal(loginVerifyJson.ok, true);
  assert.ok(loginVerifyJson.token);

  // UI checks
  const html = renderAppHtml({ role: 'admin', cspNonce: 'n96' });
  assert.ok(html.includes('id="public-url-form"'));
  assert.ok(html.includes('id="setting-public-url"'));
  assert.ok(html.includes('id="btn-fill-current-public-url"'));
  assert.ok(html.includes('id="btn-clear-public-url"'));
  assert.ok(html.includes('id="public-url-effective-hint"'));
});

test('97) Bộ chọn nhiều người nhận Telegram (checkbox + tìm kiếm + chips) cho Gửi tin Bot & Thông báo sao kê', async () => {
  const { renderAppHtml } = await import('../src/ui/page.js');
  const html = renderAppHtml({ role: 'admin', cspNonce: 'n97' });

  for (const prefix of ['tele-send', 'share-announce']) {
    assert.ok(html.includes(`id="${prefix}-recipient-search"`), `Thiếu ô tìm kiếm ${prefix}`);
    assert.ok(html.includes(`id="${prefix}-recipient-select-all"`), `Thiếu nút Chọn tất cả ${prefix}`);
    assert.ok(html.includes(`id="${prefix}-recipient-clear"`), `Thiếu nút Bỏ chọn ${prefix}`);
    assert.ok(html.includes(`id="${prefix}-recipient-count"`), `Thiếu badge đếm ${prefix}`);
    assert.ok(html.includes(`id="${prefix}-recipient-list"`), `Thiếu danh sách checkbox ${prefix}`);
    assert.ok(html.includes(`id="${prefix}-recipient-chips"`), `Thiếu thanh chip ${prefix}`);
    assert.ok(html.includes(`id="${prefix}-chat-ids"`), `Thiếu ô nhập ID thủ công ${prefix}`);
  }
  assert.equal(html.includes('id="btn-tele-send-add-recipient"'), false, 'Không còn nút + Thêm cũ ở tele-send');
  assert.equal(html.includes('id="btn-share-announce-add-target"'), false, 'Không còn nút + Thêm cũ ở share-announce');
  assert.ok(html.includes('data-change-action="tg-pick-toggle"'));
  assert.ok(html.includes('data-action="tg-pick-remove"'));
  assert.ok(html.includes("bindTelegramRecipientPicker('tele-send')"));
  assert.ok(html.includes("bindTelegramRecipientPicker('share-announce')"));
});




