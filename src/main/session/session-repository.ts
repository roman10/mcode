import { existsSync } from 'node:fs';
import { getDb } from '../db';
import { USER_CHOICE_MENU_REASON } from '../../shared/constants';
import type {
  SessionInfo,
  SessionStatus,
  SessionAttentionLevel,
  SessionSchedule,
  SessionType,
  SessionDefaults,
} from '../../shared/types';
import type { EffortLevel, PermissionMode } from '../../shared/constants';
import { parseToolActivity } from '../../shared/tool-activity';

// ---------------------------------------------------------------------------
// DB row shape (matches the `sessions` table)
// ---------------------------------------------------------------------------

export interface SessionRecord {
  session_id: string;
  label: string;
  label_source: string;
  cwd: string;
  project_path: string | null;
  project_override: string | null;
  permission_mode: string | null;
  status: string;
  started_at: string;
  ended_at: string | null;
  command: string | null;
  claude_session_id: string | null;
  codex_thread_id: string | null;
  gemini_session_id: string | null;
  copilot_session_id: string | null;
  last_tool: string | null;
  /** JSON ToolActivity (see shared/tool-activity.ts); null for pre-052 rows. */
  last_activity: string | null;
  last_event_at: string | null;
  attention_level: string;
  attention_reason: string | null;
  hook_mode: string;
  session_type: string;
  terminal_config: string;
  effort: string | null;
  enable_auto_mode: number | null;
  allow_bypass_permissions: number | null;
  worktree: string | null;
  account_id: string | null;
  auto_close: number;
  model: string | null;
  pre_detach_status: string | null;
  is_test: number;
  schedule_at: string | null;
  schedule_prompt: string | null;
  schedule_note: string | null;
  schedule_set_by: string | null;
}

// ---------------------------------------------------------------------------
// Domain mapper
// ---------------------------------------------------------------------------

export function toSessionInfo(row: SessionRecord): SessionInfo {
  return {
    sessionId: row.session_id,
    label: row.label,
    cwd: row.cwd,
    projectPath: row.project_path ?? undefined,
    projectOverride: row.project_override ?? undefined,
    status: row.status as SessionStatus,
    permissionMode: (row.permission_mode as PermissionMode) ?? undefined,
    effort: (row.effort as EffortLevel) ?? undefined,
    enableAutoMode: row.enable_auto_mode === 1 ? true : undefined,
    allowBypassPermissions: row.allow_bypass_permissions === 1 ? true : undefined,
    worktree: row.worktree,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    codexThreadId: row.codex_thread_id,
    claudeSessionId: row.claude_session_id,
    geminiSessionId: row.gemini_session_id,
    copilotSessionId: row.copilot_session_id,
    lastTool: row.last_tool,
    lastActivity: parseToolActivity(row.last_activity),
    lastEventAt: row.last_event_at,
    attentionLevel: row.attention_level as SessionAttentionLevel,
    attentionReason: row.attention_reason,
    hookMode: row.hook_mode as 'live' | 'fallback',
    sessionType: row.session_type as SessionType,
    terminalConfig: JSON.parse(row.terminal_config || '{}'),
    accountId: row.account_id,
    autoClose: row.auto_close === 1,
    model: row.model,
    isTest: row.is_test === 1,
    schedule: row.schedule_at ? {
      at: row.schedule_at,
      prompt: row.schedule_prompt,
      note: row.schedule_note,
      setBy: row.schedule_set_by === 'agent' ? 'agent' : 'user',
    } : null,
  };
}

// ---------------------------------------------------------------------------
// Typed partial for the generic update function
// ---------------------------------------------------------------------------

export interface SessionUpdate {
  projectPath?: string;
  projectOverride?: string | null;
  status?: string;
  endedAt?: string | null;
  label?: string;
  labelSource?: string;
  autoClose?: number;
  model?: string | null;
  claudeSessionId?: string;
  codexThreadId?: string;
  geminiSessionId?: string;
  copilotSessionId?: string;
  worktree?: string;
  accountId?: string | null;
  attentionLevel?: string;
  attentionReason?: string | null;
  scheduleAt?: string | null;
  schedulePrompt?: string | null;
  scheduleNote?: string | null;
  scheduleSetBy?: string | null;
  hookMode?: string;
  lastTool?: string | null;
  /** Serialized ToolActivity (`serializeToolActivity`). */
  lastActivity?: string | null;
  lastEventAt?: string | null;
  preDetachStatus?: string | null;
  terminalConfig?: string;
  permissionMode?: string | null;
  effort?: string | null;
  enableAutoMode?: number | null;
  allowBypassPermissions?: number | null;
}

