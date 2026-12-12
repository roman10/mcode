import { describe, it, expect, vi, afterEach } from 'vitest';
import { toDateKey, groupSessionsByDate } from '../../../../src/renderer/utils/date-grouping';
import { makeSession } from '../../test-factories';

// Grouping follows the user's calendar day, so fixtures are written in local time
// (no "Z" suffix) and converted to the UTC timestamps sessions actually carry.
const local = (wallClock: string): string => new Date(wallClock).toISOString();

describe('toDateKey', () => {
  it('formats the local calendar date as YYYY-MM-DD, from midnight to midnight', () => {
    expect(toDateKey(new Date(2026, 2, 22, 0, 0))).toBe('2026-03-22');
    expect(toDateKey(new Date(2026, 2, 22, 15, 30))).toBe('2026-03-22');
    expect(toDateKey(new Date(2026, 2, 22, 23, 59))).toBe('2026-03-22');
  });

  it('zero-pads month and day', () => {
    expect(toDateKey(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});

describe('groupSessionsByDate', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns empty array for no sessions', () => {
    expect(groupSessionsByDate([])).toEqual([]);
  });

  it('groups sessions by date and labels today/yesterday', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(local('2026-03-22T12:00:00')));

    const sessions = [
      makeSession({ sessionId: 's1', startedAt: local('2026-03-22T10:00:00'), lastEventAt: null }),
      makeSession({ sessionId: 's2', startedAt: local('2026-03-22T11:00:00'), lastEventAt: null }),
      makeSession({ sessionId: 's3', startedAt: local('2026-03-21T10:00:00'), lastEventAt: null }),
    ];

    const groups = groupSessionsByDate(sessions);
    expect(groups).toHaveLength(2);
    expect(groups[0].label).toBe('Today');
    expect(groups[0].sessions).toHaveLength(2);
    expect(groups[1].label).toBe('Yesterday');
    expect(groups[1].sessions).toHaveLength(1);
  });

  it('groups by lastEventAt when set, falling back to startedAt', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(local('2026-03-22T12:00:00')));

    const sessions = [
      // Created yesterday, last active today → should appear under Today
      makeSession({ sessionId: 's1', startedAt: local('2026-03-21T10:00:00'), lastEventAt: local('2026-03-22T09:00:00') }),
      // Created and last active yesterday → stays under Yesterday
      makeSession({ sessionId: 's2', startedAt: local('2026-03-21T08:00:00'), lastEventAt: null }),
    ];

    const groups = groupSessionsByDate(sessions);
    expect(groups).toHaveLength(2);
    expect(groups[0].label).toBe('Today');
    expect(groups[0].sessions.map((s) => s.sessionId)).toEqual(['s1']);
    expect(groups[1].label).toBe('Yesterday');
    expect(groups[1].sessions.map((s) => s.sessionId)).toEqual(['s2']);
  });

  it('sorts groups newest first', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(local('2026-03-22T12:00:00')));

    const sessions = [
      makeSession({ sessionId: 's1', startedAt: local('2026-03-10T10:00:00') }),
      makeSession({ sessionId: 's2', startedAt: local('2026-03-22T10:00:00') }),
    ];

    const groups = groupSessionsByDate(sessions);
    expect(groups[0].key).toBe('2026-03-22');
    expect(groups[1].key).toBe('2026-03-10');
  });

  it('shows year for dates in a different year', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(local('2026-03-22T12:00:00')));

    const sessions = [
      makeSession({ sessionId: 's1', startedAt: local('2025-12-25T10:00:00') }),
    ];

    const groups = groupSessionsByDate(sessions);
    expect(groups[0].label).toMatch(/Dec 25, 2025/);
  });

  it('does not show year for dates in the current year (besides today/yesterday)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(local('2026-03-22T12:00:00')));

    const sessions = [
      makeSession({ sessionId: 's1', startedAt: local('2026-01-15T10:00:00') }),
    ];

    const groups = groupSessionsByDate(sessions);
    // Should be "Jan 15" without year
    expect(groups[0].label).toMatch(/Jan 15$/);
  });
});
