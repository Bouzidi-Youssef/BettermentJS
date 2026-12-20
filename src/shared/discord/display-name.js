// Display-text helpers for boxed/fixed-width embed layouts.
//
// Names in boxed embeds are normalized first: NFKC folds fancy fonts and
// fullwidth forms back to plain letters, and emoji/symbols/format characters
// are dropped, so borders stay aligned whatever a display name contains.
// Letters from any script (including CJK) are kept.

const graphemeSegmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

export function graphemesOf(text) {
  const value = String(text ?? '');
  if (graphemeSegmenter) return [...graphemeSegmenter.segment(value)].map((part) => part.segment);
  return [...value];
}

// Approximate terminal column width of one grapheme cluster: emoji, CJK,
// fullwidth, and fancy-font glyphs take 2 columns; combining marks and
// joiners take 0. Boxed embed text must be measured this way or wide glyphs
// push lines past the right border.
export function graphemeDisplayWidth(grapheme) {
  if (!grapheme) return 0;
  const cp = grapheme.codePointAt(0);
  if (cp === 0x200d || cp === 0x200c
    || (cp >= 0x0300 && cp <= 0x036f)
    || (cp >= 0x1ab0 && cp <= 0x1aff)
    || (cp >= 0x1dc0 && cp <= 0x1dff)
    || (cp >= 0x20d0 && cp <= 0x20ff)
    || (cp >= 0xfe00 && cp <= 0xfe0f)) return 0;
  if (grapheme.includes('\uFE0F') || grapheme.includes('\u20E3')) return 2;
  if ((cp >= 0x1100 && cp <= 0x115f)
    || (cp >= 0x2e80 && cp <= 0xa4cf)
    || (cp >= 0xac00 && cp <= 0xd7a3)
    || (cp >= 0xf900 && cp <= 0xfaff)
    || (cp >= 0xfe30 && cp <= 0xfe4f)
    || (cp >= 0xff00 && cp <= 0xff60)
    || (cp >= 0xffe0 && cp <= 0xffe6)
    || (cp >= 0x1d400 && cp <= 0x1d7ff)
    || (cp >= 0x1f000 && cp <= 0x1faff)
    || (cp >= 0x20000 && cp <= 0x3fffd)) return 2;
  return 1;
}

export function displayWidth(text) {
  let width = 0;
  for (const grapheme of graphemesOf(text)) width += graphemeDisplayWidth(grapheme);
  return width;
}

export function padToWidth(text, width) {
  const value = String(text);
  const missing = width - displayWidth(value);
  return missing > 0 ? value + ' '.repeat(missing) : value;
}

export function normalizeDisplayName(value) {
  if (value === null || value === undefined) return null;
  const folded = String(value).normalize('NFKC');
  let result = '';
  for (const grapheme of graphemesOf(folded)) {
    const cp = grapheme.codePointAt(0);
    if (cp === 0x200d || cp === 0x200c || (cp >= 0xfe00 && cp <= 0xfe0f)) continue;
    if (grapheme.includes('\uFE0F') || grapheme.includes('\u20E3')) continue;
    if ((cp >= 0x1f000 && cp <= 0x1faff) || (cp >= 0x2300 && cp <= 0x23ff) || (cp >= 0x2600 && cp <= 0x27bf)) continue;
    result += grapheme;
  }
  const cleaned = result.replace(/\s+/g, ' ').trim();
  return cleaned.length ? cleaned : null;
}

export function normalizedMemberName(member, fallback = 'the member') {
  return normalizeDisplayName(member?.displayName)
    ?? normalizeDisplayName(member?.username)
    ?? (member?.userId ? String(member.userId) : null)
    ?? fallback;
}

export function wrapText(text, width = 43) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  let currentWidth = 0;
  const flush = () => {
    if (current) lines.push(current);
    current = '';
    currentWidth = 0;
  };
  for (const word of words) {
    const wordWidth = displayWidth(word);
    const separatorWidth = current ? 1 : 0;
    if (currentWidth + separatorWidth + wordWidth <= width) {
      current = current ? `${current} ${word}` : word;
      currentWidth += separatorWidth + wordWidth;
      continue;
    }
    flush();
    if (wordWidth <= width) {
      current = word;
      currentWidth = wordWidth;
      continue;
    }
    // Overlong word: break at grapheme boundaries so emoji/ZWJ sequences
    // and surrogate pairs are never split.
    let chunk = '';
    let chunkWidth = 0;
    for (const grapheme of graphemesOf(word)) {
      const graphemeWidth = graphemeDisplayWidth(grapheme);
      if (chunk && chunkWidth + graphemeWidth > width) {
        lines.push(chunk);
        chunk = '';
        chunkWidth = 0;
      }
      chunk += grapheme;
      chunkWidth += graphemeWidth;
    }
    current = chunk;
    currentWidth = chunkWidth;
  }
  flush();
  return lines;
}
