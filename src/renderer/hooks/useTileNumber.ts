import { useSyncExternalStore } from 'react';
import { useLayoutStore } from '../stores/layout-store';
import { useSessionStore } from '../stores/session-store';
import { getTileOrderedSessionIds } from '../utils/session-ordering';

/** Cmd+1-9 are the only number shortcuts; later tiles get no number. */
const MAX_TILE_NUMBER = 9;

function getTileNumber(sessionId: string): number | null {
  const { viewMode, mosaicTree } = useLayoutStore.getState();
  // In kanban mode Cmd+N follows the board, not the tiles.
  if (viewMode !== 'tiles') return null;
  const number = getTileOrderedSessionIds(mosaicTree, useSessionStore.getState().sessions).indexOf(sessionId) + 1;
  return number >= 1 && number <= MAX_TILE_NUMBER ? number : null;
}

function subscribe(onChange: () => void): () => void {
  const unsubscribeLayout = useLayoutStore.subscribe(onChange);
  const unsubscribeSessions = useSessionStore.subscribe(onChange);
  return () => {
    unsubscribeLayout();
    unsubscribeSessions();
  };
}

/**
 * The N of the Cmd+N that focuses this session's tile, or null when there is none.
 * Derived from two stores; re-renders only when the number itself changes.
 */
export function useTileNumber(sessionId: string): number | null {
  return useSyncExternalStore(subscribe, () => getTileNumber(sessionId));
}
