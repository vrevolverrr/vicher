import type { ResolvedModel } from '@/renderer/figure/packages/plot/mixModel';
import { niceTicks, tickTexts } from '@/renderer/figure/packages/plot/plotMath';

const MIN_LEFT_MARGIN = 28;
export const TICK_CHAR_WIDTH = 7.5;
export const TICK_GAP = 8;
const Y_TITLE_WIDTH = 20;

export interface PlotLayout {
  height: number;
  margin: { top: number; right: number; bottom: number; left: number };
  plotWidth: number;
  plotHeight: number;
  shift: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  xTicks: number[];
  yTicks: number[];
  sx: (x: number) => number;
  sy: (y: number) => number;
}

/** `ticks` without the fractions when the data sits only on whole x values, as years do; a line running to an axis end is no data. */
function wholeTicks(ticks: number[], { layers }: ResolvedModel, x0: number, x1: number): number[] {
  const xs = layers.flatMap((layer) => {
    if (layer.kind === 'line' || layer.kind === 'area') return layer.points.map(([x]) => x);
    if (layer.kind === 'dot') return [layer.x];
    return layer.kind === 'arrow' ? [layer.from[0], layer.to[0]] : [];
  }).filter((x) => x !== x0 && x !== x1);
  const whole = ticks.filter(Number.isInteger);
  return xs.length && xs.every(Number.isInteger) && whole.length >= 2 ? whole : ticks;
}

export function layoutPlot(model: ResolvedModel, width: number, height: number): PlotLayout {
  const narrow = width < 480;
  const [x0, x1] = model.x;
  const [y0, y1] = model.y;
  const xTicks = wholeTicks(niceTicks(x0, x1, narrow ? 4 : 7), model, x0, x1);
  const margin = { top: 14, right: narrow ? 12 : 20, bottom: model.xLabel ? 46 : 32, left: 0 };
  const yTicks = (plotHeight: number) => niceTicks(y0, y1, Math.max(3, Math.round(plotHeight / 50)));
  const widest = Math.max(...tickTexts(yTicks(height - margin.top - margin.bottom)).map((text) => text.length));
  margin.left = Math.max(MIN_LEFT_MARGIN, Math.ceil(widest * TICK_CHAR_WIDTH) + TICK_GAP + 4) + (model.yLabel ? Y_TITLE_WIDTH : 0);
  let plotWidth = width - margin.left - margin.right;
  const last = xTicks[xTicks.length - 1];
  if (last !== undefined && last > x0) {
    const lastTickHalfWidth = (tickTexts(xTicks).at(-1)!.length * TICK_CHAR_WIDTH) / 2;
    plotWidth = Math.min(plotWidth, (width - margin.left - lastTickHalfWidth) / ((last - x0) / (x1 - x0)));
  }
  let plotHeight = height - margin.top - margin.bottom;
  // At equal scale the plot keeps the larger scale that fits both ranges: it is centred across the spare width, or
  // drawn shorter than asked.
  let shift = 0;
  if (model.equal) {
    const scale = Math.min(plotWidth / (x1 - x0), plotHeight / (y1 - y0));
    shift = (plotWidth - (x1 - x0) * scale) / 2;
    margin.left += shift;
    plotWidth -= 2 * shift;
    height -= Math.round(plotHeight - (y1 - y0) * scale);
    plotHeight = height - margin.top - margin.bottom;
  }
  const left = margin.left;
  return {
    height, margin, plotWidth, plotHeight, shift, x0, x1, y0, y1, xTicks, yTicks: yTicks(plotHeight),
    sx: (x) => left + ((x - x0) / (x1 - x0)) * plotWidth,
    sy: (y) => margin.top + (1 - (y - y0) / (y1 - y0)) * plotHeight,
  };
}
