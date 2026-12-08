import { useState, useRef, useEffect, useImperativeHandle, forwardRef, memo } from 'react';
import { isAgentSessionType } from '@shared/session-agents';
import { useAccountsStore } from '../../stores/accounts-store';
import { useSession } from '../../stores/session-store';
import { splitLabelIcon } from '../../utils/label-utils';
import { canResumeSession } from '../../utils/session-resume';
import { getSessionLocationLabel } from '../../utils/session-project';
import { formatAbsoluteTime } from '../../hooks/useRelativeTime';
import { ATTENTION_BORDER_CLASSES } from '../../utils/status-colors';
import { Plus, Trash2, X } from 'lucide-react';
import Tooltip from '../shared/Tooltip';
import AgentIcon from '../shared/AgentIcon';
import StatusBadge from './StatusBadge';
import ContextMenu from '../shared/ContextMenu';
import type { MenuItem } from '../shared/ContextMenu';

interface SessionCardProps {
  sessionId: string;
  shortTime: string;
  isSelected: boolean;
  hasTile: boolean;
  /**
   * Handlers receive sessionId so callers can memoize a single stable
   * callback across all cards, letting React.memo skip re-renders of
   * untouched cards when the sessions store mutates.
   */
  onSelect(sessionId: string): void;
  onDoubleClick(sessionId: string): void;
  onKill(sessionId: string): void;
  onDelete(sessionId: string): void;
  onRename(sessionId: string, label: string): void;
  onHandoff(sessionId: string): void;
}

export interface SessionCardHandle {
  startEditing(): void;
}

