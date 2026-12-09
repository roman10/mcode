import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDb, resetDbForTest } from '../../../src/main/db';
import {
  detectAIAssisted,
  detectAIProvider,
  matchSessionForCommit,
} from '../../../src/main/trackers/commit-tracker';
import { extractCommandString } from '../../../src/main/hooks/hook-utils';

describe('detectAIProvider', () => {
  it('detects Claude from Claude co-author', () => {
    expect(detectAIProvider('Co-authored-by: Claude <noreply@anthropic.com>')).toBe('claude');
  });

  it('detects Claude from Anthropic co-author', () => {
    expect(detectAIProvider('Co-authored-by: helper <bot@anthropic.com>')).toBe('claude');
  });

  it('detects Codex from Codex co-author', () => {
    expect(detectAIProvider('Co-authored-by: Codex <noreply@openai.com>')).toBe('codex');
  });

  it('detects Codex from OpenAI co-author', () => {
    expect(detectAIProvider('Co-authored-by: agent <bot@openai.com>')).toBe('codex');
  });

  it('detects Copilot', () => {
    expect(detectAIProvider('GitHub Copilot <noreply@github.com>')).toBe('copilot');
  });

  it('detects Gemini', () => {
    expect(detectAIProvider('Co-authored-by: Gemini <noreply@google.com>')).toBe('gemini');
  });

  it('does not match generic Google co-author', () => {
    expect(detectAIProvider('Co-authored-by: John <john@google.com>')).toBeNull();
  });

  it('returns null for normal human co-authors', () => {
    expect(detectAIProvider('Co-authored-by: Jane Doe <jane@example.com>')).toBeNull();
  });

  it('returns null for empty string', () => {
    expect(detectAIProvider('')).toBeNull();
  });
});

describe('detectAIAssisted', () => {
  it('detects Claude and Anthropic co-authors', () => {
    expect(detectAIAssisted('Co-authored-by: Claude <noreply@anthropic.com>')).toBe(true);
    expect(detectAIAssisted('Co-authored-by: helper <bot@anthropic.com>')).toBe(true);
  });

  it('detects Codex and OpenAI co-authors', () => {
    expect(detectAIAssisted('Co-authored-by: Codex <noreply@openai.com>')).toBe(true);
    expect(detectAIAssisted('Co-authored-by: agent <bot@openai.com>')).toBe(true);
  });

  it('detects Copilot co-authors', () => {
    expect(detectAIAssisted('GitHub Copilot <noreply@github.com>')).toBe(true);
    expect(detectAIAssisted('copilot-bot')).toBe(true);
  });

  it('detects Gemini co-authors', () => {
    expect(detectAIAssisted('Co-authored-by: Gemini <noreply@google.com>')).toBe(true);
  });

  it('does not flag normal human co-authors', () => {
    expect(detectAIAssisted('Co-authored-by: Jane Doe <jane@example.com>')).toBe(false);
    expect(detectAIAssisted('')).toBe(false);
  });
});

