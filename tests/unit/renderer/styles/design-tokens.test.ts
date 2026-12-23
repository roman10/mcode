import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { darkTheme, theme } from '../../../../src/renderer/styles/theme';

/**
 * Regression guards for the renderer design-token layer defined in
 * src/renderer/styles/global.css `@theme`:
 *   - WCAG contrast of every text / status / feedback / series colour on the
 *     surfaces it is used on,
 *   - the xterm theme (which needs literals) staying in sync with the tokens,
 *   - no raw Tailwind palette classes, hex literals or arbitrary font sizes
 *     creeping back into components.
 */

const ROOT = path.resolve(__dirname, '../../../..');
const RENDERER = path.join(ROOT, 'src/renderer');
const GLOBAL_CSS = path.join(RENDERER, 'styles/global.css');

// ---------------------------------------------------------------------------
// Token parsing + WCAG maths
// ---------------------------------------------------------------------------

function readThemeBlock(): string {
  const css = fs.readFileSync(GLOBAL_CSS, 'utf8');
  const match = css.match(/@theme(?:\s+static)?\s*\{([\s\S]*?)\n\}/);
  if (!match) throw new Error('No @theme block in global.css');
  return match[1];
}

function parseColorTokens(): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const m of readThemeBlock().matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    tokens[m[1]] = m[2].toLowerCase();
  }
  return tokens;
}

type Rgb = [number, number, number];

function hexToRgb(hex: string): Rgb {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
}

function luminance([r, g, b]: Rgb): number {
  const lin = (c: number): number => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** `fg` at `alpha` composited over `bg` — what `bg-x/15` renders as. */
function tint(fg: Rgb, bg: Rgb, alpha: number): Rgb {
  return fg.map((c, i) => c * alpha + bg[i] * (1 - alpha)) as Rgb;
}

const AA = 4.5;
const tokens = parseColorTokens();
const rgb = (name: string): Rgb => {
  const hex = tokens[name];
  if (!hex) throw new Error(`Missing colour token --color-${name}`);
  return hexToRgb(hex);
};

const SURFACES = ['bg-primary', 'bg-terminal', 'bg-secondary', 'bg-elevated', 'bg-hover'];
const TEXT = ['text-primary', 'text-secondary', 'text-muted'];
const STATUS = ['status-attention', 'status-working', 'status-starting', 'status-ready', 'status-scheduled', 'status-detached', 'status-ended'];
const FEEDBACK = ['danger', 'success', 'warning', 'info'];
const SERIES = Object.keys(tokens).filter((t) => t.startsWith('series-'));

describe('design tokens: palette', () => {
  it('defines the surface, border, text, accent, status and feedback layers', () => {
    for (const name of [
      ...SURFACES, ...TEXT, 'text-inverse',
      'border-subtle', 'border-default', 'border-strong', 'border-focus', 'accent',
      ...STATUS, ...FEEDBACK,
    ]) {
      expect(tokens[name], `--color-${name}`).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(SERIES.length).toBeGreaterThanOrEqual(8);
  });

  it('orders surfaces from darkest ground to lightest hover', () => {
    const lums = SURFACES.map((s) => luminance(rgb(s)));
    expect([...lums].sort((a, b) => a - b)).toEqual(lums);
  });

  it('keeps a visible primary > secondary > muted text hierarchy', () => {
    const [p, s, m] = TEXT.map((t) => luminance(rgb(t)));
    expect(p).toBeGreaterThan(s);
    expect(s).toBeGreaterThan(m);
    expect(contrast(rgb('text-primary'), rgb('text-secondary'))).toBeGreaterThan(1.5);
    expect(contrast(rgb('text-secondary'), rgb('text-muted'))).toBeGreaterThan(1.2);
  });
});

describe('design tokens: WCAG AA contrast', () => {
  const pairs: Array<[string, string]> = [];
  for (const fg of [...TEXT, ...STATUS, ...FEEDBACK, 'accent']) {
    for (const bg of SURFACES) pairs.push([fg, bg]);
  }

  it.each(pairs)('%s on %s is at least 4.5:1', (fg, bg) => {
    expect(contrast(rgb(fg), rgb(bg))).toBeGreaterThanOrEqual(AA);
  });

  // Chips: `bg-x/15 text-x` on panels and raised cards.
  const chipPairs: Array<[string, string]> = [];
  for (const fg of [...SERIES, ...FEEDBACK, 'status-attention', 'accent']) {
    for (const bg of ['bg-secondary', 'bg-elevated']) chipPairs.push([fg, bg]);
  }

  it.each(chipPairs)('%s on a /15 tint of itself over %s is at least 4.5:1', (fg, bg) => {
    expect(contrast(rgb(fg), tint(rgb(fg), rgb(bg), 0.15))).toBeGreaterThanOrEqual(AA);
  });

  it.each(['accent', 'danger', 'success', 'warning', 'status-attention'])(
    'text-inverse on a solid %s fill is at least 4.5:1',
    (fill) => {
      expect(contrast(rgb('text-inverse'), rgb(fill))).toBeGreaterThanOrEqual(AA);
    },
  );
});

describe('design tokens: xterm theme', () => {
  it('mirrors bg-terminal / text-primary / accent from global.css', () => {
    expect(String(darkTheme.background).toLowerCase()).toBe(tokens['bg-terminal']);
    expect(String(darkTheme.cursorAccent).toLowerCase()).toBe(tokens['bg-terminal']);
    expect(String(darkTheme.foreground).toLowerCase()).toBe(tokens['text-primary']);
    expect(String(darkTheme.cursor).toLowerCase()).toBe(tokens['accent']);
    expect(theme.bg.terminal.toLowerCase()).toBe(tokens['bg-terminal']);
  });

  it('is not pure black', () => {
    expect(String(darkTheme.background).toLowerCase()).not.toBe('#000000');
  });

  // `black` is a background colour in practice; every other ANSI colour is
  // routinely used as foreground text on the default background.
  const ansi = [
    'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
    'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue',
    'brightMagenta', 'brightCyan', 'brightWhite',
  ] as const;

  it.each(ansi)('ANSI %s is legible (>= 4.5:1) on the terminal background', (name) => {
    const fg = hexToRgb(String(darkTheme[name]));
    expect(contrast(fg, rgb('bg-terminal'))).toBeGreaterThanOrEqual(AA);
  });
});

// ---------------------------------------------------------------------------
// Source scan
// ---------------------------------------------------------------------------

/**
 * Files allowed to contain raw colour values:
 * - global.css is where the tokens are defined.
 * - theme.ts is the xterm ITheme; xterm paints on a canvas/WebGL and cannot
 *   resolve CSS variables, so it needs literals (kept in sync by the test above).
 */
const RAW_COLOR_ALLOWLIST = new Set([
  'src/renderer/styles/global.css',
  'src/renderer/styles/theme.ts',
]);

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSourceFiles(full));
    else if (/\.(tsx?|css)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const sources = listSourceFiles(RENDERER).map((file) => ({
  rel: path.relative(ROOT, file).split(path.sep).join('/'),
  text: fs.readFileSync(file, 'utf8'),
}));

const TW_PALETTE =
  'red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone';
const TW_COLOR_UTILS =
  'bg|text|border(?:-[trblxyse])?|ring(?:-offset)?|outline|fill|stroke|from|via|to|divide|shadow|inset-shadow|decoration|accent|caret|placeholder';
const PALETTE_CLASS = new RegExp(
  `(?<![\\w-])(?:${TW_COLOR_UTILS})-(?:(?:${TW_PALETTE})-\\d{2,3}|black|white)(?![\\w-])`,
  'g',
);
const PALETTE_VAR = new RegExp(`--color-(?:${TW_PALETTE})-\\d{2,3}|--color-(?:black|white)\\b`, 'g');
const HEX_LITERAL = /(?<![&\w])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;
const RGB_LITERAL = /\b(?:rgba?|hsla?)\(\s*\d/g;
const ARBITRARY_FONT_SIZE = /(?<![\w-])text-\[\d+(?:\.\d+)?(?:px|rem|em)\]/g;

function findAll(re: RegExp, skipAllowlisted: boolean): string[] {
  const hits: string[] = [];
  for (const { rel, text } of sources) {
    if (skipAllowlisted && RAW_COLOR_ALLOWLIST.has(rel)) continue;
    text.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(re)) hits.push(`${rel}:${i + 1}: ${m[0]}`);
    });
  }
  return hits;
}

