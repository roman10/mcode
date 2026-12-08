// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import KanbanCard from '../../../../src/renderer/components/Kanban/KanbanCard';
import KanbanLayout from '../../../../src/renderer/components/Kanban/KanbanLayout';
import { useAccountsStore } from '../../../../src/renderer/stores/accounts-store';
import { useLayoutStore } from '../../../../src/renderer/stores/layout-store';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { useSettingsStore } from '../../../../src/renderer/stores/settings-store';
import { defaultAppSettings, type AppSettings } from '../../../../src/shared/app-settings';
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
    kanbanExpandedSessionId: null, kanbanProject: null, selectedTileId: null,
    kanbanCompletedCollapsed: true,
  });
  useSettingsStore.setState({ settings: defaultAppSettings() });
  vi.unstubAllGlobals();
});

function setSwitcher(switcher: AppSettings['kanbanProjectSwitcher']): void {
  useSettingsStore.setState((s) => ({ settings: { ...s.settings, kanbanProjectSwitcher: switcher } }));
}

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
  // Title row: label + time. Meta row: location, then account.
  const title = screen.getByTitle(label);
  expect(title.contains(badge)).toBe(false);
  expect(title.parentElement!.contains(screen.getByText('5m'))).toBe(true);
  expect(screen.getByText('test').nextElementSibling).toBe(badge);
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
  vi.stubGlobal('mcode', { sessions: { deleteBatch, deleteAllEnded }, preferences: { set: vi.fn().mockResolvedValue(undefined) } });
  vi.stubGlobal('confirm', vi.fn().mockReturnValue(true));
  useSessionStore.getState().setSessions([
    makeSession({ sessionId: 'ended-here', label: 'Ended here', projectPath: '/work/mcode', status: 'ended' }),
    makeSession({ sessionId: 'active-here', label: 'Active here', projectPath: '/work/mcode', status: 'active' }),
    makeSession({ sessionId: 'ended-elsewhere', label: 'Ended elsewhere', projectPath: '/work/geo', status: 'ended' }),
    makeSession({ sessionId: 'waiting-elsewhere', label: 'Waiting elsewhere', projectPath: '/work/geo', status: 'waiting' }),
  ]);
  render(<TooltipProvider><KanbanLayout /></TooltipProvider>);

  const project = screen.getByRole('combobox', { name: 'Project' });
  expect(screen.queryByText('Ended elsewhere')).toBeNull(); // Completed starts collapsed
  fireEvent.click(screen.getByRole('button', { name: 'Expand Completed, 2 sessions' }));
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
  // Terminals are hidden by default, so All Sessions deletes only the ended
  // sessions the board shows (deleteAllEnded would also take hidden terminals).
  expect(deleteBatch).toHaveBeenLastCalledWith(expect.arrayContaining(['ended-here', 'ended-elsewhere']), undefined);
  expect(deleteBatch.mock.lastCall?.[0]).toHaveLength(2);
  expect(deleteAllEnded).not.toHaveBeenCalled();
});

it('switches project tabs by click and keyboard while preserving the project across switcher styles', () => {
  useSessionStore.getState().setSessions([
    makeSession({ sessionId: 'geo', label: 'Geo session', projectPath: '/work/geo' }),
    makeSession({ sessionId: 'mcode', label: 'mcode session', projectPath: '/work/mcode', status: 'waiting' }),
    makeSession({ sessionId: 'unassigned', label: 'Unassigned session', projectPath: '' }),
  ]);
  setSwitcher('tabs');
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
  act(() => setSwitcher('dropdown'));
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Project' });
  expect(select.value).toBe('/work/geo');
  fireEvent.keyDown(document.body, { key: 'Tab', ctrlKey: true });
  expect(select.value).toBe('/work/geo');
});

