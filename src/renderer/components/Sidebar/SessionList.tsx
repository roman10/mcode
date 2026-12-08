import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useSessionStore } from '../../stores/session-store';
import { useLayoutStore } from '../../stores/layout-store';
import { sessionIdFromTileId } from '../../utils/tile-id';
import { getLeaves } from 'react-mosaic-component';
import { formatCompactTimeAt, useRelativeTimeTick } from '../../hooks/useRelativeTime';
import SessionCard from './SessionCard';
import type { SessionCardHandle } from './SessionCard';
import { getOrderedVisibleSessions, filterSessions } from '../../utils/session-ordering';
import { toDateKey, groupSessionsByDate } from '../../utils/date-grouping';
import type { ExternalSessionInfo, SessionInfo } from '@shared/types';
import HandoffDialog from '../shared/HandoffDialog';
import { autoExpandInKanban } from '../../utils/session-actions';

function SessionList({ filterQuery = '' }: { filterQuery?: string }): React.JSX.Element {
  const sessions = useSessionStore(useShallow((s) => Object.values(s.sessions)));
  const externalSessions = useSessionStore((s) => s.externalSessions);
  const selectedSessionId = useSessionStore((s) => s.selectedSessionId);

  const mosaicTree = useLayoutStore((s) => s.mosaicTree);
  const addTile = useLayoutStore((s) => s.addTile);
  const persist = useLayoutStore((s) => s.persist);
  const viewMode = useLayoutStore((s) => s.viewMode);
  const expandKanbanSession = useLayoutStore((s) => s.expandKanbanSession);

  const setExternalSessions = useSessionStore((s) => s.setExternalSessions);

  const containerRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Record<string, SessionCardHandle | null>>({});
  // Stable per-session ref-setter functions so React.memo on SessionCard
  // isn't defeated by a fresh `ref` identity on every render.
  const refSetters = useRef(new Map<string, (h: SessionCardHandle | null) => void>());
  const getRefSetter = useCallback((sessionId: string): (h: SessionCardHandle | null) => void => {
    let fn = refSetters.current.get(sessionId);
    if (!fn) {
      fn = (handle) => { cardRefs.current[sessionId] = handle; };
      refSetters.current.set(sessionId, fn);
    }
    return fn;
  }, []);

  // Prune ref-setters and card refs for sessions that no longer exist; otherwise
  // these maps grow unboundedly with every session ever rendered.
  const sessionIdSet = useMemo(() => new Set(sessions.map((session) => session.sessionId)), [sessions]);

  useEffect(() => {
    for (const id of refSetters.current.keys()) {
      if (!sessionIdSet.has(id)) refSetters.current.delete(id);
    }
    for (const id of Object.keys(cardRefs.current)) {
      if (!sessionIdSet.has(id)) delete cardRefs.current[id];
    }
  }, [sessionIdSet]);

  const [externalExpanded, setExternalExpanded] = useState(false);
  const [externalLimit, setExternalLimit] = useState(20);
  const [loadingMore, setLoadingMore] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [importError, setImportError] = useState<{ sessionId: string; message: string } | null>(null);
  const relativeTimeTick = useRelativeTimeTick();
  const hasMoreExternal = externalSessions.length >= externalLimit;
  const visibleExternalSessions = useMemo(() => {
    const trackedIds = new Set(sessions.map((session) => session.claudeSessionId));
    return externalSessions.filter((session) => !trackedIds.has(session.claudeSessionId));
  }, [externalSessions, sessions]);

  // Canonical ordering: attention → status → startedAt (shared with keyboard shortcuts).
  // Memoized so coalesced session:updated bursts that don't change `sessions`
  // identity (or only change unrelated state) skip the sort/filter/group work.
  const sorted = useMemo(() => getOrderedVisibleSessions(sessions), [sessions]);
  const isFiltering = filterQuery.length > 0;
  const filtered = useMemo(() => filterSessions(sorted, filterQuery), [sorted, filterQuery]);
  const groups = useMemo(() => groupSessionsByDate(filtered), [filtered]);
  const shortTimesBySessionId = useMemo(() => {
    void relativeTimeTick;
    const nowMs = Date.now();
    const result: Record<string, string> = {};
    for (const session of filtered) {
      result[session.sessionId] = formatCompactTimeAt(session.startedAt, nowMs);
    }
    return result;
  }, [filtered, relativeTimeTick]);

  // Track user overrides for date group collapse state
  // Keys not in this record use defaults: today=expanded, past=collapsed
  const todayKey = toDateKey(new Date());
  const [groupExpanded, setGroupExpanded] = useState<Record<string, boolean>>({});

  const isGroupCollapsed = (key: string): boolean => {
    if (isFiltering) return false; // expand all groups when filtering
    if (key in groupExpanded) return !groupExpanded[key];
    return key !== todayKey; // default: today expanded, others collapsed
  };

  const toggleGroup = (key: string): void => {
    setGroupExpanded((prev) => {
      const wasCollapsed = key in prev ? !prev[key] : key !== todayKey;
      return { ...prev, [key]: wasCollapsed };
    });
  };

  // Get set of session IDs that currently have tiles
  const tileSessionIds = new Set(
    mosaicTree
      ? getLeaves(mosaicTree)
          .map(sessionIdFromTileId)
          .filter((id): id is string => id !== null)
      : [],
  );

  const handleDoubleClick = useCallback((sessionId: string): void => {
    addTile(sessionId);
    persist();
    useLayoutStore.getState().focusTile(`session:${sessionId}`);
    if (viewMode === 'kanban') expandKanbanSession(sessionId);
  }, [addTile, expandKanbanSession, persist, viewMode]);

  const handleKill = useCallback(async (sessionId: string): Promise<void> => {
    try {
      await window.mcode.sessions.kill(sessionId);
    } catch (err) {
      console.error('Failed to kill session:', err);
    }
  }, []);

  const handleDelete = useCallback(async (sessionId: string): Promise<void> => {
    const session = useSessionStore.getState().sessions[sessionId];
    if (!session) return;
    const confirmed = window.confirm(`Delete session "${session.label}"? This cannot be undone.`);
    if (!confirmed) return;
    try {
      await window.mcode.sessions.delete(sessionId);
    } catch (err) {
      console.error('Failed to delete session:', err);
    }
  }, []);

  const [handoffSession, setHandoffSession] = useState<SessionInfo | null>(null);
  const handleHandoff = useCallback((sessionId: string): void => {
    const session = useSessionStore.getState().sessions[sessionId];
    if (session) setHandoffSession(session);
  }, []);

  const handleRename = useCallback(async (sessionId: string, label: string): Promise<void> => {
    try {
      await window.mcode.sessions.setLabel(sessionId, label);
      useSessionStore.getState().setLabel(sessionId, label);
    } catch (err) {
      console.error('Failed to rename session:', err);
    }
  }, []);

  const handleSelect = useCallback((sessionId: string): void => {
    useLayoutStore.getState().focusTile(`session:${sessionId}`);
    if (viewMode === 'kanban') {
      expandKanbanSession(sessionId);
    }
    containerRef.current?.focus();
  }, [viewMode, expandKanbanSession]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;

    if (!(e.target instanceof HTMLElement)) return;
    const sessionId = e.target === e.currentTarget ? selectedSessionId : e.target.dataset.sidebarSessionId;
    if (!sessionId) return;

    const session = useSessionStore.getState().sessions[sessionId];
    if (!session) return;

    switch (e.key) {
      case 'F2':
        e.preventDefault();
        cardRefs.current[sessionId]?.startEditing();
        break;
      case 'Enter':
        e.preventDefault();
        handleDoubleClick(sessionId);
        break;
      case 'Delete':
      case 'Backspace':
        e.preventDefault();
        if (session.status === 'ended') {
          handleDelete(sessionId);
        } else {
          handleKill(sessionId);
        }
        break;
    }
  }, [selectedSessionId, handleDoubleClick, handleDelete, handleKill]);

  const handleLoadMore = async (): Promise<void> => {
    const newLimit = externalLimit + 20;
    setLoadingMore(true);
    try {
      const results = await window.mcode.sessions.listExternal(newLimit);
      setExternalSessions(results);
      setExternalLimit(newLimit);
    } catch (err) {
      console.error('Failed to load more external sessions:', err);
    } finally {
      setLoadingMore(false);
    }
  };

  const handleImportExternal = async (ext: ExternalSessionInfo): Promise<void> => {
    if (importingId || loadingMore) return;
    setImportingId(ext.claudeSessionId);
    setImportError(null);
    try {
      const session = await window.mcode.sessions.importExternal(ext.claudeSessionId, ext.cwd, ext.customTitle ?? ext.slug);
      const store = useSessionStore.getState();
      if (!store.sessions[session.sessionId]) store.addSession(session);
      autoExpandInKanban(session.sessionId);
    } catch (err) {
      setImportError({
        sessionId: ext.claudeSessionId,
        message: err instanceof Error ? err.message : 'Could not resume this session.',
      });
    } finally {
      setImportingId(null);
    }
  };

  if (sorted.length === 0 && externalSessions.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center px-4">
        <span className="text-text-muted text-sm text-center">
          No sessions yet. Click + to create one.
        </span>
      </div>
    );
  }

  if (isFiltering && filtered.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center px-4">
        <span className="text-text-muted text-sm text-center">
          No matching sessions
        </span>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="flex-1 overflow-y-auto py-1 px-1 outline-none" tabIndex={-1} onKeyDown={handleKeyDown}>
      {groups.map((group, i) => {
        const hasAttention = group.sessions.some((s) => s.attentionLevel !== 'none');
        const collapsed = isGroupCollapsed(group.key) && !hasAttention;

        return (
          <div key={group.key}>
            <button
              type="button"
              aria-expanded={!collapsed}
              className={`flex w-full items-center gap-1 px-3 pb-1 text-left select-none enabled:cursor-pointer ${i === 0 ? 'pt-1' : 'pt-3'}`}
              onClick={() => toggleGroup(group.key)}
              disabled={hasAttention || isFiltering}
            >
              <span aria-hidden="true" className="text-xs text-text-muted">
                {collapsed ? '\u25B6' : '\u25BC'}
              </span>
              <span className="text-xs font-medium text-text-muted uppercase tracking-wide flex-1">
                {group.label}
              </span>
              <span className="text-xs text-text-muted">
                {group.sessions.length}
              </span>
            </button>
            {!collapsed && group.sessions.map((session) => (
              <SessionCard
                ref={getRefSetter(session.sessionId)}
                key={session.sessionId}
                sessionId={session.sessionId}
                shortTime={shortTimesBySessionId[session.sessionId] ?? ''}
                isSelected={selectedSessionId === session.sessionId}
                hasTile={tileSessionIds.has(session.sessionId)}
                onSelect={handleSelect}
                onDoubleClick={handleDoubleClick}
                onKill={handleKill}
                onDelete={handleDelete}
                onRename={handleRename}
                onHandoff={handleHandoff}
              />
            ))}
          </div>
        );
      })}

      <HandoffDialog
        open={handoffSession !== null}
        sourceSession={handoffSession}
        onOpenChange={(o) => { if (!o) setHandoffSession(null); }}
      />

      {!isFiltering && (visibleExternalSessions.length > 0 || hasMoreExternal) && (
        <div className="mt-2 border-t border-border-default pt-2">
          <button
            type="button"
            className="flex items-center gap-1 px-3 py-1 text-xs text-text-muted hover:text-text-secondary w-full"
            aria-expanded={externalExpanded}
            onClick={() => setExternalExpanded(!externalExpanded)}
          >
            <span aria-hidden="true" className="text-xs">{externalExpanded ? '\u25BC' : '\u25B6'}</span>
            External History ({visibleExternalSessions.length}{hasMoreExternal ? '+' : ''})
          </button>

          {externalExpanded && (
            <>
              {visibleExternalSessions.map((ext) => (
                <div key={ext.claudeSessionId}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left rounded-md cursor-pointer hover:bg-bg-secondary aria-disabled:cursor-default"
                    aria-disabled={importingId !== null || loadingMore}
                    onClick={() => void handleImportExternal(ext)}
                  >
                    <span aria-hidden="true" className="w-2 h-2 rounded-full bg-text-muted shrink-0" />
                    <span className="flex-1 min-w-0">
                      <span className="block text-xs text-text-secondary truncate">
                        {ext.customTitle ?? ext.slug}
                      </span>
                      <span className="block text-xs text-text-muted truncate" title={ext.cwd}>
                        {ext.cwd}
                      </span>
                      <span className="block text-xs text-text-muted">
                        {ext.startedAt ? new Date(ext.startedAt).toLocaleDateString() : 'Unknown date'}
                      </span>
                    </span>
                    {importingId === ext.claudeSessionId && (
                      <span role="status" className="text-xs text-text-muted shrink-0">Resuming…</span>
                    )}
                  </button>
                  {importError?.sessionId === ext.claudeSessionId && (
                    <p role="alert" className="px-3 pb-1 text-xs text-danger break-words">
                      {importError.message}
                    </p>
                  )}
                </div>
              ))}
              {hasMoreExternal && (
                <button
                  type="button"
                  className="w-full px-3 py-1 text-xs text-text-muted hover:text-text-secondary"
                  onClick={handleLoadMore}
                  disabled={loadingMore || importingId !== null}
                >
                  {loadingMore ? 'Loading...' : 'Show more'}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default SessionList;
