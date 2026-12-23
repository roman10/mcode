import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpServerContext } from '../types';
import { queryRenderer } from '../ipc';
import type { SessionAttentionLevel, SessionInfo, SessionSchedule, SessionStatus, ToolActivity } from '../../shared/types';

const attentionOrder: Record<SessionAttentionLevel, number> = {
  action: 0,
  info: 1,
  none: 2,
};

const statusOrder: Record<SessionStatus, number> = {
  waiting: 0,
  active: 1,
  starting: 2,
  idle: 3,
  detached: 4,
  ended: 5,
};

export function registerLayoutTools(
  server: McpServer,
  ctx: McpServerContext,
): void {
  server.registerTool('layout_get_tree', {
    description: 'Get the current mosaic layout tree as JSON',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const tree = await queryRenderer<unknown>(
        ctx.mainWindow,
        'layout-tree',
        {},
      );
      return {
        content: [{ type: 'text', text: JSON.stringify(tree, null, 2) }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to get layout tree: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_add_tile', {
    description: 'Add a tile for a session to the mosaic layout',
    inputSchema: {
      sessionId: z.string().describe('The session ID to add a tile for'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ sessionId }) => {
    const session = ctx.sessionManager.get(sessionId);
    if (!session) {
      return {
        content: [{ type: 'text', text: `Session ${sessionId} not found` }],
        isError: true,
      };
    }
    try {
      await queryRenderer<void>(ctx.mainWindow, 'layout-add-tile', {
        sessionId,
      });
      return {
        content: [
          { type: 'text', text: `Added tile for session ${sessionId}` },
        ],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to add tile: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_remove_tile', {
    description: 'Remove a tile from the mosaic layout (session keeps running)',
    inputSchema: {
      sessionId: z.string().describe('The session ID whose tile to remove'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ sessionId }) => {
    try {
      await queryRenderer<void>(ctx.mainWindow, 'layout-remove-tile', {
        sessionId,
      });
      return {
        content: [
          {
            type: 'text',
            text: `Removed tile for session ${sessionId}`,
          },
        ],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to remove tile: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_remove_any_tile', {
    description: 'Remove any tile from the mosaic layout by its leaf tile id (session, file, diff, or commit-diff). Also clears it from the maximize overlay if expanded.',
    inputSchema: {
      tileId: z.string().describe('The leaf tile id to remove'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ tileId }) => {
    try {
      await queryRenderer<void>(ctx.mainWindow, 'layout-remove-any-tile', { tileId });
      return {
        content: [{ type: 'text', text: `Removed tile ${tileId}` }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to remove tile: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_remove_all_tiles', {
    description: 'Remove all tiles from the mosaic layout (sessions keep running)',
    annotations: { readOnlyHint: false },
  }, async () => {
    try {
      await queryRenderer<void>(ctx.mainWindow, 'layout-remove-all-tiles', {});
      return {
        content: [{ type: 'text', text: 'Removed all tiles' }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to remove all tiles: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_maximize', {
    description: 'Maximize a tile to occupy the full mosaic area (other tiles preserved in restore-tree)',
    inputSchema: {
      sessionId: z.string().describe('The session ID whose tile to maximize'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ sessionId }) => {
    const session = ctx.sessionManager.get(sessionId);
    if (!session) {
      return {
        content: [{ type: 'text', text: `Session ${sessionId} not found` }],
        isError: true,
      };
    }
    try {
      await queryRenderer<void>(ctx.mainWindow, 'layout-maximize', { sessionId });
      return {
        content: [{ type: 'text', text: `Maximized tile for session ${sessionId}` }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to maximize tile: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_restore_from_maximize', {
    description: 'Restore the mosaic layout from a maximized tile back to its prior split layout',
    annotations: { readOnlyHint: false },
  }, async () => {
    try {
      await queryRenderer<void>(ctx.mainWindow, 'layout-restore-from-maximize', {});
      return {
        content: [{ type: 'text', text: 'Restored from maximize' }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to restore from maximize: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_maximize_tile', {
    description: 'Maximize any tile (session, file, diff, or commit-diff) to occupy the full mosaic area, by its leaf tile id (e.g. "file:/abs/path", "diff:/abs/path", "session:<id>"). Use layout_get_tree to discover tile ids.',
    inputSchema: {
      tileId: z.string().describe('The leaf tile id to maximize'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ tileId }) => {
    try {
      await queryRenderer<void>(ctx.mainWindow, 'layout-maximize-tile', { tileId });
      return {
        content: [{ type: 'text', text: `Maximized tile ${tileId}` }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to maximize tile: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_get_maximized', {
    description: 'Get the leaf tile ids currently in the maximize overlay (empty when nothing is maximized)',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const leaves = await queryRenderer<string[]>(ctx.mainWindow, 'layout-get-maximized', {});
      return {
        content: [{ type: 'text', text: JSON.stringify(leaves) }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to get maximized tiles: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_get_tile_header_state', {
    description:
      'Read what a session tile shows, from the rendered DOM: whether it is focused (accent ring), whether it ' +
      'needs the user (attention-tinted header/border + "Needs you — <reason>" banner) and the banner text, ' +
      'tileNumber (the Cmd+1-9 badge, 1-based; null without a badge, as in kanban mode), ' +
      'label, project, activity line (text as in its title, e.g. "Run pnpm test · done", and its state), ' +
      'auto-close chip, direct header buttons, the overflow ("More actions") ' +
      'menu state/items, and the banner\'s Allow / Deny for a held Claude permission request ' +
      '(permission: { requestId, pendingCount, allowOffered, armed, sending } or null; permissionNotice). ' +
      'Returns {rendered:false} when the session has no mounted tile.',
    inputSchema: {
      sessionId: z.string().describe('The session ID whose tile to inspect'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ sessionId }) => {
    try {
      const state = await queryRenderer<unknown>(ctx.mainWindow, 'layout-tile-header-state', { sessionId });
      return {
        content: [{ type: 'text', text: JSON.stringify(state, null, 2) }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to get tile header state: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_get_tile_count', {
    description: 'Get the number of visible tiles in the mosaic layout',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const count = await queryRenderer<number>(
        ctx.mainWindow,
        'layout-tile-count',
        {},
      );
      return {
        content: [{ type: 'text', text: String(count) }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to get tile count: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_get_sidebar_width', {
    description: 'Get the current sidebar width in pixels',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const width = await queryRenderer<number>(
        ctx.mainWindow,
        'layout-sidebar-width',
        {},
      );
      return {
        content: [{ type: 'text', text: String(width) }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to get sidebar width: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_set_sidebar_width', {
    description: 'Set the sidebar width in pixels',
    inputSchema: {
      width: z
        .number()
        .int()
        .min(200)
        .max(500)
        .describe('Sidebar width in pixels (200-500)'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ width }) => {
    try {
      await queryRenderer<void>(ctx.mainWindow, 'layout-set-sidebar-width', {
        width,
      });
      return {
        content: [{ type: 'text', text: String(width) }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to set sidebar width: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  // --- Terminal Panel ---

  server.registerTool('terminal_panel_set_height', {
    description: 'Set the terminal panel height in pixels',
    inputSchema: {
      height: z
        .number()
        .int()
        .min(100)
        .max(1200)
        .describe('Panel height in pixels (100-1200)'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ height }) => {
    try {
      await queryRenderer<void>(ctx.mainWindow, 'terminal-panel-set-height', {
        height,
      });
      return {
        content: [{ type: 'text', text: String(height) }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to set panel height: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('terminal_panel_get_dimensions', {
    description: 'Get terminal panel dimensions including panel height and xterm container height',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const dims = await queryRenderer<{
        panelHeight: number;
        panelVisible: boolean;
        panelClientHeight: number;
        xtermHeight: number;
      }>(ctx.mainWindow, 'terminal-panel-get-dimensions', {});
      return {
        content: [{ type: 'text', text: JSON.stringify(dims) }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to get panel dimensions: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('terminal_panel_toggle', {
    description: 'Toggle the bottom terminal panel (same as the title bar button / Ctrl+`). '
      + 'If no terminals exist, one is created asynchronously — poll terminal_panel_get_dimensions to observe the panel appearing.',
    annotations: { readOnlyHint: false },
  }, async () => {
    try {
      const state = await queryRenderer<{ panelVisible: boolean; terminalCount: number }>(
        ctx.mainWindow,
        'terminal-panel-toggle',
        {},
      );
      return {
        content: [{ type: 'text', text: JSON.stringify(state) }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to toggle terminal panel: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('terminal_panel_activate_tab', {
    description: 'Switch the active terminal tab in the bottom panel to the given session',
    inputSchema: {
      sessionId: z.string().describe('The session ID to activate'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ sessionId }) => {
    try {
      await queryRenderer<{ ok: boolean }>(ctx.mainWindow, 'terminal-activate-terminal', { sessionId });
      return {
        content: [{ type: 'text', text: `Activated terminal tab: ${sessionId}` }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to activate terminal tab: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('terminal_panel_remove_tab', {
    description: 'Remove a terminal tab from the bottom panel',
    inputSchema: {
      sessionId: z.string().describe('The session ID whose terminal tab to remove'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ sessionId }) => {
    try {
      await queryRenderer<void>(ctx.mainWindow, 'terminal-panel-remove-tab', { sessionId });
      return {
        content: [{ type: 'text', text: `Removed terminal tab: ${sessionId}` }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to remove terminal tab: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_wait_for_tile_count', {
    description: 'Wait until the mosaic layout reaches the expected tile count. Polls every 250ms.',
    inputSchema: {
      expected: z.number().int().min(0).describe('The expected number of tiles'),
      timeout_ms: z.number().int().positive().optional().describe('Timeout in milliseconds (default: 10000)'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ expected, timeout_ms }) => {
    const timeout = timeout_ms ?? 10000;
    const pollInterval = 250;
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
      try {
        const count = await queryRenderer<number>(ctx.mainWindow, 'layout-tile-count', {});
        if (count === expected) {
          return { content: [{ type: 'text', text: String(count) }] };
        }
      } catch {
        // Renderer query failed, retry
      }
      await new Promise((r) => setTimeout(r, pollInterval));
    }

    // Final check
    try {
      const count = await queryRenderer<number>(ctx.mainWindow, 'layout-tile-count', {});
      if (count === expected) {
        return { content: [{ type: 'text', text: String(count) }] };
      }
      return {
        content: [{ type: 'text', text: `Timeout after ${timeout}ms waiting for tile count ${expected}. Current: ${count}` }],
        isError: true,
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Timeout: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  });

  server.registerTool('layout_wait_for_view_mode', {
    description: 'Wait until the layout view mode matches the expected value. Polls every 250ms.',
    inputSchema: {
      expected: z.enum(['tiles', 'kanban']).describe('The expected view mode'),
      timeout_ms: z.number().int().positive().optional().describe('Timeout in milliseconds (default: 10000)'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ expected, timeout_ms }) => {
    const timeout = timeout_ms ?? 10000;
    const pollInterval = 250;
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
      try {
        const result = await queryRenderer<{ viewMode: string }>(ctx.mainWindow, 'layout-get-view-mode', {});
        if (result.viewMode === expected) {
          return { content: [{ type: 'text', text: `View mode: ${result.viewMode}` }] };
        }
      } catch {
        // Renderer query failed, retry
      }
      await new Promise((r) => setTimeout(r, pollInterval));
    }

    // Final check
    try {
      const result = await queryRenderer<{ viewMode: string }>(ctx.mainWindow, 'layout-get-view-mode', {});
      if (result.viewMode === expected) {
        return { content: [{ type: 'text', text: `View mode: ${result.viewMode}` }] };
      }
      return {
        content: [{ type: 'text', text: `Timeout after ${timeout}ms waiting for view mode "${expected}". Current: ${result.viewMode}` }],
        isError: true,
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Timeout: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  });

  server.registerTool('sidebar_get_sessions', {
    description: 'List sessions shown in the sidebar with their status (excludes terminal sessions)',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const sessions = ctx.sessionManager.list().sort(
        (a: SessionInfo, b: SessionInfo) =>
          (attentionOrder[a.attentionLevel] ?? 9) - (attentionOrder[b.attentionLevel] ?? 9) ||
          (statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9) ||
          new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime(),
      );
      return {
        content: [{ type: 'text', text: JSON.stringify(sessions, null, 2) }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to get sidebar sessions: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('sidebar_select_session', {
    description:
      'Select a session in the sidebar, or pass null to deselect',
    inputSchema: {
      sessionId: z
        .string()
        .nullable()
        .describe('The session ID to select, or null to deselect'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ sessionId }) => {
    try {
      if (sessionId !== null) {
        const session = ctx.sessionManager.get(sessionId);
        if (!session) {
          return {
            content: [{ type: 'text', text: `Session ${sessionId} not found` }],
            isError: true,
          };
        }
        ctx.sessionManager.clearAttention(sessionId);
      }

      try {
        await queryRenderer<void>(ctx.mainWindow, 'session-select', {
          sessionId,
        });
      } catch {
        // Renderer selection is best-effort for MCP tests; the source of truth lives in main.
      }

      return {
        content: [
          { type: 'text', text: `Selected: ${sessionId ?? 'none'}` },
        ],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to select session: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('sidebar_get_selected', {
    description: 'Get the currently selected session ID in the sidebar',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const selectedId = await queryRenderer<string | null>(
        ctx.mainWindow,
        'session-get-selected',
        {},
      );
      return {
        content: [
          { type: 'text', text: JSON.stringify({ selectedSessionId: selectedId }) },
        ],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to get selected session: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('sidebar_set_session_filter', {
    description: 'Set the session filter query in the sidebar. Empty string clears the filter.',
    inputSchema: {
      query: z.string().describe('Filter query (case-insensitive substring match on label/cwd). Empty to clear.'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ query }) => {
    try {
      const result = await queryRenderer<{ query: string }>(
        ctx.mainWindow,
        'sidebar-set-session-filter',
        { query },
      );
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to set session filter: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('sidebar_get_session_filter', {
    description: 'Get the current session filter query in the sidebar',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const result = await queryRenderer<{ query: string }>(
        ctx.mainWindow,
        'sidebar-get-session-filter',
        {},
      );
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to get session filter: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_get_sidebar_collapsed', {
    description: 'Get whether the sidebar is currently collapsed',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const collapsed = await queryRenderer<boolean>(
        ctx.mainWindow,
        'layout-sidebar-collapsed',
        {},
      );
      return {
        content: [{ type: 'text', text: JSON.stringify({ collapsed }) }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to get sidebar collapsed state: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_set_sidebar_collapsed', {
    description: 'Set the sidebar collapsed state',
    inputSchema: {
      collapsed: z.boolean().describe('Whether the sidebar should be collapsed'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ collapsed }) => {
    try {
      await queryRenderer<void>(ctx.mainWindow, 'layout-set-sidebar-collapsed', {
        collapsed,
      });
      return {
        content: [{ type: 'text', text: `Sidebar collapsed: ${collapsed}` }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to set sidebar collapsed: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_toggle_keyboard_shortcuts', {
    description: 'Toggle the keyboard shortcuts dialog (show if hidden, hide if shown)',
    annotations: { readOnlyHint: false },
  }, async () => {
    try {
      const visible = await queryRenderer<boolean>(
        ctx.mainWindow,
        'layout-toggle-keyboard-shortcuts',
        {},
      );
      return {
        content: [
          { type: 'text', text: visible ? 'Keyboard shortcuts dialog shown' : 'Keyboard shortcuts dialog hidden' },
        ],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to toggle keyboard shortcuts: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('layout_toggle_command_palette', {
    description: 'Toggle the command palette (show if hidden, hide if shown)',
    annotations: { readOnlyHint: false },
  }, async () => {
    try {
      const visible = await queryRenderer<boolean>(
        ctx.mainWindow,
        'layout-toggle-command-palette',
        {},
      );
      return {
        content: [
          { type: 'text', text: visible ? 'Command palette shown' : 'Command palette hidden' },
        ],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to toggle command palette: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('sidebar_switch_tab', {
    description: 'Switch the sidebar to a specific tab (sessions, search, changes, stats, activity)',
    annotations: { readOnlyHint: false },
    inputSchema: {
      tab: z.enum(['sessions', 'search', 'changes', 'stats', 'activity']).describe('The sidebar tab to switch to'),
    },
  }, async ({ tab }) => {
    try {
      const result = await queryRenderer<{ tab: string }>(
        ctx.mainWindow,
        'layout-switch-sidebar-tab',
        { tab },
      );
      return {
        content: [
          { type: 'text', text: `Sidebar switched to ${result.tab} tab` },
        ],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to switch sidebar tab: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });

  // --- View Mode (Tiles / Kanban) ---

  server.registerTool('layout_get_view_mode', {
    description: 'Get the current view mode (tiles or kanban)',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const result = await queryRenderer<{ viewMode: string }>(
        ctx.mainWindow,
        'layout-get-view-mode',
        {},
      );
      return {
        content: [{ type: 'text', text: `View mode: ${result.viewMode}` }],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Failed: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  });

  server.registerTool('layout_set_view_mode', {
    description: 'Switch the layout view mode to tiles or kanban',
    annotations: { readOnlyHint: false },
    inputSchema: {
      mode: z.enum(['tiles', 'kanban']).describe('The view mode to switch to'),
    },
  }, async ({ mode }) => {
    try {
      const result = await queryRenderer<{ viewMode: string }>(
        ctx.mainWindow,
        'layout-set-view-mode',
        { mode },
      );
      return {
        content: [{ type: 'text', text: `View mode set to: ${result.viewMode}` }],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Failed: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  });

  server.registerTool('kanban_get_columns', {
    description: 'Get the kanban board state: expandedSessionId, project (the board\'s project filter: null = All Sessions, "" = Unassigned, else a project path; columns list every session regardless), completedCollapsed (Completed column shown as a rail), showTerminals (plain terminal sessions included; off by default, when they are left out of columns) and columns (needs-attention, working, ready, scheduled, completed) with their sessions. scheduled holds sessions parked until a time, soonest first, including ended ones; it is always listed here, although the board draws it only when it has sessions. A scheduled session that is working or needs attention is in that column instead. Each session carries the activity line its card shows ({ verb, target, state } or null) and the held Claude permission request its card shows (permission: { requestId, toolName, title, allowOffered, limit: null | "file-change" | "too-large", pendingCount, sending } or null; never the tool input) and quickReply (true when the card offers the inline reply box) and schedule ({ at: UTC ISO time, prompt: text sent then or null for a reminder, note, setBy: "user" | "agent" }, or null when not scheduled). Completed sessions are listed even while the rail is collapsed.',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const result = await queryRenderer<{
        expandedSessionId: string | null;
        project: string | null;
        completedCollapsed: boolean;
        columns: Record<string, Array<{
          sessionId: string;
          label: string;
          status: string;
          attentionLevel: string;
          activity: ToolActivity | null;
          permission: {
            requestId: string;
            toolName: string;
            title: string;
            allowOffered: boolean;
            limit: string | null;
            pendingCount: number;
            sending: string | null;
          } | null;
          schedule: SessionSchedule | null;
          quickReply: boolean;
        }>>;
      }>(
        ctx.mainWindow,
        'kanban-get-columns',
        {},
      );
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Failed: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  });

  server.registerTool('kanban_select_session', {
    description: 'Select a session card on the kanban board, as a single click does. The session is not opened: its attention is kept, so a needs-attention card stays in that column.',
    annotations: { readOnlyHint: false },
    inputSchema: {
      sessionId: z.string().describe('The session ID to select'),
    },
  }, async ({ sessionId }) => {
    try {
      await queryRenderer(ctx.mainWindow, 'kanban-select-session', { sessionId });
      return {
        content: [{ type: 'text', text: `Selected session ${sessionId} on the kanban board` }],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Failed: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  });

  server.registerTool('kanban_expand_session', {
    description: 'Expand a session to full terminal view in kanban mode, as opening its card does (double-click, Cmd+Enter or the open button): it is selected and its attention is cleared.',
    annotations: { readOnlyHint: false },
    inputSchema: {
      sessionId: z.string().describe('The session ID to expand'),
    },
  }, async ({ sessionId }) => {
    try {
      await queryRenderer(ctx.mainWindow, 'kanban-expand-session', { sessionId });
      return {
        content: [{ type: 'text', text: `Expanded session ${sessionId} in kanban view` }],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Failed: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  });

  server.registerTool('kanban_get_completed_collapsed', {
    description: 'Get whether the kanban Completed column is collapsed to a narrow rail. Returns JSON { collapsed, railRendered, columnRendered }; the *Rendered flags report what is in the DOM (both false unless the board is visible).',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const result = await queryRenderer<{ collapsed: boolean; railRendered: boolean; columnRendered: boolean }>(
        ctx.mainWindow,
        'kanban-get-completed-collapsed',
        {},
      );
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Failed: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  });

  server.registerTool('kanban_set_completed_collapsed', {
    description: 'Collapse the kanban Completed column to a narrow rail (true) or expand it to a normal column (false). Persisted as a preference.',
    annotations: { readOnlyHint: false },
    inputSchema: {
      collapsed: z.boolean().describe('true = narrow rail, false = full column'),
    },
  }, async ({ collapsed }) => {
    try {
      const result = await queryRenderer<{ collapsed: boolean }>(
        ctx.mainWindow,
        'kanban-set-completed-collapsed',
        { collapsed },
      );
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Failed: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  });

  server.registerTool('kanban_set_show_terminals', {
    description: 'Show (true) or hide (false) plain terminal sessions on the kanban board. Off by default. Persisted as a preference. Returns JSON { showTerminals }.',
    annotations: { readOnlyHint: false },
    inputSchema: {
      show: z.boolean().describe('true = include terminal sessions on the board'),
    },
  }, async ({ show }) => {
    try {
      const result = await queryRenderer<{ showTerminals: boolean }>(
        ctx.mainWindow,
        'kanban-set-show-terminals',
        { show },
      );
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Failed: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  });

  server.registerTool('kanban_set_project', {
    description: 'Set the kanban board\'s project filter, as picking a project in the board\'s switcher does: a project path (a session\'s projectOverride ?? projectPath), "" for Unassigned, or null for All Sessions. The New Session dialog takes its defaults from the selected project (see session_get_new_session_defaults). Returns JSON { project }.',
    annotations: { readOnlyHint: false },
    inputSchema: {
      projectPath: z.string().nullable().describe('Project path, "" = Unassigned, null = All Sessions'),
    },
  }, async ({ projectPath }) => {
    try {
      const result = await queryRenderer<{ project: string | null }>(
        ctx.mainWindow,
        'kanban-set-project',
        { projectPath },
      );
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Failed: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  });

  server.registerTool('session_get_new_session_defaults', {
    description: 'Get the defaults the New Session dialog would apply right now for an agent, computed exactly as the dialog does when it opens (from the kanban board\'s project filter, see kanban_set_project). Returns JSON { projectPath, defaults } where projectPath is the project used (null = global) and defaults is { cwd, permissionMode?, effort?, enableAutoMode?, accountId?, model?, source: "project" | "project-cwd" | "project-folder" | "global" } or null. The dialog\'s remembered permission-mode preference may still override permissionMode.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      sessionType: z.string().optional().describe('Agent session type (default: "claude")'),
    },
  }, async ({ sessionType }) => {
    try {
      const result = await queryRenderer<{ projectPath: string | null; defaults: unknown }>(
        ctx.mainWindow,
        'new-session-get-defaults',
        { sessionType: sessionType ?? 'claude' },
      );
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Failed: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  });

  server.registerTool('kanban_collapse', {
    description: 'Collapse expanded terminal back to kanban board overview',
    annotations: { readOnlyHint: false },
  }, async () => {
    try {
      await queryRenderer(ctx.mainWindow, 'kanban-collapse', {});
      return {
        content: [{ type: 'text', text: 'Kanban view collapsed to board overview' }],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Failed: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  });

  // --- Keyboard navigation ---

  server.registerTool('session_navigate', {
    description: 'Run a session navigation shortcut exactly as its menu item does, in the current view mode: "focus-next-session" (Cmd+]), "focus-prev-session" (Cmd+[), "focus-session-index" (Cmd+1-9, needs index; in tiles mode this is tileNumber - 1 from layout_get_tile_header_state) or "focus-next-attention-session" (Cmd+J). Returns JSON { viewMode, selectedSessionId, expandedSessionId, kanbanProject } after the command. Use with kanban_get_columns, layout_get_tree and layout_get_maximized to check the effect.',
    annotations: { readOnlyHint: false },
    inputSchema: {
      command: z.enum([
        'focus-next-session',
        'focus-prev-session',
        'focus-session-index',
        'focus-next-attention-session',
      ]).describe('The navigation command to run'),
      index: z.number().int().min(0).max(8).optional()
        .describe('0-based position, for focus-session-index only (0 = Cmd+1)'),
    },
  }, async ({ command, index }) => {
    if (command === 'focus-session-index' && index === undefined) {
      return {
        content: [{ type: 'text', text: 'Failed: focus-session-index needs an index' }],
        isError: true,
      };
    }
    try {
      const result = await queryRenderer<{
        viewMode: string;
        selectedSessionId: string | null;
        expandedSessionId: string | null;
        kanbanProject: string | null;
      }>(ctx.mainWindow, 'session-navigate', { command, index });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Failed: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  });

  // --- Sidebar ---

  server.registerTool('sidebar_get_active_tab', {
    description: 'Get the currently active sidebar tab',
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const result = await queryRenderer<{ tab: string }>(
        ctx.mainWindow,
        'layout-get-sidebar-tab',
        {},
      );
      return {
        content: [
          { type: 'text', text: `Active sidebar tab: ${result.tab}` },
        ],
      };
    } catch (err) {
      return {
        content: [
          {
            type: 'text',
            text: `Failed to get sidebar tab: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  });
}
