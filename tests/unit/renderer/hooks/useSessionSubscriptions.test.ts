import { describe, it, expect, vi, beforeEach } from 'vitest';

// --- Mock fns ---

const mockUpsertSession = vi.fn();
const mockAddSession = vi.fn();
const mockRemoveSession = vi.fn();
const mockRemoveTile = vi.fn();
const mockAddTile = vi.fn();
const mockPersist = vi.fn();
const mockUpsertTask = vi.fn();
const mockRemoveTask = vi.fn();
const mockRefreshTasks = vi.fn();
const mockRemoveTerminal = vi.fn();
const mockAddTerminal = vi.fn();
const mockPruneTerminals = vi.fn();
const mockSetExitCode = vi.fn();
const mockHandleSearchEvent = vi.fn();
const mockSetPermissionRequests = vi.fn();
const mockClearKanbanExpand = vi.fn();
const layoutState: { kanbanExpandedSessionId: string | null } = { kanbanExpandedSessionId: null };

// Track sessions in a mutable object so the onUpdated callback
// can read prevStatus via useSessionStore.getState().sessions
const sessionsState: Record<string, { status: string; attentionLevel?: string }> = {};

// --- Mock stores ---

vi.mock('../../../../src/renderer/stores/session-store', () => {
  const store = vi.fn((selector: (s: unknown) => unknown) =>
    selector({
      upsertSession: mockUpsertSession,
      addSession: mockAddSession,
      removeSession: mockRemoveSession,
    }),
  );
  (store as unknown as Record<string, unknown>).getState = vi.fn(() => ({
    sessions: sessionsState,
    setExitCode: mockSetExitCode,
  }));
  return { useSessionStore: store };
});

vi.mock('../../../../src/renderer/stores/layout-store', () => {
  const store = vi.fn((selector: (s: unknown) => unknown) =>
    selector({
      removeTile: mockRemoveTile,
      addTile: mockAddTile,
      persist: mockPersist,
    }),
  );
  (store as unknown as Record<string, unknown>).getState = vi.fn(() => ({
    kanbanExpandedSessionId: layoutState.kanbanExpandedSessionId,
    clearKanbanExpand: mockClearKanbanExpand,
  }));
  return { useLayoutStore: store };
});

vi.mock('../../../../src/renderer/stores/task-store', () => ({
  useTaskStore: vi.fn((selector: (s: unknown) => unknown) =>
    selector({
      upsertTask: mockUpsertTask,
      removeTask: mockRemoveTask,
      refreshTasks: mockRefreshTasks,
    }),
  ),
}));

vi.mock('../../../../src/renderer/stores/terminal-panel-store', () => ({
  useTerminalPanelStore: {
    getState: vi.fn(() => ({
      removeTerminal: mockRemoveTerminal,
      addTerminal: mockAddTerminal,
      pruneTerminals: mockPruneTerminals,
    })),
  },
}));

vi.mock('../../../../src/renderer/stores/search-store', () => ({
  useSearchStore: {
    getState: vi.fn(() => ({
      handleEvent: mockHandleSearchEvent,
    })),
  },
}));

vi.mock('../../../../src/renderer/utils/path-utils', () => ({
  basename: vi.fn((p: string) => p.split('/').pop() ?? p),
}));

vi.mock('../../../../src/renderer/stores/permission-store', () => ({
  usePermissionStore: { getState: () => ({ setRequests: mockSetPermissionRequests }) },
}));

// --- Capture IPC subscription callbacks ---

type SessionCallback = (session: Record<string, unknown>) => void;
type SessionIdCallback = (sessionId: string) => void;
type SessionIdsCallback = (sessionIds: string[]) => void;

let onUpdatedCb: SessionCallback | null = null;
let onCreatedCb: SessionCallback | null = null;
let onDeletedCb: SessionIdCallback | null = null;
let onDeletedBatchCb: SessionIdsCallback | null = null;
let onPermissionsChangedCb: ((requests: unknown[]) => void) | null = null;
const initialPermissions = [{ requestId: 'r0', sessionId: 's0' }];

vi.stubGlobal('window', {
  mcode: {
    sessions: {
      onUpdated: vi.fn((cb: SessionCallback) => { onUpdatedCb = cb; return vi.fn(); }),
      onCreated: vi.fn((cb: SessionCallback) => { onCreatedCb = cb; return vi.fn(); }),
      onDeleted: vi.fn((cb: SessionIdCallback) => { onDeletedCb = cb; return vi.fn(); }),
      onDeletedBatch: vi.fn((cb: SessionIdsCallback) => { onDeletedBatchCb = cb; return vi.fn(); }),
    },
    pty: {
      onExit: vi.fn(() => vi.fn()),
    },
    tasks: {
      onChanged: vi.fn(() => vi.fn()),
    },
    search: {
      onEvent: vi.fn(() => vi.fn()),
    },
    permissions: {
      onChanged: vi.fn((cb: (requests: unknown[]) => void) => { onPermissionsChangedCb = cb; return vi.fn(); }),
      list: vi.fn(() => Promise.resolve(initialPermissions)),
    },
  },
});

const mockHasFocus = vi.fn(() => true);
const mockNotification = Object.assign(vi.fn(function () {}), { permission: 'default' });
vi.stubGlobal('document', { hasFocus: mockHasFocus });
vi.stubGlobal('Notification', mockNotification);

