/**
 * Hardcoded model pricing for estimated cost calculation.
 *
 * Sources:
 *   Anthropic: https://platform.claude.com/docs/en/about-claude/pricing  (verified 2026-12-21)
 *   Google:    https://ai.google.dev/gemini-api/docs/pricing             (verified 2026-07-10)
 *   OpenAI:    https://developers.openai.com/api/docs/pricing            (verified 2026-12-21)
 *
 * Cache multipliers are per-provider or per-model-generation
 * (see CLAUDE_CACHE* / OPENAI_CACHE* / GEMINI_CACHE).
 *
 * Costs are computed from totals aggregated per (model, is_fast_mode), not per
 * request, so prompt-length surcharges (Haiku 5.5 >100k, OpenAI >272k) can't
 * be applied; those models are billed at their short-prompt tier.
 * Copilot rows inherit multipliers from whichever provider-model they normalize to,
 * since Copilot sessions delegate to Claude, Gemini, or OpenAI under the hood.
 */

interface CacheMultipliers {
  cacheWrite5mMult: number; // multiplier on input price
  cacheWrite1hMult: number;
  cacheReadMult: number;
}

interface ModelPricing extends CacheMultipliers {
  input: number;  // $ per MTok
  output: number; // $ per MTok
  fastMult?: number; // fast-mode price multiplier; defaults to FAST_MODE_MULTIPLIER
}

// Claude: 5m write 1.25x, 1h write 2x, cache read 0.1x (per Anthropic docs).
const CLAUDE_CACHE: CacheMultipliers = { cacheWrite5mMult: 1.25, cacheWrite1hMult: 2.0, cacheReadMult: 0.1 };
// Opus 5.5 / Sonnet 5.5: same writes, cache reads cut to 0.05x.
const CLAUDE_CACHE_READ_5PCT: CacheMultipliers = { ...CLAUDE_CACHE, cacheReadMult: 0.05 };
// Fable/Mythos 5.1 and 5.2: same writes, cache reads cut to 0.025x.
const CLAUDE_CACHE_READ_2_5PCT: CacheMultipliers = { ...CLAUDE_CACHE, cacheReadMult: 0.025 };
// OpenAI: cached input is 10% of input; most older models have no separate per-token write charge.
const OPENAI_CACHE: CacheMultipliers = { cacheWrite5mMult: 0, cacheWrite1hMult: 0, cacheReadMult: 0.1 };
// GPT-5.6 and later: cache writes are billed at 1.25x uncached input.
const OPENAI_CACHE_WITH_WRITES: CacheMultipliers = { cacheWrite5mMult: 1.25, cacheWrite1hMult: 1.25, cacheReadMult: 0.1 };
// GPT-6.1 Sol/Terra, GPT-6.2 and GPT-6.3: cache writes as above, cached input cut to 5% of input.
const OPENAI_CACHE_WITH_WRITES_READ_5PCT: CacheMultipliers = { ...OPENAI_CACHE_WITH_WRITES, cacheReadMult: 0.05 };
// Gemini: cached input ≈ 25% of input on 2.5 Pro/Flash; no per-token write charge.
const GEMINI_CACHE: CacheMultipliers = { cacheWrite5mMult: 0, cacheWrite1hMult: 0, cacheReadMult: 0.25 };

