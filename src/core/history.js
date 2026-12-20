/**
 * FrameOCR — Local OCR History Log & Export Formatters (Pro Feature)
 * Stores text + metadata ONLY in chrome.storage.local (zero screenshot pixels).
 */

const HISTORY_STORAGE_KEY = 'frameocr_history_v1';
const MAX_HISTORY_ENTRIES = 500;

function hasChromeStorage() {
  return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
}

const memoryFallback = new Map();

async function storageGet(key) {
  if (hasChromeStorage()) {
    const res = await chrome.storage.local.get(key);
    return res[key] ?? null;
  }
  return memoryFallback.get(key) ?? null;
}

async function storageSet(key, value) {
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [key]: value });
    return;
  }
  memoryFallback.set(key, value);
}

async function storageRemove(key) {
  if (hasChromeStorage()) {
    await chrome.storage.local.remove(key);
    return;
  }
  memoryFallback.delete(key);
}

function makeId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `fo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function getHistory() {
  const raw = await storageGet(HISTORY_STORAGE_KEY);
  return Array.isArray(raw) ? raw : [];
}

export async function addHistoryEntry(entry = {}) {
  const list = await getHistory();
  const normalized = {
    id: entry.id || makeId(),
    timestamp: entry.timestamp || new Date().toISOString(),
    text: String(entry.text || '').trim(),
    translatedText: entry.translatedText ? String(entry.translatedText).trim() : '',
    translationTarget: entry.translationTarget ? String(entry.translationTarget).trim() : '',
    confidence: typeof entry.confidence === 'number' ? Math.round(entry.confidence * 10) / 10 : 0,
    lang: String(entry.lang || 'eng'),
    cleanupMode: String(entry.cleanupMode || 'standard'),
    pageTitle: String(entry.pageTitle || '').slice(0, 180),
    pageHost: String(entry.pageHost || '').slice(0, 120),
  };

  if (!normalized.text) return null;

  const updated = [normalized, ...list].slice(0, MAX_HISTORY_ENTRIES);
  await storageSet(HISTORY_STORAGE_KEY, updated);
  return normalized;
}

export async function updateHistoryEntryTranslation(id, translatedText, translationTarget) {
  if (!id) return false;
  const list = await getHistory();
  const idx = list.findIndex((item) => item.id === id);
  if (idx === -1) return false;
  list[idx] = {
    ...list[idx],
    translatedText: String(translatedText || '').trim(),
    translationTarget: String(translationTarget || '').trim(),
  };
  await storageSet(HISTORY_STORAGE_KEY, list);
  return true;
}

export async function deleteHistoryEntry(id) {
  const list = await getHistory();
  const next = list.filter((item) => item.id !== id);
  await storageSet(HISTORY_STORAGE_KEY, next);
  return next;
}

export async function clearHistory() {
  await storageRemove(HISTORY_STORAGE_KEY);
}

export function searchHistory(entries = [], filters = {}) {
  const query = String(filters.query || '').trim().toLowerCase();
  const lang = String(filters.lang || '').trim().toLowerCase();
  const mode = String(filters.mode || '').trim().toLowerCase();

  return entries.filter((entry) => {
    if (lang && lang !== 'all' && String(entry.lang || '').toLowerCase() !== lang) {
      return false;
    }
    if (mode && mode !== 'all' && String(entry.cleanupMode || '').toLowerCase() !== mode) {
      return false;
    }
    if (query) {
      const hay = [
        entry.text,
        entry.translatedText,
        entry.pageTitle,
        entry.pageHost,
        entry.lang,
        entry.cleanupMode,
      ]
        .join('\n')
        .toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

function csvEscape(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function ankiField(value) {
  return String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\t/g, '    ')
    .replace(/\n+/g, ' / ')
    .trim();
}

export function exportHistoryAsMarkdown(entries = []) {
  const lines = [
    '# FrameOCR Export',
    '',
    `Exported ${entries.length} capture${entries.length === 1 ? '' : 's'} on ${new Date().toISOString()}`,
    '',
  ];

  for (const entry of entries) {
    const source = entry.pageHost || entry.pageTitle || 'Local capture';
    const fence = String(entry.text || '').includes('```') ? '````' : '```';
    lines.push(`## ${entry.timestamp} — ${source}`);
    lines.push(
      `- **Language:** \`${entry.lang}\` · **Confidence:** \`${Math.round(entry.confidence || 0)}%\` · **Mode:** \`${entry.cleanupMode}\``
    );
    lines.push('');
    lines.push(fence);
    lines.push(entry.text || '');
    lines.push(fence);
    if (entry.translatedText) {
      lines.push('');
      lines.push(`**Translation (${entry.translationTarget || 'on-device'}):**`);
      lines.push('');
      lines.push(`> ${entry.translatedText.replace(/\n/g, '\n> ')}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function exportHistoryAsCsv(entries = []) {
  const header = ['Timestamp', 'Language', 'Confidence', 'Mode', 'Source', 'Text', 'Translation'].join(',');
  const rows = entries.map((entry) =>
    [
      csvEscape(entry.timestamp),
      csvEscape(entry.lang),
      csvEscape(`${Math.round(entry.confidence || 0)}%`),
      csvEscape(entry.cleanupMode),
      csvEscape(entry.pageHost || entry.pageTitle || ''),
      csvEscape(entry.text),
      csvEscape(entry.translatedText || ''),
    ].join(',')
  );
  return [header, ...rows].join('\n');
}

/**
 * Export as Anki-importable UTF-8 TSV with explicit header directives.
 * Note: uses #html:false and single-line safe escaping so cards import cleanly.
 */
export function exportHistoryAsAnkiTsv(entries = []) {
  const header = ['#separator:tab', '#html:false', '#tags column:3'];
  const rows = entries.map((entry) => {
    const front = ankiField(entry.text);
    const back = entry.translatedText
      ? ankiField(entry.translatedText)
      : ankiField(
          `${entry.pageTitle || entry.pageHost || 'Captured text'} (${Math.round(entry.confidence || 0)}% confidence)`
        );
    const safeLang = String(entry.lang || 'eng').replace(/[^a-z0-9_+-]/gi, '');
    const tags = `frameocr ${safeLang || 'eng'}`;
    return `${front}\t${back}\t${tags}`;
  });
  return [...header, ...rows].join('\n');
}
