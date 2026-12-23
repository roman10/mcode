import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  LayoutStateSnapshot,
  PtyExitPayload,
  PtyReplayDelta,
  SessionInfo,
  SessionCreateInput,
  SessionDefaults,
  ExternalSessionInfo,
  HookRuntimeInfo,
  HookEvent,
  Task,
  CreateTaskInput,
  UpdateTaskInput,
  TaskFilter,
  TaskChangeEvent,
  AppCommand,
  DailyCommitStats,
  CommitHeatmapEntry,
  CommitStreakInfo,
  CommitCadenceInfo,
  FileListResult,
  FileReadResult,
  FileSaveResult,
  GitStatusResult,
  GitDiffContent,
  GitDiffComparison,
  CommitGraphResult,
  CommitFileEntry,
  SessionTokenUsage,
  DailyTokenUsage,
  ModelTokenBreakdown,
  TokenHeatmapEntry,
  DailyInputStats,
  InputHeatmapEntry,
  InputCadenceInfo,
  PromptHistoryEntry,
  ShellHistoryEntry,
  AccountProfile,
  AccountProfileWithProviders,
  AuthStatusResult,
  CliAuthStatus,
  McpServerStatus,
  MemorySnapshot,
  QuotaSnapshot,
  SlashCommandEntry,
  SnippetEntry,
  FileSearchRequest,
  SearchEvent,
  TodoItem,
  CreateTodoInput,
  SetSessionScheduleInput,
  UpdateTodoInput,
  PendingPermission,
  PermissionDecision,
  PermissionRespondResult,
} from '../shared/types';
import type { IpcInvokeContract, IpcSendContract, IpcPushContract } from '../shared/ipc-contract';
import type { AgentSessionType } from '../shared/session-agents';

// Typed IPC wrappers — channel names and types are checked against the contract

function typedInvoke<K extends keyof IpcInvokeContract>(
  channel: K,
  ...args: IpcInvokeContract[K]['params']
): Promise<IpcInvokeContract[K]['result']> {
  return ipcRenderer.invoke(channel, ...args);
}

function typedSend<K extends keyof IpcSendContract>(
  channel: K,
  ...args: IpcSendContract[K]['params']
): void {
  ipcRenderer.send(channel, ...args);
}

function typedListen<K extends keyof IpcPushContract>(
  channel: K,
  callback: (...args: IpcPushContract[K]['params']) => void,
): () => void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handler = (_e: Electron.IpcRendererEvent, ...args: any[]) =>
    callback(...(args as IpcPushContract[K]['params']));
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const homeDir = process.env.HOME ?? process.env.USERPROFILE ?? '';

