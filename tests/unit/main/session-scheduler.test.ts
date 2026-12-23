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
    expect(get('s1').attentionReason).toMatch(/not sent.*no such command/);
    expect(tasks('s1')).toHaveLength(0);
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
