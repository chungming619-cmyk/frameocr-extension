/**
 * FrameOCR — Local Dashboard Controller
 * Manages History Log (MD/CSV/Anki export), Local IndexedDB Language Pack import,
 * Capture Settings, and Polar.sh Pro Licensing.
 */

import {
  clearHistory,
  deleteHistoryEntry,
  exportHistoryAsAnkiTsv,
  exportHistoryAsCsv,
  exportHistoryAsMarkdown,
  getHistory,
  searchHistory,
} from './core/history.js';
import {
  deleteLanguagePack,
  importLanguagePack,
  listInstalledLanguagePacks,
} from './core/langpacks.js';
import { TARGET_LANGUAGES, detectTranslatorSupport } from './core/translator.js';
import { POLAR_CONFIG } from './core/licensing.js';

let appState = null;
let allHistory = [];

function sendBg(payload) {
  return chrome.runtime.sendMessage({ target: 'background', ...payload });
}

function formatBytes(n) {
  if (!n) return 'Bundled';
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function downloadTextFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function setStatus(el, msg, kind = '') {
  el.textContent = msg || '';
  el.className = kind ? `status-msg ${kind}` : 'status-msg';
}

function switchTab(tabName) {
  for (const btn of document.querySelectorAll('.tab')) {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  }
  for (const panel of document.querySelectorAll('.panel')) {
    panel.classList.toggle('active', panel.id === `panel-${tabName}`);
  }
}

async function refreshState() {
  const resp = await sendBg({ type: 'GET_CAPTURE_STATE' });
  if (resp && resp.ok) {
    appState = resp;
  }
  renderHeaderAndLicense();
  await renderLanguages();
  renderSettings();
  await renderHistory();
}

function renderHeaderAndLicense() {
  if (!appState) return;
  const { licenseState, usage, checkoutUrl } = appState;
  const isPro = Boolean(licenseState?.active && licenseState?.tier === 'pro');

  const tierBadge = document.getElementById('tier-badge');
  if (isPro) {
    tierBadge.textContent = 'PRO · Lifetime Unlimited';
    tierBadge.className = 'badge badge-pro';
  } else {
    tierBadge.textContent = `Free · ${usage?.count ?? 0}/${usage?.limit ?? 10} today`;
    tierBadge.className = 'badge badge-free';
  }

  const usageSummary = document.getElementById('usage-summary');
  const usageBar = document.getElementById('usage-bar');
  const usageNote = document.getElementById('usage-note');
  if (isPro) {
    usageSummary.textContent = 'Unlimited local OCR captures';
    usageBar.style.width = '100%';
    usageNote.textContent = `Pro active · ${usage?.count ?? 0} captures recorded today.`;
  } else {
    const count = usage?.count ?? 0;
    const limit = usage?.limit ?? 10;
    usageSummary.textContent = `${count} / ${limit} free captures today`;
    usageBar.style.width = `${Math.min(100, Math.round((count / limit) * 100))}%`;
    usageNote.textContent = `${Math.max(0, limit - count)} remaining today. Resets at local midnight (${usage?.date || 'today'}).`;
  }

  const box = document.getElementById('license-state-box');
  const btnRev = document.getElementById('btn-revalidate-license');
  const btnDeact = document.getElementById('btn-deactivate-license');
  const buyLink = document.getElementById('checkout-link');
  buyLink.href = checkoutUrl || POLAR_CONFIG.CHECKOUT_URL;

  if (isPro) {
    const grace = licenseState.graceEndsAt
      ? ` · Offline grace through ${new Date(licenseState.graceEndsAt).toLocaleDateString()}`
      : '';
    box.textContent = `Pro Active (${licenseState.displayKey || 'Verified'})${grace}`;
    box.className = 'license-box pro';
    btnRev.classList.remove('hidden');
    btnDeact.classList.remove('hidden');
  } else if (licenseState?.status === 'grace_expired') {
    box.textContent = 'Offline grace window expired (30 days). Re-validate to restore Pro.';
    box.className = 'license-box';
    btnRev.classList.remove('hidden');
    btnDeact.classList.remove('hidden');
  } else {
    box.textContent = 'Free Tier active — 10 captures/day, English OCR, floating result card.';
    box.className = 'license-box';
    btnRev.classList.add('hidden');
    btnDeact.classList.add('hidden');
  }
}

async function renderHistory() {
  const isPro = Boolean(appState?.capabilities?.allowHistory);
  const lock = document.getElementById('history-free-lock');
  const controls = document.getElementById('history-controls');
  const listEl = document.getElementById('history-list');
  const exportBtns = ['btn-export-md', 'btn-export-csv', 'btn-export-anki', 'btn-clear-history'];

  lock.classList.toggle('hidden', isPro);
  controls.classList.toggle('hidden', !isPro);
  for (const id of exportBtns) {
    document.getElementById(id).disabled = !isPro;
  }

  if (!isPro) {
    listEl.innerHTML = '';
    return;
  }

  allHistory = await getHistory();
  const langFilter = document.getElementById('history-lang-filter');
  const prevLang = langFilter.value || 'all';
  const langs = [...new Set(allHistory.map((e) => e.lang).filter(Boolean))].sort();
  langFilter.innerHTML = '<option value="all">All languages</option>';
  for (const code of langs) {
    const opt = document.createElement('option');
    opt.value = code;
    opt.textContent = code;
    langFilter.appendChild(opt);
  }
  langFilter.value = langs.includes(prevLang) ? prevLang : 'all';

  renderFilteredHistory();
}

function getFilteredHistory() {
  return searchHistory(allHistory, {
    query: document.getElementById('history-search').value,
    lang: document.getElementById('history-lang-filter').value,
    mode: document.getElementById('history-mode-filter').value,
  });
}

function renderFilteredHistory() {
  const listEl = document.getElementById('history-list');
  const filtered = getFilteredHistory();
  listEl.innerHTML = '';

  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = allHistory.length
      ? 'No history entries match your search filter.'
      : 'No OCR captures saved yet. Press Alt+Shift+O on any page, video frame, or canvas to capture text.';
    listEl.appendChild(empty);
    return;
  }

  for (const entry of filtered) {
    const item = document.createElement('article');
    item.className = 'history-item';

    const head = document.createElement('div');
    head.className = 'history-item-head';
    const meta = document.createElement('div');
    meta.className = 'history-meta';
    const ts = document.createElement('span');
    ts.textContent = new Date(entry.timestamp).toLocaleString();
    const langChip = document.createElement('span');
    langChip.className = 'chip';
    langChip.textContent = entry.lang;
    const confChip = document.createElement('span');
    confChip.className = 'chip';
    confChip.textContent = `${Math.round(entry.confidence || 0)}% conf`;
    const modeChip = document.createElement('span');
    modeChip.className = 'chip';
    modeChip.textContent = entry.cleanupMode;
    meta.appendChild(ts);
    meta.appendChild(langChip);
    meta.appendChild(confChip);
    meta.appendChild(modeChip);
    if (entry.pageHost) {
      const hostChip = document.createElement('span');
      hostChip.textContent = entry.pageHost;
      meta.appendChild(hostChip);
    }

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '6px';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-sm';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', () => {
      navigator.clipboard?.writeText(entry.text).catch(() => {});
      copyBtn.textContent = 'Copied!';
      setTimeout(() => {
        copyBtn.textContent = 'Copy';
      }, 1500);
    });
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-sm btn-danger';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', async () => {
      await deleteHistoryEntry(entry.id);
      await renderHistory();
    });
    actions.appendChild(copyBtn);
    actions.appendChild(delBtn);

    head.appendChild(meta);
    head.appendChild(actions);
    item.appendChild(head);

    const textPre = document.createElement('pre');
    textPre.className = 'history-text';
    textPre.textContent = entry.text;
    item.appendChild(textPre);

    if (entry.translatedText) {
      const trDiv = document.createElement('div');
      trDiv.className = 'history-tr';
      trDiv.textContent = `Translation (${entry.translationTarget || 'on-device'}): ${entry.translatedText}`;
      item.appendChild(trDiv);
    }

    listEl.appendChild(item);
  }
}

