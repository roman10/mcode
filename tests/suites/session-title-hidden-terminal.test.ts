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
  sleep,
  type SessionInfo,
} from '../helpers';

// Regression: session labels from OSC 0/2 terminal titles used to be read only
// by the renderer's xterm. A hidden terminal (collapsed kanban card, hidden
// tile) drops live writes, and a disposed or never-mounted one has no xterm at
// all, so the title was never parsed and the label went stale until the
// terminal was revealed. The main process now parses titles from the PTY
// stream itself.

describe('session label follows the terminal title while hidden', () => {
  const client = new McpTestClient();
  const sessionIds: string[] = [];
  let originalViewMode: string;
  let originalShowTerminals: boolean;

  const getLabel = async (sessionId: string): Promise<string> =>
    (await client.callToolJson<SessionInfo>('session_get_status', { sessionId })).label;

  beforeAll(async () => {
    await client.connect();
    await resetTestState(client);
    originalViewMode = await getViewMode(client);
    // The sessions here are plain terminals, which the board hides by default.
    originalShowTerminals = (await getKanbanState(client)).showTerminals;
    await setKanbanShowTerminals(client, true);
  });

  afterAll(async () => {
    await setViewMode(client, originalViewMode as 'tiles' | 'kanban');
    await setKanbanShowTerminals(client, originalShowTerminals);
    await cleanupSessions(client, sessionIds);
    await client.disconnect();
  });

  it('updates the label from an OSC title without expanding the kanban card', async () => {
    await setViewMode(client, 'kanban');
    await collapseKanban(client).catch(() => undefined);
    await waitForKanbanCollapse(client);

    const title = `hidden-title-${Date.now()}`;
    // The delay makes the title arrive after the session is on the board, so
    // its terminal is already hidden (or not mounted) when the bytes land.
    const session = await createTestSession(client, {
      label: undefined, // auto label, so titles may replace it
      command: '/bin/bash',
      args: ['-c', `sleep 1; printf '\\033]0;${title}\\007'; sleep 600`],
    });
    sessionIds.push(session.sessionId);
    // Board sessions have no other terminal view. Drop the bottom-panel tab the
    // harness opens for terminal sessions, or its live xterm would parse the
    // title and hide the bug.
    await client.callTool('terminal_panel_remove_tab', { sessionId: session.sessionId });
    expect(session.label).not.toBe(title);

    let label = session.label;
    await pollUntil(
      async () => {
        label = await getLabel(session.sessionId);
        return label === title;
      },
      10000,
      'session label never picked up the OSC title',
    ).catch(() => undefined);

    expect(label).toBe(title);
    // The card was never expanded, so no visible xterm parsed the title.
    expect((await getKanbanState(client)).expandedSessionId).toBeNull();
  });

  it('updates the label from an OSC title after the kanban card is expanded then collapsed', async () => {
    // The reported scenario: the terminal was mounted by an expand, then
    // hidden by a collapse, so live writes are dropped while the title lands.
    await setViewMode(client, 'kanban');

    const title = `collapsed-title-${Date.now()}`;
    const ready = `ready-${Date.now()}`;
    const session = await createTestSession(client, {
      label: undefined,
      command: '/bin/bash',
      args: ['-c', `echo ${ready}; read -r _; printf '\\033]0;${title}\\007'; sleep 600`],
    });
    sessionIds.push(session.sessionId);
    await client.callTool('terminal_panel_remove_tab', { sessionId: session.sessionId });

    await expandKanbanSession(client, session.sessionId);
    await pollUntil(
      async () => (await getKanbanState(client)).expandedSessionId === session.sessionId,
      10000,
      'kanban did not expand the session',
    );
    await client.callToolText('terminal_wait_for_content', {
      sessionId: session.sessionId,
      pattern: ready,
      timeout_ms: 10000,
    });
    await collapseKanban(client);
    await waitForKanbanCollapse(client);

    // Release the script: the title is emitted while the card is collapsed.
    await client.callTool('terminal_send_keys', { sessionId: session.sessionId, keys: '\\r' });

    let label = session.label;
    await pollUntil(
      async () => {
        label = await getLabel(session.sessionId);
        return label === title;
      },
      10000,
      'session label never picked up the OSC title',
    ).catch(() => undefined);

    expect(label).toBe(title);
    expect((await getKanbanState(client)).expandedSessionId).toBeNull();
  });

  it('ignores OSC 1 (icon name only)', async () => {
    await setViewMode(client, 'kanban');

    const marker = `osc1-done-${Date.now()}`;
    const session = await createTestSession(client, {
      label: undefined,
      command: '/bin/bash',
      args: [
        '-c',
        `printf '\\033]2;window-title-marker\\007'; sleep 1; ` +
          `printf '\\033]1;icon-only\\007${marker}\\n'; sleep 600`,
      ],
    });
    sessionIds.push(session.sessionId);

    await client.callToolText('terminal_wait_for_content', {
      sessionId: session.sessionId,
      pattern: marker,
      timeout_ms: 10000,
    });
    // Outlast the per-session title throttle window before asserting.
    await sleep(600);

    expect(await getLabel(session.sessionId)).toBe('window-title-marker');
  });
});
