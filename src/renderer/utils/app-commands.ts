import type { AppCommand, SessionInfo } from '@shared/types';
import { getLeaves } from 'react-mosaic-component';
import { useLayoutStore } from '../stores/layout-store';
import { useSettingsStore } from '../stores/settings-store';
import { useDialogStore } from '../stores/dialog-store';
import { sessionIdFromTileId } from './tile-id';
import { useSessionStore } from '../stores/session-store';
import { useTerminalPanelStore } from '../stores/terminal-panel-store';
import { getOrderedOpenSessions } from './session-ordering';
import {
  createTerminalSession,
  navigateToKanbanSession,
  openAttentionSession,
  splitAndCreateTerminal,
} from './session-actions';
import { getBoardOrderedSessions, getNextAttentionSession } from '../components/Kanban/kanban-utils';

/**
 * Open sessions navigable by focus commands: in tiles mode those with visible
 * tiles, in sidebar order; in kanban mode those on the board, in board order.
 */
function getNavigableSessions(): SessionInfo[] {
  const { viewMode, mosaicTree, kanbanProject, kanbanShowTerminals } = useLayoutStore.getState();
  const { sessions } = useSessionStore.getState();
  if (viewMode === 'kanban') {
    return getBoardOrderedSessions(sessions, kanbanProject, kanbanShowTerminals)
      .filter((s) => s.status !== 'ended');
  }
  if (!mosaicTree) return [];
  const visibleIds = new Set(
    getLeaves(mosaicTree).map(sessionIdFromTileId).filter(Boolean),
  );
  return getOrderedOpenSessions(sessions).filter((s) => visibleIds.has(s.sessionId));
}

/** The session the user is on: the expanded one in kanban mode, else the selected one. */
function getCurrentSessionId(): string | null {
  const { viewMode, kanbanExpandedSessionId } = useLayoutStore.getState();
  return (viewMode === 'kanban' ? kanbanExpandedSessionId : null)
    ?? useSessionStore.getState().selectedSessionId;
}

/**
 * Execute an AppCommand dispatched from the Electron menu or command palette.
 * Extracted from App.tsx so it can be called from both the IPC listener and the palette.
 */
