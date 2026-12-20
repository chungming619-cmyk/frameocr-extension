/**
 * FrameOCR — MV3 Background Service Worker
 * Minimal permissions ONLY: ["activeTab", "scripting", "offscreen", "storage"].
 *
 * Responsibilities:
 *   1. On toolbar click (or Alt+Shift+O via _execute_action), inject selection.js
 *      into the active tab via activeTab + chrome.scripting.executeScript.
 *   2. Capture visible viewport via chrome.tabs.captureVisibleTab (CORS-safe for
 *      <video>, <canvas>, WebGL, PDFs, and locked dashboards).
 *   3. Route image crops to offscreen.html for 100% local Tesseract.js OCR.
 *   4. Enforce local Free daily cap (10/day) and Polar.sh Pro entitlements.
 *   5. Handle Polar.sh license API calls inside extension context (bypassing host-page CSP).
 */

import {
  POLAR_CONFIG,
  canPerformCapture,
  deactivateLicenseKey,
  getDailyUsage,
  getLicenseState,
  getTierCapabilities,
  incrementDailyUsage,
  revalidateStoredLicense,
  unlockWithLicenseKey,
} from './core/licensing.js';
import { applyTextCleanup } from './core/text-cleanup.js';
import { addHistoryEntry, updateHistoryEntryTranslation } from './core/history.js';
import { listInstalledLanguagePacks } from './core/langpacks.js';
import { PREPROCESS_PRESETS } from './core/preprocessing.js';

const SETTINGS_KEY = 'frameocr_settings_v1';
const OFFSCREEN_URL = chrome.runtime.getURL('offscreen.html');
const DASHBOARD_URL = chrome.runtime.getURL('dashboard.html');

const DEFAULT_SETTINGS = {
  lang: 'eng',
  preset: 'auto',
  cleanupMode: 'standard',
  autoCopy: false,
  savePageHost: true,
  translateTarget: 'zh-Hant',
};

let creatingOffscreenPromise = null;

function isRestrictedUrl(url = '') {
  if (!url) return true;
  if (
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('view-source:') ||
    url.startsWith('devtools://')
  ) {
    return true;
  }
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'chromewebstore.google.com') return true;
    if (parsed.hostname === 'chrome.google.com' && parsed.pathname.startsWith('/webstore')) return true;
  } catch {
    return true;
  }
  return false;
}

async function getSettings() {
  const res = await chrome.storage.local.get(SETTINGS_KEY);
  const stored = res[SETTINGS_KEY] || {};
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    preset: PREPROCESS_PRESETS.includes(stored.preset) ? stored.preset : DEFAULT_SETTINGS.preset,
  };
}

async function saveSettings(patch = {}, capabilities = null) {
  const current = await getSettings();
  const isPro = Boolean(capabilities?.tier === 'pro');
  const next = { ...current };

  if (typeof patch.preset === 'string' && PREPROCESS_PRESETS.includes(patch.preset)) {
    next.preset = patch.preset;
  }
  if (typeof patch.translateTarget === 'string' && patch.translateTarget.trim()) {
    next.translateTarget = patch.translateTarget.trim();
  }
  if (typeof patch.savePageHost === 'boolean') {
    next.savePageHost = patch.savePageHost;
  }
  if (typeof patch.lang === 'string' && patch.lang.trim()) {
    const requestedLang = patch.lang.trim().toLowerCase();
    next.lang = isPro || requestedLang === 'eng' ? requestedLang : 'eng';
  }
  if (typeof patch.cleanupMode === 'string' && ['standard', 'code', 'table'].includes(patch.cleanupMode)) {
    next.cleanupMode = isPro || patch.cleanupMode === 'standard' ? patch.cleanupMode : 'standard';
  }
  if (typeof patch.autoCopy === 'boolean') {
    next.autoCopy = isPro ? patch.autoCopy : false;
  }

  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

async function openOrFocusDashboard(queryString = '') {
  const targetUrl = queryString ? `${DASHBOARD_URL}${queryString}` : DASHBOARD_URL;
  try {
    if (typeof chrome.runtime.getContexts === 'function') {
      const contexts = await chrome.runtime.getContexts({
        contextTypes: ['TAB'],
        documentUrls: [DASHBOARD_URL],
      });
      const existing = contexts.find((ctx) => typeof ctx.tabId === 'number' && ctx.tabId >= 0);
      if (existing) {
        await chrome.tabs.update(existing.tabId, { active: true, url: targetUrl });
        if (typeof existing.windowId === 'number' && existing.windowId >= 0) {
          await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
        }
        return { ok: true, reused: true };
      }
    }
  } catch {
    // fall through to creating a new tab
  }
  await chrome.tabs.create({ url: targetUrl });
  return { ok: true, reused: false };
}

async function hasOffscreenDocument() {
  if (typeof chrome.runtime.getContexts === 'function') {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [OFFSCREEN_URL],
    });
    return contexts.length > 0;
  }
  return false;
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) {
    return { ok: true, created: false };
  }
  if (creatingOffscreenPromise) {
    await creatingOffscreenPromise;
    return { ok: true, created: false };
  }

  creatingOffscreenPromise = chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: [chrome.offscreen.Reason.WORKERS],
    justification:
      'Run 100% local Tesseract.js WASM OCR Web Workers and canvas ROI cropping without network access.',
  });

  try {
    await creatingOffscreenPromise;
    return { ok: true, created: true };
  } catch (err) {
    if (err && String(err.message || err).includes('Only a single offscreen')) {
      return { ok: true, created: false };
    }
    throw err;
  } finally {
    creatingOffscreenPromise = null;
  }
}

