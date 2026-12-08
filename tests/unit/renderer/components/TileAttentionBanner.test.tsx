// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import TileAttentionBanner from '../../../../src/renderer/components/SessionTile/TileAttentionBanner';
import TileTaskPanel from '../../../../src/renderer/components/SessionTile/TileTaskPanel';
import { getTileAttention } from '../../../../src/renderer/components/SessionTile/tile-attention';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { useDialogStore } from '../../../../src/renderer/stores/dialog-store';
import { useTaskStore } from '../../../../src/renderer/stores/task-store';
import type { SessionInfo } from '../../../../src/shared/types';
import { makeSession } from '../../test-factories';

afterEach(() => {
  cleanup();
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
});
