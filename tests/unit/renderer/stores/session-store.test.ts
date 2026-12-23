import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setupMcodeMock } from '../mock-mcode';
import {
  countActionAttentionSessions,
  getFilteredVisibleSessionIds,
  getLatestSessionCwd,
  getNonTerminalSessionEntries,
  hasAttentionSessions,
  hasEndedSessions,
  useSessionStore,
} from '../../../../src/renderer/stores/session-store';
import { makeSchedule, makeSession } from '../../test-factories';

const mcode = setupMcodeMock();
const mockClearAttention = mcode.sessions.clearAttention;

describe('session-store', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSessionStore.setState({
      sessions: {},
      externalSessions: [],
      selectedSessionId: null,
      lastFocusedPtySessionId: null,
      hookRuntime: { state: 'initializing', port: null, warning: null },
      exitCodes: {},
    });
  });

  it('addSession adds a new session to the store', () => {
    const s1 = makeSession({ sessionId: 's1', label: 'Session s1' });
    useSessionStore.getState().addSession(s1);
    expect(useSessionStore.getState().sessions['s1']).toEqual(s1);
  });

  it('upsertSession updates an existing session', () => {
    const s1 = makeSession({ sessionId: 's1', label: 'Session s1' });
    useSessionStore.getState().addSession(s1);
    
    const updatedS1 = { ...s1, label: 'Updated Label' };
    useSessionStore.getState().upsertSession(updatedS1);
    
    expect(useSessionStore.getState().sessions['s1'].label).toBe('Updated Label');
  });

  it('upsertSession preserves sessions object identity when payload is unchanged', () => {
    const s1 = makeSession({ sessionId: 's1', label: 'Session s1' });
    useSessionStore.getState().addSession(s1);

    const before = useSessionStore.getState().sessions;
    useSessionStore.getState().upsertSession({ ...s1, terminalConfig: { ...s1.terminalConfig } });

    expect(useSessionStore.getState().sessions).toBe(before);
  });

  it('upsertSession compares the schedule by value: equal copies keep identity, every change lands', () => {
    const s1 = makeSession({ sessionId: 's1', schedule: makeSchedule() });
    useSessionStore.getState().addSession(s1);
    const before = useSessionStore.getState().sessions;
    useSessionStore.getState().upsertSession({ ...s1, schedule: makeSchedule() });
    expect(useSessionStore.getState().sessions).toBe(before);

    for (const schedule of [
      makeSchedule({ at: '2099-02-01T09:00:00.000Z' }), makeSchedule({ prompt: null }),
      makeSchedule({ note: 'Why' }), makeSchedule({ setBy: 'user' }), null,
    ]) {
      useSessionStore.getState().upsertSession({ ...s1, schedule });
      expect(useSessionStore.getState().sessions['s1'].schedule).toEqual(schedule);
    }
  });

  it('upsertSession compares lastActivity by value: equal copies keep identity, changes land', () => {
    const s1 = makeSession({ sessionId: 's1', lastActivity: { verb: 'Run', target: 'ls', state: 'running' } });
    useSessionStore.getState().addSession(s1);

    const before = useSessionStore.getState().sessions;
    useSessionStore.getState().upsertSession({ ...s1, lastActivity: { verb: 'Run', target: 'ls', state: 'running' } });
    expect(useSessionStore.getState().sessions).toBe(before);

    useSessionStore.getState().upsertSession({ ...s1, lastActivity: { verb: 'Run', target: 'ls', state: 'done' } });
    expect(useSessionStore.getState().sessions['s1'].lastActivity!.state).toBe('done');
  });

  it('removeSession removes session and its exit code', () => {
    const s1 = makeSession({ sessionId: 's1', label: 'Session s1' });
    useSessionStore.getState().addSession(s1);
    useSessionStore.getState().setExitCode('s1', 0);
    useSessionStore.setState({ selectedSessionId: 's1' });

    useSessionStore.getState().removeSession('s1');

    expect(useSessionStore.getState().sessions['s1']).toBeUndefined();
    expect(useSessionStore.getState().exitCodes['s1']).toBeUndefined();
    expect(useSessionStore.getState().selectedSessionId).toBeNull();
  });

  it('removeSession clears lastFocusedPtySessionId when it matches', () => {
    useSessionStore.getState().addSession(makeSession({ sessionId: 's1', label: 'Session s1' }));
    useSessionStore.setState({ lastFocusedPtySessionId: 's1' });

    useSessionStore.getState().removeSession('s1');

    expect(useSessionStore.getState().lastFocusedPtySessionId).toBeNull();
  });

  it('removeSession preserves lastFocusedPtySessionId when it points elsewhere', () => {
    useSessionStore.getState().addSession(makeSession({ sessionId: 's1', label: 'Session s1' }));
    useSessionStore.setState({ lastFocusedPtySessionId: 's2' });

    useSessionStore.getState().removeSession('s1');

    expect(useSessionStore.getState().lastFocusedPtySessionId).toBe('s2');
  });

  it('selectSession sets selectedSessionId and clears attention for user source', () => {
    useSessionStore.getState().selectSession('s1', 'user');
    expect(useSessionStore.getState().selectedSessionId).toBe('s1');
    expect(mockClearAttention).toHaveBeenCalledWith('s1');
  });

  it('selectSession does not clear attention for system source', () => {
    useSessionStore.getState().selectSession('s1', 'system');
    expect(useSessionStore.getState().selectedSessionId).toBe('s1');
    expect(mockClearAttention).not.toHaveBeenCalled();
  });

  it('selectSession updates lastFocusedPtySessionId when id is non-null', () => {
    useSessionStore.getState().selectSession('s1', 'user');
    expect(useSessionStore.getState().lastFocusedPtySessionId).toBe('s1');

    useSessionStore.getState().selectSession('s2', 'user');
    expect(useSessionStore.getState().lastFocusedPtySessionId).toBe('s2');
  });

  it('selectSession(null) preserves lastFocusedPtySessionId', () => {
    // A bottom-panel terminal could be the current pty target even if the tile
    // selection gets cleared — don't clobber pty routing on null selects.
    useSessionStore.setState({ lastFocusedPtySessionId: 'panel-sess' });

    useSessionStore.getState().selectSession(null);

    expect(useSessionStore.getState().selectedSessionId).toBeNull();
    expect(useSessionStore.getState().lastFocusedPtySessionId).toBe('panel-sess');
  });

  it('setLastFocusedPtySession sets the field independently of selectedSessionId', () => {
    useSessionStore.setState({ selectedSessionId: 'tile-sess' });

    useSessionStore.getState().setLastFocusedPtySession('panel-sess');

    expect(useSessionStore.getState().lastFocusedPtySessionId).toBe('panel-sess');
    expect(useSessionStore.getState().selectedSessionId).toBe('tile-sess');
  });

  it('setLabel updates session label if it exists', () => {
    const s1 = makeSession({ sessionId: 's1', label: 'Session s1' });
    useSessionStore.getState().addSession(s1);
    
    useSessionStore.getState().setLabel('s1', 'New Name');
    expect(useSessionStore.getState().sessions['s1'].label).toBe('New Name');
  });

  it('setLabel preserves sessions object identity when label is unchanged', () => {
    const s1 = makeSession({ sessionId: 's1', label: 'Session s1' });
    useSessionStore.getState().addSession(s1);

    const before = useSessionStore.getState().sessions;
    useSessionStore.getState().setLabel('s1', 'Session s1');

    expect(useSessionStore.getState().sessions).toBe(before);
  });

  it('setSessions replaces all sessions', () => {
    const s1 = makeSession({ sessionId: 's1', label: 'Session s1' });
    const s2 = makeSession({ sessionId: 's2', label: 'Session s2' });
    useSessionStore.getState().setSessions([s1, s2]);
    
    expect(Object.keys(useSessionStore.getState().sessions)).toHaveLength(2);
    expect(useSessionStore.getState().sessions['s1']).toBeDefined();
    expect(useSessionStore.getState().sessions['s2']).toBeDefined();
  });

  it('setExitCode updates exit code for a session', () => {
    useSessionStore.getState().setExitCode('s1', 1);
    expect(useSessionStore.getState().exitCodes['s1']).toBe(1);
  });

  it('setExitCode preserves exitCodes object identity when value is unchanged', () => {
    useSessionStore.getState().setExitCode('s1', 1);
    const before = useSessionStore.getState().exitCodes;

    useSessionStore.getState().setExitCode('s1', 1);

    expect(useSessionStore.getState().exitCodes).toBe(before);
  });

  it('counts only action attention sessions', () => {
    const sessions = {
      s1: makeSession({ sessionId: 's1', attentionLevel: 'action' }),
      s2: makeSession({ sessionId: 's2', attentionLevel: 'info' }),
      s3: makeSession({ sessionId: 's3', attentionLevel: 'action' }),
    };

    expect(countActionAttentionSessions(sessions)).toBe(2);
  });

  it('detects attention and ended sessions from derived helpers', () => {
    const sessions = {
      s1: makeSession({ sessionId: 's1', attentionLevel: 'none', status: 'active' }),
      s2: makeSession({ sessionId: 's2', attentionLevel: 'info', status: 'ended' }),
    };

    expect(hasAttentionSessions(sessions)).toBe(true);
    expect(hasEndedSessions(sessions)).toBe(true);
  });

  it('does not count an ended session that is still scheduled as deletable', () => {
    const parked = makeSession({ sessionId: 'p', status: 'ended', schedule: makeSchedule() });
    expect(hasEndedSessions({ p: parked })).toBe(false);
  });

  it('does not offer an ended session that still needs the user for bulk deletion', () => {
    const fired = makeSession({ sessionId: 'f', status: 'ended', attentionLevel: 'action' });
    expect(hasEndedSessions({ f: fired })).toBe(false);
  });

  it('returns the cwd of the most recently started session', () => {
    const sessions = {
      older: makeSession({
        sessionId: 'older',
        startedAt: '2026-01-01T00:00:00.000Z',
        cwd: '/tmp/older',
      }),
      newer: makeSession({
        sessionId: 'newer',
        startedAt: '2026-01-02T00:00:00.000Z',
        cwd: '/tmp/newer',
      }),
    };

    expect(getLatestSessionCwd(sessions)).toBe('/tmp/newer');
  });

  it('builds non-terminal activity filter entries', () => {
    const sessions = {
      claude: makeSession({ sessionId: 'claude', label: 'Claude Session', sessionType: 'claude' }),
      terminal: makeSession({ sessionId: 'terminal', label: 'Shell', sessionType: 'terminal' }),
    };

    expect(getNonTerminalSessionEntries(sessions)).toEqual(['claude\u0000Claude Session']);
  });

  it('returns ordered filtered visible session ids', () => {
    const sessions = {
      waiting: makeSession({
        sessionId: 'waiting',
        label: 'Alpha',
        status: 'waiting',
        startedAt: '2026-01-03T00:00:00.000Z',
      }),
      active: makeSession({
        sessionId: 'active',
        label: 'Beta',
        status: 'active',
        startedAt: '2026-01-02T00:00:00.000Z',
      }),
      ended: makeSession({
        sessionId: 'ended',
        label: 'Gamma',
        status: 'ended',
        startedAt: '2026-01-01T00:00:00.000Z',
      }),
    };

    expect(getFilteredVisibleSessionIds(sessions, '')).toEqual(['waiting', 'active', 'ended']);
    expect(getFilteredVisibleSessionIds(sessions, 'bet')).toEqual(['active']);
  });
});
