import SessionLaunchNotice from './components/SessionLaunchNotice';
import { useCallback, useEffect, useState } from 'react';
import * as RadixTooltip from '@radix-ui/react-tooltip';
import ActivityBar from './components/Sidebar/ActivityBar';
import SidebarPanel from './components/Sidebar/SidebarPanel';
import NewSessionDialog from './components/Sidebar/NewSessionDialog';
import { getLeaves } from 'react-mosaic-component';
import MosaicLayout from './components/Layout/MosaicLayout';
import KanbanLayout from './components/Kanban/KanbanLayout';
import KeyboardShortcutsDialog from './components/KeyboardShortcutsDialog';
import SettingsDialog from './components/SettingsDialog';
import AccountsDialog from './components/AccountsDialog';
import MemoryInspector from './components/MemoryInspector';
import CommandPalette from './components/CommandPalette/CommandPalette';
import StatsDashboardOverlay from './components/Dashboard/StatsDashboardOverlay';
import TerminalPanel from './components/BottomPanel/TerminalPanel';
import StatusBar from './components/BottomPanel/StatusBar';
import { useActionAttentionCount, useSessionStore } from './stores/session-store';
import { useLayoutStore } from './stores/layout-store';
import { useSettingsStore } from './stores/settings-store';
import { useDialogStore } from './stores/dialog-store';
import { useTaskStore } from './stores/task-store';
import { useChangesStore } from './stores/changes-store';
import { useTodoStore } from './stores/todo-store';
import { executeAppCommand } from './utils/app-commands';
import { autoExpandInKanban } from './utils/session-actions';
import { ensureSlashCommandsScan } from './utils/slash-command-cache';
import { markFresh } from './utils/fresh-sessions';
import TitleBar from './components/TitleBar';
import { ErrorBoundary, ErrorFallback } from './components/shared/ErrorBoundary';
import CreateTaskDialog from './components/shared/CreateTaskDialog';
import { useAppInitialization } from './hooks/useAppInitialization';
import { useSessionSubscriptions } from './hooks/useSessionSubscriptions';
import { useTerminalAtlasRecovery } from './hooks/useTerminalAtlasRecovery';
import { useUpdateSubscriptions } from './hooks/useUpdateSubscriptions';
import { useUpdateStore } from './stores/update-store';
import UpdateBanner from './components/UpdateBanner';
import { canSessionBeDefaultTaskTarget } from '@shared/session-capabilities';
import { isAgentSessionType } from '@shared/session-agents';
import type { SessionCreateInput, SidebarTab } from '@shared/types';

