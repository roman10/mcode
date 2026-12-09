import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { McpTestClient } from '../mcp-client';
import {
  createTestSession,
  waitForActive,
  cleanupSessions,
  resetTestState,
  pollUntil,
  sleep,
} from '../helpers';

interface ConsoleEntry {
  level: 'log' | 'warn' | 'error' | 'info';
  timestamp: number;
  args: string[];
}

const WAKE_LOG = '[atlas-recovery] wake';

/**
 * Pins document.hidden in the renderer so the test controls visibility instead
 * of inheriting it from the desktop (a dev window behind other apps reports
 * hidden on macOS). `null` removes the pin, restoring the real getter.
 */
async function pinDocumentHidden(client: McpTestClient, hidden: boolean | null): Promise<void> {
  await client.callToolJson('window_execute_js', {
    code: hidden === null
      ? '(delete document.hidden, true)'
      : `(Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${hidden} }), true)`,
  });
}

async function revealDocument(client: McpTestClient): Promise<void> {
  await pinDocumentHidden(client, false);
  await client.callToolJson('window_execute_js', {
    code: `(document.dispatchEvent(new Event('visibilitychange')), true)`,
  });
}

async function hasWakeLogSince(client: McpTestClient, since: number): Promise<boolean> {
  const logs = await client.callToolJson<ConsoleEntry[]>(
    'app_get_console_logs',
    { level: 'log', limit: 50 },
  );
  return logs.some((entry) =>
    entry.timestamp >= since
    && entry.args.some((arg) => typeof arg === 'string' && arg.includes(WAKE_LOG)),
  );
}

describe('app:wake → terminal atlas recovery', () => {
  const client = new McpTestClient();
  const sessionIds: string[] = [];

  beforeAll(async () => {
    await client.connect();
    await resetTestState(client);
  });

  afterAll(async () => {
    await pinDocumentHidden(client, null);
    await cleanupSessions(client, sessionIds);
    await client.disconnect();
  });

  it('runs atlas recovery on app:wake without disturbing the terminal', async () => {
    const marker = `wake-recovery-${Date.now()}`;
    const session = await createTestSession(client);
    sessionIds.push(session.sessionId);
    await waitForActive(client, session.sessionId);

    await client.callTool('terminal_send_keys', {
      sessionId: session.sessionId,
      keys: `echo ${marker}\\r`,
    });
    await client.callToolText('terminal_wait_for_content', {
      sessionId: session.sessionId,
      pattern: marker,
      timeout_ms: 10000,
    });

    // Trigger the same IPC the powerMonitor 'unlock-screen' / 'resume' listener
    // would, so we exercise the renderer's wake-driven WebGL recovery without
    // an actual screen lock. The recovery is invisible, so assert (a) it ran —
    // the hook logs a one-liner naming the trigger — and (b) the buffer
    // content survives it.
    await pinDocumentHidden(client, false);
    const visibleSince = Date.now();
    await client.callTool('app_simulate_wake');
    await pollUntil(
      () => hasWakeLogSince(client, visibleSince),
      5000,
      'expected an [atlas-recovery] wake log entry after app:wake',
    );

    const buffer = await client.callToolText('terminal_read_buffer', {
      sessionId: session.sessionId,
      lines: 200,
    });
    expect(buffer).toContain(marker);
  });

  it('defers recovery for a wake received while hidden until the window is revealed', async () => {
    await pinDocumentHidden(client, true);
    const hiddenSince = Date.now();
    await client.callTool('app_simulate_wake');

    // Well past the 100ms debounce: nothing may run while hidden.
    await sleep(500);
    expect(await hasWakeLogSince(client, hiddenSince), 'recovery ran while hidden').toBe(false);

    await revealDocument(client);
    await pollUntil(
      () => hasWakeLogSince(client, hiddenSince),
      5000,
      'expected the deferred [atlas-recovery] wake log entry after reveal',
    );
  });
});
