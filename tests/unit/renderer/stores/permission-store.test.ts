import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANSWERED_ELSEWHERE_NOTICE,
  PERMISSION_NOTICE_MS,
  SEND_FAILED_NOTICE,
  usePermissionStore,
} from '../../../../src/renderer/stores/permission-store';
import type { PendingPermission } from '../../../../src/shared/types';

function pending(requestId: string, sessionId = 's1', createdAt = '2026-01-01T00:00:00.000Z'): PendingPermission {
  return {
    requestId, sessionId, toolName: 'Bash', summary: 'Run ls', toolInput: { command: 'ls' },
    tooLarge: false, inputBytes: 16, toolUseId: null, cwd: '/repo', createdAt,
  };
}

let respond: ReturnType<typeof vi.fn>;

beforeEach(() => {
  respond = vi.fn();
  vi.stubGlobal('window', { mcode: { permissions: { respond } } });
  usePermissionStore.setState({ bySession: {}, sending: {}, notices: {} });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('permission store', () => {
  it('groups requests by session, oldest first', () => {
    usePermissionStore.getState().setRequests([
      pending('b', 's1', '2026-01-01T00:00:02.000Z'),
      pending('x', 's2'),
      pending('a', 's1', '2026-01-01T00:00:01.000Z'),
    ]);
    const { bySession } = usePermissionStore.getState();
    expect(bySession.s1.map((p) => p.requestId)).toEqual(['a', 'b']);
    expect(bySession.s2.map((p) => p.requestId)).toEqual(['x']);
  });

  it('marks the request as sending until the answer comes back, then drops it', async () => {
    let resolve!: (v: string) => void;
    respond.mockReturnValue(new Promise((r) => { resolve = r; }));
    usePermissionStore.getState().setRequests([pending('a')]);

    const result = usePermissionStore.getState().respond('s1', 'a', 'allow');
    expect(usePermissionStore.getState().sending).toEqual({ a: 'allow' });
    expect(respond).toHaveBeenCalledWith('s1', 'a', 'allow');

    resolve('answered');
    expect(await result).toBe('answered');
    expect(usePermissionStore.getState().sending).toEqual({});
    expect(usePermissionStore.getState().bySession.s1).toBeUndefined();
  });

  it('ignores a second click while one is in flight', async () => {
    respond.mockReturnValue(new Promise(() => {}));
    usePermissionStore.getState().setRequests([pending('a')]);
    void usePermissionStore.getState().respond('s1', 'a', 'allow');
    expect(await usePermissionStore.getState().respond('s1', 'a', 'deny')).toBeNull();
    expect(respond).toHaveBeenCalledTimes(1);
  });

  it('says "Answered in terminal" briefly when the request is no longer pending', async () => {
    vi.useFakeTimers();
    respond.mockResolvedValue('not-pending');
    usePermissionStore.getState().setRequests([pending('a')]);
    expect(await usePermissionStore.getState().respond('s1', 'a', 'allow')).toBe('not-pending');
    const state = usePermissionStore.getState();
    expect(state.notices).toEqual({ s1: ANSWERED_ELSEWHERE_NOTICE });
    expect(state.bySession.s1).toBeUndefined();
    vi.advanceTimersByTime(PERMISSION_NOTICE_MS);
    expect(usePermissionStore.getState().notices).toEqual({});
  });

  it('reports a failed send and re-enables the buttons', async () => {
    respond.mockRejectedValue(new Error('ipc down'));
    usePermissionStore.getState().setRequests([pending('a')]);
    expect(await usePermissionStore.getState().respond('s1', 'a', 'deny')).toBeNull();
    const state = usePermissionStore.getState();
    expect(state.sending).toEqual({});
    expect(state.notices).toEqual({ s1: SEND_FAILED_NOTICE });
    expect(state.bySession.s1).toHaveLength(1);
  });

  it('a push without the request clears its sending state', () => {
    respond.mockReturnValue(new Promise(() => {}));
    usePermissionStore.getState().setRequests([pending('a'), pending('b')]);
    void usePermissionStore.getState().respond('s1', 'a', 'allow');
    usePermissionStore.getState().setRequests([pending('b')]);
    expect(usePermissionStore.getState().sending).toEqual({});
  });

  it('a new request for the session clears an old notice', async () => {
    respond.mockResolvedValue('not-pending');
    usePermissionStore.getState().setRequests([pending('a')]);
    await usePermissionStore.getState().respond('s1', 'a', 'allow');
    usePermissionStore.getState().setRequests([pending('c')]);
    expect(usePermissionStore.getState().notices).toEqual({});
  });
});
