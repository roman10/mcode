import type { McpServerStatus } from '@shared/types';
import type { StatusTone } from './StatusChip';

export interface McpServerStatusView {
  tone: StatusTone;
  text: string;
  /** The `claude mcp add` command, when the server is reachable now. */
  addCommand: string | null;
  /** The toggle and the running server disagree until mcode restarts. */
  needsRestart: boolean;
}

/** Text for Settings → Integrations → MCP server; null hides the status line. */
export function describeMcpServer(
  enabled: boolean,
  status: McpServerStatus | null,
): McpServerStatusView | null {
  if (!status) return null;
  const running = status.state === 'running' || status.state === 'starting';
  const addCommand =
    status.state === 'running' && status.port !== null
      ? `claude mcp add --transport http mcode http://localhost:${status.port}/mcp`
      : null;

  if (status.devMode) {
    return { tone: 'ok', text: `Always on in dev builds · localhost:${status.port ?? '…'}`, addCommand, needsRestart: false };
  }
  if (status.state === 'error') {
    return { tone: 'error', text: `Failed to start: ${status.error ?? 'unknown error'}`, addCommand: null, needsRestart: enabled };
  }
  if (enabled && running) {
    return { tone: 'ok', text: status.port !== null ? `Running on localhost:${status.port}` : 'Starting…', addCommand, needsRestart: false };
  }
  if (enabled) return { tone: 'warn', text: 'Starts after restart', addCommand: null, needsRestart: true };
  if (running) return { tone: 'warn', text: 'Stops after restart', addCommand: null, needsRestart: true };
  return null;
}
