/**
 * FrameOCR — Unit Test Suite for Core Pure Modules
 * Runs directly in Node.js (zero Chrome dependency).
 */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';

import {
  clampFloatingCardPosition,
  computeCropBox,
  pageRectToViewportRect,
} from '../src/core/crop-math.js';
import {
  computeMeanLuminance,
  computeUpscaleFactor,
  isDarkBackground,
  preprocessRgbaBuffer,
} from '../src/core/preprocessing.js';
import {
  applyTextCleanup,
  cleanupCodeText,
  cleanupStandardText,
  cleanupTableText,
  wrapAsMarkdownCodeBlock,
} from '../src/core/text-cleanup.js';
import {
  POLAR_CONFIG,
  canPerformCapture,
  deactivateLicenseKey,
  getDailyUsage,
  getLicenseState,
  getLocalDateKey,
  getTierCapabilities,
  incrementDailyUsage,
  resetDailyUsage,
  revalidateStoredLicense,
  unlockWithLicenseKey,
} from '../src/core/licensing.js';
import {
  addHistoryEntry,
  clearHistory,
  deleteHistoryEntry,
  exportHistoryAsAnkiTsv,
  exportHistoryAsCsv,
  exportHistoryAsMarkdown,
  getHistory,
  searchHistory,
} from '../src/core/history.js';
import {
  gunzipIfNeeded,
  isGzipBytes,
  parseTraineddataFilename,
  validateTraineddataBytes,
} from '../src/core/langpacks.js';
import {
  detectTranslatorSupport,
  ocrLangToBcp47,
  translateOnDevice,
} from '../src/core/translator.js';

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

function makeSolidImage(width, height, r, g, b, textPixels = []) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  for (const [x, y, tr, tg, tb] of textPixels) {
    const idx = (y * width + x) * 4;
    data[idx] = tr;
    data[idx + 1] = tg;
    data[idx + 2] = tb;
    data[idx + 3] = 255;
  }
  return data;
}

