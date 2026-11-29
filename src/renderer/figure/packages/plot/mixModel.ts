import type { Layer, PlotModel, Point } from '@/renderer/figure/packages/plot/PlotModel';

export type ResolvedModel = PlotModel & { y: [number, number] };

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function sameShape(a: ResolvedModel, b: ResolvedModel): boolean {
  if (a.layers.length !== b.layers.length) return false;
  return a.layers.every((layer, i) => {
    const other = b.layers[i];
    if (layer.kind !== other.kind) return false;
    if (layer.kind === 'area' && other.kind === 'area') return layer.points.length === other.points.length && layer.lower?.length === other.lower?.length;
    if (layer.kind === 'line' && other.kind === 'line') return layer.points.length === other.points.length;
    return true;
  });
}

function mixPoints(a: Point[], b: Point[], t: number): Point[] {
  return b.map((p, i): Point => {
    const q = a[i];
    return [Number.isFinite(q[0]) && Number.isFinite(p[0]) ? lerp(q[0], p[0], t) : p[0], q[1] !== null && p[1] !== null ? lerp(q[1], p[1], t) : p[1]];
  });
}

function mixLayer(a: Layer, b: Layer, t: number): Layer {
  if (a.kind === 'line' && b.kind === 'line') return { ...b, points: mixPoints(a.points, b.points, t) };
  if (a.kind === 'area' && b.kind === 'area') {
    const bound = (p?: number, q?: number) => (p !== undefined && q !== undefined ? lerp(p, q, t) : q);
    return { ...b, points: mixPoints(a.points, b.points, t), base: lerp(a.base, b.base, t), lower: b.lower && a.lower && mixPoints(a.lower, b.lower, t), from: bound(a.from, b.from), to: bound(a.to, b.to) };
  }
  if (a.kind === 'dot' && b.kind === 'dot') return { ...b, x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
  if (a.kind === 'note' && b.kind === 'note') return { ...b, x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
  return b;
}

export function mixModel(a: ResolvedModel, b: ResolvedModel, t: number): ResolvedModel | null {
  if (!sameShape(a, b)) return null;
  return { ...b, x: [lerp(a.x[0], b.x[0], t), lerp(a.x[1], b.x[1], t)], y: [lerp(a.y[0], b.y[0], t), lerp(a.y[1], b.y[1], t)], layers: b.layers.map((layer, i) => mixLayer(a.layers[i], layer, t)) };
}

export function modelDistance(a: ResolvedModel, b: ResolvedModel): number {
  const ySpan = Math.abs(b.y[1] - b.y[0]) || 1;
  const xSpan = Math.abs(b.x[1] - b.x[0]) || 1;
  let worst = Math.max(Math.abs(a.y[0] - b.y[0]), Math.abs(a.y[1] - b.y[1])) / ySpan;
  const see = (p: number | null, q: number | null, span: number) => {
    if (p !== null && q !== null && Number.isFinite(p) && Number.isFinite(q)) worst = Math.max(worst, Math.abs(p - q) / span);
  };
  see(a.x[0], b.x[0], xSpan);
  see(a.x[1], b.x[1], xSpan);
  b.layers.forEach((layer, i) => {
    const old = a.layers[i];
    if ((layer.kind === 'line' || layer.kind === 'area') && old.kind === layer.kind) {
      layer.points.forEach((p, k) => { see(old.points[k][0], p[0], xSpan); see(old.points[k][1], p[1], ySpan); });
      if (layer.kind === 'area') {
        const before = old as typeof layer;
        see(before.base, layer.base, ySpan);
        layer.lower?.forEach((p, k) => { see(before.lower![k][0], p[0], xSpan); see(before.lower![k][1], p[1], ySpan); });
        see(before.from ?? null, layer.from ?? null, xSpan);
        see(before.to ?? null, layer.to ?? null, xSpan);
      }
    } else if (layer.kind === 'dot' && old.kind === 'dot') { see(old.x, layer.x, xSpan); see(old.y, layer.y, ySpan); }
    else if (layer.kind === 'note' && old.kind === 'note') { see(old.x, layer.x, xSpan); see(old.y, layer.y, ySpan); }
  });
  return worst;
}
