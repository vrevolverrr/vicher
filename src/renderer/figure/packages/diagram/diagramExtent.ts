import type { DiagramLayer, FigureNode, Point } from '@/renderer/figure/FigureData';

type Diagram = Extract<FigureNode, { type: 'Diagram' }>;

export function pointsOf(layer: DiagramLayer): readonly Point[] {
  switch (layer.type) {
    case 'Shape':
    case 'Points':
      return layer.pts;
    case 'Circle':
      return [[layer.at[0] - layer.r, layer.at[1] - layer.r], [layer.at[0] + layer.r, layer.at[1] + layer.r]];
    case 'Label':
      return [layer.at];
    case 'Tick':
      return layer.on;
    default:
      return 'at' in layer ? [layer.at, layer.from, layer.to] : [layer.from, layer.to];
  }
}

export type Extent = readonly [number, number, number, number];

/** [minX, minY, maxX, maxY] of `points`, by a loop: spreading a layer's thousands of points into Math.min overflows the stack. */
export function bounds(points: Iterable<readonly [number, number]>): Extent {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}
/** Pixels a drawing reaches past its border on each side, for marks drawn off their points and labels pushed outside. */
export type Overhang = Readonly<{ left: number; top: number; right: number; bottom: number }>;

export const widen = (a: Overhang, b: Overhang = a): Overhang => ({
  left: Math.max(a.left, b.left),
  top: Math.max(a.top, b.top),
  right: Math.max(a.right, b.right),
  bottom: Math.max(a.bottom, b.bottom),
});

export function diagramExtent(diagram: Diagram, atLeast?: Extent): Extent {
  const points = diagram.children.flatMap(pointsOf);
  const [x0, y0, x1, y1] = points.length ? bounds(points) : [0, 0, diagram.width, diagram.height];
  const degeneratePad = x1 > x0 || y1 > y0 ? 0 : 1;
  const own: Extent = [x0 - degeneratePad, y0 - degeneratePad, x1 + degeneratePad, y1 + degeneratePad];
  return atLeast ? [Math.min(own[0], atLeast[0]), Math.min(own[1], atLeast[1]), Math.max(own[2], atLeast[2]), Math.max(own[3], atLeast[3])] : own;
}
