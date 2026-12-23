// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import KanbanLayout from '../../../../src/renderer/components/Kanban/KanbanLayout';
import { useLayoutStore } from '../../../../src/renderer/stores/layout-store';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { executeAppCommand } from '../../../../src/renderer/utils/app-commands';
import { makeSchedule, makeSession } from '../../test-factories';

vi.mock('../../../../src/renderer/components/Kanban/KanbanExpandedContent', () => ({
  default: () => null,
}));

const set = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  vi.stubGlobal('mcode', { preferences: { set, get: vi.fn().mockResolvedValue(null) },
    sessions: {
      clearAttention: vi.fn().mockResolvedValue(undefined),
      deleteAllEnded: vi.fn().mockResolvedValue([]),
      deleteBatch: vi.fn().mockResolvedValue([]),
    },
  });
  useLayoutStore.setState({ kanbanCompletedCollapsed: true });
});

afterEach(() => {
  cleanup();
  set.mockClear();
  useSessionStore.getState().setSessions([]);
  useSessionStore.setState({ selectedSessionId: null });
  useLayoutStore.setState({
    viewMode: 'tiles', kanbanExpandedSessionId: null, kanbanProject: null,
    kanbanCompletedCollapsed: true, kanbanShowTerminals: false, selectedTileId: null,
  });
  vi.unstubAllGlobals();
});

function renderBoard(sessions = [
  makeSession({ sessionId: 'w', label: 'Working one', status: 'active' }),
  makeSession({ sessionId: 'r', label: 'Ready one', status: 'idle' }),
  makeSession({ sessionId: 'e1', label: 'Ended one', status: 'ended' }),
  makeSession({ sessionId: 'e2', label: 'Ended two', status: 'ended' }),
]): HTMLElement {
  useSessionStore.getState().setSessions(sessions);
  const { container } = render(<TooltipProvider><KanbanLayout /></TooltipProvider>);
  return container;
}

const column = (container: HTMLElement, id: string): HTMLElement =>
  container.querySelector<HTMLElement>(`[data-kanban-column="${id}"]`)!;

describe('Completed rail', () => {
  it('is a collapsed rail button by default that still counts completed sessions', () => {
    renderBoard();
    const rail = screen.getByRole('button', { name: 'Expand Completed, 2 sessions' });
    expect(rail.tagName).toBe('BUTTON');
    expect(rail.getAttribute('aria-expanded')).toBe('false');
    expect(rail.getAttribute('data-kanban-header')).toBe('completed');
    expect(within(rail).getByText('2')).toBeTruthy();
    expect(within(rail).getByText('Completed')).toBeTruthy();
    expect(screen.queryByText('Ended one')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull();
  });

  it('uses the singular for one session', () => {
    renderBoard([makeSession({ sessionId: 'e', status: 'ended' })]);
    expect(screen.getByRole('button', { name: 'Expand Completed, 1 session' })).toBeTruthy();
  });

  it('expands to a normal column with Clear all, persists, and moves focus to the collapse button', async () => {
    const container = renderBoard();
    fireEvent.click(screen.getByRole('button', { name: /^Expand Completed/ }));

    expect(useLayoutStore.getState().kanbanCompletedCollapsed).toBe(false);
    expect(set).toHaveBeenCalledWith('kanbanCompletedCollapsed', 'false');
    expect(screen.getByText('Ended one')).toBeTruthy();
    expect(screen.getByText('Ended two')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear all' })).toBeTruthy();
    const collapse = screen.getByRole('button', { name: 'Collapse Completed' });
    expect(collapse.getAttribute('aria-expanded')).toBe('true');
    expect(column(container, 'completed').querySelector('[data-kanban-header="completed"]')).not.toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(collapse));

    fireEvent.click(collapse);
    expect(useLayoutStore.getState().kanbanCompletedCollapsed).toBe(true);
    expect(set).toHaveBeenCalledWith('kanbanCompletedCollapsed', 'true');
    expect(screen.queryByText('Ended one')).toBeNull();
    const rail = screen.getByRole('button', { name: /^Expand Completed/ });
    await waitFor(() => expect(document.activeElement).toBe(rail));
  });

  it('does not steal focus when the store changes from elsewhere (e.g. devtools)', () => {
    renderBoard();
    const before = document.activeElement;
    act(() => useLayoutStore.getState().setKanbanCompletedCollapsed(false));
    expect(screen.getByText('Ended one')).toBeTruthy();
    expect(document.activeElement).toBe(before);
  });

  it('renders expanded when the stored state is expanded', () => {
    useLayoutStore.setState({ kanbanCompletedCollapsed: false });
    renderBoard();
    expect(screen.getByText('Ended one')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Expand Completed/ })).toBeNull();
  });

  it('keeps Cmd+Enter opening the selected completed session while the rail is collapsed', () => {
    useSessionStore.setState({ selectedSessionId: 'e1' });
    renderBoard();
    const rail = screen.getByRole('button', { name: /^Expand Completed/ });
    act(() => rail.focus());
    fireEvent.keyDown(rail, { key: 'Enter', metaKey: true, ctrlKey: true });
    expect(useLayoutStore.getState().kanbanExpandedSessionId).toBe('e1');
  });
});

