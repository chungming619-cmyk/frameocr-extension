/**
 * FrameOCR — Local Custom Language Pack (.traineddata / .traineddata.gz) Manager (Pro)
 *
 * Zero remote downloads: users select their own local Tesseract traineddata files
 * and FrameOCR stores the decompressed Uint8Array inside IndexedDB ('keyval-store'/'keyval')
 * under key 'frameocr-lang/<code>.traineddata', matching tesseract.js v6's idb-keyval cache.
 */

export const LANGPACK_CACHE_PREFIX = 'frameocr-lang';
const LANGPACK_META_KEY = 'frameocr_langpacks_meta_v1';
const IDB_NAME = 'keyval-store';
const IDB_STORE = 'keyval';
const MIN_BYTES = 1024;
const MAX_BYTES = 64 * 1024 * 1024;

export const KNOWN_LANGUAGE_LABELS = {
  eng: 'English',
  jpn: 'Japanese',
  jpn_vert: 'Japanese (Vertical)',
  chi_tra: 'Chinese (Traditional)',
  chi_tra_vert: 'Chinese (Traditional, Vertical)',
  chi_sim: 'Chinese (Simplified)',
  chi_sim_vert: 'Chinese (Simplified, Vertical)',
  kor: 'Korean',
  kor_vert: 'Korean (Vertical)',
  deu: 'German',
  fra: 'French',
  spa: 'Spanish',
  por: 'Portuguese',
  ita: 'Italian',
  nld: 'Dutch',
  pol: 'Polish',
  rus: 'Russian',
  ukr: 'Ukrainian',
  ara: 'Arabic',
  hin: 'Hindi',
  vie: 'Vietnamese',
  tha: 'Thai',
  ind: 'Indonesian',
  tur: 'Turkish',
  swe: 'Swedish',
  dan: 'Danish',
  nor: 'Norwegian',
  fin: 'Finnish',
  ces: 'Czech',
  ell: 'Greek',
  heb: 'Hebrew',
};

function hasChromeStorage() {
  return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
}

const memoryMeta = new Map();

async function metaGet() {
  if (hasChromeStorage()) {
    const res = await chrome.storage.local.get(LANGPACK_META_KEY);
    return Array.isArray(res[LANGPACK_META_KEY]) ? res[LANGPACK_META_KEY] : [];
  }
  return memoryMeta.get(LANGPACK_META_KEY) || [];
}

async function metaSet(list) {
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [LANGPACK_META_KEY]: list });
    return;
  }
  memoryMeta.set(LANGPACK_META_KEY, list);
}

export function getIdbKeyForLanguage(code) {
  return `${LANGPACK_CACHE_PREFIX}/${String(code || '').toLowerCase()}.traineddata`;
}

/**
 * Validate and parse a local .traineddata or .traineddata.gz filename.
 * Rejects path separators and invalid characters.
 */
export function parseTraineddataFilename(filename) {
  const raw = String(filename || '').trim();
  if (!raw || /[\\/]/.test(raw) || raw.includes('..')) {
    return { ok: false, error: 'Invalid filename. Select a plain .traineddata or .traineddata.gz file.' };
  }

  const match = raw.match(/^([a-z]{2,4}(?:_[a-z]{2,8})?)\.traineddata(\.gz)?$/i);
  if (!match) {
    return {
      ok: false,
      error: 'Filename must look like "jpn.traineddata", "chi_tra.traineddata.gz", or "kor.traineddata.gz".',
    };
  }

  const code = match[1].toLowerCase();
  const isGzip = Boolean(match[2]);
  return {
    ok: true,
    code,
    isGzip,
    label: KNOWN_LANGUAGE_LABELS[code] || code.toUpperCase(),
  };
}

