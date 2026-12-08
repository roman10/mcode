// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import TileAttentionBanner from '../../../../src/renderer/components/SessionTile/TileAttentionBanner';
import TileTaskPanel from '../../../../src/renderer/components/SessionTile/TileTaskPanel';
import { getTileAttention } from '../../../../src/renderer/components/SessionTile/tile-attention';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { useDialogStore } from '../../../../src/renderer/stores/dialog-store';
import { useTaskStore } from '../../../../src/renderer/stores/task-store';
import { usePermissionStore } from '../../../../src/renderer/stores/permission-store';
import type { PendingPermission, SessionInfo } from '../../../../src/shared/types';
import { makeSession } from '../../test-factories';

function pendingRequest(overrides: Partial<PendingPermission> = {}): PendingPermission {
  return {
    requestId: 'req-1', sessionId: 'test-session-1', toolName: 'Bash', summary: 'Run npm test',
    toolInput: { command: 'npm test' }, tooLarge: false, inputBytes: 20, toolUseId: null, cwd: '/tmp/test',
    createdAt: '2026-01-01T00:00:00.000Z', ...overrides,
  };
}

afterEach(() => {
  cleanup();
  usePermissionStore.setState({ bySession: {}, sending: {}, notices: {} });
  useSessionStore.getState().setSessions([]);
  useTaskStore.setState({ tasks: {} });
  useDialogStore.setState({ showCreateTaskDialog: false, createTaskDefaults: null });
});

function renderBanner(overrides: Partial<SessionInfo>) {
  const session = makeSession(overrides);
  useSessionStore.getState().setSessions([session]);
  render(<TileAttentionBanner sessionId={session.sessionId} />);
  return session;
}

describe('getTileAttention', () => {
  it('needs you on action attention or waiting status, never once ended', () => {
    expect(getTileAttention({ status: 'active', attentionLevel: 'action', attentionReason: 'x' }).needsYou).toBe(true);
    expect(getTileAttention({ status: 'waiting', attentionLevel: 'none', attentionReason: null }).needsYou).toBe(true);
    expect(getTileAttention({ status: 'ended', attentionLevel: 'action', attentionReason: 'x' }).needsYou).toBe(false);
    expect(getTileAttention({ status: 'idle', attentionLevel: 'info', attentionReason: 'x' })).toMatchObject({
      needsYou: false,
      tone: 'info',
      bannerText: null,
    });
    expect(getTileAttention(undefined)).toMatchObject({ needsYou: false, tone: 'none' });
  });

  it('builds the banner text from the reason, falling back to a generic phrase', () => {
    expect(getTileAttention({ status: 'active', attentionLevel: 'action', attentionReason: 'Permission: Bash' }).bannerText)
      .toBe('Needs you — Permission: Bash');
    expect(getTileAttention({ status: 'waiting', attentionLevel: 'none', attentionReason: '  ' }).bannerText)
      .toBe('Needs you — Waiting for your input');
  });
});

