import {
  AGENT_PERMISSION_MODES,
  DEFAULT_AGENT_PERMISSION_MODE,
  type PermissionMode,
} from '@shared/constants';

/**
 * Preference key holding the permission mode last chosen in the New Session
 * dialog for an agent. '' means "CLI setting" (no flag). Only the dialog
 * writes it, so sessions created by the task queue, forks or MCP (which pass
 * no mode) no longer reset the dialog's pre-selection.
 */
export function rememberedPermissionModeKey(sessionType: string): string {
  return `newSessionPermissionMode.${sessionType}`;
}

function isValid(sessionType: string, mode: string | null | undefined): mode is PermissionMode {
  const modes = AGENT_PERMISSION_MODES[sessionType];
  return !!mode && !!modes?.includes(mode as PermissionMode);
}

/**
 * Mode to pre-select in the New Session dialog.
 * 1. The dialog's own last choice for this agent, including '' (CLI setting).
 * 2. Otherwise the latest session's mode (behavior before the dialog remembered).
 * 3. Otherwise the agent's most permissive preset.
 */
export function pickDialogPermissionMode(
  sessionType: string,
  remembered: string | null,
  lastSessionMode: string | null | undefined,
): PermissionMode | '' {
  const modes = AGENT_PERMISSION_MODES[sessionType];
  if (!modes) return '';
  if (remembered === '') return '';
  if (isValid(sessionType, remembered)) return remembered;
  if (isValid(sessionType, lastSessionMode)) return lastSessionMode;
  const fallback = DEFAULT_AGENT_PERMISSION_MODE[sessionType];
  return fallback && modes.includes(fallback) ? fallback : '';
}
