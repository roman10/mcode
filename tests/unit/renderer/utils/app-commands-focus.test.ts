import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createBalancedTreeFromLeaves, getLeaves } from 'react-mosaic-component';
import { setupMcodeMock } from '../mock-mcode';
import { makeSchedule, makeSession } from '../../test-factories';

setupMcodeMock();

// Mock DOM APIs for toggle-terminal-panel tests
vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { cb(); return 0; });
vi.stubGlobal('document', { querySelector: vi.fn().mockReturnValue(null), activeElement: null });
vi.stubGlobal('HTMLElement', class HTMLElement {});

const { useLayoutStore } = await import('../../../../src/renderer/stores/layout-store');
const { useSessionStore } = await import('../../../../src/renderer/stores/session-store');
const { useTerminalPanelStore } = await import('../../../../src/renderer/stores/terminal-panel-store');
const { executeAppCommand } = await import('../../../../src/renderer/utils/app-commands');

/** A flat row: unlike createBalancedTreeFromLeaves, it keeps the given leaf order. */
const row = (children: string[]) => ({ type: 'split' as const, direction: 'row' as const, children });

function resetStores() {
  useLayoutStore.setState({
    mosaicTree: null,
    viewMode: 'tiles',
    maximizedTree: null,
    kanbanExpandedSessionId: null,
    kanbanProject: null,
    kanbanShowTerminals: false,
    kanbanOpenFiles: [],
    selectedTileId: null,
  });
  vi.mocked(window.mcode.sessions.clearAttention).mockClear();
  useSessionStore.setState({
    sessions: {},
    selectedSessionId: null,
  });
}