async function main() {
  console.log('=== FrameOCR Core Unit Tests ===');

  // 1. crop-math.js
  await test('crop-math: 1x DPR standard crop', () => {
    const crop = computeCropBox(
      { x: 100, y: 200, width: 320, height: 90 },
      { width: 1280, height: 800, devicePixelRatio: 1 },
      { width: 1280, height: 800 }
    );
    assert.deepEqual(crop, { sx: 100, sy: 200, sw: 320, sh: 90, scaleX: 1, scaleY: 1 });
  });

  await test('crop-math: 2x Retina DPR scaling', () => {
    const crop = computeCropBox(
      { x: 50, y: 80, width: 200, height: 60 },
      { width: 1440, height: 900, devicePixelRatio: 2 },
      { width: 2880, height: 1800 }
    );
    assert.deepEqual(crop, { sx: 100, sy: 160, sw: 400, sh: 120, scaleX: 2, scaleY: 2 });
  });

  await test('crop-math: 1.25x / 1.5x browser zoom derived from imageSize/viewport', () => {
    const crop = computeCropBox(
      { x: 100, y: 100, width: 200, height: 50 },
      { width: 1000, height: 600, devicePixelRatio: 1 },
      { width: 1500, height: 900 }
    );
    assert.deepEqual(crop, { sx: 150, sy: 150, sw: 300, sh: 75, scaleX: 1.5, scaleY: 1.5 });
  });

  await test('crop-math: pinch-zoom visualViewport offset and scale', () => {
    const crop = computeCropBox(
      { x: 250, y: 300, width: 100, height: 40 },
      {
        width: 1280,
        height: 800,
        devicePixelRatio: 2,
        visualScale: 2,
        visualOffsetLeft: 200,
        visualOffsetTop: 250,
        visualWidth: 640,
        visualHeight: 400,
      },
      { width: 2560, height: 1600 }
    );
    assert.deepEqual(crop, { sx: 200, sy: 200, sw: 400, sh: 160, scaleX: 4, scaleY: 4 });
  });

  await test('crop-math: scroll conversion & out-of-bounds clamping', () => {
    const vr = pageRectToViewportRect({ x: 120, y: 1120, width: 300, height: 80 }, { scrollX: 20, scrollY: 900 });
    assert.deepEqual(vr, { x: 100, y: 220, width: 300, height: 80 });

    const clamped = computeCropBox(
      { x: -30, y: -10, width: 9999, height: 9999 },
      { width: 1280, height: 800, devicePixelRatio: 1 },
      { width: 1280, height: 800 }
    );
    assert.deepEqual(clamped, { sx: 0, sy: 0, sw: 1280, sh: 800, scaleX: 1, scaleY: 1 });

    const cardPos = clampFloatingCardPosition(
      { x: 1100, y: 700, width: 160, height: 80 },
      { width: 440, height: 340 },
      { width: 1280, height: 800 }
    );
    assert.ok(cardPos.left >= 16 && cardPos.left + 440 <= 1280 - 16);
    assert.ok(cardPos.top >= 16 && cardPos.top + 340 <= 800 - 16);
  });

  // 2. preprocessing.js
  await test('preprocessing: upscale factor bounds', () => {
    assert.equal(computeUpscaleFactor(180, 48), 3);
    assert.equal(computeUpscaleFactor(400, 120), 2);
    assert.equal(computeUpscaleFactor(1200, 800), 1);
    assert.equal(computeUpscaleFactor(180, 48, { autoUpscale: false }), 1);
    assert.ok(computeUpscaleFactor(1500, 100, { maxDimension: 2200 }) <= 2200 / 1500);
  });

  await test('preprocessing: dark video frame auto-inverts to dark-on-light', () => {
    const dark = makeSolidImage(20, 20, 18, 22, 30, [
      [10, 10, 245, 245, 245],
      [11, 10, 245, 245, 245],
    ]);
    assert.ok(computeMeanLuminance(dark) < 40);
    assert.equal(isDarkBackground(dark, 20, 20), true);

    const out = preprocessRgbaBuffer(dark, 20, 20, { preset: 'auto', mutate: false });
    assert.equal(out.inverted, true);
    // Background pixel (0,0) becomes bright near 255; foreground text pixel (10,10) becomes dark near 0
    assert.ok(out.data[0] > 200, `Expected bright bg, got ${out.data[0]}`);
    const fgIdx = (10 * 20 + 10) * 4;
    assert.ok(out.data[fgIdx] < 60, `Expected dark fg, got ${out.data[fgIdx]}`);
  });

  await test('preprocessing: light document not inverted & raw skips changes', () => {
    const light = makeSolidImage(20, 20, 245, 245, 245, [[10, 10, 20, 20, 20]]);
    assert.equal(isDarkBackground(light, 20, 20), false);
    const autoOut = preprocessRgbaBuffer(light, 20, 20, { preset: 'auto', mutate: false });
    assert.equal(autoOut.inverted, false);
    assert.ok(autoOut.data[0] > 200);

    const rawIn = makeSolidImage(4, 4, 20, 40, 200);
    const rawOut = preprocessRgbaBuffer(rawIn, 4, 4, { preset: 'raw', mutate: false });
    assert.equal(rawOut.inverted, false);
    assert.equal(rawOut.data[0], 20);
    assert.equal(rawOut.data[1], 40);
    assert.equal(rawOut.data[2], 200);
  });

  // 3. text-cleanup.js
  await test('text-cleanup: standard hyphen repair and whitespace normalization', () => {
    const cleaned = cleanupStandardText('inter-\nnational   \r\n\r\n\r\nline two  ');
    assert.equal(cleaned, 'international\n\nline two');
  });

  await test('text-cleanup: code mode preserves indentation & normalizes smart quotes/dashes', () => {
    const words = [
      { text: 'if', bbox: { x0: 10, y0: 10, x1: 26, y1: 26 } },
      { text: '(ok)', bbox: { x0: 34, y0: 10, x1: 66, y1: 26 } },
      { text: 'print(“hi”)', bbox: { x0: 42, y0: 36, x1: 130, y1: 52 } },
    ];
    const code = cleanupCodeText('', words);
    const lines = code.split('\n');
    assert.equal(lines.length, 2);
    assert.equal(lines[0], 'if (ok)');
    assert.ok(lines[1].startsWith('   '), `Expected indented line, got "${lines[1]}"`);
    assert.ok(lines[1].includes('"hi"'));

    const fallback = cleanupCodeText('curl —verbose “https://x”');
    assert.equal(fallback, 'curl --verbose "https://x"');
    assert.equal(wrapAsMarkdownCodeBlock('const x = 1;', 'js'), '```js\nconst x = 1;\n```');
  });

  await test('text-cleanup: table mode outputs TSV & Markdown pipe table from word bboxes', () => {
    const words = [
      { text: 'Region', bbox: { x0: 10, y0: 10, x1: 60, y1: 24 } },
      { text: 'Score', bbox: { x0: 180, y0: 10, x1: 220, y1: 24 } },
      { text: 'Canvas', bbox: { x0: 10, y0: 36, x1: 60, y1: 50 } },
      { text: '98%', bbox: { x0: 180, y0: 36, x1: 210, y1: 50 } },
    ];
    assert.equal(applyTextCleanup('', words, 'table'), 'Region\tScore\nCanvas\t98%');
    assert.equal(
      cleanupTableText('', words, 'markdown'),
      '| Region | Score |\n| --- | --- |\n| Canvas | 98% |'
    );
  });

  // 4. licensing.js (daily quota + Polar.sh mocked)
  await test('licensing: live Polar org ID & daily quota cap + local reset', async () => {
    assert.equal(POLAR_CONFIG.POLAR_ORG_ID, 'b017a420-5c26-4010-83b0-9489470b47a8');
    await resetDailyUsage();
    const day1 = new Date('2026-12-19T12:00:00');
    const day2 = new Date('2026-12-20T00:05:00');
    assert.notEqual(getLocalDateKey(day1), getLocalDateKey(day2));

    let usage = await getDailyUsage(day1);
    assert.equal(usage.count, 0);
    assert.equal(usage.remaining, 10);

    for (let i = 0; i < 10; i++) {
      usage = await incrementDailyUsage(day1);
    }
    assert.equal(usage.count, 10);
    assert.equal(usage.remaining, 0);

    const freeState = await getLicenseState();
    assert.equal(freeState.tier, 'free');
    assert.equal(canPerformCapture(freeState, usage).allowed, false);

    // Resets next calendar day
    const nextDayUsage = await getDailyUsage(day2);
    assert.equal(nextDayUsage.count, 0);
    assert.equal(canPerformCapture(freeState, nextDayUsage).allowed, true);
  });

  await test('licensing: mocked Polar.sh validate/activate/revalidate/deactivate', async () => {
    const calls = [];
    const mockFetch = async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push({ url, body });
      assert.equal(body.organization_id, 'b017a420-5c26-4010-83b0-9489470b47a8');
      if (url.endsWith('/validate')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'granted',
            display_key: 'FO-TEST-••••-2026',
            organization_id: body.organization_id,
            limit_activations: 3,
            expires_at: null,
          }),
        };
      }
      if (url.endsWith('/activate')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'act-unit-1',
            license_key: { status: 'granted', expires_at: null },
          }),
        };
      }
      if (url.endsWith('/deactivate')) {
        return { ok: true, status: 204, json: async () => ({}) };
      }
      throw new Error(`Unexpected URL ${url}`);
    };

    const unlocked = await unlockWithLicenseKey('FO-TEST-KEY-2026', mockFetch);
    assert.equal(unlocked.ok, true);
    assert.equal(unlocked.state.tier, 'pro');
    assert.equal(unlocked.state.activationId, 'act-unit-1');
    assert.equal(calls.length, 2);

    const caps = getTierCapabilities(unlocked.state);
    assert.equal(caps.allowHistory, true);
    assert.equal(caps.allowCustomLanguages, true);
    assert.equal(canPerformCapture(unlocked.state, { count: 999 }).allowed, true);

    // Offline error must NOT revoke stored Pro license
    const offline = await revalidateStoredLicense(async () => {
      throw new Error('offline');
    });
    assert.equal(offline.offline, true);
    assert.equal((await getLicenseState()).active, true);

    // Deactivate clears local state
    await deactivateLicenseKey(mockFetch);
    assert.equal((await getLicenseState()).active, false);
    assert.equal(calls.some((c) => c.url.endsWith('/deactivate')), true);
  });

  // 5. history.js
  await test('history: add/search/delete/clear & MD/CSV/Anki export', async () => {
    await clearHistory();
    const e1 = await addHistoryEntry({
      text: 'Hello, "FrameOCR"\nLine 2',
      translatedText: '你好，FrameOCR',
      translationTarget: 'zh-Hant',
      confidence: 95.4,
      lang: 'eng',
      cleanupMode: 'standard',
      pageHost: 'youtube.com',
      timestamp: '2026-12-19T10:00:00.000Z',
    });
    await addHistoryEntry({
      text: 'SELECT * FROM metrics;',
      confidence: 88,
      lang: 'jpn',
      cleanupMode: 'code',
      pageHost: 'internal.local',
      timestamp: '2026-12-19T11:00:00.000Z',
    });

    const list = await getHistory();
    assert.equal(list.length, 2);
    assert.equal(searchHistory(list, { query: 'youtube' }).length, 1);
    assert.equal(searchHistory(list, { lang: 'jpn' }).length, 1);
    assert.equal(searchHistory(list, { mode: 'code' }).length, 1);

    const md = exportHistoryAsMarkdown(list);
    assert.ok(md.includes('# FrameOCR Export'));
    assert.ok(md.includes('你好，FrameOCR'));

    const csv = exportHistoryAsCsv(list);
    assert.ok(csv.startsWith('Timestamp,Language,Confidence,Mode,Source,Text,Translation'));
    assert.ok(csv.includes('"Hello, ""FrameOCR""\nLine 2"'));

    const anki = exportHistoryAsAnkiTsv(list);
    assert.ok(anki.startsWith('#separator:tab\n#html:false\n#tags column:3\n'));
    assert.ok(anki.includes('你好，FrameOCR\tframeocr eng'));

    await deleteHistoryEntry(e1.id);
    assert.equal((await getHistory()).length, 1);
    await clearHistory();
    assert.equal((await getHistory()).length, 0);
  });

  // 6. langpacks.js
  await test('langpacks: filename parsing, byte guard & gzip decompression', async () => {
    const okGz = parseTraineddataFilename('chi_tra.traineddata.gz');
    assert.equal(okGz.ok, true);
    assert.equal(okGz.code, 'chi_tra');
    assert.equal(okGz.isGzip, true);
    assert.equal(okGz.label, 'Chinese (Traditional)');

    const okRaw = parseTraineddataFilename('jpn.traineddata');
    assert.equal(okRaw.ok, true);
    assert.equal(okRaw.code, 'jpn');
    assert.equal(okRaw.isGzip, false);

    assert.equal(parseTraineddataFilename('../evil.traineddata').ok, false);
    assert.equal(parseTraineddataFilename('eng.zip').ok, false);
    assert.equal(validateTraineddataBytes(new Uint8Array(100)).ok, false);

    const payload = Buffer.alloc(2048, 0x41);
    const gz = zlib.gzipSync(payload);
    assert.equal(isGzipBytes(gz), true);
    const out = await gunzipIfNeeded(new Uint8Array(gz), (b) => zlib.gunzipSync(b));
    assert.equal(out.byteLength, 2048);
    assert.equal(out[0], 0x41);
  });

  // 7. translator.js
  await test('translator: graceful unavailable fallback & mocked Built-in Translator API', async () => {
    assert.equal(ocrLangToBcp47('chi_tra'), 'zh-Hant');
    assert.equal(ocrLangToBcp47('jpn'), 'ja');
    assert.equal(ocrLangToBcp47('eng'), 'en');

    const noneSupport = detectTranslatorSupport({});
    assert.equal(noneSupport.supported, false);
    const noneRes = await translateOnDevice({ text: 'Hello', targetLanguage: 'zh-Hant' }, {});
    assert.equal(noneRes.ok, false);
    assert.equal(noneRes.unavailable, true);

    let progressSeen = false;
    const mockEnv = {
      Translator: {
        availability: async () => 'downloadable',
        create: async ({ monitor }) => {
          monitor?.({
            addEventListener: (_evt, cb) => cb({ loaded: 0.75 }),
          });
          return {
            translate: async (t) => `ZH:${t}`,
            destroy: () => {},
          };
        },
      },
    };
    const okRes = await translateOnDevice(
      {
        text: 'Hello FrameOCR',
        sourceLanguage: 'en',
        targetLanguage: 'zh-Hant',
        onProgress: (p) => {
          if (p === 0.75) progressSeen = true;
        },
      },
      mockEnv
    );
    assert.equal(okRes.ok, true);
    assert.equal(okRes.translatedText, 'ZH:Hello FrameOCR');
    assert.equal(progressSeen, true);
  });

  console.log(`\nALL ${passed} UNIT TESTS PASSED.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
