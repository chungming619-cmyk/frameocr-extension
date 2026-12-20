import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ICONS_DIR = path.resolve('src/icons');
fs.mkdirSync(ICONS_DIR, { recursive: true });

// Minimal pure-Node PNG encoder for crisp 4x4 supersampled RGBA icons
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function clamp(v, lo = 0, hi = 1) {
  return Math.max(lo, Math.min(hi, v));
}

function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function inCornerBracket(nx, ny, outer, thickness, armLen) {
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const inHoriz = ax <= outer && ax >= outer - armLen && ay <= outer && ay >= outer - thickness;
  const inVert = ay <= outer && ay >= outer - armLen && ax <= outer && ax >= outer - thickness;
  return inHoriz || inVert;
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = 4;
  const invSamples = 1 / (samples * samples);
  const isSmall = size <= 24;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const u = (px + (sx + 0.5) / samples) / size;
          const v = (py + (sy + 0.5) / samples) / size;
          const nx = u * 2 - 1;
          const ny = v * 2 - 1;

          let r = 0;
          let g = 0;
          let b = 0;
          let a = 0;

          // 1. Rounded obsidian-indigo badge (#0F172A -> #1E3A8A)
          const bgD = sdRoundedBox(nx, ny, 0.94, 0.94, 0.36);
          if (bgD <= 0) {
            const t = clamp((ny + nx * 0.35 + 1.1) * 0.48);
            r = Math.round(15 + (30 - 15) * t);
            g = Math.round(23 + (58 - 23) * t);
            b = Math.round(42 + (138 - 42) * t);
            a = 1;

            // Subtle luminous radial center sheen
            const distCenter = Math.hypot(nx * 0.9, ny * 0.9);
            if (distCenter < 0.72) {
              const s = (1 - distCenter / 0.72) * 0.14;
              r = Math.round(r * (1 - s) + 56 * s);
              g = Math.round(g * (1 - s) + 189 * s);
              b = Math.round(b * (1 - s) + 248 * s);
            }

            // Crisp subtle inner edge highlight
            if (bgD > -0.055) {
              r = Math.round(r * 0.65 + 148 * 0.35);
              g = Math.round(g * 0.65 + 197 * 0.35);
              b = Math.round(b * 0.65 + 253 * 0.35);
            }
          }

          // 2. Subtle inner lens area
          const frameD = sdRoundedBox(nx, ny, 0.56, 0.56, 0.08);
          if (frameD <= 0 && !isSmall) {
            r = Math.round(r * 0.82 + 12 * 0.18);
            g = Math.round(g * 0.82 + 18 * 0.18);
            b = Math.round(b * 0.82 + 34 * 0.18);
          }

          // 3. Three crisp horizontal OCR text bars inside the viewfinder
          const barW = isSmall ? 0.34 : 0.34;
          const barH = isSmall ? 0.065 : 0.055;
          const bar1 = sdRoundedBox(nx + 0.04, ny + 0.27, barW, barH, 0.03);
          const bar2 = sdRoundedBox(nx, ny + 0.0, barW * 1.12, barH, 0.03);
          const bar3 = sdRoundedBox(nx + 0.1, ny - 0.27, barW * 0.78, barH, 0.03);
          if (bar1 <= 0 || bar3 <= 0) {
            r = 186;
            g = 214;
            b = 247;
            a = 1;
          }
          if (bar2 <= 0) {
            r = 248;
            g = 250;
            b = 252;
            a = 1;
          }

          // 4. Four crisp white viewfinder crop corner brackets
          const outer = isSmall ? 0.72 : 0.66;
          const thickness = isSmall ? 0.13 : 0.105;
          const armLen = isSmall ? 0.32 : 0.28;
          if (inCornerBracket(nx, ny, outer, thickness, armLen)) {
            r = 248;
            g = 250;
            b = 252;
            a = 1;
          }

          // 5. Luminous cyan horizontal OCR scan beam (#22D3EE) + soft glow
          const scanHalfH = isSmall ? 0.06 : 0.042;
          const scanHalfW = isSmall ? 0.76 : 0.72;
          const scanY = ny - 0.0;
          if (Math.abs(nx) <= scanHalfW + 0.04 && Math.abs(scanY) <= 0.15 && !isSmall) {
            const gStrength = Math.exp(-Math.pow(scanY / 0.075, 2)) * 0.38;
            r = Math.round(r * (1 - gStrength) + 34 * gStrength);
            g = Math.round(g * (1 - gStrength) + 211 * gStrength);
            b = Math.round(b * (1 - gStrength) + 238 * gStrength);
          }
          if (sdRoundedBox(nx, scanY, scanHalfW, scanHalfH, scanHalfH * 0.85) <= 0) {
            r = 34;
            g = 211;
            b = 238;
            a = 1;
          }

          accR += r * a;
          accG += g * a;
          accB += b * a;
          accA += a;
        }
      }

      const outA = accA * invSamples;
      const idx = (py * size + px) * 4;
      if (outA > 0) {
        rgba[idx] = Math.round(accR / accA);
        rgba[idx + 1] = Math.round(accG / accA);
        rgba[idx + 2] = Math.round(accB / accA);
        rgba[idx + 3] = Math.round(outA * 255);
      }
    }
  }

  return encodePng(size, size, rgba);
}

const svgSource = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0F172A"/>
      <stop offset="100%" stop-color="#1E3A8A"/>
    </linearGradient>
    <filter id="glow" x="-20%" y="-60%" width="140%" height="220%">
      <feGaussianBlur stdDeviation="3" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>
  <rect x="4" y="4" width="120" height="120" rx="26" fill="url(#bg)"/>
  <path d="M24 44 V24 H44 M84 24 H104 V44 M104 84 V104 H84 M44 104 H24 V84"
        fill="none" stroke="#F8FAFC" stroke-width="8.5" stroke-linecap="round" stroke-linejoin="round"/>
  <rect x="38" y="42" width="46" height="7" rx="3.5" fill="#BAD6F7"/>
  <rect x="36" y="60.5" width="56" height="7" rx="3.5" fill="#F8FAFC"/>
  <rect x="38" y="79" width="36" height="7" rx="3.5" fill="#BAD6F7"/>
  <rect x="18" y="61" width="92" height="6" rx="3" fill="#22D3EE" filter="url(#glow)"/>
</svg>
`;
fs.writeFileSync(path.join(ICONS_DIR, 'icon.svg'), svgSource, 'utf8');

for (const size of [16, 48, 128]) {
  const png = renderIcon(size);
  const out = path.join(ICONS_DIR, `icon${size}.png`);
  fs.writeFileSync(out, png);
  console.log(`Generated ${out} (${png.length} bytes, ${size}x${size})`);
}
