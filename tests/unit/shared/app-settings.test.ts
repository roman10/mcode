import { describe, it, expect } from 'vitest';
import {
  APP_SETTINGS,
  APP_SETTING_NAMES,
  defaultAppSettings,
  parseAppSetting,
  serializeAppSetting,
  coerceAppSetting,
} from '../../../src/shared/app-settings';
import {
  DEFAULT_SCROLLBACK_LINES,
  SCROLLBACK_PRESETS,
  TERMINAL_FONT_SIZE,
} from '../../../src/shared/constants';

describe('app settings registry', () => {
  it('defaults match the behavior mcode had before these were settings', () => {
    expect(defaultAppSettings()).toEqual({
      notifyOnAttention: true,
      dockBadge: true,
      confirmCloseWithSessions: true,
      terminalFontSize: TERMINAL_FONT_SIZE,
      defaultScrollbackLines: DEFAULT_SCROLLBACK_LINES,
      terminalPreserveScrollback: false,
      editorVimEnabled: false,
      showActivityTab: false,
      kanbanProjectSwitcher: 'dropdown',
      commitScanAllBranches: false,
      mcpServerEnabled: false,
    });
  });

  it('migrated settings keep the preference keys users already have data under', () => {
    expect(APP_SETTINGS.terminalPreserveScrollback.key).toBe('terminalPreserveScrollback');
    expect(APP_SETTINGS.editorVimEnabled.key).toBe('editorVimEnabled');
    expect(APP_SETTINGS.showActivityTab.key).toBe('showActivityTab');
    expect(APP_SETTINGS.kanbanProjectSwitcher.key).toBe('kanbanProjectSwitcher');
    expect(APP_SETTINGS.commitScanAllBranches.key).toBe('commitScanAllBranches');
    expect(APP_SETTINGS.mcpServerEnabled.key).toBe('mcpServerEnabled');
  });

  it('parses legacy stored strings the way the old ad-hoc readers did', () => {
    // Booleans: only the literal 'true' is on.
    expect(parseAppSetting('editorVimEnabled', 'true')).toBe(true);
    expect(parseAppSetting('editorVimEnabled', 'false')).toBe(false);
    expect(parseAppSetting('mcpServerEnabled', '1')).toBe(false);
    // Enum: anything but a known option falls back to the default.
    expect(parseAppSetting('kanbanProjectSwitcher', 'tabs')).toBe('tabs');
    expect(parseAppSetting('kanbanProjectSwitcher', 'dropdown')).toBe('dropdown');
    expect(parseAppSetting('kanbanProjectSwitcher', 'grid')).toBe('dropdown');
  });

  it('enum settings only accept their options and serialize as the bare string', () => {
    expect(coerceAppSetting('kanbanProjectSwitcher', 'tabs')).toBe('tabs');
    expect(coerceAppSetting('kanbanProjectSwitcher', 'grid')).toBeNull();
    expect(coerceAppSetting('kanbanProjectSwitcher', true)).toBeNull();
    expect(serializeAppSetting('kanbanProjectSwitcher', 'tabs')).toBe('tabs');
  });

  it('every setting has a unique preference key', () => {
    const keys = APP_SETTING_NAMES.map((n) => APP_SETTINGS[n].key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('parses a missing value as the default', () => {
    expect(parseAppSetting('notifyOnAttention', null)).toBe(true);
    expect(parseAppSetting('terminalFontSize', null)).toBe(TERMINAL_FONT_SIZE);
  });

  it('round-trips booleans and numbers through the string store', () => {
    expect(parseAppSetting('dockBadge', serializeAppSetting('dockBadge', false))).toBe(false);
    expect(parseAppSetting('terminalFontSize', serializeAppSetting('terminalFontSize', 15))).toBe(15);
  });

  it('clamps font size into 8–32 and falls back on garbage', () => {
    expect(parseAppSetting('terminalFontSize', '4')).toBe(8);
    expect(parseAppSetting('terminalFontSize', '99')).toBe(32);
    expect(parseAppSetting('terminalFontSize', 'abc')).toBe(TERMINAL_FONT_SIZE);
    expect(parseAppSetting('terminalFontSize', '13.6')).toBe(14);
  });

  it('only accepts scrollback presets', () => {
    for (const v of SCROLLBACK_PRESETS) {
      expect(parseAppSetting('defaultScrollbackLines', String(v))).toBe(v);
    }
    expect(parseAppSetting('defaultScrollbackLines', '1234')).toBe(DEFAULT_SCROLLBACK_LINES);
  });

  it('coerce rejects values of the wrong type', () => {
    expect(coerceAppSetting('dockBadge', 'yes')).toBeNull();
    expect(coerceAppSetting('terminalFontSize', true)).toBeNull();
    expect(coerceAppSetting('terminalFontSize', 40)).toBe(32);
    expect(coerceAppSetting('notifyOnAttention', false)).toBe(false);
  });
});
