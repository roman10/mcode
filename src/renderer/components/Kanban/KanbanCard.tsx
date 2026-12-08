import { useSession } from '../../stores/session-store';
import { splitLabelIcon } from '../../utils/label-utils';
import AccountPill from '../shared/AccountPill';
import AgentIcon from '../shared/AgentIcon';
import StatusBadge from '../Sidebar/StatusBadge';
import Tooltip from '../shared/Tooltip';
import { memo } from 'react';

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

const attentionBorderColors: Record<string, string> = {
  high: 'border-l-2 border-l-red-400',
  medium: 'border-l-2 border-l-amber-400',
  low: 'border-l-2 border-l-blue-400',
  none: '',
};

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
  if (!session) return null;
  const [labelIcon, labelText] = splitLabelIcon(session.label);
  const attentionBorder = attentionBorderColors[session.attentionLevel] ?? '';

  return (
    <div
      data-kanban-session={sessionId}
      className={`group rounded-md cursor-pointer transition-colors ${attentionBorder} ${
        isSelected
          ? 'bg-bg-elevated ring-1 ring-border-focus'
          : 'bg-bg-secondary hover:bg-bg-elevated'
      }`}
      onClick={() => onSelect(session.sessionId)}
      onDoubleClick={() => onExpand(session.sessionId)}
    >
      <div className="px-3 py-2.5">
        {/* Row 1: status dot + label + badges + time */}
        <div className="flex items-center gap-2">
          <StatusBadge
            status={session.status}
            attentionLevel={session.attentionLevel}
            attentionReason={session.attentionReason}
          />
          <span className="min-w-0 flex-1 text-sm text-text-primary truncate" title={session.label}>
            {session.sessionType === 'terminal' && (
              <span className="text-text-muted font-mono text-xs mr-1">&gt;_</span>
            )}
            {labelIcon && <AgentIcon icon={labelIcon} className="mr-1" />}
            {labelText}
          </span>
          {session.autoClose && (
            <span className="text-xs bg-accent/15 text-accent px-1 rounded shrink-0">auto</span>
          )}
          {session.accountId && <AccountPill accountId={session.accountId} sessionType={session.sessionType} />}
          {shortTime && (
            <span className="text-xs text-text-muted shrink-0">{shortTime}</span>
          )}
        </div>

        {/* Row 2: cwd + last tool */}
        <div className="flex items-center gap-1.5 mt-1">
          <span className="text-xs text-text-muted truncate" title={session.cwd}>
            {session.cwd}
          </span>
          {session.lastTool && session.status !== 'ended' && (
            <Tooltip content={`Last tool: ${session.lastTool}`} side="top">
              <span className="text-xs text-text-muted bg-bg-primary px-1 rounded shrink-0">
                {session.lastTool}
              </span>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Hover actions — collapsed until hover to save vertical space */}
      <div className="grid grid-rows-[0fr] group-hover:grid-rows-[1fr] focus-within:grid-rows-[1fr] transition-[grid-template-rows] duration-150">
        <div className="overflow-hidden flex items-center gap-1 px-3 pb-2">
          {session.status !== 'ended' ? (
            <Tooltip content="Kill session" side="top">
              <button
                className="text-xs text-text-secondary hover:text-red-400 px-1"
                onClick={(e) => {
                  e.stopPropagation();
                  onKill(session.sessionId);
                }}
              >
                Kill
              </button>
            </Tooltip>
          ) : (
            <Tooltip content="Delete session" side="top">
              <button
                className="text-xs text-text-secondary hover:text-red-400 px-1"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(session.sessionId);
                }}
              >
                Delete
              </button>
            </Tooltip>
          )}
          <Tooltip
            content={session.status === 'ended' ? 'View / Resume session (Cmd+Enter)' : 'Open terminal (Cmd+Enter)'}
            side="top"
          >
            <button
              className="text-xs text-text-secondary hover:text-text-primary px-1"
              onClick={(e) => {
                e.stopPropagation();
                onExpand(session.sessionId);
              }}
            >
              Open
            </button>
          </Tooltip>
          {onChangeProject && (
            <button
              type="button"
              className="text-xs text-text-secondary hover:text-text-primary px-1"
              aria-label={`Change project for ${session.label}`}
              onClick={(event) => {
                event.stopPropagation();
                onChangeProject(session.sessionId, event.currentTarget);
              }}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              Project…
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default memo(KanbanCard);
