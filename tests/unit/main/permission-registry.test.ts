import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NO_OPINION_RESPONSE,
  PermissionRegistry,
  permissionDecisionResponse,
  type PermissionResponder,
} from '../../../src/main/permissions/permission-registry';
import { PERMISSION_DENY_MESSAGE } from '../../../src/shared/constants';
import type { PendingPermission } from '../../../src/shared/types';

const ALLOW = {
  hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } },
};
const DENY = {
  hookSpecificOutput: {
    hookEventName: 'PermissionRequest',
    decision: { behavior: 'deny', message: PERMISSION_DENY_MESSAGE },
  },
};

interface FakeResponder extends PermissionResponder {
  sent: Record<string, unknown>[];
  closed: boolean;
  disconnect(): void;
}

function fakeResponder(): FakeResponder {
  let closeListener: (() => void) | null = null;
  const responder: FakeResponder = {
    sent: [],
    closed: false,
    send(body) {
      if (responder.closed) return false;
      responder.sent.push(body);
      responder.closed = true;
      return true;
    },
    onClose(listener) {
      closeListener = listener;
    },
    disconnect() {
      responder.closed = true;
      closeListener?.();
    },
  };
  return responder;
}

let ids = 0;
function makeRegistry(overrides: Partial<ConstructorParameters<typeof PermissionRegistry>[0]> = {}): PermissionRegistry {
  return new PermissionRegistry({
    maxHoldMs: 60_000,
    maxInputBytes: 1024,
    newRequestId: () => `req-${++ids}`,
    ...overrides,
  });
}

const BASH_INPUT = { command: 'npm test', description: 'Run tests' };

function holdBash(registry: PermissionRegistry, responder = fakeResponder(), sessionId = 's1') {
  const pending = registry.hold({
    sessionId,
    toolName: 'Bash',
    summary: 'Run npm test',
    toolInput: BASH_INPUT,
    promptId: 'p1',
    cwd: '/repo',
    responder,
  });
  return { pending, responder };
}

function event(sessionId: string, hookEventName: string, payload: Record<string, unknown> = {}, toolName: string | null = null) {
  return { sessionId, hookEventName, toolName, payload };
}

