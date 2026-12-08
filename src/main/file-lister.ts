import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readFile, writeFile as fsWriteFile, stat } from 'node:fs/promises';
import { resolve, extname, basename } from 'node:path';
import fg from 'fast-glob';
import type { FileListResult, FileReadResult, FileSaveResult } from '../shared/types';

export type { FileListResult, FileReadResult };

const CACHE_TTL_MS = 30_000;
const MAX_FILES = 50_000;
const MAX_FILE_SIZE = 1_024 * 1_024; // 1 MB
const BINARY_CHECK_SIZE = 8_192;

function fileVersion(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const DEFAULT_IGNORE = [
  'node_modules/**',
  '.git/**',
  '.DS_Store',
  '*.lock',
  'dist/**',
  'build/**',
  'coverage/**',
  '.next/**',
  '.nuxt/**',
  '__pycache__/**',
  '*.pyc',
  '.venv/**',
  'vendor/**',
  '.cache/**',
  '.turbo/**',
];

// Map file extension to language identifier for CodeMirror
const EXT_TO_LANG: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.json': 'json',
  '.html': 'html',
  '.htm': 'html',
  '.css': 'css',
  '.scss': 'css',
  '.less': 'css',
  '.md': 'markdown',
  '.mdx': 'markdown',
  '.py': 'python',
  '.rs': 'rust',
  '.go': 'go',
  '.java': 'java',
  '.kt': 'kotlin',
  '.rb': 'ruby',
  '.php': 'php',
  '.swift': 'swift',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.hpp': 'cpp',
  '.cc': 'cpp',
  '.sql': 'sql',
  '.sh': 'shell',
  '.bash': 'shell',
  '.zsh': 'shell',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.toml': 'toml',
  '.xml': 'xml',
  '.svg': 'xml',
  '.vue': 'vue',
  '.lua': 'lua',
  '.r': 'r',
  '.R': 'r',
  '.scala': 'scala',
  '.clj': 'clojure',
  '.ex': 'elixir',
  '.exs': 'elixir',
  '.erl': 'erlang',
  '.hs': 'haskell',
  '.dart': 'dart',
  '.proto': 'protobuf',
  '.dockerfile': 'dockerfile',
  '.tf': 'hcl',
};

// Special filenames that have a known language
const FILENAME_TO_LANG: Record<string, string> = {
  Dockerfile: 'dockerfile',
  Makefile: 'shell',
  Rakefile: 'ruby',
  Gemfile: 'ruby',
  '.gitignore': 'shell',
  '.env': 'shell',
  '.bashrc': 'shell',
  '.zshrc': 'shell',
};

interface CacheEntry {
  files: string[];
  dirs: string[];
  isGitRepo: boolean;
  timestamp: number;
}

