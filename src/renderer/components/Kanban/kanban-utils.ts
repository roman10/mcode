import type { SessionInfo } from '@shared/types';
import { SCHEDULED_COLORS, STATUS_COLORS } from '../../utils/status-colors';
import type { StatusGlyphKind } from '../../utils/status-colors';
import { getSessionProject } from '../../utils/session-project';

export type KanbanColumnId = 'needs-attention' | 'working' | 'ready' | 'scheduled' | 'completed';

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
    // Drawn only while it holds cards (see KanbanLayout).
    id: 'scheduled',
    label: 'Scheduled',
    emptyMessage: 'Nothing scheduled',
    accentColor: SCHEDULED_COLORS.borderTop,
    glyph: 'scheduled',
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
 * Precedence: needs attention > working > scheduled > completed / ready.
 */
export function getKanbanColumn(session: SessionInfo): KanbanColumnId {
  // Action attention or waiting → needs attention (info is informational, no action required)
  if (session.attentionLevel === 'action' || session.status === 'waiting') {
    return 'needs-attention';
  }

  // Starting or active → working
  if (session.status === 'starting' || session.status === 'active') {
    return 'working';
  }

  // Parked until a time → scheduled, even when ended (it is resumed when due) or detached
  if (session.schedule) {
    return 'scheduled';
  }

  // Ended → completed
  if (session.status === 'ended') {
    return 'completed';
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

/** Sort the Scheduled column: soonest time first. */
function sortScheduledSessions(sessions: SessionInfo[]): SessionInfo[] {
  const time = (session: SessionInfo): number => Date.parse(session.schedule?.at ?? '');
  return [...sessions].sort((a, b) => time(a) - time(b) || compareByStart(a, b));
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
    'scheduled': [],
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
    groups[key] = key === 'scheduled' ? sortScheduledSessions(groups[key]) : sortColumnSessions(groups[key]);
  }

  return groups;
}

/**
 * The board's sessions in reading order: columns left to right, cards top to
 * bottom. `project` null means all projects. Includes Completed sessions.
 */
export function getBoardOrderedSessions(
  sessions: Record<string, SessionInfo>,
  project: string | null,
  showTerminals: boolean,
): SessionInfo[] {
  const grouped = groupSessionsByColumn(Object.values(sessions).filter((session) =>
    isKanbanSession(session, showTerminals)
    && (project === null || getSessionProject(session) === project)));
  return KANBAN_COLUMNS.flatMap(({ id }) => grouped[id]);
}

/** Newest first, with a stable tie-break. Does not depend on status or attention. */
function compareByStart(a: SessionInfo, b: SessionInfo): number {
  return b.startedAt.localeCompare(a.startedAt) || a.sessionId.localeCompare(b.sessionId);
}

/**
 * The next agent session needing attention after `currentId`, wrapping around,
 * or null when there is none. Opening a session clears its attention, so the
 * current session is usually no longer a candidate: the search continues from
 * its position in a fixed order, which lets repeated calls reach every one.
 */
export function getNextAttentionSession(
  sessions: Record<string, SessionInfo>,
  currentId: string | null,
): SessionInfo | null {
  const candidates = Object.values(sessions)
    .filter((session) => isKanbanSession(session, false) && getKanbanColumn(session) === 'needs-attention')
    .sort(compareByStart);
  const current = currentId ? sessions[currentId] : undefined;
  const next = current && candidates.find((session) => compareByStart(session, current) > 0);
  return next ?? candidates[0] ?? null;
}
