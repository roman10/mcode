import type { EffortLevel, PermissionMode } from './constants';
import type { SessionSchedule } from './types-schedules';

// --- Terminal Config ---

export interface TerminalConfig {
  scrollbackLines?: number; // undefined = use DEFAULT_SCROLLBACK_LINES
}

// --- Session ---

export type SessionType = 'claude' | 'codex' | 'gemini' | 'copilot' | 'agy' | 'terminal';
export type SessionStatus = 'starting' | 'active' | 'idle' | 'waiting' | 'detached' | 'ended';
export type SessionAttentionLevel = 'none' | 'info' | 'action';

/** Lifecycle of the tool call an activity describes. */
export type ToolActivityState = 'running' | 'done' | 'failed';

/**
 * One-line, human-readable summary of what a session's agent is doing
 * (e.g. verb "Run", target "pnpm test"). Produced by `summarizeToolActivity`
 * in `tool-activity.ts`; bounded and redacted — never the raw tool input.
 * `verb` is empty for tools shown by name only (MCP / unknown tools).
 */
export interface ToolActivity {
  verb: string;
  target: string;
  state: ToolActivityState;
}

export interface SessionInfo {
  sessionId: string;
  label: string;
  cwd: string;
  /** Undefined until detected. An empty string represents Unassigned. */
  projectPath?: string;
  /** Undefined uses automatic detection. An empty string represents Unassigned. */
  projectOverride?: string;
  status: SessionStatus;
  permissionMode?: PermissionMode;
  effort?: EffortLevel;
  enableAutoMode?: boolean;
  allowBypassPermissions?: boolean;
  worktree: string | null;
  startedAt: string; // ISO 8601
  endedAt: string | null;

  claudeSessionId: string | null;
  codexThreadId: string | null;
  geminiSessionId: string | null;
  copilotSessionId: string | null;
  lastTool: string | null;
  /** Null for rows written before the activity line existed; display falls back to `lastTool`. */
  lastActivity: ToolActivity | null;
  lastEventAt: string | null;
  attentionLevel: SessionAttentionLevel;
  attentionReason: string | null;
  hookMode: 'live' | 'fallback';
  sessionType: SessionType;
  terminalConfig: TerminalConfig;
  accountId: string | null;
  autoClose: boolean;
  model: string | null;
  isTest: boolean;
  /** Set while the session is parked until a time. */
  schedule: SessionSchedule | null;
}

export interface SessionCreateInput {
  cwd: string;
  label?: string;
  initialPrompt?: string;
  model?: string;
  permissionMode?: PermissionMode;
  effort?: EffortLevel;
  enableAutoMode?: boolean;
  allowBypassPermissions?: boolean;
  worktree?: string;
  command?: string;
  args?: string[];
  sessionType?: SessionType;
  accountId?: string;
  initialCommand?: string;
  autoClose?: boolean;
  isTest?: boolean;
}

/**
 * Where New Session defaults came from: 'project' (folder and settings from
 * the board project's sessions), 'project-cwd' (folder from the project,
 * settings from the global last session of the agent), 'project-folder'
 * (folder from the project; no session of the agent exists to reuse
 * settings from) or 'global'.
 */
export type SessionDefaultsSource = 'project' | 'project-cwd' | 'project-folder' | 'global';

export interface SessionDefaults {
  cwd: string;
  permissionMode?: PermissionMode;
  effort?: EffortLevel;
  enableAutoMode?: boolean;
  accountId?: string;
  model?: string;
  /** Set by session:get-last-defaults. */
  source?: SessionDefaultsSource;
}

// --- External (non-mcode) Claude Code sessions ---

export interface ExternalSessionInfo {
  claudeSessionId: string;
  cwd: string;
  startedAt: string; // ISO 8601
  slug: string;
  customTitle?: string; // meaningful title from Claude Code, when available
}