describe('column layout', () => {
  it('uses glyph + label + count headers without a coloured top bar', () => {
    const container = renderBoard();
    for (const id of ['needs-attention', 'working', 'ready']) {
      const header = container.querySelector<HTMLElement>(`[data-kanban-header="${id}"]`)!;
      expect(header.className).not.toMatch(/border-t/);
      expect(header.querySelector('svg')).not.toBeNull();
    }
    const working = container.querySelector<HTMLElement>('[data-kanban-header="working"]')!;
    expect(within(working).getByText('Working')).toBeTruthy();
    expect(within(working).getByText('1')).toBeTruthy();
  });

  it('keeps the needs-attention header focusable for the attention jump button', () => {
    const container = renderBoard();
    const header = container.querySelector<HTMLElement>('[data-kanban-header="needs-attention"]')!;
    expect(header.tabIndex).toBe(-1);
  });

  it('compacts the needs-attention column when it is empty', () => {
    const container = renderBoard();
    const attention = column(container, 'needs-attention');
    expect(attention.getAttribute('data-empty')).toBe('true');
    expect(attention.className).toContain('flex-none');
    expect(within(attention).getByText('Nothing needs you')).toBeTruthy();
  });

  it('widens the needs-attention column when it has cards', () => {
    const container = renderBoard([
      makeSession({ sessionId: 'a', label: 'Asks', status: 'waiting', attentionReason: 'Question' }),
      makeSession({ sessionId: 'w', label: 'Works', status: 'active' }),
    ]);
    const attention = column(container, 'needs-attention');
    const working = column(container, 'working');
    expect(attention.getAttribute('data-empty')).toBe('false');
    expect(attention.className).toContain('flex-[1.3]');
    expect(working.className).toContain('flex-1');
  });
});