// Mock React — run useEffect callbacks synchronously to capture IPC subscriptions
vi.mock('react', () => ({
  useEffect: vi.fn((cb: () => (() => void) | void) => { cb(); }),
  useRef: vi.fn((initial: unknown) => ({ current: initial })),
}));

const { useSessionSubscriptions } = await import(
  '../../../../src/renderer/hooks/useSessionSubscriptions'
);

describe('useSessionSubscriptions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    onUpdatedCb = null;
    onCreatedCb = null;
    onDeletedCb = null;
    onDeletedBatchCb = null;
    // Clear sessions state
    for (const key of Object.keys(sessionsState)) delete sessionsState[key];
    layoutState.kanbanExpandedSessionId = null;
    mockHasFocus.mockReturnValue(true);
    mockNotification.permission = 'default';

    // Re-run the hook to register fresh callbacks
    useSessionSubscriptions();
  });

  it('calls removeTerminal on terminal panel when session transitions to ended', () => {
    expect(onUpdatedCb).not.toBeNull();

    // Session was previously active
    sessionsState['s1'] = { status: 'active' };

    // Simulate session update with status 'ended'
    onUpdatedCb!({
      sessionId: 's1',
      status: 'ended',
      attentionLevel: 'none',
    });

    expect(mockRemoveTile).toHaveBeenCalledWith('s1');
    expect(mockRemoveTerminal).toHaveBeenCalledWith('s1');
    expect(mockPersist).toHaveBeenCalled();
  });

  it('keeps a project update from replaying an existing attention notification', () => {
    mockHasFocus.mockReturnValue(false);
    mockNotification.permission = 'granted';
    sessionsState['s1'] = { status: 'waiting', attentionLevel: 'action' };

    onUpdatedCb!({ sessionId: 's1', status: 'waiting', attentionLevel: 'action', projectPath: '/work/mcode' });
    expect(mockNotification).not.toHaveBeenCalled();

    onUpdatedCb!({ sessionId: 's1', status: 'idle', attentionLevel: 'none' });
    onUpdatedCb!({ sessionId: 's1', status: 'waiting', attentionLevel: 'action' });
    expect(mockNotification).toHaveBeenCalledOnce();
  });

  it('collapses the kanban expansion when the expanded session transitions to ended', () => {
    sessionsState['s1'] = { status: 'active' };
    layoutState.kanbanExpandedSessionId = 's1';

    onUpdatedCb!({ sessionId: 's1', status: 'ended', attentionLevel: 'none' });

    expect(mockClearKanbanExpand).toHaveBeenCalled();
  });

  it('keeps the kanban expansion when a different session ends', () => {
    sessionsState['s1'] = { status: 'active' };
    layoutState.kanbanExpandedSessionId = 's2';

    onUpdatedCb!({ sessionId: 's1', status: 'ended', attentionLevel: 'none' });

    expect(mockClearKanbanExpand).not.toHaveBeenCalled();
  });

  it('keeps the kanban expansion for an already-ended session (resume prompt)', () => {
    sessionsState['s1'] = { status: 'ended' };
    layoutState.kanbanExpandedSessionId = 's1';

    onUpdatedCb!({ sessionId: 's1', status: 'ended', attentionLevel: 'none' });

    expect(mockClearKanbanExpand).not.toHaveBeenCalled();
  });

  it('does not call removeTerminal when session status is not ended', () => {
    expect(onUpdatedCb).not.toBeNull();

    sessionsState['s1'] = { status: 'starting' };

    onUpdatedCb!({
      sessionId: 's1',
      status: 'active',
      attentionLevel: 'none',
    });

    expect(mockRemoveTile).not.toHaveBeenCalled();
    expect(mockRemoveTerminal).not.toHaveBeenCalled();
  });

  it('does not call removeTerminal when session was already ended', () => {
    expect(onUpdatedCb).not.toBeNull();

    // Session was already ended (duplicate event)
    sessionsState['s1'] = { status: 'ended' };

    onUpdatedCb!({
      sessionId: 's1',
      status: 'ended',
      attentionLevel: 'none',
    });

    expect(mockRemoveTile).not.toHaveBeenCalled();
    expect(mockRemoveTerminal).not.toHaveBeenCalled();
  });

  it('batches terminal-panel cleanup on bulk session deletion', () => {
    expect(onDeletedBatchCb).not.toBeNull();

    onDeletedBatchCb!(['s1', 's2', 's3']);

    expect(mockRemoveSession).toHaveBeenCalledTimes(3);
    expect(mockRemoveTile).toHaveBeenCalledTimes(3);
    // Single bulk prune, not N individual removeTerminal calls
    expect(mockPruneTerminals).toHaveBeenCalledOnce();
    expect(mockRemoveTerminal).not.toHaveBeenCalled();
    const pruned = mockPruneTerminals.mock.calls[0][0] as Set<string>;
    expect(pruned).toEqual(new Set(['s1', 's2', 's3']));
    expect(mockPersist).toHaveBeenCalledOnce();
  });

  it('feeds held permission requests to the permission store: initial list, then pushes', async () => {
    await Promise.resolve();
    expect(mockSetPermissionRequests).toHaveBeenCalledWith(initialPermissions);
    const pushed = [{ requestId: 'r1', sessionId: 's1' }];
    onPermissionsChangedCb!(pushed);
    expect(mockSetPermissionRequests).toHaveBeenLastCalledWith(pushed);
  });
});
