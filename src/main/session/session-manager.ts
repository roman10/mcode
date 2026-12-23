import { randomUUID } from 'node:crypto';
import { basename, isAbsolute, join, normalize } from 'node:path';
import { homedir } from 'node:os';
import { readdir, realpath, open as fsOpen } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import type { WebContents } from 'electron';
import type { IObservablePtyManager } from '../../shared/pty-manager-interface';
import type { AccountService } from '../accounts';
import { logger } from '../logger';
import {
  type SessionUpdate,
  type SessionHookStateRow,
  getSession as repoGetSession,
  getSessionRecord,
  listSessions as repoListSessions,
  countSessionsByAttentionLevel as repoCountSessionsByAttentionLevel,
  getSessionStatus,
  getSessionHookState,
  getActiveAgentStates,
  getPollableSessionRow,
  getDetachedSessions,
  countActiveSessions as repoCountActiveSessions,
  hasActiveAgentSessions as repoHasActiveAgentSessions,
  getNewSessionDefaults,
  lookupByClaudeSessionId as repoLookupByClaudeSessionId,
  getDistinctCwds,
  findConflictingLabels,
  getTrackedClaudeSessionIds,
  getEndedSessionIds,
  getEmptyEndedSessionIds,
  getEndedTestSessionIds,
  getActiveTestSessionIds as repoGetActiveTestSessionIds,
  hasPendingFollowUpForSession,
  insertSession,
  setSessionSchedule,
  unmarkScheduledTasks,
  updateSession,
  updateAutoLabel,
  setAgentIdIfNull,
  deleteSessionWithEvents,
  deleteSessionsWithEvents,
  markAllEnded,
  markAllDetached,
  markTerminalSessionsEnded,
  clearSessionAttention,
  clearAllAttention as repoClearAllAttention,
  clearTestAttention as repoClearTestAttention,
  getSessionIdByCopilotSessionId,
} from './session-repository';
import { extractLatestModel } from '../trackers/jsonl-usage-parser';
import { normalizeModelVersion, normalizeCopilotModel } from '../trackers/token-cost';
import { isAgentSession, AGENT_SESSION_TYPES, getAgentDefinition, type AgentSessionType } from '../../shared/session-agents';
import { normalizeAgentLabel } from '../../shared/label-utils';
import { TerminalTitleMonitor } from '../pty/terminal-title-tracker';
import { getTranscriptPath } from './transcript-path';
import { resolveCodexLabel } from './codex-terminal-link';
import { readCodexTurns, readSessionTranscript, codexSessionsDirFromEnv } from './transcript-reader';
import { compact } from './compactor';
import {
  buildSessionLabel,
  getDefaultSessionCommand,
  truncatePromptToLabel,
  prefixSessionLabel,
} from './session-launch';
import {
  getAgentRuntimeAdapter,
  type AgentRuntimeAdapterMap,
  type PreparedCreate,
  type PreparedResume,
} from './agent-runtime';
import { createClaudeRuntimeAdapter } from './agent-runtimes/claude-runtime';
import {
  createCodexRuntimeAdapter,
  scheduleCodexThreadCapture,
} from './agent-runtimes/codex-runtime';
import {
  createCopilotRuntimeAdapter,
  scheduleCopilotSessionCapture,
} from './agent-runtimes/copilot-runtime';
import { createAgyRuntimeAdapter } from './agent-runtimes/agy-runtime';
import {
  computeTransition,
  resolveAttention,
} from './session-state-machine';
import type { ActivityAction, HookEventName } from './session-state-machine';
import {
  parseToolActivity,
  serializeToolActivity,
  settleToolActivity,
  summarizeToolActivity,
} from '../../shared/tool-activity';
import { untruncatedToolInput } from '../hooks/hook-utils';
import {
  DEFAULT_COLS,
  DEFAULT_ROWS,
  HANDOFF_SEED_MAX_CHARS,
  HOOK_TOOL_INPUT_MAX_BYTES,
  POLL_TAIL_BYTES,
  SESSION_LABEL_MAX_LEN,
} from '../../shared/constants';
import { SessionEventStore } from './session-event-store';
import { LayoutRepository } from './layout-repository';
import { SessionTimerRegistry } from './session-timer-registry';
import { ClaudeTranscriptRefresher } from './claude-transcript-refresher';
import { SessionBroadcaster, type SessionUpdateListener } from './session-broadcaster';
import { resolveSessionProject } from './session-project';

export type { SessionUpdateListener };
import type {
  SessionInfo,
  SessionStatus,
  SessionAttentionLevel,
  SessionCreateInput,
  ExternalSessionInfo,
  HookEvent,
  HookRuntimeInfo,
  TerminalConfig,
} from '../../shared/types';

/**
 * Strip a leading agent icon (and any whitespace after it) from a session label.
 * Mirrors the renderer's splitLabelIcon: handles both Claude's canonical ✳ and its
 * Braille spinner range (U+2800–U+28FF), plus the explicit icons of every other
 * registered agent. Used during fork to carry the meaningful label text across.
 */
function stripAgentIconPrefix(label: string): string {
  // Claude's canonical ✳ (U+2733) plus its Braille spinner range (U+2800–U+28FF).
  // Same character set as the renderer's splitLabelIcon.
  const claudeMatch = label.match(/^[⠀-⣿✳]\s*/);
  if (claudeMatch) return label.slice(claudeMatch[0].length);
  for (const sessionType of AGENT_SESSION_TYPES) {
    if (sessionType === 'claude') continue;
    const icon = getAgentDefinition(sessionType)?.icon;
    if (icon && label.startsWith(icon)) return label.slice(icon.length).trimStart();
  }
  return label;
}

/**
 * Extract the last `customTitle` from a Claude Code JSONL file.
 * Reads the tail of the file (up to 8KB) and scans backwards for a
 * `{"type":"custom-title","customTitle":"..."}` entry.
 *
 * 8KB is sufficient because Claude Code writes/updates customTitle entries
 * as the session progresses, so the latest one is near the end of the file.
 * Increase if titles are ever missed for very long conversations.
 */
async function extractCustomTitle(fh: FileHandle, fileSize: number, headChunk: string): Promise<string | undefined> {
  let searchChunk: string;
  if (fileSize <= 4096) {
    searchChunk = headChunk;
  } else {
    const tailSize = Math.min(8192, fileSize);
    const buf = Buffer.alloc(tailSize);
    await fh.read(buf, 0, tailSize, fileSize - tailSize);
    const raw = buf.toString('utf-8');
    // Discard first partial line (may be split mid-UTF-8 character)
    const firstNewline = raw.indexOf('\n');
    searchChunk = firstNewline >= 0 ? raw.slice(firstNewline + 1) : raw;
  }

  const lines = searchChunk.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].includes('"custom-title"')) {
      try {
        const obj = JSON.parse(lines[i]) as { customTitle?: string };
        if (obj.customTitle) return obj.customTitle;
      } catch { /* skip malformed line */ }
    }
  }
  return undefined;
}

/**
 * Apply the state machine's activity action to the stored activity line.
 * Returns the serialized value to write, null to clear it, or undefined to
 * leave it unchanged. Only the bounded, redacted summary is ever stored —
 * the tool input itself never reaches the sessions table (or the logs).
 */
