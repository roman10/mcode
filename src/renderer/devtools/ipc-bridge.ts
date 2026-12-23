import type { AppSettingName } from '@shared/app-settings';
import type { AppCommand } from '@shared/types';
import {
  terminalRegistry,
  forceDisposeHiddenTile,
  isTerminalLive,
  forceRefit,
} from './terminal-registry';

function readTerminalBuffer(sessionId: string, lines?: number): string {
  const term = terminalRegistry.get(sessionId);
  if (!term) return '';
  // Hidden / mid-replay terminals intentionally drop live writes, so their
  // xterm scrollback is stale. Returning empty here makes the main process
  // fall back to the broker ring buffer, which has authoritative bytes.
  if (!isTerminalLive(sessionId)) return '';

  const buffer = term.buffer.active;
  const totalRows = buffer.length;
  const viewportRows = term.rows;

  // Default: read visible viewport. If lines specified, read that many from bottom.
  const count = lines ?? viewportRows;
  const startRow = Math.max(0, totalRows - count);

  const result: string[] = [];
  for (let i = startRow; i < totalRows; i++) {
    const line = buffer.getLine(i);
    if (line) {
      const text = line.translateToString(true);
      if (line.isWrapped && result.length > 0) {
        result[result.length - 1] += text;
      } else {
        result.push(text);
      }
    }
  }

  return result.join('\n');
}

let initialized = false;

