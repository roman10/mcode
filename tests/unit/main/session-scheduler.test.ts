import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb, resetDbForTest } from '../../../src/main/db';
import { SessionManager } from '../../../src/main/session/session-manager';
import { SessionScheduler, buildScheduledPrompt } from '../../../src/main/session/session-scheduler';
import { hasActiveAgentSessions } from '../../../src/main/session/session-repository';
import { TaskQueue } from '../../../src/main/task-queue';
import { USER_CHOICE_MENU_REASON } from '../../../src/shared/constants';
import type { AccountService } from '../../../src/main/accounts';
import type { IObservablePtyManager } from '../../../src/shared/pty-manager-interface';
import type { HookEvent, HookRuntimeInfo, SessionInfo } from '../../../src/shared/types';
import { truncateTestData } from '../db-helpers';

vi.mock('../../../src/main/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const NOW = new Date('2026-12-23T10:00:00.000Z');
const HOUR = 3_600_000;
const inOneHour = new Date(NOW.getTime() + HOUR).toISOString();

interface FakePty extends EventEmitter {
  spawn: ReturnType<typeof vi.fn>;
  write: ReturnType<typeof vi.fn>;
  buffer: string;
  lastDataAt: number;
}

let pty: FakePty;
let hookState: HookRuntimeInfo['state'];
let pendingPermissionTools: string[];
let updates: SessionInfo[];
let manager: SessionManager;
let queue: TaskQueue;
let scheduler: SessionScheduler;

function build(): void {
  const wc = {
    isDestroyed: () => false,
    send: (channel: string, payload: unknown) => {
      if (channel === 'session:updated') updates.push(payload as SessionInfo);
    },
  } as unknown as Electron.WebContents;
  const runtime = (): HookRuntimeInfo => ({ state: hookState, port: 1234, warning: null });
  manager = new SessionManager(
    pty as unknown as IObservablePtyManager,
    () => wc,
    runtime,
    { getSessionEnv: () => ({}) } as unknown as AccountService,
  );
  queue = new TaskQueue(manager, pty as unknown as IObservablePtyManager, runtime, () => wc);
  scheduler = new SessionScheduler(manager, queue, runtime, () => pendingPermissionTools);
}

function insert(id: string, overrides: Record<string, unknown> = {}): void {
  const row: Record<string, unknown> = {
    session_id: id, label: id, cwd: '/tmp/test', status: 'idle', started_at: '2026-12-01T00:00:00.000Z',
    session_type: 'claude', hook_mode: 'live', claude_session_id: `claude-${id}`, command: 'claude', is_test: 1,
    ...overrides,
  };
  const cols = Object.keys(row);
  getDb().prepare(`INSERT INTO sessions (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...Object.values(row));
}

const get = (id: string): SessionInfo => manager.get(id)!;
const tasks = (id: string) => queue.list({ targetSessionId: id });

function hook(id: string, hookEventName: string, toolName: string | null = null): void {
  manager.handleHookEvent(id, {
    sessionId: id, claudeSessionId: null, hookEventName, toolName, toolInput: null,
    createdAt: new Date().toISOString(), payload: {},
  } as HookEvent);
}

/** Moves the clock past the schedule and runs one scheduler tick. */
function becomeDue(ms = HOUR): void {
  vi.setSystemTime(Date.now() + ms);
  scheduler.fireDue();
}

beforeAll(() => resetDbForTest());
afterAll(() => resetDbForTest());

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  truncateTestData(getDb());
  hookState = 'ready';
  pendingPermissionTools = [];
  updates = [];
  pty = Object.assign(new EventEmitter(), {
    spawn: vi.fn(),
    write: vi.fn(),
    kill: vi.fn(async () => {}),
    getInfo: () => null,
    getLastDataAt: () => pty.lastDataAt,
    getReplayDataTail: () => pty.buffer,
    getReplayData: () => pty.buffer,
    buffer: '',
    lastDataAt: 0,
  }) as FakePty;
  build();
});

afterEach(() => {
  scheduler.stop();
  queue.stop();
  manager.shutdownDetection();
  vi.useRealTimers();
});

describe('SessionScheduler.set', () => {
  it('stores the time in UTC, returns the session and broadcasts it', async () => {
    insert('s1');
    const result = scheduler.set('s1', { at: '2026-12-24T09:00:00-08:00', prompt: ' go ', note: 'canary' }, 'agent');
    expect(result.schedule).toEqual({ at: '2026-12-24T17:00:00.000Z', prompt: 'go', note: 'canary', setBy: 'agent' });
    await vi.advanceTimersByTimeAsync(1);
    expect(updates.at(-1)?.schedule).toEqual(result.schedule);
  });

  it('replaces an existing schedule', () => {
    insert('s1');
    scheduler.set('s1', { at: inOneHour, prompt: 'first', note: 'n' }, 'agent');
    const { schedule } = scheduler.set('s1', { at: '2026-12-25T00:00:00Z', prompt: '  ' }, 'user');
    expect(schedule).toEqual({ at: '2026-12-25T00:00:00.000Z', prompt: null, note: null, setBy: 'user' });
  });

  it.each([['2026-12-23T10:00:00Z', /future/], ['2026-12-24T10:00:00', /offset/]])('refuses the time %s', (at, error) => {
    insert('s1');
    expect(() => scheduler.set('s1', { at }, 'user')).toThrow(error);
    expect(get('s1').schedule).toBeNull();
  });

  it('refuses an unknown session', () => {
    expect(() => scheduler.set('nope', { at: inOneHour }, 'user')).toThrow(/not found/i);
  });

  it('refuses a session at a prompt', () => {
    insert('waiting', { status: 'waiting', attention_level: 'action', attention_reason: 'Permission needed: Bash' });
    insert('held', { status: 'active' });
    insert('detached', { status: 'detached', pre_detach_status: 'waiting' });
    expect(() => scheduler.set('waiting', { at: inOneHour }, 'user')).toThrow(/answer/i);
    expect(() => scheduler.set('detached', { at: inOneHour }, 'user')).toThrow(/answer/i);
    pendingPermissionTools = ['Bash'];
    expect(() => scheduler.set('held', { at: inOneHour }, 'user')).toThrow(/answer/i);
  });

  it('lets an agent park itself when the approved prompt was for the schedule tool', () => {
    const tool = 'mcp__mcode__session_schedule';
    insert('s1', { status: 'waiting', last_tool: tool, attention_level: 'action', attention_reason: `Permission needed: ${tool}` });
    pendingPermissionTools = [tool, 'Bash'];
    expect(() => scheduler.set('s1', { at: inOneHour }, 'agent')).toThrow(/answer/i);
    pendingPermissionTools = [tool];
    expect(() => scheduler.set('s1', { at: inOneHour }, 'user')).toThrow(/answer/i);
    expect(scheduler.set('s1', { at: inOneHour }, 'agent').schedule).not.toBeNull();
  });

  it.each(['starting', 'active', 'idle', 'detached', 'ended'])('accepts a prompt for a session that is %s', (status) => {
    insert('s1', { status });
    expect(scheduler.set('s1', { at: inOneHour, prompt: 'go' }, 'user').schedule?.prompt).toBe('go');
    expect(get('s1').status).toBe(status);
    expect(pty.spawn).not.toHaveBeenCalled();
  });

  it.each([
    ['terminal', { session_type: 'terminal', hook_mode: 'fallback', status: 'active' }],
    ['no live hooks', { hook_mode: 'fallback' }],
    ['ended without identity', { status: 'ended', claude_session_id: null }],
    ['ended Antigravity', { status: 'ended', session_type: 'agy', claude_session_id: null }],
  ])('%s: refuses a prompt but accepts a reminder', (_name, overrides) => {
    insert('s1', overrides);
    expect(() => scheduler.set('s1', { at: inOneHour, prompt: 'go' }, 'user')).toThrow(/reminder/i);
    expect(scheduler.set('s1', { at: inOneHour }, 'user').schedule?.prompt).toBeNull();
  });

  it('clears "finished" attention', () => {
    insert('s1', { attention_level: 'action', attention_reason: 'Finished — awaiting input' });
    expect(scheduler.set('s1', { at: inOneHour }, 'user')).toMatchObject({ attentionLevel: 'none', attentionReason: null });
  });

  it('cancels, and refuses to run a schedule that does not exist', () => {
    insert('s1');
    scheduler.set('s1', { at: inOneHour }, 'user');
    expect(scheduler.cancel('s1').schedule).toBeNull();
    expect(scheduler.cancel('s1').schedule).toBeNull();
    expect(() => scheduler.runNow('s1')).toThrow(/no schedule/i);
    expect(() => scheduler.cancel('nope')).toThrow(/not found/i);
  });
});

describe('SessionScheduler firing', () => {
  it('leaves a schedule alone until it is due', () => {
    insert('s1');
    scheduler.set('s1', { at: inOneHour }, 'user');
    becomeDue(HOUR - 1);
    expect(get('s1').schedule).not.toBeNull();
    becomeDue(1);
    expect(get('s1').schedule).toBeNull();
  });

  it('queues the prompt once and clears the schedule', () => {
    insert('s1', { status: 'active' });
    scheduler.set('s1', { at: inOneHour, prompt: 'compare the canary' }, 'agent');
    becomeDue();
    scheduler.fireDue();
    expect(get('s1')).toMatchObject({ schedule: null, attentionLevel: 'none' });
    expect(tasks('s1')).toHaveLength(1);
    expect(tasks('s1')[0]).toMatchObject({ status: 'pending', cwd: '/tmp/test' });
    expect(tasks('s1')[0].prompt).toMatch(/^\[Scheduled .*\]\n\ncompare the canary$/);
  });

  it('keeps the schedule and inserts no task when the transaction fails', () => {
    insert('s1', { status: 'active' });
    scheduler.set('s1', { at: inOneHour, prompt: 'go' }, 'user');
    const input = { prompt: 'go', cwd: '/tmp', targetSessionId: 's1' };
    expect(() => queue.create(input, () => {
      getDb().prepare('UPDATE sessions SET schedule_at = NULL').run();
      throw new Error('boom');
    })).toThrow('boom');
    expect(tasks('s1')).toHaveLength(0);
    expect(get('s1').schedule).not.toBeNull();
  });

  it('does not report a failure for an error after the prompt was queued', () => {
    insert('s1', { status: 'active' });
    scheduler.set('s1', { at: inOneHour, prompt: 'go' }, 'user');
    const create = queue.create.bind(queue);
    vi.spyOn(queue, 'create').mockImplementation((...args) => {
      create(...args);
      throw new Error('dispatch failed');
    });
    becomeDue();
    expect(get('s1')).toMatchObject({ schedule: null, attentionLevel: 'none' });
    expect(tasks('s1')).toHaveLength(1);
  });

  it('resumes an ended session before queueing', () => {
    insert('s1', { status: 'ended' });
    scheduler.set('s1', { at: inOneHour, prompt: 'go' }, 'user');
    becomeDue();
    expect(pty.spawn).toHaveBeenCalledTimes(1);
    expect(get('s1')).toMatchObject({ status: 'starting', schedule: null });
    expect(tasks('s1')).toHaveLength(1);
  });

  it('raises attention once when the session cannot be resumed', () => {
    insert('s1', { status: 'ended' });
    scheduler.set('s1', { at: inOneHour, prompt: 'go' }, 'user');
    pty.spawn.mockImplementation(() => { throw new Error('no such command'); });
    becomeDue();
    scheduler.fireDue();
    expect(pty.spawn).toHaveBeenCalledTimes(1);
    expect(get('s1')).toMatchObject({ status: 'ended', schedule: null, attentionLevel: 'action' });
    expect(get('s1').attentionReason).toMatch(/not sent.*no such command.*Failed tasks/);
    expect(tasks('s1')).toEqual([expect.objectContaining({ status: 'failed', prompt: 'go', error: 'no such command' })]);
  });

  it('waits for hooks that are still initializing, and gives up when they failed', () => {
    insert('s1', { status: 'active' });
    scheduler.set('s1', { at: inOneHour, prompt: 'go' }, 'user');
    hookState = 'initializing';
    becomeDue();
    expect(get('s1').schedule).not.toBeNull();
    hookState = 'degraded';
    scheduler.fireDue();
    expect(get('s1')).toMatchObject({ schedule: null, attentionLevel: 'action' });
    expect(tasks('s1')).toEqual([expect.objectContaining({ status: 'failed', prompt: 'go' })]);
  });

  it.each(['detached', 'starting', 'waiting'])('retries while the session is %s', (status) => {
    insert('s1');
    scheduler.set('s1', { at: inOneHour }, 'user');
    getDb().prepare('UPDATE sessions SET status = ?, attention_reason = ?').run(status, USER_CHOICE_MENU_REASON);
    becomeDue();
    expect(get('s1').schedule).not.toBeNull();
    expect(get('s1').attentionReason).toBe(USER_CHOICE_MENU_REASON);
    expect(() => scheduler.runNow('s1')).toThrow();
    getDb().prepare("UPDATE sessions SET status = 'idle'").run();
    scheduler.fireDue();
    expect(get('s1')).toMatchObject({ schedule: null, attentionLevel: 'action' });
  });

  it.each([['idle', 'claude'], ['ended', 'claude'], ['active', 'terminal']])(
    'raises the reminder on a session that is %s (%s)', (status, type) => {
      insert('s1', { status, session_type: type });
      insert('s2', { status, session_type: type });
      scheduler.set('s1', { at: inOneHour, note: 'send the email' }, 'user');
      scheduler.set('s2', { at: inOneHour }, 'user');
      becomeDue();
      expect(get('s1')).toMatchObject({ schedule: null, status, attentionLevel: 'action', attentionReason: 'Scheduled time reached: send the email' });
      expect(get('s2').attentionReason).toBe('Scheduled time reached');
      expect(tasks('s1')).toHaveLength(0);
    });

  it('catches up on start and keeps polling until stopped', () => {
    insert('s1');
    insert('s2');
    scheduler.set('s1', { at: inOneHour }, 'user');
    scheduler.set('s2', { at: new Date(NOW.getTime() + 2 * HOUR).toISOString() }, 'user');
    vi.setSystemTime(NOW.getTime() + HOUR);
    scheduler.start();
    expect(get('s1').schedule).toBeNull();
    vi.setSystemTime(NOW.getTime() + 2 * HOUR);
    vi.advanceTimersByTime(2000);
    expect(get('s2').schedule).toBeNull();
  });

  it('runNow fires early', () => {
    insert('s1', { status: 'active' });
    scheduler.set('s1', { at: inOneHour, prompt: 'go' }, 'user');
    expect(scheduler.runNow('s1').schedule).toBeNull();
    expect(tasks('s1')[0].prompt).toMatch(/early/);
  });

  it('runNow reports a failure and leaves the schedule as it was', () => {
    insert('s1', { status: 'ended' });
    const { schedule } = scheduler.set('s1', { at: inOneHour, prompt: 'go', note: 'n' }, 'user');
    hookState = 'degraded';
    expect(() => scheduler.runNow('s1')).toThrow(/live hook mode/);
    expect(pty.spawn).not.toHaveBeenCalled();
    hookState = 'ready';
    pty.spawn.mockImplementation(() => { throw new Error('no such command'); });
    expect(() => scheduler.runNow('s1')).toThrow(/no such command/);
    expect(get('s1')).toMatchObject({ schedule, attentionLevel: 'none' });
    expect(tasks('s1')).toHaveLength(0);
  });
});

describe('buildScheduledPrompt', () => {
  const at = '2026-12-23T10:00:00.000Z';
  const after = (minutes: number) => new Date(Date.parse(at) + minutes * 60_000);
  it('states the planned time, and lateness only when meaningful', () => {
    expect(buildScheduledPrompt({ at, prompt: 'go' }, after(0.5))).toMatch(/^\[Scheduled by mcode for \d{4}-\d\d-\d\d \d\d:\d\d UTC[+-]\d\d:\d\d\]\n\ngo$/);
    expect(buildScheduledPrompt({ at, prompt: 'go' }, after(192))).toContain(', sent 3h 12m late]');
    expect(buildScheduledPrompt({ at, prompt: 'go' }, after(5))).toContain(', sent 5m late]');
    expect(buildScheduledPrompt({ at, prompt: 'go' }, after(60 * 50))).toContain(', sent 2d 2h late]');
  });
  it('leaves slash commands usable, but not file paths', () => {
    expect(buildScheduledPrompt({ at, prompt: '/compact keep the plan' }, after(0))).toBe('/compact keep the plan');
    expect(buildScheduledPrompt({ at, prompt: '/tmp/log.txt has errors' }, after(0))).toMatch(/^\[Scheduled/);
  });
});

describe('a schedule and the rest of the session lifecycle', () => {
  const schedule = (id: string) => scheduler.set(id, { at: inOneHour, prompt: null }, 'user');

  it('a finished turn raises no attention (hooks)', () => {
    insert('s1', { status: 'active' });
    schedule('s1');
    hook('s1', 'Stop');
    expect(get('s1')).toMatchObject({ status: 'idle', attentionLevel: 'none' });
  });

  it('a permission prompt still raises attention, which goes when the turn ends', () => {
    insert('s1', { status: 'active' });
    schedule('s1');
    hook('s1', 'PermissionRequest', 'Bash');
    expect(get('s1')).toMatchObject({ status: 'waiting', attentionLevel: 'action' });
    hook('s1', 'Stop');
    expect(get('s1')).toMatchObject({ status: 'idle', attentionLevel: 'none', attentionReason: null });
  });

  it.each(['active', 'waiting'])('a finished turn raises no attention (polling, from %s)', (status) => {
    insert('s1', { status: 'active' });
    schedule('s1');
    if (status === 'waiting') hook('s1', 'PermissionRequest', 'Bash');
    pty.buffer = '\n❯ \n';
    pty.lastDataAt = Date.now() - 60_000;
    manager.pollSessionStates();
    expect(get('s1')).toMatchObject({ status: 'idle', attentionLevel: 'none' });
  });

  it('a user message keeps the schedule', () => {
    insert('s1');
    schedule('s1');
    hook('s1', 'UserPromptSubmit');
    expect(get('s1')).toMatchObject({ status: 'active' });
    expect(get('s1').schedule).not.toBeNull();
  });

  it('a kill cancels the schedule; an exit, quit or lost broker does not', async () => {
    for (const id of ['kill', 'exit', 'quit']) {
      insert(id);
      schedule(id);
    }
    await manager.kill('kill');
    manager.updateStatus('exit', 'ended');
    manager.detachAllActive();
    manager.reconcileDetachedSessions([]);
    expect(get('kill').schedule).toBeNull();
    expect(get('exit')).toMatchObject({ status: 'ended' });
    expect(get('exit').schedule).not.toBeNull();
    expect(get('quit')).toMatchObject({ status: 'ended' });
    expect(get('quit').schedule).not.toBeNull();
  });

  it('bulk deletes skip scheduled sessions, a single delete does not', () => {
    for (const id of ['parked', 'done']) insert(id, { status: 'ended', claude_session_id: null });
    schedule('parked');
    expect(manager.deleteBatch(['parked'])).toEqual([]);
    expect(manager.deleteAllEndedTest()).toEqual(['done']);
    expect(manager.deleteAllEnded()).toEqual([]);
    expect(manager.deleteEmptyEnded()).toBe(0);
    manager.delete('parked');
    expect(manager.get('parked')).toBeNull();
  });

  it('"clear all" and the launch cleanup keep an ended session whose reminder was not seen yet', () => {
    insert('s1', { status: 'ended', claude_session_id: null });
    schedule('s1');
    becomeDue();
    expect(manager.deleteAllEnded()).toEqual([]);
    expect(manager.deleteEmptyEnded()).toBe(0);
    expect(manager.deleteBatch(['s1'])).toEqual([]);
    manager.clearAttention('s1');
    expect(manager.deleteAllEnded()).toEqual(['s1']);
  });

  it('auto-delete of an empty ended session skips a scheduled one', () => {
    for (const id of ['parked', 'empty']) insert(id, { claude_session_id: null });
    schedule('parked');
    manager.updateStatus('parked', 'ended');
    manager.updateStatus('empty', 'ended');
    vi.advanceTimersByTime(1000);
    expect(manager.get('parked')).not.toBeNull();
    expect(manager.get('empty')).toBeNull();
  });

  it('auto-close skips a scheduled session', () => {
    queue.start();
    for (const id of ['parked', 'drained']) insert(id, { status: 'active', auto_close: 1 });
    schedule('parked');
    manager.updateStatus('parked', 'idle');
    manager.updateStatus('drained', 'idle');
    vi.advanceTimersByTime(1000);
    expect(get('parked').status).toBe('idle');
    expect(get('drained').status).toBe('ended');
  });

  it('an idle scheduled session does not count as work that keeps the Mac awake', () => {
    insert('s1', { status: 'idle' });
    expect(hasActiveAgentSessions()).toBe(true);
    schedule('s1');
    expect(hasActiveAgentSessions()).toBe(false);
    hook('s1', 'UserPromptSubmit');
    expect(hasActiveAgentSessions()).toBe(true);
  });
});

const RESUME_MENU = 'Resume\n❯ 1. Resume from summary (recommended)\n  2. Resume full session as-is\n';
const CLAUDE_PROMPT = '\n❯ \n  ? for shortcuts\n';

/** New terminal output, already settled. */
function output(id: string, data: string): void {
  pty.buffer += data;
  pty.lastDataAt = Date.now() - 1000;
  pty.emit('pty.data', id, data);
}
/** The callbacks SessionManager passed for the latest spawned process. */
const spawned = (): { onFirstData(): void; onExit(code: number): void } => pty.spawn.mock.lastCall![0];
const tick = (ms = 2100): void => { vi.advanceTimersByTime(ms); };
const written = (): string => pty.write.mock.calls.map((call) => call[1]).join('');

describe('delivering a prompt to a resumed session', () => {
  function resumeBySchedule(overrides: Record<string, unknown> = {}): void {
    queue.start();
    insert('s1', { status: 'ended', ...overrides });
    scheduler.set('s1', { at: inOneHour, prompt: 'go' }, 'user');
    becomeDue();
    spawned().onFirstData();
  }

  it('never types into the resume menu, and sends the prompt once it is answered', () => {
    resumeBySchedule();
    output('s1', RESUME_MENU);
    tick();
    expect(pty.write).not.toHaveBeenCalled();
    expect(get('s1')).toMatchObject({ status: 'waiting', attentionLevel: 'action', attentionReason: USER_CHOICE_MENU_REASON });
    expect(tasks('s1')[0].status).toBe('pending');

    hook('s1', 'SessionStart');
    tick();
    expect(pty.write).not.toHaveBeenCalled();
    output('s1', CLAUDE_PROMPT);
    tick();
    expect(written()).toMatch(/go\x1b\[201~\r$/);
    expect(get('s1')).toMatchObject({ status: 'active', attentionLevel: 'none' });
  });

  it('waits past the first output for the agent prompt', () => {
    resumeBySchedule();
    output('s1', 'Loading conversation…');
    tick(10_000);
    expect(pty.write).not.toHaveBeenCalled();
    output('s1', CLAUDE_PROMPT);
    tick();
    expect(written()).toContain('go');
  });

  it.each([
    ['claude', { claude_session_id: 'c' }],
    ['codex', { session_type: 'codex', codex_thread_id: 't', claude_session_id: null }],
    ['copilot', { session_type: 'copilot', copilot_session_id: 'c', claude_session_id: null }],
  ])('%s: a SessionStart hook is enough', (_type, overrides) => {
    resumeBySchedule(overrides);
    output('s1', 'Loading conversation…');
    tick();
    expect(pty.write).not.toHaveBeenCalled();
    hook('s1', 'SessionStart');
    tick();
    expect(written()).toContain('go');
  });

  it('asks for attention instead of typing blindly when no ready signal comes, and still delivers later', () => {
    resumeBySchedule();
    output('s1', 'Something unexpected');
    tick(40_000);
    expect(pty.write).not.toHaveBeenCalled();
    expect(get('s1')).toMatchObject({ status: 'idle', attentionLevel: 'action' });
    expect(get('s1').attentionReason).toMatch(/not sent yet/);
    manager.clearAttention('s1');
    tick(40_000);
    expect(get('s1').attentionLevel).toBe('none');
    output('s1', CLAUDE_PROMPT);
    tick();
    expect(written()).toContain('go');
    expect(get('s1')).toMatchObject({ status: 'active', attentionLevel: 'none' });
  });

  it('holds a Codex prompt at a menu and releases it without hooks', () => {
    resumeBySchedule({ session_type: 'codex', codex_thread_id: 't', claude_session_id: null });
    output('s1', 'Choose working directory\n› 1. Use session directory\n  2. Use current directory\n  Press enter to continue');
    tick();
    expect(pty.write).not.toHaveBeenCalled();
    expect(get('s1')).toMatchObject({ status: 'waiting', attentionLevel: 'action' });
    output('s1', '\n› Ask Codex to do anything');
    tick();
    expect(written()).toContain('go');
  });
});

describe('ordinary task dispatch', () => {
  it.each([['claude', ''], ['claude', CLAUDE_PROMPT], ['codex', '› 1. fix this\n• Done.'], ['copilot', 'Done.\n> ']])(
    '%s: sends to an idle session showing %j', (type, buffer) => {
      queue.start();
      insert('s1', { session_type: type, attention_level: 'action', attention_reason: 'Finished — awaiting input' });
      pty.buffer = buffer;
      queue.create({ prompt: 'reply', cwd: '/tmp', targetSessionId: 's1' });
      expect(written()).toContain('reply');
      expect(get('s1')).toMatchObject({ status: 'active', attentionLevel: 'none' });
    });

  it.each([
    [RESUME_MENU, USER_CHOICE_MENU_REASON],
    ['❯ Allow once\n  Deny once\n  Allow always\n', 'Permission prompt detected'],
  ])('holds a task at %j', (buffer, attentionReason) => {
    queue.start();
    insert('s1');
    pty.buffer = buffer;
    const task = queue.create({ prompt: 'reply', cwd: '/tmp', targetSessionId: 's1' });
    expect(pty.write).not.toHaveBeenCalled();
    expect(get('s1')).toMatchObject({ status: 'waiting', attentionLevel: 'action', attentionReason });
    // Cancelling the task must not leave the session stuck once the menu is gone.
    queue.cancel(task.id);
    pty.buffer += CLAUDE_PROMPT;
    tick();
    expect(get('s1')).toMatchObject({ status: 'idle', attentionLevel: 'none' });
  });
});

describe('a scheduled prompt that was queued but not delivered', () => {
  const failed = (reason: RegExp) => {
    expect(get('s1')).toMatchObject({ status: 'ended', schedule: null, attentionLevel: 'action' });
    expect(get('s1').attentionReason).toMatch(reason);
    expect(tasks('s1')).toEqual([expect.objectContaining({ status: 'failed', prompt: expect.stringContaining('go') })]);
    expect(manager.deleteAllEnded()).toEqual([]);
  };

  it.each([['at once', false], ['after its first output', true]])('the resumed process exits %s', (_name, hasOutput) => {
    queue.start();
    insert('s1', { status: 'ended' });
    scheduler.set('s1', { at: inOneHour, prompt: 'go' }, 'user');
    becomeDue();
    if (hasOutput) spawned().onFirstData();
    spawned().onExit(1);
    failed(/^Scheduled prompt not sent: .*ended.*Failed tasks/);
    tick(5000);
    failed(/not sent/);
  });

  it('mcode restarts while the prompt is pending and the session is gone', () => {
    insert('s1', { status: 'active' });
    scheduler.set('s1', { at: inOneHour, prompt: 'go' }, 'user');
    becomeDue();
    build(); // a new app run: nothing in memory survives
    manager.detachAllActive();
    manager.reconcileDetachedSessions([]);
    getDb().prepare('UPDATE sessions SET claude_session_id = NULL').run();
    expect(manager.deleteEmptyEnded()).toBe(0);
    queue.start();
    tick(3000);
    failed(/not sent/);
  });

  it('a session without a conversation is not auto-deleted along with the reason', () => {
    queue.start();
    insert('s1', { status: 'active', claude_session_id: null });
    scheduler.set('s1', { at: inOneHour, prompt: 'go' }, 'user');
    becomeDue();
    manager.updateStatus('s1', 'ended');
    tick(3000);
    failed(/not sent/);
  });

  it('hooks failed to start in the next run', () => {
    insert('s1', { status: 'active' });
    scheduler.set('s1', { at: inOneHour, prompt: 'go' }, 'user');
    becomeDue();
    hookState = 'degraded';
    queue.start();
    tick();
    expect(tasks('s1')[0].status).toBe('failed');
    expect(get('s1').attentionReason).toMatch(/not sent.*hook/);
  });

  it('stays quiet for a kill, and for tasks that did not come from a schedule', async () => {
    queue.start();
    for (const id of ['killed', 'plain']) insert(id, { status: 'active' });
    scheduler.set('killed', { at: inOneHour, prompt: 'go' }, 'user');
    becomeDue();
    queue.create({ prompt: 'reply', cwd: '/tmp', targetSessionId: 'plain' });
    await manager.kill('killed');
    manager.updateStatus('plain', 'ended');
    tick(3000);
    for (const id of ['killed', 'plain']) {
      expect(tasks(id)[0].status).toBe('failed');
      expect(get(id).attentionLevel).toBe('none');
    }
  });
});

describe('a scheduled prompt stuck behind a session that looks busy', () => {
  const MINUTE = 60_000;
  const running = JSON.stringify({ tool: 'Bash', summary: 'sleep', state: 'running' });

  function restoreAsActive(overrides: Record<string, unknown> = {}): void {
    insert('s1', { status: 'active', session_type: 'codex', codex_thread_id: 't', last_event_at: NOW.toISOString(), ...overrides });
    scheduler.set('s1', { at: inOneHour, prompt: 'go' }, 'agent');
    manager.detachAllActive();
    build();
    manager.reconcileDetachedSessions(['s1']);
    pty.lastDataAt = Date.now();
    queue.start();
    becomeDue();
  }

  it.each([['', {}], [' during a tool call', { last_activity: running }]])(
    'asks for attention once when the turn ended while mcode was closed%s', (_name, overrides) => {
      restoreAsActive(overrides);
      tick(8 * MINUTE);
      expect(get('s1').attentionLevel).toBe('none');
      tick(4 * MINUTE);
      expect(get('s1')).toMatchObject({ status: 'active', attentionLevel: 'action' });
      expect(get('s1').attentionReason).toMatch(/not sent yet.*quiet/);
      expect(tasks('s1')[0].status).toBe('pending');
      manager.clearAttention('s1');
      tick(30 * MINUTE);
      expect(get('s1').attentionLevel).toBe('none');
      hook('s1', 'Stop');
      tick();
      expect(written()).toContain('go');
    });

  it('leaves a working session alone: terminal output, or a tool that started in this run', () => {
    restoreAsActive();
    for (let i = 0; i < 30; i++) {
      pty.lastDataAt = Date.now();
      tick(MINUTE);
    }
    expect(get('s1').attentionLevel).toBe('none');
    hook('s1', 'PreToolUse', 'Bash');
    tick(30 * MINUTE);
    expect(get('s1').attentionLevel).toBe('none');
  });
});

describe('which queued tasks count as a follow-up', () => {
  it.each([
    ['none', {}],
    ['action', { scheduledAt: inOneHour }],
    ['action', { planModeAction: { action: 'revise' as const } }],
  ])('a finished turn sets attention to %s with a pending task %j', (attentionLevel, extra) => {
    insert('s1', { status: 'active' });
    queue.create({ prompt: 'p', cwd: '/tmp', targetSessionId: 's1', ...extra });
    hook('s1', 'Stop');
    expect(get('s1').attentionLevel).toBe(attentionLevel);
  });
});

describe('TaskQueue scheduledAt', () => {
  const create = (scheduledAt?: string) => queue.create({ prompt: 'p', cwd: '/tmp', targetSessionId: 's1', scheduledAt });

  it('stores UTC on create and update, clears on null, and refuses naive times', () => {
    insert('s1', { status: 'active' });
    const task = create('2026-12-24T09:00:00-08:00');
    expect(task.scheduledAt).toBe('2026-12-24T17:00:00.000Z');
    expect(queue.update(task.id, { scheduledAt: '2026-12-25T09:00:00+08:00' }).scheduledAt).toBe('2026-12-25T01:00:00.000Z');
    expect(() => queue.update(task.id, { scheduledAt: '2026-12-25T09:00:00' })).toThrow(/offset/);
    expect(queue.update(task.id, { scheduledAt: null }).scheduledAt).toBeNull();
    expect(() => create('2026-12-24T09:00:00')).toThrow(/offset/);
  });

  it('does not resume an ended session when the time is refused', () => {
    insert('s1', { status: 'ended' });
    expect(() => create('2026-12-24T09:00:00')).toThrow(/offset/);
    expect(pty.spawn).not.toHaveBeenCalled();
  });

  it('normalises offsets stored by older versions on start, leaving naive times as they were', () => {
    insert('s1', { status: 'active' });
    const [offset, naive] = [create(), create()];
    const store = getDb().prepare('UPDATE task_queue SET scheduled_at = ? WHERE id = ?');
    store.run('2026-12-24T09:00:00-08:00', offset.id);
    store.run('2026-12-24T09:00:00', naive.id);
    queue.start();
    expect(queue.getById(offset.id)?.scheduledAt).toBe('2026-12-24T17:00:00.000Z');
    expect(queue.getById(naive.id)?.scheduledAt).toBe('2026-12-24T09:00:00');
  });
});

describe('a reminder the user has not seen', () => {
  it('survives a queued task starting a turn on the same session', () => {
    insert('s1');
    scheduler.set('s1', { at: inOneHour, note: 'call Bob' }, 'user');
    becomeDue();
    pty.buffer = '❯ ';
    queue.create({ prompt: 'go', cwd: '/tmp/test', targetSessionId: 's1' });
    expect(get('s1')).toMatchObject({ status: 'active', attentionReason: 'Scheduled time reached: call Bob' });
    hook('s1', 'UserPromptSubmit');
    hook('s1', 'Stop');
    expect(get('s1')).toMatchObject({ status: 'idle', attentionLevel: 'action', attentionReason: 'Scheduled time reached: call Bob' });
  });
});

describe('a menu drawn above the input line', () => {
  const recorded = (name: string): string =>
    readFileSync(join(__dirname, '../../fixtures/claude-tui', `${name}.raw`), 'utf8');
  /** Lets a dispatch tick start the screen check, and the next ones use its answer. */
  const ticks = async (): Promise<void> => {
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(2000);
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  };

  it('holds the prompt and asks for attention, then sends it once the menu is dismissed', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(NOW);
    insert('s1');
    queue.start();
    pty.buffer = recorded('menu-above-input-open');
    pty.lastDataAt = Date.now();
    scheduler.set('s1', { at: inOneHour, prompt: 'go' }, 'user');
    becomeDue();
    await ticks();
    expect(pty.write).not.toHaveBeenCalled();
    expect(tasks('s1')[0].status).toBe('pending');
    expect(get('s1')).toMatchObject({ attentionLevel: 'action', attentionReason: expect.stringMatching(/menu/) });

    pty.buffer = recorded('menu-above-input-dismissed');
    pty.lastDataAt = Date.now();
    await ticks();
    expect(pty.write).toHaveBeenCalledWith('s1', expect.stringContaining('go'));
    expect(get('s1').attentionLevel).toBe('none');
  });
});
