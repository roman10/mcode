import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { McpTestClient } from '../mcp-client';
import {
  createTestSession,
  cleanupSessions,
  getViewMode,
  setViewMode,
  getKanbanState,
  setKanbanShowTerminals,
  expandKanbanSession,
  collapseKanban,
  waitForKanbanCollapse,
  resetTestState,
  pollUntil,
} from '../helpers';

// Regression: a fullscreen TUI (Claude Code `tui: fullscreen`) enables the alt
// screen + mouse tracking ONCE at startup. After >512KB of output those bytes
// have fallen out of the PTY ring buffer, so a terminal freshly mounted by a
// kanban expand replayed a window without them: normal buffer, mouse tracking
// 'none', and the wheel scrolled nothing until the user typed. The broker now
// prefixes window-start replays with a mode preamble rebuilt from the dropped
// bytes.

interface TerminalModes {
  activeBuffer: 'normal' | 'alternate';
  mouseTrackingMode: string;
  sendFocusMode: boolean;
  bracketedPasteMode: boolean;
  applicationCursorKeysMode: boolean;
}

const DONE_MARKER = 'MODE_FLOOD_DONE';
// Modes first, then > RING_BUFFER_MAX_BYTES (512KB) so they wrap out of the window.
const SCRIPT =
  "printf '\\033[?1049h\\033[?1000h\\033[?1006h\\033[?1004h'; " +
  "head -c 700000 /dev/zero | tr '\\0' 'a'; " +
  `printf '\\n${DONE_MARKER}\\n'; sleep 600`;

describe('kanban expand restores terminal modes from a wrapped replay', () => {
  const client = new McpTestClient();
  const sessionIds: string[] = [];
  let originalViewMode: string;
  let originalShowTerminals: boolean;

  beforeAll(async () => {
    await client.connect();
    await resetTestState(client);
    originalViewMode = await getViewMode(client);
    // The sessions here are plain terminals, which the board hides by default.
    originalShowTerminals = (await getKanbanState(client)).showTerminals;
    await setKanbanShowTerminals(client, true);
  });

  afterAll(async () => {
    await collapseKanban(client).catch(() => undefined);
    await setViewMode(client, originalViewMode as 'tiles' | 'kanban');
    await setKanbanShowTerminals(client, originalShowTerminals);
    await cleanupSessions(client, sessionIds);
    await client.disconnect();
  });

  it('expanded terminal is on the alt screen with mouse tracking on', async () => {
    await setViewMode(client, 'kanban');

    const session = await createTestSession(client, {
      command: '/bin/bash',
      args: ['-c', SCRIPT],
    });
    sessionIds.push(session.sessionId);

    await client.callToolText('terminal_wait_for_content', {
      sessionId: session.sessionId,
      pattern: DONE_MARKER,
      timeout_ms: 30000,
    });

    await expandKanbanSession(client, session.sessionId);
    await pollUntil(
      async () => (await getKanbanState(client)).expandedSessionId === session.sessionId,
      10000,
      'kanban did not expand the session',
    );

    // Wait for the fresh xterm to mount and replay the window. Without the
    // preamble it never leaves the normal buffer, so poll with a deadline and
    // assert on the last observed state.
    let modes = null as TerminalModes | null;
    await pollUntil(
      async () => {
        const res = await client.callTool('terminal_get_modes', { sessionId: session.sessionId });
        if (res.isError) return false;
        modes = JSON.parse(res.content[0]?.text ?? 'null') as TerminalModes;
        return modes.activeBuffer === 'alternate';
      },
      10000,
      'expanded terminal never switched to the alternate buffer',
    ).catch(() => undefined);

    expect(modes, 'terminal_get_modes never succeeded (terminal not mounted?)').not.toBeNull();
    expect(modes!.activeBuffer).toBe('alternate');
    expect(modes!.mouseTrackingMode).not.toBe('none');
    expect(modes!.sendFocusMode).toBe(true);

    await collapseKanban(client);
    await waitForKanbanCollapse(client);
  });

  it('terminal_get_modes errors for an unknown session', async () => {
    const res = await client.callTool('terminal_get_modes', { sessionId: 'no-such-session' });
    expect(res.isError).toBe(true);
  });
});
