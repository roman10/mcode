// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import KanbanQuickReply from '../../../../src/renderer/components/Kanban/KanbanQuickReply';
import { useReplyDraftStore } from '../../../../src/renderer/stores/reply-draft-store';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { useTaskStore } from '../../../../src/renderer/stores/task-store';
import { makeSession } from '../../test-factories';

let create: ReturnType<typeof vi.fn>;

function finishedSession(overrides = {}) {
  return makeSession({
    status: 'idle', attentionLevel: 'action', attentionReason: 'Finished — awaiting input', cwd: '/repo', ...overrides,
  });
}

beforeEach(() => {
  create = vi.fn().mockResolvedValue(7);
  (window as unknown as { mcode: unknown }).mcode = { tasks: { create } };
  useSessionStore.getState().setSessions([finishedSession()]);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useReplyDraftStore.setState({ drafts: {} });
  useSessionStore.getState().setSessions([]);
  useTaskStore.setState({ tasks: {} });
});

const box = (): HTMLTextAreaElement => screen.getByRole('textbox', { name: /reply/i }) as HTMLTextAreaElement;

function type(text: string): void {
  fireEvent.change(box(), { target: { value: text } });
}

describe('KanbanQuickReply', () => {
  it('has an accessible textarea, send button and testids', () => {
    render(<KanbanQuickReply sessionId="test-session-1" />);
    expect(box().tagName).toBe('TEXTAREA');
    expect(box().placeholder).toBe('Reply…');
    expect(screen.getByRole('button', { name: /send reply/i })).toBeTruthy();
    expect(screen.getByTestId('kanban-quick-reply')).toBeTruthy();
    expect(screen.getByTestId('kanban-quick-reply-input')).toBe(box());
    expect(screen.getByTestId('kanban-quick-reply-send')).toBeTruthy();
  });

  it('cannot send empty or whitespace-only text', () => {
    render(<KanbanQuickReply sessionId="test-session-1" />);
    const send = screen.getByRole('button', { name: /send reply/i }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    type('   \n ');
    expect(send.disabled).toBe(true);
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(create).not.toHaveBeenCalled();
  });

  it('Enter queues a prompt task for the session and clears the box', async () => {
    render(<KanbanQuickReply sessionId="test-session-1" />);
    type('  yes, go ahead ');
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith({ prompt: 'yes, go ahead', cwd: '/repo', targetSessionId: 'test-session-1' });
    await waitFor(() => expect(box().value).toBe(''));
    expect((await screen.findByTestId('kanban-quick-reply-status')).textContent).toBe('Queued');
  });

  it('the send button sends too', async () => {
    render(<KanbanQuickReply sessionId="test-session-1" />);
    type('ok');
    fireEvent.click(screen.getByRole('button', { name: /send reply/i }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  });

  it('Shift+Enter does not send', () => {
    render(<KanbanQuickReply sessionId="test-session-1" />);
    type('line one');
    const notPrevented = fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true });
    expect(create).not.toHaveBeenCalled();
    expect(notPrevented).toBe(true); // the newline is inserted by the browser
  });

  it('Enter during IME composition does not send', () => {
    render(<KanbanQuickReply sessionId="test-session-1" />);
    type('にほん');
    fireEvent.keyDown(box(), { key: 'Enter', isComposing: true });
    fireEvent.keyDown(box(), { key: 'Enter', keyCode: 229 });
    expect(create).not.toHaveBeenCalled();
  });

  it('Escape blurs without sending and keeps the text', () => {
    render(<KanbanQuickReply sessionId="test-session-1" />);
    box().focus();
    type('half');
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(document.activeElement).not.toBe(box());
    expect(create).not.toHaveBeenCalled();
    expect(box().value).toBe('half');
  });

  it('disables the box with progress while sending, and sends once', async () => {
    let resolve!: (id: number) => void;
    create.mockReturnValue(new Promise<number>((r) => { resolve = r; }));
    render(<KanbanQuickReply sessionId="test-session-1" />);
    type('wait');
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(box().disabled).toBe(true));
    expect(screen.getByTestId('kanban-quick-reply').getAttribute('aria-busy')).toBe('true');
    fireEvent.keyDown(box(), { key: 'Enter' });
    resolve(1);
    await waitFor(() => expect(box().disabled).toBe(false));
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('keeps the text and shows the error inline when queuing fails', async () => {
    create.mockRejectedValue(new Error("Error invoking remote method 'task:create': Error: Session is gone"));
    render(<KanbanQuickReply sessionId="test-session-1" />);
    type('please retry');
    fireEvent.keyDown(box(), { key: 'Enter' });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Session is gone');
    expect(box().value).toBe('please retry');
    expect(box().disabled).toBe(false);
  });

  it('clears the "Queued" confirmation after a moment', async () => {
    vi.useFakeTimers();
    render(<KanbanQuickReply sessionId="test-session-1" />);
    type('hi');
    fireEvent.keyDown(box(), { key: 'Enter' });
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.getByTestId('kanban-quick-reply-status').textContent).toBe('Queued');
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.queryByTestId('kanban-quick-reply-status')).toBeNull();
  });

  it('stops click, double-click, press, key and drag events from reaching the card', () => {
    const seen = vi.fn();
    render(
      <div
        onClick={seen} onDoubleClick={seen} onMouseDown={seen} onPointerDown={seen}
        onKeyDown={seen} onKeyUp={seen} onDragStart={seen}
      >
        <KanbanQuickReply sessionId="test-session-1" />
      </div>,
    );
    type('x');
    fireEvent.click(box());
    fireEvent.doubleClick(box());
    fireEvent.mouseDown(box());
    fireEvent.pointerDown(box());
    fireEvent.keyDown(box(), { key: 'a' });
    fireEvent.keyDown(box(), { key: 'Enter', metaKey: true });
    fireEvent.keyUp(box(), { key: 'a' });
    fireEvent.dragStart(box());
    fireEvent.click(screen.getByRole('button', { name: /send reply/i }));
    expect(seen).not.toHaveBeenCalled();
  });

  it('keeps a half-typed draft across an unrelated session update and a remount', () => {
    const { unmount } = render(<KanbanQuickReply sessionId="test-session-1" />);
    type('half typed');
    useSessionStore.getState().setSessions([finishedSession({ model: 'opus' })]);
    expect(box().value).toBe('half typed');
    unmount();
    render(<KanbanQuickReply sessionId="test-session-1" />);
    expect(box().value).toBe('half typed');
  });
});
