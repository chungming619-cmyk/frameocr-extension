# Privacy Policy — FrameOCR

**Effective Date:** December 19, 2026  
**Product:** FrameOCR — Local Video & Screen OCR (Chrome Extension, Manifest V3)  
**Publisher:** CM Tools (Chung Ming Chan)  
**Contact / Support Email:** `chungming619@gmail.com`

---

## Zero-Upload Guarantee

FrameOCR is designed to process every screen capture, `<video>` frame, `<canvas>` region, OCR recognition job, text cleanup pass, and optional on-device translation **100% locally inside your Chrome browser**. Your screenshots, video frames, extracted text, and custom language packs are **never** uploaded to CM Tools servers or any third-party cloud service.

---

## 1. Data Handling Summary

| Data Type | Where It Goes | Retention |
| --- | --- | --- |
| Selected viewport screenshot (`captureVisibleTab`) | Processed in local extension RAM inside MV3 `offscreen.html` canvas | **Immediately discarded** right after cropping (`bitmap.close()`, `canvas.width = 0`) |
| Extracted OCR text (Free Tier) | Shown only in the local Shadow DOM overlay card on your screen | Cleared when you close the card |
| Extracted OCR text (Pro History Log) | Saved locally in `chrome.storage.local` (text + metadata only, max 500 entries, **zero image bytes**) | Until you delete entries, click Clear All, or uninstall |
| Imported `.traineddata` / `.traineddata.gz` packs (Pro) | Stored locally in browser IndexedDB (`keyval-store`) | Until you remove them or uninstall |
| On-device translation text | Passed exclusively to Chrome's Built-in `Translator` API on your device | Never transmitted to external cloud APIs |
| Pro license key (optional, Pro users only) | Sent directly to `api.polar.sh` only when you click Activate, Re-validate, or Deactivate | Cached locally in `chrome.storage.local` with 30-day offline grace |

---

## 2. What FrameOCR Does NOT Do

- No remote code execution, no CDN scripts, no external WebAssembly/OCR downloads.
- No external fonts, analytics SDKs, crash telemetry, or tracking pixels.
- No permanent `<all_urls>` host permission, no background content scripts, no reading of pages you did not click/capture.
- No cookies, no browsing history access, no account sign-up required.
- No selling, renting, or sharing of any user data.

---

## 3. Optional Third-Party Interaction (Polar.sh Licensing)

Only if you choose to purchase or activate **FrameOCR Pro** ($15 one-time lifetime unlock — Early Bird), the extension contacts Polar.sh's public Customer Portal API directly from the service worker:

- `POST https://api.polar.sh/v1/customer-portal/license-keys/validate`
- `POST https://api.polar.sh/v1/customer-portal/license-keys/activate`
- `POST https://api.polar.sh/v1/customer-portal/license-keys/deactivate`

Only the license key, organization ID, and generic device label (`"FrameOCR Chrome Extension"`) are transmitted. Zero screenshots, OCR text, translations, or browsing URLs are ever sent to Polar.sh.

---

## 4. Chrome Extension Permissions Justification

FrameOCR requests only four minimal Manifest V3 permissions:

- **`activeTab`**: Grants temporary access exclusively to the tab you are viewing when you click the toolbar icon or press `Alt+Shift+O`, allowing `captureVisibleTab` to read the visible frame without requesting permanent `<all_urls>` access.
- **`scripting`**: Injects the lightweight Shadow DOM drag-select overlay (`selection.js`) strictly on demand when triggered by the user.
- **`offscreen`**: Creates a local Manifest V3 offscreen document (`offscreen.html`) to crop captured frames, run image preprocessing, and execute bundled local Tesseract.js WebAssembly OCR workers with zero network access.
- **`storage`**: Stores local capture preferences, daily Free tier capture counter (resets locally at midnight), optional Pro text-only History log, custom language pack metadata, and optional Polar.sh license status in `chrome.storage.local`.

FrameOCR requests **no** `host_permissions`, **no** `tabs`, **no** `cookies`, **no** `history`, and **no** persistent `content_scripts`.

---

## 5. Contact

For privacy questions or support inquiries, contact:  
**CM Tools (Chung Ming Chan)**  
Email: `chungming619@gmail.com`
