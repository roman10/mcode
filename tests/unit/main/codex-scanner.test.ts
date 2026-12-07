import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import { appendFileSync, mkdirSync, renameSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CodexScanner } from '../../../src/main/trackers/codex-scanner';
import { InputTracker } from '../../../src/main/trackers/input-tracker';
import { getDb, resetDbForTest } from '../../../src/main/db';

function makeTranscriptJsonl(opts: {
  sessionId: string;
  cwd: string;
  model: string;
  timestamp: string;
  inputTokens: number;
  outputTokens: number;
  contextWindow?: number;
}): string {
  const sessionMeta = JSON.stringify({
    type: 'session_meta',
    payload: { id: opts.sessionId, cwd: opts.cwd },
  });
  const turnContext = JSON.stringify({
    type: 'turn_context',
    payload: { model: opts.model },
  });
  const tokenCount = JSON.stringify({
    type: 'event_msg',
    timestamp: opts.timestamp,
    payload: {
      type: 'token_count',
      info: {
        last_token_usage: {
          input_tokens: opts.inputTokens,
          cached_input_tokens: 0,
          output_tokens: opts.outputTokens,
          reasoning_output_tokens: 0,
          total_tokens: opts.inputTokens + opts.outputTokens,
        },
        ...(opts.contextWindow !== undefined
          ? { model_context_window: opts.contextWindow }
          : {}),
      },
    },
  });
  return `${sessionMeta}\n${turnContext}\n${tokenCount}\n`;
}

