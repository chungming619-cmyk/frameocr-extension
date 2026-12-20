/**
 * FrameOCR — On-Device Translation via Chrome Built-in Translator API
 * Zero cloud APIs or external network calls: gracefully reports availability
 * when Chrome's on-device Translator API is absent or a language pair is unsupported.
 */

export const TARGET_LANGUAGES = [
  { code: 'zh-Hant', label: 'Chinese (Traditional)' },
  { code: 'zh-Hans', label: 'Chinese (Simplified)' },
  { code: 'en', label: 'English' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'pt', label: 'Portuguese' },
];

const OCR_TO_BCP47 = {
  eng: 'en',
  jpn: 'ja',
  jpn_vert: 'ja',
  chi_tra: 'zh-Hant',
  chi_tra_vert: 'zh-Hant',
  chi_sim: 'zh-Hans',
  chi_sim_vert: 'zh-Hans',
  kor: 'ko',
  kor_vert: 'ko',
  deu: 'de',
  fra: 'fr',
  spa: 'es',
  por: 'pt',
  ita: 'it',
  nld: 'nl',
  rus: 'ru',
  ara: 'ar',
  hin: 'hi',
  vie: 'vi',
  tha: 'th',
};

export function ocrLangToBcp47(ocrLang) {
  const first = String(ocrLang || 'eng').split('+')[0].trim().toLowerCase();
  return OCR_TO_BCP47[first] || 'en';
}

export function detectTranslatorSupport(env = globalThis) {
  const api = env?.Translator;
  if (api && typeof api.availability === 'function' && typeof api.create === 'function') {
    return {
      supported: true,
      api: 'Translator',
      reason: 'Chrome Built-in on-device Translator API is available.',
    };
  }
  return {
    supported: false,
    api: 'none',
    reason:
      'Chrome Built-in Translator API is not available on this browser or device. It requires Chrome 138+ desktop with on-device translation enabled. FrameOCR never sends your text to cloud translation servers.',
  };
}

async function detectSourceLanguage(text, fallback, env) {
  const detectorApi = env?.LanguageDetector;
  if (!detectorApi || typeof detectorApi.create !== 'function') {
    return fallback;
  }
  let detector = null;
  try {
    if (typeof detectorApi.availability === 'function') {
      const avail = await detectorApi.availability();
      if (avail === 'unavailable') return fallback;
    }
    detector = await detectorApi.create();
    const results = await detector.detect(text);
    const best = Array.isArray(results) && results[0] ? results[0] : null;
    if (best?.detectedLanguage && (best.confidence ?? 0) >= 0.35) {
      return best.detectedLanguage;
    }
  } catch {
    // Fall back silently to OCR language mapping
  } finally {
    detector?.destroy?.();
  }
  return fallback;
}

export async function translateOnDevice(
  { text, sourceLanguage = 'auto', targetLanguage = 'zh-Hant', onProgress = null, createTimeoutMs = 4000 },
  env = globalThis
) {
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    return { ok: false, error: 'No text to translate.' };
  }

  const support = detectTranslatorSupport(env);
  if (!support.supported) {
    return { ok: false, unavailable: true, reason: support.reason };
  }

  let resolvedSource = sourceLanguage;
  if (!resolvedSource || resolvedSource === 'auto') {
    resolvedSource = await detectSourceLanguage(cleanText, 'en', env);
  }

  if (resolvedSource === targetLanguage) {
    return {
      ok: true,
      translatedText: cleanText,
      sourceLanguage: resolvedSource,
      targetLanguage,
      unchanged: true,
    };
  }

  let availability;
  try {
    availability = await env.Translator.availability({
      sourceLanguage: resolvedSource,
      targetLanguage,
    });
  } catch (err) {
    return {
      ok: false,
      unavailable: true,
      reason: `On-device translator could not check ${resolvedSource} → ${targetLanguage}: ${String(err?.message || err)}`,
    };
  }

  if (availability === 'unavailable') {
    return {
      ok: false,
      unavailable: true,
      reason: `The on-device language pair ${resolvedSource} → ${targetLanguage} is not supported on this device yet. FrameOCR never falls back to external cloud APIs.`,
    };
  }

  let translator = null;
  let timer = null;
  let rejectTimeout = null;
  const resetTimer = () => {
    if (createTimeoutMs > 0 && rejectTimeout) {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(rejectTimeout, createTimeoutMs);
    }
  };
  try {
    const createPromise = env.Translator.create({
      sourceLanguage: resolvedSource,
      targetLanguage,
      monitor(m) {
        if (m && typeof m.addEventListener === 'function') {
          m.addEventListener('downloadprogress', (evt) => {
            resetTimer();
            const loaded = typeof evt?.loaded === 'number' ? evt.loaded : 0;
            if (typeof onProgress === 'function') {
              onProgress(loaded);
            }
          });
        }
      },
    });

    if (availability !== 'available' && createTimeoutMs > 0) {
      // Prevent unhandled rejection if createPromise rejects after timeout wins the race
      createPromise.catch(() => {});
      const timeoutPromise = new Promise((_resolve, reject) => {
        rejectTimeout = () =>
          reject(
            new Error(
              `On-device translation model (${resolvedSource} → ${targetLanguage}) is downloadable but did not start downloading in time (offline or restricted browser). FrameOCR never sends your text to cloud servers.`
            )
          );
        timer = setTimeout(rejectTimeout, createTimeoutMs);
      });
      translator = await Promise.race([createPromise, timeoutPromise]);
    } else {
      translator = await createPromise;
    }

    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }

    const translatedText = await translator.translate(cleanText);
    return {
      ok: true,
      translatedText: String(translatedText || '').trim(),
      sourceLanguage: resolvedSource,
      targetLanguage,
      availability,
    };
  } catch (err) {
    return {
      ok: false,
      unavailable: availability !== 'available',
      reason: String(err?.message || err).includes('FrameOCR never sends')
        ? String(err.message || err)
        : `On-device translation unavailable: ${String(err?.message || err)}. FrameOCR never falls back to cloud APIs.`,
    };
  } finally {
    if (timer !== null) clearTimeout(timer);
    translator?.destroy?.();
  }
}
