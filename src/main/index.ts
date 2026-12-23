import { app, BrowserWindow, powerMonitor, session, dialog, shell } from 'electron';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { is } from '@electron-toolkit/utils';
import { BrokerClient } from './pty/broker-client';
import { ensureBroker, BROKER_SOCKET_PATH } from './pty/broker-launcher';
import { SessionManager } from './session/session-manager';
import { AccountService, AccountProviderRegistry, AccountProfileRepository, AccountIdentityRepository, AccountHomeManager } from './accounts';
import { createClaudeAccountProvider } from './accounts/providers/claude-account-provider';
import { createCopilotAccountProvider } from './accounts/providers/copilot-account-provider';
import { createCodexAccountProvider } from './accounts/providers/codex-account-provider';
import { createGeminiAccountProvider } from './accounts/providers/gemini-account-provider';
import { TaskQueue } from './task-queue';
import { SessionScheduler } from './session/session-scheduler';
import { CommitTracker } from './trackers/commit-tracker';
import { GitChangesService } from './git-changes';
import { TokenTracker } from './trackers/token-tracker';
import { InputTracker } from './trackers/input-tracker';
import { QuotaProviderRegistry, QuotaService, ClaudeQuotaProvider, CodexQuotaProvider, CopilotQuotaProvider, GeminiQuotaProvider } from './quota';
import { SleepBlocker } from './sleep-blocker';
import { FileLister } from './file-lister';
import { FileSearch } from './file-search';
import { AutoUpdater } from './auto-updater';
import { getAppSetting, onPreferenceChange } from './preferences';
import { APP_SETTINGS } from '../shared/app-settings';
import { startHookServer, stopHookServer } from './hooks/hook-server';
import { reconcileOnStartup, cleanupOnQuit } from './hooks/hook-config';
import { codexHookBridge } from './hooks/codex-hook-config';
import { copilotHookBridge } from './hooks/copilot-hook-config';
import type { HookBridge } from './hooks/hook-bridge';
import { getDb, closeDb } from './db';
import { logger } from './logger';
import { fixPath } from './fix-path';
import { buildApplicationMenu } from './menu';
import {
  registerPtyIpc,
  registerSessionIpc,
  registerLayoutIpc,
  registerAccountIpc,
  registerTaskIpc,
  registerScheduleIpc,
  registerCommitIpc,
  registerGitChangesIpc,
  registerTokenIpc,
  registerInputIpc,
  registerShellHistoryIpc,
  registerQuotaIpc,
  registerFileIpc,
  registerSearchIpc,
  registerSlashCommandIpc,
  registerSnippetIpc,
  registerTodoIpc,
  registerAppIpc,
  registerPreferencesIpc,
  registerHookIpc,
  registerPermissionIpc,
} from './ipc';
import { PermissionRegistry } from './permissions/permission-registry';
import { PermissionService } from './permissions/permission-service';
import {
  HOOK_PRUNE_INTERVAL_MS,
  PERMISSION_HOLD_MAX_MS,
  PERMISSION_INPUT_MAX_BYTES,
} from '../shared/constants';
import type { HookRuntimeInfo, AppCommand, McpServerStatus } from '../shared/types';

// Isolate dev data from production: separate userData/logs directory
if (!app.isPackaged) {
  app.name = 'mcode-dev';
}

// Fix PATH for packaged builds — GUI-launched apps get a minimal system PATH
// that doesn't include user-installed CLI tools like `claude`.
if (app.isPackaged) {
  fixPath();
}

