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

const IDX_BG = 0;
const IDX_CARD = 1;
const IDX_BORDER = 2;
const IDX_GRID = 3;
const IDX_INK_PRIMARY = 4;
const IDX_INK_MUTED = 5;
const IDX_INCOME = 6;
const IDX_EXPENSE = 7;

const PALETTE = [
  BG_COLOR,
  CARD_COLOR,
  BORDER_COLOR,
  GRID_COLOR,
  INK_PRIMARY,
  INK_MUTED,
  INCOME_COLOR,
  EXPENSE_COLOR,
];
const PLTE_DATA = new Uint8Array(PALETTE.length * 3);
for (let i = 0; i < PALETTE.length; i++) {
  PLTE_DATA[i * 3] = PALETTE[i][0];
  PLTE_DATA[i * 3 + 1] = PALETTE[i][1];
  PLTE_DATA[i * 3 + 2] = PALETTE[i][2];
}
const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const IEND_CHUNK = new Uint8Array([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);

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

const PLTE_CHUNK = makeChunk('PLTE', PLTE_DATA);

function wrapZlibStored(raw) {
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
  return zlibData;
}

function assemblePng(chunks) {
  let total = PNG_SIGNATURE.length + IEND_CHUNK.length;
  for (const ch of chunks) total += ch.length;
  const out = new Uint8Array(total);
  out.set(PNG_SIGNATURE, 0);
  let p = PNG_SIGNATURE.length;
  for (const ch of chunks) {
    out.set(ch, p);
    p += ch.length;
  }
  out.set(IEND_CHUNK, p);
  return out;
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

  const zlibData = wrapZlibStored(raw);
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB

  return assemblePng([makeChunk('IHDR', ihdr), makeChunk('IDAT', zlibData)]);
}

function pack4BitScanlines(width, height, indices) {
  const rowBytes = Math.ceil(width / 2);
  const stride = rowBytes + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const dst = y * stride;
    const src = y * width;
    raw[dst] = 0; // filter type 0
    let dx = dst + 1;
    let sx = src;
    const pairEnd = src + (width & ~1);
    while (sx < pairEnd) {
      raw[dx++] = ((indices[sx] & 0x0f) << 4) | (indices[sx + 1] & 0x0f);
      sx += 2;
    }
    if (width & 1) {
      raw[dx] = (indices[sx] & 0x0f) << 4;
    }
  }
  return raw;
}

function buildIndexedIhdrChunk(width, height) {
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 4; // 4-bit depth (up to 16 palette colors)
  ihdr[9] = 3; // Indexed-color (PLTE)
  return makeChunk('IHDR', ihdr);
}

function fillRectIndexed(canvas, width, height, x0, y0, w, h, colorIdx) {
  const xStart = Math.max(0, Math.floor(x0));
  const yStart = Math.max(0, Math.floor(y0));
  const xEnd = Math.min(width, Math.floor(x0 + w));
  const yEnd = Math.min(height, Math.floor(y0 + h));
  if (xEnd <= xStart || yEnd <= yStart) return;
  for (let y = yStart; y < yEnd; y++) {
    const rowStart = y * width;
    canvas.fill(colorIdx, rowStart + xStart, rowStart + xEnd);
  }
}

