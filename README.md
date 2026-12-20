# FrameOCR — 100% Local Video & Screen OCR (Chrome Extension MV3)

A zero-upload, 100% client-side **Manifest V3** Chrome Extension for drag-select Region-of-Interest (ROI) OCR and instant on-device translation across paused `<video>` frames, YouTube lectures, HTML5 `<canvas>`, WebGL, scanned PDFs, and locked dashboards.

## Key Features
- **Zero `<all_urls>` / `activeTab` Only**: Triggered exclusively by toolbar click or **`Alt+Shift+O`** (`chrome.commands`).
- **CORS-Safe & Cross-DPI Accurate**: Uses `chrome.tabs.captureVisibleTab` and handles `devicePixelRatio` (1×–3×), browser zoom, pinch-zoom `visualViewport`, and scroll offsets.
- **100% Offline Local OCR**: Bundles `tesseract.js` (`worker.min.js`, SIMD/standard WASM cores, and `eng.traineddata.gz`) locally inside an MV3 Offscreen Document with `workerBlobURL: false` and **zero CDN fetches**.
- **Smart Video & Terminal Preprocessing**: Auto-upscales small selections, converts to grayscale, auto-inverts dark backgrounds (YouTube subtitles / dark IDEs), stretches contrast, and immediately disposes intermediate `ImageBitmap`/canvas buffers.
- **On-Device Translation**: Integrates Chrome's Built-in `Translator` API when available locally, with honest fallback messaging (zero forced cloud APIs).
- **Isolated Shadow DOM Overlay**: Uses `adoptedStyleSheets` inside an open Shadow Root so host-page CSS never breaks alignment.
- **Freemium + Polar.sh Licensing**:
  - **Free**: 10 captures/day (resets locally), English OCR, Copy text / Copy Markdown, floating card, on-device translation.
  - **Pro ($15 one-time lifetime — Early Bird)**: Unlimited captures, local text-only History log (search + Markdown/CSV/Anki `.tsv` export), Code/Table formatting cleanup, Auto-copy, and IndexedDB local `.traineddata` / `.traineddata.gz` import (`jpn`, `chi_tra`, `chi_sim`, `kor`, etc.).

## Minimal Permissions
```json
["activeTab", "scripting", "offscreen", "storage"]
```
CSP: `"script-src 'self' 'wasm-unsafe-eval'; object-src 'self'"`. Zero `host_permissions`, zero `tabs`, zero `cookies`, zero `history`, zero `content_scripts`.

## Polar.sh Configuration
- Organization ID (already wired): `b017a420-5c26-4010-83b0-9489470b47a8`
- After creating your Polar.sh Checkout Link for **FrameOCR Pro ($15 Early Bird)**, replace `REPLACE_WITH_FRAMEOCR_CHECKOUT_LINK` in:
  1. `src/core/licensing.js` (`POLAR_CONFIG.CHECKOUT_URL`)
  2. `src/dashboard.html` (`#checkout-link`)
  3. `site/index.html`
  4. `CWS_LISTING.md`

Then rebuild and re-audit:
```bash
npm run build && npm run audit
```

## Development & Verification Commands
```bash
npm install          # Install dependencies
npm run icons        # Generate src/icons/icon{16,48,128}.png + icon.svg
npm run build        # Build dist/extension/ + dist/frameocr-mv3.zip (production)
npm run audit        # Run strict MV3, permissions, URL & CSP auditor
npm run test:unit    # Run 16 core pure-module unit tests in Node.js
npm run test:e2e     # Run real Chrome MV3 E2E suite under xvfb-run
npm run assets       # Generate 24-bit RGB CWS promo tile + 4 screenshots
```

## Standalone Landing & Privacy Policy Site (Vercel)
Deploy `site/` directly on Vercel with **Root Directory = `site`** (`site/index.html` and `site/privacy-policy.html` — zero build step, zero external CDNs/fonts).

## Publisher
**CM Tools (Chung Ming Chan)** · Support: `chungming619@gmail.com`