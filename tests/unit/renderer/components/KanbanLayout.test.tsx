// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import KanbanLayout from '../../../../src/renderer/components/Kanban/KanbanLayout';
import { useLayoutStore } from '../../../../src/renderer/stores/layout-store';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { makeSession } from '../../test-factories';

vi.mock('../../../../src/renderer/components/Kanban/KanbanExpandedContent', () => ({
  default: () => null,
}));

const set = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  vi.stubGlobal('mcode', { preferences: { set, get: vi.fn().mockResolvedValue(null) },
    sessions: { clearAttention: vi.fn().mockResolvedValue(undefined) },
  });
  useLayoutStore.setState({ kanbanCompletedCollapsed: true });
});

afterEach(() => {
  cleanup();
  set.mockClear();
  useSessionStore.getState().setSessions([]);
  useSessionStore.setState({ selectedSessionId: null });
  useLayoutStore.setState({
    kanbanExpandedSessionId: null, kanbanProject: null, kanbanProjectSwitcher: 'dropdown',
    kanbanCompletedCollapsed: true, selectedTileId: null,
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