export function isGzipBytes(bytes) {
  return bytes && bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export function validateTraineddataBytes(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  if (arr.byteLength < MIN_BYTES) {
    return { ok: false, error: `File is too small (${arr.byteLength} bytes) to be a valid Tesseract traineddata file.` };
  }
  if (arr.byteLength > MAX_BYTES) {
    return {
      ok: false,
      error: `File exceeds the 64 MB local import safety limit (${(arr.byteLength / (1024 * 1024)).toFixed(1)} MB).`,
    };
  }
  return { ok: true, gzipped: isGzipBytes(arr), sizeBytes: arr.byteLength };
}

/**
 * Decompress gzip bytes locally using Chrome's native DecompressionStream
 * (with optional Node zlib fallback injected or detected for unit tests).
 */
export async function gunzipIfNeeded(inputBytes, nodeGunzipFn = null) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  if (!isGzipBytes(bytes)) {
    return bytes;
  }

  if (typeof DecompressionStream === 'function') {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  }

  if (typeof nodeGunzipFn === 'function') {
    const out = nodeGunzipFn(bytes);
    return out instanceof Uint8Array ? out : new Uint8Array(out);
  }

  throw new Error('Gzip decompression is not available in this runtime. Please import an uncompressed .traineddata file.');
}

function openKeyvalDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB keyval-store'));
  });
}

async function idbSet(key, value) {
  const db = await openKeyvalDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to write language pack to IndexedDB'));
    });
  } finally {
    db.close();
  }
}

async function idbGet(key) {
  const db = await openKeyvalDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to read language pack from IndexedDB'));
    });
  } finally {
    db.close();
  }
}

async function idbDelete(key) {
  const db = await openKeyvalDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to delete language pack from IndexedDB'));
    });
  } finally {
    db.close();
  }
}

export async function hasCustomLanguageInIdb(code) {
  try {
    const val = await idbGet(getIdbKeyForLanguage(code));
    return val instanceof Uint8Array || val instanceof ArrayBuffer || Boolean(val?.byteLength);
  } catch {
    return false;
  }
}

export async function listInstalledLanguagePacks() {
  const builtIn = {
    code: 'eng',
    label: 'English',
    builtIn: true,
    filename: 'eng.traineddata.gz',
    sizeBytes: null,
    importedAt: null,
  };
  const custom = await metaGet();
  return [builtIn, ...custom.filter((item) => item && item.code && item.code !== 'eng')];
}

export async function importLanguagePack(filename, arrayBuffer) {
  const parsed = parseTraineddataFilename(filename);
  if (!parsed.ok) return parsed;
  if (parsed.code === 'eng') {
    return { ok: false, error: 'English (eng) is already bundled locally inside FrameOCR.' };
  }

  const rawBytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer || 0);
  const check = validateTraineddataBytes(rawBytes);
  if (!check.ok) return check;

  let unpacked;
  try {
    unpacked = await gunzipIfNeeded(rawBytes);
  } catch (err) {
    return { ok: false, error: `Could not decompress gzipped language pack: ${String(err?.message || err)}` };
  }

  const unpackedCheck = validateTraineddataBytes(unpacked);
  if (!unpackedCheck.ok) return unpackedCheck;

  const idbKey = getIdbKeyForLanguage(parsed.code);
  await idbSet(idbKey, unpacked);

  const meta = await metaGet();
  const entry = {
    code: parsed.code,
    label: parsed.label,
    builtIn: false,
    filename: String(filename).trim(),
    sizeBytes: unpacked.byteLength,
    importedAt: new Date().toISOString(),
  };
  const next = [...meta.filter((x) => x.code !== parsed.code), entry].sort((a, b) =>
    a.code.localeCompare(b.code)
  );
  await metaSet(next);

  return { ok: true, pack: entry };
}

export async function deleteLanguagePack(code) {
  const normalized = String(code || '').trim().toLowerCase();
  if (!normalized || normalized === 'eng') {
    return { ok: false, error: 'The built-in English language pack cannot be removed.' };
  }
  await idbDelete(getIdbKeyForLanguage(normalized)).catch(() => {});
  const meta = await metaGet();
  await metaSet(meta.filter((x) => x.code !== normalized));
  return { ok: true };
}