async function injectSelectionOverlay(tab) {
  if (!tab?.id || isRestrictedUrl(tab.url || '')) {
    await openOrFocusDashboard('?notice=restricted');
    return;
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['selection.js'],
    });
  } catch (err) {
    console.warn('[FrameOCR] Could not inject selection overlay:', err?.message || err);
    await openOrFocusDashboard('?notice=restricted');
  }
}

async function buildCaptureState() {
  const licenseState = await getLicenseState();
  const capabilities = getTierCapabilities(licenseState);
  const usage = await getDailyUsage();
  const rawSettings = await getSettings();
  const installedLanguages = await listInstalledLanguagePacks();
  const installedCodes = new Set(installedLanguages.map((l) => l.code));

  const effectiveSettings = {
    ...rawSettings,
    lang:
      capabilities.allowCustomLanguages && installedCodes.has(rawSettings.lang)
        ? rawSettings.lang
        : 'eng',
    cleanupMode: capabilities.allowTableCodeCleanup ? rawSettings.cleanupMode : 'standard',
    autoCopy: capabilities.allowAutoCopy ? Boolean(rawSettings.autoCopy) : false,
  };

  return {
    ok: true,
    licenseState,
    capabilities,
    usage,
    settings: effectiveSettings,
    installedLanguages,
    checkoutUrl: POLAR_CONFIG.CHECKOUT_URL,
    priceDisplay: POLAR_CONFIG.PRICE_DISPLAY,
  };
}

async function handleCaptureAndOcr(message, sender) {
  const tabId = sender?.tab?.id;
  const windowId = sender?.tab?.windowId;
  if (typeof windowId !== 'number') {
    return { ok: false, error: 'Missing active tab window context.' };
  }

  const licenseState = await getLicenseState();
  const capabilities = getTierCapabilities(licenseState);
  const usageBefore = await getDailyUsage();
  const gate = canPerformCapture(licenseState, usageBefore);

  if (!gate.allowed) {
    return {
      ok: false,
      code: 'DAILY_LIMIT_REACHED',
      error: gate.reason,
      usage: usageBefore,
      licenseState,
      capabilities,
      checkoutUrl: POLAR_CONFIG.CHECKOUT_URL,
    };
  }

  const settings = await getSettings();
  const requestedLang = String(message.lang || settings.lang || 'eng').trim().toLowerCase();
  const requestedPreset = PREPROCESS_PRESETS.includes(message.preset)
    ? message.preset
    : settings.preset;
  const requestedCleanup = ['standard', 'code', 'table'].includes(message.cleanupMode)
    ? message.cleanupMode
    : settings.cleanupMode;

  const effectiveLang = capabilities.allowCustomLanguages ? requestedLang : 'eng';
  const effectiveCleanupMode = capabilities.allowTableCodeCleanup ? requestedCleanup : 'standard';
  const effectiveAutoCopy = capabilities.allowAutoCopy ? Boolean(settings.autoCopy) : false;

  let dataUrl = null;
  let ocrResult = null;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    await ensureOffscreenDocument();

    const jobId = `fo-${Date.now().toString(36)}`;
    ocrResult = await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'OCR_CROP_AND_RECOGNIZE',
      jobId,
      tabId,
      dataUrl,
      rect: message.rect,
      viewport: message.viewport,
      lang: effectiveLang,
      preprocess: {
        preset: requestedPreset,
        grayscale: true,
        contrastBoost: true,
        autoUpscale: true,
      },
    });
  } finally {
    // Release full-viewport screenshot immediately in service worker memory
    dataUrl = null;
  }

  if (!ocrResult || !ocrResult.ok) {
    return {
      ok: false,
      error: ocrResult?.error || 'Local offscreen OCR engine returned an empty response.',
    };
  }

  const usageAfter = await incrementDailyUsage();
  const text = applyTextCleanup(ocrResult.rawText, ocrResult.words, effectiveCleanupMode);

  let pageHost = '';
  if (settings.savePageHost && sender?.tab?.url) {
    try {
      pageHost = new URL(sender.tab.url).host;
    } catch {
      pageHost = '';
    }
  }
  const pageTitle = settings.savePageHost ? String(sender?.tab?.title || '').slice(0, 180) : '';

  let historyEntryId = null;
  if (capabilities.allowHistory && text.trim()) {
    const saved = await addHistoryEntry({
      text,
      confidence: ocrResult.confidence,
      lang: effectiveLang,
      cleanupMode: effectiveCleanupMode,
      pageTitle,
      pageHost,
    });
    historyEntryId = saved?.id || null;
  }

  return {
    ok: true,
    text,
    rawText: ocrResult.rawText,
    words: ocrResult.words,
    confidence: ocrResult.confidence,
    lang: effectiveLang,
    preset: requestedPreset,
    cleanupMode: effectiveCleanupMode,
    autoCopy: effectiveAutoCopy,
    inverted: ocrResult.inverted,
    timings: ocrResult.timings,
    usage: usageAfter,
    licenseState,
    capabilities,
    historyEntryId,
    checkoutUrl: POLAR_CONFIG.CHECKOUT_URL,
  };
}