function resolveActivityUpdate(
  action: ActivityAction,
  event: HookEvent,
  row: SessionHookStateRow,
): string | null | undefined {
  switch (action.type) {
    case 'preserve':
      return undefined;
    case 'clear':
      return null;
    case 'settle': {
      const current = parseToolActivity(row.last_activity);
      return current?.state === 'running' ? serializeToolActivity(settleToolActivity(current)) : undefined;
    }
    case 'set': {
      if (!event.toolName) return undefined;
      // Prefer the cwd the agent reports (e.g. its worktree) over the launch cwd.
      const cwd = typeof event.payload.cwd === 'string' ? event.payload.cwd : row.cwd;
      return serializeToolActivity(summarizeToolActivity({
        toolName: event.toolName,
        toolInput: untruncatedToolInput(event),
        state: action.state,
        cwd,
        homeDir: homedir(),
      }));
    }
  }
}

function extractExternalCwd(headChunk: string, scannedCwd: string): string {
  // Transcript headers can be metadata-only, with the cwd recorded on an early message.
  for (const line of headChunk.split('\n')) {
    if (!line.includes('"cwd"')) continue;
    try {
      const cwd = (JSON.parse(line) as { cwd?: unknown }).cwd;
      if (typeof cwd === 'string' && isAbsolute(cwd)) return cwd;
    } catch { /* skip malformed or partial lines */ }
  }
  return scannedCwd;
}

export class SessionManager {
  private ptyManager: IObservablePtyManager;
  private hookRuntimeGetter: () => HookRuntimeInfo;
  private accountManager: AccountService;
  /** Sessions that have already received a prompt-based auto-label (first UserPromptSubmit only). */
  private promptLabelledSessions = new Set<string>();
  /** When each session was resumed, until something shows that its agent accepts input. */
  private readonly resumedAt = new Map<string, number>();
  /** Coalesces outbound IPC + manages in-process status/change listeners. */
  private broadcaster: SessionBroadcaster;
  private readonly detectingProjects = new Set<string>();
  /** Per-session timers (quiescence, pending detection, startup, auto-delete). */
  private timers: SessionTimerRegistry;
  /** Coalesces transcript-driven Claude model refreshes during hook bursts. */
  private transcriptRefresher: ClaudeTranscriptRefresher;
  private eventStore: SessionEventStore;
  readonly layoutRepo: LayoutRepository;
  private agentRuntimeAdapters: AgentRuntimeAdapterMap;
  /** Turns OSC 0/2 titles in PTY output into throttled auto-label updates. */
  private titleMonitor: TerminalTitleMonitor;

  /** Per-agent hook bridge readiness, keyed by session type (e.g. 'codex', 'copilot'). */
  hookBridgeReady: Record<string, boolean> = {};

  constructor(
    ptyManager: IObservablePtyManager,
    getWebContents: () => WebContents | null,
    hookRuntimeGetter: () => HookRuntimeInfo,
    accountManager: AccountService,
  ) {
    this.ptyManager = ptyManager;
    this.hookRuntimeGetter = hookRuntimeGetter;
    this.accountManager = accountManager;
    this.eventStore = new SessionEventStore(HOOK_TOOL_INPUT_MAX_BYTES);
    this.layoutRepo = new LayoutRepository();
    this.broadcaster = new SessionBroadcaster(getWebContents, (id) => this.get(id));
    this.timers = new SessionTimerRegistry({
      quiescenceDelayMs: SessionManager.PTY_QUIESCENCE_MS + SessionManager.QUIESCENCE_TIMER_SLACK_MS,
      startupTimeoutMs: 15_000,
      autoDeleteDelayMs: 500,
      onDetect: (id) => this.detectSessionState(id),
      onAutoDelete: (id) => {
        const session = this.get(id);
        if (session?.schedule || session?.attentionLevel === 'action') return;
        try {
          this.delete(id);
        } catch {
          // Session may already be deleted
        }
      },
    });
    this.transcriptRefresher = new ClaudeTranscriptRefresher(
      (id, path) => this.updateModelFromTranscript(id, path),
    );
    this.agentRuntimeAdapters = {
      claude: createClaudeRuntimeAdapter(),
      codex: createCodexRuntimeAdapter({
        scheduleThreadCapture: (input) => scheduleCodexThreadCapture(input, {
          broadcastSessionUpdate: (sessionId) => this.broadcastSessionUpdate(sessionId),
        }),
      }),
      copilot: createCopilotRuntimeAdapter({
        scheduleSessionCapture: (input) => scheduleCopilotSessionCapture(input, {
          broadcastSessionUpdate: (sessionId) => this.broadcastSessionUpdate(sessionId),
        }),
      }),
      agy: createAgyRuntimeAdapter(),
    };

    // Event-driven session state detection. Per-chunk detection catches
    // non-quiescence-gated transitions (e.g., user-choice menus where lastTool
    // is already set by PreToolUse); the quiescence timer (re-armed each chunk)
    // catches idle ❯ and permission-prompt detections that need a settled
    // buffer. The 60s safety interval in main/index.ts is a backstop only.
    this.ptyManager.on('pty.data', (id) => this.timers.armDetection(id));
    this.ptyManager.on('pty.exit', (id) => this.timers.clearDetection(id));

    // Auto-label from the terminal title (e.g. Claude Code sets a meaningful
    // title via OSC 0). Parsed here from the PTY stream rather than in the
    // renderer's xterm so hidden, disposed or never-mounted terminals still
    // update. setAutoLabel only applies while the label is not user-set.
    // These run inside broker event listeners and a throttle timer: never let
    // a DB error escape.
    const guard = (id: string, fn: () => void): void => {
      try {
        fn();
      } catch (err) {
        logger.warn('session', 'Failed to apply terminal title label', { sessionId: id, error: String(err) });
      }
    };
    this.titleMonitor = new TerminalTitleMonitor({
      normalize: (id, title) => {
        const sessionType = getSessionRecord(id)?.session_type;
        return sessionType ? normalizeAgentLabel(title, sessionType) : title;
      },
      onTitle: (id, label) => guard(id, () => this.setAutoLabel(id, label)),
    });
    this.ptyManager.on('pty.data', (id, data) => guard(id, () => this.titleMonitor.feed(id, data)));
    this.ptyManager.on('pty.exit', (id) => guard(id, () => this.titleMonitor.remove(id)));
  }

  /** Subscribe to session status transitions (used by TaskQueue, SleepBlocker). */
  onSessionUpdated(listener: SessionUpdateListener): () => void {
    return this.broadcaster.onSessionUpdated(listener);
  }

  /**
   * Subscribe to any broadcasted session change (status, attentionLevel,
   * label, model, etc.). Fires once per coalesced flush of
   * `broadcastSessionUpdate`. Unlike onSessionUpdated, no status transition
   * is required.
   */
  onSessionsChanged(listener: () => void): () => void {
    return this.broadcaster.onSessionsChanged(listener);
  }

  broadcastSessionUpdate(sessionId: string): void {
    this.broadcaster.broadcastSessionUpdate(sessionId);
  }

  /**
   * Subscribe to every hook event handleHookEvent processed — from the hook
   * server and from devtools injection alike — after the session state was
   * updated. Not fired for unknown or already-ended sessions.
   */
  onHookEvent(listener: (event: HookEvent) => void): () => void {
    return this.broadcaster.onHookEvent(listener);
  }