const FIELD_TO_COLUMN: Record<string, string> = {
  projectPath: 'project_path',
  projectOverride: 'project_override',
  status: 'status',
  endedAt: 'ended_at',
  label: 'label',
  labelSource: 'label_source',
  autoClose: 'auto_close',
  model: 'model',
  claudeSessionId: 'claude_session_id',
  codexThreadId: 'codex_thread_id',
  geminiSessionId: 'gemini_session_id',
  copilotSessionId: 'copilot_session_id',
  worktree: 'worktree',
  accountId: 'account_id',
  attentionLevel: 'attention_level',
  attentionReason: 'attention_reason',
  scheduleAt: 'schedule_at',
  schedulePrompt: 'schedule_prompt',
  scheduleNote: 'schedule_note',
  scheduleSetBy: 'schedule_set_by',
  hookMode: 'hook_mode',
  lastTool: 'last_tool',
  lastActivity: 'last_activity',
  lastEventAt: 'last_event_at',
  preDetachStatus: 'pre_detach_status',
  terminalConfig: 'terminal_config',
  permissionMode: 'permission_mode',
  effort: 'effort',
  enableAutoMode: 'enable_auto_mode',
  allowBypassPermissions: 'allow_bypass_permissions',
};

// ---------------------------------------------------------------------------
// INSERT data
// ---------------------------------------------------------------------------

export interface SessionInsertData {
  sessionId: string;
  label: string;
  labelSource?: string;
  cwd: string;
  permissionMode?: string | null;
  startedAt: string;
  command?: string | null;
  hookMode: string;
  sessionType: string;
  effort?: string | null;
  enableAutoMode?: number | null;
  allowBypassPermissions?: number | null;
  worktree?: string | null;
  accountId?: string | null;
  autoClose?: number;
  model?: string | null;
  claudeSessionId?: string | null;
  isTest?: number;
}

// ---------------------------------------------------------------------------
// Row projections for targeted queries
// ---------------------------------------------------------------------------

export interface SessionHookStateRow {
  status: string;
  attention_level: string;
  attention_reason: string | null;
  cwd: string;
  worktree: string | null;
  last_tool: string | null;
  last_activity: string | null;
  model: string | null;
  claude_session_id: string | null;
  session_type: string;
  gemini_session_id: string | null;
  codex_thread_id: string | null;
  copilot_session_id: string | null;
}

export interface PollableSessionRow {
  session_id: string;
  status: string;
  has_live_hook_events: number;
  attention_level: string;
  last_tool: string | null;
  session_type: string;
}

// ===================================================================
// READ functions (18)
// ===================================================================

export function getSession(id: string): SessionInfo | null {
  const row = getDb()
    .prepare('SELECT * FROM sessions WHERE session_id = ?')
    .get(id) as SessionRecord | undefined;
  return row ? toSessionInfo(row) : null;
}

export function getSessionRecord(id: string): SessionRecord | null {
  return (getDb()
    .prepare('SELECT * FROM sessions WHERE session_id = ?')
    .get(id) as SessionRecord | undefined) ?? null;
}

export function listSessions(): SessionInfo[] {
  const rows = getDb()
    .prepare('SELECT * FROM sessions ORDER BY started_at DESC')
    .all() as SessionRecord[];
  return rows.map(toSessionInfo);
}

export function countSessionsByAttentionLevel(level: string): number {
  const row = getDb()
    .prepare('SELECT COUNT(*) AS n FROM sessions WHERE attention_level = ?')
    .get(level) as { n: number };
  return row.n;
}

export function getSessionStatus(id: string): string | null {
  const row = getDb()
    .prepare('SELECT status FROM sessions WHERE session_id = ?')
    .get(id) as { status: string } | undefined;
  return row?.status ?? null;
}

export function getSessionHookState(id: string): SessionHookStateRow | null {
  return (getDb()
    .prepare(
      'SELECT status, attention_level, attention_reason, cwd, worktree, last_tool, last_activity, model, claude_session_id, session_type, gemini_session_id, codex_thread_id, copilot_session_id FROM sessions WHERE session_id = ?',
    )
    .get(id) as SessionHookStateRow | undefined) ?? null;
}

