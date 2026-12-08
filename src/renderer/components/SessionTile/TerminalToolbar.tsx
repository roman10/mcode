import { useState, useRef, useEffect, useMemo } from 'react';
import { Maximize2, Minimize2, TimerOff, X } from 'lucide-react';
import { useSessionStore } from '../../stores/session-store';
import { useTaskStore } from '../../stores/task-store';
import { useDialogStore } from '../../stores/dialog-store';
import { useRelativeTime } from '../../hooks/useRelativeTime';
import { splitLabelIcon } from '../../utils/label-utils';
import { basename } from '../../utils/path-utils';
import { getContextUsageAgentSessionId } from '../../utils/context-usage-session-id';
import AgentIcon from '../shared/AgentIcon';
import Tooltip from '../shared/Tooltip';
import type { MenuItem } from '../shared/ContextMenu';
import StatusBadge from '../Sidebar/StatusBadge';
import ModelPill from './ModelPill';
import AccountPill from '../shared/AccountPill';
import ContextUsagePill from './ContextUsagePill';
import TileOverflowMenu from './TileOverflowMenu';
import { getTileAttention, tileHeaderSurface } from './tile-attention';
import { canSessionQueueTasks } from '@shared/session-capabilities';
import type { SessionStatus } from '@shared/types';
import { ACTION_ATTENTION_GLOW } from '../../utils/status-colors';
import { useSlashCommandWarningStore } from '../../stores/slash-command-warning-store';

interface TerminalToolbarProps {
  sessionId: string;
  onClose(): void;
  isMaximized: boolean;
  /** The tile is the selected session: raised header, actions at full strength. */
  isFocused: boolean;
  onToggleMaximize(): void;
  onRefit(): void;
}

const statusLabels: Record<SessionStatus, string> = {
  starting: 'Starting',
  active: 'Active',
  idle: 'Idle',
  waiting: 'Waiting',
  detached: 'Detached',
  ended: 'Ended',
};

const ICON_BUTTON =
  'inline-flex items-center justify-center w-6 h-6 rounded text-text-muted hover:text-text-primary hover:bg-bg-hover transition-colors';

/**
 * Tile header, 32px. Left: status glyph, agent icon, label (the thing a tile
 * is identified by — it gets the space), muted project name. Right: quiet
 * metadata that yields first — container queries hide it as the header
 * narrows (last tool first), and the flex shrink factors make project and
 * last tool give way before the label. Then state chips, then the actions:
 * Maximize and Close direct, everything else in the More menu.
 */
