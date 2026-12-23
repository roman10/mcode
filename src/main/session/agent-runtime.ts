import { isAgentSessionType, type AgentSessionType } from '../../shared/session-agents';
import type {
  HookRuntimeInfo,
  SessionAttentionLevel,
  SessionCreateInput,
  SessionStatus,
} from '../../shared/types';

export interface AgentPostCreateContext {
  sessionId: string;
  cwd: string;
  startedAt: string;
  command: string;
  initialPrompt?: string;
  /** Whether agent-native hooks are live for this session. When 'live', the
   *  hook delivers the agent session/thread id deterministically, so poll-based
   *  capture fallbacks should stand down. */
  hookMode: 'live' | 'fallback';
}

export interface AgentResumeRow {
  command: string | null;
  cwd: string;
  codexThreadId: string | null;
  geminiSessionId: string | null;
  claudeSessionId: string | null;
  copilotSessionId: string | null;
  permissionMode: string | null;
  effort: string | null;
  enableAutoMode: boolean;
  allowBypassPermissions: boolean;
  worktree: string | null;
}

export interface AgentPrepareResumeContext {
  sessionId: string;
  row: AgentResumeRow;
  hookRuntime: HookRuntimeInfo;
  agentHookBridgeReady: boolean;
  accountEnv?: Record<string, string>;
}

export interface PreparedResume {
  command: string;
  cwd: string;
  args: string[];
  env: Record<string, string>;
  hookMode: 'live' | 'fallback';
  logLabel: string;
  logContext: Record<string, unknown>;
}

// --- Create types ---

/** Context passed to an adapter's prepareCreate method. */
export interface AgentCreateContext {
  input: SessionCreateInput;
  command: string;
  hookRuntime: HookRuntimeInfo;
  agentHookBridgeReady: boolean;
  accountEnv?: Record<string, string>;
}

/** Result from an adapter's prepareCreate: hook mode, CLI args, env, and DB fields. */
export interface PreparedCreate {
  hookMode: 'live' | 'fallback';
  args: string[];
  env: Record<string, string>;
  dbFields: {
    permissionMode?: string | null;
    effort?: string | null;
    enableAutoMode?: number | null;
    allowBypassPermissions?: number | null;
    worktree?: string | null;
    model?: string | null;
  };
}

// --- Polling types ---

/** Context passed to an adapter's pollState method during fallback polling. */
export interface PtyPollContext {
  sessionId: string;
  status: SessionStatus;
  attentionLevel: SessionAttentionLevel;
  lastTool: string | null;
  buffer: string;
  lastDataAt: number;
  isQuiescent: boolean;
  /** The current process has delivered a hook since create or resume. */
  hasLiveHookEvents: boolean;
  /** A queued task or a schedule will continue the session, so a finished turn needs no attention. */
  hasPendingFollowUp: boolean;
}

/** Result from an adapter's pollState: a status change with optional attention update. */
export interface StateUpdate {
  status: SessionStatus;
  attention?: { level: SessionAttentionLevel; reason: string | null };
}

// --- Adapter interface ---

export interface AgentRuntimeAdapter {
  sessionType: AgentSessionType;
  prepareCreate?(ctx: AgentCreateContext): PreparedCreate;
  afterCreate?(ctx: AgentPostCreateContext): void;
  prepareResume?(ctx: AgentPrepareResumeContext): PreparedResume;
  pollState?(ctx: PtyPollContext): StateUpdate | null;
}

// Partial: retired agents (e.g. 'gemini') have no runtime adapter; lookups for
// them return null and their historical sessions are non-launchable.
export type AgentRuntimeAdapterMap = Partial<Record<AgentSessionType, AgentRuntimeAdapter>>;

export function getAgentRuntimeAdapter(
  sessionType: string | undefined,
  adapters: AgentRuntimeAdapterMap,
): AgentRuntimeAdapter | null {
  return (isAgentSessionType(sessionType) ? adapters[sessionType] : null) ?? null;
}
