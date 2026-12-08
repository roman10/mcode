import http from 'node:http';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import {
  normalizeHookEventName,
  parseCopilotToolArgs,
  startHookServer,
  stopHookServer,
} from '../../../src/main/hooks/hook-server';
import type { PermissionResponder } from '../../../src/main/permissions/permission-registry';
import type { HookEvent } from '../../../src/shared/types';

vi.mock('../../../src/main/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

describe('normalizeHookEventName', () => {
  // Copilot mappings
  it('maps Copilot sessionStart → SessionStart', () => {
    expect(normalizeHookEventName('sessionStart')).toBe('SessionStart');
  });

  it('maps Copilot sessionEnd → SessionEnd', () => {
    expect(normalizeHookEventName('sessionEnd')).toBe('SessionEnd');
  });

  it('maps Copilot preToolUse → PreToolUse', () => {
    expect(normalizeHookEventName('preToolUse')).toBe('PreToolUse');
  });

  it('maps Copilot postToolUse → PostToolUse', () => {
    expect(normalizeHookEventName('postToolUse')).toBe('PostToolUse');
  });

  it('maps Copilot userPromptSubmitted → UserPromptSubmit', () => {
    expect(normalizeHookEventName('userPromptSubmitted')).toBe('UserPromptSubmit');
  });

  it('maps Copilot errorOccurred → Notification', () => {
    expect(normalizeHookEventName('errorOccurred')).toBe('Notification');
  });

  // Pass-through for canonical names
  it('passes through canonical names unchanged', () => {
    expect(normalizeHookEventName('SessionStart')).toBe('SessionStart');
    expect(normalizeHookEventName('PreToolUse')).toBe('PreToolUse');
    expect(normalizeHookEventName('Stop')).toBe('Stop');
  });

  it('passes through unknown names unchanged', () => {
    expect(normalizeHookEventName('UnknownEvent')).toBe('UnknownEvent');
  });
});

describe('parseCopilotToolArgs', () => {
  it('parses a valid JSON string', () => {
    const result = parseCopilotToolArgs('{"command":"ls -la","description":"List files"}');
    expect(result).toEqual({ command: 'ls -la', description: 'List files' });
  });

  it('returns object as-is when already parsed', () => {
    const obj = { command: 'git status', description: 'Check status' };
    expect(parseCopilotToolArgs(obj)).toBe(obj);
  });

  it('returns null for invalid JSON string', () => {
    expect(parseCopilotToolArgs('not json')).toBeNull();
  });

  it('returns null for null', () => {
    expect(parseCopilotToolArgs(null)).toBeNull();
  });

  it('returns null for undefined', () => {
    expect(parseCopilotToolArgs(undefined)).toBeNull();
  });

  it('returns null for empty string', () => {
    expect(parseCopilotToolArgs('')).toBeNull();
  });

  it('returns null for number', () => {
    expect(parseCopilotToolArgs(42)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Real HTTP round-trips: immediate answers vs held PermissionRequests
// ---------------------------------------------------------------------------

interface PostResult {
  status: number;
  body: string;
}

function post(
  port: number,
  body: unknown,
  headers: Record<string, string> = {},
): { result: Promise<PostResult>; abort: () => void } {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  let request: http.ClientRequest | null = null;
  const result = new Promise<PostResult>((resolve, reject) => {
    request = http.request(
      { host: '127.0.0.1', port, path: '/hook', method: 'POST', headers: { 'Content-Type': 'application/json', ...headers } },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
      },
    );
    request.on('error', reject);
    request.end(raw);
  });
  return { result, abort: () => request?.destroy() };
}

/** Resolves with 'pending' if the request has not been answered within `ms`. */
async function settledWithin(result: Promise<PostResult>, ms: number): Promise<PostResult | 'pending'> {
  return Promise.race([result, new Promise<'pending'>((r) => setTimeout(() => r('pending'), ms))]);
}

function waitFor(predicate: () => boolean, ms = 2000): Promise<void> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = (): void => {
      if (predicate()) resolve();
      else if (Date.now() - start > ms) reject(new Error('timeout'));
      else setTimeout(check, 5);
    };
    check();
  });
}

const PERMISSION_BODY = {
  session_id: 'claude-1',
  hook_event_name: 'PermissionRequest',
  tool_name: 'Bash',
  tool_input: { command: 'npm test' },
  prompt_id: 'p1',
};
const HEADER = { 'X-Mcode-Session-Id': 'mcode-1' };

describe('hook server HTTP', () => {
  let port: number;
  let accepted = true;
  let throwOnEvent = false;
  let received: HookEvent[] = [];
  let holdOffers: Array<{ sessionId: string; event: HookEvent; responder: PermissionResponder }> = [];
  let holdResult = true;

  beforeEach(async () => {
    accepted = true;
    throwOnEvent = false;
    received = [];
    holdOffers = [];
    holdResult = true;
    const info = await startHookServer({
      onEvent: (_sessionId, event) => {
        if (throwOnEvent) throw new Error('boom');
        received.push(event);
        return accepted;
      },
      lookupByClaudeSessionId: (claudeSessionId) => (claudeSessionId === 'known-claude' ? 'mcode-known' : null),
      holdPermissionRequest: (sessionId, event, responder) => {
        holdOffers.push({ sessionId, event, responder });
        return holdResult;
      },
      ports: { first: 0, last: 0 },
    });
    expect(info.state).toBe('ready');
    port = info.port!;
  });

  afterEach(() => {
    stopHookServer();
  });

  it('answers ordinary events immediately with {}', async () => {
    const { result } = post(port, { ...PERMISSION_BODY, hook_event_name: 'PreToolUse' }, HEADER);
    expect(await result).toEqual({ status: 200, body: '{}' });
    expect(received.map((e) => e.hookEventName)).toEqual(['PreToolUse']);
    expect(holdOffers).toEqual([]);
  });

  it('answers uncorrelated sessions immediately with {} and does not process them', async () => {
    const { result } = post(port, PERMISSION_BODY);
    expect(await result).toEqual({ status: 200, body: '{}' });
    expect(received).toEqual([]);
    expect(holdOffers).toEqual([]);
  });

  it('answers events the session manager did not accept immediately with {}', async () => {
    accepted = false;
    const { result } = post(port, PERMISSION_BODY, HEADER);
    expect(await result).toEqual({ status: 200, body: '{}' });
    expect(holdOffers).toEqual([]);
  });

  it('never offers a hold for a session correlated only by its Claude session id', async () => {
    const { result } = post(port, { ...PERMISSION_BODY, session_id: 'known-claude' });
    expect(await result).toEqual({ status: 200, body: '{}' });
    expect(received).toHaveLength(1);
    expect(holdOffers).toEqual([]);
  });

  it('answers {} immediately when the hold is declined', async () => {
    holdResult = false;
    const { result } = post(port, PERMISSION_BODY, HEADER);
    expect(await result).toEqual({ status: 200, body: '{}' });
    expect(holdOffers).toHaveLength(1);
  });

  it('keeps a held PermissionRequest open until the responder answers', async () => {
    const { result } = post(port, PERMISSION_BODY, HEADER);
    await waitFor(() => holdOffers.length === 1);
    const offer = holdOffers[0];
    expect(offer.sessionId).toBe('mcode-1');
    expect(offer.event.hookEventName).toBe('PermissionRequest');
    expect(offer.event.payload.tool_input).toEqual({ command: 'npm test' });
    expect(received).toHaveLength(1); // the state machine saw it first

    expect(await settledWithin(result, 100)).toBe('pending');
    const decision = { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } };
    expect(offer.responder.send(decision)).toBe(true);
    const response = await result;
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual(decision);
    // One-shot.
    expect(offer.responder.send({})).toBe(false);
  });

  it('reports a client disconnect to the hold owner', async () => {
    const { result, abort } = post(port, PERMISSION_BODY, HEADER);
    result.catch(() => {});
    await waitFor(() => holdOffers.length === 1);
    const closed = vi.fn();
    holdOffers[0].responder.onClose(closed);
    abort();
    await waitFor(() => closed.mock.calls.length === 1);
    expect(holdOffers[0].responder.send({})).toBe(false);
  });

  it('does not report close after a normal answer', async () => {
    const { result } = post(port, PERMISSION_BODY, HEADER);
    await waitFor(() => holdOffers.length === 1);
    const closed = vi.fn();
    holdOffers[0].responder.onClose(closed);
    holdOffers[0].responder.send({});
    await result;
    await new Promise((r) => setTimeout(r, 20));
    expect(closed).not.toHaveBeenCalled();
  });

  it('keeps error responses: 404, invalid JSON, unknown event, processing error', async () => {
    const notFound = await new Promise<number>((resolve) => {
      http.get({ host: '127.0.0.1', port, path: '/hook' }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    });
    expect(notFound).toBe(404);
    expect((await post(port, 'not json', HEADER).result).status).toBe(400);
    expect((await post(port, { hook_event_name: 'Bogus' }, HEADER).result).status).toBe(400);
    throwOnEvent = true;
    expect((await post(port, PERMISSION_BODY, HEADER).result).status).toBe(500);
    expect(holdOffers).toEqual([]);
  });
});
