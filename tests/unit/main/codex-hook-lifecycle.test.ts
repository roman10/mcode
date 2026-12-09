import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import type { AccountService } from '../../../src/main/accounts';
import { codexHookBridge } from '../../../src/main/hooks/codex-hook-config';
import { startHookServer, stopHookServer } from '../../../src/main/hooks/hook-server';
import { SessionManager } from '../../../src/main/session/session-manager';
import { getKanbanColumn } from '../../../src/renderer/components/Kanban/kanban-utils';
import type { IObservablePtyManager } from '../../../src/shared/pty-manager-interface';
import type { PtySpawnOptions } from '../../../src/shared/types';
import type { KnownHookEvent } from '../../../src/shared/constants';

const home = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  return mkdtempSync(join(tmpdir(), 'mcode-shared-codex-'));
});
vi.mock('node:os', async (importOriginal) => ({
  ...await importOriginal<typeof import('node:os')>(),
  homedir: () => home,
}));
afterAll(() => rmSync(home, { recursive: true, force: true }));

it('tracks a Codex turn and its approval in Kanban after another instance quits', async () => {
  const configDir = join(home, 'account', '.codex');
  codexHookBridge.writeBridgeScript();
  codexHookBridge.reconcile(configDir); // Production opens the account.
  codexHookBridge.reconcile(configDir); // Development opens the same account.
  codexHookBridge.cleanupOnQuit(configDir);

  const config = JSON.parse(readFileSync(join(configDir, 'hooks.json'), 'utf8'));
  expect(config.hooks.UserPromptSubmit).toHaveLength(1);

  const spawn = vi.fn((options: PtySpawnOptions) => {
    options.onFirstData?.();
    return options.id;
  });
  const pty = Object.assign(new EventEmitter(), { spawn });
  const runtime = await startHookServer({
    ports: { first: 0, last: 0 },
    lookupByClaudeSessionId: () => null,
    onEvent: (id, event) => Boolean(manager.handleHookEvent(id, event)),
  });
  const manager = new SessionManager(
    pty as unknown as IObservablePtyManager,
    () => null,
    () => runtime,
    { getSessionEnv: () => ({ CODEX_HOME: configDir }) } as unknown as AccountService,
  );

  try {
    expect(runtime.state).toBe('ready');
    manager.hookBridgeReady.codex = true;
    const session = manager.create({ cwd: home, sessionType: 'codex', isTest: true });
    expect(session.hookMode).toBe('live');
    expect(getKanbanColumn(session)).toBe('ready');

    const { env } = spawn.mock.calls[0][0];
    async function emitHook(name: KnownHookEvent, payload: Record<string, string> = {}): Promise<void> {
      const groups = config.hooks[name];
      expect(groups).toHaveLength(1);
      const command = groups[0].hooks[0].command;
      await new Promise<void>((resolve, reject) => {
        const child = execFile(command, { env: { ...process.env, ...env } },
          (error) => error ? reject(error) : resolve());
        child.stdin!.end(JSON.stringify({ hook_event_name: name, ...payload }));
      });
    }

    const column = () => getKanbanColumn(manager.get(session.sessionId)!);
    await emitHook('UserPromptSubmit', { prompt: 'Test prompt' });
    expect(column()).toBe('working');
    await emitHook('PermissionRequest', { tool_name: 'Bash' });
    expect(column()).toBe('needs-attention');
    await emitHook('PostToolUse', { tool_name: 'Bash' });
    expect(column()).toBe('working');
    await emitHook('PreToolUse', { tool_name: 'request_user_input_async' });
    expect(column()).toBe('working');
    await emitHook('PreToolUse', { tool_name: 'request_user_input' });
    expect(column()).toBe('needs-attention');
    await emitHook('PostToolUse', { tool_name: 'Bash' });
    expect(column()).toBe('needs-attention');
    await emitHook('PostToolUse', { tool_name: 'request_user_input' });
    expect(column()).toBe('working');
    await emitHook('Stop');
    expect(column()).toBe('needs-attention');
    await emitHook('UserPromptSubmit', { prompt: 'Another question' });
    await emitHook('PreToolUse', { tool_name: 'request_user_input' });
    expect(column()).toBe('needs-attention');
    await emitHook('Interrupt');
    expect(column()).toBe('ready');
  } finally {
    stopHookServer();
    manager.shutdownDetection();
  }
});
