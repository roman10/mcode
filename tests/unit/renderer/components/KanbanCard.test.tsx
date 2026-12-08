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
  useLayoutStore.setState({
    kanbanExpandedSessionId: null, kanbanProject: null, kanbanProjectSwitcher: 'dropdown', selectedTileId: null,
  });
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

it('switches project tabs by click and keyboard while preserving the project across switcher styles', () => {
  useSessionStore.getState().setSessions([
    makeSession({ sessionId: 'geo', label: 'Geo session', projectPath: '/work/geo' }),
    makeSession({ sessionId: 'mcode', label: 'mcode session', projectPath: '/work/mcode', status: 'waiting' }),
    makeSession({ sessionId: 'unassigned', label: 'Unassigned session', projectPath: '' }),
  ]);
  useLayoutStore.setState({ kanbanProjectSwitcher: 'tabs' });
  render(<TooltipProvider><input aria-label="Session filter" /><KanbanLayout /></TooltipProvider>);

  const all = screen.getByRole('tab', { name: 'All Sessions', selected: true });
  const geo = screen.getByRole('tab', { name: 'geo' });
  const unassigned = screen.getByRole('tab', { name: 'Unassigned' });
  fireEvent.click(geo);
  expect(screen.getByRole('tabpanel', { name: 'geo' })).toBeTruthy();
  expect(screen.getByText('Geo session')).toBeTruthy();
  expect(screen.queryByText('mcode session')).toBeNull();
  expect(geo.tabIndex).toBe(0);
  expect(all.tabIndex).toBe(-1);
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Session filter' }), { key: 'Tab', ctrlKey: true });
  expect(screen.getByRole('tab', { name: 'geo', selected: true })).toBe(geo);

  fireEvent.keyDown(geo, { key: 'End' });
  expect(document.activeElement).toBe(unassigned);
  expect(screen.getByRole('tabpanel', { name: 'Unassigned' })).toBeTruthy();
  expect(screen.getByText('Unassigned session')).toBeTruthy();
  fireEvent.keyDown(unassigned, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(all);

  fireEvent.keyDown(document.body, { key: 'Tab', ctrlKey: true, shiftKey: true });
  expect(document.activeElement).toBe(unassigned);
  fireEvent.keyDown(unassigned, { key: 'Tab', ctrlKey: true });
  expect(document.activeElement).toBe(all);

  fireEvent.click(geo);
  fireEvent.click(screen.getByRole('button', { name: /1 need attention/ }));
  expect(screen.getByRole('tab', { name: 'All Sessions', selected: true })).toBe(all);
  expect(screen.getByText('mcode session')).toBeTruthy();

  fireEvent.click(geo);
  act(() => useLayoutStore.setState({ kanbanProjectSwitcher: 'dropdown' }));
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Project' });
  expect(select.value).toBe('/work/geo');
  fireEvent.keyDown(document.body, { key: 'Tab', ctrlKey: true });
  expect(select.value).toBe('/work/geo');
});

it('leaves project shortcuts alone while an assignment dialog is open', () => {
  useSessionStore.getState().setSessions([makeSession({ label: 'Geo session', projectPath: '/work/geo' })]);
  useLayoutStore.setState({ kanbanProjectSwitcher: 'tabs' });
  render(<TooltipProvider><KanbanLayout /></TooltipProvider>);

  fireEvent.click(screen.getByRole('button', { name: 'Change project for Geo session' }));
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Tab', ctrlKey: true });
  expect(useLayoutStore.getState().kanbanProject).toBeNull();
});

it.each(['dropdown', 'tabs'] as const)('moves a session and restores focus with the %s switcher', async (switcher) => {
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
  useLayoutStore.setState({ kanbanProject: '/work/geo', kanbanProjectSwitcher: switcher });
  const { container } = render(<TooltipProvider><KanbanLayout /></TooltipProvider>);

  fireEvent.keyDown(container.querySelector('[tabindex="-1"].overflow-x-auto')!, {
    key: 'Enter', metaKey: true, ctrlKey: true,
  });
  expect(useLayoutStore.getState().kanbanExpandedSessionId).toBeNull();

  const projectControl = switcher === 'tabs'
    ? screen.getByRole('tab', { name: 'mcode' })
    : screen.getByRole('combobox', { name: 'Project' });
  if (switcher === 'tabs') fireEvent.click(projectControl);
  else fireEvent.change(projectControl, { target: { value: '/work/mcode' } });
  const trigger = screen.getByRole('button', { name: 'Change project for Move me' });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(document.activeElement).toBe(trigger));

  fireEvent.click(trigger);
  fireEvent.change(screen.getByRole('combobox', { name: 'Session project' }), { target: { value: '/work/geo' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.getByText('No sessions in this project.')).toBeTruthy());
  await waitFor(() => expect(document.activeElement).toBe(projectControl));
  expect(setProject).toHaveBeenCalledWith(session.sessionId, '/work/geo');
});

it('collapses the hover action row to zero height with padding inside the clipped wrapper', () => {
  renderCard(null);
  const kill = screen.getByText('Kill');
  const inner = kill.closest('div')!;
  const clip = inner.parentElement!;
  const grid = clip.parentElement!;
  expect(grid.className).toContain('grid-rows-[0fr]');
  expect(grid.className).toContain('group-hover:grid-rows-[1fr]');
  expect(grid.className).toContain('focus-within:grid-rows-[1fr]');
  expect(grid.className).not.toMatch(/\bp[bty]?-\d/);
  expect(clip.className).toContain('overflow-hidden');
  expect(clip.className).toContain('min-h-0');
  expect(clip.className).not.toMatch(/\bp[bty]?-\d/);
  expect(inner.className).toContain('pb-2');
});

it.each([
  ['action', 'border-l-status-attention'],
  ['info', 'border-l-status-attention/40'],
] as const)('renders the %s attention border', (attentionLevel, cls) => {
  const session = makeSession({ attentionLevel });
  useSessionStore.getState().setSessions([session]);
  const { container } = render(
    <TooltipProvider>
      <KanbanCard sessionId={session.sessionId} shortTime="" isSelected={false}
        onSelect={vi.fn()} onExpand={vi.fn()} onKill={vi.fn()} onDelete={vi.fn()} />
    </TooltipProvider>,
  );
  expect(container.querySelector('[data-kanban-session]')!.className).toContain(cls);
});