describe('focus commands — tile visibility filtering', () => {
  beforeEach(resetStores);

  it('focus-next skips sessions without visible tiles', () => {
    useSessionStore.setState({
      sessions: {
        s1: makeSession({ sessionId: 's1', startedAt: '2026-03-20T10:00:00Z' }),
        s2: makeSession({ sessionId: 's2', startedAt: '2026-03-21T10:00:00Z' }),
        s3: makeSession({ sessionId: 's3', startedAt: '2026-03-22T10:00:00Z' }),
      },
      selectedSessionId: 's3',
    });
    // Only s1 and s3 have tiles (s2's tile was closed)
    useLayoutStore.setState({
      viewMode: 'tiles',
      mosaicTree: createBalancedTreeFromLeaves(['session:s3', 'session:s1']),
    });

    executeAppCommand({ command: 'focus-next-session' });

    // s3 → next visible is s1 (s2 skipped)
    expect(useSessionStore.getState().selectedSessionId).toBe('s1');
  });

  it('focus-prev skips sessions without visible tiles', () => {
    useSessionStore.setState({
      sessions: {
        s1: makeSession({ sessionId: 's1', startedAt: '2026-03-20T10:00:00Z' }),
        s2: makeSession({ sessionId: 's2', startedAt: '2026-03-21T10:00:00Z' }),
        s3: makeSession({ sessionId: 's3', startedAt: '2026-03-22T10:00:00Z' }),
      },
      selectedSessionId: 's1',
    });
    useLayoutStore.setState({
      viewMode: 'tiles',
      mosaicTree: createBalancedTreeFromLeaves(['session:s3', 'session:s1']),
    });

    executeAppCommand({ command: 'focus-prev-session' });

    // s1 → prev visible is s3 (s2 skipped, wraps around)
    expect(useSessionStore.getState().selectedSessionId).toBe('s3');
  });

  it('focus-session-index follows tile layout order, counting only open session tiles', () => {
    useSessionStore.setState({
      sessions: {
        // Sidebar order would be: urgent, newest, oldest.
        oldest: makeSession({ sessionId: 'oldest', startedAt: '2026-03-20T10:00:00Z' }),
        closed: makeSession({ sessionId: 'closed', startedAt: '2026-03-21T10:00:00Z' }),
        newest: makeSession({ sessionId: 'newest', startedAt: '2026-03-22T10:00:00Z' }),
        urgent: makeSession({ sessionId: 'urgent', status: 'waiting', attentionLevel: 'action' }),
        done: makeSession({ sessionId: 'done', status: 'ended' }),
      },
    });
    useLayoutStore.setState({
      mosaicTree: row([
        'file:/foo.ts', 'session:oldest', 'session:done', 'session:newest', 'diff:/foo.ts', 'session:urgent',
      ]),
    });
    const press = (index: number) => {
      executeAppCommand({ command: 'focus-session-index', index });
      return useSessionStore.getState().selectedSessionId;
    };

    expect([press(0), press(1), press(2)]).toEqual(['oldest', 'newest', 'urgent']);
    expect(press(3)).toBe('urgent'); // out of range: no-op
  });

  describe('focus-session-index while maximized', () => {
    const tree = row(['session:s1', 'session:s2', 'session:s3']);
    beforeEach(() => {
      setSessions(...['s1', 's2', 's3'].map((sessionId) => makeSession({ sessionId })));
      useLayoutStore.setState({ mosaicTree: tree });
    });

    it('keeps layout numbers and moves the maximized view to a hidden target', () => {
      useLayoutStore.setState({ maximizedTree: 'session:s2' });
      executeAppCommand({ command: 'focus-session-index', index: 2 });
      expect(selectedId()).toBe('s3');
      expect(useLayoutStore.getState().maximizedTree).toBe('session:s3');
      expect(useLayoutStore.getState().mosaicTree).toBe(tree);
    });

    it('keeps a maximized split that already shows the target, even if rearranged', () => {
      const split = row(['session:s3', 'session:s1']);
      useLayoutStore.setState({ maximizedTree: split });
      executeAppCommand({ command: 'focus-session-index', index: 0 });
      expect(selectedId()).toBe('s1');
      expect(useLayoutStore.getState().maximizedTree).toBe(split);
    });
  });

  it('no-ops when no tiles are visible', () => {
    useSessionStore.setState({
      sessions: {
        s1: makeSession({ sessionId: 's1' }),
      },
      selectedSessionId: null,
    });
    useLayoutStore.setState({ viewMode: 'tiles', mosaicTree: null });

    executeAppCommand({ command: 'focus-next-session' });

    expect(useSessionStore.getState().selectedSessionId).toBeNull();
  });

  it('kanban mode cycles through all open sessions (no tile filtering)', () => {
    useSessionStore.setState({
      sessions: {
        s1: makeSession({ sessionId: 's1', startedAt: '2026-03-20T10:00:00Z' }),
        s2: makeSession({ sessionId: 's2', startedAt: '2026-03-21T10:00:00Z' }),
        s3: makeSession({ sessionId: 's3', startedAt: '2026-03-22T10:00:00Z' }),
      },
      selectedSessionId: 's3',
    });
    // No tiles in mosaic (kanban doesn't use mosaic for session display)
    useLayoutStore.setState({ viewMode: 'kanban', mosaicTree: null });

    executeAppCommand({ command: 'focus-next-session' });

    // Should cycle to s2 (next in canonical order: s3→s2→s1)
    expect(useSessionStore.getState().selectedSessionId).toBe('s2');
  });

  it('focus-next includes file viewer tiles', () => {
    useSessionStore.setState({
      sessions: { s1: makeSession({ sessionId: 's1' }) },
      selectedSessionId: 's1',
    });
    useLayoutStore.setState({
      viewMode: 'tiles',
      mosaicTree: createBalancedTreeFromLeaves(['session:s1', 'file:/foo/bar.ts']),
    });

    executeAppCommand({ command: 'focus-next-session' });

    expect(useSessionStore.getState().selectedSessionId).toBeNull();
    expect(useLayoutStore.getState().selectedTileId).toBe('file:/foo/bar.ts');
  });

  it('focus-next from viewer tile cycles to session tile', () => {
    useSessionStore.setState({
      sessions: { s1: makeSession({ sessionId: 's1' }) },
      selectedSessionId: null,
    });
    useLayoutStore.setState({
      viewMode: 'tiles',
      mosaicTree: createBalancedTreeFromLeaves(['session:s1', 'file:/foo/bar.ts']),
      selectedTileId: 'file:/foo/bar.ts',
    });

    executeAppCommand({ command: 'focus-next-session' });

    expect(useSessionStore.getState().selectedSessionId).toBe('s1');
    expect(useLayoutStore.getState().selectedTileId).toBe('session:s1');
  });

  it('focus-prev includes diff viewer tiles', () => {
    useSessionStore.setState({
      sessions: { s1: makeSession({ sessionId: 's1' }) },
      selectedSessionId: 's1',
    });
    useLayoutStore.setState({
      viewMode: 'tiles',
      mosaicTree: createBalancedTreeFromLeaves(['diff:/foo/bar.ts', 'session:s1']),
    });

    executeAppCommand({ command: 'focus-prev-session' });

    expect(useSessionStore.getState().selectedSessionId).toBeNull();
    expect(useLayoutStore.getState().selectedTileId).toBe('diff:/foo/bar.ts');
  });

  it('still skips ended sessions in both modes', () => {
    useSessionStore.setState({
      sessions: {
        s1: makeSession({ sessionId: 's1', status: 'active' }),
        s2: makeSession({ sessionId: 's2', status: 'ended' }),
      },
      selectedSessionId: 's1',
    });
    useLayoutStore.setState({
      viewMode: 'tiles',
      mosaicTree: createBalancedTreeFromLeaves(['session:s1', 'session:s2']),
    });

    executeAppCommand({ command: 'focus-next-session' });

    // s2 is ended, so wraps back to s1
    expect(useSessionStore.getState().selectedSessionId).toBe('s1');
  });
});