async function renderLanguages() {
  const isPro = Boolean(appState?.capabilities?.allowCustomLanguages);
  const packs = await listInstalledLanguagePacks();
  const listEl = document.getElementById('lang-list');
  listEl.innerHTML = '';

  for (const pack of packs) {
    const row = document.createElement('div');
    row.className = 'lang-row';
    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = `${pack.label} (${pack.code})`;
    const sub = document.createElement('div');
    sub.className = 'muted';
    sub.textContent = pack.builtIn
      ? 'Bundled locally inside extension package'
      : `IndexedDB · ${pack.filename} · ${formatBytes(pack.sizeBytes)}`;
    info.appendChild(title);
    info.appendChild(sub);
    row.appendChild(info);

    if (pack.builtIn) {
      const tag = document.createElement('span');
      tag.className = 'chip';
      tag.textContent = 'Built-in';
      row.appendChild(tag);
    } else {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-sm btn-danger';
      delBtn.textContent = 'Remove';
      delBtn.addEventListener('click', async () => {
        await deleteLanguagePack(pack.code);
        await refreshState();
      });
      row.appendChild(delBtn);
    }

    listEl.appendChild(row);
  }

  document.getElementById('lang-free-lock').classList.toggle('hidden', isPro);
  document.getElementById('lang-import-area').classList.toggle('hidden', !isPro);
}

