import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { McpTestClient } from '../mcp-client';
import {
  createLiveClaudeTestSession,
  killAndWaitEnded,
  cleanupSessions,
  injectHookEvent,
  getTileCount,
  getViewMode,
  setViewMode,
  getKanbanState,
  expandKanbanSession,
  selectKanbanSession,
  navigateSession,
  getSidebarSelected,
  collapseKanban,
  waitForTileCount,
  waitForViewMode,
  waitForAttention,
  waitForAttentionCleared,
  waitForKanbanColumn,
  waitForKanbanCollapse,
  getKanbanCompletedCollapsed,
  setKanbanCompletedCollapsed,
  setKanbanShowTerminals,
  createTestSession,
  type SessionInfo,
  resetTestState,
  sleep,
  pollUntil,
} from '../helpers';

describe('kanban layout', () => {
  const client = new McpTestClient();
  const sessionIds: string[] = [];
  let originalViewMode: string;

  beforeAll(async () => {
    await client.connect();
    await resetTestState(client);
    // Save the original view mode so we can restore it after tests
    originalViewMode = await getViewMode(client);
  });

  afterAll(async () => {
    // Restore original view mode
    await setViewMode(client, originalViewMode as 'tiles' | 'kanban');
    await cleanupSessions(client, sessionIds);
    await client.disconnect();
  });

  it('switches view mode to kanban and back', async () => {
    await setViewMode(client, 'kanban');
    expect(await getViewMode(client)).toBe('kanban');

    await setViewMode(client, 'tiles');
    expect(await getViewMode(client)).toBe('tiles');

    await setViewMode(client, 'kanban');
    expect(await getViewMode(client)).toBe('kanban');
  });

  it('groups active sessions into the working column', async () => {
    await setViewMode(client, 'kanban');

    const tilesBefore = await getTileCount(client);
    const session = await createLiveClaudeTestSession(client);
    sessionIds.push(session.sessionId);
    await waitForTileCount(client, tilesBefore + 1);
    await waitForKanbanColumn(client, session.sessionId, 'working');

    const state = await getKanbanState(client);
    const workingIds = state.columns['working']?.map((s) => s.sessionId) ?? [];
    expect(workingIds).toContain(session.sessionId);
  });

  it('moves ended sessions to the completed column', async () => {
    const tilesBefore = await getTileCount(client);
    const session = await createLiveClaudeTestSession(client);
    sessionIds.push(session.sessionId);
    await waitForTileCount(client, tilesBefore + 1);

    await killAndWaitEnded(client, session.sessionId);
    await waitForKanbanColumn(client, session.sessionId, 'completed');

    const state = await getKanbanState(client);
    const completedIds = state.columns['completed']?.map((s) => s.sessionId) ?? [];
    expect(completedIds).toContain(session.sessionId);
  });

  it('moves sessions with high attention to needs-attention column', async () => {
    const session = await createLiveClaudeTestSession(client);
    sessionIds.push(session.sessionId);

    // Inject a PermissionRequest hook event to raise attention to high
    await injectHookEvent(client, session.sessionId, 'PermissionRequest', {
      toolName: 'file:write',
    });
    await waitForAttention(client, session.sessionId, 'action');

    const state = await getKanbanState(client);
    const needsAttentionIds = state.columns['needs-attention']?.map((s) => s.sessionId) ?? [];
    expect(needsAttentionIds).toContain(session.sessionId);
  });

  it('keeps a finished session in needs-attention when its card is only selected', async () => {
    await setViewMode(client, 'kanban');
    await waitForViewMode(client, 'kanban');
    await collapseKanban(client);

    const session = await createLiveClaudeTestSession(client);
    sessionIds.push(session.sessionId);
    await injectHookEvent(client, session.sessionId, 'SessionStart');
    const stopped = await injectHookEvent(client, session.sessionId, 'Stop');
    expect(stopped.status).toBe('idle');
    await waitForAttention(client, session.sessionId, 'action');
    await waitForKanbanColumn(client, session.sessionId, 'needs-attention');

    // A single click selects the card but does not open the session.
    await selectKanbanSession(client, session.sessionId);
    expect((await getSidebarSelected(client)).selectedSessionId).toBe(session.sessionId);
    await sleep(500);
    const info = await client.callToolJson<SessionInfo>('session_get_status', { sessionId: session.sessionId });
    expect(info.attentionLevel).toBe('action');
    const state = await getKanbanState(client);
    expect(state.expandedSessionId).toBeNull();
    expect(state.columns['needs-attention']?.map((s) => s.sessionId)).toContain(session.sessionId);

    // Opening it is what acknowledges the attention.
    await expandKanbanSession(client, session.sessionId);
    await waitForAttentionCleared(client, session.sessionId);
    await waitForKanbanColumn(client, session.sessionId, 'ready');
    expect((await getKanbanState(client)).expandedSessionId).toBe(session.sessionId);
    await collapseKanban(client);
  });

  it('expands a session and reports expandedSessionId', async () => {
    await setViewMode(client, 'kanban');

    const tilesBefore = await getTileCount(client);
    const session = await createLiveClaudeTestSession(client);
    sessionIds.push(session.sessionId);
    await waitForTileCount(client, tilesBefore + 1);

    await expandKanbanSession(client, session.sessionId);

    const state = await getKanbanState(client);
    expect(state.expandedSessionId).toBe(session.sessionId);

    await collapseKanban(client);

    const stateAfter = await getKanbanState(client);
    expect(stateAfter.expandedSessionId).toBeNull();
  });

  it('auto-collapses when expanded session is killed', async () => {
    await setViewMode(client, 'kanban');

    const tilesBefore = await getTileCount(client);
    const session = await createLiveClaudeTestSession(client);
    sessionIds.push(session.sessionId);
    await waitForTileCount(client, tilesBefore + 1);

    await expandKanbanSession(client, session.sessionId);

    const before = await getKanbanState(client);
    expect(before.expandedSessionId).toBe(session.sessionId);

    // Kill the session — KanbanLayout's useEffect should auto-collapse
    await killAndWaitEnded(client, session.sessionId);
    await waitForKanbanCollapse(client);

    const after = await getKanbanState(client);
    expect(after.expandedSessionId).toBeNull();
  });

  it('keeps an already-ended session expanded so it can be resumed', async () => {
    await setViewMode(client, 'kanban');

    const session = await createLiveClaudeTestSession(client);
    sessionIds.push(session.sessionId);

    // Make the session resumable (and prevent auto-delete on end)
    await injectHookEvent(client, session.sessionId, 'SessionStart', {
      claudeSessionId: `kanban-resume-test-${Date.now()}`,
    });

    await killAndWaitEnded(client, session.sessionId);
    await waitForKanbanColumn(client, session.sessionId, 'completed');

    // Opening a completed card must stay expanded (showing the resume prompt),
    // not bounce straight back to the board.
    await expandKanbanSession(client, session.sessionId);
    await sleep(500);
    expect((await getKanbanState(client)).expandedSessionId).toBe(session.sessionId);

    // Resuming from the expanded view keeps it expanded on the live session.
    await client.callToolJson<SessionInfo>('session_resume', { sessionId: session.sessionId });
    await pollUntil(
      async () => {
        const state = await getKanbanState(client);
        return !(state.columns['completed'] ?? []).some((s) => s.sessionId === session.sessionId);
      },
      10000,
      'Timeout waiting for resumed session to leave the completed column',
    );
    expect((await getKanbanState(client)).expandedSessionId).toBe(session.sessionId);

    // A subsequent end transition while expanded still auto-collapses.
    await killAndWaitEnded(client, session.sessionId);
    await waitForKanbanCollapse(client);
  });

  it('clears expansion when switching view modes', async () => {
    await setViewMode(client, 'kanban');

    const tilesBefore = await getTileCount(client);
    const session = await createLiveClaudeTestSession(client);
    sessionIds.push(session.sessionId);
    await waitForTileCount(client, tilesBefore + 1);

    await expandKanbanSession(client, session.sessionId);

    // Switch to tiles and back — expansion should be cleared
    await setViewMode(client, 'tiles');
    await waitForViewMode(client, 'tiles');
    await setViewMode(client, 'kanban');
    await waitForViewMode(client, 'kanban');

    const state = await getKanbanState(client);
    expect(state.expandedSessionId).toBeNull();
  });

  it('maintains tile tree in kanban mode', async () => {
    await setViewMode(client, 'kanban');

    const tilesBefore = await getTileCount(client);

    const session = await createLiveClaudeTestSession(client);
    sessionIds.push(session.sessionId);
    await waitForTileCount(client, tilesBefore + 1);

    // Even in kanban mode, the mosaic tree should be updated
    const tilesAfter = await getTileCount(client);
    expect(tilesAfter).toBe(tilesBefore + 1);

    // Switch back to tiles — the session should have a tile
    await setViewMode(client, 'tiles');
    await waitForViewMode(client, 'tiles');

    const tree = await client.callToolText('layout_get_tree');
    expect(tree).toContain(`session:${session.sessionId}`);
  });

  it('collapses Completed to a rail and still reports completed sessions', async () => {
    await setViewMode(client, 'kanban');
    await waitForViewMode(client, 'kanban');
    await collapseKanban(client);
    const original = await getKanbanCompletedCollapsed(client);

    try {
      const session = await createLiveClaudeTestSession(client);
      sessionIds.push(session.sessionId);
      // Keep the ended session around (resumable sessions are not auto-deleted).
      await injectHookEvent(client, session.sessionId, 'SessionStart', {
        claudeSessionId: `kanban-rail-test-${Date.now()}`,
      });

      await setKanbanCompletedCollapsed(client, true);
      await pollUntil(
        async () => (await getKanbanCompletedCollapsed(client)).railRendered,
        5000,
        'Timeout waiting for the Completed rail to render',
      );
      const collapsed = await getKanbanCompletedCollapsed(client);
      expect(collapsed).toEqual({ collapsed: true, railRendered: true, columnRendered: false });

      // Ending a session while collapsed: it is still reported in the completed column.
      await killAndWaitEnded(client, session.sessionId);
      await waitForKanbanColumn(client, session.sessionId, 'completed');
      const state = await getKanbanState(client);
      expect(state.completedCollapsed).toBe(true);
      expect(state.columns['completed']?.map((s) => s.sessionId)).toContain(session.sessionId);

      await setKanbanCompletedCollapsed(client, false);
      await pollUntil(
        async () => (await getKanbanCompletedCollapsed(client)).columnRendered,
        5000,
        'Timeout waiting for the Completed column to render',
      );
      expect(await getKanbanCompletedCollapsed(client)).toEqual({
        collapsed: false, railRendered: false, columnRendered: true,
      });
      expect((await getKanbanState(client)).completedCollapsed).toBe(false);

      // The preference survives a tiles round trip.
      await setViewMode(client, 'tiles');
      await waitForViewMode(client, 'tiles');
      await setViewMode(client, 'kanban');
      await waitForViewMode(client, 'kanban');
      expect((await getKanbanCompletedCollapsed(client)).collapsed).toBe(false);
    } finally {
      await setKanbanCompletedCollapsed(client, original.collapsed);
    }
  });

  it('leaves terminal sessions off the board unless Show terminal sessions is on', async () => {
    await setViewMode(client, 'kanban');
    await waitForViewMode(client, 'kanban');
    const original = (await getKanbanState(client)).showTerminals;
    const onBoard = (state: Awaited<ReturnType<typeof getKanbanState>>, id: string): boolean =>
      Object.values(state.columns).some((col) => col.some((s) => s.sessionId === id));

    try {
      const terminal = await createTestSession(client, { label: 'kanban-terminal' });
      sessionIds.push(terminal.sessionId);
      const agent = await createLiveClaudeTestSession(client);
      sessionIds.push(agent.sessionId);

      await setKanbanShowTerminals(client, false);
      const hidden = await getKanbanState(client);
      expect(hidden.showTerminals).toBe(false);
      expect(onBoard(hidden, terminal.sessionId)).toBe(false);
      expect(onBoard(hidden, agent.sessionId)).toBe(true);

      await setKanbanShowTerminals(client, true);
      const shown = await getKanbanState(client);
      expect(shown.showTerminals).toBe(true);
      expect(onBoard(shown, terminal.sessionId)).toBe(true);
      expect(onBoard(shown, agent.sessionId)).toBe(true);
    } finally {
      await setKanbanShowTerminals(client, original);
    }
  });

  it('navigates with the keyboard commands in board order', async () => {
    await setViewMode(client, 'kanban');
    await waitForViewMode(client, 'kanban');

    const working = await createLiveClaudeTestSession(client);
    sessionIds.push(working.sessionId);
    const asking = await createLiveClaudeTestSession(client);
    sessionIds.push(asking.sessionId);
    await injectHookEvent(client, asking.sessionId, 'SessionStart');
    await injectHookEvent(client, asking.sessionId, 'Stop');
    await waitForKanbanColumn(client, asking.sessionId, 'needs-attention');
    await collapseKanban(client);
    const tiles = await getTileCount(client);

    // On the board: selection moves through the columns, attention is kept.
    const boardOrder = Object.values((await getKanbanState(client)).columns)
      .flat()
      .filter((s) => s.status !== 'ended')
      .map((s) => s.sessionId);
    const start = boardOrder.indexOf(asking.sessionId);
    const after = boardOrder[(start + 1) % boardOrder.length];
    await selectKanbanSession(client, asking.sessionId);
    expect(await navigateSession(client, 'focus-next-session'))
      .toMatchObject({ selectedSessionId: after, expandedSessionId: null });
    expect(await navigateSession(client, 'focus-prev-session'))
      .toMatchObject({ selectedSessionId: asking.sessionId, expandedSessionId: null });
    await sleep(500);
    expect((await getKanbanState(client)).columns['needs-attention']?.map((s) => s.sessionId))
      .toContain(asking.sessionId);

    // Expanded: the view follows.
    await expandKanbanSession(client, asking.sessionId);
    const moved = await navigateSession(client, 'focus-next-session');
    expect(moved.expandedSessionId).not.toBe(asking.sessionId);
    expect(moved.expandedSessionId).toBe(moved.selectedSessionId);
    await collapseKanban(client);

    // Next attention: repeated calls reach the session, which clears its attention.
    await injectHookEvent(client, asking.sessionId, 'PermissionRequest', { toolName: 'file:write' });
    await waitForAttention(client, asking.sessionId, 'action');
    const candidates = (await getKanbanState(client)).columns['needs-attention']?.length ?? 0;
    const visited: (string | null)[] = [];
    for (let i = 0; i < candidates; i++) {
      visited.push((await navigateSession(client, 'focus-next-attention-session')).expandedSessionId);
    }
    expect(visited).toContain(asking.sessionId);
    await waitForAttentionCleared(client, asking.sessionId);

    expect(await getTileCount(client)).toBe(tiles);
    await collapseKanban(client);
  });

  it('removes tile from mosaic when session is killed in kanban mode', async () => {
    await setViewMode(client, 'kanban');

    const tilesBefore = await getTileCount(client);
    const session = await createLiveClaudeTestSession(client);
    sessionIds.push(session.sessionId);
    await waitForTileCount(client, tilesBefore + 1);

    await killAndWaitEnded(client, session.sessionId);
    await waitForKanbanColumn(client, session.sessionId, 'completed');

    // Zombie tile fix (74bdabc): tile must be removed from mosaic even in kanban mode
    await waitForTileCount(client, tilesBefore);
    expect(await getTileCount(client)).toBe(tilesBefore);
  });
});
