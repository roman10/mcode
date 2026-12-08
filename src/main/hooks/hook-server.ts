import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { logger } from '../logger';
import type { PermissionResponder } from '../permissions/permission-registry';
import {
  HOOK_PORT_DEFAULT,
  HOOK_PORT_MAX,
  HOOK_TOOL_INPUT_MAX_BYTES,
  KNOWN_HOOK_EVENTS,
} from '../../shared/constants';
import type { HookRuntimeInfo, HookEvent } from '../../shared/types';

type HookEventCallback = (sessionId: string, event: HookEvent) => boolean;
type SessionLookup = (claudeSessionId: string) => string | null;

/**
 * Map of external agent-native hook event names to mcode's canonical names.
 * Copilot uses camelCase names; Claude and Codex already emit mcode-standard names.
 */
const COPILOT_EVENT_MAP: Record<string, string> = {
  'sessionStart': 'SessionStart',
  'sessionEnd': 'SessionEnd',
  'preToolUse': 'PreToolUse',
  'postToolUse': 'PostToolUse',
  'userPromptSubmitted': 'UserPromptSubmit',
  'errorOccurred': 'Notification',
};

export function normalizeHookEventName(rawName: string): string {
  return COPILOT_EVENT_MAP[rawName] ?? rawName;
}

/**
 * Parse Copilot's toolArgs field, which is a JSON string in preToolUse
 * but a parsed object in postToolUse.
 */
export function parseCopilotToolArgs(toolArgs: unknown): Record<string, unknown> | null {
  if (!toolArgs) return null;
  if (typeof toolArgs === 'object') return toolArgs as Record<string, unknown>;
  if (typeof toolArgs === 'string') {
    try { return JSON.parse(toolArgs); } catch { return null; }
  }
  return null;
}

let httpServer: http.Server | null = null;

export interface HookServerOptions {
  /** Process an event; false when the session is unknown (answered `{}`). */
  onEvent: HookEventCallback;
  /** Fallback correlation for requests without mcode's session header. */
  lookupByClaudeSessionId: SessionLookup;
  /**
   * Offered every accepted PermissionRequest that carried the
   * X-Mcode-Session-Id header (so it comes from a Claude process mcode
   * launched, whose dialog is in an mcode terminal). Return true to take
   * ownership of the pending response; the server then does not answer it.
   */
  holdPermissionRequest?: (sessionId: string, event: HookEvent, responder: PermissionResponder) => boolean;
  /** Port range to try (default HOOK_PORT_DEFAULT–HOOK_PORT_MAX; 0 = any free port, for tests). */
  ports?: { first: number; last: number };
}

function truncateToolInput(
  input: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (!input) return null;
  const json = JSON.stringify(input);
  if (json.length <= HOOK_TOOL_INPUT_MAX_BYTES) return input;
  // Truncate by returning a summary
  return { _truncated: true, _originalLength: json.length };
}

function parseBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => {
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: string): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(body);
}

/** "No opinion" — the answer to every hook mcode does not hold. */
function sendNoOpinion(res: http.ServerResponse): void {
  sendJson(res, 200, '{}');
}

/**
 * Wraps a pending response so its owner can answer it later (once), and
 * learn when the client gives up on it first.
 */
function createResponder(res: http.ServerResponse): PermissionResponder {
  let closedEarly = !res.socket || res.socket.destroyed;
  const closeListeners: Array<() => void> = [];
  res.on('close', () => {
    if (res.writableFinished) return;
    closedEarly = true;
    for (const listener of closeListeners.splice(0)) listener();
  });
  return {
    send(body) {
      if (closedEarly || res.headersSent || res.writableEnded) return false;
      sendJson(res, 200, JSON.stringify(body));
      return true;
    },
    onClose(listener) {
      if (closedEarly) listener();
      else closeListeners.push(listener);
    },
  };
}