export function initDevtoolsBridge(): void {
  if (initialized) return;
  initialized = true;

  window.mcode.devtools.onQuery(async (requestId, type, params) => {
    let result: unknown = null;

    switch (type) {
      case 'terminal-buffer': {
        const { sessionId, lines } = params as {
          sessionId: string;
          lines?: number;
        };
        result = readTerminalBuffer(sessionId, lines);
        break;
      }
      case 'console-logs': {
        const { getEntries } = await import('./console-capture');
        result = getEntries((params as { limit?: number }).limit);
        break;
      }
      case 'hmr-events': {
        const { getHmrEvents } = await import('./hmr-capture');
        result = getHmrEvents((params as { limit?: number }).limit);
        break;
      }
      case 'layout-tree': {
        const { useLayoutStore } = await import('../stores/layout-store');
        result = useLayoutStore.getState().mosaicTree;
        break;
      }
      case 'layout-add-tile': {
        const { sessionId } = params as { sessionId: string };
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().addTile(sessionId);
        useLayoutStore.getState().persist();
        result = true;
        break;
      }
      case 'layout-remove-tile': {
        const { sessionId } = params as { sessionId: string };
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().removeTile(sessionId);
        useLayoutStore.getState().persist();
        result = true;
        break;
      }
      case 'layout-remove-any-tile': {
        const { tileId } = params as { tileId: string };
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().removeAnyTile(tileId);
        useLayoutStore.getState().persist();
        result = true;
        break;
      }
      case 'layout-remove-all-tiles': {
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().removeAllTiles();
        useLayoutStore.getState().persist();
        result = true;
        break;
      }
      case 'layout-maximize': {
        const { sessionId } = params as { sessionId: string };
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().maximize(sessionId);
        useLayoutStore.getState().persist();
        result = true;
        break;
      }
      case 'layout-maximize-tile': {
        const { tileId } = params as { tileId: string };
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().maximizeTile(tileId);
        useLayoutStore.getState().persist();
        result = true;
        break;
      }
      case 'layout-get-maximized': {
        const { useLayoutStore } = await import('../stores/layout-store');
        const { getLeaves } = await import('react-mosaic-component');
        const tree = useLayoutStore.getState().maximizedTree;
        result = tree ? getLeaves(tree) : [];
        break;
      }
      case 'layout-tile-header-state': {
        const { sessionId } = params as { sessionId: string };
        const { readTileHeaderState } = await import('./tile-header-state');
        result = readTileHeaderState(sessionId);
        break;
      }
      case 'layout-restore-from-maximize': {
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().restoreFromMaximize();
        useLayoutStore.getState().persist();
        result = true;
        break;
      }
      case 'layout-tile-count': {
        const { useLayoutStore } = await import('../stores/layout-store');
        const { getLeaves } = await import('react-mosaic-component');
        const tree = useLayoutStore.getState().mosaicTree;
        result = tree ? getLeaves(tree).length : 0;
        break;
      }
      case 'layout-sidebar-width': {
        const { useLayoutStore } = await import('../stores/layout-store');
        result = useLayoutStore.getState().sidebarWidth;
        break;
      }
      case 'layout-set-sidebar-width': {
        const { width } = params as { width: number };
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().setSidebarWidth(width);
        useLayoutStore.getState().persist();
        result = true;
        break;
      }
      case 'sidebar-sessions': {
        const { useSessionStore } = await import('../stores/session-store');
        const { getOrderedVisibleSessions } = await import('../utils/session-ordering');
        result = getOrderedVisibleSessions(useSessionStore.getState().sessions);
        break;
      }
      case 'session-select': {
        const { sessionId } = params as { sessionId: string | null };
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().focusTile(sessionId ? `session:${sessionId}` : null);
        result = true;
        break;
      }
      case 'session-get-selected': {
        const { useSessionStore } = await import('../stores/session-store');
        result = useSessionStore.getState().selectedSessionId;
        break;
      }
      case 'session-created': {
        const { session } = params as { session: import('@shared/types').SessionInfo };
        const { useSessionStore } = await import('../stores/session-store');
        const { useLayoutStore } = await import('../stores/layout-store');
        const { useTerminalPanelStore } = await import('../stores/terminal-panel-store');
        const { basename } = await import('../utils/path-utils');
        useSessionStore.getState().addSession(session);
        if (session.sessionType === 'terminal') {
          useTerminalPanelStore.getState().addTerminal({
            sessionId: session.sessionId,
            label: session.label || 'Terminal',
            cwd: session.cwd,
            repo: basename(session.cwd),
          });
        } else {
          useLayoutStore.getState().addTile(session.sessionId);
          useLayoutStore.getState().persist();
          useLayoutStore.getState().focusTile(`session:${session.sessionId}`);
        }
        result = true;
        break;
      }
      case 'session-set-sessions': {
        const { sessions } = params as { sessions: import('@shared/types').SessionInfo[] };
        const { useSessionStore } = await import('../stores/session-store');
        useSessionStore.getState().setSessions(sessions);
        result = true;
        break;
      }
      case 'layout-sidebar-collapsed': {
        const { useLayoutStore } = await import('../stores/layout-store');
        result = useLayoutStore.getState().sidebarCollapsed;
        break;
      }
      case 'layout-set-sidebar-collapsed': {
        const { collapsed } = params as { collapsed: boolean };
        const { useLayoutStore } = await import('../stores/layout-store');
        const state = useLayoutStore.getState();
        if (state.sidebarCollapsed !== collapsed) {
          state.toggleSidebar();
        }
        result = true;
        break;
      }
      case 'layout-toggle-keyboard-shortcuts': {
        const { useDialogStore } = await import('../stores/dialog-store');
        const current = useDialogStore.getState().showKeyboardShortcuts;
        useDialogStore.getState().setShowKeyboardShortcuts(!current);
        result = !current;
        break;
      }
      case 'terminal-panel-toggle': {
        const { executeAppCommand } = await import('../utils/app-commands');
        executeAppCommand({ command: 'toggle-terminal-panel' });
        const { useTerminalPanelStore } = await import('../stores/terminal-panel-store');
        const state = useTerminalPanelStore.getState();
        result = {
          panelVisible: state.panelVisible,
          terminalCount: Object.keys(state.terminals).length,
        };
        break;
      }
      case 'layout-toggle-command-palette': {
        const { useDialogStore } = await import('../stores/dialog-store');
        const current = useDialogStore.getState().showCommandPalette;
        useDialogStore.getState().setShowCommandPalette(!current);
        result = !current;
        break;
      }
      case 'layout-switch-sidebar-tab': {
        const { tab } = params as { tab: string };
        const { useLayoutStore } = await import('../stores/layout-store');
        const store = useLayoutStore.getState();
        const targetTab = tab as import('@shared/types').SidebarTab;
        if (store.sidebarCollapsed) {
          store.setActiveSidebarTab(targetTab);
          store.toggleSidebar();
        } else if (store.activeSidebarTab === targetTab) {
          store.toggleSidebar();
        } else {
          store.setActiveSidebarTab(targetTab);
        }
        result = { tab: useLayoutStore.getState().activeSidebarTab };
        break;
      }
      case 'layout-get-sidebar-tab': {
        const { useLayoutStore } = await import('../stores/layout-store');
        result = { tab: useLayoutStore.getState().activeSidebarTab };
        break;
      }
      case 'layout-get-view-mode': {
        const { useLayoutStore } = await import('../stores/layout-store');
        result = { viewMode: useLayoutStore.getState().viewMode };
        break;
      }
      case 'layout-set-view-mode': {
        const { mode } = params as { mode: string };
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().setViewMode(mode as import('@shared/types').ViewMode);
        result = { viewMode: mode };
        break;
      }
      case 'sidebar-set-session-filter': {
        const { query } = params as { query: string };
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().setSessionFilterQuery(query);
        result = { query };
        break;
      }
      case 'sidebar-get-session-filter': {
        const { useLayoutStore } = await import('../stores/layout-store');
        result = { query: useLayoutStore.getState().sessionFilterQuery };
        break;
      }
      case 'kanban-get-columns': {
        const { useSessionStore } = await import('../stores/session-store');
        const { useLayoutStore } = await import('../stores/layout-store');
        const { groupSessionsByColumn, isKanbanSession } = await import('../components/Kanban/kanban-utils');
        const { sessionActivity } = await import('@shared/tool-activity');
        const { usePermissionStore } = await import('../stores/permission-store');
        const { reviewPermissionRequest } = await import('../utils/permission-review');
        const { canOfferQuickReply } = await import('../utils/quick-reply');
        const permissions = usePermissionStore.getState();
        // What the card's request panel shows, without the (possibly
        // secret-bearing) input itself: this tool also runs in production.
        const cardPermission = (sessionId: string, status: string) => {
          const pending = permissions.bySession[sessionId];
          if (!pending?.length || status === 'ended') return null;
          const review = reviewPermissionRequest(pending[0]);
          return {
            requestId: pending[0].requestId,
            toolName: pending[0].toolName,
            title: review.title,
            allowOffered: review.fullyShown,
            limit: review.limit,
            pendingCount: pending.length,
            sending: permissions.sending[pending[0].requestId] ?? null,
          };
        };
        const layoutState = useLayoutStore.getState();
        // Same membership rule as the board: terminals only when the setting is on.
        const sessions = Object.values(useSessionStore.getState().sessions)
          .filter((s) => isKanbanSession(s, layoutState.kanbanShowTerminals));
        const grouped = groupSessionsByColumn(sessions);
        result = {
          expandedSessionId: layoutState.kanbanExpandedSessionId,
          showTerminals: layoutState.kanbanShowTerminals,
          project: layoutState.kanbanProject,
          // Columns always come from the store, so Completed sessions are
          // reported even while that column is drawn as a collapsed rail.
          completedCollapsed: layoutState.kanbanCompletedCollapsed,
          openFiles: layoutState.kanbanOpenFiles,
          activeFile: layoutState.kanbanActiveFile,
          columns: Object.fromEntries(
            Object.entries(grouped).map(([col, colSessions]) => [
              col,
              colSessions.map((s) => ({
                sessionId: s.sessionId,
                label: s.label,
                status: s.status,
                attentionLevel: s.attentionLevel,
                // The activity line as the card shows it (null when hidden).
                activity: sessionActivity(s),
                // The held permission request the card shows (null when none).
                permission: cardPermission(s.sessionId, s.status),
                // When the session comes back and why it is parked (null = not scheduled).
                schedule: s.schedule,
                // Whether the card offers the inline reply box (rule: canOfferQuickReply).
                quickReply: canOfferQuickReply(s, (permissions.bySession[s.sessionId]?.length ?? 0) > 0),
              })),
            ]),
          ),
        };
        break;
      }
      case 'kanban-expand-session': {
        const { sessionId } = params as { sessionId: string };
        const { openKanbanSession } = await import('../utils/session-actions');
        openKanbanSession(sessionId);
        result = { expanded: sessionId };
        break;
      }
      case 'kanban-select-session': {
        const { sessionId } = params as { sessionId: string };
        const { selectKanbanSession } = await import('../utils/session-actions');
        selectKanbanSession(sessionId);
        result = { selected: sessionId };
        break;
      }
      case 'session-navigate': {
        const command = params as Extract<AppCommand, { command: `focus-${string}` }>;
        const { executeAppCommand } = await import('../utils/app-commands');
        const { useLayoutStore } = await import('../stores/layout-store');
        const { useSessionStore } = await import('../stores/session-store');
        executeAppCommand(command);
        const layout = useLayoutStore.getState();
        result = {
          viewMode: layout.viewMode,
          selectedSessionId: useSessionStore.getState().selectedSessionId,
          expandedSessionId: layout.kanbanExpandedSessionId,
          kanbanProject: layout.kanbanProject,
        };
        break;
      }
      case 'kanban-get-completed-collapsed': {
        const { useLayoutStore } = await import('../stores/layout-store');
        result = {
          collapsed: useLayoutStore.getState().kanbanCompletedCollapsed,
          // DOM check so tests can verify what is drawn (only meaningful while the board is visible).
          railRendered: document.querySelector('[data-kanban-rail]') !== null,
          columnRendered: document.querySelector('[data-kanban-column="completed"]') !== null,
        };
        break;
      }
      case 'kanban-set-completed-collapsed': {
        const { collapsed } = params as { collapsed: boolean };
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().setKanbanCompletedCollapsed(collapsed);
        result = { collapsed: useLayoutStore.getState().kanbanCompletedCollapsed };
        break;
      }
      case 'kanban-set-show-terminals': {
        const { show } = params as { show: boolean };
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().setKanbanShowTerminals(show);
        result = { showTerminals: useLayoutStore.getState().kanbanShowTerminals };
        break;
      }
      case 'kanban-set-project': {
        const { projectPath } = params as { projectPath: string | null };
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().setKanbanProject(projectPath);
        result = { project: useLayoutStore.getState().kanbanProject };
        break;
      }
      case 'new-session-get-defaults': {
        const { sessionType } = params as { sessionType: string };
        const { getDefaultsProject, loadNewSessionDefaults } = await import('../utils/new-session-defaults');
        const projectPath = getDefaultsProject();
        result = { projectPath, defaults: await loadNewSessionDefaults(sessionType, projectPath) };
        break;
      }
      case 'kanban-collapse': {
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().clearKanbanExpand();
        result = { collapsed: true };
        break;
      }
      case 'file-open-viewer': {
        const { absolutePath } = params as { absolutePath: string };
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().addFileViewer(absolutePath);
        useLayoutStore.getState().persist();
        result = { ok: true };
        break;
      }
      case 'diff-open-viewer': {
        const { absolutePath } = params as { absolutePath: string };
        const { useLayoutStore } = await import('../stores/layout-store');
        useLayoutStore.getState().addDiffViewer(absolutePath);
        useLayoutStore.getState().persist();
        result = { ok: true };
        break;
      }
      case 'quick-open-toggle': {
        const { mode } = params as { mode: 'files' | 'commands' };
        const { useDialogStore } = await import('../stores/dialog-store');
        const store = useDialogStore.getState();
        if (store.showCommandPalette) {
          store.setShowCommandPalette(false);
          result = false;
        } else {
          store.openQuickOpen(mode);
          result = true;
        }
        break;
      }
      case 'terminal-panel-set-height': {
        const { height } = params as { height: number };
        const { useTerminalPanelStore } = await import('../stores/terminal-panel-store');
        useTerminalPanelStore.getState().setPanelHeight(height);
        // ResizeObserver doesn't fire in background/non-painting Electron windows, so
        // explicitly fit all registered terminals after the DOM layout propagates.
        await new Promise<void>((resolve) => window.setTimeout(() => {
          terminalRegistry.forEach((term) => {
            // Access FitAddon via xterm's internal addon manager.
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const addons: Array<{ instance?: { fit?: () => void } }> = (term as any)?._addonManager?._addons ?? [];
            for (const addon of addons) {
              if (typeof addon?.instance?.fit === 'function') {
                addon.instance.fit();
              }
            }
          });
          resolve();
        }, 50));
        result = true;
        break;
      }
      case 'terminal-panel-get-dimensions': {
        const { useTerminalPanelStore } = await import('../stores/terminal-panel-store');
        const store = useTerminalPanelStore.getState();
        const panelEl = document.querySelector('[data-terminal-panel]');
        const xtermEl = panelEl?.querySelector('.xterm');
        result = {
          panelHeight: store.panelHeight,
          panelVisible: store.panelVisible,
          panelClientHeight: panelEl?.clientHeight ?? 0,
          xtermHeight: xtermEl?.getBoundingClientRect().height ?? 0,
        };
        break;
      }
      case 'terminal-activate-terminal': {
        const { sessionId } = params as { sessionId: string };
        const { useTerminalPanelStore } = await import('../stores/terminal-panel-store');
        useTerminalPanelStore.getState().activateTerminal(sessionId);
        result = { ok: true };
        break;
      }
      case 'terminal-panel-remove-tab': {
        const { sessionId } = params as { sessionId: string };
        const { useTerminalPanelStore } = await import('../stores/terminal-panel-store');
        useTerminalPanelStore.getState().removeTerminal(sessionId);
        result = true;
        break;
      }
      case 'terminal-force-dispose-hidden': {
        const { sessionId } = params as { sessionId: string };
        result = { ok: forceDisposeHiddenTile(sessionId) };
        break;
      }
      case 'app-get-settings': {
        const { useSettingsStore } = await import('../stores/settings-store');
        // Re-read so settings main wrote directly (commits_set_scan_mode) are current.
        await useSettingsStore.getState().load();
        result = useSettingsStore.getState().settings;
        break;
      }
      case 'app-set-setting': {
        const { name, value } = params as { name: AppSettingName; value: unknown };
        const { useSettingsStore } = await import('../stores/settings-store');
        const stored = useSettingsStore.getState().set(name, value);
        result = stored === null
          ? { error: `Invalid value for ${name}: ${JSON.stringify(value)}` }
          : useSettingsStore.getState().settings;
        break;
      }
      case 'terminal-get-preserve-scrollback': {
        const { useSettingsStore } = await import('../stores/settings-store');
        result = { enabled: useSettingsStore.getState().settings.terminalPreserveScrollback };
        break;
      }
      case 'terminal-set-preserve-scrollback': {
        const { enabled } = params as { enabled: boolean };
        const { useSettingsStore } = await import('../stores/settings-store');
        useSettingsStore.getState().set('terminalPreserveScrollback', enabled);
        result = { enabled };
        break;
      }
      case 'terminal-instance-token': {
        // Returns a token that is stable for the lifetime of a single xterm
        // Terminal object. Used by tests to verify that maximize/restore
        // doesn't churn TerminalInstance — if a maximize cycle dropped the
        // token to undefined or replaced it with a different value, the
        // component had been unmounted and remounted underneath us.
        const { sessionId } = params as { sessionId: string };
        const term = terminalRegistry.get(sessionId);
        if (!term) {
          result = null;
          break;
        }
        type Stamped = typeof term & { __mcodeInstanceToken?: string };
        const stamped = term as Stamped;
        if (!stamped.__mcodeInstanceToken) {
          stamped.__mcodeInstanceToken = `term-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        }
        result = stamped.__mcodeInstanceToken;
        break;
      }
      case 'terminal-modes': {
        // Live xterm mode state — lets tests assert that a remounted terminal
        // restored alt screen / mouse tracking from the replay.
        const { sessionId } = params as { sessionId: string };
        const term = terminalRegistry.get(sessionId);
        if (!term) {
          result = null;
          break;
        }
        const m = term.modes;
        result = {
          activeBuffer: term.buffer.active.type,
          mouseTrackingMode: m.mouseTrackingMode,
          sendFocusMode: m.sendFocusMode,
          bracketedPasteMode: m.bracketedPasteMode,
          applicationCursorKeysMode: m.applicationCursorKeysMode,
        };
        break;
      }
      case 'terminal-action': {
        const { sessionId, action } = params as { sessionId: string; action: string };
        const term = terminalRegistry.get(sessionId);
        if (!term) {
          result = { error: 'Session not found' };
          break;
        }
        switch (action) {
          case 'copy':
            result = { text: term.getSelection() || '' };
            break;
          case 'selectAll':
            term.selectAll();
            result = { ok: true };
            break;
          case 'clear':
            term.clear();
            result = { ok: true };
            break;
          case 'refit':
            result = { ok: forceRefit(sessionId) };
            break;
          default:
            result = { error: `Unknown action: ${action}` };
        }
        break;
      }
    }

    window.mcode.devtools.sendResponse(requestId, result);
  });
}
