import type { Point as DataPoint, FigureNode, Plot3Layer, PlotLayer, Point3 } from '@/renderer/figure/FigureData';
import type { ColorOf } from '@/renderer/figure/marks';
import { breakJumps, type Layer, type PlotModel, type Point } from '@/renderer/figure/packages/plot/PlotModel';
import { fitRange } from '@/renderer/figure/packages/plot/range';
import { clampElevation, DEFAULT_VIEW, type Layer3, type Plot3Model, type Range } from '@/renderer/figure/packages/plot3/Plot3Model';

type Plot = Extract<FigureNode, { type: 'Plot' }>;

const CIRCLE_POINTS = 96;
const MAX_SOLID_SPAN_RATIO = 10;

/** Layers whose `label` names them; any other only writes its label on the plot, as a 2D Segment does on its line. */
const NAMED_2D = new Set(['Fn', 'Region', 'Shape', 'Circle']);
const NAMED_3D = new Set([...NAMED_2D, 'Segment']);

type Axis = 0 | 1 | 2;
const span = (range: readonly [number, number]): number => range[1] - range[0];
const sameSpan = (a: readonly [number, number], b: readonly [number, number]): boolean => Math.abs(span(a) - span(b)) <= 1e-9 * Math.abs(span(a));

function marksOf(layer: { type: string; group?: string; state?: string; label?: string }, colorOf: ColorOf, named: ReadonlySet<string>): { color: string | undefined; state: string | undefined } {
  return { color: colorOf(layer.group ?? (named.has(layer.type) ? layer.label : undefined)), state: layer.state };
}

export function plotModel(plot: Plot, colorOf: ColorOf = () => undefined): PlotModel {
  const x = plot.x ?? fitRange(plot.children.flatMap((layer) => coordinates(layer, 0)));
  const fns = new Map(plot.children.flatMap((layer) => (layer.type === 'Fn' && layer.id ? [[layer.id, layer] as const] : [])));
  const box = plot.y ?? finiteRange(plot.children.flatMap((layer) => (layer.type === 'Fn' ? layer.pts.map((p) => p[1]) : [])));
  const curve = (id: string): Point[] => breakJumps(fns.get(id)!.pts.map(([x, y]): Point => [x, y]), box);
  const layers = plot.children.flatMap((layer): Layer[] => {
    const label = 'label' in layer ? layer.label : undefined;
    const marks = marksOf(layer, colorOf, NAMED_2D);
    switch (layer.type) {
      case 'Fn':
        return [{ kind: 'line', points: breakJumps(layer.pts.map(([x, y]): Point => [x, y]), box), label, ...marks }];
      case 'Region': {
        const from = layer.from ?? x[0];
        const to = layer.to ?? x[1];
        const top = typeof layer.top === 'string' ? curve(layer.top) : ([[from, layer.top], [to, layer.top]] as Point[]);
        const lower = typeof layer.base === 'string' ? curve(layer.base) : undefined;
        return [{ kind: 'area', points: top, base: typeof layer.base === 'number' ? layer.base : 0, ...(lower ? { lower } : {}), from, to, label, ...(typeof layer.top === 'number' && layer.from !== undefined && layer.to !== undefined ? { bar: true } : {}), ...marks }];
      }
      case 'Shape': {
        const pts = layer.pts.map(([x, y]): Point => [x, y]);
        return pts.length < 2 ? [] : [{ kind: 'line', points: layer.closed ? [...pts, pts[0]] : pts, label, ...(label ? {} : { neutral: true }), ...marks }];
      }
      case 'Circle':
        return [{ kind: 'line', points: circle(layer.at, layer.r), label, ...marks }];
      case 'Vector':
        return [{ kind: 'arrow', from: [...layer.from], to: [...layer.to], label, ...marks }];
      case 'Segment':
        return [
          { kind: 'line', points: [[...layer.from], [...layer.to]], neutral: true, ...marks },
          ...(label === undefined ? [] : [{ kind: 'note' as const, x: (layer.from[0] + layer.to[0]) / 2, y: (layer.from[1] + layer.to[1]) / 2, text: label, ...marks }]),
        ];
      case 'Points':
        return layer.pts.map(([x, y], i): Layer => ({ kind: 'dot', x, y, ...(label === undefined ? {} : layer.pts.length > 1 ? { legendName: label } : i === 0 ? { label } : {}), ...marks }));
      case 'Label':
        return [{ kind: 'note', x: layer.at[0], y: layer.at[1], text: layer.text, ...marks }];
    }
    return [];
  });
  const equal = plot.equal ?? (plot.y !== undefined && sameSpan(x, plot.y));
  return { x: [x[0], x[1]], ...(plot.y ? { y: [plot.y[0], plot.y[1]] } : {}), xLabel: plot.xLabel, yLabel: plot.yLabel, ...(equal ? { equal } : {}), layers };
}

