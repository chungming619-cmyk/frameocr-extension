import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const EXT_DIR = path.resolve('dist/extension');
const ZIP_PATH = path.resolve('dist/frameocr-mv3.zip');
const isDevCheck = process.env.FRAMEOCR_DEV === '1';

const LIVE_POLAR_ORG_ID = 'b017a420-5c26-4010-83b0-9489470b47a8';

const ALLOWED_URL_PATTERNS = [
  /^https:\/\/api\.polar\.sh\/v1\/customer-portal\/license-keys/,
  /^https:\/\/buy\.polar\.sh\//,
  /^https:\/\/github\.com\/tesseract-ocr\//,
  /^https?:\/\/www\.w3\.org\//,
];

const FORBIDDEN_HOST_OR_EXT =
  /(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|tessdata\.projectnaptha\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|\.(?:js|mjs|cjs|wasm|traineddata)(?:\.gz)?(?:$|[?#]))/i;

function walk(dir, list = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, list);
    else list.push(full);
  }
  return list;
}

function readPngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 24) return null;
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== sig[i]) return null;
  }
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function audit() {
  const errors = [];
  const checks = [];

  if (!fs.existsSync(EXT_DIR)) {
    console.error(`FAIL: Build directory missing: ${EXT_DIR}. Run npm run build first.`);
    process.exit(1);
  }

  // 1. Manifest V3 Validation
  const manifestPath = path.join(EXT_DIR, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    errors.push('Missing manifest.json in dist/extension/');
  } else {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (manifest.manifest_version !== 3) {
      errors.push(`manifest_version must be 3, got ${manifest.manifest_version}`);
    }

    const perms = [...(manifest.permissions || [])].sort();
    const expectedPerms = ['activeTab', 'offscreen', 'scripting', 'storage'];
    if (JSON.stringify(perms) !== JSON.stringify(expectedPerms)) {
      errors.push(
        `permissions must be strictly ${JSON.stringify(expectedPerms)}, got ${JSON.stringify(manifest.permissions)}`
      );
    }
    if (manifest.host_permissions?.length) {
      errors.push(`host_permissions must be absent/empty, got ${JSON.stringify(manifest.host_permissions)}`);
    }
    if (manifest.optional_host_permissions?.length) {
      errors.push('optional_host_permissions must be absent/empty');
    }
    if (manifest.content_scripts?.length) {
      errors.push('content_scripts must be absent/empty');
    }
    if (manifest.web_accessible_resources?.length) {
      errors.push('web_accessible_resources must be absent/empty');
    }

    const expectedCsp = "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'";
    if (manifest.content_security_policy?.extension_pages !== expectedCsp) {
      errors.push(
        `CSP extension_pages must be "${expectedCsp}", got "${manifest.content_security_policy?.extension_pages}"`
      );
    }

    const cmdKey = manifest.commands?._execute_action?.suggested_key?.default;
    if (cmdKey !== 'Alt+Shift+O') {
      errors.push(`commands._execute_action.suggested_key.default must be "Alt+Shift+O", got "${cmdKey}"`);
    }

    const msgRef = (value) => {
      const m = /^__MSG_([A-Za-z0-9_@]+)__$/.exec(String(value || ''));
      return m ? m[1] : null;
    };
    const nameKey = msgRef(manifest.name);
    const descKey = msgRef(manifest.description);

    if (nameKey || descKey) {
      if (manifest.default_locale !== 'en') {
        errors.push(`default_locale must be "en" when using __MSG__ keys, got "${manifest.default_locale}"`);
      }
    }
    if (!nameKey && (manifest.name || '').length > 45) {
      errors.push(`name exceeds 45 chars (${manifest.name.length})`);
    }
    if (!descKey && (manifest.description || '').length > 132) {
      errors.push(`description exceeds 132 chars (${manifest.description.length})`);
    }

    // Validate _locales/*/messages.json
    const localesDir = path.join(EXT_DIR, '_locales');
    const requiredLocales = ['en', 'zh_TW', 'ja', 'ko', 'es'];
    const parsedLocales = new Map();
    if (!fs.existsSync(localesDir)) {
      if (nameKey || descKey) {
        errors.push('Missing _locales/ directory in dist/extension/ required by __MSG__ manifest keys');
      }
    } else {
      const foundLocales = fs
        .readdirSync(localesDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();

      for (const reqLoc of requiredLocales) {
        if (!foundLocales.includes(reqLoc)) {
          errors.push(`Missing required locale directory: _locales/${reqLoc}`);
        }
      }

      for (const loc of foundLocales) {
        const msgPath = path.join(localesDir, loc, 'messages.json');
        if (!fs.existsSync(msgPath)) {
          errors.push(`Missing _locales/${loc}/messages.json`);
          continue;
        }
        let msgs;
        try {
          msgs = JSON.parse(fs.readFileSync(msgPath, 'utf8'));
        } catch (err) {
          errors.push(`[INVALID_LOCALE_JSON] _locales/${loc}/messages.json: ${String(err?.message || err)}`);
          continue;
        }
        parsedLocales.set(loc, msgs);

        const extName = msgs?.extName?.message;
        const extDesc = msgs?.extDesc?.message;
        if (typeof extName !== 'string' || !extName.trim()) {
          errors.push(`[LOCALE_MISSING_KEY] _locales/${loc}/messages.json: missing non-empty extName.message`);
        } else if (extName.length > 45) {
          errors.push(`[LOCALE_LEN] _locales/${loc}/messages.json: extName exceeds 45 chars (${extName.length})`);
        }
        if (typeof extDesc !== 'string' || !extDesc.trim()) {
          errors.push(`[LOCALE_MISSING_KEY] _locales/${loc}/messages.json: missing non-empty extDesc.message`);
        } else if (extDesc.length > 132) {
          errors.push(`[LOCALE_LEN] _locales/${loc}/messages.json: extDesc exceeds 132 chars (${extDesc.length})`);
        }
      }

      const defaultMsgs = parsedLocales.get(manifest.default_locale || 'en');
      if (nameKey && !(defaultMsgs?.[nameKey]?.message)) {
        errors.push(`[LOCALE_UNRESOLVED] manifest.name references __MSG_${nameKey}__ missing in default_locale`);
      }
      if (descKey && !(defaultMsgs?.[descKey]?.message)) {
        errors.push(`[LOCALE_UNRESOLVED] manifest.description references __MSG_${descKey}__ missing in default_locale`);
      }

      checks.push(`Validated _locales/ (${foundLocales.join(', ')}) JSON syntax, __MSG__ keys, and CWS length limits (<=45 / <=132)`);
    }

    for (const size of [16, 48, 128]) {
      const rel = manifest.icons?.[String(size)];
      if (!rel) {
        errors.push(`Missing icon ${size}x${size} in manifest.json`);
        continue;
      }
      const full = path.join(EXT_DIR, rel);
      if (!fs.existsSync(full)) {
        errors.push(`Icon file missing: ${rel}`);
        continue;
      }
      const dims = readPngDimensions(full);
      if (!dims || dims.width !== size || dims.height !== size) {
        errors.push(`Icon ${rel} has invalid PNG dimensions: ${JSON.stringify(dims)} (expected ${size}x${size})`);
      }
    }
    checks.push(
      'Manifest V3 schema, exact permissions ["activeTab","scripting","offscreen","storage"], Alt+Shift+O command, CSP, and PNG icons (16/48/128)'
    );
  }

  // 2. Verify required local vendor files exist
  const requiredVendor = [
    'vendor/tesseract/worker.min.js',
    'vendor/tesseract/tesseract-core-simd-lstm.wasm.js',
    'vendor/tesseract/tesseract-core-lstm.wasm.js',
    'vendor/tesseract/lang-data/eng.traineddata.gz',
  ];
  for (const rel of requiredVendor) {
    if (!fs.existsSync(path.join(EXT_DIR, rel))) {
      errors.push(`Missing required local vendor file: ${rel}`);
    }
  }
  checks.push('Local bundled Tesseract.js worker, WASM cores, and eng.traineddata.gz present');

  // 3. Verify zip archive exists
  if (!fs.existsSync(ZIP_PATH)) {
    errors.push(`Missing release archive: ${ZIP_PATH}`);
  } else {
    checks.push('Release package dist/frameocr-mv3.zip present');
  }

  // 4. Verify live Polar Org ID is wired into built background.js
  const bgPath = path.join(EXT_DIR, 'background.js');
  if (fs.existsSync(bgPath)) {
    const bgCode = fs.readFileSync(bgPath, 'utf8');
    if (!bgCode.includes(LIVE_POLAR_ORG_ID)) {
      errors.push(`[POLAR_ORG_MISSING] background.js does not contain live Polar org ID ${LIVE_POLAR_ORG_ID}`);
    } else {
      checks.push(`Live Polar.sh org ID (${LIVE_POLAR_ORG_ID}) verified in background.js`);
    }
  }

  // 5. Full recursive scan of EVERY text file in dist/extension/ (including vendor/)
  const files = walk(EXT_DIR);
  const textExts = new Set(['.js', '.mjs', '.cjs', '.html', '.css', '.json']);
  let scannedCount = 0;

  for (const filePath of files) {
    const ext = path.extname(filePath).toLowerCase();
    if (!textExts.has(ext)) continue;
    scannedCount++;

    const rel = path.relative(EXT_DIR, filePath);
    const content = fs.readFileSync(filePath, 'utf8');

    if (content.includes('00000000-0000-4000-8000-000000000000')) {
      errors.push(`[DUMMY_ORG_ID] ${rel}: contains placeholder zero UUID org ID`);
    }

    // External URL check
    const urlMatches = content.match(/https?:\/\/[^\s"'`\\)>,;]+/g) || [];
    for (const rawUrl of urlMatches) {
      const url = rawUrl.replace(/[.]+$/, '');
      if (FORBIDDEN_HOST_OR_EXT.test(url)) {
        errors.push(`[FORBIDDEN_URL] ${rel}: ${url}`);
        continue;
      }
      const allowed = ALLOWED_URL_PATTERNS.some((re) => re.test(url));
      if (!allowed) {
        errors.push(`[DISALLOWED_URL] ${rel}: ${url}`);
      }
    }

    // JS dangerous dynamic evaluation & syntax check
    if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
      try {
        execFileSync(process.execPath, ['--check', filePath], { stdio: 'pipe' });
      } catch (err) {
        const msg =
          String(err?.stderr || err?.message || err)
            .split('\n')
            .find((l) => l.includes('Error')) || 'Syntax check failed';
        errors.push(`[SYNTAX_ERROR] ${rel}: ${msg.trim()}`);
      }
      if (/\beval\s*\(/.test(content)) {
        errors.push(`[EVAL] ${rel}: contains eval(`);
      }
      if (/\bnew\s+Function\s*\(/.test(content)) {
        errors.push(`[NEW_FUNCTION] ${rel}: contains new Function(`);
      }
      if (/(?<![.\w$])Function\s*\(\s*["']/.test(content)) {
        errors.push(`[FUNCTION_CTOR] ${rel}: contains Function("...")`);
      }
      if (
        !isDevCheck &&
        (rel === 'background.js' || rel === 'offscreen.js' || rel === 'selection.js' || rel === 'dashboard.js')
      ) {
        if (content.includes('frameocr_dev_pro') || content.includes('__FRAMEOCR_DEV_LICENSE__')) {
          errors.push(`[DEV_BYPASS_LEAK] ${rel}: dev license toggle leaked into production build`);
        }
      }
    }

    // HTML inline script / remote script / inline handler checks
    if (ext === '.html') {
      if (/<script[^>]+src\s*=\s*["']https?:/i.test(content)) {
        errors.push(`[REMOTE_SCRIPT] ${rel}: contains remote <script src="http...">`);
      }
      const scriptBlocks = content.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi);
      for (const m of scriptBlocks) {
        const attrs = m[1] || '';
        const body = (m[2] || '').trim();
        if (!/\bsrc\s*=/.test(attrs) && body.length > 0) {
          errors.push(`[INLINE_SCRIPT] ${rel}: contains inline <script> body`);
        }
      }
      if (/\son[a-z]+\s*=\s*["']/i.test(content)) {
        errors.push(`[INLINE_HANDLER] ${rel}: contains inline on*= event handler`);
      }
    }
  }
  checks.push(`Scanned ${scannedCount} built text/JS/MJS/HTML/CSS/JSON files (including vendor/)`);

  console.log('=== FrameOCR MV3 Compliance Audit ===');
  for (const c of checks) console.log(`  PASS: ${c}`);

  if (errors.length > 0) {
    console.error(`\nFAIL: ${errors.length} violation(s) found:`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }

  console.log('\nAUDIT PASSED: 0 violations (strict MV3 & zero-upload compliance verified).');
}

audit();