const selectedId = () => useSessionStore.getState().selectedSessionId;
const expandedId = () => useLayoutStore.getState().kanbanExpandedSessionId;
const setSessions = (...sessions: ReturnType<typeof makeSession>[]) =>
  useSessionStore.getState().setSessions(sessions);

describe('focus commands — kanban board order', () => {
  beforeEach(() => {
    resetStores();
    useLayoutStore.setState({ viewMode: 'kanban' });
    // Sidebar order (status, lastEventAt) would be: ask, info, busy-old, busy-new, ready.
    setSessions(
      makeSession({ sessionId: 'ready', status: 'idle', startedAt: '2026-03-25T10:00:00Z' }),
      makeSession({ sessionId: 'busy-old', status: 'active', startedAt: '2026-03-20T10:00:00Z', lastEventAt: '2026-03-26T10:00:00Z' }),
      makeSession({ sessionId: 'busy-new', status: 'active', startedAt: '2026-03-21T10:00:00Z' }),
      makeSession({ sessionId: 'info', status: 'idle', attentionLevel: 'info', startedAt: '2026-03-19T10:00:00Z' }),
      makeSession({ sessionId: 'ask', status: 'idle', attentionLevel: 'action', startedAt: '2026-03-18T10:00:00Z' }),
      makeSession({ sessionId: 'done', status: 'ended' }),
      makeSession({ sessionId: 'shell', status: 'active', sessionType: 'terminal', startedAt: '2026-03-01T10:00:00Z' }),
    );
  });

  const cycle = (command: 'focus-next-session' | 'focus-prev-session', steps: number) =>
    Array.from({ length: steps }, () => {
      executeAppCommand({ command });
      return selectedId();
    });

  it('cycles columns left to right and cards top to bottom, skipping ended sessions', () => {
    expect(cycle('focus-next-session', 6)).toEqual(['ask', 'busy-new', 'busy-old', 'info', 'ready', 'ask']);
    expect(cycle('focus-prev-session', 2)).toEqual(['ready', 'info']);
  });

  it('focus-session-index uses the same order', () => {
    executeAppCommand({ command: 'focus-session-index', index: 2 });
    expect(selectedId()).toBe('busy-old');
    executeAppCommand({ command: 'focus-session-index', index: 5 });
    expect(selectedId()).toBe('busy-old'); // out of range: no-op
  });

  it('includes terminals only when the board shows them', () => {
    useLayoutStore.setState({ kanbanShowTerminals: true });
    expect(cycle('focus-next-session', 4)).toEqual(['ask', 'busy-new', 'busy-old', 'shell']);
  });

  it('stays inside the active project', () => {
    setSessions(
      makeSession({ sessionId: 'a1', projectPath: '/a', startedAt: '2026-03-22T10:00:00Z' }),
      makeSession({ sessionId: 'b1', projectPath: '/b', startedAt: '2026-03-21T10:00:00Z' }),
      makeSession({ sessionId: 'a2', projectPath: '/b', projectOverride: '/a', startedAt: '2026-03-20T10:00:00Z' }),
    );
    useLayoutStore.setState({ kanbanProject: '/a' });
    expect(cycle('focus-next-session', 3)).toEqual(['a1', 'a2', 'a1']);
  });

  it('on the board only selects: attention kept, nothing expanded, no mosaic tile', () => {
    executeAppCommand({ command: 'focus-next-session' });
    executeAppCommand({ command: 'focus-session-index', index: 0 });
    expect(selectedId()).toBe('ask');
    expect(window.mcode.sessions.clearAttention).not.toHaveBeenCalled();
    expect(expandedId()).toBeNull();
    expect(useLayoutStore.getState().mosaicTree).toBeNull();
  });

  it('with a session expanded switches the expanded view and clears attention, without a tile', () => {
    useSessionStore.setState({ selectedSessionId: 'ready' });
    useLayoutStore.setState({ kanbanExpandedSessionId: 'ready' });
    executeAppCommand({ command: 'focus-next-session' });
    expect(expandedId()).toBe('ask');
    expect(selectedId()).toBe('ask');
    expect(window.mcode.sessions.clearAttention).toHaveBeenCalledWith('ask');

    executeAppCommand({ command: 'focus-session-index', index: 1 });
    expect(expandedId()).toBe('busy-new');
    expect(useLayoutStore.getState().mosaicTree).toBeNull();
  });

  it('steps from the expanded session when the selection points elsewhere', () => {
    useSessionStore.setState({ selectedSessionId: 'ask' });
    useLayoutStore.setState({ kanbanExpandedSessionId: 'busy-old' });
    executeAppCommand({ command: 'focus-next-session' });
    expect(expandedId()).toBe('info');
  });

  it('opens the session beside open files, since they hide the board', () => {
    useLayoutStore.setState({ kanbanOpenFiles: ['/foo.ts'] });
    executeAppCommand({ command: 'focus-next-session' });
    expect(expandedId()).toBe('ask');
    expect(useLayoutStore.getState().kanbanOpenFiles).toEqual(['/foo.ts']);
  });
});

