import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import type { WebContents } from 'electron';
import type { SessionManager } from '../session/session-manager';
import { getDb } from '../db';
import { getAppSetting, onPreferenceChange } from '../preferences';
import { APP_SETTINGS } from '@shared/app-settings';
import { logger } from '../logger';
import { LruMap } from '../lru-map';
import { localDateStr, todayDate, nDaysAgoStart, enumerateDates } from './date-utils';
import { AGENT_SESSION_TYPES } from '@shared/session-agents';
import { extractCommandString } from '../hooks/hook-utils';
import type {
  HookEvent,
  DailyCommitStats,
  CommitHeatmapEntry,
  CommitStreakInfo,
  CommitCadenceInfo,
  CommitWeeklyTrend,
} from '../../shared/types';

const execFileAsync = promisify(execFile);

const BACKGROUND_POLL_MS = 5 * 60 * 1000; // 5 minutes
const COMMIT_BACKFILL_DAYS = 90;
const GIT_COMMAND_TIMEOUT_MS = 10_000;
// Incremental scans re-read this much history before the last scan start, so a
// commit landing mid-scan (git dates have 1 s resolution) is never skipped.
// INSERT OR IGNORE makes the overlap free of duplicates.
const SCAN_OVERLAP_MS = 60_000;

/** Which commits count (Settings > "Commits counted"). */
type CommitScanMode = 'main' | 'all';

// Hook event tool_input keywords that indicate a potential commit
const GIT_COMMIT_KEYWORDS = ['commit', 'merge', 'cherry-pick', 'rebase'];

// Conventional commit type prefixes
const COMMIT_TYPE_PREFIXES: Record<string, string> = {
  feat: 'feat',
  fix: 'fix',
  refactor: 'refactor',
  docs: 'docs',
  test: 'test',
  tests: 'test',
  chore: 'chore',
  style: 'style',
  perf: 'perf',
  ci: 'ci',
  build: 'build',
  revert: 'revert',
};

interface TrackedRepoRecord {
  repo_path: string;
  last_scanned_at: string;
  scan_key: string | null;
  scan_mode: CommitScanMode | null;
  author_email: string | null;
  discovered_from: string | null;
}

export interface ParsedCommit {
  hash: string;
  subject: string;
  authorName: string;
  authorEmail: string;
  committedAt: string; // ISO 8601
  coAuthor: string;
  parentHashes: string;  // space-separated parent hashes
  refs: string;          // raw decoration string from %d
  filesChanged: number | null;
  insertions: number | null;
  deletions: number | null;
}

/** Parse conventional commit type from subject line. */
export function classifyCommitType(subject: string): string {
  const match = subject.match(/^(\w+)(?:\(.+?\))?[!:]/);
  if (match) {
    const prefix = match[1].toLowerCase();
    return COMMIT_TYPE_PREFIXES[prefix] ?? 'other';
  }
  return 'other';
}

/** Maps co-author trailer keywords to the canonical provider. */
const AI_COAUTHOR_PROVIDER_MAP: [pattern: string, provider: string][] = [
  ['claude', 'claude'],
  ['anthropic', 'claude'],
  ['codex', 'codex'],
  ['openai', 'codex'],
  ['copilot', 'copilot'],
  ['gemini', 'gemini'],
];

/** Detect which AI provider (if any) co-authored this commit. */
export function detectAIProvider(coAuthor: string): string | null {
  if (!coAuthor) return null;
  const lower = coAuthor.toLowerCase();
  for (const [pattern, provider] of AI_COAUTHOR_PROVIDER_MAP) {
    if (lower.includes(pattern)) return provider;
  }
  return null;
}

/** Detect if commit has an AI co-author trailer (Claude, Codex, Copilot, Gemini, etc.). */
export function detectAIAssisted(coAuthor: string): boolean {
  return detectAIProvider(coAuthor) !== null;
}


interface SessionCandidate {
  session_type: string;
  cwd: string;
  started_at: string;
  ended_at: string | null;
}

/**
 * Load every agent session record once. Cheap enough to do in bulk before
 * looping over many commits (see `backfillSessionAttribution`), instead of
 * issuing one filtered SELECT per commit.
 */
