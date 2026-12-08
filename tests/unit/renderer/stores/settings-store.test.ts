import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setupMcodeMock } from '../mock-mcode';
import { defaultAppSettings } from '../../../../src/shared/app-settings';

setupMcodeMock();

const { useSettingsStore } = await import('../../../../src/renderer/stores/settings-store');

const get = (): ReturnType<typeof vi.fn> => window.mcode.preferences.get as ReturnType<typeof vi.fn>;
const set = (): ReturnType<typeof vi.fn> => window.mcode.preferences.set as ReturnType<typeof vi.fn>;

describe('settings-store', () => {
  beforeEach(() => {
    useSettingsStore.setState({ settings: defaultAppSettings() });
    get().mockReset();
    get().mockResolvedValue(null);
    set().mockReset();
    set().mockResolvedValue(undefined);
  });

  it('starts at registry defaults', () => {
    expect(useSettingsStore.getState().settings).toEqual(defaultAppSettings());
  });

  it('load hydrates each setting from its preference key', async () => {
    get().mockImplementation(async (key: string) =>
      ({ notifyOnAttention: 'false', terminalFontSize: '15', defaultScrollbackLines: '10000' })[key] ?? null,
    );
    await useSettingsStore.getState().load();
    const s = useSettingsStore.getState().settings;
    expect(s.notifyOnAttention).toBe(false);
    expect(s.terminalFontSize).toBe(15);
    expect(s.defaultScrollbackLines).toBe(10000);
    expect(s.dockBadge).toBe(true);
  });

  it('set writes the normalized value under the registry key', () => {
    expect(useSettingsStore.getState().set('terminalFontSize', 50)).toBe(32);
    expect(useSettingsStore.getState().settings.terminalFontSize).toBe(32);
    expect(set()).toHaveBeenCalledWith('terminalFontSize', '32');
  });

  it('set rejects invalid values without writing', () => {
    expect(useSettingsStore.getState().set('defaultScrollbackLines', 1234)).toBeNull();
    expect(set()).not.toHaveBeenCalled();
    expect(useSettingsStore.getState().settings.defaultScrollbackLines).toBe(5000);
  });

  it('rolls back on IPC failure', async () => {
    set().mockRejectedValueOnce(new Error('boom'));
    useSettingsStore.getState().set('dockBadge', false);
    expect(useSettingsStore.getState().settings.dockBadge).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(useSettingsStore.getState().settings.dockBadge).toBe(true);
  });

});