describe('Scheduled column', () => {
  const columnIds = (container: HTMLElement) =>
    [...container.querySelectorAll<HTMLElement>('[data-kanban-header]')].map((el) => el.dataset.kanbanHeader);

  it('exists only while it holds a session', () => {
    const container = renderBoard();
    expect(columnIds(container)).toEqual(['needs-attention', 'working', 'ready', 'completed']);

    const ready = useSessionStore.getState().sessions.r;
    act(() => useSessionStore.getState().upsertSession({ ...ready, schedule: makeSchedule() }));
    expect(columnIds(container)).toEqual(['needs-attention', 'working', 'ready', 'scheduled', 'completed']);
    expect(within(column(container, 'scheduled')).getByText('Ready one')).toBeTruthy();

    act(() => useSessionStore.getState().upsertSession({ ...ready, schedule: null }));
    expect(columnIds(container)).toEqual(['needs-attention', 'working', 'ready', 'completed']);
  });

  it('follows the project filter', () => {
    const container = renderBoard([
      makeSession({ sessionId: 'here', status: 'idle', projectPath: '/work/a' }),
      makeSession({ sessionId: 'there', status: 'idle', projectPath: '/work/b', schedule: makeSchedule() }),
    ]);
    expect(columnIds(container)).toContain('scheduled');
    act(() => useLayoutStore.getState().setKanbanProject('/work/a'));
    expect(columnIds(container)).not.toContain('scheduled');
  });

  const endedMix = () => [
    makeSession({ sessionId: 'done', label: 'Done', status: 'ended' }),
    makeSession({ sessionId: 'parked', label: 'Parked', status: 'ended', schedule: makeSchedule() }),
  ];

  it('keeps ended scheduled sessions out of Clear all', async () => {
    const confirm = vi.fn().mockReturnValue(true);
    vi.stubGlobal('confirm', confirm);
    useLayoutStore.setState({ kanbanCompletedCollapsed: false });
    renderBoard(endedMix());
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(confirm).toHaveBeenCalledWith('Delete 1 completed session? This cannot be undone.');
    await waitFor(() => expect(window.mcode.sessions.deleteBatch).toHaveBeenCalledWith(['done'], undefined));
  });

  it('says so when Clear all covers every ended session', async () => {
    const confirm = vi.fn().mockReturnValue(true);
    vi.stubGlobal('confirm', confirm);
    useLayoutStore.setState({ kanbanCompletedCollapsed: false, kanbanShowTerminals: true });
    renderBoard(endedMix());
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(confirm).toHaveBeenCalledWith(
      'Delete all ended sessions? Scheduled sessions are kept. This cannot be undone.');
    await waitFor(() => expect(window.mcode.sessions.deleteAllEnded).toHaveBeenCalled());
  });
});

