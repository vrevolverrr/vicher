function niceStep(span: number, count: number): number {
  const raw = span / count;
  const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
  const lead = +(raw / magnitude).toFixed(9);
  return (lead < 1.5 ? 1 : lead < 3 ? 2 : lead < 7 ? 5 : 10) * magnitude;
}

export function niceTicks(low: number, high: number, count: number): number[] {
  const step = niceStep(high - low, count);
  const first = Math.ceil(low / step - 1e-9);
  const last = Math.floor(high / step + 1e-9);
  // Counted, not stepped by i++: far from zero (1e20) adding 1 to i no longer changes it, and the loop would never end.
  const n = Math.min(last - first, MAX_TICKS);
  if (!Number.isFinite(n) || n < 0) return [low, high];
  return Array.from({ length: n + 1 }, (_, k) => round((first + k) * step));
}

const MAX_TICKS = 100;
const SIGNIFICANT_DIGITS = 12;
const round = (value: number): number => +value.toPrecision(SIGNIFICANT_DIGITS);

export function niceDomain(low: number, high: number): [number, number] {
  if (high === low) {
    const pad = Math.abs(low) * 0.1 || 1;
    return niceDomain(low - pad, high + pad);
  }
  const step = niceStep(high - low, 5);
  return [round(Math.floor(low / step + 1e-9) * step), round(Math.ceil(high / step - 1e-9) * step)];
}

export const minus = (text: string): string => text.replaceAll('-', '−');
const THOUSANDS_FROM = 10000;
const TINY_TICK = 1e-3;

export function tickTexts(ticks: readonly number[]): string[] {
  const thousands = ticks.some((v) => Math.abs(v) >= THOUSANDS_FROM);
  return ticks.map((v) => {
    if (thousands && v !== 0) return `${minus(String(+(v / 1000).toFixed(1)))}K`;
    return minus(String(v !== 0 && Math.abs(v) < TINY_TICK ? +v.toPrecision(3) : +v.toFixed(4)));
  });
}
