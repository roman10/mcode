import { describe, expect, it, vi } from 'vitest';
import { registerScheduleTools } from '../../../src/devtools/tools/schedule-tools';
import type { McpServerContext } from '../../../src/devtools/types';
import { makeSession } from '../test-factories';

type Result = { content: Array<{ text: string }>; isError?: boolean };

function setup() {
  const schedule = { at: '2026-12-24T01:00:00.000Z', prompt: null, note: null, setBy: 'agent' as const };
  const sessionScheduler = {
    set: vi.fn(() => makeSession({ sessionId: 's1', schedule })),
    cancel: vi.fn(() => makeSession({ sessionId: 's1', schedule: null })),
  };
  const tools = new Map<string, (args: Record<string, unknown>) => Promise<Result>>();
  const server = { registerTool: (name: string, _config: unknown, handler: never) => tools.set(name, handler) };
  registerScheduleTools(server as never, { sessionScheduler } as unknown as McpServerContext);
  return { sessionScheduler, schedule, call: (name: string, args: Record<string, unknown>) => tools.get(name)!(args) };
}

describe('session_schedule', () => {
  it('passes an absolute time through and returns the resulting schedule', async () => {
    const { call, sessionScheduler, schedule } = setup();
    const result = await call('session_schedule', { sessionId: 's1', at: '2026-12-24T09:00:00+08:00', note: 'n' });
    expect(sessionScheduler.set).toHaveBeenCalledWith('s1', { at: '2026-12-24T09:00:00+08:00', prompt: undefined, note: 'n' }, 'agent');
    expect(JSON.parse(result.content[0].text)).toEqual({ sessionId: 's1', schedule });
  });

  it('turns inMinutes into a time', async () => {
    const { call, sessionScheduler } = setup();
    const before = Date.now();
    await call('session_schedule', { sessionId: 's1', inMinutes: 30 });
    const { at } = (sessionScheduler.set.mock.calls as unknown as Array<[string, { at: string }]>)[0][1];
    expect(Date.parse(at) - before).toBeGreaterThanOrEqual(30 * 60_000);
    expect(Date.parse(at) - before).toBeLessThan(30 * 60_000 + 5000);
  });

  it.each([{}, { at: '2026-12-24T09:00:00Z', inMinutes: 5 }, { inMinutes: 1e15 }])('refuses %j', async (time) => {
    const { call, sessionScheduler } = setup();
    expect((await call('session_schedule', { sessionId: 's1', ...time })).isError).toBe(true);
    expect(sessionScheduler.set).not.toHaveBeenCalled();
  });

  it('reports refusals as errors', async () => {
    const { call, sessionScheduler } = setup();
    sessionScheduler.set.mockImplementation(() => { throw new Error('answer it first'); });
    const result = await call('session_schedule', { sessionId: 's1', inMinutes: 5 });
    expect(result).toMatchObject({ isError: true });
    expect(result.content[0].text).toContain('answer it first');
  });
});

it('session_unschedule cancels', async () => {
  const { call } = setup();
  expect(JSON.parse((await call('session_unschedule', { sessionId: 's1' })).content[0].text)).toEqual({ sessionId: 's1', schedule: null });
});
