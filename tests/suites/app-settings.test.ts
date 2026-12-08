import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { McpTestClient } from '../mcp-client';
import {
  createLiveClaudeTestSession,
  waitForActive,
  cleanupSessions,
  resetTestState,
  pollUntil,
  sleep,
} from '../helpers';

interface AppSettings {
  notifyOnAttention: boolean;
  dockBadge: boolean;
  confirmCloseWithSessions: boolean;
  terminalFontSize: number;
  defaultScrollbackLines: number;
  terminalPreserveScrollback: boolean;
  editorVimEnabled: boolean;
  showActivityTab: boolean;
  kanbanProjectSwitcher: 'dropdown' | 'tabs';
  commitScanAllBranches: boolean;
  mcpServerEnabled: boolean;
}

// Settings dialog values exposed via app_get_settings / app_set_setting.
// The tools drive the same renderer store the dialog uses, so these tests also
// cover the live effects: open terminals re-fit at a new font size, and main
// re-syncs the Dock badge when its setting changes.
describe('app settings', () => {
  const client = new McpTestClient();
  const sessionIds: string[] = [];
  let original: AppSettings;
  let sessionId: string;

  beforeAll(async () => {
    await client.connect();
    await resetTestState(client);
    original = await client.callToolJson<AppSettings>('app_get_settings');
    const s = await createLiveClaudeTestSession(client);
    sessionId = s.sessionId;
    sessionIds.push(s.sessionId);
    await waitForActive(client, sessionId);
    await sleep(500); // let the initial fit settle
  });

  afterAll(async () => {
    for (const [name, value] of Object.entries(original)) {
      await client.callTool('app_set_setting', { name, value }).catch(() => {});
    }
    await cleanupSessions(client, sessionIds);
    await client.disconnect();
  });

  it('returns every setting with the right type', async () => {
    const s = await client.callToolJson<AppSettings>('app_get_settings');
    expect(typeof s.notifyOnAttention).toBe('boolean');
    expect(typeof s.dockBadge).toBe('boolean');
    expect(typeof s.confirmCloseWithSessions).toBe('boolean');
    expect(typeof s.terminalFontSize).toBe('number');
    expect(typeof s.defaultScrollbackLines).toBe('number');
    expect(typeof s.terminalPreserveScrollback).toBe('boolean');
    expect(typeof s.editorVimEnabled).toBe('boolean');
    expect(typeof s.showActivityTab).toBe('boolean');
    expect(['dropdown', 'tabs']).toContain(s.kanbanProjectSwitcher);
    expect(typeof s.commitScanAllBranches).toBe('boolean');
    expect(typeof s.mcpServerEnabled).toBe('boolean');
  });

  it('round-trips an enum setting and rejects an unknown option', async () => {
    const tabs = await client.callToolJson<AppSettings>('app_set_setting', {
      name: 'kanbanProjectSwitcher',
      value: 'tabs',
    });
    expect(tabs.kanbanProjectSwitcher).toBe('tabs');
    const res = await client.callTool('app_set_setting', { name: 'kanbanProjectSwitcher', value: 'grid' });
    expect(res.isError).toBe(true);
  });

  it('the older per-feature tools read and write the same settings', async () => {
    await client.callTool('terminal_set_preserve_scrollback', { enabled: true });
    expect((await client.callToolJson<AppSettings>('app_get_settings')).terminalPreserveScrollback).toBe(true);
    await client.callTool('app_set_setting', { name: 'terminalPreserveScrollback', value: false });
    const viaOld = await client.callToolJson<{ enabled: boolean }>('terminal_get_preserve_scrollback');
    expect(viaOld.enabled).toBe(false);

    // commits_set_scan_mode writes from main; app_get_settings must see it.
    const before = (await client.callToolJson<AppSettings>('app_get_settings')).commitScanAllBranches;
    await client.callTool('commits_set_scan_mode', { scanAllBranches: !before });
    expect((await client.callToolJson<AppSettings>('app_get_settings')).commitScanAllBranches).toBe(!before);
    await client.callTool('app_set_setting', { name: 'commitScanAllBranches', value: before });
    const mode = await client.callToolJson<{ scanAllBranches: boolean }>('commits_get_scan_mode');
    expect(mode.scanAllBranches).toBe(before);
  });

  it('hiding the Activity tab while it is open falls back to Sessions', async () => {
    await client.callTool('app_set_setting', { name: 'showActivityTab', value: true });
    await client.callTool('sidebar_switch_tab', { tab: 'activity' });
    expect(await client.callToolText('sidebar_get_active_tab')).toContain('activity');
    await client.callTool('app_set_setting', { name: 'showActivityTab', value: false });
    expect(await client.callToolText('sidebar_get_active_tab')).toContain('sessions');
  });

  it('round-trips a boolean setting', async () => {
    const off = await client.callToolJson<AppSettings>('app_set_setting', {
      name: 'notifyOnAttention',
      value: false,
    });
    expect(off.notifyOnAttention).toBe(false);
    const read = await client.callToolJson<AppSettings>('app_get_settings');
    expect(read.notifyOnAttention).toBe(false);
  });

  it('rejects a scrollback value that is not a preset', async () => {
    const res = await client.callTool('app_set_setting', {
      name: 'defaultScrollbackLines',
      value: 1234,
    });
    expect(res.isError).toBe(true);
  });

  it('a larger font size re-fits open terminals to fewer columns', async () => {
    await client.callTool('app_set_setting', { name: 'terminalFontSize', value: 13 });
    await sleep(300);
    const before = await client.callToolJson<{ cols: number }>('terminal_get_dimensions', {
      sessionId,
    });

    await client.callTool('app_set_setting', { name: 'terminalFontSize', value: 20 });
    await pollUntil(
      async () => {
        const d = await client.callToolJson<{ cols: number }>('terminal_get_dimensions', { sessionId });
        return d.cols < before.cols;
      },
      3000,
      'terminal did not re-fit to fewer columns after font size increase',
    );
  });

  it('turning off the Dock badge clears it', async () => {
    await client.callTool('app_set_setting', { name: 'dockBadge', value: false });
    await pollUntil(
      async () => (await client.callToolJson<{ badge: string }>('app_get_dock_badge')).badge === '',
      2000,
      'Dock badge not cleared after turning the setting off',
    );
  });
});
