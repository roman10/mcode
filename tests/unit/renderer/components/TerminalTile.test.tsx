// @vitest-environment happy-dom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { usePermissionStore } from '../../../../src/renderer/stores/permission-store';
import type { SessionInfo } from '../../../../src/shared/types';
import { readTileHeaderState } from '../../../../src/renderer/devtools/tile-header-state';
import { makeSession } from '../../test-factories';

// xterm cannot run in happy-dom; the tile frame is what's under test here.
vi.mock('../../../../src/renderer/components/SessionTile/TerminalInstance', () => ({
  default: () => <div data-testid="terminal-instance-stub" />,
}));

const { default: TerminalTile } = await import('../../../../src/renderer/components/SessionTile/TerminalTile');

afterEach(() => {
  cleanup();
  usePermissionStore.setState({ bySession: {}, sending: {}, notices: {} });
  useSessionStore.getState().setSessions([]);
  useSessionStore.setState({ selectedSessionId: null });
});

function renderTile(overrides: Partial<SessionInfo> = {}, focused = false) {
  const session = makeSession({ label: 'Partner API gap analysis', cwd: '/code/storefront', ...overrides });
  useSessionStore.getState().setSessions([session]);
  useSessionStore.setState({ selectedSessionId: focused ? session.sessionId : null });
  render(
    <TooltipProvider>
      <TerminalTile sessionId={session.sessionId} />
    </TooltipProvider>,
  );
  return session;
}

const frame = (): HTMLElement => screen.getByTestId('session-tile');

describe('TerminalTile frame', () => {
  it('marks the focused tile with an inset accent ring that does not take layout space', () => {
    renderTile({}, true);
    const el = frame();
    expect(el.dataset.focused).toBe('true');
    expect(el.className).toContain('after:border-accent');
    expect(el.className).toContain('after:absolute');
    expect(el.className).toContain('after:inset-0');
    expect(el.className).toContain('after:pointer-events-none');
    // No real border on the wrapper: it would change the terminal's size.
    expect(el.className).not.toMatch(/(^|\s)border(-[trbl])?(-\d)?(\s|$)/);
  });

  it('keeps unfocused tiles calm', () => {
    renderTile();
    const el = frame();
    expect(el.dataset.focused).toBe('false');
    expect(el.className).toContain('after:border-transparent');
    expect(el.className).toContain('group/tile');
  });

  it('tints the tile border and shows the banner when the session needs the user', () => {
    renderTile({ status: 'waiting', attentionLevel: 'action', attentionReason: 'Permission: Bash' });
    const el = frame();
    expect(el.dataset.needsYou).toBe('true');
    expect(el.dataset.attention).toBe('action');
    expect(el.className).toContain('after:border-status-attention/60');
    const banner = screen.getByTestId('tile-attention-banner');
    // Directly under the header, above the terminal host.
    expect(banner.previousElementSibling).toBe(screen.getByTestId('tile-header'));
    const terminal = screen.getByTestId('terminal-instance-stub');
    expect(banner.compareDocumentPosition(terminal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps the accent ring on a focused tile that also needs the user', () => {
    renderTile({ attentionLevel: 'action', attentionReason: 'Permission: Bash' }, true);
    expect(frame().className).toContain('after:border-accent');
    expect(screen.getByTestId('tile-attention-banner')).toBeTruthy();
  });

  it('gives info-level attention a subtler border and no banner', () => {
    renderTile({ status: 'idle', attentionLevel: 'info', attentionReason: 'Finished' });
    const el = frame();
    expect(el.dataset.needsYou).toBe('false');
    expect(el.className).toContain('after:border-status-attention/25');
    expect(screen.queryByTestId('tile-attention-banner')).toBeNull();
  });
});

describe('readTileHeaderState (devtools)', () => {
  it('returns rendered:false for a session without a tile', () => {
    expect(readTileHeaderState('nope')).toEqual({ sessionId: 'nope', rendered: false });
  });

  it('reports focus, needs-you, banner, label, project and actions', () => {
    renderTile({ status: 'waiting', attentionLevel: 'action', attentionReason: 'Waiting for your response', autoClose: true }, true);
    expect(readTileHeaderState('test-session-1')).toEqual({
      sessionId: 'test-session-1',
      rendered: true,
      visible: true,
      focused: true,
      needsYou: true,
      attention: 'action',
      status: 'waiting',
      label: 'Partner API gap analysis',
      project: 'storefront',
      activity: null,
      activityState: null,
      bannerText: 'Needs you — Waiting for your response',
      planResponseAction: true,
      permission: null,
      permissionNotice: null,
      autoCloseChip: true,
      directActions: ['Maximize tile', 'More actions', 'Close tile'],
      overflowMenuOpen: false,
      overflowMenuItems: [],
    });
  });

  it('reports the banner\'s Allow / Deny for held permission requests', () => {
    const base = {
      sessionId: 'test-session-1', toolName: 'Bash', summary: 'Run ls', toolInput: { command: 'ls' }, tooLarge: false,
      inputBytes: 16, toolUseId: null, cwd: '/code', createdAt: '2026-01-01T00:00:00.000Z',
    };
    usePermissionStore.getState().setRequests([
      { ...base, requestId: 'r1' },
      { ...base, requestId: 'r2', createdAt: '2026-01-01T00:00:01.000Z' },
    ]);
    renderTile({ status: 'waiting', attentionLevel: 'action', attentionReason: 'Permission needed: Bash' });
    expect(readTileHeaderState('test-session-1')).toMatchObject({
      permission: { requestId: 'r1', pendingCount: 2, allowOffered: true, armed: false, sending: null },
      permissionNotice: null,
    });
  });

  it('reports the activity line text and state', () => {
    renderTile({ lastTool: 'Bash', lastActivity: { verb: 'Run', target: 'pnpm test', state: 'failed' } });
    expect(readTileHeaderState('test-session-1')).toMatchObject({
      activity: 'Run pnpm test · failed',
      activityState: 'failed',
    });
  });

  it('lists overflow menu items while the menu is open', () => {
    renderTile({}, false);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    });
    const state = readTileHeaderState('test-session-1');
    expect(state).toMatchObject({
      focused: false,
      needsYou: false,
      bannerText: null,
      overflowMenuOpen: true,
      overflowMenuItems: ['Add task', 'Enable auto-close', 'Refit terminal', 'Kill session'],
    });
  });
});
