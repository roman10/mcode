import { describe, it, expect } from 'vitest';
import type { MosaicNode } from 'react-mosaic-component';
import { getOrderedVisibleSessions, getTileOrderedSessionIds } from '../../../../src/renderer/utils/session-ordering';
import { makeSession } from '../../test-factories';

describe('getOrderedVisibleSessions', () => {
  it('filters out terminal sessions (they live in the bottom panel)', () => {
    const sessions = {
      s1: makeSession({ sessionId: 's1', sessionType: 'claude', startedAt: '2026-03-20T10:00:00Z' }),
      s3: makeSession({ sessionId: 's3', sessionType: 'codex', startedAt: '2026-03-21T10:00:00Z' }),
      s2: makeSession({ sessionId: 's2', sessionType: 'terminal' }),
    };
    const result = getOrderedVisibleSessions(sessions);
    expect(result).toHaveLength(2);
    expect(result.map((s) => s.sessionId)).toEqual(['s3', 's1']);
  });

  it('sorts by attention level: action > info > none', () => {
    const sessions = {
      s1: makeSession({ sessionId: 's1', attentionLevel: 'none' }),
      s2: makeSession({ sessionId: 's2', attentionLevel: 'action' }),
      s3: makeSession({ sessionId: 's3', attentionLevel: 'info' }),
    };
    const result = getOrderedVisibleSessions(sessions);
    expect(result.map((s) => s.attentionLevel)).toEqual(['action', 'info', 'none']);
  });

  it('sorts by status within same attention level', () => {
    const sessions = {
      s1: makeSession({ sessionId: 's1', attentionLevel: 'none', status: 'ended' }),
      s2: makeSession({ sessionId: 's2', attentionLevel: 'none', status: 'active' }),
      s3: makeSession({ sessionId: 's3', attentionLevel: 'none', status: 'waiting' }),
    };
    const result = getOrderedVisibleSessions(sessions);
    // waiting (0) < active (1) < ended (5)
    expect(result.map((s) => s.status)).toEqual(['waiting', 'active', 'ended']);
  });

  it('sorts by lastEventAt ?? startedAt (newest first) within same attention and status', () => {
    const sessions = {
      s1: makeSession({ sessionId: 's1', startedAt: '2026-03-20T10:00:00Z', lastEventAt: null }),
      s2: makeSession({ sessionId: 's2', startedAt: '2026-03-22T10:00:00Z', lastEventAt: null }),
      s3: makeSession({ sessionId: 's3', startedAt: '2026-03-21T10:00:00Z', lastEventAt: null }),
    };
    const result = getOrderedVisibleSessions(sessions);
    expect(result.map((s) => s.sessionId)).toEqual(['s2', 's3', 's1']);
  });

  it('ranks by lastEventAt over startedAt when lastEventAt is set', () => {
    const sessions = {
      // Older creation time but recent activity → should rank first
      s1: makeSession({ sessionId: 's1', startedAt: '2026-03-20T10:00:00Z', lastEventAt: '2026-03-22T11:00:00Z' }),
      // Newer creation time but no activity → ranks second
      s2: makeSession({ sessionId: 's2', startedAt: '2026-03-22T10:00:00Z', lastEventAt: null }),
    };
    const result = getOrderedVisibleSessions(sessions);
    expect(result.map((s) => s.sessionId)).toEqual(['s1', 's2']);
  });

  it('returns empty array for empty input', () => {
    expect(getOrderedVisibleSessions({})).toEqual([]);
  });

  it('combines all sort criteria correctly', () => {
    const sessions = {
      // action + active (newest) → first
      s1: makeSession({ sessionId: 's1', attentionLevel: 'action', status: 'active', startedAt: '2026-03-22T10:00:00Z' }),
      // action + active (older) → second
      s2: makeSession({ sessionId: 's2', attentionLevel: 'action', status: 'active', startedAt: '2026-03-20T10:00:00Z' }),
      // none + active → third
      s3: makeSession({ sessionId: 's3', attentionLevel: 'none', status: 'active', startedAt: '2026-03-22T10:00:00Z' }),
      // terminal → filtered
      s4: makeSession({ sessionId: 's4', sessionType: 'terminal' }),
    };
    const result = getOrderedVisibleSessions(sessions);
    expect(result.map((s) => s.sessionId)).toEqual(['s1', 's2', 's3']);
  });
});

describe('getTileOrderedSessionIds', () => {
  it('follows the layout, whatever the sidebar order, and skips everything without a numbered header', () => {
    const tree: MosaicNode<string> = {
      type: 'split',
      direction: 'row',
      children: [
        'session:calm',
        'file:/a.ts',
        { type: 'split', direction: 'column', children: ['session:done', 'session:urgent', 'diff:/a.ts'] },
        'session:shell',
        'session:unknown',
        'session:last',
      ],
    };
    const sessions = {
      urgent: makeSession({ sessionId: 'urgent', status: 'waiting', attentionLevel: 'action' }),
      last: makeSession({ sessionId: 'last' }),
      calm: makeSession({ sessionId: 'calm', status: 'idle' }),
      done: makeSession({ sessionId: 'done', status: 'ended' }),
      shell: makeSession({ sessionId: 'shell', sessionType: 'terminal' }),
      closed: makeSession({ sessionId: 'closed' }),
    };
    expect(getTileOrderedSessionIds(tree, sessions)).toEqual(['calm', 'urgent', 'last']);
  });

  it('returns an empty array without a layout', () => {
    expect(getTileOrderedSessionIds(null, {})).toEqual([]);
  });
});