describe('CodexScanner — account enumeration', () => {
  let root: string;
  let inputTracker: InputTracker;

  beforeAll(() => {
    resetDbForTest();
  });

  afterAll(() => {
    resetDbForTest();
  });

  beforeEach(() => {
    getDb().prepare('DELETE FROM token_usage').run();
    getDb().prepare('DELETE FROM tracked_jsonl_files').run();
    root = join(tmpdir(), `codex-scan-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    mkdirSync(root, { recursive: true });
    inputTracker = new InputTracker();
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function seedAccount(accountName: string, sessionId: string, tokens: number): string {
    const sessionsDir = join(root, accountName, '.codex', 'sessions');
    const fileDir = join(sessionsDir, '2026', '04', '22');
    mkdirSync(fileDir, { recursive: true });
    writeFileSync(
      join(fileDir, `rollout-${sessionId}.jsonl`),
      makeTranscriptJsonl({
        sessionId,
        cwd: `/fake/${accountName}`,
        model: 'gpt-5.4-codex',
        timestamp: '2026-04-22T00:00:00.000Z',
        inputTokens: tokens,
        outputTokens: tokens,
      }),
    );
    return sessionsDir;
  }

  it('scans every account dir returned by the resolver', async () => {
    const dirA = seedAccount('default', 'codex-session-aaaa', 1000);
    const dirB = seedAccount('work', 'codex-session-bbbb', 2500);
    const scanner = new CodexScanner(() => [dirA, dirB]);

    const count = await scanner.scanAll(inputTracker);
    expect(count).toBe(2);

    const rows = getDb().prepare(
      `SELECT agent_session_id, input_tokens FROM token_usage WHERE provider='codex' ORDER BY input_tokens`,
    ).all() as Array<{ agent_session_id: string; input_tokens: number }>;
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.input_tokens)).toEqual([1000, 2500]);
  });

  it('watermarks each account dir independently', async () => {
    const dirA = seedAccount('default', 'codex-session-cccc', 1000);
    const dirB = seedAccount('work', 'codex-session-dddd', 1000);
    const scanner = new CodexScanner(() => [dirA, dirB]);

    await scanner.scanAll(inputTracker);

    const watermarks = getDb().prepare(
      `SELECT file_path FROM tracked_jsonl_files WHERE provider='codex' ORDER BY file_path`,
    ).all() as Array<{ file_path: string }>;
    expect(watermarks).toHaveLength(2);
    expect(watermarks.some((w) => w.file_path.includes('/default/'))).toBe(true);
    expect(watermarks.some((w) => w.file_path.includes('/work/'))).toBe(true);
  });

  it('persists the reported context window onto the row', async () => {
    const sessionsDir = join(root, 'default', '.codex', 'sessions');
    const fileDir = join(sessionsDir, '2026', '04', '22');
    mkdirSync(fileDir, { recursive: true });
    writeFileSync(
      join(fileDir, 'rollout-codex-session-window.jsonl'),
      makeTranscriptJsonl({
        sessionId: 'codex-session-window',
        cwd: '/fake/default',
        model: 'gpt-5.4-codex',
        timestamp: '2026-04-22T00:00:00.000Z',
        inputTokens: 1000,
        outputTokens: 200,
        contextWindow: 258400,
      }),
    );
    const scanner = new CodexScanner(() => [sessionsDir]);
    await scanner.scanAll(inputTracker);

    const row = getDb().prepare(
      `SELECT context_window FROM token_usage WHERE agent_session_id = 'codex-session-window'`,
    ).get() as { context_window: number | null };
    expect(row.context_window).toBe(258400);
  });

  it('repairs missing context windows after the Codex watermark reset migration', async () => {
    const sessionsDir = join(root, 'default', '.codex', 'sessions');
    const fileDir = join(sessionsDir, '2026', '04', '22');
    const sessionId = 'codex-session-backfill';
    const timestamp = '2026-04-22T00:00:00.000Z';
    const filePath = join(fileDir, `rollout-${sessionId}.jsonl`);
    mkdirSync(fileDir, { recursive: true });
    writeFileSync(
      filePath,
      makeTranscriptJsonl({
        sessionId,
        cwd: '/fake/default',
        model: 'gpt-5.4-codex',
        timestamp,
        inputTokens: 1000,
        outputTokens: 200,
        contextWindow: 258400,
      }),
    );

    getDb().prepare(`
      INSERT INTO token_usage
        (message_id, agent_session_id, project_dir, model,
         input_tokens, output_tokens, cache_write_5m_tokens, cache_write_1h_tokens,
         cache_read_tokens, is_fast_mode, message_timestamp, date, provider, context_window)
      VALUES (?, ?, 'default', 'gpt-5.4-codex', 1000, 200, 0, 0, 0, 0, ?, '2026-04-22', 'codex', NULL)
    `).run(`codex:${sessionId}:${timestamp}`, sessionId, timestamp);
    const fileSize = statSync(filePath).size;
    getDb().prepare(`
      INSERT INTO tracked_jsonl_files
        (file_path, agent_session_id, project_dir, last_scanned_offset, file_size, last_scanned_at, provider)
      VALUES (?, ?, 'default', ?, ?, '2026-04-22T00:00:01.000Z', 'codex')
    `).run(filePath, sessionId, 0, fileSize);

    const scanner = new CodexScanner(() => [sessionsDir]);
    const count = await scanner.scanAll(inputTracker);

    expect(count).toBe(1);
    const row = getDb().prepare(
      `SELECT context_window FROM token_usage WHERE agent_session_id = ?`,
    ).get(sessionId) as { context_window: number | null };
    expect(row.context_window).toBe(258400);
  });

  it('resumes after restart without submitting old entries and handles a split UTF-8 character', async () => {
    const path = join(root, 'rollout.jsonl');
    const initial = makeTranscriptJsonl({
      sessionId: 'resumed', cwd: '/example', model: 'old', timestamp: '2026-04-22T01:00:00Z',
      inputTokens: 50, outputTokens: 2,
    });
    writeFileSync(path, initial);
    await new CodexScanner(() => []).scanFile(path, inputTracker);
    const db = getDb();
    db.exec(`CREATE TRIGGER reject_old_entry BEFORE INSERT ON token_usage
      WHEN NEW.model = 'old' BEGIN SELECT RAISE(ABORT, 'old entry was reprocessed'); END`);
    try {
      const scanner = new CodexScanner(() => []);
      const prompt = Buffer.from(JSON.stringify({
        type: 'event_msg', timestamp: '2026-04-22T02:00:00Z',
        payload: { type: 'user_message', message: 'hello 🚀' },
      }));
      const split = prompt.indexOf('🚀') + 1;
      appendFileSync(path, Buffer.concat([Buffer.from('{"type":"turn_context","payload":{"model":"new"}}\n'), prompt.subarray(0, split)]));
      expect(await scanner.scanFile(path, inputTracker)).toBe(0);
      appendFileSync(path, prompt.subarray(split));
      appendFileSync(path, '\n' + initial.trimEnd().split('\n').at(-1)!.replace('01:00', '03:00'));
      const results = await Promise.all([scanner.scanFile(path, inputTracker), scanner.scanFile(path, inputTracker)]);
      expect(results).toEqual([1, 0]);
      expect(db.prepare("SELECT model FROM token_usage ORDER BY message_timestamp").all())
        .toEqual([{ model: 'old' }, { model: 'new' }]);
      expect(db.prepare("SELECT prompt_text FROM human_input WHERE agent_session_id = 'resumed'").get())
        .toEqual({ prompt_text: 'hello 🚀' });
    } finally {
      db.exec('DROP TRIGGER reject_old_entry');
    }
  });

  it('resets parsing state after replacement and truncation', async () => {
    const path = join(root, 'rollout.jsonl');
    const make = (sessionId: string) => makeTranscriptJsonl({
      sessionId, cwd: '/example', model: sessionId, timestamp: '2026-04-22T01:00:00Z',
      inputTokens: 1, outputTokens: 2,
    });
    const scanner = new CodexScanner(() => []);
    writeFileSync(path, make('first'));
    expect(await scanner.scanFile(path, inputTracker)).toBe(1);
    writeFileSync(path + '.new', make('other'));
    renameSync(path + '.new', path);
    expect(await scanner.scanFile(path, inputTracker)).toBe(1);
    writeFileSync(path, make('end'));
    expect(await scanner.scanFile(path, inputTracker)).toBe(1);
    expect(getDb().prepare('SELECT agent_session_id FROM tracked_jsonl_files WHERE file_path = ?').get(path))
      .toEqual({ agent_session_id: 'end' });
  });

  it('silently skips missing account dirs', async () => {
    const dirA = seedAccount('default', 'codex-session-eeee', 1000);
    const missing = join(root, 'never-created', '.codex', 'sessions');
    const scanner = new CodexScanner(() => [dirA, missing]);

    const count = await scanner.scanAll(inputTracker);
    expect(count).toBe(1);
  });
});
