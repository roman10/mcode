import type { SessionInfo } from '../shared/types';

/**
 * Guard for devtools tools that deliver input to a session's terminal.
 *
 * Driving real sessions through the devtools server is intended. What an agent
 * must not do is answer a *human decision* on a real session: when a session
 * is at a permission prompt, a plan-approval menu or a question menu, the
 * keystroke "1" / Enter IS the approval. permission_respond is limited to test
 * sessions for the same reason; this closes the same gap for raw input.
 *
 * One pure decision, used by every tool that can write to a pty or queue a
 * menu answer (terminal_send_keys, terminal_drop_files, task_create /
 * task_update with an approving planModeAction).
 *
 * Applies in every build mode: the dev server has the same tools, and a mode
 * switch would make the rule untestable by the integration suites (which run
 * against a dev instance) without protecting anything extra.
 *
 * Known limits (see docs/user_manual/attention-and-tasks.md):
 *  - the check reads mcode's status / held-request state; a key sent just
 *    before the dialog appears can be buffered into it;
 *  - a hook-less session shows `waiting` only after mcode detects the prompt.
 */

export type DevtoolsInput =
  /** Bytes (already escape-decoded) that will be written to the pty. */
  | { kind: 'keys'; data: string }
  /** A queued task that will pick an approving option in the plan menu. */
  | { kind: 'plan-approval' };

export interface DevtoolsInputCheck {
  /** null when the session does not exist; the tool reports not-found itself. */
  session: SessionInfo | null;
  /** Whether the permission registry holds a request for this session. */
  hasPendingPermission: boolean;
  input: DevtoolsInput;
}

/** Decode the escapes terminal_send_keys documents (\r \n \t \xNN \uNNNN). */
export function decodeKeyEscapes(keys: string): string {
  return keys
    .replace(/\\r/g, '\r')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/** Esc and Ctrl-C can only reject / interrupt, never approve. */
const REJECT_ONLY_CHARS: ReadonlySet<string> = new Set(['\x1b', '\x03']);

function isRejectOnly(data: string): boolean {
  return data.length > 0 && [...data].every((ch) => REJECT_ONLY_CHARS.has(ch));
}

const INSTEAD = 'Answer it yourself in mcode or the terminal.';

/** Why devtools must not deliver this input to this session; null when allowed. */
export function devtoolsInputRefusal({ session, hasPendingPermission, input }: DevtoolsInputCheck): string | null {
  if (!session || session.isTest) return null;

  if (input.kind === 'plan-approval') {
    return `Refused: session ${session.sessionId} is not a test session, and a plan-approval task would pick an ` +
      `option in its plan menu for the user. ${INSTEAD} (Queue a plan response from the mcode UI.)`;
  }

  if (!hasPendingPermission && session.status !== 'waiting') return null;
  if (isRejectOnly(input.data)) return null;

  const why = hasPendingPermission
    ? 'a permission request is waiting for your answer'
    : 'it is at a prompt that needs a human decision (permission / plan / question menu)';
  return `Refused: session ${session.sessionId} is not a test session and ${why}; keystrokes here would answer it ` +
    `for the user. ${INSTEAD} Esc and Ctrl-C (reject / interrupt only) are still accepted.`;
}