describe('TileAttentionBanner', () => {
  it('renders nothing when the session does not need the user', () => {
    renderBanner({ status: 'active' });
    expect(screen.queryByTestId('tile-attention-banner')).toBeNull();
  });

  it('shows "Needs you — <reason>" with the full text in title and truncation', () => {
    renderBanner({ status: 'active', attentionLevel: 'action', attentionReason: 'Permission: Bash' });
    const banner = screen.getByTestId('tile-attention-banner');
    expect(banner.getAttribute('role')).toBe('status');
    expect(banner.dataset.bannerText).toBe('Needs you — Permission: Bash');
    expect(banner.className).toContain('h-6');
    expect(banner.className).toContain('shrink-0');
    const text = screen.getByTestId('tile-attention-banner-text');
    expect(text.textContent).toBe('Permission: Bash');
    expect(text.getAttribute('title')).toBe('Permission: Bash');
    expect(text.className).toContain('truncate');
    expect(banner.textContent).toContain('Needs you');
  });

  it('falls back to a generic phrase when the reason is empty', () => {
    renderBanner({ status: 'waiting', attentionReason: null });
    expect(screen.getByTestId('tile-attention-banner-text').textContent).toBe('Waiting for your input');
  });

  it('carries the plan-mode Queue response action (unified, no second banner)', () => {
    renderBanner({ status: 'waiting', attentionLevel: 'action', attentionReason: 'Waiting for your response' });
    fireEvent.click(screen.getByRole('button', { name: /Queue response/ }));
    expect(useDialogStore.getState().createTaskDefaults).toMatchObject({
      taskType: 'planResponse',
      targetSessionId: 'test-session-1',
    });
  });

  it('hides Queue response once a plan-mode task is queued', () => {
    useTaskStore.setState({
      tasks: {
        t1: {
          id: 't1', targetSessionId: 'test-session-1', status: 'pending', prompt: 'ok',
          planModeAction: { action: 'auto-accept' }, scheduledAt: null, retryCount: 0, maxRetries: 0,
          sortOrder: 0, priority: 0, createdAt: new Date().toISOString(),
        } as never,
      },
    });
    renderBanner({ status: 'waiting', attentionLevel: 'action', attentionReason: 'Waiting for your response' });
    expect(screen.queryByRole('button', { name: /Queue response/ })).toBeNull();
  });

  it('TileTaskPanel no longer renders its own Needs response banner', () => {
    const session = makeSession({ status: 'waiting', attentionLevel: 'action', attentionReason: 'Waiting for your response' });
    useSessionStore.getState().setSessions([session]);
    render(<TileTaskPanel sessionId={session.sessionId} />);
    expect(screen.queryByText('Needs response')).toBeNull();
    expect(screen.queryByRole('button', { name: /Queue response/ })).toBeNull();
  });

  describe('held permission requests', () => {
    const permissionSession = { status: 'waiting', attentionLevel: 'action', attentionReason: 'Permission needed: Bash' } as const;

    it('offers Allow / Deny in the same single-row banner', () => {
      usePermissionStore.getState().setRequests([pendingRequest()]);
      renderBanner(permissionSession);
      const banner = screen.getByTestId('tile-attention-banner');
      expect(banner.className).toContain('h-6');
      expect(screen.getByRole('button', { name: 'Allow Bash' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Deny Bash' })).toBeTruthy();
      expect(screen.getByTestId('permission-actions').dataset.requestId).toBe('req-1');
      expect(screen.queryByTestId('permission-open')).toBeNull();
    });

    it('offers Allow even for a request too large for a card (the terminal shows it in full)', () => {
      usePermissionStore.getState().setRequests([pendingRequest({ toolName: 'Write', toolInput: null, tooLarge: true })]);
      renderBanner({ ...permissionSession, attentionReason: 'Permission needed: Write' });
      expect(screen.getByRole('button', { name: 'Allow Write' })).toBeTruthy();
    });

    it('acts on the oldest request and counts the rest', () => {
      usePermissionStore.getState().setRequests([
        pendingRequest({ requestId: 'later', createdAt: '2026-01-01T00:00:05.000Z' }),
        pendingRequest({ requestId: 'first' }),
      ]);
      renderBanner(permissionSession);
      expect(screen.getByTestId('permission-actions').dataset.requestId).toBe('first');
      expect(screen.getByTestId('tile-permission-more').textContent).toBe('+1 more');
    });

    it('shows no buttons without a held request, or once the banner is gone', () => {
      renderBanner(permissionSession);
      expect(screen.queryByTestId('permission-actions')).toBeNull();
      cleanup();
      usePermissionStore.getState().setRequests([pendingRequest()]);
      renderBanner({ status: 'active', attentionLevel: 'none', attentionReason: null });
      expect(screen.queryByTestId('permission-actions')).toBeNull();
    });

    it('briefly says the request was answered elsewhere', () => {
      usePermissionStore.setState({ notices: { 'test-session-1': 'Answered in terminal' } });
      renderBanner(permissionSession);
      expect(screen.getByTestId('tile-permission-notice').textContent).toBe('Answered in terminal');
    });

    it('never touches the plan-response flow', () => {
      renderBanner({ status: 'waiting', attentionLevel: 'action', attentionReason: 'Waiting for your response' });
      expect(screen.getByRole('button', { name: /Queue response/ })).toBeTruthy();
      expect(screen.queryByTestId('permission-actions')).toBeNull();
    });
  });
});