export function executeAppCommand(command: AppCommand): void {
  switch (command.command) {
    case 'new-session':
      useDialogStore.getState().setShowNewSessionDialog(true, command.sessionType);
      break;

    case 'new-terminal':
      createTerminalSession().catch(console.error);
      break;

    case 'toggle-sidebar':
      useLayoutStore.getState().toggleSidebar();
      break;

    case 'show-keyboard-shortcuts': {
      const ds = useDialogStore.getState();
      ds.setShowKeyboardShortcuts(!ds.showKeyboardShortcuts);
      break;
    }

    case 'focus-session-index': {
      const ordered = getNavigableSessions();
      const target = ordered[command.index];
      if (!target) break;
      if (useLayoutStore.getState().viewMode === 'kanban') {
        navigateToKanbanSession(target.sessionId);
        break;
      }
      useLayoutStore.getState().addTile(target.sessionId);
      useLayoutStore.getState().persist();
      useLayoutStore.getState().focusTile(`session:${target.sessionId}`);
      break;
    }

    case 'focus-next-session':
    case 'focus-prev-session': {
      const { viewMode, mosaicTree, selectedTileId } = useLayoutStore.getState();

      if (viewMode === 'tiles') {
        if (!mosaicTree) break;
        const sessions = useSessionStore.getState().sessions;
        const allTileIds = getLeaves(mosaicTree).filter((id) => {
          const sid = sessionIdFromTileId(id);
          if (!sid) return true; // viewer/diff tiles always included
          return sessions[sid] && sessions[sid].status !== 'ended';
        });
        if (allTileIds.length === 0) break;

        const { selectedSessionId } = useSessionStore.getState();
        const currentTileId = selectedSessionId
          ? `session:${selectedSessionId}`
          : selectedTileId;
        const currentIdx = currentTileId ? allTileIds.indexOf(currentTileId) : -1;

        let nextIdx: number;
        if (command.command === 'focus-next-session') {
          nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % allTileIds.length;
        } else {
          nextIdx = currentIdx < 0 ? allTileIds.length - 1 : (currentIdx - 1 + allTileIds.length) % allTileIds.length;
        }

        const nextTileId = allTileIds[nextIdx];
        const nextSessionId = sessionIdFromTileId(nextTileId);

        if (nextSessionId) {
          useLayoutStore.getState().addTile(nextSessionId);
          useLayoutStore.getState().persist();
        }
        useLayoutStore.getState().focusTile(nextTileId);
        if (!nextSessionId) {
          requestAnimationFrame(() => {
            const el = document.querySelector(`[data-tile-id="${nextTileId}"]`) as HTMLElement | null;
            el?.focus();
          });
        }
        break;
      }

      // Kanban mode: cycle through sessions (tile-independent)
      const currentId = getCurrentSessionId();
      const ordered = getNavigableSessions();
      if (ordered.length === 0) break;

      const currentIdx = ordered.findIndex((s) => s.sessionId === currentId);

      let nextIdx: number;
      if (command.command === 'focus-next-session') {
        nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % ordered.length;
      } else {
        nextIdx = currentIdx < 0 ? ordered.length - 1 : (currentIdx - 1 + ordered.length) % ordered.length;
      }

      navigateToKanbanSession(ordered[nextIdx].sessionId);
      break;
    }

    case 'focus-next-attention-session': {
      const next = getNextAttentionSession(useSessionStore.getState().sessions, getCurrentSessionId());
      if (next) openAttentionSession(next);
      break;
    }

    case 'show-settings': {
      const ds = useDialogStore.getState();
      ds.setShowSettings(!ds.showSettings);
      break;
    }

    case 'show-memory-inspector': {
      const ds = useDialogStore.getState();
      ds.setShowMemoryInspector(!ds.showMemoryInspector);
      break;
    }

    case 'switch-sidebar-tab': {
      const store = useLayoutStore.getState();
      // If switching to the activity tab while it's hidden, make it visible first
      if (command.tab === 'activity' && !useSettingsStore.getState().settings.showActivityTab) {
        useSettingsStore.getState().set('showActivityTab', true);
      }
      if (store.sidebarCollapsed) {
        // Panel collapsed: expand to the requested tab
        store.setActiveSidebarTab(command.tab);
        store.toggleSidebar();
      } else if (store.activeSidebarTab === command.tab) {
        // Same tab: collapse the panel
        store.toggleSidebar();
      } else {
        store.setActiveSidebarTab(command.tab);
      }
      break;
    }

    case 'clear-all-attention':
      window.mcode.sessions.clearAllAttention().catch(console.error);
      break;

    case 'close-all-tiles':
      useLayoutStore.getState().removeAllTiles();
      useLayoutStore.getState().persist();
      break;

    case 'show-command-palette': {
      const ds = useDialogStore.getState();
      ds.setShowSettings(false);
      ds.setShowKeyboardShortcuts(false);
      if (ds.showCommandPalette) {
        ds.setShowCommandPalette(false);
      } else {
        ds.openQuickOpen('commands');
      }
      break;
    }

    case 'show-create-task':
      useDialogStore.getState().setShowCreateTaskDialog(true);
      break;

    case 'show-create-task-plan-response':
      useDialogStore.getState().openCreateTaskDialog({ taskType: 'planResponse' });
      break;

    case 'quick-open': {
      const ds = useDialogStore.getState();
      ds.setShowSettings(false);
      ds.setShowKeyboardShortcuts(false);
      if (ds.showCommandPalette) {
        ds.setShowCommandPalette(false);
      } else {
        ds.openQuickOpen('files');
      }
      break;
    }

    case 'set-view-mode':
      useLayoutStore.getState().setViewMode(command.mode);
      break;

    case 'toggle-view-mode': {
      const current = useLayoutStore.getState().viewMode;
      useLayoutStore.getState().setViewMode(current === 'tiles' ? 'kanban' : 'tiles');
      break;
    }

    case 'search-in-files': {
      const store = useLayoutStore.getState();
      // Ensure sidebar is open on the search tab
      if (store.sidebarCollapsed) {
        store.setActiveSidebarTab('search');
        store.toggleSidebar();
      } else if (store.activeSidebarTab !== 'search') {
        store.setActiveSidebarTab('search');
      }
      // The SearchPanel component listens for this command to focus its input
      break;
    }

    case 'run-shell-command': {
      const ds = useDialogStore.getState();
      ds.setShowSettings(false);
      ds.setShowKeyboardShortcuts(false);
      if (ds.showCommandPalette) {
        ds.setShowCommandPalette(false);
      } else {
        ds.openQuickOpen('shell');
      }
      break;
    }

    case 'open-snippets': {
      const ds = useDialogStore.getState();
      ds.setShowSettings(false);
      ds.setShowKeyboardShortcuts(false);
      if (ds.showCommandPalette) {
        ds.setShowCommandPalette(false);
      } else {
        ds.openQuickOpen('snippets');
      }
      break;
    }

    case 'open-todos': {
      const ds = useDialogStore.getState();
      ds.setShowSettings(false);
      ds.setShowKeyboardShortcuts(false);
      if (ds.showCommandPalette) {
        ds.setShowCommandPalette(false);
      } else {
        ds.openQuickOpen('todos');
      }
      break;
    }

    case 'split-terminal-horizontal': {
      const panel = useTerminalPanelStore.getState();
      if (panel.activeTabGroupId) splitAndCreateTerminal(panel.activeTabGroupId, 'horizontal');
      break;
    }

    case 'split-terminal-vertical': {
      const panel = useTerminalPanelStore.getState();
      if (panel.activeTabGroupId) splitAndCreateTerminal(panel.activeTabGroupId, 'vertical');
      break;
    }

    case 'close-terminal': {
      const panel = useTerminalPanelStore.getState();
      const entry = panel.getActiveTerminal();
      if (entry) {
        window.mcode.sessions.kill(entry.sessionId).catch(console.error);
        panel.removeTerminal(entry.sessionId);
      }
      break;
    }

    case 'cycle-terminal-tab':
      useTerminalPanelStore.getState().cycleTab(command.direction);
      break;

    case 'toggle-terminal-panel': {
      const panel = useTerminalPanelStore.getState();
      const panelEl = document.querySelector('[data-terminal-panel]');
      const focusedInPanel = panelEl?.contains(document.activeElement) ?? false;

      const focusPanelTerminal = (): void => {
        requestAnimationFrame(() => {
          const el = document.querySelector('[data-terminal-panel] .xterm-helper-textarea') as HTMLElement | null;
          if (el) {
            el.focus();
          } else {
            const container = document.querySelector('[data-terminal-panel]');
            if (container instanceof HTMLElement) container.focus();
          }
        });
      };

      // The panel only renders when it has at least one terminal — with none,
      // toggling visibility alone would be a no-op, so create the first terminal
      // (addTerminal also shows the panel).
      if (Object.keys(panel.terminals).length === 0) {
        createTerminalSession()
          .then(focusPanelTerminal)
          .catch(console.error);
        break;
      }

      if (panel.panelVisible && focusedInPanel) {
        // Panel visible + focused → hide panel, return focus to workspace
        panel.setPanelVisible(false);
        requestAnimationFrame(() => {
          const tile = document.querySelector('.mosaic-tile .xterm-helper-textarea') as HTMLElement | null;
          tile?.focus();
        });
      } else if (panel.panelVisible) {
        // Panel visible + not focused → focus it
        focusPanelTerminal();
      } else {
        // Panel hidden → show and focus
        panel.setPanelVisible(true);
        focusPanelTerminal();
      }
      break;
    }
  }
}
