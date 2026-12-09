import { create } from 'zustand';
import {
  APP_SETTINGS,
  APP_SETTING_NAMES,
  coerceAppSetting,
  defaultAppSettings,
  parseAppSetting,
  serializeAppSetting,
  type AppSettingName,
  type AppSettings,
} from '@shared/app-settings';

interface SettingsState {
  settings: AppSettings;
  /** Validate, apply optimistically and persist. Returns the stored value, or null if rejected. */
  set<K extends AppSettingName>(name: K, value: unknown): AppSettings[K] | null;
  load(): Promise<void>;
}

/**
 * Renderer copy of the typed settings in `shared/app-settings` — the single
 * source of truth for every Settings-dialog value except Prevent sleep. Main
 * reads the same preference keys (dock badge, close confirmation, commit
 * scope, MCP server) and is told about writes via its preference listeners.
 * `load()` re-reads from the DB; the dialog calls it on open because main can
 * write some keys directly (commits_set_scan_mode).
 */
/** Bumped on every local write so an overlapping load() keeps the newer value. */
const writeCounts = new Map<AppSettingName, number>();

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: defaultAppSettings(),

  set(name, value) {
    const next = coerceAppSetting(name, value);
    if (next === null) return null;
    writeCounts.set(name, (writeCounts.get(name) ?? 0) + 1);
    const prev = get().settings[name];
    set((s) => ({ settings: { ...s.settings, [name]: next } }));
    window.mcode.preferences
      .set(APP_SETTINGS[name].key, serializeAppSetting(name, next))
      .catch(() => set((s) => ({ settings: { ...s.settings, [name]: prev } })));
    return next;
  },

  async load() {
    const before = new Map(writeCounts);
    const entries = await Promise.all(
      APP_SETTING_NAMES.map(async (name) => {
        const raw = await window.mcode.preferences.get(APP_SETTINGS[name].key);
        return [name, parseAppSetting(name, raw)] as const;
      }),
    );
    set((s) => {
      const settings = { ...s.settings };
      for (const [name, value] of entries) {
        if (writeCounts.get(name) === before.get(name)) {
          (settings as Record<AppSettingName, unknown>)[name] = value;
        }
      }
      return { settings };
    });
  },
}));
