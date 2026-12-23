import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpServerContext } from '../types';
import type { SessionInfo } from '../../shared/types';

function scheduleResult(action: () => SessionInfo) {
  try {
    const { sessionId, schedule } = action();
    return { content: [{ type: 'text' as const, text: JSON.stringify({ sessionId, schedule }, null, 2) }] };
  } catch (err) {
    return { content: [{ type: 'text' as const, text: err instanceof Error ? err.message : String(err) }], isError: true };
  }
}

function resolveTime(at: string | undefined, inMinutes: number | undefined): string {
  if ((at === undefined) === (inMinutes === undefined)) {
    throw new Error('Give exactly one of at and inMinutes');
  }
  if (at !== undefined) return at;
  const time = new Date(Date.now() + inMinutes! * 60_000);
  if (isNaN(time.getTime())) throw new Error('inMinutes is too large');
  return time.toISOString();
}

export function registerScheduleTools(server: McpServer, ctx: McpServerContext): void {
  server.registerTool('session_schedule', {
    description:
      'Park a session until a time. To park yourself (for example "check the canary again tomorrow"), pass your own ' +
      'session ID, which is in the $MCODE_SESSION_ID environment variable, then END YOUR TURN. This call does not ' +
      'block: it returns at once, and nothing happens until you stop. When the time comes mcode sends `prompt` to the ' +
      'session as a new message, resuming the session first if it has ended; if the session is busy, the prompt waits ' +
      'for its next idle moment. Omit `prompt` to remind the human instead: the session moves to Needs Attention and ' +
      'the agent is not woken. While parked, the session does not ask for attention when its turn ends. The schedule ' +
      'survives app restarts; if the Mac was asleep or mcode was closed, it fires late and the prompt says so. ' +
      'A session has at most one schedule, so calling this again replaces it; session_unschedule or killing the ' +
      'session cancels it. Refused while the session is waiting for an answer to a prompt. ' +
      'Use this rather than sleeping, polling or the session_wait_for_* tools for anything longer than a few minutes: ' +
      'those block your turn until another session changes or they time out. ' +
      'Returns { sessionId, schedule }, with schedule.at in UTC.',
    inputSchema: {
      sessionId: z.string().describe('The session to park. Your own is the value of $MCODE_SESSION_ID.'),
      at: z.string().optional().describe('When, as ISO 8601 with Z or an explicit offset, e.g. "2026-12-24T09:00:00-08:00". Must be in the future; a time without an offset is refused. Give either this or inMinutes.'),
      inMinutes: z.number().positive().optional().describe('When, as minutes from now. Give either this or at.'),
      prompt: z.string().optional().describe('Message to send to the session at that time. Write it so it makes sense on its own later. Omit for a reminder to the human. Needs an agent session with live hooks.'),
      note: z.string().optional().describe('Short reason for the wait, shown to the human on the session\'s card and in the reminder.'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ sessionId, at, inMinutes, prompt, note }) => scheduleResult(
    () => ctx.sessionScheduler.set(sessionId, { at: resolveTime(at, inMinutes), prompt, note }, 'agent'),
  ));

  server.registerTool('session_unschedule', {
    description: 'Cancel a session\'s schedule (see session_schedule). Does nothing if it has none. Returns { sessionId, schedule: null }.',
    inputSchema: {
      sessionId: z.string().describe('The parked session. Your own is the value of $MCODE_SESSION_ID.'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ sessionId }) => scheduleResult(() => ctx.sessionScheduler.cancel(sessionId)));
}
