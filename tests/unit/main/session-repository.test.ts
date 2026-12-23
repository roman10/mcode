import { describe, it, expect, beforeEach, beforeAll, afterAll } from 'vitest';
import { getDb, resetDbForTest } from '../../../src/main/db';
import { truncateTestData } from '../db-helpers';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  getSession,
  getSessionRecord,
  listSessions,
  getSessionStatus,
  getSessionHookState,
  getActiveAgentStates,
  getDetachedSessions,
  countActiveSessions,
  hasActiveAgentSessions,
  getLastSessionDefaults,
  getNewSessionDefaults,
  lookupByClaudeSessionId,
  getDistinctCwds,
  findConflictingLabels,
  getTrackedClaudeSessionIds,
  getEndedSessionIds,
  getEndedTestSessionIds,
  getEmptyEndedSessionIds,
  getActiveTestSessionIds,
  getActiveTerminalSessionIds,
  hasPendingFollowUpForSession,
  insertSession,
  updateSession,
  updateAutoLabel,
  setAgentIdIfNull,
  deleteSessionWithEvents,
  deleteSessionsWithEvents,
  markAllEnded,
  markAllDetached,
  markTerminalSessionsEnded,
  clearAllAttention,
} from '../../../src/main/session/session-repository';

function insertTestSession(id: string, overrides: Record<string, any> = {}) {
  const defaults: Record<string, any> = {
    label: `test-${id}`,
    label_source: 'auto',
    cwd: '/tmp/test',
    status: 'active',
    started_at: '2026-01-01T00:00:00.000Z',
    session_type: 'claude',
    hook_mode: 'live',
    terminal_config: '{}',
    attention_level: 'none',
    auto_close: 0,
    is_test: 1,
  };
  const merged = { ...defaults, ...overrides };
  const cols = ['session_id', ...Object.keys(merged)];
  const vals = [id, ...Object.values(merged)];
  const placeholders = cols.map(() => '?').join(', ');
  getDb().prepare(`INSERT INTO sessions (${cols.join(', ')}) VALUES (${placeholders})`).run(vals);
}

