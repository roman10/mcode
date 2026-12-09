// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import NewSessionDialog from '../../../../src/renderer/components/Sidebar/NewSessionDialog';
import CreateTaskDialog from '../../../../src/renderer/components/shared/CreateTaskDialog';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { makeSession, makeTask } from '../../test-factories';

vi.mock('../../../../src/renderer/components/shared/Dialog', () => ({
  default: ({ open, title, children }: React.PropsWithChildren<{ open: boolean; title: string }>) =>
    open ? <section role="dialog" aria-label={title}>{children}</section> : null,
}));
vi.mock('../../../../src/renderer/components/shared/SlashCommandAutocomplete', () => ({ default: () => null }));
vi.mock('../../../../src/renderer/components/shared/FileAutocomplete', () => ({ default: () => null }));

const target = makeSession({ sessionId: 'task-target', hookMode: 'live', status: 'idle' });

beforeEach(() => {
  useSessionStore.setState({ sessions: { [target.sessionId]: target } });
  vi.stubGlobal('mcode', {
    accounts: { list: vi.fn(async () => []) },
    sessions: { getLastDefaults: vi.fn(async () => null) },
    preferences: { get: vi.fn(async () => null), set: vi.fn(async () => undefined) },
  });
});

afterEach(() => {
  cleanup();
  useSessionStore.setState({ sessions: {} });
  vi.unstubAllGlobals();
});

function change(input: HTMLElement, value: string): void {
  fireEvent.change(input, { target: { value } });
}

it('keeps the session draft on rejection and closes after a successful retry', async () => {
  const onCreate = vi.fn()
    .mockRejectedValueOnce(new Error("Error invoking remote method 'session:create': Error: Choose another folder."))
    .mockResolvedValueOnce(undefined);
  const onOpenChange = vi.fn();
  await act(async () => {
    render(<NewSessionDialog open onCreate={onCreate} onOpenChange={onOpenChange} />);
  });

  const cwd = screen.getByPlaceholderText<HTMLInputElement>('/path/to/project');
  const label = screen.getByPlaceholderText<HTMLInputElement>('My session');
  change(cwd, '/project');
  change(label, 'Draft label');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Run in isolated worktree' }));
  const worktree = screen.getByPlaceholderText<HTMLInputElement>('Auto-generated if empty');
  change(worktree, 'draft-worktree');
  fireEvent.click(screen.getByRole('button', { name: /^Create Session/ }));

  expect((await screen.findByRole('alert')).textContent).toBe('Choose another folder.');
  expect(cwd.value).toBe('/project');
  expect(label.value).toBe('Draft label');
  expect(worktree.value).toBe('draft-worktree');
  expect(onOpenChange).not.toHaveBeenCalled();

  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Create Session/ })));
  expect(onCreate).toHaveBeenNthCalledWith(2, expect.objectContaining({
    cwd: '/project', label: 'Draft label', worktree: 'draft-worktree',
  }));
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
});

it('keeps the new task prompt on rejection and permits retry without duplicate submissions', async () => {
  let fail!: (cause: Error) => void;
  const pending = new Promise((_, reject) => { fail = reject; });
  const onCreate = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(1);
  const onOpenChange = vi.fn();
  render(<CreateTaskDialog open onCreate={onCreate} onOpenChange={onOpenChange}
    defaultTargetSessionId={target.sessionId} defaultCwd="/project" />);

  const prompt = screen.getByPlaceholderText<HTMLTextAreaElement>('What should Claude Code work on?');
  const create = screen.getByRole('button', { name: /^Create Task/ });
  change(prompt, 'Keep this task prompt');
  const form = create.closest('form')!;
  act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  expect(onCreate).toHaveBeenCalledTimes(1);
  await act(async () => fail(new Error('Task service unavailable.')));

  expect(screen.getByRole('alert').textContent).toBe('Task service unavailable.');
  expect(prompt.value).toBe('Keep this task prompt');
  expect(onOpenChange).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Create Task/ })));
  expect(onCreate).toHaveBeenNthCalledWith(2, {
    prompt: 'Keep this task prompt', cwd: '/project', targetSessionId: target.sessionId,
  });
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
});

it('retains edited task text when dispatch wins the race', async () => {
  const editTask = makeTask({ targetSessionId: target.sessionId, prompt: 'Original prompt' });
  const onEdit = vi.fn().mockRejectedValue(new Error('Only pending tasks can be edited.'));
  const onOpenChange = vi.fn();
  render(<CreateTaskDialog open editTask={editTask} onCreate={vi.fn()} onEdit={onEdit} onOpenChange={onOpenChange} />);

  const prompt = screen.getByPlaceholderText<HTMLTextAreaElement>('What should Claude Code work on?');
  change(prompt, 'Keep my changes');
  fireEvent.click(screen.getByRole('button', { name: /^Save/ }));

  expect((await screen.findByRole('alert')).textContent).toBe('Only pending tasks can be edited.');
  expect(onEdit).toHaveBeenCalledExactlyOnceWith(editTask.id, { prompt: 'Keep my changes' });
  expect(prompt.value).toBe('Keep my changes');
  expect(onOpenChange).not.toHaveBeenCalled();
});
