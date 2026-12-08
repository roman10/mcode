import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LoaderCircle, SendHorizontal } from 'lucide-react';
import { useReplyDraftStore } from '../../stores/reply-draft-store';
import { useSession } from '../../stores/session-store';
import { useTaskStore } from '../../stores/task-store';
import { buildPromptTaskInput, submissionError } from '../../utils/prompt-task';

/** How long the "Queued" confirmation stays up. */
export const QUICK_REPLY_CONFIRM_MS = 3000;

interface KanbanQuickReplyProps {
  sessionId: string;
}

/** Keys that must not leave the box: plain typing and Cmd/Ctrl+Enter ("open session" on the board). */
function isolatesKey(event: React.KeyboardEvent): boolean {
  const mod = event.metaKey || event.ctrlKey;
  return !mod || event.key === 'Enter';
}

/**
 * Inline reply on a Kanban card whose session finished its turn: queues the
 * text as a prompt task for that session (the same `tasks.create` call the
 * New Task dialog makes) so a short follow-up needs no trip to the terminal.
 *
 * Whether to render it is decided by `canOfferQuickReply`, not here. The draft
 * lives in `useReplyDraftStore` so it survives card re-renders and remounts.
 * Pointer, key and drag events stay inside the box: the card behind it opens
 * the session on click / double-click and the board binds Cmd+Enter.
 */
function KanbanQuickReply({ sessionId }: KanbanQuickReplyProps): React.JSX.Element | null {
  const session = useSession(sessionId);
  const draft = useReplyDraftStore((s) => s.drafts[sessionId] ?? '');
  const setDraft = useReplyDraftStore((s) => s.setDraft);
  const addTask = useTaskStore((s) => s.addTask);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const pending = useRef(false);
  const confirmTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => () => clearTimeout(confirmTimer.current), []);

  // Grow with the text up to the CSS max height (a few lines), then scroll.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  if (!session) return null;
  const canSend = draft.trim().length > 0 && !sending;

  const send = async (): Promise<void> => {
    if (pending.current || !draft.trim()) return;
    pending.current = true;
    setSending(true);
    setError(null);
    setConfirmed(false);
    try {
      await addTask(buildPromptTaskInput({ prompt: draft, cwd: session.cwd, targetSessionId: sessionId }));
    } catch (cause) {
      setError(submissionError(cause, 'Could not queue the reply. Try again.'));
      return;
    } finally {
      pending.current = false;
      setSending(false);
    }
    setDraft(sessionId, '');
    setConfirmed(true);
    clearTimeout(confirmTimer.current);
    confirmTimer.current = setTimeout(() => setConfirmed(false), QUICK_REPLY_CONFIRM_MS);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Escape') {
      event.currentTarget.blur();
    } else if (
      event.key === 'Enter'
      && !event.shiftKey
      && !event.nativeEvent.isComposing
      && event.keyCode !== 229
    ) {
      event.preventDefault();
      void send();
    }
  };

  return (
    <div
      data-testid="kanban-quick-reply"
      aria-busy={sending ? 'true' : undefined}
      className="mt-1.5 cursor-default"
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => { if (isolatesKey(event)) event.stopPropagation(); }}
      onKeyUp={(event) => event.stopPropagation()}
      onDragStart={(event) => event.stopPropagation()}
    >
      <div className="flex items-end gap-1">
        <textarea
          ref={textareaRef}
          data-testid="kanban-quick-reply-input"
          aria-label={`Reply to ${session.label}`}
          placeholder="Reply…"
          rows={1}
          value={draft}
          disabled={sending}
          onChange={(event) => {
            setDraft(sessionId, event.target.value);
            if (error) setError(null);
          }}
          onKeyDown={handleKeyDown}
          className="min-w-0 max-h-20 flex-1 resize-none rounded border border-border-default bg-bg-primary px-2 py-1 text-xs text-text-primary placeholder:text-text-muted focus:border-border-focus focus-visible:outline-2 focus-visible:outline-border-focus disabled:opacity-60"
        />
        <button
          type="button"
          data-testid="kanban-quick-reply-send"
          aria-label="Send reply"
          disabled={!canSend}
          onClick={() => void send()}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-text-secondary hover:bg-bg-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-border-focus disabled:opacity-60 disabled:hover:bg-transparent disabled:hover:text-text-secondary"
        >
          {sending
            ? <LoaderCircle size={14} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
            : <SendHorizontal size={14} strokeWidth={1.5} aria-hidden="true" />}
        </button>
      </div>
      {error && (
        <div role="alert" data-testid="kanban-quick-reply-error" className="mt-1 break-words text-xs text-danger">
          {error}
        </div>
      )}
      {confirmed && !error && (
        <div role="status" data-testid="kanban-quick-reply-status" className="mt-1 text-xs text-success">
          Queued
        </div>
      )}
    </div>
  );
}

export default KanbanQuickReply;
