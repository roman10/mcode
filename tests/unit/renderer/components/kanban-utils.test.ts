import { describe, expect, it } from 'vitest';
import {
  KANBAN_COLUMNS,
  getBoardOrderedSessions,
  getKanbanColumn,
  groupSessionsByColumn,
  isKanbanSession,
} from '../../../../src/renderer/components/Kanban/kanban-utils';
import { makeSchedule, makeSession } from '../../test-factories';

describe('kanban-utils', () => {
  it('keeps terminal sessions off the board unless shown', () => {
    const terminal = makeSession({ sessionType: 'terminal' });
    const agent = makeSession({ sessionType: 'codex' });
    expect(isKanbanSession(terminal, false)).toBe(false);
    expect(isKanbanSession(terminal, true)).toBe(true);
    expect(isKanbanSession(agent, false)).toBe(true);
  });

  it('keeps the columns in board order', () => {
    expect(KANBAN_COLUMNS.map((c) => c.id)).toEqual(['needs-attention', 'working', 'ready', 'scheduled', 'completed']);
  });

  it('gives each column header the glyph of the sessions it holds', () => {
    const glyph = (id: string): string | undefined => KANBAN_COLUMNS.find((c) => c.id === id)?.glyph;
    expect(glyph('needs-attention')).toBe('attention');
    expect(glyph('working')).toBe('working');
    expect(glyph('ready')).toBe('ready');
    expect(glyph('scheduled')).toBe('scheduled');
    expect(glyph('completed')).toBe('ended');
  });

  it('routes sessions to columns (attention first, then status)', () => {
    expect(getKanbanColumn(makeSession({ status: 'waiting' }))).toBe('needs-attention');
    expect(getKanbanColumn(makeSession({ status: 'active', attentionLevel: 'action' }))).toBe('needs-attention');
    expect(getKanbanColumn(makeSession({ status: 'active', attentionLevel: 'info' }))).toBe('working');
    expect(getKanbanColumn(makeSession({ status: 'starting' }))).toBe('working');
    expect(getKanbanColumn(makeSession({ status: 'idle' }))).toBe('ready');
    expect(getKanbanColumn(makeSession({ status: 'detached' }))).toBe('ready');
    expect(getKanbanColumn(makeSession({ status: 'ended' }))).toBe('completed');
  });

  it('groups a record or an iterable and sorts by attention then recency', () => {
    const older = makeSession({ sessionId: 'older', status: 'idle', startedAt: '2026-01-01T00:00:00Z' });
    const newer = makeSession({ sessionId: 'newer', status: 'idle', startedAt: '2026-01-02T00:00:00Z' });
    const info = makeSession({ sessionId: 'info', status: 'idle', attentionLevel: 'info', startedAt: '2025-01-01T00:00:00Z' });
    const ended = makeSession({ sessionId: 'ended', status: 'ended' });
    const fromArray = groupSessionsByColumn([older, newer, info, ended]);
    const fromRecord = groupSessionsByColumn({ older, newer, info, ended });
    for (const grouped of [fromArray, fromRecord]) {
      expect(grouped.ready.map((s) => s.sessionId)).toEqual(['info', 'newer', 'older']);
      expect(grouped.completed.map((s) => s.sessionId)).toEqual(['ended']);
      expect(grouped['needs-attention']).toEqual([]);
    }
  });

  it.each([
    ['idle', 'none', 'scheduled'],
    ['idle', 'info', 'scheduled'],
    ['detached', 'none', 'scheduled'],
    ['ended', 'none', 'scheduled'],
    ['active', 'none', 'working'],
    ['starting', 'none', 'working'],
    ['waiting', 'none', 'needs-attention'],
    ['idle', 'action', 'needs-attention'],
    ['ended', 'action', 'needs-attention'],
  ] as const)('routes a scheduled %s session with %s attention to %s', (status, attentionLevel, column) => {
    expect(getKanbanColumn(makeSession({ status, attentionLevel, schedule: makeSchedule() }))).toBe(column);
  });

  it('sorts Scheduled by soonest time, whatever the attention or start time', () => {
    const at = (sessionId: string, time: string, extra = {}) =>
      makeSession({ sessionId, status: 'idle', schedule: makeSchedule({ at: time }), ...extra });
    const grouped = groupSessionsByColumn([
      at('late', '2027-01-03T09:00:00.000Z', { attentionLevel: 'info', startedAt: '2026-12-31T00:00:00Z' }),
      at('soon', '2027-01-01T09:00:00Z', { startedAt: '2020-01-01T00:00:00Z' }),
      at('middle', '2027-01-01T09:00:00.500Z', { status: 'ended' }),
    ]);
    expect(grouped.scheduled.map((s) => s.sessionId)).toEqual(['soon', 'middle', 'late']);
  });

  it('reads Scheduled after Ready and before Completed', () => {
    const sessions = {
      e: makeSession({ sessionId: 'e', status: 'ended' }),
      s: makeSession({ sessionId: 's', status: 'idle', schedule: makeSchedule() }),
      r: makeSession({ sessionId: 'r', status: 'idle' }),
    };
    expect(getBoardOrderedSessions(sessions, null, false).map((s) => s.sessionId)).toEqual(['r', 's', 'e']);
  });
});
