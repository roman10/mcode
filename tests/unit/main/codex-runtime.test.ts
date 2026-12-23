import { afterEach, describe, expect, it, vi } from 'vitest';
import { codexHookBridge } from '../../../src/main/hooks/codex-hook-config';
import {
  buildCodexCreatePlan,
  buildCodexResumePlan,
  codexPollState,
  createCodexRuntimeAdapter,
  isCodexCommand,
} from '../../../src/main/session/agent-runtimes/codex-runtime';
import type { PtyPollContext } from '../../../src/main/session/agent-runtime';

describe('isCodexCommand', () => {
  it('recognizes standard codex binary names', () => {
    expect(isCodexCommand('codex')).toBe(true);
    expect(isCodexCommand('/usr/local/bin/codex')).toBe(true);
    expect(isCodexCommand('codex.exe')).toBe(true);
  });
  it('rejects non-codex binaries', () => {
    expect(isCodexCommand('claude')).toBe(false);
    expect(isCodexCommand('node')).toBe(false);
  });
});

describe('buildCodexCreatePlan', () => {
  it('produces live hook mode with bridge ready', () => {
    expect(buildCodexCreatePlan({
      input: { cwd: '/repo', sessionType: 'codex', initialPrompt: 'inspect' },
      command: 'codex',
      hookRuntime: { state: 'ready', port: 4312, warning: null },
      agentHookBridgeReady: true,
    })).toEqual({
      hookMode: 'live',
      args: ['--dangerously-bypass-hook-trust', 'inspect'],
      env: { MCODE_HOOK_PORT: '4312' },
      dbFields: { permissionMode: null },
    });
  });

  it('falls back when bridge is not ready', () => {
    expect(buildCodexCreatePlan({
      input: { cwd: '/repo', sessionType: 'codex', initialPrompt: 'inspect' },
      command: 'codex',
      hookRuntime: { state: 'ready', port: 4312, warning: null },
      agentHookBridgeReady: false,
    })).toEqual({
      hookMode: 'fallback',
      args: ['inspect'],
      env: {},
      dbFields: { permissionMode: null },
    });
  });

  it('omits args when no initial prompt', () => {
    const result = buildCodexCreatePlan({
      input: { cwd: '/repo', sessionType: 'codex' },
      command: 'codex',
      hookRuntime: { state: 'ready', port: 4312, warning: null },
      agentHookBridgeReady: false,
    });
    expect(result.args).toEqual([]);
  });

  it('falls back when command is not a recognized codex binary', () => {
    const result = buildCodexCreatePlan({
      input: { cwd: '/repo', sessionType: 'codex', initialPrompt: 'inspect' },
      command: '/custom/my-codex-wrapper',
      hookRuntime: { state: 'ready', port: 4312, warning: null },
      agentHookBridgeReady: true,
    });
    expect(result.hookMode).toBe('fallback');
    expect(result.args).toEqual(['inspect']);
    expect(result.env).toEqual({});
  });

  it('passes workspace-write sandbox + on-request approval when permissionMode is fullAuto', () => {
    const result = buildCodexCreatePlan({
      input: { cwd: '/repo', sessionType: 'codex', permissionMode: 'fullAuto' },
      command: 'codex',
      hookRuntime: { state: 'ready', port: 4312, warning: null },
      agentHookBridgeReady: false,
    });
    expect(result.args).toEqual(['--sandbox', 'workspace-write', '--ask-for-approval', 'on-request']);
    expect(result.dbFields.permissionMode).toBe('fullAuto');
  });

  it('bypasses hook trust only when the bridge is live', () => {
    const live = buildCodexCreatePlan({
      input: { cwd: '/repo', sessionType: 'codex', initialPrompt: 'go' },
      command: 'codex',
      hookRuntime: { state: 'ready', port: 4312, warning: null },
      agentHookBridgeReady: true,
    });
    expect(live.args).toContain('--dangerously-bypass-hook-trust');
    expect(live.args).not.toContain('codex_hooks');

    const fallback = buildCodexCreatePlan({
      input: { cwd: '/repo', sessionType: 'codex', initialPrompt: 'go' },
      command: 'codex',
      hookRuntime: { state: 'ready', port: 4312, warning: null },
      agentHookBridgeReady: false,
    });
    expect(fallback.args).not.toContain('--dangerously-bypass-hook-trust');
  });

  it('passes --dangerously-bypass-approvals-and-sandbox when permissionMode is bypassAll', () => {
    const result = buildCodexCreatePlan({
      input: { cwd: '/repo', sessionType: 'codex', permissionMode: 'bypassAll' },
      command: 'codex',
      hookRuntime: { state: 'ready', port: 4312, warning: null },
      agentHookBridgeReady: false,
    });
    expect(result.args).toContain('--dangerously-bypass-approvals-and-sandbox');
    expect(result.dbFields.permissionMode).toBe('bypassAll');
  });

  it('does not pass permission flags when permissionMode is unset', () => {
    const result = buildCodexCreatePlan({
      input: { cwd: '/repo', sessionType: 'codex' },
      command: 'codex',
      hookRuntime: { state: 'ready', port: 4312, warning: null },
      agentHookBridgeReady: false,
    });
    expect(result.args).not.toContain('--sandbox');
    expect(result.args).not.toContain('--ask-for-approval');
    expect(result.args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
    expect(result.dbFields.permissionMode).toBeNull();
  });

  it('places permission flags before prompt arg', () => {
    const result = buildCodexCreatePlan({
      input: { cwd: '/repo', sessionType: 'codex', permissionMode: 'fullAuto', initialPrompt: 'fix bugs' },
      command: 'codex',
      hookRuntime: { state: 'ready', port: 4312, warning: null },
      agentHookBridgeReady: false,
    });
    const flagIdx = result.args.indexOf('--sandbox');
    const promptIdx = result.args.indexOf('fix bugs');
    expect(flagIdx).toBeGreaterThanOrEqual(0);
    expect(flagIdx).toBeLessThan(promptIdx);
  });

  it('includes MCODE_HOOK_PORT env only when bridge ready and port available', () => {
    const result = buildCodexCreatePlan({
      input: { cwd: '/repo', sessionType: 'codex' },
      command: 'codex',
      hookRuntime: { state: 'ready', port: null, warning: null },
      agentHookBridgeReady: true,
    });
    expect(result.env).toEqual({});
  });
});

describe('codex-runtime', () => {
  it('builds a live resume plan when the Codex hook bridge is ready', () => {
    expect(buildCodexResumePlan({
      sessionId: 'session-1',
      row: {
        command: 'codex',
        cwd: '/tmp/project',
        codexThreadId: 'thread-123',
        geminiSessionId: null,
        claudeSessionId: null,
        copilotSessionId: null,
        permissionMode: null,
        effort: null,
        enableAutoMode: false,
        allowBypassPermissions: false,
        worktree: null,
      },
      hookRuntime: {
        state: 'ready',
        port: 4312,
        warning: null,
      },
      agentHookBridgeReady: true,
    })).toEqual({
      command: 'codex',
      cwd: '/tmp/project',
      args: ['--dangerously-bypass-hook-trust', 'resume', 'thread-123'],
      env: { MCODE_HOOK_PORT: '4312' },
      hookMode: 'live',
      logLabel: 'Codex',
      logContext: {
        codexThreadId: 'thread-123',
        cwd: '/tmp/project',
        hookMode: 'live',
      },
    });
  });

  it('falls back when the Codex hook bridge is unavailable', () => {
    expect(buildCodexResumePlan({
      sessionId: 'session-1',
      row: {
        command: null,
        cwd: '/tmp/project',
        codexThreadId: 'thread-123',
        geminiSessionId: null,
        claudeSessionId: null,
        copilotSessionId: null,
        permissionMode: null,
        effort: null,
        enableAutoMode: false,
        allowBypassPermissions: false,
        worktree: null,
      },
      hookRuntime: {
        state: 'degraded',
        port: 4312,
        warning: 'bridge unavailable',
      },
      agentHookBridgeReady: false,
    })).toEqual({
      command: 'codex',
      cwd: '/tmp/project',
      args: ['resume', 'thread-123'],
      env: {},
      hookMode: 'fallback',
      logLabel: 'Codex',
      logContext: {
        codexThreadId: 'thread-123',
        cwd: '/tmp/project',
        hookMode: 'fallback',
      },
    });
  });

  it('requires a stored thread id', () => {
    expect(() => buildCodexResumePlan({
      sessionId: 'session-1',
      row: {
        command: 'codex',
        cwd: '/tmp/project',
        codexThreadId: null,
        geminiSessionId: null,
      },
      hookRuntime: {
        state: 'ready',
        port: 4312,
        warning: null,
      },
      agentHookBridgeReady: true,
    })).toThrow('Cannot resume: no Codex thread ID recorded');
  });

  it('passes sandbox + approval flags on resume when stored permissionMode is fullAuto', () => {
    const result = buildCodexResumePlan({
      sessionId: 'session-1',
      row: {
        command: 'codex',
        cwd: '/tmp/project',
        codexThreadId: 'thread-123',
        geminiSessionId: null,
        claudeSessionId: null,
        copilotSessionId: null,
        permissionMode: 'fullAuto',
        effort: null,
        enableAutoMode: false,
        allowBypassPermissions: false,
        worktree: null,
      },
      hookRuntime: { state: 'ready', port: 4312, warning: null },
      agentHookBridgeReady: false,
    });
    expect(result.args).toEqual(['--sandbox', 'workspace-write', '--ask-for-approval', 'on-request', 'resume', 'thread-123']);
  });

  it('passes --dangerously-bypass-approvals-and-sandbox on resume when stored permissionMode is bypassAll', () => {
    const result = buildCodexResumePlan({
      sessionId: 'session-1',
      row: {
        command: 'codex',
        cwd: '/tmp/project',
        codexThreadId: 'thread-123',
        geminiSessionId: null,
        claudeSessionId: null,
        copilotSessionId: null,
        permissionMode: 'bypassAll',
        effort: null,
        enableAutoMode: false,
        allowBypassPermissions: false,
        worktree: null,
      },
      hookRuntime: { state: 'ready', port: 4312, warning: null },
      agentHookBridgeReady: false,
    });
    expect(result.args).toContain('--dangerously-bypass-approvals-and-sandbox');
  });

  it('does not pass permission flags on resume when stored permissionMode is null', () => {
    const result = buildCodexResumePlan({
      sessionId: 'session-1',
      row: {
        command: 'codex',
        cwd: '/tmp/project',
        codexThreadId: 'thread-123',
        geminiSessionId: null,
        claudeSessionId: null,
        copilotSessionId: null,
        permissionMode: null,
        effort: null,
        enableAutoMode: false,
        allowBypassPermissions: false,
        worktree: null,
      },
      hookRuntime: { state: 'ready', port: 4312, warning: null },
      agentHookBridgeReady: false,
    });
    expect(result.args).not.toContain('--sandbox');
    expect(result.args).not.toContain('--ask-for-approval');
    expect(result.args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
  });

  it('wires pollState into the adapter', () => {
    const adapter = createCodexRuntimeAdapter({ scheduleThreadCapture: vi.fn() });
    expect(adapter.pollState).toBe(codexPollState);
    expect(adapter.prepareCreate).toBeDefined();
  });

  it('delegates post-create capture scheduling through the adapter', () => {
    const scheduleThreadCapture = vi.fn();
    const adapter = createCodexRuntimeAdapter({ scheduleThreadCapture });

    adapter.afterCreate?.({
      sessionId: 'session-1',
      cwd: '/tmp/project',
      startedAt: '2025-01-01T00:00:00.000Z',
      command: 'codex',
      initialPrompt: 'Investigate failing test',
    });

    expect(scheduleThreadCapture).toHaveBeenCalledWith({
      sessionId: 'session-1',
      cwd: '/tmp/project',
      startedAt: '2025-01-01T00:00:00.000Z',
      initialPrompt: 'Investigate failing test',
    });
  });
});

describe('Codex launch hook verification', () => {
  const adapter = createCodexRuntimeAdapter({ scheduleThreadCapture: vi.fn() });
  const context = {
    input: { cwd: '/workspace' },
    command: 'codex',
    hookRuntime: { state: 'ready' as const, port: 4312, warning: null },
    agentHookBridgeReady: false,
  };

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('checks the selected account on create and resume even if startup configuration failed elsewhere', () => {
    vi.stubEnv('CODEX_HOME', '/primary/codex');
    const reconcile = vi.spyOn(codexHookBridge, 'reconcile').mockReturnValue(true);
    const accountEnv = { CODEX_HOME: '/selected/codex' };
    const create = adapter.prepareCreate!({ ...context, accountEnv });
    const resume = adapter.prepareResume!({
      ...context,
      sessionId: 'session-1',
      accountEnv,
      row: {
        command: 'codex', cwd: '/workspace', codexThreadId: 'thread-id',
        geminiSessionId: null, claudeSessionId: null, copilotSessionId: null,
        permissionMode: null, effort: null, enableAutoMode: false,
        allowBypassPermissions: false, worktree: null,
      },
    });
    expect(reconcile.mock.calls).toEqual([['/selected/codex'], ['/selected/codex']]);
    for (const plan of [create, resume]) {
      expect(plan.hookMode).toBe('live');
      expect(plan.env).toEqual({ CODEX_HOME: '/selected/codex', MCODE_HOOK_PORT: '4312' });
    }
  });

  it('uses fallback if the effective default home cannot be repaired', () => {
    vi.stubEnv('CODEX_HOME', '/primary/codex');
    const reconcile = vi.spyOn(codexHookBridge, 'reconcile').mockImplementation(() => {
      throw new Error('invalid configuration');
    });
    const plan = adapter.prepareCreate!({ ...context, agentHookBridgeReady: true });
    expect(reconcile).toHaveBeenCalledWith('/primary/codex');
    expect(plan.hookMode).toBe('fallback');
    expect(plan.env).toEqual({ CODEX_HOME: '/primary/codex' });
    expect(plan.args).not.toContain('--dangerously-bypass-hook-trust');
  });
});

describe('codexPollState', () => {
  function ctx(overrides: Partial<PtyPollContext> = {}): PtyPollContext {
    return {
      sessionId: 'codex-session',
      status: 'active',
      attentionLevel: 'none',
      lastTool: null,
      buffer: '',
      lastDataAt: Date.now(),
      isQuiescent: false,
      hasLiveHookEvents: false,
      hasPendingFollowUp: false,
      ...overrides,
    };
  }

  it('transitions active to idle with attention when quiescent', () => {
    expect(codexPollState(ctx({ status: 'active', isQuiescent: true }))).toEqual({
      status: 'idle',
      attention: { level: 'action', reason: 'Codex finished — awaiting input' },
    });
  });

  it('returns idle without attention when pending tasks exist', () => {
    expect(codexPollState(ctx({ status: 'active', isQuiescent: true, hasPendingFollowUp: true })))
      .toEqual({ status: 'idle' });
  });

  it('detects Codex approval prompts before idle fallback', () => {
    expect(codexPollState(ctx({
      status: 'active',
      buffer: 'Allow Codex to run `rm -rf build`?\n❯ 1. Yes, proceed\n  3. No, and tell Codex what to do differently\n',
      isQuiescent: true,
    }))).toEqual({
      status: 'waiting',
      attention: { level: 'action', reason: 'Permission prompt detected' },
    });
  });

  it('ignores Claude-style permission wording (not a Codex prompt)', () => {
    expect(codexPollState(ctx({
      status: 'active',
      buffer: 'Allow once\nDeny once\nAllow always\n',
      isQuiescent: true,
    }))).toEqual({
      status: 'idle',
      attention: { level: 'action', reason: 'Codex finished — awaiting input' },
    });
  });

  it('does not re-trigger permission detection when action attention is already set', () => {
    expect(codexPollState(ctx({
      status: 'active',
      attentionLevel: 'action',
      buffer: 'Allow Codex to run `rm -rf build`?\n❯ 1. Yes, proceed\n',
      isQuiescent: true,
    }))).toEqual({
      status: 'idle',
      attention: { level: 'action', reason: 'Codex finished — awaiting input' },
    });
  });

  it('returns null when active but not quiescent', () => {
    expect(codexPollState(ctx({ status: 'active', isQuiescent: false }))).toBeNull();
  });

  it('returns null when idle', () => {
    expect(codexPollState(ctx({ status: 'idle', isQuiescent: true }))).toBeNull();
  });

  it('returns null when waiting', () => {
    expect(codexPollState(ctx({ status: 'waiting', isQuiescent: true }))).toBeNull();
  });
});
