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
