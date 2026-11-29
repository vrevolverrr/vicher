export type Point3 = readonly [number, number, number];
export type Range = readonly [number, number];

export interface View { azimuth: number; elevation: number }
export const DEFAULT_VIEW: View = { azimuth: 30, elevation: 25 };
/** Short of straight up or down, where the azimuth would stop turning the box. */
const MAX_ELEVATION = 89;
export const clampElevation = (elevation: number): number => Math.max(-MAX_ELEVATION, Math.min(MAX_ELEVATION, elevation));

/** `(cells + 1)²` samples of a surface, row-major (the second variable is the row), null where `f` was not finite. */
export type SurfaceGrid<Sample> = readonly (Sample | null)[];

type Marked = { id?: string; label?: string; color?: string; state?: string };

export type Layer3 =
  | ({ type: 'Shape'; pts: readonly Point3[]; closed?: boolean } & Marked)
  | ({ type: 'Circle'; at: Point3; r: number } & Marked)
  | ({ type: 'Vector' | 'Segment'; from: Point3; to: Point3 } & Marked)
  | ({ type: 'Points'; pts: readonly Point3[] } & Marked)
  | { type: 'Label'; at: Point3; text: string; color?: string; state?: string }
  | ({ type: 'Fn'; x: Range; y: Range; zs: SurfaceGrid<number> } & Marked)
  | ({ type: 'Fn'; pts: SurfaceGrid<Point3> } & Marked);

export interface Plot3Model {
  x: Range;
  y: Range;
  z: Range;
  xLabel?: string;
  yLabel?: string;
  zLabel?: string;
  equal: boolean;
  view: View;
  children: readonly Layer3[];
}