export function getActiveAgentStates(): PollableSessionRow[] {
  return getDb()
    .prepare(
      `SELECT session_id, status, attention_level, last_tool, session_type,
              (hook_mode = 'live' AND last_event_at IS NOT NULL) AS has_live_hook_events FROM sessions
       WHERE status IN ('active', 'idle', 'waiting') AND session_type != 'terminal'`,
    )
    .all() as PollableSessionRow[];
}

export function getPollableSessionRow(sessionId: string): PollableSessionRow | null {
  return (getDb()
    .prepare(
      `SELECT session_id, status, attention_level, last_tool, session_type,
              (hook_mode = 'live' AND last_event_at IS NOT NULL) AS has_live_hook_events FROM sessions
       WHERE session_id = ? AND session_type != 'terminal'`,
    )
    .get(sessionId) as PollableSessionRow | undefined) ?? null;
}

export function getDetachedSessions(): Array<{ session_id: string; pre_detach_status: string | null; session_type: string }> {
  return getDb()
    .prepare(`SELECT session_id, pre_detach_status, session_type FROM sessions WHERE status = 'detached'`)
    .all() as Array<{ session_id: string; pre_detach_status: string | null; session_type: string }>;
}

export function countActiveSessions(): { agent: number; terminal: number } {
  const row = getDb()
    .prepare(
      `SELECT
        SUM(CASE WHEN session_type != 'terminal' THEN 1 ELSE 0 END) as agent,
        SUM(CASE WHEN session_type  = 'terminal' THEN 1 ELSE 0 END) as terminal
       FROM sessions
       WHERE status IN ('starting', 'active', 'idle', 'waiting')`,
    )
    .get() as { agent: number | null; terminal: number | null };
  return { agent: row.agent ?? 0, terminal: row.terminal ?? 0 };
}

/** Used to keep the Mac awake, so an idle session that only waits for its scheduled time does not count. */
export function hasActiveAgentSessions(): boolean {
  return !!getDb()
    .prepare(
      `SELECT 1 FROM sessions WHERE session_type != 'terminal' AND status IN ('starting', 'active', 'idle', 'waiting')
       AND NOT (status = 'idle' AND schedule_at IS NOT NULL) LIMIT 1`,
    )
    .get();
}

type SessionDefaultsRow = {
  cwd: string;
  permission_mode: string | null;
  effort: string | null;
  enable_auto_mode: number | null;
  account_id: string | null;
  model: string | null;
};

const SESSION_DEFAULTS_COLUMNS = 'cwd, permission_mode, effort, enable_auto_mode, account_id, model';

function toSessionDefaults(row: SessionDefaultsRow): SessionDefaults {
  return {
    cwd: row.cwd,
    permissionMode: (row.permission_mode as PermissionMode) ?? undefined,
    effort: (row.effort as EffortLevel) ?? undefined,
    enableAutoMode: row.enable_auto_mode === 1 ? true : row.enable_auto_mode === 0 ? false : undefined,
    accountId: row.account_id ?? undefined,
    model: row.model ?? undefined,
  };
}

export function getLastSessionDefaults(sessionType: string): SessionDefaults | null {
  const row = getDb()
    .prepare(
      `SELECT ${SESSION_DEFAULTS_COLUMNS} FROM sessions
       WHERE session_type = ?
       ORDER BY started_at DESC LIMIT 1`,
    )
    .get(sessionType) as SessionDefaultsRow | undefined;
  return row ? toSessionDefaults(row) : null;
}

/**
 * Defaults for the New Session dialog. Without a project (All Sessions or
 * Unassigned) this is the global last session of the agent. With a project:
 * - cwd: the project's newest agent session of any type, or the project folder
 *   when there is none or that folder no longer exists;
 * - settings: the project's newest session of this agent, else the global one,
 *   else none (source 'project-folder').
 */
