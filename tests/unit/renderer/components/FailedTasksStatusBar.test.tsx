// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import StatusBar from '../../../../src/renderer/components/BottomPanel/StatusBar';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { useTaskStore } from '../../../../src/renderer/stores/task-store';
import { makeTask } from '../../test-factories';

vi.mock('../../../../src/renderer/utils/format-shortcut', () => ({ formatKeys: (keys: string) => keys }));

vi.mock('../../../../src/renderer/components/shared/Dialog', () => ({
  default: ({ open, title, children }: React.PropsWithChildren<{ open: boolean; title: string }>) =>
    open ? <section role="dialog" aria-label={title}>{children}</section> : null,
}));

afterEach(() => {
  cleanup();
  useTaskStore.setState({ tasks: {} });
  vi.restoreAllMocks();
});

it('exposes a task failure and recovers its prompt without the target session', async () => {
  const pending = makeTask({ id: 1, targetSessionId: 'closed-session', prompt: 'Preserve this prompt' });
  useTaskStore.getState().setTasks([pending]);
  useSessionStore.setState({ sessions: {} });
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

  render(<StatusBar />);
  expect(screen.queryByRole('button', { name: /failed task/ })).toBeNull();

  act(() => useTaskStore.getState().upsertTask({ ...pending, status: 'failed', error: 'Target session ended' }));
  fireEvent.click(screen.getByRole('button', { name: '1 failed task' }));

  expect(screen.getByRole('dialog', { name: 'Failed tasks' })).toBeTruthy();
  expect(screen.getByText('Target session ended')).toBeTruthy();
  expect(screen.getByText('Preserve this prompt')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Copy prompt for task 1' }));
  expect(copy).toHaveBeenCalledExactlyOnceWith('Preserve this prompt');
  expect((await screen.findByRole('status')).textContent).toBe('Prompt copied.');
});