  async detectSessionProjects(sessions: SessionInfo[]): Promise<void> {
    const sessionsByFolder = new Map<string, SessionInfo[]>();
    for (const session of sessions) {
      if (session.projectPath || this.detectingProjects.has(session.sessionId)) continue;
      this.detectingProjects.add(session.sessionId);
      const folderSessions = sessionsByFolder.get(session.cwd) ?? [];
      folderSessions.push(session);
      sessionsByFolder.set(session.cwd, folderSessions);
    }

    const folders = sessionsByFolder.entries();
    const detect = async () => {
      for (const [cwd, folderSessions] of folders) {
        try {
          const projectPath = await resolveSessionProject(cwd);
          for (const session of folderSessions) {
            if (session.projectPath !== projectPath && updateSession(session.sessionId, { projectPath })) {
              this.broadcastSessionUpdate(session.sessionId);
            }
          }
        } catch (error) {
          logger.warn('session', 'Could not detect session project', { cwd, error: String(error) });
        } finally {
          for (const session of folderSessions) this.detectingProjects.delete(session.sessionId);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, sessionsByFolder.size) }, detect));
  }

  async setProject(sessionId: string, projectPath: string | null): Promise<void> {
    let projectOverride = projectPath;
    if (projectPath !== null && projectPath !== '') {
      if (typeof projectPath !== 'string' || !isAbsolute(projectPath)) {
        throw new Error('Project folder must be an absolute path');
      }
      projectOverride = await realpath(projectPath).catch(() => normalize(projectPath));
    }
    if (!updateSession(sessionId, { projectOverride })) throw new Error('Session no longer exists');
    this.broadcastSessionUpdate(sessionId);
  }

  private nextDisambiguatedLabel(cwd: string): string {
    const base = basename(cwd);
    const labels = findConflictingLabels(base);
    if (labels.length === 0) return base;
    let max = 1;
    for (const label of labels) {
      if (label === base) continue;
      const match = label.match(/\((\d+)\)$/);
      if (match) max = Math.max(max, parseInt(match[1], 10));
    }
    return `${base} (${max + 1})`;
  }

  create(input: SessionCreateInput): SessionInfo {
    const sessionId = randomUUID();
    const cwd = input.cwd;
    const sessionType = input.sessionType ?? 'claude';
    const isTerminal = sessionType === 'terminal';
    const { label, labelSource } = buildSessionLabel({
      sessionType,
      userLabel: input.label || null,
      initialPrompt: input.initialPrompt,
      nextDisambiguatedLabel: () => this.nextDisambiguatedLabel(cwd),
    });
    const startedAt = new Date().toISOString();

    const command = input.command ?? getDefaultSessionCommand(sessionType, process.env.SHELL ?? '/bin/zsh');
    const hookRuntime = this.hookRuntimeGetter();

    // Build account-specific environment overrides.
    // Applied for both agent and terminal sessions so that auth terminals
    // (terminal sessions with accountId) also see the correct HOME.
    const accountEnv = this.accountManager.getSessionEnv(input.accountId, sessionType);

    let hookMode: 'live' | 'fallback' = 'fallback';
    let args: string[] = [];
    let spawnEnv: Record<string, string> = {};
    let dbFields: PreparedCreate['dbFields'] = {};

    if (isTerminal) {
      if (input.args) args = [...input.args];
    } else {
      const agentRuntime = getAgentRuntimeAdapter(sessionType, this.agentRuntimeAdapters);
      if (!agentRuntime?.prepareCreate) {
        throw new Error(`No create handler for session type '${sessionType}'`);
      }
      const prepared = agentRuntime.prepareCreate({
        input,
        command,
        hookRuntime,
        agentHookBridgeReady: this.hookBridgeReady[sessionType] ?? false,
        accountEnv,
      });
      hookMode = prepared.hookMode;
      args = prepared.args;
      spawnEnv = prepared.env;
      dbFields = prepared.dbFields;
    }

    // Insert DB row FIRST so that onFirstData/onExit callbacks can UPDATE it.
    // If spawn fails, we delete the row.
    const accountId = input.accountId ?? null;
    insertSession({
      sessionId,
      label,
      labelSource,
      cwd,
      permissionMode: dbFields.permissionMode ?? null,
      startedAt,
      command,
      hookMode,
      sessionType,
      effort: dbFields.effort ?? null,
      enableAutoMode: dbFields.enableAutoMode ?? null,
      allowBypassPermissions: dbFields.allowBypassPermissions ?? null,
      worktree: dbFields.worktree ?? null,
      accountId,
      autoClose: input.autoClose === true ? 1 : 0,
      model: dbFields.model ?? null,
      isTest: input.isTest === true ? 1 : 0,
    });

    // Track account usage
    if (accountId) {
      this.accountManager.touchLastUsed(accountId);
    }

    try {
      this.ptyManager.spawn({
        id: sessionId,
        command,
        cwd,
        cols: DEFAULT_COLS,
        rows: DEFAULT_ROWS,
        args: args.length > 0 ? args : undefined,
        env: {
          MCODE_SESSION_ID: sessionId,
          ...spawnEnv,
          ...accountEnv,
        },
        onFirstData: () => {
          if (input.initialCommand) {
            // Session has pre-loaded work — mark active so the task queue
            // won't dispatch to it before the initial command is processed.
            this.updateStatus(sessionId, 'active');
            this.ptyManager.write(sessionId, input.initialCommand + '\n');
          } else {
            // Only transition from 'starting' — hook events (SessionStart,
            // PermissionRequest, etc.) may have already advanced the status.
            const current = this.get(sessionId);
            if (current?.status === 'starting') {
              this.updateStatus(sessionId, isAgentSession(sessionType) ? 'idle' : 'active');
            }
          }
        },
        onExit: () => {
          this.updateStatus(sessionId, 'ended');
        },
      });
    } catch (err) {
      // Spawn failed — remove the row we just inserted
      deleteSessionWithEvents(sessionId);
      throw err;
    }

    // Safety net: if still starting after 15s, force-transition
    this.timers.armStartup(sessionId, () => {
      const s = this.get(sessionId);
      if (s && s.status === 'starting') {
        const targetStatus = isAgentSession(sessionType) && !input.initialCommand ? 'idle' : 'active';
        logger.warn('session', 'Starting timeout, forcing status', { sessionId, targetStatus });
        this.updateStatus(sessionId, targetStatus);
      }
    });

    logger.info('session', 'Created session', { sessionId, cwd, label, hookMode });

    const agentRuntime = getAgentRuntimeAdapter(sessionType, this.agentRuntimeAdapters);
    agentRuntime?.afterCreate?.({
      sessionId,
      cwd,
      startedAt,
      command,
      initialPrompt: input.initialPrompt,
      hookMode,
    });

    const session = this.get(sessionId)!;
    this.broadcaster.sendDirect('session:created', session);
    void this.detectSessionProjects([session]);
    return session;
  }

  /** Resume an ended agent session in place. */
  resume(sessionId: string, accountId?: string): SessionInfo {
    const row = getSessionRecord(sessionId);

    if (!row) throw new Error(`Session not found: ${sessionId}`);
    if (row.status !== 'ended') throw new Error(`Session is not ended (status: ${row.status})`);

    const agentRuntime = getAgentRuntimeAdapter(row.session_type, this.agentRuntimeAdapters);
    if (!agentRuntime?.prepareResume) {
      throw new Error(`Cannot resume: no resume handler for session type '${row.session_type}'`);
    }

    const effectiveAccountId = accountId ?? row.account_id ?? undefined;
    const accountEnv = this.accountManager.getSessionEnv(effectiveAccountId, row.session_type);
    const prepared = agentRuntime.prepareResume({
      sessionId,
      row: {
        command: row.command,
        cwd: row.cwd,
        codexThreadId: row.codex_thread_id,
        geminiSessionId: row.gemini_session_id,
        claudeSessionId: row.claude_session_id,
        copilotSessionId: row.copilot_session_id,
        permissionMode: row.permission_mode,
        effort: row.effort,
        enableAutoMode: row.enable_auto_mode === 1,
        allowBypassPermissions: row.allow_bypass_permissions === 1,
        worktree: row.worktree,
      },
      hookRuntime: this.hookRuntimeGetter(),
      agentHookBridgeReady: this.hookBridgeReady[row.session_type] ?? false,
      accountEnv,
    });

    // Account handling (generic for all agents)
    if (accountId && accountId !== row.account_id) {
      updateSession(sessionId, { accountId });
    }
    prepared.env = { ...prepared.env, ...accountEnv };

    // Promote auto-labels to 'user' so generic startup OSC titles don't overwrite them
    if (row.label_source === 'auto') {
      updateSession(sessionId, { labelSource: 'user' });
    }

    // Restore prompt-labelled tracking for label-static agents (Codex, Copilot, …):
    // a resumed session already has its first-prompt label, so don't relabel.
    if (getAgentDefinition(row.session_type)?.autoLabelFromFirstPrompt === true) {
      this.promptLabelledSessions.add(sessionId);
    }

    return this.resumeWithPreparedPlan(sessionId, prepared);
  }

  private resumeWithPreparedPlan(sessionId: string, prepared: PreparedResume): SessionInfo {
    updateSession(sessionId, {
      status: 'starting',
      endedAt: null,
      hookMode: prepared.hookMode,
      autoClose: 0,
      lastTool: null,
      lastActivity: null,
      lastEventAt: null,
      attentionLevel: 'none',
      attentionReason: null,
    });
    this.resumedAt.set(sessionId, Date.now());

    try {
      this.ptyManager.spawn({
        id: sessionId,
        command: prepared.command,
        cwd: prepared.cwd,
        cols: DEFAULT_COLS,
        rows: DEFAULT_ROWS,
        args: prepared.args,
        env: {
          MCODE_SESSION_ID: sessionId,
          ...prepared.env,
        },
        onFirstData: () => {
          this.updateStatus(sessionId, 'idle');
        },
        onExit: () => {
          this.updateStatus(sessionId, 'ended');
        },
      });
    } catch (err) {
      updateSession(sessionId, { status: 'ended', endedAt: new Date().toISOString() });
      throw err;
    }

    this.timers.armStartup(sessionId, () => {
      const s = this.get(sessionId);
      if (s && s.status === 'starting') {
        logger.warn('session', 'Starting timeout, forcing idle', { sessionId });
        this.updateStatus(sessionId, 'idle');
      }
    });

    logger.info('session', `Resumed ${prepared.logLabel} session`, {
      sessionId,
      ...prepared.logContext,
    });

    const session = this.get(sessionId)!;
    this.broadcastSessionUpdate(sessionId);
    return session;
  }

  /**
   * Cross-CLI handoff: read the source session's transcript, optionally compact
   * it via a headless CLI invocation, and spawn a new session in the target CLI
   * seeded with that text as its first user message. The source session is left
   * untouched (running stays running, ended stays ended). Returns the new session.
   */
  async forkSession(
    sourceSessionId: string,
    targetCli: AgentSessionType,
    mode: 'compacted' | 'full',
  ): Promise<SessionInfo> {
    const source = getSessionRecord(sourceSessionId);
    if (!source) throw new Error(`Session not found: ${sourceSessionId}`);
    if (source.session_type === targetCli) {
      throw new Error(`Cannot fork to the same CLI (${targetCli})`);
    }
    if (!isAgentSession(source.session_type)) {
      throw new Error(`Cannot fork a ${source.session_type} session`);
    }

    const sourceCli = source.session_type as AgentSessionType;

    // Resolve the source account env once; reused for codex transcript-dir
    // resolution and (in compacted mode) the headless compaction call.
    const sourceAccountEnv = this.accountManager.getSessionEnv(
      source.account_id ?? undefined,
      sourceCli,
    );
    const ptyReplayBuffer = this.ptyManager.getReplayData(sourceSessionId) ?? '';
    const transcript = await readSessionTranscript({
      sessionType: sourceCli,
      cwd: source.cwd,
      claudeSessionId: source.claude_session_id,
      codexThreadId: source.codex_thread_id,
      codexSessionsDir: codexSessionsDirFromEnv(sourceAccountEnv),
      ptyReplayBuffer,
    });

    if (!transcript.trim()) {
      throw new Error(
        'No transcript available to hand off. ' +
        (sourceCli === 'claude'
          ? 'The Claude JSONL transcript could not be read.'
          : `Forking a ${sourceCli} session requires it to be running so its scrollback is available.`),
      );
    }

    let seed: string;
    if (mode === 'compacted') {
      // Prefer the source CLI for compaction: it knows the conversation style and
      // the user is already authenticated against it. Falls through to other
      // CLIs internally if source has no headless mode.
      const result = await compact({
        transcript,
        preferCli: sourceCli,
        env: sourceAccountEnv,
      });
      seed = `Continuing from a ${sourceCli} session. Summary of prior work:\n\n${result.summary}`;
    } else {
      const truncated = transcript.length > HANDOFF_SEED_MAX_CHARS;
      const body = truncated
        ? `${transcript.slice(0, HANDOFF_SEED_MAX_CHARS)}\n\n[transcript truncated]`
        : transcript;
      seed = `Continuing from a ${sourceCli} session. Full transcript follows:\n\n${body}`;
    }

    // Carry over the source's meaningful label text (without its agent-icon
    // prefix) so the fork is recognisable in the sidebar. Without this,
    // create()'s auto-label logic would derive the label from the seed text's
    // first line ("Continuing from a claude session…") and every fork would
    // look the same.
    const carriedLabel = stripAgentIconPrefix(source.label).slice(0, SESSION_LABEL_MAX_LEN);

    // Hand off via the existing create() path so all adapter wiring (account env,
    // hook bridge, label generation, afterCreate capture) runs identically to a
    // user-initiated new session.
    return this.create({
      cwd: source.cwd,
      sessionType: targetCli,
      label: carriedLabel || undefined,
      initialPrompt: seed,
      accountId: source.account_id ?? undefined,
    });
  }

  /**
   * Run only the compaction half of a handoff so the dialog can show a preview
   * before the user commits. Source session is not modified and no new session
   * is created. Returns the summary text and the CLI that produced it.
   */
  async previewHandoff(sourceSessionId: string): Promise<{ summary: string; usedCli: AgentSessionType }> {
    const source = getSessionRecord(sourceSessionId);
    if (!source) throw new Error(`Session not found: ${sourceSessionId}`);
    if (!isAgentSession(source.session_type)) {
      throw new Error(`Cannot preview handoff for a ${source.session_type} session`);
    }
    const sourceCli = source.session_type as AgentSessionType;

    const sourceAccountEnv = this.accountManager.getSessionEnv(
      source.account_id ?? undefined,
      sourceCli,
    );
    const ptyReplayBuffer = this.ptyManager.getReplayData(sourceSessionId) ?? '';
    const transcript = await readSessionTranscript({
      sessionType: sourceCli,
      cwd: source.cwd,
      claudeSessionId: source.claude_session_id,
      codexThreadId: source.codex_thread_id,
      codexSessionsDir: codexSessionsDirFromEnv(sourceAccountEnv),
      ptyReplayBuffer,
    });
    if (!transcript.trim()) {
      throw new Error('No transcript available to summarize.');
    }

    return compact({ transcript, preferCli: sourceCli, env: sourceAccountEnv });
  }

  /** Import and resume an external Claude Code session not tracked by mcode. */
  importExternal(claudeSessionId: string, cwd: string, providedLabel?: string): SessionInfo {
    const sessionId = randomUUID();
    const label = providedLabel || `Imported: ${claudeSessionId.slice(0, 8)}`;
    const startedAt = new Date().toISOString();

    const hookRuntime = this.hookRuntimeGetter();
    const hookMode = hookRuntime.state === 'ready' ? 'live' : 'fallback';

    insertSession({
      sessionId,
      label,
      cwd,
      startedAt,
      claudeSessionId,
      hookMode,
      sessionType: 'claude',
    });

    const args = ['--resume', claudeSessionId];
    this.resumedAt.set(sessionId, Date.now());

    try {
      this.ptyManager.spawn({
        id: sessionId,
        command: 'claude',
        cwd,
        cols: DEFAULT_COLS,
        rows: DEFAULT_ROWS,
        args,
        env: { MCODE_SESSION_ID: sessionId },
        onFirstData: () => {
          // Imported session waits for user input — idle is accurate.
          this.updateStatus(sessionId, 'idle');
        },
        onExit: () => {
          this.updateStatus(sessionId, 'ended');
        },
      });
    } catch (err) {
      deleteSessionWithEvents(sessionId);
      throw err;
    }

    // Safety net: if still starting after 15s, force-transition to idle
    this.timers.armStartup(sessionId, () => {
      const s = this.get(sessionId);
      if (s && s.status === 'starting') {
        logger.warn('session', 'Starting timeout, forcing idle', { sessionId });
        this.updateStatus(sessionId, 'idle');
      }
    });

    logger.info('session', 'Imported external session', { sessionId, claudeSessionId, cwd });

    const session = this.get(sessionId)!;
    // Broadcast as a new session creation
    this.broadcaster.sendDirect('session:created', session);
    void this.detectSessionProjects([session]);
    return session;
  }

  /** Scan ~/.claude/projects/ for Claude Code sessions not tracked by mcode. */
  async listExternalSessions(cwd: string, limit = 50): Promise<ExternalSessionInfo[]> {
    // Encode cwd to Claude Code's directory naming: /Users/foo/bar → -Users-foo-bar
    const encoded = cwd.replace(/\//g, '-');
    const projectDir = join(homedir(), '.claude', 'projects', encoded);

    let files: string[];
    try {
      files = (await readdir(projectDir)).filter((f) => f.endsWith('.jsonl'));
    } catch {
      return []; // Directory doesn't exist
    }

    // Get all claude_session_ids already tracked by mcode
    const tracked = getTrackedClaudeSessionIds();

    const results: ExternalSessionInfo[] = [];
    for (const file of files) {
      const claudeSessionId = file.replace('.jsonl', '');
      if (tracked.has(claudeSessionId)) continue;

      // Read first line (up to 4KB) for slug/timestamp, then tail for customTitle
      let fh: FileHandle | undefined;
      try {
        const filePath = join(projectDir, file);
        fh = await fsOpen(filePath, 'r');
        const buf = Buffer.alloc(4096);
        const { bytesRead } = await fh.read(buf, 0, 4096, 0);
        const chunk = buf.toString('utf-8', 0, bytesRead);
        const newlineIdx = chunk.indexOf('\n');
        const firstLine = newlineIdx > 0 ? chunk.slice(0, newlineIdx) : chunk;
        const parsed = JSON.parse(firstLine) as { timestamp?: string; slug?: string };
        const stat = await fh.stat();
        const customTitle = await extractCustomTitle(fh, stat.size, chunk);
        results.push({
          claudeSessionId,
          cwd: extractExternalCwd(chunk, cwd),
          startedAt: parsed.timestamp ?? '',
          slug: parsed.slug ?? claudeSessionId.slice(0, 8),
          customTitle,
        });
      } catch {
        // Malformed file or read error, skip
      } finally {
        if (fh) await fh.close();
      }
    }

    // Sort newest first, apply limit
    results.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    return results.slice(0, limit);
  }

  updateStatus(sessionId: string, status: SessionStatus): void {
    // Idempotency guard — skip if already in target state
    const currentStatus = getSessionStatus(sessionId);
    if (!currentStatus || currentStatus === status) return;
    // Don't transition away from ended or detached→ended (both terminal-ish, but detached can recover)
    if (currentStatus === 'ended') return;

    const previousStatus = currentStatus as SessionStatus;

    if (status === 'ended') {
      updateSession(sessionId, {
        status,
        endedAt: new Date().toISOString(),
        attentionLevel: 'none',
        attentionReason: null,
      });
    } else {
      updateSession(sessionId, { status });
    }

    logger.info('session', 'Status changed', { sessionId, status });
    this.broadcastSessionUpdate(sessionId);

    const session = this.get(sessionId);
    if (session) this.broadcaster.notifyStatusTransition(session, previousStatus);

    // Auto-delete ended Claude sessions with no Claude session ID (no interaction occurred).
    if (status === 'ended' && session
      && session.sessionType === 'claude' && !session.claudeSessionId) {
      this.timers.armAutoDelete(sessionId);
    }
  }

  /** Persist an agent-native session/thread id captured from a hook event,
   *  only if the column is still null. Tolerates a UNIQUE collision (another
   *  session already owns the id) and broadcasts so the resume affordance
   *  updates live. */
  private captureAgentIdFromHook(
    sessionId: string,
    column: 'codex_thread_id',
    value: string,
  ): void {
    try {
      if (setAgentIdIfNull(sessionId, column, value)) {
        logger.info('session', 'Captured agent id from hook', { sessionId, column, value });
        this.broadcastSessionUpdate(sessionId);
      }
    } catch (err) {
      logger.warn('session', 'Agent id already claimed', {
        sessionId, column, value,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** Handle a hook event from the hook server or injected via MCP.
   *  Returns the session type on success, or false if the session is unknown. */
  handleHookEvent(sessionId: string, event: HookEvent): AgentSessionType | false {
    // Verify session exists
    let row = getSessionHookState(sessionId);
    if (!row) {
      logger.warn('session', 'Hook event for unknown session', { sessionId, event: event.hookEventName });
      return false;
    }

    const sessionType = row.session_type as AgentSessionType;

    // Don't process events for ended sessions
    if (row.status === 'ended') return sessionType;

    this.markReady(sessionId);

    // Persist agent-native session ID if present (route to correct column by session type).
    // Codex emits its id as `session_id` in every hook event (landed on
    // event.claudeSessionId by the hook server); the bridge correlates via the
    // X-Mcode-Session-Id header, so the hook is the deterministic capture path and the
    // per-agent sqlite/CLI polls are gated to fallback-only sessions.
    if (event.claudeSessionId) {
      if (row.session_type === 'claude') {
        updateSession(sessionId, { claudeSessionId: event.claudeSessionId });
      } else if (row.session_type === 'codex' && !row.codex_thread_id) {
        this.captureAgentIdFromHook(sessionId, 'codex_thread_id', event.claudeSessionId);
      }
    }

    // Copilot: capture sessionId from hook payload on SessionStart
    if (row.session_type === 'copilot' && !row.copilot_session_id && event.hookEventName === 'SessionStart') {
      const copilotSessionId = event.payload?.sessionId as string | undefined;
      if (copilotSessionId) {
        if (setAgentIdIfNull(sessionId, 'copilot_session_id', copilotSessionId)) {
          logger.info('session', 'Captured Copilot session ID from hook', {
            sessionId,
            copilotSessionId,
          });
        }
      }
    }

    // Capture auto-generated worktree name from hook event cwd
    if (row.worktree === '' && typeof event.payload.cwd === 'string') {
      const worktreePrefix = join(row.cwd, '.claude', 'worktrees') + '/';
      if (event.payload.cwd.startsWith(worktreePrefix)) {
        const rest = event.payload.cwd.slice(worktreePrefix.length);
        const name = rest.split('/')[0];
        if (name) {
          updateSession(sessionId, { worktree: name });
          row = { ...row, worktree: name };
        }
      }
    }

    // Compute state transition (pure)
    const currentStatus = row.status as SessionStatus;
    const currentAttention = row.attention_level as SessionAttentionLevel;
    const agentId = event.payload.agent_id;

    const result = computeTransition(event.hookEventName as HookEventName, {
      currentStatus,
      attentionReason: row.attention_reason,
      lastTool: row.last_tool,
      toolName: event.toolName,
      sessionType,
      isClaudeSubagent: sessionType === 'claude' && typeof agentId === 'string' && agentId.length > 0,
    });
    if (!result) return sessionType;

    if (result.selfHealed) {
      logger.info('session', 'Self-healed starting→active on event', {
        sessionId, event: event.hookEventName,
      });
    }

    // Resolve attention (may need DB query for queued tasks and the schedule)
    const hasPendingFollowUp =
      (result.attention.type === 'set-action-if-no-pending' || result.attention.type === 'replace-action-if-no-pending')
      && hasPendingFollowUpForSession(sessionId);
    const { level: newAttention, reason: attentionReason } = resolveAttention(
      result.attention,
      currentAttention,
      { hasPendingFollowUp },
    );
    // If the state machine says 'ended' but the PTY is still alive, the Claude
    // process is transitioning between sessions (e.g. /resume), not exiting.
    // Keep the current status — the PTY onExit callback will set 'ended' when
    // the process truly terminates.
    const newStatus = (result.status === 'ended' && this.ptyManager.getInfo(sessionId) !== null)
      ? currentStatus
      : result.status;

    // Persist event with computed status
    this.eventStore.persistEvent(sessionId, event, newStatus);

    // Build update as typed fields instead of raw SQL
    const fields: SessionUpdate = { lastEventAt: event.createdAt };

    if (newStatus !== currentStatus) {
      fields.status = newStatus;
      if (newStatus === 'ended') {
        fields.endedAt = new Date().toISOString();
      }
    }

    if (newAttention !== currentAttention || result.attention.type === 'clear') {
      fields.attentionLevel = newAttention;
      fields.attentionReason = attentionReason;
    } else if (attentionReason !== null) {
      fields.attentionReason = attentionReason;
    }

    if (result.lastTool.type === 'set') {
      fields.lastTool = result.lastTool.toolName;
    } else if (result.lastTool.type === 'clear') {
      fields.lastTool = null;
    }

    const activity = resolveActivityUpdate(result.activity, event, row);
    if (activity !== undefined) fields.lastActivity = activity;

    updateSession(sessionId, fields);

    this.broadcastSessionUpdate(sessionId);
    this.broadcaster.broadcastHookEvent({ ...event, sessionStatus: newStatus });

    if (newStatus !== currentStatus) {
      const session = this.get(sessionId);
      if (session) this.broadcaster.notifyStatusTransition(session, currentStatus);
    }

    // Claude model detection from transcript. Coalesce hook bursts so repeated
    // events do not reread the same transcript tail over and over.
    {
      const effectiveClaudeSessionId = event.claudeSessionId ?? row.claude_session_id;
      if (effectiveClaudeSessionId) {
        // Prefer authoritative transcript_path from Stop payload; fall back to constructed path
        const payload = event.payload as { transcript_path?: string } | undefined;
        const transcriptPath = payload?.transcript_path
          ?? getTranscriptPath(row.cwd, effectiveClaudeSessionId);
        // Delay on Stop to let Claude finalize the transcript file
        const delay = event.hookEventName === 'Stop' ? 500 : 0;
        this.transcriptRefresher.schedule(sessionId, transcriptPath, delay);
      }
    }

    // Codex model detection from hook payload (model field present in all Codex events)
    if (row.session_type === 'codex') {
      const rawModel = typeof (event.payload as { model?: unknown }).model === 'string'
        ? (event.payload as { model: string }).model
        : null;
      if (rawModel) {
        this.setModel(sessionId, rawModel);
      }
    }

    // Copilot model detection from hook payload (speculative — may not be present)
    if (row.session_type === 'copilot') {
      const rawModel = typeof (event.payload as { model?: unknown }).model === 'string'
        ? (event.payload as { model: string }).model
        : null;
      if (rawModel) {
        this.setModel(sessionId, normalizeCopilotModel(rawModel));
      }
    }

    // Auto-label from first user prompt for label-static agents (Codex, Copilot,
    // …). Claude self-titles via OSC terminal title updates instead, so it opts
    // out via autoLabelFromFirstPrompt=false (see session-agents.ts).
    if (
      event.hookEventName === 'UserPromptSubmit' &&
      getAgentDefinition(row.session_type)?.autoLabelFromFirstPrompt === true &&
      !this.promptLabelledSessions.has(sessionId)
    ) {
      const prompt = typeof (event.payload as { prompt?: unknown }).prompt === 'string'
        ? (event.payload as { prompt: string }).prompt
        : null;
      if (prompt) {
        const truncated = truncatePromptToLabel(prompt, SESSION_LABEL_MAX_LEN);
        if (truncated) {
          this.promptLabelledSessions.add(sessionId);
          this.setAutoLabel(sessionId, prefixSessionLabel(truncated, row.session_type));
        }
      }
    }

    return sessionType;
  }

  delete(sessionId: string): void {
    const status = getSessionStatus(sessionId);
    if (status === null) throw new Error(`Session not found: ${sessionId}`);
    if (status !== 'ended') throw new Error(`Session is not ended (status: ${status}). Kill it first.`);

    deleteSessionWithEvents(sessionId);
    this.promptLabelledSessions.delete(sessionId);
    this.clearSessionTimers(sessionId);

    logger.info('session', 'Deleted session', { sessionId });

    this.broadcaster.sendDirect('session:deleted', sessionId);
  }

  deleteAllEnded(): string[] {
    const ids = getEndedSessionIds();
    if (ids.length === 0) return [];

    deleteSessionsWithEvents(ids);
    for (const id of ids) {
      this.promptLabelledSessions.delete(id);
      this.clearSessionTimers(id);
    }

    logger.info('session', 'Deleted all ended sessions', { count: ids.length });

    this.broadcaster.sendDirect('session:deleted-batch', ids);
    return ids;
  }

  /** Delete all ended sessions that were created with isTest=true. */
  deleteAllEndedTest(): string[] {
    const ids = getEndedTestSessionIds();
    if (ids.length === 0) return [];

    deleteSessionsWithEvents(ids);
    for (const id of ids) {
      this.promptLabelledSessions.delete(id);
      this.clearSessionTimers(id);
    }

    logger.info('session', 'Deleted all ended test sessions', { count: ids.length });

    this.broadcaster.sendDirect('session:deleted-batch', ids);
    return ids;
  }

  /** Return IDs of active (non-ended) test sessions. */
  getActiveTestSessionIds(): string[] {
    return repoGetActiveTestSessionIds();
  }

  /** Delete all ended Claude sessions that never received a claude_session_id. */
  deleteEmptyEnded(): number {
    const ids = getEmptyEndedSessionIds();
    if (ids.length === 0) return 0;

    deleteSessionsWithEvents(ids);
    for (const id of ids) {
      this.promptLabelledSessions.delete(id);
      this.clearSessionTimers(id);
    }

    logger.info('session', 'Deleted empty Claude sessions', { count: ids.length });

    this.broadcaster.sendDirect('session:deleted-batch', ids);
    return ids.length;
  }

  deleteBatch(sessionIds: string[], projectPath?: string): string[] {
    // Check current membership immediately before deleting. Project detection or
    // reassignment can change what belongs to the board while confirmation is open.
    const projectIds = projectPath === undefined ? undefined : new Set(getEndedSessionIds(projectPath));
    const validIds = sessionIds.filter((id) => {
      if (projectIds) return projectIds.has(id);
      const session = this.get(id);
      return session?.status === 'ended' && !session.schedule && session.attentionLevel !== 'action';
    });
    if (validIds.length === 0) return [];

    deleteSessionsWithEvents(validIds);
    for (const id of validIds) {
      this.promptLabelledSessions.delete(id);
      this.clearSessionTimers(id);
    }

    logger.info('session', 'Deleted batch of sessions', { count: validIds.length });

    this.broadcaster.sendDirect('session:deleted-batch', validIds);
    return validIds;
  }

  /** Kill all plain terminal sessions on app close (fire-and-forget to broker). */
  killAllTerminalSessions(): void {
    const ids = markTerminalSessionsEnded();
    if (ids.length === 0) return;
    for (const id of ids) {
      this.ptyManager.kill(id).catch(() => { });
    }
    logger.info('session', 'Killed all terminal sessions on close', { count: ids.length });
  }

  /** End a session on purpose, which also cancels its schedule. A PTY that exits by itself keeps it. */
  async kill(sessionId: string): Promise<void> {
    setSessionSchedule(sessionId, null);
    unmarkScheduledTasks(sessionId);
    // Mark ended BEFORE killing PTY so the handleHookEvent guard
    // (status='ended' → skip) prevents any late hook events from processing.
    this.updateStatus(sessionId, 'ended');
    this.clearAttention(sessionId);
    await this.ptyManager.kill(sessionId);
    logger.info('session', 'Killed session', { sessionId });
  }

  get(sessionId: string): SessionInfo | null {
    return repoGetSession(sessionId);
  }

  list(): SessionInfo[] {
    return repoListSessions();
  }

  countSessionsByAttentionLevel(level: SessionAttentionLevel): number {
    return repoCountSessionsByAttentionLevel(level);
  }

  /** Return distinct cwds across session types. */
  getDistinctSessionCwds(): string[] {
    return getDistinctCwds();
  }

  /** Return distinct cwds from Claude sessions (lightweight alternative to list()). */
  getDistinctClaudeCwds(): string[] {
    return getDistinctCwds('claude');
  }

  /** Check if any agent (non-terminal) session is in an active-like state, ignoring idle ones parked until a time. */
  hasActiveAgentSessions(): boolean {
    return repoHasActiveAgentSessions();
  }

  /** Count active sessions broken down by type (single query). */
  activeSessionCounts(): { agent: number; terminal: number } {
    return repoCountActiveSessions();
  }

  async resolveTerminalLink(sessionId: string, label: string): Promise<string | null> {
    const session = getSessionRecord(sessionId);
    if (session?.session_type !== 'codex' || !session.codex_thread_id || !label.trim()) return null;
    const env = this.accountManager.getSessionEnv(session.account_id ?? undefined, 'codex');
    const turns = await readCodexTurns(codexSessionsDirFromEnv(env), session.codex_thread_id);
    const messages = turns.filter(turn => turn.role === 'Assistant').map(turn => turn.text);
    return resolveCodexLabel(messages, label, session.cwd);
  }

  /** New Session defaults; a non-empty projectPath prefers that board project's sessions. */
  getLastDefaults(sessionType?: string, projectPath?: string | null) {
    return getNewSessionDefaults(sessionType || 'claude', projectPath);
  }

  setLabel(sessionId: string, label: string): void {
    updateSession(sessionId, { label, labelSource: 'user' });
    this.broadcastSessionUpdate(sessionId);
  }

  /**
   * Update label only if it was not manually renamed by the user.
   * Used for auto-generated titles (e.g. terminal OSC title from Claude Code).
   */
  setAutoLabel(sessionId: string, label: string): void {
    if (updateAutoLabel(sessionId, label)) {
      this.broadcastSessionUpdate(sessionId);
    }
  }

  setAutoClose(sessionId: string, value: boolean): void {
    updateSession(sessionId, { autoClose: value ? 1 : 0 });
    this.broadcastSessionUpdate(sessionId);
  }

  setModel(sessionId: string, normalizedModel: string): void {
    const record = getSessionRecord(sessionId);
    if (!record || record.model === normalizedModel) return;
    updateSession(sessionId, { model: normalizedModel });
    this.broadcastSessionUpdate(sessionId);
  }

  /** Update model for a session identified by its Copilot session UUID (used by scanner callback). */
  setModelByCopilotSessionId(copilotSessionId: string, normalizedModel: string): void {
    const sessionId = getSessionIdByCopilotSessionId(copilotSessionId);
    if (sessionId) this.setModel(sessionId, normalizedModel);
  }

  setCodexThreadId(sessionId: string, codexThreadId: string): void {
    const record = getSessionRecord(sessionId);
    if (!record) throw new Error(`Session not found: ${sessionId}`);
    if (record.session_type !== 'codex') throw new Error('Only Codex sessions can store a Codex thread ID');
    if (record.codex_thread_id === codexThreadId) return;
    updateSession(sessionId, { codexThreadId });
    this.broadcastSessionUpdate(sessionId);
  }

  setCopilotSessionId(sessionId: string, copilotSessionId: string): void {
    const record = getSessionRecord(sessionId);
    if (!record) throw new Error(`Session not found: ${sessionId}`);
    if (record.session_type !== 'copilot') throw new Error('Only Copilot sessions can store a Copilot session ID');
    if (record.copilot_session_id === copilotSessionId) return;
    updateSession(sessionId, { copilotSessionId });
    this.broadcastSessionUpdate(sessionId);
  }

  async updateModelFromTranscript(sessionId: string, transcriptPath: string): Promise<void> {
    let fh: FileHandle;
    try {
      fh = await fsOpen(transcriptPath, 'r');
    } catch { return; }

    try {
      const stats = await fh.stat();
      const tailSize = Math.min(8192, stats.size);
      const buf = Buffer.alloc(tailSize);
      await fh.read(buf, 0, tailSize, stats.size - tailSize);
      const raw = buf.toString('utf-8');
      // Discard first partial line only when reading from mid-file offset
      const isPartialStart = tailSize < stats.size;
      const firstNewline = raw.indexOf('\n');
      const chunk = isPartialStart && firstNewline >= 0 ? raw.slice(firstNewline + 1) : raw;

      const rawModel = extractLatestModel(chunk);
      if (!rawModel) return;

      const normalized = normalizeModelVersion(rawModel);
      this.setModel(sessionId, normalized);
    } finally {
      await fh.close();
    }
  }

  setTerminalConfig(sessionId: string, partial: Partial<TerminalConfig>): void {
    const record = getSessionRecord(sessionId);
    const existing: TerminalConfig = JSON.parse(record?.terminal_config || '{}');
    const merged = { ...existing, ...partial };
    updateSession(sessionId, { terminalConfig: JSON.stringify(merged) });
    this.broadcastSessionUpdate(sessionId);
  }

  clearAttention(sessionId: string): void {
    clearSessionAttention(sessionId);
    this.broadcastSessionUpdate(sessionId);
  }

  /** Ask for the user without changing the session's status. */
  raiseAttention(sessionId: string, reason: string): void {
    updateSession(sessionId, { attentionLevel: 'action', attentionReason: reason });
    this.broadcastSessionUpdate(sessionId);
  }

  /**
   * When the session was resumed, if its agent has not been seen ready since:
   * its first output can still be a loading screen or a menu. Null otherwise.
   */
  getUnreadySince(sessionId: string): number | null {
    return this.resumedAt.get(sessionId) ?? null;
  }

  markReady(sessionId: string): void {
    this.resumedAt.delete(sessionId);
  }

  clearAllAttention(): void {
    const changedIds = repoClearAllAttention();
    for (const id of changedIds) {
      this.broadcastSessionUpdate(id);
    }
  }

  clearTestAttention(): void {
    const changedIds = repoClearTestAttention();
    for (const id of changedIds) {
      this.broadcastSessionUpdate(id);
    }
  }

  /** Atomically set status + attention in one DB update. */
  updateStatusWithAttention(
    sessionId: string,
    status: SessionStatus,
    attention: SessionAttentionLevel,
    reason: string | null,
  ): void {
    const currentStatus = getSessionStatus(sessionId);
    if (!currentStatus || currentStatus === status || currentStatus === 'ended') return;

    const previousStatus = currentStatus as SessionStatus;

    const fields: SessionUpdate = { status, attentionLevel: attention, attentionReason: reason };
    if (status === 'ended') {
      fields.endedAt = new Date().toISOString();
    }
    updateSession(sessionId, fields);

    logger.info('session', 'Status+attention changed', { sessionId, status, attention });
    this.broadcastSessionUpdate(sessionId);

    const session = this.get(sessionId);
    if (session) this.broadcaster.notifyStatusTransition(session, previousStatus);
  }

  // --- PTY-based state detection ---

  private static readonly PTY_QUIESCENCE_MS = 5000;
  /** Slack over PTY_QUIESCENCE_MS so the timer fires after isQuiescent flips true. */
  private static readonly QUIESCENCE_TIMER_SLACK_MS = 50;

  /**
   * Run state detection for a single session. Called both event-driven (from
   * pty.data and the per-session quiescence timer) and from the safety poll.
   * Returns silently for non-pollable statuses (terminal, starting, ended,
   * detached) and unknown sessions.
   *
   * Wrapped in try/catch because this runs inside a broker pty.data listener
   * shared with the IPC-forward listener that streams output to the renderer.
   * An unhandled throw here would halt EventEmitter dispatch and freeze the
   * terminal UI until the next event.
   */
  private detectSessionState(sessionId: string): void {
    try {
      const row = getPollableSessionRow(sessionId);
      if (!row) return;
      if (row.status !== 'active' && row.status !== 'idle' && row.status !== 'waiting') return;

      const adapter = this.agentRuntimeAdapters[row.session_type as keyof AgentRuntimeAdapterMap];
      if (!adapter?.pollState) return;

      const buffer = this.ptyManager.getReplayDataTail(sessionId, POLL_TAIL_BYTES);
      if (!buffer) return;

      const lastDataAt = this.ptyManager.getLastDataAt(sessionId);
      const isQuiescent = lastDataAt > 0 && Date.now() - lastDataAt > SessionManager.PTY_QUIESCENCE_MS;
      // hasPendingFollowUp is only consulted inside quiescence-gated branches in
      // every runtime adapter (claude/codex/copilot). Skip the DB query
      // on the high-frequency per-chunk path where isQuiescent is always false.
      const hasPendingFollowUp = isQuiescent ? hasPendingFollowUpForSession(sessionId) : false;

      const update = adapter.pollState({
        sessionId,
        status: row.status as SessionStatus,
        attentionLevel: row.attention_level as SessionAttentionLevel,
        lastTool: row.last_tool,
        buffer,
        lastDataAt,
        isQuiescent,
        hasLiveHookEvents: row.has_live_hook_events === 1,
        hasPendingFollowUp,
      });

      if (!update) return;

      if (update.attention) {
        this.updateStatusWithAttention(sessionId, update.status, update.attention.level, update.attention.reason);
      } else if (row.status === 'waiting' && update.status === 'idle') {
        // The prompt is gone and a follow-up is pending, so drop the prompt's attention.
        this.updateStatusWithAttention(sessionId, 'idle', 'none', null);
      } else {
        this.updateStatus(sessionId, update.status);
      }
    } catch (err) {
      logger.error('session', 'detectSessionState failed', {
        sessionId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private clearSessionTimers(sessionId: string): void {
    this.resumedAt.delete(sessionId);
    this.timers.clearForSession(sessionId);
    this.transcriptRefresher.clear(sessionId);
  }

  /** Clear all pending per-session timers. Called on app shutdown. */
  shutdownDetection(): void {
    this.timers.shutdown();
    this.transcriptRefresher.shutdown();
    this.titleMonitor.dispose();
  }

  /**
   * Safety-net poll over all active agent sessions. Primary detection path is
   * event-driven via onPtyData; this exists to recover from drift (hook
   * delivery failures, startup races) and runs at a low cadence (60s) from
   * main/index.ts.
   */
  pollSessionStates(): void {
    for (const row of getActiveAgentStates()) {
      this.detectSessionState(row.session_id);
    }
  }

  /** Look up an mcode session ID by Claude's session_id. */
  lookupByClaudeSessionId(claudeSessionId: string): string | null {
    return repoLookupByClaudeSessionId(claudeSessionId);
  }

  /** Get recent events for a session. */
  getRecentEvents(sessionId: string, limit = 50): HookEvent[] {
    return this.eventStore.getRecentEvents(sessionId, limit);
  }

  /** Prune events older than retention period. */
  pruneOldEvents(): void {
    this.eventStore.pruneOldEvents();
  }

  /** Mark all non-ended sessions as ended. Called on app quit. */
  endAllActive(): void {
    markAllEnded(new Date().toISOString());
    logger.info('session', 'Marked all active sessions as ended');
  }

  /** Mark all running sessions as detached (PTY broker is keeping them alive). Called on normal quit. */
  detachAllActive(): void {
    markAllDetached();
    logger.info('session', 'Marked agent sessions as detached');
  }

  /**
   * Reconcile detached sessions against what the PTY broker reports as alive.
   * Called on app open after connecting to the broker.
   */
  reconcileDetachedSessions(aliveSessionIds: string[]): void {
    const aliveSet = new Set(aliveSessionIds);
    const detached = getDetachedSessions();

    for (const { session_id, pre_detach_status, session_type } of detached) {
      if (aliveSet.has(session_id)) {
        const restoreStatus = (pre_detach_status || 'active') as SessionStatus;
        this.updateStatus(session_id, restoreStatus);
        updateSession(session_id, { preDetachStatus: null });
        // Restore prompt-labelled tracking for label-static agents (matches resume() behaviour):
        // without this a reconnected Codex/Copilot session would relabel from a later prompt.
        if (getAgentDefinition(session_type)?.autoLabelFromFirstPrompt === true) {
          this.promptLabelledSessions.add(session_id);
        }
        logger.info('session', 'Reconnected to running session', { sessionId: session_id, restoredStatus: restoreStatus });
      } else {
        this.updateStatus(session_id, 'ended');
        updateSession(session_id, { preDetachStatus: null });
        logger.info('session', 'Detached session no longer running', { sessionId: session_id });
      }
    }
  }

  // --- Layout persistence (delegated) ---

  saveLayout(mosaicTree: unknown, sidebarWidth?: number, sidebarCollapsed?: boolean, activeSidebarTab?: string, terminalPanelState?: unknown): void {
    this.layoutRepo.save(mosaicTree, sidebarWidth, sidebarCollapsed, activeSidebarTab, terminalPanelState);
  }

  loadLayout(): { mosaicTree: unknown; sidebarWidth: number; sidebarCollapsed: boolean; activeSidebarTab: string; terminalPanelState: unknown | null } | null {
    return this.layoutRepo.load();
  }

  /** Get recent events across all sessions. */
  getRecentAllEvents(limit = 200): HookEvent[] {
    return this.eventStore.getRecentAllEvents(limit);
  }

  /** Delete all hook events from the database. */
  clearAllEvents(): void {
    this.eventStore.clearAllEvents();
  }

  /** Delete hook events only for test sessions. */
  clearTestEvents(): void {
    this.eventStore.clearTestEvents();
  }
}
