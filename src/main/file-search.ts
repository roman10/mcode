import { spawn, execFile } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { promisify } from 'node:util';
import { basename } from 'node:path';
import { createInterface } from 'node:readline';
import type { FileSearchMatch, FileSearchRequest, SearchEvent } from '../shared/types';

const execFileAsync = promisify(execFile);
const GIT_COMMAND_TIMEOUT_MS = 5_000;
const BATCH_INTERVAL_MS = 50;
const DEFAULT_MAX_RESULTS = 500;
const MAX_COUNT_PER_FILE = 100;
const MAX_ERROR_LENGTH = 8_192;

/** Resolve the ripgrep binary path, handling asar-unpacked in packaged builds. */
function resolveRgPath(): string | null {
  try {
    const raw: string = require('@vscode/ripgrep').rgPath;
    const resolved = raw.replace('app.asar', 'app.asar.unpacked');
    return existsSync(resolved) ? resolved : null;
  } catch {
    // Fall back to system rg if @vscode/ripgrep is not available
    return null;
  }
}

/** Find ripgrep: prefer bundled, fall back to system PATH. */
function findRgPath(): string {
  const bundled = resolveRgPath();
  if (bundled) return bundled;
  return 'rg'; // rely on system PATH
}

/**
 * Home directories never to search recursively: $HOME and the OS account's
 * home. They differ when mcode is launched from a shell whose HOME is
 * overridden (e.g. a multi-account agent session), and a search rooted at the
 * real home would crawl the user's entire home folder.
 */
function homeDirectories(): Set<string> {
  const homes = new Set([homedir()]);
  try {
    homes.add(userInfo().homedir);
  } catch {
    // userInfo() throws when the uid has no passwd entry; $HOME is all we have.
  }
  return homes;
}

export class FileSearch {
  private rgPath: string;
  private activeSearches = new Map<string, ChildProcess[]>();
  private repoRootCache = new Map<string, string>();
  private listeners = new Set<(event: SearchEvent) => void>();

  constructor() {
    this.rgPath = findRgPath();
  }

  /** Add a listener for search events. Returns a dispose function. */
  addListener(listener: (event: SearchEvent) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Start a search. Returns the search ID. */
  async search(request: FileSearchRequest): Promise<string> {
    const { id: searchId, query, isRegex, caseSensitive, cwds, maxResults = DEFAULT_MAX_RESULTS } = request;

    // Cancel any existing search with this ID
    this.cancel(searchId);

    if (!query) {
      this.emit({ type: 'complete', searchId, totalMatches: 0, totalFiles: 0, truncated: false, durationMs: 0 });
      return searchId;
    }

    const startTime = Date.now();
    const processes: ChildProcess[] = [];
    this.activeSearches.set(searchId, processes);
    const isActive = (): boolean => this.activeSearches.get(searchId) === processes;

    const fail = (message: string): void => {
      if (!isActive()) return;
      this.cancel(searchId);
      this.emit({ type: 'error', searchId, message });
    };

    // Filter out overly broad directories (e.g. home dir from auth terminal sessions)
    const homes = homeDirectories();
    const filteredCwds = cwds.filter((cwd) => !homes.has(cwd) && existsSync(cwd));

    // Deduplicate cwds by git root
    const repoRoots = await this.deduplicateByGitRoot(filteredCwds);
    if (!isActive()) return searchId;
    if (repoRoots.length === 0) {
      this.activeSearches.delete(searchId);
      this.emit({ type: 'complete', searchId, totalMatches: 0, totalFiles: 0, truncated: false, durationMs: 0 });
      return searchId;
    }

    const args = this.buildRgArgs(query, isRegex, caseSensitive);
    let totalMatches = 0;
    let totalFiles = 0;
    let truncated = false;
    let completedCount = 0;

    const checkAllDone = (): void => {
      completedCount++;
      if (completedCount === repoRoots.length) {
        this.activeSearches.delete(searchId);
        this.emit({
          type: 'complete',
          searchId,
          totalMatches,
          totalFiles,
          truncated,
          durationMs: Date.now() - startTime,
        });
      }
    };

    for (const { root, name } of repoRoots) {
      const child = spawn(this.rgPath, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
      processes.push(child);

      // Drain stderr so ripgrep can exit even if diagnostics exceed the pipe buffer.
      let stderr = '';
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        stderr += chunk.slice(0, MAX_ERROR_LENGTH - stderr.length);
      });

      // Parse NDJSON output, batch results
      const rl = createInterface({ input: child.stdout! });
      let batch: FileSearchMatch[] = [];
      let batchTimer: ReturnType<typeof setTimeout> | null = null;
      const filesInRepo = new Set<string>();

      const flushBatch = (): void => {
        if (!isActive() || batch.length === 0) return;
        const toSend = batch;
        batch = [];
        batchTimer = null;
        this.emit({ type: 'progress', searchId, repoPath: root, repoName: name, matches: toSend });
      };

      rl.on('line', (line) => {
        if (!isActive()) return;
        if (totalMatches >= maxResults) {
          truncated = true;
          child.kill();
          return;
        }

        try {
          const obj = JSON.parse(line);
          if (obj.type === 'match') {
            const match = this.parseRgMatch(obj);
            if (match) {
              batch.push(match);
              totalMatches++;
              filesInRepo.add(match.path);
              if (!batchTimer) {
                batchTimer = setTimeout(flushBatch, BATCH_INTERVAL_MS);
              }
            }
          }
        } catch {
          // Skip malformed lines
        }
      });

      child.on('close', (code, signal) => {
        if (batchTimer) clearTimeout(batchTimer);
        if (!isActive()) return;

        // ripgrep exits with 1 for a valid search with no matches. Killed
        // processes here were stopped by the result cap. Exit 2 with empty
        // stderr means only per-file open/read errors (silenced by
        // --no-messages), e.g. a file deleted mid-search: keep the matches.
        const fileErrorsOnly = code === 2 && stderr.trim() === '';
        if (!child.killed && code !== 0 && code !== 1 && !fileErrorsOnly) {
          fail(stderr.trim() || `ripgrep exited with ${signal ?? `code ${code}`}.`);
          return;
        }

        flushBatch();
        if (!isActive()) return;
        totalFiles += filesInRepo.size;
        checkAllDone();
      });

      child.on('error', (err) => {
        const code = (err as NodeJS.ErrnoException).code;
        const message = code === 'ENOENT' && this.rgPath === 'rg'
          ? 'ripgrep (rg) not found. Install with: brew install ripgrep'
          : err.message;
        fail(message);
      });
    }

    return searchId;
  }

