import { expect, it, vi } from 'vitest';
import { makeSchedule, makeSession } from '../../test-factories';
import { setupMcodeMock } from '../mock-mcode';

type QueryHandler = (requestId: string, type: string, params: unknown) => Promise<void>;

const devtools = { onQuery: vi.fn(), sendResponse: vi.fn() };
setupMcodeMock({ devtools });

const { initDevtoolsBridge } = await import('../../../../src/renderer/devtools/ipc-bridge');
const { useSessionStore } = await import('../../../../src/renderer/stores/session-store');

it('kanban-get-columns reports the scheduled column and each session’s schedule', async () => {
  const schedule = makeSchedule({ note: 'Quota resets' });
  useSessionStore.getState().setSessions([
    makeSession({ sessionId: 'parked', status: 'ended', schedule }),
    makeSession({ sessionId: 'busy', status: 'active', schedule }),
    makeSession({ sessionId: 'ready', status: 'idle' }),
  ]);
  initDevtoolsBridge();
  const query = devtools.onQuery.mock.calls[0][0] as QueryHandler;
  await query('1', 'kanban-get-columns', {});

  const { columns } = devtools.sendResponse.mock.calls[0][1] as {
    columns: Record<string, { sessionId: string; schedule: unknown }[]>;
  };
  expect(Object.keys(columns)).toEqual(['needs-attention', 'working', 'ready', 'scheduled', 'completed']);
  const entry = ({ sessionId, schedule: s }: { sessionId: string; schedule: unknown }) => [sessionId, s];
  expect(columns.scheduled.map(entry)).toEqual([['parked', schedule]]);
  expect(columns.working.map(entry)).toEqual([['busy', schedule]]);
  expect(columns.ready.map(entry)).toEqual([['ready', null]]);
  expect(columns.completed).toEqual([]);
});
