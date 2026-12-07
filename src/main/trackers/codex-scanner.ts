/**
 * Scanner for Codex CLI JSONL transcript files.
 *
 * Discovers session transcripts in ~/.codex/sessions/ and parses them for
 * per-API-call token usage and human input data. Uses the same watermark
 * table as other scanners.
 *
 * Resumes at JSONL record boundaries and uses INSERT OR IGNORE for
 * immutable per-call entries and repairs nullable metadata such as
 * context_window when newer parser support can fill it in.
 */

import { open, stat, type FileHandle } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { getDb } from '../db';
import { logger } from '../logger';
import { parseCodexTranscript, type CodexParseResult, type CodexParserState } from './codex-transcript-parser';
import { iterateCodexRolloutFiles } from './codex-rollout-files';
import { localDateStr } from './date-utils';
import type { InputTracker } from './input-tracker';

interface Checkpoint {
  last_scanned_offset: number;
  file_size: number;
  codex_file_id: string | null;
  codex_mtime_ms: number | null;
  codex_boundary_hash: string | null;
  codex_model: string | null;
  agent_session_id: string;
  project_dir: string;
}

// An inode can be truncated and regrown between scans. Check the bytes just
// before the checkpoint before attributing a new tail to the saved model.
async function boundaryHash(file: FileHandle, offset: number): Promise<string> {
  const length = Math.min(offset, 256);
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, offset - length);
  return createHash('sha256').update(buffer.subarray(0, bytesRead)).digest('hex');
}

export class CodexScanner {
  private readonly pending = new Map<string, Promise<number>>();

  /**
   * @param resolveSessionsDirs - Returns absolute paths to every account's
   *   `.codex/sessions/` dir that exists on disk. Must enumerate across
   *   default + secondary accounts.
   */
  constructor(private resolveSessionsDirs: () => string[]) {}

  /**
   * Scan all Codex transcript directories for session JSONL files.
   * Returns total number of token_usage rows inserted or repaired.
   */
  async scanAll(inputTracker: InputTracker): Promise<number> {
    const sessionsDirs = this.resolveSessionsDirs();

    let totalChanged = 0;
    for (const sessionsDir of sessionsDirs) {
      totalChanged += await this.scanSessionsDir(sessionsDir, inputTracker);
    }

    if (totalChanged > 0) {
      logger.info('codex-scanner', `Scan complete, ${totalChanged} rows inserted or repaired`);
    }

    return totalChanged;
  }

  private async scanSessionsDir(sessionsDir: string, inputTracker: InputTracker): Promise<number> {
    let changedCount = 0;
    for await (const filePath of iterateCodexRolloutFiles(sessionsDir)) {
      try {
        changedCount += await this.scanFile(filePath, inputTracker);
      } catch {
        // Skip individual file errors
      }
    }
    return changedCount;
  }

  /**
   * Scan a single Codex transcript JSONL file.
   * Returns number of token_usage rows inserted or repaired.
   */
  async scanFile(filePath: string, inputTracker: InputTracker): Promise<number> {
    // A Stop hook can overlap the background scan. Read the checkpoint only
    // after the preceding scan has committed; let a queued scan see new bytes.
    const previous = this.pending.get(filePath);
    const next = (previous ?? Promise.resolve()).catch(() => {}).then(
      () => this.scanChangedFile(filePath, inputTracker),
    );
    this.pending.set(filePath, next);
    try {
      return await next;
    } finally {
      if (this.pending.get(filePath) === next) this.pending.delete(filePath);
    }
  }

