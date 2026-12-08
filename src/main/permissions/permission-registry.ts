import { createHash, randomUUID } from 'node:crypto';
import { PERMISSION_DENY_MESSAGE } from '../../shared/constants';
import type {
  HookEvent,
  PendingPermission,
  PermissionDecision,
  PermissionRespondResult,
} from '../../shared/types';

/**
 * In-memory registry of Claude permission prompts that mcode is holding open.
 *
 * Claude POSTs a `PermissionRequest` hook just before it shows its terminal
 * dialog and keeps the dialog usable while the hook's HTTP response is
 * pending; whichever answers first wins. The hook server hands the pending
 * response to this registry (as a `PermissionResponder`), and the user's
 * Allow / Deny click travels back on it — so a decision can only ever reach
 * Claude as the answer to Claude's own request.
 *
 * The registry owns every way a held request ends:
 *   - respond()        — the user's decision (one-shot; a stale id is `not-pending`)
 *   - observe()        — PostToolUse / PostToolUseFailure for the same tool call
 *                        (answered in the terminal), or Stop / UserPromptSubmit /
 *                        SessionEnd / SessionStart (no prompt can still be up)
 *   - releaseSession() — the session ended, was killed, or its prompt is gone
 *   - releaseAll()     — app quit
 *   - max hold timer   — give up before Claude's own hook timeout
 *   - client close     — Claude dropped the connection (timeout / exit)
 * Releasing answers `{}` ("no opinion"), which leaves Claude's dialog exactly
 * as it would be without mcode, so releasing early is always safe.
 *
 * Tool inputs can carry secrets: they are kept in memory only, never logged
 * or persisted. Correlation with PreToolUse keeps only a hash of the input.
 */

/** The held HTTP response of one PermissionRequest hook call. */
export interface PermissionResponder {
  /** Writes the hook response. Returns false when the connection is already gone. */
  send(body: Record<string, unknown>): boolean;
  /** Registers a listener for the client disconnecting before a response was
   *  sent. Called immediately if it already has. */
  onClose(listener: () => void): void;
}

export interface PermissionHoldInput {
  sessionId: string;
  toolName: string;
  /** Bounded, redacted one-liner (safe to show anywhere). */
  summary: string;
  /** The complete tool input from the hook payload (not the 4 KB event stub). */
  toolInput: Record<string, unknown>;
  promptId: string | null;
  cwd: string | null;
  responder: PermissionResponder;
}

export type PermissionReleaseReason =
  | 'tool-finished'
  | 'turn-ended'
  | 'session-gone'
  | 'prompt-gone'
  | 'expired'
  | 'shutdown';

/** The hook event fields the registry looks at. */
export type ObservedHookEvent = Pick<HookEvent, 'sessionId' | 'hookEventName' | 'toolName' | 'payload'>;

export interface PermissionRegistryOptions {
  /** Answer no-opinion this long after a request arrived. */
  maxHoldMs: number;
  /** Inputs above this many JSON bytes are `tooLarge` and not kept. */
  maxInputBytes: number;
  /** How long a PreToolUse stays eligible for correlation (default 30 s). */
  correlationWindowMs?: number;
  newRequestId?: () => string;
  /** Lifecycle log hook: ids, tool names and outcomes only — never inputs. */
  log?: (message: string, data: Record<string, unknown>) => void;
}

/** "No opinion": Claude carries on as if mcode had no hook. */
export const NO_OPINION_RESPONSE: Readonly<Record<string, never>> = Object.freeze({});

export function permissionDecisionResponse(decision: PermissionDecision): Record<string, unknown> {
  return {
    hookSpecificOutput: {
      hookEventName: 'PermissionRequest',
      decision: decision === 'allow'
        ? { behavior: 'allow' }
        : { behavior: 'deny', message: PERMISSION_DENY_MESSAGE },
    },
  };
}

/** Events after which no permission dialog of the session can still be showing. */
const PROMPT_ENDING_EVENTS: ReadonlySet<string> = new Set(['Stop', 'UserPromptSubmit', 'SessionEnd', 'SessionStart']);
const TOOL_FINISHED_EVENTS: ReadonlySet<string> = new Set(['PostToolUse', 'PostToolUseFailure']);
const MAX_RECENT_TOOL_USES = 32;
const DEFAULT_CORRELATION_WINDOW_MS = 30_000;

