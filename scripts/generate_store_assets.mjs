import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const ICON_128 = path.resolve('src/icons/icon128.png');
const E2E_OUT = path.resolve('test/output');
const PROMO_RAW = path.join(E2E_OUT, 'promo-raw.png');
const PROMO_OUT = path.resolve('dist/promo-440x280.png');
const SCREENSHOTS_OUT = path.resolve('dist/store-screenshots');

fs.mkdirSync(E2E_OUT, { recursive: true });
fs.mkdirSync(SCREENSHOTS_OUT, { recursive: true });

function readPngIhdr(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) assert.equal(buf[i], sig[i], `Invalid PNG signature: ${filePath}`);
  assert.equal(buf.toString('ascii', 12, 16), 'IHDR', `Missing IHDR: ${filePath}`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24],
    colorType: buf[25],
  };
}

function toRgbPng(srcPath, dstPath, width, height) {
  try {
    const py = `
from PIL import Image, ImageOps
img = Image.open(${JSON.stringify(srcPath)}).convert("RGB")
if img.size != (${width}, ${height}):
    img = ImageOps.fit(img, (${width}, ${height}), method=Image.Resampling.LANCZOS)
img.save(${JSON.stringify(dstPath)}, format="PNG", optimize=True)
`;
    execFileSync('python3', ['-c', py], { stdio: 'pipe' });
    return;
  } catch {
    const swiftCode = `
import Foundation
import ImageIO
import CoreGraphics
let src = URL(fileURLWithPath: CommandLine.arguments[1])
let dst = URL(fileURLWithPath: CommandLine.arguments[2])
let w = Int(CommandLine.arguments[3])!
let h = Int(CommandLine.arguments[4])!
guard let srcImg = CGImageSourceCreateWithURL(src as CFURL, nil).flatMap({ CGImageSourceCreateImageAtIndex($0, 0, nil) }) else { exit(1) }
let cs = CGColorSpaceCreateDeviceRGB()
guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: cs, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { exit(1) }
ctx.setFillColor(red: 11/255, green: 13/255, blue: 17/255, alpha: 1)
ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
ctx.interpolationQuality = .high
ctx.draw(srcImg, in: CGRect(x: 0, y: 0, width: w, height: h))
guard let outImg = ctx.makeImage(), let dest = CGImageDestinationCreateWithURL(dst as CFURL, "public.png" as CFString, 1, nil) else { exit(1) }
CGImageDestinationAddImage(dest, outImg, nil)
guard CGImageDestinationFinalize(dest) else { exit(1) }
`;
    execFileSync('swift', ['-e', swiftCode, srcPath, dstPath, String(width), String(height)], { stdio: 'inherit' });
  }
}

