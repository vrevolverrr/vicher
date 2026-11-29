export interface Point { readonly x: number; readonly y: number }
export interface Size { readonly width: number; readonly height: number }

/** A label box's room around its text on each side: its padding and its active border. */
export const LABEL_INSET = { x: 12, y: 6 };
const LINE_HEIGHT = 18;
const MIN_HEIGHT = 30;
const WIDEST_GLYPH = 14;
const WIDE_GLYPH_FROM = 0x1100;

const glyphWidth = (c: string): number => (c.codePointAt(0)! >= WIDE_GLYPH_FROM ? 15 : 8);
const heightOf = (lines: number): number => Math.max(MIN_HEIGHT, 2 * LABEL_INSET.y + LINE_HEIGHT * lines);

export function labelSize(labels: readonly string[], width = 176): Size {
  const capacity = Math.floor((width - 2 * LABEL_INSET.x) / WIDEST_GLYPH);
  const lines = labels.reduce((max, label) => Math.max(max, label.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil([...line].length / capacity)), 0)), 1);
  return { width, height: heightOf(lines) };
}

export function fittedSize(labels: readonly string[], min: number, max: number): Size {
  const unique = [...new Set(labels)];
  const lines = unique.map(label => label.split('\n'));
  const widest = Math.max(0, ...lines.flat().map(line => [...line].reduce((w, c) => w + glyphWidth(c), 2 * LABEL_INSET.x)));
  if (widest > max) return labelSize(unique, max);
  return { width: Math.max(min, widest), height: heightOf(Math.max(1, ...lines.map(l => l.length))) };
}

