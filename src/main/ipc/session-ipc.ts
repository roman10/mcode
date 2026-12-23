import { sessionLaunchEvents } from '../../shared/ipc-contract-session';
import { logger } from '../logger';
import { stat } from 'node:fs/promises';
import type { SessionManager } from '../session/session-manager';
import type { ExternalSessionInfo } from '../../shared/types';
import { typedHandle } from '../ipc-helpers';

export function registerSessionIpc(sessionManager: SessionManager): void {
  typedHandle('session:create', (input) => {
    try {
      const session = sessionManager.create(input);
      logger.info('session-launch', 'backend-created', { sessionId: session.sessionId });
      return session;
    } catch (error) {
      logger.warn('session-launch', 'backend-rejected', { kind: error instanceof Error ? error.name : 'unknown' });
      throw error;
    }
  });

  typedHandle('session:launch-event', (event, sessionId) => {
    if (!sessionLaunchEvents.includes(event)) return;
    const data = typeof sessionId === 'string' && /^[a-f0-9-]{36}$/i.test(sessionId) ? { sessionId } : undefined;
    logger.info('session-launch', event, data);
  });

  typedHandle('session:list', () => {
    const sessions = sessionManager.list();
    void sessionManager.detectSessionProjects(sessions);
    return sessions;
  });

  typedHandle('session:get', (sessionId) => {
    return sessionManager.get(sessionId);
  });

  typedHandle('session:kill', (sessionId) => {
    return sessionManager.kill(sessionId);
  });

  typedHandle('session:delete', (sessionId) => {
    sessionManager.delete(sessionId);
  });

  typedHandle('session:delete-all-ended', () => {
    return sessionManager.deleteAllEnded();
  });

  typedHandle('session:delete-batch', (sessionIds, projectPath) => {
    return sessionManager.deleteBatch(sessionIds, projectPath);
  });

  typedHandle('session:resolve-terminal-link', (sessionId, label) => sessionManager.resolveTerminalLink(sessionId, label));

  typedHandle('session:get-last-defaults', (sessionType, projectPath) => {
    return sessionManager.getLastDefaults(sessionType, typeof projectPath === 'string' ? projectPath : null);
  });

  typedHandle('session:set-label', (sessionId, label) => {
    sessionManager.setLabel(sessionId, label);
  });

  typedHandle('session:set-auto-label', (sessionId, label) => {
    sessionManager.setAutoLabel(sessionId, label);
  });

  typedHandle('session:set-auto-close', (sessionId, value) => {
    sessionManager.setAutoClose(sessionId, value);
  });

  typedHandle('session:set-project', (sessionId, projectPath) => {
    return sessionManager.setProject(sessionId, projectPath);
  });

  typedHandle('session:set-terminal-config', (sessionId, config) => {
    sessionManager.setTerminalConfig(sessionId, config);
  });

  typedHandle('session:clear-attention', (sessionId) => {
    sessionManager.clearAttention(sessionId);
  });

  typedHandle('session:clear-all-attention', () => {
    sessionManager.clearAllAttention();
  });

  typedHandle('session:resume', ({ sessionId, accountId }) => {
    return sessionManager.resume(sessionId, accountId);
  });

  typedHandle('session:fork', ({ sessionId, targetCli, mode }) => {
    return sessionManager.forkSession(sessionId, targetCli, mode);
  });

  typedHandle('session:fork-preview', ({ sessionId }) => {
    return sessionManager.previewHandoff(sessionId);
  });

  typedHandle('session:list-external', async (limit) => {
    const cap = limit ?? 50;
    const cwds = new Set(sessionManager.getDistinctClaudeCwds());
    if (cwds.size === 0) cwds.add(process.cwd());

    const all: ExternalSessionInfo[] = [];
    for (const cwd of cwds) {
      const results = await sessionManager.listExternalSessions(cwd, cap);
      all.push(...results);
    }
    all.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    return all.slice(0, cap);
  });

  typedHandle('session:import-external', async (claudeSessionId, cwd, label) => {
    const directory = await stat(cwd).catch(() => null);
    if (!directory?.isDirectory()) {
      throw new Error(`The original working directory is unavailable: ${cwd}`);
    }
    return sessionManager.importExternal(claudeSessionId, cwd, label);
  });
}
