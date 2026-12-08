// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import KanbanCard from '../../../../src/renderer/components/Kanban/KanbanCard';
import { usePermissionStore } from '../../../../src/renderer/stores/permission-store';
import { useReplyDraftStore } from '../../../../src/renderer/stores/reply-draft-store';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { USER_CHOICE_MENU_REASON } from '../../../../src/shared/constants';
import type { SessionInfo } from '../../../../src/shared/types';
import { makeSession } from '../../test-factories';

beforeEach(() => {
  (window as unknown as { mcode: unknown }).mcode = { tasks: { create: vi.fn().mockResolvedValue(1) } };
});

afterEach(() => {
  cleanup();
  usePermissionStore.setState({ bySession: {}, sending: {}, notices: {} });
  useReplyDraftStore.setState({ drafts: {} });
  useSessionStore.getState().setSessions([]);
});

const finished: Partial<SessionInfo> = {
  status: 'idle', attentionLevel: 'action', attentionReason: 'Finished — awaiting input',
};

function renderCard(overrides: Partial<SessionInfo>) {
  const session = makeSession(overrides);
  useSessionStore.getState().setSessions([session]);
  const handlers = { onSelect: vi.fn(), onExpand: vi.fn(), onKill: vi.fn(), onDelete: vi.fn() };
  render(
    <TooltipProvider>
      <KanbanCard sessionId={session.sessionId} shortTime="5m" isSelected={false} {...handlers} />
    </TooltipProvider>,
  );
  return handlers;
}

describe('Kanban card quick reply', () => {
  it('shows the reply box for a finished session', () => {
    renderCard(finished);
    expect(screen.getByTestId('kanban-quick-reply')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: /reply/i })).toBeTruthy();
  });

  it.each([
    ['working', { status: 'active', attentionLevel: 'none', attentionReason: null }],
    ['ended', { ...finished, status: 'ended' }],
    ['info-level', { ...finished, attentionLevel: 'info' }],
    ['at a plan/question menu', { status: 'waiting', attentionLevel: 'action', attentionReason: USER_CHOICE_MENU_REASON }],
    ['not task-queue capable', { ...finished, sessionType: 'terminal' }],
  ] as const)('does not show it for a %s session', (_name, overrides) => {
    renderCard(overrides as Partial<SessionInfo>);
    expect(screen.queryByTestId('kanban-quick-reply')).toBeNull();
  });

  it('does not show it while a permission request is pending, and shows it again once answered', () => {
    renderCard(finished);
    act(() => usePermissionStore.getState().setRequests([{
      requestId: 'r1', sessionId: 'test-session-1', toolName: 'Bash', summary: 'Run ls',
      toolInput: { command: 'ls' }, tooLarge: false, inputBytes: 10, toolUseId: null, cwd: '/tmp/test',
      createdAt: '2026-01-01T00:00:00.000Z',
    }]));
    expect(screen.queryByTestId('kanban-quick-reply')).toBeNull();
    act(() => usePermissionStore.getState().setRequests([]));
    expect(screen.getByTestId('kanban-quick-reply')).toBeTruthy();
  });

  it('typing, clicking and pressing keys in the box never select or open the card', () => {
    const handlers = renderCard(finished);
    const box = screen.getByRole('textbox', { name: /reply/i });
    fireEvent.click(box);
    fireEvent.doubleClick(box);
    fireEvent.change(box, { target: { value: 'hello' } });
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true });
    expect(handlers.onSelect).not.toHaveBeenCalled();
    expect(handlers.onExpand).not.toHaveBeenCalled();
  });

  it('keeps a half-typed reply when an unrelated session update re-renders the card', () => {
    renderCard(finished);
    fireEvent.change(screen.getByRole('textbox', { name: /reply/i }), { target: { value: 'also update the docs' } });
    act(() => useSessionStore.getState().setSessions([
      makeSession({ ...finished, lastTool: 'Edit', model: 'sonnet', lastEventAt: '2026-01-01T00:00:05.000Z' }),
    ]));
    expect((screen.getByRole('textbox', { name: /reply/i }) as HTMLTextAreaElement).value).toBe('also update the docs');
  });
});
