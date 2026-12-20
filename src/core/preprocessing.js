/**
 * FrameOCR — Local Offscreen Canvas Image Preprocessing
 * Optimizes dark video subtitles, terminal errors, UI screenshots, and small ROIs
 * for crisp Tesseract LSTM accuracy without any cloud calls.
 */

export const PREPROCESS_PRESETS = ['auto', 'dark', 'light', 'raw'];

/**
 * Calculate an integer/float upscale factor for small selections so character
 * height enters Tesseract LSTM's sweet spot (~35-50px), capped to avoid RAM spikes.
 */
export function computeUpscaleFactor(width, height, options = {}) {
  if (options.autoUpscale === false) return 1;

  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const maxDimension = Math.max(400, Number(options.maxDimension) || 2200);

  let desired = 1;
  if (h < 70 || w < 240) {
    desired = 3;
  } else if (h < 180 || w < 640) {
    desired = 2;
  } else if (h < 300 && w < 900) {
    desired = 1.5;
  }

  const maxAllowed = Math.min(maxDimension / w, maxDimension / h);
  if (maxAllowed <= 1) return 1;
  return Math.max(1, Math.min(desired, maxAllowed));
}

/**
 * Compute mean Rec. 709 luminance [0..255] across an RGBA buffer.
 */
export function computeMeanLuminance(rgba) {
  if (!rgba || rgba.length < 4) return 255;
  const pixelCount = Math.floor(rgba.length / 4);
  const step = Math.max(1, Math.floor(pixelCount / 16000));
  let sum = 0;
  let count = 0;
  for (let i = 0; i < pixelCount; i += step) {
    const idx = i * 4;
    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];
    sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    count++;
  }
  return count > 0 ? sum / count : 255;
}

/**
 * Detect whether a cropped frame uses light text on a dark background
 * (e.g., YouTube subtitles, dark IDEs, terminals, dark-mode dashboards).
 */
export function isDarkBackground(rgba, width = 0, height = 0, threshold = 118) {
  if (!rgba || rgba.length < 4) return false;
  if (width > 2 && height > 2) {
    // Sample outer perimeter first (background dominates edges), blend with interior mean.
    let edgeSum = 0;
    let edgeCount = 0;
    const stepX = Math.max(1, Math.floor(width / 120));
    const stepY = Math.max(1, Math.floor(height / 80));

    for (let x = 0; x < width; x += stepX) {
      for (const y of [0, 1, height - 2, height - 1]) {
        const idx = (y * width + x) * 4;
        edgeSum += 0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2];
        edgeCount++;
      }
    }
    for (let y = 0; y < height; y += stepY) {
      for (const x of [0, 1, width - 2, width - 1]) {
        const idx = (y * width + x) * 4;
        edgeSum += 0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2];
        edgeCount++;
      }
    }
    const edgeMean = edgeCount > 0 ? edgeSum / edgeCount : 255;
    const globalMean = computeMeanLuminance(rgba);
    const weighted = edgeMean * 0.65 + globalMean * 0.35;
    return weighted < threshold;
  }

  return computeMeanLuminance(rgba) < threshold;
}

function clampByte(v) {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

/**
 * Preprocess an RGBA pixel buffer in-place (or into a copy when mutate=false)
 * for optimal OCR contrast on both light documents and dark video subtitles.
 *
 * @param {Uint8ClampedArray} rgba
 * @param {number} width
 * @param {number} height
 * @param {{ preset?: 'auto'|'dark'|'light'|'raw', grayscale?: boolean, contrastBoost?: boolean, mutate?: boolean }} options
 * @returns {{ data: Uint8ClampedArray, inverted: boolean, meanLuminance: number }}
 */
export function preprocessRgbaBuffer(rgba, width, height, options = {}) {
  const preset = PREPROCESS_PRESETS.includes(options.preset) ? options.preset : 'auto';
  const out = options.mutate === false ? new Uint8ClampedArray(rgba) : rgba;
  const pixelCount = Math.floor(out.length / 4);

  const meanLuminance = computeMeanLuminance(out);
  if (preset === 'raw' || pixelCount === 0) {
    return { data: out, inverted: false, meanLuminance };
  }

  const doGrayscale = options.grayscale !== false;
  const doContrast = options.contrastBoost !== false;
  const shouldInvert =
    preset === 'dark' || (preset === 'auto' && isDarkBackground(out, width, height));

  // Pass 1: compute grayscale luminance + optional histogram
  const lum = new Uint8Array(pixelCount);
  const hist = new Uint32Array(256);

  for (let i = 0; i < pixelCount; i++) {
    const idx = i * 4;
    let y = 0.2126 * out[idx] + 0.7152 * out[idx + 1] + 0.0722 * out[idx + 2];
    if (shouldInvert) y = 255 - y;
    const yb = clampByte(y);
    lum[i] = yb;
    hist[yb]++;
  }

  // Pass 2: percentile stretch (2nd - 98th) with guard against flat uniform patches
  let lo = 0;
  let hi = 255;
  if (doContrast) {
    const lowTarget = Math.floor(pixelCount * 0.02);
    const highTarget = Math.floor(pixelCount * 0.98);
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= lowTarget) {
        lo = v;
        break;
      }
    }
    acc = 0;
    for (let v = 255; v >= 0; v--) {
      acc += hist[v];
      if (acc >= pixelCount - highTarget) {
        hi = v;
        break;
      }
    }
  }

  const range = hi - lo;
  const applyStretch = doContrast && range >= 28 && (lo > 8 || hi < 247);
  const invRange = applyStretch ? 255 / range : 1;

  for (let i = 0; i < pixelCount; i++) {
    const idx = i * 4;
    if (doGrayscale) {
      let v = lum[i];
      if (applyStretch) {
        v = (v - lo) * invRange;
      }
      if (doContrast) {
        // Mild S-curve sharpening around mid-gray without crushing anti-aliased strokes
        const norm = clampByte(v) / 255;
        const centered = norm - 0.5;
        const curved = norm + centered * 0.18 * (1 - Math.abs(centered) * 1.4);
        v = curved * 255;
      }
      const b = clampByte(v);
      out[idx] = b;
      out[idx + 1] = b;
      out[idx + 2] = b;
      out[idx + 3] = 255;
    } else if (shouldInvert) {
      out[idx] = 255 - out[idx];
      out[idx + 1] = 255 - out[idx + 1];
      out[idx + 2] = 255 - out[idx + 2];
      out[idx + 3] = 255;
    }
  }

  return { data: out, inverted: shouldInvert, meanLuminance };
}
