import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { McpTestClient } from '../mcp-client';
import {
  createLiveClaudeTestSession,
  cleanupSessions,
  injectHookEvent,
  getKanbanState,
  getViewMode,
  setViewMode,
  listTasks,
  cancelTask,
  pollUntil,
  resetTestState,
  waitForKanbanColumn,
  type SessionInfo,
} from '../helpers';

// Quick reply on a Kanban card: a session that finished its turn offers an
// inline reply box; Enter queues a prompt task for that session.

interface Card {
  sessionId: string;
  quickReply: boolean;
}

describe('kanban quick reply', () => {
  const client = new McpTestClient();
  const sessionIds: string[] = [];
  const taskIds: number[] = [];
  let originalViewMode: string;

  async function card(sessionId: string): Promise<Card | undefined> {
    const board = await getKanbanState(client) as unknown as { columns: Record<string, Card[]> };
    return Object.values(board.columns).flat().find((c) => c.sessionId === sessionId);
  }

  async function waitForQuickReply(sessionId: string, offered: boolean): Promise<void> {
    await pollUntil(
      async () => (await card(sessionId))?.quickReply === offered,
      5000,
      `Card for ${sessionId} did not report quickReply=${offered}`,
    );
  }

  async function newSession(): Promise<SessionInfo> {
    const session = await createLiveClaudeTestSession(client);
    sessionIds.push(session.sessionId);
    return session;
  }

  beforeAll(async () => {
    await client.connect();
    await resetTestState(client);
    originalViewMode = await getViewMode(client);
    await setViewMode(client, 'kanban');
  });

  afterAll(async () => {
    for (const id of taskIds) await cancelTask(client, id).catch(() => undefined);
    await setViewMode(client, originalViewMode as 'tiles' | 'kanban');
    await cleanupSessions(client, sessionIds);
    await client.disconnect();
  });

  it('offers the box once the session finished its turn (Stop)', async () => {
    const session = await newSession();
    await waitForKanbanColumn(client, session.sessionId, 'working');
    expect((await card(session.sessionId))?.quickReply).toBe(false);

    await injectHookEvent(client, session.sessionId, 'Stop');
    await waitForKanbanColumn(client, session.sessionId, 'needs-attention');
    await waitForQuickReply(session.sessionId, true);

    const present = await client.callToolJson<boolean>('window_execute_js', {
      code: `!!document.querySelector('[data-kanban-session="${session.sessionId}"] [data-testid="kanban-quick-reply"]')`,
    });
    expect(present).toBe(true);
  });

  it('does not offer the box while a permission request is pending', async () => {
    const session = await newSession();
    await injectHookEvent(client, session.sessionId, 'PermissionRequest', { toolName: 'Bash' });
    await waitForKanbanColumn(client, session.sessionId, 'needs-attention');
    await waitForQuickReply(session.sessionId, false);
  });

  it('does not offer the box at a plan menu', async () => {
    const session = await newSession();
    await injectHookEvent(client, session.sessionId, 'PreToolUse', { toolName: 'ExitPlanMode' });
    await injectHookEvent(client, session.sessionId, 'Stop');
    await waitForKanbanColumn(client, session.sessionId, 'needs-attention');
    await waitForQuickReply(session.sessionId, false);
  });

  it('typing a reply and pressing Enter queues a prompt task for that session', async () => {
    const session = await newSession();
    await injectHookEvent(client, session.sessionId, 'Stop');
    await waitForQuickReply(session.sessionId, true);
    const reply = `quick reply ${Date.now()}`;

    // Type like a user: set the value natively (so React's onChange fires), then press Enter.
    const sent = await client.callToolJson<boolean>('window_execute_js', {
      code: `(() => {
        const box = document.querySelector('[data-kanban-session="${session.sessionId}"] [data-testid="kanban-quick-reply-input"]');
        if (!box) return false;
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
        setter.call(box, ${JSON.stringify(reply)});
        box.dispatchEvent(new Event('input', { bubbles: true }));
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        return true;
      })()`,
    });
    expect(sent).toBe(true);

    await pollUntil(
      async () => (await listTasks(client, { targetSessionId: session.sessionId })).some((t) => t.prompt === reply),
      5000,
      'No task was queued for the reply',
    );
    const task = (await listTasks(client, { targetSessionId: session.sessionId })).find((t) => t.prompt === reply)!;
    taskIds.push(task.id);
    expect(task.targetSessionId).toBe(session.sessionId);
    expect(task.planModeAction).toBeNull();
  });
});