beforeEach(() => {
  ids = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('response bodies', () => {
  it('builds the PermissionRequest allow / deny outputs and a no-opinion body', () => {
    expect(permissionDecisionResponse('allow')).toEqual(ALLOW);
    expect(permissionDecisionResponse('deny')).toEqual(DENY);
    expect(NO_OPINION_RESPONSE).toEqual({});
  });
});

describe('PermissionRegistry hold', () => {
  it('stores the full input with an id, timestamps and no correlation by default', () => {
    const registry = makeRegistry();
    const { pending } = holdBash(registry);
    expect(pending).toMatchObject({
      requestId: 'req-1',
      sessionId: 's1',
      toolName: 'Bash',
      toolInput: BASH_INPUT,
      tooLarge: false,
      toolUseId: null,
      cwd: '/repo',
    });
    expect(pending.inputBytes).toBe(JSON.stringify(BASH_INPUT).length);
    expect(registry.list()).toEqual([pending]);
  });

  it('uses unguessable UUIDs by default', () => {
    const registry = new PermissionRegistry({ maxHoldMs: 1000, maxInputBytes: 1024 });
    const { pending: a } = holdBash(registry);
    const { pending: b } = holdBash(registry);
    expect(a.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.requestId).not.toBe(b.requestId);
    registry.releaseAll('shutdown');
  });

  it('marks inputs over the cap as too large and keeps no copy of them', () => {
    const registry = makeRegistry({ maxInputBytes: 32 });
    const pending = registry.hold({
      sessionId: 's1', toolName: 'Write', summary: 'Edit /a', toolInput: { file_path: '/a', content: 'x'.repeat(100) },
      promptId: null, cwd: null, responder: fakeResponder(),
    });
    expect(pending.tooLarge).toBe(true);
    expect(pending.toolInput).toBeNull();
    expect(pending.inputBytes).toBeGreaterThan(100);
  });

  it('holds several requests per session, oldest first', () => {
    const registry = makeRegistry();
    holdBash(registry);
    registry.hold({ sessionId: 's1', toolName: 'WebFetch', summary: 'Fetch x', toolInput: { url: 'https://x' }, promptId: null, cwd: null, responder: fakeResponder() });
    expect(registry.listForSession('s1').map((p) => p.toolName)).toEqual(['Bash', 'WebFetch']);
    expect(registry.listForSession('other')).toEqual([]);
  });

  it('notifies change listeners with the current list', () => {
    const registry = makeRegistry();
    const seen: PendingPermission[][] = [];
    const off = registry.onChange((list) => seen.push(list));
    const { pending } = holdBash(registry);
    registry.respond('s1', pending.requestId, 'allow');
    off();
    holdBash(registry);
    expect(seen.map((l) => l.length)).toEqual([1, 0]);
  });
});

describe('PermissionRegistry respond', () => {
  it('sends allow on the held responder exactly once and removes the request', () => {
    const registry = makeRegistry();
    const { pending, responder } = holdBash(registry);
    expect(registry.respond('s1', pending.requestId, 'allow')).toBe('answered');
    expect(responder.sent).toEqual([ALLOW]);
    expect(registry.list()).toEqual([]);
    // Second click / replay: explicit not-pending, nothing sent.
    expect(registry.respond('s1', pending.requestId, 'allow')).toBe('not-pending');
    expect(registry.respond('s1', pending.requestId, 'deny')).toBe('not-pending');
    expect(responder.sent).toEqual([ALLOW]);
  });

  it('sends deny with the fixed message', () => {
    const registry = makeRegistry();
    const { pending, responder } = holdBash(registry);
    expect(registry.respond('s1', pending.requestId, 'deny')).toBe('answered');
    expect(responder.sent).toEqual([DENY]);
  });

  it('rejects unknown ids and ids belonging to another session', () => {
    const registry = makeRegistry();
    const { pending, responder } = holdBash(registry);
    expect(registry.respond('s1', 'nope', 'allow')).toBe('not-pending');
    expect(registry.respond('s2', pending.requestId, 'allow')).toBe('not-pending');
    expect(responder.sent).toEqual([]);
    expect(registry.list()).toHaveLength(1);
  });

  it('reports not-pending when the connection already closed but the close was not yet seen', () => {
    const registry = makeRegistry();
    const { pending, responder } = holdBash(registry);
    responder.closed = true;
    expect(registry.respond('s1', pending.requestId, 'allow')).toBe('not-pending');
    expect(registry.list()).toEqual([]);
  });

  it('treats a throwing responder as not-pending', () => {
    const registry = makeRegistry();
    const responder = fakeResponder();
    responder.send = () => { throw new Error('socket gone'); };
    const { pending } = holdBash(registry, responder);
    expect(registry.respond('s1', pending.requestId, 'allow')).toBe('not-pending');
    expect(registry.list()).toEqual([]);
  });
});

describe('PermissionRegistry release paths', () => {
  it('client disconnect drops the request without answering', () => {
    const registry = makeRegistry();
    const { pending, responder } = holdBash(registry);
    responder.disconnect();
    expect(registry.list()).toEqual([]);
    expect(responder.sent).toEqual([]);
    expect(registry.respond('s1', pending.requestId, 'allow')).toBe('not-pending');
  });

  it('a responder that is already closed at hold time is dropped immediately', () => {
    const registry = makeRegistry();
    const responder = fakeResponder();
    responder.onClose = (listener) => listener();
    holdBash(registry, responder);
    expect(registry.list()).toEqual([]);
  });

  it('answers no-opinion when the max hold elapses', () => {
    vi.useFakeTimers();
    const registry = makeRegistry({ maxHoldMs: 5000 });
    const { responder } = holdBash(registry);
    vi.advanceTimersByTime(4999);
    expect(registry.list()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(registry.list()).toEqual([]);
    expect(responder.sent).toEqual([{}]);
  });

  it('answering clears the max-hold timer', () => {
    vi.useFakeTimers();
    const registry = makeRegistry({ maxHoldMs: 5000 });
    const { pending, responder } = holdBash(registry);
    registry.respond('s1', pending.requestId, 'deny');
    vi.advanceTimersByTime(10_000);
    expect(responder.sent).toEqual([DENY]);
  });

  it.each(['Stop', 'UserPromptSubmit', 'SessionEnd', 'SessionStart'])(
    '%s releases every request of that session with no opinion',
    (hookEventName) => {
      const registry = makeRegistry();
      const a = holdBash(registry);
      const b = holdBash(registry);
      const other = holdBash(registry, fakeResponder(), 's2');
      registry.observe(event('s1', hookEventName));
      expect(a.responder.sent).toEqual([{}]);
      expect(b.responder.sent).toEqual([{}]);
      expect(other.responder.sent).toEqual([]);
      expect(registry.list().map((p) => p.sessionId)).toEqual(['s2']);
    },
  );

  it('ignores events that do not end a prompt', () => {
    const registry = makeRegistry();
    const { responder } = holdBash(registry);
    for (const name of ['Notification', 'PermissionRequest', 'PreToolUse']) {
      registry.observe(event('s1', name, { tool_name: 'Read', tool_input: {}, tool_use_id: 'x' }, 'Read'));
    }
    expect(responder.sent).toEqual([]);
    expect(registry.list()).toHaveLength(1);
  });

  it('releaseSession and releaseAll answer no-opinion', () => {
    const registry = makeRegistry();
    const a = holdBash(registry);
    const b = holdBash(registry, fakeResponder(), 's2');
    expect(registry.releaseSession('s1', 'session-gone')).toBe(1);
    expect(a.responder.sent).toEqual([{}]);
    expect(registry.releaseAll('shutdown')).toBe(1);
    expect(b.responder.sent).toEqual([{}]);
    expect(registry.list()).toEqual([]);
  });
});

describe('PermissionRegistry PreToolUse correlation', () => {
  function preToolUse(registry: PermissionRegistry, toolUseId: string, input: Record<string, unknown> = BASH_INPUT, sessionId = 's1') {
    registry.observe(event(sessionId, 'PreToolUse', {
      tool_name: 'Bash', tool_input: input, tool_use_id: toolUseId, prompt_id: 'p1',
    }, 'Bash'));
  }

  function postToolUse(registry: PermissionRegistry, payload: Record<string, unknown>, name = 'PostToolUse') {
    registry.observe(event('s1', name, { tool_name: 'Bash', ...payload }, 'Bash'));
  }

  it('picks up tool_use_id from the matching PreToolUse', () => {
    const registry = makeRegistry();
    preToolUse(registry, 'toolu_1');
    const { pending } = holdBash(registry);
    expect(pending.toolUseId).toBe('toolu_1');
  });

  it('matches regardless of key order in the input', () => {
    const registry = makeRegistry();
    preToolUse(registry, 'toolu_1', { description: 'Run tests', command: 'npm test' });
    expect(holdBash(registry).pending.toolUseId).toBe('toolu_1');
  });

  it('does not correlate a different input, session, prompt or a stale PreToolUse', () => {
    vi.useFakeTimers();
    const registry = makeRegistry({ correlationWindowMs: 1000 });
    preToolUse(registry, 'toolu_other_input', { command: 'rm -rf /' });
    preToolUse(registry, 'toolu_other_session', BASH_INPUT, 's9');
    registry.observe(event('s1', 'PreToolUse', {
      tool_name: 'Bash', tool_input: BASH_INPUT, tool_use_id: 'toolu_other_prompt', prompt_id: 'p2',
    }, 'Bash'));
    expect(holdBash(registry).pending.toolUseId).toBeNull();

    preToolUse(registry, 'toolu_stale');
    vi.advanceTimersByTime(1001);
    expect(holdBash(registry).pending.toolUseId).toBeNull();
  });

  it('uses each PreToolUse for at most one request', () => {
    const registry = makeRegistry();
    preToolUse(registry, 'toolu_1');
    preToolUse(registry, 'toolu_2');
    const first = holdBash(registry).pending;
    const second = holdBash(registry).pending;
    const third = holdBash(registry).pending;
    expect([first.toolUseId, second.toolUseId, third.toolUseId]).toEqual(['toolu_2', 'toolu_1', null]);
  });

  it.each(['PostToolUse', 'PostToolUseFailure'])('%s with the correlated tool_use_id releases that request only', (name) => {
    const registry = makeRegistry();
    preToolUse(registry, 'toolu_1');
    const a = holdBash(registry);
    preToolUse(registry, 'toolu_2');
    const b = holdBash(registry);
    postToolUse(registry, { tool_input: BASH_INPUT, tool_use_id: 'toolu_1' }, name);
    expect(a.responder.sent).toEqual([{}]);
    expect(b.responder.sent).toEqual([]);
    expect(registry.list().map((p) => p.toolUseId)).toEqual(['toolu_2']);
  });

  it('a PostToolUse for another tool call leaves a correlated request alone', () => {
    const registry = makeRegistry();
    preToolUse(registry, 'toolu_1');
    const a = holdBash(registry);
    postToolUse(registry, { tool_input: BASH_INPUT, tool_use_id: 'toolu_9' });
    expect(a.responder.sent).toEqual([]);
  });

  it('an uncorrelated request is released by a PostToolUse with the same tool and input', () => {
    const registry = makeRegistry();
    const a = holdBash(registry);
    postToolUse(registry, { tool_input: { command: 'other' }, tool_use_id: 'toolu_x' });
    expect(a.responder.sent).toEqual([]);
    postToolUse(registry, { tool_input: { description: 'Run tests', command: 'npm test' }, tool_use_id: 'toolu_y' });
    expect(a.responder.sent).toEqual([{}]);
  });

  it('releasing a session forgets its PreToolUse history', () => {
    const registry = makeRegistry();
    preToolUse(registry, 'toolu_1');
    registry.releaseSession('s1', 'session-gone');
    expect(holdBash(registry).pending.toolUseId).toBeNull();
  });
});

describe('lifecycle log', () => {
  it('carries ids, tool name and outcome only: never the input or its command summary', () => {
    const lines: Array<Record<string, unknown>> = [];
    const registry = makeRegistry({ log: (_message, data) => lines.push(data) });
    const view = registry.hold({
      sessionId: 's1',
      toolName: 'Bash',
      summary: 'Run deploy --token hunter2',
      toolInput: { command: 'deploy --token hunter2' },
      promptId: null,
      cwd: '/repo',
      responder: fakeResponder(),
    });
    registry.respond('s1', view.requestId, 'deny');

    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const line of lines) {
      expect(line).not.toHaveProperty('toolInput');
      expect(line).not.toHaveProperty('summary');
      expect(JSON.stringify(line)).not.toContain('hunter2');
      expect(line.requestId).toBe(view.requestId);
      expect(line.toolName).toBe('Bash');
    }
    expect(lines.at(-1)!.decision).toBe('deny');
  });
});