describe('focus-next-attention-session', () => {
  beforeEach(resetStores);

  // The main process answers clearAttention with a session update.
  const visit = () => {
    executeAppCommand({ command: 'focus-next-attention-session' });
    const id = selectedId();
    const session = id ? useSessionStore.getState().sessions[id] : undefined;
    if (session) {
      useSessionStore.getState().upsertSession({ ...session, attentionLevel: 'none', attentionReason: null });
    }
    return id;
  };
  const A = makeSession({ sessionId: 'A', status: 'waiting', startedAt: '2026-03-23T10:00:00Z' });
  const B = makeSession({ sessionId: 'B', status: 'idle', attentionLevel: 'action', startedAt: '2026-03-22T10:00:00Z' });
  const C = makeSession({ sessionId: 'C', status: 'ended', attentionLevel: 'action', startedAt: '2026-03-21T10:00:00Z' });

  it.each(['tiles', 'kanban'] as const)('visits every candidate, then wraps to those still waiting (%s)', (viewMode) => {
    useLayoutStore.setState({ viewMode });
    setSessions(C, B, A);
    expect([visit(), visit(), visit(), visit(), visit()]).toEqual(['A', 'B', 'C', 'A', 'A']);
  });

  it('starts after a current session that is not a candidate', () => {
    setSessions(A, B, C, makeSession({ sessionId: 'mid', startedAt: '2026-03-22T05:00:00Z' }));
    useSessionStore.setState({ selectedSessionId: 'mid' });
    expect(visit()).toBe('C');
  });

  it('breaks startedAt ties by session id', () => {
    const at = { status: 'waiting' as const, startedAt: '2026-03-22T10:00:00Z' };
    setSessions(makeSession({ sessionId: 'y', ...at }), makeSession({ sessionId: 'x', ...at }));
    expect([visit(), visit(), visit()]).toEqual(['x', 'y', 'x']);
  });

  it('ignores info attention and plain terminals, and does nothing without candidates', () => {
    setSessions(
      makeSession({ sessionId: 'i', attentionLevel: 'info' }),
      makeSession({ sessionId: 't', sessionType: 'terminal', attentionLevel: 'action' }),
    );
    useSessionStore.setState({ selectedSessionId: 'i' });
    executeAppCommand({ command: 'focus-next-attention-session' });
    expect(selectedId()).toBe('i');
    expect(useLayoutStore.getState().mosaicTree).toBeNull();
    expect(window.mcode.sessions.clearAttention).not.toHaveBeenCalled();
  });

  it('kanban: opens the target and resets the project filter only when it hides the target', () => {
    useLayoutStore.setState({ viewMode: 'kanban', kanbanProject: '/a' });
    setSessions({ ...A, projectPath: '/a' }, { ...B, projectPath: '/b' });

    visit();
    expect(expandedId()).toBe('A');
    expect(useLayoutStore.getState().kanbanProject).toBe('/a');

    visit();
    expect(expandedId()).toBe('B');
    expect(useLayoutStore.getState().kanbanProject).toBeNull();
    expect(window.mcode.sessions.clearAttention).toHaveBeenCalledWith('B');
    expect(useLayoutStore.getState().mosaicTree).toBeNull();
  });

  it('tiles: adds a missing tile and leaves an unmaximized layout alone', () => {
    setSessions(B);
    useLayoutStore.setState({ mosaicTree: 'session:other' });
    visit();
    expect(getLeaves(useLayoutStore.getState().mosaicTree)).toEqual(['session:other', 'session:B']);
    expect(useLayoutStore.getState().selectedTileId).toBe('session:B');
    expect(useLayoutStore.getState().maximizedTree).toBeNull();
  });

  it.each([
    ['present', ['session:other', 'session:B']],
    ['absent', ['session:other', 'session:third']],
  ])('tiles: moves the maximized view to a hidden target whose tile is %s', (_name, leaves) => {
    setSessions(B);
    useLayoutStore.setState({
      mosaicTree: createBalancedTreeFromLeaves(leaves),
      maximizedTree: 'session:other',
    });
    visit();
    expect(useLayoutStore.getState().maximizedTree).toBe('session:B');
    expect(getLeaves(useLayoutStore.getState().mosaicTree)).toContain('session:B');
  });

  it('tiles: keeps a maximized split that already shows the target', () => {
    setSessions(B);
    const split = createBalancedTreeFromLeaves(['session:other', 'session:B']);
    useLayoutStore.setState({ mosaicTree: split, maximizedTree: split });
    visit();
    expect(useLayoutStore.getState().maximizedTree).toBe(split);
  });
});