function circle(at: readonly [number, number], r: number): Point[] {
  return Array.from({ length: CIRCLE_POINTS + 1 }, (_, i) => {
    const t = (2 * Math.PI * i) / CIRCLE_POINTS;
    return [at[0] + r * Math.cos(t), at[1] + r * Math.sin(t)];
  });
}

function finiteRange(values: readonly (number | null)[]): readonly [number, number] {
  const finite = values.filter((v): v is number => v !== null && Number.isFinite(v));
  return finite.length ? [Math.min(...finite), Math.max(...finite)] : [0, 1];
}

type Plot3 = Extract<FigureNode, { type: 'Plot3' }>;

const models3 = new WeakMap<Plot3, Plot3Model>();

/** Kept per node, so a redraw reuses the mesh `scene3` caches per model. */
export function plot3Model(plot: Plot3, colorOf: ColorOf = () => undefined): Plot3Model {
  const kept = models3.get(plot);
  if (kept) return kept;
  const surfaces = plot.children.filter((layer) => layer.type === 'Surface');
  const axis = (given: Range | undefined, k: Axis): Range =>
    given ?? fitRange(plot.children.filter((layer) => layer.type !== 'Surface').flatMap((layer) => coordinates(layer, k)), surfaces.flatMap((layer) => coordinates(layer, k)));
  const [x, y, z] = [axis(plot.x, 0), axis(plot.y, 1), axis(plot.z, 2)];
  const same = [y, z].every((range) => sameSpan(x, range));
  const spans = [x, y, z].map(span);
  const parametric = surfaces.length > 0 && surfaces.every((layer) => layer.zs === undefined);
  const solid = (parametric || (plot.x === undefined && plot.y === undefined && plot.z === undefined)) && Math.max(...spans) <= MAX_SOLID_SPAN_RATIO * Math.min(...spans);
  const children = plot.children.map((layer): Layer3 => {
    if (layer.type === 'Label') return { type: 'Label', at: layer.at, text: layer.text, ...marksOf(layer, colorOf, NAMED_3D) };
    const marks = { ...(layer.id ? { id: layer.id } : {}), ...marksOf(layer, colorOf, NAMED_3D), ...(layer.label === undefined ? {} : { label: layer.label }) };
    switch (layer.type) {
      case 'Surface':
        return layer.zs ? { type: 'Fn', zs: layer.zs, x: [layer.from ?? x[0], layer.to ?? x[1]], y, ...marks } : { type: 'Fn', pts: layer.pts!, ...marks };
      case 'Shape':
        return { type: 'Shape', pts: layer.pts, ...(layer.closed ? { closed: true } : {}), ...marks };
      case 'Circle':
        return { type: 'Circle', at: layer.at, r: layer.r, ...marks };
      case 'Vector':
      case 'Segment':
        return { type: layer.type, from: layer.from, to: layer.to, ...marks };
      case 'Points':
        return { type: 'Points', pts: layer.pts, ...marks };
    }
  });
  const model: Plot3Model = { x, y, z, equal: plot.equal ?? (same || solid), view: { azimuth: plot.view?.azimuth ?? DEFAULT_VIEW.azimuth, elevation: clampElevation(plot.view?.elevation ?? DEFAULT_VIEW.elevation) }, xLabel: plot.xLabel, yLabel: plot.yLabel, zLabel: plot.zLabel, children };
  models3.set(plot, model);
  return model;
}

function coordinates(layer: PlotLayer | Plot3Layer, k: Axis): number[] {
  const at = (p: readonly number[]): number => p[k];
  switch (layer.type) {
    case 'Shape':
    case 'Points':
      return (layer.pts as readonly (DataPoint | Point3)[]).map(at);
    case 'Vector':
    case 'Segment':
      return [at(layer.from), at(layer.to)];
    case 'Label':
      return [at(layer.at)];
    case 'Circle':
      return k < 2 ? [at(layer.at) - layer.r, at(layer.at) + layer.r] : [at(layer.at)];
    case 'Region':
      return k === 0 ? [layer.from, layer.to].filter((v): v is number => v !== undefined) : [];
    case 'Fn':
      return [];
    case 'Surface':
      if (layer.zs) return k === 2 ? layer.zs.filter((z): z is number => z !== null) : [];
      return (layer.pts ?? []).flatMap((p) => (p ? [p[k]] : []));
  }
}
