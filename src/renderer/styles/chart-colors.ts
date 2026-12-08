/**
 * CSS colour strings for SVG charts, graph lanes and icons — code that needs a
 * colour value rather than a Tailwind class. Every value resolves to a token
 * from styles/global.css, so retuning the palette there retunes these too.
 * Apply them through the `style` prop (`style={{ fill }}`), not SVG
 * presentation attributes, so `var()` is always resolved.
 */

/** Categorical hues (`--color-series-*`). */
export const SERIES_COLORS = {
  blue: 'var(--color-series-blue)',
  sky: 'var(--color-series-sky)',
  green: 'var(--color-series-green)',
  emerald: 'var(--color-series-emerald)',
  teal: 'var(--color-series-teal)',
  purple: 'var(--color-series-purple)',
  fuchsia: 'var(--color-series-fuchsia)',
  pink: 'var(--color-series-pink)',
  rose: 'var(--color-series-rose)',
  orange: 'var(--color-series-orange)',
  amber: 'var(--color-series-amber)',
  grey: 'var(--color-series-grey)',
} as const;

export type SeriesColorName = keyof typeof SERIES_COLORS;

/** A lighter companion of a series hue (e.g. a rolling-average line over its bars). */
export function lighten(color: string, whiteShare = 35): string {
  return `color-mix(in srgb, ${color} ${100 - whiteShare}%, white)`;
}

/** Semantic colours used by charts (insertions / deletions, reference lines). */
export const CHART_COLORS = {
  insert: 'var(--color-success)',
  delete: 'var(--color-danger)',
  reference: 'var(--color-text-muted)',
  nodeOutline: 'var(--color-bg-primary)',
} as const;

/** Git graph lane colours, cycled per branch. */
export const LANE_COLORS: readonly string[] = [
  SERIES_COLORS.blue,
  SERIES_COLORS.green,
  SERIES_COLORS.purple,
  SERIES_COLORS.orange,
  SERIES_COLORS.pink,
  SERIES_COLORS.sky,
  SERIES_COLORS.amber,
];
