import type { SessionInfo } from '@shared/types';
import { STATUS_COLORS } from '../../utils/status-colors';
import type { StatusGlyphKind } from '../../utils/status-colors';

export type KanbanColumnId = 'needs-attention' | 'working' | 'ready' | 'completed';

export interface KanbanColumnDef {
  id: KanbanColumnId;
  label: string;
  emptyMessage: string;
  /** Status hue as a Tailwind border-top class. The board header now draws `glyph` instead; kept for other consumers. */
  accentColor: string;
  /** Status glyph drawn in the column header (same shape as the cards' StatusBadge). */
  glyph: StatusGlyphKind;
}

export const KANBAN_COLUMNS: KanbanColumnDef[] = [
  {
    id: 'needs-attention',
    label: 'Needs Attention',
    emptyMessage: 'Nothing needs you',
    accentColor: STATUS_COLORS.waiting.borderTop,
    glyph: 'attention',
  },
  {
    id: 'working',
    label: 'Working',
    emptyMessage: 'No active sessions',
    accentColor: STATUS_COLORS.active.borderTop,
    glyph: 'working',
  },
  {
    id: 'ready',
    label: 'Ready',
    emptyMessage: 'No idle sessions',
    accentColor: STATUS_COLORS.idle.borderTop,
    glyph: 'ready',
  },
  {
    id: 'completed',
    label: 'Completed',
    emptyMessage: 'No ended sessions',
    accentColor: STATUS_COLORS.ended.borderTop,
    glyph: 'ended',
  },
];

/**
 * Derive which kanban column a session belongs to.
 * Attention level takes precedence over status.
 */
export function getKanbanColumn(session: SessionInfo): KanbanColumnId {
  // Action attention or waiting → needs attention (info is informational, no action required)
  if (session.attentionLevel === 'action' || session.status === 'waiting') {
    return 'needs-attention';
  }

  // Ended → completed
  if (session.status === 'ended') {
    return 'completed';
  }

  // Starting or active → working
  if (session.status === 'starting' || session.status === 'active') {
    return 'working';
  }

  // Idle → ready
  return 'ready';
}

/**
 * Whether a session belongs on the kanban board. Plain terminal sessions have
 * no agent status to track (they live in the bottom panel), so they are hidden
 * unless the user opts in via the "Show terminal sessions" setting.
 */
export function isKanbanSession(session: SessionInfo, showTerminals: boolean): boolean {
  return showTerminals || session.sessionType !== 'terminal';
}

const attentionOrder: Record<string, number> = {
  action: 0,
  info:   1,
  none:   2,
};

/**
 * Sort sessions within a column: attention level desc → startedAt desc (newest first).
 */
export function sortColumnSessions(sessions: SessionInfo[]): SessionInfo[] {
  return [...sessions].sort((a, b) => {
    const attnA = attentionOrder[a.attentionLevel] ?? 3;
    const attnB = attentionOrder[b.attentionLevel] ?? 3;
    if (attnA !== attnB) return attnA - attnB;
    return b.startedAt.localeCompare(a.startedAt);
  });
}

/**
 * Group sessions by kanban column.
 */
export function groupSessionsByColumn(
  sessions: Record<string, SessionInfo> | Iterable<SessionInfo>,
): Record<KanbanColumnId, SessionInfo[]> {
  const groups: Record<KanbanColumnId, SessionInfo[]> = {
    'needs-attention': [],
    'working': [],
    'ready': [],
    'completed': [],
  };

  const values = Symbol.iterator in Object(sessions)
    ? sessions as Iterable<SessionInfo>
    : Object.values(sessions);

  for (const session of values) {
    const column = getKanbanColumn(session);
    groups[column].push(session);
  }

  // Sort within each column
  for (const key of Object.keys(groups) as KanbanColumnId[]) {
    groups[key] = sortColumnSessions(groups[key]);
  }

  return groups;
}
