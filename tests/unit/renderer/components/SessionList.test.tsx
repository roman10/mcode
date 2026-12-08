// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ExternalSessionInfo } from '../../../../src/shared/types';
import SessionList from '../../../../src/renderer/components/Sidebar/SessionList';
import { useLayoutStore } from '../../../../src/renderer/stores/layout-store';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { makeSession } from '../../test-factories';

const importExternal = vi.fn();
const clearAttention = vi.fn(async () => {});
const kill = vi.fn(async () => {});
const persist = useLayoutStore.getState().persist;
const first: ExternalSessionInfo = {
  claudeSessionId: 'first',
  cwd: '/workspace/project-a',
  startedAt: '2026-01-01T00:00:00Z',
  slug: 'first-run',
  customTitle: 'First project history',
};
const second: ExternalSessionInfo = {
  claudeSessionId: 'second',
  cwd: '/workspace/project-b',
  startedAt: '2026-01-02T00:00:00Z',
  slug: 'second-run',
};

beforeEach(() => {
  importExternal.mockReset().mockImplementation(async (claudeSessionId: string, cwd: string, label: string) =>
    makeSession({ sessionId: `local-${claudeSessionId}`, claudeSessionId, cwd, label }),
  );
  clearAttention.mockClear();
  kill.mockClear();
  vi.stubGlobal('mcode', { sessions: { importExternal, clearAttention, kill } });
  useLayoutStore.setState({ mosaicTree: null, persist: vi.fn() });
  useSessionStore.setState({ sessions: {}, externalSessions: [], selectedSessionId: null });
});

afterEach(() => {
  cleanup();
  useLayoutStore.setState({ mosaicTree: null, selectedTileId: null, viewMode: 'tiles', kanbanExpandedSessionId: null, persist });
  useSessionStore.setState({ sessions: {}, externalSessions: [], selectedSessionId: null, lastFocusedPtySessionId: null });
  vi.unstubAllGlobals();
});

function renderSessions() {
  return render(<TooltipProvider><SessionList /></TooltipProvider>);
}

it('shows the project of each history and resumes each in its own directory', async () => {
  useSessionStore.getState().setSessions([makeSession({ cwd: first.cwd })]);
  useSessionStore.getState().setExternalSessions([first, second]);
  renderSessions();
  fireEvent.click(screen.getByRole('button', { name: /External History/ }));

  const secondEntry = screen.getByRole('button', { name: /second-run/ });
  const firstEntry = screen.getByRole('button', { name: /First project history/ });
  expect(within(secondEntry).getByTitle(second.cwd).textContent).toBe(second.cwd);
  expect(within(firstEntry).getByTitle(first.cwd).textContent).toBe(first.cwd);
  fireEvent.click(secondEntry);
  await waitFor(() => expect(screen.queryByRole('button', { name: /second-run/ })).toBeNull());
  fireEvent.click(firstEntry);
  await waitFor(() => expect(screen.queryByRole('button', { name: /^First project history/ })).toBeNull());
  expect(importExternal.mock.calls).toEqual([
    ['second', second.cwd, second.slug],
    ['first', first.cwd, first.customTitle],
  ]);
});

it('resumes history without a local session and keeps a failed history available for retry', async () => {
  importExternal.mockRejectedValueOnce(new Error('Original working directory is unavailable'));
  useSessionStore.getState().setExternalSessions([second]);
  renderSessions();
  fireEvent.click(screen.getByRole('button', { name: /External History/ }));

  const entry = screen.getByRole('button', { name: /second-run/ });
  fireEvent.click(entry);
  expect((await screen.findByRole('alert')).textContent).toBe('Original working directory is unavailable');
  fireEvent.click(entry);
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(importExternal).toHaveBeenNthCalledWith(2, 'second', second.cwd, second.slug);
});

it('leaves Enter to focused native controls and keeps list and row shortcuts', () => {
  const alpha = makeSession({ sessionId: 'alpha', label: 'Alpha' });
  const beta = makeSession({ sessionId: 'beta', label: 'Beta' });
  useSessionStore.getState().setSessions([alpha, beta]);
  useSessionStore.getState().setExternalSessions([first]);
  renderSessions();
  fireEvent.click(screen.getByText('Alpha'));
  const list = document.activeElement!;
  expect(useSessionStore.getState().selectedSessionId).toBe(alpha.sessionId);

  const disclosure = screen.getByRole('button', { name: /External History/ });
  disclosure.focus();
  expect(fireEvent.keyDown(disclosure, { key: 'Enter' })).toBe(true);
  expect(useLayoutStore.getState().mosaicTree).toBeNull();
  fireEvent.click(disclosure);
  const history = screen.getByRole('button', { name: /First project history/ });
  history.focus();
  expect(fireEvent.keyDown(history, { key: 'Enter' })).toBe(true);
  expect(useLayoutStore.getState().mosaicTree).toBeNull();

  expect(fireEvent.keyDown(list, { key: 'Enter' })).toBe(false);
  expect(useLayoutStore.getState().mosaicTree).toBe('session:alpha');

  const betaRow = screen.getByRole('group', { name: 'Beta' });
  betaRow.focus();
  expect(fireEvent.keyDown(betaRow, { key: 'F2' })).toBe(false);
  expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Beta');

  const killButton = screen.getAllByRole('button', { name: 'Kill session' })[0];
  killButton.focus();
  expect(fireEvent.keyDown(killButton, { key: 'Backspace' })).toBe(true);
  expect(kill).not.toHaveBeenCalled();
});

it('opens the focused sidebar session in Kanban on Enter', () => {
  const session = makeSession({ sessionId: 'project-session', label: 'Project session' });
  useSessionStore.getState().setSessions([session]);
  useLayoutStore.setState({ viewMode: 'kanban' });
  renderSessions();

  const row = screen.getByRole('group', { name: 'Project session' });
  row.focus();
  fireEvent.keyDown(row, { key: 'Enter' });
  expect(useLayoutStore.getState().kanbanExpandedSessionId).toBe('project-session');
});

it('keeps pagination available when resuming one entry from a full history page', async () => {
  const page = Array.from({ length: 20 }, (_, index) => ({
    ...second,
    claudeSessionId: `history-${index}`,
    slug: `History entry ${index}`,
  }));
  useSessionStore.getState().setExternalSessions(page);
  renderSessions();
  fireEvent.click(screen.getByRole('button', { name: /External History/ }));

  fireEvent.click(screen.getByRole('button', { name: /History entry 0/ }));
  await waitFor(() => expect(screen.queryByRole('button', { name: /History entry 0/ })).toBeNull());
  expect(screen.getByRole('button', { name: 'External History (19+)' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
});
