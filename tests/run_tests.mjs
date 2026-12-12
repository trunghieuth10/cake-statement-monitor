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
import { generateCsvString, escapeCsvCell } from '../src/api/analytics.js';
import { renderBarChartPng } from '../src/cake/chart-png.js';
import { shouldNotifyTx, isSourceDueForScan, groupSourcesByEncodedId } from '../src/cron/scanner.js';
import { normalizeMenuConfig, DEFAULT_QUICK_MENU, getTelegramBotToken } from '../src/telegram/bot.js';

test('1. extractEncodedId validate URL statement.cake.vn & chống SSRF', () => {
  const id = 'Mx8jEHJAKgl7aPbMZeluwcvo7Rv0CAwOnn1fGXAVx_5eFzy7ehomrUXOFBQ';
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
        {"encoded_id":"Mx8jEHJAKgl7aPbMZeluwcvo7Rv0CAwOnn1fGXAVx_5eFzy7ehomrUXOFBQ","data":{"transactions":[{"title":"Chuyển tiền","description":"Tới LE THI THU HOA","amount":-52000,"time":"10/12/2026, 17:47","is_refund":false,"detail":"Chuyen khoan tu Cake"}],"group_info":{"owner_name":"NGUYỄN TRUNG HIẾU","group_name":"Hieu chi","balance":11342491},"next_page":"abc"}}
      </script>
    </body></html>
  `;
  const parsed = parseInitialStatementHtml(mockHtml);
  assert.equal(parsed.groupInfo.group_name, 'Hieu chi');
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
    description: 'Tới LE THI THU HOA',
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
      source_name: 'Hieu chi',
      tx_type: 'expense',
      amount: -52000,
      description: 'Tới LÊ THỊ THU HOA',
      detail: 'Tiền trà sữa, "Phúc Long"',
    },
  ]);

  assert.equal(csv.startsWith('\uFEFF'), true);
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /"10\/12\/2026, 17:47",Hieu chi,Chi,-52000,Tới LÊ THỊ THU HOA,"Tiền trà sữa, ""Phúc Long"""/);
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
