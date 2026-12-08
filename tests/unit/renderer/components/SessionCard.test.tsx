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