export function getNewSessionDefaults(sessionType: string, projectPath?: string | null): SessionDefaults | null {
  if (!projectPath) {
    const global = getLastSessionDefaults(sessionType);
    return global ? { ...global, source: 'global' } : null;
  }

  const db = getDb();
  const latestCwd = db
    .prepare(
      `SELECT cwd FROM sessions
       WHERE COALESCE(project_override, project_path) = ? AND session_type != 'terminal'
       ORDER BY started_at DESC LIMIT 1`,
    )
    .get(projectPath) as { cwd: string } | undefined;
  const cwd = latestCwd && existsSync(latestCwd.cwd) ? latestCwd.cwd : projectPath;

  const projectRow = db
    .prepare(
      `SELECT ${SESSION_DEFAULTS_COLUMNS} FROM sessions
       WHERE COALESCE(project_override, project_path) = ? AND session_type = ?
       ORDER BY started_at DESC LIMIT 1`,
    )
    .get(projectPath, sessionType) as SessionDefaultsRow | undefined;
  if (projectRow) return { ...toSessionDefaults(projectRow), cwd, source: 'project' };

  const global = getLastSessionDefaults(sessionType);
  return global ? { ...global, cwd, source: 'project-cwd' } : { cwd, source: 'project-folder' };
}

export function lookupByClaudeSessionId(claudeSessionId: string): string | null {
  const row = getDb()
    .prepare('SELECT session_id FROM sessions WHERE claude_session_id = ?')
    .get(claudeSessionId) as { session_id: string } | undefined;
  return row?.session_id ?? null;
}

export function getDistinctCwds(sessionType?: string): string[] {
  const db = getDb();
  const rows = sessionType === undefined
    ? db.prepare('SELECT DISTINCT cwd FROM sessions').all()
    : db.prepare('SELECT DISTINCT cwd FROM sessions WHERE session_type = ?').all(sessionType);
  return (rows as { cwd: string }[]).map((row) => row.cwd);
}

export function findConflictingLabels(base: string): string[] {
  return (
    getDb()
      .prepare(`SELECT label FROM sessions WHERE label = ? OR label LIKE ? || ' (%)'`)
      .all(base, base) as { label: string }[]
  ).map((r) => r.label);
}

export function getTrackedClaudeSessionIds(): Set<string> {
  return new Set(
    (getDb()
      .prepare('SELECT claude_session_id FROM sessions WHERE claude_session_id IS NOT NULL')
      .all() as { claude_session_id: string }[])
      .map((r) => r.claude_session_id),
  );
}

/**
 * Ended sessions that bulk cleanup may remove: not parked until a time, and not
 * asking for attention (a schedule that fired on an ended session), nor about to
 * (a fired prompt whose delivery has not been settled yet).
 */
const BULK_DELETABLE = `status = 'ended' AND schedule_at IS NULL AND attention_level != 'action'
  AND NOT EXISTS (
    SELECT 1 FROM task_queue t
    WHERE t.target_session_id = sessions.session_id AND t.from_schedule = 1 AND t.status = 'pending'
  )`;

export function getEndedSessionIds(projectPath?: string): string[] {
  const db = getDb();
  const rows = projectPath === undefined
    ? db
      .prepare(`SELECT session_id FROM sessions WHERE ${BULK_DELETABLE}`)
      .all()
    : db
      .prepare(`SELECT session_id FROM sessions WHERE ${BULK_DELETABLE} AND COALESCE(project_override, project_path) = ?`)
      .all(projectPath);
  return (rows as { session_id: string }[]).map((row) => row.session_id);
}

export function getEmptyEndedSessionIds(): string[] {
  return (
    getDb()
      .prepare(
        `SELECT session_id FROM sessions WHERE ${BULK_DELETABLE} AND session_type = 'claude' AND claude_session_id IS NULL`,
      )
      .all() as { session_id: string }[]
  ).map((r) => r.session_id);
}

export function getEndedTestSessionIds(): string[] {
  return (
    getDb()
      .prepare("SELECT session_id FROM sessions WHERE status = 'ended' AND schedule_at IS NULL AND is_test = 1")
      .all() as { session_id: string }[]
  ).map((r) => r.session_id);
}

export function getActiveTestSessionIds(): string[] {
  return (
    getDb()
      .prepare(
        "SELECT session_id FROM sessions WHERE is_test = 1 AND status IN ('starting', 'active', 'idle', 'waiting')",
      )
      .all() as { session_id: string }[]
  ).map((r) => r.session_id);
}

export function getActiveTerminalSessionIds(): string[] {
  return (
    getDb()
      .prepare(
        `SELECT session_id FROM sessions WHERE session_type = 'terminal' AND status NOT IN ('ended', 'detached')`,
      )
      .all() as { session_id: string }[]
  ).map((r) => r.session_id);
}

/**
 * Whether something will bring the session back without the user: a schedule, or
 * a queued prompt that can be sent now. Its finished turns then need no
 * attention. Plan-mode tasks answer a menu, so they do not continue a finished turn.
 */
