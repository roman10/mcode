import http from 'node:http';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { McpTestClient } from '../mcp-client';
import {
  createLiveClaudeTestSession,
  createCodexTestSession,
  cleanupSessions,
  getHookRuntime,
  injectHookEvent,
  pollUntil,
  resetTestState,
  sleep,
  type SessionInfo,
} from '../helpers';

// Answering Claude permission prompts from mcode (Allow / Deny).
//
// The hook server is plain HTTP, so these tests act as Claude: they POST a
// real PermissionRequest (header X-Mcode-Session-Id, like Claude's own hook),
// keep the request open, answer it through the devtools tools (or the tile
// banner's button), and assert the HTTP response body Claude would receive.

const ALLOW = {
  hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } },
};
const DENY = {
  hookSpecificOutput: {
    hookEventName: 'PermissionRequest',
    decision: { behavior: 'deny', message: 'The user denied this tool call in mcode.' },
  },
};

interface PendingView {
  requestId: string;
  sessionId: string;
  toolName: string;
  summary: string;
  toolUseId: string | null;
  tooLarge: boolean;
  isTestSession: boolean;
  toolInput?: Record<string, unknown> | null;
}

interface HookResponse {
  status: number;
  body: unknown;
}

describe('permission requests answered from mcode', () => {
  const client = new McpTestClient();
  const sessionIds: string[] = [];
  let port: number;
  let session: SessionInfo;
  let seq = 0;

  /** POST a hook event as Claude would. The promise settles when mcode answers. */
  function postHook(sessionId: string | null, body: Record<string, unknown>): Promise<HookResponse> {
    return new Promise((resolve, reject) => {
      const raw = JSON.stringify(body);
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: '/hook',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(sessionId ? { 'X-Mcode-Session-Id': sessionId } : {}),
          },
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => (data += chunk));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data ? JSON.parse(data) : null }));
        },
      );
      req.on('error', reject);
      req.end(raw);
    });
  }

  function toolCall(toolName: string, toolInput: Record<string, unknown>) {
    seq += 1;
    return { toolName, toolInput, toolUseId: `toolu_test_${Date.now()}_${seq}`, promptId: `prompt-${seq}` };
  }

  function preToolUse(sessionId: string, call: ReturnType<typeof toolCall>): Promise<HookResponse> {
    return postHook(sessionId, {
      session_id: 'claude-perm-test', hook_event_name: 'PreToolUse', tool_name: call.toolName,
      tool_input: call.toolInput, tool_use_id: call.toolUseId, prompt_id: call.promptId, cwd: process.cwd(),
    });
  }

  function permissionRequest(sessionId: string | null, call: ReturnType<typeof toolCall>, extra: Record<string, unknown> = {}) {
    return postHook(sessionId, {
      session_id: 'claude-perm-test', hook_event_name: 'PermissionRequest', tool_name: call.toolName,
      tool_input: call.toolInput, prompt_id: call.promptId, cwd: process.cwd(), permission_suggestions: [],
      ...extra,
    });
  }

  const listPending = (sessionId?: string): Promise<PendingView[]> =>
    client.callToolJson<PendingView[]>('permission_list_pending', sessionId ? { sessionId } : {});

  async function waitForPending(sessionId: string, count = 1): Promise<PendingView[]> {
    let last: PendingView[] = [];
    try {
      await pollUntil(async () => {
        last = await listPending(sessionId);
        return last.length === count;
      }, 5000, `Timeout waiting for ${count} pending request(s) on ${sessionId}`, 50);
    } catch (err) {
      // This has timed out once in a full run and never reproduced since.
      // Capture what mcode saw, so a recurrence shows whether the request was
      // never held or was released early (and by which event or status).
      const status = await client.callToolText('session_get_status', { sessionId }).catch(String);
      const events = await client.callToolText('hook_list_recent', { sessionId, limit: 20 }).catch(String);
      throw new Error(
        `${(err as Error).message}\npending: ${JSON.stringify(last)}\nstatus: ${status}\nrecent hook events: ${events}`,
      );
    }
    return last;
  }

  async function respond(sessionId: string, requestId: string, decision: 'allow' | 'deny'): Promise<string> {
    const { result } = await client.callToolJson<{ result: string }>('permission_respond', { sessionId, requestId, decision });
    return result;
  }

  /** Resolves 'pending' if the hook has not been answered within `ms`. */
  function within<T>(promise: Promise<T>, ms: number): Promise<T | 'pending'> {
    return Promise.race([promise, sleep(ms).then(() => 'pending' as const)]);
  }

  beforeAll(async () => {
    await client.connect();
    await resetTestState(client);
    const runtime = await getHookRuntime(client);
    if (runtime.state !== 'ready' || !runtime.port) throw new Error(`Hook server not ready: ${JSON.stringify(runtime)}`);
    port = runtime.port;
  });

  beforeEach(async () => {
    session = await createLiveClaudeTestSession(client);
    sessionIds.push(session.sessionId);
  });

  afterAll(async () => {
    await cleanupSessions(client, sessionIds);
    await client.disconnect();
  });

  it('holds a PermissionRequest open and Allow answers it as the hook response', async () => {
    const call = toolCall('Bash', { command: 'echo held-allow', description: 'Say hi' });
    expect(await preToolUse(session.sessionId, call)).toEqual({ status: 200, body: {} });
    const response = permissionRequest(session.sessionId, call);

    const [pending] = await waitForPending(session.sessionId);
    expect(pending).toMatchObject({
      toolName: 'Bash',
      summary: 'Run echo held-allow',
      toolUseId: call.toolUseId,
      tooLarge: false,
      isTestSession: true,
      toolInput: call.toolInput,
    });
    expect(await within(response, 300)).toBe('pending');

    // The state machine still drives status / attention.
    const info = await client.callToolJson<SessionInfo>('session_get_status', { sessionId: session.sessionId });
    expect(info.status).toBe('waiting');
    expect(info.attentionLevel).toBe('action');

    // The Kanban card would show the request in full and offer Allow.
    await pollUntil(async () => {
      const board = await client.callToolJson<{ columns: Record<string, Array<{ sessionId: string; permission: { requestId: string; allowOffered: boolean; title: string } | null }>> }>('kanban_get_columns');
      const card = Object.values(board.columns).flat().find((s) => s.sessionId === session.sessionId);
      return card?.permission?.requestId === pending.requestId && card.permission.allowOffered && card.permission.title === 'Run command';
    }, 5000, 'Kanban card did not report the request');

    expect(await respond(session.sessionId, pending.requestId, 'allow')).toBe('answered');
    expect(await response).toEqual({ status: 200, body: ALLOW });
    expect(await listPending(session.sessionId)).toEqual([]);
  });

  it('Deny answers with a deny decision and the fixed message', async () => {
    const call = toolCall('Bash', { command: 'rm -rf build' });
    const response = permissionRequest(session.sessionId, call);
    const [pending] = await waitForPending(session.sessionId);
    expect(await respond(session.sessionId, pending.requestId, 'deny')).toBe('answered');
    expect(await response).toEqual({ status: 200, body: DENY });
  });

  it('rejects a second answer and an unknown id as not-pending', async () => {
    const call = toolCall('WebFetch', { url: 'https://example.com', prompt: 'title?' });
    const response = permissionRequest(session.sessionId, call);
    const [pending] = await waitForPending(session.sessionId);
    expect(await respond(session.sessionId, 'not-a-real-id', 'allow')).toBe('not-pending');
    expect(await respond(session.sessionId, pending.requestId, 'deny')).toBe('answered');
    expect(await respond(session.sessionId, pending.requestId, 'allow')).toBe('not-pending');
    expect(await response).toEqual({ status: 200, body: DENY });
  });

  it('releases with {} when the tool finished (answered in the terminal)', async () => {
    const call = toolCall('Bash', { command: 'echo answered-in-terminal' });
    await preToolUse(session.sessionId, call);
    const response = permissionRequest(session.sessionId, call);
    await waitForPending(session.sessionId);

    await postHook(session.sessionId, {
      session_id: 'claude-perm-test', hook_event_name: 'PostToolUse', tool_name: call.toolName,
      tool_input: call.toolInput, tool_use_id: call.toolUseId, tool_response: { stdout: 'ok' },
    });
    expect(await response).toEqual({ status: 200, body: {} });
    expect(await listPending(session.sessionId)).toEqual([]);
  });

  it('releases every held request of the session with {} on Stop', async () => {
    const a = permissionRequest(session.sessionId, toolCall('Bash', { command: 'echo a' }));
    const b = permissionRequest(session.sessionId, toolCall('Bash', { command: 'echo b' }));
    await waitForPending(session.sessionId, 2);
    await postHook(session.sessionId, { session_id: 'claude-perm-test', hook_event_name: 'Stop' });
    expect(await a).toEqual({ status: 200, body: {} });
    expect(await b).toEqual({ status: 200, body: {} });
  });

  it('releases with {} when the session is killed', async () => {
    const response = permissionRequest(session.sessionId, toolCall('Bash', { command: 'echo killed' }));
    await waitForPending(session.sessionId);
    await client.callTool('session_kill', { sessionId: session.sessionId });
    expect(await response).toEqual({ status: 200, body: {} });
  });

  it('answers ExitPlanMode / AskUserQuestion immediately with {} (plan-response flow unchanged)', async () => {
    for (const toolName of ['ExitPlanMode', 'AskUserQuestion']) {
      const response = permissionRequest(session.sessionId, toolCall(toolName, { plan: 'x' }));
      expect(await within(response, 2000)).toEqual({ status: 200, body: {} });
    }
    expect(await listPending(session.sessionId)).toEqual([]);
  });

  it('answers a request correlated only by Claude session id immediately with {}', async () => {
    await injectHookEvent(client, session.sessionId, 'SessionStart', { claudeSessionId: `claude-only-${Date.now()}` });
    const info = await client.callToolJson<SessionInfo>('session_get_status', { sessionId: session.sessionId });
    const response = permissionRequest(null, toolCall('Bash', { command: 'echo no-header' }), {
      session_id: info.claudeSessionId,
    });
    expect(await within(response, 2000)).toEqual({ status: 200, body: {} });
    expect(await listPending(session.sessionId)).toEqual([]);
  });

  it('never holds an injected PermissionRequest (no HTTP request to answer), but attention still rises', async () => {
    const updated = await injectHookEvent(client, session.sessionId, 'PermissionRequest', {
      toolName: 'Bash', toolInput: { command: 'echo injected' },
    });
    expect(updated.status).toBe('waiting');
    expect(updated.attentionLevel).toBe('action');
    expect(await listPending(session.sessionId)).toEqual([]);
  });

  it('answers a Codex session\'s PermissionRequest immediately with {}', async () => {
    const codex = await createCodexTestSession(client);
    sessionIds.push(codex.sessionId);
    const response = permissionRequest(codex.sessionId, toolCall('Bash', { command: 'echo codex' }));
    expect(await within(response, 2000)).toEqual({ status: 200, body: {} });
    expect(await listPending(codex.sessionId)).toEqual([]);
  });

  it('the tile banner\'s Allow button answers the held request', async () => {
    const response = permissionRequest(session.sessionId, toolCall('Bash', { command: 'echo banner-click' }));
    const [pending] = await waitForPending(session.sessionId);

    await pollUntil(async () => {
      const state = await client.callToolJson<{ permission: { requestId: string; armed: boolean; allowOffered: boolean } | null }>(
        'layout_get_tile_header_state', { sessionId: session.sessionId },
      );
      return state.permission?.requestId === pending.requestId && state.permission.armed && state.permission.allowOffered;
    }, 5000, 'Banner did not offer an armed Allow');

    const clicked = await client.callToolJson<string>('window_execute_js', {
      code: `(() => {
        const tile = [...document.querySelectorAll('[data-testid="session-tile"]')]
          .find((el) => el.dataset.sessionId === ${JSON.stringify(session.sessionId)});
        const button = tile?.querySelector('[data-testid="tile-attention-banner"] [data-testid="permission-allow"]');
        if (!button) return 'missing';
        button.click();
        return 'clicked';
      })()`,
    });
    expect(clicked).toBe('clicked');
    expect(await response).toEqual({ status: 200, body: ALLOW });
  });

  it('permission_respond refuses a session that is not a test session', async () => {
    const real = await client.callToolJson<SessionInfo>('session_create', {
      cwd: process.cwd(),
      command: 'bash',
      label: `not-a-test-${Date.now()}`,
      sessionType: 'terminal',
      isTest: false,
    });
    try {
      const result = await client.callTool('permission_respond', {
        sessionId: real.sessionId, requestId: 'anything', decision: 'allow',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toMatch(/not a test session/);
    } finally {
      await client.callTool('terminal_panel_remove_tab', { sessionId: real.sessionId });
      await client.callTool('session_kill', { sessionId: real.sessionId });
      await client.callTool('session_wait_for_status', { sessionId: real.sessionId, status: 'ended', timeout_ms: 5000 });
      await client.callTool('session_delete', { sessionId: real.sessionId });
    }
  });
});