  /** Cancel an active search. */
  cancel(searchId: string): void {
    const processes = this.activeSearches.get(searchId);
    if (!processes) return;
    this.activeSearches.delete(searchId);
    for (const child of processes) {
      if (child.exitCode === null && child.signalCode === null && !child.killed) child.kill();
    }
  }

  /** Cancel all active searches (e.g., on app quit). */
  cancelAll(): void {
    for (const [id] of this.activeSearches) {
      this.cancel(id);
    }
  }

  private emit(event: SearchEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private buildRgArgs(query: string, isRegex: boolean, caseSensitive: boolean): string[] {
    const args = [
      '--json',
      '--line-number',
      '--column',
      '--max-filesize', '1M',
      '--max-count', String(MAX_COUNT_PER_FILE),
      '--hidden',
      // Silence per-file open/read errors so they leave stderr empty; query
      // errors (e.g. a bad regex) are still reported there.
      '--no-messages',
    ];
    if (!caseSensitive) args.push('-i');
    if (isRegex) {
      args.push('-e', query);
    } else {
      args.push('-F', '--', query);
    }
    args.push('.'); // search from cwd root
    return args;
  }

  private parseRgMatch(obj: RgMatchMessage): FileSearchMatch | null {
    try {
      const path: string = obj.data.path.text;
      const lineNumber: number = obj.data.line_number;
      const lineText: string = obj.data.lines.text.replace(/\n$/, '');
      const submatches = obj.data.submatches;
      if (!submatches || submatches.length === 0) return null;
      const firstMatch = submatches[0];
      return {
        path,
        line: lineNumber,
        column: firstMatch.start + 1, // 1-based
        matchLength: firstMatch.end - firstMatch.start,
        lineContent: lineText,
      };
    } catch {
      return null;
    }
  }

  /** Deduplicate cwds to unique git roots. Non-git dirs searched directly. */
  private async deduplicateByGitRoot(cwds: string[]): Promise<{ root: string; name: string }[]> {
    const seen = new Map<string, string>(); // root → name
    for (const cwd of cwds) {
      const root = await this.getGitRoot(cwd);
      if (!seen.has(root)) {
        seen.set(root, basename(root));
      }
    }
    return [...seen.entries()].map(([root, name]) => ({ root, name }));
  }

  /** Resolve the git root for a directory, or return the directory itself for non-git dirs. */
  private async getGitRoot(cwd: string): Promise<string> {
    const cached = this.repoRootCache.get(cwd);
    if (cached !== undefined) return cached;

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
      this.repoRootCache.set(cwd, cwd);
      return cwd;
    }
  }
}

// --- Ripgrep JSON types (subset we parse) ---

interface RgMatchMessage {
  type: 'match';
  data: {
    path: { text: string };
    lines: { text: string };
    line_number: number;
    submatches: Array<{ start: number; end: number }>;
  };
}
