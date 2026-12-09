import { join, win32 } from 'node:path';
import { homedir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { createHookBridge } from './hook-bridge';

const BRIDGE_DIR = join(homedir(), '.mcode');
const BRIDGE_SCRIPT_NAME = 'codex-hook-bridge.sh';

function getBridgeScriptPath(): string {
  return join(BRIDGE_DIR, BRIDGE_SCRIPT_NAME);
}

// --- Codex hooks.json types ---

interface CodexHookEntry {
  type: string;
  command: string;
  timeout?: number;
  [key: string]: unknown;
}

interface CodexHookGroup {
  matcher?: string | null;
  hooks: CodexHookEntry[];
  [key: string]: unknown;
}

interface CodexHooksConfig {
  hooks?: Record<string, CodexHookGroup[]>;
  [key: string]: unknown;
}

const CODEX_BRIDGE_EVENTS = [
  'SessionStart',
  'SessionEnd',
  'PreToolUse',
  'PermissionRequest',
  'PostToolUse',
  'Stop',
  'Interrupt',
  'UserPromptSubmit',
  'Notification',
] as const;

function isMcodeBridgeHook(entry: CodexHookEntry): boolean {
  // Older account homes may leave another absolute .mcode bridge path.
  // win32 path parsing accepts both Windows and POSIX separators.
  return entry.type === 'command' && typeof entry.command === 'string'
    && win32.isAbsolute(entry.command)
    && win32.basename(win32.dirname(entry.command)) === '.mcode'
    && win32.basename(entry.command) === BRIDGE_SCRIPT_NAME;
}

// --- Pure functions (exported for testing) ---

export function removeMcodeBridgeHooks(config: CodexHooksConfig): CodexHooksConfig {
  const result = { ...config };
  if (!result.hooks) return result;

  const newHooks: Record<string, CodexHookGroup[]> = {};
  for (const [eventName, groups] of Object.entries(result.hooks)) {
    const filtered = groups
      .map((group) => {
        const remaining = group.hooks.filter((h) => !isMcodeBridgeHook(h));
        if (remaining.length === 0) return null;
        return { ...group, hooks: remaining };
      })
      .filter((g): g is CodexHookGroup => g !== null);
    if (filtered.length > 0) {
      newHooks[eventName] = filtered;
    }
  }

  result.hooks = Object.keys(newHooks).length > 0 ? newHooks : undefined;
  return result;
}

export function mergeMcodeBridgeHooks(config: CodexHooksConfig): CodexHooksConfig {
  const result = removeMcodeBridgeHooks(config);
  const hooks = result.hooks ?? {};

  const bridgePath = getBridgeScriptPath();
  const mcodeEntry: CodexHookEntry = {
    type: 'command',
    command: bridgePath,
    timeout: 10,
  };

  for (const eventName of CODEX_BRIDGE_EVENTS) {
    const bridgeGroup = { hooks: [{ ...mcodeEntry }] };
    const original = config.hooks?.[eventName] ?? [];
    const registered = original.filter((group) => group.hooks.some(isMcodeBridgeHook));
    // Preserve an installed bridge's position relative to user groups, even
    // when a different event needs repair.
    if (registered.length === 1 && isDeepStrictEqual(registered[0], bridgeGroup)) {
      hooks[eventName] = original;
    } else {
      hooks[eventName] = [...(hooks[eventName] ?? []), bridgeGroup];
    }
  }

  result.hooks = hooks;
  return result;
}

// --- Hook bridge instance ---

export const codexHookBridge = createHookBridge<CodexHooksConfig>({
  agentName: 'codex',
  // All instances share the registration. Each child selects its owner via MCODE_HOOK_PORT.
  persistOnQuit: true,
  agentTag: 'codex-hook-config',
  configPath: (configDir) => join(configDir ?? (process.env.CODEX_HOME || join(homedir(), '.codex')), 'hooks.json'),
  bridgeScriptPath: getBridgeScriptPath,
  bridgeScriptContent: () => `#!/bin/sh
# mcode Codex hook bridge — forwards hook events to mcode's HTTP hook server.
# Non-mcode Codex sessions (no MCODE_HOOK_PORT) exit silently.
[ -z "$MCODE_HOOK_PORT" ] && printf '{}' && exit 0
curl -sS -o /dev/null "http://localhost:$MCODE_HOOK_PORT/hook" \\
  -H "X-Mcode-Session-Id: $MCODE_SESSION_ID" \\
  -H 'Content-Type: application/json' -d @- 2>/dev/null || true
printf '{}'
`,
  removeHooks: removeMcodeBridgeHooks,
  mergeHooks: mergeMcodeBridgeHooks,
});