function tryBindPort(port: number): Promise<http.Server> {
  return new Promise((resolve, reject) => {
    const server = http.createServer();
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

export async function startHookServer(options: HookServerOptions): Promise<HookRuntimeInfo> {
  const first = options.ports?.first ?? HOOK_PORT_DEFAULT;
  const last = options.ports?.last ?? HOOK_PORT_MAX;
  // Try ports in range
  for (let port = first; port <= last; port++) {
    try {
      const server = await tryBindPort(port);
      httpServer = server;
      const boundPort = (server.address() as AddressInfo).port;

      // Wire up request handling
      server.on('request', async (req, res) => {
        if (req.method !== 'POST' || req.url !== '/hook') {
          res.writeHead(404);
          res.end('Not found');
          return;
        }

        try {
          const body = await parseBody(req);
          handleHookPost(req, res, body as Record<string, unknown>, options);
        } catch {
          sendJson(res, 400, JSON.stringify({ error: 'Invalid JSON' }));
        }
      });

      logger.info('hook-server', `Listening on port ${boundPort}`);
      return { state: 'ready', port: boundPort, warning: null };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EADDRINUSE') {
        logger.warn('hook-server', `Port ${port} in use, trying next`);
        continue;
      }
      // Unexpected error — stop trying
      logger.error('hook-server', `Failed to bind port ${port}`, {
        error: err instanceof Error ? err.message : String(err),
      });
      break;
    }
  }

  return {
    state: 'degraded',
    port: null,
    warning: `All ports ${first}-${last} unavailable`,
  };
}

function handleHookPost(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  body: Record<string, unknown>,
  options: HookServerOptions,
): void {
  // Validate hook_event_name (normalize external agent names like Copilot's preToolUse → PreToolUse)
  const rawEventName = body.hook_event_name as string | undefined;
  const hookEventName = rawEventName ? normalizeHookEventName(rawEventName) : undefined;
  if (!hookEventName || !(KNOWN_HOOK_EVENTS as readonly string[]).includes(hookEventName)) {
    sendJson(res, 400, JSON.stringify({ error: `Invalid or missing hook_event_name: ${hookEventName}` }));
    return;
  }

  // Resolve internal session ID
  const headerSessionId = req.headers['x-mcode-session-id'] as string | undefined;
  const claudeSessionId = body.session_id as string | undefined;

  let sessionId = headerSessionId ?? null;
  if (!sessionId && claudeSessionId) {
    sessionId = options.lookupByClaudeSessionId(claudeSessionId);
  }

  if (!sessionId) {
    // Return 200 so external Claude Code sessions and other mcode instances
    // don't see hook errors — we simply have no opinion about this session.
    logger.debug('hook-server', 'Ignoring hook from uncorrelated session', { hookEventName });
    sendNoOpinion(res);
    return;
  }

  // Build HookEvent
  const event: HookEvent = {
    sessionId,
    claudeSessionId: claudeSessionId ?? null,
    hookEventName,
    toolName: (body.tool_name as string) ?? (body.toolName as string) ?? null,
    toolInput: truncateToolInput(
      (body.tool_input as Record<string, unknown>)
      ?? parseCopilotToolArgs(body.toolArgs)
      ?? null,
    ),
    createdAt: new Date().toISOString(),
    payload: body,
  };

  try {
    const accepted = options.onEvent(sessionId, event);
    if (!accepted) {
      // Session ID was provided but not found in DB — likely from another
      // mcode instance or a race (session deleted while hook arrived).
      logger.debug('hook-server', 'Hook event not accepted (session not found)', {
        sessionId,
        hookEventName,
      });
      sendNoOpinion(res);
      return;
    }
  } catch (err) {
    logger.error('hook-server', 'Error processing hook event', {
      sessionId,
      hookEventName,
      error: err instanceof Error ? err.message : String(err),
    });
    sendJson(res, 500, JSON.stringify({ error: 'Failed to process hook event' }));
    return;
  }

  // A PermissionRequest from a Claude process mcode launched may be held
  // open so the user can answer it from the UI; everything else is answered now.
  if (
    hookEventName === 'PermissionRequest'
    && headerSessionId
    && options.holdPermissionRequest?.(sessionId, event, createResponder(res))
  ) {
    return;
  }

  sendNoOpinion(res);
}

export function stopHookServer(): void {
  if (httpServer) {
    httpServer.close();
    httpServer = null;
    logger.info('hook-server', 'Stopped');
  }
}