let mainWindow: BrowserWindow | null = null;
let brokerClient: BrokerClient;
let sessionManager: SessionManager;
let permissionService: PermissionService;
let accountManager: AccountService;
let taskQueue: TaskQueue;
let sessionScheduler: SessionScheduler;
let commitTracker: CommitTracker;
let gitChangesService: GitChangesService;
let tokenTracker: TokenTracker;
let inputTracker: InputTracker;
let quotaService: QuotaService;
let sleepBlocker: SleepBlocker;
let fileLister: FileLister;
let fileSearch: FileSearch;
let appUpdater: AutoUpdater;
let hookRuntimeInfo: HookRuntimeInfo = {
  state: 'initializing',
  port: null,
  warning: null,
};
let pruneInterval: ReturnType<typeof setInterval> | null = null;
let pollSessionStatesInterval: ReturnType<typeof setInterval> | null = null;
const agentBridges: HookBridge[] = [codexHookBridge, copilotHookBridge];
const providerRegistry = new AccountProviderRegistry();
providerRegistry.register(createClaudeAccountProvider());
providerRegistry.register(createCopilotAccountProvider());
providerRegistry.register(createCodexAccountProvider());
providerRegistry.register(createGeminiAccountProvider());

function setupCSP(): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const scriptSrc = app.isPackaged
      ? "script-src 'self'"
      : "script-src 'self' 'unsafe-inline'";

    const connectSrc = app.isPackaged
      ? "connect-src 'self'"
      : "connect-src 'self' ws://localhost:* http://localhost:*";

    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          `default-src 'self'; ${scriptSrc}; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; ${connectSrc}`,
        ],
      },
    });
  });
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#0d1117',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Open http/https links in system browser; block all other window.open() calls
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        shell.openExternal(url);
      }
    } catch {
      // invalid URL — ignore
    }
    return { action: 'deny' };
  });

  win.once('ready-to-show', () => win.show());

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'));
  }

  return win;
}

function getWebContents(): import('electron').WebContents | null {
  if (mainWindow && !mainWindow.isDestroyed()) {
    return mainWindow.webContents;
  }
  return null;
}

