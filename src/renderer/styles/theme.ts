import type { ITheme } from '@xterm/xterm';

/**
 * Literal mirror of the design tokens in styles/global.css `@theme`.
 * xterm paints on a canvas / WebGL and cannot resolve CSS variables, so the
 * values it needs are duplicated here; tests/unit/renderer/styles/
 * design-tokens.test.ts fails if they drift from global.css.
 * Colours only — terminal font handling lives elsewhere.
 */
export const theme = {
  bg: {
    primary: '#0b0d10',
    secondary: '#12151a',
    elevated: '#191d24',
    terminal: '#0e1014',
  },
  border: {
    default: '#262b35',
    focus: '#6ea8fe',
  },
  text: {
    primary: '#e9ecf1',
    secondary: '#a7aebb',
    muted: '#868e9c',
  },
  accent: '#6ea8fe',
};

export const darkTheme: ITheme = {
  background: theme.bg.terminal,
  foreground: theme.text.primary,
  cursor: theme.accent,
  cursorAccent: theme.bg.terminal,
  selectionBackground: '#28456e',
  selectionForeground: theme.text.primary,
  // ANSI palette: GitHub-dark hues, each ≥ 4.5:1 on bg.terminal except
  // `black`, which programs use as a background colour.
  black: '#484f58',
  red: '#ff7b72',
  green: '#3fb950',
  yellow: '#d29922',
  blue: '#6ea8fe',
  magenta: '#bc8cff',
  cyan: '#39c5cf',
  white: '#b1bac4',
  brightBlack: theme.text.muted,
  brightRed: '#ffa198',
  brightGreen: '#56d364',
  brightYellow: '#e3b341',
  brightBlue: '#8cc8ff',
  brightMagenta: '#d2a8ff',
  brightCyan: '#56d4dd',
  brightWhite: '#f0f6fc',
};
