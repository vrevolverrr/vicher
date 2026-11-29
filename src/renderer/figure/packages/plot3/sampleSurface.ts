import type { Point3, SurfaceGrid } from '@/renderer/figure/packages/plot3/Plot3Model';

export class SurfaceError extends Error {
  constructor(
    readonly reason: 'coordinates' | 'pointAfterNumbers' | 'numberAfterPoints',
    readonly at: readonly [number, number],
    readonly coordinateCount?: number,
  ) {
    super(`Surface ${reason} at (${at[0]}, ${at[1]})`);
  }
}

/** The first finite sample decides whether `f` is a graph z = f(x, y), sent as `zs`, or a parametric surface, sent as `pts`. */
export function sampleSurface(f: (a: number, b: number) => unknown, [u0, u1]: readonly [number, number], [v0, v1]: readonly [number, number], cells: number): { zs: SurfaceGrid<number> } | { pts: SurfaceGrid<Point3> } {
  let kind: 'graph' | 'parametric' | undefined;
  const out: (number | Point3 | null)[] = [];
  for (let j = 0; j <= cells; j += 1) {
    for (let i = 0; i <= cells; i += 1) {
      const a = u0 + ((u1 - u0) * i) / cells;
      const b = v0 + ((v1 - v0) * j) / cells;
      const value = f(a, b);
      if (Array.isArray(value)) {
        if (value.length !== 3) throw new SurfaceError('coordinates', [a, b], value.length);
        if (kind === 'graph') throw new SurfaceError('pointAfterNumbers', [a, b]);
        const point = value.map(Number) as unknown as Point3;
        const finite = point.every(Number.isFinite);
        if (finite) kind = 'parametric';
        out.push(finite ? point : null);
      } else {
        const z = Number(value);
        const finite = Number.isFinite(z);
        if (finite && kind === 'parametric') throw new SurfaceError('numberAfterPoints', [a, b]);
        if (finite) kind = 'graph';
        out.push(finite ? z : null);
      }
    }
  }
  return kind === 'parametric' ? { pts: out as SurfaceGrid<Point3> } : { zs: out as SurfaceGrid<number> };
}
