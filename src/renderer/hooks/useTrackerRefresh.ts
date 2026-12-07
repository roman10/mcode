import { useCallback, useEffect, useRef } from 'react';

/** Combine tracker notifications in a burst and allow one trailing refresh during a read. */
export function useTrackerRefresh(
  refresh: () => Promise<void>,
  includeCommits: boolean,
  enabled = true,
): () => void {
  const requestRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let dirty = false;
    let disposed = false;

    const schedule = (delay: number) => {
      if (disposed) return;
      dirty = true;
      if (running || timer !== undefined) return;
      timer = setTimeout(async () => {
        timer = undefined;
        dirty = false;
        running = true;
        try {
          await refresh();
        } catch (error) {
          console.error('Failed to refresh usage statistics:', error);
        } finally {
          running = false;
          if (dirty) schedule(100);
        }
      }, delay);
    };

    const request = () => schedule(100);
    requestRef.current = request;
    const offTokens = window.mcode.tokens.onUpdated(request);
    const offCommits = includeCommits ? window.mcode.commits.onUpdated(request) : undefined;
    schedule(0);
    return () => {
      disposed = true;
      requestRef.current = null;
      clearTimeout(timer);
      offTokens();
      offCommits?.();
    };
  }, [refresh, includeCommits, enabled]);

  return useCallback(() => requestRef.current?.(), []);
}