function renderSettings() {
  if (!appState) return;
  const { settings, capabilities, installedLanguages } = appState;
  const isPro = Boolean(capabilities?.tier === 'pro');

  const langSel = document.getElementById('set-lang');
  langSel.innerHTML = '';
  for (const pack of installedLanguages || [{ code: 'eng', label: 'English', builtIn: true }]) {
    const opt = document.createElement('option');
    opt.value = pack.code;
    opt.textContent = `${pack.label} (${pack.code})`;
    if (!capabilities?.allowCustomLanguages && pack.code !== 'eng') {
      opt.disabled = true;
      opt.textContent += ' [PRO]';
    }
    langSel.appendChild(opt);
  }
  langSel.value = settings?.lang || 'eng';
  document.getElementById('set-preset').value = settings?.preset || 'auto';

  const cleanSel = document.getElementById('set-cleanup');
  for (const opt of cleanSel.options) {
    if (opt.value !== 'standard') opt.disabled = !isPro;
  }
  cleanSel.value = settings?.cleanupMode || 'standard';

  const trSel = document.getElementById('set-translate-target');
  if (!trSel.options.length) {
    for (const t of TARGET_LANGUAGES) {
      const opt = document.createElement('option');
      opt.value = t.code;
      opt.textContent = t.label;
      trSel.appendChild(opt);
    }
  }
  trSel.value = settings?.translateTarget || 'zh-Hant';

  const autoCopy = document.getElementById('set-autocopy');
  autoCopy.checked = Boolean(settings?.autoCopy);
  autoCopy.disabled = !capabilities?.allowAutoCopy;

  document.getElementById('set-save-host').checked = settings?.savePageHost !== false;

  const support = detectTranslatorSupport(globalThis);
  const statusEl = document.getElementById('translator-support-status');
  setStatus(statusEl, support.reason, support.supported ? 'ok' : '');
}

async function handleLanguageFiles(files) {
  const statusEl = document.getElementById('lang-status');
  if (!appState?.capabilities?.allowCustomLanguages) {
    setStatus(statusEl, 'Custom language import requires FrameOCR Pro.', 'err');
    return;
  }
  if (!files || !files.length) return;

  for (const file of files) {
    setStatus(statusEl, `Importing ${file.name} locally into IndexedDB…`);
    const buf = await file.arrayBuffer();
    const res = await importLanguagePack(file.name, buf);
    if (!res.ok) {
      setStatus(statusEl, res.error, 'err');
      return;
    }
    setStatus(
      statusEl,
      `Imported ${res.pack.label} (${res.pack.code}, ${formatBytes(res.pack.sizeBytes)}) into local IndexedDB.`,
      'ok'
    );
  }
  await refreshState();
}

