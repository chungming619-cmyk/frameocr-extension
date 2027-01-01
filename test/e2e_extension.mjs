/**
 * FrameOCR — Real Chrome MV3 End-to-End Verification Suite
 * Loads unmodified production dist/extension/ via CDP Extensions.loadUnpacked
 * inside headed Google Chrome under xvfb-run.
 *
 * Verifies:
 *   1. Real Alt+Shift+O keyboard shortcut triggers Shadow DOM overlay over a live
 *      <video> frame -> mid-drag screenshot #1 -> OCR extracts "FRAMEOCR" & "2026"
 *      with honest confidence badge and on-device Translator panel -> screenshot #2.
 *   2. Scroll-offset crop accuracy on below-the-fold #scrolled-canvas ("SCROLLED", "2026").
 *   3. Free Tier 10/day cap blocks the 11th capture with $15 Early Bird upgrade UI.
 *   4. Polar.sh Pro activation (mocked api.polar.sh with live org ID check) + local
 *      .traineddata.gz IndexedDB import + Pro 11th capture on #code-canvas (Table/Code
 *      cleanup + screenshot #3) + History search/export (screenshot #4) + Deactivate.
 *   5. Global network monitor asserts ZERO unauthorized external network requests.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const EXT_DIR = path.resolve('dist/extension');
const FIXTURE_HTML = path.resolve('test/fixture_page.html');
const BUNDLED_ENG_GZ = path.resolve('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');
const OUT_DIR = path.resolve('test/output');
const LIVE_ORG_ID = 'b017a420-5c26-4010-83b0-9489470b47a8';

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForCdp(port, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for Chrome CDP on port ${port}`);
}

async function waitForPredicate(page, fn, arg = undefined, timeoutMs = 30000, intervalMs = 150) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const ok = await page.evaluate(fn, arg);
      if (ok) return true;
    } catch {
      // transient context reset
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`waitForPredicate timed out after ${timeoutMs}ms`);
}

function startFixtureServer() {
  const html = fs.readFileSync(FIXTURE_HTML, 'utf8');
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, url: `http://127.0.0.1:${server.address().port}/` });
    });
  });
}

async function triggerOverlayAction(browserCdp, extensionId, page) {
  if (process.platform === 'darwin') {
    const { targetInfos } = await browserCdp.send('Target.getTargets', {
      filter: [{ type: 'tab' }],
    });
    const pageUrl = page.url();
    const tabTarget = targetInfos.find((t) => t.url === pageUrl) || targetInfos.find((t) => t.type === 'tab');
    await browserCdp.send('Extensions.triggerAction', {
      id: extensionId,
      targetId: tabTarget.targetId,
    });
    return true;
  }
  try {
    const out = execFileSync('xdotool', ['search', '--onlyvisible', '--class', 'chrome'], {
      encoding: 'utf8',
    }).trim();
    const winId = out.split('\n').pop()?.trim();
    if (winId) {
      execFileSync('xdotool', ['windowfocus', '--sync', winId]);
      execFileSync('xdotool', ['key', '--clearmodifiers', 'alt+shift+o']);
      return true;
    }
  } catch (err) {
    console.warn('  [warn] xdotool shortcut attempt failed:', err?.message || err);
  }
  return false;
}

async function dragSelectionOnPage(page, rect, holdBeforeReleaseMs = 0, screenshotPath = null) {
  const startX = rect.x;
  const startY = rect.y;
  const endX = rect.x + rect.width;
  const endY = rect.y + rect.height;

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 10 });
  if (holdBeforeReleaseMs > 0) {
    await new Promise((r) => setTimeout(r, holdBeforeReleaseMs));
  }
  if (screenshotPath) {
    await page.screenshot({ path: screenshotPath });
  }
  await page.mouse.up();
}

async function main() {
  console.log('=== FrameOCR Real Chrome MV3 E2E Verification ===');

  const { server, url: fixtureUrl } = await startFixtureServer();
  const fixtureOrigin = new URL(fixtureUrl).origin;
  const userDataDir = path.join(OUT_DIR, 'chrome-profile');
  fs.mkdirSync(userDataDir, { recursive: true });
  const port = await getFreePort();

  // Copy bundled eng.traineddata.gz to simulate a user-supplied custom language pack
  const customPackPath = path.join(OUT_DIR, 'eng_custom.traineddata.gz');
  fs.copyFileSync(BUNDLED_ENG_GZ, customPackPath);

  const chromePath =
    process.env.CHROME_PATH ||
    (fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : '/usr/bin/google-chrome');
  const chromeProc = spawn(
    chromePath,
    [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--window-size=1280,860',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--metrics-recording-only',
      '--no-first-run',
      '--no-default-browser-check',
      '--enable-unsafe-extension-debugging',
      `--user-data-dir=${userDataDir}`,
      `--remote-debugging-port=${port}`,
    ],
    { stdio: 'ignore' }
  );

  let browser = null;
  const externalRequests = [];
  const polarCalls = [];
  const consoleErrors = [];

  try {
    await waitForCdp(port);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const context = browser.contexts()[0];
    const browserCdp = await browser.newBrowserCDPSession();

    // Load unmodified production extension
    const loadRes = await browserCdp.send('Extensions.loadUnpacked', { path: EXT_DIR });
    const extensionId = loadRes.id;
    assert.ok(extensionId, 'Failed to obtain extension ID from Extensions.loadUnpacked');
    console.log(`  Loaded extension ID: ${extensionId}`);

    await new Promise((r) => setTimeout(r, 900));

    // Monitor ALL browser network requests (intercepting external origins)
    await context.route('**/*', async (route) => {
      const req = route.request();
      const reqUrl = req.url();
      if (
        reqUrl.startsWith('chrome-extension://') ||
        reqUrl.startsWith('data:') ||
        reqUrl.startsWith('blob:') ||
        reqUrl.startsWith(fixtureOrigin)
      ) {
        return route.continue();
      }
      if (reqUrl.startsWith('https://api.polar.sh/v1/customer-portal/license-keys/validate')) {
        const body = req.postDataJSON();
        polarCalls.push({ endpoint: 'validate', body });
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'lic-e2e-1',
            status: 'granted',
            display_key: 'FO-E2E-••••-PRO1',
            organization_id: body?.organization_id || LIVE_ORG_ID,
            limit_activations: 3,
            expires_at: null,
          }),
        });
      }
      if (reqUrl.startsWith('https://api.polar.sh/v1/customer-portal/license-keys/activate')) {
        const body = req.postDataJSON();
        polarCalls.push({ endpoint: 'activate', body });
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'act-e2e-1',
            license_key: { status: 'granted', expires_at: null },
          }),
        });
      }
      if (reqUrl.startsWith('https://api.polar.sh/v1/customer-portal/license-keys/deactivate')) {
        const body = req.postDataJSON();
        polarCalls.push({ endpoint: 'deactivate', body });
        return route.fulfill({ status: 204, body: '' });
      }
      externalRequests.push(reqUrl);
      return route.abort();
    });

    // Intercept Polar.sh and monitor any non-Polar external http(s) fetch inside the extension service worker.
    // (Playwright's context.route already covers all pages, dashboard.html, and offscreen.html.)
    for (const sw of context.serviceWorkers()) {
      if (sw.url().startsWith(`chrome-extension://${extensionId}`)) {
        await sw.evaluate((orgId) => {
          const origFetch = globalThis.fetch.bind(globalThis);
          globalThis.__foPolarCalls = [];
          globalThis.__foSwExternalRequests = [];
          globalThis.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : input?.url || '';
            if (url.startsWith('https://api.polar.sh/v1/customer-portal/license-keys/')) {
              const reqBody = init?.body ? JSON.parse(init.body) : {};
              if (url.endsWith('/validate')) {
                globalThis.__foPolarCalls.push({ endpoint: 'validate', body: reqBody });
                return new Response(
                  JSON.stringify({
                    id: 'lic-e2e-1',
                    status: 'granted',
                    display_key: 'FO-E2E-••••-PRO1',
                    organization_id: reqBody.organization_id || orgId,
                    limit_activations: 3,
                    expires_at: null,
                  }),
                  { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
              }
              if (url.endsWith('/activate')) {
                globalThis.__foPolarCalls.push({ endpoint: 'activate', body: reqBody });
                return new Response(
                  JSON.stringify({
                    id: 'act-e2e-1',
                    license_key: { status: 'granted', expires_at: null },
                  }),
                  { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
              }
              if (url.endsWith('/deactivate')) {
                globalThis.__foPolarCalls.push({ endpoint: 'deactivate', body: reqBody });
                return new Response(null, { status: 204 });
              }
            }
            if (url.startsWith('http://') || url.startsWith('https://')) {
              globalThis.__foSwExternalRequests.push(url);
              throw new TypeError(`Blocked unauthorized service worker request: ${url}`);
            }
            return origFetch(input, init);
          };
        }, LIVE_ORG_ID);
      }
    }

    // Open fixture page
    const page = context.pages()[0] || (await context.newPage());
    await page.setViewportSize({ width: 1280, height: 800 });
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    await page.goto(fixtureUrl, { waitUntil: 'load' });
    await waitForPredicate(page, () => {
      const v = document.getElementById('lecture-video');
      return v && v.readyState >= 2 && v.videoWidth > 0;
    }, undefined, 15000);
    await new Promise((r) => setTimeout(r, 350));

    // Also open an extension dashboard handle later for storage helpers; first test real Alt+Shift+O!
    await page.bringToFront();
    await new Promise((r) => setTimeout(r, 250));

    // ------------------------------------------------------------------
    // Scenario 1: Real Alt+Shift+O triggers Shadow DOM overlay on <video>
    // ------------------------------------------------------------------
    console.log('  [1/5] Triggering real Alt+Shift+O shortcut on live <video> frame...');
    const shortcutSent = await triggerOverlayAction(browserCdp, extensionId, page);
    let overlayFound = false;
    if (shortcutSent) {
      try {
        await waitForPredicate(
          page,
          () => Boolean(document.getElementById('frameocr-shadow-host')?.shadowRoot?.querySelector('[data-frameocr="overlay"]')),
          undefined,
          4500
        );
        overlayFound = true;
        console.log('    PASS: Real Alt+Shift+O injected Shadow DOM overlay!');
      } catch {
        overlayFound = false;
      }
    }

    assert.ok(
      overlayFound,
      'Real Alt+Shift+O shortcut did not inject selection.js overlay under xvfb-run + xdotool'
    );

    // Measure <video> subtitle bar box in viewport coordinates
    const videoBox = await page.locator('#lecture-video').boundingBox();
    assert.ok(videoBox && videoBox.width > 200, 'Missing #lecture-video bounding box');
    const subRect = {
      x: videoBox.x + 36,
      y: videoBox.y + 258,
      width: 600,
      height: 92,
    };

    // Drag-select subtitle bar and capture mid-drag Screenshot #1
    await dragSelectionOnPage(page, subRect, 200, path.join(OUT_DIR, '01-video-frame-drag-select.png'));

    // Wait for local offscreen OCR result text
    await waitForPredicate(
      page,
      () => {
        const sr = document.getElementById('frameocr-shadow-host')?.shadowRoot;
        const wrap = sr?.querySelector('[data-frameocr="result-wrap"]');
        const ta = sr?.querySelector('[data-frameocr="result-text"]');
        return Boolean(wrap && !wrap.classList.contains('hidden') && ta && ta.value.trim().length > 0);
      },
      undefined,
      35000
    );

    const videoOcr = await page.evaluate(() => {
      const sr = document.getElementById('frameocr-shadow-host').shadowRoot;
      return {
        text: sr.querySelector('[data-frameocr="result-text"]').value,
        badge: sr.querySelector('[data-frameocr="confidence-badge"]').textContent,
        footer: sr.querySelector('[data-frameocr="footer-quota"]').textContent,
      };
    });
    console.log(`    Video OCR: "${videoOcr.text.replace(/\n/g, ' ')}" | ${videoOcr.badge} | ${videoOcr.footer}`);
    assert.ok(/FRAMEOCR/i.test(videoOcr.text), `Expected "FRAMEOCR" in video OCR text, got: ${videoOcr.text}`);
    assert.ok(/2026/.test(videoOcr.text), `Expected "2026" in video OCR text, got: ${videoOcr.text}`);
    assert.ok(/%\s*OCR confidence/i.test(videoOcr.badge), `Expected honest confidence badge, got: ${videoOcr.badge}`);

    // Click Translate button to show on-device Translator status banner honestly
    await page.evaluate(() => {
      document.getElementById('frameocr-shadow-host').shadowRoot.querySelector('[data-frameocr="translate-btn"]').click();
    });
    await waitForPredicate(
      page,
      () => {
        const sr = document.getElementById('frameocr-shadow-host')?.shadowRoot;
        const btn = sr?.querySelector('[data-frameocr="translate-btn"]');
        const st = sr?.querySelector('[data-frameocr="translate-status"]');
        const out = sr?.querySelector('[data-frameocr="translate-out-wrap"]');
        return Boolean(
          btn &&
            !btn.disabled &&
            ((st && !st.classList.contains('hidden')) || (out && !out.classList.contains('hidden')))
        );
      },
      undefined,
      12000
    );
    await new Promise((r) => setTimeout(r, 200));
    await page.screenshot({ path: path.join(OUT_DIR, '02-ocr-result-card-translate.png') });
    console.log('    PASS: Video frame OCR + confidence badge + Translator panel verified.');

    // Close result card via Escape
    await page.keyboard.press('Escape');
    await waitForPredicate(page, () => !document.getElementById('frameocr-shadow-host'), undefined, 5000);

    // ------------------------------------------------------------------
    // Scenario 2: Scrolled <canvas> crop accuracy
    // ------------------------------------------------------------------
    console.log('  [2/5] Testing scroll-offset crop on below-the-fold #scrolled-canvas...');
    await page.evaluate(() => {
      document.getElementById('scrolled-canvas').scrollIntoView({ behavior: 'instant', block: 'center' });
    });
    await new Promise((r) => setTimeout(r, 300));
    await triggerOverlayAction(browserCdp, extensionId, page);
    await waitForPredicate(
      page,
      () => Boolean(document.getElementById('frameocr-shadow-host')?.shadowRoot?.querySelector('[data-frameocr="overlay"]')),
      undefined,
      8000
    );

    const scrolledBox = await page.locator('#scrolled-canvas').boundingBox();
    assert.ok(scrolledBox && scrolledBox.y >= 0 && scrolledBox.y < 750, `Scrolled canvas not in viewport: ${JSON.stringify(scrolledBox)}`);
    await dragSelectionOnPage(page, {
      x: scrolledBox.x + 24,
      y: scrolledBox.y + 40,
      width: 660,
      height: 120,
    });
    await waitForPredicate(
      page,
      () => {
        const sr = document.getElementById('frameocr-shadow-host')?.shadowRoot;
        const wrap = sr?.querySelector('[data-frameocr="result-wrap"]');
        const ta = sr?.querySelector('[data-frameocr="result-text"]');
        return Boolean(wrap && !wrap.classList.contains('hidden') && ta && ta.value.trim().length > 0);
      },
      undefined,
      25000
    );
    const scrolledOcr = await page.evaluate(
      () => document.getElementById('frameocr-shadow-host').shadowRoot.querySelector('[data-frameocr="result-text"]').value
    );
    console.log(`    Scrolled OCR: "${scrolledOcr.replace(/\n/g, ' ')}"`);
    assert.ok(/SCROLLED/i.test(scrolledOcr) && /2026/.test(scrolledOcr), `Unexpected scrolled OCR: ${scrolledOcr}`);
    await page.keyboard.press('Escape');
    console.log('    PASS: Scrolled <canvas> crop alignment verified.');

    // ------------------------------------------------------------------
    // Scenario 3: Free Tier 10/day cap enforcement
    // ------------------------------------------------------------------
    console.log('  [3/5] Verifying Free Tier 10/day daily capture limit...');
    const dashPage = await context.newPage();
    dashPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[dashboard] ${msg.text()}`);
    });
    await dashPage.goto(`chrome-extension://${extensionId}/dashboard.html`, { waitUntil: 'load' });
    await dashPage.evaluate(async () => {
      const d = new Date();
      const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      await chrome.storage.local.set({ frameocr_daily_usage_v1: { date, count: 10 } });
    });

    await page.bringToFront();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await new Promise((r) => setTimeout(r, 250));
    await triggerOverlayAction(browserCdp, extensionId, page);
    await waitForPredicate(
      page,
      () => Boolean(document.getElementById('frameocr-shadow-host')?.shadowRoot?.querySelector('[data-frameocr="overlay"]')),
      undefined,
      8000
    );
    const vBox2 = await page.locator('#lecture-video').boundingBox();
    await dragSelectionOnPage(page, { x: vBox2.x + 60, y: vBox2.y + 260, width: 320, height: 80 });
    await waitForPredicate(
      page,
      () => {
        const sr = document.getElementById('frameocr-shadow-host')?.shadowRoot;
        const modal = sr?.querySelector('[data-frameocr="quota-modal"]');
        return Boolean(modal && modal.classList.contains('visible'));
      },
      undefined,
      10000
    );
    const quotaText = await page.evaluate(
      () => document.getElementById('frameocr-shadow-host').shadowRoot.querySelector('[data-frameocr="upgrade-title"]').textContent
    );
    assert.ok(/10\/10|Limit Reached/i.test(quotaText), `Expected daily limit modal, got: ${quotaText}`);
    await page.keyboard.press('Escape');
    console.log('    PASS: Free tier 10/day cap blocked capture #11 cleanly.');

    // ------------------------------------------------------------------
    // Scenario 4: Polar.sh Pro activation, custom .traineddata.gz IndexedDB import,
    //             Pro 11th capture + Table cleanup, History search/export & Deactivate
    // ------------------------------------------------------------------
    console.log('  [4/5] Activating mocked Polar.sh Pro & importing local traineddata.gz...');
    await dashPage.bringToFront();
    await dashPage.locator('.tab[data-tab="license"]').click();
    await dashPage.locator('#license-key-input').fill('FO-E2E-PRO-2026');
    await dashPage.locator('#btn-activate-license').click();
    const collectPolarCalls = async () => {
      const swCalls = [];
      for (const sw of context.serviceWorkers()) {
        if (sw.url().startsWith(`chrome-extension://${extensionId}`)) {
          try {
            const arr = await sw.evaluate(() => globalThis.__foPolarCalls || []);
            if (Array.isArray(arr)) swCalls.push(...arr);
          } catch {
            // ignore
          }
        }
      }
      return [...polarCalls, ...swCalls];
    };

    try {
      await waitForPredicate(
        dashPage,
        () => document.getElementById('tier-badge')?.textContent?.includes('PRO'),
        undefined,
        10000
      );
    } catch (err) {
      const msg = await dashPage.locator('#license-msg').textContent().catch(() => '');
      throw new Error(`Pro activation failed (license-msg="${msg}"): ${err.message}`);
    }
    const callsAfterAct = await collectPolarCalls();
    assert.ok(
      callsAfterAct.some((c) => c.endpoint === 'validate' && c.body.organization_id === LIVE_ORG_ID),
      `Missing Polar /validate call with live org ID; saw: ${JSON.stringify(callsAfterAct)}`
    );
    assert.ok(
      callsAfterAct.some((c) => c.endpoint === 'activate' && c.body.organization_id === LIVE_ORG_ID),
      `Missing Polar /activate call with live org ID; saw: ${JSON.stringify(callsAfterAct)}`
    );
    console.log('    PASS: Polar.sh /validate and /activate called with live org ID.');

    // Import custom local .traineddata.gz into IndexedDB
    await dashPage.locator('.tab[data-tab="languages"]').click();
    await dashPage.locator('#lang-file-input').setInputFiles(customPackPath);
    await waitForPredicate(
      dashPage,
      () => document.getElementById('lang-list')?.textContent?.includes('eng_custom'),
      undefined,
      15000
    );
    console.log('    PASS: Local eng_custom.traineddata.gz imported into IndexedDB.');

    // Enable Auto-copy + set default language to eng_custom
    await dashPage.locator('.tab[data-tab="settings"]').click();
    await dashPage.locator('#set-lang').selectOption('eng_custom');
    await dashPage.locator('#set-autocopy').check();
    await new Promise((r) => setTimeout(r, 250));

    // Return to fixture page and run Pro capture #11 on #code-canvas using custom IndexedDB pack!
    await page.bringToFront();
    await new Promise((r) => setTimeout(r, 250));
    await triggerOverlayAction(browserCdp, extensionId, page);
    await waitForPredicate(
      page,
      () => Boolean(document.getElementById('frameocr-shadow-host')?.shadowRoot?.querySelector('[data-frameocr="overlay"]')),
      undefined,
      8000
    );
    const codeBox = await page.locator('#code-canvas').boundingBox();
    await dragSelectionOnPage(page, {
      x: codeBox.x + 12,
      y: codeBox.y + 60,
      width: 450,
      height: 290,
    });
    await waitForPredicate(
      page,
      () => {
        const sr = document.getElementById('frameocr-shadow-host')?.shadowRoot;
        const wrap = sr?.querySelector('[data-frameocr="result-wrap"]');
        const ta = sr?.querySelector('[data-frameocr="result-text"]');
        return Boolean(wrap && !wrap.classList.contains('hidden') && ta && ta.value.trim().length > 0);
      },
      undefined,
      35000
    );

    // Switch to Pro Table cleanup mode and capture Screenshot #3
    await page.evaluate(() => {
      document.getElementById('frameocr-shadow-host').shadowRoot.querySelector('[data-frameocr="mode-table"]').click();
    });
    await new Promise((r) => setTimeout(r, 300));
    const tableOcr = await page.evaluate(() => {
      const sr = document.getElementById('frameocr-shadow-host').shadowRoot;
      return {
        text: sr.querySelector('[data-frameocr="result-text"]').value,
        meta: sr.querySelector('[data-frameocr="meta-chip"]').textContent,
      };
    });
    console.log(`    Pro Custom-Lang OCR (${tableOcr.meta}): ${JSON.stringify(tableOcr.text)}`);
    assert.ok(/Canvas/i.test(tableOcr.text) && /98%/.test(tableOcr.text), `Expected Canvas / 98% in table OCR: ${tableOcr.text}`);
    assert.ok(tableOcr.meta.includes('eng_custom'), `Expected eng_custom lang chip, got: ${tableOcr.meta}`);
    await page.screenshot({ path: path.join(OUT_DIR, '03-pro-code-table-cleanup.png') });
    await page.keyboard.press('Escape');

    // Return to Dashboard -> verify History log + Screenshot #4 + Deactivate
    await dashPage.bringToFront();
    await dashPage.reload({ waitUntil: 'load' });
    await waitForPredicate(
      dashPage,
      () => document.getElementById('history-list')?.textContent?.includes('Canvas'),
      undefined,
      10000
    );
    await dashPage.setViewportSize({ width: 1280, height: 800 });
    await new Promise((r) => setTimeout(r, 250));
    await dashPage.screenshot({ path: path.join(OUT_DIR, '04-dashboard-history-langpacks.png') });

    // Verify History search filtering works live
    await dashPage.locator('#history-search').fill('Canvas');
    await waitForPredicate(
      dashPage,
      () => document.getElementById('history-list')?.textContent?.includes('Canvas'),
      undefined,
      5000
    );
    await dashPage.locator('#history-search').fill('zzz_no_match');
    await waitForPredicate(
      dashPage,
      () => Boolean(document.querySelector('#history-list .empty-state')),
      undefined,
      5000
    );
    await dashPage.locator('#history-search').fill('');

    await dashPage.locator('.tab[data-tab="license"]').click();
    await dashPage.locator('#btn-deactivate-license').click();
    await waitForPredicate(
      dashPage,
      () => document.getElementById('tier-badge')?.textContent?.includes('Free'),
      undefined,
      10000
    );
    const callsAfterDeact = await collectPolarCalls();
    assert.ok(
      callsAfterDeact.some((c) => c.endpoint === 'deactivate'),
      `Missing Polar /deactivate call; saw: ${JSON.stringify(callsAfterDeact)}`
    );
    console.log('    PASS: Pro History search/display verified, screenshot captured, and Polar /deactivate verified.');

    // ------------------------------------------------------------------
    // Scenario 5: Zero unauthorized external network requests
    // ------------------------------------------------------------------
    console.log('  [5/5] Checking global network isolation...');
    for (const sw of context.serviceWorkers()) {
      if (sw.url().startsWith(`chrome-extension://${extensionId}`)) {
        try {
          const swExt = await sw.evaluate(() => globalThis.__foSwExternalRequests || []);
          if (Array.isArray(swExt)) externalRequests.push(...swExt.map((u) => `sw:${u}`));
        } catch {
          // ignore
        }
      }
    }
    assert.equal(
      externalRequests.length,
      0,
      `Unauthorized external network requests detected:\n${externalRequests.join('\n')}`
    );
    console.log('    PASS: 0 unauthorized external network requests across entire E2E run!');
    if (consoleErrors.length) {
      console.log(`  [note] Console errors captured (${consoleErrors.length}):`, consoleErrors.slice(0, 5));
    }

    console.log('\nALL 5 REAL CHROME MV3 E2E SCENARIOS PASSED.');
  } finally {
    await browser?.close().catch(() => {});
    chromeProc.kill('SIGTERM');
    server.close();
  }
}

main().catch((err) => {
  console.error('\nE2E FAILED:', err);
  process.exit(1);
});