function drawTextIndexed(canvas, width, height, text, x, y, colorIdx, scale = 2) {
  let cursorX = Math.floor(x);
  for (const ch of String(text || '')) {
    const glyph = FONT_5X7[ch] || FONT_5X7[ch.toUpperCase()] || FONT_5X7[' '];
    for (let row = 0; row < 7; row++) {
      const bits = glyph[row];
      for (let col = 0; col < 5; col++) {
        if ((bits >> (4 - col)) & 1) {
          fillRectIndexed(canvas, width, height, cursorX + col * scale, y + row * scale, scale, scale, colorIdx);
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

function renderChartCanvas(dailySeries = [], title = 'CAKE THU CHI') {
  const width = 760;
  const height = 400;
  const canvas = new Uint8Array(width * height); // pre-filled with IDX_BG (0)

  fillRectIndexed(canvas, width, height, 16, 16, width - 32, height - 32, IDX_CARD);
  fillRectIndexed(canvas, width, height, 16, 16, width - 32, 2, IDX_BORDER);
  fillRectIndexed(canvas, width, height, 16, height - 18, width - 32, 2, IDX_BORDER);

  drawTextIndexed(canvas, width, height, String(title || '').slice(0, 32), 36, 34, IDX_INK_PRIMARY, 2);

  // Legend
  fillRectIndexed(canvas, width, height, 520, 36, 14, 14, IDX_INCOME);
  drawTextIndexed(canvas, width, height, 'THU', 542, 36, IDX_INK_PRIMARY, 2);
  fillRectIndexed(canvas, width, height, 610, 36, 14, 14, IDX_EXPENSE);
  drawTextIndexed(canvas, width, height, 'CHI', 632, 36, IDX_INK_PRIMARY, 2);

  const items = Array.isArray(dailySeries) ? dailySeries.slice(-31) : [];
  const plotX = 92;
  const plotY = 84;
  const plotW = 632;
  const plotH = 248;

  const safePos = (v) => {
    const n = Number(v || 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  let maxVal = 1000;
  for (let i = 0; i < items.length; i++) {
    const inc = safePos(items[i].income);
    const exp = safePos(items[i].expense);
    if (inc > maxVal) maxVal = inc;
    if (exp > maxVal) maxVal = exp;
  }

  // Horizontal grid lines + Y labels
  for (let i = 0; i <= 4; i++) {
    const gy = plotY + Math.round((plotH * i) / 4);
    fillRectIndexed(canvas, width, height, plotX, gy, plotW, 1, IDX_GRID);
    const labelVal = Math.round((maxVal * (4 - i)) / 4);
    drawTextIndexed(canvas, width, height, formatCompactMoney(labelVal), 28, gy - 5, IDX_INK_MUTED, 1.5);
  }

  if (items.length === 0) {
    drawTextIndexed(canvas, width, height, 'CHUA CO DU LIEU', 270, 200, IDX_INK_MUTED, 2);
    return { width, height, canvas };
  }

  const slotW = plotW / items.length;
  const barW = Math.max(4, Math.min(26, Math.floor(slotW * 0.36)));
  const gap = slotW >= 32 ? 4 : 2;
  const labelStep = Math.max(1, Math.ceil(items.length / 10));

  for (let idx = 0; idx < items.length; idx++) {
    const d = items[idx];
    const centerX = plotX + idx * slotW + slotW / 2;
    const incH = Math.round((safePos(d.income) / maxVal) * plotH);
    const expH = Math.round((safePos(d.expense) / maxVal) * plotH);

    if (incH > 0) {
      fillRectIndexed(canvas, width, height, centerX - barW - gap / 2, plotY + plotH - incH, barW, incH, IDX_INCOME);
    }
    if (expH > 0) {
      fillRectIndexed(canvas, width, height, centerX + gap / 2, plotY + plotH - expH, barW, expH, IDX_EXPENSE);
    }

    const isLast = idx === items.length - 1;
    const nearLast = items.length - 1 - idx < labelStep && !isLast;
    if ((idx % labelStep === 0 && !nearLast) || isLast) {
      const shortLabel = formatChartXLabel(d);
      const labelWidth = shortLabel.length * 9;
      drawTextIndexed(canvas, width, height, shortLabel, Math.round(centerX - labelWidth / 2), plotY + plotH + 14, IDX_INK_MUTED, 1.5);
    }
  }

  return { width, height, canvas };
}

/**
 * Vẽ biểu đồ cột Thu vs Chi theo ngày hoặc tháng dưới dạng PNG 4-bit Indexed Uint8Array (đồng bộ)
 * @param {Array<{ date: string, label?: string, income: number, expense: number }>} dailySeries
 * @param {string} [title='CAKE THU CHI']
 * @returns {Uint8Array}
 */
export function renderBarChartPng(dailySeries = [], title = 'CAKE THU CHI') {
  const { width, height, canvas } = renderChartCanvas(dailySeries, title);
  const raw = pack4BitScanlines(width, height, canvas);
  const zlibData = wrapZlibStored(raw);
  return assemblePng([buildIndexedIhdrChunk(width, height), PLTE_CHUNK, makeChunk('IDAT', zlibData)]);
}

async function compressDeflate(rawBytes) {
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  const writePromise = writer.write(rawBytes).then(() => writer.close());
  const reader = cs.readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writePromise;
  const out = new Uint8Array(total);
  let off = 0;
  for (const ch of chunks) {
    out.set(ch, off);
    off += ch.byteLength;
  }
  return out;
}

/**
 * Phiên bản nén deflate bất đồng bộ bằng CompressionStream native (~3–6 KB, ít CPU hơn trên Workers)
 */
export async function renderBarChartPngFast(dailySeries = [], title = 'CAKE THU CHI') {
  if (typeof CompressionStream === 'undefined') {
    return renderBarChartPng(dailySeries, title);
  }
  try {
    const { width, height, canvas } = renderChartCanvas(dailySeries, title);
    const raw = pack4BitScanlines(width, height, canvas);
    const compressed = await compressDeflate(raw);
    return assemblePng([buildIndexedIhdrChunk(width, height), PLTE_CHUNK, makeChunk('IDAT', compressed)]);
  } catch {
    return renderBarChartPng(dailySeries, title);
  }
}