chrome.action.onClicked.addListener((tab) => {
  injectSelectionOverlay(tab).catch((err) => {
    console.error('[FrameOCR] Action click error:', err);
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.target !== 'background') {
    return false;
  }

  if (message.type === 'OCR_PROGRESS') {
    if (typeof message.tabId === 'number' && message.tabId >= 0) {
      chrome.tabs
        .sendMessage(message.tabId, {
          target: 'selection',
          type: 'OCR_PROGRESS',
          jobId: message.jobId,
          status: message.status,
          progress: message.progress,
        })
        .catch(() => {});
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'GET_CAPTURE_STATE') {
    buildCaptureState()
      .then((state) => sendResponse(state))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (message.type === 'UPDATE_SETTINGS') {
    getLicenseState()
      .then(async (licenseState) => {
        const capabilities = getTierCapabilities(licenseState);
        const settings = await saveSettings(message.patch || {}, capabilities);
        sendResponse({ ok: true, settings, licenseState, capabilities });
      })
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (message.type === 'CAPTURE_AND_OCR') {
    handleCaptureAndOcr(message, sender)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (message.type === 'OFFSCREEN_TRANSLATE') {
    ensureOffscreenDocument()
      .then(() =>
        chrome.runtime.sendMessage({
          target: 'offscreen',
          type: 'OFFSCREEN_TRANSLATE',
          text: message.text,
          sourceLanguage: message.sourceLanguage,
          targetLanguage: message.targetLanguage,
        })
      )
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (message.type === 'SAVE_TRANSLATION_HISTORY') {
    getLicenseState()
      .then(async (licenseState) => {
        const capabilities = getTierCapabilities(licenseState);
        if (!capabilities.allowHistory) {
          sendResponse({ ok: false });
          return;
        }
        const ok = await updateHistoryEntryTranslation(
          message.historyEntryId,
          message.translatedText,
          message.translationTarget
        );
        sendResponse({ ok });
      })
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === 'UNLOCK_LICENSE') {
    unlockWithLicenseKey(message.key)
      .then(async (res) => {
        const state = await buildCaptureState();
        sendResponse({ ...res, captureState: state });
      })
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (message.type === 'REVALIDATE_LICENSE') {
    revalidateStoredLicense()
      .then(async (res) => {
        const state = await buildCaptureState();
        sendResponse({ ...res, captureState: state });
      })
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (message.type === 'DEACTIVATE_LICENSE') {
    deactivateLicenseKey()
      .then(async (res) => {
        const state = await buildCaptureState();
        sendResponse({ ...res, captureState: state });
      })
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (message.type === 'OPEN_DASHBOARD') {
    const hash = message.tab ? `#${String(message.tab).replace(/[^a-z-]/gi, '')}` : '';
    openOrFocusDashboard(hash)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  return false;
});
