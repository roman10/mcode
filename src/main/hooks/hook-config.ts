import { join } from 'node:path';
import { homedir } from 'node:os';
import { logger } from '../logger';
import { readJsonConfig, backupJsonConfig, writeJsonConfig, cleanupJsonConfig } from './hook-config-io';
import { CLAUDE_HOOK_EVENTS, PERMISSION_HOOK_TIMEOUT_SEC } from '../../shared/constants';

const MCODE_HOOK_MARKER = 'X-Mcode-Hook';
const MCODE_PID_HEADER = 'X-Mcode-PID';

/**
 * Per-event additions to mcode's hook entry. mcode answers every hook
 * immediately except PermissionRequest, whose response it may hold open until
 * the user clicks Allow / Deny — so that entry needs a timeout longer than
 * Claude's default.
 */
const MCODE_HOOK_OVERRIDES: Partial<Record<(typeof CLAUDE_HOOK_EVENTS)[number], Partial<HookEntry>>> = {
  PermissionRequest: { timeout: PERMISSION_HOOK_TIMEOUT_SEC },
};

interface HookEntry {
  type: string;
  url: string;
  headers?: Record<string, string>;
  allowedEnvVars?: string[];
  [key: string]: unknown;
}

interface HookGroup {
  hooks: HookEntry[];
  matcher?: unknown;
  [key: string]: unknown;
}

type HookConfigItem = HookEntry | HookGroup;

interface ClaudeSettings {
  hooks?: Record<string, HookConfigItem[]>;
  allowedHttpHookUrls?: string[];
  [key: string]: unknown;
}

function isMcodeHook(entry: HookEntry): boolean {
  return entry.headers?.[MCODE_HOOK_MARKER] === '1';
}

function isHookGroup(item: HookConfigItem): item is HookGroup {
  return Array.isArray((item as HookGroup).hooks);
}

/** Extract port number from a hook URL like "http://localhost:7777/hook". */
function extractPortFromUrl(url: string): number | null {
  try {
    const parsed = new URL(url);
    const port = parseInt(parsed.port, 10);
    return Number.isFinite(port) ? port : null;
  } catch {
    return null;
  }
}

/** Check if a process is alive (synchronous, instant). */
function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Scan settings for all mcode hook entries, return Map<port, pid>. */
export function extractMcodeHookPortPids(settings: ClaudeSettings): Map<number, number> {
  const result = new Map<number, number>();
  if (!settings.hooks) return result;

  for (const entries of Object.values(settings.hooks)) {
    for (const item of entries as HookConfigItem[]) {
      const hooks = isHookGroup(item) ? item.hooks : [item as HookEntry];
      for (const hook of hooks) {
        if (!isMcodeHook(hook)) continue;
        const port = extractPortFromUrl(hook.url);
        if (port === null) continue;
        const pid = parseInt(hook.headers?.[MCODE_PID_HEADER] ?? '', 10);
        if (Number.isFinite(pid)) {
          result.set(port, pid);
        }
      }
    }
  }

  return result;
}

/** Remove mcode hooks targeting a specific port. Pure function. */
export function removeMcodeHooksForPort(settings: ClaudeSettings, port: number): ClaudeSettings {
  return filterMcodeHooks(settings, (hook) => extractPortFromUrl(hook.url) === port);
}

/**
 * Remove mcode hook entries matching a predicate. Pure function.
 * The predicate receives an mcode-owned HookEntry and returns true if it should be removed.
 */
