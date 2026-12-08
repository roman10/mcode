import { useMemo } from 'react';
import { useSessionStore } from '../../stores/session-store';
import { useTaskStore } from '../../stores/task-store';
import { useDialogStore } from '../../stores/dialog-store';
import { getTileAttention } from './tile-attention';

/** attentionReason the state machine sets when a user-choice menu (plan review, AskUserQuestion) is up. */
const PLAN_RESPONSE_REASON = 'Waiting for your response';

interface TileAttentionBannerProps {
  sessionId: string;
}

/**
 * Slim "Needs you — <reason>" strip directly under the tile header. The single
 * needs-you banner for a tile: it also carries the plan-mode "Queue response"
 * action that used to live in TileTaskPanel's own banner.
 *
 * Fixed h-6 so it adds a predictable 24px; TerminalInstance re-runs its
 * multi-pass refit on the status / attention fields that toggle it.
 */
function TileAttentionBanner({ sessionId }: TileAttentionBannerProps): React.JSX.Element | null {
  const session = useSessionStore((s) => s.sessions[sessionId]);
  const tasks = useTaskStore((s) => s.tasks);
  const openCreateTaskDialog = useDialogStore((s) => s.openCreateTaskDialog);
  const { needsYou, reason, bannerText } = getTileAttention(session);

  const hasPlanModeTask = useMemo(
    () =>
      Object.values(tasks).some(
        (t) =>
          t.targetSessionId === sessionId &&
          (t.status === 'pending' || t.status === 'dispatched') &&
          t.planModeAction != null,
      ),
    [tasks, sessionId],
  );

  if (!needsYou || !bannerText) return null;

  const showQueueResponse =
    session?.status === 'waiting' &&
    session?.attentionReason === PLAN_RESPONSE_REASON &&
    !hasPlanModeTask;

  return (
    <div
      role="status"
      data-testid="tile-attention-banner"
      data-banner-text={bannerText}
      className="flex items-center gap-1.5 h-6 px-3 shrink-0 min-w-0 text-xs bg-status-attention/10 border-b border-status-attention/30"
    >
      <span className="font-medium text-status-attention shrink-0">Needs you</span>
      <span aria-hidden="true" className="text-status-attention shrink-0">—</span>
      <span data-testid="tile-attention-banner-text" className="truncate min-w-0 text-text-primary" title={reason ?? undefined}>
        {reason}
      </span>
      {showQueueResponse && (
        <button
          data-testid="tile-queue-response"
          className="ml-auto shrink-0 rounded px-1 text-status-attention hover:text-text-primary transition-colors"
          onClick={() =>
            openCreateTaskDialog({ taskType: 'planResponse', targetSessionId: sessionId, cwd: session?.cwd })
          }
        >
          Queue response ›
        </button>
      )}
    </div>
  );
}

export default TileAttentionBanner;
