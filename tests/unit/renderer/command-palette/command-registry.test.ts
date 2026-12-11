import { describe, it, expect, vi } from 'vitest';
import { setupMcodeMock } from '../../renderer/mock-mcode';

setupMcodeMock();

const { getCommands } = await import('../../../../src/renderer/components/CommandPalette/command-registry');
const { AGENT_SESSION_TYPES } = await import('../../../../src/shared/session-agents');

const emptyCtx = {
  sessions: {},
  selectedSessionId: null,
  mosaicTree: null,
};

describe('command-registry', () => {
  it('includes toggle-terminal-panel command', () => {
    const commands = getCommands(emptyCtx);
    const cmd = commands.find((c) => c.id === 'toggle-terminal-panel');
    expect(cmd).toBeDefined();
    expect(cmd!.label).toBe('Toggle Terminal Panel');
    expect(cmd!.category).toBe('Layout');
    expect(cmd!.enabled).toBe(true);
    expect(cmd!.shortcut).toBeDefined();
  });

  it('show-sessions has correct shortcut on macOS', () => {
    const commands = getCommands(emptyCtx);
    const cmd = commands.find((c) => c.id === 'show-sessions');
    expect(cmd).toBeDefined();
    expect(cmd!.shortcut).toBe('⌘⇧O');
  });

  it('includes Next Session Needing Attention with its shortcut', () => {
    const cmd = getCommands(emptyCtx).find((c) => c.id === 'next-attention-session');
    expect(cmd).toMatchObject({ label: 'Next Session Needing Attention', category: 'Session', shortcut: '⌘J' });
  });

  it('includes show-stats and not show-commits or show-tokens', () => {
    const commands = getCommands(emptyCtx);
    const ids = commands.map((c) => c.id);
    expect(ids).toContain('show-stats');
    expect(ids).toContain('show-todos');
    expect(ids).not.toContain('show-commits');
    expect(ids).not.toContain('show-tokens');
  });

  it('includes New Codex Session in the General category', () => {
    const commands = getCommands(emptyCtx);
    const cmd = commands.find((c) => c.id === 'new-codex-session');
    expect(cmd).toBeDefined();
    expect(cmd!.label).toBe('New Codex Session');
    expect(cmd!.category).toBe('General');
    expect(cmd!.enabled).toBe(true);
    expect(cmd!.keywords).toContain('codex');
  });

  it('includes New Copilot Session in the General category', () => {
    const commands = getCommands(emptyCtx);
    const cmd = commands.find((c) => c.id === 'new-copilot-session');
    expect(cmd).toBeDefined();
    expect(cmd!.label).toBe('New Copilot Session');
    expect(cmd!.category).toBe('General');
    expect(cmd!.enabled).toBe(true);
    expect(cmd!.keywords).toContain('copilot');
  });

  it('includes New Antigravity Session in the General category', () => {
    const commands = getCommands(emptyCtx);
    const cmd = commands.find((c) => c.id === 'new-agy-session');
    expect(cmd).toBeDefined();
    expect(cmd!.label).toBe('New Antigravity Session');
    expect(cmd!.category).toBe('General');
    expect(cmd!.enabled).toBe(true);
    expect(cmd!.keywords).toContain('agy');
    expect(cmd!.keywords).toContain('antigravity');
  });

  it('exposes a launch command for every agent type (drift guard)', () => {
    const ids = new Set(getCommands(emptyCtx).map((c) => c.id));
    for (const type of AGENT_SESSION_TYPES) {
      expect(ids).toContain(type === 'claude' ? 'new-session' : `new-${type}-session`);
    }
  });

  it('toggle-terminal-panel has correct shortcut display on macOS', () => {
    const commands = getCommands(emptyCtx);
    const cmd = commands.find((c) => c.id === 'toggle-terminal-panel')!;
    // On macOS (mocked as darwin), Ctrl+ should render as ⌃
    expect(cmd.shortcut).toBe('⌃`');
  });

  describe('terminal panel commands', () => {
    it('includes all five new terminal panel commands', () => {
      const commands = getCommands(emptyCtx);
      const ids = commands.map((c) => c.id);
      expect(ids).toContain('split-terminal-horizontal');
      expect(ids).toContain('split-terminal-vertical');
      expect(ids).toContain('close-terminal');
      expect(ids).toContain('cycle-terminal-tab-next');
      expect(ids).toContain('cycle-terminal-tab-prev');
    });

    it('has correct labels', () => {
      const commands = getCommands(emptyCtx);
      const find = (id: string) => commands.find((c) => c.id === id)!;
      expect(find('split-terminal-horizontal').label).toBe('Split Terminal Right');
      expect(find('split-terminal-vertical').label).toBe('Split Terminal Down');
      expect(find('close-terminal').label).toBe('Close Terminal');
      expect(find('cycle-terminal-tab-next').label).toBe('Next Terminal Tab');
      expect(find('cycle-terminal-tab-prev').label).toBe('Previous Terminal Tab');
    });

    it('all belong to the Layout category', () => {
      const commands = getCommands(emptyCtx);
      const terminalCmds = commands.filter((c) =>
        ['split-terminal-horizontal', 'split-terminal-vertical', 'close-terminal',
          'cycle-terminal-tab-next', 'cycle-terminal-tab-prev'].includes(c.id),
      );
      expect(terminalCmds).toHaveLength(5);
      for (const cmd of terminalCmds) {
        expect(cmd.category).toBe('Layout');
      }
    });

    it('shows correct macOS shortcut hints', () => {
      const commands = getCommands(emptyCtx);
      const find = (id: string) => commands.find((c) => c.id === id)!;
      expect(find('split-terminal-horizontal').shortcut).toBe('⌘D');
      expect(find('split-terminal-vertical').shortcut).toBe('⌘⇧D');
      expect(find('close-terminal').shortcut).toBe('⌘⇧W');
      expect(find('cycle-terminal-tab-next').shortcut).toBe('⌘]');
      expect(find('cycle-terminal-tab-prev').shortcut).toBe('⌘[');
    });

    it('split and cycle commands are disabled when no terminal panel is open', () => {
      // Store starts empty — no activeTabGroupId, no active terminal
      const commands = getCommands(emptyCtx);
      const find = (id: string) => commands.find((c) => c.id === id)!;
      expect(find('split-terminal-horizontal').enabled).toBe(false);
      expect(find('split-terminal-vertical').enabled).toBe(false);
      expect(find('close-terminal').enabled).toBe(false);
      expect(find('cycle-terminal-tab-next').enabled).toBe(false);
      expect(find('cycle-terminal-tab-prev').enabled).toBe(false);
    });
  });
});
