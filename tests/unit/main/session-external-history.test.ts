import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getDb, resetDbForTest } from '../../../src/main/db';
import { registerSessionIpc } from '../../../src/main/ipc/session-ipc';
import { SessionManager } from '../../../src/main/session/session-manager';
import { truncateTestData } from '../db-helpers';
import type { IpcInvokeHandler } from '../../../src/shared/ipc-contract';

const { fakeHome, typedHandle } = vi.hoisted(() => ({
  fakeHome: { value: '' },
  typedHandle: vi.fn(),
}));

vi.mock('node:os', async (importOriginal) => ({
  ...await importOriginal<typeof import('node:os')>(),
  homedir: () => fakeHome.value,
}));
vi.mock('../../../src/main/ipc-helpers', () => ({ typedHandle }));

let manager: SessionManager;
const spawn = vi.fn();

beforeEach(async () => {
  resetDbForTest();
  truncateTestData(getDb());
  fakeHome.value = await mkdtemp(join(tmpdir(), 'mcode-external-history-'));
  spawn.mockReset();
  typedHandle.mockReset();
  manager = new SessionManager(
    { on: vi.fn(), spawn } as never,
    () => null,
    () => ({ state: 'ready', port: 1234, warning: null }),
    {} as never,
  );
  vi.spyOn(manager, 'detectSessionProjects').mockResolvedValue(undefined);
  registerSessionIpc(manager);
});

afterEach(async () => {
  manager.shutdownDetection();
  resetDbForTest();
  await rm(fakeHome.value, { recursive: true, force: true });
});

it('returns each external transcript working directory across multiple scanned projects', async () => {
  const primary = join(fakeHome.value, 'primary');
  const secondary = join(fakeHome.value, 'secondary');
  const historicalCwd = join(secondary, 'nested');
  await mkdir(historicalCwd, { recursive: true });
  const insert = getDb().prepare(
    "INSERT INTO sessions (session_id, label, cwd, status, started_at, session_type) VALUES (?, ?, ?, 'idle', ?, 'claude')",
  );
  for (const [project, id, timestamp, cwd] of [
    [primary, 'first', '2026-01-01T00:00:00Z', undefined],
    [secondary, 'second', '2026-01-02T00:00:00Z', historicalCwd],
  ] as const) {
    insert.run(`local-${id}`, `Local ${id}`, project, timestamp);
    const transcriptDir = join(fakeHome.value, '.claude', 'projects', project.replace(/\//g, '-'));
    await mkdir(transcriptDir, { recursive: true });
    const records = [JSON.stringify({ slug: id, timestamp })];
    if (cwd) records.push(JSON.stringify({ cwd }));
    await writeFile(join(transcriptDir, `${id}.jsonl`), records.join('\n') + '\n');
  }

  const list = typedHandle.mock.calls.find(([channel]) => channel === 'session:list-external')![1] as IpcInvokeHandler<'session:list-external'>;
  const resume = typedHandle.mock.calls.find(([channel]) => channel === 'session:import-external')![1] as IpcInvokeHandler<'session:import-external'>;

  const results = await list(20);
  expect(results).toMatchObject([
    { claudeSessionId: 'second', cwd: historicalCwd },
    { claudeSessionId: 'first', cwd: primary },
  ]);
  expect(await resume(results[0].claudeSessionId, results[0].cwd, results[0].slug))
    .toMatchObject({ cwd: historicalCwd });
  expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ cwd: historicalCwd, args: ['--resume', 'second'] }));
});

it('rejects an unavailable historical directory before requesting a process', async () => {
  const resume = typedHandle.mock.calls.find(([channel]) => channel === 'session:import-external')![1] as IpcInvokeHandler<'session:import-external'>;

  await expect(resume('missing', join(fakeHome.value, 'missing')))
    .rejects.toThrow('The original working directory is unavailable');
  expect(spawn).not.toHaveBeenCalled();
  expect(manager.list()).toEqual([]);
});
