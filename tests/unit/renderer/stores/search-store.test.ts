import { afterEach, expect, it, vi } from 'vitest';
import { useSearchStore } from '../../../../src/renderer/stores/search-store';
import { useSessionStore } from '../../../../src/renderer/stores/session-store';
import { makeSession } from '../../test-factories';

afterEach(() => {
  useSearchStore.getState().clear();
  useSessionStore.getState().setSessions([]);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('ignores a stale regex error and IPC rejection as soon as the query changes', async () => {
  vi.useFakeTimers();
  const previous = Promise.withResolvers<string>();
  const start = vi.fn().mockReturnValueOnce(previous.promise).mockResolvedValue('replacement');
  const cancel = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('window', { mcode: { search: { start, cancel } } });
  useSessionStore.getState().setSessions([makeSession()]);

  useSearchStore.getState().setQuery('[');
  vi.advanceTimersByTime(300);
  const previousId = useSearchStore.getState().searchId!;

  useSearchStore.getState().setQuery('valid');
  expect(cancel).toHaveBeenCalledWith(previousId);
  useSearchStore.getState().handleEvent({ type: 'error', searchId: previousId, message: 'unclosed character class' });
  previous.reject(new Error('late IPC failure'));
  await Promise.resolve();
  expect(useSearchStore.getState()).toMatchObject({ query: 'valid', error: null, searching: true });

  vi.advanceTimersByTime(300);
  const currentId = useSearchStore.getState().searchId!;
  useSearchStore.getState().handleEvent({ type: 'complete', searchId: currentId, totalMatches: 0, totalFiles: 0, durationMs: 1, truncated: false });
  expect(useSearchStore.getState()).toMatchObject({ totalMatches: 0, error: null, searching: false });
});