export function hasPendingFollowUpForSession(id: string): boolean {
  return !!getDb()
    .prepare(
      `SELECT 1 FROM task_queue
       WHERE target_session_id = ? AND status = 'pending' AND plan_mode_action IS NULL
         AND (scheduled_at IS NULL OR scheduled_at <= ?)
       UNION ALL
       SELECT 1 FROM sessions WHERE session_id = ? AND schedule_at IS NOT NULL
       LIMIT 1`,
    )
    .get(id, new Date().toISOString(), id);
}

/** Sessions whose scheduled time has passed, earliest first. `now` is UTC ISO, like the stored times. */
export function getDueScheduledSessions(now: string): SessionInfo[] {
  const rows = getDb()
    .prepare('SELECT * FROM sessions WHERE schedule_at IS NOT NULL AND schedule_at <= ? ORDER BY schedule_at')
    .all(now) as SessionRecord[];
  return rows.map(toSessionInfo);
}

// ===================================================================
// WRITE functions (10)
// ===================================================================

export function insertSession(data: SessionInsertData): void {
  getDb().prepare(
    `INSERT INTO sessions (session_id, label, label_source, cwd, permission_mode, status, started_at, ended_at, command, hook_mode, session_type, terminal_config, effort, enable_auto_mode, allow_bypass_permissions, worktree, account_id, auto_close, model, claude_session_id, is_test)
     VALUES (?, ?, ?, ?, ?, 'starting', ?, NULL, ?, ?, ?, '{}', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    data.sessionId,
    data.label,
    data.labelSource ?? 'auto',
    data.cwd,
    data.permissionMode ?? null,
    data.startedAt,
    data.command ?? null,
    data.hookMode,
    data.sessionType,
    data.effort ?? null,
    data.enableAutoMode ?? null,
    data.allowBypassPermissions ?? null,
    data.worktree ?? null,
    data.accountId ?? null,
    data.autoClose ?? 0,
    data.model ?? null,
    data.claudeSessionId ?? null,
    data.isTest ?? 0,
  );
}

export function updateSession(id: string, fields: SessionUpdate): number {
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    const col = FIELD_TO_COLUMN[key];
    if (!col) continue;
    sets.push(`${col} = ?`);
    params.push(value);
  }
  if (sets.length === 0) return 0;
  params.push(id);
  return getDb()
    .prepare(`UPDATE sessions SET ${sets.join(', ')} WHERE session_id = ?`)
    .run(...params).changes;
}

/** Set or clear the schedule, together with any other fields that must change in the same write. */
export function setSessionSchedule(id: string, schedule: SessionSchedule | null, also: SessionUpdate = {}): void {
  updateSession(id, {
    ...also,
    scheduleAt: schedule?.at ?? null,
    schedulePrompt: schedule?.prompt ?? null,
    scheduleNote: schedule?.note ?? null,
    scheduleSetBy: schedule?.setBy ?? null,
  });
}

/** Forget that the session's open tasks came from a schedule, so their failure raises no attention. */
export function unmarkScheduledTasks(sessionId: string): void {
  getDb().prepare(
    `UPDATE task_queue SET from_schedule = 0
     WHERE target_session_id = ? AND from_schedule = 1 AND status IN ('pending', 'dispatched')`,
  ).run(sessionId);
}

export function updateAutoLabel(id: string, label: string): boolean {
  return getDb()
    .prepare(`UPDATE sessions SET label = ? WHERE session_id = ? AND label_source = 'auto'`)
    .run(label, id).changes > 0;
}

export function setAgentIdIfNull(
  id: string,
  column: 'codex_thread_id' | 'gemini_session_id' | 'copilot_session_id',
  value: string,
): boolean {
  return getDb()
    .prepare(`UPDATE sessions SET ${column} = ? WHERE session_id = ? AND ${column} IS NULL`)
    .run(value, id).changes > 0;
}

export function getClaimedAgentIds(
  column: 'codex_thread_id' | 'gemini_session_id' | 'copilot_session_id',
  excludeSessionId: string,
): Set<string> {
  return new Set(
    (getDb()
      .prepare(`SELECT ${column} FROM sessions WHERE ${column} IS NOT NULL AND session_id != ?`)
      .all(excludeSessionId) as Record<string, string>[])
      .map((r) => r[column]),
  );
}

/** Look up a session by its Copilot session UUID. Returns the mcode session_id or null. */
export function getSessionIdByCopilotSessionId(copilotSessionId: string): string | null {
  const row = getDb()
    .prepare('SELECT session_id FROM sessions WHERE copilot_session_id = ?')
    .get(copilotSessionId) as { session_id: string } | undefined;
  return row?.session_id ?? null;
}

/** Snapshot session labels into session_labels before deletion so token-usage can still display them. */
const SNAPSHOT_LABELS_SQL = `
  INSERT OR REPLACE INTO session_labels (agent_session_id, provider, label)
  SELECT claude_session_id, 'claude', label FROM sessions
    WHERE session_id = ? AND claude_session_id IS NOT NULL AND label IS NOT NULL
  UNION ALL
  SELECT copilot_session_id, 'copilot', label FROM sessions
    WHERE session_id = ? AND copilot_session_id IS NOT NULL AND label IS NOT NULL
  UNION ALL
  SELECT gemini_session_id, 'gemini', label FROM sessions
    WHERE session_id = ? AND gemini_session_id IS NOT NULL AND label IS NOT NULL
`;

export function deleteSessionWithEvents(id: string): void {
  const db = getDb();
  db.transaction(() => {
    db.prepare(SNAPSHOT_LABELS_SQL).run(id, id, id);
    db.prepare('DELETE FROM events WHERE session_id = ?').run(id);
    db.prepare('DELETE FROM sessions WHERE session_id = ?').run(id);
  })();
}

export function deleteSessionsWithEvents(ids: string[]): void {
  if (ids.length === 0) return;
  const db = getDb();
  const snapshotLabels = db.prepare(SNAPSHOT_LABELS_SQL);
  const deleteEvents = db.prepare('DELETE FROM events WHERE session_id = ?');
  const deleteSession = db.prepare('DELETE FROM sessions WHERE session_id = ?');
  db.transaction(() => {
    for (const id of ids) {
      snapshotLabels.run(id, id, id);
      deleteEvents.run(id);
      deleteSession.run(id);
    }
  })();
}

export function markAllEnded(endedAt: string): void {
  getDb().prepare(
    `UPDATE sessions SET status = 'ended', ended_at = ?, attention_level = 'none', attention_reason = NULL WHERE status NOT IN ('ended', 'detached')`,
  ).run(endedAt);
}

export function markAllDetached(): void {
  getDb().prepare(
    `UPDATE sessions SET pre_detach_status = status, status = 'detached' WHERE status NOT IN ('ended', 'detached')`,
  ).run();
}

export function markTerminalSessionsEnded(): string[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT session_id FROM sessions WHERE session_type = 'terminal' AND status NOT IN ('ended', 'detached')`,
    )
    .all() as { session_id: string }[];
  if (rows.length === 0) return [];
  db.prepare(
    `UPDATE sessions SET status = 'ended' WHERE session_type = 'terminal' AND status NOT IN ('ended', 'detached')`,
  ).run();
  return rows.map((r) => r.session_id);
}

