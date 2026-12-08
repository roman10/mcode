import { describe, expect, it } from 'vitest';
import { ATTENTION_BORDER_CLASSES, STATUS_COLORS } from '../../../../src/renderer/utils/status-colors';
import { KANBAN_COLUMNS } from '../../../../src/renderer/components/Kanban/kanban-utils';

describe('status-colors', () => {
  it('keeps the dot hues: active green, idle blue, waiting red, starting amber', () => {
    expect(STATUS_COLORS.active.dot).toBe('bg-green-400');
    expect(STATUS_COLORS.idle.dot).toBe('bg-blue-400');
    expect(STATUS_COLORS.waiting.dot).toBe('bg-red-400');
    expect(STATUS_COLORS.starting.dot).toBe('bg-amber-400');
    expect(STATUS_COLORS.ended.dot).toBe('bg-neutral-500');
  });

  it('derives text and column border from the same hue as the dot', () => {
    for (const c of Object.values(STATUS_COLORS)) {
      const hue = c.dot.replace('bg-', '');
      expect(c.text).toBe(`text-${hue}`);
      expect(c.borderTop).toBe(`border-t-${hue}`);
    }
  });

  it('colours Kanban column accents like the dots they contain', () => {
    const accent = (id: string): string => KANBAN_COLUMNS.find((c) => c.id === id)!.accentColor;
    expect(accent('working')).toBe(STATUS_COLORS.active.borderTop);
    expect(accent('ready')).toBe(STATUS_COLORS.idle.borderTop);
    expect(accent('needs-attention')).toBe(STATUS_COLORS.waiting.borderTop);
    expect(accent('completed')).toBe(STATUS_COLORS.ended.borderTop);
  });

  it('keys attention borders by the real attention levels', () => {
    expect(Object.keys(ATTENTION_BORDER_CLASSES).sort()).toEqual(['action', 'info', 'none']);
    expect(ATTENTION_BORDER_CLASSES.action).toContain('border-l-red-400');
    expect(ATTENTION_BORDER_CLASSES.info).toContain('border-l-amber-400');
    expect(ATTENTION_BORDER_CLASSES.none).toBe('');
  });
});
