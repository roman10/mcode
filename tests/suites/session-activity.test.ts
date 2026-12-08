import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { McpTestClient } from '../mcp-client';
import {
  createLiveClaudeTestSession,
  waitForActive,
  cleanupSessions,
  resetTestState,
  injectHookEvent,
  getKanbanState,
  pollUntil,
  type SessionInfo,
} from '../helpers';

// The activity line ("Run pnpm test", "Edit src/a.ts"): hook events with a
// toolInput are summarised in main, persisted, and shown on the Kanban card,
// sidebar row and tile header. Verified through session state, the sidebar
// list, kanban_get_columns and the rendered tile header.

interface TileActivityState {
  rendered: boolean;
  activity?: string | null;
  activityState?: string | null;
}

describe('session activity line', () => {
  const client = new McpTestClient();
  const sessionIds: string[] = [];
  let sessionId: string;
  const cwd = process.cwd();

  const tileState = (): Promise<TileActivityState> =>
    client.callToolJson<TileActivityState>('layout_get_tile_header_state', { sessionId });

  const waitForTileActivity = async (text: string): Promise<TileActivityState> => {
    let last: TileActivityState | null = null;
    await pollUntil(
      async () => {
        last = await tileState();
        return last.activity === text;
      },
      5000,
      `Timeout waiting for tile activity "${text}"; last: ${JSON.stringify(last)}`,
    );
    return last!;
  };

  beforeAll(async () => {
    await client.connect();
    await resetTestState(client);
    const session = await createLiveClaudeTestSession(client, { label: 'activity-line' });
    sessionId = session.sessionId;
    sessionIds.push(sessionId);
    await waitForActive(client, sessionId);
  });

  afterAll(async () => {
    await cleanupSessions(client, sessionIds);
    await client.disconnect();
  });

  it('summarises a running Bash command and shows it everywhere', async () => {
    const after = await injectHookEvent(client, sessionId, 'PreToolUse', {
      toolName: 'Bash',
      toolInput: { command: `cd ${cwd} && pnpm test partner\necho second line`, description: 'tests' },
      payload: { cwd },
    });
    expect(after.lastTool).toBe('Bash');
    expect(after.lastActivity).toEqual({ verb: 'Run', target: 'pnpm test partner', state: 'running' });

    const status = await client.callToolJson<SessionInfo>('session_get_status', { sessionId });
    expect(status.lastActivity).toEqual(after.lastActivity);

    const sidebar = await client.callToolJson<SessionInfo[]>('sidebar_get_sessions');
    expect(sidebar.find((s) => s.sessionId === sessionId)?.lastActivity?.target).toBe('pnpm test partner');

    await pollUntil(
      async () => {
        const kanban = await getKanbanState(client);
        const entry = Object.values(kanban.columns).flat().find((s) => s.sessionId === sessionId);
        return entry?.activity?.target === 'pnpm test partner';
      },
      5000,
      'Timeout waiting for kanban_get_columns to report the activity',
    );

    const tile = await waitForTileActivity('Run pnpm test partner');
    expect(tile.activityState).toBe('running');
  });

  it('relativises edited paths to the session cwd', async () => {
    const after = await injectHookEvent(client, sessionId, 'PreToolUse', {
      toolName: 'Edit',
      toolInput: { file_path: path.join(cwd, 'src/partner/sync.ts'), old_string: 'a', new_string: 'b' },
      payload: { cwd },
    });
    expect(after.lastActivity).toEqual({ verb: 'Edit', target: 'src/partner/sync.ts', state: 'running' });
  });

  it('shows MCP tools as "server · tool"', async () => {
    const after = await injectHookEvent(client, sessionId, 'PreToolUse', {
      toolName: 'mcp__plugin_playwright_playwright__browser_wait_for',
      toolInput: { time: 1 },
    });
    expect(after.lastActivity).toEqual({ verb: '', target: 'playwright · browser_wait_for', state: 'running' });
  });

  it('marks a failed tool and shows the failure in the tile header', async () => {
    await injectHookEvent(client, sessionId, 'PreToolUse', {
      toolName: 'Bash',
      toolInput: { command: 'pnpm build' },
    });
    const after = await injectHookEvent(client, sessionId, 'PostToolUseFailure', {
      toolName: 'Bash',
      toolInput: { command: 'pnpm build' },
      payload: { error: 'exit code 1' },
    });
    expect(after.lastActivity).toEqual({ verb: 'Run', target: 'pnpm build', state: 'failed' });
    const tile = await waitForTileActivity('Run pnpm build · failed');
    expect(tile.activityState).toBe('failed');
  });

  it('stops claiming the tool is running once the turn ends', async () => {
    await injectHookEvent(client, sessionId, 'PreToolUse', {
      toolName: 'Read',
      toolInput: { file_path: path.join(cwd, 'README.md') },
      payload: { cwd },
    });
    const after = await injectHookEvent(client, sessionId, 'Stop');
    expect(after.lastActivity).toEqual({ verb: 'Read', target: 'README.md', state: 'done' });
    await waitForTileActivity('Read README.md · done');
  });

  it('redacts secrets and never stores the raw input', async () => {
    const after = await injectHookEvent(client, sessionId, 'PreToolUse', {
      toolName: 'Bash',
      toolInput: { command: 'GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123 gh pr list' },
    });
    expect(after.lastActivity?.target).toBe('GITHUB_TOKEN=*** gh pr list');
    expect(JSON.stringify(after)).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123');
  });

  it('clears on the next user prompt', async () => {
    const after = await injectHookEvent(client, sessionId, 'UserPromptSubmit');
    expect(after.lastActivity).toBeNull();
    expect(after.lastTool).toBeNull();
    await pollUntil(
      async () => (await tileState()).activity === null,
      5000,
      'Timeout waiting for the tile activity line to clear',
    );
  });
});
