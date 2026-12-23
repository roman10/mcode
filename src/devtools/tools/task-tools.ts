import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpServerContext } from '../types';
import { PERMISSION_MODES } from '../../shared/constants';
import { devtoolsInputRefusal } from '../input-guard';

const TASK_STATUSES = ['pending', 'dispatched', 'completed', 'failed'] as const;

/** Approving plan-menu responses (auto-accept / manual-approve) answer a human decision; revise does not. */
function planApprovalRefusal(ctx: McpServerContext, targetSessionId: string | null | undefined, action?: string): string | null {
  if (!targetSessionId || !action || action === 'revise') return null;
  return devtoolsInputRefusal({
    session: ctx.sessionManager.get(targetSessionId),
    hasPendingPermission: false,
    input: { kind: 'plan-approval' },
  });
}

function errorResult(text: string) {
  return { content: [{ type: 'text' as const, text }], isError: true };
}

export function registerTaskTools(
  server: McpServer,
  ctx: McpServerContext,
): void {
  server.registerTool('task_create', {
    description: 'Create a new task in the task queue. Returns the created task. ' +
      'To park your own session until a time, use session_schedule instead: the session then shows as scheduled ' +
      'and does not ask for attention, and the wait survives the session ending.',
    inputSchema: {
      prompt: z.string().describe('The prompt to dispatch to a Claude session'),
      cwd: z.string().describe('Working directory for the task'),
      targetSessionId: z.string().optional().describe('Target an existing session (null = spawn new session)'),
      priority: z.number().int().optional().describe('Priority (higher = more urgent, default: 0)'),
      scheduledAt: z.string().optional().describe('Earliest dispatch time: ISO 8601 with Z or an explicit offset, e.g. "2026-12-24T09:00:00-08:00" (omit = ASAP)'),
      maxRetries: z.number().int().optional().describe('Max retries on failure (default: 3)'),
      planModeAction: z.object({
        action: z.enum(['auto-accept', 'manual-approve', 'revise'])
          .describe('auto-accept: proceed and auto-accept all edits. manual-approve: proceed but require manual approval. revise: send feedback text to revise the plan.'),
      }).optional().describe(
        'Plan mode response action. For auto-accept/manual-approve, selects the corresponding menu option directly. ' +
        'For revise, navigates to the "Type here" option and types the prompt as feedback. ' +
        'Requires targetSessionId.',
      ),
      permissionMode: z.enum(PERMISSION_MODES).optional().describe(
        'Permission mode to cycle to via Shift+Tab before sending the prompt. ' +
        'Reachable modes depend on session flags: default/acceptEdits/plan always; ' +
        'bypassPermissions if session allows it; auto if enableAutoMode. ' +
        'dontAsk is never reachable. Omit to use the session\'s current mode.',
      ),
    },
    annotations: { readOnlyHint: false },
  }, async ({ prompt, cwd, targetSessionId, priority, scheduledAt, maxRetries, planModeAction, permissionMode }) => {
    const refusal = planApprovalRefusal(ctx, targetSessionId, planModeAction?.action);
    if (refusal) return errorResult(refusal);
    try {
      const task = ctx.taskQueue.create({
        prompt,
        cwd,
        targetSessionId,
        priority,
        scheduledAt,
        maxRetries,
        planModeAction,
        permissionMode,
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(task, null, 2) }],
      };
    } catch (err) {
      return {
        content: [{
          type: 'text',
          text: `Failed to create task: ${err instanceof Error ? err.message : String(err)}`,
        }],
        isError: true,
      };
    }
  });

  server.registerTool('task_list', {
    description: 'List tasks in the queue with optional filters',
    inputSchema: {
      statuses: z.array(z.enum(TASK_STATUSES)).optional().describe('Filter by task statuses'),
      targetSessionId: z.string().optional().describe('Filter by target session ID'),
      limit: z.number().int().positive().optional().describe('Max number of tasks to return'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ statuses, targetSessionId, limit }) => {
    const tasks = ctx.taskQueue.list({ statuses, targetSessionId, limit });
    return {
      content: [{ type: 'text', text: JSON.stringify(tasks, null, 2) }],
    };
  });

  server.registerTool('task_cancel', {
    description: 'Cancel a pending task. Only pending tasks can be cancelled.',
    inputSchema: {
      taskId: z.number().int().describe('The task ID to cancel'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ taskId }) => {
    try {
      ctx.taskQueue.cancel(taskId);
      return {
        content: [{ type: 'text', text: `Task ${taskId} cancelled` }],
      };
    } catch (err) {
      return {
        content: [{
          type: 'text',
          text: `Failed to cancel task: ${err instanceof Error ? err.message : String(err)}`,
        }],
        isError: true,
      };
    }
  });

  server.registerTool('task_update', {
    description: 'Update a pending task. Only pending tasks can be edited.',
    inputSchema: {
      taskId: z.number().int().describe('The task ID to update'),
      prompt: z.string().optional().describe('New prompt text'),
      priority: z.number().int().optional().describe('New priority value'),
      scheduledAt: z.string().nullable().optional().describe('New scheduled time (ISO 8601 with Z or an explicit offset, or null to clear)'),
      planModeAction: z.object({
        action: z.enum(['auto-accept', 'manual-approve', 'revise'])
          .describe('auto-accept: proceed and auto-accept all edits. manual-approve: proceed but require manual approval. revise: send feedback text to revise the plan.'),
      }).nullable().optional().describe('Change the plan mode action (null to clear)'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ taskId, prompt, priority, scheduledAt, planModeAction }) => {
    const target = planModeAction ? ctx.taskQueue.getById(taskId)?.targetSessionId : null;
    const refusal = planApprovalRefusal(ctx, target, planModeAction?.action);
    if (refusal) return errorResult(refusal);
    try {
      const task = ctx.taskQueue.update(taskId, { prompt, priority, scheduledAt, planModeAction });
      return {
        content: [{ type: 'text', text: JSON.stringify(task, null, 2) }],
      };
    } catch (err) {
      return {
        content: [{
          type: 'text',
          text: `Failed to update task: ${err instanceof Error ? err.message : String(err)}`,
        }],
        isError: true,
      };
    }
  });

  server.registerTool('task_wait_for_status', {
    description: 'Wait until a task reaches the specified status. Polls every 250ms.',
    inputSchema: {
      taskId: z.number().int().describe('The task ID'),
      status: z.enum(TASK_STATUSES).describe('Target status to wait for'),
      timeout_ms: z.number().int().positive().optional().describe('Timeout in milliseconds (default: 30000)'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ taskId, status, timeout_ms }) => {
    const timeout = timeout_ms ?? 30000;
    const pollInterval = 250;
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
      const task = ctx.taskQueue.getById(taskId);
      if (!task) {
        return {
          content: [{ type: 'text', text: `Task ${taskId} not found` }],
          isError: true,
        };
      }
      if (task.status === status) {
        return {
          content: [{ type: 'text', text: JSON.stringify(task, null, 2) }],
        };
      }
      await new Promise((r) => setTimeout(r, pollInterval));
    }

    const task = ctx.taskQueue.getById(taskId);
    if (task?.status === status) {
      return {
        content: [{ type: 'text', text: JSON.stringify(task, null, 2) }],
      };
    }
    return {
      content: [{
        type: 'text',
        text: `Timeout after ${timeout}ms waiting for task status "${status}". Current status: ${task?.status ?? 'not found'}`,
      }],
      isError: true,
    };
  });

  server.registerTool('task_reorder', {
    description: 'Reorder a pending task within its session queue. Swaps position with the adjacent task in the given direction.',
    inputSchema: {
      taskId: z.number().int().describe('The task ID to move'),
      direction: z.enum(['up', 'down']).describe('Direction to move (up = earlier in queue, down = later)'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ taskId, direction }) => {
    try {
      const task = ctx.taskQueue.reorder(taskId, direction);
      return {
        content: [{ type: 'text', text: JSON.stringify(task, null, 2) }],
      };
    } catch (err) {
      return {
        content: [{
          type: 'text',
          text: `Failed to reorder task: ${err instanceof Error ? err.message : String(err)}`,
        }],
        isError: true,
      };
    }
  });
}