describe('design tokens: no raw colours in src/renderer', () => {
  it('uses no raw Tailwind palette colour classes', () => {
    expect(findAll(PALETTE_CLASS, false)).toEqual([]);
  });

  it('references no Tailwind palette CSS variables', () => {
    expect(findAll(PALETTE_VAR, false)).toEqual([]);
  });

  it('has no hex colour literals outside the allowlist', () => {
    expect(findAll(HEX_LITERAL, true)).toEqual([]);
  });

  it('has no rgb()/hsl() colour literals outside the allowlist', () => {
    expect(findAll(RGB_LITERAL, true)).toEqual([]);
  });

  it('uses named font-size tokens instead of arbitrary text-[Npx] sizes', () => {
    expect(findAll(ARBITRARY_FONT_SIZE, false)).toEqual([]);
  });

  // Tailwind silently drops classes for tokens that don't exist (this once
  // hid `hover:bg-bg-tertiary`), so check every token-family reference.
  it('only references colour tokens that are defined', () => {
    const used = new Set<string>();
    const families = [
      /--color-([a-z0-9-]+?)\)/g,
      /(?<![\w-])(?:bg|text|border(?:-[trblxy])?|ring|outline|fill|stroke|divide)-((?:status|series)-[a-z]+)(?![\w-])/g,
      /(?<![\w-])bg-(bg-[a-z]+)(?![\w-])/g,
      /(?<![\w-])text-(text-[a-z]+)(?![\w-])/g,
      /(?<![\w-])border(?:-[trblxy])?-(border-[a-z]+)(?![\w-])/g,
    ];
    for (const { rel, text } of sources) {
      if (rel === 'src/renderer/styles/global.css') continue;
      for (const re of families) for (const m of text.matchAll(re)) used.add(`${rel}: ${m[1]}`);
    }
    const undefinedTokens = [...used].filter((u) => !(u.split(': ')[1] in tokens));
    expect(undefinedTokens).toEqual([]);
  });
});
