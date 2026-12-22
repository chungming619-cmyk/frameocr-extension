import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const EXT_DIR = path.join(DIST_DIR, 'extension');
const ZIP_PATH = path.join(DIST_DIR, 'frameocr-mv3.zip');
const isDev = process.env.FRAMEOCR_DEV === '1';

function copyFile(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

function copyDir(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const dst = path.join(dstDir, entry.name);
    if (entry.isDirectory()) copyDir(src, dst);
    else fs.copyFileSync(src, dst);
  }
}

function sanitizeJsFile(filePath) {
  let content = fs.readFileSync(filePath, 'utf8');
  const orig = content;
  const patches = [];

  // 1. Strip sourceMappingURL comments
  const p1 = content.replace(/^\/\/# sourceMappingURL=.*$/gm, '');
  if (p1 !== content) {
    content = p1;
    patches.push('sourcemap');
  }

  // 2. Replace webpack globalThis polyfill new Function("return this")()
  const p2 = content.replace(/new Function\("return this"\)\(\)/g, 'globalThis');
  if (p2 !== content) {
    content = p2;
    patches.push('webpack-global-newFunction');
  }

  // 3. Replace regenerator-runtime bare Function("r","regeneratorRuntime = r")(x)
  const p3 = content.replace(
    /Function\("r","regeneratorRuntime = r"\)\(([A-Za-z_$][\w$]*)\)/g,
    'globalThis.regeneratorRuntime=$1'
  );
  if (p3 !== content) {
    content = p3;
    patches.push('regenerator-Function');
  }

  // 4. Strip hardcoded CDN fallback strings in vendor code
  //    (Runtime ALWAYS passes explicit chrome-extension:// local paths or IndexedDB readOnly cache.)
  const p4 = content
    .replace(/https:\/\/cdn\.jsdelivr\.net\/[^\s"'`\\)]+/g, '')
    .replace(/https:\/\/tessdata\.projectnaptha\.com\/[^\s"'`\\)]+/g, '')
    .replace(/https:\/\/unpkg\.com\/[^\s"'`\\)]+/g, '');
  if (p4 !== content) {
    content = p4;
    patches.push('strip-cdn-urls');
  }

  if (content !== orig) {
    fs.writeFileSync(filePath, content, 'utf8');
    console.log(`  [sanitize] ${path.relative(EXT_DIR, filePath)} -> ${patches.join(', ')}`);
  }
}

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

async function build() {
  console.log(`Building FrameOCR MV3 extension (${isDev ? 'DEV' : 'PRODUCTION'})...`);

  // Clean ONLY dist/extension/ and dist/frameocr-mv3.zip (preserve CWS store assets!)
  fs.rmSync(EXT_DIR, { recursive: true, force: true });
  fs.rmSync(ZIP_PATH, { force: true });
  fs.mkdirSync(EXT_DIR, { recursive: true });

  const define = {
    __FRAMEOCR_DEV_BUILD__: JSON.stringify(isDev),
  };

  const trimTesseractPkgPlugin = {
    name: 'trim-tesseract-pkg',
    setup(build) {
      build.onLoad({ filter: /tesseract\.js[\\/]package\.json$/ }, async (args) => {
        const raw = JSON.parse(fs.readFileSync(args.path, 'utf8'));
        const slim = {
          name: raw.name,
          version: raw.version,
          dependencies: {
            'tesseract.js-core': raw.dependencies?.['tesseract.js-core'] || '^6.0.0',
          },
        };
        return { contents: JSON.stringify(slim), loader: 'json' };
      });
    },
  };

  // Pass 1: ESM entry points (service worker, offscreen document, dashboard)
  await esbuild.build({
    entryPoints: ['src/background.js', 'src/offscreen.js', 'src/dashboard.js'],
    bundle: true,
    format: 'esm',
    target: 'chrome120',
    outdir: EXT_DIR,
    define,
    legalComments: 'none',
    minify: !isDev,
    sourcemap: false,
    logLevel: 'info',
    plugins: [trimTesseractPkgPlugin],
  });

  // Pass 2: Classic IIFE bundle for chrome.scripting.executeScript injection
  await esbuild.build({
    entryPoints: ['src/selection.js'],
    bundle: true,
    format: 'iife',
    target: 'chrome120',
    outfile: path.join(EXT_DIR, 'selection.js'),
    define,
    legalComments: 'none',
    minify: !isDev,
    sourcemap: false,
    logLevel: 'info',
  });

  // Copy static assets
  copyFile('manifest.json', path.join(EXT_DIR, 'manifest.json'));
  copyFile('src/offscreen.html', path.join(EXT_DIR, 'offscreen.html'));
  copyFile('src/dashboard.html', path.join(EXT_DIR, 'dashboard.html'));
  copyFile('src/dashboard.css', path.join(EXT_DIR, 'dashboard.css'));
  for (const icon of ['icon16.png', 'icon48.png', 'icon128.png']) {
    copyFile(path.join('src/icons', icon), path.join(EXT_DIR, 'icons', icon));
  }
  if (fs.existsSync('_locales')) {
    copyDir('_locales', path.join(EXT_DIR, '_locales'));
  }

  // Copy local vendor Tesseract runtime files (zero CDN fetches!)
  copyFile(
    'node_modules/tesseract.js/dist/worker.min.js',
    path.join(EXT_DIR, 'vendor/tesseract/worker.min.js')
  );
  copyFile(
    'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
    path.join(EXT_DIR, 'vendor/tesseract/tesseract-core-simd-lstm.wasm.js')
  );
  copyFile(
    'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js',
    path.join(EXT_DIR, 'vendor/tesseract/tesseract-core-lstm.wasm.js')
  );
  copyFile(
    'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
    path.join(EXT_DIR, 'vendor/tesseract/lang-data/eng.traineddata.gz')
  );

  // Sanitize all JS/MJS files in dist/extension/ (including vendor/)
  const allFiles = walkFiles(EXT_DIR);
  for (const f of allFiles) {
    if (f.endsWith('.js') || f.endsWith('.mjs')) {
      sanitizeJsFile(f);
    }
  }

  // Package dist/frameocr-mv3.zip
  execFileSync('zip', ['-r', '-9', '-q', ZIP_PATH, '.'], { cwd: EXT_DIR });

  const sizes = walkFiles(EXT_DIR)
    .map((f) => ({ rel: path.relative(EXT_DIR, f), size: fs.statSync(f).size }))
    .sort((a, b) => b.size - a.size);
  const totalUnpacked = sizes.reduce((acc, x) => acc + x.size, 0);
  const zipSize = fs.statSync(ZIP_PATH).size;

  console.log(`\nBuild complete:`);
  console.log(`  Unpacked dir : ${EXT_DIR} (${formatBytes(totalUnpacked)}, ${sizes.length} files)`);
  console.log(`  Zip package  : ${ZIP_PATH} (${formatBytes(zipSize)})`);
  console.log(`  Top 8 largest files:`);
  for (const item of sizes.slice(0, 8)) {
    console.log(`    ${formatBytes(item.size).padStart(9)}  ${item.rel}`);
  }
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
