// --- Permission requests answered from mcode (Allow / Deny) ---

export type PermissionDecision = 'allow' | 'deny';

/**
 * Outcome of answering a pending request:
 *   answered    — the decision was sent to Claude on its own pending hook request
 *   not-pending — nothing was sent: the request is no longer waiting (answered in
 *                 the terminal, tool finished, session ended, already answered…)
 */
export type PermissionRespondResult = 'answered' | 'not-pending';

/**
 * A Claude permission prompt that mcode is holding open so the user can answer
 * it from a card or tile banner. Lives only in main-process memory and the
 * renderer store: the tool input can carry secrets, so it is never written to
 * the database or logs.
 */
export interface PendingPermission {
  /** Unguessable id; a decision is accepted only for a currently pending id. */
  requestId: string;
  sessionId: string;
  toolName: string;
  /** One-line, length-capped, secret-redacted summary ("Run npm test"), from the shared activity summariser. */
  summary: string;
  /** The complete tool input; null when it exceeds the review cap (`tooLarge`). */
  toolInput: Record<string, unknown> | null;
  /** Input bigger than PERMISSION_INPUT_MAX_BYTES: not shown, not allow-able from a card. */
  tooLarge: boolean;
  /** Size of the tool input as JSON, in bytes. */
  inputBytes: number;
  /** tool_use_id of the matching PreToolUse, when one was seen. */
  toolUseId: string | null;
  /** The agent's working directory as reported in the request. */
  cwd: string | null;
  /** ISO time the request arrived. */
  createdAt: string;
}
