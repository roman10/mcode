import { describe, it, expect, beforeEach, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SessionManager } from '../../../src/main/session/session-manager';
import { getDb, resetDbForTest } from '../../../src/main/db';
import { truncateTestData } from '../db-helpers';
import type { IObservablePtyManager } from '../../../src/shared/pty-manager-interface';
import type { AccountService } from '../../../src/main/accounts';
import { USER_CHOICE_MENU_REASON } from '../../../src/shared/constants';
import type { HookEvent, HookRuntimeInfo } from '../../../src/shared/types';

/**
 * Exercises the outbound session:updated coalescer: repeated broadcast calls
 * within a tick must collapse into one IPC send per session carrying the
 * latest snapshot, and pending broadcasts must flush synchronously before any
 * hook:event send so the renderer never observes the hook before the state.
 */

vi.mock('../../../src/main/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

function insertSession(sessionId: string, overrides: Record<string, unknown> = {}): void {
  const defaults = {
    label: `test-${sessionId}`,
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
  const vals = [sessionId, ...Object.values(merged)];
  const placeholders = cols.map(() => '?').join(', ');
  getDb().prepare(`INSERT INTO sessions (${cols.join(', ')}) VALUES (${placeholders})`).run(vals);
}

function setAttention(sessionId: string, level: 'none' | 'info' | 'action'): void {
  getDb().prepare('UPDATE sessions SET attention_level = ? WHERE session_id = ?').run(level, sessionId);
}

function tick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

describe('SessionManager broadcast coalescing', () => {
  let manager: SessionManager;
  let sent: Array<{ channel: string; payload: unknown }>;
  const fakeWc = {
    send: (channel: string, payload: unknown) => {
      sent.push({ channel, payload });
    },
    isDestroyed: () => false,
  };

  beforeAll(() => {
    resetDbForTest();
  });

  afterAll(() => {
    resetDbForTest();
  });

  beforeEach(() => {
    truncateTestData(getDb());
    sent = [];
    const ptyStub = new EventEmitter() as unknown as IObservablePtyManager;
    const accountStub = {} as unknown as AccountService;
    const hookRuntime: HookRuntimeInfo = { state: 'ready', port: 1234, warning: null };
    manager = new SessionManager(
      ptyStub,
      () => fakeWc as unknown as Electron.WebContents,
      () => hookRuntime,
      accountStub,
    );
  });

  it('coalesces repeat broadcasts for one session into a single send per tick', async () => {
    insertSession('s1', { attention_level: 'none' });

    manager.broadcastSessionUpdate('s1');
    manager.broadcastSessionUpdate('s1');
    manager.broadcastSessionUpdate('s1');

    expect(sent).toHaveLength(0); // deferred

    await tick();

    const updates = sent.filter((m) => m.channel === 'session:updated');
    expect(updates).toHaveLength(1);
  });

  it('sends the latest snapshot when state mutates between broadcast calls', async () => {
    insertSession('s1', { attention_level: 'none' });

    manager.broadcastSessionUpdate('s1');
    setAttention('s1', 'action');
    manager.broadcastSessionUpdate('s1');

    await tick();

    const updates = sent.filter((m) => m.channel === 'session:updated');
    expect(updates).toHaveLength(1);
    expect((updates[0].payload as { attentionLevel: string }).attentionLevel).toBe('action');
  });

  it('sends one update per session id when multiple sessions are enqueued', async () => {
    insertSession('s1');
    insertSession('s2');
    insertSession('s3');

    manager.broadcastSessionUpdate('s1');
    manager.broadcastSessionUpdate('s2');
    manager.broadcastSessionUpdate('s1');
    manager.broadcastSessionUpdate('s3');
    manager.broadcastSessionUpdate('s2');

    await tick();

    const ids = sent
      .filter((m) => m.channel === 'session:updated')
      .map((m) => (m.payload as { sessionId: string }).sessionId)
      .sort();
    expect(ids).toEqual(['s1', 's2', 's3']);
  });

  it('fires onSessionsChanged once per flushed tick, not once per enqueue', async () => {
    insertSession('s1');
    insertSession('s2');
    const listener = vi.fn();
    manager.onSessionsChanged(listener);

    manager.broadcastSessionUpdate('s1');
    manager.broadcastSessionUpdate('s2');
    manager.broadcastSessionUpdate('s1');

    expect(listener).not.toHaveBeenCalled();
    await tick();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not force-flush pending session:updated when sending a hook event', async () => {
    insertSession('s1');

    manager.broadcastSessionUpdate('s1');
    const event: HookEvent = {
      sessionId: 's1',
      claudeSessionId: null,
      hookEventName: 'Stop',
      sessionStatus: 'idle',
      toolName: null,
      toolInput: null,
      payload: {},
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    (manager as unknown as {
      broadcaster: { broadcastHookEvent: (e: HookEvent) => void };
    }).broadcaster.broadcastHookEvent(event);

    // hook:event sends immediately; session:updated stays queued so bursts of
    // hook events during tool use coalesce into a single broadcast per tick.
    expect(sent.map((m) => m.channel)).toEqual(['hook:event']);
    await tick();
    expect(sent.map((m) => m.channel)).toEqual(['hook:event', 'session:updated']);
  });

  it('tells in-process hook listeners about every processed hook event, after the state update', () => {
    insertSession('s1', { status: 'active' });
    const seen: Array<{ name: string; status: string | undefined; dbStatus: string | undefined }> = [];
    const off = manager.onHookEvent((e) => {
      seen.push({ name: e.hookEventName, status: e.sessionStatus, dbStatus: manager.get('s1')?.status });
    });
    const event: HookEvent = {
      sessionId: 's1',
      claudeSessionId: null,
      hookEventName: 'PermissionRequest',
      toolName: 'Bash',
      toolInput: { command: 'ls' },
      payload: { tool_input: { command: 'ls' } },
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    manager.handleHookEvent('s1', event);
    expect(seen).toEqual([{ name: 'PermissionRequest', status: 'waiting', dbStatus: 'waiting' }]);

    off();
    manager.handleHookEvent('s1', { ...event, hookEventName: 'Stop' });
    expect(seen).toHaveLength(1);
  });

  it('a throwing hook listener does not break hook processing', () => {
    insertSession('s1', { status: 'active' });
    manager.onHookEvent(() => { throw new Error('boom'); });
    const result = manager.handleHookEvent('s1', {
      sessionId: 's1', claudeSessionId: null, hookEventName: 'Stop', toolName: null, toolInput: null,
      payload: {}, createdAt: '2026-01-01T00:00:00.000Z',
    });
    expect(result).toBe('claude');
    expect(manager.get('s1')?.status).toBe('idle');
  });

  it('skips sending for ids whose session has been deleted before flush', async () => {
    insertSession('s1');

    manager.broadcastSessionUpdate('s1');
    getDb().prepare('DELETE FROM sessions WHERE session_id = ?').run('s1');

    await tick();

    expect(sent.filter((m) => m.channel === 'session:updated')).toHaveLength(0);
  });

  it('persists detection for legacy sessions and lets an override be reset independently', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'mcode-project-session-'));
    try {
      const projectPath = await realpath(folder);
      insertSession('legacy', { cwd: folder });
      expect(manager.get('legacy')?.projectPath).toBeUndefined();

      await manager.setProject('legacy', '');
      await manager.detectSessionProjects(manager.list());
      await tick();
      expect(manager.get('legacy')).toMatchObject({ projectPath, projectOverride: '' });

      await rm(folder, { recursive: true });
      await manager.setProject('legacy', null);
      await manager.detectSessionProjects(manager.list());
      await tick();
      expect(manager.get('legacy')?.projectPath).toBe(projectPath);
      expect(manager.get('legacy')?.projectOverride).toBeUndefined();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it('rechecks project and ended status when clearing a project from an older board snapshot', () => {
    insertSession('match', { status: 'ended', project_path: '/work/mcode' });
    insertSession('moved', { status: 'ended', project_path: '/work/mcode', project_override: '/work/geo' });
    insertSession('unassigned', { status: 'ended', project_path: '/work/mcode', project_override: '' });
    insertSession('pending', { status: 'ended' });
    insertSession('resumed', { status: 'starting', project_path: '/work/mcode' });
    insertSession('newly-ended', { status: 'ended', project_path: '/work/mcode' });

    expect(manager.deleteBatch(['match', 'moved', 'unassigned', 'resumed'], '/work/mcode')).toEqual(['match']);
    expect(manager.deleteBatch(['unassigned', 'pending'], '')).toEqual(['unassigned']);
    expect(manager.list().map((session) => session.sessionId).sort()).toEqual(['moved', 'newly-ended', 'pending', 'resumed']);
  });
});

describe('SessionManager Claude transcript refresh coalescing', () => {
  let manager: SessionManager;
  let tempDir: string;
  const fakeWc = {
    send: vi.fn(),
    isDestroyed: () => false,
  };

  beforeAll(() => {
    resetDbForTest();
  });

  afterAll(() => {
    resetDbForTest();
  });

  beforeEach(async () => {
    truncateTestData(getDb());
    vi.useFakeTimers();
    fakeWc.send.mockReset();
    tempDir = await mkdtemp(join(tmpdir(), 'mcode-session-manager-'));
    const ptyStub = new EventEmitter() as unknown as IObservablePtyManager;
    const accountStub = {} as unknown as AccountService;
    const hookRuntime: HookRuntimeInfo = { state: 'ready', port: 1234, warning: null };
    manager = new SessionManager(
      ptyStub,
      () => fakeWc as unknown as Electron.WebContents,
      () => hookRuntime,
      accountStub,
    );
  });

  afterEach(async () => {
    manager.shutdownDetection();
    vi.useRealTimers();
    await rm(tempDir, { recursive: true, force: true });
  });

  it('coalesces repeated hook-triggered Claude transcript refreshes', async () => {
    // Real timers: schedule's setTimeout(0) + the refresher's real fs.stat
    // don't play nicely with vi.runAllTimersAsync under parallel load.
    vi.useRealTimers();

    const transcriptPath = join(tempDir, 'claude.jsonl');
    await writeFile(transcriptPath, '{"message":{"model":"claude-sonnet-4-5"}}\n');
    const updateSpy = vi
      .spyOn(manager, 'updateModelFromTranscript')
      .mockResolvedValue(undefined);
    const refresher = (manager as unknown as {
      transcriptRefresher: { schedule(sessionId: string, path: string, delay: number): void };
    }).transcriptRefresher;

    refresher.schedule('s1', transcriptPath, 0);
    refresher.schedule('s1', transcriptPath, 0);
    refresher.schedule('s1', transcriptPath, 0);

    await vi.waitFor(() => expect(updateSpy).toHaveBeenCalledTimes(1));
    expect(updateSpy).toHaveBeenCalledWith('s1', transcriptPath);
  });

  // Note: the "skips rereading an unchanged transcript" freshness-cache test
  // lives in claude-transcript-refresher.test.ts now — the cache survives only
  // within an in-flight burst, which is awkward to exercise through
  // SessionManager's coarser scheduling surface.
});

/**
 * Codex emits its thread id as `session_id` in every hook event (the hook
 * server lands it on event.claudeSessionId). handleHookEvent must persist it to
 * the codex_thread_id column so the session is resumable — the deterministic
 * replacement for the flaky sqlite-poll heuristic.
 */
describe('SessionManager Codex thread id capture from hook', () => {
  let manager: SessionManager;
  const fakeWc = { send: vi.fn(), isDestroyed: () => false };

  beforeAll(() => resetDbForTest());
  afterAll(() => resetDbForTest());

  beforeEach(() => {
    truncateTestData(getDb());
    fakeWc.send.mockReset();
    const ptyStub = new EventEmitter() as unknown as IObservablePtyManager;
    const accountStub = {} as unknown as AccountService;
    const hookRuntime: HookRuntimeInfo = { state: 'ready', port: 1234, warning: null };
    manager = new SessionManager(
      ptyStub,
      () => fakeWc as unknown as Electron.WebContents,
      () => hookRuntime,
      accountStub,
    );
  });

  function codexStartEvent(threadId: string): HookEvent {
    return {
      sessionId: 'cdx',
      claudeSessionId: threadId,
      hookEventName: 'SessionStart',
      sessionStatus: null,
      toolName: null,
      toolInput: null,
      payload: { session_id: threadId, hook_event_name: 'SessionStart' },
      createdAt: '2026-01-01T00:00:00.000Z',
    };
  }

  function readThreadId(sessionId: string): string | null {
    const row = getDb()
      .prepare('SELECT codex_thread_id FROM sessions WHERE session_id = ?')
      .get(sessionId) as { codex_thread_id: string | null } | undefined;
    return row?.codex_thread_id ?? null;
  }

  it('records codex_thread_id from the SessionStart hook session_id', () => {
    insertSession('cdx', { session_type: 'codex', codex_thread_id: null });

    const type = manager.handleHookEvent('cdx', codexStartEvent('019e8fee-thread'));

    expect(type).toBe('codex');
    expect(readThreadId('cdx')).toBe('019e8fee-thread');
  });

  it('does not overwrite an already-recorded codex_thread_id', () => {
    insertSession('cdx', { session_type: 'codex', codex_thread_id: 'first-thread' });

    manager.handleHookEvent('cdx', codexStartEvent('second-thread'));

    expect(readThreadId('cdx')).toBe('first-thread');
  });

  it('does not route the codex thread id into the claude column', () => {
    insertSession('cdx', { session_type: 'codex', codex_thread_id: null });

    manager.handleHookEvent('cdx', codexStartEvent('019e8fee-thread'));

    const row = getDb()
      .prepare('SELECT claude_session_id FROM sessions WHERE session_id = ?')
      .get('cdx') as { claude_session_id: string | null };
    expect(row.claude_session_id).toBeNull();
  });
});

/**
 * The activity line: handleHookEvent summarises the tool call into a short
 * { verb, target, state } and persists only that (never the tool input).
 */
describe('SessionManager activity line from hooks', () => {
  let manager: SessionManager;
  const fakeWc = { send: vi.fn(), isDestroyed: () => false };

  beforeAll(() => resetDbForTest());
  afterAll(() => resetDbForTest());

  beforeEach(() => {
    truncateTestData(getDb());
    const ptyStub = new EventEmitter() as unknown as IObservablePtyManager;
    const accountStub = {} as unknown as AccountService;
    const hookRuntime: HookRuntimeInfo = { state: 'ready', port: 1234, warning: null };
    manager = new SessionManager(
      ptyStub,
      () => fakeWc as unknown as Electron.WebContents,
      () => hookRuntime,
      accountStub,
    );
    insertSession('act', { cwd: '/repo' });
  });

  function hook(
    hookEventName: string,
    toolName: string | null = null,
    toolInput: Record<string, unknown> | null = null,
    payload: Record<string, unknown> = {},
  ): void {
    manager.handleHookEvent('act', {
      sessionId: 'act',
      claudeSessionId: null,
      hookEventName,
      toolName,
      toolInput,
      payload: { hook_event_name: hookEventName, ...payload },
      createdAt: new Date().toISOString(),
    });
  }

  function storedActivity(): string | null {
    const row = getDb()
      .prepare('SELECT last_activity FROM sessions WHERE session_id = ?')
      .get('act') as { last_activity: string | null };
    return row.last_activity;
  }

  it('keeps a Claude question waiting across background tool hooks until the parent answers', () => {
    const question = 'AskUserQuestion';
    const subagent = { agent_id: 'background-agent' };
    hook('PreToolUse', question, { questions: [{ question: 'Which option?' }] });
    hook('PreToolUse', 'Bash', { command: 'ls' }, subagent);
    expect(manager.get('act')?.lastTool).toBe(question);

    hook('PermissionRequest', question);
    hook('Notification', null, null, { notification_type: 'permission_prompt' });
    for (const event of ['PreToolUse', 'PostToolUse', 'PostToolUseFailure']) {
      hook(event, 'Bash', { command: 'ls' }, subagent);
      expect(manager.get('act')).toMatchObject({
        status: 'waiting', attentionLevel: 'action', lastTool: question,
        lastActivity: { verb: 'Ask', target: 'Which option?' },
      });
    }

    hook('PostToolUse', question);
    expect(manager.get('act')).toMatchObject({ status: 'active', attentionLevel: 'none' });
    hook('Stop');
    expect(manager.get('act')).toMatchObject({ status: 'idle', attentionReason: 'Finished — awaiting input' });
  });

  it('preserves a detected choice menu through a subagent permission round trip', () => {
    const subagent = { agent_id: 'background-agent' };
    manager.updateStatusWithAttention('act', 'waiting', 'action', USER_CHOICE_MENU_REASON);
    hook('PermissionRequest', 'Bash', { command: 'ls' }, subagent);
    hook('PostToolUse', 'Bash', { command: 'ls' }, subagent);
    expect(manager.get('act')).toMatchObject({
      status: 'waiting', attentionLevel: 'action', attentionReason: USER_CHOICE_MENU_REASON,
    });

    hook('UserPromptSubmit');
    expect(manager.get('act')).toMatchObject({ status: 'active', attentionLevel: 'none' });
  });

  it.each(['single', 'all'] as const)('keeps a detected choice menu after clearing %s attention', (scope) => {
    manager.updateStatusWithAttention('act', 'waiting', 'action', USER_CHOICE_MENU_REASON);
    if (scope === 'single') manager.clearAttention('act');
    else manager.clearAllAttention();

    expect(manager.get('act')).toMatchObject({ status: 'waiting', attentionLevel: 'none' });
    hook('Notification');
    hook('PreToolUse', 'Bash', { command: 'ls' }, { agent_id: 'background-agent' });
    expect(manager.get('act')).toMatchObject({
      status: 'waiting', attentionLevel: 'none', attentionReason: USER_CHOICE_MENU_REASON,
    });

    hook('PostToolUse', 'AskUserQuestion');
    expect(manager.get('act')).toMatchObject({ status: 'active', attentionLevel: 'none' });
    expect(manager.get('act')?.attentionReason).toBeNull();
  });

  it('clears a waiting question when Claude reports its failure', () => {
    hook('PreToolUse', 'AskUserQuestion');
    hook('PermissionRequest', 'AskUserQuestion');
    hook('PostToolUseFailure', 'AskUserQuestion');
    expect(manager.get('act')).toMatchObject({ status: 'active', attentionLevel: 'none' });
    hook('Stop');
    expect(manager.get('act')).toMatchObject({ status: 'idle', attentionReason: 'Finished — awaiting input' });
  });

  it('finishes the turn when a question tool fails before the menu opens', () => {
    hook('PreToolUse', 'AskUserQuestion');
    hook('PostToolUseFailure', 'AskUserQuestion');
    hook('Stop');
    expect(manager.get('act')).toMatchObject({ status: 'idle', attentionReason: 'Finished — awaiting input' });
  });

  it('clears the choice when a queued response marks the session active before the completion hook', () => {
    manager.updateStatusWithAttention('act', 'waiting', 'action', USER_CHOICE_MENU_REASON);
    manager.clearAttention('act');
    manager.updateStatus('act', 'active');
    hook('PostToolUse', 'ExitPlanMode');
    expect(manager.get('act')).toMatchObject({ status: 'active', attentionLevel: 'none', attentionReason: null });
    hook('Stop');
    expect(manager.get('act')).toMatchObject({ status: 'idle', attentionReason: 'Finished — awaiting input' });
  });

  it('surfaces a subagent permission request and resumes after its tool runs', () => {
    const subagent = { agent_id: 'background-agent' };
    hook('PreToolUse', 'Bash', { command: 'ls' }, subagent);
    hook('PermissionRequest', 'Bash', { command: 'ls' }, subagent);
    expect(manager.get('act')).toMatchObject({
      status: 'waiting', attentionLevel: 'action', attentionReason: 'Permission needed: Bash',
    });

    hook('PostToolUse', 'Bash', { command: 'ls' }, subagent);
    expect(manager.get('act')).toMatchObject({ status: 'active', attentionLevel: 'none' });
  });

  it('runs → done → settled on Stop', () => {
    hook('PreToolUse', 'Bash', { command: 'pnpm test partner' });
    expect(manager.get('act')!.lastActivity).toEqual({ verb: 'Run', target: 'pnpm test partner', state: 'running' });
    expect(manager.get('act')!.lastTool).toBe('Bash');

    hook('PostToolUse', 'Bash', { command: 'pnpm test partner' });
    expect(manager.get('act')!.lastActivity!.state).toBe('done');

    hook('PreToolUse', 'Read', { file_path: '/repo/src/a.ts' });
    hook('Stop');
    expect(manager.get('act')!.lastActivity).toEqual({ verb: 'Read', target: 'src/a.ts', state: 'done' });
  });

  it('marks a failed tool as failed', () => {
    hook('PreToolUse', 'Bash', { command: 'pnpm build' });
    hook('PostToolUseFailure', 'Bash', { command: 'pnpm build' }, { error: 'exit 1' });
    expect(manager.get('act')!.lastActivity).toEqual({ verb: 'Run', target: 'pnpm build', state: 'failed' });
  });

  it('relativises paths against the cwd the agent reports (e.g. its worktree)', () => {
    hook('PreToolUse', 'Edit', { file_path: '/repo/.claude/worktrees/w1/src/b.ts' }, { cwd: '/repo/.claude/worktrees/w1' });
    expect(manager.get('act')!.lastActivity!.target).toBe('src/b.ts');
  });

  it('still names the file when the hook server truncated an oversized tool input', () => {
    // hook-server replaces inputs above HOOK_TOOL_INPUT_MAX_BYTES with a stub;
    // the payload keeps what the agent sent, and big edits are the common case.
    const fullInput = { file_path: '/repo/src/big.ts', old_string: 'a'.repeat(5000), new_string: 'b'.repeat(5000) };
    hook('PreToolUse', 'Edit', { _truncated: true, _originalLength: 10_060 }, { tool_input: fullInput });
    expect(manager.get('act')!.lastActivity).toEqual({ verb: 'Edit', target: 'src/big.ts', state: 'running' });
    expect(storedActivity()).not.toContain('aaaa');
  });

  it('clears on a new user prompt', () => {
    hook('PreToolUse', 'Bash', { command: 'ls' });
    hook('UserPromptSubmit');
    expect(manager.get('act')!.lastActivity).toBeNull();
    expect(storedActivity()).toBeNull();
  });

  it('stores only the bounded summary, never the tool input', () => {
    hook('PreToolUse', 'Write', { file_path: '/repo/notes.md', content: 'TOP-SECRET-BODY' });
    const raw = storedActivity()!;
    expect(raw).not.toContain('TOP-SECRET-BODY');
    expect(JSON.parse(raw)).toEqual({ verb: 'Edit', target: 'notes.md', state: 'running' });
  });
});


describe('SessionManager terminal title auto-label', () => {
  let manager: SessionManager;
  let pty: EventEmitter;
  const label = (id: string): string | undefined => manager.get(id)?.label;

  beforeAll(() => {
    resetDbForTest();
  });

  afterAll(() => {
    resetDbForTest();
  });

  beforeEach(() => {
    truncateTestData(getDb());
    pty = new EventEmitter();
    const hookRuntime: HookRuntimeInfo = { state: 'ready', port: 1234, warning: null };
    manager = new SessionManager(
      pty as unknown as IObservablePtyManager,
      () => null,
      () => hookRuntime,
      {} as unknown as AccountService,
    );
  });

  afterEach(() => {
    manager.shutdownDetection();
  });

  it('updates the label from an OSC title in PTY output, without any renderer', () => {
    insertSession('c1', { session_type: 'claude' });
    pty.emit('pty.data', 'c1', 'output\x1b]0;\u2810 fix-auth-bug\x07more');
    expect(label('c1')).toBe('\u2733 fix-auth-bug');
  });

  it('handles a title split across PTY chunks', () => {
    insertSession('c1', { session_type: 'claude' });
    pty.emit('pty.data', 'c1', '\x1b]0;\u2733 spl');
    expect(label('c1')).toBe('test-c1');
    pty.emit('pty.data', 'c1', 'it\x1b\\');
    expect(label('c1')).toBe('\u2733 split');
  });

  it('applies agent icon normalization for non-Claude agents', () => {
    insertSession('x1', { session_type: 'codex' });
    pty.emit('pty.data', 'x1', '\x1b]2;codex task\x07');
    expect(label('x1')).toBe('\u2742 codex task');
  });

  it('applies raw titles to plain terminal sessions', () => {
    insertSession('t1', { session_type: 'terminal' });
    pty.emit('pty.data', 't1', '\x1b]0;user@host: ~/src\x07');
    expect(label('t1')).toBe('user@host: ~/src');
  });

  it('does not overwrite a user-set label', () => {
    insertSession('c1', { session_type: 'claude', label: 'Mine', label_source: 'user' });
    pty.emit('pty.data', 'c1', '\x1b]0;\u2733 auto\x07');
    expect(label('c1')).toBe('Mine');
  });

  it('applies the throttled trailing title when the PTY exits', () => {
    insertSession('c1', { session_type: 'claude' });
    pty.emit('pty.data', 'c1', '\x1b]0;\u2733 first\x07');
    pty.emit('pty.data', 'c1', '\x1b]0;\u2733 second\x07');
    expect(label('c1')).toBe('\u2733 first');
    pty.emit('pty.exit', 'c1', 0);
    expect(label('c1')).toBe('\u2733 second');
  });
});
