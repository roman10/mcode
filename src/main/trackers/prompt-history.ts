import type { Database } from 'better-sqlite3';
import type { PromptHistoryEntry } from '../../shared/types';

interface PromptHistoryRow {
  id: number;
  prompt_text: string;
  agent_session_id: string;
  project_dir: string;
  word_count: number;
  message_timestamp: string;
  provider: string;
  is_pinned: number;
  use_count: number;
  first_used_at: string;
  last_used_at: string;
  project_count: number;
  provider_count: number;
}

function toPromptHistoryEntry(row: PromptHistoryRow): PromptHistoryEntry {
  return {
    id: row.id,
    promptText: row.prompt_text,
    agentSessionId: row.agent_session_id,
    projectDir: row.project_dir,
    wordCount: row.word_count,
    messageTimestamp: row.message_timestamp,
    provider: row.provider,
    isPinned: row.is_pinned === 1,
    useCount: row.use_count,
    firstUsedAt: row.first_used_at,
    lastUsedAt: row.last_used_at,
    projectCount: row.project_count,
    providerCount: row.provider_count,
  };
}

export const SQL_NORMALIZED_PROMPT = "lower(trim(replace(replace(replace(prompt_text, char(10), ' '), char(13), ' '), char(9), ' ')))";

/** The pinned/latest representative ID doubles as the group key. Only the
 * first window sorts by prompt text; all subsequent aggregation uses IDs. */
export function queryPromptHistory(db: Database, query: string | null, limit: number): PromptHistoryEntry[] {
  const params: (string | number)[] = [];
  let matchColumn = '';
  let matchFilter = '';
  if (query !== null) {
    params.push(`%${query.replace(/[%_\\]/g, '\\$&')}%`);
    matchColumn = ", prompt_text LIKE ? ESCAPE '\\' AS matches";
    // A match on any spelling should include the whole group's usage metadata.
    matchFilter = 'HAVING MAX(matches)';
  }
  params.push(limit);
  const rows = db.prepare(`
    WITH ranked AS (
      SELECT FIRST_VALUE(id) OVER (
               PARTITION BY ${SQL_NORMALIZED_PROMPT}
               ORDER BY is_pinned DESC, message_timestamp DESC, id DESC
             ) AS representative_id,
             project_dir, provider, message_timestamp, is_pinned ${matchColumn}
      FROM human_input WHERE prompt_text IS NOT NULL AND trim(prompt_text) <> ''
    ), recent AS (
      SELECT representative_id, COUNT(*) AS use_count, MIN(message_timestamp) AS first_used_at,
             MAX(message_timestamp) AS last_used_at, COUNT(DISTINCT project_dir) AS project_count,
             COUNT(DISTINCT provider) AS provider_count, MAX(is_pinned) AS group_is_pinned
      FROM ranked GROUP BY representative_id ${matchFilter}
      ORDER BY group_is_pinned DESC, last_used_at DESC, representative_id DESC LIMIT ?
    )
    SELECT h.id, h.prompt_text, h.agent_session_id, h.project_dir, h.word_count, h.message_timestamp,
           h.provider, recent.group_is_pinned AS is_pinned, use_count, first_used_at, last_used_at,
           project_count, provider_count
    FROM recent JOIN human_input h ON h.id = recent.representative_id
    ORDER BY group_is_pinned DESC, last_used_at DESC, h.id DESC
  `).all(...params) as PromptHistoryRow[];
  return rows.map(toPromptHistoryEntry);
}