async function initializeHookSystem(): Promise<void> {
  try {
    const result = await startHookServer({
      onEvent: (sessionId, event) => {
        const sessionType = sessionManager.handleHookEvent(sessionId, event);
        if (sessionType) {
          commitTracker.onHookEvent(sessionId, event).catch(() => {});
          tokenTracker.onHookEvent(sessionId, event, sessionType).catch(() => {});
          gitChangesService.onHookEvent(sessionId, event).catch(() => {});
        }
        return !!sessionType;
      },
      lookupByClaudeSessionId: (claudeSessionId) => sessionManager.lookupByClaudeSessionId(claudeSessionId),
      holdPermissionRequest: (sessionId, event, responder) => permissionService.tryHold(sessionId, event, responder),
    });

    if (result.state === 'ready' && result.port) {
      try {
        try { accountManager.syncSharedSettings(); } catch { /* non-fatal */ }
        const extraSettingsPaths = accountManager.getAllSettingsPaths().slice(1);
        reconcileOnStartup(result.port, extraSettingsPaths);
        hookRuntimeInfo = result;
      } catch (err) {
        hookRuntimeInfo = {
          state: 'degraded',
          port: result.port,
          warning: `Hook config failed: ${err instanceof Error ? err.message : String(err)}`,
        };
      }

      // Bridge-script agents: write bridge script + reconcile config
      for (const bridge of agentBridges) {
        try {
          bridge.writeBridgeScript();
          bridge.reconcile();
          sessionManager.hookBridgeReady[bridge.agentName] = true;
          logger.info('app', `${bridge.agentName} hook bridge configured`);
        } catch (err) {
          logger.warn('app', `${bridge.agentName} hook bridge setup failed — sessions will use fallback mode`, {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      // Reconcile hooks for secondary accounts (all bridge-script providers with account profiles)
      const secondaryAccounts = accountManager.list().filter((a) => !a.isDefault && !!a.homeDir);
      for (const bridge of agentBridges) {
        const provider = providerRegistry.get(bridge.agentName);
        if (!provider?.supportsAccountProfiles || !sessionManager.hookBridgeReady[bridge.agentName]) continue;
        for (const account of secondaryAccounts) {
          try {
            bridge.reconcile(join(account.homeDir!, provider.getConfigDirName()));
          } catch (err) {
            logger.warn('app', `Failed to reconcile ${bridge.agentName} hooks for secondary account`, {
              accountId: account.accountId,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
      }
    } else {
      hookRuntimeInfo = result;
    }
  } catch (err) {
    hookRuntimeInfo = {
      state: 'degraded',
      port: null,
      warning: `Hook server failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  logger.info('app', 'Hook system initialized', {
    state: hookRuntimeInfo.state,
    port: hookRuntimeInfo.port,
  });
}

// Set true once the app has decided to shut down. Read by the close-confirmation
// dialog and the before-quit handler; written by the install-update IPC to bypass
// confirmation before quitAndInstall.
let isQuitting = false;

// Reported to Settings → Integrations via app:get-mcp-server-status.
let mcpServerStatus: McpServerStatus = { state: 'off', port: null, devMode: is.dev };

app.whenReady().then(async () => {
  app.on('browser-window-created', (_, window) => {
    // Custom shortcut handler that blocks Cmd+R reload in production
    // but allows Cmd+Shift+R (plan mode) through to menu accelerators.
    // Replaces optimizer.watchWindowShortcuts() which over-broadly blocks
    // all Cmd+R variants regardless of Shift modifier.
    if (!is.dev) {
      window.webContents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown') {
          if (
            input.code === 'KeyR' &&
            (input.control || input.meta) &&
            !input.shift
          ) {
            event.preventDefault();
          }
        }
      });
    }
  });

  setupCSP();

  const sendCommand = (command: AppCommand): void => {
    const wc = getWebContents();
    if (wc && !wc.isDestroyed()) {
      wc.send('app:command', command);
    }
  };

  buildApplicationMenu({
    sendCommand,
    shutdownBroker: () => brokerClient.shutdownBroker(),
    checkForUpdates: () => appUpdater.checkManual(),
  });

  // Initialize database
  getDb();

  accountManager = new AccountService(
    new AccountProfileRepository(),
    new AccountHomeManager(providerRegistry),
    providerRegistry,
    new AccountIdentityRepository(),
  );
  accountManager.ensureDefaultAccount();

  const quotaRegistry = new QuotaProviderRegistry();
  quotaRegistry.register(new ClaudeQuotaProvider(accountManager));
  quotaRegistry.register(new CodexQuotaProvider());
  quotaRegistry.register(new CopilotQuotaProvider());
  quotaRegistry.register(new GeminiQuotaProvider(accountManager));
  quotaService = new QuotaService(quotaRegistry);

  // Start (or connect to) PTY broker — holds PTY fds across app restarts
  await ensureBroker(BROKER_SOCKET_PATH);
  brokerClient = new BrokerClient();
  await brokerClient.connect(BROKER_SOCKET_PATH);

  // Forward PTY push events from broker → renderer IPC
  brokerClient.on('pty.data', (id: string, data: string) => {
    const wc = getWebContents();
    if (wc && !wc.isDestroyed()) wc.send('pty:data', id, data);
  });
  brokerClient.on('pty.exit', (id: string, code: number, signal?: number) => {
    const wc = getWebContents();
    if (wc && !wc.isDestroyed()) wc.send('pty:exit', id, { code, signal });
  });

  // On broker reconnect (e.g., after broker crash + respawn): reconcile session states
  brokerClient.on('reconnected', async () => {
    try {
      const alive = await brokerClient.listSessions();
      sessionManager.reconcileDetachedSessions(alive.map((s) => s.id));
      await Promise.all(alive.map((s) => brokerClient.populateFromBroker(s.id, { pid: s.pid })));
    } catch (err) {
      logger.error('app', 'Failed to reconcile after broker reconnect', { err });
    }
  });

  // If broker becomes unreachable after retries, try respawning it
  brokerClient.on('broker-unavailable', async () => {
    logger.warn('app', 'Broker unavailable — attempting respawn');
    try {
      await ensureBroker(BROKER_SOCKET_PATH);
      await brokerClient.connect(BROKER_SOCKET_PATH);
      const alive = await brokerClient.listSessions();
      sessionManager.reconcileDetachedSessions(alive.map((s) => s.id));
      await Promise.all(alive.map((s) => brokerClient.populateFromBroker(s.id, { pid: s.pid })));
    } catch (err) {
      logger.error('app', 'Failed to respawn broker', { err });
      sessionManager.reconcileDetachedSessions([]);
    }
  });

  sessionManager = new SessionManager(
    brokerClient,
    getWebContents,
    () => hookRuntimeInfo,
    accountManager,
  );
  sessionManager.deleteEmptyEnded();

  // Claude permission prompts held open for an Allow / Deny from the UI.
  // Memory only: tool inputs are never persisted or logged.
  permissionService = new PermissionService(
    new PermissionRegistry({
      maxHoldMs: PERMISSION_HOLD_MAX_MS,
      maxInputBytes: PERMISSION_INPUT_MAX_BYTES,
      log: (message, data) => logger.info('permissions', message, data),
    }),
    {
      getSession: (sessionId) => sessionManager.get(sessionId),
      homeDir: homedir(),
      onHookEvent: (listener) => sessionManager.onHookEvent(listener),
      onSessionUpdated: (listener) => sessionManager.onSessionUpdated(listener),
      publish: (requests) => {
        const wc = getWebContents();
        if (wc && !wc.isDestroyed()) wc.send('permission:changed', requests);
      },
    },
  );

  // Ensure sessions transition to ended when the PTY process exits.
  // The per-session onExit callback (registered in spawn()) handles this during
  // normal operation, but after app restart the callbacks are empty. This
  // app-level listener acts as a safety net. updateStatus is idempotent.
  brokerClient.on('pty.exit', (id: string) => {
    sessionManager.updateStatus(id, 'ended');
  });

  // Reconcile any sessions left detached from a previous app close
  const aliveSessions = await brokerClient.listSessions();
  sessionManager.reconcileDetachedSessions(aliveSessions.map((s) => s.id));
  // Populate local ring buffers so permission/task detection works immediately
  await Promise.all(aliveSessions.map((s) => brokerClient.populateFromBroker(s.id, { pid: s.pid })));
  // Immediately detect sessions that transitioned while the app was closed
  // (e.g., active sessions that finished and are now at the ❯ prompt)
  sessionManager.pollSessionStates();

  taskQueue = new TaskQueue(
    sessionManager,
    brokerClient,
    () => hookRuntimeInfo,
    getWebContents,
  );
  sessionScheduler = new SessionScheduler(
    sessionManager,
    taskQueue,
    () => hookRuntimeInfo,
    (sessionId) => permissionService.list().filter((p) => p.sessionId === sessionId).map((p) => p.toolName),
  );
  commitTracker = new CommitTracker(sessionManager, getWebContents);
  gitChangesService = new GitChangesService(sessionManager, getWebContents);
  fileLister = new FileLister();
  fileSearch = new FileSearch();
  fileSearch.addListener((event) => {
    const wc = getWebContents();
    if (wc && !wc.isDestroyed()) wc.send('search:event', event);
  });
  appUpdater = new AutoUpdater(getWebContents);
  inputTracker = new InputTracker();
  tokenTracker = new TokenTracker(getWebContents, inputTracker, accountManager);
  tokenTracker.setCopilotModelCallback((copilotSessionId, model) => {
    sessionManager.setModelByCopilotSessionId(copilotSessionId, model);
  });
  sleepBlocker = new SleepBlocker();
  sleepBlocker.attach(sessionManager);

  registerPtyIpc(brokerClient);
  registerSessionIpc(sessionManager);
  registerLayoutIpc(sessionManager.layoutRepo);
  registerFileIpc(fileLister);
  registerSearchIpc(fileSearch);
  registerSlashCommandIpc();
  registerSnippetIpc();
  registerTodoIpc();
  registerAppIpc({
    appUpdater,
    brokerClient,
    getMainWindow: () => mainWindow,
    markQuitting: () => { isQuitting = true; },
    getMcpServerStatus: () => mcpServerStatus,
  });
  registerHookIpc(sessionManager, () => hookRuntimeInfo);
  registerPermissionIpc(permissionService);
  registerAccountIpc(accountManager, sessionManager, providerRegistry);
  registerTaskIpc(taskQueue);
  registerScheduleIpc(sessionScheduler);
  registerCommitIpc(commitTracker);
  registerGitChangesIpc(gitChangesService);
  registerTokenIpc(tokenTracker);
  registerInputIpc(inputTracker);
  registerShellHistoryIpc();
  registerQuotaIpc(quotaService);
  registerPreferencesIpc(sleepBlocker);

  // Create window AFTER IPC handlers are registered to avoid a race condition:
  // in production, loadFile() is near-instant, so the renderer can invoke IPC
  // handlers before they exist if the window is created earlier.
  mainWindow = createMainWindow();

  // Confirm before closing with active sessions (catches Cmd+W, red X, etc.)
  let forceClose = false;
  mainWindow.on('close', (e) => {
    if (isQuitting || forceClose) return;
    if (!getAppSetting('confirmCloseWithSessions')) return;

    const counts = sessionManager.activeSessionCounts();
    if (counts.agent === 0) return; // terminal-only or nothing — close silently

    e.preventDefault();

    const n = counts.agent;
    const detail =
      counts.terminal > 0
        ? `Agent sessions will continue running in the background. ${counts.terminal} terminal session${counts.terminal === 1 ? '' : 's'} will be closed. You can reopen the app to reconnect.`
        : 'Agent sessions will continue running in the background. You can reopen the app to reconnect.';

    dialog
      .showMessageBox(mainWindow!, {
        type: 'question',
        message: `${n} agent session${n === 1 ? ' is' : 's are'} still running`,
        detail,
        buttons: ['Close Window  ↵', 'Cancel  ⎋'],
        defaultId: 0,
        cancelId: 1,
      })
      .then(({ response }) => {
        if (response === 0) {
          forceClose = true;
          mainWindow?.close();
        }
      });
  });

  // Initialize hook system (server + config reconciliation)
  await initializeHookSystem();

  // Start task queue dispatch loop
  taskQueue.start();

  // Fire schedules, starting with those that came due while mcode was closed
  sessionScheduler.start();

  // Safety net for state-detection drift. Primary detection is event-driven
  // inside SessionManager (subscribes to broker pty.data + per-session
  // quiescence timer). This 60s sweep recovers from rare drift cases (hook
  // delivery failures, startup races) without paying the cost of a tight
  // polling loop.
  pollSessionStatesInterval = setInterval(() => sessionManager.pollSessionStates(), 60_000);

  // Start commit tracker, token tracker, and update checker
  commitTracker.start();
  tokenTracker.start();
  appUpdater.start();

  // Wire commit tracker to hook events and session creation
  sessionManager.onSessionUpdated((session, previousStatus) => {
    // Trigger scan when a new session starts (starting -> active)
    if (previousStatus === 'starting' && session.status === 'active') {
      commitTracker.onSessionCreated(session.cwd).catch(() => {});
    }
  });

  // Dock badge: count of sessions needing user input. Owned in main so the
  // renderer doesn't have to subscribe to the whole session store for a
  // native-shell concern. Uses a COUNT(*) query to stay cheap on the hot
  // broadcastSessionUpdate path.
  let lastDockBadge = -1;
  const syncDockBadge = (): void => {
    const count = getAppSetting('dockBadge')
      ? sessionManager.countSessionsByAttentionLevel('action')
      : 0;
    if (count === lastDockBadge) return;
    lastDockBadge = count;
    app.dock?.setBadge(count > 0 ? String(count) : '');
  };
  sessionManager.onSessionsChanged(syncDockBadge);
  onPreferenceChange((key) => {
    if (key === APP_SETTINGS.dockBadge.key) syncDockBadge();
  });
  syncDockBadge();

  // Periodic cleanup: prune old hook events + stale file watermarks
  sessionManager.pruneOldEvents();
  tokenTracker.pruneStaleTrackedFiles();
  pruneInterval = setInterval(() => {
    sessionManager.pruneOldEvents();
    tokenTracker.pruneStaleTrackedFiles();
  }, HOOK_PRUNE_INTERVAL_MS);

  const mcpEnabled = is.dev || getAppSetting('mcpServerEnabled');
  if (mcpEnabled) {
    mcpServerStatus = { state: 'starting', port: null, devMode: is.dev };
    import('../devtools/mcp-server').then(({ startMcpServer }) => {
      return startMcpServer({
        mainWindow: mainWindow!,
        ptyManager: brokerClient,
        sessionManager,
        permissions: permissionService,
        taskQueue,
        sessionScheduler,
        commitTracker,
        gitChangesService,
        tokenTracker,
        inputTracker,
        getHookRuntimeInfo: () => hookRuntimeInfo,
        sleepBlocker,
        fileLister,
        fileSearch,
        accountManager,
        mode: is.dev ? 'dev' : 'production',
      });
    }).then(
      (port) => { mcpServerStatus = { state: 'running', port, devMode: is.dev }; },
      (err: unknown) => {
        mcpServerStatus = {
          state: 'error',
          port: null,
          error: err instanceof Error ? err.message : String(err),
          devMode: is.dev,
        };
      },
    );
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow();
    }
  });

  // Scan repos/tokens when window regains focus (catches external activity)
  app.on('browser-window-focus', () => {
    commitTracker.scanAll().catch(() => {});
    tokenTracker.scanAll().catch(() => {});
  });

  // Notify the renderer when the OS wakes from screen lock or system suspend.
  // macOS screen lock with mcode in foreground does NOT fire visibilitychange
  // (the lock screen is a compositor overlay, not an occluding window) and
  // typically does NOT re-fire window.focus on unlock either, so the renderer's
  // DOM-event-driven xterm WebGL atlas recovery never runs after a long lock.
  // Forwarding powerMonitor events gives it a definitive wake signal.
  const sendWake = (): void => {
    const wc = getWebContents();
    if (wc && !wc.isDestroyed()) wc.send('app:wake');
  };
  powerMonitor.on('unlock-screen', sendWake);
  powerMonitor.on('resume', sendWake);
});

// Graceful shutdown: persist layout, end sessions, kill PTYs, close DB
app.on('before-quit', (e) => {
  if (!isQuitting) {
    isQuitting = true;
    e.preventDefault();

    logger.info('app', 'Shutting down...');

    // Clear polling intervals
    if (pruneInterval) {
      clearInterval(pruneInterval);
      pruneInterval = null;
    }
    if (pollSessionStatesInterval) {
      clearInterval(pollSessionStatesInterval);
      pollSessionStatesInterval = null;
    }
    sessionManager.shutdownDetection();

    // Release sleep blocker
    sleepBlocker.detach();

    // Stop task queue dispatch, commit tracker, token tracker, update checker, and search
    sessionScheduler.stop();
    taskQueue.stop();
    commitTracker.stop();
    fileSearch.cancelAll();
    tokenTracker.stop();
    appUpdater.stop();

    // Clean up hook config (primary + all secondary account settings)
    if (hookRuntimeInfo.port) {
      cleanupOnQuit(hookRuntimeInfo.port, accountManager.getAllSettingsPaths().slice(1));
    }
    for (const bridge of agentBridges) {
      bridge.cleanupOnQuit();
    }
    // Clean up hooks for secondary accounts (all bridge-script providers with account profiles)
    const secondaryAccounts = accountManager.list().filter((a) => !a.isDefault && !!a.homeDir);
    for (const bridge of agentBridges) {
      const provider = providerRegistry.get(bridge.agentName);
      if (!provider?.supportsAccountProfiles) continue;
      for (const account of secondaryAccounts) {
        bridge.cleanupOnQuit(join(account.homeDir!, provider.getConfigDirName()));
      }
    }
    // Answer held permission prompts with "no opinion" before the hook server
    // goes away; the dialogs stay usable in the (detached) terminals.
    permissionService.shutdown();
    stopHookServer();

    // Kill terminal sessions immediately (no value running headless)
    sessionManager.killAllTerminalSessions();

    // Mark agent sessions as detached (PTY broker keeps them alive)
    sessionManager.detachAllActive();

    // Disconnect from broker (broker stays running, PTYs stay alive)
    brokerClient.disconnect();

    closeDb();
    app.quit();
  }
});

app.on('window-all-closed', () => {
  app.quit();
});
