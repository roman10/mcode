import { execFile } from 'node:child_process';
import { readFile, realpath } from 'node:fs/promises';
import { resolve, extname, relative } from 'node:path';
import { promisify } from 'node:util';
import type { WebContents } from 'electron';
import type { SessionManager } from './session/session-manager';
import type { GitChangedFile, GitFileStatus, GitStatusResult, GitDiffContent, GitDiffComparison, CommitGraphNode, CommitGraphResult, CommitFileEntry, HookEvent } from '../shared/types';
import { extractCommandString } from './hooks/hook-utils';

const execFileAsync = promisify(execFile);
const GIT_COMMAND_TIMEOUT_MS = 10_000;

// Git commands that can modify working tree or index status
const GIT_STATUS_KEYWORDS = [
  'commit', 'merge', 'cherry-pick', 'rebase',
  'add', 'checkout', 'reset', 'stash', 'restore',
  'revert', 'rm', 'mv', 'clean', 'apply', 'pull',
];
const BINARY_CHECK_SIZE = 8_192;

// Map file extension to language identifier for CodeMirror
const EXT_TO_LANG: Record<string, string> = {
  '.ts': 'typescript', '.tsx': 'typescript',
  '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.json': 'json', '.html': 'html', '.htm': 'html',
  '.css': 'css', '.scss': 'css', '.less': 'css',
  '.md': 'markdown', '.mdx': 'markdown',
  '.py': 'python', '.rs': 'rust', '.go': 'go',
  '.java': 'java', '.kt': 'kotlin', '.rb': 'ruby',
  '.php': 'php', '.swift': 'swift',
  '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.hpp': 'cpp', '.cc': 'cpp',
  '.sql': 'sql', '.sh': 'shell', '.bash': 'shell', '.zsh': 'shell',
  '.yaml': 'yaml', '.yml': 'yaml', '.toml': 'toml',
  '.xml': 'xml', '.svg': 'xml', '.vue': 'vue',
};

function inferLanguage(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  return EXT_TO_LANG[ext] ?? '';
}

