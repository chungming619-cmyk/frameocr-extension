/**
 * FrameOCR — Shadow DOM Drag-Select Overlay & Instant Result Card
 * Bundled as IIFE for chrome.scripting.executeScript injection via activeTab.
 * Uses CSSStyleSheet / adoptedStyleSheets inside Shadow DOM so host-page CSS
 * never corrupts alignment or typography.
 */

import { clampFloatingCardPosition } from './core/crop-math.js';
import { applyTextCleanup, wrapAsMarkdownCodeBlock } from './core/text-cleanup.js';
import {
  TARGET_LANGUAGES,
  detectTranslatorSupport,
  ocrLangToBcp47,
  translateOnDevice,
} from './core/translator.js';
import { POLAR_CONFIG } from './core/licensing.js';

const HOST_ID = 'frameocr-shadow-host';
const MIN_DRAG_PX = 8;

const STYLES = `
:host {
  all: initial;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, sans-serif;
  color: #F4F5F7;
  font-size: 13px;
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
}
*, *::before, *::after {
  box-sizing: border-box;
  font-family: inherit;
}
.root {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483647;
}
.overlay {
  position: fixed;
  inset: 0;
  pointer-events: auto;
  cursor: crosshair;
  user-select: none;
  -webkit-user-select: none;
  touch-action: none;
}
.mask-svg {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  pointer-events: none;
}
.sel-box {
  position: fixed;
  border: 1.5px solid #38BDF8;
  box-shadow: 0 0 0 1px rgba(11, 13, 17, 0.78), 0 0 22px rgba(56, 189, 248, 0.24);
  pointer-events: none;
  display: none;
}
.corner {
  position: absolute;
  width: 9px;
  height: 9px;
  border: 2.5px solid #FFFFFF;
}
.corner.tl { top: -2px; left: -2px; border-right: 0; border-bottom: 0; }
.corner.tr { top: -2px; right: -2px; border-left: 0; border-bottom: 0; }
.corner.bl { bottom: -2px; left: -2px; border-right: 0; border-top: 0; }
.corner.br { bottom: -2px; right: -2px; border-left: 0; border-top: 0; }
.dim-pill {
  position: absolute;
  top: -26px;
  left: 0;
  background: rgba(11, 13, 17, 0.92);
  color: #E5E7EB;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 999px;
  padding: 2px 8px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
}
/* AIMRAN uv-nav-lens-capsule Precision Optical HUD */
.hud {
  position: fixed;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: nowrap;
  max-width: calc(100vw - 24px);
  padding: 6px 10px 6px 12px;
  background: rgba(11, 13, 17, 0.88);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 999px;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 14px 36px rgba(0, 0, 0, 0.58);
  pointer-events: auto;
  cursor: default;
  color: #F4F5F7;
  font-size: 12px;
}
.hud-brand {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 650;
  font-size: 12px;
  letter-spacing: -0.015em;
  color: #FFFFFF;
  white-space: nowrap;
}
.brand-mark {
  width: 18px;
  height: 18px;
  border-radius: 5px;
  background: #171B24;
  border: 1px solid rgba(255, 255, 255, 0.18);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.hud-sep {
  width: 1px;
  height: 15px;
  background: rgba(255, 255, 255, 0.12);
  flex-shrink: 0;
}
.hud-hint {
  color: #9CA3AF;
  font-size: 11px;
  white-space: nowrap;
}
.hud-select {
  appearance: none;
  -webkit-appearance: none;
  background: rgba(255, 255, 255, 0.06) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='11' height='11' viewBox='0 0 24 24' fill='none' stroke='%239CA3AF' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") no-repeat right 7px center;
  color: #F4F5F7;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 999px;
  padding: 4px 22px 4px 10px;
  font-size: 11px;
  font-weight: 500;
  outline: none;
  cursor: pointer;
}
.hud-select:focus {
  border-color: rgba(255, 255, 255, 0.34);
}
.quota-badge {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  padding: 3px 8px;
  border-radius: 999px;
  white-space: nowrap;
  background: rgba(255, 255, 255, 0.06);
  color: #D1D5DB;
  border: 1px solid rgba(255, 255, 255, 0.12);
}
.quota-badge.pro {
  background: rgba(255, 255, 255, 0.11);
  color: #F8FAFC;
  border-color: rgba(255, 255, 255, 0.24);
}
.quota-badge.empty {
  background: rgba(220, 38, 38, 0.14);
  color: #FCA5A5;
  border-color: rgba(248, 113, 113, 0.36);
}
/* AIMRAN uv-btn-pill-spring Tactile Buttons */
.btn {
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.13);
  background: rgba(255, 255, 255, 0.06);
  color: #E5E7EB;
  border-radius: 999px;
  padding: 5px 11px;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  white-space: nowrap;
  transition: background 0.14s ease, border-color 0.14s ease, transform 0.14s cubic-bezier(0.22, 1, 0.36, 1);
  text-decoration: none;
}
.btn:hover {
  background: rgba(255, 255, 255, 0.12);
  border-color: rgba(255, 255, 255, 0.24);
  color: #FFFFFF;
}
.btn:active:not(:disabled) {
  transform: scale(0.96);
}
.btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.btn-primary {
  background: #F5F6F8;
  border-color: #F5F6F8;
  color: #0B0D11;
  font-weight: 650;
}
.btn-primary:hover {
  background: #FFFFFF;
  border-color: #FFFFFF;
  color: #0B0D11;
}
.btn-ghost {
  background: transparent;
  border-color: rgba(255, 255, 255, 0.12);
  color: #9CA3AF;
}
.btn-ghost:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #FFFFFF;
}
.btn-sm {
  padding: 4px 9px;
  font-size: 11px;
}
/* AIMRAN lg-card Liquid Glass Floating Result Card */
.card {
  position: fixed;
  width: 432px;
  max-width: calc(100vw - 24px);
  max-height: calc(100vh - 28px);
  display: none;
  flex-direction: column;
  background:
    radial-gradient(ellipse at top left, rgba(255, 255, 255, 0.065), transparent 55%),
    rgba(12, 14, 19, 0.94);
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  border: 1px solid rgba(255, 255, 255, 0.15);
  border-radius: 16px;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.18),
    0 24px 60px rgba(0, 0, 0, 0.72);
  color: #F4F5F7;
  pointer-events: auto;
  overflow: hidden;
}
.card.visible {
  display: flex;
}
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 13px;
  background: rgba(255, 255, 255, 0.025);
  border-bottom: 1px solid rgba(255, 255, 255, 0.085);
  cursor: move;
  user-select: none;
}
.card-title-group {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.conf-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  background: rgba(255, 255, 255, 0.055);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #E5E7EB;
}
.conf-badge::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #4ADE80;
}
.conf-high::before { background: #22C55E; }
.conf-mid::before { background: #F59E0B; }
.conf-low::before { background: #EF4444; }
.meta-chip {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  color: #8B93A3;
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.09);
  padding: 2px 6px;
  border-radius: 5px;
  white-space: nowrap;
}
.close-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: #8B93A3;
  font-size: 17px;
  line-height: 1;
  width: 26px;
  height: 26px;
  border-radius: 999px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background 0.12s ease, color 0.12s ease;
}
.close-btn:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #FFFFFF;
}
.card-body {
  padding: 12px 13px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow-y: auto;
}
.progress-wrap {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 14px 4px;
}
.progress-label {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: #A1A9B8;
  display: flex;
  justify-content: space-between;
}
.progress-track {
  width: 100%;
  height: 4px;
  background: rgba(255, 255, 255, 0.09);
  border-radius: 999px;
  overflow: hidden;
}
.progress-fill {
  height: 100%;
  width: 10%;
  background: #F5F6F8;
  border-radius: 999px;
  transition: width 0.16s ease;
}
.mode-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.seg-group {
  display: inline-flex;
  background: rgba(0, 0, 0, 0.35);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 999px;
  padding: 2px;
  gap: 2px;
}
.seg-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: #8B93A3;
  font-size: 11px;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 999px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  transition: background 0.14s ease, color 0.14s ease;
}
.seg-btn:hover {
  color: #E5E7EB;
}
.seg-btn.active {
  background: rgba(255, 255, 255, 0.13);
  color: #FFFFFF;
}
.pro-tag {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 8.5px;
  font-weight: 600;
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.08);
  color: #A1A9B8;
  border: 1px solid rgba(255, 255, 255, 0.12);
  letter-spacing: 0.05em;
}
.seg-btn.active .pro-tag {
  color: #E5E7EB;
  border-color: rgba(255, 255, 255, 0.22);
}
.copied-pill {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  font-weight: 600;
  color: #4ADE80;
  display: none;
}
.copied-pill.visible {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.text-area {
  width: 100%;
  min-height: 106px;
  max-height: 220px;
  resize: vertical;
  background: rgba(6, 8, 12, 0.72);
  color: #F4F5F7;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 10px;
  padding: 10px 11px;
  font-size: 12.5px;
  line-height: 1.5;
  outline: none;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
}
.text-area.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
}
.text-area:focus {
  border-color: rgba(255, 255, 255, 0.28);
}
.actions-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.divider {
  height: 1px;
  background: rgba(255, 255, 255, 0.08);
}
.translate-box {
  display: flex;
  flex-direction: column;
  gap: 7px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.085);
  border-radius: 11px;
  padding: 9px 10px;
}
.translate-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}
.translate-title {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #8B93A3;
}
.translate-controls {
  display: flex;
  align-items: center;
  gap: 6px;
}
.info-note {
  font-size: 11px;
  line-height: 1.45;
  color: #A1A9B8;
  background: rgba(255, 255, 255, 0.035);
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-left: 2px solid #38BDF8;
  border-radius: 7px;
  padding: 7px 9px;
}
.error-note {
  font-size: 11px;
  line-height: 1.45;
  color: #FCA5A5;
  background: rgba(220, 38, 38, 0.1);
  border: 1px solid rgba(248, 113, 113, 0.3);
  border-radius: 7px;
  padding: 7px 9px;
}
.upgrade-drawer {
  display: none;
  flex-direction: column;
  gap: 8px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 10px;
  padding: 10px;
}
.upgrade-drawer.visible {
  display: flex;
}
.upgrade-drawer h4 {
  margin: 0;
  font-size: 12.5px;
  color: #F4F5F7;
}
.upgrade-drawer p {
  margin: 0;
  font-size: 11.5px;
  color: #A1A9B8;
}
.key-row {
  display: flex;
  gap: 6px;
}
.key-input {
  flex: 1;
  min-width: 0;
  background: rgba(6, 8, 12, 0.8);
  color: #F4F5F7;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 8px;
  padding: 6px 9px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  outline: none;
}
.key-input:focus {
  border-color: rgba(255, 255, 255, 0.4);
}
.card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  color: #707887;
  padding-top: 2px;
}
.hidden {
  display: none !important;
}
`;

