import { formatToolActivity, sessionActivity } from '@shared/tool-activity';
import type { SessionInfo } from '@shared/types';

interface ActivityLineProps {
  session: Pick<SessionInfo, 'status' | 'lastActivity' | 'lastTool'>;
  /** Stable hook for tests and devtools; defaults to `session-activity`. */
  testId?: string;
  /** Host layout classes (e.g. container-query visibility, max width, shrink). */
  className?: string;
}

/**
 * The one-line "what is this agent doing" shown on Kanban cards, sidebar rows
 * and tile headers: muted verb, target in the mono chip, a visible marker
 * when the tool failed. The chip truncates; the full text (with state) is in
 * the title and `data-activity-text`. Renders nothing for ended sessions or
 * sessions with no tool activity. Read-only: it never talks to the session.
 */
function ActivityLine({ session, testId = 'session-activity', className = '' }: ActivityLineProps): React.JSX.Element | null {
  const activity = sessionActivity(session);
  if (!activity) return null;
  const text = formatToolActivity(activity);

  return (
    <span
      data-testid={testId}
      data-activity-state={activity.state}
      data-activity-text={text}
      title={text}
      className={`flex min-w-0 items-center gap-1 ${className}`}
    >
      {activity.verb && <span className="shrink-0 text-text-muted">{activity.verb}</span>}
      {activity.target && (
        <span className="min-w-0 truncate rounded bg-bg-primary px-1 font-mono text-text-secondary">{activity.target}</span>
      )}
      {activity.state === 'failed' && <span className="shrink-0 text-danger">failed</span>}
    </span>
  );
}

export default ActivityLine;
