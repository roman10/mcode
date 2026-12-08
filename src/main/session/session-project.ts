import { execFile } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Resolve a starting folder to its project. An empty path represents Unassigned. */
export async function resolveSessionProject(cwd: string): Promise<string> {
  const folder = await realpath(cwd).catch(() => '');
  if (!folder || !(await stat(folder).catch(() => null))?.isDirectory()) return '';

  try {
    // Git lists the main worktree first, including when run inside a linked
    // worktree outside the repo. NUL delimiters preserve unusual path names.
    const { stdout } = await execFileAsync('git', ['worktree', 'list', '--porcelain', '-z'], {
      cwd: folder,
      timeout: 3000,
    });
    const firstEntry = stdout.split('\0', 1)[0];
    if (firstEntry.startsWith('worktree ')) {
      const mainWorktree = firstEntry.slice('worktree '.length);
      return realpath(mainWorktree).catch(() => mainWorktree);
    }
  } catch {
    // Ordinary folders are projects too.
  }
  return folder;
}