// Keyed by normalized model version (e.g. "opus-4.6")
const MODEL_PRICING: Record<string, ModelPricing> = {
  // Fable 5.2 is cheaper than Fable 5.1; fast mode is $16/$80, i.e. 2x base.
  'fable-5.2':  { input: 8,    output: 40,   fastMult: 2, ...CLAUDE_CACHE_READ_2_5PCT },
  'fable-5.1':  { input: 10,   output: 50,   ...CLAUDE_CACHE_READ_2_5PCT },
  'fable-5':    { input: 10,   output: 50,   ...CLAUDE_CACHE },
  // Mythos (limited availability) is priced identically to the matching Fable release.
  'mythos-5.2': { input: 8,    output: 40,   fastMult: 2, ...CLAUDE_CACHE_READ_2_5PCT },
  'mythos-5.1': { input: 10,   output: 50,   ...CLAUDE_CACHE_READ_2_5PCT },
  'mythos-5':   { input: 10,   output: 50,   ...CLAUDE_CACHE },
  // Opus 5.5 is cheaper than Opus 5; fast mode is $8/$40, i.e. 2x base.
  'opus-5.5':   { input: 4,    output: 20,   fastMult: 2, ...CLAUDE_CACHE_READ_5PCT },
  // Opus 5 keeps Opus 4.8 pricing; fast mode is $10/$50, i.e. 2x base.
  'opus-5':     { input: 5,    output: 25,   fastMult: 2, ...CLAUDE_CACHE },
  // Opus 4.8 fast mode is 2x base ($10/$50), cheaper than the legacy 6x fast tier.
  'opus-4.8':   { input: 5,    output: 25,   fastMult: 2, ...CLAUDE_CACHE },
  'opus-4.7':   { input: 5,    output: 25,   ...CLAUDE_CACHE },
  'opus-4.6':   { input: 5,    output: 25,   ...CLAUDE_CACHE },
  'opus-4.5':   { input: 5,    output: 25,   ...CLAUDE_CACHE },
  'opus-4.1':   { input: 15,   output: 75,   ...CLAUDE_CACHE },
  'opus-4':     { input: 15,   output: 75,   ...CLAUDE_CACHE },
  'sonnet-5.5': { input: 2,    output: 10,   ...CLAUDE_CACHE_READ_5PCT },
  // Sonnet 5 launched at $3/$15 with a $2/$10 intro rate; Anthropic made $2/$10
  // permanent (the 2026-09-01 increase was cancelled).
  'sonnet-5':   { input: 2,    output: 10,   ...CLAUDE_CACHE },
  'sonnet-4.6': { input: 3,    output: 15,   ...CLAUDE_CACHE },
  'sonnet-4.5': { input: 3,    output: 15,   ...CLAUDE_CACHE },
  'sonnet-4':   { input: 3,    output: 15,   ...CLAUDE_CACHE },
  'sonnet-3.7': { input: 3,    output: 15,   ...CLAUDE_CACHE },
  // Haiku 5.5 is $0.50/$2.50 for prompts over 100k tokens (see header note); we bill the <=100k tier.
  'haiku-5.5':  { input: 0.10, output: 0.50, ...CLAUDE_CACHE },
  'haiku-4.5':  { input: 1,    output: 5,    ...CLAUDE_CACHE },
  'haiku-3.5':  { input: 0.80, output: 4,    ...CLAUDE_CACHE },
  'haiku-3':    { input: 0.25, output: 1.25, ...CLAUDE_CACHE },
};

/**
 * Gemini model pricing (Developer API, ≤200k context tier).
 * Keyed by normalized Gemini model name (output of normalizeGeminiModel).
 * Thinking tokens are billed at the output rate.
 * Models with tiered pricing (≤200k / >200k) use the lower tier.
 */
const GEMINI_PRICING: Record<string, ModelPricing> = {
  'gemini-3.1-pro':        { input: 2.00,  output: 12.00, ...GEMINI_CACHE },
  'gemini-3.1-flash-lite': { input: 0.25,  output: 1.50,  ...GEMINI_CACHE },
  'gemini-3-flash':        { input: 0.50,  output: 3.00,  ...GEMINI_CACHE },
  'gemini-2.5-pro':        { input: 1.25,  output: 10.00, ...GEMINI_CACHE },
  'gemini-2.5-flash':      { input: 0.30,  output: 2.50,  ...GEMINI_CACHE },
  'gemini-2.5-flash-lite': { input: 0.10,  output: 0.40,  ...GEMINI_CACHE },
  'gemini-2.0-flash':      { input: 0.10,  output: 0.40,  ...GEMINI_CACHE }, // deprecated, shutdown June 2026
};