function isBinaryBuffer(buffer: Buffer): boolean {
  const checkLen = Math.min(buffer.length, BINARY_CHECK_SIZE);
  for (let i = 0; i < checkLen; i++) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

function codeToStatus(code: string): GitFileStatus {
  switch (code) {
    case 'M': return 'modified';
    case 'A': return 'added';
    case 'D': return 'deleted';
    case 'R': return 'renamed';
    case 'C': return 'added';
    default: return 'modified';
  }
}

/**
 * Parse a porcelain v1 line into separate staged and unstaged entries.
 * A file can appear in both (e.g. "MM" — modified in index AND worktree).
 */
function parseStatusEntry(line: string, oldPath?: string): { staged: GitChangedFile | null; unstaged: GitChangedFile | null } {
  if (line.length < 4) return { staged: null, unstaged: null };

  const x = line[0]; // index status
  const y = line[1]; // worktree status
  const newPath = line.slice(3);

  // Untracked: both chars are '?'
  if (x === '?' && y === '?') {
    return { staged: null, unstaged: { path: newPath, status: 'untracked' } };
  }

  // Staged entry (from index column X)
  let staged: GitChangedFile | null = null;
  if (x !== ' ' && x !== '?') {
    staged = x === 'R'
      ? { path: newPath, status: 'renamed', oldPath }
      : { path: y === 'R' ? oldPath ?? newPath : newPath, status: codeToStatus(x) };
  }

  // Unstaged entry (from worktree column Y)
  let unstaged: GitChangedFile | null = null;
  if (y !== ' ' && y !== '?') {
    unstaged = y === 'R'
      ? { path: newPath, status: 'renamed', oldPath }
      : { path: newPath, status: codeToStatus(y) };
  }

  return { staged, unstaged };
}

export class GitChangesService {
  private sessionManager: SessionManager;
  private getWebContents: () => WebContents | null;
  private repoRootCache = new Map<string, string>();

  constructor(sessionManager: SessionManager, getWebContents: () => WebContents | null) {
    this.sessionManager = sessionManager;
    this.getWebContents = getWebContents;
  }

  /** Broadcast git status change to renderer when a hook event indicates a git command ran. */
  async onHookEvent(_sessionId: string, event: HookEvent): Promise<void> {
    if (event.hookEventName !== 'PostToolUse') return;

    const command = extractCommandString(event.toolInput);
    if (!command.includes('git')) return;
    const hasGitKeyword = GIT_STATUS_KEYWORDS.some((kw) => command.includes(kw));
    if (!hasGitKeyword) return;

    // Small delay to let git finish writing
    setTimeout(() => {
      this.broadcastStatusChanged();
    }, 500);
  }

  private broadcastStatusChanged(): void {
    const wc = this.getWebContents();
    if (wc && !wc.isDestroyed()) {
      wc.send('git:status-changed');
    }
  }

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
      return null;
    }
  }

  /** Get git status for a specific working directory. */
  async getStatus(cwd: string, reportError = false): Promise<GitStatusResult> {
    const repoRoot = await this.resolveRepoRoot(cwd);
    if (!repoRoot) {
      return { repoRoot: cwd, staged: [], unstaged: [] };
    }

    try {
      const { stdout } = await execFileAsync(
        'git',
        ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
        { cwd: repoRoot, timeout: GIT_COMMAND_TIMEOUT_MS },
      );

      const staged: GitChangedFile[] = [];
      const unstaged: GitChangedFile[] = [];
      const records = stdout.split('\0');
      for (let i = 0; i < records.length - 1; i++) {
        const entry = records[i];
        // In porcelain -z format a rename/copy lists destination, then source.
        const hasSource = /^[RC]|^.[RC]/.test(entry);
        const parsed = parseStatusEntry(entry, hasSource ? records[++i] : undefined);
        if (parsed.staged) staged.push(parsed.staged);
        if (parsed.unstaged) unstaged.push(parsed.unstaged);
      }

      return { repoRoot, staged, unstaged };
    } catch (error) {
      if (reportError) throw error;
      return { repoRoot, staged: [], unstaged: [] };
    }
  }

  /** Get diff content (original + modified) for a specific file.
   *  filePath can be absolute or relative to cwd. */
  async getDiffContent(
    cwd: string,
    filePath: string,
    comparison?: GitDiffComparison,
    oldPath?: string,
  ): Promise<GitDiffContent> {
    const absolutePath = resolve(cwd, filePath);
    const language = inferLanguage(absolutePath);
    const repoRoot = await this.resolveRepoRoot(cwd);
    if (!repoRoot) {
      return { binary: false, originalContent: '', modifiedContent: '', language };
    }
    // Git canonicalizes its root, while file tiles may retain a symlinked cwd.
    const candidate = absolutePath.startsWith(repoRoot + '/')
      ? absolutePath
      : resolve(await realpath(cwd), relative(resolve(cwd), absolutePath));
    const relativePath = relative(repoRoot, candidate);
    const originalPath = oldPath ?? relativePath;

    const originalRevision = comparison === 'unstaged'
      ? `:${originalPath}`
      : `HEAD:${originalPath}`;
    const [original, modified] = await Promise.all([
      this.readGitBlob(repoRoot, originalRevision),
      comparison === 'staged'
        ? this.readGitBlob(repoRoot, `:${relativePath}`)
        : readFile(absolutePath).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
            return Buffer.alloc(0);
          }),
    ]);
    return this.toDiffContent(original, modified, language);
  }

  private async readGitBlob(repoRoot: string, object: string): Promise<Buffer> {
    try {
      const { stdout } = await execFileAsync('git', ['show', object], {
        cwd: repoRoot, encoding: 'buffer', timeout: GIT_COMMAND_TIMEOUT_MS, maxBuffer: 5 * 1024 * 1024,
      });
      return stdout;
    } catch (error) {
      // Missing source objects are expected for adds, deletes and unborn HEAD.
      if ((error as { code?: unknown }).code !== 128) throw error;
      return Buffer.alloc(0);
    }
  }

  private toDiffContent(original: Buffer, modified: Buffer, language: string): GitDiffContent {
    if (isBinaryBuffer(original) || isBinaryBuffer(modified)) return { binary: true };
    return {
      binary: false,
      originalContent: original.toString('utf-8'),
      modifiedContent: modified.toString('utf-8'),
      language,
    };
  }

  /** Get statuses for all unique session repos. Optionally include clean repos. */
  async getAllStatuses(includeClean = false): Promise<GitStatusResult[]> {
    const repos = await this.getTrackedRepos();
    const statuses = await Promise.all(repos.map((repo) => this.getStatus(repo, includeClean)));
    return includeClean ? statuses : statuses.filter(({ staged, unstaged }) => staged.length + unstaged.length > 0);
  }

  /** Get distinct tracked repo roots from all session cwds. */
  async getTrackedRepos(): Promise<string[]> {
    const cwds = this.sessionManager.getDistinctSessionCwds();
    const repos = new Set<string>();

    for (const cwd of cwds) {
      const repoRoot = await this.resolveRepoRoot(cwd);
      if (repoRoot) repos.add(repoRoot);
    }

    return [...repos];
  }

  /** Stage a specific file. */
  async stageFile(repoRoot: string, filePath: string): Promise<void> {
    await execFileAsync('git', ['add', '--', filePath], { cwd: repoRoot, timeout: GIT_COMMAND_TIMEOUT_MS });
  }

  /** Unstage a specific file (move from index back to working tree). */
  async unstageFile(repoRoot: string, filePath: string): Promise<void> {
    try {
      await execFileAsync('git', ['restore', '--staged', '--', filePath], { cwd: repoRoot, timeout: GIT_COMMAND_TIMEOUT_MS });
    } catch (err) {
      // Only fall back to `git rm --cached` when HEAD doesn't exist (fresh repo with no commits)
      const stderr = (err as { stderr?: string }).stderr ?? '';
      if (!stderr.includes('HEAD')) throw err;
      await execFileAsync('git', ['rm', '--cached', '--', filePath], { cwd: repoRoot, timeout: GIT_COMMAND_TIMEOUT_MS });
    }
  }

  /** Discard working tree changes for a file. For untracked files, deletes them. */
  async discardFile(repoRoot: string, filePath: string, isUntracked: boolean): Promise<void> {
    if (isUntracked) {
      await execFileAsync('git', ['clean', '-f', '--', filePath], { cwd: repoRoot, timeout: GIT_COMMAND_TIMEOUT_MS });
    } else {
      await execFileAsync('git', ['restore', '--', filePath], { cwd: repoRoot, timeout: GIT_COMMAND_TIMEOUT_MS });
    }
  }

  /** Stage all changes in the repo. */
  async stageAll(repoRoot: string): Promise<void> {
    await execFileAsync('git', ['add', '-A'], { cwd: repoRoot, timeout: GIT_COMMAND_TIMEOUT_MS });
  }

  /** Unstage all staged changes in the repo. */
  async unstageAll(repoRoot: string): Promise<void> {
    try {
      await execFileAsync('git', ['restore', '--staged', '.'], { cwd: repoRoot, timeout: GIT_COMMAND_TIMEOUT_MS });
    } catch (err) {
      // Only fall back to `git rm --cached` when HEAD doesn't exist (fresh repo with no commits)
      const stderr = (err as { stderr?: string }).stderr ?? '';
      if (!stderr.includes('HEAD')) throw err;
      await execFileAsync('git', ['rm', '--cached', '-r', '.'], { cwd: repoRoot, timeout: GIT_COMMAND_TIMEOUT_MS });
    }
  }

  /** Discard all tracked file changes in the repo (does not delete untracked files). */
  async discardAll(repoRoot: string): Promise<void> {
    await execFileAsync('git', ['restore', '.'], { cwd: repoRoot, timeout: GIT_COMMAND_TIMEOUT_MS });
  }

  /** Get diff content showing HEAD vs index (staged content) for a specific file. */
  async getStagedDiffContent(cwd: string, filePath: string): Promise<GitDiffContent> {
    return this.getDiffContent(cwd, filePath, 'staged');
  }

  /** Get commit graph log for a repo. Runs git log with topology info. */
  async getGraphLog(repoPath: string, limit = 50, offset = 0): Promise<CommitGraphResult> {
    try {
      // Use newline-separated fields with a record separator to avoid delimiter conflicts
      const SEP = 'GRAPH_RECORD';
      const { stdout } = await execFileAsync(
        'git',
        [
          'log',
          '--all',
          '--topo-order',
          `--format=${SEP}%n%H%n%P%n%h%n%s%n%an%n%ae%n%aI%n%d`,
          `--skip=${offset}`,
          `-n`, `${limit + 1}`,
        ],
        { cwd: repoPath, timeout: GIT_COMMAND_TIMEOUT_MS, maxBuffer: 5 * 1024 * 1024 },
      );

      const blocks = stdout.split(SEP + '\n').filter(Boolean);
      const hasMore = blocks.length > limit;
      const commitBlocks = hasMore ? blocks.slice(0, limit) : blocks;

      const commits: CommitGraphNode[] = [];
      for (const block of commitBlocks) {
        const lines = block.split('\n');
        if (lines.length < 8) continue;

        const hash = lines[0]?.trim() ?? '';
        if (!hash || hash.length < 7) continue;

        const parentStr = lines[1]?.trim() ?? '';
        const shortHash = lines[2]?.trim() ?? '';
        const message = lines[3] ?? '';
        const authorName = lines[4] ?? '';
        const authorEmail = lines[5] ?? '';
        const committedAt = lines[6] ?? '';
        const refsRaw = lines[7]?.trim() ?? '';

        const parents = parentStr ? parentStr.split(' ').filter(Boolean) : [];
        const refs = parseRefs(refsRaw);

        commits.push({
          hash,
          shortHash,
          parents,
          message,
          authorName,
          authorEmail,
          committedAt,
          refs,
          isClaudeAssisted: false,
          filesChanged: null,
          insertions: null,
          deletions: null,
        });
      }

      return { repoRoot: repoPath, commits, hasMore };
    } catch {
      return { repoRoot: repoPath, commits: [], hasMore: false };
    }
  }

  /** Get list of files changed in a specific commit. */
  async getCommitFiles(repoPath: string, commitHash: string): Promise<CommitFileEntry[]> {
    try {
      // Use diff-tree for the commit's changes; handle root commit (no parent)
      const { stdout } = await execFileAsync(
        'git',
        ['diff-tree', '--no-commit-id', '-r', '--numstat', '--diff-filter=ADMR', '-z', commitHash],
        { cwd: repoPath, timeout: GIT_COMMAND_TIMEOUT_MS, maxBuffer: 5 * 1024 * 1024 },
      );

      // Also get the status letters
      const { stdout: statusOut } = await execFileAsync(
        'git',
        ['diff-tree', '--no-commit-id', '-r', '--name-status', commitHash],
        { cwd: repoPath, timeout: GIT_COMMAND_TIMEOUT_MS, maxBuffer: 5 * 1024 * 1024 },
      );

      // Parse status output: each line is "STATUS\tPATH"
      const statusMap = new Map<string, 'A' | 'M' | 'D' | 'R'>();
      for (const line of statusOut.split('\n')) {
        if (!line) continue;
        const tab = line.indexOf('\t');
        if (tab < 0) continue;
        const code = line[0] as 'A' | 'M' | 'D' | 'R';
        const path = line.slice(tab + 1);
        statusMap.set(path, code);
      }

      // Parse numstat output (null-separated when using -z): "insertions\tdeletions\tpath\0"
      const entries: CommitFileEntry[] = [];
      const parts = stdout.split('\0').filter(Boolean);
      for (const part of parts) {
        const fields = part.split('\t');
        if (fields.length < 3) continue;
        const ins = fields[0] === '-' ? 0 : parseInt(fields[0], 10);
        const del = fields[1] === '-' ? 0 : parseInt(fields[1], 10);
        const path = fields[2];
        entries.push({
          path,
          status: statusMap.get(path) ?? 'M',
          insertions: ins,
          deletions: del,
        });
      }

      return entries;
    } catch {
      return [];
    }
  }

  /** Get diff content for a specific file at a specific commit. */
  async getCommitFileDiff(repoPath: string, commitHash: string, filePath: string): Promise<GitDiffContent> {
    const language = inferLanguage(filePath);

    // Get content at commit (after)
    let modifiedContent = '';
    try {
      const { stdout } = await execFileAsync(
        'git',
        ['show', `${commitHash}:${filePath}`],
        { cwd: repoPath, timeout: GIT_COMMAND_TIMEOUT_MS, maxBuffer: 5 * 1024 * 1024 },
      );
      modifiedContent = stdout;
    } catch {
      // File was deleted in this commit
    }

    // Get content at parent (before)
    let originalContent = '';
    try {
      const { stdout } = await execFileAsync(
        'git',
        ['show', `${commitHash}~1:${filePath}`],
        { cwd: repoPath, timeout: GIT_COMMAND_TIMEOUT_MS, maxBuffer: 5 * 1024 * 1024 },
      );
      originalContent = stdout;
    } catch {
      // File was added in this commit (no parent version)
    }

    // Check for binary content
    const check = modifiedContent || originalContent;
    if (check && isBinaryBuffer(Buffer.from(check.slice(0, BINARY_CHECK_SIZE)))) {
      return { binary: true };
    }

    return { binary: false, originalContent, modifiedContent, language };
  }
}

/** Parse git decoration string like " (HEAD -> main, origin/main, tag: v1.0)" into ref names. */
function parseRefs(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  // Remove outer parens: " (HEAD -> main, origin/main)" → "HEAD -> main, origin/main"
  const inner = trimmed.replace(/^\(/, '').replace(/\)$/, '').trim();
  if (!inner) return [];

  return inner.split(',').map((ref) => {
    let r = ref.trim();
    // "HEAD -> main" → "main"
    const arrow = r.indexOf(' -> ');
    if (arrow >= 0) r = r.slice(arrow + 4);
    // "tag: v1.0" → "v1.0"
    if (r.startsWith('tag: ')) r = r.slice(5);
    return r.trim();
  }).filter(Boolean);
}
