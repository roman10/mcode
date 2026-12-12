import type { SessionInfo } from '@shared/types';
import { getLeaves } from 'react-mosaic-component';
import { basename } from '../utils/path-utils';
import { getSessionProject } from './session-project';
import { useSessionStore } from '../stores/session-store';
import { useLayoutStore } from '../stores/layout-store';
import { useTerminalPanelStore, type SplitDirection } from '../stores/terminal-panel-store';

/**
 * Select a kanban card (single click). The session is not opened, so its
 * attention is kept and the card stays in its column.
 */
export function selectKanbanSession(sessionId: string): void {
  useLayoutStore.getState().focusTile(`session:${sessionId}`, 'system');
}

/** Open a kanban card (double-click, Cmd+Enter, open button): focus, clear attention, expand. */
export function openKanbanSession(sessionId: string): void {
  const layout = useLayoutStore.getState();
  layout.focusTile(`session:${sessionId}`);
  layout.expandKanbanSession(sessionId);
}

/**
 * Move to a session from the keyboard in kanban mode. On the board this selects
 * the card. When a session is expanded, or open files cover the board, a
 * selection would be invisible, so the session is opened instead.
 */
export function navigateToKanbanSession(sessionId: string): void {
  const { kanbanExpandedSessionId, kanbanOpenFiles } = useLayoutStore.getState();
  if (kanbanExpandedSessionId || kanbanOpenFiles.length > 0) {
    openKanbanSession(sessionId);
    return;
  }
  selectKanbanSession(sessionId);
  // Move DOM focus off any previously focused card, so Cmd+Enter opens this one.
  const card = document.querySelector<HTMLElement>(`[data-kanban-session="${sessionId}"]`);
  card?.closest<HTMLElement>('[data-kanban-board]')?.focus({ preventScroll: true });
  card?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/**
 * Focus a session's tile in tiles mode, adding it if needed. If another tile is
 * maximized over it, the maximized view moves to this session.
 */
export function openSessionTile(sessionId: string): void {
  const layout = useLayoutStore.getState();
  const tileId = `session:${sessionId}`;
  // Checked before addTile, which would splice a new tile into the maximized view.
  const hiddenByMaximize = layout.maximizedTree !== null && !getLeaves(layout.maximizedTree).includes(tileId);
  layout.addTile(sessionId);
  if (hiddenByMaximize) layout.maximizeTile(tileId);
  layout.persist();
  layout.focusTile(tileId);
}

/** Open a session that needs attention, making sure it is visible in the current view mode. */
export function openAttentionSession(session: SessionInfo): void {
  const layout = useLayoutStore.getState();
  if (layout.viewMode === 'kanban') {
    // Collapsing back to the board must show the session's card.
    if (layout.kanbanProject !== null && getSessionProject(session) !== layout.kanbanProject) {
      layout.setKanbanProject(null);
    }
    openKanbanSession(session.sessionId);
    return;
  }
  openSessionTile(session.sessionId);
}

/** Auto-expand a newly created session when in kanban view mode. */
export function autoExpandInKanban(sessionId: string): void {
  const { viewMode, expandKanbanSession } = useLayoutStore.getState();
  if (viewMode === 'kanban') {
    expandKanbanSession(sessionId);
  }
}

/**
 * Create a new terminal session using the selected session's cwd (or $HOME).
 * The terminal is added to the bottom terminal panel, not the mosaic layout.
 */
export async function createTerminalSession(tabGroupId?: string): Promise<void> {
  const { sessions, selectedSessionId } = useSessionStore.getState();
  const selectedSession = selectedSessionId ? sessions[selectedSessionId] : null;
  const cwd = selectedSession?.cwd || window.mcode.app.getHomeDir();

  const session = await window.mcode.sessions.create({
    cwd,
    sessionType: 'terminal',
  });

  useSessionStore.getState().addSession(session);

  // Add to terminal panel instead of mosaic tiles
  useTerminalPanelStore.getState().addTerminal(
    {
      sessionId: session.sessionId,
      label: session.label || 'Terminal',
      cwd,
      repo: basename(cwd),
    },
    tabGroupId,
  );
}

/**
 * Split a terminal tab group and create a new terminal in the new pane.
 */
export async function splitAndCreateTerminal(
  tabGroupId: string,
  direction: SplitDirection,
): Promise<void> {
  const newGroupId = useTerminalPanelStore.getState().splitTabGroup(tabGroupId, direction);
  if (newGroupId) {
    await createTerminalSession(newGroupId);
  }
}

/** Resolve the CWD from the selected session or most recent session, falling back to $HOME. */
export function resolveActiveCwd(): string {
  const { sessions, selectedSessionId } = useSessionStore.getState();
  const selectedSession = selectedSessionId ? sessions[selectedSessionId] : null;
  if (selectedSession) return selectedSession.cwd;

  // Fallback: most recently created session's cwd
  const sorted = Object.values(sessions).sort(
    (a, b) => b.startedAt.localeCompare(a.startedAt),
  );
  return sorted[0]?.cwd ?? window.mcode.app.getHomeDir();
}

function firstLineLabel(cmd: string): string {
  const lines = cmd.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
  const first = lines[0] ?? cmd.trim();
  const truncated = first.length > 80 ? first.slice(0, 79) + '…' : first;
  return lines.length > 1 ? `${truncated} ↵` : truncated;
}

/**
 * Run a shell command in a new terminal tab in the bottom panel.
 */
export async function runShellCommand(
  commandString: string,
  cwd?: string,
): Promise<void> {
  const effectiveCwd = cwd ?? resolveActiveCwd();
  const label = firstLineLabel(commandString);

  const session = await window.mcode.sessions.create({
    cwd: effectiveCwd,
    sessionType: 'terminal',
    label,
    initialCommand: commandString,
  });

  useTerminalPanelStore.getState().addTerminal({
    sessionId: session.sessionId,
    label,
    cwd: effectiveCwd,
    repo: basename(effectiveCwd),
  });
}
