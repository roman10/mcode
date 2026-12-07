import { useEffect, useMemo, useRef, useState } from 'react';
import { FILE_RESULT_LIMIT, rankFiles, type FileMatch } from './file-ranking';
import type { FileEntry } from './file-entry-dedup';

const WORKER_THRESHOLD = 5_000;

export function useFileMatches(entries: FileEntry[], query: string) {
  const paths = useMemo(() => entries.map((entry) => entry.path), [entries]);
  const search = useRef<((query: string) => void) | null>(null);
  const [failedIndex, setFailedIndex] = useState<string[] | null>(null);
  const [result, setResult] = useState<{
    paths: string[];
    query: string;
    matches: FileMatch[];
  } | null>(null);
  const useWorker = paths.length >= WORKER_THRESHOLD && failedIndex !== paths;

  useEffect(() => {
    if (!useWorker) return;
    let worker: Worker;
    try {
      worker = new Worker(new URL('./file-search.worker.ts', import.meta.url), { type: 'module' });
      worker.postMessage(paths);
    } catch {
      setFailedIndex(paths);
      return;
    }

    // Keep at most one search in flight. Fast typing replaces the queued query.
    let pending: string | null = null;
    let latest = '';
    const submit = (value: string) => {
      latest = value;
      if (pending !== null || !value.trim()) return;
      pending = value;
      worker.postMessage(value);
    };
    worker.onmessage = ({ data }: MessageEvent<FileMatch[]>) => {
      const completed = pending;
      pending = null;
      if (completed === latest) setResult({ paths, query: latest, matches: data });
      else submit(latest);
    };
    worker.onerror = () => setFailedIndex(paths);
    search.current = submit;
    return () => {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      search.current = null;
    };
  }, [paths, useWorker]);

  useEffect(() => { search.current?.(query); }, [query, paths, useWorker]);

  return useMemo(() => {
    if (!query.trim()) return entries.slice(0, FILE_RESULT_LIMIT).map(entry => ({ ...entry, ranges: null }));
    const matches = useWorker
      ? (result?.paths === paths && result.query === query ? result.matches : null)
      : rankFiles(paths, query);
    return matches?.map(({ index, ranges }) => ({ ...entries[index], ranges })) ?? null;
  }, [entries, paths, query, result, useWorker]);
}
