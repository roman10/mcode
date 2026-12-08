import type { MouseEvent } from 'react';
import { PERMISSION_BUTTON_ARM_MS } from '@shared/constants';
import type { PendingPermission, PermissionDecision } from '@shared/types';
import { useArmedAfter } from '../../hooks/useArmedAfter';
import { usePermissionStore } from '../../stores/permission-store';

interface PermissionActionsProps {
  request: PendingPermission;
  /** Offer Allow. Cards offer it only when they show the entire input. */
  allow: boolean;
  /** "Open to review": show the session's terminal (cards that can't offer Allow). */
  onOpen?: () => void;
  /** banner: fits the 24px needs-you banner row; card: a little roomier. */
  size: 'banner' | 'card';
}

const BASE =
  'inline-flex shrink-0 items-center rounded font-medium transition-opacity ' +
  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-border-focus ' +
  'disabled:cursor-default aria-disabled:cursor-default';
const SIZE = { banner: 'h-5 px-2 text-xs', card: 'h-6 px-2.5 text-xs' } as const;
// Allow is the clearer primary; Deny stays calm (not "danger" red): both are ordinary answers.
const ALLOW = 'bg-accent text-text-inverse hover:opacity-90';
const DENY = 'border border-border-default bg-bg-elevated text-text-primary hover:bg-bg-hover';
const OPEN = 'text-text-secondary hover:text-text-primary';

function stop(event: MouseEvent): void {
  event.stopPropagation();
}

/**
 * Allow / Deny for one held Claude permission prompt, shared by the tile's
 * needs-you banner and the Kanban card. Real buttons (Tab-reachable,
 * Enter/Space when focused; no global shortcut) that never let a click
 * through to the card or tile underneath. They ignore clicks for
 * PERMISSION_BUTTON_ARM_MS after the request appears, and once one is
 * clicked both disable and show progress until the request resolves.
 */
function PermissionActions({ request, allow, onOpen, size }: PermissionActionsProps): React.JSX.Element {
  const armed = useArmedAfter(request.requestId, PERMISSION_BUTTON_ARM_MS);
  const sending = usePermissionStore((s) => s.sending[request.requestId]);
  const respond = usePermissionStore((s) => s.respond);

  const answer = (decision: PermissionDecision) => (event: MouseEvent) => {
    event.stopPropagation();
    if (!armed || sending) return;
    void respond(request.sessionId, request.requestId, decision);
  };

  const buttonProps = {
    type: 'button' as const,
    disabled: !!sending,
    'aria-disabled': !armed || undefined,
  };
  const settle = armed ? '' : 'opacity-60';

  return (
    <div
      role="group"
      aria-label={`Permission request: ${request.toolName}`}
      data-testid="permission-actions"
      data-request-id={request.requestId}
      data-armed={armed ? 'true' : 'false'}
      data-sending={sending ?? undefined}
      data-allow-offered={allow ? 'true' : 'false'}
      className="flex shrink-0 items-center gap-1"
      onClick={stop}
      onDoubleClick={stop}
    >
      {allow && (
        <button
          {...buttonProps}
          data-testid="permission-allow"
          aria-label={`Allow ${request.toolName}`}
          aria-busy={sending === 'allow' || undefined}
          className={`${BASE} ${SIZE[size]} ${ALLOW} ${settle} disabled:opacity-60`}
          onClick={answer('allow')}
        >
          {sending === 'allow' ? 'Allowing…' : 'Allow'}
        </button>
      )}
      <button
        {...buttonProps}
        data-testid="permission-deny"
        aria-label={`Deny ${request.toolName}`}
        aria-busy={sending === 'deny' || undefined}
        className={`${BASE} ${SIZE[size]} ${DENY} ${settle} disabled:opacity-60`}
        onClick={answer('deny')}
      >
        {sending === 'deny' ? 'Denying…' : 'Deny'}
      </button>
      {onOpen && (
        <button
          type="button"
          data-testid="permission-open"
          className={`${BASE} ${SIZE[size]} ${OPEN}`}
          onClick={(event) => {
            event.stopPropagation();
            onOpen();
          }}
        >
          Open to review
        </button>
      )}
    </div>
  );
}

export default PermissionActions;
