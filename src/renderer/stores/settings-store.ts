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
 * Renderer copy of the typed settings in `shared/app-settings`. Settings that
 * main acts on (dock badge, close confirmation) are read there from the same
 * preference keys; main is told about writes via its preference listeners.
 */
export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: defaultAppSettings(),

  set(name, value) {
    const next = coerceAppSetting(name, value);
    if (next === null) return null;
    const prev = get().settings[name];
    set((s) => ({ settings: { ...s.settings, [name]: next } }));
    window.mcode.preferences
      .set(APP_SETTINGS[name].key, serializeAppSetting(name, next))
      .catch(() => set((s) => ({ settings: { ...s.settings, [name]: prev } })));
    return next;
  },

  async load() {
    const entries = await Promise.all(
      APP_SETTING_NAMES.map(async (name) => {
        const raw = await window.mcode.preferences.get(APP_SETTINGS[name].key);
        return [name, parseAppSetting(name, raw)] as const;
      }),
    );
    set({ settings: Object.fromEntries(entries) as AppSettings });
  },
}));