describe('matchSessionForCommit', () => {
  const REPO = '/Users/me/proj';

  it('returns null on empty candidate set', () => {
    expect(matchSessionForCommit([], REPO, '2026-03-18T10:00:00Z')).toBeNull();
  });

  it('matches a session whose cwd equals the repo root', () => {
    const candidates = [
      { session_type: 'claude', cwd: REPO, started_at: '2026-03-18T09:00:00Z', ended_at: null },
    ];
    expect(matchSessionForCommit(candidates, REPO, '2026-03-18T10:00:00Z')).toBe('claude');
  });

  it('matches a session whose cwd is a subdir of the repo', () => {
    const candidates = [
      { session_type: 'codex', cwd: `${REPO}/src`, started_at: '2026-03-18T09:00:00Z', ended_at: null },
    ];
    expect(matchSessionForCommit(candidates, REPO, '2026-03-18T10:00:00Z')).toBe('codex');
  });

  it('rejects a session whose cwd is outside the repo (sibling prefix)', () => {
    // /Users/me/proj-other should not match /Users/me/proj
    const candidates = [
      { session_type: 'claude', cwd: '/Users/me/proj-other', started_at: '2026-03-18T09:00:00Z', ended_at: null },
    ];
    expect(matchSessionForCommit(candidates, REPO, '2026-03-18T10:00:00Z')).toBeNull();
  });

  it('rejects a session that started after the commit', () => {
    const candidates = [
      { session_type: 'claude', cwd: REPO, started_at: '2026-03-18T11:00:00Z', ended_at: null },
    ];
    expect(matchSessionForCommit(candidates, REPO, '2026-03-18T10:00:00Z')).toBeNull();
  });

  it('rejects a session that ended before the commit', () => {
    const candidates = [
      { session_type: 'claude', cwd: REPO, started_at: '2026-03-18T08:00:00Z', ended_at: '2026-03-18T09:00:00Z' },
    ];
    expect(matchSessionForCommit(candidates, REPO, '2026-03-18T10:00:00Z')).toBeNull();
  });

  it('accepts an open-ended session (ended_at = null) covering the commit', () => {
    const candidates = [
      { session_type: 'gemini', cwd: REPO, started_at: '2026-03-18T08:00:00Z', ended_at: null },
    ];
    expect(matchSessionForCommit(candidates, REPO, '2026-03-18T10:00:00Z')).toBe('gemini');
  });

  it('tiebreaks by shortest cwd (session closer to repo root wins)', () => {
    const candidates = [
      { session_type: 'codex', cwd: `${REPO}/deep/nested/dir`, started_at: '2026-03-18T09:00:00Z', ended_at: null },
      { session_type: 'claude', cwd: REPO, started_at: '2026-03-18T09:00:00Z', ended_at: null },
    ];
    expect(matchSessionForCommit(candidates, REPO, '2026-03-18T10:00:00Z')).toBe('claude');
  });

  it('with equal cwd lengths, prefers the most recent started_at', () => {
    // Order intentionally NOT DESC — the comparator should sort regardless of input order.
    const candidates = [
      { session_type: 'claude', cwd: REPO, started_at: '2026-03-18T09:00:00Z', ended_at: null },
      { session_type: 'codex', cwd: REPO, started_at: '2026-03-18T09:30:00Z', ended_at: null },
    ];
    expect(matchSessionForCommit(candidates, REPO, '2026-03-18T10:00:00Z')).toBe('codex');
  });
});

describe('extractCommandString', () => {
  it('extracts command from Claude-style input', () => {
    expect(extractCommandString({ command: 'git commit -m "test"' })).toBe('git commit -m "test"');
  });

  it('extracts input from alternative field name', () => {
    expect(extractCommandString({ input: 'git push' })).toBe('git push');
  });

  it('prefers command over input when both present', () => {
    expect(extractCommandString({ command: 'git status', input: 'git push' })).toBe('git status');
  });

  it('returns empty string for null', () => {
    expect(extractCommandString(null)).toBe('');
  });

  it('returns empty string for non-command input', () => {
    expect(extractCommandString({ file: 'test.ts', content: '...' })).toBe('');
  });

  it('returns empty string for empty object', () => {
    expect(extractCommandString({})).toBe('');
  });
});

describe('CommitTracker scanning', () => {
  // Minimal tracker: no window, no sessions; repo discovery is stubbed per test.
  async function makeTracker(): Promise<import('../../../src/main/trackers/commit-tracker').CommitTracker> {
    const { CommitTracker } = await import('../../../src/main/trackers/commit-tracker');
    return new CommitTracker({} as never, () => null);
  }

  it('concurrent scanAll calls share one in-flight scan instead of returning early', async () => {
    const tracker = await makeTracker();
    let release!: (repos: string[]) => void;
    const repos = vi
      .spyOn(tracker as unknown as { getTrackedRepos(): Promise<string[]> }, 'getTrackedRepos')
      .mockReturnValue(new Promise((r) => { release = r; }));
    const first = tracker.scanAll();
    const second = tracker.scanAll();
    let secondDone = false;
    void second.then(() => { secondDone = true; });
    await Promise.resolve();
    expect(secondDone).toBe(false); // waits for the in-flight scan
    release([]);
    await Promise.all([first, second]);
    expect(repos).toHaveBeenCalledTimes(1);
  });

  describe('commit scope setting', () => {
    beforeAll(() => resetDbForTest());
    afterAll(() => resetDbForTest());

    it('rescans when the commit scope preference changes, until stopped', async () => {
      const { setPreference } = await import('../../../src/main/preferences');
      const tracker = await makeTracker();
      const scan = vi.spyOn(tracker, 'scanAll').mockResolvedValue(undefined);
      tracker.start();
      scan.mockClear();

      setPreference('commitScanAllBranches', 'true');
      expect(scan).toHaveBeenCalledTimes(1);
      setPreference('viewMode', 'kanban');
      expect(scan).toHaveBeenCalledTimes(1);

      tracker.stop();
      setPreference('commitScanAllBranches', 'false');
      expect(scan).toHaveBeenCalledTimes(1);
    });
  });
});

