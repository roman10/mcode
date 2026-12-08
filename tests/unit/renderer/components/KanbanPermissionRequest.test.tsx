// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import KanbanCard from '../../../../src/renderer/components/Kanban/KanbanCard';
import { usePermissionStore } from '../../../../src/renderer/stores/permission-store';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { PERMISSION_BUTTON_ARM_MS } from '../../../../src/shared/constants';
import type { PendingPermission, SessionInfo } from '../../../../src/shared/types';
import { makeSession } from '../../test-factories';

function pendingRequest(overrides: Partial<PendingPermission> = {}): PendingPermission {
  return {
    requestId: 'req-1', sessionId: 'test-session-1', toolName: 'Bash', summary: 'Run npm test',
    toolInput: { command: 'npm test -- --grep auth', description: 'Run the auth tests' },
    tooLarge: false, inputBytes: 60, toolUseId: null, cwd: '/tmp/test', createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

let respond: ReturnType<typeof vi.fn>;

beforeEach(() => {
  respond = vi.fn().mockResolvedValue('answered');
  (window as unknown as { mcode: unknown }).mcode = { permissions: { respond } };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  usePermissionStore.setState({ bySession: {}, sending: {}, notices: {} });
  useSessionStore.getState().setSessions([]);
});

function renderCard(requests: PendingPermission[], overrides: Partial<SessionInfo> = {}) {
  const session = makeSession({ status: 'waiting', attentionLevel: 'action', attentionReason: 'Permission needed: Bash', ...overrides });
  useSessionStore.getState().setSessions([session]);
  usePermissionStore.getState().setRequests(requests);
  const handlers = { onSelect: vi.fn(), onExpand: vi.fn(), onKill: vi.fn(), onDelete: vi.fn() };
  render(
    <TooltipProvider>
      <KanbanCard sessionId={session.sessionId} shortTime="5m" isSelected={false} {...handlers} />
    </TooltipProvider>,
  );
  return handlers;
}

describe('Kanban card permission request', () => {
  it('shows the complete Bash command and its description, and offers Allow', () => {
    renderCard([pendingRequest()]);
    const panel = screen.getByTestId('kanban-permission');
    expect(panel.dataset.fullyShown).toBe('true');
    expect(panel.textContent).toContain('Run command');
    expect(panel.textContent).toContain('Run the auth tests');
    const command = screen.getByText('npm test -- --grep auth');
    expect(command.className).toContain('font-mono');
    expect(command.className).toContain('whitespace-pre-wrap');
    expect(command.className).not.toContain('truncate');
    const fields = screen.getByTestId('kanban-permission-fields');
    expect(fields.className).toContain('max-h-40');
    expect(fields.className).toContain('overflow-y-auto');
    expect(screen.getByRole('button', { name: 'Allow Bash' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Deny Bash' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open to review' })).toBeNull();
  });

  it('answering does not select or expand the card', () => {
    vi.useFakeTimers();
    const handlers = renderCard([pendingRequest()]);
    act(() => { vi.advanceTimersByTime(PERMISSION_BUTTON_ARM_MS); });
    const allow = screen.getByRole('button', { name: 'Allow Bash' });
    fireEvent.click(allow);
    fireEvent.doubleClick(allow);
    expect(respond).toHaveBeenCalledWith('test-session-1', 'req-1', 'allow');
    expect(handlers.onSelect).not.toHaveBeenCalled();
    expect(handlers.onExpand).not.toHaveBeenCalled();
  });

  it('a click elsewhere on the card still opens the session', () => {
    const handlers = renderCard([pendingRequest()]);
    fireEvent.click(screen.getByText('Run the auth tests'));
    expect(handlers.onSelect).toHaveBeenCalledWith('test-session-1');
  });

  it('file changes: the path, Deny and Open to review, but no Allow', () => {
    const handlers = renderCard([pendingRequest({
      toolName: 'Edit', toolInput: { file_path: '/tmp/test/src/a.ts', old_string: 'secret-old', new_string: 'secret-new' },
    })]);
    const panel = screen.getByTestId('kanban-permission');
    expect(panel.dataset.fullyShown).toBe('false');
    expect(panel.dataset.limit).toBe('file-change');
    expect(panel.textContent).toContain('/tmp/test/src/a.ts');
    expect(panel.textContent).not.toContain('secret-new');
    expect(screen.queryByRole('button', { name: /Allow/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Deny Edit' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open to review' }));
    expect(handlers.onExpand).toHaveBeenCalledWith('test-session-1');
    expect(handlers.onSelect).not.toHaveBeenCalled();
  });

  it('too large: says so, offers Deny and Open to review, no Allow', () => {
    renderCard([pendingRequest({ toolInput: null, tooLarge: true, inputBytes: 200 * 1024, summary: 'Run cat <<EOF' })]);
    const panel = screen.getByTestId('kanban-permission');
    expect(panel.dataset.limit).toBe('too-large');
    expect(panel.textContent).toContain('Run cat <<EOF');
    expect(panel.textContent).toContain('Too large to review here (200 KB)');
    expect(screen.queryByRole('button', { name: /Allow/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open to review' })).toBeTruthy();
  });

  it('shows the oldest of several requests and counts the rest', () => {
    renderCard([
      pendingRequest({ requestId: 'b', createdAt: '2026-01-01T00:00:09.000Z', toolInput: { command: 'second' } }),
      pendingRequest({ requestId: 'a', toolInput: { command: 'first' } }),
    ]);
    expect(screen.getByTestId('kanban-permission').dataset.requestId).toBe('a');
    expect(screen.getByText('+1 more')).toBeTruthy();
  });

  it('shows nothing without a request and a brief notice after one was answered elsewhere', () => {
    renderCard([]);
    expect(screen.queryByTestId('kanban-permission')).toBeNull();
    act(() => { usePermissionStore.setState({ notices: { 'test-session-1': 'Answered in terminal' } }); });
    expect(screen.getByTestId('kanban-permission-notice').textContent).toBe('Answered in terminal');
  });

  it('ended sessions never show a request', () => {
    renderCard([pendingRequest()], { status: 'ended' });
    expect(screen.queryByTestId('kanban-permission')).toBeNull();
  });
});
