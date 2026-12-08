import { useMemo } from 'react';
import { usePendingPermissions, usePermissionStore } from '../../stores/permission-store';
import { reviewPermissionRequest } from '../../utils/permission-review';
import PermissionActions from '../shared/PermissionActions';

interface KanbanPermissionRequestProps {
  sessionId: string;
  /** Open the session (its terminal shows Claude's full dialog). */
  onOpen(): void;
}

function formatKb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * The permission request itself on a Kanban card: what the tool will do, in
 * full (bounded height, scrolls — never cut off), with Allow / Deny. Allow is
 * offered only when everything being approved is on screen
 * (`reviewPermissionRequest(...).fullyShown`); otherwise the card offers
 * Deny and "Open to review". Shows the oldest request when several queue.
 */
function KanbanPermissionRequest({ sessionId, onOpen }: KanbanPermissionRequestProps): React.JSX.Element | null {
  const requests = usePendingPermissions(sessionId);
  const notice = usePermissionStore((s) => s.notices[sessionId]);
  const request = requests[0];
  const review = useMemo(() => (request ? reviewPermissionRequest(request) : null), [request]);

  if (!request || !review) {
    return notice ? (
      <div data-testid="kanban-permission-notice" className="mt-1 text-xs text-text-secondary">
        {notice}
      </div>
    ) : null;
  }

  return (
    <div
      data-testid="kanban-permission"
      data-request-id={request.requestId}
      data-fully-shown={review.fullyShown ? 'true' : 'false'}
      data-limit={review.limit ?? undefined}
      className="mt-1.5 rounded border border-status-attention/30 bg-bg-primary px-2 py-1.5 text-xs"
    >
      <div className="font-medium text-text-primary">{review.title}</div>
      {review.fields.length > 0 && (
        <div
          data-testid="kanban-permission-fields"
          tabIndex={0}
          aria-label={`${review.title}: details`}
          className="mt-1 max-h-40 space-y-1 overflow-y-auto rounded focus-visible:outline-2 focus-visible:outline-border-focus"
        >
          {review.fields.map((field, index) => (
            <div key={`${field.label ?? ''}-${index}`}>
              {field.label && <div className="text-text-muted">{field.label}</div>}
              <div
                className={
                  field.mono
                    ? 'whitespace-pre-wrap break-all font-mono text-text-primary'
                    : 'whitespace-pre-wrap break-words text-text-secondary'
                }
              >
                {field.text}
              </div>
            </div>
          ))}
        </div>
      )}
      {review.limit === 'file-change' && (
        <div className="mt-1 text-text-muted">Review the change in the terminal to allow it.</div>
      )}
      {review.limit === 'too-large' && (
        <div className="mt-1 text-text-muted">
          Too large to review here ({formatKb(request.inputBytes)}). Open the session to review it.
        </div>
      )}
      <div className="mt-1.5 flex items-center gap-1">
        <PermissionActions
          request={request}
          allow={review.fullyShown}
          onOpen={review.fullyShown ? undefined : onOpen}
          size="card"
        />
        {requests.length > 1 && (
          <span className="ml-auto shrink-0 text-text-muted">+{requests.length - 1} more</span>
        )}
      </div>
    </div>
  );
}

export default KanbanPermissionRequest;
