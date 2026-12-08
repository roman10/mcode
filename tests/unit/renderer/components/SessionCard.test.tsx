// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SessionCard from '../../../../src/renderer/components/Sidebar/SessionCard';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { makeSession } from '../../test-factories';

afterEach(() => {
  cleanup();
  useSessionStore.getState().setSessions([]);
});

function renderCard(status: 'active' | 'ended') {
  const session = makeSession({ status, sessionType: 'claude', claudeSessionId: 'resume-me' });
  useSessionStore.getState().setSessions([session]);
  const handlers = { onDoubleClick: vi.fn(), onKill: vi.fn(), onDelete: vi.fn() };
  render(
    <TooltipProvider>
      <SessionCard
        sessionId={session.sessionId} shortTime="" isSelected={false} hasTile={false}
        onSelect={vi.fn()} onRename={vi.fn()} onHandoff={vi.fn()} {...handlers}
      />
    </TooltipProvider>,
  );
  return { session, ...handlers };
}

it('renders icon buttons with aria-labels for open and kill, and fires handlers', () => {
  const { session, onDoubleClick, onKill } = renderCard('active');
  const open = screen.getByRole('button', { name: 'Open tile' });
  const kill = screen.getByRole('button', { name: 'Kill session' });
  expect(open.querySelector('svg')).not.toBeNull();
  expect(kill.querySelector('svg')).not.toBeNull();
  expect(open.textContent).toBe('');
  expect(kill.textContent).toBe('');
  fireEvent.click(open);
  fireEvent.click(kill);
  expect(onDoubleClick).toHaveBeenCalledWith(session.sessionId);
  expect(onKill).toHaveBeenCalledWith(session.sessionId);
});

it('labels the ended-session actions', () => {
  const { session, onDelete } = renderCard('ended');
  expect(screen.getByRole('button', { name: 'View / Resume session' }).querySelector('svg')).not.toBeNull();
  const del = screen.getByRole('button', { name: 'Delete session' });
  expect(del.querySelector('svg')).not.toBeNull();
  fireEvent.click(del);
  expect(onDelete).toHaveBeenCalledWith(session.sessionId);
});

function renderSession(overrides: Parameters<typeof makeSession>[0], shortTime = '') {
  const session = makeSession(overrides);
  useSessionStore.getState().setSessions([session]);
  render(
    <TooltipProvider>
      <SessionCard
        sessionId={session.sessionId} shortTime={shortTime} isSelected={false} hasTile={false}
        onSelect={vi.fn()} onRename={vi.fn()} onHandoff={vi.fn()}
        onDoubleClick={vi.fn()} onKill={vi.fn()} onDelete={vi.fn()}
      />
    </TooltipProvider>,
  );
  return session;
}

it('shows the attention reason as visible text for sessions that need you', () => {
  const reason = 'Permission: Bash — rm -rf node_modules && npm install';
  renderSession({ status: 'waiting', attentionLevel: 'action', attentionReason: reason });
  const text = screen.getByText(reason);
  expect(text.getAttribute('title')).toBe(reason);
  expect(text.className).toContain('text-status-attention');
  expect(text.className).toContain('truncate');
});

it('does not show a stale reason once attention is cleared', () => {
  renderSession({ attentionLevel: 'none', attentionReason: 'old ask' });
  expect(screen.queryByText('old ask')).toBeNull();
});

it('shows the project name instead of the full cwd, keeping the path on hover', () => {
  renderSession({ cwd: '/Users/me/code/storefront/web', projectPath: '/Users/me/code/storefront' });
  const location = screen.getByText('storefront');
  expect(location.getAttribute('title')).toBe('/Users/me/code/storefront/web');
  expect(screen.queryByText('/Users/me/code/storefront/web')).toBeNull();
});

it('shows the compact time with the absolute start time on hover', () => {
  const startedAt = new Date(2026, 11, 8, 9, 5).toISOString();
  renderSession({ startedAt }, '2d');
  const time = screen.getByText('2d');
  expect(time.tagName).toBe('TIME');
  expect(time.getAttribute('title')).toBe(`Started ${new Date(startedAt).toLocaleString()}`);
});

it('shows the activity line, truncating instead of squeezing the project name', () => {
  const target = 'mcode-devtools · terminal_wait_for_content_extremely_long';
  renderSession({
    cwd: '/work/storefront',
    lastTool: 'mcp__mcode-devtools__terminal_wait_for_content_extremely_long',
    lastActivity: { verb: '', target, state: 'running' },
  });
  expect(screen.getByText('storefront').className).toContain('shrink-0');
  const activity = screen.getByTestId('session-activity');
  expect(screen.getByText('storefront').parentElement!.contains(activity)).toBe(true);
  expect(activity.getAttribute('title')).toBe(target);
  const chip = screen.getByText(target);
  expect(chip.className).toContain('truncate');
  expect(chip.className).not.toContain('shrink-0');
});

it('hides the activity line once the session ended', () => {
  renderSession({ status: 'ended', lastTool: 'Bash', lastActivity: { verb: 'Run', target: 'ls', state: 'done' } });
  expect(screen.queryByTestId('session-activity')).toBeNull();
});

it('draws the status as a glyph with an accessible name', () => {
  renderSession({ status: 'idle' });
  expect(screen.getByRole('img', { name: 'Ready' }).querySelector('svg')).not.toBeNull();
});
