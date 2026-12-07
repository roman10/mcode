// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useFileMatches } from '../../../../src/renderer/components/CommandPalette/use-file-matches';

class MockWorker {
  postMessage = vi.fn();
  terminate = vi.fn();
  onmessage: ((message: { data: { index: number; ranges: number[] }[] }) => void) | null = null;
  onerror: (() => void) | null = null;
}

const entries = Array.from({ length: 5_000 }, (_, i) => ({
  path: 'module-' + i + '.ts', cwd: '/demo', repo: 'demo',
}));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('indexes once and skips superseded queries, including their selectable results', () => {
  const worker = new MockWorker();
  vi.stubGlobal('Worker', class { constructor() { return worker; } });
  const { result, rerender, unmount } = renderHook((query) => useFileMatches(entries, query), {
    initialProps: 'module',
  });
  rerender('module-1');
  rerender('module-17');
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
  act(() => worker.onmessage?.({ data: [{ index: 1, ranges: [0, 6] }] }));
  expect(result.current).toBeNull();
  expect(worker.postMessage).toHaveBeenLastCalledWith('module-17');
  act(() => worker.onmessage?.({ data: [{ index: 17, ranges: [0, 9] }] }));
  expect(result.current?.[0]).toEqual({ ...entries[17], ranges: [0, 9] });
  rerender('');
  expect(result.current).toHaveLength(50);
  unmount();
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it('retains fuzzy search when a worker fails to load', () => {
  const worker = new MockWorker();
  vi.stubGlobal('Worker', class { constructor() { return worker; } });
  const { result } = renderHook(() => useFileMatches(entries, 'module-1234.ts'));
  act(() => worker.onerror?.());
  expect(result.current?.[0].path).toBe('module-1234.ts');
  expect(worker.terminate).toHaveBeenCalledOnce();
});
