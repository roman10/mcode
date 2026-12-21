import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McpTestClient } from '../mcp-client';
import {
  createCodexTestSession,
  createLiveClaudeTestSession,
  cleanupSessions,
  getKanbanState,
  getNewSessionDefaults,
  pollUntil,
  resetTestState,
  setKanbanProject,
  type SessionInfo,
} from '../helpers';

describe('new session defaults follow the board project', () => {
  const client = new McpTestClient();
  const sessionIds: string[] = [];
  let projectA: string;
  let projectB: string;

  async function waitForProject(sessionId: string, projectPath: string): Promise<void> {
    await pollUntil(
      async () => {
        const sessions = await client.callToolJson<SessionInfo[]>('session_list');
        const session = sessions.find((s) => s.sessionId === sessionId);
        return (session?.projectOverride ?? session?.projectPath) === projectPath;
      },
      10000,
      `Session ${sessionId} was not assigned to ${projectPath}`,
    );
  }

  beforeAll(async () => {
    await client.connect();
    await resetTestState(client);
    // Plain (non-git) folders are their own projects; realpath matches project detection.
    projectA = realpathSync(mkdtempSync(join(tmpdir(), 'mcode-defaults-a-')));
    projectB = realpathSync(mkdtempSync(join(tmpdir(), 'mcode-defaults-b-')));

    // Project A: a Claude session with explicit settings (also the global last Claude session).
    const claude = await createLiveClaudeTestSession(client, {
      cwd: projectA,
      permissionMode: 'plan',
      effort: 'high',
    });
    sessionIds.push(claude.sessionId);
    // Project B: only a Codex session, created later.
    const codex = await createCodexTestSession(client, { cwd: projectB });
    sessionIds.push(codex.sessionId);

    await waitForProject(claude.sessionId, projectA);
    await waitForProject(codex.sessionId, projectB);
  });

  afterAll(async () => {
    await setKanbanProject(client, null);
    await cleanupSessions(client, sessionIds);
    await client.disconnect();
    rmSync(projectA, { recursive: true, force: true });
    rmSync(projectB, { recursive: true, force: true });
  });

  it('kanban_set_project sets the board filter reported by kanban_get_columns', async () => {
    expect(await setKanbanProject(client, projectA)).toBe(projectA);
    expect((await getKanbanState(client)).project).toBe(projectA);
    expect(await setKanbanProject(client, null)).toBeNull();
    expect((await getKanbanState(client)).project).toBeNull();
  });

  it('takes folder and settings from the project when it has a session of the agent', async () => {
    await setKanbanProject(client, projectA);
    const { projectPath, defaults } = await getNewSessionDefaults(client, 'claude');
    expect(projectPath).toBe(projectA);
    expect(defaults).toMatchObject({ cwd: projectA, permissionMode: 'plan', effort: 'high', source: 'project' });
  });

  it('takes only the folder from a project without a session of the agent', async () => {
    await setKanbanProject(client, projectB);
    const { defaults } = await getNewSessionDefaults(client, 'claude');
    // Settings come from the global last Claude session (the one in project A).
    expect(defaults).toMatchObject({ cwd: projectB, permissionMode: 'plan', effort: 'high', source: 'project-cwd' });
  });

  it('uses the global last session for All Sessions and Unassigned', async () => {
    for (const filter of [null, '']) {
      await setKanbanProject(client, filter);
      const { projectPath, defaults } = await getNewSessionDefaults(client, 'codex');
      expect(projectPath).toBeNull();
      expect(defaults).toMatchObject({ cwd: projectB, source: 'global' });
    }
  });
});