async function renderPromoTile() {
  const iconB64 = fs.readFileSync(ICON_128).toString('base64');
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 440px;
    height: 280px;
    overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    background: #0B0D11;
    color: #F4F5F7;
  }
  .canvas {
    position: relative;
    width: 440px;
    height: 280px;
    padding: 24px 24px 18px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    background-image: radial-gradient(rgba(255, 255, 255, 0.065) 1px, transparent 1px);
    background-size: 18px 18px;
  }
  .glow {
    position: absolute;
    right: -36px;
    top: -36px;
    width: 220px;
    height: 220px;
    border-radius: 50%;
    background: radial-gradient(circle, rgba(56, 189, 248, 0.14) 0%, transparent 70%);
    pointer-events: none;
  }
  .main {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    margin-top: 4px;
  }
  .left { width: 228px; }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.15);
    color: #D1D5DB;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 9px;
    font-weight: 600;
    letter-spacing: 0.06em;
    margin-bottom: 12px;
  }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: #38BDF8; }
  .brand-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 8px;
  }
  .brand-row img {
    width: 44px;
    height: 44px;
    border-radius: 10px;
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.4);
  }
  h1 {
    font-size: 28px;
    font-weight: 800;
    letter-spacing: -0.03em;
    line-height: 1;
    color: #FFFFFF;
  }
  .tagline {
    font-size: 12.5px;
    line-height: 1.45;
    color: #CBD5E1;
    font-weight: 500;
    margin-top: 6px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 12px;
  }
  .chip {
    font-size: 9.5px;
    font-weight: 600;
    padding: 3px 7px;
    border-radius: 5px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(148, 163, 184, 0.3);
    color: #E2E8F0;
  }
  .preview {
    position: relative;
    width: 152px;
    background: #0B1120;
    border: 1px solid rgba(148, 163, 184, 0.32);
    border-radius: 11px;
    padding: 12px 11px 14px;
    box-shadow: 0 14px 28px rgba(0, 0, 0, 0.5);
    transform: rotate(2deg);
    flex-shrink: 0;
  }
  .pv-top {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 10px;
    font-size: 8px;
    font-weight: 700;
    color: #38BDF8;
    letter-spacing: 0.05em;
  }
  .pv-rec { width: 6px; height: 6px; border-radius: 50%; background: #EF4444; }
  .pv-line {
    height: 4px;
    border-radius: 2px;
    background: #334155;
    margin-bottom: 8px;
  }
  .pv-roi {
    border: 2px solid #22D3EE;
    background: rgba(34, 211, 238, 0.14);
    border-radius: 5px;
    padding: 7px 6px;
    font-family: ui-monospace, Menlo, monospace;
    font-size: 9px;
    font-weight: 700;
    color: #FFFFFF;
    text-align: center;
    margin: 9px 0 12px;
  }
  .pv-bar {
    height: 3px;
    border-radius: 2px;
    background: #1E293B;
    overflow: hidden;
  }
  .pv-bar span { display: block; width: 64%; height: 100%; background: #EF4444; }
  .conf-badge {
    position: absolute;
    right: -8px;
    bottom: -10px;
    background: #065F46;
    color: #ECFDF5;
    border: 1.5px solid #10B981;
    border-radius: 999px;
    padding: 3px 8px;
    font-size: 9px;
    font-weight: 700;
    transform: rotate(-2deg);
    box-shadow: 0 6px 14px rgba(0, 0, 0, 0.4);
    white-space: nowrap;
  }
  .footer {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 10px;
    border-top: 1px solid rgba(148, 163, 184, 0.24);
    font-size: 10px;
    color: #94A3B8;
  }
  .footer strong { color: #E2E8F0; font-weight: 600; }
</style>
</head>
<body>
  <div class="canvas">
    <div class="glow"></div>
    <div class="main">
      <div class="left">
        <div class="pill"><span class="dot"></span> 100% LOCAL · ZERO UPLOAD</div>
        <div class="brand-row">
          <img src="data:image/png;base64,${iconB64}" alt="FrameOCR icon" />
          <h1>FrameOCR</h1>
        </div>
        <p class="tagline">Drag-Select Video &amp; Canvas OCR<br/>+ On-Device Translation</p>
        <div class="chips">
          <span class="chip">Alt+Shift+O</span>
          <span class="chip">Offline WASM</span>
          <span class="chip">No &lt;all_urls&gt;</span>
        </div>
      </div>

      <div class="preview">
        <div class="pv-top"><span>&lt;VIDEO&gt; FRAME</span><span class="pv-rec"></span></div>
        <div class="pv-line" style="width:82%;"></div>
        <div class="pv-roi">SUBTITLE OCR</div>
        <div class="pv-line" style="width:58%;margin-bottom:10px;"></div>
        <div class="pv-bar"><span></span></div>
        <div class="conf-badge">✓ 95% Local OCR</div>
      </div>
    </div>

    <div class="footer">
      <span><strong>Manifest V3</strong> · activeTab only</span>
      <span>CM Tools</span>
    </div>
  </div>
</body>
</html>`;

  const chromePath =
    process.env.CHROME_PATH ||
    (fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : '/usr/bin/google-chrome');
  const browser = await chromium.launch({
    executablePath: chromePath,
    args: ['--no-sandbox', '--headless=new', '--disable-gpu'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 440, height: 280 }, deviceScaleFactor: 1 });
    await page.setContent(html, { waitUntil: 'load' });
    await page.screenshot({ path: PROMO_RAW, type: 'png' });
  } finally {
    await browser.close();
  }

  toRgbPng(PROMO_RAW, PROMO_OUT, 440, 280);
  const meta = readPngIhdr(PROMO_OUT);
  assert.equal(meta.width, 440);
  assert.equal(meta.height, 280);
  assert.equal(meta.colorType, 2, `promo PNG must be RGB (colorType 2), got ${meta.colorType}`);
  console.log(`  PASS: ${path.relative(process.cwd(), PROMO_OUT)} (${meta.width}x${meta.height}, RGB colorType=${meta.colorType}, ${fs.statSync(PROMO_OUT).size} B)`);
}

function buildScreenshots() {
  const names = [
    '01-video-frame-drag-select.png',
    '02-ocr-result-card-translate.png',
    '03-pro-code-table-cleanup.png',
    '04-dashboard-history-langpacks.png',
  ];

  for (const name of names) {
    const src = path.join(E2E_OUT, name);
    const dst = path.join(SCREENSHOTS_OUT, name);
    assert.ok(fs.existsSync(src), `Missing E2E screenshot: ${src}. Run npm run test:e2e first.`);
    toRgbPng(src, dst, 1280, 800);
    const meta = readPngIhdr(dst);
    assert.equal(meta.width, 1280);
    assert.equal(meta.height, 800);
    assert.equal(meta.colorType, 2, `${name} must be RGB (colorType 2), got ${meta.colorType}`);
    console.log(`  PASS: ${path.relative(process.cwd(), dst)} (${meta.width}x${meta.height}, RGB colorType=${meta.colorType}, ${fs.statSync(dst).size} B)`);
  }
}

async function main() {
  console.log('=== Generating FrameOCR Chrome Web Store Assets ===');
  await renderPromoTile();
  buildScreenshots();
  console.log('All CWS visual assets generated and verified as 24-bit RGB PNG (no alpha).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
