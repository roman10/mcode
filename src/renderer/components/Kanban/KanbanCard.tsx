import { memo } from 'react';
import { FolderInput, SquareArrowOutUpRight, Trash2, X } from 'lucide-react';
import { usePendingPermissions } from '../../stores/permission-store';
import { useSession } from '../../stores/session-store';
import { formatAbsoluteTime } from '../../hooks/useRelativeTime';
import { splitLabelIcon } from '../../utils/label-utils';
import { canOfferQuickReply } from '../../utils/quick-reply';
import { getSessionLocationLabel } from '../../utils/session-project';
import { ATTENTION_CARD_CLASSES } from '../../utils/status-colors';
import AccountPill from '../shared/AccountPill';
import ActivityLine from '../shared/ActivityLine';
import AgentIcon from '../shared/AgentIcon';
import KanbanPermissionRequest from './KanbanPermissionRequest';
import KanbanQuickReply from './KanbanQuickReply';
import StatusBadge from '../Sidebar/StatusBadge';
import Tooltip from '../shared/Tooltip';

interface KanbanCardProps {
  sessionId: string;
  shortTime: string;
  isSelected: boolean;
  onSelect(sessionId: string): void;
  onExpand(sessionId: string): void;
  onKill(sessionId: string): void;
  onDelete(sessionId: string): void;
  onChangeProject?(sessionId: string, trigger: HTMLButtonElement): void;
}

const ICON_BUTTON =
  'flex h-6 w-6 items-center justify-center rounded text-text-secondary hover:bg-bg-elevated hover:text-text-primary';

function KanbanCard({
  sessionId,
  shortTime,
  isSelected,
  onSelect,
  onExpand,
  onKill,
  onDelete,
  onChangeProject,
}: KanbanCardProps): React.JSX.Element | null {
  const session = useSession(sessionId);
  const hasPendingPermission = usePendingPermissions(sessionId).length > 0;
  if (!session) return null;
  const [labelIcon, labelText] = splitLabelIcon(session.label);
  const name = labelText || session.label;
  const isEnded = session.status === 'ended';
  const attentionClasses = ATTENTION_CARD_CLASSES[session.attentionLevel] ?? '';
  const showReason = session.attentionLevel !== 'none' && !!session.attentionReason;
  const startedAtTitle = formatAbsoluteTime(session.startedAt);

  const surface = isSelected
    ? 'border-accent bg-bg-hover ring-2 ring-accent/25'
    : `${attentionClasses || 'border-border-default'} ${
      session.attentionLevel === 'action' ? '' : 'bg-bg-elevated'
    } hover:bg-bg-hover`;

  return (
    <div
      data-kanban-session={sessionId}
      aria-current={isSelected ? 'true' : undefined}
      className={`group relative rounded-md border px-3 py-2.5 cursor-pointer transition-colors ${surface}`}
      onClick={() => onSelect(session.sessionId)}
      onDoubleClick={() => onExpand(session.sessionId)}
    >
      {/* Title row: status, agent icon + label, time. Hover/focus actions overlay the right edge. */}
      <div className="flex items-center gap-2">
        <StatusBadge
          status={session.status}
          attentionLevel={session.attentionLevel}
          attentionReason={session.attentionReason}
        />
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-text-primary" title={session.label}>
          {session.sessionType === 'terminal' && (
            <span className="text-text-muted font-mono text-xs font-normal mr-1">&gt;_</span>
          )}
          {labelIcon && <AgentIcon icon={labelIcon} className="mr-1" />}
          {labelText}
        </span>
        {shortTime && (
          <time
            dateTime={session.startedAt}
            title={startedAtTitle ? `Started ${startedAtTitle}` : undefined}
            className="shrink-0 text-xs text-text-muted tabular-nums"
          >
            {shortTime}
          </time>
        )}
      </div>

      {/* The ask: why this session needs you */}
      {showReason && (
        <div
          className="mt-1 truncate text-xs font-medium text-status-attention"
          title={session.attentionReason ?? undefined}
        >
          {session.attentionReason}
        </div>
      )}

      {/* The permission request itself, with Allow / Deny (Claude prompts mcode holds open) */}
      {!isEnded && <KanbanPermissionRequest sessionId={sessionId} onOpen={() => onExpand(session.sessionId)} />}

      {/* Meta row: project name (full cwd on hover), account, auto, activity line */}
      <div className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-text-muted">
        <span className="shrink-0 max-w-[60%] truncate text-text-secondary" title={session.cwd}>
          {getSessionLocationLabel(session)}
        </span>
        {session.accountId && <AccountPill accountId={session.accountId} sessionType={session.sessionType} />}
        {session.autoClose && (
          <span className="shrink-0 rounded bg-accent/15 px-1 text-accent">auto</span>
        )}
        <ActivityLine session={session} />
      </div>

      {/* Quick reply: a finished session waiting for the user's next message */}
      {canOfferQuickReply(session, hasPendingPermission) && <KanbanQuickReply sessionId={sessionId} />}

      {/* Actions: absolutely positioned so revealing them never changes the card height.
          opacity-0 (not display:none) keeps them in the Tab order; focus-within reveals them. */}
      <div
        data-kanban-actions
        className="absolute right-2 top-1.5 flex items-center gap-0.5 rounded-md border border-border-default bg-bg-hover p-0.5 shadow-sm opacity-0 pointer-events-none transition-opacity group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto"
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <Tooltip content={isEnded ? 'View / Resume session (Cmd+Enter)' : 'Open terminal (Cmd+Enter)'} side="top">
          <button
            type="button"
            className={ICON_BUTTON}
            aria-label={`${isEnded ? 'View / Resume' : 'Open'} ${name}`}
            onClick={(event) => {
              event.stopPropagation();
              onExpand(session.sessionId);
            }}
          >
            <SquareArrowOutUpRight size={14} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </Tooltip>
        {onChangeProject && (
          <Tooltip content="Change project…" side="top">
            <button
              type="button"
              className={ICON_BUTTON}
              aria-label={`Change project for ${session.label}`}
              onClick={(event) => {
                event.stopPropagation();
                onChangeProject(session.sessionId, event.currentTarget);
              }}
            >
              <FolderInput size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tooltip>
        )}
        {isEnded ? (
          <Tooltip content="Delete session" side="top">
            <button
              type="button"
              className={`${ICON_BUTTON} hover:text-danger`}
              aria-label={`Delete ${name}`}
              onClick={(event) => {
                event.stopPropagation();
                onDelete(session.sessionId);
              }}
            >
              <Trash2 size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tooltip>
        ) : (
          <Tooltip content="Kill session" side="top">
            <button
              type="button"
              className={`${ICON_BUTTON} hover:text-danger`}
              aria-label={`Kill ${name}`}
              onClick={(event) => {
                event.stopPropagation();
                onKill(session.sessionId);
              }}
            >
              <X size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tooltip>
        )}
      </div>
    </div>
  );
}

export default memo(KanbanCard);
