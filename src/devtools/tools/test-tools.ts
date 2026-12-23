import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpServerContext } from '../types';
import { queryRenderer } from '../ipc';
import { KNOWN_HOOK_EVENTS } from '../../shared/constants';
import type { HookEvent } from '../../shared/types';

export function registerTestTools(
  server: McpServer,
  ctx: McpServerContext,
): void {
  server.registerTool('app_reset_test_state', {
    description:
      'Reset app to clean state for test isolation. Kills active test sessions, deletes all ended test sessions, removes test tiles/tabs, resets view mode to tiles, clears sidebar selection, clears test attention/events, cancels test-related pending tasks. Only affects sessions and data created with isTest=true.',
    annotations: { readOnlyHint: false },
  }, async () => {
    const summary: string[] = [];

    // Collect ALL test session IDs upfront (before kill/delete removes them from DB)
    const allTestIds = ctx.sessionManager.list()
      .filter((s) => s.isTest)
      .map((s) => s.sessionId);

    // 1. Kill all active/starting test sessions (leave real sessions untouched)
    const testIds = ctx.sessionManager.getActiveTestSessionIds();
    for (const id of testIds) {
      try {
        await ctx.sessionManager.kill(id);
      } catch {
        // Best-effort — session may have already exited
      }
    }
    if (testIds.length > 0) {
      // Give processes time to exit so deleteAllEndedTest picks them up
      await new Promise((r) => setTimeout(r, 500));
      summary.push(`Killed ${testIds.length} test session(s)`);
    }

    // Ended sessions with a schedule are kept by bulk deletes
    for (const session of ctx.sessionManager.list()) {
      if (session.isTest && session.schedule) ctx.sessionScheduler.cancel(session.sessionId);
    }

    // 2. Delete all ended test sessions from DB
    const deleted = ctx.sessionManager.deleteAllEndedTest();
    if (deleted.length > 0) {
      summary.push(`Deleted ${deleted.length} ended test session(s)`);
    }

    // 3. Remove tiles and terminal tabs only for test sessions
    let tilesRemoved = 0;
    for (const id of allTestIds) {
      try {
        await queryRenderer<void>(ctx.mainWindow, 'layout-remove-tile', { sessionId: id });
        tilesRemoved++;
      } catch {
        // Best-effort — tile may not exist for this session
      }
      try {
        await queryRenderer<void>(ctx.mainWindow, 'terminal-panel-remove-tab', { sessionId: id });
      } catch {
        // Best-effort — tab may not exist for this session
      }
    }
    if (tilesRemoved > 0) {
      summary.push(`Removed ${tilesRemoved} test tile(s)`);
    }

    // 4. Reset view mode to tiles
    try {
      await queryRenderer<void>(ctx.mainWindow, 'layout-set-view-mode', { mode: 'tiles' });
      summary.push('Reset view mode to tiles');
    } catch {
      // Best-effort
    }

    // 5. Clear sidebar selection
    try {
      await queryRenderer<void>(ctx.mainWindow, 'session-select', { sessionId: null });
      summary.push('Cleared sidebar selection');
    } catch {
      // Best-effort
    }

    // 6. Clear attention only for test sessions
    ctx.sessionManager.clearTestAttention();
    summary.push('Cleared test attention');

    // 7. Clear hook events only for test sessions
    ctx.sessionManager.clearTestEvents();
    summary.push('Cleared test hook events');

    // 8. Cancel pending tasks targeting test sessions
    const cancelledCount = ctx.taskQueue.cancelPendingForTestSessions();
    if (cancelledCount > 0) {
      summary.push(`Cancelled ${cancelledCount} pending task(s)`);
    }

    // 9. Force a renderer session-store sync from main so kanban/sidebar
    // queries do not see stale sessions if IPC delete/update events raced.
    try {
      await queryRenderer<void>(ctx.mainWindow, 'session-set-sessions', {
        sessions: ctx.sessionManager.list(),
      });
      summary.push('Synced renderer session store');
    } catch {
      // Best-effort
    }

    return {
      content: [{
        type: 'text',
        text: summary.length > 0 ? summary.join('; ') : 'Nothing to reset',
      }],
    };
  });

  server.registerTool('app_detach_all', {
    description:
      'Mark all running sessions as detached, simulating app window close. Preserves pre-detach status for later restoration.',
    annotations: { readOnlyHint: false },
  }, async () => {
    ctx.sessionManager.detachAllActive();
    const sessions = ctx.sessionManager.list();
    const detached = sessions.filter((s) => s.status === 'detached');
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({ detachedCount: detached.length, sessions: detached }, null, 2),
      }],
    };
  });

  server.registerTool('app_reconcile_detached', {
    description:
      'Reconcile detached sessions against a list of alive session IDs, simulating app window reopen. Restores pre-detach status for alive sessions, marks the rest as ended.',
    inputSchema: {
      aliveSessionIds: z.array(z.string()).describe('Session IDs that are still alive (running in PTY broker)'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ aliveSessionIds }) => {
    ctx.sessionManager.reconcileDetachedSessions(aliveSessionIds);
    const sessions = ctx.sessionManager.list();
    return {
      content: [{
        type: 'text',
        text: JSON.stringify(sessions, null, 2),
      }],
    };
  });

  server.registerTool('hook_inject_event', {
    description:
      'Inject a synthetic hook event into the same processing path as the HTTP hook server. For testing and agent-driven verification. ' +
      'An injected PermissionRequest updates status/attention like a real one but is never held for Allow / Deny ' +
      '(there is no HTTP request to answer); POST a real PermissionRequest to the hook server for that.',
    inputSchema: {
      sessionId: z.string().describe('The mcode session ID'),
      hookEventName: z
        .enum(KNOWN_HOOK_EVENTS)
        .describe('The hook event name'),
      toolName: z.string().optional().describe('Tool name (for tool-related events)'),
      toolInput: z
        .record(z.string(), z.unknown())
        .optional()
        .describe('Tool input (for tool-related events)'),
      claudeSessionId: z
        .string()
        .optional()
        .describe('Claude session ID to associate'),
      payload: z
        .record(z.string(), z.unknown())
        .optional()
        .describe('Custom payload fields to merge into the event payload'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ sessionId, hookEventName, toolName, toolInput, claudeSessionId, payload }) => {
    const session = ctx.sessionManager.get(sessionId);
    if (!session) {
      return {
        content: [{ type: 'text', text: `Session ${sessionId} not found` }],
        isError: true,
      };
    }

    const event: HookEvent = {
      sessionId,
      claudeSessionId: claudeSessionId ?? null,
      hookEventName,
      toolName: toolName ?? null,
      toolInput: toolInput ?? null,
      createdAt: new Date().toISOString(),
      payload: {
        hook_event_name: hookEventName,
        tool_name: toolName,
        tool_input: toolInput,
        session_id: claudeSessionId,
        ...payload,
      },
    };

    ctx.sessionManager.handleHookEvent(sessionId, event);

    const updated = ctx.sessionManager.get(sessionId);
    return {
      content: [{ type: 'text', text: JSON.stringify(updated, null, 2) }],
    };
  });

  server.registerTool('window_execute_js', {
    description: 'Execute JavaScript in the renderer and return the result as JSON',
    inputSchema: {
      code: z.string().describe('JavaScript expression to evaluate (must return a value)'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ code }) => {
    const win = ctx.mainWindow;
    if (win.isDestroyed()) {
      return {
        content: [{ type: 'text', text: 'Window is destroyed' }],
        isError: true,
      };
    }

    try {
      const result = await win.webContents.executeJavaScript(code);
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to execute JS: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('app_simulate_wake', {
    description:
      'Send the app:wake IPC event to the renderer, simulating the powerMonitor unlock-screen / resume signal that fires on macOS screen unlock or system wake. Used by tests to exercise the xterm WebGL atlas recovery path without an actual lock.',
    annotations: { readOnlyHint: false },
  }, async () => {
    const wc = ctx.mainWindow.webContents;
    if (wc.isDestroyed()) {
      return {
        content: [{ type: 'text', text: 'Window destroyed' }],
        isError: true,
      };
    }
    wc.send('app:wake');
    return { content: [{ type: 'text', text: 'ok' }] };
  });
}
