'use strict';

// Рисует build/icon.ico в палитре калькулятора:
// тёмная скруглённая плитка, короткая зелёная колонка (оборот)
// и высокая янтарная (маржа). Без внешних зависимостей.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const BG_TOP = [0x17, 0x22, 0x2e];
const BG_BOT = [0x0b, 0x11, 0x18];
const GLOW = [0x1d, 0x2e, 0x40];
const FLOOR = [0x2a, 0x3c, 0x4e];
const GREEN = [0x34, 0xd3, 0x99];
const AMBER = [0xf5, 0xa5, 0x24];

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// signed distance до скруглённого прямоугольника
function sdRoundRect(x, y, cx, cy, hw, hh, r) {
  const qx = Math.abs(x - cx) - hw + r;
  const qy = Math.abs(y - cy) - hh + r;
  const ax = Math.max(qx, 0);
  const ay = Math.max(qy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r;
}

const BASE_Y = 0.775;

function renderRGBA(size) {
  const S = 4; // суперсэмплинг
  const N = size * S;
  const acc = new Float64Array(size * size * 3);
  const accA = new Float64Array(size * size);

  for (let sy = 0; sy < N; sy++) {
    for (let sx = 0; sx < N; sx++) {
      const x = (sx + 0.5) / N;
      const y = (sy + 0.5) / N;

      let r = 0, g = 0, b = 0, a = 0;

      if (sdRoundRect(x, y, 0.5, 0.5, 0.47, 0.47, 0.215) <= 0) {
        a = 1;
        const t = clamp01((y - 0.05) / 0.9);
        r = BG_TOP[0] + (BG_BOT[0] - BG_TOP[0]) * t;
        g = BG_TOP[1] + (BG_BOT[1] - BG_TOP[1]) * t;
        b = BG_TOP[2] + (BG_BOT[2] - BG_TOP[2]) * t;

        const glow = Math.exp(-(((x - 0.3) ** 2 + (y - 0.18) ** 2) / 0.1)) * 0.55;
        r += (GLOW[0] - r) * glow;
        g += (GLOW[1] - g) * glow;
        b += (GLOW[2] - b) * glow;

        // «пол» под колонками
        if (sdRoundRect(x, y, 0.5, BASE_Y + 0.017, 0.315, 0.014, 0.014) <= 0) {
          r = FLOOR[0]; g = FLOOR[1]; b = FLOOR[2];
        }
        // короткая колонка оборота
        if (sdRoundRect(x, y, 0.305, BASE_Y - 0.12, 0.11, 0.12, 0.032) <= 0) {
          r = GREEN[0]; g = GREEN[1]; b = GREEN[2];
        }
        // высокая колонка маржи
        if (sdRoundRect(x, y, 0.672, BASE_Y - 0.255, 0.143, 0.255, 0.042) <= 0) {
          r = AMBER[0]; g = AMBER[1]; b = AMBER[2];
        }
      }

      const di = (sy >> 2) * size + (sx >> 2);
      acc[di * 3] += r * a;
      acc[di * 3 + 1] += g * a;
      acc[di * 3 + 2] += b * a;
      accA[di] += a;
    }
  }

  const out = Buffer.alloc(size * size * 4);
  const per = S * S;
  for (let i = 0; i < size * size; i++) {
    const a = accA[i];
    out[i * 4 + 3] = Math.round((a / per) * 255);
    if (a > 0) {
      out[i * 4] = Math.round(acc[i * 3] / a);
      out[i * 4 + 1] = Math.round(acc[i * 3 + 1] / a);
      out[i * 4 + 2] = Math.round(acc[i * 3 + 2] / a);
    }
  }
  return out;
}

// --- PNG ---

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePNG(size, rgba) {
  const stride = size * 4;
  const raw = Buffer.alloc(size * (stride + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

// --- BMP (DIB) кадр для ICO: 32 бита + пустая AND-маска ---

function encodeDIB(size, rgba) {
  const stride = size * 4;
  const xor = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    const src = size - 1 - y;
    for (let x = 0; x < size; x++) {
      const s = (src * size + x) * 4;
      const d = y * stride + x * 4;
      xor[d] = rgba[s + 2];
      xor[d + 1] = rgba[s + 1];
      xor[d + 2] = rgba[s];
      xor[d + 3] = rgba[s + 3];
    }
  }
  const maskStride = Math.ceil(size / 32) * 4;
  const and = Buffer.alloc(maskStride * size);
  const hdr = Buffer.alloc(40);
  hdr.writeUInt32LE(40, 0);
  hdr.writeInt32LE(size, 4);
  hdr.writeInt32LE(size * 2, 8);
  hdr.writeUInt16LE(1, 12);
  hdr.writeUInt16LE(32, 14);
  hdr.writeUInt32LE(xor.length + and.length, 20);
  return Buffer.concat([hdr, xor, and]);
}

function buildICO(frames) {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(frames.length, 4);

  const entries = [];
  let offset = 6 + frames.length * 16;
  for (const f of frames) {
    const e = Buffer.alloc(16);
    e[0] = f.size >= 256 ? 0 : f.size;
    e[1] = f.size >= 256 ? 0 : f.size;
    e[2] = 0;
    e[3] = 0;
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(f.data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += f.data.length;
    entries.push(e);
  }
  return Buffer.concat([head, ...entries, ...frames.map((f) => f.data)]);
}

function main() {
  const outDir = path.join(__dirname, '..', 'build');
  fs.mkdirSync(outDir, { recursive: true });

  const bmpSizes = [16, 24, 32, 48, 64, 128];
  const frames = bmpSizes.map((size) => ({ size, data: encodeDIB(size, renderRGBA(size)) }));
  const big = renderRGBA(256);
  frames.push({ size: 256, data: encodePNG(256, big) });

  const ico = buildICO(frames);
  fs.writeFileSync(path.join(outDir, 'icon.ico'), ico);
  fs.writeFileSync(path.join(outDir, 'preview-256.png'), encodePNG(256, big));
  fs.writeFileSync(path.join(outDir, 'preview-32.png'), encodePNG(32, renderRGBA(32)));

  console.log('icon.ico:', ico.length, 'bytes;', frames.length, 'frames:', bmpSizes.join(','), '256(PNG)');
}

main();