/**
 * OpenAI model pricing. Codex models use the same underlying API pricing.
 */
const OPENAI_PRICING: Record<string, ModelPricing> = {
  // Short-context (<=272K) standard tier. Long context is 2x; we bill the short tier.
  'gpt-6.3-astra':      { input: 8.00,  output: 40.00, ...OPENAI_CACHE_WITH_WRITES_READ_5PCT },
  'gpt-6.2-astra':      { input: 8.00,  output: 40.00, ...OPENAI_CACHE_WITH_WRITES_READ_5PCT },
  'gpt-6.2-sol':        { input: 2.00,  output: 10.00, ...OPENAI_CACHE_WITH_WRITES_READ_5PCT },
  'gpt-6-astra':        { input: 10.00, output: 50.00, ...OPENAI_CACHE_WITH_WRITES },
  'gpt-6.1-sol':        { input: 2.00,  output: 10.00, ...OPENAI_CACHE_WITH_WRITES_READ_5PCT },
  'gpt-6.1-terra':      { input: 1.00,  output: 5.00,  ...OPENAI_CACHE_WITH_WRITES_READ_5PCT },
  'gpt-6-sol':          { input: 2.00,  output: 10.00, ...OPENAI_CACHE_WITH_WRITES },
  'gpt-6-luna':         { input: 0.10,  output: 0.50,  ...OPENAI_CACHE_WITH_WRITES },
  // GPT-5.6 Sol promotional pricing ($4/$20) ended 2026-11-30.
  'gpt-5.6':            { input: 5.00,  output: 30.00, ...OPENAI_CACHE_WITH_WRITES },
  'gpt-5.6-sol':        { input: 5.00,  output: 30.00, ...OPENAI_CACHE_WITH_WRITES },
  'gpt-5.6-terra':      { input: 2.00,  output: 12.00, ...OPENAI_CACHE_WITH_WRITES },
  'gpt-5.6-luna':       { input: 0.20,  output: 1.20,  ...OPENAI_CACHE_WITH_WRITES },
  'gpt-5.5':            { input: 5.00,  output: 30.00, ...OPENAI_CACHE },
  'gpt-5.4':            { input: 2.50,  output: 15.00, ...OPENAI_CACHE },
  'gpt-5.4-mini':       { input: 0.75,  output: 4.50,  ...OPENAI_CACHE },
  'gpt-5.4-nano':       { input: 0.20,  output: 1.25,  ...OPENAI_CACHE },
  'gpt-5.3-codex':      { input: 1.75,  output: 14.00, ...OPENAI_CACHE },
  'gpt-5.2':            { input: 1.75,  output: 14.00, ...OPENAI_CACHE },
  'gpt-5.2-codex':      { input: 1.75,  output: 14.00, ...OPENAI_CACHE },
  'gpt-5.1':            { input: 1.25,  output: 10.00, ...OPENAI_CACHE },
  'gpt-5.1-codex':      { input: 1.25,  output: 10.00, ...OPENAI_CACHE },
  'gpt-5.1-codex-max':  { input: 1.25,  output: 10.00, ...OPENAI_CACHE },
  'gpt-5.1-codex-mini': { input: 0.25,  output: 2.00,  ...OPENAI_CACHE },
  'gpt-5':              { input: 1.25,  output: 10.00, ...OPENAI_CACHE },
};

const FAST_MODE_MULTIPLIER = 6;

/**
 * Normalize full model name to version key for pricing lookup.
 * "claude-opus-4-6" → "opus-4.6"
 * "claude-sonnet-4-5-20251022" → "sonnet-4.5"
 * "claude-haiku-4-5" → "haiku-4.5"
 * "claude-fable-5-1" → "fable-5.1"
 * "claude-mythos-5-2" → "mythos-5.2"
 */