function loadSessionCandidates(db: ReturnType<typeof getDb>): SessionCandidate[] {
  return db.prepare(`
    SELECT session_type, cwd, started_at, ended_at
    FROM sessions
    WHERE session_type IN (${AGENT_SESSION_TYPES.map(() => '?').join(',')})
    ORDER BY started_at DESC
  `).all(...AGENT_SESSION_TYPES) as SessionCandidate[];
}

/**
 * Pure matcher: given a pre-loaded session set, decide which provider (if any)
 * should be attributed to a commit. Same logic as the previous per-commit SQL:
 * - session must overlap the commit time (started_at <= committedAt and
 *   ended_at >= committedAt or open-ended)
 * - session cwd must be at or under the repo root (prefix match)
 * - tiebreak by shortest cwd, then most recent started_at
 */
export function matchSessionForCommit(
  candidates: SessionCandidate[],
  repoPath: string,
  committedAt: string,
): string | null {
  if (candidates.length === 0) return null;

  const normalizedRepo = repoPath.endsWith('/') ? repoPath : repoPath + '/';
  const matching: SessionCandidate[] = [];
  for (const row of candidates) {
    if (row.started_at > committedAt) continue;
    if (row.ended_at !== null && row.ended_at < committedAt) continue;
    const cwd = row.cwd.endsWith('/') ? row.cwd : row.cwd + '/';
    if (!cwd.startsWith(normalizedRepo)) continue;
    matching.push(row);
  }

  if (matching.length === 0) return null;
  matching.sort((a, b) => {
    const lenDiff = a.cwd.length - b.cwd.length;
    if (lenDiff !== 0) return lenDiff;
    // Most recent started_at wins (DESC).
    return b.started_at.localeCompare(a.started_at);
  });
  return matching[0].session_type;
}

function currentScanMode(): CommitScanMode {
  return getAppSetting('commitScanAllBranches') ? 'all' : 'main';
}

/**
 * WHERE fragment limiting `commits` to the selected scope. Commits from other
 * branches stay stored, so switching scope only changes what is counted.
 */
export function commitScopeClause(): string {
  return currentScanMode() === 'main' ? ' AND on_default_branch = 1' : '';
}

/** Build the scope + optional provider WHERE clause fragment for commits. */
function commitFilter(provider?: string): { clause: string; params: unknown[] } {
  const scope = commitScopeClause();
  return provider
    ? { clause: `${scope} AND detected_provider = ?`, params: [provider] }
    : { clause: scope, params: [] };
}

/** Parse git log output into structured commits. */
export function parseGitLogOutput(stdout: string): ParsedCommit[] {
  const commits: ParsedCommit[] = [];
  const blocks = stdout.split('COMMIT_START\n');

  for (const block of blocks) {
    if (!block.trim()) continue;

    const lines = block.split('\n');
    // Lines: 0=hash, 1=parents, 2=refs/decorations, 3=subject, 4=authorName, 5=authorEmail, 6=timestamp, 7=coAuthor trailer
    if (lines.length < 7) continue;

    const hash = lines[0].trim();
    if (!hash || hash.length < 7) continue;

    const parentHashes = lines[1]?.trim() ?? '';
    const refs = lines[2]?.trim() ?? '';
    const subject = lines[3] ?? '';
    const authorName = lines[4] ?? '';
    const authorEmail = lines[5] ?? '';
    const committedAt = lines[6] ?? '';
    const coAuthor = lines[7]?.trim() ?? '';

    // Parse shortstat from remaining lines
    let filesChanged: number | null = null;
    let insertions: number | null = null;
    let deletions: number | null = null;

    for (let i = 8; i < lines.length; i++) {
      const statMatch = lines[i].match(
        /(\d+)\s+files?\s+changed(?:,\s+(\d+)\s+insertions?\(\+\))?(?:,\s+(\d+)\s+deletions?\(-\))?/,
      );
      if (statMatch) {
        filesChanged = parseInt(statMatch[1], 10);
        insertions = statMatch[2] ? parseInt(statMatch[2], 10) : 0;
        deletions = statMatch[3] ? parseInt(statMatch[3], 10) : 0;
        break;
      }
    }

    commits.push({
      hash,
      subject,
      authorName,
      authorEmail,
      committedAt,
      coAuthor,
      parentHashes,
      refs,
      filesChanged,
      insertions,
      deletions,
    });
  }

  return commits;
}