// Acknowledging attention silences the badge. A visible choice menu still
// needs an answer, and terminal detection may be its only source.
const CLEAR_ATTENTION = `attention_level = 'none', attention_reason = CASE
  WHEN session_type = 'claude' AND status = 'waiting' AND attention_reason = ? THEN attention_reason
  ELSE NULL END`;

export function clearSessionAttention(sessionId: string): void {
  getDb().prepare(`UPDATE sessions SET ${CLEAR_ATTENTION} WHERE session_id = ?`)
    .run(USER_CHOICE_MENU_REASON, sessionId);
}

export function clearAllAttention(): string[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT session_id FROM sessions WHERE attention_level != 'none'`)
    .all() as { session_id: string }[];
  if (rows.length === 0) return [];
  db.prepare(
    `UPDATE sessions SET ${CLEAR_ATTENTION} WHERE attention_level != 'none'`,
  ).run(USER_CHOICE_MENU_REASON);
  return rows.map((r) => r.session_id);
}

export function clearTestAttention(): string[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT session_id FROM sessions WHERE is_test = 1 AND attention_level != 'none'`)
    .all() as { session_id: string }[];
  if (rows.length === 0) return [];
  db.prepare(
    `UPDATE sessions SET ${CLEAR_ATTENTION} WHERE is_test = 1 AND attention_level != 'none'`,
  ).run(USER_CHOICE_MENU_REASON);
  return rows.map((r) => r.session_id);
}