describe('CommitTracker branch scope', () => {
  let repo: string;

  function git(...args: string[]): string {
    return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  }
  function commit(subject: string): void {
    writeFileSync(join(repo, `${subject}.txt`), subject);
    git('add', '.');
    git('commit', '-q', '-m', subject);
  }
  async function setup() {
    const { CommitTracker } = await import('../../../src/main/trackers/commit-tracker');
    const { setAppSetting } = await import('../../../src/main/preferences');
    // No start(): avoid timers and the preference listener; scans are driven explicitly.
    const tracker = new CommitTracker({} as never, () => null);
    const setScope = (all: boolean) => setAppSetting('commitScanAllBranches', all);
    const todayTotal = () => tracker.getDailyStats().total;
    return { tracker, setScope, todayTotal };
  }

  beforeEach(() => {
    resetDbForTest();
    // The unit-test SQLite instance outlives resetDbForTest: clear what we touch.
    getDb().exec(`DELETE FROM commits; DELETE FROM tracked_repos;
      DELETE FROM preferences WHERE key = 'commitScanAllBranches';`);
    repo = realpathSync(mkdtempSync(join(tmpdir(), 'mcode-commit-scope-')));
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    git('config', 'commit.gpgsign', 'false');
    commit('on-main');
    git('checkout', '-q', '-b', 'feature');
    commit('on-feature');
    git('checkout', '-q', 'main');
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
    getDb().exec(`DELETE FROM commits; DELETE FROM tracked_repos;
      DELETE FROM preferences WHERE key = 'commitScanAllBranches';`);
    resetDbForTest();
  });

  it('counts other branches after switching to all branches, and drops them after switching back', async () => {
    const { tracker, setScope, todayTotal } = await setup();

    setScope(false);
    await tracker.scanRepo(repo);
    expect(todayTotal()).toBe(1);

    // HEAD has not moved, but the scope did: the branch commit must now count.
    setScope(true);
    await tracker.scanRepo(repo);
    expect(todayTotal()).toBe(2);

    // Back to the main branch only: the feature commit stays stored but is not counted.
    setScope(false);
    expect(todayTotal()).toBe(1);
    await tracker.scanRepo(repo);
    expect(todayTotal()).toBe(1);
    expect(tracker.getHeatmap(tracker.getDailyStats().date, tracker.getDailyStats().date)[0].count).toBe(1);
  });

  it('picks up a new commit on another branch in all-branches mode while HEAD stays put', async () => {
    const { tracker, setScope, todayTotal } = await setup();
    setScope(true);
    await tracker.scanRepo(repo);
    expect(todayTotal()).toBe(2);

    git('checkout', '-q', 'feature');
    commit('second-feature');
    git('checkout', '-q', 'main');

    await tracker.scanRepo(repo);
    expect(todayTotal()).toBe(3);
  });

  it('reclassifies commits stored before scopes were tracked on the next main-branch scan', async () => {
    const { tracker, setScope, todayTotal } = await setup();
    setScope(true);
    await tracker.scanRepo(repo);
    // Simulate a pre-upgrade row: flagged as on the default branch, no scan mode recorded.
    getDb().prepare('UPDATE commits SET on_default_branch = 1').run();
    getDb().prepare('UPDATE tracked_repos SET scan_mode = NULL').run();

    setScope(false);
    await tracker.scanRepo(repo);
    expect(todayTotal()).toBe(1);
  });

  it('does not rescan an unchanged repo in the same scope', async () => {
    const { tracker, setScope } = await setup();
    setScope(true);
    expect(await tracker.scanRepo(repo)).toBe(2);
    const log = vi.spyOn(tracker as unknown as { gitLog: (...a: unknown[]) => unknown }, 'gitLog');
    expect(await tracker.scanRepo(repo)).toBe(0);
    expect(log).not.toHaveBeenCalled();
  });
});
