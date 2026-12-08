import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { McpTestClient } from '../mcp-client';
import {
  createLiveClaudeTestSession,
  injectHookEvent,
  resetTestState,
  type SessionInfo,
} from '../helpers';

// Devtools must not answer a real session's human decision. A NON-test session
// that is `waiting` (permission prompt / plan or question menu) refuses typed
// input and approving plan-menu tasks; Esc / Ctrl-C (reject only) and test
// sessions are unaffected. Unit coverage: tests/unit/main/devtools-input-guard.test.ts.
//
// Both sessions are fake Claudes (TEST_CLAUDE_PATH); one is created
// with isTest=false. Each is put into `waiting` with an injected PermissionRequest.
// Written but not yet run against a dev instance.

describe('devtools input guard on non-test sessions', () => {
  const client = new McpTestClient();
  let real: SessionInfo;
  let testSession: SessionInfo;

  async function killAndDelete(sessionId: string): Promise<void> {
    await client.callTool('terminal_panel_remove_tab', { sessionId });
    await client.callTool('session_kill', { sessionId });
    await client.callTool('session_wait_for_status', { sessionId, status: 'ended', timeout_ms: 5000 });
    await client.callTool('session_delete', { sessionId });
  }

  beforeAll(async () => {
    await client.connect();
    await resetTestState(client);
    real = await createLiveClaudeTestSession(client, { isTest: false, label: `guard-real-${Date.now()}` });
    testSession = await createLiveClaudeTestSession(client);
  });

  afterAll(async () => {
    await killAndDelete(real.sessionId);
    await resetTestState(client);
    await client.disconnect();
  });

  it('accepts input while the real session is not waiting', async () => {
    const result = await client.callTool('terminal_send_keys', { sessionId: real.sessionId, keys: 'echo-ok' });
    expect(result.isError).not.toBe(true);
  });

  it('refuses typed input, file drops and approving plan tasks once it is waiting', async () => {
    const waiting = await injectHookEvent(client, real.sessionId, 'PermissionRequest', {
      toolName: 'Bash', toolInput: { command: 'echo guarded' },
    });
    expect(waiting.status).toBe('waiting');

    const keys = await client.callTool('terminal_send_keys', { sessionId: real.sessionId, keys: '1\\r' });
    expect(keys.isError).toBe(true);
    expect(keys.content[0]?.text).toMatch(/needs a human decision/);
    expect(keys.content[0]?.text).toMatch(/mcode or the terminal/);

    const drop = await client.callTool('terminal_drop_files', { sessionId: real.sessionId, filePaths: ['/tmp/1'] });
    expect(drop.isError).toBe(true);

    for (const action of ['auto-accept', 'manual-approve']) {
      const task = await client.callTool('task_create', {
        prompt: 'proceed', cwd: process.cwd(), targetSessionId: real.sessionId, planModeAction: { action },
      });
      expect(task.isError, action).toBe(true);
      expect(task.content[0]?.text).toMatch(/plan menu/);
    }
  });

  it('still accepts Esc and Ctrl-C while waiting', async () => {
    const esc = await client.callTool('terminal_send_keys', { sessionId: real.sessionId, keys: '\\x1b' });
    expect(esc.isError).not.toBe(true);
    const ctrlC = await client.callTool('terminal_send_keys', { sessionId: real.sessionId, keys: '\\x03' });
    expect(ctrlC.isError).not.toBe(true);
  });

  it('never restricts test sessions', async () => {
    const waiting = await injectHookEvent(client, testSession.sessionId, 'PermissionRequest', { toolName: 'Bash' });
    expect(waiting.status).toBe('waiting');
    const result = await client.callTool('terminal_send_keys', { sessionId: testSession.sessionId, keys: '1\\r' });
    expect(result.isError).not.toBe(true);
  });
});
