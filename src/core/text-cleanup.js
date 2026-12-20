/**
 * FrameOCR — Standard, Code & Table OCR Text Cleanup
 * Reconstructs indentation and tabular columns from Tesseract word bounding boxes.
 */

export const CLEANUP_MODES = ['standard', 'code', 'table'];

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function normalizeSmartPunctuation(text) {
  return String(text || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/(^|\s)\u2014(?=[A-Za-z])/g, '$1--')
    .replace(/(^|\s)\u2013(?=[A-Za-z])/g, '$1-');
}

function groupWordsIntoLines(words) {
  const valid = (words || [])
    .filter((w) => w && String(w.text || '').trim() && w.bbox)
    .map((w) => {
      const x0 = Number(w.bbox.x0) || 0;
      const y0 = Number(w.bbox.y0) || 0;
      const x1 = Number(w.bbox.x1) || x0 + 1;
      const y1 = Number(w.bbox.y1) || y0 + 1;
      return {
        text: String(w.text).trim(),
        x0,
        y0,
        x1,
        y1,
        midY: (y0 + y1) / 2,
        height: Math.max(1, y1 - y0),
        width: Math.max(1, x1 - x0),
      };
    });

  if (!valid.length) return [];

  const medianHeight = median(valid.map((w) => w.height)) || 12;
  const yTolerance = medianHeight * 0.55;

  valid.sort((a, b) => a.midY - b.midY || a.x0 - b.x0);

  const lines = [];
  for (const word of valid) {
    let target = null;
    for (const line of lines) {
      if (Math.abs(line.midY - word.midY) <= yTolerance) {
        target = line;
        break;
      }
    }
    if (!target) {
      target = { words: [word], midY: word.midY };
      lines.push(target);
    } else {
      target.words.push(word);
      const count = target.words.length;
      target.midY = (target.midY * (count - 1) + word.midY) / count;
    }
  }

  for (const line of lines) {
    line.words.sort((a, b) => a.x0 - b.x0);
  }
  lines.sort((a, b) => a.midY - b.midY);
  return lines;
}

function estimateCharWidth(words) {
  const widths = [];
  for (const w of words || []) {
    const text = String(w.text || '').trim();
    if (!text.length || !w.bbox) continue;
    const width = (Number(w.bbox.x1) || 0) - (Number(w.bbox.x0) || 0);
    if (width > 0) {
      widths.push(width / text.length);
    }
  }
  return median(widths) || 8;
}

/**
 * Standard prose cleanup: normalize line endings, trim trailing spaces,
 * repair hyphenated line breaks, and collapse excessive blank lines.
 */
export function cleanupStandardText(rawText) {
  return String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/([A-Za-z])-\n([a-z])/g, '$1$2')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Code / terminal cleanup: preserves relative indentation from word bounding
 * boxes, fixes smart quotes and em-dashes in CLI flags, and strips trailing spaces.
 */
export function cleanupCodeText(rawText, words = []) {
  const lines = groupWordsIntoLines(words);
  if (!lines.length) {
    return normalizeSmartPunctuation(String(rawText || ''))
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .map((line) => line.replace(/[ \t]+$/g, ''))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  const allWords = lines.flatMap((l) => l.words);
  const minX = Math.min(...allWords.map((w) => w.x0));
  const charWidth = estimateCharWidth(allWords);

  const formattedLines = lines.map((line) => {
    const indentSpaces = Math.max(0, Math.round((line.words[0].x0 - minX) / charWidth));
    let row = ' '.repeat(Math.min(indentSpaces, 40));

    for (let i = 0; i < line.words.length; i++) {
      const curr = line.words[i];
      if (i > 0) {
        const prev = line.words[i - 1];
        const gap = curr.x0 - prev.x1;
        const spaces = gap > charWidth * 1.9 ? Math.min(Math.round(gap / charWidth), 12) : 1;
        row += ' '.repeat(Math.max(1, spaces));
      }
      row += curr.text;
    }

    return normalizeSmartPunctuation(row).replace(/[ \t]+$/g, '');
  });

  return formattedLines.join('\n').trim();
}

/**
 * Table cleanup: segments rows into columns via bounding-box gap detection
 * (or multi-space fallback), outputting Excel/Sheets-ready TSV or Markdown pipe tables.
 */
export function cleanupTableText(rawText, words = [], format = 'tsv') {
  const lines = groupWordsIntoLines(words);
  let rows = [];

  if (lines.length > 0) {
    const allWords = lines.flatMap((l) => l.words);
    const gaps = [];
    for (const line of lines) {
      for (let i = 1; i < line.words.length; i++) {
        const g = line.words[i].x0 - line.words[i - 1].x1;
        if (g > 0) gaps.push(g);
      }
    }
    const charWidth = estimateCharWidth(allWords);
    const smallGaps = gaps.filter((g) => g <= charWidth * 1.8).sort((a, b) => a - b);
    const baseSpaceGap =
      smallGaps.length > 0
        ? Math.min(median(smallGaps), charWidth)
        : charWidth * 0.7;
    const colThreshold = Math.max(charWidth * 2.2, baseSpaceGap * 2.3);

    rows = lines.map((line) => {
      const cells = [];
      let current = line.words[0].text;
      for (let i = 1; i < line.words.length; i++) {
        const gap = line.words[i].x0 - line.words[i - 1].x1;
        if (gap >= colThreshold) {
          cells.push(current.trim());
          current = line.words[i].text;
        } else {
          current += ` ${line.words[i].text}`;
        }
      }
      cells.push(current.trim());
      return cells;
    });
  } else {
    rows = String(rawText || '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.split(/\t+|\s{2,}/).map((cell) => cell.trim()).filter(Boolean));
  }

  if (!rows.length) return '';

  if (format === 'markdown') {
    const colCount = Math.max(...rows.map((r) => r.length));
    const padded = rows.map((r) => {
      const next = [...r];
      while (next.length < colCount) next.push('');
      return next.map((c) => c.replace(/\|/g, '\\|'));
    });
    const header = `| ${padded[0].join(' | ')} |`;
    const sep = `| ${padded[0].map(() => '---').join(' | ')} |`;
    const body = padded.slice(1).map((r) => `| ${r.join(' | ')} |`);
    return [header, sep, ...body].join('\n');
  }

  return rows.map((r) => r.join('\t')).join('\n');
}

/**
 * Apply the selected cleanup mode to OCR output.
 */
export function applyTextCleanup(rawText, words = [], mode = 'standard') {
  if (mode === 'code') return cleanupCodeText(rawText, words);
  if (mode === 'table') return cleanupTableText(rawText, words, 'tsv');
  if (mode === 'table_md') return cleanupTableText(rawText, words, 'markdown');
  return cleanupStandardText(rawText);
}

/**
 * Wrap extracted text inside a fenced Markdown code block.
 */
export function wrapAsMarkdownCodeBlock(text, langHint = '') {
  const clean = String(text || '');
  const fence = clean.includes('```') ? '````' : '```';
  const lang = String(langHint || '').trim();
  return `${fence}${lang}\n${clean}\n${fence}`;
}