function TerminalToolbar({
  sessionId,
  onClose,
  isMaximized,
  isFocused,
  onToggleMaximize,
  onRefit,
}: TerminalToolbarProps): React.JSX.Element {
  const session = useSessionStore((s) => s.sessions[sessionId]);
  const contextUsageAgentSessionId = getContextUsageAgentSessionId(session);
  const label = session?.label ?? 'Unknown';
  const [labelIcon, labelText] = splitLabelIcon(label);
  const status = session?.status ?? 'ended';
  const attentionLevel = session?.attentionLevel ?? 'none';
  const { needsYou } = getTileAttention(session);
  const lastTool = session?.lastTool;
  const cwd = session?.cwd ?? '';
  const project = cwd ? basename(cwd) : '';
  const shortTime = useRelativeTime(session?.startedAt ?? '');
  const slashWarning = useSlashCommandWarningStore((s) => s.warnings[sessionId] ?? null);

  const canQueueTasks = canSessionQueueTasks(session);
  const autoClose = session?.autoClose ?? false;
  const openCreateTaskDialog = useDialogStore((s) => s.openCreateTaskDialog);

  const tasks = useTaskStore((s) => s.tasks);
  const pendingTaskCount = useMemo(
    () =>
      canQueueTasks
        ? Object.values(tasks).filter(
            (t) =>
              t.targetSessionId === sessionId &&
              (t.status === 'pending' || t.status === 'dispatched'),
          ).length
        : 0,
    [tasks, sessionId, canQueueTasks],
  );

  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const startEditing = (): void => {
    setEditValue(labelText);
    setIsEditing(true);
  };

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const handleRenameSubmit = (): void => {
    const trimmed = editValue.trim();
    const full = labelIcon ? `${labelIcon} ${trimmed}` : trimmed;
    if (trimmed && full !== label) {
      window.mcode.sessions.setLabel(sessionId, full).catch(console.error);
      useSessionStore.getState().setLabel(sessionId, full);
    }
    setIsEditing(false);
  };

  const menuItems: MenuItem[] = [];
  if (canQueueTasks) {
    menuItems.push(
      { label: 'Add task', action: 'add-task', shortcut: '⌘⇧T' },
      // No shortcut hint: ⌘⇧Q is also the app menu's "Quit and Kill All
      // Sessions" accelerator, so advertising it here is a trap.
      { label: autoClose ? 'Disable auto-close' : 'Enable auto-close', action: 'auto-close' },
    );
  }
  menuItems.push({ label: 'Refit terminal', action: 'refit' });
  if (status !== 'ended') {
    menuItems.push(
      { label: '', action: 'separator-kill', separator: true },
      { label: 'Kill session', action: 'kill', shortcut: '⌘⇧W', danger: true },
    );
  }

  const handleMenuAction = (action: string): void => {
    switch (action) {
      case 'add-task':
        openCreateTaskDialog({ targetSessionId: sessionId, cwd: session?.cwd });
        break;
      case 'auto-close':
        window.mcode.sessions.setAutoClose(sessionId, !autoClose).catch(console.error);
        break;
      case 'refit':
        onRefit();
        break;
      case 'kill':
        window.mcode.sessions.kill(sessionId).catch((err: unknown) => {
          console.error('Failed to kill session:', err);
        });
        break;
    }
  };

  const surface = tileHeaderSurface(isFocused, needsYou);
  const divider = needsYou ? `border-status-attention/30 ${ACTION_ATTENTION_GLOW}` : 'border-border-default';
  const labelColor = isFocused || needsYou ? 'text-text-primary' : 'text-text-secondary';
  // Unfocused, unhovered tiles keep their actions quiet; hover, keyboard focus
  // inside the group, or an open menu bring them back to full strength.
  const actionsEmphasis = isFocused
    ? 'opacity-100'
    : 'opacity-70 group-hover/tile:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100';

  return (
    <div
      data-testid="tile-header"
      data-status={status}
      data-needs-you={needsYou ? 'true' : 'false'}
      className={`@container flex items-center gap-1.5 h-8 pl-3 pr-1 shrink-0 min-w-0 border-b text-xs transition-colors [-webkit-app-region:no-drag] ${surface} ${divider}`}
    >
      {/* Identity: status, agent, label, project */}
      <span className="flex items-center shrink-0">
        <StatusBadge
          status={status}
          attentionLevel={attentionLevel}
          attentionReason={session?.attentionReason}
          size="sm"
        />
      </span>
      <span className="sr-only">{statusLabels[status]}</span>
      {labelIcon && <AgentIcon icon={labelIcon} className="shrink-0 text-xs text-text-secondary" />}
      {isEditing ? (
        <input
          ref={inputRef}
          aria-label="Session label"
          className="flex-1 min-w-0 bg-bg-primary text-text-primary text-ui px-1 py-0 h-5 border border-border-focus rounded outline-none"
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
      ) : (
        <span
          data-testid="tile-label"
          className={`truncate min-w-[4rem] shrink text-ui font-medium ${labelColor}`}
          title={label}
          onDoubleClick={(e) => {
            e.stopPropagation();
            startEditing();
          }}
        >
          {labelText}
        </span>
      )}
      {project && !isEditing && (
        <span
          data-testid="tile-project"
          className="truncate min-w-0 grow basis-0 shrink-[4] text-text-muted"
          title={cwd}
        >
          {project}
        </span>
      )}
      {!project && !isEditing && <span className="grow" />}

      {/* Quiet metadata — hidden as the header narrows, last tool first */}
      {lastTool && status !== 'ended' && (
        <span
          data-testid="tile-last-tool"
          className="hidden @xl:inline truncate min-w-0 max-w-[10rem] shrink-[8] text-text-muted"
          title={lastTool}
        >
          {lastTool}
        </span>
      )}
      <span className="hidden @lg:[&:not(:empty)]:flex items-center shrink-0">
        {session?.accountId && <AccountPill accountId={session.accountId} sessionType={session.sessionType} />}
      </span>
      <span className="hidden @md:[&:not(:empty)]:flex items-center shrink-0">
        <ModelPill model={session?.model ?? null} sessionType={session?.sessionType ?? 'terminal'} />
      </span>
      <span className="hidden @sm:[&:not(:empty)]:flex items-center shrink-0">
        <ContextUsagePill agentSessionId={contextUsageAgentSessionId} />
      </span>
      {shortTime && (
        <span className="hidden @xs:inline shrink-0 text-text-muted tabular-nums">{shortTime}</span>
      )}

      {/* State chips — always visible */}
      {autoClose && (
        <span
          data-testid="tile-autoclose-chip"
          title="Auto-close enabled — the session closes when its task queue empties"
          className="flex items-center gap-1 shrink-0 rounded px-1.5 bg-accent/15 text-accent"
        >
          <TimerOff size={11} strokeWidth={1.5} aria-hidden="true" />
          Auto-close
        </span>
      )}
      {pendingTaskCount > 0 && (
        <span className="shrink-0 rounded px-1.5 bg-info/15 text-info">
          {pendingTaskCount} {pendingTaskCount === 1 ? 'task' : 'tasks'}
        </span>
      )}
      {slashWarning && (
        <Tooltip content={slashWarning} side="bottom">
          <span className="shrink-0 rounded px-1.5 bg-warning/15 text-warning cursor-help">
            Slash warning
          </span>
        </Tooltip>
      )}

      {/* Actions */}
      <div
        data-testid="tile-actions"
        className={`flex items-center gap-0.5 ml-1 shrink-0 transition-opacity ${actionsEmphasis}`}
      >
        <Tooltip content={isMaximized ? 'Restore layout (⌘↵)' : 'Maximize tile (⌘↵)'} side="bottom">
          <button
            aria-label={isMaximized ? 'Restore layout' : 'Maximize tile'}
            className={ICON_BUTTON}
            onClick={onToggleMaximize}
          >
            {isMaximized ? <Minimize2 size={14} strokeWidth={1.5} /> : <Maximize2 size={14} strokeWidth={1.5} />}
          </button>
        </Tooltip>
        <TileOverflowMenu
          sessionId={sessionId}
          items={menuItems}
          onAction={handleMenuAction}
          buttonClassName={ICON_BUTTON}
        />
        <Tooltip content="Close tile (⌘W)" side="bottom">
          <button aria-label="Close tile" className={ICON_BUTTON} onClick={onClose}>
            <X size={14} strokeWidth={1.5} />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

export default TerminalToolbar;
