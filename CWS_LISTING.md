# Chrome Web Store Listing — FrameOCR

## Store Title (<= 45 chars)
`FrameOCR — Local Video & Screen OCR` *(35 chars)*

## Short Description / Summary (<= 132 chars)
`100% local, zero-upload drag-select OCR & instant translator for videos, canvas, PDFs & locked dashboards. Never leaves Chrome.` *(127 chars)*

## Category
`Productivity` → `Tools`

## Single-Purpose Statement
FrameOCR provides a single, user-triggered local drag-select tool that captures a visible rectangular region of the active tab, runs bundled offline Tesseract.js OCR (and optional Chrome Built-in on-device translation), and displays the extracted text in an isolated overlay card with zero uploads.

## Store Metadata Localization (`_locales/`)
> **UI Language Note:** The extension UI itself (HUD, floating result card, and Dashboard) remains in English. Only Chrome Web Store listing metadata (`extName` and `extDesc` via `manifest.json` `__MSG_...__` keys) is localized via `_locales/`. Pro users can still import non-English Tesseract `.traineddata` / `.traineddata.gz` packs (`jpn`, `chi_tra`, `chi_sim`, `kor`, etc.) locally into IndexedDB.

| Locale | `extName` (<= 45 chars) | `extDesc` (<= 132 chars) |
| --- | --- | --- |
| `en` (default) | `FrameOCR — Local Video & Screen OCR` *(35)* | `100% local, zero-upload drag-select OCR & instant translator for videos, canvas, PDFs & locked dashboards. Never leaves Chrome.` *(127)* |
| `zh_TW` | `FrameOCR — 影片字幕 OCR 與離線畫面截圖辨識` *(29)* | `100% 本機離線 OCR 翻譯與畫面截圖辨識。框選即可擷取影片字幕、YouTube 課程、Canvas、掃描 PDF 與鎖定頁面文字，全程零上傳不離開瀏覽器。` *(80)* |
| `ja` | `FrameOCR — 動画 OCR・画面テキスト抽出とオフライン翻訳` *(34)* | `完全ローカル・アップロード不要のオフライン OCR 翻訳ツール。範囲選択だけで動画・YouTube講義・Canvas・スキャンPDFから高精度にテキスト抽出し、ブラウザ内で完結します。` *(92)* |
| `ko` | `FrameOCR — 동영상 OCR·화면 텍스트 추출 및 오프라인 번역` *(38)* | `100% 로컬·업로드 없는 드래그 선택 동영상 OCR 및 오프라인 번역 도구. 유튜브 강의, Canvas, 스캔 PDF, 잠긴 대시보드에서 화면 텍스트 추출을 브라우저 안에서 바로 처리합니다.` *(107)* |
| `es` | `FrameOCR — OCR Video y Texto sin Conexión` *(41)* | `OCR local sin conexión y sin subidas: selecciona para extraer texto de pantalla en videos, canvas y PDFs con traducción local.` *(126)* |

---

## Full Store Description

**PRICING & FEATURE DISCLOSURE (UPFRONT BEFORE INSTALL):**
- **Free Tier ($0 — no account, no credit card):** Up to **10 ROI OCR captures per day** (resets locally at midnight), bundled offline **English (`eng`) OCR**, one-click Copy & Copy as Markdown code block, isolated Shadow DOM floating result card, image preprocessing (auto dark-frame inversion, grayscale, contrast boost, auto-upscale), and optional **Chrome Built-in on-device translation** when available on your device.
- **FrameOCR Pro ($15 one-time lifetime unlock — Early Bird Launch Price, no subscription):** **Unlimited daily captures**, local text-only **History log** (searchable, up to 500 items, with **Markdown, CSV & Anki flashcard `.tsv` export**), **Table & Code formatting cleanup** (bounding-box indentation repair & TSV columns), **Auto-copy to clipboard**, and **Multi-language local `.traineddata` / `.traineddata.gz` import** (load `jpn`, `chi_tra`, `chi_sim`, `kor`, etc. directly into IndexedDB — zero remote downloads).
  - *Checkout Link:* `https://buy.polar.sh/polar_cl_uAb8kirc1gnhoG9V10eEFgJA1LpsfrudOqTTC2W7DTx`

---

**FrameOCR is a 100% client-side, zero-upload Chrome Extension (Manifest V3) for extracting text from anything visible on your screen — even paused `<video>` frames, YouTube lectures, HTML5 `<canvas>`, WebGL scenes, scanned PDFs, and locked web dashboards.**

