import { existsSync, writeFileSync, chmodSync, mkdirSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { dirname } from 'node:path';
import { logger } from '../logger';
import { readJsonConfig, backupJsonConfig, writeJsonConfig, cleanupJsonConfig } from './hook-config-io';

/**
 * Describes an agent's hook bridge configuration.
 * Each bridge-script agent provides its paths, script content, and pure transform functions.
 */
export interface HookBridgeDescriptor<TConfig> {
  /** Agent name used in index.ts and hookBridgeReady map, e.g. 'codex' */
  agentName: string;
  /** Logger tag, e.g. 'codex-hook-config' */
  agentTag: string;
  /** Absolute path to the agent's hook config file. Optional configDir overrides the default. */
  configPath: (configDir?: string) => string;
  /** Absolute path to the bridge script */
  bridgeScriptPath: () => string;
  /** Shell script content */
  bridgeScriptContent: () => string;
  /** Keep shared registrations installed across app exits. */
  persistOnQuit?: boolean;
  /** Remove all mcode-owned entries. Pure function. */
  removeHooks: (config: TConfig) => TConfig;
  /** Add mcode bridge entries (calls removeHooks internally). Pure function. */
  mergeHooks: (config: TConfig) => TConfig;
}

/**
 * Returned by createHookBridge(). Provides the file I/O lifecycle
 * for a bridge-script agent's hook configuration.
 */
export interface HookBridge {
  /** Write the bridge shell script to ~/.mcode/<agent>-hook-bridge.sh */
  writeBridgeScript: () => string;
  /** Ensure the bridge hooks are installed, writing only when the config needs repair. */
  reconcile: (configDir?: string) => boolean;
  /** Read config → remove mcode entries → write (best-effort) */
  cleanup: (configDir?: string) => void;
  /** Apply the provider's ordinary shutdown policy. */
  cleanupOnQuit: (configDir?: string) => void;
  /** Agent name for logging and hookBridgeReady map */
  readonly agentName: string;
}

export function createHookBridge<TConfig>(desc: HookBridgeDescriptor<TConfig>): HookBridge {
  function cleanup(configDir?: string): void {
    cleanupJsonConfig<TConfig>(desc.configPath(configDir), desc.agentTag, desc.removeHooks);
  }

  return {
    agentName: desc.agentName,
    cleanup,
    cleanupOnQuit(configDir?: string): void {
      if (!desc.persistOnQuit) cleanup(configDir);
    },

    writeBridgeScript(): string {
      const scriptPath = desc.bridgeScriptPath();
      mkdirSync(dirname(scriptPath), { recursive: true });
      writeFileSync(scriptPath, desc.bridgeScriptContent(), 'utf-8');
      chmodSync(scriptPath, 0o755);
      logger.info(desc.agentTag, 'Wrote bridge script', { path: scriptPath });
      return scriptPath;
    },

    reconcile(configDir?: string): boolean {
      const scriptPath = desc.bridgeScriptPath();
      if (!existsSync(scriptPath)) {
        logger.warn(desc.agentTag, 'Bridge script not found, skipping reconcile', { path: scriptPath });
        return false;
      }

      const configPath = desc.configPath(configDir);
      const config = readJsonConfig<TConfig>(configPath);
      const updated = desc.mergeHooks(config);
      if (isDeepStrictEqual(config, updated)) return true;

      backupJsonConfig(configPath, desc.agentTag);
      writeJsonConfig(configPath, updated);
      logger.info(desc.agentTag, `Reconciled ${desc.agentName} hooks`, { path: configPath });
      return true;
    },
  };
}
