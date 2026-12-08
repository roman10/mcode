// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi, afterEach, beforeEach, expect, it } from 'vitest';
import { defaultAppSettings } from '../../../../src/shared/app-settings';

// Install the bridge on happy-dom's window (setupMcodeMock replaces window wholesale,
// which breaks Radix Dialog's DOM APIs).
const mcode = {
  app: {
    getPlatform: () => 'darwin',
    getVersion: vi.fn().mockResolvedValue('9.9.9'),
    getMcpServerStatus: vi.fn().mockResolvedValue({ state: 'off', port: null, devMode: false }),
    relaunch: vi.fn().mockResolvedValue(undefined),
  },
  preferences: {
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue(undefined),
    getSleepStatus: vi.fn().mockResolvedValue({ enabled: true, blocking: true }),
    setPreventSleep: vi.fn().mockResolvedValue(undefined),
  },
};
(window as unknown as { mcode: unknown }).mcode = mcode;

const { default: SettingsDialog } = await import('../../../../src/renderer/components/SettingsDialog');
const { useSettingsStore } = await import('../../../../src/renderer/stores/settings-store');

const prefSet = mcode.preferences.set as ReturnType<typeof vi.fn>;
const prefGet = mcode.preferences.get as ReturnType<typeof vi.fn>;

beforeEach(() => {
  useSettingsStore.setState({ settings: defaultAppSettings() });
  prefSet.mockClear();
  prefGet.mockReset();
  prefGet.mockResolvedValue(null);
});
afterEach(cleanup);

function renderOpen(): void {
  render(<SettingsDialog open onOpenChange={() => {}} />);
}

it('groups settings into the six sections', () => {
  renderOpen();
  for (const name of ['Sessions', 'Notifications', 'Terminal', 'Editor', 'Layout', 'Integrations']) {
    expect(screen.getByRole('region', { name })).toBeTruthy();
  }
});

it('switches are named by their row title and persist through the settings store', () => {
  renderOpen();
  const sw = screen.getByRole('switch', { name: 'Notify when a session needs you' });
  expect(sw.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(sw);
  expect(useSettingsStore.getState().settings.notifyOnAttention).toBe(false);
  expect(prefSet).toHaveBeenCalledWith('notifyOnAttention', 'false');
});

it('font size stepper changes the default terminal font size', () => {
  renderOpen();
  fireEvent.click(screen.getByRole('button', { name: 'Increase font size' }));
  expect(useSettingsStore.getState().settings.terminalFontSize).toBe(14);
  expect(screen.getByText('14 px')).toBeTruthy();
});

it('default scrollback select stores the chosen preset', () => {
  renderOpen();
  fireEvent.change(screen.getByLabelText('Default scrollback'), { target: { value: '10000' } });
  expect(useSettingsStore.getState().settings.defaultScrollbackLines).toBe(10000);
});

it('commit scope is a two-option choice that writes the existing preference', async () => {
  renderOpen();
  fireEvent.click(screen.getByRole('radio', { name: 'All branches' }));
  expect(useSettingsStore.getState().settings.commitScanAllBranches).toBe(true);
  expect(prefSet).toHaveBeenCalledWith('commitScanAllBranches', 'true');
});

it('migrated settings persist through the settings store under their existing keys', () => {
  renderOpen();
  fireEvent.click(screen.getByRole('switch', { name: 'Vim keybindings' }));
  fireEvent.click(screen.getByRole('switch', { name: 'Keep scrollback when agents redraw' }));
  fireEvent.click(screen.getByRole('switch', { name: 'Show Activity tab' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Tabs' }));
  expect(useSettingsStore.getState().settings).toMatchObject({
    editorVimEnabled: true,
    terminalPreserveScrollback: true,
    showActivityTab: true,
    kanbanProjectSwitcher: 'tabs',
  });
  expect(prefSet).toHaveBeenCalledWith('editorVimEnabled', 'true');
  expect(prefSet).toHaveBeenCalledWith('terminalPreserveScrollback', 'true');
  expect(prefSet).toHaveBeenCalledWith('showActivityTab', 'true');
  expect(prefSet).toHaveBeenCalledWith('kanbanProjectSwitcher', 'tabs');
});

it('re-reads stored settings when opened, so values written by main show up', async () => {
  prefGet.mockImplementation(async (key: string) => (key === 'commitScanAllBranches' ? 'true' : null));
  renderOpen();
  await waitFor(() =>
    expect(screen.getByRole('radio', { name: 'All branches' }).getAttribute('aria-checked')).toBe('true'),
  );
});

it('shows live sleep status and the app version', async () => {
  renderOpen();
  expect(await screen.findByText('Keeping your Mac awake now')).toBeTruthy();
  expect(await screen.findByText('mcode 9.9.9')).toBeTruthy();
});

it('turning on the MCP server offers a restart that relaunches the app', async () => {
  renderOpen();
  await screen.findByText('mcode 9.9.9'); // dialog finished loading its preferences
  fireEvent.click(screen.getByRole('switch', { name: 'MCP server' }));
  expect(prefSet).toHaveBeenCalledWith('mcpServerEnabled', 'true');
  const restart = await screen.findByRole('button', { name: 'Restart now' });
  fireEvent.click(restart);
  await waitFor(() => expect(mcode.app.relaunch).toHaveBeenCalled());
});
