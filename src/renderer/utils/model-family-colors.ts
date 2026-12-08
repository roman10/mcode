/**
 * Chip colours per model family (tile ModelPill and the cost breakdown).
 * Categorical `series-*` tokens from styles/global.css; literal strings so
 * Tailwind's source scan finds them.
 */
export const MODEL_FAMILY_CHIP_CLASSES: Record<string, string> = {
  fable: 'bg-series-fuchsia/15 text-series-fuchsia',
  mythos: 'bg-series-rose/15 text-series-rose',
  opus: 'bg-series-purple/15 text-series-purple',
  sonnet: 'bg-series-blue/15 text-series-blue',
  haiku: 'bg-series-green/15 text-series-green',
  gemini: 'bg-series-amber/15 text-series-amber',
  gpt: 'bg-series-teal/15 text-series-teal',
  unknown: 'bg-series-grey/15 text-series-grey',
};
