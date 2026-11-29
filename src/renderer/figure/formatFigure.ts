const SIGNIFICANT_DIGITS = 6;

export function formatFigure(value: unknown): string {
  return typeof value === 'number' ? String(+value.toPrecision(SIGNIFICANT_DIGITS)) : String(value ?? '');
}
