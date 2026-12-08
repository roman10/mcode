import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { GitChangesService } from '../../../src/main/git-changes';
import { SessionManager } from '../../../src/main/session/session-manager';
import { getDb, resetDbForTest } from '../../../src/main/db';

describe('Git review comparisons', () => {
  let temp: string;
  let repo: string;
  let service: GitChangesService;

  function git(cwd: string, ...args: string[]): void {
    execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args], { cwd });
  }

  async function initRepo(path: string): Promise<void> {
    await mkdir(path);
    git(path, 'init', '-q');
    await writeFile(join(path, 'example file.txt'), 'committed\n');
    git(path, 'add', '.');
    git(path, 'commit', '-qm', 'fixture');
  }

  beforeEach(async () => {
    resetDbForTest();
    temp = await realpath(await mkdtemp(join(tmpdir(), 'mcode-git-review-')));
    repo = join(temp, 'repo');
    await initRepo(repo);
    service = new GitChangesService(new SessionManager({ on: vi.fn() } as never, () => null, () => ({ state: 'initializing', port: null, warning: null }), {} as never), () => null);
  });

  afterEach(async () => {
    resetDbForTest();
    await rm(temp, { recursive: true, force: true });
  });

  it('reviews both sides of a partially staged file and preserves the legacy comparison', async () => {
    const relative = 'example file.txt';
    const path = join(repo, relative);
    await writeFile(path, 'in the index\n');
    git(repo, 'add', relative);
    await writeFile(path, 'committed\n');
    expect(await service.getStatus(repo)).toMatchObject({
      staged: [{ path: relative, status: 'modified' }],
      unstaged: [{ path: relative, status: 'modified' }],
    });
    expect(await service.getDiffContent(repo, path, 'staged')).toMatchObject({
      originalContent: 'committed\n', modifiedContent: 'in the index\n',
    });
    expect(await service.getDiffContent(repo, path, 'unstaged')).toMatchObject({
      originalContent: 'in the index\n', modifiedContent: 'committed\n',
    });
    expect(await service.getDiffContent(repo, path)).toMatchObject({
      originalContent: 'committed\n', modifiedContent: 'committed\n',
    });
  });

  it('uses the previous path for staged renames and handles untracked files inside new folders', async () => {
    const original = 'example file.txt';
    const renamed = 'nested name.txt';
    git(repo, 'mv', original, renamed);
    await mkdir(join(repo, 'new folder'));
    await writeFile(join(repo, 'new folder', 'file.txt'), 'untracked\n');
    expect(await service.getStatus(repo)).toMatchObject({
      staged: [{ path: renamed, status: 'renamed', oldPath: original }],
      unstaged: [{ path: 'new folder/file.txt', status: 'untracked' }],
    });
    expect(await service.getDiffContent(repo, renamed, 'staged', original)).toMatchObject({
      originalContent: 'committed\n', modifiedContent: 'committed\n',
    });
    expect(await service.getDiffContent(repo, 'new folder/file.txt', 'unstaged')).toMatchObject({
      originalContent: '', modifiedContent: 'untracked\n',
    });
  });

  it('includes Codex and terminal repositories and distinguishes clean repositories from no repositories', async () => {
    const terminalRepo = join(temp, 'terminal');
    const subdir = join(repo, 'subdir');
    await initRepo(terminalRepo);
    await mkdir(subdir);
    expect(await service.getAllStatuses(true)).toEqual([]);

    const insert = getDb().prepare(
      "INSERT INTO sessions (session_id, label, cwd, status, started_at, session_type) VALUES (?, ?, ?, 'idle', ?, ?)",
    );
    for (const [id, cwd, type] of [
      ['codex', repo, 'codex'], ['same-repo', subdir, 'codex'], ['terminal', terminalRepo, 'terminal'],
    ]) {
      insert.run(id, id, cwd, '2026-01-01T00:00:00Z', type);
    }
    await writeFile(join(terminalRepo, 'example file.txt'), 'local terminal edit\n');
    expect(await service.getTrackedRepos()).toEqual([repo, terminalRepo]);
    expect(await service.getAllStatuses(true)).toMatchObject([
      { repoRoot: repo, staged: [], unstaged: [] },
      { repoRoot: terminalRepo, unstaged: [{ path: 'example file.txt' }] },
    ]);
    expect(await service.getAllStatuses()).toMatchObject([{ repoRoot: terminalRepo }]);
  });
});
