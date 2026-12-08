import { useState } from 'react';
import type { McpServerStatus } from '@shared/types';
import StatusChip from './StatusChip';
import { describeMcpServer } from './mcp-server-status';

interface McpServerStatusLineProps {
  enabled: boolean;
  status: McpServerStatus | null;
}

function McpServerStatusLine({ enabled, status }: McpServerStatusLineProps): React.JSX.Element | null {
  const [copied, setCopied] = useState(false);
  const view = describeMcpServer(enabled, status);
  if (!view) return null;

  const copy = (command: string): void => {
    navigator.clipboard
      .writeText(command)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {});
  };

  return (
    <div>
      <div className="flex items-center gap-3">
        <StatusChip tone={view.tone}>{view.text}</StatusChip>
        {view.needsRestart && (
          <button
            type="button"
            onClick={() => window.mcode.app.relaunch()}
            className="mt-1.5 rounded border border-accent bg-accent px-2.5 py-0.5 text-xs text-text-inverse hover:opacity-90"
          >
            Restart now
          </button>
        )}
      </div>
      {view.addCommand && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-border-default bg-bg-terminal px-2 py-1.5">
          <code className="truncate font-mono text-caption text-text-secondary" title={view.addCommand}>
            {view.addCommand}
          </code>
          <button
            type="button"
            onClick={() => copy(view.addCommand!)}
            className="shrink-0 rounded border border-border-default bg-bg-elevated px-2 py-0.5 text-xs text-text-primary hover:bg-bg-hover"
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      )}
    </div>
  );
}

export default McpServerStatusLine;
