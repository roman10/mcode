import { describe, expect, it, vi } from 'vitest';
import {
  extractMcodeHookPortPids,
  mergeMcodeHooks,
  removeMcodeHooksForPort,
} from '../../../src/main/hooks/hook-config';
import { CLAUDE_HOOK_EVENTS, PERMISSION_HOOK_TIMEOUT_SEC } from '../../../src/shared/constants';

vi.mock('../../../src/main/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

type Settings = Parameters<typeof mergeMcodeHooks>[0];

function mcodeEntries(settings: Settings, eventName: string): Array<Record<string, unknown>> {
  const groups = (settings.hooks?.[eventName] ?? []) as Array<{ hooks?: Array<Record<string, unknown>> }>;
  return groups.flatMap((g) => g.hooks ?? []).filter((h) => (h.headers as Record<string, string> | undefined)?.['X-Mcode-Hook'] === '1');
}

describe('mergeMcodeHooks', () => {
  it('registers one mcode http hook per Claude event', () => {
    const merged = mergeMcodeHooks({}, 7777);
    for (const eventName of CLAUDE_HOOK_EVENTS) {
      const entries = mcodeEntries(merged, eventName);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ type: 'http', url: 'http://localhost:7777/hook' });
    }
    expect(merged.allowedHttpHookUrls).toContain('http://localhost:*');
  });

  it('gives only the PermissionRequest hook its long timeout (mcode holds it open)', () => {
    const merged = mergeMcodeHooks({}, 7777);
    expect(mcodeEntries(merged, 'PermissionRequest')[0].timeout).toBe(PERMISSION_HOOK_TIMEOUT_SEC);
    for (const eventName of CLAUDE_HOOK_EVENTS.filter((e) => e !== 'PermissionRequest')) {
      expect(mcodeEntries(merged, eventName)[0]).not.toHaveProperty('timeout');
    }
  });

  it('is pure and idempotent: re-merging replaces our entries and keeps the user\'s', () => {
    const userHook = { hooks: [{ type: 'command', command: 'echo hi', timeout: 5 }] };
    const input: Settings = { hooks: { PermissionRequest: [userHook] } };
    const snapshot = JSON.stringify(input);
    const once = mergeMcodeHooks(input, 7777);
    const twice = mergeMcodeHooks(once, 7777);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(twice).toEqual(once);
    expect(twice.hooks?.PermissionRequest).toHaveLength(2);
    expect(twice.hooks?.PermissionRequest?.[0]).toEqual(userHook);
  });

  it('keeps other instances\' entries', () => {
    const other = mergeMcodeHooks({}, 7778);
    const both = mergeMcodeHooks(other, 7777);
    expect(mcodeEntries(both, 'PermissionRequest').map((h) => h.url)).toEqual([
      'http://localhost:7778/hook',
      'http://localhost:7777/hook',
    ]);
  });
});

describe('cleanup recognises entries with a timeout', () => {
  it('removeMcodeHooksForPort removes every mcode entry for the port, including PermissionRequest', () => {
    const userHook = { hooks: [{ type: 'command', command: 'echo hi' }] };
    const merged = mergeMcodeHooks({ hooks: { Stop: [userHook] } }, 7777);
    const cleaned = removeMcodeHooksForPort(merged, 7777);
    expect(cleaned.hooks).toEqual({ Stop: [userHook] });
  });

  it('removes everything when only mcode entries existed', () => {
    expect(removeMcodeHooksForPort(mergeMcodeHooks({}, 7777), 7777).hooks).toBeUndefined();
  });

  it('extractMcodeHookPortPids sees the port and pid', () => {
    const pids = extractMcodeHookPortPids(mergeMcodeHooks({}, 7781));
    expect(pids.get(7781)).toBe(process.pid);
  });
});