function inferLanguage(filePath: string): string {
  const name = basename(filePath);
  if (FILENAME_TO_LANG[name]) return FILENAME_TO_LANG[name];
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

export class FileLister {
  private pendingWrites = new Map<string, Promise<unknown>>();
  private cache = new Map<string, CacheEntry>();

  async listFiles(cwd: string): Promise<FileListResult> {
    const resolved = resolve(cwd);
    const cached = this.cache.get(resolved);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return { files: cached.files, dirs: cached.dirs, isGitRepo: cached.isGitRepo };
    }

    // Try git ls-files first
    try {
      const [gitFiles, dotFiles] = await Promise.all([
        this.gitListFiles(resolved),
        fg(['**/.*'], {
          cwd: resolved,
          ignore: DEFAULT_IGNORE,
          dot: true,
          onlyFiles: true,
          followSymbolicLinks: false,
        }),
      ]);
      // Merge: dotFiles adds gitignored dotfiles (e.g. .env.local); dedup tracked dotfiles
      const fileSet = new Set(gitFiles);
      for (const f of dotFiles) fileSet.add(f);
      const files = [...fileSet];
      const capped = files.slice(0, MAX_FILES);
      const dirs = this.extractDirectories(capped);
      const entry: CacheEntry = {
        files: capped,
        dirs,
        isGitRepo: true,
        timestamp: Date.now(),
      };
      this.cache.set(resolved, entry);
      return { files: capped, dirs, isGitRepo: true };
    } catch {
      // Not a git repo or git not available — fall back to fast-glob
    }

    const files = await fg('**/*', {
      cwd: resolved,
      ignore: DEFAULT_IGNORE,
      dot: true,
      onlyFiles: true,
      followSymbolicLinks: false,
    });

    const capped = files.slice(0, MAX_FILES);
    const dirs = this.extractDirectories(capped);
    const entry: CacheEntry = {
      files: capped,
      dirs,
      isGitRepo: false,
      timestamp: Date.now(),
    };
    this.cache.set(resolved, entry);
    return { files: capped, dirs, isGitRepo: false };
  }

  async readFile(cwd: string, relativePath: string): Promise<FileReadResult> {
    const resolved = this.resolveFile(cwd, relativePath);
    const info = await stat(resolved);
    if (info.size > MAX_FILE_SIZE) {
      return { isTooLarge: true };
    }

    const buffer = await readFile(resolved);
    if (isBinaryBuffer(buffer)) {
      return { isBinary: true };
    }

    return {
      content: buffer.toString('utf-8'),
      language: inferLanguage(relativePath),
      version: fileVersion(buffer),
    };
  }

  async writeFile(cwd: string, relativePath: string, content: string): Promise<void> {
    const resolved = this.resolveFile(cwd, relativePath);
    return this.queueWrite(resolved, () => fsWriteFile(resolved, content, 'utf-8'));
  }

  async saveFile(cwd: string, relativePath: string, content: string, expectedVersion: string): Promise<FileSaveResult> {
    const resolved = this.resolveFile(cwd, relativePath);
    return this.queueWrite(resolved, async () => {
      try {
        // Keep the checked file open for the write. An atomic replacement of its
        // pathname must never redirect this write to the replacement's inode.
        const file = await open(resolved, constants.O_RDWR | constants.O_NONBLOCK);
        try {
          const original = await file.stat({ bigint: true });
          if (!original.isFile() || original.size > MAX_FILE_SIZE) return { status: 'conflict' };

          // Read only the observed size. A later stat catches concurrent growth
          // or replacement; a bounded read also avoids allocating for huge edits.
          const bytes = Buffer.alloc(Number(original.size));
          let offset = 0;
          while (offset < bytes.length) {
            const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
            if (bytesRead === 0) return { status: 'conflict' };
            offset += bytesRead;
          }
          if (fileVersion(bytes) !== expectedVersion) return { status: 'conflict' };

          const current = await stat(resolved, { bigint: true });
          if (
            current.dev !== original.dev || current.ino !== original.ino ||
            current.size !== original.size || current.mtimeNs !== original.mtimeNs ||
            current.ctimeNs !== original.ctimeNs
          ) return { status: 'conflict' };

          const next = Buffer.from(content, 'utf-8');
          await file.writeFile(next);
          await file.truncate(next.length);

          const saved = await stat(resolved, { bigint: true });
          if (saved.dev !== original.dev || saved.ino !== original.ino) return { status: 'conflict' };
          return { status: 'saved', version: fileVersion(next) };
        } finally {
          await file.close();
        }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'EISDIR' || code === 'ENOTDIR') return { status: 'conflict' };
        throw error;
      }
    });
  }

  private resolveFile(cwd: string, relativePath: string): string {
    const resolvedCwd = resolve(cwd);
    const resolved = resolve(resolvedCwd, relativePath);
    const prefix = resolvedCwd.endsWith('/') ? resolvedCwd : resolvedCwd + '/';
    if (resolved === resolvedCwd || !resolved.startsWith(prefix)) {
      throw new Error('Path traversal detected');
    }
    return resolved;
  }

  private async queueWrite<T>(path: string, write: () => Promise<T>): Promise<T> {
    const previous = this.pendingWrites.get(path);
    const next = previous ? previous.catch(() => {}).then(write) : write();
    this.pendingWrites.set(path, next);
    try {
      return await next;
    } finally {
      if (this.pendingWrites.get(path) === next) this.pendingWrites.delete(path);
    }
  }

  invalidateCache(cwd: string): void {
    this.cache.delete(resolve(cwd));
  }

  private extractDirectories(files: string[]): string[] {
    const dirs = new Set<string>();
    for (const file of files) {
      let slash = file.indexOf('/');
      while (slash !== -1) {
        dirs.add(file.slice(0, slash + 1));
        slash = file.indexOf('/', slash + 1);
      }
    }
    return [...dirs].sort();
  }

  private gitListFiles(cwd: string): Promise<string[]> {
    return new Promise((ok, fail) => {
      execFile(
        'git',
        ['ls-files', '--cached', '--others', '--exclude-standard'],
        { cwd, maxBuffer: 10 * 1024 * 1024 },
        (error, stdout) => {
          if (error) {
            fail(error);
            return;
          }
          const files = stdout
            .split('\n')
            .filter((line) => line.length > 0);
          ok(files);
        },
      );
    });
  }
}
