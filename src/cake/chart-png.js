// src/cake/chart-png.js
// Pure-JS PNG Bar Chart Renderer (zero dependencies, chạy trực tiếp trên Cloudflare Workers)

const BG_COLOR = [248, 250, 252];
const CARD_COLOR = [255, 255, 255];
const BORDER_COLOR = [226, 232, 240];
const GRID_COLOR = [226, 232, 240];
const INK_PRIMARY = [15, 23, 42];
const INK_MUTED = [100, 116, 139];
const INCOME_COLOR = [16, 185, 129];
const EXPENSE_COLOR = [244, 63, 94];

const FONT_5X7 = {
  ' ': [0, 0, 0, 0, 0, 0, 0],
  '-': [0, 0, 0, 31, 0, 0, 0],
  '+': [0, 4, 4, 31, 4, 4, 0],
  '/': [1, 2, 2, 4, 8, 8, 16],
  ':': [0, 4, 4, 0, 4, 4, 0],
  '.': [0, 0, 0, 0, 0, 0, 4],
  '#': [10, 10, 31, 10, 31, 10, 10],
  '0': [14, 17, 19, 21, 25, 17, 14],
  '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 6, 8, 16, 31],
  '3': [31, 2, 4, 6, 1, 17, 14],
  '4': [2, 6, 10, 18, 31, 2, 2],
  '5': [31, 16, 30, 1, 1, 17, 14],
  '6': [6, 8, 16, 30, 17, 17, 14],
  '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 2, 12],
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14],
  D: [28, 18, 17, 17, 17, 18, 28],
  E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 17, 25, 21, 19, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  J: [7, 2, 2, 2, 18, 18, 12],
  P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 27, 17],
  X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4],
  Z: [31, 1, 2, 4, 8, 16, 31],
  k: [16, 16, 18, 20, 24, 20, 18],
  m: [0, 0, 26, 21, 21, 21, 17],
};

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ bytes[i]) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes) {
  const MOD = 65521;
  const NMAX = 5552;
  let a = 1;
  let b = 0;
  let i = 0;
  const len = bytes.length;
  while (i < len) {
    const end = Math.min(len, i + NMAX);
    while (i < end) {
      a += bytes[i++];
      b += a;
    }
    a %= MOD;
    b %= MOD;
  }
  return ((b << 16) | a) >>> 0;
}

function makeChunk(type, data) {
  const len = data.length;
  const buf = new Uint8Array(12 + len);
  const view = new DataView(buf.buffer);
  view.setUint32(0, len, false);
  for (let i = 0; i < 4; i++) buf[4 + i] = type.charCodeAt(i);
  buf.set(data, 8);
  const crc = crc32(buf.subarray(4, 8 + len));
  view.setUint32(8 + len, crc, false);
  return buf;
}

/**
 * Nén PNG không mất dữ liệu bằng zlib stored blocks (tương thích mọi runtime JS)
 */
export function encodeRgbPng(width, height, rgb) {
  const stride = width * 3 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type 0
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), rowStart + 1);
  }

  // Wrap raw scanlines in uncompressed zlib stream (RFC 1950 + RFC 1951 stored blocks)
  const MAX_BLOCK = 65535;
  const numBlocks = Math.ceil(raw.length / MAX_BLOCK) || 1;
  const zlibData = new Uint8Array(2 + raw.length + numBlocks * 5 + 4);
  let pos = 0;
  zlibData[pos++] = 0x78;
  zlibData[pos++] = 0x01;

  for (let offset = 0; offset < raw.length || offset === 0; offset += MAX_BLOCK) {
    const len = Math.min(MAX_BLOCK, raw.length - offset);
    const isLast = offset + len >= raw.length ? 1 : 0;
    zlibData[pos++] = isLast;
    zlibData[pos++] = len & 0xff;
    zlibData[pos++] = (len >> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    zlibData[pos++] = nlen & 0xff;
    zlibData[pos++] = (nlen >> 8) & 0xff;
    if (len > 0) {
      zlibData.set(raw.subarray(offset, offset + len), pos);
      pos += len;
    }
    if (raw.length === 0) break;
  }

  const adler = adler32(raw);
  new DataView(zlibData.buffer).setUint32(pos, adler, false);

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrChunk = makeChunk('IHDR', ihdr);
  const idatChunk = makeChunk('IDAT', zlibData);
  const iendChunk = makeChunk('IEND', new Uint8Array(0));

  const out = new Uint8Array(sig.length + ihdrChunk.length + idatChunk.length + iendChunk.length);
  let p = 0;
  for (const part of [sig, ihdrChunk, idatChunk, iendChunk]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

function fillRect(rgb, width, height, x0, y0, w, h, color) {
  const xStart = Math.max(0, Math.floor(x0));
  const yStart = Math.max(0, Math.floor(y0));
  const xEnd = Math.min(width, Math.floor(x0 + w));
  const yEnd = Math.min(height, Math.floor(y0 + h));
  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      const idx = (y * width + x) * 3;
      rgb[idx] = color[0];
      rgb[idx + 1] = color[1];
      rgb[idx + 2] = color[2];
    }
  }
}

function drawText(rgb, width, height, text, x, y, color, scale = 2) {
  let cursorX = Math.floor(x);
  for (const ch of String(text || '')) {
    const glyph = FONT_5X7[ch] || FONT_5X7[ch.toUpperCase()] || FONT_5X7[' '];
    for (let row = 0; row < 7; row++) {
      const bits = glyph[row];
      for (let col = 0; col < 5; col++) {
        if ((bits >> (4 - col)) & 1) {
          fillRect(rgb, width, height, cursorX + col * scale, y + row * scale, scale, scale, color);
        }
      }
    }
    cursorX += 6 * scale;
  }
}

