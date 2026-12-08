import type { HookEvent } from '../../shared/types';
import { parseCopilotToolArgs } from './hook-server';

/** Extract command string from hook tool input, handling different CLI field names. */
export function extractCommandString(toolInput: Record<string, unknown> | null): string {
  if (!toolInput) return '';
  if (typeof toolInput.command === 'string') return toolInput.command;
  if (typeof toolInput.input === 'string') return toolInput.input;
  return '';
}

/**
 * The tool input as the agent sent it. `event.toolInput` is replaced by a
 * `{ _truncated }` stub above HOOK_TOOL_INPUT_MAX_BYTES (large edits routinely
 * are), while the payload keeps the original. For deriving short summaries
 * only: do not persist or broadcast the result.
 */
export function untruncatedToolInput(event: HookEvent): Record<string, unknown> | null {
  const raw = event.payload.tool_input;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  return parseCopilotToolArgs(event.payload.toolArgs) ?? event.toolInput;
}
