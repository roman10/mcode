import { describe, expect, it, vi } from 'vitest';
import { PermissionRegistry, type PermissionResponder } from '../../../src/main/permissions/permission-registry';
import {
  PermissionService,
  canHoldPermissionRequest,
  statusEndsPermissionPrompts,
} from '../../../src/main/permissions/permission-service';
import type { HookEvent, PendingPermission, SessionInfo, SessionStatus } from '../../../src/shared/types';
import { makeSession } from '../test-factories';

function permissionEvent(toolName: string | null, toolInput: unknown = { command: 'ls' }): HookEvent {
  return {
    sessionId: 's1',
    claudeSessionId: 'c1',
    hookEventName: 'PermissionRequest',
    toolName,
    toolInput: null,
    createdAt: new Date().toISOString(),
    payload: { hook_event_name: 'PermissionRequest', tool_name: toolName, tool_input: toolInput, prompt_id: 'p1', cwd: '/repo' },
  };
}

function responder(): PermissionResponder & { sent: unknown[] } {
  const sent: unknown[] = [];
  return { sent, send: (body) => { sent.push(body); return true; }, onClose: () => {} };
}

describe('canHoldPermissionRequest', () => {
  const claude = makeSession({ sessionType: 'claude', hookMode: 'live', status: 'waiting' });

  it('holds a PermissionRequest of a live Claude session', () => {
    expect(canHoldPermissionRequest(permissionEvent('Bash'), claude)).toBe(true);
    expect(canHoldPermissionRequest(permissionEvent('mcp__github__create_issue'), claude)).toBe(true);
  });

  it('never holds user-choice tools that need a structured answer', () => {
    expect(canHoldPermissionRequest(permissionEvent('ExitPlanMode'), claude)).toBe(false);
    expect(canHoldPermissionRequest(permissionEvent('AskUserQuestion'), claude)).toBe(false);
  });

  it('only holds Claude sessions in live hook mode that have not ended', () => {
    for (const sessionType of ['codex', 'copilot', 'gemini', 'agy', 'terminal'] as const) {
      expect(canHoldPermissionRequest(permissionEvent('Bash'), { ...claude, sessionType })).toBe(false);
    }
    expect(canHoldPermissionRequest(permissionEvent('Bash'), { ...claude, hookMode: 'fallback' })).toBe(false);
    for (const status of ['ended', 'detached'] as const) {
      expect(canHoldPermissionRequest(permissionEvent('Bash'), { ...claude, status })).toBe(false);
    }
    expect(canHoldPermissionRequest(permissionEvent('Bash'), null)).toBe(false);
  });

  it('requires a PermissionRequest with a tool name and an object input', () => {
    expect(canHoldPermissionRequest({ ...permissionEvent('Bash'), hookEventName: 'PreToolUse' }, claude)).toBe(false);
    expect(canHoldPermissionRequest(permissionEvent(null), claude)).toBe(false);
    expect(canHoldPermissionRequest(permissionEvent('Bash', 'ls'), claude)).toBe(false);
    expect(canHoldPermissionRequest(permissionEvent('Bash', ['ls']), claude)).toBe(false);
    expect(canHoldPermissionRequest(permissionEvent('Bash', null), claude)).toBe(false);
  });
});

describe('statusEndsPermissionPrompts', () => {
  it('is true once the session is at its prompt, ended or detached', () => {
    const ends: SessionStatus[] = ['idle', 'ended', 'detached'];
    const keeps: SessionStatus[] = ['starting', 'active', 'waiting'];
    for (const s of ends) expect(statusEndsPermissionPrompts(s)).toBe(true);
    for (const s of keeps) expect(statusEndsPermissionPrompts(s)).toBe(false);
  });
});