function formatCompactMoney(val) {
  const n = Math.abs(Number(val || 0));
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(Math.round(n));
}

/**
 * Gom nhóm chuỗi ngày theo kỳ báo cáo:
 * - week / month: giữ từng ngày (nhãn DD/MM)
 * - year: gom theo tháng trong năm (nhãn T01..T12)
 * - all: gom theo tháng/năm (nhãn MM/YY)
 * @param {Array<{ date: string, income: number, expense: number }>} dailySeries
 * @param {string} [period='month']
 */
export function aggregateSeriesForPeriod(dailySeries = [], period = 'month') {
  const rows = Array.isArray(dailySeries) ? dailySeries : [];
  if (period === 'year' || period === 'all') {
    const byMonth = new Map();
    for (const d of rows) {
      const ym = String(d.date || '').slice(0, 7); // YYYY-MM
      if (!ym || ym.length < 7) continue;
      if (!byMonth.has(ym)) {
        const [yy, mm] = ym.split('-');
        const label = period === 'year' ? `T${mm}` : `${mm}/${yy.slice(-2)}`;
        byMonth.set(ym, { date: ym, label, income: 0, expense: 0 });
      }
      const bucket = byMonth.get(ym);
      bucket.income += Number(d.income || 0);
      bucket.expense += Number(d.expense || 0);
    }
    return [...byMonth.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([, v]) => v);
  }
  return rows.map((d) => {
    const parts = String(d.date || '').split('-');
    const label = parts.length === 3 ? `${parts[2]}/${parts[1]}` : String(d.date || '').slice(5).replace('-', '/');
    return {
      date: d.date,
      label,
      income: Number(d.income || 0),
      expense: Number(d.expense || 0),
    };
  });
}

function formatChartXLabel(d) {
  if (d?.label) return String(d.label);
  const raw = String(d?.date || '');
  const parts = raw.split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}`; // DD/MM
  if (parts.length === 2) return `${parts[1]}/${parts[0].slice(-2)}`; // MM/YY
  return raw.slice(0, 6);
}

/**
 * Vẽ biểu đồ cột Thu vs Chi theo ngày hoặc tháng dưới dạng PNG Uint8Array
 * @param {Array<{ date: string, label?: string, income: number, expense: number }>} dailySeries
 * @param {string} [title='CAKE THU CHI']
 * @returns {Uint8Array}
 */
export function renderBarChartPng(dailySeries = [], title = 'CAKE THU CHI') {
  const width = 760;
  const height = 400;
  const rgb = new Uint8Array(width * height * 3);

  fillRect(rgb, width, height, 0, 0, width, height, BG_COLOR);
  fillRect(rgb, width, height, 16, 16, width - 32, height - 32, CARD_COLOR);
  fillRect(rgb, width, height, 16, 16, width - 32, 2, BORDER_COLOR);
  fillRect(rgb, width, height, 16, height - 18, width - 32, 2, BORDER_COLOR);

  drawText(rgb, width, height, title.slice(0, 32), 36, 34, INK_PRIMARY, 2);

  // Legend
  fillRect(rgb, width, height, 520, 36, 14, 14, INCOME_COLOR);
  drawText(rgb, width, height, 'THU', 542, 36, INK_PRIMARY, 2);
  fillRect(rgb, width, height, 610, 36, 14, 14, EXPENSE_COLOR);
  drawText(rgb, width, height, 'CHI', 632, 36, INK_PRIMARY, 2);

  const items = dailySeries.slice(-31);
  const plotX = 92;
  const plotY = 84;
  const plotW = 632;
  const plotH = 248;

  const safePos = (v) => {
    const n = Number(v || 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const maxVal = Math.max(
    1000,
    ...items.map((d) => Math.max(safePos(d.income), safePos(d.expense)))
  );

  // Horizontal grid lines + Y labels
  for (let i = 0; i <= 4; i++) {
    const gy = plotY + Math.round((plotH * i) / 4);
    fillRect(rgb, width, height, plotX, gy, plotW, 1, GRID_COLOR);
    const labelVal = Math.round((maxVal * (4 - i)) / 4);
    drawText(rgb, width, height, formatCompactMoney(labelVal), 28, gy - 5, INK_MUTED, 1.5);
  }

  if (items.length === 0) {
    drawText(rgb, width, height, 'CHUA CO DU LIEU', 270, 200, INK_MUTED, 2);
    return encodeRgbPng(width, height, rgb);
  }

  const slotW = plotW / items.length;
  const barW = Math.max(4, Math.min(26, Math.floor(slotW * 0.36)));
  const gap = slotW >= 32 ? 4 : 2;
  const labelStep = Math.max(1, Math.ceil(items.length / 10));

  items.forEach((d, idx) => {
    const centerX = plotX + idx * slotW + slotW / 2;
    const incH = Math.round((safePos(d.income) / maxVal) * plotH);
    const expH = Math.round((safePos(d.expense) / maxVal) * plotH);

    if (incH > 0) {
      fillRect(rgb, width, height, centerX - barW - gap / 2, plotY + plotH - incH, barW, incH, INCOME_COLOR);
    }
    if (expH > 0) {
      fillRect(rgb, width, height, centerX + gap / 2, plotY + plotH - expH, barW, expH, EXPENSE_COLOR);
    }

    const isLast = idx === items.length - 1;
    const nearLast = items.length - 1 - idx < labelStep && !isLast;
    if ((idx % labelStep === 0 && !nearLast) || isLast) {
      const shortLabel = formatChartXLabel(d);
      const labelWidth = shortLabel.length * 9;
      drawText(rgb, width, height, shortLabel, Math.round(centerX - labelWidth / 2), plotY + plotH + 14, INK_MUTED, 1.5);
    }
  });

  return encodeRgbPng(width, height, rgb);
}
