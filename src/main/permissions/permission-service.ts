import { USER_CHOICE_TOOLS } from '../session/session-state-machine';
import { formatToolActivity, summarizeToolActivity } from '../../shared/tool-activity';
import type { PermissionRegistry, PermissionResponder } from './permission-registry';
import type {
  HookEvent,
  PendingPermission,
  PermissionDecision,
  PermissionRespondResult,
  SessionInfo,
  SessionStatus,
} from '../../shared/types';

/**
 * Connects the PermissionRegistry to the rest of the main process:
 *   - decides which PermissionRequests may be held (`canHoldPermissionRequest`)
 *   - feeds every processed hook event to the registry (HTTP and injected alike)
 *   - releases a session's requests when its status says no dialog can be up
 *   - publishes the pending list to the renderer on every change
 *
 * Status transitions are the pty-based "prompt is gone" signal: the Claude
 * runtime's poll moves a `waiting` session to `idle` once the terminal is back
 * at its ❯ prompt (a terminal "No" / Esc produces no hook event), and
 * kill / pty exit / SessionEnd move it to `ended`.
 */

type SessionFields = Pick<SessionInfo, 'sessionType' | 'hookMode' | 'status'>;

/** Statuses in which no permission dialog of the session can still be showing. */
const PROMPT_ENDING_STATUSES: ReadonlySet<SessionStatus> = new Set<SessionStatus>(['idle', 'ended', 'detached']);

export function statusEndsPermissionPrompts(status: SessionStatus): boolean {
  return PROMPT_ENDING_STATUSES.has(status);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Whether mcode may hold this PermissionRequest open for an Allow / Deny from
 * the UI. Only live-hook Claude sessions; never the user-choice tools
 * (ExitPlanMode, AskUserQuestion), which need a structured answer that the
 * plan-response flow handles; and only when the request carries the tool
 * input as an object, so the UI can show exactly what is being approved.
 */
export function canHoldPermissionRequest(
  event: Pick<HookEvent, 'hookEventName' | 'toolName' | 'payload'>,
  session: SessionFields | null,
): boolean {
  if (event.hookEventName !== 'PermissionRequest') return false;
  if (!event.toolName || USER_CHOICE_TOOLS.has(event.toolName)) return false;
  if (!isPlainObject(event.payload.tool_input)) return false;
  if (!session || session.sessionType !== 'claude' || session.hookMode !== 'live') return false;
  return session.status !== 'ended' && session.status !== 'detached';
}

export interface PermissionServiceDeps {
  getSession(sessionId: string): SessionInfo | null;
  /** Every hook event the session manager processed (HTTP and injected). */
  onHookEvent(listener: (event: HookEvent) => void): () => void;
  /** Session status transitions. */
  onSessionUpdated(listener: (session: SessionInfo, previousStatus: SessionStatus | null) => void): () => void;
  /** Push the full pending list to the renderer. */
  publish(list: PendingPermission[]): void;
  /** Shown as `~` in request summaries. */
  homeDir?: string;
}

export class PermissionService {
  private readonly unsubscribers: Array<() => void>;

  constructor(
    private readonly registry: PermissionRegistry,
    private readonly deps: PermissionServiceDeps,
  ) {
    this.unsubscribers = [
      deps.onHookEvent((event) => registry.observe(event)),
      deps.onSessionUpdated((session) => {
        if (statusEndsPermissionPrompts(session.status)) {
          registry.releaseSession(session.sessionId, session.status === 'idle' ? 'prompt-gone' : 'session-gone');
        }
      }),
      registry.onChange((list) => {
        try {
          deps.publish(list);
        } catch {
          // The renderer may be gone (window closed); the registry stays authoritative.
        }
      }),
    ];
  }

  /**
   * Offered by the hook server for every accepted PermissionRequest that
   * carried mcode's session header. Returns true when the registry now owns
   * the response (the server must not answer it).
   */
  tryHold(sessionId: string, event: HookEvent, responder: PermissionResponder): boolean {
    const session = this.deps.getSession(sessionId);
    if (!canHoldPermissionRequest(event, session)) return false;
    const payload = event.payload;
    const toolName = event.toolName as string;
    const toolInput = payload.tool_input as Record<string, unknown>;
    const cwd = typeof payload.cwd === 'string' ? payload.cwd : (session?.cwd ?? null);
    this.registry.hold({
      sessionId,
      toolName,
      summary: formatToolActivity(summarizeToolActivity({
        toolName, toolInput, state: 'running', cwd, homeDir: this.deps.homeDir ?? null,
      })),
      toolInput,
      promptId: typeof payload.prompt_id === 'string' ? payload.prompt_id : null,
      cwd,
      responder,
    });
    return true;
  }

  respond(sessionId: string, requestId: string, decision: PermissionDecision): PermissionRespondResult {
    return this.registry.respond(sessionId, requestId, decision);
  }

  list(): PendingPermission[] {
    return this.registry.list();
  }

  /** App quit: answer everything with no opinion (the dialogs stay in the terminals). */
  shutdown(): void {
    this.registry.releaseAll('shutdown');
    for (const unsubscribe of this.unsubscribers) unsubscribe();
  }
}
