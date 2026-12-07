// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useTrackerRefresh } from '../../../../src/renderer/hooks/useTrackerRefresh';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('coalesces tracker pushes and manual requests during a read, dropping queued work on unmount', async () => {
  vi.useFakeTimers();
  let tokensUpdated!: () => void;
  let commitsUpdated!: () => void;
  const off = vi.fn();
  window.mcode = {
    tokens: { onUpdated: (cb: () => void) => { tokensUpdated = cb; return off; } },
    commits: { onUpdated: (cb: () => void) => { commitsUpdated = cb; return off; } },
  } as unknown as typeof window.mcode;

  let finish!: () => void;
  const refresh = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const { result, unmount } = renderHook(() => useTrackerRefresh(refresh, true));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(refresh).toHaveBeenCalledTimes(1);

  tokensUpdated();
  commitsUpdated();
  result.current();
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(refresh).toHaveBeenCalledTimes(1);
  finish();
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(refresh).toHaveBeenCalledTimes(2);

  tokensUpdated();
  unmount();
  finish();
  await vi.advanceTimersByTimeAsync(200);
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(off).toHaveBeenCalledTimes(2);
});