const SessionCard = forwardRef<SessionCardHandle, SessionCardProps>(
  function SessionCard({
    sessionId,
    shortTime,
    isSelected,
    hasTile,
    onSelect,
    onDoubleClick,
    onKill,
    onDelete,
    onRename,
    onHandoff,
  }, ref) {
    const session = useSession(sessionId);
    const [isEditing, setIsEditing] = useState(false);
    const [editValue, setEditValue] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
    const [labelIcon, labelText] = splitLabelIcon(session?.label ?? '');

    const labelTextRef = useRef(labelText);
    labelTextRef.current = labelText;

    const startEditing = (): void => {
      setEditValue(labelTextRef.current);
      setIsEditing(true);
    };

    useImperativeHandle(ref, () => ({ startEditing }), []);

    useEffect(() => {
      if (isEditing && inputRef.current) {
        inputRef.current.focus();
        inputRef.current.select();
      }
    }, [isEditing]);

    const accountName = useAccountsStore((s) => {
      if (!session?.accountId) return null;
      const account = s.accounts.find((a) => a.accountId === session.accountId);
      return account && !account.isDefault ? account.name : null;
    });

    if (!session) return null;

    const handleRenameSubmit = (): void => {
      const trimmed = editValue.trim();
      const full = labelIcon ? `${labelIcon} ${trimmed}` : trimmed;
      if (trimmed && full !== session.label) {
        onRename(session.sessionId, full);
      } else {
        setEditValue(labelText);
      }
      setIsEditing(false);
    };

    const attentionBorder = ATTENTION_BORDER_CLASSES[session.attentionLevel] ?? '';

    const resumable = canResumeSession(session);
    const canOpenTile = !hasTile && (session.status !== 'ended' || resumable);
    const isEnded = session.status === 'ended';

    const canHandoff = isAgentSessionType(session.sessionType);
    const contextMenuItems: MenuItem[] = [
      { label: 'Rename', action: 'rename', shortcut: 'F2' },
      ...(canOpenTile
        ? [{ label: isEnded ? 'View / Resume' : 'Open Tile', action: 'open-tile', shortcut: '↵' }]
        : []),
      ...(canHandoff
        ? [{ label: 'Continue in another CLI…', action: 'handoff' }]
        : []),
      { label: '', action: 'sep1', separator: true },
      isEnded
        ? { label: 'Delete Session', action: 'delete', shortcut: '⌫' }
        : { label: 'Kill Session', action: 'kill', shortcut: '⌫' },
    ];

    const handleContextAction = (action: string): void => {
      switch (action) {
        case 'rename':
          startEditing();
          break;
        case 'open-tile':
          onDoubleClick(session.sessionId);
          break;
        case 'kill':
          onKill(session.sessionId);
          break;
        case 'delete':
          onDelete(session.sessionId);
          break;
        case 'handoff':
          onHandoff(session.sessionId);
          break;
      }
    };

    return (
      <div
        role="group"
        aria-label={session.label}
        data-sidebar-session-id={sessionId}
        tabIndex={0}
        className={`group flex items-center gap-2 px-3 py-2 rounded-md cursor-pointer transition-colors focus-visible:outline focus-visible:outline-border-focus focus-visible:-outline-offset-1 ${attentionBorder} ${
          isSelected
            ? 'bg-bg-elevated'
            : 'hover:bg-bg-secondary'
        }`}
        onClick={() => onSelect(session.sessionId)}
        onDoubleClick={() => onDoubleClick(session.sessionId)}
        onContextMenu={(e) => {
          e.preventDefault();
          setContextMenu({ x: e.clientX, y: e.clientY });
        }}
      >
        {/* Status glyph (shape + colour) */}
        <StatusBadge status={session.status} attentionLevel={session.attentionLevel} attentionReason={session.attentionReason} />

        {/* Label + metadata */}
        <div className="flex-1 min-w-0">
          {isEditing ? (
            <div className="flex items-center gap-1">
              {labelIcon && <AgentIcon icon={labelIcon} className="text-sm shrink-0" />}
              <input
                ref={inputRef}
                className="flex-1 min-w-0 bg-bg-primary text-text-primary text-sm px-1 py-0 border border-border-focus rounded outline-none"
                value={editValue}
                onChange={(e) => setEditValue(e.target.value)}
                onBlur={handleRenameSubmit}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleRenameSubmit();
                  if (e.key === 'Escape') {
                    setEditValue(labelText);
                    setIsEditing(false);
                  }
                }}
              />
            </div>
          ) : (
            <span
              className="block text-sm text-text-primary truncate"
              title={session.label}
            >
              {session.sessionType === 'terminal' && (
                <span className="text-text-muted font-mono text-xs mr-1">&gt;_</span>
              )}
              {labelIcon && <AgentIcon icon={labelIcon} className="mr-1" />}
              {labelText}
              {accountName && (
                <span className="text-xs text-text-muted ml-1.5">{accountName}</span>
              )}
            </span>
          )}
          {session.attentionLevel !== 'none' && session.attentionReason && (
            <span
              className="block truncate text-xs font-medium text-status-attention"
              title={session.attentionReason}
            >
              {session.attentionReason}
            </span>
          )}
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-text-muted">
            <span className="shrink-0 max-w-[60%] truncate" title={session.cwd}>
              {getSessionLocationLabel(session)}
            </span>
            {shortTime && (
              <time
                dateTime={session.startedAt}
                title={`Started ${formatAbsoluteTime(session.startedAt)}`}
                className="shrink-0 tabular-nums"
              >
                {shortTime}
              </time>
            )}
            {session.autoClose && (
              <span className="bg-accent/15 text-accent px-1 rounded shrink-0">
                auto
              </span>
            )}
            {session.lastTool && session.status !== 'ended' && (
              <Tooltip content={`Last tool: ${session.lastTool}`} side="right">
                <span className="min-w-0 truncate bg-bg-primary px-1 rounded font-mono">
                  {session.lastTool}
                </span>
              </Tooltip>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="shrink-0 flex items-center gap-1 opacity-60 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
          {canOpenTile && (
            <Tooltip content={isEnded ? 'View / Resume session' : 'Open tile'} side="top">
              <button
                aria-label={isEnded ? 'View / Resume session' : 'Open tile'}
                className="text-text-secondary hover:text-text-primary p-0.5"
                onClick={(e) => {
                  e.stopPropagation();
                  onDoubleClick(session.sessionId);
                }}
              >
                <Plus size={14} strokeWidth={1.5} />
              </button>
            </Tooltip>
          )}
          {session.status !== 'ended' ? (
            <Tooltip content="Kill session" side="top">
              <button
                aria-label="Kill session"
                className="text-text-secondary hover:text-danger p-0.5"
                onClick={(e) => {
                  e.stopPropagation();
                  onKill(session.sessionId);
                }}
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </Tooltip>
          ) : (
            <Tooltip content="Delete session" side="top">
              <button
                aria-label="Delete session"
                className="text-text-secondary hover:text-danger p-0.5"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(session.sessionId);
                }}
              >
                <Trash2 size={14} strokeWidth={1.5} />
              </button>
            </Tooltip>
          )}
        </div>

        {contextMenu && (
          <ContextMenu
            items={contextMenuItems}
            position={contextMenu}
            onAction={handleContextAction}
            onClose={() => setContextMenu(null)}
          />
        )}
      </div>
    );
  },
);

export default memo(SessionCard);
