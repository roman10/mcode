// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import KanbanCard from '../../../../src/renderer/components/Kanban/KanbanCard';
import KanbanLayout from '../../../../src/renderer/components/Kanban/KanbanLayout';
import { useAccountsStore } from '../../../../src/renderer/stores/accounts-store';
import { useLayoutStore } from '../../../../src/renderer/stores/layout-store';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { makeAccountIdentity, makeAccountProfile, makeSession } from '../../test-factories';

vi.mock('../../../../src/renderer/components/Kanban/KanbanExpandedContent', () => ({
  default: () => null,
}));

const profile = makeAccountProfile({ accountId: 'work', name: 'Work Profile' });
const label = 'A long session title that can be truncated in a narrow Kanban column';

function renderCard(accountId: string | null): void {
  const session = makeSession({ accountId, label, sessionType: 'codex' });
  useSessionStore.getState().setSessions([session]);
  render(
    <TooltipProvider>
      <KanbanCard
        sessionId={session.sessionId}
        shortTime="5m"
        isSelected={false}
        onSelect={vi.fn()}
        onExpand={vi.fn()}
        onKill={vi.fn()}
        onDelete={vi.fn()}
      />
    </TooltipProvider>,
  );
}

afterEach(() => {
  cleanup();
  useAccountsStore.setState({ accounts: [] });
  useSessionStore.getState().setSessions([]);
  useSessionStore.setState({ selectedSessionId: null, lastFocusedPtySessionId: null });
  useLayoutStore.setState({ kanbanExpandedSessionId: null, kanbanProject: null, selectedTileId: null });
  vi.unstubAllGlobals();
});

it('shows account initials outside the title and reveals the provider identity on focus', () => {
  useAccountsStore.setState({ accounts: [{
    ...profile,
    providers: {
      codex: makeAccountIdentity({ accountId: 'work', sessionType: 'codex', identity: 'work@example.com' }),
    },
  }] });
  renderCard(profile.accountId);

  const badge = screen.getByRole('img', { name: 'Account: Work Profile' });
  expect(badge.textContent).toBe('WP');
  expect(screen.getByTitle(label).nextElementSibling).toBe(badge);
  expect(badge.nextElementSibling).toBe(screen.getByText('5m'));
  expect(badge.tabIndex).toBe(0);

  act(() => badge.focus());

  expect(screen.getByRole('tooltip').textContent).toBe('Work Profile (work@example.com)');
});

it.each([null, 'missing', 'default'])('omits the badge for account ID %s', (accountId) => {
  useAccountsStore.setState({ accounts: [{
    ...makeAccountProfile({ accountId: 'default', isDefault: true }),
    providers: {},
  }] });
  renderCard(accountId);

  expect(screen.queryByRole('img', { name: /^Account:/ })).toBeNull();
});

it('keeps complete characters in initials for international profile names', () => {
  const name = '👩🏽‍💻 E\u0301quipe';
  useAccountsStore.setState({ accounts: [{ ...profile, name, providers: {} }] });
  renderCard(profile.accountId);

  expect(screen.getByRole('img', { name: `Account: ${name}` }).textContent).toBe('👩🏽‍💻E\u0301');
});

it('opens the focused badge’s card when another card is selected', () => {
  vi.stubGlobal('mcode', { sessions: { clearAttention: vi.fn().mockResolvedValue(undefined) } });
  useAccountsStore.setState({ accounts: [{ ...profile, providers: {} }] });
  useSessionStore.getState().setSessions([
    makeSession({ sessionId: 'selected' }),
    makeSession({ sessionId: 'focused', accountId: profile.accountId }),
  ]);
  useSessionStore.setState({ selectedSessionId: 'selected' });
  render(<TooltipProvider><KanbanLayout /></TooltipProvider>);

  const badge = screen.getByRole('img', { name: 'Account: Work Profile' });
  act(() => badge.focus());
  fireEvent.keyDown(badge, { key: 'Enter', metaKey: true, ctrlKey: true });

  expect(useLayoutStore.getState().kanbanExpandedSessionId).toBe('focused');
});

it('filters the board and scopes completed deletion to visible ended sessions', () => {
  const deleteBatch = vi.fn().mockResolvedValue([]);
  const deleteAllEnded = vi.fn().mockResolvedValue([]);
  vi.stubGlobal('mcode', { sessions: { deleteBatch, deleteAllEnded } });
  vi.stubGlobal('confirm', vi.fn().mockReturnValue(true));
  useSessionStore.getState().setSessions([
    makeSession({ sessionId: 'ended-here', label: 'Ended here', projectPath: '/work/mcode', status: 'ended' }),
    makeSession({ sessionId: 'active-here', label: 'Active here', projectPath: '/work/mcode', status: 'active' }),
    makeSession({ sessionId: 'ended-elsewhere', label: 'Ended elsewhere', projectPath: '/work/geo', status: 'ended' }),
    makeSession({ sessionId: 'waiting-elsewhere', label: 'Waiting elsewhere', projectPath: '/work/geo', status: 'waiting' }),
  ]);
  render(<TooltipProvider><KanbanLayout /></TooltipProvider>);

  const project = screen.getByRole('combobox', { name: 'Project' });
  expect(screen.getByText('Ended elsewhere')).toBeTruthy();
  fireEvent.change(project, { target: { value: '/work/mcode' } });
  expect(screen.getByText('Active here')).toBeTruthy();
  expect(screen.queryByText('Ended elsewhere')).toBeNull();
  expect(screen.getByRole('button', { name: /1 need attention/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Clear in mcode' }));
  expect(deleteBatch).toHaveBeenCalledWith(['ended-here'], '/work/mcode');
  expect(deleteAllEnded).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: /1 need attention/ }));
  expect(screen.getByText('Waiting elsewhere')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
  expect(deleteAllEnded).toHaveBeenCalledOnce();
});

it('moves a session to another project and skips a selected card hidden by the filter', async () => {
  const session = makeSession({ sessionId: 'moved', label: 'Move me', projectPath: '/work/mcode' });
  const setProject = vi.fn(async (_id: string, projectOverride: string) => {
    useSessionStore.getState().upsertSession({ ...session, projectOverride });
  });
  vi.stubGlobal('mcode', { sessions: { setProject } });
  useSessionStore.getState().setSessions([
    session,
    makeSession({ sessionId: 'destination', label: 'Geo card', projectPath: '/work/geo' }),
  ]);
  useSessionStore.setState({ selectedSessionId: session.sessionId });
  useLayoutStore.setState({ kanbanProject: '/work/geo' });
  const { container } = render(<TooltipProvider><KanbanLayout /></TooltipProvider>);

  fireEvent.keyDown(container.querySelector('[tabindex="-1"].overflow-x-auto')!, {
    key: 'Enter', metaKey: true, ctrlKey: true,
  });
  expect(useLayoutStore.getState().kanbanExpandedSessionId).toBeNull();

  const projectSelect = screen.getByRole('combobox', { name: 'Project' });
  fireEvent.change(projectSelect, { target: { value: '/work/mcode' } });
  const trigger = screen.getByRole('button', { name: 'Change project for Move me' });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(document.activeElement).toBe(trigger));

  fireEvent.click(trigger);
  fireEvent.change(screen.getByRole('combobox', { name: 'Session project' }), { target: { value: '/work/geo' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.getByText('No sessions in this project.')).toBeTruthy());
  await waitFor(() => expect(document.activeElement).toBe(projectSelect));
  expect(setProject).toHaveBeenCalledWith(session.sessionId, '/work/geo');
});
