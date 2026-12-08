import type { CreateTaskInput, TaskPermissionMode } from '@shared/types';

/**
 * The one shape of "prompt task aimed at a session" shared by every place that
 * queues a follow-up prompt (the New Task dialog, the Kanban quick reply).
 * Callers hand the result to `useTaskStore.addTask`, i.e. `tasks.create`.
 */
export function buildPromptTaskInput(fields: {
  prompt: string;
  cwd: string;
  targetSessionId: string;
  permissionMode?: TaskPermissionMode | '';
}): CreateTaskInput {
  return {
    prompt: fields.prompt.trim(),
    cwd: fields.cwd.trim(),
    targetSessionId: fields.targetSessionId,
    ...(fields.permissionMode ? { permissionMode: fields.permissionMode } : {}),
  };
}

/** Readable message for a failed IPC call (drops Electron's "Error invoking remote method" wrapper). */
export function submissionError(cause: unknown, fallback: string): string {
  const message = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
  return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '').trim() || fallback;
}