describe('toggle-terminal-panel command', () => {
  let mockPanelEl: { contains: ReturnType<typeof vi.fn> } | null;
  let mockFocusTarget: { focus: ReturnType<typeof vi.fn> };
  let mockWorkspaceTile: { focus: ReturnType<typeof vi.fn> };

  function resetPanel() {
    // Seed one terminal: with none, toggle-terminal-panel creates a terminal
    // instead of toggling visibility (covered in app-commands-terminal-panel.test.ts).
    useTerminalPanelStore.setState({
      panelVisible: false,
      panelHeight: 200,
      tabGroups: { g1: { id: 'g1', terminalIds: ['t1'], activeTerminalId: 't1' } },
      splitTree: { type: 'leaf', tabGroupId: 'g1' },
      activeTabGroupId: 'g1',
      terminals: { t1: { sessionId: 't1', label: 'Terminal', cwd: '/home/user', repo: 'user' } },
    });
    mockPanelEl = null;
    mockFocusTarget = { focus: vi.fn() };
    mockWorkspaceTile = { focus: vi.fn() };
  }

  function setupDom(opts: { panelInDom: boolean; focusedInPanel: boolean }) {
    mockPanelEl = opts.panelInDom
      ? { contains: vi.fn().mockReturnValue(opts.focusedInPanel) }
      : null;
    (document.querySelector as ReturnType<typeof vi.fn>).mockImplementation((sel: string) => {
      if (sel === '[data-terminal-panel]') return mockPanelEl;
      if (sel === '[data-terminal-panel] .xterm-helper-textarea') return mockFocusTarget;
      if (sel === '.mosaic-tile .xterm-helper-textarea') return mockWorkspaceTile;
      return null;
    });
  }

  beforeEach(resetPanel);

  it('hidden → show and focus panel', () => {
    setupDom({ panelInDom: false, focusedInPanel: false });

    executeAppCommand({ command: 'toggle-terminal-panel' });

    expect(useTerminalPanelStore.getState().panelVisible).toBe(true);
    expect(mockFocusTarget.focus).toHaveBeenCalled();
  });

  it('visible + focused → hide and focus workspace', () => {
    useTerminalPanelStore.setState({ panelVisible: true });
    setupDom({ panelInDom: true, focusedInPanel: true });

    executeAppCommand({ command: 'toggle-terminal-panel' });

    expect(useTerminalPanelStore.getState().panelVisible).toBe(false);
    expect(mockWorkspaceTile.focus).toHaveBeenCalled();
  });

  it('visible + not focused → focus panel without hiding', () => {
    useTerminalPanelStore.setState({ panelVisible: true });
    setupDom({ panelInDom: true, focusedInPanel: false });

    executeAppCommand({ command: 'toggle-terminal-panel' });

    expect(useTerminalPanelStore.getState().panelVisible).toBe(true);
    expect(mockFocusTarget.focus).toHaveBeenCalled();
  });

  it('full cycle: hidden → show → hide', () => {
    // Step 1: hidden → show
    setupDom({ panelInDom: false, focusedInPanel: false });
    executeAppCommand({ command: 'toggle-terminal-panel' });
    expect(useTerminalPanelStore.getState().panelVisible).toBe(true);

    // Step 2: visible + focused → hide
    setupDom({ panelInDom: true, focusedInPanel: true });
    executeAppCommand({ command: 'toggle-terminal-panel' });
    expect(useTerminalPanelStore.getState().panelVisible).toBe(false);
  });

  it('click-away scenario: visible, focus outside → focus panel, then toggle again → hide', () => {
    // User opened panel, then clicked a session tile (focus left panel)
    useTerminalPanelStore.setState({ panelVisible: true });
    setupDom({ panelInDom: true, focusedInPanel: false });

    // Toggle 1: should focus panel, not hide
    executeAppCommand({ command: 'toggle-terminal-panel' });
    expect(useTerminalPanelStore.getState().panelVisible).toBe(true);
    expect(mockFocusTarget.focus).toHaveBeenCalled();

    // Toggle 2: now focused in panel → should hide
    setupDom({ panelInDom: true, focusedInPanel: true });
    executeAppCommand({ command: 'toggle-terminal-panel' });
    expect(useTerminalPanelStore.getState().panelVisible).toBe(false);
  });
});

describe('focus commands — Scheduled column', () => {
  beforeEach(resetStores);

  it('visits scheduled sessions after Ready, soonest first, and still skips ended ones', () => {
    const at = (hour: string) => makeSchedule({ at: `2099-01-01T${hour}:00:00Z` });
    useSessionStore.setState({
      sessions: {
        later: makeSession({ sessionId: 'later', status: 'idle', schedule: at('12') }),
        ended: makeSession({ sessionId: 'ended', status: 'ended', schedule: at('08') }),
        sooner: makeSession({ sessionId: 'sooner', status: 'idle', schedule: at('10') }),
        ready: makeSession({ sessionId: 'ready', status: 'idle' }),
      },
      selectedSessionId: 'ready',
    });
    useLayoutStore.setState({ viewMode: 'kanban' });

    executeAppCommand({ command: 'focus-next-session' });
    expect(useSessionStore.getState().selectedSessionId).toBe('sooner');
    executeAppCommand({ command: 'focus-session-index', index: 2 });
    expect(useSessionStore.getState().selectedSessionId).toBe('later');
  });
});
