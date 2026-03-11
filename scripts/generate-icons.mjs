import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

function crcTable() {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
}

const CRC_TABLE = crcTable();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0, 0);
  return b;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const len = u32(data.length);
  const crc = u32(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crc]);
}

function clampByte(n) {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function pngFromPixels(width, height, pixel) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[(stride + 1) * y] = 0;
    for (let x = 0; x < width; x++) {
      const o = (stride + 1) * y + 1 + x * 4;
      const p = pixel(x, y);
      raw[o + 0] = clampByte(p[0]);
      raw[o + 1] = clampByte(p[1]);
      raw[o + 2] = clampByte(p[2]);
      raw[o + 3] = clampByte(p[3] ?? 255);
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = deflateSync(raw, { level: 9 });
  const signature = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);
  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function writePng(filePath, width, height, pixel) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, pngFromPixels(width, height, pixel));
}

const outDir = join(process.cwd(), "public", "icons");

const sizes = [16, 32, 48, 128];
for (const s of sizes) {
  writePng(join(outDir, `icon${s}.png`), s, s, (x, y) => {
    const u = s === 1 ? 0 : x / (s - 1);
    const v = s === 1 ? 0 : y / (s - 1);

    const c1 = [59, 130, 246];
    const c2 = [168, 85, 247];
    const c3 = [20, 184, 166];

    const diag = Math.max(0, Math.min(1, u * 0.85 + v * 0.6));
    const rA = mix(c1[0], c2[0], diag);
    const gA = mix(c1[1], c2[1], diag);
    const bA = mix(c1[2], c2[2], diag);

    const tealT = Math.max(0, Math.min(1, (v - 0.35) * 1.6));
    const rB = mix(rA, c3[0], tealT * 0.65);
    const gB = mix(gA, c3[1], tealT * 0.65);
    const bB = mix(bA, c3[2], tealT * 0.65);

    const cx = u - 0.25;
    const cy = v - 0.18;
    const glow = Math.exp(-(cx * cx + cy * cy) / 0.12);
    const rC = mix(rB, 255, glow * 0.12);
    const gC = mix(gB, 255, glow * 0.12);
    const bC = mix(bB, 255, glow * 0.12);

    const edge = Math.min(u, v, 1 - u, 1 - v);
    const border = edge < 0.06 ? (0.06 - edge) / 0.06 : 0;
    const r = mix(rC, 15, border * 0.25);
    const g = mix(gC, 18, border * 0.25);
    const b = mix(bC, 30, border * 0.25);

    return [r, g, b, 255];
  });
}