function filterMcodeHooks(
  settings: ClaudeSettings,
  shouldRemove: (hook: HookEntry) => boolean,
): ClaudeSettings {
  const result = { ...settings };

  if (result.hooks) {
    const newHooks: Record<string, HookConfigItem[]> = {};
    for (const [eventName, entries] of Object.entries(result.hooks)) {
      const filtered = (entries as HookConfigItem[])
        .map((item) => {
          if (isHookGroup(item)) {
            const remainingHooks = item.hooks.filter(
              (hook) => !(isMcodeHook(hook) && shouldRemove(hook)),
            );
            if (remainingHooks.length === 0) return null;
            return { ...item, hooks: remainingHooks };
          }
          const entry = item as HookEntry;
          return isMcodeHook(entry) && shouldRemove(entry) ? null : item;
        })
        .filter((item): item is HookConfigItem => item !== null);
      if (filtered.length > 0) {
        newHooks[eventName] = filtered;
      }
    }
    result.hooks = Object.keys(newHooks).length > 0 ? newHooks : undefined;
  }

  return result;
}

/** Remove hooks from dead mcode instances. */
function removeStaleHooks(settings: ClaudeSettings): ClaudeSettings {
  const portPids = extractMcodeHookPortPids(settings);
  let result = settings;

  for (const [port, pid] of portPids) {
    if (!isProcessAlive(pid)) {
      logger.info('hook-config', 'Removing stale hooks from dead instance', { port, pid });
      result = removeMcodeHooksForPort(result, port);
    }
  }

  return result;
}

/** Merge mcode hook entries into settings for the given port. Pure function. */
export function mergeMcodeHooks(
  settings: ClaudeSettings,
  port: number,
): ClaudeSettings {
  // Only remove hooks for OUR port — preserve other instances' hooks
  const result = removeMcodeHooksForPort(settings, port);

  const hooks = result.hooks ?? {};

  const mcodeEntry: HookEntry = {
    type: 'http',
    url: `http://localhost:${port}/hook`,
    headers: {
      [MCODE_HOOK_MARKER]: '1',
      [MCODE_PID_HEADER]: String(process.pid),
      'X-Mcode-Session-Id': '$MCODE_SESSION_ID',
    },
    allowedEnvVars: ['MCODE_SESSION_ID'],
  };

  for (const eventName of CLAUDE_HOOK_EVENTS) {
    const existing = hooks[eventName] ?? [];
    hooks[eventName] = [...existing, { hooks: [{ ...mcodeEntry, ...MCODE_HOOK_OVERRIDES[eventName] }] }];
  }

  result.hooks = hooks;

  // Ensure localhost hooks are allowed
  const allowed = new Set(result.allowedHttpHookUrls ?? []);
  allowed.add('http://localhost:*');
  result.allowedHttpHookUrls = [...allowed];

  return result;
}

function getSettingsPath(): string {
  return join(homedir(), '.claude', 'settings.json');
}

function reconcileSettingsFile(settingsPath: string, port: number): void {
  const settings = readJsonConfig<ClaudeSettings>(settingsPath);
  backupJsonConfig(settingsPath, 'hook-config');
  const cleaned = removeStaleHooks(settings);
  const updated = mergeMcodeHooks(cleaned, port);
  writeJsonConfig(settingsPath, updated);
}

/** Reconcile ~/.claude/settings.json on app startup. */
export function reconcileOnStartup(port: number, extraSettingsPaths: string[] = []): void {
  const primary = getSettingsPath();
  reconcileSettingsFile(primary, port);

  // Also reconcile hooks for secondary account settings files
  for (const extraPath of extraSettingsPaths) {
    if (extraPath === primary) continue;
    try {
      reconcileSettingsFile(extraPath, port);
    } catch (err) {
      // Non-fatal: secondary account config failures shouldn't block startup
      logger.warn('hook-config', 'Failed to reconcile secondary account settings', {
        path: extraPath,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  logger.info('hook-config', 'Reconciled hook config', { port });
}


/** Remove this instance's hooks on app quit. */
export function cleanupOnQuit(port: number, extraSettingsPaths: string[] = []): void {
  const allPaths = [getSettingsPath(), ...extraSettingsPaths];
  for (const settingsPath of allPaths) {
    cleanupJsonConfig<ClaudeSettings>(
      settingsPath,
      'hook-config',
      (settings) => removeMcodeHooksForPort(settings, port),
    );
  }
  logger.info('hook-config', 'Cleaned up hook config', { port });
}
