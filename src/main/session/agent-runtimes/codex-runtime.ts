import { basename, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { codexHookBridge } from '../../hooks/codex-hook-config';
import { getSessionRecord, getClaimedAgentIds, setAgentIdIfNull } from '../session-repository';
import { logger } from '../../logger';
import { findCodexThreadMatch } from '../codex-session-store';
import { hasCodexPermissionPrompt } from '../prompt-detect';
import { PERMISSION_PROMPT_REASON } from '../../../shared/constants';
import type {
  AgentCreateContext,
  AgentPostCreateContext,
  AgentPrepareResumeContext,
  AgentRuntimeAdapter,
  PreparedCreate,
  PreparedResume,
  PtyPollContext,
  StateUpdate,
} from '../agent-runtime';

export interface ScheduleCodexThreadCaptureInput {
  sessionId: string;
  cwd: string;
  startedAt: string;
  initialPrompt?: string;
}

export function scheduleCodexThreadCapture(
  input: ScheduleCodexThreadCaptureInput,
  deps: { broadcastSessionUpdate(sessionId: string): void },
): void {
  const startedAtMs = Date.parse(input.startedAt);
  if (!Number.isFinite(startedAtMs)) return;

  const deadline = Date.now() + 15_000;
  const poll = async (): Promise<void> => {
    const record = getSessionRecord(input.sessionId);
    if (!record || record.session_type !== 'codex' || record.codex_thread_id) return;

    const claimedThreadIds = getClaimedAgentIds('codex_thread_id', input.sessionId);

    const match = findCodexThreadMatch({
      cwd: input.cwd,
      initialPrompt: input.initialPrompt,
      startedAtMs,
      nowMs: Date.now(),
      claimedThreadIds,
    });
    if (match) {
      const claimed = setAgentIdIfNull(input.sessionId, 'codex_thread_id', match.id);
      if (claimed) {
        logger.info('session', 'Captured Codex thread ID', {
          sessionId: input.sessionId,
          codexThreadId: match.id,
        });
        deps.broadcastSessionUpdate(input.sessionId);
      }
      return;
    }

    if (Date.now() >= deadline) {
      logger.warn('session', 'Failed to capture Codex thread ID', {
        sessionId: input.sessionId,
        cwd: input.cwd,
      });
      return;
    }

    setTimeout(() => {
      poll().catch(() => { });
    }, 500);
  };

  poll().catch(() => { });
}

export function isCodexCommand(command: string): boolean {
  const normalized = basename(command).toLowerCase();
  return normalized === 'codex' || normalized === 'codex.exe';
}

export function buildCodexCreatePlan(ctx: AgentCreateContext): PreparedCreate {
  const { input, hookRuntime } = ctx;
  // Only enable hooks when the command is a recognized Codex binary and
  // the hook bridge is ready — matches the original isCodexCommand guard.
  const bridgeReady = ctx.agentHookBridgeReady && isCodexCommand(ctx.command);
  const hookMode = bridgeReady && hookRuntime.state === 'ready' ? 'live' : 'fallback';

  const args: string[] = [];
  // The `hooks` feature is stable + on by default (codex 0.136.0), so no
  // `--enable` is needed. But codex gates hook execution behind persisted
  // per-hook trust (`[hooks.state]` hashes in config.toml); whenever mcode
  // rewrites .codex/hooks.json the hash changes and the bridge silently
  // stops firing. mcode authored the bridge, so bypass trust for our runs.
  if (bridgeReady) args.push('--dangerously-bypass-hook-trust');
  // codex 0.128.0 dropped the `--full-auto` shortcut; expand it explicitly.
  // `on-failure` was deprecated in 0.136.0 — `on-request` is the recommended
  // approval policy for interactive runs.
  if (input.permissionMode === 'fullAuto') args.push('--sandbox', 'workspace-write', '--ask-for-approval', 'on-request');
  if (input.permissionMode === 'bypassAll') args.push('--dangerously-bypass-approvals-and-sandbox');
  if (input.initialPrompt) args.push(input.initialPrompt);

  return {
    hookMode,
    args,
    env: bridgeReady && hookRuntime.port
      ? { MCODE_HOOK_PORT: String(hookRuntime.port) }
      : {},
    dbFields: { permissionMode: input.permissionMode ?? null },
  };
}

export function buildCodexResumePlan(ctx: AgentPrepareResumeContext): PreparedResume {
  if (!ctx.row.codexThreadId) throw new Error('Cannot resume: no Codex thread ID recorded');

  const codexBridgeReady = ctx.agentHookBridgeReady && ctx.hookRuntime.state === 'ready';
  const hookMode = codexBridgeReady ? 'live' : 'fallback';

  const args: string[] = [];
  // Bypass codex's persisted hook-trust gate for mcode-authored bridge hooks
  // (see buildCodexCreatePlan). Global flags must precede the `resume` subcommand.
  if (codexBridgeReady) args.push('--dangerously-bypass-hook-trust');
  if (ctx.row.permissionMode === 'fullAuto') args.push('--sandbox', 'workspace-write', '--ask-for-approval', 'on-request');
  if (ctx.row.permissionMode === 'bypassAll') args.push('--dangerously-bypass-approvals-and-sandbox');
  args.push('resume', ctx.row.codexThreadId);

  return {
    command: ctx.row.command || 'codex',
    cwd: ctx.row.cwd,
    args,
    env: codexBridgeReady && ctx.hookRuntime.port
      ? { MCODE_HOOK_PORT: String(ctx.hookRuntime.port) }
      : {},
    hookMode,
    logLabel: 'Codex',
    logContext: {
      codexThreadId: ctx.row.codexThreadId,
      cwd: ctx.row.cwd,
      hookMode,
    },
  };
}

/**
 * Poll-based state detection for Codex sessions.
 *
 * For hookMode 'live' sessions, hooks handle state transitions and
 * this polling is just a safety net.
 */
export function codexPollState(ctx: PtyPollContext): StateUpdate | null {
  if (
    (ctx.status === 'active' || ctx.status === 'idle') &&
    ctx.attentionLevel !== 'action' &&
    ctx.isQuiescent &&
    hasCodexPermissionPrompt(ctx.buffer)
  ) {
    return {
      status: 'waiting',
      attention: { level: 'action', reason: PERMISSION_PROMPT_REASON },
    };
  }

  // A quiet terminal also occurs during reasoning or a long-running tool. Once
  // Codex has delivered hooks, its Stop event signals turn completion.
  if (ctx.status === 'active' && ctx.isQuiescent && !ctx.hasLiveHookEvents) {
    if (ctx.hasPendingFollowUp) {
      return { status: 'idle' };
    }
    return {
      status: 'idle',
      attention: { level: 'action', reason: 'Codex finished — awaiting input' },
    };
  }
  return null;
}

function verifyCodexLaunchHooks(ctx: AgentCreateContext | AgentPrepareResumeContext, command: string, cwd: string) {
  // Pin the same home in the PTY environment: the broker can outlive the GUI
  // process and have a different inherited CODEX_HOME.
  const codexHome = resolve(cwd, ctx.accountEnv?.CODEX_HOME || process.env.CODEX_HOME || join(homedir(), '.codex'));
  let ready = false;
  if (isCodexCommand(command) && ctx.hookRuntime.state === 'ready' && ctx.hookRuntime.port) {
    try {
      ready = codexHookBridge.reconcile(codexHome);
    } catch (err) {
      logger.warn('session', 'Codex hook configuration failed for session home', {
        codexHome,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { codexHome, ready };
}

export function createCodexRuntimeAdapter(deps: {
  scheduleThreadCapture(input: ScheduleCodexThreadCaptureInput): void;
}): AgentRuntimeAdapter {
  return {
    sessionType: 'codex',
    prepareCreate(ctx: AgentCreateContext): PreparedCreate {
      const { codexHome, ready } = verifyCodexLaunchHooks(ctx, ctx.command, ctx.input.cwd);
      const plan = buildCodexCreatePlan({ ...ctx, agentHookBridgeReady: ready });
      plan.env.CODEX_HOME = codexHome;
      return plan;
    },
    afterCreate(ctx: AgentPostCreateContext): void {
      // Under live hooks, the SessionStart hook delivers the thread id
      // deterministically (see session-manager handleHookEvent). The sqlite
      // poll is only the fallback for sessions running without codex hooks.
      if (ctx.hookMode === 'live') return;
      deps.scheduleThreadCapture({
        sessionId: ctx.sessionId,
        cwd: ctx.cwd,
        startedAt: ctx.startedAt,
        initialPrompt: ctx.initialPrompt,
      });
    },
    prepareResume(ctx: AgentPrepareResumeContext): PreparedResume {
      const { codexHome, ready } = verifyCodexLaunchHooks(ctx, ctx.row.command || 'codex', ctx.row.cwd);
      const plan = buildCodexResumePlan({ ...ctx, agentHookBridgeReady: ready });
      plan.env.CODEX_HOME = codexHome;
      return plan;
    },
    pollState: codexPollState,
  };
}
