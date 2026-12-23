// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SessionLaunchNotice from '../../../../src/renderer/components/SessionLaunchNotice';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import type { SessionInfo } from '../../../../src/shared/types';

const session = { sessionId: 's1', status: 'active' } as SessionInfo;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('mcode', { sessions: { launchEvent: vi.fn() } });
  useSessionStore.setState({ sessions: { s1: session } });
});

afterEach(() => {
  cleanup();
  useSessionStore.setState({ sessions: {} });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('offers to open a session whose terminal never became visible', () => {
  const onDismiss = vi.fn();
  render(<SessionLaunchNotice sessionId="s1" onDismiss={onDismiss} />);
  expect(screen.queryByRole('alert')).toBeNull();
  act(() => { vi.advanceTimersByTime(1700); });
  expect(screen.getByRole('alert').textContent).toContain('Terminal isn’t visible');
  expect(onDismiss).not.toHaveBeenCalled();
});

it('goes away when the session is deleted', () => {
  const onDismiss = vi.fn();
  render(<SessionLaunchNotice sessionId="s1" onDismiss={onDismiss} />);
  act(() => { vi.advanceTimersByTime(1700); });
  act(() => useSessionStore.setState({ sessions: {} }));
  expect(onDismiss).toHaveBeenCalled();
});

it('stays when the session never reached the store, so it can be recovered', () => {
  useSessionStore.setState({ sessions: {} });
  const onDismiss = vi.fn();
  render(<SessionLaunchNotice sessionId="s1" onDismiss={onDismiss} />);
  act(() => { vi.advanceTimersByTime(3000); });
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(onDismiss).not.toHaveBeenCalled();
});