function createBrandMark() {
  const wrap = document.createElement('span');
  wrap.className = 'brand-mark';
  wrap.innerHTML =
    '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="#F8FAFC" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M4 9V5h4M16 5h4v4M20 15v4h-4M8 19H4v-4"/>' +
    '<line x1="3" y1="12" x2="21" y2="12" stroke="#22D3EE" stroke-width="2.4"/>' +
    '</svg>';
  return wrap;
}

function attachStyles(shadow) {
  if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in shadow) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(STYLES);
      shadow.adoptedStyleSheets = [sheet];
      return;
    } catch {
      // Fallback to <style>
    }
  }
  const styleEl = document.createElement('style');
  styleEl.textContent = STYLES;
  shadow.appendChild(styleEl);
}

function copyToClipboard(text) {
  const str = String(text || '');
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    return navigator.clipboard.writeText(str).then(
      () => true,
      () => fallbackCopy(str)
    );
  }
  return Promise.resolve(fallbackCopy(str));
}

function fallbackCopy(str) {
  const ta = document.createElement('textarea');
  ta.value = str;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  ta.style.top = '0';
  document.documentElement.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

function sendBg(payload) {
  return chrome.runtime.sendMessage({ target: 'background', ...payload });
}

class FrameOcrOverlayController {
  constructor() {
    this.host = null;
    this.shadow = null;
    this.state = null;
    this.isSelecting = false;
    this.dragging = false;
    this.startPt = null;
    this.currentRect = null;
    this.lastOcr = null;
    this.activeMode = 'standard';
    this.messageListener = null;
    this.keyListener = null;
    this.cardDrag = null;
  }

  async initAndStart() {
    this.teardown();

    this.host = document.createElement('div');
    this.host.id = HOST_ID;
    this.host.setAttribute('style', 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;');
    this.shadow = this.host.attachShadow({ mode: 'open' });
    attachStyles(this.shadow);
    this.buildDom();
    document.documentElement.appendChild(this.host);

    this.messageListener = (msg) => {
      if (!msg || msg.target !== 'selection') return;
      if (msg.type === 'OCR_PROGRESS') {
        this.updateProgress(msg.status, msg.progress);
      }
    };
    chrome.runtime.onMessage.addListener(this.messageListener);

    this.keyListener = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.teardown();
      }
    };
    window.addEventListener('keydown', this.keyListener, true);

    try {
      const resp = await sendBg({ type: 'GET_CAPTURE_STATE' });
      if (resp && resp.ok) {
        this.state = resp;
        this.applyStateToHud();
      }
    } catch {
      // Keep default HUD controls even if state fetch is delayed
    }

    this.startSelectionMode();
  }

  buildDom() {
    const root = document.createElement('div');
    root.className = 'root';

    // 1. Fullscreen selection overlay + SVG cutout mask
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.setAttribute('data-frameocr', 'overlay');

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'mask-svg');
    svg.setAttribute('viewBox', `0 0 ${window.innerWidth} ${window.innerHeight}`);
    svg.setAttribute('preserveAspectRatio', 'none');

    const defs = document.createElementNS(svgNS, 'defs');
    const mask = document.createElementNS(svgNS, 'mask');
    mask.setAttribute('id', 'fo-cutout-mask');
    const bgRect = document.createElementNS(svgNS, 'rect');
    bgRect.setAttribute('x', '0');
    bgRect.setAttribute('y', '0');
    bgRect.setAttribute('width', '100%');
    bgRect.setAttribute('height', '100%');
    bgRect.setAttribute('fill', '#FFFFFF');
    const holeRect = document.createElementNS(svgNS, 'rect');
    holeRect.setAttribute('x', '0');
    holeRect.setAttribute('y', '0');
    holeRect.setAttribute('width', '0');
    holeRect.setAttribute('height', '0');
    holeRect.setAttribute('fill', '#000000');
    mask.appendChild(bgRect);
    mask.appendChild(holeRect);
    defs.appendChild(mask);
    svg.appendChild(defs);

    const scrim = document.createElementNS(svgNS, 'rect');
    scrim.setAttribute('x', '0');
    scrim.setAttribute('y', '0');
    scrim.setAttribute('width', '100%');
    scrim.setAttribute('height', '100%');
    scrim.setAttribute('fill', 'rgba(2, 6, 23, 0.42)');
    scrim.setAttribute('mask', 'url(#fo-cutout-mask)');
    svg.appendChild(scrim);
    overlay.appendChild(svg);

    const selBox = document.createElement('div');
    selBox.className = 'sel-box';
    selBox.setAttribute('data-frameocr', 'selection-box');
    for (const c of ['tl', 'tr', 'bl', 'br']) {
      const el = document.createElement('span');
      el.className = `corner ${c}`;
      selBox.appendChild(el);
    }
    const dimPill = document.createElement('span');
    dimPill.className = 'dim-pill';
    dimPill.textContent = '0 × 0 px';
    selBox.appendChild(dimPill);
    overlay.appendChild(selBox);

    // 2. Top-center HUD toolbar
    const hud = document.createElement('div');
    hud.className = 'hud';
    hud.setAttribute('data-frameocr', 'hud');
    hud.addEventListener('pointerdown', (e) => e.stopPropagation());
    hud.addEventListener('pointerup', (e) => e.stopPropagation());

    const brand = document.createElement('span');
    brand.className = 'hud-brand';
    brand.appendChild(createBrandMark());
    const brandText = document.createElement('span');
    brandText.textContent = 'FrameOCR';
    brand.appendChild(brandText);
    hud.appendChild(brand);

    const sep1 = document.createElement('span');
    sep1.className = 'hud-sep';
    hud.appendChild(sep1);

    const hint = document.createElement('span');
    hint.className = 'hud-hint';
    hint.textContent = 'Drag to select text · Esc to cancel';
    hud.appendChild(hint);

    const langSelect = document.createElement('select');
    langSelect.className = 'hud-select';
    langSelect.setAttribute('data-frameocr', 'hud-lang');
    langSelect.title = 'OCR language';
    const engOpt = document.createElement('option');
    engOpt.value = 'eng';
    engOpt.textContent = 'English (eng)';
    langSelect.appendChild(engOpt);
    langSelect.addEventListener('change', () => {
      sendBg({ type: 'UPDATE_SETTINGS', patch: { lang: langSelect.value } }).catch(() => {});
    });
    hud.appendChild(langSelect);

    const presetSelect = document.createElement('select');
    presetSelect.className = 'hud-select';
    presetSelect.setAttribute('data-frameocr', 'hud-preset');
    presetSelect.title = 'Image preprocessing preset';
    for (const [val, label] of [
      ['auto', 'Auto Contrast'],
      ['dark', 'Dark Video / Subtitles'],
      ['light', 'Light Document'],
      ['raw', 'Raw Pixels'],
    ]) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      presetSelect.appendChild(opt);
    }
    presetSelect.addEventListener('change', () => {
      sendBg({ type: 'UPDATE_SETTINGS', patch: { preset: presetSelect.value } }).catch(() => {});
    });
    hud.appendChild(presetSelect);

    const quotaBadge = document.createElement('span');
    quotaBadge.className = 'quota-badge';
    quotaBadge.setAttribute('data-frameocr', 'hud-quota');
    quotaBadge.textContent = 'Local OCR';
    hud.appendChild(quotaBadge);

    const dashBtn = document.createElement('button');
    dashBtn.type = 'button';
    dashBtn.className = 'btn btn-ghost btn-sm';
    dashBtn.textContent = 'Dashboard';
    dashBtn.addEventListener('click', () => {
      sendBg({ type: 'OPEN_DASHBOARD' }).catch(() => {});
      this.teardown();
    });
    hud.appendChild(dashBtn);

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-ghost btn-sm';
    cancelBtn.setAttribute('data-frameocr', 'cancel-btn');
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => this.teardown());
    hud.appendChild(cancelBtn);

    overlay.appendChild(hud);

    // 3. Floating Draggable Result Card
    const card = document.createElement('div');
    card.className = 'card';
    card.setAttribute('data-frameocr', 'result-card');

    const cardHeader = document.createElement('div');
    cardHeader.className = 'card-header';
    const titleGroup = document.createElement('div');
    titleGroup.className = 'card-title-group';
    titleGroup.appendChild(createBrandMark());
    const confBadge = document.createElement('span');
    confBadge.className = 'conf-badge conf-high';
    confBadge.setAttribute('data-frameocr', 'confidence-badge');
    confBadge.textContent = 'Ready';
    titleGroup.appendChild(confBadge);
    const metaChip = document.createElement('span');
    metaChip.className = 'meta-chip';
    metaChip.setAttribute('data-frameocr', 'meta-chip');
    metaChip.textContent = '100% local';
    titleGroup.appendChild(metaChip);
    cardHeader.appendChild(titleGroup);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'close-btn';
    closeBtn.setAttribute('aria-label', 'Close FrameOCR card');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    closeBtn.addEventListener('click', () => this.teardown());
    cardHeader.appendChild(closeBtn);
    card.appendChild(cardHeader);

    const cardBody = document.createElement('div');
    cardBody.className = 'card-body';

    // Progress panel
    const progressWrap = document.createElement('div');
    progressWrap.className = 'progress-wrap hidden';
    progressWrap.setAttribute('data-frameocr', 'progress-wrap');
    const progressLabel = document.createElement('div');
    progressLabel.className = 'progress-label';
    const progressStatus = document.createElement('span');
    progressStatus.setAttribute('data-frameocr', 'progress-status');
    progressStatus.textContent = 'Capturing region locally...';
    const progressPct = document.createElement('span');
    progressPct.setAttribute('data-frameocr', 'progress-pct');
    progressPct.textContent = '5%';
    progressLabel.appendChild(progressStatus);
    progressLabel.appendChild(progressPct);
    const progressTrack = document.createElement('div');
    progressTrack.className = 'progress-track';
    const progressFill = document.createElement('div');
    progressFill.className = 'progress-fill';
    progressFill.setAttribute('data-frameocr', 'progress-fill');
    progressTrack.appendChild(progressFill);
    progressWrap.appendChild(progressLabel);
    progressWrap.appendChild(progressTrack);
    cardBody.appendChild(progressWrap);

    // Error / Quota panel
    const errorWrap = document.createElement('div');
    errorWrap.className = 'error-note hidden';
    errorWrap.setAttribute('data-frameocr', 'error-note');
    cardBody.appendChild(errorWrap);

    // Results section
    const resultWrap = document.createElement('div');
    resultWrap.className = 'hidden';
    resultWrap.setAttribute('data-frameocr', 'result-wrap');
    resultWrap.style.display = 'flex';
    resultWrap.style.flexDirection = 'column';
    resultWrap.style.gap = '9px';

    const modeBar = document.createElement('div');
    modeBar.className = 'mode-bar';
    const segGroup = document.createElement('div');
    segGroup.className = 'seg-group';
    const modeButtons = {};
    for (const [mode, label, isPro] of [
      ['standard', 'Standard', false],
      ['code', 'Code', true],
      ['table', 'Table', true],
    ]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'seg-btn';
      btn.setAttribute('data-frameocr', `mode-${mode}`);
      btn.textContent = label;
      if (isPro) {
        const tag = document.createElement('span');
        tag.className = 'pro-tag';
        tag.textContent = 'PRO';
        btn.appendChild(tag);
      }
      btn.addEventListener('click', () => this.switchCleanupMode(mode));
      segGroup.appendChild(btn);
      modeButtons[mode] = btn;
    }
    modeBar.appendChild(segGroup);

    const copiedPill = document.createElement('span');
    copiedPill.className = 'copied-pill';
    copiedPill.setAttribute('data-frameocr', 'copied-pill');
    copiedPill.textContent = '✓ Copied';
    modeBar.appendChild(copiedPill);
    resultWrap.appendChild(modeBar);

    const textarea = document.createElement('textarea');
    textarea.className = 'text-area';
    textarea.setAttribute('data-frameocr', 'result-text');
    textarea.setAttribute('aria-label', 'Extracted OCR text');
    textarea.placeholder = 'No text detected in this region.';
    resultWrap.appendChild(textarea);

    const actionsRow = document.createElement('div');
    actionsRow.className = 'actions-row';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-primary';
    copyBtn.setAttribute('data-frameocr', 'copy-btn');
    copyBtn.textContent = 'Copy Text';
    copyBtn.addEventListener('click', async () => {
      await copyToClipboard(textarea.value);
      this.flashCopied('✓ Copied');
    });
    const copyMdBtn = document.createElement('button');
    copyMdBtn.type = 'button';
    copyMdBtn.className = 'btn';
    copyMdBtn.setAttribute('data-frameocr', 'copy-md-btn');
    copyMdBtn.textContent = 'Copy Markdown';
    copyMdBtn.addEventListener('click', async () => {
      const hintLang = this.activeMode === 'code' ? '' : 'text';
      await copyToClipboard(wrapAsMarkdownCodeBlock(textarea.value, hintLang));
      this.flashCopied('✓ Markdown copied');
    });
    const reselectBtn = document.createElement('button');
    reselectBtn.type = 'button';
    reselectBtn.className = 'btn btn-ghost';
    reselectBtn.textContent = 'Re-capture';
    reselectBtn.addEventListener('click', () => this.startSelectionMode());
    const openDashBtn = document.createElement('button');
    openDashBtn.type = 'button';
    openDashBtn.className = 'btn btn-ghost';
    openDashBtn.textContent = 'Dashboard';
    openDashBtn.addEventListener('click', () => {
      sendBg({ type: 'OPEN_DASHBOARD' }).catch(() => {});
    });
    actionsRow.appendChild(copyBtn);
    actionsRow.appendChild(copyMdBtn);
    actionsRow.appendChild(reselectBtn);
    actionsRow.appendChild(openDashBtn);
    resultWrap.appendChild(actionsRow);

    // On-device Translation section
    const translateBox = document.createElement('div');
    translateBox.className = 'translate-box';
    translateBox.setAttribute('data-frameocr', 'translate-box');
    const trHead = document.createElement('div');
    trHead.className = 'translate-head';
    const trTitle = document.createElement('span');
    trTitle.className = 'translate-title';
    trTitle.textContent = 'On-Device Translation (Chrome Built-in)';
    const trControls = document.createElement('div');
    trControls.className = 'translate-controls';
    const trTarget = document.createElement('select');
    trTarget.className = 'hud-select';
    trTarget.setAttribute('data-frameocr', 'translate-target');
    for (const lang of TARGET_LANGUAGES) {
      const opt = document.createElement('option');
      opt.value = lang.code;
      opt.textContent = lang.label;
      trTarget.appendChild(opt);
    }
    trTarget.addEventListener('change', () => {
      sendBg({ type: 'UPDATE_SETTINGS', patch: { translateTarget: trTarget.value } }).catch(() => {});
    });
    const trBtn = document.createElement('button');
    trBtn.type = 'button';
    trBtn.className = 'btn btn-sm';
    trBtn.setAttribute('data-frameocr', 'translate-btn');
    trBtn.textContent = 'Translate';
    trBtn.addEventListener('click', () => this.runTranslation());
    trControls.appendChild(trTarget);
    trControls.appendChild(trBtn);
    trHead.appendChild(trTitle);
    trHead.appendChild(trControls);
    translateBox.appendChild(trHead);

    const trStatus = document.createElement('div');
    trStatus.className = 'info-note hidden';
    trStatus.setAttribute('data-frameocr', 'translate-status');
    translateBox.appendChild(trStatus);

    const trOutWrap = document.createElement('div');
    trOutWrap.className = 'hidden';
    trOutWrap.setAttribute('data-frameocr', 'translate-out-wrap');
    trOutWrap.style.display = 'flex';
    trOutWrap.style.flexDirection = 'column';
    trOutWrap.style.gap = '6px';
    const trOut = document.createElement('textarea');
    trOut.className = 'text-area';
    trOut.style.minHeight = '64px';
    trOut.readOnly = true;
    trOut.setAttribute('data-frameocr', 'translate-out');
    const trCopyBtn = document.createElement('button');
    trCopyBtn.type = 'button';
    trCopyBtn.className = 'btn btn-sm';
    trCopyBtn.style.alignSelf = 'flex-start';
    trCopyBtn.textContent = 'Copy Translation';
    trCopyBtn.addEventListener('click', async () => {
      await copyToClipboard(trOut.value);
      this.flashCopied('✓ Translation copied');
    });
    trOutWrap.appendChild(trOut);
    trOutWrap.appendChild(trCopyBtn);
    translateBox.appendChild(trOutWrap);

    resultWrap.appendChild(translateBox);

    const cardFooter = document.createElement('div');
    cardFooter.className = 'card-footer';
    const footerQuota = document.createElement('span');
    footerQuota.setAttribute('data-frameocr', 'footer-quota');
    footerQuota.textContent = 'Zero upload · Processed locally';
    const footerTiming = document.createElement('span');
    footerTiming.setAttribute('data-frameocr', 'footer-timing');
    footerTiming.textContent = '';
    cardFooter.appendChild(footerQuota);
    cardFooter.appendChild(footerTiming);
    resultWrap.appendChild(cardFooter);

    cardBody.appendChild(resultWrap);

    // Inline Pro Upgrade / Quota Modal Drawer
    const upgradeDrawer = document.createElement('div');
    upgradeDrawer.className = 'upgrade-drawer';
    upgradeDrawer.setAttribute('data-frameocr', 'quota-modal');
    const upTitle = document.createElement('h4');
    upTitle.setAttribute('data-frameocr', 'upgrade-title');
    upTitle.textContent = 'Unlock FrameOCR Pro — $15 one-time (Early Bird)';
    const upDesc = document.createElement('p');
    upDesc.setAttribute('data-frameocr', 'upgrade-desc');
    upDesc.textContent =
      'Unlimited daily captures, local History log (Markdown/CSV/Anki export), Code & Table cleanup, Auto-copy, and local .traineddata language imports.';
    const keyRow = document.createElement('div');
    keyRow.className = 'key-row';
    const keyInput = document.createElement('input');
    keyInput.type = 'text';
    keyInput.className = 'key-input';
    keyInput.placeholder = 'Enter Polar.sh license key...';
    keyInput.setAttribute('data-frameocr', 'license-input');
    const activateBtn = document.createElement('button');
    activateBtn.type = 'button';
    activateBtn.className = 'btn btn-primary btn-sm';
    activateBtn.setAttribute('data-frameocr', 'activate-btn');
    activateBtn.textContent = 'Activate';
    activateBtn.addEventListener('click', () => this.activateLicenseInline());
    keyRow.appendChild(keyInput);
    keyRow.appendChild(activateBtn);

    const upActions = document.createElement('div');
    upActions.className = 'actions-row';
    const buyLink = document.createElement('a');
    buyLink.className = 'btn btn-sm';
    buyLink.href = POLAR_CONFIG.CHECKOUT_URL;
    buyLink.target = '_blank';
    buyLink.rel = 'noopener noreferrer';
    buyLink.textContent = 'Get Pro ($15 Lifetime)';
    const upMsg = document.createElement('span');
    upMsg.style.fontSize = '11px';
    upMsg.style.color = '#CBD5E1';
    upMsg.setAttribute('data-frameocr', 'upgrade-msg');
    upActions.appendChild(buyLink);
    upActions.appendChild(upMsg);

    upgradeDrawer.appendChild(upTitle);
    upgradeDrawer.appendChild(upDesc);
    upgradeDrawer.appendChild(keyRow);
    upgradeDrawer.appendChild(upActions);
    cardBody.appendChild(upgradeDrawer);

    card.appendChild(cardBody);
    root.appendChild(overlay);
    root.appendChild(card);
    this.shadow.appendChild(root);

    this.els = {
      overlay,
      svg,
      holeRect,
      selBox,
      dimPill,
      hud,
      langSelect,
      presetSelect,
      quotaBadge,
      card,
      cardHeader,
      confBadge,
      metaChip,
      progressWrap,
      progressStatus,
      progressPct,
      progressFill,
      errorWrap,
      resultWrap,
      modeButtons,
      copiedPill,
      textarea,
      trTarget,
      trBtn,
      trStatus,
      trOutWrap,
      trOut,
      footerQuota,
      footerTiming,
      upgradeDrawer,
      upTitle,
      upDesc,
      keyInput,
      activateBtn,
      buyLink,
      upMsg,
    };

    // Selection drag listeners
    overlay.addEventListener('pointerdown', (e) => this.onOverlayPointerDown(e));
    overlay.addEventListener('pointermove', (e) => this.onOverlayPointerMove(e));
    overlay.addEventListener('pointerup', (e) => this.onOverlayPointerUp(e));
    overlay.addEventListener('pointercancel', () => this.resetSelectionVisual());

    // Draggable result card header
    cardHeader.addEventListener('pointerdown', (e) => this.onCardDragStart(e));
    window.addEventListener('pointermove', (e) => this.onCardDragMove(e));
    window.addEventListener('pointerup', () => {
      this.cardDrag = null;
    });
  }

  applyStateToHud() {
    if (!this.state) return;
    const { licenseState, capabilities, usage, settings, installedLanguages, checkoutUrl } = this.state;

    // Language select
    this.els.langSelect.innerHTML = '';
    const langs = Array.isArray(installedLanguages) && installedLanguages.length
      ? installedLanguages
      : [{ code: 'eng', label: 'English' }];
    for (const lang of langs) {
      const opt = document.createElement('option');
      opt.value = lang.code;
      opt.textContent = lang.builtIn || lang.code === 'eng' ? `${lang.label} (${lang.code})` : `${lang.label} (${lang.code})`;
      if (!capabilities?.allowCustomLanguages && lang.code !== 'eng') {
        opt.disabled = true;
        opt.textContent += ' [PRO]';
      }
      this.els.langSelect.appendChild(opt);
    }
    this.els.langSelect.value = settings?.lang || 'eng';
    this.els.presetSelect.value = settings?.preset || 'auto';
    this.els.trTarget.value = settings?.translateTarget || 'zh-Hant';
    if (checkoutUrl) this.els.buyLink.href = checkoutUrl;

    if (licenseState?.active && licenseState?.tier === 'pro') {
      this.els.quotaBadge.textContent = 'PRO · Unlimited';
      this.els.quotaBadge.className = 'quota-badge pro';
    } else {
      const remaining = Math.max(0, usage?.remaining ?? 10);
      this.els.quotaBadge.textContent = `${remaining}/${usage?.limit ?? 10} left today`;
      this.els.quotaBadge.className = remaining === 0 ? 'quota-badge empty' : 'quota-badge';
    }
  }

  startSelectionMode() {
    this.isSelecting = true;
    this.els.card.classList.remove('visible');
    this.els.overlay.style.display = 'block';
    this.els.hud.style.display = 'flex';
    this.els.svg.setAttribute('viewBox', `0 0 ${window.innerWidth} ${window.innerHeight}`);
    this.resetSelectionVisual();
  }

  resetSelectionVisual() {
    this.dragging = false;
    this.startPt = null;
    this.currentRect = null;
    this.els.selBox.style.display = 'none';
    this.els.holeRect.setAttribute('width', '0');
    this.els.holeRect.setAttribute('height', '0');
  }

  onOverlayPointerDown(e) {
    if (!this.isSelecting || e.button !== 0) return;
    e.preventDefault();
    this.dragging = true;
    this.startPt = { x: e.clientX, y: e.clientY };
    this.currentRect = { x: e.clientX, y: e.clientY, width: 0, height: 0 };
    try {
      this.els.overlay.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  }

  onOverlayPointerMove(e) {
    if (!this.dragging || !this.startPt) return;
    const x0 = Math.min(this.startPt.x, e.clientX);
    const y0 = Math.min(this.startPt.y, e.clientY);
    const w = Math.abs(e.clientX - this.startPt.x);
    const h = Math.abs(e.clientY - this.startPt.y);
    this.currentRect = { x: x0, y: y0, width: w, height: h };

    this.els.selBox.style.display = 'block';
    this.els.selBox.style.left = `${x0}px`;
    this.els.selBox.style.top = `${y0}px`;
    this.els.selBox.style.width = `${w}px`;
    this.els.selBox.style.height = `${h}px`;
    this.els.dimPill.textContent = `${Math.round(w)} × ${Math.round(h)} px`;

    this.els.holeRect.setAttribute('x', String(x0));
    this.els.holeRect.setAttribute('y', String(y0));
    this.els.holeRect.setAttribute('width', String(w));
    this.els.holeRect.setAttribute('height', String(h));
  }

  async onOverlayPointerUp(e) {
    if (!this.dragging) return;
    this.dragging = false;
    try {
      this.els.overlay.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    const rect = this.currentRect;
    if (!rect || rect.width < MIN_DRAG_PX || rect.height < MIN_DRAG_PX) {
      this.resetSelectionVisual();
      return;
    }

    this.isSelecting = false;

    // Hide selection overlay + HUD and wait two animation frames so captureVisibleTab
    // captures the clean unobstructed underlying page/video frame.
    this.els.overlay.style.display = 'none';
    this.els.hud.style.display = 'none';
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    const vv = window.visualViewport;
    const viewport = {
      width: window.innerWidth,
      height: window.innerHeight,
      devicePixelRatio: window.devicePixelRatio || 1,
      visualScale: vv?.scale || 1,
      visualOffsetLeft: vv?.offsetLeft || 0,
      visualOffsetTop: vv?.offsetTop || 0,
      visualWidth: vv?.width || window.innerWidth,
      visualHeight: vv?.height || window.innerHeight,
    };

    this.showLoadingCard(rect);

    try {
      const resp = await sendBg({
        type: 'CAPTURE_AND_OCR',
        rect,
        viewport,
        lang: this.els.langSelect.value || 'eng',
        preset: this.els.presetSelect.value || 'auto',
      });

      if (!resp || !resp.ok) {
        if (resp?.code === 'DAILY_LIMIT_REACHED') {
          this.showQuotaLimitCard(resp);
        } else {
          this.showErrorCard(resp?.error || 'Local OCR failed. Please try another region.');
        }
        return;
      }

      this.lastOcr = resp;
      this.state = {
        ...(this.state || {}),
        licenseState: resp.licenseState,
        capabilities: resp.capabilities,
        usage: resp.usage,
      };
      this.applyStateToHud();
      this.showResultCard(resp);
    } catch (err) {
      this.showErrorCard(`OCR error: ${String(err?.message || err)}`);
    }
  }

  positionCard(anchorRect) {
    const pos = clampFloatingCardPosition(
      anchorRect,
      { width: 440, height: 420 },
      { width: window.innerWidth, height: window.innerHeight }
    );
    this.els.card.style.left = `${pos.left}px`;
    this.els.card.style.top = `${pos.top}px`;
  }

  showLoadingCard(anchorRect) {
    this.positionCard(anchorRect);
    this.els.card.classList.add('visible');
    this.els.progressWrap.classList.remove('hidden');
    this.els.errorWrap.classList.add('hidden');
    this.els.resultWrap.classList.add('hidden');
    this.els.upgradeDrawer.classList.remove('visible');
    this.els.confBadge.textContent = 'Running OCR…';
    this.els.confBadge.className = 'conf-badge conf-mid';
    this.els.metaChip.textContent = `${this.els.langSelect.value || 'eng'} · local`;
    this.updateProgress('capturing viewport', 0.08);
  }

  updateProgress(status, progress) {
    const pct = Math.max(5, Math.min(100, Math.round((Number(progress) || 0) * 100)));
    this.els.progressStatus.textContent = status ? `${status}…` : 'Processing locally…';
    this.els.progressPct.textContent = `${pct}%`;
    this.els.progressFill.style.width = `${pct}%`;
  }

  showErrorCard(message) {
    this.els.card.classList.add('visible');
    this.els.progressWrap.classList.add('hidden');
    this.els.resultWrap.classList.add('hidden');
    this.els.upgradeDrawer.classList.remove('visible');
    this.els.errorWrap.classList.remove('hidden');
    this.els.errorWrap.textContent = message;
    this.els.confBadge.textContent = 'Capture Error';
    this.els.confBadge.className = 'conf-badge conf-low';
  }

  showQuotaLimitCard(resp) {
    this.els.card.classList.add('visible');
    this.els.progressWrap.classList.add('hidden');
    this.els.resultWrap.classList.add('hidden');
    this.els.errorWrap.classList.add('hidden');
    this.els.confBadge.textContent = 'Daily Cap Reached';
    this.els.confBadge.className = 'conf-badge conf-mid';
    this.els.metaChip.textContent = `${resp.usage?.count ?? 10}/${resp.usage?.limit ?? 10} today`;
    this.els.upTitle.textContent = 'Free Daily Limit Reached (10/10 today)';
    this.els.upDesc.textContent =
      'Your 10 free local OCR captures reset automatically at local midnight. Or unlock FrameOCR Pro for $15 one-time (Early Bird) to get unlimited captures, History + Anki export, Table/Code cleanup, Auto-copy, and custom local languages.';
    if (resp.checkoutUrl) this.els.buyLink.href = resp.checkoutUrl;
    this.els.upgradeDrawer.classList.add('visible');
  }

  showResultCard(resp) {
    this.els.card.classList.add('visible');
    this.els.progressWrap.classList.add('hidden');
    this.els.errorWrap.classList.add('hidden');
    this.els.upgradeDrawer.classList.remove('visible');
    this.els.resultWrap.classList.remove('hidden');
    this.els.trStatus.classList.add('hidden');
    this.els.trOutWrap.classList.add('hidden');
    this.els.trOut.value = '';

    const conf = Math.round(Number(resp.confidence) || 0);
    this.els.confBadge.textContent = `${conf}% OCR confidence`;
    this.els.confBadge.className =
      conf >= 82 ? 'conf-badge conf-high' : conf >= 60 ? 'conf-badge conf-mid' : 'conf-badge conf-low';

    const invTag = resp.inverted ? ' · dark-inverted' : '';
    this.els.metaChip.textContent = `${resp.lang}${invTag}`;

    this.activeMode = resp.cleanupMode || 'standard';
    this.updateModeButtons();
    this.els.textarea.value = resp.text || '';
    this.els.textarea.classList.toggle('mono', this.activeMode !== 'standard');

    const isPro = Boolean(resp.licenseState?.active && resp.licenseState?.tier === 'pro');
    this.els.footerQuota.textContent = isPro
      ? 'PRO · Zero upload · Saved to local History'
      : `${resp.usage?.remaining ?? 0}/${resp.usage?.limit ?? 10} free captures left today · Zero upload`;
    this.els.footerTiming.textContent = resp.timings?.totalMs ? `${resp.timings.totalMs} ms` : '';

    if (resp.autoCopy && resp.text) {
      copyToClipboard(resp.text).then((ok) => {
        if (ok) this.flashCopied('✓ Auto-copied');
      });
    }
  }

  updateModeButtons() {
    for (const [mode, btn] of Object.entries(this.els.modeButtons)) {
      btn.classList.toggle('active', mode === this.activeMode);
    }
  }

  switchCleanupMode(mode) {
    if (!this.lastOcr) return;
    const isPro = Boolean(this.state?.capabilities?.allowTableCodeCleanup);
    if (mode !== 'standard' && !isPro) {
      this.els.upTitle.textContent = 'Table & Code Cleanup is a Pro Feature';
      this.els.upDesc.textContent =
        'Unlock FrameOCR Pro ($15 one-time Early Bird) for bounding-box indentation repair, Excel/Sheets TSV table formatting, unlimited captures, local History, Auto-copy, and custom languages.';
      this.els.upgradeDrawer.classList.add('visible');
      return;
    }

    this.activeMode = mode;
    this.updateModeButtons();
    const cleaned = applyTextCleanup(this.lastOcr.rawText, this.lastOcr.words, mode);
    this.els.textarea.value = cleaned;
    this.els.textarea.classList.toggle('mono', mode !== 'standard');
    sendBg({ type: 'UPDATE_SETTINGS', patch: { cleanupMode: mode } }).catch(() => {});
  }

  flashCopied(label) {
    this.els.copiedPill.textContent = label;
    this.els.copiedPill.classList.add('visible');
    clearTimeout(this._copyTimer);
    this._copyTimer = setTimeout(() => {
      this.els.copiedPill.classList.remove('visible');
    }, 2200);
  }

  async runTranslation() {
    const text = this.els.textarea.value.trim();
    if (!text) return;
    const targetLanguage = this.els.trTarget.value || 'zh-Hant';
    const sourceLanguage = ocrLangToBcp47(this.lastOcr?.lang || 'eng');

    this.els.trBtn.disabled = true;
    this.els.trBtn.textContent = 'Checking…';
    this.els.trStatus.classList.remove('hidden');
    this.els.trStatus.textContent = 'Checking Chrome Built-in on-device Translator…';
    this.els.trOutWrap.classList.add('hidden');

    try {
      let res;
      if (detectTranslatorSupport(globalThis).supported) {
        res = await translateOnDevice({
          text,
          sourceLanguage,
          targetLanguage,
          onProgress: (loaded) => {
            this.els.trStatus.classList.remove('hidden');
            this.els.trStatus.textContent = `Preparing on-device model (${Math.round(loaded * 100)}%)…`;
          },
        });
      } else {
        // Retry inside extension offscreen context in case host page is non-HTTPS
        res = await sendBg({
          type: 'OFFSCREEN_TRANSLATE',
          text,
          sourceLanguage,
          targetLanguage,
        });
      }

      if (res && res.ok) {
        this.els.trOut.value = res.translatedText || '';
        this.els.trOutWrap.classList.remove('hidden');
        this.els.trStatus.classList.add('hidden');
        if (this.lastOcr?.historyEntryId && res.translatedText) {
          sendBg({
            type: 'SAVE_TRANSLATION_HISTORY',
            historyEntryId: this.lastOcr.historyEntryId,
            translatedText: res.translatedText,
            translationTarget: targetLanguage,
          }).catch(() => {});
        }
      } else {
        this.els.trStatus.classList.remove('hidden');
        this.els.trStatus.textContent =
          res?.reason ||
          'Chrome Built-in Translator API is not available on this device. FrameOCR never sends text to cloud APIs.';
      }
    } catch (err) {
      this.els.trStatus.classList.remove('hidden');
      this.els.trStatus.textContent = `On-device translation unavailable: ${String(err?.message || err)}`;
    } finally {
      this.els.trBtn.disabled = false;
      this.els.trBtn.textContent = 'Translate';
    }
  }

  async activateLicenseInline() {
    const key = this.els.keyInput.value.trim();
    if (!key) {
      this.els.upMsg.textContent = 'Enter a license key first.';
      return;
    }
    this.els.activateBtn.disabled = true;
    this.els.upMsg.textContent = 'Validating via api.polar.sh…';
    try {
      const resp = await sendBg({ type: 'UNLOCK_LICENSE', key });
      if (resp && resp.ok) {
        this.state = resp.captureState || this.state;
        this.applyStateToHud();
        this.els.upMsg.textContent = 'Pro unlocked!';
        this.els.upgradeDrawer.classList.remove('visible');
        if (this.lastOcr) {
          this.showResultCard({
            ...this.lastOcr,
            licenseState: this.state?.licenseState,
            capabilities: this.state?.capabilities,
          });
        } else {
          this.startSelectionMode();
        }
      } else {
        this.els.upMsg.textContent = resp?.error || 'Could not validate license key.';
      }
    } catch (err) {
      this.els.upMsg.textContent = String(err?.message || err);
    } finally {
      this.els.activateBtn.disabled = false;
    }
  }

  onCardDragStart(e) {
    if (e.button !== 0) return;
    const rect = this.els.card.getBoundingClientRect();
    this.cardDrag = {
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
    };
  }

  onCardDragMove(e) {
    if (!this.cardDrag) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = this.els.card.getBoundingClientRect();
    const left = Math.max(8, Math.min(vw - rect.width - 8, e.clientX - this.cardDrag.offsetX));
    const top = Math.max(8, Math.min(vh - rect.height - 8, e.clientY - this.cardDrag.offsetY));
    this.els.card.style.left = `${Math.round(left)}px`;
    this.els.card.style.top = `${Math.round(top)}px`;
  }

  teardown() {
    this.isSelecting = false;
    this.dragging = false;
    if (this.messageListener) {
      chrome.runtime.onMessage.removeListener(this.messageListener);
      this.messageListener = null;
    }
    if (this.keyListener) {
      window.removeEventListener('keydown', this.keyListener, true);
      this.keyListener = null;
    }
    clearTimeout(this._copyTimer);
    if (this.host && this.host.parentNode) {
      this.host.parentNode.removeChild(this.host);
    }
    const stale = document.getElementById(HOST_ID);
    if (stale && stale.parentNode) {
      stale.parentNode.removeChild(stale);
    }
    this.host = null;
    this.shadow = null;
  }
}

if (window.__frameOcrController && typeof window.__frameOcrController.teardown === 'function') {
  window.__frameOcrController.teardown();
}
const controller = new FrameOcrOverlayController();
window.__frameOcrController = controller;
controller.initAndStart();
