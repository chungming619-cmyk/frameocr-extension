/**
 * FrameOCR — MV3 Offscreen Local Crop, Preprocessing, OCR & Translation Runner
 * Runs Tesseract.js v6 strictly locally inside an Offscreen Document:
 *   - workerBlobURL: false
 *   - explicit chrome-extension:// paths (zero CDN fetches)
 *   - custom user-imported .traineddata packs read from IndexedDB ('keyval-store'/'keyval')
 *     via cacheMethod: 'readOnly' and cachePath: 'frameocr-lang'
 *   - immediate ImageBitmap/canvas/dataURL disposal to keep RAM minimal
 */

import { createWorker } from 'tesseract.js';
import { computeCropBox } from './core/crop-math.js';
import { computeUpscaleFactor, preprocessRgbaBuffer } from './core/preprocessing.js';
import { LANGPACK_CACHE_PREFIX, hasCustomLanguageInIdb } from './core/langpacks.js';
import { translateOnDevice } from './core/translator.js';

const IDLE_TERMINATE_MS = 120_000;
const WHITE_PAD_PX = 14;

let activeWorker = null;
let activeWorkerLang = null;
let workerInitPromise = null;
let idleTimer = null;
let activeTabId = null;
let activeJobId = null;

function clearIdleTimer() {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function scheduleIdleTerminate() {
  clearIdleTimer();
  idleTimer = setTimeout(() => {
    terminateWorker().catch(() => {});
  }, IDLE_TERMINATE_MS);
}

function emitProgress(status, progress) {
  chrome.runtime
    .sendMessage({
      target: 'background',
      type: 'OCR_PROGRESS',
      tabId: activeTabId,
      jobId: activeJobId,
      status: String(status || ''),
      progress: typeof progress === 'number' ? progress : 0,
    })
    .catch(() => {});
}

async function terminateWorker() {
  clearIdleTimer();
  const pending = workerInitPromise;
  const worker = activeWorker;
  activeWorker = null;
  activeWorkerLang = null;
  workerInitPromise = null;

  if (worker) {
    await worker.terminate().catch(() => {});
  } else if (pending) {
    try {
      const resolved = await pending;
      await resolved.terminate().catch(() => {});
    } catch {
      // ignore init failure
    }
  }
}

async function getOrCreateWorker(lang = 'eng') {
  const safeLang = String(lang || 'eng').trim().toLowerCase() || 'eng';

  if (activeWorker && activeWorkerLang === safeLang) {
    clearIdleTimer();
    return activeWorker;
  }

  if (activeWorker && activeWorkerLang !== safeLang) {
    await terminateWorker();
  }

  if (workerInitPromise) {
    const existing = await workerInitPromise;
    if (activeWorkerLang === safeLang) {
      clearIdleTimer();
      return existing;
    }
    await terminateWorker();
  }

  const isBuiltInEng = safeLang === 'eng';
  if (!isBuiltInEng) {
    const present = await hasCustomLanguageInIdb(safeLang);
    if (!present) {
      throw new Error(
        `Local language pack "${safeLang}" is missing from IndexedDB. Import "${safeLang}.traineddata" or "${safeLang}.traineddata.gz" in the FrameOCR Dashboard.`
      );
    }
  }

  const workerPath = chrome.runtime.getURL('vendor/tesseract/worker.min.js');
  const corePath = chrome.runtime.getURL('vendor/tesseract/');
  const langPath = chrome.runtime.getURL('vendor/tesseract/lang-data');

  const options = {
    workerBlobURL: false,
    workerPath,
    corePath,
    langPath,
    gzip: true,
    cacheMethod: isBuiltInEng ? 'none' : 'readOnly',
    cachePath: isBuiltInEng ? '.' : LANGPACK_CACHE_PREFIX,
    logger: (msg) => {
      if (msg && msg.status) {
        emitProgress(msg.status, msg.progress);
      }
    },
  };

  activeWorkerLang = safeLang;
  workerInitPromise = createWorker(safeLang, 1, options);

  try {
    activeWorker = await workerInitPromise;
    return activeWorker;
  } catch (err) {
    activeWorker = null;
    activeWorkerLang = null;
    throw err;
  } finally {
    workerInitPromise = null;
  }
}

function extractWordsFromResult(data) {
  const words = [];
  if (Array.isArray(data?.blocks)) {
    for (const block of data.blocks) {
      for (const para of block.paragraphs || []) {
        for (const line of para.lines || []) {
          for (const word of line.words || []) {
            if (word && String(word.text || '').trim() && word.bbox) {
              words.push({
                text: String(word.text).trim(),
                confidence: typeof word.confidence === 'number' ? word.confidence : 0,
                bbox: {
                  x0: word.bbox.x0,
                  y0: word.bbox.y0,
                  x1: word.bbox.x1,
                  y1: word.bbox.y1,
                },
              });
            }
          }
        }
      }
    }
  } else if (Array.isArray(data?.words)) {
    for (const word of data.words) {
      if (word && String(word.text || '').trim() && word.bbox) {
        words.push({
          text: String(word.text).trim(),
          confidence: typeof word.confidence === 'number' ? word.confidence : 0,
          bbox: {
            x0: word.bbox.x0,
            y0: word.bbox.y0,
            x1: word.bbox.x1,
            y1: word.bbox.y1,
          },
        });
      }
    }
  }
  return words;
}

async function dataUrlToBitmap(dataUrl) {
  const res = await fetch(dataUrl);
  let blob = await res.blob();
  try {
    return await createImageBitmap(blob);
  } finally {
    blob = null;
  }
}

async function cropAndRecognize(message) {
  const tStart = performance.now();
  let dataUrl = message.dataUrl;
  const { jobId, tabId, rect, viewport, lang = 'eng', preprocess = {} } = message;

  activeJobId = jobId || `job-${Date.now()}`;
  activeTabId = typeof tabId === 'number' ? tabId : null;

  let bitmap = null;
  let canvas = null;
  let imageBlob = null;

  try {
    emitProgress('cropping selected region', 0.05);
    bitmap = await dataUrlToBitmap(dataUrl);
    // Drop data URL reference immediately after decoding
    dataUrl = null;
    message.dataUrl = null;

    const crop = computeCropBox(rect, viewport, {
      width: bitmap.width,
      height: bitmap.height,
    });
    const upscale = computeUpscaleFactor(crop.sw, crop.sh, preprocess);
    const outW = Math.max(1, Math.round(crop.sw * upscale));
    const outH = Math.max(1, Math.round(crop.sh * upscale));
    const pad = WHITE_PAD_PX;

    canvas = document.createElement('canvas');
    canvas.width = outW + pad * 2;
    canvas.height = outH + pad * 2;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, crop.sx, crop.sy, crop.sw, crop.sh, pad, pad, outW, outH);

    // Immediately release decoded full-viewport ImageBitmap from RAM
    bitmap.close();
    bitmap = null;

    emitProgress('preprocessing image', 0.14);
    const imgData = ctx.getImageData(pad, pad, outW, outH);
    const prep = preprocessRgbaBuffer(imgData.data, outW, outH, {
      preset: preprocess.preset || 'auto',
      grayscale: preprocess.grayscale !== false,
      contrastBoost: preprocess.contrastBoost !== false,
      mutate: true,
    });
    ctx.putImageData(imgData, pad, pad);

    imageBlob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode cropped canvas region.'))),
        'image/png'
      );
    });

    // Release canvas backing store right away
    canvas.width = 0;
    canvas.height = 0;
    canvas = null;

    const tPreprocess = performance.now();
    emitProgress('initializing local OCR engine', 0.22);
    const worker = await getOrCreateWorker(lang);

    emitProgress('recognizing text', 0.35);
    const result = await worker.recognize(imageBlob, {}, { text: true, blocks: true });
    imageBlob = null;

    const data = result?.data || {};
    const words = extractWordsFromResult(data);
    const rawText = String(data.text || '').trim();
    const confidence = typeof data.confidence === 'number' ? Math.round(data.confidence * 10) / 10 : 0;
    const tDone = performance.now();

    scheduleIdleTerminate();

    return {
      ok: true,
      jobId: activeJobId,
      rawText,
      confidence,
      words,
      lang,
      inverted: prep.inverted,
      meanLuminance: Math.round(prep.meanLuminance),
      crop,
      upscale,
      timings: {
        preprocessMs: Math.round(tPreprocess - tStart),
        ocrMs: Math.round(tDone - tPreprocess),
        totalMs: Math.round(tDone - tStart),
      },
    };
  } finally {
    dataUrl = null;
    imageBlob = null;
    if (bitmap) {
      try {
        bitmap.close();
      } catch {
        // ignore
      }
      bitmap = null;
    }
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
    }
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') {
    return false;
  }

  if (message.type === 'OCR_PING') {
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'OCR_CROP_AND_RECOGNIZE') {
    cropAndRecognize(message)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (message.type === 'OFFSCREEN_TRANSLATE') {
    translateOnDevice({
      text: message.text,
      sourceLanguage: message.sourceLanguage || 'auto',
      targetLanguage: message.targetLanguage || 'zh-Hant',
    })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (message.type === 'OCR_TERMINATE') {
    terminateWorker()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  return false;
});