describe('terminal sessions', () => {
  const mixed = () => [
    makeSession({ sessionId: 'c', label: 'Agent', status: 'idle' }),
    makeSession({ sessionId: 't', label: 'Shell', status: 'idle', sessionType: 'terminal' }),
    makeSession({ sessionId: 'te', label: 'Old shell', status: 'ended', sessionType: 'terminal' }),
    makeSession({ sessionId: 'ce', label: 'Old agent', status: 'ended' }),
  ];

  it('are hidden by default and left out of the session count', () => {
    renderBoard(mixed());
    expect(screen.getByText('Agent')).toBeTruthy();
    expect(screen.queryByText('Shell')).toBeNull();
    expect(screen.getByText('2 sessions')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Expand Completed, 1 session' })).toBeTruthy();
  });

  it('shows the empty state when only terminals are open', () => {
    renderBoard([makeSession({ sessionId: 't', label: 'Shell', status: 'idle', sessionType: 'terminal' })]);
    expect(screen.getByText('No sessions open. Click + in the sidebar to create one.')).toBeTruthy();
  });

  it('appear when the setting is on', () => {
    useLayoutStore.setState({ kanbanShowTerminals: true });
    renderBoard(mixed());
    expect(screen.getByText('Shell')).toBeTruthy();
    expect(screen.getByText('4 sessions')).toBeTruthy();
  });

  it('Clear all deletes only the visible ended sessions while terminals are hidden', async () => {
    const confirm = vi.fn().mockReturnValue(true);
    vi.stubGlobal('confirm', confirm);
    useLayoutStore.setState({ kanbanCompletedCollapsed: false });
    renderBoard(mixed());
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(confirm).toHaveBeenCalledWith('Delete 1 completed session? This cannot be undone.');
    await waitFor(() => expect(window.mcode.sessions.deleteBatch).toHaveBeenCalledWith(['ce'], undefined));
    expect(window.mcode.sessions.deleteAllEnded).not.toHaveBeenCalled();
  });

  it('Clear all deletes every ended session when terminals are shown', async () => {
    const confirm = vi.fn().mockReturnValue(true);
    vi.stubGlobal('confirm', confirm);
    useLayoutStore.setState({ kanbanCompletedCollapsed: false, kanbanShowTerminals: true });
    renderBoard(mixed());
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(confirm).toHaveBeenCalledWith('Delete all ended sessions? This cannot be undone.');
    await waitFor(() => expect(window.mcode.sessions.deleteAllEnded).toHaveBeenCalled());
    expect(window.mcode.sessions.deleteBatch).not.toHaveBeenCalled();
  });
});

describe('card selection and attention', () => {
  const attentionSession = (): ReturnType<typeof makeSession> => makeSession({
    sessionId: 'a', label: 'Awaiting one', status: 'idle', attentionLevel: 'action',
    attentionReason: 'Finished — awaiting input',
  });
  const card = (container: HTMLElement, id: string): HTMLElement =>
    container.querySelector<HTMLElement>(`[data-kanban-session="${id}"]`)!;

  it('moves the same Codex card as session updates arrive', () => {
    const session = makeSession({ sessionId: 'codex', sessionType: 'codex', status: 'idle' });
    const container = renderBoard([session]);
    const currentColumn = () => card(container, 'codex').closest<HTMLElement>('[data-kanban-column]')?.dataset.kanbanColumn;
    const update = (changes: Partial<typeof session>) =>
      act(() => useSessionStore.getState().upsertSession({ ...session, ...changes }));

    expect(currentColumn()).toBe('ready');
    update({ status: 'active' });
    expect(currentColumn()).toBe('working');
    update({ status: 'waiting', attentionLevel: 'action' });
    expect(currentColumn()).toBe('needs-attention');
    update({ status: 'active' });
    expect(currentColumn()).toBe('working');
    update({ status: 'idle', attentionLevel: 'action' });
    expect(currentColumn()).toBe('needs-attention');
  });

  it('selecting a needs-attention card keeps its attention (it was not opened)', () => {
    const container = renderBoard([attentionSession()]);
    fireEvent.click(card(container, 'a'));
    expect(useSessionStore.getState().selectedSessionId).toBe('a');
    expect(useLayoutStore.getState().selectedTileId).toBe('session:a');
    expect(window.mcode.sessions.clearAttention).not.toHaveBeenCalled();
    expect(within(column(container, 'needs-attention')).getByText('Awaiting one')).toBeTruthy();
  });

  it('opening a card with a double-click clears its attention and expands it', () => {
    const container = renderBoard([attentionSession()]);
    fireEvent.click(card(container, 'a'));
    fireEvent.doubleClick(card(container, 'a'));
    expect(window.mcode.sessions.clearAttention).toHaveBeenCalledWith('a');
    expect(useLayoutStore.getState().kanbanExpandedSessionId).toBe('a');
  });

  it('opening the selected card with Cmd+Enter clears its attention', () => {
    const container = renderBoard([attentionSession()]);
    fireEvent.click(card(container, 'a'));
    fireEvent.keyDown(card(container, 'a'), { key: 'Enter', metaKey: true, ctrlKey: true });
    expect(window.mcode.sessions.clearAttention).toHaveBeenCalledWith('a');
    expect(useLayoutStore.getState().kanbanExpandedSessionId).toBe('a');
  });
});

describe('keyboard navigation', () => {
  it('scrolls the selected card into view and lets Cmd+Enter open it instead of the DOM-focused card', () => {
    useLayoutStore.setState({ viewMode: 'kanban' });
    const container = renderBoard();
    const scrolled: (string | null)[] = [];
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this.getAttribute('data-kanban-session'));
    });
    // Keyboard focus sits on a button inside the "Ready one" card.
    act(() => screen.getByRole('button', { name: 'Open Ready one' }).focus());

    act(() => executeAppCommand({ command: 'focus-session-index', index: 0 }));
    expect(useSessionStore.getState().selectedSessionId).toBe('w');
    expect(scrolled).toEqual(['w']);
    expect(container.contains(document.activeElement)).toBe(true);

    fireEvent.keyDown(document.activeElement!, { key: 'Enter', metaKey: true, ctrlKey: true });
    expect(useLayoutStore.getState().kanbanExpandedSessionId).toBe('w');
    scrollIntoView.mockRestore();
  });
});
