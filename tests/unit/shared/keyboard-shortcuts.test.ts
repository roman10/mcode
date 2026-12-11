import { describe, it, expect } from 'vitest';
import { KEYBOARD_SHORTCUTS } from '../../../src/shared/keyboard-shortcuts';

describe('keyboard-shortcuts registry', () => {
  it('contains Toggle Terminal Panel entry', () => {
    const entry = KEYBOARD_SHORTCUTS.find((s) => s.label === 'Toggle Terminal Panel');
    expect(entry).toBeDefined();
    expect(entry!.keys).toBe('Ctrl+`');
    expect(entry!.mod).toBe(false);
    expect(entry!.category).toBe('general');
  });

  it("contains 'Show Stats' and does not contain 'Show Commits' or 'Show Token Usage'", () => {
    const labels = KEYBOARD_SHORTCUTS.map((s) => s.label);
    expect(labels).toContain('Show Stats');
    expect(labels).not.toContain('Show Commits');
    expect(labels).not.toContain('Show Token Usage');
  });

  it('contains Show Sessions entry', () => {
    const entry = KEYBOARD_SHORTCUTS.find((s) => s.label === 'Show Sessions');
    expect(entry).toBeDefined();
    expect(entry!.keys).toBe('Shift+O');
    expect(entry!.mod).toBe(true);
    expect(entry!.category).toBe('general');
  });

  it('gives Next Session Needing Attention a key nothing else uses', () => {
    const entry = KEYBOARD_SHORTCUTS.find((s) => s.label === 'Next Session Needing Attention');
    expect(entry).toMatchObject({ keys: 'J', mod: true, category: 'sessions' });
    expect(KEYBOARD_SHORTCUTS.filter((s) => s.mod && s.keys === 'J')).toHaveLength(1);
  });

  it('has no duplicate label+keys within the same category', () => {
    const seen = new Set<string>();
    const duplicates: string[] = [];
    for (const s of KEYBOARD_SHORTCUTS) {
      const key = `${s.category}:${s.label}:${s.keys}`;
      if (seen.has(key)) duplicates.push(key);
      seen.add(key);
    }
    expect(duplicates).toEqual([]);
  });
});
