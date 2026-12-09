import { getDb } from './db';
import {
  APP_SETTINGS,
  parseAppSetting,
  serializeAppSetting,
  type AppSettingName,
  type AppSettings,
} from '../shared/app-settings';

type PreferenceListener = (key: string, value: string) => void;
const listeners = new Set<PreferenceListener>();

export function getPreference(key: string): string | null {
  const db = getDb();
  const row = db.prepare('SELECT value FROM preferences WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

export function setPreference(key: string, value: string): void {
  const db = getDb();
  db.prepare('INSERT OR REPLACE INTO preferences (key, value) VALUES (?, ?)').run(key, value);
  for (const listener of listeners) listener(key, value);
}

/** Subscribe to preference writes. Returns an unsubscribe function. */
export function onPreferenceChange(listener: PreferenceListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPreferenceBool(key: string, defaultValue: boolean): boolean {
  const raw = getPreference(key);
  if (raw === null) return defaultValue;
  return raw === 'true';
}

export function setPreferenceBool(key: string, value: boolean): void {
  setPreference(key, value ? 'true' : 'false');
}

/** Read a typed setting from the shared registry (default when unset or invalid). */
export function getAppSetting<K extends AppSettingName>(name: K): AppSettings[K] {
  return parseAppSetting(name, getPreference(APP_SETTINGS[name].key));
}

/** Write a typed setting under its registry key (listeners are notified). */
export function setAppSetting<K extends AppSettingName>(name: K, value: AppSettings[K]): void {
  setPreference(APP_SETTINGS[name].key, serializeAppSetting(name, value));
}