describe('session-repository', () => {
  beforeAll(() => {
    resetDbForTest();
  });

  afterAll(() => {
    resetDbForTest();
  });

  beforeEach(() => {
    const db = getDb();
    truncateTestData(db);
  });

  // -----------------------------------------------------------------
  // READ functions
  // -----------------------------------------------------------------

  describe('getSession', () => {
    it('returns null for unknown id', () => {
      expect(getSession('nonexistent')).toBeNull();
    });

    it('returns SessionInfo for existing session', () => {
      insertTestSession('s1', { label: 'My Session', cwd: '/home/user', model: 'opus' });
      const info = getSession('s1');
      expect(info).not.toBeNull();
      expect(info!.sessionId).toBe('s1');
      expect(info!.label).toBe('My Session');
      expect(info!.cwd).toBe('/home/user');
      expect(info!.model).toBe('opus');
      expect(info!.status).toBe('active');
    });

    it('maps boolean fields correctly', () => {
      insertTestSession('s2', { auto_close: 1, enable_auto_mode: 1, allow_bypass_permissions: 1 });
      const info = getSession('s2')!;
      expect(info.autoClose).toBe(true);
      expect(info.enableAutoMode).toBe(true);
      expect(info.allowBypassPermissions).toBe(true);
    });

    it('maps last_activity to a parsed lastActivity (null for old rows and bad data)', () => {
      insertTestSession('a1', {
        last_tool: 'Bash',
        last_activity: JSON.stringify({ verb: 'Run', target: 'pnpm test', state: 'running' }),
      });
      insertTestSession('a2', { last_tool: 'Bash' });
      insertTestSession('a3', { last_activity: '{not json' });
      expect(getSession('a1')!.lastActivity).toEqual({ verb: 'Run', target: 'pnpm test', state: 'running' });
      expect(getSession('a2')!.lastActivity).toBeNull();
      expect(getSession('a2')!.lastTool).toBe('Bash');
      expect(getSession('a3')!.lastActivity).toBeNull();
    });

    it('writes lastActivity through updateSession and includes it in the hook state row', () => {
      insertTestSession('a4');
      const json = JSON.stringify({ verb: 'Edit', target: 'src/a.ts', state: 'done' });
      updateSession('a4', { lastActivity: json });
      expect(getSessionHookState('a4')!.last_activity).toBe(json);
      updateSession('a4', { lastActivity: null });
      expect(getSession('a4')!.lastActivity).toBeNull();
    });
  });

  describe('getSessionRecord', () => {
    it('returns raw DB row', () => {
      insertTestSession('s1', { model: 'sonnet' });
      const row = getSessionRecord('s1');
      expect(row).not.toBeNull();
      expect(row!.session_id).toBe('s1');
      expect(row!.model).toBe('sonnet');
    });
  });

  describe('listSessions', () => {
    it('returns sessions ordered by started_at DESC', () => {
      insertTestSession('s1', { started_at: '2026-01-01T00:00:00.000Z' });
      insertTestSession('s2', { started_at: '2026-01-02T00:00:00.000Z' });
      const list = listSessions();
      expect(list).toHaveLength(2);
      expect(list[0].sessionId).toBe('s2');
      expect(list[1].sessionId).toBe('s1');
    });
  });

  describe('getSessionStatus', () => {
    it('returns status string', () => {
      insertTestSession('s1', { status: 'idle' });
      expect(getSessionStatus('s1')).toBe('idle');
    });

    it('returns null for unknown id', () => {
      expect(getSessionStatus('nonexistent')).toBeNull();
    });
  });

  describe('getSessionHookState', () => {
    it('returns projected row', () => {
      insertTestSession('s1', { model: 'opus', last_tool: 'Bash', worktree: 'wt1' });
      const row = getSessionHookState('s1');
      expect(row).not.toBeNull();
      expect(row!.model).toBe('opus');
      expect(row!.last_tool).toBe('Bash');
      expect(row!.worktree).toBe('wt1');
      expect(row!.session_type).toBe('claude');
    });

    it('projects the per-agent native id columns', () => {
      // Guards the SELECT projection: omitting a column here leaves the
      // matching `!row.<col>` guard in handleHookEvent always-true, silently
      // re-firing capture on every hook event (caught only at runtime).
      insertTestSession('s1', {
        session_type: 'codex',
        gemini_session_id: 'gem-1',
        codex_thread_id: 'codex-1',
        copilot_session_id: 'cop-1',
      });
      const row = getSessionHookState('s1');
      expect(row!.gemini_session_id).toBe('gem-1');
      expect(row!.codex_thread_id).toBe('codex-1');
      expect(row!.copilot_session_id).toBe('cop-1');
    });
  });

  describe('getActiveAgentStates', () => {
    it('returns only active non-terminal sessions', () => {
      insertTestSession('s1', { status: 'active', session_type: 'claude' });
      insertTestSession('s2', { status: 'ended', session_type: 'claude' });
      insertTestSession('s3', { status: 'active', session_type: 'terminal' });
      insertTestSession('s4', { status: 'idle', session_type: 'gemini' });
      const rows = getActiveAgentStates();
      const ids = rows.map((r) => r.session_id);
      expect(ids).toContain('s1');
      expect(ids).toContain('s4');
      expect(ids).not.toContain('s2');
      expect(ids).not.toContain('s3');
    });
  });

  describe('getDetachedSessions', () => {
    it('returns detached sessions with pre_detach_status', () => {
      insertTestSession('s1', { status: 'detached', pre_detach_status: 'active' });
      insertTestSession('s2', { status: 'active' });
      const rows = getDetachedSessions();
      expect(rows).toHaveLength(1);
      expect(rows[0].session_id).toBe('s1');
      expect(rows[0].pre_detach_status).toBe('active');
    });
  });

  describe('countActiveSessions', () => {
    it('counts agent and terminal separately', () => {
      insertTestSession('s1', { status: 'active', session_type: 'claude' });
      insertTestSession('s2', { status: 'idle', session_type: 'gemini' });
      insertTestSession('s3', { status: 'active', session_type: 'terminal' });
      insertTestSession('s4', { status: 'ended', session_type: 'claude' });
      const counts = countActiveSessions();
      expect(counts.agent).toBe(2);
      expect(counts.terminal).toBe(1);
    });

    it('returns zeros when no active sessions', () => {
      const counts = countActiveSessions();
      expect(counts.agent).toBe(0);
      expect(counts.terminal).toBe(0);
    });
  });

  describe('hasActiveAgentSessions', () => {
    it('returns true when agent sessions are active', () => {
      insertTestSession('s1', { status: 'idle', session_type: 'claude' });
      expect(hasActiveAgentSessions()).toBe(true);
    });

    it('returns false when only terminals are active', () => {
      insertTestSession('s1', { status: 'active', session_type: 'terminal' });
      expect(hasActiveAgentSessions()).toBe(false);
    });
  });

  describe('getLastSessionDefaults', () => {
    it('returns defaults from most recent session of specified type', () => {
      insertTestSession('s1', {
        started_at: '2026-01-01T00:00:00.000Z',
        session_type: 'codex',
        cwd: '/codex-old',
        permission_mode: 'fullAuto',
      });
      insertTestSession('s2', {
        started_at: '2026-01-02T00:00:00.000Z',
        session_type: 'codex',
        cwd: '/codex-new',
        permission_mode: 'bypassAll',
      });
      insertTestSession('s3', {
        started_at: '2026-01-03T00:00:00.000Z',
        session_type: 'claude',
        cwd: '/claude',
        permission_mode: 'auto',
      });
      const defaults = getLastSessionDefaults('codex');
      expect(defaults).not.toBeNull();
      expect(defaults!.cwd).toBe('/codex-new');
      expect(defaults!.permissionMode).toBe('bypassAll');
    });

    it('returns null when no sessions of that type exist', () => {
      insertTestSession('s1', { session_type: 'claude' });
      expect(getLastSessionDefaults('gemini')).toBeNull();
    });

    it('includes model in returned defaults', () => {
      insertTestSession('s1', {
        session_type: 'gemini',
        cwd: '/gem',
        model: 'gemini-2.5-pro',
      });
      const defaults = getLastSessionDefaults('gemini');
      expect(defaults).not.toBeNull();
      expect(defaults!.model).toBe('gemini-2.5-pro');
    });
  });

  describe('getNewSessionDefaults', () => {
    let root: string;
    let project: string;
    let projectSub: string;

    beforeAll(() => {
      root = mkdtempSync(join(tmpdir(), 'mcode-defaults-'));
      project = join(root, 'proj');
      projectSub = join(project, 'sub');
      mkdirSync(projectSub, { recursive: true });
    });

    afterAll(() => {
      rmSync(root, { recursive: true, force: true });
    });

    beforeEach(() => {
      const insertAccount = getDb().prepare(
        "INSERT INTO account_profiles (account_id, name, created_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z')",
      );
      insertAccount.run('acct-2', 'Work');
      insertAccount.run('acct-g', 'Personal');
    });

    it('without a project returns the global last session of the agent', () => {
      insertTestSession('g1', { session_type: 'claude', cwd: '/global', permission_mode: 'plan', started_at: '2026-01-05T00:00:00.000Z' });
      insertTestSession('p1', { session_type: 'claude', cwd: project, project_path: project, started_at: '2026-01-01T00:00:00.000Z' });
      for (const projectPath of [undefined, null, '']) {
        expect(getNewSessionDefaults('claude', projectPath)).toEqual({
          cwd: '/global',
          permissionMode: 'plan',
          source: 'global',
        });
      }
      expect(getNewSessionDefaults('gemini')).toBeNull();
    });

    it('uses the project\'s last session of the agent for cwd and settings', () => {
      insertTestSession('g1', { session_type: 'claude', cwd: '/global', permission_mode: 'plan', started_at: '2026-01-05T00:00:00.000Z' });
      insertTestSession('p1', {
        session_type: 'claude', cwd: projectSub, project_path: project,
        permission_mode: 'acceptEdits', effort: 'high', enable_auto_mode: 1, account_id: 'acct-2', model: 'opus',
        started_at: '2026-01-02T00:00:00.000Z',
      });
      expect(getNewSessionDefaults('claude', project)).toEqual({
        cwd: projectSub,
        permissionMode: 'acceptEdits',
        effort: 'high',
        enableAutoMode: true,
        accountId: 'acct-2',
        model: 'opus',
        source: 'project',
      });
    });

    it('takes the folder from the project\'s newest session of any agent', () => {
      insertTestSession('p1', { session_type: 'claude', cwd: project, project_path: project, permission_mode: 'plan', started_at: '2026-01-01T00:00:00.000Z' });
      insertTestSession('p2', { session_type: 'codex', cwd: projectSub, project_path: project, started_at: '2026-01-03T00:00:00.000Z' });
      const defaults = getNewSessionDefaults('claude', project);
      expect(defaults).toMatchObject({ cwd: projectSub, permissionMode: 'plan', source: 'project' });
    });

    it('honors a project override over the detected project', () => {
      insertTestSession('p1', { session_type: 'claude', cwd: projectSub, project_path: '/elsewhere', project_override: project, effort: 'low', started_at: '2026-01-01T00:00:00.000Z' });
      insertTestSession('p2', { session_type: 'claude', cwd: '/elsewhere', project_path: project, project_override: '/elsewhere', started_at: '2026-01-02T00:00:00.000Z' });
      expect(getNewSessionDefaults('claude', project)).toMatchObject({ cwd: projectSub, effort: 'low', source: 'project' });
    });

    it('falls back to the global settings when the project has only other agents', () => {
      insertTestSession('g1', { session_type: 'claude', cwd: '/global', permission_mode: 'plan', account_id: 'acct-g', started_at: '2026-01-01T00:00:00.000Z' });
      insertTestSession('p1', { session_type: 'codex', cwd: projectSub, project_path: project, permission_mode: 'fullAuto', started_at: '2026-01-03T00:00:00.000Z' });
      expect(getNewSessionDefaults('claude', project)).toEqual({
        cwd: projectSub,
        permissionMode: 'plan',
        accountId: 'acct-g',
        source: 'project-cwd',
      });
    });

    it('reports only the folder when no session of the agent exists anywhere', () => {
      insertTestSession('p1', { session_type: 'codex', cwd: projectSub, project_path: project, permission_mode: 'fullAuto', started_at: '2026-01-03T00:00:00.000Z' });
      expect(getNewSessionDefaults('claude', project)).toEqual({ cwd: projectSub, source: 'project-folder' });
    });

    it('ignores terminal sessions when picking the folder', () => {
      insertTestSession('p1', { session_type: 'claude', cwd: project, project_path: project, started_at: '2026-01-01T00:00:00.000Z' });
      insertTestSession('t1', { session_type: 'terminal', cwd: projectSub, project_path: project, started_at: '2026-01-03T00:00:00.000Z' });
      expect(getNewSessionDefaults('claude', project)?.cwd).toBe(project);
    });

    it('uses the project folder when the project has no sessions', () => {
      insertTestSession('g1', { session_type: 'claude', cwd: '/global', permission_mode: 'plan', started_at: '2026-01-01T00:00:00.000Z' });
      expect(getNewSessionDefaults('claude', project)).toEqual({ cwd: project, permissionMode: 'plan', source: 'project-cwd' });
      expect(getNewSessionDefaults('gemini', project)).toEqual({ cwd: project, source: 'project-folder' });
    });

    it('uses the project folder when the last folder no longer exists', () => {
      insertTestSession('p1', { session_type: 'claude', cwd: join(project, 'deleted-worktree'), project_path: project, effort: 'max', started_at: '2026-01-01T00:00:00.000Z' });
      expect(getNewSessionDefaults('claude', project)).toMatchObject({ cwd: project, effort: 'max', source: 'project' });
    });
  });

  describe('lookupByClaudeSessionId', () => {
    it('finds session by claude_session_id', () => {
      insertTestSession('s1', { claude_session_id: 'claude-abc' });
      expect(lookupByClaudeSessionId('claude-abc')).toBe('s1');
    });

    it('returns null when not found', () => {
      expect(lookupByClaudeSessionId('missing')).toBeNull();
    });
  });

  describe('getDistinctCwds', () => {
    it('returns unique cwds for session type', () => {
      insertTestSession('s1', { cwd: '/a', session_type: 'claude' });
      insertTestSession('s2', { cwd: '/a', session_type: 'claude' });
      insertTestSession('s3', { cwd: '/b', session_type: 'claude' });
      insertTestSession('s4', { cwd: '/c', session_type: 'terminal' });
      const cwds = getDistinctCwds('claude');
      expect(cwds).toHaveLength(2);
      expect(cwds).toContain('/a');
      expect(cwds).toContain('/b');
    });
  });

  describe('findConflictingLabels', () => {
    it('finds exact match and numbered variants', () => {
      insertTestSession('s1', { label: 'myproject' });
      insertTestSession('s2', { label: 'myproject (2)' });
      insertTestSession('s3', { label: 'other' });
      const labels = findConflictingLabels('myproject');
      expect(labels).toHaveLength(2);
      expect(labels).toContain('myproject');
      expect(labels).toContain('myproject (2)');
    });
  });

  describe('getTrackedClaudeSessionIds', () => {
    it('returns set of non-null claude session IDs', () => {
      insertTestSession('s1', { claude_session_id: 'a' });
      insertTestSession('s2', { claude_session_id: 'b' });
      insertTestSession('s3');
      const ids = getTrackedClaudeSessionIds();
      expect(ids.size).toBe(2);
      expect(ids.has('a')).toBe(true);
      expect(ids.has('b')).toBe(true);
    });
  });

  describe('getEndedSessionIds', () => {
    it('returns only ended session IDs', () => {
      insertTestSession('s1', { status: 'ended' });
      insertTestSession('s2', { status: 'active' });
      insertTestSession('s3', { status: 'ended' });
      const ids = getEndedSessionIds();
      expect(ids).toHaveLength(2);
      expect(ids).toContain('s1');
      expect(ids).toContain('s3');
    });
  });

  describe('test-session queries', () => {
    it('returns only ended test session IDs', () => {
      insertTestSession('test-ended', { status: 'ended', is_test: 1 });
      insertTestSession('user-ended', { status: 'ended', is_test: 0 });
      insertTestSession('test-active', { status: 'active', is_test: 1 });

      expect(getEndedTestSessionIds()).toEqual(['test-ended']);
    });

    it('returns only active test session IDs', () => {
      insertTestSession('test-starting', { status: 'starting', is_test: 1 });
      insertTestSession('test-active', { status: 'active', is_test: 1 });
      insertTestSession('test-idle', { status: 'idle', is_test: 1 });
      insertTestSession('test-waiting', { status: 'waiting', is_test: 1 });
      insertTestSession('test-detached', { status: 'detached', is_test: 1 });
      insertTestSession('test-ended', { status: 'ended', is_test: 1 });
      insertTestSession('user-active', { status: 'active', is_test: 0 });

      expect(getActiveTestSessionIds()).toEqual(['test-starting', 'test-active', 'test-idle', 'test-waiting']);
    });
  });

  describe('getEmptyEndedSessionIds', () => {
    it('returns ended claude sessions with no claude_session_id', () => {
      insertTestSession('s1', { status: 'ended', session_type: 'claude' });
      insertTestSession('s2', { status: 'ended', session_type: 'claude', claude_session_id: 'x' });
      insertTestSession('s3', { status: 'ended', session_type: 'gemini' });
      insertTestSession('s4', { status: 'active', session_type: 'claude' });
      const ids = getEmptyEndedSessionIds();
      expect(ids).toEqual(['s1']);
    });
  });

  describe('getActiveTerminalSessionIds', () => {
    it('returns active terminal session IDs', () => {
      insertTestSession('s1', { status: 'active', session_type: 'terminal' });
      insertTestSession('s2', { status: 'ended', session_type: 'terminal' });
      insertTestSession('s3', { status: 'active', session_type: 'claude' });
      const ids = getActiveTerminalSessionIds();
      expect(ids).toEqual(['s1']);
    });
  });

  describe('hasPendingFollowUpForSession', () => {
    it('returns false when no tasks', () => {
      insertTestSession('s1');
      expect(hasPendingFollowUpForSession('s1')).toBe(false);
    });

    it('returns true when pending tasks exist', () => {
      insertTestSession('s1');
      getDb().prepare(
        `INSERT INTO task_queue (prompt, cwd, status, target_session_id, created_at)
         VALUES ('do stuff', '/tmp', 'pending', 's1', datetime('now'))`,
      ).run();
      expect(hasPendingFollowUpForSession('s1')).toBe(true);
    });
  });

  // -----------------------------------------------------------------
  // WRITE functions
  // -----------------------------------------------------------------

  describe('insertSession', () => {
    it('inserts a session retrievable by getSession', () => {
      insertSession({
        sessionId: 'new1',
        label: 'New Session',
        labelSource: 'user',
        cwd: '/home/test',
        startedAt: '2026-01-01T00:00:00.000Z',
        hookMode: 'live',
        sessionType: 'claude',
      });
      const info = getSession('new1');
      expect(info).not.toBeNull();
      expect(info!.label).toBe('New Session');
      expect(info!.status).toBe('starting');
    });

    it('applies defaults for optional fields', () => {
      insertSession({
        sessionId: 'new2',
        label: 'Minimal',
        cwd: '/tmp',
        startedAt: '2026-01-01T00:00:00.000Z',
        hookMode: 'fallback',
        sessionType: 'claude',
      });
      const row = getSessionRecord('new2')!;
      expect(row.label_source).toBe('auto');
      expect(row.auto_close).toBe(0);
      expect(row.command).toBeNull();
      expect(row.claude_session_id).toBeNull();
    });

    it('sets claudeSessionId for import', () => {
      insertSession({
        sessionId: 'imp1',
        label: 'Imported',
        cwd: '/tmp',
        startedAt: '2026-01-01T00:00:00.000Z',
        hookMode: 'live',
        sessionType: 'claude',
        claudeSessionId: 'claude-xyz',
      });
      const row = getSessionRecord('imp1')!;
      expect(row.claude_session_id).toBe('claude-xyz');
    });
  });

  describe('updateSession', () => {
    it('updates specified fields and leaves others unchanged', () => {
      insertTestSession('s1', { status: 'active', label: 'Original', model: 'opus' });
      const changes = updateSession('s1', { status: 'idle', label: 'Updated' });
      expect(changes).toBe(1);
      const row = getSessionRecord('s1')!;
      expect(row.status).toBe('idle');
      expect(row.label).toBe('Updated');
      expect(row.model).toBe('opus'); // unchanged
    });

    it('sets null values', () => {
      insertTestSession('s1', { model: 'opus' });
      updateSession('s1', { model: null });
      const row = getSessionRecord('s1')!;
      expect(row.model).toBeNull();
    });

    it('skips undefined fields', () => {
      insertTestSession('s1', { status: 'active', model: 'opus' });
      updateSession('s1', { status: 'idle', model: undefined });
      const row = getSessionRecord('s1')!;
      expect(row.status).toBe('idle');
      expect(row.model).toBe('opus');
    });

    it('returns 0 for empty update', () => {
      insertTestSession('s1');
      expect(updateSession('s1', {})).toBe(0);
    });

    it('returns 0 for non-existent session', () => {
      expect(updateSession('missing', { status: 'ended' })).toBe(0);
    });
  });

  describe('updateAutoLabel', () => {
    it('updates label when source is auto', () => {
      insertTestSession('s1', { label: 'Old', label_source: 'auto' });
      expect(updateAutoLabel('s1', 'New')).toBe(true);
      expect(getSessionRecord('s1')!.label).toBe('New');
    });

    it('does not update when source is user', () => {
      insertTestSession('s1', { label: 'Old', label_source: 'user' });
      expect(updateAutoLabel('s1', 'New')).toBe(false);
      expect(getSessionRecord('s1')!.label).toBe('Old');
    });

    it('label promoted to user on resume is protected from auto-overwrite', () => {
      // Simulate: session had auto-label, then label_source promoted to 'user' on resume
      insertTestSession('s1', { label: 'fix-auth-bug', label_source: 'auto' });
      // Promote to 'user' (what resume() now does)
      updateSession('s1', { labelSource: 'user' });
      expect(getSessionRecord('s1')!.label_source).toBe('user');
      // Attempt auto-label update (simulating generic OSC title on resume startup)
      expect(updateAutoLabel('s1', 'mcode')).toBe(false);
      expect(getSessionRecord('s1')!.label).toBe('fix-auth-bug');
    });
  });

  describe('setAgentIdIfNull', () => {
    it('sets gemini_session_id when null', () => {
      insertTestSession('s1');
      expect(setAgentIdIfNull('s1', 'gemini_session_id', 'gem-1')).toBe(true);
      expect(getSessionRecord('s1')!.gemini_session_id).toBe('gem-1');
    });

    it('does not overwrite existing value', () => {
      insertTestSession('s1', { gemini_session_id: 'existing' });
      expect(setAgentIdIfNull('s1', 'gemini_session_id', 'new')).toBe(false);
      expect(getSessionRecord('s1')!.gemini_session_id).toBe('existing');
    });
  });

  describe('deleteSessionWithEvents', () => {
    it('deletes session and its events transactionally', () => {
      insertTestSession('s1');
      getDb().prepare(
        `INSERT INTO events (session_id, hook_event_name, session_status, payload, created_at)
         VALUES ('s1', 'SessionStart', 'active', '{}', datetime('now'))`,
      ).run();
      deleteSessionWithEvents('s1');
      expect(getSession('s1')).toBeNull();
      const events = getDb().prepare("SELECT * FROM events WHERE session_id = 's1'").all();
      expect(events).toHaveLength(0);
    });
  });

  describe('deleteSessionsWithEvents', () => {
    it('deletes multiple sessions and their events', () => {
      insertTestSession('s1');
      insertTestSession('s2');
      insertTestSession('s3');
      deleteSessionsWithEvents(['s1', 's2']);
      expect(getSession('s1')).toBeNull();
      expect(getSession('s2')).toBeNull();
      expect(getSession('s3')).not.toBeNull();
    });

    it('no-ops on empty array', () => {
      insertTestSession('s1');
      deleteSessionsWithEvents([]);
      expect(getSession('s1')).not.toBeNull();
    });
  });

  describe('session label persistence on deletion', () => {
    it('snapshots claude label into session_labels on single delete', () => {
      insertTestSession('s1', { label: 'My Claude Session', claude_session_id: 'claude-abc' });
      deleteSessionWithEvents('s1');
      expect(getSession('s1')).toBeNull();
      const row = getDb()
        .prepare('SELECT label FROM session_labels WHERE agent_session_id = ? AND provider = ?')
        .get('claude-abc', 'claude') as { label: string } | undefined;
      expect(row).toBeDefined();
      expect(row!.label).toBe('My Claude Session');
    });

    it('snapshots copilot label into session_labels on single delete', () => {
      insertTestSession('s1', { label: 'My Copilot Session', copilot_session_id: 'copilot-xyz', session_type: 'copilot' });
      deleteSessionWithEvents('s1');
      const row = getDb()
        .prepare('SELECT label FROM session_labels WHERE agent_session_id = ? AND provider = ?')
        .get('copilot-xyz', 'copilot') as { label: string } | undefined;
      expect(row).toBeDefined();
      expect(row!.label).toBe('My Copilot Session');
    });

    it('snapshots labels for batch delete', () => {
      insertTestSession('s1', { label: 'Session A', claude_session_id: 'claude-a' });
      insertTestSession('s2', { label: 'Session B', claude_session_id: 'claude-b' });
      deleteSessionsWithEvents(['s1', 's2']);
      const rowA = getDb()
        .prepare('SELECT label FROM session_labels WHERE agent_session_id = ? AND provider = ?')
        .get('claude-a', 'claude') as { label: string } | undefined;
      const rowB = getDb()
        .prepare('SELECT label FROM session_labels WHERE agent_session_id = ? AND provider = ?')
        .get('claude-b', 'claude') as { label: string } | undefined;
      expect(rowA!.label).toBe('Session A');
      expect(rowB!.label).toBe('Session B');
    });

    it('does not create label entry when claude_session_id is null', () => {
      insertTestSession('s1', { label: 'No Agent ID' });
      deleteSessionWithEvents('s1');
      const rows = getDb().prepare('SELECT * FROM session_labels').all();
      expect(rows).toHaveLength(0);
    });

    it('does not create label entry when label is null', () => {
      insertTestSession('s1', { label: null, claude_session_id: 'claude-nolabel' });
      deleteSessionWithEvents('s1');
      const rows = getDb().prepare('SELECT * FROM session_labels').all();
      expect(rows).toHaveLength(0);
    });
  });

  describe('markAllEnded', () => {
    it('marks all non-ended/non-detached sessions as ended', () => {
      insertTestSession('s1', { status: 'active' });
      insertTestSession('s2', { status: 'idle' });
      insertTestSession('s3', { status: 'ended' });
      insertTestSession('s4', { status: 'detached' });
      markAllEnded('2026-01-01T12:00:00.000Z');
      expect(getSessionRecord('s1')!.status).toBe('ended');
      expect(getSessionRecord('s2')!.status).toBe('ended');
      expect(getSessionRecord('s3')!.status).toBe('ended'); // already ended
      expect(getSessionRecord('s4')!.status).toBe('detached'); // untouched
      expect(getSessionRecord('s1')!.ended_at).toBe('2026-01-01T12:00:00.000Z');
    });
  });

  describe('markAllDetached', () => {
    it('sets pre_detach_status and status to detached', () => {
      insertTestSession('s1', { status: 'active' });
      insertTestSession('s2', { status: 'idle' });
      insertTestSession('s3', { status: 'ended' });
      markAllDetached();
      expect(getSessionRecord('s1')!.status).toBe('detached');
      expect(getSessionRecord('s1')!.pre_detach_status).toBe('active');
      expect(getSessionRecord('s2')!.status).toBe('detached');
      expect(getSessionRecord('s2')!.pre_detach_status).toBe('idle');
      expect(getSessionRecord('s3')!.status).toBe('ended'); // untouched
    });
  });

  describe('markTerminalSessionsEnded', () => {
    it('ends active terminal sessions and returns their IDs', () => {
      insertTestSession('s1', { status: 'active', session_type: 'terminal' });
      insertTestSession('s2', { status: 'active', session_type: 'claude' });
      insertTestSession('s3', { status: 'ended', session_type: 'terminal' });
      const ids = markTerminalSessionsEnded();
      expect(ids).toEqual(['s1']);
      expect(getSessionRecord('s1')!.status).toBe('ended');
      expect(getSessionRecord('s2')!.status).toBe('active');
    });
  });

  describe('clearAllAttention', () => {
    it('clears attention and returns affected IDs', () => {
      insertTestSession('s1', { attention_level: 'action', attention_reason: 'permission' });
      insertTestSession('s2', { attention_level: 'none' });
      insertTestSession('s3', { attention_level: 'info', attention_reason: 'cost' });
      const ids = clearAllAttention();
      expect(ids).toHaveLength(2);
      expect(ids).toContain('s1');
      expect(ids).toContain('s3');
      expect(getSessionRecord('s1')!.attention_level).toBe('none');
      expect(getSessionRecord('s1')!.attention_reason).toBeNull();
    });
  });
});
