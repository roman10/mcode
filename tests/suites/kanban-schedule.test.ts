import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { McpTestClient } from '../mcp-client';
import {
  cleanupSessions,
  createIdleLiveAgentSession,
  createLiveClaudeTestSession,
  createTestSession,
  getKanbanState,
  getViewMode,
  injectHookEvent,
  killAndWaitEnded,
  listTasks,
  pollUntil,
  resetTestState,
  setViewMode,
  waitForAttention,
  waitForKanbanColumn,
  type SessionInfo,
} from '../helpers';

// Session schedules: a session parked until a time shows in the board's
// Scheduled column, then gets its prompt or asks for attention.

interface Schedule {
  at: string;
  prompt: string | null;
  note: string | null;
  setBy: 'user' | 'agent';
}
type Scheduled = { sessionId: string; schedule: Schedule | null };

describe('kanban schedule', () => {
  const client = new McpTestClient();
  const sessionIds: string[] = [];
  let originalViewMode: string;

  const inMs = (ms: number) => new Date(Date.now() + ms).toISOString();
  const schedule = (sessionId: string, args: Record<string, unknown>) =>
    client.callToolJson<Scheduled>('session_schedule', { sessionId, ...args });
  const status = (sessionId: string) =>
    client.callToolJson<SessionInfo & Scheduled>('session_get_status', { sessionId });

  async function idleSession(): Promise<SessionInfo> {
    const session = await createIdleLiveAgentSession(client, createLiveClaudeTestSession, 'Claude');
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
    await setViewMode(client, originalViewMode as 'tiles' | 'kanban');
    await cleanupSessions(client, sessionIds);
    await client.disconnect();
  });

  it('moves a finished session from Needs Attention to Scheduled', async () => {
    const { sessionId } = await idleSession();
    await waitForKanbanColumn(client, sessionId, 'needs-attention');

    const result = await schedule(sessionId, { at: '2099-01-01T09:00:00-08:00', prompt: 'go', note: 'canary' });
    const expected = { at: '2099-01-01T17:00:00.000Z', prompt: 'go', note: 'canary', setBy: 'agent' };
    expect(result).toEqual({ sessionId, schedule: expected });

    await waitForKanbanColumn(client, sessionId, 'scheduled');
    const card = (await getKanbanState(client)).columns['scheduled'].find((c) => c.sessionId === sessionId);
    expect(card?.schedule).toMatchObject(expected);
    const listed = (await client.callToolJson<Scheduled[]>('session_list')).find((s) => s.sessionId === sessionId);
    expect(listed?.schedule).toEqual(expected);
  });

  it('an agent that parks itself mid-turn stays in Working, then moves to Scheduled without attention', async () => {
    const { sessionId } = await createLiveClaudeTestSession(client);
    sessionIds.push(sessionId);
    await schedule(sessionId, { inMinutes: 600 });
    await waitForKanbanColumn(client, sessionId, 'working');

    const stopped = await injectHookEvent(client, sessionId, 'Stop');
    expect(stopped.attentionLevel).toBe('none');
    await waitForKanbanColumn(client, sessionId, 'scheduled');

    await injectHookEvent(client, sessionId, 'PermissionRequest', { toolName: 'Bash' });
    await waitForKanbanColumn(client, sessionId, 'needs-attention');
    await expect(schedule(sessionId, { inMinutes: 5 })).rejects.toThrow(/answer/i);
  });

  it('fires a reminder into Needs Attention', async () => {
    const { sessionId } = await idleSession();
    await schedule(sessionId, { at: inMs(4000), note: 'send the email' });
    await waitForKanbanColumn(client, sessionId, 'scheduled', 3000);

    const fired = await waitForAttention(client, sessionId, 'action');
    expect(fired.attentionReason).toBe('Scheduled time reached: send the email');
    expect((await status(sessionId)).schedule).toBeNull();
    await waitForKanbanColumn(client, sessionId, 'needs-attention');
  });

  it('delivers the prompt as a task when due', async () => {
    const { sessionId } = await idleSession();
    await schedule(sessionId, { at: inMs(3000), prompt: 'compare the canary' });

    await pollUntil(
      async () => (await listTasks(client, { targetSessionId: sessionId })).some((t) => t.status !== 'pending'),
      15000,
      'The scheduled prompt was not dispatched',
    );
    const tasks = await listTasks(client, { targetSessionId: sessionId });
    expect(tasks).toHaveLength(1);
    expect(tasks[0].prompt).toMatch(/^\[Scheduled by mcode for .*\]\n\ncompare the canary$/);
    expect(tasks[0].dispatchedAt).not.toBeNull();
    expect((await status(sessionId)).schedule).toBeNull();
  });

  it('cancels on request and on kill', async () => {
    const { sessionId } = await idleSession();
    await schedule(sessionId, { inMinutes: 600 });
    await waitForKanbanColumn(client, sessionId, 'scheduled');
    expect(await client.callToolJson('session_unschedule', { sessionId })).toEqual({ sessionId, schedule: null });
    await waitForKanbanColumn(client, sessionId, 'ready');

    await schedule(sessionId, { inMinutes: 600 });
    // Without a conversation ID, an ended Claude session is deleted half a second later.
    await injectHookEvent(client, sessionId, 'SessionStart', { claudeSessionId: randomUUID() });
    await killAndWaitEnded(client, sessionId);
    expect((await status(sessionId)).schedule).toBeNull();
  });

  it('keeps an ended session through a bulk delete, and fires its reminder', async () => {
    const session = await createTestSession(client);
    sessionIds.push(session.sessionId);
    await killAndWaitEnded(client, session.sessionId);
    await schedule(session.sessionId, { at: inMs(4000) });

    await client.callTool('session_delete_batch', { sessionIds: [session.sessionId] });
    expect((await status(session.sessionId)).status).toBe('ended');
    await waitForAttention(client, session.sessionId, 'action');
  });

  it('refuses unclear or past times, and prompts for plain terminals', async () => {
    const { sessionId } = await createTestSession(client);
    sessionIds.push(sessionId);
    await expect(schedule(sessionId, { at: '2099-01-01T09:00:00' })).rejects.toThrow(/offset/i);
    await expect(schedule(sessionId, { at: '2020-01-01T09:00:00Z' })).rejects.toThrow(/future/i);
    await expect(schedule(sessionId, {})).rejects.toThrow(/exactly one/i);
    await expect(schedule(sessionId, { inMinutes: 5, prompt: 'go' })).rejects.toThrow(/reminder/i);
    expect((await status(sessionId)).schedule).toBeNull();
  });
});
