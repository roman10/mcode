import { afterEach, expect, it, vi } from 'vitest';
import { getDb, resetDbForTest } from '../../../src/main/db';
import { TokenTracker } from '../../../src/main/trackers/token-tracker';
import { InputTracker } from '../../../src/main/trackers/input-tracker';
import { ClaudeScanner } from '../../../src/main/trackers/claude-scanner';
import type { AccountService } from '../../../src/main/accounts';

afterEach(() => {
  vi.restoreAllMocks();
  resetDbForTest();
});

it('shares the pending and cached heatmap, then refreshes it after new usage arrives', async () => {
  const tracker = new TokenTracker(() => null, new InputTracker(), {
    listAllAccountPaths: () => [],
  } as unknown as AccountService);
  const date = '2026-12-07';
  const first = tracker.getHeatmap(date, date);
  expect(tracker.getHeatmap(date, date)).toBe(first);
  expect((await first)[0].messageCount).toBe(0);

  vi.spyOn(ClaudeScanner.prototype, 'scanAll').mockImplementationOnce(async () => {
    getDb().prepare(`
      INSERT INTO token_usage(message_id, agent_session_id, project_dir, model,
                              output_tokens, message_timestamp, date)
      VALUES ('msg1', 'session1', '/example', 'claude-sonnet-4-6', 1000, ?, ?)
    `).run(date + 'T12:00:00Z', date);
    return 1;
  });
  await tracker.scanAll();

  const refreshed = await tracker.getHeatmap(date, date);
  expect(refreshed[0].messageCount).toBe(1);
  expect(refreshed[0].estimatedCostUsd).toBe(tracker.getDailyUsage(date).estimatedCostUsd);
  expect(await tracker.getHeatmap(date, date, 'codex', false)).toEqual([]);
});
