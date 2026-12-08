import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { resolveSessionProject } from '../../../src/main/session/session-project';

let root: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'mcode-project-')));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it('groups Git subfolders and external linked worktrees under the main repository', async () => {
  const repo = join(root, 'main repo');
  const worktree = join(root, 'linked worktree');
  await mkdir(repo);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  git('init');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgSign=false',
    'commit', '--allow-empty', '-m', 'Initial commit');
  git('worktree', 'add', '--detach', worktree);
  const subfolder = join(worktree, 'src');
  await mkdir(subfolder);

  expect(await resolveSessionProject(repo)).toBe(repo);
  expect(await resolveSessionProject(worktree)).toBe(repo);
  expect(await resolveSessionProject(subfolder)).toBe(repo);
});

it('uses a non-Git folder as its own project and leaves missing folders unassigned', async () => {
  const folder = join(root, 'plain folder');
  await mkdir(folder);
  expect(await resolveSessionProject(folder)).toBe(folder);
  expect(await resolveSessionProject(join(root, 'missing'))).toBe('');
});
