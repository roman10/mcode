// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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
  useLayoutStore.setState({ kanbanExpandedSessionId: null, selectedTileId: null });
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
