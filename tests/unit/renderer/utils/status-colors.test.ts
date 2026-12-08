import { describe, expect, it } from 'vitest';
import {
  ATTENTION_BORDER_CLASSES,
  ATTENTION_RING_CLASSES,
  ACTION_ATTENTION_GLOW,
  STATUS_COLORS,
} from '../../../../src/renderer/utils/status-colors';
import { KANBAN_COLUMNS } from '../../../../src/renderer/components/Kanban/kanban-utils';

describe('status-colors', () => {
  it('maps statuses onto the semantic status tokens', () => {
    // needs you → amber, working → blue, ready → green, ended/detached → grey
    expect(STATUS_COLORS.waiting.dot).toBe('bg-status-attention');
    expect(STATUS_COLORS.active.dot).toBe('bg-status-working');
    expect(STATUS_COLORS.starting.dot).toBe('bg-status-starting');
    expect(STATUS_COLORS.idle.dot).toBe('bg-status-ready');
    expect(STATUS_COLORS.detached.dot).toBe('bg-status-detached');
    expect(STATUS_COLORS.ended.dot).toBe('bg-status-ended');
  });

  it('derives text and column border from the same hue as the dot', () => {
    for (const c of Object.values(STATUS_COLORS)) {
      const hue = c.dot.replace('bg-', '');
      expect(c.text).toBe(`text-${hue}`);
      expect(c.borderTop).toBe(`border-t-${hue}`);
    }
  });

  it('never uses the danger colour for session status', () => {
    for (const c of Object.values(STATUS_COLORS)) {
      expect(`${c.dot} ${c.text} ${c.borderTop}`).not.toMatch(/danger|red/);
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
    expect(ATTENTION_BORDER_CLASSES.action).toBe('border-l-2 border-l-status-attention');
    expect(ATTENTION_BORDER_CLASSES.none).toBe('');
  });

  it('keeps info-level attention distinguishable from action-level', () => {
    expect(ATTENTION_BORDER_CLASSES.info).toContain('border-l-status-attention/');
    expect(ATTENTION_BORDER_CLASSES.info).not.toBe(ATTENTION_BORDER_CLASSES.action);
    expect(ATTENTION_RING_CLASSES.action).toContain('ring-status-attention');
    expect(ATTENTION_RING_CLASSES.action).toContain('animate-pulse');
    expect(ATTENTION_RING_CLASSES.info).toContain('ring-status-attention/');
    expect(ATTENTION_RING_CLASSES.info).not.toContain('animate-pulse');
  });

  it('draws the action-attention toolbar glow in the attention colour', () => {
    expect(ACTION_ATTENTION_GLOW).toContain('var(--color-status-attention)');
  });
});
