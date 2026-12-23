import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { SessionInfo } from '@shared/types';
import { useShallow } from 'zustand/react/shallow';
import { useSessionStore } from '../../stores/session-store';
import { useLayoutStore } from '../../stores/layout-store';
import { useSettingsStore } from '../../stores/settings-store';
import { ErrorBoundary, ErrorFallback } from '../shared/ErrorBoundary';
import KanbanBoard from './KanbanBoard';
import KanbanColumn from './KanbanColumn';
import KanbanCompletedRail from './KanbanCompletedRail';
import KanbanExpandedContent from './KanbanExpandedContent';
import KanbanProjectDialog from './KanbanProjectDialog';
import KanbanProjectTabs from './KanbanProjectTabs';
import KanbanScheduleDialog from './KanbanScheduleDialog';
import { KANBAN_COLUMNS, getKanbanColumn, groupSessionsByColumn, isKanbanSession } from './kanban-utils';
import type { KanbanColumnId } from './kanban-utils';
import { formatCompactTimeAt, useRelativeTimeTick } from '../../hooks/useRelativeTime';
import { getProjectOptions, getSessionProject } from '../../utils/session-project';
import { openKanbanSession, selectKanbanSession } from '../../utils/session-actions';

const isMac = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac');
const ALL_SESSIONS = 'all';
const ALL_SESSIONS_OPTION = { path: null, label: 'All Sessions' };