interface HeldRequest {
  view: PendingPermission;
  inputHash: string;
  responder: PermissionResponder;
  timer: NodeJS.Timeout;
}

interface RecentToolUse {
  toolUseId: string;
  toolName: string;
  inputHash: string;
  promptId: string | null;
  at: number;
}

/** JSON with object keys sorted, so equal inputs hash equally whatever their key order. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function hashInput(toolName: string, input: unknown): string {
  return createHash('sha256').update(toolName).update('\0').update(stableStringify(input ?? null)).digest('hex');
}

function stringField(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === 'string' && value ? value : null;
}

export class PermissionRegistry {
  private readonly held = new Map<string, HeldRequest>();
  private readonly recentToolUses = new Map<string, RecentToolUse[]>();
  private readonly listeners = new Set<(list: PendingPermission[]) => void>();
  private readonly correlationWindowMs: number;
  private readonly newRequestId: () => string;

  constructor(private readonly opts: PermissionRegistryOptions) {
    this.correlationWindowMs = opts.correlationWindowMs ?? DEFAULT_CORRELATION_WINDOW_MS;
    this.newRequestId = opts.newRequestId ?? randomUUID;
  }

  /** Take ownership of a PermissionRequest's pending response. */
  hold(input: PermissionHoldInput): PendingPermission {
    const json = JSON.stringify(input.toolInput);
    const inputBytes = Buffer.byteLength(json, 'utf8');
    const tooLarge = inputBytes > this.opts.maxInputBytes;
    const inputHash = hashInput(input.toolName, input.toolInput);

    const view: PendingPermission = {
      requestId: this.newRequestId(),
      sessionId: input.sessionId,
      toolName: input.toolName,
      summary: input.summary,
      toolInput: tooLarge ? null : input.toolInput,
      tooLarge,
      inputBytes,
      toolUseId: this.claimToolUseId(input.sessionId, input.toolName, inputHash, input.promptId),
      cwd: input.cwd,
      createdAt: new Date().toISOString(),
    };
    const timer = setTimeout(() => this.release(view.requestId, 'expired'), this.opts.maxHoldMs);
    timer.unref?.();
    this.held.set(view.requestId, { view, inputHash, responder: input.responder, timer });
    this.log('Holding permission request', view);
    this.emit();

    input.responder.onClose(() => this.drop(view.requestId));
    return view;
  }

  /** Feed every hook event of every session: correlates and releases. */
  observe(event: ObservedHookEvent): void {
    const { sessionId, hookEventName } = event;
    if (hookEventName === 'PreToolUse') {
      this.rememberToolUse(event);
    } else if (TOOL_FINISHED_EVENTS.has(hookEventName)) {
      this.releaseFinishedTool(event);
    } else if (PROMPT_ENDING_EVENTS.has(hookEventName)) {
      this.recentToolUses.delete(sessionId);
      this.releaseWhere((h) => h.view.sessionId === sessionId, 'turn-ended');
    }
  }

  /** Answer a pending request. One-shot: anything not currently pending for this session is `not-pending`. */
  respond(sessionId: string, requestId: string, decision: PermissionDecision): PermissionRespondResult {
    const request = this.held.get(requestId);
    if (!request || request.view.sessionId !== sessionId) return 'not-pending';
    this.remove(request);
    const sent = this.safeSend(request, permissionDecisionResponse(decision));
    this.log(sent ? 'Answered permission request' : 'Permission request already gone', { ...request.view, decision });
    this.emit();
    return sent ? 'answered' : 'not-pending';
  }

  releaseSession(sessionId: string, reason: PermissionReleaseReason): number {
    this.recentToolUses.delete(sessionId);
    return this.releaseWhere((h) => h.view.sessionId === sessionId, reason);
  }

  releaseAll(reason: PermissionReleaseReason): number {
    this.recentToolUses.clear();
    return this.releaseWhere(() => true, reason);
  }

  list(): PendingPermission[] {
    return Array.from(this.held.values(), (h) => h.view);
  }

  listForSession(sessionId: string): PendingPermission[] {
    return this.list().filter((p) => p.sessionId === sessionId);
  }

  onChange(listener: (list: PendingPermission[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // --- internals ---

  private rememberToolUse(event: ObservedHookEvent): void {
    const toolUseId = stringField(event.payload, 'tool_use_id');
    const toolName = event.toolName ?? stringField(event.payload, 'tool_name');
    if (!toolUseId || !toolName) return;
    const now = Date.now();
    const recent = this.freshToolUses(event.sessionId, now);
    recent.push({
      toolUseId,
      toolName,
      inputHash: hashInput(toolName, event.payload.tool_input),
      promptId: stringField(event.payload, 'prompt_id'),
      at: now,
    });
    if (recent.length > MAX_RECENT_TOOL_USES) recent.splice(0, recent.length - MAX_RECENT_TOOL_USES);
    this.recentToolUses.set(event.sessionId, recent);
  }

  private freshToolUses(sessionId: string, now: number): RecentToolUse[] {
    return (this.recentToolUses.get(sessionId) ?? []).filter((t) => now - t.at <= this.correlationWindowMs);
  }

  /** Newest matching, unclaimed PreToolUse → its tool_use_id (consumed). */
  private claimToolUseId(sessionId: string, toolName: string, inputHash: string, promptId: string | null): string | null {
    const recent = this.freshToolUses(sessionId, Date.now());
    for (let i = recent.length - 1; i >= 0; i--) {
      const t = recent[i];
      if (t.toolName !== toolName || t.inputHash !== inputHash) continue;
      if (promptId && t.promptId && promptId !== t.promptId) continue;
      recent.splice(i, 1);
      this.recentToolUses.set(sessionId, recent);
      return t.toolUseId;
    }
    return null;
  }

  private releaseFinishedTool(event: ObservedHookEvent): void {
    const toolUseId = stringField(event.payload, 'tool_use_id');
    const toolName = event.toolName ?? stringField(event.payload, 'tool_name');
    if (toolUseId) {
      const recent = this.recentToolUses.get(event.sessionId);
      if (recent) this.recentToolUses.set(event.sessionId, recent.filter((t) => t.toolUseId !== toolUseId));
    }
    const inputHash = toolName ? hashInput(toolName, event.payload.tool_input) : null;
    for (const request of this.held.values()) {
      if (request.view.sessionId !== event.sessionId) continue;
      const matches = request.view.toolUseId && toolUseId
        ? request.view.toolUseId === toolUseId
        : request.view.toolName === toolName && request.inputHash === inputHash;
      if (matches) {
        this.release(request.view.requestId, 'tool-finished');
        return;
      }
    }
  }

  private releaseWhere(predicate: (h: HeldRequest) => boolean, reason: PermissionReleaseReason): number {
    const matching = Array.from(this.held.values()).filter(predicate);
    for (const request of matching) {
      this.remove(request);
      this.safeSend(request, NO_OPINION_RESPONSE);
      this.log('Released permission request', { ...request.view, reason });
    }
    if (matching.length > 0) this.emit();
    return matching.length;
  }

  private release(requestId: string, reason: PermissionReleaseReason): void {
    this.releaseWhere((h) => h.view.requestId === requestId, reason);
  }

  /** Client went away: nothing to answer. */
  private drop(requestId: string): void {
    const request = this.held.get(requestId);
    if (!request) return;
    this.remove(request);
    this.log('Permission request connection closed', request.view);
    this.emit();
  }

  private remove(request: HeldRequest): void {
    clearTimeout(request.timer);
    this.held.delete(request.view.requestId);
  }

  private safeSend(request: HeldRequest, body: Record<string, unknown>): boolean {
    try {
      return request.responder.send(body);
    } catch {
      return false;
    }
  }

  private emit(): void {
    const list = this.list();
    for (const listener of this.listeners) {
      try {
        listener(list);
      } catch {
        // A faulty subscriber must not break the request lifecycle.
      }
    }
  }

  private log(message: string, details: PendingPermission & { reason?: string; decision?: string }): void {
    if (!this.opts.log) return;
    // Ids, tool name and outcome only: never the input, nor the one-line
    // summary derived from it (a command line can still carry a secret the
    // redaction patterns do not know).
    const { requestId, sessionId, toolName, toolUseId, tooLarge, inputBytes, createdAt, reason, decision } = details;
    this.opts.log(message, {
      requestId, sessionId, toolName, toolUseId, tooLarge, inputBytes, createdAt,
      ...(reason ? { reason } : {}),
      ...(decision ? { decision } : {}),
    });
  }
}
