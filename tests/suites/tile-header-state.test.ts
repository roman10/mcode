import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { McpTestClient } from '../mcp-client';
import {
  createLiveClaudeTestSession,
  waitForActive,
  cleanupSessions,
  resetTestState,
  waitForTileCount,
  getTileCount,
  injectHookEvent,
  selectSession,
  navigateSession,
  expandKanbanSession,
  setViewMode,
  waitForViewMode,
  pollUntil,
} from '../helpers';

// Verifies the tile header / frame states through layout_get_tile_header_state,
// which reads the rendered DOM: the focused tile's accent ring, the
// needs-you tint + "Needs you — <reason>" banner, the Cmd+1-9 number, and the
// overflow menu.

interface TileHeaderState {
  sessionId: string;
  rendered: boolean;
  visible?: boolean;
  focused?: boolean;
  needsYou?: boolean;
  attention?: string;
  status?: string | null;
  tileNumber?: number | null;
  label?: string | null;
  project?: string | null;
  bannerText?: string | null;
  planResponseAction?: boolean;
  directActions?: string[];
  overflowMenuOpen?: boolean;
  overflowMenuItems?: string[];
}

describe('tile header state', () => {
  const client = new McpTestClient();
  const sessionIds: string[] = [];
  let baselineTileCount: number;
  let first: string;
  let second: string;

  const getState = (sessionId: string): Promise<TileHeaderState> =>
    client.callToolJson<TileHeaderState>('layout_get_tile_header_state', { sessionId });

  const waitForState = async (
    sessionId: string,
    predicate: (s: TileHeaderState) => boolean,
    what: string,
  ): Promise<TileHeaderState> => {
    let last: TileHeaderState | null = null;
    await pollUntil(
      async () => {
        last = await getState(sessionId);
        return predicate(last);
      },
      5000,
      `Timeout waiting for tile ${sessionId} to be ${what}; last state: ${JSON.stringify(last)}`,
    );
    return last!;
  };

  beforeAll(async () => {
    await client.connect();
    await resetTestState(client);
    baselineTileCount = await getTileCount(client);

    const s1 = await createLiveClaudeTestSession(client, { label: 'header-state-first' });
    first = s1.sessionId;
    sessionIds.push(first);
    await waitForActive(client, first);

    const s2 = await createLiveClaudeTestSession(client, { label: 'header-state-second' });
    second = s2.sessionId;
    sessionIds.push(second);
    await waitForActive(client, second);
    await waitForTileCount(client, baselineTileCount + 2);
  });

  afterAll(async () => {
    await cleanupSessions(client, sessionIds);
    await client.disconnect();
  });

  it('returns rendered:false for a session without a tile', async () => {
    const state = await getState('00000000-0000-0000-0000-000000000000');
    expect(state).toEqual({ sessionId: '00000000-0000-0000-0000-000000000000', rendered: false });
  });

  it('reports label, project and the direct header actions', async () => {
    const state = await getState(first);
    expect(state.rendered).toBe(true);
    expect(state.visible).toBe(true);
    expect(state.label).toBe('header-state-first');
    expect(state.project).toBe(path.basename(process.cwd()));
    expect(state.directActions).toEqual(['Maximize tile', 'More actions', 'Close tile']);
    expect(state.overflowMenuOpen).toBe(false);
  });

  it('marks exactly the selected tile as focused', async () => {
    await selectSession(client, first);
    await waitForState(first, (s) => s.focused === true, 'focused');
    expect((await getState(second)).focused).toBe(false);

    await selectSession(client, second);
    await waitForState(second, (s) => s.focused === true, 'focused');
    expect((await getState(first)).focused).toBe(false);
  });

  it('numbers tiles in layout order, and Cmd+N focuses the tile showing N', async () => {
    await setViewMode(client, 'tiles');
    await waitForViewMode(client, 'tiles');
    const firstNumber = (await getState(first)).tileNumber!;
    const secondNumber = (await getState(second)).tileNumber!;
    const tree = await client.callToolText('layout_get_tree');
    expect(firstNumber).toBeGreaterThanOrEqual(1);
    expect(secondNumber).toBeGreaterThanOrEqual(1);
    expect(firstNumber < secondNumber).toBe(tree.indexOf(first) < tree.indexOf(second));

    expect((await navigateSession(client, 'focus-session-index', firstNumber - 1)).selectedSessionId).toBe(first);

    // Maximized: numbers stay, and the maximized view moves to a hidden target.
    await client.callTool('layout_maximize', { sessionId: first });
    expect((await navigateSession(client, 'focus-session-index', secondNumber - 1)).selectedSessionId).toBe(second);
    expect(await client.callToolJson<string[]>('layout_get_maximized')).toEqual([`session:${second}`]);
    const shown = await waitForState(second, (s) => s.visible === true && s.focused === true, 'shown maximized');
    expect(shown.tileNumber).toBe(secondNumber);
    await client.callTool('layout_restore_from_maximize');

    // The kanban expanded view renders the same tile, without a Tiles number.
    await setViewMode(client, 'kanban');
    await expandKanbanSession(client, first);
    const expanded = await waitForState(first, (s) => s.rendered && s.visible === true, 'expanded');
    expect(expanded.tileNumber).toBeNull();
    await setViewMode(client, 'tiles');
    await waitForState(first, (s) => s.rendered && s.tileNumber === firstNumber, 'numbered again');
  });

  it('shows the needs-you banner with the attention reason', async () => {
    // PreToolUse(ExitPlanMode) + Stop → status 'waiting', action attention,
    // reason 'Waiting for your response' (plan review).
    await injectHookEvent(client, first, 'PreToolUse', { toolName: 'ExitPlanMode' });
    await injectHookEvent(client, first, 'Stop');

    const state = await waitForState(first, (s) => s.needsYou === true, 'needing the user');
    expect(state.attention).toBe('action');
    expect(state.status).toBe('waiting');
    expect(state.bannerText).toBe('Needs you — Waiting for your response');
    // The plan-mode response action lives in the same (single) banner.
    expect(state.planResponseAction).toBe(true);
    // The other tile is unaffected.
    expect((await getState(second)).needsYou).toBe(false);
  });

  it('clears the banner once the user responds', async () => {
    await injectHookEvent(client, first, 'UserPromptSubmit');
    const state = await waitForState(first, (s) => s.needsYou === false, 'cleared');
    expect(state.bannerText).toBeNull();
    expect(state.planResponseAction).toBe(false);
  });

  it('lists the overflow menu items while the menu is open', async () => {
    const opened = await client.callToolJson<boolean>('window_execute_js', {
      code: `(() => {
        const tile = Array.from(document.querySelectorAll('[data-testid="session-tile"]'))
          .find((el) => el.dataset.sessionId === ${JSON.stringify(second)});
        const trigger = tile && tile.querySelector('[data-testid="tile-overflow-trigger"]');
        if (!trigger) return false;
        trigger.click();
        return true;
      })()`,
    });
    expect(opened).toBe(true);

    const state = await waitForState(second, (s) => s.overflowMenuOpen === true, 'showing its menu');
    expect(state.overflowMenuItems).toEqual(['Add task', 'Enable auto-close', 'Refit terminal', 'Kill session']);

    await client.callToolJson<boolean>('window_execute_js', {
      code: `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); return true; })()`,
    });
    await waitForState(second, (s) => s.overflowMenuOpen === false, 'with its menu closed');
  });
});