export class CommitTracker {
  private sessionManager: SessionManager;
  private getWebContents: () => WebContents | null;
  private backgroundTimer: ReturnType<typeof setInterval> | null = null;
  // Bounded so users who touch hundreds of cwds over a session don't accumulate
  // entries indefinitely. 200 is generous for any realistic workspace.
  private repoRootCache = new LruMap<string, string | null>(200);
  private defaultBranchCache = new LruMap<string, string>(200);
  /** In-flight scanAll; concurrent callers await it rather than returning early. */
  private scanInFlight: Promise<void> | null = null;
  private offScopeChange: (() => void) | null = null;
  // Trailing-debounce per repo root so N concurrent same-repo hook events
  // collapse into one scanRepo invocation 500 ms after the last event.
  private pendingRepoScans = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    sessionManager: SessionManager,
    getWebContents: () => WebContents | null,
  ) {
    this.sessionManager = sessionManager;
    this.getWebContents = getWebContents;
  }

  start(): void {
    // Initial scan on startup, then backfill session attribution
    this.scanAll()
      .then(() => this.backfillSessionAttribution())
      .catch((err) => {
        logger.warn('commits', 'Initial scan failed', { error: String(err) });
      });

    // Background fallback poll every 5 minutes
    this.backgroundTimer = setInterval(() => {
      this.scanAll().catch((err) => {
        logger.warn('commits', 'Background scan failed', { error: String(err) });
      });
    }, BACKGROUND_POLL_MS);

    // Commit scope (main branch vs all branches) is read per repo scan; rescan
    // so the stats follow a change made from Settings or the devtools tools.
    this.offScopeChange = onPreferenceChange((key) => {
      if (key !== APP_SETTINGS.commitScanAllBranches.key) return;
      // A scan already in flight may have read the old scope for some repos:
      // run another one after it rather than joining it.
      const rescan = this.scanInFlight
        ? this.scanInFlight.catch(() => {}).then(() => this.scanAll())
        : this.scanAll();
      rescan.catch((err) => {
        logger.warn('commits', 'Scope-change scan failed', { error: String(err) });
      });
    });
  }

  stop(): void {
    this.offScopeChange?.();
    this.offScopeChange = null;
    if (this.backgroundTimer) {
      clearInterval(this.backgroundTimer);
      this.backgroundTimer = null;
    }
    for (const t of this.pendingRepoScans.values()) clearTimeout(t);
    this.pendingRepoScans.clear();
  }

  /** Backfill session-based attribution for commits that have no provider and no attribution source. */
  private backfillSessionAttribution(): void {
    const db = getDb();
    const unattributed = db.prepare(`
      SELECT id, repo_path, committed_at
      FROM commits
      WHERE detected_provider IS NULL AND attribution_source IS NULL
      ORDER BY committed_at DESC
      LIMIT 1000
    `).all() as { id: number; repo_path: string; committed_at: string }[];

    if (unattributed.length === 0) return;

    const updateStmt = db.prepare(`
      UPDATE commits SET detected_provider = ?, is_ai_assisted = 1, attribution_source = 'session'
      WHERE id = ?
    `);

    const candidates = loadSessionCandidates(db);

    let count = 0;
    db.transaction(() => {
      for (const commit of unattributed) {
        const provider = matchSessionForCommit(candidates, commit.repo_path, commit.committed_at);
        if (provider) {
          updateStmt.run(provider, commit.id);
          count++;
        }
      }
    })();

    if (count > 0) {
      logger.info('commits', `Backfilled session attribution for ${count} commits`);
      this.broadcastUpdate();
    }
  }

  /** Trigger a scan for a specific session's repo (e.g., on hook event). */
  async onHookEvent(sessionId: string, event: HookEvent): Promise<void> {
    if (event.hookEventName !== 'PostToolUse') return;

    const command = extractCommandString(event.toolInput);
    const hasGitKeyword = GIT_COMMIT_KEYWORDS.some((kw) => command.includes(kw));
    if (!hasGitKeyword) return;

    // Get the session's cwd and scan its repo
    const session = this.sessionManager.get(sessionId);
    if (!session) return;

    const repoRoot = await this.resolveRepoRoot(session.cwd);
    if (!repoRoot) return;

    // Trailing-debounce by repoRoot: N sessions in the same repo committing in
    // the same 500 ms window collapse into one scanRepo call. The delay also
    // lets git finish writing the commit object.
    const existing = this.pendingRepoScans.get(repoRoot);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.pendingRepoScans.delete(repoRoot);
      this.scanRepo(repoRoot).catch((err) => {
        logger.warn('commits', 'Hook-triggered scan failed', { repoRoot, error: String(err) });
      });
    }, 500);
    this.pendingRepoScans.set(repoRoot, timer);
  }

  /** Scan a specific repo when a new session is created. */
  async onSessionCreated(cwd: string): Promise<void> {
    const repoRoot = await this.resolveRepoRoot(cwd);
    if (!repoRoot) return;

    await this.scanRepo(repoRoot).catch((err) => {
      logger.warn('commits', 'Session-created scan failed', { repoRoot, error: String(err) });
    });
  }

  /** Scan all known repos (called on app focus, tile open, background poll). */
  scanAll(): Promise<void> {
    this.scanInFlight ??= this.runScanAll().finally(() => {
      this.scanInFlight = null;
    });
    return this.scanInFlight;
  }

  private async runScanAll(): Promise<void> {
    const repos = await this.getTrackedRepos();
    let totalNew = 0;

    for (const repoPath of repos) {
      try {
        totalNew += await this.scanRepo(repoPath);
      } catch (err) {
        logger.warn('commits', 'Scan failed for repo', { repoPath, error: String(err) });
      }
    }

    if (totalNew > 0) {
      this.broadcastUpdate();
    }
  }

  /** Scan a single repo and return number of new commits inserted. */
  async scanRepo(repoPath: string): Promise<number> {
    const db = getDb();

    // Read the scope once so the skip key, git log and classification agree.
    const mode = currentScanMode();

    // Get current watermark
    const tracked = db
      .prepare('SELECT * FROM tracked_repos WHERE repo_path = ?')
      .get(repoPath) as TrackedRepoRecord | undefined;

    // Quick check: have the scanned refs moved? The key covers the refs the
    // scope reads (not the checked-out HEAD), and a scope change always rescans
    // because the new scope covers different commits.
    const defaultBranch = await this.getDefaultBranch(repoPath);
    const scanKey = await this.gitScanKey(repoPath, mode, defaultBranch);
    const sameScope = tracked?.scan_mode === mode;
    if (sameScope && scanKey && tracked.scan_key === scanKey) {
      return 0;
    }

    // First scan or scope change: (re)read the whole backfill window, since the
    // newly included commits can be older than the last scan. Otherwise read
    // only what is new since the last scan started.
    const windowStart = nDaysAgoStart(COMMIT_BACKFILL_DAYS);
    const afterTimestamp = sameScope
      ? new Date(Date.parse(tracked.last_scanned_at) - SCAN_OVERLAP_MS).toISOString()
      : windowStart;
    const scanStartedAt = new Date().toISOString();

    // Detect user's git email for this repo (cache in tracked_repos)
    let authorEmail = tracked?.author_email ?? null;
    if (!authorEmail) {
      authorEmail = await this.gitConfigEmail(repoPath);
    }

    // Run git log; on main-branch scope, everything it returns is on the
    // default branch, otherwise ask git which of the commits are.
    const commits = await this.gitLog(
      repoPath, afterTimestamp, mode === 'all' ? ['--all'] : [defaultBranch],
    );
    if (!commits) return 0; // leave the watermark so the next scan retries
    const onDefaultBranch = mode === 'main'
      ? new Set(commits.map((c) => c.hash))
      : await this.gitRevList(repoPath, afterTimestamp, defaultBranch);
    if (!onDefaultBranch) return 0;

    // Insert new commits
    const insertStmt = db.prepare(`
      INSERT OR IGNORE INTO commits
        (repo_path, commit_hash, commit_message, commit_type, author_name, author_email,
         is_ai_assisted, committed_at, date, files_changed, insertions, deletions,
         parent_hashes, refs, detected_provider, attribution_source, on_default_branch)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // Keep the scope flag of already-stored commits current (e.g. a branch
    // commit that has since been merged into the default branch).
    const scopeStmt = db.prepare(`
      UPDATE commits SET on_default_branch = ?
      WHERE repo_path = ? AND commit_hash = ? AND on_default_branch != ?
    `);

    // Backfill parent_hashes/refs for existing commits that lack them
    const backfillStmt = db.prepare(`
      UPDATE commits SET parent_hashes = ?, refs = ?
      WHERE repo_path = ? AND commit_hash = ? AND parent_hashes IS NULL
    `);

    // Backfill detected_provider for existing commits that lack it
    const backfillProviderStmt = db.prepare(`
      UPDATE commits SET detected_provider = ?, attribution_source = ?
      WHERE repo_path = ? AND commit_hash = ? AND detected_provider IS NULL
    `);

    // Load once before the per-commit loop so we don't re-query `sessions`
    // for every parsed commit.
    const candidates = loadSessionCandidates(db);

    let newCount = 0;
    const insertAll = db.transaction(() => {
      if (!sameScope) {
        // Stored rows inside the window may come from another scope (or predate
        // scope tracking): clear their flag and let this scan set it again.
        // Strictly after the window's first day, so time-zone skew at the
        // boundary never clears a row git log did not re-read.
        db.prepare(`
          UPDATE commits SET on_default_branch = 0 WHERE repo_path = ? AND date > ?
        `).run(repoPath, windowStart.slice(0, 10));
      }

      for (const commit of commits) {
        const isOnDefaultBranch = onDefaultBranch.has(commit.hash) ? 1 : 0;
        const date = commit.committedAt.slice(0, 10); // "2026-03-18"
        const commitType = classifyCommitType(commit.subject);
        let detectedProvider = detectAIProvider(commit.coAuthor);
        let attributionSource: string | null = null;

        if (detectedProvider) {
          attributionSource = 'trailer';
        } else {
          const sessionProvider = matchSessionForCommit(candidates, repoPath, commit.committedAt);
          if (sessionProvider) {
            detectedProvider = sessionProvider;
            attributionSource = 'session';
          }
        }

        const isClaudeAssisted = detectedProvider !== null ? 1 : 0;

        const result = insertStmt.run(
          repoPath,
          commit.hash,
          commit.subject,
          commitType,
          commit.authorName,
          commit.authorEmail,
          isClaudeAssisted,
          commit.committedAt,
          date,
          commit.filesChanged,
          commit.insertions,
          commit.deletions,
          commit.parentHashes || null,
          commit.refs || null,
          detectedProvider,
          attributionSource,
          isOnDefaultBranch,
        );
        if (result.changes > 0) newCount++;
        else scopeStmt.run(isOnDefaultBranch, repoPath, commit.hash, isOnDefaultBranch);

        // Backfill parent_hashes for pre-existing commits
        if (result.changes === 0 && commit.parentHashes) {
          backfillStmt.run(
            commit.parentHashes,
            commit.refs || null,
            repoPath,
            commit.hash,
          );
        }

        // Backfill detected_provider for pre-existing commits
        if (result.changes === 0 && detectedProvider) {
          backfillProviderStmt.run(detectedProvider, attributionSource, repoPath, commit.hash);
        }
      }
    });
    insertAll();

    // Update watermark
    db.prepare(`
      INSERT INTO tracked_repos
        (repo_path, last_scanned_at, scan_key, scan_mode, author_email, discovered_from)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(repo_path) DO UPDATE SET
        last_scanned_at = excluded.last_scanned_at,
        scan_key = excluded.scan_key,
        scan_mode = excluded.scan_mode,
        author_email = COALESCE(excluded.author_email, tracked_repos.author_email)
    `).run(repoPath, scanStartedAt, scanKey, mode, authorEmail, repoPath);

    if (newCount > 0) {
      logger.info('commits', `Found ${newCount} new commits`, { repoPath });
    }
    // A scope change can change the counts without adding rows.
    if (newCount > 0 || (tracked && !sameScope)) {
      this.broadcastUpdate();
    }

    return newCount;
  }

  // --- Query methods ---

  getDailyStats(date?: string, provider?: string): DailyCommitStats {
    const db = getDb();
    const targetDate = date ?? todayDate();
    const pf = commitFilter(provider);

    // Overall totals
    const totals = db.prepare(`
      SELECT COUNT(*) as total,
             COALESCE(SUM(insertions), 0) as totalInsertions,
             COALESCE(SUM(deletions), 0) as totalDeletions,
             COALESCE(SUM(CASE WHEN is_ai_assisted = 1 THEN 1 ELSE 0 END), 0) as aiAssisted
      FROM commits WHERE date = ?${pf.clause}
    `).get(targetDate, ...pf.params) as {
      total: number;
      totalInsertions: number;
      totalDeletions: number;
      aiAssisted: number;
    };

    // Per-repo breakdown
    const byRepo = db.prepare(`
      SELECT repo_path,
             COUNT(*) as count,
             COALESCE(SUM(insertions), 0) as insertions,
             COALESCE(SUM(deletions), 0) as deletions
      FROM commits WHERE date = ?${pf.clause}
      GROUP BY repo_path
      ORDER BY count DESC
    `).all(targetDate, ...pf.params) as { repo_path: string; count: number; insertions: number; deletions: number }[];

    // By commit type
    const byType = db.prepare(`
      SELECT commit_type, COUNT(*) as count
      FROM commits WHERE date = ?${pf.clause}
      GROUP BY commit_type
      ORDER BY count DESC
    `).all(targetDate, ...pf.params) as { commit_type: string; count: number }[];

    return {
      date: targetDate,
      total: totals.total,
      totalInsertions: totals.totalInsertions,
      totalDeletions: totals.totalDeletions,
      aiAssisted: totals.aiAssisted,
      soloCount: totals.total - totals.aiAssisted,
      byRepo: byRepo.map((r) => ({
        repoPath: r.repo_path,
        count: r.count,
        insertions: r.insertions,
        deletions: r.deletions,
      })),
      byType: byType.map((t) => ({
        type: t.commit_type ?? 'other',
        count: t.count,
      })),
    };
  }

  getHeatmap(
    startDateStr: string,
    endDateStr: string,
    provider?: string,
    fillEmptyDays = true,
  ): CommitHeatmapEntry[] {
    const db = getDb();
    const pf = commitFilter(provider);

    const rows = db.prepare(`
      SELECT date, COUNT(*) as count,
             COALESCE(SUM(insertions), 0) as insertions,
             COALESCE(SUM(deletions), 0) as deletions
      FROM commits
      WHERE date BETWEEN ? AND ?${pf.clause}
      GROUP BY date
      ORDER BY date ASC
    `).all(startDateStr, endDateStr, ...pf.params) as { date: string; count: number; insertions: number; deletions: number }[];

    if (!fillEmptyDays) {
      return rows.map((r) => ({ date: r.date, count: r.count, insertions: r.insertions, deletions: r.deletions }));
    }

    const byDate = new Map(rows.map((r) => [r.date, r]));
    return enumerateDates(startDateStr, endDateStr).map((date) => {
      const r = byDate.get(date);
      return { date, count: r?.count ?? 0, insertions: r?.insertions ?? 0, deletions: r?.deletions ?? 0 };
    });
  }

  getStreaks(provider?: string): CommitStreakInfo {
    const db = getDb();
    const pf = commitFilter(provider);

    // Get all distinct dates with commits, ordered
    const dates = db.prepare(`
      SELECT DISTINCT date FROM commits WHERE 1=1${pf.clause} ORDER BY date ASC
    `).all(...pf.params) as { date: string }[];

    if (dates.length === 0) {
      return { current: 0, longest: 0 };
    }

    const today = todayDate();
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = localDateStr(yesterday);

    let longest = 1;
    let current = 0;
    let streak = 1;

    // Calculate longest streak
    for (let i = 1; i < dates.length; i++) {
      const prev = new Date(dates[i - 1].date);
      const curr = new Date(dates[i].date);
      const diffDays = Math.round((curr.getTime() - prev.getTime()) / (86400 * 1000));

      if (diffDays === 1) {
        streak++;
        longest = Math.max(longest, streak);
      } else {
        streak = 1;
      }
    }

    // Calculate current streak (must include today or yesterday)
    const lastDate = dates[dates.length - 1].date;
    if (lastDate === today || lastDate === yesterdayStr) {
      current = 1;
      for (let i = dates.length - 2; i >= 0; i--) {
        const curr = new Date(dates[i + 1].date);
        const prev = new Date(dates[i].date);
        const diffDays = Math.round((curr.getTime() - prev.getTime()) / (86400 * 1000));
        if (diffDays === 1) {
          current++;
        } else {
          break;
        }
      }
    }

    return { current, longest };
  }

  getCadence(date?: string, provider?: string): CommitCadenceInfo {
    const db = getDb();
    const targetDate = date ?? todayDate();
    const pf = commitFilter(provider);

    const commits = db.prepare(`
      SELECT committed_at FROM commits
      WHERE date = ?${pf.clause}
      ORDER BY committed_at ASC
    `).all(targetDate, ...pf.params) as { committed_at: string }[];

    if (commits.length < 2) {
      return { avgMinutes: null, peakHour: null, commitsByHour: {} };
    }

    // Average interval between commits
    let totalIntervalMs = 0;
    for (let i = 1; i < commits.length; i++) {
      const prev = new Date(commits[i - 1].committed_at).getTime();
      const curr = new Date(commits[i].committed_at).getTime();
      totalIntervalMs += curr - prev;
    }
    const avgMinutes = Math.round(totalIntervalMs / (commits.length - 1) / 60000);

    // Commits by hour
    const commitsByHour: Record<string, number> = {};
    for (const c of commits) {
      const hour = new Date(c.committed_at).getHours().toString().padStart(2, '0');
      commitsByHour[hour] = (commitsByHour[hour] ?? 0) + 1;
    }

    // Peak hour
    let peakHour: string | null = null;
    let peakCount = 0;
    for (const [hour, count] of Object.entries(commitsByHour)) {
      if (count > peakCount) {
        peakCount = count;
        peakHour = hour;
      }
    }

    return { avgMinutes, peakHour, commitsByHour };
  }

  getWeeklyTrend(provider?: string): CommitWeeklyTrend {
    const db = getDb();
    const pf = commitFilter(provider);

    const thisWeek = db.prepare(`
      SELECT COUNT(*) as count FROM commits
      WHERE date >= date('now', 'weekday 0', '-6 days')${pf.clause}
    `).get(...pf.params) as { count: number };

    const lastWeek = db.prepare(`
      SELECT COUNT(*) as count FROM commits
      WHERE date >= date('now', 'weekday 0', '-13 days')
        AND date < date('now', 'weekday 0', '-6 days')${pf.clause}
    `).get(...pf.params) as { count: number };

    const pctChange = lastWeek.count > 0
      ? Math.round(((thisWeek.count - lastWeek.count) / lastWeek.count) * 100)
      : null;

    return {
      thisWeek: thisWeek.count,
      lastWeek: lastWeek.count,
      pctChange,
    };
  }

  /** Reset watermarks and re-scan all repos from scratch (up to COMMIT_BACKFILL_DAYS back). */
  async forceRescan(): Promise<void> {
    const db = getDb();
    db.prepare(`DELETE FROM tracked_repos`).run();
    await this.scanAll();
  }

  // --- Private helpers ---

  /** Resolve cwd to git repo root. Cached. */
  private async resolveRepoRoot(cwd: string): Promise<string | null> {
    if (this.repoRootCache.has(cwd)) {
      return this.repoRootCache.get(cwd)!;
    }

    try {
      const { stdout } = await execFileAsync(
        'git',
        ['rev-parse', '--show-toplevel'],
        { cwd, timeout: GIT_COMMAND_TIMEOUT_MS },
      );
      const root = stdout.trim();
      this.repoRootCache.set(cwd, root);
      return root;
    } catch {
      this.repoRootCache.set(cwd, null);
      return null;
    }
  }

  /** Get distinct tracked repo roots from all session cwds. */
  private async getTrackedRepos(): Promise<string[]> {
    const db = getDb();
    const rows = db.prepare(
      "SELECT DISTINCT cwd FROM sessions WHERE status != 'ended'",
    ).all() as { cwd: string }[];

    const repoRoots = new Set<string>();
    for (const row of rows) {
      const root = await this.resolveRepoRoot(row.cwd);
      if (root) repoRoots.add(root);
    }

    // Also include repos from tracked_repos (in case all sessions have ended)
    const tracked = db.prepare('SELECT repo_path FROM tracked_repos').all() as { repo_path: string }[];
    for (const t of tracked) {
      repoRoots.add(t.repo_path);
    }

    return [...repoRoots];
  }

  /**
   * Cheap change detector for the refs a scope reads: the default-branch tip,
   * or a digest of every ref tip (plus HEAD) when scanning all branches, so a
   * commit on a branch that is not checked out still triggers a scan.
   */
  private async gitScanKey(
    repoPath: string,
    mode: CommitScanMode,
    defaultBranch: string,
  ): Promise<string | null> {
    try {
      const args = mode === 'all' ? ['show-ref', '--head'] : ['rev-parse', defaultBranch];
      const { stdout } = await execFileAsync('git', args, {
        cwd: repoPath,
        timeout: GIT_COMMAND_TIMEOUT_MS,
        maxBuffer: 10 * 1024 * 1024,
      });
      const out = stdout.trim();
      if (!out) return null;
      return mode === 'all' ? createHash('sha1').update(out).digest('hex') : out;
    } catch {
      return null;
    }
  }

  /** Hashes reachable from `rev` committed after `after`, or null on git failure. */
  private async gitRevList(repoPath: string, after: string, rev: string): Promise<Set<string> | null> {
    try {
      const { stdout } = await execFileAsync(
        'git',
        ['rev-list', `--after=${after}`, rev],
        { cwd: repoPath, timeout: GIT_COMMAND_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 },
      );
      return new Set(stdout.split('\n').filter(Boolean));
    } catch {
      return null;
    }
  }

  /** Get user's git email for a repo. */
  private async gitConfigEmail(repoPath: string): Promise<string | null> {
    try {
      const { stdout } = await execFileAsync(
        'git',
        ['config', 'user.email'],
        { cwd: repoPath, timeout: GIT_COMMAND_TIMEOUT_MS },
      );
      return stdout.trim() || null;
    } catch {
      return null;
    }
  }

  /** Detect the default branch for a repo (main/master). Cached per repo. */
  private async getDefaultBranch(repoPath: string): Promise<string> {
    const cached = this.defaultBranchCache.get(repoPath);
    if (cached) return cached;

    // Try symbolic-ref to origin HEAD
    try {
      const { stdout } = await execFileAsync(
        'git',
        ['symbolic-ref', 'refs/remotes/origin/HEAD'],
        { cwd: repoPath, timeout: GIT_COMMAND_TIMEOUT_MS },
      );
      const branch = stdout.trim().replace('refs/remotes/origin/', '');
      if (branch) {
        this.defaultBranchCache.set(repoPath, branch);
        return branch;
      }
    } catch { /* fall through */ }

    // Fallback: try main, then master
    for (const candidate of ['main', 'master']) {
      try {
        await execFileAsync(
          'git',
          ['rev-parse', '--verify', candidate],
          { cwd: repoPath, timeout: GIT_COMMAND_TIMEOUT_MS },
        );
        this.defaultBranchCache.set(repoPath, candidate);
        return candidate;
      } catch { /* try next */ }
    }

    // Last resort: current HEAD
    this.defaultBranchCache.set(repoPath, 'HEAD');
    return 'HEAD';
  }

  /** Run git log over `revs` and parse output, or null on git failure. */
  private async gitLog(repoPath: string, after: string, revs: string[]): Promise<ParsedCommit[] | null> {
    try {
      const args = [
        'log',
        `--format=COMMIT_START%n%H%n%P%n%d%n%s%n%an%n%ae%n%aI%n%(trailers:key=Co-authored-by,valueonly)`,
        '--shortstat',
        `--after=${after}`,
        ...revs,
      ];

      const { stdout } = await execFileAsync(
        'git',
        args,
        { cwd: repoPath, timeout: GIT_COMMAND_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 },
      );
      return parseGitLogOutput(stdout);
    } catch {
      return null;
    }
  }

  private broadcastUpdate(): void {
    const wc = this.getWebContents();
    if (wc && !wc.isDestroyed()) {
      wc.send('commits:updated');
    }
  }
}
