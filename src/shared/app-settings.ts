/**
 * Typed registry for user settings that are stored as strings in the
 * `preferences` table. Shared by main (reads them for native-shell behavior)
 * and renderer (Settings dialog + settings-store), so key names, defaults and
 * validation cannot drift between processes.
 *
 * Defaults reproduce the behavior mcode had before each became a setting.
 */
import {
  DEFAULT_SCROLLBACK_LINES,
  SCROLLBACK_PRESETS,
  TERMINAL_FONT_SIZE,
} from './constants';

export const TERMINAL_FONT_SIZE_MIN = 8;
export const TERMINAL_FONT_SIZE_MAX = 32;

interface BoolSetting {
  key: string;
  kind: 'bool';
  default: boolean;
}

interface IntSetting {
  key: string;
  kind: 'int';
  default: number;
  min?: number;
  max?: number;
  /** When set, only these values are accepted. */
  allowed?: readonly number[];
}

interface EnumSetting {
  key: string;
  kind: 'enum';
  default: string;
  options: readonly string[];
}

type SettingDef = BoolSetting | IntSetting | EnumSetting;

export const APP_SETTINGS = {
  /** macOS notification when a session newly needs the user (mcode unfocused). */
  notifyOnAttention: { key: 'notifyOnAttention', kind: 'bool', default: true },
  /** Dock badge with the number of sessions waiting for the user. */
  dockBadge: { key: 'dockBadgeEnabled', kind: 'bool', default: true },
  /** Ask before closing the window while agent sessions are running. */
  confirmCloseWithSessions: { key: 'confirmCloseWithSessions', kind: 'bool', default: true },
  /** Font size every terminal starts at (and Cmd+0 resets to). */
  terminalFontSize: {
    key: 'terminalFontSize',
    kind: 'int',
    default: TERMINAL_FONT_SIZE,
    min: TERMINAL_FONT_SIZE_MIN,
    max: TERMINAL_FONT_SIZE_MAX,
  },
  /** Scrollback for sessions without their own per-session value. */
  defaultScrollbackLines: {
    key: 'defaultScrollbackLines',
    kind: 'int',
    default: DEFAULT_SCROLLBACK_LINES,
    allowed: SCROLLBACK_PRESETS,
  },
  /**
   * Keep scrollback when agent TUIs erase the screen (suppresses ED3). Live:
   * open terminals install/remove the suppression on change.
   */
  terminalPreserveScrollback: { key: 'terminalPreserveScrollback', kind: 'bool', default: false },
  /** Vim keybindings (and editing) in the file viewer. */
  editorVimEnabled: { key: 'editorVimEnabled', kind: 'bool', default: false },
  /** Sidebar tab listing hook events. */
  showActivityTab: { key: 'showActivityTab', kind: 'bool', default: false },
  /** How the Kanban view picks a project. */
  kanbanProjectSwitcher: {
    key: 'kanbanProjectSwitcher',
    kind: 'enum',
    default: 'dropdown',
    options: ['dropdown', 'tabs'],
  },
  /** Count commits on every branch instead of only the default branch. Main rescans on change. */
  commitScanAllBranches: { key: 'commitScanAllBranches', kind: 'bool', default: false },
  /** Localhost MCP server for external agents. Read once at startup: takes effect after restart. */
  mcpServerEnabled: { key: 'mcpServerEnabled', kind: 'bool', default: false },
} as const satisfies Record<string, SettingDef>;

export type AppSettingName = keyof typeof APP_SETTINGS;
type ValueOf<D> = D extends { kind: 'bool' }
  ? boolean
  : D extends { kind: 'int' }
    ? number
    : D extends { kind: 'enum'; options: readonly (infer O)[] }
      ? O
      : never;
export type AppSettings = { [K in AppSettingName]: ValueOf<(typeof APP_SETTINGS)[K]> };

export const APP_SETTING_NAMES = Object.keys(APP_SETTINGS) as AppSettingName[];

export function defaultAppSettings(): AppSettings {
  const out = {} as Record<AppSettingName, unknown>;
  for (const name of APP_SETTING_NAMES) out[name] = APP_SETTINGS[name].default;
  return out as AppSettings;
}

function clampInt(def: IntSetting, n: number): number | null {
  if (!Number.isFinite(n)) return null;
  const v = Math.round(n);
  if (def.allowed) return def.allowed.includes(v) ? v : null;
  return Math.min(def.max ?? v, Math.max(def.min ?? v, v));
}

/**
 * Validate a typed value for a setting. Returns the normalized value, or null
 * when the value has the wrong type or is not an accepted choice.
 */
export function coerceAppSetting<K extends AppSettingName>(
  name: K,
  value: unknown,
): AppSettings[K] | null {
  const def: SettingDef = APP_SETTINGS[name];
  if (def.kind === 'bool') {
    return (typeof value === 'boolean' ? value : null) as AppSettings[K] | null;
  }
  if (def.kind === 'enum') {
    return (typeof value === 'string' && def.options.includes(value) ? value : null) as
      | AppSettings[K]
      | null;
  }
  if (typeof value !== 'number') return null;
  return clampInt(def, value) as AppSettings[K] | null;
}

/** Parse the stored string; missing or invalid values yield the default. */
export function parseAppSetting<K extends AppSettingName>(
  name: K,
  raw: string | null,
): AppSettings[K] {
  const def: SettingDef = APP_SETTINGS[name];
  if (raw === null) return def.default as AppSettings[K];
  const typed = def.kind === 'bool' ? raw === 'true' : def.kind === 'int' ? Number(raw) : raw;
  return (coerceAppSetting(name, typed) ?? def.default) as AppSettings[K];
}

export function serializeAppSetting<K extends AppSettingName>(
  _name: K,
  value: AppSettings[K],
): string {
  return String(value);
}
