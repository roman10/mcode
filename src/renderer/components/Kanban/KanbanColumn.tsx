import { useId } from 'react';
import { ChevronsRight } from 'lucide-react';
import type { KanbanColumnDef } from './kanban-utils';
import KanbanCard from './KanbanCard';
import StatusGlyph from '../Sidebar/StatusGlyph';
import Tooltip from '../shared/Tooltip';

interface KanbanColumnProps {
  column: KanbanColumnDef;
  sessionIds: string[];
  shortTimesBySessionId: Record<string, string>;
  selectedSessionId: string | null;
  onSelectSession(sessionId: string): void;
  onExpandSession(sessionId: string): void;
  onKillSession(sessionId: string): void;
  onDeleteSession(sessionId: string): void;
  onChangeProject(sessionId: string, trigger: HTMLButtonElement): void;
  onSchedule(sessionId: string, trigger: HTMLButtonElement): void;
  clearCompleted?: { label: string; onClick(): void };
  /** When set, the header shows a button that collapses this column to a rail. */
  onCollapse?(): void;
}

/**
 * Column width. Needs-attention is the triage column: a little wider than the
 * others when it has cards, and a compact strip when empty so it does not
 * take a quarter of the board.
 */
function columnWidth(column: KanbanColumnDef, isEmpty: boolean): string {
  if (column.id === 'needs-attention') {
    return isEmpty ? 'flex-none w-44' : 'flex-[1.3] min-w-[260px]';
  }
  return 'flex-1 min-w-[220px]';
}

function KanbanColumn({
  column,
  sessionIds,
  shortTimesBySessionId,
  selectedSessionId,
  onSelectSession,
  onExpandSession,
  onKillSession,
  onDeleteSession,
  onChangeProject,
  onSchedule,
  clearCompleted,
  onCollapse,
}: KanbanColumnProps): React.JSX.Element {
  const labelId = useId();
  const isEmpty = sessionIds.length === 0;
  const compactEmpty = isEmpty && column.id === 'needs-attention';

  return (
    <section
      data-kanban-column={column.id}
      data-empty={isEmpty ? 'true' : 'false'}
      aria-labelledby={labelId}
      className={`flex min-h-0 flex-col gap-1.5 ${columnWidth(column, isEmpty)}`}
    >
      {/* Column header: glyph + label + count */}
      <div
        data-kanban-header={column.id}
        className="flex h-7 shrink-0 items-center gap-2 rounded px-1"
        tabIndex={column.id === 'needs-attention' ? -1 : undefined}
      >
        <StatusGlyph kind={column.glyph} spin={!isEmpty} />
        <span id={labelId} className="min-w-0 truncate text-ui font-semibold text-text-primary">
          {column.label}
        </span>
        <span className="shrink-0 text-xs tabular-nums text-text-muted">{sessionIds.length}</span>
        <div className="flex-1" />
        {clearCompleted && !isEmpty && (
          <button
            type="button"
            className="min-w-0 truncate rounded px-1 text-xs text-text-muted transition-colors hover:text-text-secondary"
            title={clearCompleted.label}
            onClick={clearCompleted.onClick}
          >
            {clearCompleted.label}
          </button>
        )}
        {onCollapse && (
          <Tooltip content={`Collapse ${column.label}`} side="top">
            <button
              type="button"
              data-kanban-collapse={column.id}
              aria-expanded={true}
              aria-label={`Collapse ${column.label}`}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-secondary"
              onClick={onCollapse}
            >
              <ChevronsRight size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tooltip>
        )}
      </div>

      {/* Card list — cards must stay direct children (KanbanBoard measures card.parentElement). */}
      <div className="flex-1 min-h-0 overflow-y-auto space-y-2 p-1">
        {isEmpty ? (
          <div className={`text-xs text-text-muted ${compactEmpty ? 'px-1 py-2' : 'py-6 text-center'}`}>
            {column.emptyMessage}
          </div>
        ) : (
          sessionIds.map((sessionId) => (
            <KanbanCard
              key={sessionId}
              sessionId={sessionId}
              shortTime={shortTimesBySessionId[sessionId] ?? ''}
              isSelected={sessionId === selectedSessionId}
              onSelect={onSelectSession}
              onExpand={onExpandSession}
              onKill={onKillSession}
              onDelete={onDeleteSession}
              onChangeProject={onChangeProject}
              onSchedule={onSchedule}
            />
          ))
        )}
      </div>
    </section>
  );
}

export default KanbanColumn;
