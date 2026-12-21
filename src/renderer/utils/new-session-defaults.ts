import type { SessionDefaults } from '@shared/types';
import { useLayoutStore } from '../stores/layout-store';

/**
 * The board project whose sessions supply New Session defaults: the Kanban
 * project filter when it names a project, null for All Sessions / Unassigned.
 */
export function getDefaultsProject(): string | null {
  return useLayoutStore.getState().kanbanProject || null;
}

/** Defaults the New Session dialog applies for an agent (null when there are none). */
export function loadNewSessionDefaults(sessionType: string, projectPath: string | null): Promise<SessionDefaults | null> {
  return window.mcode.sessions.getLastDefaults(sessionType, projectPath).catch(() => null);
}