contextBridge.exposeInMainWorld('mcode', {
  accounts: {
    list: (): Promise<AccountProfileWithProviders[]> =>
      typedInvoke('account:list'),

    create: (name?: string): Promise<AccountProfile> =>
      typedInvoke('account:create', name),

    rename: (accountId: string, name: string): Promise<void> =>
      typedInvoke('account:rename', accountId, name),

    delete: (accountId: string): Promise<void> =>
      typedInvoke('account:delete', accountId),

    getAuthStatus: (accountId: string, sessionType?: string): Promise<AuthStatusResult> =>
      typedInvoke('account:get-auth-status', accountId, sessionType),

    checkCliInstalled: (sessionType?: string): Promise<CliAuthStatus> =>
      typedInvoke('account:check-cli-installed', sessionType).then((r) => r.status),

    openAuthTerminal: (accountId: string, sessionType?: string): Promise<string> =>
      typedInvoke('account:open-auth-terminal', accountId, sessionType),
  },

  quota: {
    list: (forceRefresh?: boolean): Promise<QuotaSnapshot[]> =>
      typedInvoke('quota:list', forceRefresh),
  },

  pty: {
    write: (id: string, data: string): void => {
      typedSend('pty:write', id, data);
    },

    resize: (id: string, cols: number, rows: number): void => {
      typedSend('pty:resize', id, cols, rows);
    },

    kill: (id: string): Promise<void> => typedInvoke('pty:kill', id),

    onData: (cb: (sessionId: string, data: string) => void): (() => void) =>
      typedListen('pty:data', cb),

    onExit: (
      cb: (sessionId: string, payload: PtyExitPayload) => void,
    ): (() => void) =>
      typedListen('pty:exit', cb),

    getReplayData: (sessionId: string): Promise<string> =>
      typedInvoke('pty:replay', sessionId),

    getReplaySince: (sessionId: string, offset: number): Promise<PtyReplayDelta> =>
      typedInvoke('pty:replay-since', sessionId, offset),
  },

  sessions: {
    launchEvent: (event: import('../shared/ipc-contract-session').SessionLaunchEvent, sessionId?: string): void => {
      void typedInvoke('session:launch-event', event, sessionId).catch(() => {});
    },
    create: (input: SessionCreateInput): Promise<SessionInfo> =>
      typedInvoke('session:create', input),

    list: (): Promise<SessionInfo[]> => typedInvoke('session:list'),

    get: (sessionId: string): Promise<SessionInfo | null> =>
      typedInvoke('session:get', sessionId),

    kill: (sessionId: string): Promise<void> =>
      typedInvoke('session:kill', sessionId),

    setLabel: (sessionId: string, label: string): Promise<void> =>
      typedInvoke('session:set-label', sessionId, label),

    setAutoLabel: (sessionId: string, label: string): Promise<void> =>
      typedInvoke('session:set-auto-label', sessionId, label),

    setAutoClose: (sessionId: string, value: boolean): Promise<void> =>
      typedInvoke('session:set-auto-close', sessionId, value),

    setProject: (sessionId: string, projectPath: string | null): Promise<void> =>
      typedInvoke('session:set-project', sessionId, projectPath),

    setTerminalConfig: (sessionId: string, config: Record<string, unknown>): Promise<void> =>
      typedInvoke('session:set-terminal-config', sessionId, config),

    clearAttention: (sessionId: string): Promise<void> =>
      typedInvoke('session:clear-attention', sessionId),

    clearAllAttention: (): Promise<void> =>
      typedInvoke('session:clear-all-attention'),

    resume: (sessionId: string, accountId?: string): Promise<SessionInfo> =>
      typedInvoke('session:resume', { sessionId, accountId }),

    fork: (
      sessionId: string,
      targetCli: AgentSessionType,
      mode: 'compacted' | 'full',
    ): Promise<SessionInfo> =>
      typedInvoke('session:fork', { sessionId, targetCli, mode }),

    forkPreview: (sessionId: string): Promise<{ summary: string; usedCli: string }> =>
      typedInvoke('session:fork-preview', { sessionId }),

    listExternal: (limit?: number): Promise<ExternalSessionInfo[]> =>
      typedInvoke('session:list-external', limit),

    importExternal: (claudeSessionId: string, cwd: string, label?: string): Promise<SessionInfo> =>
      typedInvoke('session:import-external', claudeSessionId, cwd, label),

    onUpdated: (cb: (session: SessionInfo) => void): (() => void) =>
      typedListen('session:updated', cb),

    onCreated: (cb: (session: SessionInfo) => void): (() => void) =>
      typedListen('session:created', cb),

    resolveTerminalLink: (sessionId: string, label: string): Promise<string | null> =>
      typedInvoke('session:resolve-terminal-link', sessionId, label),

    getLastDefaults: (sessionType?: string, projectPath?: string | null): Promise<SessionDefaults | null> =>
      typedInvoke('session:get-last-defaults', sessionType, projectPath),

    delete: (sessionId: string): Promise<void> =>
      typedInvoke('session:delete', sessionId),

    deleteAllEnded: (): Promise<string[]> =>
      typedInvoke('session:delete-all-ended'),

    deleteBatch: (sessionIds: string[], projectPath?: string): Promise<string[]> =>
      typedInvoke('session:delete-batch', sessionIds, projectPath),

    onDeleted: (cb: (sessionId: string) => void): (() => void) =>
      typedListen('session:deleted', cb),

    onDeletedBatch: (cb: (sessionIds: string[]) => void): (() => void) =>
      typedListen('session:deleted-batch', cb),
  },

  hooks: {
    getRuntime: (): Promise<HookRuntimeInfo> =>
      typedInvoke('hooks:get-runtime'),

    onEvent: (cb: (event: HookEvent) => void): (() => void) =>
      typedListen('hook:event', cb),

    getRecent: (sessionId: string, limit?: number): Promise<HookEvent[]> =>
      typedInvoke('hooks:get-recent', sessionId, limit ?? 50),

    getRecentAll: (limit?: number): Promise<HookEvent[]> =>
      typedInvoke('hooks:get-recent-all', limit ?? 200),

    clearAll: (): Promise<void> =>
      typedInvoke('hooks:clear-all'),
  },

  permissions: {
    list: (): Promise<PendingPermission[]> =>
      typedInvoke('permission:list'),

    respond: (sessionId: string, requestId: string, decision: PermissionDecision): Promise<PermissionRespondResult> =>
      typedInvoke('permission:respond', sessionId, requestId, decision),

    onChanged: (cb: (requests: PendingPermission[]) => void): (() => void) =>
      typedListen('permission:changed', cb),
  },

  layout: {
    save: (mosaicTree: unknown, sidebarWidth?: number, sidebarCollapsed?: boolean, activeSidebarTab?: string, terminalPanelState?: unknown): Promise<void> =>
      typedInvoke('layout:save', mosaicTree, sidebarWidth, sidebarCollapsed, activeSidebarTab, terminalPanelState),

    load: (): Promise<LayoutStateSnapshot | null> =>
      typedInvoke('layout:load'),
  },

  app: {
    getVersion: (): Promise<string> => typedInvoke('app:get-version'),

    openTerminalLink: (target: string): Promise<void> => typedInvoke('app:open-terminal-link', target),

    getPlatform: (): string => process.platform,

    getHomeDir: (): string => homeDir,

    selectDirectory: (): Promise<string | null> =>
      typedInvoke('app:select-directory'),

    getPathForFile: (file: File): string => webUtils.getPathForFile(file),

    onError: (cb: (error: string) => void): (() => void) =>
      typedListen('app:error', cb),

    onCommand: (cb: (command: AppCommand) => void): (() => void) =>
      typedListen('app:command', cb),

    onWake: (cb: () => void): (() => void) =>
      typedListen('app:wake', cb),

    onUpdateAvailable: (cb: (info: { version: string }) => void): (() => void) =>
      typedListen('app:update-available', cb),

    onUpdateDownloadProgress: (cb: (info: { percent: number }) => void): (() => void) =>
      typedListen('app:update-download-progress', cb),

    onUpdateDownloaded: (cb: (info: { version: string }) => void): (() => void) =>
      typedListen('app:update-downloaded', cb),

    onUpdateError: (cb: (info: { message: string }) => void): (() => void) =>
      typedListen('app:update-error', cb),

    openUpdatePage: (): Promise<void> =>
      typedInvoke('app:open-update-page'),

    checkForUpdate: (): Promise<void> =>
      typedInvoke('app:check-for-update'),

    downloadUpdate: (): Promise<void> =>
      typedInvoke('app:download-update'),

    installUpdate: (): Promise<void> =>
      typedInvoke('app:install-update'),

    getMemorySnapshot: (): Promise<MemorySnapshot> =>
      typedInvoke('app:get-memory-snapshot'),

    getMcpServerStatus: (): Promise<McpServerStatus> =>
      typedInvoke('app:get-mcp-server-status'),

    relaunch: (): Promise<void> => typedInvoke('app:relaunch'),
  },

  tasks: {
    create: (input: CreateTaskInput): Promise<number> =>
      typedInvoke('task:create', input).then((task) => task.id),

    list: (filter?: TaskFilter): Promise<Task[]> =>
      typedInvoke('task:list', filter),

    update: (taskId: number, input: UpdateTaskInput): Promise<Task> =>
      typedInvoke('task:update', taskId, input),

    cancel: (taskId: number): Promise<void> =>
      typedInvoke('task:cancel', taskId),

    reorder: (taskId: number, direction: 'up' | 'down'): Promise<Task> =>
      typedInvoke('task:reorder', taskId, direction),

    onChanged: (cb: (event: TaskChangeEvent) => void): (() => void) =>
      typedListen('task:changed', cb),
  },

  preferences: {
    get: (key: string): Promise<string | null> =>
      typedInvoke('preferences:get', key),

    set: (key: string, value: string): Promise<void> =>
      typedInvoke('preferences:set', key, value),

    getSleepStatus: (): Promise<{ enabled: boolean; blocking: boolean }> =>
      typedInvoke('preferences:get-sleep-status'),

    setPreventSleep: (enabled: boolean): Promise<void> =>
      typedInvoke('preferences:set-prevent-sleep', enabled),
  },

  commits: {
    getDailyStats: (date?: string, provider?: string): Promise<DailyCommitStats> =>
      typedInvoke('commits:get-daily-stats', date, provider),

    getHeatmap: (startDate: string, endDate: string, provider?: string, fillEmptyDays?: boolean): Promise<CommitHeatmapEntry[]> =>
      typedInvoke('commits:get-heatmap', startDate, endDate, provider, fillEmptyDays),

    getStreaks: (provider?: string): Promise<CommitStreakInfo> =>
      typedInvoke('commits:get-streaks', provider),

    getCadence: (date?: string, provider?: string): Promise<CommitCadenceInfo> =>
      typedInvoke('commits:get-cadence', date, provider),

    refresh: (): Promise<void> =>
      typedInvoke('commits:refresh'),

    forceRescan: (): Promise<void> =>
      typedInvoke('commits:force-rescan'),

    onUpdated: (cb: () => void): (() => void) =>
      typedListen('commits:updated', cb),
  },

  files: {
    list: (cwd: string): Promise<FileListResult> =>
      typedInvoke('files:list', cwd),

    read: (cwd: string, relativePath: string): Promise<FileReadResult> =>
      typedInvoke('files:read', cwd, relativePath),

    write: (cwd: string, relativePath: string, content: string): Promise<void> =>
      typedInvoke('files:write', cwd, relativePath, content),

    save: (cwd: string, relativePath: string, content: string, expectedVersion: string): Promise<FileSaveResult> =>
      typedInvoke('files:save', cwd, relativePath, content, expectedVersion),
  },

  slashCommands: {
    scan: (sessionType: AgentSessionType, cwd: string): Promise<SlashCommandEntry[]> =>
      typedInvoke('slash-commands:scan', sessionType, cwd),
  },

  snippets: {
    scan: (cwd: string): Promise<SnippetEntry[]> =>
      typedInvoke('snippets:scan', cwd),
    create: (scope: 'user' | 'project', cwd: string): Promise<string> =>
      typedInvoke('snippets:create', scope, cwd),
    createFromText: (scope: 'user' | 'project', cwd: string, text: string): Promise<string> =>
      typedInvoke('snippets:create-from-text', scope, cwd, text),
    delete: (filePath: string): Promise<void> =>
      typedInvoke('snippets:delete', filePath),
    openFolder: (scope: 'user' | 'project', cwd: string): Promise<void> =>
      typedInvoke('snippets:open-folder', scope, cwd),
  },

  todos: {
    scan: (cwd: string): Promise<TodoItem[]> =>
      typedInvoke('todos:scan', cwd),
    create: (cwd: string, input: CreateTodoInput): Promise<TodoItem> =>
      typedInvoke('todos:create', cwd, input),
    update: (cwd: string, index: number, input: UpdateTodoInput): Promise<TodoItem> =>
      typedInvoke('todos:update', cwd, index, input),
    delete: (cwd: string, index: number): Promise<void> =>
      typedInvoke('todos:delete', cwd, index),
    reorder: (cwd: string, index: number, direction: 'up' | 'down'): Promise<void> =>
      typedInvoke('todos:reorder', cwd, index, direction),
  },

  schedules: {
    set: (sessionId: string, input: SetSessionScheduleInput): Promise<SessionInfo> =>
      typedInvoke('schedules:set', sessionId, input),
    cancel: (sessionId: string): Promise<SessionInfo> =>
      typedInvoke('schedules:cancel', sessionId),
    runNow: (sessionId: string): Promise<SessionInfo> =>
      typedInvoke('schedules:run-now', sessionId),
  },

  tokens: {
    getSessionUsage: (sessionId: string): Promise<SessionTokenUsage> =>
      typedInvoke('tokens:get-session-usage', sessionId),

    getDailyUsage: (date?: string, provider?: string): Promise<DailyTokenUsage> =>
      typedInvoke('tokens:get-daily-usage', date, provider),

    getModelBreakdown: (days?: number, provider?: string): Promise<ModelTokenBreakdown[]> =>
      typedInvoke('tokens:get-model-breakdown', days, provider),

    getHeatmap: (startDate: string, endDate: string, provider?: string, fillEmptyDays?: boolean): Promise<TokenHeatmapEntry[]> =>
      typedInvoke('tokens:get-heatmap', startDate, endDate, provider, fillEmptyDays),

    refresh: (): Promise<void> =>
      typedInvoke('tokens:refresh'),

    onUpdated: (cb: () => void): (() => void) =>
      typedListen('tokens:updated', cb),
  },

  input: {
    getDailyStats: (date?: string, provider?: string): Promise<DailyInputStats> =>
      typedInvoke('input:get-daily-stats', date, provider),

    getHeatmap: (startDate: string, endDate: string, provider?: string, fillEmptyDays?: boolean): Promise<InputHeatmapEntry[]> =>
      typedInvoke('input:get-heatmap', startDate, endDate, provider, fillEmptyDays),

    getCadence: (date?: string, provider?: string): Promise<InputCadenceInfo> =>
      typedInvoke('input:get-cadence', date, provider),
  },

  promptHistory: {
    search: (query: string, limit?: number): Promise<PromptHistoryEntry[]> =>
      typedInvoke('prompt-history:search', query, limit),

    recent: (limit?: number): Promise<PromptHistoryEntry[]> =>
      typedInvoke('prompt-history:recent', limit),

    delete: (id: number): Promise<void> =>
      typedInvoke('prompt-history:delete', id),

    togglePin: (id: number): Promise<void> =>
      typedInvoke('prompt-history:toggle-pin', id),
  },

  shellHistory: {
    recent: (limit?: number, query?: string): Promise<ShellHistoryEntry[]> =>
      typedInvoke('shell-history:recent', limit, query),
  },

  git: {
    getStatus: (cwd: string): Promise<GitStatusResult> =>
      typedInvoke('git:status', cwd),

    getDiffContent: (cwd: string, filePath: string, comparison?: GitDiffComparison, oldPath?: string): Promise<GitDiffContent> =>
      typedInvoke('git:diff-content', cwd, filePath, comparison, oldPath),

    getAllStatuses: (includeClean?: boolean): Promise<GitStatusResult[]> =>
      typedInvoke('git:all-statuses', includeClean),

    getGraphLog: (repoPath: string, limit?: number, offset?: number): Promise<CommitGraphResult> =>
      typedInvoke('git:graph-log', repoPath, limit, offset),

    getTrackedRepos: (): Promise<string[]> =>
      typedInvoke('git:tracked-repos'),

    getCommitFiles: (repoPath: string, commitHash: string): Promise<CommitFileEntry[]> =>
      typedInvoke('git:commit-files', repoPath, commitHash),

    getCommitFileDiff: (repoPath: string, commitHash: string, filePath: string): Promise<GitDiffContent> =>
      typedInvoke('git:commit-file-diff', repoPath, commitHash, filePath),

    stageFile: (repoRoot: string, filePath: string): Promise<void> =>
      typedInvoke('git:stage-file', repoRoot, filePath),

    unstageFile: (repoRoot: string, filePath: string): Promise<void> =>
      typedInvoke('git:unstage-file', repoRoot, filePath),

    discardFile: (repoRoot: string, filePath: string, isUntracked: boolean): Promise<void> =>
      typedInvoke('git:discard-file', repoRoot, filePath, isUntracked),

    stageAll: (repoRoot: string): Promise<void> =>
      typedInvoke('git:stage-all', repoRoot),

    unstageAll: (repoRoot: string): Promise<void> =>
      typedInvoke('git:unstage-all', repoRoot),

    discardAll: (repoRoot: string): Promise<void> =>
      typedInvoke('git:discard-all', repoRoot),

    onStatusChanged: (cb: () => void): (() => void) =>
      typedListen('git:status-changed', cb),
  },

  search: {
    start: (request: FileSearchRequest): Promise<string> =>
      typedInvoke('search:start', request),

    cancel: (searchId: string): Promise<void> =>
      typedInvoke('search:cancel', searchId),

    onEvent: (cb: (event: SearchEvent) => void): (() => void) =>
      typedListen('search:event', cb),
  },

  devtools: {
    onQuery: (
      cb: (
        requestId: string,
        type: string,
        params: Record<string, unknown>,
      ) => void,
    ): void => {
      typedListen('devtools:query', cb);
    },

    sendResponse: (requestId: string, data: unknown): void => {
      ipcRenderer.send(`devtools:response:${requestId}`, data);
    },
  },
});
