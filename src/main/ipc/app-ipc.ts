import { realpath, stat } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { externalTerminalLink } from '../../shared/terminal-link';
import { app, dialog, shell, type BrowserWindow } from 'electron';
import { typedHandle } from '../ipc-helpers';
import { captureMemorySnapshot } from '../diagnostics';
import type { AutoUpdater } from '../auto-updater';
import type { BrokerClient } from '../pty/broker-client';
import type { McpServerStatus } from '../../shared/types';

export function registerAppIpc(deps: {
  appUpdater: AutoUpdater;
  brokerClient: BrokerClient;
  getMainWindow: () => BrowserWindow | null;
  markQuitting: () => void;
  getMcpServerStatus: () => McpServerStatus;
}): void {
  const { appUpdater, brokerClient, getMainWindow, markQuitting, getMcpServerStatus } = deps;

  typedHandle('app:get-version', () => {
    return app.getVersion();
  });

  typedHandle('app:select-directory', async () => {
    const mainWindow = getMainWindow();
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  typedHandle('app:open-terminal-link', async (target) => {
    const url = externalTerminalLink(target);
    if (!url) throw new Error('Unsupported terminal link');
    if (url.protocol === 'file:') {
      const resolved = await realpath(fileURLToPath(url));
      if (!/\.html?$/i.test(resolved) || !(await stat(resolved)).isFile()) {
        throw new Error('The link must point to an HTML file.');
      }
      url.pathname = pathToFileURL(resolved).pathname;
    }
    await shell.openExternal(url.href);
  });

  typedHandle('app:check-for-update', () => appUpdater.checkManual());
  typedHandle('app:open-update-page', () => appUpdater.openReleasePage());
  typedHandle('app:download-update', () => appUpdater.downloadUpdate());
  typedHandle('app:install-update', () => {
    markQuitting(); // bypass close-confirmation dialog before quitAndInstall
    appUpdater.installUpdate();
  });

  typedHandle('app:get-memory-snapshot', () => captureMemorySnapshot(brokerClient));

  typedHandle('app:get-mcp-server-status', () => getMcpServerStatus());

  // Restart mcode (e.g. to apply the MCP server setting). Normal quit path:
  // agent sessions detach and the relaunched app reconnects to them.
  typedHandle('app:relaunch', () => {
    markQuitting(); // skip the close-confirmation dialog
    app.relaunch();
    app.quit();
  });
}
