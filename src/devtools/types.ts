import type { BrowserWindow } from 'electron';
import type { IPtyManager } from '../shared/pty-manager-interface';
import type { SessionManager } from '../main/session/session-manager';
import type { SessionScheduler } from '../main/session/session-scheduler';
import type { PermissionService } from '../main/permissions/permission-service';
import type { TaskQueue } from '../main/task-queue';
import type { CommitTracker } from '../main/trackers/commit-tracker';
import type { GitChangesService } from '../main/git-changes';
import type { TokenTracker } from '../main/trackers/token-tracker';
import type { InputTracker } from '../main/trackers/input-tracker';
import type { SleepBlocker } from '../main/sleep-blocker';
import type { FileLister } from '../main/file-lister';
import type { FileSearch } from '../main/file-search';
import type { AccountService } from '../main/accounts';
import type { HookRuntimeInfo } from '../shared/types';

export type { ConsoleEntry, HmrEvent } from '../shared/types';

export interface McpServerContext {
  mainWindow: BrowserWindow;
  ptyManager: IPtyManager;
  sessionManager: SessionManager;
  /** Pending Claude permission prompts (Allow / Deny from the UI). */
  permissions: PermissionService;
  taskQueue: TaskQueue;
  sessionScheduler: SessionScheduler;
  commitTracker: CommitTracker;
  gitChangesService: GitChangesService;
  tokenTracker: TokenTracker;
  inputTracker: InputTracker;
  getHookRuntimeInfo: () => HookRuntimeInfo;
  sleepBlocker: SleepBlocker;
  fileLister: FileLister;
  fileSearch: FileSearch;
  accountManager: AccountService;
  mode: 'dev' | 'production';
}
