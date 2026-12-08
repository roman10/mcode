import { USER_CHOICE_MENU_REASON } from '@shared/constants';
import { canSessionBeTaskTarget } from '@shared/session-capabilities';
import type { SessionInfo } from '@shared/types';

/**
 * Whether a Kanban card offers the inline reply box: the session finished its
 * turn and is waiting for the user's next message.
 *
 *  - idle with action-level attention (what Stop / the agents' finish signal
 *    set: "Finished — awaiting input"); `waiting` is a permission prompt or a
 *    user-choice menu, which have their own answers
 *  - not at a user-choice menu (plan review / question: "Queue response" flow)
 *  - can be a prompt-task target — the same rule the New Task dialog applies
 *    (live hooks, a task-queue agent, not ended or detached)
 *  - no pending permission request (the card shows Allow / Deny instead)
 */
export function canOfferQuickReply(
  session: Pick<SessionInfo, 'sessionType' | 'hookMode' | 'status' | 'attentionLevel' | 'attentionReason'> | undefined,
  hasPendingPermission: boolean,
): boolean {
  if (!session || hasPendingPermission) return false;
  return session.status === 'idle'
    && session.attentionLevel === 'action'
    && session.attentionReason !== USER_CHOICE_MENU_REASON
    && canSessionBeTaskTarget(session);
}