### Why FrameOCR Works Where Other Extensions Fail
- **CORS-Safe & DRM/Canvas-Friendly Capture:** Uses `activeTab` + `chrome.tabs.captureVisibleTab` on click or `Alt+Shift+O`, cleanly capturing cross-origin `<video>`, tainted `<canvas>`, WebGL, and PDF frames without touching DOM internals or requiring `<all_urls>`.
- **Cross-DPI & Zoom Accurate:** Accounts for `devicePixelRatio` (1×–3× Retina), browser zoom (75%–200%), pinch-zoom `visualViewport`, and page scroll offsets.
- **Host-CSS-Proof Shadow DOM Overlay:** Injects `selection.js` inside an open Shadow Root using `adoptedStyleSheets` so aggressive site CSS never breaks crop alignment or result-card typography.
- **Smart Local Preprocessing:** Inside an MV3 Offscreen Document, crops are automatically upscaled when small, converted to Rec. 709 grayscale, auto-inverted when dark backgrounds are detected (ideal for YouTube subtitles and dark terminals), and contrast-stretched before OCR.
- **Immediate Memory Cleanup:** Intermediate `ImageBitmap`, canvas buffers, and viewport data URLs are explicitly closed and freed immediately after OCR completes.

### 100% Offline Local OCR (Zero CDN Fetches)
- Bundles `tesseract.js` (`worker.min.js`, SIMD/non-SIMD WASM cores, and `eng.traineddata.gz`) **directly inside the extension ZIP** with `workerBlobURL: false`.
- **Zero remote scripts, zero CDN requests, zero cloud OCR APIs.**
- Pro users can safely import additional Tesseract 4+ `.traineddata` or `.traineddata.gz` packs (`jpn`, `chi_tra`, `chi_sim`, `kor`, etc.) straight from disk into local IndexedDB without bloating the base extension or violating MV3 remote-code policies.

### Instant On-Device Translation (No Forced Cloud APIs)
- Built-in integration with Chrome's on-device **`Translator` API** (Chrome 138+ desktop where supported).
- When unavailable or when a language pair isn't supported locally yet, FrameOCR shows an honest availability notice and **never** silently forwards your text to external translation servers.

---

### Free vs Pro One-Time Lifetime Unlock

| Feature | Free ($0) | Pro ($15 Lifetime — Early Bird) |
| --- | --- | --- |
| Daily ROI OCR captures | 10 / day (local reset) | **Unlimited** |
| Bundled offline English (`eng`) OCR | Included | Included |
| Dark-video preprocessing & honest confidence badge | Included | Included |
| Chrome Built-in on-device Translator API | Included | Included |
| Copy text & Copy Markdown code block | Included | Included |
| Local History log (text only, zero screenshots) | — | **Up to 500 entries + Search** |
| History exports (Markdown, CSV, **Anki `.tsv`**) | — | **Included** |
| Table (TSV) & Code indentation cleanup | — | **Included** |
| Auto-copy result to clipboard | — | **Included** |
| Multi-language local `.traineddata` IndexedDB import | — | **Included** |

Licenses are fulfilled via **Polar.sh** and validated directly against Polar's public Customer Portal API (`api.polar.sh`) with a 30-day offline grace window.

---

### Publisher & Support Information
- **Seller / Publisher:** CM Tools (Chung Ming Chan)
- **Support / Privacy Email:** `chungming619@gmail.com`
- **Pro Checkout URL:** `https://buy.polar.sh/polar_cl_uAb8kirc1gnhoG9V10eEFgJA1LpsfrudOqTTC2W7DTx`

---

## Permission Justifications (for Chrome Web Store Developer Dashboard)

- **`activeTab`**: Grants temporary access only to the currently active tab when the user clicks the FrameOCR toolbar button or presses `Alt+Shift+O`, so FrameOCR can capture the visible viewport region via `captureVisibleTab` without asking for broad `<all_urls>` host permissions.
- **`scripting`**: Injects `selection.js` (the isolated Shadow DOM drag-select overlay and floating result card) on demand strictly into the active tab after user invocation.
- **`offscreen`**: Creates a local Manifest V3 offscreen document (`offscreen.html`) that crops captured regions, runs canvas preprocessing, and executes locally bundled Tesseract.js WebAssembly OCR workers without remote network calls.
- **`storage`**: Persists local capture preferences, the Free tier daily capture counter (resets at local midnight), optional Pro text-only History log, custom language pack metadata, and optional Polar.sh Pro license state inside `chrome.storage.local`.
- **Host Permissions**: **None requested.** No `<all_urls>`, no `tabs`, no `cookies`, no `history`, and no persistent `content_scripts`.

## Privacy Practices Tab Checklist
- Single purpose: User-triggered local ROI OCR and optional on-device translation.
- Remote code: **No** — all JS, WASM, and bundled `eng.traineddata.gz` live locally in the package.
- Data collection: **None** — zero screenshots, OCR text, browsing data, or telemetry are collected. Only optional user-initiated license key validation calls `api.polar.sh`.
- Certify limited use & zero sale/transfer of user data.

## Ready-to-Upload Store Visual Assets (24-bit RGB PNG, no alpha)
- Small Promo Tile (`440×280`): `dist/promo-440x280.png`
- Screenshots (`1280×800`): `dist/store-screenshots/`
  1. `01-video-frame-drag-select.png`
  2. `02-ocr-result-card-translate.png`
  3. `03-pro-code-table-cleanup.png`
  4. `04-dashboard-history-langpacks.png`
