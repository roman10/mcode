import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpServerContext } from '../types';
import type { PendingPermission, SessionInfo } from '../../shared/types';

/**
 * Devtools access to the Claude permission prompts mcode holds open.
 *
 * The devtools server also runs in production builds (when enabled), and an
 * agent driving it must not be able to approve a real session's prompt —
 * including its own. So:
 *   - permission_list_pending (all modes, read-only) never returns a real
 *     session's tool input (it can carry secrets) — only the redacted summary;
 *   - permission_respond is registered in dev mode only, and even there
 *     refuses every session that was not created with isTest=true.
 */

export type DevtoolsPendingPermission = Omit<PendingPermission, 'toolInput'> & {
  isTestSession: boolean;
  /** Present for test sessions only. */
  toolInput?: Record<string, unknown> | null;
};

export function devtoolsPendingPermissions(
  pending: PendingPermission[],
  getSession: (sessionId: string) => SessionInfo | null,
  sessionId?: string,
): DevtoolsPendingPermission[] {
  return pending
    .filter((p) => !sessionId || p.sessionId === sessionId)
    .map(({ toolInput, ...rest }) => {
      const isTestSession = getSession(rest.sessionId)?.isTest === true;
      return isTestSession ? { ...rest, isTestSession, toolInput } : { ...rest, isTestSession };
    });
}

/** Why permission_respond must refuse this session; null when it may answer. */
export function permissionRespondRefusal(session: SessionInfo | null, sessionId: string): string | null {
  if (!session) return `Session ${sessionId} not found`;
  if (!session.isTest) {
    return `Refused: session ${sessionId} is not a test session. permission_respond only answers ` +
      'prompts of sessions created with isTest=true; real prompts are answered by the user in mcode or the terminal.';
  }
  return null;
}

function json(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] };
}

export function registerPermissionTools(server: McpServer, ctx: McpServerContext): void {
  server.registerTool('permission_list_pending', {
    description:
      'List Claude permission prompts mcode is holding open for an Allow / Deny from the UI (tile banner, Kanban ' +
      'card): requestId, sessionId, toolName, a one-line redacted summary, toolUseId (from the matching PreToolUse), ' +
      'tooLarge, inputBytes, cwd, createdAt. The full tool input is included only for test sessions (isTest).',
    inputSchema: {
      sessionId: z.string().optional().describe('Only this session'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ sessionId }) => json(
    devtoolsPendingPermissions(ctx.permissions.list(), (id) => ctx.sessionManager.get(id), sessionId),
  ));

  if (ctx.mode !== 'dev') return;

  server.registerTool('permission_respond', {
    description:
      'TEST SESSIONS ONLY (dev builds). Answer a held permission request exactly like the Allow / Deny buttons: ' +
      'the decision is sent as the response to Claude\'s pending PermissionRequest hook. Returns ' +
      '{ result: "answered" | "not-pending" }. Refuses any session not created with isTest=true.',
    inputSchema: {
      sessionId: z.string().describe('The mcode session ID (must be a test session)'),
      requestId: z.string().describe('requestId from permission_list_pending'),
      decision: z.enum(['allow', 'deny']).describe('allow or deny'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ sessionId, requestId, decision }) => {
    const refusal = permissionRespondRefusal(ctx.sessionManager.get(sessionId), sessionId);
    if (refusal) {
      return { content: [{ type: 'text' as const, text: refusal }], isError: true };
    }
    return json({ result: ctx.permissions.respond(sessionId, requestId, decision) });
  });
}