  private async scanChangedFile(filePath: string, inputTracker: InputTracker): Promise<number> {
    const observed = await stat(filePath).catch(() => null);
    if (!observed) return 0;
    const saved = getDb().prepare(
      "SELECT * FROM tracked_jsonl_files WHERE file_path = ? AND provider = 'codex'",
    ).get(filePath) as Checkpoint | undefined;

    if (saved && saved.file_size === observed.size) {
      if (saved.codex_file_id === null && saved.last_scanned_offset === observed.size) return 0;
      if (saved.codex_file_id === `${observed.dev}:${observed.ino}` && saved.codex_mtime_ms === observed.mtimeMs) return 0;
    }

    const file = await open(filePath, 'r').catch(() => null);
    if (!file) return 0;
    try {
      const info = await file.stat();
      const fileId = `${info.dev}:${info.ino}`;
      let offset = 0;
      let state: CodexParserState | undefined;
      if (saved && saved.codex_file_id === fileId && info.size > saved.file_size &&
          saved.codex_boundary_hash === await boundaryHash(file, saved.last_scanned_offset)) {
        offset = saved.last_scanned_offset;
        state = { sessionId: saved.agent_session_id, projectDir: saved.project_dir, model: saved.codex_model };
      }

      // Work in bounded batches even on cold scans. Keep incomplete UTF-8 and
      // JSON lines as raw bytes until the next batch supplies their newline.
      let changed = 0;
      let position = offset;
      let pendingLine: Buffer[] = [];
      while (position < info.size) {
        const buffer = Buffer.allocUnsafe(Math.min(256 * 1024, info.size - position));
        const { bytesRead } = await file.read(buffer, 0, buffer.length, position);
        if (!bytesRead) return changed; // Concurrent truncation. Retry with a fresh stat.
        position += bytesRead;
        const chunk = buffer.subarray(0, bytesRead);
        const end = chunk.lastIndexOf(10) + 1;
        if (end > 0) {
          pendingLine.push(chunk.subarray(0, end));
          const parsed = parseCodexTranscript(Buffer.concat(pendingLine).toString('utf8'), state);
          changed += this.storeEntries(parsed, inputTracker);
          state = parsed;
          offset = position - (bytesRead - end);
          pendingLine = [];
        }
        if (end < bytesRead) pendingLine.push(chunk.subarray(end));
      }

      // Accept complete records without a final newline (older exports). An
      // unfinished record must retain the state and offset from before it.
      if (pendingLine.length) {
        const trailing = parseCodexTranscript(Buffer.concat(pendingLine).toString('utf8'), state);
        if (trailing.validRecord) {
          changed += this.storeEntries(trailing, inputTracker);
          state = trailing;
          offset = position;
        }
      }
      if (state?.sessionId && state.projectDir) {
        const hash = await boundaryHash(file, offset);
        getDb().prepare(`
          INSERT INTO tracked_jsonl_files (file_path, agent_session_id, project_dir, last_scanned_offset,
            file_size, last_scanned_at, provider, codex_model, codex_file_id, codex_mtime_ms, codex_boundary_hash)
          VALUES (?, ?, ?, ?, ?, ?, 'codex', ?, ?, ?, ?)
          ON CONFLICT(file_path) DO UPDATE SET agent_session_id = excluded.agent_session_id,
            project_dir = excluded.project_dir, last_scanned_offset = excluded.last_scanned_offset,
            file_size = excluded.file_size, last_scanned_at = excluded.last_scanned_at, provider = excluded.provider,
            codex_model = excluded.codex_model, codex_file_id = excluded.codex_file_id,
            codex_mtime_ms = excluded.codex_mtime_ms, codex_boundary_hash = excluded.codex_boundary_hash
        `).run(filePath, state.sessionId, state.projectDir, offset, info.size,
          new Date().toISOString(), state.model, fileId, info.mtimeMs, hash);
      }
      return changed;
    } finally {
      await file.close();
    }
  }

  private storeEntries(parsed: CodexParseResult, inputTracker: InputTracker): number {
    const { sessionId, projectDir, tokenEntries, humanEntries } = parsed;
    if (!sessionId || !projectDir || (!tokenEntries.length && !humanEntries.length)) return 0;
    const db = getDb();

    // Insert token entries. INSERT OR IGNORE because per-API-call entries are
    // immutable — re-scanning the same file just skips existing entries.
    const insertStmt = db.prepare(`
      INSERT OR IGNORE INTO token_usage
        (message_id, agent_session_id, project_dir, model,
         input_tokens, output_tokens, cache_write_5m_tokens, cache_write_1h_tokens,
         cache_read_tokens, is_fast_mode, message_timestamp, date, context_window, provider)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'codex')
    `);

    const backfillContextStmt = db.prepare(`
      UPDATE token_usage
         SET context_window = ?
       WHERE message_id = ?
         AND provider = 'codex'
         AND context_window IS NULL
    `);

    let changedCount = 0;
    const insertAll = db.transaction(() => {
      for (const entry of tokenEntries) {
        const date = localDateStr(new Date(entry.timestamp));
        const result = insertStmt.run(
          entry.messageId,
          sessionId,
          projectDir,
          entry.model,
          entry.inputTokens,
          entry.outputTokens,
          entry.cacheWrite5mTokens,
          entry.cacheWrite1hTokens,
          entry.cacheReadTokens,
          entry.isFastMode ? 1 : 0,
          entry.timestamp,
          date,
          entry.contextWindow ?? null,
        );
        if (result.changes > 0) {
          changedCount++;
        } else if (entry.contextWindow != null) {
          const update = backfillContextStmt.run(entry.contextWindow, entry.messageId);
          if (update.changes > 0) changedCount++;
        }
      }
    });
    insertAll();

    // Insert human input entries
    inputTracker.insertBatch(humanEntries, sessionId, projectDir, 'codex');

    return changedCount;
  }
}