describe('PermissionService', () => {
  function setup(session: SessionInfo | null = makeSession({ sessionId: 's1', sessionType: 'claude', hookMode: 'live', status: 'waiting' })) {
    const registry = new PermissionRegistry({ maxHoldMs: 60_000, maxInputBytes: 4096 });
    let hookListener: ((e: HookEvent) => void) | null = null;
    let statusListener: ((s: SessionInfo, prev: SessionStatus | null) => void) | null = null;
    const published: PendingPermission[][] = [];
    const unsubscribed = { hook: false, status: false };
    const service = new PermissionService(registry, {
      getSession: () => session,
      onHookEvent: (l) => { hookListener = l; return () => { unsubscribed.hook = true; }; },
      onSessionUpdated: (l) => { statusListener = l; return () => { unsubscribed.status = true; }; },
      publish: (list) => published.push(list),
    });
    return {
      service,
      published,
      unsubscribed,
      emitHook: (e: HookEvent) => hookListener!(e),
      emitStatus: (s: SessionInfo, prev: SessionStatus | null) => statusListener!(s, prev),
    };
  }

  it('holds an eligible request with the full payload input and publishes it', () => {
    const { service, published } = setup();
    const r = responder();
    const big = { command: 'x'.repeat(5000) };
    expect(service.tryHold('s1', permissionEvent('Bash', big), r)).toBe(true);
    const [pending] = service.list();
    expect(pending).toMatchObject({ sessionId: 's1', toolName: 'Bash', cwd: '/repo', tooLarge: true });
    expect(pending.summary).toMatch(/^Run x+…$/);
    expect(pending.summary.length).toBeLessThanOrEqual(170);
    expect(published.at(-1)).toHaveLength(1);
  });

  it('does not hold an ineligible request', () => {
    const { service } = setup(makeSession({ sessionId: 's1', sessionType: 'codex', hookMode: 'live' }));
    expect(service.tryHold('s1', permissionEvent('Bash'), responder())).toBe(false);
    expect(service.list()).toEqual([]);
  });

  it('feeds hook events to the registry (Stop releases)', () => {
    const { service, emitHook } = setup();
    const r = responder();
    service.tryHold('s1', permissionEvent('Bash'), r);
    emitHook({ ...permissionEvent(null), hookEventName: 'Stop', payload: {} });
    expect(r.sent).toEqual([{}]);
    expect(service.list()).toEqual([]);
  });

  it('releases a session whose status says no prompt can be up (terminal No / Esc → idle, kill → ended)', () => {
    const { service, emitStatus } = setup();
    const r = responder();
    service.tryHold('s1', permissionEvent('Bash'), r);
    emitStatus(makeSession({ sessionId: 's1', status: 'active' }), 'waiting');
    expect(r.sent).toEqual([]);
    emitStatus(makeSession({ sessionId: 's1', status: 'idle' }), 'waiting');
    expect(r.sent).toEqual([{}]);

    const r2 = responder();
    service.tryHold('s1', permissionEvent('Bash'), r2);
    emitStatus(makeSession({ sessionId: 's1', status: 'ended' }), 'waiting');
    expect(r2.sent).toEqual([{}]);
  });

  it('respond answers once and reports stale ids', () => {
    const { service } = setup();
    const r = responder();
    service.tryHold('s1', permissionEvent('Bash'), r);
    const [{ requestId }] = service.list();
    expect(service.respond('s1', requestId, 'allow')).toBe('answered');
    expect(service.respond('s1', requestId, 'allow')).toBe('not-pending');
    expect(r.sent).toHaveLength(1);
  });

  it('shutdown releases everything and unsubscribes', () => {
    const { service, unsubscribed } = setup();
    const r = responder();
    service.tryHold('s1', permissionEvent('Bash'), r);
    service.shutdown();
    expect(r.sent).toEqual([{}]);
    expect(unsubscribed).toEqual({ hook: true, status: true });
  });

  it('a throwing publisher does not break holding', () => {
    const registry = new PermissionRegistry({ maxHoldMs: 60_000, maxInputBytes: 4096 });
    const service = new PermissionService(registry, {
      getSession: () => makeSession({ sessionId: 's1', sessionType: 'claude', hookMode: 'live', status: 'waiting' }),
      onHookEvent: () => () => {},
      onSessionUpdated: () => () => {},
      publish: vi.fn(() => { throw new Error('window gone'); }),
    });
    expect(service.tryHold('s1', permissionEvent('Bash'), responder())).toBe(true);
    expect(service.list()).toHaveLength(1);
  });
});