function KanbanLayout(): React.JSX.Element {
  const boardRef = useRef<HTMLDivElement>(null);
  const projectSelectRef = useRef<HTMLSelectElement>(null);
  const projectTabRef = useRef<HTMLButtonElement>(null);
  const projectTriggerRef = useRef<HTMLButtonElement>(null);
  const projectPanelId = useId();
  const showTerminals = useLayoutStore((s) => s.kanbanShowTerminals);
  const sessions = useSessionStore(useShallow((s) =>
    Object.values(s.sessions).filter((session) => isKanbanSession(session, showTerminals))));
  const selectedSessionId = useSessionStore((s) => s.selectedSessionId);
  const project = useLayoutStore((s) => s.kanbanProject);
  const showProjectTabs = useSettingsStore((s) => s.settings.kanbanProjectSwitcher === 'tabs');
  const setProject = useLayoutStore((s) => s.setKanbanProject);
  const kanbanExpandedSessionId = useLayoutStore((s) => s.kanbanExpandedSessionId);
  const kanbanOpenFiles = useLayoutStore((s) => s.kanbanOpenFiles);
  const clearKanbanExpand = useLayoutStore((s) => s.clearKanbanExpand);
  const completedCollapsed = useLayoutStore((s) => s.kanbanCompletedCollapsed);
  const setCompletedCollapsed = useLayoutStore((s) => s.setKanbanCompletedCollapsed);
  // Set only by the rail / collapse buttons so a store change from elsewhere
  // (devtools, restore) never moves keyboard focus.
  const focusAfterCompletedToggle = useRef(false);
  const relativeTimeTick = useRelativeTimeTick();
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const editingSession = useSessionStore((s) => editingSessionId ? s.sessions[editingSessionId] : undefined);
  const scheduleTriggerRef = useRef<HTMLButtonElement>(null);
  const [schedulingSessionId, setSchedulingSessionId] = useState<string | null>(null);
  const schedulingSession = useSessionStore((s) => schedulingSessionId ? s.sessions[schedulingSessionId] : undefined);

  const { visibleSessions, projectPaths, attentionCount } = useMemo(() => {
    const paths = new Set<string>();
    const visible: SessionInfo[] = [];
    let attention = 0;
    for (const session of sessions) {
      const path = getSessionProject(session);
      if (path !== undefined) paths.add(path);
      if (project === null || path === project) visible.push(session);
      if (getKanbanColumn(session) === 'needs-attention') attention++;
    }
    if (project !== null) paths.add(project);
    return { visibleSessions: visible, projectPaths: [...paths], attentionCount: attention };
  }, [project, sessions]);
  const projectOptions = useMemo(() => getProjectOptions(projectPaths), [projectPaths]);
  const activeProjectIndex = projectOptions.findIndex(({ path }) => path === project);
  const projectLabel = projectOptions[activeProjectIndex]?.label;
  const grouped = useMemo(() => groupSessionsByColumn(visibleSessions), [visibleSessions]);
  const groupedSessionIds = useMemo(
    () => Object.fromEntries(
      Object.entries(grouped).map(([columnId, columnSessions]) => [
        columnId,
        columnSessions.map((session) => session.sessionId),
      ]),
    ) as Record<KanbanColumnId, string[]>,
    [grouped],
  );
  // Scheduled takes no room on the board until something is scheduled.
  const columns = KANBAN_COLUMNS.filter(({ id }) => id !== 'scheduled' || groupedSessionIds.scheduled.length > 0);
  const shortTimesBySessionId = useMemo(() => {
    void relativeTimeTick;
    const nowMs = Date.now();
    const result: Record<string, string> = {};
    for (const session of visibleSessions) {
      result[session.sessionId] = formatCompactTimeAt(session.startedAt, nowMs);
    }
    return result;
  }, [visibleSessions, relativeTimeTick]);
  const expandedSession = useMemo(
    () => sessions.find((session) => session.sessionId === kanbanExpandedSessionId) ?? null,
    [kanbanExpandedSessionId, sessions],
  );

  // Auto-collapse if the expanded session is deleted. Ending is handled on the
  // status *transition* in useSessionSubscriptions, so an already-ended session
  // can still be expanded to show its resume prompt.
  useEffect(() => {
    if (kanbanExpandedSessionId && !expandedSession) {
      clearKanbanExpand();
    }
  }, [clearKanbanExpand, expandedSession, kanbanExpandedSessionId]);

  const handleSelectSession = useCallback((sessionId: string) => {
    // Selecting a card does not open the session, so its attention is kept.
    selectKanbanSession(sessionId);
    // Focus the board so it can receive Cmd+Enter keyboard events
    boardRef.current?.focus();
  }, []);

  const handleExpandSession = useCallback((sessionId: string) => {
    openKanbanSession(sessionId);
  }, []);

  const handleKillSession = useCallback(async (sessionId: string) => {
    try {
      await window.mcode.sessions.kill(sessionId);
    } catch (err) {
      console.error('Failed to kill session:', err);
    }
  }, []);

  const handleDeleteSession = useCallback(async (sessionId: string) => {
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

  const handleChangeProject = useCallback((sessionId: string, trigger: HTMLButtonElement) => {
    projectTriggerRef.current = trigger;
    setEditingSessionId(sessionId);
  }, []);

  const handleSchedule = useCallback((sessionId: string, trigger: HTMLButtonElement) => {
    scheduleTriggerRef.current = trigger;
    setSchedulingSessionId(sessionId);
  }, []);

  const handleClearCompleted = useCallback(async () => {
    const completedIds = grouped.completed.filter((session) => session.status === 'ended').map((session) => session.sessionId);
    const deleteAll = project === null && showTerminals;
    if (!deleteAll && completedIds.length === 0) return;
    // Ended scheduled sessions sit in their own column and are never cleared (the main process skips them too).
    const keepsScheduled = grouped.scheduled.some((session) => session.status === 'ended');
    const count = `${completedIds.length} completed ${completedIds.length === 1 ? 'session' : 'sessions'}`;
    const confirmed = window.confirm(deleteAll
      ? `Delete all ended sessions? ${keepsScheduled ? 'Scheduled sessions are kept. ' : ''}This cannot be undone.`
      : `Delete ${count}${project === null ? '' : ` in "${projectLabel}"`}? This cannot be undone.`);
    if (!confirmed) return;
    try {
      // With terminals hidden, delete only what the board shows: deleteAllEnded
      // would also remove ended terminal sessions the user cannot see here.
      if (deleteAll) await window.mcode.sessions.deleteAllEnded();
      else await window.mcode.sessions.deleteBatch(completedIds, project ?? undefined);
    } catch (err) {
      console.error('Failed to delete ended sessions:', err);
    }
  }, [grouped.completed, grouped.scheduled, project, projectLabel, showTerminals]);

  const toggleCompleted = useCallback((collapsed: boolean) => {
    focusAfterCompletedToggle.current = true;
    setCompletedCollapsed(collapsed);
  }, [setCompletedCollapsed]);
  const expandCompleted = useCallback(() => toggleCompleted(false), [toggleCompleted]);
  const collapseCompleted = useCallback(() => toggleCompleted(true), [toggleCompleted]);

  // Keep keyboard users in place: the rail and the collapse button swap, so
  // move focus to whichever one replaced the button they just pressed.
  useEffect(() => {
    if (!focusAfterCompletedToggle.current) return;
    focusAfterCompletedToggle.current = false;
    boardRef.current
      ?.querySelector<HTMLElement>(completedCollapsed ? '[data-kanban-rail]' : '[data-kanban-collapse="completed"]')
      ?.focus();
  }, [completedCollapsed]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    const mod = isMac ? e.metaKey : e.ctrlKey;
    if (!mod || e.key !== 'Enter' || kanbanExpandedSessionId) return;

    const focusedCard = e.target instanceof Element ? e.target.closest('[data-kanban-session]') : null;
    const sessionId = focusedCard?.getAttribute('data-kanban-session') ?? selectedSessionId;
    if (!sessionId || !visibleSessions.some((session) => session.sessionId === sessionId)) return;

    e.preventDefault();
    handleExpandSession(sessionId);
  }, [selectedSessionId, kanbanExpandedSessionId, handleExpandSession, visibleSessions]);

  // If a session is expanded or files are open, show the expanded content area
  const hasExpandedSession = kanbanExpandedSessionId && expandedSession;
  const hasOpenFiles = kanbanOpenFiles.length > 0;
  if (hasExpandedSession || hasOpenFiles) {
    return (
      <ErrorBoundary fallback={(props) => <ErrorFallback {...props} />}>
        <KanbanExpandedContent
          sessionId={hasExpandedSession ? kanbanExpandedSessionId : null}
        />
      </ErrorBoundary>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border-subtle bg-bg-secondary px-3 py-2 text-xs">
        {showProjectTabs ? (
          <KanbanProjectTabs
            options={[ALL_SESSIONS_OPTION, ...projectOptions]}
            activeIndex={activeProjectIndex + 1}
            activeTabRef={projectTabRef}
            panelId={projectPanelId}
            onSelect={setProject}
          />
        ) : (
          <label className="flex min-w-0 items-center gap-2 text-text-secondary">
            Project
            <select
              ref={projectSelectRef}
              className="min-w-0 max-w-64 rounded border border-border-default bg-bg-primary px-2 py-1 text-sm text-text-primary"
              value={project ?? ALL_SESSIONS}
              title={project || undefined}
              onChange={(event) => setProject(event.target.value === ALL_SESSIONS ? null : event.target.value)}
            >
              <option value={ALL_SESSIONS}>{ALL_SESSIONS_OPTION.label}</option>
              {projectOptions.map(({ path, label }) => (
                <option key={path} value={path} title={path || undefined}>{label}</option>
              ))}
            </select>
          </label>
        )}
        <span className="text-text-secondary">
          {project === null ? `${sessions.length} sessions` : `${visibleSessions.length} of ${sessions.length} sessions`}
        </span>
        {attentionCount > 0 && (
          <button
            type="button"
            className="ml-auto rounded border border-status-attention/25 bg-status-attention/10 px-2 py-1 text-status-attention hover:border-status-attention/60"
            onClick={() => {
              setProject(null);
              requestAnimationFrame(() => {
                boardRef.current?.querySelector<HTMLElement>('[data-kanban-header="needs-attention"]')?.focus();
              });
            }}
          >
            {attentionCount} need attention across all projects
          </button>
        )}
      </div>
      <div
        className="min-h-0 flex-1"
        role={showProjectTabs ? 'tabpanel' : undefined}
        id={showProjectTabs ? projectPanelId : undefined}
        aria-labelledby={showProjectTabs ? `${projectPanelId}-tab-${activeProjectIndex + 1}` : undefined}
        tabIndex={showProjectTabs ? 0 : undefined}
      >
        {visibleSessions.length === 0 ? (
          <div className="flex h-full items-center justify-center px-3 text-center text-sm text-text-secondary">
            {project === null ? 'No sessions open. Click + in the sidebar to create one.' : 'No sessions in this project.'}
          </div>
        ) : (
          <KanbanBoard boardRef={boardRef} sessionIdsByColumn={groupedSessionIds} onKeyDown={handleKeyDown}>
            {columns.map((column) => column.id === 'completed' && completedCollapsed ? (
              <KanbanCompletedRail
                key={column.id}
                count={groupedSessionIds.completed.length}
                onExpand={expandCompleted}
              />
            ) : (
              <KanbanColumn
                key={column.id}
                column={column}
                sessionIds={groupedSessionIds[column.id]}
                shortTimesBySessionId={shortTimesBySessionId}
                selectedSessionId={selectedSessionId}
                onSelectSession={handleSelectSession}
                onExpandSession={handleExpandSession}
                onKillSession={handleKillSession}
                onDeleteSession={handleDeleteSession}
                onChangeProject={handleChangeProject}
                onSchedule={handleSchedule}
                clearCompleted={column.id === 'completed' ? {
                  label: projectLabel ? `Clear in ${projectLabel}` : 'Clear all',
                  onClick: handleClearCompleted,
                } : undefined}
                onCollapse={column.id === 'completed' ? collapseCompleted : undefined}
              />
            ))}
          </KanbanBoard>
        )}
      </div>
      {editingSession && (
        <KanbanProjectDialog
          key={editingSession.sessionId}
          session={editingSession}
          projectPaths={projectPaths}
          onClose={() => setEditingSessionId(null)}
          onRestoreFocus={(saved) => {
            const trigger = projectTriggerRef.current;
            if (saved || !trigger?.isConnected) (projectTabRef.current ?? projectSelectRef.current)?.focus();
            else trigger.focus();
          }}
        />
      )}
      {schedulingSession && (
        <KanbanScheduleDialog
          key={schedulingSession.sessionId}
          session={schedulingSession}
          onClose={() => setSchedulingSessionId(null)}
          onRestoreFocus={() => {
            // Once scheduled, the card is redrawn in another column and its button is gone.
            const trigger = scheduleTriggerRef.current;
            (trigger?.isConnected ? trigger : boardRef.current)?.focus();
          }}
        />
      )}
    </div>
  );
}

export default KanbanLayout;