it('leaves project shortcuts alone while an assignment dialog is open', () => {
  useSessionStore.getState().setSessions([makeSession({ label: 'Geo session', projectPath: '/work/geo' })]);
  setSwitcher('tabs');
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
  useLayoutStore.setState({ kanbanProject: '/work/geo' });
  setSwitcher(switcher);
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

function renderSession(overrides: Parameters<typeof makeSession>[0], props: { isSelected?: boolean; shortTime?: string } = {}) {
  const session = makeSession(overrides);
  useSessionStore.getState().setSessions([session]);
  const handlers = { onSelect: vi.fn(), onExpand: vi.fn(), onKill: vi.fn(), onDelete: vi.fn(), onChangeProject: vi.fn() };
  const view = render(
    <TooltipProvider>
      <KanbanCard sessionId={session.sessionId} shortTime={props.shortTime ?? '5m'} isSelected={props.isSelected ?? false}
        {...handlers} />
    </TooltipProvider>,
  );
  return { session, handlers, card: view.container.querySelector<HTMLElement>('[data-kanban-session]')! };
}

it('reveals icon actions in an overlay that never changes the card height', () => {
  const { card } = renderSession({ label: 'Overlay' });
  const kill = screen.getByRole('button', { name: 'Kill Overlay' });
  const actions = kill.closest('[data-kanban-actions]') as HTMLElement;
  expect(actions).not.toBeNull();
  expect(actions.className).toContain('absolute');
  expect(actions.className).toContain('opacity-0');
  expect(actions.className).toContain('pointer-events-none');
  expect(actions.className).toContain('group-hover:opacity-100');
  expect(actions.className).toContain('focus-within:opacity-100');
  expect(actions.className).toContain('focus-within:pointer-events-auto');
  expect(card.innerHTML).not.toContain('grid-rows');
});

it('renders Open, Kill and Project… as labelled icon buttons', () => {
  const { session, handlers } = renderSession({ label: 'Icons', status: 'active' });
  for (const name of ['Open Icons', 'Kill Icons', 'Change project for Icons']) {
    const button = screen.getByRole('button', { name });
    expect(button.tagName).toBe('BUTTON');
    expect(button.querySelector('svg')).not.toBeNull();
    expect(button.textContent).toBe('');
  }
  fireEvent.click(screen.getByRole('button', { name: 'Open Icons' }));
  fireEvent.click(screen.getByRole('button', { name: 'Kill Icons' }));
  fireEvent.click(screen.getByRole('button', { name: 'Change project for Icons' }));
  expect(handlers.onExpand).toHaveBeenCalledWith(session.sessionId);
  expect(handlers.onKill).toHaveBeenCalledWith(session.sessionId);
  expect(handlers.onChangeProject).toHaveBeenCalledWith(session.sessionId, expect.any(HTMLButtonElement));
  expect(handlers.onSelect).not.toHaveBeenCalled();
});

it('offers Delete and View / Resume for ended sessions', () => {
  const { session, handlers } = renderSession({ label: 'Done', status: 'ended' });
  expect(screen.queryByRole('button', { name: 'Kill Done' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Delete Done' }));
  expect(handlers.onDelete).toHaveBeenCalledWith(session.sessionId);
  expect(screen.getByRole('button', { name: 'View / Resume Done' }).querySelector('svg')).not.toBeNull();
});

it('shows the project name instead of the absolute cwd, with the full path on hover', () => {
  renderSession({ cwd: '/Users/me/code/storefront/packages/web', projectPath: '/Users/me/code/storefront' });
  const location = screen.getByText('storefront');
  expect(location.getAttribute('title')).toBe('/Users/me/code/storefront/packages/web');
  expect(screen.queryByText('/Users/me/code/storefront/packages/web')).toBeNull();
});

it('shows the activity line in the meta row, truncating so it cannot squeeze out the project name', () => {
  const target = 'pnpm --filter @storefront/partner-api test -- --run sync.test.ts';
  renderSession({
    cwd: '/work/storefront',
    lastTool: 'Bash',
    lastActivity: { verb: 'Run', target, state: 'running' },
  });
  const location = screen.getByText('storefront');
  const activity = screen.getByTestId('session-activity');
  expect(location.parentElement!.contains(activity)).toBe(true);
  expect(location.className).toContain('shrink-0');
  expect(location.className).toMatch(/max-w-/);
  expect(location.className).toContain('truncate');
  expect(activity.className).toContain('min-w-0');
  expect(activity.getAttribute('title')).toBe(`Run ${target}`);
  const chip = screen.getByText(target);
  expect(chip.className).toContain('truncate');
  expect(chip.className).not.toContain('shrink-0');
  // The bare tool name is no longer shown once there is an activity.
  expect(screen.queryByText('Bash')).toBeNull();
});

it('falls back to the bare last tool when no activity was recorded', () => {
  renderSession({ lastTool: 'Bash' });
  expect(screen.getByTestId('session-activity').textContent).toBe('Bash');
});

it('hides the activity line for ended sessions', () => {
  renderSession({ status: 'ended', lastTool: 'Bash', lastActivity: { verb: 'Run', target: 'ls', state: 'done' } });
  expect(screen.queryByTestId('session-activity')).toBeNull();
});

it('keeps the auto chip in the meta row', () => {
  renderSession({ autoClose: true, cwd: '/work/storefront' });
  expect(screen.getByText('storefront').parentElement!.contains(screen.getByText('auto'))).toBe(true);
});

it('shows the attention reason as visible attention-coloured text', () => {
  const reason = 'Permission: Bash — stripe listen --forward-to localhost:3000/api/hooks';
  renderSession({ status: 'waiting', attentionLevel: 'action', attentionReason: reason });
  const text = screen.getByText(reason);
  expect(text.getAttribute('title')).toBe(reason);
  expect(text.className).toContain('text-status-attention');
  expect(text.className).toMatch(/truncate|line-clamp/);
});

it('omits the reason line when attention is cleared', () => {
  renderSession({ attentionLevel: 'none', attentionReason: 'stale reason' });
  expect(screen.queryByText('stale reason')).toBeNull();
});

it('shows the compact time with the absolute start time on hover', () => {
  const startedAt = new Date(2026, 11, 8, 14, 12).toISOString();
  renderSession({ startedAt }, { shortTime: '3h' });
  const time = screen.getByText('3h');
  expect(time.tagName).toBe('TIME');
  expect(time.getAttribute('datetime')).toBe(startedAt);
  expect(time.getAttribute('title')).toBe(`Started ${new Date(startedAt).toLocaleString()}`);
});

it('uses a medium-weight title', () => {
  renderSession({ label: 'Weighty' });
  expect(screen.getByTitle('Weighty').className).toContain('font-medium');
});

it('marks the selected card with an accent focus ring', () => {
  const { card } = renderSession({}, { isSelected: true });
  expect(card.className).toContain('ring-accent');
  expect(card.className).toContain('border-accent');
  expect(card.getAttribute('aria-current')).toBe('true');
  cleanup();
  const { card: plain } = renderSession({});
  expect(plain.className).not.toContain('ring-accent');
  expect(plain.hasAttribute('aria-current')).toBe(false);
});

it.each([
  ['action', 'border-status-attention/'],
  ['info', 'border-status-attention/'],
] as const)('tints the %s attention card border', (attentionLevel, cls) => {
  const { card } = renderSession({ attentionLevel });
  expect(card.className).toContain(cls);
});

it('tints the background only for action-level attention', () => {
  const { card } = renderSession({ attentionLevel: 'action' });
  expect(card.className).toContain('var(--color-status-attention)');
  cleanup();
  const { card: info } = renderSession({ attentionLevel: 'info' });
  expect(info.className).not.toContain('var(--color-status-attention)');
});
