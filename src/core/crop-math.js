/**
 * FrameOCR — Cross-DPI, Browser-Zoom & Pinch-Zoom Crop Math
 * Pure module compatible with both Chrome Extension runtimes and Node.js tests.
 */

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Convert a CSS pixel selection rectangle (in viewport coordinates) into
 * clamped source pixel coordinates on a captureVisibleTab PNG image.
 *
 * Handles:
 *   - HiDPI / Retina displays (devicePixelRatio 1x, 1.5x, 2x, 3x)
 *   - Desktop browser zoom (75% - 200%, where innerWidth scales inversely)
 *   - Mobile/trackpad pinch-zoom (visualViewport.scale > 1.001)
 *
 * @param {{ x: number, y: number, width: number, height: number }} rect
 * @param {{ width?: number, height?: number, devicePixelRatio?: number, visualScale?: number, visualOffsetLeft?: number, visualOffsetTop?: number, visualWidth?: number, visualHeight?: number }} viewport
 * @param {{ width: number, height: number }} imageSize
 * @returns {{ sx: number, sy: number, sw: number, sh: number, scaleX: number, scaleY: number }}
 */
export function computeCropBox(rect, viewport = {}, imageSize = { width: 1, height: 1 }) {
  const imgW = Math.max(1, Math.round(Number(imageSize?.width) || 1));
  const imgH = Math.max(1, Math.round(Number(imageSize?.height) || 1));

  const x = Number(rect?.x) || 0;
  const y = Number(rect?.y) || 0;
  const w = Math.max(0, Number(rect?.width) || 0);
  const h = Math.max(0, Number(rect?.height) || 0);

  const visualScale = Number(viewport?.visualScale) || 1;
  const isPinchZoomed =
    visualScale > 1.001 &&
    Number(viewport?.visualWidth) > 0 &&
    Number(viewport?.visualHeight) > 0;

  let localX = x;
  let localY = y;
  let scaleX;
  let scaleY;

  if (isPinchZoomed) {
    localX = x - (Number(viewport.visualOffsetLeft) || 0);
    localY = y - (Number(viewport.visualOffsetTop) || 0);
    scaleX = imgW / Number(viewport.visualWidth);
    scaleY = imgH / Number(viewport.visualHeight);
  } else {
    const dpr = Number(viewport?.devicePixelRatio) || 1;
    const vw = Number(viewport?.width) || 0;
    const vh = Number(viewport?.height) || 0;
    scaleX = vw > 0 ? imgW / vw : dpr;
    scaleY = vh > 0 ? imgH / vh : dpr;
  }

  const rawSx = localX * scaleX;
  const rawSy = localY * scaleY;
  const rawEx = (localX + w) * scaleX;
  const rawEy = (localY + h) * scaleY;

  const clampedX0 = clamp(Math.floor(Math.min(rawSx, rawEx)), 0, imgW - 1);
  const clampedY0 = clamp(Math.floor(Math.min(rawSy, rawEy)), 0, imgH - 1);
  const clampedX1 = clamp(Math.ceil(Math.max(rawSx, rawEx)), clampedX0 + 1, imgW);
  const clampedY1 = clamp(Math.ceil(Math.max(rawSy, rawEy)), clampedY0 + 1, imgH);

  return {
    sx: clampedX0,
    sy: clampedY0,
    sw: Math.max(1, clampedX1 - clampedX0),
    sh: Math.max(1, clampedY1 - clampedY0),
    scaleX,
    scaleY,
  };
}

/**
 * Convert page-absolute coordinates (e.g., from element scroll offsets) into
 * viewport-relative coordinates suitable for captureVisibleTab cropping.
 */
export function pageRectToViewportRect(pageRect, scroll = { scrollX: 0, scrollY: 0 }) {
  const scrollX = Number(scroll?.scrollX) || 0;
  const scrollY = Number(scroll?.scrollY) || 0;
  return {
    x: (Number(pageRect?.x) || 0) - scrollX,
    y: (Number(pageRect?.y) || 0) - scrollY,
    width: Math.max(0, Number(pageRect?.width) || 0),
    height: Math.max(0, Number(pageRect?.height) || 0),
  };
}

/**
 * Choose a clean viewport position for the floating result card near the ROI
 * without overflowing viewport edges.
 */
export function clampFloatingCardPosition(
  anchorRect,
  cardSize = { width: 420, height: 340 },
  viewport = { width: 1280, height: 800 },
  margin = 16
) {
  const vw = Math.max(320, Number(viewport?.width) || 1280);
  const vh = Math.max(240, Number(viewport?.height) || 800);
  const cw = Math.min(Number(cardSize?.width) || 420, vw - margin * 2);
  const ch = Math.min(Number(cardSize?.height) || 340, vh - margin * 2);

  const ax = Number(anchorRect?.x) || 0;
  const ay = Number(anchorRect?.y) || 0;
  const aw = Math.max(0, Number(anchorRect?.width) || 0);
  const ah = Math.max(0, Number(anchorRect?.height) || 0);

  // Prefer right side of ROI, then below ROI, then left side, then above ROI.
  let left = ax + aw + 14;
  let top = ay;

  if (left + cw > vw - margin) {
    // Try below the ROI
    if (ay + ah + 14 + ch <= vh - margin) {
      left = ax;
      top = ay + ah + 14;
    } else if (ax - 14 - cw >= margin) {
      // Try left of the ROI
      left = ax - 14 - cw;
      top = ay;
    } else if (ay - 14 - ch >= margin) {
      // Try above the ROI
      left = ax;
      top = ay - 14 - ch;
    } else {
      // Fallback: align bottom-right corner safely inside viewport
      left = vw - cw - margin;
      top = margin;
    }
  }

  return {
    left: Math.round(clamp(left, margin, Math.max(margin, vw - cw - margin))),
    top: Math.round(clamp(top, margin, Math.max(margin, vh - ch - margin))),
  };
}