function App(): React.JSX.Element {
  const { loading, error } = useAppInitialization();
  useSessionSubscriptions();
  useUpdateSubscriptions();
  useTerminalAtlasRecovery();

  const flushPersist = useLayoutStore((s) => s.flushPersist);

  useEffect(() => {
    const handleBeforeUnload = (): void => {
      flushPersist();
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [flushPersist]);

  // Fallback Cmd+W: when focus is outside tiles (sidebar, empty layout, etc.),
  // close a non-session viewer tile first; only close the window when none remain.
  useEffect(() => {
    const isMac = navigator.userAgent.includes('Mac');
    const handleKeyDown = (e: KeyboardEvent): void => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (mod && e.key === 'w' && !e.shiftKey) {
        // Skip when a dialog/modal is open — let the dialog handle dismissal
        if (document.querySelector('[role="dialog"]')) {
          return;
        }
        e.preventDefault();

        // Close a non-session tile (viewer) before closing the window
        const { viewMode, kanbanActiveFile, closeKanbanFile, mosaicTree, removeAnyTile, persist } = useLayoutStore.getState();
        if (viewMode === 'kanban' && kanbanActiveFile) {
          closeKanbanFile(kanbanActiveFile);
          return;
        }
        if (mosaicTree) {
          const leaves = getLeaves(mosaicTree);
          const closable = leaves.findLast((id) => !id.startsWith('session:'));
          if (closable) {
            removeAnyTile(closable);
            persist();
            return;
          }
        }
        window.close();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Prevent browser from navigating to files dropped outside a terminal
  useEffect(() => {
    const prevent = (e: DragEvent): void => {
      e.preventDefault();
    };
    document.addEventListener('dragover', prevent);
    document.addEventListener('drop', prevent);
    return () => {
      document.removeEventListener('dragover', prevent);
      document.removeEventListener('drop', prevent);
    };
  }, []);

  // App command handling (menu accelerators dispatched from main process)
  useEffect(() => {
    const unsub = window.mcode.app.onCommand(executeAppCommand);
    return unsub;
  }, []);

  const sidebarCollapsed = useLayoutStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useLayoutStore((s) => s.toggleSidebar);
  const activeSidebarTab = useLayoutStore((s) => s.activeSidebarTab);
  const setActiveSidebarTab = useLayoutStore((s) => s.setActiveSidebarTab);
  const showActivityTab = useSettingsStore((s) => s.settings.showActivityTab);
  const viewMode = useLayoutStore((s) => s.viewMode);

  const attentionCount = useActionAttentionCount();

  const changesCount = useChangesStore((s) =>
    s.statuses.reduce((sum, status) => sum + status.staged.length + status.unstaged.length, 0),
  );

  const todoCount = useTodoStore((s) =>
    Object.values(s.todosByRepo).flat().filter((t) => !t.completed).length
  );

  const updateBadge = useUpdateStore((s) => s.phase !== 'idle' && s.phase !== 'error');

  const handleActivityBarTabSelect = (tab: SidebarTab): void => {
    if (sidebarCollapsed) {
      setActiveSidebarTab(tab);
      toggleSidebar();
    } else if (activeSidebarTab === tab) {
      toggleSidebar();
    } else {
      setActiveSidebarTab(tab);
    }
  };
  const showKeyboardShortcuts = useDialogStore((s) => s.showKeyboardShortcuts);
  const setShowKeyboardShortcuts = useDialogStore((s) => s.setShowKeyboardShortcuts);
  const showSettings = useDialogStore((s) => s.showSettings);
  const setShowSettings = useDialogStore((s) => s.setShowSettings);
  const showAccountsDialog = useDialogStore((s) => s.showAccountsDialog);
  const setShowAccountsDialog = useDialogStore((s) => s.setShowAccountsDialog);
  const showMemoryInspector = useDialogStore((s) => s.showMemoryInspector);
  const setShowMemoryInspector = useDialogStore((s) => s.setShowMemoryInspector);
  const showCommandPalette = useDialogStore((s) => s.showCommandPalette);
  const setShowCommandPalette = useDialogStore((s) => s.setShowCommandPalette);
  const quickOpenInitialMode = useDialogStore((s) => s.quickOpenInitialMode);
  const showCreateTaskDialog = useDialogStore((s) => s.showCreateTaskDialog);
  const setShowCreateTaskDialog = useDialogStore((s) => s.setShowCreateTaskDialog);
  const createTaskDefaults = useDialogStore((s) => s.createTaskDefaults);
  const addTask = useTaskStore((s) => s.addTask);
  const updateTask = useTaskStore((s) => s.updateTask);
  const selectedSessionId = useSessionStore((s) => s.selectedSessionId);
  const selectedSession = useSessionStore((s) => selectedSessionId ? s.sessions[selectedSessionId] : null);

  // New Session dialog must mount outside the sidebar subtree: the sidebar
  // unmounts when collapsed, but the dialog can be opened from global triggers.
  const showNewSessionDialog = useDialogStore((s) => s.showNewSessionDialog);
  const setShowNewSessionDialog = useDialogStore((s) => s.setShowNewSessionDialog);
  const newSessionDialogType = useDialogStore((s) => s.newSessionDialogType);
  const splitIntent = useLayoutStore((s) => s.splitIntent);
  const setSplitIntent = useLayoutStore((s) => s.setSplitIntent);
  const addTile = useLayoutStore((s) => s.addTile);
  const addTileAdjacent = useLayoutStore((s) => s.addTileAdjacent);
  const persistLayout = useLayoutStore((s) => s.persist);
  const addSession = useSessionStore((s) => s.addSession);

  const [launch, setLaunch] = useState<string | null>(null);
  const dismissLaunch = useCallback(() => setLaunch(null), []);

  const handleCreateSession = async (input: SessionCreateInput): Promise<void> => {
    // Warm the slash-command cache in parallel with PTY cold-start so the
    // tile-mount path can read it synchronously instead of issuing its own scan.
    const sessionType = input.sessionType ?? 'claude';
    if (isAgentSessionType(sessionType)) {
      ensureSlashCommandsScan(sessionType, input.cwd);
    }

    const session = await window.mcode.sessions.create(input);
    window.mcode.sessions.launchEvent('created', session.sessionId);
    setLaunch(session.sessionId);
    try {
      // First mount of this session can skip the initial pty:replay-since(0)
      // round-trip — the broker ring buffer is empty by construction.
      markFresh(session.sessionId);
      addSession(session);

      if (splitIntent) {
        addTileAdjacent(splitIntent.anchorSessionId, session.sessionId, splitIntent.direction);
        setSplitIntent(null);
      } else {
        addTile(session.sessionId);
      }

      persistLayout();
      useLayoutStore.getState().focusTile(`session:${session.sessionId}`);
      autoExpandInKanban(session.sessionId);
    } catch (error) {
      // Never turn a presentation failure into a second create on retry.
      console.error('Failed to show the new session', error);
      window.mcode.sessions.launchEvent('layout-error', session.sessionId);
    }
  };

  const handleNewSessionDialogOpenChange = (open: boolean): void => {
    setShowNewSessionDialog(open);
    if (!open) setSplitIntent(null);
  };

  if (error) {
    return (
      <div className="flex flex-col h-screen w-screen bg-bg-primary">
        <TitleBar minimal />
        <div className="flex flex-1 min-h-0 items-center justify-center">
          <span className="text-danger">Failed to initialize: {error}</span>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex flex-col h-screen w-screen bg-bg-primary">
        <TitleBar minimal />
        <div className="flex flex-1 min-h-0 items-center justify-center">
          <span className="text-text-secondary">Loading...</span>
        </div>
      </div>
    );
  }

  return (
    <RadixTooltip.Provider delayDuration={200}>
      <div className="flex flex-col h-screen w-screen bg-bg-primary">
        <TitleBar />
        <UpdateBanner />

        {/* Main content: activity bar + sidebar panel + layout */}
        <div className="flex flex-1 min-h-0">
          <ActivityBar
            activeTab={activeSidebarTab}
            panelCollapsed={sidebarCollapsed}
            onTabSelect={handleActivityBarTabSelect}
            onSettingsClick={() => setShowSettings(true)}
            onAccountsClick={() => setShowAccountsDialog(true)}
            attentionCount={attentionCount}
            changesCount={changesCount}
            todoCount={todoCount}
            showActivityTab={showActivityTab}
            updateBadge={updateBadge}
          />
          {!sidebarCollapsed && (
            <ErrorBoundary fallback={(props) => <ErrorFallback {...props} />}>
              <SidebarPanel />
            </ErrorBoundary>
          )}
          <div className="flex-1 min-w-0 flex flex-col">
            <div className="flex-1 min-h-0">
              {viewMode === 'kanban' ? <KanbanLayout /> : <MosaicLayout />}
            </div>
            <ErrorBoundary fallback={(props) => <ErrorFallback {...props} />}>
              <TerminalPanel />
            </ErrorBoundary>
          </div>
        </div>
        {/* StatusBar lives outside the editor/panel split so it can never be clipped */}
        <StatusBar />
      </div>
      <KeyboardShortcutsDialog
        open={showKeyboardShortcuts}
        onOpenChange={setShowKeyboardShortcuts}
      />
      <SettingsDialog
        open={showSettings}
        onOpenChange={setShowSettings}
      />
      <AccountsDialog
        open={showAccountsDialog}
        onOpenChange={setShowAccountsDialog}
      />
      <MemoryInspector
        open={showMemoryInspector}
        onOpenChange={setShowMemoryInspector}
      />
      {showCommandPalette && (
        <CommandPalette
          initialMode={quickOpenInitialMode}
          onClose={() => setShowCommandPalette(false)}
        />
      )}
      <StatsDashboardOverlay />
      {launch && !showNewSessionDialog && (
        <SessionLaunchNotice key={launch} sessionId={launch} onDismiss={dismissLaunch} />
      )}
      <NewSessionDialog
        open={showNewSessionDialog}
        initialSessionType={newSessionDialogType}
        onOpenChange={handleNewSessionDialogOpenChange}
        onCreate={handleCreateSession}
      />
      <CreateTaskDialog
        open={showCreateTaskDialog}
        onOpenChange={setShowCreateTaskDialog}
        onCreate={addTask}
        onEdit={updateTask}
        editTask={createTaskDefaults?.editTask}
        defaultTargetSessionId={
          createTaskDefaults?.targetSessionId
          ?? (canSessionBeDefaultTaskTarget(selectedSession) ? selectedSessionId ?? undefined : undefined)
        }
        defaultCwd={
          createTaskDefaults?.cwd
          ?? (canSessionBeDefaultTaskTarget(selectedSession) ? selectedSession?.cwd : undefined)
        }
        defaultTaskType={createTaskDefaults?.taskType}
      />
    </RadixTooltip.Provider>
  );
}

export default App;
