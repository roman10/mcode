import { describe, it, expect, beforeEach, beforeAll, afterAll } from 'vitest';
import { getDb, resetDbForTest } from '../../../src/main/db';
import { truncateTestData } from '../db-helpers';
import { getAppSetting, onPreferenceChange, setPreference } from '../../../src/main/preferences';

describe('preferences', () => {
  beforeAll(() => resetDbForTest());
  afterAll(() => resetDbForTest());
  beforeEach(() => truncateTestData(getDb()));

  it('notifies listeners on every write until unsubscribed', () => {
    const seen: Array<[string, string]> = [];
    const off = onPreferenceChange((key, value) => seen.push([key, value]));
    setPreference('dockBadgeEnabled', 'false');
    off();
    setPreference('dockBadgeEnabled', 'true');
    expect(seen).toEqual([['dockBadgeEnabled', 'false']]);
  });

  it('getAppSetting reads typed values with registry defaults', () => {
    expect(getAppSetting('confirmCloseWithSessions')).toBe(true);
    expect(getAppSetting('terminalFontSize')).toBe(13);
    setPreference('confirmCloseWithSessions', 'false');
    setPreference('terminalFontSize', '16');
    expect(getAppSetting('confirmCloseWithSessions')).toBe(false);
    expect(getAppSetting('terminalFontSize')).toBe(16);
  });
});
