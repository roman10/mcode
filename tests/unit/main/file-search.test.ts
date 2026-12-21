import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Lets a test pretend the OS account's home directory is a fixture dir while
// $HOME (os.homedir()) points elsewhere — as it does when mcode is launched
// from a session whose HOME is overridden for multi-account support.
const osOverride = vi.hoisted(() => ({ accountHome: null as string | null }));
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return {
    ...actual,
    userInfo: ((...args: Parameters<typeof actual.userInfo>) => {
      const info = actual.userInfo(...args);
      return osOverride.accountHome ? { ...info, homedir: osOverride.accountHome } : info;
    }) as typeof actual.userInfo,
  };
});

import { FileSearch } from '../../../src/main/file-search';
import type { SearchEvent } from '../../../src/shared/types';

describe('FileSearch ripgrep exit status', () => {
  let search: FileSearch;
  let cwd: string;

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'mcode-file-search-'));
    await writeFile(join(cwd, 'fixture.txt'), 'hello world\nhello again\n');
    search = new FileSearch();
  });

  afterEach(async () => {
    search.cancelAll();
    await rm(cwd, { recursive: true, force: true });
  });

  async function searchRegex(query: string, maxResults?: number): Promise<SearchEvent[]> {
    const events: SearchEvent[] = [];
    const result = Promise.withResolvers<SearchEvent[]>();
    const dispose = search.addListener((event) => {
      events.push(event);
      if (event.type !== 'progress') result.resolve(events);
    });
    try {
      await search.search({ id: 'test', query, isRegex: true, caseSensitive: true, cwds: [cwd], maxResults });
      return await result.promise;
    } finally {
      dispose();
    }
  }

  it('returns ripgrep’s regex diagnostic instead of a successful zero-match result', async () => {
    expect(await searchRegex('[')).toEqual([
      { type: 'error', searchId: 'test', message: expect.stringContaining('unclosed character class') },
    ]);
    expect(await searchRegex('absent')).toEqual([
      expect.objectContaining({ type: 'complete', totalMatches: 0, totalFiles: 0 }),
    ]);
  });

  it('keeps matches when a single file cannot be read (exit 2 without a diagnostic)', async () => {
    // ripgrep exits 2 if any file fails to open, e.g. one deleted by another
    // process mid-search. That must not throw away every other match.
    const locked = join(cwd, 'locked.txt');
    await writeFile(locked, 'hello locked\n');
    await chmod(locked, 0o000);
    try {
      const events = await searchRegex('hello');
      expect(events.at(-1)).toEqual(expect.objectContaining({ type: 'complete', totalMatches: 2, totalFiles: 1 }));
    } finally {
      await chmod(locked, 0o644);
    }
  });

  it('streams matches and treats the result limit as truncated success', async () => {
    expect(await searchRegex('hello', 1)).toEqual([
      expect.objectContaining({ type: 'progress', matches: [expect.objectContaining({ line: 1 })] }),
      expect.objectContaining({ type: 'complete', totalMatches: 1, totalFiles: 1, truncated: true }),
    ]);
  });

  it('suppresses the old search when cancelled during repository discovery and restarted with the same ID', async () => {
    const events: SearchEvent[] = [];
    const dispose = search.addListener((event) => events.push(event));
    try {
      const old = search.search({ id: 'test', query: '[', isRegex: true, caseSensitive: true, cwds: [cwd] });
      search.cancel('test');
      await Promise.all([old, searchRegex('hello')]);
      expect(events.map((event) => event.type)).toEqual(['progress', 'complete']);
    } finally {
      dispose();
    }
  });

  it('skips the OS account home directory even when $HOME is overridden', async () => {
    // The fixture dir stands in for the real home: searching it would mean a
    // recursive ripgrep over the user's entire home folder.
    osOverride.accountHome = cwd;
    try {
      expect(await searchRegex('hello')).toEqual([
        expect.objectContaining({ type: 'complete', totalMatches: 0, totalFiles: 0 }),
      ]);
    } finally {
      osOverride.accountHome = null;
    }
  });
});
