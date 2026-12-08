import StatusGlyph from '../Sidebar/StatusGlyph';
import Tooltip from '../shared/Tooltip';

interface KanbanCompletedRailProps {
  count: number;
  onExpand(): void;
}

/**
 * Collapsed Completed column: a narrow full-height button with the count and
 * a vertical label. It carries data-kanban-header="completed" so the board's
 * arrival cue lands on it when a session ends while the column is collapsed.
 */
function KanbanCompletedRail({ count, onExpand }: KanbanCompletedRailProps): React.JSX.Element {
  return (
    <Tooltip content="Show completed sessions" side="left">
      <button
        type="button"
        data-kanban-header="completed"
        data-kanban-rail
        aria-expanded={false}
        aria-label={`Expand Completed, ${count} ${count === 1 ? 'session' : 'sessions'}`}
        className="flex w-10 flex-none flex-col items-center gap-2.5 rounded-md border border-border-subtle bg-bg-secondary py-2 text-text-muted transition-colors hover:border-border-default hover:bg-bg-elevated hover:text-text-secondary"
        onClick={onExpand}
      >
        <StatusGlyph kind="ended" />
        <span className="text-xs tabular-nums">{count}</span>
        <span className="text-xs font-semibold text-text-secondary [writing-mode:vertical-rl]">Completed</span>
      </button>
    </Tooltip>
  );
}

export default KanbanCompletedRail;
