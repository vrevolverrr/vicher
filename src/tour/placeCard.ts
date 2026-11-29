export interface Anchor {
  x: number;
  lineBottom: number;
  lineTop: number;
}

export interface Size {
  width: number;
  height: number;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const CURSOR = { width: 26, height: 31, tipInset: 2 } as const;

const EDGE = 8;
const OFFSET_X = 6;
const BELOW = CURSOR.height - CURSOR.tipInset + 4;
const ABOVE = 10;

export function placeCard({ x, lineBottom, lineTop }: Anchor, card: Size, pane: Box): { x: number; y: number } {
  const left = Math.max(pane.left + EDGE, Math.min(x + OFFSET_X, pane.right - card.width - EDGE));
  const below = lineBottom + BELOW;
  const fits = below + card.height <= pane.bottom - EDGE;
  return { x: left, y: fits ? below : Math.max(pane.top + EDGE, lineTop - card.height - ABOVE) };
}

const BAND_TOP = 0.1;
const BAND_BOTTOM = 0.6;

export function inBand({ top, bottom }: { top: number; bottom: number }, pane: { top: number; height: number }): boolean {
  return top >= pane.top + BAND_TOP * pane.height && bottom <= pane.top + BAND_BOTTOM * pane.height;
}
