import { describe, expect, it } from 'vitest';
import {
  ATTENTION_BORDER_CLASSES,
  ATTENTION_CARD_CLASSES,
  ACTION_ATTENTION_GLOW,
  STATUS_COLORS,
  STATUS_GLYPH_COLORS,
  getStatusGlyph,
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
    expect(accent('scheduled')).toBe('border-t-status-scheduled');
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
  });

  it('tints whole Kanban cards by attention level', () => {
    expect(Object.keys(ATTENTION_CARD_CLASSES).sort()).toEqual(['action', 'info', 'none']);
    expect(ATTENTION_CARD_CLASSES.action).toMatch(/border-status-attention\/\d+/);
    expect(ATTENTION_CARD_CLASSES.action).toMatch(/bg-\[color-mix\(.*var\(--color-status-attention\)/);
    expect(ATTENTION_CARD_CLASSES.info).toMatch(/border-status-attention\/\d+/);
    expect(ATTENTION_CARD_CLASSES.info).not.toBe(ATTENTION_CARD_CLASSES.action);
    expect(ATTENTION_CARD_CLASSES.none).toBe('');
  });

  it('never pulses status indicators forever', () => {
    const all = [
      ...Object.values(ATTENTION_BORDER_CLASSES),
      ...Object.values(ATTENTION_CARD_CLASSES),
      ...Object.values(STATUS_GLYPH_COLORS),
    ].join(' ');
    expect(all).not.toContain('animate-pulse');
  });

  it.each([
    ['waiting', 'none', 'attention'],
    ['active', 'action', 'attention'],
    ['idle', 'action', 'attention'],
    ['active', 'none', 'working'],
    ['active', 'info', 'working'],
    ['starting', 'none', 'starting'],
    ['idle', 'none', 'ready'],
    ['idle', 'info', 'ready'],
    ['detached', 'none', 'detached'],
    ['ended', 'none', 'ended'],
  ] as const)('maps %s + %s attention to the %s glyph', (status, attention, glyph) => {
    expect(getStatusGlyph(status, attention)).toBe(glyph);
  });

  it.each([
    ['idle', 'none', 'scheduled'],
    ['idle', 'info', 'scheduled'],
    ['detached', 'none', 'scheduled'],
    ['ended', 'none', 'scheduled'],
    ['active', 'none', 'working'],
    ['starting', 'none', 'starting'],
    ['waiting', 'none', 'attention'],
    ['ended', 'action', 'attention'],
  ] as const)('maps a scheduled %s session with %s attention to the %s glyph', (status, attention, glyph) => {
    expect(getStatusGlyph(status, attention, true)).toBe(glyph);
  });

  it('colours each glyph with its status token', () => {
    expect(STATUS_GLYPH_COLORS.scheduled).toBe('text-status-scheduled');
    expect(STATUS_GLYPH_COLORS.attention).toBe('text-status-attention');
    expect(STATUS_GLYPH_COLORS.working).toBe('text-status-working');
    expect(STATUS_GLYPH_COLORS.starting).toBe('text-status-starting');
    expect(STATUS_GLYPH_COLORS.ready).toBe('text-status-ready');
    expect(STATUS_GLYPH_COLORS.detached).toBe('text-status-detached');
    expect(STATUS_GLYPH_COLORS.ended).toBe('text-status-ended');
  });

  it('draws the action-attention toolbar glow in the attention colour', () => {
    expect(ACTION_ATTENTION_GLOW).toContain('var(--color-status-attention)');
  });
});