function wireEvents() {
  for (const btn of document.querySelectorAll('.tab')) {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  }
  for (const btn of document.querySelectorAll('[data-goto-tab]')) {
    btn.addEventListener('click', () => switchTab(btn.dataset.gotoTab));
  }

  // History filters & exports
  document.getElementById('history-search').addEventListener('input', renderFilteredHistory);
  document.getElementById('history-lang-filter').addEventListener('change', renderFilteredHistory);
  document.getElementById('history-mode-filter').addEventListener('change', renderFilteredHistory);

  document.getElementById('btn-export-md').addEventListener('click', () => {
    downloadTextFile('frameocr-history.md', exportHistoryAsMarkdown(getFilteredHistory()), 'text/markdown;charset=utf-8');
  });
  document.getElementById('btn-export-csv').addEventListener('click', () => {
    downloadTextFile('frameocr-history.csv', exportHistoryAsCsv(getFilteredHistory()), 'text/csv;charset=utf-8');
  });
  document.getElementById('btn-export-anki').addEventListener('click', () => {
    downloadTextFile('frameocr-anki.tsv', exportHistoryAsAnkiTsv(getFilteredHistory()), 'text/tab-separated-values;charset=utf-8');
  });
  document.getElementById('btn-clear-history').addEventListener('click', async () => {
    await clearHistory();
    await renderHistory();
  });

  // Local language pack import
  const fileInput = document.getElementById('lang-file-input');
  const dropzone = document.getElementById('lang-import-area');
  document.getElementById('btn-pick-lang').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => handleLanguageFiles(fileInput.files));
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    handleLanguageFiles(e.dataTransfer?.files);
  });

  // Settings persistence
  const updateSetting = (patch) => {
    sendBg({ type: 'UPDATE_SETTINGS', patch }).then(() => refreshState()).catch(() => {});
  };
  document.getElementById('set-lang').addEventListener('change', (e) => updateSetting({ lang: e.target.value }));
  document.getElementById('set-preset').addEventListener('change', (e) => updateSetting({ preset: e.target.value }));
  document.getElementById('set-cleanup').addEventListener('change', (e) => updateSetting({ cleanupMode: e.target.value }));
  document.getElementById('set-translate-target').addEventListener('change', (e) =>
    updateSetting({ translateTarget: e.target.value })
  );
  document.getElementById('set-autocopy').addEventListener('change', (e) =>
    updateSetting({ autoCopy: e.target.checked })
  );
  document.getElementById('set-save-host').addEventListener('change', (e) =>
    updateSetting({ savePageHost: e.target.checked })
  );

  // Licensing
  const licMsg = document.getElementById('license-msg');
  document.getElementById('btn-activate-license').addEventListener('click', async () => {
    const key = document.getElementById('license-key-input').value.trim();
    if (!key) {
      setStatus(licMsg, 'Please enter your Polar.sh license key.', 'err');
      return;
    }
    setStatus(licMsg, 'Validating license key with api.polar.sh…');
    const resp = await sendBg({ type: 'UNLOCK_LICENSE', key });
    if (resp && resp.ok) {
      document.getElementById('license-key-input').value = '';
      appState = resp.captureState || appState;
      setStatus(licMsg, 'FrameOCR Pro lifetime license activated!', 'ok');
      await refreshState();
    } else {
      setStatus(licMsg, resp?.error || 'Could not validate license key.', 'err');
    }
  });

  document.getElementById('btn-revalidate-license').addEventListener('click', async () => {
    setStatus(licMsg, 'Re-validating stored license…');
    const resp = await sendBg({ type: 'REVALIDATE_LICENSE' });
    appState = resp?.captureState || appState;
    if (resp && resp.ok) {
      setStatus(licMsg, 'License confirmed active.', 'ok');
    } else {
      setStatus(licMsg, resp?.error || 'Could not re-validate license.', 'err');
    }
    await refreshState();
  });

  document.getElementById('btn-deactivate-license').addEventListener('click', async () => {
    setStatus(licMsg, 'Deactivating license on this browser…');
    const resp = await sendBg({ type: 'DEACTIVATE_LICENSE' });
    appState = resp?.captureState || appState;
    setStatus(licMsg, resp?.remoteError ? `Cleared locally (${resp.remoteError}).` : 'License deactivated locally.', 'ok');
    await refreshState();
  });
}

async function init() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('notice') === 'restricted') {
    const banner = document.getElementById('notice-banner');
    banner.textContent =
      'Chrome restricts extensions from running on internal pages (chrome://, Chrome Web Store, or empty tabs). Switch to any regular website, YouTube lecture, or PDF tab and press Alt+Shift+O.';
    banner.classList.remove('hidden');
  }

  const hashTab = window.location.hash.replace('#', '');
  if (['history', 'languages', 'settings', 'license'].includes(hashTab)) {
    switchTab(hashTab);
  }

  wireEvents();
  await refreshState();
}

init();