export function normalizeModelVersion(model: string): string {
  // Strip "claude-" prefix
  let name = model.replace(/^claude-/, '');
  // Strip date suffix like "-20251022"
  name = name.replace(/-\d{8}$/, '');
  // Known families and their position in the name
  const families = ['fable', 'mythos', 'opus', 'sonnet', 'haiku'];
  for (const family of families) {
    if (name.startsWith(family)) {
      const versionPart = name.slice(family.length + 1); // skip "family-"
      // Convert "4-6" → "4.6", "4-5" → "4.5", "4" → "4"
      const version = versionPart.replace(/-/, '.');
      return version ? `${family}-${version}` : family;
    }
  }
  return name; // Unknown model, return as-is
}

/**
 * Normalize a Gemini model name for display.
 * "models/gemini-2.5-pro-preview-05-06" → "gemini-2.5-pro"
 * "gemini-2.5-flash-lite-preview-04-17" → "gemini-2.5-flash-lite"
 */
export function normalizeGeminiModel(model: string): string {
  let name = model.replace(/^models\//, '');
  name = name.replace(/-(preview|exp|latest)(-\d{2,4}(-\d{2})?)?$/, '');
  name = name.replace(/-\d{8}$/, '');
  return name;
}

/**
 * Normalize a Copilot model name for display.
 * Copilot sessions can use models from multiple providers:
 * "claude-sonnet-4.5" → "sonnet-4.5"   (delegates to normalizeModelVersion)
 * "models/gemini-2.5-pro" → "gemini-2.5-pro"  (delegates to normalizeGeminiModel)
 * "gpt-5.4" → "gpt-5.4"               (passthrough)
 */
export function normalizeCopilotModel(model: string): string {
  if (model.startsWith('claude-')) return normalizeModelVersion(model);
  if (model.startsWith('models/') || model.startsWith('gemini')) return normalizeGeminiModel(model);
  return model;
}

/** Normalize to family name: "fable", "mythos", "opus", "sonnet", "haiku", "gpt", or "unknown". */
export function normalizeModelFamily(model: string): string {
  const lower = model.toLowerCase();
  if (lower.includes('fable')) return 'fable';
  if (lower.includes('mythos')) return 'mythos';
  if (lower.includes('opus')) return 'opus';
  if (lower.includes('sonnet')) return 'sonnet';
  if (lower.includes('haiku')) return 'haiku';
  if (lower.includes('gemini')) return 'gemini';
  if (lower.includes('gpt')) return 'gpt';
  return 'unknown';
}

const warnedUnknownModels = new Set<string>();

/** Estimate cost in USD for a set of token counts. */
export function estimateCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cacheWrite5m: number,
  cacheWrite1h: number,
  cacheRead: number,
  isFastMode: boolean,
): number {
  const version = normalizeModelVersion(model);
  let pricing = MODEL_PRICING[version];
  if (!pricing) {
    // Try Gemini pricing with Gemini-specific normalization
    pricing = GEMINI_PRICING[normalizeGeminiModel(model)];
  }
  if (!pricing) {
    // Try OpenAI pricing (Codex models use clean names, no normalization needed)
    pricing = OPENAI_PRICING[model];
  }
  if (!pricing) {
    if (!warnedUnknownModels.has(model)) {
      warnedUnknownModels.add(model);
      console.warn(`[token-cost] No pricing for model "${model}"; cost reported as $0`);
    }
    return 0;
  }

  const multiplier = isFastMode ? (pricing.fastMult ?? FAST_MODE_MULTIPLIER) : 1;
  const cost =
    (inputTokens * pricing.input +
      outputTokens * pricing.output +
      cacheWrite5m * pricing.input * pricing.cacheWrite5mMult +
      cacheWrite1h * pricing.input * pricing.cacheWrite1hMult +
      cacheRead * pricing.input * pricing.cacheReadMult) *
    multiplier / 1_000_000;

  return Math.round(cost * 1_000_000) / 1_000_000; // 6 decimal places
}
